//! Test binaries only: a parent kills an isolated child at a durable boundary.
//! These rendezvous points and their environment handling do not exist in apps.
use crate::*;
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::Duration,
};

pub(crate) fn selected(stage: &str) -> bool {
    std::env::var("JT808_TEST_CRASH_STAGE").as_deref() == Ok(stage)
}
pub(crate) fn pause(stage: &str) {
    if !selected(stage) {
        return;
    }
    let root = PathBuf::from(std::env::var_os("JT808_TEST_CRASH_ROOT").unwrap());
    let marker = root.join("crash-marker.json");
    crate::storage::atomic_write(
        &marker,
        json!({"pid":std::process::id(),"stage":stage})
            .to_string()
            .as_bytes(),
    )
    .unwrap();
    loop {
        std::thread::park();
    }
}
struct Process(Child);
impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
async fn killed_at(root: &Path, stage: &str, port: u16) {
    let mut process = Process(
        Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "process_crash_tests::crash_child",
                "--ignored",
                "--nocapture",
            ])
            .env("JT808_TEST_CRASH_ROOT", root)
            .env("JT808_TEST_CRASH_STAGE", stage)
            .env("JT808_TEST_CRASH_PORT", port.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .unwrap(),
    );
    tokio::time::timeout(Duration::from_secs(20), async {
        while !root.join("crash-marker.json").exists() {
            assert!(
                process.0.try_wait().unwrap().is_none(),
                "child exited before {stage}"
            );
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    let marker: Value =
        serde_json::from_slice(&std::fs::read(root.join("crash-marker.json")).unwrap()).unwrap();
    assert_eq!(marker["pid"], process.0.id());
    assert_eq!(marker["stage"], stage);
    process.0.kill().unwrap();
    assert!(!process.0.wait().unwrap().success());
}
async fn account(root: &Path) -> (WorkspaceDatabase, AccountService, AuthenticatedUser) {
    let db = WorkspaceDatabase::open(root, Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    let user = accounts
        .authenticate(
            &accounts
                .login("alice", "test-password")
                .await
                .unwrap()
                .token,
        )
        .await
        .unwrap();
    (db, accounts, user)
}
fn read_only(root: &Path) -> rusqlite::Connection {
    rusqlite::Connection::open_with_flags(
        root.join("workspace.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap()
}
fn config(port: u16) -> ProjectConfig {
    serde_json::from_value(json!({"profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":port},"scenario":"builtin:register-location","duration":"60s","rampUp":"0s","groups":[{"version":"2019","range":{"start":"00000000000000000001","end":"00000000000000000001"},"count":1}],"limits":{"responseTimeout":"60s","shutdownGrace":"10ms"}},"resources":{},"execution":{"duration":{"mode":"continuous"},"reconnect":{"mode":"continuous"},"failure":"continue","recovery":{"source":"builtin"}},"retention":{},"reference":null})).unwrap()
}

#[tokio::test]
#[ignore = "child helper; the parent terminates it at its selected boundary"]
async fn crash_child() {
    let root = PathBuf::from(std::env::var_os("JT808_TEST_CRASH_ROOT").unwrap());
    let stage = std::env::var("JT808_TEST_CRASH_STAGE").unwrap();
    let workspace = root.join("workspace");
    let db = WorkspaceDatabase::open(&workspace, Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    if stage == "backupBeforeManifest" {
        backup_workspace(&workspace, root.join("bundle-incomplete"))
            .await
            .unwrap();
    } else if stage == "restoreTransaction" {
        restore_workspace(
            root.join("bundle-complete"),
            root.join("restore-incomplete"),
        )
        .await
        .unwrap();
    } else if stage.starts_with("migration") {
        let user = accounts
            .authenticate(
                &accounts
                    .login("alice", "test-password")
                    .await
                    .unwrap()
                    .token,
            )
            .await
            .unwrap();
        LegacyMigrationService::local(&accounts)
            .await
            .unwrap()
            .claim(&user, None)
            .await
            .unwrap();
    } else {
        accounts.register("alice", "test-password").await.unwrap();
        let user = accounts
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
        let port = std::env::var("JT808_TEST_CRASH_PORT")
            .unwrap()
            .parse()
            .unwrap();
        let project = projects
            .create(&user, "crash matrix".into(), "".into(), config(port))
            .await
            .unwrap();
        let id = project.summary.id;
        projects
            .set_auto_run(&user, id.clone(), true)
            .await
            .unwrap();
        let runs = ProjectRunService::open(projects, Default::default())
            .await
            .unwrap();
        let start = StartProjectsRequest {
            control_epoch: "0".into(),
            request_id: "start-original".into(),
            projects: vec![ProjectSelection {
                project_id: id.clone(),
                revision: 1,
            }],
        };
        let accepted = runs.start(&user, start.clone()).await.unwrap();
        let run = accepted.members[0].run_id.clone().unwrap();
        tokio::time::timeout(Duration::from_secs(5),async {
            while runs.monitor(&user,run.clone()).await.unwrap().snapshot["metrics"]["total"]["traffic"]["sentMessages"].as_u64().unwrap_or(0)==0 {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await.unwrap();
        let stop = StopProjectsRequest {
            control_epoch: "0".into(),
            request_id: "stop-original".into(),
            project_ids: vec![id],
        };
        std::fs::write(
            root.join("accepted.json"),
            json!({"start":start,"accepted":accepted,"stop":stop,"runId":run}).to_string(),
        )
        .unwrap();
        runs.stop(&user, stop).await.unwrap();
        // Report publication happens on the asynchronous finalizer.
        tokio::time::sleep(Duration::from_secs(60)).await;
    }
    panic!("child reached the end without stopping at {stage}");
}

#[tokio::test]
async fn real_sigkill_after_stop_commit_and_during_report_publication_never_restores_stopped_endpoints()
 {
    use tokio::io::AsyncReadExt;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let (accepted_tx, mut accepted_rx) = tokio::sync::mpsc::unbounded_channel();
    let peer = tokio::spawn(async move {
        loop {
            let (mut stream, _) = listener.accept().await.unwrap();
            accepted_tx.send(()).unwrap();
            tokio::spawn(async move {
                let mut b = [0; 4096];
                while stream.read(&mut b).await.is_ok_and(|n| n > 0) {}
            });
        }
    });
    for stage in ["stopCommitted", "reportHalfWritten", "reportPublished"] {
        let root =
            std::env::temp_dir().join(format!("jt808-sigkill-{}", crate::storage::identity()));
        std::fs::create_dir(&root).unwrap();
        killed_at(&root, stage, port).await;
        assert!(
            accepted_rx.try_recv().is_ok(),
            "no endpoint accepted before {stage}"
        );
        assert!(
            accepted_rx.try_recv().is_err(),
            "duplicate endpoint before {stage}"
        );
        let data: Value =
            serde_json::from_slice(&std::fs::read(root.join("accepted.json")).unwrap()).unwrap();
        let workspace = root.join("workspace");
        {
            let db = read_only(&workspace);
            assert_eq!(
                db.query_row("SELECT desired_state FROM project_intents", [], |r| r
                    .get::<_, String>(0))
                    .unwrap(),
                "stopped"
            );
            assert_eq!(
                db.query_row(
                    "SELECT count(*) FROM artifact_indices WHERE kind='report'",
                    [],
                    |r| r.get::<_, u32>(0)
                )
                .unwrap(),
                0
            );
        }
        let (db, accounts, user) = account(&workspace).await;
        let projects = ProjectService::new(&accounts, 1000);
        let runs = ProjectRunService::open(projects, Default::default())
            .await
            .unwrap();
        let run = data["runId"].as_str().unwrap().to_owned();
        assert_eq!(
            runs.get(&user, run.clone()).await.unwrap().outcome,
            Some(jt808_scenario::RunOutcome::Interrupted)
        );
        assert_eq!(
            json!(
                runs.start(
                    &user,
                    serde_json::from_value(data["start"].clone()).unwrap()
                )
                .await
                .unwrap()
            ),
            data["accepted"]
        );
        let original_stop = runs
            .request_result(&user, "stop-original".into())
            .await
            .unwrap();
        assert_eq!(
            runs.stop(&user, serde_json::from_value(data["stop"].clone()).unwrap())
                .await
                .unwrap()
                .id,
            original_stop.id
        );
        let report = runs.report(&user, run.clone()).await.unwrap();
        assert_eq!(report["outcome"], "interrupted");
        assert_eq!(report["historyGap"], true);
        assert_eq!(
            std::fs::read_dir(workspace.join("reports"))
                .unwrap()
                .count(),
            1,
            "orphan/partial file remained after {stage}"
        );
        assert!(
            tokio::time::timeout(Duration::from_millis(100), accepted_rx.recv())
                .await
                .is_err(),
            "stopped project reconnected after {stage}"
        );
        runs.shutdown().await.unwrap();
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
    peer.abort();
}

#[tokio::test]
async fn real_sigkill_migration_staging_and_open_publication_transaction_retry_with_stable_identity()
 {
    for stage in [
        "migration1",
        "migration2",
        "migration3",
        "migrationTransaction",
        "migration4",
    ] {
        let root = std::env::temp_dir().join(format!(
            "jt808-migration-kill-{}",
            crate::storage::identity()
        ));
        let workspace = root.join("workspace");
        let directory = workspace.join("resources/profiles/scenarios");
        std::fs::create_dir_all(&directory).unwrap();
        let profile =
            include_bytes!("../tests/fixtures/legacy-workspace/resources/profiles/mixed.json");
        let scene = include_bytes!(
            "../tests/fixtures/legacy-workspace/resources/profiles/scenarios/exact.json"
        );
        std::fs::write(workspace.join("resources/profiles/mixed.json"), profile).unwrap();
        std::fs::write(directory.join("exact.json"), scene).unwrap();
        let db = WorkspaceDatabase::open(&workspace, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
        accounts.register("alice", "test-password").await.unwrap();
        accounts.register("bob", "test-password").await.unwrap();
        db.shutdown().await.unwrap();
        killed_at(&root, stage, 0).await;
        let (db, accounts, user) = account(&workspace).await;
        let migration = LegacyMigrationService::local(&accounts).await.unwrap();
        let projects = ProjectService::new(&accounts, 1000);
        assert_eq!(
            projects.list(&user, 0, 100).await.unwrap().len(),
            if stage == "migration4" { 1 } else { 0 }
        );
        let receipt = migration.claim(&user, None).await.unwrap();
        assert_eq!((receipt.projects, receipt.runs), (1, 0));
        assert_eq!(receipt, migration.claim(&user, None).await.unwrap());
        assert_eq!(projects.list(&user, 0, 100).await.unwrap().len(), 1);
        let bob = accounts
            .authenticate(&accounts.login("bob", "test-password").await.unwrap().token)
            .await
            .unwrap();
        assert!(projects.list(&bob, 0, 100).await.unwrap().is_empty());
        assert!(migration.claim(&bob, None).await.is_err());
        assert_eq!(
            std::fs::read(workspace.join("resources/profiles/mixed.json")).unwrap(),
            profile
        );
        assert_eq!(std::fs::read(directory.join("exact.json")).unwrap(), scene);
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[tokio::test]
async fn real_sigkill_backup_manifest_and_restore_transaction_never_publish_an_accepted_incomplete_bundle()
 {
    let root =
        std::env::temp_dir().join(format!("jt808-backup-kill-{}", crate::storage::identity()));
    std::fs::create_dir(&root).unwrap();
    let workspace = root.join("workspace");
    let db = WorkspaceDatabase::open(&workspace, Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    accounts.register("alice", "test-password").await.unwrap();
    let user = accounts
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
    let p = projects
        .create(&user, "backup".into(), "".into(), config(3927))
        .await
        .unwrap();
    projects
        .set_auto_run(&user, p.summary.id.clone(), true)
        .await
        .unwrap();
    db.shutdown().await.unwrap();
    killed_at(&root, "backupBeforeManifest", 0).await;
    assert!(!root.join("bundle-incomplete/manifest.json").exists());
    assert!(
        restore_workspace(root.join("bundle-incomplete"), root.join("must-not-exist"))
            .await
            .is_err()
    );
    assert!(!root.join("must-not-exist").exists());
    backup_workspace(&workspace, root.join("bundle-complete"))
        .await
        .unwrap();
    std::fs::remove_file(root.join("crash-marker.json")).unwrap();
    killed_at(&root, "restoreTransaction", 0).await;
    // The interrupted destination stays unusable until explicitly discarded.
    // Never overwrite it silently; the untouched source can restore elsewhere.
    assert!(
        restore_workspace(
            root.join("bundle-complete"),
            root.join("restore-incomplete")
        )
        .await
        .is_err()
    );
    let restored = root.join("restore-clean");
    restore_workspace(root.join("bundle-complete"), &restored)
        .await
        .unwrap();
    {
        let c = read_only(&workspace);
        assert_eq!(
            c.query_row("SELECT auto_run FROM projects", [], |r| r.get::<_, u32>(0))
                .unwrap(),
            1
        );
    }
    let (db, accounts, user) = account(&restored).await;
    let projects = ProjectService::new(&accounts, 1000);
    let p = projects.get(&user, p.summary.id, None).await.unwrap();
    assert!(!p.summary.auto_run_on_host_start);
    let runs = ProjectRunService::open(projects, Default::default())
        .await
        .unwrap();
    assert!(
        runs.history(&user, p.summary.id, 0, 100)
            .await
            .unwrap()
            .entries
            .is_empty()
    );
    assert_eq!(
        read_only(&restored)
            .query_row("SELECT desired_state FROM project_intents", [], |r| r
                .get::<_, String>(0))
            .unwrap(),
        "stopped"
    );
    runs.shutdown().await.unwrap();
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
