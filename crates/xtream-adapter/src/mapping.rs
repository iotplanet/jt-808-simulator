use crate::catalog::unsupported;
use jt808_protocol::*;
use serde_json::{Value, json};

/// Maps public business values to the known Java DTO. It never calls local message encoding.
pub fn to_entity(body: &MessageBody, version: ProtocolVersion) -> Result<Value> {
    if !message_capabilities().iter().any(|capability| {
        capability.message_id == body.message_id() && capability.versions.contains(&version)
    }) {
        return Err(unsupported(
            "message is not applicable to the requested edition",
        ));
    }
    Ok(match body {
        MessageBody::TerminalAck(v) => {
            json!({"serverFlowId":v.reply_serial_number,"serverMessageId":v.reply_message_id,"result":v.result})
        }
        MessageBody::PlatformAck(v) => {
            json!({"clientFlowId":v.reply_serial_number,"clientMessageId":v.reply_message_id,"result":v.result})
        }
        MessageBody::Heartbeat
        | MessageBody::Logout
        | MessageBody::PositionQuery
        | MessageBody::QueryParameters
        | MessageBody::QueryProperties => json!({}),
        MessageBody::Registration(v) => {
            let (manufacturer, model, id) = match version {
                ProtocolVersion::V2011 => (5, 8, 7),
                ProtocolVersion::V2013 => (5, 20, 7),
                ProtocolVersion::V2019 => (11, 30, 30),
            };
            json!({"provinceId":v.province_id,"cityId":v.city_id,"manufacturerId":fixed_string(&v.manufacturer,manufacturer)?,"terminalType":fixed_string(&v.terminal_model,model)?,"terminalId":fixed_string(&v.terminal_id,id)?,"color":v.plate_color,"carIdentifier":v.vehicle_identification})
        }
        MessageBody::RegistrationAck(v) => {
            json!({"clientFlowId":v.reply_serial_number,"result":v.result,"authCode":v.authentication_code})
        }
        MessageBody::Authentication(v) => {
            let software = v
                .software_version
                .as_deref()
                .map(|s| fixed_string(&encode_gbk(s, 20)?.into(), 20))
                .transpose()?;
            json!({"authenticationCode":v.authentication_code,"imei":v.imei,"softwareVersion":software})
        }
        MessageBody::Position(v) => position(v)?,
        MessageBody::PositionReply(v) => {
            json!({"flowId":v.reply_serial_number,"locationMessage":position(&v.position)?})
        }
        MessageBody::BatchLocation(v) => {
            if version == ProtocolVersion::V2011 {
                return Err(unsupported("0x0704 is not applicable to 2011"));
            }
            json!({"count":v.records.len(),"type":match v.kind {BatchLocationType::Normal=>0,BatchLocationType::BlindArea=>1},"itemList":v.records.iter().map(|p|position(p).map(|p|json!({"locationData":p}))).collect::<Result<Vec<_>>>()?})
        }
        MessageBody::QuerySpecificParameters(v) => {
            json!({"parameterCount":v.ids.len(),"parameterIdList":v.ids.iter().map(|id|json!({"value":id})).collect::<Vec<_>>()})
        }
        MessageBody::Text(v) => json!({"identifier":v.flags,"textType":v.text_type,"text":v.text}),
        MessageBody::PropertiesReply(v) => {
            let (model, id) = if version == ProtocolVersion::V2019 {
                (30, 30)
            } else {
                (20, 7)
            };
            json!({"type":v.terminal_type,"manufacturerId":fixed_string(&v.manufacturer,5)?,"terminalType":fixed_string(&v.terminal_model,model)?,"terminalId":fixed_string(&v.terminal_id,id)?,"iccid":v.iccid,"hardwareVersion":v.hardware_version,"firmwareVersion":v.firmware_version,"gnssModelProperty":v.gnss,"communicationModelProperty":v.communication})
        }
        _ => {
            return Err(unsupported(
                "this public message has no lossless reference encode DTO mapping",
            ));
        }
    })
}
// The existing Java DTO uses GBK String fields for BYTE[n]. Its length metadata
// governs reads, so supply the exact padded value on writes. Never send Hex text
// or replace unrepresentable bytes: arbitrary BYTE[n] remains unsupported.
fn fixed_string(raw: &HexBytes, width: usize) -> Result<String> {
    if raw.as_bytes().len() > width {
        return Err(unsupported(
            "fixed reference field exceeds its protocol width",
        ));
    }
    let mut bytes = raw.as_bytes().to_vec();
    bytes.resize(width, 0);
    let text = decode_gbk(&bytes)
        .map_err(|_| unsupported("Java String DTO cannot represent these raw field bytes"))?;
    if encode_gbk(&text, width).ok().as_deref() != Some(bytes.as_slice()) {
        return Err(unsupported(
            "Java String DTO cannot losslessly round-trip these raw field bytes",
        ));
    }
    Ok(text)
}
fn position(v: &Position) -> Result<Value> {
    if !v.extras.is_empty() {
        return Err(unsupported(
            "Java extraItems Map cannot preserve ordered raw TLVs; reference encoding with position extras is unsupported",
        ));
    }
    let time = format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        v.time.year(),
        v.time.month(),
        v.time.day(),
        v.time.hour(),
        v.time.minute(),
        v.time.second()
    );
    Ok(
        json!({"alarmFlag":v.alarm,"status":v.status,"latitude":v.latitude,"longitude":v.longitude,"altitude":v.altitude,"speed":v.speed,"direction":v.direction,"time":time,"extraItems":null}),
    )
}
pub fn body_length(body: &MessageBody, version: ProtocolVersion) -> Result<usize> {
    let gbk = |text: &str| encode_gbk(text, usize::MAX).map(|bytes| bytes.len());
    Ok(match body {
        MessageBody::TerminalAck(_) | MessageBody::PlatformAck(_) => 5,
        MessageBody::Heartbeat
        | MessageBody::Logout
        | MessageBody::PositionQuery
        | MessageBody::QueryParameters
        | MessageBody::QueryProperties => 0,
        MessageBody::Registration(v) => {
            let widths = match version {
                ProtocolVersion::V2011 => 25,
                ProtocolVersion::V2013 => 37,
                ProtocolVersion::V2019 => 76,
            };
            widths + gbk(&v.vehicle_identification)?
        }
        MessageBody::RegistrationAck(v) => {
            3 + v
                .authentication_code
                .as_ref()
                .map(|s| gbk(s))
                .transpose()?
                .unwrap_or_default()
        }
        MessageBody::Authentication(v) => {
            gbk(&v.authentication_code)?
                + if version == ProtocolVersion::V2019 {
                    1 + 15 + 20
                } else {
                    0
                }
        }
        MessageBody::Position(v) => {
            28 + v
                .extras
                .iter()
                .map(|x| 2 + x.value.as_bytes().len())
                .sum::<usize>()
        }
        MessageBody::PositionReply(v) => {
            2 + body_length(&MessageBody::Position(v.position.clone()), version)?
        }
        MessageBody::BatchLocation(v) => {
            3 + v
                .records
                .iter()
                .map(|p| body_length(&MessageBody::Position(p.clone()), version).map(|len| len + 2))
                .collect::<Result<Vec<_>>>()?
                .iter()
                .sum::<usize>()
        }
        MessageBody::QuerySpecificParameters(v) => 1 + v.ids.len() * 4,
        MessageBody::Text(v) => {
            (if version == ProtocolVersion::V2019 {
                2
            } else {
                1
            }) + gbk(&v.text)?
        }
        MessageBody::PropertiesReply(v) => {
            let fixed = if version == ProtocolVersion::V2019 {
                81
            } else {
                48
            };
            fixed + gbk(&v.hardware_version)? + gbk(&v.firmware_version)?
        }
        _ => return Err(unsupported("cannot establish reference body size")),
    })
}
