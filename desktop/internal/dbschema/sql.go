package dbschema

import (
	"slices"
	"strings"
)

type statement struct {
	text string
	line int // line of its first character
}

func isSpace(c byte) bool { return c == ' ' || c == '\t' || c == '\n' || c == '\r' }

func isWord(c byte) bool {
	return c == '_' || c == '$' || c >= 0x80 || (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')
}

func isDownMarker(comment string) bool {
	t := strings.ToLower(strings.TrimSpace(comment))
	return strings.HasPrefix(t, "-- +goose down") || strings.HasPrefix(t, "-- migrate:down")
}

// dollarTag returns "$tag$" when s starts a dollar-quoted string.
func dollarTag(s string) (string, bool) {
	j := 1
	for j < len(s) && (s[j] == '_' || (s[j] >= 'a' && s[j] <= 'z') || (s[j] >= 'A' && s[j] <= 'Z') || (j > 1 && s[j] >= '0' && s[j] <= '9')) {
		j++
	}
	if j < len(s) && s[j] == '$' {
		return s[:j+1], true
	}
	return "", false
}

// splitSQL cuts text into statements at ';' outside comments, strings and dollar quotes,
// and stops at a down-migration marker.
func splitSQL(text string) []statement {
	var out []statement
	var b strings.Builder
	line, start := 1, 0
	write := func(s string) {
		if start == 0 && strings.TrimSpace(s) != "" {
			start = line
		}
		b.WriteString(s)
	}
	flush := func() {
		if strings.TrimSpace(b.String()) != "" {
			out = append(out, statement{text: b.String(), line: start})
		}
		b.Reset()
		start = 0
	}
	n := len(text)
	for i := 0; i < n; {
		c := text[i]
		switch {
		case c == '-' && i+1 < n && text[i+1] == '-':
			end := strings.IndexByte(text[i:], '\n')
			if end < 0 {
				end = n - i
			}
			if isDownMarker(text[i : i+end]) {
				flush()
				return out
			}
			i += end
		case c == '/' && i+1 < n && text[i+1] == '*':
			stop := n
			if end := strings.Index(text[i+2:], "*/"); end >= 0 {
				stop = i + 2 + end + 2
			}
			line += strings.Count(text[i:stop], "\n")
			b.WriteByte(' ')
			i = stop
		case c == '\'' || c == '"' || c == '`':
			j := i + 1
			for j < n {
				if text[j] == c {
					if j+1 < n && text[j+1] == c {
						j += 2
						continue
					}
					break
				}
				j++
			}
			stop := min(j+1, n)
			write(text[i:stop])
			line += strings.Count(text[i:stop], "\n")
			i = stop
		case c == '$':
			if tag, ok := dollarTag(text[i:]); ok {
				stop := n
				if end := strings.Index(text[i+len(tag):], tag); end >= 0 {
					stop = i + len(tag) + end + len(tag)
				}
				write(" $$ ")
				line += strings.Count(text[i:stop], "\n")
				i = stop
				continue
			}
			write("$")
			i++
		case c == ';':
			flush()
			i++
		default:
			if c == '\n' {
				b.WriteByte(c)
				line++
			} else {
				write(string(c))
			}
			i++
		}
	}
	flush()
	return out
}

type token struct {
	text   string
	up     string // upper-cased text; empty for quoted identifiers, so they never match a keyword
	quoted bool
}

func tokenize(s string) []token {
	var out []token
	for i := 0; i < len(s); {
		c := s[i]
		switch {
		case isSpace(c):
			i++
		case c == '"' || c == '`':
			j := i + 1
			for j < len(s) && s[j] != c {
				j++
			}
			out = append(out, token{text: s[i+1 : min(j, len(s))], quoted: true})
			i = j + 1
		case c == '[':
			if i+1 < len(s) && s[i+1] == ']' {
				out = append(out, token{text: "[]"})
				i += 2
				continue
			}
			j := strings.IndexByte(s[i:], ']')
			if j < 0 {
				j = len(s) - i
			}
			out = append(out, token{text: s[i+1 : i+j], quoted: true})
			i += j + 1
		case c == '\'':
			j := i + 1
			for j < len(s) {
				if s[j] == '\'' {
					if j+1 < len(s) && s[j+1] == '\'' {
						j += 2
						continue
					}
					break
				}
				j++
			}
			out = append(out, token{text: s[i:min(j+1, len(s))]})
			i = j + 1
		case isWord(c):
			j := i
			for j < len(s) && isWord(s[j]) {
				j++
			}
			out = append(out, token{text: s[i:j]})
			i = j
		default:
			out = append(out, token{text: string(c)})
			i++
		}
	}
	for k := range out {
		if !out[k].quoted {
			out[k].up = strings.ToUpper(out[k].text)
		}
	}
	return out
}

type cursor struct {
	toks []token
	i    int
}

func (c *cursor) done() bool { return c.i >= len(c.toks) }

func (c *cursor) peek() token {
	if c.done() {
		return token{}
	}
	return c.toks[c.i]
}

func (c *cursor) next() token {
	t := c.peek()
	if !c.done() {
		c.i++
	}
	return t
}

// is reports whether the next tokens are exactly these keywords or symbols.
func (c *cursor) is(words ...string) bool {
	if c.i+len(words) > len(c.toks) {
		return false
	}
	for k, w := range words {
		if c.toks[c.i+k].up != w {
			return false
		}
	}
	return true
}

func (c *cursor) eat(words ...string) bool {
	if !c.is(words...) {
		return false
	}
	c.i += len(words)
	return true
}

func (c *cursor) isAny(words ...string) bool { return slices.Contains(words, c.peek().up) }

func (c *cursor) rest() []token { return c.toks[min(c.i, len(c.toks)):] }

func isIdent(t token) bool {
	return t.quoted || (t.text != "" && isWord(t.text[0]) && (t.text[0] < '0' || t.text[0] > '9'))
}

// name reads a possibly qualified name; public.x is x, other schemas stay as schema.x.
func (c *cursor) name() (string, bool) {
	if c.done() || !isIdent(c.peek()) {
		return "", false
	}
	parts := []string{c.next().text}
	for c.eat(".") {
		if c.done() || !isIdent(c.peek()) {
			return "", false
		}
		parts = append(parts, c.next().text)
	}
	if len(parts) >= 2 && strings.EqualFold(parts[len(parts)-2], "public") {
		return parts[len(parts)-1], true
	}
	return strings.Join(parts[max(0, len(parts)-2):], "."), true
}

// group reads a parenthesized group and returns what is inside it.
func (c *cursor) group() ([]token, bool) {
	if !c.is("(") {
		return nil, false
	}
	depth := 0
	for j := c.i; j < len(c.toks); j++ {
		switch c.toks[j].up {
		case "(":
			depth++
		case ")":
			depth--
			if depth == 0 {
				in := c.toks[c.i+1 : j]
				c.i = j + 1
				return in, true
			}
		}
	}
	return nil, false
}

func splitComma(toks []token) [][]token {
	var out [][]token
	depth, from := 0, 0
	for i, t := range toks {
		switch t.up {
		case "(":
			depth++
		case ")":
			depth--
		case ",":
			if depth == 0 {
				out = append(out, toks[from:i])
				from = i + 1
			}
		}
	}
	return append(out, toks[from:])
}

// identList reads "a, b DESC, c" as [a b c].
func identList(toks []token) []string {
	var out []string
	for _, item := range splitComma(toks) {
		if len(item) > 0 {
			out = append(out, item[0].text)
		}
	}
	return out
}

func typeText(toks []token) string {
	var b strings.Builder
	for i, t := range toks {
		if i > 0 && t.up != "(" && t.up != ")" && t.up != "," && t.up != "[]" && toks[i-1].up != "(" && toks[i-1].up != "," {
			b.WriteByte(' ')
		}
		b.WriteString(strings.ToLower(t.text))
	}
	return b.String()
}

var columnConstraint = map[string]bool{
	"CONSTRAINT": true, "PRIMARY": true, "NOT": true, "NULL": true, "REFERENCES": true, "DEFAULT": true,
	"UNIQUE": true, "CHECK": true, "COLLATE": true, "GENERATED": true, "AUTO_INCREMENT": true,
	"AUTOINCREMENT": true, "ON": true, "COMMENT": true, "IDENTITY": true,
}

// ApplySQL applies the schema statements of one SQL file. Anything that is not CREATE,
// ALTER or DROP TABLE is ignored.
func (s *Schema) ApplySQL(path, text string) {
	for _, st := range splitSQL(text) {
		c := &cursor{toks: tokenize(st.text)}
		switch {
		case c.eat("CREATE"):
			s.createTable(path, st.line, c)
		case c.eat("ALTER", "TABLE"):
			s.alterTable(path, st.line, c)
		case c.eat("DROP", "TABLE"):
			s.dropTables(path, st.line, c)
		}
	}
}

func (s *Schema) createTable(path string, line int, c *cursor) {
	c.eat("OR", "REPLACE")
	for c.eat("TEMP") || c.eat("TEMPORARY") || c.eat("UNLOGGED") || c.eat("GLOBAL") || c.eat("LOCAL") {
	}
	if !c.eat("TABLE") {
		return // CREATE INDEX, VIEW, FUNCTION…
	}
	ifNotExists := c.eat("IF", "NOT", "EXISTS")
	name, okName := c.name()
	body, okBody := c.group()
	if !okName || !okBody {
		s.warn(path, line, "could not read CREATE TABLE")
		return
	}
	if s.table(name) != nil {
		if ifNotExists {
			return
		}
		s.warn(path, line, "table "+name+" created again; replaced")
	}
	t := Table{Name: name, Source: path, Columns: []Column{}, ForeignKeys: []ForeignKey{}}
	for _, item := range splitComma(body) {
		if len(item) == 0 {
			continue
		}
		ic := &cursor{toks: item}
		constraint := ""
		if ic.eat("CONSTRAINT") {
			constraint = ic.next().text
		}
		switch {
		case ic.eat("PRIMARY", "KEY"):
			cols, _ := ic.group()
			markPK(&t, identList(cols))
		case ic.eat("FOREIGN", "KEY"):
			if fk, ok := s.foreignKey(ic, constraint); ok {
				t.ForeignKeys = append(t.ForeignKeys, fk)
			} else {
				s.warn(path, line, "could not read a foreign key of "+name)
			}
		case constraint != "" || ic.isAny("UNIQUE", "CHECK", "EXCLUDE", "KEY", "INDEX", "FULLTEXT", "SPATIAL", "LIKE"):
			// Constraints and indexes the diagram does not show.
		default:
			col, fk, ok := s.columnDef(ic)
			if !ok {
				s.warn(path, line, "could not read a column of "+name)
				continue
			}
			t.Columns = append(t.Columns, col)
			if fk != nil {
				t.ForeignKeys = append(t.ForeignKeys, *fk)
			}
		}
	}
	s.put(t)
}

// columnDef reads "name type [constraints…]".
func (s *Schema) columnDef(c *cursor) (Column, *ForeignKey, bool) {
	if c.done() || !isIdent(c.peek()) {
		return Column{}, nil, false
	}
	col := Column{Name: c.next().text, Nullable: true}
	var typ []token
	depth := 0
	for !c.done() {
		t := c.peek()
		if depth == 0 && columnConstraint[t.up] {
			break
		}
		if t.up == "(" {
			depth++
		} else if t.up == ")" {
			depth--
		}
		typ = append(typ, c.next())
	}
	if len(typ) == 0 {
		return Column{}, nil, false
	}
	col.Type = typeText(typ)
	var fk *ForeignKey
	depth = 0
	for !c.done() {
		t := c.next()
		switch {
		case t.up == "(":
			depth++
		case t.up == ")":
			depth--
		case depth > 0:
		case t.up == "PRIMARY" && c.eat("KEY"):
			col.PrimaryKey, col.Nullable = true, false
		case t.up == "NOT" && c.eat("NULL"):
			col.Nullable = false
		case t.up == "REFERENCES":
			if f, ok := s.references(c, []string{col.Name}, ""); ok {
				fk = &f
			}
		}
	}
	return col, fk, true
}

func (s *Schema) foreignKey(c *cursor, name string) (ForeignKey, bool) {
	cols, ok := c.group()
	if !ok || !c.eat("REFERENCES") {
		return ForeignKey{}, false
	}
	return s.references(c, identList(cols), name)
}

// references reads "table [(cols)]" after REFERENCES; with no columns, the table's primary
// key when known, else id.
func (s *Schema) references(c *cursor, cols []string, name string) (ForeignKey, bool) {
	ref, ok := c.name()
	if !ok {
		return ForeignKey{}, false
	}
	var refCols []string
	if g, ok := c.group(); ok {
		refCols = identList(g)
	}
	if len(refCols) == 0 {
		refCols = s.pkOf(ref)
	}
	if len(refCols) == 0 {
		refCols = []string{"id"}
	}
	return ForeignKey{Name: name, Columns: cols, RefTable: ref, RefColumns: refCols}, true
}

func (s *Schema) alterTable(path string, line int, c *cursor) {
	ifExists := c.eat("IF", "EXISTS")
	c.eat("ONLY")
	name, ok := c.name()
	if !ok {
		s.warn(path, line, "could not read ALTER TABLE")
		return
	}
	if s.table(name) == nil {
		if !ifExists {
			s.warn(path, line, "ALTER TABLE on unknown table "+name)
		}
		return
	}
	for _, action := range splitComma(c.rest()) {
		if !s.alterAction(path, line, &name, &cursor{toks: action}) {
			s.warn(path, line, "could not read an ALTER TABLE action on "+name)
		}
	}
}

// alterAction applies one action; false when it could not be read. Unknown actions are
// ignored and count as read.
func (s *Schema) alterAction(path string, line int, name *string, c *cursor) bool {
	t := s.table(*name)
	switch {
	case c.eat("ADD"):
		constraint := ""
		if c.eat("CONSTRAINT") {
			constraint = c.next().text
		}
		switch {
		case c.eat("PRIMARY", "KEY"):
			cols, ok := c.group()
			if !ok {
				return false
			}
			markPK(t, identList(cols))
			return true
		case c.eat("FOREIGN", "KEY"):
			fk, ok := s.foreignKey(c, constraint)
			if !ok {
				return false
			}
			t.ForeignKeys = append(t.ForeignKeys, fk)
			return true
		case constraint != "" || c.isAny("UNIQUE", "CHECK", "EXCLUDE", "INDEX", "KEY", "FULLTEXT", "SPATIAL"):
			return true
		}
		c.eat("COLUMN")
		ifNotExists := c.eat("IF", "NOT", "EXISTS")
		col, fk, ok := s.columnDef(c)
		if !ok {
			return false
		}
		if old := t.column(col.Name); old != nil {
			if ifNotExists {
				return true
			}
			*old = col
			s.warn(path, line, "column "+col.Name+" added again to "+t.Name+"; replaced")
		} else {
			t.Columns = append(t.Columns, col)
		}
		if fk != nil {
			t.ForeignKeys = append(t.ForeignKeys, *fk)
		}
		return true
	case c.eat("DROP"):
		if c.eat("CONSTRAINT") {
			c.eat("IF", "EXISTS")
			n := c.next().text
			t.ForeignKeys = slices.DeleteFunc(t.ForeignKeys, func(fk ForeignKey) bool {
				return fk.Name != "" && strings.EqualFold(fk.Name, n)
			})
			return true
		}
		if c.isAny("PRIMARY", "INDEX", "KEY", "FOREIGN", "CHECK", "DEFAULT") {
			return true
		}
		c.eat("COLUMN")
		ifExists := c.eat("IF", "EXISTS")
		if c.done() {
			return false
		}
		n := c.next().text
		if t.column(n) == nil {
			if !ifExists {
				s.warn(path, line, "unknown column "+n+" in "+t.Name)
			}
			return true
		}
		t.Columns = slices.DeleteFunc(t.Columns, func(col Column) bool { return strings.EqualFold(col.Name, n) })
		t.ForeignKeys = slices.DeleteFunc(t.ForeignKeys, func(fk ForeignKey) bool {
			return slices.ContainsFunc(fk.Columns, func(x string) bool { return strings.EqualFold(x, n) })
		})
		return true
	case c.eat("RENAME"):
		if c.eat("TO") {
			to, ok := c.name()
			if !ok {
				return false
			}
			s.renameTable(*name, to)
			*name = to
			return true
		}
		if c.eat("CONSTRAINT") {
			return true
		}
		c.eat("COLUMN")
		if c.done() {
			return false
		}
		from := c.next().text
		if !c.eat("TO") || c.done() {
			return false
		}
		to := c.next().text
		col := t.column(from)
		if col == nil {
			s.warn(path, line, "unknown column "+from+" in "+t.Name)
			return true
		}
		col.Name = to
		renameIn := func(list []string) {
			for k := range list {
				if strings.EqualFold(list[k], from) {
					list[k] = to
				}
			}
		}
		for k := range t.ForeignKeys {
			renameIn(t.ForeignKeys[k].Columns)
		}
		for i := range s.Tables {
			for k := range s.Tables[i].ForeignKeys {
				if strings.EqualFold(s.Tables[i].ForeignKeys[k].RefTable, t.Name) {
					renameIn(s.Tables[i].ForeignKeys[k].RefColumns)
				}
			}
		}
		return true
	case c.eat("ALTER"):
		c.eat("COLUMN")
		if c.done() {
			return false
		}
		n := c.next().text
		col := t.column(n)
		if col == nil {
			s.warn(path, line, "unknown column "+n+" in "+t.Name)
			return true
		}
		switch {
		case c.eat("SET", "NOT", "NULL"):
			col.Nullable = false
		case c.eat("DROP", "NOT", "NULL"):
			col.Nullable = true
		case c.eat("SET", "DATA", "TYPE") || c.eat("TYPE"):
			var typ []token
			for !c.done() && !c.isAny("USING", "COLLATE") {
				typ = append(typ, c.next())
			}
			if len(typ) == 0 {
				return false
			}
			col.Type = typeText(typ)
		}
		return true
	}
	return true
}

func (s *Schema) dropTables(path string, line int, c *cursor) {
	ifExists := c.eat("IF", "EXISTS")
	for {
		n, ok := c.name()
		if !ok {
			s.warn(path, line, "could not read DROP TABLE")
			return
		}
		if s.table(n) == nil {
			if !ifExists {
				s.warn(path, line, "DROP TABLE of unknown table "+n)
			}
		} else {
			s.drop(n)
		}
		if !c.eat(",") {
			return
		}
	}
}
