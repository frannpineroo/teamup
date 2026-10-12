# Fase 12 · Revisión de código — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: superpowers:executing-plans (el usuario implementa en
> la sesión, sin subagentes; revisión final de rama con un subagente nuevo). Los pasos usan
> checkbox (`- [ ]`).

**Objetivo:** PRs propias de teamup ligadas a tareas, con diff contra la base calculado en el
clone, comentarios por línea en el hilo de la tarea, aprobar o pedir cambios, detección de
merge y una vista Reviews; antes, un componente `Button` único y el panel Git estilo Orca.

**Arquitectura:** el server suma `pr.create` / `pr.update`, reconvierte `review.decide` a
decisiones por PR y acepta un ancla en `message.create`; `git.push` mueve el `head_sha` de la
PR de esa rama. El desktop suma `Compare`, `DefaultBase` e `IsMerged` en `gitsvc` y los
expone en el bridge. El frontend aplica los ops nuevos, proyecta un view model de PR con
veredictos y comentarios, crea el hilo de la tarea con el primer mensaje y dibuja Reviews.
Cada op cambia una entidad; los efectos cruzados (estado de la tarea, mensaje de la
decisión, hilo) viajan como ops comunes en el mismo lote.

**Stack:** Go (server: pgx + goose; desktop: go-git + git del sistema); React 19 +
TypeScript, Vitest + Testing Library (jsdom), oxlint. Comandos: desde `server/`,
`go test ./...` (con `TEAMUP_TEST_DB_URL` para Postgres); desde `desktop/`, `go test ./...`;
desde `frontend/`, `npx vitest run`, `npx tsc -b`, `npm run lint`.

**Spec:** `docs/superpowers/specs/2026-10-12-fase-12-revision-design.md`

## Restricciones globales

- Specs normativas: `shared/api.md` y `shared/entities.md` cambian en la misma tarea que el
  código que las implementa.
- Migración nueva `server/migrations/00009_pull_request_review.sql`; ninguna migración
  mergeada se edita.
- `memstore` y `pgstore` cambian juntos y los dos pasan `internal/store/storetest`.
- Sin dependencias nuevas (ni Go ni npm).
- Componentes en `frontend/src/shared/components/`; las vistas solo componen
  (`views/views.test.ts`).
- Textos de UI en inglés; comentarios de código en inglés; docs en español.
- Textos exactos: "Open PR", "Reviews", "Needs your review", "Open", "Draft", "Done",
  "Approve", "Request changes", "Ready for review", "Convert to draft", "Mark merged",
  "Close", "previous version", "Outdated", "Branch not on origin",
  "Base branch not on origin", "New commits on origin", "Conversation", "Approved",
  "Requested changes: <note>", "Show diff", "Binary file", "Create as draft",
  "Pick a pull request.", "The task was deleted.", "Message".
- Título de PR: 1-200 caracteres tras trim. Diff colapsado cuando
  `additions + deletions > 2000`.
- Ids fijos de la detección de merge: `pr-merged-<prId>` (el `pr.update`) y
  `pr-merged-<prId>-task` (el `task.update`).
- Hilo de una tarea: `entityId` `thread-task-<taskId>`, `kind: 'task'`,
  `subjectId: <taskId>`, `visibility: 'team'`.
- Una tarea = un commit local, mensaje en español terminado en `(fase 12)`, con la línea
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Foco de revisión

1. Dos personas abren PR para la misma tarea a la vez: la segunda recibe `invalid` y no
   queda una segunda PR abierta (test en Tarea 4).
2. El autor pushea después de un "Request changes": la decisión queda `stale`, se ve como
   "previous version" y la PR vuelve a *Needs your review* de ese revisor (test en Tarea 6).
3. Un comentario sobre una línea borrada (`side: old`) se dibuja bajo esa línea borrada y no
   bajo la línea nueva con el mismo número (test en Tarea 8).
4. Rutas con espacios o acentos en `Compare` no se rompen al parsear la salida de git
   (`-z`) (test en Tarea 5).
5. Dos desktops detectan el mismo merge: el segundo lote es una repetición (mismos ids de
   op) y no hay error ni evento duplicado (test en Tarea 4 y Tarea 9).

---

### Tarea 1: Componente `Button` y reemplazo en toda la app

**Files:**
- Create: `frontend/src/shared/components/Button.tsx`
- Create: `frontend/src/shared/components/Button.test.tsx`
- Create: `frontend/src/shared/components/buttons.test.ts`
- Modify: `frontend/src/index.css`
- Modify (reemplazo de clases): `shared/components/AgentNote.tsx`, `BootScreen.tsx`,
  `ChangesPanel.tsx`, `CloseTerminal.tsx`, `Conversation.tsx`, `CreateTaskDialog.tsx`,
  `DatabasePage.tsx`, `GitErrorBanner.tsx`, `GroupDialogs.tsx`, `LabelPicker.tsx`,
  `LeaveDialog.tsx`, `LinkRepo.tsx`, `NewTerminalButton.tsx`, `Notifications.tsx`,
  `PriorityPill.tsx`, `ProjectDialogs.tsx`, `ProjectSwitcher.tsx`, `RightPanel.tsx`,
  `SchemaBar.tsx`, `Sidebar.tsx`, `Start.tsx`, `SyncControls.tsx`, `TaskBoard.tsx`,
  `TaskCard.tsx`, `TaskFilters.tsx`, `TaskLabels.tsx`, `TaskList.tsx`, `TeamHeader.tsx`,
  `TeamList.tsx`, `WorkOnThis.tsx`, `ui.tsx` (`MemberChip`),
  `settings/Account.tsx`, `settings/ConfirmDialog.tsx`, `settings/DangerZone.tsx`,
  `settings/Invitations.tsx`, `settings/Labels.tsx`, `settings/LeaveProject.tsx`,
  `settings/Members.tsx`, `settings/ProjectForm.tsx`, `settings/ThisComputer.tsx`;
  `views/Desk.tsx`, `views/FileView.tsx`, `views/Tasks.tsx`, `views/TaskDetail.tsx`.

**Interfaces:**
- Produces: `Button` (`shared/components/Button.tsx`):
  ```ts
  type ButtonProps = {
    variant?: 'default' | 'primary' | 'danger' | 'ghost'
    size?: 'sm' | 'md'
    icon?: ReactNode
    iconOnly?: boolean
  } & ComponentPropsWithRef<'button'>
  ```
  Clases que pone: `button`, la variante, el tamaño, `icon-only` si corresponde, más
  `className`. Las tareas siguientes usan `Button` para todo botón con forma de caja.

- [ ] **Step 1: Test del componente**

`frontend/src/shared/components/Button.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button } from './Button'

describe('Button', () => {
  it('is a type=button with the shape classes', () => {
    render(<Button>Save</Button>)
    const b = screen.getByRole('button', { name: 'Save' })
    expect(b.getAttribute('type')).toBe('button')
    expect(b.className.split(' ')).toEqual(['button', 'default', 'md'])
  })

  it('takes variant, size and extra classes', () => {
    render(
      <Button variant="primary" size="sm" className="on">
        Go
      </Button>,
    )
    expect(screen.getByRole('button', { name: 'Go' }).className.split(' ')).toEqual(['button', 'primary', 'sm', 'on'])
  })

  it('puts the icon before the label, hidden from assistive tech', () => {
    render(<Button icon={<svg data-testid="ic" />}>Open PR</Button>)
    const b = screen.getByRole('button', { name: 'Open PR' })
    expect(b.firstElementChild?.getAttribute('aria-hidden')).toBe('true')
    expect(b.firstElementChild?.contains(screen.getByTestId('ic'))).toBe(true)
  })

  it('iconOnly is square and needs an aria-label', () => {
    render(<Button iconOnly aria-label="Fetch" icon={<svg />} />)
    expect(screen.getByRole('button', { name: 'Fetch' }).className).toContain('icon-only')
    expect(() => render(<Button iconOnly icon={<svg />} />)).toThrow(/aria-label/)
  })

  it('passes the rest through', () => {
    render(
      <Button disabled title="Nothing to push">
        Push
      </Button>,
    )
    const b = screen.getByRole('button', { name: 'Push' }) as HTMLButtonElement
    expect(b.disabled).toBe(true)
    expect(b.title).toBe('Nothing to push')
  })
})
```

- [ ] **Step 2: Correr y ver que falla**

Run (desde `frontend/`): `npx vitest run src/shared/components/Button.test.tsx`
Expected: FAIL, `Failed to resolve import "./Button"`.

- [ ] **Step 3: Implementar `Button`**

`frontend/src/shared/components/Button.tsx`:

```tsx
import type { ComponentPropsWithRef, ReactNode } from 'react'

type ButtonProps = {
  variant?: 'default' | 'primary' | 'danger' | 'ghost'
  size?: 'sm' | 'md'
  /** Drawn before the label; hidden from assistive tech. */
  icon?: ReactNode
  /** Square, icon only: needs an aria-label. */
  iconOnly?: boolean
} & ComponentPropsWithRef<'button'>

/** The one button shape: a 6px-radius rectangle of fixed height whose label is centered and
 * never wraps. Rows, menu items and text links are not buttons in this sense. */
export function Button({ variant = 'default', size = 'md', icon, iconOnly, className, type = 'button', children, ...rest }: ButtonProps) {
  if (iconOnly && !rest['aria-label']) throw new Error('Button: iconOnly needs an aria-label')
  const classes = ['button', variant, size, iconOnly ? 'icon-only' : '', className ?? ''].filter(Boolean).join(' ')
  return (
    <button type={type} className={classes} {...rest}>
      {icon && (
        <span className="button-icon" aria-hidden="true">
          {icon}
        </span>
      )}
      {!iconOnly && children}
    </button>
  )
}
```

- [ ] **Step 4: CSS del botón**

En `frontend/src/index.css`, reemplazar el bloque `.btn { … }`, `.btn:hover`, `.btn.primary`
y `.btn.danger` (líneas ~1011-1029) por:

```css
.button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: none;
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--bg-2);
  color: var(--text);
  font-size: 13px;
  line-height: 1;
  white-space: nowrap;
}
.button.sm { height: 24px; padding: 0 8px; font-size: 12px; gap: 5px; }
.button.icon-only { width: 28px; padding: 0; }
.button.sm.icon-only { width: 24px; }
.button:hover:not(:disabled) { border-color: var(--line-2); }
.button.primary { background: var(--text); border-color: var(--text); color: var(--bg); }
.button.primary:hover:not(:disabled) { background: color-mix(in srgb, var(--text) 85%, var(--bg)); }
.button.danger { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 45%, var(--line)); }
.button.ghost { background: none; border-color: transparent; color: var(--text-2); }
.button.ghost:hover:not(:disabled) { background: var(--bg-2); color: var(--text); }
.button.on { background: var(--bg-3); border-color: var(--line-2); color: var(--text); }
.button:disabled { opacity: 0.5; cursor: default; }
.button-icon { display: inline-flex; }
.button-icon svg,
.button.icon-only svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.4; }
```

Borrar también `.link-btn`, `.link-btn:hover`, `.chip`, `.chip:hover`, `.chip.on`,
`.pill.on` y `.pill:hover` (la clase `.pill` queda solo para los `<span>`/`<input>` que no
son botones: `DuePill`, `TaskCard`, el input de rama de `TaskDetail`). Todo selector
compuesto con `.btn`, `.icon-btn`, `.link-btn` o `.chip` (por ejemplo
`.task-column-head .icon-btn`, `.composer-row .btn`) pasa a `.button` con el mismo cuerpo.
Para encontrarlos: `grep -nE '\.(btn|icon-btn|link-btn|chip)\b' src/index.css` debe quedar
vacío al terminar.

- [ ] **Step 5: Test guardián**

`frontend/src/shared/components/buttons.test.ts`:

```ts
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return name.endsWith('.tsx') && !name.includes('.test.') ? [path] : []
  })
}

/** Every `<button …>` opening tag, with braces balanced so an arrow's `>` does not end it. */
function buttonTags(src: string): string[] {
  const tags: string[] = []
  let from = 0
  for (;;) {
    const start = src.indexOf('<button', from)
    if (start < 0) return tags
    let depth = 0
    let i = start
    for (; i < src.length; i++) {
      const c = src[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth === 0) break
    }
    tags.push(src.slice(start, i + 1))
    from = i + 1
  }
}

const LEGACY = /\b(?:icon-btn|link-btn)\b|className=(?:"|\{`|\{')(?:[^"`']*\s)?btn(?=[\s"`'])/

describe('buttons', () => {
  const files = sources(root).map((f) => [relative(root, f), f] as const)
  it.each(files)('%s uses Button, not the old button classes', (_name, file) => {
    const src = readFileSync(file, 'utf8')
    expect(src).not.toMatch(LEGACY)
    expect(buttonTags(src).filter((tag) => /\b(?:pill|chip)\b/.test(tag))).toEqual([])
  })
})
```

Run: `npx vitest run src/shared/components/buttons.test.ts`
Expected: FAIL en los archivos de la lista de **Files**.

- [ ] **Step 6: Reemplazar los botones**

Regla por clase (importar `Button` desde `./Button`, `../Button` o
`../shared/components/Button` según la carpeta):

| Antes | Después |
| --- | --- |
| `<button className="btn" …>` | `<Button …>` |
| `className="btn primary"` | `<Button variant="primary" …>` |
| `className="btn danger"` | `<Button variant="danger" …>` |
| `className="btn new-messages"` | `<Button className="new-messages" …>` |
| `className="icon-btn"` (+ otra clase) | `<Button variant="ghost" size="sm" iconOnly aria-label="…" icon={…} className="(otra)">`; el contenido (svg, `+`, `×`) pasa a `icon` |
| `className="link-btn"` | `<Button variant="ghost" size="sm" …>` |
| `<button className="pill …">` | `<Button size="sm" className={on ? 'on' : undefined} …>` |
| `<button className="chip" …>` | `<Button size="sm" …>`; un avatar o ícono adelante pasa a `icon` |

- `NewTerminalButton`: el prop `className` deja de traer `'icon-btn'` por defecto; renderiza
  `<Button variant="ghost" size="sm" iconOnly …>` y suma `className` si viene.
- `MemberChip` (`ui.tsx`): `<Button size="sm" icon={<Avatar member={member} />} onClick={onClick}>`
  con el nombre como texto.
- `TaskDetail`: los botones de estado (`pill` + `on`), el de PR, los chips de personas, los
  de "+ person"/"+ agent" y los de mover/quitar ítems del checklist (`↑`, `↓`, `×` con su
  `aria-label` actual) pasan a `Button size="sm"` (los de checklist con
  `variant="ghost" iconOnly icon="↑"`, etc.).
- `PriorityPill` y `WorkOnThis`: el `<button className="pill">` pasa a `Button size="sm"`.
- No cambian (no son cajas): filas (`side-row-main`, `task-row`, `file-meta-row`,
  `change-row`, `notification-main`, `row-btn`, `pick`), ítems de menú (`cli-missing`,
  `cli-refresh`, `branch-menu > button`, `menuitem`s), el riel, `side-search`,
  `project-switcher-btn`, `tabs-close`, `changes-head`, `back`, `linkish` y `start-action`.
- Tests existentes que buscan por rol y nombre siguen igual; si alguno busca por clase
  `.btn`/`.chip`, pasa a buscar por rol.

- [ ] **Step 7: Correr todo el frontend**

Run: `npx vitest run && npx tsc -b && npm run lint`
Expected: PASS (incluye `buttons.test.ts` y `Button.test.tsx`).

- [ ] **Step 8: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): componente Button único en toda la app (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 2: Panel Git estilo Orca

**Files:**
- Create: `frontend/src/lib/gitMenu.ts`, `frontend/src/lib/gitMenu.test.ts`
- Create: `frontend/src/store/changeSelection.ts`, `frontend/src/store/changeSelection.test.tsx`
- Create: `frontend/src/shared/components/SplitAction.tsx`, `SplitAction.test.tsx`
- Modify: `frontend/src/shared/components/GitPanel.tsx`, `ChangesPanel.tsx`,
  `ChangesPanel.test.tsx`, `ui.tsx` (íconos `refresh`, `chevron`, `review`),
  `frontend/src/index.css`
- Delete: `frontend/src/shared/components/SyncControls.tsx` y `SyncControls.test.tsx` si no
  quedan usos (`grep -rn SyncControls src` vacío).

**Interfaces:**
- Consumes: `Button` (Tarea 1); `useGitActions()` (`store/gitActions.ts`, sin cambios de
  contrato): `sync`, `busy`, `fetch`, `pull`, `push`, `commit(paths, message)`.
- Produces:
  ```ts
  // lib/gitMenu.ts
  export type GitActionId = 'commit' | 'commit-push' | 'push' | 'publish' | 'open-pr' | 'pull' | 'fetch'
  export type GitMenuItem = { id: GitActionId; label: string; reason: string } // reason '' = enabled
  export type GitMenuInput = { picked: number; message: string; sync: GitSync | null; busy: GitBusy; openPr?: { reason: string } }
  export function gitMenu(input: GitMenuInput): { suggested: GitMenuItem; groups: GitMenuItem[][] }
  // store/changeSelection.ts
  export function useChangeSelection(changes: GitChange[]): { picked: string[]; isPicked(path: string): boolean; toggle(path: string): void; all(): void; none(): void }
  // SplitAction.tsx
  export function SplitAction(props: { suggested: GitMenuItem; groups: GitMenuItem[][]; busyLabel?: string; onRun(id: GitActionId): void }): JSX.Element
  ```
  `GitPanel` acepta desde la Tarea 7 un `openPr` opcional; en esta tarea no se pasa y el
  ítem *Open PR* no aparece.

- [ ] **Step 1: Test de `gitMenu`**

`frontend/src/lib/gitMenu.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import type { GitSync } from '../client/types'
import { gitMenu, type GitMenuInput } from './gitMenu'

const sync = (s: Partial<GitSync> = {}): GitSync => ({ upstream: 'origin/feat', ahead: 0, behind: 0, detached: false, hasRemote: true, ...s })
const base: GitMenuInput = { picked: 0, message: '', sync: sync(), busy: null }
const reasons = (input: GitMenuInput) => Object.fromEntries(gitMenu(input).groups.flat().map((i) => [i.id, i.reason]))

describe('gitMenu', () => {
  it('suggests Commit when files are picked and there is a message', () => {
    expect(gitMenu({ ...base, picked: 2, message: 'fix' }).suggested).toMatchObject({ id: 'commit', label: 'Commit', reason: '' })
  })

  it('then Push, Publish, Pull and Fetch in that order', () => {
    expect(gitMenu({ ...base, sync: sync({ ahead: 2 }) }).suggested.id).toBe('push')
    expect(gitMenu({ ...base, sync: sync({ upstream: '' }) }).suggested.id).toBe('publish')
    expect(gitMenu({ ...base, sync: sync({ behind: 1 }) }).suggested.id).toBe('pull')
    expect(gitMenu(base).suggested.id).toBe('fetch')
  })

  it('says why an action is off', () => {
    expect(reasons(base)).toMatchObject({
      commit: 'Nothing to commit',
      'commit-push': 'Nothing to commit',
      push: 'Nothing to push',
      publish: 'Already published',
      pull: 'Up to date',
      fetch: '',
    })
    expect(reasons({ ...base, picked: 1 }).commit).toBe('Write a message')
    expect(reasons({ ...base, sync: sync({ upstream: '' }) })).toMatchObject({ push: 'No upstream', pull: 'No upstream', publish: '' })
    expect(reasons({ ...base, sync: sync({ hasRemote: false, upstream: '' }) })).toMatchObject({ push: 'No remote', publish: 'No remote', fetch: 'No remote' })
    expect(reasons({ ...base, sync: sync({ detached: true }) })).toMatchObject({ push: 'Switch to a branch first', pull: 'Switch to a branch first' })
    expect(Object.values(reasons({ ...base, picked: 1, message: 'x', busy: 'pull' }))).toEqual(Array(6).fill('Another git action is running'))
  })

  it('groups the menu and adds Open PR only when given', () => {
    const ids = (input: GitMenuInput) => gitMenu(input).groups.map((g) => g.map((i) => i.id))
    expect(ids(base)).toEqual([['commit', 'commit-push'], ['push', 'publish'], ['pull', 'fetch']])
    expect(ids({ ...base, openPr: { reason: 'Already has a PR' } })).toEqual([['commit', 'commit-push'], ['push', 'publish', 'open-pr'], ['pull', 'fetch']])
  })
})
```

Run: `npx vitest run src/lib/gitMenu.test.ts` → FAIL (no existe el módulo).

- [ ] **Step 2: Implementar `gitMenu`**

`frontend/src/lib/gitMenu.ts`:

```ts
import type { GitSync } from '../client/types'
import type { GitBusy } from '../store/gitActions'

export type GitActionId = 'commit' | 'commit-push' | 'push' | 'publish' | 'open-pr' | 'pull' | 'fetch'
/** reason is '' when the action can run, else why it cannot. */
export type GitMenuItem = { id: GitActionId; label: string; reason: string }
export type GitMenuInput = { picked: number; message: string; sync: GitSync | null; busy: GitBusy; openPr?: { reason: string } }

const LABELS: Record<GitActionId, string> = {
  commit: 'Commit',
  'commit-push': 'Commit & Push',
  push: 'Push',
  publish: 'Publish branch',
  'open-pr': 'Open PR',
  pull: 'Pull',
  fetch: 'Fetch',
}

/** The Git panel's split button: the suggested action and the grouped menu. */
export function gitMenu({ picked, message, sync, busy, openPr }: GitMenuInput): { suggested: GitMenuItem; groups: GitMenuItem[][] } {
  const noRemote = !sync?.hasRemote
  const detached = Boolean(sync?.detached)
  const upstream = sync?.upstream ?? ''
  const remote = noRemote ? 'No remote' : detached ? 'Switch to a branch first' : ''
  const commit = picked === 0 ? 'Nothing to commit' : message.trim() === '' ? 'Write a message' : ''
  const why: Record<GitActionId, string> = {
    commit,
    'commit-push': commit || remote,
    push: remote || (!upstream ? 'No upstream' : sync!.ahead === 0 ? 'Nothing to push' : ''),
    publish: remote || (upstream ? 'Already published' : ''),
    'open-pr': openPr?.reason ?? '',
    pull: remote || (!upstream ? 'No upstream' : sync!.behind === 0 ? 'Up to date' : ''),
    fetch: noRemote ? 'No remote' : '',
  }
  const item = (id: GitActionId): GitMenuItem => ({ id, label: LABELS[id], reason: busy ? 'Another git action is running' : why[id] })
  const groups = [
    [item('commit'), item('commit-push')],
    [item('push'), item('publish'), ...(openPr ? [item('open-pr')] : [])],
    [item('pull'), item('fetch')],
  ]
  const order: GitActionId[] = ['commit', 'push', 'publish', 'pull']
  const suggested = order.map(item).find((i) => i.reason === '') ?? item('fetch')
  return { suggested, groups }
}
```

Run: `npx vitest run src/lib/gitMenu.test.ts` → PASS.

- [ ] **Step 3: Test de `useChangeSelection`**

Mueve a un hook la regla que hoy vive en `ChangesPanel` ("nuevos entran marcados; los que
desaparecen salen de la selección").

`frontend/src/store/changeSelection.test.tsx`:

```tsx
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { GitChange } from '../client/types'
import { useChangeSelection } from './changeSelection'

const ch = (...paths: string[]): GitChange[] => paths.map((path) => ({ path, kind: 'modified' }))

describe('useChangeSelection', () => {
  it('picks new files, keeps unchecks, drops files that left', () => {
    const { result, rerender } = renderHook(({ changes }) => useChangeSelection(changes), { initialProps: { changes: ch('a', 'b') } })
    expect(result.current.picked).toEqual(['a', 'b'])
    act(() => result.current.toggle('a'))
    expect(result.current.picked).toEqual(['b'])
    rerender({ changes: ch('a', 'b', 'c') })
    expect(result.current.picked).toEqual(['b', 'c'])
    rerender({ changes: ch('b', 'c') })
    rerender({ changes: ch('a', 'b', 'c') })
    expect(result.current.isPicked('a')).toBe(true)
    act(() => result.current.none())
    expect(result.current.picked).toEqual([])
    act(() => result.current.all())
    expect(result.current.picked).toEqual(['a', 'b', 'c'])
  })
})
```

Run → FAIL.

- [ ] **Step 4: Implementar `useChangeSelection`**

`frontend/src/store/changeSelection.ts`:

```ts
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
```

Run → PASS.

- [ ] **Step 5: `ChangesPanel` controlado y sin commit**

`ChangesPanel` deja de tener estado de selección, textarea y botón de commit:

```tsx
import type { GitChange } from '../../client/types'
import { Button } from './Button'

const MARK: Record<GitChange['kind'], string> = { modified: 'M', added: 'A', deleted: 'D' }

/** "Changes (N)": the changed files, each with a checkbox for the next commit. */
export function ChangesPanel({
  changes,
  selected,
  isPicked,
  onToggle,
  onAll,
  onNone,
  onOpen,
}: {
  changes: GitChange[]
  selected: string | null
  isPicked(path: string): boolean
  onToggle(path: string): void
  onAll(): void
  onNone(): void
  onOpen(path: string): void
}) {
  const [open, setOpen] = useState(true)
  if (changes.length === 0) return null
  return (
    <section className="changes-panel" aria-label="Changes">
      <button type="button" className="changes-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        Changes ({changes.length})
      </button>
      {open && (
        <>
          <div className="changes-select">
            <Button variant="ghost" size="sm" onClick={onAll}>
              Select all
            </Button>
            <Button variant="ghost" size="sm" onClick={onNone}>
              Select none
            </Button>
          </div>
          <ul className="changes-list">
            {changes.map((c) => (
              <li key={c.path} className={selected === c.path ? 'on' : ''}>
                <input type="checkbox" aria-label={c.path} checked={isPicked(c.path)} onChange={() => onToggle(c.path)} />
                <button type="button" onClick={() => onOpen(c.path)}>
                  {c.path}
                </button>
                <span className={`git-mark ${c.kind}`}>{MARK[c.kind]}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}
```

(con `import { useState } from 'react'`). En `ChangesPanel.test.tsx`, los casos de
selección pasan al test del hook (Step 3) y los de commit al de `GitPanel` (Step 8); quedan
los de render: lista, marcas `M/A/D`, plegar con "Changes (N)", `onOpen` al clic,
`onToggle` al marcar, `onAll`/`onNone`.

- [ ] **Step 6: Test de `SplitAction`**

`frontend/src/shared/components/SplitAction.test.tsx`:

```tsx
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { GitMenuItem } from '../../lib/gitMenu'
import { SplitAction } from './SplitAction'

const it_ = (id: GitMenuItem['id'], label: string, reason = ''): GitMenuItem => ({ id, label, reason })

describe('SplitAction', () => {
  const groups = [[it_('commit', 'Commit', 'Nothing to commit')], [it_('push', 'Push'), it_('pull', 'Pull', 'Up to date')]]

  it('runs the suggested action from the main button', () => {
    const onRun = vi.fn()
    render(<SplitAction suggested={it_('push', 'Push')} groups={groups} onRun={onRun} />)
    fireEvent.click(screen.getByRole('button', { name: 'Push' }))
    expect(onRun).toHaveBeenCalledWith('push')
  })

  it('opens a menu with every action, the off ones disabled with their reason', () => {
    const onRun = vi.fn()
    render(<SplitAction suggested={it_('push', 'Push')} groups={groups} onRun={onRun} />)
    fireEvent.click(screen.getByRole('button', { name: 'More git actions' }))
    const commit = screen.getByRole('menuitem', { name: /Commit/ })
    expect(commit.hasAttribute('disabled')).toBe(true)
    expect(commit.textContent).toContain('Nothing to commit')
    expect(screen.getAllByRole('separator')).toHaveLength(1)
    fireEvent.click(screen.getByRole('menuitem', { name: /Push/ }))
    expect(onRun).toHaveBeenCalledWith('push')
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('Escape closes the menu', () => {
    render(<SplitAction suggested={it_('push', 'Push')} groups={groups} onRun={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'More git actions' }))
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('shows the busy label and stays disabled while busy', () => {
    render(<SplitAction suggested={it_('push', 'Push', 'Another git action is running')} groups={groups} busyLabel="Pushing…" onRun={() => {}} />)
    expect((screen.getByRole('button', { name: 'Pushing…' }) as HTMLButtonElement).disabled).toBe(true)
  })
})
```

Run → FAIL.

- [ ] **Step 7: Implementar `SplitAction` e íconos**

En `ui.tsx`, sumar a `icons`:

```tsx
  refresh: (
    <svg viewBox="0 0 16 16">
      <path d="M12.5 6.5A4.6 4.6 0 0 0 4 5.2M3.5 9.5A4.6 4.6 0 0 0 12 10.8M4 2.6v2.8h2.8M12 13.4v-2.8H9.2" />
    </svg>
  ),
  chevron: (
    <svg viewBox="0 0 16 16">
      <path d="M4.5 6.5L8 10l3.5-3.5" />
    </svg>
  ),
  review: (
    <svg viewBox="0 0 16 16">
      <circle cx="4.5" cy="4" r="1.5" />
      <circle cx="4.5" cy="12" r="1.5" />
      <circle cx="11.5" cy="12" r="1.5" />
      <path d="M4.5 5.5v5M11.5 10.5V7.5a2 2 0 0 0-2-2H7.5M8.8 4.2L7.5 5.5l1.3 1.3" />
    </svg>
  ),
```

`frontend/src/shared/components/SplitAction.tsx`:

```tsx
import { Fragment, useEffect, useRef, useState } from 'react'
import type { GitActionId, GitMenuItem } from '../../lib/gitMenu'
import { Button } from './Button'
import { icons } from './ui'

/** A full-width button that runs the suggested action, plus a chevron with every action;
 * the ones that cannot run stay listed, disabled, with why. */
export function SplitAction({
  suggested,
  groups,
  busyLabel,
  onRun,
}: {
  suggested: GitMenuItem
  groups: GitMenuItem[][]
  busyLabel?: string
  onRun(id: GitActionId): void
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const run = (id: GitActionId) => {
    setOpen(false)
    onRun(id)
  }

  return (
    <div className="split-action" ref={box}>
      <Button className="split-main" disabled={suggested.reason !== ''} title={suggested.reason || undefined} onClick={() => run(suggested.id)}>
        {busyLabel ?? suggested.label}
      </Button>
      <Button className="split-more" iconOnly aria-label="More git actions" aria-haspopup="menu" aria-expanded={open} icon={icons.chevron} onClick={() => setOpen(!open)} />
      {open && (
        <div
          className="split-menu"
          role="menu"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
            }
          }}
        >
          {groups.map((group, g) => (
            <Fragment key={g}>
              {g > 0 && <hr role="separator" />}
              {group.map((item) => (
                <button key={item.id} type="button" role="menuitem" disabled={item.reason !== ''} onClick={() => run(item.id)}>
                  <span>{item.label}</span>
                  {item.reason && <small>{item.reason}</small>}
                </button>
              ))}
            </Fragment>
          ))}
        </div>
      )}
    </div>
  )
}
```

Run: `npx vitest run src/shared/components/SplitAction.test.tsx` → PASS. Ajustar el test
de separadores si `hr` no expone el rol: con `role="separator"` explícito sí lo expone.

- [ ] **Step 8: Nuevo `GitPanel`**

`frontend/src/shared/components/GitPanel.tsx`:

```tsx
import { useState } from 'react'
import { gitMenu, type GitActionId } from '../../lib/gitMenu'
import { useChangeSelection } from '../../store/changeSelection'
import { useGitActions } from '../../store/gitActions'
import { useDomain, useUi } from '../../store/workspace'
import { BranchPicker } from './BranchPicker'
import { Button } from './Button'
import { ChangesPanel } from './ChangesPanel'
import { GitErrorBanner } from './GitErrorBanner'
import { SplitAction } from './SplitAction'
import { icons } from './ui'

const BUSY: Record<string, string> = { commit: 'Committing…', push: 'Pushing…', pull: 'Pulling…', fetch: 'Fetching…', checkout: 'Switching…' }

/** The Git tab, Orca-style: branch and upstream, the commit message, one split button for
 * every action, the changed files and the open pull requests. */
export function GitPanel({ branch }: { branch: string }) {
  const { gitChanges, openFile, openPr, workspace } = useDomain()
  const { filePath } = useUi()
  const git = useGitActions()
  const selection = useChangeSelection(gitChanges)
  const [message, setMessage] = useState('')
  const menu = gitMenu({ picked: selection.picked.length, message, sync: git.sync, busy: git.busy })
  const prs = workspace.pullRequests.filter((pr) => pr.state === 'open' || pr.state === 'draft')
  const upstream = git.sync?.upstream ?? ''

  const commit = async () => {
    const ok = await git.commit(selection.picked, message)
    if (ok) setMessage('')
    return ok
  }
  const run = async (id: GitActionId) => {
    if (id === 'commit') await commit()
    else if (id === 'commit-push') {
      if (await commit()) await git.push()
    } else if (id === 'push' || id === 'publish') await git.push()
    else if (id === 'pull') await git.pull()
    else if (id === 'fetch') await git.fetch()
  }

  return (
    <div className="git-panel">
      {git.error && <GitErrorBanner error={git.error} onDismiss={git.dismissError} onPull={() => void git.pull()} />}
      <div className="git-top">
        <BranchPicker
          branch={branch}
          sync={git.sync}
          busy={git.busy}
          onCheckout={(name) => void git.checkout(name)}
          onCreate={(name) => void git.createBranch(name)}
          onFetch={git.fetch}
        />
        <Button variant="ghost" size="sm" iconOnly aria-label="Fetch" title="Fetch" icon={icons.refresh} disabled={Boolean(git.busy) || !git.sync?.hasRemote} onClick={() => void git.fetch()} />
      </div>
      <div className="git-upstream mute">
        <span>→ {upstream || 'no upstream'}</span>
        {upstream && (
          <span>
            ↑{git.sync!.ahead} ↓{git.sync!.behind}
          </span>
        )}
      </div>
      <textarea
        className="git-message"
        aria-label="Message"
        placeholder="Message"
        value={message}
        rows={3}
        onChange={(e) => setMessage(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            if (menu.groups[0][0].reason === '') void commit()
          }
        }}
      />
      <SplitAction suggested={menu.suggested} groups={menu.groups} busyLabel={git.busy ? BUSY[git.busy] : undefined} onRun={(id) => void run(id)} />
      <ChangesPanel
        changes={gitChanges}
        selected={filePath}
        isPicked={selection.isPicked}
        onToggle={selection.toggle}
        onAll={selection.all}
        onNone={selection.none}
        onOpen={openFile}
      />
      {prs.length > 0 && (
        <section className="git-prs" aria-label="Pull requests">
          <h2>Pull requests</h2>
          {prs.map((pr) => (
            <button key={pr.number} type="button" className="side-row-main" onClick={() => openPr(pr.number)}>
              <b>PR #{pr.number}</b>
              <span className="mute">{pr.state}</span>
            </button>
          ))}
        </section>
      )}
    </div>
  )
}
```

`workspace.pullRequests[].state` todavía es `'open' | 'draft' | 'merged'` (la Tarea 6 suma
`closed`); el filtro por `open`/`draft` ya es el definitivo.

CSS en `index.css` (reemplaza `.git-head` y `.sync-controls`/`.sync-state`):

```css
.git-panel { display: flex; flex-direction: column; gap: 8px; padding: 10px; }
.git-top { display: flex; align-items: center; gap: 6px; }
.git-top .branch-picker { flex: 1; min-width: 0; }
.git-upstream { display: flex; justify-content: space-between; font-size: 12px; }
.git-message { width: 100%; resize: vertical; padding: 6px 8px; }
.split-action { position: relative; display: flex; }
.split-action .split-main { flex: 1; border-radius: 6px 0 0 6px; }
.split-action .split-more { border-radius: 0 6px 6px 0; border-left: 0; }
.split-menu {
  position: absolute; top: calc(100% + 4px); left: 0; right: 0; z-index: 20;
  display: flex; flex-direction: column; padding: 4px;
  background: var(--bg-1); border: 1px solid var(--line); border-radius: 6px;
}
.split-menu hr { width: 100%; border: 0; border-top: 1px solid var(--line); margin: 4px 0; }
.split-menu button { display: flex; flex-direction: column; align-items: flex-start; padding: 5px 8px; border-radius: 6px; text-align: left; }
.split-menu button:hover:not(:disabled) { background: var(--bg-2); }
.split-menu button:disabled { color: var(--text-3); cursor: default; }
.split-menu small { font-size: 11px; color: var(--text-3); }
```

Test de `GitPanel` (crear `frontend/src/shared/components/GitPanel.test.tsx`, con
`bootWorkspace` como en `RightPanel.test.tsx`): con `client.git.status` devolviendo
`changes: [{ path: 'a.ts', kind: 'modified' }]`, escribir "fix" en `Message`, el botón
principal dice `Commit` y al clic llama `client.git.commit(['a.ts'], 'fix')` y vacía el
mensaje; con `client.git.sync` en `ahead: 1` y sin cambios el principal dice `Push` y llama
`client.git.push`; en el menú, *Commit & Push* llama `commit` y después `push`.

- [ ] **Step 9: Borrar `SyncControls` y correr todo**

`grep -rn SyncControls frontend/src` → si solo quedan el componente y su test, borrarlos.
Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

- [ ] **Step 10: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): panel Git estilo Orca con botón de acción partido (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Tarea 3: Migración, entidades y store de PRs

**Files:**
- Create: `server/migrations/00009_pull_request_review.sql`
- Modify: `server/internal/domain/entities.go`, `server/internal/domain/enums.go`
- Modify: `server/internal/store/store.go`
- Modify: `server/internal/store/memstore/memstore.go`, `memstore/tx.go`
- Modify: `server/internal/store/pgstore/tx.go`, `pgstore/snapshot.go`
- Modify: `server/internal/store/storetest/storetest.go`
- Modify: `server/internal/ops/task.go` (solo para que compile: `FilePath` pasa a puntero)
- Modify: `shared/entities.md`

**Interfaces:**
- Produces (Go):
  ```go
  // domain
  type PullRequest struct { …; Branch string `json:"branch"`; Base string `json:"base"`; HeadSha string `json:"headSha"`; … }
  const PrClosed PrState = "closed"
  type ReviewDecision struct { …; PrID *string `json:"prId"`; FilePath *string `json:"filePath"`; … }
  type MessageAnchor struct { FilePath string `json:"filePath"`; Line int `json:"line"`; Side string `json:"side"`; CommitSha string `json:"commitSha"` }
  type Message struct { …; Anchor *MessageAnchor `json:"anchor"` }
  // store.Tx
  GetPullRequest(ctx context.Context, id string) (*domain.PullRequest, error)
  PullRequestsByTask(ctx context.Context, taskID string) ([]domain.PullRequest, error) // number desc
  OpenPullRequestsByBranch(ctx context.Context, branch string) ([]domain.PullRequest, error) // open|draft
  NextPullRequestNumber(ctx context.Context) (int, error)
  PutPullRequest(ctx context.Context, pr *domain.PullRequest) error // ya existe; ahora guarda branch/base/head_sha
  ```

- [ ] **Step 1: Test en `storetest`**

En `server/internal/store/storetest/storetest.go`, sumar en `Run`:
`t.Run("pull requests", func(t *testing.T) { testPullRequests(t, open(t)) })` y:

```go
func testPullRequests(t *testing.T, s store.Store) {
	mkUser(t, s, "u1")
	mkOrg(t, s, "o1", domain.LicenseStandard)
	mkWorkspace(t, s, "w1", "o1")
	mkWorkspace(t, s, "w2", "o1")
	n := now()
	sha := strings.Repeat("a", 40)
	must(t, s.Apply(ctx, "w1", func(ctx context.Context, tx store.Tx) error {
		for _, id := range []string{"t1", "t2"} {
			seq, err := tx.NextTaskSeq(ctx)
			if err != nil {
				return err
			}
			if err := tx.PutTask(ctx, &domain.Task{ID: id, WorkspaceID: "w1", Seq: seq, Title: id, Status: domain.TaskBacklog, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}); err != nil {
				return err
			}
		}
		for i, pr := range []struct {
			id, task, branch string
			state            domain.PrState
		}{{"pr1", "t1", "feat/a", domain.PrClosed}, {"pr2", "t1", "feat/a", domain.PrOpen}, {"pr3", "t2", "feat/b", domain.PrMerged}} {
			num, err := tx.NextPullRequestNumber(ctx)
			if err != nil {
				return err
			}
			if num != i+1 {
				t.Fatalf("number = %d, want %d", num, i+1)
			}
			if err := tx.PutPullRequest(ctx, &domain.PullRequest{ID: pr.id, WorkspaceID: "w1", Number: num, Title: pr.id, State: pr.state,
				AuthorID: "u1", TaskID: domain.Ptr(pr.task), Branch: pr.branch, Base: "main", HeadSha: sha, CreatedAt: n, UpdatedAt: n}); err != nil {
				return err
			}
		}
		got, err := tx.GetPullRequest(ctx, "pr2")
		if err != nil || got.Branch != "feat/a" || got.Base != "main" || got.HeadSha != sha || got.Number != 2 {
			t.Fatalf("get = %+v, %v", got, err)
		}
		byTask, _ := tx.PullRequestsByTask(ctx, "t1")
		if len(byTask) != 2 || byTask[0].ID != "pr2" || byTask[1].ID != "pr1" {
			t.Fatalf("by task = %+v", byTask)
		}
		openA, _ := tx.OpenPullRequestsByBranch(ctx, "feat/a")
		openB, _ := tx.OpenPullRequestsByBranch(ctx, "feat/b")
		if len(openA) != 1 || openA[0].ID != "pr2" || len(openB) != 0 {
			t.Fatalf("open by branch = %+v / %+v", openA, openB)
		}
		got.HeadSha = strings.Repeat("b", 40)
		got.State = domain.PrDraft
		if err := tx.PutPullRequest(ctx, got); err != nil {
			return err
		}
		if again, _ := tx.GetPullRequest(ctx, "pr2"); again.HeadSha != got.HeadSha || again.State != domain.PrDraft {
			t.Fatalf("update = %+v", again)
		}
		if err := tx.PutReviewDecision(ctx, &domain.ReviewDecision{ID: "rd1", WorkspaceID: "w1", PrID: domain.Ptr("pr2"), CommitSha: sha,
			Decision: domain.ReviewRejected, ActorID: "u1", Note: domain.Ptr("fix it"), CreatedAt: n}); err != nil {
			return err
		}
		th := &domain.Thread{ID: "thread-task-t1", WorkspaceID: "w1", Kind: domain.ThreadTask, SubjectID: domain.Ptr("t1"), Visibility: domain.VisibilityTeam, CreatedBy: "u1", CreatedAt: n, UpdatedAt: n}
		if err := tx.PutThread(ctx, th); err != nil {
			return err
		}
		anchor := &domain.MessageAnchor{FilePath: "src/a.go", Line: 12, Side: "new", CommitSha: sha}
		if err := tx.PutMessage(ctx, &domain.Message{ID: "m1", ThreadID: th.ID, AuthorID: "u1", AuthorKind: domain.ActorUser, Body: "why?", Anchor: anchor, CreatedAt: n}); err != nil {
			return err
		}
		if err := tx.PutMessage(ctx, &domain.Message{ID: "m2", ThreadID: th.ID, AuthorID: "u1", AuthorKind: domain.ActorUser, Body: "plain", CreatedAt: n}); err != nil {
			return err
		}
		m1, err := tx.GetMessage(ctx, "m1")
		if err != nil || m1.Anchor == nil || *m1.Anchor != *anchor {
			t.Fatalf("anchored = %+v, %v", m1, err)
		}
		if m2, _ := tx.GetMessage(ctx, "m2"); m2.Anchor != nil {
			t.Fatalf("plain message has an anchor: %+v", m2.Anchor)
		}
		return nil
	}))
	snap, err := s.Snapshot(ctx, "w1", "u1")
	must(t, err)
	if len(snap.PullRequests) != 3 || snap.PullRequests[1].Branch != "feat/a" {
		t.Fatalf("snapshot prs = %+v", snap.PullRequests)
	}
	if len(snap.ReviewDecisions) != 1 || snap.ReviewDecisions[0].PrID == nil || *snap.ReviewDecisions[0].PrID != "pr2" || snap.ReviewDecisions[0].FilePath != nil {
		t.Fatalf("snapshot decisions = %+v", snap.ReviewDecisions)
	}
	must(t, s.Apply(ctx, "w2", func(ctx context.Context, tx store.Tx) error {
		if _, err := tx.GetPullRequest(ctx, "pr2"); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("w2 sees w1's pull request: %v", err)
		}
		if n, _ := tx.NextPullRequestNumber(ctx); n != 1 {
			t.Fatalf("w2 number = %d", n)
		}
		return nil
	}))
}
```

(sumar `"strings"` al import si falta; `domain.VisibilityTeam` es la constante de
`ThreadVisibility` `team` en `enums.go`: usar el nombre que tenga ahí).

- [ ] **Step 2: Correr y ver que falla**

Run (desde `server/`): `go test ./internal/store/...`
Expected: FAIL de compilación (`tx.NextPullRequestNumber undefined`, campos inexistentes).

- [ ] **Step 3: Migración**

`server/migrations/00009_pull_request_review.sql`:

```sql
-- Pull requests carry their branch, base and head; review decisions belong to a pull
-- request; a message can be anchored to a line of a pull request's diff.
-- See shared/entities.md (pull_requests, review_decisions, messages).

-- +goose Up
alter table pull_requests add column branch text not null default '';
alter table pull_requests add column base text not null default '';
alter table pull_requests add column head_sha text not null default '';
alter table pull_requests drop constraint pull_requests_state_check;
alter table pull_requests add constraint pull_requests_state_check
  check (state in ('open', 'draft', 'merged', 'closed'));
create unique index pull_requests_open_task_key on pull_requests (task_id)
  where state in ('open', 'draft');

alter table review_decisions add column pr_id text references pull_requests (id) on delete cascade;
alter table review_decisions alter column file_path drop not null;
create index review_decisions_pr_actor_idx on review_decisions (pr_id, actor_id, created_at desc);

alter table messages add column anchor_file text;
alter table messages add column anchor_line integer;
alter table messages add column anchor_side text check (anchor_side in ('old', 'new'));
alter table messages add column anchor_sha text;
alter table messages add constraint messages_anchor_check check (
  (anchor_file is null and anchor_line is null and anchor_side is null and anchor_sha is null)
  or (anchor_file is not null and anchor_line is not null and anchor_side is not null and anchor_sha is not null)
);

-- +goose Down
alter table messages drop constraint messages_anchor_check;
alter table messages drop column anchor_sha;
alter table messages drop column anchor_side;
alter table messages drop column anchor_line;
alter table messages drop column anchor_file;

drop index review_decisions_pr_actor_idx;
delete from review_decisions where file_path is null;
alter table review_decisions alter column file_path set not null;
alter table review_decisions drop column pr_id;

drop index pull_requests_open_task_key;
delete from pull_requests where state = 'closed';
alter table pull_requests drop constraint pull_requests_state_check;
alter table pull_requests add constraint pull_requests_state_check
  check (state in ('open', 'draft', 'merged'));
alter table pull_requests drop column head_sha;
alter table pull_requests drop column base;
alter table pull_requests drop column branch;
```

El check de `state` de `00003` no tiene nombre explícito; Postgres lo nombra
`pull_requests_state_check`. Confirmarlo antes con
`docker compose exec postgres psql -U teamup -d teamup -c '\d pull_requests'`.

- [ ] **Step 4: Dominio**

`enums.go`: sumar `PrClosed PrState = "closed"` y que `Valid()` lo acepte:

```go
	PrClosed PrState = "closed"
…
func (s PrState) Valid() bool { return s == PrOpen || s == PrDraft || s == PrMerged || s == PrClosed }
```

`entities.go`:

```go
type PullRequest struct {
	ID          string    `json:"id"`
	WorkspaceID string    `json:"workspaceId"`
	Number      int       `json:"number"`
	Title       string    `json:"title"`
	State       PrState   `json:"state"`
	AuthorID    string    `json:"authorId"`
	TaskID      *string   `json:"taskId"`
	Branch      string    `json:"branch"`
	Base        string    `json:"base"`
	HeadSha     string    `json:"headSha"`
	CreatedAt   time.Time `json:"createdAt"`
	UpdatedAt   time.Time `json:"updatedAt"`
}

// MessageAnchor pins a message to one line of a pull request's diff. Side "new" counts
// lines of the head version, "old" of the merge base.
type MessageAnchor struct {
	FilePath  string `json:"filePath"`
	Line      int    `json:"line"`
	Side      string `json:"side"`
	CommitSha string `json:"commitSha"`
}
```

En `Message` sumar `Anchor *MessageAnchor \`json:"anchor"\`` después de `Body`. En
`ReviewDecision`: `PrID *string \`json:"prId"\`` después de `WorkspaceID`, y `FilePath`
pasa a `*string`.

En `ops/task.go`, para que compile hasta la Tarea 4: en `applyReviewDecide`,
`FilePath: domain.Ptr(p.FilePath)`. En `ops/events.go`, `fileName(p.FilePath)` sigue
recibiendo el string del payload: no cambia.

- [ ] **Step 5: `store.Tx`**

En `store.go`, mover `PutPullRequest` de "derived summaries" a una sección nueva:

```go
	// --- pull requests ---
	GetPullRequest(ctx context.Context, id string) (*domain.PullRequest, error)
	// PullRequestsByTask returns the task's pull requests, highest number first.
	PullRequestsByTask(ctx context.Context, taskID string) ([]domain.PullRequest, error)
	// OpenPullRequestsByBranch returns this workspace's open or draft pull requests on branch.
	OpenPullRequestsByBranch(ctx context.Context, branch string) ([]domain.PullRequest, error)
	// NextPullRequestNumber is the workspace's highest number + 1, counting the ones this
	// transaction already handed out.
	NextPullRequestNumber(ctx context.Context) (int, error)
	PutPullRequest(ctx context.Context, pr *domain.PullRequest) error
```

- [ ] **Step 6: `memstore`**

En `memstore.go`, junto a `taskSeq int` en los datos del workspace: `prNumber int`.

En `tx.go`, reemplazar `PutPullRequest` de la sección "derived summaries" por una sección
"pull requests":

```go
// --- pull requests ---------------------------------------------------------------------

func (t *memTx) GetPullRequest(_ context.Context, id string) (*domain.PullRequest, error) {
	pr, ok := t.d.pullRequests[id]
	if !ok {
		return nil, fmt.Errorf("pull request %q: %w", id, store.ErrNotFound)
	}
	return clone(pr), nil
}

func (t *memTx) PullRequestsByTask(_ context.Context, taskID string) ([]domain.PullRequest, error) {
	out := []domain.PullRequest{}
	for _, pr := range t.d.pullRequests {
		if pr.TaskID != nil && *pr.TaskID == taskID {
			out = append(out, *clone(pr))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Number > out[j].Number })
	return out, nil
}

func (t *memTx) OpenPullRequestsByBranch(_ context.Context, branch string) ([]domain.PullRequest, error) {
	out := []domain.PullRequest{}
	for _, pr := range t.d.pullRequests {
		if pr.Branch == branch && (pr.State == domain.PrOpen || pr.State == domain.PrDraft) {
			out = append(out, *clone(pr))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Number < out[j].Number })
	return out, nil
}

func (t *memTx) NextPullRequestNumber(_ context.Context) (int, error) {
	t.d.prNumber++
	return t.d.prNumber, nil
}

func (t *memTx) PutPullRequest(_ context.Context, pr *domain.PullRequest) error {
	t.d.pullRequests[pr.ID] = clone(pr)
	if pr.Number > t.d.prNumber {
		t.d.prNumber = pr.Number
	}
	return nil
}
```

(`sort` en el import). `clone` es genérico y copia los punteros nuevos (`Anchor`, `PrID`)
como el resto; si `clone` es una copia superficial, `MessageAnchor` es inmutable una vez
escrito y no hace falta copia profunda.

- [ ] **Step 7: `pgstore`**

En `pgTx` sumar `prNumber int` y `prNumberLoaded bool` junto a `taskSeq`.

`messageCols` y `scanMessage`:

```go
const messageCols = `id, thread_id, author_id, author_kind, body, created_at, edited_at, anchor_file, anchor_line, anchor_side, anchor_sha`

func scanMessage(r scanner) (*domain.Message, error) {
	var m domain.Message
	var file, side, sha *string
	var line *int
	err := r.Scan(&m.ID, &m.ThreadID, &m.AuthorID, &m.AuthorKind, &m.Body, &m.CreatedAt, &m.EditedAt, &file, &line, &side, &sha)
	if err == nil && file != nil && line != nil && side != nil && sha != nil {
		m.Anchor = &domain.MessageAnchor{FilePath: *file, Line: *line, Side: *side, CommitSha: *sha}
	}
	return &m, err
}
```

`PutMessage` inserta las cuatro columnas (el ancla no se edita: el `on conflict` sigue
tocando solo `body` y `edited_at`):

```go
func (t *pgTx) PutMessage(ctx context.Context, m *domain.Message) error {
	if err := t.requireThread(ctx, m.ThreadID); err != nil {
		return err
	}
	var file, side, sha *string
	var line *int
	if a := m.Anchor; a != nil {
		file, line, side, sha = &a.FilePath, &a.Line, &a.Side, &a.CommitSha
	}
	return t.exec(ctx, "put message %q", m.ID, `insert into messages (`+messageCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
		on conflict (id) do update set body = excluded.body, edited_at = excluded.edited_at
		where messages.thread_id = excluded.thread_id`,
		m.ID, m.ThreadID, m.AuthorID, m.AuthorKind, m.Body, m.CreatedAt, m.EditedAt, file, line, side, sha)
}
```

`PutReviewDecision` suma `pr_id`:

```go
	return t.exec(ctx, "put review decision %q", d.ID, `insert into review_decisions
			(id, workspace_id, pr_id, file_path, commit_sha, decision, actor_id, note, created_at)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		on conflict (id) do update set decision = excluded.decision, note = excluded.note
		where review_decisions.workspace_id = excluded.workspace_id`,
		d.ID, d.WorkspaceID, d.PrID, d.FilePath, d.CommitSha, d.Decision, d.ActorID, d.Note, d.CreatedAt)
```

Pull requests (reemplaza el `PutPullRequest` actual):

```go
const prCols = `id, workspace_id, number, title, state, author_id, task_id, branch, base, head_sha, created_at, updated_at`

func scanPullRequest(r scanner) (*domain.PullRequest, error) {
	var pr domain.PullRequest
	err := r.Scan(&pr.ID, &pr.WorkspaceID, &pr.Number, &pr.Title, &pr.State, &pr.AuthorID, &pr.TaskID,
		&pr.Branch, &pr.Base, &pr.HeadSha, &pr.CreatedAt, &pr.UpdatedAt)
	return &pr, err
}

func (t *pgTx) GetPullRequest(ctx context.Context, id string) (*domain.PullRequest, error) {
	pr, err := scanPullRequest(t.tx.QueryRow(ctx, `select `+prCols+` from pull_requests where id = $1 and workspace_id = $2`, id, t.workspaceID))
	if err != nil {
		return nil, wrap(err, "pull request %q", id)
	}
	return pr, nil
}

func (t *pgTx) PullRequestsByTask(ctx context.Context, taskID string) ([]domain.PullRequest, error) {
	return t.listPullRequests(ctx, `where workspace_id = $1 and task_id = $2 order by number desc`, taskID)
}

func (t *pgTx) OpenPullRequestsByBranch(ctx context.Context, branch string) ([]domain.PullRequest, error) {
	return t.listPullRequests(ctx, `where workspace_id = $1 and branch = $2 and state in ('open', 'draft') order by number`, branch)
}

func (t *pgTx) listPullRequests(ctx context.Context, where, arg string) ([]domain.PullRequest, error) {
	rows, err := t.tx.Query(ctx, `select `+prCols+` from pull_requests `+where, t.workspaceID, arg)
	if err != nil {
		return nil, wrap(err, "list pull requests")
	}
	defer rows.Close()
	out := []domain.PullRequest{}
	for rows.Next() {
		pr, err := scanPullRequest(rows)
		if err != nil {
			return nil, wrap(err, "scan pull request")
		}
		out = append(out, *pr)
	}
	return out, wrap(rows.Err(), "list pull requests")
}

func (t *pgTx) NextPullRequestNumber(ctx context.Context) (int, error) {
	if !t.prNumberLoaded {
		if err := t.tx.QueryRow(ctx, `select coalesce(max(number), 0) from pull_requests where workspace_id = $1`, t.workspaceID).Scan(&t.prNumber); err != nil {
			return 0, wrap(err, "next pull request number")
		}
		t.prNumberLoaded = true
	}
	t.prNumber++
	return t.prNumber, nil
}

func (t *pgTx) PutPullRequest(ctx context.Context, pr *domain.PullRequest) error {
	pr.WorkspaceID = t.workspaceID
	return t.exec(ctx, "put pull request %q", pr.ID, `insert into pull_requests (`+prCols+`)
		values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		on conflict (id) do update set number = excluded.number, title = excluded.title, state = excluded.state,
			author_id = excluded.author_id, task_id = excluded.task_id, branch = excluded.branch, base = excluded.base,
			head_sha = excluded.head_sha, updated_at = excluded.updated_at
		where pull_requests.workspace_id = excluded.workspace_id`,
		pr.ID, pr.WorkspaceID, pr.Number, pr.Title, pr.State, pr.AuthorID, pr.TaskID, pr.Branch, pr.Base, pr.HeadSha, pr.CreatedAt, pr.UpdatedAt)
}
```

`wrap(nil, …)` debe devolver `nil`; si no lo hace, devolver `out, rows.Err()` envuelto solo
cuando no es nil. Si `scanner` no lo implementa `pgx.Rows`, seguir el patrón de `list(…)` de
`snapshot.go` en lugar del bucle.

En `snapshot.go`: el paso "pull requests" usa `scanPullRequest` con
`select `+prCols+` from pull_requests where workspace_id = $1 order by number`; el paso
"review decisions" escanea y selecciona `pr_id` después de `workspace_id`. El paso
"messages" ya usa `messageCols`/`scanMessage`.

- [ ] **Step 8: Correr los tests del store**

Run: `go test ./internal/store/... ./internal/ops/...`
Expected: PASS en memoria. Con Postgres:
`docker compose up -d --wait` y, con `TEAMUP_TEST_DB_URL` apuntando a `127.0.0.1:5433`
(ver `AGENTS.md`), `go test ./internal/store/...` → PASS.

- [ ] **Step 9: `shared/entities.md`**

- `PrState` en la tabla de enums: `open`, `draft`, `merged`, `closed`.
- `pull_requests`: sumar filas `branch` (text not null), `base` (text not null),
  `head_sha` (text not null, "último commit conocido de `branch` en origin; lo mueve
  `git.push`"), `created_at`/`updated_at`; constraint "una PR `open`/`draft` por tarea:
  índice único parcial `(task_id) where state in ('open','draft')`".
- `review_decisions`: fila `pr_id` (text fk -> pull_requests.id, cascade, "las filas
  nuevas siempre lo llevan"), `file_path` pasa a `text null` ("solo filas anteriores a la
  fase 12"), índice `(pr_id, actor_id, created_at desc)`; reemplazar la frase "Replaces the
  prototype's accept-file…" por "A reviewer's decision on a pull request, pinned to the
  commit reviewed. The latest decision of each reviewer counts."
- `messages`: filas `anchor_file`, `anchor_line`, `anchor_side` (`old | new`),
  `anchor_sha`, todas nulas, "las cuatro juntas o ninguna; en el wire,
  `anchor?: { filePath, line, side, commitSha }`".

- [ ] **Step 10: Commit**

```bash
git add server shared/entities.md
git commit -m "feat(server): PRs con rama, base y head; decisiones por PR y mensajes anclados (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 4: Ops de PR, decisiones, anclas y eventos

**Files:**
- Create: `server/internal/ops/pr.go`, `server/internal/ops/pr_test.go`
- Modify: `server/internal/domain/op.go`, `server/internal/ops/apply.go`,
  `server/internal/ops/task.go` (sale `reviewPayload` y `applyReviewDecide`),
  `server/internal/ops/message.go`, `server/internal/ops/git.go`,
  `server/internal/ops/events.go`, `server/internal/ops/ops_test.go`
  (`TestApplyReviewDecide` se reemplaza)
- Modify: `shared/api.md`

**Interfaces:**
- Consumes: Tarea 3 (`GetPullRequest`, `PullRequestsByTask`, `OpenPullRequestsByBranch`,
  `NextPullRequestNumber`, `MessageAnchor`).
- Produces: ops `pr.create` y `pr.update` (`entityType` `pullRequest`); payloads
  ```
  pr.create  { taskId, title, branch, base, headSha, draft? }
  pr.update  { title?, state? }
  review.decide { prId, commitSha, decision, note? }
  message.create { threadId, body, authorKind?, anchor? }
  ```
  eventos `pr.opened`, `pr.merged`, `pr.closed`, `pr.reviewed`.

- [ ] **Step 1: Tests**

`server/internal/ops/pr_test.go` (usa `seeded`, `apply`, `applyAs`, `addMember`, `op`,
`eventOf`, `snapshot` y la constante `sha` que ya existen en el paquete `ops_test`):

```go
package ops_test

import (
	"errors"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

const owner = testfixture.DefaultUserID

var sha2 = strings.Repeat("b", 40)

// withTask seeds a store with task "t1" (branch feat/a) and member user-2.
func withTask(t *testing.T) store.Store {
	t.Helper()
	st := seeded(t)
	addMember(t, st, "user-2")
	apply(t, st, owner, op("op-t1", domain.OpTaskCreate, "t1", `{"title":"Login","branch":"feat/a"}`))
	return st
}

func openPR(id, entity string) domain.Op {
	return op(id, domain.OpPrCreate, entity, `{"taskId":"t1","title":" Login ","branch":"feat/a","base":"main","headSha":"`+sha+`"}`)
}

func prOf(t *testing.T, st store.Store, id string) domain.PullRequest {
	t.Helper()
	for _, pr := range snapshot(t, st).PullRequests {
		if pr.ID == id {
			return pr
		}
	}
	t.Fatalf("no pull request %s", id)
	return domain.PullRequest{}
}

func TestPrCreate(t *testing.T) {
	st := withTask(t)
	applied, _ := apply(t, st, owner, openPR("op-pr", "pr-1"))
	if applied[0].EntityType != "pullRequest" {
		t.Fatalf("entityType = %q", applied[0].EntityType)
	}
	pr := prOf(t, st, "pr-1")
	if pr.Number != 1 || pr.Title != "Login" || pr.State != domain.PrOpen || pr.AuthorID != owner ||
		pr.Branch != "feat/a" || pr.Base != "main" || pr.HeadSha != sha || pr.TaskID == nil || *pr.TaskID != "t1" {
		t.Fatalf("pr = %+v", pr)
	}
	ev := eventOf(t, st, "op-pr")
	if ev.Verb != "pr.opened" || ev.Text != "opened PR #1 “Login”" || ev.TaskID == nil || *ev.TaskID != "t1" {
		t.Fatalf("event = %+v", ev)
	}
	apply(t, st, owner, op("op-t2", domain.OpTaskCreate, "t2", `{"title":"Other"}`),
		op("op-pr2", domain.OpPrCreate, "pr-2", `{"taskId":"t2","title":"Other","branch":"feat/b","base":"main","headSha":"`+sha+`","draft":true}`))
	if pr2 := prOf(t, st, "pr-2"); pr2.Number != 2 || pr2.State != domain.PrDraft {
		t.Fatalf("pr2 = %+v", pr2)
	}
}

func TestPrCreateRejects(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	bad := map[string]string{
		"second open PR": `{"taskId":"t1","title":"x","branch":"feat/a","base":"main","headSha":"` + sha + `"}`,
		"unknown task":   `{"taskId":"nope","title":"x","branch":"feat/a","base":"main","headSha":"` + sha + `"}`,
		"blank title":    `{"taskId":"t1","title":"  ","branch":"feat/a","base":"main","headSha":"` + sha + `"}`,
		"long title":     `{"taskId":"t1","title":"` + strings.Repeat("x", 201) + `","branch":"feat/a","base":"main","headSha":"` + sha + `"}`,
		"same branches":  `{"taskId":"t1","title":"x","branch":"main","base":"main","headSha":"` + sha + `"}`,
		"bad sha":        `{"taskId":"t1","title":"x","branch":"feat/a","base":"main","headSha":"abc"}`,
	}
	i := 0
	for name, payload := range bad {
		i++
		err := applyAs(st, owner, op("op-bad-"+string(rune('a'+i)), domain.OpPrCreate, "pr-x"+string(rune('a'+i)), payload))
		if !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("%s: err = %v", name, err)
		}
	}
	if err := applyAs(st, owner, openPR("op-dup-id", "pr-1")); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("entityId in use: err = %v", err)
	}
}

func TestPrUpdatePermissionsAndTransitions(t *testing.T) {
	st := withTask(t)
	apply(t, st, "user-2", openPR("op-pr", "pr-1")) // user-2 is the author
	// A member who is not the author cannot rename, draft or close.
	addMember(t, st, "user-3")
	for i, payload := range []string{`{"title":"x"}`, `{"state":"draft"}`, `{"state":"closed"}`} {
		if err := applyAs(st, "user-3", op("op-u3-"+string(rune('a'+i)), domain.OpPrUpdate, "pr-1", payload)); !errors.Is(err, ops.ErrForbidden) {
			t.Fatalf("%s by a member: err = %v", payload, err)
		}
	}
	// The author can; so can a project admin (the fixture user owns the project).
	apply(t, st, "user-2", op("op-draft", domain.OpPrUpdate, "pr-1", `{"state":"draft"}`))
	apply(t, st, owner, op("op-title", domain.OpPrUpdate, "pr-1", `{"title":"Login v2"}`))
	if pr := prOf(t, st, "pr-1"); pr.State != domain.PrDraft || pr.Title != "Login v2" {
		t.Fatalf("pr = %+v", pr)
	}
	// Anyone who can write marks it merged; then nothing changes it.
	apply(t, st, "user-3", op("op-merged", domain.OpPrUpdate, "pr-1", `{"state":"merged"}`))
	if ev := eventOf(t, st, "op-merged"); ev.Verb != "pr.merged" || ev.Text != "merged PR #1 “Login v2”" {
		t.Fatalf("event = %+v", ev)
	}
	if err := applyAs(st, "user-2", op("op-reopen", domain.OpPrUpdate, "pr-1", `{"state":"open"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("reopen merged: err = %v", err)
	}
	if err := applyAs(st, owner, op("op-bad-state", domain.OpPrUpdate, "pr-1", `{"state":"weird"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("bad state: err = %v", err)
	}
	// A new PR for the task is allowed once the old one is no longer open.
	apply(t, st, "user-2", openPR("op-pr2", "pr-2"))
}

func TestPrMergeDetectionIsIdempotent(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	batch := []domain.Op{
		op("pr-merged-pr-1", domain.OpPrUpdate, "pr-1", `{"state":"merged"}`),
		op("pr-merged-pr-1-task", domain.OpTaskUpdate, "t1", `{"status":"completed"}`),
	}
	apply(t, st, owner, batch...)
	applied, _ := apply(t, st, "user-2", batch...) // the other desktop
	if len(applied) != 2 || applied[0].ActorID != owner {
		t.Fatalf("replay = %+v", applied)
	}
	n := 0
	for _, ev := range snapshot(t, st).Events {
		if ev.Verb == "pr.merged" {
			n++
		}
	}
	if n != 1 {
		t.Fatalf("pr.merged events = %d", n)
	}
}

func TestReviewDecide(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	if err := applyAs(st, owner, op("op-self", domain.OpReviewDecide, "rd-0", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"accepted"}`)); !errors.Is(err, ops.ErrForbidden) {
		t.Fatalf("author reviews own PR: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-nonote", domain.OpReviewDecide, "rd-0", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"rejected","note":"  "}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("rejected without note: err = %v", err)
	}
	if err := applyAs(st, "user-2", op("op-badsha", domain.OpReviewDecide, "rd-0", `{"prId":"pr-1","commitSha":"abc","decision":"accepted"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("bad sha: err = %v", err)
	}
	apply(t, st, "user-2", op("op-rej", domain.OpReviewDecide, "rd-1", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"rejected","note":" fix the check "}`))
	ev := eventOf(t, st, "op-rej")
	if ev.Verb != "pr.reviewed" || ev.Text != "requested changes on PR #1" || ev.TaskID == nil || *ev.TaskID != "t1" {
		t.Fatalf("event = %+v", ev)
	}
	var got *domain.ReviewDecision
	for _, d := range snapshot(t, st).ReviewDecisions {
		if d.ID == "rd-1" {
			got = &d
		}
	}
	if got == nil || got.PrID == nil || *got.PrID != "pr-1" || got.Note == nil || *got.Note != "fix the check" || got.FilePath != nil {
		t.Fatalf("decision = %+v", got)
	}
	apply(t, st, "user-2", op("op-acc", domain.OpReviewDecide, "rd-2", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"accepted"}`))
	if ev := eventOf(t, st, "op-acc"); ev.Text != "approved PR #1" {
		t.Fatalf("event = %+v", ev)
	}
	apply(t, st, owner, op("op-draft", domain.OpPrUpdate, "pr-1", `{"state":"draft"}`))
	if err := applyAs(st, "user-2", op("op-on-draft", domain.OpReviewDecide, "rd-3", `{"prId":"pr-1","commitSha":"`+sha+`","decision":"accepted"}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("review a draft: err = %v", err)
	}
}

func TestAnchoredMessages(t *testing.T) {
	st := withTask(t)
	thread := op("op-th", domain.OpThreadCreate, "thread-task-t1", `{"kind":"task","subjectId":"t1","visibility":"team"}`)
	anchored := func(id, anchor string) domain.Op {
		return op(id, domain.OpMessageCreate, "m-"+id, `{"threadId":"thread-task-t1","body":"why?","anchor":`+anchor+`}`)
	}
	good := `{"filePath":"src/a.go","line":12,"side":"new","commitSha":"` + sha + `"}`
	apply(t, st, owner, thread)
	if err := applyAs(st, owner, anchored("op-nopr", good)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("anchor without a PR: err = %v", err)
	}
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	for i, a := range []string{
		`{"filePath":"","line":12,"side":"new","commitSha":"` + sha + `"}`,
		`{"filePath":"a","line":0,"side":"new","commitSha":"` + sha + `"}`,
		`{"filePath":"a","line":1,"side":"left","commitSha":"` + sha + `"}`,
		`{"filePath":"a","line":1,"side":"old","commitSha":"x"}`,
	} {
		if err := applyAs(st, owner, anchored("op-bad"+string(rune('a'+i)), a)); !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("anchor %s: err = %v", a, err)
		}
	}
	apply(t, st, "user-2", anchored("op-ok", good))
	var msg *domain.Message
	for _, m := range snapshot(t, st).Messages {
		if m.ID == "m-op-ok" {
			msg = &m
		}
	}
	if msg == nil || msg.Anchor == nil || msg.Anchor.Line != 12 || msg.Anchor.Side != "new" {
		t.Fatalf("message = %+v", msg)
	}
	// Anchors are only for task threads.
	apply(t, st, owner, op("op-chat", domain.OpThreadCreate, "chat-1", `{"kind":"chat","visibility":"private","participantIds":["user-2"]}`))
	if err := applyAs(st, owner, op("op-chat-a", domain.OpMessageCreate, "m-chat", `{"threadId":"chat-1","body":"x","anchor":`+good+`}`)); !errors.Is(err, ops.ErrInvalid) {
		t.Fatalf("anchor in a chat: err = %v", err)
	}
}

func TestGitPushMovesTheOpenPrHead(t *testing.T) {
	st := withTask(t)
	apply(t, st, owner, openPR("op-pr", "pr-1"))
	apply(t, st, owner, pushOp("push-1", "feat/a", `{"branch":"feat/a","headSha":"`+sha2+`","commits":1}`))
	if pr := prOf(t, st, "pr-1"); pr.HeadSha != sha2 {
		t.Fatalf("head = %s", pr.HeadSha)
	}
	apply(t, st, owner, op("op-close", domain.OpPrUpdate, "pr-1", `{"state":"closed"}`))
	apply(t, st, owner, pushOp("push-2", "feat/a", `{"branch":"feat/a","headSha":"`+sha+`","commits":1}`))
	if pr := prOf(t, st, "pr-1"); pr.HeadSha != sha2 {
		t.Fatalf("closed PR moved: %s", pr.HeadSha)
	}
	if ev := eventOf(t, st, "op-close"); ev.Verb != "pr.closed" || ev.Text != "closed PR #1 “Login”" {
		t.Fatalf("event = %+v", ev)
	}
}
```

Borrar `TestApplyReviewDecide` de `ops_test.go` (lo reemplaza `TestReviewDecide`).

- [ ] **Step 2: Correr y ver que falla**

Run: `go test ./internal/ops/`
Expected: FAIL de compilación (`domain.OpPrCreate undefined`).

- [ ] **Step 3: Vocabulario**

`domain/op.go`:

```go
	OpPrCreate OpKind = "pr.create"
	OpPrUpdate OpKind = "pr.update"
```

Sumarlos a `AllOpKinds` (después de `OpReviewDecide`) y en `EntityType`:

```go
	case OpPrCreate, OpPrUpdate:
		return "pullRequest"
```

`ops/apply.go`, en el `switch`:

```go
	case domain.OpPrCreate:
		return applyPrCreate(ctx, tx, op, now)
	case domain.OpPrUpdate:
		return applyPrUpdate(ctx, tx, op, now)
```

y `case domain.OpGitPush: return applyGitPush(ctx, tx, op, now)` (sin cambio de
llamada; cambia la firma usada abajo).

- [ ] **Step 4: `ops/pr.go`**

Sacar `reviewPayload` y `applyReviewDecide` de `task.go` y crear:

```go
package ops

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/store"
)

const maxPrTitle = 200

type prCreatePayload struct {
	TaskID  string `json:"taskId"`
	Title   string `json:"title"`
	Branch  string `json:"branch"`
	Base    string `json:"base"`
	HeadSha string `json:"headSha"`
	Draft   bool   `json:"draft"`
}

type prUpdatePayload struct {
	Title *string         `json:"title"`
	State *domain.PrState `json:"state"`
}

type reviewPayload struct {
	PrID      string                    `json:"prId"`
	CommitSha string                    `json:"commitSha"`
	Decision  domain.ReviewDecisionKind `json:"decision"`
	Note      *string                   `json:"note"`
}

func isOpenPr(s domain.PrState) bool { return s == domain.PrOpen || s == domain.PrDraft }

func prTitle(raw string) (string, error) {
	title := strings.TrimSpace(raw)
	if title == "" || utf8.RuneCountInString(title) > maxPrTitle {
		return "", fmt.Errorf("%w: title must be 1-%d characters", ErrInvalid, maxPrTitle)
	}
	return title, nil
}

func existingPr(ctx context.Context, tx store.Tx, id string) (*domain.PullRequest, error) {
	pr, err := tx.GetPullRequest(ctx, id)
	if notFound(err) {
		return nil, fmt.Errorf("%w: unknown pull request", ErrInvalid)
	}
	return pr, err
}

func applyPrCreate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	if op.ActorKind != domain.ActorUser {
		return fmt.Errorf("%w: only people open pull requests", ErrForbidden)
	}
	var p prCreatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	title, err := prTitle(p.Title)
	if err != nil {
		return err
	}
	branch, base := strings.TrimSpace(p.Branch), strings.TrimSpace(p.Base)
	if branch == "" || base == "" || branch == base {
		return fmt.Errorf("%w: branch and base are required and must differ", ErrInvalid)
	}
	if !isSHA(p.HeadSha) {
		return fmt.Errorf("%w: headSha must be 40 hex characters", ErrInvalid)
	}
	if _, err := tx.GetTask(ctx, p.TaskID); err != nil {
		if notFound(err) {
			return fmt.Errorf("%w: unknown task", ErrInvalid)
		}
		return err
	}
	prs, err := tx.PullRequestsByTask(ctx, p.TaskID)
	if err != nil {
		return err
	}
	for _, pr := range prs {
		if isOpenPr(pr.State) {
			return fmt.Errorf("%w: the task already has an open pull request", ErrInvalid)
		}
	}
	if _, err := tx.GetPullRequest(ctx, op.EntityID); err == nil {
		return fmt.Errorf("%w: entityId already in use", ErrInvalid)
	} else if !notFound(err) {
		return err
	}
	number, err := tx.NextPullRequestNumber(ctx)
	if err != nil {
		return err
	}
	ws, err := tx.Workspace(ctx)
	if err != nil {
		return err
	}
	state := domain.PrOpen
	if p.Draft {
		state = domain.PrDraft
	}
	return tx.PutPullRequest(ctx, &domain.PullRequest{
		ID: op.EntityID, WorkspaceID: ws.ID, Number: number, Title: title, State: state,
		AuthorID: op.ActorID, TaskID: domain.Ptr(p.TaskID), Branch: branch, Base: base,
		HeadSha: p.HeadSha, CreatedAt: now, UpdatedAt: now,
	})
}

func applyPrUpdate(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	pr, err := existingPr(ctx, tx, op.EntityID)
	if err != nil {
		return err
	}
	var p prUpdatePayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if p.Title == nil && p.State == nil {
		return fmt.Errorf("%w: nothing to change", ErrInvalid)
	}
	if !isOpenPr(pr.State) {
		return fmt.Errorf("%w: the pull request is %s", ErrInvalid, pr.State)
	}
	authorOrAdmin := func() error {
		if pr.AuthorID == op.ActorID {
			return nil
		}
		role, member, err := tx.WorkspaceRole(ctx, op.ActorID)
		if err != nil {
			return err
		}
		if member && role.CanAdmin() {
			return nil
		}
		return fmt.Errorf("%w: only the author or a project admin can change this pull request", ErrForbidden)
	}
	if p.Title != nil {
		if pr.Title, err = prTitle(*p.Title); err != nil {
			return err
		}
		if err := authorOrAdmin(); err != nil {
			return err
		}
	}
	if p.State != nil {
		switch *p.State {
		case domain.PrOpen, domain.PrDraft, domain.PrClosed:
			if err := authorOrAdmin(); err != nil {
				return err
			}
		case domain.PrMerged:
			// Whoever can write may report a merge: it is what merge detection sends.
		default:
			return fmt.Errorf("%w: invalid state", ErrInvalid)
		}
		pr.State = *p.State
	}
	pr.UpdatedAt = now
	return tx.PutPullRequest(ctx, pr)
}

func applyReviewDecide(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error {
	var p reviewPayload
	if err := decode(*op, &p); err != nil {
		return err
	}
	if !p.Decision.Valid() || !isSHA(p.CommitSha) {
		return fmt.Errorf("%w: decision and a 40-character commitSha are required", ErrInvalid)
	}
	pr, err := existingPr(ctx, tx, p.PrID)
	if err != nil {
		return err
	}
	if pr.State != domain.PrOpen {
		return fmt.Errorf("%w: only an open pull request can be reviewed", ErrInvalid)
	}
	if pr.AuthorID == op.ActorID {
		return fmt.Errorf("%w: authors do not review their own pull request", ErrForbidden)
	}
	var note *string
	if p.Note != nil {
		if n := strings.TrimSpace(*p.Note); n != "" {
			note = &n
		}
	}
	if p.Decision == domain.ReviewRejected && note == nil {
		return fmt.Errorf("%w: requesting changes needs a note", ErrInvalid)
	}
	return tx.PutReviewDecision(ctx, &domain.ReviewDecision{
		ID: op.EntityID, WorkspaceID: pr.WorkspaceID, PrID: domain.Ptr(pr.ID), CommitSha: p.CommitSha,
		Decision: p.Decision, ActorID: op.ActorID, Note: note, CreatedAt: now,
	})
}

// checkAnchor validates an anchored comment: complete, on a task thread whose task has a
// pull request.
func checkAnchor(ctx context.Context, tx store.Tx, th *domain.Thread, a domain.MessageAnchor) error {
	if a.FilePath == "" || a.Line < 1 || (a.Side != "old" && a.Side != "new") || !isSHA(a.CommitSha) {
		return fmt.Errorf("%w: anchor needs filePath, line >= 1, side old|new and a commitSha", ErrInvalid)
	}
	if th.Kind != domain.ThreadTask || th.SubjectID == nil {
		return fmt.Errorf("%w: only a task thread takes anchored comments", ErrInvalid)
	}
	prs, err := tx.PullRequestsByTask(ctx, *th.SubjectID)
	if err != nil {
		return err
	}
	if len(prs) == 0 {
		return fmt.Errorf("%w: the task has no pull request", ErrInvalid)
	}
	return nil
}
```

- [ ] **Step 5: Mensajes anclados y `git.push`**

`message.go`: `messageCreatePayload` suma `Anchor *domain.MessageAnchor \`json:"anchor"\``;
en `applyMessageCreate`, guardar el hilo que devuelve `requireThread` y antes de
`PutMessage`:

```go
	th, err := requireThread(ctx, tx, p.ThreadID, op.ActorID)
	if err != nil {
		return err
	}
	if p.Anchor != nil {
		if err := checkAnchor(ctx, tx, th, *p.Anchor); err != nil {
			return err
		}
	}
```

y `Anchor: p.Anchor` en el `domain.Message`.

`git.go`: la firma pasa a `func applyGitPush(ctx context.Context, tx store.Tx, op *domain.Op, now time.Time) error`
y, después de las validaciones, en lugar de `return nil`:

```go
	prs, err := tx.OpenPullRequestsByBranch(ctx, p.Branch)
	if err != nil {
		return err
	}
	for i := range prs {
		prs[i].HeadSha = p.HeadSha
		prs[i].UpdatedAt = now
		if err := tx.PutPullRequest(ctx, &prs[i]); err != nil {
			return err
		}
	}
	return nil
```

Actualizar su comentario: "Nothing is stored besides the op and its event" → "Besides the
op and its event, it moves the head of the branch's open pull request".

- [ ] **Step 6: Eventos**

En `events.go`, reemplazar el `case domain.OpReviewDecide` y sumar:

```go
	case domain.OpPrCreate:
		pr, err := tx.GetPullRequest(ctx, op.EntityID)
		if err != nil {
			return nil, err
		}
		base.Verb = "pr.opened"
		base.Text = fmt.Sprintf("opened PR #%d “%s”", pr.Number, pr.Title)
		base.TaskID = pr.TaskID
		return base, nil
	case domain.OpPrUpdate:
		var p prUpdatePayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		if p.State == nil || (*p.State != domain.PrMerged && *p.State != domain.PrClosed) {
			return nil, nil
		}
		pr, err := tx.GetPullRequest(ctx, op.EntityID)
		if err != nil {
			return nil, err
		}
		base.Verb = "pr." + string(*p.State)
		base.Text = fmt.Sprintf("%s PR #%d “%s”", *p.State, pr.Number, pr.Title)
		base.TaskID = pr.TaskID
		return base, nil
	case domain.OpReviewDecide:
		var p reviewPayload
		if err := decode(op, &p); err != nil {
			return nil, err
		}
		pr, err := tx.GetPullRequest(ctx, p.PrID)
		if err != nil {
			return nil, err
		}
		base.Verb = "pr.reviewed"
		if p.Decision == domain.ReviewAccepted {
			base.Text = fmt.Sprintf("approved PR #%d", pr.Number)
		} else {
			base.Text = fmt.Sprintf("requested changes on PR #%d", pr.Number)
		}
		base.TaskID = pr.TaskID
		return base, nil
```

`"merged"` y `"closed"` son los valores de `PrState`, así que el texto queda "merged PR #1
“…”" / "closed PR #1 “…”". Si `fileName` queda sin uso, borrarlo y sacar `path` del import.

- [ ] **Step 7: Correr**

Run: `go test ./...` (desde `server/`)
Expected: PASS. Con `TEAMUP_TEST_DB_URL`, también los de Postgres.

- [ ] **Step 8: `shared/api.md`**

En la tabla de ops:

```
| `pr.create` | pullRequest | `taskId`, `title`, `branch`, `base`, `headSha`, `draft?` |
| `pr.update` | pullRequest | `title?`, `state?` |
| `review.decide` | reviewDecision | `prId`, `commitSha`, `decision`, `note?` |
| `message.create` | message | `threadId`, `body`, `authorKind?` (defaults to the op's `actorKind`), `anchor?` (`filePath`, `line`, `side`, `commitSha`) |
```

Y un bloque "Pull request rules (fase 12)" debajo de "Task and label rules (R2)" con las
reglas de la spec (sección *Ops*): validaciones de `pr.create` (incluido que `number` lo
calculan server y cliente como máximo + 1, como el `seq` de las tareas), permisos y
transiciones de `pr.update`, `review.decide` solo sobre PR `open`, no el autor, nota
obligatoria al pedir cambios; ancla solo en hilos `task` cuya tarea tiene PR; `git.push`
mueve `head_sha` de la PR `open`/`draft` de esa rama; eventos `pr.opened`, `pr.merged`,
`pr.closed`, `pr.reviewed` (y que `file.reviewed` ya no se deriva); los efectos cruzados
viajan como ops del mismo lote (`task.update` a `review`/`completed`, `message.create` de
la decisión, `thread.create` del hilo de la tarea) y la detección de merge usa los ids
`pr-merged-<prId>` y `pr-merged-<prId>-task`. En el párrafo de `git.push` de "Server-side
validation…", cambiar "It changes no entity" por "It moves the `head_sha` of the branch's
open or draft pull request".

- [ ] **Step 9: Commit**

```bash
git add server shared/api.md
git commit -m "feat(server): ops pr.create, pr.update, review.decide por PR y comentarios anclados (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 5: `Compare`, `DefaultBase` e `IsMerged` en el desktop

**Files:**
- Create: `desktop/internal/gitsvc/compare.go`, `desktop/internal/gitsvc/compare_test.go`
- Modify: `desktop/internal/bridge/git.go`, `desktop/internal/bridge/bridge_test.go`,
  `desktop/internal/bridge/gitwrite_test.go`, `desktop/internal/shell/bridgeshim.go`
- Modify: `frontend/src/client/types.ts`, `frontend/src/client/bridgeClient.ts`,
  `frontend/src/test/fakeClient.ts`
- Modify: `shared/api.md` (`GitPort` y códigos de error)

**Interfaces:**
- Produces (Go):
  ```go
  type PrFile struct { Path string `json:"path"`; Kind string `json:"kind"`; Additions *int `json:"additions"`; Deletions *int `json:"deletions"` }
  type PrCompare struct { MergeBase string `json:"mergeBase"`; HeadSha string `json:"headSha"`; Files []PrFile `json:"files"` }
  func (s *Service) Compare(ctx context.Context, base, branch string) (*PrCompare, error)
  func (s *Service) DefaultBase(ctx context.Context) (string, error)
  func (s *Service) IsMerged(ctx context.Context, headSha, base string) (bool, error)
  var ErrBranchNotPushed, ErrUnknownRef error
  // bridge
  func (b *Bridge) GitCompare(base, branch string) (*gitsvc.PrCompare, error)
  func (b *Bridge) GitDefaultBase() (string, error)
  func (b *Bridge) GitIsMerged(headSha, base string) (bool, error)
  ```
- Produces (TS, `client/types.ts`):
  ```ts
  export type PrFile = { path: string; kind: 'modified' | 'added' | 'deleted'; additions: number | null; deletions: number | null }
  export type PrCompare = { mergeBase: string; headSha: string; files: PrFile[] }
  // GitPort
  compare(base: string, branch: string): Promise<PrCompare>
  defaultBase(): Promise<string>
  isMerged(headSha: string, base: string): Promise<boolean>
  ```
  Códigos nuevos del bridge: `branch_not_pushed`, `unknown_ref`.

- [ ] **Step 1: Tests de `gitsvc`**

`desktop/internal/gitsvc/compare_test.go` (usa `remoteAndClones`, `commitIn`, `gitIn`,
`write`, `open`, `ctx` del paquete):

```go
package gitsvc_test

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/frannpineroo/teamup/desktop/internal/gitsvc"
)

func TestCompareListsTheBranchChangesAgainstItsMergeBase(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "feat")
	commitIn(t, b, "dir with space/ñandú.txt", "one\ntwo\n", "add")
	write(t, b, "README.md", "hi\nmore\n")
	if err := os.WriteFile(filepath.Join(b, "logo.bin"), []byte{0, 1, 2, 0, 3}, 0o644); err != nil {
		t.Fatal(err)
	}
	gitIn(t, b, "add", "-A")
	gitIn(t, b, "commit", "-m", "edit")
	gitIn(t, b, "push", "-u", "origin", "feat")
	// main moves on after the branch point: it must not show up in the PR.
	commitIn(t, a, "other.txt", "x\n", "main moves")
	gitIn(t, a, "push")

	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Compare(ctx, "main", "feat")
	if err != nil {
		t.Fatal(err)
	}
	if got.HeadSha != gitIn(t, a, "rev-parse", "origin/feat") || got.MergeBase != gitIn(t, a, "merge-base", "origin/main", "origin/feat") {
		t.Fatalf("shas = %+v", got)
	}
	want := map[string]struct {
		kind     string
		add, del int
		binary   bool
	}{
		"README.md":              {"modified", 1, 0, false},
		"dir with space/ñandú.txt": {"added", 2, 0, false},
		"logo.bin":               {"added", 0, 0, true},
	}
	if len(got.Files) != len(want) {
		t.Fatalf("files = %+v", got.Files)
	}
	for _, f := range got.Files {
		w, ok := want[f.Path]
		if !ok || f.Kind != w.kind {
			t.Fatalf("file %+v", f)
		}
		if w.binary != (f.Additions == nil) || (!w.binary && (*f.Additions != w.add || *f.Deletions != w.del)) {
			t.Fatalf("counts %+v", f)
		}
	}
	if got.Files[0].Path != "README.md" {
		t.Fatalf("not sorted: %+v", got.Files)
	}
}

func TestCompareDeletionAndErrors(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "rm")
	gitIn(t, b, "rm", "README.md")
	gitIn(t, b, "commit", "-m", "rm")
	gitIn(t, b, "push", "-u", "origin", "rm")
	svc := open(t, a)
	if err := svc.Fetch(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := svc.Compare(ctx, "main", "rm")
	if err != nil || len(got.Files) != 1 || got.Files[0].Kind != "deleted" || *got.Files[0].Deletions != 1 {
		t.Fatalf("deleted = %+v, %v", got, err)
	}
	if _, err := svc.Compare(ctx, "main", "ghost"); !errors.Is(err, gitsvc.ErrBranchNotPushed) {
		t.Fatalf("ghost branch: %v", err)
	}
	if _, err := svc.Compare(ctx, "ghost", "rm"); !errors.Is(err, gitsvc.ErrUnknownRef) {
		t.Fatalf("ghost base: %v", err)
	}
}

func TestIsMergedAndDefaultBase(t *testing.T) {
	_, a, b := remoteAndClones(t)
	svc := open(t, a)
	if base, err := svc.DefaultBase(ctx); err != nil || base != "main" {
		t.Fatalf("default base = %q, %v", base, err)
	}
	gitIn(t, b, "switch", "-c", "ff")
	commitIn(t, b, "ff.txt", "x\n", "ff")
	gitIn(t, b, "push", "-u", "origin", "ff")
	head := gitIn(t, b, "rev-parse", "HEAD")
	gitIn(t, b, "switch", "-c", "squashme", "main")
	commitIn(t, b, "sq.txt", "x\n", "sq")
	gitIn(t, b, "push", "-u", "origin", "squashme")
	squashHead := gitIn(t, b, "rev-parse", "HEAD")
	must := func(sha string, want bool) {
		t.Helper()
		if err := svc.Fetch(ctx); err != nil {
			t.Fatal(err)
		}
		got, err := svc.IsMerged(ctx, sha, "main")
		if err != nil || got != want {
			t.Fatalf("isMerged(%s) = %v, %v; want %v", sha[:7], got, err, want)
		}
	}
	must(head, false)
	// Fast-forward main to ff.
	gitIn(t, b, "switch", "main")
	gitIn(t, b, "merge", "--ff-only", "ff")
	gitIn(t, b, "push")
	must(head, true)
	// Squash merge: the branch's own sha never reaches main.
	gitIn(t, b, "merge", "--squash", "squashme")
	gitIn(t, b, "commit", "-m", "squashed")
	gitIn(t, b, "push")
	must(squashHead, false)
	// A sha this clone has never seen.
	must("0123456789abcdef0123456789abcdef01234567", false)
	if got, err := svc.IsMerged(ctx, head, "ghost"); err != nil || got {
		t.Fatalf("unknown base = %v, %v", got, err)
	}
}

func TestDefaultBaseFallsBackWithoutOriginHead(t *testing.T) {
	_, a, _ := remoteAndClones(t)
	gitIn(t, a, "remote", "set-head", "origin", "--delete")
	if base, err := open(t, a).DefaultBase(ctx); err != nil || base != "main" {
		t.Fatalf("fallback = %q, %v", base, err)
	}
}
```

Run (desde `desktop/`): `go test ./internal/gitsvc/ -run 'Compare|IsMerged|DefaultBase'`
Expected: FAIL de compilación.

- [ ] **Step 2: Implementar `compare.go`**

`desktop/internal/gitsvc/compare.go`:

```go
package gitsvc

import (
	"context"
	"errors"
	"sort"
	"strconv"
	"strings"
)

var (
	ErrBranchNotPushed = errors.New("gitsvc: the branch is not on origin")
	ErrUnknownRef      = errors.New("gitsvc: the base branch is not on origin")
)

// PrFile is one file a pull request changes. Additions and Deletions are nil for binary
// files.
type PrFile struct {
	Path      string `json:"path"`
	Kind      string `json:"kind"`
	Additions *int   `json:"additions"`
	Deletions *int   `json:"deletions"`
}

// PrCompare is a pull request's diff: origin/<branch> against its merge base with
// origin/<base>.
type PrCompare struct {
	MergeBase string   `json:"mergeBase"`
	HeadSha   string   `json:"headSha"`
	Files     []PrFile `json:"files"`
}

// remoteSha resolves origin/<branch> to a commit; false when origin has no such branch.
func (s *Service) remoteSha(ctx context.Context, branch string) (string, bool) {
	if strings.TrimSpace(branch) == "" {
		return "", false
	}
	out, _, err := s.run(ctx, localTimeout, "rev-parse", "--verify", "--quiet", "refs/remotes/origin/"+branch+"^{commit}")
	if err != nil {
		return "", false
	}
	return strings.TrimSpace(out), true
}

// Compare reads the files origin/<branch> changes since it left origin/<base>. It does not
// fetch: callers fetch first. Renames count as a deletion plus an addition.
func (s *Service) Compare(ctx context.Context, base, branch string) (*PrCompare, error) {
	head, ok := s.remoteSha(ctx, branch)
	if !ok {
		return nil, ErrBranchNotPushed
	}
	baseSha, ok := s.remoteSha(ctx, base)
	if !ok {
		return nil, ErrUnknownRef
	}
	out, stderr, err := s.run(ctx, localTimeout, "merge-base", baseSha, head)
	if err != nil {
		return nil, gitFailure("merge-base", out, stderr, err, nil)
	}
	mergeBase := strings.TrimSpace(out)
	names, stderr, err := s.run(ctx, localTimeout, "diff", "--no-renames", "--name-status", "-z", mergeBase, head)
	if err != nil {
		return nil, gitFailure("diff", names, stderr, err, nil)
	}
	nums, stderr, err := s.run(ctx, localTimeout, "diff", "--no-renames", "--numstat", "-z", mergeBase, head)
	if err != nil {
		return nil, gitFailure("diff", nums, stderr, err, nil)
	}
	counts := map[string][2]*int{}
	for _, rec := range strings.Split(nums, "\x00") {
		parts := strings.SplitN(rec, "\t", 3)
		if len(parts) != 3 {
			continue
		}
		add, errA := strconv.Atoi(parts[0])
		del, errD := strconv.Atoi(parts[1])
		if errA != nil || errD != nil { // "-\t-" marks a binary file
			counts[parts[2]] = [2]*int{nil, nil}
			continue
		}
		counts[parts[2]] = [2]*int{&add, &del}
	}
	files := []PrFile{}
	tokens := strings.Split(strings.TrimSuffix(names, "\x00"), "\x00")
	for i := 0; i+1 < len(tokens); i += 2 {
		path := tokens[i+1]
		kind := "modified"
		switch tokens[i] {
		case "A":
			kind = "added"
		case "D":
			kind = "deleted"
		}
		c := counts[path]
		files = append(files, PrFile{Path: path, Kind: kind, Additions: c[0], Deletions: c[1]})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].Path < files[j].Path })
	return &PrCompare{MergeBase: mergeBase, HeadSha: head, Files: files}, nil
}

// DefaultBase is origin's default branch: origin/HEAD, else main, else master, else "".
func (s *Service) DefaultBase(ctx context.Context) (string, error) {
	out, _, err := s.run(ctx, localTimeout, "symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD")
	if err == nil {
		if b := strings.TrimPrefix(strings.TrimSpace(out), "origin/"); b != "" {
			return b, nil
		}
	}
	for _, b := range []string{"main", "master"} {
		if _, ok := s.remoteSha(ctx, b); ok {
			return b, nil
		}
	}
	return "", nil
}

// IsMerged reports whether headSha is already in origin/<base>. An unknown sha or base is
// not merged.
func (s *Service) IsMerged(ctx context.Context, headSha, base string) (bool, error) {
	baseSha, ok := s.remoteSha(ctx, base)
	if !ok {
		return false, nil
	}
	return s.isAncestor(ctx, headSha, baseSha), nil
}
```

Notas para el implementador: con `-z`, `--numstat` de un archivo sin renombre da
`add\tdel\tpath\0`; `--name-status` da `X\0path\0`. Si `git` falta, `s.run` devuelve
`ErrGitMissing` y `remoteSha` lo toma como "no existe": `Compare` contesta
`ErrBranchNotPushed`. Es aceptable porque el bridge ya falla antes con `git_missing` al
vincular.

Run: `go test ./internal/gitsvc/` → PASS.

- [ ] **Step 3: Bridge**

`bridge/git.go`:

```go
// GitCompare reads a pull request's files: origin/<branch> against its merge base with
// origin/<base>. It does not fetch.
func (b *Bridge) GitCompare(base, branch string) (*gitsvc.PrCompare, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (*gitsvc.PrCompare, error) { return s.Compare(ctx, base, branch) })
}

func (b *Bridge) GitDefaultBase() (string, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (string, error) { return s.DefaultBase(ctx) })
}

func (b *Bridge) GitIsMerged(headSha, base string) (bool, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) (bool, error) { return s.IsMerged(ctx, headSha, base) })
}
```

En `gitError`, primer `switch`, antes de `ErrNotFound`:

```go
	case errors.Is(err, gitsvc.ErrBranchNotPushed):
		return &Error{Code: "branch_not_pushed", Message: "the branch is not on origin"}
	case errors.Is(err, gitsvc.ErrUnknownRef):
		return &Error{Code: "unknown_ref", Message: "the base branch is not on origin"}
```

(confirmar que `onClone` pasa los errores de `fn` por `gitError`; si no, envolverlos ahí
como hacen los otros métodos de lectura).

`shell/bridgeshim.go`: sumar `"GitCompare", "GitDefaultBase", "GitIsMerged"` a `Methods`
(en la línea de `GitSync…`).

`bridge_test.go`, `TestMethodSetMatchesBridgeApi`: la lista queda
`…, "GitCommit", "GitCompare", "GitCreateBranch", "GitDefaultBase", "GitDiff", "GitFetch",
"GitFile", "GitHead", "GitIsMerged", "GitPull", …`.

`gitwrite_test.go`, nuevo test:

```go
func TestGitCompareThroughTheBridge(t *testing.T) {
	b, _, mate := linkedClone(t)
	sh(t, mate, "switch", "-c", "feat")
	if err := os.WriteFile(filepath.Join(mate, "f.txt"), []byte("f\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	sh(t, mate, "add", "-A")
	sh(t, mate, "commit", "-m", "f")
	sh(t, mate, "push", "-u", "origin", "feat")
	if err := b.GitFetch(); err != nil {
		t.Fatal(err)
	}
	cmp, err := b.GitCompare("main", "feat")
	if err != nil || len(cmp.Files) != 1 || cmp.Files[0].Path != "f.txt" {
		t.Fatalf("compare = %+v, %v", cmp, err)
	}
	if base, err := b.GitDefaultBase(); err != nil || base != "main" {
		t.Fatalf("default base = %q, %v", base, err)
	}
	if merged, err := b.GitIsMerged(cmp.HeadSha, "main"); err != nil || merged {
		t.Fatalf("merged = %v, %v", merged, err)
	}
	_, err = b.GitCompare("main", "ghost")
	assertCode(t, err, "branch_not_pushed")
	_, err = b.GitCompare("ghost", "feat")
	assertCode(t, err, "unknown_ref")
}
```

Run: `go test ./...` (desde `desktop/`) → PASS.

- [ ] **Step 4: Cliente del frontend**

`client/types.ts`: los tipos `PrFile`/`PrCompare` de **Interfaces** y en `GitPort`, después
de `schema`:

```ts
  /** A pull request's files: origin/<branch> against its merge base with origin/<base>. No fetch. */
  compare(base: string, branch: string): Promise<PrCompare>
  /** origin's default branch; '' when it cannot tell. */
  defaultBase(): Promise<string>
  /** Whether headSha is already in origin/<base>. */
  isMerged(headSha: string, base: string): Promise<boolean>
```

`bridgeClient.ts`: en la interfaz de la API de Wails
`GitCompare(base: string, branch: string): Promise<PrCompare>`,
`GitDefaultBase(): Promise<string>`, `GitIsMerged(headSha: string, base: string): Promise<boolean>`;
en el objeto `git`:

```ts
    compare: (base, branch) => viaBridge(this.api.GitCompare(base, branch)),
    defaultBase: () => viaBridge(this.api.GitDefaultBase()),
    isMerged: (headSha, base) => viaBridge(this.api.GitIsMerged(headSha, base)),
```

`test/fakeClient.ts`, en `git`:

```ts
    compare: vi.fn(async (_base: string, _branch: string): Promise<PrCompare> => ({
      mergeBase: 'b'.repeat(40),
      headSha: 'a'.repeat(40),
      files: [{ path: 'src/login.ts', kind: 'modified', additions: 2, deletions: 1 }],
    })),
    defaultBase: vi.fn(async () => 'main'),
    isMerged: vi.fn(async (_headSha: string, _base: string) => false),
```

Si `bridgeClient.test.ts` verifica la lista de métodos de la API, sumar los tres.

Run (desde `frontend/`): `npx vitest run && npx tsc -b` → PASS.

- [ ] **Step 5: `shared/api.md`**

En el bloque `interface GitPort`, después de `push()`:

```ts
  compare(base: string, branch: string): Promise<PrCompare> // origin/<branch> vs its merge base with origin/<base>; no fetch
  defaultBase(): Promise<string>                   // origin/HEAD, else main, else master, else ''
  isMerged(headSha: string, base: string): Promise<boolean> // headSha already in origin/<base>
```

y el tipo `type PrFile = …; type PrCompare = …` junto a `GitChange`. En los códigos de
error de lectura, sumar `branch_not_pushed` (no existe `origin/<branch>`) y `unknown_ref`
(no existe `origin/<base>`).

- [ ] **Step 6: Commit**

```bash
git add desktop frontend/src/client frontend/src/test/fakeClient.ts shared/api.md
git commit -m "feat(desktop): compare, rama base por defecto y detección de merge en gitsvc (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Tarea 6: Dominio del frontend: ops, apply y view model de PR

**Files:**
- Modify: `frontend/src/domain/types.ts`, `frontend/src/domain/ops.ts`,
  `frontend/src/domain/apply.ts`
- Modify: `frontend/src/types.ts`, `frontend/src/store/selectors.ts`,
  `frontend/src/store/workspace.tsx` (sale `review-file`/`accept-file`/`reject-file`)
- Modify: `frontend/src/test/builders.ts` (builder `pullRequest`)
- Create: `frontend/src/domain/apply.pr.test.ts`, `frontend/src/store/selectors.pr.test.ts`

**Interfaces:**
- Consumes: wire de la Tarea 4 (payloads y eventos).
- Produces:
  ```ts
  // domain/types.ts
  export type PrState = 'open' | 'draft' | 'merged' | 'closed'
  export type MessageAnchor = { filePath: string; line: number; side: 'old' | 'new'; commitSha: string }
  // PullRequest suma branch, base, headSha, createdAt, updatedAt; Message suma anchor?; ReviewDecision suma prId?, filePath pasa a opcional
  // types.ts (view model)
  export type ReviewVerdict = { actorId: string; decision: 'accepted' | 'rejected'; note?: string; commitSha: string; at: string; stale: boolean }
  export type PullRequest = { id: string; number: number; title: string; state: PrState; authorId: string; taskId?: string; branch: string; base: string; headSha: string; updatedAt: string; verdicts: ReviewVerdict[]; comments: number }
  export type PrRef = { id: string; number: number; state: PrState }   // Task.pr
  // Message (view) suma anchor?: MessageAnchor
  // store/selectors.ts
  export function currentPrOf<T extends { state: PrState; number: number }>(prs: T[]): T | undefined
  export function needsReview(pr: PullRequest, viewerId: string): boolean
  // WorkspaceIndex suma prsById: ReadonlyMap<Id, PullRequest>
  // test/builders.ts
  export function pullRequest(id: string, overrides?: Partial<DomainPullRequest>): DomainPullRequest
  ```

- [ ] **Step 1: Builder**

En `test/builders.ts` (importar `PullRequest` de `../domain/types`):

```ts
export function pullRequest(id: string, overrides: Partial<PullRequest> = {}): PullRequest {
  return {
    id, workspaceId: 'ws-1', number: 1, title: id, state: 'open', authorId: 'user-1', taskId: null,
    branch: 'feat', base: 'main', headSha: 'a'.repeat(40), createdAt: at, updatedAt: at, ...overrides,
  }
}
```

- [ ] **Step 2: Tests de `apply`**

`frontend/src/domain/apply.pr.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { serverOp } from '../test/builders'
import { applyOps } from './apply'
import { emptyEntities, type Entities } from './types'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

function withTask(): Entities {
  return applyOps(emptyEntities(), [serverOp('task.create', 't1', { title: 'Login', branch: 'feat' }, 1)])
}

describe('pull request ops', () => {
  it('pr.create numbers per workspace and narrates', () => {
    const e = applyOps(withTask(), [
      serverOp('pr.create', 'pr-1', { taskId: 't1', title: ' Login ', branch: 'feat', base: 'main', headSha: A }, 2),
      serverOp('pr.create', 'pr-2', { taskId: 't1', title: 'Other', branch: 'x', base: 'main', headSha: A, draft: true }, 3),
    ])
    expect(e.pullRequests['pr-1']).toMatchObject({ number: 1, title: 'Login', state: 'open', authorId: 'user-1', taskId: 't1', branch: 'feat', base: 'main', headSha: A })
    expect(e.pullRequests['pr-2']).toMatchObject({ number: 2, state: 'draft' })
    expect(e.events.find((ev) => ev.verb === 'pr.opened' && ev.text === 'opened PR #1 “Login”')?.taskId).toBe('t1')
  })

  it('pr.update renames, drafts and narrates merges and closes', () => {
    let e = applyOps(withTask(), [serverOp('pr.create', 'pr-1', { taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: A }, 2)])
    e = applyOps(e, [serverOp('pr.update', 'pr-1', { title: 'Login v2', state: 'draft' }, 3)])
    expect(e.pullRequests['pr-1']).toMatchObject({ title: 'Login v2', state: 'draft' })
    e = applyOps(e, [serverOp('pr.update', 'pr-1', { state: 'merged' }, 4)])
    expect(e.events[0]).toMatchObject({ verb: 'pr.merged', text: 'merged PR #1 “Login v2”', taskId: 't1' })
  })

  it('git.push moves the head of the open PR on that branch only', () => {
    let e = applyOps(withTask(), [
      serverOp('pr.create', 'pr-1', { taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: A }, 2),
      serverOp('task.create', 't2', { title: 'Two' }, 3),
      serverOp('pr.create', 'pr-2', { taskId: 't2', title: 'Two', branch: 'two', base: 'main', headSha: A }, 4),
      serverOp('pr.update', 'pr-2', { state: 'closed' }, 5),
    ])
    e = applyOps(e, [serverOp('git.push', 'feat', { branch: 'feat', headSha: B, commits: 1 }, 6), serverOp('git.push', 'two', { branch: 'two', headSha: B, commits: 1 }, 7)])
    expect(e.pullRequests['pr-1'].headSha).toBe(B)
    expect(e.pullRequests['pr-2'].headSha).toBe(A)
  })

  it('review.decide belongs to the PR and narrates', () => {
    let e = applyOps(withTask(), [serverOp('pr.create', 'pr-1', { taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: A }, 2)])
    e = applyOps(e, [serverOp('review.decide', 'rd-1', { prId: 'pr-1', commitSha: A, decision: 'rejected', note: 'fix' }, 3, 'user-2')])
    expect(e.reviewDecisions[0]).toMatchObject({ id: 'rd-1', prId: 'pr-1', filePath: null, decision: 'rejected', note: 'fix', actorId: 'user-2' })
    expect(e.events[0]).toMatchObject({ verb: 'pr.reviewed', text: 'requested changes on PR #1', taskId: 't1' })
    e = applyOps(e, [serverOp('review.decide', 'rd-2', { prId: 'pr-1', commitSha: A, decision: 'accepted' }, 4, 'user-2')])
    expect(e.events[0].text).toBe('approved PR #1')
  })

  it('message.create keeps the anchor', () => {
    const anchor = { filePath: 'src/a.ts', line: 3, side: 'new' as const, commitSha: A }
    const e = applyOps(withTask(), [
      serverOp('thread.create', 'thread-task-t1', { kind: 'task', subjectId: 't1', visibility: 'team' }, 2),
      serverOp('message.create', 'm1', { threadId: 'thread-task-t1', body: 'why?', anchor }, 3),
    ])
    expect(e.messages.m1.anchor).toEqual(anchor)
  })
})
```

Run: `npx vitest run src/domain/apply.pr.test.ts` → FAIL (tipos y ops inexistentes).

- [ ] **Step 3: Tipos y ops**

`domain/types.ts`:

```ts
export type PrState = 'open' | 'draft' | 'merged' | 'closed'

export type PullRequest = {
  id: Id
  workspaceId: Id
  number: number
  title: string
  state: PrState
  authorId: Id
  taskId?: Id | null
  branch: string
  base: string
  headSha: string
  createdAt: Timestamp
  updatedAt: Timestamp
}

/** Pins a message to one line of a pull request's diff: "new" counts lines of the head,
 * "old" of the merge base. */
export type MessageAnchor = { filePath: string; line: number; side: 'old' | 'new'; commitSha: string }
```

`Message` suma `anchor?: MessageAnchor | null`; `ReviewDecision` suma
`prId?: Id | null` y `filePath` pasa a `filePath?: string | null`.

`domain/ops.ts`: `OpName` suma `'pr.create' | 'pr.update'`; en `OpPayloads`:

```ts
  'pr.create': { taskId: Id; title: string; branch: string; base: string; headSha: string; draft?: boolean }
  'pr.update': Partial<{ title: string; state: PrState }>
  'message.create': { threadId: Id; body: string; authorKind?: ActorKind; anchor?: MessageAnchor }
  'review.decide': { prId: Id; commitSha: string; decision: ReviewDecisionKind; note?: string | null }
```

`ENTITY_BY_OP` suma `'pr.create': 'pullRequest', 'pr.update': 'pullRequest'`. Importar
`MessageAnchor` y `PrState`.

- [ ] **Step 4: `apply`**

En `domain/apply.ts` (importar `PullRequest`):

```ts
function isOpenPr(pr: PullRequest): boolean {
  return pr.state === 'open' || pr.state === 'draft'
}

function nextPrNumber(entities: Entities): number {
  return Object.values(entities.pullRequests).reduce((max, p) => Math.max(max, p.number), 0) + 1
}

function applyPrCreate(entities: Entities, op: Op<'pr.create'>): Entities {
  if (entities.pullRequests[op.entityId]) return entities
  const p = op.payload
  const pr: PullRequest = {
    id: op.entityId,
    workspaceId: entities.workspace.id,
    number: nextPrNumber(entities),
    title: p.title.trim(),
    state: p.draft ? 'draft' : 'open',
    authorId: op.actorId,
    taskId: p.taskId,
    branch: p.branch.trim(),
    base: p.base.trim(),
    headSha: p.headSha,
    createdAt: op.at,
    updatedAt: op.at,
  }
  return { ...entities, pullRequests: { ...entities.pullRequests, [pr.id]: pr } }
}

function applyPrUpdate(entities: Entities, op: Op<'pr.update'>): Entities {
  const pr = entities.pullRequests[op.entityId]
  if (!pr) return entities
  const next: PullRequest = {
    ...pr,
    ...(op.payload.title !== undefined ? { title: op.payload.title.trim() } : {}),
    ...(op.payload.state ? { state: op.payload.state } : {}),
    updatedAt: op.at,
  }
  return { ...entities, pullRequests: { ...entities.pullRequests, [pr.id]: next } }
}

/** A push moves the head of the branch's open pull request, like the server does. */
function applyGitPush(entities: Entities, op: Op<'git.push'>): Entities {
  const { branch, headSha } = op.payload
  let changed = false
  const pullRequests = { ...entities.pullRequests }
  for (const pr of Object.values(entities.pullRequests)) {
    if (pr.branch === branch && isOpenPr(pr) && pr.headSha !== headSha) {
      pullRequests[pr.id] = { ...pr, headSha, updatedAt: op.at }
      changed = true
    }
  }
  return changed ? { ...entities, pullRequests } : entities
}
```

`applyReviewDecide` pasa a:

```ts
function applyReviewDecide(entities: Entities, op: Op<'review.decide'>): Entities {
  if (entities.reviewDecisions.some((d) => d.id === op.entityId)) return entities
  return {
    ...entities,
    reviewDecisions: [
      {
        id: op.entityId,
        workspaceId: entities.workspace.id,
        prId: op.payload.prId,
        filePath: null,
        commitSha: op.payload.commitSha,
        decision: op.payload.decision,
        actorId: op.actorId,
        note: op.payload.note?.trim() || null,
        createdAt: op.at,
      },
      ...entities.reviewDecisions,
    ],
  }
}
```

En `applyMessageCreate`, el `message` suma `anchor: op.payload.anchor ?? null`.

En `applyOp`:

```ts
    case 'pr.create':
      next = applyPrCreate(next, op as Op<'pr.create'>)
      break
    case 'pr.update':
      next = applyPrUpdate(next, op as Op<'pr.update'>)
      break
…
    case 'git.push':
      next = applyGitPush(next, op as Op<'git.push'>)
      break
```

En `deriveEvent` (recibe las entidades ya aplicadas: `withEvent(next, op)`), reemplazar el
caso `review.decide` y sumar:

```ts
    case 'pr.create': {
      const pr = entities.pullRequests[op.entityId]
      if (!pr) return null
      return { ...base, verb: 'pr.opened', text: `opened PR #${pr.number} “${pr.title}”`, taskId: pr.taskId ?? null, filePath: null }
    }
    case 'pr.update': {
      const payload = op.payload as Op<'pr.update'>['payload']
      const pr = entities.pullRequests[op.entityId]
      if (!pr || (payload.state !== 'merged' && payload.state !== 'closed')) return null
      return { ...base, verb: `pr.${payload.state}`, text: `${payload.state} PR #${pr.number} “${pr.title}”`, taskId: pr.taskId ?? null, filePath: null }
    }
    case 'review.decide': {
      const payload = op.payload as Op<'review.decide'>['payload']
      const pr = entities.pullRequests[payload.prId]
      if (!pr) return null
      const text = payload.decision === 'accepted' ? `approved PR #${pr.number}` : `requested changes on PR #${pr.number}`
      return { ...base, verb: 'pr.reviewed', text, taskId: pr.taskId ?? null, filePath: null }
    }
```

Si `fileName` queda sin uso en `apply.ts`, borrarlo.

Run: `npx vitest run src/domain/apply.pr.test.ts` → PASS.

- [ ] **Step 5: Tests del view model**

`frontend/src/store/selectors.pr.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { applyOps } from '../domain/apply'
import { fromSnapshot } from '../domain/snapshot'
import { pullRequest, serverOp, snapshotDTO, task, user } from '../test/builders'
import { buildWorkspace, currentPrOf, needsReview } from './selectors'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)
const viewer = { userId: 'user-1', orgRole: 'owner' as const }
const git = { tree: null, files: {} }

function entities() {
  return fromSnapshot(
    snapshotDTO({
      users: [user('user-1'), user('user-2')],
      tasks: [task('t1', { branch: 'feat' })],
      pullRequests: [pullRequest('pr-old', { number: 1, taskId: 't1', state: 'merged' }), pullRequest('pr-1', { number: 2, taskId: 't1', authorId: 'user-2', branch: 'feat' })],
    }),
    viewer,
  )
}

describe('pull request view model', () => {
  it('keeps the latest decision per reviewer and marks it stale after a push', () => {
    let e = applyOps(entities(), [
      serverOp('review.decide', 'rd-1', { prId: 'pr-1', commitSha: A, decision: 'accepted' }, 1, 'user-1'),
      serverOp('review.decide', 'rd-2', { prId: 'pr-1', commitSha: A, decision: 'rejected', note: 'fix' }, 2, 'user-1'),
    ])
    let pr = buildWorkspace(e, {}, git).pullRequests.find((p) => p.id === 'pr-1')!
    expect(pr.verdicts).toEqual([{ actorId: 'user-1', decision: 'rejected', note: 'fix', commitSha: A, at: expect.any(String), stale: false }])
    expect(needsReview(pr, 'user-1')).toBe(false)

    e = applyOps(e, [serverOp('git.push', 'feat', { branch: 'feat', headSha: B, commits: 1 }, 3, 'user-2')])
    pr = buildWorkspace(e, {}, git).pullRequests.find((p) => p.id === 'pr-1')!
    expect(pr.verdicts[0].stale).toBe(true)
    expect(needsReview(pr, 'user-1')).toBe(true)
    expect(needsReview(pr, 'user-2')).toBe(false) // the author
  })

  it('counts anchored comments and lists PRs newest first', () => {
    const e = applyOps(entities(), [
      serverOp('thread.create', 'thread-task-t1', { kind: 'task', subjectId: 't1', visibility: 'team' }, 1),
      serverOp('message.create', 'm1', { threadId: 'thread-task-t1', body: 'x', anchor: { filePath: 'a', line: 1, side: 'new', commitSha: A } }, 2),
      serverOp('message.create', 'm2', { threadId: 'thread-task-t1', body: 'plain' }, 3),
    ])
    const ws = buildWorkspace(e, {}, git)
    expect(ws.pullRequests.map((p) => p.id)).toEqual(['pr-1', 'pr-old'])
    expect(ws.pullRequests[0].comments).toBe(1)
    expect(ws.tasks[0].pr).toEqual({ id: 'pr-1', number: 2, state: 'open' })
    expect(ws.tasks[0].conversation.find((m) => m.id === 'm1')?.anchor?.line).toBe(1)
  })

  it('currentPrOf prefers the open one, else the newest', () => {
    expect(currentPrOf([{ state: 'merged', number: 3 }, { state: 'draft', number: 2 }])?.number).toBe(2)
    expect(currentPrOf([{ state: 'merged', number: 1 }, { state: 'closed', number: 4 }])?.number).toBe(4)
    expect(currentPrOf([])).toBeUndefined()
  })
})
```

(`git` debe tener la forma de `GitCache` de `selectors.ts`; si los nombres difieren,
ajustar a los que pide `buildWorkspace`).

Run → FAIL.

- [ ] **Step 6: View model**

`types.ts` (view model):

```ts
import type { LabelColor, MessageAnchor, PrState, TaskPriority } from './domain/types'
export type { MessageAnchor, PrState }

export type Message = {
  id: string
  authorId: string
  body: string
  at: string
  anchor?: MessageAnchor
}

/** A reviewer's latest decision; stale when it was made on another head. */
export type ReviewVerdict = { actorId: string; decision: 'accepted' | 'rejected'; note?: string; commitSha: string; at: string; stale: boolean }

export type PullRequest = {
  id: string
  number: number
  title: string
  state: PrState
  authorId: string
  taskId?: string
  branch: string
  base: string
  headSha: string
  updatedAt: string
  verdicts: ReviewVerdict[]
  comments: number
}

/** What a task knows of its pull request; the full one is index.prsById. */
export type PrRef = { id: string; number: number; state: PrState }
```

`Task.pr?: PullRequest` pasa a `pr?: PrRef`.

`store/selectors.ts`:

```ts
function toMessage(m: Entities['messages'][Id]): Message {
  return { id: m.id, authorId: m.authorId, body: m.body, at: m.createdAt, ...(m.anchor ? { anchor: m.anchor } : {}) }
}

const isOpenState = (s: PrState) => s === 'open' || s === 'draft'

/** The pull request a task shows: its open or draft one, else its newest. */
export function currentPrOf<T extends { state: PrState; number: number }>(prs: T[]): T | undefined {
  return prs.find((p) => isOpenState(p.state)) ?? [...prs].sort((a, b) => b.number - a.number)[0]
}

/** Open, not mine, and I have no decision on its current head. */
export function needsReview(pr: PullRequest, viewerId: Id): boolean {
  return pr.state === 'open' && pr.authorId !== viewerId && !pr.verdicts.some((v) => v.actorId === viewerId && !v.stale)
}

function buildPullRequest(entities: Entities, pr: Entities['pullRequests'][Id]): PullRequest {
  const latest = new Map<Id, ReviewVerdict>()
  for (const d of entities.reviewDecisions) {
    // Newest first: the first one per reviewer is the one that counts.
    if (d.prId !== pr.id || latest.has(d.actorId)) continue
    latest.set(d.actorId, {
      actorId: d.actorId,
      decision: d.decision,
      ...(d.note ? { note: d.note } : {}),
      commitSha: d.commitSha,
      at: d.createdAt,
      stale: d.commitSha !== pr.headSha,
    })
  }
  const messageIds = pr.taskId ? (entities.messageIdsByThread[taskThreadId(pr.taskId)] ?? []) : []
  return {
    id: pr.id,
    number: pr.number,
    title: pr.title,
    state: pr.state,
    authorId: pr.authorId,
    ...(pr.taskId ? { taskId: pr.taskId } : {}),
    branch: pr.branch,
    base: pr.base,
    headSha: pr.headSha,
    updatedAt: pr.updatedAt,
    verdicts: [...latest.values()],
    comments: messageIds.filter((id) => entities.messages[id]?.anchor).length,
  }
}
```

En `buildTask`, el fallback sin `lookups` pasa a
`currentPrOf(Object.values(entities.pullRequests).filter((p) => p.taskId === task.id))` y el
campo a `pr: pr ? { id: pr.id, number: pr.number, state: pr.state } : undefined`. Borrar
`toLegacyPr`.

En `createWorkspaceBuilder`:
- `prByTaskId` (entidades) agrupa por tarea y elige con `currentPrOf`.
- `const pullRequests = Object.values(entities.pullRequests).map((p) => buildPullRequest(entities, p)).sort((a, b) => b.number - a.number)`.
- `prsByTaskId` se arma agrupando `pullRequests` por `taskId` y eligiendo con `currentPrOf`.
- `index` suma `prsById: new Map(pullRequests.map((p) => [p.id, p]))`; `WorkspaceIndex`
  suma `prsById: ReadonlyMap<Id, PullRequest>`.

- [ ] **Step 7: Sacar la revisión por archivo**

En `store/workspace.tsx`, borrar las acciones `review-file`, `accept-file` y `reject-file`
(tipo `Action` y `case`s). Si `headShaRef` queda sin uso, borrarlo con lo que lo llena.
`grep -rn "accept-file\|reject-file\|review-file\|toLegacyPr" frontend/src` → vacío.

Revisar los usos de `task.pr` y `workspace.pullRequests` que el compilador marque
(`npx tsc -b`): `TaskDetail` usa `task.pr.number` (sigue existiendo en `PrRef`); `GitPanel`
ya filtra `open`/`draft`.

- [ ] **Step 8: Correr todo**

Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

- [ ] **Step 9: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): ops de PR, decisiones por PR y view model con veredictos (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 7: Hilo de la tarea, diálogo Open PR y tarjeta de PR

**Files:**
- Modify: `frontend/src/store/workspace.tsx` (acciones nuevas y `taskThreadOps`)
- Create: `frontend/src/shared/components/TaskThread.tsx`, `VerdictChips.tsx`,
  `PrCard.tsx`, `OpenPrDialog.tsx`
- Create: `frontend/src/store/review.test.tsx`,
  `frontend/src/shared/components/OpenPrDialog.test.tsx`
- Modify: `frontend/src/views/TaskDetail.tsx`, `views/TaskDetail.test.tsx`,
  `frontend/src/shared/components/GitPanel.tsx`, `frontend/src/index.css`

**Interfaces:**
- Consumes: Tarea 5 (`client.git.compare`, `defaultBase`), Tarea 6 (ops, `PrRef`,
  `index.prsById`, `taskThreadId`), Tarea 2 (`gitMenu` con `openPr`).
- Produces (acciones del store):
  ```ts
  | { type: 'send-task-message'; taskId: string; body: string; anchor?: MessageAnchor }
  | { type: 'create-pr'; taskId: string; title: string; branch: string; base: string; headSha: string; draft: boolean }
  | { type: 'update-pr'; prId: string; patch: { title?: string; state?: 'open' | 'draft' | 'closed' } }
  | { type: 'mark-merged'; prId: string; detected?: boolean }
  | { type: 'decide-review'; prId: string; decision: 'accepted' | 'rejected'; commitSha: string; note?: string }
  ```
  Componentes: `TaskThread({ task })`, `VerdictChips({ verdicts })`,
  `PrCard({ task, onOpenPr })`, `OpenPrDialog({ task, onClose })`.

- [ ] **Step 1: Tests de las acciones**

`frontend/src/store/review.test.tsx`:

```tsx
import { act } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { bootWorkspace } from '../test/boot'
import { pullRequest, task, user } from '../test/builders'

const A = 'a'.repeat(40)
const sent = (client: { mutated: { op: string; id: string; entityId: string; payload: unknown }[][] }) => client.mutated.at(-1)!

describe('review actions', () => {
  it('the first task message creates the task thread in the same batch', async () => {
    const { store, client } = await bootWorkspace({ tasks: [task('t1')] })
    await act(() => store.dispatch({ type: 'send-task-message', taskId: 't1', body: ' hi ' }))
    expect(sent(client).map((o) => [o.op, o.entityId])).toEqual([['thread.create', 'thread-task-t1'], ['message.create', expect.any(String)]])
    expect(sent(client)[0].payload).toEqual({ kind: 'task', subjectId: 't1', visibility: 'team' })
    expect(sent(client)[1].payload).toEqual({ threadId: 'thread-task-t1', body: 'hi' })
    await act(() => store.dispatch({ type: 'send-task-message', taskId: 't1', body: 'again' }))
    expect(sent(client).map((o) => o.op)).toEqual(['message.create'])
  })

  it('create-pr opens the PR and moves the task to review', async () => {
    const { store, client } = await bootWorkspace({ tasks: [task('t1', { branch: 'feat' })] })
    await act(() => store.dispatch({ type: 'create-pr', taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: A, draft: false }))
    expect(sent(client).map((o) => o.op)).toEqual(['pr.create', 'task.update'])
    expect(sent(client)[1].payload).toEqual({ status: 'review' })
    expect(store.workspace.pullRequests[0]).toMatchObject({ number: 1, title: 'Login', state: 'open' })
  })

  it('decide-review sends the decision and its message; changes need a note', async () => {
    const { store, client } = await bootWorkspace({
      users: [user('user-1'), user('user-2')],
      tasks: [task('t1')],
      pullRequests: [pullRequest('pr-1', { taskId: 't1', authorId: 'user-2' })],
    })
    const before = client.mutated.length
    await act(() => store.dispatch({ type: 'decide-review', prId: 'pr-1', decision: 'rejected', commitSha: A, note: '  ' }))
    expect(client.mutated.length).toBe(before)
    await act(() => store.dispatch({ type: 'decide-review', prId: 'pr-1', decision: 'rejected', commitSha: A, note: 'fix it' }))
    expect(sent(client).map((o) => o.op)).toEqual(['review.decide', 'thread.create', 'message.create'])
    expect(sent(client)[0].payload).toEqual({ prId: 'pr-1', commitSha: A, decision: 'rejected', note: 'fix it' })
    expect((sent(client)[2].payload as { body: string }).body).toBe('Requested changes: fix it')
    await act(() => store.dispatch({ type: 'decide-review', prId: 'pr-1', decision: 'accepted', commitSha: A }))
    expect((sent(client).at(-1)!.payload as { body: string }).body).toBe('Approved')
  })

  it('mark-merged completes the task; detected merges use fixed op ids', async () => {
    const { store, client } = await bootWorkspace({ tasks: [task('t1', { status: 'review' })], pullRequests: [pullRequest('pr-1', { taskId: 't1' })] })
    await act(() => store.dispatch({ type: 'mark-merged', prId: 'pr-1', detected: true }))
    expect(sent(client).map((o) => [o.id, o.op])).toEqual([['pr-merged-pr-1', 'pr.update'], ['pr-merged-pr-1-task', 'task.update']])
    const before = client.mutated.length
    await act(() => store.dispatch({ type: 'mark-merged', prId: 'pr-1', detected: true }))
    expect(client.mutated.length).toBe(before) // already merged here
  })
})
```

Si `bootWorkspace` no aplica los ops de `mutate` de forma optimista en el `FakeClient`, el
segundo `send-task-message` del primer test y el último `mark-merged` necesitan que el test
empuje el eco del server (`client.handlers!.onOps(...)` o el helper que usen
`store/tasks.test.tsx`); seguir ese patrón.

Run: `npx vitest run src/store/review.test.tsx` → FAIL.

- [ ] **Step 2: Acciones en `workspace.tsx`**

Sumar los tipos de **Interfaces** a `Action` (importar `MessageAnchor` de
`../domain/types` y `taskThreadId` de `./selectors`). Junto a `resolveLabel`:

```ts
  /** A task's thread comes to life with its first message; the id is fixed so every device
   * creates the same one. */
  function taskThreadOps(taskId: Id): AnyOp[] {
    const threadId = taskThreadId(taskId)
    if (entities.threads[threadId]) return []
    return [makeOp(author(), 'thread.create', threadId, { kind: 'task', subjectId: taskId, visibility: 'team' })]
  }
```

`case`s en el `dispatch`:

```ts
      case 'send-task-message': {
        const body = action.body.trim()
        if (!body) return
        mutate([
          ...taskThreadOps(action.taskId),
          makeOp(author(), 'message.create', localId('msg'), { threadId: taskThreadId(action.taskId), body, ...(action.anchor ? { anchor: action.anchor } : {}) }),
        ])
        return
      }
      case 'create-pr': {
        const title = action.title.trim()
        if (!title) return
        const ops: AnyOp[] = [
          makeOp(author(), 'pr.create', localId('pr'), { taskId: action.taskId, title, branch: action.branch, base: action.base, headSha: action.headSha, ...(action.draft ? { draft: true } : {}) }),
        ]
        if (entities.tasks[action.taskId]?.status !== 'review') ops.push(makeOp(author(), 'task.update', action.taskId, { status: 'review' }))
        mutate(ops)
        return
      }
      case 'update-pr':
        mutate([makeOp(author(), 'pr.update', action.prId, action.patch)])
        return
      case 'mark-merged': {
        const pr = entities.pullRequests[action.prId]
        if (!pr || (pr.state !== 'open' && pr.state !== 'draft')) return
        // Detection runs on every device that fetches: fixed ids make the second batch a replay.
        const fixed = (op: AnyOp, id: string): AnyOp => (action.detected ? { ...op, id } : op)
        const ops: AnyOp[] = [fixed(makeOp(author(), 'pr.update', pr.id, { state: 'merged' }), `pr-merged-${pr.id}`)]
        const task = pr.taskId ? entities.tasks[pr.taskId] : undefined
        if (task && task.status !== 'completed') {
          ops.push(fixed(makeOp(author(), 'task.update', task.id, { status: 'completed' }), `pr-merged-${pr.id}-task`))
        }
        mutate(ops)
        return
      }
      case 'decide-review': {
        const pr = entities.pullRequests[action.prId]
        if (!pr?.taskId) return
        const note = action.note?.trim() ?? ''
        if (action.decision === 'rejected' && !note) return
        mutate([
          makeOp(author(), 'review.decide', localId('rev'), { prId: pr.id, commitSha: action.commitSha, decision: action.decision, ...(note ? { note } : {}) }),
          ...taskThreadOps(pr.taskId),
          makeOp(author(), 'message.create', localId('msg'), {
            threadId: taskThreadId(pr.taskId),
            body: action.decision === 'accepted' ? 'Approved' : `Requested changes: ${note}`,
          }),
        ])
        return
      }
```

Run: `npx vitest run src/store/review.test.tsx` → PASS.

- [ ] **Step 3: `TaskThread` y su test**

`frontend/src/shared/components/TaskThread.tsx`:

```tsx
import { useState } from 'react'
import { displayName } from '../../lib/names'
import { useWorkspace } from '../../store/workspace'
import type { Task } from '../../types'
import { Button } from './Button'

const time = (iso: string) => new Date(iso).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** The task's own conversation: comments, review decisions and line comments. */
export function TaskThread({ task }: { task: Task }) {
  const { index, dispatch, openPr, workspaceRole } = useWorkspace()
  const [body, setBody] = useState('')
  const send = () => {
    if (!body.trim()) return
    dispatch({ type: 'send-task-message', taskId: task.id, body })
    setBody('')
  }
  return (
    <section className="block task-thread" aria-label="Conversation">
      <h2>Conversation</h2>
      {task.conversation.length === 0 && <div className="empty">No messages yet.</div>}
      {task.conversation.map((m) => {
        const author = index.membersById.get(m.authorId)
        return (
          <div key={m.id} className="thread-msg">
            <div className="mute">
              <b>{author ? displayName(author) : m.authorId}</b> · {time(m.at)}
              {m.anchor && task.pr && (
                <button type="button" className="anchor-link" onClick={() => openPr(task.pr!.number)}>
                  {m.anchor.filePath}:{m.anchor.line}
                </button>
              )}
            </div>
            <p>{m.body}</p>
          </div>
        )
      })}
      {workspaceRole !== 'guest' && (
        <div className="thread-composer">
          <textarea
            aria-label="Message"
            placeholder="Message"
            rows={2}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                send()
              }
            }}
          />
          <Button size="sm" disabled={!body.trim()} onClick={send}>
            Send
          </Button>
        </div>
      )}
    </section>
  )
}
```

(si `useWorkspace()` no expone `workspaceRole`, usar `useDomain()`, que sí lo expone).

En `views/TaskDetail.test.tsx`, sumar: escribir "hola" en el `textbox` "Message" del bloque
Conversation y apretar `Send` → el último lote de `client.mutated` es
`thread.create` + `message.create`; y un caso con un mensaje anclado en el snapshot
(`threads` con `thread-task-task-12`, `messages` con `anchor`) y una PR de la tarea
(`pullRequests: [pullRequest('pr-1', { taskId: 'task-12' })]`) que muestra el botón
`src/a.ts:3` y al clic deja `store.focus` en `{ type: 'pr', number: 1 }`.

- [ ] **Step 4: `VerdictChips` y `PrCard`**

`frontend/src/shared/components/VerdictChips.tsx`:

```tsx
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
```

`frontend/src/shared/components/PrCard.tsx`:

```tsx
import { useDomain } from '../../store/workspace'
import type { Task } from '../../types'
import { Button } from './Button'
import { icons } from './ui'
import { VerdictChips } from './VerdictChips'

/** The task's pull request, or Open PR when the task has a branch and no open one. */
export function PrCard({ task, onOpenPr }: { task: Task; onOpenPr(): void }) {
  const { index, openPr, workspaceRole } = useDomain()
  const pr = task.pr ? index.prsById.get(task.pr.id) : undefined
  const open = pr && (pr.state === 'open' || pr.state === 'draft')
  return (
    <section className="block pr-card-block">
      <h2>Pull request</h2>
      {pr && (
        <button type="button" className="pr-card" onClick={() => openPr(pr.number)}>
          <b>
            PR #{pr.number} {pr.title}
          </b>
          <span className={`pr-state ${pr.state}`}>{pr.state}</span>
          <VerdictChips verdicts={pr.verdicts} />
        </button>
      )}
      {!open && task.branch && workspaceRole !== 'guest' && (
        <Button size="sm" icon={icons.review} onClick={onOpenPr}>
          Open PR
        </Button>
      )}
      {!pr && !task.branch && <div className="empty">Give the task a branch to open a PR.</div>}
    </section>
  )
}
```

En `TaskDetail.tsx`: quitar el botón `PR #N` de las `pills`; después del bloque "What’s
going on" agregar `<PrCard task={task} onOpenPr={() => setOpening(true)} />`, al final
(antes de Activity) `<TaskThread task={task} />`, y
`{opening && task.branch && <OpenPrDialog task={task} onClose={() => setOpening(false)} />}`
con `const [opening, setOpening] = useState(false)`.

- [ ] **Step 5: Test de `OpenPrDialog`**

`frontend/src/shared/components/OpenPrDialog.test.tsx`:

```tsx
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../client/types'
import { bootWorkspace, freshClient } from '../../test/boot'
import { task } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function open(prep?: (c: Awaited<ReturnType<typeof freshClient>>) => void) {
  const client = await freshClient()
  prep?.(client)
  const booted = await bootWorkspace(
    { tasks: [task('t1', { title: 'Login', branch: 'feat' })] },
    async () => {
      const { OpenPrDialog } = await import('./OpenPrDialog')
      const { useWorkspace } = await import('../../store/workspace')
      function Host() {
        const { workspace } = useWorkspace()
        return <OpenPrDialog task={workspace.tasks[0]} onClose={() => {}} />
      }
      return <Host />
    },
    { client },
  )
  return booted
}

describe('OpenPrDialog', () => {
  it('fetches, proposes the default base and opens the PR with the head from origin', async () => {
    const { client } = await open()
    await screen.findByText('feat → main')
    expect(client.git.fetch).toHaveBeenCalled()
    expect(client.git.compare).toHaveBeenLastCalledWith('main', 'feat')
    expect((screen.getByRole('textbox', { name: 'Title' }) as HTMLInputElement).value).toBe('Login')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Create as draft' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Open PR' }))
    const ops = client.mutated.at(-1)!
    expect(ops[0]).toMatchObject({ op: 'pr.create', payload: { taskId: 't1', title: 'Login', branch: 'feat', base: 'main', headSha: 'a'.repeat(40), draft: true } })
  })

  it('offers Push when the branch is not on origin', async () => {
    const { client } = await open((c) => {
      c.git.folder.mockResolvedValue({ path: '/repo', state: 'linked', branch: 'feat' })
      c.git.compare.mockRejectedValueOnce(new ApiError('branch_not_pushed', 'the branch is not on origin'))
    })
    await screen.findByText('Branch not on origin')
    expect((screen.getByRole('button', { name: 'Open PR' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Push' }))
    await vi.waitFor(() => expect(client.git.push).toHaveBeenCalled())
    await vi.waitFor(() => expect((screen.getByRole('button', { name: 'Open PR' }) as HTMLButtonElement).disabled).toBe(false))
  })

  it('explains a base that is not on origin', async () => {
    await open((c) => c.git.compare.mockRejectedValueOnce(new ApiError('unknown_ref', 'the base branch is not on origin')))
    await screen.findByText('Base branch not on origin')
  })
})
```

(`ApiError` y su constructor `(code, message)`: usar la forma que tenga en
`client/types.ts`; `errorCode(err)` ya lo lee).

Run → FAIL.

- [ ] **Step 6: `OpenPrDialog`**

`frontend/src/shared/components/OpenPrDialog.tsx`:

```tsx
import { useCallback, useEffect, useState } from 'react'
import { client } from '../../client'
import { errorCode } from '../../client/types'
import { useWorkspace } from '../../store/workspace'
import type { Task } from '../../types'
import { Button } from './Button'
import { Dialog } from './Dialog'

type Phase = { status: 'loading' } | { status: 'ready'; headSha: string } | { status: 'not-pushed' } | { status: 'error'; message: string }

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Could not read the branch')

/** Opens a pull request for the task's branch: title, base (origin's default first) and
 * draft. The head is read from origin after a fetch; an unpushed branch can be pushed here. */
export function OpenPrDialog({ task, onClose }: { task: Task; onClose(): void }) {
  const { dispatch, gitFolder } = useWorkspace()
  const branch = task.branch ?? ''
  const [title, setTitle] = useState(task.title)
  const [base, setBase] = useState('')
  const [bases, setBases] = useState<string[]>([])
  const [draft, setDraft] = useState(false)
  const [phase, setPhase] = useState<Phase>({ status: 'loading' })
  const onBranch = gitFolder.status === 'ready' && gitFolder.folder.branch === branch

  const check = useCallback(
    async (b: string) => {
      setPhase({ status: 'loading' })
      try {
        const cmp = await client.git.compare(b, branch)
        setPhase({ status: 'ready', headSha: cmp.headSha })
      } catch (err) {
        const code = errorCode(err)
        if (code === 'branch_not_pushed') setPhase({ status: 'not-pushed' })
        else setPhase({ status: 'error', message: code === 'unknown_ref' ? 'Base branch not on origin' : messageOf(err) })
      }
    },
    [branch],
  )

  useEffect(() => {
    let live = true
    void (async () => {
      await client.git.fetch().catch(() => {})
      const [def, all] = await Promise.all([client.git.defaultBase().catch(() => ''), client.git.allBranches().catch(() => [])])
      if (!live) return
      const names = [...new Set(all.map((b) => b.name.replace(/^origin\//, '')))].filter((n) => n !== branch)
      const first = def || names[0] || 'main'
      setBases(names)
      setBase(first)
      await check(first)
    })()
    return () => {
      live = false
    }
  }, [branch, check])

  const push = async () => {
    setPhase({ status: 'loading' })
    try {
      await client.git.push()
      await client.git.fetch().catch(() => {})
      await check(base)
    } catch (err) {
      setPhase({ status: 'error', message: messageOf(err) })
    }
  }

  const create = () => {
    if (phase.status !== 'ready' || !title.trim()) return
    dispatch({ type: 'create-pr', taskId: task.id, title, branch, base, headSha: phase.headSha, draft })
    onClose()
  }

  return (
    <Dialog label="Open PR" onClose={onClose}>
      <div className="modal-body open-pr">
        <h2>Open PR</h2>
        <p className="mute">{`${branch} → ${base || '…'}`}</p>
        <label>
          Title
          <input aria-label="Title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          Base
          <input
            aria-label="Base"
            list="open-pr-bases"
            value={base}
            onChange={(e) => setBase(e.target.value.trim())}
            onBlur={() => base && void check(base)}
          />
          <datalist id="open-pr-bases">
            {bases.map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
        </label>
        <label className="check-row">
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
          Create as draft
        </label>
        {phase.status === 'not-pushed' && (
          <p className="warn">
            Branch not on origin
            {onBranch && (
              <Button size="sm" onClick={() => void push()}>
                Push
              </Button>
            )}
          </p>
        )}
        {phase.status === 'error' && <p className="warn">{phase.message}</p>}
        <div className="composer-row">
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={phase.status !== 'ready' || !title.trim()} onClick={create}>
            Open PR
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
```

Run → PASS.

- [ ] **Step 7: Open PR en el panel Git**

En `GitPanel.tsx`:

```tsx
  const { index } = useDomain() // junto a lo que ya toma
  const [opening, setOpening] = useState<Task | null>(null)
  const branchTask = workspace.tasks.find((t) => t.branch === branch)
  const branchPr = branchTask?.pr
  const openPrReason = !branchTask
    ? 'Not a task branch'
    : branch === workspace.branch
      ? 'This is the base branch'
      : branchPr && (branchPr.state === 'open' || branchPr.state === 'draft')
        ? 'Already has a PR'
        : ''
  const menu = gitMenu({ picked: selection.picked.length, message, sync: git.sync, busy: git.busy, openPr: { reason: openPrReason } })
```

En `run`: `else if (id === 'open-pr' && branchTask) setOpening(branchTask)`. En `git-top`,
antes de `BranchPicker`:

```tsx
        {branchTask && openPrReason === '' && (
          <Button variant="primary" size="sm" icon={icons.review} onClick={() => setOpening(branchTask)}>
            Open PR
          </Button>
        )}
```

y al final del panel `{opening && <OpenPrDialog task={opening} onClose={() => setOpening(null)} />}`.
En `GitPanel.test.tsx`, sumar: con `client.git.folder` en la rama `feat` y una tarea con
`branch: 'feat'`, el botón "Open PR" de la cabecera abre el diálogo; sin tarea en la rama el
ítem del menú dice "Not a task branch".

- [ ] **Step 8: CSS**

```css
.task-thread .thread-msg { padding: 6px 0; border-bottom: 1px solid var(--line); }
.task-thread .thread-msg p { margin: 2px 0 0; white-space: pre-wrap; color: var(--text); }
.anchor-link { margin-left: 8px; color: var(--accent); font-family: var(--mono); font-size: 12px; }
.anchor-link:hover { text-decoration: underline; }
.thread-composer { display: flex; gap: 6px; align-items: flex-end; margin-top: 8px; }
.thread-composer textarea { flex: 1; resize: vertical; padding: 6px 8px; }
.pr-card { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; width: 100%; padding: 8px; border: 1px solid var(--line); border-radius: 6px; text-align: left; }
.pr-card:hover { border-color: var(--line-2); }
.pr-state { font-size: 12px; color: var(--text-2); }
.pr-state.open { color: var(--live); }
.pr-state.merged { color: var(--label-purple); }
.verdicts { display: inline-flex; flex-wrap: wrap; gap: 6px; }
.verdict { font-size: 12px; padding: 2px 6px; border-radius: 6px; background: var(--bg-2); }
.verdict.accepted { color: var(--live); }
.verdict.rejected { color: var(--danger); }
.verdict.stale { color: var(--text-3); }
.open-pr label { display: flex; flex-direction: column; gap: 4px; margin-top: 10px; }
.open-pr label.check-row { flex-direction: row; align-items: center; gap: 6px; }
.open-pr .warn { display: flex; align-items: center; gap: 8px; color: var(--danger); }
```

- [ ] **Step 9: Correr todo**

Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

- [ ] **Step 10: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): conversación de la tarea, Open PR y tarjeta de PR (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---
### Tarea 8: Vista Reviews

**Files:**
- Modify: `frontend/src/types.ts` (`View` suma `'reviews'`), `frontend/src/App.tsx`,
  `frontend/src/shared/components/Rail.tsx`, `Sidebar.tsx`,
  `frontend/src/store/workspace.tsx` (`prId`, `prTarget`, `openPr`, `create-pr` navega),
  `frontend/src/shared/components/TaskThread.tsx` (el chip abre la línea),
  `frontend/src/views/views.test.ts`, `frontend/src/index.css`
- Create: `frontend/src/views/Reviews.tsx`, `frontend/src/views/Reviews.test.tsx`
- Create: `frontend/src/shared/components/ReviewList.tsx`, `ReviewPage.tsx`,
  `PrReview.tsx`, `PrHeader.tsx`, `PrFileDiff.tsx`, `PrComment.tsx`, `CommentBox.tsx`,
  `RequestChangesDialog.tsx`

**Interfaces:**
- Consumes: Tareas 5-7 (`client.git.compare`, `client.git.diff`, acciones `decide-review`,
  `update-pr`, `mark-merged`, `send-task-message`, `VerdictChips`, `needsReview`,
  `index.prsById`).
- Produces:
  ```ts
  // store: UiState / Store / Ui suman
  prId: string | null
  prTarget: MessageAnchor | null
  openPr: (number: number, target?: MessageAnchor) => void   // va a 'reviews'
  // lib
  export function lineId(path: string, side: 'old' | 'new', line: number): string
  ```
  `PrReview` expone un punto de enganche para la Tarea 9: después de su `fetch` llama
  `afterFetch()` (en esta tarea, una función vacía).

- [ ] **Step 1: Test de la vista**

`frontend/src/views/Reviews.test.tsx`:

```tsx
import { act, fireEvent, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../client/types'
import { bootWorkspace, freshClient } from '../test/boot'
import { pullRequest, task, user } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

const A = 'a'.repeat(40)
const OLD = 'c'.repeat(40)

async function openReviews(opts: { authorId?: string; messages?: unknown[]; prep?: (c: Awaited<ReturnType<typeof freshClient>>) => void } = {}) {
  const client = await freshClient()
  client.git.diff.mockResolvedValue([
    { type: 'ctx', text: 'const a = 1', oldLine: 4, newLine: 4 },
    { type: 'del', text: 'old()', oldLine: 5, newLine: null },
    { type: 'add', text: 'next()', oldLine: null, newLine: 5 },
  ])
  opts.prep?.(client)
  const booted = await bootWorkspace(
    {
      users: [user('user-1', 'Ana'), user('user-2', 'Bruno')],
      tasks: [task('t1', { seq: 7, title: 'Login', branch: 'feat' })],
      pullRequests: [pullRequest('pr-1', { number: 3, title: 'Login form', taskId: 't1', authorId: opts.authorId ?? 'user-2', branch: 'feat', headSha: A })],
      threads: opts.messages ? [{ id: 'thread-task-t1', workspaceId: 'ws-1', kind: 'task', subjectId: 't1', title: null, visibility: 'team', createdBy: 'user-2', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }] : [],
      messages: (opts.messages ?? []) as never[],
    },
    async () => {
      const { App } = await import('../App')
      return <App />
    },
    { client },
  )
  await act(() => booted.store.openPr(3))
  return booted
}

const msg = (id: string, anchor: object) => ({ id, threadId: 'thread-task-t1', authorId: 'user-2', authorKind: 'user', body: `note ${id}`, createdAt: '2026-01-02T00:00:00Z', editedAt: null, anchor })

describe('Reviews', () => {
  it('lists the PR under Needs your review and shows its files', async () => {
    const { client } = await openReviews()
    const needs = screen.getByRole('region', { name: 'Needs your review · 1' })
    expect(within(needs).getByRole('button', { name: '#3 Login form' })).toBeTruthy()
    expect(await screen.findByText('feat → main')).toBeTruthy()
    expect(client.git.fetch).toHaveBeenCalled()
    expect(client.git.compare).toHaveBeenCalledWith('main', 'feat')
    expect(await screen.findByText('next()')).toBeTruthy()
    expect(client.git.diff).toHaveBeenCalledWith('src/login.ts', 'b'.repeat(40), A)
  })

  it('Approve and Request changes (note required)', async () => {
    const { client } = await openReviews()
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
    expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'review.decide', payload: { prId: 'pr-1', decision: 'accepted', commitSha: A } })
    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }))
    const dialog = screen.getByRole('dialog', { name: 'Request changes' })
    const send = within(dialog).getByRole('button', { name: 'Request changes' }) as HTMLButtonElement
    expect(send.disabled).toBe(true)
    fireEvent.change(within(dialog).getByRole('textbox', { name: 'Note' }), { target: { value: 'rename it' } })
    fireEvent.click(send)
    expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'review.decide', payload: { decision: 'rejected', note: 'rename it' } })
  })

  it('the author gets no Approve, and can convert to draft', async () => {
    const { client } = await openReviews({ authorId: 'user-1' })
    await screen.findByText('feat → main')
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Convert to draft' }))
    expect(client.mutated.at(-1)![0]).toMatchObject({ op: 'pr.update', payload: { state: 'draft' } })
  })

  it('comments on a deleted line anchor to the old side and render under it', async () => {
    const { client } = await openReviews({ messages: [msg('m-old', { filePath: 'src/login.ts', line: 5, side: 'old', commitSha: A })] })
    const del = (await screen.findByText('old()')).closest('.pr-line')!
    expect(del.nextElementSibling?.textContent).toContain('note m-old')
    const add = screen.getByText('next()').closest('.pr-line')!
    expect(add.nextElementSibling?.textContent ?? '').not.toContain('note m-old')
    fireEvent.click(screen.getByRole('button', { name: 'Comment on new line 5' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Comment' }), { target: { value: 'why?' } })
    fireEvent.click(screen.getByRole('button', { name: 'Comment' }))
    const op = client.mutated.at(-1)!.find((o) => o.op === 'message.create')!
    expect(op.payload).toMatchObject({ threadId: 'thread-task-t1', body: 'why?', anchor: { filePath: 'src/login.ts', line: 5, side: 'new', commitSha: A } })
  })

  it('comments on another head are Outdated', async () => {
    await openReviews({ messages: [msg('m-x', { filePath: 'src/login.ts', line: 2, side: 'new', commitSha: OLD })] })
    const outdated = await screen.findByRole('region', { name: 'Outdated' })
    expect(within(outdated).getByText('note m-x')).toBeTruthy()
    expect(within(outdated).getByText('src/login.ts:2')).toBeTruthy()
  })

  it('explains a branch that is not on origin and new commits on origin', async () => {
    await openReviews({ prep: (c) => c.git.compare.mockRejectedValueOnce(new ApiError('branch_not_pushed', 'x')) })
    expect(await screen.findByText('Branch not on origin')).toBeTruthy()
  })

  it('says when origin has commits the PR does not know yet', async () => {
    await openReviews({ prep: (c) => c.git.compare.mockResolvedValue({ mergeBase: 'b'.repeat(40), headSha: 'd'.repeat(40), files: [] }) })
    expect(await screen.findByText('New commits on origin')).toBeTruthy()
  })
})
```

Si `App` no monta la vista en los tests (por ejemplo porque arranca en Home), renderizar
`<><ReviewList /><Reviews /></>` dentro de `bootWorkspace`, como el test de `Database`.

`views/views.test.ts`: la lista esperada suma `'Reviews.tsx'` (orden alfabético, entre
`Overview.tsx` y `Settings.tsx`).

Run: `npx vitest run src/views/Reviews.test.tsx` → FAIL.

- [ ] **Step 2: Navegación**

- `types.ts`: `View` = `'terminal' | 'overview' | 'tasks' | 'reviews' | 'team' | 'database' | 'settings'`.
- `Rail.tsx`: en `VIEWS`, entre `tasks` y `team`:
  `{ id: 'reviews', label: 'Reviews', icon: 'review' }`.
- `Sidebar.tsx`: `{view === 'reviews' && <ReviewList />}`.
- `App.tsx`: `import { Reviews } from './views/Reviews'`, `const MemoReviews = memo(Reviews)` y
  `{view === 'reviews' && <MemoReviews />}`.
- `views/Reviews.tsx`:

```tsx
import { ReviewPage } from '../shared/components/ReviewPage'

/** Reviews: a pull request's diff, its line comments and the reviewers' decisions. */
export function Reviews() {
  return <ReviewPage />
}
```

- `workspace.tsx`: `UiState` suma `prId: string | null` y `prTarget: MessageAnchor | null`
  (iniciales `null`), y los dos van a `Store` y a la lista de `Ui`. `openPr` pasa a:

```ts
  const openPr = useStableCallback((number: number, target?: MessageAnchor) => {
    const pr = Object.values(entities.pullRequests).find((p) => p.number === number)
    if (!pr) return
    setUi((prev) => ({ ...prev, view: 'reviews', prId: pr.id, prTarget: target ?? null, filePath: null, focus: { type: 'pr', number }, paletteOpen: false, prompt: null }))
  })
```

  y en `create-pr`, después de `mutate(ops)`:

```ts
        const id = ops[0].entityId
        const number = Object.values(entities.pullRequests).reduce((max, p) => Math.max(max, p.number), 0) + 1
        setUi((prev) => ({ ...prev, view: 'reviews', prId: id, prTarget: null, filePath: null, focus: { type: 'pr', number }, prompt: null }))
```

  La firma de `openPr` en `Store` pasa a `(n: number, target?: MessageAnchor) => void`.
- `TaskThread.tsx`: el botón del ancla llama `openPr(task.pr!.number, m.anchor)`.

- [ ] **Step 3: Lista del sidebar**

`frontend/src/shared/components/ReviewList.tsx`:

```tsx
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
```

- [ ] **Step 4: Página, cabecera y diálogos**

`frontend/src/shared/components/ReviewPage.tsx`:

```tsx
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
```

`frontend/src/shared/components/RequestChangesDialog.tsx`:

```tsx
import { useState } from 'react'
import { Button } from './Button'
import { Dialog } from './Dialog'

/** Asking for changes always says what to change: the agent reads this note. */
export function RequestChangesDialog({ onCancel, onSend }: { onCancel(): void; onSend(note: string): void }) {
  const [note, setNote] = useState('')
  return (
    <Dialog label="Request changes" onClose={onCancel}>
      <div className="modal-body">
        <h2>Request changes</h2>
        <textarea aria-label="Note" autoFocus rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="composer-row">
          <Button onClick={onCancel}>Cancel</Button>
          <Button variant="primary" disabled={!note.trim()} onClick={() => onSend(note.trim())}>
            Request changes
          </Button>
        </div>
      </div>
    </Dialog>
  )
}
```

`frontend/src/shared/components/PrHeader.tsx`:

```tsx
import { useState } from 'react'
import { displayName } from '../../lib/names'
import { useDomain } from '../../store/workspace'
import type { PullRequest, Task } from '../../types'
import { Button } from './Button'
import { RequestChangesDialog } from './RequestChangesDialog'
import { ConfirmDialog } from './settings/ConfirmDialog'
import { VerdictChips } from './VerdictChips'

/** Title, branches, state, task, reviewers and the actions the viewer may take. */
export function PrHeader({ pr, task, commitSha }: { pr: PullRequest; task?: Task; commitSha: string }) {
  const { currentUserId, workspaceRole, dispatch, openTask, index } = useDomain()
  const [asking, setAsking] = useState<null | 'changes' | 'merged' | 'close'>(null)
  const canWrite = workspaceRole !== 'guest'
  const isAuthor = pr.authorId === currentUserId
  const canManage = Boolean(task) && canWrite && (isAuthor || workspaceRole === 'owner' || workspaceRole === 'admin')
  const live = pr.state === 'open' || pr.state === 'draft'
  const author = index.membersById.get(pr.authorId)

  return (
    <header className="pr-head">
      <div className="pr-title">
        <span className="mute">#{pr.number}</span>
        {canManage && live ? (
          <input
            key={pr.title}
            aria-label="Pull request title"
            defaultValue={pr.title}
            maxLength={200}
            onBlur={(e) => {
              const title = e.target.value.trim()
              if (title && title !== pr.title) dispatch({ type: 'update-pr', prId: pr.id, patch: { title } })
            }}
          />
        ) : (
          <h1>{pr.title}</h1>
        )}
      </div>
      <div className="pr-meta mute">
        <span>{`${pr.branch} → ${pr.base}`}</span>
        <span className={`pr-state ${pr.state}`}>{pr.state}</span>
        <span>{author ? displayName(author) : pr.authorId}</span>
        {task ? (
          <button type="button" className="linkish" onClick={() => openTask(task.id)}>
            #{task.seq} {task.title}
          </button>
        ) : (
          <span>The task was deleted.</span>
        )}
      </div>
      <VerdictChips verdicts={pr.verdicts} />
      {task && live && canWrite && (
        <div className="pr-actions">
          {!isAuthor && pr.state === 'open' && (
            <>
              <Button variant="primary" size="sm" onClick={() => dispatch({ type: 'decide-review', prId: pr.id, decision: 'accepted', commitSha })}>
                Approve
              </Button>
              <Button size="sm" onClick={() => setAsking('changes')}>
                Request changes
              </Button>
            </>
          )}
          {canManage && (
            <Button size="sm" onClick={() => dispatch({ type: 'update-pr', prId: pr.id, patch: { state: pr.state === 'draft' ? 'open' : 'draft' } })}>
              {pr.state === 'draft' ? 'Ready for review' : 'Convert to draft'}
            </Button>
          )}
          <Button size="sm" onClick={() => setAsking('merged')}>
            Mark merged
          </Button>
          {canManage && (
            <Button size="sm" variant="danger" onClick={() => setAsking('close')}>
              Close
            </Button>
          )}
        </div>
      )}
      {asking === 'changes' && (
        <RequestChangesDialog
          onCancel={() => setAsking(null)}
          onSend={(note) => {
            dispatch({ type: 'decide-review', prId: pr.id, decision: 'rejected', commitSha, note })
            setAsking(null)
          }}
        />
      )}
      {asking === 'merged' && (
        <ConfirmDialog
          label="Mark merged"
          text={`Mark PR #${pr.number} as merged? Its task moves to Completed.`}
          confirm="Mark merged"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            dispatch({ type: 'mark-merged', prId: pr.id })
            setAsking(null)
          }}
        />
      )}
      {asking === 'close' && (
        <ConfirmDialog
          label="Close"
          text={`Close PR #${pr.number} without merging?`}
          confirm="Close"
          onCancel={() => setAsking(null)}
          onConfirm={() => {
            dispatch({ type: 'update-pr', prId: pr.id, patch: { state: 'closed' } })
            setAsking(null)
          }}
        />
      )}
    </header>
  )
}
```

(si `useDomain()` no expone `openTask`/`workspaceRole`, tomarlos de `useWorkspace()`).

- [ ] **Step 5: Diff y comentarios**

`frontend/src/shared/components/PrComment.tsx`:

```tsx
import { displayName } from '../../lib/names'
import { useDomain } from '../../store/workspace'
import type { Message } from '../../types'

/** One line comment; with `located`, it also says where it was made. */
export function PrComment({ message, located }: { message: Message; located?: boolean }) {
  const { index } = useDomain()
  const author = index.membersById.get(message.authorId)
  return (
    <div className="pr-comment">
      <div className="mute">
        <b>{author ? displayName(author) : message.authorId}</b>
        {located && message.anchor && <span className="pr-where">{`${message.anchor.filePath}:${message.anchor.line}`}</span>}
      </div>
      <p>{message.body}</p>
    </div>
  )
}
```

`frontend/src/shared/components/CommentBox.tsx`:

```tsx
import { useState } from 'react'
import { Button } from './Button'

/** The box under a diff line; ⌘↩ sends. */
export function CommentBox({ onCancel, onSend }: { onCancel(): void; onSend(body: string): void }) {
  const [body, setBody] = useState('')
  const send = () => body.trim() && onSend(body.trim())
  return (
    <div className="pr-comment-box">
      <textarea
        aria-label="Comment"
        autoFocus
        rows={3}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault()
            send()
          }
          if (e.key === 'Escape') onCancel()
        }}
      />
      <div className="composer-row">
        <Button size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!body.trim()} onClick={send}>
          Comment
        </Button>
      </div>
    </div>
  )
}
```

`frontend/src/shared/components/PrFileDiff.tsx`:

```tsx
import { Fragment, useEffect, useState } from 'react'
import { client } from '../../client'
import type { GitDiffLine, PrCompare, PrFile } from '../../client/types'
import { highlightLine } from '../../lib/highlight'
import { useDomain } from '../../store/workspace'
import type { Message, MessageAnchor } from '../../types'
import { Button } from './Button'
import { CommentBox } from './CommentBox'
import { PrComment } from './PrComment'

const MAX_LINES = 2000

export function lineId(path: string, side: 'old' | 'new', line: number): string {
  return `pr-line-${side}-${line}-${path}`
}

/** Where a diff line takes a comment: deleted lines count on the old side, the rest on the new. */
function sideOf(l: GitDiffLine): { side: 'old' | 'new'; line: number } {
  return l.type === 'del' ? { side: 'old', line: l.oldLine ?? 0 } : { side: 'new', line: l.newLine ?? 0 }
}

/** One file of a pull request: its diff against the merge base, line comments on the
 * current head under their line, and comments made on other heads as Outdated. */
export function PrFileDiff({
  file,
  cmp,
  comments,
  taskId,
  target,
}: {
  file: PrFile
  cmp: PrCompare
  comments: Message[]
  /** Without a task (deleted), the diff is read-only. */
  taskId?: string
  target: MessageAnchor | null
}) {
  const { dispatch, workspaceRole } = useDomain()
  const binary = file.additions === null
  const big = (file.additions ?? 0) + (file.deletions ?? 0) > MAX_LINES
  const [open, setOpen] = useState(!big)
  const [lines, setLines] = useState<GitDiffLine[] | null>(null)
  const [error, setError] = useState('')
  const [drafting, setDrafting] = useState<{ side: 'old' | 'new'; line: number } | null>(null)
  const canComment = Boolean(taskId) && workspaceRole !== 'guest'
  const current = comments.filter((m) => m.anchor!.commitSha === cmp.headSha)
  const outdated = comments.filter((m) => m.anchor!.commitSha !== cmp.headSha)

  useEffect(() => {
    if (!open || binary) return
    let live = true
    client.git.diff(file.path, cmp.mergeBase, cmp.headSha).then(
      (l) => live && setLines(l),
      (err) => live && setError(err instanceof Error ? err.message : 'Could not read the diff'),
    )
    return () => {
      live = false
    }
  }, [open, binary, file.path, cmp.mergeBase, cmp.headSha])

  useEffect(() => {
    if (!lines || !target || target.filePath !== file.path) return
    document.getElementById(lineId(file.path, target.side, target.line))?.scrollIntoView?.({ block: 'center' })
  }, [lines, target, file.path])

  return (
    <section className="pr-file" aria-label={file.path}>
      <header className="pr-file-head">
        <button type="button" className="changes-head" aria-expanded={open} onClick={() => setOpen(!open)}>
          {file.path}
        </button>
        {!binary && <span className="mute">{`+${file.additions} −${file.deletions}`}</span>}
      </header>
      {outdated.length > 0 && (
        <section className="pr-outdated" aria-label="Outdated">
          <h3>Outdated</h3>
          {outdated.map((m) => (
            <PrComment key={m.id} message={m} located />
          ))}
        </section>
      )}
      {binary && <p className="mute">Binary file</p>}
      {!binary && !open && big && (
        <Button size="sm" onClick={() => setOpen(true)}>
          Show diff
        </Button>
      )}
      {error && <p className="warn">{error}</p>}
      {open && lines && (
        <div className="code pr-diff">
          {lines.map((l, i) => {
            const at = sideOf(l)
            const here = current.filter((m) => m.anchor!.side === at.side && m.anchor!.line === at.line)
            return (
              <Fragment key={i}>
                <div className={`diff-line pr-line ${l.type}`} id={lineId(file.path, at.side, at.line)}>
                  <button type="button" className="pr-ln" aria-label={`Comment on ${at.side} line ${at.line}`} disabled={!canComment} onClick={() => setDrafting(at)}>
                    {at.line}
                  </button>
                  <span className="mark">{l.type === 'add' ? '+' : l.type === 'del' ? '−' : ' '}</span>
                  <span>{highlightLine(l.text)}</span>
                </div>
                {here.map((m) => (
                  <PrComment key={m.id} message={m} />
                ))}
                {drafting && drafting.side === at.side && drafting.line === at.line && taskId && (
                  <CommentBox
                    onCancel={() => setDrafting(null)}
                    onSend={(body) => {
                      dispatch({ type: 'send-task-message', taskId, body, anchor: { filePath: file.path, line: at.line, side: at.side, commitSha: cmp.headSha } })
                      setDrafting(null)
                    }}
                  />
                )}
              </Fragment>
            )
          })}
        </div>
      )}
    </section>
  )
}
```

`lineId` vive en el mismo archivo; si el lint de `react-refresh` pide que un archivo de
componente exporte solo componentes, moverlo a `frontend/src/lib/prLines.ts`.

- [ ] **Step 6: `PrReview`**

`frontend/src/shared/components/PrReview.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { client } from '../../client'
import { errorCode, type PrCompare } from '../../client/types'
import { useDomain, useUi } from '../../store/workspace'
import type { PullRequest } from '../../types'
import { Button } from './Button'
import { LinkRepo } from './LinkRepo'
import { PrComment } from './PrComment'
import { PrFileDiff } from './PrFileDiff'
import { PrHeader } from './PrHeader'

type Load = { status: 'loading' } | { status: 'ready'; cmp: PrCompare } | { status: 'error'; code: string; message: string }

const afterFetch = () => {} // Tarea 9: merge detection

/** One pull request: fetch, compare against the merge base, and every file's diff. */
export function PrReview({ pr }: { pr: PullRequest }) {
  const { gitFolder, index, currentUserId } = useDomain()
  const { prTarget } = useUi()
  const linked = gitFolder.status === 'ready' && gitFolder.folder.state === 'linked'
  const missing = gitFolder.status === 'ready' && gitFolder.folder.state === 'missing'
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!linked) return
    let live = true
    setLoad({ status: 'loading' })
    void (async () => {
      await client.git.fetch().catch(() => {})
      afterFetch()
      try {
        const cmp = await client.git.compare(pr.base, pr.branch)
        if (live) setLoad({ status: 'ready', cmp })
      } catch (err) {
        if (live) setLoad({ status: 'error', code: errorCode(err) ?? 'internal', message: err instanceof Error ? err.message : 'Could not read the pull request' })
      }
    })()
    return () => {
      live = false
    }
  }, [linked, pr.base, pr.branch, pr.headSha, attempt])

  const task = pr.taskId ? index.tasksById.get(pr.taskId) : undefined
  const comments = (task?.conversation ?? []).filter((m) => m.anchor)
  const commitSha = load.status === 'ready' ? load.cmp.headSha : pr.headSha
  const files = load.status === 'ready' ? load.cmp.files : []
  const elsewhere = comments.filter((m) => !files.some((f) => f.path === m.anchor!.filePath))

  return (
    <div className="page pr-review">
      <PrHeader pr={pr} task={task} commitSha={commitSha} />
      {!linked && <LinkRepo missing={missing} />}
      {linked && load.status === 'loading' && <p className="mute">Loading…</p>}
      {linked && load.status === 'error' && (
        <div className="pr-warn">
          <p className="warn">
            {load.code === 'branch_not_pushed' ? 'Branch not on origin' : load.code === 'unknown_ref' ? 'Base branch not on origin' : load.message}
          </p>
          {load.code === 'branch_not_pushed' && pr.authorId === currentUserId && gitFolder.status === 'ready' && gitFolder.folder.branch === pr.branch && (
            <Button size="sm" onClick={() => void client.git.push().then(() => setAttempt((n) => n + 1), () => setAttempt((n) => n + 1))}>
              Push
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
            Retry
          </Button>
        </div>
      )}
      {linked && load.status === 'ready' && (
        <>
          {load.cmp.headSha !== pr.headSha && <p className="warn">New commits on origin</p>}
          <nav className="pr-files" aria-label="Files">
            {files.map((f) => (
              <a key={f.path} href={`#pr-file-${f.path}`} onClick={(e) => {
                e.preventDefault()
                document.querySelector(`[aria-label="${CSS.escape(f.path)}"]`)?.scrollIntoView?.({ block: 'start' })
              }}>
                <span>{f.path}</span>
                <span className="mute">{f.additions === null ? 'binary' : `+${f.additions} −${f.deletions}`}</span>
              </a>
            ))}
          </nav>
          {files.map((f) => (
            <PrFileDiff key={f.path} file={f} cmp={load.cmp} comments={comments.filter((m) => m.anchor!.filePath === f.path)} taskId={task?.id} target={prTarget} />
          ))}
          {elsewhere.length > 0 && (
            <section className="pr-outdated" aria-label="Outdated">
              <h3>Outdated</h3>
              {elsewhere.map((m) => (
                <PrComment key={m.id} message={m} located />
              ))}
            </section>
          )}
        </>
      )}
    </div>
  )
}
```

`CSS.escape` puede no existir en jsdom: si un test falla por eso, usar
`document.getElementById` con un id `pr-file-<path>` puesto en la `section` de
`PrFileDiff`.

La Tarea 9 reemplaza `afterFetch` por la detección de merge.

- [ ] **Step 7: CSS**

```css
.pr-review { display: flex; flex-direction: column; gap: 12px; }
.pr-head { display: flex; flex-direction: column; gap: 8px; }
.pr-title { display: flex; align-items: baseline; gap: 8px; }
.pr-title h1, .pr-title input { margin: 0; font-size: 18px; flex: 1; }
.pr-title input { background: none; border-color: transparent; padding: 2px 4px; }
.pr-meta { display: flex; flex-wrap: wrap; gap: 12px; font-size: 12px; }
.pr-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.pr-warn { display: flex; align-items: center; gap: 8px; }
.pr-files { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 6px; }
.pr-files a { display: flex; justify-content: space-between; padding: 4px 8px; color: var(--text); text-decoration: none; font-size: 12px; }
.pr-files a:hover { background: var(--bg-2); }
.pr-file { border: 1px solid var(--line); border-radius: 6px; overflow: hidden; }
.pr-file-head { display: flex; align-items: center; justify-content: space-between; padding: 4px 8px; background: var(--bg-1); }
.pr-diff { margin: 0; }
.diff-line.pr-line { grid-template-columns: 44px 22px 1fr; }
.pr-ln { color: var(--text-3); text-align: right; padding-right: 8px; font: inherit; }
.pr-ln:hover:not(:disabled) { color: var(--accent); }
.pr-ln:disabled { cursor: default; }
.pr-comment { margin: 4px 10px 6px 76px; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; background: var(--bg-1); font-family: var(--font); }
.pr-comment p { margin: 2px 0 0; white-space: pre-wrap; }
.pr-where { margin-left: 8px; font-family: var(--mono); }
.pr-comment-box { margin: 4px 10px 6px 76px; display: flex; flex-direction: column; gap: 6px; }
.pr-comment-box textarea { padding: 6px 8px; resize: vertical; }
.pr-outdated { margin: 6px 0; padding: 0 0 4px; }
.pr-outdated h3 { margin: 6px 10px; font-size: 12px; color: var(--text-3); }
.pr-outdated .pr-comment { margin-left: 10px; }
```

- [ ] **Step 8: Correr todo**

Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

- [ ] **Step 9: Commit**

```bash
git add frontend/src
git commit -m "feat(frontend): vista Reviews con diff, comentarios por línea y decisiones (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 9: Detección de merge

**Files:**
- Create: `frontend/src/lib/mergeDetect.ts`, `frontend/src/lib/mergeDetect.test.ts`
- Create: `frontend/src/store/mergeDetection.ts`, `frontend/src/store/mergeDetection.test.tsx`
- Modify: `frontend/src/store/gitActions.ts`, `frontend/src/shared/components/PrReview.tsx`

**Interfaces:**
- Consumes: `client.git.isMerged` (Tarea 5), acción `mark-merged` con `detected` (Tarea 7).
- Produces:
  ```ts
  export type MergeCandidate = { id: string; headSha: string; base: string }
  export async function mergedPrs(prs: MergeCandidate[], isMerged: (headSha: string, base: string) => Promise<boolean>): Promise<string[]>
  export function useMergeDetection(): () => Promise<void>
  ```

- [ ] **Step 1: Test puro**

`frontend/src/lib/mergeDetect.test.ts`:

```ts
import { describe, expect, it, vi } from 'vitest'
import { mergedPrs } from './mergeDetect'

describe('mergedPrs', () => {
  it('keeps the ones whose head is in their base; a failing check is not merged', async () => {
    const isMerged = vi.fn(async (sha: string) => {
      if (sha === 'boom') throw new Error('git failed')
      return sha === 'in'
    })
    const got = await mergedPrs(
      [
        { id: 'a', headSha: 'in', base: 'main' },
        { id: 'b', headSha: 'out', base: 'main' },
        { id: 'c', headSha: 'boom', base: 'dev' },
      ],
      isMerged,
    )
    expect(got).toEqual(['a'])
    expect(isMerged).toHaveBeenCalledWith('boom', 'dev')
  })
})
```

`frontend/src/lib/mergeDetect.ts`:

```ts
export type MergeCandidate = { id: string; headSha: string; base: string }

/** Ids of the pull requests whose head is already in origin/<base>. A check that fails
 * counts as not merged: detection runs again on the next fetch. */
export async function mergedPrs(prs: MergeCandidate[], isMerged: (headSha: string, base: string) => Promise<boolean>): Promise<string[]> {
  const out: string[] = []
  for (const pr of prs) {
    if (await isMerged(pr.headSha, pr.base).catch(() => false)) out.push(pr.id)
  }
  return out
}
```

Run: `npx vitest run src/lib/mergeDetect.test.ts` → PASS.

- [ ] **Step 2: Hook y su test**

`frontend/src/store/mergeDetection.ts`:

```ts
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
```

`frontend/src/store/mergeDetection.test.tsx` (con `bootWorkspace` y `RightPanel` abierto
en la pestaña Git, como `RightPanel.test.tsx`):

```tsx
import { fireEvent, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../test/boot'
import { pullRequest, task } from '../test/builders'

vi.mock('../client', async () => (await import('../test/fakeClient')).clientMockFactory())

describe('merge detection', () => {
  it('after a fetch, a merged PR is marked with fixed op ids', async () => {
    const client = await freshClient()
    client.git.isMerged.mockImplementation(async (sha: string) => sha === 'a'.repeat(40))
    await bootWorkspace(
      { tasks: [task('t1', { status: 'review' })], pullRequests: [pullRequest('pr-1', { taskId: 't1' }), pullRequest('pr-2', { number: 2, headSha: 'b'.repeat(40) })] },
      async () => {
        const { GitPanel } = await import('../shared/components/GitPanel')
        return <GitPanel branch="main" />
      },
      { client },
    )
    const fetch = (await screen.findByRole('button', { name: 'Fetch' })) as HTMLButtonElement
    await vi.waitFor(() => expect(fetch.disabled).toBe(false))
    fireEvent.click(fetch)
    await vi.waitFor(() => expect(client.mutated.flat().map((o) => o.id)).toContain('pr-merged-pr-1'))
    const ids = client.mutated.flat().map((o) => o.id)
    expect(ids).toContain('pr-merged-pr-1-task')
    expect(ids.some((id) => id.startsWith('pr-merged-pr-2'))).toBe(false)
  })
})
```

Run → FAIL (nada llama a la detección todavía).

- [ ] **Step 3: Enganchar**

`store/gitActions.ts`: `const detect = useMergeDetection()`; en `reloadSync`, después de
`setSync(next)`, `void detect()` (y `detect` en sus dependencias); en `fetch`, después de
`await reloadSync()`, nada más (ya lo hace `reloadSync`).

`PrReview.tsx`: borrar `const afterFetch = () => {}` y, dentro del componente,
`const detect = useMergeDetection()`; en el efecto, `void detect()` en lugar de
`afterFetch()` (sin sumar `detect` a las dependencias del efecto: tomarlo por ref, como el
`fetchRef` de `BranchPicker`, para que un cambio de PRs no vuelva a pedir el diff).

Run: `npx vitest run src/store/mergeDetection.test.tsx src/store/gitActions.test.tsx src/views/Reviews.test.tsx` → PASS.

- [ ] **Step 4: Correr todo y commit**

Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

```bash
git add frontend/src
git commit -m "feat(frontend): detección de merge después de fetch y sync (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 10: Work on this con el bloque Review

**Files:**
- Modify: `frontend/src/lib/taskPrompt.ts`, `frontend/src/lib/taskPrompt.test.ts`
- Modify: `frontend/src/store/workOnTask.ts`

**Interfaces:**
- Consumes: `task.conversation[].anchor`, `index.prsById` y `ReviewVerdict` (Tarea 6).
- Produces:
  ```ts
  export type TaskPromptInput = {
    …
    messages: { author: string; at: string; body: string; location?: string }[]
    review?: {
      number: number; branch: string; base: string
      verdicts: { reviewer: string; decision: 'accepted' | 'rejected'; note?: string; stale: boolean }[]
      comments: { location: string; author: string; body: string }[]
    }
  }
  ```

- [ ] **Step 1: Tests**

En `frontend/src/lib/taskPrompt.test.ts`, sumar:

```ts
  it('adds the review before the conversation', () => {
    const out = taskPrompt({
      seq: 7, title: 'Login', description: '', branch: 'feat', checklist: [],
      messages: [
        { author: 'Ana', at: '2026-01-02T10:00:00Z', body: 'use a constant', location: 'src/a.ts:42' },
        { author: 'Bruno', at: '2026-01-02T11:00:00Z', body: 'ok' },
      ],
      review: {
        number: 3, branch: 'feat', base: 'main',
        verdicts: [
          { reviewer: 'Ana', decision: 'rejected', note: 'fix the check', stale: false },
          { reviewer: 'Carla', decision: 'accepted', stale: true },
        ],
        comments: [{ location: 'src/a.ts:42', author: 'Ana', body: 'use a constant' }],
      },
    })
    const review = out.indexOf('## Review (PR #3, feat → main)')
    expect(review).toBeGreaterThan(-1)
    expect(review).toBeLessThan(out.indexOf('## Recent conversation'))
    expect(out).toContain('- Ana: changes requested — fix the check')
    expect(out).toContain('- Carla: approved (previous version)')
    expect(out).toContain('- src/a.ts:42 — Ana: use a constant')
    expect(out).toMatch(/- Ana \([^)]+\): src\/a\.ts:42 — use a constant/)
    expect(out).toMatch(/- Bruno \([^)]+\): ok/)
  })

  it('has no review block without a review', () => {
    expect(taskPrompt({ seq: 1, title: 't', description: '', branch: null, checklist: [], messages: [] })).not.toContain('## Review')
  })
```

Run → FAIL.

- [ ] **Step 2: `taskPrompt`**

En `taskPrompt.ts`, sumar los campos de **Interfaces** a `TaskPromptInput` y, en
`taskPrompt`, antes del bloque de la conversación:

```ts
  if (input.review) {
    const r = input.review
    out.push(`## Review (PR #${r.number}, ${r.branch} → ${r.base})`)
    for (const v of r.verdicts) {
      const what = v.decision === 'accepted' ? 'approved' : `changes requested${v.note ? ` — ${v.note}` : ''}`
      out.push(`- ${v.reviewer}: ${what}${v.stale ? ' (previous version)' : ''}`)
    }
    out.push(...r.comments.map((c) => `- ${c.location} — ${c.author}: ${body(c.body)}`), '')
  }
```

y la línea de cada mensaje pasa a
`` `- ${m.author} (${localTime(m.at)}): ${m.location ? `${m.location} — ` : ''}${body(m.body)}` ``.

- [ ] **Step 3: `workOnTask`**

En `useWorkOnTask`, `open` arma también:

```ts
      const name = (id: string) => {
        const m = index.membersById.get(id)
        return m ? displayName(m) : id
      }
      const where = (a: { filePath: string; line: number }) => `${a.filePath}:${a.line}`
      const pr = task.pr ? index.prsById.get(task.pr.id) : undefined
      const review =
        pr && (pr.state === 'open' || pr.state === 'draft')
          ? {
              number: pr.number,
              branch: pr.branch,
              base: pr.base,
              verdicts: pr.verdicts.map((v) => ({ reviewer: name(v.actorId), decision: v.decision, ...(v.note ? { note: v.note } : {}), stale: v.stale })),
              comments: task.conversation
                .filter((m) => m.anchor && m.anchor.commitSha === pr.headSha)
                .map((m) => ({ location: where(m.anchor!), author: name(m.authorId), body: m.body })),
            }
          : undefined
```

y pasa `review` y, en `messages`, `...(m.anchor ? { location: where(m.anchor) } : {})`.
`name` reemplaza el `author` actual del `map` de mensajes.

En `views/TaskDetail.test.tsx`, el test "Work on this opens a tab…" suma un caso con una PR
abierta y un mensaje anclado: el `prompt` que recibe `client.terminal.open` contiene
`## Review (PR #1, feat → main)` y la línea `src/a.ts:3 — `.

- [ ] **Step 4: Correr y commit**

Run: `npx vitest run && npx tsc -b && npm run lint` → PASS.

```bash
git add frontend/src
git commit -m "feat(frontend): Work on this suma la revisión de la PR al prompt (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Tarea 11: Docs, verificación completa y relanzar

**Files:**
- Modify: `docs/ROADMAP.md`, `docs/PENDIENTES.md`

- [ ] **Step 1: `docs/ROADMAP.md`**

- Tabla "Estado actual": fila 12 → `✅ Hecha` con
  `fase-12-revision, ver docs/superpowers/specs/2026-10-12-fase-12-revision-design.md`.
- Sección "Fase 12 — Revisión de código": sumar un párrafo "✅ Hecha." que diga: PRs propias
  de teamup ligadas a tareas (una abierta por tarea), diff contra la base calculado en el
  clone tras un fetch, comentarios por línea en el hilo de la tarea (que ahora se crea con
  el primer mensaje y se ve en la tarea), Approve / Request changes con nota fijados al
  commit, vista Reviews con *Needs your review*, detección de merge (merge commit y
  fast-forward; squash y rebase con Mark merged), bloque Review en Work on this; y que la
  fase trajo el componente `Button` único y el panel Git estilo Orca.

- [ ] **Step 2: `docs/PENDIENTES.md`**

- Marcar `[x]` "Rediseño visual de las vistas de git en Project" con "hecho en la fase 12
  (panel Git estilo Orca, botón partido)".
- Sumar bajo "Para próximas fases":
  - `[ ] **Revisión de código, más adelante (fase 12):** diff lado a lado, resolver hilos de
    comentarios, sugerencias de código, revisores asignados o mínimo de aprobaciones,
    detectar merges por squash o rebase, crear o sincronizar la PR en GitHub/GitLab.`
- Sumar los menores que deje la revisión final de la rama, si los hay.

- [ ] **Step 3: Verificación completa**

```bash
cd server && go test ./... && cd ..
docker compose up -d --wait
# con TEAMUP_TEST_DB_URL apuntando a 127.0.0.1:5433 (ver AGENTS.md):
cd server && go test ./internal/store/... && cd ..
cd desktop && go test ./... && cd ..
cd frontend && npx vitest run && npx tsc -b && npm run lint && cd ..
```

Expected: todo PASS. Cualquier falla se arregla antes de seguir.

- [ ] **Step 4: Relanzar el desktop y prueba manual**

```bash
desktop/scripts/build-frontend.sh
# server con Postgres en otra terminal: cd server && set -a; source ../.env; set +a; go run ./cmd/server
cd desktop && go run ./cmd/teamup
```

Prueba manual con dos usuarios en el mismo proyecto (dos máquinas, o dos perfiles con
`UserConfigDir` distinto):
1. A: tarea con rama, Work on this, commit y Push desde el panel Git (botón partido).
2. A: Open PR desde la tarea; la tarea pasa a Review y la PR aparece en Reviews.
3. B: Reviews → *Needs your review* → abre la PR, comenta una línea, Request changes con
   nota.
4. A: la tarea muestra la conversación con el comentario y la decisión; Work on this lleva
   el bloque Review; push nuevo → la decisión de B se ve como "previous version" y la PR
   vuelve a *Needs your review* de B.
5. B: Approve. A: merge en la terminal (`git merge --no-ff` a main y push); al hacer Fetch
   (o abrir la PR), la PR pasa a merged y la tarea a Completed.
6. Revisar que todos los botones de la app tienen la misma forma, con el texto entero y
   centrado.

- [ ] **Step 5: Commit**

```bash
git add docs/ROADMAP.md docs/PENDIENTES.md
git commit -m "docs: fase 12 en ROADMAP y PENDIENTES (fase 12)

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

Después: revisión final de la rama con un subagente nuevo y, cuando el usuario lo pida,
`superpowers:finishing-a-development-branch` (merge a `main` y push, sin PR).
