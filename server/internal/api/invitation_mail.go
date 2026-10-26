package api

import (
	"time"

	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/mail"
)

// invitationMessage is the email that tells someone they were invited to a project. It
// carries no token nor link: the invitee signs in with that email and accepts from Home.
func invitationMessage(inviter, project string, role domain.OrgRole, email string, expires time.Time) mail.Message {
	return mail.Message{
		To:      email,
		Subject: inviter + " invited you to " + project + " on teamup",
		Text: inviter + " invited you to join " + project + " on teamup as " + string(role) + ".\n\n" +
			"Open teamup and sign in with " + email + " to accept.\n\n" +
			"This invitation expires on " + expires.UTC().Format("January 2, 2006") + ".\n",
	}
}
