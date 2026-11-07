CREATE TABLE project_tree_order (
    user_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    position INTEGER NOT NULL CHECK(position >= 0),
    PRIMARY KEY(user_id,project_id),
    FOREIGN KEY(user_id,project_id) REFERENCES projects(user_id,id) ON DELETE CASCADE
);
CREATE INDEX project_tree_order_by_owner ON project_tree_order(user_id,position,project_id);
INSERT INTO project_tree_order(user_id,project_id,position)
SELECT user_id,id,ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY created_at,id)-1 FROM projects;
