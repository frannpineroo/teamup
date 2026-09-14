/**
 * The prototype's canned agent replies, now confined to the mock client.
 *
 * This used to live in the reducer, which meant the UI itself fabricated agent messages.
 * It is a stand-in for a server-side agent run: the mock client plays the part of the
 * backend and pushes a `message.create` op back, exactly as a real run will in phase 6.
 * Nothing in the UI knows this exists.
 */

import type { Entities, Id } from '../../domain/types'

export function simulateAgentReply(
  entities: Entities,
  threadId: Id,
  agentId: Id,
  question: string,
): string {
  const q = question.toLowerCase()
  const thread = entities.threads[threadId]
  const agent = entities.agents[agentId]

  if (q.includes('retry') || q.includes('idempot')) {
    return 'Retries belong next to processPayment, not only in the queue. Mercado Pago can time out after creating the charge — that’s why I’m adding idempotencyKey. I found three retry handlers already; I can leave webhook-local retries or fold them together.'
  }
  if (q.includes('test') || q.includes('qa')) {
    return 'QA is waiting on a signed Mercado Pago fixture. The replay case is running; “fails closed on bad secret” is red. I can write the timeout-after-create test next.'
  }
  if (q.includes('auth') || q.includes('token')) {
    return 'Gemini flagged issuePaymentToken() — it returns the same token on retry. That’s only safe if the charge was not created. Worth pairing with the webhook idempotency work before changing it.'
  }
  if (q.includes('248') || q.includes('refactor') || q.includes('pr')) {
    return 'PR #248 is Sofía’s transport split. Francisco asked to keep PaymentError for one release, so she left a compat export. Review is on the write path, not the types.'
  }

  if (thread?.kind === 'file' && thread.subjectId) {
    return `I’m looking at ${thread.subjectId.split('/').pop()}. The current change is the idempotency path — I can walk the diff or keep going.`
  }
  if (thread?.kind === 'task' && thread.subjectId) {
    const task = entities.tasks[thread.subjectId]
    if (task?.id === 'task-webhook') {
      return 'Three retry handlers already exist. I can keep webhook-local retries or fold them into the queue — your call.'
    }
    if (task) {
      const nextItem = (entities.checklistByTask[task.id] ?? [])
        .map((id) => entities.checklistItems[id])
        .find((item) => item && !item.done)
      return `On “${task.title}”: next is ${nextItem?.text ?? 'review'}. I can take that now.`
    }
  }

  const presence = entities.presence[agentId]
  if (presence?.currentTaskId) {
    const task = entities.tasks[presence.currentTaskId]
    if (task) {
      return `I’m on “${task.title}” in ${entities.workspace.name}. ${presence.activity}. Ask about a file or a change and I’ll stay on that.`
    }
  }
  return `In ${entities.workspace.name} I’m watching the Mercado Pago webhook and the payment write path. Ask about a task or a file and I’ll stay on that.${
    agent ? '' : ''
  }`
}
