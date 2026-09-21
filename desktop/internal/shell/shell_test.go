package shell_test

import (
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/shell"
)

func serve(h http.Handler, path string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	return rec
}

func TestIndexGetsShimBeforeAppScript(t *testing.T) {
	next := http.FileServerFS(fstest.MapFS{"index.html": {Data: []byte(
		`<html><head><script type="module" src="/assets/app.js"></script></head></html>`)}})
	for _, path := range []string{"/", "/index.html"} {
		rec := serve(shell.Handler(next), path)
		body := rec.Body.String()
		shim := strings.Index(body, `src="/teamup-bridge.js"`)
		app := strings.Index(body, `src="/assets/app.js"`)
		if rec.Code != http.StatusOK || shim < 0 || shim > app {
			t.Fatalf("%s: shim not before app script (%d):\n%s", path, rec.Code, body)
		}
		if strings.Count(body, "teamup-bridge.js") != 1 {
			t.Fatalf("%s: shim injected more than once", path)
		}
	}
}

func TestOtherAssetsPassThrough(t *testing.T) {
	next := http.FileServerFS(fstest.MapFS{"assets/app.js": {Data: []byte(`console.log("app")`)}})
	rec := serve(shell.Handler(next), "/assets/app.js")
	if rec.Body.String() != `console.log("app")` {
		t.Fatalf("asset = %q", rec.Body.String())
	}
}

func TestShimListsEveryMethod(t *testing.T) {
	rec := serve(shell.Handler(http.NotFoundHandler()), "/teamup-bridge.js")
	if ct := rec.Header().Get("Content-Type"); !strings.Contains(ct, "javascript") {
		t.Fatalf("content type %q", ct)
	}
	body := rec.Body.String()
	for _, m := range shell.Methods {
		if !strings.Contains(body, `"`+m+`"`) {
			t.Fatalf("shim missing %s", m)
		}
	}
	for _, want := range []string{`from "/wails/runtime.js"`, "window.teamup", "window.wails", shell.BridgeFQN} {
		if !strings.Contains(body, want) {
			t.Fatalf("shim missing %q:\n%s", want, body)
		}
	}
}

func TestMethodsMatchBridge(t *testing.T) {
	ty := reflect.TypeOf(&bridge.Bridge{})
	if ty.NumMethod() != len(shell.Methods) {
		t.Fatalf("bridge has %d methods, shim lists %d", ty.NumMethod(), len(shell.Methods))
	}
	for _, m := range shell.Methods {
		if _, ok := ty.MethodByName(m); !ok {
			t.Fatalf("shim lists %s, bridge lacks it", m)
		}
	}
}

func TestBridgeFQNMatchesPackage(t *testing.T) {
	ty := reflect.TypeOf(bridge.Bridge{})
	if got := ty.PkgPath() + "." + ty.Name() + "."; got != shell.BridgeFQN {
		t.Fatalf("fqn %q, want %q", shell.BridgeFQN, got)
	}
}
