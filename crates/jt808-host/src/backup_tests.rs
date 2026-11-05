use super::*;
use crate::{
    AccountService, AuthenticatedUser, HostLimits, ProjectConfig, ProjectRunService,
    ProjectService, RunHealth, TimelineEntry,
};
use serde_json::{Value, json};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

struct Fixture {
    root: PathBuf,
    db: WorkspaceDatabase,
    accounts: AccountService,
    user: AuthenticatedUser,
    project: String,
    config: ProjectConfig,
}
impl Fixture {
    async fn new() -> Self {
        let root = std::env::temp_dir().join(format!("jt808-backup-{}", identity()));
        let db = WorkspaceDatabase::open(&root, Default::default())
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
        let config:ProjectConfig=serde_json::from_value(json!({"profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":3927},"scenario":"builtin:register-location","duration":"10s","groups":[{"version":"2019","range":{"start":"00000000015800000001","end":"00000000015800000001"},"count":1}]},"resources":{},"execution":{"duration":{"mode":"continuous"},"reconnect":{"mode":"continuous"},"failure":"continue","recovery":{"source":"builtin"}},"retention":{},"reference":null})).unwrap();
        let project = ProjectService::new(&accounts, 1000)
            .create(&user, "backup".into(), "".into(), config.clone())
            .await
            .unwrap()
            .summary
            .id;
        let owner = user.id().to_owned();
        let id = project.clone();
        let frozen = json!(config).to_string();
        db.transaction(move |tx| {
            tx.execute("UPDATE projects SET auto_run=1 WHERE id=?1",params![id]).map_err(io_error)?;
            tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at,checkpoint_json) VALUES ('active',?1,?2,1,'accepted-original','running',?3,?4,?5,?5,?6)",params![owner,id,json!(RunHealth::default()).to_string(),frozen,timestamp(),json!({"metrics":{"total":{"traffic":{"sentMessages":37}}}}).to_string()]).map_err(io_error)?;
            tx.execute("UPDATE project_intents SET desired_state='running',accepted_run_id='active' WHERE project_id=?1",params![id]).map_err(io_error)?;Ok(())
        }).await.unwrap();
        Self {
            root,
            db,
            accounts,
            user,
            project,
            config,
        }
    }
    async fn packets(&self, n: u32, budget: u64) {
        let mut retention = self.config.retention.clone();
        retention.recent_bytes = budget;
        let journal = crate::packet_journal::PacketJournal::open(
            self.db.clone(),
            self.user.id().into(),
            self.project.clone(),
            "active".into(),
            retention,
        )
        .unwrap();
        for i in 0..8 {
            journal.append(event(n * 10 + i));
        }
        journal.close().await.unwrap();
    }
    async fn close(self) {
        self.db.shutdown().await.unwrap();
        fs::remove_dir_all(self.root).unwrap();
    }
}
fn event(n: u32) -> TimelineEntry {
    TimelineEntry {
        id: format!("e-{n}"),
        task_id: "active".into(),
        source: "terminal".into(),
        terminal_id: Some("00000000015800000001".into()),
        message_id: Some(0x200),
        direction: "send".into(),
        status: "sent".into(),
        timestamp: timestamp(),
        request_id: None,
        detail: json!({"frame":"7e00007e","number":n}),
    }
}

#[tokio::test]
async fn pinned_online_backup_survives_rotation_and_restore_has_an_explicit_boundary() {
    let f = Fixture::new().await;
    f.packets(0, 1024 * 1024).await;
    let bundle = f
        .root
        .with_file_name(format!("backup-bundle-{}", identity()));
    let restored = f
        .root
        .with_file_name(format!("backup-restored-{}", identity()));
    let guard = f.db.artifact_files().write_owned().await;
    let (pins, manifest) = pin_snapshot(&f.root, &bundle).unwrap();
    drop(guard);
    assert!(
        manifest
            .files
            .iter()
            .any(|file| file.relative_path.starts_with("packets/") && file.included)
    );
    // Delete the originals and change the live revision after the snapshot.
    // Inode pins preserve the precise file set while source writes continue.
    f.db.transaction(|tx| {
        tx.execute(
            "INSERT INTO gc_files SELECT relative_path,?1 FROM artifact_indices",
            [timestamp()],
        )
        .map_err(io_error)?;
        tx.execute("DELETE FROM artifact_indices", [])
            .map_err(io_error)?;
        Ok(())
    })
    .await
    .unwrap();
    crate::retention::gc(&f.db).await.unwrap();
    for file in &manifest.files {
        if file.relative_path.starts_with("packets/") {
            assert!(!f.root.join(&file.relative_path).exists());
            assert!(pins.0.join(&file.relative_path).exists());
        }
    }
    ProjectService::new(&f.accounts, 1000)
        .save(
            &f.user,
            f.project.clone(),
            1,
            "after snapshot".into(),
            "not in the restored point".into(),
            f.config.clone(),
        )
        .await
        .unwrap();
    f.packets(1, 1024 * 1024).await;
    let manifest = finish_backup(pins, manifest, bundle.clone()).unwrap();
    assert!(!manifest.snapshot_at.is_empty());
    assert!(manifest.boundary.contains("after snapshotAt"));
    for file in &manifest.files {
        if file.included {
            let (size, hash) = hash_file(&bundle.join(&file.relative_path)).unwrap();
            assert_eq!(size, file.size_bytes);
            assert_eq!(Some(hash), file.checksum);
        }
    }
    let recovered = restore_workspace(&bundle, &restored).await.unwrap();
    assert_eq!(recovered, manifest);
    let db = WorkspaceDatabase::open(&restored, Default::default())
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
    let projects = ProjectService::new(&accounts, 1000);
    let p = projects.get(&user, f.project.clone(), None).await.unwrap();
    assert_eq!(p.summary.revision, 1);
    assert_eq!(p.summary.name, "backup");
    assert!(!p.summary.auto_run_on_host_start);
    assert_eq!(
        projects
            .intent(&user, f.project.clone())
            .await
            .unwrap()
            .desired_state,
        "stopped"
    );
    let runs = ProjectRunService::open(projects.clone(), HostLimits::default())
        .await
        .unwrap();
    let run = runs.get(&user, "active".into()).await.unwrap();
    assert_eq!(run.outcome, Some(jt808_scenario::RunOutcome::Interrupted));
    assert!(
        projects.list(&user, 0, 10).await.unwrap()[0]
            .active_run
            .is_none()
    );
    let packets = runs
        .packets(
            &user,
            "active".into(),
            crate::PacketQuery {
                limit: 100,
                terminal_id: None,
                from: None,
                until: None,
                before: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(packets.entries.len(), 8);
    assert!(
        packets
            .entries
            .iter()
            .all(|e| e.id.starts_with("e-") && e.id[2..].parse::<u32>().unwrap() < 10)
    );
    for entry in packets.entries {
        assert!(matches!(
            runs.packet(&user, "active".into(), entry.id).await.unwrap(),
            crate::PacketBody::Available { .. }
        ));
    }
    let report = runs.report(&user, "active".into()).await.unwrap();
    assert_eq!(report["metrics"]["sentMessages"], 37);
    // Explicitly enabling the switch remains a separate user action and cannot
    // resurrect the backed-up running intent.
    projects
        .set_auto_run(&user, f.project.clone(), true)
        .await
        .unwrap();
    assert_eq!(
        projects
            .intent(&user, f.project.clone())
            .await
            .unwrap()
            .desired_state,
        "stopped"
    );
    runs.shutdown().await.unwrap();
    db.shutdown().await.unwrap();
    fs::remove_dir_all(bundle).unwrap();
    fs::remove_dir_all(restored).unwrap();
    f.close().await;
}

#[tokio::test]
async fn backup_runs_alongside_wal_writes_and_seal_retention() {
    let f = Fixture::new().await;
    f.packets(0, 8192).await;
    let done = Arc::new(AtomicBool::new(false));
    let done_writer = done.clone();
    let db = f.db.clone();
    let owner = f.user.id().to_owned();
    let project = f.project.clone();
    let retention = f.config.retention.clone();
    let writer = tokio::spawn(async move {
        let mut n = 1u32;
        while !done_writer.load(Ordering::Acquire) {
            let mut policy = retention.clone();
            policy.recent_bytes = 8192;
            let journal = crate::packet_journal::PacketJournal::open(
                db.clone(),
                owner.clone(),
                project.clone(),
                "active".into(),
                policy,
            )
            .unwrap();
            for i in 0..8 {
                journal.append(event(n * 10 + i));
            }
            journal.close().await.unwrap();
            db.transaction(move |tx| {tx.execute("INSERT INTO workspace_meta VALUES ('concurrent-write',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![n.to_string()]).map_err(io_error)?;Ok(())}).await.unwrap();
            n += 1;
            tokio::time::sleep(std::time::Duration::from_millis(1)).await;
        }
        n
    });
    let bundle = f
        .root
        .with_file_name(format!("backup-concurrent-{}", identity()));
    let manifest = f.db.backup(&bundle).await.unwrap();
    done.store(true, Ordering::Release);
    assert!(writer.await.unwrap() > 1);
    let c = readonly(&bundle).unwrap();
    validate_database(&c, manifest.schema_version).unwrap();
    let count: u64 = c
        .query_row("SELECT count(*) FROM packet_entries", [], |r| r.get(0))
        .unwrap();
    assert!(count > 0);
    drop(c);
    for file in &manifest.files {
        if file.included {
            assert_eq!(
                hash_file(&bundle.join(&file.relative_path)).unwrap().1,
                file.checksum.clone().unwrap()
            );
        }
    }
    let another = f
        .root
        .with_file_name(format!("backup-external-{}", identity()));
    // Standalone read-only maintenance also works while the writer owns the dir.
    backup_workspace(&f.root, &another).await.unwrap();
    fs::remove_dir_all(bundle).unwrap();
    fs::remove_dir_all(another).unwrap();
    f.close().await;
}

#[tokio::test]
async fn backup_restore_rejects_damage_paths_future_schema_and_existing_targets() {
    let f = Fixture::new().await;
    f.packets(0, 1024 * 1024).await;
    let bundle = f
        .root
        .with_file_name(format!("backup-invalid-{}", identity()));
    let target = f
        .root
        .with_file_name(format!("restore-invalid-{}", identity()));
    let manifest = f.db.backup(&bundle).await.unwrap();
    assert!(restore_workspace(&bundle, &f.root).await.is_err());
    assert!(f.root.join("workspace.sqlite3").exists());
    let packet = manifest
        .files
        .iter()
        .find(|file| file.relative_path.starts_with("packets/"))
        .unwrap();
    let bytes = fs::read(bundle.join(&packet.relative_path)).unwrap();
    fs::write(bundle.join(&packet.relative_path), b"corrupt").unwrap();
    assert!(restore_workspace(&bundle, &target).await.is_err());
    assert!(!target.exists());
    fs::write(bundle.join(&packet.relative_path), bytes).unwrap();
    let original = fs::read(bundle.join("manifest.json")).unwrap();
    let mut fake: Value = serde_json::from_slice(&original).unwrap();
    fake["files"][0]["relativePath"] = json!("../private.json");
    fs::write(
        bundle.join("manifest.json"),
        serde_json::to_vec(&fake).unwrap(),
    )
    .unwrap();
    assert!(restore_workspace(&bundle, &target).await.is_err());
    assert!(!target.exists());
    fs::write(bundle.join("manifest.json"), original).unwrap();
    let c = Connection::open(bundle.join("workspace.sqlite3")).unwrap();
    c.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
        .unwrap();
    drop(c);
    let before = fs::read(bundle.join("workspace.sqlite3")).unwrap();
    assert_eq!(
        restore_workspace(&bundle, &target)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::UnsupportedFormat
    );
    assert_eq!(fs::read(bundle.join("workspace.sqlite3")).unwrap(), before);
    assert!(!target.exists());
    fs::remove_dir_all(bundle).unwrap();
    f.close().await;
}

#[tokio::test]
async fn upgrade_backs_up_json_and_v1_before_writes_and_rollback_preserves_the_original() {
    let root = std::env::temp_dir().join(format!("jt808-upgrade-{}", identity()));
    fs::create_dir_all(root.join("resources/profiles/scenarios")).unwrap();
    let profile =
        include_bytes!("../tests/fixtures/legacy-workspace/resources/profiles/mixed.json");
    let scene = include_bytes!(
        "../tests/fixtures/legacy-workspace/resources/profiles/scenarios/exact.json"
    );
    fs::write(root.join("resources/profiles/mixed.json"), profile).unwrap();
    fs::write(root.join("resources/profiles/scenarios/exact.json"), scene).unwrap();
    let db = WorkspaceDatabase::open(&root, Default::default())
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
    let receipt = crate::LegacyMigrationService::local(&accounts)
        .await
        .unwrap()
        .claim(&user, None)
        .await
        .unwrap();
    assert_eq!(receipt.projects, 1);
    db.shutdown().await.unwrap();
    let json_backup = fs::read_dir(root.join(".backups"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| {
            p.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("upgrade-json-")
        })
        .unwrap();
    let rolled = root.with_file_name(format!("jt808-rollback-json-{}", identity()));
    let manifest = restore_workspace(&json_backup, &rolled).await.unwrap();
    assert_eq!(manifest.schema_version, 0);
    assert!(!rolled.join("workspace.sqlite3").exists());
    assert_eq!(
        fs::read(rolled.join("resources/profiles/mixed.json")).unwrap(),
        profile
    );
    assert_eq!(
        fs::read(rolled.join("resources/profiles/scenarios/exact.json")).unwrap(),
        scene
    );
    // The old reader can open the restored JSON copy without touching the new DB.
    let registry = crate::HostRegistry::open(
        &rolled,
        crate::ReferenceRuntime::new(Default::default(), None, "rollback-test").unwrap(),
        Default::default(),
    )
    .unwrap();
    assert!(registry.snapshot().await.tasks.is_empty());
    registry.shutdown().await.unwrap();
    let old = root.with_file_name(format!("jt808-upgrade-v1-{}", identity()));
    fs::create_dir_all(&old).unwrap();
    let c = Connection::open(old.join("workspace.sqlite3")).unwrap();
    c.execute_batch(include_str!("schema.sql")).unwrap();
    c.execute("INSERT INTO users VALUES ('old-user','old-user','old-user','old-hash','2026-11-01','2026-11-01')",[]).unwrap();
    c.pragma_update(None, "user_version", 1).unwrap();
    drop(c);
    let before = fs::read(old.join("workspace.sqlite3")).unwrap();
    let upgraded = WorkspaceDatabase::open(&old, Default::default())
        .await
        .unwrap();
    upgraded
        .call(|c| {
            assert_eq!(
                c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
                    .unwrap(),
                SCHEMA_VERSION
            );
            Ok(())
        })
        .await
        .unwrap();
    upgraded.shutdown().await.unwrap();
    let backup = fs::read_dir(old.join(".backups"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| {
            p.file_name()
                .unwrap()
                .to_string_lossy()
                .starts_with("upgrade-v1-")
        })
        .unwrap();
    let c = readonly(&backup).unwrap();
    assert_eq!(
        c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
            .unwrap(),
        1
    );
    assert_eq!(
        c.query_row("SELECT username FROM users", [], |r| r.get::<_, String>(0))
            .unwrap(),
        "old-user"
    );
    drop(c);
    // Exact SQLite pages may change under the online backup API; the original
    // schema and logical records, rather than file-byte identity, define rollback.
    assert!(!before.is_empty());
    let rollback = old.with_file_name(format!("jt808-rollback-v1-{}", identity()));
    restore_workspace(&backup, &rollback).await.unwrap();
    let c = readonly(&rollback).unwrap();
    assert_eq!(
        c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
            .unwrap(),
        1
    );
    assert_eq!(
        c.query_row("SELECT count(*) FROM users WHERE id='old-user'", [], |r| {
            r.get::<_, u32>(0)
        })
        .unwrap(),
        1
    );
    drop(c);
    fs::remove_dir_all(root).unwrap();
    fs::remove_dir_all(rolled).unwrap();
    fs::remove_dir_all(old).unwrap();
    fs::remove_dir_all(rollback).unwrap();
}

#[tokio::test]
async fn failed_preupgrade_backup_does_not_apply_any_schema_changes() {
    let root = std::env::temp_dir().join(format!("jt808-failed-upgrade-{}", identity()));
    fs::create_dir_all(&root).unwrap();
    let path = root.join("workspace.sqlite3");
    let c = Connection::open(&path).unwrap();
    c.execute_batch(include_str!("schema.sql")).unwrap();
    c.pragma_update(None, "user_version", 1).unwrap();
    drop(c);
    fs::write(root.join(".backups"), b"not-a-directory").unwrap();
    let before = fs::read(&path).unwrap();
    assert!(
        WorkspaceDatabase::open(&root, Default::default())
            .await
            .is_err()
    );
    assert_eq!(fs::read(&path).unwrap(), before);
    let c = readonly(&root).unwrap();
    assert_eq!(
        c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
            .unwrap(),
        1
    );
    drop(c);
    fs::remove_dir_all(root).unwrap();
}
