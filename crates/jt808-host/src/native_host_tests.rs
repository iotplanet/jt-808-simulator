use super::*;
use serde_json::json;

#[tokio::test]
async fn windows_keep_private_sessions_events_files_and_stale_generations() {
    let root = std::env::temp_dir().join(format!("jt808-native-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    for name in ["alice", "bob"] {
        host.accounts()
            .register(name, "test-password")
            .await
            .unwrap();
    }
    let native = NativeProjectHost::new(host.clone());
    assert!(native.session("left").await.unwrap().is_none());
    assert!(
        native
            .call("left", "forged", ProjectCall::Snapshot {})
            .await
            .is_err()
    );
    let a = native
        .login("left", "alice", "test-password")
        .await
        .unwrap();
    let b = native.login("right", "bob", "test-password").await.unwrap();
    let mut sa = native
        .subscribe("left", &a.generation, "left-sub".into())
        .await
        .unwrap();
    let sb = native
        .subscribe("right", &b.generation, "right-sub".into())
        .await
        .unwrap();
    let doc: ProjectDocument = serde_json::from_str(include_str!(
        "../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    let project = native
        .call(
            "left",
            &a.generation,
            ProjectCall::ProjectCreate {
                name: "alice-secret".into(),
                description: "".into(),
                config: doc.config,
            },
        )
        .await
        .unwrap();
    let id = project["summary"]["id"].as_str().unwrap();
    let own = sa.events_since("").await.unwrap();
    assert_eq!(own[0].generation, a.generation);
    assert_eq!(own[0].subscription_id, "left-sub");
    let other = sb.events_since(&own[0].event.cursor).await.unwrap();
    assert_eq!(other[0].event.kind, "resync");
    assert!(other[0].event.snapshot.projects.is_empty());
    assert!(!json!(other).to_string().contains("alice-secret"));
    for missing in [id, "absent"] {
        let error = native
            .call(
                "right",
                &b.generation,
                ProjectCall::ProjectExport {
                    project_id: missing.into(),
                },
            )
            .await
            .unwrap_err();
        assert_eq!(error.category, ErrorCategory::NotFound);
        assert_eq!(error.message, "resource not found");
    }
    assert!(
        serde_json::from_value::<ProjectCall>(
            json!({"operation":"projectGet","input":{"projectId":id,"owner":a.session.user.id}})
        )
        .is_err()
    );
    let next = native.login("left", "bob", "test-password").await.unwrap();
    assert_ne!(next.generation, a.generation);
    assert!(
        native
            .call(
                "left",
                &a.generation,
                ProjectCall::ProjectExport {
                    project_id: id.into()
                }
            )
            .await
            .is_err()
    );
    assert!(sa.events_since("").await.is_err());
    assert!(sa.changed().await.is_err());
    assert_eq!(
        native
            .call(
                "left",
                &next.generation,
                ProjectCall::ProjectList {
                    offset: 0,
                    limit: 10
                }
            )
            .await
            .unwrap(),
        json!([])
    );
    // Native generations are window scoped, even when two windows use the same account.
    assert!(
        native
            .call("right", &next.generation, ProjectCall::Snapshot {})
            .await
            .is_err()
    );
    native
        .change_password("left", &next.generation, "test-password", "next-password")
        .await
        .unwrap();
    assert!(sb.events_since("").await.is_err());
    assert!(native.session("right").await.unwrap().is_none());
    assert!(native.user("right", &b.generation).await.is_err());
    let signed = native.login("right", "bob", "next-password").await.unwrap();
    native.close_window("right").await.unwrap();
    assert!(native.user("right", &signed.generation).await.is_err());
    drop(sa);
    drop(sb);
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
