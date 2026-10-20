import { displayName } from '../../lib/names'
import { useDomain } from '../../store/workspace'
import type { ReviewVerdict } from '../../types'

/** One chip per reviewer: their latest decision, grey when it was made on an older head. */
export function VerdictChips({ verdicts }: { verdicts: ReviewVerdict[] }) {
  const { index } = useDomain()
  if (verdicts.length === 0) return null
  return (
    <span className="verdicts">
      {verdicts.map((v) => {
        const who = index.membersById.get(v.actorId)
        return (
          <span key={v.actorId} className={`verdict ${v.decision}${v.stale ? ' stale' : ''}`} title={v.note}>
            {who ? displayName(who) : v.actorId}: {v.decision === 'accepted' ? 'Approved' : 'Changes requested'}
            {v.stale && ' · previous version'}
          </span>
        )
      })}
    </span>
  )
}
