//! `host.service`: helpers started by an app, the loopback proxy (HTTP + WebSocket) with app-token
//! auth, and lifecycle (stop, app stop, uninstall with purge). Real host on port 0, real processes
//! (`python3` as the helper).

// Helpers are `python3` and `sh` processes and are stopped by process group: Unix only.
#![cfg(unix)]

use futures_util::{SinkExt, StreamExt};
use mini_host::{HostBuilder, RunningHost};
use serde_json::{json, Value};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;

struct T {
    _dir: tempfile::TempDir,
    host: RunningHost,
    shell: String,
    dir: PathBuf,
    profile: PathBuf,
}

async fn start() -> T {
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    let host = HostBuilder::new(&profile).memory_keystore().port(0).ui_dir(None).capability(std::sync::Arc::new(mini_caps::fs::FsCap)).build().unwrap().serve().await.unwrap();
    let shell = host.shell_token.clone();
    let pkgs = dir.path().join("pkgs");
    std::fs::create_dir_all(&pkgs).unwrap();
    T { _dir: dir, host, shell, dir: pkgs, profile }
}

struct Resp {
    status: u16,
    body: Value,
    csp: Option<String>,
}

async fn call(method: &str, url: String, token: Option<String>, body: Option<Value>) -> Resp {
    let method = method.to_string();
    tokio::task::spawn_blocking(move || {
        let auth = token.map(|t| format!("Bearer {t}")).unwrap_or_default();
        let body_bytes = serde_json::to_vec(&body.unwrap_or(json!({}))).unwrap();
        let mut attempts = 0;
        let mut resp = loop {
            attempts += 1;
            let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).timeout_global(Some(Duration::from_secs(30))).build().into();
            let res = match method.as_str() {
                "GET" => a.get(&url).header("Authorization", &auth).call(),
                "DELETE" => a.delete(&url).header("Authorization", &auth).call(),
                _ => a
                    .post(&url)
                    .header("Authorization", &auth)
                    .header("Content-Type", "application/json")
                    .send(body_bytes.clone()),
            };
            match res {
                Ok(r) => break r,
                Err(_e) if attempts < 5 => {
                    std::thread::sleep(Duration::from_millis(150));
                    continue;
                }
                Err(e) => panic!("call {method} {url} failed after {attempts} attempts: {e}"),
            }
        };
        let status = resp.status().as_u16();
        let csp = resp.headers().get("content-security-policy").and_then(|v| v.to_str().ok()).map(String::from);
        let text = resp.body_mut().read_to_string().unwrap_or_default();
        Resp { status, body: serde_json::from_str(&text).unwrap_or(Value::String(text)), csp }
    })
    .await
    .unwrap()
}

impl T {
    async fn get(&self, p: &str, tok: Option<&str>) -> Resp {
        call("GET", format!("{}{p}", self.host.url()), tok.map(String::from), None).await
    }
    async fn post(&self, p: &str, tok: &str, body: Value) -> Resp {
        call("POST", format!("{}{p}", self.host.url()), Some(tok.to_string()), Some(body)).await
    }
    async fn install(&self, id: &str, commands: &[&str]) {
        self.install_with(id, commands, None, &["host.service"]).await;
    }
    /// `fs`: the app's `host.fs` roots, when it declares it; `grants`: what the person accepts.
    async fn install_with(&self, id: &str, commands: &[&str], fs: Option<&[&str]>, grants: &[&str]) {
        let pkg = pkg(&self.dir, id, commands, fs);
        let r = self.post("/api/v1/apps/install", &self.shell, json!({ "source": { "kind": "file", "path": pkg }, "scope": { "kind": "user" } })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        if r.body["status"] == "review" {
            let r = self.post("/api/v1/apps/install/confirm", &self.shell, json!({ "reviewId": r.body["review"]["id"], "grants": grants })).await;
            assert_eq!(r.status, 200, "{}", r.body);
        }
    }
    async fn app_token(&self, id: &str) -> String {
        let r = self.post(&format!("/api/v1/apps/{id}/token"), &self.shell, json!({ "instance": "i1" })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        r.body["token"].as_str().unwrap().to_string()
    }
    async fn svc(&self, tok: &str, op: &str, body: Value) -> Resp {
        self.post(&format!("/api/v1/cap/host.service/{op}"), tok, body).await
    }
}

fn pkg(dir: &Path, id: &str, commands: &[&str], fs: Option<&[&str]>) -> PathBuf {
    let mut manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "host.service", "commands": commands, "reason": "Run a helper"}]
    });
    if let Some(roots) = fs {
        manifest["capabilities"].as_array_mut().unwrap().push(json!({"id": "host.fs", "roots": roots, "mode": "rw", "reason": "Edit files"}));
    }
    let out = dir.join(format!("{id}.minipkg"));
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    let opts = zip::write::SimpleFileOptions::default();
    for (p, c) in [
        ("manifest.json", manifest.to_string()),
        ("ui/index.html", "<!doctype html><title>x</title>".into()),
        ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()),
    ] {
        zip.start_file(p, opts).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    out
}

/// A tiny WebSocket echo server (text frames, client frames are masked), for the WS proxy test.
const WS_ECHO: &str = r#"
import socket, sys, base64, hashlib, struct, threading
s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
s.bind(("127.0.0.1", int(sys.argv[1]))); s.listen(4)
def recv_exact(c, n):
    b = b""
    while len(b) < n:
        x = c.recv(n - len(b))
        if not x: raise EOFError
        b += x
    return b
def handle(c):
    try:
        req = b""
        while b"\r\n\r\n" not in req:
            x = c.recv(4096)
            if not x: raise EOFError
            req += x
        head = req.decode()
        if "upgrade: websocket" not in head.lower():
            c.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: 5\r\n\r\nplain"); c.close(); return
        key = [l.split(":", 1)[1].strip() for l in head.split("\r\n") if l.lower().startswith("sec-websocket-key")][0]
        acc = base64.b64encode(hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()).decode()
        path = head.split(" ")[1]
        c.sendall(("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n" % acc).encode())
        while True:
            b0, b1 = recv_exact(c, 2)
            op, n = b0 & 15, b1 & 127
            if n == 126: n = struct.unpack(">H", recv_exact(c, 2))[0]
            elif n == 127: n = struct.unpack(">Q", recv_exact(c, 8))[0]
            mask = recv_exact(c, 4) if b1 & 128 else b"\0\0\0\0"
            data = bytes(x ^ mask[i % 4] for i, x in enumerate(recv_exact(c, n)))
            if op == 8: break
            out = (path + " " + data.decode()).encode()
            hdr = bytes([0x81, len(out)]) if len(out) < 126 else bytes([0x81, 126]) + struct.pack(">H", len(out))
            c.sendall(hdr + out)
    except EOFError:
        pass
    c.close()
while True:
    c, _ = s.accept()
    threading.Thread(target=handle, args=(c,), daemon=True).start()
"#;

const A: &str = "dev.test.engine";
const B: &str = "dev.test.other";

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn service_socket_closes_when_its_parent_token_is_revoked_without_stopping_other_clients() {
    use sha2::{Digest, Sha256};
    use tokio_tungstenite::tungstenite::Message;
    let t = start().await;
    t.install(A, &["python3"]).await;
    let local_token = t.app_token(A).await;
    let store = mini_store::Store::open(&t.profile.join("mini.db")).unwrap();
    let hash = |token: &str| hex::encode(Sha256::digest(token.as_bytes()));
    let parent = "fixture-relay-device";
    let mut row = store.token_lookup(&hash(&t.shell)).unwrap().unwrap();
    row.hash = hash(parent);
    row.meta = json!({"relay":true,"relaySession":"fixture","relayEpoch":0});
    row.expires_at = Some(mini_contract::now_ms() + 60_000);
    store.token_insert(&row).unwrap();
    let derived = t.post(&format!("/api/v1/apps/{A}/token"), parent, json!({"instance":"remote"})).await;
    assert_eq!(derived.status, 200, "{}", derived.body);
    let remote_token = derived.body["token"].as_str().unwrap();
    let script = t.dir.join("relay_ws_echo.py");
    std::fs::write(&script, WS_ECHO).unwrap();
    let service = t.svc(&local_token, "start", json!({"id":"relay-ws","command":"python3","args":[script.to_string_lossy(),"${port}"]})).await;
    assert_eq!(service.status, 200, "{}", service.body);
    let socket_url = |token: &str| format!("ws://{}/api/v1/service/{A}/relay-ws/echo?token={token}", t.host.addr);
    let (mut revoked, _) = tokio_tungstenite::connect_async(socket_url(remote_token)).await.unwrap();
    let (mut survivor, _) = tokio_tungstenite::connect_async(socket_url(&local_token)).await.unwrap();
    for socket in [&mut revoked, &mut survivor] {
        socket.send(Message::Text("before".into())).await.unwrap();
        assert!(socket.next().await.unwrap().unwrap().into_text().unwrap().ends_with("before"));
    }
    // Deletion outside relay management exercises the lifetime timer as well as parent inheritance.
    store.token_delete(&hash(parent)).unwrap();
    tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            match revoked.next().await {
                None | Some(Err(_)) => break,
                Some(Ok(message)) if message.is_close() => break,
                _ => {}
            }
        }
    }).await.expect("service socket retained a revoked parent credential");
    survivor.send(Message::Text("after".into())).await.unwrap();
    assert!(tokio::time::timeout(Duration::from_secs(2), survivor.next()).await.unwrap().unwrap().unwrap().into_text().unwrap().ends_with("after"));
    survivor.close(None).await.unwrap();
    t.host.stop().await.unwrap();
}

async fn next_text<S: futures_util::Stream<Item = Result<tokio_tungstenite::tungstenite::Message, tokio_tungstenite::tungstenite::Error>> + Unpin>(s: &mut S) -> String {
    let m = tokio::time::timeout(Duration::from_secs(5), s.next()).await.expect("helper answered");
    m.unwrap().unwrap().into_text().unwrap().to_string()
}

/// CR IDE1: a stdio helper (a language server) is reached over one WebSocket; each message is one
/// `Content-Length` frame on its stdin and each stdout frame comes back as one message. `cat` echoes.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn stdio_service_bridges_framed_messages_over_one_socket() {
    use tokio_tungstenite::tungstenite::Message;
    let t = start().await;
    t.install(A, &["cat"]).await;
    let tok = t.app_token(A).await;
    let r = t.svc(&tok, "start", json!({"id":"ls","command":"cat","transport":"pipe"})).await;
    assert_eq!(r.status, 400, "{}", r.body);
    let r = t.svc(&tok, "start", json!({"id":"ls","command":"cat","transport":"stdio","args":["${port}"]})).await;
    assert_eq!(r.status, 400, "{}", r.body);
    let r = t.svc(&tok, "start", json!({"id":"ls","command":"cat","transport":"stdio"})).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["service"]["transport"], "stdio", "{}", r.body);
    assert!(r.body["service"]["port"].is_null(), "{}", r.body);

    let url = format!("ws://{}/api/v1/service/{A}/ls?token={tok}", t.host.addr);
    let (mut sock, _) = tokio_tungstenite::connect_async(url.as_str()).await.expect("stdio socket");
    // A second socket is refused while the first holds the pipes.
    assert!(tokio_tungstenite::connect_async(url.as_str()).await.is_err());
    let req = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"text":"é"}}"#;
    sock.send(Message::Text(req.into())).await.unwrap();
    sock.send(Message::Text("{}".into())).await.unwrap();
    assert_eq!(next_text(&mut sock).await, req);
    assert_eq!(next_text(&mut sock).await, "{}");
    sock.close(None).await.unwrap();

    // The pipes come back when the socket closes: a reconnect continues the same helper.
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    let mut again = loop {
        if let Ok((s, _)) = tokio_tungstenite::connect_async(url.as_str()).await {
            break s;
        }
        assert!(std::time::Instant::now() < deadline, "the pipes were never released");
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    again.send(Message::Text("[2]".into())).await.unwrap();
    assert_eq!(next_text(&mut again).await, "[2]");
    // A sub-path is not an address of a stdio service.
    let bad = format!("ws://{}/api/v1/service/{A}/ls/x?token={tok}", t.host.addr);
    assert!(tokio_tungstenite::connect_async(bad).await.is_err());

    // Stopping the helper closes the socket.
    let r = t.svc(&tok, "stop", json!({"id":"ls"})).await;
    assert_eq!(r.status, 200, "{}", r.body);
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            match again.next().await {
                None | Some(Err(_)) => break,
                Some(Ok(m)) if m.is_close() => break,
                _ => {}
            }
        }
    })
    .await
    .expect("socket closed with the helper");
    t.host.stop().await.unwrap();
}

impl T {
    /// Give the active workspace a folder and return it as the host names it.
    async fn set_folder(&self, name: &str) -> String {
        let dir = self.dir.join(name);
        std::fs::create_dir_all(&dir).unwrap();
        let contexts = self.get("/api/v1/contexts", Some(&self.shell)).await.body;
        let id = contexts["active"]["workspace"].as_str().unwrap().to_string();
        let (url, tok, body) = (format!("{}/api/v1/local/workspaces/{id}", self.host.url()), self.shell.clone(), json!({ "folder": dir }));
        let status = tokio::task::spawn_blocking(move || {
            ureq::patch(&url).header("Authorization", format!("Bearer {tok}")).send_json(body).unwrap().status().as_u16()
        }).await.unwrap();
        assert_eq!(status, 200);
        dir.canonicalize().unwrap().to_string_lossy().into_owned()
    }
    async fn running(&self, tok: &str, id: &str) -> bool {
        self.svc(tok, "status", json!({ "id": id })).await.body["service"]["running"] == true
    }
    async fn until_stopped(&self, tok: &str, id: &str, within: Duration) {
        let deadline = std::time::Instant::now() + within;
        while self.running(tok, id).await {
            assert!(std::time::Instant::now() < deadline, "{id} still runs");
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
}

/// `workspace: true` runs the helper in the caller's workspace folder, only for an app that both declares and holds
/// `host.fs` for it. There is no way to name a folder.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_workspace_helper_works_in_the_callers_folder_and_needs_host_fs() {
    let t = start().await;
    let (no_fs, declined, home) = ("dev.test.nofs", "dev.test.declined", "dev.test.otherroot");
    let both = ["host.service", "host.fs"];
    t.install(no_fs, &["sh"]).await;
    t.install_with(declined, &["sh"], Some(&["${workspace}"]), &["host.service"]).await;
    t.install_with(home, &["sh"], Some(&["${workspace}/docs", "/tmp"]), &both).await;
    t.install_with(A, &["sh"], Some(&["${workspace}"]), &both).await;
    let tok = t.app_token(A).await;
    let start_in = |id: &str| json!({ "id": id, "command": "sh", "args": ["-c", "pwd -P >&2; exec sleep 60"], "workspace": true });

    // No folder yet: the answer `host.fs` gives.
    let r = t.svc(&tok, "start", start_in("ls")).await;
    let fs = t.post("/api/v1/cap/host.fs/list", &tok, json!({ "path": "." })).await;
    assert_eq!((r.status, &r.body["error"]["code"]), (403, &json!("forbidden")), "{}", r.body);
    assert_eq!(r.body["error"]["detail"]["reason"], "no_workspace_folder", "{}", r.body);
    assert_eq!(r.body["error"], fs.body["error"]);

    let one = t.set_folder("one").await;
    for id in [no_fs, declined, home] {
        let r = t.svc(&t.app_token(id).await, "start", start_in("ls")).await;
        assert_eq!((r.status, &r.body["error"]["code"]), (403, &json!("forbidden")), "{id}: {}", r.body);
        assert_eq!(r.body["error"]["detail"]["reason"], "workspace_not_granted", "{id}: {}", r.body);
    }
    // A folder is never the app's to name.
    for named in [json!("/etc"), json!({ "folder": "/etc" }), json!(1)] {
        let mut body = start_in("ls");
        body["workspace"] = named;
        let r = t.svc(&tok, "start", body).await;
        assert_eq!(r.status, 400, "{}", r.body);
    }

    let r = t.svc(&tok, "start", start_in("ls")).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["service"]["workspace"], one, "{}", r.body);
    let pid = r.body["service"]["pid"].clone();
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        let s = t.svc(&tok, "status", json!({ "id": "ls" })).await.body;
        assert_eq!(s["service"]["workspace"], one, "{s}");
        if s["service"]["logTail"].as_str().unwrap().trim() == one {
            break;
        }
        assert!(std::time::Instant::now() < deadline, "wrong working folder: {s}");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let r = t.svc(&tok, "start", start_in("ls")).await;
    assert_eq!((&r.body["service"]["alreadyRunning"], &r.body["service"]["pid"]), (&json!(true), &pid), "{}", r.body);

    // The same id for another folder, or for none, is not that helper.
    t.svc(&tok, "start", json!({ "id": "plain", "command": "sh", "args": ["-c", "exec sleep 60"] })).await;
    let r = t.svc(&tok, "status", json!({ "id": "plain" })).await;
    assert!(r.body["service"]["workspace"].is_null(), "{}", r.body);
    let two = t.set_folder("two").await;
    let mut none = start_in("ls");
    none.as_object_mut().unwrap().remove("workspace");
    for body in [start_in("ls"), start_in("plain"), none] {
        let r = t.svc(&tok, "start", body).await;
        assert_eq!((r.status, &r.body["error"]["detail"]["reason"]), (409, &json!("other_workspace")), "{}", r.body);
        assert!(!r.body.to_string().contains(&one), "{}", r.body);
    }
    t.svc(&tok, "stop", json!({ "id": "ls" })).await;
    let r = t.svc(&tok, "start", start_in("ls")).await;
    assert_eq!(r.body["service"]["workspace"], two, "{}", r.body);

    // Taking `host.fs` back ends the helper it allowed, and no other.
    let grants = t.get(&format!("/api/v1/grants?app={A}"), Some(&t.shell)).await.body;
    let list = grants.as_array().or_else(|| grants["grants"].as_array()).unwrap();
    let grant = list.iter().find(|g| g["appId"] == A && g["capability"] == "host.fs").unwrap_or_else(|| panic!("{grants}"));
    let r = call("DELETE", format!("{}/api/v1/grants/{}", t.host.url(), grant["id"].as_str().unwrap()), Some(t.shell.clone()), None).await;
    assert_eq!(r.status, 200, "{}", r.body);
    t.until_stopped(&tok, "ls", Duration::from_secs(5)).await;
    assert!(t.running(&tok, "plain").await);
    t.host.stop().await.unwrap();
}

/// `unusedStopMs`: counted from the start and from each socket close, never while a socket is open.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_unused_stdio_helper_is_stopped() {
    let t = start().await;
    t.install(A, &["cat"]).await;
    let tok = t.app_token(A).await;
    for (transport, ms) in [("stdio", json!(4_999)), ("stdio", json!(600_001)), ("stdio", json!("5000")), ("stdio", json!(5000.5)), ("tcp", json!(5_000))] {
        let r = t.svc(&tok, "start", json!({ "id": "x", "command": "cat", "transport": transport, "unusedStopMs": ms })).await;
        assert_eq!((r.status, &r.body["error"]["code"]), (400, &json!("invalid_input")), "{}", r.body);
    }
    let events = format!("ws://{}/api/v1/events?token={tok}", t.host.addr);
    let (mut events, _) = tokio_tungstenite::connect_async(events).await.unwrap();
    // The host says hello once it has subscribed this stream: what happens after it is not missed.
    assert!(events.next().await.unwrap().unwrap().to_string().contains("hello"));
    let body = |id: &str| json!({ "id": id, "command": "cat", "transport": "stdio", "unusedStopMs": 5_000 });
    let begun = std::time::Instant::now();
    for id in ["never", "used"] {
        assert_eq!(t.svc(&tok, "start", body(id)).await.status, 200);
    }
    let url = format!("ws://{}/api/v1/service/{A}/used?token={tok}", t.host.addr);
    let (mut sock, _) = tokio_tungstenite::connect_async(url.as_str()).await.unwrap();
    t.until_stopped(&tok, "never", Duration::from_secs(9)).await;
    assert!(begun.elapsed() >= Duration::from_secs(5), "stopped after {:?}", begun.elapsed());
    let r = t.svc(&tok, "status", json!({ "id": "never" })).await;
    assert_eq!(r.body["service"]["exit"]["expected"], true, "{}", r.body);
    let exited = tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let text = events.next().await.unwrap().unwrap().into_text().unwrap().to_string();
            if text.contains("service.exited") {
                break text;
            }
        }
    }).await.expect("service.exited");
    assert!(exited.contains("\"never\"") && exited.contains("\"expected\":true"), "{exited}");

    // The connected one is past its time too, and lives until 5 s after its socket closes.
    tokio::time::sleep(Duration::from_millis(1_000)).await;
    assert!(t.running(&tok, "used").await);
    sock.send(tokio_tungstenite::tungstenite::Message::Text("[1]".into())).await.unwrap();
    assert_eq!(next_text(&mut sock).await, "[1]");
    let closed = std::time::Instant::now();
    sock.close(None).await.unwrap();
    drop(sock);
    t.until_stopped(&tok, "used", Duration::from_secs(9)).await;
    assert!(closed.elapsed() >= Duration::from_millis(4_900), "stopped after {:?}", closed.elapsed());
    // Its id is free again.
    let r = t.svc(&tok, "start", body("used")).await;
    assert_eq!((r.status, r.body["service"]["running"].as_bool(), &r.body["service"]["alreadyRunning"]), (200, Some(true), &Value::Null), "{}", r.body);
    t.host.stop().await.unwrap();
}

/// A socket the host closes because its token ended gives the pipes back like any other: the next token goes on with
/// the same helper.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_revoked_stdio_socket_leaves_the_helper_to_the_next_token() {
    use sha2::{Digest, Sha256};
    use tokio_tungstenite::tungstenite::Message;
    let t = start().await;
    t.install(A, &["cat"]).await;
    let (old, new) = (t.app_token(A).await, t.app_token(A).await);
    let pid = t.svc(&old, "start", json!({ "id": "ls", "command": "cat", "transport": "stdio" })).await.body["service"]["pid"].clone();
    let url = |token: &str| format!("ws://{}/api/v1/service/{A}/ls?token={token}", t.host.addr);
    let (mut sock, _) = tokio_tungstenite::connect_async(url(&old)).await.unwrap();
    sock.send(Message::Text("[1]".into())).await.unwrap();
    assert_eq!(next_text(&mut sock).await, "[1]");
    mini_store::Store::open(&t.profile.join("mini.db")).unwrap().token_delete(&hex::encode(Sha256::digest(old.as_bytes()))).unwrap();
    tokio::time::timeout(Duration::from_secs(5), async { while matches!(sock.next().await, Some(Ok(m)) if !m.is_close()) {} }).await.expect("closed with its token");
    let (mut sock, _) = tokio_tungstenite::connect_async(url(&new)).await.expect("the pipes are free");
    sock.send(Message::Text("[2]".into())).await.unwrap();
    assert_eq!(next_text(&mut sock).await, "[2]");
    assert_eq!(t.svc(&new, "status", json!({ "id": "ls" })).await.body["service"]["pid"], pid);
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn start_proxy_stop_and_lifecycle() {
    let t = start().await;
    t.install(A, &["python3", "/no/such/binary"]).await;
    t.install(B, &["python3"]).await;
    let tok = t.app_token(A).await;
    let other = t.app_token(B).await;

    // Allowlist, missing binaries, bad ids.
    let r = t.svc(&tok, "start", json!({ "id": "x", "command": "sh", "args": ["-c", "sleep 9"] })).await;
    assert_eq!(r.status, 403, "{}", r.body);
    let r = t.svc(&tok, "start", json!({ "id": "x", "command": "/no/such/binary" })).await;
    assert_eq!(r.status, 404, "{}", r.body);
    assert_eq!(r.body["error"]["detail"]["reason"], "command_missing");
    let r = t.svc(&tok, "start", json!({ "id": "../x", "command": "python3" })).await;
    assert_eq!(r.status, 400, "{}", r.body);
    let r = t.svc(&t.shell, "start", json!({ "id": "x", "command": "python3" })).await;
    assert_eq!(r.status, 403, "the shell token is not an app");
    let r = t.svc(&tok, "probe", json!({})).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let cmds = r.body["commands"].as_array().unwrap();
    assert!(cmds[0]["path"].is_string() && cmds[1]["path"].is_null(), "{}", r.body);

    // Start a real helper on a host-picked port; it serves the app's data dir.
    let data = t.profile.join("services").join(A);
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("hello.json"), r#"{"hello":"engine"}"#).unwrap();
    let r = t
        .svc(&tok, "start", json!({ "id": "web", "command": "python3", "args": ["-m", "http.server", "${port}", "--bind", "127.0.0.1", "--directory", "${dataDir}"] }))
        .await;
    assert_eq!(r.status, 200, "{}", r.body);
    let s = &r.body["service"];
    let port = s["port"].as_u64().unwrap() as u16;
    assert!(s["running"].as_bool().unwrap());
    assert_eq!(s["proxy"], format!("/api/v1/service/{A}/web"));
    assert!(s["args"][2].as_str().unwrap().parse::<u16>().is_ok(), "${{port}} expanded: {s}");
    let pid = s["pid"].as_u64().unwrap();

    // Same id again: the running one comes back.
    let r = t.svc(&tok, "start", json!({ "id": "web", "command": "python3", "args": ["-c", "pass"] })).await;
    assert_eq!(r.body["service"]["alreadyRunning"], true);
    assert_eq!(r.body["service"]["pid"].as_u64().unwrap(), pid);

    let r = t.svc(&tok, "status", json!({ "id": "web" })).await;
    assert_eq!(r.body["service"]["running"], true);
    #[cfg(target_os = "linux")]
    assert!(r.body["service"]["stats"]["memoryBytes"].as_u64().unwrap() > 0, "{}", r.body);
    let r = t.svc(&other, "status", json!({})).await;
    assert_eq!(r.body["services"].as_array().unwrap().len(), 0, "other apps do not see it");

    // Proxy: own app token only; responses are sandboxed.
    let r = t.get(&format!("/api/v1/service/{A}/web/hello.json"), Some(&tok)).await;
    assert_eq!(r.status, 200, "{}", r.body);
    assert_eq!(r.body["hello"], "engine");
    assert_eq!(r.csp.as_deref(), Some("sandbox"));
    assert_eq!(t.get(&format!("/api/v1/service/{A}/web/hello.json"), None).await.status, 401);
    assert_eq!(t.get(&format!("/api/v1/service/{A}/web/hello.json"), Some(&other)).await.status, 403);
    assert_eq!(t.get(&format!("/api/v1/service/{A}/web/hello.json"), Some(&t.shell)).await.status, 403);
    assert_eq!(t.get(&format!("/api/v1/service/{B}/web/hello.json"), Some(&other)).await.status, 404, "B has no such service");
    assert_eq!(t.get(&format!("/api/v1/service/{A}/web/../x"), Some(&tok)).await.status / 100, 4);

    // Stop: the process and its port are gone, the proxy says not running.
    let r = t.svc(&tok, "stop", json!({ "id": "web" })).await;
    assert_eq!(r.body["stopped"], true, "{}", r.body);
    assert!(tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_err(), "port closed");
    assert_eq!(t.get(&format!("/api/v1/service/{A}/web/hello.json"), Some(&tok)).await.status, 404);
    assert!(!Path::new(&format!("/proc/{pid}")).exists() || cfg!(not(target_os = "linux")));

    // A helper that dies before it is ready fails `start` with its log.
    let r = t.svc(&tok, "start", json!({ "id": "bad", "command": "python3", "args": ["-c", "import sys; print('boom', file=sys.stderr); sys.exit(3)", "${port}"] })).await;
    assert_eq!(r.body["error"]["code"], "upstream_error", "{}", r.body);
    assert_eq!(r.body["error"]["detail"]["reason"], "exited");
    assert!(r.body["error"]["detail"]["logTail"].as_str().unwrap_or_default().contains("boom") || r.body["error"]["detail"]["exit"]["code"] == 3, "{}", r.body);

    // WebSocket proxy (what CDP uses), token in the query.
    let script = t.dir.join("ws_echo.py");
    std::fs::write(&script, WS_ECHO).unwrap();
    let r = t.svc(&tok, "start", json!({ "id": "ws", "command": "python3", "args": [script.to_string_lossy(), "${port}"] })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let ws_pid = r.body["service"]["pid"].as_u64().unwrap();
    let url = format!("ws://{}/api/v1/service/{A}/ws/devtools/page/1?token={tok}&x=1", t.host.addr);
    let (mut sock, _) = tokio_tungstenite::connect_async(url).await.expect("ws via proxy");
    sock.send(tokio_tungstenite::tungstenite::Message::Text("ping".into())).await.unwrap();
    let got = tokio::time::timeout(Duration::from_secs(5), sock.next()).await.unwrap().unwrap().unwrap();
    assert_eq!(got.into_text().unwrap().as_str(), "/devtools/page/1?x=1 ping", "path and query forwarded, token stripped");
    let bad = format!("ws://{}/api/v1/service/{A}/ws/x?token={other}", t.host.addr);
    assert!(tokio_tungstenite::connect_async(bad).await.is_err(), "another app's token is refused");

    // Stopping the app ends its helpers (and the open socket).
    let r = t.post(&format!("/api/v1/apps/{A}/stop"), &t.shell, json!({})).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let closed = tokio::time::timeout(Duration::from_secs(8), async {
        loop {
            match sock.next().await {
                None | Some(Err(_)) => break,
                Some(Ok(m)) if m.is_close() => break,
                _ => {}
            }
        }
    })
    .await;
    assert!(closed.is_ok(), "socket closed when the app stopped");
    let tok = t.app_token(A).await;
    // The host reacts to the `apps.changed` event; give the stop a moment under load.
    let mut left = usize::MAX;
    for _ in 0..80 {
        let r = t.svc(&tok, "status", json!({})).await;
        left = r.body["services"].as_array().unwrap().len();
        if left == 0 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(left, 0, "helpers stopped with the app");
    #[cfg(target_os = "linux")]
    assert!(!Path::new(&format!("/proc/{ws_pid}")).exists() || std::fs::read_to_string(format!("/proc/{ws_pid}/stat")).unwrap_or_default().contains(") Z "));
    let _ = ws_pid;

    // Uninstall with purge: helpers killed and the app's service folder deleted.
    let r = t.svc(&tok, "start", json!({ "id": "web", "command": "python3", "args": ["-m", "http.server", "${port}", "--bind", "127.0.0.1"] })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let port = r.body["service"]["port"].as_u64().unwrap() as u16;
    assert!(data.exists());
    let r = call("DELETE", format!("{}/api/v1/apps/{A}?purge=1", t.host.url()), Some(t.shell.clone()), None).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let mut gone = false;
    for _ in 0..100 {
        if !data.exists() && tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_err() {
            gone = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(gone, "helper killed and data deleted on uninstall --purge");
    t.host.stop().await.unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn host_stop_kills_helpers_and_limits_apply() {
    let t = start().await;
    t.install(A, &["python3"]).await;
    let tok = t.app_token(A).await;
    let mut ports = vec![];
    for i in 0..mini_host::service::MAX_PER_APP {
        let r = t.svc(&tok, "start", json!({ "id": format!("s{i}"), "command": "python3", "args": ["-m", "http.server", "${port}", "--bind", "127.0.0.1"] })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        ports.push(r.body["service"]["port"].as_u64().unwrap() as u16);
    }
    let r = t.svc(&tok, "start", json!({ "id": "one-too-many", "command": "python3", "args": ["-c", "pass"] })).await;
    assert_eq!(r.status, 409, "{}", r.body);
    t.host.stop().await.unwrap();
    let mut closed = 0;
    for _ in 0..50 {
        closed = 0;
        for p in &ports {
            if tokio::net::TcpStream::connect(("127.0.0.1", *p)).await.is_err() {
                closed += 1;
            }
        }
        if closed == ports.len() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(closed, ports.len(), "every helper died with the host");
}

/// PL-28 / CR EN3, EN4: the install review names the helper programs, and revoking the grant stops them.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn revoking_the_grant_stops_helpers_and_the_review_names_the_commands() {
    let t = start().await;
    let p = pkg(&t.dir, A, &["python3"], None);
    let r = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": p }, "scope": { "kind": "user" } })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let label = r.body["review"]["capabilities"][0]["label"].as_str().unwrap_or_default().to_string();
    assert_eq!(label, "Run helper programs in the background: python3", "{}", r.body);
    let r = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r.body["review"]["id"], "grants": ["host.service"] })).await;
    assert_eq!(r.status, 200, "{}", r.body);

    let tok = t.app_token(A).await;
    let r = t.svc(&tok, "start", json!({ "id": "web", "command": "python3", "args": ["-m", "http.server", "${port}", "--bind", "127.0.0.1"] })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let port = r.body["service"]["port"].as_u64().unwrap() as u16;
    assert!(tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_ok());

    let grants = t.get("/api/v1/grants", Some(&t.shell)).await;
    let gid = grants.body.as_array().unwrap().iter().find(|g| g["appId"] == A && g["capability"] == "host.service").expect("grant listed")["id"].as_str().unwrap().to_string();
    let r = call("DELETE", format!("{}/api/v1/grants/{gid}", t.host.url()), Some(t.shell.clone()), None).await;
    assert_eq!(r.status, 200, "{}", r.body);

    let mut stopped = false;
    for _ in 0..100 {
        if tokio::net::TcpStream::connect(("127.0.0.1", port)).await.is_err() {
            stopped = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(stopped, "the helper must not keep running after its grant was revoked");
    let r = t.svc(&tok, "start", json!({ "id": "again", "command": "python3", "args": ["-c", "pass"] })).await;
    assert_eq!(r.status, 403, "no new helper without the grant: {}", r.body);
    t.host.stop().await.unwrap();
}

/// An app that brings its own server (docs/design/advanced-apps.md): `${appDir}`, `confined`, `request`,
/// and an update that replaces the running server.
#[cfg(target_os = "linux")]
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_app_brings_its_own_server_held_to_its_own_files() {
    const APP: &str = "dev.test.own-server";
    let server = |version: &str| {
        format!(
            r#"
import http.server, os, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/version": out = "{version}"
        else:
            try: out = open(sys.argv[2]).read()
            except PermissionError: out = "refused"
        out = out.encode(); self.send_response(200); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
"#
        )
    };
    let t = start().await;
    let secret = t.dir.join("secret.txt");
    std::fs::write(&secret, "secret").unwrap();
    let package = |version: &str| {
        let manifest = json!({
            "schema": "mini.app/v1", "id": APP, "name": "Own server", "version": version,
            "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg", "entry": {"ui": "ui/index.html"},
            "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "capabilities": [{"id": "host.service", "commands": ["python3"], "confined": true, "reason": "Run its server"}]
        });
        let out = t.dir.join(format!("own-{version}.minipkg"));
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
        for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html>".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()), ("server/app.py", server(version))] {
            zip.start_file(p, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(c.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        out
    };
    for version in ["1.0.0", "1.1.0"] {
        let r = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": package(version) }, "scope": { "kind": "user" } })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        if r.body["status"] == "review" {
            let said = r.body["review"]["capabilities"][0]["label"].as_str().unwrap_or_default().to_string();
            assert!(said.contains("cannot reach the internet"), "{said}");
            let r = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r.body["review"]["id"], "grants": ["host.service"] })).await;
            assert_eq!(r.status, 200, "{}", r.body);
        }
        // The first version's server still runs when the second is installed: `start` must replace it.
        let tok = t.app_token(APP).await;
        let r = t.svc(&tok, "start", json!({ "id": "s", "command": "python3", "args": ["${appDir}/server/app.py", "${port}", secret] })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        let r = t.svc(&tok, "request", json!({ "id": "s", "path": "/version" })).await;
        assert_eq!(r.body["body"], *version, "the new version answers, not the one that was running: {}", r.body);
        let r = t.svc(&tok, "request", json!({ "id": "s", "path": "/secret" })).await;
        assert_eq!(r.body["body"], "refused", "{}", r.body);
    }
}

/// An app that saves with its own server: each workspace has its own data and server, an update keeps a copy first, and going
/// back brings the earlier data only when the update changed its shape. What the newer version saved is never thrown away.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_apps_own_data_is_per_workspace_and_survives_updates_and_going_back() {
    const APP: &str = "dev.test.notes-server";
    // POST /add?word adds a line, GET / reads them all, both in the data folder.
    const SERVER: &str = r#"
import http.server, os, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_POST(self):
        with open("notes.txt", "a") as f: f.write(self.path.split("?")[1] + " ")
        self.do_GET()
    def do_GET(self):
        out = open("notes.txt").read().strip().encode() if os.path.exists("notes.txt") else b""
        self.send_response(200); self.send_header("Content-Length", str(len(out))); self.end_headers(); self.wfile.write(out)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
"#;
    let t = start().await;
    let install = async |version: &str, data_version: u32| {
        let manifest = json!({
            "schema": "mini.app/v1", "id": APP, "name": "Notes server", "version": version, "dataVersion": data_version,
            "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg", "entry": {"ui": "ui/index.html"},
            "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
            "capabilities": [{"id": "host.service", "commands": ["python3"], "confined": true, "reason": "Run its server"}]
        });
        let out = t.dir.join(format!("notes-{version}.minipkg"));
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
        for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html>".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()), ("server/app.py", SERVER.to_string())] {
            zip.start_file(p, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(c.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        let r = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": out }, "scope": { "kind": "user" } })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        if r.body["status"] == "review" {
            let r = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r.body["review"]["id"], "grants": ["host.service"] })).await;
            assert_eq!(r.status, 200, "{}", r.body);
        }
    };
    let made = t.post("/api/v1/local/workspaces", &t.shell, json!({ "name": "Work" })).await;
    assert!(made.status < 300, "{}", made.body);
    let contexts = [Value::Null, json!({ "workspace": made.body["id"].as_str().or(made.body["workspace"]["id"].as_str()).unwrap() })];
    // Opens the app in a workspace, starts its server, and sends one request through the proxy the screen uses.
    let ask = async |ctx: &Value, method: &str, path: &str| -> (String, String, String) {
        let r = t.post(&format!("/api/v1/apps/{APP}/token"), &t.shell, json!({ "instance": "i1", "context": ctx })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        let tok = r.body["token"].as_str().unwrap().to_string();
        let r = t.svc(&tok, "start", json!({ "id": "s", "command": "python3", "args": ["${appDir}/server/app.py", "${port}"] })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        let proxy = r.body["service"]["proxy"].as_str().unwrap().to_string();
        let r = call(method, format!("{}{proxy}{}", t.host.url(), path.trim_start_matches('/')), Some(tok.clone()), None).await;
        assert_eq!(r.status, 200, "{}", r.body);
        (r.body.as_str().map(String::from).unwrap_or_else(|| r.body.to_string()), proxy, tok)
    };
    let roll_back = async || {
        let r = t.get("/api/v1/apps", Some(&t.shell)).await;
        let list = r.body.as_array().cloned().or_else(|| r.body["apps"].as_array().cloned()).unwrap();
        let a = list.into_iter().find(|a| a["id"] == APP).unwrap();
        let r = t.post(&format!("/api/v1/apps/{APP}/rollback"), &t.shell, json!({ "scope": a["scope"], "sha256": a["sha256"], "installedAt": a["installedAt"] })).await;
        assert_eq!(r.status, 200, "{}", r.body);
    };
    let copies = || mini_host::service_data::copies(&t.profile, APP);

    install("1.0.0", 0).await;
    let [here, work] = &contexts;
    assert_eq!(ask(here, "POST", "/?home").await.0, "home");
    let (said, work_proxy, _) = ask(work, "POST", "/?work").await;
    assert_eq!(said, "work", "the other workspace starts empty");
    let (said, here_proxy, tok) = ask(here, "GET", "/").await;
    assert_eq!(said, "home");
    assert_ne!(work_proxy, here_proxy, "each has its own server, both running");
    assert_eq!(t.get(&work_proxy, Some(&tok)).await.status, 404, "a view does not reach another workspace's server");

    // The same shape of data: going back keeps what was entered since.
    install("1.1.0", 0).await;
    assert_eq!(copies().len(), 1);
    assert_eq!(ask(here, "POST", "/?later").await.0, "home later");
    roll_back().await;
    assert_eq!(ask(here, "GET", "/").await.0, "home later");

    // A new shape: going back brings the data from before the update, in every workspace, and keeps the newer data as a copy.
    install("2.0.0", 1).await;
    assert_eq!(ask(here, "POST", "/?new").await.0, "home later new");
    roll_back().await;
    assert_eq!(ask(here, "GET", "/").await.0, "home later");
    assert_eq!(ask(work, "GET", "/").await.0, "work");
    let newest = copies().remove(0);
    assert_eq!(newest.1, "2.0.0");
    let kept: Vec<String> = std::fs::read_dir(&newest.2).unwrap().map(|w| std::fs::read_to_string(w.unwrap().path().join("notes.txt")).unwrap()).collect();
    assert!(kept.iter().any(|k| k.trim() == "home later new"), "{kept:?}");
    for v in ["1.2.0", "1.3.0", "1.4.0", "1.5.0"] {
        install(v, 0).await;
    }
    assert_eq!(copies().len(), mini_host::service_data::KEPT);

    // Deleting the app with its data deletes the copies too.
    let r = call("DELETE", format!("{}/api/v1/apps/{APP}?purge=1", t.host.url()), Some(t.shell.clone()), None).await;
    assert_eq!(r.status, 200, "{}", r.body);
    for _ in 0..100 {
        if copies().is_empty() && !t.profile.join("services").join(APP).exists() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the app's data is still there");
}

/// What the app hears when its server falls over half way through an answer, answers too much, or was stopped by Mini: never half an
/// answer as if it were the whole.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_answer_that_is_not_whole_is_an_error() {
    const SERVER: &str = r#"
import http.server, os, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200); self.send_header("Content-Type", "application/json")
        if self.path == "/chunks": self.send_header("Transfer-Encoding", "chunked"); self.end_headers(); self.wfile.write(b"5\r\n[1,2,\r\n"); self.wfile.flush(); os._exit(3)
        self.send_header("Content-Length", str(40 << 20) if self.path == "/large" else "1000" if self.path == "/half" else "2"); self.end_headers(); self.wfile.write(b"[]")
        if self.path == "/half": self.wfile.flush(); os._exit(3)
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
"#;
    let t = start().await;
    t.install(A, &["python3"]).await;
    let script = t.dir.join("answers.py");
    std::fs::write(&script, SERVER).unwrap();
    let tok = t.app_token(A).await;
    for (path, status, said) in [("/", 200, ""), ("/large", 502, "larger than 32 MB"), ("/half", 502, "in the middle of its answer"), ("/chunks", 502, "in the middle of its answer")] {
        let r = t.svc(&tok, "start", json!({ "id": "s", "command": "python3", "args": [script, "${port}"] })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        let proxy = format!("{}{path}", r.body["service"]["proxy"].as_str().unwrap());
        let r = t.get(proxy.trim_end_matches('/'), Some(&tok)).await;
        assert_eq!(r.status, status, "{path}: {}", r.body);
        assert!(r.body.to_string().contains(said), "{path}: {}", r.body);
        for _ in 0..100 {
            if !t.running(&tok, "s").await || !path.contains("half") && path != "/chunks" {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }
    let _ = t.svc(&tok, "stop", json!({ "id": "s" })).await;
    let r = t.get(&format!("/api/v1/service/{A}/s/items"), Some(&tok)).await;
    assert_eq!((r.status, r.body["error"]["detail"]["reason"].as_str()), (404, Some("not_running")), "{}", r.body);
    let r = t.svc(&tok, "request", json!({ "id": "s", "path": "/items" })).await;
    assert_eq!((r.status, r.body["error"]["detail"]["reason"].as_str()), (404, Some("not_running")), "{}", r.body);
}

/// An app's own server gets a share of the computer: too much memory or too many programs end it, with the reason in what the app
/// is told, and data at its limit can be read and deleted but not added to.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_apps_own_server_keeps_to_its_share_of_the_computer() {
    const APP: &str = "dev.test.greedy";
    // The path says what to take: /memory, /programs, /disk, or nothing.
    const SERVER: &str = r#"
import http.server, os, subprocess, sys
kept = []
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/memory": kept.append(bytearray(os.urandom(1 << 20)) * 90); kept.append(subprocess.Popen([sys.executable, "-c", "import os,time;b=bytearray(os.urandom(1<<20))*90;time.sleep(60)"]))
        if self.path == "/programs": kept.extend(subprocess.Popen(["sleep", "60"]) for _ in range(12))
        self.send_response(200); self.send_header("Content-Length", "2"); self.end_headers(); self.wfile.write(b"ok")
    def do_POST(self):
        with open("big", "wb") as f: f.write(b"x" * (5 << 20))
        self.do_GET()
    def do_DELETE(self):
        os.remove("big"); self.do_GET()
    def log_message(self, *a): pass
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
"#;
    let t = start().await;
    t.host.set_service_room(mini_host::service::Room { memory: 150 << 20, disk: 4 << 20, programs: 8, look: Duration::from_millis(200) });
    let manifest = json!({
        "schema": "mini.app/v1", "id": APP, "name": "Greedy", "version": "1.0.0", "publisher": {"id": "test", "name": "Test"}, "icon": "icon.svg",
        "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "host.service", "commands": ["python3"], "confined": true, "reason": "Run its server"}]
    });
    let out = t.dir.join("greedy.minipkg");
    let mut zip = zip::ZipWriter::new(std::fs::File::create(&out).unwrap());
    for (p, c) in [("manifest.json", manifest.to_string()), ("ui/index.html", "<!doctype html>".into()), ("icon.svg", "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into()), ("server/app.py", SERVER.to_string())] {
        zip.start_file(p, zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(c.as_bytes()).unwrap();
    }
    zip.finish().unwrap();
    let r = t.post("/api/v1/apps/install", &t.shell, json!({ "source": { "kind": "file", "path": out }, "scope": { "kind": "user" } })).await;
    let r = t.post("/api/v1/apps/install/confirm", &t.shell, json!({ "reviewId": r.body["review"]["id"], "grants": ["host.service"] })).await;
    assert_eq!(r.status, 200, "{}", r.body);
    let tok = t.app_token(APP).await;
    let up = async || {
        let r = t.svc(&tok, "start", json!({ "id": "s", "command": "python3", "args": ["${appDir}/server/app.py", "${port}"] })).await;
        assert_eq!(r.status, 200, "{}", r.body);
        format!("{}{}", t.host.url(), r.body["service"]["proxy"].as_str().unwrap())
    };
    let state = async || t.svc(&tok, "status", json!({ "id": "s" })).await.body["service"].clone();

    for (take, why) in [("memory", "150 MB of memory"), ("programs", "8 programs")] {
        let url = up().await;
        assert_eq!(call("GET", format!("{url}/look"), Some(tok.clone()), None).await.status, 200);
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(state().await["running"], true, "a modest one is left alone");
        let _ = call("GET", format!("{url}/{take}"), Some(tok.clone()), None).await;
        let mut now = Value::Null;
        for _ in 0..100 {
            now = state().await;
            if now["running"] == false {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(now["exit"]["over"].as_str().is_some_and(|w| w.contains(why)), "{take}: {now}");
        assert!(now["logTail"].as_str().unwrap().contains("Mini stopped this server"), "{now}");
    }

    // 4 MB is the limit of each file too, so the write stops there.
    let url = up().await;
    let _ = call("POST", format!("{url}/disk"), Some(tok.clone()), None).await;
    let mut last = 0;
    for _ in 0..100 {
        last = call("POST", format!("{url}/disk"), Some(tok.clone()), None).await.status;
        if last == 409 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(last, 409, "a full one takes nothing more");
    assert_eq!(call("GET", format!("{url}/look"), Some(tok.clone()), None).await.status, 200, "but it can be read");
    assert_eq!(call("DELETE", format!("{url}/big"), Some(tok.clone()), None).await.status, 200, "and cleared");
}
