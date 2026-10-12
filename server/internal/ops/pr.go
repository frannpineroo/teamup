package ops

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const maxPrTitle = 200

type prCreatePayload struct {
	TaskID  string `json:"taskId"`
	Title   string `json:"title"`
	Branch  string `json:"branch"`
	Base    string `json:"base"`
	HeadSha string `json:"headSha"`
	Draft   bool   `json:"draft"`
}

type prUpdatePayload struct {
	Title *string         `json:"title"`
	State *domain.PrState `json:"state"`
}

type reviewPayload struct {
	PrID      string                    `json:"prId"`
	CommitSha string                    `json:"commitSha"`
	Decision  domain.ReviewDecisionKind `json:"decision"`
	Note      *string                   `json:"note"`
}

func isOpenPr(s domain.PrState) bool { return s == domain.PrOpen || s == domain.PrDraft }

func prTitle(raw string) (string, error) {
	title := strings.TrimSpace(raw)
	if title == "" || utf8.RuneCountInString(title) > maxPrTitle {
		return "", fmt.Errorf("%w: title must be 1-%d characters", ErrInvalid, maxPrTitle)
	}
	return title, nil
}

func existingPr(ctx context.Context, tx store.Tx, id string) (*domain.PullRequest, error) {
	pr, err := tx.GetPullRequest(ctx, id)
	if notFound(err) {
		return nil, fmt.Errorf("%w: unknown pull request", ErrInvalid)
	}
	return pr, err
}

func applyPrCreate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if op.ActorKind != domain.ActorUser {
		return fmt.Errorf("%w: only people open pull requests", ErrForbidden)
	}
	var p prCreatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	title, err := prTitle(p.Title)
	if err != nil {
		return err
	}
	branch, base := strings.TrimSpace(p.Branch), strings.TrimSpace(p.Base)
	if branch == "" || base == "" || branch == base {
		return fmt.Errorf("%w: branch and base are required and must differ", ErrInvalid)
	}
	if !isSHA(p.HeadSha) {
		return fmt.Errorf("%w: headSha must be 40 hex characters", ErrInvalid)
	}
	if _, err := tx.GetTask(ctx, p.TaskID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	prs, err := tx.PullRequestsByTask(ctx, p.TaskID)
	if err != nil {
		return err
	}
	for _, pr := range prs {
		if isOpenPr(pr.State) {
			return fmt.Errorf("%w: the task already has an open pull request", ErrInvalid)
		}
	}
	if _, err := tx.GetPullRequest(ctx, op.EntityID); err == nil {
		return fmt.Errorf("%w: entityId already in use", ErrInvalid)
	} else if !notFound(err) {
		return err
	}
	number, err := tx.NextPullRequestNumber(ctx)
	if err != nil {
		return err
	}
	ws, err := tx.Workspace(ctx)
	if err != nil {
		return err
	}
	state := domain.PrOpen
	if p.Draft {
		state = domain.PrDraft
	}
	return tx.PutPullRequest(ctx, &domain.PullRequest{
		ID: op.EntityID, WorkspaceID: ws.ID, Number: number, Title: title, State: state,
		AuthorID: op.ActorID, TaskID: domain.Ptr(p.TaskID), Branch: branch, Base: base,
		HeadSha: p.HeadSha, CreatedAt: now, UpdatedAt: now,
	})
}

func applyPrUpdate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	pr, err := existingPr(ctx, tx, op.EntityID)
	if err != nil {
		return err
	}
	var p prUpdatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.Title == nil && p.State == nil {
		return fmt.Errorf("%w: nothing to change", ErrInvalid)
	}
	if !isOpenPr(pr.State) {
		return fmt.Errorf("%w: the pull request is %s", ErrInvalid, pr.State)
	}
	authorOrAdmin := func() error {
		if pr.AuthorID == op.ActorID {
			return nil
		}
		role, member, err := tx.WorkspaceRole(ctx, op.ActorID)
		if err != nil {
			return err
		}
		if member && role.CanAdmin() {
			return nil
		}
		return fmt.Errorf("%w: only the author or a project admin can change this pull request", ErrForbidden)
	}
	if p.Title != nil {
		if pr.Title, err = prTitle(*p.Title); err != nil {
			return err
		}
		if err := authorOrAdmin(); err != nil {
			return err
		}
	}
	if p.State != nil {
		switch *p.State {
		case domain.PrOpen, domain.PrDraft, domain.PrClosed:
			if err := authorOrAdmin(); err != nil {
				return err
			}
		case domain.PrMerged:
			// Whoever can write may report a merge: it is what merge detection sends.
		default:
			return fmt.Errorf("%w: invalid state", ErrInvalid)
		}
		pr.State = *p.State
	}
	pr.UpdatedAt = now
	return tx.PutPullRequest(ctx, pr)
}

func applyReviewDecide(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p reviewPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if !p.Decision.Valid() || !isSHA(p.CommitSha) {
		return fmt.Errorf("%w: decision and a 40-character commitSha are required", ErrInvalid)
	}
	pr, err := existingPr(ctx, tx, p.PrID)
	if err != nil {
		return err
	}
	if pr.State != domain.PrOpen {
		return fmt.Errorf("%w: only an open pull request can be reviewed", ErrInvalid)
	}
	if pr.AuthorID == op.ActorID {
		return fmt.Errorf("%w: authors do not review their own pull request", ErrForbidden)
	}
	var note *string
	if p.Note != nil {
		if n := strings.TrimSpace(*p.Note); n != "" {
			note = &n
		}
	}
	if p.Decision == domain.ReviewRejected && note == nil {
		return fmt.Errorf("%w: requesting changes needs a note", ErrInvalid)
	}
	return tx.PutReviewDecision(ctx, &domain.ReviewDecision{
		ID: op.EntityID, WorkspaceID: pr.WorkspaceID, PrID: domain.Ptr(pr.ID), CommitSha: p.CommitSha,
		Decision: p.Decision, ActorID: op.ActorID, Note: note, CreatedAt: now,
	})
}

// checkAnchor validates an anchored comment: complete, on a task thread whose task has a
// pull request.
func checkAnchor(ctx context.Context, tx store.Tx, th *domain.Thread, a domain.MessageAnchor) error {
	if a.FilePath == "" || a.Line < 1 || (a.Side != "old" && a.Side != "new") || !isSHA(a.CommitSha) {
		return fmt.Errorf("%w: anchor needs filePath, line >= 1, side old|new and a commitSha", ErrInvalid)
	}
	if th.Kind != domain.ThreadTask || th.SubjectID == nil {
		return fmt.Errorf("%w: only a task thread takes anchored comments", ErrInvalid)
	}
	prs, err := tx.PullRequestsByTask(ctx, *th.SubjectID)
	if err != nil {
		return err
	}
	if len(prs) == 0 {
		return fmt.Errorf("%w: the task has no pull request", ErrInvalid)
	}
	return nil
}
