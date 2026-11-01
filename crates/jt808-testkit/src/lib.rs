//! Independent protocol fixtures and reference comparison contracts.

mod codec;
mod comparison;
mod difference;
mod dispatch;
mod fixed_reference;
mod fixtures;

pub use codec::{CodecDecoded, CodecEncoded, CodecMessage, decode_frames, encode};
pub use comparison::*;
pub use difference::*;
pub use dispatch::*;
pub use fixed_reference::FixtureReference;
pub use fixtures::{
    FixtureCorpus, FixtureDifference, FixtureObservation, FixtureResult, VerificationStatus,
    load_fixtures, observe_fixture, verify_fixture, verify_observation,
};

use jt808_protocol::{ErrorCategory, FormatVersion, HexBytes, ProtocolVersion};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FixtureSource {
    pub description: String,
    pub references: Vec<String>,
    pub verification: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase", deny_unknown_fields)]
pub enum FixtureInput {
    Encode { message: Value },
    Decode { hex: HexBytes },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum FixtureExpected {
    Wire { hex: HexBytes },
    Fields { fields: Value },
    Error { category: ErrorCategory },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Fixture {
    pub format_version: FormatVersion,
    pub name: String,
    pub source: FixtureSource,
    pub version: ProtocolVersion,
    pub input: FixtureInput,
    pub expected: FixtureExpected,
}
