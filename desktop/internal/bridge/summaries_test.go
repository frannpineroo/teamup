package bridge_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
)

func TestSummariesCachesAndFallsBack(t *testing.T) {
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})

	live, err := b.Summaries("ws")
	if err != nil {
		t.Fatal(err)
	}
	if got := srv.OrgCalls(); len(got) != 1 || strings.TrimSpace(got[0]) != "GET /v1/workspaces/ws/summaries" {
		t.Fatalf("calls = %v", got)
	}

	// A 5xx serves what was stored.
	srv.FailOrgNext(http.StatusInternalServerError)
	got, err := b.Summaries("ws")
	if err != nil || string(got) != string(live) {
		t.Fatalf("after 500 = %s, %v; want %s", got, err, live)
	}

	// 4xx is an error, not the cache: access to the workspace may be gone.
	srv.FailOrgNext(http.StatusForbidden)
	if _, err := b.Summaries("ws"); err == nil {
		t.Fatal("403 served the cache")
	}

	// Server down: the stored body again.
	srv.Close()
	got, err = b.Summaries("ws")
	if err != nil || string(got) != string(live) {
		t.Fatalf("server down = %s, %v; want %s", got, err, live)
	}

	// Another workspace has nothing stored: the failure is the answer.
	if _, err := b.Summaries("ws-2"); err == nil {
		t.Fatal("no cache and no server must fail")
	}
}
