use crate::{
    CodecDecoded, CodecEncoded, CodecMessage, Fixture, FixtureExpected, FixtureInput,
    FixtureObservation, FixtureResult, VerificationStatus, decode_frames, encode,
    verify_observation,
};
use jt808_protocol::{ErrorCategory, FormatVersion, ProtocolVersion, Result, SimulatorError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{future::Future, pin::Pin, time::Duration};

pub type ReferenceFuture<'a, T> = Pin<Box<dyn Future<Output = Result<T>> + Send + 'a>>;
pub trait ReferenceCodec: Send + Sync {
    fn capabilities(&self) -> ReferenceFuture<'_, ReferenceCapabilities>;
    fn encode<'a>(
        &'a self,
        message: &'a CodecMessage,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecEncoded>>;
    fn decode<'a>(
        &'a self,
        frames: &'a CodecEncoded,
        version: ProtocolVersion,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecDecoded>>;
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReferenceMessageCapability {
    pub version: ProtocolVersion,
    pub message_id: u16,
    pub encode: bool,
    pub decode: bool,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReferenceCapabilities {
    pub id: String,
    pub description: String,
    pub messages: Vec<ReferenceMessageCapability>,
    pub exact_wire_comparison: bool,
    pub explicit_decode_version: bool,
    pub limitations: Vec<String>,
}
impl ReferenceCapabilities {
    fn supports(&self, version: ProtocolVersion, id: u16, encode: bool) -> bool {
        self.messages.iter().any(|capability| {
            capability.version == version
                && capability.message_id == id
                && if encode {
                    capability.encode
                } else {
                    capability.decode
                }
        })
    }
}
/// The adapter retains its original response separately from its server-neutral model.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceResponse<T> {
    pub value: T,
    pub original: Value,
    pub observed_version: Option<ProtocolVersion>,
    pub limitations: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComparisonRequest {
    pub format_version: FormatVersion,
    pub message: CodecMessage,
    #[serde(default)]
    pub fixture: Option<Fixture>,
}
#[derive(Debug, Clone)]
pub struct ComparisonOptions {
    pub timeout: Duration,
}
impl Default for ComparisonOptions {
    fn default() -> Self {
        Self {
            timeout: Duration::from_secs(5),
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ComparisonStatus {
    Equal,
    Different,
    Unsupported,
    ReferenceFailed,
    Skipped,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ComparisonPath {
    IndependentEncodingWire,
    ReassembledBodyBytes,
    ReassembledFields,
    RustEncodingReferenceDecoding,
    ReferenceEncodingRustDecoding,
}
const PATHS: [ComparisonPath; 5] = [
    ComparisonPath::IndependentEncodingWire,
    ComparisonPath::ReassembledBodyBytes,
    ComparisonPath::ReassembledFields,
    ComparisonPath::RustEncodingReferenceDecoding,
    ComparisonPath::ReferenceEncodingRustDecoding,
];
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonPathResult {
    pub path: ComparisonPath,
    pub status: ComparisonStatus,
    pub left: Option<Value>,
    pub right: Option<Value>,
    pub reference_original: Option<Value>,
    pub observed_version: Option<ProtocolVersion>,
    pub limitations: Vec<String>,
    pub error: Option<SimulatorError>,
    pub byte_comparison: Option<crate::ByteComparison>,
    pub field_comparison: Option<crate::FieldComparison>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ComparisonReport {
    pub format_version: FormatVersion,
    pub request: ComparisonRequest,
    pub reference: Option<ReferenceCapabilities>,
    pub status: ComparisonStatus,
    pub paths: Vec<ComparisonPathResult>,
    pub local_fixture: Option<FixtureResult>,
    pub reference_fixture: Option<FixtureResult>,
    pub local_error: Option<SimulatorError>,
}

pub async fn compare(
    reference: Option<&dyn ReferenceCodec>,
    request: ComparisonRequest,
    options: &ComparisonOptions,
) -> Result<ComparisonReport> {
    if options.timeout.is_zero() {
        return Err(configuration("reference timeout must be positive"));
    }
    let version = request
        .message
        .header
        .version
        .ok_or_else(|| configuration("comparison requires an explicit protocol version"))?;
    let id = request.message.header.message_id;
    let mut report = ComparisonReport {
        format_version: FormatVersion,
        request: request.clone(),
        reference: None,
        status: ComparisonStatus::Skipped,
        paths: Vec::new(),
        local_fixture: None,
        reference_fixture: None,
        local_error: None,
    };
    let local = match encode(&request.message) {
        Ok(value) => value,
        Err(error) => {
            report.local_fixture = request.fixture.as_ref().map(|fixture| {
                verify_observation(
                    fixture,
                    FixtureObservation {
                        error: Some(error.clone()),
                        ..Default::default()
                    },
                )
            });
            report.local_error = Some(error);
            report.status = ComparisonStatus::Different;
            report.paths = PATHS
                .into_iter()
                .map(|path| {
                    unavailable(
                        path,
                        ComparisonStatus::Skipped,
                        "local encoding failed",
                        None,
                    )
                })
                .collect();
            return Ok(report);
        }
    };
    validate_fixture(&request, &local)?;
    let local_decoded = decode_frames(&local.frames, version);
    report.local_fixture = request.fixture.as_ref().map(|fixture| {
        verify_observation(fixture, observation(&local, local_decoded.as_ref().ok()))
    });
    let Some(reference) = reference else {
        report.paths = PATHS
            .into_iter()
            .map(|path| {
                unavailable(
                    path,
                    ComparisonStatus::Skipped,
                    "reference integration is disabled",
                    None,
                )
            })
            .collect();
        report.status = aggregate(&report);
        return Ok(report);
    };
    let capabilities = match call(options, reference.capabilities()).await {
        Ok(value) => value,
        Err(error) => {
            report.paths = PATHS
                .into_iter()
                .map(|path| {
                    unavailable(
                        path,
                        ComparisonStatus::ReferenceFailed,
                        "reference capability discovery failed",
                        Some(error.clone()),
                    )
                })
                .collect();
            report.status = aggregate(&report);
            return Ok(report);
        }
    };
    let can_encode = capabilities.supports(version, id, true);
    let can_decode = capabilities.supports(version, id, false);
    let encoded = if can_encode {
        Some(call(options, reference.encode(&request.message)).await)
    } else {
        None
    };
    let reference_on_local = if can_decode {
        Some(call(options, reference.decode(&local, version)).await)
    } else {
        None
    };
    let reference_on_own = if can_decode {
        if let Some(Ok(encoded)) = &encoded {
            Some(call(options, reference.decode(&encoded.value, version)).await)
        } else {
            None
        }
    } else {
        None
    };
    let reference_decoded = encoded
        .as_ref()
        .and_then(|result| result.as_ref().ok())
        .map(|encoded| decode_frames(&encoded.value.frames, version));
    for path in PATHS {
        let mut result = match path {
            ComparisonPath::RustEncodingReferenceDecoding => match &reference_on_local {
                Some(Ok(reference)) => decoded_pair(
                    path,
                    local_decoded.as_ref(),
                    Ok(&reference.value),
                    Some(reference),
                ),
                Some(Err(error)) => unavailable(
                    path,
                    ComparisonStatus::ReferenceFailed,
                    "reference decode call failed",
                    Some(error.clone()),
                ),
                None => unavailable(
                    path,
                    ComparisonStatus::Unsupported,
                    "reference does not advertise this decode capability",
                    None,
                ),
            },
            ComparisonPath::ReferenceEncodingRustDecoding => {
                match (&encoded, &reference_on_own, &reference_decoded) {
                    (None, _, _) => unavailable(
                        path,
                        ComparisonStatus::Unsupported,
                        "reference does not advertise this encode capability",
                        None,
                    ),
                    (Some(Err(error)), _, _) => unavailable(
                        path,
                        ComparisonStatus::ReferenceFailed,
                        "reference encode call failed",
                        Some(error.clone()),
                    ),
                    (_, Some(Err(error)), _) => unavailable(
                        path,
                        ComparisonStatus::ReferenceFailed,
                        "reference cannot decode its encoded output",
                        Some(error.clone()),
                    ),
                    (_, Some(Ok(reference)), Some(decoded)) => decoded_pair(
                        path,
                        decoded.as_ref(),
                        Ok(&reference.value),
                        Some(reference),
                    ),
                    _ => unavailable(
                        path,
                        ComparisonStatus::Unsupported,
                        "reference decode capability is unavailable",
                        None,
                    ),
                }
            }
            _ => match &encoded {
                None => unavailable(
                    path,
                    ComparisonStatus::Unsupported,
                    "reference does not advertise this encode capability",
                    None,
                ),
                Some(Err(error)) => unavailable(
                    path,
                    ComparisonStatus::ReferenceFailed,
                    "reference encode call failed",
                    Some(error.clone()),
                ),
                Some(Ok(encoded)) => {
                    let mut result = match path {
                        ComparisonPath::IndependentEncodingWire => {
                            pair(path, json!(local.frames), json!(encoded.value.frames))
                        }
                        ComparisonPath::ReassembledBodyBytes => {
                            match (&local_decoded, &reference_decoded) {
                                (Ok(left), Some(Ok(right))) => {
                                    pair(path, json!(left.body_hex), json!(right.body_hex))
                                }
                                (Err(error), _) | (_, Some(Err(error))) => unavailable(
                                    path,
                                    ComparisonStatus::Different,
                                    "local decoder rejected an encoded output",
                                    Some(error.clone()),
                                ),
                                _ => unavailable(
                                    path,
                                    ComparisonStatus::Skipped,
                                    "encoded output unavailable",
                                    None,
                                ),
                            }
                        }
                        ComparisonPath::ReassembledFields => decoded_pair(
                            path,
                            local_decoded.as_ref(),
                            reference_decoded
                                .as_ref()
                                .expect("encoded output has a decode result")
                                .as_ref(),
                            None,
                        ),
                        _ => unreachable!(),
                    };
                    if path == ComparisonPath::IndependentEncodingWire
                        && !capabilities.exact_wire_comparison
                    {
                        result.status = ComparisonStatus::Unsupported;
                        result.limitations.push("reference cannot guarantee the requested serial/packet strategy for exact wire comparison".into());
                    }
                    result.reference_original = Some(encoded.original.clone());
                    result.observed_version = encoded.observed_version;
                    result.limitations.extend(encoded.limitations.clone());
                    result
                }
            },
        };
        result.limitations.extend(capabilities.limitations.clone());
        if !capabilities.explicit_decode_version
            && matches!(
                path,
                ComparisonPath::RustEncodingReferenceDecoding
                    | ComparisonPath::ReferenceEncodingRustDecoding
            )
        {
            result.limitations.push("reference decoder uses its own version inference; requested version was not forced".into());
        }
        report.paths.push(result);
    }
    if let Some(Ok(encoded)) = &encoded {
        report.reference_fixture = request.fixture.as_ref().and_then(|fixture| {
            if matches!(fixture.expected, FixtureExpected::Fields { .. })
                && reference_on_own.is_none()
            {
                return None;
            }
            Some(verify_observation(
                fixture,
                observation(
                    &encoded.value,
                    reference_on_own
                        .as_ref()
                        .and_then(|result| result.as_ref().ok())
                        .map(|response| &response.value),
                ),
            ))
        });
    }
    report.reference = Some(capabilities);
    report.status = aggregate(&report);
    Ok(report)
}

fn observation(encoded: &CodecEncoded, decoded: Option<&CodecDecoded>) -> FixtureObservation {
    FixtureObservation {
        wire: Some(encoded.wire()),
        fields: decoded.map(|decoded| json!(decoded)),
        error: None,
    }
}
fn validate_fixture(request: &ComparisonRequest, encoded: &CodecEncoded) -> Result<()> {
    if let Some(fixture) = &request.fixture {
        let matches = fixture.version == request.message.header.version.expect("validated version")
            && match &fixture.input {
                FixtureInput::Encode { message } => {
                    serde_json::from_value::<CodecMessage>(message.clone())
                        .is_ok_and(|message| message == request.message)
                }
                FixtureInput::Decode { hex } => *hex == encoded.wire(),
            };
        if !matches {
            return Err(configuration(
                "fixed expectation belongs to a different input/context",
            ));
        }
    }
    Ok(())
}
fn fields(decoded: &CodecDecoded) -> Value {
    json!({"header":decoded.header,"body":decoded.body})
}
fn decoded_pair(
    path: ComparisonPath,
    left: std::result::Result<&CodecDecoded, &SimulatorError>,
    right: std::result::Result<&CodecDecoded, &SimulatorError>,
    reference: Option<&ReferenceResponse<CodecDecoded>>,
) -> ComparisonPathResult {
    let mut result = match (left, right) {
        (Ok(left), Ok(right)) => pair(path, fields(left), fields(right)),
        (Err(error), _) | (_, Err(error)) => unavailable(
            path,
            ComparisonStatus::Different,
            "local decoder rejected an encoded output",
            Some(error.clone()),
        ),
    };
    if let Some(reference) = reference {
        result.reference_original = Some(reference.original.clone());
        result.observed_version = reference.observed_version;
        result.limitations.extend(reference.limitations.clone());
    }
    result
}
fn pair(path: ComparisonPath, left: Value, right: Value) -> ComparisonPathResult {
    let bytes = matches!(
        path,
        ComparisonPath::IndependentEncodingWire | ComparisonPath::ReassembledBodyBytes
    );
    let byte_comparison =
        bytes.then(|| crate::compare_bytes(&value_bytes(&left), &value_bytes(&right), 1000));
    let field_comparison = (!bytes).then(|| {
        crate::compare_fields(&left, &right, &[], &[], 1000)
            .expect("no normalization rules can fail")
    });
    ComparisonPathResult {
        path,
        status: if left == right {
            ComparisonStatus::Equal
        } else {
            ComparisonStatus::Different
        },
        left: Some(left),
        right: Some(right),
        reference_original: None,
        observed_version: None,
        limitations: Vec::new(),
        error: None,
        byte_comparison,
        field_comparison,
    }
}
fn unavailable(
    path: ComparisonPath,
    status: ComparisonStatus,
    reason: &str,
    error: Option<SimulatorError>,
) -> ComparisonPathResult {
    let status = if status == ComparisonStatus::ReferenceFailed
        && error
            .as_ref()
            .is_some_and(|e| e.category == ErrorCategory::UnsupportedMessage)
    {
        ComparisonStatus::Unsupported
    } else {
        status
    };
    let reference_original = error
        .as_ref()
        .and_then(|e| e.raw_hex.as_ref())
        .and_then(|hex| hex.parse::<jt808_protocol::HexBytes>().ok())
        .and_then(|hex| serde_json::from_slice(hex.as_bytes()).ok());
    ComparisonPathResult {
        path,
        status,
        left: None,
        right: None,
        reference_original,
        observed_version: None,
        limitations: vec![reason.into()],
        error,
        byte_comparison: None,
        field_comparison: None,
    }
}
fn value_bytes(value: &Value) -> Vec<u8> {
    match value {
        Value::String(hex) => hex
            .parse::<jt808_protocol::HexBytes>()
            .expect("canonical Hex")
            .into_bytes(),
        Value::Array(frames) => frames.iter().flat_map(value_bytes).collect(),
        _ => unreachable!("byte comparison only receives Hex strings or frame arrays"),
    }
}
fn aggregate(report: &ComparisonReport) -> ComparisonStatus {
    if report.local_error.is_some()
        || report
            .local_fixture
            .as_ref()
            .is_some_and(|result| result.status == VerificationStatus::Failed)
        || report
            .reference_fixture
            .as_ref()
            .is_some_and(|result| result.status == VerificationStatus::Failed)
    {
        return ComparisonStatus::Different;
    }
    for status in [
        ComparisonStatus::Different,
        ComparisonStatus::ReferenceFailed,
        ComparisonStatus::Unsupported,
        ComparisonStatus::Skipped,
    ] {
        if report.paths.iter().any(|path| path.status == status) {
            return status;
        }
    }
    ComparisonStatus::Equal
}
async fn call<T>(options: &ComparisonOptions, future: ReferenceFuture<'_, T>) -> Result<T> {
    tokio::time::timeout(options.timeout, future)
        .await
        .map_err(|_| SimulatorError::new(ErrorCategory::Timeout, "reference call timed out"))?
}
fn configuration(message: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message)
}
