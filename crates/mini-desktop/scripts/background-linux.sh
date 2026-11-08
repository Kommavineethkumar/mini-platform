#!/usr/bin/env bash
# Background Mini (AK20) under Xvfb on Linux: close the last window with "Keep Mini running" on, then off.
#
#   on : the process stays, and a routine (a stand-in worker) fires once with no window open (waits for the next minute tick, up to ~90 s)
#   off: Mini quits by itself within seconds of the close
#   service (AK11): a service from outside Mini is inert until turned on, its `startup` trigger fires once, and after the last window
#       closes the app's own event wakes it again: it runs with no window open (a few seconds, no minute tick to wait for)
#
# Needs xvfb-run and dbus-run-session. The session bus has no StatusNotifierWatcher (no desktop), so MINI_TRAY_HOST=assume makes Mini
# create its icon anyway; what this proves is the process lifetime, not that a panel drew the icon (see the README's manual checks).
# Usage: crates/mini-desktop/scripts/background-linux.sh [output-dir]
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
out="${1:-$(mktemp -d)}"; mkdir -p "$out"
for t in xvfb-run dbus-run-session; do command -v "$t" >/dev/null || { echo "missing $t"; exit 2; }; done
(cd "$repo" && cargo build -p mini-desktop --example background)
bin="$repo/target/debug/examples/background"
export WEBKIT_DISABLE_COMPOSITING_MODE=1 MINI_KEYSTORE=keyfile MINI_TRAY_HOST=assume MINI_LOG_DIR="$out/logs"
fail=0
for mode in off on service; do
  profile="$out/profile-$mode"; rm -rf "$profile"; mkdir -p "$profile"
  res="$out/$mode.out"; rm -f "$res"
  echo "== keep running: $mode"
  start=$(date +%s)
  MINI_BG_PROFILE="$profile" MINI_BG_MODE="$mode" MINI_BG_OUT="$res" \
    timeout 150 dbus-run-session -- xvfb-run -a -s "-screen 0 1280x860x24" "$bin" >"$out/$mode.log" 2>&1 || true
  secs=$(( $(date +%s) - start ))
  cat "$res" 2>/dev/null || echo "(no output)"
  if [ "$mode" = service ]; then
    if grep -q "INERT before enable: 0 runs" "$res" && grep -q "STARTUP fired: 1 run" "$res" && grep -q "ALIVE and a service ran with no window" "$res"; then echo "ok: inert until enabled, startup fired once, the service ran with no window ($secs s)"; else echo "FAIL: the service must be inert, fire startup once and run with no window"; fail=1; fi
  elif [ "$mode" = off ]; then
    if grep -q "STILL RUNNING" "$res" || ! grep -q "CLOSED" "$res"; then echo "FAIL: off must quit with the last window"; fail=1; else echo "ok: quit after the last window closed"; fi
  else
    if grep -q "ALIVE and a routine fired" "$res"; then echo "ok: stayed alive and a routine fired with no window ($secs s)"; else echo "FAIL: on must stay alive and fire the routine"; fail=1; fi
  fi
done
exit $fail
