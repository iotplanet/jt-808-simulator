use super::*;
use crate::{AccountService, ProjectRunService, WorkspaceDatabase};
use jt808_protocol::{ErrorCategory, ProtocolVersion};

async fn setup() -> (
    std::path::PathBuf,
    WorkspaceDatabase,
    ProjectService,
    AuthenticatedUser,
    AuthenticatedUser,
) {
    let root = std::env::temp_dir().join(format!("jt808-exchange-{}", identity()));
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
    (root, db, ProjectService::new(&accounts, 1000), alice, bob)
}
fn request(name: &str, content: &str) -> ProjectImportRequest {
    ProjectImportRequest {
        name: name.into(),
        content: content.into(),
        resources: BTreeMap::new(),
        profile: None,
    }
}
#[tokio::test]
async fn project_roundtrip_preserves_mixed_targets_versions_numbers_and_precise_resource_text() {
    let (root, db, projects, alice, bob) = setup().await;
    let content = include_str!("../../../examples/projects/mixed-terminal-project.json");
    let imported = projects
        .import_document(&alice, request("", content))
        .await
        .unwrap();
    let id = imported.project.summary.id.clone();
    assert!(!imported.project.summary.auto_run_on_host_start);
    let exported = projects.export_project(&alice, id.clone()).await.unwrap();
    let copied = projects
        .import_document(
            &bob,
            request(
                "Bob copy",
                &serde_json::to_string(&exported.document).unwrap(),
            ),
        )
        .await
        .unwrap();
    assert_ne!(id, copied.project.summary.id);
    assert_eq!(
        json!(copied.project.revision.config),
        json!(exported.document.config)
    );
    let config = &copied.project.revision.config;
    assert_eq!(
        config.profile.groups[1].range.start.as_str(),
        "00000000015800000001"
    );
    assert_eq!(
        config.profile.generation.seed.as_deref(),
        Some("18446744073709551615")
    );
    assert_eq!(config.profile.groups[0].version, ProtocolVersion::V2011);
    assert_eq!(config.profile.groups[2].version, ProtocolVersion::V2013);
    assert_eq!(
        config.profile.groups[2].server.as_ref().unwrap().transport,
        Some(jt808_scenario::Transport::Udp)
    );
    assert_eq!(
        projects
            .intent(&bob, copied.project.summary.id)
            .await
            .unwrap()
            .desired_state,
        "stopped"
    );
    let fixture: Value =
        serde_json::from_str(include_str!("../../../examples/contracts/projects.json")).unwrap();
    let exact = projects
        .import_document(&alice, request("exact", &fixture["document"].to_string()))
        .await
        .unwrap();
    let exact = projects
        .export_project(&alice, exact.project.summary.id)
        .await
        .unwrap();
    assert_eq!(
        json!(exact.document.config.resources),
        fixture["document"]["config"]["resources"]
    );
    let legacy = projects.export_profile(&alice, id).await.unwrap();
    assert!(legacy.cli_arguments.contains(&"--continuous".into()));
    assert!(!legacy.warnings.is_empty());
    let _: Profile = read_document(&serde_json::to_string(&legacy.profile).unwrap()).unwrap();
    let path = root.join("continuous-profile.json");
    std::fs::write(&path, serde_json::to_vec(&legacy.profile).unwrap()).unwrap();
    let loaded = jt808_scenario::load_profile_with_deadline(
        &path,
        Default::default(),
        jt808_scenario::DeadlinePolicy::Continuous,
    )
    .unwrap();
    assert_eq!(
        jt808_scenario::plan_profile_with_deadline(
            &loaded.profile,
            Default::default(),
            jt808_scenario::DeadlinePolicy::Continuous
        )
        .unwrap()
        .total_terminals,
        100
    );
    let result = projects.prepare(&config.clone()).unwrap();
    assert_eq!(result.plan.total_terminals, 100);
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn legacy_profile_scenario_and_report_create_owned_stopped_projects_and_atomic_history() {
    let (root, db, projects, alice, bob) = setup().await;
    let profile = include_str!("../../../examples/mixed-profile.json");
    assert!(
        projects
            .import_document(&alice, request("missing", profile))
            .await
            .is_err()
    );
    assert!(projects.list(&alice, 0, 100).await.unwrap().is_empty());
    let resources = BTreeMap::from([(
        "scenarios/connection-smoke.json".into(),
        include_str!("../../../examples/scenarios/connection-smoke.json").into(),
    )]);
    let imported = projects
        .import_document(
            &alice,
            ProjectImportRequest {
                resources: resources.clone(),
                ..request("legacy", profile)
            },
        )
        .await
        .unwrap();
    let exported = projects
        .export_profile(&alice, imported.project.summary.id.clone())
        .await
        .unwrap();
    assert!(!exported.cli_arguments.contains(&"--continuous".into()));
    assert_eq!(
        exported.profile.duration.as_duration(),
        std::time::Duration::from_secs(10)
    );
    let _: Profile = read_document(&serde_json::to_string(&exported.profile).unwrap()).unwrap();
    let path = root.join("finite-profile.json");
    std::fs::write(&path, serde_json::to_vec(&exported.profile).unwrap()).unwrap();
    for (relative, text) in &exported.resources {
        let file = root.join(relative);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }
    let loaded = jt808_scenario::load_profile(&path, Default::default()).unwrap();
    assert_eq!(
        jt808_scenario::prepare_run(loaded, Default::default(), &Default::default())
            .unwrap()
            .plan
            .total_terminals,
        100
    );
    let scenario = projects
        .import_document(
            &alice,
            ProjectImportRequest {
                profile: Some(exported.profile),
                ..request(
                    "scene",
                    include_str!("../../../examples/scenarios/connection-smoke.json"),
                )
            },
        )
        .await
        .unwrap();
    assert_eq!(
        scenario.project.revision.config.profile.scenario,
        "scenarios/imported.json"
    );
    let report = include_str!("../../../examples/reports/cancelled-format-example.json");
    db.fail_next_commit();
    assert!(
        projects
            .import_document(
                &alice,
                ProjectImportRequest {
                    resources: resources.clone(),
                    ..request("rolled back", report)
                }
            )
            .await
            .is_err()
    );
    assert_eq!(projects.list(&alice, 0, 100).await.unwrap().len(), 2);
    let imported = projects
        .import_document(
            &alice,
            ProjectImportRequest {
                resources,
                ..request("report", report)
            },
        )
        .await
        .unwrap();
    let id = imported.imported_run_id.unwrap();
    assert_ne!(id, "format-example-only");
    let runs = ProjectRunService::open(projects.clone(), Default::default())
        .await
        .unwrap();
    let report = runs.report(&alice, id.clone()).await.unwrap();
    assert_eq!(report["runId"], id);
    assert!(
        report["environment"]["purpose"]
            .as_str()
            .unwrap()
            .contains("no network execution")
    );
    assert!(imported.project.summary.active_run.is_none());
    assert_eq!(
        runs.report(&bob, id).await.unwrap_err().category,
        ErrorCategory::NotFound
    );
    assert_eq!(
        projects
            .intent(&alice, imported.project.summary.id)
            .await
            .unwrap()
            .desired_state,
        "stopped"
    );
    runs.shutdown().await.unwrap();
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn import_rejects_foreign_control_and_paths_and_removes_credential_literals() {
    let (root, db, projects, alice, _) = setup().await;
    let source: Value = serde_json::from_str(include_str!(
        "../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    for field in [
        "owner",
        "userId",
        "autoRunOnHostStart",
        "desiredState",
        "sessions",
    ] {
        let mut value = source.clone();
        value[field] = json!("foreign");
        assert!(
            projects
                .import_document(&alice, request("invalid", &value.to_string()))
                .await
                .is_err()
        );
    }
    let mut value = source.clone();
    value["config"]["resources"]["../escape.json"] = json!("{}");
    assert!(
        projects
            .import_document(&alice, request("escape", &value.to_string()))
            .await
            .is_err()
    );
    let mut value = source.clone();
    value["config"]["profile"]["scenario"] = json!("/private/scene.json");
    assert!(
        projects
            .import_document(&alice, request("absolute", &value.to_string()))
            .await
            .is_err()
    );
    let mut value = source;
    value["config"]["resources"]["scenarios/credentials.json"] = json!(
        "{\"formatVersion\":1,\"name\":\"local\",\"variables\":{\"service.token\":\"never-export-this\",\"exact\":9007199254740993},\"steps\":[]}"
    );
    value["config"]["reference"] =
        json!({"enabled":false,"baseUrl":"http://user:password@127.0.0.1:8888/?token=private"});
    let imported = projects
        .import_document(&alice, request("sanitized", &value.to_string()))
        .await
        .unwrap();
    assert!(!imported.warnings.is_empty());
    assert!(
        !json!(imported.project.revision.config)
            .to_string()
            .contains("never-export-this")
    );
    assert!(
        imported
            .project
            .revision
            .config
            .reference
            .as_ref()
            .unwrap()
            .base_url
            .is_none()
    );
    let exported = projects
        .export_project(&alice, imported.project.summary.id)
        .await
        .unwrap();
    assert!(!json!(exported.document).to_string().contains("password@"));
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
