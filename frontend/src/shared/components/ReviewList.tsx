import { displayName } from '../../lib/names'
import { needsReview } from '../../store/selectors'
import { useDomain, useUi } from '../../store/workspace'
import type { PullRequest } from '../../types'
import { SideSection } from './SideSection'

/** Pull requests in the sidebar: the ones waiting on me first, then by state. */
export function ReviewList() {
  const { workspace, index, currentUserId, openPr } = useDomain()
  const { prId } = useUi()
  const prs = workspace.pullRequests
  const sections: { id: string; title: string; rows: PullRequest[]; open?: boolean }[] = [
    { id: 'reviews-needs', title: 'Needs your review', rows: prs.filter((p) => needsReview(p, currentUserId)) },
    { id: 'reviews-open', title: 'Open', rows: prs.filter((p) => p.state === 'open') },
    { id: 'reviews-draft', title: 'Draft', rows: prs.filter((p) => p.state === 'draft') },
    { id: 'reviews-done', title: 'Done', rows: prs.filter((p) => p.state === 'merged' || p.state === 'closed'), open: false },
  ]
  return (
    <>
      {sections.map((s) => (
        <SideSection key={s.id} id={s.id} title={`${s.title} · ${s.rows.length}`} defaultOpen={s.open ?? true}>
          {s.rows.length === 0 && <p className="side-empty">None</p>}
          {s.rows.map((p) => {
            const author = index.membersById.get(p.authorId)
            return (
              <div key={p.id} className="side-row">
                <button type="button" className={`side-row-main${p.id === prId ? ' on' : ''}`} aria-label={`#${p.number} ${p.title}`} onClick={() => openPr(p.number)}>
                  <span className="mute">#{p.number}</span>
                  <b>{p.title}</b>
                  <span className="mute">
                    {author ? displayName(author) : p.authorId}
                    {p.comments > 0 && ` · ${p.comments}`}
                  </span>
                </button>
              </div>
            )
          })}
        </SideSection>
      ))}
    </>
  )
}
