//! One server of an app for a whole workspace (docs/design/advanced-apps-server.md): a real Portal on port 0, real Python
//! servers held by the system, and people with their own tokens.
#![cfg(target_os = "linux")]

use crate::common::*;
use mini_portal::app_servers::Limits;
use serde_json::{json, Value};
use std::time::Duration;

const APP: &str = "com.acme.stock";

/// Saves rows with who added them, and says what it was told about the caller. `VERSION` 2.0.0 breaks after changing the data.
const SERVER: &str = r#"
import json, os, sqlite3, sys, time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
VERSION, port, data = "@V@", int(sys.argv[1]), sys.argv[2]
db = lambda: sqlite3.connect(os.path.join(data, "data.db"))
with db() as c:
    c.execute("CREATE TABLE IF NOT EXISTS items(name TEXT, by TEXT)")
    if VERSION == "2.0.0":
        c.execute("DELETE FROM items")
if VERSION == "2.0.0":
    print("this version is broken", flush=True)
    sys.exit(3)
class H(BaseHTTPRequestHandler):
    def answer(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        path, _, query = self.path.partition("?")
        out, status = {}, 200
        if path == "/items" and self.command == "POST":
            c = db()
            with c: c.execute("INSERT INTO items VALUES (?, ?)", (body["name"], self.headers["X-Mini-User"]))
            c.close()
        elif path == "/items":
            c = db(); out = {"items": [{"name": n, "by": b} for n, b in c.execute("SELECT name, by FROM items ORDER BY rowid")]}; c.close()
        elif path == "/me": out = {"headers": {k.lower(): v for k, v in self.headers.items()}, "pid": os.getpid(), "version": VERSION}
        elif path == "/read":
            try: out = {"read": len(open(query, "rb").read())}
            except OSError as e: out = {"refused": type(e).__name__}
        elif path == "/slow": time.sleep(1.2)
        elif path == "/big": open(os.path.join(data, "big"), "wb").write(b"x" * 600_000)
        else: status = 401
        raw = json.dumps(out).encode()
        self.send_response(status); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
    do_GET = do_POST = do_PUT = do_DELETE = answer
    def log_request(self, *a): pass
ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
"#;

fn package(id: &str, version: &str, team: bool) -> Vec<u8> {
    let mut service = json!({"id": "host.service", "commands": ["python3"], "confined": true, "reason": "Keep the stock in a database of its own"});
    if team {
        service["team"] = json!({"args": ["${appDir}/server/app.py", "${port}", "${dataDir}"]});
    }
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Stock", "version": version, "publisher": {"id": "acme", "name": "Acme"},
        "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "capabilities": [service],
    });
    let server = SERVER.replace("@V@", version);
    mini_portal::scan::build_package(&[("manifest.json", manifest.to_string().as_bytes()), ("ui/index.html", b"<html></html>"), ("server/app.py", server.as_bytes())]).unwrap()
}

struct Team {
    p: TestPortal,
    w: World,
    dir: std::path::PathBuf,
}

fn team(limits: Limits) -> Team {
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().to_path_buf();
    let mut p = start_closed(&dir, false, vec![], Some(true));
    p._dir = Some(tmp);
    let w = world(&p);
    let state = p.portal.as_ref().unwrap().state().clone();
    p.rt.block_on(async { state.app_servers().turn_on(&dir, limits) }).unwrap();
    let t = Team { p, w, dir };
    t.publish(&package(APP, "1.0.0", true));
    t
}

impl Team {
    fn publish(&self, pkg: &[u8]) {
        let r = self.p.upload(&self.w.op, pkg, &[("scopeKind", "workspace"), ("scopeId", &self.w.eng)]);
        assert_eq!(r.0, 200, "{}", r.1);
    }
    fn at(&self) -> String {
        format!("/workspaces/{}/app-servers/{APP}", self.w.eng)
    }
    fn on(&self, version: &str) -> Resp {
        self.p.put(&self.at(), &self.w.op, json!({"version": version}))
    }
    fn ask(&self, token: &str, path: &str) -> Resp {
        self.p.get(&format!("{}/ask{path}", self.at()), token)
    }
    fn add(&self, token: &str, name: &str) -> Resp {
        self.p.post(&format!("{}/ask/items", self.at()), token, json!({"name": name}))
    }
    fn names(&self, token: &str) -> Vec<String> {
        let v = self.p.ok(self.ask(token, "/items"));
        v["items"].as_array().unwrap().iter().map(|i| i["name"].as_str().unwrap().to_string()).collect()
    }
    fn join(&self, email: &str, role: &str, ws: &str) -> (String, String) {
        self.p.join(&self.w.op, &self.w.org, email, role, &[ws])
    }
}

fn gone(pid: i64) -> bool {
    !std::path::Path::new(&format!("/proc/{pid}")).exists()
}

#[test]
fn a_workspace_shares_one_server_and_nobody_else_reaches_it() {
    let t = team(Limits::default());
    let (ana, ana_id) = t.join("ana@acme.test", "member", &t.w.eng);
    let (ben, ben_id) = t.join("ben@acme.test", "member", &t.w.eng);
    let (gus, _) = t.join("gus@acme.test", "guest", &t.w.eng);
    let (sam, _) = t.join("sam@acme.test", "member", &t.w.support);

    // Off until an admin turns it on; a member may not. An app must say how its server starts for a team.
    let mute = "com.acme.mute";
    t.publish(&package(mute, "1.0.0", false));
    assert_eq!(t.p.put(&format!("/workspaces/{}/app-servers/{mute}", t.w.eng), &t.w.op, json!({"version": "1.0.0"})).1["error"]["detail"]["reason"], "no_team_start");
    assert_eq!(t.ask(&ana, "/items").0, 404);
    assert_eq!(t.p.put(&t.at(), &ana, json!({"version": "1.0.0"})).0, 403);
    assert_eq!(t.on("9.9.9").0, 404, "only a version that is shared with the workspace");
    t.p.ok(t.on("1.0.0"));

    // Two people, one set of data, and the server knows who added what.
    assert_eq!(t.add(&ana, "Tea").0, 200);
    assert_eq!(t.add(&ben, "Rice").0, 200);
    let seen = t.p.ok(t.ask(&ana, "/items"));
    assert_eq!(seen, t.p.ok(t.ask(&ben, "/items")));
    assert_eq!(seen["items"], json!([{"name": "Tea", "by": ana_id}, {"name": "Rice", "by": ben_id}]));

    // Another workspace of the same organisation, no token, and a guest who may only look.
    assert_eq!(t.ask(&sam, "/items").0, 404);
    assert_eq!(t.add(&sam, "Salt").0, 404);
    assert_eq!(t.p.get(&format!("/workspaces/{}/app-servers", t.w.eng), &sam).0, 404);
    assert_eq!(t.ask("not-a-token", "/items").0, 401);
    assert_eq!(t.names(&gus), ["Tea", "Rice"]);
    let r = t.add(&gus, "Salt");
    assert_eq!((r.0, &r.1["error"]["detail"]["reason"]), (403, &json!("read_only")));

    // Nobody can say they are someone else, and the Portal's own token never reaches the app.
    let res = t.p.agent.get(&format!("{}{}/ask/me", t.p.base, t.at())).header("Authorization", &format!("Bearer {ben}")).header("X-Mini-User", &ana_id).header("X-Mini-Role", "owner").header("Cookie", "a=b").call().unwrap();
    assert_eq!(res.headers().get("x-mini-from-app").unwrap(), "1");
    let me: Value = serde_json::from_slice(&res.into_body().read_to_vec().unwrap()).unwrap();
    let h = &me["headers"];
    assert_eq!((&h["x-mini-user"], &h["x-mini-user-name"], &h["x-mini-role"], &h["x-mini-workspace"]), (&json!(ben_id), &json!("ben"), &json!("member"), &json!(t.w.eng)));
    assert!(h.get("authorization").is_none() && h.get("cookie").is_none(), "{h}");

    // The server cannot read the Portal's database or its environment, another app's data, or another file of this computer.
    let other = t.dir.join("app-servers/w/ws_other/com.acme.pay/data/data.db");
    std::fs::create_dir_all(other.parent().unwrap()).unwrap();
    let elsewhere = tempfile::NamedTempFile::new().unwrap();
    for f in [&other, &elsewhere.path().to_path_buf()] {
        std::fs::write(f, "secret").unwrap();
    }
    for file in [t.dir.join("portal.db"), other, elsewhere.path().into(), format!("/proc/{}/environ", std::process::id()).into()] {
        assert!(std::fs::read(&file).is_ok(), "{file:?} is there");
        assert_eq!(t.p.ok(t.ask(&ana, &format!("/read?{}", file.display()))), json!({"refused": "PermissionError"}), "{file:?}");
    }

    // Someone taken out of the workspace is out at the next request.
    t.p.ok(t.p.delete(&format!("/workspaces/{}/members/{ben_id}", t.w.eng), &t.w.op));
    assert_eq!(t.ask(&ben, "/items").0, 404);

    // What an admin sees, and what a member sees.
    let list = |token: &str| t.p.ok(t.p.get(&format!("/workspaces/{}/app-servers", t.w.eng), token))["servers"][0].clone();
    assert_eq!(list(&ana), json!({"appId": APP, "version": "1.0.0", "running": true}));
    assert!(list(&t.w.op)["dataBytes"].as_u64().unwrap() > 0);
    assert_eq!(t.p.get(&format!("{}/log", t.at()), &ana).0, 403);

    // Off: nothing answers, the server is gone, the data waits. Deleting is a choice of its own.
    let pid = me["pid"].as_i64().unwrap();
    t.p.ok(t.p.delete(&t.at(), &t.w.op));
    assert_eq!(t.ask(&ana, "/items").0, 404);
    assert!(gone(pid));
    t.p.ok(t.on("1.0.0"));
    assert_eq!(t.names(&ana), ["Tea", "Rice"]);
    t.p.ok(t.p.delete(&format!("{}?deleteData=true", t.at()), &t.w.op));
    t.p.ok(t.on("1.0.0"));
    assert!(t.names(&ana).is_empty());
}

#[test]
fn an_idle_server_stops_and_starts_again_with_its_data() {
    let t = team(Limits { idle: Duration::from_millis(700), ..Limits::default() });
    let (ana, _) = t.join("ana@acme.test", "member", &t.w.eng);
    t.p.ok(t.on("1.0.0"));
    t.p.ok(t.add(&ana, "Tea"));
    let pid = |v: Value| v["pid"].as_i64().unwrap();
    let first = pid(t.p.ok(t.ask(&ana, "/me")));
    // A request longer than the idle time is not cut off.
    assert_eq!(t.ask(&ana, "/slow").0, 200);
    assert_eq!(pid(t.p.ok(t.ask(&ana, "/me"))), first);
    let until = std::time::Instant::now() + Duration::from_secs(10);
    while !gone(first) {
        assert!(std::time::Instant::now() < until, "still running");
        std::thread::sleep(Duration::from_millis(50));
    }
    let list = t.p.ok(t.p.get(&format!("/workspaces/{}/app-servers", t.w.eng), &ana));
    assert_eq!(list["servers"][0]["running"], false);
    assert_eq!(t.names(&ana), ["Tea"]);
    let second = pid(t.p.ok(t.ask(&ana, "/me")));
    assert_ne!(second, first);
    // One that crashed starts again too.
    unsafe_kill(second);
    assert_eq!(t.names(&ana), ["Tea"]);
}

fn unsafe_kill(pid: i64) {
    assert!(std::process::Command::new("kill").args(["-9", &pid.to_string()]).status().unwrap().success());
    std::thread::sleep(Duration::from_millis(100));
}

#[test]
fn an_update_copies_first_and_a_broken_one_brings_the_old_one_back() {
    let t = team(Limits { disk: 500_000, ..Limits::default() });
    let (ana, _) = t.join("ana@acme.test", "member", &t.w.eng);
    t.p.ok(t.on("1.0.0"));
    t.p.ok(t.add(&ana, "Tea"));
    for v in ["1.1.0", "2.0.0"] {
        t.publish(&package(APP, v, true));
    }
    let copy = t.p.ok(t.on("1.1.0"))["copy"].as_str().unwrap().to_string();
    assert!(copy.ends_with("-1.0.0"), "{copy}");
    t.p.ok(t.add(&ana, "Rice"));

    // It empties the table, then fails to start: everyone keeps 1.1.0 and its data.
    let r = t.on("2.0.0");
    assert_eq!((r.0, &r.1["error"]["detail"]["reason"]), (502, &json!("exited")));
    assert_eq!(t.p.ok(t.ask(&ana, "/me"))["version"], "1.1.0");
    assert_eq!(t.names(&ana), ["Tea", "Rice"]);
    let log = t.p.ok(t.p.get(&format!("{}/log", t.at()), &t.w.op));
    assert!(log["log"].as_str().unwrap().contains("this version is broken"), "{log}");

    // Back to the earlier version with the data it had then; today's is kept as a copy.
    assert_eq!(t.p.put(&t.at(), &t.w.op, json!({"version": "1.0.0", "dataFrom": "../../x"})).0, 404);
    t.p.ok(t.p.put(&t.at(), &t.w.op, json!({"version": "1.0.0", "dataFrom": copy})));
    assert_eq!(t.names(&ana), ["Tea"]);

    // A full one can be read, not filled further.
    assert_eq!(t.p.post(&format!("{}/ask/big", t.at()), &ana, json!({})).0, 502, "the system refuses a file over the limit");
    std::fs::write(t.dir.join(format!("app-servers/w/{}/{APP}/data/more", t.w.eng)), vec![0u8; 600_000]).unwrap();
    let r = t.add(&ana, "Salt");
    assert_eq!((r.0, &r.1["error"]["detail"]["reason"]), (409, &json!("full")));
    assert_eq!(t.names(&ana), ["Tea"]);

    // The operator blocks the version everywhere: it stops answering.
    t.p.ok(t.p.post(&format!("/admin/packages/{APP}/versions/1.0.0/block"), &t.w.op, json!({})));
    assert_eq!(t.ask(&ana, "/items").0, 404);
}

#[test]
fn off_by_default_and_never_with_open_sign_up() {
    let p = start_closed(tempfile::tempdir().unwrap().path(), false, vec![], Some(true));
    let w = world(&p);
    let r = p.get(&format!("/workspaces/{}/app-servers", w.eng), &w.op);
    assert_eq!((r.0, &r.1["error"]["detail"]["reason"]), (404, &json!("app_servers_off")));
    let state = p.portal.as_ref().unwrap().state().clone();
    p.rt.block_on(async {
        let refused = state.app_servers().turn_on(std::path::Path::new("/opt/mini-portal"), Limits::default()).unwrap_err().to_string();
        assert!(refused.contains("outside the system's own"), "{refused}");
    });

    let tmp = tempfile::tempdir().unwrap();
    let open = start_closed(tmp.path(), false, vec![], Some(false));
    let w = world(&open);
    let state = open.portal.as_ref().unwrap().state().clone();
    open.rt.block_on(async { state.app_servers().turn_on(tmp.path(), Limits::default()) }).unwrap();
    assert_eq!(open.upload(&w.op, &package(APP, "1.0.0", true), &[("scopeKind", "workspace"), ("scopeId", &w.eng)]).0, 200);
    let r = open.put(&format!("/workspaces/{}/app-servers/{APP}", w.eng), &w.op, json!({"version": "1.0.0"}));
    assert_eq!((r.0, &r.1["error"]["detail"]["reason"]), (409, &json!("open_sign_up")));
}
