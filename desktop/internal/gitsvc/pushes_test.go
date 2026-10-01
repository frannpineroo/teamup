package gitsvc_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func pushes(t *testing.T, s *gitsvc.Service, since map[string]gitsvc.Cursor) ([]gitsvc.Push, map[string]gitsvc.Cursor) {
	t.Helper()
	got, next, err := s.Pushes(ctx, since)
	if err != nil {
		t.Fatal(err)
	}
	return got, next
}

func TestPushesBaselineEmitsNothing(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	commitIn(t, a, "a.txt", "a\n", "a1")
	gitIn(t, a, "push")
	got, next := pushes(t, open(t, a), nil)
	if len(got) != 0 {
		t.Fatalf("baseline emitted %+v", got)
	}
	if c, ok := next["refs/remotes/origin/main"]; !ok || c.SHA != gitIn(t, a, "rev-parse", "HEAD") {
		t.Fatalf("cursor = %+v", next)
	}
	if _, ok := next["refs/remotes/origin/HEAD"]; ok {
		t.Fatal("origin/HEAD must be skipped")
	}
}

func TestPushesCountsCommits(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	s := open(t, a)
	_, since := pushes(t, s, nil)
	commitIn(t, a, "a.txt", "a\n", "a1")
	commitIn(t, a, "b.txt", "b\n", "a2")
	gitIn(t, a, "push")
	got, next := pushes(t, s, since)
	if len(got) != 1 {
		t.Fatalf("got %+v", got)
	}
	p := got[0]
	if p.Branch != "main" || p.Ref != "refs/remotes/origin/main" || p.Commits != 2 || p.Forced || p.NewBranch ||
		p.HeadSHA != gitIn(t, a, "rev-parse", "HEAD") || p.At.IsZero() {
		t.Fatalf("push = %+v", p)
	}
	if again, _ := pushes(t, s, next); len(again) != 0 {
		t.Fatalf("re-read emitted %+v", again)
	}
}

func TestPushesSameSecond(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	s := open(t, a)
	_, since := pushes(t, s, nil)
	commitIn(t, a, "a.txt", "a\n", "a1")
	gitIn(t, a, "push")
	_, since = pushes(t, s, since)
	commitIn(t, a, "b.txt", "b\n", "a2")
	gitIn(t, a, "push")
	commitIn(t, a, "c.txt", "c\n", "a3")
	gitIn(t, a, "push")
	got, _ := pushes(t, s, since)
	if len(got) != 2 || got[0].Commits != 1 || got[1].Commits != 1 || got[0].HeadSHA == got[1].HeadSHA {
		t.Fatalf("got %+v (two pushes, oldest first)", got)
	}
}

func TestPushesNewBranchAndForce(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	s := open(t, a)
	_, since := pushes(t, s, nil)
	gitIn(t, a, "switch", "-c", "feat")
	commitIn(t, a, "f.txt", "f\n", "f1")
	gitIn(t, a, "push", "-u", "origin", "feat")
	gitIn(t, a, "switch", "main")
	commitIn(t, a, "m.txt", "m\n", "m1")
	gitIn(t, a, "push")
	gitIn(t, a, "reset", "--hard", "HEAD~1")
	commitIn(t, a, "m.txt", "other\n", "m1 again")
	gitIn(t, a, "push", "--force")
	got, _ := pushes(t, s, since)
	byBranch := map[string][]gitsvc.Push{}
	for _, p := range got {
		byBranch[p.Branch] = append(byBranch[p.Branch], p)
	}
	if f := byBranch["feat"]; len(f) != 1 || !f[0].NewBranch || f[0].Commits != 0 {
		t.Fatalf("feat = %+v", f)
	}
	if m := byBranch["main"]; len(m) != 2 || m[0].Forced || m[0].Commits != 1 || !m[1].Forced || m[1].Commits != 0 {
		t.Fatalf("main = %+v", m)
	}
}

func TestPushesIgnoresFetchAndDelete(t *testing.T) {
	_, a, b := remoteAndClones(t)
	s := open(t, a)
	gitIn(t, a, "push", "origin", "main:gone")
	_, since := pushes(t, s, nil)
	gitIn(t, a, "push", "origin", "--delete", "gone")
	commitIn(t, b, "b.txt", "b\n", "from b")
	gitIn(t, b, "push")
	gitIn(t, a, "fetch")
	if got, _ := pushes(t, s, since); len(got) != 0 {
		t.Fatalf("got %+v (fetch and delete are not pushes)", got)
	}
}

func TestPushesWithoutReflogOrRemote(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	gitIn(t, a, "config", "core.logAllRefUpdates", "false")
	// git keeps appending to reflog files that exist, so remove them.
	if err := os.RemoveAll(filepath.Join(a, ".git", "logs")); err != nil {
		t.Fatal(err)
	}
	s := open(t, a)
	_, since := pushes(t, s, nil)
	commitIn(t, a, "a.txt", "a\n", "a1")
	gitIn(t, a, "push")
	if got, _ := pushes(t, s, since); len(got) != 0 {
		t.Fatalf("got %+v without a reflog", got)
	}
	solo := newRepo(t, map[string]string{"x.txt": "x\n"})
	if got, next, err := open(t, solo).Pushes(ctx, nil); err != nil || len(got) != 0 || len(next) != 0 {
		t.Fatalf("no origin = %+v %+v %v", got, next, err)
	}
}
