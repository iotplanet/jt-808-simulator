use jt808_protocol::{ByteRange, ErrorCategory, HexBytes, Result, SimulatorError};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", content = "value", rename_all = "camelCase")]
pub enum ObservedValue {
    Missing,
    Present(Value),
}
impl From<Option<Value>> for ObservedValue {
    fn from(value: Option<Value>) -> Self {
        value.map_or(Self::Missing, Self::Present)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum NormalizationRule {
    Hex {
        path: String,
    },
    Enum {
        path: String,
        values: BTreeMap<String, Value>,
    },
    Scale {
        path: String,
        multiplier: u64,
        divisor: u64,
    },
}
impl NormalizationRule {
    fn path(&self) -> &str {
        match self {
            Self::Hex { path } | Self::Enum { path, .. } | Self::Scale { path, .. } => path,
        }
    }
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedValue {
    pub original: Value,
    pub normalized: Value,
    pub rules: Vec<NormalizationRule>,
}

pub fn normalize(value: &Value, rules: &[NormalizationRule]) -> Result<NormalizedValue> {
    let mut normalized = value.clone();
    let mut paths = BTreeSet::new();
    for rule in rules {
        let path = rule.path();
        let mut bytes = path.bytes();
        if !path.is_empty() && !path.starts_with('/') {
            return Err(invalid(
                "normalization path must be an RFC 6901 pointer",
                path,
            ));
        }
        while let Some(byte) = bytes.next() {
            if byte == b'~' && !matches!(bytes.next(), Some(b'0' | b'1')) {
                return Err(invalid("invalid JSON pointer escape", path));
            }
        }
        if !paths.insert(path) {
            return Err(invalid("duplicate normalization path", path));
        }
        if path.split('/').any(|part| part == "phoneNumber") {
            return Err(invalid(
                "phone numbers cannot be normalized; preserve their exact digit strings",
                path,
            ));
        }
        let target = normalized.pointer_mut(path).ok_or_else(|| {
            invalid(
                "normalization target is missing or pointer is invalid",
                path,
            )
        })?;
        let replacement = match rule {
            NormalizationRule::Hex { .. } => Value::String(
                target
                    .as_str()
                    .ok_or_else(|| invalid("Hex normalization needs a string", path))?
                    .parse::<HexBytes>()
                    .map_err(|error| error.at(path))?
                    .to_string(),
            ),
            NormalizationRule::Enum { values, .. } => {
                let key = if let Some(text) = target.as_str() {
                    text.to_owned()
                } else if target.is_u64() || target.is_i64() {
                    target.to_string()
                } else {
                    return Err(invalid(
                        "enum normalization needs a string or integer label",
                        path,
                    ));
                };
                let value = values
                    .get(&key)
                    .ok_or_else(|| invalid("enum label has no declared mapping", path))?;
                if !value.is_string() && !value.is_i64() && !value.is_u64() {
                    return Err(invalid(
                        "canonical enum value must be a string or integer",
                        path,
                    ));
                }
                value.clone()
            }
            NormalizationRule::Scale {
                multiplier,
                divisor,
                ..
            } => {
                if *multiplier == 0 || *divisor == 0 {
                    return Err(invalid("scale factors must be positive", path));
                }
                let text = if let Some(text) = target.as_str() {
                    text.to_owned()
                } else if target.is_number() {
                    target.to_string()
                } else {
                    return Err(invalid(
                        "unit scaling needs decimal text or a JSON number",
                        path,
                    ));
                };
                let (numerator, denominator) = decimal(&text)
                    .ok_or_else(|| invalid("invalid or overflowing exact decimal", path))?;
                let numerator = numerator
                    .checked_mul(i128::from(*multiplier))
                    .ok_or_else(|| invalid("scaled numerator overflow", path))?;
                let denominator = denominator
                    .checked_mul(i128::from(*divisor))
                    .ok_or_else(|| invalid("scaled denominator overflow", path))?;
                if numerator % denominator != 0 {
                    return Err(invalid(
                        "unit conversion is not an exact integer; no rounding is allowed",
                        path,
                    ));
                }
                let integer = numerator / denominator;
                if integer >= 0 {
                    Value::from(
                        u64::try_from(integer)
                            .map_err(|_| invalid("scaled value exceeds u64", path))?,
                    )
                } else {
                    Value::from(
                        i64::try_from(integer)
                            .map_err(|_| invalid("scaled value exceeds i64", path))?,
                    )
                }
            }
        };
        *target = replacement;
    }
    Ok(NormalizedValue {
        original: value.clone(),
        normalized,
        rules: rules.to_vec(),
    })
}
fn decimal(value: &str) -> Option<(i128, i128)> {
    let (mantissa, exponent) = match value.split_once(['e', 'E']) {
        Some((mantissa, exponent)) => (mantissa, exponent.parse::<i32>().ok()?),
        None => (value, 0),
    };
    let (negative, mantissa) = if let Some(value) = mantissa.strip_prefix('-') {
        (true, value)
    } else {
        (false, mantissa)
    };
    let (integer, fraction) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    if integer.is_empty()
        || !integer
            .bytes()
            .chain(fraction.bytes())
            .all(|byte| byte.is_ascii_digit())
    {
        return None;
    }
    let numerator = format!("{integer}{fraction}").parse::<i128>().ok()?;
    let numerator = if negative {
        numerator.checked_neg()?
    } else {
        numerator
    };
    let scale = i32::try_from(fraction.len()).ok()?.checked_sub(exponent)?;
    if scale >= 0 {
        Some((numerator, 10i128.checked_pow(u32::try_from(scale).ok()?)?))
    } else {
        Some((
            numerator.checked_mul(10i128.checked_pow(scale.unsigned_abs())?)?,
            1,
        ))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldDifference {
    pub path: String,
    pub left_original: ObservedValue,
    pub right_original: ObservedValue,
    pub left_normalized: ObservedValue,
    pub right_normalized: ObservedValue,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldComparison {
    pub equal: bool,
    pub left: NormalizedValue,
    pub right: NormalizedValue,
    pub differences: Vec<FieldDifference>,
    pub dropped_differences: u64,
}
pub fn compare_fields(
    left: &Value,
    right: &Value,
    left_rules: &[NormalizationRule],
    right_rules: &[NormalizationRule],
    retention: usize,
) -> Result<FieldComparison> {
    let left = normalize(left, left_rules)?;
    let right = normalize(right, right_rules)?;
    let mut result = FieldComparison {
        equal: left.normalized == right.normalized,
        left,
        right,
        differences: Vec::new(),
        dropped_differences: 0,
    };
    let mut paths = Vec::new();
    let mut dropped = 0;
    difference_paths(
        Some(&result.left.normalized),
        Some(&result.right.normalized),
        "",
        retention,
        &mut paths,
        &mut dropped,
    );
    for path in paths {
        result.differences.push(FieldDifference {
            left_original: result.left.original.pointer(&path).cloned().into(),
            right_original: result.right.original.pointer(&path).cloned().into(),
            left_normalized: result.left.normalized.pointer(&path).cloned().into(),
            right_normalized: result.right.normalized.pointer(&path).cloned().into(),
            path,
        });
    }
    result.dropped_differences = dropped;
    Ok(result)
}
fn difference_paths(
    left: Option<&Value>,
    right: Option<&Value>,
    path: &str,
    retention: usize,
    paths: &mut Vec<String>,
    dropped: &mut u64,
) {
    match (left, right) {
        (Some(Value::Object(left)), Some(Value::Object(right))) => {
            let keys: BTreeSet<_> = left.keys().chain(right.keys()).collect();
            for key in keys {
                difference_paths(
                    left.get(key),
                    right.get(key),
                    &format!("{path}/{}", key.replace('~', "~0").replace('/', "~1")),
                    retention,
                    paths,
                    dropped,
                );
            }
        }
        (Some(Value::Array(left)), Some(Value::Array(right))) => {
            for index in 0..left.len().max(right.len()) {
                difference_paths(
                    left.get(index),
                    right.get(index),
                    &format!("{path}/{index}"),
                    retention,
                    paths,
                    dropped,
                );
            }
        }
        _ if left == right => {}
        _ => {
            if paths.len() < retention {
                paths.push(path.into());
            } else {
                *dropped += 1;
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ByteDifference {
    pub left_range: ByteRange,
    pub right_range: ByteRange,
    pub left_hex: HexBytes,
    pub right_hex: HexBytes,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ByteComparison {
    pub equal: bool,
    pub left_length: usize,
    pub right_length: usize,
    pub differences: Vec<ByteDifference>,
    pub dropped_differences: u64,
}
pub fn compare_bytes(left: &[u8], right: &[u8], retention: usize) -> ByteComparison {
    let mut result = ByteComparison {
        equal: left == right,
        left_length: left.len(),
        right_length: right.len(),
        differences: Vec::new(),
        dropped_differences: 0,
    };
    let mut index = 0;
    let end = left.len().max(right.len());
    while index < end {
        if left.get(index) == right.get(index) {
            index += 1;
            continue;
        }
        let start = index;
        index += 1;
        while index < end && left.get(index) != right.get(index) {
            index += 1;
        }
        if result.differences.len() < retention {
            let l = start.min(left.len())..index.min(left.len());
            let r = start.min(right.len())..index.min(right.len());
            result.differences.push(ByteDifference {
                left_range: ByteRange {
                    start: l.start,
                    end: l.end,
                },
                right_range: ByteRange {
                    start: r.start,
                    end: r.end,
                },
                left_hex: left[l].to_vec().into(),
                right_hex: right[r].to_vec().into(),
            });
        } else {
            result.dropped_differences += 1;
        }
    }
    result
}
fn invalid(message: impl Into<String>, path: &str) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message).at(path)
}
