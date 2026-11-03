use jt808_host::*;
use jt808_protocol::*;
use jt808_scenario::*;
use serde_json::json;
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

static ORDINAL: AtomicU64 = AtomicU64::new(0);
fn directory() -> PathBuf {
    let p = std::env::temp_dir().join(format!(
        "jt808-registry-{}-{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap(),
        ORDINAL.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir_all(&p).unwrap();
    p
}
fn host(path: &Path, limits: HostLimits) -> HostRegistry {
    HostRegistry::open(
        path,
        ReferenceRuntime::new(Default::default(), None, "test-native").unwrap(),
        limits,
    )
    .unwrap()
}
fn request(id: &str, port: u16) -> StartRequest {
    serde_json::from_value(json!({"requestId":id,"kind":"batch","profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"duration":"900ms","scenario":"builtin:register-location","limits":{"reconnectAttempts":0,"responseTimeout":"200ms","shutdownGrace":"100ms"},"groups":[{"version":"2013","range":{"start":"0001","end":"9999"},"count":1}]}})).unwrap()
}
async fn peer(mut stream: TcpStream) {
    let mut decoder = FrameDecoder::new(DecodeOptions::default()).unwrap();
    let mut buffer = [0; 8192];
    loop {
        let count = stream.read(&mut buffer).await.unwrap();
        if count == 0 {
            return;
        }
        for frame in decoder.push(&buffer[..count]) {
            let frame = frame.unwrap();
            let h = &frame.header.header;
            let body = if h.message_id == 0x100 {
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: h.serial_number,
                    result: 0,
                    authentication_code: Some(h.phone_number.logical().into()),
                })
            } else {
                MessageBody::PlatformAck(CommonAck {
                    reply_serial_number: h.serial_number,
                    reply_message_id: h.message_id,
                    result: 0,
                })
            };
            for bytes in encode_message(
                &FrameHeader::new(
                    h.version.unwrap_or(ProtocolVersion::V2013),
                    body.message_id(),
                    h.phone_number.clone(),
                    900,
                ),
                &body,
                1023,
            )
            .unwrap()
            {
                stream.write_all(&bytes).await.unwrap();
            }
        }
    }
}
async fn wait_finished(host: &HostRegistry, id: &str) -> TaskSummary {
    tokio::time::timeout(Duration::from_secs(4), async {
        loop {
            let task = host.task(id).await.unwrap();
            if task.state != TaskState::Running {
                return task;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn accepted_input_is_durable_idempotent_and_independent_of_views() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let path = directory();
    let registry = host(&path, HostLimits::default());
    let view = registry.clone();
    let input = request("same", port);
    let first = registry.start(input.clone()).await.unwrap();
    let stream = listener.accept().await.unwrap().0;
    let files = std::fs::read_dir(path.join("tasks")).unwrap().count();
    assert_eq!(files, 1);
    let accepted: serde_json::Value = serde_json::from_slice(
        &std::fs::read(path.join("tasks").join(format!("{}.json", first.id))).unwrap(),
    )
    .unwrap();
    assert_eq!(accepted["input"]["requestId"], "same");
    assert_eq!(
        accepted["input"]["profile"]["groups"][0]["range"]["start"],
        "0001"
    );
    assert_eq!(view.start(input.clone()).await.unwrap().id, first.id);
    let mut changed = input.clone();
    changed.profile.server.port += 1;
    assert_eq!(
        view.start(changed).await.unwrap_err().category,
        ErrorCategory::Conflict
    );
    drop(view);
    let remote = tokio::spawn(async move {
        peer(stream).await;
    });
    let task = wait_finished(&registry, &first.id).await;
    assert_eq!(task.state, TaskState::Passed);
    let report: RunReport =
        serde_json::from_value(registry.report(&first.id).await.unwrap()).unwrap();
    assert!(report.metrics.successful_operations >= 4);
    assert_eq!(report.run_id, first.id);
    assert_eq!(
        registry.stop(&first.id).await.unwrap().state,
        TaskState::Passed
    );
    assert_eq!(
        registry.stop(&first.id).await.unwrap().state,
        TaskState::Passed
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(25), listener.accept())
            .await
            .is_err()
    );
    remote.await.unwrap();
    drop(registry);
    tokio::time::sleep(Duration::from_millis(280)).await;
    let restored = host(&path, HostLimits::default());
    assert_eq!(restored.start(input).await.unwrap().id, first.id);
    assert_eq!(
        restored.report(&first.id).await.unwrap()["outcome"],
        "passed"
    );
}

#[tokio::test]
async fn concurrent_reservations_canonicalize_phones_and_release_after_cleanup() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let registry = host(
        &directory(),
        HostLimits {
            terminals: 2,
            ..Default::default()
        },
    );
    let mut a = request("a", port);
    a.kind = TaskKind::Terminal;
    let mut b = a.clone();
    b.request_id = "b".into();
    b.profile.groups[0].version = ProtocolVersion::V2019;
    b.profile.groups[0].range.start = PhoneNumber::new("00000000000000000001").unwrap();
    b.profile.groups[0].range.end = b.profile.groups[0].range.start.clone();
    let (ra, rb) = tokio::join!(registry.start(a.clone()), registry.start(b.clone()));
    assert_eq!(usize::from(ra.is_ok()) + usize::from(rb.is_ok()), 1);
    let accepted = ra.or(rb).unwrap();
    let _socket = listener.accept().await.unwrap();
    let other_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut other = a.clone();
    other.request_id = "other-target".into();
    other.profile.server.port = other_listener.local_addr().unwrap().port();
    assert!(registry.start(other).await.is_ok());
    let _other_socket = other_listener.accept().await.unwrap();
    let mut over = a.clone();
    over.request_id = "over".into();
    over.profile.server.port = port + 2;
    assert_eq!(
        registry.start(over).await.unwrap_err().category,
        ErrorCategory::Capacity
    );
    registry.stop(&accepted.id).await.unwrap();
    registry.stop(&accepted.id).await.unwrap();
    assert_eq!(
        wait_finished(&registry, &accepted.id).await.state,
        TaskState::Cancelled
    );
    let mut available = a;
    available.request_id = "released".into();
    let next = registry.start(available).await.unwrap();
    assert_ne!(next.id, accepted.id);
    registry.shutdown().await.unwrap();
    assert!(
        registry
            .snapshot()
            .await
            .tasks
            .iter()
            .all(|t| t.state != TaskState::Running)
    );
}

#[tokio::test]
async fn mixed_tasks_reserve_each_group_target_atomically_and_release_all_targets() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let registry = host(&directory(), HostLimits::default());
    let mut input = request("mixed-reservations", port);
    input.kind = TaskKind::Terminal;
    input.profile.duration = "10s".parse().unwrap();
    let mut udp_group = input.profile.groups[0].clone();
    udp_group.range.start = PhoneNumber::new("2").unwrap();
    udp_group.range.end = PhoneNumber::new("9").unwrap();
    udp_group.server = Some(ServerOverrides {
        transport: Some(Transport::Udp),
        host: Some(" LOCALHOST. ".into()),
        ..Default::default()
    });
    input.profile.groups.push(udp_group);
    let mixed = registry.start(input).await.unwrap();
    assert!(mixed.target.contains("tcp://127.0.0.1:"));
    assert!(mixed.target.contains("udp://localhost:"));
    let _socket = listener.accept().await.unwrap();
    let mut collision = request("udp-collision", port);
    collision.kind = TaskKind::Terminal;
    collision.profile.server.transport = Transport::Udp;
    collision.profile.server.host = "localhost".into();
    collision.profile.groups[0].range.start = PhoneNumber::new("000000000002").unwrap();
    assert_eq!(
        registry
            .start(collision.clone())
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Conflict
    );
    let mut tcp_collision = request("tcp-collision", port);
    tcp_collision.kind = TaskKind::Terminal;
    assert_eq!(
        registry.start(tcp_collision).await.unwrap_err().category,
        ErrorCategory::Conflict
    );
    let mut different_transport = collision.clone();
    different_transport.request_id = "different-transport".into();
    different_transport.profile.server.transport = Transport::Tcp;
    let allowed = registry.start(different_transport).await.unwrap();
    registry.stop(&mixed.id).await.unwrap();
    wait_finished(&registry, &mixed.id).await;
    assert!(registry.start(collision).await.is_ok());
    registry.stop(&allowed.id).await.unwrap();
    registry.shutdown().await.unwrap();
}

#[tokio::test]
async fn bounded_replay_slow_subscribers_and_step_reattachment_preserve_execution() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let path = directory();
    let registry = host(
        &path,
        HostLimits {
            event_retention: 2,
            replay_retention: 2,
            event_queue: 4,
            ..Default::default()
        },
    );
    let mut input = request("step", listener.local_addr().unwrap().port());
    input.kind = TaskKind::Scenario;
    input.mode = StartMode::Step;
    input.profile.duration = "5s".parse().unwrap();
    input.scenario=Some(serde_json::from_value(json!({"formatVersion":1,"name":"step-reattach","steps":[{"id":"connect","type":"connect"},{"id":"heartbeat","type":"send","message":{"type":"heartbeat"}},{"id":"ack","type":"wait","request":"heartbeat","timeout":"1s"}]})).unwrap());
    let before = registry.snapshot().await;
    let task = registry.start(input.clone()).await.unwrap();
    drop(registry.updates());
    tokio::time::sleep(Duration::from_millis(280)).await;
    let snapshot = registry.task(&task.id).await.unwrap();
    let scenarios = snapshot.snapshot["scenarios"].as_object().unwrap();
    let terminal = scenarios.keys().next().unwrap().clone();
    assert_eq!(scenarios[&terminal]["waitingStep"], "steps[0]");
    assert!(
        tokio::time::timeout(Duration::from_millis(20), listener.accept())
            .await
            .is_err()
    );
    registry
        .advance(&task.id, &terminal, "steps[0]")
        .await
        .unwrap();
    let remote = tokio::spawn(peer(listener.accept().await.unwrap().0));
    assert_eq!(
        registry
            .advance(&task.id, &terminal, "steps[0]")
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Conflict
    );
    tokio::time::sleep(Duration::from_millis(550)).await;
    let attached = registry.start(input).await.unwrap();
    assert_eq!(attached.id, task.id);
    registry
        .advance(&task.id, &terminal, "steps[1]")
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(280)).await;
    registry
        .advance(&task.id, &terminal, "steps[2]")
        .await
        .unwrap();
    assert_eq!(
        wait_finished(&registry, &task.id).await.state,
        TaskState::Passed
    );
    remote.await.unwrap();
    tokio::time::sleep(Duration::from_millis(280)).await;
    let current = registry.snapshot().await;
    assert!(current.events.len() <= 2);
    assert!(current.dropped_events > 0);
    assert_eq!(
        registry.events_since(&before.cursor).await[0].kind,
        "resync"
    );
    assert!(registry.events_since(&current.cursor).await.is_empty());
    assert_eq!(
        registry.events_since("another-process:0").await[0].kind,
        "resync"
    );
    assert_eq!(
        registry.report(&task.id).await.unwrap()["metrics"]["successfulOperations"],
        1
    );
}

#[tokio::test]
async fn failed_persistence_and_missing_resources_never_open_endpoints() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let path = directory();
    let registry = host(&path, HostLimits::default());
    let mut input = request("missing", listener.local_addr().unwrap().port());
    input.profile.scenario = "missing.json".into();
    assert!(
        registry
            .start(input.clone())
            .await
            .unwrap_err()
            .path
            .unwrap()
            .contains("missing.json")
    );
    input.profile.scenario = "builtin:register-location".into();
    std::fs::remove_dir(path.join("tasks")).unwrap();
    std::fs::write(path.join("tasks"), "blocked").unwrap();
    assert_eq!(
        registry.start(input).await.unwrap_err().category,
        ErrorCategory::Io
    );
    assert!(registry.snapshot().await.tasks.is_empty());
    assert!(
        tokio::time::timeout(Duration::from_millis(30), listener.accept())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn resources_roundtrip_reject_traversal_symlinks_oversize_and_invalid_documents() {
    let path = directory();
    let registry = host(
        &path,
        HostLimits {
            upload_bytes: 4096,
            ..Default::default()
        },
    );
    let document =
        json!({"formatVersion":1,"name":"portable","steps":[{"id":"connect","type":"connect"}]})
            .to_string();
    let call = |name: &str, content: &str| {
        serde_json::from_value::<HostCall>(
            json!({"operation":"resourceSave","input":{"name":name,"content":content}}),
        )
        .unwrap()
    };
    assert_eq!(
        registry
            .call(call("scenes/sample.json", &document))
            .await
            .unwrap()["content"],
        document
    );
    for name in [
        "../escape.json",
        "/tmp/escape.json",
        "scenes/../../escape.json",
        "scenes\\escape.json",
    ] {
        assert!(registry.call(call(name, &document)).await.is_err());
    }
    assert!(
        registry
            .call(call("scenes/sample.json", "{invalid"))
            .await
            .is_err()
    );
    assert_eq!(
        std::fs::read_to_string(path.join("resources/scenes/sample.json")).unwrap(),
        document
    );
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let parent = path.join("resources/scenes");
        std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o500)).unwrap();
        let write = registry
            .call(call(
                "scenes/sample.json",
                &document.replace("portable", "new-content"),
            ))
            .await;
        std::fs::set_permissions(&parent, std::fs::Permissions::from_mode(0o700)).unwrap();
        assert!(write.is_err());
        assert_eq!(
            std::fs::read_to_string(parent.join("sample.json")).unwrap(),
            document
        );
    }
    assert_eq!(
        registry
            .call(call("large.json", &" ".repeat(4097)))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Capacity
    );
    #[cfg(unix)]
    {
        let outside = directory();
        std::os::unix::fs::symlink(outside, path.join("resources/outside")).unwrap();
        assert!(
            registry
                .call(call("outside/escape.json", &document))
                .await
                .is_err()
        );
    }
    let mut input = request("portable", 9);
    input.profile.scenario = "scenes/sample.json".into();
    let task = registry.start(input).await.unwrap();
    wait_finished(&registry, &task.id).await;
    let report: RunReport =
        serde_json::from_value(registry.report(&task.id).await.unwrap()).unwrap();
    assert_eq!(report.scenarios.values().next().unwrap().name, "portable");
}

#[test]
fn targets_normalize_only_configured_addresses() {
    let server = |host: &str, transport| ServerAddress {
        host: host.into(),
        port: 7611,
        transport,
    };
    assert_eq!(
        normalized_target(&server("EXAMPLE.test.", Transport::Tcp)).unwrap(),
        "tcp://example.test:7611"
    );
    assert_eq!(
        normalized_target(&server("[0:0:0:0:0:0:0:1]", Transport::Udp)).unwrap(),
        "udp://[::1]:7611"
    );
    assert_ne!(
        normalized_target(&server("localhost", Transport::Tcp)).unwrap(),
        normalized_target(&server("127.0.0.1", Transport::Tcp)).unwrap()
    );
}

#[test]
fn native_profile_import_resolves_relative_scenes_from_the_selected_profile() {
    let path = directory();
    std::fs::create_dir_all(path.join("scenarios")).unwrap();
    let scene = include_str!("../../../examples/scenarios/connection-smoke.json");
    std::fs::write(path.join("scenarios/connection-smoke.json"), scene).unwrap();
    let profile = include_str!("../../../examples/mixed-profile.json");
    let resources =
        local_profile_resources(&path.join("profile.json"), profile, 1024 * 1024).unwrap();
    assert_eq!(resources["scenarios/connection-smoke.json"], scene);
    std::fs::remove_file(path.join("scenarios/connection-smoke.json")).unwrap();
    let error =
        local_profile_resources(&path.join("profile.json"), profile, 1024 * 1024).unwrap_err();
    assert_eq!(
        error.path.as_deref(),
        Some("scenarios/connection-smoke.json")
    );
}
#[tokio::test]
async fn overlapping_ranges_reserve_only_allocated_phones_and_normalize_the_endpoint() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = host(&directory(), HostLimits::default());
    let mut first = request("allocated-first", listener.local_addr().unwrap().port());
    first.kind = TaskKind::Terminal;
    first.profile.server.host = "  LOCALHOST.  ".into();
    let mut second = first.clone();
    second.request_id = "allocated-second".into();
    second.profile.server.host = "localhost".into();
    second.profile.groups[0].range.start = PhoneNumber::new("2").unwrap();
    let one = registry.start(first.clone()).await.unwrap();
    let two = registry.start(second).await.unwrap();
    assert_eq!(one.target, two.target);
    assert_eq!(
        one.target,
        format!("tcp://localhost:{}", listener.local_addr().unwrap().port())
    );
    first.request_id = "same-canonical-target".into();
    first.profile.server.host = "localhost.".into();
    assert_eq!(
        registry.start(first).await.unwrap_err().category,
        ErrorCategory::Conflict
    );
    registry.shutdown().await.unwrap();
}
#[tokio::test]
async fn nested_resources_are_relative_frozen_and_atomic_replacement_preserves_active_input() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let path = directory();
    let registry = host(&path, HostLimits::default());
    let scene=json!({"formatVersion":1,"name":"frozen-original","steps":[{"id":"connect","type":"connect"},{"id":"hold","type":"delay","duration":"200ms"},{"id":"disconnect","type":"disconnect"}]}).to_string();
    registry
        .call(HostCall::Stateful {
            operation: "resourceSave".into(),
            input: json!({"name":"profiles/demo/scenes/run.json","content":scene}),
        })
        .await
        .unwrap();
    let mut input = request("relative-frozen", listener.local_addr().unwrap().port());
    input.resource_base = "profiles/demo".into();
    input.profile.scenario = "scenes/run.json".into();
    let task = registry.start(input.clone()).await.unwrap();
    let _endpoint = listener.accept().await.unwrap();
    let edited = scene.replace("frozen-original", "edited-after-acceptance");
    registry
        .call(HostCall::Stateful {
            operation: "resourceSave".into(),
            input: json!({"name":"profiles/demo/scenes/run.json","content":edited}),
        })
        .await
        .unwrap();
    assert_eq!(registry.start(input.clone()).await.unwrap().id, task.id);
    assert_eq!(
        wait_finished(&registry, &task.id).await.state,
        TaskState::Passed
    );
    let saved: serde_json::Value = serde_json::from_slice(
        &std::fs::read(path.join("tasks").join(format!("{}.json", task.id))).unwrap(),
    )
    .unwrap();
    assert_eq!(
        saved["frozenScenarios"]["group-1"]["name"],
        "frozen-original"
    );
    input.request_id = "invalid-base".into();
    input.resource_base = "../outside".into();
    assert_eq!(
        registry.start(input).await.unwrap_err().category,
        ErrorCategory::Configuration
    );
    assert!(
        tokio::time::timeout(Duration::from_millis(30), listener.accept())
            .await
            .is_err()
    );
    registry.shutdown().await.unwrap();
}
#[tokio::test]
async fn repeated_explicit_connects_keep_one_terminal_row_without_losing_metrics() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let registry = host(&directory(), HostLimits::default());
    let remote = tokio::spawn(async move {
        for _ in 0..3 {
            let (stream, _) = listener.accept().await.unwrap();
            peer(stream).await;
        }
    });
    let mut input = request("bounded-sessions", port);
    input.scenario=Some(serde_json::from_value(json!({"formatVersion":1,"name":"three-sessions","steps":[{"id":"sessions","type":"loop","count":3,"steps":[{"id":"connect","type":"connect"},{"id":"send","type":"send","message":{"type":"heartbeat"}},{"id":"wait","type":"wait","request":"send","timeout":"200ms"},{"id":"disconnect","type":"disconnect"}]}]})).unwrap());
    let task = registry.start(input).await.unwrap();
    let final_task = wait_finished(&registry, &task.id).await;
    assert_eq!(
        final_task.state,
        TaskState::Passed,
        "{:?}",
        final_task.snapshot
    );
    assert_eq!(
        final_task.snapshot["terminals"].as_array().unwrap().len(),
        1
    );
    assert_eq!(
        final_task.snapshot["metrics"]["total"]["traffic"]["successfulOperations"],
        3
    );
    remote.await.unwrap();
    registry.shutdown().await.unwrap();
}

#[test]
fn abrupt_process_restart_retains_identity_and_never_resumes_connections() {
    let path = directory();
    let executable = std::env::current_exe().unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    let mut child = std::process::Command::new(executable)
        .args(["--exact", "registry_child", "--ignored", "--nocapture"])
        .env("JT808_REGISTRY_CHILD", &path)
        .env("JT808_REGISTRY_PORT", port.to_string())
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();
    let ready = path.join("ready.json");
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while !ready.exists() {
        assert!(std::time::Instant::now() < deadline);
        assert!(child.try_wait().unwrap().is_none());
        std::thread::sleep(Duration::from_millis(20));
    }
    let _original = listener.accept().unwrap();
    child.kill().unwrap();
    child.wait().unwrap();
    listener.set_nonblocking(true).unwrap();
    let id = std::fs::read_to_string(ready).unwrap();
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        let registry = host(&path, HostLimits::default());
        let task = registry.task(&id).await.unwrap();
        assert_eq!(task.state, TaskState::Interrupted);
        assert!(task.history_gap);
        let mut input = request("crash", port);
        input.kind = TaskKind::Terminal;
        input.profile.duration = "60s".parse().unwrap();
        assert_eq!(registry.start(input).await.unwrap().id, id);
        let report: RunReport =
            serde_json::from_value(registry.report(&id).await.unwrap()).unwrap();
        assert_eq!(report.outcome, RunOutcome::Interrupted);
        assert!(report.history_gap);
        assert!(report.last_saved_at.is_some());
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(
            registry.task(&id).await.unwrap().state,
            TaskState::Interrupted
        );
        assert_eq!(
            listener.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    });
}
#[tokio::test]
#[ignore = "spawned by abrupt_process_restart test with an isolated workspace"]
async fn registry_child() {
    let path = PathBuf::from(std::env::var_os("JT808_REGISTRY_CHILD").unwrap());
    let registry = host(&path, HostLimits::default());
    let mut input = request(
        "crash",
        std::env::var("JT808_REGISTRY_PORT")
            .unwrap()
            .parse()
            .unwrap(),
    );
    input.kind = TaskKind::Terminal;
    input.profile.duration = "60s".parse().unwrap();
    let task = registry.start(input).await.unwrap();
    std::fs::write(path.join("ready.json"), task.id).unwrap();
    std::future::pending::<()>().await;
}

#[tokio::test]
async fn large_legacy_history_is_only_read_by_explicit_detail_and_bounded_pages() {
    let path = directory();
    std::fs::create_dir_all(path.join("tasks")).unwrap();
    let steps: Vec<_> = (0..100).map(|index| json!({"stepId":format!("step-{index}"),"stepPath":format!("steps[{index}]"),"outcome":"passed","actual":"evidence".repeat(100)})).collect();
    let scenes: serde_json::Map<_,_> = (0..100).map(|index|(format!("terminal-{index}"),json!({"scenarioName":"legacy-large","completedSteps":100,"failedSteps":0,"droppedSteps":2,"finished":true,"outcome":"passed","steps":steps,"requests":[{"response":"a".repeat(1000)}],"variables":{"large":"b".repeat(1000)}}))).collect();
    let saved = json!({"formatVersion":1,"summary":{"id":"legacy-large","requestId":"legacy-request","kind":"batch","state":"passed","createdAt":"2026-11-01T12:00:00Z","updatedAt":"2026-11-01T12:01:00Z","target":"tcp://127.0.0.1:9","terminalCount":100,"snapshot":{"scenarios":scenes},"historyGap":false},"input":request("legacy-request",9),"frozenScenarios":{},"report":{"formatVersion":1,"evidence":"original-report"},"lastSavedAt":"2026-11-01T12:01:00Z"});
    std::fs::write(
        path.join("tasks/legacy-large.json"),
        serde_json::to_vec(&saved).unwrap(),
    )
    .unwrap();
    let registry = host(&path, HostLimits::default());
    let full = registry.snapshot().await;
    let overview = registry.overview().await;
    let full_bytes = serde_json::to_vec(&full).unwrap().len();
    let compact_bytes = serde_json::to_vec(&overview).unwrap().len();
    assert!(full_bytes > 8_000_000);
    assert!(compact_bytes < 30_000, "compact bytes: {compact_bytes}");
    let scene = &overview.tasks[0].snapshot["scenarios"]["terminal-42"];
    assert_eq!(scene["retainedSteps"], 100);
    for key in ["steps", "requests", "variables"] {
        assert!(scene.get(key).is_none());
    }
    let call = |offset, limit| HostCall::Stateful {
        operation: "scenarioPage".into(),
        input: json!({"taskId":"legacy-large","terminalId":"terminal-42","offset":offset,"limit":limit}),
    };
    let page = registry.call(call(90, 50)).await.unwrap();
    assert_eq!(page["total"], 100);
    assert_eq!(page["steps"].as_array().unwrap().len(), 10);
    assert_eq!(page["steps"][0]["stepId"], "step-90");
    assert_eq!(page["dropped"], 2);
    assert_eq!(page["historyGap"], false);
    assert!(registry.call(call(0, 101)).await.is_err());
    assert!(registry.call(call(0, 0)).await.is_err());
    assert!(
        registry.call(call(usize::MAX, 50)).await.unwrap()["steps"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert_eq!(
        registry.report("legacy-large").await.unwrap()["evidence"],
        "original-report"
    );
    assert_eq!(
        registry.task("legacy-large").await.unwrap().snapshot["scenarios"]["terminal-42"]["steps"],
        saved["summary"]["snapshot"]["scenarios"]["terminal-42"]["steps"]
    );
}

#[tokio::test]
async fn realtime_deltas_preserve_event_details_and_final_history() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let registry = host(&directory(), HostLimits::default());
    let task = registry
        .start(request(
            "compact-live",
            listener.local_addr().unwrap().port(),
        ))
        .await
        .unwrap();
    let remote = tokio::spawn(peer(listener.accept().await.unwrap().0));
    let mut cursor = registry.overview().await.cursor;
    let mut retained = std::collections::BTreeMap::new();
    let mut saw_delta = false;
    for _ in 0..5 {
        tokio::time::sleep(Duration::from_millis(260)).await;
        for event in registry.events_since(&cursor).await {
            saw_delta |= event.events_delta;
            if !event.events_delta {
                retained.clear();
            }
            cursor = event.cursor;
            let snapshot = event.snapshot.unwrap();
            for task in &snapshot.tasks {
                for scene in task.snapshot["scenarios"]
                    .as_object()
                    .into_iter()
                    .flatten()
                    .map(|(_, scene)| scene)
                {
                    assert!(scene.get("steps").is_none());
                    assert!(scene.get("requests").is_none());
                }
            }
            for entry in snapshot.events {
                assert!(entry.detail.is_null());
                retained.insert(entry.id.clone(), entry);
            }
        }
    }
    assert!(saw_delta);
    let full = registry.snapshot().await;
    assert!(!full.events.is_empty());
    // Entries before the first overview belong to that initial baseline.
    assert!(
        retained
            .keys()
            .all(|id| full.events.iter().any(|entry| &entry.id == id))
    );
    let entry = full
        .events
        .iter()
        .find(|entry| !entry.detail.is_null())
        .unwrap();
    let detail = registry
        .call(HostCall::Stateful {
            operation: "event".into(),
            input: json!({"eventId":entry.id}),
        })
        .await
        .unwrap();
    assert_eq!(detail["detail"], entry.detail);
    let final_task = wait_finished(&registry, &task.id).await;
    let terminal = final_task.snapshot["scenarios"]
        .as_object()
        .unwrap()
        .keys()
        .next()
        .unwrap();
    let page = registry
        .call(HostCall::Stateful {
            operation: "scenarioPage".into(),
            input: json!({"taskId":task.id,"terminalId":terminal,"offset":0,"limit":50}),
        })
        .await
        .unwrap();
    assert!(!page["steps"].as_array().unwrap().is_empty());
    remote.await.unwrap();
    registry.shutdown().await.unwrap();
}
