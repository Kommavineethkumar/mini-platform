#!/usr/bin/env bash
# Manual Linux smoke test for mini-desktop (not a cargo test).
#
# Builds examples/smoke.rs and runs it under Xvfb: the real Tao window, a real WebKitGTK shell webview with
# the token init script, and a child webview created and driven through the host.webview capability.
# If ImageMagick's `import` is available, a screenshot of the virtual screen is saved.
#
# Usage: crates/mini-desktop/scripts/smoke-linux.sh [output-dir]      (default: a temp dir, printed at the end)
# In a real Wayland session or under a headless compositor, set MINI_SMOKE_DISPLAY=wayland.
# This requires a working WAYLAND_DISPLAY and XDG_RUNTIME_DIR and does not capture a screenshot.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"
out="${1:-$(mktemp -d)}"
mkdir -p "$out"

mode=${MINI_SMOKE_DISPLAY:-xvfb}
case "$mode" in
  xvfb)
    command -v xvfb-run >/dev/null || { echo "xvfb-run is not installed (apt install xvfb)"; exit 2; }
    ;;
  wayland)
    : "${WAYLAND_DISPLAY:?start a Wayland compositor first}" "${XDG_RUNTIME_DIR:?missing runtime directory}"
    ;;
  *) echo "MINI_SMOKE_DISPLAY must be xvfb or wayland" >&2; exit 2 ;;
esac

echo "== building the smoke example"
(cd "$repo" && cargo build -p mini-desktop --example smoke)
bin="${CARGO_TARGET_DIR:-$repo/target}/debug/examples/smoke"

profile="$out/profile"
rm -rf "$profile"; mkdir -p "$profile"
ready="$out/ready"; rm -f "$ready"
log="$out/smoke.log"

# A fake xdg-open records what the shell asked the system browser to open.
mkdir -p "$out/bin"
printf '#!/bin/sh\nprintf "%%s\\n" "$1" >> "$XDG_LOG"\n' > "$out/bin/xdg-open"
chmod +x "$out/bin/xdg-open"
export XDG_LOG="$out/xdg-open.log"; : > "$XDG_LOG"
export PATH="$out/bin:$PATH"

# Software rendering under Xvfb is more reliable without GPU compositing. (The WebKit sandbox stays on.)
status=0
: > "$log"
export MINI_SMOKE_PROFILE="$profile" MINI_SMOKE_READY="$ready" MINI_SMOKE_HOLD_MS=3000

echo "== running under $mode (log: $log)"
if [ "$mode" = wayland ]; then
  # An XWayland connection must not turn a broken native Wayland run green.
  unset DISPLAY
  export XDG_SESSION_TYPE=wayland GDK_BACKEND=wayland
  timeout -k 5s 90s "$bin" >"$log" 2>&1 || status=$?
else
  unset WAYLAND_DISPLAY WAYLAND_SOCKET
  export XDG_SESSION_TYPE=x11 GDK_BACKEND=x11 WEBKIT_DISABLE_COMPOSITING_MODE=1
  xvfb-run -a -s "-screen 0 1280x860x24" bash -c '
  timeout -k 5s 90s "$0" >"$1" 2>&1 &
  pid=$!
  # wait for the child page to be on screen (or the app to end)
  for _ in $(seq 1 120); do
    [ -e "$2" ] && break
    kill -0 $pid 2>/dev/null || break
    sleep 0.25
  done
  if [ -e "$2" ]; then
    sleep 0.5
    # Press the app frame once for each of its links (the window is at the corner of the virtual screen).
    if command -v xdotool >/dev/null; then for _ in 1 2 3 4 5 6 7 8; do xdotool mousemove 100 784 click 1; sleep 0.2; done; else echo "xdotool not found: the links of an app frame are not pressed"; fi
    if command -v import >/dev/null; then import -window root "$3" && echo "screenshot: $3"; else echo "ImageMagick (import) not found: no screenshot"; fi
  fi
  wait $pid
' "$bin" "$log" "$ready" "$out/screenshot.png" || status=$?
fi

echo "== output"
cat "$log"
echo "== window state saved: $([ -f "$profile/window.json" ] && tr -d '\n ' < "$profile/window.json" || echo none)"
echo "== shell IPC: links handed to xdg-open: $([ -f "$XDG_LOG" ] && tr '\n' ' ' < "$XDG_LOG" || echo none)"
ok=1
if [ "$status" -ne 0 ]; then echo "smoke process exited with status $status"; ok=0; fi
grep -q "SMOKE RESULT OK" "$log" || ok=0
# cookie export and import against the real WebKitGTK store: set in the page, export, clear, import, seen again
grep -q "SMOKE cookies: page sees the imported cookie again -> ok" "$log" || { echo "cookie round trip check missing"; ok=0; }
if grep "SMOKE cookies:" "$log" | grep -q FAILED; then echo "cookie round trip failed"; ok=0; fi
# The shell's own message and, where a real press could be made, the web, mail, phone and message links of an app frame. Nothing else.
want='https://example.com/?from=shell'
if [ "$mode" = xvfb ] && command -v xdotool >/dev/null; then want="$(printf '%s\n' 'https://example.com/?from=app' "$want" 'mailto:asha@example.com' 'sms:+15555550132' 'tel:+15555550132')"; fi
[ -f "$XDG_LOG" ] && [ "$(LC_ALL=C sort "$XDG_LOG")" = "$want" ] || { echo "links check failed: expected exactly these:"; echo "$want"; ok=0; }
if [ "$ok" = 1 ]; then echo "SMOKE PASSED"; else echo "SMOKE FAILED"; exit 1; fi
echo "artifacts in: $out"
