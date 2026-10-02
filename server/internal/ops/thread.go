package ops

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

type threadCreatePayload struct {
	Kind           domain.ThreadKind       `json:"kind"`
	SubjectID      *string                 `json:"subjectId"`
	Title          *string                 `json:"title"`
	Visibility     domain.ThreadVisibility `json:"visibility"`
	ParticipantIDs []string                `json:"participantIds"`
	AgentID        *string                 `json:"agentId"`
	Model          *string                 `json:"model"`
	Branch         *string                 `json:"branch"`
}

type threadUpdatePayload struct {
	Title      *string                  `json:"title"`
	Visibility *domain.ThreadVisibility `json:"visibility"`
}

// threadParticipantPayload is thread.participant.add. There is no role: everyone joins as
// a watcher, and owners change only through thread.transfer or the leaving hand-over.
type threadParticipantPayload struct {
	ActorID   string           `json:"actorId"`
	ActorKind domain.ActorKind `json:"actorKind"`
}

type threadTransferPayload struct {
	ActorID string `json:"actorId"`
}

type threadParticipantRemovePayload struct {
	ActorID string `json:"actorId"`
}

type threadContextPayload struct {
	Kind  domain.ContextKind `json:"kind"`
	Value string             `json:"value"`
}

type threadConfigPayload struct {
	AgentID *string `json:"agentId"`
	Model   *string `json:"model"`
	Branch  *string `json:"branch"`
}

type threadReadPayload struct {
	LastReadAt time.Time `json:"lastReadAt"`
}

func threadViewer(ctx context.Context, tx store.Tx, userID string) (domain.ThreadViewer, error) {
	org, err := tx.Org(ctx)
	if err != nil {
		return domain.ThreadViewer{}, err
	}
	_, member, err := tx.WorkspaceRole(ctx, userID)
	if err != nil {
		return domain.ThreadViewer{}, err
	}
	orgRole, orgMember, err := tx.OrgRole(ctx, userID)
	if err != nil {
		return domain.ThreadViewer{}, err
	}
	return domain.ThreadViewer{
		UserID:           userID,
		WorkspaceMember:  member,
		OrgRole:          orgRole,
		OrgHasMembership: orgMember,
		LicenseKind:      org.LicenseKind,
	}, nil
}

func requireThread(ctx context.Context, tx store.Tx, threadID, userID string) (*domain.Thread, error) {
	th, err := tx.GetThread(ctx, threadID)
	if err != nil {
		if notFound(err) {
			return nil, fmt.Errorf("%w: unknown thread", ErrInvalid)
		}
		return nil, err
	}
	v, err := threadViewer(ctx, tx, userID)
	if err != nil {
		return nil, err
	}
	_, pErr := tx.GetThreadParticipant(ctx, threadID, userID)
	isPart := pErr == nil
	if pErr != nil && !notFound(pErr) {
		return nil, pErr
	}
	if !domain.CanSeeThread(th, v, isPart) {
		return nil, ErrForbidden
	}
	return th, nil
}

// isDirect reports whether th is a one-to-one chat: a chat thread without a title.
func isDirect(th *domain.Thread) bool {
	return th.Kind == domain.ThreadChat && (th.Title == nil || strings.TrimSpace(*th.Title) == "")
}

// requireGroup is requireThread for participant ops: General (kind project) has no member
// list and a one-to-one chat never becomes a group.
func requireGroup(ctx context.Context, tx store.Tx, threadID, userID string) (*domain.Thread, error) {
	th, err := requireThread(ctx, tx, threadID, userID)
	if err != nil {
		return nil, err
	}
	if th.Kind == domain.ThreadProject || isDirect(th) {
		return nil, fmt.Errorf("%w: this conversation has no member list", ErrInvalid)
	}
	return th, nil
}

// requireWorkspaceUser refuses anyone who is not a member of the op's workspace.
func requireWorkspaceUser(ctx context.Context, tx store.Tx, userID string) error {
	_, member, err := tx.WorkspaceRole(ctx, userID)
	if err != nil {
		return err
	}
	if !member {
		return fmt.Errorf("%w: %s is not a member of this workspace", ErrInvalid, userID)
	}
	return nil
}

func applyThreadCreate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p threadCreatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if !p.Kind.Valid() || !p.Visibility.Valid() {
		return fmt.Errorf("%w: kind and visibility are required", ErrInvalid)
	}
	ws, err := tx.Workspace(ctx)
	if err != nil {
		return err
	}
	th := &domain.Thread{
		ID:          op.EntityID,
		WorkspaceID: ws.ID,
		Kind:        p.Kind,
		SubjectID:   p.SubjectID,
		Title:       p.Title,
		Visibility:  p.Visibility,
		CreatedBy:   op.ActorID,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	if err := tx.PutThread(ctx, th); err != nil {
		return err
	}
	if err := tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{
		ThreadID: op.EntityID, ActorID: op.ActorID, ActorKind: op.ActorKind,
		Role: domain.ThreadRoleOwner, CreatedAt: now,
	}); err != nil {
		return err
	}
	for _, id := range p.ParticipantIDs {
		if id == op.ActorID {
			continue
		}
		if err := requireWorkspaceUser(ctx, tx, id); err != nil {
			return err
		}
		if err := tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{
			ThreadID: op.EntityID, ActorID: id, ActorKind: domain.ActorUser,
			Role: domain.ThreadRoleWatcher, CreatedAt: now,
		}); err != nil {
			return err
		}
	}
	if p.AgentID != nil || p.Model != nil || p.Branch != nil {
		if err := tx.PutChatConfig(ctx, &domain.ChatConfig{
			ThreadID: op.EntityID, AgentID: p.AgentID, Model: p.Model, Branch: p.Branch, UpdatedAt: now,
		}); err != nil {
			return err
		}
	}
	return nil
}

func applyThreadUpdate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	th, err := requireThread(ctx, tx, op.EntityID, op.ActorID)
	if err != nil {
		return err
	}
	var p threadUpdatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.Title != nil {
		if isDirect(th) {
			return fmt.Errorf("%w: a one-to-one chat has no title", ErrInvalid)
		}
		if th.Kind == domain.ThreadChat && strings.TrimSpace(*p.Title) == "" {
			return fmt.Errorf("%w: a group needs a name", ErrInvalid)
		}
		title := strings.TrimSpace(*p.Title)
		th.Title = &title
	}
	if p.Visibility != nil {
		if !p.Visibility.Valid() {
			return fmt.Errorf("%w: invalid visibility", ErrInvalid)
		}
		th.Visibility = *p.Visibility
	}
	th.UpdatedAt = now
	return tx.PutThread(ctx, th)
}

func applyThreadParticipantAdd(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if _, err := requireGroup(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadParticipantPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ActorID == "" {
		return fmt.Errorf("%w: actorId is required", ErrInvalid)
	}
	if p.ActorKind != "" && p.ActorKind != domain.ActorUser {
		return fmt.Errorf("%w: only people join a conversation", ErrInvalid)
	}
	if err := requireWorkspaceUser(ctx, tx, p.ActorID); err != nil {
		return err
	}
	// Adding someone already in the group changes nothing: an owner is never demoted.
	if _, err := tx.GetThreadParticipant(ctx, op.EntityID, p.ActorID); err == nil {
		return nil
	} else if !notFound(err) {
		return err
	}
	return tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{
		ThreadID: op.EntityID, ActorID: p.ActorID, ActorKind: domain.ActorUser, Role: domain.ThreadRoleWatcher, CreatedAt: now,
	})
}

func applyThreadParticipantRemove(ctx context.Context, tx store.Tx, op *domain.Op) error {
	th, err := requireGroup(ctx, tx, op.EntityID, op.ActorID)
	if err != nil {
		return err
	}
	var p threadParticipantRemovePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ActorID != op.ActorID {
		self, err := tx.GetThreadParticipant(ctx, op.EntityID, op.ActorID)
		if err != nil && !notFound(err) {
			return err
		}
		if self == nil || self.Role != domain.ThreadRoleOwner {
			return fmt.Errorf("%w: only the group owner removes other people", ErrForbidden)
		}
	}
	if !isGroup(th) {
		// Outside groups there is no owner to hand over and nothing to delete.
		if err := tx.DeleteThreadParticipant(ctx, op.EntityID, p.ActorID); err != nil {
			return err
		}
		op.Payload, err = removePayload(p.ActorID, "", false)
		return err
	}
	newOwner, deleted, err := leaveGroup(ctx, tx, op.EntityID, p.ActorID)
	if err != nil {
		return err
	}
	op.Payload, err = removePayload(p.ActorID, newOwner, deleted)
	return err
}

// isGroup reports whether th is a group: a chat with a title. Task, file and member
// threads have participants too, but no owner to transfer and nothing to delete.
func isGroup(th *domain.Thread) bool {
	return th.Kind == domain.ThreadChat && !isDirect(th)
}

// requireGroupOwner is a group plus the owner role in that group.
func requireGroupOwner(ctx context.Context, tx store.Tx, threadID, userID string) (*domain.Thread, error) {
	th, err := requireGroup(ctx, tx, threadID, userID)
	if err != nil {
		return nil, err
	}
	if !isGroup(th) {
		return nil, fmt.Errorf("%w: only groups can be transferred or deleted", ErrInvalid)
	}
	self, err := tx.GetThreadParticipant(ctx, threadID, userID)
	if err != nil && !notFound(err) {
		return nil, err
	}
	if self == nil || self.Role != domain.ThreadRoleOwner {
		return nil, fmt.Errorf("%w: only the group owner can do this", ErrForbidden)
	}
	return th, nil
}

func applyThreadTransfer(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := requireGroupOwner(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadTransferPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.ActorID == "" || p.ActorID == op.ActorID {
		return fmt.Errorf("%w: transfer to another participant", ErrInvalid)
	}
	target, err := tx.GetThreadParticipant(ctx, op.EntityID, p.ActorID)
	if notFound(err) {
		return fmt.Errorf("%w: %s is not in this group", ErrInvalid, p.ActorID)
	} else if err != nil {
		return err
	}
	self, err := tx.GetThreadParticipant(ctx, op.EntityID, op.ActorID)
	if err != nil {
		return err
	}
	target.Role, self.Role = domain.ThreadRoleOwner, domain.ThreadRoleWatcher
	if err := tx.PutThreadParticipant(ctx, target); err != nil {
		return err
	}
	return tx.PutThreadParticipant(ctx, self)
}

func applyThreadDelete(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := requireGroupOwner(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	parts, err := tx.ListThreadParticipants(ctx, op.EntityID)
	if err != nil {
		return err
	}
	ids := make([]string, 0, len(parts))
	for _, p := range parts {
		ids = append(ids, p.ActorID)
	}
	sort.Strings(ids)
	// The thread is gone after this op, so its audience travels in the payload.
	if op.Payload, err = json.Marshal(map[string]any{"participantIds": ids}); err != nil {
		return err
	}
	return tx.DeleteThread(ctx, op.EntityID)
}

// leaveGroup takes actorID out of a group. When they were its only owner the oldest
// remaining participant becomes owner; when nobody is left the group is deleted.
func leaveGroup(ctx context.Context, tx store.Tx, threadID, actorID string) (newOwnerID string, deleted bool, err error) {
	if err := tx.DeleteThreadParticipant(ctx, threadID, actorID); err != nil {
		return "", false, err
	}
	rest, err := tx.ListThreadParticipants(ctx, threadID)
	if err != nil {
		return "", false, err
	}
	if len(rest) == 0 {
		return "", true, tx.DeleteThread(ctx, threadID)
	}
	for _, p := range rest {
		if p.Role == domain.ThreadRoleOwner {
			return "", false, nil
		}
	}
	heir := rest[0]
	heir.Role = domain.ThreadRoleOwner
	return heir.ActorID, false, tx.PutThreadParticipant(ctx, &heir)
}

// removePayload is what thread.participant.remove carries once applied: the server adds
// the hand-over or the deletion it decided, so clients apply the same.
func removePayload(actorID, newOwnerID string, deleted bool) (json.RawMessage, error) {
	out := map[string]any{"actorId": actorID}
	if newOwnerID != "" {
		out["newOwnerId"] = newOwnerID
	}
	if deleted {
		out["deleted"] = true
	}
	return json.Marshal(out)
}

func applyThreadContextAdd(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if _, err := requireThread(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadContextPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if !p.Kind.Valid() || p.Value == "" {
		return fmt.Errorf("%w: kind and value are required", ErrInvalid)
	}
	return tx.PutThreadContext(ctx, &domain.ThreadContext{
		ThreadID: op.EntityID, Kind: p.Kind, Value: p.Value, CreatedAt: now,
	})
}

func applyThreadContextRemove(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := requireThread(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadContextPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	return tx.DeleteThreadContext(ctx, op.EntityID, p.Kind, p.Value)
}

func applyThreadConfigUpdate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if _, err := requireThread(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadConfigPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	cfg, err := tx.GetChatConfig(ctx, op.EntityID)
	if err != nil {
		if !notFound(err) {
			return err
		}
		cfg = &domain.ChatConfig{ThreadID: op.EntityID}
	}
	if p.AgentID != nil {
		cfg.AgentID = p.AgentID
	}
	if p.Model != nil {
		cfg.Model = p.Model
	}
	if p.Branch != nil {
		cfg.Branch = p.Branch
	}
	cfg.UpdatedAt = now
	return tx.PutChatConfig(ctx, cfg)
}

func applyThreadRead(ctx context.Context, tx store.Tx, op *domain.Op) error {
	if _, err := requireThread(ctx, tx, op.EntityID, op.ActorID); err != nil {
		return err
	}
	var p threadReadPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.LastReadAt.IsZero() {
		return fmt.Errorf("%w: lastReadAt is required", ErrInvalid)
	}
	return tx.PutThreadRead(ctx, &domain.ThreadRead{
		ThreadID: op.EntityID, UserID: op.ActorID, LastReadAt: p.LastReadAt,
	})
}
