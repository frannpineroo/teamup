package bridge

import (
	"encoding/json"
	"errors"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
)

// Error is what the frontend receives as the call error's cause (Wails marshals errors
// that implement json.Marshaler). Code is one of the api.md error codes.
type Error struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

func (e *Error) Error() string { return e.Code + ": " + e.Message }

func (e *Error) MarshalJSON() ([]byte, error) {
	type plain Error
	return json.Marshal((*plain)(e))
}

// toError maps any failure onto an api.md code. Server errors keep their code and
// message; local failures become a generic "internal error" so paths and driver
// details never reach the page.
func toError(err error) error {
	if err == nil {
		return nil
	}
	var be *Error
	if errors.As(err, &be) {
		return be
	}
	var he *auth.HTTPError
	if errors.As(err, &he) {
		return &Error{Code: he.Code, Message: he.Message}
	}
	if errors.Is(err, auth.ErrSignedOut) {
		return &Error{Code: "unauthorized", Message: "signed out"}
	}
	return &Error{Code: "internal", Message: "internal error"}
}
