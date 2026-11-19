# Pendientes

> Para el mapa de fases (qué hay, orden recomendado, dependencias entre fases, convención de
> rama + doc por fase) ver **`docs/ROADMAP.md`**. Este archivo es solo lo táctico de corto
> plazo: urgencias, decisiones sueltas sin resolver y comandos de referencia. El desglose de
> tareas por fase vive en `docs/ROADMAP.md` y, cuando cada fase arranca, en
> `docs/specs/<slug>.md` y el plan en `docs/plans/`.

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

Sin urgencias abiertas. El título y la descripción del PR #2 ya reflejan que fases 1, 2 y 0
están hechas (actualizado 2026-09-14).

## Resúmenes con IA

**Pendiente (2026-11-19):** activar los resúmenes en la copia instalada (`/Applications/teamup.app`,
server de launchd en `127.0.0.1:8787`). Su server arranca sin `TEAMUP_LLM_PROVIDER`, así que la
tarjeta de resúmenes no aparece. Falta configurar el proveedor y la clave de Anthropic en el
entorno de ese server y reinstalar con `scripts/local/install.sh`.

Fuera del alcance implementado: alertas de superposición entre ramas, sincronización de
comentarios de GitHub, extractos de las sesiones de agentes (solo se reportan metadatos),
gráficos nuevos y soporte para varios modelos. La tabla de atención ya permite agregar una
futura alerta de superposición.

Menores diferidos del registro de progreso de la implementación:

- **Tarea 1:** `memstore` permite claves repetidas al reemplazar items de atención; paridad de
  errores para workspaces desconocidos; `pgstore.PutAgentRun` no actualiza algunos campos al
  hacer upsert; orden de colación; diferencia entre `nil` y slices vacíos; comentario del `Down`
  de la migración; cobertura de stale excluyendo failed y de aislamiento por workspace.
- **Tarea 2:** una aserción de `PatchNotStored` es vacua; un `diffstat: []` explícito borra el
  valor guardado sin que el contrato lo documente.
- **Tarea 3:** el SDK puede reintentar dos veces más (hasta tres esperas de 60 s); no se valida
  un debounce negativo; un proveedor desconocido desactiva resúmenes sin aviso; `clearEnv` no
  incluye las variables nuevas; falta documentar `TEAMUP_LLM_SEND_CODE` en `.env.example`.
- **Tarea 4:** las ops se atribuyen a la rama actual de la tarea; `task_stalled` es aproximado;
  `ReplaceOpenAttention` ocurre antes de `PutSummary`; el error del proveedor se devuelve como
  `nil` y el scheduler debe conocerlo; `SummaryFacts` carga todos los cuerpos de mensajes.
- **Tarea 5:** se crea una goroutine por lote; `lastStatus` no se elimina; un `Notify` previo a
  `Run` usa contexto de fondo; llamar `Run` dos veces causa panic; falta cubrir el semáforo de
  dos llamadas; no se vio fallar el test de `StreamBroadcastFrame`; `git.pushed` no tiene
  `OpKind`; puede quedar una fila de equipo fresca sin titular cuando no hay entrada.
- **Tarea 6:** un `BroadcastFrame` síncrono sin timeout de escritura puede bloquear el scheduler;
  errores al leer resúmenes durante `OnStale` se convierten en `null`; `agentRunId` no se
  desescapa; falta probar resúmenes deshabilitados para un no miembro.
- **Tarea 7:** posible fuga de goroutine si la shell termina antes de `runs.open`; `countLines`
  vuelve a leer archivos sin trackear grandes; el update final puede dejar ops en el outbox al
  salir del proyecto; `closed()` puede esperar hasta 5 s en una doble llamada, la goroutine de
  salida puede vivir hasta 10 s y el cierre al dejar el agente informa `succeeded` sin conocer
  el código de salida.
- **Tarea 8:** si el GET funciona pero falla la escritura de cache, se devuelve la respuesta
  nueva igualmente.

QA de punta a punta (2026-11-19): `desktop/scripts/build-frontend.sh` pasó. El servidor con
Postgres no pudo conectarse a `127.0.0.1:5433`; el servidor memstore no pudo enlazar `:8788`.
`go run ./cmd/teamup` compiló, pero salió porque el `teamup.db` local es de solo lectura. Por
eso quedaron sin verificar la regeneración en vivo y al reiniciar con resúmenes stale, el cambio
del Overview sin recargar, las capturas en claro y oscuro, y el relanzamiento del desktop con el
frontend nuevo. `go vet` pasó; las suites completas de server y desktop quedaron bloqueadas por
las restricciones de listeners del sandbox y de conexión local a Postgres. La suite completa de
frontend pasó (1.056 tests; ver Task 9).

## 2. Decisiones para revisar

Tomadas durante la reescritura; la spec no las fija o las cambié.

- [ ] **Cambio en la spec:** `entities.md` ahora incluye `actor_kind` en la tabla `oplog`
      (el `Op` de `api.md` lo tiene y la tabla no).
- [x] **Integraciones del seed:** resuelto en fase 8: el seed ya no crea integraciones y el
      mock del frontend se eliminó.
- [x] **Plazos:** resuelto en la fase Login con email y GitHub: refresh token 30 días
      (deslizante) e invitación 7 días quedan en `shared/api.md`
      ([spec](superpowers/specs/2026-10-25-login-email-github-design.md)).
- [x] **Vinculación de cuentas por email verificado:** resuelto en la fase Login con email y
      GitHub: mismo email verificado = mismo usuario, entre email, GitHub y Google; regla
      normativa en `shared/api.md`
      ([spec](superpowers/specs/2026-10-25-login-email-github-design.md)).
- [x] **`POST /v1/auth/dev-login`:** eliminado junto con `HttpClient` (no hay versión web).
- [ ] **Reuso de refresh token tras logout** también revoca la cadena del dispositivo.
- [ ] **Revocación con retraso:** un access token sigue valiendo hasta 15 min después de revocar
      la sesión, y el claim `orgs` puede quedar desactualizado ese tiempo (por diseño del `sid`,
      sin lectura de DB por request).
- [x] **Creación de workspaces:** resuelto en fase 10 (`POST /v1/workspaces`, Inicio y el
      selector de proyecto).

## 3. Para próximas fases

Anotados durante el diseño de la fase 8 (`docs/superpowers/specs/2026-09-23-componentes-e2e-design.md`)
para resolver después.

- [x] **Invitación sin acceso al workspace:** resuelto en fase 10 (la invitación es a un
      proyecto y aceptarla te suma a él).
- [ ] **Visibilidad de chats privados con dos cuentas reales:** comprobar en la desktop que un
      chat privado no se ve desde otra cuenta. La fase 8 lo saltea si no hay una segunda cuenta
      de GitHub; hacerlo en endurecimiento o en fase 5.

Anotados al cerrar la fase 5 (`docs/superpowers/specs/2026-09-28-colaboracion-en-vivo-design.md`):

- [ ] **Notificaciones del sistema:** avisar con una notificación de macOS cuando te mencionan
      y la app no está al frente. El token de mención ya lleva el id de la persona.
- [ ] **`@todos`:** mencionar a todo un canal o grupo.
- [ ] **Grupos abiertos al equipo:** elegir `visibility: team` al crear un grupo, para que
      cualquiera del workspace lo vea y entre.
- [x] **Transferir y borrar grupos (fase 10b):** resuelto en fase 10b (`thread.transfer`,
      `thread.delete` y traspaso automático del owner al salir).

Anotados al diseñar la fase 6a (`docs/superpowers/specs/2026-09-29-terminal-agentes-design.md`):

- [ ] **Modelo de agentes viejo:** la tabla `agents` (provider, model y system_prompt
      cargados a mano), `chat_configs.agent_id`, `agent_runs` y la UI de agentes de hoy
      (sección Agents de Team, asignar o arrancar agente, notas) chocan con "cada usuario, su
      CLI". Decidir si se borran o se reemplazan.
- [ ] **Terminal en Windows:** hace falta ConPTY y comandos de instalación de Windows.

Anotados al diseñar la fase 6b (`docs/superpowers/specs/2026-09-29-git-desde-teamup-design.md`):

- [ ] **Pull requests desde teamup:** crear el PR de la rama actual en GitHub.
- [ ] **Ramas y tareas:** usar `tasks.branch` para crear la rama de una tarea o mostrarla.
- [ ] **Descartar cambios de un archivo** y deshacer el último commit.
- [x] **Rediseño visual de las vistas de git en Project:** hecho en la fase 12 (panel Git
      estilo Orca, botón partido).
- [ ] **Menores de la revisión final de la 6c:** `isAncestor` toma cualquier error de git
      como force push (y `countBetween` con error da "pushed 0 commits"); `scanPushes` lee el
      workspace activo dos veces (carrera con un cambio de workspace); la lectura corre para
      roles sin escritura y sin sesión (el server rechaza esos ops); al cerrar la app las
      pestañas disparan lecturas contra el store que se cierra; cursores de ramas borradas que
      nunca se limpian, y una CLI no instalada igual publica "Working on … with <CLI>".
- [ ] **Menores de la revisión final de la 11:** si `git.folder()` falla, Work on this no
      muestra nada; dos salidas tempranas de `TerminalOpen` (CLI desconocida, terminal sin
      soporte) dejan el archivo de contexto; cerrar y reabrir la pestaña de una tarea al
      instante puede borrar el archivo nuevo (un archivo por apertura lo evita); descripción
      y checklist sin tope de largo (Linux limita un argumento a 128 KiB); si ya estás en
      `task-N-<slug>` sin rama guardada, no se guarda; Open anyway no usa el guard de doble
      clic; el guard es por componente (navegar y volver mientras prepara abre dos pestañas);
      falta un test de la línea de arranque de gemini (`-i`) y opencode (`--prompt`).
- [ ] **Quién trabaja en cada tarjeta:** indicador en el board y la lista de tareas (la 6c lo
      muestra solo en Team, el Overview y el detalle de la tarea).
- [ ] **Menores de la revisión final de la 6b:** idioma de git (detección por texto en
      inglés; fijar `LC_ALL=C`), archivos que quedan en stage si un hook rechaza el commit,
      `git push` sin refspec depende de `push.default`, `--no-rebase` explícito en pull para
      git viejos, respuestas de `sync` fuera de orden, Refresh y Change folder habilitados
      durante una acción, tres procesos por comando (cachear `findGit` y el entorno),
      `Checkout` con rama local llamada `origin/x`, y el mutex de escritura que ignora el
      contexto.

Anotados al cerrar la fase 10 (`docs/superpowers/specs/2026-10-01-configuracion-design.md`):

- [x] **Fase 10b (resuelto en fase 10b):** cambiar el rol de un miembro o sacarlo del proyecto, transferir y borrar
      grupos, borrar o archivar proyectos.
- [ ] **Paleta "Switch project":** sigue listando solo el proyecto actual; el selector del
      Sidebar es el que cambia de proyecto.
- [ ] **Mensajes del server con "workspace":** errores como "not a member of this workspace"
      pueden llegar a un toast con esa palabra.
- [ ] **Menores de la revisión final de la 10:** `CloseWorkspace` lee y limpia el proyecto
      activo en dos pasos y el frontend no espera `close()` antes de montar el siguiente
      (carrera improbable); si falla el link o el refresh después de crear un proyecto, Create
      queda habilitado y puede crear un duplicado (no se pueden borrar); proyectos con el mismo
      nombre y sin carpeta ni URL se ven iguales en Recent y el selector; Revoke sin guard de
      doble clic; miembros sin nombre se ven en blanco (falta caer al email); largos validados
      en bytes, no caracteres; comentario de `slugify` quedó sobre `slugAttempt`; dos primeros
      `POST /v1/workspaces` simultáneos crean dos orgs personales; una invitación reemitida
      se ordena por su fecha vieja; el `syncsvc.Workspace` de un proyecto perdido queda en el
      mapa del bridge; falta un test de bridge con exactamente un `match`.
- [x] **Privacidad de la org personal (resuelto en fase 10b):** aceptar una invitación suma a la org del dueño, y eso
      deja ver `GET /v1/orgs/{orgId}/members` y `/agents` con gente de otros proyectos suyos.
      Decidir en la 10b si esas rutas pasan a mirar el proyecto.
- [ ] **Renombrar un proyecto y los demás miembros:** quien edita lo ve al instante (el bridge
      refresca el snapshot), pero los demás ven el nombre viejo dentro del proyecto hasta un
      resync; Inicio sí lo muestra al releer la sesión.

Anotados al cerrar la fase 10b (`docs/superpowers/specs/2026-10-02-administracion-design.md`):

- [ ] **Menores de la revisión final de la 10b:** el chequeo del último owner corre fuera de
      la transacción (dos owners que se bajan a la vez pueden dejar el proyecto sin owner, y
      un PATCH que compite con una baja puede recrear la membresía); `thread.delete` solo
      llega a los participantes (admins enterprise o un grupo vuelto `team` ven un hilo
      fantasma hasta el próximo snapshot); `GroupThreadsWithParticipant` no ignora títulos en
      blanco como `isDirect`; en el diálogo del grupo el `heir` elegido no se actualiza si esa
      persona sale, Transfer no tiene guard ni confirmación, y la confirmación de Remove dice
      "this project" en vez del nombre; un admin no puede bajarse a sí mismo desde la UI.

Anotados al diseñar el rediseño de vistas (2026-10-01, referencias en `ejemplos/`). El R1
(base visual, terminal como vista Desk, Settings de la app) está hecho
(`docs/superpowers/specs/2026-10-01-rediseno-r1-design.md`; también arregló el `+` del panel
de terminal, que no abría el menú); lo demás queda para fases siguientes:

- [x] **R2 · Tasks:** hecho (`docs/superpowers/specs/2026-10-11-r2-tasks-design.md`): árbol
      por estado en el sidebar, List/Board con drag & drop, filtros Status/Label/Assignee,
      Search y Sort, prioridad, catálogo de etiquetas (Settings → Labels) y fecha límite.
- [x] **R3 · Project y explorer:** hecho por el shell único
      (`docs/superpowers/specs/2026-10-11-shell-unico-design.md`): panel derecho con Files
      (explorer con guías y M/A/D) y Git (branch, Pull/Push, Changes, PRs); Project ya no
      existe. Quedan el `•••` por fila del explorer y acciones nuevas de git (crear PR,
      stash, discard).
- [x] **R4 · Team, Overview, Home:** hecho
      (`docs/superpowers/specs/2026-10-12-r4-desk-overview-team-design.md`): sidebar de Desk
      con Connected y Branches, terminales solo como tabs (sin Personalization), Overview con
      My tasks / Due soon / In motion, Team como chat con barra de una línea y tab Start en
      Home.
- [ ] **Worktrees al estilo Orca:** listar, crear y abrir terminales en worktrees propios de
      cada usuario (fase propia).
- [ ] **Branches en Desk:** `•••` por rama, borrar ramas y crear una rama desde la sección.
- [ ] **Aviso cuando alguien se conecta** (Connected no notifica).
- [ ] **Menores de la revisión final del R4:** `GitRecentBranches` con `limit` negativo hace
      panic (el frontend siempre pasa 5); un tab en el nombre del autor corrompe `committedAt`
      (poner `authorname` al final del formato); el `busy` de Branches no se comparte con el
      panel Git y suma un `sync()` por foco; el error de checkout se oculta al colapsar
      Branches o salir de Desk; `TeamHeader` usa `role="banner"` y Team no tiene heading;
      quedan sin uso `memberCaption` y la acción `review-file`; `MESSAGE_ESTIMATE` sobreestima
      las filas agrupadas; el "hoy" de Overview no cambia a medianoche sin otro cambio.
- [ ] **Personalization, más adelante:** elegir colores de acento (el R1 usa gris, como
      opencode); idioma, notificaciones, abrir al iniciar el sistema y buscar actualizaciones
      (de `settings.jpg`).
- [ ] **Terminal en split:** dos terminales lado a lado.
- [ ] **Menores de la revisión final del R1:** el input de
      renombrar va dentro de un `<button>` (HTML inválido) y al hacer click afuera descarta el
      nombre en vez de guardarlo; Settings sin íconos en secciones y bloques (el spec los pide)
      y Members / Invitations sin `h1` de sección; el menú `+` se ubica una sola vez (no sigue
      scroll/resize ni se acomoda abajo); el cierre pregunta al bridge si la terminal corre y
      Log out usa `tabs.length`; `.cli-tag` de 9px en `--text-3`, `.tok-cmt` ~4:1 sobre `--bg`
      y solo pesos 400/500/600 cargados; el menú `•••` de fila hace scroll en la última fila
      del sidebar; el spec enlaza imágenes de `ejemplos/` (gitignored); faltan tests de punta
      a punta de "completar una tarea no cierra su terminal" y "el modo se refleja en el
      sidebar".

- [ ] **Menores de la revisión final del shell único:** el aviso dice "Reconnecting…" al
      arrancar (el estado inicial es `connecting`); el explorer pierde qué carpetas estaban
      abiertas al cambiar a Git, cerrar el panel o relinkear; los borrados y carpetas
      recreadas van al final de su carpeta, fuera del orden alfabético; el picker de Send
      message separa ids con `split(':')`; en `store/notifications.ts` el updater de
      `setItems` limpia timers (efecto) y un lote de más de 3 eventos crea timers de más, y
      las corridas de un agente que inició el propio usuario lo notifican; faltan tests de
      "los mensajes no notifican" y de un lote grande de eventos viejos; el spec dice que el
      panel derecho se oculta antes que el sidebar en ventanas angostas y nada lo oculta;
      `views/Team.tsx` re-exporta `composerRenderCount` (sonda de test); el guard de
      `views.test.ts` no detecta componentes flecha.
- [ ] **Menores de la revisión final del R2:** `task.create` acepta `dueDate: ""` como sin
      fecha (api.md solo lo nombra para `task.update`); `PutTaskLabel` del memstore no
      chequea que la tarea exista (pgstore sí; las ops ya lo cubren); en Settings → Labels el
      input de renombrar sigue mostrando un nombre rechazado después del resync
      (`key={l.name}`) y los invitados ven "New label" aunque no pueden escribir; el `•••` de
      las tarjetas, el picker de etiquetas y el filtro Label no se cierran con Escape ni con
      click afuera, los menús no tienen flechas, y el `aria-label` de las filas y tarjetas
      tapa prioridad, etiquetas, fecha y estado para lectores de pantalla; el comentario de
      `outbox.go` dice que el frontend ya aplicó las ops (no es optimista).

Anotados al cerrar la fase 9 (`docs/superpowers/specs/2026-10-12-fase-9-der-design.md`):

- [ ] **Conexión a una base de datos real:** el DER lee solo archivos del repo; mostrar el
      esquema vivo de una DB del usuario.
- [ ] **ORMs de código:** Django, Rails (`schema.rb`), Drizzle, TypeORM, SQLAlchemy.
- [ ] **Línea de tiempo del esquema por commits:** hoy solo se compara el disco con `HEAD`.
- [ ] **Posiciones compartidas del diagrama:** hoy viven en `localStorage` de cada dispositivo.
- [ ] **Exportar a imagen y minimapa** del diagrama.
- [ ] **Índices, vistas, enums y `UNIQUE`/`CHECK`:** el parser los ignora y el diagrama no los
      muestra.
- [ ] **Revisión de código, más adelante (fase 12):** diff lado a lado, resolver hilos de
      comentarios, sugerencias de código, revisores asignados o mínimo de aprobaciones,
      detectar merges por squash o rebase, crear o sincronizar la PR en GitHub/GitLab.
- [ ] **Menores de la revisión final del R5:** en el handle del panel derecho ←/→ van al revés
      y el handle no tiene foco visible; `MenuButton` pierde el foco con Tab y su etiqueta no
      dice cuántas etiquetas hay elegidas; el menú de perfil no se recorre con flechas ni se
      cierra con Tab, y su error de Sign out se dibuja dentro del riel; "All tasks" no limpia
      el filtro de etiqueta ni la búsqueda; el hilo de la tarea se marca leído con la ventana
      sin foco (Chat sí lo mira); código muerto (`ConnectedList`, `groupByStatus`, íconos
      `bell`/`filter`/`tag`/`board`, reglas de grilla `--sidebar-w`/`--panel-w` pisadas por el
      estilo en línea); `html` y `body` repiten declaraciones, un anillo de foco con color
      fijo y `--overlay` sin valor claro; falta el test de una consulta guardada con
      `layout`/`group`/`status`; el Desk vacío sin soporte de terminal promete "Open a
      terminal"; la fila de "Pick up a task" es una parada de Tab vacía; Overview con rama
      vacía termina en " · "; "Toggle sidebar" en Overview no hace nada visible; Recent se
      vacía si `localStorage` falla y no suma tareas creadas.
- [x] **Login con email y con GitHub:** hecha el 2026-10-25.
- [ ] **Menores diferidos de Login con email y GitHub:**
      CancelSignIn que llega después del éxito de auth.SignIn deja el refresh token guardado
      mientras la UI muestra el inicio (`bridge.go`, SignIn); `signedOut` quedó entre el
      comentario de documentación de Stop y Stop (`syncsvc/workspace.go`); la protección
      contra doble clic de PendingInvitations/SignIn usa estado en vez de un busyRef;
      TestCancelSignIn espera en `<-opened` sin timeout; la sección Desktop de AGENTS.md no
      lista `last_sign_in`.
- [x] **Menor de Login resuelto al correr las suites (2026-10-25):** el test de cuenta
      regresiva usaba `shouldAdvanceTime: true`; ahora controla el reloj y espera los efectos
      con `act` antes de avanzar el tiempo.
- [ ] Revisar los roles: el usuario los encontró raros al invitar desde Team (pendiente de definir).
- [ ] **Atajos de teclado** (pedido al diseñar el R5): ⌘K abre el menú de opciones, ⌘D divide
      la pantalla en varias terminales, ⌘E esconde el sidebar.
- [ ] **Lotes no atómicos en el outbox del desktop (revisión final de la fase 12):** si el
      server rechaza un lote, `syncsvc` reintenta op por op y descarta solo las rechazadas;
      los efectos cruzados que el spec manda "en el mismo lote" pueden quedar a medias (el
      mensaje "Approved" sin la decisión, la tarea Completed con la PR cerrada). Aislar por
      grupo de `Mutate` en vez de por op.
- [ ] **Menores de la revisión final de la 12:** la detección de merge corre también para
      guests (403 y resync en cada sync) y el Open PR del panel Git no mira el rol; quien
      pierde la carrera de Open PR cae en "Pick a pull request."; `pr.create` de un actor no
      usuario da `forbidden` y `api.md` dice `invalid`; falta test de storetest de PR abierta
      única (memstore acepta una segunda); `PrComment` no muestra la hora; Mark merged manual
      y el `thread.create` del hilo de tarea usan ids de op al azar (no idempotentes); falta
      test de `IsMerged` con merge commit real; `Compare` sin merge base da un error genérico.


## R5 y R5b · Rediseño macOS (2026-10-20)

- [ ] Ejecutar las suites de frontend y desktop de R5b (y server pendiente de R5) cuando el usuario lo pida
      explícitamente. Se escribieron y adaptaron los tests del plan, pero no se ejecutaron.
- [ ] Revisión visual de Home, Desk, Tasks, Reviews, Team, Database y Settings en claro y
      oscuro a 1280×800 y 1024×700, incluidos arrastre de ventana, semáforos, ambos
      separadores, paneles Files/Git y scroll horizontal del tablero. Cualquier revisión en navegador
      requiere confirmación explícita previa del usuario.
- [ ] Comprobar el cambio de apariencia System con macOS y la app abierta.

R5b: hoja de estilos consolidada, anchos persistidos, Desk sin pregunta, tablero único y
filtros en menú, detalle y menús ajustados. No se ejecutó el recorrido visual ni las suites;
no se afirma que estén en verde. No se modificaron server, bridge ni Go.


## Fase 13 · Lo que quedó afuera (2026-11-02)

La fase 13 cubrió solo dos avisos: el agente te espera y te asignaron una tarea. Quedan sin
hacer, de lo que la fase pensaba al principio:

- Avisos por menciones en chats.
- Avisos por pedidos de review.
- Bandeja de "lo que te toca".
- `@todos`.

## Terminales y pestañas · Pendiente de prueba manual (2026-11-07)

Las tareas se cerraron con las suites en verde (965 tests de frontend, Go con `-race`, lint y
build), pero sin capturas ni prueba en la app real. Quedan para probar en la copia instalada:

- Shift+Enter en Claude Code y en Codex (salto sin enviar; con IME no rompe la composición).
- ⌘W nunca cierra la ventana, tampoco fuera del Desk; ningún atajo hace sonar el beep.
- ⌘T desde Tasks trae el Desk y abre el menú anclado al "+".
- Cambiar de worktree no corta lo que corre en el otro; arrastrar pestañas conserva el scrollback.
- Arrastre de pestañas y bordes de paneles dentro del WebView de Wails.
- ⌘P abre un archivo en VS Code y en Cursor.
- Capturas en claro y oscuro, 1280×800 y 1024×700.

## 4. Limpieza local (resuelta 2026-09-14)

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

# Server sin base (memoria)
cd server && env -u TEAMUP_DB_URL -u TEAMUP_JWT_SECRET -u TEAMUP_ENCRYPTION_KEY go run ./cmd/server

# Tests (TEAMUP_TEST_DB_URL en .env incluye los de Postgres)
cd server && go test -race ./...
```

`.env` local (gitignored) ya tiene `POSTGRES_PASSWORD`, `TEAMUP_DB_URL`, `TEAMUP_JWT_SECRET`,
`TEAMUP_ENCRYPTION_KEY` y `TEAMUP_TEST_DB_URL`.

## Varios proyectos y Sessions · Cierre y pendientes (2026-11-09)

Implementación del plan `docs/superpowers/plans/2026-11-08-varios-proyectos-y-sesiones.md`:
terminales y Git por proyecto, xterm persistentes, navegación sin cierre, avisos en el selector,
estados de agente, índice local y reanudación desde Sessions. Los tests se escribieron/adaptaron
pero **no se ejecutaron**, conforme a `implementar-plan-inline`; no se acredita una suite verde.
Se verificaron `npm run build` (TypeScript + Vite), `desktop/scripts/build-frontend.sh` y
`go build ./...` del desktop. Las advertencias del linker de macOS y del tamaño del bundle
no impidieron la compilación. `scripts/local/install.sh` reinstaló la copia diaria y su servidor
respondió. Se relanzaron el servidor de desarrollo en :8788 y su desktop.

Revisión visual autorizada explícitamente por el usuario y realizada en la app Wails instalada,
sin fixtures escritos sobre historiales reales:

- [x] Worktree/Project/All; All listó 800 sesiones. Búsqueda con contador (1 de 800), títulos,
      respuestas, mensajes, subagentes, modelo, detalle desplegado y menú de copia/Resume.
- [x] Tema oscuro y claro, ventana original y maximizada. Se restauró el tema System.
- [x] Shells de delfin y Oikos conservadas al cambiar de proyecto y pasar por Home;
      salida recibida en segundo plano visible al regresar.
- [x] Reanudación de Claude Code y Codex. La confianza de carpeta que pidió Codex se aceptó
      solo después de la autorización específica del usuario. Claude respondió un mensaje
      inofensivo sin herramientas ni cambios de archivos.
- [x] Waiting en pestaña y fila; salir de Claude a la shell limpia el estado. Al terminar su turno
      desde Oikos, punto azul en botón/fila de delfin y toast `delfin · Claude Code`; clic en el
      aviso vuelve a su proyecto y pestaña. Ningún punto de delfin en barra/sidebar de Oikos.
- [x] Sesión recién modificada: diálogo con texto exacto y Cancel; fila Folder deleted deshabilitada.
- [x] Terminales de revisión cerradas y copia instalada devuelta a Home.

Pendiente de evidencia adicional:

- [ ] Suites completas de desktop y frontend, solo cuando el usuario lo pida explícitamente.
      Antes, estimar consumo; no hay presupuesto ni telemetría confiables para calcular un
      porcentaje de tokens ni garantizar un corte automático al 17%.
- [ ] Captura simultánea de Working/Waiting, interrupción con Esc, salida de pantalla alternativa
      y navegación entre proyectos con ambos agentes trabajando.
- [ ] Selector con punto de agente y anillo de tareas simultáneos; indicador de tareas de Home.
- [ ] Notificación nativa de macOS con ventana sin foco y clic de regreso.
- [ ] Reanudar desde un proyecto todavía no abierto, worktree suelto, CLI no instalada y Codex
      en carpeta borrada con aviso y fallback al clon correcto; confirmar Resume de sesión reciente.
- [ ] Show more con carga grande y matriz visual completa en ambos tamaños/temas.
- [ ] La copia instalada mostró `Reconnecting…` durante el recorrido. No se acredita sync en vivo
      ni se diagnosticó esa conexión fuera del alcance desktop/frontend de este plan.
- [ ] Algunas sesiones importadas de Codex se mostraron con id y `0 messages`, aunque el CLI
      reanudó su conversación. Desde el 2026-11-09 el parser también lee `response_item`
      (32a47b75): falta comprobar en la app que esas sesiones muestran prompt y mensajes.


## Revisión y QA de integración a main (2026-11-09)

- [x] Resolver los cinco hallazgos del [review](reviews/2026-11-09-varios-proyectos-qa.md):
      corregidos el 2026-11-09; las regresiones QA pasan sin skip ni xfail.
- [x] Ejecutar las suites: frontend (1036 tests, build, lint), desktop (`-race`), server y
      contrato del gate en verde el 2026-11-09. Los timeouts de `termsvc` bajo carga eran un
      bug real (agente que arranca lento desarmaba el turno), corregido en 71c3d3fa. Merge a
      main 5ad1a36b, pusheado; CI de main en verde.
- [ ] Probar en la app que un agente que tarda en arrancar avisa igual al terminar su turno.
- [ ] `termsvc` volvió a fallar una vez en el pre-push del 2026-11-09 (después de 71c3d3fa);
      el reintento pasó y la prueba de estrés no lo reprodujo. Identificar qué test falla
      (correr el gate guardando la salida) antes de suponer que es carga.
- [ ] Reinstalar la copia de uso diario con `scripts/local/install.sh` (cerrar la app antes):
      `/Applications/teamup.app` todavía no tiene varios proyectos ni Sessions.
- [ ] Hacer obligatorio `Main QA gate` en la protección remota cuando GitHub lo permita.
      La consulta respondió 403 por las capacidades de la cuenta/repositorio; no se cambiaron.
      El hook local de pre-push protege destinos main en los clones que habilitan `.githooks`.
