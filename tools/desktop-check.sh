#!/usr/bin/env bash
# The real desktop window (WRY + WebKitGTK) under a virtual display: apps load, a native page sits in
# the Browser pane, the palette draws above it. Catches WebKit-only problems the headless-Chrome checks
# cannot see (CSP and sandbox differences, native page placement, occlusion).
#
#   tools/desktop-check.sh [path/to/mini]        Linux only; needs xvfb-run, ImageMagick (import), xdotool
#   env: SHOTS=/tmp/mini-desktop-shots
#
# Fails when WebKit logs a console error or a security refusal in the shell or any app frame.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=$(realpath "${1:-target/debug/mini}")
SHOTS=${SHOTS:-/tmp/mini-desktop-shots}
for t in xvfb-run import xdotool python3 curl; do command -v "$t" >/dev/null || { echo "missing $t" >&2; exit 2; }; done
mkdir -p "$SHOTS"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

mkdir -p "$work/site"
cat > "$work/login.py" <<'PY'
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.startswith("/login"):
            self.send_response(200); self.send_header("Set-Cookie", "sid=abc123; Path=/; HttpOnly; Max-Age=86400; SameSite=Lax")
            self.send_header("content-type", "text/html; charset=utf-8"); self.end_headers(); self.wfile.write(b"<title>Logged in</title>ok"); return
        who = "signed in" if "sid=abc123" in self.headers.get("Cookie", "") else "signed out"
        self.send_response(200); self.send_header("content-type", "text/html; charset=utf-8"); self.end_headers()
        self.wfile.write(f"<title>Account: {who}</title><h1>Account: {who}</h1>".encode())
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", 18766), H).serve_forever()
PY
cat > "$work/site/index.html" <<'HTML'
<!doctype html><html><head><meta charset="utf-8"><title>Field Notes · The quiet interface</title>
<style>body{font:18px Georgia,serif;margin:0;color:#222}header{padding:20px 40px;border-bottom:1px solid #eee;font:600 18px sans-serif}
main{max-width:640px;margin:40px auto}h1{font-size:44px}.hero{height:240px;border-radius:14px;background:linear-gradient(135deg,#f4e9dd,#dfe3f3)}</style></head>
<body><header>Field Notes</header><main><h1>The quiet interface</h1><p>Software that knows when to step back.</p><div class="hero"></div></main></body></html>
HTML

cat > "$work/run.sh" <<EOF
#!/usr/bin/env bash
set -u
export MINI_HOME="$work/home"
# A local Chrome stands in for the downloaded Chromium engine (read by the host at start).
[ -x /usr/bin/google-chrome ] && export MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM=/usr/bin/google-chrome
(cd "$work/site" && exec python3 -m http.server 18765 --bind 127.0.0.1 >/dev/null 2>&1) & site=\$!
MINI_WEBVIEW_CONSOLE=1 "$BIN" --profile "$work/home" > "$work/desktop.log" 2>&1 & pid=\$!
for _ in \$(seq 1 80); do curl -s http://127.0.0.1:7410/api/v1/status >/dev/null && break; sleep 0.25; done
sleep 3
# First run shows onboarding until it is finished or skipped ("Skip for now", top right).
xdotool mousemove 1218 25 click 1; sleep 1
"$BIN" app install packages/dev.mini.notes.minipkg --yes >/dev/null
"$BIN" app install packages/dev.mini.browser.minipkg --yes >/dev/null
"$BIN" call notes.create.v1 '{"text":"Hello from the desktop check"}' >/dev/null
tok=\$(python3 -c "import json;print(json.load(open('$work/home/runtime.json'))['cliToken'])")
open() { curl -s -X POST -H "authorization: Bearer \$tok" -H 'content-type: application/json' -d "\$1" http://127.0.0.1:7410/api/v1/views/open >/dev/null; }
open '{"appId":"dev.mini.notes"}'; sleep 3
import -window root "$SHOTS/1-notes.png"
open '{"appId":"dev.mini.browser"}'; sleep 3
"$BIN" call browser.navigate.v1 '{"url":"http://127.0.0.1:18765/"}' > "$work/nav.json" 2>&1
sleep 4
import -window root "$SHOTS/2-native-page.png"
xdotool key ctrl+k; sleep 1.5
import -window root "$SHOTS/3-palette-over-page.png"
xdotool key Escape; sleep 1.5
import -window root "$SHOTS/4-page-back.png"
# Engines: a signed-in (HttpOnly) cookie must survive Built-in -> Chromium -> Built-in.
if [ -x /usr/bin/google-chrome ]; then
  python3 "$work/login.py" & login=\$!
  "$BIN" app install packages/dev.mini.engine.chromium.minipkg --yes >/dev/null
  sh=\$(python3 -c "import json;print(json.load(open('$work/home/runtime.json'))['shellToken'])")
  sw() { curl -s -X POST -H "authorization: Bearer \$sh" -H 'content-type: application/json' -d "{\\"to\\":\\"\$1\\",\\"migrate\\":true}" http://127.0.0.1:7410/api/v1/engines/switch; }
  "$BIN" call browser.navigate.v1 '{"url":"http://127.0.0.1:18766/login"}' >/dev/null 2>&1; sleep 1.5
  "$BIN" call browser.navigate.v1 '{"url":"http://127.0.0.1:18766/account"}' >/dev/null 2>&1; sleep 1.5
  sw dev.mini.engine.chromium > "$work/switch1.json"; sleep 5
  "$BIN" call browser.read.v1 '{}' > "$work/read1.json" 2>&1
  import -window root "$SHOTS/5-chromium.png"
  sw system > "$work/switch2.json"; sleep 4
  "$BIN" call browser.read.v1 '{}' > "$work/read2.json" 2>&1
  kill \$login 2>/dev/null
fi
kill -TERM \$pid; wait \$pid
kill \$site 2>/dev/null
EOF
chmod +x "$work/run.sh"
xvfb-run -a -s "-screen 0 1440x900x24" "$work/run.sh"

fail=0
if grep -E "CONSOLE (SECURITY )?ERROR" "$work/desktop.log" | grep -v "favicon" ; then
  echo "FAIL  WebKit logged errors (above)"; fail=1
else
  echo "ok    no WebKit console errors or security refusals"
fi
if grep -q '"url": *"http://127.0.0.1:18765/"' "$work/nav.json"; then echo "ok    the Browser opened a native page"; else echo "FAIL  navigation"; cat "$work/nav.json"; fail=1; fi
if [ -x /usr/bin/google-chrome ]; then
  if grep -q '"Account: signed in"' "$work/read1.json" && grep -q '"Account: signed in"' "$work/read2.json"; then
    echo "ok    a signed-in cookie survives Built-in -> Chromium -> Built-in"
  else echo "FAIL  engine switch lost the session"; cat "$work/switch1.json" "$work/read1.json" "$work/switch2.json" "$work/read2.json"; fail=1; fi
fi
echo "screenshots in $SHOTS"
exit $fail
