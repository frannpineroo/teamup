import { useState } from 'react'
import { type FolderState } from '../../../store/workspace'
import { LinkRepo } from '../LinkRepo'
import { Button } from '../Button'

export function ThisComputer({ folder }: { folder: FolderState }) {
  const [relinking, setRelinking] = useState(false)
  const path = folder.status === 'ready' && folder.folder.state !== 'none' ? folder.folder.path : null
  return (
    <div className="settings-block">
      <h2 className="section-head">This computer</h2>
      {relinking ? (
        <LinkRepo missing={folder.status === 'ready' && folder.folder.state === 'missing'} onCancel={() => setRelinking(false)} />
      ) : (
        <>
          <p>
            {path ? <code>{path}</code> : <span className="mute">Not linked</span>}
            {folder.status === 'ready' && folder.folder.state === 'missing' && <span className="mute"> (folder not found)</span>}
          </p>
          <Button type="button" onClick={() => setRelinking(true)}>
            Change folder…
          </Button>
        </>
      )}
    </div>
  )
}

