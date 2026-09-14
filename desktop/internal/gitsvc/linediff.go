package gitsvc

// Line-oriented diff.
//
// This is a self-contained Myers O(ND) implementation rather than a dependency:
// the DiffLine DTO needs both old and new line numbers per row, which the
// general-purpose libraries do not hand back directly, and a diff is the one
// piece of this package the UI shows character for character.

type editKind int

const (
	editEqual editKind = iota
	editDel
	editAdd
)

// edit is one step of the edit script. oldIdx/newIdx are indices into the
// respective line slices and are -1 when the line does not exist on that side.
type edit struct {
	kind   editKind
	oldIdx int
	newIdx int
}

// diffLines produces the full edit script between a and b. When the edit
// distance exceeds maxD it degrades to a coarse "delete everything, add
// everything" script rather than allocating quadratic memory; exact reports
// whether the precise script was found.
func diffLines(a, b []string, maxD int) (script []edit, exact bool) {
	// Trim the common prefix and suffix first. Real edits are local, so this
	// keeps the Myers search tiny for the common case of a one-line change in a
	// large file.
	prefix := 0
	for prefix < len(a) && prefix < len(b) && a[prefix] == b[prefix] {
		prefix++
	}
	suffix := 0
	for suffix < len(a)-prefix && suffix < len(b)-prefix &&
		a[len(a)-1-suffix] == b[len(b)-1-suffix] {
		suffix++
	}

	midA := a[prefix : len(a)-suffix]
	midB := b[prefix : len(b)-suffix]

	mid, exact := myers(midA, midB, maxD)
	if !exact {
		mid = coarse(len(midA), len(midB))
	}

	script = make([]edit, 0, prefix+len(mid)+suffix)
	for i := 0; i < prefix; i++ {
		script = append(script, edit{editEqual, i, i})
	}
	for _, e := range mid {
		shifted := e
		if shifted.oldIdx >= 0 {
			shifted.oldIdx += prefix
		}
		if shifted.newIdx >= 0 {
			shifted.newIdx += prefix
		}
		script = append(script, shifted)
	}
	for i := 0; i < suffix; i++ {
		script = append(script, edit{editEqual, len(a) - suffix + i, len(b) - suffix + i})
	}
	return script, exact
}

func coarse(n, m int) []edit {
	out := make([]edit, 0, n+m)
	for i := 0; i < n; i++ {
		out = append(out, edit{editDel, i, -1})
	}
	for j := 0; j < m; j++ {
		out = append(out, edit{editAdd, -1, j})
	}
	return out
}

// myers walks the edit graph one diagonal band at a time, keeping a snapshot of
// the furthest-reaching path per edit distance so the script can be recovered
// by walking the snapshots backwards.
func myers(a, b []string, maxD int) ([]edit, bool) {
	n, m := len(a), len(b)
	if n == 0 && m == 0 {
		return nil, true
	}
	bound := n + m
	if maxD <= 0 || maxD > bound {
		maxD = bound
	}
	offset := bound
	v := make([]int, 2*bound+1)
	trace := make([][]int, 0, maxD+1)

	for d := 0; d <= maxD; d++ {
		snapshot := make([]int, len(v))
		copy(snapshot, v)
		trace = append(trace, snapshot)

		for k := -d; k <= d; k += 2 {
			var x int
			if k == -d || (k != d && v[offset+k-1] < v[offset+k+1]) {
				x = v[offset+k+1]
			} else {
				x = v[offset+k-1] + 1
			}
			y := x - k
			for x < n && y < m && a[x] == b[y] {
				x++
				y++
			}
			v[offset+k] = x
			if x >= n && y >= m {
				return backtrack(trace, offset, n, m), true
			}
		}
	}
	return nil, false
}

func backtrack(trace [][]int, offset, n, m int) []edit {
	reversed := make([]edit, 0, n+m)
	x, y := n, m
	for d := len(trace) - 1; d >= 0; d-- {
		v := trace[d]
		k := x - y
		var prevK int
		if k == -d || (k != d && v[offset+k-1] < v[offset+k+1]) {
			prevK = k + 1
		} else {
			prevK = k - 1
		}
		prevX := v[offset+prevK]
		prevY := prevX - prevK

		for x > prevX && y > prevY {
			reversed = append(reversed, edit{editEqual, x - 1, y - 1})
			x--
			y--
		}
		if d == 0 {
			break
		}
		if x == prevX {
			reversed = append(reversed, edit{editAdd, -1, prevY})
		} else {
			reversed = append(reversed, edit{editDel, prevX, -1})
		}
		x, y = prevX, prevY
	}

	for i, j := 0, len(reversed)-1; i < j; i, j = i+1, j-1 {
		reversed[i], reversed[j] = reversed[j], reversed[i]
	}
	return reversed
}
