use crate::{ErrorCategory, Result, SimulatorError};
use serde::{Deserialize, Serialize};

pub fn encode_bcd(digits: &str) -> Result<Vec<u8>> {
    if !digits.len().is_multiple_of(2) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidEncoding,
            "BCD requires an even number of ASCII decimal digits",
        ));
    }
    Ok(digits
        .as_bytes()
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| ((pair[0] - b'0') << 4) | (pair[1] - b'0'))
        .collect())
}

pub fn decode_bcd(bytes: &[u8]) -> Result<String> {
    let mut output = String::with_capacity(bytes.len() * 2);
    for (index, byte) in bytes.iter().copied().enumerate() {
        let (high, low) = (byte >> 4, byte & 0x0f);
        if high > 9 || low > 9 {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidEncoding,
                format!("invalid BCD nibble in byte {index}"),
            )
            .at(format!("bcd[{index}]")));
        }
        output.push(char::from(b'0' + high));
        output.push(char::from(b'0' + low));
    }
    Ok(output)
}

/// Checked big-endian reads shared by message codecs.
pub struct ByteReader<'a> {
    bytes: &'a [u8],
    offset: usize,
}

impl<'a> ByteReader<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Self { bytes, offset: 0 }
    }
    pub fn position(&self) -> usize {
        self.offset
    }
    pub fn remaining(&self) -> usize {
        self.bytes.len() - self.offset
    }
    pub fn take(&mut self, count: usize, path: &str) -> Result<&'a [u8]> {
        let end = self
            .offset
            .checked_add(count)
            .filter(|&end| end <= self.bytes.len())
            .ok_or_else(|| {
                SimulatorError::new(
                    ErrorCategory::InvalidLength,
                    format!(
                        "need {count} bytes at offset {}, only {} remain",
                        self.offset,
                        self.remaining()
                    ),
                )
                .at(path)
                .with_raw(self.bytes)
            })?;
        let result = &self.bytes[self.offset..end];
        self.offset = end;
        Ok(result)
    }
    pub fn u8(&mut self, path: &str) -> Result<u8> {
        Ok(self.take(1, path)?[0])
    }
    pub fn u16(&mut self, path: &str) -> Result<u16> {
        Ok(u16::from_be_bytes(
            self.take(2, path)?.try_into().expect("checked field width"),
        ))
    }
    pub fn u32(&mut self, path: &str) -> Result<u32> {
        Ok(u32::from_be_bytes(
            self.take(4, path)?.try_into().expect("checked field width"),
        ))
    }
    pub fn finish(self, path: &str) -> Result<()> {
        if self.remaining() == 0 {
            Ok(())
        } else {
            Err(SimulatorError::new(
                ErrorCategory::InvalidLength,
                format!("{} unexpected trailing bytes", self.remaining()),
            )
            .at(path)
            .with_raw(self.bytes))
        }
    }
}

pub fn encode_gbk(text: &str, max_bytes: usize) -> Result<Vec<u8>> {
    let (encoded, _, had_errors) = encoding_rs::GBK.encode(text);
    if had_errors {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidEncoding,
            "text cannot be represented in GBK",
        ));
    }
    if encoded.len() > max_bytes {
        return Err(SimulatorError::new(
            ErrorCategory::InvalidLength,
            format!(
                "GBK text uses {} bytes, limit is {max_bytes}",
                encoded.len()
            ),
        ));
    }
    Ok(encoded.into_owned())
}

pub fn encode_gbk_fixed(text: &str, width: usize) -> Result<Vec<u8>> {
    let mut bytes = encode_gbk(text, width)?;
    bytes.resize(width, 0);
    Ok(bytes)
}

pub fn decode_gbk(bytes: &[u8]) -> Result<String> {
    encoding_rs::GBK
        .decode_without_bom_handling_and_without_replacement(bytes)
        .map(|text| text.into_owned())
        .ok_or_else(|| {
            SimulatorError::new(ErrorCategory::InvalidEncoding, "invalid GBK byte sequence")
                .with_raw(bytes)
        })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CalendarFields {
    year: u16,
    month: u8,
    day: u8,
    hour: u8,
    minute: u8,
    second: u8,
}

/// Six protocol calendar fields, without a machine timezone or UTC conversion.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(try_from = "CalendarFields", into = "CalendarFields")]
pub struct BcdDateTime(CalendarFields);

impl BcdDateTime {
    pub fn new(year: u16, month: u8, day: u8, hour: u8, minute: u8, second: u8) -> Result<Self> {
        Self::try_from(CalendarFields {
            year,
            month,
            day,
            hour,
            minute,
            second,
        })
    }
    pub fn year(self) -> u16 {
        self.0.year
    }
    pub fn month(self) -> u8 {
        self.0.month
    }
    pub fn day(self) -> u8 {
        self.0.day
    }
    pub fn hour(self) -> u8 {
        self.0.hour
    }
    pub fn minute(self) -> u8 {
        self.0.minute
    }
    pub fn second(self) -> u8 {
        self.0.second
    }
    pub fn encode(self) -> [u8; 6] {
        let values = [
            (self.0.year - 2000) as u8,
            self.0.month,
            self.0.day,
            self.0.hour,
            self.0.minute,
            self.0.second,
        ];
        values.map(|n| (n / 10) << 4 | (n % 10))
    }
    pub fn decode(bytes: &[u8]) -> Result<Self> {
        if bytes.len() != 6 {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidLength,
                "BCD calendar time must have six bytes",
            )
            .at("time")
            .with_raw(bytes));
        }
        decode_bcd(bytes).map_err(|e| e.at("time"))?;
        let mut values = [0; 6];
        for (output, byte) in values.iter_mut().zip(bytes) {
            *output = (byte >> 4) * 10 + (byte & 0x0f);
        }
        Self::new(
            2000 + u16::from(values[0]),
            values[1],
            values[2],
            values[3],
            values[4],
            values[5],
        )
        .map_err(|e| e.with_raw(bytes))
    }
}

impl TryFrom<CalendarFields> for BcdDateTime {
    type Error = SimulatorError;
    fn try_from(value: CalendarFields) -> Result<Self> {
        let invalid = |field: &str| {
            SimulatorError::new(
                ErrorCategory::InvalidField,
                format!("invalid BCD calendar {field}"),
            )
            .at(format!("time.{field}"))
        };
        if !(2000..=2099).contains(&value.year) {
            return Err(invalid("year"));
        }
        let leap = value.year.is_multiple_of(4)
            && (!value.year.is_multiple_of(100) || value.year.is_multiple_of(400));
        let days = match value.month {
            1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
            4 | 6 | 9 | 11 => 30,
            2 => {
                if leap {
                    29
                } else {
                    28
                }
            }
            _ => return Err(invalid("month")),
        };
        if value.day == 0 || value.day > days {
            return Err(invalid("day"));
        }
        if value.hour > 23 {
            return Err(invalid("hour"));
        }
        if value.minute > 59 {
            return Err(invalid("minute"));
        }
        if value.second > 59 {
            return Err(invalid("second"));
        }
        Ok(Self(value))
    }
}
impl From<BcdDateTime> for CalendarFields {
    fn from(value: BcdDateTime) -> Self {
        value.0
    }
}
