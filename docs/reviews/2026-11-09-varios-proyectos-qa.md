# Revisión y QA — varios proyectos y Sessions

Fecha: 2026-11-09. Revisión por inspección del cambio contra `main`.
Este informe registra hallazgos; no reemplaza la spec ni acredita tests en verde.
No se modificó código de producción para ocultar los resultados de la revisión.

## Hallazgos que impiden aprobar la integración

> **Estado 2026-11-09: los cinco hallazgos están corregidos** y sus regresiones pasan.
> 1–2: `terminal.lease()` (época de sesión y por proyecto) invalida aperturas y Resume en vuelo;
> el PTY tardío se cierra. 3: el store vigila el exit desde `addTab`/`split`, no desde el montaje
> de la xterm. 4: Resume deduplica la operación en vuelo por agente + id. 5: el parser de Codex
> lee `response_item` solo cuando no hay mensajes `event_msg` (plan actualizado).

1. **P1 — Una apertura pendiente sobrevive al cierre de sesión o de proyecto.**
   `frontend/src/store/terminal.ts:228-239`: `openTab` agrega el resultado después del `await`
   sin comprobar si `closeAll`/`closeProject` invalidaron la apertura. Esas acciones solo
   cierran los ids ya presentes en `tabs`. Secuencia: abrir P1 → cerrar sesión → responder el
   bridge → reaparecen PTY y pestaña de P1. Corregir invalidando aperturas por generación de
   sesión/proyecto y cerrando el PTY recibido tarde. QA: dos casos de lifetime en
   `frontend/src/qa/project-sessions.qa.test.ts`.

2. **P1 — Resume puede reabrir un proyecto después de sign-out.**
   `frontend/src/store/agentSessions.ts:40-46`: después de resolver `forDir` y `resume`, se
   agregan la pestaña y la navegación sin comprobar que la sesión sigue vigente. Corregir con
   la misma invalidación de ciclo de vida, también antes de navegar. QA: pending Resume after
   sign-out en el archivo anterior.

3. **P2 — Exit antes del primer montaje deja una pestaña terminada en el store.**
   `frontend/src/lib/xtermRegistry.ts:53`: la suscripción a exit se crea al montar la xterm.
   Una apertura de P1 que resuelve con P2 visible todavía no tiene suscriptor; el router guarda
   exit y nadie llama a `terminal.exited` hasta visitar P1. Corregir separando el seguimiento
   del ciclo de vida del PTY del montaje visual. QA: background exit before first mount.

4. **P2 — Dos clics rápidos en Resume crean dos PTY.**
   `frontend/src/store/agentSessions.ts:25-45`: la comprobación de pestaña existente sucede
   antes de varios awaits. Dos llamadas simultáneas ven cero pestañas y ambas llaman al
   bridge. Corregir deduplicando la operación en vuelo por agente + id, sin guardar asociaciones
   de sesiones que reemplacen a `matchSessions`. QA: rapid Resume actions.

5. **P2 — Historias importadas de Codex pierden mensajes y títulos.**
   `desktop/internal/agentsessions/codex.go:34-48`: el parser solo reconoce `event_msg` de
   usuario/agente; ignora `response_item` con `payload.type=message` y roles user/assistant.
   Se confirmó la presencia de esas formas leyendo solo tipos/roles de un archivo local,
   sin imprimir ni copiar mensajes reales. Esto explica la observación manual `0 messages`.
   La spec/plan actual solo prescribe event_msg: una corrección debe ampliar esa descripción
   en el mismo cambio y evitar duplicar mensajes cuando ambos formatos coexisten.
   QA: `TestQAReleaseCodexResponseItemsHaveMessages` y control de formatos mixtos sin duplicar
   mensajes, con datos íntegramente sintéticos.

## Brechas de CI atendidas

- El workflow no tenía job de desktop: los cambios de Go, bridge, PTY e índice quedaban fuera.
  Se agregó un runner macOS con embed del frontend, formato, vet y tests con `-race`.
- `npx tsc --noEmit` sobre el tsconfig raíz con `files: []` no recorría sus proyectos
  referenciados. El runner de frontend ahora usa `npm run build` (`tsc -b` + Vite).
- Hay un check agregado `Main QA gate` que falla si frontend, desktop o server fallan,
  se cancelan o se omiten. Se ejecuta en PR, push a main y merge queue.
- Para encontrar fallos antes del push local a main se agregó `.githooks/pre-push`, que
  valida el SHA que realmente se enviará, en un worktree temporal aislado. No usa archivos
  sin commitear ni modifica la rama/working tree del usuario. No ejecuta suites al empujar
  otras ramas. Su prueba de contrato usa un runner sintético, sin npm/Go/red.

## Estado de validación y límites

- Comprobaciones estáticas ejecutadas: `npm run build` (TypeScript + Vite), `npm run lint`,
  `bash -n`/`sh -n`, parseo YAML del workflow y `git diff --check`: correctas. No se ejecutó
  el test de contrato del hook ni se invocó `check-main.sh`.

- Se agregaron siete regresiones frontend y cuatro Go, activas y sin skip/todo/expected-failure.
  Incluyen casos de control que preservan navegación y descartan respuestas de Refresh viejas.
- Los casos que expresan los hallazgos anteriores **no deben darse por verdes**: por
  inspección del código actual exponen fallos pendientes. No se ejecutaron tests ni suites,
  respetando la instrucción vigente del usuario. El CI debe rechazarlos hasta corregirlos.
- La consulta de protección de main devolvió HTTP 403: GitHub exige otro plan de cuenta o
  visibilidad para esa función en este repositorio. No se cambiaron plan, visibilidad ni
  reglas remotas. Configurar `Main QA gate` como check obligatorio requiere habilitar esa
  capacidad; el hook local solo aplica a clones con `core.hooksPath=.githooks`.
- Este trabajo no hace merge, push ni despliegue. Tampoco acredita que los pendientes manuales
  de `docs/PENDIENTES.md` estén resueltos.
