package notify

import (
	"testing"

	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

func TestInBundle(t *testing.T) {
	if !InBundle("/Applications/teamup.app/Contents/MacOS/teamup") {
		t.Fatal("installed app is not in a bundle")
	}
	if InBundle("/tmp/go-build123/exe/teamup") {
		t.Fatal("go run binary is in a bundle")
	}
}

type fakePoster struct {
	sent []notifications.NotificationOptions
}

func (f *fakePoster) SendNotification(o notifications.NotificationOptions) error {
	f.sent = append(f.sent, o)
	return nil
}

func TestWailsSenderSendsTargetAsData(t *testing.T) {
	p := &fakePoster{}
	s := &wailsSender{svc: p}
	if err := s.Send("t", "b", Target{Kind: "terminal", TerminalID: "term-1"}); err != nil {
		t.Fatal(err)
	}
	if err := s.Send("t", "b", Target{Kind: "terminal", TerminalID: "term-1"}); err != nil {
		t.Fatal(err)
	}
	first := p.sent[0]
	if first.Title != "t" || first.Body != "b" {
		t.Fatalf("sent %+v", first)
	}
	if first.ID == "" || first.ID == p.sent[1].ID {
		t.Fatalf("ids %q and %q", first.ID, p.sent[1].ID)
	}
	if first.Data["kind"] != "terminal" || first.Data["terminalId"] != "term-1" {
		t.Fatalf("data %+v", first.Data)
	}
}

func TestTargetFromResponse(t *testing.T) {
	got, ok := TargetFromResponse(notifications.NotificationResponse{
		UserInfo: map[string]any{"kind": "task", "workspaceId": "w", "taskId": "t"},
	})
	if !ok || got != (Target{Kind: "task", WorkspaceID: "w", TaskID: "t"}) {
		t.Fatalf("got %+v, %v", got, ok)
	}
	if _, ok := TargetFromResponse(notifications.NotificationResponse{}); ok {
		t.Fatal("empty UserInfo gave a target")
	}
}
