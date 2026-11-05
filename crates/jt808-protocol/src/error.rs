use serde::{Deserialize, Serialize};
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
}

impl SimulatorError {
    pub fn new(category: ErrorCategory, message: impl Into<String>) -> Self {
        Self {
            category,
            message: message.into(),
            path: None,
            raw_hex: None,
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
