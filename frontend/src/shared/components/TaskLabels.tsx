import { useState } from 'react'
import { useDomain } from '../../store/workspace'
import type { Task } from '../../types'
import { LabelChip } from './LabelChip'
import { LabelPicker } from './LabelPicker'
import { Button } from './Button'

/** A task's labels as chips, with + to pick or create more. */
export function TaskLabels({ task }: { task: Task }) {
  const { index, dispatch } = useDomain()
  const [picking, setPicking] = useState(false)
  const labels = task.labelIds.map((id) => index.labelsById.get(id)).filter((l) => l !== undefined)
  const remove = (labelId: string) => dispatch({ type: 'remove-label', taskId: task.id, labelId })
  return (
    <div className="pills">
      <ul className="label-list" aria-label="Labels">
        {labels.map((l) => (
          <li key={l.id}>
            <LabelChip label={l} onRemove={() => remove(l.id)} />
          </li>
        ))}
      </ul>
      <span style={{ position: 'relative' }}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Add label"
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
          icon="+"
        />
        {picking && (
          <div className="menu-pop">
            <LabelPicker
              selected={labels.map((l) => l.name)}
              onAdd={(name) => dispatch({ type: 'add-label', taskId: task.id, name })}
              onRemove={(name) => {
                const l = labels.find((x) => x.name.toLowerCase() === name.toLowerCase())
                if (l) remove(l.id)
              }}
            />
          </div>
        )}
      </span>
    </div>
  )
}
