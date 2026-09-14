# Fase N — <nombre corto>

> Copiar este archivo a `docs/phases/fase-N-slug.md` al arrancar la fase, en una rama nueva
> `fase-N-slug` creada desde `main`. Ver `docs/ROADMAP.md` para el orden y las dependencias
> entre fases.

## Objetivo

Una o dos frases: qué problema resuelve esta fase y qué se puede hacer al terminarla que no
se podía hacer antes.

## Depende de

- Fase X: <qué necesita concretamente de esa fase (un endpoint, un contrato, una tabla)>.

## Bloquea a

- Fase Y: <qué de la fase Y no se puede hacer sin esto>.

## Alcance

**Adentro:**
- ...

**Afuera (explícitamente, para no scope-creep):**
- ...

## Specs relevantes

Enlazar las secciones puntuales de `shared/api.md` / `shared/entities.md` que esta fase
implementa. No copiar el contenido de la spec acá; si la spec está mal o incompleta, se
corrige la spec en el mismo PR y se lo menciona en "Decisiones".

## Tareas

- [ ] ...
- [ ] ...

## Criterios de aceptación

- [ ] Compila / pasa `go test ./...` o el equivalente de frontend.
- [ ] ...

## Decisiones tomadas / a revisar

- ...

## Notas de implementación

Cosas que un agente o dev retomando esto a mitad de camino necesita saber que no están en la
spec ni en las tareas de arriba.
