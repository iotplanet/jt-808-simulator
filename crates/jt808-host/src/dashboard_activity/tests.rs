use super::*;
use crate::{ProjectCall, ProjectConfig, ProjectHost, RunHealth, storage::identity};
use serde_json::{Value, json};

async fn fixture() -> (
    std::path::PathBuf,
    ProjectHost,
    AuthenticatedUser,
    AuthenticatedUser,
) {
    let root = std::env::temp_dir().join(format!("jt808-activity-{}", identity()));
    let host = ProjectHost::open(&root, Default::default()).await.unwrap();
    let mut users = Vec::new();
    for name in ["alice", "bob"] {
        host.accounts()
            .register(name, "test-password")
            .await
            .unwrap();
        let login = host.accounts().login(name, "test-password").await.unwrap();
        users.push(host.accounts().authenticate(&login.token).await.unwrap());
    }
    let alice = users.remove(0);
    let bob = users.remove(0);
    let fixture: Value = serde_json::from_str(include_str!(
        "../../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    let config: ProjectConfig = serde_json::from_value(fixture["config"].clone()).unwrap();
    for user in [&alice, &bob] {
        host.projects()
            .create(user, "activity".into(), "".into(), config.clone())
            .await
            .unwrap();
        let owner = user.id().to_owned();
        host.projects().database.transaction(move |tx| {
            let project: String = tx.query_row("SELECT id FROM projects WHERE user_id=?1", [&owner], |r| r.get(0)).map_err(io_error)?;
            let health = serde_json::to_string(&RunHealth::default()).unwrap();
            tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,outcome,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES (?1,?2,?3,1,?1,'finished','passed',?4,'{}','2026-11-07T16:00:00+00:00','2026-11-08T16:00:00+00:00',1)", params![owner,owner,project,health]).map_err(io_error)?;
            for (terminal, at, value) in [
                ("", "2026-11-07T16:00:00+00:00", json!({"sentFrames":u64::MAX,"receivedFrames":7,"failedOperations":3,"timedOutOperations":2})),
                ("", "2026-11-07T16:30:00+00:00", json!({"sentFrames":10,"receivedFrames":3})),
                ("", "2026-11-08T16:00:00+00:00", json!({"sentFrames":1000})),
                ("", "2026-11-07T15:00:00+00:00", json!({"sentFrames":2000})),
                ("terminal-1", "2026-11-07T16:00:00+00:00", json!({"sentFrames":999999})),
            ] {
                tx.execute("INSERT INTO metric_buckets(user_id,project_id,run_id,terminal_id,bucket_at,bucket_seconds,counts_json) VALUES (?1,?2,?1,?3,?4,60,?5)",params![owner,project,terminal,at,value.to_string()]).map_err(io_error)?;
            }
            Ok(())
        }).await.unwrap();
    }
    (root, host, alice, bob)
}
fn call() -> ProjectCall {
    ProjectCall::DashboardActivity {
        from: "2026-11-08T00:00:00+08:00".into(),
        until: "2026-11-09T00:00:00+08:00".into(),
    }
}

#[tokio::test]
async fn manual_activity_is_owned_exact_retention_aware_and_validated() {
    let (root, host, alice, bob) = fixture().await;
    let result = host.call(&alice, call()).await.unwrap();
    assert_eq!(result["hours"].as_array().unwrap().len(), 1);
    assert_eq!(result["hours"][0]["at"], "2026-11-07T16:00:00+00:00");
    assert_eq!(
        result["hours"][0]["counts"]["sentFrames"],
        (u128::from(u64::MAX) + 10).to_string()
    );
    assert_eq!(result["hours"][0]["counts"]["receivedFrames"], "10");
    assert_eq!(result["hours"][0]["counts"]["failedOperations"], "3");
    assert_eq!(result["hours"][0]["counts"]["timedOutOperations"], "2");
    assert_eq!(result["hours"][0]["counts"]["starts"], "1");
    assert_eq!(result["hours"][0]["hasMetrics"], true);
    let checked = alice.clone();
    host.projects()
        .database
        .call(move |c| {
            let started = Instant::now() - QUERY_BUDGET;
            assert_eq!(
                collect(
                    c,
                    &checked,
                    parse_time("2026-11-07T16:00:00Z")?,
                    parse_time("2026-11-08T16:00:00Z")?,
                    started
                )
                .unwrap_err()
                .category,
                ErrorCategory::Capacity
            );
            Ok(())
        })
        .await
        .unwrap();
    // Cleaning another account's data changes neither the owner's result nor any writes.
    let foreign = bob.id().to_owned();
    host.projects()
        .database
        .transaction(move |tx| {
            tx.execute("DELETE FROM metric_buckets WHERE user_id=?1", [foreign])
                .map_err(io_error)?;
            Ok(())
        })
        .await
        .unwrap();
    assert_eq!(
        host.call(&alice, call()).await.unwrap()["hours"],
        result["hours"]
    );
    let other = host.call(&bob, call()).await.unwrap();
    assert_eq!(other["hours"][0]["hasMetrics"], false);
    assert_eq!(other["hours"][0]["counts"]["starts"], "1");
    assert_eq!(other["hours"][0]["counts"]["sentFrames"], "0");
    for (from, until) in [
        ("bad", "2026-11-09T00:00:00Z"),
        ("2026-11-08T00:00:00Z", "2026-11-08T00:00:00Z"),
        ("2026-10-01T00:00:00Z", "2026-11-08T00:00:00Z"),
    ] {
        assert!(
            host.call(
                &alice,
                ProjectCall::DashboardActivity {
                    from: from.into(),
                    until: until.into()
                }
            )
            .await
            .is_err()
        );
    }
    let slot = Arc::new(tokio::sync::Semaphore::new(1));
    let permit = slot.clone().try_acquire_owned().unwrap();
    assert_eq!(
        query(
            &host.projects().database,
            &alice,
            "2026-11-08T00:00:00Z".into(),
            "2026-11-09T00:00:00Z".into(),
            slot.clone()
        )
        .await
        .unwrap_err()
        .category,
        ErrorCategory::Capacity
    );
    drop(permit);
    let owner = alice.id().to_owned();
    host.projects().database.transaction(move |tx| {
        let project:String=tx.query_row("SELECT id FROM projects WHERE user_id=?1",[&owner],|r|r.get(0)).map_err(io_error)?;
        for n in 0..MAX_RUNS {
            tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,outcome,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES (?1,?2,?3,1,?1,'finished','passed','{}','{}','2026-11-07T16:00:00+00:00','2026-11-08T16:00:00+00:00',1)",params![format!("limit-{n}"),owner,project]).map_err(io_error)?;
        }
        Ok(())
    }).await.unwrap();
    assert_eq!(
        host.call(&alice, call()).await.unwrap_err().category,
        ErrorCategory::Capacity,
        "run limit rejects instead of returning silently incomplete heat"
    );
    host.accounts().logout(&alice).await.unwrap();
    assert_eq!(
        host.call(&alice, call()).await.unwrap_err().category,
        ErrorCategory::Authentication
    );
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn activity_reader_bypasses_writer_queue_and_reads_committed_wal_state() {
    let (root, host, alice, _) = fixture().await;
    let db = host.projects().database.clone();
    let (ready, waiting) = tokio::sync::oneshot::channel();
    let (release, released) = std::sync::mpsc::channel();
    let owner = alice.id().to_owned();
    let writer = tokio::spawn(async move {
        db.transaction(move |tx| {
            tx.execute("DELETE FROM metric_buckets WHERE user_id=?1", [owner])
                .map_err(io_error)?;
            let _ = ready.send(());
            released.recv_timeout(Duration::from_secs(5)).unwrap();
            Ok(())
        })
        .await
    });
    waiting.await.unwrap();
    let result = tokio::time::timeout(Duration::from_secs(2), host.call(&alice, call())).await;
    release.send(()).unwrap();
    writer.await.unwrap().unwrap();
    let result = result
        .expect("reader cannot wait for the blocked writer")
        .unwrap();
    assert_eq!(
        result["hours"][0]["hasMetrics"], true,
        "uncommitted deletion is invisible to readonly WAL reader"
    );
    assert_eq!(
        host.call(&alice, call()).await.unwrap()["hours"][0]["hasMetrics"],
        false
    );
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn activity_query_seeks_aggregate_buckets_and_bounds_large_work() {
    let (root, host, alice, _) = fixture().await;
    let owner = alice.id().to_owned();
    host.projects().database.transaction(move |tx| {
        let project:String=tx.query_row("SELECT id FROM projects WHERE user_id=?1",[&owner],|r|r.get(0)).map_err(io_error)?;
        let start=DateTime::parse_from_rfc3339("2026-11-07T16:00:00Z").unwrap();
        let mut insert=tx.prepare("INSERT OR REPLACE INTO metric_buckets(user_id,project_id,run_id,terminal_id,bucket_at,bucket_seconds,counts_json) VALUES (?1,?2,?1,?3,?4,60,'{\"sentFrames\":1,\"receivedFrames\":1}')").map_err(io_error)?;
        // 100 terminals × 600 samples, plus just 600 existing run aggregate buckets.
        for minute in 0..600 {
            let at=(start+chrono::Duration::minutes(minute)).to_rfc3339();
            for terminal in 0..=100 {
                insert.execute(params![owner,project,if terminal==0{String::new()}else{format!("terminal-{terminal}")},at]).map_err(io_error)?;
            }
        }
        Ok(())
    }).await.unwrap();
    let started = Instant::now();
    let result = host.call(&alice, call()).await.unwrap();
    eprintln!(
        "manual activity: 60,600 metric rows, 600 aggregate buckets, elapsed {:?}",
        started.elapsed()
    );
    assert_eq!(result["hours"].as_array().unwrap().len(), 10);
    assert_eq!(result["hours"][0]["counts"]["sentFrames"], "60");
    let owner = alice.id().to_owned();
    host.projects().database.call(move |c| {
        let plan:String=c.query_row("EXPLAIN QUERY PLAN SELECT bucket_at,counts_json FROM metric_buckets WHERE user_id=?1 AND run_id=?2 AND terminal_id='' AND bucket_at>=?3 AND bucket_at<?4 LIMIT 50001",params![owner,owner,"2026-11-07T16:00:00+00:00","2026-11-08T16:00:00+00:00"],|r|r.get(3)).map_err(io_error)?;
        assert!(plan.contains("SEARCH metric_buckets USING INDEX"),"{plan}");
        assert!(plan.contains("terminal_id=?"),"{plan}");
        Ok(())
    }).await.unwrap();
    host.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
