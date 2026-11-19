// Command server runs the teamup API.
//
// With TEAMUP_DB_URL unset it runs against the in-memory store, which starts empty. With TEAMUP_DB_URL set it applies pending
// migrations on start and serves from Postgres. Configuration is documented in
// .env.example.
package main

import (
	"context"
	"database/sql"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"

	"github.com/frannpineroo/teamup/server/internal/api"
	"github.com/frannpineroo/teamup/server/internal/auth"
	"github.com/frannpineroo/teamup/server/internal/config"
	"github.com/frannpineroo/teamup/server/internal/crypto"
	"github.com/frannpineroo/teamup/server/internal/domain"
	"github.com/frannpineroo/teamup/server/internal/mail"
	"github.com/frannpineroo/teamup/server/internal/store"
	"github.com/frannpineroo/teamup/server/internal/store/memstore"
	"github.com/frannpineroo/teamup/server/internal/store/pgstore"
	"github.com/frannpineroo/teamup/server/internal/summaries"
	"github.com/frannpineroo/teamup/server/internal/ws"
	"github.com/frannpineroo/teamup/server/migrations"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	if err := run(log); err != nil {
		log.Error("server stopped", "err", err)
		os.Exit(1)
	}
}

func run(log *slog.Logger) error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	cfg.LogWarnings(log)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	st, closeStore, err := openStore(ctx, cfg, log)
	if err != nil {
		return err
	}
	defer closeStore()

	cipher, err := crypto.NewCipher(cfg.EncryptionKey)
	if err != nil {
		return err
	}
	hub := ws.New(st)
	sum := startSummaries(ctx, cfg, st, hub, log)
	hub.Features = ws.Features{Summaries: sum.enabled, SummarySendCode: sum.enabled && cfg.LLM.SendCode}
	srv, err := api.New(api.Deps{
		Config:    cfg,
		Store:     st,
		Tokens:    auth.NewTokenIssuer(cfg.JWTSecret),
		Cipher:    cipher,
		Providers: api.ProvidersFromConfig(cfg),
		Logger:    log,
		Mailer:    mail.New(cfg.SMTP, log),
		OnApplied: sum.onApplied,
		Hub:       hub,

		SummariesEnabled: sum.enabled,
		OnSummariesRead:  sum.onRead,
	})
	if err != nil {
		return err
	}

	httpServer := &http.Server{
		Addr:              cfg.Addr,
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       0,
		WriteTimeout:      0,
		IdleTimeout:       120 * time.Second,
	}
	errc := make(chan error, 1)
	go func() {
		log.Info("listening", "addr", cfg.Addr, "memstore", cfg.UsingMemStore())
		errc <- httpServer.ListenAndServe()
	}()

	select {
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
		return nil
	case <-ctx.Done():
	}
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return httpServer.Shutdown(shutdownCtx)
}

// summaryMaxWait bounds how long a busy summary waits for its debounce.
const summaryMaxWait = 2 * time.Minute

// summariesWiring is what startSummaries hands back to main.
type summariesWiring struct {
	enabled   bool
	onApplied func(string, []domain.Op)
	onRead    func(string)
}

// startSummaries runs the summary scheduler when TEAMUP_LLM_PROVIDER names a known
// provider and wires its saves and stale marks to live summary frames on hub; otherwise
// summaries stay disabled, nothing is wired and no frames are sent.
func startSummaries(ctx context.Context, cfg *config.Config, st store.Store, hub *ws.Hub, log *slog.Logger) summariesWiring {
	var provider summaries.Summarizer
	switch cfg.LLM.Provider {
	case "":
		return summariesWiring{}
	case "fake":
		provider = summaries.NewFake()
	case "anthropic":
		provider = summaries.NewAnthropic(cfg.LLM.APIKey, cfg.LLM.Model)
	default:
		log.Warn("summaries disabled: unknown TEAMUP_LLM_PROVIDER", "provider", cfg.LLM.Provider)
		return summariesWiring{}
	}
	svc := summaries.NewService(summaries.Deps{Store: st, Provider: provider, SendCode: cfg.LLM.SendCode, Log: log,
		OnSaved: func(workspaceID string, s domain.Summary) {
			hub.BroadcastFrame(workspaceID, api.SummaryFrame(s))
		}})
	sched := summaries.NewScheduler(svc, st, summaries.SystemClock, cfg.SummaryDebounce, summaryMaxWait)
	sched.OnStale = func(workspaceID string, keys []store.SummaryKey) {
		for _, k := range keys {
			frame := domain.Summary{Scope: k.Scope, SubjectID: k.SubjectID, Status: domain.SummaryStale}
			if cur, err := st.GetSummary(ctx, workspaceID, k); err == nil {
				frame.GeneratedAt = cur.GeneratedAt
			}
			hub.BroadcastFrame(workspaceID, api.SummaryFrame(frame))
		}
	}
	go func() { _ = sched.Run(ctx) }()
	log.Info("summaries enabled", "provider", cfg.LLM.Provider)
	return summariesWiring{enabled: true, onApplied: sched.Notify, onRead: sched.Backfill}
}

func openStore(ctx context.Context, cfg *config.Config, log *slog.Logger) (store.Store, func(), error) {
	if cfg.UsingMemStore() {
		return memstore.New(), func() {}, nil
	}

	db, err := sql.Open("pgx", cfg.DatabaseURL)
	if err != nil {
		return nil, nil, err
	}
	applied, err := migrations.Up(ctx, db)
	_ = db.Close()
	if err != nil {
		return nil, nil, err
	}
	log.Info("migrations up to date", "applied", applied)

	pg, err := pgstore.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return nil, nil, err
	}
	return pg, func() { _ = pg.Close() }, nil
}
