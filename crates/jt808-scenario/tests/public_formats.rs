use jt808_protocol::{ErrorCategory, read_document};
use jt808_scenario::{DurationValue, Profile, RunReport, Scenario, StepAction};
use serde_json::{Value, json};
use std::time::Duration;

fn profile_json() -> Value {
    json!({
        "formatVersion": 1,
        "server": {"transport": "tcp", "host": "127.0.0.1", "port": 3927},
        "scenario": "scenarios/register-location.json", "duration": "10m", "rampUp": "0s",
        "groups": [{"version": "2019", "range": {"start": "99999999999999999990", "end": "99999999999999999999"}, "count": 10}],
        "generation": {"seed": "18446744073709551615", "fixedTime": "2026-11-01T12:00:00+08:00"}
    })
}

#[test]
fn profile_keeps_lossless_identifiers_and_visible_defaults() {
    let profile: Profile = read_document(&profile_json().to_string()).unwrap();
    let serialized = serde_json::to_value(&profile).unwrap();
    assert_eq!(
        serialized["groups"][0]["range"]["start"],
        "99999999999999999990"
    );
    assert_eq!(serialized["generation"]["seed"], "18446744073709551615");
    assert_eq!(serialized["generation"]["timezone"], "+08:00");
    assert_eq!(serialized["limits"]["maxBodyBytesPerFrame"], 1023);
    assert_eq!(serialized["limits"]["responseTimeout"], "5s");
    assert_eq!(profile.duration.as_duration(), Duration::from_secs(600));
    assert_eq!(profile.ramp_up.as_duration(), Duration::ZERO);
}

#[test]
fn profile_rejects_numeric_phones_unknown_fields_and_unknown_versions() {
    let mut input = profile_json();
    input["groups"][0]["range"]["start"] = json!(13800000001u64);
    assert!(read_document::<Profile>(&input.to_string()).is_err());
    let mut input = profile_json();
    input["formatVersion"] = json!(2);
    let error = read_document::<Profile>(&input.to_string()).unwrap_err();
    assert_eq!(error.category, ErrorCategory::UnsupportedFormat);
    assert_eq!(error.path.as_deref(), Some("formatVersion"));
    let mut input = profile_json();
    input["rampup"] = json!("10s");
    assert!(read_document::<Profile>(&input.to_string()).is_err());
}

#[test]
fn scenarios_keep_stable_steps_and_reject_unknown_step_types() {
    let mut input = json!({"formatVersion": 1, "name": "handshake", "steps": [
        {"id": "connect", "type": "connect"},
        {"id": "raw", "type": "rawSend", "hex": "7E00"},
        {"id": "wait", "type": "wait", "request": "raw", "timeout": "5s"},
        {"id": "heartbeat", "type": "periodic", "interval": "30s", "resumeAfterReconnect": true, "steps": []}
    ]});
    let scene: Scenario = read_document(&input.to_string()).unwrap();
    assert_eq!(scene.steps[1].id, "raw");
    assert!(matches!(scene.steps[1].action, StepAction::RawSend { .. }));
    let saved = serde_json::to_value(scene).unwrap();
    assert_eq!(saved["steps"][3]["resumeAfterReconnect"], true);
    input["steps"][0]["type"] = json!("shell");
    assert!(read_document::<Scenario>(&input.to_string()).is_err());
    input["formatVersion"] = json!(99);
    assert_eq!(
        read_document::<Scenario>(&input.to_string())
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedFormat
    );
}

#[test]
fn report_distinguishes_process_interruption_and_keeps_partial_data() {
    let mut input = json!({
        "formatVersion": 1, "runId": "99999999999999999999", "startedAt": "2026-11-01T12:00:00+08:00",
        "endedAt": null, "outcome": "interrupted", "effectiveConfig": profile_json(),
        "groupPlan": [], "environment": {"host": "server"}, "metrics": {"sentFrames": 12},
        "terminals": [], "failures": [], "droppedEvents": 4, "droppedFailureSamples": 0,
        "lastSavedAt": "2026-11-01T12:00:03+08:00", "historyGap": true
    });
    let report: RunReport = read_document(&input.to_string()).unwrap();
    assert_eq!(report.metrics.sent_frames, 12);
    assert!(report.history_gap);
    let saved = serde_json::to_value(report).unwrap();
    assert_eq!(saved["runId"], "99999999999999999999");
    assert_eq!(saved["outcome"], "interrupted");
    input["formatVersion"] = json!(2);
    assert_eq!(
        read_document::<RunReport>(&input.to_string())
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedFormat
    );
}

#[test]
fn duration_validation_prevents_overflow_and_ambiguous_values() {
    assert_eq!(
        "250ms".parse::<DurationValue>().unwrap().as_duration(),
        Duration::from_millis(250)
    );
    for value in [
        "-1s",
        "+1s",
        "1.5s",
        "1",
        "1day",
        "18446744073709551615h",
        "s",
    ] {
        assert!(value.parse::<DurationValue>().is_err(), "accepted {value}");
    }
}
