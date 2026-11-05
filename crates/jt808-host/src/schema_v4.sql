CREATE TABLE metric_checkpoints (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    terminal_id TEXT NOT NULL,
    sample_at TEXT NOT NULL,
    sample_version INTEGER NOT NULL,
    counts_json TEXT NOT NULL CHECK(json_valid(counts_json)),
    PRIMARY KEY(user_id,run_id,terminal_id),
    FOREIGN KEY(user_id,project_id,run_id) REFERENCES runs(user_id,project_id,id) ON DELETE CASCADE
);
CREATE TABLE control_retention (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    epoch INTEGER NOT NULL DEFAULT 0,
    expired_before TEXT
);
CREATE TABLE project_retention (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    removed_runs INTEGER NOT NULL DEFAULT 0,
    last_pruned_at TEXT NOT NULL,
    PRIMARY KEY(user_id,project_id),
    FOREIGN KEY(user_id,project_id) REFERENCES projects(user_id,id) ON DELETE CASCADE
);
CREATE TABLE gc_files (
    relative_path TEXT PRIMARY KEY,
    queued_at TEXT NOT NULL
);
