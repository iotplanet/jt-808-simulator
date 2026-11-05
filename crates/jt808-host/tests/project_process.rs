//! Real host process recovery; independent of HTTP, a browser, or native UI.
use jt808_host::*;
use jt808_protocol::*;
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

struct ChildHost(Option<Child>);
impl Drop for ChildHost {
    fn drop(&mut self) {
        if let Some(child) = &mut self.0 {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
impl ChildHost {
    fn spawn(root: &Path) -> Self {
        let _ = std::fs::remove_file(root.join("child-ready"));
        let _ = std::fs::remove_file(root.join("child-stop"));
        Self(Some(
            Command::new(std::env::current_exe().unwrap())
                .args([
                    "--exact",
                    "project_runtime_child",
                    "--ignored",
                    "--nocapture",
                ])
                .env("JT808_PROJECT_PROCESS_ROOT", root)
                .stdout(Stdio::null())
                .stderr(Stdio::inherit())
                .spawn()
                .unwrap(),
        ))
    }
    async fn ready(&mut self, root: &Path) {
        tokio::time::timeout(Duration::from_secs(15), async {
            loop {
                assert!(
                    self.0.as_mut().unwrap().try_wait().unwrap().is_none(),
                    "child exited before ready"
                );
                if root.join("child-ready").exists() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
    }
    async fn stop(mut self, root: &Path, kill: bool) {
        if kill {
            self.0.as_mut().unwrap().kill().unwrap();
        } else {
            std::fs::write(root.join("child-stop"), b"stop").unwrap();
        }
        tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if let Some(status) = self.0.as_mut().unwrap().try_wait().unwrap() {
                    if !kill {
                        assert!(status.success());
                    }
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .unwrap();
        self.0.take();
    }
}
fn config(port: u16, phone: &str) -> ProjectConfig {
    serde_json::from_value(json!({"profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"scenario":"builtin:register-location","duration":"60s","rampUp":"0s","groups":[{"version":"2013","range":{"start":phone,"end":phone},"count":1}],"limits":{"responseTimeout":"1s","connectTimeout":"1s","shutdownGrace":"100ms","initialBackoff":"20ms","maxBackoff":"100ms"}},"resources":{},"execution":{"duration":{"mode":"continuous"},"reconnect":{"mode":"continuous"},"failure":"continue","recovery":{"source":"builtin"}},"retention":{},"reference":null})).unwrap()
}
async fn registered(registrations: &Arc<Mutex<BTreeMap<String, u64>>>, expected: [u64; 3]) {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let ready = {
                let counts = registrations.lock().unwrap();
                ["1", "2", "3"]
                    .into_iter()
                    .enumerate()
                    .all(|(i, phone)| counts.get(phone).copied().unwrap_or(0) == expected[i])
            };
            if ready {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
}
async fn no_endpoints(active: &Arc<AtomicU64>) {
    tokio::time::timeout(Duration::from_secs(5), async {
        while active.load(Ordering::Relaxed) > 0 {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
}
struct EndpointCount(Arc<AtomicU64>);
impl Drop for EndpointCount {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}
async fn peer(
    mut stream: TcpStream,
    registrations: Arc<Mutex<BTreeMap<String, u64>>>,
    active: Arc<AtomicU64>,
) {
    active.fetch_add(1, Ordering::Relaxed);
    let _guard = EndpointCount(active);
    let mut decoder = FrameDecoder::new(DecodeOptions::default()).unwrap();
    let mut buffer = [0; 8192];
    loop {
        let Ok(count) = stream.read(&mut buffer).await else {
            return;
        };
        if count == 0 {
            return;
        }
        for frame in decoder.push(&buffer[..count]) {
            let frame = frame.unwrap();
            let header = frame.header.header;
            let body = if header.message_id == 0x100 {
                *registrations
                    .lock()
                    .unwrap()
                    .entry(header.phone_number.logical().trim_start_matches('0').into())
                    .or_default() += 1;
                MessageBody::RegistrationAck(RegistrationAck {
                    reply_serial_number: header.serial_number,
                    result: 0,
                    authentication_code: Some("test".into()),
                })
            } else {
                MessageBody::PlatformAck(CommonAck {
                    reply_serial_number: header.serial_number,
                    reply_message_id: header.message_id,
                    result: 0,
                })
            };
            let bytes = encode_message(
                &FrameHeader::new(
                    header.version.unwrap_or(ProtocolVersion::V2013),
                    body.message_id(),
                    header.phone_number,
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
fn read_only(root: &Path) -> rusqlite::Connection {
    rusqlite::Connection::open_with_flags(
        root.join("workspace.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap()
}

#[tokio::test]
async fn separate_host_process_recovers_without_sessions_and_keeps_disabled_project_stopped() {
    let root = std::env::temp_dir().join(format!(
        "jt808-project-process-{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap()
    ));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let registrations = Arc::new(Mutex::new(BTreeMap::new()));
    let active = Arc::new(AtomicU64::new(0));
    let records = registrations.clone();
    let endpoints = active.clone();
    let server = tokio::spawn(async move {
        loop {
            let (stream, _) = listener.accept().await.unwrap();
            tokio::spawn(peer(stream, records.clone(), endpoints.clone()));
        }
    });
    let db = WorkspaceDatabase::open(&root, Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    accounts.register("alice", "test-password").await.unwrap();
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
    let projects = ProjectService::new(&accounts, 1000);
    let runs = ProjectRunService::open(projects.clone(), Default::default())
        .await
        .unwrap();
    let mut selected = Vec::new();
    for (phone, enabled) in [("1", true), ("2", true), ("3", false)] {
        let project = projects
            .create(
                &alice,
                format!("project-{phone}"),
                "".into(),
                config(port, phone),
            )
            .await
            .unwrap();
        if enabled {
            projects
                .set_auto_run(&alice, project.summary.id.clone(), true)
                .await
                .unwrap();
        }
        selected.push(ProjectSelection {
            project_id: project.summary.id,
            revision: 1,
        });
    }
    let accepted = runs
        .start(
            &alice,
            StartProjectsRequest {
                control_epoch: "0".into(),
                request_id: "process-start".into(),
                projects: selected.clone(),
            },
        )
        .await
        .unwrap();
    registered(&registrations, [1, 1, 1]).await;
    accounts.logout(&alice).await.unwrap();
    runs.shutdown().await.unwrap();
    db.shutdown().await.unwrap();
    no_endpoints(&active).await;
    let mut previous = accepted
        .members
        .iter()
        .map(|m| m.run_id.clone().unwrap())
        .collect::<Vec<_>>();
    for cycle in 0..2 {
        let mut child = ChildHost::spawn(&root);
        child.ready(&root).await;
        registered(&registrations, [cycle + 2, cycle + 2, 1]).await;
        assert_eq!(active.load(Ordering::Relaxed), 2);
        let connection = read_only(&root);
        assert_eq!(
            connection
                .query_row("SELECT count(*) FROM sessions", [], |r| r.get::<_, u32>(0))
                .unwrap(),
            0
        );
        for (index, project) in selected.iter().enumerate() {
            let current:Option<(String,Option<String>)>=connection.query_row("SELECT id,resumed_from_run_id FROM runs WHERE project_id=?1 AND endpoints_released=0",rusqlite::params![project.project_id],|r|Ok((r.get(0)?,r.get(1)?))).optional().unwrap();
            if index == 2 {
                assert!(current.is_none());
                continue;
            }
            let (id, parent) = current.unwrap();
            assert_eq!(parent.as_deref(), Some(previous[index].as_str()));
            assert_ne!(id, previous[index]);
            previous[index] = id;
        }
        let original: String = connection
            .query_row(
                "SELECT result_json FROM control_requests WHERE request_id='process-start'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let original: Value = serde_json::from_str(&original).unwrap();
        assert_eq!(original["group"], json!(accepted));
        drop(connection);
        // First round is an actual abrupt process exit; the next process must
        // recover new linked segments and no duplicate or disabled endpoints.
        child.stop(&root, cycle == 0).await;
        no_endpoints(&active).await;
    }
    let connection = read_only(&root);
    assert_eq!(
        connection
            .query_row(
                "SELECT count(*) FROM runs WHERE endpoints_released=0",
                [],
                |r| r.get::<_, u32>(0)
            )
            .unwrap(),
        0
    );
    drop(connection);
    server.abort();
    std::fs::remove_dir_all(root).unwrap();
}

use rusqlite::OptionalExtension;
#[tokio::test]
#[ignore = "spawned by the process recovery test with an isolated directory"]
async fn project_runtime_child() {
    let root = PathBuf::from(std::env::var_os("JT808_PROJECT_PROCESS_ROOT").unwrap());
    let db = WorkspaceDatabase::open(&root, Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(
        db.clone(),
        AccountOptions {
            registration_open: false,
            ..Default::default()
        },
    )
    .await
    .unwrap();
    // Deliberately no register/login/authenticate call in this host process.
    let projects = ProjectService::new(&accounts, 1000);
    let runs = ProjectRunService::open(projects, Default::default())
        .await
        .unwrap();
    std::fs::write(
        root.join("child-ready"),
        b"ready without authenticated sessions",
    )
    .unwrap();
    loop {
        if root.join("child-stop").exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    runs.shutdown().await.unwrap();
    db.shutdown().await.unwrap();
}
