// Package auth signs the desktop in against the teamup server (PKCE with a loopback
// redirect, shared/api.md "Authentication") and keeps its tokens: the refresh token in the
// OS keychain, the access token in memory only.
package auth

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
)

// ErrSignedOut means there is no usable session: no stored refresh token, or the server
// refused it. The user has to sign in again.
var ErrSignedOut = errors.New("auth: signed out")

// ErrNoToken is what Keychain.Get returns when nothing is stored.
var ErrNoToken = errors.New("auth: no stored token")

// HTTPError is a non-2xx answer from the server, with the api.md error code.
type HTTPError struct {
	Status  int
	Code    string
	Message string
}

func (e *HTTPError) Error() string {
	return fmt.Sprintf("server answered %d %s: %s", e.Status, e.Code, e.Message)
}

// readError turns a non-2xx response into an *HTTPError. A body that is not the api.md
// error shape falls back to code "internal".
func readError(resp *http.Response) error {
	var body struct {
		Error struct {
			Code    string `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	if err := json.Unmarshal(raw, &body); err != nil || body.Error.Code == "" {
		return &HTTPError{Status: resp.StatusCode, Code: "internal", Message: http.StatusText(resp.StatusCode)}
	}
	return &HTTPError{Status: resp.StatusCode, Code: body.Error.Code, Message: body.Error.Message}
}
