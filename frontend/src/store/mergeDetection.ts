import { useCallback, useRef } from 'react'
import { client } from '../client'
import { mergedPrs } from '../lib/mergeDetect'
import { useWorkspace } from './workspace'

/** Marks merged every open or draft pull request whose head reached origin/<base>. Call it
 * after a fetch or a sync: that is when origin's branches change on this device. */
export function useMergeDetection(): () => Promise<void> {
  const { workspace, dispatch } = useWorkspace()
  const prs = useRef(workspace.pullRequests)
  prs.current = workspace.pullRequests
  return useCallback(async () => {
    const open = prs.current.filter((p) => p.state === 'open' || p.state === 'draft')
    if (open.length === 0) return
    for (const id of await mergedPrs(open, (sha, base) => client.git.isMerged(sha, base))) {
      dispatch({ type: 'mark-merged', prId: id, detected: true })
    }
  }, [dispatch])
}
