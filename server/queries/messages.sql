-- name: ListMessagesByThread :many
SELECT * FROM messages
WHERE thread_id = $1
ORDER BY created_at DESC
LIMIT $2;

-- name: CreateMessage :one
INSERT INTO messages (
  thread_id, author_id, author_kind, body
) VALUES (
  $1, $2, $3, $4
)
RETURNING *;
