import type { TerminalTab } from '../store/terminal'

export function agentName(tab: TerminalTab): string {
  return tab.title.replace(/^#\d+(?: · )?/, '') || 'Shell'
}

export function tabTitle(tab: TerminalTab, worktreeName?: string, taskTitle?: string): string {
  if (tab.named) return tab.name
  if (tab.taskId && taskTitle) return taskTitle
  const agent = agentName(tab)
  return worktreeName ? `${agent} · ${worktreeName}` : agent
}
