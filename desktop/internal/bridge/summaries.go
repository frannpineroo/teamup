package bridge

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
)

// Summaries returns GET /v1/workspaces/{id}/summaries and stores the body. When the server
// cannot be reached (request error, 5xx, timeout) it returns the stored body instead; a 4xx
// is returned as is, so a workspace the user lost access to never serves its cache.
func (b *Bridge) Summaries(workspaceID string) (json.RawMessage, error) {
	if workspaceID == "" {
		return nil, &Error{Code: "bad_request", Message: "workspace id is required"}
	}
	ctx, cancel := context.WithTimeout(context.Background(), callTimeout)
	defer cancel()
	var out json.RawMessage
	err := b.auth.Do(ctx, http.MethodGet, "/v1/workspaces/"+url.PathEscape(workspaceID)+"/summaries", nil, &out)
	if err == nil {
		_ = b.store.SaveSummaries(ctx, workspaceID, out)
		return out, nil
	}
	var he *auth.HTTPError
	if errors.As(err, &he) && he.Status < 500 {
		return nil, toError(err)
	}
	if errors.Is(err, auth.ErrSignedOut) {
		return nil, toError(err)
	}
	if cached, found, cerr := b.store.Summaries(context.Background(), workspaceID); cerr == nil && found {
		return cached, nil
	}
	return nil, toError(err)
}
