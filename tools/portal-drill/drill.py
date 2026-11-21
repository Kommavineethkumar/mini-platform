"""Portal drill: upgrade (old binary -> new binary, same data dir) and backup/restore, each ending in a client reconnect.
usage: drill.py SCRATCH   (needs SCRATCH/bin/mini-old and mini-new). Disposable dirs under SCRATCH/drill/."""
import json, sys, os, shutil, subprocess, time, urllib.request, urllib.error, re, signal
from backup import backup

S = sys.argv[1]
D = S + "/drill"
shutil.rmtree(D, ignore_errors=True)
os.makedirs(D)
PORT = 7434
HP = 7424
P = f"http://127.0.0.1:{PORT}/portal/v1"
H = f"http://127.0.0.1:{HP}/api/v1"
res = []


def check(name, ok, detail=""):
    res.append((name, bool(ok)))
    print(("PASS " if ok else "FAIL ") + name, detail, flush=True)


def call(base, m, p, body=None, tok=None):
    hd = {"content-type": "application/json"}
    if tok:
        hd["authorization"] = "Bearer " + tok
    r = urllib.request.Request(base + p, method=m, data=json.dumps(body).encode() if body is not None else None, headers=hd)
    try:
        x = urllib.request.urlopen(r, timeout=30)
        return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")
    except Exception as e:
        return 0, str(e)


procs = []


def portal(binary, data, log):
    f = open(log, "w")
    p = subprocess.Popen([binary, "portal", "--data", data, "--listen", f"127.0.0.1:{PORT}", "--closed"], stdout=f, stderr=subprocess.STDOUT)
    procs.append(p)
    for _ in range(100):
        if call(P, "GET", "/health")[0] == 200:
            return p
        time.sleep(.2)
    raise SystemExit("portal did not start: " + open(log).read()[-500:])


def stop(p):
    p.send_signal(signal.SIGINT)
    p.wait(15)


def host(binary, prof):
    os.makedirs(prof, exist_ok=True)
    f = open(prof + ".log", "w")
    p = subprocess.Popen([binary, "serve", "--port", str(HP), "--profile", prof], stdout=f, stderr=subprocess.STDOUT,
                         env={**os.environ, "MINI_HOME": prof, "MINI_KEYSTORE": "keyfile"})
    procs.append(p)
    for _ in range(150):
        try:
            tok = json.load(open(prof + "/runtime.json"))["shellToken"]
            if call(H, "GET", "/contexts", None, tok)[0] == 200:
                return p, tok
        except Exception:
            pass
        time.sleep(.2)
    raise SystemExit("host did not start")


try:
    old, new = S + "/bin/mini-old", S + "/bin/mini-new"
    data = D + "/data"
    # ---- seed with the OLD binary
    p = portal(old, data, D + "/portal-old.log")
    m = re.search(r"Setup code:\s*(\S+)", open(D + "/portal-old.log").read())
    code = m.group(1) if m else None
    check("old: setup code printed", code, code)
    s, r = call(P, "POST", "/auth/register", {"email": "ad@acme.test", "name": "Ad", "password": "correct horse 12", "setupCode": code})
    tok = r["token"]
    check("old: operator registered", s == 200 and r["user"]["isOperator"])
    s, o = call(P, "POST", "/orgs", {"name": "Acme"}, tok)
    O = o["org"]["id"]
    s, w = call(P, "POST", f"/orgs/{O}/workspaces", {"name": "Engineering"}, tok)
    W = w["workspace"]["id"]
    s, iv = call(P, "POST", f"/orgs/{O}/invites", {"email": "cy@acme.test", "role": "member", "workspaceIds": [W]}, tok)
    hp, HT = host(old, D + "/host")
    h = lambda m, pth, b=None: call(H, m, pth, b, HT)
    s, a = h("POST", "/accounts", {"portalUrl": f"http://127.0.0.1:{PORT}", "inviteToken": iv["token"], "name": "Cy", "email": "cy@acme.test", "password": "correct horse 12"})
    AID = a.get("id")
    check("old: teammate joined via invite from client", s == 200 and AID, s)
    s, r = h("POST", f"/accounts/{AID}/refresh")
    check("old: client refresh ok", s == 200)
    s, ctx = h("GET", "/contexts")
    acc = [x for x in ctx["accounts"] if x["id"] == AID][0]
    check("old: client sees org + workspace", [x["name"] for x in acc["orgs"]] == ["Acme"] and acc["orgs"][0]["workspaces"][0]["name"] == "Engineering")
    members_before = call(P, "GET", f"/orgs/{O}/members", None, tok)[1]
    # ---- UPGRADE: stop old, cold backup, start NEW on the same dir; client stays connected
    stop(p)
    time.sleep(.5)
    backup(data, D + "/backup")  # also writes backup-report.json, which the Portal health console reads
    p = portal(new, data, D + "/portal-new.log")
    check("upgrade: new binary starts on old data dir", True)
    check("upgrade: no new setup code (operator exists)", "Setup code" not in open(D + "/portal-new.log").read())
    s, r = call(P, "GET", "/me", None, tok)
    check("upgrade: operator's old token still valid", s == 200, s)
    s, r = call(P, "POST", "/auth/login", {"email": "ad@acme.test", "password": "correct horse 12"})
    check("upgrade: password login works", s == 200, s)
    check("upgrade: members preserved", call(P, "GET", f"/orgs/{O}/members", None, tok)[1] == members_before)
    s, r = h("POST", f"/accounts/{AID}/refresh")
    check("upgrade: existing client reconnects without re-login", s == 200, s)
    s, r = call(P, "POST", f"/orgs/{O}/invites", {"email": "dee@acme.test", "role": "member", "workspaceIds": [W]}, tok)
    check("upgrade: new writes work after upgrade", s == 200, s)
    # ---- BACKUP/RESTORE: lose the dir, restore the pre-upgrade cold copy
    stop(p)
    shutil.rmtree(data)
    check("restore: data dir lost", not os.path.exists(data))
    shutil.copytree(D + "/backup", data)
    p = portal(new, data, D + "/portal-restored.log")
    check("restore: portal starts from backup", True)
    s, r = call(P, "GET", "/me", None, tok)
    check("restore: operator token survives restore", s == 200, s)
    check("restore: members intact", call(P, "GET", f"/orgs/{O}/members", None, tok)[1] == members_before)
    s, inv = call(P, "GET", f"/orgs/{O}/invites", None, tok)
    emails = [i.get("email") for i in (inv if isinstance(inv, list) else inv.get("items", []))]
    check("restore: post-backup invite (dee) is gone, as expected", "dee@acme.test" not in emails, emails)
    s, r = h("POST", f"/accounts/{AID}/refresh")
    check("restore: client reconnects (no re-login)", s == 200, s)
    s, r = call(P, "POST", "/auth/login", {"email": "cy@acme.test", "password": "correct horse 12"})
    check("restore: teammate can sign in fresh", s == 200, s)
finally:
    for q in procs:
        try:
            q.kill()
        except Exception:
            pass
f = [n for n, ok in res if not ok]
print(f"\n{len(res) - len(f)}/{len(res)} passed; failed: {f}")
