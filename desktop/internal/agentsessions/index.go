// Package agentsessions reads local agent history. It never writes session files.
package agentsessions

import (
	"bufio"
	"encoding/json"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

type Session struct {
	ID          string    `json:"id"`
	Agent       string    `json:"agent"`
	Dir         string    `json:"dir"`
	DirExists   bool      `json:"dirExists"`
	FirstPrompt string    `json:"firstPrompt"`
	LastReply   string    `json:"lastReply"`
	Messages    int       `json:"messages"`
	Subagents   int       `json:"subagents"`
	Model       string    `json:"model"`
	StartedAt   time.Time `json:"startedAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
	ModifiedAt  time.Time `json:"modifiedAt"`
}
type parsed struct {
	Session
	parent string
	hidden bool
}
type cached struct {
	size     int64
	modified time.Time
	parsed   parsed
}
type Index struct {
	mu     sync.Mutex
	home   string
	cache  map[string]cached
	onRead func(string) // tests count reads, never session contents
}

func NewIndex(home string) *Index {
	if home == "" {
		home, _ = os.UserHomeDir()
	}
	return &Index{home: home, cache: map[string]cached{}}
}
func cut(s string) string {
	r := []rune(s)
	if len(r) > 2000 {
		r = r[:2000]
	}
	return string(r)
}
func lines(path string, visit func(map[string]json.RawMessage)) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	r := bufio.NewReader(f)
	for {
		line, err := r.ReadBytes('\n')
		var row map[string]json.RawMessage
		if json.Unmarshal(line, &row) == nil && row != nil {
			visit(row)
		}
		if err != nil {
			if err == io.EOF {
				return
			}
			return
		}
	}
}
func str(raw json.RawMessage) string { var s string; _ = json.Unmarshal(raw, &s); return s }
func object(raw json.RawMessage) map[string]json.RawMessage {
	var m map[string]json.RawMessage
	_ = json.Unmarshal(raw, &m)
	return m
}
func stamp(s *Session, raw json.RawMessage) {
	at, err := time.Parse(time.RFC3339Nano, str(raw))
	if err != nil {
		return
	}
	if s.StartedAt.IsZero() {
		s.StartedAt = at
	}
	s.UpdatedAt = at
}
func (x *Index) List() ([]Session, error) {
	x.mu.Lock()
	defer x.mu.Unlock()
	if _, err := os.ReadDir(x.home); err != nil {
		return nil, err
	}
	paths, _ := filepath.Glob(filepath.Join(x.home, ".claude", "projects", "*", "*.jsonl"))
	_ = filepath.WalkDir(filepath.Join(x.home, ".codex", "sessions"), func(path string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() && strings.HasPrefix(d.Name(), "rollout-") && strings.HasSuffix(d.Name(), ".jsonl") {
			paths = append(paths, path)
		}
		return nil
	})
	seen := map[string]bool{}
	for _, path := range paths {
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		seen[path] = true
		old, exists := x.cache[path]
		if exists && old.size == info.Size() && old.modified.Equal(info.ModTime()) {
			continue
		}
		if x.onRead != nil {
			x.onRead(path)
		}
		var p parsed
		if strings.HasPrefix(filepath.Base(path), "rollout-") {
			p = parseCodex(path)
		} else {
			p = parseClaude(path)
		}
		p.ModifiedAt = info.ModTime()
		if p.UpdatedAt.IsZero() {
			p.UpdatedAt = info.ModTime()
		}
		if p.StartedAt.IsZero() {
			p.StartedAt = p.UpdatedAt
		}
		p.FirstPrompt, p.LastReply = cut(p.FirstPrompt), cut(p.LastReply)
		x.cache[path] = cached{size: info.Size(), modified: info.ModTime(), parsed: p}
	}
	for path := range x.cache {
		if !seen[path] {
			delete(x.cache, path)
		}
	}
	children := map[string]int{}
	for _, c := range x.cache {
		if c.parsed.parent != "" {
			children[c.parsed.parent]++
		}
	}
	out := []Session{}
	for path, c := range x.cache {
		p := c.parsed
		if p.hidden || p.ID == "" {
			continue
		}
		s := p.Session
		st, err := os.Stat(s.Dir)
		s.DirExists = err == nil && st.IsDir()
		if s.Agent == "claude" {
			files, _ := filepath.Glob(filepath.Join(strings.TrimSuffix(path, ".jsonl"), "subagents", "agent-*.jsonl"))
			s.Subagents = len(files)
		} else {
			s.Subagents = children[s.ID]
		}
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].UpdatedAt.Equal(out[j].UpdatedAt) {
			return out[i].ID < out[j].ID
		}
		return out[i].UpdatedAt.After(out[j].UpdatedAt)
	})
	return out, nil
}
func (x *Index) Path(agent, id string) (string, bool) {
	x.mu.Lock()
	defer x.mu.Unlock()
	for path, c := range x.cache {
		if c.parsed.Agent == agent && c.parsed.ID == id {
			return path, true
		}
	}
	return "", false
}
