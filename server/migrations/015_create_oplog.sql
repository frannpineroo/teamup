-- +goose Up
CREATE TABLE oplog (
  seq BIGSERIAL PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  op_type TEXT NOT NULL,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  data JSONB NOT NULL,
  author_id TEXT,
  client_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_oplog_workspace_seq ON oplog(workspace_id, seq);
CREATE INDEX idx_oplog_client ON oplog(client_id) WHERE client_id IS NOT NULL;

-- +goose Down
DROP TABLE oplog;
