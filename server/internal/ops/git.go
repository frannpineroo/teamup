package ops

import (
	"context"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// gitPushPayload is what the desktop reports after reading a push from the clone's
// reflog. Besides the op and its event, it moves the head of the branch's open pull request.
type gitPushPayload struct {
	Branch    string `json:"branch"`
	HeadSha   string `json:"headSha"`
	Commits   int    `json:"commits"`
	Forced    bool   `json:"forced"`
	NewBranch bool   `json:"newBranch"`
}

func applyGitPush(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if op.ActorKind != domain.ActorUser {
		return fmt.Errorf("%w: only people push", ErrInvalid)
	}
	var p gitPushPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.Branch == "" || p.Branch != op.EntityID {
		return fmt.Errorf("%w: branch must match entityId", ErrInvalid)
	}
	if !isSHA(p.HeadSha) {
		return fmt.Errorf("%w: headSha must be 40 hex characters", ErrInvalid)
	}
	if p.Commits < 0 {
		return fmt.Errorf("%w: commits cannot be negative", ErrInvalid)
	}
	prs, err := tx.OpenPullRequestsByBranch(ctx, p.Branch)
	if err != nil {
		return err
	}
	for i := range prs {
		prs[i].HeadSha = p.HeadSha
		prs[i].UpdatedAt = now
		if err := tx.PutPullRequest(ctx, &prs[i]); err != nil {
			return err
		}
	}
	return nil
}

func isSHA(s string) bool {
	if len(s) != 40 {
		return false
	}
	for _, c := range s {
		if (c < '0' || c > '9') && (c < 'a' || c > 'f') {
			return false
		}
	}
	return true
}

func pushText(p gitPushPayload) string {
	switch {
	case p.NewBranch:
		return "published branch " + p.Branch
	case p.Forced:
		return "force-pushed to " + p.Branch
	case p.Commits == 1:
		return "pushed 1 commit to " + p.Branch
	default:
		return fmt.Sprintf("pushed %d commits to %s", p.Commits, p.Branch)
	}
}
