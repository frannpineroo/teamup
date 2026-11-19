# AGENTS.md

Guidance for coding agents (Claude Code, Codex, Cursor, Grok, etc.) working in this repo.

## Methodology

Every feature is implemented with **Subagent-Driven Development** (mandatory):
a fresh implementer per corte, then a fresh reviewer against the spec. The
controller does not implement the corte and does not add work outside the
plan. Follow [`.superpowers/AGENTS.md`](.superpowers/AGENTS.md) on every branch.

Walk the plan with `superpowers:executing-plans`. Do not use event-driven or
parallel subagents. Close a feature with
`superpowers:finishing-a-development-branch` when asked. gstack, caveman and
the rest of Superpowers stay available as listed there.

## Specs are normative

`shared/api.md` and `shared/entities.md` are the source of truth for the API, the sync
protocol and the entity model. Implement them as written.

- Do not write replacement specs or "normative" documents of your own. If the spec is
  wrong or incomplete, change it in the same PR as the code and call the change out.
- Server, desktop and frontend mirror `shared/entities.md` and must not drift from it.

## Local database (Postgres)

Development Postgres runs in Docker, defined in `compose.yaml`.

| Setting   | Value                                              |
| --------- | -------------------------------------------------- |
| Host      | `127.0.0.1` (loopback only)                        |
| Port      | **`5433`** (not 5432)                              |
| Database  | `teamup`                                           |
| User      | `teamup`                                           |
| Password  | `POSTGRES_PASSWORD` in `.env` (gitignored)         |
| Container | `teamup-pg` (image `postgres:16`)                  |
| Mailpit   | `teamup-mailpit`: SMTP `127.0.0.1:1025`, inbox `http://127.0.0.1:8025` |

**Why 5433:** the development machine also runs a Homebrew Postgres on `localhost:5432`.
Anything connecting to 5432 reaches that server instead of the project database and fails with
`database "teamup" does not exist`. Always use port `5433`, and prefer `127.0.0.1` over
`localhost` so the connection does not resolve to IPv6 `::1`.

```bash
docker compose up -d --wait                                # start (waits for the healthcheck)
docker compose exec postgres psql -U teamup -d teamup      # psql shell inside the container
open http://127.0.0.1:8025                                 # Mailpit: sign-in codes and invitations
docker compose down                                        # stop; data is kept in the named volume
```

### First-time setup on a new machine

```bash
cp .env.example .env    # fill in every empty value; each line says how to generate it
git config core.hooksPath .githooks
docker compose up -d --wait
```

`POSTGRES_PASSWORD` is applied only when the volume is first created. Changing it later in
`.env` does not change the database password: run `ALTER USER teamup PASSWORD '...'` in psql,
or recreate the volume with `docker compose down -v` (deletes all data).

## Server

The Go API lives in `server/`. Without `TEAMUP_DB_URL` it runs on the in-memory store, which
starts empty; with it, it applies pending migrations on start. Nothing is ever seeded
automatically.

```bash
cd server
go run ./cmd/server                 # in-memory store on :8788
set -a; source ../.env; set +a      # then, to use Postgres:
go run ./cmd/server
go run ./cmd/seed -owner <email>    # after first sign-in: org + workspace you own, idempotent
go test ./...                       # set TEAMUP_TEST_DB_URL to include the Postgres tests
```

- `store.Store` has two implementations, `memstore` and `pgstore`. A change to one needs the
  same change in the other, and both must pass `internal/store/storetest`.
- Schema changes go in a new file under `server/migrations/` and in `shared/entities.md`, in
  the same PR. Never edit a migration that has already been merged.
- With `TEAMUP_DB_URL` set, the server refuses to start without `TEAMUP_JWT_SECRET`,
  `TEAMUP_ENCRYPTION_KEY`, `TEAMUP_SMTP_HOST` and `TEAMUP_SMTP_FROM` (Mailpit in development).
  Without SMTP (memstore) emails, sign-in codes included, are written to the server log.

## Desktop

The Wails app lives in `desktop/`. It talks to the server on `TEAMUP_SERVER_URL` (default
`http://localhost:8788`), so start the server first.

```bash
desktop/scripts/build-frontend.sh   # builds frontend/ into the embed target
cd desktop
go run ./cmd/teamup                 # needs the server on TEAMUP_SERVER_URL
go test ./...
```

- Local data lives in `<UserConfigDir>/teamup/teamup.db` (SQLite: snapshot, oplog tail, outbox, push cursors, `assignment_cursor` and `unseen_assignments` (tasks assigned to you, read from every project's ops), `device_worktrees` (name and task of each worktree; `git worktree list` is the source of truth), `summaries_cache` (the last
  `GET /summaries` response per project), and `device_workspaces`: each project's
  clone path and `last_opened_at`, which orders Recent on Home).
- Worktrees live next to the clone, in `<repo>.worktrees/<name>`. The worktree selected in the Desk
  sidebar is the git context **for that project**: every `Git*` bridge call reads it, whether it has tabs or not.
  Each project retains its own selected worktree, terminal layouts and active tab.
- Switching projects or going Home keeps every terminal and project sync running. xterm instances
  retain output while their project is hidden. Leaving/deleting a project closes only its terminals;
  sign-out confirms the live tabs across all projects and closes them all.
- Sessions in the right panel reads Claude Code's `~/.claude/projects` and Codex's `~/.codex/sessions`
  through the desktop-only `agentSessions` index. These files are read only and their contents are
  never sent to the server. Resuming a session opens in its workspace, even when another is active.
- File search lists the selected worktree's tracked and untracked files with `git ls-files -z --cached --others --exclude-standard`, respects `.gitignore`, skips deleted files, and caps results at 20,000 paths.
- Settings › Editor chooses Visual Studio Code or Cursor, stored locally in `teamup.editor`; the default is the first installed editor in that order. Launch Services detects installation with `open -Ra` and opens both the selected worktree folder and file with `open -a`, without depending on optional editor CLIs on `PATH`.
- Task prompts for agent CLIs are written to `<UserConfigDir>/teamup/context/` (`0600`) and
  deleted when their terminal tab ends.
- The refresh token lives only in the OS keychain, under service `teamup` (account = server
  base URL); the access token is kept in memory.

## Installed copy for daily use

`scripts/local/install.sh` installs a separate copy for daily use on this Mac, so real work
never shares data with development:

| | Development | Installed copy |
| --- | --- | --- |
| App | `go run ./cmd/teamup` | `/Applications/teamup.app` |
| Server | `:8788`, started by hand | `127.0.0.1:8787`, launchd `dev.teamup.local.server` |
| Database | `teamup` | `teamup_local` (same container) |
| Local data | `<UserConfigDir>/teamup` | `<UserConfigDir>/teamup-local` |

- Run the script again to update the installed copy to the current code (quit the app first).
- Daily `pg_dump` at 12:30 into `~/Documents/teamup-backups` (newest 14 kept), launchd
  `dev.teamup.local.backup`. Restore with `scripts/local/restore.sh <dump>`.
- Logs in `~/Library/Logs/teamup-local/`. Sign-in codes arrive in Mailpit.
- macOS notifications exist only here: the Wails service needs a bundle (ad hoc signed by the
  script) and fails the start under `go run`, where only the alerts inside teamup show. To try
  them: `open -a teamup --env TEAMUP_NOTIFY_TEST=1`.
- The GitHub and Google OAuth apps call back to `http://localhost:8787`, so that address
  belongs to the installed copy, which is the one that signs in with them. Development runs on
  `:8788` and signs in by email.
- Docker Desktop must start at login (Settings → General) for the server to come up.

## Secrets

- Never commit `.env` or any real password, token, OAuth secret or key. `.gitignore` excludes
  `.env` and `.env.*`; only `.env.example`, with empty or placeholder values, is tracked.
- Never copy the value of `POSTGRES_PASSWORD`, `TEAMUP_DB_URL` or any other secret into code,
  docs, tests, commit messages or logs. Refer to the variable name instead.
- New configuration: add the variable name with a placeholder to `.env.example` and the real
  value to `.env`.
- Keep the Postgres port bound to `127.0.0.1` in `compose.yaml`. A bare `"5433:5432"` publishes
  it on every network interface.
- `.githooks/pre-commit` blocks commits that stage an env file or contain a value from `.env`.
  Do not bypass it with `--no-verify`.
