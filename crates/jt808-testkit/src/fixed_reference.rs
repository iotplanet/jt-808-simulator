use crate::{
    CodecDecoded, CodecEncoded, CodecMessage, Fixture, FixtureExpected, FixtureInput,
    ReferenceCapabilities, ReferenceCodec, ReferenceFuture, ReferenceMessageCapability,
    ReferenceResponse,
};
use jt808_protocol::{ErrorCategory, HexBytes, ProtocolVersion, Result, SimulatorError};
use serde_json::json;

/// A reference for reproducing the contract without a server. It reads saved expectations only.
pub struct FixtureReference {
    capabilities: ReferenceCapabilities,
    encodings: Vec<(CodecMessage, CodecEncoded, String)>,
    decodings: Vec<(ProtocolVersion, CodecEncoded, CodecDecoded, String)>,
}
impl FixtureReference {
    pub fn new(fixtures: &[Fixture]) -> Result<Self> {
        let mut encodings = Vec::new();
        let mut decodings = Vec::new();
        for fixture in fixtures {
            match (&fixture.input, &fixture.expected) {
                (FixtureInput::Encode { message }, FixtureExpected::Wire { hex }) => {
                    let message = serde_json::from_value::<CodecMessage>(message.clone())
                        .map_err(|error| invalid(error.to_string()))?;
                    encodings.push((message, frames(hex)?, fixture.name.clone()));
                }
                (FixtureInput::Decode { hex }, FixtureExpected::Fields { fields }) => {
                    let encoded = frames(hex)?;
                    let mut fields = fields.clone();
                    fields["frames"] = json!(encoded.frames);
                    // Partial field expectations remain fixtures; they cannot fabricate a full reference result.
                    if let Ok(decoded) = serde_json::from_value::<CodecDecoded>(fields) {
                        decodings.push((fixture.version, encoded, decoded, fixture.name.clone()));
                    }
                }
                _ => {}
            }
        }
        let mut messages = Vec::new();
        for (message, _, _) in &encodings {
            let Some(version) = message.header.version else {
                continue;
            };
            let id = message.header.message_id;
            if messages
                .iter()
                .any(|capability: &ReferenceMessageCapability| {
                    capability.version == version && capability.message_id == id
                })
            {
                continue;
            }
            messages.push(ReferenceMessageCapability {
                version,
                message_id: id,
                encode: true,
                decode: decodings
                    .iter()
                    .any(|(v, _, decoded, _)| *v == version && decoded.header.message_id == id),
            });
        }
        Ok(Self{capabilities:ReferenceCapabilities{id:"fixed-fixture-reference".into(),description:"Saved independent expectations; no local codec calls".into(),messages,exact_wire_comparison:true,explicit_decode_version:true,limitations:vec!["This offline reference only replays exact saved inputs and is not an independent general-purpose implementation.".into()]},encodings,decodings})
    }
}
impl ReferenceCodec for FixtureReference {
    fn capabilities(&self) -> ReferenceFuture<'_, ReferenceCapabilities> {
        Box::pin(async { Ok(self.capabilities.clone()) })
    }
    fn encode<'a>(
        &'a self,
        message: &'a CodecMessage,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecEncoded>> {
        Box::pin(async move {
            let (_, encoded, name) = self
                .encodings
                .iter()
                .find(|(input, _, _)| input == message)
                .ok_or_else(|| invalid("no saved encoding for this exact input"))?;
            Ok(ReferenceResponse {
                value: encoded.clone(),
                original: json!({"fixture":name,"frames":encoded.frames}),
                observed_version: message.header.version,
                limitations: Vec::new(),
            })
        })
    }
    fn decode<'a>(
        &'a self,
        encoded: &'a CodecEncoded,
        version: ProtocolVersion,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecDecoded>> {
        Box::pin(async move {
            let (_, _, decoded, name) = self
                .decodings
                .iter()
                .find(|(v, input, _, _)| *v == version && input == encoded)
                .ok_or_else(|| invalid("no complete saved decoding for this exact input"))?;
            Ok(ReferenceResponse {
                value: decoded.clone(),
                original: json!({"fixture":name,"fields":decoded}),
                observed_version: Some(version),
                limitations: Vec::new(),
            })
        })
    }
}
fn frames(hex: &HexBytes) -> Result<CodecEncoded> {
    let mut bytes = hex.as_bytes();
    let mut frames = Vec::new();
    while !bytes.is_empty() {
        if bytes[0] != 0x7e {
            return Err(invalid("saved wire does not start with 7E"));
        }
        let end = bytes[1..]
            .iter()
            .position(|byte| *byte == 0x7e)
            .map(|index| index + 2)
            .ok_or_else(|| invalid("saved wire has no ending 7E"))?;
        frames.push(bytes[..end].to_vec().into());
        bytes = &bytes[end..];
    }
    if frames.is_empty() {
        return Err(invalid("saved wire is empty"));
    }
    Ok(CodecEncoded { frames })
}
fn invalid(message: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::ReferenceUnavailable, message)
}
