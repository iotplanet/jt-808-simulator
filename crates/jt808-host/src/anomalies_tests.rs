use super::*;
use crate::storage::timestamp;
use crate::{AccountService, ProjectDocument, ProjectService, RunHealth};

fn event(id: u32, status: &str) -> TimelineEntry {
    TimelineEntry {
        id: format!("event-{id}"),
        task_id: "run".into(),
        source: "terminal".into(),
        terminal_id: Some("terminal".into()),
        message_id: Some(0x200),
        direction: if status == "sent" { "send" } else { "state" }.into(),
        status: status.into(),
        timestamp: format!("2026-11-03T00:00:{:02}+00:00", id % 60),
        request_id: None,
        detail: json!({"frame":"7E0000007E","padding":"x".repeat(100)}),
    }
}
fn query() -> PacketQuery {
    PacketQuery {
        terminal_id: None,
        from: None,
        until: None,
        before: None,
        limit: 100,
    }
}

#[tokio::test(start_paused = true)]
async fn repeated_faults_merge_without_extending_deadline_and_all_memory_is_bounded() {
    let retention = RetentionPolicy {
        anomaly_bytes: 16 * 1024,
        anomaly_after_seconds: 2,
        ..Default::default()
    };
    let mut capture = Capture::new(&retention);
    capture.observe(&event(0, "sent"));
    capture.observe(&event(1, "timeout"));
    capture.observe(&event(2, "sent"));
    for id in 3..10003 {
        capture.observe(&event(id, "timeout"));
    }
    assert_eq!(capture.windows.len(), 1);
    assert!(capture.cache_bytes <= 16 * 1024);
    assert!(capture.window_bytes <= 16 * 1024);
    let window = capture.windows.values().next().unwrap();
    assert_eq!(window.context.summary.occurrences, 10001);
    assert!(window.context.summary.omitted_events > 0);
    assert!(window.context.events.iter().any(|e| e.id == "event-0"));
    assert!(window.context.events.iter().any(|e| e.id == "event-2"));
    tokio::time::advance(Duration::from_secs(3)).await;
    capture.expire(false);
    assert!(capture.windows.is_empty());
    assert_eq!(capture.ready.len(), 1);
    // Unflushed IO is also bounded: repeated windows cannot accumulate forever.
    for id in 0..100 {
        let mut e = event(id, "reconnect");
        e.terminal_id = Some(format!("terminal-{id}"));
        capture.observe(&e);
    }
    assert!(capture.windows.len() + capture.ready.len() <= MAX_WINDOWS);
    assert!(capture.window_bytes <= 16 * 1024);
    assert!(
        capture.gaps.contains_key("anomalyMemoryBudget")
            || capture.gaps.contains_key("anomalyWindowCapacity")
    );
    let mut roomy = Capture::new(&RetentionPolicy::default());
    for id in 0..100 {
        let mut e = event(id, "reconnect");
        e.terminal_id = Some(format!("terminal-{id}"));
        roomy.observe(&e);
    }
    assert_eq!(roomy.windows.len(), MAX_WINDOWS);
    assert!(roomy.gaps.contains_key("anomalyWindowCapacity"));
    let mut step = event(11, "stepFailed");
    step.source = "scenario".into();
    step.detail = json!({"stepPath":"steps[1]","error":{"category":"assertion"}});
    assert_eq!(trigger(&step).as_deref(), Some("stepFailure:steps[1]"));
}

#[tokio::test]
async fn anomaly_evidence_outlives_packet_retention_and_is_owned_budgeted_and_verified() {
    let root = std::env::temp_dir().join(format!("jt808-anomalies-{}", identity()));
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
    let document: ProjectDocument = serde_json::from_str(include_str!(
        "../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    let project = ProjectService::new(&accounts, 1000)
        .create(
            &alice,
            "anomaly test".into(),
            "".into(),
            document.config.clone(),
        )
        .await
        .unwrap()
        .summary
        .id;
    let owner = alice.id().to_owned();
    let selected = project.clone();
    db.transaction(move |tx| {
        tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES ('run',?1,?2,1,'test','finished',?3,?4,?5,?5,1)",params![owner,selected,json!(RunHealth::default()).to_string(),json!(document.config).to_string(),timestamp()]).map_err(io_error)?;Ok(())
    }).await.unwrap();
    let retention = RetentionPolicy {
        recent_bytes: 1,
        anomaly_bytes: 8192,
        anomaly_after_seconds: 0,
        ..Default::default()
    };
    let journal = crate::packet_journal::PacketJournal::open(
        db.clone(),
        alice.id().into(),
        project.clone(),
        "run".into(),
        retention.clone(),
    )
    .unwrap();
    journal.append(event(0, "sent"));
    journal.append(event(1, "timeout"));
    journal.append(event(2, "sent"));
    journal.close().await.unwrap();
    assert!(
        crate::packet_journal::page(&db, &alice, "run".into(), query())
            .await
            .unwrap()
            .entries
            .is_empty()
    );
    let p = page(&db, &alice, "run".into(), query()).await.unwrap();
    assert_eq!(p.entries.len(), 1);
    let id = p.entries[0].id.clone();
    let AnomalyBody::Available { context } =
        body(&db, &alice, "run".into(), id.clone()).await.unwrap()
    else {
        panic!()
    };
    assert!(context.events.iter().any(|e| e.id == "event-0"));
    assert!(context.events.iter().any(|e| e.id == "event-1"));
    for run in ["run", "unknown"] {
        assert_eq!(
            page(&db, &bob, run.into(), query())
                .await
                .unwrap_err()
                .category,
            jt808_protocol::ErrorCategory::NotFound
        );
        assert_eq!(
            body(&db, &bob, run.into(), id.clone())
                .await
                .unwrap_err()
                .category,
            jt808_protocol::ErrorCategory::NotFound
        );
    }
    std::fs::write(root.join(format!("anomalies/{id}.json")), b"corrupt").unwrap();
    assert!(matches!(
        body(&db, &alice, "run".into(), id).await.unwrap(),
        AnomalyBody::Gap { .. }
    ));
    // Generate independent windows until both count and byte retention roll.
    for count in 0..100 {
        let mut capture = Capture::new(&retention);
        capture.observe(&event(count, "timeout"));
        capture
            .flush(&db, alice.id(), &project, "run", &retention, true)
            .await
            .unwrap();
    }
    let p = page(&db, &alice, "run".into(), query()).await.unwrap();
    assert!(p.entries.len() < 100);
    assert!(p.gaps.iter().any(|g| g.reason == "anomalyRetention"));
    let bytes = db
        .call(|c| {
            c.query_row(
                "SELECT coalesce(sum(size_bytes),0) FROM artifact_indices WHERE kind='anomaly'",
                [],
                |r| r.get::<_, u64>(0),
            )
            .map_err(io_error)
        })
        .await
        .unwrap();
    assert!(bytes <= 8192);
    assert!(std::fs::read_dir(root.join("anomalies")).unwrap().count() < 100);
    reconcile(&db).await.unwrap();
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
