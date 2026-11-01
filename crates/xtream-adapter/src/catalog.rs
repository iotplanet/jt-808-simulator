use jt808_protocol::{ErrorCategory, ProtocolVersion, Result, SimulatorError};
use jt808_testkit::{CodecMessage, ReferenceCapabilities, ReferenceMessageCapability};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntityBinding {
    pub version: ProtocolVersion,
    pub message_id: u16,
    pub target_class: String,
    pub encode: bool,
    pub decode: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub bindings: Vec<EntityBinding>,
    pub original: Value,
    pub limitations: Vec<String>,
}
impl Catalog {
    pub fn from_options(original: Value) -> Result<Self> {
        let entries = original
            .get("classMetadata")
            .and_then(Value::as_array)
            .ok_or_else(|| failure("codec-options is missing classMetadata"))?;
        let mut bindings = Vec::new();
        for version in [
            ProtocolVersion::V2011,
            ProtocolVersion::V2013,
            ProtocolVersion::V2019,
        ] {
            for capability in jt808_protocol::message_capabilities() {
                if !capability.versions.contains(&version) {
                    continue;
                }
                let candidates = classes(capability.message_id, version);
                if let Some((entry, _)) = candidates.iter().find_map(|class| {
                    entries
                        .iter()
                        .find(|entry| {
                            entry["messageId"].as_u64() == Some(u64::from(capability.message_id))
                                && entry["targetClass"]
                                    .as_str()
                                    .is_some_and(|name| name.rsplit('.').next() == Some(class))
                        })
                        .map(|entry| (entry, class))
                }) {
                    // These Java DTOs expose ByteArrayContainer interfaces that the stock
                    // dashboard ObjectMapper cannot construct from a public raw byte value.
                    let encode = !matches!(capability.message_id, 0x0104 | 0x8103);
                    bindings.push(EntityBinding {
                        version,
                        message_id: capability.message_id,
                        target_class: entry["targetClass"].as_str().expect("matched class").into(),
                        encode,
                        decode: true,
                    });
                }
            }
        }
        Ok(Self {bindings,original,limitations:vec![
            "Only discovered entities with an explicit adapter mapping are advertised; other classes are unsupported.".into(),
            "decode-with-entity has no explicit version parameter; legacy version inference remains controlled by the reference server and may be unobservable in its trace.".into(),
            "Reference subpacket encoding generates its own per-packet flow IDs; exact fixed-flow subpacket encoding is unsupported.".into(),
            "Position extraItems is a Java Map: duplicate IDs and public ordered TLV encoding cannot be represented losslessly; those encode inputs are unsupported.".into(),
            "Parameter byte-container entities are decode-only; the stock dashboard ObjectMapper cannot construct their interfaces.".into(),
            "The 2013 property DTO omits GNSS/communication bytes; only the mapped 2019 property entity is advertised.".into(),
        ]})
    }
    pub fn binding(
        &self,
        version: ProtocolVersion,
        id: u16,
        encode: bool,
    ) -> Result<&EntityBinding> {
        self.bindings
            .iter()
            .find(|b| {
                b.version == version
                    && b.message_id == id
                    && if encode { b.encode } else { b.decode }
            })
            .ok_or_else(|| {
                unsupported(format!(
                    "reference has no mapped {} capability for {version} 0x{id:04X}",
                    if encode { "encode" } else { "decode" }
                ))
            })
    }
    pub fn capabilities(&self) -> ReferenceCapabilities {
        ReferenceCapabilities {
            id: "xtream-codec".into(),
            description: "Optional xtream-codec dashboard HTTP reference".into(),
            messages: self
                .bindings
                .iter()
                .map(|b| ReferenceMessageCapability {
                    version: b.version,
                    message_id: b.message_id,
                    encode: b.encode,
                    decode: b.decode,
                })
                .collect(),
            exact_wire_comparison: true,
            explicit_decode_version: false,
            limitations: self.limitations.clone(),
        }
    }
    pub fn encode_request(&self, message: &CodecMessage) -> Result<Value> {
        let version = message
            .header
            .version
            .ok_or_else(|| unsupported("explicit encoding version is required"))?;
        let binding = self.binding(version, message.header.message_id, true)?;
        if message.header.message_id != message.body.message_id()
            || message.header.packet.is_some()
            || message.header.encryption != 0
        {
            return Err(unsupported(
                "reference structured encoding requires a matching message ID, no pre-existing packet header and no encryption",
            ));
        }
        if !(1..=1023).contains(&message.max_body_bytes_per_frame) {
            return Err(unsupported("body frame limit must be 1..1023"));
        }
        let body_data = crate::mapping::to_entity(&message.body, version)?;
        let body_length = crate::mapping::body_length(&message.body, version)?;
        if body_length > message.max_body_bytes_per_frame {
            return Err(unsupported(
                "reference cannot fix flow IDs for subpacket encoding; use local fragmentation and reference decoding instead",
            ));
        }
        // maxPackageSize is the complete unescaped frame size, not the body limit.
        let overhead = if version == ProtocolVersion::V2019 {
            20
        } else {
            15
        };
        Ok(
            json!({"version":format!("VERSION_{version}"),"terminalId":message.header.phone_number.encoded(version)?,"messageId":message.header.message_id,"flowId":message.header.serial_number,"reversedBit15InHeader":u8::from(message.header.reserved),"maxPackageSize":(message.max_body_bytes_per_frame+overhead).max(25),"encryptionType":0,"bodyClass":binding.target_class,"bodyData":body_data}),
        )
    }
}
fn classes(id: u16, version: ProtocolVersion) -> Vec<&'static str> {
    match id {
        0x0001 => vec!["BuiltinMessage0001"],
        0x8001 => vec!["BuiltinMessage8001"],
        0x0002 => vec!["BuiltinMessage0002"],
        0x0003 => vec!["BuiltinMessage0003"],
        0x0100 => vec![
            match version {
                ProtocolVersion::V2011 => "BuiltinMessage0100V2011",
                ProtocolVersion::V2013 => "BuiltinMessage0100V2013",
                ProtocolVersion::V2019 => "BuiltinMessage0100V2019",
            },
            "BuiltinMessage0100AllInOne",
        ],
        0x0102 => vec![
            match version {
                ProtocolVersion::V2011 => "BuiltinMessage0102V2011",
                ProtocolVersion::V2013 => "BuiltinMessage0102V2013",
                ProtocolVersion::V2019 => "BuiltinMessage0102V2019",
            },
            "BuiltinMessage0102AllInOne",
        ],
        0x8100 => vec!["BuiltinMessage8100"],
        0x0200 => vec!["BuiltinMessage0200"],
        0x0201 => vec!["BuiltinMessage0201"],
        0x0704 => vec!["BuiltinMessage0704"],
        0x8103 => vec!["BuiltinMessage8103Sample1"],
        0x0104 => vec!["BuiltinMessage0104"],
        0x8104 => vec!["BuiltinMessage8104"],
        0x8106 => vec!["BuiltinMessage8106"],
        0x8107 => vec!["BuiltinMessage8107"],
        0x8201 => vec!["BuiltinMessage8201"],
        0x0107 if version == ProtocolVersion::V2019 => vec!["BuiltinMessage0107V2019"],
        0x8300 => vec![if version == ProtocolVersion::V2019 {
            "BuiltinMessage8300V2019"
        } else {
            "BuiltinMessage8300"
        }],
        _ => Vec::new(),
    }
}
pub(crate) fn failure(message: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::ReferenceUnavailable, message)
}
pub(crate) fn unsupported(message: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::UnsupportedMessage, message)
}
