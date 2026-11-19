// Package store defines the persistence contract for the whole server and nothing else.
//
// Two implementations satisfy it:
//
//   - memstore: mutex-guarded in-memory maps. Used when TEAMUP_DB_URL is unset. Every
//     test in this repository runs against it, and it is what lets a developer run the
//     server with zero infrastructure.
//   - pgstore: Postgres via pgx/v5, with hand-written SQL matching server/migrations.
//     Used when TEAMUP_DB_URL is set.
//
// Reads that need authorization filtering (snapshots, thread reads) take a viewer and
// apply domain.CanSeeThread themselves. The rule is never left to the caller and never
// to the client.
package store

import (
	"context"
	"errors"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
)

var (
	// ErrNotFound is returned by every Get* method when the row does not exist.
	ErrNotFound = errors.New("store: not found")
	// ErrConflict is returned when a unique constraint would be violated.
	ErrConflict = errors.New("store: conflict")
)

// OrgWithRole and WorkspaceWithRole are the shapes GET /v1/me needs.
type OrgWithRole struct {
	domain.Organization
	Role domain.OrgRole `json:"role"`
}

type WorkspaceWithRole struct {
	domain.Workspace
	Role domain.OrgRole `json:"role"`
}

// NewProject is what CreateProject writes in one transaction.
type NewProject struct {
	Org       *domain.Organization // non-nil: created in the same transaction, OwnerID as its owner
	Workspace domain.Workspace
	OwnerID   string
	At        time.Time
}

type OrgMember struct {
	User domain.User    `json:"user"`
	Role domain.OrgRole `json:"role"`
}

// Store is every query the API needs. It is deliberately explicit rather than generic:
// the set of queries is finite, and naming them makes the Postgres implementation a
// straight list of hand-written statements.
type Store interface {
	// --- identity ---------------------------------------------------------------
	CreateUser(ctx context.Context, u *domain.User) error
	UpdateUser(ctx context.Context, u *domain.User) error
	GetUser(ctx context.Context, id string) (*domain.User, error)
	GetUserByEmail(ctx context.Context, email string) (*domain.User, error)

	GetIdentity(ctx context.Context, provider domain.Provider, providerUserID string) (*domain.Identity, error)
	UpsertIdentity(ctx context.Context, id *domain.Identity) error

	// --- OAuth broker login sessions ---------------------------------------------
	CreateLoginSession(ctx context.Context, s *domain.LoginSession) error
	GetLoginSession(ctx context.Context, id string) (*domain.LoginSession, error)
	UpdateLoginSession(ctx context.Context, s *domain.LoginSession) error
	// ConsumeLoginSession marks a login session consumed only if it is not consumed yet,
	// returning ErrConflict otherwise. It is the single-use guarantee for auth codes, so
	// two concurrent redemptions of the same code cannot both succeed.
	ConsumeLoginSession(ctx context.Context, id string, at time.Time) error

	// --- email sign-in codes ---------------------------------------------------------
	CreateEmailLoginCode(ctx context.Context, c *domain.EmailLoginCode) error
	// CountEmailLoginCodes counts the codes of email created at or after since.
	CountEmailLoginCodes(ctx context.Context, email string, since time.Time) (int, error)
	// CountEmailLoginCodesByIP counts the codes requested from ip at or after since.
	CountEmailLoginCodesByIP(ctx context.Context, ip string, since time.Time) (int, error)
	// ConsumeEmailLoginCodes marks every unconsumed code of email consumed at at.
	ConsumeEmailLoginCodes(ctx context.Context, email string, at time.Time) error
	// LatestEmailLoginCode is the newest live code of email: not consumed, expiring after
	// now and with fewer than EmailCodeMaxAttempts attempts. ErrNotFound when none.
	LatestEmailLoginCode(ctx context.Context, email string, now time.Time) (*domain.EmailLoginCode, error)
	// AddEmailLoginAttempt adds one attempt to a live code, atomically; ErrConflict when
	// the code is consumed or already dead.
	AddEmailLoginAttempt(ctx context.Context, id string) error
	// ConsumeEmailLoginCode consumes a live code, atomically; ErrConflict when it is
	// consumed or dead, so of two concurrent redeems only one succeeds.
	ConsumeEmailLoginCode(ctx context.Context, id string, at time.Time) error
	// DeleteEmailLoginCodesBefore deletes the codes created before before.
	DeleteEmailLoginCodesBefore(ctx context.Context, before time.Time) error

	// --- device sessions (refresh token chains) -----------------------------------
	CreateDeviceSession(ctx context.Context, s *domain.DeviceSession) error
	GetDeviceSession(ctx context.Context, id string) (*domain.DeviceSession, error)
	GetDeviceSessionByRefreshHash(ctx context.Context, hash string) (*domain.DeviceSession, error)
	UpdateDeviceSession(ctx context.Context, s *domain.DeviceSession) error
	// RotateDeviceSession revokes oldID and creates next atomically. It returns
	// ErrConflict when oldID was already revoked, which is how a concurrent reuse of the
	// same refresh token is detected.
	RotateDeviceSession(ctx context.Context, oldID string, at time.Time, next *domain.DeviceSession) error
	// RevokeDeviceChain revokes every session for (userID, deviceID). Called when a
	// rotated refresh token is presented a second time.
	RevokeDeviceChain(ctx context.Context, userID, deviceID string) error

	// --- orgs ---------------------------------------------------------------------
	CreateOrg(ctx context.Context, o *domain.Organization) error
	GetOrg(ctx context.Context, id string) (*domain.Organization, error)
	GetOrgBySlug(ctx context.Context, slug string) (*domain.Organization, error)
	PutOrgMembership(ctx context.Context, m *domain.OrgMembership) error
	GetOrgMembership(ctx context.Context, orgID, userID string) (*domain.OrgMembership, error)
	ListOrgMembers(ctx context.Context, orgID string) ([]OrgMember, error)
	ListOrgsForUser(ctx context.Context, userID string) ([]OrgWithRole, error)

	// --- invitations ---------------------------------------------------------------
	CreateInvitation(ctx context.Context, inv *domain.Invitation) error
	GetInvitation(ctx context.Context, id string) (*domain.Invitation, error)
	GetInvitationByTokenHash(ctx context.Context, hash string) (*domain.Invitation, error)
	// GetPendingInvitation is the invitation for email to workspaceID that is neither
	// accepted, revoked nor declined, expired or not.
	GetPendingInvitation(ctx context.Context, workspaceID, email string) (*domain.Invitation, error)
	// ListPendingInvitations lists those for workspaceID that are neither accepted nor
	// revoked (declined ones included: it is the admin's list), newest first.
	ListPendingInvitations(ctx context.Context, workspaceID string) ([]domain.Invitation, error)
	UpdateInvitation(ctx context.Context, inv *domain.Invitation) error
	// ListInvitationsForEmail lists the invitations to email (compared lowercased) that
	// are not accepted, revoked nor declined, expire after now and have a workspace,
	// newest first.
	ListInvitationsForEmail(ctx context.Context, email string, now time.Time) ([]domain.Invitation, error)
	// DeclineInvitation sets declined_at only when the invitation is neither accepted,
	// revoked nor declined; ErrNotFound otherwise.
	DeclineInvitation(ctx context.Context, id string, at time.Time) error

	// --- agents ----------------------------------------------------------------------
	CreateAgent(ctx context.Context, a *domain.Agent) error
	GetAgent(ctx context.Context, id string) (*domain.Agent, error)
	ListAgents(ctx context.Context, orgID string) ([]domain.Agent, error)

	// --- integrations ------------------------------------------------------------------
	CreateIntegration(ctx context.Context, i *domain.Integration) error
	ListIntegrations(ctx context.Context, orgID string) ([]domain.Integration, error)

	// --- workspaces ----------------------------------------------------------------------
	CreateWorkspace(ctx context.Context, w *domain.Workspace) error
	GetWorkspace(ctx context.Context, id string) (*domain.Workspace, error)
	PutWorkspaceMembership(ctx context.Context, m *domain.WorkspaceMembership) error
	GetWorkspaceMembership(ctx context.Context, workspaceID, userID string) (*domain.WorkspaceMembership, error)
	ListWorkspacesForUser(ctx context.Context, userID string) ([]WorkspaceWithRole, error)
	// CreateProject creates, in one transaction, p.Org (when non-nil, with p.OwnerID as its
	// owner), the workspace, p.OwnerID's owner membership and the General channel.
	CreateProject(ctx context.Context, p NewProject) error
	// UpdateWorkspace stores name, repo_url, default_branch and updated_at.
	UpdateWorkspace(ctx context.Context, w *domain.Workspace) error
	// ListWorkspaceMembers returns the workspace's members with their workspace role,
	// ordered by user id. ErrNotFound when the workspace does not exist.
	ListWorkspaceMembers(ctx context.Context, workspaceID string) ([]OrgMember, error)
	// DeleteWorkspace deletes the workspace and, by cascade, everything in it.
	DeleteWorkspace(ctx context.Context, id string) error

	// --- workspace reads ------------------------------------------------------------------
	// Snapshot returns the full readable state for viewerID, with threads (and their
	// participants, contexts, configs, messages and reads) filtered by the visibility
	// rule. Seq is the oplog high-water mark at snapshot time, so a client that applies
	// the snapshot and then asks for ops?since=seq misses nothing and double-applies
	// nothing.
	Snapshot(ctx context.Context, workspaceID, viewerID string) (*domain.Snapshot, error)
	// ListOps returns ops with seq > since, ascending, capped at limit. hasMore reports
	// whether more ops exist beyond the returned page.
	ListOps(ctx context.Context, workspaceID string, since int64, limit int) (ops []domain.Op, hasMore bool, err error)
	HeadSeq(ctx context.Context, workspaceID string) (int64, error)
	// OldestSeq is the low-water mark of retained ops. The hub compares a client's
	// lastSeq against it to decide whether a gap can be replayed or needs a resync.
	OldestSeq(ctx context.Context, workspaceID string) (int64, error)

	// --- workspace writes --------------------------------------------------------------------
	// Apply runs fn inside a single transaction scoped to one workspace. Every op in a
	// mutation batch is applied through one call, so a batch is all-or-nothing.
	Apply(ctx context.Context, workspaceID string, fn func(context.Context, Tx) error) error

	// --- summaries and attention ---------------------------------------------------------
	// GetSummary returns ErrNotFound when the workspace has no summary for key.
	GetSummary(ctx context.Context, workspaceID string, key SummaryKey) (*domain.Summary, error)
	// PutSummary upserts by (workspace, scope, subject); an existing row keeps its id.
	PutSummary(ctx context.Context, s *domain.Summary) error
	ListSummaries(ctx context.Context, workspaceID string) ([]domain.Summary, error)
	// MarkSummariesStale sets each key's summary stale at at, creating it with an empty
	// headline when missing. An existing dirty_at is kept: it is the first unconsumed event.
	// It returns the keys whose status changed: created, or not stale before, in key order.
	MarkSummariesStale(ctx context.Context, workspaceID string, keys []SummaryKey, at time.Time) ([]SummaryKey, error)
	// ListStaleSummaries lists the stale summaries of every workspace.
	ListStaleSummaries(ctx context.Context) ([]domain.Summary, error)
	// ListOpenAttention lists the unresolved items, highest severity first.
	ListOpenAttention(ctx context.Context, workspaceID string) ([]domain.AttentionItem, error)
	// ReplaceOpenAttention makes items the open set: items already open (same kind and
	// source) keep their id and created_at and take the new reason and severity, new ones
	// are inserted and the rest are resolved at now.
	ReplaceOpenAttention(ctx context.Context, workspaceID string, items []domain.AttentionItem, now time.Time) error
	ListAgentRuns(ctx context.Context, workspaceID string) ([]domain.AgentRun, error)
	// SummaryFacts reads, outside a transaction, the state summaries are built from.
	// ErrNotFound when the workspace does not exist.
	SummaryFacts(ctx context.Context, workspaceID string) (*SummaryFacts, error)

	Close() error
}

// SummaryFacts is the workspace state the summaries service reads. Threads are limited to
// task threads (kind task) with team or org visibility, and messages to theirs: no private
// thread, member thread or chat is ever read, since summaries reach every member.
type SummaryFacts struct {
	Tasks           []domain.Task           // by seq
	ChecklistItems  []domain.ChecklistItem  // by task, position
	PullRequests    []domain.PullRequest    // by number
	ReviewDecisions []domain.ReviewDecision // by id
	TaskThreads     []domain.Thread         // team or org task threads, by id
	TaskMessages    []domain.Message        // oldest first
}

// SummaryKey identifies a summary within a workspace.
type SummaryKey struct {
	Scope     domain.SummaryScope
	SubjectID string
}

// Tx is the entity-level surface the ops package mutates through. It exists so
// internal/ops contains only validation, authorization and event derivation, with no
// knowledge of whether it is writing to a map or to Postgres.
type Tx interface {
	// --- oplog and events ---
	// OpByID returns a previously applied op with the same client-generated id, which is
	// how idempotent replay is detected.
	OpByID(ctx context.Context, opID string) (*domain.Op, error)
	// AppendOp assigns and returns the workspace-visible seq.
	AppendOp(ctx context.Context, op *domain.Op) (int64, error)
	AppendEvent(ctx context.Context, e *domain.Event) error

	// --- context the ops package needs for authorization and event text ---
	Workspace(ctx context.Context) (*domain.Workspace, error)
	Org(ctx context.Context) (*domain.Organization, error)
	OrgRole(ctx context.Context, userID string) (domain.OrgRole, bool, error)
	WorkspaceRole(ctx context.Context, userID string) (domain.OrgRole, bool, error)
	// ActorExists validates that a referenced user or agent belongs to this workspace's org.
	ActorExists(ctx context.Context, actorID string, kind domain.ActorKind) (bool, error)
	// ActorName is used to render event text.
	ActorName(ctx context.Context, actorID string, kind domain.ActorKind) (string, error)

	// --- tasks ---
	GetTask(ctx context.Context, id string) (*domain.Task, error)
	// TaskIDsByBranch returns the ids of this workspace's tasks whose branch is branch.
	TaskIDsByBranch(ctx context.Context, branch string) ([]string, error)
	PutTask(ctx context.Context, t *domain.Task) error
	NextTaskSeq(ctx context.Context) (int, error)
	GetLabel(ctx context.Context, id string) (*domain.Label, error)
	// LabelByName finds this workspace's label by name, ignoring case.
	LabelByName(ctx context.Context, name string) (*domain.Label, error)
	CountLabels(ctx context.Context) (int, error)
	PutLabel(ctx context.Context, l *domain.Label) error
	// DeleteLabel removes the label and every task_labels row that points at it.
	DeleteLabel(ctx context.Context, id string) error
	GetTaskLabel(ctx context.Context, taskID, labelID string) (*domain.TaskLabel, error)
	PutTaskLabel(ctx context.Context, tl *domain.TaskLabel) error
	DeleteTaskLabel(ctx context.Context, taskID, labelID string) error
	GetTaskAssignee(ctx context.Context, taskID, actorID string) (*domain.TaskAssignee, error)
	PutTaskAssignee(ctx context.Context, a *domain.TaskAssignee) error
	DeleteTaskAssignee(ctx context.Context, taskID, actorID string) error
	GetTaskFile(ctx context.Context, taskID, filePath string) (*domain.TaskFile, error)
	PutTaskFile(ctx context.Context, f *domain.TaskFile) error
	DeleteTaskFile(ctx context.Context, taskID, filePath string) error

	// --- checklist ---
	GetChecklistItem(ctx context.Context, id string) (*domain.ChecklistItem, error)
	PutChecklistItem(ctx context.Context, item *domain.ChecklistItem) error
	DeleteChecklistItem(ctx context.Context, id string) error
	CountChecklistItems(ctx context.Context, taskID string) (int, error)

	// --- threads ---
	GetThread(ctx context.Context, id string) (*domain.Thread, error)
	GetThreadBySubject(ctx context.Context, kind domain.ThreadKind, subjectID *string) (*domain.Thread, error)
	PutThread(ctx context.Context, t *domain.Thread) error
	GetThreadParticipant(ctx context.Context, threadID, actorID string) (*domain.ThreadParticipant, error)
	PutThreadParticipant(ctx context.Context, p *domain.ThreadParticipant) error
	DeleteThreadParticipant(ctx context.Context, threadID, actorID string) error
	PutThreadContext(ctx context.Context, c *domain.ThreadContext) error
	DeleteThreadContext(ctx context.Context, threadID string, kind domain.ContextKind, value string) error
	GetChatConfig(ctx context.Context, threadID string) (*domain.ChatConfig, error)
	PutChatConfig(ctx context.Context, c *domain.ChatConfig) error
	PutThreadRead(ctx context.Context, r *domain.ThreadRead) error
	// ListThreadParticipants returns a thread's participants, oldest first (created_at, then actor id).
	ListThreadParticipants(ctx context.Context, threadID string) ([]domain.ThreadParticipant, error)
	// GroupThreadsWithParticipant returns ids of this workspace's groups (chat threads with a
	// title) that actorID is in, sorted by id.
	GroupThreadsWithParticipant(ctx context.Context, actorID string) ([]string, error)
	// DeleteThread removes a thread and everything hanging from it.
	DeleteThread(ctx context.Context, threadID string) error

	// --- membership ---
	// RemoveWorkspaceMember deletes userID's membership in this workspace and, when they have
	// no other workspace in its org, their org membership. Call it last in a transaction:
	// memstore cannot roll it back.
	RemoveWorkspaceMember(ctx context.Context, userID string) error

	// --- messages ---
	GetMessage(ctx context.Context, id string) (*domain.Message, error)
	PutMessage(ctx context.Context, m *domain.Message) error

	// --- review decisions ---
	PutReviewDecision(ctx context.Context, d *domain.ReviewDecision) error

	// --- pull requests ---
	GetPullRequest(ctx context.Context, id string) (*domain.PullRequest, error)
	// PullRequestsByTask returns the task's pull requests, highest number first.
	PullRequestsByTask(ctx context.Context, taskID string) ([]domain.PullRequest, error)
	// OpenPullRequestsByBranch returns this workspace's open or draft pull requests on branch.
	OpenPullRequestsByBranch(ctx context.Context, branch string) ([]domain.PullRequest, error)
	// NextPullRequestNumber is the workspace's highest number + 1, counting the ones this
	// transaction already handed out.
	NextPullRequestNumber(ctx context.Context) (int, error)
	PutPullRequest(ctx context.Context, pr *domain.PullRequest) error

	// --- derived summaries ---
	// These are not written by the op vocabulary: a future git indexer and the seeder
	// own them. They live on Tx so the seeder stays storage-agnostic.
	PutTaskChange(ctx context.Context, c *domain.TaskChange) error
	PutTaskTest(ctx context.Context, t *domain.TaskTest) error

	// --- agent runs (phase 6 scaffolding) ---
	GetAgentRun(ctx context.Context, id string) (*domain.AgentRun, error)
	PutAgentRun(ctx context.Context, r *domain.AgentRun) error
}

// ViewerFor assembles the visibility inputs for a user in a workspace. Both stores share
// it so the rule cannot drift between implementations.
func ViewerFor(ctx context.Context, s Store, workspaceID, userID string) (domain.ThreadViewer, error) {
	v := domain.ThreadViewer{UserID: userID}

	ws, err := s.GetWorkspace(ctx, workspaceID)
	if err != nil {
		return v, err
	}
	org, err := s.GetOrg(ctx, ws.OrgID)
	if err != nil {
		return v, err
	}
	v.LicenseKind = org.LicenseKind

	if wm, err := s.GetWorkspaceMembership(ctx, workspaceID, userID); err == nil {
		v.WorkspaceMember = true
		_ = wm
	} else if !errors.Is(err, ErrNotFound) {
		return v, err
	}

	if om, err := s.GetOrgMembership(ctx, ws.OrgID, userID); err == nil {
		v.OrgHasMembership = true
		v.OrgRole = om.Role
	} else if !errors.Is(err, ErrNotFound) {
		return v, err
	}

	return v, nil
}
