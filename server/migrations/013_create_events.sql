-- +goose Up
CREATE TABLE events (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL,
  actor_kind TEXT NOT NULL,
  event_type TEXT NOT NULL,
  text TEXT NOT NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  file_path TEXT,
  pr_number INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_events_workspace ON events(workspace_id, created_at DESC);
CREATE INDEX idx_events_task ON events(task_id);

-- +goose Down
DROP TABLE events;
