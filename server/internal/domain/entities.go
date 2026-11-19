package domain

import "time"

// User is a human identity. Agents are a separate entity (see Agent): the prototype's
// `Member` conflated identity, presence and agent config, and entities.md splits them.
type User struct {
	ID        string    `json:"id"`
	Email     string    `json:"email"`
	Name      string    `json:"name"`
	Initials  string    `json:"initials"`
	Title     *string   `json:"title"`
	AvatarURL *string   `json:"avatarUrl"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// Identity is one linked OAuth provider account. Tokens are stored AES-GCM encrypted
// and are never serialised to clients, hence the `-` tags.
type Identity struct {
	ID              string     `json:"id"`
	UserID          string     `json:"userId"`
	Provider        Provider   `json:"provider"`
	ProviderUserID  string     `json:"providerUserId"`
	ProviderLogin   *string    `json:"providerLogin"`
	AccessTokenEnc  []byte     `json:"-"`
	RefreshTokenEnc []byte     `json:"-"`
	TokenExpiresAt  *time.Time `json:"-"`
	Scopes          *string    `json:"-"`
	CreatedAt       time.Time  `json:"createdAt"`
	UpdatedAt       time.Time  `json:"updatedAt"`
}

// DeviceSession is a rotating refresh-token chain for one device install.
type DeviceSession struct {
	ID               string     `json:"id"`
	UserID           string     `json:"userId"`
	DeviceID         string     `json:"deviceId"`
	DeviceName       *string    `json:"deviceName"`
	RefreshTokenHash string     `json:"-"`
	UserAgent        *string    `json:"userAgent"`
	LastSeenAt       time.Time  `json:"lastSeenAt"`
	ExpiresAt        time.Time  `json:"expiresAt"`
	RevokedAt        *time.Time `json:"revokedAt"`
	CreatedAt        time.Time  `json:"createdAt"`
}

// LoginSession is short-lived state for the OAuth broker flow. Never exposed to clients.
type LoginSession struct {
	ID            string     `json:"id"`
	Provider      Provider   `json:"provider"`
	RedirectURI   string     `json:"redirectUri"`
	ClientState   string     `json:"clientState"`
	CodeChallenge string     `json:"codeChallenge"`
	AuthCodeHash  *string    `json:"-"`
	UserID        *string    `json:"userId"`
	ConsumedAt    *time.Time `json:"consumedAt"`
	ExpiresAt     time.Time  `json:"expiresAt"`
	CreatedAt     time.Time  `json:"createdAt"`
}

type Organization struct {
	ID          string      `json:"id"`
	Name        string      `json:"name"`
	Slug        string      `json:"slug"`
	LicenseKind LicenseKind `json:"licenseKind"`
	CreatedAt   time.Time   `json:"createdAt"`
	UpdatedAt   time.Time   `json:"updatedAt"`
}

type OrgMembership struct {
	OrgID     string    `json:"orgId"`
	UserID    string    `json:"userId"`
	Role      OrgRole   `json:"role"`
	CreatedAt time.Time `json:"createdAt"`
}

type Invitation struct {
	ID          string     `json:"id"`
	OrgID       string     `json:"orgId"`
	WorkspaceID string     `json:"workspaceId"` // "" only on invitations accepted before migration 00007
	Email       string     `json:"email"`
	Role        OrgRole    `json:"role"`
	TokenHash   string     `json:"-"`
	InvitedBy   string     `json:"invitedBy"`
	ExpiresAt   time.Time  `json:"expiresAt"`
	AcceptedAt  *time.Time `json:"acceptedAt"`
	AcceptedBy  *string    `json:"acceptedBy"`
	RevokedAt   *time.Time `json:"revokedAt"`
	DeclinedAt  *time.Time `json:"declinedAt"`
	CreatedAt   time.Time  `json:"createdAt"`
}

// EmailCodeMaxAttempts is how many wrong guesses kill an email sign-in code.
const EmailCodeMaxAttempts = 3

// EmailLoginCode is a one-time sign-in code sent by email. Only its hash is stored.
// Never exposed to clients.
type EmailLoginCode struct {
	ID         string     `json:"id"`
	Email      string     `json:"email"`
	CodeHash   string     `json:"-"`
	IP         string     `json:"ip"`
	Attempts   int        `json:"attempts"`
	ExpiresAt  time.Time  `json:"expiresAt"`
	ConsumedAt *time.Time `json:"consumedAt"`
	CreatedAt  time.Time  `json:"createdAt"`
}

type Workspace struct {
	ID            string    `json:"id"`
	OrgID         string    `json:"orgId"`
	Name          string    `json:"name"`
	RepoURL       *string   `json:"repoUrl"`
	DefaultBranch string    `json:"defaultBranch"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

type WorkspaceMembership struct {
	WorkspaceID string    `json:"workspaceId"`
	UserID      string    `json:"userId"`
	Role        OrgRole   `json:"role"`
	CreatedAt   time.Time `json:"createdAt"`
}

// Integration credentials are encrypted at rest and never serialised.
type Integration struct {
	ID             string         `json:"id"`
	OrgID          string         `json:"orgId"`
	Kind           string         `json:"kind"`
	Name           string         `json:"name"`
	Detail         *string        `json:"detail"`
	Config         map[string]any `json:"config"`
	CredentialsEnc []byte         `json:"-"`
	CreatedAt      time.Time      `json:"createdAt"`
	UpdatedAt      time.Time      `json:"updatedAt"`
}

type Agent struct {
	ID           string    `json:"id"`
	OrgID        string    `json:"orgId"`
	Name         string    `json:"name"`
	Initials     string    `json:"initials"`
	Provider     string    `json:"provider"`
	Model        string    `json:"model"`
	Label        *string   `json:"label"`
	SystemPrompt *string   `json:"systemPrompt"`
	CreatedBy    *string   `json:"createdBy"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

type Task struct {
	ID          string       `json:"id"`
	WorkspaceID string       `json:"workspaceId"`
	Seq         int          `json:"seq"`
	Title       string       `json:"title"`
	Description string       `json:"description"`
	Status      TaskStatus   `json:"status"`
	Progress    int          `json:"progress"`
	Branch      *string      `json:"branch"`
	Priority    TaskPriority `json:"priority"`
	DueDate     *string      `json:"dueDate"` // YYYY-MM-DD
	CreatedBy   string       `json:"createdBy"`
	CreatedAt   time.Time    `json:"createdAt"`
	UpdatedAt   time.Time    `json:"updatedAt"`
}

type TaskAssignee struct {
	TaskID    string    `json:"taskId"`
	ActorID   string    `json:"actorId"`
	ActorKind ActorKind `json:"actorKind"`
	CreatedAt time.Time `json:"createdAt"`
}

type Label struct {
	ID          string     `json:"id"`
	WorkspaceID string     `json:"workspaceId"`
	Name        string     `json:"name"`
	Color       LabelColor `json:"color"`
	CreatedBy   string     `json:"createdBy"`
	CreatedAt   time.Time  `json:"createdAt"`
}

type TaskLabel struct {
	TaskID    string    `json:"taskId"`
	LabelID   string    `json:"labelId"`
	CreatedAt time.Time `json:"createdAt"`
}

type ChecklistItem struct {
	ID        string    `json:"id"`
	TaskID    string    `json:"taskId"`
	Text      string    `json:"text"`
	Done      bool      `json:"done"`
	Position  int       `json:"position"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type TaskFile struct {
	TaskID    string    `json:"taskId"`
	FilePath  string    `json:"filePath"`
	CreatedAt time.Time `json:"createdAt"`
}

type TaskChange struct {
	ID        string `json:"id"`
	TaskID    string `json:"taskId"`
	FilePath  string `json:"filePath"`
	Summary   string `json:"summary"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
}

type TaskTest struct {
	ID     string     `json:"id"`
	TaskID string     `json:"taskId"`
	Name   string     `json:"name"`
	Status TestStatus `json:"status"`
}

type PullRequest struct {
	ID          string    `json:"id"`
	WorkspaceID string    `json:"workspaceId"`
	Number      int       `json:"number"`
	Title       string    `json:"title"`
	State       PrState   `json:"state"`
	AuthorID    string    `json:"authorId"`
	TaskID      *string   `json:"taskId"`
	Branch      string    `json:"branch"`
	Base        string    `json:"base"`
	HeadSha     string    `json:"headSha"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

// GeneralThreadID is the id of a workspace's General channel: its one project thread.
// The server creates it (seed and migration 00006); clients never do.
func GeneralThreadID(workspaceID string) string { return "thread-general-" + workspaceID }

type Thread struct {
	ID          string           `json:"id"`
	WorkspaceID string           `json:"workspaceId"`
	Kind        ThreadKind       `json:"kind"`
	SubjectID   *string          `json:"subjectId"`
	Title       *string          `json:"title"`
	Visibility  ThreadVisibility `json:"visibility"`
	CreatedBy   string           `json:"createdBy"`
	CreatedAt   time.Time        `json:"createdAt"`
	UpdatedAt   time.Time        `json:"updatedAt"`
}

type ThreadParticipant struct {
	ThreadID  string     `json:"threadId"`
	ActorID   string     `json:"actorId"`
	ActorKind ActorKind  `json:"actorKind"`
	Role      ThreadRole `json:"role"`
	CreatedAt time.Time  `json:"createdAt"`
}

type ThreadContext struct {
	ThreadID  string      `json:"threadId"`
	Kind      ContextKind `json:"kind"`
	Value     string      `json:"value"`
	CreatedAt time.Time   `json:"createdAt"`
}

type ChatConfig struct {
	ThreadID  string    `json:"threadId"`
	AgentID   *string   `json:"agentId"`
	Model     *string   `json:"model"`
	Branch    *string   `json:"branch"`
	UpdatedAt time.Time `json:"updatedAt"`
}

type ThreadRead struct {
	ThreadID   string    `json:"threadId"`
	UserID     string    `json:"userId"`
	LastReadAt time.Time `json:"lastReadAt"`
}

// MessageAnchor pins a message to one line of a pull request's diff. Side "new" counts
// lines of the head version, "old" of the merge base.
type MessageAnchor struct {
	FilePath  string `json:"filePath"`
	Line      int    `json:"line"`
	Side      string `json:"side"`
	CommitSha string `json:"commitSha"`
}

type Message struct {
	ID         string         `json:"id"`
	ThreadID   string         `json:"threadId"`
	AuthorID   string         `json:"authorId"`
	AuthorKind ActorKind      `json:"authorKind"`
	Body       string         `json:"body"`
	Anchor     *MessageAnchor `json:"anchor"`
	CreatedAt  time.Time      `json:"createdAt"`
	EditedAt   *time.Time     `json:"editedAt"`
}

// Event is the human-readable narration feed. Events are derived by the server from ops;
// clients never write them directly.
type Event struct {
	ID          string         `json:"id"`
	WorkspaceID string         `json:"workspaceId"`
	ActorID     string         `json:"actorId"`
	ActorKind   ActorKind      `json:"actorKind"`
	Verb        string         `json:"verb"`
	Text        string         `json:"text"`
	TaskID      *string        `json:"taskId"`
	FilePath    *string        `json:"filePath"`
	Payload     map[string]any `json:"payload"`
	CreatedAt   time.Time      `json:"createdAt"`
}

type ReviewDecision struct {
	ID          string             `json:"id"`
	WorkspaceID string             `json:"workspaceId"`
	PrID        *string            `json:"prId"`
	FilePath    *string            `json:"filePath"`
	CommitSha   string             `json:"commitSha"`
	Decision    ReviewDecisionKind `json:"decision"`
	ActorID     string             `json:"actorId"`
	Note        *string            `json:"note"`
	CreatedAt   time.Time          `json:"createdAt"`
}

// DiffstatEntry is one file of an agent run's diffstat.
type DiffstatEntry struct {
	Path      string `json:"path"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
}

// AgentRun is one agent working in a worktree. It is either an agents-table agent
// (AgentID) or a CLI running in a terminal (CLI); at least one is set.
type AgentRun struct {
	ID             string          `json:"id"`
	WorkspaceID    string          `json:"workspaceId"`
	AgentID        *string         `json:"agentId"`
	CLI            *string         `json:"cli"`
	Branch         *string         `json:"branch"`
	StartedBy      *string         `json:"startedBy"`
	ThreadID       *string         `json:"threadId"`
	TaskID         *string         `json:"taskId"`
	Status         AgentRunStatus  `json:"status"`
	WorktreePath   *string         `json:"worktreePath"`
	Error          *string         `json:"error"`
	Diffstat       []DiffstatEntry `json:"diffstat"`
	LastActivityAt *time.Time      `json:"lastActivityAt"`
	StartedAt      *time.Time      `json:"startedAt"`
	FinishedAt     *time.Time      `json:"finishedAt"`
	CreatedAt      time.Time       `json:"createdAt"`
	UpdatedAt      time.Time       `json:"updatedAt"`
}

// SummarySource points at the thing a summary bullet or attention item is about.
type SummarySource struct {
	Type SourceType `json:"type"`
	ID   string     `json:"id"`
}

type SummaryBullet struct {
	Text   string        `json:"text"`
	Source SummarySource `json:"source"`
}

// Summary is an AI status summary of an agent run, a branch or the whole team.
type Summary struct {
	ID          string          `json:"id"`
	WorkspaceID string          `json:"workspaceId"`
	Scope       SummaryScope    `json:"scope"`
	SubjectID   string          `json:"subjectId"`
	Headline    string          `json:"headline"`
	Bullets     []SummaryBullet `json:"bullets"`
	Status      SummaryStatus   `json:"status"`
	InputHash   *string         `json:"inputHash"`
	SourceSeq   int64           `json:"sourceSeq"`
	DirtyAt     *time.Time      `json:"dirtyAt"`
	Model       *string         `json:"model"`
	TokensIn    int             `json:"tokensIn"`
	TokensOut   int             `json:"tokensOut"`
	Error       *string         `json:"error"`
	GeneratedAt *time.Time      `json:"generatedAt"`
}

// AttentionItem is something that needs a person's attention.
type AttentionItem struct {
	ID          string        `json:"id"`
	WorkspaceID string        `json:"workspaceId"`
	Kind        AttentionKind `json:"kind"`
	Reason      string        `json:"reason"`
	Source      SummarySource `json:"source"`
	Severity    Severity      `json:"severity"`
	CreatedAt   time.Time     `json:"createdAt"`
	ResolvedAt  *time.Time    `json:"resolvedAt"`
}

// Presence is ephemeral: it lives in the WS hub's memory with a TTL and is never written
// to the oplog or Postgres.
type Presence struct {
	WorkspaceID   string        `json:"workspaceId"`
	ActorID       string        `json:"actorId"`
	ActorKind     ActorKind     `json:"actorKind"`
	State         PresenceState `json:"state"`
	Activity      string        `json:"activity"`
	Progress      *int          `json:"progress"`
	CurrentTaskID *string       `json:"currentTaskId"`
	FilePath      *string       `json:"filePath"`
	// Worktrees are the user's worktrees on their device, while they are connected.
	Worktrees []PresenceWorktree `json:"worktrees,omitempty"`
	UpdatedAt time.Time          `json:"updatedAt"`
	ExpiresAt time.Time          `json:"expiresAt"`
}

// PresenceWorktree is one worktree in a presence entry. Working means an agent runs in it; Waiting, that its agents wait for input and none is working.
type PresenceWorktree struct {
	Name    string  `json:"name"`
	Branch  string  `json:"branch"`
	TaskID  *string `json:"taskId,omitempty"`
	Working bool    `json:"working"`
	Waiting bool    `json:"waiting"`
}

// Ptr is a convenience for the many nullable columns in this model.
func Ptr[T any](v T) *T { return &v }

// Deref returns the pointed-to value or the zero value.
func Deref[T any](p *T) T {
	if p == nil {
		var zero T
		return zero
	}
	return *p
}
