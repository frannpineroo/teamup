package pgstore_test

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"net/url"
	"os"
	"testing"

	"github.com/jackc/pgx/v5"
	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/store/pgstore"
	"github.com/frannpineroo/teamup/server/internal/store/storetest"
	"github.com/frannpineroo/teamup/server/migrations"
)

// These tests need a Postgres to talk to. Each test works in its own throwaway schema, so
// TEAMUP_TEST_DB_URL can point at a shared development database without touching its data.
func testDatabaseURL(t *testing.T) string {
	t.Helper()
	u := os.Getenv("TEAMUP_TEST_DB_URL")
	if u == "" {
		t.Skip("TEAMUP_TEST_DB_URL is not set; skipping Postgres tests")
	}
	return u
}

// freshSchema creates an empty schema, returns a URL whose search_path points at it, and
// drops it when the test ends.
func freshSchema(t *testing.T, base string) string {
	t.Helper()
	ctx := context.Background()
	b := make([]byte, 6)
	_, _ = rand.Read(b)
	schema := "test_" + hex.EncodeToString(b)

	conn, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, "create schema "+schema); err != nil {
		t.Fatalf("create schema: %v", err)
	}
	t.Cleanup(func() {
		c, err := pgx.Connect(context.Background(), base)
		if err != nil {
			t.Logf("cleanup connect: %v", err)
			return
		}
		defer c.Close(context.Background())
		if _, err := c.Exec(context.Background(), "drop schema "+schema+" cascade"); err != nil {
			t.Logf("drop schema %s: %v", schema, err)
		}
	})

	parsed, err := url.Parse(base)
	if err != nil {
		t.Fatalf("parse TEAMUP_TEST_DB_URL: %v", err)
	}
	q := parsed.Query()
	q.Set("search_path", schema)
	parsed.RawQuery = q.Encode()
	return parsed.String()
}

func openMigrated(t *testing.T, base string) *pgstore.Store {
	t.Helper()
	ctx := context.Background()
	scoped := freshSchema(t, base)
	db, err := sql.Open("pgx", scoped)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := migrations.Up(ctx, db); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	_ = db.Close()

	st, err := pgstore.New(ctx, scoped)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func TestContract(t *testing.T) {
	base := testDatabaseURL(t)
	storetest.Run(t, func(t *testing.T) store.Store { return openMigrated(t, base) })
}

func TestMigrationsRoundTrip(t *testing.T) {
	base := testDatabaseURL(t)
	ctx := context.Background()
	db, err := sql.Open("pgx", freshSchema(t, base))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()

	p, err := migrations.NewProvider(db)
	if err != nil {
		t.Fatal(err)
	}
	countTables := func() int {
		var n int
		err := db.QueryRowContext(ctx, `select count(*) from information_schema.tables
			where table_schema = current_schema() and table_name <> 'goose_db_version'`).Scan(&n)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}

	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up: %v", err)
	}
	if n := countTables(); n != 28 {
		t.Fatalf("after up: %d tables, want 28", n)
	}
	if _, err := p.DownTo(ctx, 0); err != nil {
		t.Fatalf("down: %v", err)
	}
	if n := countTables(); n != 0 {
		t.Fatalf("after down: %d tables, want 0", n)
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up again: %v", err)
	}
}

func TestMigrationBackfillsGeneral(t *testing.T) {
	base := testDatabaseURL(t)
	ctx := context.Background()
	db, err := sql.Open("pgx", freshSchema(t, base))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	p, err := migrations.NewProvider(db)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 5); err != nil {
		t.Fatalf("up to 5: %v", err)
	}
	for _, q := range []string{
		`insert into users (id, email, name, initials) values ('u-owner', 'o@example.test', 'Owner', 'OW'), ('u-member', 'm@example.test', 'Member', 'ME')`,
		`insert into organizations (id, name, slug) values ('org-a', 'A', 'a')`,
		`insert into workspaces (id, org_id, name) values ('ws-a', 'org-a', 'A'), ('ws-empty', 'org-a', 'Empty')`,
		`insert into workspace_memberships (workspace_id, user_id, role) values ('ws-a', 'u-member', 'member'), ('ws-a', 'u-owner', 'owner')`,
	} {
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up: %v", err)
	}
	var id, kind, title, visibility, createdBy string
	err = db.QueryRowContext(ctx, `select id, kind, title, visibility, created_by from threads where workspace_id = 'ws-a'`).
		Scan(&id, &kind, &title, &visibility, &createdBy)
	if err != nil {
		t.Fatal(err)
	}
	if id != "thread-general-ws-a" || kind != "project" || title != "General" || visibility != "team" || createdBy != "u-owner" {
		t.Fatalf("general = %s %s %s %s %s", id, kind, title, visibility, createdBy)
	}
	var n int
	if err := db.QueryRowContext(ctx, `select count(*) from threads where workspace_id = 'ws-empty'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("a workspace without an owner got %d threads", n)
	}
}

func TestMigrationScopesInvitationsToWorkspaces(t *testing.T) {
	base := testDatabaseURL(t)
	ctx := context.Background()
	db, err := sql.Open("pgx", freshSchema(t, base))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	p, err := migrations.NewProvider(db)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := p.UpTo(ctx, 6); err != nil {
		t.Fatalf("up to 6: %v", err)
	}
	for _, q := range []string{
		`insert into users (id, email, name, initials) values ('u1', 'a@example.test', 'A', 'A')`,
		`insert into organizations (id, name, slug) values ('org-a', 'A', 'a')`,
		`insert into invitations (id, org_id, email, role, token_hash, invited_by, expires_at)
		 values ('inv-pending', 'org-a', 'p@example.test', 'member', 'h1', 'u1', now() + interval '1 day')`,
		`insert into invitations (id, org_id, email, role, token_hash, invited_by, expires_at, accepted_at, accepted_by)
		 values ('inv-accepted', 'org-a', 'q@example.test', 'member', 'h2', 'u1', now(), now(), 'u1')`,
	} {
		if _, err := db.ExecContext(ctx, q); err != nil {
			t.Fatalf("%s: %v", q, err)
		}
	}
	if _, err := p.Up(ctx); err != nil {
		t.Fatalf("up: %v", err)
	}
	var ids []string
	rows, err := db.QueryContext(ctx, `select id from invitations where workspace_id is null and revoked_at is null order by id`)
	if err != nil {
		t.Fatal(err)
	}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	_ = rows.Close()
	if len(ids) != 1 || ids[0] != "inv-accepted" {
		t.Fatalf("invitations after 00007 = %v, want only the accepted one", ids)
	}
	if _, err := p.DownTo(ctx, 6); err != nil {
		t.Fatalf("down to 6: %v", err)
	}
}
