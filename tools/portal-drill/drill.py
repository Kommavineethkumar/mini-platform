"""Portal drill: upgrade (old binary -> new binary, same data dir) and backup/restore, each ending in a client reconnect.

usage: drill.py [--mode upgrade|migrate|skew|downgrade|live-backup] [--expect-refuse] [--old BIN] [--new BIN]
                [--portal-port N] [--host-port N] SCRATCH
       drill.py --self-test
The non-upgrade modes live in modes.py.

SCRATCH must be a directory under a temp location (e.g. $(mktemp -d)). The drill works in SCRATCH/drill, which it
empties first, but only when it made it (see scratch.py). Binaries default to SCRATCH/bin/mini-old and mini-new.
Exit status: 0 when every check passes, 1 when one fails, 2 on bad arguments."""
import argparse, json, sys, os, shutil, subprocess, time, urllib.request, urllib.error, re, signal

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pathlib import Path
import dtls
import scratch  # noqa: E402
from backup import backup  # noqa: E402  (the documented backup step: copies and records when it was taken)

ap = argparse.ArgumentParser(description="Portal upgrade and backup/restore drill against disposable data.")
ap.add_argument("scratch", nargs="?", help="a directory under a temp location; the drill uses SCRATCH/drill")
ap.add_argument("--old", help="the binary to seed with (default SCRATCH/bin/mini-old)")
ap.add_argument("--new", help="the binary to upgrade to (default SCRATCH/bin/mini-new)")
ap.add_argument("--portal-port", type=int, default=7434)
ap.add_argument("--host-port", type=int, default=7424)
ap.add_argument("--mode", choices=["upgrade", "migrate", "skew", "downgrade", "live-backup"], default="upgrade",
                help="upgrade (default) and backup/restore; migrate: upgrade that must apply at least one migration; "
                     "skew: newer client vs older portal; downgrade: --old on data --new upgraded; live-backup (see modes.py)")
ap.add_argument("--expect-refuse", action="store_true", help="downgrade: fail unless the older portal refuses to start")
ap.add_argument("--self-test", action="store_true", help="check the scratch-dir guard and exit; starts nothing")
ap.add_argument("--deploy", choices=["local", "docker-tls"], default="local")
ap.add_argument("--plain-side-port", type=int, default=7490, help="OLD host plain-HTTP side port")
ap.add_argument("--dry-run-docker", action="store_true", help="print the Docker lifecycle without starting services")
args = ap.parse_args()
if args.dry_run_docker and args.deploy != "docker-tls":
    ap.error("--dry-run-docker requires --deploy docker-tls")
if args.self_test:
    sys.exit(1 if scratch.self_test() else 0)
if not args.scratch:
    ap.error("SCRATCH is required (e.g. $(mktemp -d))")
S = scratch.check_scratch(args.scratch)
OLD = os.path.abspath(args.old or S + "/bin/mini-old")
NEW = os.path.abspath(args.new or S + "/bin/mini-new")
for b in (OLD, NEW):
    if not args.dry_run_docker and not os.access(b, os.X_OK):
        ap.error(f"binary not found or not executable: {b}")
D = scratch.prepare(S, "drill")
PORT = args.portal_port
HP = args.host_port
deployment = None
url = f"http://127.0.0.1:{PORT}"
if args.deploy == "docker-tls":
    if len({PORT, HP, args.plain_side_port}) != 3:
        ap.error("TLS, host and plain side ports must differ")
    if OLD == NEW:
        ap.error("use distinct OLD and NEW binary paths")
    deployment = dtls.Deployment(D, PORT, args.plain_side_port, args.dry_run_docker)
    url = deployment.url
    for role, binary in (("old", OLD), ("new", NEW)):
        deployment.build(role, binary)
    deployment.network()
P = url + "/portal/v1"
old_label = "old(plain side port)" if deployment else "old"


def account_url(binary):
    if deployment and binary == OLD:
        if "OLD host" not in deployment.actors:
            deployment.actors.append("OLD host")
        return deployment.plain_side_url
    return url


if args.dry_run_docker:
    phases = {"upgrade": ["old", "new", "new"], "migrate": ["old", "new", "new"],
              "downgrade": ["new", "old", "new"], "skew": ["old", "new"], "live-backup": ["new", "new"]}
    for i, role in enumerate(phases[args.mode]):
        restored = args.mode == "live-backup" and i == 1
        refusal = args.mode == "downgrade" and i == 1 and args.expect_refuse
        process, _ = deployment.start(role, Path(D) / ("restored" if restored else "data"),
                                      Path(D) / f"portal-{i}.log", allow_refusal=refusal)
        if process:
            deployment.stop(kill=args.mode == "live-backup" and i == 0)
    deployment.close()
    sys.exit(0)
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
        x = urllib.request.urlopen(r, timeout=30, context=deployment.context if deployment and base == P else None)
        return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"null")
    except Exception as e:
        return 0, str(e)


procs = []


def portal(binary, data, log, *flags):
    if deployment:
        if flags:
            raise ValueError("docker-tls deployment does not support portal flags")
        return deployment.start("old" if binary == OLD else "new", data, log)[0]
    f = open(log, "w")
    p = subprocess.Popen([binary, "portal", "--data", data, "--listen", f"127.0.0.1:{PORT}", "--closed", *flags],
                         stdout=f, stderr=subprocess.STDOUT)
    procs.append(p)
    for _ in range(100):
        if call(P, "GET", "/health")[0] == 200:
            return p
        time.sleep(.2)
    raise SystemExit("portal did not start: " + open(log).read()[-500:])


def stop(p):
    if deployment and p is deployment:
        deployment.stop()
        return
    p.send_signal(signal.SIGINT)
    p.wait(15)


def host(binary, prof):
    os.makedirs(prof, exist_ok=True)
    f = open(prof + ".log", "w")
    env = {**os.environ, "MINI_HOME": prof, "MINI_KEYSTORE": "keyfile"}
    if deployment and binary == NEW:
        env["MINI_PORTAL_CA_FILE"] = str(deployment.ca)
    p = subprocess.Popen([binary, "serve", "--port", str(HP), "--profile", prof], stdout=f, stderr=subprocess.STDOUT,
                         env=env)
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


import modes  # noqa: E402


class ModeDone(Exception):
    """A non-upgrade mode finished; skip the upgrade flow below."""


try:
    if args.mode != "upgrade" and args.mode != "migrate":
        x = argparse.Namespace(check=check, call=call, portal=portal, stop=stop, host=host, procs=procs, P=P, H=H, deployment=deployment, account_url=account_url, PORT=PORT, OLD=OLD, NEW=NEW)
        {"skew": lambda: modes.skew(x, D), "downgrade": lambda: modes.downgrade(x, D, args.expect_refuse),
         "live-backup": lambda: modes.live_backup(x, D)}[args.mode]()
        raise ModeDone
    old, new = OLD, NEW
    data = D + "/data"
    # ---- seed with the OLD binary
    p = portal(old, data, D + "/portal-old.log")
    m = re.search(r"Setup code:\s*(\S+)", open(D + "/portal-old.log").read())
    code = m.group(1) if m else None
    check("old: setup code printed", code)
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
    s, a = h("POST", "/accounts", {"portalUrl": account_url(old), "inviteToken": iv["token"], "name": "Cy", "email": "cy@acme.test", "password": "correct horse 12"})
    AID = a.get("id")
    check(f"{old_label}: teammate joined via invite from client", s == 200 and AID, s)
    s, r = h("POST", f"/accounts/{AID}/refresh")
    check(f"{old_label}: client refresh ok", s == 200)
    s, ctx = h("GET", "/contexts")
    acc = [x for x in ctx["accounts"] if x["id"] == AID][0]
    check(f"{old_label}: client sees org + workspace", [x["name"] for x in acc["orgs"]] == ["Acme"] and acc["orgs"][0]["workspaces"][0]["name"] == "Engineering")
    members_before = call(P, "GET", f"/orgs/{O}/members", None, tok)[1]
    # a shared review task made through the OLD client's portal proxy: the old client keeps using it after the upgrade
    pr = lambda m, pth, b=None: h(m, f"/portal/{AID}/{pth}", b)
    s, t = pr("POST", f"workspaces/{W}/tasks", {"title": "Review the rollout notes"})
    TID = (t.get("task") or {}).get("id")
    s2, _ = pr("POST", f"tasks/{TID}/move", {"column": "review"})
    check(f"{old_label}: client creates a shared review task", s == 200 and TID and s2 == 200, (s, s2))
    # ---- UPGRADE: stop old, cold backup, start NEW on the same dir; client stays connected
    stop(p)
    time.sleep(.5)
    backup(data, D + "/backup")  # also writes data/backup-report.json, which GET /admin/health reads
    applied_before = modes.migrations(data + "/portal.db")
    p = portal(new, data, D + "/portal-new.log")
    check("upgrade: new binary starts on old data dir", True)
    ran = sorted(modes.migrations(data + "/portal.db") - applied_before)
    print("NOTE upgrade: migrations applied by the new binary:", ran or "none", flush=True)
    if args.mode == "migrate":
        check("migrate: the new binary applied at least one migration", ran, ran)
    check("upgrade: no new setup code (operator exists)", "Setup code" not in open(D + "/portal-new.log").read())
    s, r = call(P, "GET", "/me", None, tok)
    check("upgrade: operator's old token still valid", s == 200, s)
    s, r = call(P, "POST", "/auth/login", {"email": "ad@acme.test", "password": "correct horse 12"})
    check("upgrade: password login works", s == 200, s)
    check("upgrade: members preserved", call(P, "GET", f"/orgs/{O}/members", None, tok)[1] == members_before)
    s, r = h("POST", f"/accounts/{AID}/refresh")
    check(f"{old_label}: existing client reconnects without re-login", s == 200, s)
    s, r = call(P, "POST", f"/orgs/{O}/invites", {"email": "dee@acme.test", "role": "member", "workspaceIds": [W]}, tok)
    check("upgrade: new writes work after upgrade", s == 200, s)
    # version skew: the OLD client against the NEW portal, on the shared-task read/patch path
    s, bd = pr("GET", f"workspaces/{W}/board")
    mine = [x for x in (bd.get("tasks") or []) if x.get("id") == TID]
    check(f"{old_label}: old client reopens the shared task once, still in review", s == 200 and len(mine) == 1 and mine[0].get("column") == "review", (s, mine))
    s, _ = pr("PATCH", f"tasks/{TID}", {"title": "Review the rollout notes (old client)"})
    s2, bd = call(P, "GET", f"/workspaces/{W}/board", None, tok)
    seen = [x.get("title") for x in (bd.get("tasks") or []) if x.get("id") == TID]
    check(f"{old_label}: old client's task edit lands on the new portal", s == 200 and seen == ["Review the rollout notes (old client)"], (s, seen))
    s, au = call(P, "GET", f"/orgs/{O}/audit?action=task.update", None, tok)
    rows = [x for x in (au.get("audit") or []) if x.get("targetId") == TID]
    cy = [m.get("id") or m.get("userId") for m in (members_before.get("members") or []) if m.get("email") == "cy@acme.test"]
    who = [(x.get("actor") or {}).get("email") or x.get("actorId") for x in rows]
    check("skew: the edit is in the audit log once, by the teammate", s == 200 and len(rows) == 1 and who[0] in ["cy@acme.test", *cy], (s, who))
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
    s, bd = call(P, "GET", f"/workspaces/{W}/board", None, tok)
    seen = [(x.get("title"), x.get("column")) for x in (bd.get("tasks") or []) if x.get("id") == TID]
    check("restore: the shared task is back as of the backup (once, pre-edit title, in review)", seen == [("Review the rollout notes", "review")], seen)
    s, inv = call(P, "GET", f"/orgs/{O}/invites", None, tok)
    emails = [i.get("email") for i in (inv if isinstance(inv, list) else inv.get("items", []))]
    check("restore: post-backup invite (dee) is gone, as expected", "dee@acme.test" not in emails, emails)
    s, r = h("POST", f"/accounts/{AID}/refresh")
    check(f"{old_label}: client reconnects (no re-login)", s == 200, s)
    s, r = call(P, "POST", "/auth/login", {"email": "cy@acme.test", "password": "correct horse 12"})
    check("restore: teammate can sign in fresh", s == 200, s)
    if deployment:
        stop(hp)
        hp, HT = host(new, D + "/host-new")
        s, account = h("POST", "/accounts", {"portalUrl": account_url(new), "email": "cy@acme.test",
                                             "password": modes.PW})
        aid = account.get("id") if isinstance(account, dict) else None
        check("new(TLS): teammate adds account and refreshes after restore",
              s == 200 and aid and h("POST", f"/accounts/{aid}/refresh")[0] == 200)
        deployment.stop()
except ModeDone:
    pass
finally:
    if deployment:
        (Path(D) / "deployment.json").write_text(json.dumps(deployment.metadata()))
        deployment.close()
    else:
        (Path(D) / "deployment.json").write_text(json.dumps(dict(
            deployment="local (NOT D4)", proxyImage=None, portalImages={}, caSha256=None,
            tlsPort=None, plainSidePort=None, plainSidePortActors=[])))
    for q in procs:
        try:
            q.kill()
        except Exception:
            pass
f = [n for n, ok in res if not ok]
print(f"\n{len(res) - len(f)}/{len(res)} passed; failed: {f}")
sys.exit(1 if f or not res else 0)
