//! HTTP integration tests: each test spawns a real portal on port 0 in a temp dir.

#[path = "common/mod.rs"]
mod common;
use common::audience_package;
use mini_portal::{serve, PortalConfig, RunningPortal};
use serde_json::{json, Value};
use std::io::Write;

struct TestPortal {
    rt: tokio::runtime::Runtime,
    portal: Option<RunningPortal>,
    base: String,
    agent: ureq::Agent,
    _dir: Option<tempfile::TempDir>,
    setup_code: Option<String>,
}

fn start_at(path: &std::path::Path, seed_demo: bool, seed_packages: Vec<Vec<u8>>) -> TestPortal {
    start_closed(path, seed_demo, seed_packages, None)
}

fn start_closed(path: &std::path::Path, seed_demo: bool, seed_packages: Vec<Vec<u8>>, closed: Option<bool>) -> TestPortal {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let portal = rt
        .block_on(serve(PortalConfig {
            data_dir: path.to_path_buf(),
            listen: "127.0.0.1:0".parse().unwrap(),
            public_url: None,
            seed_demo,
            closed,
            seed_packages,
            federation: None,
            federation_insecure_local: None,
            shared_bots: None,
        }))
        .expect("portal starts");
    let base = portal.api_url();
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).build().into();
    // The code the server printed is not recoverable (only its hash is kept), so make a known one the way an operator would.
    let setup_code = rt.block_on(portal.state().store.write(|tx| mini_portal::setup_code::issue(tx))).ok();
    TestPortal { rt, portal: Some(portal), base, agent, _dir: None, setup_code }
}

fn start() -> TestPortal {
    let dir = tempfile::tempdir().unwrap();
    let mut p = start_at(dir.path(), false, vec![]);
    p._dir = Some(dir);
    p
}

impl Drop for TestPortal {
    fn drop(&mut self) {
        if let Some(p) = self.portal.take() {
            self.rt.block_on(p.shutdown());
        }
    }
}

type Resp = (u16, Value);

impl TestPortal {
    fn call(&self, method: &str, path: &str, token: Option<&str>, body: Option<Value>) -> Resp {
        let url = format!("{}{}", self.base, path);
        let auth = token.map(|t| format!("Bearer {t}"));
        let send = || match method {
            "GET" | "DELETE" => {
                let mut r = if method == "GET" { self.agent.get(&url) } else { self.agent.delete(&url) };
                if let Some(a) = &auth {
                    r = r.header("Authorization", a);
                }
                r.call()
            }
            _ => {
                let mut r = match method {
                    "POST" => self.agent.post(&url),
                    "PUT" => self.agent.put(&url),
                    _ => self.agent.patch(&url),
                };
                if let Some(a) = &auth {
                    r = r.header("Authorization", a);
                }
                r.send_json(body.clone().unwrap_or(json!({})))
            }
        };
        // The server may close a kept-alive connection after answering a request whose body it
        // never read (every early 401/403). The request that hit the closed connection was never
        // processed, so trying again is safe.
        let mut res = send();
        for _ in 0..3 {
            if matches!(&res, Err(ureq::Error::Io(_))) {
                res = send();
            }
        }
        let res = res.expect("request");
        let status = res.status().as_u16();
        let bytes = res.into_body().read_to_vec().unwrap();
        let v = if bytes.is_empty() { Value::Null } else { serde_json::from_slice(&bytes).unwrap_or(Value::Null) };
        (status, v)
    }
    fn get(&self, path: &str, t: &str) -> Resp {
        self.call("GET", path, Some(t), None)
    }
    fn post(&self, path: &str, t: &str, body: Value) -> Resp {
        self.call("POST", path, Some(t), Some(body))
    }
    fn put(&self, path: &str, t: &str, body: Value) -> Resp {
        self.call("PUT", path, Some(t), Some(body))
    }
    fn ok(&self, r: Resp) -> Value {
        assert_eq!(r.0, 200, "unexpected response: {}", r.1);
        r.1
    }

    fn register(&self, email: &str, name: &str, invite: Option<&str>) -> (String, Value) {
        let v = self.ok(self.call(
            "POST",
            "/auth/register",
            None,
            Some(json!({"email": email, "name": name, "password": "correct horse", "inviteToken": invite, "setupCode": self.setup_code})),
        ));
        (v["token"].as_str().unwrap().to_string(), v)
    }

    /// Invites `email` with `role` (and workspaces), registers them with the invite; returns (token, userId).
    fn join(&self, admin: &str, org: &str, email: &str, role: &str, ws: &[&str]) -> (String, String) {
        let inv = self.ok(self.post(
            &format!("/orgs/{org}/invites"),
            admin,
            json!({"email": email, "role": role, "workspaceIds": ws}),
        ));
        let (t, v) = self.register(email, email.split('@').next().unwrap(), inv["token"].as_str());
        (t, v["user"]["id"].as_str().unwrap().to_string())
    }

    fn upload(&self, token: &str, pkg: &[u8], fields: &[(&str, &str)]) -> Resp {
        let boundary = "----miniportaltestboundary";
        let mut body = Vec::new();
        for (k, v) in fields {
            write!(body, "--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n").unwrap();
        }
        write!(
            body,
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"app.minipkg\"\r\nContent-Type: application/zip\r\n\r\n"
        )
        .unwrap();
        body.extend_from_slice(pkg);
        write!(body, "\r\n--{boundary}--\r\n").unwrap();
        // A one-off agent: when the server refuses the request before reading the body (e.g. a
        // pending device) it closes the connection, which must not poison the shared pool.
        let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).build().into();
        let res = agent
            .post(&format!("{}/packages", self.base))
            .header("Authorization", &format!("Bearer {token}"))
            .content_type(format!("multipart/form-data; boundary={boundary}"))
            .send(&body[..])
            .expect("upload");
        let status = res.status().as_u16();
        let v: Value = serde_json::from_slice(&res.into_body().read_to_vec().unwrap()).unwrap_or(Value::Null);
        (status, v)
    }

    fn download(&self, token: &str, id: &str, v: &str) -> (u16, Vec<u8>, Option<String>) {
        let res = self
            .agent
            .get(&format!("{}/packages/{id}/versions/{v}/download", self.base))
            .header("Authorization", &format!("Bearer {token}"))
            .call()
            .unwrap();
        let sha = res.headers().get("x-mini-sha256").and_then(|h| h.to_str().ok()).map(String::from);
        (res.status().as_u16(), res.into_body().read_to_vec().unwrap(), sha)
    }

    fn download_status(&self, token: &str, id: &str, v: &str) -> u16 {
        self.agent
            .get(&format!("{}/packages/{id}/versions/{v}/download", self.base))
            .header("Authorization", &format!("Bearer {token}"))
            .call()
            .unwrap()
            .status()
            .as_u16()
    }

    fn catalog_ids(&self, token: &str, query: &str) -> Vec<String> {
        let v = self.ok(self.get(&format!("/catalog{query}"), token));
        v["items"].as_array().unwrap().iter().map(|i| i["packageId"].as_str().unwrap().to_string()).collect()
    }
}

/// Builds a package by zipping a temp folder.
fn package(id: &str, version: &str, extra: &[(&str, &[u8])]) -> Vec<u8> {
    package_by(id, "test", version, extra)
}

/// The same with the publisher id the manifest declares.
fn package_by(id: &str, publisher: &str, version: &str, extra: &[(&str, &[u8])]) -> Vec<u8> {
    let dir = tempfile::tempdir().unwrap();
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": version,
        "publisher": {"id": publisher, "name": "Test"}, "description": "A test app", "icon": "icon.svg",
        "category": "productivity", "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "storage.kv", "reason": "state"}],
    });
    std::fs::create_dir_all(dir.path().join("ui")).unwrap();
    std::fs::write(dir.path().join("manifest.json"), serde_json::to_vec(&manifest).unwrap()).unwrap();
    std::fs::write(dir.path().join("ui/index.html"), "<!doctype html><p>hi</p>").unwrap();
    std::fs::write(dir.path().join("icon.svg"), "<svg viewBox=\"0 0 16 16\"></svg>").unwrap();
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    let mut files = Vec::new();
    for e in walk(dir.path()) {
        let rel = e.strip_prefix(dir.path()).unwrap().to_string_lossy().replace('\\', "/");
        files.push((rel, std::fs::read(&e).unwrap()));
    }
    for (name, data) in extra {
        files.push((name.to_string(), data.to_vec()));
    }
    for (name, data) in files {
        w.start_file(name, opts).unwrap();
        w.write_all(&data).unwrap();
    }
    w.finish().unwrap().into_inner()
}

fn walk(p: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(p).unwrap() {
        let e = e.unwrap().path();
        if e.is_dir() {
            out.extend(walk(&e));
        } else {
            out.push(e);
        }
    }
    out
}

/// Operator + org "Acme" with workspaces Engineering (project Mini 1.4) and Support.
struct World {
    op: String,
    org: String,
    eng: String,
    support: String,
    project: String,
}

fn world(p: &TestPortal) -> World {
    let (op, _) = p.register("admin@acme.test", "Admin", None);
    let org = p.ok(p.post("/orgs", &op, json!({"name": "Acme", "slug": "acme"})))["org"]["id"].as_str().unwrap().to_string();
    let eng = p.ok(p.post(&format!("/orgs/{org}/workspaces"), &op, json!({"name": "Engineering"})))["workspace"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let support = p.ok(p.post(&format!("/orgs/{org}/workspaces"), &op, json!({"name": "Support"})))["workspace"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let project = p.ok(p.post(&format!("/workspaces/{eng}/projects"), &op, json!({"name": "Mini 1.4"})))["project"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    World { op, org, eng, support, project }
}

// ---------------------------------------------------------------- tests

#[test]
fn register_login_operator_and_sessions() {
    let p = start();
    let (t1, v1) = p.register("first@x.test", "First", None);
    assert_eq!(v1["user"]["isOperator"], true, "first user is operator");
    let (_, v2) = p.register("second@x.test", "Second", None);
    assert_eq!(v2["user"]["isOperator"], false);
    assert_eq!(p.call("POST", "/auth/register", None, Some(json!({"email": "first@x.test", "name": "x", "password": "longenough"}))).0, 409);
    assert_eq!(p.call("POST", "/auth/register", None, Some(json!({"email": "short@x.test", "name": "x", "password": "short"}))).0, 400);

    let login = |pw: &str| {
        p.call(
            "POST",
            "/auth/login",
            None,
            Some(json!({"email": "First@X.test", "password": pw, "device": {"name": "MacBook", "os": "macos", "miniVersion": "0.1.0"}})),
        )
    };
    let bad = login("wrong password");
    assert_eq!(bad.0, 401);
    assert_eq!(bad.1["error"]["code"], "unauthenticated");
    let good = p.ok(login("correct horse"));
    let t2 = good["token"].as_str().unwrap().to_string();
    assert_eq!(good["device"]["status"], "approved");
    assert_eq!(p.ok(p.get("/me/devices", &t2))["devices"].as_array().unwrap().len(), 1);
    let me = p.ok(p.get("/me", &t1));
    assert_eq!(me["user"]["email"], "first@x.test");
    assert_eq!(me["orgs"], json!([]));

    assert_eq!(p.call("GET", "/me", None, None).0, 401);
    assert_eq!(p.get("/me", "garbage").0, 401);
    p.ok(p.post("/auth/logout", &t2, json!({})));
    assert_eq!(p.get("/me", &t2).0, 401, "logged-out token is dead");
    p.ok(p.get("/me", &t1));
    let h = p.ok(p.call("GET", "/health", None, None));
    assert_eq!(h["ok"], true);
    // CORS: local host origins are allowed, others are not
    let cors = |origin: &str| {
        let r = p.agent.get(&format!("{}/health", p.base)).header("Origin", origin).call().unwrap();
        r.headers().get("access-control-allow-origin").map(|v| v.to_str().unwrap().to_string())
    };
    assert_eq!(cors("http://127.0.0.1:7410").as_deref(), Some("http://127.0.0.1:7410"));
    assert_eq!(cors("http://localhost:5173").as_deref(), Some("http://localhost:5173"));
    assert_eq!(cors("http://localhost.evil.test"), None);
    assert_eq!(cors("https://evil.test"), None);
}

#[test]
fn orgs_workspaces_projects_and_permissions() {
    let p = start();
    let w = world(&p);
    let orgs = p.ok(p.get("/orgs", &w.op));
    assert_eq!(orgs["orgs"][0]["role"], "owner");
    // slug lookups and conflicts
    p.ok(p.get("/orgs/acme", &w.op));
    assert_eq!(p.post("/orgs", &w.op, json!({"name": "Other", "slug": "acme"})).0, 409);

    let (member, member_id) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[&w.eng]);
    let (outsider, _) = p.register("out@else.test", "Out", None);
    // member cannot create a workspace; outsider cannot even see the org
    let r = p.post(&format!("/orgs/{}/workspaces", w.org), &member, json!({"name": "Rogue"}));
    assert_eq!(r.0, 403);
    assert_eq!(r.1["error"]["code"], "forbidden");
    assert_eq!(p.get(&format!("/orgs/{}", w.org), &outsider).0, 404);
    // member (not ws admin) cannot create projects; the workspace admin (creator) can
    assert_eq!(p.post(&format!("/workspaces/{}/projects", w.eng), &member, json!({"name": "Nope"})).0, 403);
    // make rahul workspace admin of Support → can create projects there, not in Engineering
    p.ok(p.put(
        &format!("/workspaces/{}/members", w.support),
        &w.op,
        json!({"members": [{"userId": member_id, "role": "admin"}]}),
    ));
    p.ok(p.post(&format!("/workspaces/{}/projects", w.support), &member, json!({"name": "Helpdesk"})));
    // workspace visibility: rahul sees both now; the project list is scoped
    let wss = p.ok(p.get(&format!("/orgs/{}/workspaces", w.org), &member));
    assert_eq!(wss["workspaces"].as_array().unwrap().len(), 2);
    let me = p.ok(p.get("/me", &member));
    assert_eq!(me["orgs"][0]["role"], "member");
    assert_eq!(me["orgs"][0]["workspaces"].as_array().unwrap().len(), 2);
    // patch and member listing
    p.ok(p.call("PATCH", &format!("/workspaces/{}", w.eng), Some(&w.op), Some(json!({"name": "Eng"}))));
    assert_eq!(p.call("PATCH", &format!("/orgs/{}", w.org), Some(&member), Some(json!({"name": "X"}))).0, 403);
    p.ok(p.call("PATCH", &format!("/orgs/{}", w.org), Some(&w.op), Some(json!({"color": "#3366ff"}))));
    let members = p.ok(p.get(&format!("/orgs/{}/members?q=rahul", w.org), &w.op));
    assert_eq!(members["members"].as_array().unwrap().len(), 1);
    let pm = p.ok(p.get(&format!("/projects/{}/members", w.project), &w.op));
    assert_eq!(pm["members"][0]["role"], "manager");
    // roles: admin cannot be set by a member; owner role by owner works
    assert_eq!(p.call("PATCH", &format!("/orgs/{}/members/{member_id}", w.org), Some(&member), Some(json!({"role": "admin"}))).0, 403);
    let r = p.ok(p.call("PATCH", &format!("/orgs/{}/members/{member_id}", w.org), Some(&w.op), Some(json!({"role": "developer"}))));
    assert_eq!(r["member"]["role"], "developer");
    // deleting a project needs workspace admin
    assert_eq!(p.call("DELETE", &format!("/projects/{}", w.project), Some(&member), None).0, 403);
}

#[test]
fn invite_preview_accept_memberships() {
    let p = start();
    let w = world(&p);
    let inv = p.ok(p.post(
        &format!("/orgs/{}/invites", w.org),
        &w.op,
        json!({"email": "Lena@Acme.test", "role": "guest", "workspaceIds": [w.support], "message": "Welcome"}),
    ));
    let token = inv["token"].as_str().unwrap().to_string();
    assert_eq!(inv["invite"]["status"], "pending");
    // token is shown once: the list does not contain it
    let list = p.ok(p.get(&format!("/orgs/{}/invites", w.org), &w.op));
    assert!(!list.to_string().contains(&token));
    // preview without auth
    let pv = p.ok(p.call("GET", &format!("/invites/{token}/preview"), None, None));
    assert_eq!(pv["org"]["name"], "Acme");
    assert_eq!(pv["role"], "guest");
    assert_eq!(pv["inviter"]["email"], "admin@acme.test");
    assert_eq!(pv["workspaces"][0]["name"], "Support");
    assert_eq!(p.call("GET", "/invites/nope/preview", None, None).0, 404);
    // wrong account cannot accept
    let (other, _) = p.register("other@acme.test", "Other", None);
    assert_eq!(p.post("/invites/accept", &other, json!({"token": token})).0, 403);
    // right account accepts after registering separately
    let (lena, _) = p.register("lena@acme.test", "Lena", None);
    let acc = p.ok(p.post("/invites/accept", &lena, json!({"token": token})));
    assert_eq!(acc["membership"]["role"], "guest");
    assert_eq!(acc["workspaces"][0]["id"], w.support);
    assert!(acc["installs"].is_array());
    let me = p.ok(p.get("/me", &lena));
    assert_eq!(me["orgs"][0]["workspaces"].as_array().unwrap().len(), 1);
    assert_eq!(me["orgs"][0]["workspaces"][0]["role"], "member");
    // the same person replaying their link gets the same answer (a retry after a dropped connection); anyone else is refused
    let again = p.ok(p.post("/invites/accept", &lena, json!({"token": token})));
    assert_eq!((&again["membership"]["role"], &again["workspaces"][0]["id"]), (&acc["membership"]["role"], &acc["workspaces"][0]["id"]));
    assert_eq!(p.post("/invites/accept", &other, json!({"token": token})).0, 400);
    assert_eq!(p.ok(p.call("GET", &format!("/invites/{token}/preview"), None, None))["status"], "accepted");
    // register-with-invite path + revoke
    let (_, uid) = p.join(&w.op, &w.org, "sara@acme.test", "approver", &[&w.eng]);
    assert!(uid.starts_with("usr_"));
    let inv2 = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": "x@acme.test"})));
    let id2 = inv2["invite"]["id"].as_str().unwrap();
    p.ok(p.call("DELETE", &format!("/orgs/{}/invites/{id2}", w.org), Some(&w.op), None));
    let r = p.call("POST", "/auth/register", None, Some(json!({"email": "x@acme.test", "name": "X", "password": "longenough", "inviteToken": inv2["token"]})));
    assert_eq!(r.0, 400, "revoked invite cannot be used: {}", r.1);
    // guests cannot invite
    assert_eq!(p.post(&format!("/orgs/{}/invites", w.org), &lena, json!({"email": "y@acme.test"})).0, 403);
}

#[test]
fn invite_operation_recovers_discarded_reply_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let w = world(&p);
    let operation = "create-recovery-operation-1";
    let path = format!("/orgs/{}/invites", w.org);
    let status = format!("{path}/operations/{operation}");
    let payload = json!({
        "operationId": operation, "email": "new-person@acme.test", "role": "guest",
        "workspaceIds": [w.support], "message": "Reviewed note", "expiresInDays": 2
    });
    let (other_issuer, _) = p.join(&w.op, &w.org, "issuer@acme.test", "admin", &[]);
    let (member, _) = p.join(&w.op, &w.org, "member@acme.test", "member", &[]);
    assert_eq!(p.get(&status, &w.op).0, 404);
    // Observe the commit through the successful HTTP response, but discard its unread body.
    let response = p.agent.post(&format!("{}{path}", p.base))
        .header("Authorization", &format!("Bearer {}", w.op))
        .send_json(&payload).unwrap();
    assert_eq!(response.status().as_u16(), 200);
    drop(response);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let receipt = p.ok(p.get(&status, &w.op));
    assert_eq!(receipt["recovered"], true);
    let invite = &receipt["invite"];
    assert_eq!(invite["status"], "pending");
    assert_eq!(invite["role"], "guest");
    assert_eq!(invite["workspaceIds"], json!([w.support]));
    assert_eq!(invite["message"], "Reviewed note");
    assert!(receipt.get("token").is_none());
    assert!(receipt.get("url").is_none());
    assert_eq!(p.ok(p.post(&path, &w.op, payload.clone())), receipt);
    let mut changed = payload.clone();
    changed["role"] = json!("member");
    assert_eq!(p.post(&path, &w.op, changed).0, 409);
    assert_eq!(p.get(&status, &other_issuer).0, 404);
    assert_eq!(p.get(&status, &member).0, 403);
    let other_org = p.ok(p.post("/orgs", &w.op, json!({"name": "Other team"})));
    let other_id = other_org["org"]["id"].as_str().unwrap();
    let other_status = format!("/orgs/{other_id}/invites/operations/{operation}");
    assert_eq!(p.get(&other_status, &w.op).0, 404);
    let list = p.ok(p.get(&path, &w.op));
    assert_eq!(list["invites"].as_array().unwrap().iter()
        .filter(|inv| inv["email"] == "new-person@acme.test").count(), 1);
    // Recovery is issuer-scoped, but another admin still manages existing invitations.
    let id = invite["id"].as_str().unwrap();
    assert_eq!(p.ok(p.call("DELETE", &format!("{path}/{id}"), Some(&other_issuer), None))["invite"]["status"], "revoked");
    let replay = p.ok(p.post(&path, &w.op, payload));
    assert_eq!(replay["invite"]["id"], id);
    assert_eq!(replay["invite"]["status"], "revoked");
    assert!(replay.get("token").is_none());
}

#[test]
fn invite_operation_concurrent_retries_issue_one_link() {
    let p = start();
    let w = world(&p);
    let path = format!("/orgs/{}/invites", w.org);
    let payload = json!({
        "operationId": "one-reviewed-recipient-operation", "email": "ready@acme.test",
        "role": "guest", "workspaceIds": [w.support]
    });
    let (a, b) = std::thread::scope(|scope| {
        let a = scope.spawn(|| p.post(&path, &w.op, payload.clone()));
        let b = p.post(&path, &w.op, payload.clone());
        (a.join().unwrap(), b)
    });
    let responses = [p.ok(a), p.ok(b)];
    assert_eq!(responses[0]["invite"]["id"], responses[1]["invite"]["id"]);
    let links: Vec<_> = responses.iter().filter_map(|r| r["token"].as_str()).collect();
    assert_eq!(links.len(), 1);
    let (recipient, _) = p.register("ready@acme.test", "Recipient", None);
    let enrolled = p.ok(p.post("/invites/accept", &recipient, json!({"token": links[0]})));
    assert_eq!(enrolled["membership"]["role"], "guest");
    assert_eq!(enrolled["workspaces"].as_array().unwrap().len(), 1);
    assert_eq!(enrolled["workspaces"][0]["id"], w.support);
    let receipt = p.ok(p.post(&path, &w.op, payload));
    assert_eq!(receipt["invite"]["status"], "accepted");
    assert!(receipt.get("token").is_none());
    assert_eq!(p.post(&path, &w.op, json!({"operationId": "short", "email": "other@acme.test"})).0, 400);
}

#[test]
fn invite_replacement_retires_only_the_reviewed_invite_and_recovers_without_a_code() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let w = world(&p);
    let (other_admin, _) = p.join(&w.op, &w.org, "other-admin@acme.test", "admin", &[]);
    let create = format!("/orgs/{}/invites", w.org);
    let payload = json!({"operationId": "reviewed-replacement-target", "email": "first@acme.test",
        "role": "guest", "workspaceIds": [w.eng], "projectIds": [w.project], "expiresInDays": 2, "message": "For the first teammate"});
    let initial = p.ok(p.post(&create, &w.op, payload));
    let unrelated = p.ok(p.post(&create, &w.op, json!({"operationId": "unrelated-review-invite", "email": "other@acme.test"})));
    let original_id = initial["invite"]["id"].as_str().unwrap();
    let replace = format!("{create}/{original_id}/replacement");
    assert_eq!(p.get(&replace, &w.op).0, 404);
    assert_eq!(p.post(&replace, &other_admin, json!({})).0, 404);
    let replaced = p.ok(p.post(&replace, &w.op, json!({})));
    assert_ne!(replaced["invite"]["id"], original_id);
    for field in ["email", "role", "workspaceIds", "projectIds", "message", "expiresAt"] {
        assert_eq!(replaced["invite"][field], initial["invite"][field]);
    }
    let original = p.ok(p.get(&format!("{create}/operations/reviewed-replacement-target"), &w.op));
    assert_eq!(original["invite"]["status"], "revoked");
    let other = p.ok(p.get(&format!("{create}/operations/unrelated-review-invite"), &w.op));
    assert_eq!(other["invite"]["id"], unrelated["invite"]["id"]);
    assert_eq!(other["invite"]["status"], "pending");
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let status = p.ok(p.get(&replace, &w.op));
    assert_eq!(status["invite"]["id"], replaced["invite"]["id"]);
    assert!(status.get("token").is_none() && status.get("url").is_none());
    assert_eq!(p.ok(p.post(&replace, &w.op, json!({}))), status);
    let (recipient, _) = p.register("first@acme.test", "Teammate", None);
    assert_eq!(p.post("/invites/accept", &recipient, json!({"token": initial["token"]})).0, 400);
    let accepted = p.ok(p.post("/invites/accept", &recipient, json!({"token": replaced["token"]})));
    assert_eq!(accepted["membership"]["role"], "guest");
    assert_eq!(accepted["workspaces"].as_array().unwrap().len(), 1);
    assert_eq!(accepted["workspaces"][0]["id"], w.eng);
    assert_eq!(accepted["projects"][0]["id"], w.project);
    assert_eq!(p.ok(p.get(&replace, &w.op))["invite"]["status"], "accepted");
    let child = replaced["invite"]["id"].as_str().unwrap();
    assert_eq!(p.post(&format!("{create}/{child}/replacement"), &w.op, json!({})).0, 409);

    // A second lost replacement reply can be resolved by following that exact pending invite, not the original.
    let parent = unrelated["invite"]["id"].as_str().unwrap();
    let first_path = format!("{create}/{parent}/replacement");
    let res = p.agent.post(&format!("{}{first_path}", p.base))
        .header("Authorization", &format!("Bearer {}", w.op)).send_json(json!({})).unwrap();
    assert_eq!(res.status().as_u16(), 200);
    drop(res);
    let first = p.ok(p.get(&first_path, &w.op));
    let child2 = first["invite"]["id"].as_str().unwrap();
    let final_link = p.ok(p.post(&format!("{create}/{child2}/replacement"), &w.op, json!({})));
    assert_ne!(final_link["invite"]["id"], child2);
    assert_eq!(p.ok(p.get(&first_path, &w.op))["invite"]["status"], "revoked");
    assert!(final_link["token"].is_string());
}

#[test]
fn invite_replacement_and_enrollment_are_serialized() {
    let p = start();
    let w = world(&p);
    let invites = format!("/orgs/{}/invites", w.org);
    let initial = p.ok(p.post(&invites, &w.op, json!({
        "operationId": "replacement-race-operation", "email": "race@acme.test",
        "role": "guest", "workspaceIds": [w.support]
    })));
    let id = initial["invite"]["id"].as_str().unwrap();
    let replace = format!("{invites}/{id}/replacement");
    let (recipient, _) = p.register("race@acme.test", "Teammate", None);
    let (accepted, replacement) = std::thread::scope(|s| {
        let a = s.spawn(|| p.post("/invites/accept", &recipient, json!({"token": initial["token"]})));
        let r = p.post(&replace, &w.op, json!({}));
        (a.join().unwrap(), r)
    });
    match (accepted.0, replacement.0) {
        (200, 409) => {
            assert_eq!(p.get(&replace, &w.op).0, 404);
            assert_eq!(accepted.1["workspaces"][0]["id"], w.support);
        }
        (400, 200) => {
            let status = p.ok(p.get(&replace, &w.op));
            assert_eq!(status["invite"]["id"], replacement.1["invite"]["id"]);
            assert!(status.get("token").is_none());
            let a = p.ok(p.post("/invites/accept", &recipient, json!({"token": replacement.1["token"]})));
            assert_eq!(a["workspaces"][0]["id"], w.support);
        }
        other => panic!("unexpected accept/replacement statuses: {other:?}"),
    }
    let me = p.ok(p.get("/me", &recipient));
    assert_eq!(me["orgs"][0]["role"], "guest");
    assert_eq!(me["orgs"][0]["workspaces"].as_array().unwrap().len(), 1);
}

#[test]
#[ignore = "requires offline-installed Portal app dependencies and corepack"]
fn rendered_portal_invite_recovery() {
    let p = start();
    let w = world(&p);
    let me = p.ok(p.get("/me", &w.op));
    let user = me["user"]["id"].as_str().unwrap();
    let (recipient, _) = p.register("lost@acme.test", "Recipient", None);
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/invite-recovery-ui.test.ts", "-t", "real disposable Portal"])
        .current_dir(std::env::current_dir().unwrap().join("../.."))
        .env("MINI_P112_ORIGIN", &p.base)
        .env("MINI_P112_ADMIN", &w.op)
        .env("MINI_P112_RECIPIENT", recipient)
        .env("MINI_P112_ORG", &w.org)
        .env("MINI_P112_WORKSPACE", &w.eng)
        .env("MINI_P112_ISSUER", user)
        .status().unwrap();
    assert!(status.success());
}

#[test]
#[ignore = "requires a pinned provider-disabled Mini fixture and offline-installed Portal app dependencies"]
fn rendered_invite_batch_after_private_host_restart() {
    let p = start();
    let w = world(&p);
    let me = p.ok(p.get("/me", &w.op));
    let owner = me["user"]["id"].as_str().unwrap();
    let (_, other) = p.join(&w.op, &w.org, "other-issuer@acme.test", "admin", &[&w.eng]);
    let fixture = std::env::var("MINI_P113_HOST").expect("pin the private test-only fixture");
    let binary_digest = std::env::var("MINI_P113_HOST_SHA256").expect("pin the fixture digest");
    let package_digest = std::env::var("MINI_P113_APP_SHA256").expect("pin the Portal package digest");
    // Cargo starts integration tests in their package root, not an archive path embedded
    // in a reused build artifact.
    let root = std::env::current_dir().unwrap().join("../..");
    assert!(root.join("apps/portal/src/invite-recovery-ui.test.ts").is_file());
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/invite-recovery-ui.test.ts", "-t", "private Mini host restart"])
        .current_dir(root)
        .env("MINI_P113_PORTAL", &p.base)
        .env("MINI_P113_ORG", &w.org)
        .env("MINI_P113_WORKSPACE", &w.eng)
        .env("MINI_P113_OWNER", owner)
        .env("MINI_P113_OTHER_ADMIN", other)
        .env("MINI_P113_HOST", fixture)
        .env("MINI_P113_HOST_SHA256", binary_digest)
        .env("MINI_P113_APP_SHA256", package_digest)
        .status().unwrap();
    assert!(status.success());
}

#[test]
fn user_scope_publish_is_private_and_downloads_are_gated() {
    let p = start();
    let (dev, _) = p.register("dev@x.test", "Dev", None);
    let (other, _) = p.register("other@x.test", "Other", None);
    let pkg = package("dev.x.private", "1.0.0", &[]);
    let r = p.ok(p.upload(&dev, &pkg, &[("scopeKind", "user")]));
    assert_eq!(r["listing"]["status"], "approved");
    assert_eq!(r["listing"]["scopeKind"], "user");
    assert_eq!(r["version"]["scan"]["ok"], true);
    assert_eq!(p.catalog_ids(&dev, ""), vec!["dev.x.private"]);
    assert!(p.catalog_ids(&other, "").is_empty(), "user listings are visible only to the publisher");
    let (status, bytes, sha) = p.download(&dev, "dev.x.private", "1.0.0");
    assert_eq!(status, 200);
    assert_eq!(bytes, pkg);
    assert_eq!(sha.as_deref(), r["version"]["sha256"].as_str());
    assert_eq!(p.download(&other, "dev.x.private", "1.0.0").0, 404);
    assert_eq!(p.get("/packages/dev.x.private", &other).0, 404);
    p.ok(p.get("/packages/dev.x.private/versions", &dev));
    // someone else cannot claim the same package id
    let r = p.upload(&other, &package("dev.x.private", "2.0.0", &[]), &[("scopeKind", "user")]);
    assert_eq!(r.0, 409);
    assert_eq!(r.1["error"]["code"], "conflict");
    // and the publisher cannot list it for someone else's user scope
    assert_eq!(p.upload(&dev, &package("dev.x.private", "1.1.0", &[]), &[("scopeKind", "user"), ("scopeId", "usr_other")]).0, 403);
}

#[test]
fn upload_checks_an_existing_blob_before_recording_the_version() {
    let p = start();
    let (dev, _) = p.register("dev@x.test", "Dev", None);
    let pkg = package("dev.x.retry", "1.0.0", &[]);
    let digest = mini_portal::scan::sha256_hex(&pkg);
    let blobs = p._dir.as_ref().unwrap().path().join("blobs");
    let path = blobs.join(&digest);
    let corrupt = vec![0; pkg.len()];
    std::fs::write(&path, &corrupt).unwrap();

    let user_scope = [("scopeKind", "user")];
    assert_eq!(p.upload(&dev, &pkg, &user_scope).0, 500);
    assert_eq!(p.get("/packages/dev.x.retry", &dev).0, 404);
    assert_eq!(std::fs::read(&path).unwrap(), corrupt);

    // A matching orphan can be reused on a later attempt.
    std::fs::write(&path, &pkg).unwrap();
    p.ok(p.upload(&dev, &pkg, &user_scope));
    let (status, bytes, sha) = p.download(&dev, "dev.x.retry", "1.0.0");
    assert_eq!((status, bytes, sha), (200, pkg, Some(digest)));
    assert_eq!(blobs.read_dir().unwrap().count(), 1);
}

#[test]
fn project_listing_needs_manager_approval_and_stays_in_project() {
    let p = start();
    let w = world(&p);
    let (dev, _) = p.join(&w.op, &w.org, "vinny@acme.test", "developer", &[&w.eng]);
    let (sara, sara_id) = p.join(&w.op, &w.org, "sara@acme.test", "approver", &[&w.eng]);
    let (sup, _) = p.join(&w.op, &w.org, "lena@acme.test", "member", &[&w.support]);
    // sara manages the project
    p.ok(p.put(
        &format!("/projects/{}/members", w.project),
        &w.op,
        json!({"members": [{"userId": sara_id, "role": "manager"}]}),
    ));
    let pkg = package("dev.vinny.standup", "0.1.0", &[]);
    // lena (not in Engineering) cannot publish into the project
    assert!(matches!(p.upload(&sup, &pkg, &[("scopeKind", "project"), ("scopeId", &w.project)]).0, 403 | 404));
    let r = p.ok(p.upload(&dev, &pkg, &[("scopeKind", "project"), ("scopeId", &w.project)]));
    assert_eq!(r["listing"]["status"], "pending");
    let listing = r["listing"]["id"].as_str().unwrap().to_string();
    // not visible yet
    let q = format!("?project={}", w.project);
    assert!(!p.catalog_ids(&dev, &q).contains(&"dev.vinny.standup".to_string()));
    // the developer cannot decide; it is in the manager's queue
    assert_eq!(p.post(&format!("/listings/{listing}/decide"), &dev, json!({"decision": "approve"})).0, 403);
    let queue = p.ok(p.get(&format!("/listings/pending?org={}", w.org), &sara));
    assert_eq!(queue["listings"].as_array().unwrap().len(), 1);
    assert_eq!(queue["listings"][0]["requestedBy"]["email"], "vinny@acme.test");
    assert!(p.ok(p.get("/listings/pending", &dev))["listings"].as_array().unwrap().is_empty());
    // the reviewer can download the pending version for review
    assert_eq!(p.download(&sara, "dev.vinny.standup", "0.1.0").0, 200);
    // required is only for org/workspace
    assert_eq!(p.post(&format!("/listings/{listing}/decide"), &sara, json!({"decision": "approve", "availability": "required"})).0, 400);
    let d = p.ok(p.post(&format!("/listings/{listing}/decide"), &sara, json!({"decision": "approve", "note": "LGTM"})));
    assert_eq!(d["listing"]["status"], "approved");
    assert_eq!(p.post(&format!("/listings/{listing}/decide"), &sara, json!({"decision": "approve"})).0, 409);
    // visible in the project catalog, not in the workspace-level or sibling-workspace catalog
    assert!(p.catalog_ids(&dev, &q).contains(&"dev.vinny.standup".to_string()));
    assert!(!p.catalog_ids(&dev, &format!("?workspace={}", w.eng)).contains(&"dev.vinny.standup".to_string()));
    assert!(p.catalog_ids(&sup, &format!("?workspace={}", w.support)).is_empty());
    assert_eq!(p.get(&format!("/catalog?project={}", w.project), &sup).0, 404, "sibling workspace members cannot see the project");
    assert_eq!(p.download(&sup, "dev.vinny.standup", "0.1.0").0, 404);
    // a new version requested by the project manager is auto-approved
    let r = p.ok(p.upload(&sara, &package("dev.sara.tool", "1.0.0", &[]), &[("scopeKind", "project"), ("scopeId", &w.project)]));
    assert_eq!(r["listing"]["status"], "approved");
    // catalog shows latest approved version only
    let r = p.ok(p.upload(&dev, &package("dev.vinny.standup", "0.2.0", &[]), &[("scopeKind", "project"), ("scopeId", &w.project)]));
    assert_eq!(r["listing"]["status"], "pending");
    let cat = p.ok(p.get(&format!("/catalog{q}"), &dev));
    let item = cat["items"].as_array().unwrap().iter().find(|i| i["packageId"] == "dev.vinny.standup").unwrap().clone();
    assert_eq!(item["version"], "0.1.0");
    assert_eq!(item["scope"]["kind"], "project");
    // withdraw by requester only
    let l2 = r["listing"]["id"].as_str().unwrap();
    assert_eq!(p.post(&format!("/listings/{l2}/withdraw"), &sara, json!({})).0, 403);
    assert_eq!(p.ok(p.post(&format!("/listings/{l2}/withdraw"), &dev, json!({})))["listing"]["status"], "withdrawn");
    // org listings: approver sees all
    let ol = p.ok(p.get(&format!("/orgs/{}/listings?status=approved", w.org), &sara));
    assert_eq!(ol["listings"].as_array().unwrap().len(), 2);
}

#[test]
fn public_listing_goes_to_operator() {
    let p = start();
    let (op, _) = p.register("op@x.test", "Op", None);
    let (dev, _) = p.register("dev@x.test", "Dev", None);
    let r = p.ok(p.upload(&dev, &package("dev.x.pub", "1.0.0", &[]), &[("scopeKind", "public")]));
    assert_eq!(r["listing"]["status"], "pending");
    assert_eq!(p.get("/listings/pending?scope=public", &dev).0, 403);
    let q = p.ok(p.get("/listings/pending?scope=public", &op));
    let id = q["listings"][0]["id"].as_str().unwrap();
    p.ok(p.post(&format!("/listings/{id}/decide"), &op, json!({"decision": "approve"})));
    assert_eq!(p.catalog_ids(&dev, ""), vec!["dev.x.pub"]);
    // block hides it everywhere
    p.ok(p.post(&format!("/listings/{id}/decide"), &op, json!({"decision": "block", "note": "malware"})));
    assert!(p.catalog_ids(&dev, "").is_empty());
    let stats = p.ok(p.get("/admin/stats", &op));
    assert_eq!(stats["listings"]["blocked"], 1);
    assert_eq!(p.get("/admin/stats", &dev).0, 403);
}

#[test]
fn template_removal_preview_keeps_exact_template_precedence_and_performs_no_write() {
    use mini_contract::ScopeKind;
    use mini_portal::model::{Template, TemplateItem};
    let p = common::start();
    let c = common::crew(&p);
    let w = &c.w;
    let (admin, _) = p.join(&w.op, &w.org, "preview-admin@acme.test", "admin", &[]);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let org = w.org.clone();
    let workspace = w.eng.clone();
    let sibling = w.support.clone();
    let stamp = 30;
    let primary = "tpl_removal_preview";
    let app = |id: &str, version: Option<&str>, required| TemplateItem {
        package_id: id.into(),
        version: version.map(str::to_owned),
        required,
    };
    let templates = vec![
        (ScopeKind::Org, org.clone(), "tpl_org_fixture", 90, vec![app("dev.fixture.notes", Some("1.0.0"), false)]),
        (ScopeKind::Workspace, workspace.clone(), "tpl_earlier_fixture", 20, vec![
            app("dev.fixture.board", None, true),
            app("dev.fixture.ambiguous", Some("5.0.0"), true),
        ]),
        (ScopeKind::Workspace, workspace.clone(), "tpl_tie_fixture", 20, vec![
            app("dev.fixture.ambiguous", Some("6.0.0"), false),
        ]),
        (ScopeKind::Workspace, sibling.clone(), "tpl_sibling_fixture", 80, vec![
            app("dev.fixture.listing", Some("9.9.9"), true),
        ]),
        (ScopeKind::Workspace, workspace.clone(), "tpl_newer_fixture", 40, vec![
            app("dev.fixture.unchanged", Some("7.0.0"), false),
        ]),
        (ScopeKind::Workspace, workspace.clone(), primary, stamp, vec![
            app("dev.fixture.notes", Some("2.0.0"), true),
            app("dev.fixture.board", None, true),
            app("dev.fixture.listing", None, true),
            app("dev.fixture.ambiguous", None, true),
            app("dev.fixture.unchanged", None, true),
        ]),
    ];
    p.ok(p.upload(&w.op, &package("dev.fixture.listing", "1.0.0", &[]), &[
        ("scopeKind", "org"), ("scopeId", &w.org), ("availability", "required"),
    ]));
    let fixture_org = org.clone();
    p.rt.block_on(store.write(move |tx| {
        let original = tx.workspace_by_id(&workspace)?.unwrap();
        let mut neighbor = tx.workspace_by_id(&sibling)?.unwrap();
        neighbor.name = original.name;
        tx.update_workspace(&neighbor)?;
        for (scope_kind, scope_id, id, updated_at, items) in templates {
            tx.insert_template(&Template {
                id: id.into(), org_id: fixture_org.clone(), scope_kind, scope_id,
                name: "Same display name".into(), items, updated_by: "fixture".into(), updated_at,
            })?;
        }
        Ok(())
    })).unwrap();
    let path = |org: &str, ws: &str, id: &str, stamp| {
        format!("/orgs/{org}/workspaces/{ws}/templates/{id}/removal-preview?expectedUpdatedAt={stamp}")
    };
    let list = || p.ok(p.get(&format!("/orgs/{org}/templates"), &w.op));
    let audit = || p.ok(p.get(&format!("/orgs/{org}/audit?limit=500"), &w.op));
    let (before_templates, before_audit) = (list(), audit());
    let preview = path(&org, &w.eng, primary, stamp);
    let hash = mini_portal::service::hash_token(&admin);
    let seed_hash = hash.clone();
    let token_state = p.rt.block_on(store.write(move |tx| {
        let t = tx.token_by_hash(&seed_hash)?.unwrap();
        let at = mini_contract::now_ms() - 2 * mini_portal::service::TOKEN_TOUCH_MS;
        tx.touch_token(&t.id, at, t.expires_at)?;
        Ok((at, t.expires_at))
    })).unwrap();
    let (status, headers, body) = p.get_with_headers(&preview, Some(&admin), &[]);
    assert_eq!(status, 200, "exact workspace template query should return a read-only comparison: {body}");
    assert!(headers.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
    assert_eq!((body["v"].as_i64(), body["orgId"].as_str(), body["workspaceId"].as_str(), body["templateId"].as_str(), body["updatedAt"].as_i64()),
        (Some(1), Some(org.as_str()), Some(w.eng.as_str()), Some(primary), Some(stamp)));
    assert!(body["checkedAt"].as_i64().is_some_and(|at| at > stamp));
    let set = |source: &str, required, pin: Option<&str>| json!({"state":"set","source":source,"required":required,"pin":pin});
    assert_eq!(body["changes"], json!([
        {"packageId":"dev.fixture.ambiguous","before":set("selected", true, None),"after":{"state":"ambiguous"}},
        {"packageId":"dev.fixture.board","before":set("selected", true, None),"after":set("workspace", true, None)},
        {"packageId":"dev.fixture.listing","before":set("selected", true, None),"after":{"state":"none"}},
        {"packageId":"dev.fixture.notes","before":set("selected", true, Some("2.0.0")),"after":set("org", false, Some("1.0.0"))},
    ]));
    assert_eq!(p.get(&preview, &w.op).0, 200, "existing operator access, no new bypass");
    assert_eq!(p.get(&preview, &c.priya).0, 403, "workspace admin is insufficient");
    assert_eq!(p.get_with_headers(&preview, None, &[]).0, 401);
    assert_eq!(p.get(&path(&org, &w.support, primary, stamp), &admin).0, 404);
    assert_eq!(p.get(&path(&org, &w.eng, "tpl_org_fixture", stamp), &admin).0, 404);
    assert_eq!(p.get(&path(&org, &w.eng, primary, stamp - 1), &admin).0, 409);
    assert_eq!(p.post(&preview, &admin, json!({})).0, 405, "the comparison is read-only");
    assert_eq!(list(), before_templates, "no Template changed during preview");
    assert_eq!(audit(), before_audit, "no audit action was recorded by preview");
    let after_token = p.rt.block_on(store.read(move |tx| {
        let t = tx.token_by_hash(&hash)?.unwrap();
        Ok((t.last_used_at, t.expires_at))
    })).unwrap();
    assert_eq!(after_token, token_state, "the read does not refresh the previously valid bearer");
    let existing = p.ok(p.get(&format!("/orgs/{org}/templates/effective?workspace={}", w.eng), &w.op));
    assert!(existing["items"].as_array().unwrap().iter().any(|row| row["packageId"] == "dev.fixture.listing" && row["required"] == true));
}

#[test]
fn org_required_listing_and_effective_template() {
    let p = start();
    let w = world(&p);
    let (member, _) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[&w.eng]);
    // a member asking for required is refused
    let r = p.upload(&member, &package("dev.m.app", "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &w.org), ("availability", "required")]);
    assert_eq!(r.0, 403, "{}", r.1);
    // project scope cannot be required at all
    let r = p.upload(&w.op, &package("dev.acme.x", "1.0.0", &[]), &[("scopeKind", "project"), ("scopeId", &w.project), ("availability", "required")]);
    assert_eq!(r.0, 400);
    // admin publishes an org-required app: auto-approved
    let r = p.ok(p.upload(&w.op, &package("dev.acme.board", "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &w.org), ("availability", "required")]));
    assert_eq!(r["listing"]["status"], "approved");
    assert_eq!(r["listing"]["availability"], "required");
    let pkg2 = p.ok(p.upload(&w.op, &package("dev.acme.notes", "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &w.org)]));
    assert_eq!(pkg2["listing"]["availability"], "available");
    let personal = audience_package("dev.acme.personal", "person");
    assert_eq!(p.upload(&w.op, &personal, &[("scopeKind", "org"), ("scopeId", &w.org), ("availability", "required")]).0, 400);
    p.ok(p.upload(&w.op, &personal, &[("scopeKind", "org"), ("scopeId", &w.org)]));
    assert_eq!(p.post(&format!("/orgs/{}/templates", w.org), &w.op, json!({"name": "bad", "items": [{"packageId": "dev.acme.personal", "required": true}]})).0, 400);
    let suggested = p.ok(p.post(&format!("/orgs/{}/templates", w.org), &w.op, json!({"name": "Personal", "items": [{"packageId": "dev.acme.personal", "required": false}]})));
    assert_eq!(suggested["template"]["items"][0]["required"], false);
    p.ok(p.upload(&w.op, &package("dev.acme.wsonly", "1.0.0", &[]), &[("scopeKind", "workspace"), ("scopeId", &w.eng)]));
    // org template: notes suggested; workspace template makes notes required and adds the ws app
    let t = p.ok(p.post(
        &format!("/orgs/{}/templates", w.org),
        &w.op,
        json!({"name": "Org apps", "items": [{"packageId": "dev.acme.notes", "required": false}]}),
    ));
    assert_eq!(t["template"]["scopeKind"], "org");
    assert_eq!(
        p.post(&format!("/orgs/{}/templates", w.org), &member, json!({"name": "x", "items": []})).0,
        403
    );
    assert_eq!(
        p.post(&format!("/orgs/{}/templates", w.org), &w.op, json!({"name": "bad", "items": [{"packageId": "nope.nope"}]})).0,
        400
    );
    let wt = p.ok(p.post(
        &format!("/orgs/{}/templates", w.org),
        &w.op,
        json!({"name": "Eng apps", "scopeKind": "workspace", "scopeId": w.eng,
               "items": [{"packageId": "dev.acme.notes", "required": true}, {"packageId": "dev.acme.wsonly", "required": false}]}),
    ));
    let eff = p.ok(p.get(&format!("/orgs/{}/templates/effective", w.org), &member));
    let items = eff["items"].as_array().unwrap();
    let find = |items: &[Value], id: &str| items.iter().find(|i| i["packageId"] == id).cloned();
    assert_eq!(find(items, "dev.acme.board").unwrap()["required"], true);
    assert_eq!(find(items, "dev.acme.notes").unwrap()["required"], false);
    assert!(find(items, "dev.acme.wsonly").is_none());
    let eff = p.ok(p.get(&format!("/orgs/{}/templates/effective?workspace={}", w.org, w.eng), &member));
    let items = eff["items"].as_array().unwrap();
    assert_eq!(find(items, "dev.acme.notes").unwrap()["required"], true, "workspace overrides org");
    assert_eq!(find(items, "dev.acme.notes").unwrap()["source"], "workspace");
    assert_eq!(find(items, "dev.acme.notes").unwrap()["version"], "1.0.0");
    assert_eq!(find(items, "dev.acme.wsonly").unwrap()["available"], true);
    assert_eq!(find(items, "dev.acme.board").unwrap()["required"], true);
    // not a Support member → cannot ask for Support's effective template
    assert_eq!(p.get(&format!("/orgs/{}/templates/effective?workspace={}", w.org, w.support), &member).0, 404);
    // catalog for the member in org context shows required
    let cat = p.ok(p.get(&format!("/catalog?org={}", w.org), &member));
    let board = cat["items"].as_array().unwrap().iter().find(|i| i["packageId"] == "dev.acme.board").unwrap().clone();
    assert_eq!(board["availability"], "required");
    // template update / delete
    let tid = wt["template"]["id"].as_str().unwrap();
    p.ok(p.put(&format!("/templates/{tid}"), &w.op, json!({"items": []})));
    p.ok(p.call("DELETE", &format!("/templates/{tid}"), Some(&w.op), None));
    // the org's default template exists from org creation
    let ts = p.ok(p.get(&format!("/orgs/{}/templates", w.org), &member));
    assert!(ts["templates"].as_array().unwrap().iter().any(|t| t["name"] == "Default apps"));
}

#[test]
fn template_creation_receipt_survives_restart_without_recreating() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let w = world(&p);
    let (second, second_id) = p.join(&w.op, &w.org, "receipt-admin@acme.test", "admin", &[]);
    let (member, _) = p.join(&w.op, &w.org, "receipt-member@acme.test", "member", &[&w.eng]);
    let actor = p.ok(p.get("/me", &w.op))["user"]["id"].clone();
    let base = format!("/orgs/{}/templates", w.org);
    let first = format!("{base}/operations/template-operation-first");
    let neighbor = format!("{base}/operations/template-operation-other");
    p.ok(p.upload(&w.op, &package("dev.fixture.notes", "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &w.org)]));
    let body = json!({
        "expectedActorId": actor, "expectedOrgId": w.org, "scopeKind": "workspace", "scopeId": w.eng,
        "name": "Fixture defaults", "items": [{"packageId": "dev.fixture.notes", "required": true}]
    });
    assert_eq!(p.ok(p.get(&first, &w.op))["state"], "not_recorded");
    assert_eq!(p.get(&first, &member).0, 403);
    assert_eq!(p.post(&first, &second, body.clone()).0, 403);
    let response = p.agent.post(&format!("{}{first}", p.base))
        .header("Authorization", &format!("Bearer {}", w.op)).send_json(&body).unwrap();
    assert_eq!(response.status().as_u16(), 200);
    drop(response);
    let mut other = body.clone();
    other["expectedActorId"] = json!(second_id);
    other["items"][0]["required"] = json!(false);
    let other = p.ok(p.post(&neighbor, &second, other));
    assert_eq!(other["state"], "recorded");
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let receipt = p.ok(p.get(&first, &w.op));
    assert_eq!(receipt["state"], "recorded");
    assert_eq!(receipt["scopeId"], w.eng);
    assert_ne!(receipt["templateId"], other["templateId"]);
    assert!(receipt.get("template").is_none());
    assert_eq!(p.ok(p.get(&first, &second))["state"], "not_recorded");
    assert_eq!(p.ok(p.post(&first, &w.op, body.clone())), receipt);
    let mut wrong = body.clone();
    wrong["items"][0]["required"] = json!(false);
    assert_eq!(p.post(&first, &w.op, wrong).0, 409);
    let mut wrong_scope = body.clone();
    wrong_scope["scopeId"] = json!(w.support);
    assert_eq!(p.post(&first, &w.op, wrong_scope).0, 409);
    let id = receipt["templateId"].as_str().unwrap();
    let endpoint = format!("/templates/{id}");
    p.ok(p.put(&endpoint, &second, json!({"name": "Changed defaults"})));
    assert_eq!(p.ok(p.get(&first, &w.op))["state"], "changed");
    assert_eq!(p.ok(p.post(&first, &w.op, body.clone()))["state"], "changed");
    p.ok(p.call("DELETE", &endpoint, Some(&second), None));
    assert_eq!(p.ok(p.get(&first, &w.op))["state"], "removed");
    assert_eq!(p.ok(p.post(&first, &w.op, body))["state"], "removed");
    assert_eq!(p.ok(p.get(&neighbor, &second)), other);
    let all = p.ok(p.get(&base, &second));
    assert_eq!(all["templates"].as_array().unwrap().iter().filter(|t| t["name"] == "Fixture defaults").count(), 1);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=500", w.org), &second));
    // world() creates the built-in org template in addition to the two deliberate writes.
    assert_eq!(audit["audit"].as_array().unwrap().iter().filter(|a| a["action"] == "template.create").count(), 3);
}

#[test]
fn closing_absent_template_creation_fences_late_posts_and_leaves_saved_templates() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let w = world(&p);
    let (other, other_id) = p.join(&w.op, &w.org, "close-other@acme.test", "admin", &[]);
    let actor = p.ok(p.get("/me", &w.op))["user"]["id"].clone();
    let list = format!("/orgs/{}/templates", w.org);
    let absent = format!("{list}/operations/template-operation-absent");
    let saved = format!("{list}/operations/template-operation-saved");
    let close = format!("{absent}/close");
    let close_body = json!({ "expectedActorId": actor, "expectedOrgId": w.org });
    let body = json!({
        "expectedActorId": actor, "expectedOrgId": w.org, "scopeKind": "workspace", "scopeId": w.eng,
        "name": "Fixture defaults", "items": []
    });
    let saved_receipt = p.ok(p.post(&saved, &w.op, body.clone()));
    assert_eq!(saved_receipt["state"], "recorded");
    assert_eq!(p.ok(p.post(&format!("{saved}/close"), &w.op, close_body.clone())), saved_receipt);
    assert_eq!(p.post(&close, &other, close_body.clone()).0, 403);
    assert_eq!(p.ok(p.get(&absent, &w.op))["state"], "not_recorded");
    let response = p.agent.post(&format!("{}{close}", p.base))
        .header("Authorization", &format!("Bearer {}", w.op)).send_json(&close_body).unwrap();
    assert_eq!(response.status().as_u16(), 200);
    drop(response);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let closed = p.ok(p.get(&absent, &w.op));
    assert_eq!(closed["state"], "closed");
    assert!(closed.get("templateId").is_none());
    assert_eq!(p.ok(p.get(&absent, &other))["state"], "not_recorded");
    assert_eq!(p.ok(p.post(&close, &w.op, close_body)), closed);
    assert_eq!(p.ok(p.post(&absent, &w.op, body.clone())), closed);
    assert_eq!(p.ok(p.get(&saved, &w.op)), saved_receipt);
    let mut other_body = body.clone();
    other_body["expectedActorId"] = json!(other_id);
    let other_receipt = p.ok(p.post(&absent, &other, other_body));
    assert_eq!(other_receipt["state"], "recorded", "another actor's own creation is independent");
    let fresh = format!("{list}/operations/template-operation-fresh");
    let fresh_receipt = p.ok(p.post(&fresh, &w.op, body));
    assert_eq!(fresh_receipt["state"], "recorded");
    assert_ne!(fresh_receipt["templateId"], saved_receipt["templateId"]);
    let all = p.ok(p.get(&list, &other));
    let names = all["templates"].as_array().unwrap();
    assert_eq!(names.iter().filter(|t| t["name"] == "Fixture defaults").count(), 3);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=500", w.org), &w.op));
    assert_eq!(audit["audit"].as_array().unwrap().iter().filter(|a| a["action"] == "template.create").count(), 4);
}

#[test]
#[ignore = "requires offline Portal JS test dependencies"]
fn rendered_catalog_recovers_lost_template_create_and_close() {
    let p = start();
    let w = world(&p);
    let (neighbor, _) = p.join(&w.op, &w.org, "template-neighbor@acme.test", "admin", &[]);
    let actor = p.ok(p.get("/me", &w.op))["user"]["id"].as_str().unwrap().to_string();
    p.ok(p.upload(&w.op, &package("dev.fixture.notes", "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &w.org)]));
    let status = std::process::Command::new("bun")
        .args(["run", "test", "src/template-creation-live.test.tsx", "--maxWorkers=1", "--testTimeout=20000"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/portal"))
        .env("MINI_P347_BASE", &p.base)
        .env("MINI_P347_ORG", &w.org)
        .env("MINI_P347_ENGINEERING", &w.eng)
        .env("MINI_P347_SUPPORT", &w.support)
        .env("MINI_P347_ACTOR", actor)
        .env("MINI_P347_FIRST", &w.op)
        .env("MINI_P347_SECOND", &neighbor)
        .status().expect("start rendered Catalog fixture");
    assert!(status.success(), "rendered Catalog recovery over the real disposable Portal");
    let data = p.ok(p.get(&format!("/orgs/{}/templates", w.org), &neighbor));
    let list = data["templates"].as_array().unwrap();
    let in_workspace = |workspace: &str| list.iter().filter(|t| t["scopeId"] == workspace).count();
    assert_eq!(in_workspace(&w.eng), 2, "one reviewed template and the separate same-name neighbor");
    assert_eq!(in_workspace(&w.support), 1, "only the deliberate fresh save after closing");
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=500", w.org), &neighbor));
    let actions = audit["audit"].as_array().unwrap();
    assert_eq!(actions.iter().filter(|a| a["action"] == "template.create").count(), 4, "default and three deliberate creates");
    assert_eq!(actions.iter().filter(|a| a["action"] == "template.delete").count(), 0);
    assert_eq!(actions.iter().filter(|a| a["action"] == "template.update").count(), 0);
}

#[test]
fn reviewed_template_mutations_reject_stale_administrators() {
    let p = start();
    let w = world(&p);
    let (second, _) = p.join(&w.op, &w.org, "second@acme.test", "admin", &[]);
    let (member, _) = p.join(&w.op, &w.org, "reader@acme.test", "member", &[&w.eng]);
    p.ok(p.upload(&w.op, &package("dev.fixture.notes", "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &w.org)]));
    let create = |workspace: &str, name: &str| {
        p.ok(p.post(&format!("/orgs/{}/templates", w.org), &w.op, json!({
            "scopeKind": "workspace", "scopeId": workspace, "name": name,
            "items": [{"packageId": "dev.fixture.notes", "required": false}]
        })))["template"].clone()
    };
    let t = create(&w.eng, "Default apps");
    let neighbor = create(&w.support, "Default apps");
    let list = || p.ok(p.get(&format!("/orgs/{}/templates", w.org), &second));
    let id = t["id"].as_str().unwrap();
    let endpoint = format!("/templates/{id}/reviewed");
    let reviewed = |name: &str, required: bool, stamp: i64| json!({
        "name": name, "items": [{"packageId": "dev.fixture.notes", "required": required}],
        "expectedUpdatedAt": stamp
    });
    let opened = list()["templates"].as_array().unwrap().iter().find(|row| row["id"] == id).unwrap().clone();
    let stamp = opened["updatedAt"].as_i64().unwrap();
    let changed = p.ok(p.put(&endpoint, &w.op, reviewed("Updated by first admin", true, stamp)));
    let next = changed["template"]["updatedAt"].as_i64().unwrap();
    assert!(next > stamp, "the reviewed revision must advance");
    assert_eq!(p.put(&endpoint, &second, reviewed("Stale edit", false, stamp)).0, 409);
    let stale_delete = format!("{endpoint}?expectedUpdatedAt={stamp}");
    assert_eq!(p.call("DELETE", &stale_delete, Some(&second), None).0, 409);
    assert_eq!(p.put(&endpoint, &member, reviewed("Not authorised", false, next)).0, 403);
    assert_eq!(p.call("DELETE", &endpoint, Some(&second), None).0, 400, "a reviewed delete requires its revision");
    let all = list();
    let all = all["templates"].as_array().unwrap();
    assert_eq!(all.iter().find(|row| row["id"] == id).unwrap(), &changed["template"]);
    assert_eq!(all.iter().find(|row| row["id"] == neighbor["id"]).unwrap(), &neighbor);
    let effective = p.ok(p.get(&format!("/orgs/{}/templates/effective?workspace={}", w.org, w.eng), &member));
    let notes = effective["items"].as_array().unwrap().iter().find(|item| item["packageId"] == "dev.fixture.notes").unwrap();
    assert_eq!(notes["required"], true);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=500", w.org), &second));
    let actions = audit["audit"].as_array().unwrap();
    assert_eq!(actions.iter().filter(|row| row["action"] == "template.update").count(), 1);
    assert_eq!(actions.iter().filter(|row| row["action"] == "template.delete").count(), 0);
    let fresh_delete = format!("{endpoint}?expectedUpdatedAt={next}");
    p.ok(p.call("DELETE", &fresh_delete, Some(&second), None));
    assert!(list()["templates"].as_array().unwrap().iter().all(|row| row["id"] != id));
}

#[test]
#[ignore = "requires offline Portal JS test dependencies"]
fn rendered_catalog_reconciles_two_admin_template_conflict() {
    let p = start();
    let w = world(&p);
    let (second, _) = p.join(&w.op, &w.org, "other-admin@acme.test", "admin", &[]);
    let (member, _) = p.join(&w.op, &w.org, "new-member@acme.test", "member", &[&w.eng]);
    for app in ["dev.fixture.notes", "dev.fixture.archive"] {
        p.ok(p.upload(&w.op, &package(app, "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &w.org)]));
    }
    let created = p.ok(p.post(&format!("/orgs/{}/templates", w.org), &w.op, json!({
        "name": "Fixture onboarding", "items": [{"packageId": "dev.fixture.notes"}, {"packageId": "dev.fixture.archive"}]
    })));
    let id = created["template"]["id"].as_str().unwrap();
    let status = std::process::Command::new("bun")
        .args(["run", "test", "src/template-conflict-live.test.tsx", "--maxWorkers=1", "--testTimeout=15000"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/portal"))
        .env("MINI_P342_BASE", &p.base)
        .env("MINI_P342_ORG", &w.org)
        .env("MINI_P342_TEMPLATE", id)
        .env("MINI_P342_FIRST", &w.op)
        .env("MINI_P342_SECOND", &second)
        .status().expect("run offline rendered Catalog test");
    assert!(status.success(), "rendered Catalog conflict check failed");
    let all = p.ok(p.get(&format!("/orgs/{}/templates", w.org), &member));
    let saved = all["templates"].as_array().unwrap().iter().find(|row| row["id"] == id).unwrap();
    assert_eq!(saved["items"].as_array().unwrap().len(), 1);
    assert_eq!(saved["items"][0]["packageId"], "dev.fixture.notes");
    assert_eq!(saved["items"][0]["required"], true);
    let eff = p.ok(p.get(&format!("/orgs/{}/templates/effective?workspace={}", w.org, w.eng), &member));
    let apps = eff["items"].as_array().unwrap();
    assert!(apps.iter().any(|app| app["packageId"] == "dev.fixture.notes" && app["required"] == true));
    assert!(!apps.iter().any(|app| app["packageId"] == "dev.fixture.archive"));
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=500", w.org), &w.op));
    let events = audit["audit"].as_array().unwrap();
    assert_eq!(events.iter().filter(|row| row["action"] == "template.update").count(), 2);
    assert_eq!(events.iter().filter(|row| row["action"] == "template.delete").count(), 0);
}

#[test]
fn scan_blocks_unsafe_zip_and_duplicate_versions_conflict() {
    let p = start();
    let (dev, _) = p.register("dev@x.test", "Dev", None);
    let evil = package("dev.x.evil", "1.0.0", &[("../escape.sh", b"rm -rf /")]);
    let r = p.upload(&dev, &evil, &[("scopeKind", "user")]);
    assert_eq!(r.0, 400);
    assert_eq!(r.1["error"]["code"], "invalid_input");
    let findings = r.1["error"]["detail"]["scan"]["findings"].as_array().unwrap();
    assert!(findings.iter().any(|f| f["code"] == "unsafe_path" && f["level"] == "block"));
    assert_eq!(p.upload(&dev, b"not a zip at all", &[("scopeKind", "user")]).0, 400);
    // warnings do not block
    let warn = package("dev.x.native", "1.0.0", &[("bin/helper.so", b"\x7fELF....")]);
    let r = p.ok(p.upload(&dev, &warn, &[("scopeKind", "user")]));
    assert!(r["version"]["scan"]["findings"].as_array().unwrap().iter().any(|f| f["code"] == "native_code"));
    // same version twice
    let pkg = package("dev.x.dup", "1.0.0", &[]);
    p.ok(p.upload(&dev, &pkg, &[("scopeKind", "user")]));
    let r = p.upload(&dev, &pkg, &[("scopeKind", "user")]);
    assert_eq!(r.0, 409);
    assert_eq!(r.1["error"]["code"], "conflict");
    p.ok(p.upload(&dev, &package("dev.x.dup", "1.0.1", &[]), &[("scopeKind", "user")]));
    let v = p.ok(p.get("/packages/dev.x.dup/versions", &dev));
    assert_eq!(v["versions"][0]["version"], "1.0.1");
    // missing file field
    assert_eq!(p.upload(&dev, b"", &[("scopeKind", "user")]).0, 400);
}

#[test]
fn offboarding_revokes_tokens_and_devices() {
    let p = start();
    let w = world(&p);
    let (rahul, rahul_id) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[&w.eng]);
    let (sara, sara_id) = p.join(&w.op, &w.org, "sara@acme.test", "approver", &[&w.eng]);
    let dev_login = p.ok(p.call(
        "POST",
        "/auth/login",
        None,
        Some(json!({"email": "rahul@acme.test", "password": "correct horse", "device": {"name": "Laptop"}})),
    ));
    let device_token = dev_login["token"].as_str().unwrap().to_string();
    let device_id = dev_login["device"]["id"].as_str().unwrap().to_string();
    // a pending submission and a published package that should transfer
    let r = p.ok(p.upload(&rahul, &package("dev.rahul.tool", "1.0.0", &[]), &[("scopeKind", "project"), ("scopeId", &w.project)]));
    let listing = r["listing"]["id"].as_str().unwrap().to_string();
    // scheduled offboarding keeps access until `at`
    let future = mini_portal::mini_contract::now_ms() + 3_600_000;
    let r = p.ok(p.post(
        &format!("/orgs/{}/members/{rahul_id}/offboard", w.org),
        &w.op,
        json!({"transferTo": sara_id, "at": future}),
    ));
    assert_eq!(r["member"]["status"], "offboarding");
    assert_eq!(r["member"]["offboardAt"], future);
    p.ok(p.get("/me", &rahul));
    // offboarding members lose org permissions immediately
    assert_eq!(p.get(&format!("/workspaces/{}", w.eng), &rahul).0, 404);
    // the sweeper finalizes due offboardings
    let state = p.portal.as_ref().unwrap().state().clone();
    let n = p
        .rt
        .block_on(state.store.write(move |tx| mini_portal::service::orgs::process_due_offboarding(tx, future + 1)))
        .unwrap();
    assert_eq!(n, 1);
    assert_eq!(p.get("/me", &rahul).0, 401, "session token revoked");
    assert_eq!(p.get("/me", &device_token).0, 401, "device token revoked");
    let devices = p.ok(p.get(&format!("/orgs/{}/devices", w.org), &w.op));
    let d = devices["devices"].as_array().unwrap().iter().find(|d| d["id"] == device_id.as_str()).unwrap().clone();
    assert_eq!(d["status"], "revoked");
    let members = p.ok(p.get(&format!("/orgs/{}/members?status=removed", w.org), &w.op));
    assert_eq!(members["members"][0]["userId"], rahul_id.as_str());
    let pkg = p.ok(p.get("/packages/dev.rahul.tool", &sara));
    assert_eq!(pkg["package"]["publisherUserId"], sara_id.as_str(), "packages transferred");
    assert_eq!(pkg["isPublisher"], true);
    let ol = p.ok(p.get(&format!("/orgs/{}/listings", w.org), &w.op));
    let l = ol["listings"].as_array().unwrap().iter().find(|l| l["id"] == listing.as_str()).unwrap().clone();
    assert_eq!(l["status"], "withdrawn");
    // signing in again works but the org is gone from /me
    let again = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "rahul@acme.test", "password": "correct horse"}))));
    let me = p.ok(p.get("/me", again["token"].as_str().unwrap()));
    assert_eq!(me["orgs"], json!([]));
    // immediate offboarding (no `at`) and the last-owner guard
    let (_, lena_id) = p.join(&w.op, &w.org, "lena@acme.test", "guest", &[]);
    let r = p.ok(p.post(&format!("/orgs/{}/members/{lena_id}/offboard", w.org), &w.op, json!({})));
    assert_eq!(r["member"]["status"], "removed");
    let me_id = p.ok(p.get("/me", &w.op))["user"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.call("DELETE", &format!("/orgs/{}/members/{me_id}", w.org), Some(&w.op), None).0, 409);
}

#[test]
fn audit_overview_policies_devices_and_agent_requests() {
    let p = start();
    let w = world(&p);
    let (member, _) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[&w.eng]);
    let (sara, _) = p.join(&w.op, &w.org, "sara@acme.test", "approver", &[&w.eng]);
    p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": "pending@acme.test"})));
    p.ok(p.upload(&member, &package("dev.r.app", "1.0.0", &[]), &[("scopeKind", "project"), ("scopeId", &w.project)]));

    // policies: draft → publish; devices policy requires approval for new devices
    assert_eq!(p.put(&format!("/orgs/{}/policies/devices", w.org), &member, json!({"requireApproval": true})).0, 403);
    let d = p.ok(p.put(&format!("/orgs/{}/policies/devices", w.org), &w.op, json!({"requireApproval": true})));
    assert_eq!(d["policy"]["isDraft"], true);
    assert_eq!(d["policy"]["version"], 1);
    let pubd = p.ok(p.post(&format!("/orgs/{}/policies/devices/publish", w.org), &w.op, json!({})));
    assert_eq!(pubd["policy"]["isDraft"], false);
    assert_eq!(p.post(&format!("/orgs/{}/policies/devices/publish", w.org), &w.op, json!({})).0, 404);
    assert_eq!(p.put(&format!("/orgs/{}/policies/nonsense", w.org), &w.op, json!({})).0, 400);
    let pols = p.ok(p.get(&format!("/orgs/{}/policies", w.org), &member));
    let devpol = pols["policies"].as_array().unwrap().iter().find(|p| p["area"] == "devices").unwrap().clone();
    assert_eq!(devpol["published"]["json"]["requireApproval"], true);
    let login = p.ok(p.call(
        "POST",
        "/auth/login",
        None,
        Some(json!({"email": "rahul@acme.test", "password": "correct horse", "device": {"name": "Mac mini", "os": "macos"}})),
    ));
    assert_eq!(login["device"]["status"], "pending");
    let dev_id = login["device"]["id"].as_str().unwrap();
    assert_eq!(p.post(&format!("/orgs/{}/devices/{dev_id}/approve", w.org), &member, json!({})).0, 403);
    let a = p.ok(p.post(&format!("/orgs/{}/devices/{dev_id}/approve", w.org), &w.op, json!({})));
    assert_eq!(a["device"]["status"], "approved");
    let dev_token = login["token"].as_str().unwrap();
    p.ok(p.post(&format!("/orgs/{}/devices/{dev_id}/revoke", w.org), &w.op, json!({})));
    assert_eq!(p.get("/me", dev_token).0, 401, "revoking a device kills its token");

    // agent requests: member raises, approver-routed visible to sara, admin-routed not decidable by sara
    let ar = p.ok(p.post(
        &format!("/orgs/{}/agent-requests", w.org),
        &member,
        json!({"summary": "Agent wants to push to main", "risk": "high", "detail": {"action": "git.push.v1"}}),
    ));
    let ar_id = ar["request"]["id"].as_str().unwrap();
    assert_eq!(ar["request"]["status"], "pending");
    assert_eq!(p.post(&format!("/agent-requests/{ar_id}/decide"), &sara, json!({"decision": "allow"})).0, 403);
    let ar2 = p.ok(p.post(
        &format!("/orgs/{}/agent-requests", w.org),
        &member,
        json!({"summary": "Fetch from a new host", "routedToRole": "approver"}),
    ));
    let ar2_id = ar2["request"]["id"].as_str().unwrap();
    let list = p.ok(p.get(&format!("/orgs/{}/agent-requests?status=pending", w.org), &sara));
    assert_eq!(list["requests"].as_array().unwrap().len(), 1);
    let dec = p.ok(p.post(&format!("/agent-requests/{ar2_id}/decide"), &sara, json!({"decision": "deny", "note": "no"})));
    assert_eq!(dec["request"]["status"], "denied");
    let dec = p.ok(p.post(&format!("/agent-requests/{ar_id}/decide"), &w.op, json!({"decision": "allow_once"})));
    assert_eq!(dec["request"]["status"], "allowed");
    assert_eq!(p.ok(p.get(&format!("/agent-requests/{ar_id}"), &member))["request"]["status"], "allowed");

    // audit: rows for every mutation; members cannot read it
    assert_eq!(p.get(&format!("/orgs/{}/audit", w.org), &member).0, 403);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=500", w.org), &sara));
    let actions: Vec<&str> = audit["audit"].as_array().unwrap().iter().map(|a| a["action"].as_str().unwrap()).collect();
    for a in [
        "org.create",
        "workspace.create",
        "project.create",
        "invite.create",
        "invite.accept",
        "listing.request",
        "policy.draft",
        "policy.publish",
        "device.approve",
        "device.revoke",
        "agent_request.create",
        "agent_request.decide",
    ] {
        assert!(actions.contains(&a), "missing audit action {a}: {actions:?}");
    }
    let only = p.ok(p.get(&format!("/orgs/{}/audit?action=policy", w.org), &sara));
    assert!(only["audit"].as_array().unwrap().iter().all(|a| a["action"].as_str().unwrap().starts_with("policy.")));
    assert!(only["audit"][0]["actor"]["email"].is_string());

    // overview counts
    let o = p.ok(p.get(&format!("/orgs/{}/overview", w.org), &w.op));
    assert_eq!(o["members"]["active"], 3);
    assert_eq!(o["members"]["byRole"]["owner"], 1);
    assert_eq!(o["members"]["byRole"]["approver"], 1);
    assert_eq!(o["invited"], 1);
    assert_eq!(o["devices"]["byStatus"]["revoked"], 1);
    assert_eq!(o["pendingApprovals"]["listings"], 1);
    assert_eq!(o["listings"]["pending"], 1);
    assert_eq!(o["activity"].as_array().unwrap().len(), 14);
    assert!(o["activity"][13]["count"].as_i64().unwrap() > 10);
    assert_eq!(p.get(&format!("/orgs/{}/overview", w.org), &member).0, 403);
    let ao = p.ok(p.get("/admin/orgs", &w.op));
    assert_eq!(ao["orgs"][0]["members"], 3);
}

#[test]
fn demo_seed_is_complete_and_idempotent() {
    let dir = tempfile::tempdir().unwrap();
    let pkgs = vec![
        package("dev.mini.teamboard", "1.0.0", &[]),
        package("dev.mini.notes", "1.0.0", &[]),
        package("dev.mini.terminal", "1.0.0", &[]),
    ];
    let p = start_at(dir.path(), true, pkgs.clone());
    let creds = p.portal.as_ref().unwrap().demo().unwrap().clone();
    assert_eq!(creds.accounts.len(), 6);
    let pw = |email: &str| creds.accounts.iter().find(|a| a.email == email).unwrap().password.clone().unwrap();
    let login = |email: &str| {
        let v = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": email, "password": pw(email)}))));
        v["token"].as_str().unwrap().to_string()
    };
    let admin = login("admin@acme.test");
    assert_eq!(p.ok(p.get("/me", &admin))["user"]["isOperator"], true);
    let sara = login("sara@acme.test");
    let me = p.ok(p.get("/me", &sara));
    assert_eq!(me["orgs"][0]["name"], "Acme");
    assert_eq!(me["orgs"][0]["role"], "approver");
    let eng = me["orgs"][0]["workspaces"].as_array().unwrap().iter().find(|w| w["name"] == "Engineering").unwrap().clone();
    let names: Vec<&str> = eng["projects"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap()).collect();
    assert!(names.contains(&"Mini 1.4") && names.contains(&"Parity"));
    // vinny's submission waits for sara (manager of Mini 1.4)
    let q = p.ok(p.get("/listings/pending", &sara));
    assert_eq!(q["listings"][0]["packageId"], "dev.vinny.standup");
    // public packages and the org template
    let vinny = login("vinny@acme.test");
    let ids = p.catalog_ids(&vinny, "");
    assert_eq!(ids.len(), 3);
    let eff = p.ok(p.get(&format!("/orgs/{}/templates/effective", creds.org_id), &vinny));
    let items = eff["items"].as_array().unwrap();
    let board = items.iter().find(|i| i["packageId"] == "dev.mini.teamboard").unwrap();
    assert_eq!(board["required"], true);
    assert_eq!(items.iter().find(|i| i["packageId"] == "dev.mini.notes").unwrap()["required"], false);
    let lena = login("lena@acme.test");
    // Lena heads Engineering in the demo chart, and a guest cannot manage people, so she is a member.
    assert_eq!(p.ok(p.get("/me", &lena))["orgs"][0]["role"], "member");
    let roles: Vec<String> = p.ok(p.get(&format!("/orgs/{}/members", creds.org_id), &admin))["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["role"].as_str().unwrap().to_string())
        .collect();
    for r in ["owner", "admin", "approver", "developer", "member"] {
        assert!(roles.iter().any(|x| x == r), "missing role {r}");
    }
    let stats_before = p.ok(p.get("/admin/stats", &admin));
    drop(p);

    // seed again on the same data dir: nothing duplicated, passwords unchanged
    let p2 = start_at(dir.path(), true, pkgs);
    let creds2 = p2.portal.as_ref().unwrap().demo().unwrap().clone();
    assert!(creds2.accounts.iter().all(|a| a.password.is_none() || std::env::var("MINI_DEMO_PASSWORD").is_ok()));
    let admin = {
        let v = p2.ok(p2.call("POST", "/auth/login", None, Some(json!({"email": "admin@acme.test", "password": pw("admin@acme.test")}))));
        v["token"].as_str().unwrap().to_string()
    };
    let stats_after = p2.ok(p2.get("/admin/stats", &admin));
    for k in ["users", "orgs", "packages", "versions"] {
        assert_eq!(stats_before[k], stats_after[k], "{k} changed on reseed");
    }
    assert_eq!(stats_before["listings"], stats_after["listings"]);
}

// ---------------------------------------------------------------- regression tests (security review)

fn member_status(p: &TestPortal, op: &str, org: &str, user_id: &str) -> String {
    let all = p.ok(p.get(&format!("/orgs/{org}/members"), op));
    all["members"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["userId"] == user_id)
        .map(|m| m["status"].as_str().unwrap().to_string())
        .unwrap_or_else(|| "gone".into())
}

/// Finding 7: an admin must not be able to remove or offboard an owner; the last owner is untouchable.
#[test]
fn admin_cannot_remove_or_offboard_owner_and_last_owner_stays() {
    let p = start();
    let w = world(&p);
    let op_id = p.ok(p.get("/me", &w.op))["user"]["id"].as_str().unwrap().to_string();
    let (priya, _) = p.join(&w.op, &w.org, "priya@acme.test", "admin", &[]);
    let (olga, olga_id) = p.join(&w.op, &w.org, "olga@acme.test", "owner", &[]);
    let (_, omar_id) = p.join(&w.op, &w.org, "omar@acme.test", "owner", &[]);
    let org = &w.org;

    // the admin is refused on every owner, through both endpoints, and nothing changes
    for owner in [&op_id, &olga_id, &omar_id] {
        let r = p.call("DELETE", &format!("/orgs/{org}/members/{owner}"), Some(&priya), None);
        assert_eq!(r.0, 403, "admin DELETE owner: {}", r.1);
        assert_eq!(r.1["error"]["code"], "forbidden");
        let r = p.post(&format!("/orgs/{org}/members/{owner}/offboard"), &priya, json!({}));
        assert_eq!(r.0, 403, "admin offboard owner: {}", r.1);
        let r = p.call("PATCH", &format!("/orgs/{org}/members/{owner}"), Some(&priya), Some(json!({"role": "member"})));
        assert_eq!(r.0, 403, "admin downgrades owner: {}", r.1);
        assert_eq!(member_status(&p, &w.op, org, owner), "active");
    }
    // the owner's own tokens still work (nothing was revoked by the refused calls)
    p.ok(p.get("/me", &olga));

    // an owner may remove or offboard another owner while one remains
    let r = p.ok(p.call("DELETE", &format!("/orgs/{org}/members/{omar_id}"), Some(&olga), None));
    assert_eq!(r["member"]["status"], "removed");
    let r = p.ok(p.post(&format!("/orgs/{org}/members/{op_id}/offboard"), &olga, json!({})));
    assert_eq!(r["member"]["status"], "removed");

    // olga is now the last owner: neither route, nor a downgrade, may remove her
    let r = p.call("DELETE", &format!("/orgs/{org}/members/{olga_id}"), Some(&olga), None);
    assert_eq!(r.0, 409, "{}", r.1);
    let r = p.post(&format!("/orgs/{org}/members/{olga_id}/offboard"), &olga, json!({}));
    assert_eq!(r.0, 409, "{}", r.1);
    let r = p.call("PATCH", &format!("/orgs/{org}/members/{olga_id}"), Some(&olga), Some(json!({"role": "admin"})));
    assert_eq!(r.0, 409, "{}", r.1);
    let r = p.post(&format!("/orgs/{org}/members/{olga_id}/offboard"), &priya, json!({}));
    assert_eq!(r.0, 403, "{}", r.1);
    // a scheduled offboarding counts too: with two owners, only one of them can be scheduled out
    let (_, pat_id) = p.join(&olga, org, "pat@acme.test", "owner", &[]);
    let future = mini_portal::mini_contract::now_ms() + 3_600_000;
    p.ok(p.post(&format!("/orgs/{org}/members/{pat_id}/offboard"), &olga, json!({"at": future})));
    let r = p.post(&format!("/orgs/{org}/members/{olga_id}/offboard"), &olga, json!({"at": future}));
    assert_eq!(r.0, 409, "{}", r.1);
    assert_eq!(member_status(&p, &olga, org, &olga_id), "active");
}

fn publish_devices_policy(p: &TestPortal, op: &str, org: &str) {
    p.ok(p.put(&format!("/orgs/{org}/policies/devices"), op, json!({"requireApproval": true})));
    p.ok(p.post(&format!("/orgs/{org}/policies/devices/publish"), op, json!({})));
}

fn device_login(p: &TestPortal, email: &str, name: &str) -> (String, String) {
    let v = p.ok(p.call(
        "POST",
        "/auth/login",
        None,
        Some(json!({"email": email, "password": "correct horse", "device": {"name": name, "os": "macos"}})),
    ));
    (v["token"].as_str().unwrap().to_string(), v["device"]["id"].as_str().unwrap().to_string())
}

/// Finding 8: a token bound to a pending device can only reach /me, /me/devices and logout.
#[test]
fn pending_device_token_is_limited_until_approved_and_revoked_is_dead() {
    let p = start();
    let w = world(&p);
    let org = w.org.clone();
    let (_priya, _) = p.join(&w.op, &org, "priya@acme.test", "admin", &[&w.eng]);
    let (_rahul, _) = p.join(&w.op, &org, "rahul@acme.test", "member", &[&w.eng]);
    // a device registered before the policy exists is approved and unaffected
    let (early, _) = device_login(&p, "rahul@acme.test", "Old laptop");
    publish_devices_policy(&p, &w.op, &org);

    let (tok, dev_id) = device_login(&p, "rahul@acme.test", "New laptop");
    // what "waiting for approval" needs works
    let me = p.ok(p.get("/me", &tok));
    assert_eq!(me["user"]["email"], "rahul@acme.test");
    let devs = p.ok(p.get("/me/devices", &tok));
    let mine = devs["devices"].as_array().unwrap().iter().find(|d| d["id"] == dev_id.as_str()).unwrap().clone();
    assert_eq!(mine["status"], "pending");
    // everything else is 403 device_pending, reads and writes alike
    let png = package("dev.r.sneak", "1.0.0", &[]);
    let blocked: Vec<Resp> = vec![
        p.get("/orgs", &tok),
        p.get(&format!("/orgs/{org}"), &tok),
        p.get(&format!("/orgs/{org}/members"), &tok),
        p.get(&format!("/orgs/{org}/workspaces"), &tok),
        p.get(&format!("/catalog?org={org}"), &tok),
        p.get(&format!("/orgs/{org}/templates/effective"), &tok),
        p.get(&format!("/orgs/{org}/policies"), &tok),
        p.get("/listings/pending", &tok),
        p.post(&format!("/orgs/{org}/agent-requests"), &tok, json!({"summary": "push"})),
        p.post(&format!("/orgs/{org}/devices/{dev_id}/approve"), &tok, json!({})),
        p.upload(&tok, &png, &[("scopeKind", "user")]),
        p.post("/invites/accept", &tok, json!({"token": "x"})),
    ];
    for (status, body) in &blocked {
        assert_eq!(*status, 403, "pending device must be refused: {body}");
        assert_eq!(body["error"]["code"], "forbidden");
        assert_eq!(body["error"]["detail"]["code"], "device_pending", "{body}");
    }
    // the unaffected, approved device of the same user keeps working
    p.ok(p.get("/orgs", &early));
    // an admin on a pending device cannot approve devices (not even their own)
    let (padm, padm_dev) = device_login(&p, "priya@acme.test", "Priya pending");
    let r = p.post(&format!("/orgs/{org}/devices/{padm_dev}/approve"), &padm, json!({}));
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (403, Some("device_pending")));
    assert_eq!(p.get(&format!("/orgs/{org}/devices"), &padm).0, 403);

    // an administrator approving the device unlocks the token it already holds
    let a = p.ok(p.post(&format!("/orgs/{org}/devices/{dev_id}/approve"), &w.op, json!({})));
    assert_eq!(a["device"]["status"], "approved");
    p.ok(p.get("/orgs", &tok));
    p.ok(p.get(&format!("/catalog?org={org}"), &tok));

    // logout is allowed for a pending device
    let (t3, _) = device_login(&p, "rahul@acme.test", "Third");
    p.ok(p.post("/auth/logout", &t3, json!({})));
    assert_eq!(p.get("/me", &t3).0, 401);

    // a revoked device's token is rejected with 401, even if its token row somehow survived
    let (t4, d4) = device_login(&p, "rahul@acme.test", "Fourth");
    p.ok(p.get("/me", &t4));
    let state = p.portal.as_ref().unwrap().state().clone();
    let d4c = d4.clone();
    p.rt.block_on(state.store.write(move |tx| {
        let mut d = tx.device_by_id(&d4c)?.unwrap();
        d.status = mini_portal::model::DeviceStatus::Revoked;
        tx.update_device(&d)
    }))
    .unwrap();
    let r = p.get("/me", &t4);
    assert_eq!(r.0, 401, "{}", r.1);
    assert_eq!(p.get("/orgs", &t4).0, 401);
    // and revoking through the API kills an approved token too
    p.ok(p.post(&format!("/orgs/{org}/devices/{dev_id}/revoke"), &w.op, json!({})));
    assert_eq!(p.get("/orgs", &tok).0, 401);
}

/// Finding 9: a block applies to the listing's own scope only; the global block is the operator's.
#[test]
fn scoped_block_affects_only_its_listing_and_global_block_is_operator_only() {
    let p = start();
    let w = world(&p); // op = operator + owner of Acme
    let acme = w.org.clone();
    let beta = p.ok(p.post("/orgs", &w.op, json!({"name": "Beta", "slug": "beta"})))["org"]["id"].as_str().unwrap().to_string();
    let (priya, _) = p.join(&w.op, &acme, "priya@acme.test", "admin", &[]);
    let (rahul, _) = p.join(&w.op, &acme, "rahul@acme.test", "member", &[]);
    let (bea, _) = p.join(&w.op, &beta, "bea@beta.test", "member", &[]);
    let (vinny, _) = p.join(&w.op, &acme, "vinny@acme.test", "developer", &[]);
    // vinny is in both orgs and lists the same version in Acme, Beta and the public catalog
    let inv = p.ok(p.post(&format!("/orgs/{beta}/invites"), &w.op, json!({"email": "vinny@acme.test", "role": "developer"})));
    p.ok(p.post("/invites/accept", &vinny, json!({"token": inv["token"]})));

    let id = "dev.vinny.shared";
    let r = p.ok(p.upload(&vinny, &package(id, "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &acme)]));
    let acme_l = r["listing"]["id"].as_str().unwrap().to_string();
    let mk = |scope: &str, sid: Option<&str>| {
        let mut b = json!({"scopeKind": scope});
        if let Some(s) = sid {
            b["scopeId"] = json!(s);
        }
        p.ok(p.post(&format!("/packages/{id}/versions/1.0.0/listings"), &vinny, b))["listing"]["id"].as_str().unwrap().to_string()
    };
    let beta_l = mk("org", Some(&beta));
    let pub_l = mk("public", None);
    for l in [&acme_l, &beta_l, &pub_l] {
        p.ok(p.post(&format!("/listings/{l}/decide"), &w.op, json!({"decision": "approve"})));
    }
    for t in [&rahul, &bea] {
        assert_eq!(p.download(t, id, "1.0.0").0, 200);
    }

    // priya, an Acme admin, has no authority over the Beta or public listings
    for other in [&beta_l, &pub_l] {
        let r = p.post(&format!("/listings/{other}/decide"), &priya, json!({"decision": "block"}));
        assert!(matches!(r.0, 403 | 404), "priya must not block {other}: {} {}", r.0, r.1);
    }
    // ... but she can block the Acme listing
    let r = p.ok(p.post(&format!("/listings/{acme_l}/decide"), &priya, json!({"decision": "block", "note": "not for us"})));
    assert_eq!(r["listing"]["status"], "blocked");
    let status_of = |tok: &str, org: &str, l: &str| {
        let v = p.ok(p.get(&format!("/orgs/{org}/listings"), tok));
        v["listings"].as_array().unwrap().iter().find(|x| x["id"] == l).unwrap()["status"].as_str().unwrap().to_string()
    };
    assert_eq!(status_of(&w.op, &acme, &acme_l), "blocked");
    assert_eq!(status_of(&w.op, &beta, &beta_l), "approved", "Beta's listing is untouched");
    let public_v = p.ok(p.get(&format!("/packages/{id}/versions"), &bea));
    let pubs: Vec<_> = public_v["versions"][0]["listings"].as_array().unwrap().iter().filter(|l| l["scopeKind"] == "public").collect();
    assert_eq!(pubs[0]["status"], "approved", "the public listing is untouched");
    // downloads and catalogs keep working through the other listings
    assert_eq!(p.download(&bea, id, "1.0.0").0, 200);
    assert_eq!(p.download(&rahul, id, "1.0.0").0, 200, "still reachable through the public listing");
    assert_eq!(p.catalog_ids(&bea, &format!("?org={beta}")), vec![id.to_string()]);
    let cat = p.ok(p.get(&format!("/catalog?org={acme}"), &rahul));
    assert_eq!(cat["items"][0]["scope"]["kind"], "public", "Acme sees it via the public listing only");
    // re-listing in the blocked scope is refused, other scopes are not affected
    assert_eq!(p.post(&format!("/packages/{id}/versions/1.0.0/listings"), &vinny, json!({"scopeKind": "org", "scopeId": acme})).0, 409);

    // the global block is a separate operator action
    let url = format!("/admin/packages/{id}/versions/1.0.0");
    for t in [&priya, &vinny, &bea] {
        assert_eq!(p.post(&format!("{url}/block"), t, json!({})).0, 403);
    }
    assert_eq!(p.download(&bea, id, "1.0.0").0, 200);
    let b = p.ok(p.post(&format!("{url}/block"), &w.op, json!({"note": "malware"})));
    assert!(b["version"]["blockedAt"].is_number());
    for t in [&bea, &rahul, &vinny] {
        assert_eq!(p.download_status(t, id, "1.0.0"), 403, "operator block stops every download");
    }
    assert!(p.catalog_ids(&bea, &format!("?org={beta}")).is_empty());
    assert_eq!(
        p.post(&format!("/packages/{id}/versions/1.0.0/listings"), &vinny, json!({"scopeKind": "user"})).0,
        403,
        "a globally blocked version cannot be listed again"
    );
    p.ok(p.post(&format!("{url}/unblock"), &w.op, json!({})));
    assert_eq!(p.download(&bea, id, "1.0.0").0, 200);
    assert_eq!(p.catalog_ids(&bea, &format!("?org={beta}")), vec![id.to_string()]);
}

/// The Library card marks an installed copy whose version the operator blocked: the catalogue entry offers the newest
/// version still allowed and names the blocked ones with only `blockedAt` (never who blocked it, nor a note).
#[test]
fn catalog_entry_names_the_operator_blocked_versions_without_who_or_why() {
    let p = start();
    let w = world(&p);
    let acme = w.org.clone();
    let (vinny, _) = p.join(&w.op, &acme, "vinny@acme.test", "developer", &[]);
    let (rahul, _) = p.join(&w.op, &acme, "rahul@acme.test", "member", &[]);
    let id = "dev.vinny.term";
    for v in ["0.9.2", "1.0.0"] {
        let r = p.ok(p.upload(&vinny, &package(id, v, &[]), &[("scopeKind", "org"), ("scopeId", &acme)]));
        let l = r["listing"]["id"].as_str().unwrap().to_string();
        p.ok(p.post(&format!("/listings/{l}/decide"), &w.op, json!({"decision": "approve"})));
    }
    let entry = |tok: &str| p.ok(p.get(&format!("/catalog?org={acme}"), tok))["items"].as_array().unwrap().iter().find(|x| x["packageId"] == id).cloned();
    let before = entry(&rahul).expect("listed");
    assert_eq!(before["version"], "1.0.0");
    assert!(before.get("blockedVersions").is_none(), "no field while nothing is blocked: {before}");

    p.ok(p.post(&format!("/admin/packages/{id}/versions/1.0.0/block"), &w.op, json!({"note": "security review SR-14"})));
    let after = entry(&rahul).expect("still listed through 0.9.2");
    assert_eq!(after["version"], "0.9.2", "the blocked version is not offered");
    let blocked = after["blockedVersions"].as_array().expect("blockedVersions");
    assert_eq!(blocked.len(), 1);
    assert_eq!(blocked[0]["version"], "1.0.0");
    assert!(blocked[0]["blockedAt"].is_number());
    let keys: Vec<&String> = blocked[0].as_object().unwrap().keys().collect();
    assert_eq!(keys, vec!["blockedAt", "version"], "only the version and when: {}", blocked[0]);
    assert!(!after.to_string().contains("SR-14"), "the note is never in the catalogue");

    // once every listed version is blocked the package leaves the catalogue, as before
    p.ok(p.post(&format!("/admin/packages/{id}/versions/0.9.2/block"), &w.op, json!({})));
    assert!(entry(&rahul).is_none());
    p.ok(p.post(&format!("/admin/packages/{id}/versions/1.0.0/unblock"), &w.op, json!({})));
    let back = entry(&rahul).expect("listed again");
    assert_eq!(back["version"], "1.0.0");
    assert_eq!(back["blockedVersions"][0]["version"], "0.9.2", "an older blocked version is still named");
}

/// "Also check": package ids belong to their first publisher; org-owned packages to the org.
#[test]
fn package_ids_cannot_be_taken_over_but_org_members_may_continue_org_packages() {
    let p = start();
    let w = world(&p);
    let acme = w.org.clone();
    let beta = p.ok(p.post("/orgs", &w.op, json!({"name": "Beta", "slug": "beta"})))["org"]["id"].as_str().unwrap().to_string();
    let (vinny, vinny_id) = p.join(&w.op, &acme, "vinny@acme.test", "developer", &[]);
    let (rahul, rahul_id) = p.join(&w.op, &acme, "rahul@acme.test", "member", &[]);
    let (bea, _) = p.join(&w.op, &beta, "bea@beta.test", "developer", &[]);
    let (stranger, _) = p.register("stranger@x.test", "Stranger", None);
    let _ = vinny_id;

    // personal package: nobody else can add a version, in any scope, or list the existing one
    let mine = "dev.stranger.personal";
    p.ok(p.upload(&stranger, &package(mine, "1.0.0", &[]), &[("scopeKind", "user")]));
    for (who, fields) in [
        (&vinny, vec![("scopeKind", "user")]),
        (&vinny, vec![("scopeKind", "public")]),
        (&vinny, vec![("scopeKind", "org"), ("scopeId", acme.as_str())]),
    ] {
        let r = p.upload(who, &package(mine, "1.1.0", &[]), &fields);
        assert_eq!(r.0, 409, "{}", r.1);
    }
    assert_eq!(p.post(&format!("/packages/{mine}/versions/1.0.0/listings"), &vinny, json!({"scopeKind": "user"})).0, 403);
    assert_eq!(p.ok(p.get(&format!("/packages/{mine}/versions"), &stranger))["versions"].as_array().unwrap().len(), 1);

    // org-owned package: vinny publishes first into Acme
    let id = "dev.acme.board";
    p.ok(p.upload(&vinny, &package(id, "1.0.0", &[]), &[("scopeKind", "org"), ("scopeId", &acme)]));
    assert_eq!(p.ok(p.get(&format!("/packages/{id}"), &vinny))["package"]["publisherOrgId"], acme.as_str());
    // a same-org member with publish rights may publish a new version into an Acme scope
    let r = p.ok(p.upload(&rahul, &package(id, "1.1.0", &[]), &[("scopeKind", "org"), ("scopeId", &acme)]));
    assert_eq!(r["listing"]["status"], "pending", "still goes through approval");
    // ... but not outside the org's scopes, and nobody outside the org at all
    assert_eq!(p.upload(&rahul, &package(id, "1.2.0", &[]), &[("scopeKind", "user")]).0, 409);
    assert_eq!(p.upload(&rahul, &package(id, "1.2.0", &[]), &[("scopeKind", "public")]).0, 409);
    assert_eq!(p.upload(&stranger, &package(id, "1.2.0", &[]), &[("scopeKind", "public")]).0, 409);
    assert_eq!(p.upload(&stranger, &package(id, "1.2.0", &[]), &[("scopeKind", "user")]).0, 409);
    assert_eq!(p.upload(&bea, &package(id, "1.2.0", &[]), &[("scopeKind", "org"), ("scopeId", &beta)]).0, 409);
    // listing existing versions elsewhere stays with the publisher
    assert_eq!(p.post(&format!("/packages/{id}/versions/1.0.0/listings"), &rahul, json!({"scopeKind": "user"})).0, 403);
    assert_eq!(p.get(&format!("/packages/{id}/versions"), &bea).0, 404, "Beta cannot even see it");

    // someone who left the org loses the right, the original publisher included
    p.ok(p.call("DELETE", &format!("/orgs/{acme}/members/{rahul_id}"), Some(&w.op), None));
    let again = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "rahul@acme.test", "password": "correct horse"}))));
    let rahul2 = again["token"].as_str().unwrap();
    assert_eq!(p.upload(rahul2, &package(id, "1.3.0", &[]), &[("scopeKind", "user")]).0, 409);
    p.ok(p.call("DELETE", &format!("/orgs/{acme}/members/{vinny_id}"), Some(&w.op), None));
    let v2 = p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": "vinny@acme.test", "password": "correct horse"}))));
    let v2 = v2["token"].as_str().unwrap();
    assert_eq!(p.upload(v2, &package(id, "1.3.0", &[]), &[("scopeKind", "public")]).0, 409);
    let _ = vinny;
}

/// Mini's namespace (`dev.mini.*` as app id or publisher id) is published by the portal's operator only; an org admin or developer
/// is told why and can publish under an id of their own. (The host refuses such packages from a portal in any case: mini-host
/// `apps::check_namespace`.)
#[test]
fn the_first_party_namespace_is_published_by_the_operator_only() {
    let p = start();
    let w = world(&p); // op = operator + owner of Acme
    let (admin, _) = p.join(&w.op, &w.org, "ann@acme.test", "admin", &[&w.eng]);
    let (dev, _) = p.join(&w.op, &w.org, "dan@acme.test", "developer", &[&w.eng]);
    let org = [("scopeKind", "org"), ("scopeId", w.org.as_str())];
    for who in [&admin, &dev] {
        for pkg in [
            package_by("dev.mini.notes", "mini", "9.0.0", &[]),
            package_by("dev.mini.notes", "dev.mini", "9.0.0", &[]),
            package_by("dev.acme.crm", "dev.mini", "1.0.0", &[]),
            package_by("dev.acme.crm", "dev.mini.team", "1.0.0", &[]),
        ] {
            let r = p.upload(who, &pkg, &org);
            assert_eq!(r.0, 403, "{}", r.1);
            assert!(r.1.to_string().contains("reserved for apps that come with Mini"), "{}", r.1);
        }
    }
    let q = format!("?org={}", w.org);
    assert!(p.catalog_ids(&admin, &q).iter().all(|i| !i.starts_with("dev.mini.") && i != "dev.acme.crm"), "nothing was published");
    // An id of their own is fine, and so is a publisher id that only looks like Mini's.
    p.ok(p.upload(&admin, &package_by("com.acme.crm", "acme", "1.0.0", &[]), &org));
    p.ok(p.upload(&dev, &package_by("com.acme.mini", "mini", "1.0.0", &[]), &org));
    // The operator publishes Mini's own.
    let r = p.ok(p.upload(&w.op, &package_by("dev.mini.notes", "mini", "1.0.0", &[]), &org));
    assert_eq!(r["listing"]["status"], "approved", "{r}");
    assert!(p.catalog_ids(&admin, &q).contains(&"dev.mini.notes".to_string()));
}

/// Moves an invite's stored expiry into the past: time passing is the stored expiry, as `snapshots.rs` does it.
fn expire_invite(p: &TestPortal, invite_id: &str) {
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    let n = db.execute("UPDATE invites SET expires_at = ?1 WHERE id = ?2", rusqlite::params![mini_portal::mini_contract::now_ms() - 1, invite_id]).unwrap();
    assert_eq!(n, 1, "the invite row was found");
}

/// An expired invite is refused whichever way it is used, in words that tell the holder what to do, and without
/// naming the team or the person who sent it. The invite holder already knows both; a refusal must not add to that.
#[test]
fn an_expired_invite_is_refused_in_plain_words() {
    let p = start();
    let w = world(&p);
    let invite = |email: &str| p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": email, "role": "member", "workspaceIds": [w.eng]})));
    let inv = invite("late@acme.test");
    let token = inv["token"].as_str().unwrap().to_string();
    let (late, _) = p.register("late@acme.test", "Late", None);
    expire_invite(&p, inv["invite"]["id"].as_str().unwrap());

    let said = "This invite has expired. Ask the person who invited you to send a new one.";
    // accepting with an existing account
    let (st, v) = p.post("/invites/accept", &late, json!({"token": token}));
    assert_eq!((st, v["error"]["code"].as_str(), v["error"]["message"].as_str()), (400, Some("invalid_input"), Some(said)), "{v}");
    for leak in ["Acme", "admin", "Engineering"] {
        assert!(!v.to_string().contains(leak), "the refusal names {leak}: {v}");
    }
    // nothing was granted
    let me = p.ok(p.get("/me", &late));
    assert_eq!(me["orgs"].as_array().unwrap().len(), 0, "{me}");
    // registering a new account with it
    let inv2 = invite("later@acme.test");
    expire_invite(&p, inv2["invite"]["id"].as_str().unwrap());
    let r = p.call("POST", "/auth/register", None, Some(json!({"email": "later@acme.test", "name": "Later", "password": "longenough", "inviteToken": inv2["token"]})));
    assert_eq!((r.0, r.1["error"]["message"].as_str()), (400, Some(said)), "{}", r.1);
    assert_eq!(p.call("POST", "/auth/login", None, Some(json!({"email": "later@acme.test", "password": "longenough"}))).0, 401, "no account was made");
    // the preview still tells the holder its state, so the page can say so before they sign in
    assert_eq!(p.ok(p.call("GET", &format!("/invites/{token}/preview"), None, None))["status"], "expired");
    // a new invite to the same address works, and the old link stays dead
    let fresh = invite("late@acme.test");
    let acc = p.ok(p.post("/invites/accept", &late, json!({"token": fresh["token"]})));
    assert_eq!(acc["membership"]["role"], "member");
    assert_eq!(p.post("/invites/accept", &late, json!({"token": token})).0, 400);
}

/// The other ways an invite cannot be used: spent by someone else, revoked, and sent to a different address.
#[test]
fn a_used_revoked_or_misaddressed_invite_is_refused_with_its_reason() {
    let p = start();
    let w = world(&p);
    let invite = |email: &str| p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": email, "role": "member"})));
    let msg = |r: (u16, Value)| (r.0, r.1["error"]["message"].as_str().unwrap_or_default().to_string());
    // used: the first person is in; a second account holding the link gets "accepted", not a second membership
    let used = invite("first@acme.test");
    let (first, _) = p.register("first@acme.test", "First", Some(used["token"].as_str().unwrap()));
    let (second, _) = p.register("second@acme.test", "Second", None);
    assert_eq!(msg(p.post("/invites/accept", &second, json!({"token": used["token"]}))), (400, "This invite is accepted.".to_string()));
    assert_eq!(p.ok(p.get("/me", &second))["orgs"].as_array().unwrap().len(), 0);
    assert_eq!(p.ok(p.get("/me", &first))["orgs"].as_array().unwrap().len(), 1);
    // revoked, accepted by the right account
    let revoked = invite("rev@acme.test");
    let (rev, _) = p.register("rev@acme.test", "Rev", None);
    p.ok(p.call("DELETE", &format!("/orgs/{}/invites/{}", w.org, revoked["invite"]["id"].as_str().unwrap()), Some(&w.op), None));
    assert_eq!(msg(p.post("/invites/accept", &rev, json!({"token": revoked["token"]}))), (400, "This invite is revoked.".to_string()));
    assert_eq!(p.ok(p.get("/me", &rev))["orgs"].as_array().unwrap().len(), 0);
    // an invite for another address, accepted by this account: refused, and the account is not changed
    let other = invite("someone@acme.test");
    let (st, text) = msg(p.post("/invites/accept", &second, json!({"token": other["token"]})));
    assert_eq!(st, 403);
    assert_eq!(text, "This invite was sent to someone@acme.test. Sign in with that account to accept it.");
    assert_eq!(p.ok(p.get("/me", &second))["orgs"].as_array().unwrap().len(), 0);
}

/// A misaddressed attempt leaves the invite pending and the right person can still accept afterwards; registering
/// with the wrong email on an invite makes no account, and the same email can register afterwards.
#[test]
fn a_misaddressed_attempt_leaves_the_invite_for_the_right_person() {
    let p = start();
    let w = world(&p);
    let inv = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": "right@acme.test", "role": "member"})));
    let token = inv["token"].as_str().unwrap().to_string();
    let (wrong, _) = p.register("wrong@acme.test", "Wrong", None);
    assert_eq!(p.post("/invites/accept", &wrong, json!({"token": token})).0, 403);
    assert_eq!(p.ok(p.get(&format!("/invites/{token}/preview"), &wrong))["status"], "pending");
    // registering on the invite with the wrong address: refused, and no account is made
    let (st, _) = p.call("POST", "/auth/register", None, Some(json!({"email": "typo@acme.test", "name": "T", "password": "correct horse", "inviteToken": token, "setupCode": p.setup_code})));
    assert!(st >= 400, "{st}");
    assert_eq!(p.call("POST", "/auth/login", None, Some(json!({"email": "typo@acme.test", "password": "correct horse"}))).0, 401);
    // the right person registers and is in
    let (right, _) = p.register("right@acme.test", "Right", Some(&token));
    assert_eq!(p.ok(p.get("/me", &right))["orgs"].as_array().unwrap().len(), 1);
}

/// A spent invite link replays only for the person who used it and only while they are still a member: a removed
/// member cannot walk back in with an old link.
#[test]
fn a_removed_member_cannot_replay_their_invite() {
    let p = start();
    let w = world(&p);
    let inv = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op, json!({"email": "ray@acme.test", "role": "member", "workspaceIds": [w.eng]})));
    let token = inv["token"].as_str().unwrap().to_string();
    let (ray, v) = p.register("ray@acme.test", "Ray", Some(&token));
    let uid = v["user"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.post("/invites/accept", &ray, json!({"token": token})).0, 200, "replay while a member");
    assert_eq!(p.call("DELETE", &format!("/orgs/{}/members/{uid}", w.org), Some(&w.op), None).0, 200);
    // sign the removed person in again (their account still exists; only the membership is gone): the spent link is refused
    // with the plain answer for a spent link, not a session error
    let (st, login) = p.call("POST", "/auth/login", None, Some(json!({"email": "ray@acme.test", "password": "correct horse"})));
    assert_eq!(st, 200, "{login}");
    let again = login["token"].as_str().unwrap().to_string();
    let (st, v) = p.post("/invites/accept", &again, json!({"token": token}));
    assert_eq!(st, 400, "removed member must not get back in: {v}");
    assert_eq!(v["error"]["message"], "This invite is accepted.", "{v}");
    let (_, orgs) = p.get("/orgs", &again);
    assert!(!orgs.as_array().is_some_and(|a| a.iter().any(|o| o["id"] == w.org.as_str())), "still not in the org: {orgs}");
}

/// The catalog entry (version and rollout note) a caller sees for one package, if any.
fn catalog_entry(p: &TestPortal, token: &str, query: &str, id: &str) -> Option<Value> {
    let v = p.ok(p.get(&format!("/catalog{query}"), token));
    v["items"].as_array().unwrap().iter().find(|i| i["packageId"] == id).cloned()
}

#[test]
fn staged_rollout_offers_a_new_version_to_pilots_first_and_can_pause_stop_and_roll_back() {
    let p = start();
    let w = world(&p);
    let (dev, _) = p.join(&w.op, &w.org, "vinny@acme.test", "developer", &[&w.eng]);
    // org-wide listings and rollouts are decided by whoever may approve for the org (here its admin)
    let sara = w.op.clone();
    let (raj, _) = p.join(&w.op, &w.org, "raj@acme.test", "member", &[&w.eng]);
    let (lena, _) = p.join(&w.op, &w.org, "lena@acme.test", "member", &[&w.support]);
    let org_scope = [("scopeKind", "org"), ("scopeId", w.org.as_str())];
    let id = "dev.vinny.notes";
    let publish = |v: &str| {
        let r = p.ok(p.upload(&dev, &package(id, v, &[]), &org_scope));
        r["listing"]["id"].as_str().unwrap().to_string()
    };
    let approve = |l: &str| p.ok(p.post(&format!("/listings/{l}/decide"), &sara, json!({"decision": "approve"})));
    approve(&publish("1.0.0"));
    let eng_q = format!("?workspace={}", w.eng);
    let sup_q = format!("?workspace={}", w.support);
    let org_q = format!("?org={}", w.org);
    let version = |t: &str, q: &str| catalog_entry(&p, t, q, id).map(|e| e["version"].as_str().unwrap().to_string());
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("1.0.0"));

    // 2.0.0 is staged while its listing is still pending, so approval never opens it to everyone at once
    let l2 = publish("2.0.0");
    let rollouts = format!("/orgs/{}/rollouts", w.org);
    let body = json!({"subject": {"kind": "app", "id": id}, "fromVersion": "1.0.0", "toVersion": "2.0.0", "pilotWorkspaces": [w.eng]});
    assert_eq!(p.post(&rollouts, &dev, body.clone()).0, 403, "only approvers stage rollouts");
    let kit = json!({"subject": {"kind": "kit", "id": "acme.team"}, "toVersion": "1.0.0", "pilotWorkspaces": [w.eng]});
    assert_eq!(p.post(&rollouts, &sara, kit).0, 400, "kits are a subject kind, but none exist to stage yet");
    let r = p.ok(p.post(&rollouts, &sara, body.clone()))["rollout"].clone();
    let rid = r["id"].as_str().unwrap().to_string();
    assert_eq!(r["stage"], "pilot");
    assert_eq!(p.post(&rollouts, &sara, body).0, 409, "one open rollout per app");
    approve(&l2);

    // pilot workspace gets 2.0.0; everyone else keeps 1.0.0 and cannot fetch 2.0.0
    let e = catalog_entry(&p, &raj, &eng_q, id).unwrap();
    assert_eq!(e["version"], "2.0.0");
    assert_eq!(e["rollout"]["pilot"], true);
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("1.0.0"));
    assert_eq!(version(&lena, &org_q).as_deref(), Some("1.0.0"), "org-wide context is outside the pilot");
    assert_eq!(p.download_status(&raj, id, "2.0.0"), 200);
    assert_eq!(p.download_status(&lena, id, "2.0.0"), 404);
    assert_eq!(p.download_status(&lena, id, "1.0.0"), 200);

    // promotion waits for every pilot workspace to report a passing check
    let at = |a: &str| format!("/rollouts/{rid}/{a}");
    let waiting = p.post(&at("promote"), &sara, json!({}));
    assert_eq!(waiting.0, 409);
    assert_eq!(waiting.1["error"]["detail"]["waitingOn"], json!([w.eng]));
    assert_eq!(waiting.1["error"]["detail"]["failed"], json!([]));
    assert_eq!(p.post(&at("checks"), &lena, json!({"workspaceId": w.eng, "ok": true})).0, 404);
    // raj cannot write in Support, so he learns nothing about whether it is a pilot
    assert_eq!(p.post(&at("checks"), &raj, json!({"workspaceId": w.support, "ok": true})).0, 404);
    p.ok(p.post(&at("checks"), &raj, json!({"workspaceId": w.eng, "ok": false, "note": "sync broke"})));
    let refused = p.post(&at("promote"), &sara, json!({}));
    assert_eq!(refused.0, 409);
    // waitingOn lists every pilot without a passing latest check; failed is the subset whose latest report failed
    assert_eq!(refused.1["error"]["detail"]["waitingOn"], json!([w.eng]));
    assert_eq!(refused.1["error"]["detail"]["failed"], json!([w.eng]));
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("1.0.0"), "a blocked pilot changes nothing for others");
    p.ok(p.post(&at("checks"), &raj, json!({"workspaceId": w.eng, "ok": true})));
    assert_eq!(p.post(&at("promote"), &raj, json!({})).0, 403, "members report checks, approvers promote");
    let r = p.ok(p.post(&at("promote"), &sara, json!({"note": "pilot green"})))["rollout"].clone();
    assert_eq!(r["stage"], "broad");
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("2.0.0"));
    assert_eq!(p.download_status(&lena, id, "2.0.0"), 200);
    assert_eq!(p.post(&at("rollback"), &sara, json!({})).0, 200, "broad can still be rolled back");
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("1.0.0"));

    // 3.0.0: pause holds it back from the pilot too, rollback tells pilot hosts to go back, stop is final
    approve(&publish("3.0.0"));
    // approved before any rollout exists: everyone sees it (the caller chose not to stage it)
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("3.0.0"));
    let body = json!({"subject": {"kind": "app", "id": id}, "fromVersion": "1.0.0", "toVersion": "3.0.0", "pilotWorkspaces": [w.eng]});
    let rid = p.ok(p.post(&rollouts, &sara, body))["rollout"]["id"].as_str().unwrap().to_string();
    let at = |a: &str| format!("/rollouts/{rid}/{a}");
    assert_eq!(version(&raj, &eng_q).as_deref(), Some("3.0.0"));
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("1.0.0"), "2.0.0 was rolled back, so it stays held when 3.0.0 is staged");
    p.ok(p.post(&at("pause"), &sara, json!({})));
    // paused pilots fall back to fromVersion; 2.0.0 stays held because it was rolled back
    assert_eq!(version(&raj, &eng_q).as_deref(), Some("1.0.0"));
    assert_eq!(p.download_status(&raj, id, "3.0.0"), 404);
    assert_eq!(p.post(&at("promote"), &sara, json!({})).0, 409, "a paused rollout resumes before promoting");
    p.ok(p.post(&at("resume"), &sara, json!({})));
    assert_eq!(version(&raj, &eng_q).as_deref(), Some("3.0.0"));
    let r = p.ok(p.post(&at("rollback"), &sara, json!({"note": "data loss on sync"})))["rollout"].clone();
    assert_eq!(r["stage"], "rolledBack");
    let e = catalog_entry(&p, &raj, &eng_q, id).unwrap();
    assert_eq!(e["rollout"]["rollBack"], true);
    assert_eq!(e["rollout"]["fromVersion"], "1.0.0");
    assert_eq!(p.post(&at("stop"), &sara, json!({})).0, 409, "rolled back is final");
    let hist = p.ok(p.get(&format!("/rollouts/{rid}"), &raj))["rollout"]["history"].as_array().unwrap().len();
    assert_eq!(hist, 4, "created, paused, resumed, rolled back");
    // other orgs never see Acme's rollouts
    let (other, _) = p.register("olga@other.test", "Olga", None);
    assert_eq!(p.get(&format!("/rollouts/{rid}"), &other).0, 404);
    assert_eq!(p.get(&rollouts, &other).0, 404);
    // a stopped rollout leaves the version unoffered and frees the app for the next one
    let body = json!({"subject": {"kind": "app", "id": id}, "toVersion": "3.0.0", "pilotWorkspaces": [w.support]});
    let rid = p.ok(p.post(&rollouts, &sara, body))["rollout"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/rollouts/{rid}/stop"), &sara, json!({})));
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("1.0.0"), "2.0.0 rolled back and 3.0.0 stopped: both stay held");
    assert_eq!(p.post(&format!("/rollouts/{rid}/rollback"), &sara, json!({})).0, 400, "no fromVersion to go back to");
}

/// Review of the first rollout commit: a retired version stays retired, a public listing is not pretended to be gated,
/// non-pilots see an untouched catalog, and only writers in a pilot workspace report checks.
#[test]
fn staged_rollout_holds_retired_versions_and_hides_itself_from_outsiders() {
    let p = start();
    let w = world(&p);
    let design = p.ok(p.post(&format!("/orgs/{}/workspaces", w.org), &w.op, json!({"name": "Design"})))["workspace"]["id"]
        .as_str()
        .unwrap()
        .to_string();
    let (dev, _) = p.join(&w.op, &w.org, "vinny@acme.test", "developer", &[&w.eng]);
    let sara = w.op.clone();
    let (raj, _) = p.join(&w.op, &w.org, "raj@acme.test", "member", &[&w.eng]);
    let (lena, _) = p.join(&w.op, &w.org, "lena@acme.test", "member", &[&w.support]);
    let (guest, _) = p.join(&w.op, &w.org, "gus@acme.test", "guest", &[&w.eng]);
    let (viewer, viewer_id) = p.join(&w.op, &w.org, "vic@acme.test", "member", &[&w.eng]);
    p.ok(p.post(&format!("/workspaces/{}/members", w.eng), &w.op, json!({"userId": viewer_id, "role": "viewer"})));
    let org_scope = [("scopeKind", "org"), ("scopeId", w.org.as_str())];
    let id = "dev.vinny.notes";
    let approve = |l: &str| p.ok(p.post(&format!("/listings/{l}/decide"), &sara, json!({"decision": "approve"})));
    let publish = |v: &str| p.ok(p.upload(&dev, &package(id, v, &[]), &org_scope))["listing"]["id"].as_str().unwrap().to_string();
    let release = |v: &str| approve(&publish(v));
    let eng_q = format!("?workspace={}", w.eng);
    let sup_q = format!("?workspace={}", w.support);
    let version = |t: &str, q: &str| catalog_entry(&p, t, q, id).map(|e| e["version"].as_str().unwrap().to_string());
    let rollouts = format!("/orgs/{}/rollouts", w.org);
    let stage = |to: &str, pilots: Vec<&str>| {
        let body = json!({"subject": {"kind": "app", "id": id}, "fromVersion": "1.0.0", "toVersion": to, "pilotWorkspaces": pilots});
        p.ok(p.post(&rollouts, &sara, body))["rollout"]["id"].as_str().unwrap().to_string()
    };
    let act = |rid: &str, a: &str| p.ok(p.post(&format!("/rollouts/{rid}/{a}"), &sara, json!({})));
    release("1.0.0");

    // (1) 2.0.0 is rolled back, then 3.0.0 is staged: 2.0.0 must not come back for anyone
    let l2 = publish("2.0.0");
    let r2 = stage("2.0.0", vec![&w.eng]);
    approve(&l2);
    act(&r2, "rollback");
    let l3 = publish("3.0.0");
    let r3 = stage("3.0.0", vec![&w.eng, &design]);
    approve(&l3);
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("1.0.0"), "a rolled-back version stays held");
    assert_eq!(version(&raj, &eng_q).as_deref(), Some("3.0.0"));
    assert_eq!(p.download_status(&lena, id, "2.0.0"), 404);
    assert_eq!(p.download_status(&raj, id, "2.0.0"), 404);
    assert_eq!(p.download_status(&lena, id, "1.0.0"), 200);

    // (3) outside the pilot the catalog entry is exactly what it was before any rollout: no `rollout` key
    let e = catalog_entry(&p, &lena, &sup_q, id).unwrap();
    assert!(e.get("rollout").is_none(), "non-pilot entry leaks the rollout: {e}");
    assert_eq!(catalog_entry(&p, &raj, &eng_q, id).unwrap()["rollout"]["pilot"], true);
    assert_eq!(catalog_entry(&p, &sara, &sup_q, id).unwrap()["rollout"]["toVersion"], "3.0.0", "approvers see it");

    // (4) only a writer in a pilot workspace reports; others learn nothing about which workspaces pilot
    let check = |t: &str, ws: &str| p.post(&format!("/rollouts/{r3}/checks"), t, json!({"workspaceId": ws, "ok": true})).0;
    assert_eq!(check(&viewer, &w.eng), 403, "a read-only viewer cannot report");
    assert_eq!(check(&guest, &w.eng), 403, "an org guest cannot report");
    assert_eq!(check(&lena, &w.support), 404, "a non-pilot member does not learn the pilot list");
    assert_eq!(check(&lena, &w.eng), 404);
    assert_eq!(p.get(&format!("/rollouts/{r3}"), &lena).0, 404);
    let listed = p.ok(p.get(&rollouts, &lena));
    assert!(listed["rollouts"].as_array().unwrap().is_empty(), "lena sees no rollout: {listed}");
    let mine = p.ok(p.get(&format!("/rollouts/{r3}"), &raj))["rollout"].clone();
    let pilots: Vec<&str> = mine["pilots"].as_array().unwrap().iter().map(|x| x["workspaceId"].as_str().unwrap()).collect();
    assert_eq!(pilots, vec![w.eng.as_str()], "raj sees only the pilot workspace he is in");
    assert_eq!(mine["waitingOn"], json!([w.eng]));
    assert_eq!(p.ok(p.get(&format!("/rollouts/{r3}"), &sara))["rollout"]["pilots"].as_array().unwrap().len(), 2);
    assert_eq!(check(&raj, &w.eng), 200);

    // (1) released again: a later rollout of 2.0.0 that reaches everyone
    act(&r3, "stop");
    let again = stage("2.0.0", vec![&w.eng]);
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("1.0.0"));
    assert_eq!(p.post(&format!("/rollouts/{again}/checks"), &raj, json!({"workspaceId": w.eng, "ok": true})).0, 200);
    act(&again, "promote");
    assert_eq!(version(&lena, &sup_q).as_deref(), Some("2.0.0"), "2.0.0 released again; stopped 3.0.0 still held");
    assert_eq!(p.download_status(&lena, id, "3.0.0"), 404);
    assert!(catalog_entry(&p, &lena, &sup_q, id).unwrap().get("rollout").is_none());

    // (2) an org cannot hold back what the whole world may download: no staging of a public version, and no public
    // listing of a version an org is staging
    let board = "dev.vinny.board";
    let up = |v: &str, scope: &[(&str, &str)]| p.ok(p.upload(&dev, &package(board, v, &[]), scope));
    approve(up("1.0.0", &org_scope)["listing"]["id"].as_str().unwrap());
    up("2.0.0", &org_scope);
    let pub_listing = p.post(&format!("/packages/{board}/versions/2.0.0/listings"), &dev, json!({"scopeKind": "public"}));
    p.ok(pub_listing);
    let body = json!({"subject": {"kind": "app", "id": board}, "toVersion": "2.0.0", "pilotWorkspaces": [w.eng]});
    assert_eq!(p.post(&rollouts, &sara, body).0, 409, "a publicly listed version cannot be staged");
    up("3.0.0", &org_scope);
    let body = json!({"subject": {"kind": "app", "id": board}, "toVersion": "3.0.0", "pilotWorkspaces": [w.eng]});
    p.ok(p.post(&rollouts, &sara, body));
    let pub3 = p.post(&format!("/packages/{board}/versions/3.0.0/listings"), &dev, json!({"scopeKind": "public"}));
    assert_eq!(pub3.0, 409, "a staged version cannot be listed publicly: {:?}", pub3.1);
    assert_eq!(p.download_status(&lena, board, "3.0.0"), 404);
}

#[test]
fn staged_rollout_approver_needs_org_policy_and_deleted_pilot_blocks_promotion() {
    let p = start();
    let w = world(&p);
    let (dev, _) = p.join(&w.op, &w.org, "vinny@acme.test", "developer", &[&w.eng]);
    let (sara, _) = p.join(&w.op, &w.org, "sara@acme.test", "approver", &[&w.eng]);
    let (raj, _) = p.join(&w.op, &w.org, "raj@acme.test", "member", &[&w.eng, &w.support]);
    let org_scope = [("scopeKind", "org"), ("scopeId", w.org.as_str())];
    let id = "dev.vinny.notes";
    for v in ["1.0.0", "2.0.0"] {
        let l = p.ok(p.upload(&dev, &package(id, v, &[]), &org_scope))["listing"]["id"].as_str().unwrap().to_string();
        p.ok(p.post(&format!("/listings/{l}/decide"), &w.op, json!({"decision": "approve"})));
    }
    let rollouts = format!("/orgs/{}/rollouts", w.org);
    let body = json!({"subject": {"kind": "app", "id": id}, "fromVersion": "1.0.0", "toVersion": "2.0.0", "pilotWorkspaces": [w.eng, w.support]});
    // an org Approver stages rollouts only when the org's publishing policy lets approvers approve org-wide
    assert_eq!(p.post(&rollouts, &sara, body.clone()).0, 403, "approver without the policy");
    p.ok(p.put(&format!("/orgs/{}/policies/publishing", w.org), &w.op, json!({"approverCanApproveOrg": true})));
    p.ok(p.post(&format!("/orgs/{}/policies/publishing/publish", w.org), &w.op, json!({})));
    let rid = p.ok(p.post(&rollouts, &sara, body))["rollout"]["id"].as_str().unwrap().to_string();
    let at = |a: &str| format!("/rollouts/{rid}/{a}");
    p.ok(p.post(&at("checks"), &raj, json!({"workspaceId": w.eng, "ok": true})));
    // a pilot workspace deleted mid-rollout can never report, so it keeps promotion blocked; stop is the way out
    p.ok(p.call("DELETE", &format!("/workspaces/{}", w.support), Some(&w.op), None));
    let refused = p.post(&at("promote"), &sara, json!({}));
    assert_eq!(refused.0, 409);
    assert_eq!(refused.1["error"]["detail"]["waitingOn"], json!([w.support]));
    assert_eq!(p.post(&at("checks"), &raj, json!({"workspaceId": w.support, "ok": true})).0, 404);
    assert_eq!(p.ok(p.post(&at("stop"), &sara, json!({})))["rollout"]["stage"], "stopped");
}

#[test]
fn staged_rollout_requires_the_named_portal_workflow_observation_before_promotion() {
    portal_workflow_rollout(false, false);
}

#[test]
#[ignore = "requires Corepack and Portal JS dependencies"]
fn rendered_portal_workflow_rollout() {
    portal_workflow_rollout(true, false);
}

#[test]
#[ignore = "requires Corepack and Portal JS dependencies"]
fn rendered_catalog_pauses_and_resumes_one_disposable_pilot() {
    let p = start();
    let w = world(&p);
    let (dev, _) = p.join(&w.op, &w.org, "fixture-app-dev@acme.test", "developer", &[&w.eng]);
    let (pilot, _) = p.join(&w.op, &w.org, "fixture-pilot@acme.test", "member", &[&w.eng]);
    let (other, _) = p.join(&w.op, &w.org, "fixture-nonpilot@acme.test", "member", &[&w.support]);
    let app = "dev.fixture.pausablepilot";
    let scope = [("scopeKind", "org"), ("scopeId", w.org.as_str())];
    let upload = |version: &str| p.ok(p.upload(&dev, &package(app, version, &[]), &scope))["listing"]["id"].as_str().unwrap().to_owned();
    let approve = |listing: &str| p.ok(p.post(&format!("/listings/{listing}/decide"), &w.op, json!({"decision":"approve"})));
    approve(&upload("1.0.0"));
    let newer = upload("2.0.0");
    let rollout = p.ok(p.post(&format!("/orgs/{}/rollouts", w.org), &w.op, json!({
        "subject":{"kind":"app","id":app}, "fromVersion":"1.0.0", "toVersion":"2.0.0",
        "pilotWorkspaces":[w.eng],
    })));
    let id = rollout["rollout"]["id"].as_str().unwrap();
    approve(&newer);
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/rollouts-ui.test.ts",
            "-t", "pauses and resumes an exact pilot through real Portal Catalog"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P189_PORTAL", &p.base).env("MINI_P189_ORG", &w.org)
        .env("MINI_P189_MANAGER", &w.op).env("MINI_P189_PILOT", &pilot)
        .env("MINI_P189_OUTSIDE", &other).env("MINI_P189_PILOT_WS", &w.eng)
        .env("MINI_P189_OUTSIDE_WS", &w.support).env("MINI_P189_ROLLOUT", id)
        .env("MINI_P189_APP", app)
        .status().unwrap();
    assert!(status.success());
    let state = p.ok(p.get(&format!("/rollouts/{id}"), &w.op));
    assert_eq!(state["rollout"]["stage"], "pilot");
    assert_eq!(state["rollout"]["history"].as_array().unwrap().len(), 3, "only create, pause and resume");
    assert_eq!(catalog_entry(&p, &pilot, &format!("?workspace={}", w.eng), app).unwrap()["version"], "2.0.0");
    assert_eq!(catalog_entry(&p, &other, &format!("?workspace={}", w.support), app).unwrap()["version"], "1.0.0");
}

#[test]
fn closes_an_exact_reviewed_rollout_attempt_without_changing_the_offer() {
    portal_workflow_rollout(false, true);
}

fn portal_workflow_rollout(render: bool, close_attempts: bool) {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let w = world(&p);
    let (dev, _) = p.join(&w.op, &w.org, "pilot-dev@acme.test", "developer", &[&w.eng]);
    let (pilot, _) = p.join(&w.op, &w.org, "pilot-reviewer@acme.test", "member", &[&w.eng]);
    let (other, _) = p.join(&w.op, &w.org, "not-in-pilot@acme.test", "member", &[&w.support]);
    let id = "dev.fixture.portalpilot";
    let scope = [("scopeKind", "org"), ("scopeId", w.org.as_str())];
    let publish = |version: &str| {
        p.ok(p.upload(&dev, &package(id, version, &[]), &scope))["listing"]["id"].as_str().unwrap().to_owned()
    };
    let approve = |listing: &str| p.ok(p.post(&format!("/listings/{listing}/decide"), &w.op, json!({"decision":"approve"})));
    approve(&publish("1.0.0"));
    let new = publish("2.0.0");
    let requirement = "canvasWorkshopPublicationV1";
    let rollout = p.ok(p.post(&format!("/orgs/{}/rollouts", w.org), &w.op, json!({
        "subject":{"kind":"app","id":id}, "fromVersion":"1.0.0", "toVersion":"2.0.0",
        "pilotWorkspaces":[w.eng], "portalRequirement":requirement,
    })))["rollout"].clone();
    let route = format!("/rollouts/{}", rollout["id"].as_str().unwrap());
    approve(&new);
    let view = |supported: bool| {
        if !render { return; }
        let status = std::process::Command::new("corepack")
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/rollouts-ui.test.ts", "-t", "real Portal workflow"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P89_ROLLOUT_PORTAL", &p.base)
            .env("MINI_P89_ROLLOUT_ORG", &w.org)
            .env("MINI_P89_ROLLOUT_TOKEN", &w.op)
            .env("MINI_P89_ROLLOUT_SUPPORTED", if supported { "1" } else { "0" })
            .status().unwrap();
        assert!(status.success());
    };
    assert_eq!(rollout["portalRequirement"], requirement);
    assert_eq!(rollout["portalWaitingOn"], json!([w.eng]));
    let pilot_view = p.ok(p.get(&route, &pilot));
    assert_eq!(pilot_view["rollout"]["pilots"][0]["canReport"], true);
    let (viewer, viewer_id) = p.join(&w.op, &w.org, "pilot-viewer@acme.test", "member", &[&w.eng]);
    p.ok(p.post(&format!("/workspaces/{}/members", w.eng), &w.op, json!({"userId":viewer_id,"role":"viewer"})));
    assert_eq!(p.ok(p.get(&route, &viewer))["rollout"]["pilots"][0]["canReport"],false);
    let report = |extra: Value, expected: u32| {
        let mut data = json!({"workspaceId":w.eng,"ok":true,"expectedCheckRevision":expected});
        if !extra.is_null() { data["portalObservation"] = extra; }
        p.post(&format!("{route}/checks"), &pilot, data)
    };
    let promote = || p.post(&format!("{route}/promote"), &w.op, json!({}));
    assert_eq!(report(Value::Null, 0).0, 200);
    assert_eq!(promote().1["error"]["detail"]["portalWaitingOn"], json!([w.eng]));
    let older = p.ok(report(json!({"capability":requirement,"status":"unsupported","portalVersion":"0.1.1-beta.1"}), 1));
    assert_eq!(older["rollout"]["readyToPromote"], false);
    assert_eq!(promote().0, 409);
    view(false);
    assert_eq!(report(json!({"capability":"browserPacketRevisionsV1","status":"supported","portalVersion":"0.1.1-beta.2"}), 2).0, 400);
    assert_eq!(p.get(&route, &other).0, 404);
    assert_eq!(p.post(&format!("{route}/checks"), &other, json!({"workspaceId":w.eng,"ok":true,
        "portalObservation":{"capability":requirement,"status":"supported","portalVersion":"0.1.1-beta.2"}})).0, 404);
    let outside = format!("?workspace={}", w.support);
    assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "1.0.0");

    let me = p.ok(p.get("/me", &pilot));
    assert_eq!(me["workshopPublication"], 1);
    assert_eq!(me["rolloutPortalChecks"], 2);
    let observation = json!({"capability":requirement,"status":"supported","portalVersion":"0.1.1-beta.2"});
    let supported = p.ok(report(observation.clone(), 2));
    assert_eq!(supported["rollout"]["readyToPromote"], true);
    assert_eq!(supported["rollout"]["portalWaitingOn"], json!([]));
    view(true);
    let withdrawn = json!({"capability":requirement,"status":"unsupported","portalVersion":"0.1.1-beta.1"});
    assert_eq!(report(withdrawn, 3).0, 200);
    assert_eq!(promote().0, 409, "a pilot withdrew support");
    let delayed = report(observation.clone(), 3);
    assert_eq!(delayed.0, 409, "delayed pass must not replace the newer withdrawal");
    assert_eq!(delayed.1["error"]["detail"]["currentCheckRevision"], 4);
    let missing = p.post(&format!("{route}/checks"), &pilot, json!({"workspaceId":w.eng,"ok":true,
        "portalObservation":observation.clone()}));
    assert_eq!(missing.0, 400, "a check without a basis revision must not restore readiness");
    assert_eq!(promote().1["error"]["detail"]["portalWaitingOn"], json!([w.eng]));
    assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "1.0.0");
    view(false);
    assert_eq!(report(Value::Null, 4).0, 200);
    assert_eq!(promote().0, 409, "a later report without an observation still leaves the pilot waiting");
    assert_eq!(report(observation.clone(), 5).0, 200);
    let previous_review = p.ok(p.get(&route, &w.op))["rollout"]["promotionReview"].as_str().unwrap().to_owned();
    assert!(p.ok(p.get(&route, &pilot))["rollout"]["promotionReview"].is_null());
    assert_eq!(report(observation.clone(), 6).0, 200, "a second passing report needs a new review");
    assert_eq!(p.post(&format!("{route}/promote"), &w.op, json!({"expectedReview":previous_review})).0, 409);
    assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "1.0.0");

    if render {
        let status = std::process::Command::new("corepack")
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/rollouts-ui.test.ts", "-t", "reports an unsupported workflow"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P89_REPORT_PORTAL", &p.base)
            .env("MINI_P89_ROLLOUT_ORG", &w.org)
            .env("MINI_P89_PILOT", &pilot)
            .env("MINI_P89_WORKSPACE", &w.eng)
            .status().unwrap();
        assert!(status.success());
        let checked = p.ok(p.get(&route, &w.op));
        assert_eq!(checked["rollout"]["pilots"][0]["check"]["revision"], 8);
        assert_eq!(checked["rollout"]["pilots"][0]["check"]["portalObservation"]["status"],"unsupported");
        assert_eq!(promote().0, 409);
        assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "1.0.0");
        assert_eq!(report(observation, 8).0, 200);
    }
    assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "1.0.0");
    if render {
        let status = std::process::Command::new("corepack")
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/rollouts-ui.test.ts", "-t", "promotes the reviewed checks"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P89_PROMOTE_PORTAL", &p.base)
            .env("MINI_P89_ROLLOUT_ORG", &w.org)
            .env("MINI_P89_ROLLOUT_TOKEN", &w.op)
            .status().unwrap();
        assert!(status.success());
    } else {
        let manager = p.join(&w.op, &w.org, "other-rollout-manager@acme.test", "admin", &[]).0;
        let expected = p.ok(p.get(&route, &w.op))["rollout"]["promotionReview"].as_str().unwrap().to_owned();
        let receipt = format!("{route}/promotion-receipt?expectedReview={expected}");
        assert_eq!(p.get(&receipt, &w.op).0, 404, "an unrecorded review cannot be inferred");
        if close_attempts {
            let first = "4be6b57e-beb1-4cb7-855e-3754de3dc526";
            let fresh = "2e191f5b-016c-4c94-9d60-cc28b439b124";
            let endpoint = format!("{route}/promotion-attempt");
            let target = |attempt: &str| json!({"attemptId":attempt,"expectedReview":expected,"toVersion":"2.0.0"});
            let read = |attempt: &str| format!("{endpoint}?attemptId={attempt}&expectedReview={expected}&toVersion=2.0.0");
            let send = |attempt: &str| json!({"attemptId":attempt,"expectedReview":expected});
            assert_eq!(p.ok(p.get(&route, &w.op))["rollout"]["promotionAttemptClosureSupported"], true);
            assert!(p.ok(p.get(&route, &pilot))["rollout"].get("promotionAttemptClosureSupported").is_none());
            assert_eq!(p.ok(p.get(&read(first), &w.op))["attempt"]["state"], "unknown");
            assert_eq!(p.get(&read(first), &pilot).0, 404);
            assert_eq!(p.post(&endpoint, &w.op, target(first)).0, 200); // Ignore the close reply.
            assert_eq!(p.ok(p.get(&read(first), &manager))["attempt"]["state"], "unknown");
            drop(p);
            let p = start_at(dir.path(), false, vec![]);
            let closed = p.ok(p.get(&read(first), &w.op));
            assert_eq!(closed["attempt"]["state"], "closed");
            assert_eq!(p.ok(p.post(&endpoint, &w.op, target(first))), closed);
            assert_eq!(p.get(&read(first).replace(&expected, &previous_review), &w.op).0, 404);
            assert_eq!(p.post(&format!("{route}/promote"), &w.op, send(first)).0, 409);
            assert_eq!(p.get(&receipt, &w.op).0, 404);
            assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "1.0.0");

            assert_eq!(p.post(&format!("{route}/promote"), &w.op, send(fresh)).0, 200); // Ignore the promotion reply.
            let recorded = p.ok(p.post(&endpoint, &w.op, target(fresh)));
            assert_eq!(recorded["attempt"]["state"], "recorded");
            assert_eq!(p.ok(p.get(&read(first), &w.op)), closed);
            assert_eq!(p.ok(p.get(&read(fresh), &manager))["attempt"]["state"], "unknown");
            assert_eq!(p.ok(p.get(&receipt, &w.op))["promotionReceipt"]["expectedReview"], expected);
            assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "2.0.0");
            drop(p);
            let p = start_at(dir.path(), false, vec![]);
            assert_eq!(p.ok(p.get(&read(fresh), &w.op)), recorded);
            assert_eq!(p.ok(p.get(&read(first), &w.op)), closed);
            let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
            assert_eq!(db.query_row("SELECT COUNT(*) FROM rollout_reviewed_promotion_receipts", [], |r| r.get::<_,i64>(0)).unwrap(), 1);
            assert_eq!(db.query_row("SELECT COUNT(*) FROM rollout_promotion_attempt_outcomes", [], |r| r.get::<_,i64>(0)).unwrap(), 2);
            return;
        }
        // Lose the response from the exact reviewed write; every later check is only a read.
        assert_eq!(p.post(&format!("{route}/promote"), &w.op, json!({"expectedReview":expected})).0, 200);
        assert_eq!(p.ok(p.get(&route, &manager))["rollout"]["stage"], "broad");
        assert_eq!(p.get(&receipt, &manager).0, 404);
        assert_eq!(p.get(&receipt, &pilot).0, 404);
        assert_eq!(p.get(&format!("{route}/promotion-receipt?expectedReview={previous_review}"), &w.op).0, 404);
        let recovered = p.ok(p.get(&receipt, &w.op));
        assert_eq!(recovered["promotionReceipt"]["toVersion"], "2.0.0");
        assert_eq!(recovered["promotionReceipt"]["expectedReview"], expected);
        assert_eq!(p.ok(p.get(&receipt, &w.op)), recovered);
        assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "2.0.0");
        p.ok(p.post(&format!("{route}/rollback"), &w.op, json!({})));
        drop(p);
        let p = start_at(dir.path(), false, vec![]);
        assert_eq!(p.ok(p.get(&receipt, &w.op)), recovered);
        assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "1.0.0");
        let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
        assert_eq!(db.query_row("SELECT COUNT(*) FROM rollout_reviewed_promotion_receipts", [], |r| r.get::<_,i64>(0)).unwrap(), 1);
        return;
    }
    assert_eq!(catalog_entry(&p, &other, &outside, id).unwrap()["version"], "2.0.0");
}
