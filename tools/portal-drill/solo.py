"""Solo first launch, headless: fresh MINI_HOME, `mini serve --port 7424`, then the calls the onboarding page makes.
usage: solo.py SCRATCH BINARY   (SCRATCH under a temp location, e.g. $(mktemp -d); the profile is SCRATCH/solo-home)"""
import json, sys, os, subprocess, time, urllib.request, urllib.error

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scratch  # noqa: E402

if len(sys.argv) != 3 or sys.argv[1] in ("-h", "--help"):
    sys.exit(__doc__)
S = scratch.check_scratch(sys.argv[1])
B = os.path.abspath(sys.argv[2])
if not os.access(B, os.X_OK):
    sys.exit(f"binary not found or not executable: {B}")
prof = scratch.prepare(S, "solo-home")
H = "http://127.0.0.1:7424/api/v1"
res = []


def check(n, ok, d=""):
    res.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + n, str(d)[:230], flush=True)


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


f = open(S + "/solo.log", "w")
t0 = time.time()
p = subprocess.Popen([B, "serve", "--port", "7424", "--profile", prof], stdout=f, stderr=subprocess.STDOUT,
                     env={**os.environ, "MINI_HOME": prof, "MINI_KEYSTORE": "keyfile"})
try:
    tok = None
    for _ in range(150):
        try:
            tok = json.load(open(prof + "/runtime.json"))["shellToken"]
            if call("GET", "/contexts", None, tok)[0] == 200:
                break
        except Exception:
            pass
        time.sleep(.2)
    check("host up on a blank profile", tok, "%.1fs" % (time.time() - t0))
    T = lambda m, pth, b=None: call(m, pth, b, tok)
    s, ctx = T("GET", "/contexts")
    check("a personal local workspace exists with no org/account", s == 200 and len(ctx["local"]) >= 1 and ctx["accounts"] == [], ctx)
    s, dp = T("GET", "/data-protection/status")
    check("data protection state", s == 200, dp)
    s, rk = T("GET", "/data-protection/recovery-key")
    check("recovery key available to show once", s == 200, {k: (v if k == "pending" else "...") for k, v in (rk or {}).items()} if isinstance(rk, dict) else rk)
    s, a = T("POST", "/data-protection/recovery-key/acknowledge", {})
    check("recovery key acknowledged", s == 200, a)
    s, d = T("GET", "/models/providers/discover")
    check("model discovery answers (nothing found is fine)", s == 200, d)
    s, cat = T("GET", "/catalog?context=current")
    check("local catalog lists first-party apps", s == 200 and len(cat) > 5, len(cat) if isinstance(cat, list) else cat)
    ws = ctx["local"][0]
    s, r = T("PATCH", f"/local/workspaces/{ws['id']}", {"name": "Sam's workspace"})
    check("rename the personal workspace", s == 200, r)
    starter = ["dashboard", "browser", "agent", "notes"]
    ids = [c["packageId"] for c in cat if c["packageId"].split(".")[-1] in starter]
    ok = 0
    for pid in ids:
        s, r = T("POST", "/apps/install", {"source": {"kind": "catalog", "from": "local", "packageId": pid}, "scope": {"kind": "user"}})
        if s == 200 and r.get("status") == "review":
            s, r = T("POST", "/apps/install/confirm", {"reviewId": r["review"]["id"], "grants": [c["id"] if isinstance(c, dict) else c for c in r["review"].get("capabilities", [])]})
        ok += s == 200 and r.get("status") == "installed"
        print("   install", pid, s, r.get("status") if isinstance(r, dict) else r)
    check("starter apps install", ok == len(ids) and ids, f"{ok}/{len(ids)}")
    s, apps = T("GET", "/apps")
    check("installed apps listed", s == 200 and len(apps) >= ok, len(apps))
    s, st = T("GET", "/settings")
    check("settings readable (agent.mode etc.)", s == 200, {k: v for k, v in list(st.items())[:4]} if isinstance(st, dict) else st)
    s, lp = T("GET", "/local-portal")
    print("   local-portal route:", s, str(lp)[:150])
finally:
    p.kill()
    print(f"\n{sum(res)}/{len(res)} passed")
sys.exit(0 if res and all(res) else 1)
