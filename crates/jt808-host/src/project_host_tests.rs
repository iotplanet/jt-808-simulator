use super::*;
use crate::storage::identity;
use jt808_protocol::ErrorCategory;

#[tokio::test]
async fn run_history_totals_are_project_scoped_and_stale_pages_return_the_last_page() {
    let root = std::env::temp_dir().join(format!("jt808-history-count-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    for username in ["alice", "bob"] {
        host.accounts()
            .register(username, "test-password")
            .await
            .unwrap();
    }
    let mut users = Vec::new();
    for username in ["alice", "bob"] {
        let login = host
            .accounts()
            .login(username, "test-password")
            .await
            .unwrap();
        users.push(host.accounts().authenticate(&login.token).await.unwrap());
    }
    let alice = &users[0];
    let bob = &users[1];
    let document: ProjectDocument = serde_json::from_str(include_str!(
        "../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    let mut projects = Vec::new();
    for (owner, name) in [
        (alice, "history"),
        (alice, "other"),
        (bob, "foreign"),
        (alice, "empty"),
    ] {
        projects.push(
            host.projects()
                .create(owner, name.into(), "".into(), document.config.clone())
                .await
                .unwrap(),
        );
    }
    let owned_project = projects[0].summary.id.clone();
    let empty_project = projects[3].summary.id.clone();
    let seeds: Vec<_> = projects
        .iter()
        .zip([20, 7, 3, 0])
        .enumerate()
        .map(|(project_index, (project, count))| {
            (
                if project_index == 2 {
                    bob.id()
                } else {
                    alice.id()
                }
                .to_owned(),
                project.summary.id.clone(),
                project_index,
                count,
            )
        })
        .collect();
    host.database.transaction(move |tx| {
        let health = serde_json::to_string(&RunHealth::default()).map_err(io_error)?;
        let now = crate::storage::timestamp();
        for (owner, project, project_index, count) in seeds {
            for index in 0..count {
                tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,outcome,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES (?1,?2,?3,1,?1,'finished','passed',?4,'{}',?5,?5,1)",
                    rusqlite::params![format!("history-{project_index}-{index:04}"), owner, project, health, now]).map_err(io_error)?;
            }
        }
        Ok(())
    }).await.unwrap();
    let request = |project_id: &str, offset, limit| ProjectCall::RunHistory {
        project_id: project_id.into(),
        offset,
        limit,
    };
    let first = host
        .call(alice, request(&owned_project, 0, 20))
        .await
        .unwrap();
    assert_eq!(first["total"], 20);
    assert_eq!(first["offset"], 0);
    assert_eq!(first["limit"], 20);
    assert_eq!(first["entries"].as_array().unwrap().len(), 20);
    assert_eq!(first["entries"][0]["id"], "history-0-0019");
    // An exact multiple of the page size has no additional empty page.
    let past_end = host
        .call(alice, request(&owned_project, 20, 20))
        .await
        .unwrap();
    assert_eq!(past_end, first);
    let last = host
        .call(alice, request(&owned_project, 10, 10))
        .await
        .unwrap();
    assert_eq!(last["total"], 20);
    assert_eq!(last["offset"], 10);
    assert_eq!(last["entries"].as_array().unwrap().len(), 10);
    assert_eq!(last["entries"][0]["id"], "history-0-0009");
    assert_eq!(
        host.call(alice, request(&owned_project, u32::MAX, 10))
            .await
            .unwrap(),
        last
    );
    let empty = host
        .call(alice, request(&empty_project, 40, 20))
        .await
        .unwrap();
    assert_eq!(empty, json!({"entries":[],"total":0,"offset":0,"limit":20}));
    assert_eq!(
        host.call(bob, request(&owned_project, 0, 20))
            .await
            .unwrap_err(),
        host.call(bob, request("absent", 0, 20)).await.unwrap_err()
    );
    for limit in [0, 101] {
        assert!(
            host.call(alice, request(&owned_project, 0, limit))
                .await
                .is_err()
        );
    }
    let owner = alice.id().to_owned();
    let project = owned_project.clone();
    host.database.transaction(move |tx| {
        tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,outcome,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES ('history-0-0020',?1,?2,1,'new-run','finished','passed',?3,'{}',?4,?4,1)",
            rusqlite::params![owner, project, serde_json::to_string(&RunHealth::default()).map_err(io_error)?, crate::storage::timestamp()]).map_err(io_error)?;
        Ok(())
    }).await.unwrap();
    let partial = host
        .call(alice, request(&owned_project, 20, 20))
        .await
        .unwrap();
    assert_eq!(partial["total"], 21);
    assert_eq!(partial["offset"], 20);
    assert_eq!(partial["entries"].as_array().unwrap().len(), 1);
    // Retention can shrink history while the selected page is open.
    host.database
        .transaction(move |tx| {
            tx.execute(
                "DELETE FROM runs WHERE id LIKE 'history-0-%' AND id >= 'history-0-0005'",
                [],
            )
            .map_err(io_error)?;
            Ok(())
        })
        .await
        .unwrap();
    let shrunk = host
        .call(alice, request(&owned_project, 10, 10))
        .await
        .unwrap();
    assert_eq!(shrunk["total"], 5);
    assert_eq!(shrunk["offset"], 0);
    assert_eq!(shrunk["entries"].as_array().unwrap().len(), 5);
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn authenticated_operation_surface_rejects_owner_fields_and_foreign_subresources() {
    let root = std::env::temp_dir().join(format!("jt808-host-contract-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("alice", "test-password")
        .await
        .unwrap();
    host.accounts()
        .register("bob", "test-password")
        .await
        .unwrap();
    let alice = host
        .accounts()
        .authenticate(
            &host
                .accounts()
                .login("alice", "test-password")
                .await
                .unwrap()
                .token,
        )
        .await
        .unwrap();
    let bob = host
        .accounts()
        .authenticate(
            &host
                .accounts()
                .login("bob", "test-password")
                .await
                .unwrap()
                .token,
        )
        .await
        .unwrap();
    let doc: ProjectDocument = serde_json::from_str(include_str!(
        "../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    let mut config = doc.config;
    config.profile.scenario = "scenarios/no-network.json".into();
    config.execution.recovery = RecoveryEntry::Disabled {};
    config.resources.insert(
        "scenarios/no-network.json".into(),
        json!({"formatVersion":1,"name":"no-network","steps":[]}).to_string(),
    );
    for group in &mut config.profile.groups {
        group.count = 1;
    }
    let created = host
        .call(
            &alice,
            ProjectCall::ProjectCreate {
                name: "same name".into(),
                description: "private".into(),
                config: config.clone(),
            },
        )
        .await
        .unwrap();
    let id = created["summary"]["id"].as_str().unwrap().to_owned();
    host.call(
        &bob,
        ProjectCall::ProjectCreate {
            name: "same name".into(),
            description: "other".into(),
            config,
        },
    )
    .await
    .unwrap();
    let group = host
        .call(
            &alice,
            ProjectCall::ProjectsStart(StartProjectsRequest {
                control_epoch: "0".into(),
                request_id: "private-start".into(),
                projects: vec![ProjectSelection {
                    project_id: id.clone(),
                    revision: 1,
                }],
            }),
        )
        .await
        .unwrap();
    let run = group["members"][0]["runId"].as_str().unwrap().to_owned();
    let query = json!({"terminalId":null,"from":null,"until":null,"before":null,"limit":10});
    let operations = vec![
        ("projectGet", json!({"projectId":id,"revision":null})),
        ("projectCopy", json!({"projectId":id,"name":"stolen"})),
        ("projectDelete", json!({"projectId":id})),
        ("projectAutoRun", json!({"projectId":id,"enabled":false})),
        ("projectIntent", json!({"projectId":id})),
        ("projectRetention", json!({"projectId":id})),
        ("projectExport", json!({"projectId":id})),
        ("profileExport", json!({"projectId":id})),
        (
            "projectResource",
            json!({"projectId":id,"revision":null,"name":"scenarios/no-network.json"}),
        ),
        ("runHistory", json!({"projectId":id,"offset":0,"limit":10})),
        ("runGet", json!({"runId":run})),
        ("runFrozen", json!({"runId":run})),
        ("runMonitor", json!({"runId":run})),
        ("runReport", json!({"runId":run})),
        ("runEvent", json!({"runId":run,"eventId":"missing"})),
        ("runPacket", json!({"runId":run,"eventId":"missing"})),
        ("runAnomaly", json!({"runId":run,"anomalyId":"missing"})),
        ("runPackets", json!({"runId":run,"query":query})),
        ("runAnomalies", json!({"runId":run,"query":query})),
        ("runMetrics", json!({"runId":run,"query":query})),
        (
            "runEvents",
            json!({"runId":run,"terminalId":null,"offset":0,"limit":10}),
        ),
        (
            "runScenario",
            json!({"runId":run,"terminalId":"missing","offset":0,"limit":10}),
        ),
        (
            "runSend",
            json!({"runId":run,"terminalId":"missing","body":{"type":"heartbeat"},"rawHex":null}),
        ),
        (
            "runAdvance",
            json!({"runId":run,"terminalId":"missing","expectedPath":"missing"}),
        ),
        (
            "referenceSessions",
            json!({"runId":run,"terminalId":"missing","page":0,"limit":10}),
        ),
        (
            "referenceObserve",
            json!({"runId":run,"terminalId":"missing","enabled":true}),
        ),
        ("runGroup", json!({"groupId":group["id"]})),
        ("requestResult", json!({"requestId":"private-start"})),
    ];
    for (operation, input) in operations {
        let request: ProjectCall =
            serde_json::from_value(json!({"operation":operation,"input":input})).unwrap();
        let error = host.call(&bob, request).await.unwrap_err();
        let mut absent = input;
        for key in ["projectId", "runId", "groupId", "requestId"] {
            if let Some(value) = absent.get_mut(key) {
                *value = json!("absent");
            }
        }
        let request: ProjectCall =
            serde_json::from_value(json!({"operation":operation,"input":absent})).unwrap();
        assert_eq!(
            error,
            host.call(&bob, request).await.unwrap_err(),
            "{operation}"
        );
        assert_eq!(error.category, ErrorCategory::NotFound, "{operation}");
    }
    assert!(
        serde_json::from_value::<ProjectCall>(
            json!({"operation":"projectGet","input":{"projectId":id,"owner":alice.id()}})
        )
        .is_err()
    );
    assert!(
        serde_json::from_value::<ProjectCall>(
            json!({"operation":"projectList","input":{"offset":0,"limit":10},"userId":alice.id()})
        )
        .is_err()
    );
    for operation in [
        "start",
        "stop",
        "resources",
        "resourceSave",
        "referenceConfigure",
    ] {
        assert!(
            serde_json::from_value::<ProjectCall>(json!({"operation":operation,"input":{}}))
                .is_err()
        );
    }
    let session = host.accounts().session(&alice).await.unwrap();
    assert_eq!(session.user.id, alice.id());
    host.accounts().logout(&alice).await.unwrap();
    assert_eq!(
        host.call(&alice, ProjectCall::Capabilities {})
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Authentication
    );
    assert_eq!(
        host.call(
            &alice,
            ProjectCall::ProjectList {
                offset: 0,
                limit: 10,
                sort: ProjectSort::default()
            }
        )
        .await
        .unwrap_err()
        .category,
        ErrorCategory::Authentication
    );
    assert_eq!(
        host.call(
            &bob,
            ProjectCall::ProjectList {
                offset: 0,
                limit: 10,
                sort: ProjectSort::default()
            }
        )
        .await
        .unwrap()
        .as_array()
        .unwrap()
        .len(),
        1
    );
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn reports_preserve_the_actual_web_or_desktop_execution_location() {
    for location in ["web-server", "desktop-local"] {
        let root = std::env::temp_dir().join(format!("jt808-report-origin-{}", identity()));
        let host = ProjectHost::open(
            &root,
            ProjectHostOptions {
                execution_location: location.into(),
                ..Default::default()
            },
        )
        .await
        .unwrap();
        host.accounts()
            .register("alice", "test-password")
            .await
            .unwrap();
        let user = host
            .accounts()
            .authenticate(
                &host
                    .accounts()
                    .login("alice", "test-password")
                    .await
                    .unwrap()
                    .token,
            )
            .await
            .unwrap();
        let mut config:ProjectConfig=serde_json::from_value(json!({"profile":{"formatVersion":1,"server":{"transport":"tcp","host":"127.0.0.1","port":3927},"scenario":"scenarios/empty.json","duration":"10ms","rampUp":"0s","groups":[{"version":"2019","range":{"start":"00000000000000000001","end":"00000000000000000001"},"count":1}]},"resources":{"scenarios/empty.json":"{\"formatVersion\":1,\"name\":\"no network\",\"steps\":[]}"},"execution":{"duration":{"mode":"finite","duration":"10ms"},"reconnect":{"mode":"finite","attempts":0},"failure":"continue","recovery":{"source":"disabled"}},"retention":{},"reference":null})).unwrap();
        config.profile.limits.shutdown_grace = "10ms".parse().unwrap();
        let created = host
            .call(
                &user,
                ProjectCall::ProjectCreate {
                    name: "origin".into(),
                    description: "".into(),
                    config,
                },
            )
            .await
            .unwrap();
        let project = created["summary"]["id"].as_str().unwrap().to_owned();
        let group = host
            .call(
                &user,
                ProjectCall::ProjectsStart(StartProjectsRequest {
                    control_epoch: "0".into(),
                    request_id: "origin".into(),
                    projects: vec![ProjectSelection {
                        project_id: project,
                        revision: 1,
                    }],
                }),
            )
            .await
            .unwrap();
        let run = group["members"][0]["runId"].as_str().unwrap().to_owned();
        let report = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                if let Ok(report) = host
                    .call(
                        &user,
                        ProjectCall::RunReport {
                            run_id: run.clone(),
                        },
                    )
                    .await
                {
                    break report;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        assert_eq!(report["environment"]["executionLocation"], location);
        host.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
}
