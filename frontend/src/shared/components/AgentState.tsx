export function AgentState({ state }: { state: 'working' | 'waiting' }) {
  return <span className={`agent-state ${state}`} role="img" aria-label={state === 'working' ? 'Working' : 'Waiting'} />
}
