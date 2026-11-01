use jt808_protocol::*;
use jt808_testkit::*;
use serde_json::json;
use std::{collections::BTreeSet, path::Path};

fn fixtures() -> Vec<Fixture> {
    load_fixtures(Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples/fixtures")).unwrap()
}

#[test]
fn saved_matrix_and_malformed_corpus_verify_without_runtime_generated_expectations() {
    let fixtures = fixtures();
    assert_eq!(fixtures.len(), 123);
    let failures: Vec<_> = fixtures
        .iter()
        .map(verify_fixture)
        .filter(|result| result.status != VerificationStatus::Passed)
        .map(|result| (result.fixture.name, result.actual, result.differences))
        .collect();
    assert!(failures.is_empty(), "{failures:#?}");
    let matrix: BTreeSet<_> = fixtures
        .iter()
        .filter(|fixture| fixture.name.starts_with("matrix-") && fixture.name.ends_with("-encode"))
        .map(|fixture| {
            let FixtureInput::Encode { message } = &fixture.input else {
                panic!()
            };
            let input: CodecMessage = serde_json::from_value(message.clone()).unwrap();
            (fixture.version.to_string(), input.body.message_id())
        })
        .collect();
    for version in [
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ] {
        for capability in message_capabilities() {
            assert!(matrix.contains(&(version.to_string(), capability.message_id)));
        }
    }
}

#[test]
fn mutating_observed_wire_field_or_error_must_fail_the_fixed_expectation() {
    let fixtures = fixtures();
    for fixture in &fixtures {
        let mut observation = observe_fixture(fixture);
        match &fixture.expected {
            FixtureExpected::Wire { .. } => observation.wire = Some(vec![0x7e, 0x7e].into()),
            FixtureExpected::Fields { .. } => {
                observation.fields = Some(json!({"body":{"type":"invented"}}))
            }
            FixtureExpected::Error { category } => {
                observation.error = Some(SimulatorError::new(
                    if *category == ErrorCategory::Io {
                        ErrorCategory::Network
                    } else {
                        ErrorCategory::Io
                    },
                    "injected incorrect implementation result",
                ))
            }
        }
        assert_eq!(
            verify_observation(fixture, observation).status,
            VerificationStatus::Failed,
            "{} accepted a mutation",
            fixture.name
        );
    }
}

#[test]
fn field_expectations_preserve_null_missing_order_and_escaped_pointer_names() {
    let mut fixture = fixtures().into_iter().next().unwrap();
    fixture.expected = FixtureExpected::Fields {
        fields: json!({"a/b~c":null,"records":[{"speed":123},{"speed":124}]}),
    };
    let pass = FixtureObservation {
        fields: Some(
            json!({"a/b~c":null,"records":[{"speed":123,"other":1},{"speed":124}],"other":2}),
        ),
        ..Default::default()
    };
    assert_eq!(
        verify_observation(&fixture, pass).status,
        VerificationStatus::Passed
    );
    let fail = FixtureObservation {
        fields: Some(json!({"records":[{"speed":124},{"speed":123}]})),
        ..Default::default()
    };
    let result = verify_observation(&fixture, fail);
    assert_eq!(result.status, VerificationStatus::Failed);
    assert!(
        result
            .differences
            .iter()
            .any(|difference| difference.path == "/a~1b~0c"
                && difference.actual == ObservedValue::Missing
                && difference.expected == ObservedValue::Present(json!(null)))
    );
    assert!(
        result
            .differences
            .iter()
            .any(|difference| difference.path == "/records/0/speed")
    );
}

#[test]
fn decoding_requires_one_complete_logical_message_and_explicit_version() {
    let fixtures = fixtures();
    let fixture = fixtures
        .iter()
        .find(|fixture| fixture.name == "matrix-2013-0002-encode")
        .unwrap();
    let FixtureInput::Encode { message } = &fixture.input else {
        panic!()
    };
    let input: CodecMessage = serde_json::from_value(message.clone()).unwrap();
    let encoded = encode(&input).unwrap();
    assert_eq!(
        decode_frames(&encoded.frames, ProtocolVersion::V2019)
            .unwrap_err()
            .category,
        ErrorCategory::VersionConflict
    );
    let mut double = encoded.frames.clone();
    double.extend(encoded.frames);
    assert_eq!(
        decode_frames(&double, ProtocolVersion::V2013)
            .unwrap_err()
            .category,
        ErrorCategory::Configuration
    );
}
