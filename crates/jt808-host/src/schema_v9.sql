-- Folders and messages share one sibling order. Source text stays off the list query.
CREATE TABLE lab_nodes (
    user_id TEXT NOT NULL REFERENCES users(id),
    id TEXT NOT NULL,
    parent TEXT,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    revision INTEGER NOT NULL DEFAULT 1,
    favorite INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    format TEXT CHECK(format IN ('hex','json')),
    edition TEXT,
    message_id INTEGER,
    PRIMARY KEY (user_id,id),
    FOREIGN KEY (user_id,parent) REFERENCES lab_nodes(user_id,id)
);
CREATE INDEX lab_children ON lab_nodes(user_id,parent,position,id);
CREATE INDEX lab_message ON lab_nodes(user_id,message_id,edition);
CREATE TABLE lab_sources (
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    source TEXT NOT NULL,
    PRIMARY KEY(user_id,id),
    FOREIGN KEY(user_id,id) REFERENCES lab_nodes(user_id,id) ON DELETE CASCADE
);
CREATE TABLE lab_recent (
    visit INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL,
    id TEXT NOT NULL,
    UNIQUE(user_id,id),
    FOREIGN KEY(user_id,id) REFERENCES lab_sources(user_id,id) ON DELETE CASCADE
);
CREATE INDEX lab_visits ON lab_recent(user_id,visit DESC);
