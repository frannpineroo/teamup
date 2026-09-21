package ws

import (
	"sync"
	"time"
)

// Per-connection limits from shared/api.md: 100 ops/s and 20 presence frames/s.
const (
	OpsPerSecond      = 100
	PresencePerSecond = 20
)

// bucket is a token bucket holding at most perSecond tokens and refilling perSecond
// tokens per second.
type bucket struct {
	perSecond float64
	tokens    float64
	last      time.Time
}

func newBucket(perSecond int, now time.Time) *bucket {
	return &bucket{perSecond: float64(perSecond), tokens: float64(perSecond), last: now}
}

// take spends n tokens and reports whether they were available. A refused take spends
// nothing, so a batch is either fully admitted or fully rejected.
func (b *bucket) take(n int, now time.Time) bool {
	if elapsed := now.Sub(b.last).Seconds(); elapsed > 0 {
		b.tokens = min(b.perSecond, b.tokens+elapsed*b.perSecond)
		b.last = now
	}
	if float64(n) > b.tokens {
		return false
	}
	b.tokens -= float64(n)
	return true
}

// Limiter keeps one bucket per key. POST /mutations has no connection, so it keys the
// ops limit by user and workspace.
type Limiter struct {
	perSecond int
	mu        sync.Mutex
	buckets   map[string]*bucket
}

func NewLimiter(perSecond int) *Limiter {
	return &Limiter{perSecond: perSecond, buckets: map[string]*bucket{}}
}

// Allow spends n tokens from key's bucket and reports whether they were available.
func (l *Limiter) Allow(key string, n int, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	b := l.buckets[key]
	if b == nil {
		b = newBucket(l.perSecond, now)
		l.buckets[key] = b
	}
	return b.take(n, now)
}
