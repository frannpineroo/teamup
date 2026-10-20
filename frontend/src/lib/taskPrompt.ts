/** The branch and the first prompt an agent CLI gets for a task (fase 11). */

export const TASK_INSTRUCTION = 'Work on this task in this repository. Ask before doing anything destructive.'

const MAX_MESSAGES = 20
const MAX_BODY = 2000
const MAX_SLUG = 40

/** task-<seq>-<slug>, the slug an ASCII, dash-separated form of the title. */
export function branchFor(seq: number, title: string): string {
  const slug = title
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_SLUG)
    .replace(/-+$/, '')
  return slug ? `task-${seq}-${slug}` : `task-${seq}`
}

export type TaskPromptInput = {
  seq: number
  title: string
  description: string
  branch: string | null
  checklist: { text: string; done: boolean }[]
  messages: { author: string; at: string; body: string; location?: string }[]
  review?: {
    number: number
    branch: string
    base: string
    verdicts: { reviewer: string; decision: 'accepted' | 'rejected'; note?: string; stale: boolean }[]
    comments: { location: string; author: string; body: string }[]
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

function localTime(iso: string): string {
  const d = new Date(iso)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function body(text: string): string {
  const cut = text.length > MAX_BODY ? text.slice(0, MAX_BODY) + '…' : text
  return cut.replace(/\n/g, '\n  ')
}

export function taskPrompt(input: TaskPromptInput): string {
  const out: string[] = [`# Task #${input.seq}: ${input.title}`, '']
  if (input.branch) out.push(`Branch: ${input.branch}`, '')
  out.push('## Description', input.description.trim() || '(none)', '')
  if (input.checklist.length > 0) {
    out.push('## Checklist', ...input.checklist.map((c) => `- [${c.done ? 'x' : ' '}] ${c.text}`), '')
  }
  if (input.review) {
    const r = input.review
    out.push(`## Review (PR #${r.number}, ${r.branch} → ${r.base})`)
    for (const v of r.verdicts) {
      const what = v.decision === 'accepted' ? 'approved' : `changes requested${v.note ? ` — ${v.note}` : ''}`
      out.push(`- ${v.reviewer}: ${what}${v.stale ? ' (previous version)' : ''}`)
    }
    out.push(...r.comments.map((c) => `- ${c.location} — ${c.author}: ${body(c.body)}`), '')
  }
  if (input.messages.length > 0) {
    const recent = input.messages.slice(-MAX_MESSAGES)
    out.push(input.messages.length > MAX_MESSAGES ? `## Recent conversation (last ${MAX_MESSAGES} messages)` : '## Recent conversation')
    out.push(...recent.map((m) => `- ${m.author} (${localTime(m.at)}): ${m.location ? `${m.location} — ` : ''}${body(m.body)}`), '')
  }
  out.push(TASK_INSTRUCTION, '')
  return out.join('\n')
}
