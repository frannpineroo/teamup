package syncsvc

import (
	"math/rand/v2"
	"time"
)

// Backoff is exponential backoff with full jitter: attempt n waits a random duration in
// [0, min(Max, Min*2^n)]. Reset after a success.
type Backoff struct {
	Min, Max time.Duration  // 1 s, 30 s
	Rand     func() float64 // nil: math/rand/v2

	attempt int
}

// Next returns the wait before the next attempt and counts the attempt.
func (b *Backoff) Next() time.Duration {
	ceiling := b.Max
	if b.attempt < 32 { // beyond this the shift overflows; Max has long been reached
		if d := b.Min << b.attempt; d > 0 && d < b.Max {
			ceiling = d
		}
	}
	b.attempt++
	r := b.Rand
	if r == nil {
		r = rand.Float64
	}
	return time.Duration(r() * float64(ceiling))
}

// Reset starts the sequence over.
func (b *Backoff) Reset() { b.attempt = 0 }
