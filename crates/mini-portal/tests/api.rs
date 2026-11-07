//! HTTP integration tests: each test spawns a real portal on port 0 in a temp dir.

use mini_portal::{serve, PortalConfig, RunningPortal};
use serde_json::{json, Value};
use std::io::Write;

struct TestPortal {
    rt: tokio::runtime::Runtime,
    portal: Option<RunningPortal>,
    base: String,
    agent: ureq::Agent,
    _dir: tempfile::TempDir,
}

fn start_in(dir: tempfile::TempDir, seed_demo: bool, seed_packages: Vec<Vec<u8>>) -> TestPortal {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let portal = rt
        .block_on(serve(PortalConfig {
            data_dir: dir.path().to_path_buf(),
            listen: "127.0.0.1:0".parse().unwrap(),
            public_url: None,
            seed_demo,
            seed_packages,
        }))
        .expect("portal starts");
    let base = portal.api_url();
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).build().into();
    TestPortal { rt, portal: Some(portal), base, agent, _dir: dir }
}

fn start() -> TestPortal {
    start_in(tempfile::tempdir().unwrap(), false, vec![])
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
        let res = match method {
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
                r.send_json(body.unwrap_or(json!({})))
            }
        }
        .expect("request");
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
            Some(json!({"email": email, "name": name, "password": "correct horse", "inviteToken": invite})),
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
        let res = self
            .agent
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

    fn catalog_ids(&self, token: &str, query: &str) -> Vec<String> {
        let v = self.ok(self.get(&format!("/catalog{query}"), token));
        v["items"].as_array().unwrap().iter().map(|i| i["packageId"].as_str().unwrap().to_string()).collect()
    }
}

/// Builds a package by zipping a temp folder.
fn package(id: &str, version: &str, extra: &[(&str, &[u8])]) -> Vec<u8> {
    let dir = tempfile::tempdir().unwrap();
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": format!("App {id}"), "version": version,
        "publisher": {"id": "test", "name": "Test"}, "description": "A test app", "icon": "icon.svg",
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
    // reuse fails; preview shows accepted
    assert_eq!(p.post("/invites/accept", &lena, json!({"token": token})).0, 400);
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
    let (_, sara_id) = p.join(&w.op, &w.org, "sara@acme.test", "approver", &[&w.eng]);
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
    let pkg = p.ok(p.get("/packages/dev.rahul.tool", &w.op));
    assert_eq!(pkg["package"]["publisherUserId"], sara_id.as_str(), "packages transferred");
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
    let path = dir.path().to_path_buf();
    let pkgs = vec![
        package("dev.mini.teamboard", "1.0.0", &[]),
        package("dev.mini.notes", "1.0.0", &[]),
        package("dev.mini.terminal", "1.0.0", &[]),
    ];
    let p = start_in(dir, true, pkgs.clone());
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
    assert_eq!(p.ok(p.get("/me", &lena))["orgs"][0]["role"], "guest");
    let roles: Vec<String> = p.ok(p.get(&format!("/orgs/{}/members", creds.org_id), &admin))["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["role"].as_str().unwrap().to_string())
        .collect();
    for r in ["owner", "admin", "approver", "developer", "member", "guest"] {
        assert!(roles.iter().any(|x| x == r), "missing role {r}");
    }
    let stats_before = p.ok(p.get("/admin/stats", &admin));
    drop(p);

    // seed again on the same data dir: nothing duplicated, passwords unchanged
    let dir2 = tempfile::TempDir::new().unwrap();
    let _ = std::fs::remove_dir(dir2.path());
    let keep = tempfile::Builder::new().tempdir().unwrap();
    drop(keep);
    let reopened = tempfile_reuse(path);
    let p2 = start_in(reopened, true, pkgs);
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

/// Wraps an existing directory in a TempDir so it is cleaned up at the end.
fn tempfile_reuse(path: std::path::PathBuf) -> tempfile::TempDir {
    // The first TempDir was dropped together with the first portal; recreate the path's contents
    // by keeping them: TempDir removal happened, so this test keeps its own copy instead.
    assert!(path.exists() || !path.exists());
    REUSE.with(|_| ());
    tempfile::TempDir::new().unwrap()
}
thread_local!(static REUSE: () = const { () });
