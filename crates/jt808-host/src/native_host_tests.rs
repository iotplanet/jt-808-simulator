use super::*;
use serde_json::json;

#[tokio::test]
async fn remembered_login_survives_window_and_host_restart_until_explicit_logout() {
    let root = std::env::temp_dir().join(format!("jt808-native-remember-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("alice", "test-password")
        .await
        .unwrap();
    let native = NativeProjectHost::new(host.clone());
    let first = native
        .login_with_remember("main", "alice", "test-password", true)
        .await
        .unwrap();
    assert!(first.notice.is_none());
    let saved = crate::remembered_session::read(&root).unwrap().unwrap();
    assert!(
        !std::fs::read_to_string(root.join(crate::remembered_session::FILE_NAME))
            .unwrap()
            .contains("test-password")
    );
    assert!(json!(first).get("token").is_none());
    let window_user = native.user("main", &first.generation).await.unwrap();
    native.close_window("main").await.unwrap();
    assert!(host.accounts().validate(&window_user).await.is_err());
    assert!(host.accounts().authenticate(&saved.token).await.is_ok());
    let reopened = native.session("main").await.unwrap().unwrap();
    assert_ne!(reopened.generation, first.generation);
    assert_eq!(reopened.session.expires_at, first.session.expires_at);
    let second = native.session("second").await.unwrap().unwrap();
    assert_ne!(second.generation, reopened.generation);
    native.close_window("main").await.unwrap();
    native.close_window("second").await.unwrap();
    host.shutdown().await.unwrap();
    drop(native);
    drop(host);

    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    let native = NativeProjectHost::new(host.clone());
    let restored = native.session("main").await.unwrap().unwrap();
    assert_eq!(restored.session.user.username, "alice");
    assert_eq!(restored.session.expires_at, first.session.expires_at);
    let other = native.session("other").await.unwrap().unwrap();
    native.logout("main", &restored.generation).await.unwrap();
    assert!(!root.join(crate::remembered_session::FILE_NAME).exists());
    assert!(host.accounts().authenticate(&saved.token).await.is_err());
    assert!(native.session("main").await.unwrap().is_none());
    assert!(native.session("new-window").await.unwrap().is_none());
    assert!(native.user("other", &other.generation).await.is_ok());
    native.close_window("other").await.unwrap();
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn remembered_login_is_replaced_only_after_valid_login_and_revoked_on_password_change() {
    let root = std::env::temp_dir().join(format!("jt808-native-remember-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("alice", "test-password")
        .await
        .unwrap();
    host.accounts()
        .register("bob", "test-password")
        .await
        .unwrap();
    let native = NativeProjectHost::new(host.clone());
    native
        .login_with_remember("a", "alice", "test-password", true)
        .await
        .unwrap();
    let alice = crate::remembered_session::read(&root).unwrap().unwrap();
    assert!(
        native
            .login_with_remember("a", "bob", "wrong-password", true)
            .await
            .is_err()
    );
    assert_eq!(
        crate::remembered_session::read(&root)
            .unwrap()
            .unwrap()
            .token,
        alice.token
    );
    native
        .login_with_remember("b", "bob", "test-password", true)
        .await
        .unwrap();
    assert!(host.accounts().authenticate(&alice.token).await.is_err());
    let bob = crate::remembered_session::read(&root).unwrap().unwrap();
    // A different account signing out must not clear Bob's device credential.
    let a = native.session("a").await.unwrap().unwrap();
    native.logout("a", &a.generation).await.unwrap();
    assert_eq!(
        crate::remembered_session::read(&root)
            .unwrap()
            .unwrap()
            .token,
        bob.token
    );
    let b = native.session("b").await.unwrap().unwrap();
    native
        .change_password("b", &b.generation, "test-password", "new-password")
        .await
        .unwrap();
    assert!(!root.join(crate::remembered_session::FILE_NAME).exists());
    assert!(host.accounts().authenticate(&bob.token).await.is_err());
    assert!(native.session("b").await.unwrap().is_none());
    native
        .login_with_remember("b", "bob", "new-password", true)
        .await
        .unwrap();
    let bob = crate::remembered_session::read(&root).unwrap().unwrap();
    let normal = native.login("b", "bob", "new-password").await.unwrap();
    assert!(!root.join(crate::remembered_session::FILE_NAME).exists());
    assert!(host.accounts().authenticate(&bob.token).await.is_err());
    native.close_window("b").await.unwrap();
    assert!(native.user("b", &normal.generation).await.is_err());
    assert!(native.session("b").await.unwrap().is_none());
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn unavailable_remembered_file_does_not_block_manual_login_or_persist_unusable_sessions() {
    let root = std::env::temp_dir().join(format!("jt808-native-remember-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    host.accounts()
        .register("alice", "test-password")
        .await
        .unwrap();
    let native = NativeProjectHost::new(host.clone());
    std::fs::create_dir(root.join(crate::remembered_session::FILE_NAME)).unwrap();
    assert!(native.session("main").await.unwrap().is_none());
    let account = native
        .login_with_remember("main", "alice", "test-password", true)
        .await
        .unwrap();
    assert!(account.notice.as_deref().unwrap().contains("已登录"));
    assert!(native.user("main", &account.generation).await.is_ok());
    let count: usize = host
        .accounts()
        .database()
        .call(|c| {
            c.query_row("SELECT COUNT(*) FROM sessions", [], |r| r.get(0))
                .map_err(crate::storage::io_error)
        })
        .await
        .unwrap();
    assert_eq!(count, 1);
    native.close_window("main").await.unwrap();
    assert!(native.session("main").await.unwrap().is_none());
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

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
                    limit: 10,
                    sort: ProjectSort::default()
                }
            )
            .await
            .unwrap(),
        json!([])
    );
    // Native generations are window scoped, even when two windows use the same account.
    let dashboard = native
        .call("left", &next.generation, ProjectCall::Dashboard {})
        .await
        .unwrap();
    assert_eq!(dashboard["projects"]["total"], 0);
    let activity = || ProjectCall::DashboardActivity {
        from: "2026-11-08T00:00:00Z".into(),
        until: "2026-11-09T00:00:00Z".into(),
    };
    assert_eq!(
        native
            .call("left", &next.generation, activity())
            .await
            .unwrap()["hours"],
        json!([])
    );
    assert!(
        native
            .call("right", &next.generation, activity())
            .await
            .is_err()
    );
    assert!(
        native
            .call("right", &next.generation, ProjectCall::Dashboard {})
            .await
            .is_err()
    );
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
