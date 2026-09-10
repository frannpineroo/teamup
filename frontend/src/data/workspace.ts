import type {
  ActivityEvent,
  ChatSession,
  FileNode,
  Member,
  ProjectFile,
  Task,
  Workspace,
} from '../types'

const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

export const CURRENT_USER_ID = 'francisco'

export const members: Member[] = [
  {
    id: 'francisco',
    kind: 'human',
    name: 'Francisco',
    initials: 'FP',
    title: 'Developer',
    state: 'active',
    activity: 'Editing payment.service.ts',
    currentTaskId: 'task-webhook',
    files: ['src/payments/payment.service.ts'],
  },
  {
    id: 'sofia',
    kind: 'human',
    name: 'Sofía',
    initials: 'SR',
    title: 'Developer',
    state: 'active',
    activity: 'Reviewing PR #248',
    currentTaskId: 'task-refactor',
  },
  {
    id: 'martin',
    kind: 'human',
    name: 'Martín',
    initials: 'ML',
    title: 'Developer',
    state: 'away',
    activity: 'Away',
    currentTaskId: 'task-api',
  },
  {
    id: 'backend',
    kind: 'agent',
    name: 'Backend',
    initials: 'B',
    provider: 'Claude',
    model: 'Opus',
    state: 'working',
    activity: 'Implementing webhook validation',
    progress: 72,
    currentTaskId: 'task-webhook',
    files: [
      'src/webhooks/webhook.validator.ts',
      'src/payments/payment.service.ts',
    ],
    notes: [
      'Modified webhook.validator.ts',
      'Running tests',
      'Found existing retry logic',
    ],
  },
  {
    id: 'qa',
    kind: 'agent',
    name: 'QA',
    initials: 'Q',
    provider: 'Codex',
    model: 'GPT-5',
    state: 'working',
    activity: 'Running tests',
    progress: 42,
    currentTaskId: 'task-tests',
    files: ['src/webhooks/webhook.validator.ts'],
    notes: [
      'Wrote replay cases for Mercado Pago',
      'Waiting on signature fixtures',
    ],
  },
  {
    id: 'payments',
    kind: 'agent',
    name: 'Claude',
    initials: 'C',
    provider: 'Claude',
    model: 'Sonnet',
    label: 'Payments',
    state: 'working',
    activity: 'Implementing webhook validation',
    progress: 72,
    currentTaskId: 'task-webhook',
    files: [
      'src/webhooks/webhook.validator.ts',
      'src/payments/payment.service.ts',
    ],
    notes: [
      'Making processPayment idempotent',
      'Found 3 retry handlers already in the repo',
    ],
  },
  {
    id: 'gemini',
    kind: 'agent',
    name: 'Gemini',
    initials: 'G',
    provider: 'Gemini',
    model: '2.5 Pro',
    state: 'review',
    activity: 'Reviewing authentication flow',
    progress: 60,
    currentTaskId: 'task-auth',
    files: ['src/auth/auth.service.ts'],
    notes: ['Possible issue: token reuse after provider timeout'],
  },
]

export const tasks: Task[] = [
  {
    id: 'task-webhook',
    title: 'Implement Mercado Pago webhook',
    description:
      'Accept Mercado Pago payment notifications, verify the signature, and record the result without creating duplicate payments when the provider retries or times out after a successful charge.',
    status: 'in_progress',
    progress: 75,
    participantIds: ['francisco', 'payments', 'backend'],
    branch: 'feat/mp-webhooks',
    files: [
      'src/webhooks/webhook.validator.ts',
      'src/webhooks/webhook.service.ts',
      'src/payments/payment.service.ts',
    ],
    remaining: [
      'Finish idempotency on processPayment',
      'Verify webhook signatures against the live secret',
      'Ask Sofía to review the retry path',
    ],
    conversation: [
      {
        id: 'm1',
        authorId: 'sofia',
        body: 'Why are we handling retries here instead of in the queue?',
        at: ago(18 * 60_000),
      },
      {
        id: 'm2',
        authorId: 'francisco',
        body: 'Because the provider can return a timeout after the transaction has already been created.',
        at: ago(16 * 60_000),
      },
      {
        id: 'm3',
        authorId: 'payments',
        body: 'I found 3 existing retry handlers in the codebase. I can consolidate them if you want.',
        at: ago(9 * 60_000),
      },
    ],
    activity: [
      {
        id: 'ta1',
        at: ago(4 * 60_000),
        actorId: 'francisco',
        text: 'edited processPayment() in payment.service.ts',
        file: 'src/payments/payment.service.ts',
      },
      {
        id: 'ta2',
        at: ago(7 * 60_000),
        actorId: 'payments',
        text: 'added signature checks in webhook.validator.ts',
        file: 'src/webhooks/webhook.validator.ts',
      },
      {
        id: 'ta3',
        at: ago(22 * 60_000),
        actorId: 'backend',
        text: 'opened branch feat/mp-webhooks',
      },
    ],
    changes: [
      {
        file: 'src/webhooks/webhook.validator.ts',
        summary: 'Verify x-signature and reject unsigned payloads',
        additions: 48,
        deletions: 12,
      },
      {
        file: 'src/payments/payment.service.ts',
        summary: 'Add idempotencyKey to processPayment',
        additions: 21,
        deletions: 6,
      },
      {
        file: 'src/webhooks/webhook.service.ts',
        summary: 'Route approved/rejected notifications',
        additions: 34,
        deletions: 3,
      },
    ],
    tests: [
      { name: 'rejects unsigned payload', status: 'pass' },
      { name: 'replays the same notification once', status: 'running' },
      { name: 'keeps payment after provider timeout', status: 'queued' },
    ],
  },
  {
    id: 'task-tests',
    title: 'Add payment integration tests',
    description:
      'Cover webhook replay, signature failure, and the timeout-after-create case so we can ship the Mercado Pago path without watching logs by hand.',
    status: 'in_progress',
    progress: 42,
    participantIds: ['qa', 'francisco'],
    branch: 'feat/mp-webhooks',
    files: ['src/webhooks/webhook.validator.ts', 'src/payments/payment.service.ts'],
    remaining: [
      'Add fixture for Mercado Pago signed payload',
      'Assert no second charge on replay',
    ],
    conversation: [
      {
        id: 'm4',
        authorId: 'qa',
        body: 'I need a real signed payload fixture. The sandbox secret in .env.example does not match the sample they sent in Slack.',
        at: ago(11 * 60_000),
      },
      {
        id: 'm5',
        authorId: 'francisco',
        body: 'Use the fixture in the Linear comment on PAY-184. I’ll drop it into testdata/.',
        at: ago(8 * 60_000),
      },
    ],
    activity: [
      {
        id: 'ta4',
        at: ago(3 * 60_000),
        actorId: 'qa',
        text: 'is running the replay suite',
      },
    ],
    changes: [
      {
        file: 'src/webhooks/webhook.validator.ts',
        summary: 'Export validateSignature for tests',
        additions: 8,
        deletions: 1,
      },
    ],
    tests: [
      { name: 'rejects unsigned payload', status: 'pass' },
      { name: 'replays the same notification once', status: 'running' },
      { name: 'fails closed on bad secret', status: 'fail' },
    ],
  },
  {
    id: 'task-refactor',
    title: 'Refactor payment service',
    description:
      'Split charge creation from provider transport so webhook replay and the API share one write path.',
    status: 'review',
    progress: 100,
    participantIds: ['sofia', 'francisco'],
    branch: 'refactor/payment-service',
    files: [
      'src/payments/payment.service.ts',
      'src/payments/payment.controller.ts',
      'src/payments/payment.types.ts',
    ],
    pr: {
      number: 248,
      title: 'Refactor payment service write path',
      state: 'open',
      authorId: 'sofia',
      taskId: 'task-refactor',
    },
    remaining: ['Address review on error mapping', 'Wait for CI'],
    conversation: [
      {
        id: 'm6',
        authorId: 'francisco',
        body: 'The write path looks right. Can we keep the old PaymentError union for one release?',
        at: ago(40 * 60_000),
      },
      {
        id: 'm7',
        authorId: 'sofia',
        body: 'Yes — I left a compat export. Review is on the transport split, not the types.',
        at: ago(28 * 60_000),
      },
    ],
    activity: [
      {
        id: 'ta5',
        at: ago(20 * 60_000),
        actorId: 'sofia',
        text: 'opened PR #248',
      },
    ],
    changes: [
      {
        file: 'src/payments/payment.service.ts',
        summary: 'Extract ProviderClient from processPayment',
        additions: 86,
        deletions: 54,
      },
      {
        file: 'src/payments/payment.types.ts',
        summary: 'Add PaymentError compat export',
        additions: 12,
        deletions: 0,
      },
    ],
    tests: [
      { name: 'maps provider errors', status: 'pass' },
      { name: 'controller still returns 402', status: 'pass' },
    ],
  },
  {
    id: 'task-auth',
    title: 'Review authentication flow',
    description:
      'Walk the checkout session → payment token path and flag anything that can be reused after a provider timeout.',
    status: 'in_progress',
    progress: 60,
    participantIds: ['gemini', 'martin'],
    branch: 'review/auth-timeout',
    files: ['src/auth/auth.service.ts'],
    remaining: [
      'Confirm token TTL against the gateway docs',
      'Decide if we rotate on timeout',
    ],
    conversation: [
      {
        id: 'm8',
        authorId: 'gemini',
        body: 'issuePaymentToken() returns the same token when the provider times out. That is safe only if the charge was not created.',
        at: ago(6 * 60_000),
      },
      {
        id: 'm9',
        authorId: 'martin',
        body: 'Hold that thought — I want Francisco to see this next to the webhook retry work.',
        at: ago(5 * 60_000),
      },
    ],
    activity: [
      {
        id: 'ta6',
        at: ago(6 * 60_000),
        actorId: 'gemini',
        text: 'flagged token reuse after timeout',
        file: 'src/auth/auth.service.ts',
      },
    ],
    changes: [],
    tests: [{ name: 'token expires with session', status: 'queued' }],
  },
  {
    id: 'task-api',
    title: 'Update payment API',
    description:
      'Expose idempotency-key on POST /payments and return the original receipt on replay.',
    status: 'completed',
    progress: 100,
    participantIds: ['martin'],
    branch: 'feat/payment-idempotency-header',
    files: ['src/payments/payment.controller.ts', 'src/payments/payment.types.ts'],
    pr: {
      number: 241,
      title: 'Add Idempotency-Key to payment API',
      state: 'merged',
      authorId: 'martin',
      taskId: 'task-api',
    },
    remaining: [],
    conversation: [
      {
        id: 'm10',
        authorId: 'martin',
        body: 'Merged. Header is Idempotency-Key, 24h window.',
        at: ago(3 * 60 * 60_000),
      },
    ],
    activity: [
      {
        id: 'ta7',
        at: ago(2 * 60 * 60_000),
        actorId: 'martin',
        text: 'merged PR #241',
      },
    ],
    changes: [
      {
        file: 'src/payments/payment.controller.ts',
        summary: 'Read Idempotency-Key header',
        additions: 19,
        deletions: 2,
      },
    ],
    tests: [{ name: 'replays POST /payments', status: 'pass' }],
  },
  {
    id: 'task-notify',
    title: 'Notify Slack on failed capture',
    description:
      'Post to #payments-alerts when a capture fails after an approved webhook, with the payment id and provider status.',
    status: 'backlog',
    progress: 0,
    participantIds: [],
    files: ['src/notifications/notification.service.ts'],
    remaining: ['Define the alert payload', 'Decide mention policy'],
    conversation: [],
    activity: [],
    changes: [],
    tests: [],
  },
]

export const fileTree: FileNode = {
  name: 'src',
  path: 'src',
  kind: 'dir',
  children: [
    {
      name: 'payments',
      path: 'src/payments',
      kind: 'dir',
      children: [
        {
          name: 'payment.service.ts',
          path: 'src/payments/payment.service.ts',
          kind: 'file',
        },
        {
          name: 'payment.controller.ts',
          path: 'src/payments/payment.controller.ts',
          kind: 'file',
        },
        {
          name: 'payment.types.ts',
          path: 'src/payments/payment.types.ts',
          kind: 'file',
        },
      ],
    },
    {
      name: 'webhooks',
      path: 'src/webhooks',
      kind: 'dir',
      children: [
        {
          name: 'webhook.service.ts',
          path: 'src/webhooks/webhook.service.ts',
          kind: 'file',
        },
        {
          name: 'webhook.validator.ts',
          path: 'src/webhooks/webhook.validator.ts',
          kind: 'file',
        },
      ],
    },
    {
      name: 'auth',
      path: 'src/auth',
      kind: 'dir',
      children: [
        {
          name: 'auth.service.ts',
          path: 'src/auth/auth.service.ts',
          kind: 'file',
        },
      ],
    },
    {
      name: 'notifications',
      path: 'src/notifications',
      kind: 'dir',
      children: [
        {
          name: 'notification.service.ts',
          path: 'src/notifications/notification.service.ts',
          kind: 'file',
        },
      ],
    },
  ],
}

const paymentService = `import type { PaymentInput, PaymentResult } from './payment.types'
import { findByIdempotencyKey, savePayment } from './payment.store'
import { charge } from './provider'

const PROVIDER_TIMEOUT_MS = 12_000

export async function processPayment(
  data: PaymentInput,
  idempotencyKey: string,
): Promise<PaymentResult> {
  const existing = await findByIdempotencyKey(idempotencyKey)
  if (existing) {
    return existing
  }

  const result = await charge(data, { timeoutMs: PROVIDER_TIMEOUT_MS })

  return savePayment({
    ...result,
    idempotencyKey,
    source: data.source,
  })
}
`

export const fileContents: Record<string, ProjectFile> = {
  'src/payments/payment.service.ts': {
    path: 'src/payments/payment.service.ts',
    content: paymentService,
    usedByTaskIds: ['task-webhook', 'task-refactor', 'task-tests'],
    modifierId: 'francisco',
    pr: 248,
    activity: [
      'Francisco is editing processPayment()',
      'Claude — Payments modified the function signature',
    ],
    agentNote: {
      agentId: 'payments',
      text: 'I’m modifying this function to make webhook processing idempotent.',
    },
    diff: [
      { type: 'del', text: 'export async function processPayment(data: PaymentInput): Promise<PaymentResult> {' },
      { type: 'add', text: 'export async function processPayment(' },
      { type: 'add', text: '  data: PaymentInput,' },
      { type: 'add', text: '  idempotencyKey: string,' },
      { type: 'add', text: '): Promise<PaymentResult> {' },
      { type: 'ctx', text: '  const existing = await findByIdempotencyKey(idempotencyKey)' },
      { type: 'add', text: '  if (existing) {' },
      { type: 'add', text: '    return existing' },
      { type: 'add', text: '  }' },
    ],
  },
  'src/payments/payment.controller.ts': {
    path: 'src/payments/payment.controller.ts',
    content: `import type { Request, Response } from 'express'
import { processPayment } from './payment.service'

export async function createPayment(req: Request, res: Response) {
  const key = req.header('Idempotency-Key')
  if (!key) {
    res.status(400).json({ error: 'Idempotency-Key required' })
    return
  }

  const payment = await processPayment(req.body, key)
  res.status(201).json(payment)
}
`,
    usedByTaskIds: ['task-api', 'task-refactor'],
    modifierId: 'sofia',
    pr: 248,
    activity: ['Sofía opened PR #248 on this file'],
  },
  'src/payments/payment.types.ts': {
    path: 'src/payments/payment.types.ts',
    content: `export type PaymentSource = 'api' | 'webhook'

export type PaymentInput = {
  amount: number
  currency: 'ARS' | 'USD'
  source: PaymentSource
  payerEmail: string
}

export type PaymentResult = {
  id: string
  status: 'approved' | 'rejected' | 'pending'
  idempotencyKey: string
  source: PaymentSource
}

/** @deprecated use ProviderFailure */
export type PaymentError = { code: string; retryable: boolean }
`,
    usedByTaskIds: ['task-refactor', 'task-api'],
    activity: ['Compat export added for PaymentError'],
  },
  'src/webhooks/webhook.service.ts': {
    path: 'src/webhooks/webhook.service.ts',
    content: `import { processPayment } from '../payments/payment.service'
import { validateSignature, type MpNotification } from './webhook.validator'

export async function handleMercadoPago(raw: string, signature: string) {
  const payload = validateSignature(raw, signature)

  if (payload.type !== 'payment') {
    return { ignored: true }
  }

  return processPayment(
    {
      amount: payload.data.amount,
      currency: payload.data.currency,
      source: 'webhook',
      payerEmail: payload.data.email,
    },
    payload.data.id,
  )
}

export type { MpNotification }
`,
    usedByTaskIds: ['task-webhook'],
    modifierId: 'backend',
    activity: ['Backend routed approved/rejected notifications'],
  },
  'src/webhooks/webhook.validator.ts': {
    path: 'src/webhooks/webhook.validator.ts',
    content: `import { createHmac, timingSafeEqual } from 'node:crypto'

export type MpNotification = {
  type: 'payment' | 'merchant_order'
  data: {
    id: string
    amount: number
    currency: 'ARS' | 'USD'
    email: string
  }
}

export function validateSignature(raw: string, signature: string): MpNotification {
  const secret = process.env.MP_WEBHOOK_SECRET
  if (!secret) {
    throw new Error('MP_WEBHOOK_SECRET is not set')
  }

  const expected = createHmac('sha256', secret).update(raw).digest()
  const given = Buffer.from(signature, 'hex')

  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new Error('invalid webhook signature')
  }

  return JSON.parse(raw) as MpNotification
}
`,
    usedByTaskIds: ['task-webhook', 'task-tests'],
    modifierId: 'payments',
    activity: ['Claude — Payments added timing-safe signature compare'],
    agentNote: {
      agentId: 'payments',
      text: 'Signature check is in. Next I’ll reuse payment id as the idempotency key.',
    },
    diff: [
      { type: 'add', text: 'const expected = createHmac(\'sha256\', secret).update(raw).digest()' },
      { type: 'add', text: 'const given = Buffer.from(signature, \'hex\')' },
      { type: 'del', text: 'if (signature !== expectedHex) throw new Error(\'bad signature\')' },
      { type: 'add', text: 'if (given.length !== expected.length || !timingSafeEqual(given, expected)) {' },
      { type: 'add', text: '  throw new Error(\'invalid webhook signature\')' },
      { type: 'add', text: '}' },
    ],
  },
  'src/auth/auth.service.ts': {
    path: 'src/auth/auth.service.ts',
    content: `import { randomUUID } from 'node:crypto'

export type CheckoutSession = {
  id: string
  token: string
  expiresAt: number
}

const sessions = new Map<string, CheckoutSession>()

export function issuePaymentToken(sessionId: string): CheckoutSession {
  const current = sessions.get(sessionId)
  if (current && current.expiresAt > Date.now()) {
    return current
  }

  const next = {
    id: sessionId,
    token: randomUUID(),
    expiresAt: Date.now() + 15 * 60_000,
  }
  sessions.set(sessionId, next)
  return next
}
`,
    usedByTaskIds: ['task-auth'],
    modifierId: 'gemini',
    activity: ['Gemini noted token reuse after provider timeout'],
    agentNote: {
      agentId: 'gemini',
      text: 'This returns the same token on retry. Cross-check with webhook idempotency before changing it.',
    },
  },
  'src/notifications/notification.service.ts': {
    path: 'src/notifications/notification.service.ts',
    content: `export type Alert = {
  channel: string
  paymentId: string
  status: string
}

export function notifyFailedCapture(_alert: Alert) {
  // Not wired yet. Lives on the backlog task.
}
`,
    usedByTaskIds: ['task-notify'],
    activity: ['No recent edits'],
  },
}

export const events: ActivityEvent[] = [
  {
    id: 'e1',
    at: ago(4_000),
    actorId: 'francisco',
    text: 'is editing payment.service.ts',
    file: 'src/payments/payment.service.ts',
    taskId: 'task-webhook',
  },
  {
    id: 'e2',
    at: ago(12_000),
    actorId: 'payments',
    text: 'is implementing webhook validation',
    file: 'src/webhooks/webhook.validator.ts',
    taskId: 'task-webhook',
  },
  {
    id: 'e3',
    at: ago(41_000),
    actorId: 'sofia',
    text: 'is reviewing PR #248',
    taskId: 'task-refactor',
  },
  {
    id: 'e4',
    at: ago(55_000),
    actorId: 'qa',
    text: 'is running tests',
    taskId: 'task-tests',
  },
  {
    id: 'e5',
    at: ago(2 * 60_000),
    actorId: 'martin',
    text: 'completed “Update payment API”',
    taskId: 'task-api',
  },
  {
    id: 'e6',
    at: ago(3 * 60_000),
    actorId: 'gemini',
    text: 'found a potential authentication issue',
    file: 'src/auth/auth.service.ts',
    taskId: 'task-auth',
  },
]

export const liveTicks: ActivityEvent[] = [
  {
    id: 'tick-1',
    at: '',
    actorId: 'francisco',
    text: 'is editing payment.service.ts',
    file: 'src/payments/payment.service.ts',
    taskId: 'task-webhook',
  },
  {
    id: 'tick-2',
    at: '',
    actorId: 'backend',
    text: 'is implementing webhook validation',
    file: 'src/webhooks/webhook.validator.ts',
    taskId: 'task-webhook',
  },
  {
    id: 'tick-3',
    at: '',
    actorId: 'sofia',
    text: 'is reviewing PR #248',
    taskId: 'task-refactor',
  },
  {
    id: 'tick-4',
    at: '',
    actorId: 'qa',
    text: 'is running tests',
    taskId: 'task-tests',
  },
  {
    id: 'tick-5',
    at: '',
    actorId: 'martin',
    text: 'completed “Update payment API”',
    taskId: 'task-api',
  },
  {
    id: 'tick-6',
    at: '',
    actorId: 'gemini',
    text: 'found a potential authentication issue',
    file: 'src/auth/auth.service.ts',
    taskId: 'task-auth',
  },
  {
    id: 'tick-7',
    at: '',
    actorId: 'payments',
    text: 'modified processPayment()',
    file: 'src/payments/payment.service.ts',
    taskId: 'task-webhook',
  },
  {
    id: 'tick-8',
    at: '',
    actorId: 'francisco',
    text: 'is finishing idempotency on processPayment',
    file: 'src/payments/payment.service.ts',
    taskId: 'task-webhook',
  },
]

export function seedChats(): ChatSession[] {
  return [
    {
      id: 'chat-webhook',
      title: 'Webhook',
      agentId: 'payments',
      model: 'Claude Sonnet',
      branch: 'feat/mp-webhooks',
      draft: '',
      messages: [
        {
          id: 'cw1',
          authorId: 'francisco',
          body: 'Keep retries next to processPayment. Don’t fold the webhook path into the queue yet.',
          at: ago(16 * 60_000),
        },
        {
          id: 'cw2',
          authorId: 'payments',
          body: 'Understood. I’m adding idempotencyKey on the write and leaving webhook-local retries in place.',
          at: ago(14 * 60_000),
        },
      ],
      files: ['src/payments/payment.service.ts'],
      mcps: [],
      ownerId: 'francisco',
      watcherIds: [],
    },
    {
      id: 'chat-pr248',
      title: 'PR #248',
      agentId: 'gemini',
      model: 'Gemini 2.5 Pro',
      branch: 'refactor/payment-service',
      draft: '',
      messages: [
        {
          id: 'cs1',
          authorId: 'sofia',
          body: 'Walk the transport split. Francisco asked to keep PaymentError for one release.',
          at: ago(40 * 60_000),
        },
        {
          id: 'cs2',
          authorId: 'gemini',
          body: 'Compat export is in. Review is on the write path, not the types. I left a note on the token retry.',
          at: ago(36 * 60_000),
        },
      ],
      files: ['src/payments/payment.service.ts'],
      mcps: [],
      ownerId: 'sofia',
      watcherIds: [],
    },
    {
      id: 'chat-auth',
      title: 'Auth timeout',
      agentId: 'gemini',
      model: 'Gemini 2.5 Pro',
      branch: 'review/auth-timeout',
      draft: '',
      messages: [
        {
          id: 'cm1',
          authorId: 'martin',
          body: 'issuePaymentToken() returns the same token on retry. Is that safe if the charge already landed?',
          at: ago(90 * 60_000),
        },
        {
          id: 'cm2',
          authorId: 'gemini',
          body: 'Only if the provider call failed before create. Pair it with webhook idempotency before changing the token helper.',
          at: ago(85 * 60_000),
        },
      ],
      files: ['src/auth/auth.service.ts'],
      mcps: [],
      ownerId: 'martin',
      watcherIds: [],
    },
  ]
}

export const workspaceSeed: Workspace = {
  id: 'fintech-payments',
  name: 'Fintech Payments',
  repo: 'github.com/fintech/payments-api',
  branch: 'main',
  members,
  tasks,
  files: fileTree,
  fileContents,
  events,
  projectThread: [
    {
      id: 'p1',
      authorId: 'sofia',
      body: 'PR #248 is ready when you want a second pass on the transport split.',
      at: ago(25 * 60_000),
    },
    {
      id: 'p2',
      authorId: 'francisco',
      body: 'Looking at it after the webhook signature check lands.',
      at: ago(21 * 60_000),
    },
  ],
  pullRequests: [
    {
      number: 248,
      title: 'Refactor payment service write path',
      state: 'open',
      authorId: 'sofia',
      taskId: 'task-refactor',
    },
    {
      number: 251,
      title: 'Webhook signature + idempotency',
      state: 'draft',
      authorId: 'francisco',
      taskId: 'task-webhook',
    },
    {
      number: 241,
      title: 'Add Idempotency-Key to payment API',
      state: 'merged',
      authorId: 'martin',
      taskId: 'task-api',
    },
  ],
  integrations: [
    { id: 'github', name: 'GitHub', detail: 'payments-api · 2 open' },
    { id: 'linear', name: 'Linear', detail: '8 open' },
    { id: 'slack', name: 'Slack', detail: '#payments' },
    { id: 'codex', name: 'Codex', detail: 'connected' },
    { id: 'claude', name: 'Claude', detail: 'connected' },
  ],
  license: { kind: 'standard' },
}

export function walkFiles(node: FileNode, acc: FileNode[] = []): FileNode[] {
  if (node.kind === 'file') acc.push(node)
  node.children?.forEach((child) => walkFiles(child, acc))
  return acc
}
