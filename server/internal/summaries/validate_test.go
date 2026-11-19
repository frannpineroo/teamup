package summaries

import (
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/domain"
)

func TestRegenerateDropsUnknownSource(t *testing.T) {
	e := newEnv(t, false)
	e.run("run1", domain.RunRunning, "feat/a", e.now)
	e.prov.InjectSource(domain.SummarySource{Type: domain.SourceTask, ID: "nope"})
	e.prov.InjectSource(domain.SummarySource{Type: domain.SourceAgentRun, ID: "run1"})
	e.regen(agentKey("run1"))

	s := e.summary(agentKey("run1"))
	for _, b := range s.Bullets {
		if b.Source.ID == "nope" {
			t.Fatalf("unknown source kept: %+v", s.Bullets)
		}
	}
	kept := false
	for _, b := range s.Bullets {
		kept = kept || b.Source == domain.SummarySource{Type: domain.SourceAgentRun, ID: "run1"}
	}
	if !kept || s.Status != domain.SummaryFresh {
		t.Fatalf("known source dropped: %+v", s)
	}
	log := e.log.String()
	if !strings.Contains(log, "summary: dropped item") || !strings.Contains(log, "nope") {
		t.Fatalf("log = %s", log)
	}
}
