#!/usr/bin/env bash
# One step to try Mini: build if needed, start the demo portal, open the desktop app.
# Closing the Mini window also stops the demo portal.
#
#   scripts/run-demo.sh          (or double-click "Run Mini.command" in Finder)
set -euo pipefail
cd "$(dirname "$0")/.."

bin=target/release/mini
if [ ! -x "$bin" ]; then
  echo "==> First run: building Mini (a few minutes)"
  scripts/build.sh
fi

data="$HOME/mini-demo-portal"
mkdir -p "$data"
accounts="$data/demo-accounts.txt"

"$bin" portal --data "$data" --listen 127.0.0.1:7420 --seed-demo > "$data/portal.log" 2>&1 &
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
echo "Demo portal: http://127.0.0.1:7420"
if [ -f "$accounts" ]; then cat "$accounts"; echo "(saved in $accounts)"; fi
echo
echo "In Mini: Settings > Accounts > Connect a portal > http://127.0.0.1:7420, then admin@acme.test and its password."
echo "==> Opening Mini"
"$bin"
