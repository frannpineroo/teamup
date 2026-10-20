import { useState } from 'react'
import { Button } from './Button'

/** The box under a diff line; ⌘↩ sends. */
export function CommentBox({ onCancel, onSend }: { onCancel(): void; onSend(body: string): void }) {
  const [body, setBody] = useState('')
  const send = () => body.trim() && onSend(body.trim())
  return (
    <div className="pr-comment-box">
      <textarea
        aria-label="Comment"
        autoFocus
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            send()
          }
          if (e.key === 'Escape') onCancel()
        }}
      />
      <div className="composer-row">
        <Button size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!body.trim()} onClick={send}>
          Comment
        </Button>
      </div>
    </div>
  )
}
