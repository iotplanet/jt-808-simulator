use crate::{CodecInspection, ReferenceRuntime, inspect_decode, inspect_encode};
use jt808_protocol::*;
use jt808_testkit::{CodecMessage, ComparisonRequest};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "operation", content = "input", rename_all = "camelCase")]
pub enum HostCall {
    Capabilities {},
    CodecEncode {
        message: CodecMessage,
    },
    CodecDecode {
        hex: HexBytes,
        version: Option<ProtocolVersion>,
    },
    Compare(ComparisonRequest),
    ReferenceConfigure {
        settings: crate::ReferenceSettings,
    },
    // Stateful operations are routed by the host registry; their payload remains
    // public JSON so resource resolution uses the executing host's workspace.
    #[serde(untagged)]
    Stateful {
        operation: String,
        input: Value,
    },
}
pub async fn stateless_call(request: HostCall, reference: &ReferenceRuntime) -> Result<Value> {
    match request {
        HostCall::Capabilities {} => Ok(
            json!({"formatVersion":1,"executionLocation":reference.availability().execution_location,"reference":reference.availability(),"messages":message_capabilities()}),
        ),
        HostCall::CodecEncode { message } => serialize(inspect_encode(&message)?),
        HostCall::CodecDecode { hex, version } => serialize(inspect_decode(&hex, version)?),
        HostCall::Compare(request) => serialize(reference.compare(request).await?),
        HostCall::ReferenceConfigure { .. } => Err(SimulatorError::new(
            ErrorCategory::Configuration,
            "reference settings must be installed by the native host",
        )),
        HostCall::Stateful { operation, .. } => Err(SimulatorError::new(
            ErrorCategory::UnsupportedMessage,
            format!("operation requires a native task registry: {operation}"),
        )),
    }
}
fn serialize(value: impl Serialize) -> Result<Value> {
    serde_json::to_value(value)
        .map_err(|error| SimulatorError::new(ErrorCategory::Io, error.to_string()))
}

pub fn codec_result(value: Value) -> Result<CodecInspection> {
    serde_json::from_value(value)
        .map_err(|error| SimulatorError::new(ErrorCategory::InvalidField, error.to_string()))
}
