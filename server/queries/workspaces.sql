-- name: ListWorkspacesByUser :many
SELECT DISTINCT w.*
FROM workspaces w
JOIN workspace_members wm ON w.id = wm.workspace_id
WHERE wm.user_id = $1
ORDER BY w.name;

-- name: GetWorkspace :one
SELECT * FROM workspaces WHERE id = $1 LIMIT 1;

-- name: CreateWorkspace :one
INSERT INTO workspaces (
  org_id, name, repo_url, default_branch
) VALUES (
  $1, $2, $3, $4
)
RETURNING *;

-- name: UpdateWorkspace :one
UPDATE workspaces
SET name = COALESCE(sqlc.narg('name'), name),
    repo_url = COALESCE(sqlc.narg('repo_url'), repo_url),
    default_branch = COALESCE(sqlc.narg('default_branch'), default_branch),
    updated_at = NOW()
WHERE id = sqlc.arg('id')
RETURNING *;
