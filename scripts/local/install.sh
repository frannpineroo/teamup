#!/usr/bin/env bash
# Installs teamup for daily use on this Mac, apart from development:
#   - /Applications/teamup.app, talking to http://127.0.0.1:8787 with its data in
#     <UserConfigDir>/teamup-local;
#   - a server on 127.0.0.1:8787 against the teamup_local database, started at login by launchd;
#   - a daily pg_dump of teamup_local into ~/Documents/teamup-backups (last 14 kept).
# Run it again to update to the current code; migrations apply, nothing is deleted.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
app="/Applications/teamup.app"
support="$HOME/Library/Application Support/teamup-local-server"
logs="$HOME/Library/Logs/teamup-local"
agents="$HOME/Library/LaunchAgents"
server_label="dev.teamup.local.server"
backup_label="dev.teamup.local.backup"
port=8787
uid="$(id -u)"

[ -f "$root/.env" ] || { echo "missing $root/.env (see AGENTS.md)" >&2; exit 1; }
if pgrep -f "$app/Contents/MacOS/teamup" >/dev/null; then
  echo "quit teamup.app first" >&2
  exit 1
fi

echo "== database"
(cd "$root" && docker compose up -d --wait)
if ! docker exec teamup-pg psql -U teamup -d teamup -tAc \
  "SELECT 1 FROM pg_database WHERE datname = 'teamup_local'" | grep -q 1; then
  docker exec teamup-pg createdb -U teamup teamup_local
  echo "created database teamup_local"
fi

echo "== server"
mkdir -p "$support" "$logs" "$agents"
(cd "$root/server" && go build -o "$support/teamup-server.new" ./cmd/server)
mv "$support/teamup-server.new" "$support/teamup-server"
for f in run-server.sh backup.sh; do
  sed "s#@ROOT@#$root#g" "$root/scripts/local/$f" >"$support/$f"
  chmod 0700 "$support/$f"
done

echo "== app"
"$root/desktop/scripts/build-frontend.sh"
stage="$(mktemp -d)/teamup.app"
mkdir -p "$stage/Contents/MacOS"
(cd "$root/desktop" && go build \
  -ldflags "-X main.defaultServerURL=http://127.0.0.1:$port -X main.dataDirName=teamup-local" \
  -o "$stage/Contents/MacOS/teamup" ./cmd/teamup)
# macOS may need an icon to list the app under Notifications.
mkdir -p "$stage/Contents/Resources"
icons="$(mktemp -d)"
iconset="$icons/teamup.iconset"
mkdir -p "$iconset"
qlmanage -t -s 1024 -o "$icons" "$root/frontend/public/favicon.svg" >/dev/null
for size in 16 32 128 256 512; do
  sips -z "$size" "$size" "$icons/favicon.svg.png" --out "$iconset/icon_${size}x${size}.png" >/dev/null
  double=$((size * 2))
  sips -z "$double" "$double" "$icons/favicon.svg.png" --out "$iconset/icon_${size}x${size}@2x.png" >/dev/null
done
iconutil -c icns -o "$stage/Contents/Resources/teamup.icns" "$iconset"
cat >"$stage/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>teamup</string>
  <key>CFBundleDisplayName</key><string>teamup</string>
  <key>CFBundleIdentifier</key><string>dev.teamup.local</string>
  <key>CFBundleExecutable</key><string>teamup</string>
  <key>CFBundleIconFile</key><string>teamup</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>$(git -C "$root" rev-parse --short HEAD)</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
EOF
rm -rf "$app"
mv "$stage" "$app"
codesign --force --deep --sign - "$app"

echo "== launch agents"
path="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cat >"$agents/$server_label.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$server_label</string>
  <key>ProgramArguments</key><array><string>$support/run-server.sh</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$path</string></dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$logs/server.log</string>
  <key>StandardErrorPath</key><string>$logs/server.log</string>
</dict>
</plist>
EOF
cat >"$agents/$backup_label.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$backup_label</string>
  <key>ProgramArguments</key><array><string>$support/backup.sh</string></array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>$path</string></dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>12</integer><key>Minute</key><integer>30</integer></dict>
  <key>StandardOutPath</key><string>$logs/backup.log</string>
  <key>StandardErrorPath</key><string>$logs/backup.log</string>
</dict>
</plist>
EOF
for label in "$server_label" "$backup_label"; do
  launchctl bootout "gui/$uid/$label" 2>/dev/null || true
  # bootout returns before the job is gone; bootstrapping too early fails with I/O error 5.
  for _ in $(seq 1 20); do
    launchctl print "gui/$uid/$label" >/dev/null 2>&1 || break
    sleep 0.5
  done
  launchctl bootstrap "gui/$uid" "$agents/$label.plist"
done

echo "== waiting for the server"
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:$port/health" >/dev/null 2>&1; then
    echo "teamup installed: open /Applications/teamup.app"
    echo "sign-in codes arrive at http://127.0.0.1:8025; server log: $logs/server.log"
    exit 0
  fi
  sleep 1
done
echo "server did not answer on :$port, see $logs/server.log" >&2
exit 1
