// Package testfixture loads what the server tests share: one user who owns the seed
// workspace. It is test data only; the app never loads it.
package testfixture

import (
	"context"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/seed"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const (
	OrgID         = seed.OrgID
	WorkspaceID   = seed.WorkspaceID
	DefaultUserID = "test-user"
)

// Load writes the fixture into an empty store.
func Load(ctx context.Context, s store.Store, now time.Time) error {
	now = now.UTC().Truncate(time.Microsecond)
	if err := s.CreateUser(ctx, &domain.User{ID: DefaultUserID, Email: DefaultUserID + "@teamup.dev", Name: DefaultUserID,
		Initials: "T", CreatedAt: now, UpdatedAt: now}); err != nil {
		return fmt.Errorf("testfixture: user: %w", err)
	}
	return seed.Run(ctx, s, now, DefaultUserID)
}
