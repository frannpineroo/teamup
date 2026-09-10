package seed

import (
	"context"
	"database/sql"
	"time"
)

type Queries interface {
	// User queries
	CreateUser(ctx context.Context, params interface{}) (interface{}, error)
	// Add other query interfaces as needed
}

func Run(ctx context.Context, db *sql.DB) error {
	// Create users
	_, err := db.ExecContext(ctx, `
		INSERT INTO users (id, email, name, provider, provider_id, created_at, updated_at)
		VALUES
			('francisco', 'francisco@example.com', 'Francisco', 'github', 'francisco-gh', NOW(), NOW()),
			('sofia', 'sofia@example.com', 'Sofía', 'github', 'sofia-gh', NOW(), NOW()),
			('martin', 'martin@example.com', 'Martín', 'github', 'martin-gh', NOW(), NOW())
		ON CONFLICT (email) DO NOTHING
	`)
	if err != nil {
		return err
	}

	// Create org
	_, err = db.ExecContext(ctx, `
		INSERT INTO orgs (id, slug, name, license_kind, created_at, updated_at)
		VALUES
			('org-fintech', 'fintech', 'Fintech Payments', 'standard', NOW(), NOW())
		ON CONFLICT (slug) DO NOTHING
	`)
	if err != nil {
		return err
	}

	// Add org members
	_, err = db.ExecContext(ctx, `
		INSERT INTO org_members (org_id, user_id, role, joined_at)
		VALUES
			('org-fintech', 'francisco', 'owner', NOW()),
			('org-fintech', 'sofia', 'member', NOW()),
			('org-fintech', 'martin', 'member', NOW())
		ON CONFLICT (org_id, user_id) DO NOTHING
	`)
	if err != nil {
		return err
	}

	// Create workspace
	_, err = db.ExecContext(ctx, `
		INSERT INTO workspaces (id, org_id, name, repo_url, default_branch, created_at, updated_at)
		VALUES
			('fintech-payments', 'org-fintech', 'Fintech Payments', 'github.com/fintech/payments-api', 'main', NOW(), NOW())
		ON CONFLICT (id) DO NOTHING
	`)
	if err != nil {
		return err
	}

	// Add workspace members
	_, err = db.ExecContext(ctx, `
		INSERT INTO workspace_members (workspace_id, user_id, role, added_at)
		VALUES
			('fintech-payments', 'francisco', 'admin', NOW()),
			('fintech-payments', 'sofia', 'member', NOW()),
			('fintech-payments', 'martin', 'member', NOW())
		ON CONFLICT (workspace_id, user_id) DO NOTHING
	`)
	if err != nil {
		return err
	}

	// Create agents
	_, err = db.ExecContext(ctx, `
		INSERT INTO agents (id, workspace_id, name, provider, model, label, config, created_at, updated_at)
		VALUES
			('backend', 'fintech-payments', 'Backend', 'claude', 'Opus', NULL, '{}', NOW(), NOW()),
			('qa', 'fintech-payments', 'QA', 'openai', 'GPT-5', NULL, '{}', NOW(), NOW()),
			('payments', 'fintech-payments', 'Claude', 'claude', 'Sonnet', 'Payments', '{}', NOW(), NOW()),
			('gemini', 'fintech-payments', 'Gemini', 'gemini', '2.5 Pro', NULL, '{}', NOW(), NOW())
		ON CONFLICT (id) DO NOTHING
	`)
	if err != nil {
		return err
	}

	// Create tasks
	_, err = db.ExecContext(ctx, `
		INSERT INTO tasks (id, workspace_id, title, description, status, progress, branch, created_by, created_at, updated_at)
		VALUES
			(
				'task-webhook',
				'fintech-payments',
				'Implement Mercado Pago webhook',
				'Accept Mercado Pago payment notifications, verify the signature, and record the result without creating duplicate payments when the provider retries or times out after a successful charge.',
				'in_progress',
				75,
				'feat/mp-webhooks',
				'francisco',
				NOW() - INTERVAL '2 hours',
				NOW() - INTERVAL '5 minutes'
			),
			(
				'task-tests',
				'fintech-payments',
				'Add payment integration tests',
				'Cover webhook replay, signature failure, and the timeout-after-create case so we can ship the Mercado Pago path without watching logs by hand.',
				'in_progress',
				42,
				'feat/mp-webhooks',
				'francisco',
				NOW() - INTERVAL '1 hour',
				NOW() - INTERVAL '3 minutes'
			),
			(
				'task-refactor',
				'fintech-payments',
				'Refactor payment service',
				'Split charge creation from provider transport so webhook replay and the API share one write path.',
				'review',
				100,
				'refactor/payment-service',
				'sofia',
				NOW() - INTERVAL '3 hours',
				NOW() - INTERVAL '20 minutes'
			),
			(
				'task-auth',
				'fintech-payments',
				'Review authentication flow',
				'Walk the checkout session → payment token path and flag anything that can be reused after a provider timeout.',
				'in_progress',
				60,
				'review/auth-timeout',
				'martin',
				NOW() - INTERVAL '1 hour',
				NOW() - INTERVAL '6 minutes'
			),
			(
				'task-api',
				'fintech-payments',
				'Update payment API',
				'Expose idempotency-key on POST /payments and return the original receipt on replay.',
				'completed',
				100,
				'feat/payment-idempotency-header',
				'martin',
				NOW() - INTERVAL '4 hours',
				NOW() - INTERVAL '2 hours'
			),
			(
				'task-notify',
				'fintech-payments',
				'Notify Slack on failed capture',
				'Post to #payments-alerts when a capture fails after an approved webhook, with the payment id and provider status.',
				'backlog',
				0,
				NULL,
				'francisco',
				NOW() - INTERVAL '1 day',
				NOW() - INTERVAL '1 day'
			)
		ON CONFLICT (id) DO NOTHING
	`)
	if err != nil {
		return err
	}

	// Add task participants
	_, err = db.ExecContext(ctx, `
		INSERT INTO task_participants (task_id, member_id, member_kind, added_at)
		VALUES
			('task-webhook', 'francisco', 'human', NOW()),
			('task-webhook', 'payments', 'agent', NOW()),
			('task-webhook', 'backend', 'agent', NOW()),
			('task-tests', 'qa', 'agent', NOW()),
			('task-tests', 'francisco', 'human', NOW()),
			('task-refactor', 'sofia', 'human', NOW()),
			('task-refactor', 'francisco', 'human', NOW()),
			('task-auth', 'gemini', 'agent', NOW()),
			('task-auth', 'martin', 'human', NOW()),
			('task-api', 'martin', 'human', NOW())
		ON CONFLICT (task_id, member_id) DO NOTHING
	`)
	if err != nil {
		return err
	}

	// Create pull requests
	_, err = db.ExecContext(ctx, `
		INSERT INTO pull_requests (workspace_id, number, title, state, author_id, task_id, created_at, updated_at)
		VALUES
			('fintech-payments', 248, 'Refactor payment service write path', 'open', 'sofia', 'task-refactor', NOW() - INTERVAL '40 minutes', NOW()),
			('fintech-payments', 251, 'Webhook signature + idempotency', 'draft', 'francisco', 'task-webhook', NOW() - INTERVAL '30 minutes', NOW()),
			('fintech-payments', 241, 'Add Idempotency-Key to payment API', 'merged', 'martin', 'task-api', NOW() - INTERVAL '3 hours', NOW() - INTERVAL '2 hours')
		ON CONFLICT (workspace_id, number) DO NOTHING
	`)
	if err != nil {
		return err
	}

	return nil
}
