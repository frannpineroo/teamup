import { useEffect, useRef, useState } from 'react'
import type { GitChange } from '../client/types'

/** Which changed files go into the next commit. A path seen for the first time comes in
 * picked; only paths still present can stay unpicked. */
export function useChangeSelection(changes: GitChange[]) {
  const [unpicked, setUnpicked] = useState<Set<string>>(new Set())
  const known = useRef<Set<string>>(new Set())

  useEffect(() => {
    const paths = new Set(changes.map((c) => c.path))
    setUnpicked((prev) => new Set([...prev].filter((p) => paths.has(p) && known.current.has(p))))
    known.current = paths
  }, [changes])

  return {
    picked: changes.filter((c) => !unpicked.has(c.path)).map((c) => c.path),
    isPicked: (path: string) => !unpicked.has(path),
    toggle: (path: string) =>
      setUnpicked((prev) => {
        const next = new Set(prev)
        if (next.has(path)) next.delete(path)
        else next.add(path)
        return next
      }),
    all: () => setUnpicked(new Set()),
    none: () => setUnpicked(new Set(changes.map((c) => c.path))),
  }
}
