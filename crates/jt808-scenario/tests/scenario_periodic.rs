#[path = "../../jt808-client/tests/common/mod.rs"]
#[allow(dead_code)]
mod common;

use common::{Peer, ack, body};
use jt808_client::*;
use jt808_protocol::*;
use jt808_scenario::*;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{net::TcpListener, time::Instant};

fn config(listener: &TcpListener) -> TerminalConfig {
    let mut config = TerminalConfig::new(
        ProtocolVersion::V2013,
        PhoneNumber::new("1").unwrap(),
        TransportConfig::new(TransportProtocol::Tcp, listener.local_addr().unwrap()),
    );
    config.limits.response_timeout = Duration::from_millis(160);
    config.limits.max_inflight_requests = 2;
    config.limits.reconnect_attempts = 0;
    config
}
fn start(steps: Value, config: TerminalConfig, duration_ms: u64) -> ScenarioExecution {
    let source: Scenario =
        serde_json::from_value(json!({"formatVersion":1,"name":"periodic","steps":steps})).unwrap();
    let prepared = prepare_scenario(&source, config.version, BTreeMap::new()).unwrap();
    ScenarioExecution::start(
        prepared,
        config,
        ExecutionOptions {
            duration: Duration::from_millis(duration_ms),
            shutdown_grace: Duration::from_millis(220),
            ..Default::default()
        },
    )
    .unwrap()
}

#[derive(Debug, Default)]
struct RecordedTiming(Mutex<Vec<TimingEvent>>);

impl TimingObserver for RecordedTiming {
    fn record(&self, event: TimingEvent) {
        self.0.lock().unwrap().push(event);
    }
}

#[tokio::test]
async fn timing_observes_matches_timeouts_and_skips_with_no_retained_steps() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(&listener);
    config.limits.max_inflight_requests = 1;
    config.limits.response_timeout = Duration::from_millis(80);
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let first = peer.next().await;
        tokio::time::sleep(Duration::from_millis(24)).await;
        peer.reply(&first, ack(&first, 0)).await;
        while peer.next_or_closed().await.is_some() {}
    });
    let source: Scenario = serde_json::from_value(json!({
        "formatVersion": 1,
        "name": "periodic timing",
        "steps": [
            {"id":"connect","type":"connect"},
            {"id":"beats","type":"periodic","interval":"5ms","steps":[
                {"id":"beat","type":"send","message":{"type":"heartbeat"}}
            ]}
        ]
    }))
    .unwrap();
    let prepared = prepare_scenario(&source, config.version, BTreeMap::new()).unwrap();
    let mut options = ExecutionOptions {
        duration: Duration::from_millis(300),
        observation_budget: Some(Arc::new(ObservationBudget::new(0))),
        ..Default::default()
    };
    assert!(options.timing_observer.is_none());
    let timing = Arc::new(RecordedTiming::default());
    options.timing_observer = Some(timing.clone());
    let report = ScenarioExecution::start(prepared, config, options)
        .unwrap()
        .wait()
        .await
        .unwrap();
    server.await.unwrap();
    assert!(report.snapshot.steps.is_empty());
    let events = timing.0.lock().unwrap();
    let mut scheduled = 0;
    let mut written = 0;
    let mut matched = 0;
    let mut timeouts = 0;
    let mut skipped = 0;
    for &event in events.iter() {
        match event {
            TimingEvent::Scheduled {
                message_id: 0x0002, ..
            } => scheduled += 1,
            TimingEvent::Written {
                message_id: 0x0002,
                send_to_written,
                socket_write,
            } => {
                assert!(send_to_written >= socket_write);
                written += 1;
            }
            TimingEvent::Matched {
                message_id: 0x0002,
                written_to_match,
            } => {
                assert!(written_to_match >= Duration::from_millis(20));
                matched += 1;
            }
            TimingEvent::ResponseTimeout { message_id: 0x0002 } => timeouts += 1,
            TimingEvent::PeriodicTickSkipped(count) => skipped += count,
            unexpected => panic!("unexpected timing event: {unexpected:?}"),
        }
    }
    assert!(scheduled >= written && written > 1);
    assert_eq!(matched, 1);
    assert!(timeouts > 0);
    assert_eq!(skipped, report.snapshot.skipped_ticks);
    assert!(skipped > 0);
}

#[tokio::test]
async fn independent_periods_skip_elapsed_ticks_without_catchup_bursts() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener);
    let position = MessageBody::Position(config.initial_data.position.clone());
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let (delayed, mut replies) = tokio::sync::mpsc::channel(4);
        let mut positions = Vec::new();
        let mut beats = 0;
        loop {
            tokio::select! {
                frame = peer.next_or_closed() => {
                    let Some(frame) = frame else { break; };
                    match body(&frame) {
                        MessageBody::Heartbeat => { beats += 1; peer.reply(&frame, ack(&frame, 0)).await; },
                        MessageBody::Position(_) => {
                            positions.push(Instant::now());
                            let delayed = delayed.clone();
                            tokio::spawn(async move { tokio::time::sleep(Duration::from_millis(75)).await; let _ = delayed.send(frame).await; });
                        },
                        message => panic!("unexpected {message:?}"),
                    }
                },
                frame = replies.recv() => { let frame = frame.unwrap(); peer.reply(&frame, ack(&frame, 0)).await; },
            }
        }
        (positions, beats)
    });
    let execution = start(
        json!([
            {"id":"connect","type":"connect"},
            {"id":"positions","type":"periodic","interval":"10ms","steps":[
                {"id":"position","type":"send","message":position},
                {"id":"positionAck","type":"wait","request":"position","timeout":"150ms"}
            ]},
            {"id":"heartbeats","type":"periodic","interval":"20ms","steps":[
                {"id":"beat","type":"send","message":{"type":"heartbeat"}},
                {"id":"beatAck","type":"wait","request":"beat","timeout":"150ms"}
            ]}
        ]),
        config,
        320,
    );
    let report = execution.wait().await.unwrap();
    let (positions, beats) = server.await.unwrap();
    assert!(
        positions.len() >= 3 && positions.len() <= 5,
        "{positions:?}"
    );
    assert!(beats >= 10, "heartbeat blocked by position: {beats}");
    assert!(
        positions
            .windows(2)
            .all(|times| times[1].duration_since(times[0]) >= Duration::from_millis(65))
    );
    assert!(report.snapshot.skipped_ticks >= 15);
    assert_eq!(report.terminal.outcome, RunOutcome::Passed);
    assert!(
        report
            .terminal
            .steps
            .iter()
            .filter(|step| step.step_id == "position")
            .all(|step| step.planned_at_micros.is_some()
                && step.actual_at_micros >= step.planned_at_micros
                && step.sent_at_micros >= step.actual_at_micros)
    );
    assert!(
        report
            .snapshot
            .requests
            .iter()
            .filter(|request| request.outcome == StepOutcome::Passed)
            .all(|request| request.elapsed_micros.is_some())
    );
}

#[tokio::test]
async fn full_inflight_capacity_skips_ticks_and_stays_bounded() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut config = config(&listener);
    config.limits.max_inflight_requests = 1;
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let mut count = 0;
        while peer.next_or_closed().await.is_some() {
            count += 1;
        }
        count
    });
    let run = start(
        json!([
            {"id":"connect","type":"connect"},
            {"id":"beats","type":"periodic","interval":"5ms","steps":[
                {"id":"beat","type":"send","message":{"type":"heartbeat"}}
            ]}
        ]),
        config,
        220,
    );
    let report = run.wait().await.unwrap();
    assert_eq!(server.await.unwrap(), 2);
    assert!(report.snapshot.skipped_ticks >= 30);
    assert_eq!(
        report.snapshot.metrics.total.traffic.skipped,
        report.snapshot.skipped_ticks
    );
    assert_eq!(
        report.snapshot.metrics.by_message_id["0x0002"]
            .traffic
            .skipped,
        report.snapshot.skipped_ticks
    );
    assert_eq!(
        report.snapshot.metrics.total.response_latency.sample_count,
        0
    );
    assert!(report.snapshot.failed_requests >= 1);
    assert_eq!(
        report.snapshot.failed_requests + report.snapshot.cancelled_requests,
        2
    );
    assert_eq!(report.terminal.outcome, RunOutcome::Failed);
    assert!(report.snapshot.requests.iter().all(|request| matches!(
        request.error.as_ref().unwrap().category,
        ErrorCategory::Timeout | ErrorCategory::Cancelled
    )));
}

#[tokio::test]
async fn periodic_failure_strategy_controls_continuation_and_preserves_final_failure() {
    for (strategy, expect_repeated) in [("recordAndContinue", true), ("stopTerminal", false)] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let config = config(&listener);
        let server = tokio::spawn(async move {
            let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
            let mut count = 0;
            while let Some(frame) = peer.next_or_closed().await {
                count += 1;
                peer.reply(&frame, ack(&frame, 0)).await;
            }
            count
        });
        let report = start(json!([
            {"id":"connect","type":"connect"},
            {"id":"beats","type":"periodic","interval":"20ms","onFailure":strategy,"steps":[
                {"id":"beat","type":"send","message":{"type":"heartbeat"}},
                {"id":"wrong","type":"assert","request":"beat","path":"/body/data/result","equals":5}
            ]}
        ]), config, 100).wait().await.unwrap();
        let count = server.await.unwrap();
        assert_eq!(count > 1, expect_repeated);
        assert_eq!(report.terminal.outcome, RunOutcome::Failed);
        assert_eq!(report.snapshot.failed_steps, count);
        assert!(report.snapshot.active_scopes.is_empty());
    }
}

#[tokio::test]
async fn nested_periodic_block_can_explicitly_connect_and_disconnect() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let config = config(&listener);
    let server = tokio::spawn(async move {
        let mut peer = Peer::new(listener.accept().await.unwrap().0, ProtocolVersion::V2013);
        let frame = peer.next().await;
        assert_eq!(body(&frame), MessageBody::Heartbeat);
        peer.reply(&frame, ack(&frame, 0)).await;
        assert!(peer.next_or_closed().await.is_none());
    });
    let report = start(
        json!([
            {"id":"outer","type":"loop","count":1,"steps":[
                {"id":"cycle","type":"periodic","interval":"1s","steps":[
                    {"id":"connect","type":"connect"},
                    {"id":"beat","type":"send","message":{"type":"heartbeat"}},
                    {"id":"response","type":"wait","request":"beat","timeout":"100ms"},
                    {"id":"disconnect","type":"disconnect"}
                ]}
            ]}
        ]),
        config,
        80,
    )
    .wait()
    .await
    .unwrap();
    assert_eq!(report.terminal.outcome, RunOutcome::Passed);
    assert_eq!(report.snapshot.successful_requests, 1);
    server.await.unwrap();
}
