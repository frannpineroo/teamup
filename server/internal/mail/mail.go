// Package mail sends the server's plain-text emails: sign-in codes and invitations. It
// talks SMTP when the server has a mail host (TEAMUP_SMTP_HOST) and otherwise writes each
// message to the log, which is how the in-memory development server delivers codes.
package mail

import (
	"context"
	"log/slog"

	"github.com/frannpineroo/teamup/server/internal/config"
)

// Mailer delivers one message.
type Mailer interface {
	Send(ctx context.Context, msg Message) error
}

// Message is a plain-text UTF-8 email to a single recipient.
type Message struct {
	To      string
	Subject string
	Text    string
}

// LogMailer writes messages to the log instead of sending them.
type LogMailer struct {
	Log *slog.Logger
}

func (m LogMailer) Send(_ context.Context, msg Message) error {
	log := m.Log
	if log == nil {
		log = slog.Default()
	}
	log.Info("email (not sent: SMTP not configured)", "to", msg.To, "subject", msg.Subject, "text", msg.Text)
	return nil
}

// New returns the SMTP mailer when cfg is configured, and a LogMailer otherwise.
func New(cfg config.SMTPConfig, log *slog.Logger) Mailer {
	if cfg.Configured() {
		return &SMTPMailer{Config: cfg}
	}
	return LogMailer{Log: log}
}
