use jt808_protocol::{ErrorCategory, read_document};
use jt808_testkit::{Fixture, FixtureExpected};
use serde_json::json;

#[test]
fn distributed_fixture_example_uses_the_public_schema() {
    let fixture: Fixture = read_document(include_str!(
        "../../../examples/fixtures/heartbeat-2013.json"
    ))
    .unwrap();
    assert_eq!(fixture.name, "legacy-heartbeat-manual");
    assert!(fixture.source.verification.contains("3B"));
}

#[test]
fn fixture_preserves_independent_source_and_wire_expectation() {
    let mut input = json!({
        "formatVersion": 1, "name": "manually-reviewed-heartbeat", "version": "2013",
        "source": {"description": "JT/T 808 heartbeat frame", "references": ["JT/T 808-2011: message 0x0002, header and frame format"], "verification": "manually laid out header and independently XORed bytes"},
        "input": {"operation": "decode", "hex": "7E0002000001380000000100013B7E"},
        "expected": {"kind": "wire", "hex": "7E0002000001380000000100013B7E"}
    });
    let fixture: Fixture = read_document(&input.to_string()).unwrap();
    assert!(matches!(fixture.expected, FixtureExpected::Wire { .. }));
    assert_eq!(fixture.source.references.len(), 1);
    let saved = serde_json::to_value(fixture).unwrap();
    assert_eq!(saved["expected"]["hex"], input["expected"]["hex"]);
    input["formatVersion"] = json!(2);
    assert_eq!(
        read_document::<Fixture>(&input.to_string())
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedFormat
    );
}
