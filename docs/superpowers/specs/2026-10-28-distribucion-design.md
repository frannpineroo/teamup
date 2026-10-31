# Distribución

> **Estado: borrador en pausa (2026-10-28).** Se retoma en diciembre de 2026. Antes de
> planificar hay que resolver dos cosas que decide Francisco:
> 1. **Nombre definitivo.** "Junto" es provisorio y no lo termina de convencer. El nombre fija
>    el dominio, el bundle ID y todo el renombre. Con otro nombre, este spec se ajusta
>    reemplazando "Junto"/`junto`.
> 2. **Cuentas.** Hoy no hay ninguna: dominio, Apple Developer, Railway, Resend, Sentry,
>    Cloudflare R2 ni Better Stack (ver [Pendientes fuera del código](#pendientes-fuera-del-código)).
>
> Mientras tanto se hace **Endurecimiento** primero; el orden original se invirtió.

Spec de la fase "Distribución". Su objetivo es que un amigo dev con Mac instale la app desde un
link y trabaje con Francisco en un proyecto real, contra un server en producción. Esta fase:

- renombra el producto de **teamup** a **Junto**, en todo (visible, local e interno);
- pone el server en producción (Railway + Postgres, dominio propio, email real, OAuth real);
- hace backups cada hora fuera de Railway, con restauración probada;
- firma y notariza la app de macOS y la publica con un release automático por tag;
- agrega actualización automática en segundo plano;
- bloquea las versiones viejas que el server ya no acepta, hasta que se actualicen;
- reporta errores y caídas automáticamente.

Toca el server, el desktop (bridge, auth, sync), el frontend, `compose.yaml`, el CI y los dos
specs normativos. El apartado [Cambios en los specs normativos](#cambios-en-los-specs-normativos)
dice exactamente qué cambia. No hay migración de schema.

Endurecimiento se hace antes que esta fase (ver [Fuera de alcance](#fuera-de-alcance)). El amigo
no se invita hasta cerrar las dos.

## Contexto

Estado comprobado en el código el 2026-10-28:

- **Nombre.** "teamup" aparece en ~860 lugares: `server/` (59 archivos), `desktop/` (44),
  `frontend/` (30), `docs/` (41), `shared/` (2) y la raíz (`README.md`, `AGENTS.md`,
  `compose.yaml`, `.env.example`, `.githooks/pre-commit:17`, `.github/workflows/ci.yml`).
  Categorías:
  - Módulos Go: `github.com/frannpineroo/teamup/server` (`server/go.mod:1`) y
    `github.com/frannpineroo/teamup/desktop` (`desktop/go.mod:1`), más todos los imports.
  - Variables `TEAMUP_*`: `server/internal/config/config.go:67-126` (ADDR, DB_URL,
    GITHUB/GOOGLE_CLIENT_ID/SECRET, PUBLIC_URL, JWT_SECRET, ENCRYPTION_KEY, SMTP_*,
    CORS_ORIGINS), `TEAMUP_SERVER_URL` (`desktop/cmd/teamup/main.go:44`),
    `TEAMUP_TEST_DB_URL` (tests y `ci.yml`). Secreto de desarrollo literal
    `teamup-dev-insecure-jwt-secret...` en `config.go:19`.
  - Keychain: `const keychainService = "teamup"` (`desktop/internal/auth/keychain.go:19`).
  - Datos locales: `filepath.Join(configDir, "teamup")` y `teamup.db`
    (`desktop/cmd/teamup/main.go:53,57`); prompts en `teamup/context`
    (`desktop/internal/bridge/terminal.go:120`).
  - Docker: `compose.yaml` (`name: teamup`, `teamup-pg`, `teamup-mailpit`, usuario y base
    `teamup`, healthcheck); `.env.example:9`.
  - Identidad de la app: `Name: "teamup"`, `Description`, título de ventana y de diálogo
    (`desktop/cmd/teamup/main.go:88-89,131,145`); nombre de dispositivo "teamup desktop"
    (`desktop/internal/localstore/sqlite.go:127`). La carpeta del binario es `desktop/cmd/teamup`.
  - Bridge: global `window.teamup` (`desktop/internal/shell/bridgeshim.go:40`,
    `frontend/src/client/bridgeClient.ts:131,137,175-176`), eventos `teamup:ops|presence|typing|status`
    (`desktop/internal/syncsvc/workspace.go:20-23`, `bridgeClient.ts:315-323`), ruta
    `/teamup-bridge.js` (`desktop/internal/shell/shell.go:13`), marcador `__teamup__`
    (`desktop/internal/agentcli/agentcli.go:49`).
  - UI: `<title>` (`frontend/index.html:7`), "Sign in to teamup" (`SignIn.tsx:157`),
    `LinkRepo.tsx:8`, `frontend/src/client/index.ts:12`, página de cierre del PKCE
    (`desktop/internal/auth/pkce.go:108`), logo `t` en `.boot-logo`
    (`BootScreen.tsx:18,26`, `index.css:3945`), `frontend/public/favicon.svg`.
  - Claves de `localStorage` `teamup.*` (`theme.ts:3`, `taskQuery.ts:20`, `sidebarPref.ts:5-6`,
    `panelPref.ts:4`, `rightPanelPref.ts:4`, `paneSizes.ts:10`, `recentTasks.ts:1`,
    `schemaLayout.ts:69`).
  - Títulos de `shared/api.md:1` y `shared/entities.md:1`; `TEAMUP_CORS_ORIGINS` en `api.md`
    (sección WebSocket) y `TEAMUP_ENCRYPTION_KEY` en `entities.md:69`.
  - Remoto: `https://github.com/frannpineroo/teamup.git` (repo **privado**).
- **Versión.** No existe ninguna versión de la app: ni constante ni `ldflags`. El desktop no
  manda versión ni `User-Agent`. `shared/api.md` no habla de compatibilidad.
- **Empaquetado.** Wails v3 `v3.0.0-beta.17` (`desktop/go.mod:10`). No hay `wails.json`,
  `build/`, `Info.plist`, bundle ID, íconos, entitlements, firma ni updater. El único script es
  `desktop/scripts/build-frontend.sh`, que compila `frontend/` y lo copia a
  `desktop/cmd/teamup/dist` (`//go:embed all:dist`). El CLI `wails3` no está instalado en esta
  máquina.
- **CI.** Solo `.github/workflows/ci.yml`, con los jobs `frontend` (tsc, lint, test) y `server`
  (gofmt, vet, `go test -race` con un servicio `postgres:16`). No hay job de desktop ni de
  release.
- **Server.** Toda la configuración entra por variables de entorno (`config.go:65-128`). Escucha
  en `TEAMUP_ADDR` (`:8787` por defecto) y no lee `PORT`. Tiene `GET /health`
  (`server/internal/api/server.go:117-119`) y aplica las migraciones al arrancar
  (`server/cmd/server/main.go:100-115`). El shutdown es ordenado (SIGTERM, 10 s). Loguea con
  `slog` a stderr. Las URLs de callback de OAuth se arman con `TEAMUP_PUBLIC_URL`
  (`server.go:97,101`). Con `TEAMUP_DB_URL` puesto exige `JWT_SECRET` (≥ 32 bytes),
  `ENCRYPTION_KEY` y `SMTP_HOST`. No hay Dockerfile.
- **Errores.** El server tiene un middleware `recoverer` que loguea el stack y responde 500
  (`middleware.go:82-95`). El desktop no recupera panics ni reporta nada. El frontend no tiene
  `ErrorBoundary`, `window.onerror` ni `unhandledrejection`: un error de render deja la ventana
  en blanco.
- **Server URL del desktop.** `defaultServerURL = "http://localhost:8787"`
  (`desktop/cmd/teamup/main.go:30`), sobrescribible con `TEAMUP_SERVER_URL`.
- **Avisos.** El frontend ya tiene toasts con `.notifications` / `.notification`
  (`index.css:1736-1780`).
- **Roadmap.** `docs/ROADMAP.md:39` lista "Endurecimiento" sin empezar. No menciona
  distribución, firma, actualización ni backups. `docs/PENDIENTES.md:253-257` tiene el outbox
  con lotes no atómicos.

## Objetivo

1. El producto se llama **Junto** en todas partes, y no queda "teamup" en el repo salvo en la
   historia de git y en los specs y planes de fases cerradas.
2. El server corre en producción en `https://api.junto.dev`, con Postgres, emails reales y login
   con email, GitHub y Google.
3. Si el server o la base se rompen, se pierde como mucho **1 hora** de trabajo, y la
   restauración está probada.
4. Un dev con Mac descarga `Junto.dmg` desde un link, lo instala y abre la app sin advertencias
   de Gatekeeper.
5. Cuando sale una versión nueva, la app la descarga sola y avisa sin interrumpir. Al reiniciar
   queda actualizada.
6. Si una versión de la app ya no es compatible con el server, la app no sincroniza: muestra
   una pantalla para actualizar y no pierde nada de lo que tenía sin enviar.
7. Francisco se entera solo, por email, de los errores de la app y el server y de las caídas
   del server o de los backups.

## Fuera de alcance

- **Endurecimiento** (fase siguiente): outbox atómico (`PENDIENTES.md:253`), rate limit de
  `shared/api.md`, limpieza de sesiones expiradas, prueba de chats privados con dos cuentas,
  auditoría `/cso` y prueba de carga y memoria.
- **Web pública** de descarga, documentación y ventajas: va en una fase propia más adelante.
  Tampoco hay login en la web (queda como idea para cuando exista).
- **Windows y Linux**: Windows tendrá su propia fase (ConPTY y empaquetado).
- Términos de uso y política de privacidad formales.
- Canal beta y rollback automático de versiones.
- Logo definitivo: esta fase usa una `j` con el estilo del logo actual.
- Verificación formal de la marca JUNTO (ver [Pendientes fuera del código](#pendientes-fuera-del-código)).

## Decisiones

Decididas por Francisco:

- **Nombre: Junto.** Se renombra todo: lo visible (app, ventana, `.dmg`, emails, bundle ID), lo
  que queda en la Mac (carpeta de datos, keychain) y lo interno (módulos Go, variables, base y
  usuario de Postgres, contenedores, carpeta del binario y del repo).
- **Solo macOS** en esta fase.
- **Registro abierto:** cualquiera que descargue la app puede crear cuenta y organización.
- **Backups:** como mucho "unas horas" de pérdida; el diseño apunta a 1 hora.
- **Actualización:** se descarga sola en segundo plano al abrir. Avisa con un toast abajo a la
  derecha, con el estilo de `.notification` (redondeado, no cuadrado), y un punto en el riel
  hasta reiniciar. Nunca interrumpe.
- **Versión incompatible:** la app queda bloqueada hasta actualizar, con una pantalla que tiene
  "Update". El outbox local se conserva. La regla va en `shared/api.md`.
- **Errores:** se reportan solos, sin contenido del equipo, y hay un monitor de caídas.
- **Sin web** en esta fase. El amigo recibe el link directo al último `.dmg` y una guía corta.

Propuestas de Claude, no objetadas (decisión de Claude):

- **Railway** para el server y Postgres.
- **Resend** para el email, usado por SMTP (sin código nuevo: el mailer actual ya habla SMTP).
- **Sentry**, plan gratis, para server, desktop y frontend.
- **Release por tag** `v<major>.<minor>.<patch>` en GitHub Actions: compila, firma, notariza y
  publica.
- **Dominio `junto.dev`** (si está tomado, `junto.build`, que está libre). Subdominios:
  `api.junto.dev` (server), `dl.junto.dev` (descargas) y `no-reply@junto.dev` (remitente).
  La raíz `junto.dev` queda reservada para la web futura.
- **Descargas en Cloudflare R2**, no en GitHub Releases. El repo es privado, y los assets de
  Releases de un repo privado no se pueden descargar sin una cuenta con acceso. R2 sirve los
  archivos públicos en `dl.junto.dev` y también guarda los backups, en un bucket separado y
  privado. Dominio, DNS y R2 quedan en una sola cuenta de Cloudflare.
- **Updater propio** en Go, en lugar de Sparkle: evita integrar un framework de Objective-C con
  cgo en una app Wails beta. La seguridad depende de HTTPS, del SHA-256 del manifiesto y de que
  la firma de Apple del bundle nuevo sea de nuestro Team ID.
- **Backups con un servicio cron de Railway** que corre `pg_dump` y sube a R2, para que el dump
  viaje por la red privada de Railway.
- **Better Stack** (plan gratis) para el monitor de uptime de `/health` y para el heartbeat de
  los backups. Avisa por email.
- **Bundle ID `dev.junto.app`.**
- **Ícono y logo:** una `j` minúscula sobre el cuadrado `--sel`, igual que la `t` de hoy.
- **Preferencias de UI:** las claves de `localStorage` pasan a `junto.*` sin migrar. Se pierden
  una sola vez el tema, los tamaños de paneles y similares, que no son datos del proyecto.
- **Datos locales separados por tipo de build:** un build de release usa
  `<UserConfigDir>/junto/`; un build `dev` usa `<UserConfigDir>/junto-dev/`. Así, en la misma
  Mac, el build de desarrollo (contra localhost) y el de release (contra producción) nunca
  mezclan snapshot ni outbox. Al primer arranque de un build `dev`, si no existe `junto-dev/`
  y sí existe `<UserConfigDir>/teamup`, se mueve la carpeta: esos datos son de desarrollo y
  así no se pierde ningún outbox. El build de release siempre arranca vacío. El keychain ya
  separa por URL del server (cuenta = URL) y no se migra: hay que volver a iniciar sesión una
  vez.
- **Base de desarrollo:** se conservan los datos del volumen actual (ver Tarea 1).
- **Guía de instalación:** un texto corto en `docs/instalar-junto.md` que Francisco pega en el
  mensaje al amigo. No se publica en ningún lado.

## Diseño

### Renombre

Reemplazo completo de `teamup` / `TeamUp` / `TEAMUP` por `junto` / `Junto` / `JUNTO`:

| Hoy | Después |
| --- | --- |
| `github.com/frannpineroo/teamup/{server,desktop}` | `github.com/frannpineroo/junto/{server,desktop}` |
| `TEAMUP_*` | `JUNTO_*` (las mismas variables, mismo significado) |
| `desktop/cmd/teamup` | `desktop/cmd/junto` |
| `<UserConfigDir>/teamup/teamup.db`, `teamup/context` | `<UserConfigDir>/junto/junto.db`, `junto/context` (release) y `junto-dev/` (build `dev`) |
| keychain service `teamup` | `junto` |
| `window.teamup`, eventos `teamup:*`, `/teamup-bridge.js`, `__teamup__` | `window.junto`, `junto:*`, `/junto-bridge.js`, `__junto__` |
| `compose.yaml`: proyecto, contenedores `teamup-pg` / `teamup-mailpit`, usuario y base `teamup` | `junto`, `junto-pg`, `junto-mailpit`, usuario y base `junto` |
| claves `localStorage` `teamup.*` | `junto.*` |
| `teamup-dev-insecure-jwt-secret...` | `junto-dev-insecure-jwt-secret...` |
| logo `t` y favicon | `j` |
| textos de UI, títulos de ventana y página PKCE, nombre de dispositivo | "Junto" |

Al mover la carpeta de datos (de `teamup/` a `junto-dev/`, solo en builds `dev`), `teamup.db`
pasa a llamarse `junto.db`. La migración ocurre antes de abrir el SQLite y solo si el destino no
existe. Si el `rename` falla, la app arranca con la
carpeta vieja y loguea un warning; nunca borra nada.

Nombre visible: "Junto", con mayúscula, en títulos, en el menú de la app y en el `.dmg`. En
identificadores técnicos va en minúscula.

Fuera del código, el renombre necesita tres pasos que hace Francisco
(ver [Pendientes fuera del código](#pendientes-fuera-del-código)):

1. renombrar el repo en GitHub (GitHub redirige el remoto viejo);
2. renombrar las claves de su `.env` local de `TEAMUP_*` a `JUNTO_*`;
3. mover la carpeta local `/Applications/teamup` a `/Applications/junto`, al final de la fase.
   La memoria de Claude Code está atada a la ruta del proyecto, así que hay que copiar
   `~/.claude/projects/-Applications-teamup/` a `-Applications-junto/`.

Los specs y planes de fases cerradas en `docs/superpowers/` y `docs/specs/` no se tocan: son
historia. Todo lo demás de `docs/`, `README.md` y `AGENTS.md` sí se actualiza.

### Versión de la app

- La versión es SemVer, sale del tag (`v0.1.0` se convierte en `0.1.0`) y entra al binario con
  `-ldflags "-X main.version=…"`. Una compilación local sin tag tiene versión `dev`.
- En el mismo paso de compilación entran la URL del server (`https://api.junto.dev` en
  release) y los DSN de Sentry. En `dev`, la URL sigue siendo `http://localhost:8787`
  (sobrescribible con `JUNTO_SERVER_URL`) y Sentry queda apagado.
- El desktop manda `Junto-Version: <versión>` en **todas** las requests HTTP al server y en el
  handshake del WebSocket (el cliente Go puede poner headers al conectar).

### Compatibilidad (server)

- Nueva variable `JUNTO_MIN_DESKTOP_VERSION`, opcional. Sin ella, el server acepta cualquier
  versión.
- Un middleware, antes de la autenticación, compara `Junto-Version` contra el mínimo. Si la
  versión es menor, responde `426 Upgrade Required` con
  `{ "error": { "code": "client_outdated", "message": "..." } }` y el campo extra
  `"minVersion": "0.4.0"`. El handshake de WebSocket con versión vieja recibe el mismo 426
  antes del upgrade.
- Se acepta siempre: sin header (curl, tests, health checks), `dev` y cualquier versión
  imposible de parsear como SemVer (se loguea un warning). El objetivo del bloqueo es la
  compatibilidad, no la seguridad: falsificar el header no da ningún acceso.
- `GET /health` y las rutas de callback de OAuth (`/v1/auth/{provider}/start|callback`, que
  abre el navegador) quedan fuera del middleware.
- Regla de operación, en `docs/release.md`: cuando un cambio del server rompe a los clientes
  viejos, primero se publica la versión de desktop compatible y después se sube
  `JUNTO_MIN_DESKTOP_VERSION`.

### Bloqueo por versión (desktop + frontend)

- Cuando cualquier request o handshake recibe `426 client_outdated`, el desktop entra en estado
  `outdated`: frena los sync loops (sin reintentos) y emite `junto:status` con
  `{ state: "outdated", minVersion }`. El SQLite local, con el outbox incluido, no se toca.
- El frontend muestra una variante de `BootScreen` que ocupa toda la ventana: "This version of
  Junto is no longer supported." y un botón **Update**.
  - Si el updater ya tiene la versión nueva descargada, Update la instala y reinicia.
  - Si no, la descarga en ese momento mostrando el progreso en el botón, y al terminar instala
    y reinicia.
  - Si la descarga falla, muestra el error y deja reintentar. Un link secundario "Download
    manually" abre `https://dl.junto.dev/Junto.dmg` en el navegador.
- Al arrancar la versión nueva, el outbox conservado se envía normalmente.

### Actualización automática

- **Manifiesto.** `https://dl.junto.dev/latest.json`:
  ```json
  { "version": "0.4.1", "url": "https://dl.junto.dev/releases/0.4.1/Junto-0.4.1.zip",
    "sha256": "…", "dmg": "https://dl.junto.dev/releases/0.4.1/Junto-0.4.1.dmg",
    "publishedAt": "2026-11-02T18:00:00Z" }
  ```
- **Cuándo revisa.** Al abrir la app y después cada 6 horas mientras está abierta. En `dev`
  nunca revisa.
- **Descarga.** Si `version` es mayor que la actual, baja el `.zip` en segundo plano a
  `<UserConfigDir>/junto/updates/`, verifica el SHA-256 y lo descomprime. Después verifica el
  `.app` nuevo con `codesign --verify --deep --strict` y comprueba que el Team ID de la firma sea
  el mismo que el de la app en ejecución. Si algo falla, borra lo descargado, reporta el error a
  Sentry y lo reintenta en la próxima revisión. Nunca muestra un error al usuario fuera de la
  pantalla de bloqueo.
- **Aviso.** Con la versión lista, el frontend muestra **una sola vez por versión** un toast
  abajo a la derecha, con el estilo de `.notification`: "Junto 0.4.1 is ready" y un botón
  **Restart**. Se puede cerrar. Además aparece un punto en el ícono del riel que lleva a
  Settings, y en Settings → About está la versión actual con un botón "Restart to update". El
  punto queda hasta reiniciar.
- **Instalar.** Restart (o salir de la app con una actualización lista) reemplaza el bundle en
  su ruta actual: mueve el viejo a la carpeta de updates, mueve el nuevo a su lugar y relanza
  con `open`. Si la ruta no se puede escribir (por ejemplo, la app corre desde el `.dmg` montado
  o desde una carpeta de otro usuario), no reemplaza nada: abre el `.dmg` de la versión nueva
  en Finder y deja el aviso.
- **Terminales vivas.** Si hay terminales abiertas, Restart pide la misma confirmación que ya
  existe al cerrar la app o hacer Sign out. Salir de la app instala sin preguntar de nuevo.
- Settings → About muestra la versión y la fecha de la última revisión, con un botón "Check
  now". Esto ya figuraba como pendiente en `PENDIENTES.md:178` ("buscar actualizaciones").

### Reporte de errores

- **Proyectos de Sentry:** `junto-server` (Go), `junto-desktop` (Go) y `junto-frontend` (JS,
  dentro del webview). Cada evento lleva `release = <versión>` y `environment = production`.
  Sin DSN (desarrollo), el SDK no se inicializa.
- **Server:** captura los panics del middleware `recoverer` y las respuestas 500. No envía
  bodies, headers, query strings ni IPs (`SendDefaultPII = false`, y `BeforeSend` borra
  `request.data`, `request.headers`, `request.query_string` y `user`).
- **Desktop:** `recover` en `main` y en cada goroutine de larga vida (sync loops, outbox,
  updater, terminales). Captura los panics, las respuestas 5xx del server y los errores de
  protocolo del sync. No reporta errores de red pasajeros (sin conexión, timeouts, DNS), que
  en una laptop son constantes y agotarían la cuota gratis (decisión de Claude). No adjunta rutas de clones, contenido de terminales ni SQLite.
- **Frontend:** `@sentry/react` con `ErrorBoundary` en la raíz. El fallback es la `BootScreen`
  con "Something went wrong" y un botón **Reload**. Captura `window.onerror` y
  `unhandledrejection`. Sin replay ni breadcrumbs de consola o DOM (pueden llevar texto del
  equipo); solo breadcrumbs de navegación.
- **Regla común:** ningún reporte lleva títulos, mensajes, descripciones, nombres de archivo de
  proyectos, emails ni nombres. Solo se envían stack, tipo y mensaje de error, versión y SO. Si
  un mensaje de error propio interpola contenido del equipo, se cambia para que no lo haga.
  Los tests verifican el `BeforeSend` de cada lado.
- **Alertas:** Sentry avisa por email ante cada issue nuevo (configuración en la cuenta, no en
  el código).

### Server en producción

- **Imagen.** `server/Dockerfile` multi-stage: compila `cmd/server` estático y corre en una
  imagen mínima como usuario no root. Railway lo despliega desde `main` y solo cuando el CI
  pasó ("Wait for CI").
- **Puerto.** Railway inyecta `PORT`. Si `JUNTO_ADDR` no está definida y `PORT` sí, el server
  escucha en `:$PORT`. Este es el único cambio de configuración del server.
- **Variables de producción**, documentadas en `docs/produccion.md` (solo nombres, nunca
  valores): `JUNTO_DB_URL` (referencia a la base de Railway), `JUNTO_PUBLIC_URL=https://api.junto.dev`,
  `JUNTO_JWT_SECRET`, `JUNTO_ENCRYPTION_KEY`, `JUNTO_SMTP_*` (Resend: `smtp.resend.com`, puerto
  465, usuario `resend`, password = API key), `JUNTO_SMTP_FROM=Junto <no-reply@junto.dev>`,
  `JUNTO_GITHUB_*`, `JUNTO_GOOGLE_*`, `JUNTO_SENTRY_DSN`, `JUNTO_MIN_DESKTOP_VERSION` y
  `JUNTO_CORS_ORIGINS` (vacío: el desktop no manda `Origin`).
- **Dominio.** `api.junto.dev` es un CNAME a Railway, con TLS de Railway. SPF y DKIM de Resend
  van en el DNS de Cloudflare.
- **OAuth.** Hay que crear una OAuth App de GitHub y un cliente OAuth de Google nuevos, con
  callbacks `https://api.junto.dev/v1/auth/github/callback` y `…/google/callback`. Los de
  desarrollo no se tocan. Google solo pide `email` y `profile`, así que no necesita verificación.
- **Seed.** No hay seed en producción. Cada persona crea su organización desde la app
  (`POST /v1/orgs`).

### Backups

- **Servicio cron de Railway** `backup`, con su propio Dockerfile en `ops/backup/` (`postgres:16`
  + cliente S3). Corre cada hora en el minuto 0:
  1. `pg_dump --format=custom` de la base por la red privada;
  2. lo sube a un bucket privado de R2 con la clave `hourly/YYYY-MM-DDTHH.dump`; a las 00 UTC
     también lo copia a `daily/YYYY-MM-DD.dump`, y los domingos a `weekly/YYYY-MM-DD.dump`;
  3. si todo salió bien, hace ping al heartbeat de Better Stack. Si el ping no llega en
     90 minutos, Better Stack avisa por email.
- **Retención:** reglas de lifecycle de R2 por prefijo: `hourly/` 2 días, `daily/` 30 días,
  `weekly/` 90 días.
- **Credenciales:** la clave de R2 del servicio de backup solo puede escribir en ese bucket. Las
  claves de lectura las tiene únicamente Francisco.
- **Restauración:** `ops/backup/restore.sh <clave-del-dump> <DB_URL-destino>` baja el dump y
  corre `pg_restore --clean --if-exists --no-owner`. Se niega a correr contra una URL igual a
  `JUNTO_DB_URL` de producción si no se pasa `--yes-production`. `docs/produccion.md` explica
  paso a paso cómo restaurar producción: frenar el server, restaurar y arrancar.
- **Prueba obligatoria:** antes de cerrar la fase se restaura un dump real de producción en una
  base nueva (local o de Railway), se arranca el server contra ella y se verifica que el
  snapshot de un proyecto coincide. El resultado queda anotado en `docs/produccion.md`.
- **Datos que no cubre el backup:** el outbox de cada desktop sigue en su SQLite y se envía
  cuando vuelve el server. Lo que se pierde en el peor caso es lo que el server confirmó en la
  última hora antes de restaurar.

### Empaquetado y firma

- `desktop/build/darwin/`: `Info.plist` (bundle ID `dev.junto.app`, nombre "Junto",
  `LSMinimumSystemVersion` 12.0, versión desde el tag, `NSHighResolutionCapable`),
  `entitlements.plist` (hardened runtime, más los entitlements que necesiten Wails y los PTY
  de las terminales; sin sandbox) y `icon.icns` generado desde un SVG versionado de la `j`.
- `desktop/scripts/build-macos.sh <versión>` compila el frontend, compila el binario universal
  (arm64 + amd64) con los `ldflags`, arma `Junto.app` y, si hay credenciales en el entorno,
  firma con Developer ID, notariza con `notarytool`, hace staple y genera:
  - `Junto-<versión>.zip` (para el updater, con `ditto -c -k --keepParent`);
  - `Junto-<versión>.dmg` (con el ícono de Applications para arrastrar; firmado, notarizado y
    con staple).
  Sin credenciales genera el `.app` sin firmar, para probar localmente.
- Quien implementa decide si usa el CLI `wails3` (`wails3 package`, Taskfile) o arma el bundle
  a mano. El script es el único punto de entrada y el mismo para local y CI.

### Release

- `.github/workflows/release.yml`, disparado por push de un tag `v*.*.*`:
  1. corre los mismos checks que `ci.yml` (frontend + server + `go test ./...` de desktop);
  2. en `macos-latest`: importa el certificado Developer ID a un keychain temporal, corre
     `build-macos.sh` con la API key de App Store Connect para notarizar y verifica el
     resultado con `spctl --assess` sobre el `.app` y el `.dmg`;
  3. sube a R2 `releases/<v>/Junto-<v>.zip`, `releases/<v>/Junto-<v>.dmg`, una copia en
     `Junto.dmg` (el link fijo para el amigo) y, al final, `latest.json`. El manifiesto va
     último para que nunca apunte a archivos que todavía no existen.
- **Secrets de GitHub:** certificado `.p12` en base64 y su password, Team ID, API key de App
  Store Connect (key id, issuer, `.p8` en base64), credenciales de R2 (solo escritura en el
  bucket de descargas) y los DSN de Sentry. Ninguno se imprime en los logs.
- `ci.yml` suma un job `desktop` (`go vet` + `go test ./...` en `ubuntu-latest` si compila,
  si no en `macos-latest`) para que los cambios de esta fase queden cubiertos en cada push.
- `docs/release.md`: cómo sacar una versión (tag desde `main`, qué mirar en Actions, cómo
  verificar `latest.json`), la regla de `JUNTO_MIN_DESKTOP_VERSION` y qué hacer si una
  versión sale rota: publicar una nueva con patch mayor; no hay rollback.
- **Costo:** con el repo privado, los minutos de macOS en Actions cuentan x10 sobre los 2.000
  gratis por mes. Un release tarda ~10 minutos de macOS (~100 minutos efectivos), así que
  alcanza para muchos releases por mes.

## Cambios en los specs normativos

### `shared/api.md`

- Título: "Junto API and sync protocol (normative)".
- En la introducción, después de `Authorization`: los clientes desktop mandan
  `Junto-Version: <semver>` en toda request y en el handshake de WebSocket.
- Código de error nuevo `client_outdated` (426), con el campo extra `minVersion`, y una
  subsección "Client version" con las reglas de [Compatibilidad](#compatibilidad-server): qué
  se acepta siempre, qué rutas quedan exentas y que el cliente debe dejar de sincronizar y
  conservar su outbox.
- Sección WebSocket: `TEAMUP_CORS_ORIGINS` pasa a `JUNTO_CORS_ORIGINS`, y un handshake con
  versión vieja recibe 426 antes del upgrade.
- Contrato local-first: "teamup has no web version" pasa a "Junto has no web version". El
  `WorkspaceClient` suma lo necesario para el estado `outdated` y el updater (estado, versión
  lista, instalar, revisar ahora); quien implementa define los nombres y los agrega al port.

### `shared/entities.md`

- Título: "Junto entity model (normative)".
- `TEAMUP_ENCRYPTION_KEY` pasa a `JUNTO_ENCRYPTION_KEY`.
- Sin cambios de schema.

## Tareas

Cada tarea es un commit. El orden importa: el renombre va primero para que todo lo demás nazca
con el nombre nuevo.

### Tarea 1 · Renombre: server, infraestructura y specs

Módulo del server, `TEAMUP_*` → `JUNTO_*` en el server, `.env.example`, `ci.yml`, `compose.yaml`,
`.githooks/pre-commit`, el secreto literal de desarrollo, y los títulos y variables en
`shared/api.md` y `shared/entities.md`. En `compose.yaml` la base de desarrollo conserva sus
datos: el volumen existente se reutiliza (con `name:` explícito en el volumen) y la base y el
usuario se renombran con `ALTER DATABASE … RENAME` / `ALTER ROLE … RENAME`, siguiendo un paso
documentado en `AGENTS.md`. Las claves del `.env` real se renombran con un comando que no
imprime valores. Pasan `go test ./...` del server (con `JUNTO_TEST_DB_URL`) y el CI.

### Tarea 2 · Renombre: desktop y frontend

Módulo del desktop, `desktop/cmd/teamup` → `desktop/cmd/junto`, keychain, carpeta de datos por
tipo de build con la migración de `teamup` a `junto-dev` (con tests), `window.junto`, eventos, ruta del bridge, marcador,
textos, títulos, nombre de dispositivo, claves `localStorage`, logo `j` y favicon. Pasan los
tests de desktop y frontend, y la app compila y arranca contra el server local.

### Tarea 3 · Renombre: documentación

`README.md`, `AGENTS.md`, `docs/ROADMAP.md`, `docs/PENDIENTES.md` y el resto de `docs/` que no sea
spec o plan de una fase cerrada. `grep -ri teamup` fuera de esas excepciones y de `.git` no da
resultados. En `ROADMAP.md`: fila "Distribución" en curso y fila "Endurecimiento" con su
contenido nuevo (ver [Fuera de alcance](#fuera-de-alcance)).

### Tarea 4 · Contrato de versión y middleware del server

Cambios de `shared/api.md` de esta fase (versión, `client_outdated`, exenciones). En el server,
`JUNTO_MIN_DESKTOP_VERSION` en la config, el middleware y el fallback a `PORT`. Tests: menor →
426 con `minVersion`; igual o mayor → pasa; sin header, `dev` o basura → pasa; `/health` y
callbacks exentos; handshake de WebSocket viejo → 426; sin variable → todo pasa.

### Tarea 5 · Versión y bloqueo en el desktop y el frontend

`main.version` y URL del server por `ldflags`, header `Junto-Version` en el cliente HTTP y en el
WebSocket, estado `outdated` (frena el sync y conserva el SQLite), métodos nuevos en el bridge
(con `shell.Methods`, `TestMethodSetMatchesBridgeApi`, `bridgeClient.ts`, `types.ts` y
`fakeClient.ts`) y la pantalla de bloqueo. El botón Update queda conectado a un updater que en
esta tarea todavía es un stub. Tests de desktop (un 426 frena los loops sin borrar el outbox) y
de frontend (la pantalla aparece con `outdated`).

### Tarea 6 · Empaquetado de macOS

`desktop/build/darwin/` (Info.plist, entitlements, ícono desde SVG) y `build-macos.sh`. Sin
credenciales produce un `Junto.app` que abre, sincroniza con el server local y muestra la
versión. Con credenciales locales (cuando Francisco ya tenga el certificado), el resultado pasa
`spctl --assess`. Las terminales funcionan dentro del bundle con hardened runtime.

### Tarea 7 · Actualización automática

Updater del desktop (manifiesto, comparación SemVer, descarga, SHA-256, `codesign` y Team ID,
reemplazo y relanzamiento, fallback a abrir el `.dmg`, revisión al abrir y cada 6 horas),
toast una vez por versión, punto en el riel, Settings → About (versión, última revisión, Check
now, Restart to update) y conexión de Update en la pantalla de bloqueo. Tests de desktop con un
servidor HTTP falso (manifiesto viejo/nuevo, hash malo, firma rechazada, ruta no escribible) y
de frontend (toast una sola vez, punto hasta reiniciar). Prueba manual de punta a punta con dos
builds locales firmados.

### Tarea 8 · Reporte de errores

Sentry en server, desktop y frontend según [Reporte de errores](#reporte-de-errores), con la
`ErrorBoundary`, los `recover` y la variable `JUNTO_SENTRY_DSN` en `.env.example` vacía. Tests
del `BeforeSend` de cada lado (no salen bodies, headers, query, usuario ni breadcrumbs de
consola) y un test del fallback de la `ErrorBoundary`.

### Tarea 9 · Server desplegable y backups

`server/Dockerfile`, `ops/backup/` (Dockerfile, script de backup, `restore.sh` con su guarda de
producción), `docs/produccion.md` (variables por nombre, DNS, OAuth, Resend, R2, lifecycle,
Better Stack, cómo restaurar) y `docs/instalar-junto.md`. Prueba local: la imagen del server
arranca contra el Postgres de `compose.yaml`; el script de backup sube a un bucket S3 local
(por ejemplo MinIO en un `compose` aparte de prueba) y `restore.sh` lo restaura en una base
vacía.

### Tarea 10 · Release automático

`release.yml`, el job `desktop` en `ci.yml` y `docs/release.md`. Se verifica con un tag de
prueba en una rama (por ejemplo `v0.0.1-rc.1`, sin publicar `latest.json` si la versión tiene
sufijo).

### Tarea 11 · Puesta en producción y verificación final

La hacen Francisco y el controller juntos, con [Pendientes fuera del código](#pendientes-fuera-del-código)
ya resueltos:

1. Desplegar el server en Railway, verificar `https://api.junto.dev/health` y que el monitor lo
   vea.
2. Publicar `v0.1.0`. En una Mac (idealmente una cuenta de usuario limpia): descargar
   `https://dl.junto.dev/Junto.dmg`, instalar, abrir sin advertencias, registrarse por email y
   con GitHub y Google, crear una organización y un proyecto.
3. Publicar `v0.1.1`: la app abierta la descarga, muestra el toast y el punto, y Restart la deja
   en `0.1.1`.
4. Subir `JUNTO_MIN_DESKTOP_VERSION` a una versión inexistente mayor: la app muestra la pantalla
   de bloqueo y no pierde una tarea creada sin conexión. Volver a bajar la variable.
5. Forzar un error en el frontend de un build de release: llega a Sentry sin contenido del
   equipo.
6. Esperar a que existan dumps horarios, frenar el cron y comprobar que llega el aviso del
   heartbeat. Reanudarlo y hacer la restauración obligatoria.
7. Suite completa en verde (server, desktop y frontend).

## Pendientes fuera del código

Lo que tiene que hacer Francisco. Las cuentas y los pagos no los puede hacer un agente.

| Qué | Para qué | Costo aproximado |
| --- | --- | --- |
| Cuenta de Cloudflare: comprar `junto.dev` (o `junto.build`), DNS, R2 con dos buckets (descargas públicas en `dl.junto.dev`, backups privados) | Dominio, descargas y backups | ~12 USD/año el dominio; R2 gratis hasta 10 GB |
| Apple Developer Program, certificado "Developer ID Application" exportado a `.p12`, API key de App Store Connect | Firma y notarización | 99 USD/año |
| Railway: proyecto con Postgres, servicio del server y servicio cron de backup | Server y base | ~5 USD/mes (plan Hobby) más el uso |
| Resend: verificar el dominio y crear una API key | Emails de login e invitaciones | gratis hasta 100 emails/día |
| Sentry: tres proyectos y alertas por email | Errores | gratis |
| Better Stack: monitor de `/health` y heartbeat del backup | Caídas | gratis |
| GitHub: OAuth App de producción y repo renombrado a `junto` | Login con GitHub | gratis |
| Google Cloud: cliente OAuth de producción | Login con Google | gratis |
| Secrets en GitHub Actions y variables en Railway | Release y deploy | — |
| Mover `/Applications/teamup` a `/Applications/junto` y copiar la memoria de Claude Code | Fin del renombre | — |
| Antes de abrirlo al público (no en esta fase): revisar en tsdr.uspto.gov la marca JUNTO serial 86384365 (clases 9/42, 2017) | Riesgo legal | — |

## Errores y bordes

- **Server caído:** la app sigue funcionando sin conexión como hoy, y Better Stack avisa.
- **Actualización a medio descargar o corrupta:** se descarta y se reintenta en la próxima
  revisión. La app actual nunca se toca hasta que el bundle nuevo pasó todas las verificaciones.
- **El reemplazo falla a la mitad:** si el bundle viejo ya se movió y el nuevo no llegó a su
  lugar, se devuelve el viejo antes de relanzar.
- **Dos instancias de la app:** el updater instala solo desde la instancia que se está cerrando.
  Si al relanzar hay otra corriendo, no se reemplaza nada y se reintenta al próximo cierre.
- **`latest.json` apunta a una versión menor o igual:** se ignora.
- **La app corre desde el `.dmg` montado:** nunca se reemplaza. Se muestra el toast y Restart
  abre Finder con el `.dmg` nuevo.
- **Bloqueo sin internet:** la pantalla de bloqueo solo aparece después de un 426 real. Sin
  conexión la app no sabe si quedó vieja y trabaja offline como siempre.
- **Backup que falla en silencio:** lo cubre el heartbeat. Un dump vacío o truncado hace fallar
  el script (`pg_dump` con `set -euo pipefail` y tamaño mínimo), así que no hace ping.
- **Cambio de esquema destructivo en producción:** antes de desplegar una migración que borra o
  transforma datos, se corre el backup a mano. Va como regla en `docs/release.md`.

## Lo que decide quien implementa

- Cómo arma el bundle (con `wails3` o a mano) y qué entitlements exactos hacen falta.
- El cliente S3 del contenedor de backup y el formato exacto de sus logs.
- Los nombres de los métodos nuevos del bridge y del `WorkspaceClient`.
- La ubicación exacta del punto en el riel, siempre que sea el ícono que lleva a Settings.
- Si `ci.yml` corre los tests de desktop en Linux o en macOS.
- El SVG de la `j` y del ícono, con la misma tipografía y estilo del logo actual.
