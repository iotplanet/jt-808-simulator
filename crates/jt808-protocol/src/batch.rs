use crate::message::BodyReader;
use crate::position::{decode_position, encode_position};
use crate::{ErrorCategory, Position, Result, SimulatorError};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BatchLocationType {
    Normal,
    BlindArea,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchLocation {
    pub kind: BatchLocationType,
    pub records: Vec<Position>,
}

pub(crate) fn encode_batch(value: &BatchLocation, out: &mut Vec<u8>) -> Result<()> {
    let count = u16::try_from(value.records.len()).map_err(|_| {
        SimulatorError::new(
            ErrorCategory::InvalidLength,
            "batch record count exceeds WORD capacity",
        )
        .at("body.count")
    })?;
    out.extend(count.to_be_bytes());
    out.push(match value.kind {
        BatchLocationType::Normal => 0,
        BatchLocationType::BlindArea => 1,
    });
    for (i, position) in value.records.iter().enumerate() {
        let path = format!("body.records[{i}]");
        let mut record = Vec::new();
        encode_position(position, &mut record, &path)?;
        let len = u16::try_from(record.len()).map_err(|_| {
            SimulatorError::new(
                ErrorCategory::InvalidLength,
                "location record exceeds WORD length",
            )
            .at(format!("{path}.length"))
        })?;
        out.extend(len.to_be_bytes());
        out.extend(record);
    }
    Ok(())
}

pub(crate) fn decode_batch(r: &mut BodyReader<'_>) -> Result<BatchLocation> {
    let count = r.u16("body.count")?;
    let kind = match r.u8("body.kind")? {
        0 => BatchLocationType::Normal,
        1 => BatchLocationType::BlindArea,
        _ => {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidField,
                "batch type must be normal (0) or blind area (1)",
            )
            .at("body.kind")
            .with_raw(r.source()));
        }
    };
    // Do not allocate count-sized structures until the declared record boundaries exist.
    let mut records = Vec::new();
    for i in 0..count {
        let path = format!("body.records[{i}]");
        let len = r.u16(&format!("{path}.length"))? as usize;
        let offset = r.reader.position();
        let bytes = r.reader.take(len, &path)?;
        r.check_limit()?;
        let mut nested = BodyReader::with_trace(bytes, r.tracing(), r.remaining_fields());
        let record = decode_position(&mut nested, &path)?;
        nested.check_limit()?;
        for mut field in nested.fields {
            field.span.range.start += offset;
            field.span.range.end += offset;
            r.fields.push(field);
        }
        records.push(record);
    }
    Ok(BatchLocation { kind, records })
}
