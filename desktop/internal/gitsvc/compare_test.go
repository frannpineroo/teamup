package gitsvc_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func TestCompareListsTheBranchChangesAgainstItsMergeBase(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "feat")
	commitIn(t, b, "dir with space/ñandú.txt", "one\ntwo\n", "add")
	write(t, b, "README.md", "hi\nmore\n")
	if err := os.WriteFile(filepath.Join(b, "logo.bin"), []byte{0, 1, 2, 0, 3}, 0o644); err != nil {
		t.Fatal(err)
	}
	gitIn(t, b, "add", "-A")
	gitIn(t, b, "commit", "-m", "edit")
	gitIn(t, b, "push", "-u", "origin", "feat")
	// main moves on after the branch point: it must not show up in the PR.
	commitIn(t, a, "other.txt", "x\n", "main moves")
	gitIn(t, a, "push")

	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Compare(ctx, "main", "feat")
	if err != nil {
		t.Fatal(err)
	}
	if got.HeadSha != gitIn(t, a, "rev-parse", "origin/feat") || got.MergeBase != gitIn(t, a, "merge-base", "origin/main", "origin/feat") {
		t.Fatalf("shas = %+v", got)
	}
	want := map[string]struct {
		kind     string
		add, del int
		binary   bool
	}{
		"README.md":                {"modified", 1, 0, false},
		"dir with space/ñandú.txt": {"added", 2, 0, false},
		"logo.bin":                 {"added", 0, 0, true},
	}
	if len(got.Files) != len(want) {
		t.Fatalf("files = %+v", got.Files)
	}
	for _, f := range got.Files {
		w, ok := want[f.Path]
		if !ok || f.Kind != w.kind {
			t.Fatalf("file %+v", f)
		}
		if w.binary != (f.Additions == nil) || (!w.binary && (*f.Additions != w.add || *f.Deletions != w.del)) {
			t.Fatalf("counts %+v", f)
		}
	}
	if got.Files[0].Path != "README.md" {
		t.Fatalf("not sorted: %+v", got.Files)
	}
}

func TestCompareDeletionAndErrors(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "rm")
	gitIn(t, b, "rm", "README.md")
	gitIn(t, b, "commit", "-m", "rm")
	gitIn(t, b, "push", "-u", "origin", "rm")
	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Compare(ctx, "main", "rm")
	if err != nil || len(got.Files) != 1 || got.Files[0].Kind != "deleted" || *got.Files[0].Deletions != 1 {
		t.Fatalf("deleted = %+v, %v", got, err)
	}
	if _, err := svc.Compare(ctx, "main", "ghost"); !errors.Is(err, gitsvc.ErrBranchNotPushed) {
		t.Fatalf("ghost branch: %v", err)
	}
	if _, err := svc.Compare(ctx, "ghost", "rm"); !errors.Is(err, gitsvc.ErrUnknownRef) {
		t.Fatalf("ghost base: %v", err)
	}
}

func TestIsMergedAndDefaultBase(t *testing.T) {
	_, a, b := remoteAndClones(t)
	svc := open(t, a)
	if base, err := svc.DefaultBase(ctx); err != nil || base != "main" {
		t.Fatalf("default base = %q, %v", base, err)
	}
	gitIn(t, b, "switch", "-c", "ff")
	commitIn(t, b, "ff.txt", "x\n", "ff")
	gitIn(t, b, "push", "-u", "origin", "ff")
	head := gitIn(t, b, "rev-parse", "HEAD")
	gitIn(t, b, "switch", "-c", "squashme", "main")
	commitIn(t, b, "sq.txt", "x\n", "sq")
	gitIn(t, b, "push", "-u", "origin", "squashme")
	squashHead := gitIn(t, b, "rev-parse", "HEAD")
	must := func(sha string, want bool) {
		t.Helper()
		if err := svc.Fetch(ctx); err != nil {
			t.Fatal(err)
		}
		got, err := svc.IsMerged(ctx, sha, "main")
		if err != nil || got != want {
			t.Fatalf("isMerged(%s) = %v, %v; want %v", sha[:7], got, err, want)
		}
	}
	must(head, false)
	// Fast-forward main to ff.
	gitIn(t, b, "switch", "main")
	gitIn(t, b, "merge", "--ff-only", "ff")
	gitIn(t, b, "push")
	must(head, true)
	// Squash merge: the branch's own sha never reaches main.
	gitIn(t, b, "merge", "--squash", "squashme")
	gitIn(t, b, "commit", "-m", "squashed")
	gitIn(t, b, "push")
	must(squashHead, false)
	// A sha this clone has never seen.
	must("0123456789abcdef0123456789abcdef01234567", false)
	if got, err := svc.IsMerged(ctx, head, "ghost"); err != nil || got {
		t.Fatalf("unknown base = %v, %v", got, err)
	}
}

func TestDefaultBaseFallsBackWithoutOriginHead(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	gitIn(t, a, "remote", "set-head", "origin", "--delete")
	if base, err := open(t, a).DefaultBase(ctx); err != nil || base != "main" {
		t.Fatalf("fallback = %q, %v", base, err)
	}
}
