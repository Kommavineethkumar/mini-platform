"""One app alone, headless: fresh MINI_HOME, `mini serve --port 7426`, install exactly APP_ID, report what is there.
usage: alone.py SCRATCH BINARY APP_ID   (SCRATCH under a temp location, e.g. $(mktemp -d); the profile is SCRATCH/alone-home)

Prints `ALONE <app_id> apps=<n> actions_declared=<n> actions_listed=<n> missing=<comma-separated action ids>` and exits 0.
Exits 2 when SCRATCH is refused, 1 when the host does not come up or the install does not finish."""
import json, sys, os, subprocess, time, urllib.request, urllib.error

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scratch  # noqa: E402

if len(sys.argv) != 4 or sys.argv[1] in ("-h", "--help"):
    sys.exit(__doc__)
try:
    S = scratch.check_scratch(sys.argv[1])
except SystemExit as e:
    print(e, file=sys.stderr)
    sys.exit(2)
B = os.path.abspath(sys.argv[2])
if not os.access(B, os.X_OK):
    sys.exit(f"binary not found or not executable: {B}")
APP = sys.argv[3]
prof = scratch.prepare(S, "alone-home")
H = "http://127.0.0.1:7426/api/v1"


def call(m, p, b=None, tok=None):
    hd = {"content-type": "application/json"}
    if tok:
        hd["authorization"] = "Bearer " + tok
    r = urllib.request.Request(H + p, method=m, data=json.dumps(b).encode() if b is not None else None, headers=hd)
    try:
        x = urllib.request.urlopen(r, timeout=60)
        return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")
    except Exception as e:
        return 0, str(e)


f = open(S + "/alone.log", "w")
p = subprocess.Popen([B, "serve", "--port", "7426", "--profile", prof], stdout=f, stderr=subprocess.STDOUT,
                     env={**os.environ, "MINI_HOME": prof, "MINI_KEYSTORE": "keyfile"})
code = 1
try:
    tok = None
    for _ in range(150):
        try:
            tok = json.load(open(prof + "/runtime.json"))["shellToken"]
            if call("GET", "/contexts", None, tok)[0] == 200:
                break
        except Exception:
            pass
        tok = None
        time.sleep(.2)
    if not tok:
        sys.exit(f"host did not come up; see {S}/alone.log")
    T = lambda m, pth, b=None: call(m, pth, b, tok)
    s, before = T("GET", "/apps")
    if s != 200 or before:
        print(f"   before install: {s} {[a.get('id') for a in before] if isinstance(before, list) else before}")
    s, r = T("POST", "/apps/install", {"source": {"kind": "catalog", "from": "local", "packageId": APP}, "scope": {"kind": "user"}})
    if s == 200 and r.get("status") == "review":
        s, r = T("POST", "/apps/install/confirm", {"reviewId": r["review"]["id"], "grants": [c["id"] if isinstance(c, dict) else c for c in r["review"].get("capabilities", [])]})
    if not (s == 200 and isinstance(r, dict) and r.get("status") == "installed"):
        sys.exit(f"install of {APP} did not finish: {s} {str(r)[:300]}")
    s, apps = T("GET", "/apps")
    if s != 200:
        sys.exit(f"GET /apps: {s} {str(apps)[:300]}")
    row = next((a for a in apps if a.get("id") == APP), None)
    if row is None or not row.get("enabled"):
        sys.exit(f"{APP} is not listed as enabled after install: {[(a.get('id'), a.get('enabled')) for a in apps]}")
    others = [a.get("id") for a in apps if a.get("id") != APP]
    if others:
        print(f"   also installed: {','.join(others)}")
    declared = [a["id"] for a in row["manifest"].get("actions", [])]
    s, acts = T("GET", "/actions")
    if s != 200:
        sys.exit(f"GET /actions: {s} {str(acts)[:300]}")
    listed = {a["id"] for a in acts if a.get("appId") == APP}
    foreign = sorted({a.get("appId") for a in acts if a.get("appId") != APP})
    if foreign:
        print(f"   actions from elsewhere: {','.join(str(x) for x in foreign)}")
    missing = [a for a in declared if a not in listed]
    print(f"ALONE {APP} apps={len(apps)} actions_declared={len(declared)} actions_listed={len(listed)} missing={','.join(missing)}", flush=True)
    code = 0
finally:
    p.kill()
sys.exit(code)
