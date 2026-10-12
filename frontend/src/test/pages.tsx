import { useEffect, type ReactNode } from 'react'
import type { View } from '../types'

/** A page as the app shows it: the shared sidebar next to the view, with the store already
 * on that view (the sidebar lists what the current view needs). Import after `freshClient`,
 * like any view, so it shares the provider's module graph. */
export async function page(view: Exclude<View, 'terminal' | 'overview'>, render: () => Promise<ReactNode>) {
  const [{ Sidebar }, { useDomain }] = await Promise.all([import('../shared/components/Sidebar'), import('../store/workspace')])
  const content = await render()
  function OnView({ children }: { children: ReactNode }) {
    const { view: current, openView } = useDomain()
    useEffect(() => {
      if (current !== view) openView(view)
      // Only on mount: tests navigate on their own afterwards.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return <>{children}</>
  }
  return (
    <OnView>
      <Sidebar onCollapse={() => {}} />
      <div data-scroll-root>{content}</div>
    </OnView>
  )
}
