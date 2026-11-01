use crate::{
    ErrorCategory, PhoneNumber, ProtocolVersion, Result, SimulatorError, decode_bcd, encode_bcd,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum WireFormat {
    Legacy,
    Version2019,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PacketInfo {
    pub total: u16,
    pub index: u16,
}

impl PacketInfo {
    pub fn validate(self) -> Result<()> {
        if self.total == 0 || self.index == 0 || self.index > self.total {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidField,
                "subpacket requires 1 <= index <= total <= 65535",
            )
            .at("header.packet"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FrameHeader {
    pub message_id: u16,
    /// None preserves an unconfigured legacy header's 2011/2013 ambiguity.
    pub version: Option<ProtocolVersion>,
    pub phone_number: PhoneNumber,
    pub serial_number: u16,
    pub encryption: u8,
    pub packet: Option<PacketInfo>,
    pub reserved: bool,
}

impl FrameHeader {
    pub fn new(
        version: ProtocolVersion,
        message_id: u16,
        phone_number: PhoneNumber,
        serial_number: u16,
    ) -> Self {
        Self {
            message_id,
            version: Some(version),
            phone_number,
            serial_number,
            encryption: 0,
            packet: None,
            reserved: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedHeader {
    pub header: FrameHeader,
    pub wire_format: WireFormat,
    pub body_length: u16,
    pub header_length: usize,
}

/// Encode only the unescaped header. Framing supplies the actual body length.
pub fn encode_header(header: &FrameHeader, body_length: usize) -> Result<Vec<u8>> {
    let version = header.version.ok_or_else(|| {
        SimulatorError::new(
            ErrorCategory::Configuration,
            "encoding requires an explicit protocol version",
        )
        .at("header.version")
    })?;
    if body_length > 1023 {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidLength,
            "single-frame body exceeds 1023 bytes",
        )
        .at("header.bodyLength"));
    }
    if header.encryption > 7 {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidField,
            "encryption selector exceeds three bits",
        )
        .at("header.encryption"));
    }
    if let Some(packet) = header.packet {
        packet.validate()?;
    }
    let mut properties = body_length as u16 | u16::from(header.encryption) << 10;
    if header.packet.is_some() {
        properties |= 1 << 13;
    }
    if version == ProtocolVersion::V2019 {
        properties |= 1 << 14;
    }
    if header.reserved {
        properties |= 1 << 15;
    }
    let mut bytes = Vec::with_capacity(21);
    bytes.extend_from_slice(&header.message_id.to_be_bytes());
    bytes.extend_from_slice(&properties.to_be_bytes());
    if version == ProtocolVersion::V2019 {
        bytes.push(1);
    }
    bytes.extend_from_slice(&encode_bcd(&header.phone_number.encoded(version)?)?);
    bytes.extend_from_slice(&header.serial_number.to_be_bytes());
    if let Some(packet) = header.packet {
        bytes.extend_from_slice(&packet.total.to_be_bytes());
        bytes.extend_from_slice(&packet.index.to_be_bytes());
    }
    Ok(bytes)
}

/// Decode a header from unescaped data, without guessing a legacy body version.
pub fn decode_header(
    bytes: &[u8],
    configured_version: Option<ProtocolVersion>,
) -> Result<ParsedHeader> {
    if bytes.len() < 4 {
        return Err(truncated(bytes));
    }
    let message_id = u16::from_be_bytes([bytes[0], bytes[1]]);
    let properties = u16::from_be_bytes([bytes[2], bytes[3]]);
    let modern = properties & (1 << 14) != 0;
    let base_length = if modern { 17 } else { 12 };
    let split = properties & (1 << 13) != 0;
    let header_length = base_length + if split { 4 } else { 0 };
    if bytes.len() < header_length {
        return Err(truncated(bytes));
    }
    let (wire_format, version, phone_start, phone_len) = if modern {
        if configured_version.is_some_and(|v| v != ProtocolVersion::V2019) {
            return Err(version_conflict(bytes));
        }
        if bytes[4] != 1 {
            return Err(SimulatorError::new(
                ErrorCategory::UnsupportedMessage,
                format!("unsupported header protocol version byte {}", bytes[4]),
            )
            .at("header.protocolVersion")
            .with_raw(bytes));
        }
        (WireFormat::Version2019, Some(ProtocolVersion::V2019), 5, 10)
    } else {
        if configured_version == Some(ProtocolVersion::V2019) {
            return Err(version_conflict(bytes));
        }
        (WireFormat::Legacy, configured_version, 4, 6)
    };
    let phone_end = phone_start + phone_len;
    let phone_number = PhoneNumber::new(
        decode_bcd(&bytes[phone_start..phone_end])
            .map_err(|e| e.at("header.phoneNumber").with_raw(bytes))?,
    )?;
    let serial_number = u16::from_be_bytes([bytes[phone_end], bytes[phone_end + 1]]);
    let packet = if split {
        let packet = PacketInfo {
            total: u16::from_be_bytes([bytes[base_length], bytes[base_length + 1]]),
            index: u16::from_be_bytes([bytes[base_length + 2], bytes[base_length + 3]]),
        };
        packet.validate().map_err(|e| e.with_raw(bytes))?;
        Some(packet)
    } else {
        None
    };
    Ok(ParsedHeader {
        header: FrameHeader {
            message_id,
            version,
            phone_number,
            serial_number,
            encryption: ((properties >> 10) & 7) as u8,
            packet,
            reserved: properties & (1 << 15) != 0,
        },
        wire_format,
        body_length: properties & 0x03ff,
        header_length,
    })
}

fn truncated(bytes: &[u8]) -> SimulatorError {
    SimulatorError::new(ErrorCategory::IncompleteFrame, "truncated message header")
        .at("header")
        .with_raw(bytes)
}
fn version_conflict(bytes: &[u8]) -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::VersionConflict,
        "configured version conflicts with wire header format",
    )
    .at("header.version")
    .with_raw(bytes)
}
