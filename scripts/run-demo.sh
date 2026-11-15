#!/usr/bin/env bash
# One step to try Mini: build if needed, start the demo portal, open the desktop app.
# Closing the Mini window also stops the demo portal.
#
#   scripts/run-demo.sh          (or double-click "Run Mini.command" in Finder)
set -euo pipefail
cd "$(dirname "$0")/.."

bin=target/release/mini
stamp=target/release/.mini-built-from
# Rebuild when there is no binary yet, or when the code changed since it was built (an update arrived).
current=$(git rev-parse HEAD 2>/dev/null || echo unknown)-$( { git status --porcelain 2>/dev/null; git diff HEAD 2>/dev/null; } | shasum -a 256 | cut -c1-12 )
if [ ! -x "$bin" ] || [ "$(cat "$stamp" 2>/dev/null)" != "$current" ]; then
  if [ -x "$bin" ]; then echo "==> Mini was updated: rebuilding (a minute or two)"; else echo "==> First run: building Mini (a few minutes)"; fi
  scripts/build.sh
  echo "$current" > "$stamp"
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
echo "==> Opening Mini"
"$bin" "$@"
