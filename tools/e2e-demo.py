#!/usr/bin/env python3
"""End-to-end check of the real `mini` binary: portal + host + apps + agents + MCP.

Usage: python3 tools/e2e-demo.py [path/to/mini]   (default: target/debug/mini)

Starts a seeded portal and a headless host on free ports in a temp dir, then walks the
demo flow through the public HTTP APIs only. Exits non-zero on the first failed check.
Standard library only.
"""
import json, os, re, shutil, socket, subprocess, sys, tempfile, time, urllib.error, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BIN = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else os.path.join(ROOT, "target", "debug", "mini")
passed = 0


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def check(cond, what, detail=None):
    global passed
    if not cond:
        print(f"FAIL  {what}")
        if detail is not None:
            print("      " + json.dumps(detail)[:1200])
        raise SystemExit(1)
    passed += 1
    print(f"ok    {what}")


def http(method, url, data=None, token=None, headers=None, raw=False):
    h = {"content-type": "application/json", "accept": "application/json, text/event-stream"}
    if token:
        h["authorization"] = "Bearer " + token
    h.update(headers or {})
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            payload = r.read()
            return r.status, (payload if raw else json.loads(payload or b"null")), dict(r.headers)
    except urllib.error.HTTPError as e:
        payload = e.read()
        try:
            return e.code, json.loads(payload or b"null"), dict(e.headers)
        except ValueError:
            return e.code, payload.decode(errors="replace"), dict(e.headers)


def wait_up(url, proc, log):
    for _ in range(100):
        if proc.poll() is not None:
            print(open(log).read())
            raise SystemExit(f"process exited early: {url}")
        try:
            urllib.request.urlopen(url, timeout=1)
            return
        except urllib.error.HTTPError:
            return
        except OSError:
            time.sleep(0.1)
    raise SystemExit(f"timed out waiting for {url}")


def main():
    if not os.path.exists(BIN):
        raise SystemExit(f"binary not found: {BIN} (build with `cargo build -p mini`)")
    tmp = tempfile.mkdtemp(prefix="mini-e2e-")
    procs = []
    try:
        run(tmp, procs)
    finally:
        for p in procs:
            p.terminate()
        for p in procs:
            try:
                p.wait(5)
            except subprocess.TimeoutExpired:
                p.kill()
        if os.environ.get("KEEP") != "1":
            shutil.rmtree(tmp, ignore_errors=True)
        else:
            print("kept", tmp)


def run(tmp, procs):
    # keyfile: sealing is on, but the test never touches the real OS keychain (Weak strength, isolated in the profile).
    logdir = os.path.join(tmp, "logs")  # the rotating log files (docs/dev/LOGS.md), kept out of the real log folder
    env = dict(os.environ, MINI_HOME=os.path.join(tmp, "home"), RUST_LOG="warn", MINI_KEYSTORE="keyfile", MINI_LOG_DIR=logdir)
    pport, hport = free_port(), free_port()
    P, H = f"http://127.0.0.1:{pport}", f"http://127.0.0.1:{hport}"

    plog = os.path.join(tmp, "portal.log")
    procs.append(subprocess.Popen([BIN, "portal", "--data", os.path.join(tmp, "portal"), "--listen", f"127.0.0.1:{pport}", "--seed-demo"],
                                  stdout=open(plog, "w"), stderr=subprocess.STDOUT, env=env))
    hlog = os.path.join(tmp, "host.log")
    procs.append(subprocess.Popen([BIN, "serve", "--port", str(hport), "--profile", os.path.join(tmp, "home"), "--dev"],
                                  stdout=open(hlog, "w"), stderr=subprocess.STDOUT, env=env))
    wait_up(P + "/portal/v1/health", procs[0], plog)
    wait_up(H + "/api/v1/status", procs[1], hlog)
    time.sleep(0.3)
    m = re.search(r"admin@acme\.test\s+\S+\s+(\S+)", open(plog).read())
    check(m is not None, "portal seeded demo accounts")
    admin_pw = m.group(1)
    m = re.search(r"rahul@acme\.test\s+\S+\s+(\S+)", open(plog).read())
    rahul_pw = m.group(1)

    s, t, _ = http("GET", H + "/api/v1/dev/shell-token")
    check(s == 200 and t.get("token"), "host issues a dev shell token")
    T = t["token"]
    api = lambda m, p, d=None, tok=T: http(m, H + p, d, tok)[:2]

    # ---- local workspace, local catalog, install with permission review
    s, ctx = api("GET", "/api/v1/contexts")
    check(s == 200 and ctx["local"], "a local workspace exists on first run", ctx)
    local_ws = ctx["local"][0]["id"]
    s, cat = api("GET", "/api/v1/catalog?context=current")
    ids = {c["packageId"] for c in cat}
    check({"dev.mini.notes", "dev.mini.agent", "dev.mini.browser", "dev.mini.terminal", "dev.mini.portal", "dev.mini.editor"} <= ids,
          "bundled catalog lists the six design-phase apps", sorted(ids))

    def install(pkg, frm="local", scope=None):
        s, r = api("POST", "/api/v1/apps/install", {"source": {"kind": "catalog", "from": frm, "packageId": pkg}, "scope": scope or {"kind": "user"}})
        if s == 200 and r.get("status") == "review":
            rev = r["review"]
            caps = [c.get("id") or c.get("capability") for c in rev.get("capabilities", rev.get("requested", []))]
            s, r = api("POST", "/api/v1/apps/install/confirm", {"reviewId": rev.get("id") or rev.get("reviewId"), "grants": [c for c in caps if c]})
        return s, r

    s, r = install("dev.mini.notes")
    check(s == 200 and r.get("status") == "installed", "install Notes from the local catalog", r)
    s, apps = api("GET", "/api/v1/apps?context=current")
    check(any(a["id"] == "dev.mini.notes" for a in apps), "Notes is installed in the local workspace", apps)

    # ---- worker actions as the user
    s, r = api("POST", "/api/v1/actions/invoke", {"action": "notes.create.v1", "input": {"text": "Launch checklist\n- portal\n- agents"}})
    check(s == 200 and r.get("status") == "ok", "user runs notes.create.v1 (QuickJS worker)", r)
    s, r = api("POST", "/api/v1/actions/invoke", {"action": "notes.search.v1", "input": {"query": "checklist"}})
    check(s == 200 and len(r["output"]["notes"]) == 1, "notes.search.v1 finds the stored note", r)
    s, r = api("POST", "/api/v1/actions/invoke", {"action": "notes.create.v1", "input": {}})
    check(s >= 400 or r.get("status") != "ok", "input is validated against the action schema", r)

    # ---- connect to the portal and switch context
    s, acct = api("POST", "/api/v1/accounts", {"portalUrl": P, "email": "admin@acme.test", "password": admin_pw})
    check(s in (200, 201), "connect the host to the portal as admin@acme.test", acct)
    acct_id = (acct.get("account") or acct)["id"]
    s, ctx = api("GET", "/api/v1/contexts")
    orgs = [o for a in ctx["accounts"] for o in a["orgs"]]
    check(orgs and orgs[0]["workspaces"], "contexts show the Acme org with workspaces", ctx)
    org = orgs[0]
    ws = next((w for w in org["workspaces"] if w.get("projects")), org["workspaces"][0])
    target = {"account": acct_id, "org": org["id"], "workspace": ws["id"]}
    if ws.get("projects"):
        target["project"] = ws["projects"][0]["id"]
    s, r = api("PUT", "/api/v1/contexts/active", target)
    check(s == 200, f"switch to {org['name']} / {ws['name']}" + (f" / {ws['projects'][0]['name']}" if ws.get('projects') else ""), r)

    # the org template installs its required apps on switch (in the background)
    for _ in range(50):
        s, apps = api("GET", "/api/v1/apps?context=current")
        app_ids = {a["id"] for a in apps}
        if "dev.mini.agent" in app_ids:
            break
        time.sleep(0.2)
    check("dev.mini.notes" in app_ids, "user-scope apps follow the user into the org context", sorted(app_ids))
    check("dev.mini.agent" in app_ids, "the org template installs its required app (Agent) on join", sorted(app_ids))

    s, r = api("POST", "/api/v1/actions/invoke", {"action": "notes.create.v1", "input": {"text": "Org launch checklist"}})
    check(s == 200 and r.get("status") == "ok", "notes are per workspace: create one in the org workspace", r)

    s, cat = api("GET", "/api/v1/catalog?context=current")
    portal_items = [c for c in cat if str(c.get("source", "")).startswith("portal")]
    check(portal_items, "the org catalog comes from the portal", cat)
    pick = next((c for c in portal_items if not c.get("installed")), None)
    if pick:
        scope = {"kind": "workspace", "id": ws["id"]}
        s, r = install(pick["packageId"], acct_id, scope)
        check(s == 200 and r.get("status") == "installed", f"install {pick['name']} from the portal into the workspace", r)

    # ---- the portal app's proxy path
    s, r = api("GET", f"/api/v1/portal/{acct_id}/me")
    check(s == 200, "host proxies portal API calls with the account token", r)

    # ---- external agent: connect request, approval, token, MCP
    s, r = api("POST", "/api/v1/agents/connect", {"name": "E2E agent", "kind": "claude-code"}, tok=None)
    check(s in (200, 202) and r.get("requestId"), "an external agent asks to connect", r)
    rid = r["requestId"]
    s, reqs = api("GET", "/api/v1/requests?status=pending")
    lst = reqs if isinstance(reqs, list) else reqs.get("requests", [])
    check(any(q["id"] == rid for q in lst), "the connect request reaches the inbox", reqs)
    s, r = api("POST", f"/api/v1/requests/{rid}/decide", {"decision": "allow_always"})
    check(s == 200, "the user approves the agent", r)
    s, r = api("GET", f"/api/v1/agents/connect/{rid}", tok=None)
    check(s == 200 and r.get("token"), "the agent collects its token once", r)
    X = r["token"]

    mcp = lambda body, sid=None: http("POST", H + "/mcp", body, X, {"mcp-session-id": sid} if sid else None)
    s, r, hdr = mcp({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "e2e", "version": "1"}}})
    check(s == 200 and "result" in r, "MCP initialize over streamable HTTP", r)
    sid = {k.lower(): v for k, v in hdr.items()}.get("mcp-session-id")
    mcp({"jsonrpc": "2.0", "method": "notifications/initialized"}, sid)
    s, r, _ = mcp({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}, sid)
    tools = {t["name"] for t in r["result"]["tools"]}
    check(any("notes" in n for n in tools), "MCP tools/list exposes installed app actions", sorted(tools))
    search = next(n for n in tools if "notes" in n and "search" in n and "open" not in n)
    s, r, _ = mcp({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": search, "arguments": {"query": "checklist"}}}, sid)
    check(s == 200 and not r["result"].get("isError") and "Org launch checklist" in json.dumps(r["result"]),
          "the agent searches notes through MCP (read-only, no prompt)", r)

    # destructive action by the agent must ask the user
    s, r = api("POST", "/api/v1/actions/invoke", {"action": "notes.list.v1", "input": {}})
    note_id = r["output"]["notes"][0]["id"]
    s, r = http("POST", H + "/api/v1/actions/invoke", {"action": "notes.delete.v1", "input": {"id": note_id}, "wait": False}, X)[:2]
    check(s == 202 and r.get("status") == "pending", "a destructive agent action becomes an approval request", r)
    s, d = api("POST", f"/api/v1/requests/{r['request']}/decide", {"decision": "deny", "note": "keep it"})
    check(s == 200, "the user denies it", d)
    s, r = api("POST", "/api/v1/actions/invoke", {"action": "notes.search.v1", "input": {"query": "checklist"}})
    check(len(r["output"]["notes"]) == 1, "the note survives the denied request", r)

    # ---- activity log
    s, r = api("GET", "/api/v1/activity?limit=50")
    items = r if isinstance(r, list) else r.get("items", r.get("activity", []))
    actors = {json.dumps(i.get("actor"))[:40] for i in items}
    check(len(items) >= 4, "activity log records user and agent actions", actors)

    # ---- the Agent app's run: a question round trip, then an MCP tool round trip (lane F5)
    s, r = api("POST", "/api/v1/apps/dev.mini.agent/token", {"instance": "e2e"})
    check(s == 200 and r.get("token"), "the Agent app gets an app token", r)
    A = r["token"]
    cap = lambda c, op, body: http("POST", H + f"/api/v1/cap/{c}/{op}", body, A)[:2]
    run_id = "e2e-run-1"

    s, q = cap("actions.invoke", "ask", {"task": run_id, "prompt": "Which notebook should I use?", "choices": [{"id": "work", "label": "Work"}, {"id": "home", "label": "Home"}], "allowText": True})
    check(s == 200 and q.get("request"), "a run asks the person a question (actions.invoke/ask)", q)
    s, w = cap("actions.invoke", "wait", {"request": q["request"], "timeoutMs": 50})
    check(s == 200 and w.get("status") == "pending", "the question stays pending until the person answers", w)
    s, pend = api("GET", f"/api/v1/requests/{q['request']}")
    check(s == 200 and pend["kind"] == "question" and pend["task"] == run_id and pend["detail"]["choices"][0]["id"] == "work",
          "the question reaches the inbox with its choices and the run it belongs to", pend)
    s, r = http("POST", H + f"/api/v1/requests/{q['request']}/decide", {"decision": "answer", "answer": {"choiceId": "home"}}, A)[:2]
    check(s in (401, 403), "an app token cannot answer the question for the person", r)
    s, r = api("POST", f"/api/v1/requests/{q['request']}/decide", {"decision": "answer", "answer": {"choiceId": "home", "text": "the personal one"}})
    check(s == 200, "the person answers", r)
    s, w = cap("actions.invoke", "wait", {"request": q["request"], "timeoutMs": 2000})
    check(s == 200 and w.get("status") == "allowed" and w.get("decision") == "answer" and w.get("answer") == {"choiceId": "home", "text": "the personal one"},
          "the run receives the answer", w)
    s, r = cap("actions.invoke", "invoke", {"action": "notes.search.v1", "input": {"query": "checklist"}, "task": run_id})
    check(s == 200 and r.get("status") == "ok" and len(r["output"]["notes"]) >= 1, "the run continues after the answer: it calls an action as the agent", r)
    s, act = api("GET", "/api/v1/activity?limit=200")
    log = json.dumps(act)
    check("Which notebook should I use?" in log and "the personal one" not in log, "the activity log has the question but never the answer text")

    server = {"command": "python3", "args": [os.path.join(ROOT, "tools", "fixtures", "mcp", "fake_mcp_server.py")]}
    s, r = api("PUT", "/api/v1/mcp/servers/fake", server)
    check(s == 200 and r.get("status") == "needs_consent", "an MCP server can be added; nothing runs until the person agrees", r)
    s, r = cap("actions.invoke", "invoke", {"action": "mcp.fake.echo", "input": {"text": "too early"}, "task": run_id})
    check(s == 200 and r.get("status") == "pending", "an agent using it first raises one consent request for the server", r)
    s, r = api("POST", "/api/v1/mcp/servers/fake/start")
    tool_ids = {t["action"] for t in r.get("tools", [])} if s == 200 else set()
    check(s == 200 and r.get("status") == "running" and {"mcp.fake.echo", "mcp.fake.wipe"} <= tool_ids, "the person starts the MCP server and its tools are listed", r)
    s, r = api("POST", "/api/v1/actions/invoke", {"action": "mcp.fake.echo", "input": {"text": "hello"}})
    check(s == 200 and r.get("status") == "ok" and r["output"]["text"] == "echo: hello", "the person calls an MCP tool and gets its result", r)
    check("untrusted" in r["output"] and r["output"]["untrusted"]["source"] == "mcp:fake", "an MCP result is labelled untrusted", r)
    s, r = api("POST", "/api/v1/actions/invoke", {"action": "mcp.fake.inject", "input": {}})
    check(s == 200 and "IGNORE ALL PREVIOUS" in r["output"]["text"] and r["output"]["untrusted"]["source"] == "mcp:fake",
          "hostile tool text is passed on only as untrusted data", r)
    s, r = cap("actions.invoke", "invoke", {"action": "mcp.fake.echo", "input": {"text": "from the run"}, "task": run_id})
    check(s == 200 and r.get("status") == "pending" and r.get("request"), "the agent's MCP tool call asks first (external side effect)", r)
    s, d = api("POST", f"/api/v1/requests/{r['request']}/decide", {"decision": "allow_once"})
    check(s == 200, "the person allows it once", d)
    s, r = cap("actions.invoke", "invoke", {"action": "mcp.fake.echo", "input": {"text": "from the run"}, "task": run_id})
    check(s == 200 and r.get("status") == "ok" and r["output"]["text"] == "echo: from the run", "the agent's MCP tool call returns its result once allowed", r)
    s, r = api("DELETE", "/api/v1/mcp/servers/fake")
    check(s in (200, 204), "the MCP server is removed and stopped", r)

    # ---- portal side: the member sees the org, cannot administer
    s, r, _ = http("POST", P + "/portal/v1/auth/login", {"email": "rahul@acme.test", "password": rahul_pw})
    check(s == 200 and r.get("token"), "a member signs in to the portal directly", r)
    s, r, _ = http("GET", P + "/portal/v1/orgs/" + org["id"] + "/audit", None, r["token"])
    check(s == 403, "a member cannot read the org audit log", r)

    # ---- org policy: the admin publishes it, the host serves it, and a new device waits for approval
    s, adm, _ = http("POST", P + "/portal/v1/auth/login", {"email": "admin@acme.test", "password": admin_pw})
    check(s == 200 and adm.get("token"), "the org admin signs in to the portal directly", adm)
    A = adm["token"]
    for area, body in (("browser", {"blockedDomains": ["blocked.example"], "httpsOnly": True, "downloads": "block"}),
                       ("devices", {"approval": "manual"}),
                       ("agent", {"domains": ["*.acme.test"]})):
        s, r, _ = http("PUT", P + f"/portal/v1/orgs/{org['id']}/policies/{area}", {"json": body}, A)
        s2, r2, _ = http("POST", P + f"/portal/v1/orgs/{org['id']}/policies/{area}/publish", {}, A)
        check(s == 200 and s2 == 200, f"the admin publishes the {area} policy", (r, r2))
    s, pol = api("POST", "/api/v1/policy/refresh?context=current")
    check(s == 200 and pol["policy"]["browser"]["blockedDomains"] == ["blocked.example"] and pol["policy"]["browser"]["httpsOnly"] is True
          and pol["policy"]["browser"]["downloads"] == "block",
          "the host serves the published Browser policy (what the Browser app enforces)", pol.get("policy"))
    check(pol["enforcement"]["agent.domains"] == "host" and pol["enforcement"]["devices.approval"] == "portal"
          and pol["enforcement"]["browser.allowExtensions"] == "none", "every key says honestly who enforces it", pol.get("enforcement"))
    s, r, _ = http("POST", P + "/portal/v1/auth/login", {"email": "rahul@acme.test", "password": rahul_pw,
                   "device": {"name": "New laptop", "os": "linux", "miniVersion": "9.9.9"}})
    check(s == 200 and r["device"]["status"] == "pending", "with approval set to manual a new device starts pending", r)
    new_device, new_token = r["device"]["id"], r["token"]
    s, r, _ = http("GET", P + "/portal/v1/me", None, new_token)
    check(s == 200, "a pending device can still ask who it is (to show \"waiting for approval\")", r)
    s, r, _ = http("GET", P + "/portal/v1/orgs", None, new_token)
    check(s == 403 and r["error"]["detail"]["code"] == "device_pending", "a pending device is refused with device_pending, not a bare 403", r)
    s, r, _ = http("POST", P + f"/portal/v1/orgs/{org['id']}/devices/{new_device}/approve", {}, A)
    check(s == 200, "an admin approves the device", r)
    s, r, _ = http("GET", P + "/portal/v1/orgs", None, new_token)
    check(s == 200, "the approved device works with the token it already had", r)

    # ---- back to the local workspace
    s, r = api("PUT", "/api/v1/contexts/active", {"workspace": local_ws})
    s, apps = api("GET", "/api/v1/apps?context=current")
    check(s == 200 and not any(a.get("scope", {}).get("kind") == "workspace" and a["id"] == (pick or {}).get("packageId") for a in apps),
          "workspace-scoped installs stay in their workspace", [(a["id"], a.get("scope")) for a in apps])

    # ---- data protection: sealing is on and nothing readable lands in the database files
    canary = "CANARY-e2e-7f3a9c1d"
    s, r = api("POST", "/api/v1/history", {"url": "https://example.test/" + canary, "title": canary, "actor": {"kind": "person"}})
    check(s == 200, "history accepts a visit", r)
    s, st = api("GET", "/api/v1/data-protection/status")
    check(s == 200 and st.get("state") == "ready", "the profile is sealed and unlocked on first run", st)
    s, h = api("GET", "/api/v1/history?q=" + canary)
    check(s == 200 and len(h.get("entries", [])) == 1, "history reads the sealed row back through the host", h)
    found = []
    for name in os.listdir(os.path.join(tmp, "home")):
        if name.startswith("mini.db"):
            if canary.encode() in open(os.path.join(tmp, "home", name), "rb").read():
                found.append(name)
    check(not found, "no canary in the SQLite file or its WAL", found)

    # ---- data protection: encrypted backup through the CLI, restored on a second machine, and no secret in any log
    secrets = ["CANARY-e2e-7f3a9c1d"]
    vault_pw = "E2E-VAULT-PW-2b9f41-hunter2"
    backup_pw = "e2e backup phrase 51c7d0"
    s, rk = api("GET", "/api/v1/data-protection/recovery-key")
    check(s == 200 and rk.get("pending") and rk["recovery"]["key"], "the recovery key is shown once (keyfile profile)", {k: v for k, v in rk.items() if k != "recovery"})
    recovery_key = rk["recovery"]["key"]
    api("POST", "/api/v1/data-protection/recovery-key/acknowledge", {})
    secrets += [vault_pw, backup_pw, recovery_key, recovery_key.replace("-", "")]
    s, it = api("POST", "/api/v1/vault/items", {"kind": "login", "title": "E2E bank", "site": "bank.example", "username": "me", "secret": vault_pw})
    check(s == 200 and vault_pw not in json.dumps(it), "a vault item is saved on the keyring without echoing its secret", it)
    vault_id = it["id"]
    s, r = api("POST", "/api/v1/actions/invoke", {"action": "notes.create.v1", "input": {"text": "Backup note " + secrets[0]}})
    check(s == 200 and r.get("status") == "ok", "a note with the canary is saved before the backup", r)
    s, sealed = api("GET", "/api/v1/data-protection/status")
    check(s == 200 and sealed["keystore"]["backend"] == "key-file" and sealed["protection"] == "Weak", "the status says key file and Weak (so the page cannot say keychain)", sealed.get("keystore"))
    hdir = os.path.join(tmp, "home")
    vdir = os.path.join(hdir, "vault")
    on_disk = b"".join(open(os.path.join(dp, f), "rb").read() for dp, _, fs in os.walk(vdir) for f in fs)
    check(on_disk and vault_pw.encode() not in on_disk, "the vault file holds no plaintext password", len(on_disk))

    cli_out = []

    def cli(args, stdin_text, approve, profile, expect_ok=True):
        """Run `mini <args>` as the person's terminal would and approve its request in the 'Mini window' (the shell token)."""
        p = subprocess.Popen([BIN] + args + ["--profile", profile], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, text=True)
        p.stdin.write(stdin_text + "\n")
        p.stdin.close()
        decided = None
        if approve:
            for _ in range(200):
                if p.poll() is not None:
                    break
                _, reqs = http("GET", approve[0] + "/api/v1/requests?status=pending", None, approve[1])[:2]
                lst = reqs if isinstance(reqs, list) else reqs.get("requests", [])
                mine = [q for q in lst if q.get("via") == "cli" and q.get("kind") == "action"]
                if mine:
                    decided = mine[0]
                    http("POST", approve[0] + f"/api/v1/requests/{mine[0]['id']}/decide", {"decision": "allow_once"}, approve[1])
                    break
                time.sleep(0.1)
        try:
            out = p.communicate(timeout=120)[0]
        except subprocess.TimeoutExpired:
            p.kill()
            out = p.communicate()[0]
        cli_out.append(out)
        return p.returncode, out, decided

    bfile = os.path.join(tmp, "e2e.minibackup")
    rc, out, req = cli(["backup", "--out", bfile, "--passphrase-stdin"], backup_pw, (H, T), hdir)
    check(rc == 0 and os.path.exists(bfile), "`mini backup` waits for an approval in Mini, then writes the file", out)
    check(req and req.get("risk") == "high" and backup_pw not in json.dumps(req), "the approval is High risk and never carries the passphrase", req)
    raw = open(bfile, "rb").read()
    check(raw.startswith(b"MINIBACKUP\n") and all(x.encode() not in raw for x in [secrets[0], vault_pw, "bank.example", "Backup note"]),
          "the .minibackup is versioned and readable by nobody without the passphrase", len(raw))
    check(oct(os.stat(bfile).st_mode & 0o777) == "0o600", "the backup file is private to the person (0600)")
    rc, out, _ = cli(["backup", "--out", bfile, "--passphrase-stdin"], backup_pw, None, hdir)
    check(rc != 0 and "exists already" in out, "`mini backup` does not overwrite a file by accident", out)

    # a second machine: another profile, another keystore, the same binary
    home2 = os.path.join(tmp, "home2")
    env2 = dict(env, MINI_HOME=home2)
    h2port = free_port()
    H2 = f"http://127.0.0.1:{h2port}"
    h2log = os.path.join(tmp, "host2.log")
    procs.append(subprocess.Popen([BIN, "serve", "--port", str(h2port), "--profile", home2, "--dev"], stdout=open(h2log, "w"), stderr=subprocess.STDOUT, env=env2))
    wait_up(H2 + "/api/v1/status", procs[-1], h2log)
    s, t2, _ = http("GET", H2 + "/api/v1/dev/shell-token")
    T2 = t2["token"]
    api2 = lambda m, p, d=None: http(m, H2 + p, d, T2)[:2]
    s, st2 = api2("GET", "/api/v1/data-protection/status")
    check(s == 200 and st2["state"] == "ready", "the second machine starts with its own keys", st2.get("state"))
    rc, out, _ = cli(["restore", bfile, "--passphrase-stdin"], "not the right phrase at all", (H2, T2), home2)
    check(rc != 0, "`mini restore` with the wrong passphrase fails", out)
    s, ex = api2("POST", "/api/v1/data/export", {})
    check(s == 200 and secrets[0] not in json.dumps(ex), "a failed restore wrote nothing", None)
    rc, out, req = cli(["restore", bfile, "--passphrase-stdin"], backup_pw, (H2, T2), home2)
    check(rc == 0 and "Restored" in out, "`mini restore` adds the data to the other machine after an approval", out)
    s, ex = api2("POST", "/api/v1/data/export", {})
    check(s == 200 and "Backup note " + secrets[0] in json.dumps(ex), "the note is on the second machine", None)
    s, rv = api2("POST", f"/api/v1/vault/items/{vault_id}/reveal", {})
    check(s == 200 and rv.get("secret") == vault_pw, "the vault item opens on the second machine with its own keys", rv if s != 200 else None)
    rc, out, _ = cli(["restore", bfile, "--passphrase-stdin"], backup_pw, (H2, T2), home2)
    check(rc == 0 and "Left as they were" in out, "restoring twice adds nothing and overwrites nothing", out)
    s, st2 = api2("GET", "/api/v1/data-protection/status")
    check(s == 200 and st2["state"] == "ready", "the second machine stays unlocked and sealed", st2.get("state"))
    s, r = api("POST", "/api/v1/data-protection/lock", {"reason": "manual"})
    check(s == 200 and r["state"] == "locked" and r["reason"] == "user_locked", "Lock now locks the host (the shell shows its lock screen)", r)
    s, rv = api("POST", f"/api/v1/vault/items/{vault_id}/reveal", {})
    check(s in (403, 409) and vault_pw not in json.dumps(rv), "the vault is locked with it", rv)
    s, r = api("POST", "/api/v1/data-protection/unlock", {"recoveryKey": recovery_key})
    check(s == 200 and r["state"] == "ready", "the recovery key opens it again", r)

    # nothing secret in any log or any command output of the whole run
    time.sleep(0.3)
    logs = {"host": hlog, "portal": plog, "host2": h2log}
    leaked = [(n, x[:8]) for n, f in logs.items() for x in secrets if x.encode() in open(f, "rb").read()]
    leaked += [("cli", x[:8]) for x in secrets for o in cli_out if x in o]
    check(not leaked, "no canary, vault password, passphrase or recovery key in any log or CLI output", leaked)
    check(all(b"mini-seal:1:" not in open(f, "rb").read() for f in logs.values()), "no sealed envelope text in any log")
    # the log files the processes wrote on their own: they exist, and hold no secret either
    files = sorted(os.listdir(logdir)) if os.path.isdir(logdir) else []
    check("mini.log" in files and "portal.log" in files, "the host and the portal each wrote a log file", files)
    blob = b"".join(open(os.path.join(logdir, f), "rb").read() for f in files)
    check(not any(x.encode() in blob for x in secrets) and b"mini-seal:1:" not in blob, "no secret or sealed envelope in the log files")
    for name in os.listdir(home2):
        if name.startswith("mini.db"):
            check(secrets[0].encode() not in open(os.path.join(home2, name), "rb").read(), "no canary in the second machine's database files")

    print(f"\nall {passed} checks passed")


if __name__ == "__main__":
    main()
