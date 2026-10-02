# Proyectos, Inicio y Configuración (fase 10)

Spec de feature para que la persona trabaje por **proyectos**: elige uno en una pantalla de
Inicio al abrir la app, crea proyectos desde la app, invita gente a un proyecto concreto y
administra el proyecto desde una pantalla de Configuración.
[`shared/api.md`](../../../shared/api.md) y [`shared/entities.md`](../../../shared/entities.md)
siguen siendo normativos; este documento fija qué hace la feature, qué cambia en esas specs y
cómo sabemos que está terminada.

## Contexto

- **La app abre siempre `workspaces[0]`.** `store/workspace.tsx` toma el primer workspace de
  la sesión; no hay forma de cambiar de workspace ni de crear uno. Solo `cmd/seed` crea
  workspaces (y su canal General).
- **Sin workspace, la app es un error.** `BootScreen` muestra "Could not load workspace" con
  un input de token de invitación.
- **Las invitaciones son de la org.** `POST /v1/orgs/{orgId}/invitations` (owner o admin de la
  org) y `POST /v1/invitations/accept` dan membresía en la org, pero el snapshot exige
  membresía en el workspace: quien acepta queda sin poder entrar (`docs/PENDIENTES.md`).
  Invitar a alguien que ya está en la org da `conflict`.
- **`InviteForm` vive en Team** y muestra el token una sola vez para copiarlo.
- **Vincular una clone ya existe (fase 3b).** `LinkRepo` clona o elige una carpeta para el
  workspace activo; el vínculo vive en `device_workspaces` (SQLite local).
- **Terminales (6a).** El panel de terminal abre shells en la clone del workspace activo, o
  en el home si no hay clone.
- **El claim `orgs` del JWT no se usa para autorizar.** Una org o membresía nueva vale en el
  acto, sin renovar el token.

## Objetivo

Al terminar:

- al abrir la app, después del login, aparece **Inicio**: proyectos recientes y acciones
  (nuevo proyecto, abrir carpeta, clonar desde URL, unirse con invitación, abrir terminal);
- desde Inicio se entra a un proyecto; dentro, un **selector** en el Sidebar cambia de
  proyecto, crea uno, abre Configuración o vuelve a Inicio;
- **Configuración** muestra y edita el proyecto (nombre, URL de git, rama por defecto), la
  carpeta vinculada en este equipo, los miembros y las invitaciones;
- una **invitación es a un proyecto**: al aceptarla, la persona entra al proyecto y puede
  abrirlo;
- la **org no aparece en la UI**; existe en el backend como org personal oculta.

## Alcance

Entra:

- endpoints de proyectos (crear, editar) e invitaciones por proyecto (crear, listar, revocar,
  aceptar), con su migración;
- métodos del bridge para crear y vincular proyectos sin proyecto activo, inspeccionar
  carpetas y clonar desde Inicio;
- Inicio, selector de proyectos, Configuración y la limpieza de `BootScreen` y Team.

No entra (fase 10b o después):

- cambiar el rol de un miembro o sacarlo del proyecto o la org;
- transferir el owner de un grupo y borrar grupos (`thread.delete`);
- borrar o archivar proyectos;
- mandar invitaciones por mail o con enlace `teamup://`: el token se copia y se pega;
- proyectos anidados (`workspaces.parent_id`);
- varias ventanas a la vez.

## Reglas generales

- **Nombre en la UI: "project".** Toda la UI dice project/projects; el código, la API y las
  tablas siguen diciendo `workspace`. La UI sigue en inglés.
- **La org es plomería.** Ningún texto, selector ni pantalla muestra una org. El backend la
  sigue usando para la visibilidad `org`, los agentes y la licencia.
- **Los permisos de proyecto miran el rol en el proyecto**
  (`workspace_memberships.role`), no el de la org. "Admin del proyecto" es `owner` o `admin`
  en el workspace.
- **Un proyecto montado a la vez.** Cambiar de proyecto desmonta todo el estado del anterior
  (`WorkspaceProvider` con `key` igual al id del proyecto).

## Backend

### Org personal

La org personal de una persona es la org más antigua (por `created_at`) en la que tiene rol
`owner`. Si no tiene ninguna, `POST /v1/workspaces` crea una con nombre
`<nombre del usuario>` (o la parte local del email si no tiene nombre), slug derivado como en
`POST /v1/orgs`, licencia `standard`, y la hace `owner`. Quien ya era owner de una org (por
ejemplo la del seed) crea sus proyectos ahí.

### `POST /v1/workspaces`

Body `{ "name": "...", "repoUrl": "...", "defaultBranch": "..." }`.

- `name` se recorta; obligatorio y de hasta 100 caracteres, si no `400 bad_request`. Los
  nombres repetidos están permitidos.
- `repoUrl` opcional; se recorta y vacío es null. Hasta 500 caracteres.
- `defaultBranch` opcional, por defecto `main`; se recorta, hasta 200 caracteres, sin
  espacios.
- En una sola transacción: la org personal si falta (y su membresía `owner`), el workspace,
  la membresía `owner` del creador y el canal General (`thread-general-<id>`, título
  `General`, visibilidad `team`, `created_by` el creador), igual que el seed.
- Responde `201` con el workspace en la forma de `/v1/me`
  (`{ id, orgId, name, repoUrl, defaultBranch, role: "owner" }`).

El seed pasa a usar la misma función del store, para que haya una sola forma de crear un
workspace con su General.

### `PATCH /v1/workspaces/{id}`

Body con cualquiera de `name`, `repoUrl`, `defaultBranch`, con las mismas reglas de
validación. Requiere ser admin del proyecto: `404 not_found` si el proyecto no existe;
`403 forbidden` si no es miembro o no es admin (igual que el snapshot). Responde `200` con el workspace en la forma de `/v1/me`. No genera op ni evento:
los demás clientes ven el cambio en el próximo `/v1/me` o snapshot (decisión anotada en
"Casos borde").

### `GET /v1/workspaces/{id}/members`

Requiere ser miembro del proyecto. Responde
`{ "members": [ { "user": {...}, "role": "owner" } ] }` con el rol de cada uno **en el
proyecto**, ordenado por id de usuario. Lo usa la sección Members de Configuración: el
snapshot no trae membresías.

### Invitaciones por proyecto

En las tres rutas de invitaciones por proyecto: `404 not_found` si el proyecto no existe;
`403 forbidden` si quien llama no es miembro o no es admin.

`POST /v1/workspaces/{id}/invitations`, body `{ "email": "...", "role": "member" }`:

- requiere ser admin del proyecto; solo un `owner` del proyecto invita con rol `owner`;
- `role` por defecto `member`; valores de `OrgRole`;
- `409 conflict` si esa persona ya es miembro **del proyecto** (estar en la org no
  importa) o si ya hay una invitación pendiente y vigente para ese email en ese proyecto;
- una pendiente vencida se reemite con token nuevo, como hoy;
- responde `201` con `{ "invitation": {...}, "token": "..." }`; el token sale una sola vez.

`GET /v1/workspaces/{id}/invitations` (admin del proyecto) responde
`{ "invitations": [ { id, email, role, invitedBy, createdAt, expiresAt, expired } ] }` con las
pendientes (no aceptadas, no revocadas), vencidas incluidas con `expired: true`, de la más
nueva a la más vieja. Nunca incluye el hash del token.

`DELETE /v1/workspaces/{id}/invitations/{invitationId}` (admin del proyecto) marca
`revoked_at`. `204`. `404 not_found` si no existe, es de otro proyecto o ya fue aceptada o
revocada.

`POST /v1/invitations/accept`, body `{ "token": "..." }`:

- token desconocido o revocado: `404 not_found` ("invitation not found"); vencido:
  `404 not_found` ("invitation has expired");
- email distinto al de la cuenta: `403 forbidden`, como hoy;
- ya aceptada **por esta misma persona**: responde `200` con el proyecto (idempotente);
  aceptada por otra: `409 conflict`;
- si no es miembro de la org, la suma con rol `member` (o `guest` si la invitación es
  `guest`); si ya lo era, no cambia su rol en la org;
- si no es miembro del proyecto, la suma con el rol de la invitación; si ya lo era, no cambia
  su rol (aceptar nunca baja un rol);
- marca `accepted_at` y `accepted_by`;
- responde `200` con `{ "workspace": { id, orgId, name, repoUrl, defaultBranch, role } }`,
  donde `role` es el rol final en el proyecto.

`POST /v1/orgs/{orgId}/invitations` se elimina del server y de `api.md`.
`POST /v1/orgs` y `GET /v1/orgs/{orgId}/members` quedan.

### Migración `00007_workspace_invitations.sql`

- borra las invitaciones pendientes (sin `accepted_at`): no tienen proyecto y no sirven;
- agrega `invitations.workspace_id text references workspaces(id) on delete cascade`; las
  aceptadas viejas quedan con null (historia). La columna es nullable en la tabla, pero toda
  invitación nueva la lleva;
- agrega `invitations.revoked_at timestamptz null`;
- reemplaza `unique (org_id, email) where accepted_at is null` por
  `unique (workspace_id, email) where accepted_at is null and revoked_at is null`.

## Desktop

### Bridge

Métodos nuevos (y su forma en el contrato del cliente de `api.md`):

| Cliente | Bridge | Hace |
| --- | --- | --- |
| `createWorkspace({ name, repoUrl?, defaultBranch? })` | `CreateWorkspace(inputJSON)` | `POST /v1/workspaces`; refresca la sesión guardada |
| `updateWorkspace(id, patch)` | `UpdateWorkspace(id, patchJSON)` | `PATCH /v1/workspaces/{id}`; refresca la sesión |
| `listWorkspaceMembers(workspaceId)` | `ListWorkspaceMembers(workspaceID)` | `GET …/members` |
| `createInvitation(workspaceId, email, role)` | `CreateInvitation(workspaceID, email, role)` | reemplaza la versión por org |
| `listInvitations(workspaceId)` | `ListInvitations(workspaceID)` | `GET …/invitations` |
| `revokeInvitation(workspaceId, invitationId)` | `RevokeInvitation(workspaceID, invitationID)` | `DELETE …/invitations/{id}` |
| `acceptInvitation(token)` | `AcceptInvitation(token)` | devuelve `{ workspace }`; refresca la sesión |
| `recentWorkspaces()` | `RecentWorkspaces()` | filas de `device_workspaces`: `[{ workspaceId, localPath, displayPath, lastOpenedAt, missing }]` (`displayPath` con `~` en lugar del home), por `last_opened_at` desc |
| `inspectFolder(path)` | `InspectFolder(path)` | `{ root, remoteUrl, matches }` de una carpeta dentro de una clone |
| `cloneTo(url, parentDir)` | `CloneTo(url, parentDir)` | clona sin proyecto activo; devuelve lo mismo que `inspectFolder` del resultado |
| `linkWorkspace(workspaceId, path)` | `LinkWorkspace(workspaceID, path)` | vincula esa carpeta a ese proyecto, sea o no el activo; marca `last_opened_at` |
| `closeWorkspace()` | `CloseWorkspace()` | deja sin proyecto activo y detiene la sincronización abierta |

- `missing` es true cuando `local_path` ya no existe en disco.
- `remoteUrl` es la URL de `origin`, o vacía si la clone no tiene `origin`.
- `matches` son los ids de los proyectos de la sesión cuyo `repoUrl` normalizado es igual al
  `remoteUrl` normalizado; vacío si no hay `origin`.
- `InspectFolder` sobre algo que no es un repo da `not_a_repo`; `CloneTo` usa los errores de
  `clone` (`git_missing`, `destination_exists`, `clone_failed`).
- `Snapshot(id)` además marca `last_opened_at` si el proyecto tiene fila en
  `device_workspaces`.
- Después de `CloseWorkspace`, las llamadas de git dan `not_linked` hasta que se cargue otro
  snapshot.

### Normalizar URLs de repo

`normalizeRepoURL(url)` en Go devuelve `host/ruta` en minúsculas:

- `git@github.com:a/b.git` → `github.com/a/b`
- `ssh://git@github.com/a/b.git` → `github.com/a/b`
- `https://github.com/a/b` → `github.com/a/b`
- `https://user@github.com/A/B.git/` → `github.com/a/b`
- `http://github.com/a/b` → `github.com/a/b`
- vacía o sin host → vacía, y nunca coincide con nada.

### Datos locales

`device_workspaces` agrega `last_opened_at` (text RFC 3339, null). La migración local de
SQLite lo agrega a las filas existentes como null. Se documenta en `entities.md`.

### Terminales

- Las pestañas de terminal son del proyecto. Antes de ir a Inicio o a otro proyecto, si hay
  pestañas vivas, la app pide confirmación ("2 terminals are open and will be closed") y
  las cierra al confirmar. Cancelar deja todo como estaba.
- La terminal de Inicio abre una shell en el home (no hay proyecto activo) y se cierra al
  entrar a un proyecto, con la misma confirmación.

## Frontend

### Arranque

1. `BootScreen` "Loading…" mientras se recupera la sesión o se hace el login.
2. Con sesión: **Inicio**, siempre, aunque haya un último proyecto.
3. `BootScreen` queda solo para "loading" y "error de login o de red" con Retry. El mensaje
   "no tenés workspace" y el input de token salen de ahí.

`App` tiene dos estados después del login: `home` y `project(id)`. `WorkspaceProvider` se
monta solo en `project(id)`, con `key={id}`. La sesión (`client.session()`) se vuelve a leer
después de crear un proyecto, aceptar una invitación o editar un proyecto.

### Inicio (`views/Home.tsx`)

Ocupa toda la ventana, fondo oscuro, como la bienvenida de VS Code: logo y nombre arriba, dos
columnas **Start** y **Recent**.

Start:

- **New project…**: diálogo con Name (obligatorio), Git URL (opcional) y Default branch
  (`main`). Al crear, entra al proyecto; sin carpeta, el proyecto muestra `LinkRepo` como hoy.
- **Open folder…**: `pickFolder`, luego `inspectFolder`.
- **Clone from Git URL…**: input de URL, `pickFolder` para la carpeta padre, luego
  `cloneTo`.
- **Join with invitation…**: input del token; al aceptar, entra al proyecto.
- **Open terminal**: abre el panel de terminal sobre Inicio.

Después de Open folder o Clone, según `matches`:

- **uno:** `linkWorkspace(id, root)` y entra al proyecto;
- **varios:** lista para elegir el proyecto (nombre y URL), luego igual que uno;
- **ninguno:** diálogo New project con Name = nombre de la carpeta raíz y Git URL =
  `remoteUrl`; al crear, `linkWorkspace` con la carpeta y entra.

Recent lista todos los proyectos de la sesión: primero los que tienen fila en
`recentWorkspaces()`, por `lastOpenedAt` desc, con su ruta local (con `~` para el home) o
"Folder not found" si `missing`; después el resto, por nombre, con "Not on this computer". Un
clic entra al proyecto. Sin proyectos, Recent muestra "No projects yet".

Los errores de cada acción se muestran debajo de la acción, con los textos de `LinkRepo` para
los códigos de git y el mensaje del server para las invitaciones.

### Selector de proyecto (Sidebar)

Arriba del Sidebar, el nombre del proyecto actual es un botón que abre un menú:

- los demás proyectos de la sesión, por nombre (clic: cambia de proyecto);
- **New project…** (el mismo diálogo de Inicio);
- **Settings**;
- **Back to Home**.

Cambiar de proyecto o volver a Inicio pasa por la confirmación de terminales.

### Configuración (`views/Settings.tsx`)

Vista dentro del proyecto, a la que se llega desde el selector. Secciones:

- **Project**: Name, Git URL y Default branch. Editables con Save para admins del proyecto;
  solo lectura para el resto. Errores del server debajo del formulario.
- **This computer**: carpeta vinculada (o "Not linked") y **Change folder…**, que reutiliza
  `LinkRepo`.
- **Members**: miembros del proyecto con su rol, solo lectura.
- **Invitations** (solo admins): formulario de invitación (email y rol, el token que se
  copia una vez, lo que hoy hace `InviteForm`) y lista de pendientes con email, rol,
  vencimiento ("Expired" si venció) y **Revoke**.

`InviteForm` sale de Team. Team no cambia en lo demás.

### Textos

- "workspace" pasa a "project" en toda la UI (`Loading workspace…` → `Loading project…`, el
  título de la ventana, toasts, vacíos).
- Los nombres en código (`workspace`, `WorkspaceProvider`, `workspaceId`) no cambian.

## Casos borde

- **Sin acceso al proyecto.** Si el snapshot da `forbidden` o `not_found`, la app vuelve a
  Inicio con el aviso "You no longer have access to <name>" y relee la sesión, así que deja
  de aparecer en Recent. Su fila de `device_workspaces` queda (no molesta y vuelve a servir
  si te reinvitan).
- **Carpeta que desapareció.** Recent la marca "Folder not found"; entrar abre el proyecto y
  muestra `LinkRepo`, como hoy.
- **Carpeta sin `origin`.** `matches` vacío: diálogo New project con Git URL vacía.
- **Una clone ya vinculada a otro proyecto.** Se puede vincular la misma carpeta a varios
  proyectos (por ejemplo `teamup/equipo` y `teamup/e-commerce` sobre el mismo repo).
- **Nombre editado por otro.** `PATCH` no emite op: los demás ven el nombre nuevo al volver a
  leer la sesión (Inicio, crear o aceptar). Aceptado para esta fase.
- **Doble clic en las acciones de Inicio.** Cada acción se deshabilita mientras corre.
- **Dos proyectos con el mismo nombre.** El selector y Recent muestran la ruta local o la URL
  de git debajo del nombre para distinguirlos.

## Cambios en las specs normativas

- `api.md`: `POST /v1/workspaces`, `PATCH /v1/workspaces/{id}`, `GET /v1/workspaces/{id}/members`,
  `POST|GET /v1/workspaces/{id}/invitations`,
  `DELETE /v1/workspaces/{id}/invitations/{invitationId}`; respuesta nueva de
  `POST /v1/invitations/accept`; se borra `POST /v1/orgs/{orgId}/invitations`; métodos nuevos
  y cambiados del contrato del cliente (tabla del bridge); la regla de org personal.
- `entities.md`: `invitations.workspace_id`, `invitations.revoked_at` y el unique nuevo;
  `device_workspaces.last_opened_at`; nota de que "project" es el nombre de UI de workspace.

## Docs

- `docs/ROADMAP.md`: la fase 10 marcada como hecha, con qué quedó para la 10b.
- `docs/PENDIENTES.md`: se cierran "Creación de workspaces" e "Invitación sin acceso al
  workspace"; se agregan los menores de la revisión final.

## Pruebas

Server (`go test ./...`, con `TEAMUP_TEST_DB_URL` para pgstore):

- `storetest`, en memstore y pgstore: crear workspace con membresía y General; org personal
  creada o reutilizada; invitación por workspace; aceptar suma a org y workspace sin bajar
  roles; revocar; unicidad por `(workspace_id, email)` pendiente.
- handlers: un member no puede invitar, listar, revocar ni editar (`403`); un admin no invita
  `owner`; invitar a un miembro de la org que no está en el proyecto funciona; invitar a un
  miembro del proyecto da `409`; reemitir una vencida; aceptar dos veces (misma persona:
  `200`; otra: `409`); aceptar revocada o vencida da `404`; validación de `name`,
  `repoUrl` y `defaultBranch`.
- la migración `00007` sobre una base con invitaciones pendientes y aceptadas.

Desktop (`go test ./...`):

- tabla de `normalizeRepoURL`;
- `InspectFolder` y `CloneTo` sobre un repo temporal (con y sin `origin`, subcarpeta,
  `matches` con 0, 1 y 2 proyectos);
- `LinkWorkspace` sobre un proyecto no activo; `last_opened_at` al vincular y al cargar el
  snapshot; `RecentWorkspaces` con `missing`; `CloseWorkspace` deja git en `not_linked`.

Frontend (`npm test`, `tsc -b`):

- Home: orden de Recent; Open folder con 0, 1 y varios `matches`; Join con éxito y con error;
  New project entra al proyecto creado.
- Selector: lista, cambio de proyecto, confirmación con terminales abiertas y cancelación.
- Settings: campos de solo lectura para un member; Save para un admin; invitar, ver
  pendientes y revocar; la sección Invitations no aparece para un member.
- `App`: arranca en Inicio; un snapshot `forbidden` vuelve a Inicio con el aviso.

Manual, en la app: crear un proyecto desde Inicio, vincular una carpeta, cambiar de proyecto,
editar el nombre en Settings, invitar y aceptar con una segunda cuenta si hay una a mano.

## Terminado cuando

- La app abre en Inicio y desde ahí se crea, se abre y se cambia de proyecto sin el seed.
- Open folder y Clone abren el proyecto del repo, eligen entre varios o proponen crearlo.
- Una invitación creada en Settings, aceptada desde Inicio, deja a la persona dentro del
  proyecto.
- Settings edita el proyecto (admins), muestra miembros e invitaciones, y revoca.
- Ningún texto de la UI menciona "workspace" ni "organization".
- `go test ./...` en server y desktop, `npm test` y `tsc -b` en frontend pasan; las specs
  normativas están actualizadas en la misma rama.
