import { useState } from 'react'
import { displayName } from '../../lib/names'
import { useWorkspace } from '../../store/workspace'
import type { Channel } from '../../types'
import { Dialog } from './Dialog'

export function NewGroupDialog({ onClose }: { onClose: () => void }) {
  const { workspace, currentUserId, dispatch } = useWorkspace()
  const [title, setTitle] = useState('')
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const people = workspace.members.filter((m) => m.kind === 'human' && m.id !== currentUserId)
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  return (
    <Dialog label="New group" onClose={onClose}>
      <form
        className="modal-body"
        onSubmit={(e) => {
          e.preventDefault()
          if (!title.trim()) return
          dispatch({ type: 'create-group', title, memberIds: [...picked] })
          onClose()
        }}
      >
        <input autoFocus aria-label="Group name" placeholder="Group name" value={title} onChange={(e) => setTitle(e.target.value)} />
        <fieldset className="pick-people">
          <legend>People</legend>
          {people.map((m) => (
            <label key={m.id}>
              <input type="checkbox" checked={picked.has(m.id)} onChange={() => toggle(m.id)} />
              {displayName(m)}
            </label>
          ))}
          {people.length === 0 && <div className="empty">Nobody else in this project yet.</div>}
        </fieldset>
        <div className="composer-row">
          <span />
          <button className="btn primary" type="submit" disabled={!title.trim()}>
            Create group
          </button>
        </div>
      </form>
    </Dialog>
  )
}

export function GroupMembersDialog({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const { workspace, index, currentUserId, dispatch } = useWorkspace()
  const [title, setTitle] = useState(channel.title)
  const isOwner = channel.ownerIds.includes(currentUserId)
  const [heir, setHeir] = useState(channel.participantIds.find((id) => id !== currentUserId) ?? '')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const inGroup = new Set(channel.participantIds)
  const others = workspace.members.filter((m) => m.kind === 'human' && !inGroup.has(m.id))
  return (
    <Dialog label={`Members of ${channel.title}`} onClose={onClose}>
      <div className="modal-body">
        <form
          className="composer-row"
          onSubmit={(e) => {
            e.preventDefault()
            if (title.trim() && title.trim() !== channel.title) dispatch({ type: 'rename-group', threadId: channel.id, title })
          }}
        >
          <input aria-label="Group name" value={title} onChange={(e) => setTitle(e.target.value)} />
          <button className="btn" type="submit" disabled={!title.trim()}>
            Rename
          </button>
        </form>
        <h2>In this group</h2>
        {channel.participantIds.map((id) => {
          const m = index.membersById.get(id)
          const name = m ? displayName(m) : id
          return (
            <div key={id} className="row-btn">
              <span>
                {name}
                {channel.ownerIds.includes(id) && <span className="mute"> · owner</span>}
              </span>
              {isOwner && id !== currentUserId && (
                <button className="btn" type="button" aria-label={`Remove ${name}`} onClick={() => dispatch({ type: 'remove-group-member', threadId: channel.id, memberId: id })}>
                  Remove
                </button>
              )}
            </div>
          )
        })}
        {others.length > 0 && <h2>Add people</h2>}
        {others.map((m) => (
          <div key={m.id} className="row-btn">
            <span>{displayName(m)}</span>
            <button className="btn" type="button" aria-label={`Add ${displayName(m)}`} onClick={() => dispatch({ type: 'add-group-member', threadId: channel.id, memberId: m.id })}>
              Add
            </button>
          </div>
        ))}
        {isOwner && channel.participantIds.length > 1 && (
          <div className="composer-row">
            <label>
              New owner
              <select value={heir} onChange={(e) => setHeir(e.target.value)}>
                {channel.participantIds
                  .filter((id) => id !== currentUserId)
                  .map((id) => {
                    const m = index.membersById.get(id)
                    return (
                      <option key={id} value={id}>
                        {m ? displayName(m) : id}
                      </option>
                    )
                  })}
              </select>
            </label>
            <button
              className="btn"
              type="button"
              disabled={!heir}
              onClick={() => dispatch({ type: 'transfer-group', threadId: channel.id, memberId: heir })}
            >
              Transfer
            </button>
          </div>
        )}
        {isOwner && (
          <div className="composer-row">
            {confirmDelete ? (
              <>
                <p>Delete {channel.title} and its messages?</p>
                <button
                  className="btn danger"
                  type="button"
                  onClick={() => {
                    dispatch({ type: 'delete-group', threadId: channel.id })
                    onClose()
                  }}
                >
                  Delete group
                </button>
              </>
            ) : (
              <>
                <span />
                <button className="btn" type="button" onClick={() => setConfirmDelete(true)}>
                  Delete group…
                </button>
              </>
            )}
          </div>
        )}
        <div className="composer-row">
          <span />
          <button
            className="btn danger"
            type="button"
            onClick={() => {
              dispatch({ type: 'remove-group-member', threadId: channel.id, memberId: currentUserId })
              onClose()
            }}
          >
            Leave group
          </button>
        </div>
      </div>
    </Dialog>
  )
}
