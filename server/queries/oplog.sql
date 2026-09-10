-- name: ListOplogSince :many
SELECT * FROM oplog
WHERE workspace_id = $1 AND seq > $2
ORDER BY seq ASC
LIMIT $3;

-- name: AppendOp :one
INSERT INTO oplog (
  workspace_id, op_type, table_name, record_id, data, author_id, client_id
) VALUES (
  $1, $2, $3, $4, $5, $6, $7
)
RETURNING *;

-- name: GetOpByClientID :one
SELECT * FROM oplog
WHERE client_id = $1
LIMIT 1;
