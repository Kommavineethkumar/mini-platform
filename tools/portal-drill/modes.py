"""The drill's version-skew, downgrade and live-backup modes (drill.py --mode ...). Each runs in its own fresh dir under
SCRATCH/drill and passes its result through `x.check`, like the upgrade mode in drill.py.

  skew         the NEWER client (`--new` host) against the OLDER portal (`--old`): what works, what degrades, and that
               the data written across the skew still reads after the portal is upgraded to `--new`.
  downgrade    the portal `--new` seeds and upgrades the data, then `--old` is started on it: refused (the downgrade
               guard) or run. `--expect-refuse` makes "ran" a failure.
  live-backup  `backup.py --online` while the portal takes writes, then a restore from that copy."""
from contextlib import closing
import json, os, re, shutil, sqlite3, subprocess, threading, time
from pathlib import Path

from backup import backup

PW = "correct horse 12"


def find_id(v, key="id"):
    """The first `key` in a JSON value, depth first (responses wrap the object: {"task": {...}}, {"project": {...}})."""
    if isinstance(v, dict):
        if isinstance(v.get(key), str):
            return v[key]
        for c in v.values():
            r = find_id(c, key)
            if r:
                return r
    elif isinstance(v, list):
        for c in v:
            r = find_id(c, key)
            if r:
                return r
    return None


def task_of(v):
    """The task object in a task response, whichever way a portal version wraps it."""
    return (v.get("task") or v) if isinstance(v, dict) else {}


def migrations(db):
    """Names in the database's `schema_migrations`. Callers read it with the portal stopped (a read-only URI cannot
    open a cleanly closed WAL database: it would need to create the -shm file)."""
    c = sqlite3.connect(db)
    try:
        return {r[0] for r in c.execute("SELECT name FROM schema_migrations")}
    finally:
        c.close()


def try_portal(x, binary, data, log, wait=20):
    """Start a portal; (process, log text) when it answers /health, (None, log text) when it exits or never answers."""
    if x.deployment:
        return x.deployment.start("old" if binary == x.OLD else "new", data, log, allow_refusal=True)
    f = open(log, "w")
    p = subprocess.Popen([binary, "portal", "--data", data, "--listen", f"127.0.0.1:{x.PORT}", "--closed"], stdout=f,
                         stderr=subprocess.STDOUT)
    x.procs.append(p)
    end = time.time() + wait
    while time.time() < end:
        if p.poll() is not None:
            break
        if x.call(x.P, "GET", "/health")[0] == 200:
            return p, open(log).read()
        time.sleep(.2)
    if p.poll() is None:
        p.kill()
    p.wait(5)
    return None, open(log).read()


class Seed:
    """An operator (ad), org Acme, workspace Engineering, a teammate (cy) who joined from the host `host_bin`, and a task
    the operator made on the workspace board. `t` is the operator's portal token; `pr` calls the portal through cy's host."""

    def __init__(self, x, portal_bin, host_bin, d, tag, *portal_flags):
        self.x, self.d = x, d
        self.data = d + "/data"
        self.p = x.portal(portal_bin, self.data, d + f"/portal-{tag}.log", *portal_flags)
        m = re.search(r"Setup code:\s*(\S+)", open(d + f"/portal-{tag}.log").read())
        s, r = x.call(x.P, "POST", "/auth/register", {"email": "ad@acme.test", "name": "Ad", "password": PW,
                                                      "setupCode": m.group(1) if m else None})
        self.t = r.get("token") if isinstance(r, dict) else None
        s, o = x.call(x.P, "POST", "/orgs", {"name": "Acme"}, self.t)
        self.O = find_id(o)
        s, w = x.call(x.P, "POST", f"/orgs/{self.O}/workspaces", {"name": "Engineering"}, self.t)
        self.W = find_id(w)
        s, iv = x.call(x.P, "POST", f"/orgs/{self.O}/invites", {"email": "cy@acme.test", "role": "member", "workspaceIds": [self.W]}, self.t)
        self.hp, self.HT = x.host(host_bin, d + "/host")
        s, a = self.h("POST", "/accounts", {"portalUrl": x.account_url(host_bin), "inviteToken": (iv or {}).get("token"),
                                            "name": "Cy", "email": "cy@acme.test", "password": PW})
        self.AID = a.get("id") if isinstance(a, dict) else None
        s, tk = x.call(x.P, "POST", f"/workspaces/{self.W}/tasks", {"title": "Review the rollout notes"}, self.t)
        self.TID = find_id(tk)
        self.ok = bool(self.t and self.O and self.W and self.AID and self.TID)

    def h(self, m, pth, b=None):
        return self.x.call(self.x.H, m, pth, b, self.HT)

    def pr(self, m, pth, b=None):
        return self.h(m, f"/portal/{self.AID}/{pth}", b)

    def op(self, m, pth, b=None):
        return self.x.call(self.x.P, m, "/" + pth.lstrip("/"), b, self.t)

    def columns(self, board):
        s, bd = self.op("GET", board)
        return [col["id"] for col in ((bd or {}).get("board") or {}).get("columns") or []]


# ---------------------------------------------------------------- skew: newer client, older portal


def skew(x, d):
    c = x.check
    z = Seed(x, x.OLD, x.NEW, d, "old")
    c("skew: new client joins the old portal from an invite", z.ok, (z.AID, z.TID))
    # what works: open the shared task, read, patch, comment, a room message
    s, bd = z.pr("GET", f"workspaces/{z.W}/board")
    c("skew: new client opens the board and sees the shared task", s == 200 and any(t.get("id") == z.TID for t in bd.get("tasks", [])), s)
    s, t = z.pr("GET", f"tasks/{z.TID}")
    c("skew: new client reads the shared task", s == 200 and task_of(t).get("id") == z.TID, s)
    s, _ = z.pr("PATCH", f"tasks/{z.TID}", {"title": "Review the rollout notes (new client)"})
    s2, t = z.op("GET", f"tasks/{z.TID}")
    c("skew: new client patch lands; the operator sees it", s == 200 and "(new client)" in json.dumps(t), (s, s2))
    s, _ = z.pr("POST", f"tasks/{z.TID}/comments", {"body": "Looks right to me."})
    c("skew: new client comments", s == 200, s)
    s, cv = z.pr("POST", f"orgs/{z.O}/conversations", {"kind": "channel", "title": "rollout", "scope": {"kind": "workspace", "id": z.W}})
    CID = find_id(cv)
    s2, _ = z.pr("POST", f"orgs/{z.O}/conversations/{CID}/messages", {"body": "hello from the new client"})
    s3, hist = z.pr("GET", f"orgs/{z.O}/conversations/{CID}/messages")
    c("skew: new client posts a room message and reads it back from the old portal", s == 200 and s2 == 200 and "hello from the new client" in json.dumps(hist), (s, s2, s3))
    # what degrades: the guards this branch added live in the portal, so the old portal does not apply them
    cols = z.columns(f"/workspaces/{z.W}/board")
    first, done = (cols[0], cols[-1]) if cols else (None, None)
    s, _ = z.pr("POST", f"tasks/{z.TID}/move", {"column": done, "via": "Mini agent"})
    s2, t = z.op("GET", f"tasks/{z.TID}")
    finished = s == 200 and f'"{done}"' in json.dumps(t)
    c("skew: old portal does not refuse an agent finishing a task (server-side guard absent; recorded, not corrupt)", finished, (s, done))
    s, pj = z.op("POST", f"/workspaces/{z.W}/projects", {"name": "Launch"})
    PID = find_id(pj)
    s, pt = z.op("POST", f"/projects/{PID}/tasks", {"title": "Ship the launch post"})
    PTID = find_id(pt)
    s, _ = z.pr("POST", f"tasks/{z.TID}/dependencies", {"dependsOnTaskId": PTID})
    c("skew: old portal accepts a cross-board dependency (same-board rule absent; recorded)", s == 200, s)
    # the data written across the skew still reads once the portal is upgraded, and the new guards then apply
    x.stop(z.p)
    time.sleep(.5)
    p = x.portal(x.NEW, z.data, d + "/portal-new.log")
    s, t = z.pr("GET", f"tasks/{z.TID}")
    c("skew->upgrade: the skew-era task (cross-board dependency, agent-finished) still reads", s == 200 and task_of(t).get("id") == z.TID, s)
    s, hist = z.pr("GET", f"orgs/{z.O}/conversations/{CID}/messages")
    c("skew->upgrade: the room message survives", s == 200 and "hello from the new client" in json.dumps(hist), s)
    s, cm = z.op("GET", f"tasks/{z.TID}/comments")
    c("skew->upgrade: the comment survives", s == 200 and "Looks right to me." in json.dumps(cm), s)
    s, _ = z.pr("POST", f"tasks/{z.TID}/move", {"column": first})
    s2, _ = z.pr("POST", f"tasks/{z.TID}/move", {"column": done, "via": "Mini agent"})
    c("skew->upgrade: new portal now refuses an agent finishing a task", s == 200 and s2 == 403, (s, s2))
    s, pt2 = z.op("POST", f"/projects/{PID}/tasks", {"title": "Another launch task"})
    s, _ = z.pr("POST", f"tasks/{z.TID}/dependencies", {"dependsOnTaskId": find_id(pt2)})
    c("skew->upgrade: new portal now refuses a new cross-board dependency", s == 400, s)
    if x.deployment:
        x.stop(z.hp)
        z.hp, z.HT = x.host(x.OLD, d + "/host-old")
        s, acct = z.h("POST", "/accounts", {"portalUrl": x.account_url(x.OLD), "email": "cy@acme.test", "password": PW})
        aid = acct.get("id") if isinstance(acct, dict) else None
        c("old(plain side port): reconnects to upgraded portal", s == 200 and aid and
          z.h("POST", f"/accounts/{aid}/refresh")[0] == 200)
    x.stop(p)


# ---------------------------------------------------------------- downgrade


def downgrade(x, d, expect_refuse):
    c = x.check
    z = Seed(x, x.NEW, x.NEW, d, "new")
    c("downgrade: the newer portal seeds the data", z.ok)
    x.stop(z.p)
    x.stop(z.hp)
    time.sleep(.5)
    db = z.data + "/portal.db"
    before = migrations(db)
    p, log = try_portal(x, x.OLD, z.data, d + "/portal-downgraded.log")
    if p is None:
        c("downgrade: the older portal refuses the newer database", True)
        c("downgrade: the refusal says why (a newer portal migrated it)", "newer portal" in log, log.strip()[-300:])
        c("downgrade: the refused start changed no migrations", migrations(db) == before)
    else:
        s, t = z.op("GET", f"/tasks/{z.TID}")
        print("NOTE downgrade: the older portal RAN on the newer database; task read:", s, flush=True)
        c("downgrade: the older portal refuses the newer database", not expect_refuse, "ran" + (" (expected a refusal)" if expect_refuse else " (allowed for this pair)"))
        c("downgrade: data still reads on the older portal", s == 200 and task_of(t).get("id") == z.TID, s)
        x.stop(p)
        time.sleep(.5)
    p = x.portal(x.NEW, z.data, d + "/portal-renew.log")
    s, t = z.op("GET", f"/tasks/{z.TID}")
    c("downgrade: the newer portal still opens the data afterwards", s == 200 and task_of(t).get("id") == z.TID, s)
    x.stop(p)


# ---------------------------------------------------------------- live backup


def fixture_git(repo, *args):
    env = {"PATH": os.environ.get("PATH", os.defpath), "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull}
    subprocess.run(["git", "-C", repo, "-c", "core.hooksPath=" + os.devnull,
                    "-c", "user.name=Drill", "-c", "user.email=drill@example.test", *args],
                   env=env, check=True, timeout=10)


def indexed_commit(z, route, previous=None):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        status, body = z.op("GET", route)
        if status == 200 and not body.get("syncing") and not body.get("lastError"):
            commit = body.get("indexedCommit")
            if commit and commit != previous:
                return commit
        time.sleep(.1)
    return None


def live_backup(x, d):
    c = x.check
    flags = ("--federation", "--federation-insecure-local")
    z = Seed(x, x.NEW, x.NEW, d, "live", *flags)
    c("live: seeded", z.ok)
    if not z.ok:
        return
    well_known = "/.well-known/mini-portal"
    origin = f"http://127.0.0.1:{x.PORT}"
    s, identity = x.call(origin, "GET", well_known)
    c("live: federation publishes its fixture key", s == 200 and identity.get("keys"), s)

    local_path = Path("knowledge/local") / z.O / "notes"
    local_repo = Path(z.data) / local_path
    note = Path("org/recovery.md")
    (local_repo / note).parent.mkdir(parents=True)
    (local_repo / note).write_text("# Recovery fixture\n", encoding="utf-8")
    fixture_git(local_repo, "init", "-q", "--template=", "-b", "main")
    fixture_git(local_repo, "add", note)
    fixture_git(local_repo, "commit", "-qm", "Seed Knowledge")
    local_route = f"orgs/{z.O}/knowledge/repo"
    s, _ = z.op("PUT", local_route, {"url": "local:notes"})
    local_commit = indexed_commit(z, local_route) if s == 200 else None
    c("live: local Knowledge fixture is indexed", local_commit, s)

    s, ssh_org = z.op("POST", "orgs", {"name": "SSH fixture"})
    ssh_org_id = find_id(ssh_org)
    if s != 200 or not ssh_org_id:
        c("live: SSH Knowledge fixture is configured", False, s)
        return
    ssh_key = Path("knowledge/keys") / ssh_org_id / "fixture_key"
    known_hosts = Path("knowledge/known_hosts")
    (Path(z.data) / ssh_key).parent.mkdir(parents=True)
    (Path(z.data) / ssh_key).write_bytes(b"fixture only, no private key\n")
    (Path(z.data) / ssh_key).chmod(0o644)
    (Path(z.data) / known_hosts).write_bytes(b"# fixture known_hosts\n")
    ssh_route = f"orgs/{ssh_org_id}/knowledge/repo"
    ssh_config = {"url": "ssh://git@127.0.0.1:1/recovery-fixture.git", "sshKey": ssh_key.name}
    s, _ = z.op("PUT", ssh_route, ssh_config)
    c("live: SSH Knowledge fixture is configured", s == 200, s)

    acked, errors, stop = [], [], threading.Event()

    def writer():
        i = 0
        while not stop.is_set():
            s, _ = x.call(x.P, "POST", f"/tasks/{z.TID}/comments", {"body": f"write {i}"}, z.t)
            (acked if s == 200 else errors).append((i, s))
            i += 1
            time.sleep(.02)

    th = threading.Thread(target=writer, daemon=True)
    th.start()
    copy = Path(d) / "live-backup"
    comment_route = f"tasks/{z.TID}/comments"
    post_backup = "Comment created after the backup finished"
    try:
        time.sleep(1)
        n_before = len(acked)
        report = Path(backup(z.data, copy, online=True))
        n_after = len(acked)
        s, _ = z.op("POST", comment_route, {"body": post_backup})
        time.sleep(1)
    finally:
        stop.set()
        th.join(30)
    snapshot = copy / "portal.db"
    c("live: online backup produced a standalone snapshot and recorded backup health", snapshot.is_file() and
      not list(copy.glob("portal.db-*")) and json.loads(report.read_text())["takenAt"] > 0)
    c("live: the portal kept taking writes around the backup (no errors)",
      not errors and n_before > 0 and len(acked) > n_after and s == 200, (len(acked), errors[:3], s))
    with closing(sqlite3.connect(snapshot.as_uri() + "?mode=ro&immutable=1", uri=True)) as k:
        integ = k.execute("PRAGMA integrity_check").fetchone()[0]
        fk = k.execute("PRAGMA foreign_key_check").fetchall()
    c("live: integrity_check is ok on the copy", integ == "ok", integ)
    c("live: foreign_key_check is clean on the copy", not fk, fk[:3])
    if x.deployment:
        x.deployment.stop(kill=True)
    else:
        z.p.kill()
        z.p.wait(5)
    x.stop(z.hp)
    rd = Path(d) / "restored"
    shutil.copytree(copy, rd, symlinks=True)
    private_files = (rd / "federation-keys.json", rd / ssh_key)
    c("live-restore: backup is private and the source SSH key mode is unchanged",
      rd.stat().st_mode & 0o777 == 0o700 and all(path.is_file() and path.stat().st_mode & 0o777 == 0o600 for path in private_files)
      and (Path(z.data) / ssh_key).stat().st_mode & 0o777 == 0o644)
    c("live-restore: SSH key and known_hosts contents survive",
      all((rd / path).is_file() and (rd / path).read_bytes() == (Path(z.data) / path).read_bytes()
          for path in (ssh_key, known_hosts)))
    c("live-restore: derived Knowledge clones are omitted", not (rd / "knowledge/clones").exists())
    p = x.portal(x.NEW, rd, d + "/portal-restored.log", *flags)
    s, published = x.call(origin, "GET", well_known)
    c("live-restore: federation publishes the same identity and public keys", s == 200 and identity == published, s)
    s, r = x.call(x.P, "POST", "/auth/login", {"email": "ad@acme.test", "password": PW})
    z.t = r.get("token") if isinstance(r, dict) else None
    c("live-restore: operator signs in", s == 200 and z.t, s)
    s, cm = z.op("GET", comment_route)
    bodies = set(re.findall(r"write (\d+)", json.dumps(cm)))
    got = len(bodies)
    pre = {str(i) for i, _ in acked[:n_before]}
    c("live-restore: every write acknowledged before the backup started is in the copy", s == 200 and pre <= bodies, (n_before, got))
    c("live-restore: the comment created after backup is absent", s == 200 and post_backup not in json.dumps(cm), s)
    s, mb = z.op("GET", f"/orgs/{z.O}/members")
    c("live-restore: members intact", s == 200 and "cy@acme.test" in json.dumps(mb), s)
    s, au = z.op("GET", f"/orgs/{z.O}/audit")
    c("live-restore: audit reads", s == 200 and z.TID in json.dumps(au), s)
    s, ssh_status = z.op("GET", ssh_route)
    c("live-restore: SSH Knowledge config still names the restored key", s == 200 and
      all(ssh_status.get("repo", {}).get(k) == v for k, v in ssh_config.items()), s)
    restored_repo = rd / local_path
    restored_commit = None
    if local_commit and (restored_repo / note).is_file():
        (restored_repo / note).write_text("# Recovery fixture updated after restore\n", encoding="utf-8")
        fixture_git(restored_repo, "commit", "-qam", "Verify recovery")
        s, _ = z.op("POST", local_route + "/sync")
        if s == 200:
            restored_commit = indexed_commit(z, local_route, local_commit)
    c("live-restore: local Knowledge indexes a new commit from the restored repository",
      restored_commit)
    x.stop(p)
