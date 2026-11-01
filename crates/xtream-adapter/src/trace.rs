use crate::catalog::{failure, unsupported};
use jt808_protocol::*;
use jt808_testkit::{CodecDecoded, CodecEncoded};
use serde_json::{Value, json};

/// HTTP 200 is not sufficient: the tracker may contain a failed or unfinished node.
pub fn check(trace: &Value) -> Result<()> {
    fn visit(value: &Value) -> Result<()> {
        if let Some(object) = value.as_object() {
            if object
                .get("status")
                .and_then(Value::as_str)
                .is_some_and(|s| matches!(s, "ERROR" | "STARTED"))
            {
                return Err(failure(format!(
                    "reference trace did not complete: {}",
                    object
                        .get("path")
                        .or_else(|| object.get("name"))
                        .unwrap_or(&Value::Null)
                )));
            }
            if object
                .get("diagnostics")
                .and_then(Value::as_array)
                .is_some_and(|d| !d.is_empty())
            {
                return Err(failure(format!(
                    "reference trace contains diagnostics: {}",
                    object["diagnostics"]
                )));
            }
            for child in object.values() {
                visit(child)?;
            }
        } else if let Some(array) = value.as_array() {
            for child in array {
                visit(child)?;
            }
        }
        Ok(())
    }
    if !trace.is_object()
        || trace.pointer("/root/status").and_then(Value::as_str) != Some("SUCCESS")
    {
        return Err(failure("reference trace is missing or invalid"));
    }
    visit(trace)
}
fn children(node: &Value) -> &[Value] {
    node.get("children")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}
fn field<'a>(node: &'a Value, name: &str) -> Result<&'a Value> {
    if let Some(field) = children(node).iter().find(|n| n["name"] == name) {
        return Ok(field);
    }
    // SequenceBeanPropertyMetadata may insert a NESTED_FIELD scope bearing the
    // collection's name inside COLLECTION_ITEM before the actual item's fields.
    let matches = children(node)
        .iter()
        .filter(|n| matches!(n["kind"].as_str(), Some("NESTED_FIELD" | "ENTITY")))
        .filter_map(|n| field(n, name).ok())
        .collect::<Vec<_>>();
    match matches.as_slice() {
        [value] => Ok(value),
        _ => Err(failure(format!(
            "reference trace is missing or ambiguous field {name}"
        ))),
    }
}
fn find<'a>(node: &'a Value, name: &str) -> Option<&'a Value> {
    if node["name"] == name {
        return Some(node);
    }
    children(node).iter().find_map(|child| find(child, name))
}
fn value(node: &Value, name: &str) -> Result<Value> {
    let field = field(node, name)?;
    if field["status"] == "SKIPPED" {
        return Err(failure(format!("reference skipped required field {name}")));
    }
    field
        .get("value")
        .filter(|value| !value.is_null())
        .cloned()
        .ok_or_else(|| failure(format!("reference field {name} has no value")))
}
fn number(node: &Value, name: &str) -> Result<u64> {
    value(node, name)?
        .as_u64()
        .ok_or_else(|| failure(format!("reference field {name} is not an unsigned integer")))
}
fn hex(node: &Value) -> Result<HexBytes> {
    node["hex"]
        .as_str()
        .ok_or_else(|| failure("reference trace omitted field bytes"))?
        .parse()
        .map_err(|_| failure("reference trace has invalid field hex"))
}
fn raw(node: &Value, name: &str) -> Result<Value> {
    Ok(json!(hex(field(node, name)?)?))
}
fn optional(node: &Value, name: &str) -> Option<Value> {
    field(node, name)
        .ok()
        .filter(|n| n["status"] != "SKIPPED")
        .and_then(|n| n.get("value").filter(|v| !v.is_null()).cloned())
}

pub fn decode(
    original: &Value,
    frames: &CodecEncoded,
    context: ProtocolVersion,
) -> Result<(CodecDecoded, Option<ProtocolVersion>, Vec<String>)> {
    let part = original
        .get("single")
        .filter(|v| !v.is_null())
        .or_else(|| original.get("multiple").filter(|v| !v.is_null()))
        .ok_or_else(|| failure("reference response has neither single nor multiple result"))?;
    let trace = part
        .get("details")
        .ok_or_else(|| failure("reference decode omitted details"))?;
    check(trace)?;
    let root = trace
        .get("root")
        .ok_or_else(|| failure("reference trace omitted root"))?;
    let h = find(root, "header").ok_or_else(|| failure("reference trace omitted header"))?;
    let props = number(h, "messageBodyProps")?;
    let observed = if props & 0x4000 != 0 {
        if number(h, "protocolVersion")? != 1 {
            return Err(unsupported(
                "reference decoded an unsupported modern protocol version",
            ));
        }
        Some(ProtocolVersion::V2019)
    } else {
        // Some deployments expose an additional detector result. Never invent it from
        // protocolVersion=0; legacy editions have indistinguishable wire headers.
        part.get("detectedVersion")
            .or_else(|| part.pointer("/subPackageMetadata/0/header/protocolVersion"))
            .and_then(Value::as_str)
            .and_then(|v| v.trim_start_matches("VERSION_").parse().ok())
    };
    let mut limitations = Vec::new();
    if context != ProtocolVersion::V2019 {
        limitations.push("The reference decode API cannot force a legacy version; context version labels the comparison input only.".into());
    }
    if observed.is_none() {
        limitations.push("The reference trace does not expose its inferred 2011/2013 edition; observedVersion is null.".into());
    }
    if let Some(observed) = observed
        && observed != context
    {
        limitations.push(format!(
            "Reference observed {observed}; requested comparison context was {context}."
        ));
    }
    let id = u16::try_from(number(h, "messageId")?)
        .map_err(|_| failure("reference message ID exceeds WORD"))?;
    let phone = value(h, "terminalId")?
        .as_str()
        .ok_or_else(|| failure("reference phone must be a string"))?
        .to_owned();
    let serial = u16::try_from(number(h, "serialNo")?)
        .map_err(|_| failure("reference serial exceeds WORD"))?;
    let body_node = find(root, "body").ok_or_else(|| failure("reference trace omitted body"))?;
    let body_hex = hex(body_node)?;
    let body = body(body_node, id, observed.unwrap_or(context))?;
    let mut header = FrameHeader::new(
        observed.unwrap_or(context),
        id,
        PhoneNumber::new(phone)?,
        serial,
    );
    header.encryption = ((props >> 10) & 7) as u8;
    header.reserved = props & 0x8000 != 0;
    if header.encryption != 0 {
        return Err(unsupported(
            "encrypted reference body cannot be compared as plaintext",
        ));
    }
    if original.get("multiple").is_some_and(|v| !v.is_null()) {
        limitations.push("Reference reassembled multiple input frames; original subpacket metadata remains in referenceOriginal.".into());
    }
    Ok((
        CodecDecoded {
            header,
            body,
            body_hex,
            frames: frames.frames.clone(),
        },
        observed,
        limitations,
    ))
}
fn body(node: &Value, id: u16, version: ProtocolVersion) -> Result<MessageBody> {
    let model = match id {
        0x0002 => json!({"type":"heartbeat"}),
        0x0003 => json!({"type":"logout"}),
        0x8201 => json!({"type":"positionQuery"}),
        0x8104 => json!({"type":"queryParameters"}),
        0x8107 => json!({"type":"queryProperties"}),
        0x0001 | 0x8001 => {
            json!({"type":if id==1 {"terminalAck"}else{"platformAck"},"data":{"replySerialNumber":value(node,if id==1 {"serverFlowId"}else{"clientFlowId"})?,"replyMessageId":value(node,if id==1 {"serverMessageId"}else{"clientMessageId"})?,"result":value(node,"result")?}})
        }
        0x0100 => {
            json!({"type":"registration","data":{"provinceId":value(node,"provinceId")?,"cityId":value(node,"cityId")?,"manufacturer":raw(node,"manufacturerId")?,"terminalModel":raw(node,"terminalType")?,"terminalId":raw(node,"terminalId")?,"plateColor":value(node,"color")?,"vehicleIdentification":value(node,"carIdentifier")?}})
        }
        0x8100 => {
            json!({"type":"registrationAck","data":{"replySerialNumber":value(node,"clientFlowId")?,"result":value(node,"result")?,"authenticationCode":optional(node,"authCode")}})
        }
        0x0102 => {
            let mut data = json!({"authenticationCode":value(node,"authenticationCode")?});
            if version == ProtocolVersion::V2019 {
                data["imei"] = value(node, "imei")?;
                let original = value(node, "softwareVersion")?;
                let text = original
                    .as_str()
                    .ok_or_else(|| failure("reference software version is not textual"))?;
                // Only the protocol-defined trailing NUL padding is normalized.
                // The unmodified value and bytes remain in referenceOriginal.
                data["softwareVersion"] = json!(text.trim_end_matches('\0'));
            }
            json!({"type":"authentication","data":data})
        }
        0x0200 => json!({"type":"position","data":position(node)?}),
        0x0201 => {
            json!({"type":"positionReply","data":{"replySerialNumber":value(node,"flowId")?,"position":position(field(node,"locationMessage")?)?}})
        }
        0x0704 => {
            let list = field(node, "itemList")?;
            let records = children(list)
                .iter()
                .filter(|n| n["kind"] == "COLLECTION_ITEM")
                .map(|item| position(field(item, "locationData")?))
                .collect::<Result<Vec<_>>>()?;
            if records.len() as u64 != number(node, "count")? {
                return Err(failure(
                    "reference batch count does not match trace record count",
                ));
            }
            let kind = match number(node, "type")? {
                0 => "normal",
                1 => "blindArea",
                _ => return Err(failure("reference batch has unknown type")),
            };
            json!({"type":"batchLocation","data":{"kind":kind,"records":records}})
        }
        0x8106 => {
            let ids = children(field(node, "parameterIdList")?)
                .iter()
                .filter(|n| n["kind"] == "COLLECTION_ITEM")
                .map(|n| {
                    value(n, "value").or_else(|_| {
                        n.get("value")
                            .filter(|v| v.is_number())
                            .cloned()
                            .ok_or_else(|| failure("reference query parameter ID is not numeric"))
                    })
                })
                .collect::<Result<Vec<_>>>()?;
            if ids.len() as u64 != number(node, "parameterCount")? {
                return Err(failure("reference query count mismatch"));
            }
            json!({"type":"querySpecificParameters","data":{"ids":ids}})
        }
        0x0104 | 0x8103 => {
            let items = children(field(
                node,
                if id == 0x0104 {
                    "parameterItems"
                } else {
                    "parameterItemList"
                },
            )?)
            .iter()
            .filter(|n| n["kind"] == "COLLECTION_ITEM")
            .map(|item| {
                Ok(json!({"id":value(item,"parameterId")?,"value":raw(item,"parameterValue")?}))
            })
            .collect::<Result<Vec<_>>>()?;
            if items.len() as u64 != number(node, "parameterCount")? {
                return Err(failure("reference parameter count mismatch"));
            }
            if id == 0x0104 {
                json!({"type":"parameterReply","data":{"replySerialNumber":value(node,"flowId")?,"items":items}})
            } else {
                json!({"type":"setParameters","data":{"items":items}})
            }
        }
        0x8300 => {
            let mut data = json!({"flags":value(node,"identifier")?,"text":value(node,"text")?});
            if version == ProtocolVersion::V2019 {
                data["textType"] = value(node, "textType")?;
            }
            json!({"type":"text","data":data})
        }
        0x0107 => {
            json!({"type":"propertiesReply","data":{"terminalType":value(node,"type")?,"manufacturer":raw(node,"manufacturerId")?,"terminalModel":raw(node,"terminalType")?,"terminalId":raw(node,"terminalId")?,"iccid":value(node,"iccid")?,"hardwareVersion":value(node,"hardwareVersion")?,"firmwareVersion":value(node,"firmwareVersion")?,"gnss":value(node,"gnssModelProperty")?,"communication":value(node,"communicationModelProperty")?}})
        }
        _ => {
            return Err(unsupported(format!(
                "no mapped reference trace for 0x{id:04X}"
            )));
        }
    };
    serde_json::from_value(model)
        .map_err(|error| failure(format!("reference fields do not fit public model: {error}")))
}
fn position(node: &Value) -> Result<Value> {
    let time = value(node, "time")?;
    let text = time
        .as_str()
        .ok_or_else(|| failure("reference location time is not textual"))?;
    let parts = text.split(['-', ' ', 'T', ':']).collect::<Vec<_>>();
    if parts.len() != 6 {
        return Err(failure(
            "reference time does not contain six calendar fields",
        ));
    }
    let numbers = parts
        .iter()
        .map(|n| {
            n.parse::<u16>()
                .map_err(|_| failure("invalid reference calendar value"))
        })
        .collect::<Result<Vec<_>>>()?;
    let time = json!({"year":numbers[0],"month":numbers[1],"day":numbers[2],"hour":numbers[3],"minute":numbers[4],"second":numbers[5]});
    // Preserve exact TLV order and duplicate/unknown IDs from the reference's field bytes.
    // Java's Map value alone cannot express these, and is never substituted for them.
    let mut extras = Vec::new();
    if let Ok(extra) = field(node, "extraItems")
        && extra["status"] != "SKIPPED"
    {
        let entries = children(extra)
            .iter()
            .filter(|n| n["kind"] == "MAP_ENTRY")
            .collect::<Vec<_>>();
        let bytes = if !entries.is_empty() {
            let mut bytes = Vec::new();
            for entry in entries {
                bytes.extend_from_slice(hex(entry)?.as_bytes());
            }
            HexBytes::from(bytes)
        } else if extra["byteStart"]
            .as_u64()
            .zip(extra["byteEnd"].as_u64())
            .is_some_and(|(start, end)| start == end)
        {
            HexBytes::from(Vec::new())
        } else {
            hex(extra)?
        };
        let mut reader = ByteReader::new(bytes.as_bytes());
        while reader.remaining() > 0 {
            let id = reader.u8("reference.extraItems.id")?;
            let length = reader.u8("reference.extraItems.length")? as usize;
            extras.push(json!({"id":id,"value":HexBytes::from(reader.take(length,"reference.extraItems.value")?.to_vec())}));
        }
    }
    Ok(
        json!({"alarm":value(node,"alarmFlag")?,"status":value(node,"status")?,"latitude":value(node,"latitude")?,"longitude":value(node,"longitude")?,"altitude":value(node,"altitude")?,"speed":value(node,"speed")?,"direction":value(node,"direction")?,"time":time,"extras":extras}),
    )
}
