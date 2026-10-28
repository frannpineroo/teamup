#!/usr/bin/env bash
# Started daily by launchd (installed copy). Dumps teamup_local into ~/Documents/teamup-backups
# and keeps the newest 14 dumps.
set -euo pipefail

dest="$HOME/Documents/teamup-backups"
mkdir -p "$dest"
file="$dest/teamup_local-$(date +%Y-%m-%d-%H%M).dump"

docker exec teamup-pg pg_dump -U teamup -Fc teamup_local >"$file.part"
if [ ! -s "$file.part" ]; then
  rm -f "$file.part"
  echo "$(date) empty dump, nothing kept" >&2
  exit 1
fi
mv "$file.part" "$file"
echo "$(date) saved $file"

ls -1t "$dest"/teamup_local-*.dump | tail -n +15 | while read -r old; do rm -f "$old"; done
