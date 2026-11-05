use super::*;
use crate::{HostLimits, ProjectRunService, ProjectService, RunLifecycle};

const PROFILE: &str =
    include_str!("../tests/fixtures/legacy-workspace/resources/profiles/mixed.json");
const SCENE: &str =
    include_str!("../tests/fixtures/legacy-workspace/resources/profiles/scenarios/exact.json");
const LAST: &str = "2026-11-03T12:01:00+08:00";

/// Reproducible old-format fixture. It writes no SQLite and never opens the old
/// registry, whose startup recovery would otherwise mutate active checkpoints.
fn fixture() -> (PathBuf, BTreeMap<String, Vec<u8>>) {
    let root = std::env::temp_dir().join(format!("jt808-legacy-{}", crate::storage::identity()));
    std::fs::create_dir_all(root.join("tasks")).unwrap();
    std::fs::create_dir_all(root.join("resources/profiles/scenarios")).unwrap();
    let profile: Profile = read_document(PROFILE).unwrap();
    let scene: Scenario = read_document(SCENE).unwrap();
    let frozen: BTreeMap<_, _> = profile
        .groups
        .iter()
        .map(|g| (g.name.clone().unwrap(), scene.clone()))
        .collect();
    let mut files = BTreeMap::from([
        (
            "resources/profiles/mixed.json".into(),
            PROFILE.as_bytes().to_vec(),
        ),
        (
            "resources/profiles/scenarios/exact.json".into(),
            SCENE.as_bytes().to_vec(),
        ),
    ]);
    for (id, state) in [
        ("legacy-completed", "cancelled"),
        ("legacy-active", "running"),
    ] {
        let input = json!({"requestId":format!("request-{id}"),"kind":"batch","profile":profile,"mode":"continuous","resourceBase":"profiles"});
        let mut report: Value = serde_json::from_str(include_str!(
            "../../../examples/reports/cancelled-format-example.json"
        ))
        .unwrap();
        report["runId"] = json!(id);
        report["effectiveConfig"] = json!(profile);
        report["scenarios"] = json!(frozen);
        // This is metadata, never a downloadable filesystem capability.
        report["origins"] = json!({});
        let task = json!({"formatVersion":1,"summary":{"id":id,"requestId":format!("request-{id}"),"kind":"batch","state":state,"createdAt":"2026-11-03T12:00:00+08:00","updatedAt":LAST,"target":"tcp://127.0.0.1:3927","terminalCount":3,"snapshot":{"legacyOrigin":"/old/private/config.json","metrics":{"total":{"traffic":{"sentMessages":37,"receivedMessages":34}}}},"historyGap":false},"input":input,"frozenScenarios":frozen,"report":if state=="running" {Value::Null} else {report},"lastSavedAt":LAST});
        files.insert(
            format!("tasks/{id}.json"),
            serde_json::to_vec_pretty(&task).unwrap(),
        );
    }
    for (name, bytes) in &files {
        std::fs::write(root.join(name), bytes).unwrap();
    }
    (root, files)
}
async fn setup(
    root: &Path,
) -> (
    WorkspaceDatabase,
    AccountService,
    AuthenticatedUser,
    AuthenticatedUser,
) {
    let db = WorkspaceDatabase::open(root, Default::default())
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
    (db, accounts, alice, bob)
}
fn unchanged(root: &Path, files: &BTreeMap<String, Vec<u8>>) {
    for (name, bytes) in files {
        assert_eq!(
            &std::fs::read(root.join(name)).unwrap(),
            bytes,
            "source changed: {name}"
        );
    }
}
#[tokio::test]
async fn legacy_inventory_claim_and_history_preserve_exact_sources_without_execution() {
    let (root, files) = fixture();
    let (db, accounts, alice, bob) = setup(&root).await;
    let migration = LegacyMigrationService::web(&accounts, "former-deployment-password")
        .await
        .unwrap();
    assert_eq!(
        migration.initialization().await.unwrap(),
        LegacyInitializationState::ClaimRequired
    );
    let projects = ProjectService::new(&accounts, 1000);
    assert!(projects.list(&alice, 0, 100).await.unwrap().is_empty());
    assert!(projects.list(&bob, 0, 100).await.unwrap().is_empty());
    assert_eq!(
        migration
            .claim(&bob, Some("bad".into()))
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Authentication
    );
    assert_eq!(
        migration.initialization().await.unwrap(),
        LegacyInitializationState::ClaimRequired
    );
    let receipt = migration
        .claim(&alice, Some("former-deployment-password".into()))
        .await
        .unwrap();
    assert_eq!(
        (receipt.files.len(), receipt.projects, receipt.runs),
        (4, 3, 2)
    );
    assert!(receipt.completed_at.is_some());
    assert_eq!(
        receipt,
        migration
            .claim(&alice, Some("former-deployment-password".into()))
            .await
            .unwrap()
    );
    assert_eq!(
        migration.initialization().await.unwrap(),
        LegacyInitializationState::Complete
    );
    assert!(
        migration
            .claim(&bob, Some("former-deployment-password".into()))
            .await
            .is_err()
    );
    assert_eq!(
        migration.receipt(&bob).await.unwrap_err().category,
        ErrorCategory::NotFound
    );
    assert!(projects.list(&bob, 0, 100).await.unwrap().is_empty());
    for source in &receipt.files {
        assert_eq!(source.checksum, digest(&files[&source.relative_path]));
        assert_eq!(source.size_bytes, files[&source.relative_path].len() as u64);
        if source.relative_path.starts_with("resources/") {
            assert_eq!(
                migration
                    .resource(&alice, source.source_id.clone())
                    .await
                    .unwrap()
                    .as_bytes(),
                files[&source.relative_path]
            );
            assert_eq!(
                migration
                    .resource(&bob, source.source_id.clone())
                    .await
                    .unwrap_err()
                    .category,
                ErrorCategory::NotFound
            );
        }
        if let Some(project_id) = &source.project_id {
            let p = projects
                .get(&alice, project_id.clone(), None)
                .await
                .unwrap();
            assert!(!p.summary.auto_run_on_host_start);
            assert!(p.summary.active_run.is_none());
            assert_eq!(
                projects
                    .intent(&alice, project_id.clone())
                    .await
                    .unwrap()
                    .desired_state,
                "stopped"
            );
            let profile = &p.revision.config.profile;
            assert_eq!(
                profile.groups[2].range.start.as_str(),
                "00000000015800000001"
            );
            assert_eq!(
                profile.generation.seed.as_deref(),
                Some("18446744073709551615")
            );
            assert_eq!(
                profile.groups[1].server.as_ref().unwrap().transport,
                Some(jt808_scenario::Transport::Udp)
            );
            if source.run_id.is_some() {
                assert!(
                    p.revision
                        .config
                        .resources
                        .values()
                        .any(|s| s.contains("18446744073709551615"))
                );
            } else {
                assert_eq!(p.revision.config.resources["scenarios/exact.json"], SCENE);
            }
        }
    }
    let runs = ProjectRunService::open(projects.clone(), HostLimits::default())
        .await
        .unwrap();
    for id in ["legacy-completed", "legacy-active"] {
        let run = runs.get(&alice, id.into()).await.unwrap();
        assert_eq!(run.lifecycle, RunLifecycle::Finished);
        assert_eq!(
            runs.get(&bob, id.into()).await.unwrap_err(),
            runs.get(&bob, "missing".into()).await.unwrap_err()
        );
        let task: Value = serde_json::from_slice(&files[&format!("tasks/{id}.json")]).unwrap();
        let input: StartRequest = serde_json::from_value(task["input"].clone()).unwrap();
        let legacy = migration.retry(&alice, input.clone()).await.unwrap();
        assert_eq!(legacy.id, id);
        assert_eq!(legacy.updated_at, LAST);
        assert_eq!(
            migration.task(&bob, id.into()).await.unwrap_err(),
            migration.task(&bob, "missing".into()).await.unwrap_err()
        );
        let group = runs
            .request_result(&alice, input.request_id.clone())
            .await
            .unwrap();
        assert_eq!(group.members[0].run_id.as_deref(), Some(id));
        let request = StartProjectsRequest {
            control_epoch: "0".into(),
            request_id: input.request_id.clone(),
            projects: vec![ProjectSelection {
                project_id: run.project_id,
                revision: 1,
            }],
        };
        assert_eq!(
            json!(runs.start(&alice, request.clone()).await.unwrap()),
            json!(group)
        );
        let mut changed = input;
        changed.profile.server.port = 9999;
        assert_eq!(
            migration.retry(&alice, changed).await.unwrap_err().category,
            ErrorCategory::Conflict
        );
        let report = runs.report(&alice, id.into()).await.unwrap();
        if id == "legacy-completed" {
            assert_eq!(report, task["report"]);
            assert_eq!(
                migration.original_report(&alice, id.into()).await.unwrap(),
                task["report"]
            );
        } else {
            assert_eq!(legacy.state, TaskState::Interrupted);
            assert!(legacy.history_gap);
            assert_eq!(report["outcome"], "interrupted");
            assert_eq!(report["lastSavedAt"], LAST);
            assert_eq!(
                report["metrics"],
                task["summary"]["snapshot"]["metrics"]["total"]["traffic"]
            );
        }
        let owner = alice.id().to_owned();
        let req = request.request_id.clone();
        db.transaction(move |tx| {
            tx.execute(
                "DELETE FROM control_requests WHERE user_id=?1 AND request_id=?2",
                params![owner, req],
            )
            .map_err(io_error)?;
            Ok(())
        })
        .await
        .unwrap();
        // Even after accepted-result expiry, reusing this request cannot start.
        assert_eq!(
            runs.start(&alice, request).await.unwrap_err().category,
            ErrorCategory::NotFound
        );
    }
    db.call(|c| {
        assert_eq!(
            c.query_row("SELECT count(*) FROM runs", [], |r| r.get::<_, u32>(0))
                .unwrap(),
            2
        );
        assert_eq!(
            c.query_row(
                "SELECT count(*) FROM runs WHERE endpoints_released=0",
                [],
                |r| r.get::<_, u32>(0)
            )
            .unwrap(),
            0
        );
        Ok(())
    })
    .await
    .unwrap();
    runs.shutdown().await.unwrap();
    db.shutdown().await.unwrap();
    unchanged(&root, &files);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn legacy_each_stage_reopens_and_retries_without_partial_visibility_or_duplicates() {
    for phase in 1..=5 {
        let (root, files) = fixture();
        let (db, accounts, alice, bob) = setup(&root).await;
        let migration = LegacyMigrationService::local(&accounts).await.unwrap();
        migration
            .fault
            .store(phase, std::sync::atomic::Ordering::Release);
        assert!(migration.claim(&alice, None).await.is_err());
        let projects = ProjectService::new(&accounts, 1000);
        assert_eq!(
            projects.list(&alice, 0, 100).await.unwrap().len(),
            if phase == 4 { 3 } else { 0 }
        );
        assert!(projects.list(&bob, 0, 100).await.unwrap().is_empty());
        if phase != 4 {
            assert!(migration.receipt(&alice).await.is_err());
            assert!(migration.claim(&bob, None).await.is_err());
        }
        let uid = alice.id().to_owned();
        db.shutdown().await.unwrap();
        unchanged(&root, &files);
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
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
        assert_eq!(alice.id(), uid);
        let migration = LegacyMigrationService::local(&accounts).await.unwrap();
        let receipt = migration.claim(&alice, None).await.unwrap();
        assert_eq!((receipt.projects, receipt.runs), (3, 2));
        assert_eq!(receipt, migration.claim(&alice, None).await.unwrap());
        db.call(|c| {
            assert_eq!(
                c.query_row("SELECT count(*) FROM legacy_sources", [], |r| r
                    .get::<_, u32>(0))
                    .unwrap(),
                4
            );
            assert_eq!(
                c.query_row("SELECT count(*) FROM projects", [], |r| r.get::<_, u32>(0))
                    .unwrap(),
                3
            );
            assert_eq!(
                c.query_row("SELECT count(*) FROM legacy_requests", [], |r| r
                    .get::<_, u32>(0))
                    .unwrap(),
                2
            );
            Ok(())
        })
        .await
        .unwrap();
        db.shutdown().await.unwrap();
        unchanged(&root, &files);
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[tokio::test]
async fn legacy_changed_or_invalid_sources_fail_without_rewriting_source_or_publishing_projects() {
    let (root, files) = fixture();
    let (db, accounts, alice, _) = setup(&root).await;
    let migration = LegacyMigrationService::local(&accounts).await.unwrap();
    std::fs::write(root.join("resources/profiles/scenarios/exact.json"), "{}").unwrap();
    assert_eq!(
        migration.claim(&alice, None).await.unwrap_err().category,
        ErrorCategory::Conflict
    );
    assert!(
        ProjectService::new(&accounts, 1000)
            .list(&alice, 0, 100)
            .await
            .unwrap()
            .is_empty()
    );
    std::fs::write(root.join("resources/profiles/scenarios/exact.json"), SCENE).unwrap();
    migration.claim(&alice, None).await.unwrap();
    unchanged(&root, &files);
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn legacy_inventory_rejects_symlinks_and_empty_workspaces_require_no_claim() {
    let root = std::env::temp_dir().join(format!("jt808-empty-{}", crate::storage::identity()));
    let (db, accounts, _, _) = setup(&root).await;
    assert_eq!(
        LegacyMigrationService::local(&accounts)
            .await
            .unwrap()
            .initialization()
            .await
            .unwrap(),
        LegacyInitializationState::Empty
    );
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc/hosts", root.join("resources/linked.json")).unwrap();
        assert!(LegacyMigrationService::local(&accounts).await.is_err());
        std::fs::remove_file(root.join("resources/linked.json")).unwrap();
    }
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
