#!/usr/bin/env bash
# Browser automation in the real desktop window (WRY + WebKitGTK) under a virtual display: CONTRACT § 3.1.1 on
# fixture pages served from two local origins. Covers snapshot (roles, names, passwords, stale refs), React-style
# fill, frames (cross-origin iframe), clicks on hidden pages and the trusted flag, type + Enter, dialogs,
# getUserMedia permissions, Basic auth, third-party cookie policy, console and network logs, file chooser,
# capture areas, overlay and the isolated world.
#
#   tools/automation-check.sh [path/to/mini]      Linux only; needs xvfb-run and node (>= 22, for WebSocket)
#   env: FIXTURE_PORT_A=18781  FIXTURE_PORT_B=18782  KEEP=1 (keep the work dir)
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=$(realpath "${1:-target/debug/mini}")
PORT_A=${FIXTURE_PORT_A:-18781}
PORT_B=${FIXTURE_PORT_B:-18782}
for t in xvfb-run node python3 curl; do command -v "$t" >/dev/null || { echo "missing $t" >&2; exit 2; }; done
work=$(mktemp -d)
[ -n "${KEEP:-}" ] || trap 'rm -rf "$work"' EXIT
FIX=$(realpath tools/fixtures/automation)

cat > "$work/run.sh" <<INNER
#!/usr/bin/env bash
set -u
export MINI_HOME="$work/home"
export MINI_KEYSTORE=keyfile   # no OS keyring in test runs (see docs/design/data-protection.md)
node "$FIX/server.mjs" $PORT_A $PORT_B > "$work/fixtures.log" 2>&1 & fixtures=\$!
MINI_WEBVIEW_MOCK_MEDIA=1 MINI_WEBVIEW_CONSOLE=1 "$BIN" --profile "$work/home" > "$work/desktop.log" 2>&1 & pid=\$!
port=7410
for _ in \$(seq 1 80); do
  [ -f "$work/home/runtime.json" ] && port=\$(python3 -c "import json;print(json.load(open('$work/home/runtime.json'))['port'])") && curl -s http://127.0.0.1:\$port/api/v1/status >/dev/null && break
  sleep 0.25
done
sleep 2
"$BIN" app install packages/.local/dev.mini.browser.minipkg --yes >/dev/null
sh=\$(python3 -c "import json;print(json.load(open('$work/home/runtime.json'))['shellToken'])")
btok=\$(curl -s -X POST -H "authorization: Bearer \$sh" -H 'content-type: application/json' -d '{"instance":"automation-check"}' http://127.0.0.1:\$port/api/v1/apps/dev.mini.browser/token | python3 -c "import json,sys;print(json.load(sys.stdin)['token'])")
node "$FIX/check.mjs" \$port "\$btok" $PORT_A $PORT_B "\$sh" > "$work/check.log" 2>&1
echo \$? > "$work/check.status"
kill -TERM \$pid 2>/dev/null; wait \$pid 2>/dev/null
kill \$fixtures 2>/dev/null
exit 0
INNER
chmod +x "$work/run.sh"
xvfb-run -a -s "-screen 0 1440x900x24" "$work/run.sh"

cat "$work/check.log"
status=$(cat "$work/check.status" 2>/dev/null || echo 1)
if grep -E "CONSOLE (SECURITY )?ERROR" "$work/desktop.log" | grep -v -e favicon -e "mini-test-error" -e "uncaught boom" -e "Failed to load resource"; then
  echo "FAIL  WebKit logged unexpected errors (above)"; status=1
fi
[ "$status" = 0 ] && echo "automation check passed" || { echo "automation check FAILED (logs: $work, KEEP=1 to keep)"; KEEP=1; }
[ "$status" = 0 ]
