package bridge_test

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/fakeserver"
	"github.com/frannpineroo/teamup/desktop/internal/termsvc"
)

// linkedCloneWithServer is linkedClone plus the fake server, to read the accepted ops.
func linkedCloneWithServer(t *testing.T) (*bridge.Bridge, *fakeserver.Server, string) {
	t.Helper()
	isolateGit(t)
	root := t.TempDir()
	origin := filepath.Join(root, "origin.git")
	sh(t, root, "init", "--bare", "-b", "main", origin)
	mine := filepath.Join(root, "mine")
	sh(t, root, "clone", origin, mine)
	commitAndPush(t, mine, "README.md", "-u", "origin", "main")
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.OpenWorkspace(mine); err != nil {
		t.Fatal(err)
	}
	mine, _ = filepath.EvalSymlinks(mine)
	return b, srv, mine
}

func pushIDs(ids []string) []string {
	var out []string
	for _, id := range ids {
		if strings.HasPrefix(id, "push_") {
			out = append(out, id)
		}
	}
	return out
}

func commitAndPush(t *testing.T, dir, name string, args ...string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, name), []byte(name+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, dir, "add", "-A")
	sh(t, dir, "commit", "-m", name)
	sh(t, dir, append([]string{"push"}, args...)...)
}

func waitPushes(t *testing.T, accepted func() []string, n int) []string {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if got := pushIDs(accepted()); len(got) >= n {
			return got
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("pushes = %v, want %d", pushIDs(accepted()), n)
	return nil
}

func TestPushScanSendsOneOpPerPush(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	if err := b.Resume("ws", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitSync(); err != nil { // baseline
		t.Fatal(err)
	}
	commitAndPush(t, mine, "a.txt")
	if _, err := b.GitSync(); err != nil {
		t.Fatal(err)
	}
	got := waitPushes(t, srv.AcceptedIDs, 1)
	if len(got) != 1 || len(got[0]) != len("push_")+32 {
		t.Fatalf("ids = %v", got)
	}
}

func TestPushScanIsIdempotent(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	_ = b.Resume("ws", 0)
	_, _ = b.GitSync()
	commitAndPush(t, mine, "a.txt")
	for range 3 {
		_, _ = b.GitSync()
	}
	waitPushes(t, srv.AcceptedIDs, 1)
	time.Sleep(200 * time.Millisecond)
	if got := pushIDs(srv.AcceptedIDs()); len(got) != 1 {
		t.Fatalf("ids = %v (re-reading must not resend)", got)
	}
}

func TestPushScanAfterGitPushAndForceBack(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	_ = b.Resume("ws", 0)
	_, _ = b.GitSync()
	if err := os.WriteFile(filepath.Join(mine, "x.txt"), []byte("x\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mine, "add", "-A")
	sh(t, mine, "commit", "-m", "x")
	if err := b.GitPush(); err != nil { // GitPush scans by itself
		t.Fatal(err)
	}
	waitPushes(t, srv.AcceptedIDs, 1)
	head := sh(t, mine, "rev-parse", "HEAD")
	sh(t, mine, "reset", "--hard", "HEAD~1")
	sh(t, mine, "push", "--force")
	time.Sleep(1100 * time.Millisecond) // a new reflog second, so the id differs
	sh(t, mine, "reset", "--hard", head)
	sh(t, mine, "push", "--force")
	_, _ = b.GitSync()
	got := waitPushes(t, srv.AcceptedIDs, 3)
	if len(slices.Compact(slices.Sorted(slices.Values(got)))) != 3 {
		t.Fatalf("ids = %v (pushing back a sha already pushed is a new push)", got)
	}
}

func TestPushScanNeedsALinkedFolder(t *testing.T) {
	b := gitBridge(t)
	if _, err := b.GitSync(); err == nil {
		t.Fatal("GitSync without a folder must fail with not_linked")
	}
}

func TestPushScanWhenATerminalEnds(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	tsh := filepath.Join(t.TempDir(), "testsh")
	if err := os.WriteFile(tsh, []byte("#!/bin/sh\nPATH=/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(&capture{data: map[string][]byte{}}, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	_ = b.Resume("ws", 0)
	_, _ = b.GitSync() // baseline
	time.Sleep(100 * time.Millisecond)
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	commitAndPush(t, mine, "t.txt")
	b.TerminalWrite(info.ID, "exit\r")
	waitPushes(t, srv.AcceptedIDs, 1)
}

// The frontend calls GitStatus on every window focus, in any view; GitSync only runs while
// Project is open. A push must be read either way.
func TestPushScanOnGitStatus(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	_ = b.Resume("ws", 0)
	if _, err := b.GitStatus(); err != nil { // baseline
		t.Fatal(err)
	}
	commitAndPush(t, mine, "s.txt")
	if _, err := b.GitStatus(); err != nil {
		t.Fatal(err)
	}
	waitPushes(t, srv.AcceptedIDs, 1)
}

// A brand-new repository has no origin refs at the first read; its first publish must
// still count instead of being taken as the baseline.
func TestPushScanFirstPublishOfAnEmptyRemote(t *testing.T) {
	isolateGit(t)
	root := t.TempDir()
	origin := filepath.Join(root, "origin.git")
	sh(t, root, "init", "--bare", "-b", "main", origin)
	mine := filepath.Join(root, "mine")
	sh(t, root, "clone", origin, mine)
	srv := fakeserver.New(t)
	b, _ := signedInBridge(t, srv, &auth.MemKeychain{})
	if _, err := b.Snapshot("ws"); err != nil {
		t.Fatal(err)
	}
	if _, err := b.OpenWorkspace(mine); err != nil {
		t.Fatal(err)
	}
	_ = b.Resume("ws", 0)
	_, _ = b.GitStatus() // baseline: no origin refs yet
	commitAndPush(t, mine, "first.txt", "-u", "origin", "main")
	_, _ = b.GitStatus()
	waitPushes(t, srv.AcceptedIDs, 1)
}

func TestPushesAreScannedForTheTerminalsWorkspace(t *testing.T) {
	b, srv, mine := linkedCloneWithServer(t)
	tsh := filepath.Join(t.TempDir(), "testsh")
	if err := os.WriteFile(tsh, []byte("#!/bin/sh\nPATH=/usr/bin:/bin; export PATH\nexec /bin/sh -i\n"), 0755); err != nil {
		t.Fatal(err)
	}
	b.Terminals = termsvc.New(&capture{data: map[string][]byte{}}, termsvc.Options{Shell: tsh})
	t.Cleanup(b.Terminals.CloseAll)
	if err := b.Resume("ws", 0); err != nil {
		t.Fatal(err)
	}
	if _, err := b.GitSync(); err != nil {
		t.Fatal(err)
	}
	if _, err := b.Snapshot("other"); err != nil {
		t.Fatal(err)
	}
	info, err := b.TerminalOpen("ws", "", "", 0, "", 80, 24, "")
	if err != nil {
		t.Fatal(err)
	}
	commitAndPush(t, mine, "background.txt")
	b.TerminalWrite(info.ID, "exit\r")
	waitPushes(t, srv.AcceptedIDs, 1)
}
