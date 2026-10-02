# Administración de proyectos y grupos (fase 10b)

Spec de feature para administrar quién está en un proyecto (cambiar roles, sacar gente,
salir), borrar proyectos, transferir y borrar grupos, cerrar un hueco de permisos en los
grupos y dejar de exponer la org personal a los invitados.
[`shared/api.md`](../../../shared/api.md) y [`shared/entities.md`](../../../shared/entities.md)
siguen siendo normativos; este documento fija qué hace la feature, qué cambia en esas specs y
cómo sabemos que está terminada.

## Contexto

- **Proyectos (fase 10).** La UI dice "project" (un workspace). Cada persona tiene una org
  personal oculta. Las invitaciones son por proyecto; aceptar suma a la org y al proyecto.
  Settings muestra los miembros con su rol (`GET /v1/workspaces/{id}/members`), solo lectura.
- **Roles.** "Admin del proyecto" es `owner` o `admin` en `workspace_memberships`. Solo un
  owner invita owners.
- **Grupos (fase 5).** Un grupo es un hilo `chat` con título. El creador es `owner` en
  `thread_participants`; el resto, `watcher`. `thread.participant.remove` de otro exige ser
  owner; salir siempre se puede. No hay forma de transferir el owner ni de borrar el grupo, y
  si el owner sale nadie puede sacar a otros.
- **Hueco.** `thread.participant.add` acepta `role` y no mira quién lo pide: cualquiera que
  ve un grupo puede agregarse a sí mismo (o a otro) como `owner`.
- **Privacidad (pendiente de la 10).** Quien acepta una invitación entra a la org del dueño y
  puede leer `GET /v1/orgs/{orgId}/members` y `/agents`, con gente de otros proyectos.
- **Membresías no son ops.** El snapshot trae los usuarios del proyecto, no las membresías;
  los clientes solo ven un cambio de membresía si vuelven a leer el snapshot. El hub ya sabe
  mandar `welcome` con `resync: true` y el desktop ya relee el snapshot en ese caso.
- **Cascadas.** Todas las tablas de un workspace tienen `on delete cascade` sobre
  `workspaces.id`, y las de un hilo sobre `threads.id` (`agent_runs.thread_id` queda null).

## Objetivo

Al terminar:

- un admin del proyecto cambia el rol de alguien o lo saca, desde Settings;
- cualquiera sale de un proyecto desde Settings, salvo el último owner;
- un owner borra el proyecto escribiendo su nombre;
- el owner de un grupo lo transfiere a otro miembro o lo borra;
- nadie puede ascenderse a owner de un grupo;
- un grupo nunca queda sin owner mientras tenga miembros;
- los invitados no ven la lista de miembros ni de agentes de la org del dueño;
- los demás clientes abiertos ven cada cambio sin reiniciar, y quien pierde el acceso vuelve
  a Inicio con el aviso de la fase 10.

## Alcance

Entra: las rutas y ops de abajo, el frame `resync` del WebSocket, Settings (miembros, salir,
borrar), las acciones de grupo en el panel del grupo y Team leyendo roles del proyecto.

No entra: archivar proyectos, transferir un proyecto a otra org, roles por grupo más allá de
owner/watcher, deshacer un borrado, avisos por mail, la paleta "Switch project".

## Proyecto (server)

Reglas comunes, como en la fase 10: proyecto inexistente `404 not_found`; quien llama no es
miembro `403 forbidden`; miembro sin permiso `403 forbidden`.

### `PATCH /v1/workspaces/{id}/members/{userId}`

Body `{ "role": "admin" }` (valores de `OrgRole`).

- Requiere admin del proyecto.
- Un `admin` no cambia el rol de un `owner` ni da el rol `owner`: `403 forbidden`. Un owner
  puede todo.
- `userId` que no es miembro: `404 not_found`. Rol inválido: `400 bad_request`.
- Bajar al último owner del proyecto: `409 conflict` ("a project needs an owner").
- Cambiar el propio rol sigue las mismas reglas.
- Responde `200` con `{ "user": {...}, "role": "..." }`.

### `DELETE /v1/workspaces/{id}/members/{userId}`

- `userId` igual a quien llama es **salir**: cualquier miembro puede. Otro `userId` es
  **sacar**: requiere admin del proyecto, y un `admin` no saca a un `owner` (`403`).
- El último owner no sale ni lo sacan: `409 conflict` ("transfer ownership first"), aunque
  sea el único miembro (para irse, borra el proyecto).
- `userId` que no es miembro: `404 not_found`.
- En una transacción: borra la membresía del proyecto; saca a esa persona de los grupos del
  proyecto con la regla de traspaso de owner de grupos (ver Grupos), registrando un op
  `thread.participant.remove` por grupo; y si ya no le queda ningún proyecto en esa org,
  borra su membresía en la org.
- Sus mensajes, tareas, asignaciones y eventos quedan.
- Responde `204`.

### `DELETE /v1/workspaces/{id}`

- Requiere `owner` del proyecto.
- Borra el workspace; la base borra en cascada tareas, hilos, mensajes, oplog, eventos,
  membresías e invitaciones. La org queda.
- Responde `204`.

### Org: miembros y agentes

`GET /v1/orgs/{orgId}/members` y `GET /v1/orgs/{orgId}/agents` pasan a requerir `owner` o
`admin` de la org (`403 forbidden` si no). `POST /v1/orgs/{orgId}/agents` ya lo exigía.

### Aviso a los clientes

`ws.Hub` gana dos acciones que usan las rutas de arriba:

- `Resync(workspaceID)`: manda `{ "type": "resync" }` a cada conexión del proyecto.
- `Revoke(workspaceID, userID)` (todos si `userID` está vacío): manda
  `{ "type": "revoked" }` a esas conexiones y las cierra. El desktop deja de reconectar ese
  proyecto y avisa al frontend (status con `revoked: true`), que vuelve a Inicio con el aviso.

Después de `PATCH` de miembro: `Resync`. Después de `DELETE` de miembro: `Revoke` de esa
persona y `Resync` del resto. Después de `DELETE` del proyecto: `Revoke` de todos.

Una conexión nueva valida la membresía como hoy; quien ya no es miembro recibe el rechazo de
siempre.

## Grupos (ops)

### `thread.transfer`

Payload `{ "actorId": "..." }`.

- Solo sobre grupos (`chat` con título); si no, `invalid`.
- Quien manda el op tiene que ser `owner` del grupo: si no, `forbidden`.
- `actorId` tiene que ser participante y distinto de quien transfiere: si no, `invalid`.
- Aplica: el destino pasa a `owner`, quien transfiere pasa a `watcher`.
- Sin evento en Activity: el nombre de un grupo privado no puede llegar a quien no está en él.

### `thread.delete`

Sin payload.

- Solo sobre grupos; General, chats uno a uno e hilos `task`/`file`/`member` dan `invalid`.
- Solo el `owner` del grupo: si no, `forbidden`.
- Aplica: borra el hilo (y en cascada mensajes, participantes, lecturas, contexto y config).
- El op queda en el oplog; los clientes que lo aplican sacan el hilo, sus mensajes y su
  config de su estado.
- El server completa el payload con `participantIds` (los participantes al momento de
  borrar). Ese op se entrega solo a esas personas: el hilo ya no existe y el filtro de
  visibilidad no podría decidir.

### Cambios en ops existentes

- `thread.participant.add`: el campo `role` sale del payload. Siempre agrega como
  `watcher`. Si la persona ya es participante, no cambia nada (idempotente, sin bajar a un
  owner).
- `thread.participant.remove`: si quien sale (o a quien sacan) es el único `owner` y quedan
  otros participantes, el más antiguo (por `created_at`, y por id si empatan) pasa a `owner`
  en la misma op. Si no queda nadie, el grupo se borra en la misma op.
- El server completa el payload de `thread.participant.remove` con `newOwnerId` cuando
  traspasa el owner y `deleted: true` cuando el grupo queda vacío y se borra, para que los
  clientes apliquen lo mismo.

## Desktop

| Cliente | Bridge | Hace |
| --- | --- | --- |
| `updateMember(workspaceId, userId, role)` | `UpdateMember(workspaceID, userID, role)` | `PATCH …/members/{userId}` |
| `removeMember(workspaceId, userId)` | `RemoveMember(workspaceID, userID)` | `DELETE …/members/{userId}`; si es uno mismo, refresca `/v1/me` y deja de sincronizar ese proyecto |
| `deleteWorkspace(workspaceId)` | `DeleteWorkspace(workspaceID)` | `DELETE /v1/workspaces/{id}`; refresca `/v1/me` y deja de sincronizar ese proyecto |

`syncsvc` reconoce el frame `{ "type": "resync" }`: relee el snapshot (como con un `welcome`
con `resync: true`) y emite el status con `resync: true`. También reconoce
`{ "type": "revoked" }`: emite `{ status: "error", detail: "access revoked", revoked: true }`
y no reconecta. `RemoveMember` de uno mismo y `DeleteWorkspace` dejan de sincronizar ese
proyecto antes de llamar al server.

## Frontend

### Proyecto perdido

`reloadSnapshot` (el que corre en cada resync) hoy ignora errores. Pasa a: si el snapshot da
`forbidden` o `not_found`, llama a `onLost`, que vuelve a Inicio con "You no longer have
access to <name>". Cubre que te saquen y que otro borre el proyecto.

### Settings › Members

- Para admins del proyecto, cada fila que pueden tocar tiene un `<select>` de rol y
  **Remove**. Un admin no puede tocar filas de owners; la opción `owner` solo aparece para
  owners. Remove pide confirmación ("Remove <name> from <project>?").
- Cambiar el rol llama `updateMember` y relee la lista; los errores del server (`409` del
  último owner) se muestran debajo.
- Todos ven **Leave project…** con confirmación. Al salir: `removeMember(id, yo)`, relee la
  sesión y vuelve a Inicio **sin** el aviso de acceso perdido. Si el server da `409`, se
  muestra "Transfer ownership first" debajo.

### Settings › Danger zone

Solo owners. **Delete project…** abre un diálogo que pide escribir el nombre exacto del
proyecto; **Delete** se habilita solo cuando coincide. Al borrar: `deleteWorkspace`, relee la
sesión y vuelve a Inicio sin aviso.

### Grupos

En el panel del grupo (`GroupDialogs`), el owner ve además:

- **Transfer ownership…**: diálogo con los demás miembros; elegir uno manda `thread.transfer`.
- **Delete group…**: confirmación ("Delete <grupo> and its messages?"); manda
  `thread.delete`. Si el grupo estaba abierto, se vuelve a Team.

`apply.ts` aplica `thread.transfer` (roles) y `thread.delete` (saca hilo, mensajes,
participantes, lecturas, contexto y config). El frontend deja de mandar `role` en
`thread.participant.add`.

### Team

Deja de llamar `client.listMembers(orgId)`; lee los roles con
`client.listWorkspaceMembers(workspace.id)`.

## Casos borde

- **Último owner que quiere irse:** `409`; la UI le dice que transfiera o borre el proyecto.
- **Admin que se baja a sí mismo a member:** permitido; pierde el acceso a la administración
  en el próximo resync.
- **Sacar a alguien con la app abierta:** su conexión se cierra; al reconectar o releer
  recibe `forbidden` y vuelve a Inicio con el aviso.
- **Borrar un proyecto con otros conectados:** todos vuelven a Inicio con el aviso.
- **Borrar un grupo que otro tiene abierto:** el op le saca el hilo; si lo estaba mirando,
  vuelve a Team.
- **Doble clic en Remove / Leave / Delete:** una sola llamada.
- **Datos locales de un proyecto borrado o perdido:** quedan en SQLite (como en la fase 10).

## Cambios en las specs normativas

- `api.md`: las tres rutas de proyecto nuevas; los permisos nuevos de `/orgs/{orgId}/members`
  y `/agents`; el frame `resync` del WebSocket; `thread.transfer` y `thread.delete` en la
  tabla de ops; `role` sale de `thread.participant.add`; la regla de traspaso de owner en
  `thread.participant.remove`; el contrato del cliente (`updateMember`, `removeMember`,
  `deleteWorkspace`).
- `entities.md`: nota en `thread_participants` de que un
  grupo con miembros siempre tiene un owner.

## Docs

`docs/ROADMAP.md` marca la 10b como hecha; `docs/PENDIENTES.md` cierra "Transferir y borrar
grupos" y "Privacidad de la org personal", y anota los menores de la revisión final.

## Pruebas

Server: permisos de cada ruta nueva (admin vs owner vs member vs no miembro); último owner
(`409` al bajar, sacar y salir); salir de la org al quedarse sin proyectos y no salir si
queda otro; sacar de los grupos con traspaso; borrado en cascada; `/orgs` members y agents
dan `403` a un member; `thread.transfer` y `thread.delete` (permisos, tipos de hilo,
destino no participante); `participant.add` ya no acepta `owner` ni baja a un owner; owner
que sale traspasa al más antiguo; último que sale borra el grupo; el hub manda `resync` y
cierra conexiones. Memstore y pgstore pasan `storetest`.

Desktop: las tres llamadas llegan al server; el frame `resync` relee el snapshot y emite
`resync: true`.

Frontend: Settings (selector y Remove según rol, Leave con y sin `409`, Delete con el nombre
exacto, doble clic); `reloadSnapshot` con `forbidden` llama a `onLost`; Transfer y Delete de
grupo; `apply.ts` aplica `thread.transfer` y `thread.delete`; Team usa
`listWorkspaceMembers`.

## Terminado cuando

- Desde Settings se cambian roles, se saca gente, se sale y se borra el proyecto, con las
  reglas del último owner.
- El owner de un grupo lo transfiere o lo borra, y nadie más puede ascenderse.
- Un invitado recibe `403` en `/orgs/{orgId}/members` y `/agents`.
- Los clientes abiertos ven los cambios sin reiniciar; quien pierde el acceso vuelve a Inicio.
- `go test ./...` en server y desktop, `npm test`, `tsc -b` y `npm run lint` pasan; las specs
  normativas están actualizadas en la misma rama.
