use jt808_protocol::*;
use jt808_testkit::CodecMessage;
use serde::{Deserialize, Serialize};
use std::time::Instant;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WireFieldRange {
    pub frame: usize,
    pub range: ByteRange,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InspectionField {
    #[serde(flatten)]
    pub field: FieldTrace,
    pub wire_ranges: Vec<WireFieldRange>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CodecInspection {
    pub frames: Vec<HexBytes>,
    pub unescaped_frames: Vec<HexBytes>,
    pub body_hex: HexBytes,
    pub header: FrameHeader,
    pub body: Option<MessageBody>,
    pub fields: Vec<InspectionField>,
    pub error: Option<SimulatorError>,
}
pub fn inspect_encode(message: &CodecMessage) -> Result<CodecInspection> {
    let encoded = jt808_testkit::encode(message)?;
    inspect_decode(&encoded.wire(), message.header.version)
}
pub fn inspect_decode(hex: &HexBytes, version: Option<ProtocolVersion>) -> Result<CodecInspection> {
    inspect_limited(hex, version, usize::MAX)
}
pub(crate) fn inspect_limited(
    hex: &HexBytes,
    version: Option<ProtocolVersion>,
    limit: usize,
) -> Result<CodecInspection> {
    let mut assembler = Reassembler::new(ReassemblyLimits::default())?;
    let mut complete = None;
    for frame in decode_datagram(
        hex.as_bytes(),
        DecodeOptions {
            version,
            trace: true,
            ..Default::default()
        },
    )? {
        if let ReassemblyOutcome::Complete(message) =
            assembler.push("workbench", 0, frame?, Instant::now())?
        {
            if complete.is_some() {
                return Err(SimulatorError::new(
                    ErrorCategory::Configuration,
                    "inspect one logical message at a time",
                ));
            }
            complete = Some(message);
        }
    }
    if assembler.active_groups() != 0 {
        return Err(SimulatorError::new(
            ErrorCategory::IncompleteFrame,
            "subpacket group is incomplete",
        ));
    }
    let message = complete.ok_or_else(|| {
        SimulatorError::new(ErrorCategory::IncompleteFrame, "no complete message")
    })?;
    inspect_message(*message, limit)
}

pub(crate) fn inspect_message(message: LogicalMessage, limit: usize) -> Result<CodecInspection> {
    let mut fields = Vec::new();
    for (index, frame) in message.frames.iter().enumerate() {
        if let Some(trace) = &frame.trace {
            for field in &trace.fields {
                if fields.len() >= limit {
                    return Err(SimulatorError::new(
                        ErrorCategory::Capacity,
                        "trace field limit exceeded",
                    ));
                }
                let mut output = field.clone();
                output.path = format!("frames[{index}].{}", field.path);
                fields.push(InspectionField {
                    field: output,
                    wire_ranges: trace
                        .map_range(field.span)?
                        .into_iter()
                        .map(|range| WireFieldRange {
                            frame: index,
                            range,
                        })
                        .collect(),
                });
            }
        }
    }
    // A physical fragment has no standalone business body.
    let (body, error) = if message.header.packet.is_some() {
        (None, None)
    } else {
        match message.interpret_body_limited(true, limit - fields.len()) {
            BodyInterpretation::Structured { decoded } => {
                for field in decoded.fields {
                    fields.push(InspectionField {
                        wire_ranges: message
                            .wire_ranges(field.span)?
                            .into_iter()
                            .map(|mapped| WireFieldRange {
                                frame: usize::from(mapped.packet_index.saturating_sub(1)),
                                range: mapped.range,
                            })
                            .collect(),
                        field,
                    });
                }
                (Some(decoded.body), None)
            }
            BodyInterpretation::Opaque { error, .. }
            | BodyInterpretation::Invalid { error, .. } => (None, Some(error)),
        }
    };
    Ok(CodecInspection {
        frames: message.frames.iter().map(|f| f.wire.clone()).collect(),
        unescaped_frames: message.frames.iter().map(|f| f.unescaped.clone()).collect(),
        body_hex: message.body,
        header: message.header,
        body,
        fields,
        error,
    })
}
