use super::*;
use crate::{AccountService, ProjectDocument, ProjectService, RunHealth};
use serde_json::json;
use std::collections::BTreeMap;

async fn fixture() -> (
    std::path::PathBuf,
    WorkspaceDatabase,
    AuthenticatedUser,
    String,
    ProjectConfig,
) {
    let root = std::env::temp_dir().join(format!("jt808-retention-{}", crate::storage::identity()));
    let db = WorkspaceDatabase::open(&root, Default::default())
        .await
        .unwrap();
    let accounts = AccountService::new(db.clone(), Default::default())
        .await
        .unwrap();
    accounts.register("alice", "test-password").await.unwrap();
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
    let document: ProjectDocument = serde_json::from_str(include_str!(
        "../../../examples/projects/mixed-terminal-project.json"
    ))
    .unwrap();
    let mut config = document.config;
    config.retention.history_runs = 2;
    let project = ProjectService::new(&accounts, 1000)
        .create(&alice, "retention".into(), "".into(), config.clone())
        .await
        .unwrap()
        .summary
        .id;
    let owner = alice.id().to_owned();
    let selected = project.clone();
    let frozen = json!(config).to_string();
    db.transaction(move |tx| {
        tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES ('active',?1,?2,1,'active-request','running',?3,?4,'2026-11-03T00:00:00+00:00','2026-11-03T00:00:00+00:00',0)",params![owner,selected,json!(RunHealth::default()).to_string(),frozen]).map_err(io_error)?;
        tx.execute("UPDATE project_intents SET desired_state='running',accepted_run_id='active' WHERE user_id=?1 AND project_id=?2",params![owner,selected]).map_err(io_error)?;Ok(())
    }).await.unwrap();
    (root, db, alice, project, config)
}
fn at(text: &str) -> chrono::DateTime<chrono::Utc> {
    chrono::DateTime::parse_from_rfc3339(text)
        .unwrap()
        .with_timezone(&chrono::Utc)
}
fn counts(n: u64) -> BTreeMap<String, serde_json::Value> {
    BTreeMap::from([(
        "terminal".into(),
        json!({"sentMessages":n,"sentBytes":n*10}),
    )])
}

#[tokio::test]
async fn downsampling_and_expiry_preserve_cumulative_counts_and_ignore_stale_samples() {
    let (root, db, alice, project, mut config) = fixture().await;
    config.retention.metric_bucket_seconds = 60;
    config.retention.metric_retention_seconds = 7 * 24 * 60 * 60;
    let owner = alice.id().to_owned();
    let selected = project.clone();
    let retention = config.retention.clone();
    db.call(move |c| {
        crate::metric_history::sample(
            c,
            &owner,
            &selected,
            "active",
            at("2026-11-03T00:00:01Z"),
            1,
            &retention,
            counts(10),
        )?;
        crate::metric_history::sample(
            c,
            &owner,
            &selected,
            "active",
            at("2026-11-03T00:01:01Z"),
            2,
            &retention,
            counts(15),
        )?;
        crate::metric_history::sample(
            c,
            &owner,
            &selected,
            "active",
            at("2026-11-03T00:02:01Z"),
            1,
            &retention,
            counts(999),
        )?;
        crate::metric_history::compact(
            c,
            &owner,
            &selected,
            "active",
            at("2026-11-05T00:00:00Z"),
            &retention,
        )?;
        Ok(())
    })
    .await
    .unwrap();
    let query = crate::PacketQuery {
        terminal_id: None,
        from: None,
        until: None,
        before: None,
        limit: 100,
    };
    let history = crate::metric_history::query(&db, &alice, "active".into(), query.clone())
        .await
        .unwrap();
    assert_eq!(history.cumulative["terminal"]["sentMessages"], 15);
    assert_eq!(history.buckets.len(), 1);
    assert_eq!(history.buckets[0].bucket_seconds, 3600);
    assert_eq!(history.buckets[0].counts["sentMessages"], 15);
    let owner = alice.id().to_owned();
    let selected = project.clone();
    let retention = config.retention.clone();
    db.call(move |c| {
        crate::metric_history::compact(
            c,
            &owner,
            &selected,
            "active",
            at("2026-11-15T00:00:00Z"),
            &retention,
        )
    })
    .await
    .unwrap();
    let history = crate::metric_history::query(&db, &alice, "active".into(), query)
        .await
        .unwrap();
    assert!(history.buckets.is_empty());
    assert_eq!(history.cumulative["terminal"]["sentMessages"], 15);
    assert!(history.gaps.iter().any(|g| g.reason == "metricRetention"));
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn metric_pages_keep_equal_time_terminals_and_bucket_widths_without_duplicates() {
    let (root, db, alice, project, _) = fixture().await;
    let owner = alice.id().to_owned();
    db.transaction(move |tx| {
        for time in ["2026-11-03T00:00:00+00:00", "2026-11-03T00:01:00+00:00"] {
            for terminal in ["a", "b"] {
                for seconds in [60, 3600] {
                    tx.execute("INSERT INTO metric_buckets(user_id,project_id,run_id,terminal_id,bucket_at,bucket_seconds,counts_json) VALUES (?1,?2,'active',?3,?4,?5,'{}')", params![owner,project,terminal,time,seconds]).map_err(io_error)?;
                }
            }
        }
        Ok(())
    }).await.unwrap();
    let mut query = crate::PacketQuery {
        terminal_id: None,
        from: Some("2026-11-03T08:00:00+08:00".into()),
        until: None,
        before: None,
        limit: 3,
    };
    let mut keys = Vec::new();
    loop {
        let page = crate::metric_history::query(&db, &alice, "active".into(), query.clone())
            .await
            .unwrap();
        keys.extend(
            page.buckets
                .iter()
                .map(|b| (b.bucket_at.clone(), b.terminal_id.clone(), b.bucket_seconds)),
        );
        if page.next.is_none() {
            break;
        }
        query.before = page.next;
    }
    assert_eq!(keys.len(), 8);
    assert_eq!(
        keys.iter().collect::<std::collections::BTreeSet<_>>().len(),
        8
    );
    query.before = Some(crate::PacketCursor {
        timestamp: "2026-11-03T00:01:00Z".into(),
        event_id: "forged".into(),
    });
    assert!(
        crate::metric_history::query(&db, &alice, "active".into(), query)
            .await
            .is_err()
    );
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn history_budget_cleanup_protects_active_intent_revision_and_exposes_control_expiry() {
    let (root, db, alice, project, config) = fixture().await;
    let owner = alice.id().to_owned();
    let selected = project.clone();
    let frozen = json!(config).to_string();
    let files = root.join("reports");
    std::fs::create_dir_all(&files).unwrap();
    for id in 0..5 {
        std::fs::write(
            files.join(format!("history-{id}.json")),
            b"historical report",
        )
        .unwrap();
    }
    db.transaction(move |tx| {
        for id in 0..5 {
            let run=format!("history-{id}");let request=format!("request-{id}");let date=format!("2026-11-02T00:00:0{id}+00:00");
            tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,outcome,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES (?1,?2,?3,1,?4,'finished','passed',?5,?6,?7,?7,1)",params![run,owner,selected,request,json!(RunHealth::default()).to_string(),frozen,date]).map_err(io_error)?;
            tx.execute("INSERT INTO control_requests(user_id,request_id,operation,input_digest,result_json,created_at) VALUES (?1,?2,'start','digest',?3,?4)",params![owner,request,json!({"input":{},"group":{"members":[{"runId":run}]}}).to_string(),date]).map_err(io_error)?;
            tx.execute("INSERT INTO artifact_indices(id,user_id,project_id,run_id,kind,relative_path,started_at,ended_at,size_bytes,checksum) VALUES (?1,?2,?3,?4,'report',?5,?6,?6,17,'test')",params![format!("report-{run}"),owner,selected,run,format!("reports/{run}.json"),date]).map_err(io_error)?;
        }
        // Many newer draft revisions must not make the accepted revision 1
        // eligible for deletion while its live intent still points at it.
        for revision in 2..270 {tx.execute("INSERT INTO project_revisions(user_id,project_id,revision,config_json,created_at) VALUES (?1,?2,?3,?4,'2026-11-03T00:00:00+00:00')",params![owner,selected,revision,frozen]).map_err(io_error)?;}
        tx.execute("UPDATE projects SET current_revision=269 WHERE user_id=?1 AND id=?2",params![owner,selected]).map_err(io_error)?;Ok(())
    }).await.unwrap();
    let limits = HostLimits {
        storage_bytes: 1,
        ..Default::default()
    };
    maintain(&db, &limits, at("2026-11-04T00:00:00Z"))
        .await
        .unwrap();
    let summary = status(&db, &alice, project.clone(), &limits, &Default::default())
        .await
        .unwrap();
    assert_eq!(summary.project_history_removed, 4);
    assert_ne!(summary.control_epoch, "0");
    assert!(summary.expired_before.is_some());
    assert_eq!(summary.artifact_bytes, 0);
    assert_eq!(summary.pending_file_deletions, 0);
    assert_eq!(std::fs::read_dir(&files).unwrap().count(), 0);
    let owner = alice.id().to_owned();
    let selected = project.clone();
    db.call(move |c| {
        assert_eq!(c.query_row("SELECT count(*) FROM runs WHERE user_id=?1 AND project_id=?2",params![owner,selected],|r|r.get::<_,u32>(0)).map_err(io_error)?,2);
        assert!(c.query_row("SELECT EXISTS(SELECT 1 FROM project_revisions WHERE user_id=?1 AND project_id=?2 AND revision=1)",params![owner,selected],|r|r.get::<_,bool>(0)).map_err(io_error)?);
        assert_eq!(c.query_row("SELECT desired_state FROM project_intents WHERE user_id=?1 AND project_id=?2",params![owner,selected],|r|r.get::<_,String>(0)).map_err(io_error)?,"running");
        assert!(check_epoch(c,&owner,"0").is_err());check_epoch(c,&owner,&epoch(c,&owner)?.0)?;
        assert_eq!(c.query_row("SELECT count(*) FROM control_requests WHERE user_id=?1 AND request_id='request-0'",params![owner],|r|r.get::<_,u32>(0)).map_err(io_error)?,0);Ok(())
    }).await.unwrap();
    // Repeating maintenance does not recount already pruned runs or reset data.
    maintain(&db, &limits, at("2026-11-04T00:00:00Z"))
        .await
        .unwrap();
    assert_eq!(
        status(&db, &alice, project, &limits, &Default::default())
            .await
            .unwrap()
            .project_history_removed,
        4
    );
    db.shutdown().await.unwrap();
    std::fs::remove_dir_all(root).unwrap();
}
