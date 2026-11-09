package bridge

import "github.com/frannpineroo/teamup/desktop/internal/agentsessions"

func (b *Bridge) AgentSessions() ([]agentsessions.Session, error) {
	list, err := b.Sessions.List()
	return list, toError(err)
}
