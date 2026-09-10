-- +goose Up
CREATE TABLE threads (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::TEXT,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  subject_id TEXT,
  owner_id TEXT REFERENCES users(id),
  visibility TEXT NOT NULL DEFAULT 'workspace',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_threads_workspace ON threads(workspace_id);
CREATE INDEX idx_threads_subject ON threads(kind, subject_id);
CREATE INDEX idx_threads_owner ON threads(owner_id);

-- +goose Down
DROP TABLE threads;
