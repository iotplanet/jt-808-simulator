use crate::storage::{Storage, invalid, io_error, timestamp};
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::sync::{mpsc, oneshot};

pub const SCHEMA_VERSION: u32 = 9;

// 启动失败时保留底层信息，并提供不依赖系统语言的诊断代码。
pub(crate) fn workspace_sql_error(error: rusqlite::Error) -> SimulatorError {
    use rusqlite::ErrorCode::*;
    let code = error.sqlite_error_code();
    let error = io_error(error);
    match code {
        Some(DatabaseCorrupt | NotADatabase) => error.with_code("workspace.corrupt"),
        Some(DiskFull) => error.with_code("workspace.full"),
        Some(ReadOnly | PermissionDenied) => error.with_code("workspace.permission"),
        Some(CannotOpen) => error.with_code("workspace.unavailable"),
        Some(DatabaseBusy | DatabaseLocked) => error.with_code("workspace.locked"),
        _ => error,
    }
}

fn startup_stage(mut error: SimulatorError, code: &str) -> SimulatorError {
    error.code.get_or_insert_with(|| code.to_owned());
    error.with_param("stage", code)
}

#[derive(Debug, Clone)]
pub struct DatabaseOptions {
    pub control_capacity: usize,
    pub observation_capacity: usize,
    pub busy_timeout: Duration,
    pub checkpoint_interval: Duration,
}
impl Default for DatabaseOptions {
    fn default() -> Self {
        Self {
            control_capacity: 64,
            observation_capacity: 32,
            busy_timeout: Duration::from_secs(2),
            checkpoint_interval: Duration::from_secs(30),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseHealth {
    pub dropped_observations: u64,
    pub last_persisted_at: Option<String>,
    pub last_error: Option<String>,
}

struct Work {
    run: Box<dyn FnOnce(&mut Connection) -> Result<()> + Send>,
    persists: bool,
    next: Option<Box<Work>>,
}
enum Control {
    Work(Work),
    Shutdown(oneshot::Sender<()>),
}
struct Inner {
    root: std::path::PathBuf,
    control: mpsc::Sender<Control>,
    observation: mpsc::Sender<Work>,
    closed: AtomicBool,
    runtime_claimed: Arc<AtomicBool>,
    dropped: Arc<AtomicU64>,
    health: Arc<Mutex<DatabaseHealth>>,
    artifact_files: Arc<tokio::sync::RwLock<()>>,
    #[cfg(test)]
    fail_commit_when: Arc<Mutex<Option<&'static str>>>,
}

/// Blocking SQLite work runs on one owned OS thread. No connection or arbitrary
/// SQL is exposed to HTTP/IPC callers or protocol actors.
#[derive(Clone)]
pub struct WorkspaceDatabase(Arc<Inner>);
impl WorkspaceDatabase {
    pub async fn open(root: impl AsRef<Path>, options: DatabaseOptions) -> Result<Self> {
        if options.control_capacity == 0
            || options.observation_capacity == 0
            || options.busy_timeout.is_zero()
            || options.checkpoint_interval.is_zero()
        {
            return Err(invalid(
                "database limits and intervals must be positive",
                "database",
            ));
        }
        let root = root.as_ref().to_owned();
        let canonical_root = root.clone();
        let (control, mut controls) = mpsc::channel(options.control_capacity);
        let (observation, mut observations) = mpsc::channel::<Work>(options.observation_capacity);
        let (ready, waiting) = oneshot::channel();
        let health = Arc::new(Mutex::new(DatabaseHealth::default()));
        let worker_health = health.clone();
        let dropped = Arc::new(AtomicU64::new(0));
        std::thread::Builder::new().name("jt808-workspace-db".into()).spawn(move || {
            let opened = (|| {
                let storage = Storage::open(&root, 16 * 1024 * 1024)?;
                let path = storage.root.join("workspace.sqlite3");
                for suffix in ["", "-wal", "-shm", "-journal"] {
                    let path = storage.root.join(format!("workspace.sqlite3{suffix}"));
                    if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
                        return Err(invalid("database files cannot be symlinks", "database"));
                    }
                }
                let connection = Connection::open(path).map_err(workspace_sql_error)?;
                // Version check precedes journal changes or migrations.
                let version: u32 = connection.pragma_query_value(None, "user_version", |r| r.get(0)).map_err(workspace_sql_error)?;
                if version > SCHEMA_VERSION {
                    return Err(SimulatorError::new(ErrorCategory::UnsupportedFormat,
                        "workspace database is newer than this program; use a compatible version or backup")
                        .with_code("workspace.newer")
                        .with_param("actual", version.to_string())
                        .with_param("supported", SCHEMA_VERSION.to_string()));
                }
                // Finish a verified recovery bundle before any schema/journal
                // changes. JSON originals remain untouched as well.
                crate::backup::before_upgrade(&storage.root, version)
                    .map_err(|e| startup_stage(e, "workspace.backup"))?;
                connection.busy_timeout(options.busy_timeout).map_err(workspace_sql_error)?;
                connection.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;").map_err(workspace_sql_error)?;
                migrate(&connection, version)
                    .map_err(|e| startup_stage(e, "workspace.migration"))?;
                let runtime = tokio::runtime::Builder::new_current_thread().enable_time().build().map_err(io_error)?;
                Ok((storage, connection, runtime))
            })();
            let (storage, mut connection, runtime) = match opened {
                Ok(value) => value,
                Err(error) => { let _ = ready.send(Err(error)); return; }
            };
            if ready.send(Ok(())).is_err() { return; }
            let shutdown = runtime.block_on(async {
                let mut checkpoint = tokio::time::interval(options.checkpoint_interval);
                checkpoint.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                let mut continuation = None;
                loop {
                    tokio::select! {
                        biased;
                        command = controls.recv() => match command {
                            Some(Control::Work(work)) => record_work((work.run)(&mut connection), work.persists, &worker_health),
                            Some(Control::Shutdown(reply)) => {
                                while let Some(work) = continuation.take() {
                                    continuation = run_observation(work, &mut connection, &worker_health);
                                }
                                break Some(reply);
                            },
                            None => {
                                while let Some(work) = continuation.take() {
                                    continuation = run_observation(work, &mut connection, &worker_health);
                                }
                                break None;
                            },
                        },
                        _ = checkpoint.tick() => {
                            if let Err(error) = connection.execute_batch("PRAGMA wal_checkpoint(PASSIVE)") {
                                record_work(Err(io_error(error)), false, &worker_health);
                            }
                        },
                        _ = std::future::ready(()), if continuation.is_some() => {
                            continuation = run_observation(continuation.take().expect("pending observation"), &mut connection, &worker_health);
                        },
                        Some(work) = observations.recv() => continuation = run_observation(work, &mut connection, &worker_health),
                    }
                }
            });
            // Flush only already accepted telemetry; producers are closed first.
            observations.close();
            while let Ok(work) = observations.try_recv() {
                let mut pending = Some(work);
                while let Some(work) = pending { pending = run_observation(work, &mut connection, &worker_health); }
            }
            drop(connection);
            drop(storage);
            if let Some(reply) = shutdown { let _ = reply.send(()); }
        }).map_err(io_error)?;
        waiting.await.map_err(io_error)??;
        let root = canonical_root.canonicalize().map_err(io_error)?;
        Ok(Self(Arc::new(Inner {
            root,
            control,
            observation,
            closed: AtomicBool::new(false),
            runtime_claimed: Arc::new(AtomicBool::new(false)),
            dropped,
            health,
            artifact_files: Arc::new(tokio::sync::RwLock::new(())),
            #[cfg(test)]
            fail_commit_when: Arc::new(Mutex::new(None)),
        })))
    }

    pub fn health(&self) -> DatabaseHealth {
        let mut health = self.0.health.lock().expect("database health").clone();
        health.dropped_observations = self.0.dropped.load(Ordering::Relaxed);
        health
    }

    pub(crate) fn root(&self) -> &Path {
        &self.0.root
    }

    pub(crate) fn artifact_files(&self) -> Arc<tokio::sync::RwLock<()>> {
        self.0.artifact_files.clone()
    }

    pub(crate) fn claim_project_runtime(&self) -> Result<ProjectRuntimeLease> {
        self.0
            .runtime_claimed
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map_err(|_| {
                SimulatorError::new(
                    ErrorCategory::Conflict,
                    "this workspace already has a project runtime",
                )
            })?;
        Ok(ProjectRuntimeLease(self.0.runtime_claimed.clone()))
    }

    #[cfg(test)]
    pub(crate) fn fail_next_commit(&self) {
        self.fail_next_commit_when("SELECT 1");
    }

    // 在提交前查询当前事务可见的未提交状态。只有匹配目标写入时才消耗一次性故障，
    // 避免运行期间的后台事务先触发回滚。
    #[cfg(test)]
    pub(crate) fn fail_next_commit_when(&self, query: &'static str) {
        *self.0.fail_commit_when.lock().unwrap() = Some(query);
    }

    pub(crate) async fn call<T: Send + 'static>(
        &self,
        work: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        self.enqueue(false, work).await
    }

    pub(crate) async fn transaction<T: Send + 'static>(
        &self,
        work: impl FnOnce(&rusqlite::Transaction<'_>) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        #[cfg(test)]
        let fail = self.0.fail_commit_when.clone();
        self.enqueue(true, move |c| {
            let transaction = c
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(io_error)?;
            let value = work(&transaction)?;
            #[cfg(test)]
            {
                let mut pending = fail.lock().unwrap();
                if let Some(query) = *pending
                    && transaction
                        .query_row(query, [], |r| r.get::<_, bool>(0))
                        .map_err(io_error)?
                {
                    *pending = None;
                    return Err(io_error("injected commit failure"));
                }
            }
            transaction.commit().map_err(io_error)?;
            Ok(value)
        })
        .await
    }

    async fn enqueue<T: Send + 'static>(
        &self,
        persists: bool,
        work: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
    ) -> Result<T> {
        if self.0.closed.load(Ordering::Acquire) {
            return Err(io_error("database is closed"));
        }
        let (reply, waiting) = oneshot::channel();
        self.0
            .control
            .send(Control::Work(Work {
                persists,
                next: None,
                run: Box::new(move |connection| {
                    let result = work(connection);
                    let status = result.as_ref().map(|_| ()).map_err(Clone::clone);
                    let _ = reply.send(result);
                    status
                }),
            }))
            .await
            .map_err(io_error)?;
        waiting.await.map_err(io_error)?
    }

    pub(crate) fn observe(
        &self,
        work: impl FnOnce(&mut Connection) -> Result<()> + Send + 'static,
    ) -> bool {
        self.observe_batches(std::iter::once(work))
    }
    /// 一项观测占用一个队列槽；各批完成后优先处理控制和查询。
    pub(crate) fn observe_batches<W>(&self, works: impl IntoIterator<Item = W>) -> bool
    where
        W: FnOnce(&mut Connection) -> Result<()> + Send + 'static,
    {
        let works: Vec<_> = works.into_iter().collect();
        let mut pending = None;
        for work in works.into_iter().rev() {
            pending = Some(Box::new(Work {
                run: Box::new(work),
                persists: true,
                next: pending,
            }));
        }
        let Some(work) = pending else {
            return true;
        };
        if self.0.closed.load(Ordering::Acquire) || self.0.observation.try_send(*work).is_err() {
            self.0.dropped.fetch_add(1, Ordering::Relaxed);
            false
        } else {
            true
        }
    }

    /// A newer final result wins over any queued older checkpoint.
    pub(crate) fn checkpoint(
        &self,
        user_id: String,
        run_id: String,
        version: u64,
        value: serde_json::Value,
    ) -> bool {
        self.observe(move |c| {
            c.execute("UPDATE runs SET checkpoint_version=?1, checkpoint_json=?2, updated_at=?3 WHERE user_id=?4 AND id=?5 AND checkpoint_version<?1 AND lifecycle!='finished'",
                rusqlite::params![version, value.to_string(), timestamp(), user_id, run_id]).map_err(io_error)?;
            Ok(())
        })
    }

    /// Completes after queued control work and accepted observation writes, and
    /// releases the directory lock before acknowledging shutdown.
    pub async fn shutdown(&self) -> Result<()> {
        if self.0.runtime_claimed.load(Ordering::Acquire) {
            return Err(SimulatorError::new(
                ErrorCategory::Conflict,
                "stop the project runtime before closing its database",
            ));
        }
        if self.0.closed.swap(true, Ordering::AcqRel) {
            return Err(io_error("database is already closing"));
        }
        let (reply, waiting) = oneshot::channel();
        self.0
            .control
            .send(Control::Shutdown(reply))
            .await
            .map_err(io_error)?;
        waiting.await.map_err(io_error)
    }
}

pub(crate) struct ProjectRuntimeLease(Arc<AtomicBool>);
impl Drop for ProjectRuntimeLease {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn run_observation(
    work: Work,
    connection: &mut Connection,
    health: &Mutex<DatabaseHealth>,
) -> Option<Work> {
    let result = (work.run)(connection);
    let success = result.is_ok();
    record_work(result, work.persists, health);
    if success {
        work.next.map(|next| *next)
    } else {
        None
    }
}
fn record_work(result: Result<()>, persists: bool, health: &Mutex<DatabaseHealth>) {
    let mut health = health.lock().expect("database health");
    match result {
        Ok(()) if persists => health.last_persisted_at = Some(timestamp()),
        Ok(()) => {}
        Err(error)
            if matches!(
                error.category,
                ErrorCategory::Io | ErrorCategory::Interrupted
            ) =>
        {
            health.last_error = Some(error.to_string());
        }
        Err(_) => {}
    }
}

fn migrate(connection: &Connection, version: u32) -> Result<()> {
    if version < SCHEMA_VERSION {
        let transaction = connection
            .unchecked_transaction()
            .map_err(workspace_sql_error)?;
        if version == 0 {
            transaction
                .execute_batch(include_str!("schema.sql"))
                .map_err(workspace_sql_error)?;
        }
        if version < 2 {
            transaction
                .execute_batch(include_str!("schema_v2.sql"))
                .map_err(workspace_sql_error)?;
        }
        if version < 3 {
            transaction
                .execute_batch(include_str!("schema_v3.sql"))
                .map_err(workspace_sql_error)?;
        }
        if version < 4 {
            transaction
                .execute_batch(include_str!("schema_v4.sql"))
                .map_err(workspace_sql_error)?;
        }
        if version < 5 {
            transaction
                .execute_batch(include_str!("schema_v5.sql"))
                .map_err(workspace_sql_error)?;
        }
        if version < 6 {
            transaction
                .execute_batch(include_str!("schema_v6.sql"))
                .map_err(workspace_sql_error)?;
        }
        if version < 7 {
            transaction
                .execute_batch(include_str!("schema_v7.sql"))
                .map_err(workspace_sql_error)?;
        }
        if version < 8 {
            transaction
                .execute_batch(include_str!("schema_v8.sql"))
                .map_err(workspace_sql_error)?;
        }
        if version < 9 {
            transaction
                .execute_batch(include_str!("schema_v9.sql"))
                .map_err(workspace_sql_error)?;
        }
        transaction
            .pragma_update(None, "user_version", SCHEMA_VERSION)
            .map_err(workspace_sql_error)?;
        transaction.commit().map_err(workspace_sql_error)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn startup_diagnostics_preserve_the_underlying_errors() {
        let root = directory();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let locked = WorkspaceDatabase::open(&root, Default::default())
            .await
            .err()
            .unwrap();
        assert_eq!(locked.code.as_deref(), Some("workspace.locked"));
        db.shutdown().await.unwrap();
        std::fs::write(root.join("workspace.sqlite3"), [0xff; 4096]).unwrap();
        let invalid = WorkspaceDatabase::open(&root, Default::default())
            .await
            .err()
            .unwrap();
        assert_eq!(invalid.code.as_deref(), Some("workspace.corrupt"));
        assert!(!invalid.message.is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn backup_and_migration_errors_keep_specific_causes() {
        use std::io::ErrorKind;
        for (kind, code) in [
            (ErrorKind::StorageFull, "workspace.full"),
            (ErrorKind::PermissionDenied, "workspace.permission"),
        ] {
            let error = startup_stage(
                crate::storage::workspace_io_error(kind.into()),
                "workspace.backup",
            );
            assert_eq!(error.code.as_deref(), Some(code));
            assert_eq!(error.message_params["stage"], "workspace.backup");
        }
        for stage in ["workspace.migration", "workspace.backup"] {
            assert_eq!(
                startup_stage(io_error("failed"), stage).code.as_deref(),
                Some(stage)
            );
        }
    }

    #[tokio::test]
    async fn lab_upgrade_backups_survive_interrupted_migration() {
        let root = directory();
        std::fs::create_dir_all(&root).unwrap();
        let path = root.join("workspace.sqlite3");
        {
            let mut c = Connection::open(&path).unwrap();
            c.execute_batch(concat!(
                include_str!("schema.sql"),
                include_str!("schema_v2.sql"),
                include_str!("schema_v3.sql"),
                include_str!("schema_v4.sql"),
                include_str!("schema_v5.sql"),
                include_str!("schema_v6.sql"),
                include_str!("schema_v7.sql"),
                include_str!("schema_v8.sql")
            ))
            .unwrap();
            seed(&mut c).unwrap();
            c.execute_batch("PRAGMA user_version=8; CREATE TABLE lab_recent(dummy);")
                .unwrap();
        }
        // Force a DDL failure after the first tables have been created.
        assert!(
            WorkspaceDatabase::open(&root, Default::default())
                .await
                .is_err()
        );
        {
            let c = Connection::open(&path).unwrap();
            assert!(!c.table_exists(None, "lab_nodes").unwrap());
            assert_eq!(
                c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
                    .unwrap(),
                8
            );
            c.execute_batch("DROP TABLE lab_recent").unwrap();
        }
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        db.shutdown().await.unwrap();
        let dest = directory();
        let backup = std::fs::read_dir(root.join(".backups"))
            .unwrap()
            .flatten()
            .map(|e| e.path())
            .find(|p| {
                p.join("manifest.json").is_file()
                    && !Connection::open(p.join("workspace.sqlite3"))
                        .unwrap()
                        .table_exists(None, "lab_recent")
                        .unwrap()
            })
            .unwrap();
        crate::restore_workspace(&backup, &dest).await.unwrap();
        for (dir, version) in [(&root, 9), (&dest, 8)] {
            let c = Connection::open(dir.join("workspace.sqlite3")).unwrap();
            assert_eq!(
                c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
                    .unwrap(),
                version
            );
            assert_eq!(c.table_exists(None, "lab_nodes").unwrap(), version == 9);
            let saved:String=c.query_row("SELECT u.username||p.name||r.frozen_json FROM runs r JOIN projects p ON p.id=r.project_id JOIN users u ON u.id=r.user_id WHERE r.id='ra'",[],|r|r.get(0)).unwrap();
            assert_eq!(saved, "AliceA{}");
        }
        for dir in [root, dest] {
            std::fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn v5_migration_bounds_segment_deletion_and_foreign_key_checks() {
        let mut c = Connection::open_in_memory().unwrap();
        c.execute_batch(concat!(
            include_str!("schema.sql"),
            include_str!("schema_v2.sql"),
            include_str!("schema_v3.sql"),
            include_str!("schema_v4.sql"),
            include_str!("schema_v5.sql"),
        ))
        .unwrap();
        seed(&mut c).unwrap();
        c.execute_batch("PRAGMA foreign_keys=ON;
            INSERT INTO artifact_indices(id,user_id,project_id,run_id,kind,relative_path,started_at,size_bytes,checksum,gap_json)
            VALUES ('busy','a','pa','ra','packet','packets/busy.seg','now',1,'hash',NULL),
                   ('expired','a','pa','ra','packet','packets/expired.seg','now',0,'hash','{\"state\":\"hostBudget\"}');
            WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<20000)
            INSERT INTO packet_entries SELECT 'a','pa','ra',printf('event-%06d',i),'busy','terminal','now',0,1,'hash','{}' FROM n;
            INSERT INTO packet_entries VALUES ('a','pa','ra','expired-event','expired','terminal','now',0,1,'hash','{}');
            PRAGMA user_version=5;
        ").unwrap();
        migrate(&c, 5).unwrap();
        let version: u32 = c
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);

        // Retention's explicit delete and SQLite's implicit child-key lookup
        // must both stay independent of unrelated packet history. VM steps
        // expose a scan deterministically, without wall-clock timing limits.
        let mut delete = c
            .prepare("DELETE FROM packet_entries WHERE user_id=?1 AND segment_id=?2")
            .unwrap();
        assert_eq!(delete.execute(["a", "expired"]).unwrap(), 1);
        let explicit_steps = delete.get_status(rusqlite::StatementStatus::VmStep);
        assert!(
            explicit_steps < 1000,
            "segment deletion used {explicit_steps} VM steps"
        );
        drop(delete);
        let mut gc = c.prepare("DELETE FROM artifact_indices WHERE relative_path=?1 AND kind!='report' AND json_extract(gap_json,'$.state')='hostBudget'").unwrap();
        assert_eq!(gc.execute(["packets/expired.seg"]).unwrap(), 1);
        let cascade_steps = gc.get_status(rusqlite::StatementStatus::VmStep);
        assert!(
            cascade_steps < 1000,
            "foreign-key lookup used {cascade_steps} VM steps"
        );
        let retained: u64 = c
            .query_row("SELECT count(*) FROM packet_entries", [], |r| r.get(0))
            .unwrap();
        assert_eq!(retained, 20000);
        eprintln!(
            "20,000 unrelated packets: segment delete {explicit_steps} VM steps; GC {cascade_steps} VM steps"
        );
    }

    #[tokio::test]
    async fn migrates_v1_packet_indices_without_replacing_control_data() {
        let root = directory();
        std::fs::create_dir_all(&root).unwrap();
        {
            let mut connection = Connection::open(root.join("workspace.sqlite3")).unwrap();
            connection
                .execute_batch(include_str!("schema.sql"))
                .unwrap();
            seed(&mut connection).unwrap();
            connection.pragma_update(None, "user_version", 1).unwrap();
        }
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        db.call(|c| {
            let version: u32 = c
                .pragma_query_value(None, "user_version", |r| r.get(0))
                .map_err(io_error)?;
            assert_eq!(version, SCHEMA_VERSION);
            let users: u32 = c
                .query_row("SELECT count(*) FROM users", [], |r| r.get(0))
                .map_err(io_error)?;
            assert_eq!(users, 2);
            let packets: u32 = c
                .query_row("SELECT count(*) FROM packet_entries", [], |r| r.get(0))
                .map_err(io_error)?;
            assert_eq!(packets, 0);
            Ok(())
        })
        .await
        .unwrap();
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn rejected_user_queries_do_not_become_global_storage_faults() {
        let health = Mutex::new(DatabaseHealth::default());
        for category in [
            ErrorCategory::Authentication,
            ErrorCategory::NotFound,
            ErrorCategory::Conflict,
            ErrorCategory::Configuration,
        ] {
            record_work(
                Err(SimulatorError::new(category, "private rejected input")),
                false,
                &health,
            );
        }
        assert!(health.lock().unwrap().last_error.is_none());
        record_work(Err(io_error("disk fault")), true, &health);
        assert!(
            health
                .lock()
                .unwrap()
                .last_error
                .as_ref()
                .unwrap()
                .contains("disk fault")
        );
    }
    fn directory() -> std::path::PathBuf {
        std::env::temp_dir().join(format!("jt808-db-{}", crate::storage::identity()))
    }

    fn seed(connection: &mut Connection) -> Result<()> {
        let tx = connection.transaction().map_err(io_error)?;
        tx.execute_batch("
            INSERT INTO users VALUES ('a','alice','Alice','hash','now','now');
            INSERT INTO users VALUES ('b','bob','Bob','hash','now','now');
            INSERT INTO projects VALUES ('pa','a','A','',1,0,'now','now');
            INSERT INTO projects VALUES ('pb','b','B','',1,0,'now','now');
            INSERT INTO project_revisions VALUES ('a','pa',1,'{}','now');
            INSERT INTO project_revisions VALUES ('b','pb',1,'{}','now');
            INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at)
                VALUES ('ra','a','pa',1,'request','running','{}','{}','now','now');
        ").map_err(io_error)?;
        tx.commit().map_err(io_error)
    }

    #[tokio::test]
    async fn batched_observations_yield_to_queries_and_shutdown_drains_the_remainder() {
        let root = directory();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let order = Arc::new(Mutex::new(Vec::new()));
        let (entered, waiting) = oneshot::channel();
        let (release, blocked) = std::sync::mpsc::channel();
        let first = order.clone();
        let second = order.clone();
        let third = order.clone();
        let batches: Vec<Box<dyn FnOnce(&mut Connection) -> Result<()> + Send>> = vec![
            Box::new(move |_| {
                let _ = entered.send(());
                blocked.recv().unwrap();
                first.lock().unwrap().push("first");
                Ok(())
            }),
            Box::new(move |_| {
                second.lock().unwrap().push("second");
                Ok(())
            }),
            Box::new(move |_| {
                third.lock().unwrap().push("third");
                Ok(())
            }),
        ];
        assert!(db.observe_batches(batches));
        waiting.await.unwrap();
        let query_order = order.clone();
        let (reply, query) = oneshot::channel();
        db.0.control
            .send(Control::Work(Work {
                persists: false,
                next: None,
                run: Box::new(move |_| {
                    query_order.lock().unwrap().push("query");
                    let _ = reply.send(());
                    Ok(())
                }),
            }))
            .await
            .unwrap();
        release.send(()).unwrap();
        query.await.unwrap();
        db.shutdown().await.unwrap();
        assert_eq!(
            *order.lock().unwrap(),
            ["first", "query", "second", "third"]
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn injected_commit_rolls_back_and_checkpoint_cannot_overwrite_final_result() {
        let root = directory();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        db.call(seed).await.unwrap();
        db.fail_next_commit();
        assert!(
            db.transaction(|tx| {
                tx.execute("UPDATE projects SET name='lost' WHERE id='pa'", [])
                    .map_err(io_error)?;
                Ok(())
            })
            .await
            .is_err()
        );
        assert_eq!(
            db.call(|c| c
                .query_row("SELECT name FROM projects WHERE id='pa'", [], |r| r
                    .get::<_, String>(0))
                .map_err(io_error))
                .await
                .unwrap(),
            "A"
        );
        assert!(db.health().last_error.unwrap().contains("injected commit"));
        assert!(db.checkpoint("a".into(), "ra".into(), 2, serde_json::json!({"counter":2})));
        let (reply, wait) = oneshot::channel();
        assert!(db.observe(move |_| {
            let _ = reply.send(());
            Ok(())
        }));
        wait.await.unwrap();
        db.transaction(|tx| {
            tx.execute("UPDATE runs SET lifecycle='finished',outcome='passed',checkpoint_version=3,checkpoint_json='{\"final\":true}',endpoints_released=1 WHERE id='ra'", []).map_err(io_error)?;
            Ok(())
        }).await.unwrap();
        assert!(db.checkpoint(
            "a".into(),
            "ra".into(),
            4,
            serde_json::json!({"stale":true})
        ));
        let (reply, wait) = oneshot::channel();
        assert!(db.observe(move |_| {
            let _ = reply.send(());
            Ok(())
        }));
        wait.await.unwrap();
        assert_eq!(
            db.call(|c| c
                .query_row("SELECT checkpoint_json FROM runs WHERE id='ra'", [], |r| {
                    r.get::<_, String>(0)
                })
                .map_err(io_error))
                .await
                .unwrap(),
            "{\"final\":true}"
        );
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn full_observation_queue_is_lossy_and_queued_control_runs_first() {
        let root = directory();
        let db = WorkspaceDatabase::open(
            &root,
            DatabaseOptions {
                observation_capacity: 1,
                ..Default::default()
            },
        )
        .await
        .unwrap();
        let (started, wait_started) = oneshot::channel();
        let (release, blocked) = std::sync::mpsc::channel();
        let blocker = db.clone();
        let running = tokio::spawn(async move {
            blocker
                .call(move |_| {
                    let _ = started.send(());
                    blocked.recv().map_err(io_error)?;
                    Ok(())
                })
                .await
        });
        wait_started.await.unwrap();
        let order = Arc::new(Mutex::new(Vec::new()));
        let observed = order.clone();
        assert!(db.observe(move |_| {
            observed.lock().unwrap().push("observation");
            Ok(())
        }));
        assert!(!db.observe(|_| Ok(())));
        assert_eq!(db.health().dropped_observations, 1);
        let controlled = order.clone();
        let (reply, waiting) = oneshot::channel();
        db.0.control
            .send(Control::Work(Work {
                persists: false,
                next: None,
                run: Box::new(move |_| {
                    controlled.lock().unwrap().push("control");
                    let _ = reply.send(());
                    Ok(())
                }),
            }))
            .await
            .unwrap();
        release.send(()).unwrap();
        running.await.unwrap().unwrap();
        waiting.await.unwrap();
        db.shutdown().await.unwrap();
        assert_eq!(*order.lock().unwrap(), ["control", "observation"]);
        assert!(db.health().last_persisted_at.is_some());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn schema_rejects_cross_owner_links_duplicates_and_partial_transactions() {
        let root = directory();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        db.call(seed).await.unwrap();
        db.call(|c| {
            for sql in [
                "INSERT INTO project_revisions VALUES ('b','pa',2,'{}','now')",
                "UPDATE project_revisions SET config_json='[]' WHERE project_id='pa'",
                "INSERT INTO project_intents VALUES ('b','pb','running','ra',1,NULL)",
                "INSERT INTO artifact_indices VALUES ('bad','b','pb','ra','packet','bad.bin','now',NULL,1,NULL,NULL)",
                "INSERT INTO run_groups VALUES ('g','b','request','now'); INSERT INTO run_group_members VALUES ('b','g','pb','ra',NULL)",
                "INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at) VALUES ('duplicate','a','pa',1,'other','accepted','{}','{}','now','now')",
            ] { assert!(c.execute_batch(sql).is_err(), "accepted invalid relationship: {sql}"); }
            c.execute("INSERT INTO control_requests VALUES ('a','same','start','digest','{}','now')", []).map_err(io_error)?;
            c.execute("INSERT INTO control_requests VALUES ('b','same','start','digest','{}','now')", []).map_err(io_error)?;
            assert!(c.execute("INSERT INTO control_requests VALUES ('a','same','start','digest','{}','now')", []).is_err());
            {
                let tx = c.transaction().map_err(io_error)?;
                tx.execute("INSERT INTO projects VALUES ('partial','a','bad','',1,0,'now','now')", []).map_err(io_error)?;
                // Deferred constraint fails at commit; the transaction rolls back.
                assert!(tx.commit().is_err());
            }
            let count: u32 = c.query_row("SELECT COUNT(*) FROM projects WHERE id='partial'", [], |r| r.get(0)).map_err(io_error)?;
            assert_eq!(count, 0);
            Ok(())
        }).await.unwrap();
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn creates_reopens_locks_and_rejects_newer_schema_without_replacing_it() {
        let root = directory();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let (wal, fk, sync, version): (String, u32, u32, u32) = db
            .call(|c| {
                Ok((
                    c.pragma_query_value(None, "journal_mode", |r| r.get(0))
                        .map_err(io_error)?,
                    c.pragma_query_value(None, "foreign_keys", |r| r.get(0))
                        .map_err(io_error)?,
                    c.pragma_query_value(None, "synchronous", |r| r.get(0))
                        .map_err(io_error)?,
                    c.pragma_query_value(None, "user_version", |r| r.get(0))
                        .map_err(io_error)?,
                ))
            })
            .await
            .unwrap();
        assert_eq!(
            (wal.as_str(), fk, sync, version),
            ("wal", 1, 2, SCHEMA_VERSION)
        );
        assert!(
            WorkspaceDatabase::open(&root, Default::default())
                .await
                .is_err()
        );
        db.call(|c| {
            c.execute("INSERT INTO workspace_meta VALUES ('test', 'retained')", [])
                .map_err(io_error)?;
            Ok(())
        })
        .await
        .unwrap();
        db.shutdown().await.unwrap();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        assert_eq!(
            db.call(|c| c
                .query_row(
                    "SELECT value FROM workspace_meta WHERE key='test'",
                    [],
                    |r| r.get::<_, String>(0)
                )
                .map_err(io_error))
                .await
                .unwrap(),
            "retained"
        );
        db.call(|c| c.pragma_update(None, "user_version", 999).map_err(io_error))
            .await
            .unwrap();
        db.shutdown().await.unwrap();
        let error = WorkspaceDatabase::open(&root, Default::default())
            .await
            .err()
            .unwrap();
        assert_eq!(error.code.as_deref(), Some("workspace.newer"));
        assert_eq!(error.message_params["actual"], "999");
        assert_eq!(
            error.message_params["supported"],
            SCHEMA_VERSION.to_string()
        );
        let c = Connection::open(root.join("workspace.sqlite3")).unwrap();
        assert_eq!(
            c.pragma_query_value(None, "user_version", |r| r.get::<_, u32>(0))
                .unwrap(),
            999
        );
        assert_eq!(
            c.query_row("SELECT value FROM workspace_meta", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "retained"
        );
        drop(c);
        std::fs::remove_dir_all(root).unwrap();
    }
}
