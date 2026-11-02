# Fase 13 — Notificaciones: el agente terminó y te asignaron una tarea

Estado: diseño (2026-10-30). Reemplaza el alcance de "Fase 13 — Notificaciones y bandeja" del
`docs/ROADMAP.md`: esta fase cubre solo dos casos.

## Por qué

El usuario trabaja con teamup abierto, en una terminal de Desk con un agente (claude, codex…).
Se pierde dos cosas:

1. que el agente terminó de responder (o se frenó a pedir permiso) y lo está esperando;
2. que alguien le asignó una tarea, en ese proyecto o en otro.

Los avisos que existen hoy (abajo a la derecha) se van solos a los 5 s, no distinguen una
asignación de cualquier movimiento de un compañero y solo cubren el proyecto abierto.

Éxito: dejás un agente trabajando, te vas a otra pestaña, a otro proyecto o a otra app, y te
enterás cuando te necesita o cuando te asignan algo, sin vigilar.

## Qué se construye

Dos disparadores. Cada uno produce **los dos avisos**:

- **Aviso dentro de teamup:** el aviso de abajo a la derecha, pero este **no se va solo**. Queda
  hasta que lo tocás (te lleva a la terminal o a la tarea) o lo cerrás. Más una **marca que
  dura** hasta que mirás el lugar (ver abajo).
- **Notificación de macOS**, con el mismo texto. Al tocarla, teamup pasa al frente y abre esa
  terminal o esa tarea.

### Disparador 1: el agente te está esperando

- Textos: título "Claude Code is waiting", cuerpo "<proyecto> · <nombre de la pestaña>". El
  nombre del agente sale de la CLI detectada; si no se sabe, "Agent is waiting".
- Marca: un punto en la pestaña de esa terminal hasta que la abrís.
- **Detección genérica, sin integraciones por CLI** (decisión del usuario: si claude o codex
  cambian su forma de avisar, teamup no tiene que cambiar). Se mira la terminal, no al agente:
  - **Silencio después de actividad:** mientras trabaja, un agente escribe sin parar (spinner,
    texto, herramientas). Si después de que le mandaste algo hubo salida y luego **5 s** sin
    salida, el agente te espera. Esto también cubre cuando se frena a pedir permiso, a propósito.
  - **Qué cuenta como "le mandaste algo"** **[decisión del builder]**. Criterios que la
    implementación tiene que cumplir, con tests:
    - escribir medio prompt y quedarte pensando más de 5 s **no** avisa (el eco de lo que tipeás
      no es "el agente trabajando");
    - responder un pedido de permiso con una sola tecla (`1`, `y`, Enter) **sí** rearma el turno;
    - lo que xterm manda solo (reportes de foco `ESC [ I`/`ESC [ O`, mouse, respuestas a
      consultas de la terminal) no rearma nada; cambiar de pestaña no dispara avisos.
    La entrada llega por `Service.Write` (`termsvc.go`); el mecanismo (Enter, umbral de salida,
    filtro de secuencias) lo elige el builder.
  - **Campana de la terminal (BEL, `\a`):** si llega, avisa en el momento sin esperar los 5 s.
    Los OSC de notificación (`OSC 9`, `OSC 777`) cuentan igual que la campana.
  - **Un aviso por turno:** después de avisar, no vuelve a avisar en esa pestaña hasta que
    escribas algo en ella.
- Solo mientras corre un agente en la pestaña: el proceso en primer plano del PTY es una de
  las CLIs de `agentcli.Catalog`. Da igual si se abrió desde el menú o se tipeó a mano. Cuando
  el agente termina (`/exit`) y vuelve el shell, la pestaña deja de contar. Un shell común,
  `npm run dev`, etc., nunca avisan. **[Decisión del builder]** Como `codex` y `gemini` se
  instalan con npm y corren como `node`, la comparación se hace contra los argumentos del
  proceso (`argv`), no solo contra su nombre.
- El usuario aceptó que alguna vez avise de más (un comando del agente que se queda callado
  5 s). Los 5 s son una constante a ajustar con el uso.

### Disparador 2: te asignaron una tarea

- Textos: título "<Persona> assigned you #<n>", cuerpo "<título de la tarea> · <proyecto>". El
  `#<n>` y el título solo se conocen en el proyecto abierto o si vienen en el op (`task.create`):
  si no, "<Persona> assigned you a task" y cuerpo "<proyecto>". No se baja el snapshot de otro
  proyecto para esto.
- Cuenta en **cualquiera de tus proyectos**, no solo el abierto. Si te la asignás vos mismo, no
  avisa. Si te asignan varias de golpe, un aviso por tarea.
- Cuenta tanto `task.assign` hacia vos como `task.create` con vos en `assigneeIds` (el diálogo
  New task asigna así, en un solo op). En los dos casos, solo si el `actorId` del op no sos vos.
- Marca: la tarea queda "nueva para vos" hasta que la abrís. Se ve como un punto en su tarjeta
  del tablero, en el ícono de Tasks del riel (si el proyecto abierto tiene alguna) y en la fila
  del proyecto en Home (si es otro proyecto).

### Cuándo no se avisa

- Si teamup está al frente y estás mirando esa misma terminal o esa misma tarea: nada.
- Si teamup está al frente pero mirando otra cosa: solo el aviso dentro de teamup (con su
  marca), sin notificación de macOS. **[Decisión del builder]** Es lo que hacen Slack o Mail; el
  usuario lo puede revisar.
- Si teamup no está al frente: los dos.

## Fuera de alcance

Menciones en chats, pedidos de review, bandeja de pendientes, `@todos`, sonidos propios,
preferencias por tipo de aviso, notificaciones con la app cerrada.

## Cómo (lo que ya está decidido)

### Detección en la terminal (desktop, Go)

`termsvc` ya lee la salida del PTY en `pump` (`desktop/internal/termsvc/termsvc.go:168`) y sabe
si hay un proceso en primer plano (`busy()`, `pty_unix.go:149`). La detección va ahí, donde
están los tiempos reales, y emite un evento nuevo `terminal:waiting {id, cli}`. El nombre del
proceso en primer plano se obtiene del pgrp del PTY y se compara con los `Binary` del catálogo.
Lo que el usuario manda a la pestaña (`Service.Write`) rearma el turno según los criterios de arriba.

### Notificación de macOS (desktop, Go)

- Servicio `notifications` de Wails v3 (`github.com/wailsapp/wails/v3/pkg/services/notifications`,
  ya está en beta.17): `RequestNotificationAuthorization`, `SendNotification` con `Data` para
  saber adónde ir, y `OnNotificationResponse` para el clic.
- El servicio exige un bundle con `CFBundleIdentifier` y, bajo `go run`, hace fallar el
  arranque de la app. Por eso **se registra solo si hay bundle id**. En desarrollo no hay
  notificaciones de macOS, solo los avisos dentro de teamup.
- Wails muestra el banner aunque la app esté al frente (no se puede apagar), así que la regla
  "al frente: no mandar a macOS" se aplica antes de llamar a `SendNotification`.
- Al tocar la notificación, el callback pasa al hilo principal, trae la ventana al frente y
  emite al frontend adónde ir.
- `scripts/local/install.sh` firma la app ad hoc (`codesign --sign -`) y le agrega un ícono, que
  macOS puede pedir para listar la app en Notificaciones.
- Riesgo: no está comprobado que una app firmada ad hoc pueda pedir permiso y mostrar banners.
  **La tarea 1 lo prueba antes de todo lo demás.** Si no funciona, se vuelve con el usuario
  antes de seguir.

### Asignaciones de otros proyectos

Hoy el desktop solo escucha el WebSocket del proyecto abierto. **No hace falta tocar el
servidor ni `shared/api.md`**: el desktop consulta cada 60 s
`GET /v1/workspaces/{id}/ops?since={seq}` de **todos** tus proyectos, con un cursor por
proyecto, y busca las asignaciones descritas arriba. **[Decisión del builder]** Una sola fuente
de verdad para todos los proyectos: así no se pierde nada cuando el sync del proyecto abierto
reemplaza el snapshot entero sin pasar ops (`resync`), ni al cambiar de proyecto. Los ops en
vivo del proyecto abierto solo hacen que el aviso llegue antes; se deduplica por seq del op.

- Cursor por proyecto guardado en el SQLite local. La primera vez se pone en el último seq sin
  avisar (nada de una avalancha de asignaciones viejas).
- Así también se avisa, al abrir la app, lo asignado mientras estaba cerrada.
- Las tareas "nuevas para vos" se guardan en el SQLite local (por dispositivo).

### Frontend

- La lógica de "¿estás mirando eso?" vive en el frontend, que conoce la pestaña activa, la vista
  y el foco de la ventana. Recibe `terminal:waiting` y las asignaciones, decide qué mostrar y
  pide la notificación de macOS a Go cuando corresponde.
- Los avisos persistentes y las marcas usan los componentes de `shared/components`. Los avisos
  de trabajo de compañeros que existen hoy siguen igual (se van a los 5 s).

## Lo que queda para el builder

Forma exacta de los eventos y del método del bridge, cómo se guarda el estado "nueva para vos",
el diseño visual del punto (siguiendo los que ya existen), y los tests.

## Tareas

1. **Prueba de notificaciones de macOS.** Registrar el servicio solo con bundle id, firmar ad
   hoc e ícono en `install.sh`, mandar una notificación de prueba y recibir el clic. El usuario
   la prueba en la copia instalada. Si falla, parar y decidir con el usuario.
2. **Detección en `termsvc`:** silencio tras actividad, campana/OSC, un aviso por turno con los
   criterios de rearme, solo mientras una CLI del catálogo está en primer plano (por `argv`).
   Tests con un PTY falso y reloj controlado.
3. **Avisos dentro de teamup para la terminal:** aviso persistente, punto en la pestaña, clic
   que abre la terminal, regla de "estás mirando".
4. **Notificación de macOS para la terminal**, con la regla de foco y el clic que trae la app
   al frente en esa pestaña.
5. **Asignaciones (todos los proyectos):** consulta cada 60 s con cursor local por proyecto,
   `task.assign` y `task.create` hacia vos, deduplicado con los ops en vivo del proyecto abierto.
6. **Avisos de asignación:** aviso persistente, marca "nueva para vos" en tarjeta, riel y Home,
   notificación de macOS, clic que abre el proyecto y la tarea.
7. **Cierre:** `AGENTS.md` (notificaciones solo en la copia instalada), `docs/ROADMAP.md` (fase 13
   reducida a estos dos casos; menciones, reviews y bandeja quedan pendientes en
   `docs/PENDIENTES.md`), suite completa en verde y prueba manual del usuario.
