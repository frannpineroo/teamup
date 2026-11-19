// Package memstore is a fully functional in-memory implementation of store.Store.
//
// It is used whenever TEAMUP_DB_URL is unset, which makes `go run ./cmd/server` work with
// zero infrastructure, and it is what every test in this repository runs against. All
// state is guarded by one RWMutex: the workload is a single developer machine or a test,
// so a single lock is both correct and fast enough, and it makes Apply trivially atomic.
package memstore

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// workspaceData holds everything scoped to a single workspace, so Apply and Snapshot
// only ever touch one bucket.
type workspaceData struct {
	tasks          map[string]*domain.Task
	taskAssignees  map[string]map[string]*domain.TaskAssignee // taskID -> actorID
	labels         map[string]*domain.Label
	taskLabels     map[string]map[string]*domain.TaskLabel // taskID -> labelID
	checklistItems map[string]*domain.ChecklistItem
	taskFiles      map[string]map[string]*domain.TaskFile // taskID -> filePath
	taskChanges    map[string]*domain.TaskChange
	taskTests      map[string]*domain.TaskTest
	pullRequests   map[string]*domain.PullRequest

	threads      map[string]*domain.Thread
	participants map[string]map[string]*domain.ThreadParticipant // threadID -> actorID
	contexts     map[string]map[string]*domain.ThreadContext     // threadID -> "kind|value"
	chatConfigs  map[string]*domain.ChatConfig
	threadReads  map[string]map[string]*domain.ThreadRead // threadID -> userID
	messages     map[string]*domain.Message

	events          []*domain.Event
	reviewDecisions map[string]*domain.ReviewDecision
	agentRuns       map[string]*domain.AgentRun
	summaries       map[string]*domain.Summary       // "scope|subject"
	attention       map[string]*domain.AttentionItem // id

	oplog    []domain.Op
	opsByID  map[string]int // op id -> index into oplog
	seq      int64
	taskSeq  int
	prNumber int
}

func newWorkspaceData() *workspaceData {
	return &workspaceData{
		tasks:           map[string]*domain.Task{},
		taskAssignees:   map[string]map[string]*domain.TaskAssignee{},
		labels:          map[string]*domain.Label{},
		taskLabels:      map[string]map[string]*domain.TaskLabel{},
		checklistItems:  map[string]*domain.ChecklistItem{},
		taskFiles:       map[string]map[string]*domain.TaskFile{},
		taskChanges:     map[string]*domain.TaskChange{},
		taskTests:       map[string]*domain.TaskTest{},
		pullRequests:    map[string]*domain.PullRequest{},
		threads:         map[string]*domain.Thread{},
		participants:    map[string]map[string]*domain.ThreadParticipant{},
		contexts:        map[string]map[string]*domain.ThreadContext{},
		chatConfigs:     map[string]*domain.ChatConfig{},
		threadReads:     map[string]map[string]*domain.ThreadRead{},
		messages:        map[string]*domain.Message{},
		reviewDecisions: map[string]*domain.ReviewDecision{},
		agentRuns:       map[string]*domain.AgentRun{},
		summaries:       map[string]*domain.Summary{},
		attention:       map[string]*domain.AttentionItem{},
		opsByID:         map[string]int{},
	}
}

// Store is the in-memory implementation. The zero value is not usable; call New.
type Store struct {
	mu sync.RWMutex

	users          map[string]*domain.User
	identities     map[string]*domain.Identity // "provider|providerUserID"
	loginSessions  map[string]*domain.LoginSession
	deviceSessions map[string]*domain.DeviceSession
	emailCodes     map[string]*domain.EmailLoginCode

	orgs        map[string]*domain.Organization
	orgMembers  map[string]map[string]*domain.OrgMembership // orgID -> userID
	invitations map[string]*domain.Invitation

	agents       map[string]*domain.Agent
	integrations map[string]*domain.Integration

	workspaces map[string]*domain.Workspace
	wsMembers  map[string]map[string]*domain.WorkspaceMembership // workspaceID -> userID

	data map[string]*workspaceData // workspaceID -> scoped data
}

var _ store.Store = (*Store)(nil)

func New() *Store {
	return &Store{
		users:          map[string]*domain.User{},
		identities:     map[string]*domain.Identity{},
		loginSessions:  map[string]*domain.LoginSession{},
		deviceSessions: map[string]*domain.DeviceSession{},
		emailCodes:     map[string]*domain.EmailLoginCode{},
		orgs:           map[string]*domain.Organization{},
		orgMembers:     map[string]map[string]*domain.OrgMembership{},
		invitations:    map[string]*domain.Invitation{},
		agents:         map[string]*domain.Agent{},
		integrations:   map[string]*domain.Integration{},
		workspaces:     map[string]*domain.Workspace{},
		wsMembers:      map[string]map[string]*domain.WorkspaceMembership{},
		data:           map[string]*workspaceData{},
	}
}

func (s *Store) Close() error { return nil }

// bucket returns the per-workspace data, creating it on first use.
func (s *Store) bucket(workspaceID string) *workspaceData {
	d, ok := s.data[workspaceID]
	if !ok {
		d = newWorkspaceData()
		s.data[workspaceID] = d
	}
	return d
}

func identityKey(p domain.Provider, providerUserID string) string {
	return string(p) + "|" + providerUserID
}

func contextKey(kind domain.ContextKind, value string) string {
	return string(kind) + "|" + value
}

// clone returns a copy of a struct behind a pointer, so callers cannot mutate store
// state by holding on to the result.
func clone[T any](p *T) *T {
	if p == nil {
		return nil
	}
	c := *p
	return &c
}

// --- users -----------------------------------------------------------------------

func (s *Store) CreateUser(_ context.Context, u *domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.users[u.ID]; exists {
		return fmt.Errorf("create user %q: %w", u.ID, store.ErrConflict)
	}
	for _, existing := range s.users {
		if strings.EqualFold(existing.Email, u.Email) {
			return fmt.Errorf("create user %q: email taken: %w", u.Email, store.ErrConflict)
		}
	}
	s.users[u.ID] = clone(u)
	return nil
}

func (s *Store) UpdateUser(_ context.Context, u *domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.users[u.ID]; !ok {
		return fmt.Errorf("update user %q: %w", u.ID, store.ErrNotFound)
	}
	s.users[u.ID] = clone(u)
	return nil
}

func (s *Store) GetUser(_ context.Context, id string) (*domain.User, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	u, ok := s.users[id]
	if !ok {
		return nil, fmt.Errorf("user %q: %w", id, store.ErrNotFound)
	}
	return clone(u), nil
}

func (s *Store) GetUserByEmail(_ context.Context, email string) (*domain.User, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, u := range s.users {
		if strings.EqualFold(u.Email, email) {
			return clone(u), nil
		}
	}
	return nil, fmt.Errorf("user with email %q: %w", email, store.ErrNotFound)
}

// --- identities ------------------------------------------------------------------

func (s *Store) GetIdentity(_ context.Context, p domain.Provider, providerUserID string) (*domain.Identity, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	id, ok := s.identities[identityKey(p, providerUserID)]
	if !ok {
		return nil, fmt.Errorf("identity %s/%s: %w", p, providerUserID, store.ErrNotFound)
	}
	return clone(id), nil
}

func (s *Store) UpsertIdentity(_ context.Context, id *domain.Identity) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	key := identityKey(id.Provider, id.ProviderUserID)
	if existing, ok := s.identities[key]; ok {
		id.ID = existing.ID
		id.CreatedAt = existing.CreatedAt
	}
	s.identities[key] = clone(id)
	return nil
}

// --- login sessions ---------------------------------------------------------------

func (s *Store) CreateLoginSession(_ context.Context, ls *domain.LoginSession) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.loginSessions[ls.ID]; exists {
		return fmt.Errorf("create login session %q: %w", ls.ID, store.ErrConflict)
	}
	s.loginSessions[ls.ID] = clone(ls)
	return nil
}

func (s *Store) GetLoginSession(_ context.Context, id string) (*domain.LoginSession, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ls, ok := s.loginSessions[id]
	if !ok {
		return nil, fmt.Errorf("login session %q: %w", id, store.ErrNotFound)
	}
	return clone(ls), nil
}

func (s *Store) UpdateLoginSession(_ context.Context, ls *domain.LoginSession) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.loginSessions[ls.ID]; !ok {
		return fmt.Errorf("update login session %q: %w", ls.ID, store.ErrNotFound)
	}
	s.loginSessions[ls.ID] = clone(ls)
	return nil
}

// --- device sessions ----------------------------------------------------------------

func (s *Store) CreateDeviceSession(_ context.Context, ds *domain.DeviceSession) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, existing := range s.deviceSessions {
		if existing.RefreshTokenHash == ds.RefreshTokenHash {
			return fmt.Errorf("create device session: refresh hash taken: %w", store.ErrConflict)
		}
	}
	s.deviceSessions[ds.ID] = clone(ds)
	return nil
}

func (s *Store) GetDeviceSession(_ context.Context, id string) (*domain.DeviceSession, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ds, ok := s.deviceSessions[id]
	if !ok {
		return nil, fmt.Errorf("device session %q: %w", id, store.ErrNotFound)
	}
	return clone(ds), nil
}

func (s *Store) GetDeviceSessionByRefreshHash(_ context.Context, hash string) (*domain.DeviceSession, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, ds := range s.deviceSessions {
		if ds.RefreshTokenHash == hash {
			return clone(ds), nil
		}
	}
	return nil, fmt.Errorf("device session by refresh hash: %w", store.ErrNotFound)
}

func (s *Store) UpdateDeviceSession(_ context.Context, ds *domain.DeviceSession) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.deviceSessions[ds.ID]; !ok {
		return fmt.Errorf("update device session %q: %w", ds.ID, store.ErrNotFound)
	}
	s.deviceSessions[ds.ID] = clone(ds)
	return nil
}

func (s *Store) RevokeDeviceChain(_ context.Context, userID, deviceID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UTC()
	for _, ds := range s.deviceSessions {
		if ds.UserID == userID && ds.DeviceID == deviceID && ds.RevokedAt == nil {
			ds.RevokedAt = &now
		}
	}
	return nil
}

// --- orgs ---------------------------------------------------------------------------

func (s *Store) CreateOrg(_ context.Context, o *domain.Organization) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.orgs[o.ID]; exists {
		return fmt.Errorf("create org %q: %w", o.ID, store.ErrConflict)
	}
	for _, existing := range s.orgs {
		if existing.Slug == o.Slug {
			return fmt.Errorf("create org: slug %q taken: %w", o.Slug, store.ErrConflict)
		}
	}
	s.orgs[o.ID] = clone(o)
	return nil
}

func (s *Store) GetOrg(_ context.Context, id string) (*domain.Organization, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	o, ok := s.orgs[id]
	if !ok {
		return nil, fmt.Errorf("org %q: %w", id, store.ErrNotFound)
	}
	return clone(o), nil
}

func (s *Store) GetOrgBySlug(_ context.Context, slug string) (*domain.Organization, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, o := range s.orgs {
		if o.Slug == slug {
			return clone(o), nil
		}
	}
	return nil, fmt.Errorf("org with slug %q: %w", slug, store.ErrNotFound)
}

func (s *Store) PutOrgMembership(_ context.Context, m *domain.OrgMembership) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.orgs[m.OrgID]; !ok {
		return fmt.Errorf("put org membership: org %q: %w", m.OrgID, store.ErrNotFound)
	}
	if _, ok := s.users[m.UserID]; !ok {
		return fmt.Errorf("put org membership: user %q: %w", m.UserID, store.ErrNotFound)
	}
	byUser, ok := s.orgMembers[m.OrgID]
	if !ok {
		byUser = map[string]*domain.OrgMembership{}
		s.orgMembers[m.OrgID] = byUser
	}
	byUser[m.UserID] = clone(m)
	return nil
}

func (s *Store) GetOrgMembership(_ context.Context, orgID, userID string) (*domain.OrgMembership, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	m, ok := s.orgMembers[orgID][userID]
	if !ok {
		return nil, fmt.Errorf("org membership %s/%s: %w", orgID, userID, store.ErrNotFound)
	}
	return clone(m), nil
}

func (s *Store) ListOrgMembers(_ context.Context, orgID string) ([]store.OrgMember, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.orgs[orgID]; !ok {
		return nil, fmt.Errorf("org %q: %w", orgID, store.ErrNotFound)
	}
	out := make([]store.OrgMember, 0, len(s.orgMembers[orgID]))
	for userID, m := range s.orgMembers[orgID] {
		u, ok := s.users[userID]
		if !ok {
			continue
		}
		out = append(out, store.OrgMember{User: *u, Role: m.Role})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].User.ID < out[j].User.ID })
	return out, nil
}

func (s *Store) ListOrgsForUser(_ context.Context, userID string) ([]store.OrgWithRole, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []store.OrgWithRole
	for orgID, byUser := range s.orgMembers {
		m, ok := byUser[userID]
		if !ok {
			continue
		}
		o, ok := s.orgs[orgID]
		if !ok {
			continue
		}
		out = append(out, store.OrgWithRole{Organization: *o, Role: m.Role})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

// --- invitations ----------------------------------------------------------------------

// pendingInvitation is neither accepted nor revoked: the admin's list, declined included.
func pendingInvitation(inv *domain.Invitation) bool {
	return inv.AcceptedAt == nil && inv.RevokedAt == nil
}

// openInvitation is pending and not declined: it still blocks a new one and can be acted on.
func openInvitation(inv *domain.Invitation) bool {
	return pendingInvitation(inv) && inv.DeclinedAt == nil
}

func (s *Store) CreateInvitation(_ context.Context, inv *domain.Invitation) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, existing := range s.invitations {
		if existing.TokenHash == inv.TokenHash {
			return fmt.Errorf("create invitation: token taken: %w", store.ErrConflict)
		}
		// unique (workspace_id, email) where accepted_at, revoked_at and declined_at are null
		if existing.WorkspaceID == inv.WorkspaceID && strings.EqualFold(existing.Email, inv.Email) && openInvitation(existing) {
			return fmt.Errorf("create invitation for %q: already pending: %w", inv.Email, store.ErrConflict)
		}
	}
	if inv.WorkspaceID != "" {
		if _, ok := s.workspaces[inv.WorkspaceID]; !ok {
			return fmt.Errorf("create invitation: workspace %q: %w", inv.WorkspaceID, store.ErrNotFound)
		}
	}
	c := clone(inv)
	c.Email = strings.ToLower(c.Email)
	s.invitations[inv.ID] = c
	return nil
}

func (s *Store) GetInvitation(_ context.Context, id string) (*domain.Invitation, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	inv, ok := s.invitations[id]
	if !ok {
		return nil, fmt.Errorf("invitation %q: %w", id, store.ErrNotFound)
	}
	return clone(inv), nil
}

func (s *Store) GetInvitationByTokenHash(_ context.Context, hash string) (*domain.Invitation, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, inv := range s.invitations {
		if inv.TokenHash == hash {
			return clone(inv), nil
		}
	}
	return nil, fmt.Errorf("invitation by token: %w", store.ErrNotFound)
}

func (s *Store) GetPendingInvitation(_ context.Context, workspaceID, email string) (*domain.Invitation, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, inv := range s.invitations {
		if inv.WorkspaceID == workspaceID && strings.EqualFold(inv.Email, email) && openInvitation(inv) {
			return clone(inv), nil
		}
	}
	return nil, fmt.Errorf("pending invitation for %q: %w", email, store.ErrNotFound)
}

func (s *Store) ListPendingInvitations(_ context.Context, workspaceID string) ([]domain.Invitation, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []domain.Invitation{}
	for _, inv := range s.invitations {
		if inv.WorkspaceID == workspaceID && pendingInvitation(inv) {
			out = append(out, *clone(inv))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.After(out[j].CreatedAt) || (out[i].CreatedAt.Equal(out[j].CreatedAt) && out[i].ID > out[j].ID)
	})
	return out, nil
}

func (s *Store) UpdateInvitation(_ context.Context, inv *domain.Invitation) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.invitations[inv.ID]; !ok {
		return fmt.Errorf("update invitation %q: %w", inv.ID, store.ErrNotFound)
	}
	s.invitations[inv.ID] = clone(inv)
	return nil
}

func (s *Store) ListInvitationsForEmail(_ context.Context, email string, now time.Time) ([]domain.Invitation, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []domain.Invitation{}
	for _, inv := range s.invitations {
		if strings.EqualFold(inv.Email, email) && openInvitation(inv) && inv.WorkspaceID != "" && inv.ExpiresAt.After(now) {
			out = append(out, *clone(inv))
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.After(out[j].CreatedAt) || (out[i].CreatedAt.Equal(out[j].CreatedAt) && out[i].ID > out[j].ID)
	})
	return out, nil
}

func (s *Store) DeclineInvitation(_ context.Context, id string, at time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	inv, ok := s.invitations[id]
	if !ok || !openInvitation(inv) {
		return fmt.Errorf("decline invitation %q: %w", id, store.ErrNotFound)
	}
	c := clone(inv)
	c.DeclinedAt = &at
	s.invitations[id] = c
	return nil
}

// --- agents ----------------------------------------------------------------------------

func (s *Store) CreateAgent(_ context.Context, a *domain.Agent) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.agents[a.ID]; exists {
		return fmt.Errorf("create agent %q: %w", a.ID, store.ErrConflict)
	}
	if _, ok := s.orgs[a.OrgID]; !ok {
		return fmt.Errorf("create agent: org %q: %w", a.OrgID, store.ErrNotFound)
	}
	s.agents[a.ID] = clone(a)
	return nil
}

func (s *Store) GetAgent(_ context.Context, id string) (*domain.Agent, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	a, ok := s.agents[id]
	if !ok {
		return nil, fmt.Errorf("agent %q: %w", id, store.ErrNotFound)
	}
	return clone(a), nil
}

func (s *Store) ListAgents(_ context.Context, orgID string) ([]domain.Agent, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []domain.Agent{}
	for _, a := range s.agents {
		if a.OrgID == orgID {
			out = append(out, *a)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.Before(out[j].CreatedAt) || (out[i].CreatedAt.Equal(out[j].CreatedAt) && out[i].ID < out[j].ID)
	})
	return out, nil
}

// --- integrations -------------------------------------------------------------------------

func (s *Store) CreateIntegration(_ context.Context, i *domain.Integration) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.integrations[i.ID]; exists {
		return fmt.Errorf("create integration %q: %w", i.ID, store.ErrConflict)
	}
	s.integrations[i.ID] = clone(i)
	return nil
}

func (s *Store) ListIntegrations(_ context.Context, orgID string) ([]domain.Integration, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := []domain.Integration{}
	for _, i := range s.integrations {
		if i.OrgID == orgID {
			out = append(out, *i)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.Before(out[j].CreatedAt) || (out[i].CreatedAt.Equal(out[j].CreatedAt) && out[i].ID < out[j].ID)
	})
	return out, nil
}

// --- workspaces ------------------------------------------------------------------------------

func (s *Store) CreateWorkspace(_ context.Context, w *domain.Workspace) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.workspaces[w.ID]; exists {
		return fmt.Errorf("create workspace %q: %w", w.ID, store.ErrConflict)
	}
	if _, ok := s.orgs[w.OrgID]; !ok {
		return fmt.Errorf("create workspace: org %q: %w", w.OrgID, store.ErrNotFound)
	}
	s.workspaces[w.ID] = clone(w)
	s.bucket(w.ID)
	return nil
}

func (s *Store) CreateProject(_ context.Context, p store.NewProject) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	w := p.Workspace
	if _, exists := s.workspaces[w.ID]; exists {
		return fmt.Errorf("create project %q: %w", w.ID, store.ErrConflict)
	}
	if _, ok := s.users[p.OwnerID]; !ok {
		return fmt.Errorf("create project: user %q: %w", p.OwnerID, store.ErrNotFound)
	}
	if p.Org != nil {
		for _, o := range s.orgs {
			if o.ID == p.Org.ID || o.Slug == p.Org.Slug {
				return fmt.Errorf("create project: org %q: %w", p.Org.Slug, store.ErrConflict)
			}
		}
		s.orgs[p.Org.ID] = clone(p.Org)
		s.orgMembers[p.Org.ID] = map[string]*domain.OrgMembership{
			p.OwnerID: {OrgID: p.Org.ID, UserID: p.OwnerID, Role: domain.RoleOwner, CreatedAt: p.At},
		}
	} else if _, ok := s.orgs[w.OrgID]; !ok {
		return fmt.Errorf("create project: org %q: %w", w.OrgID, store.ErrNotFound)
	}
	s.workspaces[w.ID] = clone(&w)
	s.wsMembers[w.ID] = map[string]*domain.WorkspaceMembership{
		p.OwnerID: {WorkspaceID: w.ID, UserID: p.OwnerID, Role: domain.RoleOwner, CreatedAt: p.At},
	}
	title := "General"
	id := domain.GeneralThreadID(w.ID)
	s.bucket(w.ID).threads[id] = &domain.Thread{ID: id, WorkspaceID: w.ID, Kind: domain.ThreadProject, Title: &title,
		Visibility: domain.VisibilityTeam, CreatedBy: p.OwnerID, CreatedAt: p.At, UpdatedAt: p.At}
	return nil
}

func (s *Store) UpdateWorkspace(_ context.Context, w *domain.Workspace) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.workspaces[w.ID]
	if !ok {
		return fmt.Errorf("update workspace %q: %w", w.ID, store.ErrNotFound)
	}
	next := clone(cur)
	next.Name, next.RepoURL, next.DefaultBranch, next.UpdatedAt = w.Name, w.RepoURL, w.DefaultBranch, w.UpdatedAt
	s.workspaces[w.ID] = next
	return nil
}

func (s *Store) ListWorkspaceMembers(_ context.Context, workspaceID string) ([]store.OrgMember, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if _, ok := s.workspaces[workspaceID]; !ok {
		return nil, fmt.Errorf("list workspace members %q: %w", workspaceID, store.ErrNotFound)
	}
	out := []store.OrgMember{}
	for userID, m := range s.wsMembers[workspaceID] {
		if u, ok := s.users[userID]; ok {
			out = append(out, store.OrgMember{User: *u, Role: m.Role})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].User.ID < out[j].User.ID })
	return out, nil
}

func (s *Store) DeleteWorkspace(_ context.Context, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.workspaces[id]; !ok {
		return fmt.Errorf("delete workspace %q: %w", id, store.ErrNotFound)
	}
	delete(s.workspaces, id)
	delete(s.wsMembers, id)
	delete(s.data, id)
	for invID, inv := range s.invitations {
		if inv.WorkspaceID == id {
			delete(s.invitations, invID)
		}
	}
	return nil
}

func (s *Store) GetWorkspace(_ context.Context, id string) (*domain.Workspace, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	w, ok := s.workspaces[id]
	if !ok {
		return nil, fmt.Errorf("workspace %q: %w", id, store.ErrNotFound)
	}
	return clone(w), nil
}

func (s *Store) PutWorkspaceMembership(_ context.Context, m *domain.WorkspaceMembership) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.workspaces[m.WorkspaceID]; !ok {
		return fmt.Errorf("put workspace membership: workspace %q: %w", m.WorkspaceID, store.ErrNotFound)
	}
	if _, ok := s.users[m.UserID]; !ok {
		return fmt.Errorf("put workspace membership: user %q: %w", m.UserID, store.ErrNotFound)
	}
	byUser, ok := s.wsMembers[m.WorkspaceID]
	if !ok {
		byUser = map[string]*domain.WorkspaceMembership{}
		s.wsMembers[m.WorkspaceID] = byUser
	}
	byUser[m.UserID] = clone(m)
	return nil
}

func (s *Store) GetWorkspaceMembership(_ context.Context, workspaceID, userID string) (*domain.WorkspaceMembership, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	m, ok := s.wsMembers[workspaceID][userID]
	if !ok {
		return nil, fmt.Errorf("workspace membership %s/%s: %w", workspaceID, userID, store.ErrNotFound)
	}
	return clone(m), nil
}

func (s *Store) ListWorkspacesForUser(_ context.Context, userID string) ([]store.WorkspaceWithRole, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	var out []store.WorkspaceWithRole
	for wsID, byUser := range s.wsMembers {
		m, ok := byUser[userID]
		if !ok {
			continue
		}
		w, ok := s.workspaces[wsID]
		if !ok {
			continue
		}
		out = append(out, store.WorkspaceWithRole{Workspace: *w, Role: m.Role})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}
