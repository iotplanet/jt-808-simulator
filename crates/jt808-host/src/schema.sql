CREATE TABLE workspace_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username_key TEXT NOT NULL UNIQUE,
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE INDEX sessions_by_user ON sessions(user_id);
CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    current_revision INTEGER NOT NULL CHECK(current_revision > 0),
    auto_run INTEGER NOT NULL DEFAULT 0 CHECK(auto_run IN (0,1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, id),
    FOREIGN KEY(user_id, id, current_revision)
        REFERENCES project_revisions(user_id, project_id, revision) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE project_revisions (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision > 0),
    config_json TEXT NOT NULL CHECK(json_valid(config_json)),
    created_at TEXT NOT NULL,
    PRIMARY KEY(user_id, project_id, revision),
    FOREIGN KEY(user_id, project_id) REFERENCES projects(user_id,id) ON DELETE CASCADE
);
CREATE TRIGGER immutable_project_revision BEFORE UPDATE ON project_revisions
BEGIN SELECT RAISE(ABORT,'project revisions are immutable'); END;
CREATE TABLE runs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    request_id TEXT NOT NULL,
    lifecycle TEXT NOT NULL CHECK(lifecycle IN ('accepted','running','stopping','finished')),
    outcome TEXT CHECK(outcome IN ('passed','failed','cancelled','interrupted')),
    health_json TEXT NOT NULL CHECK(json_valid(health_json)),
    frozen_json TEXT NOT NULL CHECK(json_valid(frozen_json)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deadline_at TEXT,
    resumed_from_run_id TEXT,
    checkpoint_version INTEGER NOT NULL DEFAULT 0 CHECK(checkpoint_version >= 0),
    checkpoint_json TEXT CHECK(checkpoint_json IS NULL OR json_valid(checkpoint_json)),
    endpoints_released INTEGER NOT NULL DEFAULT 0 CHECK(endpoints_released IN (0,1)),
    UNIQUE(user_id,id),
    UNIQUE(user_id,project_id,id),
    FOREIGN KEY(user_id, project_id, revision) REFERENCES project_revisions(user_id,project_id,revision),
    FOREIGN KEY(user_id, project_id, resumed_from_run_id) REFERENCES runs(user_id,project_id,id)
);
CREATE UNIQUE INDEX one_active_run_per_project ON runs(project_id) WHERE endpoints_released=0;
CREATE INDEX runs_history ON runs(user_id, project_id, created_at DESC, id);
CREATE TABLE project_intents (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    desired_state TEXT NOT NULL CHECK(desired_state IN ('running','stopped')),
    accepted_run_id TEXT,
    control_generation INTEGER NOT NULL DEFAULT 0 CHECK(control_generation >= 0),
    recovery_result_json TEXT CHECK(recovery_result_json IS NULL OR json_valid(recovery_result_json)),
    PRIMARY KEY(user_id,project_id),
    FOREIGN KEY(user_id,project_id) REFERENCES projects(user_id,id) ON DELETE CASCADE,
    FOREIGN KEY(user_id,project_id,accepted_run_id) REFERENCES runs(user_id,project_id,id)
);
CREATE TABLE control_requests (
    user_id TEXT NOT NULL REFERENCES users(id),
    request_id TEXT NOT NULL,
    operation TEXT NOT NULL,
    input_digest TEXT NOT NULL,
    result_json TEXT NOT NULL CHECK(json_valid(result_json)),
    created_at TEXT NOT NULL,
    PRIMARY KEY(user_id,request_id)
);
CREATE TABLE run_groups (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    request_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(user_id,id)
);
CREATE TABLE run_group_members (
    user_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    run_id TEXT,
    error_json TEXT CHECK(error_json IS NULL OR json_valid(error_json)),
    PRIMARY KEY(user_id,group_id,project_id),
    FOREIGN KEY(user_id,group_id) REFERENCES run_groups(user_id,id) ON DELETE CASCADE,
    FOREIGN KEY(user_id,project_id) REFERENCES projects(user_id,id),
    FOREIGN KEY(user_id,project_id,run_id) REFERENCES runs(user_id,project_id,id)
);
CREATE TABLE metric_buckets (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    terminal_id TEXT NOT NULL,
    bucket_at TEXT NOT NULL,
    bucket_seconds INTEGER NOT NULL CHECK(bucket_seconds > 0),
    counts_json TEXT NOT NULL CHECK(json_valid(counts_json)),
    PRIMARY KEY(user_id,run_id,terminal_id,bucket_at,bucket_seconds),
    FOREIGN KEY(user_id,project_id,run_id) REFERENCES runs(user_id,project_id,id) ON DELETE CASCADE
);
CREATE TABLE artifact_indices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('packet','anomaly','report')),
    relative_path TEXT NOT NULL UNIQUE,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    size_bytes INTEGER NOT NULL CHECK(size_bytes >= 0),
    checksum TEXT,
    gap_json TEXT CHECK(gap_json IS NULL OR json_valid(gap_json)),
    UNIQUE(user_id,id),
    FOREIGN KEY(user_id,project_id,run_id) REFERENCES runs(user_id,project_id,id) ON DELETE CASCADE
);
CREATE INDEX artifacts_by_run_time ON artifact_indices(user_id,run_id,started_at);
CREATE TABLE legacy_migrations (
    source_id TEXT PRIMARY KEY,
    source_checksum TEXT NOT NULL,
    stage TEXT NOT NULL,
    user_id TEXT REFERENCES users(id),
    mapping_json TEXT NOT NULL CHECK(json_valid(mapping_json))
);
