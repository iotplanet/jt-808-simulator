CREATE TABLE anomaly_contexts (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    artifact_id TEXT NOT NULL,
    terminal_id TEXT,
    first_at TEXT NOT NULL,
    last_at TEXT NOT NULL,
    summary_json TEXT NOT NULL CHECK(json_valid(summary_json)),
    PRIMARY KEY(user_id,artifact_id),
    FOREIGN KEY(user_id,artifact_id) REFERENCES artifact_indices(user_id,id) ON DELETE CASCADE,
    FOREIGN KEY(user_id,project_id,run_id) REFERENCES runs(user_id,project_id,id) ON DELETE CASCADE
);
CREATE INDEX anomalies_by_run_time ON anomaly_contexts(user_id,run_id,first_at DESC,artifact_id DESC);
