-- name: GetThread :one
SELECT * FROM threads WHERE id = $1 LIMIT 1;

-- name: CreateThread :one
INSERT INTO threads (
  workspace_id, kind, subject_id, owner_id, visibility
) VALUES (
  $1, $2, $3, $4, $5
)
RETURNING *;

-- name: ListThreadsByWorkspace :many
SELECT * FROM threads
WHERE workspace_id = $1
ORDER BY updated_at DESC;
