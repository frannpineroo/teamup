// Package dbschema builds a database schema from SQL migrations and Prisma schema files,
// statement by statement, for the Database view's entity-relationship diagram. It reads
// no files: callers apply file contents in order.
package dbschema

import (
	"slices"
	"sort"
	"strings"
)

type Column struct {
	Name       string `json:"name"`
	Type       string `json:"type"`
	Nullable   bool   `json:"nullable"`
	PrimaryKey bool   `json:"primaryKey"`
}

type ForeignKey struct {
	// Name is the constraint name, when the SQL gave one; DROP CONSTRAINT matches it.
	Name       string   `json:"-"`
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
	Tables   []Table   `json:"tables"`   // by name, case-insensitive
	Warnings []Warning `json:"warnings"` // in reading order
}

func New() *Schema { return &Schema{Tables: []Table{}, Warnings: []Warning{}} }

func (s *Schema) table(name string) *Table {
	for i := range s.Tables {
		if strings.EqualFold(s.Tables[i].Name, name) {
			return &s.Tables[i]
		}
	}
	return nil
}

func (s *Schema) warn(path string, line int, msg string) {
	s.Warnings = append(s.Warnings, Warning{Path: path, Line: line, Message: msg})
}

// put adds t, or replaces the table with its name, and keeps Tables sorted.
func (s *Schema) put(t Table) {
	if old := s.table(t.Name); old != nil {
		*old = t
	} else {
		s.Tables = append(s.Tables, t)
	}
	s.sort()
}

func (s *Schema) sort() {
	sort.SliceStable(s.Tables, func(i, j int) bool {
		return strings.ToLower(s.Tables[i].Name) < strings.ToLower(s.Tables[j].Name)
	})
}

// drop removes a table and every foreign key that pointed at it.
func (s *Schema) drop(name string) {
	s.Tables = slices.DeleteFunc(s.Tables, func(t Table) bool { return strings.EqualFold(t.Name, name) })
	for i := range s.Tables {
		s.Tables[i].ForeignKeys = slices.DeleteFunc(s.Tables[i].ForeignKeys, func(fk ForeignKey) bool {
			return strings.EqualFold(fk.RefTable, name)
		})
	}
}

func (s *Schema) renameTable(from, to string) {
	if t := s.table(from); t != nil {
		t.Name = to
	}
	for i := range s.Tables {
		for j := range s.Tables[i].ForeignKeys {
			if strings.EqualFold(s.Tables[i].ForeignKeys[j].RefTable, from) {
				s.Tables[i].ForeignKeys[j].RefTable = to
			}
		}
	}
	s.sort()
}

func (s *Schema) pkOf(name string) []string {
	t := s.table(name)
	if t == nil {
		return nil
	}
	var out []string
	for _, c := range t.Columns {
		if c.PrimaryKey {
			out = append(out, c.Name)
		}
	}
	return out
}

func (t *Table) column(name string) *Column {
	for i := range t.Columns {
		if strings.EqualFold(t.Columns[i].Name, name) {
			return &t.Columns[i]
		}
	}
	return nil
}

func markPK(t *Table, cols []string) {
	for _, n := range cols {
		if c := t.column(n); c != nil {
			c.PrimaryKey, c.Nullable = true, false
		}
	}
}
