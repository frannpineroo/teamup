package syncsvc_test

import (
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/syncsvc"
)

func TestBackoffGrowsAndCaps(t *testing.T) {
	b := &syncsvc.Backoff{Min: time.Second, Max: 30 * time.Second, Rand: func() float64 { return 1 }}
	want := []time.Duration{1, 2, 4, 8, 16, 30, 30}
	for i, w := range want {
		if got := b.Next(); got != w*time.Second {
			t.Fatalf("attempt %d = %v, want %v", i, got, w*time.Second)
		}
	}
	b.Reset()
	if got := b.Next(); got != time.Second {
		t.Fatalf("after reset = %v", got)
	}
}

func TestBackoffFullJitter(t *testing.T) {
	b := &syncsvc.Backoff{Min: time.Second, Max: 30 * time.Second, Rand: func() float64 { return 0.5 }}
	b.Next()
	if got := b.Next(); got != time.Second {
		t.Fatalf("second attempt with rand 0.5 = %v, want 1s (half of 2s)", got)
	}
}
