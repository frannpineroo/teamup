# Login con email y GitHub

Spec de la fase "Login con email y GitHub", la primera de las que el roadmap pone después de
R5b. Hoy la app no tiene pantalla de login: al arrancar entra directamente con GitHub. Esta
fase agrega:

- una pantalla de login;
- login por email con un código de un solo uso (OTP);
- Google en la UI cuando el server lo tiene configurado;
- envío de emails por SMTP;
- invitaciones a proyectos que avisan por email y que se aceptan desde Home sin token.

Toca el server, el desktop (bridge) y el frontend. También cambia
[`shared/api.md`](../../../shared/api.md) y [`shared/entities.md`](../../../shared/entities.md),
con una migración nueva. El apartado [Cambios en los specs normativos](#cambios-en-los-specs-normativos)
dice exactamente qué cambia.

## Contexto

Estado comprobado en el código el 2026-10-25:

- **Arranque.** `frontend/src/store/session.tsx:49` y `frontend/src/store/workspace.tsx:503`
  llaman a `client.signIn('github')` cuando no hay sesión. `Bridge.SignIn`
  (`desktop/internal/bridge/bridge.go:94`) corre el flujo PKCE de
  `desktop/internal/auth/pkce.go`: abre el navegador del sistema, escucha en un loopback
  `127.0.0.1` y canjea el código. Al terminar, `remember` guarda `GET /v1/me` en la tabla
  `me` del SQLite local. La espera dura como mucho `LoginTimeout` (5 min) y hoy no se puede
  cancelar.
- **Salir.** `BootScreen` (`shared/components/BootScreen.tsx`) tiene un estado
  `signed-out` ("Signed out" + botón Sign in). Sign out está en `ProfileMenu.tsx` y en
  `settings/Account.tsx`; si hay terminales vivas, Account pide confirmación.
  `Bridge.SignOut` (`bridge.go:146`) para los sync loops, revoca la sesión y borra `me`.
- **Sesión rechazada.** Al arrancar, `Bridge.Session()` (`bridge.go:67`) llama a `Restore`;
  si no hay sesión válida, borra `me` y devuelve `null`. El frontend no puede distinguir
  "expiró" de "nunca entró". En mitad del uso, un refresh rechazado solo se ve en el estado
  de sync (`syncsvc/loop.go:70`, `outbox.go:46`: `Status{"error", "signed out"}`); el
  frontend no reacciona a eso.
- **Cambio de usuario en el dispositivo.** `localstore.ClaimOwner` (`sqlite.go:345`) borra
  `snapshots`, `ops` y `outbox` cuando entra un usuario distinto del anterior. Las ops sin
  enviar de una persona nunca salen con el token de otra. `device_workspaces` (las carpetas
  de los clones) se conserva porque es del dispositivo. Esta fase no lo cambia.
- **Providers.** `server/internal/auth/provider.go` implementa `github` y `google`. Google
  exige `email_verified` (`provider.go:287`). GitHub toma el email público de `/user` sin
  flag de verificado, y solo mira el flag cuando cae a `/user/emails` (`provider.go:192`).
  Endpoints: `/v1/auth/{provider}/start|callback` y `POST /v1/auth/token`.
- **Vinculación por email.** Ya existe en el código aunque el spec no la fija:
  `upsertUserFromProfile` (`server/internal/api/auth.go:205`) vincula una identidad nueva al
  usuario que tenga el mismo email. En `docs/PENDIENTES.md` figura como decisión abierta.
- **Plazos.** `refreshTokenTTL = 30 * 24 * time.Hour` (`auth.go:24`). Cada rotación crea la
  sesión nueva con `expires_at = now + 30 días` (`issueSession`, `auth.go:446`), así que el
  plazo ya es deslizante. Las invitaciones duran 7 días (`api.md`). En PENDIENTES figura
  como decisión abierta.
- **Invitaciones (fase 10).** El admin crea la invitación en Settings → Invitations
  (`settings/Invitations.tsx`) y ve un token una sola vez para copiarlo a mano. El invitado
  lo pega en `Start.tsx` (`client.acceptInvitation(token)`). El server no envía ningún email.
- **Configuración.** `.env.example` no tiene ninguna variable de email. Con
  `TEAMUP_DB_URL` puesto, el server no arranca sin `TEAMUP_JWT_SECRET` y
  `TEAMUP_ENCRYPTION_KEY`.
- **Bridge.** Cada método nuevo va en `Bridge`, en `shell.Methods` (`bridgeshim.go`) y en
  `TestMethodSetMatchesBridgeApi`. El frontend lo declara en `client/bridgeClient.ts` y en
  `client/types.ts`, y `test/fakeClient.ts` lo simula.
- **Estilo.** La pantalla de arranque usa `.boot-screen` (grid centrado), `.boot-logo` (la
  `t` en un cuadrado `--sel`), `h1` de 24 px y `Button`. Capturas de la pantalla "Signed out"
  en los dos temas y tamaños: fondo plano, fuente del sistema, sin color. Los inputs usan la
  regla global `input` (`--hover`, borde `--line`, radio 6 px).

## Objetivo

1. Al arrancar sin sesión, la app muestra una pantalla de login en vez de abrir el navegador
   sola.
2. Se puede entrar con email + código, con GitHub y, si el server lo tiene configurado, con
   Google.
3. Una persona tiene un solo usuario aunque entre por métodos distintos, siempre que el email
   verificado sea el mismo.
4. Las invitaciones a un proyecto avisan por email, y el invitado las ve y las acepta desde
   Home sin pegar ningún token.

## Fuera de alcance

- Contraseñas, magic links y 2FA.
- Vincular o desvincular métodos a mano desde Settings, o cambiar el email de un usuario.
- Un botón "Switch account" aparte: Sign out lleva a la pantalla de login, y eso alcanza.
- Plantillas HTML de email: los emails son texto plano.
- Proveedores de email por API (Resend, Postmark): solo SMTP. Cualquiera de esos
  proveedores se usa por SMTP.
- Cualquier vista web: el producto es solo de escritorio.
- Usuarios de demo o mock en el seed, en los tests de UI o en cualquier otro lado.

## Decisiones

Las tomó el usuario en el brainstorming, salvo las marcadas **[decisión del diseño]**.

| Tema | Decisión |
| --- | --- |
| Método de email | Código OTP que se escribe en la app (sin navegador ni loopback) |
| Código | 8 caracteres, TTL 5 min, uso único, máximo 3 intentos |
| Alfabeto del código | Crockford base32 (`0-9 A-Z` sin `I L O U`); se muestra `ABCD-EFGH` y al verificar se ignoran guiones, espacios y mayúsculas/minúsculas **[decisión del diseño]** |
| Límites de envío | 1 por minuto y 5 por hora por email; 20 por hora por IP |
| Enumeración | `send` responde igual exista o no el email; el usuario se crea al verificar |
| Envío | SMTP genérico con `net/smtp`, variables `TEAMUP_SMTP_*` |
| Sin SMTP, memstore | El server escribe el código en su log |
| Sin SMTP, Postgres | El server no arranca |
| SMTP local | Mailpit en `compose.yaml`, solo en `127.0.0.1` |
| Google | Se ofrece solo si el server lo tiene configurado (`GET /v1/auth/methods`) |
| Vinculación | Mismo email verificado = mismo usuario, entre email, GitHub y Google |
| Identidad email | Fila en `identities` con `provider = 'email'` |
| Usuario nuevo por email | Se pide el nombre después del código |
| Botones de la pantalla | Ninguno primario: todos con la variante `default` |
| Sesión expirada | Pantalla de login con una línea "Your session expired. Sign in again." y el email anterior ya escrito |
| Invitaciones | Email de aviso **y** lista de invitaciones pendientes en Home con Accept/Decline |
| Email de invitación | Sin token: dice quién invita, a qué proyecto y que entres con ese email **[decisión del diseño]** |
| Rechazar invitación | Columna nueva `declined_at`; el admin la ve como "Declined" **[decisión del diseño]** |
| `name_required` | Si el usuario es nuevo y falta el nombre, el server responde `name_required` sin consumir el código ni contar intento; la app pide el nombre y repite la misma llamada **[decisión del diseño]** |
| Conteo de límites | Se cuentan filas de `email_login_codes` en el store, no en memoria del proceso, así valen con varias instancias **[decisión del diseño]** |

## Diseño

### Server: códigos por email

**Generación.** Cada código son 8 caracteres de Crockford base32 sacados con `crypto/rand`.
Se guarda `sha256(email + ":" + código normalizado)` en hex; el código en claro solo existe
en el email (o en el log, sin SMTP). El código normalizado es en mayúsculas, sin guiones ni
espacios. **[decisión del diseño]**

**`POST /v1/auth/email/send`**, con el cuerpo `{ "email": "..." }`:

1. Pone el email en minúsculas y quita espacios. Si no parece un email (contiene `@`, a lo
   sumo 254 bytes), responde `400 bad_request`.
2. Comprueba los límites contando filas de `email_login_codes`:
   - del mismo email en el último minuto (máx. 1) y en la última hora (máx. 5);
   - de la misma IP en la última hora (máx. 20).

   Si se pasa alguno, responde `429 rate_limited` sin enviar nada. El mensaje dice cuándo
   volver a intentar ("try again in 1 minute").
3. Marca como consumidos (`consumed_at = now`) los códigos vivos de ese email, crea uno nuevo
   con `expires_at = now + 5 min` y `attempts = 0`, y lo envía.
4. Responde `204`, exista o no un usuario con ese email.

Si el envío por SMTP falla, la fila queda (cuenta para los límites) y el endpoint responde
`500 internal`. El log dice por qué, sin el código. **[decisión del diseño]**

La IP es la de `r.RemoteAddr`. El server no confía en `X-Forwarded-For` mientras no exista
configuración de proxy. **[decisión del diseño]**

**Canje: `POST /v1/auth/token` con `grantType: "email_code"`**:

```json
{ "grantType": "email_code", "email": "...", "code": "ABCD-EFGH",
  "deviceId": "...", "deviceName": "...", "name": "Ana García" }
```

`name` es opcional. El server busca el código vivo más reciente de ese email: sin consumir,
con `expires_at > now` y `attempts < 3`. Después:

- Si no hay código vivo, o el hash no coincide, responde `400 invalid_code` ("invalid or
  expired code"). Si no coincide, además suma 1 a `attempts`. Al llegar a 3 intentos el
  código queda muerto y hay que pedir otro. El mensaje es siempre el mismo y no dice cuál
  de los casos fue.
- Si coincide y no existe usuario con ese email:
  - con `name` vacío (después de `TrimSpace`), responde `400 name_required`, sin consumir el
    código ni sumar intento;
  - con `name` (1–80 caracteres), crea el usuario (`email`, `name`, iniciales derivadas como
    en `createUser`) y sigue.
- Si coincide y el usuario existe, ignora `name`.
- En los dos casos que siguen: marca el código como consumido, hace upsert de la identidad
  `provider = 'email'` (`provider_user_id` = email; tokens del provider en null), y responde
  como los otros grants (`issueSession`).

Marcar el código como consumido y sumar intentos son operaciones atómicas del store (un
`UPDATE ... WHERE consumed_at IS NULL AND attempts < 3`). Dos canjes simultáneos del mismo
código: uno gana y el otro recibe `invalid_code`.

**Limpieza.** Las filas de `email_login_codes` con `created_at` de hace más de 24 h se borran
de forma perezosa en cada `send`. **[decisión del diseño]**

### Server: métodos

**`GET /v1/auth/methods`** (sin auth) responde `{ "methods": ["email", "github", "google"] }`
en ese orden fijo:

- `email` está siempre, porque con Postgres el server exige SMTP y con memstore usa el log;
- `github` y `google` están solo si el server tiene su client id y secret.

`GET /v1/auth/{provider}/start` de un provider sin configurar responde `404 not_found`
**[decisión del diseño]**.

### Server: vinculación de identidades

La regla actual pasa a ser normativa y se extiende a `email`. Al entrar por cualquier
método:

1. Si existe la identidad `(provider, provider_user_id)`, el usuario es el dueño de esa
   identidad.
2. Si no, se busca un usuario cuyo `users.email` coincida con el email verificado del método.
   Si existe, se le agrega la identidad.
3. Si no, se crea el usuario. Para `email` hace falta `name` (ver arriba). Para
   GitHub/Google, el nombre sale del perfil, como hoy.

El email que se usa para vincular tiene que estar verificado por el provider. Para GitHub,
`FetchProfile` deja de tomar el email público de `/user` y siempre usa el primario
verificado de `/user/emails`; si no hay, el login falla como hoy. **[decisión del diseño]**

`users.email` no cambia nunca por un login. Si alguien entra con GitHub y su email primario
es distinto del que usó por código, son dos usuarios distintos. Es lo esperado mientras no
haya vinculación manual.

### Server: SMTP

Paquete nuevo `server/internal/mail` con una interfaz pequeña y dos implementaciones:

```go
type Mailer interface {
	Send(ctx context.Context, msg Message) error
}

type Message struct {
	To      string
	Subject string
	Text    string
}
```

- `SMTPMailer` usa `net/smtp`: `PlainAuth` si `TEAMUP_SMTP_USER` no está vacío, y STARTTLS
  cuando el server lo ofrece. El puerto 465 usa TLS implícito. El cuerpo es texto plano UTF-8
  y `From` sale de `TEAMUP_SMTP_FROM`.
- `LogMailer` escribe destinatario, asunto y texto en el log del server, con un aviso al
  arrancar: `email: SMTP not configured, messages are logged`.

Arranque:

| `TEAMUP_DB_URL` | `TEAMUP_SMTP_HOST` | Resultado |
| --- | --- | --- |
| vacío (memstore) | vacío | `LogMailer` |
| vacío | puesto | `SMTPMailer` |
| puesto (Postgres) | vacío | el server no arranca: `TEAMUP_SMTP_HOST is required when TEAMUP_DB_URL is set` |
| puesto | puesto | `SMTPMailer` |

Si `TEAMUP_SMTP_HOST` está puesto y falta `TEAMUP_SMTP_FROM`, el server tampoco arranca.

Textos de los emails (en inglés, como la UI):

- Código: asunto `Your teamup sign-in code: ABCD-EFGH`. Cuerpo: el código, "It expires in 5
  minutes.", y "If you didn't try to sign in, ignore this email."
- Invitación: asunto `<nombre de quien invita> invited you to <proyecto> on teamup`. Cuerpo:
  quién invita, el proyecto, el rol, "Open teamup and sign in with <email> to accept." y la
  fecha de vencimiento. No lleva token ni link.

**`.env.example`.** Se agregan estas variables, con un comentario que dice que en desarrollo
apuntan a Mailpit:

```bash
# Email (sign-in codes and invitations). Required when TEAMUP_DB_URL is set.
# Local development: Mailpit from compose.yaml (host 127.0.0.1, port 1025, no user).
TEAMUP_SMTP_HOST=
TEAMUP_SMTP_PORT=587
TEAMUP_SMTP_USER=
TEAMUP_SMTP_PASSWORD=
TEAMUP_SMTP_FROM=
```

La línea 8 de `.env.example` ("in-memory store with demo data") se corrige: el memstore
arranca vacío.

**`compose.yaml`.** Servicio nuevo `mailpit` (imagen `axllent/mailpit` con versión fija):

- SMTP en `127.0.0.1:1025:1025` y bandeja web en `127.0.0.1:8025:8025`, siempre atados a
  loopback;
- sin volumen.

`AGENTS.md` suma Mailpit a la tabla y a los comandos de la base local, y dice que la bandeja
está en `http://127.0.0.1:8025`.

### Server: invitaciones

- **Aviso por email.** `POST /v1/workspaces/{id}/invitations` (creación o reemisión de una
  vencida) envía el email de invitación después de guardarla. Si el envío falla, la
  invitación queda creada, la respuesta sigue siendo `201` con el token, y se agrega
  `"emailSent": false`. Si sale bien, `"emailSent": true`. La UI de Invitations muestra "Email
  not sent; share the token" cuando es `false`. **[decisión del diseño]**
- **`GET /v1/invitations/mine`** (auth) devuelve
  `{ "invitations": [ { "id", "workspace": { "id", "name" }, "role", "invitedBy": { "id",
  "name" }, "createdAt", "expiresAt" } ] }`. Lista las invitaciones al email del usuario que
  no fueron aceptadas, revocadas ni rechazadas y no vencieron, de la más nueva a la más
  vieja.
- **`POST /v1/invitations/{id}/accept`** (auth) acepta por id, con las mismas reglas que
  `POST /v1/invitations/accept`. La invitación tiene que ser al email del usuario; si no,
  responde `403 forbidden`. Si no existe, está revocada, rechazada o vencida, responde `404
  not_found`. Devuelve la misma respuesta que la aceptación por token.
- **`POST /v1/invitations/{id}/decline`** (auth) pone `declined_at = now`. La invitación
  tiene que ser al email del usuario (si no, `403 forbidden`) y estar pendiente (si no, `404
  not_found`). Responde `204`.
- `POST /v1/invitations/accept` (token) sigue igual. Una invitación rechazada no se acepta
  por token: `404 not_found`.
- `GET /v1/workspaces/{id}/invitations` incluye las rechazadas con `"declined": true` (y
  `declinedAt`). `DELETE` de una rechazada responde `404 not_found`, como una revocada.
- Crear una invitación para un email con una invitación rechazada en el mismo proyecto
  funciona: la rechazada no cuenta para el `409 conflict`. El índice único parcial de
  `invitations` agrega `and declined_at is null`.

### Desktop

- `auth.Client` suma `EmailSend(ctx, email)` y
  `EmailVerify(ctx, email, code, deviceID, deviceName, name)`. Este último guarda el refresh
  token en el keychain igual que `SignIn`.
- `Bridge` suma:
  - `AuthMethods()`: `GET /v1/auth/methods`;
  - `EmailSend(email)`;
  - `EmailVerify(email, code, name)`: devuelve `GET /v1/me` y llama a `remember`, como
    `SignIn`;
  - `CancelSignIn()`: cancela el `SignIn` en curso, que termina con error `cancelled`. Hoy
    `SignIn` corre sobre `context.Background()` sin guardar nada para cancelarlo. `Bridge`
    pasa a guardar, bajo su mutex, la función `cancel` del `SignIn` en curso, y la borra al
    terminar. `CancelSignIn` sin un `SignIn` en curso no hace nada.
  - `SignedOutReason()`: devuelve `{ "reason": "expired" | "none", "email":
    string | null }`, leído del dato local de abajo.
- Los errores `invalid_code`, `name_required` y `rate_limited` llegan al frontend con su
  código, para que la UI los distinga.
- **Motivo y último email.** **[decisión del diseño]** Tabla local nueva (migración del
  SQLite de `localstore`): `last_sign_in (id integer primary key check (id = 1), email text
  not null, reason text not null)`. Se escribe en tres momentos:
  - Al entrar (en `remember`): `email` = el del usuario y `reason = 'active'`.
  - Cuando `Session()` encuentra la sesión rechazada (`Restore` devuelve false con una
    `last_sign_in` en `active`), o cuando un sync loop recibe `unauthorized` del refresh:
    `reason = 'expired'`. El email se conserva.
  - En `SignOut`: la fila se borra.

  `SignedOutReason()` responde según la fila:

  | Fila | Respuesta |
  | --- | --- |
  | `expired` | `expired` con el email |
  | sin fila | `none` |
  | `active` | `none` (sesión viva) |

  Así la línea "Your session expired" sale también en un arranque en frío con el token
  rechazado.
- **Aviso en mitad del uso.** Cuando un sync loop recibe `unauthorized` al refrescar, el
  bridge:
  1. para todos los loops (como `SignOut`, pero sin llamar a logout);
  2. marca `expired`;
  3. emite el evento nuevo `auth:expired`.

  El frontend escucha ese evento (lo declara en `client/types.ts` y lo simula
  `fakeClient`). No mira el estado de sync.

### Frontend

**Client.** `WorkspaceClient` suma:

```ts
authMethods(): Promise<AuthMethod[]>            // 'email' | 'github' | 'google'
emailSend(email: string): Promise<void>
emailVerify(email: string, code: string, name?: string): Promise<Session>
cancelSignIn(): Promise<void>
signedOutReason(): Promise<{ reason: 'expired' | 'none'; email: string | null }>
onAuthExpired(cb: () => void): () => void       // bridge event auth:expired
listMyInvitations(): Promise<MyInvitation[]>
acceptInvitationById(id: string): Promise<{ workspace: SessionWorkspace }>
declineInvitation(id: string): Promise<void>
```

`signIn(provider)` sigue igual. `AuthProvider` pasa a `'github' | 'google'` explícito para
OAuth, y `AuthMethod` agrega `'email'`.

**Arranque.**

- `session.tsx` y `workspace.tsx` dejan de llamar a `signIn('github')` solos.
- Sin sesión, el estado es `signed-out` y se muestra `<SignIn>` en vez de `BootScreen`. El
  estado `signed-out` de `BootScreen` desaparece.
- Los dos stores comparten la misma pantalla. La implementación decide cómo, sin duplicar el
  componente.

**`SignIn`** (componente nuevo en `shared/components/SignIn.tsx`). Reusa `.boot-screen`,
`.boot-logo`, `Button` e `input`. Todos los botones usan la variante `default`; ninguno es
primario. Ancho de columna fijo de 280 px. Textos en inglés. Tiene cuatro pasos y nunca
muestra un botón "Back":

1. **Inicio.** Logo, `Sign in to teamup`, la línea de sesión expirada si corresponde, y estos
   elementos en orden:
   - `Continue with GitHub` y `Continue with Google`, cada uno solo si está en `methods`;
   - la palabra `or` en `--text-3`, solo si hay algún provider;
   - el campo de email;
   - `Continue with email`.

   Enter en el campo envía. El campo tiene foco al abrir la pantalla.
2. **Código.** `Check your email`, y debajo `We sent a code to <email>. It expires in 5
   minutes.`. Después:
   - un campo de 8 caracteres en `--mono`, que acepta pegar `ABCD-EFGH` y agrega el guion
     solo;
   - `Sign in`;
   - `Use a different email`, que vuelve al inicio con el email escrito;
   - `Resend code`, deshabilitado 60 s con una cuenta atrás ("Resend in 42s").

   Un `invalid_code` muestra `That code is invalid or expired.` en `.form-error`. Un
   `rate_limited` muestra el mensaje del server.
3. **Nombre** (solo después de `name_required`). `What's your name?`, la línea `Your
   teammates see it in tasks, chats and mentions.`, el campo y `Continue`. Repite
   `emailVerify` con el mismo código y el nombre. Si el código venció mientras tanto
   (`invalid_code`), vuelve al paso 2 con el error.
4. **Navegador** (mientras corre `signIn(provider)`). `Continue in your browser` y la línea
   `Finish signing in with GitHub, then come back here.` (o Google), con el botón `Cancel`.
   Cancel llama a `cancelSignIn()` y vuelve al inicio sin mostrar error.

Los botones de cada paso se deshabilitan mientras su llamada está en vuelo (guard de doble
clic, como en el resto de la app).

**Sesión expirada.** Hay dos casos:

- **En mitad del uso.** Con el evento `auth:expired`, la app cierra las terminales y el
  proyecto, sin pedir confirmación porque ya no hay sesión.
- **Al arrancar.** Si `session()` devuelve `null`, la app consulta `signedOutReason()`.

En los dos casos, si el motivo es `expired`, `SignIn` muestra la línea `Your session
expired. Sign in again.` en `--text-3`, con el email precargado. Sign out a mano lleva a
`SignIn` sin esa línea ni email.

**Home: invitaciones pendientes.** Si `listMyInvitations()` devuelve algo, Home muestra arriba
de Recent una sección `Invitations` con una fila por invitación: `<proyecto>`, `from <nombre>
· <rol>`, y los botones `Accept` y `Decline` (variante `default`).

- `Accept` llama a `acceptInvitationById` y abre el proyecto, como hoy la aceptación por
  token en `Start.tsx`.
- `Decline` quita la fila.

Sin invitaciones, la sección no aparece. Home relee la lista al montarse. El campo de token de
`Start.tsx` sigue existiendo.

**Settings → Invitations.**

- Las rechazadas se ven con `Declined` en `--text-3`, en lugar de la fecha de vencimiento, y
  sin botón Revoke.
- Cuando la creación vuelve con `emailSent: false`, junto al token aparece `Email not sent;
  share the token.`. Con `true`, aparece `Invitation sent to <email>.` y el token sigue
  visible para quien prefiera pasarlo a mano.

## Cambios en los specs normativos

### `shared/api.md`

- **Códigos de error.** Se agregan `invalid_code` y `name_required`, los dos con HTTP 400.
- **Autenticación.** Antes del diagrama, la sección dice que hay dos formas de entrar: el
  broker OAuth (GitHub/Google) y el código por email. El diagrama OAuth no cambia.
- **Secciones nuevas:**
  - `GET /v1/auth/methods`;
  - `POST /v1/auth/email/send`, con sus reglas: código, TTL, intentos, límites,
    anti-enumeración y respuesta a un fallo de envío;
  - el grant `email_code` dentro de `POST /v1/auth/token`, con `name` y `name_required`.
- **Reglas** (lista de reglas de autenticación):
  - "Refresh tokens last 30 days from their last rotation (sliding)."
  - La vinculación de identidades por email verificado, tal como dice
    [Server: vinculación de identidades](#server-vinculación-de-identidades).
  - `start` de un provider sin configurar responde `404`.
- **Invitaciones:**
  - `POST /v1/workspaces/{id}/invitations` agrega `emailSent` a la respuesta y dice que envía
    el email;
  - `GET /v1/workspaces/{id}/invitations` agrega `declined` y `declinedAt`;
  - el `409` no cuenta las rechazadas;
  - `DELETE` de una rechazada responde `404`;
  - secciones nuevas para `GET /v1/invitations/mine`, `POST /v1/invitations/{id}/accept` y
    `POST /v1/invitations/{id}/decline`;
  - `POST /v1/invitations/accept` responde `404` para una rechazada.
- **`WorkspaceClient`** (bloque TypeScript):
  - suma `authMethods`, `emailSend`, `emailVerify`, `cancelSignIn`, `listMyInvitations`,
    `acceptInvitationById` y `declineInvitation`;
  - `createInvitation` devuelve también `emailSent`.

### `shared/entities.md`

- **Enums.** `Provider` pasa a `github`, `google`, `email`.
- **`identities`.**
  - Descripción: "One row per sign-in method of a user (`github`, `google`, `email`). A user
    may link all three; the link is the verified email."
  - `provider`: `github` \| `google` \| `email`.
  - Nota: para `email`, `provider_user_id` es el email en minúsculas y los campos de tokens
    van en null.
- **`invitations`.**
  - Columna `declined_at` (timestamptz null), con la nota "set when the invitee declines".
  - La restricción pasa a `unique (workspace_id, email) where accepted_at is null and
    revoked_at is null and declined_at is null`.
- **Tabla nueva `email_login_codes`:**

  | Column | Type | Notes |
  | --- | --- | --- |
  | `id` | text pk | |
  | `email` | text not null | lowercased |
  | `code_hash` | text not null | sha256 hex of `email:CODE` |
  | `ip` | text not null | `RemoteAddr` host |
  | `attempts` | integer not null default 0 | dead at 3 |
  | `expires_at` | timestamptz not null | 5 minutes |
  | `consumed_at` | timestamptz null | set on success or when a newer code is sent |
  | `created_at` | timestamptz not null | |

  Índices: `index (email, created_at)` e `index (ip, created_at)`. La tabla no se expone a
  clientes y se limpia a las 24 h.

### Migración

`server/migrations/00010_email_login.sql`:

- crea `email_login_codes` con sus índices;
- agrega `invitations.declined_at`;
- borra el índice `invitations_pending_workspace_email_key` (de `00007`) y lo recrea con la
  condición nueva;
- reemplaza el `check (provider in ('github','google'))` de `identities`
  (`00001_identity.sql:20`) por uno que admite `email`.

El `check` de `login_sessions.provider` no cambia: el login por email no usa
`login_sessions`. No se edita ninguna migración ya mergeada.

`memstore` y `pgstore` implementan los métodos nuevos del store, y los dos pasan
`storetest`:

- crear un código;
- contar por email y por IP desde una fecha;
- consumir los códigos vivos de un email;
- leer el código vivo más reciente;
- sumar un intento y consumir de forma atómica;
- borrar los viejos;
- listar las invitaciones de un email;
- rechazar una invitación.

### `docs/PENDIENTES.md`

Se marcan como resueltas "Plazos" y "Vinculación de cuentas por email verificado", con
referencia a esta spec.

## Tareas

Cada tarea termina con sus tests en verde y un commit local.

### Tarea 1 · Contrato

Cambios en `shared/api.md`, `shared/entities.md` y `docs/PENDIENTES.md` tal como dice
[Cambios en los specs normativos](#cambios-en-los-specs-normativos). Tipos nuevos en
`frontend/src/client/types.ts` (`AuthMethod`, `MyInvitation`, los métodos de
`WorkspaceClient`, `emailSent`) y stubs en `test/fakeClient.ts`. Sin lógica todavía.

### Tarea 2 · Store y migración

`00010_email_login.sql`, métodos nuevos de `store.Store` en `memstore` y `pgstore`, y casos
en `storetest`: consumo atómico, conteos por ventana, invitaciones rechazadas fuera del
`409`, y el índice único.

### Tarea 3 · Mailer y configuración

Paquete `internal/mail` (`SMTPMailer`, `LogMailer`) y las reglas de arranque de la tabla de
[Server: SMTP](#server-smtp). Cambios en `.env.example` (incluida la corrección de la línea
8), servicio `mailpit` en `compose.yaml` y la sección de Mailpit en `AGENTS.md`.

Tests:

- `SMTPMailer` contra un server SMTP falso en un listener local;
- arranque con Postgres sin SMTP: falla;
- `LogMailer` escribe el mensaje en el log.

### Tarea 4 · Login por email en el server

`GET /v1/auth/methods`, `POST /v1/auth/email/send`, el grant `email_code`, la identidad
`email`, la vinculación normativa (con GitHub leyendo siempre `/user/emails`) y el `404` de
`start` sin configurar.

Tests de handler con un mailer falso que captura el código:

- éxito con un usuario existente y con uno nuevo (`name_required`, después con `name`);
- código incorrecto 3 veces;
- código vencido;
- código reemplazado por uno nuevo;
- límites por email y por IP;
- la misma respuesta para un email existente y uno inexistente;
- vinculación: entrar por email con el email de un usuario creado por GitHub devuelve el
  mismo usuario, y al revés;
- dos canjes simultáneos del mismo código.

### Tarea 5 · Invitaciones en el server

Envío del email al crear o reemitir (`emailSent`), `GET /v1/invitations/mine`,
`POST /v1/invitations/{id}/accept|decline`, `declined` en el listado del admin y el `404`
para las rechazadas.

Tests:

- solo el dueño del email ve, acepta y rechaza;
- rechazar libera el `409`;
- un fallo de envío deja la invitación creada con `emailSent: false`.

### Tarea 6 · Desktop

`auth.Client.EmailSend` y `EmailVerify`, y los métodos de `Bridge` `AuthMethods`,
`EmailSend`, `EmailVerify`, `CancelSignIn` y `SignedOutReason` (con `shell.Methods` y
`TestMethodSetMatchesBridgeApi`). También la tabla local `last_sign_in`, el evento
`auth:expired`, los métodos de invitaciones que el frontend necesite por el bridge, y los
códigos de error que llegan sin cambios.

Tests con `fakeserver`:

- verify guarda el refresh en el keychain falso y llama a `remember`;
- `CancelSignIn` corta un `SignIn` en curso con `cancelled`;
- `Session()` con el refresh rechazado deja `expired` con el email;
- `SignOut` borra `last_sign_in`;
- un refresh rechazado en un sync loop para los loops y emite `auth:expired`.

### Tarea 7 · Pantalla de login

`SignIn.tsx` con sus cuatro pasos. Quitar los `signIn('github')` automáticos de
`session.tsx` y `workspace.tsx` y el estado `signed-out` de `BootScreen`. Sesión expirada con
línea y email precargado. El `bridgeClient` con los métodos nuevos.

Tests de componente:

- cada paso;
- providers según `methods`;
- `name_required`;
- `invalid_code`;
- cuenta atrás de Resend;
- Cancel;
- sesión expirada frente a Sign out.

Ningún test usa usuarios con nombre de demo: los emails son `user@example.com` y los nombres
genéricos, como en los tests existentes.

### Tarea 8 · Invitaciones en la UI

Sección `Invitations` de Home con Accept y Decline, y en Settings → Invitations el estado
`Declined` y los avisos de `emailSent`. Tests de componente.

### Tarea 9 · Verificación final

- `go test ./...` en el server con `TEAMUP_TEST_DB_URL`, y en el desktop.
- `npm test` y `npm run build` en el frontend.
- Recorrido a mano en la desktop contra el server con Postgres y Mailpit:
  1. primer arranque: la pantalla de login aparece sin que se abra el navegador;
  2. entrar por email con un usuario nuevo: llega el código a Mailpit y se pide el nombre;
  3. salir;
  4. entrar con GitHub con el mismo email: es el mismo usuario;
  5. invitar a otro email: llega el aviso a Mailpit; entrar con ese email: la invitación
     aparece en Home; Accept;
  6. invitar de nuevo y Decline: el admin la ve como `Declined`;
  7. revocar la sesión en la DB: la app vuelve al login con la línea de sesión expirada;
  8. Cancel en el paso del navegador.
- Capturas de los cuatro pasos de `SignIn` y de la sección de Home, en los dos temas y a
  800×560 y 1280×800. Revisar en la cascada CSS que `.boot-screen` y los inputs no hereden
  reglas de otras vistas.
- Al terminar: reconstruir el frontend y relanzar la desktop.

## Errores y bordes

- **Email con mayúsculas o espacios.** Se normaliza igual en `send`, en `token` y en
  `identities`.
- **El usuario pide otro código y escribe el viejo.** `invalid_code`: el viejo quedó
  consumido.
- **SMTP caído.** `send` responde `500` y la UI muestra el mensaje. Las invitaciones se crean
  igual (`emailSent: false`).
- **Reloj del server.** TTL y ventanas usan `s.now()`, que los tests controlan.
- **Varias pestañas o ventanas.** No aplica: hay una sola ventana de desktop.
- **Un usuario creado por GitHub sin `name` en el perfil.** Sigue la lógica actual de
  `createUser`; esta fase no la cambia.
- **Invitación a un email que todavía no tiene usuario.** El aviso llega igual. Al entrar
  por primera vez con ese email (código, GitHub o Google), la invitación aparece en Home.

## Lo que decide quien implementa

- La forma de compartir `SignIn` entre `session.tsx` y `workspace.tsx`.
- Los nombres exactos de los métodos nuevos de `store.Store`.
- La estructura interna del paquete `mail` y cómo se inyecta en `Server` para los tests.
- El CSS de `SignIn`: clases nuevas en `index.css` siguiendo las existentes, sin colores
  nuevos.
