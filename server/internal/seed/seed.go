// Package seed loads the development fixture into any store.Store. It is the same
// "Fintech Payments" workspace the frontend MockClient serves
// (frontend/src/client/mock/fixtures), with the same ids, so the browser build looks the
// same against a real server.
package seed

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const (
	OrgID         = "org-fintech"
	WorkspaceID   = "fintech-payments"
	DefaultUserID = "francisco"
)

type fxUser struct {
	id, name, initials string
	role               domain.OrgRole
}

type fxAgent struct {
	id, name, initials, provider, model, label string
}

type fxMessage struct {
	id, author, body string
	ago              time.Duration
}

type fxActivity struct {
	id, actor, text, file, taskID string
	ago                           time.Duration
}

type fxChange struct {
	file, summary        string
	additions, deletions int
}

type fxTest struct {
	name   string
	status domain.TestStatus
}

type fxTask struct {
	id, title, description, branch string
	status                         domain.TaskStatus
	progress                       int
	participants, files, remaining []string
	conversation                   []fxMessage
	activity                       []fxActivity
	changes                        []fxChange
	tests                          []fxTest
}

type fxChat struct {
	id, title, agent, model, branch, owner string
	files                                  []string
	messages                               []fxMessage
}

var users = []fxUser{
	{"francisco", "Francisco", "FP", domain.RoleOwner},
	{"sofia", "Sofía", "SR", domain.RoleAdmin},
	{"martin", "Martín", "ML", domain.RoleMember},
}

var agents = []fxAgent{
	{"backend", "Backend", "B", "Claude", "Opus", ""},
	{"qa", "QA", "Q", "Codex", "GPT-5", ""},
	{"payments", "Claude", "C", "Claude", "Sonnet", "Payments"},
	{"gemini", "Gemini", "G", "Gemini", "2.5 Pro", ""},
}

const m = time.Minute

var tasks = []fxTask{
	{
		id: "task-webhook", title: "Implement Mercado Pago webhook", status: domain.TaskInProgress, progress: 75,
		description:  "Accept Mercado Pago payment notifications, verify the signature, and record the result without creating duplicate payments when the provider retries or times out after a successful charge.",
		participants: []string{"francisco", "payments", "backend"}, branch: "feat/mp-webhooks",
		files:     []string{"src/webhooks/webhook.validator.ts", "src/webhooks/webhook.service.ts", "src/payments/payment.service.ts"},
		remaining: []string{"Finish idempotency on processPayment", "Verify webhook signatures against the live secret", "Ask Sofía to review the retry path"},
		conversation: []fxMessage{
			{"m1", "sofia", "Why are we handling retries here instead of in the queue?", 18 * m},
			{"m2", "francisco", "Because the provider can return a timeout after the transaction has already been created.", 16 * m},
			{"m3", "payments", "I found 3 existing retry handlers in the codebase. I can consolidate them if you want.", 9 * m},
		},
		activity: []fxActivity{
			{"ta1", "francisco", "edited processPayment() in payment.service.ts", "src/payments/payment.service.ts", "", 4 * m},
			{"ta2", "payments", "added signature checks in webhook.validator.ts", "src/webhooks/webhook.validator.ts", "", 7 * m},
			{"ta3", "backend", "opened branch feat/mp-webhooks", "", "", 22 * m},
		},
		changes: []fxChange{
			{"src/webhooks/webhook.validator.ts", "Verify x-signature and reject unsigned payloads", 48, 12},
			{"src/payments/payment.service.ts", "Add idempotencyKey to processPayment", 21, 6},
			{"src/webhooks/webhook.service.ts", "Route approved/rejected notifications", 34, 3},
		},
		tests: []fxTest{{"rejects unsigned payload", domain.TestPass}, {"replays the same notification once", domain.TestRunning}, {"keeps payment after provider timeout", domain.TestQueued}},
	},
	{
		id: "task-tests", title: "Add payment integration tests", status: domain.TaskInProgress, progress: 42,
		description:  "Cover webhook replay, signature failure, and the timeout-after-create case so we can ship the Mercado Pago path without watching logs by hand.",
		participants: []string{"qa", "francisco"}, branch: "feat/mp-webhooks",
		files:     []string{"src/webhooks/webhook.validator.ts", "src/payments/payment.service.ts"},
		remaining: []string{"Add fixture for Mercado Pago signed payload", "Assert no second charge on replay"},
		conversation: []fxMessage{
			{"m4", "qa", "I need a real signed payload fixture. The sandbox secret in .env.example does not match the sample they sent in Slack.", 11 * m},
			{"m5", "francisco", "Use the fixture in the Linear comment on PAY-184. I’ll drop it into testdata/.", 8 * m},
		},
		activity: []fxActivity{{"ta4", "qa", "is running the replay suite", "", "", 3 * m}},
		changes:  []fxChange{{"src/webhooks/webhook.validator.ts", "Export validateSignature for tests", 8, 1}},
		tests:    []fxTest{{"rejects unsigned payload", domain.TestPass}, {"replays the same notification once", domain.TestRunning}, {"fails closed on bad secret", domain.TestFail}},
	},
	{
		id: "task-refactor", title: "Refactor payment service", status: domain.TaskReview, progress: 100,
		description:  "Split charge creation from provider transport so webhook replay and the API share one write path.",
		participants: []string{"sofia", "francisco"}, branch: "refactor/payment-service",
		files:     []string{"src/payments/payment.service.ts", "src/payments/payment.controller.ts", "src/payments/payment.types.ts"},
		remaining: []string{"Address review on error mapping", "Wait for CI"},
		conversation: []fxMessage{
			{"m6", "francisco", "The write path looks right. Can we keep the old PaymentError union for one release?", 40 * m},
			{"m7", "sofia", "Yes — I left a compat export. Review is on the transport split, not the types.", 28 * m},
		},
		activity: []fxActivity{{"ta5", "sofia", "opened PR #248", "", "", 20 * m}},
		changes: []fxChange{
			{"src/payments/payment.service.ts", "Extract ProviderClient from processPayment", 86, 54},
			{"src/payments/payment.types.ts", "Add PaymentError compat export", 12, 0},
		},
		tests: []fxTest{{"maps provider errors", domain.TestPass}, {"controller still returns 402", domain.TestPass}},
	},
	{
		id: "task-auth", title: "Review authentication flow", status: domain.TaskInProgress, progress: 60,
		description:  "Walk the checkout session → payment token path and flag anything that can be reused after a provider timeout.",
		participants: []string{"gemini", "martin"}, branch: "review/auth-timeout",
		files:     []string{"src/auth/auth.service.ts"},
		remaining: []string{"Confirm token TTL against the gateway docs", "Decide if we rotate on timeout"},
		conversation: []fxMessage{
			{"m8", "gemini", "issuePaymentToken() returns the same token when the provider times out. That is safe only if the charge was not created.", 6 * m},
			{"m9", "martin", "Hold that thought — I want Francisco to see this next to the webhook retry work.", 5 * m},
		},
		activity: []fxActivity{{"ta6", "gemini", "flagged token reuse after timeout", "src/auth/auth.service.ts", "", 6 * m}},
		tests:    []fxTest{{"token expires with session", domain.TestQueued}},
	},
	{
		id: "task-api", title: "Update payment API", status: domain.TaskCompleted, progress: 100,
		description:  "Expose idempotency-key on POST /payments and return the original receipt on replay.",
		participants: []string{"martin"}, branch: "feat/payment-idempotency-header",
		files:        []string{"src/payments/payment.controller.ts", "src/payments/payment.types.ts"},
		conversation: []fxMessage{{"m10", "martin", "Merged. Header is Idempotency-Key, 24h window.", 180 * m}},
		activity:     []fxActivity{{"ta7", "martin", "merged PR #241", "", "", 120 * m}},
		changes:      []fxChange{{"src/payments/payment.controller.ts", "Read Idempotency-Key header", 19, 2}},
		tests:        []fxTest{{"replays POST /payments", domain.TestPass}},
	},
	{
		id: "task-notify", title: "Notify Slack on failed capture", status: domain.TaskBacklog,
		description: "Post to #payments-alerts when a capture fails after an approved webhook, with the payment id and provider status.",
		files:       []string{"src/notifications/notification.service.ts"},
		remaining:   []string{"Define the alert payload", "Decide mention policy"},
	},
}

var workspaceEvents = []fxActivity{
	{"e1", "francisco", "is editing payment.service.ts", "src/payments/payment.service.ts", "task-webhook", 4 * time.Second},
	{"e2", "payments", "is implementing webhook validation", "src/webhooks/webhook.validator.ts", "task-webhook", 12 * time.Second},
	{"e3", "sofia", "is reviewing PR #248", "", "task-refactor", 41 * time.Second},
	{"e4", "qa", "is running tests", "", "task-tests", 55 * time.Second},
	{"e5", "martin", "completed “Update payment API”", "", "task-api", 2 * m},
	{"e6", "gemini", "found a potential authentication issue", "src/auth/auth.service.ts", "task-auth", 3 * m},
}

var projectMessages = []fxMessage{
	{"p1", "sofia", "PR #248 is ready when you want a second pass on the transport split.", 25 * m},
	{"p2", "francisco", "Looking at it after the webhook signature check lands.", 21 * m},
}

var chats = []fxChat{
	{id: "chat-webhook", title: "Webhook", agent: "payments", model: "Claude Sonnet", branch: "feat/mp-webhooks", owner: "francisco",
		files: []string{"src/payments/payment.service.ts"},
		messages: []fxMessage{
			{"cw1", "francisco", "Keep retries next to processPayment. Don’t fold the webhook path into the queue yet.", 16 * m},
			{"cw2", "payments", "Understood. I’m adding idempotencyKey on the write and leaving webhook-local retries in place.", 14 * m},
		}},
	{id: "chat-pr248", title: "PR #248", agent: "gemini", model: "Gemini 2.5 Pro", branch: "refactor/payment-service", owner: "sofia",
		files: []string{"src/payments/payment.service.ts"},
		messages: []fxMessage{
			{"cs1", "sofia", "Walk the transport split. Francisco asked to keep PaymentError for one release.", 40 * m},
			{"cs2", "gemini", "Compat export is in. Review is on the write path, not the types. I left a note on the token retry.", 36 * m},
		}},
	{id: "chat-auth", title: "Auth timeout", agent: "gemini", model: "Gemini 2.5 Pro", branch: "review/auth-timeout", owner: "martin",
		files: []string{"src/auth/auth.service.ts"},
		messages: []fxMessage{
			{"cm1", "martin", "issuePaymentToken() returns the same token on retry. Is that safe if the charge already landed?", 90 * m},
			{"cm2", "gemini", "Only if the provider call failed before create. Pair it with webhook idempotency before changing the token helper.", 85 * m},
		}},
}

// fileNotes are the fixture's per-file agent notes, which become messages in file threads.
var fileNotes = []struct{ path, agent, text string }{
	{"src/payments/payment.service.ts", "payments", "I’m modifying this function to make webhook processing idempotent."},
	{"src/webhooks/webhook.validator.ts", "payments", "Signature check is in. Next I’ll reuse payment id as the idempotency key."},
	{"src/auth/auth.service.ts", "gemini", "This returns the same token on retry. Cross-check with webhook idempotency before changing it."},
}

var pullRequests = []struct {
	number        int
	title, author string
	state         domain.PrState
	taskID        string
}{
	{248, "Refactor payment service write path", "sofia", domain.PrOpen, "task-refactor"},
	{251, "Webhook signature + idempotency", "francisco", domain.PrDraft, "task-webhook"},
	{241, "Add Idempotency-Key to payment API", "martin", domain.PrMerged, "task-api"},
}

// Integration kinds are limited to the ones entities.md allows.
var integrations = []struct{ kind, name, detail string }{
	{"github", "GitHub", "payments-api · 2 open"},
	{"linear", "Linear", "8 open"},
	{"slack", "Slack", "#payments"},
}

// Run loads the fixture. It is idempotent: if the fixture org already exists it returns
// without writing anything, so it is safe on every server start.
func Run(ctx context.Context, s store.Store, now time.Time) error {
	now = now.UTC().Truncate(time.Microsecond)
	if _, err := s.GetOrg(ctx, OrgID); err == nil {
		return nil
	} else if !errors.Is(err, store.ErrNotFound) {
		return fmt.Errorf("seed: check org: %w", err)
	}
	ago := func(d time.Duration) time.Time { return now.Add(-d) }

	for _, u := range users {
		err := s.CreateUser(ctx, &domain.User{
			ID: u.id, Email: u.id + "@teamup.dev", Name: u.name, Initials: u.initials,
			Title: domain.Ptr("Developer"), CreatedAt: now, UpdatedAt: now,
		})
		if err != nil {
			return fmt.Errorf("seed: user %s: %w", u.id, err)
		}
	}
	if err := s.CreateOrg(ctx, &domain.Organization{ID: OrgID, Name: "Fintech", Slug: "fintech",
		LicenseKind: domain.LicenseStandard, CreatedAt: now, UpdatedAt: now}); err != nil {
		return fmt.Errorf("seed: org: %w", err)
	}
	if err := s.CreateWorkspace(ctx, &domain.Workspace{ID: WorkspaceID, OrgID: OrgID, Name: "Fintech Payments",
		RepoURL: domain.Ptr("github.com/fintech/payments-api"), DefaultBranch: "main", CreatedAt: now, UpdatedAt: now}); err != nil {
		return fmt.Errorf("seed: workspace: %w", err)
	}
	for _, u := range users {
		if err := s.PutOrgMembership(ctx, &domain.OrgMembership{OrgID: OrgID, UserID: u.id, Role: u.role, CreatedAt: now}); err != nil {
			return fmt.Errorf("seed: org membership %s: %w", u.id, err)
		}
		if err := s.PutWorkspaceMembership(ctx, &domain.WorkspaceMembership{WorkspaceID: WorkspaceID, UserID: u.id, Role: u.role, CreatedAt: now}); err != nil {
			return fmt.Errorf("seed: workspace membership %s: %w", u.id, err)
		}
	}

	agentIDs := map[string]bool{}
	for i, a := range agents {
		agentIDs[a.id] = true
		agent := &domain.Agent{ID: a.id, OrgID: OrgID, Name: a.name, Initials: a.initials, Provider: a.provider,
			Model: a.model, CreatedAt: now.Add(time.Duration(i) * time.Microsecond), UpdatedAt: now}
		if a.label != "" {
			agent.Label = domain.Ptr(a.label)
		}
		if err := s.CreateAgent(ctx, agent); err != nil {
			return fmt.Errorf("seed: agent %s: %w", a.id, err)
		}
	}
	kindOf := func(actorID string) domain.ActorKind {
		if agentIDs[actorID] {
			return domain.ActorAgent
		}
		return domain.ActorUser
	}

	for i, in := range integrations {
		err := s.CreateIntegration(ctx, &domain.Integration{ID: in.kind, OrgID: OrgID, Kind: in.kind, Name: in.name,
			Detail: domain.Ptr(in.detail), Config: map[string]any{}, CreatedAt: now.Add(time.Duration(i) * time.Microsecond), UpdatedAt: now})
		if err != nil {
			return fmt.Errorf("seed: integration %s: %w", in.kind, err)
		}
	}

	return s.Apply(ctx, WorkspaceID, func(ctx context.Context, tx store.Tx) error {
		for i, t := range tasks {
			createdAt, updatedAt := ago(24*time.Hour), ago(24*time.Hour)
			if n := len(t.activity); n > 0 {
				createdAt, updatedAt = ago(t.activity[n-1].ago), ago(t.activity[0].ago)
			}
			createdBy := DefaultUserID
			if len(t.participants) > 0 {
				createdBy = t.participants[0]
			}
			task := &domain.Task{ID: t.id, WorkspaceID: WorkspaceID, Seq: len(tasks) - i, Title: t.title,
				Description: t.description, Status: t.status, Progress: t.progress, CreatedBy: createdBy,
				CreatedAt: createdAt, UpdatedAt: updatedAt}
			if t.branch != "" {
				task.Branch = domain.Ptr(t.branch)
			}
			if err := tx.PutTask(ctx, task); err != nil {
				return fmt.Errorf("seed: task %s: %w", t.id, err)
			}
			for _, actor := range t.participants {
				if err := tx.PutTaskAssignee(ctx, &domain.TaskAssignee{TaskID: t.id, ActorID: actor, ActorKind: kindOf(actor), CreatedAt: createdAt}); err != nil {
					return fmt.Errorf("seed: assignee %s/%s: %w", t.id, actor, err)
				}
			}
			for pos, text := range t.remaining {
				item := &domain.ChecklistItem{ID: fmt.Sprintf("%s-c%d", t.id, pos), TaskID: t.id, Text: text, Position: pos, CreatedAt: createdAt, UpdatedAt: createdAt}
				if err := tx.PutChecklistItem(ctx, item); err != nil {
					return fmt.Errorf("seed: checklist %s: %w", item.ID, err)
				}
			}
			for _, path := range t.files {
				if err := tx.PutTaskFile(ctx, &domain.TaskFile{TaskID: t.id, FilePath: path, CreatedAt: createdAt}); err != nil {
					return fmt.Errorf("seed: task file %s: %w", path, err)
				}
			}
			for j, c := range t.changes {
				if err := tx.PutTaskChange(ctx, &domain.TaskChange{ID: fmt.Sprintf("%s-ch%d", t.id, j), TaskID: t.id,
					FilePath: c.file, Summary: c.summary, Additions: c.additions, Deletions: c.deletions}); err != nil {
					return fmt.Errorf("seed: task change: %w", err)
				}
			}
			for j, tt := range t.tests {
				if err := tx.PutTaskTest(ctx, &domain.TaskTest{ID: fmt.Sprintf("%s-t%d", t.id, j), TaskID: t.id, Name: tt.name, Status: tt.status}); err != nil {
					return fmt.Errorf("seed: task test: %w", err)
				}
			}

			threadID := "thread-task-" + t.id
			if err := putThread(ctx, tx, threadID, domain.ThreadTask, domain.Ptr(t.id), nil, domain.VisibilityTeam, createdBy, createdAt); err != nil {
				return err
			}
			for j, actor := range t.participants {
				role := domain.ThreadRoleWatcher
				if j == 0 {
					role = domain.ThreadRoleOwner
				}
				if err := tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{ThreadID: threadID, ActorID: actor, ActorKind: kindOf(actor), Role: role, CreatedAt: createdAt}); err != nil {
					return fmt.Errorf("seed: participant: %w", err)
				}
			}
			if err := putMessages(ctx, tx, threadID, t.conversation, kindOf, ago); err != nil {
				return err
			}
			for _, ev := range t.activity {
				if err := putEvent(ctx, tx, ev, "task.activity", t.id, kindOf, ago); err != nil {
					return err
				}
			}
		}

		for _, ev := range workspaceEvents {
			if err := putEvent(ctx, tx, ev, "workspace.activity", ev.taskID, kindOf, ago); err != nil {
				return err
			}
		}

		projectThread := "thread-project-" + WorkspaceID
		if err := putThread(ctx, tx, projectThread, domain.ThreadProject, nil, domain.Ptr("Fintech Payments"), domain.VisibilityTeam, DefaultUserID, ago(projectMessages[0].ago)); err != nil {
			return err
		}
		if err := putMessages(ctx, tx, projectThread, projectMessages, kindOf, ago); err != nil {
			return err
		}

		// Chats are private: the owner, the chat's agent, and nobody else.
		for _, c := range chats {
			createdAt := ago(c.messages[0].ago)
			if err := putThread(ctx, tx, c.id, domain.ThreadChat, nil, domain.Ptr(c.title), domain.VisibilityPrivate, c.owner, createdAt); err != nil {
				return err
			}
			for _, p := range []domain.ThreadParticipant{
				{ThreadID: c.id, ActorID: c.owner, ActorKind: domain.ActorUser, Role: domain.ThreadRoleOwner, CreatedAt: createdAt},
				{ThreadID: c.id, ActorID: c.agent, ActorKind: domain.ActorAgent, Role: domain.ThreadRoleWatcher, CreatedAt: createdAt},
			} {
				if err := tx.PutThreadParticipant(ctx, &p); err != nil {
					return fmt.Errorf("seed: chat participant: %w", err)
				}
			}
			if err := tx.PutChatConfig(ctx, &domain.ChatConfig{ThreadID: c.id, AgentID: domain.Ptr(c.agent), Model: domain.Ptr(c.model), Branch: domain.Ptr(c.branch), UpdatedAt: createdAt}); err != nil {
				return fmt.Errorf("seed: chat config: %w", err)
			}
			for _, f := range c.files {
				if err := tx.PutThreadContext(ctx, &domain.ThreadContext{ThreadID: c.id, Kind: domain.ContextFile, Value: f, CreatedAt: createdAt}); err != nil {
					return fmt.Errorf("seed: chat context: %w", err)
				}
			}
			if err := putMessages(ctx, tx, c.id, c.messages, kindOf, ago); err != nil {
				return err
			}
		}

		for _, n := range fileNotes {
			threadID := "thread-file-" + n.path
			createdAt := ago(15 * m)
			if err := putThread(ctx, tx, threadID, domain.ThreadFile, domain.Ptr(n.path), nil, domain.VisibilityTeam, n.agent, createdAt); err != nil {
				return err
			}
			if err := tx.PutThreadParticipant(ctx, &domain.ThreadParticipant{ThreadID: threadID, ActorID: n.agent, ActorKind: domain.ActorAgent, Role: domain.ThreadRoleOwner, CreatedAt: createdAt}); err != nil {
				return fmt.Errorf("seed: file participant: %w", err)
			}
			if err := tx.PutMessage(ctx, &domain.Message{ID: "fn-" + n.path, ThreadID: threadID, AuthorID: n.agent, AuthorKind: domain.ActorAgent, Body: n.text, CreatedAt: createdAt}); err != nil {
				return fmt.Errorf("seed: file note: %w", err)
			}
		}

		for _, pr := range pullRequests {
			if err := tx.PutPullRequest(ctx, &domain.PullRequest{ID: fmt.Sprintf("pr-%d", pr.number), WorkspaceID: WorkspaceID,
				Number: pr.number, Title: pr.title, State: pr.state, AuthorID: pr.author, TaskID: domain.Ptr(pr.taskID),
				CreatedAt: now, UpdatedAt: now}); err != nil {
				return fmt.Errorf("seed: pull request %d: %w", pr.number, err)
			}
		}
		return nil
	})
}

func putThread(ctx context.Context, tx store.Tx, id string, kind domain.ThreadKind, subject, title *string,
	vis domain.ThreadVisibility, createdBy string, at time.Time) error {
	err := tx.PutThread(ctx, &domain.Thread{ID: id, WorkspaceID: WorkspaceID, Kind: kind, SubjectID: subject, Title: title,
		Visibility: vis, CreatedBy: createdBy, CreatedAt: at, UpdatedAt: at})
	if err != nil {
		return fmt.Errorf("seed: thread %s: %w", id, err)
	}
	return nil
}

func putMessages(ctx context.Context, tx store.Tx, threadID string, msgs []fxMessage,
	kindOf func(string) domain.ActorKind, ago func(time.Duration) time.Time) error {
	for _, msg := range msgs {
		err := tx.PutMessage(ctx, &domain.Message{ID: msg.id, ThreadID: threadID, AuthorID: msg.author,
			AuthorKind: kindOf(msg.author), Body: msg.body, CreatedAt: ago(msg.ago)})
		if err != nil {
			return fmt.Errorf("seed: message %s: %w", msg.id, err)
		}
	}
	return nil
}

func putEvent(ctx context.Context, tx store.Tx, ev fxActivity, verb, taskID string,
	kindOf func(string) domain.ActorKind, ago func(time.Duration) time.Time) error {
	e := &domain.Event{ID: ev.id, WorkspaceID: WorkspaceID, ActorID: ev.actor, ActorKind: kindOf(ev.actor), Verb: verb,
		Text: ev.text, Payload: map[string]any{}, CreatedAt: ago(ev.ago)}
	if taskID != "" {
		e.TaskID = domain.Ptr(taskID)
	}
	if ev.file != "" {
		e.FilePath = domain.Ptr(ev.file)
	}
	if err := tx.AppendEvent(ctx, e); err != nil {
		return fmt.Errorf("seed: event %s: %w", ev.id, err)
	}
	return nil
}
