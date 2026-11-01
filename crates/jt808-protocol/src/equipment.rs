use crate::message::{BodyReader, byte_count, put_fixed_bytes, put_text};
use crate::{
    ErrorCategory, HexBytes, ProtocolVersion, Result, SimulatorError, decode_bcd, encode_bcd,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalProperties {
    pub terminal_type: u16,
    pub manufacturer: HexBytes,
    pub terminal_model: HexBytes,
    pub terminal_id: HexBytes,
    pub iccid: String,
    pub hardware_version: String,
    pub firmware_version: String,
    pub gnss: u8,
    pub communication: u8,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TextMessage {
    /// Edition-specific bit flags retained without translating reserved bits.
    pub flags: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_type: Option<u8>,
    pub text: String,
}

pub(crate) fn encode_properties(
    version: ProtocolVersion,
    value: &TerminalProperties,
    out: &mut Vec<u8>,
) -> Result<()> {
    let (_, model, id) = crate::registration::widths(version);
    out.extend(value.terminal_type.to_be_bytes());
    // The 0107 table retains a five-byte manufacturer field in both editions.
    put_fixed_bytes(out, &value.manufacturer, 5, "body.manufacturer")?;
    put_fixed_bytes(out, &value.terminal_model, model, "body.terminalModel")?;
    put_fixed_bytes(out, &value.terminal_id, id, "body.terminalId")?;
    if value.iccid.len() != 20 {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidLength,
            "ICCID must contain 20 BCD digits",
        )
        .at("body.iccid"));
    }
    out.extend(encode_bcd(&value.iccid).map_err(|e| e.at("body.iccid"))?);
    for (text, path) in [
        (&value.hardware_version, "body.hardwareVersion"),
        (&value.firmware_version, "body.firmwareVersion"),
    ] {
        let text = crate::encode_gbk(text, 255).map_err(|e| e.at(path))?;
        out.push(byte_count(text.len(), path)?);
        out.extend(text);
    }
    out.push(value.gnss);
    out.push(value.communication);
    Ok(())
}

pub(crate) fn decode_properties(
    version: ProtocolVersion,
    r: &mut BodyReader<'_>,
) -> Result<TerminalProperties> {
    let (_, model, id) = crate::registration::widths(version);
    let terminal_type = r.u16("body.terminalType")?;
    let manufacturer = r.bytes(5, "body.manufacturer")?;
    let terminal_model = r.bytes(model, "body.terminalModel")?;
    let terminal_id = r.bytes(id, "body.terminalId")?;
    let raw_iccid = r.bytes(10, "body.iccid")?;
    let iccid = decode_bcd(raw_iccid.as_bytes())
        .map_err(|e| e.at("body.iccid").with_raw(raw_iccid.as_bytes()))?;
    let len = r.u8("body.hardwareVersionLength")? as usize;
    let hardware_version = r.text(len, false, "body.hardwareVersion")?;
    let len = r.u8("body.firmwareVersionLength")? as usize;
    let firmware_version = r.text(len, false, "body.firmwareVersion")?;
    Ok(TerminalProperties {
        terminal_type,
        manufacturer,
        terminal_model,
        terminal_id,
        iccid,
        hardware_version,
        firmware_version,
        gnss: r.u8("body.gnss")?,
        communication: r.u8("body.communication")?,
    })
}

pub(crate) fn encode_text(
    version: ProtocolVersion,
    value: &TextMessage,
    out: &mut Vec<u8>,
) -> Result<()> {
    if (version == ProtocolVersion::V2019) != value.text_type.is_some() {
        return Err(SimulatorError::new(
            ErrorCategory::VersionConflict,
            "textType must be present exactly for the 2019 text body",
        )
        .at("body.textType"));
    }
    out.push(value.flags);
    if let Some(kind) = value.text_type {
        out.push(kind);
    }
    put_text(out, &value.text, usize::MAX, false, "body.text")
}

pub(crate) fn decode_text(version: ProtocolVersion, r: &mut BodyReader<'_>) -> Result<TextMessage> {
    let flags = r.u8("body.flags")?;
    let text_type = if version == ProtocolVersion::V2019 {
        Some(r.u8("body.textType")?)
    } else {
        None
    };
    let text = r.text(r.reader.remaining(), false, "body.text")?;
    Ok(TextMessage {
        flags,
        text_type,
        text,
    })
}
