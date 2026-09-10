-- name: ListTasksByWorkspace :many
SELECT * FROM tasks
WHERE workspace_id = $1
ORDER BY created_at DESC;

-- name: GetTask :one
SELECT * FROM tasks WHERE id = $1 LIMIT 1;

-- name: CreateTask :one
INSERT INTO tasks (
  workspace_id, title, description, status, created_by
) VALUES (
  $1, $2, $3, 'backlog', $4
)
RETURNING *;

-- name: UpdateTask :one
UPDATE tasks
SET title = COALESCE(sqlc.narg('title'), title),
    description = COALESCE(sqlc.narg('description'), description),
    status = COALESCE(sqlc.narg('status'), status),
    progress = COALESCE(sqlc.narg('progress'), progress),
    branch = COALESCE(sqlc.narg('branch'), branch),
    updated_at = NOW()
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: DeleteTask :exec
DELETE FROM tasks WHERE id = $1;
