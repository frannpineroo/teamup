# Fase 7 — Mejoras de frontend

> Rama: `fase-7-frontend-improvements`, creada desde `main`. Detalle de producto en
> [`docs/frontend-improvements.md`](../frontend-improvements.md). Este archivo es el
> desglose de implementación: un corte a la vez, cada uno con prueba y criterio de
> aceptación propios.

## Objetivo

Que la UI deje de quedar colgada en `Loading…`, distinga carga / contenido / error / sin
conexión, y deje de re-renderizar toda la app por un draft o un evento de presencia. Al
terminar los P0, fase 5 (chat en vivo) y fase 3 (offline) pueden apoyarse en estados y
suscripciones que ya no se rompen al primer evento.

## Depende de

- Fase 0: el store ya habla con `WorkspaceClient`. Hoy `onStatus` está cableado en el
  puerto (`client/types.ts`) y el mock emite `'live'`, pero el store lo ignora
  (`workspace.tsx` pasa `onStatus: () => {}`). El bootstrap es un `ready: boolean` y un
  fallo de Git se guarda como `{ content: '' }`.

## Bloquea a

- Fase 5: typing/presencia en vivo multiplican renders si el store sigue siendo un único
  contexto.
- Fase 3: sin `offline` / `error` / reintento, el desktop no tiene cómo mostrar pérdida de
  red.

## Alcance

**Adentro (esta fase, en oleadas):**
- P0: estados de bootstrap, Git y conexión; aislar el store.
- P1: selectores/índices memoizados; layout bajo 1080px y jerarquía visual.
- P2: virtualización; accesibilidad de overlays y botones iconográficos.

**Afuera (explícitamente):**
- No tocar `shared/api.md` ni `shared/entities.md` salvo que un corte lo necesite (entonces
  spec + código en el mismo PR).
- No implementar fase 4 (WebSocket real). `onStatus` ya existe en el puerto; se consume.
- No login, no OAuth, no desktop, no typing UI.
- No convertir Project en un editor.
- P1/P2 no arrancan hasta cerrar P0.

## Specs relevantes

No cambia el protocolo. Consume:
- `shared/api.md` § `WorkspaceClient.subscribe` / `onStatus` / `ConnectionStatus`.
- `shared/api.md` § `GitPort` (`tree`, `file`, `diff`).
- `shared/entities.md` para no duplicar datos al partir contextos.

## Cómo se trabaja

Un corte = un commit (o un PR chico si el corte se infla). No mezclar P0 de conexión con
partir el store. Orden fijo: 7.1 → 7.2 → 7.3 → 7.4, después 7.5–7.8. Cada corte tiene que
dejar `npm test -- --run` y `npm run lint` verdes en `frontend/`.

Verificar en el browser el flujo del corte (no solo el test) porque es UI.

---

## Oleada P0-A — Carga, error y conexión

Hoy: `ready` es un boolean; `boot().catch` solo hace `console.error`; Git tree no tiene
estado; `openFile` en error escribe contenido vacío; `onStatus` es no-op.

### Corte 7.1 — Máquina de estado del bootstrap

**Qué:** reemplazar `ready: boolean` por un estado explícito del workspace.

**Estado propuesto** (un solo tipo, reutilizado después por Git):

```ts
type LoadState =
  | { status: 'loading' }
  | { status: 'ready' }
  | { status: 'error'; message: string }
```

El provider sigue sin montar `App` hasta `ready`. En `loading` y `error` muestra una
pantalla propia, no `Loading…` eterno.

**Archivos:**
- Crear: `frontend/src/components/BootScreen.tsx` (loading vs error + botón Reintentar).
- Modificar: `frontend/src/store/workspace.tsx` (`ready` → `boot`, `boot().catch` setea
  error, Reintentar vuelve a llamar `boot`).
- Test: `frontend/src/store/workspace.test.tsx`.

**Pruebas:**
- Sigue pasando el test actual de boot feliz.
- Nuevo: si `client.snapshot` rechaza, se ve el mensaje y Reintentar; un segundo intento
  exitoso monta el workspace. Hacer el mock fallar vía `vi.spyOn` sobre el cliente del
  módulo fresco, o inyectar un cliente de test si hace falta un hueco mínimo. No
  reescribir `MockClient` entero.

**Hecho cuando:**
- [x] Fallo de snapshot o sign-in muestra texto accionable + Reintentar.
- [x] El boot feliz no cambia visualmente salvo dejar de decir solo `Loading…` (puede
      seguir el copy “Cargando workspace…”).
- [x] No se toca Git, titlebar ni vistas.

**No hacer acá:** skeletons de árbol, chip de conexión, partir el contexto.

### Corte 7.2 — Estado del árbol Git

**Qué:** el árbol deja de ser `GitFileNode | null` ambiguo (null = ¿cargando o vacío?).

**Estado:** `tree: LoadState` + el nodo cuando `ready`. Si el tree falla, Project muestra
error + Reintentar en el panel del árbol, no un árbol vacío.

**Archivos:**
- Modificar: `frontend/src/store/workspace.tsx` (el `client.git.tree()` del boot).
- Modificar: `frontend/src/views/Project.tsx` (árbol: loading skeleton / error / nodos).
- Test: `frontend/src/store/workspace.test.tsx` o un test de `Project` con store ya ready
  y tree en error (el más chico que falle de verdad).

**Hecho cuando:**
- [x] Tree en vuelo ≠ tree vacío ≠ tree con error.
- [x] Reintentar pide `git.tree()` de nuevo sin rehacer el snapshot.
- [x] El resto de la app (tareas, chat) sigue usable si el tree falló.

**No hacer acá:** carga de archivo puntual, virtualización del árbol.

### Corte 7.3 — Estado por archivo Git

**Qué:** `openFile` no puede tratar un error como `{ content: '' }`. Cada path tiene
carga / contenido / error.

**Estado propuesto** (en el cache, no en `entities`):

```ts
type GitFileEntry =
  | { status: 'loading' }
  | { status: 'ready'; content: string; diff?: { type: string; text: string }[] }
  | { status: 'error'; message: string }
```

`selectors.ts` no debe proyectar un error como archivo vacío. Project muestra skeleton o
error + Reintentar en el visor; el empty state de “Select a file…” solo si no hay path.

**Archivos:**
- Modificar: `frontend/src/store/selectors.ts` (`GitFileCache`), `workspace.tsx`
  (`openFile`), `views/Project.tsx`.
- Test: selector o store: path en loading no produce `fileContents[path]` listo; path en
  error no es content `''`.

**Hecho cuando:**
- [x] Archivo seleccionado es carga, contenido o error — nunca los tres ambiguos.
- [x] Reintentar vuelve a pedir `git.file` + `git.diff` de ese path.
- [x] Un archivo que falla no pisa el cache de otros paths.

**No hacer acá:** cancelación/dedup de requests (eso es P2, corte 7.15), highlight bajo
demanda.

### Corte 7.4 — Señal de conexión en la titlebar

**Qué:** dejar de ignorar `onStatus`. Guardar `ConnectionStatus` del puerto y mostrarlo
discreto en la titlebar. Si pasa a `offline`/`error`/`connecting`, la última vista sigue
en pantalla (no volver a BootScreen).

**Hoy:** `ConnectionStatus = 'offline' | 'connecting' | 'live' | 'syncing' | 'error'` en
`client/types.ts`. Mock emite `'live'` al suscribirse. HttpClient ya tiene `status()`.

**Archivos:**
- Modificar: `frontend/src/store/workspace.tsx` (`onStatus` setea estado).
- Modificar: `frontend/src/App.tsx` (chip en `.title-actions`).
- Test: tras boot, el store expone `connection: 'live'`. Con un spy, emitir `offline` y
  comprobar que el workspace sigue mounted y el chip cambia.

**Hecho cuando:**
- [x] Titlebar muestra conexión (texto, no solo color): p.ej. En vivo / Sin conexión /
      Reconectando / Error.
- [x] Offline no desmonta `App` ni borra `entities`.
- [x] `onResync` existente sigue funcionando; no mezclar resync con BootScreen.

**No hacer acá:** reconexión real de WebSocket (fase 4). El mock puede exponer un helper
de test para disparar `onStatus` si hace falta; no simular red de verdad.

**P0-A cerrado cuando** los tres criterios de `frontend-improvements.md` §2 pasan.

---

## Oleada P0-B — Aislar el store

Hoy: un `Ctx` con un `value` que depende de `ui` entero. Cada tecla en un draft cambia
`ui` → nuevo `value` → todos los `useWorkspace()` re-renderizan (Sidebar, Overview,
titlebar, overlays).

Partir contextos **sin** cambiar el modelo de `entities.md`. Las vistas pueden seguir
usando hooks; lo que cambia es *qué* hook. Migrar vista por vista, no un big-bang.

### Corte 7.5 — Medir y fijar el contrato de hooks

**Qué:** listar consumidores de `useWorkspace` (hoy: `App`, `Sidebar`, `ChatTabs`,
`ContextPanel`, `Overlays`, y las 7 vistas). Extraer el tipo `Store` a
`frontend/src/store/types.ts` si ayuda. Agregar un test (o probe) que cuente renders de
`Sidebar` al despachar `set-chat-draft`.

**Hecho cuando:**
- [x] Hay un test rojo (o un probe documentado) que demuestra: draft → Sidebar render.
- [x] Ningún cambio de comportamiento de producto.

Este corte es el baseline. Sin él no se sabe si 7.6 sirvió. Probe: test
`re-renders Sidebar when set-chat-draft fires (7.5 baseline; 7.6 inverts this)`
en `frontend/src/store/workspace.test.tsx` (green: el recuento sube; 7.6 lo invierte).

### Corte 7.6 — Contexto de dominio vs contexto de UI

**Qué:** dos providers adentro de `WorkspaceProvider`:

1. `DomainContext`: `workspace`, `chats`, `currentUser`, `connection`, acciones de
   dominio (`dispatch` de ops, `openTask`, …).
2. `UiContext`: `view`, `focus`, `taskId`, drafts, palette, toasts.

`dispatch` estable (`useCallback` / ref) para que no invalide a los dos.

Migrar primero `Sidebar` y `Overview` a un `useDomain()` que **no** se suscribe a drafts.

**Archivos:** `workspace.tsx` (split interno), `Sidebar.tsx`, `Overview.tsx`, el test de
7.5 que ahora tiene que pasar.

**Hecho cuando:**
- [x] El test de 7.5: escribir en chat no re-renderiza `Sidebar` ni `Overview`.
- [x] El resto de vistas puede seguir en `useWorkspace()` unificado un corte más.

### Corte 7.7 — Drafts fuera del valor de dominio

**Qué:** `chatDrafts` / `askDraft` / `composerFocus` en un tercer contexto chico
(`ComposerContext`) o quedarse en `UiContext` si 7.6 ya aisló Sidebar. Completar la
migración de `Chat.tsx` y `ContextPanel.tsx` para que el pane inactivo no se entere del
draft del pane activo.

**Hecho cuando:**
- [x] Presencia (`onPresence`) no re-renderiza el composer.
- [x] Un draft no re-renderiza Activity ni Tasks.

### Corte 7.8 — Acciones estables y memo de hojas

**Qué:** `useCallback` en `openView` / `openTask` / `openFile` / `toast` / `send` / `ask`;
`memo` en `Sidebar`, filas de Tasks/Activity que ya reciben entidades resueltas.

**Hecho cuando:**
- [x] Los tres criterios de `frontend-improvements.md` §3.
- [x] No hay copia de `entities` “para la UI”: las vistas siguen leyendo el mismo
      workspace proyectado.

**P0-B cerrado cuando** escribir en chat y una presencia no refrescan pantallas ajenas.

---

## Oleada P1 — Selectores y layout (después de P0)

### Corte 7.9 — Índices memoizados

✅ Hecho. `createWorkspaceBuilder` (`selectors.ts`) reutiliza el `Task` de cada id mientras
sus entidades no cambien y expone `index` (`membersById`, `tasksById`, `prsByTaskId`) por
`useDomain()`. Tests en `store/selectors.test.ts`.

`membersById`, `tasksById`, `prsByTaskId` en `selectors.ts`. Una op sobre una tarea no
reconstruye el view-model de todas. Tests en `selectors.test.ts` para
tarea–miembro–PR y visibilidad de chats. Las vistas dejan de hacer `.find` por fila
donde duela (Tasks, Activity, Chat) — migrar las que el profiler marque, no todas de
una.

### Corte 7.10 — Layout a 900px

✅ Hecho. `min-width` 760px, botón de panel en la titlebar (estado en `localStorage`,
`lib/panelPref.ts`), sidebar de iconos bajo 960px. Verificado sin scroll horizontal a 760,
900 y 1100px. Tests en `layout.test.tsx`.

Hoy `min-width: 1080px` (verificar en `index.css` / `App.tsx`). Intermedio: ocultar
ContextPanel bajo demanda y recordar el estado. Mínimo: sidebar compacta o overlay.
Criterio: navegación, tareas y chat a 900px sin corte horizontal global.

### Corte 7.11 — Jerarquía visual de estados

✅ Hecho. `StatusBadge` (icono + texto) en Tasks y TaskDetail; `--text-3` sube a AA;
foco de 2px y hover en filas. El modelo no tiene `Bloqueada` ni `Requiere respuesta`, así que
solo cubre los cuatro estados de tarea existentes. Tests: `StatusBadge.test.tsx`,
`contrast.test.ts`.

Etiqueta + icono, no solo color (`En revisión`, `Bloqueada`, `Requiere respuesta`).
Contraste AA en metadatos chicos. Hover/foco/selección visibles. Sin rediseñar el
producto.

---

## Oleada P2 — Virtualización y a11y (después de P1, o en paralelo si P0/P1 ya cerraron)

### Corte 7.12 — Árbol de repo virtualizado

✅ Hecho. `lib/virtual.ts` (`useVirtualList`, alturas medidas, scroll root con
`data-scroll-root`) y `flattenTree`; el árbol renderiza solo las filas visibles. Sin librería
nueva: el ecosistema del repo no tenía ninguna.

Aplanar el tree y virtualizar. No bloquear con decenas de miles de archivos. Preferir
una lib ya en el ecosistema (medir antes de inventar).

### Corte 7.13 — Visor de código virtualizado

✅ Hecho. `views/CodeLines.tsx`: líneas de altura fija (19px, `.code-line`), solo las
visibles se resaltan.

Solo líneas visibles. Highlight de la ventana visible, no de todo el archivo.

### Corte 7.14 — Feed y chat virtualizados

✅ Hecho. `components/VirtualList.tsx` para Activity y el chat directo de Team (altura
variable, `ResizeObserver` por fila).

Activity y mensajes del hilo activo.

### Corte 7.15 — Paleta y cache Git en vuelo

✅ Hecho. `components/Palette.tsx` se monta al abrir (índice una vez, debounce de 120ms,
resultados virtualizados). `openFile` no repite una carga en vuelo; una respuesta vieja no
pisa a la nueva (`fileGenRef`).

Indexar al abrir la paleta, debounce de query, virtualizar resultados. Deduplicar y
cancelar `git.file`/`git.diff` al cambiar de selección (completa lo que 7.3 dejó
afuera).

### Corte 7.16 — Accesibilidad de overlays y botones

✅ Hecho. `components/Dialog.tsx` (`role="dialog"`, `aria-modal`, nombre, `Escape`, trampa
de foco, restaura foco). Paleta como combobox/listbox, filtro de Tasks como tabs,
`aria-current` en la sidebar, toasts con `aria-live`, textareas etiquetados.

`aria-label` en `+` / `×` y textarea de composición. Overlays: `role="dialog"`,
`aria-modal`, título, `Escape`, trampa de foco, restaurar foco. Tests Testing Library.

---

## Criterios de aceptación (fase completa)

- [x] P0-A: fallo de snapshot, Git o `onStatus` deja mensaje accionable; archivo
      seleccionado no es ambiguo; reconexión no tira la vista.
- [x] P0-B: draft y presencia no re-renderizan Sidebar/Overview/paneles ajenos.
- [x] `cd frontend && npm test -- --run` y `npm run lint` verdes (67 tests, 9 archivos; 2026-09-28).
- [x] Verificado el flujo de cada corte P0 (en el desktop; ya no hay versión web) (boot error, file error, chip,
      escribir en chat sin parpadeo del sidebar).
- [x] P1/P2: los criterios de `frontend-improvements.md` §§1, 4, 5, 6 cuando se
      implementen; no bloquean mergear P0 si se parte en PRs.

## Decisiones tomadas / a revisar

- **Copy de BootScreen en inglés**, igual que el resto de la UI (`Loading…`, `Select a file…`):
  `Loading workspace…`, `Could not load workspace`, `Retry`. No mezclar idiomas en este corte.
- **Un corte, un commit.** Si un corte se pasa de ~un archivo de store + una vista +
  tests, se parte antes de codear.
- **No meter Zustand/Redux en 7.5–7.6.** Primero contextos partidos. Si P0-B no alcanza,
  se reevalúa un store externo en una decisión explícita, no de contrabando.
- **Copy en español** en pantallas nuevas (BootScreen, chip, errores de archivo),
  consistente con el resto de UI. Si la UI actual está en inglés, seguir el idioma que
  ya está en pantalla (hoy: `Loading…`, `Select a file…`) — no mezclar en el mismo
  corte. Decidir en 7.1 y mantenerlo.
- **Skeletons:** los mínimos (bloque gris del árbol y del code-view). No un design
  system nuevo.

## Notas de implementación

- `workspace.tsx` ya tiene `UiState` separado de `entities`/`presence` en el reducer;
  el problema es el `value` único del context, no que el estado esté mezclado en un
  solo `useState`.
- Tests de integración del store: `vi.resetModules()` + `import()` dinámico por test
  (`workspace.test.tsx`). Seguir ese patrón al mockear fallos de snapshot/Git.
- `MockClient.subscribe` llama `onStatus('live')` al instante; útil para 7.4.
- El cliente es singleton de módulo (`client/index.ts`). No hace falta un server real
  para esta fase.
- Al mergear: marcar fase 7 en `docs/ROADMAP.md` (o dejarla 🚧 si solo se mergea P0 y
  P1/P2 quedan para otro PR de la misma rama/fase).
