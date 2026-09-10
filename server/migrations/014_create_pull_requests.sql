-- +goose Up
CREATE TABLE pull_requests (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  state TEXT NOT NULL,
  author_id TEXT REFERENCES users(id),
  task_id TEXT REFERENCES tasks(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  merged_at TIMESTAMPTZ,
  PRIMARY KEY (workspace_id, number)
);

CREATE INDEX idx_prs_workspace ON pull_requests(workspace_id);
CREATE INDEX idx_prs_task ON pull_requests(task_id);

-- +goose Down
DROP TABLE pull_requests;
