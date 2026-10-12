package dbschema

import (
	"strings"
	"testing"
)

// describe renders a schema compactly: "t(a int pk, b text?) a>r(id); …".
func describe(s *Schema) string {
	var out []string
	for _, t := range s.Tables {
		var cols []string
		for _, c := range t.Columns {
			d := c.Name + " " + c.Type
			if c.PrimaryKey {
				d += " pk"
			}
			if c.Nullable {
				d += "?"
			}
			cols = append(cols, d)
		}
		line := t.Name + "(" + strings.Join(cols, ", ") + ")"
		for _, fk := range t.ForeignKeys {
			line += " " + strings.Join(fk.Columns, ",") + ">" + fk.RefTable + "(" + strings.Join(fk.RefColumns, ",") + ")"
		}
		out = append(out, line)
	}
	return strings.Join(out, "; ")
}

func sqlSchema(files ...string) *Schema {
	s := New()
	for i, f := range files {
		s.ApplySQL("m"+string(rune('0'+i))+".sql", f)
	}
	return s
}

func TestApplySQL(t *testing.T) {
	cases := []struct {
		name  string
		files []string
		want  string
	}{
		{"create with inline pk, not null, references", []string{`
			CREATE TABLE users (id serial PRIMARY KEY, email varchar(255) NOT NULL, name text);
			CREATE TABLE posts (id bigint primary key, user_id int REFERENCES users(id) ON DELETE CASCADE, body text);`},
			"posts(id bigint pk, user_id int?, body text?) user_id>users(id); users(id serial pk, email varchar(255), name text?)"},
		{"table constraints and composite pk", []string{`
			CREATE TABLE a (id int, x int);
			CREATE TABLE ab (a_id int NOT NULL, b_id int NOT NULL,
			  CONSTRAINT ab_pk PRIMARY KEY (a_id, b_id),
			  CONSTRAINT ab_a FOREIGN KEY (a_id) REFERENCES a (id),
			  UNIQUE (b_id), CHECK (a_id > 0));`},
			"a(id int?, x int?); ab(a_id int pk, b_id int pk) a_id>a(id)"},
		{"references without column uses the pk, else id", []string{`
			CREATE TABLE orgs (code text PRIMARY KEY);
			CREATE TABLE teams (org text REFERENCES orgs, boss int REFERENCES people);`},
			"orgs(code text pk); teams(org text?, boss int?) org>orgs(code) boss>people(id)"},
		{"quotes, schemas, if not exists", []string{`
			CREATE TABLE IF NOT EXISTS "public"."Order Items" ("ID" int PRIMARY KEY, [qty] int, ` + "`note`" + ` text);
			CREATE TABLE IF NOT EXISTS "Order Items" (other int);
			CREATE TABLE audit.log (at timestamp with time zone NOT NULL, amount numeric(10, 2), tags text[]);`},
			"audit.log(at timestamp with time zone, amount numeric(10,2)?, tags text[]?); Order Items(ID int pk, qty int?, note text?)"},
		{"comments, strings with ; and dollar quotes", []string{`
			-- a comment; with semicolon
			/* block; comment */
			CREATE TABLE t (id int PRIMARY KEY, label text DEFAULT 'a;b', f text DEFAULT 'it''s');
			CREATE FUNCTION f() RETURNS trigger AS $body$ BEGIN DROP TABLE t; END; $body$ LANGUAGE plpgsql;
			INSERT INTO t VALUES (1, 'x;y');`},
			"t(id int pk, label text?, f text?)"},
		{"alter: add, drop, rename, type, nullability, several actions", []string{`
			CREATE TABLE t (id int PRIMARY KEY, a text, b text, c int);
			ALTER TABLE t ADD COLUMN d int NOT NULL, DROP COLUMN b;
			ALTER TABLE ONLY t RENAME COLUMN a TO title;
			ALTER TABLE t ALTER COLUMN c TYPE bigint USING c::bigint;
			ALTER TABLE t ALTER c SET NOT NULL;
			ALTER TABLE t ALTER COLUMN d DROP NOT NULL;
			ALTER TABLE t ADD e int, ADD COLUMN IF NOT EXISTS d text;`},
			"t(id int pk, title text?, c bigint, d int?, e int?)"},
		{"alter: constraints added and dropped", []string{`
			CREATE TABLE u (id int);
			CREATE TABLE p (id int, u_id int);
			ALTER TABLE u ADD PRIMARY KEY (id);
			ALTER TABLE p ADD CONSTRAINT p_u FOREIGN KEY (u_id) REFERENCES u (id);
			ALTER TABLE p ADD CONSTRAINT p_u2 FOREIGN KEY (id) REFERENCES u (id);
			ALTER TABLE p DROP CONSTRAINT p_u2;
			ALTER TABLE p ADD CONSTRAINT p_unique UNIQUE (id);`},
			"p(id int?, u_id int?) u_id>u(id); u(id int pk)"},
		{"drop column removes its foreign keys", []string{`
			CREATE TABLE u (id int PRIMARY KEY);
			CREATE TABLE p (id int, u_id int REFERENCES u(id));
			ALTER TABLE p DROP COLUMN u_id;`},
			"p(id int?); u(id int pk)"},
		{"rename table follows foreign keys", []string{`
			CREATE TABLE a (id int PRIMARY KEY);
			CREATE TABLE b (a_id int REFERENCES a(id));
			ALTER TABLE a RENAME TO accounts;`},
			"accounts(id int pk); b(a_id int?) a_id>accounts(id)"},
		{"drop table removes incoming foreign keys", []string{`
			CREATE TABLE a (id int PRIMARY KEY);
			CREATE TABLE b (a_id int REFERENCES a(id));
			DROP TABLE IF EXISTS a, ghost CASCADE;`},
			"b(a_id int?)"},
		{"across files in order", []string{
			`CREATE TABLE a (id int PRIMARY KEY);`,
			`ALTER TABLE a ADD COLUMN name text;`},
			"a(id int pk, name text?)"},
		{"goose down is not applied", []string{`
			-- +goose Up
			CREATE TABLE a (id int PRIMARY KEY);
			-- +goose Down
			DROP TABLE a;`},
			"a(id int pk)"},
		{"dbmate down is not applied", []string{`
			-- migrate:up
			CREATE TABLE a (id int);
			-- migrate:down
			DROP TABLE a;`},
			"a(id int?)"},
		{"case-insensitive names keep the created spelling", []string{`
			CREATE TABLE Users (Id int PRIMARY KEY);
			ALTER TABLE users ADD COLUMN email text;`},
			"Users(Id int pk, email text?)"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := describe(sqlSchema(tc.files...)); got != tc.want {
				t.Fatalf("got  %s\nwant %s", got, tc.want)
			}
		})
	}
}

func TestApplySQLWarnings(t *testing.T) {
	s := New()
	s.ApplySQL("db/001.sql", "CREATE TABLE a (id int);\n\nALTER TABLE ghost ADD COLUMN x int;\nALTER TABLE IF EXISTS ghost ADD COLUMN x int;\nDROP TABLE nope;\nALTER TABLE a DROP COLUMN zzz;\nCREATE TABLE a (id int);\nCREATE TABLE broken;\n")
	var got []string
	for _, w := range s.Warnings {
		got = append(got, w.Path+":"+string(rune('0'+w.Line))+" "+w.Message)
	}
	want := []string{
		"db/001.sql:3 ALTER TABLE on unknown table ghost",
		"db/001.sql:5 DROP TABLE of unknown table nope",
		"db/001.sql:6 unknown column zzz in a",
		"db/001.sql:7 table a created again; replaced",
		"db/001.sql:8 could not read CREATE TABLE",
	}
	if strings.Join(got, "\n") != strings.Join(want, "\n") {
		t.Fatalf("warnings:\n%s\nwant:\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

func TestNewSchemaIsEmptyNotNil(t *testing.T) {
	s := New()
	if s.Tables == nil || s.Warnings == nil {
		t.Fatal("New must return empty slices so JSON has [] not null")
	}
}
