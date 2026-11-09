# QA antes de main

El workflow CI ejecuta frontend, desktop y server en PR, push a `main` y merge queue.
`Main QA gate` solo pasa cuando los tres jobs pasan: no acepta fallos, cancelaciones ni skips.
No hay un despliegue automático configurado aquí.

Los checks compartidos están en `scripts/qa/check-main.sh`:

- `frontend`: instalación desde lockfile, build con TypeScript, lint, regresiones QA y suite.
- `desktop`: instalación del frontend, embed, formato Go, vet, QA del índice y suite con race.
- `server`: formato Go, vet y suite con race. Los tests de Postgres requieren
  `TEAMUP_TEST_DB_URL`; CI ya proporciona una base efímera. No se carga `.env` automáticamente.
- `all`: los tres, utilizado por el hook local.

## Antes de subir a main

La configuración documentada del repositorio (`git config core.hooksPath .githooks`) activa
`pre-push`. Solo los destinos `refs/heads/main` se validan; también cubre `git push HEAD:main`.
El hook crea un worktree temporal del commit enviado, corre `check-main.sh all`, rechaza el
push si falla y limpia el checkout. El checker limpia las variables Git heredadas por el hook para que sus pruebas operen en el
checkout temporal. El working tree original y sus cambios locales se conservan.
Una rama de trabajo no dispara estas suites.

`test-main-gate.sh` comprueba el contrato del hook con un repositorio y runner sintéticos:
ignora otras ramas y borrados, prueba el SHA enviado en vez de HEAD, conserva cambios locales,
rechaza errores y limpia el worktree. CI lo ejecuta antes de los checks frontend.

Las regresiones del review son activas; algunas describen defectos todavía abiertos. No se
silencian ni se marcan como esperadas. Ver `docs/reviews/2026-11-09-varios-proyectos-qa.md`.
No se ejecutaron localmente durante su incorporación.

GitHub respondió 403 al consultar protección de main en este repositorio privado. El workflow
por sí solo no impide un merge remoto: para ello, `Main QA gate` debe ser obligatorio en la
protección de rama/ruleset cuando la cuenta lo permita. El hook no sustituye esa regla remota
ni protege clones que no lo habilitaron. No se modificaron permisos ni se publicaron cambios.
