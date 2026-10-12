import { useState } from 'react'
import { useDomain } from '../../store/workspace'
import { Button } from './Button'

/** The server's limit for a label name. */
const MAX_NAME = 40

/** Pick labels from the project's catalog by name, or create one by typing a new name.
 * Names compare ignoring case, so an existing label is never created twice. */
export function LabelPicker({
  selected,
  onAdd,
  onRemove,
}: {
  selected: string[]
  onAdd: (name: string) => void
  onRemove: (name: string) => void
}) {
  const { workspace } = useDomain()
  const [query, setQuery] = useState('')
  const q = query.trim().toLowerCase()
  const isOn = (name: string) => selected.some((s) => s.toLowerCase() === name.toLowerCase())
  const pending = selected.filter((s) => !workspace.labels.some((l) => l.name.toLowerCase() === s.toLowerCase()))
  const names = [...workspace.labels.map((l) => l.name), ...pending]
  const shown = names.filter((n) => n.toLowerCase().includes(q))
  const exact = names.find((n) => n.toLowerCase() === q)
  const creatable = q !== '' && !exact && query.trim().length <= MAX_NAME
  const create = () => {
    onAdd(query.trim())
    setQuery('')
  }
  return (
    <div className="label-picker">
      <input
        aria-label="Search labels"
        placeholder="Label…"
        maxLength={MAX_NAME}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || !q) return
          e.preventDefault()
          if (exact) {
            if (!isOn(exact)) onAdd(exact)
            setQuery('')
          } else if (creatable) create()
        }}
      />
      <div className="label-picker-list">
        {shown.map((name) => (
          <label key={name} className="check-row">
            <input type="checkbox" aria-label={name} checked={isOn(name)} onChange={() => (isOn(name) ? onRemove(name) : onAdd(name))} />
            {name}
          </label>
        ))}
        {creatable && (
          <Button type="button" onClick={create}>
            Create “{query.trim()}”
          </Button>
        )}
      </div>
    </div>
  )
}
