// Command teamup is the desktop app: a Wails window around the React frontend, with the
// bridge bound as window.teamup. Build the frontend into ./dist first:
// desktop/scripts/build-frontend.sh.
package main

import (
	"context"
	"embed"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"sync/atomic"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"github.com/wailsapp/wails/v3/pkg/services/notifications"

	"github.com/frannpineroo/teamup/desktop/internal/auth"
	"github.com/frannpineroo/teamup/desktop/internal/bridge"
	"github.com/frannpineroo/teamup/desktop/internal/localstore"
	"github.com/frannpineroo/teamup/desktop/internal/notify"
	"github.com/frannpineroo/teamup/desktop/internal/shell"
)

//go:embed all:dist
var dist embed.FS

// Set with -ldflags "-X main.…" by scripts/local/install.sh, so the installed app talks to
// its own server and keeps its data apart from the development build.
var (
	defaultServerURL = "http://localhost:8788"
	dataDirName      = "teamup"
)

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
	dataDir := filepath.Join(configDir, dataDirName)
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
	br.ContextDir = filepath.Join(dataDir, "context")
	br.AssignmentInterval = time.Minute
	bridge.SweepContext(br.ContextDir) // prompts left by a quit or a crash

	services := []application.Service{application.NewService(br)}
	// The notifications service fails the app's start outside a bundle: no go run.
	var notifier *notifications.NotificationService
	if exe, err := os.Executable(); err == nil && notify.InBundle(exe) {
		notifier, br.Notifier = notify.New()
		services = append(services, application.NewService(notifier))
	}

	// confirmQuit is assigned once app exists; ShouldQuit and the window hook call it.
	var confirmQuit func() bool
	app := application.New(application.Options{
		Name:        "teamup",
		Description: "teamup desktop",
		Services:    services,
		Assets:      application.AssetOptions{Handler: shell.Handler(application.BundledAssetFileServer(assets))},
		Mac:         application.MacOptions{ApplicationShouldTerminateAfterLastWindowClosed: true},
		ShouldQuit:  func() bool { return confirmQuit() },
		OnShutdown: func() {
			br.Terminals.CloseAll()
			bridge.SweepContext(br.ContextDir)
		},
	})
	app.Menu.Set(appMenu())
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

	var quitting atomic.Bool
	// confirmQuit asks before ending terminals that are running a program. It returns true
	// when nothing is running; otherwise it shows the dialog and returns false, and the
	// dialog's Quit button closes every terminal and quits.
	confirmQuit = func() bool {
		if quitting.Load() {
			return true
		}
		active := 0
		for _, t := range br.TerminalList() {
			if t.Active {
				active++
			}
		}
		if active == 0 {
			return true
		}
		msg := fmt.Sprintf("%d terminals are still running. Quit anyway?", active)
		if active == 1 {
			msg = "1 terminal is still running. Quit anyway?"
		}
		d := app.Dialog.Question().SetTitle("teamup").SetMessage(msg)
		d.AddButton("Quit").OnClick(func() {
			quitting.Store(true)
			br.Terminals.CloseAll()
			app.Quit()
		})
		cancel := d.AddButton("Cancel")
		d.SetDefaultButton(cancel)
		d.SetCancelButton(cancel)
		d.Show()
		return false
	}

	win := app.Window.NewWithOptions(application.WebviewWindowOptions{
		Title:  "teamup",
		Width:  1280,
		Height: 800,
		// Rail, both panes at their minimum and 420px of content: 936px.
		MinWidth:  960,
		MinHeight: 600,
		URL:       "/",
		Mac: application.MacWindow{
			TitleBar:                application.MacTitleBarHiddenInset,
			InvisibleTitleBarHeight: 52,
			Backdrop:                application.MacBackdropNormal,
		},
	})
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		if !confirmQuit() {
			e.Cancel()
		}
	})
	if notifier != nil {
		notifier.OnNotificationResponse(func(result notifications.NotificationResult) {
			target, ok := notify.TargetFromResponse(result.Response)
			if result.Error != nil || !ok {
				return
			}
			application.InvokeSync(func() {
				win.Show()
				win.UnMinimise()
				win.Focus()
			})
			app.Event.Emit("notification:open", target)
		})
		app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
			go func() {
				if _, err := notifier.RequestNotificationAuthorization(); err != nil {
					log.Printf("notifications: %v", err)
				}
				// Diagnostic, see AGENTS.md: open -a teamup --env TEAMUP_NOTIFY_TEST=1
				if os.Getenv("TEAMUP_NOTIFY_TEST") == "1" {
					if err := br.Notifier.Send("teamup", "Notifications work", notify.Target{Kind: "terminal"}); err != nil {
						log.Printf("notifications: %v", err)
					}
				}
			}()
		})
	}
	return app.Run()
}
