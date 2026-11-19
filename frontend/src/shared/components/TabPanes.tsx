import type { CSSProperties } from 'react'
import { paneDividers, paneRects } from '../../lib/panes'
import { terminal, useTerminal, type TabLayout } from '../../store/terminal'
import { Button } from './Button'
import { useCloseTerminal } from './CloseTerminal'
import { PaneDivider } from './PaneDivider'
import { TerminalView } from './TerminalView'
import { icons } from './ui'

const position = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }): CSSProperties => ({
  position: 'absolute', left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%`,
})

/** All sessions share one stable list, including hidden tabs. Only their positions and
 * visibility change; neither a split nor a reordered tab moves an xterm to a new parent. */
export function TabPanes({ layout, visible }: { layout?: TabLayout; visible: boolean }) {
  const tabs = useTerminal((s) => s.tabs)
  const project = useTerminal((s) => s.project)
  const layouts = useTerminal((s) => s.layouts)
  const close = useCloseTerminal()
  const positions = new Map(layouts.flatMap((l) => {
    const rects = paneRects(l.root)
    return rects.map((rect) => [rect.id, { rect, layout: l, split: rects.length > 1 }] as const)
  }))
  return <>
    {tabs.filter((tab) => tab.project === project).map((tab) => {
      const pane = positions.get(tab.id)
      if (!pane) return null
      const onScreen = visible && pane.layout.id === layout?.id
      const focused = pane.layout.focus === tab.id
      return <div key={tab.id} className={`pane terminal-pane${pane.split ? ' split' : ''}${focused ? ' on' : ''}`} hidden={!onScreen}
        style={position(pane.rect)} onMouseDown={() => terminal.focusPane(tab.id)}>
        <div className="pane-actions">
          <Button variant="ghost" size="sm" iconOnly icon={icons.splitRight} aria-label="Split right" title="Split right" onClick={() => void terminal.split('row', tab.id)} />
          <Button variant="ghost" size="sm" iconOnly icon={icons.splitDown} aria-label="Split down" title="Split down" onClick={() => void terminal.split('column', tab.id)} />
          <Button variant="ghost" size="sm" iconOnly icon="×" aria-label="Close pane" title="Close pane" onClick={() => close.requestSession(tab)} />
        </div>
        <TerminalView tab={tab} visible={onScreen} focused={focused} />
      </div>
    })}
    {layout && paneDividers(layout.root).map((divider) => <div key={divider.id} className="pane-split" hidden={!visible} style={position(divider)}>
      <PaneDivider dir={divider.dir} ratio={divider.ratio} label="Resize terminal panes"
        onRatio={(ratio) => terminal.setRatio(layout.id, divider.id, ratio)} />
    </div>)}
    {close.dialog}
  </>
}
