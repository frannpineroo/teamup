import { useState } from 'react'
import { useSession } from '../store/session'
import { useDomain } from '../store/workspace'
import { Personalization } from '../shared/components/settings/Personalization'
import { Account } from '../shared/components/settings/Account'
import { ProjectForm } from '../shared/components/settings/ProjectForm'
import { ThisComputer } from '../shared/components/settings/ThisComputer'
import { Members } from '../shared/components/settings/Members'
import { LeaveProject } from '../shared/components/settings/LeaveProject'
import { DangerZone } from '../shared/components/settings/DangerZone'
import { Invitations } from '../shared/components/settings/Invitations'

type Section = 'personalization' | 'account' | 'general' | 'members' | 'invitations' | 'danger'

/** App settings, then the open project's. Opens in Personalization. */
export function Settings() {
  const { workspace, workspaceRole, gitFolder, currentUserId } = useDomain()
  const { session } = useSession()
  const [section, setSection] = useState<Section>('personalization')
  const canAdmin = workspaceRole === 'owner' || workspaceRole === 'admin'
  const name = session.workspaces.find((w) => w.id === workspace.id)?.name ?? workspace.name
  const item = (id: Section, label: string) => (
    <button type="button" className={section === id ? 'on' : ''} aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>
      {label}
    </button>
  )
  return (
    <section className="settings" data-testid="settings">
      <nav className="settings-nav" aria-label="Settings sections">
        <h2>App</h2>
        {item('personalization', 'Personalization')}
        {item('account', 'Account')}
        <h2 title={name}>{name}</h2>
        {item('general', 'General')}
        {item('members', 'Members')}
        {canAdmin && item('invitations', 'Invitations')}
        {workspaceRole === 'owner' && item('danger', 'Danger zone')}
      </nav>
      <div className="settings-body">
        {section === 'personalization' && <Personalization />}
        {section === 'account' && <Account />}
        {section === 'general' && (
          <>
            <h1>General</h1>
            <ProjectForm key={workspace.id} canAdmin={canAdmin} />
            <ThisComputer folder={gitFolder} />
          </>
        )}
        {section === 'members' && (
          <>
            <Members workspaceId={workspace.id} myRole={workspaceRole} myId={currentUserId} />
            <LeaveProject workspaceId={workspace.id} myId={currentUserId} />
          </>
        )}
        {section === 'invitations' && canAdmin && <Invitations workspaceId={workspace.id} canInviteOwners={workspaceRole === 'owner'} />}
        {section === 'danger' && workspaceRole === 'owner' && <DangerZone workspaceId={workspace.id} name={name} />}
      </div>
    </section>
  )
}
