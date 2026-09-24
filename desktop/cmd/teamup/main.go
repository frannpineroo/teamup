// Command teamup is the desktop app: a Wails window around the React frontend, with the
// bridge bound as window.teamup. Build the frontend into ./dist first:
// desktop/scripts/build-frontend.sh.
package main

import (
	"context"
	"embed"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/shell"
)

//go:embed all:dist
var dist embed.FS

const defaultServerURL = "http://localhost:8787"

// emitter adapts the Wails event manager to syncsvc.Emitter.
type emitter struct{ app *application.App }

func (e emitter) Emit(name string, data any) { e.app.Event.Emit(name, data) }

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	serverURL := os.Getenv("TEAMUP_SERVER_URL")
	if serverURL == "" {
		serverURL = defaultServerURL
	}

	configDir, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	dataDir := filepath.Join(configDir, "teamup")
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	store, err := localstore.OpenSQLite(filepath.Join(dataDir, "teamup.db"))
	if err != nil {
		return err
	}
	defer store.Close()

	device, err := store.Device(context.Background())
	if err != nil {
		return err
	}

	assets, err := fs.Sub(dist, "dist")
	if err != nil {
		return err
	}

	client := &auth.Client{
		BaseURL:    serverURL,
		HTTP:       &http.Client{Timeout: 30 * time.Second},
		Keychain:   auth.NewOSKeychain(serverURL),
		DeviceID:   device.ID,
		DeviceName: device.Name,
	}
	em := &emitter{}
	br := bridge.New(client, store, serverURL, em)

	app := application.New(application.Options{
		Name:        "teamup",
		Description: "teamup desktop",
		Services:    []application.Service{application.NewService(br)},
		Assets:      application.AssetOptions{Handler: shell.Handler(application.BundledAssetFileServer(assets))},
		Mac:         application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
	})
	em.app = app
	br.PickFolder = func() (string, error) {
		return app.Dialog.OpenFile().
			CanChooseFiles(false).
			CanChooseDirectories(true).
			CanCreateDirectories(true).
			SetTitle("Choose a folder").
			PromptForSingleSelection()
	}
	client.OpenBrowser = app.Browser.OpenURL

	app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "teamup",
		Width:  1280,
		Height: 800,
		URL:    "/",
	})
	return app.Run()
}
