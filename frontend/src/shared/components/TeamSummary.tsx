import { useDomain } from '../../store/workspace'
import { useAgentRunTargets, useSummaries } from '../../store/summaries'
import { terminal, useTerminal } from '../../store/terminal'
import { useWorktrees } from '../../store/worktrees'
import type { AgentRunTarget, Summary, SummaryBullet, SummarySource } from '../../types'

function relativeTime(value: string): string {
  const elapsed = (Date.now() - new Date(value).getTime()) / 1000
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 365 * 24 * 60 * 60],
    ['month', 30 * 24 * 60 * 60],
    ['week', 7 * 24 * 60 * 60],
    ['day', 24 * 60 * 60],
    ['hour', 60 * 60],
    ['minute', 60],
    ['second', 1],
  ]
  const unit = units.find(([, seconds]) => Math.abs(elapsed) >= seconds) ?? units[units.length - 1]
  return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(-Math.round(elapsed / unit[1]), unit[0])
}

function agentState(agent: Summary, targets: Record<string, AgentRunTarget | null>, attention: { kind: string; source: SummarySource }[]): string {
  const status = targets[agent.subjectId]?.status || agent.agentStatus
  switch (status) {
    case 'running': return 'Working'
    case 'paused': return 'Waiting for you'
    case 'failed': return 'Blocked'
    case 'succeeded': return 'Done'
    case 'cancelled': return 'Closed'
  }
  const kind = attention.find((item) => item.source.type === 'agent_run' && item.source.id === agent.subjectId)?.kind
  if (kind === 'agent_waiting') return 'Waiting for you'
  if (kind === 'agent_blocked') return 'Blocked'
  return ''
}

function emptyText(status: Summary['status'] | undefined): string {
  if (status === 'stale') return 'Writing the first summary…'
  if (status === 'failed') return "Couldn't write the first summary"
  return 'Start an agent or link a task to a branch to see a summary'
}

export function TeamSummary({ workspaceId }: { workspaceId: string }) {
  const { data } = useSummaries(workspaceId)
  const { workspace, index, channels, openTask, openPr, openChannel, openView } = useDomain()
  const localWorktrees = useWorktrees()
  const localTabs = useTerminal((state) => state.tabs)
  const runIDs = [
    ...(data?.agents.map((agent) => agent.subjectId) ?? []),
    ...(data?.attention.filter((item) => item.source.type === 'agent_run').map((item) => item.source.id) ?? []),
    ...(data?.branches.flatMap((branch) => branch.bullets.filter((bullet) => bullet.source.type === 'agent_run').map((bullet) => bullet.source.id)) ?? []),
    ...(data?.team?.bullets.filter((bullet) => bullet.source.type === 'agent_run').map((bullet) => bullet.source.id) ?? []),
  ]
  const localTerminalIDs = localTabs.map((tab) => tab.id).join('\u0000')
  const runTargets = useAgentRunTargets(runIDs, localTerminalIDs, data)
  const summaries = data
  if (!summaries?.enabled) return null

  const openSource = (source: SummarySource, agentSummaries: Summary[]) => {
    switch (source.type) {
      case 'task':
        if (!index.tasksById.has(source.id)) return false
        openTask(source.id)
        return true
      case 'pr': {
        const found = index.prsById.get(source.id) ?? [...index.prsById.values()].find((pr) => String(pr.number) === source.id)
        if (!found) return false
        if (found.taskId && index.tasksById.has(found.taskId)) openTask(found.taskId)
        else openPr(found.number)
        return true
      }
      case 'message': {
        for (const task of workspace.tasks) {
          if (task.conversation.some((message) => message.id === source.id)) {
            openTask(task.id)
            return true
          }
        }
        const channel = channels.find((item) => item.messages.some((message) => message.id === source.id))
        if (!channel) return false
        openChannel(channel.id)
        return true
      }
      case 'branch': {
        const local = localWorktrees.find((worktree) => worktree.branch === source.id || worktree.name === source.id)
        if (local) {
          openView('terminal')
          terminal.selectWorktree(local.path)
          terminal.revealDesk()
          return true
        }
        const task = workspace.tasks.find((item) => item.branch === source.id)
        if (task) openTask(task.id)
        return Boolean(task)
      }
      case 'agent_run': {
        const target = runTargets[source.id]
        const local = target ? localTabs.find((tab) => tab.id === target.terminalId) : undefined
        if (local) {
          openView('terminal')
          terminal.select(local.id)
          return true
        }
        const agent = agentSummaries.find((item) => item.subjectId === source.id)
        const relatedTaskID = agent?.taskId || agent?.bullets.find((bullet) => bullet.source.type === 'task')?.source.id
        const taskId = target?.taskId || relatedTaskID
        if (taskId && index.tasksById.has(taskId)) openTask(taskId)
        return Boolean(taskId && index.tasksById.has(taskId))
      }
      default:
        return false
    }
  }

  const sourceButton = (source: SummarySource, text: string, agentSummaries: Summary[], key: string) => {
    const available = (() => {
      switch (source.type) {
        case 'task': return index.tasksById.has(source.id)
        case 'pr': return index.prsById.has(source.id) || [...index.prsById.values()].some((pr) => String(pr.number) === source.id)
        case 'message': return workspace.tasks.some((task) => task.conversation.some((message) => message.id === source.id)) || channels.some((channel) => channel.messages.some((message) => message.id === source.id))
        case 'branch': return localWorktrees.some((worktree) => worktree.branch === source.id || worktree.name === source.id) || workspace.tasks.some((task) => task.branch === source.id)
        case 'agent_run': {
          const target = runTargets[source.id]
          const agent = agentSummaries.find((item) => item.subjectId === source.id)
          const taskID = target?.taskId || agent?.taskId || agent?.bullets.find((bullet) => bullet.source.type === 'task')?.source.id
          return Boolean((target && localTabs.some((tab) => tab.id === target.terminalId)) || (taskID && index.tasksById.has(taskID)))
        }
        default: return false
      }
    })()
    if (!available) return <span key={key}>{text}</span>
    const navigate = () => openSource(source, agentSummaries)
    const sourceName = source.type === 'pr' ? 'PR' : source.type.replace('_', ' ')
    const label = `Open ${sourceName} ${text}`
    return <button key={key} type="button" className="linkish" aria-label={label} onClick={navigate}>{text}</button>
  }

  const renderBullets = (summary: Summary, agents: Summary[]) => summary.bullets.map((bullet: SummaryBullet, i) => (
    <li key={`${summary.scope}:${summary.subjectId}:${i}`}>
      {sourceButton(bullet.source, bullet.text, agents, `${summary.scope}:${summary.subjectId}:${i}`)}
    </li>
  ))
  const team = summaries.team
  const noActivity = !team?.generatedAt
  return (
    <section className="block team-summary" aria-label="Team summary">
      <header className="team-summary-head">
        <h2>Team summary</h2>
        {team?.generatedAt && <time title={new Date(team.generatedAt).toLocaleString()}>generated {relativeTime(team.generatedAt)}</time>}
        {team?.status === 'stale' && <span>updating…</span>}
        {team?.status === 'failed' && <span>couldn't update</span>}
      </header>
      {noActivity ? <p>{emptyText(team?.status)}</p> : <>
        {team.headline && <p>{team.headline}</p>}
        {team.bullets.length > 0 && <ul>{renderBullets(team, summaries.agents)}</ul>}
        <section aria-label="Needs attention">
          <h3>Needs attention</h3>
          {summaries.attention.map((item, i) => <p key={`${item.kind}:${item.source.id}:${i}`}>
            <span>{item.severity} · </span>
            {sourceButton(item.source, item.reason, summaries.agents, `attention:${i}`)}
          </p>)}
        </section>
        <section aria-label="Branches">
          <h3>Branches</h3>
          {summaries.branches.map((branch) => <div key={branch.subjectId}>
            <p>{branch.subjectId}{branch.headline ? ` · ${branch.headline}` : ''}</p>
            {branch.status === 'stale' && <span>updating…</span>}
            {branch.status === 'failed' && <span>couldn't update</span>}
            {branch.bullets.length > 0 && <ul>{renderBullets(branch, summaries.agents)}</ul>}
          </div>)}
        </section>
        <section aria-label="Agents">
          <h3>Agents</h3>
          {summaries.agents.map((agent) => <div key={agent.subjectId}>
            <p>{agent.headline} {agentState(agent, runTargets, summaries.attention) && <span>· {agentState(agent, runTargets, summaries.attention)}</span>}</p>
            {agent.bullets.length > 0 && <ul>{renderBullets(agent, summaries.agents)}</ul>}
          </div>)}
        </section>
      </>}
    </section>
  )
}
