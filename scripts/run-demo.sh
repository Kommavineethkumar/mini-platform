#!/usr/bin/env bash
# One step to try Mini: build if needed, start the demo portal, open the desktop app.
# Closing the Mini window also stops the demo portal.
#
#   scripts/run-demo.sh          (or double-click "Run Mini Platform.command" in Finder)
set -euo pipefail
cd "$(dirname "$0")/.."

# Finder launches may not have Homebrew or nvm on PATH (as in build.sh).
if ! command -v node >/dev/null 2>&1; then
  paths=("$HOME"/.nvm/versions/node/*/bin /usr/local/bin /opt/homebrew/bin)
  for ((i=${#paths[@]}-1; i>=0; i--)); do
    if [ -x "${paths[i]}/node" ]; then export PATH="${paths[i]}:$PATH"; break; fi
  done
fi
bin=${CARGO_TARGET_DIR:-target}/release/mini
stamp=${CARGO_TARGET_DIR:-target}/release/.mini-built-from
local_signing_current() {
  [ "$(uname -s)" != Darwin ] || node tools/local-sign.mjs "$bin"
}
# Hash inputs before building: an edit during the build must invalidate the next launch.
current=$(node scripts/build-fingerprint.mjs)
if [ ! -x "$bin" ] || [ "$(cat "$stamp" 2>/dev/null)" != "$current" ] ||
   ! local_signing_current; then
  scripts/build.sh
  if [ ! -x "$bin" ] || ! local_signing_current; then
    echo "Mini's rebuilt executable does not match the local signing configuration." >&2
    exit 1
  fi
  echo "$current" > "$stamp"
fi

app=
if [ "$(uname -s)" = Darwin ]; then
  app="/Applications/Mini Platform.app"
  stage=$(mktemp -d /Applications/.mini-platform.XXXXXXXX)
  cleanup_stage() {
    if [ -e "$stage/previous.app" ] && [ ! -e "$app" ]; then
      mv "$stage/previous.app" "$app" || return 1
    fi
    rm -rf "$stage"
  }
  trap cleanup_stage EXIT
  scripts/package-macos.sh --local-app --binary "$bin" --out "$stage"
  node tools/local-sign.mjs "$stage/Mini Platform.app/Contents/MacOS/mini"

  # Quit only the desktop launch from this checkout or our installed app.
  # Portal, terminal hosts and other Mini builds must not receive the signal.
  if [ -e "$app" ]; then
    case "$(plutil -extract CFBundleIdentifier raw "$app/Contents/Info.plist")" in
      dev.mini.Mini|dev.mini.Mini.local.v2) ;;
      *) echo "Another application occupies $app" >&2; exit 1 ;;
    esac
  fi
  release=$(cd "$(dirname "$bin")" && pwd)/mini
  for pid in $(pgrep -x mini || true); do
    command_line=$(ps -ww -p "$pid" -o command=) || continue
    case "$command_line" in
      "$app/Contents/MacOS/mini"|"$app/Contents/MacOS/mini --"*|"$release"|"$release --"*) ;;
      "$bin"|"$bin --"*) lsof -a -p "$pid" -d cwd -Fn | grep -Fxq "n$PWD" || continue ;;
      *) continue ;;
    esac
    echo "==> Closing Mini Platform ($pid)"
    kill -TERM "$pid" || continue
    for _ in {1..100}; do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
    if kill -0 "$pid" 2>/dev/null; then
      echo "Mini Platform is still closing. Keeping the installed app." >&2
      exit 1
    fi
  done

  if [ -e "$app" ]; then mv "$app" "$stage/previous.app"; fi
  mv "$stage/Mini Platform.app" "$app"
  cleanup_stage
  trap - EXIT
fi

data="$HOME/mini-demo-portal"
mkdir -p "$data"
accounts="$data/demo-accounts.txt"

# Listen on all interfaces so other devices on the local network can connect.
# Set MINI_DEMO_LISTEN=127.0.0.1:7420 to keep it local-only.
listen="${MINI_DEMO_LISTEN:-0.0.0.0:7420}"
port="${listen##*:}"
lan_ip=$(ipconfig getifaddr en0 2>/dev/null || hostname -I 2>/dev/null | awk '{print $1}' || true)

"$bin" portal --data "$data" --listen "$listen" --seed-demo > "$data/portal.log" 2>&1 &
portal_pid=$!
trap 'kill "$portal_pid" 2>/dev/null || true' EXIT

for _ in $(seq 1 50); do
  grep -q "Mini portal running" "$data/portal.log" 2>/dev/null && break
  if ! kill -0 "$portal_pid" 2>/dev/null; then echo "The demo portal did not start:"; cat "$data/portal.log"; exit 1; fi
  sleep 0.2
done

# Passwords are printed only when the demo accounts are first created: keep them.
if grep -q "acme.test" "$data/portal.log" && ! grep -q "unchanged" "$data/portal.log"; then
  grep -E "acme\.test|demo accounts" "$data/portal.log" > "$accounts"
fi
echo
echo "Demo portal: http://127.0.0.1:$port"
if [ -n "${lan_ip:-}" ]; then echo "On your local network: http://$lan_ip:$port"; fi
if [ -f "$accounts" ]; then cat "$accounts"; echo "(saved in $accounts)"; fi
echo
echo "In Mini: Settings > Accounts > Connect a portal > http://${lan_ip:-127.0.0.1}:$port, then admin@acme.test and its password."
if [[ " $* " == *" --dev "* ]]; then
  echo "Browser UI (shared with desktop): http://127.0.0.1:7410/"
fi
if [ -n "$app" ]; then
  echo "==> Opening $app"
  open -n -W "$app" --args "$@"
else
  echo "==> Opening Mini"
  "$bin" "$@"
fi
