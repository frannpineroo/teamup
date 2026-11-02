// Package notify sends macOS notifications through the Wails notifications service. That
// service makes the app fail to start outside a bundle, so main registers it only when
// InBundle says so; under go run there are no macOS notifications.
package notify

import (
	"fmt"
	"strings"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/services/notifications"
)

// Target says where clicking a notification takes the user. Kind is "terminal" or "task".
type Target struct {
	Kind        string `json:"kind"`
	WorkspaceID string `json:"workspaceId,omitempty"`
	TerminalID  string `json:"terminalId,omitempty"`
	TaskID      string `json:"taskId,omitempty"`
}

type Sender interface {
	Send(title, body string, target Target) error
}

// InBundle reports whether executable runs from inside a .app.
func InBundle(executable string) bool {
	return strings.Contains(executable, ".app/Contents/MacOS/")
}

type poster interface {
	SendNotification(notifications.NotificationOptions) error
}

type wailsSender struct {
	svc poster
	seq atomic.Int64
}

func (s *wailsSender) Send(title, body string, target Target) error {
	data := map[string]any{"kind": target.Kind}
	for key, value := range map[string]string{
		"workspaceId": target.WorkspaceID,
		"terminalId":  target.TerminalID,
		"taskId":      target.TaskID,
	} {
		if value != "" {
			data[key] = value
		}
	}
	return s.svc.SendNotification(notifications.NotificationOptions{
		ID:    fmt.Sprintf("teamup-%d-%d", time.Now().UnixNano(), s.seq.Add(1)),
		Title: title,
		Body:  body,
		Data:  data,
	})
}

// TargetFromResponse reads the Target a notification was sent with back from its click.
func TargetFromResponse(r notifications.NotificationResponse) (Target, bool) {
	text := func(key string) string {
		value, _ := r.UserInfo[key].(string)
		return value
	}
	target := Target{Kind: text("kind"), WorkspaceID: text("workspaceId"), TerminalID: text("terminalId"), TaskID: text("taskId")}
	return target, target.Kind != ""
}

// New returns the service to register with Wails and the Sender that posts through it.
func New() (*notifications.NotificationService, Sender) {
	svc := notifications.New()
	return svc, &wailsSender{svc: svc}
}
