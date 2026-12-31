use super::*;
use crate::{AccountService, DatabaseOptions, ProjectDocument, WorkspaceDatabase};
use std::path::PathBuf;

async fn setup() -> (
    PathBuf,
    AccountService,
    ProjectService,
    AuthenticatedUser,
    AuthenticatedUser,
) {
    let root = std::env::temp_dir().join(format!("jt808-shared-{}", identity()));
    let database = WorkspaceDatabase::open(&root, DatabaseOptions::default())
        .await
        .unwrap();
    let accounts = AccountService::new(database, Default::default())
        .await
        .unwrap();
    let mut users = Vec::new();
    for username in ["alice", "bob"] {
        accounts.register(username, "test-password").await.unwrap();
        let session = accounts.login(username, "test-password").await.unwrap();
        users.push(accounts.authenticate(&session.token).await.unwrap());
    }
    let projects = ProjectService::new(&accounts, 10000);
    let bob = users.pop().unwrap();
    let alice = users.pop().unwrap();
    (root, accounts, projects, alice, bob)
}
fn config() -> ProjectConfig {
    let doc: ProjectDocument = serde_json::from_str(include_str!(
        "../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    doc.config
}
fn server(port: u16) -> SharedResourceData {
    SharedResourceData::Server {
        host: " EXAMPLE.com. ".into(),
        tcp_port: Some(port),
        udp_port: Some(port + 1),
    }
}

#[tokio::test]
async fn library_ownership_pagination_fixed_revisions_and_deletion() {
    let (root, accounts, p, alice, bob) = setup().await;
    let a = p
        .shared_resource_create(&alice, "dev".into(), "test".into(), server(3927))
        .await
        .unwrap();
    assert_eq!(
        a.data,
        SharedResourceData::Server {
            host: "example.com".into(),
            tcp_port: Some(3927),
            udp_port: Some(3928)
        }
    );
    assert_eq!(
        p.shared_resource_get(&bob, a.summary.id.clone(), None)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::NotFound
    );
    let b = p
        .shared_resource_save(
            &alice,
            a.summary.id.clone(),
            1,
            "changed".into(),
            "".into(),
            server(5000),
        )
        .await
        .unwrap();
    assert_eq!(b.summary.revision, 2);
    let current_server = b.summary.server.as_ref().unwrap();
    assert_eq!(current_server.host, "example.com");
    assert_eq!(current_server.tcp_port, Some(5000));
    assert_eq!(current_server.udp_port, Some(5001));
    let historical = p
        .shared_resource_get(&alice, a.summary.id.clone(), Some(1))
        .await
        .unwrap();
    assert_eq!(
        historical.summary.server.as_ref().unwrap().tcp_port,
        Some(3927)
    );
    assert_eq!(
        p.shared_resource_get(&alice, a.summary.id.clone(), Some(1))
            .await
            .unwrap()
            .summary
            .name,
        "dev"
    );
    assert_eq!(
        p.shared_resource_save(
            &alice,
            a.summary.id.clone(),
            1,
            "stale".into(),
            "".into(),
            server(6000)
        )
        .await
        .unwrap_err()
        .category,
        ErrorCategory::Conflict
    );
    let conflict = p
        .shared_resource_save(
            &alice,
            a.summary.id.clone(),
            1,
            "stale".into(),
            "".into(),
            server(6000),
        )
        .await
        .unwrap_err();
    assert_eq!(conflict.code.as_deref(), Some("resource.conflict"));
    let page = p.shared_resource_list(&alice, None, 999, 20).await.unwrap();
    assert_eq!((page.total, page.offset), (1, 0));
    let page_json = serde_json::to_value(&page).unwrap();
    assert_eq!(
        page_json["entries"][0]["server"],
        serde_json::json!({
            "host": "example.com", "tcpPort": 5000, "udpPort": 5001
        })
    );
    assert!(page_json["entries"][0].get("data").is_none());
    assert_eq!(
        p.shared_resource_list(&bob, None, 0, 20)
            .await
            .unwrap()
            .total,
        0
    );
    p.shared_resource_delete(&alice, a.summary.id.clone(), 2)
        .await
        .unwrap();
    assert_eq!(
        p.shared_resource_list(&alice, None, 0, 20)
            .await
            .unwrap()
            .total,
        0
    );
    assert!(
        p.shared_resource_get(&alice, a.summary.id.clone(), Some(1))
            .await
            .unwrap()
            .summary
            .deleted
    );
    assert!(
        p.shared_resource_apply(
            &alice,
            a.summary.id,
            1,
            ResourceTarget::CommonServer,
            false,
            config()
        )
        .await
        .is_err()
    );
    accounts.logout(&alice).await.unwrap();
    assert_eq!(
        p.shared_resource_list(&alice, None, 0, 20)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Authentication
    );
    accounts.database().shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn library_scene_preflight_keeps_precise_source_and_advertises_actual_editions() {
    let (root, accounts, p, alice, _) = setup().await;
    let source = include_str!("../../../examples/scenarios/batch-location-normal.json").replacen(
        "\"steps\": [",
        "\"variables\": {\"exact\":18446744073709551615},\"steps\": [",
        1,
    );
    let scene = p
        .shared_resource_create(
            &alice,
            "batch".into(),
            "".into(),
            SharedResourceData::Scenario {
                content: source.clone(),
            },
        )
        .await
        .unwrap();
    assert_eq!(
        scene.summary.compatible_versions,
        vec![ProtocolVersion::V2013, ProtocolVersion::V2019]
    );
    assert_eq!(scene.data, SharedResourceData::Scenario { content: source });
    let listed = p
        .shared_resource_list(&alice, Some(SharedResourceKind::Scenario), 0, 20)
        .await
        .unwrap();
    assert_eq!(listed.entries[0].id, scene.summary.id);
    assert_eq!(
        listed.entries[0].compatible_versions,
        vec![ProtocolVersion::V2013, ProtocolVersion::V2019]
    );
    let list_json = serde_json::to_value(&listed).unwrap();
    assert_eq!(
        list_json["entries"][0]["compatibleVersions"],
        serde_json::json!(["2013", "2019"])
    );
    assert!(list_json["entries"][0].get("data").is_none());
    assert!(list_json["entries"][0].get("server").is_none());
    let updated = p
        .shared_resource_save(
            &alice,
            scene.summary.id.clone(),
            1,
            "all editions".into(),
            "".into(),
            SharedResourceData::Scenario {
                content: include_str!("../../../examples/scenarios/register-location.json").into(),
            },
        )
        .await
        .unwrap();
    let all_editions = vec![
        ProtocolVersion::V2011,
        ProtocolVersion::V2013,
        ProtocolVersion::V2019,
    ];
    assert_eq!(updated.summary.compatible_versions, all_editions);
    let listed = p
        .shared_resource_list(&alice, Some(SharedResourceKind::Scenario), 0, 20)
        .await
        .unwrap();
    assert_eq!(listed.entries[0].revision, 2);
    assert_eq!(listed.entries[0].compatible_versions, all_editions);
    let historical = p
        .shared_resource_get(&alice, scene.summary.id.clone(), Some(1))
        .await
        .unwrap();
    assert_eq!(historical.summary.latest_revision, 2);
    assert_eq!(
        historical.summary.compatible_versions,
        vec![ProtocolVersion::V2013, ProtocolVersion::V2019]
    );
    let details_json = serde_json::to_string(&historical).unwrap();
    assert_eq!(details_json.matches("\"compatibleVersions\"").count(), 1);
    for data in [SharedResourceData::Server{host:"bad/path".into(),tcp_port:Some(1),udp_port:None},SharedResourceData::Server{host:"localhost".into(),tcp_port:None,udp_port:None},SharedResourceData::Scenario{content:"{\"formatVersion\":1,\"name\":\"bad\",\"steps\":[{\"id\":\"bad\",\"type\":\"exec\"}]}".into()}]{assert!(p.shared_resource_create(&alice,"invalid".into(),"".into(),data).await.is_err());}
    accounts.database().shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn project_bindings_materialize_mixed_ports_and_explicit_updates_are_atomic() {
    let (root, accounts, p, alice, bob) = setup().await;
    let resource = p
        .shared_resource_create(&alice, "dev".into(), "".into(), server(4000))
        .await
        .unwrap();
    let id = resource.summary.id.clone();
    let mut c = config();
    c.profile.groups[0].server = Some(ServerOverrides {
        host: Some("independent.example".into()),
        port: Some(99),
        transport: None,
    });
    apply_resource(&mut c, &resource, &ResourceTarget::CommonServer, false).unwrap();
    assert_eq!(c.profile.server.port, 4000);
    assert_eq!(c.profile.groups[0].server.as_ref().unwrap().port, Some(99));
    assert_eq!(
        c.profile.groups[2].server.as_ref().unwrap().port,
        Some(4001)
    );
    let a = p
        .create(&alice, "A".into(), "".into(), c.clone())
        .await
        .unwrap();
    let b = p
        .create(&alice, "B".into(), "".into(), c.clone())
        .await
        .unwrap();
    let frozen = serde_json::to_string(&c).unwrap();
    let frozen_expected = frozen.clone();
    let health = serde_json::to_string(&crate::RunHealth::default()).unwrap();
    let owner = alice.id().to_owned();
    let project_id = a.summary.id.clone();
    p.database.transaction(move|tx|{tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES ('bound-run',?1,?2,1,'request','running',?4,?3,'now','now',0)",params![owner,project_id,frozen,health]).map_err(io_error)?;Ok(())}).await.unwrap();
    assert_eq!(
        p.shared_resource_usage(&alice, id.clone(), 0, 20)
            .await
            .unwrap()
            .total,
        2
    );
    assert!(
        p.create(&bob, "foreign".into(), "".into(), c.clone())
            .await
            .is_err()
    );
    let mut tampered = c.clone();
    tampered.profile.server.host = "different.example".into();
    assert!(
        p.save(
            &alice,
            a.summary.id.clone(),
            1,
            "A".into(),
            "".into(),
            tampered
        )
        .await
        .is_err()
    );
    p.shared_resource_save(
        &alice,
        id.clone(),
        1,
        "dev v2".into(),
        "".into(),
        server(5000),
    )
    .await
    .unwrap();
    assert_eq!(
        p.get(&alice, a.summary.id.clone(), None)
            .await
            .unwrap()
            .revision
            .config
            .profile
            .server
            .port,
        4000
    );
    let selections = vec![
        ProjectSelection {
            project_id: a.summary.id.clone(),
            revision: 1,
        },
        ProjectSelection {
            project_id: b.summary.id.clone(),
            revision: 1,
        },
    ];
    let (preview, updated) = p
        .shared_resource_updates(&alice, id.clone(), 2, selections.clone(), false)
        .await
        .unwrap();
    assert!(updated.is_empty());
    assert_eq!(preview.projects[0].changes[0].after["tcpPort"], 5000);
    p.save(
        &alice,
        b.summary.id.clone(),
        1,
        "B changed".into(),
        "".into(),
        c,
    )
    .await
    .unwrap();
    assert_eq!(
        p.shared_resource_updates(&alice, id.clone(), 2, selections, true)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Conflict
    );
    assert_eq!(
        p.get(&alice, a.summary.id.clone(), None)
            .await
            .unwrap()
            .summary
            .revision,
        1
    );
    let selections = vec![
        ProjectSelection {
            project_id: a.summary.id.clone(),
            revision: 1,
        },
        ProjectSelection {
            project_id: b.summary.id.clone(),
            revision: 2,
        },
    ];
    let (_, updated) = p
        .shared_resource_updates(&alice, id.clone(), 2, selections, true)
        .await
        .unwrap();
    assert_eq!(updated.len(), 2);
    assert_eq!(
        updated[0].revision.config.profile.groups[2]
            .server
            .as_ref()
            .unwrap()
            .port,
        Some(5001)
    );
    assert_eq!(
        p.database
            .call(|c| c
                .query_row(
                    "SELECT frozen_json FROM runs WHERE id='bound-run'",
                    [],
                    |r| r.get::<_, String>(0)
                )
                .map_err(io_error))
            .await
            .unwrap(),
        frozen_expected
    );
    p.shared_resource_delete(&alice, id, 2).await.unwrap();
    let current = p.get(&alice, a.summary.id.clone(), None).await.unwrap();
    p.save(
        &alice,
        a.summary.id.clone(),
        current.summary.revision,
        "A still works".into(),
        "".into(),
        current.revision.config,
    )
    .await
    .unwrap();
    accounts.database().shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn schema_six_upgrade_keeps_existing_projects_and_adds_empty_account_library() {
    let (root, accounts, p, alice, _) = setup().await;
    let project = p
        .create(&alice, "before upgrade".into(), "".into(), config())
        .await
        .unwrap();
    // Exercise the actual workspace migration path, including pre-upgrade backup.
    accounts.database().shutdown().await.unwrap();
    let path = root.join("workspace.sqlite3");
    // Locate the workspace database without assuming an alternate legacy filename.
    let path = if path.exists() {
        path
    } else {
        std::fs::read_dir(&root)
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| {
                p.extension()
                    .is_some_and(|ext| ext == "sqlite3" || ext == "sqlite")
            })
            .unwrap()
    };
    let c = Connection::open(&path).unwrap();
    c.execute_batch("DROP TRIGGER immutable_shared_resource_revision; DROP TABLE shared_resource_revisions; DROP TABLE shared_resources; DROP TABLE lab_recent; DROP TABLE lab_sources; DROP TABLE lab_nodes; DROP TABLE project_tree_order; PRAGMA user_version=6;").unwrap();
    drop(c);
    let db = WorkspaceDatabase::open(&root, Default::default())
        .await
        .unwrap();
    assert_eq!(
        db.call(|c| c
            .query_row("SELECT count(*) FROM shared_resources", [], |r| r
                .get::<_, u64>(0))
            .map_err(io_error))
            .await
            .unwrap(),
        0
    );
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    let login = accounts.login("alice", "test-password").await.unwrap();
    let owner = accounts.authenticate(&login.token).await.unwrap();
    let p = ProjectService::new(&accounts, 10000);
    assert_eq!(
        p.get(&owner, project.summary.id, None)
            .await
            .unwrap()
            .summary
            .name,
        "before upgrade"
    );
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn shared_rpc_surface_enforces_ownership_and_preserves_fixed_project_snapshots() {
    use crate::{ProjectCall, ProjectHost};
    let root = std::env::temp_dir().join(format!("jt808-shared-rpc-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("owner", "test-password")
        .await
        .unwrap();
    let login = host
        .accounts()
        .login("owner", "test-password")
        .await
        .unwrap();
    let user = host.accounts().authenticate(&login.token).await.unwrap();
    let create:ProjectCall=serde_json::from_value(serde_json::json!({"operation":"sharedResourceCreate","input":{"name":"dev","description":"","data":{"kind":"server","host":"127.0.0.1","tcpPort":3927,"udpPort":3721}}})).unwrap();
    let resource = host.call(&user, create).await.unwrap();
    let id = resource["id"].as_str().unwrap().to_owned();
    let page = host
        .call(
            &user,
            ProjectCall::SharedResourceList {
                kind: Some(SharedResourceKind::Server),
                offset: 0,
                limit: 20,
            },
        )
        .await
        .unwrap();
    assert_eq!(page["total"], 1);
    let applied = host
        .call(
            &user,
            ProjectCall::SharedResourceApply {
                resource_id: id.clone(),
                revision: 1,
                target: ResourceTarget::CommonServer,
                inherited: false,
                config: config(),
            },
        )
        .await
        .unwrap();
    assert_eq!(applied["profile"]["groups"][2]["server"]["port"], 3721);
    host.call(
        &user,
        ProjectCall::SharedResourceDelete {
            resource_id: id,
            expected_revision: 1,
        },
    )
    .await
    .unwrap();
    host.accounts().logout(&user).await.unwrap();
    assert_eq!(
        host.call(
            &user,
            ProjectCall::SharedResourceList {
                kind: None,
                offset: 0,
                limit: 20
            }
        )
        .await
        .unwrap_err()
        .category,
        ErrorCategory::Authentication
    );
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn exported_bound_project_runs_without_original_library_and_copies_keep_pins() {
    let (root, accounts, p, alice, bob) = setup().await;
    let resource = p
        .shared_resource_create(&alice, "dev".into(), "".into(), server(4000))
        .await
        .unwrap();
    let mut c = config();
    apply_resource(&mut c, &resource, &ResourceTarget::CommonServer, false).unwrap();
    let a = p.create(&alice, "A".into(), "".into(), c).await.unwrap();
    let copy = p
        .copy(&alice, a.summary.id.clone(), "copy".into())
        .await
        .unwrap();
    assert!(!copy.revision.config.resource_bindings.is_empty());
    let export = p
        .export_project(&alice, a.summary.id.clone())
        .await
        .unwrap();
    assert!(export.document.config.resource_bindings.is_empty());
    assert!(!export.warnings.is_empty());
    let imported = p
        .import_document(
            &bob,
            crate::ProjectImportRequest {
                name: "imported".into(),
                content: serde_json::to_string(&export.document).unwrap(),
                resources: Default::default(),
                profile: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(imported.project.revision.config.profile.server.port, 4000);
    assert!(
        imported
            .project
            .revision
            .config
            .resource_bindings
            .is_empty()
    );
    let cli = p.export_profile(&alice, a.summary.id).await.unwrap();
    assert_eq!(cli.profile.server.port, 4000);
    accounts.database().shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn pinned_scenes_keep_exact_text_and_incompatible_updates_commit_nothing() {
    let (root, accounts, p, alice, bob) = setup().await;
    let source = "{\n  \"formatVersion\":1,\"name\":\"exact\",\"variables\":{\"seed\":18446744073709551615},\"steps\":[]\n}";
    let scene = p
        .shared_resource_create(
            &alice,
            "shared scene".into(),
            "".into(),
            SharedResourceData::Scenario {
                content: source.into(),
            },
        )
        .await
        .unwrap();
    let id = scene.summary.id.clone();
    let target = ResourceTarget::Scenario {
        path: "scenarios/shared.json".into(),
    };
    let mut c = p
        .shared_resource_apply(&alice, id.clone(), 1, target.clone(), false, config())
        .await
        .unwrap();
    c.profile.scenario = "scenarios/shared.json".into();
    assert_eq!(c.resources["scenarios/shared.json"], source);
    let old_json = serde_json::to_value(config()).unwrap();
    assert!(old_json.get("resourceBindings").is_none());
    assert!(
        serde_json::from_value::<ProjectConfig>(old_json)
            .unwrap()
            .resource_bindings
            .is_empty()
    );
    let legacy = p
        .create(&alice, "includes 2011".into(), "".into(), c.clone())
        .await
        .unwrap();
    let mut modern_config = c.clone();
    modern_config
        .profile
        .groups
        .retain(|g| g.version != ProtocolVersion::V2011);
    let modern = p
        .create(&alice, "modern editions".into(), "".into(), modern_config)
        .await
        .unwrap();
    let mut tampered = c.clone();
    tampered.resources.insert(
        "scenarios/shared.json".into(),
        source.replace("exact", "edited"),
    );
    assert!(
        p.save(
            &alice,
            legacy.summary.id.clone(),
            1,
            "bad provenance".into(),
            "".into(),
            tampered.clone()
        )
        .await
        .is_err()
    );
    tampered.resource_bindings.clear();
    assert!(
        p.prepare(&tampered).is_ok(),
        "detaching leaves an executable independent scene"
    );

    let export = p
        .export_project(&alice, legacy.summary.id.clone())
        .await
        .unwrap();
    assert_eq!(
        export.document.config.resources["scenarios/shared.json"],
        source
    );
    let imported = p
        .import_document(
            &bob,
            crate::ProjectImportRequest {
                name: "portable scene".into(),
                content: serde_json::to_string(&export.document).unwrap(),
                resources: Default::default(),
                profile: None,
            },
        )
        .await
        .unwrap();
    assert!(
        imported
            .project
            .revision
            .config
            .resource_bindings
            .is_empty()
    );
    assert_eq!(
        imported.project.revision.config.resources["scenarios/shared.json"],
        source
    );
    let cli = p
        .export_profile(&alice, legacy.summary.id.clone())
        .await
        .unwrap();
    assert_eq!(cli.resources["scenarios/shared.json"], source);

    let batch = include_str!("../../../examples/scenarios/batch-location-normal.json");
    p.shared_resource_save(
        &alice,
        id.clone(),
        1,
        "batch v2".into(),
        "".into(),
        SharedResourceData::Scenario {
            content: batch.into(),
        },
    )
    .await
    .unwrap();
    let selections = vec![
        ProjectSelection {
            project_id: modern.summary.id.clone(),
            revision: 1,
        },
        ProjectSelection {
            project_id: legacy.summary.id.clone(),
            revision: 1,
        },
    ];
    assert!(
        p.shared_resource_updates(&alice, id.clone(), 2, selections, true)
            .await
            .is_err()
    );
    for project in [&legacy, &modern] {
        let current = p
            .get(&alice, project.summary.id.clone(), None)
            .await
            .unwrap();
        assert_eq!(current.revision.revision, 1);
        assert_eq!(
            current.revision.config.resources["scenarios/shared.json"],
            source
        );
    }
    let selection = vec![ProjectSelection {
        project_id: modern.summary.id.clone(),
        revision: 1,
    }];
    let (preview, updated) = p
        .shared_resource_updates(&alice, id.clone(), 2, selection, true)
        .await
        .unwrap();
    assert_eq!(preview.projects[0].changes[0].before, source);
    assert_eq!(preview.projects[0].changes[0].after, batch);
    assert_eq!(
        updated[0].revision.config.resources["scenarios/shared.json"],
        batch
    );
    assert_eq!(updated[0].revision.config.resource_bindings[0].revision, 2);
    p.shared_resource_delete(&alice, id, 2).await.unwrap();
    p.save(
        &alice,
        legacy.summary.id,
        1,
        "deleted source still works".into(),
        "".into(),
        c,
    )
    .await
    .unwrap();
    accounts.database().shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn missing_transport_ports_and_forged_inheritance_are_rejected() {
    let (root, accounts, p, alice, _) = setup().await;
    let mut missing = config();
    missing.server_defaults = Some(ProjectServerDefaults {
        host: "localhost".into(),
        tcp_port: Some(3927),
        udp_port: None,
    });
    missing.profile.groups[0].server = Some(ServerOverrides {
        transport: Some(Transport::Udp),
        ..Default::default()
    });
    let error = missing.resolved_profile().unwrap_err();
    assert_eq!(error.code.as_deref(), Some("project.missingTransportPort"));
    assert_eq!(error.message_params["index"], "1");
    assert_eq!(error.message_params["transport"], "UDP");
    assert_eq!(error.path.as_deref(), Some("profile.groups[0].server.port"));
    let tcp_only = p
        .shared_resource_create(
            &alice,
            "tcp only".into(),
            "".into(),
            SharedResourceData::Server {
                host: "localhost".into(),
                tcp_port: Some(3927),
                udp_port: None,
            },
        )
        .await
        .unwrap();
    assert!(
        p.shared_resource_apply(
            &alice,
            tcp_only.summary.id.clone(),
            1,
            ResourceTarget::CommonServer,
            false,
            config()
        )
        .await
        .is_err()
    );
    assert!(
        p.shared_resource_apply(
            &alice,
            tcp_only.summary.id.clone(),
            1,
            ResourceTarget::GroupServer { index: 0 },
            true,
            config()
        )
        .await
        .is_err()
    );
    let applied = p
        .shared_resource_apply(
            &alice,
            tcp_only.summary.id,
            1,
            ResourceTarget::GroupServer { index: 0 },
            false,
            config(),
        )
        .await
        .unwrap();
    assert_eq!(
        applied.profile.groups[0].server.as_ref().unwrap().port,
        Some(3927)
    );
    p.create(&alice, "independent group".into(), "".into(), applied)
        .await
        .unwrap();
    accounts.database().shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn project_dual_ports_resolve_freeze_and_export_without_library() {
    let (root, accounts, p, alice, bob) = setup().await;
    let mut c = config();
    c.server_defaults = Some(ProjectServerDefaults {
        host: "localhost".into(),
        tcp_port: Some(7626),
        udp_port: Some(7627),
    });
    for (index, group) in c.profile.groups.iter_mut().enumerate() {
        group.server = Some(ServerOverrides {
            transport: Some(if index == 2 {
                Transport::Udp
            } else {
                Transport::Tcp
            }),
            ..Default::default()
        });
    }
    c.profile.groups[1].server = Some(ServerOverrides {
        transport: Some(Transport::Udp),
        host: Some("independent.example.test".into()),
        port: Some(9999),
    });
    let original = serde_json::to_value(&c).unwrap();
    let prepared = p.prepare(&c).unwrap();
    let profile = &prepared.effective.profile;
    assert_eq!(profile.groups[0].server(&profile.server).port, 7626);
    assert_eq!(profile.groups[1].server(&profile.server).port, 9999);
    assert_eq!(profile.groups[2].server(&profile.server).port, 7627);
    assert_eq!(serde_json::to_value(&c).unwrap(), original);
    let a = p
        .create(&alice, "dual ports".into(), "".into(), c.clone())
        .await
        .unwrap();
    let exported = p
        .export_project(&alice, a.summary.id.clone())
        .await
        .unwrap();
    assert_eq!(
        serde_json::to_value(&exported.document.config).unwrap(),
        original
    );
    let imported = p
        .import_document(
            &bob,
            crate::ProjectImportRequest {
                name: "portable".into(),
                content: serde_json::to_string(&exported.document).unwrap(),
                resources: Default::default(),
                profile: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(
        p.prepare(&imported.project.revision.config)
            .unwrap()
            .effective
            .profile
            .groups[2]
            .server(&profile.server)
            .port,
        7627
    );
    let cli = p.export_profile(&alice, a.summary.id).await.unwrap();
    assert_eq!(cli.profile.groups[2].server(&cli.profile.server).port, 7627);
    assert_eq!(
        cli.profile.groups[1].server(&cli.profile.server).host,
        "independent.example.test"
    );
    let mut untrusted = exported.document.clone();
    untrusted.config.resource_bindings.push(ResourceBinding {
        target: ResourceTarget::GroupServer { index: 1 },
        resource_id: "unavailable-source".into(),
        revision: 1,
        name: "untrusted provenance".into(),
        inherited: true,
    });
    let imported = p
        .import_document(
            &bob,
            crate::ProjectImportRequest {
                name: "untrusted links".into(),
                content: serde_json::to_string(&untrusted).unwrap(),
                resources: Default::default(),
                profile: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(
        imported
            .project
            .revision
            .config
            .resolved_profile()
            .unwrap()
            .groups[1]
            .server(&cli.profile.server)
            .port,
        9999
    );
    assert_eq!(
        cli.profile.groups[0].range.start.as_str(),
        c.profile.groups[0].range.start.as_str()
    );
    c.server_defaults.as_mut().unwrap().udp_port = None;
    let error = p.prepare(&c).unwrap_err();
    assert!(error.message.contains("UDP"));
    assert!(serde_json::to_string(&error).unwrap().contains("groups[2]"));
    c.profile.groups[2].server.as_mut().unwrap().port = Some(8888);
    p.prepare(&c).unwrap();
    assert_eq!(
        prepared.effective.profile.groups[2]
            .server(&profile.server)
            .port,
        7627,
        "prepared snapshot is immutable"
    );
    c.server_defaults = None;
    assert_eq!(
        c.resolved_profile().unwrap().groups[0]
            .server(&c.profile.server)
            .port,
        c.profile.server.port,
        "legacy semantics remain intact"
    );
    accounts.database().shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn pinned_dual_defaults_validate_unused_port_and_allow_udp_only_targets() {
    let (root, accounts, p, alice, _) = setup().await;
    let source = p
        .shared_resource_create(&alice, "dual".into(), "".into(), server(4000))
        .await
        .unwrap();
    let mut c = config();
    apply_resource(&mut c, &source, &ResourceTarget::CommonServer, false).unwrap();
    c.server_defaults.as_mut().unwrap().udp_port = Some(7777);
    assert!(
        p.create(&alice, "forged".into(), "".into(), c)
            .await
            .is_err()
    );
    let udp = p
        .shared_resource_create(
            &alice,
            "udp".into(),
            "".into(),
            SharedResourceData::Server {
                host: "localhost".into(),
                tcp_port: None,
                udp_port: Some(3721),
            },
        )
        .await
        .unwrap();
    let mut c = config();
    for group in &mut c.profile.groups {
        group.server = Some(ServerOverrides {
            transport: Some(Transport::Udp),
            ..Default::default()
        });
    }
    apply_resource(&mut c, &udp, &ResourceTarget::CommonServer, false).unwrap();
    assert_eq!(c.profile.server.transport, Transport::Udp);
    p.create(&alice, "udp only".into(), "".into(), c)
        .await
        .unwrap();
    accounts.database().shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
