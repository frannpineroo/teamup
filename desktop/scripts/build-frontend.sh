#!/usr/bin/env bash
# Builds the frontend and copies it into the desktop app's embed target.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
target="$root/desktop/cmd/teamup/dist"

(cd "$root/frontend" && npm run build)

find "$target" -mindepth 1 ! -name .gitkeep -exec rm -rf {} +
cp -R "$root/frontend/dist/." "$target/"
echo "frontend copied to $target"
