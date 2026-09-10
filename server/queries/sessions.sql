-- name: GetSession :one
SELECT * FROM sessions WHERE id = $1 LIMIT 1;

-- name: GetSessionByRefreshToken :one
SELECT * FROM sessions WHERE refresh_token_hash = $1 LIMIT 1;

-- name: CreateSession :one
INSERT INTO sessions (
  user_id, refresh_token_hash, expires_at
) VALUES (
  $1, $2, $3
)
RETURNING *;

-- name: UpdateSessionLastUsed :exec
UPDATE sessions
SET last_used_at = NOW()
WHERE id = $1;

-- name: DeleteSession :exec
DELETE FROM sessions WHERE id = $1;

-- name: DeleteExpiredSessions :exec
DELETE FROM sessions WHERE expires_at < NOW();
