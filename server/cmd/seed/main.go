// Command seed creates the seed organization and workspace ("Mi organización" /
// "Espacio principal") in the database in TEAMUP_DB_URL and makes an existing user its
// owner. Sign in to the app once first so the user exists. It creates no other content and
// is idempotent.
//
//	go run ./cmd/seed -owner you@example.com
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"time"

	"github.com/frannpineroo/teamup/server/internal/seed"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/store/pgstore"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "seed:", err)
		os.Exit(1)
	}
}

func run() error {
	owner := flag.String("owner", "", "email of the user who owns the workspace (required)")
	flag.Parse()
	if *owner == "" {
		return fmt.Errorf("-owner is required: the email you signed in with")
	}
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

	user, err := pg.GetUserByEmail(ctx, *owner)
	if errors.Is(err, store.ErrNotFound) {
		return fmt.Errorf("no user with email %s: sign in to the app once first", *owner)
	} else if err != nil {
		return err
	}
	if err := seed.Run(ctx, pg, time.Now(), user.ID); err != nil {
		return err
	}
	fmt.Printf("ready: %s owns org %s, workspace %s\n", *owner, seed.OrgID, seed.WorkspaceID)
	return nil
}
