package gitsvc_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func TestSchemaDiskAgainstHead(t *testing.T) {
	isolateGit(t)
	dir := newRepo(t, map[string]string{
		"db/migrations/001_users.sql":      "CREATE TABLE users (id int PRIMARY KEY);",
		"db/migrations/001_users.down.sql": "DROP TABLE users;",
		"prisma/schema.prisma":             "model Note {\n  id Int @id\n}\n",
		".gitignore":                       "tmp/\n",
	})
	write(t, dir, "db/migrations/002_posts.sql", "CREATE TABLE posts (id int, user_id int REFERENCES users(id));")
	write(t, dir, "tmp/scratch.sql", "CREATE TABLE scratch (id int);")
	svc := open(t, dir)

	got, err := svc.Schema(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	var cur, head []string
	for _, tb := range got.Current.Tables {
		cur = append(cur, tb.Name)
	}
	for _, tb := range got.Head.Tables {
		head = append(head, tb.Name)
	}
	if strings.Join(cur, ",") != "Note,posts,users" || strings.Join(head, ",") != "Note,users" {
		t.Fatalf("current = %v, head = %v", cur, head)
	}
	if strings.Join(got.Files, ",") != "db/migrations/001_users.sql,db/migrations/002_posts.sql,prisma/schema.prisma" {
		t.Fatalf("files = %v", got.Files)
	}
	if got.Stamp == "" || got.Unchanged {
		t.Fatalf("stamp = %q unchanged = %v", got.Stamp, got.Unchanged)
	}

	again, err := svc.Schema(ctx, got.Stamp)
	if err != nil || !again.Unchanged || again.Current != nil || again.Stamp != got.Stamp {
		t.Fatalf("again = %+v, %v", again, err)
	}

	write(t, dir, "db/migrations/002_posts.sql", "CREATE TABLE posts (id int, user_id int REFERENCES users(id), title text);")
	changed, err := svc.Schema(ctx, got.Stamp)
	if err != nil || changed.Unchanged || changed.Stamp == got.Stamp {
		t.Fatalf("after edit = %+v, %v", changed, err)
	}
}

func TestSchemaWithoutCommits(t *testing.T) {
	isolateGit(t)
	dir := t.TempDir()
	cmd := exec.Command("git", "init", "-b", "main", dir)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("init: %v\n%s", err, out)
	}
	if err := os.WriteFile(filepath.Join(dir, "schema.sql"), []byte("CREATE TABLE a (id int);"), 0o644); err != nil {
		t.Fatal(err)
	}
	got, err := open(t, dir).Schema(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	if got.Head != nil || len(got.Current.Tables) != 1 {
		t.Fatalf("got = %+v", got)
	}
}
