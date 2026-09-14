# Pendientes

> Para el mapa de fases (qué hay, orden recomendado, dependencias entre fases, convención de
> rama + doc por fase) ver **`docs/ROADMAP.md`**. Este archivo es solo lo táctico de corto
> plazo: urgencias, decisiones sueltas sin resolver y comandos de referencia. El desglose de
> tareas por fase vive en `docs/ROADMAP.md` y, cuando cada fase arranca, en
> `docs/phases/fase-N-slug.md`.

Estado al 2026-09-14. Contexto: un agente de Cursor (Grok) implementó las "fases 0–2" en la
rama `cursor/full-stack-implementation-be09` (PR #2) sin ver las specs reales, que no estaban
subidas. Las specs se subieron a `main` y las fases 1 y 2 de la rama se rehicieron según
`shared/api.md` y `shared/entities.md`.

| Qué | Dónde |
| --- | --- |
| Specs, `AGENTS.md`, seguridad local | `main` @ `01bbf57` |
| Fases 1 y 2 rehechas | rama `cursor/full-stack-implementation-be09` @ `0daee51` (commits `2af05af`, `a3f9e4a`, `0daee51`) |
| Base de fase 0 (client port) y fase 3 (gitsvc) traída | rama `cursor/full-stack-implementation-be09` @ `f0117b4` |
| Fase 0 (cliente de frontend) rehecha y terminada | rama `cursor/full-stack-implementation-be09`, ver `docs/phases/fase-0-frontend-cliente.md` |
| CI verde | https://github.com/frannpineroo/teamup/actions/runs/34558212603 |

---

## 1. Urgente

- [ ] **Actualizar título y descripción del PR #2.** Deberían reflejar que fases 1, 2 y 0 están
      hechas (no fase 3 — esa todavía no arrancó, y depende de fase 4 según `ROADMAP.md`).

## 2. Decisiones para revisar

Tomadas durante la reescritura; la spec no las fija o las cambié.

- [ ] **Cambio en la spec:** `entities.md` ahora incluye `actor_kind` en la tabla `oplog`
      (el `Op` de `api.md` lo tiene y la tabla no).
- [ ] **Integraciones del seed:** solo `github`, `linear` y `slack`, que son los `kind`
      permitidos por la spec. El mock del frontend también tiene `codex` y `claude`.
      Decidir si se amplía la spec o se ajusta el mock.
- [ ] **Plazos:** refresh token 30 días (deslizante), invitación 7 días.
- [ ] **Vinculación de cuentas por email verificado:** si alguien entra con GitHub o Google y el
      email coincide con un usuario existente, se vincula a ese usuario.
- [ ] **`POST /v1/auth/dev-login`:** fuera de la spec. Se mantuvo porque `httpClient.ts` lo usa.
      Solo existe con store en memoria y sin OAuth configurado. Decidir si se documenta en
      `api.md` o se elimina.
- [ ] **Reuso de refresh token tras logout** también revoca la cadena del dispositivo.
- [ ] **Revocación con retraso:** un access token sigue valiendo hasta 15 min después de revocar
      la sesión, y el claim `orgs` puede quedar desactualizado ese tiempo (por diseño del `sid`,
      sin lectura de DB por request).
- [ ] **Creación de workspaces:** no hay endpoint en la spec; hoy solo los crea el seed.

## 3. Limpieza local (resuelta 2026-09-14)

Se hizo la limpieza que este archivo pedía antes de hacer checkout de la rama:
`desktop/internal/gitsvc`, `frontend/src/client/` y `frontend/src/domain/` se respaldaron en
la rama `wip/local-preserve-2026-09-14` (commit `ab26674`) y luego se restauraron sobre
`cursor/full-stack-implementation-be09` (commit `f0117b4`). El `server/` sin trackear que
había en `main` se borró (era un subconjunto desactualizado de la rama). `main` quedó
resincronizado con `origin/main` más el commit de `.gitignore` para `.gocache/`, `.probe/` y
`.vite/`.

## Referencia rápida

```bash
# Postgres local (127.0.0.1:5433; ver AGENTS.md)
docker compose up -d --wait

# Server con Postgres (en la rama)
set -a; source .env; set +a
cd server
go run ./cmd/server          # migra al arrancar
go run ./cmd/seed            # datos de demo, idempotente
go run ./cmd/migrate status

# Server sin base (memoria + dev-login)
cd server && env -u TEAMUP_DB_URL -u TEAMUP_JWT_SECRET -u TEAMUP_ENCRYPTION_KEY go run ./cmd/server

# Tests (TEAMUP_TEST_DB_URL en .env incluye los de Postgres)
cd server && go test -race ./...
```

`.env` local (gitignored) ya tiene `POSTGRES_PASSWORD`, `TEAMUP_DB_URL`, `TEAMUP_JWT_SECRET`,
`TEAMUP_ENCRYPTION_KEY` y `TEAMUP_TEST_DB_URL`.
