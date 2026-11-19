package gitsvc_test

import (
	"fmt"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func TestDiffstatNumstatAndUntracked(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "1\n2\n3\n", "bin.dat": "a\x00b"})
	write(t, dir, "a.txt", "1\ntwo\n3\n4\n")
	write(t, dir, "bin.dat", "c\x00d")
	write(t, dir, "new.txt", "x\ny")
	write(t, dir, "img.bin", "\x00\x01")

	got, err := gitsvc.Diffstat(ctx, dir)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string][2]int{"a.txt": {2, 1}, "bin.dat": {0, 0}, "new.txt": {2, 0}, "img.bin": {0, 0}}
	if len(got) != len(want) {
		t.Fatalf("diffstat = %+v", got)
	}
	for _, e := range got {
		w, ok := want[e.Path]
		if !ok || e.Additions != w[0] || e.Deletions != w[1] {
			t.Fatalf("entry %+v, want %v", e, w)
		}
	}
}

func TestDiffstatKeepsAtMost200(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "1\n"})
	for i := range 205 {
		write(t, dir, fmt.Sprintf("f%03d.txt", i), "x\n")
	}
	got, err := gitsvc.Diffstat(ctx, dir)
	if err != nil || len(got) != 200 {
		t.Fatalf("len = %d, %v", len(got), err)
	}
}

func TestDiffstatCleanTreeIsEmpty(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "1\n"})
	got, err := gitsvc.Diffstat(ctx, dir)
	if err != nil || len(got) != 0 {
		t.Fatalf("diffstat = %+v, %v", got, err)
	}
}

func TestPatchIsTruncated(t *testing.T) {
	dir := newRepo(t, map[string]string{"a.txt": "1\n"})
	write(t, dir, "a.txt", "1\n"+strings.Repeat("changed line\n", 200))
	full, err := gitsvc.Patch(ctx, dir, 1<<20)
	if err != nil || !strings.Contains(full, "+changed line") || !strings.HasPrefix(full, "diff --git") {
		t.Fatalf("patch = %q, %v", full, err)
	}
	cut, err := gitsvc.Patch(ctx, dir, 100)
	if err != nil || len(cut) > 100 || !strings.HasPrefix(full, cut) {
		t.Fatalf("cut = %d bytes, %v", len(cut), err)
	}
}
