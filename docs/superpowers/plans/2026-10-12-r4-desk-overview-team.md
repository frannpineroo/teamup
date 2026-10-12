# R4 · Desk, Overview, Team y Home — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: superpowers:executing-plans (el usuario implementa en
> la sesión, sin subagentes; revisión final de rama con un subagente nuevo). Los pasos usan
> checkbox (`- [ ]`).

**Objetivo:** el sidebar de Desk muestra Connected y Branches, las terminales quedan solo como
tabs, Overview resume My tasks / Due soon / In motion, Team pasa a ser un chat con barra de una
línea y Home suma un tab Start.

**Arquitectura:** primero el desktop (`gitsvc.RecentBranches` + bridge), después se quita el
layout `sidebar` de terminales y Personalization, y luego cada pieza de UI por separado: tab
Start, Connected, Branches, Overview y Team. Sin cambios de server ni de `shared/`.

**Stack:** Go (desktop, Wails v3, system git); React 19 + TypeScript, Vitest + Testing Library
(jsdom), oxlint (frontend). Comandos: desde `desktop/`, `go test ./...`; desde `frontend/`,
`npm test -- --run`, `npx tsc -b`, `npm run lint`.

**Spec:** `docs/superpowers/specs/2026-10-12-r4-desk-overview-team-design.md`

## Restricciones globales

- Sin cambios en `server/`, `shared/api.md` ni `shared/entities.md`.
- Sin dependencias nuevas.
- Todos los componentes en `frontend/src/shared/components/`; las vistas solo componen
  (`views/views.test.ts`).
- Textos de UI en inglés; comentarios de código en inglés; docs en español.
- Textos exactos: "Connected · N", "Nobody else online.", "Branches", "Start",
  "No open tasks assigned to you.", "Nothing due this week.", "No tasks in motion.",
  "My tasks", "Due soon", "In motion", "working on #seq Título", "# título · N members".
- Branches: límite 5; edad con `relativeTime` de `lib/names`.
- Due soon: `dueDate` ≤ hoy + 6 días (7 días contando hoy), incluye vencidas, excluye
  `completed`.
- Agrupado del chat: mismo autor y menos de 5 minutos (`< 300000 ms`) respecto del mensaje
  anterior.
- Sin usuarios de demo fuera de los builders de test existentes.
- Una tarea = un commit local, mensaje en español con `… (R4)`.

## Foco de revisión

1. Checkout desde Branches que git rechaza (cambios locales que pisaría): aparece
   `GitErrorBanner` debajo de la sección y la lista sigue ahí (test en Tarea 5).
2. Un compañero cuyo `currentTaskId` apunta a una tarea borrada: Connected muestra su
   `activity`, no un `#undefined` (test en Tarea 4).
3. Una tarea `completed` con fecha vencida no aparece en Due soon; una que vence hoy sí (test
   en Tarea 6).
4. Con Start elegido en Home, abrir una terminal nueva la muestra a ella, no Start (test en
   Tarea 3).
5. Mensajes intercalados A, B, A dentro de 5 minutos: son tres grupos, no uno (test en
   Tarea 7).

---

### Tarea 1: `RecentBranches` en el desktop

**Files:**
- Modify: `desktop/internal/gitsvc/write.go` (tipo `RecentBranch` y método, junto a
  `AllBranches`)
- Modify: `desktop/internal/bridge/git.go` (después de `GitAllBranches`)
- Test: `desktop/internal/gitsvc/write_test.go`, `desktop/internal/bridge/bridge_test.go`,
  `desktop/internal/bridge/gitwrite_test.go`

**Interfaces:**
- Produces: `gitsvc.RecentBranch{Name, Remote, Current, Author, CommittedAt}` (JSON
  `name`, `remote`, `current`, `author`, `committedAt`);
  `(*Service).RecentBranches(ctx, limit int) ([]RecentBranch, error)`;
  `(*Bridge).GitRecentBranches(limit int) ([]gitsvc.RecentBranch, error)`.

- [ ] **Paso 1: test que falla en `gitsvc`.** Agregar al final de `write_test.go`:

```go
// commitDated commits a file with a fixed author and committer date.
func commitDated(t *testing.T, dir, name, date string) {
	t.Helper()
	write(t, dir, name, date+"\n")
	gitIn(t, dir, "add", "-A")
	cmd := exec.Command("git", "-C", dir, "commit", "-m", name)
	cmd.Env = append(os.Environ(), "GIT_AUTHOR_DATE="+date, "GIT_COMMITTER_DATE="+date)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("commit: %v\n%s", err, out)
	}
}

func TestRecentBranchesNewestFirst(t *testing.T) {
	_, a, b := remoteAndClones(t)
	gitIn(t, b, "switch", "-c", "mate")
	commitDated(t, b, "m.txt", "2030-01-03T00:00:00Z")
	gitIn(t, b, "push", "-u", "origin", "mate")
	gitIn(t, b, "switch", "-c", "shared")
	commitDated(t, b, "s.txt", "2030-01-01T00:00:00Z")
	gitIn(t, b, "push", "-u", "origin", "shared")
	gitIn(t, a, "fetch", "origin")
	gitIn(t, a, "branch", "shared", "origin/shared") // a local "shared" hides origin/shared
	gitIn(t, a, "switch", "-c", "mine")
	commitDated(t, a, "x.txt", "2030-01-02T00:00:00Z")
	svc := open(t, a)

	got, err := svc.RecentBranches(ctx, 10)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, br := range got {
		n := br.Name
		if br.Remote {
			n += "(r)"
		}
		if br.Current {
			n += "*"
		}
		names = append(names, n)
	}
	if want := "origin/mate(r),mine*,shared,main"; strings.Join(names, ",") != want {
		t.Fatalf("branches = %v, want %s", names, want)
	}
	if got[0].Author != "test" || !strings.HasPrefix(got[0].CommittedAt, "2030-01-03") {
		t.Fatalf("first = %+v", got[0])
	}

	two, err := svc.RecentBranches(ctx, 2)
	if err != nil || len(two) != 2 || two[1].Name != "mine" {
		t.Fatalf("limit 2 = %+v, %v", two, err)
	}
}
```

- [ ] **Paso 2: correr y ver que falla.** `cd desktop && go test ./internal/gitsvc -run
  TestRecentBranches` → no compila: `svc.RecentBranches undefined`.

- [ ] **Paso 3: implementar.** En `write.go`, debajo de `BranchRef`:

```go
// RecentBranch is a branch with its last commit, for the Desk sidebar.
type RecentBranch struct {
	Name        string `json:"name"`
	Remote      bool   `json:"remote"`
	Current     bool   `json:"current"`
	Author      string `json:"author"`
	CommittedAt string `json:"committedAt"`
}
```

Y después de `AllBranches`:

```go
// RecentBranches lists up to limit branches, newest commit first: locals and origin's
// branches that have no local branch of the same name, like AllBranches.
func (s *Service) RecentBranches(ctx context.Context, limit int) ([]RecentBranch, error) {
	out, stderr, err := s.run(ctx, localTimeout, "for-each-ref", "--sort=-committerdate",
		"--format=%(refname)%09%(HEAD)%09%(authorname)%09%(committerdate:iso-strict)",
		"refs/heads", "refs/remotes/origin")
	if err != nil {
		return nil, gitFailure("for-each-ref", out, stderr, err, nil)
	}
	var all []RecentBranch
	locals := map[string]bool{}
	sc := bufio.NewScanner(strings.NewReader(out))
	for sc.Scan() {
		f := strings.SplitN(sc.Text(), "\t", 4)
		if len(f) < 4 {
			continue
		}
		b := RecentBranch{Author: f[2], CommittedAt: f[3]}
		switch {
		case strings.HasPrefix(f[0], "refs/heads/"):
			b.Name = strings.TrimPrefix(f[0], "refs/heads/")
			b.Current = f[1] == "*"
			locals[b.Name] = true
		case strings.HasPrefix(f[0], "refs/remotes/origin/"):
			b.Name = strings.TrimPrefix(f[0], "refs/remotes/")
			if b.Name == "origin/HEAD" {
				continue
			}
			b.Remote = true
		default:
			continue
		}
		all = append(all, b)
	}
	all = slices.DeleteFunc(all, func(b RecentBranch) bool {
		return b.Remote && locals[strings.TrimPrefix(b.Name, "origin/")]
	})
	if len(all) > limit {
		all = all[:limit]
	}
	return all, nil
}
```

- [ ] **Paso 4: correr.** `go test ./internal/gitsvc` → PASS.

- [ ] **Paso 5: bridge.** En `bridge/git.go`, después de `GitAllBranches`:

```go
func (b *Bridge) GitRecentBranches(limit int) ([]gitsvc.RecentBranch, error) {
	return read(b, func(ctx context.Context, s *gitsvc.Service) ([]gitsvc.RecentBranch, error) {
		return s.RecentBranches(ctx, limit)
	})
}
```

En `bridge_test.go` (`TestMethodSetMatchesBridgeApi`), agregar `"GitRecentBranches"` entre
`"GitPush"` y `"GitStatus"`. En `gitwrite_test.go`, después del chequeo de `GitAllBranches`:

```go
	recent, err := b.GitRecentBranches(5)
	if err != nil || len(recent) == 0 || len(recent) > 5 || !slices.ContainsFunc(recent, func(r gitsvc.RecentBranch) bool { return r.Name == "main" && r.Current }) {
		t.Fatalf("recent = %+v, %v", recent, err)
	}
```

(agregar los imports `slices` y `gitsvc` si faltan).

- [ ] **Paso 6: correr.** `cd desktop && go test ./...` → PASS.

- [ ] **Paso 7: commit.** `git add desktop && git commit -m "feat(desktop): ramas con commit
  más reciente para el sidebar de Desk (R4)"`

---

### Tarea 2: Terminales solo como tabs y sin Personalization

**Files:**
- Delete: `frontend/src/lib/terminalLayout.ts`, `frontend/src/shared/components/TerminalList.tsx`,
  `frontend/src/shared/components/settings/Personalization.tsx`
- Modify: `frontend/src/store/terminal.ts` (sacar `layout`, `setLayout`, import),
  `frontend/src/views/Desk.tsx` (sin prop `layout`), `frontend/src/views/Home.tsx`,
  `frontend/src/App.tsx` (líneas 52 y 86), `frontend/src/shared/components/Sidebar.tsx`,
  `frontend/src/shared/components/SettingsNav.tsx`, `frontend/src/views/Settings.tsx`,
  `frontend/src/types.ts` (`SettingsSection`), `frontend/src/store/workspace.tsx:152`
  (`settingsSection: 'account'`), `frontend/src/shared/components/TerminalTabs.tsx` (comentario)
- Test: `frontend/src/views/Desk.test.tsx`, `frontend/src/shared/components/Sidebar.test.tsx`,
  `frontend/src/views/Settings.test.tsx`

**Interfaces:**
- Produces: `Desk({ visible }: { visible: boolean })` (la Tarea 3 le suma `start`).
  `SettingsSection` sin `'personalization'`. `TerminalState` sin `layout`.

- [ ] **Paso 1: ajustar los tests primero.**
  - `Desk.test.tsx`: `renderDesk(visible = true)` sin `layout`; montar `<Desk visible={v} />`;
    borrar el test "has no tab bar in the sidebar layout".
  - `Sidebar.test.tsx`: borrar los tests de la sección Terminals ("lists terminals…",
    "picking a row…", "opens a terminal from the section +", "renames and closes…",
    "hides the Terminals section in the tabs layout") y el helper `terminals`. Agregar:

```tsx
  it('Desk has no Terminals section', async () => {
    const { terminal } = await bootSidebar()
    await act(() => terminal.openTab(''))
    expect(screen.queryByRole('region', { name: 'Terminals' })).toBeNull()
  })
```

  - `Settings.test.tsx`: el test "opens in Personalization…" pasa a "opens in Account with
    the app and project sections": la nav empieza con `['Account', …]`, `Account` tiene
    `aria-current="page"` y se ve el heading de Account. Borrar "switches the terminal layout".

- [ ] **Paso 2: correr y ver que fallan.** `cd frontend && npm test -- --run views/Desk
  shared/components/Sidebar views/Settings` → FAIL (Personalization sigue primera, la
  sección Terminals sigue).

- [ ] **Paso 3: implementar.**
  - Borrar los tres archivos.
  - `store/terminal.ts`: sacar el import de `terminalLayout`, el campo `layout` de
    `TerminalState` y de `initial()`, y `setLayout`. Actualizar el comentario de cabecera
    ("tabs, the active one and a reveal counter").
  - `Desk.tsx`: firma `Desk({ visible }: { visible: boolean })`, sin import de
    `TerminalLayout`, siempre `<TerminalTabs onClose={close.request} />`.
  - `App.tsx`: borrar `const layout = useTerminal((s) => s.layout)` y pasar solo `visible`.
    Si `useTerminal` queda sin uso, sacar el import.
  - `Home.tsx`: `<Desk visible={!startOverTerminals} />`.
  - `Sidebar.tsx`: borrar el import de `TerminalList`, `useTerminal`, `layout` y la línea
    `{view === 'terminal' && layout === 'sidebar' && <TerminalList />}`.
  - `types.ts`: `SettingsSection = 'account' | 'general' | 'labels' | 'members' | 'invitations' | 'danger'`.
  - `workspace.tsx:152`: `settingsSection: 'account'`.
  - `SettingsNav.tsx`: borrar `{item('personalization', 'Personalization')}`.
  - `Settings.tsx`: borrar el import y la línea de `Personalization`; el comentario dice
    "Opens in Account."
  - `TerminalTabs.tsx`: comentario "The tab bar above the terminal (Desk and Home)."
  - `npx tsc -b` y `grep -rn "terminalLayout\|TerminalList\b\|Personalization\|personalization" frontend/src`
    para encontrar restos (fuera de `client/bridgeClient.ts`, donde `TerminalList` es el
    método del bridge y se queda). Borrar las reglas CSS que solo usaba `TerminalList`
    si las hay (`grep -n "live-dot" frontend/src/index.css` y verificar que nadie más las use).

- [ ] **Paso 4: correr.** `npm test -- --run && npx tsc -b && npm run lint` → PASS.

- [ ] **Paso 5: commit.** `git commit -am "feat(frontend): terminales solo como tabs y
  Settings sin Personalization (R4)"` (con `git add -A frontend` para los borrados).

---

### Tarea 3: Tab Start en Home

**Files:**
- Modify: `frontend/src/shared/components/TerminalTabs.tsx`, `frontend/src/views/Desk.tsx`,
  `frontend/src/views/Home.tsx`, `frontend/src/index.css` (`.tabs-item.start`)
- Test: `frontend/src/views/Home.test.tsx`

**Interfaces:**
- Consumes: `Desk({ visible })` de la Tarea 2.
- Produces: `TerminalTabs({ onClose, start? }: { onClose(tab): void; start?: { on: boolean; onSelect(): void } })`;
  `Desk({ visible, start? }: { visible: boolean; start?: { on: boolean; onSelect(): void } })`.

- [ ] **Paso 1: tests que fallan** en `Home.test.tsx` (el archivo ya mockea `TerminalView`):

```tsx
  it('a fixed Start tab shows Start without closing the terminals', async () => {
    await renderHome()
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab(''))
    const start = screen.getByRole('tab', { name: 'Start' })
    expect(screen.queryByRole('button', { name: 'Close Start' })).toBeNull()
    expect(start.getAttribute('aria-selected')).toBe('false')
    fireEvent.click(start)
    expect(screen.getByRole('tab', { name: 'Start' }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText('New project…')).toBeTruthy()
    expect(terminal.getState().tabs).toHaveLength(1)
    fireEvent.click(screen.getByRole('tab', { name: /Shell/ }))
    expect(screen.getByRole('tab', { name: 'Start' }).getAttribute('aria-selected')).toBe('false')
    expect(screen.queryByText('New project…')).toBeNull()
  })

  it('opening a terminal while Start is picked shows the new terminal', async () => {
    await renderHome()
    const { terminal } = await import('../store/terminal')
    await act(() => terminal.openTab(''))
    fireEvent.click(screen.getByRole('tab', { name: 'Start' }))
    await act(() => terminal.openTab('claude'))
    expect(screen.getByRole('tab', { name: 'Start' }).getAttribute('aria-selected')).toBe('false')
    expect(screen.queryByText('New project…')).toBeNull()
  })
```

Si el texto de Start difiere ("New project…"), usar el que muestre `Start.tsx`.

- [ ] **Paso 2: correr.** `npm test -- --run views/Home` → FAIL (no hay tab Start).

- [ ] **Paso 3: implementar.**

`TerminalTabs.tsx`: nueva prop y el tab fijo al principio de `tabs-list`; un tab de terminal
solo está seleccionado si Start no lo está:

```tsx
export type StartTab = { on: boolean; onSelect(): void }

/** The tab bar above the terminal (Desk and Home). Home passes `start` for a fixed Start tab. */
export function TerminalTabs({ onClose, start }: { onClose(tab: TerminalTab): void; start?: StartTab }) {
  // ...
      <div className="tabs-list" role="tablist">
        {start && (
          <div className={start.on ? 'tabs-item start on' : 'tabs-item start'}>
            <button type="button" role="tab" aria-selected={start.on} onClick={start.onSelect}>
              Start
            </button>
          </div>
        )}
        {tabs.map((tab) => {
          const on = !start?.on && tab.id === activeId
          // className={on ? 'tabs-item on' : 'tabs-item'}, aria-selected={on}
        })}
```

`Desk.tsx`:

```tsx
export function Desk({ visible, start }: { visible: boolean; start?: StartTab }) {
  // ...
      {tabs.length === 0 ? (
        <Start />
      ) : (
        <>
          <TerminalTabs onClose={close.request} start={start} />
          {start?.on && <Start />}
          <div className="terminal-body" hidden={start?.on}>
            {tabs.map((tab) => (
              <TerminalView key={tab.id} tab={tab} visible={visible && !start?.on && tab.id === activeId} />
            ))}
          </div>
        </>
      )}
```

`Home.tsx` (el Start va dentro de Desk, debajo de la barra; `select` y `openTab` suben
`reveal`, que apaga Start):

```tsx
/** Home: Start with no project. Its terminals take the whole window as tabs; a fixed Start
 * tab (or Ctrl+`) shows Start without closing them, and picking or opening a terminal
 * shows it again. */
export function Home() {
  const count = useTerminal((s) => s.tabs.length)
  const reveal = useTerminal((s) => s.reveal)
  const [showStart, setShowStart] = useState(false)
  useEffect(() => setShowStart(false), [reveal])
  useEffect(() => { /* Ctrl+` toggles showStart, sin cambios */ }, [])
  return (
    <div className="home">
      <Desk visible start={{ on: count > 0 && showStart, onSelect: () => setShowStart(true) }} />
    </div>
  )
}
```

CSS: `.tabs-item.start > button { padding-inline: 10px; }` (sin `×`, el resto lo hereda de
`.tabs-item`).

- [ ] **Paso 4: correr.** `npm test -- --run views/Home views/Desk && npx tsc -b` → PASS.
  Verificar que el test existente de Ctrl+` en Home sigue verde.

- [ ] **Paso 5: commit.** `git commit -am "feat(frontend): tab Start fijo en Home (R4)"`

---

### Tarea 4: Connected en el sidebar de Desk

**Files:**
- Create: `frontend/src/shared/components/ConnectedList.tsx`,
  `frontend/src/shared/components/ConnectedList.test.tsx`
- Modify: `frontend/src/shared/components/Sidebar.tsx`, `frontend/src/index.css`

**Interfaces:**
- Produces: `ConnectedList()` sin props.

- [ ] **Paso 1: tests que fallan.** `ConnectedList.test.tsx`:

```tsx
import { act, fireEvent, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace } from '../../test/boot'
import { agent, at, task, user } from '../../test/builders'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

const users = [user('user-1', 'Fran'), user('user-2', 'Ana'), user('user-3', 'Bea'), user('user-4', 'Ciro')]

async function boot(overrides: Parameters<typeof bootWorkspace>[0] = {}) {
  return bootWorkspace({ users, ...overrides }, async () => {
    const { ConnectedList } = await import('./ConnectedList')
    return <ConnectedList />
  })
}

const section = () => within(screen.getByRole('region', { name: /^Connected/ }))
const online = (actorId: string, extra: object = {}) => ({ workspaceId: 'ws-1', actorId, actorKind: 'user' as const, state: 'active' as const, activity: 'Viewing Tasks', updatedAt: at, ...extra })

describe('ConnectedList', () => {
  beforeEach(() => localStorage.clear())

  it('is empty with nobody else online', async () => {
    await boot()
    expect(section().getByText('Nobody else online.')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Connected · 0' })).toBeTruthy()
  })

  it('lists other online people by name, never me, agents or offline people', async () => {
    const { client } = await boot({ agents: [agent('agent-1', 'Bot')] })
    await act(async () => {
      client.handlers!.onPresence([online('user-1'), online('user-3'), online('user-2'), { ...online('agent-1'), actorKind: 'agent' }])
    })
    const names = section().getAllByRole('button').map((b) => b.textContent)
    expect(names).toEqual([expect.stringMatching(/^Ana/), expect.stringMatching(/^Bea/)])
    expect(screen.getByRole('region', { name: 'Connected · 2' })).toBeTruthy()
  })

  it('shows the task someone works on, else their activity, and a missing task falls back', async () => {
    const { client } = await boot({ tasks: [task('task-12', { seq: 12, title: 'Login' })] })
    await act(async () => {
      client.handlers!.onPresence([
        online('user-2', { state: 'working', activity: 'Working on #12', currentTaskId: 'task-12' }),
        online('user-3', { state: 'working', activity: 'Working on #99', currentTaskId: 'task-gone' }),
      ])
    })
    expect(section().getByRole('button', { name: /Ana/ }).textContent).toContain('#12 Login')
    expect(section().getByRole('button', { name: /Bea/ }).textContent).toContain('Working on #99')
  })

  it('a row opens that person in Team', async () => {
    const booted = await boot()
    await act(async () => {
      booted.client.handlers!.onPresence([online('user-2')])
    })
    fireEvent.click(section().getByRole('button', { name: /Ana/ }))
    expect(booted.store.view).toBe('team')
    expect(booted.store.memberId).toBe('user-2')
  })
})
```

Ajustar a lo que devuelvan los builders: si `task()` no acepta `seq`/`title` así, mirar
`test/builders.ts:67` y usar sus campos; si `bootWorkspace` expone el store distinto de
`booted.store`, usar el mismo acceso que `Sidebar.test.tsx`.

- [ ] **Paso 2: correr.** `npm test -- --run ConnectedList` → FAIL (no existe el módulo).

- [ ] **Paso 3: implementar** `ConnectedList.tsx`:

```tsx
import { displayName } from '../../lib/names'
import { isOnline } from '../../lib/privacy'
import { useDomain } from '../../store/workspace'
import { SideSection } from './SideSection'
import { Presence } from './ui'

/** Desk sidebar: the other people online now and what they work on. A row opens them in
 * Team. */
export function ConnectedList() {
  const { workspace, index, currentUserId, openMember } = useDomain()
  const people = workspace.members
    .filter((m) => m.kind === 'human' && m.id !== currentUserId && isOnline(m.state))
    .sort((a, b) => displayName(a).localeCompare(displayName(b)))
  return (
    <SideSection id="desk-connected" title={`Connected · ${people.length}`}>
      {people.length === 0 && <p className="side-empty">Nobody else online.</p>}
      {people.map((m) => {
        const task = m.currentTaskId ? index.tasksById.get(m.currentTaskId) : undefined
        return (
          <div key={m.id} className="side-row">
            <button type="button" className="side-row-main connected-row" onClick={() => openMember(m.id)}>
              <Presence member={m} />
              <span className="connected-text">
                <b>{displayName(m)}</b>
                <span className="mute">{task ? `#${task.seq} ${task.title}` : m.activity}</span>
              </span>
            </button>
          </div>
        )
      })}
    </SideSection>
  )
}
```

`Sidebar.tsx`: `{view === 'terminal' && <ConnectedList />}` debajo de Search.

CSS:

```css
.connected-row { align-items: flex-start; gap: 8px; }
.connected-row .dot { margin-top: 6px; flex: none; }
.connected-text { display: flex; flex-direction: column; min-width: 0; }
.connected-text .mute { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
```

(verificar la clase real del punto en `Presence`, `ui.tsx:13`).

- [ ] **Paso 4: correr.** `npm test -- --run && npx tsc -b && npm run lint` → PASS.

- [ ] **Paso 5: commit.** `git add -A frontend && git commit -m "feat(frontend): Connected en
  el sidebar de Desk (R4)"`

---

### Tarea 5: Branches en el sidebar de Desk

**Files:**
- Create: `frontend/src/shared/components/RecentBranches.tsx`,
  `frontend/src/shared/components/RecentBranches.test.tsx`
- Modify: `frontend/src/client/types.ts` (tipo y `GitPort`), `frontend/src/client/bridgeClient.ts`
  (interfaz del api y `git.recentBranches`), `frontend/src/test/fakeClient.ts`,
  `frontend/src/shared/components/Sidebar.tsx`, `frontend/src/index.css`
- Test: `frontend/src/client/bridgeClient.test.ts` si lista los métodos del bridge

**Interfaces:**
- Consumes: `Bridge.GitRecentBranches(limit)` de la Tarea 1.
- Produces: `GitRecentBranch = { name: string; remote: boolean; current: boolean; author: string; committedAt: string }`;
  `client.git.recentBranches(limit: number): Promise<GitRecentBranch[]>`; `RecentBranches()` sin props.

- [ ] **Paso 1: cliente.**
  - `types.ts`, junto a `GitBranchRef`:
    `export type GitRecentBranch = { name: string; remote: boolean; current: boolean; author: string; committedAt: string }`
    y en `GitPort`, después de `allBranches`:
    `/** Up to limit branches, newest commit first; same set as allBranches. */ recentBranches(limit: number): Promise<GitRecentBranch[]>`.
  - `bridgeClient.ts`: en la interfaz del api `GitRecentBranches(limit: number): Promise<GitRecentBranch[]>`
    y en `git`: `recentBranches: (limit) => viaBridge(this.api.GitRecentBranches(limit)),`.
  - `fakeClient.ts`, en `git`:

```ts
    recentBranches: vi.fn(async (_limit: number): Promise<GitRecentBranch[]> => [
      { name: 'feature-login', remote: false, current: false, author: 'Ana', committedAt: '2026-01-01T00:00:00Z' },
      { name: 'main', remote: false, current: true, author: 'Fran', committedAt: '2025-12-31T00:00:00Z' },
    ]),
```

- [ ] **Paso 2: tests que fallan.** `RecentBranches.test.tsx`:

```tsx
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { bootWorkspace, freshClient } from '../../test/boot'
import { ApiError } from '../../client/types'

vi.mock('../../client', async () => (await import('../../test/fakeClient')).clientMockFactory())

async function boot(prepare?: (c: Awaited<ReturnType<typeof freshClient>>) => void) {
  const client = await freshClient()
  prepare?.(client)
  return bootWorkspace({}, async () => {
    const { RecentBranches } = await import('./RecentBranches')
    return <RecentBranches />
  }, { client })
}

const section = () => within(screen.getByRole('region', { name: 'Branches' }))

describe('RecentBranches', () => {
  beforeEach(() => localStorage.clear())

  it('lists the 5 newest branches in order with author and marks the current one', async () => {
    const { client } = await boot()
    await waitFor(() => expect(section().getAllByRole('button')).toHaveLength(2))
    expect(client.git.recentBranches).toHaveBeenCalledWith(5)
    const rows = section().getAllByRole('button')
    expect(rows[0].textContent).toContain('feature-login')
    expect(rows[0].textContent).toContain('Ana')
    expect(rows[1].getAttribute('aria-current')).toBe('true')
  })

  it('checks out another branch; the current one does nothing', async () => {
    const { client } = await boot()
    const row = await section().findByRole('button', { name: /feature-login/ })
    fireEvent.click(section().getByRole('button', { name: /main/ }))
    expect(client.git.checkout).not.toHaveBeenCalled()
    await act(async () => fireEvent.click(row))
    expect(client.git.checkout).toHaveBeenCalledWith('feature-login')
  })

  it('a refused checkout shows the git error under the section and keeps the list', async () => {
    const { client } = await boot((c) => {
      c.git.checkout.mockRejectedValueOnce(new ApiError('git_failed', 'error: Your local changes would be overwritten by checkout'))
    })
    await act(async () => fireEvent.click(await section().findByRole('button', { name: /feature-login/ })))
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('Your local changes would be overwritten')
    expect(section().getAllByRole('button', { name: /feature-login|main/ })).toHaveLength(2)
    expect(client.git.checkout).toHaveBeenCalledTimes(1)
  })

  it('is hidden without a linked folder or when the call fails', async () => {
    await boot((c) => c.git.folder.mockResolvedValue({ path: '', state: 'none', branch: '' }))
    await act(async () => {})
    expect(screen.queryByRole('region', { name: 'Branches' })).toBeNull()
  })

  it('is hidden when recentBranches fails', async () => {
    await boot((c) => c.git.recentBranches.mockRejectedValue(new Error('boom')))
    await act(async () => {})
    expect(screen.queryByRole('region', { name: 'Branches' })).toBeNull()
  })
})
```

Si `ApiError` tiene otra firma, construir el error como lo hacen los tests de
`SyncControls.test.tsx` / `ChangesPanel.test.tsx`.

- [ ] **Paso 3: correr.** `npm test -- --run RecentBranches` → FAIL (no existe el módulo).

- [ ] **Paso 4: implementar** `RecentBranches.tsx`:

```tsx
import { useEffect, useState } from 'react'
import { client } from '../../client'
import type { GitRecentBranch } from '../../client/types'
import { relativeTime } from '../../lib/names'
import { useGitActions } from '../../store/gitActions'
import { useDomain } from '../../store/workspace'
import { GitErrorBanner } from './GitErrorBanner'
import { SideSection } from './SideSection'

const LIMIT = 5

/** Desk sidebar: the branches with the newest commits. A row checks the branch out, the
 * same way as the Git panel's branch picker. Hidden without a linked clone. */
export function RecentBranches() {
  const { gitFolder, gitChanges } = useDomain()
  const git = useGitActions()
  const linked = gitFolder.status === 'ready' && gitFolder.folder.state === 'linked'
  const branch = linked ? gitFolder.folder.branch : ''
  const [rows, setRows] = useState<GitRecentBranch[] | null>(null)

  // gitChanges changes on focus and after every git action; a checkout changes the branch.
  useEffect(() => {
    if (!linked) {
      setRows(null)
      return
    }
    let live = true
    client.git.recentBranches(LIMIT).then(
      (list) => live && setRows(list),
      () => live && setRows(null),
    )
    return () => {
      live = false
    }
  }, [linked, branch, gitChanges])

  if (!rows || rows.length === 0) return null
  return (
    <SideSection id="desk-branches" title="Branches">
      {rows.map((b) => (
        <div key={b.name} className={b.current ? 'side-row on' : 'side-row'}>
          <button
            type="button"
            className="side-row-main branch-row"
            aria-current={b.current ? 'true' : undefined}
            disabled={git.busy !== null}
            onClick={() => {
              if (!b.current) void git.checkout(b.name)
            }}
          >
            <b>{b.name}</b>
            <span className="side-row-meta mute">
              {b.author} · {relativeTime(b.committedAt)}
            </span>
          </button>
        </div>
      ))}
      {git.error && <GitErrorBanner error={git.error} onDismiss={git.dismissError} onPull={() => void git.pull()} />}
    </SideSection>
  )
}
```

`Sidebar.tsx`: `{view === 'terminal' && (<><ConnectedList /><RecentBranches /></>)}`.

CSS: `.branch-row b { min-width: 0; }` y `.side-section-body .git-error { margin: 6px; }`.

- [ ] **Paso 5: correr.** `npm test -- --run && npx tsc -b && npm run lint` → PASS.

- [ ] **Paso 6: commit.** `git add -A frontend && git commit -m "feat(frontend): Branches en
  el sidebar de Desk (R4)"`

---

### Tarea 6: Overview como resumen de tareas

**Files:**
- Create: `frontend/src/lib/overview.ts`, `frontend/src/lib/overview.test.ts`
- Modify: `frontend/src/lib/due.ts` (`addDays`), `frontend/src/views/Overview.tsx`,
  `frontend/src/index.css` (borrar `.online*` y `.motion` si quedan sin uso)
- Test: `frontend/src/views/empty.test.tsx`

**Interfaces:**
- Produces: `addDays(date: string, days: number): string` en `lib/due`;
  `overviewSections(tasks: Task[], me: string, today?: string): { mine: Task[]; dueSoon: Task[]; inMotion: Task[] }`.

- [ ] **Paso 1: tests puros que fallan.** `lib/overview.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { addDays } from './due'
import { overviewSections } from './overview'
import type { Task } from '../types'

const t = (id: string, o: Partial<Task> = {}): Task =>
  ({ id, seq: Number(id), title: id, description: '', status: 'backlog', progress: 0, participantIds: [], priority: 'none', labelIds: [], updatedAt: '2026-01-01T00:00:00Z', files: [], checklist: [], conversation: [], activity: [], changes: [], tests: [], ...o }) as Task

const today = '2026-10-12'

describe('addDays', () => {
  it('crosses months and years', () => {
    expect(addDays('2026-10-30', 6)).toBe('2026-11-05')
    expect(addDays('2026-12-28', 6)).toBe('2027-01-03')
  })
})

describe('overviewSections', () => {
  it('My tasks: mine and open, by priority then number', () => {
    const tasks = [
      t('3', { participantIds: ['me'], priority: 'low' }),
      t('1', { participantIds: ['me'], priority: 'urgent' }),
      t('2', { participantIds: ['me'], priority: 'low' }),
      t('4', { participantIds: ['me'], status: 'completed', priority: 'urgent' }),
      t('5', { participantIds: ['other'], priority: 'urgent' }),
    ]
    expect(overviewSections(tasks, 'me', today).mine.map((x) => x.id)).toEqual(['1', '2', '3'])
  })

  it('Due soon: overdue and the next 7 days counting today, open only, by date', () => {
    const tasks = [
      t('1', { dueDate: '2026-10-18' }), // today + 6: in
      t('2', { dueDate: '2026-10-19' }), // today + 7: out
      t('3', { dueDate: '2026-10-12' }), // today: in
      t('4', { dueDate: '2026-10-01' }), // overdue: in
      t('5', { dueDate: '2026-10-01', status: 'completed' }), // done: out
      t('6'), // no date: out
    ]
    expect(overviewSections(tasks, 'me', today).dueSoon.map((x) => x.id)).toEqual(['4', '3', '1'])
  })

  it('In motion: in progress and review, newest update first; a task may be in every section', () => {
    const tasks = [
      t('1', { status: 'in_progress', updatedAt: '2026-10-01T00:00:00Z', participantIds: ['me'], dueDate: today }),
      t('2', { status: 'review', updatedAt: '2026-10-05T00:00:00Z' }),
      t('3', { status: 'backlog' }),
    ]
    const s = overviewSections(tasks, 'me', today)
    expect(s.inMotion.map((x) => x.id)).toEqual(['2', '1'])
    expect(s.mine.map((x) => x.id)).toEqual(['1'])
    expect(s.dueSoon.map((x) => x.id)).toEqual(['1'])
  })
})
```

- [ ] **Paso 2: correr.** `npm test -- --run lib/overview` → FAIL.

- [ ] **Paso 3: implementar.** En `lib/due.ts`:

```ts
/** date plus days, as YYYY-MM-DD; works in local time like todayLocal. */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number)
  return todayLocal(new Date(y, m - 1, d + days))
}
```

`lib/overview.ts`:

```ts
import type { Task } from '../types'
import { addDays, todayLocal } from './due'
import { priorityRank } from './priority'

/** Days ahead that count as due soon, today included. */
const DUE_WINDOW = 7

/** Overview's three lenses on the tasks. A task can be in more than one. */
export function overviewSections(tasks: Task[], me: string, today = todayLocal()) {
  const open = tasks.filter((t) => t.status !== 'completed')
  const last = addDays(today, DUE_WINDOW - 1)
  const mine = open
    .filter((t) => t.participantIds.includes(me))
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.seq - b.seq)
  const dueSoon = open
    .filter((t) => t.dueDate && t.dueDate <= last)
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!) || a.seq - b.seq)
  const inMotion = tasks
    .filter((t) => t.status === 'in_progress' || t.status === 'review')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return { mine, dueSoon, inMotion }
}
```

- [ ] **Paso 4: correr.** `npm test -- --run lib/overview` → PASS.

- [ ] **Paso 5: test de la vista que falla.** En `views/empty.test.tsx` reemplazar los tres
  tests de Overview por:

```tsx
  it('Overview shows the header and the three empty sections, and no presence cards', async () => {
    await bootWorkspace({ users: [user('user-1'), user('user-2', 'Ana')] }, overview)
    expect(screen.getByRole('heading', { name: 'Workspace' })).toBeTruthy()
    expect(screen.getByText('0 online · 0 in motion')).toBeTruthy()
    expect(screen.getByText('No open tasks assigned to you.')).toBeTruthy()
    expect(screen.getByText('Nothing due this week.')).toBeTruthy()
    expect(screen.getByText('No tasks in motion.')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Online now' })).toBeNull()
    expect(screen.queryByText('Ana')).toBeNull()
  })

  it('Overview rows open the task', async () => {
    const booted = await bootWorkspace(
      { tasks: [task('task-1', { status: 'in_progress', title: 'Login' })] },
      overview,
    )
    const motion = screen.getByRole('heading', { name: 'In motion' }).closest('section')!
    fireEvent.click(within(motion).getByRole('button', { name: /Login/ }))
    expect(booted.store.taskId).toBe('task-1')
  })
```

(`task` de `test/builders`; si arma el `Task` de dominio con otros nombres de campo,
adaptar. El conteo "online" cuenta a todos los `isOnline`, como hoy; sin presencia es 0.)

- [ ] **Paso 6: implementar** `views/Overview.tsx`:

```tsx
import { isOnline } from '../lib/privacy'
import { overviewSections } from '../lib/overview'
import { useDomain } from '../store/workspace'
import { TaskRow } from '../shared/components/TaskRow'
import type { Task } from '../types'

/** Overview: what I have, what is due and what is moving, as task rows. */
export function Overview() {
  const { workspace, currentUserId, openTask } = useDomain()
  const { mine, dueSoon, inMotion } = overviewSections(workspace.tasks, currentUserId)
  const online = workspace.members.filter((m) => isOnline(m.state)).length
  const section = (title: string, rows: Task[], empty: string) => (
    <section className="overview-section">
      <h2>{title}</h2>
      {rows.length === 0 && <div className="empty">{empty}</div>}
      {rows.map((t) => (
        <TaskRow key={t.id} task={t} onOpen={openTask} />
      ))}
    </section>
  )
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>{workspace.name}</h1>
          <p>
            {online} online · {inMotion.length} in motion
          </p>
        </div>
        <span className="mute">{workspace.branch}</span>
      </div>
      {section('My tasks', mine, 'No open tasks assigned to you.')}
      {section('Due soon', dueSoon, 'Nothing due this week.')}
      {section('In motion', inMotion, 'No tasks in motion.')}
    </div>
  )
}
```

`views.test.ts` exige que las vistas solo compongan: si se queja del helper `section`
interno, moverlo a `shared/components/OverviewSection.tsx` como componente
`OverviewSection({ title, rows, empty })` y usarlo desde la vista.

CSS: `.overview-section { margin-top: 24px; }` y `.overview-section h2` con el mismo estilo
que los títulos de sección de Tasks; borrar `.online`, `.online-grid`, `.online-card*` y
`.motion` si `grep` confirma que nadie más los usa.

- [ ] **Paso 7: correr.** `npm test -- --run && npx tsc -b && npm run lint` → PASS. Revisar
  `layout.test.tsx:157` (sonda de renders de Overview): debe seguir verde.

- [ ] **Paso 8: commit.** `git add -A frontend && git commit -m "feat(frontend): Overview con
  My tasks, Due soon e In motion (R4)"`

---

### Tarea 7: Team como chat

**Files:**
- Create: `frontend/src/lib/chatGroups.ts`, `frontend/src/lib/chatGroups.test.ts`,
  `frontend/src/shared/components/TeamHeader.tsx`
- Modify: `frontend/src/shared/components/Conversation.tsx`,
  `frontend/src/shared/components/MemberSession.tsx`,
  `frontend/src/shared/components/Channels.tsx`, `frontend/src/shared/components/TeamList.tsx`,
  `frontend/src/index.css`
- Test: `frontend/src/views/Team.test.tsx`, `frontend/src/shared/components/Sidebar.test.tsx:118`,
  `frontend/src/shared/components/Conversation.test.tsx`

**Interfaces:**
- Produces: `startsGroup(prev: Message | undefined, msg: Message): boolean`;
  `TeamHeader(props: { member: Member } | { channel: Channel; onMembers?: () => void })`.

- [ ] **Paso 1: test puro que falla.** `lib/chatGroups.test.ts`:

```ts
import { describe, expect, it } from 'vitest'
import { startsGroup } from './chatGroups'

const m = (authorId: string, at: string) => ({ id: at, authorId, body: '', at })

describe('startsGroup', () => {
  it('starts with the first message, a new author or a 5 minute gap', () => {
    expect(startsGroup(undefined, m('a', '2026-10-12T10:00:00Z'))).toBe(true)
    expect(startsGroup(m('a', '2026-10-12T10:00:00Z'), m('a', '2026-10-12T10:04:59Z'))).toBe(false)
    expect(startsGroup(m('a', '2026-10-12T10:00:00Z'), m('a', '2026-10-12T10:05:00Z'))).toBe(true)
    expect(startsGroup(m('a', '2026-10-12T10:00:00Z'), m('b', '2026-10-12T10:00:10Z'))).toBe(true)
  })

  it('A, B, A within 5 minutes are three groups', () => {
    const msgs = [m('a', '2026-10-12T10:00:00Z'), m('b', '2026-10-12T10:00:10Z'), m('a', '2026-10-12T10:00:20Z')]
    expect(msgs.map((x, i) => startsGroup(msgs[i - 1], x))).toEqual([true, true, true])
  })
})
```

- [ ] **Paso 2: correr.** `npm test -- --run lib/chatGroups` → FAIL.

- [ ] **Paso 3: implementar** `lib/chatGroups.ts`:

```ts
import type { Message } from '../types'

const GROUP_GAP_MS = 5 * 60_000

/** Whether msg opens a new group (name and time shown): first message, another author, or
 * 5 minutes or more after the previous one. */
export function startsGroup(prev: Message | undefined, msg: Message): boolean {
  if (!prev || prev.authorId !== msg.authorId) return true
  return Date.parse(msg.at) - Date.parse(prev.at) >= GROUP_GAP_MS
}
```

Correr → PASS.

- [ ] **Paso 4: tests de la vista que fallan.** En `views/Team.test.tsx`:
  - El test "agents show no pause, stop or resume controls" pasa a esperar que no esté
    "Agent runs arrive in phase 6." y que no haya composer
    (`screen.queryByRole('textbox', { name: /Message/ })` es `null`).
  - Agregar:

```tsx
  it('a person shows a one-line header with what they work on, linked to the task', async () => {
    const { client, store } = await bootWorkspace(
      { users: [user('user-1', 'Fran'), user('user-2', 'Ana')], tasks: [task('task-12', { seq: 12, title: 'Login' })] },
      team,
      { memberId: 'user-2' },
    )
    act(() =>
      client.handlers?.onPresence([
        { workspaceId: 'ws-1', actorId: 'user-2', actorKind: 'user', state: 'working', activity: 'Working on #12', currentTaskId: 'task-12', updatedAt: '2026-10-01T00:00:00Z' },
      ]),
    )
    const head = await screen.findByRole('banner', { name: 'Ana' })
    expect(head.textContent).toContain('working')
    fireEvent.click(within(head).getByRole('button', { name: 'working on #12 Login' }))
    expect(store.taskId).toBe('task-12')
    expect(screen.queryByText('Now')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open task' })).toBeNull()
  })

  it('my own entry shows only the header', async () => {
    await bootWorkspace({ users: [user('user-1', 'Fran')] }, team, { memberId: 'user-1' })
    expect(screen.getByRole('banner', { name: 'Fran' })).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: /Message/ })).toBeNull()
  })

  it('a channel shows "# title · N members"', async () => {
    const GENERAL = 'thread-general-ws-1'
    const general = { ...thread(GENERAL, 'project'), title: 'General', visibility: 'team' as const }
    const ctx = await bootWorkspace({ users: [user('user-1', 'Ana'), user('user-2', 'Beto')], threads: [general] }, team)
    await act(async () => ctx.store.openChannel(GENERAL))
    expect(screen.getByRole('banner', { name: 'General' }).textContent).toContain('# General· 2 members')
  })
```

(importar `thread`, `task`, `fireEvent` y `within` donde falten. El texto exacto depende de
los espacios entre `<b>` y `<span>`: si `textContent` da `# General· 2 members`, el test
queda así; si el implementador agrega un espacio explícito, ajustar el test al render real
y mantener el formato visible "# General · 2 members".)

  - `Channels.test.tsx`: "lists General above People and opens it" ya no busca el heading
    `level: 1` ni "2 people": pasa a `screen.getByRole('banner', { name: 'General' })` con
    "2 members".

  - `Sidebar.test.tsx:118`: el test pasa a "Team lists Groups and People" y espera
    `[/^Groups/, /^People/]`, sin `'Agents'`.
  - `Conversation.test.tsx`: agregar un test que manda tres mensajes de la misma persona
    dentro de 5 minutos y uno de otra, y verifica que el nombre del primero aparece una vez
    (`getAllByText('Ana')` largo 1 dentro de la lista) y que el de la otra persona aparece.

- [ ] **Paso 5: correr.** `npm test -- --run views/Team shared/components/Sidebar
  shared/components/Conversation` → FAIL.

- [ ] **Paso 6: implementar.**

`TeamHeader.tsx`:

```tsx
import { displayName } from '../../lib/names'
import { useDomain } from '../../store/workspace'
import type { Channel, Member } from '../../types'
import { Presence } from './ui'

type Props = { member: Member } | { channel: Channel; onMembers?: () => void }

/** Team's one-line bar: the person (state and the task they work on) or the group. */
export function TeamHeader(props: Props) {
  const { index, openTask } = useDomain()
  if ('channel' in props) {
    const { channel, onMembers } = props
    const n = channel.participantIds.length
    return (
      <header className="team-head" aria-label={channel.title}>
        <b># {channel.title}</b>
        <span className="mute">· {n === 1 ? '1 member' : `${n} members`}</span>
        {onMembers && (
          <button className="btn" type="button" onClick={onMembers}>
            Members
          </button>
        )}
      </header>
    )
  }
  const { member } = props
  const task = member.currentTaskId ? index.tasksById.get(member.currentTaskId) : undefined
  return (
    <header className="team-head" aria-label={displayName(member)}>
      <Presence member={member} />
      <b>{displayName(member)}</b>
      <span className="mute">· {member.state}</span>
      {task && (
        <>
          <span className="mute">·</span>
          <button className="linkish" type="button" onClick={() => openTask(task.id)}>
            working on #{task.seq} {task.title}
          </button>
        </>
      )}
    </header>
  )
}
```

`<header>` dentro de `<main>` no es `banner` implícito en todos los entornos: si
`getByRole('banner')` no lo encuentra en jsdom, ponerle `role="banner"` explícito o cambiar
los tests a `getByRole('region', …)` con `<section aria-label>`; elegir uno y usarlo en los
tres tests.

`MemberSession.tsx` queda:

```tsx
/** One person in Team: the header and the one-to-one chat with them. */
export function MemberSession({ member }: { member: Member }) {
  const { dispatch, chats, currentUserId } = useWorkspace()
  const canChat = member.kind === 'human' && member.id !== currentUserId
  // (direct, directIds, messages y sendDirect sin cambios)
  return (
    <div className="session">
      <TeamHeader member={member} />
      {canChat && (
        <Conversation /* mismas props que hoy */ />
      )}
    </div>
  )
}
```

Borrar los imports que quedan sin uso (`memberCaption`, `Avatar`, `Bar`, `openTask`,
`openFile`, `index`).

`Channels.tsx`: reemplazar el bloque `channel-head` por
`<TeamHeader channel={channel} onMembers={channel.kind === 'group' ? () => setMembersOpen(true) : undefined} />`.

`TeamList.tsx`: borrar `agents`, el `<h2>Agents</h2>`, sus filas y el vacío
"No agents yet."; actualizar el comentario de `.team-side` en CSS ("groups and people").

`Conversation.tsx`:
  - Borrar `<h2>Messages</h2>`.
  - En `render`, pasar `first={startsGroup(messages[i - 1], messages[i])}` a `ChatMessage`.
  - `ChatMessage` recibe `first: boolean`; con `first` igual que hoy; sin `first`,
    `<article className="chat-msg cont">` con una celda vacía en lugar del `Avatar` y sin
    `<b>` ni `<time>` (el botón Edit y la edición siguen igual).

CSS:

```css
.team-center { display: flex; flex-direction: column; min-height: 100%; }
.team-center .session { display: flex; flex-direction: column; flex: 1; padding: 0 32px; }
.team-head {
  position: sticky; top: 0; z-index: 2;
  display: flex; align-items: center; gap: 8px;
  padding: 12px 0; border-bottom: 1px solid var(--line);
  background: var(--bg); white-space: nowrap; overflow: hidden;
}
.team-head .btn { margin-left: auto; }
.team-head .linkish { overflow: hidden; text-overflow: ellipsis; }
.direct-chat { display: flex; flex-direction: column; flex: 1; margin-top: 0; border-top: 0; padding-top: 0; }
.direct-thread { flex: 1; margin: 12px 0 0; }
.direct-thread .vrow { padding-bottom: 4px; }
.direct-chat .composer { position: sticky; bottom: 0; background: var(--bg); padding-bottom: 16px; }
.chat-msg { margin-top: 12px; }
.chat-msg.cont { margin-top: 0; }
```

Borrar `.session .facts*` y `.channel-head*` si `grep` confirma que nadie más los usa. Ver
el color de fondo real de `main` en `index.css` (`--bg` u otro token) y usar ese.

- [ ] **Paso 7: correr.** `npm test -- --run && npx tsc -b && npm run lint` → PASS. Revisar
  que las sondas de render del composer (`views/Team.tsx` re-exporta
  `composerRenderCount`) sigan verdes.

- [ ] **Paso 8: commit.** `git add -A frontend && git commit -m "feat(frontend): Team como
  chat con barra de una línea, sin Agents ni bloque de datos (R4)"`

---

### Tarea 8: PENDIENTES, verificación completa y relanzar

**Files:**
- Modify: `docs/PENDIENTES.md`

- [ ] **Paso 1: PENDIENTES.** Marcar `R4 · Team, Overview, Home` como hecho con referencia a
  la spec (una línea: sidebar de Desk con Connected y Branches, solo tabs, Overview de
  tareas, Team como chat, tab Start en Home). Agregar ítems nuevos:
  - Worktrees al estilo Orca: listar, crear y abrir terminales en worktrees propios.
  - Branches: `•••` por rama, borrar ramas, crear rama desde la sección.
  - Notificación cuando alguien se conecta.
  Quitar el menor del R1 "en Home sin proyecto, Ctrl+` es la única forma de volver a Inicio"
  (lo resuelve el tab Start).

- [ ] **Paso 2: verificación completa.**
  - `cd desktop && go test ./...`
  - `cd frontend && npm test -- --run && npx tsc -b && npm run lint && npm run build`
  Todo verde; si algo falla, arreglarlo en la tarea que corresponda antes de seguir.

- [ ] **Paso 3: commit.** `git commit -am "docs: R4 en PENDIENTES (R4)"`

- [ ] **Paso 4: relanzar.** Desktop: `desktop/scripts/build-frontend.sh`, frenar el desktop
  que corre y lanzar `go run ./cmd/teamup` desde `desktop/` en background
  (`run_in_background`, `timeout: 7200000`). El server y Postgres siguen arriba; el server
  no cambió.
