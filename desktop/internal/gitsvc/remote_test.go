package gitsvc

import (
	"os/exec"
	"testing"
)

func TestNormalizeRepoURL(t *testing.T) {
	for in, want := range map[string]string{
		"git@github.com:a/b.git":           "github.com/a/b",
		"ssh://git@github.com/a/b.git":     "github.com/a/b",
		"https://github.com/a/b":           "github.com/a/b",
		"https://user@github.com/A/B.git/": "github.com/a/b",
		"http://github.com/a/b":            "github.com/a/b",
		"https://github.com:443/a/b.git":   "github.com/a/b",
		"  https://github.com/a/b.git  ":   "github.com/a/b",
		"":                                 "",
		"not a url":                        "",
		"/local/path/repo":                 "",
	} {
		if got := NormalizeRepoURL(in); got != want {
			t.Errorf("NormalizeRepoURL(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestOriginURL(t *testing.T) {
	dir := t.TempDir()
	if out, err := exec.Command("git", "init", "-q", dir).CombinedOutput(); err != nil {
		t.Fatalf("git init: %v %s", err, out)
	}
	got, err := OriginURL(dir)
	if err != nil || got != "" {
		t.Fatalf("no origin: %q, %v", got, err)
	}
	if out, err := exec.Command("git", "-C", dir, "remote", "add", "origin", "git@github.com:a/b.git").CombinedOutput(); err != nil {
		t.Fatalf("remote add: %v %s", err, out)
	}
	got, err = OriginURL(dir)
	if err != nil || got != "git@github.com:a/b.git" {
		t.Fatalf("origin: %q, %v", got, err)
	}
}
