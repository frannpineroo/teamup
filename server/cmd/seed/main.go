// Command seed loads the development fixture (org-fintech / fintech-payments) into the
// database in TEAMUP_DB_URL. Run migrations first. It is idempotent: a second run does
// nothing.
package main

import (
	"context"
	"fmt"
	"os"
	"time"

	"github.com/frannpineroo/teamup/server/internal/seed"
	"github.com/frannpineroo/teamup/server/internal/store/pgstore"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "seed:", err)
		os.Exit(1)
	}
}

func run() error {
	url := os.Getenv("TEAMUP_DB_URL")
	if url == "" {
		return fmt.Errorf("TEAMUP_DB_URL is not set (see .env.example)")
	}
	ctx := context.Background()
	pg, err := pgstore.New(ctx, url)
	if err != nil {
		return err
	}
	defer pg.Close()

	if err := seed.Run(ctx, pg, time.Now()); err != nil {
		return err
	}
	fmt.Printf("fixture ready: org %s, workspace %s\n", seed.OrgID, seed.WorkspaceID)
	return nil
}
