import { displayName } from '../../lib/names'
import { useDomain } from '../../store/workspace'
import type { Message } from '../../types'

/** One line comment; with `located`, it also says where it was made. */
export function PrComment({ message, located }: { message: Message; located?: boolean }) {
  const { index } = useDomain()
  const author = index.membersById.get(message.authorId)
  return (
    <div className="pr-comment">
      <div className="mute">
        <b>{author ? displayName(author) : message.authorId}</b>
        {located && message.anchor && <span className="pr-where">{`${message.anchor.filePath}:${message.anchor.line}`}</span>}
      </div>
      <p>{message.body}</p>
    </div>
  )
}
