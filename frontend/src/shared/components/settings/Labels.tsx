import { useState } from 'react'
import { LABEL_COLORS, type LabelColor } from '../../../domain/types'
import { useDomain } from '../../../store/workspace'
import type { Label } from '../../../types'
import { LABEL_VAR } from '../LabelChip'
import { ConfirmDialog } from './ConfirmDialog'
import { Button } from '../Button'

/** The project's label catalog. Everyone sees it and can add labels; project admins rename,
 * recolor and delete them. */
export function Labels({ canAdmin }: { canAdmin: boolean }) {
  const { workspace, dispatch } = useDomain()
  const [draft, setDraft] = useState('')
  const [deleting, setDeleting] = useState<Label | null>(null)
  const count = (id: string) => workspace.tasks.filter((t) => t.labelIds.includes(id)).length
  const plural = (n: number) => `${n} task${n === 1 ? '' : 's'}`
  const add = () => {
    dispatch({ type: 'create-label', name: draft })
    setDraft('')
  }
  return (
    <div className="settings-block">
      <h1>Labels</h1>
      <div className="composer-row">
        <input
          aria-label="New label"
          placeholder="New label"
          maxLength={40}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add()
          }}
        />
        <Button type="button" onClick={add}>
          Add
        </Button>
      </div>
      {workspace.labels.length === 0 && <div className="empty">No labels yet.</div>}
      <ul aria-label="Labels" className="settings-list">
        {workspace.labels.map((l) => (
          <li key={l.id} aria-label={l.name}>
            <span className="priority-dot" style={{ ['--dot-color' as string]: LABEL_VAR[l.color] }} />
            {canAdmin ? (
              <>
                <input
                  key={l.name}
                  aria-label="Label name"
                  maxLength={40}
                  defaultValue={l.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim()
                    if (name && name !== l.name) dispatch({ type: 'update-label', labelId: l.id, patch: { name } })
                  }}
                />
                <select
                  aria-label="Label color"
                  value={l.color}
                  onChange={(e) => dispatch({ type: 'update-label', labelId: l.id, patch: { color: e.target.value as LabelColor } })}
                >
                  {LABEL_COLORS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </>
            ) : (
              <b>{l.name}</b>
            )}
            <span className="mute">{plural(count(l.id))}</span>
            {canAdmin && (
              <Button type="button" aria-label={`Delete ${l.name}`} onClick={() => setDeleting(l)}>
                Delete
              </Button>
            )}
          </li>
        ))}
      </ul>
      {deleting && (
        <ConfirmDialog
          label="Delete label"
          text={`Remove “${workspace.labels.find((x) => x.id === deleting.id)?.name ?? deleting.name}” from ${plural(count(deleting.id))}?`}
          confirm="Delete"
          onConfirm={() => {
            dispatch({ type: 'delete-label', labelId: deleting.id })
            setDeleting(null)
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
