use crate::{ErrorCategory, HexBytes, ParsedHeader, Result, SimulatorError, WireFormat};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Zero-based half-open byte coordinates: start is included, end is excluded.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ByteRange {
    pub start: usize,
    pub end: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DataView {
    Wire,
    Unescaped,
    Body,
    Reassembled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct DataSpan {
    pub view: DataView,
    pub range: ByteRange,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FieldTrace {
    pub path: String,
    pub raw_hex: HexBytes,
    pub value: Value,
    pub span: DataSpan,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameTrace {
    pub fields: Vec<FieldTrace>,
    /// One wire interval for every unescaped byte, including the checksum.
    pub wire_byte_map: Vec<ByteRange>,
    pub body_offset: usize,
    pub wire_length: usize,
}

impl FrameTrace {
    pub fn add_field(
        &mut self,
        path: impl Into<String>,
        span: DataSpan,
        value: Value,
        source: &[u8],
    ) -> Result<()> {
        let path = path.into();
        let range = span.range;
        if range.start > range.end || range.end > source.len() {
            return Err(SimulatorError::new(
                ErrorCategory::InvalidLength,
                "field trace exceeds its source view",
            )
            .at(path)
            .with_raw(source));
        }
        self.map_range(span)
            .map_err(|e| e.at(&path).with_raw(source))?;
        self.fields.push(FieldTrace {
            path,
            raw_hex: source[range.start..range.end].to_vec().into(),
            value,
            span,
        });
        Ok(())
    }

    pub fn wire_ranges_for_field(&self, path: &str) -> Result<Vec<ByteRange>> {
        let field = self.fields.iter().find(|f| f.path == path).ok_or_else(|| {
            SimulatorError::new(ErrorCategory::InvalidField, "unknown trace field").at(path)
        })?;
        self.map_range(field.span)
    }

    pub fn fields_at_wire_offset(&self, offset: usize) -> Vec<&FieldTrace> {
        self.fields
            .iter()
            .filter(|field| {
                self.map_range(field.span)
                    .is_ok_and(|ranges| ranges.iter().any(|r| r.start <= offset && offset < r.end))
            })
            .collect()
    }

    pub fn map_range(&self, span: DataSpan) -> Result<Vec<ByteRange>> {
        let invalid = || {
            SimulatorError::new(
                ErrorCategory::InvalidLength,
                "trace range is outside its coordinate view",
            )
        };
        if span.range.start > span.range.end {
            return Err(invalid());
        }
        if span.view == DataView::Wire {
            if span.range.end > self.wire_length {
                return Err(invalid());
            }
            return Ok(if span.range.start == span.range.end {
                Vec::new()
            } else {
                vec![span.range]
            });
        }
        let offset = match span.view {
            DataView::Unescaped => 0,
            DataView::Body => self.body_offset,
            DataView::Reassembled => {
                return Err(SimulatorError::new(
                    ErrorCategory::Reassembly,
                    "reassembled ranges require a logical-message packet map",
                ));
            }
            DataView::Wire => unreachable!(),
        };
        let start = span.range.start.checked_add(offset).ok_or_else(invalid)?;
        let end = span.range.end.checked_add(offset).ok_or_else(invalid)?;
        if span.view == DataView::Body && end > self.wire_byte_map.len().saturating_sub(1) {
            return Err(invalid());
        }
        let ranges = self.wire_byte_map.get(start..end).ok_or_else(invalid)?;
        let mut output: Vec<ByteRange> = Vec::new();
        for range in ranges {
            if let Some(last) = output.last_mut().filter(|last| last.end == range.start) {
                last.end = range.end;
            } else {
                output.push(*range);
            }
        }
        Ok(output)
    }

    pub(crate) fn from_frame(
        parsed: &ParsedHeader,
        data: &[u8],
        wire_byte_map: Vec<ByteRange>,
        wire_length: usize,
    ) -> Result<Self> {
        let mut trace = Self {
            fields: Vec::new(),
            wire_byte_map,
            body_offset: parsed.header_length,
            wire_length,
        };
        let header = &parsed.header;
        let modern = parsed.wire_format == WireFormat::Version2019;
        let phone_start = if modern { 5 } else { 4 };
        let phone_end = phone_start + if modern { 10 } else { 6 };
        let mut add = |path: &str, start: usize, end: usize, value: Value| {
            trace.add_field(
                path,
                DataSpan {
                    view: DataView::Unescaped,
                    range: ByteRange { start, end },
                },
                value,
                data,
            )
        };
        add("header.messageId", 0, 2, json!(header.message_id))?;
        add(
            "header.properties",
            2,
            4,
            json!(u16::from_be_bytes([data[2], data[3]])),
        )?;
        add("header.bodyLength", 2, 4, json!(parsed.body_length))?;
        add("header.encryption", 2, 4, json!(header.encryption))?;
        add("header.versionFlag", 2, 4, json!(modern))?;
        add("header.reserved", 2, 4, json!(header.reserved))?;
        if modern {
            add("header.protocolVersion", 4, 5, json!(data[4]))?;
        }
        add(
            "header.phoneNumber",
            phone_start,
            phone_end,
            json!(header.phone_number),
        )?;
        add(
            "header.serialNumber",
            phone_end,
            phone_end + 2,
            json!(header.serial_number),
        )?;
        if let Some(packet) = header.packet {
            add(
                "header.packet.total",
                phone_end + 2,
                phone_end + 4,
                json!(packet.total),
            )?;
            add(
                "header.packet.index",
                phone_end + 4,
                phone_end + 6,
                json!(packet.index),
            )?;
        }
        add(
            "body",
            parsed.header_length,
            data.len() - 1,
            json!(HexBytes::from(
                data[parsed.header_length..data.len() - 1].to_vec()
            )),
        )?;
        add(
            "checksum",
            data.len() - 1,
            data.len(),
            json!(data[data.len() - 1]),
        )?;
        Ok(trace)
    }
}
