use jt808_host::*;
use jt808_protocol::*;
use serde_json::Value;
#[test]
fn project_contracts_round_trip_shared_fixture_without_loss() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../examples/contracts/projects.json")).unwrap();
    fn round_trip<T: serde::de::DeserializeOwned + serde::Serialize>(value: &Value) {
        let decoded: T = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(serde_json::to_value(decoded).unwrap(), *value);
    }
    round_trip::<SessionSummary>(&fixture["session"]);
    round_trip::<ProjectDetails>(&fixture["project"]);
    round_trip::<RunGroupSummary>(&fixture["group"]);
    round_trip::<ProjectDocument>(&fixture["document"]);
    let document: ProjectDocument = serde_json::from_value(fixture["document"].clone()).unwrap();
    assert_eq!(
        document.config.profile.groups[0].range.start.to_string(),
        "00000000000000000001"
    );
    assert_eq!(
        document.config.profile.generation.seed.as_deref(),
        Some("18446744073709551615")
    );
    let mut foreign = fixture["document"].clone();
    foreign["ownerId"] = "another-user".into();
    assert!(serde_json::from_value::<ProjectDocument>(foreign).is_err());
    assert!(
        serde_json::from_value::<RunDurationPolicy>(
            serde_json::json!({"mode":"continuous","duration":"10s"})
        )
        .is_err()
    );
}
#[tokio::test]
async fn shared_typescript_fixture_executes_in_rust_and_keeps_error_contract() {
    let fixture: Value =
        serde_json::from_str(include_str!("../../../examples/contracts/host.json")).unwrap();
    let request: HostCall = serde_json::from_value(fixture["request"].clone()).unwrap();
    let runtime = ReferenceRuntime::new(Default::default(), None, "contract-test").unwrap();
    let output = stateless_call(request, &runtime).await.unwrap();
    assert_eq!(output["header"]["phoneNumber"], "00000000000000000001");
    assert_eq!(output["header"]["serialNumber"], 0);
    assert!(!output["fields"].as_array().unwrap().is_empty());
    let error: SimulatorError = serde_json::from_value(fixture["error"].clone()).unwrap();
    assert_eq!(serde_json::to_value(error).unwrap(), fixture["error"]);
}
#[test]
fn nested_batch_field_maps_to_actual_subpackets_and_escaped_wire() {
    let fixtures = jt808_testkit::load_fixtures(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../examples/fixtures/message-matrix.json"),
    )
    .unwrap();
    let fixture = fixtures
        .into_iter()
        .find(|f| f.name == "matrix-2019-0704-encode")
        .unwrap();
    let jt808_testkit::FixtureInput::Encode { message } = fixture.input else {
        panic!()
    };
    let mut message: jt808_testkit::CodecMessage = serde_json::from_value(message).unwrap();
    message.max_body_bytes_per_frame = 30;
    let result = inspect_encode(&message).unwrap();
    assert!(result.frames.len() > 1);
    let field = result
        .fields
        .iter()
        .find(|f| f.field.path.contains("records[1]") && f.field.path.contains("speed"))
        .unwrap();
    assert_eq!(field.field.value, 123);
    assert!(!field.wire_ranges.is_empty());
    for mapping in &field.wire_ranges {
        assert!(mapping.range.end <= result.frames[mapping.frame].as_bytes().len());
    }
    let encoded: Vec<_> = result
        .frames
        .iter()
        .flat_map(|f| f.as_bytes())
        .copied()
        .collect();
    assert!(encoded.windows(2).any(|w| w == [0x7D, 0x01]));
    assert_eq!(result.body, Some(message.body));
}

#[test]
fn native_selected_profile_rejects_absolute_traversal_and_symlink_escapes() {
    let root = std::env::temp_dir().join(format!("jt808-selected-files-{}", std::process::id()));
    std::fs::create_dir_all(root.join("selected")).unwrap();
    std::fs::write(
        root.join("outside.json"),
        r#"{"formatVersion":1,"name":"outside","steps":[]}"#,
    )
    .unwrap();
    let mut profile: Value =
        serde_json::from_str(include_str!("../../../examples/mixed-profile.json")).unwrap();
    for reference in [
        "../outside.json".to_owned(),
        root.join("outside.json").to_str().unwrap().to_owned(),
        "scenes\\outside.json".to_owned(),
    ] {
        profile["scenario"] = reference.into();
        assert!(
            local_profile_resources(
                &root.join("selected/profile.json"),
                &profile.to_string(),
                1024 * 1024
            )
            .is_err()
        );
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(root.join("outside.json"), root.join("selected/link.json"))
            .unwrap();
        profile["scenario"] = "link.json".into();
        assert!(
            local_profile_resources(
                &root.join("selected/profile.json"),
                &profile.to_string(),
                1024 * 1024
            )
            .is_err()
        );
    }
    std::fs::remove_dir_all(root).unwrap();
}
