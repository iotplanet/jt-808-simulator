use crate::{ErrorCategory, Result, SimulatorError};
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::{fmt, str::FromStr};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum ProtocolVersion {
    #[serde(rename = "2011")]
    V2011,
    #[serde(rename = "2013")]
    V2013,
    #[serde(rename = "2019")]
    V2019,
}

impl ProtocolVersion {
    pub const fn phone_width(self) -> usize {
        match self {
            Self::V2011 | Self::V2013 => 12,
            Self::V2019 => 20,
        }
    }
}

impl fmt::Display for ProtocolVersion {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::V2011 => "2011",
            Self::V2013 => "2013",
            Self::V2019 => "2019",
        })
    }
}

impl FromStr for ProtocolVersion {
    type Err = SimulatorError;
    fn from_str(value: &str) -> Result<Self> {
        match value {
            "2011" => Ok(Self::V2011),
            "2013" => Ok(Self::V2013),
            "2019" => Ok(Self::V2019),
            _ => Err(SimulatorError::new(
                ErrorCategory::InvalidField,
                "protocol version must be 2011, 2013 or 2019",
            )),
        }
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "u32", into = "u32")]
pub struct FormatVersion;

impl TryFrom<u32> for FormatVersion {
    type Error = SimulatorError;
    fn try_from(value: u32) -> Result<Self> {
        if value == 1 {
            Ok(Self)
        } else {
            Err(SimulatorError::new(
                ErrorCategory::UnsupportedFormat,
                format!("unsupported formatVersion {value}; expected 1"),
            )
            .at("formatVersion"))
        }
    }
}

impl From<FormatVersion> for u32 {
    fn from(_: FormatVersion) -> Self {
        1
    }
}

/// The input form is retained; protocol padding is a separate operation.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct PhoneNumber(String);

impl PhoneNumber {
    pub fn new(value: impl Into<String>) -> Result<Self> {
        Self::try_from(value.into())
    }
    pub fn as_str(&self) -> &str {
        &self.0
    }
    pub fn logical(&self) -> &str {
        let value = self.0.trim_start_matches('0');
        if value.is_empty() { "0" } else { value }
    }
    pub fn encoded(&self, version: ProtocolVersion) -> Result<String> {
        let width = version.phone_width();
        if self.0.len() > width {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidField,
                format!("phone number exceeds {width} digits for {version}"),
            )
            .at("phoneNumber"));
        }
        Ok(format!("{:0>width$}", self.0))
    }
}

impl TryFrom<String> for PhoneNumber {
    type Error = SimulatorError;
    fn try_from(value: String) -> Result<Self> {
        if value.is_empty() || value.len() > 20 || !value.bytes().all(|b| b.is_ascii_digit()) {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidField,
                "phone number must be a string of 1..20 ASCII digits",
            )
            .at("phoneNumber"));
        }
        Ok(Self(value))
    }
}
impl From<PhoneNumber> for String {
    fn from(value: PhoneNumber) -> Self {
        value.0
    }
}
impl fmt::Display for PhoneNumber {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct HexBytes(Vec<u8>);

impl HexBytes {
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }
    pub fn into_bytes(self) -> Vec<u8> {
        self.0
    }
}
impl From<Vec<u8>> for HexBytes {
    fn from(value: Vec<u8>) -> Self {
        Self(value)
    }
}
impl TryFrom<String> for HexBytes {
    type Error = SimulatorError;
    fn try_from(value: String) -> Result<Self> {
        value.parse()
    }
}
impl FromStr for HexBytes {
    type Err = SimulatorError;
    fn from_str(value: &str) -> Result<Self> {
        let mut bytes = Vec::with_capacity(value.len() / 2);
        let mut high = None;
        for (offset, byte) in value.bytes().enumerate() {
            if byte.is_ascii_whitespace() {
                continue;
            }
            let digit = match byte {
                b'0'..=b'9' => byte - b'0',
                b'a'..=b'f' => byte - b'a' + 10,
                b'A'..=b'F' => byte - b'A' + 10,
                _ => {
                    return Err(SimulatorError::new(
                        ErrorCategory::InvalidEncoding,
                        "invalid hexadecimal digit",
                    )
                    .at(format!("hex[{offset}]")));
                }
            };
            if let Some(first) = high.take() {
                bytes.push((first << 4) | digit);
            } else {
                high = Some(digit);
            }
        }
        if high.is_some() {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidLength,
                "hexadecimal input must contain complete byte pairs",
            )
            .at("hex"));
        }
        Ok(Self(bytes))
    }
}
impl fmt::Display for HexBytes {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        for byte in &self.0 {
            write!(f, "{byte:02X}")?;
        }
        Ok(())
    }
}
impl From<HexBytes> for String {
    fn from(value: HexBytes) -> Self {
        value.to_string()
    }
}

/// Check the common envelope before decoding a particular document schema.
pub fn read_document<T: DeserializeOwned>(input: &str) -> Result<T> {
    let value: serde_json::Value = serde_json::from_str(input)
        .map_err(|e| SimulatorError::new(ErrorCategory::Configuration, e.to_string()))?;
    match value
        .get("formatVersion")
        .and_then(serde_json::Value::as_u64)
    {
        Some(1) => (),
        Some(version) => {
            return Err(SimulatorError::new(
                ErrorCategory::UnsupportedFormat,
                format!("unsupported formatVersion {version}; expected 1"),
            )
            .at("formatVersion"));
        }
        None => {
            return Err(SimulatorError::new(
                ErrorCategory::Configuration,
                "formatVersion must be the integer 1",
            )
            .at("formatVersion"));
        }
    }
    serde_json::from_value(value)
        .map_err(|e| SimulatorError::new(ErrorCategory::Configuration, e.to_string()))
}
