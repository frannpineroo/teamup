import { useSession } from '../../store/session'
import { useDomain, useUi } from '../../store/workspace'
import type { SettingsSection } from '../../types'

/** Settings sections in the sidebar: the app's, then the open project's. */
export function SettingsNav() {
  const { workspace, workspaceRole, dispatch } = useDomain()
  const { settingsSection } = useUi()
  const { session } = useSession()
  const canAdmin = workspaceRole === 'owner' || workspaceRole === 'admin'
  const name = session.workspaces.find((w) => w.id === workspace.id)?.name ?? workspace.name
  const item = (id: SettingsSection, label: string) => (
    <button
      type="button"
      className={settingsSection === id ? 'on' : ''}
      aria-current={settingsSection === id ? 'page' : undefined}
      onClick={() => dispatch({ type: 'set-settings-section', section: id })}
    >
      {label}
    </button>
  )
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      <h2>App</h2>
      {item('account', 'Account')}
      {item('appearance', 'Appearance')}
      {item('editor', 'Editor')}
      <h2 title={name}>{name}</h2>
      {item('general', 'General')}
      {item('labels', 'Labels')}
      {item('members', 'Members')}
      {canAdmin && item('invitations', 'Invitations')}
      {workspaceRole === 'owner' && item('danger', 'Danger zone')}
    </nav>
  )
}
