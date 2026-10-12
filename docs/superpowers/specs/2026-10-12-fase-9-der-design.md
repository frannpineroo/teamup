# Fase 9 · DER en vivo de la base de datos del proyecto

Spec de la fase 9 de `docs/ROADMAP.md` ("Vista en vivo del modelo de datos"). La decisión
abierta del roadmap queda cerrada así: la vista muestra el esquema de la base de datos **del
proyecto clonado** (no el modelo de teamup), leído de los archivos del repo (migraciones SQL y
`schema.prisma`), como un diagrama entidad-relación que se actualiza a medida que el esquema
cambia en disco. Toca el desktop (parser nuevo, lectura en `gitsvc`, método del bridge) y el
frontend (vista nueva). El server, [`shared/api.md`](../../../shared/api.md) y
[`shared/entities.md`](../../../shared/entities.md) no cambian: el bridge es una API local
del dispositivo y las posiciones del diagrama son preferencia del dispositivo.

## Contexto

- **Lectura de git en el desktop.** `gitsvc.Service` ya sabe recorrer el árbol del disco
  respetando `.gitignore` o el de un commit (`Tree(ctx, ref)`, con `WorktreeRef` o `"HEAD"`)
  y leer un archivo de cualquiera de los dos (`FileContent(ctx, path, ref)`, tope
  `MaxFileBytes` = 1 MiB). El bridge expone esos servicios sobre la carpeta vinculada del
  proyecto (`read(b, fn)`); sin carpeta vinculada responde `not_linked`.
- **Bridge.** Cada método nuevo va en `Bridge`, en `shell.Methods` (`bridgeshim.go`) y en
  `TestMethodSetMatchesBridgeApi`; el frontend lo declara en `client/bridgeClient.ts` y en
  `GitPort` (`client/types.ts`), y `test/fakeClient.ts` lo simula.
- **Vistas.** `View` = `terminal | overview | tasks | team | settings`; el riel (`Rail.tsx`)
  lista las vistas; el sidebar (`Sidebar.tsx`) muestra lo que lista la vista actual; las
  vistas solo componen (`views/views.test.ts`) y los componentes viven en
  `shared/components`.
- **Git en la UI.** `gitFolder` dice si la carpeta está vinculada; `gitChanges` cambia al
  ganar el foco y después de cada acción de git. Sin carpeta vinculada, el panel Files muestra
  `LinkRepo`. `openFile(path)` abre un archivo en el visor. El explorer marca `A`/`M`/`D` con
  colores propios.
- **Dependencias.** El frontend solo depende de React y xterm; el desktop no tiene watcher de
  archivos.

## Objetivo

- Dentro de un proyecto, una vista "Database" con el DER del esquema que definen los archivos
  del repo: tablas, columnas, claves primarias y relaciones.
- Se ve lo que hay en disco ahora, incluidos cambios sin commitear (la migración que un agente
  está escribiendo), con lo nuevo o cambiado respecto de `HEAD` resaltado.
- Se actualiza sola mientras la vista está abierta.
- Sin dependencias nuevas, sin credenciales y sin base de datos corriendo.

## Diseño

### Parser: `desktop/internal/dbschema`

Paquete nuevo, puro (sin IO). Acumula un esquema aplicando archivos en orden.

```go
type Column struct {
	Name       string `json:"name"`
	Type       string `json:"type"`
	Nullable   bool   `json:"nullable"`
	PrimaryKey bool   `json:"primaryKey"`
}

type ForeignKey struct {
	Columns    []string `json:"columns"`
	RefTable   string   `json:"refTable"`
	RefColumns []string `json:"refColumns"`
}

type Table struct {
	Name        string       `json:"name"`
	Source      string       `json:"source"` // file that created it
	Columns     []Column     `json:"columns"`
	ForeignKeys []ForeignKey `json:"foreignKeys"`
}

type Warning struct {
	Path    string `json:"path"`
	Line    int    `json:"line"`
	Message string `json:"message"`
}

type Schema struct {
	Tables   []Table   `json:"tables"`   // by name
	Warnings []Warning `json:"warnings"` // in reading order
}

func New() *Schema
func (s *Schema) ApplySQL(path, text string)
func (s *Schema) ApplyPrisma(path, text string)
```

**SQL.**

- Comentarios `--` y `/* */` se descartan; los bloques `$tag$ … $tag$` se saltean enteros; las
  sentencias se separan por `;` fuera de comillas.
- Identificadores entre `"x"`, `` `x` `` o `[x]` pierden las comillas. Un nombre con esquema
  `public.x` queda `x`; otros esquemas quedan `esquema.x`. Los nombres se comparan sin
  distinguir mayúsculas y se muestran como se escribieron al crear la tabla.
- `CREATE TABLE [IF NOT EXISTS] t (…)`: cada definición de columna da nombre y tipo (el
  texto del tipo hasta la primera palabra clave de restricción, normalizado a minúsculas y
  espacios simples); `NOT NULL` o `PRIMARY KEY` la hacen no nullable; `PRIMARY KEY` en línea
  la marca; `REFERENCES r [(c)]` en línea agrega una FK (sin columna referenciada, la PK de
  `r` si ya se conoce, si no `id`). Restricciones de tabla: `[CONSTRAINT x] PRIMARY KEY (…)`,
  `[CONSTRAINT x] FOREIGN KEY (…) REFERENCES r (…)`; `UNIQUE`, `CHECK` y `EXCLUDE` se
  ignoran. Si la tabla ya existe: con `IF NOT EXISTS` no pasa nada; sin él, se reemplaza y
  queda una advertencia.
- `ALTER TABLE [IF EXISTS] [ONLY] t` con una o más acciones separadas por coma: `ADD [COLUMN]
  [IF NOT EXISTS] def`, `DROP [COLUMN] [IF EXISTS] c`, `RENAME [COLUMN] a TO b`, `RENAME TO
  n`, `ALTER [COLUMN] c [SET DATA] TYPE t`, `ALTER [COLUMN] c SET NOT NULL` / `DROP NOT NULL`,
  `ADD [CONSTRAINT x] PRIMARY KEY (…)`, `ADD [CONSTRAINT x] FOREIGN KEY (…) REFERENCES r
  (…)`, `DROP CONSTRAINT [IF EXISTS] x` (borra la FK con ese nombre; el nombre de la FK se
  guarda al crearla pero no se envía al frontend). `DROP COLUMN` también borra las FKs que
  usan esa columna, y `RENAME TO` actualiza las FKs de otras tablas que apuntaban a la tabla.
  Otras acciones se ignoran sin advertencia.
- `DROP TABLE [IF EXISTS] a, b [CASCADE]` borra las tablas y las FKs que apuntaban a ellas.
- Cualquier otra sentencia se ignora sin advertencia.
- Advertencia (archivo y línea de inicio de la sentencia): un `CREATE TABLE` o `ALTER TABLE`
  que no se pudo parsear, un `ALTER` o `DROP` sin `IF EXISTS` sobre una tabla que no existe,
  una columna que no existe en `DROP`/`RENAME`/`ALTER COLUMN`.
- **Bajadas.** El llamador no aplica archivos `*.down.sql`. Dentro de un archivo, la lectura
  se corta en una línea `-- +goose Down` o `-- migrate:down`; `-- +goose Up` y
  `-- migrate:up` no tienen efecto.

**Prisma.**

- Cada `model X { … }` es una tabla `X` (si ya existe, se reemplaza). `enum`, `datasource`,
  `generator`, `type` y `view` se ignoran; `@map`/`@@map` también (se muestran los nombres
  del modelo).
- Un campo `nombre Tipo[?|[]] atributos…` con tipo escalar (`String`, `Int`, `BigInt`,
  `Float`, `Decimal`, `Boolean`, `DateTime`, `Json`, `Bytes`) o un `enum` del mismo archivo es
  columna; `?` la hace nullable; `@id` la marca PK. Un campo cuyo tipo es otro modelo no es
  columna; si lleva `@relation(fields: [a, …], references: [b, …])`, agrega la FK
  `a… → Modelo(b…)`.
- `@@id([a, b])` marca esas columnas como PK.
- Un bloque `model` sin cerrar deja una advertencia.

### Lectura: `gitsvc.(*Service).Schema`

```go
type SchemaRead struct {
	Stamp     string          `json:"stamp"`
	Unchanged bool            `json:"unchanged"`
	Current   *dbschema.Schema `json:"current,omitempty"`
	Head      *dbschema.Schema `json:"head,omitempty"`
	Files     []string        `json:"files,omitempty"`
}

func (s *Service) Schema(ctx context.Context, stamp string) (*SchemaRead, error)
```

- Archivos de esquema: en el árbol del disco (`Tree` con `WorktreeRef`, que respeta
  `.gitignore`), los que terminan en `.sql` y no en `.down.sql`, y los que se llaman
  `schema.prisma`; orden por ruta (comparación de strings), que es el orden de las
  migraciones numeradas o fechadas.
- `Stamp`: hash (SHA-256 en hex) del hash de `HEAD` (vacío sin commits) y, por archivo, ruta,
  tamaño y fecha de modificación en disco. Si `stamp` es igual, devuelve solo
  `{ stamp, unchanged: true }` sin leer contenidos.
- `Current`: aplica cada archivo leído del disco (`FileContent` con `WorktreeRef`). `Head`:
  igual con los archivos de esquema del árbol de `HEAD`; `nil` si el repo no tiene commits.
- Topes: como mucho 2000 archivos (los primeros por ruta) y lo que `FileContent` lea (1 MiB);
  un archivo truncado o binario no se aplica y deja una advertencia; pasar los 2000 deja una
  advertencia.
- `Files`: las rutas aplicadas en `Current`.

### Bridge

`Bridge.GitSchema(stamp string) (*gitsvc.SchemaRead, error)`, con `read(b, …)`: sin carpeta
vinculada responde `not_linked` como los demás. En el frontend:
`client.git.schema(stamp: string): Promise<DbSchemaRead>` con los tipos espejo
(`DbSchema`, `DbTable`, `DbColumn`, `DbForeignKey`, `DbWarning`, `DbSchemaRead`) en
`client/types.ts`.

### Frontend

**Vista y riel.** `View` suma `'database'`. El riel agrega "Database" después de Team, con un
ícono nuevo en `icons`. La vista `views/Database.tsx` compone; los componentes van en
`shared/components/` (`SchemaDiagram`, `SchemaTableList`, `SchemaBar`), la lógica pura en
`lib/` (`schemaDiff.ts`, `schemaLayout.ts`) y el estado de lectura en un hook
`store/schema.ts` (`useSchema()`), fuera de `WorkspaceProvider` para que el sondeo no
re-renderice el workspace.

**Diff (`lib/schemaDiff.ts`).** `diffSchema(current, head | null)` devuelve, por tabla de
`current`, `'added' | 'changed' | 'same'`, y por columna `'added' | 'changed' | 'same'`
(cambiada = tipo, nullable o PK distintos; una tabla es `changed` si alguna columna es
`added`/`changed`, si le falta una columna de `head` o si sus FKs cambiaron), más la lista de
tablas de `head` que no están en `current`. Sin `head`, todo es `added`. Tablas y columnas se
emparejan por nombre sin distinguir mayúsculas.

**Acomodo (`lib/schemaLayout.ts`).** `layoutSchema(tables, saved)`:

- Capa de cada tabla = largo del camino de FKs más largo que sale de ella (una tabla sin FKs,
  o que solo apunta a sí misma, es capa 0); los ciclos se cortan ignorando la arista que
  cierra el ciclo en un recorrido por nombre. Capas de izquierda a derecha.
- Dentro de una capa, orden por nombre; cajas apiladas con separación fija; alto de cada caja
  según su cantidad de columnas.
- Una tabla con posición guardada la conserva; una sin posición va a su capa, debajo de la
  última caja de esa capa.
- Posiciones guardadas en `localStorage` por proyecto (`teamup.schemaLayout.<workspaceId>`),
  con try/catch y valor por defecto como las demás preferencias; las de tablas que ya no
  existen se descartan al guardar.

**Sidebar (vista `database`).** Una `SideSection` "Tables · N" con un campo "Filter tables"
(filtra por nombre, sin distinguir mayúsculas) y una fila por tabla: nombre, cantidad de
columnas y la marca `A` (nueva) o `M` (cambiada) con los colores del explorer. Click la
selecciona y centra el diagrama en ella; la seleccionada queda marcada.

**Centro.**

- Barra (`SchemaBar`): resumen "N tables · X new · Y changed · Z removed" (las partes en 0
  se omiten), botones "Fit", "−" y "+", y "N not understood" si hay advertencias, que abre una
  lista `archivo:línea — mensaje`; click en una abre el archivo con `openFile`.
- Diagrama (`SchemaDiagram`), un `<svg>` a todo el espacio:
  - Cada tabla: caja con el nombre como encabezado y una fila por columna: nombre, tipo, y
    `PK`/`FK` a la derecha; nullable con `?` después del tipo.
  - Cada FK: curva desde el borde de la fila de su (primera) columna hasta el encabezado de
    la tabla referenciada; una FK a sí misma, un lazo al costado.
  - Tabla nueva con borde verde, cambiada con borde amarillo; columna nueva en verde y
    cambiada en amarillo (los tokens de color del explorer). Lo borrado no se dibuja.
  - Tabla seleccionada y sus FKs (entrantes y salientes) resaltadas; el resto atenuado.
  - Arrastrar el fondo mueve la vista; rueda con ⌘/Ctrl o pellizco hace zoom (entre 0.25 y
    2) hacia el puntero; "Fit" encuadra todo; "−"/"+" cambian el zoom en pasos de 1.25.
    Arrastrar el encabezado de una tabla la mueve y al soltar guarda la posición. Click en
    una tabla la selecciona; click en el fondo quita la selección.
  - Al abrir la vista por primera vez en el proyecto (sin posiciones guardadas), "Fit".

**Recarga (`store/schema.ts`).**

- Lee al montar la vista y cada vez que cambian `gitChanges` o la rama de `gitFolder`.
- Con la vista visible, sondea cada 3 segundos con el último `stamp`; `unchanged` no cambia
  el estado (no hay re-render). Al salir de la vista, el sondeo se detiene.
- Una lectura en curso no se superpone con otra.

**Vacíos y errores.**

- Carpeta no vinculada (o `missing`): el centro muestra `LinkRepo`, como el panel Files.
- Sin archivos de esquema: "No SQL migrations or schema.prisma found."
- Archivos pero ninguna tabla: "No tables yet." (más la barra con advertencias si las hay).
- Otra falla de `schema`: "Could not read the schema." con "Retry"; si ya había un diagrama,
  sigue visible y el aviso va en la barra.

## Errores y bordes

- Un archivo `.sql` que no es una migración (seeds, consultas sueltas): sus `INSERT`/`SELECT`
  se ignoran; solo cuentan las sentencias de esquema.
- Dos `schema.prisma` en el repo: se aplican los dos en orden de ruta; el segundo reemplaza
  los modelos repetidos.
- SQL y Prisma juntos: se aplican en orden de ruta sobre el mismo esquema.
- Una FK a una tabla que no existe: la FK se guarda; el diagrama no dibuja la línea y la
  columna igual lleva `FK`.
- Un repo sin commits: `head` es `null`; todo se marca nuevo.
- Un archivo de esquema que se borra del disco: el `stamp` cambia y el diagrama lo refleja en
  el próximo sondeo.

## Tests

**Desktop (Go)**

- `dbschema`, tabla de casos: CREATE con PK y FK en línea y de tabla, `IF NOT EXISTS` sobre
  una existente, re-CREATE con advertencia, cada acción de `ALTER` (incluidas varias en una
  sentencia), `DROP TABLE` que limpia FKs entrantes, comillas de los tres tipos, `public.` y
  otro esquema, comentarios, `$$`, `;` dentro de un string, corte en `-- +goose Down` y
  `-- migrate:down`, advertencias con línea correcta. Prisma: modelos, `?`, `@id`, `@@id`,
  `@relation` con `fields`/`references`, campo lista ignorado, enum como columna, modelo sin
  cerrar.
- `gitsvc.Schema` con repos reales temporales: disco contra `HEAD` (una migración sin
  commitear aparece solo en `Current`), `*.down.sql` ignorado, archivo en `.gitignore`
  ignorado, orden por ruta, `stamp` igual → `unchanged`, `stamp` distinto tras editar un
  archivo, repo sin commits → `Head` nil.
- `bridge`: `GitSchema` en la lista de métodos y en `shell.Methods`; devuelve el esquema con
  la carpeta vinculada.

**Frontend (vitest)**

- `schemaDiff`: tabla nueva, cambiada por columna nueva, por tipo, por columna borrada, por FK;
  tabla borrada; sin `head`.
- `schemaLayout`: capas por FKs, ciclo, auto-referencia, orden por nombre, posiciones
  guardadas respetadas, tabla nueva ubicada debajo de su capa, storage bloqueado.
- Vista: vacíos (sin vincular, sin archivos, sin tablas, error con Retry), lista y filtro del
  sidebar, click selecciona, marcas `A`/`M`, resumen de la barra, advertencias que abren el
  archivo, el riel muestra Database, sondeo con timers falsos solo con la vista visible y
  `unchanged` sin re-render.

## Fuera de alcance

- Conectarse a una base de datos real.
- ORMs de código (Django, Rails `schema.rb`, Drizzle, TypeORM, SQLAlchemy).
- Línea de tiempo del esquema por commits.
- Posiciones compartidas con el equipo.
- Editar el esquema desde teamup.
- Exportar el diagrama a imagen; minimapa.
- Mostrar índices, vistas, enums y restricciones `UNIQUE`/`CHECK`.
- Cambios de server o de `shared/`.
