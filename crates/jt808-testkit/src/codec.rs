use jt808_protocol::{
    BodyInterpretation, DecodeOptions, ErrorCategory, FrameHeader, HexBytes, MessageBody,
    ProtocolVersion, Reassembler, ReassemblyLimits, ReassemblyOutcome, Result, SimulatorError,
    decode_frame, encode_message,
};
use serde::{Deserialize, Serialize};
use std::time::Instant;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CodecMessage {
    pub header: FrameHeader,
    pub body: MessageBody,
    #[serde(default = "frame_limit")]
    pub max_body_bytes_per_frame: usize,
}
fn frame_limit() -> usize {
    1023
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CodecEncoded {
    pub frames: Vec<HexBytes>,
}
impl CodecEncoded {
    pub fn wire(&self) -> HexBytes {
        self.frames
            .iter()
            .flat_map(|frame| frame.as_bytes().iter().copied())
            .collect::<Vec<_>>()
            .into()
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CodecDecoded {
    pub header: FrameHeader,
    pub body: MessageBody,
    pub body_hex: HexBytes,
    pub frames: Vec<HexBytes>,
}
pub fn encode(message: &CodecMessage) -> Result<CodecEncoded> {
    Ok(CodecEncoded {
        frames: encode_message(
            &message.header,
            &message.body,
            message.max_body_bytes_per_frame,
        )?
        .into_iter()
        .map(HexBytes::from)
        .collect(),
    })
}
pub fn decode_frames(frames: &[HexBytes], version: ProtocolVersion) -> Result<CodecDecoded> {
    let mut assembler = Reassembler::new(ReassemblyLimits::default())?;
    let mut complete = None;
    for frame in frames {
        let frame = decode_frame(
            frame.as_bytes(),
            DecodeOptions {
                version: Some(version),
                trace: true,
                ..Default::default()
            },
        )?;
        if let ReassemblyOutcome::Complete(message) =
            assembler.push("offline", 0, frame, Instant::now())?
        {
            if complete.is_some() {
                return Err(SimulatorError::new(
                    ErrorCategory::Configuration,
                    "expected one logical message, received multiple",
                ));
            }
            complete = Some(message);
        }
    }
    if assembler.active_groups() != 0 {
        return Err(SimulatorError::new(
            ErrorCategory::IncompleteFrame,
            "fixture has incomplete subpacket groups",
        ));
    }
    let message = complete.ok_or_else(|| {
        SimulatorError::new(ErrorCategory::IncompleteFrame, "no complete message")
    })?;
    let body = match message.interpret_body(true) {
        BodyInterpretation::Structured { decoded } => decoded.body,
        BodyInterpretation::Opaque { error, .. } | BodyInterpretation::Invalid { error, .. } => {
            return Err(error);
        }
    };
    Ok(CodecDecoded {
        header: message.header,
        body,
        body_hex: message.body,
        frames: frames.to_vec(),
    })
}
