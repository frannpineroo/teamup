// Package shell serves the frontend inside the Wails window and injects the bridge shim
// that turns the Wails runtime into the window.teamup API BridgeClient expects.
package shell

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"strconv"
)

const (
	shimPath = "/teamup-bridge.js"
	shimTag  = `<script type="module" src="` + shimPath + `"></script>`
)

// Handler serves assets from next and injects the bridge shim into index.html,
// immediately before its first script: module scripts run in document order, so
// window.teamup exists before the app picks its client.
func Handler(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case shimPath:
			w.Header().Set("Content-Type", "text/javascript; charset=utf-8")
			_, _ = w.Write(bridgeJS)
		case "/", "/index.html":
			serveIndex(w, r, next)
		default:
			next.ServeHTTP(w, r)
		}
	})
}

// serveIndex always asks next for "/": file servers answer /index.html with a redirect.
func serveIndex(w http.ResponseWriter, r *http.Request, next http.Handler) {
	root := r.Clone(r.Context())
	root.URL.Path = "/"
	root.URL.RawPath = ""
	rec := httptest.NewRecorder()
	next.ServeHTTP(rec, root)
	body := rec.Body.Bytes()
	if rec.Code == http.StatusOK {
		body = inject(body)
	}
	for k, v := range rec.Header() {
		if k != "Content-Length" {
			w.Header()[k] = v
		}
	}
	w.Header().Set("Content-Length", strconv.Itoa(len(body)))
	w.WriteHeader(rec.Code)
	_, _ = w.Write(body)
}

func inject(html []byte) []byte {
	if bytes.Contains(html, []byte(shimPath)) {
		return html
	}
	at := bytes.Index(html, []byte("<script"))
	if at < 0 {
		at = bytes.Index(html, []byte("</head>"))
	}
	if at < 0 {
		return append([]byte(shimTag), html...)
	}
	out := make([]byte, 0, len(html)+len(shimTag))
	out = append(out, html[:at]...)
	out = append(out, shimTag...)
	return append(out, html[at:]...)
}
