package mail

import (
	"bufio"
	"bytes"
	"context"
	"io"
	"log/slog"
	"mime"
	"mime/quotedprintable"
	"net"
	"net/textproto"
	"strings"
	"testing"

	"github.com/frannpineroo/teamup/server/internal/config"
)

// fakeSMTP is a minimal SMTP server on 127.0.0.1 that offers neither STARTTLS nor AUTH and
// records the envelope and the DATA of one message.
type fakeSMTP struct {
	addr     *net.TCPAddr
	commands chan []string
	data     chan string
}

func startFakeSMTP(t *testing.T) *fakeSMTP {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	f := &fakeSMTP{addr: ln.Addr().(*net.TCPAddr), commands: make(chan []string, 1), data: make(chan string, 1)}
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		tp := textproto.NewConn(conn)
		var cmds []string
		_ = tp.PrintfLine("220 fake ESMTP")
		for {
			line, err := tp.ReadLine()
			if err != nil {
				f.commands <- cmds
				return
			}
			cmds = append(cmds, line)
			switch verb := strings.ToUpper(strings.SplitN(line, " ", 2)[0]); verb {
			case "EHLO", "HELO":
				_ = tp.PrintfLine("250 fake")
			case "MAIL", "RCPT", "RSET", "NOOP":
				_ = tp.PrintfLine("250 ok")
			case "DATA":
				_ = tp.PrintfLine("354 go ahead")
				body, err := io.ReadAll(tp.DotReader())
				if err != nil {
					return
				}
				f.data <- string(body)
				_ = tp.PrintfLine("250 queued")
			case "QUIT":
				_ = tp.PrintfLine("221 bye")
				f.commands <- cmds
				return
			default:
				_ = tp.PrintfLine("502 unknown")
			}
		}
	}()
	return f
}

func (f *fakeSMTP) mailer() *SMTPMailer {
	return &SMTPMailer{Config: config.SMTPConfig{Host: "127.0.0.1", Port: f.addr.Port, From: "teamup@localhost"}}
}

// headersAndBody splits a received message and decodes its quoted-printable body.
func headersAndBody(t *testing.T, raw string) (textproto.MIMEHeader, string) {
	t.Helper()
	r := textproto.NewReader(bufio.NewReader(strings.NewReader(raw)))
	h, err := r.ReadMIMEHeader()
	if err != nil {
		t.Fatal(err)
	}
	body, err := io.ReadAll(quotedprintable.NewReader(r.R))
	if err != nil {
		t.Fatal(err)
	}
	return h, string(body)
}

func TestSMTPMailerDelivers(t *testing.T) {
	f := startFakeSMTP(t)
	err := f.mailer().Send(context.Background(), Message{
		To:      "user@example.com",
		Subject: "Your teamup sign-in code: ABCD-EFGH",
		Text:    "Hola, José.\nIt expires in 5 minutes.",
	})
	if err != nil {
		t.Fatal(err)
	}
	raw := <-f.data
	cmds := <-f.commands
	joined := strings.Join(cmds, "\n")
	if !strings.Contains(joined, "MAIL FROM:<teamup@localhost>") || !strings.Contains(joined, "RCPT TO:<user@example.com>") {
		t.Fatalf("envelope = %q", joined)
	}
	h, body := headersAndBody(t, raw)
	subject, err := new(mime.WordDecoder).DecodeHeader(h.Get("Subject"))
	if err != nil {
		t.Fatal(err)
	}
	if h.Get("From") != "teamup@localhost" || h.Get("To") != "user@example.com" ||
		subject != "Your teamup sign-in code: ABCD-EFGH" || h.Get("Content-Type") != "text/plain; charset=UTF-8" {
		t.Fatalf("headers = %v (subject %q)", h, subject)
	}
	if !strings.Contains(body, "Hola, José.") || !strings.Contains(body, "It expires in 5 minutes.") {
		t.Fatalf("body = %q", body)
	}
}

func TestSMTPMailerRejectsHeaderInjection(t *testing.T) {
	m := &SMTPMailer{
		Config: config.SMTPConfig{Host: "127.0.0.1", Port: 1, From: "teamup@localhost"},
		Dial: func(context.Context, string, string) (net.Conn, error) {
			t.Fatal("dialed with a bad recipient")
			return nil, nil
		},
	}
	if err := m.Send(context.Background(), Message{To: "user@example.com\r\nBcc: evil@example.com", Subject: "x", Text: "x"}); err == nil {
		t.Fatal("recipient with CRLF accepted")
	}

	f := startFakeSMTP(t)
	if err := f.mailer().Send(context.Background(), Message{To: "user@example.com", Subject: "x\r\nBcc: evil@example.com", Text: "x"}); err != nil {
		t.Fatal(err)
	}
	raw := <-f.data
	for _, line := range strings.Split(raw, "\r\n") {
		if strings.HasPrefix(strings.ToLower(line), "bcc:") {
			t.Fatalf("subject injected a header: %q", raw)
		}
	}
}

func TestLogMailerLogs(t *testing.T) {
	var buf bytes.Buffer
	m := LogMailer{Log: slog.New(slog.NewTextHandler(&buf, nil))}
	if err := m.Send(context.Background(), Message{To: "user@example.com", Subject: "Your teamup sign-in code: ABCD-EFGH", Text: "It expires in 5 minutes."}); err != nil {
		t.Fatal(err)
	}
	out := buf.String()
	for _, want := range []string{"user@example.com", "Your teamup sign-in code: ABCD-EFGH", "It expires in 5 minutes."} {
		if !strings.Contains(out, want) {
			t.Fatalf("log %q lacks %q", out, want)
		}
	}
}

func TestNewPicksByConfig(t *testing.T) {
	if _, ok := New(config.SMTPConfig{}, nil).(LogMailer); !ok {
		t.Fatal("no host must log")
	}
	if _, ok := New(config.SMTPConfig{Host: "127.0.0.1", Port: 25, From: "a@b"}, nil).(*SMTPMailer); !ok {
		t.Fatal("a host must use SMTP")
	}
}
