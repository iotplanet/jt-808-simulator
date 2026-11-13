use super::*;
use crate::{AccountService, ProjectDocument, ProjectService, RunHealth};
use serde_json::json;

struct Fixture {
    root: PathBuf,
    db: WorkspaceDatabase,
    alice: AuthenticatedUser,
    bob: AuthenticatedUser,
    project: String,
}
impl Fixture {
    async fn new() -> Self {
        let root = std::env::temp_dir().join(format!("jt808-packets-{}", identity()));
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
        let config = document.config;
        let project = ProjectService::new(&accounts, 1000)
            .create(&alice, "packet test".into(), "".into(), config.clone())
            .await
            .unwrap()
            .summary
            .id;
        let owner = alice.id().to_owned();
        let selected = project.clone();
        db.transaction(move |tx| {
            tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at,endpoints_released) VALUES ('run',?1,?2,1,'test','finished',?3,?4,?5,?5,1)",params![owner,selected,json!(RunHealth::default()).to_string(),json!(config).to_string(),timestamp()]).map_err(io_error)?;Ok(())
        }).await.unwrap();
        Self {
            root,
            db,
            alice,
            bob,
            project,
        }
    }
    fn segment(&self) -> Segment {
        Segment::create(
            &self.root,
            Header {
                segment_id: identity(),
                owner: self.alice.id().into(),
                project: self.project.clone(),
                run: "run".into(),
            },
        )
        .unwrap()
    }
    async fn close(self) {
        self.db.shutdown().await.unwrap();
        std::fs::remove_dir_all(self.root).unwrap();
    }
}
fn event(id: u32) -> TimelineEntry {
    TimelineEntry {
        id: format!("event-{id:03}"),
        task_id: "run".into(),
        source: "terminal".into(),
        terminal_id: Some(format!("terminal-{}", id % 2)),
        message_id: Some(0x200),
        direction: "send".into(),
        status: "sent".into(),
        timestamp: format!("2026-11-03T00:00:{id:02}+00:00"),
        request_id: None,
        detail: json!({"frames":["7E0000007E"],"phone":"00000000015800000001"}),
    }
}
fn query() -> PacketQuery {
    PacketQuery {
        terminal_id: None,
        from: None,
        until: None,
        before: None,
        limit: 3,
    }
}

// Writer tests exercise durability with the real retention clock. Fixed packet
// dates belong in query/recovery fixtures, where no live cleanup is performed.
fn recent_event(id: u32) -> TimelineEntry {
    TimelineEntry {
        timestamp: timestamp(),
        ..event(id)
    }
}

#[tokio::test]
async fn sparse_terminal_and_deep_cursor_queries_seek_without_scanning_history() {
    let f = Fixture::new().await;
    let mut segment = f.segment();
    let entry = event(1);
    segment
        .append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
        .unwrap();
    let published = segment.publish().unwrap();
    index(&f.db, &published).await.unwrap();
    let owner = f.alice.id().to_owned();
    let project = f.project.clone();
    let segment = published.header.segment_id;
    let metadata = serde_json::to_string(&entry).unwrap();
    f.db.call(move |c| {
        c.execute("WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<20000)
            INSERT INTO packet_entries SELECT ?1,?2,'run',printf('busy-%06d',i),?3,'busy-terminal','2026-11-04T00:00:00.000000000+00:00',0,1,'hash',?4 FROM n",
            params![owner,project,segment,metadata]).map_err(io_error)?;
        let mut queries = Vec::new();
        for terminal in [None, Some("terminal-1"), Some("idle-terminal")] {
            for before in [None, Some(PacketCursor { timestamp: "2026-11-03T01:00:00.000000000+00:00".into(), event_id: "last".into() })] {
                queries.push(PacketQuery { terminal_id: terminal.map(str::to_owned), before, limit: 30, from: None, until: None });
            }
        }
        for query in queries {
            let (sql,values) = page_statement(&owner,"run",&query);
            let mut statement = c.prepare(&sql).map_err(io_error)?;
            let rows = statement.query_map(rusqlite::params_from_iter(values), |r|r.get::<_,String>(0)).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
            let expected = match (query.terminal_id.as_deref(),query.before.is_some()) {
                (Some("idle-terminal"),_) => 0,
                (None,false) => 31,
                _ => 1,
            };
            assert_eq!(rows.len(),expected);
            let steps = statement.get_status(rusqlite::StatementStatus::VmStep);
            assert!(steps < 1000,"query {query:?} used {steps} VM steps");
            eprintln!("20,000 unrelated packets: {query:?}: {steps} VM steps");
        }
        Ok(())
    }).await.unwrap();
    f.close().await;
}

#[tokio::test]
async fn restart_verifies_existing_seals_without_reinserting_their_records() {
    let mut f = Fixture::new().await;
    let mut segment = f.segment();
    for id in 0..20 {
        let entry = event(id);
        segment
            .append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
            .unwrap();
    }
    let published = segment.publish().unwrap();
    index(&f.db, &published).await.unwrap();
    f.db.call(|c| {
        // BEFORE INSERT fires even for ON CONFLICT DO NOTHING. This detects
        // redundant recovery work, not merely the final number of rows.
        c.execute_batch("CREATE TABLE recovery_inserts (total INTEGER NOT NULL); INSERT INTO recovery_inserts VALUES (0); CREATE TRIGGER audit_recovery_insert BEFORE INSERT ON packet_entries BEGIN UPDATE recovery_inserts SET total=total+1; END;").map_err(io_error)
    }).await.unwrap();
    f.db.shutdown().await.unwrap();
    f.db = WorkspaceDatabase::open(&f.root, Default::default())
        .await
        .unwrap();
    reconcile(&f.db).await.unwrap();
    let attempts: u64 =
        f.db.call(|c| {
            c.query_row("SELECT total FROM recovery_inserts", [], |r| r.get(0))
                .map_err(io_error)
        })
        .await
        .unwrap();
    assert_eq!(attempts, 0);
    for id in [0, 19] {
        assert!(matches!(
            body(&f.db, &f.alice, "run".into(), event(id).id)
                .await
                .unwrap(),
            PacketBody::Available { .. }
        ));
    }

    // A seal published before a crash but not yet indexed still needs recovery.
    let mut orphan = f.segment();
    let entry = event(21);
    orphan
        .append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
        .unwrap();
    orphan.publish().unwrap();
    reconcile(&f.db).await.unwrap();
    let attempts: u64 =
        f.db.call(|c| {
            c.query_row("SELECT total FROM recovery_inserts", [], |r| r.get(0))
                .map_err(io_error)
        })
        .await
        .unwrap();
    assert_eq!(attempts, 1);
    assert!(matches!(
        body(&f.db, &f.alice, "run".into(), entry.id).await.unwrap(),
        PacketBody::Available { .. }
    ));
    f.close().await;
}

#[tokio::test]
async fn deletion_marker_survives_restart_without_resurrecting_evicted_packets() {
    let f = Fixture::new().await;
    let mut segment = f.segment();
    let entry = event(1);
    segment
        .append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
        .unwrap();
    let published = segment.publish().unwrap();
    index(&f.db, &published).await.unwrap();
    let id = published.header.segment_id.clone();
    let owner = f.alice.id().to_owned();
    let project = f.project.clone();
    f.db.transaction(move |tx| {
        record_gap(
            tx,
            &owner,
            &project,
            "run",
            "retention",
            1,
            &event(1).timestamp,
            &event(1).timestamp,
        )?;
        tx.execute(
            "UPDATE artifact_indices SET gap_json='{\"state\":\"retentionDeleting\"}' WHERE id=?1",
            params![id],
        )
        .map_err(io_error)?;
        tx.execute(
            "DELETE FROM packet_entries WHERE segment_id=?1",
            params![id],
        )
        .map_err(io_error)?;
        Ok(())
    })
    .await
    .unwrap();
    assert!(published.path.exists());
    reconcile(&f.db).await.unwrap();
    assert!(!published.path.exists());
    let p = page(&f.db, &f.alice, "run".into(), query()).await.unwrap();
    assert!(p.entries.is_empty());
    assert_eq!(p.gaps[0].affected_events, 1);
    reconcile(&f.db).await.unwrap();
    assert!(
        page(&f.db, &f.alice, "run".into(), query())
            .await
            .unwrap()
            .entries
            .is_empty()
    );
    f.close().await;
}

#[tokio::test]
async fn packet_summaries_keep_manual_provenance_without_loading_bodies() {
    let f = Fixture::new().await;
    let mut segment = f.segment();
    for id in 0..3 {
        let mut entry = event(id);
        if id > 0 {
            entry.request_id = Some("manual-request".into());
            entry.detail["origin"] = json!("manual");
        }
        if id == 2 {
            entry.direction = "receive".into();
            entry.status = "received".into();
        }
        segment
            .append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
            .unwrap();
    }
    let published = segment.publish().unwrap();
    index(&f.db, &published).await.unwrap();
    let entries = page(&f.db, &f.alice, "run".into(), query())
        .await
        .unwrap()
        .entries;
    assert_eq!(entries.len(), 3);
    for entry in &entries[..2] {
        assert_eq!(entry.detail, json!({"origin":"manual"}));
        assert_eq!(entry.request_id.as_deref(), Some("manual-request"));
        let PacketBody::Available { entry: full } =
            body(&f.db, &f.alice, "run".into(), entry.id.clone())
                .await
                .unwrap()
        else {
            panic!("missing packet")
        };
        assert_eq!(full.detail["origin"], "manual");
        assert!(full.detail["frames"].is_array());
    }
    assert!(entries[2].detail.is_null());
    f.close().await;
}

#[tokio::test]
async fn sealed_packets_page_by_terminal_time_and_cursor_and_enforce_ownership() {
    let f = Fixture::new().await;
    let owner = f.alice.id().to_owned();
    let project = f.project.clone();
    f.db.transaction(move |tx| {
        for reason in ["anomalyBeforeEviction", "metricRetention"] {
            record_gap(
                tx,
                &owner,
                &project,
                "run",
                reason,
                1,
                &event(0).timestamp,
                &event(1).timestamp,
            )?;
        }
        Ok(())
    })
    .await
    .unwrap();
    let mut segment = f.segment();
    for id in 0..20 {
        let entry = event(id);
        segment
            .append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
            .unwrap();
    }
    let published = segment.publish().unwrap();
    index(&f.db, &published).await.unwrap();
    let mut q = query();
    let mut ids = Vec::new();
    loop {
        let p = page(&f.db, &f.alice, "run".into(), q.clone())
            .await
            .unwrap();
        assert!(
            p.gaps
                .iter()
                .all(|gap| !gap.reason.starts_with("anomaly") && !gap.reason.starts_with("metric"))
        );
        assert!(p.entries.iter().all(|e| e.detail.is_null()));
        ids.extend(p.entries.iter().map(|e| e.id.clone()));
        if p.next.is_none() {
            break;
        }
        q.before = p.next;
    }
    assert_eq!(ids.len(), 20);
    assert_eq!(ids[0], "event-019");
    assert_eq!(ids[19], "event-000");
    let filtered = page(
        &f.db,
        &f.alice,
        "run".into(),
        PacketQuery {
            terminal_id: Some("terminal-1".into()),
            from: Some("2026-11-03T08:00:05+08:00".into()),
            until: Some("2026-11-03T00:00:09Z".into()),
            limit: 100,
            ..query()
        },
    )
    .await
    .unwrap();
    assert_eq!(
        filtered
            .entries
            .iter()
            .map(|e| e.id.as_str())
            .collect::<Vec<_>>(),
        vec!["event-009", "event-007", "event-005"]
    );
    let PacketBody::Available { entry } = body(&f.db, &f.alice, "run".into(), "event-005".into())
        .await
        .unwrap()
    else {
        panic!()
    };
    assert_eq!(entry.detail["phone"], "00000000015800000001");
    for run in ["run", "unknown"] {
        assert_eq!(
            page(&f.db, &f.bob, run.into(), query())
                .await
                .unwrap_err()
                .category,
            jt808_protocol::ErrorCategory::NotFound
        );
        assert_eq!(
            body(&f.db, &f.bob, run.into(), "event-005".into())
                .await
                .unwrap_err()
                .category,
            jt808_protocol::ErrorCategory::NotFound
        );
    }
    std::fs::remove_file(&published.path).unwrap();
    assert!(matches!(
        body(&f.db, &f.alice, "run".into(), "event-005".into())
            .await
            .unwrap(),
        PacketBody::Gap { .. }
    ));
    reconcile(&f.db).await.unwrap();
    assert!(
        page(&f.db, &f.alice, "run".into(), query())
            .await
            .unwrap()
            .gaps
            .iter()
            .any(|g| g.reason == "missingOrInvalidSegment")
    );
    f.close().await;
}

#[tokio::test]
async fn recovery_publishes_only_complete_tail_records_and_reindexes_orphan_seals() {
    let mut f = Fixture::new().await;
    let mut tail = f.segment();
    let entry = event(1);
    tail.append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
        .unwrap();
    // An interrupted write has a declared length and an incomplete checksum/body.
    tail.file.write_all(&1000u32.to_be_bytes()).unwrap();
    tail.file.write_all(&[0; 9]).unwrap();
    tail.file.sync_all().unwrap();
    let tail_path = tail.open.clone();
    drop(tail);
    let mut complete = f.segment();
    let entry = event(2);
    complete
        .append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
        .unwrap();
    let complete = complete.publish().unwrap();
    f.db.shutdown().await.unwrap();
    f.db = WorkspaceDatabase::open(&f.root, Default::default())
        .await
        .unwrap();
    reconcile(&f.db).await.unwrap();
    assert!(!tail_path.exists());
    assert!(tail_path.with_extension("seg").exists());
    let p = page(&f.db, &f.alice, "run".into(), query()).await.unwrap();
    assert_eq!(p.entries.len(), 2);
    assert!(p.gaps.iter().any(|g| g.reason == "incompleteTail"));
    assert!(matches!(
        body(&f.db, &f.alice, "run".into(), "event-001".into())
            .await
            .unwrap(),
        PacketBody::Available { .. }
    ));
    assert!(complete.path.exists());
    reconcile(&f.db).await.unwrap();
    assert_eq!(
        page(&f.db, &f.alice, "run".into(), query())
            .await
            .unwrap()
            .entries
            .len(),
        2
    );
    f.close().await;
}

#[tokio::test]
async fn corrupt_records_and_forged_paths_are_gaps_without_disclosing_files() {
    let f = Fixture::new().await;
    let mut segment = f.segment();
    for id in 0..3 {
        let entry = event(id);
        segment
            .append(entry.clone(), &serde_json::to_vec(&entry).unwrap())
            .unwrap();
    }
    let published = segment.publish().unwrap();
    index(&f.db, &published).await.unwrap();
    let mut file = OpenOptions::new()
        .write(true)
        .open(&published.path)
        .unwrap();
    file.seek(SeekFrom::Start(published.records[1].offset + 36))
        .unwrap();
    file.write_all(b"!").unwrap();
    file.sync_all().unwrap();
    drop(file);
    assert!(matches!(
        body(&f.db, &f.alice, "run".into(), "event-001".into())
            .await
            .unwrap(),
        PacketBody::Gap { .. }
    ));
    assert!(matches!(
        body(&f.db, &f.alice, "run".into(), "event-000".into())
            .await
            .unwrap(),
        PacketBody::Available { .. }
    ));
    // Later independently checked records can still be read using their index.
    assert!(matches!(
        body(&f.db, &f.alice, "run".into(), "event-002".into())
            .await
            .unwrap(),
        PacketBody::Available { .. }
    ));
    reconcile(&f.db).await.unwrap();
    assert!(
        page(&f.db, &f.alice, "run".into(), query())
            .await
            .unwrap()
            .gaps
            .iter()
            .any(|g| g.reason == "corruptSegment")
    );
    let id = published.header.segment_id.clone();
    f.db.transaction(move |tx| {
        tx.execute(
            "UPDATE artifact_indices SET relative_path='/etc/passwd' WHERE id=?1",
            params![id],
        )
        .map_err(io_error)?;
        Ok(())
    })
    .await
    .unwrap();
    let PacketBody::Gap { reason } = body(&f.db, &f.alice, "run".into(), "event-000".into())
        .await
        .unwrap()
    else {
        panic!()
    };
    assert!(!reason.contains("root:"));
    assert!(!reason.contains("/etc/passwd"));
    #[cfg(unix)]
    {
        let id = published.header.segment_id.clone();
        f.db.transaction(move |tx| {
            tx.execute(
                "UPDATE artifact_indices SET relative_path=?1 WHERE id=?2",
                params![format!("packets/{id}.seg"), id],
            )
            .map_err(io_error)?;
            Ok(())
        })
        .await
        .unwrap();
        std::fs::remove_file(&published.path).unwrap();
        std::os::unix::fs::symlink("/etc/passwd", &published.path).unwrap();
        assert!(matches!(
            body(&f.db, &f.alice, "run".into(), "event-000".into())
                .await
                .unwrap(),
            PacketBody::Gap { .. }
        ));
    }
    f.close().await;
}

#[tokio::test]
async fn bounded_writer_persists_durability_time_and_survives_disk_failure() {
    let f = Fixture::new().await;
    let journal = PacketJournal::open(
        f.db.clone(),
        f.alice.id().into(),
        f.project.clone(),
        "run".into(),
        Default::default(),
    )
    .unwrap();
    journal.append(recent_event(1));
    journal.close().await.unwrap();
    assert!(journal.health().last_persisted_at.is_some());
    assert_eq!(
        page(&f.db, &f.alice, "run".into(), query())
            .await
            .unwrap()
            .entries
            .len(),
        1
    );
    // Check expiration separately so this test also detects cleanup regressions.
    let mut writer = Writer {
        db: f.db.clone(),
        owner: f.alice.id().into(),
        project: f.project.clone(),
        run: "run".into(),
        capture: crate::anomalies::Capture::new(&RetentionPolicy::default()),
        retention: RetentionPolicy::default(),
        segment: None,
        pending: None,
        persisted_at: None,
    };
    let mut expired = event(3);
    expired.timestamp = (chrono::Utc::now() - chrono::Duration::days(2)).to_rfc3339();
    writer.append(expired).await.unwrap();
    writer.flush().await.unwrap();
    assert!(
        page(&f.db, &f.alice, "run".into(), query())
            .await
            .unwrap()
            .gaps
            .iter()
            .any(|gap| gap.reason == "retention")
    );
    f.close().await;
    let f = Fixture::new().await;
    // A regular file prevents creating the packet directory, a deterministic IO
    // failure that does not rely on root permissions or filling the host disk.
    std::fs::write(f.root.join("packets"), b"unavailable").unwrap();
    let journal = PacketJournal::open(
        f.db.clone(),
        f.alice.id().into(),
        f.project.clone(),
        "run".into(),
        Default::default(),
    )
    .unwrap();
    for _ in 0..1000 {
        journal.append(recent_event(1));
    }
    journal.close().await.unwrap();
    let health = journal.health();
    assert!(health.dropped_events > 0);
    assert!(health.last_error.is_some());
    assert!(health.last_persisted_at.is_none());
    assert_eq!(health.pending_events, 0);
    assert!(
        page(&f.db, &f.alice, "run".into(), query())
            .await
            .unwrap()
            .gaps
            .iter()
            .any(|g| g.reason == "writerQueueOrIoLoss")
    );
    f.close().await;
}

#[tokio::test]
async fn repeated_failed_seals_keep_one_owned_segment_instead_of_unbounded_orphans() {
    let f = Fixture::new().await;
    let retention = RetentionPolicy::default();
    let mut writer = Writer {
        db: f.db.clone(),
        owner: f.alice.id().into(),
        project: f.project.clone(),
        run: "run".into(),
        capture: crate::anomalies::Capture::new(&retention),
        retention,
        segment: None,
        pending: None,
        persisted_at: None,
    };
    writer.append(recent_event(0)).await.unwrap();
    let collision = writer.segment.as_ref().unwrap().open.with_extension("seg");
    std::fs::write(&collision, b"blocked publication").unwrap();
    for id in 1..1000 {
        let _ = writer.append(recent_event(id % 60)).await;
    }
    assert!(writer.segment.as_ref().unwrap().records.len() <= SEGMENT_RECORDS);
    assert!(writer.segment.as_ref().unwrap().size <= SEGMENT_BYTES);
    assert_eq!(
        std::fs::read_dir(f.root.join("packets")).unwrap().count(),
        2
    );
    std::fs::remove_file(collision).unwrap();
    writer.flush().await.unwrap();
    assert!(writer.segment.is_none());
    assert!(writer.pending.is_none());
    assert!(writer.last_persisted_at().is_some());
    assert_eq!(
        std::fs::read_dir(f.root.join("packets")).unwrap().count(),
        1
    );
    f.close().await;
}
