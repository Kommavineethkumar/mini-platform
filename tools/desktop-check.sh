#!/usr/bin/env bash
# The real desktop window (WRY + WebKitGTK) under a virtual display: apps load, a native page sits in
# the Browser pane, the palette draws above it. Catches WebKit-only problems the headless-Chrome checks
# cannot see (CSP and sandbox differences, native page placement, occlusion).
#
#   tools/desktop-check.sh [path/to/mini]        Linux only; needs xvfb-run, ImageMagick (import), xdotool
#   env: SHOTS=/tmp/mini-desktop-shots   SITE_PORT=18765 LOGIN_PORT=18766 (local test sites)   KEEP=1 (keep the work dir)
#
# Fails when WebKit logs a console error or a security refusal in the shell or any app frame.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN=$(realpath "${1:-target/debug/mini}")
SHOTS=${SHOTS:-/tmp/mini-desktop-shots}
SITE_PORT=${SITE_PORT:-18765}
LOGIN_PORT=${LOGIN_PORT:-18766}
for t in xvfb-run import xdotool python3 curl; do command -v "$t" >/dev/null || { echo "missing $t" >&2; exit 2; }; done
mkdir -p "$SHOTS"
work=$(mktemp -d)
[ -n "${KEEP:-}" ] || trap 'rm -rf "$work"' EXIT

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
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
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
export MINI_KEYSTORE=keyfile   # no OS keyring in test runs (see docs/design/data-protection.md)
# A local Chrome stands in for the downloaded Chromium engine (read by the host at start).
[ -x /usr/bin/google-chrome ] && export MINI_ENGINE_LOCAL_DEV_MINI_ENGINE_CHROMIUM=/usr/bin/google-chrome
(cd "$work/site" && exec python3 -m http.server $SITE_PORT --bind 127.0.0.1 >/dev/null 2>&1) & site=\$!
MINI_WEBVIEW_CONSOLE=1 "$BIN" --profile "$work/home" > "$work/desktop.log" 2>&1 & pid=\$!
# The host takes the next free port when 7410 is busy: read it from runtime.json.
port=7410
for _ in \$(seq 1 80); do
  [ -f "$work/home/runtime.json" ] && port=\$(python3 -c "import json;print(json.load(open('$work/home/runtime.json'))['port'])") && curl -s http://127.0.0.1:\$port/api/v1/status >/dev/null && break
  sleep 0.25
done
sleep 3
# First run shows onboarding until it is finished or skipped ("Skip for now", top right).
xdotool mousemove 1218 25 click 1; sleep 1
"$BIN" app install packages/.local/dev.mini.notes.minipkg --yes >/dev/null
"$BIN" app install packages/.local/dev.mini.browser.minipkg --yes >/dev/null
"$BIN" app install packages/.local/dev.mini.recipes.minipkg --yes >/dev/null
"$BIN" call notes.create.v1 '{"text":"Hello from the desktop check"}' >/dev/null
tok=\$(python3 -c "import json;print(json.load(open('$work/home/runtime.json'))['cliToken'])")
open() { curl -s -X POST -H "authorization: Bearer \$tok" -H 'content-type: application/json' -d "\$1" http://127.0.0.1:\$port/api/v1/views/open >/dev/null; }
open '{"appId":"dev.mini.notes"}'; sleep 3
import -window root "$SHOTS/1-notes.png"
open '{"appId":"dev.mini.browser"}'; sleep 3
"$BIN" call browser.navigate.v1 '{"url":"http://127.0.0.1:$SITE_PORT/"}' > "$work/nav.json" 2>&1
sleep 2
# An agent's page opens in a tab behind the person's, so the page is loaded but not on screen. Show it the way a row in the
# sidebar does, or the presses below land on the new tab page instead of a native page.
tabid=\$("$BIN" call browser.tabs.list.v1 '{}' 2>/dev/null | python3 -c "
import json,sys
def walk(v):
    if isinstance(v,dict):
        if isinstance(v.get('id'),str) and str(v.get('url','')).startswith('http://127.0.0.1:$SITE_PORT/'): yield v['id']
        for x in v.values(): yield from walk(x)
    elif isinstance(v,list):
        for x in v: yield from walk(x)
print(next(walk(json.load(sys.stdin)),''))")
open "{\\"appId\\":\\"dev.mini.browser\\",\\"params\\":{\\"tabId\\":\\"\$tabid\\"}}"; sleep 3
import -window root "$SHOTS/2-native-page.png"
xdotool key ctrl+k; sleep 1.5
import -window root "$SHOTS/3-palette-over-page.png"
xdotool key Escape; sleep 1.5
import -window root "$SHOTS/4-page-back.png"
# A press in the native page tells the shell (CONTRACT § 5, menus: __MINI_SHELL__.nativeClick()): the shell has no DOM
# event for it. The desktop logs one "[mini] shell hook nativeClick" line per call; a burst of presses is one call.
hc() { grep -c "\[mini\] shell hook \$1" "$work/desktop.log" || true; }
echo "HOOK nativeClick before=\$(hc nativeClick)" >> "$work/hooks.log"
xdotool mousemove 900 520 click 1; sleep 0.4; xdotool click 1; xdotool click 1; sleep 1.5
echo "HOOK nativeClick after=\$(hc nativeClick)" >> "$work/hooks.log"
# Pop-outs (CONTRACT § 5): Notes and the Browser each in their own native window, opened through the API
# (slot "window", the same path as a pane's "Open in new window"). The Browser's native page must follow its
# window, and closing a window must close its page and nothing else. No window manager runs here, so a window
# is found by its title and the keyboard goes to the window under the pointer.
sh=\$(python3 -c "import json;print(json.load(open('$work/home/runtime.json'))['shellToken'])")
btok=\$(curl -s -X POST -H "authorization: Bearer \$sh" -H 'content-type: application/json' -d '{}' http://127.0.0.1:\$port/api/v1/apps/dev.mini.browser/token | python3 -c "import json,sys;print(json.load(sys.stdin)['token'])")
pages() { curl -s -X POST -H "authorization: Bearer \$btok" -H 'content-type: application/json' -d '{}' http://127.0.0.1:\$port/api/v1/cap/host.webview/list; }
pageids() { pages | python3 -c "
import json,sys
d=json.load(sys.stdin); d=d.get('output',d)
rows=d.get('webviews',d) if isinstance(d,dict) else d
print(','.join(sorted(r['id'] for r in rows)))"; }
npages() { local ids; ids=\$(pageids) || return 1; printf '%s\n' "\$ids" | python3 -c "import sys;s=sys.stdin.read().strip();print(len(s.split(',')) if s else 0)"; }
gone() { for _ in \$(seq 1 20); do [ -z "\$(wins \$1)" ] && return; sleep 0.5; done; }
wins() { xdotool search --onlyvisible --name "^\$1( |\$)" 2>/dev/null | head -1; }
mainpage=\$(pageids)
echo "PAGES before=\$(npages)" > "$work/pop.log"
pages > "$work/pages-main.json"
open '{"appId":"dev.mini.notes","slot":"window"}'; sleep 4
echo "WIN notes=\$(wins Notes)" >> "$work/pop.log"
import -window root "$SHOTS/pop-1-notes.png"
# The page is shown in the main window's Browser, and a native page can only be shown once, in one window: "Move to new
# window" (tabActions.windowTab) opens the Browser pop-out with {tabId, moveTab: true}, and the pop-out makes its own page
# there (a page cannot change window) and lets the main window's go. The same call is made here through the API, not
# by pressing a button at a pixel offset: the Browser's layout is not part of what this check is about, and a click that
# misses leaves the page where it was, where "moved" and "closing the window closes its page" both read 1 page.
echo "TAB id=\$tabid" >> "$work/pop.log"
# The move is taken "from" the view that shows the tab now (adoptFrom): the Browser's own record of who holds each tab names it.
holder=\$(curl -s -X POST -H "authorization: Bearer \$btok" -H 'content-type: application/json' -d '{"key":"browser.owners"}' http://127.0.0.1:\$port/api/v1/cap/storage.kv/get | python3 -c "
import json,sys
d=json.load(sys.stdin); d=d.get('output',d)
print(((d.get('value') or {}).get('\$tabid') or {}).get('instance',''))")
echo "TAB held by=\$holder" >> "$work/pop.log"
open "{\\"appId\\":\\"dev.mini.browser\\",\\"slot\\":\\"window\\",\\"newInstance\\":true,\\"params\\":{\\"tabId\\":\\"\$tabid\\",\\"adoptFrom\\":\\"\$holder\\",\\"moveTab\\":true}}"; sleep 5
echo "WIN browser=\$(wins Browser)" >> "$work/pop.log"
# The page must now be one the pop-out made (a new id): the main window's own page is gone, whatever the count says.
for _ in \$(seq 1 40); do now=\$(pageids); [ -n "\$now" ] && [ "\$now" != "\$mainpage" ] && break; sleep 0.5; done
echo "PAGE main=\$mainpage" >> "$work/pop.log"
sleep 2
now=\$(pageids)
echo "PAGE in the pop-out=\$now" >> "$work/pop.log"
echo "PAGES in the pop-out=\$(printf '%s\n' "\$now" | python3 -c "import sys;s=sys.stdin.read().strip();print(len(s.split(',')) if s else 0)")" >> "$work/pop.log"
bw=\$(wins Browser); X=0 Y=0; eval \$(xdotool getwindowgeometry --shell \$bw 2>/dev/null)
import -window root "$SHOTS/pop-3-page-in-popout.png"
# Close the Browser's window (click its title bar, then Ctrl+W): its page goes, Notes' window stays.
xdotool mousemove \$((X + 300)) \$((Y + 19)) click 1; xdotool windowfocus \$bw; sleep 0.5; xdotool key ctrl+w; gone Browser
echo "WIN browser after close=\$(wins Browser)" >> "$work/pop.log"
echo "WIN notes after browser close=\$(wins Notes)" >> "$work/pop.log"
echo "PAGES after closing the browser window=\$(npages)" >> "$work/pop.log"
import -window root "$SHOTS/pop-4-browser-closed.png"
nw=\$(wins Notes); X=0 Y=0; eval \$(xdotool getwindowgeometry --shell \$nw 2>/dev/null)
xdotool mousemove \$((X + 300)) \$((Y + 19)) click 1; xdotool windowfocus \$nw; sleep 0.5; xdotool key ctrl+w; gone Notes
echo "WIN notes after close=\$(wins Notes)" >> "$work/pop.log"
import -window root "$SHOTS/pop-5-all-closed.png"
# An app in a pop-out must finish the SDK handshake every time: the app says hello as soon as it loads, which can be before
# the shell's next paint ("Mini did not answer the handshake within 4000 ms"). Open and close Recipes several times; each
# window's frame must report ready (the shell logs "frame ready <id>" once the app's init was sent) and the page must not
# show the handshake error.
for i in 1 2 3 4; do
  open '{"appId":"dev.mini.recipes","slot":"window"}'; sleep 3
  rw=\$(wins Recipes)
  echo "RECIPES window \$i=\$rw" >> "$work/pop.log"
  import -window root "$SHOTS/pop-recipes-\$i.png"
  if [ -n "\$rw" ]; then
    X=0 Y=0; eval \$(xdotool getwindowgeometry --shell \$rw 2>/dev/null)
    xdotool mousemove \$((X + 300)) \$((Y + 19)) click 1; xdotool windowfocus \$rw; sleep 0.5; xdotool key ctrl+w; gone Recipes
  fi
done
# Engines: a signed-in (HttpOnly) cookie must survive Built-in -> Chromium -> Built-in.
if [ -x /usr/bin/google-chrome ]; then
  python3 "$work/login.py" $LOGIN_PORT & login=\$!
  "$BIN" app install packages/.local/dev.mini.engine.chromium.minipkg --yes >/dev/null
  sh=\$(python3 -c "import json;print(json.load(open('$work/home/runtime.json'))['shellToken'])")
  sw() { curl -s -X POST -H "authorization: Bearer \$sh" -H 'content-type: application/json' -d "{\\"to\\":\\"\$1\\",\\"migrate\\":true}" http://127.0.0.1:\$port/api/v1/engines/switch; }
  "$BIN" call browser.navigate.v1 '{"url":"http://127.0.0.1:$LOGIN_PORT/login"}' >/dev/null 2>&1; sleep 1.5
  "$BIN" call browser.navigate.v1 '{"url":"http://127.0.0.1:$LOGIN_PORT/account"}' >/dev/null 2>&1; sleep 1.5
  sw dev.mini.engine.chromium > "$work/switch1.json"; sleep 5
  "$BIN" call browser.read.v1 '{}' > "$work/read1.json" 2>&1
  import -window root "$SHOTS/5-chromium.png"
  # Developer mode: the Chromium page's inspector (Chrome's DevTools frontend) must draw in Mini's inspector window.
  curl -s -X PUT -H "authorization: Bearer \$sh" -H 'content-type: application/json' -d '{"developer.mode":true}' http://127.0.0.1:\$port/api/v1/settings >/dev/null
  # A page is made for a view: the host takes the view from the token (the body's viewInstance is ignored, and a token minted
  # for no view cannot create one: "This call acts for a view"). The Browser's frames each hold a token minted for their instance.
  itok=\$(curl -s -X POST -H "authorization: Bearer \$sh" -H 'content-type: application/json' -d '{"instance":"vi_inspect"}' http://127.0.0.1:\$port/api/v1/apps/dev.mini.browser/token | python3 -c "import json,sys;print(json.load(sys.stdin)['token'])")
  pg=\$(curl -s -m 90 -X POST -H "authorization: Bearer \$itok" -H 'content-type: application/json' -H 'x-mini-instance: vi_inspect' -d '{"url":"http://127.0.0.1:$SITE_PORT/","bounds":{"x":300,"y":100,"w":600,"h":500}}' http://127.0.0.1:\$port/api/v1/cap/host.webview/create | tee "$work/create.json" | python3 -c "import json,sys;d=json.load(sys.stdin);print(d.get('id') or (d.get('output') or {}).get('id',''))")
  echo "INSPECT page=\$pg" >> "$work/pop.log"
  sleep 3
  # The call answers as soon as the window is open, not when Chrome has loaded its DevTools frontend: it must return {} well inside the desktop's 10 s limit.
  curl -s -m 60 -w '%{time_total}' -X POST -H "authorization: Bearer \$itok" -H 'content-type: application/json' -d "{\\"id\\":\\"\$pg\\"}" http://127.0.0.1:\$port/api/v1/cap/host.webview/inspect > "$work/inspect.json"; sleep 6
  echo "WIN inspector=\$(wins 'Developer Tools')" >> "$work/pop.log"
  import -window root "$SHOTS/6-inspector.png"
  sw system > "$work/switch2.json"; sleep 4
  "$BIN" call browser.read.v1 '{}' > "$work/read2.json" 2>&1
  kill \$login 2>/dev/null
fi
kill -TERM \$pid; wait \$pid
kill \$site 2>/dev/null
exit 0   # the checks below read the logs; a failed kill must not fail the run
EOF
chmod +x "$work/run.sh"
xvfb-run -a -s "-screen 0 1440x900x24" "$work/run.sh"

fail=0
if grep -E "CONSOLE (SECURITY )?ERROR" "$work/desktop.log" | grep -v "favicon" ; then
  echo "FAIL  WebKit logged errors (above)"; fail=1
else
  echo "ok    no WebKit console errors or security refusals"
fi
if grep -q "\"url\": *\"http://127.0.0.1:$SITE_PORT/\"" "$work/nav.json"; then echo "ok    the Browser opened a native page"; else echo "FAIL  navigation"; cat "$work/nav.json"; fail=1; fi
# Pop-outs: windows exist, the Browser's page follows its window and closes with it, nothing else closes.
lg() { grep "^$1=" "$work/pop.log" | tail -1 | cut -d= -f2- || true; }
before=$(lg "PAGES before"); inpop=$(lg "PAGES in the pop-out"); afterclose=$(lg "PAGES after closing the browser window")
chk() { if [ "$1" = true ]; then echo "ok    $2"; else echo "FAIL  $2"; fail=1; fi; }
chk "$([ -n "$(lg "WIN notes")" ] && echo true)" "Notes opened in its own native window"
chk "$([ -n "$(lg "WIN browser")" ] && echo true)" "the Browser opened in its own native window"
# A native page cannot change window: moving it makes a replacement in the pop-out (a new id) and closes the original.
pgmain=$(lg "PAGE main"); pgpop=$(lg "PAGE in the pop-out")
chk "$([ -n "$(lg "TAB id")" ] && [ -n "$(lg "TAB held by")" ] && echo true)" "the Browser's tab and the view that holds it were found (tab $(lg "TAB id"), held by $(lg "TAB held by"))"
chk "$([ "$before" = 1 ] && [ "$inpop" = 1 ] && [ -n "$pgpop" ] && [ "$pgpop" != "$pgmain" ] && echo true)" "the Browser's native page moved into the pop-out window ($before page before: $pgmain; $inpop in the pop-out: $pgpop)"
chk "$([ -z "$(lg "WIN browser after close")" ] && [ -n "$(lg "WIN notes after browser close")" ] && echo true)" "closing the Browser window left Notes' window open"
chk "$([ "$afterclose" = 0 ] && echo true)" "closing the Browser window closed its native page ($inpop -> $afterclose)"
chk "$([ -z "$(lg "WIN notes after close")" ] && echo true)" "closing the Notes window closed it"
# The handshake: every Recipes pop-out answered its app's hello, and so did the Browser in the main window.
nrec=$(grep -c "^RECIPES window [0-9]=." "$work/pop.log" || true)
nready=$(grep -c "CONSOLE DEBUG.*\[mini\] frame ready pop_win_.* (dev.mini.recipes)" "$work/desktop.log" || true)
chk "$([ "$nrec" = 4 ] && echo true)" "Recipes opened in a native window 4 times ($nrec)"
chk "$([ "$nready" -ge "$nrec" ] && [ "$nrec" -gt 0 ] && echo true)" "each Recipes pop-out finished the SDK handshake ($nready ready lines for $nrec windows)"
chk "$(grep -q "CONSOLE DEBUG.*\[mini\] frame ready .* (dev.mini.browser)" "$work/desktop.log" && echo true)" "the Browser opened in the main window finished the SDK handshake"
if grep -q "did not answer the handshake" "$work/desktop.log"; then echo "FAIL  an app reported the handshake timeout"; grep "did not answer the handshake" "$work/desktop.log" | head -3; fail=1; else echo "ok    no app reported a handshake timeout"; fi
echo "info  late hellos answered by the bridge: $(grep -c "answering the hello" "$work/desktop.log" || true)"
if [ -x /usr/bin/google-chrome ]; then
  if grep -q '"Account: signed in"' "$work/read1.json" && grep -q '"Account: signed in"' "$work/read2.json"; then
    echo "ok    a signed-in cookie survives Built-in -> Chromium -> Built-in"
  else echo "FAIL  engine switch lost the session"; cat "$work/switch1.json" "$work/read1.json" "$work/switch2.json" "$work/read2.json"; fail=1; fi
fi
if [ -x /usr/bin/google-chrome ]; then
  insp=$(cat "$work/inspect.json" 2>/dev/null)
  # Without a page there is nothing to inspect, and the failure further down only says "id is not valid": say why here.
  chk "$([ -n "$(lg "INSPECT page")" ] && echo true)" "a Chromium page was created for the inspector check ($(lg "INSPECT page"))"
  [ -n "$(lg "INSPECT page")" ] || { echo "      create answered: $(cat "$work/create.json" 2>/dev/null)"; }
  chk "$(python3 -c "import sys;b=sys.argv[1];print('true' if b.startswith('{}') and float(b[2:] or 99) < 3 else 'false')" "$insp")" "inspect answered as soon as the window opened (${insp#\{\}} s)"
  chk "$([ -n "$(lg "WIN inspector")" ] && echo true)" "developer mode opened the Chromium page's inspector window (see $SHOTS/6-inspector.png)"
  if [ -f "$SHOTS/6-inspector.png" ] && [ -n "$(lg "WIN inspector")" ]; then
    # a rendered DevTools frontend is not a flat colour: count distinct colours in the screenshot
    n=$(convert "$SHOTS/6-inspector.png" -colors 64 -unique-colors txt:- 2>/dev/null | wc -l)
    chk "$([ "$n" -gt 8 ] && echo true)" "the inspector window is not blank ($n colours)"
  fi
fi
# Native-page presses and window switches reach the shell as single, bounded calls (no loop between focus and the hooks).
hk() { grep "^HOOK $1" "$work/hooks.log" | tail -1 | sed 's/.*=//'; }
nc0=$(hk "nativeClick before"); nc1=$(hk "nativeClick after")
chk "$([ "$nc1" -gt "$nc0" ] 2>/dev/null && [ $((nc1 - nc0)) -le 3 ] && echo true)" "a press in the native page called the shell's nativeClick ($((nc1 - nc0)) calls for 3 presses, 1 to 3 allowed)"
nb=$(grep -c "\[mini\] shell hook windowBlur" "$work/desktop.log" || true)
chk "$([ "$nb" -le 40 ] && echo true)" "window switches called the shell's windowBlur a bounded number of times ($nb in the whole run)"
echo "screenshots in $SHOTS"
exit $fail
