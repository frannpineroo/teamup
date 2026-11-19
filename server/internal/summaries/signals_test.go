package summaries

import (
	"fmt"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

func TestSignalsThresholds(t *testing.T) {
	e := newEnv(t, false)
	now := e.now
	sha := strings.Repeat("a", 40)
	e.run("waiting-short", domain.RunPaused, "feat/a", now.Add(-time.Minute))
	e.run("waiting-long", domain.RunPaused, "feat/a", now.Add(-3*time.Minute))
	e.run("blocked", domain.RunFailed, "feat/a", now.Add(-10*time.Second))
	e.run("working", domain.RunRunning, "feat/a", now.Add(-time.Hour))
	e.apply(func(tx store.Tx) error {
		tasks := []struct {
			id      string
			status  domain.TaskStatus
			updated time.Time
		}{
			{"t-fresh", domain.TaskInProgress, now.Add(-2 * 24 * time.Hour)},
			{"t-stalled", domain.TaskReview, now.Add(-4 * 24 * time.Hour)},
			{"t-talked", domain.TaskInProgress, now.Add(-4 * 24 * time.Hour)},
			{"t-backlog", domain.TaskBacklog, now.Add(-10 * 24 * time.Hour)},
		}
		for i, tk := range tasks {
			if err := tx.PutTask(bg, &domain.Task{ID: tk.id, WorkspaceID: ws, Seq: i + 1, Title: tk.id, Status: tk.status,
				CreatedBy: "u1", CreatedAt: tk.updated, UpdatedAt: tk.updated}); err != nil {
				return err
			}
		}
		if err := tx.PutThread(bg, &domain.Thread{ID: "th", WorkspaceID: ws, Kind: domain.ThreadTask, SubjectID: domain.Ptr("t-talked"),
			Visibility: domain.VisibilityTeam, CreatedBy: "u1", CreatedAt: now, UpdatedAt: now}); err != nil {
			return err
		}
		if err := tx.PutMessage(bg, &domain.Message{ID: "m", ThreadID: "th", AuthorID: "u1", AuthorKind: domain.ActorUser,
			Body: "still on it", CreatedAt: now.Add(-24 * time.Hour)}); err != nil {
			return err
		}
		prs := []struct {
			id      string
			state   domain.PrState
			created time.Time
		}{
			{"pr-new", domain.PrOpen, now.Add(-23 * time.Hour)},
			{"pr-old", domain.PrOpen, now.Add(-25 * time.Hour)},
			{"pr-reviewed", domain.PrOpen, now.Add(-25 * time.Hour)},
			{"pr-merged", domain.PrMerged, now.Add(-48 * time.Hour)},
		}
		for i, pr := range prs {
			if err := tx.PutPullRequest(bg, &domain.PullRequest{ID: pr.id, WorkspaceID: ws, Number: i + 1, Title: pr.id, State: pr.state,
				AuthorID: "u1", Branch: "feat/a", Base: "main", HeadSha: sha, CreatedAt: pr.created, UpdatedAt: pr.created}); err != nil {
				return err
			}
		}
		return tx.PutReviewDecision(bg, &domain.ReviewDecision{ID: "rd", WorkspaceID: ws, PrID: domain.Ptr("pr-reviewed"),
			CommitSha: sha, Decision: domain.ReviewAccepted, ActorID: "u1", CreatedAt: now})
	})

	sigs, err := Signals(bg, e.st, ws, now)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, s := range sigs {
		got = append(got, fmt.Sprintf("%s:%s:%s", s.Kind, s.Source.Type, s.Source.ID))
	}
	sort.Strings(got)
	want := []string{
		"agent_blocked:agent_run:blocked",
		"agent_waiting:agent_run:waiting-long",
		"pr_unreviewed:pr:pr-old",
		"task_stalled:task:t-stalled",
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("signals = %v\nwant %v", got, want)
	}
	for _, s := range sigs {
		if s.Source.ID == "waiting-long" && !s.Since.Equal(now.Add(-3*time.Minute)) {
			t.Fatalf("since = %v", s.Since)
		}
	}
}
