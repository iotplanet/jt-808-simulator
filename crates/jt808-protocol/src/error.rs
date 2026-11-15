use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;

pub type Result<T> = std::result::Result<T, SimulatorError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCategory {
    Configuration,
    UnsupportedFormat,
    UnsupportedMessage,
    VersionConflict,
    InvalidField,
    InvalidEncoding,
    InvalidEscape,
    InvalidChecksum,
    InvalidLength,
    IncompleteFrame,
    Reassembly,
    Capacity,
    Conflict,
    Authentication,
    NotFound,
    Network,
    Timeout,
    BusinessFailure,
    Assertion,
    Cancelled,
    Interrupted,
    ReferenceUnavailable,
    Io,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SimulatorError {
    pub category: ErrorCategory,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_hex: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub message_params: BTreeMap<String, String>,
}

impl SimulatorError {
    pub fn new(category: ErrorCategory, message: impl Into<String>) -> Self {
        Self {
            category,
            message: message.into(),
            path: None,
            raw_hex: None,
            code: None,
            message_params: BTreeMap::new(),
        }
    }

    pub fn at(mut self, path: impl Into<String>) -> Self {
        self.path = Some(path.into());
        self
    }

    pub fn with_raw(mut self, raw: &[u8]) -> Self {
        self.raw_hex = Some(crate::HexBytes::from(raw.to_vec()).to_string());
        self
    }

    /// Stable presentation metadata; the original diagnostic remains intact.
    pub fn with_code(mut self, code: impl Into<String>) -> Self {
        self.code = Some(code.into());
        self
    }

    pub fn with_param(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.message_params.insert(name.into(), value.into());
        self
    }
}

impl fmt::Display for SimulatorError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if let Some(path) = &self.path {
            write!(f, "{path}: ")?;
        }
        f.write_str(&self.message)
    }
}

impl std::error::Error for SimulatorError {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_errors_keep_their_wire_shape_and_display() {
        let old = r#"{"category":"invalidChecksum","message":"bad checksum","path":"frame","rawHex":"7E007E"}"#;
        let error: SimulatorError = serde_json::from_str(old).unwrap();
        assert_eq!(error.code, None);
        assert!(error.message_params.is_empty());
        assert_eq!(error.to_string(), "frame: bad checksum");
        assert_eq!(
            serde_json::to_value(&error).unwrap(),
            serde_json::from_str::<serde_json::Value>(old).unwrap()
        );
    }

    #[test]
    fn stable_metadata_round_trips_without_changing_raw_diagnostics() {
        let error = SimulatorError::new(ErrorCategory::Conflict, "original diagnostic")
            .at("projects")
            .with_raw(&[0x7e, 0x7d])
            .with_code("project.phoneOccupied")
            .with_param("phone", "00000000015800000001")
            .with_param("count", "18446744073709551615");
        let json = serde_json::to_value(&error).unwrap();
        assert_eq!(json["messageParams"]["phone"], "00000000015800000001");
        assert_eq!(json["messageParams"]["count"], "18446744073709551615");
        assert_eq!(json["rawHex"], "7E7D");
        assert_eq!(error.to_string(), "projects: original diagnostic");
        assert_eq!(
            serde_json::from_value::<SimulatorError>(json).unwrap(),
            error
        );
    }
}
