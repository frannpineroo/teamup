import { useSession } from '../store/session'
import { useDomain, useUi } from '../store/workspace'
import { Editor } from '../shared/components/settings/Editor'
import { Appearance } from '../shared/components/settings/Appearance'
import { Account } from '../shared/components/settings/Account'
import { ProjectForm } from '../shared/components/settings/ProjectForm'
import { ThisComputer } from '../shared/components/settings/ThisComputer'
import { Members } from '../shared/components/settings/Members'
import { LeaveProject } from '../shared/components/settings/LeaveProject'
import { DangerZone } from '../shared/components/settings/DangerZone'
import { Invitations } from '../shared/components/settings/Invitations'
import { Labels } from '../shared/components/settings/Labels'

/** App settings, then the open project's; the section is picked in the sidebar. Opens in
 * Account. */
export function Settings() {
  const { workspace, workspaceRole, gitFolder, currentUserId } = useDomain()
  const { session } = useSession()
  const { settingsSection: section } = useUi()
  const canAdmin = workspaceRole === 'owner' || workspaceRole === 'admin'
  const name = session.workspaces.find((w) => w.id === workspace.id)?.name ?? workspace.name
  return (
    <section className="settings" data-testid="settings">
      <div className="settings-body">
        {section === 'account' && <Account />}
        {section === 'appearance' && <Appearance />}
        {section === 'editor' && <Editor />}
        {section === 'general' && (
          <>
            <h1>General</h1>
            <ProjectForm key={workspace.id} canAdmin={canAdmin} />
            <ThisComputer folder={gitFolder} />
          </>
        )}
        {section === 'labels' && <Labels canAdmin={canAdmin} />}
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
