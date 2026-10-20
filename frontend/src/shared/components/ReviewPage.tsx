import { useDomain, useUi } from '../../store/workspace'
import { PrReview } from './PrReview'

/** The pull request picked in the sidebar, or a hint to pick one. */
export function ReviewPage() {
  const { index } = useDomain()
  const { prId } = useUi()
  const pr = prId ? index.prsById.get(prId) : undefined
  if (!pr) {
    return (
      <div className="page">
        <p className="empty">Pick a pull request.</p>
      </div>
    )
  }
  return <PrReview key={pr.id} pr={pr} />
}
