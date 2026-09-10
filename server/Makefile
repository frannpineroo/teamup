.PHONY: migrate-up migrate-down migrate-status migrate-create server

DATABASE_URL ?= postgres://postgres:postgres@localhost:5432/teamup?sslmode=disable

migrate-up:
	goose -dir migrations postgres "$(DATABASE_URL)" up

migrate-down:
	goose -dir migrations postgres "$(DATABASE_URL)" down

migrate-status:
	goose -dir migrations postgres "$(DATABASE_URL)" status

migrate-create:
	@read -p "Migration name: " name; \
	goose -dir migrations create $$name sql

server:
	go run cmd/server/main.go
