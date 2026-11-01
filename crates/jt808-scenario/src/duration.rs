use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use serde::{Deserialize, Serialize};
use std::{str::FromStr, time::Duration};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct DurationValue(String);

impl DurationValue {
    pub fn as_duration(&self) -> Duration {
        // Construction and deserialization both validate the text.
        parse_duration(&self.0).expect("validated duration")
    }
}
impl FromStr for DurationValue {
    type Err = SimulatorError;
    fn from_str(value: &str) -> Result<Self> {
        parse_duration(value)?;
        Ok(Self(value.to_owned()))
    }
}
impl TryFrom<String> for DurationValue {
    type Error = SimulatorError;
    fn try_from(value: String) -> Result<Self> {
        parse_duration(&value)?;
        Ok(Self(value))
    }
}
impl From<DurationValue> for String {
    fn from(value: DurationValue) -> Self {
        value.0
    }
}

fn parse_duration(value: &str) -> Result<Duration> {
    let invalid = || {
        SimulatorError::new(
            ErrorCategory::InvalidField,
            "duration must be an unsigned integer with ms, s, m or h suffix and fit in milliseconds",
        )
    };
    let (digits, multiplier) = if let Some(n) = value.strip_suffix("ms") {
        (n, 1u64)
    } else if let Some(n) = value.strip_suffix('s') {
        (n, 1000)
    } else if let Some(n) = value.strip_suffix('m') {
        (n, 60_000)
    } else if let Some(n) = value.strip_suffix('h') {
        (n, 3_600_000)
    } else {
        return Err(invalid());
    };
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid());
    }
    let n = digits.parse::<u64>().map_err(|_| invalid())?;
    Ok(Duration::from_millis(
        n.checked_mul(multiplier).ok_or_else(invalid)?,
    ))
}
