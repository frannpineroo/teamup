package syncsvc

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
)

const (
	dialTimeout  = 10 * time.Second
	writeTimeout = 5 * time.Second
	// gapWait bounds the syncing state after welcome.missed: the server sends the gap
	// right after welcome, but sends nothing when every missed op is invisible to us.
	gapWait = time.Second
	// ephemeralTimeout caps presence and typing writes, which are worthless when late.
	ephemeralTimeout = time.Second
)

// conn is one open stream. Writes from any goroutine go through writeMu.
type conn struct {
	ws      *websocket.Conn
	writeMu sync.Mutex
}

func (c *conn) write(ctx context.Context, v any) error {
	c.writeMu.Lock()
	defer c.writeMu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	return wsjson.Write(ctx, c.ws, v)
}

type frame struct {
	Type     string            `json:"type"`
	Seq      int64             `json:"seq"`
	Missed   bool              `json:"missed"`
	Resync   bool              `json:"resync"`
	Ops      []json.RawMessage `json:"ops"`
	Presence json.RawMessage   `json:"presence"` // welcome
	Features *Features         `json:"features"` // welcome
	Entries  json.RawMessage   `json:"entries"`  // presence
	ThreadID string            `json:"threadId"`
	ActorID  string            `json:"actorId"`
	// summary frame
	Scope       string `json:"scope"`
	SubjectID   string `json:"subjectId"`
	SummaryStat string `json:"status"`
	GeneratedAt any    `json:"generatedAt"`
	Code        string `json:"code"`
	Message     string `json:"message"`
}

// errRevoked ends the loop for good: the server took this user's access away.
var errRevoked = errors.New("syncsvc: access revoked")

// run connects, streams, and reconnects with backoff until ctx ends or the session does.
func (w *Workspace) run(ctx context.Context) {
	for ctx.Err() == nil {
		err := w.connectAndStream(ctx)
		if ctx.Err() != nil {
			return
		}
		if errors.Is(err, auth.ErrSignedOut) {
			w.signedOut()
			return
		}
		if errors.Is(err, errRevoked) {
			w.status(Status{Status: "error", Detail: "access revoked", Revoked: true})
			return
		}
		w.status(Status{Status: "offline"})
		if w.cfg.Sleep(ctx, w.cfg.Backoff.Next()) != nil {
			return
		}
	}
}

// connectAndStream runs one connection until it drops.
func (w *Workspace) connectAndStream(ctx context.Context) error {
	w.status(Status{Status: "connecting"})
	c, err := w.dial(ctx)
	if err != nil {
		return err
	}
	defer c.ws.CloseNow()
	defer w.clearLive(c)

	head, err := w.cfg.Store.Head(ctx, w.cfg.WorkspaceID)
	if err != nil {
		return err
	}
	if err := c.write(ctx, map[string]any{"type": "hello", "clientId": w.cfg.ClientID, "lastSeq": head}); err != nil {
		return err
	}

	// Goroutines tied to this connection finish before it returns (cancel runs first).
	var wg sync.WaitGroup
	defer wg.Wait()
	connCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	frames := make(chan frame)
	readErr := make(chan error, 1)
	wg.Add(1)
	go func() {
		defer wg.Done()
		for {
			var f frame
			if err := wsjson.Read(connCtx, c.ws, &f); err != nil {
				readErr <- err
				return
			}
			select {
			case frames <- f:
			case <-connCtx.Done():
				return
			}
		}
	}()

	var gapTimer <-chan time.Time
	draining := false
	heartbeat := time.NewTicker(w.cfg.Heartbeat)
	defer heartbeat.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case err := <-readErr:
			return err
		case <-gapTimer:
			gapTimer = nil
			w.status(Status{Status: "live"})
		case <-heartbeat.C:
			if p := w.lastPresence(); p != nil && draining {
				w.sendNow(c, p)
			}
		case f := <-frames:
			switch f.Type {
			case "welcome":
				w.cfg.Backoff.Reset()
				w.setFeatures(f.Features)
				if len(f.Presence) > 0 {
					w.cfg.Emit.Emit(EventPresence, f.Presence)
				}
				switch {
				case f.Resync:
					if _, err := w.fetchSnapshot(ctx); err != nil {
						return err
					}
					w.status(Status{Status: "syncing", Resync: true})
					w.status(Status{Status: "live"})
				case f.Missed:
					w.status(Status{Status: "syncing"})
					gapTimer = time.After(gapWait)
				default:
					w.status(Status{Status: "live"})
				}
				// The outbox drains, and presence flows, only after the first welcome.
				if !draining {
					draining = true
					w.setLive(c)
					if p := w.lastPresence(); p != nil {
						w.sendNow(c, p)
					}
					wg.Add(1)
					go func() {
						defer wg.Done()
						w.drainLoop(connCtx)
					}()
				}
			case "ops":
				if err := w.storeAndEmit(ctx, f.Ops); err != nil {
					return err
				}
				if gapTimer != nil {
					gapTimer = nil
					w.status(Status{Status: "live"})
				}
			case "resync":
				// A membership changed: the snapshot is the only place it shows.
				if _, err := w.fetchSnapshot(ctx); err != nil {
					return err
				}
				w.status(Status{Status: "syncing", Resync: true})
				w.status(Status{Status: "live"})
			case "revoked":
				return errRevoked
			case "presence":
				w.cfg.Emit.Emit(EventPresence, f.Entries)
			case "typing":
				w.cfg.Emit.Emit(EventTyping, map[string]string{"threadId": f.ThreadID, "actorId": f.ActorID})
			case "summary":
				w.cfg.Emit.Emit(EventSummary, map[string]any{
					"workspaceId": w.cfg.WorkspaceID, "scope": f.Scope, "subjectId": f.SubjectID,
					"status": f.SummaryStat, "generatedAt": f.GeneratedAt,
				})
			case "error":
				w.status(Status{Status: "error", Detail: f.Message})
			}
		}
	}
}

// dial opens the stream with a fresh access token. A 401 handshake invalidates the token
// so the next attempt refreshes.
func (w *Workspace) dial(ctx context.Context) (*conn, error) {
	token, err := w.cfg.API.AccessToken(ctx)
	if err != nil {
		return nil, err
	}
	endpoint, err := streamURL(w.cfg.ServerURL, w.cfg.WorkspaceID, token)
	if err != nil {
		return nil, err
	}
	dialCtx, cancel := context.WithTimeout(ctx, dialTimeout)
	defer cancel()
	ws, resp, err := websocket.Dial(dialCtx, endpoint, nil)
	if err != nil {
		if resp != nil && resp.StatusCode == http.StatusUnauthorized {
			w.cfg.API.Invalidate()
		}
		// No longer a member, or the workspace is gone: access ended while we were away.
		if resp != nil && (resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusNotFound) {
			return nil, errRevoked
		}
		return nil, fmt.Errorf("syncsvc: dial stream: %w", withoutQuery(err))
	}
	ws.SetReadLimit(32 << 20) // a catch-up gap can carry up to 2000 ops
	return &conn{ws: ws}, nil
}

// storeAndEmit persists server ops before the frontend sees them, so a crash never shows
// an op that is not on disk.
func (w *Workspace) storeAndEmit(ctx context.Context, ops []json.RawMessage) error {
	if len(ops) == 0 {
		return nil
	}
	rows := make([]localstore.Op, len(ops))
	joined := false
	for i, op := range ops {
		var head struct {
			Seq int64  `json:"seq"`
			Op  string `json:"op"`
		}
		if err := json.Unmarshal(op, &head); err != nil || head.Seq == 0 {
			return fmt.Errorf("syncsvc: server op without seq")
		}
		if head.Op == "thread.participant.add" {
			joined = true
		}
		rows[i] = localstore.Op{Seq: head.Seq, Body: op}
	}
	if err := w.cfg.Store.AppendOps(ctx, w.cfg.WorkspaceID, rows); err != nil {
		return err
	}
	w.cfg.Emit.Emit(EventOps, ops)
	// Someone joined a thread. If it is this user, the server only now lets them see it,
	// and its earlier ops (the thread itself, its messages) were never sent here: the
	// snapshot is the only way to get them. Joins are rare, so refresh on any.
	if joined {
		_ = w.Refresh(ctx)
		return nil
	}
	w.compact(ctx)
	return nil
}

// compact trades the local ops for a fresh server snapshot once there are more than
// CompactAt of them. The frontend already has those ops, so nothing is emitted. A failed
// fetch is retried after the next op; it must not drop the stream.
func (w *Workspace) compact(ctx context.Context) {
	n, err := w.cfg.Store.OpCount(ctx, w.cfg.WorkspaceID)
	if err != nil || n <= w.cfg.CompactAt {
		return
	}
	_, _ = w.fetchSnapshot(ctx)
}

// tokenParam matches the access token in a stream URL.
var tokenParam = regexp.MustCompile(`accessToken=[^&"'\s]*`)

// withoutQuery removes the access token from err's text. Dial errors quote the full
// request URL, and the stream takes the token in the query string (shared/api.md), so
// without this the token would reach logs and the frontend.
func withoutQuery(err error) error {
	msg := err.Error()
	if !tokenParam.MatchString(msg) {
		return err
	}
	return errors.New(tokenParam.ReplaceAllString(msg, "accessToken=REDACTED"))
}

// streamURL maps the http(s) server base onto the ws(s) stream endpoint.
func streamURL(serverURL, workspaceID, token string) (string, error) {
	u, err := url.Parse(strings.TrimSuffix(serverURL, "/"))
	if err != nil {
		return "", err
	}
	switch u.Scheme {
	case "http":
		u.Scheme = "ws"
	case "https":
		u.Scheme = "wss"
	default:
		return "", fmt.Errorf("syncsvc: server URL must be http or https, got %q", u.Scheme)
	}
	u.Path += "/v1/workspaces/" + url.PathEscape(workspaceID) + "/stream"
	u.RawQuery = url.Values{"accessToken": {token}}.Encode()
	return u.String(), nil
}
