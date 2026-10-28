#!/usr/bin/env bash
# Restores a dump made by backup.sh into teamup_local. Quit teamup.app first.
# Usage: scripts/local/restore.sh ~/Documents/teamup-backups/teamup_local-YYYY-MM-DD-HHMM.dump
set -euo pipefail

dump="${1:?usage: restore.sh <dump file>}"
[ -s "$dump" ] || { echo "no such dump: $dump" >&2; exit 1; }
app="/Applications/teamup.app"
if pgrep -f "$app/Contents/MacOS/teamup" >/dev/null; then
  echo "quit teamup.app first" >&2
  exit 1
fi

label="dev.teamup.local.server"
plist="$HOME/Library/LaunchAgents/$label.plist"
uid="$(id -u)"
data="$HOME/Library/Application Support/teamup-local"

read -r -p "Replace everything in teamup_local with $dump? [y/N] " answer
[ "$answer" = "y" ] || exit 1

launchctl bootout "gui/$uid/$label" 2>/dev/null || true
# bootout returns before the job is gone; bootstrapping too early fails with I/O error 5.
for _ in $(seq 1 20); do
  launchctl print "gui/$uid/$label" >/dev/null 2>&1 || break
  sleep 0.5
done
docker exec -i teamup-pg pg_restore -U teamup -d teamup_local --clean --if-exists --no-owner <"$dump"

# The app's local copy is ahead of the restored server; set it aside so the app starts fresh
# from the server. Anything it had not sent yet stays in the .bak file.
if [ -f "$data/teamup.db" ]; then
  stamp="$(date +%Y%m%d-%H%M%S)"
  for f in "$data"/teamup.db*; do mv "$f" "$f.$stamp.bak"; done
  echo "local app data moved to $data/teamup.db*.$stamp.bak"
fi

launchctl bootstrap "gui/$uid" "$plist"
echo "restored; open teamup.app and sign in again"
