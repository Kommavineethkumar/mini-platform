#!/usr/bin/env bash
# The Edit menu's chords in the real desktop window (WRY + WKWebView), pressed through the OS: Command-A in Canvas
# selects every shape and no page text, and Command-A in a text field selects the field's text. The key is a Quartz
# event posted to the driver's own process, so AppKit routes it as it routes the keyboard (key equivalents, the menu
# bar, then whatever has the keyboard). Nothing else on the machine receives it.
#
#   cargo build -p mini-desktop --example drive      after `pnpm build` (the shell and the packages)
#   tools/desktop-edit-keys.sh [path/to/drive]       macOS only; needs a display and python3
#
# Exit 0 with a line starting `SKIP:` when it cannot run here: not macOS, macOS has not let the process post events
# (System Settings > Privacy & Security > Accessibility, for the terminal that runs this), or the window is not in
# front. Exit 1 when a check fails, 2 when something it needs is missing. It opens a window, so it is not part of
# `pnpm test`.
set -euo pipefail
cd "$(dirname "$0")/.."
[ "$(uname -s)" = Darwin ] || { echo "SKIP: the Edit chords are checked on macOS only"; exit 0; }
BIN=${1:-${CARGO_TARGET_DIR:-target}/debug/examples/drive}
[ -x "$BIN" ] || { echo "missing $BIN: cargo build -p mini-desktop --example drive" >&2; exit 2; }
command -v python3 >/dev/null || { echo "missing python3" >&2; exit 2; }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

MINI_DRIVE_PROFILE="$work/profile" python3 - "$BIN" <<'PY'
import atexit, json, re, subprocess, sys, time, urllib.request

APP = "dev.mini.canvas"
drive = subprocess.Popen([sys.argv[1], APP], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
atexit.register(lambda: drive.poll() is None and drive.kill())  # whatever goes wrong, no window is left behind


def finish(code, line):
    print(line)
    try:
        drive.stdin.write('{"op":"quit"}\n')
        drive.stdin.flush()
        drive.wait(timeout=5)
    except Exception:
        drive.kill()
    sys.exit(code)


def answer():
    line = drive.stdout.readline()
    if not line:
        finish(2, "the driver stopped: is the shell built (pnpm build) and the driver built after it?")
    return json.loads(line)


def cmd(op, **fields):
    drive.stdin.write(json.dumps({"op": op, **fields}) + "\n")
    drive.stdin.flush()
    got = answer()
    if "error" in got:
        finish(1, f"FAIL {op}: {got['error']}")
    return got["ok"]


def front():
    asn = subprocess.run(["lsappinfo", "front"], capture_output=True, text=True).stdout.strip()
    info = subprocess.run(["lsappinfo", "info", "-only", "pid", asn], capture_output=True, text=True).stdout
    found = re.search(r'"?pid"?\s*=\s*(\d+)', info)
    return found is not None and found.group(1) == str(drive.pid)


def os_key(key, *mods):
    if not front():
        finish(0, "SKIP: Mini's window is not in front, so the keys would not be its own")
    got = cmd("oskey", key=key, mods=list(mods))
    if not got["sent"]:
        if got["reason"] == "permission":
            finish(0, f"SKIP: {got['message']}")
        finish(1, f"FAIL oskey {key}: {got['message']}")
    time.sleep(0.5)


def mouse(*events):
    cmd("input", gap=40, events=[{"t": t, "x": x, "y": y} for t, x, y in events])


ready = answer()
if ready.get("id") != "ready" or "error" in ready:
    finish(2, f"the driver did not open {APP}: {ready.get('error')}")
host = ready["ok"]["hostUrl"]
token = cmd("http", method="POST", path=f"/api/v1/apps/{APP}/token", body={})["token"]


def kv(method, body):
    req = urllib.request.Request(f"{host}/api/v1/cap/storage.kv/{method}", data=json.dumps(body).encode(), method="POST",
                                 headers={"authorization": f"Bearer {token}", "content-type": "application/json"})
    return json.load(urllib.request.urlopen(req, timeout=10))


def shapes():
    """How many shapes the board holds: its entries that are not tombstones."""
    keys = [k for k in kv("list", {"prefix": "collab/v1/"}).get("keys", []) if "/canvas/e/" in k]
    values = [kv("get", {"key": k}).get("value") for k in keys]
    return sum(1 for v in values if isinstance(v, dict) and isinstance(v.get("value"), dict))


def page():
    return cmd("eval", expr="""(() => { const a = document.activeElement; return {
        selected: String(getSelection()).length,
        popovers: [...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')).filter((l) => /selection/i.test(l || '')),
        field: a && a.tagName === 'INPUT' ? { value: a.value, from: a.selectionStart, to: a.selectionEnd } : null }; })()""")


FRAME = "(() => { const f = document.querySelector('iframe'); if (!f) return null; const r = f.getBoundingClientRect(); return [r.left, r.top, r.width, r.height]; })()"
frame = None
for _ in range(40):
    frame = cmd("eval", expr=FRAME)
    if isinstance(frame, list) and frame[2] > 600 and frame[3] > 500:
        break
    time.sleep(0.25)
else:
    finish(1, f"FAIL setup: Canvas's frame did not open (saw {frame})")
time.sleep(1.0)
left, top, width, height = frame
if not front():
    finish(0, "SKIP: Mini's window is not in front, so the keys would not be its own")

# Three rectangles, drawn with the mouse. A drag that the board did not take is drawn again.
WANT = 3
for attempt in range(WANT * 3):
    if shapes() >= WANT:
        break
    x, y = left + 120 + 200 * (attempt % 3), top + 100 + 140 * (attempt // 3)
    mouse(("move", x - 60, y + 300), ("down", x - 60, y + 300), ("up", x - 60, y + 300))
    cmd("input", events=[{"t": "key", "key": "r"}])
    time.sleep(0.3)
    mouse(("move", x, y), ("down", x, y), ("move", x + 60, y + 40), ("move", x + 140, y + 90), ("up", x + 140, y + 90))
    time.sleep(1.0)
if shapes() != WANT:
    finish(1, f"FAIL setup: wanted {WANT} shapes on the board, found {shapes()}")

failures = []


def check(what, ok, saw):
    print(("ok   " if ok else "FAIL ") + what + ("" if ok else f" (saw {saw})"))
    if not ok:
        failures.append(what)


# Canvas: nothing selected, then Command-A through the OS. Backspace removes exactly what is selected.
empty = (left + width - 200, top + height - 150)
mouse(("move", *empty), ("down", *empty), ("up", *empty))
time.sleep(0.4)
os_key("a", "meta")
after = page()
check("Command-A in Canvas selects no page text", after["selected"] == 0 and not after["popovers"], after)
os_key("Backspace")
time.sleep(1.0)
left_over = shapes()
check(f"Command-A in Canvas selected all {WANT} shapes (Backspace then removed them)", left_over == 0, f"{left_over} of {WANT} left")

# A text field of the shell: the command bar, opened by its own chord, typed into through the OS.
os_key("k", "meta")
for c in "hello":
    os_key(c)
typed = page()["field"]
check("the command bar took the typed text", typed is not None and typed["value"] == "hello", typed)
os_key("a", "meta")
field = page()["field"]
check("Command-A in a text field selects the field's text", field is not None and (field["from"], field["to"]) == (0, 5), field)
os_key("Escape")

finish(1 if failures else 0, f"{len(failures)} failed" if failures else "the Edit chords reach the page: all checks passed")
PY
