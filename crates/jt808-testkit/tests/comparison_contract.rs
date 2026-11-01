use jt808_protocol::*;
use jt808_testkit::*;
use serde_json::{Value, json};
use std::{path::Path, sync::Mutex, time::Duration};

struct FixedReference {
    capabilities: Result<ReferenceCapabilities>,
    encoded: Result<ReferenceResponse<CodecEncoded>>,
    decoded: Result<ReferenceResponse<CodecDecoded>>,
    calls: Mutex<Vec<&'static str>>,
    hang_decode: bool,
}
impl ReferenceCodec for FixedReference {
    fn capabilities(&self) -> ReferenceFuture<'_, ReferenceCapabilities> {
        self.calls.lock().unwrap().push("capabilities");
        Box::pin(async { self.capabilities.clone() })
    }
    fn encode<'a>(
        &'a self,
        _message: &'a CodecMessage,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecEncoded>> {
        self.calls.lock().unwrap().push("encode");
        Box::pin(async { self.encoded.clone() })
    }
    fn decode<'a>(
        &'a self,
        _frames: &'a CodecEncoded,
        _version: ProtocolVersion,
    ) -> ReferenceFuture<'a, ReferenceResponse<CodecDecoded>> {
        self.calls.lock().unwrap().push("decode");
        if self.hang_decode {
            Box::pin(std::future::pending())
        } else {
            Box::pin(async { self.decoded.clone() })
        }
    }
}

/// This reference only reads saved constants, never calls the local encode/decode implementation.
fn fixed(version: ProtocolVersion, id: u16) -> (ComparisonRequest, FixedReference) {
    let fixtures = load_fixtures(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/fixtures/message-matrix.json"),
    )
    .unwrap();
    let prefix = format!("matrix-{version}-{id:04X}");
    let encoded_fixture = fixtures
        .iter()
        .find(|fixture| fixture.name == format!("{prefix}-encode"))
        .unwrap()
        .clone();
    let decoded_fixture = fixtures
        .iter()
        .find(|fixture| fixture.name == format!("{prefix}-decode"))
        .unwrap();
    let FixtureInput::Encode { message } = &encoded_fixture.input else {
        panic!()
    };
    let message: CodecMessage = serde_json::from_value(message.clone()).unwrap();
    let FixtureExpected::Wire { hex } = &encoded_fixture.expected else {
        panic!()
    };
    let encoded = CodecEncoded {
        frames: vec![hex.clone()],
    };
    let FixtureExpected::Fields { fields } = &decoded_fixture.expected else {
        panic!()
    };
    let mut fields = fields.clone();
    fields["frames"] = json!(encoded.frames);
    let decoded: CodecDecoded = serde_json::from_value(fields).unwrap();
    let reference = FixedReference {
        capabilities: Ok(ReferenceCapabilities {
            id: "fixed-independent-reference".into(),
            description: "only saved constants".into(),
            messages: vec![ReferenceMessageCapability {
                version,
                message_id: id,
                encode: true,
                decode: true,
            }],
            exact_wire_comparison: true,
            explicit_decode_version: true,
            limitations: Vec::new(),
        }),
        encoded: Ok(ReferenceResponse {
            value: encoded,
            original: json!({"origin":"saved-fixed-hex"}),
            observed_version: Some(version),
            limitations: Vec::new(),
        }),
        decoded: Ok(ReferenceResponse {
            value: decoded,
            original: json!({"origin":"saved-fixed-fields"}),
            observed_version: Some(version),
            limitations: Vec::new(),
        }),
        calls: Mutex::new(Vec::new()),
        hang_decode: false,
    };
    (
        ComparisonRequest {
            format_version: FormatVersion,
            message,
            fixture: Some(encoded_fixture),
        },
        reference,
    )
}

#[tokio::test]
async fn fixed_reference_verifies_independent_encode_and_both_cross_decode_directions() {
    for (version, id) in [
        (ProtocolVersion::V2013, 0x200),
        (ProtocolVersion::V2019, 0x704),
    ] {
        let (request, reference) = fixed(version, id);
        let report = compare(Some(&reference), request, &ComparisonOptions::default())
            .await
            .unwrap();
        assert_eq!(report.status, ComparisonStatus::Equal, "{report:#?}");
        assert_eq!(report.paths.len(), 5);
        assert!(
            report
                .paths
                .iter()
                .all(|path| path.status == ComparisonStatus::Equal
                    && path.left.is_some()
                    && path.right.is_some())
        );
        assert_eq!(
            report.local_fixture.unwrap().status,
            VerificationStatus::Passed
        );
        assert_eq!(
            report.reference_fixture.unwrap().status,
            VerificationStatus::Passed
        );
        assert_eq!(
            *reference.calls.lock().unwrap(),
            ["capabilities", "encode", "decode", "decode"]
        );
    }
}

#[tokio::test]
async fn two_implementations_agreeing_does_not_override_an_independent_expected_wire() {
    let (mut request, reference) = fixed(ProtocolVersion::V2013, 0x200);
    request.fixture.as_mut().unwrap().expected = FixtureExpected::Wire {
        hex: vec![0x7e, 0x7e].into(),
    };
    let report = compare(Some(&reference), request, &ComparisonOptions::default())
        .await
        .unwrap();
    assert!(
        report
            .paths
            .iter()
            .all(|path| path.status == ComparisonStatus::Equal)
    );
    assert_eq!(report.status, ComparisonStatus::Different);
    assert_eq!(
        report.local_fixture.unwrap().status,
        VerificationStatus::Failed
    );
    assert_eq!(
        report.reference_fixture.unwrap().status,
        VerificationStatus::Failed
    );
}

#[tokio::test]
async fn unsupported_capabilities_are_explicit_and_disabled_integration_never_probes() {
    let (request, mut reference) = fixed(ProtocolVersion::V2013, 0x200);
    let disabled = compare(None, request.clone(), &ComparisonOptions::default())
        .await
        .unwrap();
    assert_eq!(disabled.status, ComparisonStatus::Skipped);
    assert!(reference.calls.lock().unwrap().is_empty());
    assert_eq!(
        disabled.local_fixture.unwrap().status,
        VerificationStatus::Passed
    );
    reference.capabilities.as_mut().unwrap().messages.clear();
    let report = compare(Some(&reference), request, &ComparisonOptions::default())
        .await
        .unwrap();
    assert_eq!(report.status, ComparisonStatus::Unsupported);
    assert!(
        report
            .paths
            .iter()
            .all(|path| path.status == ComparisonStatus::Unsupported)
    );
    assert_eq!(*reference.calls.lock().unwrap(), ["capabilities"]);
}

#[tokio::test]
async fn reference_faults_and_timeouts_are_not_semantic_equality() {
    for stage in ["capabilities", "encode", "decode", "timeout"] {
        let (request, mut reference) = fixed(ProtocolVersion::V2013, 0x200);
        let error = SimulatorError::new(
            ErrorCategory::ReferenceUnavailable,
            "HTTP 200 contained a codec exception or missing required fields",
        );
        match stage {
            "capabilities" => reference.capabilities = Err(error),
            "encode" => reference.encoded = Err(error),
            "decode" => reference.decoded = Err(error),
            _ => reference.hang_decode = true,
        }
        let report = compare(
            Some(&reference),
            request,
            &ComparisonOptions {
                timeout: Duration::from_millis(5),
            },
        )
        .await
        .unwrap();
        assert_eq!(
            report.status,
            ComparisonStatus::ReferenceFailed,
            "{stage}: {report:#?}"
        );
        assert!(
            report
                .paths
                .iter()
                .any(|path| path.status == ComparisonStatus::ReferenceFailed)
        );
        assert_eq!(
            report.local_fixture.unwrap().status,
            VerificationStatus::Passed
        );
        if stage == "timeout" {
            assert!(report.paths.iter().any(|path| {
                path.error
                    .as_ref()
                    .is_some_and(|error| error.category == ErrorCategory::Timeout)
            }));
        }
    }
}

#[tokio::test]
async fn changed_public_fields_differ_and_reference_inference_and_wire_limits_remain_visible() {
    let (request, mut reference) = fixed(ProtocolVersion::V2013, 0x200);
    let response = reference.decoded.as_mut().unwrap();
    let MessageBody::Position(position) = &mut response.value.body else {
        panic!()
    };
    position.speed = 124;
    response.observed_version = Some(ProtocolVersion::V2011);
    response.original = json!({"inferred":"2011","speed":12.4});
    let capabilities = reference.capabilities.as_mut().unwrap();
    capabilities.explicit_decode_version = false;
    capabilities.exact_wire_comparison = false;
    let report = compare(Some(&reference), request, &ComparisonOptions::default())
        .await
        .unwrap();
    assert_eq!(report.status, ComparisonStatus::Different);
    let wire = report
        .paths
        .iter()
        .find(|path| path.path == ComparisonPath::IndependentEncodingWire)
        .unwrap();
    assert_eq!(wire.status, ComparisonStatus::Unsupported);
    let cross = report
        .paths
        .iter()
        .find(|path| path.path == ComparisonPath::RustEncodingReferenceDecoding)
        .unwrap();
    assert_eq!(cross.status, ComparisonStatus::Different);
    assert_eq!(cross.observed_version, Some(ProtocolVersion::V2011));
    assert!(
        cross
            .limitations
            .iter()
            .any(|limitation| limitation.contains("not forced"))
    );
    assert_eq!(
        cross.reference_original.as_ref().unwrap()["speed"],
        json!(12.4)
    );
}

#[tokio::test]
async fn expectation_from_a_different_input_is_rejected_before_reference_calls() {
    let (mut request, reference) = fixed(ProtocolVersion::V2013, 0x200);
    request.message.header.serial_number += 1;
    let error = compare(Some(&reference), request, &ComparisonOptions::default())
        .await
        .unwrap_err();
    assert_eq!(error.category, ErrorCategory::Configuration);
    assert!(reference.calls.lock().unwrap().is_empty());
    let mut value: Value = serde_json::to_value(request_model()).unwrap();
    value["formatVersion"] = json!(2);
    assert!(read_document::<ComparisonRequest>(&value.to_string()).is_err());
}
fn request_model() -> ComparisonRequest {
    fixed(ProtocolVersion::V2013, 0x200).0
}

#[tokio::test]
async fn different_subpacket_boundaries_remain_wire_differences_while_reassembled_fields_match() {
    let (mut request, mut reference) = fixed(ProtocolVersion::V2013, 0x704);
    let fixtures = load_fixtures(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/fixtures/message-matrix.json"),
    )
    .unwrap();
    let fixture = fixtures
        .iter()
        .find(|fixture| fixture.name == "fragmented-2013-blind-batch-encode")
        .unwrap();
    let FixtureInput::Encode { message } = &fixture.input else {
        panic!()
    };
    request.message = serde_json::from_value(message.clone()).unwrap();
    request.fixture = None;
    // Independent unsplit frame: body length 0042, fixed serial 7D7E, XOR 4F.
    let wire:HexBytes="7E070400420138000000017D017D02000201001C000000010000000C000F4240001E8480000A007B005A240229123456001F000000010000000C000F4240001E8480000A007B005A2402291234563101054F7E".parse().unwrap();
    reference.encoded.as_mut().unwrap().value.frames = vec![wire.clone()];
    let decoded = reference.decoded.as_mut().unwrap();
    decoded.value.frames = vec![wire];
    let MessageBody::BatchLocation(batch) = &mut decoded.value.body else {
        panic!()
    };
    batch.kind = BatchLocationType::BlindArea;
    let fixture = fixtures
        .iter()
        .find(|fixture| fixture.name == "fragmented-2013-blind-batch-decode")
        .unwrap();
    let FixtureExpected::Fields { fields } = &fixture.expected else {
        panic!()
    };
    decoded.value.body_hex = serde_json::from_value(fields["bodyHex"].clone()).unwrap();
    let report = compare(Some(&reference), request, &ComparisonOptions::default())
        .await
        .unwrap();
    assert_eq!(report.status, ComparisonStatus::Different);
    for path in &report.paths {
        if path.path == ComparisonPath::IndependentEncodingWire {
            assert_eq!(path.status, ComparisonStatus::Different);
            let comparison = path.byte_comparison.as_ref().unwrap();
            assert!(!comparison.equal);
            assert!(!comparison.differences.is_empty());
            assert_ne!(comparison.left_length, comparison.right_length);
        } else {
            assert_eq!(path.status, ComparisonStatus::Equal, "{path:#?}");
        }
    }
}
