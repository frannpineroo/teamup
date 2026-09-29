// Package seed creates the minimum a fresh database needs before the app is usable: one
// organization and one workspace, with existing users as members. It never invents
// content (tasks, messages, agents): the only thread it creates is the workspace's General
// channel, which is structure, not content. Everything else is created from the app.
//
// Nothing runs it automatically: only cmd/seed and tests call it.
package seed

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const (
	OrgID         = "org-principal"
	WorkspaceID   = "ws-principal"
	OrgName       = "Mi organización"
	WorkspaceName = "Espacio principal"
	GeneralTitle  = "General"
)

// Run makes ownerID the owner of the seed org and workspace and adds memberIDs as members,
// creating the org and workspace if they do not exist yet. Every user must already exist.
// It is idempotent: memberships are upserts and existing rows are left as they are.
func Run(ctx context.Context, s store.Store, now time.Time, ownerID string, memberIDs ...string) error {
	now = now.UTC().Truncate(time.Microsecond)
	for _, id := range append([]string{ownerID}, memberIDs...) {
		if _, err := s.GetUser(ctx, id); err != nil {
			return fmt.Errorf("seed: user %s: %w", id, err)
		}
	}

	if _, err := s.GetOrg(ctx, OrgID); errors.Is(err, store.ErrNotFound) {
		if err := s.CreateOrg(ctx, &domain.Organization{ID: OrgID, Name: OrgName, Slug: "mi-organizacion",
			LicenseKind: domain.LicenseStandard, CreatedAt: now, UpdatedAt: now}); err != nil {
			return fmt.Errorf("seed: org: %w", err)
		}
	} else if err != nil {
		return fmt.Errorf("seed: check org: %w", err)
	}
	if _, err := s.GetWorkspace(ctx, WorkspaceID); errors.Is(err, store.ErrNotFound) {
		if err := s.CreateWorkspace(ctx, &domain.Workspace{ID: WorkspaceID, OrgID: OrgID, Name: WorkspaceName,
			DefaultBranch: "main", CreatedAt: now, UpdatedAt: now}); err != nil {
			return fmt.Errorf("seed: workspace: %w", err)
		}
	} else if err != nil {
		return fmt.Errorf("seed: check workspace: %w", err)
	}

	add := func(userID string, role domain.OrgRole) error {
		if err := s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: OrgID, UserID: userID, Role: role, CreatedAt: now}); err != nil {
			return fmt.Errorf("seed: org membership %s: %w", userID, err)
		}
		if err := s.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: WorkspaceID, UserID: userID, Role: role, CreatedAt: now}); err != nil {
			return fmt.Errorf("seed: workspace membership %s: %w", userID, err)
		}
		return nil
	}
	if err := add(ownerID, domain.RoleOwner); err != nil {
		return err
	}
	for _, id := range memberIDs {
		if err := add(id, domain.RoleMember); err != nil {
			return err
		}
	}
	return ensureGeneral(ctx, s, ownerID, now)
}

// ensureGeneral creates the workspace's General channel unless it exists already.
func ensureGeneral(ctx context.Context, s store.Store, ownerID string, now time.Time) error {
	id := domain.GeneralThreadID(WorkspaceID)
	return s.Apply(ctx, WorkspaceID, func(ctx context.Context, tx store.Tx) error {
		if _, err := tx.GetThread(ctx, id); err == nil {
			return nil
		} else if !errors.Is(err, store.ErrNotFound) {
			return fmt.Errorf("seed: check general: %w", err)
		}
		title := GeneralTitle
		return tx.PutThread(ctx, &domain.Thread{
			ID: id, WorkspaceID: WorkspaceID, Kind: domain.ThreadProject, Title: &title,
			Visibility: domain.VisibilityTeam, CreatedBy: ownerID, CreatedAt: now, UpdatedAt: now,
		})
	})
}
