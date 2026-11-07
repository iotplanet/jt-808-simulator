use jt808_protocol::{ErrorCategory, read_document};
use jt808_scenario::{
    DurationValue, PositionGeneration, Profile, RunReport, Scenario, Step, StepAction,
};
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
fn optional_step_aliases_round_trip_for_every_action_without_changing_execution_fields() {
    let config = PositionGeneration::single(jt808_client::TerminalData::default().position);
    let actions = json!([
        {"id":"connect","type":"connect"},
        {"id":"generate","type":"generateLocation","variable":"position","config":config},
        {"id":"send","type":"send","message":{"type":"heartbeat"}},
        {"id":"raw","type":"rawSend","hex":"7E00"},
        {"id":"wait","type":"wait","request":"send","timeout":"1s"},
        {"id":"online","type":"waitState","state":"online","timeout":"1s"},
        {"id":"extract","type":"extract","request":"send","path":"/body/data/result","variable":"result"},
        {"id":"assert","type":"assert","request":"send","path":"/body/data/result","equals":0},
        {"id":"pause","type":"delay","duration":"5s"},
        {"id":"loop","type":"loop","count":2,"steps":[{"id":"inner","alias":"子步骤等待","type":"delay","duration":"1ms"}]},
        {"id":"periodic","type":"periodic","interval":"1s","steps":[]},
        {"id":"disconnect","type":"disconnect"}
    ]);
    for action in actions.as_array().unwrap() {
        let plain: Step = serde_json::from_value(action.clone()).unwrap();
        assert!(plain.alias.is_empty());
        assert!(serde_json::to_value(&plain).unwrap().get("alias").is_none());
        let mut labeled = action.clone();
        labeled["alias"] = json!("注册前等待 5 秒 🚦");
        let step: Step = serde_json::from_value(labeled.clone()).unwrap();
        assert_eq!(step.id, plain.id);
        assert_eq!(step.action, plain.action);
        assert_eq!(step.alias, "注册前等待 5 秒 🚦");
        let saved = serde_json::to_value(&step).unwrap();
        assert_eq!(saved["alias"], labeled["alias"]);
        assert_eq!(serde_json::from_value::<Step>(saved).unwrap(), step);
        for invalid in [json!(42), json!(false), json!({}), json!(null)] {
            labeled["alias"] = invalid;
            assert!(serde_json::from_value::<Step>(labeled.clone()).is_err());
        }
        labeled["alias"] = json!("");
        assert_eq!(serde_json::from_value::<Step>(labeled).unwrap(), plain);
    }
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
