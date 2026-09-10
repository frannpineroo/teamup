-- +goose Up
CREATE TABLE task_participants (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL,
  member_kind TEXT NOT NULL,
  added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (task_id, member_id)
);

CREATE INDEX idx_task_participants_member ON task_participants(member_id);

-- +goose Down
DROP TABLE task_participants;
