#[path = "../../jt808-client/tests/common/mod.rs"]
#[allow(dead_code)]
mod common;
use common::{Peer, ack, body};
use jt808_client::*;
use jt808_protocol::*;
use jt808_scenario::*;
use serde_json::{Value, json};
use std::time::Duration;
use tokio::{net::TcpListener, time::Instant};

fn config(listener: &TcpListener) -> TerminalConfig {
    let mut config = TerminalConfig::new(
        ProtocolVersion::V2013,
        PhoneNumber::new("000000000001").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.limits.response_timeout = Duration::from_millis(80);
    config.limits.reconnect_attempts = 0;
    config
}
fn start(steps: Value, config: TerminalConfig, options: ExecutionOptions) -> ScenarioExecution {
    let source: Scenario =
        serde_json::from_value(json!({"formatVersion":1,"name":"control","steps":steps})).unwrap();
    let prepared = prepare_scenario(
        &source,
        config.version,
        terminal_variables(&config, &GenerationConfig::default()).unwrap(),
    )
    .unwrap();
    ScenarioExecution::start(prepared, config, options).unwrap()
}
async fn until(
    control: &ScenarioControl,
    predicate: impl Fn(&ScenarioSnapshot) -> bool,
) -> ScenarioSnapshot {
    tokio::time::timeout(Duration::from_secs(2), async {
        let mut receiver = control.snapshots();
        loop {
            let snapshot = receiver.borrow_and_update().clone();
            if predicate(&snapshot) {
                return snapshot;
            }
            assert!(
                !snapshot.finished,
                "finished before predicate: {snapshot:?}"
            );
            receiver.changed().await.unwrap();
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn step_mode_keeps_original_wait_and_variables_when_observers_detach() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener);
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let request = peer.next().await;
        assert_eq!(body(&request), MessageBody::Heartbeat);
        peer.reply(&request, ack(&request, 0)).await;
        assert!(
            peer.next_or_closed().await.is_none(),
            "repeated message after observing"
        );
    });
    let execution = start(
        json!([
            {"id":"connect","type":"connect"},
            {"id":"beat","type":"send","message":{"type":"heartbeat"}},
            {"id":"value","type":"extract","request":"beat","path":"/body/data/result","variable":"result"},
            {"id":"delay","type":"delay","duration":"1ms"},
            {"id":"disconnect","type":"disconnect"}
        ]),
        config,
        ExecutionOptions {
            mode: ExecutionMode::Step,
            duration: Duration::from_secs(3),
            ..Default::default()
        },
    );
    let control = execution.control();
    until(&control, |state| {
        state.waiting_step.as_deref() == Some("steps[0]")
    })
    .await;
    control.advance("steps[0]").unwrap();
    until(&control, |state| {
        state.waiting_step.as_deref() == Some("steps[1]")
    })
    .await;
    assert!(control.advance("steps[0]").is_err());
    control.advance("steps[1]").unwrap();
    until(&control, |state| {
        state.waiting_step.as_deref() == Some("steps[2]") && state.successful_requests == 1
    })
    .await;
    let observer = control.snapshots();
    drop(observer);
    drop(execution);
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert_eq!(control.snapshot().waiting_step.as_deref(), Some("steps[2]"));
    control.advance("steps[2]").unwrap();
    let snapshot = until(&control, |state| {
        state.waiting_step.as_deref() == Some("steps[3]")
    })
    .await;
    assert_eq!(snapshot.variables["result"], 0);
    assert_eq!(snapshot.variables["terminal.phoneNumber"], "000000000001");
    control.advance("steps[3]").unwrap();
    until(&control, |state| {
        state.waiting_step.as_deref() == Some("steps[4]")
    })
    .await;
    control.advance("steps[4]").unwrap();
    let report = control.finished().await.unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Passed);
    assert_eq!(report.snapshot.successful_requests, 1);
    server.await.unwrap();
}

#[tokio::test]
async fn cancelling_a_delay_outputs_partial_results_and_sends_nothing_after_stop() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener);
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        assert!(peer.next_or_closed().await.is_none());
    });
    let execution = start(
        json!([
            {"id":"connect","type":"connect"},
            {"id":"delay","type":"delay","duration":"30s"},
            {"id":"mustNotSend","type":"send","message":{"type":"heartbeat"}}
        ]),
        config,
        ExecutionOptions {
            duration: Duration::from_secs(60),
            shutdown_grace: Duration::from_millis(50),
            ..Default::default()
        },
    );
    let control = execution.control();
    until(&control, |state| {
        state.active_steps.iter().any(|path| path == "steps[1]")
    })
    .await;
    let started = Instant::now();
    control.cancel();
    control.cancel();
    let report = execution.wait().await.unwrap();
    assert!(started.elapsed() < Duration::from_millis(250));
    assert_eq!(report.terminal.outcome, RunOutcome::Cancelled);
    assert_eq!(report.terminal.steps.len(), 2);
    assert_eq!(report.terminal.steps[1].outcome, StepOutcome::Cancelled);
    assert_eq!(
        report.snapshot.terminal.as_ref().unwrap().state,
        TerminalState::Stopped
    );
    server.await.unwrap();
}

#[tokio::test]
async fn deadline_bounds_pending_requests_and_report_retention() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(&listener);
    config.limits.response_timeout = Duration::from_secs(30);
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let mut count = 0;
        while peer.next_or_closed().await.is_some() {
            count += 1;
        }
        count
    });
    let execution = start(
        json!([
            {"id":"connect","type":"connect"},
            {"id":"loop","type":"loop","count":10,"steps":[{"id":"beat","type":"send","message":{"type":"heartbeat"}}]},
            {"id":"keepAlive","type":"periodic","interval":"1s","steps":[]}
        ]),
        config,
        ExecutionOptions {
            duration: Duration::from_millis(70),
            shutdown_grace: Duration::from_millis(40),
            step_retention: 3,
            ..Default::default()
        },
    );
    let started = Instant::now();
    let report = execution.wait().await.unwrap();
    assert!(started.elapsed() < Duration::from_millis(300));
    assert_eq!(server.await.unwrap(), 10);
    assert_eq!(report.snapshot.cancelled_requests, 10);
    assert_eq!(report.snapshot.steps.len(), 3);
    assert_eq!(report.snapshot.requests.len(), 3);
    assert_eq!(report.snapshot.dropped_steps, 10);
    assert_eq!(report.snapshot.dropped_requests, 7);
    assert_eq!(
        report.snapshot.terminal.as_ref().unwrap().pending_requests,
        0
    );
}

#[tokio::test]
async fn process_interruption_keeps_partial_report_distinct_from_user_cancellation() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener);
    let execution = start(
        json!([
            {"id":"delay","type":"delay","duration":"30s"}
        ]),
        config,
        ExecutionOptions::default(),
    );
    let control = execution.control();
    until(&control, |state| !state.active_steps.is_empty()).await;
    control.interrupt();
    let report = execution.wait().await.unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Interrupted);
    let mut checkpoint = (*report).clone();
    checkpoint.last_saved_at = Some(report.started_at.clone());
    checkpoint.history_gap = true;
    let json = serde_json::to_string(&checkpoint).unwrap();
    let restored: ScenarioReport = read_document(&json).unwrap();
    assert_eq!(restored.snapshot.outcome, Some(RunOutcome::Interrupted));
    assert!(restored.history_gap && restored.last_saved_at.is_some());
}

#[tokio::test]
async fn reconnect_resumes_only_declared_periods_and_never_replays_root_business_steps() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(&listener);
    config.limits.reconnect_attempts = 1;
    config.limits.initial_backoff = Duration::from_millis(10);
    config.limits.max_backoff = Duration::from_millis(10);
    let mut scene = builtin_scenario(
        "register-location",
        &config,
        &BuiltinScenarioOptions {
            heartbeat_interval: "25ms".parse().unwrap(),
            location_interval: "20ms".parse().unwrap(),
            response_timeout: "80ms".parse().unwrap(),
            ..Default::default()
        },
    )
    .unwrap();
    let index = scene
        .steps
        .iter()
        .position(|step| step.id == "heartbeats")
        .unwrap();
    if let StepAction::Periodic {
        resume_after_reconnect,
        ..
    } = &mut scene.steps[index].action
    {
        *resume_after_reconnect = false;
    }
    scene.steps.insert(
        index,
        Step {
            id: "once".into(),
            alias: String::new(),
            action: StepAction::Send {
                message: json!(MessageBody::TerminalAck(CommonAck {
                    reply_serial_number: 1,
                    reply_message_id: 0x1234,
                    result: 0
                })),
                bindings: Default::default(),
            },
        },
    );
    let prepared = prepare_scenario(
        &scene,
        config.version,
        terminal_variables(&config, &GenerationConfig::default()).unwrap(),
    )
    .unwrap();
    let server = tokio::spawn(async move {
        let mut first = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let request = first.next().await;
        first
            .reply(
                &request,
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: request.header.header.serial_number,
                    result: 0,
                    authentication_code: Some("original".into()),
                }),
            )
            .await;
        let request = first.next().await;
        first.reply(&request, ack(&request, 0)).await;
        let mut once = 0;
        loop {
            let request = first.next().await;
            if request.header.header.message_id == 1 {
                once += 1;
                continue;
            }
            // Drop the first periodic heartbeat without answering, retaining its failure.
            if body(&request) == MessageBody::Heartbeat {
                break;
            }
            first.reply(&request, ack(&request, 0)).await;
        }
        drop(first);
        let mut second = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let request = second.next().await;
        let MessageBody::Authentication(auth) = body(&request) else {
            panic!("reconnection replayed registration")
        };
        assert_eq!(auth.authentication_code, "original");
        second.reply(&request, ack(&request, 0)).await;
        let mut positions = 0;
        while let Some(request) = second.next_or_closed().await {
            assert_eq!(
                request.header.header.message_id, 0x0200,
                "historical or nonresumable step replayed"
            );
            positions += 1;
            second.reply(&request, ack(&request, 0)).await;
        }
        (once, positions)
    });
    let report = ScenarioExecution::start(
        prepared,
        config,
        ExecutionOptions {
            duration: Duration::from_millis(240),
            shutdown_grace: Duration::from_millis(100),
            ..Default::default()
        },
    )
    .unwrap()
    .wait()
    .await
    .unwrap();
    let (once, positions) = server.await.unwrap();
    assert_eq!(once, 1);
    assert!(positions >= 3);
    assert_eq!(
        report.snapshot.variables["scenario.authenticationCode"],
        "original"
    );
    assert!(report.snapshot.failed_requests >= 1);
    assert_eq!(report.terminal.outcome, RunOutcome::Failed);
}

#[tokio::test]
async fn a_failed_terminal_does_not_cancel_an_independent_terminal() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let one = config(&listener);
    let mut two = one.clone();
    two.phone_number = PhoneNumber::new("2").unwrap();
    two.id = "2".into();
    let server = tokio::spawn(async move {
        let mut workers = Vec::new();
        for _ in 0..2 {
            let stream = listener.accept().await.unwrap().0;
            workers.push(tokio::spawn(async move {
                let mut peer = Peer::new(stream, ProtocolVersion::V2013);
                let mut count = 0;
                let mut phone = String::new();
                while let Some(request) = peer.next_or_closed().await {
                    phone = request.header.header.phone_number.logical().into();
                    count += 1;
                    peer.reply(&request, ack(&request, if phone == "1" { 1 } else { 0 }))
                        .await;
                }
                (phone, count)
            }));
        }
        let mut counts = std::collections::BTreeMap::new();
        for worker in workers {
            let (phone, count) = worker.await.unwrap();
            counts.insert(phone, count);
        }
        counts
    });
    let steps = json!([
        {"id":"connect","type":"connect"},
        {"id":"period","type":"periodic","interval":"20ms","onFailure":"stopTerminal","steps":[
            {"id":"beat","type":"send","message":{"type":"heartbeat"}},
            {"id":"response","type":"wait","request":"beat","timeout":"80ms"}
        ]}
    ]);
    let options = ExecutionOptions {
        duration: Duration::from_millis(120),
        ..Default::default()
    };
    let first = start(steps.clone(), one, options.clone());
    let second = start(steps, two, options);
    let (first, second) = tokio::join!(first.wait(), second.wait());
    assert_eq!(first.unwrap().terminal.outcome, RunOutcome::Failed);
    assert_eq!(second.unwrap().terminal.outcome, RunOutcome::Passed);
    let counts = server.await.unwrap();
    assert_eq!(counts["1"], 1);
    assert!(counts["2"] >= 4);
}
