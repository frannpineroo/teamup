# AGENTS.md

Guidance for coding agents (Claude Code, Codex, Cursor, Grok, etc.) working in this repo.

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

**Why 5433:** the development machine also runs a Homebrew Postgres on `localhost:5432`.
Anything connecting to 5432 reaches that server instead of the project database and fails with
`database "teamup" does not exist`. Always use port `5433`, and prefer `127.0.0.1` over
`localhost` so the connection does not resolve to IPv6 `::1`.

```bash
docker compose up -d --wait                                # start (waits for the healthcheck)
docker compose exec postgres psql -U teamup -d teamup      # psql shell inside the container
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
