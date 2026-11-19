// Package fakeserver is a test double for the slice of shared/api.md the desktop uses:
// auth (methods, start, email send, token, logout), /v1/me, snapshot, mutations and the
// WebSocket stream.
// It is imported only from tests.
package fakeserver

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
)

// UserID is the account every issued token belongs to.
const UserID = "user-1"

// EmailCode is the only sign-in code the email_code grant accepts.
const EmailCode = "ABCD-EFGH"

type loginCode struct {
	challenge string
}

type stream struct {
	conn    *websocket.Conn
	writeMu sync.Mutex
}

func (s *stream) send(v any) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), writeTimeout)
	defer cancel()
	_ = wsjson.Write(ctx, s.conn, v)
}

type Server struct {
	*httptest.Server

	mu sync.Mutex

	// auth
	next          int
	codes         map[string]loginCode
	refresh       map[string]bool
	access        map[string]bool
	rotations     int
	challengeMeth string
	loggedOut     []string
	tamperState   bool
	userID        string
	nameRequired  bool
	rejectRefresh bool

	// data
	seq           int64
	ops           []json.RawMessage
	accepted      []string
	batchSizes    []int
	reject        map[string]int
	failNext      []int
	resync        bool
	features      map[string]bool
	snapshotCalls int
	snapshot      func(seq int64) json.RawMessage
	streams       map[*stream]struct{}
	presence      chan json.RawMessage
	typing        chan json.RawMessage

	// org and project REST calls, recorded as "METHOD path body"
	orgCalls []string
	// workspaces is what GET /v1/me lists
	workspaces []map[string]any
	// streamStatus, when set, refuses stream handshakes with that HTTP status
	streamStatus int
	// orgFailNext answers the next org/project REST calls with these statuses
	orgFailNext []int
	opsCalls    int
}

// New starts a fake server that is closed when the test ends.
func New(t *testing.T) *Server {
	t.Helper()
	s := &Server{
		codes:    map[string]loginCode{},
		refresh:  map[string]bool{},
		access:   map[string]bool{},
		reject:   map[string]int{},
		streams:  map[*stream]struct{}{},
		presence: make(chan json.RawMessage, 256),
		typing:   make(chan json.RawMessage, 256),
		workspaces: []map[string]any{{"id": "ws", "orgId": "org", "name": "Workspace",
			"repoUrl": "https://example.test/repo", "defaultBranch": "main", "role": "owner"}},
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /v1/auth/methods", s.handleMethods)
	mux.HandleFunc("POST /v1/auth/email/send", s.handleEmailSend)
	mux.HandleFunc("GET /v1/auth/{provider}/start", s.handleStart)
	mux.HandleFunc("POST /v1/auth/token", s.handleToken)
	mux.HandleFunc("POST /v1/auth/logout", s.handleLogout)
	mux.HandleFunc("GET /v1/me", s.authorized(s.handleMe))
	mux.HandleFunc("GET /v1/workspaces/{id}/snapshot", s.authorized(s.handleSnapshot))
	mux.HandleFunc("GET /v1/workspaces/{id}/ops", s.authorized(s.handleOps))
	mux.HandleFunc("POST /v1/workspaces/{id}/mutations", s.authorized(s.handleMutations))
	mux.HandleFunc("GET /v1/workspaces/{id}/stream", s.handleStream)
	mux.HandleFunc("GET /v1/orgs/{orgId}/members", s.authorized(s.handleOrg))
	mux.HandleFunc("GET /v1/orgs/{orgId}/agents", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/orgs/{orgId}/agents", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/invitations/accept", s.authorized(s.handleOrg))
	mux.HandleFunc("GET /v1/invitations/mine", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/invitations/{id}/accept", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/invitations/{id}/decline", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/workspaces", s.authorized(s.handleOrg))
	mux.HandleFunc("PATCH /v1/workspaces/{id}", s.authorized(s.handleOrg))
	mux.HandleFunc("GET /v1/workspaces/{id}/members", s.authorized(s.handleOrg))
	mux.HandleFunc("GET /v1/workspaces/{id}/summaries", s.authorized(s.handleOrg))
	mux.HandleFunc("POST /v1/workspaces/{id}/invitations", s.authorized(s.handleOrg))
	mux.HandleFunc("GET /v1/workspaces/{id}/invitations", s.authorized(s.handleOrg))
	mux.HandleFunc("DELETE /v1/workspaces/{id}/invitations/{invitationId}", s.authorized(s.handleOrg))
	mux.HandleFunc("DELETE /v1/workspaces/{id}", s.authorized(s.handleOrg))
	mux.HandleFunc("PATCH /v1/workspaces/{id}/members/{userId}", s.authorized(s.handleOrg))
	mux.HandleFunc("DELETE /v1/workspaces/{id}/members/{userId}", s.authorized(s.handleOrg))
	s.Server = httptest.NewServer(mux)
	t.Cleanup(s.Close)
	return s
}

// Close drops open streams and stops the server.
func (s *Server) Close() {
	s.DropStreams()
	s.Server.Close()
}

// --- knobs --------------------------------------------------------------------------

// SetTamperState makes start redirect with a state that does not match the client's.
func (s *Server) SetTamperState(v bool) { s.mu.Lock(); s.tamperState = v; s.mu.Unlock() }

// SetReject answers any batch containing one of these op ids with the given HTTP status.
func (s *Server) SetReject(reject map[string]int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.reject = map[string]int{}
	for id, status := range reject {
		s.reject[id] = status
	}
}

// SetFailNext makes the next POST /mutations calls answer these statuses, in order.
func (s *Server) SetFailNext(statuses ...int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.failNext = append([]int(nil), statuses...)
}

// SetResync makes every welcome carry resync: true.
// SetUserID makes /v1/me answer as another account (default UserID).
func (s *Server) SetUserID(id string) { s.mu.Lock(); s.userID = id; s.mu.Unlock() }

func (s *Server) SetResync(v bool) { s.mu.Lock(); s.resync = v; s.mu.Unlock() }

// SetFeatures makes every welcome carry these features (shared/api.md welcome.features).
func (s *Server) SetFeatures(f map[string]bool) { s.mu.Lock(); s.features = f; s.mu.Unlock() }

// SetNameRequired makes the email_code grant answer name_required when name is empty, as
// the server does for an email that has no user yet.
func (s *Server) SetNameRequired(v bool) { s.mu.Lock(); s.nameRequired = v; s.mu.Unlock() }

// RejectRefresh makes the refresh_token grant answer 401, as for a revoked session.
func (s *Server) RejectRefresh(v bool) { s.mu.Lock(); s.rejectRefresh = v; s.mu.Unlock() }

// SetSnapshot overrides the snapshot body; the default is {"seq":N}.
func (s *Server) SetSnapshot(fn func(seq int64) json.RawMessage) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.snapshot = fn
}

// IssueRefreshToken mints a valid refresh token.
func (s *Server) IssueRefreshToken() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.newRefreshLocked()
}

// ExpireAccessTokens makes every access token issued so far answer 401.
func (s *Server) ExpireAccessTokens() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.access = map[string]bool{}
}

// DropStreams closes every open stream from the server side.
func (s *Server) DropStreams() {
	s.mu.Lock()
	open := make([]*stream, 0, len(s.streams))
	for st := range s.streams {
		open = append(open, st)
	}
	s.streams = map[*stream]struct{}{}
	s.mu.Unlock()
	for _, st := range open {
		_ = st.conn.Close(websocket.StatusGoingAway, "dropped by test")
	}
}

// FailOrgNext makes the next org/project REST calls answer these statuses, in order.
func (s *Server) FailOrgNext(statuses ...int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.orgFailNext = append([]int(nil), statuses...)
}

// RefuseStreams makes every new stream handshake answer status (0 accepts again).
func (s *Server) RefuseStreams(status int) { s.mu.Lock(); s.streamStatus = status; s.mu.Unlock() }

// SendFrame sends v to every open stream.
func (s *Server) SendFrame(v any) {
	s.mu.Lock()
	open := make([]*stream, 0, len(s.streams))
	for st := range s.streams {
		open = append(open, st)
	}
	s.mu.Unlock()
	for _, st := range open {
		st.send(v)
	}
}

// UserID is the signed-in fake user's id.
func (s *Server) UserID() string {
	id, _ := s.user()["id"].(string)
	return id
}

// Push appends server ops (each must carry "seq") and sends them to open streams.
func (s *Server) Push(ops ...json.RawMessage) {
	s.mu.Lock()
	for _, op := range ops {
		var head struct {
			Seq int64 `json:"seq"`
		}
		_ = json.Unmarshal(op, &head)
		if head.Seq > s.seq {
			s.seq = head.Seq
		}
		s.ops = append(s.ops, op)
	}
	seq := s.seq
	s.mu.Unlock()
	s.broadcast(ops, seq)
}

// --- inspection ---------------------------------------------------------------------

func (s *Server) Rotations() int { s.mu.Lock(); defer s.mu.Unlock(); return s.rotations }

func (s *Server) LastChallengeMethod() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.challengeMeth
}

func (s *Server) LoggedOut() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.loggedOut...)
}

func (s *Server) BatchSizes() []int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]int(nil), s.batchSizes...)
}

func (s *Server) AcceptedIDs() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.accepted...)
}

// OrgCalls returns the org REST requests received, as "METHOD path body".
func (s *Server) OrgCalls() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.orgCalls...)
}

// handleOrg records an org REST call and answers with a small echo body.
// handleOps serves GET ops?since from what Push stored; every workspace shares them.
func (s *Server) handleOps(w http.ResponseWriter, r *http.Request) {
	since, _ := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	s.mu.Lock()
	defer s.mu.Unlock()
	s.opsCalls++
	out := []json.RawMessage{}
	hasMore := false
	for _, op := range s.ops {
		var head struct {
			Seq int64 `json:"seq"`
		}
		_ = json.Unmarshal(op, &head)
		if head.Seq <= since {
			continue
		}
		if limit > 0 && len(out) == limit {
			hasMore = true
			break
		}
		out = append(out, op)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ops": out, "seq": s.seq, "hasMore": hasMore})
}

// OpsCalls counts GET ops requests.
func (s *Server) OpsCalls() int { s.mu.Lock(); defer s.mu.Unlock(); return s.opsCalls }

func (s *Server) handleOrg(w http.ResponseWriter, r *http.Request) {
	body, _ := io.ReadAll(r.Body)
	s.mu.Lock()
	s.orgCalls = append(s.orgCalls, r.Method+" "+r.URL.Path+" "+strings.TrimSpace(string(body)))
	fail := 0
	if len(s.orgFailNext) > 0 {
		fail, s.orgFailNext = s.orgFailNext[0], s.orgFailNext[1:]
	}
	s.mu.Unlock()
	if fail != 0 {
		writeError(w, fail, "conflict", "refused by test")
		return
	}
	status := http.StatusOK
	switch r.Method {
	case http.MethodPost:
		status = http.StatusCreated
	case http.MethodDelete:
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, status, map[string]any{"ok": true, "path": r.URL.Path})
}

func (s *Server) SnapshotCalls() int { s.mu.Lock(); defer s.mu.Unlock(); return s.snapshotCalls }

func (s *Server) Presence() <-chan json.RawMessage { return s.presence }

func (s *Server) Typing() <-chan json.RawMessage { return s.typing }

// --- auth handlers ------------------------------------------------------------------

func (s *Server) handleMethods(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"methods": []string{"email", "github"}})
}

func (s *Server) handleEmailSend(w http.ResponseWriter, _ *http.Request) {
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleStart(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	redirect, err := url.Parse(q.Get("redirect_uri"))
	if err != nil || redirect.Host == "" || q.Get("state") == "" || q.Get("code_challenge") == "" {
		writeError(w, http.StatusBadRequest, "bad_request", "invalid start request")
		return
	}
	s.mu.Lock()
	s.next++
	code := fmt.Sprintf("code-%d", s.next)
	s.codes[code] = loginCode{challenge: q.Get("code_challenge")}
	s.challengeMeth = q.Get("code_challenge_method")
	state := q.Get("state")
	if s.tamperState {
		state += "-tampered"
	}
	s.mu.Unlock()
	values := redirect.Query()
	values.Set("code", code)
	values.Set("state", state)
	redirect.RawQuery = values.Encode()
	http.Redirect(w, r, redirect.String(), http.StatusFound)
}

func (s *Server) handleToken(w http.ResponseWriter, r *http.Request) {
	var req struct {
		GrantType    string `json:"grantType"`
		Code         string `json:"code"`
		CodeVerifier string `json:"codeVerifier"`
		RefreshToken string `json:"refreshToken"`
		DeviceID     string `json:"deviceId"`
		Email        string `json:"email"`
		Name         string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_request", "invalid json")
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	switch req.GrantType {
	case "authorization_code":
		login, ok := s.codes[req.Code]
		delete(s.codes, req.Code)
		sum := sha256.Sum256([]byte(req.CodeVerifier))
		if !ok || base64.RawURLEncoding.EncodeToString(sum[:]) != login.challenge || req.DeviceID == "" {
			writeError(w, http.StatusBadRequest, "bad_request", "invalid code")
			return
		}
	case "email_code":
		if req.Code != EmailCode || req.Email == "" || req.DeviceID == "" {
			writeError(w, http.StatusBadRequest, "invalid_code", "invalid or expired code")
			return
		}
		if s.nameRequired && strings.TrimSpace(req.Name) == "" {
			writeError(w, http.StatusBadRequest, "name_required", "name is required for a new account")
			return
		}
	case "refresh_token":
		if s.rejectRefresh || !s.refresh[req.RefreshToken] {
			writeError(w, http.StatusUnauthorized, "unauthorized", "invalid refresh token")
			return
		}
		delete(s.refresh, req.RefreshToken)
		s.rotations++
	default:
		writeError(w, http.StatusBadRequest, "bad_request", "unknown grant")
		return
	}
	s.next++
	access := fmt.Sprintf("at-%d", s.next)
	s.access[access] = true
	writeJSON(w, http.StatusOK, map[string]any{
		"accessToken": access, "tokenType": "Bearer", "expiresIn": 900,
		"refreshToken": s.newRefreshLocked(), "user": s.userLocked(),
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RefreshToken string `json:"refreshToken"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	s.mu.Lock()
	s.loggedOut = append(s.loggedOut, req.RefreshToken)
	delete(s.refresh, req.RefreshToken)
	s.mu.Unlock()
	w.WriteHeader(http.StatusNoContent)
}

// SetWorkspaces replaces the workspaces GET /v1/me lists.
func (s *Server) SetWorkspaces(ws ...map[string]any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.workspaces = ws
}

func (s *Server) handleMe(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	workspaces := append([]map[string]any(nil), s.workspaces...)
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"user":       s.user(),
		"orgs":       []any{map[string]any{"id": "org", "name": "Org", "slug": "org", "licenseKind": "standard", "role": "owner"}},
		"workspaces": workspaces,
	})
}

// --- data handlers ------------------------------------------------------------------

func (s *Server) handleSnapshot(w http.ResponseWriter, _ *http.Request) {
	s.mu.Lock()
	s.snapshotCalls++
	seq, fn := s.seq, s.snapshot
	s.mu.Unlock()
	if fn != nil {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(fn(seq))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"seq": seq})
}

func (s *Server) handleMutations(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ClientID string            `json:"clientId"`
		Ops      []json.RawMessage `json:"ops"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.ClientID == "" {
		writeError(w, http.StatusBadRequest, "bad_request", "invalid mutations body")
		return
	}
	s.mu.Lock()
	if len(s.failNext) > 0 {
		status := s.failNext[0]
		s.failNext = s.failNext[1:]
		s.mu.Unlock()
		writeError(w, status, codeFor(status), "injected failure")
		return
	}
	s.batchSizes = append(s.batchSizes, len(req.Ops))
	ids := make([]string, len(req.Ops))
	for i, op := range req.Ops {
		ids[i] = opID(op)
		if status, ok := s.reject[ids[i]]; ok {
			s.mu.Unlock()
			writeError(w, status, codeFor(status), "op "+ids[i]+" rejected")
			return
		}
	}
	var applied []json.RawMessage
	for i, op := range req.Ops {
		if contains(s.accepted, ids[i]) {
			continue
		}
		s.seq++
		stamped := stamp(op, s.seq, req.ClientID)
		s.ops = append(s.ops, stamped)
		s.accepted = append(s.accepted, ids[i])
		applied = append(applied, stamped)
	}
	seq := s.seq
	s.mu.Unlock()
	if len(applied) > 0 {
		s.broadcast(applied, seq)
	}
	writeJSON(w, http.StatusOK, map[string]any{"applied": nonNil(applied), "seq": seq})
}

func (s *Server) handleStream(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	ok := s.access[r.URL.Query().Get("accessToken")]
	s.mu.Unlock()
	if !ok {
		writeError(w, http.StatusUnauthorized, "unauthorized", "invalid access token")
		return
	}
	s.mu.Lock()
	refuse := s.streamStatus
	s.mu.Unlock()
	if refuse != 0 {
		writeError(w, refuse, "forbidden", "not a member of this workspace")
		return
	}
	conn, err := websocket.Accept(w, r, nil)
	if err != nil {
		return
	}
	st := &stream{conn: conn}
	defer func() {
		s.mu.Lock()
		delete(s.streams, st)
		s.mu.Unlock()
		_ = conn.CloseNow()
	}()
	ctx := r.Context()
	for {
		var frame map[string]json.RawMessage
		if err := wsjson.Read(ctx, conn, &frame); err != nil {
			return
		}
		var typ string
		_ = json.Unmarshal(frame["type"], &typ)
		switch typ {
		case "hello":
			var lastSeq int64
			_ = json.Unmarshal(frame["lastSeq"], &lastSeq)
			s.welcome(st, lastSeq)
		case "presence":
			raw, _ := json.Marshal(frame)
			nonBlocking(s.presence, raw)
		case "typing":
			raw, _ := json.Marshal(frame)
			nonBlocking(s.typing, raw)
		}
	}
}

// welcome answers hello and registers the stream for broadcasts, under one lock so no
// op can fall between the gap and the live traffic.
func (s *Server) welcome(st *stream, lastSeq int64) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.resync {
		st.send(map[string]any{"type": "welcome", "seq": s.seq, "presence": []any{}, "missed": false, "resync": true, "features": s.features})
		s.streams[st] = struct{}{}
		return
	}
	missed := lastSeq < s.seq
	st.send(map[string]any{"type": "welcome", "seq": s.seq, "presence": []any{}, "missed": missed, "features": s.features})
	if missed {
		var gap []json.RawMessage
		for _, op := range s.ops {
			if opSeq(op) > lastSeq {
				gap = append(gap, op)
			}
		}
		if len(gap) > 0 {
			st.send(map[string]any{"type": "ops", "ops": gap, "seq": s.seq})
		}
	}
	s.streams[st] = struct{}{}
}

func (s *Server) broadcast(ops []json.RawMessage, seq int64) {
	s.mu.Lock()
	open := make([]*stream, 0, len(s.streams))
	for st := range s.streams {
		open = append(open, st)
	}
	s.mu.Unlock()
	for _, st := range open {
		st.send(map[string]any{"type": "ops", "ops": ops, "seq": seq})
	}
}

// --- helpers ------------------------------------------------------------------------

const writeTimeout = 5 * time.Second

func (s *Server) authorized(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		s.mu.Lock()
		ok := s.access[token]
		s.mu.Unlock()
		if !ok {
			writeError(w, http.StatusUnauthorized, "unauthorized", "invalid access token")
			return
		}
		next(w, r)
	}
}

func (s *Server) newRefreshLocked() string {
	s.next++
	token := fmt.Sprintf("rt-%d", s.next)
	s.refresh[token] = true
	return token
}

func (s *Server) user() map[string]any {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.userLocked()
}

func (s *Server) userLocked() map[string]any {
	id := s.userID
	if id == "" {
		id = UserID
	}
	return map[string]any{"id": id, "email": id + "@example.test", "name": id,
		"initials": "U1", "title": nil, "avatarUrl": nil}
}

func codeFor(status int) string {
	switch status {
	case http.StatusBadRequest:
		return "bad_request"
	case http.StatusUnauthorized:
		return "unauthorized"
	case http.StatusForbidden:
		return "forbidden"
	case http.StatusNotFound:
		return "not_found"
	case http.StatusConflict:
		return "conflict"
	case http.StatusTooManyRequests:
		return "rate_limited"
	default:
		return "internal"
	}
}

func opID(op json.RawMessage) string {
	var head struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(op, &head)
	return head.ID
}

func opSeq(op json.RawMessage) int64 {
	var head struct {
		Seq int64 `json:"seq"`
	}
	_ = json.Unmarshal(op, &head)
	return head.Seq
}

// stamp adds the server-assigned fields to an accepted op.
func stamp(op json.RawMessage, seq int64, clientID string) json.RawMessage {
	var fields map[string]any
	if err := json.Unmarshal(op, &fields); err != nil {
		fields = map[string]any{}
	}
	fields["seq"] = seq
	fields["clientId"] = clientID
	fields["actorId"] = UserID
	fields["actorKind"] = "user"
	out, _ := json.Marshal(fields)
	return out
}

func contains(list []string, v string) bool {
	for _, item := range list {
		if item == v {
			return true
		}
	}
	return false
}

func nonNil(ops []json.RawMessage) []json.RawMessage {
	if ops == nil {
		return []json.RawMessage{}
	}
	return ops
}

func nonBlocking(ch chan json.RawMessage, v json.RawMessage) {
	select {
	case ch <- v:
	default:
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}
