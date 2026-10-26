package memstore

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// liveEmailCode is not consumed, not expired at now and not dead from attempts.
func liveEmailCode(c *domain.EmailLoginCode, now time.Time) bool {
	return c.ConsumedAt == nil && c.ExpiresAt.After(now) && c.Attempts < domain.EmailCodeMaxAttempts
}

func (s *Store) CreateEmailLoginCode(_ context.Context, c *domain.EmailLoginCode) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.emailCodes[c.ID]; exists {
		return fmt.Errorf("create email login code %q: %w", c.ID, store.ErrConflict)
	}
	n := clone(c)
	n.Email = strings.ToLower(n.Email)
	s.emailCodes[c.ID] = n
	return nil
}

func (s *Store) CountEmailLoginCodes(_ context.Context, email string, since time.Time) (int, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	n := 0
	for _, c := range s.emailCodes {
		if strings.EqualFold(c.Email, email) && !c.CreatedAt.Before(since) {
			n++
		}
	}
	return n, nil
}

func (s *Store) CountEmailLoginCodesByIP(_ context.Context, ip string, since time.Time) (int, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	n := 0
	for _, c := range s.emailCodes {
		if c.IP == ip && !c.CreatedAt.Before(since) {
			n++
		}
	}
	return n, nil
}

func (s *Store) ConsumeEmailLoginCodes(_ context.Context, email string, at time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, c := range s.emailCodes {
		if strings.EqualFold(c.Email, email) && c.ConsumedAt == nil {
			n := clone(c)
			n.ConsumedAt = &at
			s.emailCodes[id] = n
		}
	}
	return nil
}

func (s *Store) LatestEmailLoginCode(_ context.Context, email string, now time.Time) (*domain.EmailLoginCode, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var latest *domain.EmailLoginCode
	for _, c := range s.emailCodes {
		if !strings.EqualFold(c.Email, email) || !liveEmailCode(c, now) {
			continue
		}
		if latest == nil || c.CreatedAt.After(latest.CreatedAt) || (c.CreatedAt.Equal(latest.CreatedAt) && c.ID > latest.ID) {
			latest = c
		}
	}
	if latest == nil {
		return nil, fmt.Errorf("email login code for %q: %w", email, store.ErrNotFound)
	}
	return clone(latest), nil
}

func (s *Store) AddEmailLoginAttempt(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.emailCodes[id]
	if !ok || c.ConsumedAt != nil || c.Attempts >= domain.EmailCodeMaxAttempts {
		return fmt.Errorf("email login attempt %q: %w", id, store.ErrConflict)
	}
	n := clone(c)
	n.Attempts++
	s.emailCodes[id] = n
	return nil
}

func (s *Store) ConsumeEmailLoginCode(_ context.Context, id string, at time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.emailCodes[id]
	if !ok || c.ConsumedAt != nil || c.Attempts >= domain.EmailCodeMaxAttempts {
		return fmt.Errorf("consume email login code %q: %w", id, store.ErrConflict)
	}
	n := clone(c)
	n.ConsumedAt = &at
	s.emailCodes[id] = n
	return nil
}

func (s *Store) DeleteEmailLoginCodesBefore(_ context.Context, before time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, c := range s.emailCodes {
		if c.CreatedAt.Before(before) {
			delete(s.emailCodes, id)
		}
	}
	return nil
}
