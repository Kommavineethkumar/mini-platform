#!/usr/bin/env bash
# Exercise the real GTK backend selection without a Mini profile or a running user desktop.
# Requires Xvfb, xauth and Weston (with its X11 backend and kiosk shell).
set -euo pipefail
cd "$(dirname "$0")/../../.."
# --smoke also verifies shell IPC, app isolation and browser operations against the running host.
if [[ "${1:-}" == --smoke ]]; then
    cargo build -p mini-desktop --example smoke --locked
    export MINI_DISPLAY_SMOKE="${CARGO_TARGET_DIR:-target}/debug/examples/smoke"
fi
xvfb-run -a bash -eu <<'INNER'
XDG_RUNTIME_DIR=$(mktemp -d)
export XDG_RUNTIME_DIR
unset WAYLAND_DISPLAY WAYLAND_SOCKET
pid=
probe() {
    echo "Checking $1"
    GDK_BACKEND="$1" cargo test -p mini-desktop --lib --locked platform::opened_display_matches_requested_backend -- --ignored --exact
    if [[ -n "${MINI_DISPLAY_SMOKE:-}" ]]; then
        local out="$XDG_RUNTIME_DIR/$1"
        mkdir -p "$out/bin" "$out/profile"
        printf '%s\n' '#!/bin/sh' 'echo "$1" >> "$XDG_LOG"' >"$out/bin/xdg-open"
        chmod +x "$out/bin/xdg-open"
        XDG_SESSION_TYPE="$1" GDK_BACKEND="$1" WEBKIT_DISABLE_COMPOSITING_MODE=1 \
            MINI_SMOKE_PROFILE="$out/profile" PATH="$out/bin:$PATH" XDG_LOG="$out/links" \
            timeout 90 dbus-run-session -- "$MINI_DISPLAY_SMOKE" >"$out/log" 2>&1 || {
                cat "$out/log"
                exit 1
            }
        cat "$out/log"
        grep -q "^SMOKE desktop capabilities .*\"display\":\"$1\"" "$out/log"
        grep -q '^SMOKE RESULT OK$' "$out/log"
        grep -q '^SMOKE cookies: page sees the imported cookie again -> ok' "$out/log"
        [[ "$(cat "$out/links")" == "https://example.com/?from=shell" ]]
    fi
}
cleanup() {
    if [[ -n "${pid:-}" ]]; then
        kill "$pid" 2>/dev/null || true
        wait "$pid" || true
    fi
    rm -rf -- "${XDG_RUNTIME_DIR:?}"
}
trap cleanup EXIT
probe x11
# Weston runs on Xvfb so it has a keyboard seat. The GTK client connects directly to Weston.
renderer=--use-pixman
if weston --help | grep -q -- "--renderer="; then renderer=--renderer=pixman; fi
weston "$renderer" --backend=x11-backend.so --shell=kiosk-shell.so --socket=mini-wayland --no-config &
pid=$!
export WAYLAND_DISPLAY=mini-wayland
for i in {1..100}; do
    [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] && break
    kill -0 "$pid"
    sleep 0.05
done
[[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]]
probe wayland
INNER
