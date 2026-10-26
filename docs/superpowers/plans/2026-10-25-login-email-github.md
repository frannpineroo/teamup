# Login con email y GitHub — Plan de implementación

> **Para agentes:** SUB-SKILL REQUERIDA: superpowers:executing-plans (el usuario implementa en
> la sesión, sin subagentes; revisión final de rama con un subagente nuevo). Los pasos usan
> checkbox (`- [ ]`).

**Objetivo:** pantalla de login propia con email + código OTP, GitHub y Google (si está
configurado); envío de emails por SMTP; vinculación de identidades por email verificado; e
invitaciones que avisan por email y se aceptan o rechazan desde Home.

**Arquitectura:** el server suma la tabla `email_login_codes`, el paquete `internal/mail`
(SMTP o log), `GET /v1/auth/methods`, `POST /v1/auth/email/send`, el grant `email_code` y tres
endpoints de invitaciones por id. El desktop suma los métodos de bridge correspondientes, un
`SignIn` cancelable, la tabla local `last_sign_in` y el evento `auth:expired` disparado por los
sync loops. El frontend reemplaza el `signIn('github')` automático por el componente `SignIn`
de cuatro pasos y suma la sección `Invitations` en Home.

**Stack:** Go (server: chi + pgx + goose + `net/smtp`; desktop: Wails + SQLite); React 19 +
TypeScript, Vitest + Testing Library (jsdom). Comandos: desde `server/`, `go test ./...`
(con `TEAMUP_TEST_DB_URL` para Postgres); desde `desktop/`, `go test ./...`; desde
`frontend/`, `npx vitest run`, `npx tsc -b`, `npm run lint`.

**Spec:** `docs/superpowers/specs/2026-10-25-login-email-github-design.md`

## Restricciones globales

- `shared/api.md` y `shared/entities.md` cambian en la Tarea 1 y quedan en inglés.
- Migración nueva `server/migrations/00010_email_login.sql`; ninguna migración mergeada se
  edita.
- `memstore` y `pgstore` cambian juntos y los dos pasan `internal/store/storetest`.
- Sin dependencias nuevas (ni Go ni npm). SMTP solo con `net/smtp` y `crypto/tls`.
- Código: 8 caracteres Crockford base32 (`0123456789ABCDEFGHJKMNPQRSTVWXYZ`), TTL 5 min,
  máximo 3 intentos, hash `sha256(email + ":" + CODE)` en hex. Se muestra `ABCD-EFGH`.
- Límites de `send`: 1/min y 5/hora por email; 20/hora por IP (`r.RemoteAddr`, sin
  `X-Forwarded-For`). Limpieza perezosa de filas de más de 24 h en cada `send`.
- `name`: 1–80 caracteres tras `TrimSpace`.
- Errores nuevos: `invalid_code` (400, mensaje `invalid or expired code`), `name_required`
  (400). `rate_limited` (429) ya existe. Desktop: `cancelled` para un `SignIn` cancelado.
- Arranque: `TEAMUP_SMTP_HOST is required when TEAMUP_DB_URL is set`;
  `TEAMUP_SMTP_FROM is required when TEAMUP_SMTP_HOST is set`; aviso
  `email: SMTP not configured, messages are logged`.
- Textos de UI exactos (inglés): `Sign in to teamup`, `Continue with GitHub`,
  `Continue with Google`, `or`, `Continue with email`, `Check your email`,
  `We sent a code to <email>. It expires in 5 minutes.`, `Sign in`, `Use a different email`,
  `Resend code`, `Resend in <n>s`, `That code is invalid or expired.`, `What's your name?`,
  `Your teammates see it in tasks, chats and mentions.`, `Continue`,
  `Continue in your browser`, `Finish signing in with GitHub, then come back here.` (o
  Google), `Cancel`, `Your session expired. Sign in again.`, `Invitations`,
  `from <nombre> · <rol>`, `Accept`, `Decline`, `Declined`, `Email not sent; share the token.`,
  `Invitation sent to <email>.`
- Todos los botones de `SignIn` y de la sección `Invitations` con la variante `default`.
- Tests sin usuarios de demo: emails `user@example.com`/`other@example.com`, nombres genéricos.
- Docs en español; comentarios e identificadores en inglés.
- Una tarea = un commit local, mensaje en español terminado en `(login)`, con la línea
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Foco de revisión

1. **Inyección de cabeceras.** Un proyecto o un nombre de quien invita con `\r\n` en el asunto
   no agrega cabeceras al email: el asunto viaja codificado (`mime.QEncoding`) y `SMTPMailer`
   rechaza un `To` con CR/LF (test en Tarea 3).
2. **Email y código desprolijos.** `send` con `" User@Example.com "` y canje con
   `user@example.com` y el código en minúsculas con espacio (`"abcd efgh"`) entra como el mismo
   usuario (test en Tarea 4); el campo de la UI acepta pegar `abcd-efgh` y muestra `ABCD-EFGH`
   (test en Tarea 7).
3. **Callback de sesión rechazada desde el propio loop.** El sync loop que recibe
   `ErrSignedOut` llama al bridge, que para todos los loops: si lo hiciera en la misma
   goroutine, `Stop` esperaría al loop que lo llama y se colgaría. Con dos proyectos abiertos
   el bridge emite `auth:expired` y no se bloquea (test en Tarea 6).
4. **Cancel y volver a entrar.** Después de `CancelSignIn`, un `SignIn` nuevo no queda
   cancelado por la función vieja, y `CancelSignIn` sin nada en curso no hace nada (test en
   Tarea 6).
5. **Invitación rechazada y vuelta a invitar.** Rechazar libera el `409` y la invitación nueva
   aparece otra vez en Home del invitado, mientras el admin ve las dos filas (la rechazada con
   `Declined`) (test en Tarea 5).

---

### Tarea 1: Contrato (specs normativos, tipos y cliente)

**Files:**
- Modify: `shared/api.md`, `shared/entities.md`, `docs/PENDIENTES.md`
- Modify: `frontend/src/client/types.ts`, `frontend/src/client/bridgeClient.ts`
- Modify: `frontend/src/client/bridgeClient.test.ts`
- Modify: `frontend/src/test/fakeClient.ts`

**Interfaces:**
- Produces (TS, `client/types.ts`):
  ```ts
  export type AuthProvider = 'github' | 'google'
  export type AuthMethod = 'email' | AuthProvider
  export type SignedOutReason = { reason: 'expired' | 'none'; email: string | null }
  export type MyInvitation = {
    id: string
    workspace: { id: string; name: string }
    role: OrgRole
    invitedBy: { id: string; name: string }
    createdAt: string
    expiresAt: string
  }
  // PendingInvitation suma: declined: boolean; declinedAt: string | null
  // Invitation suma: declinedAt: string | null
  // WorkspaceClient suma: authMethods, emailSend, emailVerify, cancelSignIn, signedOutReason,
  //   onAuthExpired, listMyInvitations, acceptInvitationById, declineInvitation (firmas del spec)
  // createInvitation devuelve { invitation: Invitation; token: string; emailSent: boolean }
  ```
- Produces (`BridgeApi`, nombres de los métodos Go de la Tarea 6): `AuthMethods(): Promise<{ methods: AuthMethod[] }>`,
  `EmailSend(email)`, `EmailVerify(email, code, name): Promise<Session>`, `CancelSignIn()`,
  `SignedOutReason(): Promise<SignedOutReason>`, `ListMyInvitations(): Promise<{ invitations: MyInvitation[] }>`,
  `AcceptInvitationByID(id): Promise<{ workspace: SessionWorkspace }>`, `DeclineInvitation(id)`.
- Produces (`FakeClient`): `methodsValue: AuthMethod[] = ['email', 'github']`,
  `reasonValue: SignedOutReason = { reason: 'none', email: null }`,
  `myInvitations: MyInvitation[] = []`, `emitAuthExpired(): void` (llama a los callbacks de
  `onAuthExpired`), y `vi.fn` para `emailSend`, `emailVerify`, `cancelSignIn`, `signIn`,
  `acceptInvitationById`, `declineInvitation` (este quita la fila de `myInvitations`).

**Desvío del reparto del spec:** el `bridgeClient` va acá y no en la Tarea 7, porque
`BridgeClient implements WorkspaceClient` no compila sin los métodos nuevos.

- [ ] **Paso 1: Specs normativos.** Aplicar en `shared/api.md` y `shared/entities.md`
  exactamente la sección "Cambios en los specs normativos" del spec (errores, autenticación,
  secciones nuevas, reglas, invitaciones, `WorkspaceClient`, enums, `identities`,
  `invitations`, `email_login_codes`). En `docs/PENDIENTES.md`, marcar como resueltas
  "Plazos" y "Vinculación de cuentas por email verificado" con enlace a la spec.

- [ ] **Paso 2: Test que falla** en `bridgeClient.test.ts`:
  `it('maps the sign-in and invitation calls to the bridge')` con un `window.teamup` falso que
  registra llamadas. Afirma: `authMethods()` resuelve `['email', 'github']` desde
  `{ methods: [...] }`; `emailVerify('user@example.com', 'ABCD-EFGH')` llama a
  `EmailVerify('user@example.com', 'ABCD-EFGH', '')`; `listMyInvitations()` desenvuelve
  `invitations`; `acceptInvitationById('inv-1')` llama a `AcceptInvitationByID('inv-1')`;
  un rechazo `{ code: 'invalid_code', message: 'invalid or expired code' }` llega como
  `ApiError` con `code === 'invalid_code'`. Otro `it('onAuthExpired listens to auth:expired')`:
  el callback corre al disparar `auth:expired` y la función devuelta es la de `Events.On`.

- [ ] **Paso 3:** `npx vitest run src/client/bridgeClient.test.ts` → FAIL (métodos inexistentes).

- [ ] **Paso 4: Implementar** tipos, `BridgeApi`, métodos de `BridgeClient` (todos vía
  `viaBridge`; `onAuthExpired` usa `window.wails.Events.On('auth:expired', ...)` y devuelve su
  unsubscribe, o `() => {}` sin runtime) y el `FakeClient` de la interfaz de arriba.

- [ ] **Paso 5:** `npx vitest run` y `npx tsc -b` → PASS. Si algún test o vista existente usa
  `createInvitation` y rompe por `emailSent`, el fake devuelve `emailSent: true`.

- [ ] **Paso 6: Commit** `docs: contrato del login por email e invitaciones por id (login)`.

---

### Tarea 2: Store y migración

**Files:**
- Create: `server/migrations/00010_email_login.sql`
- Modify: `server/internal/domain/entities.go`, `server/internal/domain/enums.go`
- Modify: `server/internal/store/store.go`
- Modify: `server/internal/store/memstore/memstore.go` (o un archivo nuevo `emailcodes.go`)
- Modify: `server/internal/store/pgstore/pgstore.go`
- Test: `server/internal/store/storetest/storetest.go`

**Interfaces:**
- Produces (domain):
  ```go
  const ProviderEmail Provider = "email"     // Valid() pasa a aceptar los tres
  const EmailCodeMaxAttempts = 3
  type EmailLoginCode struct {
      ID, Email, CodeHash, IP string
      Attempts                int
      ExpiresAt               time.Time
      ConsumedAt              *time.Time
      CreatedAt               time.Time
  }
  // Invitation suma: DeclinedAt *time.Time `json:"declinedAt"`
  ```
- Produces (`store.Store`):
  ```go
  CreateEmailLoginCode(ctx, c *domain.EmailLoginCode) error
  CountEmailLoginCodes(ctx, email string, since time.Time) (int, error)        // created_at >= since
  CountEmailLoginCodesByIP(ctx, ip string, since time.Time) (int, error)
  ConsumeEmailLoginCodes(ctx, email string, at time.Time) error                // todos los vivos de email
  LatestEmailLoginCode(ctx, email string, now time.Time) (*domain.EmailLoginCode, error)
      // sin consumir, expires_at > now, attempts < 3, el más nuevo; ErrNotFound si no hay
  AddEmailLoginAttempt(ctx, id string) error   // attempts+1 where consumed_at is null and attempts < 3; ErrConflict si no tocó fila
  ConsumeEmailLoginCode(ctx, id string, at time.Time) error // where consumed_at is null and attempts < 3; ErrConflict si no tocó fila
  DeleteEmailLoginCodesBefore(ctx, before time.Time) error
  ListInvitationsForEmail(ctx, email string, now time.Time) ([]domain.Invitation, error)
      // no aceptadas, revocadas ni rechazadas, expires_at > now, workspace_id no vacío, más nueva primero
  DeclineInvitation(ctx, id string, at time.Time) error
      // declined_at = at sólo si no está aceptada, revocada ni rechazada; ErrNotFound si no
  ```
- Cambia: `GetPendingInvitation` y el conflicto de `CreateInvitation` ignoran las
  rechazadas; `ListPendingInvitations` sigue siendo "ni aceptadas ni revocadas", así que
  **incluye** las rechazadas (es el listado del admin); `UpdateInvitation` y el scan guardan y
  leen `declined_at`. Actualizar los comentarios de esos métodos.

- [ ] **Paso 1: Migración** `00010_email_login.sql`, con Up y Down:
  - `create table email_login_codes` con las columnas y los dos índices de
    `shared/entities.md` (`email_login_codes_email_created_idx`, `email_login_codes_ip_created_idx`);
  - `alter table invitations add column declined_at timestamptz`;
  - `drop index invitations_pending_workspace_email_key` y recrearlo con
    `where accepted_at is null and revoked_at is null and declined_at is null`;
  - `alter table identities drop constraint identities_provider_check` y agregarla con
    `check (provider in ('github', 'google', 'email'))`.
  - Down: borrar identidades `email`, restaurar el check y el índice, borrar las invitaciones
    rechazadas, quitar la columna y la tabla.

- [ ] **Paso 2: Tests que fallan** en `storetest` (registrar en `Run`):
  - `testEmailLoginCodes`: crear dos códigos de `a@example.com` (uno hace 2 min, otro ahora) y
    uno de otra IP; `CountEmailLoginCodes(since: now-1m) == 1`, `since: now-1h == 2`;
    `CountEmailLoginCodesByIP` cuenta por IP. `LatestEmailLoginCode` devuelve el más nuevo.
    Tres `AddEmailLoginAttempt` sobre él: el tercero deja `attempts == 3`, el cuarto devuelve
    `ErrConflict`, y `LatestEmailLoginCode` pasa a devolver el anterior. `ConsumeEmailLoginCode`
    dos veces sobre el mismo id: la segunda `ErrConflict`. Uno vencido (`expires_at < now`)
    nunca es el "latest". `ConsumeEmailLoginCodes(email)` deja `LatestEmailLoginCode` en
    `ErrNotFound`. `DeleteEmailLoginCodesBefore(now-1h)` quita sólo los viejos (un conteo
    desde el cero del tiempo baja).
  - `testInvitations` suma: `DeclineInvitation("inv1")` → `GetPendingInvitation(w1, bob)` es
    `ErrNotFound`; `CreateInvitation` de otra para `bob` en `w1` funciona (el índice ignora la
    rechazada); `ListPendingInvitations(w1)` incluye la rechazada con `DeclinedAt != nil`;
    `DeclineInvitation` sobre una rechazada, revocada o aceptada → `ErrNotFound`.
  - `testInvitationsForEmail`: dos invitaciones a `bob` en `w1` y `w2`, una vencida en otra
    workspace, una revocada: `ListInvitationsForEmail("BOB@example.com", now)` devuelve las dos
    vivas, la más nueva primero.
  - `testIdentities` suma una identidad `ProviderEmail` con `ProviderUserID` = el email y
    tokens nil; `GetIdentity` la devuelve.

- [ ] **Paso 3:** `go test ./internal/store/...` → FAIL (métodos inexistentes).

- [ ] **Paso 4: Implementar** domain, interfaz, memstore (bajo su mutex; `AddEmailLoginAttempt`
  y `ConsumeEmailLoginCode` comprueban y escriben dentro del mismo lock) y pgstore (cada uno
  un `UPDATE ... WHERE ...` y `RowsAffected() == 0` → `ErrConflict`/`ErrNotFound`). Emails
  siempre comparados en minúsculas.

- [ ] **Paso 5:** `go test ./...` desde `server/`, y con `TEAMUP_TEST_DB_URL` puesto
  (`set -a; source ../.env; set +a` y la URL de test) → PASS en memstore y pgstore.

- [ ] **Paso 6: Commit** `feat: códigos de login por email e invitaciones rechazadas en el store (login)`.

---

### Tarea 3: Mailer y configuración

**Files:**
- Create: `server/internal/mail/mail.go` (`Mailer`, `Message`, `LogMailer`, `New`)
- Create: `server/internal/mail/smtp.go` (`SMTPMailer`)
- Create: `server/internal/mail/mail_test.go`
- Modify: `server/internal/config/config.go`, `server/internal/config/config_test.go`
- Modify: `server/cmd/server/main.go` (sólo construir el mailer; se pasa a `api.Deps` en la Tarea 4)
- Modify: `.env.example`, `compose.yaml`, `AGENTS.md`

**Interfaces:**
- Produces (`config`):
  ```go
  type SMTPConfig struct { Host string; Port int; User, Password, From string }
  func (c SMTPConfig) Configured() bool  // Host != ""
  // Config suma: SMTP SMTPConfig. Load lee TEAMUP_SMTP_HOST, _PORT (default 587), _USER, _PASSWORD, _FROM.
  ```
- Produces (`mail`): `Mailer` y `Message` tal como el spec;
  `type SMTPMailer struct { Config config.SMTPConfig; Dial func(network, addr string) (net.Conn, error) }`
  (nil `Dial` = `net.Dial`; los tests no lo necesitan si escuchan en `127.0.0.1`);
  `type LogMailer struct { Log *slog.Logger }`;
  `func New(cfg config.SMTPConfig, log *slog.Logger) Mailer` (SMTP si `Configured()`, si no
  `LogMailer`).

- [ ] **Paso 1: Tests que fallan.**
  - `config_test.go`: `TestDatabaseRequiresSMTP` — con `TEAMUP_DB_URL`, secretos válidos y sin
    `TEAMUP_SMTP_HOST`, `Load` falla con `TEAMUP_SMTP_HOST is required when TEAMUP_DB_URL is set`;
    con host y sin `TEAMUP_SMTP_FROM`, falla con `TEAMUP_SMTP_FROM is required when TEAMUP_SMTP_HOST is set`;
    con los dos, `cfg.SMTP.Port == 587`. Actualizar los tests existentes de Postgres para que
    pongan host y from. `TestMemstoreDefaults` sigue arrancando sin SMTP.
  - `mail_test.go`:
    - `TestSMTPMailerDelivers`: un server SMTP falso en un listener `127.0.0.1:0` (goroutine que
      responde `220`, `250` a `EHLO`/`MAIL`/`RCPT`, `354` a `DATA` y guarda el cuerpo hasta
      `.`, `221` a `QUIT`; no anuncia STARTTLS ni AUTH). `Send` con
      `To: user@example.com`, asunto `Your teamup sign-in code: ABCD-EFGH` y un texto con
      `é`. Afirma: `MAIL FROM:<From>`, `RCPT TO:<user@example.com>`, cabeceras `From`, `To`,
      `Subject`, `Content-Type: text/plain; charset=UTF-8`, y el cuerpo decodificado contiene
      el texto.
    - `TestSMTPMailerRejectsHeaderInjection`: `To` con `\r\n` → error sin conectar; un asunto
      `x\r\nBcc: evil@example.com` llega al server sin una línea que empiece con `Bcc:`.
    - `TestLogMailerLogs`: un `slog` sobre un `bytes.Buffer`; el buffer contiene el
      destinatario, el asunto y el texto.

- [ ] **Paso 2:** `go test ./internal/mail/ ./internal/config/` → FAIL.

- [ ] **Paso 3: Implementar.**
  - `config.Load`: leer las variables; puerto con `strconv.Atoi` (error si no es número);
    las dos reglas de arranque después de la de secretos. `LogWarnings` suma
    `email: SMTP not configured, messages are logged` cuando `!c.SMTP.Configured()`.
  - `SMTPMailer.Send`: puerto 465 → `tls.Dial` + `smtp.NewClient`; si no, `smtp.Dial`,
    `StartTLS` si `Extension("STARTTLS")`; `Auth(smtp.PlainAuth(...))` si `User != ""`.
    Mensaje: `From`, `To`, `Subject` con `mime.QEncoding.Encode("utf-8", subject)`,
    `Date`, `MIME-Version: 1.0`, `Content-Type: text/plain; charset=UTF-8`,
    `Content-Transfer-Encoding: quoted-printable` (`mime/quotedprintable`), líneas en CRLF.
    El contexto corta el dial y pone el deadline de la conexión.
  - `main.go`: `mailer := mail.New(cfg.SMTP, log)` (se usa en la Tarea 4).

- [ ] **Paso 4: Configuración local.**
  - `.env.example`: el bloque de variables del spec (Server: SMTP) con su comentario, y la
    línea 8 sin "with demo data" (el memstore arranca vacío).
  - `compose.yaml`: servicio `mailpit`, `image: axllent/mailpit:v1.21`, puertos
    `"127.0.0.1:1025:1025"` y `"127.0.0.1:8025:8025"`, sin volumen.
  - `AGENTS.md`: fila de Mailpit en la tabla de la base local (SMTP `127.0.0.1:1025`, bandeja
    `http://127.0.0.1:8025`) y una línea en los comandos; en "Server", que con
    `TEAMUP_DB_URL` también hace falta `TEAMUP_SMTP_HOST` y `TEAMUP_SMTP_FROM`. En `.env`
    local (no se commitea): `TEAMUP_SMTP_HOST=127.0.0.1`, `TEAMUP_SMTP_PORT=1025`,
    `TEAMUP_SMTP_FROM=teamup@localhost`.

- [ ] **Paso 5:** `go test ./...` y `go vet ./...` desde `server/` → PASS;
  `docker compose config` sin errores.

- [ ] **Paso 6: Commit** `feat: mailer SMTP o log y Mailpit para desarrollo (login)`.

---

### Tarea 4: Login por email en el server

**Files:**
- Create: `server/internal/api/email_login.go`
- Create: `server/internal/api/email_login_test.go`
- Modify: `server/internal/api/server.go` (`Deps.Mailer`, rutas), `server/internal/api/auth.go`,
  `server/internal/api/respond.go`, `server/internal/api/api_test.go` (harness)
- Modify: `server/internal/auth/provider.go`
- Create: `server/internal/auth/provider_test.go`
- Modify: `server/cmd/server/main.go`

**Interfaces:**
- Consumes: store de la Tarea 2; `mail.Mailer`, `mail.Message` de la Tarea 3.
- Produces:
  ```go
  // respond.go
  CodeInvalidCode  = "invalid_code"
  CodeNameRequired = "name_required"
  // server.go
  Deps.Mailer mail.Mailer   // nil = mail.LogMailer{Log: logger}
  // email_login.go
  const emailCodeTTL = 5 * time.Minute
  func newEmailCode() (string, error)          // 8 chars Crockford, crypto/rand, sin guion
  func normalizeEmailCode(raw string) string   // mayúsculas, sin '-' ni espacios
  func formatEmailCode(code string) string     // "ABCD-EFGH"
  func hashEmailCode(email, code string) string
  func (s *Server) handleAuthMethods(w, r)     // GET  /v1/auth/methods (sin auth)
  func (s *Server) handleEmailSend(w, r)       // POST /v1/auth/email/send (sin auth)
  func (s *Server) grantEmailCode(w, r, req tokenRequest)
  // tokenRequest suma: Email, Name string
  ```
- Textos fijos del email de código: asunto `Your teamup sign-in code: <ABCD-EFGH>`; cuerpo
  ```
  Your teamup sign-in code is:

  ABCD-EFGH

  It expires in 5 minutes.

  If you didn't try to sign in, ignore this email.
  ```
- Mensajes de `429`: por email en el último minuto, `too many codes requested; try again in 1 minute`;
  por email o IP en la última hora, `too many codes requested; try again in 1 hour`.

- [ ] **Paso 1: Harness.** En `api_test.go`, `type fakeMailer struct { mu sync.Mutex; sent []mail.Message; fail error }`
  con `Send` que guarda o devuelve `fail`; `harness.mail *fakeMailer` pasado en `Deps.Mailer`.
  Helper `func (h *harness) lastCode(email string) string` que saca el código del asunto del
  último mensaje a ese email; `func (h *harness) sendCode(email string) result`;
  `func (h *harness) verifyCode(email, code, name string) result` (grant `email_code`,
  `deviceId: "device-1"`).

- [ ] **Paso 2: Tests que fallan** en `email_login_test.go` (todos con `h.now` controlado):
  - `TestAuthMethods`: sin OAuth → `{"methods":["email"]}`; con GitHub configurado →
    `["email","github"]`. `GET /v1/auth/google/start?...` sin Google → `404 not_found`.
  - `TestEmailSignInExistingUser`: un usuario del fixture; `sendCode` → 204 y un mensaje;
    `verifyCode` con el código → 200, `user.id` es el del fixture; queda una identidad
    `email` con `ProviderUserID` = el email; el mismo código otra vez → `400 invalid_code`.
  - `TestEmailSignInNewUserNeedsName`: `new@example.com` → `verifyCode` sin nombre →
    `400 name_required`; con `name: "   "` → `name_required`; con 81 caracteres → `400 bad_request`;
    con `"New Person"` → 200, el usuario tiene `name` `New Person` e iniciales `NP`. (El
    `name_required` no consumió el código ni sumó intento.)
  - `TestEmailCodeNormalization`: `sendCode(" User@Example.com ")` y `verifyCode("user@example.com", lower(code[:4]) + " " + lower(code[4:]), "")` → 200.
  - `TestEmailCodeWrongThreeTimes`: tres códigos incorrectos → `invalid_code` cada vez; el
    correcto después → `invalid_code`.
  - `TestEmailCodeExpired`: avanzar `h.now` 5 min → `invalid_code`.
  - `TestEmailCodeReplacedByNewer`: dos `send` separados por 61 s; el primer código →
    `invalid_code`, el segundo → 200.
  - `TestEmailSendRateLimits`: segundo `send` antes de 1 min → `429 rate_limited` con
    `try again in 1 minute` y sin mensaje nuevo; seis `send` separados por 61 s → el sexto
    429 con `1 hour`; 21 emails distintos desde el mismo cliente (misma IP `127.0.0.1`) → el
    21.º 429. Una fila de hace 25 h ya no cuenta y se borró.
  - `TestEmailSendSameAnswerForUnknownEmail`: un email del fixture y uno inexistente → los
    dos `204` con cuerpo vacío.
  - `TestEmailSendMailFailure`: `h.mail.fail = errors.New("smtp down")` → `500 internal`; el
    `send` siguiente antes de 1 min → 429 (la fila quedó).
  - `TestEmailSendRejectsBadEmail`: `"nope"` → `400 bad_request`.
  - `TestEmailAndGitHubLinkSameUser`: entrar por email con `new@example.com` + nombre, después
    `authorize()` + `redeem` con el `fakeProvider` cuyo perfil tiene `new@example.com` → mismo
    `user.id`. Y al revés en otro harness: GitHub primero, email después → mismo id, `name`
    ignorado.
  - `TestEmailCodeConcurrentRedeem`: dos `verifyCode` en goroutines con el mismo código →
    exactamente un 200 y un `400 invalid_code`.
  - `provider_test.go`, `TestGitHubProfileUsesVerifiedPrimaryEmail`: un `httptest` que
    responde `/user` con `email: "public@example.com"` y `/user/emails` con
    `[{public, primary:false, verified:true}, {main@example.com, primary:true, verified:true}]`
    → `Profile.Email == "main@example.com"`. Con primario no verificado → error.

- [ ] **Paso 3:** `go test ./internal/api/ ./internal/auth/` → FAIL.

- [ ] **Paso 4: Implementar.**
  - Rutas públicas: `r.Get("/auth/methods", ...)`, `r.Post("/auth/email/send", ...)`.
  - `handleAuthStart`: provider sin configurar → `404 not_found` (`provider %s is not configured`).
  - `handleEmailSend`: normalizar (`ToLower(TrimSpace)`), `validEmail`, límites con `s.now()`
    en el orden del spec, `DeleteEmailLoginCodesBefore(now-24h)`, `ConsumeEmailLoginCodes`,
    crear la fila (`id` con `crypto.RandomID("elc")`, IP con `net.SplitHostPort`), enviar,
    `204`. Fallo de envío → log `email code send failed` sin el código y `s.internal`.
  - `grantEmailCode`: validar `deviceId` como `grantAuthorizationCode`; `LatestEmailLoginCode`;
    comparar con `crypto.ConstantTimeEqual`; no coincide → `AddEmailLoginAttempt` y
    `invalid_code`. Coincide: `GetUserByEmail`; si no existe y no hay nombre →
    `name_required`; `ConsumeEmailLoginCode` (`ErrConflict` → `invalid_code`) **antes** de
    crear el usuario; crear el usuario (reusar la lógica de `createUser` con el nombre);
    `UpsertIdentity` con `ProviderEmail`; `issueSession`.
  - `upsertUserFromProfile`: comentario actualizado (la regla es normativa); sin cambio de
    lógica.
  - `GitHubProvider.FetchProfile`: siempre `/user/emails`, primario y verificado; `/user` sólo
    para id, login, nombre y avatar.
  - `main.go`: `Mailer: mail.New(cfg.SMTP, log)` en `api.Deps`.

- [ ] **Paso 5:** `go test ./...` desde `server/` → PASS.

- [ ] **Paso 6: Commit** `feat: login por código de email y vinculación por email verificado (login)`.

---

### Tarea 5: Invitaciones en el server

**Files:**
- Modify: `server/internal/api/projects.go`, `server/internal/api/tenancy.go`,
  `server/internal/api/server.go`
- Create: `server/internal/api/invitation_mail.go` (texto del email)
- Test: `server/internal/api/projects_test.go`

**Interfaces:**
- Consumes: `ListInvitationsForEmail`, `DeclineInvitation`, `Invitation.DeclinedAt` (Tarea 2);
  `s.mailer` (Tarea 4).
- Produces:
  ```go
  func invitationMessage(inviter, project string, role domain.OrgRole, email string, expires time.Time) mail.Message
  func (s *Server) handleMyInvitations(w, r)       // GET  /v1/invitations/mine
  func (s *Server) handleAcceptInvitationByID(w, r) // POST /v1/invitations/{id}/accept
  func (s *Server) handleDeclineInvitation(w, r)    // POST /v1/invitations/{id}/decline
  func (s *Server) acceptInvitation(w, r, inv *domain.Invitation, user *domain.User) // compartido con el aceptar por token
  ```
- Texto del email (exacto): asunto `<inviter> invited you to <project> on teamup`; cuerpo
  ```
  <inviter> invited you to join <project> on teamup as <role>.

  Open teamup and sign in with <email> to accept.

  This invitation expires on <January 2, 2006>.
  ```
  (fecha en UTC con ese layout).

- [ ] **Paso 1: Tests que fallan** en `projects_test.go`:
  - `TestInvitationEmailSent`: crear una invitación → 201 con `emailSent: true`; el
    `fakeMailer` tiene un mensaje a ese email cuyo asunto es
    `<nombre del admin> invited you to <proyecto> on teamup` y el cuerpo no contiene el token.
    Reemitir una vencida (avanzar 7 días) → otro mensaje y `emailSent: true`.
  - `TestInvitationEmailFailureKeepsInvitation`: `h.mail.fail` puesto → 201, `emailSent: false`,
    `token` presente, y el listado del admin la muestra.
  - `TestMyInvitations`: invitar a un usuario del fixture a dos proyectos y a otro email; el
    invitado ve dos filas, la más nueva primero, con `workspace.name`, `invitedBy.name` y
    `role`; otro usuario ve `[]`. Una vencida, una revocada y una rechazada no aparecen.
  - `TestAcceptInvitationByID`: el invitado acepta → 200 con `workspace`, y es miembro;
    otro usuario → `403 forbidden`; id inexistente, revocada, rechazada o vencida →
    `404 not_found`.
  - `TestDeclineInvitation`: el invitado rechaza → 204; otro usuario → 403; rechazar otra vez
    → 404. El listado del admin la trae con `declined: true` y `declinedAt`; `DELETE` → 404;
    `POST /v1/invitations/accept` con su token → 404.
  - `TestDeclineFreesConflict` (Foco 5): después de rechazar, invitar de nuevo al mismo email
    → 201; `GET /v1/invitations/mine` del invitado trae la nueva; el admin ve las dos.

- [ ] **Paso 2:** `go test ./internal/api/` → FAIL.

- [ ] **Paso 3: Implementar.**
  - `handleCreateWorkspaceInvitation`: después de guardar, `GetUser(m.UserID)` para el
    nombre, `s.mailer.Send(ctx, invitationMessage(...))`; error → log
    `invitation email failed` y `emailSent=false`. Respuesta
    `{"invitation", "token", "emailSent"}`.
  - `handleListInvitations`: DTO suma `Declined bool` y `DeclinedAt *time.Time`.
  - `handleRevokeInvitation` y `handleAcceptInvitation` (token): `DeclinedAt != nil` → 404.
  - Extraer el cuerpo de `handleAcceptInvitation` desde "already accepted" en
    `acceptInvitation`, para que el aceptar por id dé la misma respuesta.
  - Por id: `GetInvitation` (`ErrNotFound` o `WorkspaceID == ""` → 404); email distinto →
    403; revocada, rechazada o vencida sin aceptar → 404; después `acceptInvitation`.
  - Decline: misma carga y 403; vencida → 404; `DeclineInvitation(id, now)` (`ErrNotFound` →
    404); 204.
  - `mine`: `ListInvitationsForEmail(user.Email, now)`, y por fila `GetWorkspace` y `GetUser`
    del que invita (si el usuario ya no existe, `name` = `""`).
  - Rutas autenticadas: `r.Get("/invitations/mine", ...)`,
    `r.Post("/invitations/{invitationId}/accept", ...)`,
    `r.Post("/invitations/{invitationId}/decline", ...)`. `/invitations/accept` sigue igual:
    chi resuelve la ruta estática antes que el parámetro.

- [ ] **Paso 4:** `go test ./...` desde `server/` (y con `TEAMUP_TEST_DB_URL`) → PASS.

- [ ] **Paso 5: Commit** `feat: invitaciones con aviso por email, lista propia, aceptar y rechazar por id (login)`.

---

### Tarea 6: Desktop

**Files:**
- Modify: `desktop/internal/auth/client.go` (`EmailSend`, `EmailVerify`, `Methods`)
- Modify: `desktop/internal/auth/auth_test.go`
- Modify: `desktop/internal/fakeserver/fakeserver.go`
- Modify: `desktop/internal/localstore/store.go`, `desktop/internal/localstore/sqlite.go`,
  `desktop/internal/localstore/sqlite_test.go`
- Modify: `desktop/internal/syncsvc/workspace.go`, `loop.go`, `outbox.go` (+ un test en `live_test.go`)
- Modify: `desktop/internal/bridge/bridge.go`, `bridge/errors.go`, `bridge/projects.go`,
  `bridge/bridge_test.go`, `bridge/projects_test.go`
- Modify: `desktop/internal/shell/bridgeshim.go`

**Interfaces:**
- Consumes: endpoints de las Tareas 4 y 5; `BridgeApi` de la Tarea 1.
- Produces (`auth.Client`):
  ```go
  func (c *Client) Methods(ctx context.Context) ([]string, error)          // GET /v1/auth/methods, sin token
  func (c *Client) EmailSend(ctx context.Context, email string) error       // POST /v1/auth/email/send, sin token
  func (c *Client) EmailVerify(ctx context.Context, email, code, name string) error
      // grant email_code con c.DeviceID y c.DeviceName (como SignIn); guarda el par bajo c.mu
      // con storeLocked. Errores HTTP como *HTTPError (el código del server intacto).
  ```
  Desvío menor del spec: `EmailVerify` toma device id y nombre de los campos del `Client`,
  igual que `SignIn`, en lugar de recibirlos como parámetros.
- Produces (`localstore.Store`):
  ```go
  SaveLastSignIn(ctx context.Context, email string) error // upsert reason='active'
  MarkSignInExpired(ctx context.Context) error            // reason='expired' where reason='active'
  LastSignIn(ctx context.Context) (email, reason string, found bool, err error)
  ClearLastSignIn(ctx context.Context) error
  ```
  Migración local nueva al final de `migrations`:
  `create table last_sign_in (id integer primary key check (id = 1), email text not null, reason text not null)`.
- Produces (`syncsvc.Config`): `OnSignedOut func()` — se llama una vez, en la goroutine del
  loop, cuando `run` o `drainLoop` terminan por `auth.ErrSignedOut`.
- Produces (`Bridge`): `AuthMethods() (json.RawMessage, error)` (`{"methods":[...]}`),
  `EmailSend(email string) error`, `EmailVerify(email, code, name string) (json.RawMessage, error)`,
  `CancelSignIn() error`, `SignedOutReason() (json.RawMessage, error)`,
  `ListMyInvitations() (json.RawMessage, error)`, `AcceptInvitationByID(id string) (json.RawMessage, error)`,
  `DeclineInvitation(id string) error`. Evento `auth:expired` con payload `nil`.
- `fakeserver` suma: rutas `GET /v1/auth/methods` (`["email","github"]`),
  `POST /v1/auth/email/send` (204), el grant `email_code` en `handleToken` (código
  `ABCD-EFGH` → tokens como `authorization_code`; otro → `400 invalid_code`), y
  `GET /v1/invitations/mine`, `POST /v1/invitations/{id}/accept|decline` vía `handleOrg`.
  Knobs: `SetNameRequired(bool)` (el grant responde `400 name_required` si `name` viene
  vacío) y `RejectRefresh(bool)` (el grant `refresh_token` responde 401), salvo que ya exista
  uno equivalente.

- [ ] **Paso 1: Tests que fallan.**
  - `auth_test.go`, `TestEmailVerifyStoresRefreshToken`: `EmailVerify` con `ABCD-EFGH` deja el
    refresh en el `MemKeychain` y `AccessToken` funciona; con otro código devuelve un
    `*HTTPError` con `Code == "invalid_code"`.
  - `sqlite_test.go`, `TestLastSignIn`: sin fila `found == false`; `SaveLastSignIn` →
    `active`; `MarkSignInExpired` → `expired` con el mismo email; `MarkSignInExpired` sin fila
    no crea nada; `ClearLastSignIn` la borra.
  - `bridge_test.go`:
    - `TestEmailVerifyRemembers`: `EmailVerify` devuelve `/me`, la caché `Me` queda guardada
      y `LastSignIn` es `active` con el email de `/me`. Con `SetNameRequired(true)` y sin
      nombre, el error tiene `Code == "name_required"`.
    - `TestCancelSignIn` (Foco 4): `OpenBrowser` que no hace nada; `SignIn("github")` en una
      goroutine; `CancelSignIn()` → el `SignIn` vuelve con `Code == "cancelled"` en menos de
      1 s. Después, `CancelSignIn()` sin nada en curso devuelve nil, y un `SignIn` nuevo
      completado por el test (usando el flujo del fakeserver) termina bien.
    - `TestSessionRejectedMarksExpired`: entrar, `RejectRefresh(true)`, invalidar el access
      token; `Session()` → `null`; `SignedOutReason()` →
      `{"reason":"expired","email":"<email de /me>"}`.
    - `TestSignOutClearsReason`: entrar, `SignOut()`, `SignedOutReason()` →
      `{"reason":"none","email":null}`.
    - `TestSyncSignedOutEmitsAuthExpired` (Foco 3): entrar, abrir dos workspaces
      (`Snapshot` + `Resume`), `RejectRefresh(true)` y `ExpireAccessTokens()` y cortar los
      streams; el emisor falso recibe `auth:expired` antes de 5 s, no hay deadlock, y
      `SignedOutReason()` es `expired`.
    - `TestMethodSetMatchesBridgeApi`: la lista `want` suma `AcceptInvitationByID`,
      `AuthMethods`, `CancelSignIn`, `DeclineInvitation`, `EmailSend`, `EmailVerify`,
      `ListMyInvitations`, `SignedOutReason`.
  - `projects_test.go`: los tres métodos de invitaciones llegan como
    `GET /v1/invitations/mine `, `POST /v1/invitations/inv-1/accept `,
    `POST /v1/invitations/inv-1/decline `.

- [ ] **Paso 2:** `go test ./...` desde `desktop/` → FAIL.

- [ ] **Paso 3: Implementar.**
  - `Bridge` suma `signInCancel context.CancelFunc` bajo `b.mu`. `SignIn` lo guarda al
    empezar y lo borra al terminar sólo si sigue siendo el suyo; si termina con
    `ctx.Err() == context.Canceled`, devuelve `&Error{Code: "cancelled", Message: "sign-in cancelled"}`.
  - `remember` llama a `SaveLastSignIn` con `user.email` de `/me`.
  - `Session()`: cuando `Restore` da `false`, `MarkSignInExpired` antes de `ClearMe`.
  - `SignOut()`: también `ClearLastSignIn`.
  - `workspace()`: `OnSignedOut: func() { go b.sessionExpired() }`. `sessionExpired`:
    `stopWorkspaces()`, `MarkSignInExpired`, `b.emit.Emit("auth:expired", nil)`. La
    goroutine es lo que evita el deadlock del Foco 3.
  - `AcceptInvitationByID` llama a `refreshMe()` como `AcceptInvitation`.
  - `shell.Methods` suma los ocho nombres.

- [ ] **Paso 4:** `go test ./...` y `go vet ./...` desde `desktop/` → PASS.

- [ ] **Paso 5: Commit** `feat: login por email, cancelar el navegador y sesión expirada en el desktop (login)`.

---

### Tarea 7: Pantalla de login

**Files:**
- Create: `frontend/src/shared/components/SignIn.tsx`
- Create: `frontend/src/shared/components/SignIn.test.tsx`
- Modify: `frontend/src/store/session.tsx`, `frontend/src/store/session.test.tsx`
- Modify: `frontend/src/store/workspace.tsx`
- Modify: `frontend/src/shared/components/BootScreen.tsx`
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes: `WorkspaceClient` de la Tarea 1 (vía `import { client } from '../../client'`, como
  `Start.tsx`).
- Produces:
  ```ts
  export function formatCode(raw: string): string
    // mayúsculas, sólo [0-9A-Z], máximo 8, guion después del 4.º si hay más de 4
  export function SignIn(props: {
    expiredEmail: string | null   // no null = muestra la línea de sesión expirada y precarga el email
    onSignedIn: (session: Session) => void
  }): JSX.Element
  ```
- Decisión: `SignIn` lo dibuja sólo `SessionProvider`. `WorkspaceProvider` siempre vive debajo
  de una sesión; si `client.session()` le devuelve `null`, queda en error `Signed out` y no
  llama a `signIn`. `BootScreen` pierde el estado `signed-out`.

- [ ] **Paso 1: Tests que fallan** en `SignIn.test.tsx` (con el `FakeClient` mockeado como en
  los tests de `Start`):
  - `formatCode`: `'abcd efgh'` → `'ABCD-EFGH'`, `'ABCD-EFGH-XY'` → `'ABCD-EFGH'`, `'ab'` → `'AB'`.
  - Inicio: con `methodsValue = ['email', 'github', 'google']` se ven `Continue with GitHub`,
    `Continue with Google`, `or`, el campo con foco y `Continue with email`; con `['email']`
    no hay providers ni `or`. Ningún botón tiene la clase de la variante primaria.
  - Email: escribir `user@example.com` + Enter → `emailSend('user@example.com')`, paso
    `Check your email` con `We sent a code to user@example.com. It expires in 5 minutes.`
  - Código: pegar `abcd-efgh` muestra `ABCD-EFGH`; `Sign in` llama a
    `emailVerify('user@example.com', 'ABCD-EFGH')` y `onSignedIn` recibe la sesión.
    `invalid_code` → `That code is invalid or expired.` en `.form-error`; `rate_limited` con
    mensaje → ese mensaje. Durante la llamada `Sign in` está deshabilitado.
  - Resend (fake timers): `Resend in 60s` deshabilitado; tras 18 s `Resend in 42s`; tras 60 s
    `Resend code` habilitado y llama otra vez a `emailSend`.
  - `Use a different email` vuelve al inicio con el email en el campo.
  - Nombre: `emailVerify` rechaza `name_required` → `What's your name?` y la línea; con
    `Ana` + `Continue` → `emailVerify(email, 'ABCD-EFGH', 'Ana')`. Si ese rechaza
    `invalid_code`, vuelve a `Check your email` con el error.
  - Navegador: `Continue with GitHub` → `Continue in your browser`,
    `Finish signing in with GitHub, then come back here.`; `Cancel` llama a `cancelSignIn` y
    vuelve al inicio sin error aunque `signIn` rechace `cancelled`.
  - Expirada: `expiredEmail="user@example.com"` → `Your session expired. Sign in again.` y el
    campo con ese email.
- `session.test.tsx`:
  - `it('shows the sign-in screen without opening the browser when there is no session')`:
    `sessionValue = null` → se ve `Sign in to teamup` y `signIn` no fue llamado.
  - `it('shows the expired line on boot when the session was rejected')`:
    `reasonValue = { reason: 'expired', email: 'user@example.com' }`.
  - `it('auth:expired closes terminals and shows the expired line')`: con sesión y un
    proyecto abierto, `emitAuthExpired()` → `terminal.closeAll` llamado, sin `LeaveDialog`, y
    la línea con el email de la sesión.
  - El test existente de `signOut` pasa a esperar `SignIn` sin la línea de expirada.

- [ ] **Paso 2:** `npx vitest run src/shared/components/SignIn.test.tsx src/store/session.test.tsx` → FAIL.

- [ ] **Paso 3: Implementar.**
  - `SignIn`: estado `{ step: 'start' | 'code' | 'name' | 'browser', email, code, name, provider, error, busy }`;
    `authMethods()` al montar (si falla, sólo `email`). Errores por `ApiError.code`. El paso
    `browser` llama a `signIn(provider)`; un rechazo con `cancelled` o después de Cancel no
    muestra error. Copy exacta de "Restricciones globales".
  - `session.tsx`: `start` → `session()`; si es `null`, `signedOutReason()` y estado
    `signed-out` con `expiredEmail`. Efecto `client.onAuthExpired` al montar: cerrar
    terminales y proyecto como `closeProject`, `setSession(null)`, `expiredEmail` =
    email de la sesión que había. `signOut` deja `expiredEmail = null`.
  - `workspace.tsx`: sin sesión, `setBoot({ status: 'error', message: 'Signed out' })`.
  - CSS: `.sign-in` (columna de 280 px dentro de `.boot-screen`, `gap` y tamaños con los
    tokens existentes), `.sign-in-or` en `--text-3`, `.sign-in-code` con `font-family: var(--mono)`.
    Sin colores nuevos.

- [ ] **Paso 4:** `npx vitest run`, `npx tsc -b`, `npm run lint` → PASS.

- [ ] **Paso 5: Commit** `feat: pantalla de login con email, GitHub y Google (login)`.

---

### Tarea 8: Invitaciones en la UI

**Files:**
- Create: `frontend/src/shared/components/PendingInvitations.tsx`
- Create: `frontend/src/shared/components/PendingInvitations.test.tsx`
- Modify: `frontend/src/shared/components/Start.tsx` (montarla al principio de la columna de
  Recent, antes de `<section className="start-recent">`)
- Modify: `frontend/src/shared/components/settings/Invitations.tsx`
- Modify: el test existente de Settings → Invitations (`views/Settings.test.tsx`)
- Modify: `frontend/src/index.css`

**Interfaces:**
- Consumes: `listMyInvitations`, `acceptInvitationById`, `declineInvitation`,
  `createInvitation(...).emailSent`, `PendingInvitation.declined` (Tarea 1); `useSession()`
  (`openProject`, `refresh`).
- Produces: `export function PendingInvitations(): JSX.Element | null` — sin props.

- [ ] **Paso 1: Tests que fallan.**
  - `PendingInvitations.test.tsx`: con `myInvitations` vacío no hay sección; con dos, una
    sección `Invitations` con `<proyecto>`, `from <nombre> · member`, `Accept` y `Decline`.
    `Accept` → `acceptInvitationById(id)`, `refresh`, `openProject(workspace.id)`. `Decline` →
    `declineInvitation(id)` y la fila desaparece. Un rechazo muestra el mensaje en
    `.form-error`. Los botones se deshabilitan durante su llamada.
  - Settings → Invitations: una fila con `declined: true` muestra `Declined` y no tiene
    `Revoke`; crear con `emailSent: false` muestra `Email not sent; share the token.` junto
    al token; con `true`, `Invitation sent to <email>.` y el token sigue visible.

- [ ] **Paso 2:** `npx vitest run src/shared/components/PendingInvitations.test.tsx src/views/Settings.test.tsx` → FAIL.

- [ ] **Paso 3: Implementar** `PendingInvitations` (lee al montarse; filas como
  `.start-project`, botones `Button` default), el montaje en `Start.tsx` y los dos cambios de
  `Invitations.tsx` (el texto `Share this token; it is shown only once.` sigue).

- [ ] **Paso 4:** `npx vitest run`, `npx tsc -b`, `npm run lint` → PASS.

- [ ] **Paso 5: Commit** `feat: invitaciones pendientes en Home y estado Declined en Settings (login)`.

---

### Tarea 9: Verificación final

- [ ] **Paso 1: Suites.** `go test ./...` en `server/` con `TEAMUP_TEST_DB_URL`, y en
  `desktop/`; `npx vitest run`, `npx tsc -b`, `npm run lint` y `npm run build` en `frontend/`.
  Todo en verde; si algo falla, se arregla en la tarea que lo introdujo.

- [ ] **Paso 2: Recorrido a mano** con `docker compose up -d --wait` (Postgres + Mailpit),
  el server con `.env` y la desktop (`desktop/scripts/build-frontend.sh` y
  `go run ./cmd/teamup`). Los ocho pasos del spec (Tarea 9 del spec), en orden: primer
  arranque sin navegador; email nuevo con código desde `http://127.0.0.1:8025` y nombre;
  salir; GitHub con el mismo email = mismo usuario; invitar otro email, aviso en Mailpit,
  aparece en Home, Accept; invitar de nuevo y Decline, el admin ve `Declined`; revocar la
  sesión en la DB (`update device_sessions set revoked_at = now()`) y la app vuelve al login
  con la línea de expirada; Cancel en el paso del navegador.

- [ ] **Paso 3: Capturas** de los cuatro pasos de `SignIn` y de la sección `Invitations` en
  Home, en tema claro y oscuro, a 800×560 y 1280×800. Revisar en la cascada CSS que
  `.boot-screen`, `.sign-in` y sus inputs no hereden reglas de otras vistas.

- [ ] **Paso 4:** `docs/ROADMAP.md` marca la fase como hecha; lo que quede menor va a
  `docs/PENDIENTES.md`. Commit `docs: login con email y GitHub cerrada (login)`.

- [ ] **Paso 5:** reconstruir el frontend y relanzar la desktop.
