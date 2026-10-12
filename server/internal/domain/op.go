package domain

import (
	"encoding/json"
	"time"
)

// OpKind is the op vocabulary from shared/api.md. An op is the unit of both mutation and
// replication: the same values travel over POST /mutations and the WebSocket channel.
type OpKind string

const (
	OpTaskCreate     OpKind = "task.create"
	OpTaskUpdate     OpKind = "task.update"
	OpTaskAssign     OpKind = "task.assign"
	OpTaskUnassign   OpKind = "task.unassign"
	OpTaskFileAdd    OpKind = "task.file.add"
	OpTaskFileRemove OpKind = "task.file.remove"

	OpTaskLabelAdd    OpKind = "task.label.add"
	OpTaskLabelRemove OpKind = "task.label.remove"

	OpLabelCreate OpKind = "label.create"
	OpLabelUpdate OpKind = "label.update"
	OpLabelDelete OpKind = "label.delete"

	OpChecklistAdd    OpKind = "checklist.add"
	OpChecklistUpdate OpKind = "checklist.update"
	OpChecklistRemove OpKind = "checklist.remove"

	OpThreadCreate            OpKind = "thread.create"
	OpThreadUpdate            OpKind = "thread.update"
	OpThreadParticipantAdd    OpKind = "thread.participant.add"
	OpThreadParticipantRemove OpKind = "thread.participant.remove"
	OpThreadContextAdd        OpKind = "thread.context.add"
	OpThreadContextRemove     OpKind = "thread.context.remove"
	OpThreadConfigUpdate      OpKind = "thread.config.update"
	OpThreadRead              OpKind = "thread.read"
	OpThreadTransfer          OpKind = "thread.transfer"
	OpThreadDelete            OpKind = "thread.delete"

	OpMessageCreate OpKind = "message.create"
	OpMessageUpdate OpKind = "message.update"

	OpReviewDecide OpKind = "review.decide"
	OpPrCreate     OpKind = "pr.create"
	OpPrUpdate     OpKind = "pr.update"

	OpAgentRunStart  OpKind = "agent.run.start"
	OpAgentRunUpdate OpKind = "agent.run.update"

	OpGitPush OpKind = "git.push"
)

// AllOpKinds is the complete vocabulary, used for validation and by tests that assert
// every op is implemented.
var AllOpKinds = []OpKind{
	OpTaskCreate, OpTaskUpdate, OpTaskAssign, OpTaskUnassign, OpTaskFileAdd, OpTaskFileRemove,
	OpTaskLabelAdd, OpTaskLabelRemove,
	OpChecklistAdd, OpChecklistUpdate, OpChecklistRemove,
	OpLabelCreate, OpLabelUpdate, OpLabelDelete,
	OpThreadCreate, OpThreadUpdate, OpThreadParticipantAdd, OpThreadParticipantRemove,
	OpThreadContextAdd, OpThreadContextRemove, OpThreadConfigUpdate, OpThreadRead,
	OpThreadTransfer, OpThreadDelete,
	OpMessageCreate, OpMessageUpdate,
	OpReviewDecide,
	OpPrCreate, OpPrUpdate,
	OpAgentRunStart, OpAgentRunUpdate,
	OpGitPush,
}

func (k OpKind) Valid() bool {
	for _, candidate := range AllOpKinds {
		if candidate == k {
			return true
		}
	}
	return false
}

// EntityType is the entity an op targets. It is derived server-side from the op kind so a
// client cannot mislabel a mutation.
func (k OpKind) EntityType() string {
	switch k {
	case OpTaskCreate, OpTaskUpdate, OpTaskAssign, OpTaskUnassign, OpTaskFileAdd, OpTaskFileRemove,
		OpTaskLabelAdd, OpTaskLabelRemove:
		return "task"
	case OpLabelCreate, OpLabelUpdate, OpLabelDelete:
		return "label"
	case OpChecklistAdd, OpChecklistUpdate, OpChecklistRemove:
		return "checklistItem"
	case OpThreadCreate, OpThreadUpdate, OpThreadParticipantAdd, OpThreadParticipantRemove,
		OpThreadContextAdd, OpThreadContextRemove, OpThreadConfigUpdate, OpThreadRead,
		OpThreadTransfer, OpThreadDelete:
		return "thread"
	case OpMessageCreate, OpMessageUpdate:
		return "message"
	case OpReviewDecide:
		return "reviewDecision"
	case OpPrCreate, OpPrUpdate:
		return "pullRequest"
	case OpAgentRunStart, OpAgentRunUpdate:
		return "agentRun"
	case OpGitPush:
		return "branch"
	}
	return ""
}

// Op is a submitted or replicated mutation. `ID` is client-generated and doubles as the
// idempotency key; `Seq` is assigned by the server on apply.
type Op struct {
	ID         string          `json:"id"`
	Seq        int64           `json:"seq,omitempty"`
	Op         OpKind          `json:"op"`
	EntityType string          `json:"entityType"`
	EntityID   string          `json:"entityId"`
	Payload    json.RawMessage `json:"payload"`
	ActorID    string          `json:"actorId"`
	ActorKind  ActorKind       `json:"actorKind"`
	ClientID   *string         `json:"clientId"`
	At         time.Time       `json:"at"`
}

// Snapshot is the full readable state of a workspace for one viewer, already filtered by
// the thread visibility rule.
type Snapshot struct {
	Seq                int64               `json:"seq"`
	Workspace          *Workspace          `json:"workspace"`
	Org                *Organization       `json:"org"`
	Users              []User              `json:"users"`
	Agents             []Agent             `json:"agents"`
	Tasks              []Task              `json:"tasks"`
	TaskAssignees      []TaskAssignee      `json:"taskAssignees"`
	Labels             []Label             `json:"labels"`
	TaskLabels         []TaskLabel         `json:"taskLabels"`
	ChecklistItems     []ChecklistItem     `json:"checklistItems"`
	TaskFiles          []TaskFile          `json:"taskFiles"`
	TaskChanges        []TaskChange        `json:"taskChanges"`
	TaskTests          []TaskTest          `json:"taskTests"`
	PullRequests       []PullRequest       `json:"pullRequests"`
	Threads            []Thread            `json:"threads"`
	ThreadParticipants []ThreadParticipant `json:"threadParticipants"`
	ThreadContexts     []ThreadContext     `json:"threadContexts"`
	ChatConfigs        []ChatConfig        `json:"chatConfigs"`
	Messages           []Message           `json:"messages"`
	ThreadReads        []ThreadRead        `json:"threadReads"`
	Events             []Event             `json:"events"`
	ReviewDecisions    []ReviewDecision    `json:"reviewDecisions"`
	Integrations       []Integration       `json:"integrations"`
}
