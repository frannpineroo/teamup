import { icons } from './ui'

const monograms: Record<string, string> = { claude: 'C', codex: 'X', cursor: 'A', gemini: 'G', opencode: 'O' }

export function AgentIcon({ cli }: { cli: string }) {
  return <span className="agent-icon" aria-hidden="true">{monograms[cli] ?? icons.terminal}</span>
}
