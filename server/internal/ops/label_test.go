package ops_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/ops"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/testfixture"
)

func snapshot(t *testing.T, st store.Store) *domain.Snapshot {
	t.Helper()
	snap, err := st.Snapshot(context.Background(), testfixture.WorkspaceID, testfixture.DefaultUserID)
	if err != nil {
		t.Fatal(err)
	}
	return snap
}

func TestTaskPriorityAndDueDate(t *testing.T) {
	st := seeded(t)
	apply(t, st, testfixture.DefaultUserID,
		op("o1", domain.OpTaskCreate, "t1", `{"title":"Login","priority":"high","dueDate":"2026-07-02"}`))
	got := snapshot(t, st).Tasks[0]
	if got.Priority != domain.PriorityHigh || got.DueDate == nil || *got.DueDate != "2026-07-02" {
		t.Fatalf("created = %+v", got)
	}

	apply(t, st, testfixture.DefaultUserID, op("o2", domain.OpTaskUpdate, "t1", `{"priority":"urgent","dueDate":""}`))
	got = snapshot(t, st).Tasks[0]
	if got.Priority != domain.PriorityUrgent || got.DueDate != nil {
		t.Fatalf("updated = %+v", got)
	}

	apply(t, st, testfixture.DefaultUserID, op("o3", domain.OpTaskCreate, "t2", `{"title":"Plain"}`))
	for _, tk := range snapshot(t, st).Tasks {
		if tk.ID == "t2" && tk.Priority != domain.PriorityNone {
			t.Fatalf("default priority = %q", tk.Priority)
		}
	}

	for _, bad := range []string{`{"priority":"asap"}`, `{"dueDate":"02/07/2026"}`, `{"dueDate":"2026-02-30"}`, `{"dueDate":"0000-01-01"}`} {
		if err := applyAs(st, testfixture.DefaultUserID, op("bad-"+bad, domain.OpTaskUpdate, "t1", bad)); !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("%s: err = %v", bad, err)
		}
	}
}

func TestTaskUpdateWithOnlyPriorityHasNoEvent(t *testing.T) {
	st := seeded(t)
	apply(t, st, testfixture.DefaultUserID, op("o1", domain.OpTaskCreate, "t1", `{"title":"Login"}`))
	before := len(snapshot(t, st).Events)
	apply(t, st, testfixture.DefaultUserID, op("o2", domain.OpTaskUpdate, "t1", `{"priority":"low","dueDate":"2026-07-02"}`))
	if after := len(snapshot(t, st).Events); after != before {
		t.Fatalf("events %d -> %d", before, after)
	}
}

func TestLabelCatalog(t *testing.T) {
	st := seeded(t)
	apply(t, st, testfixture.DefaultUserID,
		op("o1", domain.OpLabelCreate, "l1", `{"name":"  Backend  "}`),
		op("o2", domain.OpLabelCreate, "l2", `{"name":"QA","color":"pink"}`),
	)
	labels := snapshot(t, st).Labels
	if len(labels) != 2 || labels[0].Name != "Backend" || labels[0].Color != domain.LabelGray || labels[1].Color != domain.LabelPink {
		t.Fatalf("labels = %+v", labels)
	}
	apply(t, st, testfixture.DefaultUserID, op("o3", domain.OpLabelCreate, "l3", `{"name":"Docs"}`))
	if c := snapshot(t, st).Labels[2].Color; c != domain.LabelOrange {
		t.Fatalf("third default color = %q, want orange", c)
	}

	for name, batch := range map[string]domain.Op{
		"duplicate":      op("d1", domain.OpLabelCreate, "l9", `{"name":"backend"}`),
		"empty":          op("d2", domain.OpLabelCreate, "l9", `{"name":"   "}`),
		"too long":       op("d3", domain.OpLabelCreate, "l9", `{"name":"`+strings.Repeat("a", 41)+`"}`),
		"bad color":      op("d4", domain.OpLabelCreate, "l9", `{"name":"X","color":"#ff0000"}`),
		"rename to dup":  op("d5", domain.OpLabelUpdate, "l2", `{"name":"BACKEND"}`),
		"id taken":       op("d6", domain.OpLabelCreate, "l1", `{"name":"Other"}`),
		"unknown update": op("d7", domain.OpLabelUpdate, "nope", `{"name":"Y"}`),
	} {
		if err := applyAs(st, testfixture.DefaultUserID, batch); !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("%s: err = %v", name, err)
		}
	}

	apply(t, st, testfixture.DefaultUserID, op("o4", domain.OpLabelUpdate, "l2", `{"name":"Quality","color":"green"}`))
	if l := snapshot(t, st).Labels[1]; l.Name != "Quality" || l.Color != domain.LabelGreen {
		t.Fatalf("renamed = %+v", l)
	}
	// Renaming a label to its own name with other casing is not a duplicate.
	apply(t, st, testfixture.DefaultUserID, op("o5", domain.OpLabelUpdate, "l2", `{"name":"quality"}`))
}

func TestTaskLabels(t *testing.T) {
	st := seeded(t)
	apply(t, st, testfixture.DefaultUserID,
		op("o1", domain.OpLabelCreate, "l1", `{"name":"Backend"}`),
		op("o2", domain.OpLabelCreate, "l2", `{"name":"QA"}`),
		op("o3", domain.OpTaskCreate, "t1", `{"title":"Login","labelIds":["l1"]}`),
		op("o4", domain.OpTaskLabelAdd, "t1", `{"labelId":"l2"}`),
	)
	if tl := snapshot(t, st).TaskLabels; len(tl) != 2 {
		t.Fatalf("taskLabels = %+v", tl)
	}
	for name, bad := range map[string]domain.Op{
		"unknown label":    op("b1", domain.OpTaskLabelAdd, "t1", `{"labelId":"nope"}`),
		"already there":    op("b2", domain.OpTaskLabelAdd, "t1", `{"labelId":"l1"}`),
		"unknown task":     op("b3", domain.OpTaskLabelAdd, "nope", `{"labelId":"l1"}`),
		"create bad id":    op("b4", domain.OpTaskCreate, "t2", `{"title":"X","labelIds":["nope"]}`),
		"remove not there": op("b5", domain.OpTaskLabelRemove, "t1", `{"labelId":"l9"}`),
	} {
		if err := applyAs(st, testfixture.DefaultUserID, bad); !errors.Is(err, ops.ErrInvalid) {
			t.Fatalf("%s: err = %v", name, err)
		}
	}

	apply(t, st, testfixture.DefaultUserID, op("o5", domain.OpTaskLabelRemove, "t1", `{"labelId":"l1"}`))
	apply(t, st, testfixture.DefaultUserID, op("o6", domain.OpLabelDelete, "l2", `{}`))
	snap := snapshot(t, st)
	if len(snap.TaskLabels) != 0 || len(snap.Labels) != 1 {
		t.Fatalf("after remove+delete: labels=%+v taskLabels=%+v", snap.Labels, snap.TaskLabels)
	}
}

func TestLabelAdminOnly(t *testing.T) {
	st := seeded(t)
	addMember(t, st, "member-1")
	apply(t, st, testfixture.DefaultUserID, op("o1", domain.OpLabelCreate, "l1", `{"name":"Backend"}`))

	// A member creates and applies labels...
	_, _, err := ops.ApplyBatch(context.Background(), st, testfixture.WorkspaceID, "member-1", domain.ActorUser, "web",
		[]domain.Op{op("m1", domain.OpLabelCreate, "l2", `{"name":"QA"}`)})
	if err != nil {
		t.Fatalf("member create: %v", err)
	}
	// ...but cannot rename, recolor or delete them.
	for _, bad := range []domain.Op{
		op("m2", domain.OpLabelUpdate, "l1", `{"name":"Mine"}`),
		op("m3", domain.OpLabelUpdate, "l1", `{"color":"red"}`),
		op("m4", domain.OpLabelDelete, "l1", `{}`),
	} {
		if err := applyAs(st, "member-1", bad); !errors.Is(err, ops.ErrForbidden) {
			t.Fatalf("%s by member: err = %v", bad.Op, err)
		}
	}
	if l := snapshot(t, st).Labels[0]; l.Name != "Backend" || l.Color != domain.LabelGray {
		t.Fatalf("label changed: %+v", l)
	}
}

func TestSnapshotJSONHasLabels(t *testing.T) {
	st := seeded(t)
	raw, err := json.Marshal(snapshot(t, st))
	if err != nil {
		t.Fatal(err)
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(raw, &m); err != nil {
		t.Fatal(err)
	}
	if string(m["labels"]) != "[]" || string(m["taskLabels"]) != "[]" {
		t.Fatalf("labels=%s taskLabels=%s", m["labels"], m["taskLabels"])
	}
}
