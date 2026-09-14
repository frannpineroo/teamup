# Mejoras de frontend: UX, rendimiento y escalabilidad

Estado: propuesta inicial — 2026-09-14.

Este documento reúne mejoras identificadas en la interfaz actual. No reemplaza las specs
normativas de [`shared/api.md`](../shared/api.md) ni [`shared/entities.md`](../shared/entities.md):
cualquier cambio de API, sync o modelo que haga falta para implementarlas debe actualizar esas
specs en el mismo cambio.

## Objetivo

Mantener la sensación de una aplicación de escritorio rápida y enfocada, sin que el rendimiento
ni la legibilidad se degraden al crecer un workspace en tareas, miembros, actividad, archivos y
mensajes.

## Prioridad propuesta

| Prioridad | Iniciativa | Resultado esperado |
| --- | --- | --- |
| P0 | Estados de carga, error y conexión | El usuario siempre sabe si la app está cargando, sin conexión o falló, y puede recuperarse. |
| P0 | Aislar actualizaciones del store | Escribir un mensaje o recibir presencia no vuelve a renderizar pantallas ajenas. |
| P1 | Layout adaptable y jerarquía visual | La interfaz funciona en ventanas estrechas y hace evidente qué requiere atención. |
| P1 | Selectores e índices memoizados | El coste de render crece cerca de lo visible, no con todo el workspace. |
| P2 | Virtualización de repositorio, código y comandos | Árboles, archivos y paletas grandes siguen respondiendo con fluidez. |
| P2 | Accesibilidad de controles y overlays | Los flujos se pueden operar por teclado y lector de pantalla. |

## 1. Layout adaptable y jerarquía visual

### Problema

La aplicación fija un ancho mínimo de 1080 px. Sidebar, contenido y panel contextual compiten por
el espacio, por lo que una ventana de escritorio angosta no ofrece una alternativa de composición.
Además, el tono visual de las filas, los metadatos y los estados es muy parejo: cuesta detectar
qué tarea, PR o agente requiere atención.

### Propuesta

- A partir de un ancho intermedio, permitir ocultar el panel contextual bajo demanda; en el
  mínimo, convertir el sidebar en una navegación compacta o superpuesta.
- Preservar el contenido principal como región dominante y recordar qué paneles había abierto la
  persona usuaria.
- Diferenciar estados con etiqueta textual e icono, no solo color: por ejemplo, `En revisión`,
  `Bloqueada` o `Requiere respuesta`.
- Aumentar contraste y tamaño efectivo de los metadatos secundarios; los textos pequeños deben
  alcanzar contraste AA.
- Dar un tratamiento visual más claro a la selección, actividad no leída y acciones primarias.

### Criterios de aceptación

- La navegación, tareas y chat se usan a 900 px de ancho sin corte horizontal global.
- La información de estado se entiende sin depender del color.
- Los controles interactivos tienen estados visibles de hover, foco y selección.

## 2. Estados de carga, error y conexión

### Problema

Si el bootstrap del workspace falla, la aplicación puede quedar mostrando `Loading…` sin una
explicación ni una acción de recuperación. Al abrir un archivo remoto, el contenido puede verse
vacío hasta que llega la respuesta; tampoco se comunica la conectividad de sync.

### Propuesta

- Modelar explícitamente `loading`, `ready`, `offline` y `error` para el bootstrap y los datos
  de Git.
- Mostrar skeletons para el árbol, detalle de archivo y panel contextual mientras cargan.
- Ofrecer `Reintentar` para la carga inicial y para el archivo puntual que falló.
- Exponer una señal discreta de conexión/sincronización en la titlebar; conservar la última vista
  disponible cuando se pierde la red.
- Evitar tratar un error de lectura como contenido vacío.

### Criterios de aceptación

- Un fallo de snapshot, Git o WebSocket deja un mensaje accionable y no una pantalla bloqueada.
- El archivo seleccionado muestra carga, contenido o error; nunca una ambigüedad entre los tres.
- La vista mantiene una experiencia comprensible durante una reconexión.

## 3. Aislar actualizaciones del store

### Problema

El `WorkspaceProvider` entrega un único objeto de contexto a todas las vistas. Un cambio de UI
local —por ejemplo, cada pulsación en un draft— cambia ese valor y actualiza todos los
consumidores, incluido sidebar, titlebar, overlays y pantalla activa.

### Propuesta

- Separar el estado de dominio/sync del estado efímero de UI y de los drafts de chat.
- Exponer selectores por segmento de estado mediante contextos divididos o un store externo con
  suscripción selectiva.
- Mantener estables las acciones y memoizar componentes que reciben entidades ya resueltas.
- Medir renders con React Profiler antes y después en: escritura en chat, presencia en vivo y
  cambio de filtro.

### Criterios de aceptación

- Escribir en un chat no renderiza `Sidebar`, `Overview` ni paneles no afectados.
- Una actualización de presencia solo actualiza miembros, tareas y actividad que la consumen.
- No se introducen datos duplicados ni se rompe el modelo normalizado definido en las specs.

## 4. Selectores memoizados e índices de consulta

### Problema

Al derivar el `Workspace`, se reconstruyen listas y view-models completos. En las vistas también
hay búsquedas lineales dentro de iteraciones —miembro por participante, tarea por miembro,
autor por mensaje—. Con muchos eventos de presencia u operaciones, el coste se multiplica.

### Propuesta

- Crear índices de solo lectura como `membersById`, `tasksById`, `prsByTaskId` y relaciones
  invertidas necesarias para la UI.
- Aplicar selectores memoizados por entidad y colección visible, invalidándolos solo cuando
  cambie su dependencia.
- Evitar recrear mensajes, tareas y miembros que no fueron modificados por una operación.
- Mantener los adaptadores de la capa de presentación como frontera explícita mientras las vistas
  migran de arrays planos a selectores.

### Criterios de aceptación

- Una operación sobre una tarea no reconstruye el view-model de todas las tareas.
- Las vistas no hacen búsquedas lineales repetidas por cada fila visible.
- Se añaden pruebas de selector para relaciones tarea–miembro–PR y para visibilidad de chats.

## 5. Virtualización y carga gradual para datos grandes

### Problema

El árbol de archivos y el visor de código renderizan todos los nodos y líneas disponibles. La
paleta recorre todos los archivos y tareas, y vuelve a construir sus comandos en actualizaciones
frecuentes. En repositorios grandes o chats extensos esto degradará scroll, interacción y memoria.

### Propuesta

- Virtualizar árbol de repositorio, líneas de código, feed de actividad y mensajes de chat.
- Cargar el árbol por nivel si el puerto Git puede soportarlo; de no ser posible, aplanarlo y
  virtualizarlo del lado del cliente.
- Mantener un cache de solicitudes de archivo/diff en vuelo, con deduplicación y cancelación al
  cambiar de selección.
- Indexar la paleta al abrirla, aplicar debounce a la consulta y virtualizar sus resultados.
- Considerar resaltar sintaxis bajo demanda para archivos largos, sin bloquear el hilo principal.

### Criterios de aceptación

- Abrir un repositorio con decenas de miles de archivos no bloquea la UI.
- Archivos de miles de líneas tienen scroll fluido y muestran solo las filas visibles.
- Abrir repetidamente un archivo no duplica peticiones de contenido o diff.

## 6. Accesibilidad de controles y overlays

### Problema

Algunos controles compactos se expresan solo con símbolos (por ejemplo `+` y `×`). Los overlays
no definen todavía la semántica de diálogo ni un ciclo de foco explícito.

### Propuesta

- Agregar nombres accesibles a todos los botones iconográficos y asociar etiqueta a los
  textareas de composición.
- Implementar `role="dialog"`, `aria-modal`, título accesible, cierre con `Escape`, trampa de
  foco y restauración de foco al cerrar overlays.
- Usar atributos ARIA de tabs, menú y selección donde corresponda; no reemplazar la navegación
  por teclado nativa.
- Añadir pruebas con Testing Library para foco, `Escape`, nombres accesibles y paleta.

### Criterios de aceptación

- Todos los flujos principales se completan solo con teclado.
- Un lector de pantalla identifica el propósito de cada botón y diálogo.
- Abrir/cerrar un overlay no pierde la posición de foco de la persona usuaria.

## Orden sugerido de ejecución

1. Definir y construir estados de carga/error/conexión.
2. Medir y separar suscripciones del store; completar la optimización con perfiles de render.
3. Incorporar selectores/indexación junto con pruebas de regresión.
4. Ajustar el layout adaptable y la jerarquía visual sobre la base estable.
5. Virtualizar las colecciones cuyo perfil demuestre mayor coste.
6. Cerrar accesibilidad de controles y overlays como puerta de calidad transversal.

## Fuera de alcance

- Cambiar el protocolo de sincronización o el modelo de entidades sin una actualización previa de
  las specs compartidas.
- Convertir la interfaz en un editor de código completo.
- Diseñar nuevas integraciones o ampliar el catálogo de proveedores de agentes.

## Referencias actuales

- Composición principal y paneles: `frontend/src/App.tsx`, `frontend/src/index.css`.
- Store, bootstrap y proyecciones: `frontend/src/store/workspace.tsx`,
  `frontend/src/store/selectors.ts`.
- Vistas de alta densidad: `frontend/src/views/Project.tsx`, `frontend/src/views/Chat.tsx`,
  `frontend/src/components/Overlays.tsx`.
