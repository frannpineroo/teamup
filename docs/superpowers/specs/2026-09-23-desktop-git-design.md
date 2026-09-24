# Desktop Git and workspace folder (fase 3b)

Feature spec for the second half of fase 3: the desktop app links each workspace to a local
clone of its repository and the Project view reads real files from it.
[`shared/api.md`](../../../shared/api.md) and [`shared/entities.md`](../../../shared/entities.md)
stay normative; this document binds how `desktop/` and `frontend/` implement the Git part of
the local-first contract. Fase 3a is [`docs/specs/desktop-local-first.md`](../../specs/desktop-local-first.md).

## Goal

After this feature, a user opens Project in the desktop app, links the workspace to their
local repository once (by cloning it or by picking a folder that already holds a clone),
and sees the repository's real tree, file contents, uncommitted changes and current branch.
The link survives a restart and never leaves the device.

Success: clone a real repository (a private one if available), restart the app and find the
same folder linked, edit a file in an external editor, return to teamup and see the file
marked as modified with its diff.

## Product decisions (from the design session, 2026-09-23)

- **The product is desktop only.** There is no web version of the workspace. The browser
  client (`HttpClient`) stays as development tooling; its Git methods answer that Project is
  available in the desktop app.
- **Each user links their own clone.** The repository URL is typed by the user in their
  desktop app and is not stored on the server. Who can push or edit is managed by the
  repository owner on GitHub, not by teamup. No backend change.
- **Cloning uses the system `git`.** teamup never asks for, sees or stores Git
  credentials: it runs `git clone` with whatever the user already configured (macOS
  Keychain, SSH keys and agent, `gh auth login`). Reading the repository keeps using go-git
  (`desktop/internal/gitsvc`).
- **Project is read only.** Switching branches, pull, commit and push move to fase 6, where
  agents need them.

## Current state

Exists:

- `desktop/internal/gitsvc` (about 1150 lines, no tests): `Open`, `Tree` (honours
  `.gitignore`), `FileContent` (binary placeholder, 1 MiB cap with `Truncated`), `Diff`,
  `Status`, `Branches`, `CurrentBranch`, `Head`, `Log`, path containment
  (`ErrPathOutsideRepo`).
- `desktop/internal/bridge`: `GitTree`, `GitFile`, `GitDiff`, `GitStatus`, `GitBranches`,
  `GitHead`, `OpenWorkspace`, `PickWorkspaceFolder` all return `not_found` "available in
  fase 3b".
- `frontend/src/client/bridgeClient.ts` and `types.ts`: `GitPort` (`tree`, `file`, `diff`,
  `status`, `branches`, `head`); the store loads the tree, files and diffs; `Project.tsx`
  renders them with loading and error states.
- `shared/entities.md` defines `device_workspaces` (local SQLite only). The local store has
  no such table yet (schema version 3).

Missing: the table, cloning, folder linking, the bridge methods, the link screen, status
marks, the branch in the header and refresh.

## Scope

**In:**

- `desktop/internal/gitsvc`: tests for the existing reads; `Clone` and `IsRepo`
- `desktop/internal/localstore`: `device_workspaces` table and its methods
- `desktop/internal/bridge`: folder methods and real `Git*` methods on the linked clone
- `frontend`: `GitPort` extension, link screen, status marks, branch, Refresh, refresh on
  window focus
- `shared/api.md`: the extended `GitPort` and the bridge's Git error codes

**Out:**

- Git write actions (switch branch, pull, commit, push): fase 6
- Agent notes, Accept / Reject on files: fase 6
- Project in the browser; server-side Git
- Watching the file system. Refresh happens on window focus and on demand.
- Choosing which remote or branch to clone; cloning uses the remote's default branch.

Known limit: go-git computes status by hashing the working copy, which can take seconds on
very large repositories. Acceptable for 3b; if it hurts, fase 6 can switch status to the
system `git`.

## Design

### User flow

**No folder linked** (first time on this device for this workspace): Project shows a
"Link this workspace to your local repository" screen instead of the tree, with two paths.

- **Clone a repository:** a field for the URL and a "Choose where to clone…" button that
  opens the system folder picker. teamup clones into `<chosen folder>/<repo name>`, where
  the name comes from the URL's last segment without `.git`. While cloning it shows
  "Cloning…". On failure it shows git's own message and lets the user retry. If the
  destination exists and is not empty, it says so and does not clone.
- **Use an existing folder:** opens the picker. If the folder is not inside a git work
  tree, it says "That folder is not a git repository" and does not link it.
- If `git` is not installed, the clone path says "Install Git to clone from teamup"; the
  existing-folder path keeps working.

**Folder linked:**

- Tree of the working copy, honouring `.gitignore`, with a mark next to each changed file:
  `M` modified, `A` added (staged new or untracked). Marks compare the working copy with
  HEAD, whether or not the change is staged.
- Files deleted since HEAD are not on disk, so they are listed under "Deleted" below the
  tree with a `D` mark. Selecting one shows only its diff.
- Selecting a file shows its contents and its diff against HEAD.
- The header shows the current branch (or the short HEAD hash when detached), a Refresh
  button and "Change folder", which returns to the link screen. Linking another folder
  replaces the previous link.
- When the window regains focus, the tree, the status and the open file reload.
- If the linked folder no longer exists, Project returns to the link screen with "The
  linked folder is missing".

### Local store

Schema version 4 adds `device_workspaces` exactly as `shared/entities.md` defines it:
`device_id`, `workspace_id`, `local_path`, `last_indexed_at`, primary key `(device_id,
workspace_id)`. `last_indexed_at` stays null: nothing indexes yet.

Methods on the store interface (both implementations if there is more than one):

- `WorkspaceFolder(ctx, workspaceID) (path string, ok bool, err error)`
- `SetWorkspaceFolder(ctx, workspaceID, path string) error` (insert or replace)

The device id is the store's own device row.

### gitsvc

- `IsRepo(path string) (root string, err error)`: returns the work tree root for any
  directory inside a clone, `ErrNotRepo` otherwise.
- `Clone(ctx, url, parentDir string) (path string, err error)`:
  - Derives the directory name from the URL (`https://github.com/org/app.git`,
    `git@github.com:org/app.git` and `/local/path/app` all give `app`); an empty name is
    `ErrInvalidURL`.
  - Refuses a destination that exists and is not empty (`ErrDestinationExists`).
  - Runs `git clone -- <url> <dest>` with `GIT_TERMINAL_PROMPT=0` and
    `GIT_SSH_COMMAND="ssh -o BatchMode=yes"`, so a missing credential fails at once
    instead of waiting for a prompt no one can answer. The SSH agent and credential
    helpers still work. If the user already set `GIT_SSH_COMMAND` or `core.sshCommand`,
    theirs wins.
  - No `git` on `PATH`: `ErrGitMissing`.
  - Failure: `ErrCloneFailed` wrapping git's last stderr line. If teamup created the
    destination directory, it removes it. It never removes a directory that existed
    before.
  - Honours `ctx` cancellation.
- `Status` gains `Changes []Change` (`{path, kind}`, `kind` is `modified`, `added` or
  `deleted`), one entry per path that differs from HEAD in the index or the working copy,
  sorted by path. `Staged`, `Unstaged` and `Untracked` stay as they are.
- No other change to the read methods beyond what their tests find.

### Bridge

The `Git*` methods carry no workspace id. The bridge uses the **active workspace**: the one
the frontend last requested a snapshot for. The app shows one workspace at a time.

For the active workspace the bridge keeps an open `gitsvc.Service`, opened lazily from the
stored folder and replaced when the link changes.

| Method | Behaviour |
| --- | --- |
| `WorkspaceFolder()` | `{ path, state, branch }`: `state` is `none`, `linked` or `missing` (stored path no longer exists or is no longer a repository); `branch` is the current branch, the short HEAD hash when detached, `""` unless linked |
| `PickWorkspaceFolder()` | native folder dialog; the chosen path, or `""` when cancelled |
| `OpenWorkspace(path)` | `IsRepo`, store the root, open it; returns the new `WorkspaceFolder()` |
| `CloneWorkspace(url, parentDir)` | `Clone`, then as `OpenWorkspace` |
| `GitTree`, `GitFile`, `GitDiff`, `GitStatus`, `GitBranches`, `GitHead` | read the linked clone |

Bridge error codes for these methods:

| Code | When |
| --- | --- |
| `not_linked` | a `Git*` read with no linked folder, or a missing one |
| `not_a_repo` | `OpenWorkspace` on a folder outside any work tree |
| `git_missing` | `CloneWorkspace` with no `git` on `PATH` |
| `destination_exists` | clone destination exists and is not empty |
| `clone_failed` | git failed; the message is git's |
| `bad_request` | invalid URL, path outside the repository |
| `not_found` | file or ref not found |

The folder dialog is injected into the bridge as a function so tests run without a window.

### Frontend

`GitPort` gains:

```ts
type WorkspaceFolder = { path: string; state: 'none' | 'linked' | 'missing'; branch: string }

folder(): Promise<WorkspaceFolder>
pickFolder(): Promise<string>          // '' when cancelled
link(path: string): Promise<WorkspaceFolder>
clone(url: string, parentDir: string): Promise<WorkspaceFolder>
```

`GitStatus` gains `changes: { path: string; kind: 'modified' | 'added' | 'deleted' }[]`.

`BridgeClient` maps them to `WorkspaceFolder`, `PickWorkspaceFolder`, `OpenWorkspace` and
`CloneWorkspace`. `HttpClient`'s Git methods reject with "Project is available in the
desktop app".

Store:

- Loads `folder()` after boot. The tree, status and branch load only when the state is
  `linked`.
- `reloadGit()` reloads folder state, tree, status, branch and the open file; it runs on
  Refresh and on the window's `focus` event.
- A `not_linked` error from any read sets the folder state to `missing`.

`Project.tsx`: the link screen, the header (branch, Refresh, Change folder), the `M`/`A`
marks and the "Deleted" list. The agent-note block stays as is (fase 6).

### Specs to change in the same corte

`shared/api.md`, "Local-first client contract": the extended `GitPort` and `GitStatus`,
that Git is desktop-only, and the bridge error codes above.

## Testing

- `gitsvc` (Go, temporary repositories built in the test): tree with `.gitignore`,
  contents (text, binary, truncated), diff, status with `changes` (modified, staged new,
  untracked, deleted), branches, HEAD, path containment;
  `IsRepo`; `Clone` from a local bare repository used as the remote (no network), busy
  destination, invalid URL, failure cleanup that keeps a pre-existing directory.
- `localstore`: migration to version 4 from an existing version 3 database, read and
  replace a folder.
- `bridge`: folder states (`none`, `linked`, `missing`), `OpenWorkspace` on a repository
  and on a plain folder, `CloneWorkspace` from a local bare repository, `Git*` reads on the
  linked clone and `not_linked` without one, cancelled picker.
- Frontend (vitest): link screen (clone, existing folder, cancelled picker, each error),
  missing folder, marks, the Deleted list, branch in the header, reload on window focus.
- Manual check (user): clone a real repository, private if available; restart and see the
  same folder; edit a file outside teamup, focus the app, see `M` and the diff; rename the
  folder and see the missing-folder screen.

## Cortes

1. `gitsvc`: tests for the existing reads; `IsRepo`, `Clone`.
2. `localstore`: `device_workspaces`.
3. `bridge`: folder methods, real `Git*`, error codes; `shared/api.md`.
4. Frontend: `GitPort`, store folder state, link screen.
5. Frontend: status marks, branch, Refresh, reload on focus.
6. Close: `docs/ROADMAP.md` (3b done; Git write actions listed under fase 6),
   `docs/specs/desktop-local-first.md` pointer to this spec.

## Done when

- Every corte is committed on `fase-3b-git` and its tests pass.
- `go test ./...` passes in `desktop/`; `npx tsc -b` and `npm test` pass in `frontend/`.
- The manual check passed.
- No bridge method answers "available in fase 3b".
