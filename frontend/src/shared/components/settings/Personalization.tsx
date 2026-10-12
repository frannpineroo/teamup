import { terminal, useTerminal } from '../../../store/terminal'

export function Personalization() {
  const layout = useTerminal((s) => s.layout)
  return (
    <>
      <h1>Personalization</h1>
      <div className="settings-block">
        <h2>Terminal tabs</h2>
        <p className="mute">Where open terminals are listed.</p>
        <div className="segmented" role="radiogroup" aria-label="Terminal tabs">
          {(['sidebar', 'tabs'] as const).map((l) => (
            <button key={l} type="button" role="radio" aria-checked={layout === l} onClick={() => terminal.setLayout(l)}>
              {l === 'sidebar' ? 'Sidebar' : 'Tabs'}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
