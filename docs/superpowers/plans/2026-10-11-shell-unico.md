# Shell único — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: superpowers:executing-plans (el usuario implementa en
> la sesión, sin subagentes; revisión final de rama con un subagente nuevo). Los pasos usan
> checkbox (`- [ ]`).

**Objetivo:** un shell sin barra superior, con un solo sidebar por vista, panel derecho
Files/Git, archivo en el centro, notificaciones en lugar de Activity, ⌘K con tres comandos y
todos los componentes en `frontend/src/shared/components/`.

**Arquitectura:** solo frontend. `App` compone Rail + Sidebar + centro + RightPanel. El estado
de navegación sigue en `store/workspace.tsx` (UI state); se agregan `settingsSection` y la regla
"navegar cierra el archivo". Las vistas en `views/` solo componen piezas de `shared/components`.

**Stack:** React 19 + TypeScript, Vitest + Testing Library (jsdom), oxlint. Comandos desde
`frontend/`: `npm test -- --run`, `npx tsc -b`, `npm run lint`.

**Spec:** `docs/superpowers/specs/2026-10-11-shell-unico-design.md`

## Restricciones globales

- `shared/api.md` y `shared/entities.md` no cambian; ninguna op nueva. Create task usa
  `task.create` (`title`, `description?`, `status?`, `assigneeIds?`) y `checklist.add`
  (`taskId`, `text`, `position?`).
- Textos de UI en inglés; comentarios de código en inglés; docs en español.
- UI mínima: sin botones de volver extra ni avisos de salida.
- Preferencias de dispositivo en `localStorage` siempre con try/catch y valor por defecto.
- Sin usuarios de demo en código ni tests nuevos fuera de los builders existentes.
- `View` final: `'terminal' | 'overview' | 'tasks' | 'team' | 'settings'`.
- Notificaciones: máximo 3, 5 s, solo `isWorkEvent`, actor ≠ usuario actual, id no visto al
  cargar, `at` de menos de 2 minutos.
- Una tarea = un commit local, mensaje en español con `feat(frontend): … (shell único)`.

## Foco de revisión

1. Abrir un archivo desde Files y después una terminal: Desk debe aparecer y el archivo cerrarse;
   la terminal no se pierde (test en Tarea 2).
2. Un resync/reconexión que trae muchos eventos viejos no debe disparar notificaciones (test en
   Tarea 5).
3. Proyecto sin carpeta vinculada: el panel derecho muestra LinkRepo en ambas pestañas y el
   resto de la app funciona (test en Tarea 2).
4. Escape/click afuera en Create task con texto escrito: el diálogo se cierra sin crear nada
   (test en Tarea 6).
5. Team sin nada elegido abre General, no la persona propia (test en Tarea 4).

---

### Tarea 1: Mover componentes a `shared/components`

Mecánica, sin cambios de comportamiento.

**Archivos:**
- Mover: todo `src/components/*` → `src/shared/components/*` (con tests).
- Mover desde vistas: `views/CodeLines.tsx`, `views/Conversation.tsx`, `views/LinkRepo.tsx`,
  `views/Channels.tsx` (y sus tests) → `shared/components/`.
- Extraer: `TaskRow` de `views/Tasks.tsx` → `shared/components/TaskRow.tsx`; `WorkOnThis` y
  `WorkingOnThis` de `views/TaskDetail.tsx` → `shared/components/WorkOnThis.tsx`; los bloques
  de `views/Settings.tsx` (`Personalization`, `Account`, `ProjectForm`, `ThisComputer`,
  `ConfirmDialog`, `Members`, `LeaveProject`, `DangerZone`, `Invitations`) →
  `shared/components/settings/<Nombre>.tsx`; la ficha de persona de `views/Team.tsx` →
  `shared/components/MemberSession.tsx`.
- Modificar: imports en todo `src/` (incluye `vi.mock('./components/…')` en tests).

**Interfaces:**
- Produce: rutas `src/shared/components/<X>` para todo componente; los nombres exportados no
  cambian. `MemberSession({ member }: { member: Member })` contiene lo que hoy está dentro de
  `{selected && (<div className="session">…)}` en Team (incluye la conversación directa).
  `shared/components/settings/*` exporta cada bloque con sus mismas props.

- [ ] **Paso 1: mover con git**

```bash
cd frontend/src
mkdir -p shared/components/settings
git mv components/* shared/components/
rmdir components
for f in CodeLines Conversation LinkRepo Channels; do
  git mv views/$f.tsx shared/components/$f.tsx
  [ -f views/$f.test.tsx ] && git mv views/$f.test.tsx shared/components/$f.test.tsx
done
```

- [ ] **Paso 2: corregir imports**

Dentro de `shared/components/`: `'../store/…'` → `'../../store/…'`, igual para `lib`,
`client`, `domain`, `types`, `test`; `'../components/X'` → `'./X'`; `'./Conversation'` y
pares quedan. En `views/`, `App.tsx`, `Root.tsx`, `layout.test.tsx`, `store/*`:
`'../components/X'` → `'../shared/components/X'`, `'./components/X'` →
`'./shared/components/X'`, `'./CodeLines'`/`'./Conversation'`/`'./LinkRepo'`/`'./Channels'` desde
`views/` → `'../shared/components/…'`. Hacerlo con sed y verificar con `npx tsc -b`:

```bash
cd frontend/src
grep -rl "from '\.\./\(store\|lib\|client\|domain\|types\|test\)" shared/components | xargs sed -i '' -E "s#from '\.\./(store|lib|client|domain|types|test)#from '../../\1#g"
grep -rl "vi.mock('\.\./\(client\|store\|lib\)" shared/components | xargs sed -i '' -E "s#vi.mock\('\.\./(client|store|lib)#vi.mock('../../\1#g"
grep -rl "import('\.\./\(test\|store\|client\|lib\)" shared/components | xargs sed -i '' -E "s#import\('\.\./(test|store|client|lib)#import('../../\1#g"
grep -rl "'\.\./components/" shared/components | xargs sed -i '' "s#'\.\./components/#'./#g"
grep -rl "'\.\./components/" views store lib | xargs sed -i '' "s#'\.\./components/#'../shared/components/#g"
grep -rl "'\./components/" App.tsx Root.tsx layout.test.tsx main.tsx | xargs sed -i '' "s#'\./components/#'./shared/components/#g"
grep -rl "'\./\(CodeLines\|Conversation\|LinkRepo\|Channels\)'" views | xargs sed -i '' -E "s#'\./(CodeLines|Conversation|LinkRepo|Channels)'#'../shared/components/\1'#g"
grep -rl "'\.\./views/LinkRepo'" shared/components | xargs sed -i '' "s#'\.\./views/LinkRepo'#'./LinkRepo'#g"
cd .. && npx tsc -b
```

Esperado: `tsc` sin errores (arreglar a mano lo que quede).

- [ ] **Paso 3: extraer los componentes internos de las vistas**

Cortar cada función interna a su archivo en `shared/components/` (o `shared/components/settings/`),
exportarla, y en la vista importarla. Los helpers no-componentes que usan (`message` en Settings)
van a `shared/components/settings/message.ts`:

```ts
/** The error text a settings block shows when a call fails. */
export const message = (err: unknown) => (err instanceof Error && err.message ? err.message : 'That did not go through')
```

En Team, todo el bloque `{selected && (<div className="session">…</div>)}` pasa a
`MemberSession` con su propio `useWorkspace()`, `direct`, `messages`, `sendDirect` y `task`;
Team queda con `{selected && <MemberSession member={selected} />}`. El re-export
`directComposerRenderCount` sigue en `views/Team.tsx` apuntando a
`'../shared/components/Conversation'`.

- [ ] **Paso 4: verificar**

Run: `cd frontend && npm test -- --run && npx tsc -b && npm run lint`
Esperado: los mismos 330 tests pasan; tsc y lint limpios.

- [ ] **Paso 5: commit**

```bash
git add -A frontend/src
git commit -m "refactor(frontend): todos los componentes viven en shared/components (shell único)"
```

---

### Tarea 2: Panel derecho Files/Git y archivo en el centro

Reemplaza Project. Al final de esta tarea `views/Project.tsx` y su test se borran.

**Archivos:**
- Crear: `src/lib/rightPanelPref.ts`, `src/shared/components/FileTree.tsx`,
  `src/shared/components/GitPanel.tsx`, `src/shared/components/RightPanel.tsx`,
  `src/views/FileView.tsx`, tests `src/shared/components/RightPanel.test.tsx`,
  `src/views/FileView.test.tsx`, `src/lib/files.test.ts` (agregar casos).
- Modificar: `src/lib/files.ts` (`withDeleted`, `changedDirs`), `src/store/workspace.tsx`
  (`openFile`, `closeFile`, navegación cierra el archivo), `src/App.tsx` (monta `RightPanel`
  y `FileView`), `src/index.css`.
- Borrar: `src/views/Project.tsx`, `src/views/Project.test.tsx` (sus casos se portan a
  `RightPanel.test.tsx`), `src/shared/components/ContextPanel.tsx`.

**Interfaces:**
- Produce: `closeFile(): void` en el Domain del store (`useDomain().closeFile`).
  `openFile(path)` ya no cambia `view`. `openView`, `openTask`, `openMember`, `openChannel`
  ponen `filePath: null`. `RightPanel()` sin props. `FileView()` sin props (lee `filePath`).
  `loadRightTab(): 'files' | 'git'`, `saveRightTab(tab)`.

- [ ] **Paso 1: tests de `lib/files`**

Agregar a `src/lib/files.test.ts` (crear si no existe, con `import { describe, expect, it } from 'vitest'`):

```ts
import { changedDirs, withDeleted } from './files'
import type { FileNode } from '../types'

const root: FileNode = { name: 'repo', path: '', kind: 'dir', children: [
  { name: 'src', path: 'src', kind: 'dir', children: [{ name: 'a.ts', path: 'src/a.ts', kind: 'file' }] },
] }

describe('withDeleted', () => {
  it('adds deleted paths back into the tree, creating folders as needed', () => {
    const tree = withDeleted(root, ['src/gone.ts', 'old/x.md'])
    const src = tree.children!.find((c) => c.path === 'src')!
    expect(src.children!.map((c) => c.path)).toEqual(['src/a.ts', 'src/gone.ts'])
    expect(tree.children!.find((c) => c.path === 'old')!.children![0].path).toBe('old/x.md')
  })
  it('returns the same tree when nothing is deleted', () => {
    expect(withDeleted(root, [])).toBe(root)
  })
})

describe('changedDirs', () => {
  it('lists every ancestor folder of a changed path', () => {
    expect([...changedDirs(['src/lib/a.ts', 'b.md'])].sort()).toEqual(['src', 'src/lib'])
  })
})
```

Run: `npx vitest --run src/lib/files.test.ts` → FAIL (`withDeleted` no existe).

- [ ] **Paso 2: implementar en `lib/files.ts`**

```ts
/** The tree with each deleted path put back as a file, so the explorer can show it struck
 * through. Folders that no longer exist are recreated. */
export function withDeleted(root: FileNode, deleted: string[]): FileNode {
  if (deleted.length === 0) return root
  const clone = (n: FileNode): FileNode => ({ ...n, children: n.children?.map(clone) })
  const tree = clone(root)
  for (const path of deleted) {
    const parts = path.split('/')
    let dir = tree
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts.slice(0, i + 1).join('/')
      let next = dir.children?.find((c) => c.path === p && c.kind === 'dir')
      if (!next) {
        next = { name: parts[i], path: p, kind: 'dir', children: [] }
        dir.children = [...(dir.children ?? []), next]
      }
      dir = next
    }
    if (!dir.children?.some((c) => c.path === path)) {
      dir.children = [...(dir.children ?? []), { name: parts.at(-1)!, path, kind: 'file' }]
    }
  }
  return tree
}

/** Every folder that holds a changed path, at any depth. */
export function changedDirs(paths: string[]): Set<string> {
  const dirs = new Set<string>()
  for (const path of paths) {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/'))
  }
  return dirs
}
```

Run: `npx vitest --run src/lib/files.test.ts` → PASS.

- [ ] **Paso 3: preferencia de pestaña**

`src/lib/rightPanelPref.ts`:

```ts
/** Which tab the right panel shows. Per-device convenience; falls back to Files. */
export type RightTab = 'files' | 'git'

const KEY = 'teamup.rightTab'

export function loadRightTab(): RightTab {
  try {
    return localStorage.getItem(KEY) === 'git' ? 'git' : 'files'
  } catch {
    return 'files'
  }
}

export function saveRightTab(tab: RightTab): void {
  try {
    localStorage.setItem(KEY, tab)
  } catch {
    // Not persisted; the choice still holds for this session.
  }
}
```

- [ ] **Paso 4: tests del panel y del archivo (fallan)**

`src/shared/components/RightPanel.test.tsx`: portar los casos de `views/Project.test.tsx`
renderizando `<RightPanel />` dentro de `TestSession` + `WorkspaceProvider` (mismo
`renderProject` helper, cambiando el import a `./RightPanel`). Ajustes:
- "Project link screen": los mismos casos, ahora en ambas pestañas (Files por defecto; repetir
  uno clickeando la pestaña Git).
- "linked folder": el árbol está en Files; Changes, branch, Pull/Push en Git (click en la
  pestaña `Git` antes de buscarlos). "Change folder" pasa a llamarse "Relink folder".
- Los casos del visor de archivo (contenido, diff, nota del agente, Accept/Reject, errores de
  carga) se portan a `src/views/FileView.test.tsx` renderizando `App` o `FileView` con
  `openFile` previo.

Casos nuevos en `RightPanel.test.tsx`:

```tsx
it('has Files and Git tabs and remembers the last one', async () => {
  await renderPanel()
  const tabs = within(screen.getByRole('tablist', { name: 'Right panel' }))
  expect(tabs.getByRole('tab', { name: 'Files' }).getAttribute('aria-selected')).toBe('true')
  fireEvent.click(tabs.getByRole('tab', { name: 'Git' }))
  expect(localStorage.getItem('teamup.rightTab')).toBe('git')
  cleanup()
  await renderPanel()
  expect(screen.getByRole('tab', { name: 'Git' }).getAttribute('aria-selected')).toBe('true')
})

it('folders start closed except the root and show M/A/D marks; deleted files are struck', async () => {
  // fake tree: src/app.ts (modified), src/new.ts (added); deleted: src/old.ts
  await renderPanel({ changes: [
    { path: 'src/app.ts', kind: 'modified' }, { path: 'src/new.ts', kind: 'added' }, { path: 'src/old.ts', kind: 'deleted' },
  ] })
  expect(screen.queryByRole('button', { name: /app\.ts/ })).toBeNull()
  const src = screen.getByRole('button', { name: /^src/ })
  expect(src.querySelector('.tree-dot')).not.toBeNull()
  fireEvent.click(src)
  expect(screen.getByRole('button', { name: /app\.ts/ }).textContent).toContain('M')
  expect(screen.getByRole('button', { name: /new\.ts/ }).textContent).toContain('A')
  expect(screen.getByRole('button', { name: /old\.ts/ }).className).toContain('deleted')
})
```

(`renderPanel` arma el fake client como el helper de `Project.test.tsx`, con
`client.gitStatus.changes` sobreescrito por `changes`.)

`src/views/FileView.test.tsx`, casos nuevos con `App` (mock de `TerminalView` como en
`layout.test.tsx`):

```tsx
it('opens a file in the center over the current view; × goes back', async () => {
  await renderApp()
  fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
  act(() => store().openFile('src/app.ts'))
  expect(await screen.findByRole('heading', { name: 'app.ts' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Close file' }))
  expect(screen.queryByRole('heading', { name: 'app.ts' })).toBeNull()
  expect(rail().getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBe('page')
})

it('opening a terminal closes the file and keeps the terminal alive', async () => {
  await renderApp()
  act(() => store().openFile('src/app.ts'))
  await act(() => terminal.openTab(''))
  expect(screen.queryByRole('button', { name: 'Close file' })).toBeNull()
  expect(screen.getByTestId(`terminal-${terminal.getState().tabs[0].id}`).hidden).toBe(false)
})
```

(`store()` lee el store con el `Probe` de `test/boot`, como otros tests de layout.)

Run: `npx vitest --run src/shared/components/RightPanel.test.tsx src/views/FileView.test.tsx` → FAIL.

- [ ] **Paso 5: store**

En `store/workspace.tsx`:

```ts
const openFile = useStableCallback((path: string) => {
  setUi((prev) => ({ ...prev, filePath: path, focus: { type: 'file', path }, paletteOpen: false, prompt: null }))
  if (!gitFiles[path] && !inflightFiles.current.has(path)) reloadGitFile(path)
})

const closeFile = useStableCallback(() => {
  setUi((prev) => ({ ...prev, filePath: null, focus: focusFor(prev) }))
})
```

`focusFor(prev)` (función local) devuelve el foco de la vista de abajo: `task` si
`view === 'tasks' && taskId`, `channel`/`member` si `view === 'team'`, si no `project`.
`openView`, `openTask`, `openMember`, `openChannel` agregan `filePath: null` al nuevo estado y
`openView` deja de leer `prev.filePath` (se borra la línea de `view === 'project'`). Agregar
`closeFile` al tipo `Store`, a `Domain`, al objeto `domainValue` y a sus deps.

- [ ] **Paso 6: `FileTree`**

`src/shared/components/FileTree.tsx`: mover `Tree`/`TreeRowButton` de `views/Project.tsx` y
cambiar:
- `DEFAULT_OPEN_DEPTH = 1` (solo la raíz abierta).
- Props: `{ root, selected, kinds, onOpen }`; adentro
  `const tree = useMemo(() => withDeleted(root, deletedPaths), …)` con
  `deletedPaths = Object.keys(kinds).filter((p) => kinds[p] === 'deleted')`, y
  `const dirty = useMemo(() => changedDirs(Object.keys(kinds)), [kinds])`.
- Fila: `style={{ paddingLeft: 8 + depth * 12 }}`, guías con
  `<span className="tree-guide" style={{ left: 8 + (d * 12) + 5 }} />` por cada nivel `d < depth`.
- Archivo: `className` con `deleted` si `kind === 'deleted'`; marca
  `<span className={`git-mark ${kind}`}>{MARK[kind]}</span>` a la derecha.
- Carpeta: `▾`/`▸`, nombre y `{dirty.has(node.path) && <i className="tree-dot" aria-hidden />}`.

```tsx
export function FileTree({ root, selected, kinds, onOpen }: {
  root: FileNode
  selected: string | null
  kinds: Record<string, GitChange['kind']>
  onOpen: (path: string) => void
}) { /* Tree de Project con los cambios de arriba */ }
```

- [ ] **Paso 7: `GitPanel` y `RightPanel`**

`src/shared/components/GitPanel.tsx`:

```tsx
/** The Git tab: branch, Pull/Push, changes with commit, and open pull requests. */
export function GitPanel({ branch }: { branch: string }) {
  const { gitChanges, filePath, openFile, openPr, workspace } = useDomain()
  const git = useGitActions()
  const prs = workspace.pullRequests.filter((pr) => pr.state !== 'merged')
  return (
    <div className="git-panel">
      {git.error && <GitErrorBanner error={git.error} onDismiss={git.dismissError} onPull={() => void git.pull()} />}
      <div className="git-head">
        <BranchPicker branch={branch} sync={git.sync} busy={git.busy}
          onCheckout={(name) => void git.checkout(name)} onCreate={(name) => void git.createBranch(name)} onFetch={git.fetch} />
        <SyncControls sync={git.sync} busy={git.busy} onPull={() => void git.pull()} onPush={() => void git.push()} />
      </div>
      <ChangesPanel changes={gitChanges} busy={git.busy} selected={filePath} onOpen={openFile}
        onCommit={(paths, message) => git.commit(paths, message)} />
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

`src/shared/components/RightPanel.tsx`:

```tsx
/** Right-hand panel: the project's files and its git state, in two tabs. */
export function RightPanel() {
  const { workspace, filePath, openFile, gitTree, reloadGitTree, gitFolder, gitChanges, reloadGit } = useDomain()
  const [tab, setTab] = useState<RightTab>(loadRightTab)
  const [relinking, setRelinking] = useState(false)
  const pick = (next: RightTab) => {
    setTab(next)
    saveRightTab(next)
  }
  const kinds = useMemo(() => Object.fromEntries(gitChanges.map((c) => [c.path, c.kind])), [gitChanges])

  let body: ReactNode
  if (gitFolder.status === 'loading') body = <div className="tree-state" role="status">Loading…</div>
  else if (gitFolder.status === 'error')
    body = (
      <div className="tree-state" role="alert">
        <p>{gitFolder.message}</p>
        <button className="btn primary" type="button" onClick={reloadGit}>Retry</button>
      </div>
    )
  else if (relinking || gitFolder.folder.state !== 'linked')
    body = <LinkRepo missing={gitFolder.folder.state === 'missing'} onCancel={relinking ? () => setRelinking(false) : undefined} />
  else if (tab === 'git') body = <GitPanel branch={gitFolder.folder.branch} />
  else
    body = (
      <>
        <div className="files-head">
          <button className="btn" type="button" onClick={reloadGit}>Refresh</button>
          <button className="btn" type="button" onClick={() => setRelinking(true)}>Relink folder</button>
        </div>
        {/* loading / error / ready of gitTree: same markup as Project had */}
        {gitTree.status === 'ready' && <FileTree root={workspace.files} selected={filePath} kinds={kinds} onOpen={openFile} />}
      </>
    )

  return (
    <aside className="panel right-panel">
      <div className="right-tabs" role="tablist" aria-label="Right panel">
        <button type="button" role="tab" aria-selected={tab === 'files'} onClick={() => pick('files')}>Files</button>
        <button type="button" role="tab" aria-selected={tab === 'git'} onClick={() => pick('git')}>Git</button>
      </div>
      <div className="right-body" data-scroll-root>{body}</div>
    </aside>
  )
}
```

Copiar literalmente de Project los bloques de carga y error de `gitTree` (con
`tree-skeleton` y Retry) en el lugar del comentario.

- [ ] **Paso 8: `FileView`**

`src/views/FileView.tsx`: el contenido de `.code-view` de Project (carga, error, header,
`CodeLines`, diff, nota del agente con sus acciones), con encabezado nuevo:

```tsx
/** A file opened from the right panel, in the center over the current view. Read-only. */
export function FileView() {
  const { workspace, filePath, closeFile, gitFiles, reloadGitFile } = useDomain()
  if (!filePath) return null
  const entry = gitFiles[filePath]
  const file = entry?.status === 'ready' ? workspace.fileContents[filePath] : undefined
  return (
    <div className="file-view" data-scroll-root>
      <header className="file-head">
        <div>
          <h1>{filePath.split('/').pop()}</h1>
          <span className="mute">{filePath}</span>
        </div>
        {file?.pr ? <span className="pr-state">PR #{file.pr}</span> : null}
        <button className="icon-btn" type="button" aria-label="Close file" onClick={closeFile}>×</button>
      </header>
      {/* loading, error with Retry, deleted notice, CodeLines, diff and AgentNote: as Project */}
    </div>
  )
}
```

La nota del agente (con Ask agent, Review changes, Accept, Reject) va a
`shared/components/AgentNote.tsx` (`AgentNote({ path, note })`), para que `FileView` no declare
componentes. Copiar el markup tal cual desde Project.

- [ ] **Paso 9: montar en `App` y borrar Project**

En `App.tsx`: reemplazar `ContextPanel` por `RightPanel` (`{panelOpen && <MemoRightPanel />}`),
y en `<main>`:

```tsx
<MemoDesk visible={view === 'terminal' && !filePath} layout={layout} />
{filePath ? <FileView /> : (
  <>
    {view === 'overview' && <MemoOverview />}
    {view === 'tasks' && <MemoTasks />}
    {view === 'project' && <MemoProject />}  {/* se borra en este paso */}
    {view === 'team' && <MemoTeam />}
    {view === 'activity' && <MemoActivity />}
    {view === 'settings' && <MemoSettings />}
  </>
)}
```

Borrar la línea de Project, `views/Project.tsx`, `views/Project.test.tsx`,
`shared/components/ContextPanel.tsx`. En `Rail` y `Sidebar`, quitar la entrada/botón que abría
`'project'` (Repository se borra entero en la Tarea 4; aquí el botón de la rama pasa a abrir
el panel derecho: `onClick` deja de existir y la fila queda como texto). Quitar `'project'` de
`View` (el resto de `View` cambia en la Tarea 3). Ajustar el test del riel en `layout.test.tsx` (sin `'Project'`). `grep -rn "'project'" src` solo debe quedar
en `Focus` (`{ type: 'project' }`) y en builders de threads.

CSS en `index.css`: `.right-tabs` (dos tabs de texto, `on` con borde inferior `--text`),
`.right-body` (scroll), `.files-head`/`.git-head` (fila de botones, gap 6px),
`.tree-row button` con `position: relative`, `.tree-guide` (línea vertical 1px `--line`,
absoluta, alto 100%), `.tree-dot` (5px, `--warn`), `.tree-row button.deleted`
(`text-decoration: line-through; color: var(--text-3)`), `.file-view`/`.file-head`. Borrar
`.tree-wrap`, `.code-view`, `.deleted-files`, `.tree-head`.

- [ ] **Paso 10: verificar y commit**

Run: `cd frontend && npm test -- --run && npx tsc -b && npm run lint` → todo verde.

```bash
git add -A frontend/src
git commit -m "feat(frontend): panel derecho Files/Git y archivo en el centro; adiós a Project (shell único)"
```

---

### Tarea 3: Shell sin barra, riel nuevo y aviso de conexión

**Archivos:**
- Crear: `src/shared/components/ConnectionNotice.tsx`.
- Modificar: `src/App.tsx`, `src/shared/components/Rail.tsx`, `src/types.ts` (`View`),
  `src/views/Overview.tsx` (sin Live activity), `src/shared/components/Palette.tsx` (quitar
  "View activity"), `src/index.css`, `src/layout.test.tsx`, `src/views/empty.test.tsx`,
  `src/views/virtualLists.test.tsx`.
- Borrar: `src/views/Activity.tsx`.

**Interfaces:**
- Consume: `loadPanelOpen/savePanelOpen`, `loadSidebarOpen/saveSidebarOpen`.
- Produce: `Rail({ sidebarOpen, onToggleSidebar, panelOpen, onTogglePanel })`;
  `ConnectionNotice()` sin props. `View = 'terminal' | 'overview' | 'tasks' | 'team' | 'settings'`.

- [ ] **Paso 1: tests (fallan)**

En `layout.test.tsx`: `renderApp` espera `screen.getByRole('navigation', { name: 'Views' })`
en lugar de `getByTestId('connection')`. Reemplazar los tests de panel, riel, Search y punto de
conexión por:

```tsx
it('has no titlebar, crumbs or fake window buttons', async () => {
  await renderApp()
  expect(document.querySelector('.titlebar, .lights, .crumbs')).toBeNull()
})

it('rail: Desk, Overview, Tasks, Team, then Panel and Settings', async () => {
  await renderApp()
  const names = rail().getAllByRole('button').map((b) => b.getAttribute('aria-label'))
  expect(names).toEqual(['Desk', 'Overview', 'Tasks', 'Team', 'Panel', 'Settings'])
})

it('Panel opens and closes the right panel and remembers it', async () => {
  await renderApp()
  const panel = rail().getByRole('button', { name: 'Panel' })
  expect(panel.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(panel)
  expect(document.querySelector('aside.right-panel')).not.toBeNull()
  document.body.innerHTML = ''
  await renderApp()
  expect(document.querySelector('aside.right-panel')).not.toBeNull()
})

it('clicking the current view toggles the sidebar; another view keeps it', async () => {
  await renderApp()
  fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
  expect(document.querySelector('aside.sidebar')).not.toBeNull()
  fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
  expect(document.querySelector('aside.sidebar')).toBeNull()
  fireEvent.click(rail().getByRole('button', { name: 'Team' }))
  expect(document.querySelector('aside.sidebar')).toBeNull()
  fireEvent.click(rail().getByRole('button', { name: 'Team' }))
  expect(document.querySelector('aside.sidebar')).not.toBeNull()
})

it('shows a connection notice only while not live', async () => {
  await renderApp()
  expect(screen.queryByText(/Offline|Reconnecting|Syncing|Connection error/)).toBeNull()
  act(() => client().emitStatus('offline'))
  expect(screen.getByRole('status', { name: 'Connection' }).textContent).toBe('Offline')
  act(() => client().emitStatus('live'))
  expect(screen.queryByRole('status', { name: 'Connection' })).toBeNull()
})
```

(`client().emitStatus` = el mecanismo que hoy usa el test "the connection dot keeps its
status"; reutilizarlo tal cual.) El test "collapses the sidebar…" se adapta: ya no hay botón
"Expand sidebar"; se expande con el ícono de la vista actual.

Borrar `views/empty.test.tsx` casos de Activity (dejar los de Overview, sin "Live activity") y
el `describe('Activity feed virtualization')` de `virtualLists.test.tsx`.

Run: `npx vitest --run src/layout.test.tsx` → FAIL.

- [ ] **Paso 2: `ConnectionNotice`**

```tsx
import type { ConnectionStatus } from '../../client/types'
import { useDomain } from '../../store/workspace'

const TEXT: Record<Exclude<ConnectionStatus, 'live'>, string> = {
  offline: 'Offline',
  connecting: 'Reconnecting…',
  syncing: 'Syncing…',
  error: 'Connection error',
}

/** A quiet line at the bottom while the connection is not live; nothing when it is. */
export function ConnectionNotice() {
  const { connection } = useDomain()
  if (connection === 'live') return null
  return (
    <div className="connection-notice" role="status" aria-label="Connection" data-status={connection}>
      {TEXT[connection]}
    </div>
  )
}
```

Ajustar el test a `'Offline'` exacto (ya lo está).

- [ ] **Paso 3: `Rail`**

```tsx
const VIEWS: { id: Exclude<View, 'settings'>; label: string; icon: keyof typeof icons }[] = [
  { id: 'terminal', label: 'Desk', icon: 'desk' },
  { id: 'overview', label: 'Overview', icon: 'overview' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks' },
  { id: 'team', label: 'Team', icon: 'team' },
]

/** The icon rail: views, then the right-panel toggle and Settings at the bottom. Clicking the
 * current view opens or closes the sidebar. */
export function Rail({ sidebarOpen, onToggleSidebar, panelOpen, onTogglePanel }: {
  sidebarOpen: boolean
  onToggleSidebar(): void
  panelOpen: boolean
  onTogglePanel(): void
}) {
  const { view, openView, unread } = useDomain()
  const running = useTerminal((s) => s.tabs.length > 0)
  const item = (id: View, label: string, icon: keyof typeof icons) => (
    <button key={id} type="button" className={view === id ? 'on' : ''} aria-label={label} title={label}
      aria-current={view === id ? 'page' : undefined}
      onClick={() => (view === id ? onToggleSidebar() : openView(id))}>
      {icons[icon]}
      {id === 'team' && <UnreadBadge unread={unread.total} />}
      {id === 'terminal' && running && <i className="rail-live" aria-hidden />}
    </button>
  )
  return (
    <nav className="rail" aria-label="Views" data-sidebar={sidebarOpen ? 'open' : 'closed'}>
      {VIEWS.map((v) => item(v.id, v.label, v.icon))}
      <span className="rail-gap" />
      <button type="button" aria-label="Panel" title="Panel" aria-pressed={panelOpen} onClick={onTogglePanel}>
        {icons.panel}
      </button>
      {item('settings', 'Settings', 'settings')}
    </nav>
  )
}
```

Agregar `icons.panel` en `ui.tsx` (el SVG del toggle que estaba en la barra:
`<rect x="2" y="3" width="12" height="10" rx="1.5" /><path d="M10 3v10" />`). Borrar
`icons.activity` e `icons.project` si nadie más los usa.

- [ ] **Paso 4: `App` sin barra**

Borrar `CONNECTION_LABEL`, `label()`, `crumb`, `activeTitle`, `focusedChannel`,
`focusedMember`, `task`, el `<header className="titlebar">` entero, `MemoActivity` y
`MemoProject`. Montar:

```tsx
<div className="app">
  <div className={['body', sidebarOpen ? '' : 'no-sidebar', panelOpen ? '' : 'no-panel'].filter(Boolean).join(' ')}>
    <MemoRail sidebarOpen={sidebarOpen} onToggleSidebar={toggleSidebar} panelOpen={panelOpen} onTogglePanel={togglePanel} />
    {sidebarOpen && <MemoSidebar onCollapse={collapseSidebar} />}
    <main className="main" data-scroll-root>…</main>
    {panelOpen && <MemoRightPanel />}
  </div>
  <ConnectionNotice />
  <MemoOverlays />
</div>
```

`toggleSidebar = useCallback(() => setSidebar(!sidebarOpenRef.current), [setSidebar])` con un
ref para que `MemoRail` no se re-renderice por identidad. `togglePanel` en `useCallback` igual.

- [ ] **Paso 5: `View`, Overview, Activity**

`types.ts`: `export type View = 'terminal' | 'overview' | 'tasks' | 'team' | 'settings'`.
Borrar `views/Activity.tsx`; en Overview borrar la `<section className="live">` y los imports
que queden sin uso (`relativeTime`, `isWorkEvent`). En Palette borrar el comando
`activity`. Arreglar lo que `tsc` marque.

CSS: borrar `.titlebar`, `.brand`, `.lights*`, `.crumbs*`, `.title-actions`,
`.connection-dot*`, `.live`, `.live-item`; `.app` pasa a `grid-template-rows: 1fr`. Agregar
`.connection-notice` (fixed, abajo al centro, `--surface`, borde `--line`, 12px, `--text-2`).

- [ ] **Paso 6: verificar y commit**

Run: `cd frontend && npm test -- --run && npx tsc -b && npm run lint` → verde.

```bash
git add -A frontend/src
git commit -m "feat(frontend): sin barra superior; riel Desk/Overview/Tasks/Team con Panel y aviso de conexión (shell único)"
```

---

### Tarea 4: Un solo sidebar según la vista

**Archivos:**
- Crear: `src/shared/components/TerminalList.tsx` (renombre de `TerminalSection.tsx`),
  `TaskList.tsx`, `TeamList.tsx`, `SettingsNav.tsx` en `src/shared/components/`, tests
  `Sidebar.test.tsx` (reescrito) y `TeamList.test.tsx`.
- Modificar: `src/shared/components/Sidebar.tsx`, `src/store/workspace.tsx`
  (`settingsSection`, `openView('team')` → General), `src/views/Team.tsx`,
  `src/views/Settings.tsx`, `src/App.tsx` (sin sidebar en Overview), `src/index.css`,
  `src/shared/components/Channels.tsx` (sin `ChannelList`).

**Interfaces:**
- Consume: `MemberSession` (Tarea 1), `ChannelPanel`.
- Produce: `SettingsSection = 'personalization' | 'account' | 'general' | 'members' |
  'invitations' | 'danger'` exportado de `types.ts`; `settingsSection` en `useUi()`; acción
  `{ type: 'set-settings-section'; section: SettingsSection }`. `Sidebar({ onCollapse })` lee
  `view` del store.

- [ ] **Paso 1: tests (fallan)**

`Sidebar.test.tsx` (renderiza `App` con el helper de `layout.test.tsx`):

```tsx
it('Desk shows the terminal list; Tasks the tasks by status; Team groups, people and agents', async () => {
  await renderApp({ tasks: [task('t1', { title: 'Login', status: 'in_progress' })] })
  const side = () => within(document.querySelector('aside.sidebar') as HTMLElement)
  expect(side().getByRole('button', { name: 'New terminal' })).toBeTruthy()
  fireEvent.click(rail().getByRole('button', { name: 'Tasks' }))
  expect(side().getByRole('heading', { name: /In progress/ })).toBeTruthy()
  fireEvent.click(side().getByRole('button', { name: /Login/ }))
  expect(screen.getByRole('heading', { level: 1, name: 'Login' })).toBeTruthy()
  fireEvent.click(rail().getByRole('button', { name: 'Team' }))
  for (const h of ['Groups', 'People', 'Agents']) expect(side().getByRole('heading', { name: new RegExp(h) })).toBeTruthy()
  expect(document.querySelector('.team-list')).toBeNull()
})

it('Overview has no sidebar; Repository and Connected are gone everywhere', async () => {
  await renderApp()
  expect(screen.queryByText('Repository')).toBeNull()
  expect(screen.queryByText('Connected')).toBeNull()
  fireEvent.click(rail().getByRole('button', { name: 'Overview' }))
  expect(document.querySelector('aside.sidebar')).toBeNull()
})

it('Settings sections live in the sidebar and drive the center', async () => {
  await renderApp()
  fireEvent.click(rail().getByRole('button', { name: 'Settings' }))
  const nav = within(screen.getByRole('navigation', { name: 'Settings sections' }))
  expect(document.querySelector('aside.sidebar')!.contains(nav.getByRole('button', { name: 'Account' }))).toBe(true)
  fireEvent.click(nav.getByRole('button', { name: 'Account' }))
  expect(screen.getByRole('button', { name: 'Log out' })).toBeTruthy()
})

it('Team with nothing picked opens General', async () => {
  await renderApp()
  fireEvent.click(rail().getByRole('button', { name: 'Team' }))
  expect(screen.getByRole('heading', { level: 1, name: 'General' })).toBeTruthy()
})
```

Portar a `TeamList.test.tsx` los casos de `ChannelList` de `Channels.test.tsx` (lista,
`+` New group, badges), con el encabezado "Groups".

Run: `npx vitest --run src/shared/components/Sidebar.test.tsx` → FAIL.

- [ ] **Paso 2: store**

`types.ts`: exportar `SettingsSection`. En `UiState`/`Store`/`Ui`: `settingsSection:
SettingsSection` (inicial `'personalization'`). Acción
`case 'set-settings-section': setUi((prev) => ({ ...prev, settingsSection: action.section })); return`.
En `openView`, para `team` sin `channelId` ni `memberId` previos, abrir General:

```ts
const general = generalThreadId(entities.workspace.id)
const channelId = view === 'team' && !prev.channelId && !prev.memberId ? general : prev.channelId
const onChannel = view === 'team' && channelId !== null
const memberId = view === 'team' ? (onChannel ? null : prev.memberId) : prev.memberId
```

y usar `channelId` en el estado devuelto.

- [ ] **Paso 3: piezas del sidebar**

`TerminalList.tsx`: `git mv TerminalSection.tsx TerminalList.tsx`, renombrar el export a
`TerminalList`. El título de la sección queda "Terminals".

`TaskList.tsx`:

```tsx
const GROUPS: { status: TaskStatus; label: string }[] = [
  { status: 'backlog', label: 'Backlog' },
  { status: 'in_progress', label: 'In progress' },
  { status: 'review', label: 'Review' },
  { status: 'completed', label: 'Completed' },
]

/** Tasks in the sidebar, grouped by status; the open one is marked. */
export function TaskList() {
  const { workspace, openTask } = useDomain()
  const { taskId } = useUi()
  return (
    <>
      {GROUPS.map((g) => {
        const tasks = workspace.tasks.filter((t) => t.status === g.status)
        return (
          <SideSection key={g.status} id={`tasks-${g.status}`} title={`${g.label} · ${tasks.length}`}>
            {tasks.length === 0 && <p className="side-empty">None</p>}
            {tasks.map((t) => (
              <div key={t.id} className="side-row">
                <button type="button" className={`side-row-main${t.id === taskId ? ' on' : ''}`} onClick={() => openTask(t.id)}>
                  <span className="mute">#{t.seq}</span> <b>{t.title}</b>
                </button>
              </div>
            ))}
          </SideSection>
        )
      })}
    </>
  )
}
```

(Si `SideSection` renderiza el título como `<h2>`, el test encuentra el heading; si no,
cambiarlo a `<h2>` dentro del botón de colapsar.)

`TeamList.tsx`: lo que hoy es `<nav className="team-list">` en Team (Groups con `+`, People con
roles cargados por `client.listWorkspaceMembers`, Agents), con `channelId`/`memberId` de
`useUi()` para marcar la fila elegida. El encabezado "Channels" pasa a "Groups"; el botón
"New group" pasa a `+` con `aria-label="New group"`. Borrar `ChannelList` de `Channels.tsx`.

`SettingsNav.tsx`: el `<nav className="settings-nav" aria-label="Settings sections">` de
Settings, con `settingsSection` de `useUi()` y `dispatch({ type: 'set-settings-section', section })`.

- [ ] **Paso 4: `Sidebar` único**

```tsx
/** The one sidebar: project and Search on top, then what the current view lists. */
export function Sidebar({ onCollapse }: { onCollapse(): void }) {
  const { view, dispatch } = useDomain()
  const layout = useTerminal((s) => s.layout)
  return (
    <aside className="sidebar" data-view={view}>
      <div className="sidebar-head">
        <ProjectSwitcher />
        <button type="button" className="icon-btn" aria-label="Collapse sidebar" title="Collapse sidebar" onClick={onCollapse}>
          <svg viewBox="0 0 16 16" aria-hidden><path d="M10 4l-4 4 4 4" /></svg>
        </button>
      </div>
      <button type="button" className="side-search" onClick={() => dispatch({ type: 'set-palette', open: true })}>
        Search
        <span className="kbd">⌘K</span>
      </button>
      {view === 'terminal' && layout === 'sidebar' && <TerminalList />}
      {view === 'tasks' && <TaskList />}
      {view === 'team' && <TeamList />}
      {view === 'settings' && <SettingsNav />}
    </aside>
  )
}
```

En `App`: `{sidebarOpen && view !== 'overview' && <MemoSidebar … />}` y la clase `no-sidebar`
también cuando `view === 'overview'`.

- [ ] **Paso 5: Team y Settings sin columna propia**

`views/Team.tsx`:

```tsx
export function Team() {
  const { channels, index } = useDomain()
  const { channelId, memberId } = useUi()
  const channel = channels.find((c) => c.id === channelId)
  const member = !channel && memberId ? index.membersById.get(memberId) : undefined
  return (
    <div className="team-center">
      {channel && <ChannelPanel channel={channel} />}
      {member && <MemberSession member={member} />}
    </div>
  )
}
```

`views/Settings.tsx`: borrar la `<nav>` y el `useState` de sección; leer `settingsSection` de
`useUi()`; el resto igual. CSS: borrar `.team-layout`, `.team-list`, `.settings-nav` (sus
reglas útiles pasan a `.sidebar .settings-nav`), `.settings` a una sola columna.

- [ ] **Paso 6: verificar y commit**

Run: `cd frontend && npm test -- --run && npx tsc -b && npm run lint` → verde (ajustar
`Team.test.tsx`, `Settings.test.tsx`, `Channels.test.tsx` a la nueva ubicación de la lista).

```bash
git add -A frontend/src
git commit -m "feat(frontend): un solo sidebar según la vista; Team y Settings sin columna propia (shell único)"
```

---

### Tarea 5: Notificaciones de actividad

**Archivos:**
- Crear: `src/store/notifications.ts`, `src/shared/components/Notifications.tsx`,
  `src/shared/components/Notifications.test.tsx`.
- Modificar: `src/App.tsx` (monta `Notifications`), `src/index.css`.

**Interfaces:**
- Consume: `workspace.events` (`ActivityEvent`, con `id`, `at`, `actorId`, `text`, `taskId?`,
  `file?`), `isWorkEvent`, `currentUserId`.
- Produce: `useActivityNotifications(): { items: ActivityEvent[]; dismiss(id: string): void }`.

- [ ] **Paso 1: tests (fallan)**

```tsx
// Notifications.test.tsx — boots a workspace with bootWorkspace and pushes server ops.
it('notifies new work by others, not mine, not messages, not old events', async () => {
  const { push } = await renderWithNotifications()
  await act(() => push(serverOp('task.create', 'task-9', { title: 'Login', status: 'backlog' }, { actorId: 'user-2', at: now() })))
  expect(screen.getByRole('status', { name: 'Notifications' }).textContent).toContain('created')
  await act(() => push(serverOp('task.create', 'task-10', { title: 'Mine' }, { actorId: ME, at: now() })))
  await act(() => push(serverOp('message.create', 'msg-1', { threadId: GENERAL, body: 'hi' }, { actorId: 'user-2', at: now() })))
  await act(() => push(serverOp('task.create', 'task-11', { title: 'Old' }, { actorId: 'user-2', at: minutesAgo(3) })))
  expect(screen.getAllByRole('button', { name: /Open notification/ })).toHaveLength(1)
})

it('keeps at most three and each goes away after 5 s', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const { push } = await renderWithNotifications()
  for (let i = 0; i < 4; i++) await act(() => push(serverOp('task.create', `task-n${i}`, { title: `T${i}` }, { actorId: 'user-2', at: now() })))
  expect(screen.getAllByRole('button', { name: /Open notification/ })).toHaveLength(3)
  act(() => vi.advanceTimersByTime(5000))
  expect(screen.queryAllByRole('button', { name: /Open notification/ })).toHaveLength(0)
  vi.useRealTimers()
})

it('does not notify the events already there when the project loads', async () => {
  await renderWithNotifications({ events: [/* three task.create events by user-2, now */] })
  expect(screen.queryAllByRole('button', { name: /Open notification/ })).toHaveLength(0)
})

it('click opens the task and closes the notification', async () => {
  const { push, store } = await renderWithNotifications()
  await act(() => push(serverOp('task.create', 'task-9', { title: 'Login' }, { actorId: 'user-2', at: now() })))
  fireEvent.click(screen.getByRole('button', { name: /Open notification/ }))
  expect(store().taskId).toBe('task-9')
  expect(screen.queryAllByRole('button', { name: /Open notification/ })).toHaveLength(0)
})
```

(`renderWithNotifications` usa `bootWorkspace` de `test/boot` con `<Notifications />` y el
`Probe`; `push` entrega una op por el handler de suscripción como en `workspace.test.tsx`;
`serverOp`/builders de `test/builders`. `ME` = el `currentUserId` del boot.)

Run: `npx vitest --run src/shared/components/Notifications.test.tsx` → FAIL.

- [ ] **Paso 2: hook**

`src/store/notifications.ts`:

```ts
import { useCallback, useEffect, useRef, useState } from 'react'
import { isWorkEvent } from '../lib/privacy'
import type { ActivityEvent } from '../types'
import { useDomain } from './workspace'

const MAX = 3
const TTL_MS = 5000
const FRESH_MS = 2 * 60 * 1000

/** Work done by teammates, as short-lived notifications. Events already there when the
 * project loaded, old ones (a resync replaying history) and the viewer's own never show. */
export function useActivityNotifications() {
  const { workspace, currentUserId } = useDomain()
  const seen = useRef<Set<string> | null>(null)
  const [items, setItems] = useState<ActivityEvent[]>([])
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  const dismiss = useCallback((id: string) => {
    clearTimeout(timers.current.get(id))
    timers.current.delete(id)
    setItems((prev) => prev.filter((e) => e.id !== id))
  }, [])

  useEffect(() => {
    if (!seen.current) {
      seen.current = new Set(workspace.events.map((e) => e.id))
      return
    }
    const fresh = workspace.events.filter(
      (e) =>
        !seen.current!.has(e.id) &&
        isWorkEvent(e) &&
        e.actorId !== currentUserId &&
        Date.now() - Date.parse(e.at) < FRESH_MS,
    )
    for (const e of workspace.events) seen.current.add(e.id)
    if (fresh.length === 0) return
    setItems((prev) => [...prev, ...fresh.reverse()].slice(-MAX))
    for (const e of fresh) timers.current.set(e.id, setTimeout(() => dismiss(e.id), TTL_MS))
  }, [workspace.events, currentUserId, dismiss])

  useEffect(() => () => timers.current.forEach(clearTimeout), [])
  return { items, dismiss }
}
```

Si `isWorkEvent` espera `WorkEvent` (con `verb`) y `ActivityEvent` no lo tiene, agregar `verb`
a `ActivityEvent` en `types.ts` y en su selector (`toActivityEvent`), sin cambiar nada más.

- [ ] **Paso 3: componente**

```tsx
/** Teammates' work as toasts at the bottom right; they go away on their own. */
export function Notifications() {
  const { items, dismiss } = useActivityNotifications()
  const { index, openFile, openTask, openMember } = useDomain()
  if (items.length === 0) return null
  return (
    <div className="notifications" role="status" aria-label="Notifications">
      {items.map((e) => {
        const actor = index.membersById.get(e.actorId)
        const open = () => {
          if (e.file) openFile(e.file)
          else if (e.taskId) openTask(e.taskId)
          else if (actor) openMember(actor.id)
          dismiss(e.id)
        }
        return (
          <div key={e.id} className="notification">
            <button type="button" className="notification-main" aria-label={`Open notification: ${e.text}`} onClick={open}>
              {actor && <Presence member={actor} />}
              <span><b>{actor ? displayName(actor) : 'Someone'}</b> {e.text}</span>
            </button>
            <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => dismiss(e.id)}>×</button>
          </div>
        )
      })}
    </div>
  )
}
```

`App`: `<MemoNotifications />` junto a `ConnectionNotice`. CSS: `.notifications` fixed abajo a
la derecha (por encima de `.toasts`, que se corren a la izquierda si chocan), `.notification`
con `--surface`, borde `--line`, 12px, ancho máx 320px.

- [ ] **Paso 4: verificar y commit**

Run: `cd frontend && npm test -- --run && npx tsc -b && npm run lint` → verde.

```bash
git add -A frontend/src
git commit -m "feat(frontend): notificaciones de lo que hace el equipo en lugar de Activity (shell único)"
```

---

### Tarea 6: ⌘K con tres comandos y Create task completo

**Archivos:**
- Crear: `src/shared/components/CreateTaskDialog.tsx`,
  `src/shared/components/CreateTaskDialog.test.tsx`.
- Modificar: `src/shared/components/Palette.tsx`, `src/shared/components/Palette.test.tsx`,
  `src/shared/components/Overlays.tsx`, `src/store/workspace.tsx` (acción `create-task`),
  `src/types.ts` (`PromptKind`).

**Interfaces:**
- Produce: acción `{ type: 'create-task'; title: string; description?: string; status?:
  TaskStatus; assigneeIds?: string[]; checklist?: string[] }`. `PromptKind = 'create-task' |
  'assign-person' | 'assign-agent' | 'send-message' | 'new-group'`.

- [ ] **Paso 1: tests (fallan)**

`Palette.test.tsx` (reemplaza los casos de búsqueda de archivos/tareas/canales):

```tsx
it('lists exactly Open terminal, Create task, Send message, in that order', async () => {
  await openPalette()
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Open terminal', 'Create task', 'Send message'])
})

it('Open terminal opens a plain shell', async () => {
  const { client } = await openPalette()
  fireEvent.click(screen.getByRole('option', { name: 'Open terminal' }))
  await waitFor(() => expect(client.terminal.open).toHaveBeenCalledWith('', 80, 24, undefined))
})

it('filters by text', async () => {
  await openPalette()
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'mess' } })
  expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Send message'])
})

it('Send message picks a person or group and opens it in Team with the composer focused', async () => {
  const { store } = await openPalette()
  fireEvent.click(screen.getByRole('option', { name: 'Send message' }))
  fireEvent.click(await screen.findByRole('button', { name: /General/ }))
  expect(store().view).toBe('team')
  expect(store().channelId).toBe(GENERAL)
})
```

`CreateTaskDialog.test.tsx`:

```tsx
it('creates a task with description, status, assignees and checklist', async () => {
  const { client } = await openCreateTask()
  fireEvent.change(screen.getByLabelText('Task title'), { target: { value: 'Login' } })
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'OAuth flow' } })
  fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'in_progress' } })
  fireEvent.click(screen.getByRole('checkbox', { name: 'Ana' }))
  fireEvent.change(screen.getByLabelText('New checklist item'), { target: { value: 'Tests' } })
  fireEvent.click(screen.getByRole('button', { name: 'Add item' }))
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  const ops = client.pushed.flatMap((b) => b.ops)
  const create = ops.find((o) => o.op === 'task.create')!
  expect(create.payload).toMatchObject({ title: 'Login', description: 'OAuth flow', status: 'in_progress', assigneeIds: [ANA] })
  expect(ops.find((o) => o.op === 'checklist.add')!.payload).toMatchObject({ taskId: create.entityId, text: 'Tests', position: 0 })
})

it('does nothing without a title, and Escape closes without creating', async () => {
  const { client } = await openCreateTask()
  fireEvent.click(screen.getByRole('button', { name: 'Create' }))
  expect(screen.getByRole('dialog', { name: 'Create task' })).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'draft' } })
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: 'Create task' })).toBeNull()
  expect(client.pushed.flatMap((b) => b.ops).some((o) => o.op === 'task.create')).toBe(false)
})
```

(`ANA` = un miembro humano del boot de test que no es el usuario actual, tomado de
`test/builders`; `client.pushed` = lo que el fake client ya registra de los pushes de ops, el
mismo mecanismo que usan los tests de `workspace.test.tsx`.)

Run: `npx vitest --run src/shared/components/Palette.test.tsx src/shared/components/CreateTaskDialog.test.tsx` → FAIL.

- [ ] **Paso 2: store**

```ts
case 'create-task': {
  const title = action.title.trim()
  if (!title) return
  const id = localId('task')
  const ops = [makeOp(author(), 'task.create', id, {
    title,
    status: action.status ?? 'backlog',
    ...(action.description?.trim() ? { description: action.description.trim() } : {}),
    ...(action.assigneeIds?.length ? { assigneeIds: action.assigneeIds } : {}),
  })]
  ;(action.checklist ?? []).map((t) => t.trim()).filter(Boolean).forEach((text, position) => {
    ops.push(makeOp(author(), 'checklist.add', localId('item'), { taskId: id, text, position }))
  })
  mutate(ops)
  setUi((prev) => ({ ...prev, view: 'tasks', taskId: id, filePath: null, focus: { type: 'task', id }, prompt: null, paletteOpen: false }))
  return
}
```

(Si `makeOp` está tipado por op, el array se declara `AnyOp[]`.)

- [ ] **Paso 3: `CreateTaskDialog`**

```tsx
const STATUSES: { id: TaskStatus; label: string }[] = [
  { id: 'backlog', label: 'Backlog' }, { id: 'in_progress', label: 'In progress' },
  { id: 'review', label: 'Review' }, { id: 'completed', label: 'Completed' },
]

/** The full new-task form: title, description, status, assignees and checklist. */
export function CreateTaskDialog({ onClose }: { onClose(): void }) {
  const { workspace, dispatch } = useDomain()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<TaskStatus>('backlog')
  const [assignees, setAssignees] = useState<string[]>([])
  const [items, setItems] = useState<string[]>([])
  const [item, setItem] = useState('')
  const toggle = (id: string) => setAssignees((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  const add = () => {
    if (!item.trim()) return
    setItems((prev) => [...prev, item.trim()])
    setItem('')
  }
  return (
    <Dialog label="Create task" onClose={onClose}>
      <form className="modal-body create-task" onSubmit={(e) => {
        e.preventDefault()
        if (!title.trim()) return
        dispatch({ type: 'create-task', title, description, status, assigneeIds: assignees, checklist: items })
      }}>
        <input autoFocus aria-label="Task title" placeholder="Task title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea aria-label="Description" placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
        <label>Status
          <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as TaskStatus)}>
            {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </label>
        <fieldset><legend>Assignees</legend>
          {workspace.members.map((m) => (
            <label key={m.id} className="check-row">
              <input type="checkbox" aria-label={displayName(m)} checked={assignees.includes(m.id)} onChange={() => toggle(m.id)} />
              {displayName(m)} <span className="mute">{m.kind}</span>
            </label>
          ))}
        </fieldset>
        <fieldset><legend>Checklist</legend>
          {items.map((t, i) => (
            <div key={`${t}-${i}`} className="check-row">
              {t}
              <button type="button" className="icon-btn" aria-label={`Remove ${t}`} onClick={() => setItems((p) => p.filter((_, j) => j !== i))}>×</button>
            </div>
          ))}
          <div className="composer-row">
            <input aria-label="New checklist item" placeholder="Add an item" value={item} onChange={(e) => setItem(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
            <button type="button" className="btn" onClick={add}>Add item</button>
          </div>
        </fieldset>
        <div className="composer-row">
          <span />
          <button className="btn primary" type="submit">Create</button>
        </div>
      </form>
    </Dialog>
  )
}
```

- [ ] **Paso 4: Palette y Overlays**

Palette: borrar `walkFiles`, el índice de canales/archivos/tareas, la detección de CLIs y los
grupos; el índice es fijo:

```ts
const COMMANDS = (run: { terminal(): void; task(): void; message(): void }): Command[] => [
  { id: 'open-terminal', label: 'Open terminal', run: run.terminal },
  { id: 'create-task', label: 'Create task', run: run.task },
  { id: 'send-message', label: 'Send message', run: run.message },
].map((c) => ({ ...c, haystack: c.label.toLowerCase() }))
```

con `terminal: () => { dispatch({ type: 'set-palette', open: false }); void terminal.openTab('') }`,
`task: () => dispatch({ type: 'set-prompt', prompt: 'create-task' })`,
`message: () => dispatch({ type: 'set-prompt', prompt: 'send-message' })`. Sin filas de grupo:
la lista virtual se reemplaza por un `map` simple (son tres filas); se mantienen flechas, Enter,
`role="option"` y `aria-activedescendant`.

Overlays: `create-task` → `<CreateTaskDialog onClose={…} />`; `send-message` →

```tsx
<Picker
  title="Send message"
  items={[
    ...channels.map((c) => ({ id: `channel:${c.id}`, label: c.title, hint: c.kind === 'general' ? 'channel' : 'group' })),
    ...people.filter((m) => m.id !== store.currentUser.id).map((m) => ({ id: `member:${m.id}`, label: displayName(m), hint: m.activity })),
  ]}
  onPick={(id) => {
    const [kind, target] = id.split(':')
    if (kind === 'channel') openChannel(target)
    else openMember(target)
    dispatch({ type: 'focus-composer' })
  }}
  onClose={() => dispatch({ type: 'set-prompt', prompt: null })}
/>
```

Borrar los prompts `start-agent`, `message` y `switch-project` y el estado `title` local.
`PromptKind` queda como en Interfaces.

- [ ] **Paso 5: verificar y commit**

Run: `cd frontend && npm test -- --run && npx tsc -b && npm run lint` → verde.

```bash
git add -A frontend/src
git commit -m "feat(frontend): ⌘K con Open terminal, Create task completo y Send message (shell único)"
```

---

### Tarea 7: Cierre

**Archivos:**
- Crear: `src/views/views.test.ts`.
- Modificar: `src/index.css` (limpieza), `docs/PENDIENTES.md`, `docs/ROADMAP.md`.

- [ ] **Paso 1: test de vistas sin componentes propios**

```ts
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const dir = join(__dirname)
const pages = readdirSync(dir).filter((f) => f.endsWith('.tsx') && !f.includes('.test.'))

describe('views are pages', () => {
  it('only the expected pages exist', () => {
    expect(pages.sort()).toEqual(['Desk.tsx', 'FileView.tsx', 'Home.tsx', 'Overview.tsx', 'Settings.tsx', 'TaskDetail.tsx', 'Tasks.tsx', 'Team.tsx'])
  })
  it.each(pages)('%s declares no component besides its page', (file) => {
    const src = readFileSync(join(dir, file), 'utf8')
    const components = src.match(/^(?:export\s+)?(?:function\s+[A-Z]\w*|const\s+[A-Z]\w*\s*=\s*(?:memo|forwardRef)\()/gm) ?? []
    expect(components).toHaveLength(1)
  })
})
```

Run: `npx vitest --run src/views/views.test.ts` → debe pasar; si falla, mover lo que quede a
`shared/components`.

- [ ] **Paso 2: limpieza**

`grep -rn "activity'\|'project'\|ContextPanel\|TerminalSection\|titlebar\|crumbs\|connection-dot\|team-list\|tree-wrap\|code-view" frontend/src`
no debe devolver nada salvo `Focus { type: 'project' }`, threads `'project'` en builders y
`activity` como campo de `Member`. Borrar CSS huérfano (clases sin uso en `src/`).
`contrast.test.ts` sigue verde.

- [ ] **Paso 3: docs**

`docs/PENDIENTES.md`: marcar R3 como hecho por este spec (explorer y git en el panel derecho;
quedan los `•••` por fila y nuevas acciones de git), y R4 sin Activity (ya no existe).
`docs/ROADMAP.md`: una línea del shell único con link al spec.

- [ ] **Paso 4: verificación completa, commit, rebuild**

```bash
cd frontend && npm test -- --run && npx tsc -b && npm run lint
git add -A frontend/src docs
git commit -m "chore: limpieza y docs del shell único"
desktop/scripts/build-frontend.sh   # desde la raíz; luego relanzar el desktop
```
