package pgstore

import (
	"context"

	"github.com/jackc/pgx/v5/pgconn"
)

// write runs one statement of an Apply batch inside a savepoint. Postgres aborts the whole
// transaction on any failed statement; the savepoint confines a constraint violation to
// that statement, so a caller that handles the error can keep using the batch, exactly as
// it can with the memstore.
func (t *pgTx) write(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error) {
	sp, err := t.tx.Begin(ctx)
	if err != nil {
		return pgconn.CommandTag{}, err
	}
	tag, err := sp.Exec(ctx, sql, args...)
	if err != nil {
		_ = sp.Rollback(ctx)
		return tag, err
	}
	return tag, sp.Commit(ctx)
}
