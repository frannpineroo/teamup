package dbschema

import "strings"

var prismaScalars = map[string]bool{
	"String": true, "Int": true, "BigInt": true, "Float": true, "Decimal": true,
	"Boolean": true, "DateTime": true, "Json": true, "Bytes": true,
}

func stripPrismaComment(line string) string {
	if i := strings.Index(line, "//"); i >= 0 {
		return line[:i]
	}
	return line
}

// bracketList reads "[a, b]" after key: in s (key "" means the first bracket).
func bracketList(s, key string) []string {
	if key != "" {
		i := strings.Index(s, key+":")
		if i < 0 {
			return nil
		}
		s = s[i+len(key)+1:]
	}
	open, end := strings.IndexByte(s, '['), strings.IndexByte(s, ']')
	if open < 0 || end < open {
		return nil
	}
	var out []string
	for _, p := range strings.Split(s[open+1:end], ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// ApplyPrisma applies the models of a schema.prisma file: each model is a table, scalar
// and enum fields are columns, @relation(fields, references) is a foreign key.
func (s *Schema) ApplyPrisma(path, text string) {
	lines := strings.Split(text, "\n")
	enums := map[string]bool{}
	for _, l := range lines {
		if f := strings.Fields(stripPrismaComment(l)); len(f) >= 2 && f[0] == "enum" {
			enums[strings.TrimSuffix(f[1], "{")] = true
		}
	}
	var cur *Table
	start := 0
	for i, raw := range lines {
		l := strings.TrimSpace(stripPrismaComment(raw))
		if cur == nil {
			f := strings.Fields(l)
			if len(f) >= 2 && f[0] == "model" && strings.Contains(l, "{") {
				cur = &Table{Name: strings.TrimSuffix(f[1], "{"), Source: path, Columns: []Column{}, ForeignKeys: []ForeignKey{}}
				start = i + 1
			}
			continue
		}
		switch {
		case l == "}":
			s.put(*cur)
			cur = nil
			continue
		case l == "":
			continue
		case strings.HasPrefix(l, "@@id"):
			markPK(cur, bracketList(l, ""))
			continue
		case strings.HasPrefix(l, "@@"):
			continue
		}
		f := strings.Fields(l)
		if len(f) < 2 {
			continue
		}
		name, typ, attrs := f[0], f[1], f[2:]
		base := strings.TrimRight(typ, "?[]")
		if prismaScalars[base] || enums[base] {
			col := Column{Name: name, Type: strings.TrimSuffix(typ, "?"), Nullable: strings.HasSuffix(typ, "?")}
			for _, a := range attrs {
				if a == "@id" || strings.HasPrefix(a, "@id(") {
					col.PrimaryKey, col.Nullable = true, false
				}
			}
			cur.Columns = append(cur.Columns, col)
			continue
		}
		if strings.HasSuffix(typ, "[]") {
			continue
		}
		rest := strings.Join(attrs, " ")
		if i := strings.Index(rest, "@relation("); i >= 0 {
			fields, refs := bracketList(rest[i:], "fields"), bracketList(rest[i:], "references")
			if len(fields) > 0 && len(refs) > 0 {
				cur.ForeignKeys = append(cur.ForeignKeys, ForeignKey{Columns: fields, RefTable: base, RefColumns: refs})
			}
		}
	}
	if cur != nil {
		s.warn(path, start, "model "+cur.Name+" is not closed")
	}
}
