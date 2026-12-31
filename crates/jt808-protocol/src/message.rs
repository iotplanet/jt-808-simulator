use crate::batch::{self, BatchLocation};
use crate::equipment::{self, TerminalProperties, TextMessage};
use crate::parameter::{self, ParameterList, ParameterReply, SpecificParameterQuery};
use crate::position::{self, Position, PositionReply};
use crate::registration::{self, Authentication, Registration, RegistrationAck};
use crate::{
    ByteRange, ByteReader, DataSpan, DataView, ErrorCategory, FieldTrace, HexBytes,
    ProtocolVersion, Result, SimulatorError,
};
use serde::{Deserialize, Serialize};
use serde_json::json;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CommonAck {
    pub reply_serial_number: u16,
    pub reply_message_id: u16,
    /// Numeric code retained even when the peer uses an extension result.
    pub result: u8,
}

/// Public bodies use semantic names; their standard message IDs are unambiguous.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    content = "data",
    rename_all = "camelCase",
    deny_unknown_fields
)]
pub enum MessageBody {
    TerminalAck(CommonAck),
    PlatformAck(CommonAck),
    Heartbeat,
    Logout,
    Registration(Registration),
    RegistrationAck(RegistrationAck),
    Authentication(Authentication),
    Position(Position),
    PositionQuery,
    PositionReply(PositionReply),
    SetParameters(ParameterList),
    QueryParameters,
    QuerySpecificParameters(SpecificParameterQuery),
    ParameterReply(ParameterReply),
    QueryProperties,
    PropertiesReply(TerminalProperties),
    Text(TextMessage),
    BatchLocation(BatchLocation),
}

impl MessageBody {
    pub fn message_id(&self) -> u16 {
        match self {
            Self::TerminalAck(_) => 0x0001,
            Self::PlatformAck(_) => 0x8001,
            Self::Heartbeat => 0x0002,
            Self::Logout => 0x0003,
            Self::Registration(_) => 0x0100,
            Self::RegistrationAck(_) => 0x8100,
            Self::Authentication(_) => 0x0102,
            Self::Position(_) => 0x0200,
            Self::PositionQuery => 0x8201,
            Self::PositionReply(_) => 0x0201,
            Self::SetParameters(_) => 0x8103,
            Self::QueryParameters => 0x8104,
            Self::QuerySpecificParameters(_) => 0x8106,
            Self::ParameterReply(_) => 0x0104,
            Self::QueryProperties => 0x8107,
            Self::PropertiesReply(_) => 0x0107,
            Self::Text(_) => 0x8300,
            Self::BatchLocation(_) => 0x0704,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DecodedBody {
    pub body: MessageBody,
    pub fields: Vec<FieldTrace>,
}

/// Encode a logical body, before packet splitting or frame construction.
pub fn encode_body(version: ProtocolVersion, body: &MessageBody) -> Result<Vec<u8>> {
    ensure_applicable(body.message_id(), Some(version))?;
    let mut output = Vec::new();
    match body {
        MessageBody::TerminalAck(ack) | MessageBody::PlatformAck(ack) => {
            output.extend(ack.reply_serial_number.to_be_bytes());
            output.extend(ack.reply_message_id.to_be_bytes());
            output.push(ack.result);
        }
        MessageBody::Heartbeat | MessageBody::Logout => {}
        MessageBody::Registration(value) => {
            registration::encode_registration(version, value, &mut output)?
        }
        MessageBody::RegistrationAck(value) => registration::encode_ack(value, &mut output)?,
        MessageBody::Authentication(value) => {
            registration::encode_authentication(version, value, &mut output)?
        }
        MessageBody::Position(value) => position::encode_position(value, &mut output, "body")?,
        MessageBody::PositionQuery => {}
        MessageBody::PositionReply(value) => {
            output.extend(value.reply_serial_number.to_be_bytes());
            position::encode_position(&value.position, &mut output, "body.position")?;
        }
        MessageBody::SetParameters(value) => {
            parameter::encode_parameters(&value.items, &mut output)?
        }
        MessageBody::QueryParameters => {}
        MessageBody::QuerySpecificParameters(value) => parameter::encode_query(value, &mut output)?,
        MessageBody::ParameterReply(value) => {
            output.extend(value.reply_serial_number.to_be_bytes());
            parameter::encode_parameters(&value.items, &mut output)?;
        }
        MessageBody::QueryProperties => {}
        MessageBody::PropertiesReply(value) => {
            equipment::encode_properties(version, value, &mut output)?
        }
        MessageBody::Text(value) => equipment::encode_text(version, value, &mut output)?,
        MessageBody::BatchLocation(value) => batch::encode_batch(value, &mut output)?,
    }
    Ok(output)
}

/// Version-independent legacy bodies can be decoded without inventing a version.
pub fn decode_body(
    message_id: u16,
    version: Option<ProtocolVersion>,
    bytes: &[u8],
) -> Result<DecodedBody> {
    decode_body_with_trace(message_id, version, bytes, true)
}

pub fn decode_body_with_trace(
    message_id: u16,
    version: Option<ProtocolVersion>,
    bytes: &[u8],
    tracing: bool,
) -> Result<DecodedBody> {
    decode_limited(message_id, version, bytes, tracing, usize::MAX)
}
pub(crate) fn decode_limited(
    message_id: u16,
    version: Option<ProtocolVersion>,
    bytes: &[u8],
    tracing: bool,
    limit: usize,
) -> Result<DecodedBody> {
    ensure_applicable(message_id, version)?;
    let mut r = BodyReader::with_trace(bytes, tracing, limit);
    let body = match message_id {
        0x0001 | 0x8001 => {
            let ack = CommonAck {
                reply_serial_number: r.u16("body.replySerialNumber")?,
                reply_message_id: r.u16("body.replyMessageId")?,
                result: r.u8("body.result")?,
            };
            if message_id == 0x0001 {
                MessageBody::TerminalAck(ack)
            } else {
                MessageBody::PlatformAck(ack)
            }
        }
        0x0002 => MessageBody::Heartbeat,
        0x0003 => MessageBody::Logout,
        0x0100 => MessageBody::Registration(registration::decode_registration(
            required_version(version)?,
            &mut r,
        )?),
        0x8100 => MessageBody::RegistrationAck(registration::decode_ack(&mut r)?),
        0x0102 => MessageBody::Authentication(registration::decode_authentication(
            version.unwrap_or(ProtocolVersion::V2013),
            &mut r,
        )?),
        0x0200 => MessageBody::Position(position::decode_position(&mut r, "body")?),
        0x8201 => MessageBody::PositionQuery,
        0x0201 => MessageBody::PositionReply(PositionReply {
            reply_serial_number: r.u16("body.replySerialNumber")?,
            position: position::decode_position(&mut r, "body.position")?,
        }),
        0x8103 => MessageBody::SetParameters(ParameterList {
            items: parameter::decode_parameters(&mut r)?,
        }),
        0x8104 => MessageBody::QueryParameters,
        0x8106 => MessageBody::QuerySpecificParameters(parameter::decode_query(&mut r)?),
        0x0104 => MessageBody::ParameterReply(ParameterReply {
            reply_serial_number: r.u16("body.replySerialNumber")?,
            items: parameter::decode_parameters(&mut r)?,
        }),
        0x8107 => MessageBody::QueryProperties,
        0x0107 => MessageBody::PropertiesReply(equipment::decode_properties(
            required_version(version)?,
            &mut r,
        )?),
        0x8300 => MessageBody::Text(equipment::decode_text(
            version.unwrap_or(ProtocolVersion::V2013),
            &mut r,
        )?),
        0x0704 => MessageBody::BatchLocation(batch::decode_batch(&mut r)?),
        _ => {
            return Err(SimulatorError::new(
                ErrorCategory::UnsupportedMessage,
                format!("message 0x{message_id:04X} has no structured codec"),
            )
            .at("header.messageId")
            .with_raw(bytes));
        }
    };
    r.check_limit()?;
    r.reader.finish("body")?;
    Ok(DecodedBody {
        body,
        fields: r.fields,
    })
}

/// Reads and traces one body view. Nested codecs share this cursor and field paths.
pub(crate) struct BodyReader<'a> {
    pub(crate) reader: ByteReader<'a>,
    source: &'a [u8],
    pub(crate) fields: Vec<FieldTrace>,
    tracing: bool,
    limit: usize,
    exceeded: bool,
}

impl<'a> BodyReader<'a> {
    pub(crate) fn source(&self) -> &'a [u8] {
        self.source
    }
    pub(crate) fn tracing(&self) -> bool {
        self.tracing
    }
    pub(crate) fn remaining_fields(&self) -> usize {
        self.limit.saturating_sub(self.fields.len())
    }
    pub(crate) fn check_limit(&self) -> Result<()> {
        if self.exceeded {
            Err(SimulatorError::new(
                ErrorCategory::Capacity,
                "trace field limit exceeded",
            ))
        } else {
            Ok(())
        }
    }
    pub(crate) fn with_trace(source: &'a [u8], tracing: bool, limit: usize) -> Self {
        Self {
            reader: ByteReader::new(source),
            source,
            fields: Vec::new(),
            limit,
            exceeded: false,
            tracing,
        }
    }
    fn record(&mut self, path: &str, start: usize, value: serde_json::Value) {
        if !self.tracing {
            return;
        }
        if self.remaining_fields() == 0 {
            self.exceeded = true;
            return;
        }
        let end = self.reader.position();
        self.fields.push(FieldTrace {
            path: path.into(),
            raw_hex: HexBytes::from(self.source[start..end].to_vec()),
            value,
            span: DataSpan {
                view: DataView::Body,
                range: ByteRange { start, end },
            },
        });
    }
    pub(crate) fn u8(&mut self, path: &str) -> Result<u8> {
        let start = self.reader.position();
        let value = self.reader.u8(path)?;
        self.record(path, start, json!(value));
        Ok(value)
    }
    pub(crate) fn u16(&mut self, path: &str) -> Result<u16> {
        let start = self.reader.position();
        let value = self.reader.u16(path)?;
        self.record(path, start, json!(value));
        Ok(value)
    }
    pub(crate) fn u32(&mut self, path: &str) -> Result<u32> {
        let start = self.reader.position();
        let value = self.reader.u32(path)?;
        self.record(path, start, json!(value));
        Ok(value)
    }
    pub(crate) fn calendar(&mut self, path: &str) -> Result<crate::BcdDateTime> {
        let start = self.reader.position();
        let bytes = self.reader.take(6, path)?;
        let value = crate::BcdDateTime::decode(bytes).map_err(|mut error| {
            let suffix = error
                .path
                .as_deref()
                .unwrap_or("time")
                .strip_prefix("time")
                .unwrap_or("");
            error.path = Some(format!("{path}{suffix}"));
            error
        })?;
        self.record(path, start, json!(value));
        Ok(value)
    }
    pub(crate) fn bytes(&mut self, count: usize, path: &str) -> Result<HexBytes> {
        let start = self.reader.position();
        let value = HexBytes::from(self.reader.take(count, path)?.to_vec());
        self.record(path, start, json!(value));
        Ok(value)
    }
    pub(crate) fn text(&mut self, count: usize, fixed: bool, path: &str) -> Result<String> {
        let start = self.reader.position();
        let bytes = self.reader.take(count, path)?;
        let end = if fixed {
            bytes.iter().rposition(|&b| b != 0).map_or(0, |i| i + 1)
        } else {
            bytes.len()
        };
        let value = crate::decode_gbk(&bytes[..end]).map_err(|e| e.at(path))?;
        self.record(path, start, json!(value));
        Ok(value)
    }
}

pub(crate) fn required_version(version: Option<ProtocolVersion>) -> Result<ProtocolVersion> {
    version.ok_or_else(|| {
        SimulatorError::new(
            ErrorCategory::VersionConflict,
            "select 2011 or 2013 to decode this legacy body",
        )
        .at("header.version")
    })
}

pub(crate) fn ensure_applicable(id: u16, version: Option<ProtocolVersion>) -> Result<()> {
    if matches!(id, 0x8106 | 0x8107 | 0x0107 | 0x0704)
        && required_version(version)? == ProtocolVersion::V2011
    {
        return Err(SimulatorError::new(
            ErrorCategory::UnsupportedMessage,
            format!("0x{id:04X} is not applicable to JT/T 808-2011; raw mode is available"),
        )
        .at("header.messageId"));
    }
    Ok(())
}

pub(crate) fn byte_count(count: usize, path: &str) -> Result<u8> {
    u8::try_from(count).map_err(|_| {
        SimulatorError::new(
            ErrorCategory::InvalidLength,
            "count or length exceeds BYTE capacity",
        )
        .at(path)
    })
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageCapability {
    pub message_id: u16,
    pub name: &'static str,
    pub versions: &'static [ProtocolVersion],
}
pub fn message_capabilities() -> &'static [MessageCapability] {
    use ProtocolVersion::*;
    const ALL: &[ProtocolVersion] = &[V2011, V2013, V2019];
    const MODERN: &[ProtocolVersion] = &[V2013, V2019];
    const CAPABILITIES: &[MessageCapability] = &[
        MessageCapability {
            message_id: 0x0001,
            name: "terminalAck",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x8001,
            name: "platformAck",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x0002,
            name: "heartbeat",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x0003,
            name: "logout",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x0100,
            name: "registration",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x8100,
            name: "registrationAck",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x0102,
            name: "authentication",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x0200,
            name: "position",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x8201,
            name: "positionQuery",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x0201,
            name: "positionReply",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x8103,
            name: "setParameters",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x8104,
            name: "queryParameters",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x0104,
            name: "parameterReply",
            versions: ALL,
        },
        MessageCapability {
            message_id: 0x8106,
            name: "querySpecificParameters",
            versions: MODERN,
        },
        MessageCapability {
            message_id: 0x8107,
            name: "queryProperties",
            versions: MODERN,
        },
        MessageCapability {
            message_id: 0x0107,
            name: "propertiesReply",
            versions: MODERN,
        },
        MessageCapability {
            message_id: 0x0704,
            name: "batchLocation",
            versions: MODERN,
        },
        MessageCapability {
            message_id: 0x8300,
            name: "text",
            versions: ALL,
        },
    ];
    CAPABILITIES
}

pub(crate) fn put_fixed_bytes(
    output: &mut Vec<u8>,
    bytes: &HexBytes,
    width: usize,
    path: &str,
) -> Result<()> {
    if bytes.as_bytes().len() > width {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidLength,
            format!("field exceeds {width} bytes"),
        )
        .at(path)
        .with_raw(bytes.as_bytes()));
    }
    output.extend(bytes.as_bytes());
    output.resize(output.len() + width - bytes.as_bytes().len(), 0);
    Ok(())
}

pub(crate) fn put_text(
    output: &mut Vec<u8>,
    text: &str,
    limit: usize,
    fixed: bool,
    path: &str,
) -> Result<()> {
    let bytes = if fixed {
        crate::encode_gbk_fixed(text, limit)
    } else {
        crate::encode_gbk(text, limit)
    }
    .map_err(|e| e.at(path))?;
    output.extend(bytes);
    Ok(())
}
