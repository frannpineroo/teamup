import { LABEL_COLORS, type LabelColor } from '../../domain/types'
import type { Label } from '../../types'

export const LABEL_VAR = Object.fromEntries(LABEL_COLORS.map((c) => [c, `var(--label-${c})`])) as Record<LabelColor, string>

/** A label as a colored chip; with `onRemove`, a × takes it off. */
export function LabelChip({ label, onRemove }: { label: Label; onRemove?: () => void }) {
  return (
    <span className="label-chip" style={{ ['--chip-color' as string]: LABEL_VAR[label.color] }}>
      {label.name}
      {onRemove && (
        <button type="button" aria-label={`Remove label ${label.name}`} onClick={onRemove}>
          ×
        </button>
      )}
    </span>
  )
}
