CREATE TABLE packet_entries (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    event_id TEXT NOT NULL,
    segment_id TEXT NOT NULL,
    terminal_id TEXT,
    event_at TEXT NOT NULL,
    byte_offset INTEGER NOT NULL CHECK(byte_offset >= 0),
    byte_length INTEGER NOT NULL CHECK(byte_length > 0),
    checksum TEXT NOT NULL,
    metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json)),
    PRIMARY KEY(user_id,run_id,event_id),
    FOREIGN KEY(user_id,project_id,run_id) REFERENCES runs(user_id,project_id,id) ON DELETE CASCADE,
    FOREIGN KEY(user_id,segment_id) REFERENCES artifact_indices(user_id,id) ON DELETE CASCADE
);
CREATE INDEX packets_by_terminal_time ON packet_entries(user_id,run_id,terminal_id,event_at DESC,event_id DESC);
CREATE INDEX packets_by_run_time ON packet_entries(user_id,run_id,event_at DESC,event_id DESC);
CREATE TABLE packet_gaps (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    reason TEXT NOT NULL,
    first_at TEXT NOT NULL,
    last_at TEXT NOT NULL,
    affected_events INTEGER NOT NULL CHECK(affected_events >= 0),
    PRIMARY KEY(user_id,run_id,reason),
    FOREIGN KEY(user_id,project_id,run_id) REFERENCES runs(user_id,project_id,id) ON DELETE CASCADE
);
