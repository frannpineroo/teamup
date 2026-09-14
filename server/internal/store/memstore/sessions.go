package memstore

import (
	"context"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

func (s *Store) ConsumeLoginSession(_ context.Context, id string, at time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	ls, ok := s.loginSessions[id]
	if !ok {
		return fmt.Errorf("consume login session %q: %w", id, store.ErrNotFound)
	}
	if ls.ConsumedAt != nil {
		return fmt.Errorf("consume login session %q: already consumed: %w", id, store.ErrConflict)
	}
	c := clone(ls)
	c.ConsumedAt = &at
	s.loginSessions[id] = c
	return nil
}

func (s *Store) RotateDeviceSession(_ context.Context, oldID string, at time.Time, next *domain.DeviceSession) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	old, ok := s.deviceSessions[oldID]
	if !ok {
		return fmt.Errorf("rotate device session %q: %w", oldID, store.ErrNotFound)
	}
	if old.RevokedAt != nil {
		return fmt.Errorf("rotate device session %q: already revoked: %w", oldID, store.ErrConflict)
	}
	for _, existing := range s.deviceSessions {
		if existing.RefreshTokenHash == next.RefreshTokenHash {
			return fmt.Errorf("rotate device session: refresh hash taken: %w", store.ErrConflict)
		}
	}
	revoked := clone(old)
	revoked.RevokedAt = &at
	s.deviceSessions[oldID] = revoked
	s.deviceSessions[next.ID] = clone(next)
	return nil
}
