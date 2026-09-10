package main

import (
	"context"
	"database/sql"
	"os"

	_ "github.com/lib/pq"
	"github.com/frannpineroo/monedapp/server/internal/config"
	"github.com/frannpineroo/monedapp/server/internal/seed"
	"github.com/rs/zerolog"
	"github.com/rs/zerolog/log"
)

func main() {
	zerolog.TimeFieldFormat = zerolog.TimeFormatUnix
	log.Logger = log.Output(zerolog.ConsoleWriter{Out: os.Stderr})
	
	cfg := config.Load()
	
	if cfg.DatabaseURL == "" {
		log.Fatal().Msg("DATABASE_URL is required")
	}
	
	conn, err := sql.Open("postgres", cfg.DatabaseURL)
	if err != nil {
		log.Fatal().Err(err).Msg("Failed to connect to database")
	}
	defer conn.Close()
	
	if err := conn.Ping(); err != nil {
		log.Fatal().Err(err).Msg("Failed to ping database")
	}
	
	ctx := context.Background()
	if err := seed.Run(ctx, conn); err != nil {
		log.Fatal().Err(err).Msg("Seed failed")
	}
	
	log.Info().Msg("Seed completed successfully")
}
