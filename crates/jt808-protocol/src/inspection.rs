use crate::{
    DecodedBody, ErrorCategory, FrameHeader, HexBytes, LogicalMessage, MessageBody, Result,
    SimulatorError, encode_message, message_capabilities,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpaqueReason {
    UnknownMessage,
    NotApplicable,
    Encrypted,
    VersionRequired,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum BodyInterpretation {
    Structured {
        decoded: DecodedBody,
    },
    Opaque {
        reason: OpaqueReason,
        error: SimulatorError,
        raw: HexBytes,
    },
    Invalid {
        error: SimulatorError,
        raw: HexBytes,
    },
}

impl LogicalMessage {
    /// A valid frame may still contain an invalid body. Preserve that distinction.
    pub fn interpret_body(&self, tracing: bool) -> BodyInterpretation {
        self.interpret_body_limited(tracing, usize::MAX)
    }
    /// Limit optional trace collection without changing ordinary protocol decoding.
    pub fn interpret_body_limited(&self, tracing: bool, limit: usize) -> BodyInterpretation {
        let result = if self.header.encryption != 0 {
            Err(SimulatorError::new(
                ErrorCategory::UnsupportedMessage,
                "encryption algorithm is not implemented",
            )
            .at("header.encryption")
            .with_raw(self.body.as_bytes()))
        } else {
            crate::message::decode_limited(
                self.header.message_id,
                self.header.version,
                self.body.as_bytes(),
                tracing,
                limit,
            )
        };
        match result {
            Ok(mut decoded) => {
                for field in &mut decoded.fields {
                    field.span.view = crate::DataView::Reassembled;
                }
                BodyInterpretation::Structured { decoded }
            }
            Err(error) => {
                let reason = if self.header.encryption != 0 {
                    Some(OpaqueReason::Encrypted)
                } else if error.category == ErrorCategory::VersionConflict {
                    Some(OpaqueReason::VersionRequired)
                } else if error.category == ErrorCategory::UnsupportedMessage {
                    Some(
                        if message_capabilities()
                            .iter()
                            .any(|c| c.message_id == self.header.message_id)
                        {
                            OpaqueReason::NotApplicable
                        } else {
                            OpaqueReason::UnknownMessage
                        },
                    )
                } else {
                    None
                };
                if let Some(reason) = reason {
                    BodyInterpretation::Opaque {
                        reason,
                        error,
                        raw: self.body.clone(),
                    }
                } else {
                    BodyInterpretation::Invalid {
                        error,
                        raw: self.body.clone(),
                    }
                }
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SendMode {
    Structured,
    Raw,
}

/// The transport writes these frame buffers in order, without any re-encoding.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedSend {
    mode: SendMode,
    frames: Vec<HexBytes>,
}
impl PreparedSend {
    pub fn raw(bytes: HexBytes) -> Self {
        Self {
            mode: SendMode::Raw,
            frames: vec![bytes],
        }
    }
    pub fn structured(
        header: &FrameHeader,
        body: &MessageBody,
        max_body_bytes_per_frame: usize,
    ) -> Result<Self> {
        Ok(Self {
            mode: SendMode::Structured,
            frames: encode_message(header, body, max_body_bytes_per_frame)?
                .into_iter()
                .map(HexBytes::from)
                .collect(),
        })
    }
    pub fn mode(&self) -> SendMode {
        self.mode
    }
    pub fn frames(&self) -> &[HexBytes] {
        &self.frames
    }
}
