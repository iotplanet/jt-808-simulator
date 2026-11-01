use jt808_protocol::*;
use jt808_scenario::*;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    task::JoinSet,
};

async fn peer(mut stream: TcpStream, reject: bool) -> (String, BTreeMap<u16, u64>) {
    let mut decoder = FrameDecoder::new(DecodeOptions::default()).unwrap();
    let mut phone = String::new();
    let mut counts = BTreeMap::new();
    let mut buffer = [0; 8192];
    loop {
        let size = stream.read(&mut buffer).await.unwrap();
        if size == 0 {
            return (phone, counts);
        }
        for frame in decoder.push(&buffer[..size]) {
            let frame = frame.unwrap();
            let header = &frame.header.header;
            phone = header.phone_number.logical().into();
            let version = header.version.unwrap_or(ProtocolVersion::V2013);
            *counts.entry(header.message_id).or_default() += 1;
            let body = if header.message_id == 0x0100 {
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: header.serial_number,
                    result: if reject { 1 } else { 0 },
                    authentication_code: (!reject).then(|| phone.clone()),
                })
            } else {
                if header.message_id == 0x0102 {
                    let MessageBody::Authentication(auth) =
                        decode_body(header.message_id, Some(version), frame.body.as_bytes())
                            .unwrap()
                            .body
                    else {
                        panic!()
                    };
                    assert_eq!(auth.authentication_code, phone);
                }
                MessageBody::PlatformAck(CommonAck {
                    reply_serial_number: header.serial_number,
                    reply_message_id: header.message_id,
                    result: 0,
                })
            };
            let reply =
                FrameHeader::new(version, body.message_id(), header.phone_number.clone(), 44);
            for wire in encode_message(&reply, &body, 1023).unwrap() {
                stream.write_all(&wire).await.unwrap();
            }
        }
    }
}
fn prepared(port: u16, groups: &[&str], ramp: &str) -> PreparedRun {
    let profile = Profile {
        format_version: FormatVersion,
        server: ServerAddress {
            transport: Transport::Tcp,
            host: "127.0.0.1".into(),
            port,
        },
        scenario: "builtin:register-location".into(),
        duration: "700ms".parse().unwrap(),
        ramp_up: ramp.parse().unwrap(),
        groups: groups.iter().map(|s| parse_group(s).unwrap()).collect(),
        limits: RuntimeLimits {
            reconnect_attempts: 0,
            shutdown_grace: "200ms".parse().unwrap(),
            ..Default::default()
        },
        generation: GenerationConfig::default(),
    };
    let cwd = std::env::current_dir().unwrap();
    let effective = resolve_profile(
        &serde_json::to_string(&profile).unwrap(),
        &cwd.join("profile.json"),
        &cwd,
        ProfileOverrides::default(),
    )
    .unwrap();
    prepare_run(
        effective,
        PlanLimits::default(),
        &BuiltinScenarioOptions {
            heartbeat_interval: "50ms".parse().unwrap(),
            location_interval: "40ms".parse().unwrap(),
            ..Default::default()
        },
    )
    .unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_hundred_mixed_terminals_are_independent_and_all_immediately_eligible() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let prepared = prepared(
        listener.local_addr().unwrap().port(),
        &[
            "name=old,version=2011,range=13800000001-13800000999,count=30",
            "name=middle,version=2013,range=13900000001-13900000999,count=30,scenario=builtin:batch-location-normal",
            "name=new,version=2019,range=15800000001-15800000999,count=40,scenario=builtin:batch-location-blind",
        ],
        "0s",
    );
    let server = tokio::spawn(async move {
        let mut peers = JoinSet::new();
        for _ in 0..100 {
            peers.spawn(peer(listener.accept().await.unwrap().0, false));
        }
        let mut terminals = BTreeMap::new();
        while let Some(result) = peers.join_next().await {
            let (phone, counts) = result.unwrap();
            assert!(terminals.insert(phone, counts).is_none());
        }
        terminals
    });
    let execution = BatchExecution::start(prepared).unwrap();
    let report = tokio::time::timeout(Duration::from_secs(5), execution.wait())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(report.outcome, RunOutcome::Passed, "{:?}", report.failures);
    assert_eq!(report.terminal_counts.started, 100);
    assert_eq!(report.terminal_counts.passed, 100);
    assert_eq!(report.terminal_counts.online, 100);
    assert_eq!(report.terminal_counts.registered, 100);
    assert_eq!(report.metrics, report.statistics.overall.total.traffic);
    assert_eq!(report.statistics.by_group.len(), 3);
    assert_eq!(report.statistics.by_version.len(), 3);
    let mut totals = TrafficCounts::default();
    for group in report.statistics.by_group.values() {
        totals.merge(&group.total.traffic);
    }
    assert_eq!(report.metrics, totals);
    assert!(
        report
            .statistics
            .overall
            .total
            .response_latency
            .sample_count
            >= 400
    );
    assert!(
        report
            .launches
            .iter()
            .all(|t| t.planned_at_micros == 0 && t.actual_at_micros.is_some())
    );
    let actual = server.await.unwrap();
    assert_eq!(actual.len(), 100);
    for (phone, counts) in actual {
        assert_eq!(counts[&0x0100], 1);
        assert_eq!(counts[&0x0102], 1);
        assert!(counts[&2] >= 2);
        assert!(
            counts[&if phone.starts_with("138") {
                0x0200
            } else {
                0x0704
            }] >= 2
        );
    }
}

#[tokio::test]
async fn ramp_and_a_rejected_terminal_do_not_cancel_other_groups() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let prepared = prepared(
        listener.local_addr().unwrap().port(),
        &["version=2013,range=1-3,count=3"],
        "120ms",
    );
    let server = tokio::spawn(async move {
        let mut peers = JoinSet::new();
        for index in 0..3 {
            peers.spawn(peer(listener.accept().await.unwrap().0, index == 0));
        }
        while let Some(result) = peers.join_next().await {
            result.unwrap();
        }
    });
    let report = BatchExecution::start(prepared)
        .unwrap()
        .wait()
        .await
        .unwrap();
    assert_eq!(report.outcome, RunOutcome::Failed);
    assert_eq!(report.terminal_counts.failed, 1);
    assert_eq!(report.terminal_counts.passed, 2);
    let planned: Vec<_> = report
        .launches
        .iter()
        .map(|t| t.planned_at_micros)
        .collect();
    assert_eq!(planned, vec![0, 60_000, 120_000]);
    for launch in &report.launches {
        assert!(launch.actual_at_micros.unwrap() >= launch.planned_at_micros);
    }
    server.await.unwrap();
}

#[tokio::test]
async fn cancelling_ramp_stops_new_load_and_dropping_observers_does_not_stop_running_work() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let prepared = prepared(
        listener.local_addr().unwrap().port(),
        &["version=2013,range=1-10,count=10"],
        "500ms",
    );
    let seen = Arc::new(Mutex::new(BTreeSet::new()));
    let observed = seen.clone();
    let server = tokio::spawn(async move {
        let mut peers = JoinSet::new();
        loop {
            tokio::select! {
                accepted = listener.accept()=>{ let (stream,_) = accepted.unwrap();peers.spawn(peer(stream,false)); },
                result = peers.join_next(), if !peers.is_empty()=> { observed.lock().unwrap().insert(result.unwrap().unwrap().0); },
            }
        }
    });
    let execution = BatchExecution::start(prepared).unwrap();
    let control = execution.control();
    let observer = control.snapshots();
    drop(execution);
    drop(observer);
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(control.snapshot().terminal_counts.started > 0);
    control.cancel();
    let report = control.finished().await.unwrap();
    assert_eq!(report.outcome, RunOutcome::Cancelled);
    assert!(report.terminal_counts.not_started > 0);
    assert_eq!(report.terminal_counts.completed, 10);
    let started = report.terminal_counts.started;
    tokio::time::sleep(Duration::from_millis(70)).await;
    assert_eq!(control.snapshot().terminal_counts.started, started);
    server.abort();
}

#[tokio::test]
async fn run_wide_detail_and_failure_budgets_do_not_limit_aggregate_counts() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut prepared = prepared(
        listener.local_addr().unwrap().port(),
        &["version=2013,range=1-4,count=4"],
        "0s",
    );
    prepared.effective.profile.limits.event_retention = 5;
    prepared.effective.profile.limits.failure_retention = 2;
    let server = tokio::spawn(async move {
        let mut peers = JoinSet::new();
        for _ in 0..4 {
            peers.spawn(peer(listener.accept().await.unwrap().0, true));
        }
        while let Some(result) = peers.join_next().await {
            result.unwrap();
        }
    });
    let report = BatchExecution::start(prepared)
        .unwrap()
        .wait()
        .await
        .unwrap();
    assert_eq!(report.terminal_counts.failed, 4);
    assert_eq!(report.metrics.business_failures, 4);
    assert_eq!(
        report
            .statistics
            .overall
            .total
            .response_latency
            .sample_count,
        4
    );
    let retained = report
        .terminals
        .iter()
        .map(|t| t.steps.len())
        .sum::<usize>()
        + report.request_samples.len();
    assert_eq!(retained, 5);
    assert_eq!(report.observation.retained_events, 5);
    assert!(report.dropped_events > 0);
    assert_eq!(report.failures.len(), 2);
    assert_eq!(
        report.failures.len() as u64 + report.dropped_failure_samples,
        report.observation.failure_observations
    );
    assert_eq!(report.scenarios.len(), 1);
    assert_eq!(report.resolved_generation.len(), 4);
    server.await.unwrap();
}
