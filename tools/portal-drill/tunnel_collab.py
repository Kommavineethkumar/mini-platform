"""Two hosts edit one room through host A's local Portal, host B reaching it over a free quick tunnel.
usage: tunnel_collab.py SCRATCH BINARY CLOUDFLARED   (SCRATCH under a temp location, e.g. $(mktemp -d))

Host A (port 7427) starts the Portal on 127.0.0.1:7429 and uses it by that address. Host B (port 7428) joins by the
public https://….trycloudflare.com address. A writes 20 entries one second apart; the connector is paused for 15 s
while entries 11-15 are written, then stopped and started again before a 21st.

Prints `TUNNEL_COLLAB ops_delivered=<n>/<n> median_ms=<m> max_ms=<m> resent_after_pause=<yes|no> sse=<yes|no>
address_changed_on_restart=<yes|no>` and exits 0. Exits 2 when SCRATCH is refused, 1 on any other failure.
`ops_delivered` counts entries B finds when it re-reads the room. With node on PATH, the lines above the result
also list what each host pushed to its own shell unasked; host A, on loopback, is the control for host B.
The Portal holds scratch data only; the connector, the Portal and both hosts are stopped on the way out."""
import json, os, re, secrets, shutil, signal, statistics, subprocess, sys, threading, time, urllib.request, urllib.error

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import scratch  # noqa: E402

if len(sys.argv) != 4 or sys.argv[1] in ("-h", "--help"):
    sys.exit(__doc__)
try:
    S = scratch.check_scratch(sys.argv[1])
except SystemExit as e:
    print(e, file=sys.stderr)
    sys.exit(2)
B, CF = os.path.abspath(sys.argv[2]), os.path.abspath(sys.argv[3])
for x in (B, CF):
    if not os.access(x, os.X_OK):
        sys.exit(f"not found or not executable: {x}")
PORT_A, PORT_B, PORTAL = 7427, 7428, "127.0.0.1:7429"
APP, ROOM = "dev.mini.canvas", "spike"
POLL_S = 0.25  # how often B re-reads the room; arrival times are no finer than this


def call(port, m, p, b=None, tok=None, timeout=30):
    hd = {"content-type": "application/json"}
    if tok:
        hd["authorization"] = "Bearer " + tok
    r = urllib.request.Request(f"http://127.0.0.1:{port}/api/v1{p}", method=m,
                               data=json.dumps(b).encode() if b is not None else None, headers=hd)
    try:
        x = urllib.request.urlopen(r, timeout=timeout)
        return x.status, json.loads(x.read() or b"null")
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw or b"null")
        except ValueError:
            return e.code, raw.decode(errors="replace")[:300]
    except Exception as e:
        return 0, str(e)


def need(what, s, r, ok=(200, 201)):
    if s not in ok:
        sys.exit(f"{what}: {s} {str(r)[:400]}")
    return r


def boot(name, port):
    prof = scratch.prepare(S, name)
    log = open(f"{S}/{name}.log", "w")
    p = subprocess.Popen([B, "serve", "--port", str(port), "--profile", prof], stdout=log, stderr=subprocess.STDOUT,
                         env={**os.environ, "MINI_HOME": prof, "MINI_KEYSTORE": "keyfile"})
    for _ in range(150):
        try:
            tok = json.load(open(prof + "/runtime.json"))["shellToken"]
            if call(port, "GET", "/contexts", None, tok)[0] == 200:
                return p, prof, tok
        except Exception:
            pass
        time.sleep(.2)
    p.kill()
    sys.exit(f"{name} did not come up; see {S}/{name}.log")


def curl(*args, timeout=20):
    r = subprocess.run(["curl", "-s", "--max-time", str(timeout), *args], capture_output=True, text=True)
    return r.stdout


def start_connector(n):
    log = f"{S}/connector-{n}.log"
    p = subprocess.Popen([CF, "tunnel", "--no-autoupdate", "--url", f"http://{PORTAL}"],
                         stdout=open(log, "w"), stderr=subprocess.STDOUT)
    url = None
    for _ in range(240):
        m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", open(log).read())
        if m:
            url = m[0]
            break
        if p.poll() is not None:
            break
        time.sleep(.25)
    if not url:
        p.kill()
        sys.exit(f"the connector gave no public address; see {log}")
    for _ in range(90):  # the name takes a few seconds to resolve
        if '"mini-portal"' in curl(f"{url}/portal/v1/health", timeout=5):
            return p, url
        time.sleep(1)
    p.kill()
    sys.exit(f"{url} never answered the Portal health check; see {log}")


procs, connectors, tok_a, code = [], [], None, 1
try:
    pa, prof_a, tok_a = boot("host-a", PORT_A)
    procs.append(pa)
    pb, prof_b, tok_b = boot("host-b", PORT_B)
    procs.append(pb)
    A = lambda m, p, b=None, **k: call(PORT_A, m, p, b, tok_a, **k)
    Bh = lambda m, p, b=None, **k: call(PORT_B, m, p, b, tok_b, **k)

    # The Portal, and everything A does on it by its loopback address, before anything is public.
    st = need("start local portal", *A("POST", "/portal/local/start", {"listen": PORTAL, "dataDir": prof_a + "/portal-data"}))
    local = st.get("listenUrl")
    setup = st.get("setupCode") or need("portal status", *A("GET", "/portal/local")).get("setupCode")
    if not (st.get("running") and local and setup):
        sys.exit(f"portal not ready: {st}")
    pw_a, pw_b = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
    acct_a = need("A connect", *A("POST", "/accounts", {"portalUrl": local, "email": "a@spike.test", "name": "A",
                                                        "password": pw_a, "register": True, "setupCode": setup}))
    aid = acct_a["id"]
    P = lambda m, p, b=None: A(m, f"/portal/{aid}/{p}", b)
    rows = lambda r, k: r if isinstance(r, list) else r.get(k, [])
    ident = lambda r, k: r.get("id") or r[k]["id"]
    orgs = rows(need("list orgs", *P("GET", "orgs")), "orgs")
    org = orgs[0]["id"] if orgs else ident(need("create org", *P("POST", "orgs", {"name": "Spike"})), "org")
    wss = rows(need("list workspaces", *P("GET", f"orgs/{org}/workspaces")), "workspaces")
    ws = wss[0]["id"] if wss else ident(need("create workspace", *P("POST", f"orgs/{org}/workspaces", {"name": "Main"})), "workspace")
    need("A refresh", *A("POST", f"/accounts/{aid}/refresh"))
    inv = need("create invite", *P("POST", f"orgs/{org}/invites", {"email": "b@spike.test", "role": "member", "workspaceIds": [ws]}))
    token = inv.get("token") or (inv.get("invite") or {}).get("token")
    print("   invite fields:", {k: (v if k != "token" else "<token>") for k, v in inv.items() if not isinstance(v, (dict, list))})
    if not token:
        sys.exit(f"invite carried no token: {list(inv)}")

    cf, public = start_connector(1)
    connectors.append(cf)
    print(f"   public address up: {public}", flush=True)
    acct_b = need("B connect by the public address", *Bh("POST", "/accounts", {
        "portalUrl": public, "email": "b@spike.test", "name": "B", "password": pw_b, "inviteToken": token}))
    bid = acct_b["id"]
    room_a = f"/collab/workspace/{ws}/{ROOM}"
    qa, qb = f"?app_id={APP}&account={aid}", f"?app_id={APP}&account={bid}"
    need("B first read", *Bh("GET", room_a + qb))

    # What each host pushes to its own shell without being asked (the path a live Canvas relies on).
    # Host A reaches the Portal by loopback, so it is the control for host B's public address.
    listeners = {}
    if shutil.which("node"):
        for name, port, tok in (("A", PORT_A, tok_a), ("B", PORT_B, tok_b)):
            listeners[name] = f"{S}/host-{name.lower()}-events.txt"
            open(listeners[name], "w").close()
            connectors.append(subprocess.Popen(["node", "-e", (
                "const fs=require('fs'),[u,f]=process.argv.slice(1),ws=new WebSocket(u);"
                "ws.onmessage=e=>fs.appendFileSync(f,Date.now()/1000+' '+String(e.data).replace(/\\n/g,' ')+'\\n');"
                "ws.onerror=e=>fs.appendFileSync(f,'0 {\"type\":\"listener.error\"}\\n');"),
                f"ws://127.0.0.1:{port}/api/v1/events?token={tok}", listeners[name]]))

    # Does the public address carry server-sent events? Same request by loopback as the control.
    login = json.loads(curl("-X", "POST", "-H", "content-type: application/json", "-d", json.dumps(
        {"email": "a@spike.test", "password": pw_a, "device": {"name": "spike", "os": "macos", "miniVersion": "0"}}),
        f"{local}/portal/v1/auth/login") or "{}")
    ptok = login.get("token")
    streams = {}
    if ptok:
        for name, base in (("public", public), ("loopback", local)):
            out = open(f"{S}/sse-{name}.txt", "w")
            streams[name] = subprocess.Popen(
                ["curl", "-sN", "--max-time", "12", "-D", f"{S}/sse-{name}.headers", "-H", "accept: text/event-stream",
                 "-H", f"authorization: Bearer {ptok}", f"{base}/portal/v1/orgs/{org}/events?since=0"], stdout=out)
        time.sleep(3)
        need("sse probe write", *A("POST", f"/collab/workspace/{ws}/ssecheck/ops{qa}", {"ops": [{"op": "set", "id": "probe", "value": 1}], "session": "a"}))
        for p in streams.values():
            p.wait()
    sse = {n: os.path.getsize(f"{S}/sse-{n}.txt") for n in streams}
    for n in streams:
        head = open(f"{S}/sse-{n}.headers").read().splitlines()
        print(f"   sse {n}: {sse[n]} bytes in 12 s; {head[0] if head else 'no answer'}; "
              f"{next((h for h in head if h.lower().startswith('content-type')), 'no content-type')}")

    # B re-reads the room every POLL_S and notes when each entry first shows.
    sent, seen, errors, stop = {}, {}, [], threading.Event()

    def reader():
        while not stop.is_set():
            s, r = Bh("GET", room_a + qb, timeout=5)
            now = time.time()
            if s == 200:
                for k in r.get("entries", {}):
                    seen.setdefault(k, now)
            else:
                errors.append((round(now, 1), s, str(r)[:80]))
            stop.wait(POLL_S)

    th = threading.Thread(target=reader, daemon=True)
    th.start()

    def write(n):
        sent[f"op-{n}"] = time.time()
        return A("POST", f"{room_a}/ops{qa}", {"ops": [{"op": "set", "id": f"op-{n}", "value": {"n": n}}], "session": "a"})

    for n in range(1, 11):
        need(f"op {n}", *write(n))
        time.sleep(1)
    cf.send_signal(signal.SIGSTOP)
    paused_at = time.time()
    for n in range(11, 16):
        need(f"op {n} (connector paused)", *write(n))
        time.sleep(1)
    time.sleep(max(0, 15 - (time.time() - paused_at)))
    cf.send_signal(signal.SIGCONT)
    resumed_at = time.time()
    for n in range(16, 21):
        need(f"op {n}", *write(n))
        time.sleep(1)
    deadline = time.time() + 45
    while time.time() < deadline and len([k for k in seen if k.startswith("op-")]) < 20:
        time.sleep(.5)
    got = [k for k in sent if k in seen]
    lat = {k: (seen[k] - sent[k]) * 1000 for k in got}
    steady = [lat[f"op-{n}"] for n in list(range(1, 11)) + list(range(16, 21)) if f"op-{n}" in lat]
    paused = [f"op-{n}" for n in range(11, 16)]
    resent = all(k in seen for k in paused)
    seen_during_pause = [k for k in paused if k in seen and seen[k] < resumed_at]
    print(f"   during the pause B saw {len(seen_during_pause)}/5; after it, the last of 11-15 arrived "
          f"{max((seen[k] - resumed_at for k in paused if k in seen), default=float('nan')):.1f} s after resume; "
          f"read errors: {len(errors)} {errors[:3]}")

    # Stop the connector and start it again: does the address survive, and does B still get a 21st entry?
    cf.terminate()
    cf.wait(timeout=20)
    cf2, public2 = start_connector(2)
    connectors.append(cf2)
    need("op 21", *write(21))
    deadline = time.time() + 20
    while time.time() < deadline and "op-21" not in seen:
        time.sleep(.5)
    stop.set()
    th.join(timeout=10)
    print(f"   after restart: {public2}; B got op 21: {'yes' if 'op-21' in seen else 'no'}; last read error: {errors[-1:]}")
    for name, ev_log in listeners.items():
        kinds, pushes = {}, []
        for line in open(ev_log).read().splitlines():
            at, _, raw = line.partition(" ")
            try:
                kind = json.loads(raw).get("type", "?")
            except ValueError:
                kind = "unparsed"
            kinds[kind] = kinds.get(kind, 0) + 1
            if kind.startswith("portal.") and float(at) >= sent["op-1"]:
                pushes.append(round(float(at) - sent["op-1"], 1))
        print(f"   host {name} pushed to its shell: {kinds}")
        print(f"   host {name} portal pushes, seconds after op 1 (op 21 sent at {sent['op-21'] - sent['op-1']:.0f}): {pushes[:30]}")
    if not listeners:
        print("   host pushes not measured: node is not on PATH")
    print(f"TUNNEL_COLLAB ops_delivered={len(got) - ('op-21' in got)}/20 "
          f"median_ms={statistics.median(steady):.0f} max_ms={max(steady):.0f} "
          f"resent_after_pause={'yes' if resent else 'no'} sse={'yes' if sse.get('public') else 'no'} "
          f"address_changed_on_restart={'yes' if public2 != public else 'no'}", flush=True)
    print(f"   closed address to check: {public} {public2}")
    code = 0
finally:
    for p in connectors:
        if p.poll() is None:
            try:
                p.send_signal(signal.SIGCONT)
            except Exception:
                pass
            p.terminate()
            try:
                p.wait(timeout=15)
            except Exception:
                p.kill()
    if tok_a:
        call(PORT_A, "POST", "/portal/local/stop", {}, tok_a)
    for p in procs:
        p.terminate()
    for p in procs:
        try:
            p.wait(timeout=15)
        except Exception:
            p.kill()
sys.exit(code)
