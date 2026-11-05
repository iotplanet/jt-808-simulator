use jt808_client::{TerminalConfig, TransportConfig, TransportProtocol};
use jt808_protocol::{PhoneNumber, ProtocolVersion};
use jt808_scenario::*;
use serde_json::json;
use std::{collections::BTreeMap, time::Duration};

fn source() -> Scenario {
    serde_json::from_value(json!({"formatVersion":1,"name":"one-shot","steps":[{"id":"once","type":"delay","duration":"1ms"}]})).unwrap()
}
fn terminal() -> TerminalConfig {
    TerminalConfig::new(
        ProtocolVersion::V2019,
        PhoneNumber::new("00000000000000000001").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, "127.0.0.1:1".parse().unwrap()),
    )
}

#[tokio::test(start_paused = true)]
async fn continuous_scenario_holds_for_days_without_replaying_completed_root_steps() {
    let config = terminal();
    let scene = prepare_scenario(
        &source(),
        config.version,
        terminal_variables(&config, &GenerationConfig::default()).unwrap(),
    )
    .unwrap();
    let execution = ScenarioExecution::start(
        scene,
        config,
        ExecutionOptions {
            duration: Duration::from_millis(5),
            deadline_policy: DeadlinePolicy::Continuous,
            ..Default::default()
        },
    )
    .unwrap();
    let control = execution.control();
    tokio::task::yield_now().await;
    tokio::time::advance(Duration::from_millis(10)).await;
    tokio::task::yield_now().await;
    assert_eq!(control.snapshot().completed_steps, 1);
    for _ in 0..5 {
        tokio::time::advance(Duration::from_secs(24 * 60 * 60)).await;
        tokio::task::yield_now().await;
        assert!(!control.snapshot().finished);
        assert_eq!(control.snapshot().completed_steps, 1);
    }
    control.cancel();
    assert_eq!(
        execution.wait().await.unwrap().terminal.outcome,
        RunOutcome::Cancelled
    );
}

fn prepared() -> PreparedRun {
    let profile: Profile = serde_json::from_value(json!({"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":1},"scenario":"once.json","duration":"5ms","groups":[{"version":"2019","range":{"start":"00000000000000000001","end":"00000000000000000001"},"count":1}]})).unwrap();
    prepare_run_with_resources(
        EffectiveProfile {
            profile,
            origins: BTreeMap::new(),
            scenarios: Vec::new(),
        },
        PlanLimits::default(),
        &BuiltinScenarioOptions::default(),
        &BTreeMap::from([("once.json".into(), source())]),
    )
    .unwrap()
}

#[tokio::test(start_paused = true)]
async fn continuous_batch_propagates_optional_deadline_and_keeps_one_terminal_execution() {
    let execution = BatchExecution::start_configured(
        prepared(),
        BatchOptions {
            deadline_policy: DeadlinePolicy::Continuous,
            ..Default::default()
        },
    )
    .unwrap();
    let control = execution.control();
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
    tokio::time::advance(Duration::from_secs(72 * 60 * 60)).await;
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
    assert!(!control.snapshot().finished);
    assert_eq!(control.snapshot().terminal_counts.started, 1);
    control.cancel();
    let report = execution.wait().await.unwrap();
    assert_eq!(report.outcome, RunOutcome::Cancelled);
    assert_eq!(report.terminal_counts.started, 1);
}

#[tokio::test(start_paused = true)]
async fn finite_scenario_still_finishes_without_waiting_for_manual_stop() {
    let config = terminal();
    let scene = prepare_scenario(
        &source(),
        config.version,
        terminal_variables(&config, &GenerationConfig::default()).unwrap(),
    )
    .unwrap();
    let execution = ScenarioExecution::start(scene, config, ExecutionOptions::default()).unwrap();
    let report = execution.wait().await.unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Passed);
    assert_eq!(report.snapshot.completed_steps, 1);
}

#[tokio::test(start_paused = true)]
async fn a_recovery_deadline_before_remaining_ramp_stops_pending_launches_on_time() {
    let mut input = prepared();
    input.plan.total_terminals = 2;
    input.groups[0].allocation.count = 2;
    input.groups[0].allocation.allocated.end = PhoneNumber::new("00000000000000000002").unwrap();
    input.effective.profile.ramp_up = "1h".parse().unwrap();
    input.effective.profile.duration = "100ms".parse().unwrap();
    let execution = BatchExecution::start(input).unwrap();
    let control = execution.control();
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
    tokio::time::advance(Duration::from_millis(150)).await;
    for _ in 0..10 {
        tokio::task::yield_now().await;
    }
    assert!(control.snapshot().finished);
    let report = execution.wait().await.unwrap();
    assert_eq!(report.terminal_counts.not_started, 1);
    assert_eq!(report.outcome, RunOutcome::Failed);
}
