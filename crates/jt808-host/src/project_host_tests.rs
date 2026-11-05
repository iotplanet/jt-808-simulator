use super::*;
use crate::storage::identity;
use jt808_protocol::ErrorCategory;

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
                limit: 10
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
                limit: 10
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
