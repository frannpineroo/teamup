#!/usr/bin/env bash
# Release checks shared by CI and pre-push. Never sources the developer's .env.
set -euo pipefail
qa_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
qa_scope="${1:-all}"

check_go() {
  local qa_module="$1" qa_unformatted
  cd "$qa_root/$qa_module"
  qa_unformatted="$(gofmt -l .)"
  if [[ -n "$qa_unformatted" ]]; then
    printf 'Go files need formatting:\n%s\n' "$qa_unformatted" >&2
    return 1
  fi
  go vet ./...
  if [[ "$qa_module" == desktop ]]; then
    go test -race -count=1 -run '^TestQARelease' ./internal/agentsessions
  fi
  go test -race -count=1 ./...
}

case "$qa_scope" in
  frontend|desktop|server|all) ;;
  *) printf 'Usage: %s [frontend|desktop|server|all]\n' "$0" >&2; exit 2 ;;
esac

if [[ "$qa_scope" == frontend || "$qa_scope" == desktop || "$qa_scope" == all ]]; then
  cd "$qa_root/frontend"
  npm ci
  if [[ "$qa_scope" != desktop ]]; then
    npm run build
    npm run lint
    npm run test:qa
    npm test -- --run
  fi
fi
if [[ "$qa_scope" == desktop || "$qa_scope" == all ]]; then
  cd "$qa_root"
  desktop/scripts/build-frontend.sh
  check_go desktop
fi
if [[ "$qa_scope" == server || "$qa_scope" == all ]]; then
  check_go server
fi
