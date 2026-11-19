// Package domain holds the entity model described by shared/entities.md.
//
// Every struct here is the authoritative Go mirror of that document: JSON tags are
// camelCase (wire format), while the SQL columns in server/migrations use snake_case.
package domain

// ActorKind distinguishes a human user from an agent. Assignees, message authors and
// presence entries are polymorphic over it.
type ActorKind string

const (
	ActorUser  ActorKind = "user"
	ActorAgent ActorKind = "agent"
)

func (k ActorKind) Valid() bool { return k == ActorUser || k == ActorAgent }

// OrgRole is used for both org and workspace memberships.
type OrgRole string

const (
	RoleOwner  OrgRole = "owner"
	RoleAdmin  OrgRole = "admin"
	RoleMember OrgRole = "member"
	RoleGuest  OrgRole = "guest"
)

func (r OrgRole) Valid() bool {
	switch r {
	case RoleOwner, RoleAdmin, RoleMember, RoleGuest:
		return true
	}
	return false
}

// CanAdmin reports whether the role may administer the org (invite, create agents).
func (r OrgRole) CanAdmin() bool { return r == RoleOwner || r == RoleAdmin }

// CanWrite reports whether the role may mutate workspace data. Guests are read-only.
func (r OrgRole) CanWrite() bool { return r == RoleOwner || r == RoleAdmin || r == RoleMember }

type LicenseKind string

const (
	LicenseStandard   LicenseKind = "standard"
	LicenseEnterprise LicenseKind = "enterprise"
)

func (l LicenseKind) Valid() bool { return l == LicenseStandard || l == LicenseEnterprise }

type PresenceState string

const (
	PresenceActive  PresenceState = "active"
	PresenceAway    PresenceState = "away"
	PresenceIdle    PresenceState = "idle"
	PresenceWorking PresenceState = "working"
	PresencePaused  PresenceState = "paused"
	PresenceReview  PresenceState = "review"
)

func (p PresenceState) Valid() bool {
	switch p {
	case PresenceActive, PresenceAway, PresenceIdle, PresenceWorking, PresencePaused, PresenceReview:
		return true
	}
	return false
}

type TaskStatus string

const (
	TaskBacklog    TaskStatus = "backlog"
	TaskInProgress TaskStatus = "in_progress"
	TaskReview     TaskStatus = "review"
	TaskCompleted  TaskStatus = "completed"
)

func (s TaskStatus) Valid() bool {
	switch s {
	case TaskBacklog, TaskInProgress, TaskReview, TaskCompleted:
		return true
	}
	return false
}

type TaskPriority string

const (
	PriorityNone   TaskPriority = "none"
	PriorityLow    TaskPriority = "low"
	PriorityMedium TaskPriority = "medium"
	PriorityHigh   TaskPriority = "high"
	PriorityUrgent TaskPriority = "urgent"
)

func (p TaskPriority) Valid() bool {
	switch p {
	case PriorityNone, PriorityLow, PriorityMedium, PriorityHigh, PriorityUrgent:
		return true
	}
	return false
}

// LabelColor is one of the theme's label tokens; free hex is not accepted.
type LabelColor string

const (
	LabelGray   LabelColor = "gray"
	LabelRed    LabelColor = "red"
	LabelOrange LabelColor = "orange"
	LabelYellow LabelColor = "yellow"
	LabelGreen  LabelColor = "green"
	LabelBlue   LabelColor = "blue"
	LabelPurple LabelColor = "purple"
	LabelPink   LabelColor = "pink"
)

// LabelColors is the enum in order; a new label without a color takes the next one.
var LabelColors = []LabelColor{LabelGray, LabelRed, LabelOrange, LabelYellow, LabelGreen, LabelBlue, LabelPurple, LabelPink}

func (c LabelColor) Valid() bool {
	for _, candidate := range LabelColors {
		if candidate == c {
			return true
		}
	}
	return false
}

type TestStatus string

const (
	TestPass    TestStatus = "pass"
	TestFail    TestStatus = "fail"
	TestRunning TestStatus = "running"
	TestQueued  TestStatus = "queued"
)

func (s TestStatus) Valid() bool {
	switch s {
	case TestPass, TestFail, TestRunning, TestQueued:
		return true
	}
	return false
}

type ThreadKind string

const (
	ThreadProject ThreadKind = "project"
	ThreadTask    ThreadKind = "task"
	ThreadFile    ThreadKind = "file"
	ThreadMember  ThreadKind = "member"
	ThreadChat    ThreadKind = "chat"
)

func (k ThreadKind) Valid() bool {
	switch k {
	case ThreadProject, ThreadTask, ThreadFile, ThreadMember, ThreadChat:
		return true
	}
	return false
}

type ThreadVisibility string

const (
	VisibilityPrivate ThreadVisibility = "private"
	VisibilityTeam    ThreadVisibility = "team"
	VisibilityOrg     ThreadVisibility = "org"
)

func (v ThreadVisibility) Valid() bool {
	switch v {
	case VisibilityPrivate, VisibilityTeam, VisibilityOrg:
		return true
	}
	return false
}

type ThreadRole string

const (
	ThreadRoleOwner   ThreadRole = "owner"
	ThreadRoleWatcher ThreadRole = "watcher"
)

func (r ThreadRole) Valid() bool { return r == ThreadRoleOwner || r == ThreadRoleWatcher }

type ContextKind string

const (
	ContextFile ContextKind = "file"
	ContextMCP  ContextKind = "mcp"
)

func (k ContextKind) Valid() bool { return k == ContextFile || k == ContextMCP }

type ReviewDecisionKind string

const (
	ReviewAccepted ReviewDecisionKind = "accepted"
	ReviewRejected ReviewDecisionKind = "rejected"
)

func (d ReviewDecisionKind) Valid() bool { return d == ReviewAccepted || d == ReviewRejected }

type PrState string

const (
	PrOpen   PrState = "open"
	PrDraft  PrState = "draft"
	PrMerged PrState = "merged"
	PrClosed PrState = "closed"
)

func (s PrState) Valid() bool { return s == PrOpen || s == PrDraft || s == PrMerged || s == PrClosed }

type AgentRunStatus string

const (
	RunQueued    AgentRunStatus = "queued"
	RunRunning   AgentRunStatus = "running"
	RunPaused    AgentRunStatus = "paused"
	RunSucceeded AgentRunStatus = "succeeded"
	RunFailed    AgentRunStatus = "failed"
	RunCancelled AgentRunStatus = "cancelled"
)

func (s AgentRunStatus) Valid() bool {
	switch s {
	case RunQueued, RunRunning, RunPaused, RunSucceeded, RunFailed, RunCancelled:
		return true
	}
	return false
}

// Provider identifies a sign-in method: an OAuth provider of the auth broker, or email.
type Provider string

const (
	ProviderGitHub Provider = "github"
	ProviderGoogle Provider = "google"
	ProviderEmail  Provider = "email"
)

func (p Provider) Valid() bool {
	return p == ProviderGitHub || p == ProviderGoogle || p == ProviderEmail
}

// SummaryScope is what a summary describes.
type SummaryScope string

const (
	SummaryScopeAgent  SummaryScope = "agent"
	SummaryScopeBranch SummaryScope = "branch"
	SummaryScopeTeam   SummaryScope = "team"
)

func (v SummaryScope) Valid() bool {
	switch v {
	case SummaryScopeAgent, SummaryScopeBranch, SummaryScopeTeam:
		return true
	}
	return false
}

// SummaryStatus is the freshness of a summary.
type SummaryStatus string

const (
	SummaryFresh  SummaryStatus = "fresh"
	SummaryStale  SummaryStatus = "stale"
	SummaryFailed SummaryStatus = "failed"
)

func (v SummaryStatus) Valid() bool {
	switch v {
	case SummaryFresh, SummaryStale, SummaryFailed:
		return true
	}
	return false
}

// AttentionKind is why an attention item was raised.
type AttentionKind string

const (
	AttentionAgentWaiting AttentionKind = "agent_waiting"
	AttentionAgentBlocked AttentionKind = "agent_blocked"
	AttentionPrUnreviewed AttentionKind = "pr_unreviewed"
	AttentionTaskStalled  AttentionKind = "task_stalled"
)

func (v AttentionKind) Valid() bool {
	switch v {
	case AttentionAgentWaiting, AttentionAgentBlocked, AttentionPrUnreviewed, AttentionTaskStalled:
		return true
	}
	return false
}

// Severity ranks attention items.
type Severity string

const (
	SeverityLow    Severity = "low"
	SeverityMedium Severity = "medium"
	SeverityHigh   Severity = "high"
)

func (v Severity) Valid() bool {
	switch v {
	case SeverityLow, SeverityMedium, SeverityHigh:
		return true
	}
	return false
}

// SourceType is the kind of entity a summary bullet or attention item cites.
type SourceType string

const (
	SourceAgentRun SourceType = "agent_run"
	SourceBranch   SourceType = "branch"
	SourcePr       SourceType = "pr"
	SourceMessage  SourceType = "message"
	SourceTask     SourceType = "task"
)

func (v SourceType) Valid() bool {
	switch v {
	case SourceAgentRun, SourceBranch, SourcePr, SourceMessage, SourceTask:
		return true
	}
	return false
}
