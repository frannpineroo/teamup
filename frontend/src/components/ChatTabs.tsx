import { useWorkspace } from '../store/workspace'

export function ChatTabs() {
  const { chats, activeChatId, splitChatIds, workspace, currentUser, dispatch } = useWorkspace()

  return (
    <div className="chat-tabs">
      {chats.map((session) => {
        const owner = workspace.members.find((m) => m.id === session.ownerId)
        const watchers = session.watcherIds
          .map((id) => workspace.members.find((m) => m.id === id))
          .filter(Boolean)
        return (
          <div
            key={session.id}
            className={`chat-tab${session.id === activeChatId ? ' on' : ''}${splitChatIds.includes(session.id) ? ' split' : ''}`}
          >
            <button type="button" onClick={() => dispatch({ type: 'select-chat-tab', id: session.id })}>
              <span>{session.title}</span>
              <span className="tab-people">
                {owner && <i title={owner.name}>{owner.initials[0]}</i>}
                {watchers.map((person) =>
                  person ? (
                    <i key={person.id} title={person.name}>
                      {person.initials[0]}
                    </i>
                  ) : null,
                )}
              </span>
            </button>
            {chats.length > 1 && session.ownerId === currentUser.id && (
              <button
                className="tab-x"
                type="button"
                onClick={() => dispatch({ type: 'close-chat-tab', id: session.id })}
              >
                ×
              </button>
            )}
          </div>
        )
      })}
      <button
        className="chat-tab add"
        type="button"
        onClick={() => dispatch({ type: 'new-chat-tab' })}
      >
        +
      </button>
    </div>
  )
}
