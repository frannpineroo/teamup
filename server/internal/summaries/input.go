package summaries

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

// Everything the model sees is assembled in this file, and this is the only place that
// looks at SendCode. People are named by display name, never by email.

const (
	maxInputOps      = 200
	maxDiffstatFiles = 200
	maxPatchBytes    = 20 * 1024
	opsPageSize      = 500
)

// ErrUnknownSubject is returned when the agent run or branch of a summary does not exist.
var ErrUnknownSubject = errors.New("summaries: unknown subject")

// --- relevant ops ---------------------------------------------------------------------

// OpIndex maps op entities to the agent and branch summaries they affect, following the
// spec's "Desactualizado" table. Build it from the current facts; Keys learns from the
// ops it reads (a checklist.add, message.create, pr.create or agent.run.start), so later
// ops on the same entities resolve too. Task threads are known only from the facts, which
// hold no private thread: message ops in a private thread, or one made private later,
// resolve to nothing.
type OpIndex struct {
	taskBranch    map[string]string // task id -> branch
	checklistTask map[string]string // checklist item id -> task id
	threadTask    map[string]string // task thread id -> task id
	messageThread map[string]string // message id -> thread id
	prBranch      map[string]string // pull request id -> branch
	runBranch     map[string]string // agent run id -> branch
}

func NewOpIndex(f *store.SummaryFacts, runs []domain.AgentRun) *OpIndex {
	x := &OpIndex{
		taskBranch: map[string]string{}, checklistTask: map[string]string{}, threadTask: map[string]string{},
		messageThread: map[string]string{}, prBranch: map[string]string{}, runBranch: map[string]string{},
	}
	for _, t := range f.Tasks {
		if b := domain.Deref(t.Branch); b != "" {
			x.taskBranch[t.ID] = b
		}
	}
	for _, c := range f.ChecklistItems {
		x.checklistTask[c.ID] = c.TaskID
	}
	for _, th := range f.TaskThreads {
		if th.SubjectID != nil {
			x.threadTask[th.ID] = *th.SubjectID
		}
	}
	for _, m := range f.TaskMessages {
		x.messageThread[m.ID] = m.ThreadID
	}
	for _, pr := range f.PullRequests {
		x.prBranch[pr.ID] = pr.Branch
	}
	for _, r := range runs {
		if b := domain.Deref(r.Branch); b != "" {
			x.runBranch[r.ID] = b
		}
	}
	return x
}

// AffectedKeys returns the agent and branch summaries that ops affect, without
// duplicates, in order of first appearance. Ops are read in order.
func AffectedKeys(f *store.SummaryFacts, runs []domain.AgentRun, ops []domain.Op) []store.SummaryKey {
	x := NewOpIndex(f, runs)
	var out []store.SummaryKey
	seen := map[store.SummaryKey]bool{}
	for _, op := range ops {
		for _, k := range x.Keys(op) {
			if !seen[k] {
				seen[k] = true
				out = append(out, k)
			}
		}
	}
	return out
}

// Keys returns the summaries one op affects and records what the op teaches the index.
func (x *OpIndex) Keys(op domain.Op) []store.SummaryKey {
	var p struct {
		Branch   *string `json:"branch"`
		TaskID   string  `json:"taskId"`
		ThreadID string  `json:"threadId"`
		PrID     string  `json:"prId"`
	}
	_ = json.Unmarshal(op.Payload, &p) // a malformed payload simply resolves nothing
	id := op.EntityID
	var keys []store.SummaryKey
	branch := func(b string) {
		if b != "" {
			keys = append(keys, store.SummaryKey{Scope: domain.SummaryScopeBranch, SubjectID: b})
		}
	}

	switch op.Op {
	case domain.OpAgentRunStart, domain.OpAgentRunUpdate:
		if b := domain.Deref(p.Branch); op.Op == domain.OpAgentRunStart && b != "" {
			x.runBranch[id] = b
		}
		keys = append(keys, store.SummaryKey{Scope: domain.SummaryScopeAgent, SubjectID: id})
		branch(x.runBranch[id])
	case domain.OpTaskCreate:
		if b := domain.Deref(p.Branch); b != "" {
			x.taskBranch[id] = b
		}
		branch(x.taskBranch[id])
	case domain.OpTaskUpdate:
		before := x.taskBranch[id]
		branch(before)
		if p.Branch != nil {
			if *p.Branch == "" {
				delete(x.taskBranch, id)
			} else {
				x.taskBranch[id] = *p.Branch
			}
			if *p.Branch != before {
				branch(*p.Branch)
			}
		}
	case domain.OpTaskAssign, domain.OpTaskUnassign, domain.OpTaskFileAdd, domain.OpTaskFileRemove,
		domain.OpTaskLabelAdd, domain.OpTaskLabelRemove:
		branch(x.taskBranch[id])
	case domain.OpChecklistAdd:
		x.checklistTask[id] = p.TaskID
		branch(x.taskBranch[p.TaskID])
	case domain.OpChecklistUpdate, domain.OpChecklistRemove:
		branch(x.taskBranch[x.checklistTask[id]])
	case domain.OpMessageCreate:
		x.messageThread[id] = p.ThreadID
		branch(x.taskBranch[x.threadTask[p.ThreadID]])
	case domain.OpMessageUpdate:
		branch(x.taskBranch[x.threadTask[x.messageThread[id]]])
	case domain.OpPrCreate:
		if b := domain.Deref(p.Branch); b != "" {
			x.prBranch[id] = b
		}
		branch(x.prBranch[id])
	case domain.OpPrUpdate:
		branch(x.prBranch[id])
	case domain.OpReviewDecide:
		branch(x.prBranch[p.PrID])
	case domain.OpGitPush:
		branch(id)
	}
	return keys
}

// --- model input ------------------------------------------------------------------------

type prevSummary struct {
	Headline string                 `json:"headline"`
	Bullets  []domain.SummaryBullet `json:"bullets"`
}

type inputOp struct {
	Seq      int64           `json:"seq"`
	Op       domain.OpKind   `json:"op"`
	EntityID string          `json:"entityId"`
	Actor    string          `json:"actor,omitempty"`
	At       time.Time       `json:"at"`
	Payload  json.RawMessage `json:"payload,omitempty"`
}

// subjectInput is the input of an agent or branch summary.
type subjectInput struct {
	Scope    domain.SummaryScope `json:"scope"`
	Subject  string              `json:"subject"`
	Now      time.Time           `json:"now"`
	Previous *prevSummary        `json:"previous,omitempty"`
	Ops      []inputOp           `json:"ops"`
	Facts    json.RawMessage     `json:"facts"`
}

type childSummary struct {
	Scope     domain.SummaryScope    `json:"scope"`
	SubjectID string                 `json:"subjectId"`
	Headline  string                 `json:"headline"`
	Bullets   []domain.SummaryBullet `json:"bullets"`
}

// teamInput is the input of the team summary: child summaries and signals only.
type teamInput struct {
	Scope     domain.SummaryScope `json:"scope"`
	Subject   string              `json:"subject"`
	Now       time.Time           `json:"now"`
	Summaries []childSummary      `json:"summaries"`
	Signals   []Signal            `json:"signals"`
}

type runFacts struct {
	ID             string                 `json:"id"`
	CLI            string                 `json:"cli,omitempty"`
	Agent          string                 `json:"agent,omitempty"`
	Status         domain.AgentRunStatus  `json:"status"`
	Branch         string                 `json:"branch,omitempty"`
	StartedBy      string                 `json:"startedBy,omitempty"`
	TaskID         string                 `json:"taskId,omitempty"`
	TaskTitle      string                 `json:"taskTitle,omitempty"`
	TaskStatus     domain.TaskStatus      `json:"taskStatus,omitempty"`
	Error          string                 `json:"error,omitempty"`
	Diffstat       []domain.DiffstatEntry `json:"diffstat,omitempty"`
	StartedAt      *time.Time             `json:"startedAt,omitempty"`
	LastActivityAt *time.Time             `json:"lastActivityAt,omitempty"`
	FinishedAt     *time.Time             `json:"finishedAt,omitempty"`
}

type checkFacts struct {
	Text string `json:"text"`
	Done bool   `json:"done"`
}

type taskFacts struct {
	ID        string              `json:"id"`
	Seq       int                 `json:"seq"`
	Title     string              `json:"title"`
	Status    domain.TaskStatus   `json:"status"`
	Progress  int                 `json:"progress"`
	Priority  domain.TaskPriority `json:"priority"`
	Checklist []checkFacts        `json:"checklist,omitempty"`
}

type reviewFacts struct {
	Decision domain.ReviewDecisionKind `json:"decision"`
	Reviewer string                    `json:"reviewer,omitempty"`
	Note     string                    `json:"note,omitempty"`
	At       time.Time                 `json:"at"`
}

type prFacts struct {
	ID      string         `json:"id"`
	Number  int            `json:"number"`
	Title   string         `json:"title"`
	State   domain.PrState `json:"state"`
	Base    string         `json:"base"`
	Author  string         `json:"author,omitempty"`
	Reviews []reviewFacts  `json:"reviews,omitempty"`
}

type agentFacts struct {
	Run     runFacts `json:"run"`
	Signals []Signal `json:"signals"`
}

type branchFacts struct {
	Branch       string      `json:"branch"`
	Tasks        []taskFacts `json:"tasks"`
	PullRequests []prFacts   `json:"pullRequests"`
	Runs         []runFacts  `json:"runs"`
	Signals      []Signal    `json:"signals"`
}

// built is a ready model input. hash covers the facts and the last relevant seq, never
// the generation time.
type built struct {
	body    json.RawMessage
	hash    string
	lastSeq int64
}

// builder holds one regeneration's reads.
type builder struct {
	st       store.Store
	ws       string
	sendCode bool
	now      time.Time
	facts    *store.SummaryFacts
	runs     []domain.AgentRun
	signals  []Signal
	names    map[string]string
}

func newBuilder(ctx context.Context, st store.Store, ws string, sendCode bool, now time.Time) (*builder, error) {
	runs, err := st.ListAgentRuns(ctx, ws)
	if err != nil {
		return nil, err
	}
	f, err := st.SummaryFacts(ctx, ws)
	if err != nil {
		return nil, err
	}
	return &builder{st: st, ws: ws, sendCode: sendCode, now: now, facts: f, runs: runs,
		signals: signalsFrom(runs, f, now), names: map[string]string{}}, nil
}

// name is an actor's display name, "" when unknown. Never an email.
func (b *builder) name(ctx context.Context, id string, kind domain.ActorKind) string {
	if id == "" {
		return ""
	}
	k := string(kind) + "|" + id
	if n, ok := b.names[k]; ok {
		return n
	}
	var n string
	if kind == domain.ActorAgent {
		if a, err := b.st.GetAgent(ctx, id); err == nil {
			n = a.Name
		}
	} else if u, err := b.st.GetUser(ctx, id); err == nil {
		n = u.Name
	}
	b.names[k] = n
	return n
}

func (b *builder) task(id string) *domain.Task {
	for i := range b.facts.Tasks {
		if b.facts.Tasks[i].ID == id {
			return &b.facts.Tasks[i]
		}
	}
	return nil
}

func (b *builder) runFacts(ctx context.Context, r domain.AgentRun) runFacts {
	rf := runFacts{ID: r.ID, CLI: domain.Deref(r.CLI), Status: r.Status, Branch: domain.Deref(r.Branch),
		StartedBy: b.name(ctx, domain.Deref(r.StartedBy), domain.ActorUser), Error: domain.Deref(r.Error),
		StartedAt: r.StartedAt, LastActivityAt: r.LastActivityAt, FinishedAt: r.FinishedAt}
	if r.AgentID != nil {
		rf.Agent = b.name(ctx, *r.AgentID, domain.ActorAgent)
	}
	if t := b.task(domain.Deref(r.TaskID)); t != nil {
		rf.TaskID, rf.TaskTitle, rf.TaskStatus = t.ID, t.Title, t.Status
	}
	rf.Diffstat = r.Diffstat
	if len(rf.Diffstat) > maxDiffstatFiles {
		rf.Diffstat = rf.Diffstat[:maxDiffstatFiles]
	}
	return rf
}

func (b *builder) signalsFor(match func(domain.SummarySource) bool) []Signal {
	out := []Signal{}
	for _, s := range b.signals {
		if match(s.Source) {
			out = append(out, s)
		}
	}
	return out
}

// subject builds the input of an agent or branch summary: the previous summary, the
// subject's ops after prev.SourceSeq (the last maxInputOps) and its current facts.
func (b *builder) subject(ctx context.Context, key store.SummaryKey, prev *domain.Summary) (*built, error) {
	var facts any
	switch key.Scope {
	case domain.SummaryScopeAgent:
		var run *domain.AgentRun
		for i := range b.runs {
			if b.runs[i].ID == key.SubjectID {
				run = &b.runs[i]
			}
		}
		if run == nil {
			return nil, fmt.Errorf("%w: agent run %q", ErrUnknownSubject, key.SubjectID)
		}
		facts = agentFacts{Run: b.runFacts(ctx, *run), Signals: b.signalsFor(func(s domain.SummarySource) bool {
			return s.Type == domain.SourceAgentRun && s.ID == run.ID
		})}
	case domain.SummaryScopeBranch:
		bf, ok := b.branchFacts(ctx, key.SubjectID)
		if !ok {
			return nil, fmt.Errorf("%w: branch %q", ErrUnknownSubject, key.SubjectID)
		}
		facts = bf
	default:
		return nil, fmt.Errorf("summaries: scope %q has no subject input", key.Scope)
	}

	var since int64
	in := subjectInput{Scope: key.Scope, Subject: key.SubjectID, Now: b.now, Ops: []inputOp{}}
	if prev != nil {
		since = prev.SourceSeq
		if prev.GeneratedAt != nil {
			in.Previous = &prevSummary{Headline: prev.Headline, Bullets: prev.Bullets}
		}
	}
	ops, lastSeq, err := b.relevantOps(ctx, key, since)
	if err != nil {
		return nil, err
	}
	for _, op := range ops {
		in.Ops = append(in.Ops, inputOp{Seq: op.Seq, Op: op.Op, EntityID: op.EntityID,
			Actor: b.name(ctx, op.ActorID, op.ActorKind), At: op.At, Payload: b.payload(op)})
	}
	factsJSON, err := canonical(facts)
	if err != nil {
		return nil, err
	}
	in.Facts = factsJSON
	hash, err := hashOf(map[string]any{"facts": facts, "seq": lastSeq})
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(in)
	if err != nil {
		return nil, err
	}
	return &built{body: body, hash: hash, lastSeq: lastSeq}, nil
}

func (b *builder) branchFacts(ctx context.Context, branch string) (branchFacts, bool) {
	bf := branchFacts{Branch: branch, Tasks: []taskFacts{}, PullRequests: []prFacts{}, Runs: []runFacts{}}
	tasks, prs, runs := map[string]bool{}, map[string]bool{}, map[string]bool{}
	for _, t := range b.facts.Tasks {
		if domain.Deref(t.Branch) != branch {
			continue
		}
		tasks[t.ID] = true
		tf := taskFacts{ID: t.ID, Seq: t.Seq, Title: t.Title, Status: t.Status, Progress: t.Progress, Priority: t.Priority}
		for _, c := range b.facts.ChecklistItems {
			if c.TaskID == t.ID {
				tf.Checklist = append(tf.Checklist, checkFacts{Text: c.Text, Done: c.Done})
			}
		}
		bf.Tasks = append(bf.Tasks, tf)
	}
	for _, pr := range b.facts.PullRequests {
		if pr.Branch != branch {
			continue
		}
		prs[pr.ID] = true
		pf := prFacts{ID: pr.ID, Number: pr.Number, Title: pr.Title, State: pr.State, Base: pr.Base,
			Author: b.name(ctx, pr.AuthorID, domain.ActorUser)}
		for _, d := range b.facts.ReviewDecisions {
			if domain.Deref(d.PrID) == pr.ID {
				pf.Reviews = append(pf.Reviews, reviewFacts{Decision: d.Decision, Reviewer: b.name(ctx, d.ActorID, domain.ActorUser),
					Note: domain.Deref(d.Note), At: d.CreatedAt})
			}
		}
		bf.PullRequests = append(bf.PullRequests, pf)
	}
	for _, r := range b.runs {
		if domain.Deref(r.Branch) == branch {
			runs[r.ID] = true
			bf.Runs = append(bf.Runs, b.runFacts(ctx, r))
		}
	}
	if len(tasks)+len(prs)+len(runs) == 0 {
		return bf, false
	}
	bf.Signals = b.signalsFor(func(s domain.SummarySource) bool {
		switch s.Type {
		case domain.SourceTask:
			return tasks[s.ID]
		case domain.SourcePr:
			return prs[s.ID]
		case domain.SourceAgentRun:
			return runs[s.ID]
		}
		return false
	})
	return bf, true
}

// relevantOps reads the oplog after since and keeps the last maxInputOps ops relevant to
// key. lastSeq is the highest relevant seq, or since when there is none.
func (b *builder) relevantOps(ctx context.Context, key store.SummaryKey, since int64) ([]domain.Op, int64, error) {
	x := NewOpIndex(b.facts, b.runs)
	ring := newOpRing(maxInputOps)
	lastSeq, cursor := since, since
	for {
		page, more, err := b.st.ListOps(ctx, b.ws, cursor, opsPageSize)
		if err != nil {
			return nil, 0, err
		}
		for _, op := range page {
			cursor = op.Seq
			for _, k := range x.Keys(op) {
				if k == key {
					ring.add(op)
					lastSeq = op.Seq
					break
				}
			}
		}
		if !more || len(page) == 0 {
			break
		}
	}
	return ring.ops(), lastSeq, nil
}

// opRing keeps the last cap ops added, so scanning a long oplog holds at most cap ops.
type opRing struct {
	buf  []domain.Op
	next int // index the next op goes to once buf is full
}

func newOpRing(n int) *opRing { return &opRing{buf: make([]domain.Op, 0, n)} }

func (r *opRing) add(op domain.Op) {
	if len(r.buf) < cap(r.buf) {
		r.buf = append(r.buf, op)
		return
	}
	r.buf[r.next] = op
	r.next = (r.next + 1) % len(r.buf)
}

// ops returns the kept ops, oldest first.
func (r *opRing) ops() []domain.Op {
	out := make([]domain.Op, 0, len(r.buf))
	out = append(out, r.buf[r.next:]...)
	return append(out, r.buf[:r.next]...)
}

// payload is what of an op's payload reaches the model. An agent run's patch is code:
// it goes only with SendCode, trimmed to maxPatchBytes.
func (b *builder) payload(op domain.Op) json.RawMessage {
	if op.Op != domain.OpAgentRunUpdate {
		return op.Payload
	}
	var m map[string]any
	if err := json.Unmarshal(op.Payload, &m); err != nil {
		return nil
	}
	patch, _ := m["patch"].(string)
	delete(m, "patch")
	if b.sendCode && patch != "" {
		if len(patch) > maxPatchBytes {
			patch = strings.ToValidUTF8(patch[:maxPatchBytes], "")
		}
		m["patch"] = patch
	}
	out, err := json.Marshal(m)
	if err != nil {
		return nil
	}
	return out
}

// team builds the team input from the generated agent and branch summaries of current
// subjects and the signals. It returns nil when there is neither.
func (b *builder) team(ctx context.Context) (*built, error) {
	all, err := b.st.ListSummaries(ctx, b.ws)
	if err != nil {
		return nil, err
	}
	in := teamInput{Scope: domain.SummaryScopeTeam, Subject: b.ws, Now: b.now, Summaries: []childSummary{}, Signals: b.signals}
	if in.Signals == nil {
		in.Signals = []Signal{}
	}
	current := Current(b.runs, b.facts, b.now)
	for _, s := range all {
		if (s.Scope == domain.SummaryScopeAgent || s.Scope == domain.SummaryScopeBranch) && s.GeneratedAt != nil &&
			current.Has(store.SummaryKey{Scope: s.Scope, SubjectID: s.SubjectID}) {
			in.Summaries = append(in.Summaries, childSummary{Scope: s.Scope, SubjectID: s.SubjectID, Headline: s.Headline, Bullets: s.Bullets})
		}
	}
	if len(in.Summaries) == 0 && len(in.Signals) == 0 {
		return nil, nil
	}
	hash, err := hashOf(map[string]any{"summaries": in.Summaries, "signals": in.Signals})
	if err != nil {
		return nil, err
	}
	body, err := json.Marshal(in)
	if err != nil {
		return nil, err
	}
	return &built{body: body, hash: hash}, nil
}

// canonical is v as JSON with object keys sorted at every level.
func canonical(v any) (json.RawMessage, error) {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil, err
	}
	dec := json.NewDecoder(strings.NewReader(string(raw)))
	dec.UseNumber()
	var generic any
	if err := dec.Decode(&generic); err != nil {
		return nil, err
	}
	return json.Marshal(generic) // maps marshal with sorted keys
}

func hashOf(v any) (string, error) {
	c, err := canonical(v)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(c)
	return hex.EncodeToString(sum[:]), nil
}
