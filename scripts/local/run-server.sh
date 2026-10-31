#!/usr/bin/env bash
# Started by launchd (installed copy). Runs the daily-use server on 127.0.0.1:8787 against the
# teamup_local database, with the rest of the configuration from the repo's .env.
set -euo pipefail

dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
set -a
# shellcheck disable=SC1091
source "@ROOT@/.env"
set +a

local_url="$(printf '%s' "$TEAMUP_DB_URL" | sed -E 's#/teamup([?]|$)#/teamup_local\1#')"
if [ "$local_url" = "$TEAMUP_DB_URL" ]; then
  echo "TEAMUP_DB_URL does not end in database 'teamup'; refusing to guess" >&2
  exit 1
fi
export TEAMUP_DB_URL="$local_url"
export TEAMUP_ADDR="127.0.0.1:8787"
# The OAuth apps registered for development call back to localhost:8787, so the installed
# copy owns that address and development runs on :8788.
export TEAMUP_PUBLIC_URL="http://localhost:8787"

# Docker Desktop may still be starting after login.
for _ in $(seq 1 120); do
  nc -z 127.0.0.1 5433 2>/dev/null && break
  sleep 1
done

exec "$dir/teamup-server"
