-- name: ListEventsByWorkspace :many
SELECT * FROM events
WHERE workspace_id = $1
ORDER BY created_at DESC
LIMIT $2;

-- name: CreateEvent :one
INSERT INTO events (
  workspace_id, actor_id, actor_kind, event_type, text, task_id, file_path, pr_number
) VALUES (
  $1, $2, $3, $4, $5, $6, $7, $8
)
RETURNING *;
