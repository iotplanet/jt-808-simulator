use super::*;
use crate::{ProjectCall, ProjectDocument, ProjectHost, ProjectHostOptions};
use serde_json::json;

async fn fixture() -> (
    std::path::PathBuf,
    ProjectHost,
    AuthenticatedUser,
    AuthenticatedUser,
) {
    let root = std::env::temp_dir().join(format!("jt808-private-events-{}", identity()));
    let host = ProjectHost::open(
        &root,
        ProjectHostOptions {
            events: ProjectEventOptions {
                replay_count: 2,
                ..Default::default()
            },
            ..Default::default()
        },
    )
    .await
    .unwrap();
    let mut users = Vec::new();
    for name in ["alice", "bob"] {
        host.accounts()
            .register(name, "test-password")
            .await
            .unwrap();
        users.push(
            host.accounts()
                .authenticate(
                    &host
                        .accounts()
                        .login(name, "test-password")
                        .await
                        .unwrap()
                        .token,
                )
                .await
                .unwrap(),
        );
    }
    (root, host, users.remove(0), users.remove(0))
}
async fn create(host: &ProjectHost, user: &AuthenticatedUser, name: &str) -> String {
    let doc: ProjectDocument = serde_json::from_str(include_str!(
        "../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    let result = host
        .call(
            user,
            ProjectCall::ProjectCreate {
                name: name.into(),
                description: "private".into(),
                config: doc.config,
            },
        )
        .await
        .unwrap();
    result["summary"]["id"].as_str().unwrap().into()
}
#[tokio::test]
async fn private_sequences_ignore_other_users_and_foreign_cursors_only_resync_owned_data() {
    let (root, host, alice, bob) = fixture().await;
    let a = host.subscribe(&alice).await.unwrap();
    let b = host.subscribe(&bob).await.unwrap();
    create(&host, &alice, "alice-secret").await;
    let initial = host.events_since(&alice, &a, "").await.unwrap();
    assert_eq!(initial.len(), 1);
    assert_eq!(initial[0].kind, "snapshot");
    let cursor = initial[0].cursor.clone();
    assert_eq!(initial[0].snapshot.projects[0].name, "alice-secret");
    create(&host, &bob, "bob-private").await;
    let bfirst = host.events_since(&bob, &b, "").await.unwrap();
    assert!(
        host.events_since(&alice, &a, &cursor)
            .await
            .unwrap()
            .is_empty()
    );
    let resync = host.events_since(&bob, &b, &cursor).await.unwrap();
    assert_eq!(resync[0].kind, "resync");
    assert_eq!(resync[0].snapshot.projects[0].name, "bob-private");
    assert!(!json!(resync).to_string().contains("alice-secret"));
    assert_eq!(
        host.events_since(&bob, &a, "").await.unwrap_err().category,
        ErrorCategory::NotFound
    );
    create(&host, &alice, "alice-second").await;
    let next = host.events_since(&alice, &a, &cursor).await.unwrap();
    assert_eq!(next.len(), 1);
    assert_eq!(next[0].kind, "update");
    assert_eq!(
        next[0]
            .cursor
            .rsplit(':')
            .next()
            .unwrap()
            .parse::<u64>()
            .unwrap(),
        cursor.rsplit(':').next().unwrap().parse::<u64>().unwrap() + 1
    );
    assert!(
        host.events_since(&bob, &b, &bfirst[0].cursor)
            .await
            .unwrap()
            .is_empty()
    );
    host.accounts().logout(&alice).await.unwrap();
    assert_eq!(
        host.events_since(&alice, &a, &next[0].cursor)
            .await
            .unwrap_err()
            .category,
        ErrorCategory::Authentication
    );
    drop(a);
    drop(b);
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn slow_consumers_resync_and_snapshots_keep_a_matching_atomic_cursor() {
    let (root, host, alice, bob) = fixture().await;
    let sub = host.subscribe(&alice).await.unwrap();
    let initial = host.snapshot(&alice).await.unwrap();
    let mut cursor = initial.cursor.clone();
    for n in 0..6 {
        create(&host, &alice, &format!("p-{n}")).await;
        let snapshot = host.snapshot(&alice).await.unwrap();
        assert_eq!(snapshot.total_projects, n + 1);
        cursor = snapshot.cursor;
    }
    let gap = host
        .events_since(&alice, &sub, &initial.cursor)
        .await
        .unwrap();
    assert_eq!(gap.len(), 1);
    assert_eq!(gap[0].kind, "resync");
    assert_eq!(gap[0].cursor, cursor);
    assert_eq!(gap[0].snapshot.total_projects, 6);
    assert_eq!(gap[0].snapshot.cursor, gap[0].cursor);
    assert!(
        host.events_since(&alice, &sub, &cursor)
            .await
            .unwrap()
            .is_empty()
    );
    let reader_host = host.clone();
    let reader_user = alice.clone();
    let reader = tokio::spawn(async move {
        let mut last = 0u64;
        for _ in 0..20 {
            let snapshot = reader_host.snapshot(&reader_user).await.unwrap();
            let n = snapshot
                .cursor
                .rsplit(':')
                .next()
                .unwrap()
                .parse::<u64>()
                .unwrap();
            assert!(n >= last);
            assert_eq!(snapshot.projects.len() as u64, snapshot.total_projects);
            last = n;
            tokio::task::yield_now().await;
        }
    });
    for n in 6..16 {
        create(&host, &alice, &format!("p-{n}")).await;
        create(&host, &bob, &format!("b-{n}")).await;
    }
    reader.await.unwrap();
    let final_snapshot = host.snapshot(&alice).await.unwrap();
    assert_eq!(final_snapshot.total_projects, 16);
    assert!(
        host.events_since(&alice, &sub, &final_snapshot.cursor)
            .await
            .unwrap()
            .is_empty()
    );
    drop(sub);
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
