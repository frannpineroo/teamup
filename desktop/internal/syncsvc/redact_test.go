package syncsvc

import (
	"context"
	"strings"
	"testing"

	"github.com/coder/websocket"
)

func TestDialErrorsDoNotCarryTheToken(t *testing.T) {
	endpoint, err := streamURL("http://127.0.0.1:1", "ws", "SECRET-TOKEN")
	if err != nil {
		t.Fatal(err)
	}
	_, _, err = websocket.Dial(context.Background(), endpoint, nil)
	if err == nil {
		t.Fatal("dial to a closed port succeeded")
	}
	if got := withoutQuery(err).Error(); strings.Contains(got, "SECRET-TOKEN") {
		t.Fatalf("token leaked into error: %s", got)
	}
}
