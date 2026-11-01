use crate::message::BodyReader;
use crate::{BcdDateTime, ByteReader, ErrorCategory, HexBytes, Result, SimulatorError};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Position {
    pub alarm: u32,
    pub status: u32,
    /// Unsigned magnitude, in millionths of a degree; status bit 2 selects south.
    pub latitude: u32,
    /// Unsigned magnitude, in millionths of a degree; status bit 3 selects west.
    pub longitude: u32,
    pub altitude: u16,
    /// Tenths of a kilometre per hour.
    pub speed: u16,
    pub direction: u16,
    pub time: BcdDateTime,
    pub extras: Vec<LocationExtra>,
}

impl Position {
    pub fn latitude_degrees(&self) -> f64 {
        f64::from(self.latitude) / 1_000_000.0 * if self.status & 4 != 0 { -1.0 } else { 1.0 }
    }
    pub fn longitude_degrees(&self) -> f64 {
        f64::from(self.longitude) / 1_000_000.0 * if self.status & 8 != 0 { -1.0 } else { 1.0 }
    }
    pub fn speed_kmh(&self) -> f64 {
        f64::from(self.speed) / 10.0
    }
    fn validate(&self, path: &str) -> Result<()> {
        for (field, valid) in [
            ("latitude", self.latitude <= 90_000_000),
            ("longitude", self.longitude <= 180_000_000),
            ("direction", self.direction <= 359),
        ] {
            if !valid {
                return Err(SimulatorError::new(
                    ErrorCategory::InvalidField,
                    "position field outside standard range",
                )
                .at(format!("{path}.{field}")));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PositionReply {
    pub reply_serial_number: u16,
    pub position: Position,
}

/// An ordered TLV. Raw values remain authoritative, including unknown/duplicate IDs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocationExtra {
    pub id: u8,
    pub value: HexBytes,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", content = "value", rename_all = "camelCase")]
pub enum LocationExtraValue {
    MileageTenthsKm(u32),
    FuelTenthsLitres(u16),
    RecordedSpeedTenthsKmh(u16),
    SignalStrength(u8),
    Satellites(u8),
}

impl LocationExtra {
    pub fn parsed(&self) -> Result<Option<LocationExtraValue>> {
        use LocationExtraValue::*;
        let mut r = ByteReader::new(self.value.as_bytes());
        let value = match self.id {
            0x01 => MileageTenthsKm(r.u32("value")?),
            0x02 => FuelTenthsLitres(r.u16("value")?),
            0x03 => RecordedSpeedTenthsKmh(r.u16("value")?),
            0x30 => SignalStrength(r.u8("value")?),
            0x31 => Satellites(r.u8("value")?),
            _ => return Ok(None),
        };
        r.finish("value")?;
        Ok(Some(value))
    }
    fn validate(&self, path: &str) -> Result<()> {
        if self.value.as_bytes().len() > 255 {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidLength,
                "location extra exceeds BYTE length",
            )
            .at(path)
            .with_raw(self.value.as_bytes()));
        }
        self.parsed().map_err(|e| e.at(format!("{path}.value")))?;
        Ok(())
    }
}

pub(crate) fn encode_position(value: &Position, out: &mut Vec<u8>, path: &str) -> Result<()> {
    value.validate(path)?;
    out.extend(value.alarm.to_be_bytes());
    out.extend(value.status.to_be_bytes());
    out.extend(value.latitude.to_be_bytes());
    out.extend(value.longitude.to_be_bytes());
    out.extend(value.altitude.to_be_bytes());
    out.extend(value.speed.to_be_bytes());
    out.extend(value.direction.to_be_bytes());
    out.extend(value.time.encode());
    for (i, extra) in value.extras.iter().enumerate() {
        extra.validate(&format!("{path}.extras[{i}]"))?;
        out.push(extra.id);
        out.push(extra.value.as_bytes().len() as u8);
        out.extend(extra.value.as_bytes());
    }
    Ok(())
}

pub(crate) fn decode_position(r: &mut BodyReader<'_>, path: &str) -> Result<Position> {
    let mut value = Position {
        alarm: r.u32(&format!("{path}.alarm"))?,
        status: r.u32(&format!("{path}.status"))?,
        latitude: r.u32(&format!("{path}.latitude"))?,
        longitude: r.u32(&format!("{path}.longitude"))?,
        altitude: r.u16(&format!("{path}.altitude"))?,
        speed: r.u16(&format!("{path}.speed"))?,
        direction: r.u16(&format!("{path}.direction"))?,
        time: r.calendar(&format!("{path}.time"))?,
        extras: Vec::new(),
    };
    value.validate(path).map_err(|e| e.with_raw(r.source()))?;
    while r.reader.remaining() > 0 {
        let path = format!("{path}.extras[{}]", value.extras.len());
        let id = r.u8(&format!("{path}.id"))?;
        let len = r.u8(&format!("{path}.length"))? as usize;
        let extra = LocationExtra {
            id,
            value: r.bytes(len, &format!("{path}.value"))?,
        };
        extra.validate(&path)?;
        value.extras.push(extra);
    }
    Ok(value)
}
