use crate::message::{BodyReader, put_fixed_bytes, put_text};
use crate::{ErrorCategory, HexBytes, ProtocolVersion, Result, SimulatorError};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Registration {
    pub province_id: u16,
    pub city_id: u16,
    // Standard BYTE arrays, not phone numbers or implicitly transcoded strings.
    pub manufacturer: HexBytes,
    pub terminal_model: HexBytes,
    pub terminal_id: HexBytes,
    pub plate_color: u8,
    pub vehicle_identification: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RegistrationAck {
    pub reply_serial_number: u16,
    pub result: u8,
    pub authentication_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Authentication {
    pub authentication_code: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub imei: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub software_version: Option<String>,
}

pub(crate) fn widths(version: ProtocolVersion) -> (usize, usize, usize) {
    match version {
        ProtocolVersion::V2011 => (5, 8, 7),
        ProtocolVersion::V2013 => (5, 20, 7),
        ProtocolVersion::V2019 => (11, 30, 30),
    }
}

pub(crate) fn encode_registration(
    version: ProtocolVersion,
    value: &Registration,
    out: &mut Vec<u8>,
) -> Result<()> {
    let (manufacturer, model, id) = widths(version);
    out.extend(value.province_id.to_be_bytes());
    out.extend(value.city_id.to_be_bytes());
    put_fixed_bytes(out, &value.manufacturer, manufacturer, "body.manufacturer")?;
    put_fixed_bytes(out, &value.terminal_model, model, "body.terminalModel")?;
    put_fixed_bytes(out, &value.terminal_id, id, "body.terminalId")?;
    out.push(value.plate_color);
    put_text(
        out,
        &value.vehicle_identification,
        usize::MAX,
        false,
        "body.vehicleIdentification",
    )
}

pub(crate) fn decode_registration(
    version: ProtocolVersion,
    r: &mut BodyReader<'_>,
) -> Result<Registration> {
    let (manufacturer, model, id) = widths(version);
    Ok(Registration {
        province_id: r.u16("body.provinceId")?,
        city_id: r.u16("body.cityId")?,
        manufacturer: r.bytes(manufacturer, "body.manufacturer")?,
        terminal_model: r.bytes(model, "body.terminalModel")?,
        terminal_id: r.bytes(id, "body.terminalId")?,
        plate_color: r.u8("body.plateColor")?,
        vehicle_identification: r.text(
            r.reader.remaining(),
            false,
            "body.vehicleIdentification",
        )?,
    })
}

pub(crate) fn encode_ack(value: &RegistrationAck, out: &mut Vec<u8>) -> Result<()> {
    if (value.result == 0) != value.authentication_code.is_some() {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidField,
            "authenticationCode must be present exactly when registration succeeds",
        )
        .at("body.authenticationCode"));
    }
    out.extend(value.reply_serial_number.to_be_bytes());
    out.push(value.result);
    if let Some(code) = &value.authentication_code {
        put_text(out, code, usize::MAX, false, "body.authenticationCode")?;
    }
    Ok(())
}

pub(crate) fn decode_ack(r: &mut BodyReader<'_>) -> Result<RegistrationAck> {
    let reply_serial_number = r.u16("body.replySerialNumber")?;
    let result = r.u8("body.result")?;
    let authentication_code = if result == 0 {
        Some(r.text(r.reader.remaining(), false, "body.authenticationCode")?)
    } else {
        None
    };
    Ok(RegistrationAck {
        reply_serial_number,
        result,
        authentication_code,
    })
}

fn validate_imei(imei: &str) -> Result<()> {
    if imei.len() != 15 || !imei.bytes().all(|b| b.is_ascii_digit()) {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidField,
            "IMEI must contain exactly 15 ASCII digits",
        )
        .at("body.imei"));
    }
    Ok(())
}

pub(crate) fn encode_authentication(
    version: ProtocolVersion,
    value: &Authentication,
    out: &mut Vec<u8>,
) -> Result<()> {
    if version == ProtocolVersion::V2019 {
        let code = crate::encode_gbk(&value.authentication_code, 255)
            .map_err(|e| e.at("body.authenticationCode"))?;
        out.push(code.len() as u8);
        out.extend(code);
        let imei = value.imei.as_deref().ok_or_else(|| {
            SimulatorError::new(
                ErrorCategory::InvalidField,
                "2019 authentication requires IMEI",
            )
            .at("body.imei")
        })?;
        validate_imei(imei)?;
        out.extend(imei.as_bytes());
        let software = value.software_version.as_deref().ok_or_else(|| {
            SimulatorError::new(
                ErrorCategory::InvalidField,
                "2019 authentication requires softwareVersion",
            )
            .at("body.softwareVersion")
        })?;
        put_text(out, software, 20, true, "body.softwareVersion")?;
    } else {
        if value.imei.is_some() || value.software_version.is_some() {
            return Err(SimulatorError::new(
                ErrorCategory::VersionConflict,
                "legacy authentication has no IMEI or softwareVersion",
            )
            .at("body"));
        }
        put_text(
            out,
            &value.authentication_code,
            usize::MAX,
            false,
            "body.authenticationCode",
        )?;
    }
    Ok(())
}

pub(crate) fn decode_authentication(
    version: ProtocolVersion,
    r: &mut BodyReader<'_>,
) -> Result<Authentication> {
    if version == ProtocolVersion::V2019 {
        let len = r.u8("body.authenticationCodeLength")? as usize;
        let authentication_code = r.text(len, false, "body.authenticationCode")?;
        let imei = r.text(15, false, "body.imei")?;
        validate_imei(&imei).map_err(|e| e.with_raw(imei.as_bytes()))?;
        let software_version = r.text(20, true, "body.softwareVersion")?;
        Ok(Authentication {
            authentication_code,
            imei: Some(imei),
            software_version: Some(software_version),
        })
    } else {
        Ok(Authentication {
            authentication_code: r.text(r.reader.remaining(), false, "body.authenticationCode")?,
            imei: None,
            software_version: None,
        })
    }
}
