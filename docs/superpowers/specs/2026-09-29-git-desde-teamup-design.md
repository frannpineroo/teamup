# Git desde teamup (fase 6b)

Spec de feature para cambiar de rama, traer y subir cambios y hacer commits desde la vista
Project de la app de escritorio, sin salir a la terminal.
[`shared/api.md`](../../../shared/api.md) y
[`shared/entities.md`](../../../shared/entities.md) siguen siendo normativos; este documento
fija qué hace la feature, qué cambia en esas specs y cómo sabemos que está terminada.

## Contexto

- **Project es de solo lectura.** Desde la fase 3b, Project lee el clon real con go-git:
  árbol, contenido de archivos, diffs contra HEAD, estado del working tree y rama actual.
  Cambiar de rama, pull, commit y push quedaron para la fase 6.
- **El clonado usa el `git` del sistema.** teamup nunca pide, ve ni guarda credenciales: git
  usa lo que la persona ya configuró (Keychain, SSH y su agente, `gh auth login`).
  `gitsvc.Clone` ya resuelve un `git` que funciona aunque la app se abra desde el Finder
  (`findGit`) y lo corre sin preguntas interactivas (`cloneEnv`).
- **Hay terminal.** Desde la fase 6a, cada persona tiene una terminal embebida con su agente.
  Lo que esta fase no cubre (conflictos, rebase, stash) se resuelve ahí.
- **Fase 6 dividida.** 6a terminal (hecha), 6b esta, 6c presencia de trabajo.

## Objetivo

Al terminar, una persona con su carpeta vinculada puede, desde Project:

- ver en qué rama está y cuántos commits tiene por subir y por bajar;
- cambiar a otra rama local o a una rama remota de un compañero, o crear una nueva;
- traer los cambios del remoto cuando solo el remoto avanzó;
- elegir qué archivos cambiados entran en un commit, escribir el mensaje y hacerlo;
- subir sus commits, o publicar una rama nueva.

Cuando algo no se puede hacer de forma segura desde la UI (ramas separadas, conflictos,
un hook que falla), teamup muestra el mensaje de git y ofrece abrir la terminal. Nunca deja
el repo en un estado a medias.

## Alcance

Adentro:

- Escrituras de git en `desktop/internal/gitsvc` con el `git` del sistema.
- Métodos del bridge y del `GitPort` del frontend.
- Selector de ramas, indicador de sincronización, Pull, Push/Publish y panel de cambios con
  commit por archivos en Project.
- Los cambios de `shared/api.md` y `shared/entities.md` que describe este documento.

Afuera:

- Que el equipo vea los push en Activity y el Overview. Candidato para la 6c.
- Elegir partes de un archivo (hunks), stash, merge, rebase y resolver conflictos: terminal.
- Borrar o renombrar ramas; remotos que no sean `origin`.
- Crear pull requests en GitHub.
- Enlazar ramas con tareas (`tasks.branch` no se toca).
- `amend`, deshacer commits, descartar cambios de un archivo.
- La UI de agentes vieja (nota del agente con "Review changes", "Accept", "Reject").
- Cualquier cambio en el server.

## Reglas generales

- Toda escritura corre con el `git` del sistema; go-git queda solo para leer. Así se
  respetan credenciales, hooks, firma de commits, `user.name`/`user.email` y
  `.gitattributes`, igual que en la terminal.
- git nunca pregunta nada: `GIT_TERMINAL_PROMPT=0` y SSH en modo batch salvo que la persona
  haya elegido su propio comando de SSH (lo mismo que hoy hace el clonado).
- Nunca se arma un comando de shell. Cada valor (rama, mensaje, rutas) es un argumento
  separado de `exec`, y las rutas van después de `--`.
- Las escrituras sobre un mismo repo corren de a una (un mutex por `Service`) y cada una
  termina invalidando la caché de lectura.
- Los mensajes de git se muestran solo en la UI local; no van al server, al oplog ni a logs.
- Los textos de la interfaz van en inglés, como el resto de la app.

## Desktop (`gitsvc`)

Archivo nuevo `desktop/internal/gitsvc/write.go` con métodos sobre `*Service`. Todos corren
`git -C <root>` con el entorno de `cloneEnv`, que pasa a llamarse `gitEnv` y lo comparten el
clonado y las escrituras.

| Método | Comando | Timeout |
| --- | --- | --- |
| `Sync(ctx) (SyncState, error)` | `git rev-parse --abbrev-ref --symbolic-full-name @{u}` y `git rev-list --left-right --count HEAD...@{u}` | 10 s |
| `Fetch(ctx) error` | `git fetch --prune origin` | 2 min |
| `AllBranches(ctx) ([]BranchRef, error)` | `git for-each-ref --format=... refs/heads refs/remotes/origin` | 10 s |
| `Checkout(ctx, name) error` | local: `git switch <name>`; remota `origin/<x>`: `git switch --track origin/<x>` | 30 s |
| `CreateBranch(ctx, name) error` | `git switch -c <name>` | 30 s |
| `Pull(ctx) error` | `git pull --ff-only` | 2 min |
| `Commit(ctx, paths, message) error` | `git add -A -- <paths…>`, luego `git commit -m <message> -- <paths…>` | 2 min |
| `Push(ctx) error` | con upstream: `git push`; sin upstream: `git push -u origin <rama actual>` | 2 min |

- `SyncState`: `Upstream string` (`origin/main`, o vacío si la rama no sigue a ninguna),
  `Ahead int`, `Behind int`, `Detached bool`, `HasRemote bool` (existe `origin`).
  Sin upstream, `Ahead` y `Behind` son 0. Un repo sin commits responde sin upstream y sin
  error.
- `BranchRef`: `Name string`, `Remote bool`, `Current bool`. Las remotas se listan como
  `origin/<x>`; se omiten `origin/HEAD` y las remotas que ya tienen una rama local con el
  mismo nombre `<x>`. Orden: la actual primero, después locales y remotas por nombre.
- **Commit por archivos.** `git commit -- <paths>` toma solo esos archivos, aunque haya otros
  en stage de antes. El `git add -A` previo hace falta para archivos nuevos y borrados.
  Las rutas pasan por `resolve` (solo verifica que queden dentro del repo; un archivo
  borrado es válido). Si alguna sale del repo, el commit se rechaza entero. Lista vacía o
  mensaje vacío (tras recortar espacios): `ErrNothingToCommit` y `ErrInvalidMessage`
  respectivamente, sin correr git.
- **Nombres de rama.** `CreateBranch` valida con `git check-ref-format --branch <name>`, que
  también rechaza nombres que empiezan con `-`. `Checkout` solo acepta nombres que
  `AllBranches` devolvería (existen como `refs/heads/<name>` o `refs/remotes/origin/<x>`).
- **Push sin remoto** o **con HEAD desprendido**: `ErrNoUpstreamTarget`, sin correr git.
  **Pull** en esos casos o sin upstream: lo mismo.

Errores nuevos (el mensaje es siempre la última línea no vacía que imprimió git):

| Error | Cuándo |
| --- | --- |
| `ErrDiverged` | `pull --ff-only` falla porque las ramas se separaron (`Not possible to fast-forward` / `diverging branches`) |
| `ErrPushRejected` | el remoto rechaza el push por no ser avance rápido (`[rejected]`, `non-fast-forward`, `fetch first`) |
| `ErrNothingToCommit` | no hay archivos elegidos, o git responde `nothing to commit` |
| `ErrInvalidMessage` | mensaje vacío |
| `ErrInvalidBranch` | nombre de rama inválido o inexistente |
| `ErrNoUpstreamTarget` | pull o push sin `origin`, sin upstream (pull) o con HEAD desprendido |
| `GitError{Op, Message}` | cualquier otro fallo de git: hook, autenticación, cambios que chocan al cambiar de rama, falta de identidad |

## Bridge

Métodos nuevos, sumados a `shell.Methods`:

| Método | Devuelve |
| --- | --- |
| `GitSync()` | `{ upstream, ahead, behind, detached, hasRemote }` |
| `GitFetch()` | nada |
| `GitAllBranches()` | `[{ name, remote, current }]` |
| `GitCheckout(name)` | `WorkspaceFolder` (con la rama nueva) |
| `GitCreateBranch(name)` | `WorkspaceFolder` |
| `GitPull()` | nada |
| `GitCommit(pathsJson, message)` | nada |
| `GitPush()` | nada |

`gitError` suma estos códigos:

| Código | Error de `gitsvc` | Mensaje |
| --- | --- | --- |
| `diverged` | `ErrDiverged` | el de git |
| `push_rejected` | `ErrPushRejected` | el de git |
| `nothing_to_commit` | `ErrNothingToCommit` | `nothing to commit` |
| `bad_request` | `ErrInvalidMessage` | `the commit message is empty` |
| `invalid_branch` | `ErrInvalidBranch` | `that is not a valid branch name` |
| `no_upstream` | `ErrNoUpstreamTarget` | `this branch has nowhere to pull from or push to` |
| `git_failed` | `GitError` | el de git |

Sin carpeta vinculada, todos responden `not_linked` como las lecturas.

## Frontend

### Puerto

En `frontend/src/client/types.ts`:

```ts
export type GitSync = { upstream: string; ahead: number; behind: number; detached: boolean; hasRemote: boolean }
export type GitBranchRef = { name: string; remote: boolean; current: boolean }

// GitPort suma:
sync(): Promise<GitSync>
fetch(): Promise<void>
allBranches(): Promise<GitBranchRef[]>
checkout(name: string): Promise<WorkspaceFolder>
createBranch(name: string): Promise<WorkspaceFolder>
pull(): Promise<void>
commit(paths: string[], message: string): Promise<void>
push(): Promise<void>
```

`BridgeClient.git` los implementa con `viaBridge`; `FakeClient.git` los suma como `vi.fn`.

### Estado

Hook nuevo `useGitActions()` en `frontend/src/store/gitActions.ts`, fuera de
`workspace.tsx`:

- `sync: GitSync | null`, cargado al montar Project y después de cada acción.
- `busy: 'pull' | 'push' | 'commit' | 'checkout' | 'fetch' | null`. Mientras no es `null`,
  todos los controles de git están deshabilitados.
- `error: { code: string; message: string } | null`, de la última acción que falló; se
  limpia al empezar otra acción o al cerrar el banner.
- Acciones `pull()`, `push()`, `commit(paths, message)`, `checkout(name)`,
  `createBranch(name)`. Si salen bien: `reloadGit()` (el que ya existe), recargar `sync` y un
  toast: `Pulled from origin/main`, `Pushed to origin/main`, `Published feature-x`,
  `Committed 3 files` (`1 file` en singular), `Switched to feature-x`.

### Cabecera de Project

- **`BranchPicker.tsx`** reemplaza el `<span className="branch">`. Botón con la rama actual
  (o `Detached at abc1234`) que abre un menú:
  1. Campo `Filter branches`.
  2. Ramas locales; la actual marcada.
  3. Ramas remotas en gris con la etiqueta `remote`.
  4. `New branch…`: muestra un input con placeholder `Branch name` y crea la rama con Enter.
  Al abrir el menú hace `fetch()` y después `allBranches()`. Si el fetch falla, igual lista
  lo que hay y muestra arriba `Could not reach origin; showing what is known locally`.
  Escape cierra.
- **`SyncControls.tsx`**, al lado de Refresh:
  - Indicador `↑2 ↓1`; `No upstream` sin upstream; `No remote` sin `origin`.
  - **Pull**: deshabilitado si no hay upstream, si `behind` es 0 o con HEAD desprendido.
  - **Push**: deshabilitado si no hay `origin`, con HEAD desprendido, o si hay upstream y
    `ahead` es 0. Sin upstream dice **Publish**.
  - Los botones deshabilitados explican por qué en su `title`.

### Panel de cambios

**`ChangesPanel.tsx`**, sección `Changes (N)` arriba del árbol, plegable, visible solo si
hay cambios:

- Una fila por archivo de `gitChanges`: checkbox (todos marcados al aparecer), tipo `M`,
  `A` o `D` y ruta. Tocar la ruta abre el diff en el panel de código que ya existe.
- `Select all` / `Select none`.
- Textarea `Commit message` y botón `Commit N files` (`Commit 1 file`), deshabilitado sin
  mensaje o sin archivos marcados. ⌘Enter en el textarea hace commit.
- Mientras corre: `Committing…`. Si sale bien, el mensaje se limpia; la lista se refresca
  con `reloadGit()`.
- Un archivo que aparece después de cargar la lista entra marcado; uno que desaparece sale
  de la selección.

### Errores

Banner en Project con el mensaje de git y una ayuda según el código:

| Código | Ayuda | Botón |
| --- | --- | --- |
| `diverged` | `Your branch and its upstream have diverged. Resolve it in the terminal.` | `Open terminal` |
| `push_rejected` | `The remote has commits you do not have. Pull first.` | `Pull` |
| `git_failed` | (solo el mensaje de git) | `Open terminal` |
| otros | (solo el mensaje) | — |

`Open terminal` abre el panel de la 6a (`terminal.setMode('open')`); si no hay pestañas,
abre una con Shell. Todo lo nuevo se muestra solo con la carpeta en estado `linked`.

## Casos borde

- HEAD desprendido: selector `Detached at <hash corto>`; Pull y Push/Publish deshabilitados;
  Commit funciona.
- Sin `origin`: `No remote`; Pull y Push deshabilitados; el selector no intenta fetch.
- Repo sin commits: sin upstream, sin error; el primer commit funciona.
- Archivos borrados, rutas con espacios o acentos, archivos nuevos dentro de carpetas
  nuevas: entran en el commit.
- Hooks lentos: hasta 2 minutos, con `Committing…`.
- Sin `git`: `git_missing`, como el clonado.
- Sin `user.name`/`user.email`: `git_failed` con el mensaje de git.
- Cambios que chocan al cambiar de rama: git se niega, `git_failed` con su mensaje, nada se
  pierde.
- Cerrar la app durante un push: el contexto se cancela y `git` recibe la señal.

## Cambios en las specs normativas

- `shared/api.md`: `GitPort` suma los ocho métodos y los tipos `GitSync` y `GitBranchRef`,
  con las reglas de "Reglas generales" (git del sistema, sin preguntas, pull solo avance
  rápido, push sin upstream publica en `origin`, commit solo de los archivos elegidos y con
  hooks). La lista de códigos del bridge suma `diverged`, `push_rejected`,
  `nothing_to_commit`, `invalid_branch`, `no_upstream` y `git_failed`.
- `shared/entities.md`: `GitSync` y `GitBranchRef` se suman a "Not persisted".
- Sin tablas nuevas, sin migraciones, sin cambios en el server.

## Docs

- `docs/ROADMAP.md`: fila de la 6b a ✅; en la sección de la fase 6, la 6c anota como
  candidato que los push aparezcan en Activity y el Overview.
- `docs/PENDIENTES.md`: anotar lo que quedó afuera y conviene retomar (pull requests desde
  teamup, enlazar ramas con tareas, descartar cambios de un archivo).

## Pruebas

Tests de `gitsvc` con repos reales en carpetas temporales: un remoto bare local
(`git init --bare`) y dos clones, sin red. Casos:

- `Sync`: sin upstream, con upstream al día, `ahead`, `behind`, detached, sin `origin`, repo
  sin commits.
- `AllBranches`: locales, remotas, omite `origin/HEAD` y remotas con local del mismo nombre,
  orden.
- `Checkout` local y de remota (crea la que sigue); nombre inexistente o inválido.
- `CreateBranch`: válida; inválida (`-x`, `a..b`, vacía).
- `Pull`: avance rápido; ramas separadas (`ErrDiverged`, el repo queda igual); sin upstream.
- `Commit`: subconjunto de archivos (el resto queda sin commitear); archivo nuevo en carpeta
  nueva; borrado; ruta con espacios y acentos; ruta fuera del repo; mensaje vacío; nada que
  commitear; hook `pre-commit` que falla (`GitError` con su mensaje y sin commit).
- `Push`: con upstream; sin upstream (publica y deja upstream); rechazado
  (`ErrPushRejected`); sin `origin`; detached.

Bridge: métodos nuevos contra un repo temporal, mapeo de cada código de error, `not_linked`.

Frontend:

- `BridgeClient.git` pasa los métodos nuevos.
- `useGitActions`: `busy`, toast y recarga al terminar bien; `error` al fallar.
- `BranchPicker`: fetch al abrir, orden y filtro, remotas, `New branch…`, aviso si el fetch
  falla, detached.
- `SyncControls`: indicador y estados deshabilitados en cada caso (sin upstream, sin remoto,
  detached, al día); `Publish`.
- `ChangesPanel`: todos marcados, desmarcar, `Commit N files` con los elegidos, ⌘Enter,
  deshabilitado sin mensaje, archivo que aparece o desaparece.
- Banner: cada código con su ayuda y botón; `Open terminal` abre la terminal.

## Terminado cuando

Verificado en la desktop real, en macOS, contra un repo de GitHub:

1. El selector muestra ramas locales y remotas (tras el fetch). Elegir una remota crea la
   local que la sigue y cambia a ella; `New branch…` crea una y cambia a ella.
2. Con cambios hechos (por ejemplo por un agente en la terminal), `Changes` los lista;
   desmarcar uno y commitear deja ese archivo sin commitear y `git log` muestra el commit.
3. Push sube los commits y `↑N` vuelve a 0; en una rama nueva, Publish crea el upstream.
4. Con un commit nuevo en el remoto, Pull lo trae y `↓N` vuelve a 0; con ramas separadas
   aparece el aviso con `Open terminal` y el repo queda intacto.
5. Un hook `pre-commit` que falla muestra su mensaje y no crea el commit.
6. HEAD desprendido y repo sin remoto se ven bien y no rompen nada.
7. `go test ./...` en `desktop` y los tests del frontend pasan.
