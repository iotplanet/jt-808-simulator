CREATE TABLE shared_resources (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('server','scenario')),
    current_revision INTEGER NOT NULL CHECK(current_revision > 0),
    deleted INTEGER NOT NULL DEFAULT 0 CHECK(deleted IN (0,1)),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id,id),
    FOREIGN KEY(user_id,id,current_revision) REFERENCES shared_resource_revisions(user_id,resource_id,revision) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE shared_resource_revisions (
    user_id TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    revision INTEGER NOT NULL CHECK(revision > 0),
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    data_json TEXT NOT NULL CHECK(json_valid(data_json)),
    editions_json TEXT NOT NULL CHECK(json_valid(editions_json)),
    created_at TEXT NOT NULL,
    PRIMARY KEY(user_id,resource_id,revision),
    FOREIGN KEY(user_id,resource_id) REFERENCES shared_resources(user_id,id) ON DELETE CASCADE
);
CREATE INDEX shared_resources_by_owner ON shared_resources(user_id,deleted,kind,updated_at DESC,id);
CREATE TRIGGER immutable_shared_resource_revision BEFORE UPDATE ON shared_resource_revisions
BEGIN SELECT RAISE(ABORT,'shared resource revisions are immutable'); END;
