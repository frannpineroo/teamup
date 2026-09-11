// Command migrate manages the Postgres schema in TEAMUP_DB_URL.
//
//	go run ./cmd/migrate up      apply pending migrations (default)
//	go run ./cmd/migrate down    roll back the latest migration
//	go run ./cmd/migrate status  list migrations and whether they are applied
//	go run ./cmd/migrate reset   roll back every migration (deletes all data)
package main

import (
	"context"
	"database/sql"
	"fmt"
	"os"

	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/frannpineroo/teamup/server/migrations"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "migrate:", err)
		os.Exit(1)
	}
}

func run() error {
	command := "up"
	if len(os.Args) > 1 {
		command = os.Args[1]
	}
	url := os.Getenv("TEAMUP_DB_URL")
	if url == "" {
		return fmt.Errorf("TEAMUP_DB_URL is not set (see .env.example)")
	}
	db, err := sql.Open("pgx", url)
	if err != nil {
		return err
	}
	defer db.Close()

	ctx := context.Background()
	p, err := migrations.NewProvider(db)
	if err != nil {
		return err
	}

	switch command {
	case "up":
		results, err := p.Up(ctx)
		for _, r := range results {
			fmt.Printf("up    %s (%s)\n", r.Source.Path, r.Duration)
		}
		if err == nil && len(results) == 0 {
			fmt.Println("no pending migrations")
		}
		return err
	case "down":
		r, err := p.Down(ctx)
		if r != nil {
			fmt.Printf("down  %s (%s)\n", r.Source.Path, r.Duration)
		}
		return err
	case "reset":
		results, err := p.DownTo(ctx, 0)
		for _, r := range results {
			fmt.Printf("down  %s (%s)\n", r.Source.Path, r.Duration)
		}
		return err
	case "status":
		statuses, err := p.Status(ctx)
		if err != nil {
			return err
		}
		for _, s := range statuses {
			applied := "pending"
			if !s.AppliedAt.IsZero() {
				applied = "applied " + s.AppliedAt.UTC().Format("2006-01-02 15:04:05")
			}
			fmt.Printf("%-40s %s\n", s.Source.Path, applied)
		}
		return nil
	default:
		return fmt.Errorf("unknown command %q (use up, down, status or reset)", command)
	}
}
