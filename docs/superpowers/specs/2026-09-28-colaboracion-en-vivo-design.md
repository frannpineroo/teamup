# Colaboración en vivo (fase 5)

Spec de feature para conversar en equipo dentro de la app de escritorio: canal General,
grupos, conversaciones 1:1, no leídos, menciones e indicador de escritura.
[`shared/api.md`](../../../shared/api.md) y
[`shared/entities.md`](../../../shared/entities.md) siguen siendo normativos para formas del
protocolo, vocabulario de ops y modelo de entidades. Este documento fija qué hace la
feature, qué reglas cambian y cómo sabemos que está terminada.

## Contexto

Lo que ya existe al empezar la fase:

- **Mensajes en vivo.** `message.create` y `message.update` viajan como ops por el
  WebSocket (fase 4) y el chat 1:1 de Team los muestra (fase 8). Otro usuario ve un mensaje
  nuevo sin recargar.
- **Chat 1:1.** Vive en Team: al elegir a una persona se ve la conversación privada con
  ella (hilo `kind: chat`, `visibility: private`, sin título, dos participantes).
- **Typing.** El protocolo tiene el frame `typing` en ambos sentidos, el hub del server lo
  reenvía, el `SyncService` y el bridge lo transportan y el puerto expone `onTyping`. Pero el
  frontend lo ignora (`onTyping: () => {}`) y el composer nunca lo emite.
- **Lecturas.** La tabla `thread_reads` y la op `thread.read` existen, el snapshot trae
  `threadReads` y el frontend aplica la op. Nadie la envía ni muestra contadores.
- **Hilo del workspace.** `ThreadKind` ya incluye `project` (hilo sin `subject_id`) y el
  frontend lo proyecta como `workspace.projectThread`, pero ninguna vista lo muestra.
- **Participantes.** El server ya acepta `thread.create` con varios `participantIds`,
  `thread.update` (título) y `thread.participant.add` / `.remove`. Hoy cualquier
  participante puede sumar a cualquiera (sin comprobar que sea del workspace) y sacar a
  cualquiera.
- **Menciones.** No existen en ninguna capa ni en la spec.

## Objetivo

Al terminar, una persona del workspace puede, desde Team en el desktop:

- escribir en el canal **General**, donde está todo el workspace;
- crear **grupos** privados con nombre para un área de trabajo, sumar gente, renombrarlos y
  salir de ellos;
- seguir usando el **1:1** con cada compañero;
- ver qué conversaciones tienen mensajes **no leídos** y cuáles la **mencionan**;
- **mencionar** a alguien con `@` en General o en un grupo;
- ver cuándo otra persona **está escribiendo** en la conversación abierta.

Todo lo que se escribe persiste, sobrevive a reiniciar la app y le llega en vivo a la otra
persona.

## Alcance

Adentro:

- Canal General por workspace, creado por el server.
- Grupos privados libres, con las reglas de permisos de este documento.
- No leídos por conversación y total en la sidebar.
- Menciones a personas dentro del texto del mensaje.
- Indicador de escritura y auto-scroll de mensajes nuevos.
- Los cambios de reglas del server que estas reglas exigen, con su spec.

Afuera:

- Notificaciones del sistema operativo. Vienen después; las menciones quedan preparadas
  porque el token lleva el id de la persona.
- `@todos` o menciones a un grupo entero.
- Grupos abiertos al equipo (`visibility: team`) o elegir visibilidad al crearlos.
- Transferir la propiedad de un grupo y borrar grupos (no existe `thread.delete`).
- Agentes. Son la CLI de cada usuario en su terminal, no miembros del equipo: no aparecen
  en canales, grupos, menciones ni en la lista de miembros de un grupo. La UI de agentes
  que ya existe (sección Agents de Team, asignar o iniciar agente, notas de agente en
  Project) no se toca en esta fase.
- Cualquier versión web. El producto es solo desktop.

## Reglas generales

- Nada de datos inventados: ni usuarios de ejemplo, ni mensajes de relleno. El único dato
  que crea el server por su cuenta es el canal General, que es estructura del workspace.
  Los tests crean lo que necesitan con ids genéricos (`user-1`, `thread-1`).
- Las specs de `shared/` mandan. Si el código no coincide, cambia el código. Si la spec
  está mal o incompleta, cambia en la misma tarea y el commit lo dice.
- Una tarea, un commit, en la rama `fase-5-colaboracion`.

## Modelo

No hay tablas nuevas. Tres tipos de conversación se representan con lo que ya existe:

| Conversación | Representación | Quién la ve |
| --- | --- | --- |
| General | hilo `kind: project`, `visibility: team`, id `thread-general-<workspaceId>`, título `General` | todo el workspace |
| Grupo | hilo `kind: chat`, `visibility: private`, **con** título | sus participantes |
| 1:1 | hilo `kind: chat`, `visibility: private`, **sin** título, exactamente dos participantes | esas dos personas |

El título es lo que distingue un grupo de un 1:1. Un chat con título es un grupo aunque
tenga dos participantes.

### Canal General

- Hay exactamente uno por workspace, con id `thread-general-<workspaceId>`.
- Lo crea el server: `cmd/seed` al crear el workspace, y una migración para los workspaces
  que ya existen. Ambos son idempotentes gracias al id fijo. `created_by` es el owner del
  workspace (el primer miembro con rol `owner`).
- No tiene participantes que gestionar: ser miembro del workspace es estar en General.
- El cliente nunca lo crea. Arrancar la app sigue sin crear ninguna conversación.

### Grupos: permisos

- Cualquier miembro del workspace crea un grupo con nombre (obligatorio, no vacío) y elige
  personas del workspace. Queda como participante con rol `owner`; los demás, `watcher`.
- Cualquier participante puede renombrar el grupo (`thread.update` con `title`) y sumar
  personas del workspace (`thread.participant.add`).
- Cada participante puede salir (`thread.participant.remove` sobre sí mismo).
- Solo quien tiene rol `owner` puede sacar a otra persona.
- Si el owner sale, el grupo sigue; nadie puede sacar a otros hasta que exista transferir
  la propiedad, que queda afuera.

### Cambios de reglas en el server

En `server/internal/ops/thread.go`, documentados en `shared/api.md` (sección de validación
de ops):

1. `thread.participant.add`: la persona sumada tiene que ser miembro del workspace; si no,
   `invalid`. Su `actorKind` tiene que ser `user`. Vale también para los `participantIds` de `thread.create`.
2. `thread.participant.remove`: sacar a otra persona exige que el actor tenga rol `owner`
   en ese hilo; si no, `forbidden`. Sacarse a uno mismo siempre está permitido.
3. `thread.participant.add` / `.remove` sobre un hilo `kind: project` o sobre un chat sin
   título (un 1:1) se rechazan con `invalid`.
4. `thread.update` sobre un chat sin título no puede agregarle título (un 1:1 no se
   convierte en grupo): `invalid`.

Las cuatro se aplican igual con memstore y pgstore y quedan cubiertas en `storetest` o en
los tests de `ops`.

## Interfaz en Team

### Lista

De arriba hacia abajo:

1. **Canales**: General primero; después los grupos del usuario por fecha de creación.
   Botón **Nuevo grupo**.
2. **Personas**, como hoy.
3. Lo demás que ya existe en Team queda igual.

Cada canal y cada persona muestran su badge de no leídos.

### Panel de conversación

- **Persona**: igual que hoy (perfil, tarea actual y conversación 1:1).
- **General o grupo**: encabezado con el nombre y la cantidad de personas, la conversación
  y el composer. Cada mensaje muestra avatar, nombre y hora, como el 1:1. Se pueden editar
  los mensajes propios.
- En un grupo, el encabezado tiene **Miembros**, que abre un diálogo con la lista de
  personas: sumar gente del workspace, sacar (solo si sos owner), renombrar y **Salir del
  grupo**. General no tiene este botón.

### Nuevo grupo

Diálogo (el `Dialog` de fase 7) con nombre obligatorio y selección de personas del
workspace. Crea el hilo con título y participantes en una sola op y deja el grupo
seleccionado.

### Navegación

- Elegir un canal es un estado de UI nuevo, `channelId`, al lado del `memberId` actual.
  Elegir un canal limpia `memberId` y viceversa.
- El breadcrumb muestra `Team / General` o `Team / <grupo>`.
- La paleta ⌘K suma un comando por canal visible (`Ir a General`, `Ir a <grupo>`) y
  `Nuevo grupo`.
- Si el usuario sale de un grupo, el grupo deja de estar en su lista (es privado y ya no lo
  ve) y la selección vuelve a General.

## No leídos

- Un mensaje está no leído para una persona si lo escribió otra persona y su `createdAt`
  es posterior al `last_read_at` de esa persona en ese hilo. Sin fila en `thread_reads`,
  todos los mensajes ajenos cuentan como no leídos.
- Al abrir una conversación, y cada vez que llega un mensaje mientras está abierta y la
  ventana tiene el foco, el cliente envía `thread.read` con `lastReadAt` igual al
  `createdAt` del último mensaje. Si la ventana no tiene el foco, lo envía al recuperarlo.
  No se envía si `lastReadAt` no avanzaría.
- Badge por canal y por persona: la cantidad en gris. Si alguno de esos mensajes menciona
  al usuario, el badge muestra `@` resaltado en lugar del número.
- El ítem Team de la sidebar muestra el total de no leídos de todas las conversaciones
  visibles, y `@` si hay alguna mención sin leer.
- Se calcula en el frontend a partir de `messages` y `threadReads`, sin recorrer todos los
  mensajes en cada render (índices memoizados como los de fase 7).

## Menciones

- Formato dentro de `body`: `@[Nombre](user-id)`. El nombre es el que tenía la persona al
  escribir; al mostrar el mensaje se usa el nombre actual buscado por id. Si el id ya no es
  de nadie del workspace, se muestra el nombre guardado sin resaltar.
- En el composer de General o de un grupo, escribir `@` abre una lista de personas de esa
  conversación (en General, todo el workspace; nunca agentes), filtrable escribiendo y
  navegable con teclado. Elegir inserta el token. En el textarea se edita el texto tal cual.
- En los mensajes, cada token se dibuja como `@Nombre` resaltado, con más énfasis cuando
  es el usuario que mira.
- En un 1:1 no se ofrece la lista de `@`.
- Un mensaje menciona al usuario si contiene un token con su id. Editar un mensaje puede
  agregar o quitar menciones; los badges siguen al texto actual.

## Escribiendo

- Al tipear en un composer (General, grupo o 1:1) el cliente emite `typing` con el
  `threadId`, como mucho una vez cada 3 segundos por hilo.
- En un 1:1 que todavía no tiene hilo no se emite nada.
- Quien recibe muestra debajo de la conversación abierta `Ana está escribiendo…`,
  `Ana y Beto están escribiendo…` o `Varias personas están escribiendo…` (tres o más).
  Nunca se muestra el propio usuario.
- Una persona deja de figurar a los 5 segundos sin un frame nuevo, o en cuanto llega un
  mensaje suyo en ese hilo.
- No se muestra en listas ni se guarda.

## Mensajes en vivo

- Si el usuario está al final de la conversación, al llegar un mensaje nuevo la lista baja
  sola hasta el último.
- Si subió a leer mensajes anteriores, no se lo mueve y aparece `Mensajes nuevos ↓`, que al
  tocarlo lleva al final.

## Tareas

Cada tarea es un commit y se revisa en el desktop antes de pasar a la siguiente.

1. **Reglas de participantes en el server.** Las cuatro reglas de "Cambios de reglas en el
   server", en memstore y pgstore, y en `shared/api.md`.
2. **Canal General.** Seed y migración que lo crean; `shared/entities.md` documenta el id
   fijo y que el cliente nunca lo crea. El snapshot de un miembro lo incluye.
3. **Canales en Team.** Sección Canales con General, panel de conversación de canal,
   `channelId`, breadcrumb y paleta.
4. **Grupos.** Nuevo grupo y diálogo de miembros (sumar, sacar, renombrar, salir).
5. **No leídos.** Cálculo, envío de `thread.read` según foco y badges en canales, personas
   y sidebar.
6. **Menciones.** Lista de `@` en el composer, token, render resaltado y badge `@`.
7. **Escribiendo y mensajes en vivo.** Emisión con throttle, indicador con expiración,
   auto-scroll y `Mensajes nuevos ↓`.
8. **Cierre.** Roadmap y `docs/PENDIENTES.md` actualizados.

## Pruebas

Por tarea:

- Tests de Go para cada cambio de server (`internal/ops`, `storetest`, seed y migración con
  `TEAMUP_TEST_DB_URL`).
- Tests de frontend (vitest) para selectores, acciones del store y vistas que la tarea
  toque, con ids genéricos creados en el test. El throttle y la expiración de typing, con
  timers falsos.
- Revisión en el desktop contra Postgres al terminar cada tarea.

Verificación manual final, con una segunda cuenta en el workspace: dos sesiones abiertas,
ver typing, no leídos, mención y mensajes en vivo entre ambas. Crear un grupo, sumar y
sacar gente, salir.

Sin test end to end automático: necesitaría usuarios de prueba creados al arrancar, cosa
que la regla de no inventar datos prohíbe.

## Terminado cuando

- Todas las tareas están commiteadas en `fase-5-colaboracion` con sus tests en verde y su
  revisión en el desktop hecha.
- `go test ./...` pasa en `server/` (con `TEAMUP_TEST_DB_URL`) y en `desktop/`;
  `npx tsc -b`, `npm test` y `npm run lint` pasan en `frontend/`.
- La verificación manual final pasó.
- Ningún agente aparece en canales, grupos ni menciones.
