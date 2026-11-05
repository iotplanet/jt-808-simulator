-- Sources are staged privately. Projects/history become visible together only
-- in the transaction that marks the workspace migration complete.
CREATE TABLE legacy_sources (
    source_id TEXT PRIMARY KEY,
    relative_path TEXT NOT NULL UNIQUE,
    checksum TEXT NOT NULL,
    content BLOB NOT NULL
);
-- These tombstones deliberately survive history retention. An old accepted
-- request must never turn into a new execution after its history expires.
CREATE TABLE legacy_requests (
    user_id TEXT NOT NULL REFERENCES users(id),
    request_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    input_json TEXT NOT NULL CHECK(json_valid(input_json)),
    summary_json TEXT NOT NULL CHECK(json_valid(summary_json)),
    PRIMARY KEY(user_id,request_id)
);
