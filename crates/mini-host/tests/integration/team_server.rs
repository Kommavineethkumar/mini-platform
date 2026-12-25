//! An app whose own server runs on the team's Portal, seen from two members' Minis (docs/design/advanced-apps-server.md): a real
//! Portal, two real hosts, the app's own token on every call its screen and its worker make.

use mini_host::{HostBuilder, RunningHost};
use mini_portal::app_servers::Limits;
use serde_json::{json, Value};
use std::time::Duration;

const APP: &str = "com.acme.stock";
const SERVER: &str = r#"
import http.server, json, os, sys, urllib.parse
FILE = os.path.join(sys.argv[2], "names.txt")
class H(http.server.BaseHTTPRequestHandler):
    def answer(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        if self.command == "POST":
            with open(FILE, "a") as f: f.write(json.loads(body)["name"] + "\n")
        out = json.dumps({"names": open(FILE).read().split("\n")[:-1] if os.path.exists(FILE) else [], "by": self.headers["X-Mini-User-Name"], "path": urllib.parse.unquote(self.path)}).encode()
        self.send_response(401 if self.path == "/mine" else 200); self.send_header("Content-Type", "application/json"); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
    do_GET = do_POST = answer
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
"#;
const ARGS: [&str; 3] = ["${appDir}/server/app.py", "${port}", "${dataDir}"];

fn package(version: &str) -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": APP, "name": "Stock", "version": version, "publisher": {"id": "acme", "name": "Acme"},
        "icon": "icon.svg", "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "host.service", "commands": ["python3"], "confined": true, "team": {"args": ARGS}, "reason": "Run its server"}],
    });
    mini_portal::scan::build_package(&[("manifest.json", manifest.to_string().as_bytes()), ("ui/index.html", b"<html></html>"), ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), ("server/app.py", SERVER.as_bytes())]).unwrap()
}

type Resp = (u16, Value);

async fn send(method: &str, url: String, token: &str, kind: &str, body: Vec<u8>) -> Resp {
    let (method, auth, kind) = (method.to_string(), format!("Bearer {token}"), kind.to_string());
    tokio::task::spawn_blocking(move || {
        let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).build().into();
        let mut r = match method.as_str() {
            "GET" => a.get(&url).header("Authorization", &auth).call(),
            "DELETE" => a.delete(&url).header("Authorization", &auth).call(),
            "PUT" => a.put(&url).header("Authorization", &auth).header("Content-Type", &kind).send(&body[..]),
            _ => a.post(&url).header("Authorization", &auth).header("Content-Type", &kind).send(&body[..]),
        }
        .unwrap();
        (r.status().as_u16(), serde_json::from_slice(&r.body_mut().read_to_vec().unwrap()).unwrap_or(Value::Null))
    })
    .await
    .unwrap()
}

async fn call(method: &str, url: String, token: &str, body: Value) -> Value {
    let r = send(method, url.clone(), token, "application/json", body.to_string().into_bytes()).await;
    assert!(r.0 < 300, "{method} {url}: {} {}", r.0, r.1);
    r.1
}

/// One member's own Mini, signed in to the Portal and with the app added.
struct Member {
    host: RunningHost,
    dir: tempfile::TempDir,
    context: Value,
}

impl Member {
    async fn new(portal: &str, email: &str, org: &str, ws: &str) -> Member {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let acct = call("POST", format!("{}/api/v1/accounts", host.url()), &host.shell_token, json!({"portalUrl": portal, "email": email, "password": "correct horse"})).await;
        let id = acct["id"].as_str().unwrap();
        let m = Member { context: json!({"account": id, "org": org, "workspace": format!("{id}/{ws}")}), host, dir };
        m.add("1.0.0").await;
        m
    }
    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.host.url())
    }
    async fn add(&self, version: &str) {
        let file = self.dir.path().join(format!("{version}.minipkg"));
        std::fs::write(&file, package(version)).unwrap();
        let r = call("POST", self.url("/api/v1/apps/install"), &self.host.shell_token, json!({"source": {"kind": "file", "path": file}, "scope": {"kind": "user"}})).await;
        if r["status"] == "review" {
            call("POST", self.url("/api/v1/apps/install/confirm"), &self.host.shell_token, json!({"reviewId": r["review"]["id"], "grants": ["host.service"]})).await;
        }
    }
    /// Opens the app's screen in the team's workspace and starts its server the way `createHelper` does.
    async fn open(&self) -> (String, Resp) {
        let body = json!({"instance": "i1", "context": self.context}).to_string().into_bytes();
        let t = send("POST", self.url(&format!("/api/v1/apps/{APP}/token")), &self.host.shell_token, "application/json", body).await;
        // Once Mini has heard that this person left the workspace, the screen itself is refused.
        if t.0 == 403 {
            return (String::new(), t);
        }
        assert!(t.0 < 300, "{} {}", t.0, t.1);
        let token = t.1["token"].as_str().unwrap().to_string();
        let r = self.cap(&token, "start", json!({"id": "server", "command": "python3", "args": ARGS})).await;
        (token, r)
    }
    async fn cap(&self, token: &str, op: &str, body: Value) -> Resp {
        send("POST", self.url(&format!("/api/v1/cap/host.service/{op}")), token, "application/json", body.to_string().into_bytes()).await
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_members_share_one_app_server_on_their_portal() {
    mini_portal::http::enable_fast_kdf_for_tests();
    let dir = tempfile::tempdir().unwrap();
    let listen = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let config = mini_portal::PortalConfig {
        data_dir: dir.path().into(), listen, public_url: None, seed_demo: false, closed: Some(true), seed_packages: vec![], federation: None, federation_insecure_local: None, shared_bots: None,
    };
    let portal = mini_portal::serve(config.clone()).await.unwrap();
    let code = portal.state().store.write(|tx| mini_portal::setup_code::issue(tx)).await.unwrap();
    let base = format!("http://{listen}");
    let api = format!("{base}/portal/v1");
    let op = call("POST", format!("{api}/auth/register"), "", json!({"email": "op@acme.test", "name": "Op", "password": "correct horse", "setupCode": code})).await["token"].as_str().unwrap().to_string();
    let org = call("POST", format!("{api}/orgs"), &op, json!({"name": "Acme", "slug": "acme"})).await["org"]["id"].as_str().unwrap().to_string();
    let ws = call("POST", format!("{api}/orgs/{org}/workspaces"), &op, json!({"name": "Shop"})).await["workspace"]["id"].as_str().unwrap().to_string();
    for name in ["Ana", "Ben"] {
        let email = format!("{}@acme.test", name.to_lowercase());
        let invite = call("POST", format!("{api}/orgs/{org}/invites"), &op, json!({"email": email, "role": "member", "workspaceIds": [ws]})).await;
        call("POST", format!("{api}/auth/register"), "", json!({"email": email, "name": name, "password": "correct horse", "inviteToken": invite["token"]})).await;
    }
    let publish = async |version: &str| {
        let mut body = format!("--b\r\nContent-Disposition: form-data; name=\"scopeKind\"\r\n\r\nworkspace\r\n--b\r\nContent-Disposition: form-data; name=\"scopeId\"\r\n\r\n{ws}\r\n--b\r\nContent-Disposition: form-data; name=\"file\"; filename=\"a.minipkg\"\r\n\r\n").into_bytes();
        body.extend(package(version));
        body.extend(b"\r\n--b--\r\n");
        let r = send("POST", format!("{api}/packages"), &op, "multipart/form-data; boundary=b", body).await;
        assert_eq!(r.0, 200, "{}", r.1);
    };
    publish("1.0.0").await;
    let (ana, ben) = (Member::new(&base, "ana@acme.test", &org, &ws).await, Member::new(&base, "ben@acme.test", &org, &ws).await);

    // The Portal does not run apps' servers: each has a server and data of their own, as before.
    let proxy = |r: &Resp| -> String { r.1["service"]["proxy"].as_str().unwrap_or_else(|| panic!("{} {}", r.0, r.1)).to_string() };
    let (token, r) = ana.open().await;
    assert!(r.1["service"]["pid"].is_number(), "{}", r.1);
    call("POST", ana.url(&format!("{}/names", proxy(&r))), &token, json!({"name": "Ana's own"})).await;

    portal.state().app_servers().turn_on(dir.path(), Limits::default()).unwrap();
    let on = async |version: &str| call("PUT", format!("{api}/workspaces/{ws}/app-servers/{APP}"), &op, json!({"version": version})).await;
    on("1.0.0").await;

    // Now both use the team's, through their own Mini. Ana's own data was not sent and is still on that computer.
    let (ana_token, r) = ana.open().await;
    let at = proxy(&r);
    assert!(r.1["service"]["team"] == true && at.ends_with("~team"), "{}", r.1);
    let v = call("POST", ana.url(&format!("{at}/names")), &ana_token, json!({"name": "Tea"})).await;
    assert_eq!((&v["names"], &v["by"]), (&json!(["Tea"]), &json!("Ana")));
    let (ben_token, r) = ben.open().await;
    let at = proxy(&r);
    let v = call("GET", ben.url(&format!("{at}/find%20it?q=a%2Fb")), &ben_token, Value::Null).await;
    assert_eq!((&v["names"], &v["by"], &v["path"]), (&json!(["Tea"]), &json!("Ben"), &json!("/find it?q=a/b")));
    // The way of the app's worker, for the agent and for schedules.
    let r = ben.cap(&ben_token, "request", json!({"id": "server", "method": "POST", "path": "/", "body": {"name": "Rice"}})).await;
    assert_eq!(r.1["body"]["names"], json!(["Tea", "Rice"]), "{}", r.1);
    let own = walk(&ana.dir.path().join("profile/services").join(APP));
    assert_eq!(own, ["Ana's own\n"]);

    // The app's own "no" is not the Portal's: Ben stays signed in. And the path cannot lead to the Portal's other calls.
    assert_eq!(send("GET", ben.url(&format!("{at}/mine")), &ben_token, "", vec![]).await.0, 401);
    assert_eq!(call("GET", ben.url("/api/v1/accounts"), &ben.host.shell_token, Value::Null).await[0]["status"], "online");
    for path in ["/%2e%2e/%2e%2e", "/..%2f..%2fme"] {
        assert_eq!(send("GET", ben.url(&format!("{at}{path}")), &ben_token, "", vec![]).await.0, 400, "{path}");
        assert_eq!(ben.cap(&ben_token, "request", json!({"id": "server", "path": path})).await.0, 400, "{path}");
    }

    // The team moves to 1.1.0: a Mini that still has 1.0.0 says so, and works again once the app is updated there.
    publish("1.1.0").await;
    on("1.1.0").await;
    let (_, r) = ben.open().await;
    assert_eq!((r.0, &r.1["error"]["detail"]["reason"]), (409, &json!("team_version")), "{}", r.1);
    ben.add("1.1.0").await;
    let (ben_token, r) = ben.open().await;
    let v = call("GET", ben.url(&format!("{}/names", proxy(&r))), &ben_token, Value::Null).await;
    assert_eq!(v["names"], json!(["Tea", "Rice"]));

    // Without the Portal it says why, and never opens an empty copy instead.
    portal.shutdown().await;
    let (_, r) = ben.open().await;
    assert_eq!((r.0, &r.1["error"]["detail"]["reason"]), (502, &json!("team_offline")), "{}", r.1);
    // It is back, with the data.
    let portal = tokio::time::timeout(Duration::from_secs(10), mini_portal::serve(config)).await.unwrap().unwrap();
    portal.state().app_servers().turn_on(dir.path(), Limits::default()).unwrap();
    let (ben_token, r) = ben.open().await;
    let v = call("GET", ben.url(&format!("{}/names", proxy(&r))), &ben_token, Value::Null).await;
    assert_eq!(v["names"], json!(["Tea", "Rice"]));

    // Ben leaves the workspace: Mini says so, and never opens an empty copy that his team would not see.
    let members = call("GET", format!("{api}/workspaces/{ws}/members"), &op, Value::Null).await;
    let id = members["members"].as_array().unwrap().iter().find(|m| m["email"] == "ben@acme.test").unwrap()["userId"].as_str().unwrap().to_string();
    call("DELETE", format!("{api}/workspaces/{ws}/members/{id}"), &op, Value::Null).await;
    for _ in 0..2 {
        let (_, r) = ben.open().await;
        // Before Mini has heard of it from the Portal the app's server says why; once it has, the workspace itself is gone.
        let e = &r.1["error"];
        let said = e["detail"]["reason"] == "team_left" || e["message"] == "This view's workspace or project is no longer available.";
        assert!(r.0 == 403 && said, "{}", r.1);
    }
    portal.shutdown().await;
}

fn walk(dir: &std::path::Path) -> Vec<String> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if e.path().is_dir() {
            out.extend(walk(&e.path()));
        } else {
            out.push(std::fs::read_to_string(e.path()).unwrap());
        }
    }
    out
}
