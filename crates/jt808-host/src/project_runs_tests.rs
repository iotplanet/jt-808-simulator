use super::*;
use crate::{AccountService, RunLifecycle, WorkspaceDatabase};
use jt808_protocol::*;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

struct Fixture {
    root: std::path::PathBuf,
    db: WorkspaceDatabase,
    accounts: AccountService,
    projects: ProjectService,
    runs: ProjectRunService,
    alice: AuthenticatedUser,
    bob: AuthenticatedUser,
    limits: HostLimits,
}
impl Fixture {
    async fn new(limits: HostLimits) -> Self {
        let root = std::env::temp_dir().join(format!("jt808-project-runs-{}", identity()));
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
        accounts.register("alice", "test-password").await.unwrap();
        accounts.register("bob", "test-password").await.unwrap();
        let alice = accounts
            .authenticate(
                &accounts
                    .login("alice", "test-password")
                    .await
                    .unwrap()
                    .token,
            )
            .await
            .unwrap();
        let bob = accounts
            .authenticate(&accounts.login("bob", "test-password").await.unwrap().token)
            .await
            .unwrap();
        let projects = ProjectService::new(&accounts, crate::PROJECT_CONFIGURATION_LIMIT);
        let runs = ProjectRunService::open(projects.clone(), limits.clone())
            .await
            .unwrap();
        Self {
            root,
            db,
            accounts,
            projects,
            runs,
            alice,
            bob,
            limits,
        }
    }
    async fn project(
        &self,
        user: &AuthenticatedUser,
        name: &str,
        config: ProjectConfig,
    ) -> ProjectSelection {
        let project = self
            .projects
            .create(user, name.into(), "".into(), config)
            .await
            .unwrap();
        ProjectSelection {
            project_id: project.summary.id,
            revision: 1,
        }
    }
    async fn finished(&self, user: &AuthenticatedUser, id: &str) -> ProjectRunSummary {
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let run = self.runs.get(user, id.into()).await.unwrap();
                if run.lifecycle == RunLifecycle::Finished {
                    return run;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap()
    }
    async fn close(self) {
        self.runs.shutdown().await.unwrap();
        self.db.shutdown().await.unwrap();
        std::fs::remove_dir_all(self.root).unwrap();
    }
    async fn restart(&mut self) {
        self.runs.shutdown().await.unwrap();
        self.db.shutdown().await.unwrap();
        self.reopen().await;
    }
    async fn reopen(&mut self) {
        self.db = WorkspaceDatabase::open(&self.root, Default::default())
            .await
            .unwrap();
        self.accounts = AccountService::new(self.db.clone(), Default::default())
            .await
            .unwrap();
        self.projects = ProjectService::new(&self.accounts, crate::PROJECT_CONFIGURATION_LIMIT);
        // Recovery runs before any new login or browser/window attachment.
        self.runs = ProjectRunService::open(self.projects.clone(), self.limits.clone())
            .await
            .unwrap();
    }
}
fn config(port: u16, phone: &str) -> ProjectConfig {
    serde_json::from_value(json!({
        "profile":{"formatVersion":1,"server":{"transport":"tcp","host":" 127.0.0.1 ","port":port},
            "scenario":"builtin:register-location","duration":"20ms","rampUp":"0s",
            "groups":[{"name":"main","version":"2013","range":{"start":phone,"end":phone},"count":1}],
            "limits":{"reconnectAttempts":0,"responseTimeout":"50ms","connectTimeout":"50ms","shutdownGrace":"20ms","initialBackoff":"10ms","maxBackoff":"20ms"}},
        "resources":{},"execution":{"duration":{"mode":"continuous"},"reconnect":{"mode":"finite","attempts":0},"failure":"continue","recovery":{"source":"builtin"}},"retention":{},"reference":null
    })).unwrap()
}
fn start(id: &str, projects: Vec<ProjectSelection>) -> StartProjectsRequest {
    StartProjectsRequest {
        control_epoch: "0".into(),
        request_id: id.into(),
        projects,
    }
}
fn stop(id: &str, projects: &[ProjectSelection]) -> StopProjectsRequest {
    StopProjectsRequest {
        control_epoch: "0".into(),
        request_id: id.into(),
        project_ids: projects.iter().map(|p| p.project_id.clone()).collect(),
    }
}
async fn serving() -> (u16, Arc<AtomicU64>, tokio::task::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    serve(listener)
}
fn serve(listener: TcpListener) -> (u16, Arc<AtomicU64>, tokio::task::JoinHandle<()>) {
    let port = listener.local_addr().unwrap().port();
    let count = Arc::new(AtomicU64::new(0));
    let accepted = count.clone();
    let worker = tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            accepted.fetch_add(1, Ordering::Relaxed);
            tokio::spawn(peer(stream));
        }
    });
    (port, count, worker)
}
async fn peer(mut stream: TcpStream) {
    peer_configured(&mut stream, false).await;
}
async fn peer_configured(stream: &mut TcpStream, silent_heartbeat: bool) {
    peer_reply(stream, silent_heartbeat, 0).await;
}
async fn peer_reply(stream: &mut TcpStream, silent_heartbeat: bool, heartbeat_result: u8) {
    let mut decoder = FrameDecoder::new(DecodeOptions::default()).unwrap();
    let mut buffer = [0; 8192];
    loop {
        let Ok(size) = stream.read(&mut buffer).await else {
            return;
        };
        if size == 0 {
            return;
        }
        for frame in decoder.push(&buffer[..size]) {
            let frame = frame.unwrap();
            let h = &frame.header.header;
            if silent_heartbeat && h.message_id == 0x0002 {
                continue;
            }
            let body = if h.message_id == 0x100 {
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: h.serial_number,
                    result: 0,
                    authentication_code: Some("test".into()),
                })
            } else {
                MessageBody::PlatformAck(CommonAck {
                    reply_serial_number: h.serial_number,
                    reply_message_id: h.message_id,
                    result: if h.message_id == 2 {
                        heartbeat_result
                    } else {
                        0
                    },
                })
            };
            let bytes = encode_message(
                &FrameHeader::new(
                    h.version.unwrap_or(ProtocolVersion::V2013),
                    body.message_id(),
                    h.phone_number.clone(),
                    1,
                ),
                &body,
                1023,
            )
            .unwrap()
            .concat();
            if stream.write_all(&bytes).await.is_err() {
                return;
            }
        }
    }
}
async fn online(f: &Fixture, id: &str) {
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let monitor = f.runs.monitor(&f.alice, id.into()).await.unwrap();
            if monitor
                .snapshot
                .pointer("/metrics/lifecycle/online")
                .and_then(Value::as_u64)
                .unwrap_or(0)
                > 0
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn monitor_summary_and_terminal_pages_remain_owned_and_work_after_stop() {
    let (port, _, server) = serving().await;
    let f = Fixture::new(HostLimits::default()).await;
    let mut raw = serde_json::to_value(config(port, "13900000000")).unwrap();
    raw["profile"]["groups"][0]["count"] = json!(45);
    raw["profile"]["groups"][0]["range"]["end"] = json!("13900000044");
    let project = f
        .project(
            &f.alice,
            "paged-monitor",
            serde_json::from_value(raw).unwrap(),
        )
        .await;
    let started = f
        .runs
        .start(&f.alice, start("paged-start", vec![project.clone()]))
        .await
        .unwrap();
    let run = started.members[0].run_id.as_ref().unwrap();
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let page = f
                .runs
                .terminals(&f.alice, run.clone(), crate::TerminalQuery::default())
                .await
                .unwrap();
            if page.summary.online == 45 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let query = crate::TerminalQuery {
        offset: 40,
        ..Default::default()
    };
    let page = f
        .runs
        .terminals(&f.alice, run.clone(), query.clone())
        .await
        .unwrap();
    assert_eq!(
        (page.total, page.created, page.prepared, page.entries.len()),
        (45, 45, 45, 5)
    );
    assert_eq!(page.entries[0].phone_number.as_str(), "13900000040");
    assert_eq!(
        page.selected.as_ref().unwrap().phone_number.as_str(),
        "13900000000"
    );
    assert!(
        f.runs
            .terminals(&f.bob, run.clone(), query.clone())
            .await
            .is_err()
    );
    assert!(f.runs.monitor_summary(&f.bob, run.clone()).await.is_err());
    let summary = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let summary = f.runs.monitor_summary(&f.alice, run.clone()).await.unwrap();
            if summary.snapshot.pointer("/terminalSummary/total") == Some(&json!(45)) {
                break summary;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert!(summary.snapshot.get("terminals").is_none());
    assert!(summary.snapshot.get("scenarios").is_none());
    assert_eq!(
        f.runs
            .monitor(&f.alice, run.clone())
            .await
            .unwrap()
            .snapshot["terminals"]
            .as_array()
            .unwrap()
            .len(),
        45
    );
    f.runs
        .stop(&f.alice, stop("paged-stop", &[project]))
        .await
        .unwrap();
    f.finished(&f.alice, run).await;
    let finished = f
        .runs
        .terminals(&f.alice, run.clone(), query)
        .await
        .unwrap();
    assert_eq!(
        finished
            .entries
            .iter()
            .map(|entry| &entry.id)
            .collect::<Vec<_>>(),
        page.entries
            .iter()
            .map(|entry| &entry.id)
            .collect::<Vec<_>>()
    );
    let summary = f.runs.monitor_summary(&f.alice, run.clone()).await.unwrap();
    assert_eq!(summary.snapshot["terminalSummary"]["total"], 45);
    assert!(summary.snapshot.get("terminals").is_none());
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn full_observation_queue_never_blocks_protocol_or_stop() {
    let (port, _, server) = serving().await;
    let f = Fixture::new(HostLimits {
        event_queue: 1,
        event_retention: 2,
        ..Default::default()
    })
    .await;
    let gate = Arc::new(TestGate::default());
    *f.runs.observation_gate.lock().unwrap() = Some(gate.clone());
    let p = f.project(&f.alice, "saturated", config(port, "101")).await;
    let group = f
        .runs
        .start(&f.alice, start("queue-test", vec![p.clone()]))
        .await
        .unwrap();
    let id = group.members[0].run_id.clone().unwrap();
    gate.entered.acquire().await.unwrap().forget();
    online(&f, &id).await;
    let monitor = f.runs.monitor(&f.alice, id.clone()).await.unwrap();
    assert!(monitor.observation.queue_dropped_events > 0);
    assert_eq!(monitor.observation.retained_events, 0);
    assert!(
        monitor
            .run
            .health
            .reasons
            .iter()
            .any(|s| s == "observation queue overflow")
    );
    let terminal = monitor.snapshot["terminals"][0]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    // The consumer is still paused: the wire request and reply must complete.
    tokio::time::timeout(
        Duration::from_secs(1),
        f.runs.send(
            &f.alice,
            id.clone(),
            terminal,
            Some(MessageBody::Heartbeat),
            None,
        ),
    )
    .await
    .unwrap()
    .unwrap();
    tokio::time::timeout(
        Duration::from_secs(1),
        f.runs.stop(&f.alice, stop("queue-stop", &[p])),
    )
    .await
    .unwrap()
    .unwrap();
    let summary = f.finished(&f.alice, &id).await;
    assert!(summary.health.dropped_observations > 0);
    let report = f.runs.report(&f.alice, id).await.unwrap();
    assert!(report["droppedEvents"].as_u64().unwrap() > 0);
    assert_eq!(report["historyGap"], true);
    gate.release.add_permits(1);
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn execution_activity_stays_active_until_the_last_project_stops() {
    let (port, _, server) = serving().await;
    let f = Fixture::new(HostLimits::default()).await;
    let first = f
        .project(
            &f.alice,
            "first active project",
            config(port, "13900000000"),
        )
        .await;
    let second = f
        .project(
            &f.alice,
            "second active project",
            config(port, "13900000001"),
        )
        .await;
    let mut activity = f.runs.execution_activity();
    assert_eq!(*activity.borrow(), 0);

    let group = f
        .runs
        .start(
            &f.alice,
            start("activity-start", vec![first.clone(), second.clone()]),
        )
        .await
        .unwrap();
    assert_eq!(*activity.borrow(), 2);
    let mut opened_during_run = f.runs.execution_activity();
    assert_eq!(*opened_during_run.borrow(), 2);
    for member in &group.members {
        online(&f, member.run_id.as_deref().unwrap()).await;
    }

    f.runs
        .stop(&f.alice, stop("activity-stop-first", &[first]))
        .await
        .unwrap();
    tokio::time::timeout(
        Duration::from_secs(5),
        activity.wait_for(|count| *count == 1),
    )
    .await
    .unwrap()
    .unwrap();

    f.runs
        .stop(&f.alice, stop("activity-stop-second", &[second]))
        .await
        .unwrap();
    tokio::time::timeout(
        Duration::from_secs(5),
        opened_during_run.wait_for(|count| *count == 0),
    )
    .await
    .unwrap()
    .unwrap();
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn live_summary_advances_between_checkpoints_and_respects_fine_metric_buckets() {
    async fn stored_samples(f: &Fixture, id: &str) -> (u64, u64, u64) {
        let id = id.to_owned();
        f.db.call(move |c| {
            c.query_row(
                "SELECT checkpoint_version,
                        coalesce(json_extract(checkpoint_json, '$.metrics.total.traffic.successfulOperations'), 0),
                        coalesce((SELECT sample_version FROM metric_checkpoints
                                  WHERE run_id=r.id AND terminal_id=''), 0)
                 FROM runs r WHERE id=?1",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(io_error)
        })
        .await
        .unwrap()
    }

    let (port, _, server) = serving().await;
    let f = Fixture::new(HostLimits::default()).await;
    for seconds in [60, 1] {
        let mut configuration = config(port, "13900000000");
        configuration.retention.metric_bucket_seconds = seconds;
        let project = f
            .project(&f.alice, &format!("bucket {seconds}s"), configuration)
            .await;
        let group = f
            .runs
            .start(
                &f.alice,
                start(&format!("start-{seconds}"), vec![project.clone()]),
            )
            .await
            .unwrap();
        let id = group.members[0].run_id.as_ref().unwrap();
        let (first_checkpoint, saved_operations, first_metric_sample) =
            tokio::time::timeout(Duration::from_secs(4), async {
                loop {
                    let samples = stored_samples(&f, id).await;
                    if samples.0 > 0 && samples.2 > 0 {
                        break samples;
                    }
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
            })
            .await
            .unwrap();

        let (monitor, live_operations, metric_sample) =
            tokio::time::timeout(Duration::from_secs(5), async {
                loop {
                    let monitor = f.runs.monitor_summary(&f.alice, id.clone()).await.unwrap();
                    let live_operations = monitor
                        .snapshot
                        .pointer("/metrics/total/traffic/successfulOperations")
                        .and_then(Value::as_u64)
                        .unwrap_or(0);
                    let (checkpoint, _, metric_sample) = stored_samples(&f, id).await;
                    assert_eq!(checkpoint, first_checkpoint);
                    if live_operations > saved_operations
                        && (seconds == 60 || metric_sample > first_metric_sample)
                    {
                        break (monitor, live_operations, metric_sample);
                    }
                    tokio::time::sleep(Duration::from_millis(25)).await;
                }
            })
            .await
            .unwrap();
        if seconds == 60 {
            assert_eq!(metric_sample, first_metric_sample);
        }
        assert_eq!(monitor.snapshot["terminalSummary"]["online"], 1);
        assert!(monitor.snapshot.pointer("/metrics/byMessageId").is_none());
        let detail = f.runs.monitor(&f.alice, id.clone()).await.unwrap();
        assert!(detail.snapshot.pointer("/metrics/byMessageId").is_some());

        f.runs
            .stop(&f.alice, stop(&format!("stop-{seconds}"), &[project]))
            .await
            .unwrap();
        f.finished(&f.alice, id).await;
        let report = f.runs.report(&f.alice, id.clone()).await.unwrap();
        assert!(report["metrics"]["successfulOperations"].as_u64().unwrap() >= live_operations);
    }
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn completed_run_packets_remain_owned_and_readable_after_runtime_restart() {
    let (port, _, server) = serving().await;
    let mut f = Fixture::new(Default::default()).await;
    let p = f
        .project(&f.alice, "persisted wire", config(port, "104"))
        .await;
    let group = f
        .runs
        .start(&f.alice, start("packet-run", vec![p.clone()]))
        .await
        .unwrap();
    let id = group.members[0].run_id.clone().unwrap();
    online(&f, &id).await;
    f.runs
        .stop(&f.alice, stop("packet-stop", &[p]))
        .await
        .unwrap();
    f.finished(&f.alice, &id).await;
    let query = crate::PacketQuery {
        terminal_id: None,
        from: None,
        until: None,
        before: None,
        limit: 100,
    };
    let page = f
        .runs
        .packets(&f.alice, id.clone(), query.clone())
        .await
        .unwrap();
    let sent = page
        .entries
        .iter()
        .find(|e| e.direction == "send")
        .unwrap()
        .id
        .clone();
    assert!(page.entries.iter().all(|e| e.detail.is_null()));
    let before = f
        .runs
        .packet(&f.alice, id.clone(), sent.clone())
        .await
        .unwrap();
    assert!(matches!(before, crate::PacketBody::Available { .. }));
    for foreign in [id.clone(), "unknown".into()] {
        assert_eq!(
            f.runs
                .packets(&f.bob, foreign.clone(), query.clone())
                .await
                .unwrap_err()
                .category,
            ErrorCategory::NotFound
        );
        assert_eq!(
            f.runs
                .packet(&f.bob, foreign, sent.clone())
                .await
                .unwrap_err()
                .category,
            ErrorCategory::NotFound
        );
    }
    f.restart().await;
    assert_eq!(
        json!(f.runs.packet(&f.alice, id, sent).await.unwrap()),
        json!(before)
    );
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn report_interruption_at_write_publish_and_index_never_exposes_partial_completion() {
    let (port, _, server) = serving().await;
    for phase in [1, 2, 3] {
        let mut f = Fixture::new(Default::default()).await;
        let p = f
            .project(&f.alice, "interrupted report", config(port, "105"))
            .await;
        let group = f
            .runs
            .start(&f.alice, start("report-start", vec![p.clone()]))
            .await
            .unwrap();
        let id = group.members[0].run_id.clone().unwrap();
        online(&f, &id).await;
        // Preserve a known valid checkpoint before stopping the endpoints.
        let snapshot = f.runs.monitor(&f.alice, id.clone()).await.unwrap().snapshot;
        f.db.checkpoint(f.alice.id().into(), id.clone(), 1000, snapshot.clone());
        f.db.call(|_| Ok(())).await.unwrap();
        f.runs.report_fault.store(phase, Ordering::Relaxed);
        f.runs
            .stop(&f.alice, stop("report-stop", &[p]))
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                let active = f.runs.active.lock().unwrap().get(&id).cloned().unwrap();
                if active.persistence_error.lock().unwrap().is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(
            f.runs.get(&f.alice, id.clone()).await.unwrap().lifecycle,
            RunLifecycle::Stopping
        );
        assert_eq!(
            f.runs
                .report(&f.alice, id.clone())
                .await
                .unwrap_err()
                .category,
            ErrorCategory::NotFound
        );
        assert!(f.runs.shutdown().await.is_err());
        f.db.shutdown().await.unwrap();
        if phase == 1 {
            assert!(
                std::fs::read_dir(f.root.join("reports")).unwrap().any(|e| e
                    .unwrap()
                    .path()
                    .extension()
                    .is_some_and(|s| s == "tmp"))
            );
        } else {
            assert!(f.root.join(format!("reports/{id}.json")).exists());
        }
        f.reopen().await;
        let report = f.runs.report(&f.alice, id.clone()).await.unwrap();
        assert_eq!(report["outcome"], "interrupted");
        assert_eq!(report["historyGap"], true);
        let recovered = f.runs.monitor(&f.alice, id).await.unwrap();
        assert_eq!(recovered.snapshot["metrics"], snapshot["metrics"]);
        assert_eq!(
            std::fs::read_dir(f.root.join("reports")).unwrap().count(),
            1
        );
        f.close().await;
    }
    server.abort();
}

#[tokio::test]
async fn final_report_is_immutable_on_retry_and_missing_or_corrupt_files_are_visible() {
    let (port, _, server) = serving().await;
    let mut f = Fixture::new(Default::default()).await;
    let p = f
        .project(&f.alice, "immutable report", config(port, "106"))
        .await;
    let group = f
        .runs
        .start(&f.alice, start("immutable-start", vec![p.clone()]))
        .await
        .unwrap();
    let id = group.members[0].run_id.clone().unwrap();
    online(&f, &id).await;
    let active = f.runs.active.lock().unwrap()[&id].clone();
    f.runs
        .stop(&f.alice, stop("immutable-stop", &[p]))
        .await
        .unwrap();
    let result = active.execution.finished().await;
    f.finished(&f.alice, &id).await;
    let file = f.root.join(format!("reports/{id}.json"));
    let original = std::fs::read(&file).unwrap();
    persist_final_report(&f.runs, &active, &id, result, false)
        .await
        .unwrap();
    assert_eq!(std::fs::read(&file).unwrap(), original);
    f.db.checkpoint(
        f.alice.id().into(),
        id.clone(),
        u32::MAX as u64,
        json!({"stale":true}),
    );
    f.db.call(|_| Ok(())).await.unwrap();
    assert!(
        f.runs
            .monitor(&f.alice, id.clone())
            .await
            .unwrap()
            .snapshot
            .get("stale")
            .is_none()
    );
    let mut changed = original.clone();
    changed[0] = b'[';
    for damaged in [changed, b"partial document".to_vec()] {
        std::fs::write(&file, &damaged).unwrap();
        f.restart().await;
        assert!(
            f.runs
                .get(&f.alice, id.clone())
                .await
                .unwrap()
                .health
                .reasons
                .iter()
                .any(|s| s == "report missing or corrupt")
        );
        assert!(f.runs.report(&f.alice, id.clone()).await.is_err());
        assert_eq!(std::fs::read(&file).unwrap(), damaged);
    }
    // A repair restores precisely the indexed bytes. Never fabricate a new
    // successful report from a checkpoint to cover a damaged final artifact.
    std::fs::write(&file, &original).unwrap();
    assert_eq!(
        json!(f.runs.report(&f.alice, id.clone()).await.unwrap()),
        serde_json::from_slice::<Value>(&original).unwrap()
    );
    std::fs::remove_file(&file).unwrap();
    f.restart().await;
    assert!(f.runs.report(&f.alice, id).await.is_err());
    assert!(!file.exists());
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn failed_scenario_step_captures_its_terminal_context_independently_of_packet_budget() {
    let (port, _, server) = serving().await;
    let f = Fixture::new(Default::default()).await;
    let mut input = config(port, "107");
    input.profile.scenario = "failure.json".into();
    input.retention.recent_bytes = 1;
    input.retention.anomaly_after_seconds = 0;
    input.resources.insert("failure.json".into(),json!({"formatVersion":1,"name":"failed assertion","steps":[
        {"id":"connect","type":"connect"},
        {"id":"heartbeat","type":"send","message":{"type":"heartbeat"}},
        {"id":"wait","type":"wait","request":"heartbeat","timeout":"1s"},
        {"id":"assert","type":"assert","request":"heartbeat","path":"/body/data/result","equals":99}
    ]}).to_string());
    let p = f.project(&f.alice, "scenario evidence", input).await;
    let group = f
        .runs
        .start(&f.alice, start("anomaly-start", vec![p]))
        .await
        .unwrap();
    let id = group.members[0].run_id.clone().unwrap();
    assert_eq!(
        f.finished(&f.alice, &id).await.outcome,
        Some(RunOutcome::Failed)
    );
    let query = crate::PacketQuery {
        terminal_id: None,
        from: None,
        until: None,
        before: None,
        limit: 100,
    };
    let page = f
        .runs
        .anomalies(&f.alice, id.clone(), query.clone())
        .await
        .unwrap();
    let summary = page
        .entries
        .iter()
        .find(|e| e.kind.starts_with("stepFailure:"))
        .unwrap();
    let crate::AnomalyBody::Available { context } = f
        .runs
        .anomaly(&f.alice, id.clone(), summary.id.clone())
        .await
        .unwrap()
    else {
        panic!()
    };
    assert!(context.events.iter().any(|e| e.status == "stepFailed"));
    assert!(
        context.events.iter().any(|e| e.direction == "send"),
        "{context:?}"
    );
    assert!(
        f.runs
            .packets(&f.alice, id.clone(), query.clone())
            .await
            .unwrap()
            .entries
            .is_empty()
    );
    for foreign in [id.clone(), "unknown".into()] {
        assert_eq!(
            f.runs
                .anomalies(&f.bob, foreign.clone(), query.clone())
                .await
                .unwrap_err()
                .category,
            ErrorCategory::NotFound
        );
        assert_eq!(
            f.runs
                .anomaly(&f.bob, foreign, summary.id.clone())
                .await
                .unwrap_err()
                .category,
            ErrorCategory::NotFound
        );
    }
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn expired_start_intent_cannot_silently_create_a_new_run_after_history_cleanup() {
    let (port, connections, server) = serving().await;
    let f = Fixture::new(Default::default()).await;
    let mut input = config(port, "108");
    input.retention.history_runs = 1;
    let project = f.project(&f.alice, "history boundary", input).await;
    let original = start("expired-start", vec![project.clone()]);
    let first = f.runs.start(&f.alice, original.clone()).await.unwrap();
    let first_id = first.members[0].run_id.clone().unwrap();
    online(&f, &first_id).await;
    f.runs
        .stop(&f.alice, stop("first-stop", std::slice::from_ref(&project)))
        .await
        .unwrap();
    f.finished(&f.alice, &first_id).await;
    let second_request = start("retained-start", vec![project.clone()]);
    let second = f
        .runs
        .start(&f.alice, second_request.clone())
        .await
        .unwrap();
    let second_id = second.members[0].run_id.clone().unwrap();
    online(&f, &second_id).await;
    crate::retention::maintain(&f.db, &f.limits, chrono::Utc::now())
        .await
        .unwrap();
    let status = f
        .runs
        .retention(&f.alice, project.project_id.clone())
        .await
        .unwrap();
    assert_ne!(status.control_epoch, "0");
    assert_eq!(
        f.runs.get(&f.alice, first_id).await.unwrap_err().category,
        ErrorCategory::NotFound
    );
    let error = f.runs.start(&f.alice, original).await.unwrap_err();
    assert_eq!(error.category, ErrorCategory::Conflict);
    assert_eq!(error.path.as_deref(), Some("controlEpoch"));
    assert_eq!(connections.load(Ordering::Relaxed), 2);
    assert_eq!(
        f.runs.start(&f.alice, second_request).await.unwrap().id,
        second.id
    );
    let mut stop = stop("new-stop", &[project]);
    stop.control_epoch = status.control_epoch;
    f.runs.stop(&f.alice, stop).await.unwrap();
    f.finished(&f.alice, &second_id).await;
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn stalled_report_publication_does_not_hold_other_project_controls() {
    let (port, _, server) = serving().await;
    let f = Fixture::new(Default::default()).await;
    let a = f.project(&f.alice, "A", config(port, "102")).await;
    let b = f.project(&f.alice, "B", config(port, "103")).await;
    let group = f
        .runs
        .start(&f.alice, start("slow-report-a", vec![a.clone()]))
        .await
        .unwrap();
    let id = group.members[0].run_id.clone().unwrap();
    online(&f, &id).await;
    let execution = f.runs.active.lock().unwrap()[&id].execution.clone();
    let gate = Arc::new(TestGate::default());
    *f.runs.report_gate.lock().unwrap() = Some(gate.clone());
    f.runs
        .stop(&f.alice, stop("stop-slow-a", &[a]))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(1), gate.entered.acquire())
        .await
        .unwrap()
        .unwrap()
        .forget();
    tokio::time::timeout(Duration::from_secs(1), execution.finished())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        f.runs.get(&f.alice, id.clone()).await.unwrap().lifecycle,
        RunLifecycle::Stopping
    );
    // A's immutable report writer remains blocked throughout B's entire run.
    let group = tokio::time::timeout(
        Duration::from_secs(1),
        f.runs
            .start(&f.alice, start("slow-report-b", vec![b.clone()])),
    )
    .await
    .unwrap()
    .unwrap();
    let bid = group.members[0].run_id.clone().unwrap();
    online(&f, &bid).await;
    tokio::time::timeout(
        Duration::from_secs(1),
        f.runs.stop(&f.alice, stop("stop-slow-b", &[b])),
    )
    .await
    .unwrap()
    .unwrap();
    f.finished(&f.alice, &bid).await;
    assert!(f.runs.report(&f.alice, id.clone()).await.is_err());
    gate.release.add_permits(1);
    f.finished(&f.alice, &id).await;
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn acceptance_is_atomic_detached_idempotent_and_freezes_revisions() {
    let (port, connections, server) = serving().await;
    let f = Fixture::new(Default::default()).await;
    let mut original = config(port, "0001");
    original.resources.insert(
        "extra.json".into(),
        r#"{"formatVersion":1,"name":"original","steps":[]}"#.into(),
    );
    let selected = f.project(&f.alice, "A", original.clone()).await;
    let request = start("same", vec![selected.clone()]);
    f.db.fail_next_commit_when(
        "SELECT EXISTS(SELECT 1 FROM control_requests WHERE operation='start' AND request_id='same')",
    );
    assert_eq!(
        f.runs.start(&f.alice, request.clone()).await.unwrap_err(),
        io_error("injected commit failure")
    );
    assert_eq!(connections.load(Ordering::Relaxed), 0);
    assert!(
        f.runs
            .history(&f.alice, selected.project_id.clone(), 0, 10)
            .await
            .unwrap()
            .entries
            .is_empty()
    );
    // Dropped transport response after enqueue cannot cancel durable acceptance.
    let (reply, waiting) = oneshot::channel();
    drop(waiting);
    f.runs
        .commands
        .send(Command::Start(f.alice.clone(), request.clone(), reply))
        .await
        .unwrap();
    let (first, again) = tokio::join!(
        f.runs.start(&f.alice, request.clone()),
        f.runs.start(&f.alice, request.clone())
    );
    let first = first.unwrap();
    assert_eq!(first.id, again.unwrap().id);
    let id = first.members[0].run_id.clone().unwrap();
    online(&f, &id).await;
    assert_eq!(connections.load(Ordering::Relaxed), 1);
    let mut changed = original.clone();
    changed.profile.server.port = port.saturating_sub(1).max(1);
    changed.resources.insert(
        "extra.json".into(),
        r#"{"formatVersion":1,"name":"new draft","steps":[]}"#.into(),
    );
    f.db.fail_next_commit_when(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE name='changed' AND current_revision=2)",
    );
    // 模拟后台写入抢在项目保存之前提交，不能消耗本次保存的故障注入。
    f.db.transaction(|tx| {
        tx.execute(
            "INSERT INTO workspace_meta VALUES ('unrelated-write', '1')",
            [],
        )
        .map_err(io_error)?;
        Ok(())
    })
    .await
    .unwrap();
    assert_eq!(
        f.projects
            .save(
                &f.alice,
                selected.project_id.clone(),
                1,
                "changed".into(),
                "".into(),
                changed.clone()
            )
            .await
            .unwrap_err(),
        io_error("injected commit failure")
    );
    let still = f
        .projects
        .get(&f.alice, selected.project_id.clone(), None)
        .await
        .unwrap();
    assert_eq!(still.summary.revision, 1);
    assert_eq!(still.revision.config.profile.server.port, port);
    assert_eq!(still.revision.config.resources, original.resources);
    f.projects
        .save(
            &f.alice,
            selected.project_id.clone(),
            1,
            "changed".into(),
            "".into(),
            changed.clone(),
        )
        .await
        .unwrap();
    assert_eq!(
        f.projects
            .save(
                &f.alice,
                selected.project_id.clone(),
                1,
                "stale window".into(),
                "".into(),
                original.clone()
            )
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Conflict
    );
    assert_eq!(
        f.runs.start(&f.alice, request.clone()).await.unwrap().id,
        first.id
    );
    assert_eq!(
        f.runs
            .frozen(&f.alice, id.clone())
            .await
            .unwrap()
            .profile
            .server
            .port,
        port
    );
    assert_eq!(
        f.runs.frozen(&f.alice, id.clone()).await.unwrap().resources,
        original.resources
    );
    assert_eq!(
        f.runs
            .start(&f.alice, start("other", vec![selected.clone()]))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Conflict
    );
    assert_eq!(
        f.runs
            .start(
                &f.alice,
                start(
                    "same",
                    vec![ProjectSelection {
                        revision: 2,
                        ..selected.clone()
                    }]
                )
            )
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Conflict
    );
    assert_eq!(
        f.runs
            .request_result(&f.bob, "same".into())
            .await
            .unwrap_err(),
        not_found()
    );
    for foreign in [id.clone(), "unknown".into()] {
        assert_eq!(
            f.runs.get(&f.bob, foreign.clone()).await.unwrap_err(),
            not_found()
        );
        assert_eq!(
            f.runs.frozen(&f.bob, foreign.clone()).await.unwrap_err(),
            not_found()
        );
        assert_eq!(
            f.runs.monitor(&f.bob, foreign.clone()).await.unwrap_err(),
            not_found()
        );
        assert_eq!(
            f.runs
                .events(&f.bob, foreign.clone(), None, 0, 10)
                .await
                .unwrap_err(),
            not_found()
        );
        assert_eq!(
            f.runs
                .event(&f.bob, foreign.clone(), "unknown".into())
                .await
                .unwrap_err(),
            not_found()
        );
        assert_eq!(
            f.runs.report(&f.bob, foreign).await.unwrap_err(),
            not_found()
        );
    }
    assert_eq!(
        f.runs.group(&f.bob, first.id.clone()).await.unwrap_err(),
        not_found()
    );
    let stopping = stop("stop", std::slice::from_ref(&selected));
    f.db.fail_next_commit_when(
        "SELECT EXISTS(SELECT 1 FROM control_requests WHERE operation='stop' AND request_id='stop')",
    );
    assert_eq!(
        f.runs.stop(&f.alice, stopping.clone()).await.unwrap_err(),
        io_error("injected commit failure")
    );
    assert_ne!(
        f.runs.get(&f.alice, id.clone()).await.unwrap().lifecycle,
        RunLifecycle::Stopping
    );
    let accepted = f.runs.stop(&f.alice, stopping.clone()).await.unwrap();
    let done = f.finished(&f.alice, &id).await;
    assert_eq!(done.outcome, Some(RunOutcome::Cancelled));
    assert_eq!(
        f.runs.stop(&f.alice, stopping.clone()).await.unwrap().id,
        accepted.id
    );
    assert_eq!(
        f.runs.report(&f.alice, id.clone()).await.unwrap()["runId"],
        id
    );
    assert_eq!(
        std::fs::read_dir(f.root.join("reports")).unwrap().count(),
        1
    );
    // A stale stop retry must not stop a new run.
    let newer = f
        .runs
        .start(&f.alice, start("new-run", vec![selected.clone()]))
        .await
        .unwrap();
    f.runs.stop(&f.alice, stopping).await.unwrap();
    let newer_id = newer.members[0].run_id.clone().unwrap();
    online(&f, &newer_id).await;
    assert_ne!(
        f.runs.get(&f.alice, newer_id).await.unwrap().lifecycle,
        RunLifecycle::Stopping
    );
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn group_preflight_is_all_or_nothing_and_reservations_are_global_and_private() {
    let (port, connections, server) = serving().await;
    let f = Fixture::new(HostLimits {
        active_tasks: 4,
        terminals: 4,
        ..Default::default()
    })
    .await;
    let mut range = config(port, "0001");
    range.profile.groups[0].range.end = PhoneNumber::new("9999").unwrap();
    let a = f.project(&f.alice, "A", range).await;
    let mut modern = config(port, "00000000000000000001");
    modern.profile.groups[0].version = ProtocolVersion::V2019;
    let b = f.project(&f.alice, "B", modern).await;
    assert_eq!(
        f.runs
            .start(&f.alice, start("overlap", vec![a.clone(), b.clone()]))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Conflict
    );
    assert_eq!(
        f.runs
            .start(&f.alice, start("duplicate", vec![a.clone(), a.clone()]))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Configuration
    );
    assert!(
        f.runs
            .start(
                &f.alice,
                start(
                    "bad-revision",
                    vec![
                        a.clone(),
                        ProjectSelection {
                            revision: 99,
                            ..b.clone()
                        }
                    ]
                )
            )
            .await
            .is_err()
    );
    assert_eq!(connections.load(Ordering::Relaxed), 0);
    let accepted = f
        .runs
        .start(&f.alice, start("shared-id", vec![a.clone()]))
        .await
        .unwrap();
    let occupied = f
        .project(&f.bob, "private B", config(port, "000000000001"))
        .await;
    let error = f
        .runs
        .start(&f.bob, start("shared-id", vec![occupied]))
        .await
        .unwrap_err();
    assert_eq!(error.category, ErrorCategory::Conflict);
    assert_eq!(error.code.as_deref(), Some("project.phoneOccupied"));
    assert_eq!(error.message_params["phone"], "1");
    let metadata = serde_json::to_string(&error).unwrap();
    assert!(!metadata.contains(&a.project_id));
    assert!(!metadata.contains(&accepted.id));
    assert!(!metadata.contains(f.alice.id()));
    assert!(!error.message.contains(&a.project_id));
    assert!(!error.message.contains(&accepted.id));
    assert!(!error.message.contains(f.alice.id()));
    let mut range = config(port, "2");
    range.profile.groups[0].range.end = PhoneNumber::new("9999").unwrap();
    let free = f.project(&f.bob, "other phone", range).await;
    let other = f
        .runs
        .start(&f.bob, start("shared-id", vec![free]))
        .await
        .unwrap();
    assert_ne!(accepted.id, other.id);
    assert_ne!(
        f.runs
            .request_result(&f.alice, "shared-id".into())
            .await
            .unwrap()
            .id,
        f.runs
            .request_result(&f.bob, "shared-id".into())
            .await
            .unwrap()
            .id
    );
    // Protocol belongs to a reservation: the same numeric target over UDP is distinct.
    let mut udp = config(port, "1");
    udp.profile.server.transport = jt808_scenario::Transport::Udp;
    let udp = f.project(&f.alice, "udp", udp).await;
    assert!(
        f.runs
            .start(&f.alice, start("udp", vec![udp]))
            .await
            .is_ok()
    );
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn group_capacity_failure_opens_no_endpoints_and_network_failure_is_independent() {
    let (port, connections, server) = serving().await;
    let f = Fixture::new(HostLimits {
        terminals: 1,
        ..Default::default()
    })
    .await;
    let a = f.project(&f.alice, "A", config(port, "1")).await;
    let b = f.project(&f.alice, "B", config(port, "2")).await;
    assert_eq!(
        f.runs
            .start(&f.alice, start("capacity", vec![a, b]))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Capacity
    );
    assert_eq!(connections.load(Ordering::Relaxed), 0);
    f.close().await;
    let f = Fixture::new(Default::default()).await;
    let good = f.project(&f.alice, "good", config(port, "1")).await;
    let unavailable = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let bad_port = unavailable.local_addr().unwrap().port();
    drop(unavailable);
    let bad = f.project(&f.alice, "bad", config(bad_port, "2")).await;
    let accepted = f
        .runs
        .start(&f.alice, start("group", vec![good.clone(), bad]))
        .await
        .unwrap();
    let good_id = accepted.members[0].run_id.clone().unwrap();
    let bad_id = accepted.members[1].run_id.clone().unwrap();
    online(&f, &good_id).await;
    assert_eq!(
        f.finished(&f.alice, &bad_id).await.outcome,
        Some(RunOutcome::Failed)
    );
    assert_ne!(
        f.runs
            .get(&f.alice, good_id.clone())
            .await
            .unwrap()
            .lifecycle,
        RunLifecycle::Finished
    );
    f.runs
        .stop(&f.alice, stop("stop-good", &[good]))
        .await
        .unwrap();
    f.finished(&f.alice, &good_id).await;
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn concurrent_users_can_only_reserve_one_overlapping_phone_and_logout_keeps_running() {
    let (port, _, server) = serving().await;
    let f = Fixture::new(Default::default()).await;
    let a = f.project(&f.alice, "A", config(port, "0001")).await;
    let b = f.project(&f.bob, "B", config(port, "000000000001")).await;
    let (a, b) = tokio::join!(
        f.runs.start(&f.alice, start("race", vec![a])),
        f.runs.start(&f.bob, start("race", vec![b]))
    );
    assert_eq!(u8::from(a.is_ok()) + u8::from(b.is_ok()), 1);
    let (user, accepted) = if let Ok(a) = a {
        (&f.alice, a)
    } else {
        (&f.bob, b.unwrap())
    };
    let id = accepted.members[0].run_id.clone().unwrap();
    f.accounts.logout(user).await.unwrap();
    assert_eq!(
        f.runs.get(user, id.clone()).await.unwrap_err().category,
        ErrorCategory::Authentication
    );
    let fresh = f
        .accounts
        .authenticate(
            &f.accounts
                .login(&user.user().username, "test-password")
                .await
                .unwrap()
                .token,
        )
        .await
        .unwrap();
    assert_ne!(
        f.runs.get(&fresh, id).await.unwrap().lifecycle,
        RunLifecycle::Finished
    );
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn durable_completion_releases_reservations_before_finalizer_notification_is_scheduled() {
    let (port, count, server) = serving().await;
    let f = Fixture::new(HostLimits {
        active_tasks: 1,
        terminals: 1,
        ..Default::default()
    })
    .await;
    let project = f
        .project(&f.alice, "immediate restart", config(port, "1"))
        .await;
    let first = f
        .runs
        .start(&f.alice, start("first", vec![project.clone()]))
        .await
        .unwrap();
    let id = first.members[0].run_id.as_ref().unwrap();
    online(&f, id).await;
    let gate = Arc::new(TestGate::default());
    *f.runs.finalized_gate.lock().unwrap() = Some(gate.clone());
    f.runs
        .stop(&f.alice, stop("stop-first", std::slice::from_ref(&project)))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(5), gate.entered.acquire())
        .await
        .unwrap()
        .unwrap()
        .forget();
    assert_eq!(
        f.finished(&f.alice, id).await.lifecycle,
        RunLifecycle::Finished
    );
    // The finalizer is still blocked after the durable commit. Both the sole
    // capacity slot and exact same phone must already be available.
    let second = f
        .runs
        .start(&f.alice, start("second", vec![project.clone()]))
        .await
        .unwrap();
    assert_ne!(second.members[0].run_id.as_ref().unwrap(), id);
    gate.release.add_permits(1);
    online(&f, second.members[0].run_id.as_ref().unwrap()).await;
    assert_eq!(count.load(Ordering::Relaxed), 2);
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn health_and_failure_policy_are_separate_from_lifecycle_and_other_projects() {
    let (port, _, server) = serving().await;
    let unavailable = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let bad_port = unavailable.local_addr().unwrap().port();
    drop(unavailable);
    let f = Fixture::new(Default::default()).await;
    let mut mixed = config(port, "1");
    let mut bad = mixed.profile.groups[0].clone();
    bad.name = Some("unavailable".into());
    bad.range.start = PhoneNumber::new("2").unwrap();
    bad.range.end = PhoneNumber::new("2").unwrap();
    bad.server = Some(serde_json::from_value(json!({"port":bad_port})).unwrap());
    mixed.profile.groups.push(bad);
    let continuing = f.project(&f.alice, "mixed", mixed.clone()).await;
    let independent = f.project(&f.alice, "independent", config(port, "10")).await;
    let group = f
        .runs
        .start(
            &f.alice,
            start("both", vec![continuing.clone(), independent.clone()]),
        )
        .await
        .unwrap();
    let a = group.members[0].run_id.clone().unwrap();
    let b = group.members[1].run_id.clone().unwrap();
    online(&f, &a).await;
    online(&f, &b).await;
    tokio::time::sleep(Duration::from_millis(350)).await;
    let monitor = f.runs.monitor(&f.alice, a.clone()).await.unwrap();
    assert_eq!(monitor.run.lifecycle, RunLifecycle::Running);
    assert_eq!(monitor.run.health.state, HealthState::Degraded);
    assert!(monitor.run.health.last_sent_at.is_some());
    assert!(monitor.run.health.last_received_at.is_some());
    // Packet durability is reported for this run only, after its own seal is
    // indexed. Another project's control transaction is not packet evidence.
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            if f.runs
                .get(&f.alice, a.clone())
                .await
                .unwrap()
                .health
                .last_persisted_at
                .is_some()
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    mixed.execution.failure = ProjectFailurePolicy::StopProject;
    f.projects
        .save(
            &f.alice,
            continuing.project_id.clone(),
            1,
            "new policy".into(),
            "".into(),
            mixed,
        )
        .await
        .unwrap();
    assert_ne!(
        f.runs.get(&f.alice, a.clone()).await.unwrap().lifecycle,
        RunLifecycle::Finished
    );
    f.runs
        .stop(&f.alice, stop("stop-a", std::slice::from_ref(&continuing)))
        .await
        .unwrap();
    f.finished(&f.alice, &a).await;
    let changed = ProjectSelection {
        revision: 2,
        ..continuing.clone()
    };
    let group = f
        .runs
        .start(&f.alice, start("new-policy", vec![changed.clone()]))
        .await
        .unwrap();
    let new_id = group.members[0].run_id.clone().unwrap();
    assert_eq!(
        f.finished(&f.alice, &new_id).await.outcome,
        Some(RunOutcome::Failed)
    );
    assert_ne!(
        f.runs.get(&f.alice, b.clone()).await.unwrap().lifecycle,
        RunLifecycle::Finished
    );
    // Group stopping accepts already stopped members and only affects selection.
    let stopped = f
        .runs
        .stop(&f.alice, stop("stop-selected", &[changed, independent]))
        .await
        .unwrap();
    assert_eq!(stopped.members.len(), 2);
    f.finished(&f.alice, &b).await;
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn continuous_builtin_survives_initial_outage_then_authenticates_without_restarting_scenario()
{
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    drop(listener);
    let f = Fixture::new(Default::default()).await;
    let mut input = config(address.port(), "1");
    input.execution.reconnect = ReconnectPolicy::Continuous {};
    let selected = f.project(&f.alice, "offline", input).await;
    let group = f
        .runs
        .start(&f.alice, start("offline", vec![selected]))
        .await
        .unwrap();
    let id = group.members[0].run_id.clone().unwrap();
    tokio::time::sleep(Duration::from_millis(250)).await;
    let run = f.runs.monitor(&f.alice, id.clone()).await.unwrap();
    assert_ne!(run.run.lifecycle, RunLifecycle::Finished);
    assert!(
        run.snapshot
            .pointer("/metrics/lifecycle/reconnects")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            >= 3
    );
    let (_, connections, server) = serve(TcpListener::bind(address).await.unwrap());
    online(&f, &id).await;
    let run = f.runs.monitor(&f.alice, id).await.unwrap();
    assert_eq!(
        run.snapshot.pointer("/metrics/lifecycle/registrations"),
        Some(&json!(1))
    );
    assert_eq!(connections.load(Ordering::Relaxed), 1);
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn restart_uses_accepted_snapshot_and_new_segment_while_old_request_stays_unchanged() {
    let (port, connections, server) = serving().await;
    let mut f = Fixture::new(Default::default()).await;
    let initial = config(port, "1");
    let selected = f.project(&f.alice, "recover", initial.clone()).await;
    f.projects
        .set_auto_run(&f.alice, selected.project_id.clone(), true)
        .await
        .unwrap();
    assert!(
        f.projects
            .get(&f.alice, selected.project_id.clone(), None)
            .await
            .unwrap()
            .summary
            .active_run
            .is_none()
    );
    let request = start("original", vec![selected.clone()]);
    let accepted = f.runs.start(&f.alice, request.clone()).await.unwrap();
    let old = accepted.members[0].run_id.clone().unwrap();
    online(&f, &old).await;
    let mut draft = initial.clone();
    draft.profile.server.port = 1;
    f.projects
        .save(
            &f.alice,
            selected.project_id.clone(),
            1,
            "draft B".into(),
            "".into(),
            draft,
        )
        .await
        .unwrap();
    let copied = f
        .projects
        .copy(&f.alice, selected.project_id.clone(), "copy".into())
        .await
        .unwrap();
    assert!(!copied.summary.auto_run_on_host_start);
    assert!(copied.summary.active_run.is_none());
    f.restart().await;
    let latest = f
        .projects
        .get(&f.alice, selected.project_id.clone(), None)
        .await
        .unwrap();
    assert_eq!(latest.summary.revision, 2);
    let recovered = latest.summary.active_run.unwrap();
    assert_ne!(recovered.id, old);
    assert_eq!(recovered.revision, 1);
    assert_eq!(recovered.resumed_from_run_id.as_deref(), Some(old.as_str()));
    online(&f, &recovered.id).await;
    assert_eq!(
        f.runs
            .frozen(&f.alice, recovered.id.clone())
            .await
            .unwrap()
            .profile
            .server
            .port,
        port
    );
    assert_eq!(
        f.runs.get(&f.alice, old.clone()).await.unwrap().outcome,
        Some(RunOutcome::Interrupted)
    );
    assert_eq!(
        f.runs.report(&f.alice, old.clone()).await.unwrap()["outcome"],
        "interrupted"
    );
    assert_eq!(
        f.runs.start(&f.alice, request).await.unwrap().members[0]
            .run_id
            .as_deref(),
        Some(old.as_str())
    );
    assert_eq!(connections.load(Ordering::Relaxed), 2);
    f.runs
        .stop(
            &f.alice,
            stop("manual-stop", std::slice::from_ref(&selected)),
        )
        .await
        .unwrap();
    f.finished(&f.alice, &recovered.id).await;
    f.restart().await;
    assert!(
        f.projects
            .get(&f.alice, selected.project_id.clone(), None)
            .await
            .unwrap()
            .summary
            .active_run
            .is_none()
    );
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn recovery_entry_is_explicit_and_does_not_replay_old_pending_business() {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            tokio::spawn(async move {
                peer_configured(&mut stream, true).await;
            });
        }
    });
    let mut f = Fixture::new(Default::default()).await;
    let mut input = config(port, "1");
    input.profile.scenario = "once.json".into();
    input.profile.limits.response_timeout = "1h".parse().unwrap();
    input.resources.insert("once.json".into(),json!({"formatVersion":1,"name":"once","steps":[{"id":"connect","type":"connect"},{"id":"once","type":"send","message":{"type":"heartbeat"}},{"id":"pending","type":"wait","request":"once","timeout":"1h"}]}).to_string());
    input.execution.recovery = crate::RecoveryEntry::Disabled {};
    let selected = f.project(&f.alice, "custom", input.clone()).await;
    let recovery_error = f
        .projects
        .set_auto_run(&f.alice, selected.project_id.clone(), true)
        .await
        .unwrap_err();
    assert_eq!(
        recovery_error.code.as_deref(),
        Some("project.recoveryRequired")
    );
    input.execution.recovery = crate::RecoveryEntry::Scenario {
        reference: "resume.json".into(),
    };
    input.resources.insert(
        "resume.json".into(),
        json!({"formatVersion":1,"name":"resume","steps":[{"id":"connect","type":"connect"}]})
            .to_string(),
    );
    f.projects
        .save(
            &f.alice,
            selected.project_id.clone(),
            1,
            "custom".into(),
            "".into(),
            input.clone(),
        )
        .await
        .unwrap();
    f.projects
        .set_auto_run(&f.alice, selected.project_id.clone(), true)
        .await
        .unwrap();
    let selected = ProjectSelection {
        revision: 2,
        ..selected
    };
    let group = f
        .runs
        .start(&f.alice, start("custom", vec![selected.clone()]))
        .await
        .unwrap();
    let old = group.members[0].run_id.clone().unwrap();
    tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            if f.runs
                .monitor(&f.alice, old.clone())
                .await
                .unwrap()
                .snapshot
                .pointer("/metrics/total/traffic/sentMessages")
                == Some(&json!(1))
            {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    f.restart().await;
    let active = f
        .projects
        .get(&f.alice, selected.project_id.clone(), None)
        .await
        .unwrap()
        .summary
        .active_run
        .unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    let monitor = f.runs.monitor(&f.alice, active.id.clone()).await.unwrap();
    assert_eq!(
        monitor
            .snapshot
            .pointer("/metrics/total/traffic/sentMessages"),
        Some(&json!(0))
    );
    assert!(
        monitor
            .snapshot
            .get("scenarios")
            .unwrap()
            .as_object()
            .unwrap()
            .values()
            .all(|s| s.get("completedSteps") == Some(&json!(1)))
    );
    assert_eq!(
        f.runs
            .frozen(&f.alice, active.id)
            .await
            .unwrap()
            .profile
            .scenario,
        "once.json"
    );
    // A recovery scene cannot read variables/requests extracted in the old run.
    input.resources.insert("resume.json".into(),json!({"formatVersion":1,"name":"invalid","steps":[{"id":"old","type":"wait","request":"once","timeout":"1s"}]}).to_string());
    assert!(
        f.projects
            .save(
                &f.alice,
                selected.project_id.clone(),
                2,
                "bad".into(),
                "".into(),
                input
            )
            .await
            .is_err()
    );
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn finite_recovery_keeps_absolute_deadline_and_expired_intents_never_launch() {
    let (port, connections, server) = serving().await;
    let mut f = Fixture::new(Default::default()).await;
    let mut input = config(port, "1");
    input.execution.duration = RunDurationPolicy::Finite {
        duration: "2s".parse().unwrap(),
    };
    let selected = f.project(&f.alice, "finite", input).await;
    f.projects
        .set_auto_run(&f.alice, selected.project_id.clone(), true)
        .await
        .unwrap();
    let accepted = f
        .runs
        .start(&f.alice, start("finite", vec![selected.clone()]))
        .await
        .unwrap();
    let old = accepted.members[0].run_id.clone().unwrap();
    online(&f, &old).await;
    let deadline = f.runs.get(&f.alice, old).await.unwrap().deadline_at;
    f.restart().await;
    let active = f
        .projects
        .get(&f.alice, selected.project_id.clone(), None)
        .await
        .unwrap()
        .summary
        .active_run
        .unwrap();
    assert_eq!(active.deadline_at, deadline);
    let finished = f.finished(&f.alice, &active.id).await;
    assert_eq!(finished.outcome, Some(RunOutcome::Passed));
    assert_eq!(connections.load(Ordering::Relaxed), 2);
    let input = config(port, "2");
    let expired = f.project(&f.alice, "expired", input).await;
    f.projects
        .set_auto_run(&f.alice, expired.project_id.clone(), true)
        .await
        .unwrap();
    f.runs
        .start(&f.alice, start("expired", vec![expired.clone()]))
        .await
        .unwrap();
    f.runs.shutdown().await.unwrap();
    let owner = f.alice.id().to_owned();
    let project = expired.project_id.clone();
    f.db.transaction(move |tx| {
        tx.execute(
            "UPDATE runs SET deadline_at='2000-01-01T00:00:00Z' WHERE user_id=?1 AND project_id=?2",
            params![owner, project],
        )
        .map_err(io_error)?;
        Ok(())
    })
    .await
    .unwrap();
    f.db.shutdown().await.unwrap();
    f.reopen().await;
    assert!(
        f.projects
            .get(&f.alice, expired.project_id, None)
            .await
            .unwrap()
            .summary
            .active_run
            .is_none()
    );
    let count = connections.load(Ordering::Relaxed);
    tokio::time::sleep(Duration::from_millis(30)).await;
    assert_eq!(connections.load(Ordering::Relaxed), count);
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn auto_run_switch_does_not_create_intent_or_stop_live_endpoints() {
    let (port, connections, server) = serving().await;
    let mut f = Fixture::new(Default::default()).await;
    assert!(
        matches!(ProjectRunService::open(f.projects.clone(),Default::default()).await,Err(error) if error.category==ErrorCategory::Conflict)
    );
    assert_eq!(
        f.db.shutdown().await.unwrap_err().category,
        ErrorCategory::Conflict
    );
    let idle = f.project(&f.alice, "idle", config(port, "1")).await;
    f.projects
        .set_auto_run(&f.alice, idle.project_id.clone(), true)
        .await
        .unwrap();
    assert_eq!(
        f.projects
            .intent(&f.alice, idle.project_id.clone())
            .await
            .unwrap()
            .desired_state,
        "stopped"
    );
    let selected = f.project(&f.alice, "disable", config(port, "2")).await;
    f.projects
        .set_auto_run(&f.alice, selected.project_id.clone(), true)
        .await
        .unwrap();
    let group = f
        .runs
        .start(&f.alice, start("disable", vec![selected.clone()]))
        .await
        .unwrap();
    let id = group.members[0].run_id.clone().unwrap();
    online(&f, &id).await;
    f.projects
        .set_auto_run(&f.alice, selected.project_id.clone(), false)
        .await
        .unwrap();
    assert_ne!(
        f.runs.get(&f.alice, id).await.unwrap().lifecycle,
        RunLifecycle::Finished
    );
    f.restart().await;
    assert!(
        f.projects
            .get(&f.alice, selected.project_id.clone(), None)
            .await
            .unwrap()
            .summary
            .active_run
            .is_none()
    );
    assert!(
        f.projects
            .get(&f.alice, idle.project_id.clone(), None)
            .await
            .unwrap()
            .summary
            .active_run
            .is_none()
    );
    f.projects
        .set_auto_run(&f.alice, selected.project_id.clone(), true)
        .await
        .unwrap();
    f.restart().await;
    assert_eq!(connections.load(Ordering::Relaxed), 1);
    f.projects
        .delete(&f.alice, idle.project_id.clone())
        .await
        .unwrap();
    assert_eq!(
        f.projects
            .intent(&f.alice, idle.project_id)
            .await
            .unwrap_err(),
        not_found()
    );
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn recovery_uses_shared_capacity_records_each_result_and_stop_prevents_next_restart() {
    let (port, connections, server) = serving().await;
    let mut f = Fixture::new(Default::default()).await;
    let a = f.project(&f.alice, "A", config(port, "1")).await;
    let b = f.project(&f.bob, "B", config(port, "2")).await;
    f.projects
        .set_auto_run(&f.alice, a.project_id.clone(), true)
        .await
        .unwrap();
    f.projects
        .set_auto_run(&f.bob, b.project_id.clone(), true)
        .await
        .unwrap();
    f.runs
        .start(&f.alice, start("a", vec![a.clone()]))
        .await
        .unwrap();
    f.runs
        .start(&f.bob, start("b", vec![b.clone()]))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(50)).await;
    f.limits.terminals = 1;
    f.restart().await;
    let a_state = f
        .projects
        .intent(&f.alice, a.project_id.clone())
        .await
        .unwrap();
    let b_state = f
        .projects
        .intent(&f.bob, b.project_id.clone())
        .await
        .unwrap();
    let states = [
        a_state.recovery_result.as_ref().unwrap()["status"]
            .as_str()
            .unwrap(),
        b_state.recovery_result.as_ref().unwrap()["status"]
            .as_str()
            .unwrap(),
    ];
    assert_eq!(states.iter().filter(|s| **s == "running").count(), 1);
    assert_eq!(states.iter().filter(|s| **s == "failed").count(), 1);
    let failed = if states[0] == "failed" {
        &a_state
    } else {
        &b_state
    };
    let error = &failed.recovery_result.as_ref().unwrap()["error"];
    assert_eq!(error["code"], "project.terminalCapacity");
    assert_eq!(error["messageParams"]["available"], "0");
    let (failed_user, failed_project) = if states[0] == "failed" {
        (&f.alice, &a)
    } else {
        (&f.bob, &b)
    };
    f.runs
        .stop(
            failed_user,
            stop("stop-failed", std::slice::from_ref(failed_project)),
        )
        .await
        .unwrap();
    let before = connections.load(Ordering::Relaxed);
    tokio::time::sleep(Duration::from_millis(350)).await;
    assert!(connections.load(Ordering::Relaxed) <= before + 1);
    f.limits.terminals = 2;
    f.restart().await;
    assert_eq!(
        u8::from(
            f.projects
                .get(&f.alice, a.project_id, None)
                .await
                .unwrap()
                .summary
                .active_run
                .is_some()
        ) + u8::from(
            f.projects
                .get(&f.bob, b.project_id, None)
                .await
                .unwrap()
                .summary
                .active_run
                .is_some()
        ),
        1
    );
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn manual_interactions_match_replies_keep_negative_ack_and_report_timeout() {
    for (silent, result_code, expected) in [
        (false, 0, "success"),
        (false, 1, "failed"),
        (true, 0, "timeout"),
    ] {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = tokio::spawn(async move {
            let (mut stream, _) = listener.accept().await.unwrap();
            peer_reply(&mut stream, silent, result_code).await;
        });
        let f = Fixture::new(HostLimits::default()).await;
        let mut legacy = json!(config(port, "00000000000000000001"));
        legacy["profile"]["groups"][0]["version"] = json!("2019");
        // Old settings must never start HTTP, prevent preflight, or fail the run.
        legacy["reference"] = json!({"enabled":true,"baseUrl":"http://127.0.0.1:1", "comparison":{"enabled":true,"required":true}});
        let config: ProjectConfig = serde_json::from_value(legacy).unwrap();
        assert!(json!(config).get("reference").is_none());
        let p = f.project(&f.alice, "generic", config).await;
        let group = f
            .runs
            .start(&f.alice, start("manual", vec![p.clone()]))
            .await
            .unwrap();
        let id = group.members[0].run_id.as_ref().unwrap();
        online(&f, id).await;
        let monitor = f.runs.monitor(&f.alice, id.clone()).await.unwrap();
        let terminal = monitor.snapshot["terminals"][0]["id"]
            .as_str()
            .unwrap()
            .to_owned();
        assert!(
            f.runs
                .interact(
                    &f.bob,
                    id.clone(),
                    terminal.clone(),
                    Some(MessageBody::Heartbeat),
                    None
                )
                .await
                .is_err()
        );
        let saturated = f.runs.interaction_slots.acquire_many(16).await.unwrap();
        assert_eq!(
            f.runs
                .interact(
                    &f.alice,
                    id.clone(),
                    terminal.clone(),
                    Some(MessageBody::Heartbeat),
                    None
                )
                .await
                .unwrap_err()
                .category,
            ErrorCategory::Capacity
        );
        drop(saturated);
        let no_reply = f
            .runs
            .interact(
                &f.alice,
                id.clone(),
                terminal.clone(),
                Some(MessageBody::TerminalAck(CommonAck {
                    reply_serial_number: 1,
                    reply_message_id: 0x8201,
                    result: 0,
                })),
                None,
            )
            .await
            .unwrap();
        assert_eq!(no_reply["state"], "sent");
        assert_eq!(no_reply["responseExpected"], false);
        let (a, b) = tokio::join!(
            f.runs.interact(
                &f.alice,
                id.clone(),
                terminal.clone(),
                Some(MessageBody::Heartbeat),
                None
            ),
            f.runs.interact(
                &f.alice,
                id.clone(),
                terminal.clone(),
                Some(MessageBody::Heartbeat),
                None
            )
        );
        let (a, b) = (a.unwrap(), b.unwrap());
        assert_ne!(a["requestId"], b["requestId"]);
        assert_ne!(a["serialNumber"], b["serialNumber"]);
        for reply in [&a, &b] {
            assert_eq!(reply["state"], expected);
            if !silent {
                assert_eq!(
                    reply["serialNumber"],
                    reply["response"]["originalSerialNumber"]
                );
                assert_eq!(reply["response"]["body"]["data"]["result"], result_code);
            }
        }
        let raw = encode_message(
            &FrameHeader::new(
                ProtocolVersion::V2019,
                2,
                PhoneNumber::new("00000000000000000001").unwrap(),
                60000,
            ),
            &MessageBody::Heartbeat,
            1023,
        )
        .unwrap()
        .concat();
        let sent = f
            .runs
            .interact(
                &f.alice,
                id.clone(),
                terminal.clone(),
                None,
                Some(HexBytes::from(raw.clone())),
            )
            .await
            .unwrap();
        assert_eq!(sent["state"], "sent");
        assert_eq!(sent["raw"], true);
        assert_eq!(sent["wireBytes"], raw.len());
        assert!(sent.get("response").is_none());
        if silent {
            let (reply, _) = tokio::join!(
                f.runs.interact(
                    &f.alice,
                    id.clone(),
                    terminal.clone(),
                    Some(MessageBody::Heartbeat),
                    None
                ),
                async {
                    tokio::time::sleep(Duration::from_millis(10)).await;
                    f.runs
                        .stop(&f.alice, stop("stop", &[p.clone()]))
                        .await
                        .unwrap();
                }
            );
            assert_eq!(reply.unwrap()["state"], "cancelled");
        } else {
            f.runs
                .stop(&f.alice, stop("stop", &[p.clone()]))
                .await
                .unwrap();
        }
        f.finished(&f.alice, id).await;
        let page = f
            .runs
            .packets(
                &f.alice,
                id.clone(),
                crate::PacketQuery {
                    terminal_id: Some(terminal.clone()),
                    from: None,
                    until: None,
                    before: None,
                    limit: 100,
                },
            )
            .await
            .unwrap();
        // Provenance survives the packet summary projection and finalization.
        for reply in [&no_reply, &a, &b] {
            let request = reply["requestId"].as_str().unwrap();
            let sent = page
                .entries
                .iter()
                .find(|e| e.direction == "send" && e.request_id.as_deref() == Some(request))
                .unwrap();
            assert_eq!(sent.detail, json!({"origin":"manual"}));
            let received = page
                .entries
                .iter()
                .filter(|e| e.direction == "receive" && e.request_id.as_deref() == Some(request))
                .collect::<Vec<_>>();
            let expects_reply = reply["response"].is_object();
            assert_eq!(received.len(), usize::from(expects_reply));
            assert!(
                received
                    .iter()
                    .all(|e| e.detail == json!({"origin":"manual"}))
            );
        }
        assert!(
            page.entries
                .iter()
                .any(|e| e.direction == "send" && e.detail.is_null())
        );
        assert!(
            page.entries
                .iter()
                .filter(|e| e.direction == "receive" && e.request_id.is_none())
                .all(|e| e.detail.is_null())
        );
        let mut raw_found = false;
        for entry in page
            .entries
            .iter()
            .filter(|e| e.direction == "send" && e.detail["origin"] == "manual")
        {
            if let crate::PacketBody::Available { entry: full } = f
                .runs
                .packet(&f.alice, id.clone(), entry.id.clone())
                .await
                .unwrap()
            {
                if full.detail["serial"].is_null() {
                    assert_eq!(full.detail["frames"], json!([HexBytes::from(raw.clone())]));
                    raw_found = true;
                }
            }
        }
        assert!(raw_found);
        f.close().await;
        server.abort();
    }
}

#[tokio::test]
async fn execution_limit_does_not_truncate_or_block_project_roundtrips() {
    let (port, connections, server) = serving().await;
    let f = Fixture::new(HostLimits {
        terminals: 100,
        ..Default::default()
    })
    .await;
    let mut large = config(port, "10000");
    large.profile.groups[0].range.end = PhoneNumber::new("19999").unwrap();
    large.profile.groups[0].count = 101;
    let mut p = f.project(&f.alice, "large", large.clone()).await;
    f.projects
        .save(
            &f.alice,
            p.project_id.clone(),
            1,
            "edited".into(),
            "".into(),
            large,
        )
        .await
        .unwrap();
    p.revision = 2;
    let export = f
        .projects
        .export_project(&f.alice, p.project_id.clone())
        .await
        .unwrap();
    let imported = f
        .projects
        .import_document(
            &f.alice,
            crate::ProjectImportRequest {
                name: "copy".into(),
                content: json!(export.document).to_string(),
                resources: Default::default(),
                profile: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(
        imported.project.revision.config.profile.groups[0].count,
        101
    );
    let preview = f.runs.preview(&f.alice, vec![p.clone()]).await.unwrap_err();
    let error = f
        .runs
        .start(&f.alice, start("large", vec![p]))
        .await
        .unwrap_err();
    assert_eq!(preview, error);
    assert_eq!(error.code.as_deref(), Some("project.terminalCapacity"));
    assert_eq!(error.message_params["requested"], "101");
    assert_eq!(error.message_params["available"], "100");
    assert_eq!(connections.load(Ordering::Relaxed), 0);
    f.close().await;
    server.abort();
}

#[tokio::test]
async fn preview_and_start_share_terminal_slots_across_accounts_and_projects() {
    let (port, _, server) = serving().await;
    let f = Fixture::new(HostLimits {
        terminals: 2,
        ..Default::default()
    })
    .await;
    let a = f.project(&f.alice, "private", config(port, "1")).await;
    let b = f.project(&f.bob, "one", config(port, "2")).await;
    let mut udp = config(port, "3");
    udp.profile.server.transport = jt808_scenario::Transport::Udp;
    let c = f.project(&f.bob, "two", udp).await;
    let pair = vec![b, c];
    f.runs.preview(&f.bob, pair.clone()).await.unwrap();
    let started = f
        .runs
        .start(&f.alice, start("a", vec![a.clone()]))
        .await
        .unwrap();
    let preview = f.runs.preview(&f.bob, pair.clone()).await.unwrap_err();
    let error = f
        .runs
        .start(&f.bob, start("pair", pair.clone()))
        .await
        .unwrap_err();
    assert_eq!(preview, error);
    assert_eq!(error.category, ErrorCategory::Capacity);
    assert_eq!(
        json!(error.message_params),
        json!({"requested":"2","available":"1","limit":"2"})
    );
    assert!(!error.message.contains(f.alice.id()));
    assert!(!error.message.contains(&a.project_id));
    f.runs.stop(&f.alice, stop("stop", &[a])).await.unwrap();
    f.finished(&f.alice, started.members[0].run_id.as_deref().unwrap())
        .await;
    assert_eq!(
        f.runs
            .start(&f.bob, start("retry", pair))
            .await
            .unwrap()
            .members
            .len(),
        2
    );
    f.close().await;
    server.abort();
}
