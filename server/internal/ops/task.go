package ops

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

type taskCreatePayload struct {
	Title       string               `json:"title"`
	Description string               `json:"description"`
	Status      *domain.TaskStatus   `json:"status"`
	Branch      *string              `json:"branch"`
	AssigneeIDs []string             `json:"assigneeIds"`
	Priority    *domain.TaskPriority `json:"priority"`
	DueDate     *string              `json:"dueDate"`
	LabelIDs    []string             `json:"labelIds"`
}

type taskUpdatePayload struct {
	Title       *string              `json:"title"`
	Description *string              `json:"description"`
	Status      *domain.TaskStatus   `json:"status"`
	Progress    *int                 `json:"progress"`
	Branch      *string              `json:"branch"`
	Priority    *domain.TaskPriority `json:"priority"`
	DueDate     *string              `json:"dueDate"`
}

type assignPayload struct {
	ActorID   string           `json:"actorId"`
	ActorKind domain.ActorKind `json:"actorKind"`
}

type unassignPayload struct {
	ActorID string `json:"actorId"`
}

type filePathPayload struct {
	FilePath string `json:"filePath"`
}

type checklistAddPayload struct {
	TaskID   string `json:"taskId"`
	Text     string `json:"text"`
	Position *int   `json:"position"`
}

type checklistUpdatePayload struct {
	Text     *string `json:"text"`
	Done     *bool   `json:"done"`
	Position *int    `json:"position"`
}

type reviewPayload struct {
	FilePath  string                    `json:"filePath"`
	CommitSha string                    `json:"commitSha"`
	Decision  domain.ReviewDecisionKind `json:"decision"`
	Note      *string                   `json:"note"`
}

func applyTaskCreate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p taskCreatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if strings.TrimSpace(p.Title) == "" {
		return fmt.Errorf("%w: title is required", ErrInvalid)
	}
	status := domain.TaskBacklog
	if p.Status != nil {
		if !p.Status.Valid() {
			return fmt.Errorf("%w: invalid status", ErrInvalid)
		}
		status = *p.Status
	}
	priority, err := priorityOr(p.Priority, domain.PriorityNone)
	if err != nil {
		return err
	}
	var due *string
	if p.DueDate != nil {
		if due, err = dueDate(*p.DueDate); err != nil {
			return err
		}
	}
	ws, err := tx.Workspace(ctx)
	if err != nil {
		return err
	}
	seq, err := tx.NextTaskSeq(ctx)
	if err != nil {
		return err
	}
	task := &domain.Task{
		ID:          op.EntityID,
		WorkspaceID: ws.ID,
		Seq:         seq,
		Title:       p.Title,
		Description: p.Description,
		Status:      status,
		Branch:      p.Branch,
		Priority:    priority,
		DueDate:     due,
		CreatedBy:   op.ActorID,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	if err := tx.PutTask(ctx, task); err != nil {
		return err
	}
	for _, aid := range p.AssigneeIDs {
		kind := domain.ActorUser
		ok, err := tx.ActorExists(ctx, aid, kind)
		if err != nil {
			return err
		}
		if !ok {
			ok, err = tx.ActorExists(ctx, aid, domain.ActorAgent)
			if err != nil {
				return err
			}
			if !ok {
				return fmt.Errorf("%w: unknown assignee %q", ErrInvalid, aid)
			}
			kind = domain.ActorAgent
		}
		if err := tx.PutTaskAssignee(ctx, &domain.TaskAssignee{
			TaskID: op.EntityID, ActorID: aid, ActorKind: kind, CreatedAt: now,
		}); err != nil {
			return err
		}
	}
	for _, lid := range p.LabelIDs {
		if err := addTaskLabel(ctx, tx, op.EntityID, lid, now); err != nil {
			return err
		}
	}
	return nil
}

func applyTaskUpdate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	task, err := tx.GetTask(ctx, op.EntityID)
	if err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	var p taskUpdatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.Title != nil {
		task.Title = *p.Title
	}
	if p.Description != nil {
		task.Description = *p.Description
	}
	if p.Status != nil {
		if !p.Status.Valid() {
			return fmt.Errorf("%w: invalid status", ErrInvalid)
		}
		task.Status = *p.Status
	}
	if p.Progress != nil {
		task.Progress = *p.Progress
	}
	if p.Branch != nil {
		task.Branch = p.Branch
	}
	if p.Priority != nil {
		if task.Priority, err = priorityOr(p.Priority, task.Priority); err != nil {
			return err
		}
	}
	if p.DueDate != nil {
		if task.DueDate, err = dueDate(*p.DueDate); err != nil {
			return err
		}
	}
	task.UpdatedAt = now
	return tx.PutTask(ctx, task)
}

func applyTaskAssign(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if _, err := tx.GetTask(ctx, op.EntityID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	var p assignPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ActorID == "" {
		return fmt.Errorf("%w: actorId is required", ErrInvalid)
	}
	kind := p.ActorKind
	if kind == "" {
		kind = domain.ActorUser
	}
	if !kind.Valid() {
		return fmt.Errorf("%w: invalid actorKind", ErrInvalid)
	}
	ok, err := tx.ActorExists(ctx, p.ActorID, kind)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("%w: unknown actor", ErrInvalid)
	}
	return tx.PutTaskAssignee(ctx, &domain.TaskAssignee{
		TaskID: op.EntityID, ActorID: p.ActorID, ActorKind: kind, CreatedAt: now,
	})
}

func applyTaskUnassign(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := tx.GetTask(ctx, op.EntityID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	var p unassignPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ActorID == "" {
		return fmt.Errorf("%w: actorId is required", ErrInvalid)
	}
	return tx.DeleteTaskAssignee(ctx, op.EntityID, p.ActorID)
}

func applyTaskFileAdd(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if _, err := tx.GetTask(ctx, op.EntityID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	var p filePathPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.FilePath == "" {
		return fmt.Errorf("%w: filePath is required", ErrInvalid)
	}
	return tx.PutTaskFile(ctx, &domain.TaskFile{TaskID: op.EntityID, FilePath: p.FilePath, CreatedAt: now})
}

func applyTaskFileRemove(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := tx.GetTask(ctx, op.EntityID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	var p filePathPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	return tx.DeleteTaskFile(ctx, op.EntityID, p.FilePath)
}

func applyChecklistAdd(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p checklistAddPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.TaskID == "" || strings.TrimSpace(p.Text) == "" {
		return fmt.Errorf("%w: taskId and text are required", ErrInvalid)
	}
	if _, err := tx.GetTask(ctx, p.TaskID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	pos := 0
	if p.Position != nil {
		pos = *p.Position
	} else {
		n, err := tx.CountChecklistItems(ctx, p.TaskID)
		if err != nil {
			return err
		}
		pos = n
	}
	return tx.PutChecklistItem(ctx, &domain.ChecklistItem{
		ID: op.EntityID, TaskID: p.TaskID, Text: p.Text, Position: pos, CreatedAt: now, UpdatedAt: now,
	})
}

func applyChecklistUpdate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	item, err := tx.GetChecklistItem(ctx, op.EntityID)
	if err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown checklist item", ErrInvalid)
		}
		return err
	}
	var p checklistUpdatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.Text != nil {
		item.Text = *p.Text
	}
	if p.Done != nil {
		item.Done = *p.Done
	}
	if p.Position != nil {
		item.Position = *p.Position
	}
	item.UpdatedAt = now
	return tx.PutChecklistItem(ctx, item)
}

func applyChecklistRemove(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := tx.GetChecklistItem(ctx, op.EntityID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown checklist item", ErrInvalid)
		}
		return err
	}
	return tx.DeleteChecklistItem(ctx, op.EntityID)
}

func applyReviewDecide(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p reviewPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.FilePath == "" || p.CommitSha == "" || !p.Decision.Valid() {
		return fmt.Errorf("%w: filePath, commitSha and decision are required", ErrInvalid)
	}
	ws, err := tx.Workspace(ctx)
	if err != nil {
		return err
	}
	return tx.PutReviewDecision(ctx, &domain.ReviewDecision{
		ID:          op.EntityID,
		WorkspaceID: ws.ID,
		FilePath:    domain.Ptr(p.FilePath),
		CommitSha:   p.CommitSha,
		Decision:    p.Decision,
		ActorID:     op.ActorID,
		Note:        p.Note,
		CreatedAt:   now,
	})
}

// priorityOr validates p, falling back to def when the payload leaves it out.
func priorityOr(p *domain.TaskPriority, def domain.TaskPriority) (domain.TaskPriority, error) {
	if p == nil {
		return def, nil
	}
	if !p.Valid() {
		return "", fmt.Errorf("%w: invalid priority", ErrInvalid)
	}
	return *p, nil
}

// dueDate validates a YYYY-MM-DD date; "" clears it.
func dueDate(raw string) (*string, error) {
	if raw == "" {
		return nil, nil
	}
	// Postgres has no year 0, so it is refused here rather than failing the store.
	if d, err := time.Parse("2006-01-02", raw); err != nil || d.Year() < 1 {
		return nil, fmt.Errorf("%w: dueDate must be YYYY-MM-DD", ErrInvalid)
	}
	return domain.Ptr(raw), nil
}
