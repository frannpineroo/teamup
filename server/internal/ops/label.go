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

const maxLabelName = 40

type labelCreatePayload struct {
	Name  string             `json:"name"`
	Color *domain.LabelColor `json:"color"`
}

type labelUpdatePayload struct {
	Name  *string            `json:"name"`
	Color *domain.LabelColor `json:"color"`
}

type taskLabelPayload struct {
	LabelID string `json:"labelId"`
}

// labelName trims raw and checks its length.
func labelName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || utf8.RuneCountInString(name) > maxLabelName {
		return "", fmt.Errorf("%w: label name must be 1-%d characters", ErrInvalid, maxLabelName)
	}
	return name, nil
}

// requireFreeName rejects a name another label of this project uses, ignoring case.
func requireFreeName(ctx context.Context, tx store.Tx, name, selfID string) error {
	other, err := tx.LabelByName(ctx, name)
	if err != nil {
		if notFound(err) {
			return nil
		}
		return err
	}
	if other.ID != selfID {
		return fmt.Errorf("%w: label %q already exists", ErrInvalid, other.Name)
	}
	return nil
}

// requireProjectAdmin allows owners and admins of the workspace.
func requireProjectAdmin(ctx context.Context, tx store.Tx, userID string) error {
	role, member, err := tx.WorkspaceRole(ctx, userID)
	if err != nil {
		return err
	}
	if !member || !role.CanAdmin() {
		return fmt.Errorf("%w: only a project admin can change labels", ErrForbidden)
	}
	return nil
}

func existingLabel(ctx context.Context, tx store.Tx, id string) (*domain.Label, error) {
	l, err := tx.GetLabel(ctx, id)
	if err != nil {
		if notFound(err) {
			return nil, fmt.Errorf("%w: unknown label", ErrInvalid)
		}
		return nil, err
	}
	return l, nil
}

func applyLabelCreate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p labelCreatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if _, err := tx.GetLabel(ctx, op.EntityID); err == nil {
		return fmt.Errorf("%w: label %q already exists", ErrInvalid, op.EntityID)
	} else if !notFound(err) {
		return err
	}
	name, err := labelName(p.Name)
	if err != nil {
		return err
	}
	if err := requireFreeName(ctx, tx, name, ""); err != nil {
		return err
	}
	var color domain.LabelColor
	if p.Color != nil {
		if !p.Color.Valid() {
			return fmt.Errorf("%w: invalid color", ErrInvalid)
		}
		color = *p.Color
	} else {
		n, err := tx.CountLabels(ctx)
		if err != nil {
			return err
		}
		color = domain.LabelColors[n%len(domain.LabelColors)]
	}
	ws, err := tx.Workspace(ctx)
	if err != nil {
		return err
	}
	return tx.PutLabel(ctx, &domain.Label{
		ID: op.EntityID, WorkspaceID: ws.ID, Name: name, Color: color, CreatedBy: op.ActorID, CreatedAt: now,
	})
}

func applyLabelUpdate(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if err := requireProjectAdmin(ctx, tx, op.ActorID); err != nil {
		return err
	}
	l, err := existingLabel(ctx, tx, op.EntityID)
	if err != nil {
		return err
	}
	var p labelUpdatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.Name != nil {
		name, err := labelName(*p.Name)
		if err != nil {
			return err
		}
		if err := requireFreeName(ctx, tx, name, l.ID); err != nil {
			return err
		}
		l.Name = name
	}
	if p.Color != nil {
		if !p.Color.Valid() {
			return fmt.Errorf("%w: invalid color", ErrInvalid)
		}
		l.Color = *p.Color
	}
	return tx.PutLabel(ctx, l)
}

func applyLabelDelete(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if err := requireProjectAdmin(ctx, tx, op.ActorID); err != nil {
		return err
	}
	if _, err := existingLabel(ctx, tx, op.EntityID); err != nil {
		return err
	}
	return tx.DeleteLabel(ctx, op.EntityID)
}

// addTaskLabel puts an existing label on a task that does not have it yet.
func addTaskLabel(ctx context.Context, tx store.Tx, taskID, labelID string, now time.Time) error {
	if _, err := existingLabel(ctx, tx, labelID); err != nil {
		return err
	}
	if _, err := tx.GetTaskLabel(ctx, taskID, labelID); err == nil {
		return fmt.Errorf("%w: the task already has that label", ErrInvalid)
	} else if !notFound(err) {
		return err
	}
	return tx.PutTaskLabel(ctx, &domain.TaskLabel{TaskID: taskID, LabelID: labelID, CreatedAt: now})
}

func applyTaskLabelAdd(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if _, err := tx.GetTask(ctx, op.EntityID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	var p taskLabelPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	return addTaskLabel(ctx, tx, op.EntityID, p.LabelID, now)
}

func applyTaskLabelRemove(ctx context.Context, tx store.Tx, op *domain.Op) error {
	var p taskLabelPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if _, err := tx.GetTaskLabel(ctx, op.EntityID, p.LabelID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: the task does not have that label", ErrInvalid)
		}
		return err
	}
	return tx.DeleteTaskLabel(ctx, op.EntityID, p.LabelID)
}
