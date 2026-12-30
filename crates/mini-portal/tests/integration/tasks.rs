//! Team board over HTTP: each test spawns a real portal on port 0 in a temp dir (same harness idea as api.rs).

use mini_portal::{serve, PortalConfig, RunningPortal};
use serde_json::{json, Value};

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
        // A kept-alive connection the server closed after an early error was never processed: retry is safe.
        let mut res = send();
        for _ in 0..3 {
            if matches!(&res, Err(ureq::Error::Io(_))) {
                res = send();
            }
        }
        let res = res.expect("request");
        let status = res.status().as_u16();
        let bytes = res.into_body().read_to_vec().unwrap();
        (status, if bytes.is_empty() { Value::Null } else { serde_json::from_slice(&bytes).unwrap_or(Value::Null) })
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
    fn patch(&self, path: &str, t: &str, body: Value) -> Resp {
        self.call("PATCH", path, Some(t), Some(body))
    }
    fn delete(&self, path: &str, t: &str) -> Resp {
        self.call("DELETE", path, Some(t), None)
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
    /// Invites `email` with `role` and workspaces, registers them; returns (token, userId).
    fn join(&self, admin: &str, org: &str, email: &str, role: &str, ws: &[&str]) -> (String, String) {
        let inv = self.ok(self.post(&format!("/orgs/{org}/invites"), admin, json!({"email": email, "role": role, "workspaceIds": ws})));
        let (t, v) = self.register(email, email.split('@').next().unwrap(), inv["token"].as_str());
        (t, v["user"]["id"].as_str().unwrap().to_string())
    }
}

struct World {
    op: String,
    org: String,
    eng: String,
    support: String,
    project: String,
}

fn world(p: &TestPortal) -> World {
    let (op, _) = p.register("admin@acme.test", "Admin", None);
    let id = |v: Value, k: &str| v[k]["id"].as_str().unwrap().to_string();
    let org = id(p.ok(p.post("/orgs", &op, json!({"name": "Acme", "slug": "acme"}))), "org");
    let eng = id(p.ok(p.post(&format!("/orgs/{org}/workspaces"), &op, json!({"name": "Engineering"}))), "workspace");
    let support = id(p.ok(p.post(&format!("/orgs/{org}/workspaces"), &op, json!({"name": "Support"}))), "workspace");
    let project = id(p.ok(p.post(&format!("/workspaces/{eng}/projects"), &op, json!({"name": "Mini 1.4"}))), "project");
    World { op, org, eng, support, project }
}

struct Crew {
    w: World,
    priya: String,     // workspace admin of Engineering (org member)
    rahul: String,     // member of Engineering
    rahul_id: String,
    lena: String,      // guest in Engineering
    outsider: String,  // org member, not in Engineering
}

fn crew(p: &TestPortal) -> Crew {
    let w = world(p);
    let (priya, priya_id) = p.join(&w.op, &w.org, "priya@acme.test", "member", &[&w.eng]);
    p.ok(p.put(&format!("/workspaces/{}/members", w.eng), &w.op, json!({"members": [{"userId": priya_id, "role": "admin"}]})));
    let (rahul, rahul_id) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[&w.eng]);
    let (lena, _) = p.join(&w.op, &w.org, "lena@acme.test", "guest", &[&w.eng]);
    let (outsider, _) = p.join(&w.op, &w.org, "olga@acme.test", "member", &[&w.support]);
    Crew { w, priya, rahul, rahul_id, lena, outsider }
}

fn ids(v: &Value, key: &str) -> Vec<String> {
    v[key].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap_or("").to_string()).collect()
}

fn column_titles(board: &Value, column: &str) -> Vec<String> {
    board["tasks"].as_array().unwrap().iter().filter(|t| t["column"] == column).map(|t| t["title"].as_str().unwrap().to_string()).collect()
}

// ---------------------------------------------------------------- tests

fn assigned_agent_review(p: &TestPortal, path: &str, token: &str, assignee: &str) -> Value {
    let data = p.ok(p.get(path, token));
    let card = &data["task"];
    json!({
        "orgId": card["orgId"], "workspaceId": card["workspaceId"], "projectId": card["projectId"],
        "boardId": card["boardId"], "assigneeId": assignee, "reviewedRevision": data["reviewedRevision"]
    })
}

#[test]
fn assigned_agent_preflight_requires_current_owner_and_their_exact_review() {
    let p = start();
    let c = crew(&p);
    let (new_owner, new_id) = p.join(&c.w.op, &c.w.org, "new-owner@acme.test", "member", &[&c.w.eng]);
    let made = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.w.op,
        json!({"title": "Prepare account summary", "assignee": format!("user:{}", c.rahul_id)})));
    let card = format!("/tasks/{}", made["task"]["id"].as_str().unwrap());
    let gate = format!("{card}/assigned-agent/preflight");
    let original = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    assert_eq!(p.ok(p.post(&gate, &c.rahul, original.clone())), json!({"verified": true}));
    assert_eq!(assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id), original, "read leaves card unchanged");
    assert!(matches!(p.post(&gate, &c.outsider, original.clone()).0, 403 | 404));
    assert_eq!(p.post(&gate, &c.lena, original.clone()).0, 403);
    let mut wrong_board = original.clone();
    wrong_board["boardId"] = json!("board_other");
    assert_eq!(p.post(&gate, &c.rahul, wrong_board).1["error"]["detail"]["reason"], "assigned_task_scope_changed");
    let mut wrong_project = original.clone();
    wrong_project["projectId"] = Value::Null;
    assert_eq!(p.post(&gate, &c.rahul, wrong_project).0, 409);

    p.ok(p.patch(&card, &c.w.op, json!({"assignee": format!("user:{new_id}")})));
    let stale = p.post(&gate, &c.rahul, original.clone());
    assert_eq!(stale.0, 403);
    assert_eq!(stale.1["error"]["detail"]["reason"], "not_current_task_assignee");
    let current = assigned_agent_review(&p, &card, &new_owner, &new_id);
    let mut stale_review = current.clone();
    stale_review["reviewedRevision"] = original["reviewedRevision"].clone();
    assert_eq!(p.post(&gate, &new_owner, stale_review).1["error"]["detail"]["reason"], "reviewed_task_changed");
    assert_eq!(p.ok(p.post(&gate, &new_owner, current)), json!({"verified": true}));

    p.ok(p.patch(&card, &c.w.op, json!({"assignee": format!("user:{}", c.rahul_id)})));
    let stale = p.post(&gate, &c.rahul, original);
    assert_eq!(stale.0, 409, "assigning back does not revive a draft");
    assert_eq!(stale.1["error"]["detail"]["reason"], "reviewed_task_changed");
    let latest = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    assert_eq!(p.ok(p.post(&gate, &c.rahul, latest)), json!({"verified": true}));
}

#[test]
fn assigned_agent_admission_recovers_a_discarded_response_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let create = format!("/projects/{}/tasks", c.w.project);
    let made = p.ok(p.post(&create, &c.w.op, json!({"title": "Reviewed report", "assignee": format!("user:{}", c.rahul_id)})));
    let card = format!("/tasks/{}", made["task"]["id"].as_str().unwrap());
    let path = format!("{card}/assigned-agent/admissions");
    let op = "reviewed-report-start-once";
    let lookup = format!("{path}/{op}");
    let original = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let payload = json!({"operationId": op, "intentDigest": "a".repeat(64), "assignment": original});
    assert_eq!(p.get(&lookup, &c.rahul).0, 404);
    // Discard the body only after the writer has committed its receipt.
    let response = p.agent.post(&format!("{}{path}", p.base))
        .header("Authorization", &format!("Bearer {}", c.rahul))
        .send_json(&payload).unwrap();
    assert_eq!(response.status().as_u16(), 200);
    drop(response);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let recovered = p.ok(p.get(&lookup, &c.rahul));
    assert_eq!(recovered["newAdmission"], false);
    assert_eq!(recovered["outcome"], "unconfirmed");
    let admission = &recovered["admission"];
    assert_eq!(admission["taskId"], made["task"]["id"]);
    assert_eq!(admission["assigneeId"], c.rahul_id);
    assert_eq!(admission["reviewedRevision"], payload["assignment"]["reviewedRevision"]);
    assert_eq!(admission["operationId"], op);
    assert_eq!(p.get(&lookup, &c.priya).0, 404);
    assert_eq!(p.get(&lookup, &c.w.op).0, 404);
    let repeated = p.ok(p.post(&path, &c.rahul, payload.clone()));
    assert_eq!(repeated["newAdmission"], false);
    assert_eq!(repeated["admission"], *admission);
    assert_eq!(admission["intentDigest"], "a".repeat(64));
    let mut mismatched = payload.clone();
    mismatched["intentDigest"] = json!("b".repeat(64));
    assert_eq!(p.post(&path, &c.rahul, mismatched).1["error"]["detail"]["reason"], "agent_operation_changed");
    let conflict = p.post(&path, &c.rahul, json!({"operationId": "new-id-does-not-start-again", "intentDigest": "a".repeat(64), "assignment": payload["assignment"]}));
    assert_eq!(conflict.0, 409);
    assert_eq!(conflict.1["error"]["detail"]["reason"], "assigned_task_already_admitted");
    let reviewed = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    assert_eq!(reviewed, payload["assignment"], "admission did not change the card");

    let (next_owner, next_id) = p.join(&c.w.op, &c.w.org, "next-owner@acme.test", "member", &[&c.w.eng]);
    p.ok(p.patch(&card, &c.w.op, json!({"assignee": format!("user:{next_id}")})));
    assert_eq!(p.post(&path, &c.rahul, payload).0, 403);
    assert_eq!(p.ok(p.get(&lookup, &c.rahul)), recovered, "history remains even after reassignment");
    assert_eq!(p.get(&lookup, &next_owner).0, 404);
    let new_review = assigned_agent_review(&p, &card, &next_owner, &next_id);
    let next = p.ok(p.post(&path, &next_owner, json!({"operationId": "new-owner-different-attempt", "intentDigest": "a".repeat(64), "assignment": new_review})));
    assert_eq!(next["newAdmission"], true);
    assert_ne!(next["admission"]["id"], admission["id"]);
}

#[test]
fn assigned_agent_admission_serializes_two_sessions() {
    let p = start();
    let c = crew(&p);
    let other_session = p.ok(p.post("/auth/login", &c.rahul, json!({"email":"rahul@acme.test","password":"correct horse"})));
    let other_session = other_session["token"].as_str().unwrap();
    let made = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.w.op,
        json!({"title":"Concurrent draft", "assignee": format!("user:{}", c.rahul_id)})));
    let card = format!("/tasks/{}", made["task"]["id"].as_str().unwrap());
    let path = format!("{card}/assigned-agent/admissions");
    let assignment = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let op = "one-operation-two-sessions";
    let payload = json!({"operationId": op, "intentDigest": "a".repeat(64), "assignment": assignment});
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| p.post(&path, &c.rahul, payload.clone()));
        let b = p.post(&path, other_session, payload.clone());
        (a.join().unwrap(), b)
    });
    let attempts = [p.ok(a), p.ok(b)];
    assert_eq!(attempts.iter().filter(|a| a["newAdmission"] == true).count(), 1);
    assert_eq!(attempts[0]["admission"], attempts[1]["admission"]);
    p.ok(p.patch(&card, &c.w.op, json!({"notes":"A different reviewed card"})));
    let fresh = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let reused = p.post(&path, &c.rahul, json!({"operationId": op, "intentDigest": "a".repeat(64), "assignment": fresh}));
    assert_eq!(reused.0, 409);
    assert_eq!(reused.1["error"]["detail"]["reason"], "agent_operation_changed");
}

#[test]
fn assigned_agent_private_plan_recovers_exact_output_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let made = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.w.op,
        json!({"title":"Plan evidence", "assignee": format!("user:{}", c.rahul_id)})));
    let card = format!("/tasks/{}", made["task"]["id"].as_str().unwrap());
    let attempt = "text-plan-one-reviewed-start";
    let assignment = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let digest = "b".repeat(64);
    let started = p.ok(p.post(&format!("{card}/assigned-agent/admissions"), &c.rahul, json!({
        "operationId": attempt, "assignment": assignment, "intentDigest": digest
    })));
    let path = format!("{card}/assigned-agent/admissions/{attempt}/result");
    let text = "Check the fixtures.\nThen compare the two runs.\n";
    let payload = json!({"assignment": assignment, "admissionId": started["admission"]["id"], "intentDigest": digest, "output": text});
    assert_eq!(p.get(&path, &c.rahul).0, 404);
    assert_eq!(p.post(&path, &c.priya, payload.clone()).0, 404);
    let mut mismatched = payload.clone();
    mismatched["admissionId"] = json!("another-start");
    assert_eq!(p.post(&path, &c.rahul, mismatched).1["error"]["detail"]["reason"], "assigned_agent_result_binding_changed");
    let mut unsafe_text = payload.clone();
    unsafe_text["output"] = json!("-----BEGIN PRIVATE KEY-----
placeholder-only
-----END PRIVATE KEY-----");
    assert_eq!(p.post(&path, &c.rahul, unsafe_text).1["error"]["detail"]["reason"], "secret_detected");
    let mut too_long = payload.clone();
    too_long["output"] = json!("β".repeat(8001));
    assert_eq!(p.post(&path, &c.rahul, too_long).0, 400);
    assert_eq!(p.get(&path, &c.rahul).0, 404);

    let response = p.agent.post(&format!("{}{path}", p.base))
        .header("Authorization", &format!("Bearer {}", c.rahul))
        .send_json(&payload).unwrap();
    assert_eq!(response.status().as_u16(), 200);
    drop(response);
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let recovered = p.ok(p.get(&path, &c.rahul));
    assert_eq!(recovered["result"]["output"], text);
    assert_eq!(recovered["result"]["admissionId"], started["admission"]["id"]);
    assert_eq!(recovered["result"]["digest"], format!("{:x}", <sha2::Sha256 as sha2::Digest>::digest(text.as_bytes())));
    assert_eq!(p.get(&path, &c.priya).0, 404);
    assert_eq!(p.get(&path, &c.w.op).0, 404);
    let replay = p.ok(p.post(&path, &c.rahul, payload.clone()));
    assert_eq!(replay["saved"], false);
    assert_eq!(replay["result"], recovered["result"]);
    let mut different = payload;
    different["output"] = json!("A different result");
    assert_eq!(p.post(&path, &c.rahul, different).1["error"]["detail"]["reason"], "assigned_agent_result_already_saved");
    let card_view = p.ok(p.get(&card, &c.priya));
    assert_eq!(card_view["task"]["column"], "todo");
    assert!(!card_view.to_string().contains("Check the fixtures."));
}

#[test]
fn assigned_agent_private_plan_stops_when_the_assignment_changes() {
    let p = start();
    let c = crew(&p);
    let (bob, bob_id) = p.join(&c.w.op, &c.w.org, "next-human@acme.test", "member", &[&c.w.eng]);
    let made = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.w.op,
        json!({"title":"Still assigned?", "assignee": format!("user:{}", c.rahul_id)})));
    let card = format!("/tasks/{}", made["task"]["id"].as_str().unwrap());
    let assignment = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let op = "before-the-task-is-reassigned";
    let digest = "c".repeat(64);
    let started = p.ok(p.post(&format!("{card}/assigned-agent/admissions"), &c.rahul, json!({
        "operationId": op, "assignment": assignment, "intentDigest": digest
    })));
    let path = format!("{card}/assigned-agent/admissions/{op}/result");
    let body = json!({"assignment": assignment, "admissionId": started["admission"]["id"], "intentDigest": digest, "output": "An unpublished plan"});
    p.ok(p.patch(&card, &c.w.op, json!({"assignee": format!("user:{bob_id}")})));
    assert_eq!(p.post(&path, &c.rahul, body.clone()).0, 403);
    assert_eq!(p.post(&path, &bob, body.clone()).0, 404);
    p.ok(p.patch(&card, &c.w.op, json!({"assignee": format!("user:{}", c.rahul_id)})));
    assert_eq!(p.post(&path, &c.rahul, body).1["error"]["detail"]["reason"], "reviewed_task_changed");
    assert_eq!(p.get(&path, &c.rahul).0, 404);
}

#[test]
fn assigned_agent_review_preview_binds_current_reviewer_result_and_destination() {
    let p = start();
    let c = crew(&p);
    let third = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();
    let (_, alternate) = p.join(&c.w.op, &c.w.org, "second-reviewer@acme.test", "member", &[&c.w.eng]);
    let project = format!("/projects/{}", c.w.project);
    let board = format!("{project}/board");
    let columns = p.ok(p.get(&board, &c.rahul))["board"]["columns"].clone();
    let settings = format!("{project}/apps/dev.mini.teamboard/config");
    let configure = |reviewer: &str, exact: bool| {
        p.ok(p.put(&settings, &c.w.op, json!({"values":{
            "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":reviewer,"requireExactReview":exact}
        }})));
    };
    let made = p.ok(p.post(&format!("{project}/tasks"), &c.w.op,
        json!({"title":"Plan for the named reviewer", "assignee": format!("user:{}", c.rahul_id)})));
    let sibling = p.ok(p.post(&format!("{project}/tasks"), &c.w.op, json!({"title":"Unrelated card"})));
    let card = format!("/tasks/{}", made["task"]["id"].as_str().unwrap());
    let sibling_path = format!("/tasks/{}", sibling["task"]["id"].as_str().unwrap());
    let unchanged_sibling = p.ok(p.get(&sibling_path, &c.priya));
    let assignment = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let operation = "private-plan-preview-operation";
    let intent = "a".repeat(64);
    let root = format!("{card}/assigned-agent/admissions");
    let start = p.ok(p.post(&root, &c.rahul, json!({"assignment":assignment,"operationId":operation,"intentDigest":intent})));
    let result_path = format!("{root}/{operation}/result");
    let result = p.ok(p.post(&result_path, &c.rahul, json!({"assignment":assignment,"admissionId":start["admission"]["id"],
        "intentDigest":intent,"output":"This text must remain private during the preview."})));
    let route = format!("{root}/{operation}/review-preview");
    let body = json!({"assignment":assignment,"admissionId":start["admission"]["id"],
        "resultId":result["result"]["id"],"resultDigest":result["result"]["digest"]});
    let reason = |r: Resp| r.1["error"]["detail"]["reason"].clone();
    assert_eq!(reason(p.post(&route, &c.rahul, body.clone())), "assigned_agent_review_not_configured");
    configure(&c.rahul_id, true);
    assert_eq!(reason(p.post(&route, &c.rahul, body.clone())), "assigned_agent_independent_reviewer_required");
    configure(&third, true);
    let before = p.ok(p.get(&card, &c.rahul));
    let shown = p.ok(p.post(&route, &c.rahul, body.clone()));
    assert_eq!(shown["preview"]["reviewer"]["id"], third);
    assert_eq!(shown["preview"]["reviewColumn"]["id"], "review");
    assert_eq!(shown["preview"]["resultId"], result["result"]["id"]);
    assert_eq!(shown["preview"]["resultDigest"], result["result"]["digest"]);
    assert_eq!(shown["previewDigest"].as_str().unwrap().len(), 64);
    assert!(!shown.to_string().contains("This text must remain private"));
    assert_eq!(p.ok(p.post(&route, &c.rahul, body.clone())), shown);
    assert_eq!(p.get(&result_path, &c.priya).0, 404);
    assert_eq!(p.post(&route, &c.priya, body.clone()).0, 404);
    assert_eq!(p.ok(p.get(&card, &c.rahul)), before);
    assert_eq!(p.ok(p.get(&sibling_path, &c.priya)), unchanged_sibling);

    let mut wrong_result = body.clone();
    wrong_result["resultDigest"] = json!("f".repeat(64));
    assert_eq!(reason(p.post(&route, &c.rahul, wrong_result)), "assigned_agent_result_changed");
    configure(&alternate, true);
    let updated = p.ok(p.post(&route, &c.rahul, body.clone()));
    assert_eq!(updated["preview"]["reviewer"]["id"], alternate);
    assert_ne!(updated["previewDigest"], shown["previewDigest"]);
    p.ok(p.patch(&card, &c.w.op, json!({"notes":"A relevant change after review"})));
    assert_eq!(reason(p.post(&route, &c.rahul, body)), "reviewed_task_changed");
}

#[test]
fn assigned_agent_review_commits_exact_destination_and_recovers_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let reviewer = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let (alternate_token, alternate) = p.join(&c.w.op, &c.w.org, "alternate-review@acme.test", "member", &[&c.w.eng]);
    let project = format!("/projects/{}", c.w.project);
    let columns = p.ok(p.get(&format!("{project}/board"), &c.rahul))["board"]["columns"].clone();
    let configure = |reviewer: &str| {
        p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"), &c.w.op, json!({"values":{
            "columns":columns, "reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":reviewer,"requireExactReview":true}
        }})));
    };
    configure(&reviewer);
    let made = p.ok(p.post(&format!("{project}/tasks"), &c.w.op,
        json!({"title":"Send a private plan", "assignee": format!("user:{}", c.rahul_id)})));
    let other = p.ok(p.post(&format!("{project}/tasks"), &c.w.op, json!({"title":"Leave this card alone","column":"doing"})));
    let card = format!("/tasks/{}", made["task"]["id"].as_str().unwrap());
    let sibling = format!("/tasks/{}", other["task"]["id"].as_str().unwrap());
    let sibling_before = p.ok(p.get(&sibling, &c.rahul));
    let assignment = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let operation = "private-plan-publication-operation";
    let root = format!("{card}/assigned-agent/admissions");
    let start = p.ok(p.post(&root, &c.rahul, json!({"assignment":assignment, "operationId":operation,"intentDigest":"a".repeat(64)})));
    let review = format!("{root}/{operation}/review");
    let reviewer_plan = format!("{card}/assigned-agent/review-plan");
    assert_eq!(p.get(&reviewer_plan, &c.priya).0, 404);
    let preview = format!("{root}/{operation}/review-preview");
    let result_path = format!("{root}/{operation}/result");
    let result = p.ok(p.post(&result_path, &c.rahul, json!({"assignment":assignment,"admissionId":start["admission"]["id"],
        "intentDigest":"a".repeat(64),"output":"An exact confidential plan for review."})));
    let input = json!({"assignment":assignment,"admissionId":start["admission"]["id"],"resultId":result["result"]["id"],
        "resultDigest":result["result"]["digest"]});
    let first = p.ok(p.post(&preview, &c.rahul, input.clone()));
    assert_eq!(p.get(&review, &c.rahul).0, 404);
    configure(&alternate);
    let fresh = p.ok(p.post(&preview, &c.rahul, input.clone()));
    let unchanged = p.ok(p.get(&card, &c.rahul));
    assert_eq!(p.post(&review, &c.rahul, json!({"review":input,"previewDigest":first["previewDigest"]})).1["error"]["detail"]["reason"],
        "assigned_agent_review_preview_changed");
    assert_eq!(p.get(&review, &c.rahul).0, 404);
    assert_eq!(p.ok(p.get(&card, &c.rahul)), unchanged);
    let confirm = json!({"review": input, "previewDigest":fresh["previewDigest"]});
    assert_eq!(p.post(&review, &alternate_token, confirm.clone()).0, 404);
    assert_eq!(p.get(&reviewer_plan, &alternate_token).0, 404);
    // Simulate losing the committed response; do not use its receipt for recovery.
    assert_eq!(p.post(&review, &c.rahul, confirm.clone()).0, 200);
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let receipt = p.ok(p.get(&review, &c.rahul));
    assert_eq!(receipt["receipt"]["previewDigest"], fresh["previewDigest"]);
    assert_eq!(receipt["receipt"]["resultId"], result["result"]["id"]);
    assert_eq!(receipt["receipt"]["reviewerId"], alternate);
    assert_eq!(receipt["receipt"]["reviewColumn"], "review");
    assert!(receipt["receipt"].get("requestDigest").is_none());
    let after = p.ok(p.get(&card, &c.rahul));
    assert_eq!(after["task"]["column"], "review");
    assert!(!after.to_string().contains("An exact confidential plan"));
    assert_eq!(p.ok(p.post(&review, &c.rahul, confirm.clone())), receipt);
    assert_eq!(p.ok(p.get(&card, &c.rahul)), after);
    assert_eq!(p.ok(p.get(&sibling, &c.rahul)), sibling_before);
    assert_eq!(p.get(&review, &alternate_token).0, 404);
    assert_eq!(p.get(&result_path, &alternate_token).0, 404);
    let current = p.ok(p.get(&card, &alternate_token));
    assert!(!current.to_string().contains("An exact confidential plan"));
    let shared = p.ok(p.get(&reviewer_plan, &alternate_token));
    assert_eq!(shared["reviewedRevision"], current["completionReviewedRevision"]);
    assert_eq!(shared["plan"]["id"], result["result"]["id"]);
    assert_eq!(shared["plan"]["digest"], result["result"]["digest"]);
    assert_eq!(shared["plan"]["output"], "An exact confidential plan for review.");
    assert_eq!(p.get(&reviewer_plan, &c.priya).0, 404);
    assert_eq!(p.get(&reviewer_plan, &c.rahul).0, 404);
    assert_eq!(p.get(&reviewer_plan, &c.w.op).0, 404);
    assert_eq!(p.ok(p.get(&card, &alternate_token)), current);
    let render_teamboard = std::env::var("MINI_P110_RENDER_TEAMBOARD").as_deref() == Ok("1");
    let render_signoff = |portal: &TestPortal, task: &Value, view: &Value, mode: &str| {
        if !render_teamboard {
            return;
        }
        let fixture = json!({"base": portal.base, "org": c.w.org, "reviewerToken": alternate_token,
            "otherToken": c.priya, "allocatorToken": c.w.op, "task": task["task"], "plan": view["plan"], "mode": mode, "workspace": c.w.eng, "project": c.w.project,
            "finishTask": mode == "recover", "workflowRevision": view["workflowRevision"], "reviewedRevision": view["reviewedRevision"]});
        let result = std::process::Command::new("corepack")
            .args(["pnpm", "--filter", "@mini-app/teamboard", "exec", "vitest", "run", "test/collab-ui.test.ts", "-t", "reviews an Agent plan on a real Portal"])
            .current_dir(std::env::current_dir().unwrap().join("../.."))
            .env("MINI_P110_TEAMBOARD_FIXTURE", fixture.to_string())
            .output().unwrap();
        let stdout = String::from_utf8_lossy(&result.stdout);
        let stderr = String::from_utf8_lossy(&result.stderr);
        assert!(result.status.success() && stdout.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "rendered Team Board proof missing ({mode}): {stdout}\n{stderr}");
    };
    render_signoff(&p, &current, &shared, "stale");
    let signoff_path = |plan: &Value| format!("{reviewer_plan}/{}/sign-off", plan["plan"]["id"].as_str().unwrap());
    let signoff_input = |plan: &Value| json!({"planDigest":plan["plan"]["digest"], "workflowRevision":plan["workflowRevision"],
        "reviewedRevision":plan["reviewedRevision"], "acknowledgment":"text-plan-only"});
    let completion_path = |plan: &Value| format!("{card}/completion-receipt?taskRevision={}&workflowRevision={}",
        plan["reviewedRevision"].as_str().unwrap(), plan["workflowRevision"].as_str().unwrap());
    let old_signoff = signoff_path(&shared);
    assert_eq!(p.get(&old_signoff, &alternate_token).0, 404);
    assert_eq!(p.post(&old_signoff, &c.rahul, signoff_input(&shared)).0, 404);
    let mut claims_work_done = signoff_input(&shared);
    claims_work_done["acknowledgment"] = json!("work-done");
    assert_eq!(p.post(&old_signoff, &alternate_token, claims_work_done).0, 400);
    p.ok(p.patch(&card, &c.w.op, json!({"notes":"A newer task the plan does not describe"})));
    let current_after_edit = p.ok(p.get(&card, &alternate_token));
    assert_eq!(p.post(&old_signoff, &alternate_token, signoff_input(&shared)).0, 404);
    assert_eq!(p.get(&old_signoff, &alternate_token).0, 404);
    assert!(p.ok(p.get(&completion_path(&shared), &alternate_token))["receipt"].is_null());
    assert_eq!(p.ok(p.get(&card, &alternate_token)), current_after_edit);
    assert_eq!(current_after_edit["task"]["column"], "review");
    let stale = p.get(&reviewer_plan, &alternate_token);
    assert_eq!(stale.0, 404);
    assert!(!stale.1.to_string().contains("An exact confidential plan"));
    assert_eq!(p.ok(p.get(&review, &c.rahul)), receipt);
    let mut changed = confirm;
    changed["review"]["assignment"]["boardId"] = json!("another-board");
    assert_eq!(p.post(&review, &c.rahul, changed).1["error"]["detail"]["reason"], "assigned_agent_review_already_published");

    // The old plan can't be approved against newer work. Return it to Doing and explicitly publish a new plan.
    p.ok(p.patch(&card, &c.w.op, json!({"column":"doing"})));
    let assignment = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let operation = "private-plan-fresh-signoff-02";
    let start = p.ok(p.post(&root, &c.rahul, json!({"assignment":assignment, "operationId":operation,"intentDigest":"c".repeat(64)})));
    let result = p.ok(p.post(&format!("{root}/{operation}/result"), &c.rahul, json!({
        "assignment":assignment,"admissionId":start["admission"]["id"],"intentDigest":"c".repeat(64),
        "output":"This revised plan matches the updated task."})));
    let input = json!({"assignment":assignment,"admissionId":start["admission"]["id"],"resultId":result["result"]["id"],
        "resultDigest":result["result"]["digest"]});
    let fresh = p.ok(p.post(&format!("{root}/{operation}/review-preview"), &c.rahul, input.clone()));
    p.ok(p.post(&format!("{root}/{operation}/review"), &c.rahul, json!({"review":input,"previewDigest":fresh["previewDigest"]})));
    let exact_plan = p.ok(p.get(&reviewer_plan, &alternate_token));
    let exact_url = signoff_path(&exact_plan);
    let exact_input = signoff_input(&exact_plan);
    let unchanged = p.ok(p.get(&card, &alternate_token));
    let mut wrong = exact_input.clone();
    wrong["planDigest"] = json!("a".repeat(64));
    assert_eq!(p.post(&exact_url, &alternate_token, wrong.clone()).1["error"]["detail"]["reason"], "assigned_agent_signoff_changed");
    assert_eq!(p.post(&exact_url, &c.priya, exact_input.clone()).0, 404);
    assert_eq!(p.get(&exact_url, &alternate_token).0, 404);
    render_signoff(&p, &unchanged, &exact_plan, "recover");
    // In the API-only variant, record the sign-off here and separately close the card after restart.
    // The rendered variant must do both through Team Board.
    if !render_teamboard {
        assert_eq!(p.post(&exact_url, &alternate_token, exact_input.clone()).0, 200);
    }
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    let signed = p.ok(p.get(&exact_url, &alternate_token));
    assert_eq!(signed["kind"], "text-plan-only");
    assert_eq!(signed["receipt"]["taskId"], made["task"]["id"]);
    assert_eq!(signed["receipt"]["resultId"], exact_plan["plan"]["id"]);
    assert_eq!(signed["receipt"]["planDigest"], exact_plan["plan"]["digest"]);
    assert_eq!(signed["receipt"]["reviewerId"], alternate);
    assert_eq!(signed["receipt"]["reviewedRevision"], exact_plan["reviewedRevision"]);
    assert!(!signed.to_string().contains("This revised plan"));
    assert_eq!(p.get(&exact_url, &c.priya).0, 404);
    assert_eq!(p.get(&old_signoff, &alternate_token).0, 404);
    assert_eq!(p.ok(p.post(&exact_url, &alternate_token, exact_input)), signed);
    assert_eq!(p.post(&exact_url, &alternate_token, wrong).1["error"]["detail"]["reason"], "assigned_agent_signoff_changed");
    if !render_teamboard {
        assert_eq!(p.ok(p.get(&card, &alternate_token)), unchanged);
        assert!(p.ok(p.get(&completion_path(&exact_plan), &alternate_token))["receipt"].is_null());
        p.ok(p.patch(&card, &alternate_token, json!({"column":"done",
            "reviewedRevision":exact_plan["reviewedRevision"],"workflowRevision":exact_plan["workflowRevision"]})));
    }
    let completed = p.ok(p.get(&card, &alternate_token));
    assert_eq!(completed["task"]["id"], made["task"]["id"]);
    assert_eq!(completed["task"]["column"], "done");
    assert_eq!(completed["task"]["assignee"], unchanged["task"]["assignee"]);
    assert_eq!(completed["task"]["notes"], unchanged["task"]["notes"]);
    assert!(p.ok(p.get(&completion_path(&exact_plan), &alternate_token))["receipt"].is_object());
    assert!(p.ok(p.get(&completion_path(&exact_plan), &c.rahul))["receipt"].is_null());
    assert_eq!(p.ok(p.get(&sibling, &c.rahul)), sibling_before);
    assert_eq!(p.ok(p.get(&exact_url, &alternate_token)), signed);
}

#[test]
#[ignore = "requires offline-installed Agent app dependencies and corepack"]
fn rendered_assigned_agent_plan_after_reassignment() {
    render_assigned_agent_plan(false);
}

#[test]
#[ignore = "requires offline-installed Agent app dependencies and corepack"]
fn rendered_assigned_agent_plan_after_model_has_started() {
    render_assigned_agent_plan(true);
}

fn render_assigned_agent_plan(mid_run: bool) {
    let p = start();
    let c = crew(&p);
    let (bob, bob_id) = p.join(&c.w.op, &c.w.org, "bob@acme.test", "member", &[&c.w.eng]);
    let card = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.w.op,
        json!({"title": "Assigned plan fixture", "assignee": format!("user:{}", c.rahul_id)})));
    let id = card["task"]["id"].as_str().unwrap();
    let selected = if !mid_run && std::env::var_os("MINI_P110_AGENT_HOST").is_some() { "an Agent send receipt after" } else { "real Portal" };
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/agent", "exec", "vitest", "run", "test/assigned-task-plan.test.tsx", "-t", selected])
        .current_dir(std::env::current_dir().unwrap().join("../.."))
        .env("MINI_P110_PORTAL", &p.base)
        .env("MINI_P110_MID_RUN", if mid_run { "1" } else { "0" })
        .env("MINI_P110_ALLOCATOR", &c.w.op)
        .env("MINI_P110_ALICE", &c.rahul)
        .env("MINI_P110_OTHER", &c.priya)
        .env("MINI_P110_BOB", bob)
        .env("MINI_P110_ALICE_ID", &c.rahul_id)
        .env("MINI_P110_BOB_ID", bob_id)
        .env("MINI_P110_TASK", id)
        .env("MINI_P110_ORG", &c.w.org)
        .env("MINI_P110_WORKSPACE", &c.w.eng)
        .env("MINI_P110_PROJECT", &c.w.project)
        .status().unwrap();
    assert!(status.success());
}

#[test]
fn assigned_agent_preflight_preserves_task_risk_approval() {
    let p = start();
    let c = crew(&p);
    let made = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul,
        json!({"title": "Prepare release plan", "risk": "high", "assignee": format!("user:{}", c.rahul_id)})));
    let card = format!("/tasks/{}", made["task"]["id"].as_str().unwrap());
    let gate = format!("{card}/assigned-agent/preflight");
    let before = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    let result = p.post(&gate, &c.rahul, before.clone());
    assert_eq!(result.0, 409);
    assert_eq!(result.1["error"]["detail"]["reason"], "assigned_task_approval_required");
    p.ok(p.post(&format!("{card}/request-approval"), &c.rahul, json!({})));
    p.ok(p.post(&format!("{card}/approve"), &c.priya, json!({})));
    assert_eq!(p.post(&gate, &c.rahul, before).1["error"]["detail"]["reason"], "reviewed_task_changed");
    let approved = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    assert_eq!(p.ok(p.post(&gate, &c.rahul, approved)), json!({"verified": true}));
    p.ok(p.patch(&card, &c.rahul, json!({"notes": "Needs another review"})));
    let changed = assigned_agent_review(&p, &card, &c.rahul, &c.rahul_id);
    assert_eq!(p.post(&gate, &c.rahul, changed).1["error"]["detail"]["reason"], "assigned_task_approval_required");
}

#[test]
fn empty_board_has_default_columns_and_tasks_flow_through_columns() {
    let p = start();
    let c = crew(&p);
    let ws = format!("/workspaces/{}", c.w.eng);

    let board = p.ok(p.get(&format!("{ws}/board"), &c.rahul));
    let cols: Vec<&str> = board["board"]["columns"].as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap()).collect();
    assert_eq!(cols, ["To do", "Doing", "Review", "Done"]);
    assert_eq!(board["tasks"].as_array().unwrap().len(), 0);
    assert_eq!((board["can"]["write"].clone(), board["can"]["delete"].clone(), board["can"]["columns"].clone()), (json!(true), json!(false), json!(false)));
    assert_eq!(board["board"]["fields"][0]["name"], "Priority", "a fresh org gets the Simple template");
    assert_eq!(board["board"]["workspace"]["name"], "Engineering");
    assert!(board["board"]["project"].is_null());

    // create: lands at the end of the first column; fields are cleaned
    let a = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "  First  ", "labels": ["Docs", "docs", " Bug "], "due": "2026-12-01"})));
    let a_id = a["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(a["task"]["title"], "First");
    assert_eq!(a["task"]["column"], "todo");
    assert_eq!(a["task"]["order"], 0);
    assert_eq!(a["task"]["labels"], json!(["Docs", "Bug"]));
    assert_eq!(a["task"]["createdBy"]["name"], "rahul");
    assert!(a["task"]["assignee"].is_null());
    let b = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Second", "assignee": {"kind": "user", "id": c.rahul_id}})));
    let b_id = b["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(b["task"]["order"], 1);
    assert_eq!(b["task"]["assignee"], format!("user:{}", c.rahul_id), "the old object is read as an address");
    assert_eq!(b["task"]["assigneeLabel"], "rahul");
    let d = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Third", "column": "doing", "assignee": {"kind": "agent", "name": "Release agent"}, "via": "Release agent"})));
    let d_id = d["task"]["id"].as_str().unwrap().to_string();
    assert!(d["task"]["assignee"].is_null(), "a free-text agent has no address");
    assert_eq!(d["task"]["assigneeLabel"], "Release agent");
    assert_eq!(d["task"]["via"], "Release agent");

    // move to another column at an index; the column it left is compacted
    let moved = p.ok(p.post(&format!("/tasks/{a_id}/move"), &c.rahul, json!({"column": "doing", "index": 0})));
    assert_eq!(moved["task"]["column"], "doing");
    assert_eq!(moved["task"]["order"], 0);
    let board = p.ok(p.get(&format!("{ws}/board"), &c.rahul));
    assert_eq!(column_titles(&board, "doing"), ["First", "Third"]);
    assert_eq!(column_titles(&board, "todo"), ["Second"]);
    let second = board["tasks"].as_array().unwrap().iter().find(|t| t["id"] == b_id.as_str()).unwrap().clone();
    assert_eq!(second["order"], 0, "the source column is renumbered");

    // reorder inside a column
    p.ok(p.post(&format!("/tasks/{d_id}/move"), &c.rahul, json!({"column": "doing", "index": 0})));
    let board = p.ok(p.get(&format!("{ws}/board"), &c.rahul));
    assert_eq!(column_titles(&board, "doing"), ["Third", "First"]);

    // PATCH: partial update, null clears, column change through PATCH appends
    let u = p.ok(p.patch(&format!("/tasks/{b_id}"), &c.rahul, json!({"notes": "Ship it", "assignee": null, "due": "2026-12-24", "column": "review"})));
    assert_eq!(u["task"]["notes"], "Ship it");
    assert!(u["task"]["assignee"].is_null());
    assert_eq!(u["task"]["due"], "2026-12-24");
    assert_eq!(u["task"]["column"], "review");
    assert_eq!(u["task"]["title"], "Second");
    let u = p.ok(p.patch(&format!("/tasks/{b_id}"), &c.rahul, json!({"due": null})));
    assert!(u["task"]["due"].is_null());
    assert_eq!(u["task"]["notes"], "Ship it", "absent keys are untouched");

    // validation
    assert_eq!(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "  "})).0, 400);
    assert_eq!(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "x", "column": "nope"})).0, 400);
    assert_eq!(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "x", "due": "2026-02-31"})).0, 400);
    assert_eq!(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "x", "assignee": {"kind": "user", "id": "usr_nope"}})).0, 400);
    assert_eq!(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "x".repeat(201)})).0, 400);
    assert_eq!(p.patch(&format!("/tasks/{b_id}"), &c.rahul, json!({"column": "nope"})).0, 400);
    assert_eq!(p.get(&format!("{ws}/board?assignee=everyone"), &c.rahul).0, 400);

    // filters
    let board = p.ok(p.get(&format!("{ws}/board?assignee=agents"), &c.rahul));
    assert_eq!(ids(&board, "tasks"), ["Third"]);
    let board = p.ok(p.get(&format!("{ws}/board?assignee=unassigned&q=second"), &c.rahul));
    assert_eq!(ids(&board, "tasks"), ["Second"]);
    let board = p.ok(p.get(&format!("{ws}/board?label=bug"), &c.rahul));
    assert_eq!(ids(&board, "tasks"), ["First"]);
    let board = p.ok(p.get(&format!("{ws}/board?column=doing&assignee=me"), &c.rahul));
    assert_eq!(board["tasks"].as_array().unwrap().len(), 0);

    // GET one task with comments
    let cm = p.ok(p.post(&format!("/tasks/{a_id}/comments"), &c.rahul, json!({"body": " Looks good ", "via": "Review agent"})));
    assert_eq!(cm["comment"]["body"], "Looks good");
    assert_eq!(cm["comment"]["via"], "Review agent");
    p.ok(p.post(&format!("/tasks/{a_id}/comments"), &c.priya, json!({"body": "Thanks"})));
    let one = p.ok(p.get(&format!("/tasks/{a_id}"), &c.lena));
    assert_eq!(one["task"]["commentCount"], 2);
    assert_eq!(one["comments"].as_array().unwrap().len(), 2);
    assert_eq!(one["comments"][1]["author"]["name"], "priya");
    assert_eq!(p.post(&format!("/tasks/{a_id}/comments"), &c.rahul, json!({"body": ""})).0, 400);
    let board = p.ok(p.get(&format!("{ws}/board"), &c.rahul));
    assert_eq!(board["tasks"].as_array().unwrap().iter().find(|t| t["id"] == a_id.as_str()).unwrap()["commentCount"], 2);
    assert_eq!(p.ok(p.get(&format!("/tasks/{a_id}/comments"), &c.lena))["comments"].as_array().unwrap().len(), 2);
}

#[test]
fn a_card_lands_under_the_one_it_was_put_under_after_a_teammate_changed_the_column() {
    let p = start();
    let c = crew(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let add = |title: &str, column: &str| p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": title, "column": column})))["task"]["id"].as_str().unwrap().to_string();
    let (one, two, three) = (add("One", "doing"), add("Two", "doing"), add("Three", "doing"));
    let (mine, new) = (add("Mine", "todo"), add("New", "todo"));
    let doing = || column_titles(&p.ok(p.get(&format!("{ws}/board"), &c.rahul)), "doing");

    // Rahul saw One, Two, Three and put his under Two, at 2. Meanwhile Priya put New at the top.
    p.ok(p.post(&format!("/tasks/{new}/move"), &c.priya, json!({"column": "doing", "index": 0})));
    p.ok(p.post(&format!("/tasks/{mine}/move"), &c.rahul, json!({"column": "doing", "index": 2, "above": two})));
    assert_eq!(doing(), ["New", "One", "Two", "Mine", "Three"]);
    // Inside its own column the moved task itself does not count; the same on a patch.
    p.ok(p.patch(&format!("/tasks/{mine}"), &c.rahul, json!({"index": 0, "above": three})));
    assert_eq!(doing(), ["New", "One", "Two", "Three", "Mine"]);
    // One that left the column, was deleted, or is the task itself, says nothing: the number does.
    p.ok(p.post(&format!("/tasks/{two}/move"), &c.priya, json!({"column": "review"})));
    for above in [two.as_str(), "tsk_gone", mine.as_str()] {
        p.ok(p.post(&format!("/tasks/{mine}/move"), &c.rahul, json!({"column": "doing", "index": 1, "above": above})));
        assert_eq!(doing(), ["New", "Mine", "One", "Three"], "above {above}");
    }
    // Without a number a move still goes to the end, and a column alone moves nothing within it.
    p.ok(p.post(&format!("/tasks/{one}/move"), &c.rahul, json!({"column": "doing", "above": new})));
    assert_eq!(doing(), ["New", "Mine", "One", "Three"]);
}

#[test]
fn one_task_says_where_it_stands_to_those_who_can_see_it_only() {
    let p = start();
    let c = crew(&p);
    let make = |base: String| p.ok(p.post(&format!("{base}/tasks"), &c.rahul, json!({"title": "Hang the lights"})))["task"]["id"].as_str().unwrap().to_string();
    let (loose, inside) = (make(format!("/workspaces/{}", c.w.eng)), make(format!("/projects/{}", c.w.project)));

    let one = p.ok(p.get(&format!("/tasks/{loose}"), &c.lena));
    assert_eq!(one["standing"]["scope"], json!({"workspace": {"id": c.w.eng, "name": "Engineering"}, "project": null}));
    assert_eq!((&one["standing"]["columnName"], &one["standing"]["done"]), (&json!("To do"), &json!(false)));
    let one = p.ok(p.get(&format!("/tasks/{inside}"), &c.rahul));
    assert_eq!(one["standing"]["scope"]["project"], json!({"id": c.w.project, "name": "Mini 1.4"}));

    p.ok(p.post(&format!("/tasks/{loose}/move"), &c.rahul, json!({"column": "done"})));
    let one = p.ok(p.get(&format!("/tasks/{loose}"), &c.rahul));
    assert_eq!((&one["standing"]["columnName"], &one["standing"]["done"]), (&json!("Done"), &json!(true)));

    // a link to it sent to someone elsewhere tells them nothing, not even its name
    for id in [&loose, &inside] {
        let (status, body) = p.get(&format!("/tasks/{id}"), &c.outsider);
        assert_eq!(status, 404);
        let said = body.to_string();
        assert!(!said.contains("lights") && !said.contains("Engineering") && !said.contains("Mini 1.4"), "{said}");
    }
}

#[test]
#[ignore = "requires offline-installed Portal app dependencies and Corepack"]
fn a_task_in_a_message_on_a_disposable_portal() {
    let p = start();
    let c = crew(&p);
    let made = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "Hang the lights"})));
    let who = |token: &str| json!({"id": p.ok(p.get("/me", token))["user"]["id"], "token": token});
    let fixture = json!({
        "base": p.base, "org": c.w.org, "workspace": c.w.eng, "task": made["task"]["id"],
        "author": who(&c.rahul), "peer": who(&c.priya), "outsider": who(&c.outsider),
    });
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/messages-shared.live.test.ts"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_ITEM_PORTAL_FIXTURE", fixture.to_string())
        .status().unwrap();
    assert!(status.success());
}

#[test]
#[ignore = "requires offline-installed Team Board app dependencies and Corepack"]
fn rendered_task_reply_live_refresh_on_disposable_portal() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(
        &format!("/workspaces/{}/tasks", c.w.eng),
        &c.rahul,
        json!({"title": "Shared reply rehearsal"}),
    ));
    let id = task["task"]["id"].as_str().unwrap();
    let path = format!("/tasks/{id}/comments");
    let root = p.ok(p.post(&path, &c.priya, json!({"body": "Original teammate comment"})));
    let parent = root["comment"]["id"].as_str().unwrap();
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/teamboard", "exec", "vitest", "run",
            "test/task-refresh.test.tsx", "-t", "keeps one reply on a real Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P187_PORTAL", &p.base).env("MINI_P187_AUTHOR", &c.rahul)
        .env("MINI_P187_PEER", &c.priya).env("MINI_P187_TASK", id)
        .env("MINI_P187_PARENT", parent).env("MINI_P187_ORG", &c.w.org)
        .status().unwrap();
    assert!(status.success());
    let result = p.ok(p.get(&path, &c.priya));
    let comments = result["comments"].as_array().unwrap();
    assert_eq!(comments.len(), 2);
    let reply = comments.iter().find(|c| c["thread"]["parentId"] == parent).unwrap();
    assert_eq!(reply["body"], "One live reply");
    assert_eq!(reply["thread"]["reactions"].as_array().unwrap().len(), 1);
    assert_eq!(reply["thread"]["reactions"][0]["emoji"], "👍");
}

#[test]
#[ignore = "requires offline-installed Team Board app dependencies and Corepack"]
fn rendered_reviewed_task_deletion_on_disposable_portal() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title":"Shared task deletion rehearsal"})));
    let id = task["task"]["id"].as_str().unwrap();
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/teamboard", "exec", "vitest", "run", "test/reviewed-task-edits.test.tsx",
            "-t", "reviews deletion through a real disposable"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P162_DELETE_PORTAL", &p.base).env("MINI_P162_DELETE_OWNER", &c.rahul)
        .env("MINI_P162_DELETE_PEER", &c.priya).env("MINI_P162_DELETE_TASK", id)
        .status().unwrap();
    assert!(status.success());
    assert_eq!(p.get(&format!("/tasks/{id}"), &c.priya).0, 404);
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?action=task.delete", c.w.org), &c.w.op));
    assert_eq!(audit["audit"].as_array().unwrap().iter().filter(|r| r["targetId"] == id).count(), 1);
}

#[test]
fn reviewed_deletion_refuses_changed_comments_links_or_card_and_never_reuses_another_members_preview() {
    let p = start();
    let c = crew(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let t = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Original task"})));
    let id = t["task"]["id"].as_str().unwrap();
    let other = p.ok(p.post(&format!("{ws}/tasks"), &c.priya, json!({"title": "Dependent task"})));
    let other_id = other["task"]["id"].as_str().unwrap();
    let card = format!("/tasks/{id}");
    let route = format!("{card}/deletion-review");
    let deletes = || p.ok(p.get(&format!("/orgs/{}/audit?action=task.delete", c.w.org), &c.w.op))["audit"]
        .as_array().unwrap().iter().filter(|row| row["targetId"] == id).count();
    let preview = |token: &str| p.ok(p.get(&route, token));
    let remove = |token: &str, reviewed: &Value| p.post(&route, token, json!({"reviewedDeletion":reviewed["reviewedDeletion"]}));
    let before = deletes();
    assert_eq!(p.get(&route, &c.lena).0, 403);
    assert_eq!(p.get(&route, &c.outsider).0, 404);
    let one = preview(&c.rahul);
    assert_eq!(one["taskId"], id);
    assert_eq!(one["title"], "Original task");
    assert_eq!(one["commentCount"], 0);
    assert_eq!(preview(&c.rahul), one, "unchanged read has a stable review and no side effects");
    assert_eq!(deletes(), before);
    assert_eq!(remove(&c.priya, &one).0, 409, "another authorized member cannot reuse the preview");
    p.ok(p.post(&format!("{card}/comments"), &c.priya, json!({"body":"Do not lose this conversation"})));
    assert_eq!(remove(&c.rahul, &one).0, 409);
    let two = preview(&c.rahul);
    assert_eq!(two["commentCount"], 1);
    assert!(!two.to_string().contains("Do not lose this conversation"));
    p.ok(p.post(&format!("/tasks/{other_id}/dependencies"), &c.priya, json!({"dependsOnTaskId":id})));
    assert_eq!(remove(&c.rahul, &two).0, 409);
    let three = preview(&c.rahul);
    assert!(!three.to_string().contains(other_id));
    p.ok(p.patch(&card, &c.priya, json!({"notes":"Reviewed by teammate"})));
    assert_eq!(remove(&c.rahul, &three).0, 409);
    let unchanged = p.ok(p.get(&card, &c.rahul));
    assert_eq!(unchanged["task"]["notes"], "Reviewed by teammate");
    assert_eq!(unchanged["comments"].as_array().unwrap().len(), 1);
    assert_eq!(p.ok(p.get(&format!("/tasks/{other_id}"), &c.priya))["task"]["blocked"], true);
    assert_eq!(deletes(), before);

    let fresh = preview(&c.rahul);
    assert_eq!(remove(&c.rahul, &fresh).0, 200);
    assert_eq!(p.get(&card, &c.priya).0, 404);
    assert_eq!(p.ok(p.get(&format!("/tasks/{other_id}"), &c.priya))["task"]["id"], other_id);
    assert_eq!(remove(&c.rahul, &fresh).0, 404);
    assert_eq!(deletes(), before + 1);
}

#[test]
fn reviewed_task_delete_keeps_decisions_with_recorded_versions_protected() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.rahul,
        json!({"title":"Keep the decision history","labels":["decision"]})));
    let id = task["task"]["id"].as_str().unwrap();
    let reviewer = task["task"]["createdBy"]["id"].as_str().unwrap();
    let route = format!("/tasks/{id}/deletion-review");
    let old = p.ok(p.get(&route, &c.rahul));
    p.ok(p.post(&format!("/tasks/{id}/decision/versions"), &c.rahul,
        json!({"ownerId":reviewer,"outcome":"Retain it","rationale":"History matters."})));
    assert_eq!(p.get(&route, &c.rahul).0, 409);
    assert_eq!(p.post(&route, &c.rahul, json!({"reviewedDeletion":old["reviewedDeletion"]})).0, 409);
    assert_eq!(p.get(&format!("/tasks/{id}"), &c.rahul).0, 200);
}

#[test]
fn permissions_member_guest_outsider_and_delete_rules() {
    let p = start();
    let c = crew(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let made = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Rahul's task"})));
    let id = made["task"]["id"].as_str().unwrap().to_string();

    // guests read, but cannot create, edit, move, comment or delete
    let board = p.ok(p.get(&format!("{ws}/board"), &c.lena));
    assert_eq!(board["tasks"].as_array().unwrap().len(), 1);
    assert_eq!(board["can"]["write"], false);
    assert_eq!(p.post(&format!("{ws}/tasks"), &c.lena, json!({"title": "no"})).0, 403);
    assert_eq!(p.patch(&format!("/tasks/{id}"), &c.lena, json!({"title": "no"})).0, 403);
    assert_eq!(p.post(&format!("/tasks/{id}/move"), &c.lena, json!({"column": "done"})).0, 403);
    assert_eq!(p.post(&format!("/tasks/{id}/comments"), &c.lena, json!({"body": "no"})).0, 403);
    assert_eq!(p.delete(&format!("/tasks/{id}"), &c.lena).0, 403);
    // guests are not offered as assignees and cannot be assigned
    let lena_id = p.ok(p.get(&format!("/orgs/{}/members?q=lena", c.w.org), &c.w.op))["members"][0]["userId"].as_str().unwrap().to_string();
    assert_eq!(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"assignee": {"kind": "user", "id": lena_id}})).0, 400);
    let names: Vec<String> = board["people"].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap().to_string()).collect();
    assert!(names.contains(&"rahul".to_string()) && names.contains(&"priya".to_string()) && !names.contains(&"lena".to_string()), "{names:?}");

    // an org member who is not in the workspace cannot see the board at all (404, not 403)
    assert_eq!(p.get(&format!("{ws}/board"), &c.outsider).0, 404);
    assert_eq!(p.post(&format!("{ws}/tasks"), &c.outsider, json!({"title": "no"})).0, 404);
    assert_eq!(p.get(&format!("/tasks/{id}"), &c.outsider).0, 404);
    assert_eq!(p.delete(&format!("/tasks/{id}"), &c.outsider).0, 404);
    let olga_id = p.ok(p.get(&format!("/orgs/{}/members?q=olga", c.w.org), &c.w.op))["members"][0]["userId"].as_str().unwrap().to_string();
    assert_eq!(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"assignee": {"kind": "user", "id": olga_id}})).0, 400);
    // no token
    assert_eq!(p.call("GET", &format!("{ws}/board"), None, None).0, 401);

    // any workspace member may edit and move someone else's task
    let moved = p.ok(p.post(&format!("/tasks/{id}/move"), &c.priya, json!({"column": "review"})));
    assert_eq!(moved["task"]["column"], "review");

    // delete: a member who is not the creator may not; the creator may; a workspace admin may; so may an org admin
    let other = p.ok(p.post(&format!("{ws}/tasks"), &c.priya, json!({"title": "Priya's task"})));
    let other_id = other["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.delete(&format!("/tasks/{other_id}"), &c.rahul).0, 403);
    assert_eq!(p.get(&format!("{ws}/board"), &c.rahul).1["can"]["delete"], false);
    assert_eq!(p.get(&format!("{ws}/board"), &c.priya).1["can"]["delete"], true);
    p.ok(p.delete(&format!("/tasks/{other_id}"), &c.priya));
    assert_eq!(p.get(&format!("/tasks/{other_id}"), &c.priya).0, 404);
    // workspace admin deletes a member's task
    let r2 = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Rahul again"})));
    let r2_id = r2["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.delete(&format!("/tasks/{r2_id}"), &c.priya));
    // creator deletes their own
    p.ok(p.delete(&format!("/tasks/{id}"), &c.rahul));
    let r3 = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Rahul third"})));
    let r3_id = r3["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.delete(&format!("/tasks/{r3_id}"), &c.w.op));
    assert_eq!(p.get(&format!("{ws}/board"), &c.rahul).1["tasks"].as_array().unwrap().len(), 0);
    assert_eq!(p.delete("/tasks/tsk_missing", &c.rahul).0, 404);
}

#[test]
fn project_boards_are_separate_and_follow_project_access() {
    let p = start();
    let c = crew(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let pr = format!("/projects/{}", c.w.project);
    p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Workspace task"})));
    let t = p.ok(p.post(&format!("{pr}/tasks"), &c.rahul, json!({"title": "Project task", "column": "review"})));
    assert_eq!(t["task"]["projectId"], c.w.project.as_str());
    assert_eq!(t["task"]["workspaceId"], c.w.eng.as_str());
    assert_eq!(ids(&p.ok(p.get(&format!("{ws}/board"), &c.rahul)), "tasks"), ["Workspace task"]);
    let pb = p.ok(p.get(&format!("{pr}/board"), &c.rahul));
    assert_eq!(ids(&pb, "tasks"), ["Project task"]);
    assert_eq!(pb["board"]["project"]["name"], "Mini 1.4");
    // guest reads the project board, outsider cannot see it
    assert_eq!(p.get(&format!("{pr}/board"), &c.lena).0, 200);
    assert_eq!(p.post(&format!("{pr}/tasks"), &c.lena, json!({"title": "no"})).0, 403);
    assert_eq!(p.get(&format!("{pr}/board"), &c.outsider).0, 404);
    assert_eq!(p.get("/projects/prj_missing/board", &c.rahul).0, 404);
    // deleting the project removes its board and tasks
    let id = t["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.delete(&pr, &c.w.op));
    assert_eq!(p.get(&format!("/tasks/{id}"), &c.rahul).0, 404);
    assert_eq!(ids(&p.ok(p.get(&format!("{ws}/board"), &c.rahul)), "tasks"), ["Workspace task"]);
}

#[test]
fn columns_can_be_renamed_added_and_removed_by_admins_only() {
    let p = start();
    let c = crew(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let t = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "A", "column": "review"})));
    let tid = t["task"]["id"].as_str().unwrap().to_string();
    // members cannot change columns
    let cols = json!({"columns": [{"id": "todo", "name": "Backlog"}, {"id": "doing", "name": "Doing"}, {"id": "review", "name": "Review"}, {"name": "Shipped"}]});
    assert_eq!(p.put(&format!("{ws}/board"), &c.rahul, cols.clone()).0, 403);
    assert_eq!(p.put(&format!("{ws}/board"), &c.lena, cols.clone()).0, 403);
    let b = p.ok(p.put(&format!("{ws}/board"), &c.priya, cols));
    let names: Vec<&str> = b["board"]["columns"].as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Backlog", "Doing", "Review", "Shipped"]);
    assert_eq!(b["board"]["columns"][3]["id"], "shipped");
    // tasks keep their column (ids are stable across renames)
    assert_eq!(p.ok(p.get(&format!("/tasks/{tid}"), &c.rahul))["task"]["column"], "review");
    p.ok(p.post(&format!("/tasks/{tid}/move"), &c.rahul, json!({"column": "shipped"})));
    // removing a column that still has tasks is a conflict; empty ones can go
    let fewer = json!({"columns": [{"id": "todo", "name": "Backlog"}, {"id": "doing", "name": "Doing"}]});
    assert_eq!(p.put(&format!("{ws}/board"), &c.priya, fewer.clone()).0, 409);
    p.ok(p.post(&format!("/tasks/{tid}/move"), &c.rahul, json!({"column": "todo"})));
    let b = p.ok(p.put(&format!("{ws}/board"), &c.priya, fewer));
    assert_eq!(b["board"]["columns"].as_array().unwrap().len(), 2);
    // invalid column sets
    assert_eq!(p.put(&format!("{ws}/board"), &c.priya, json!({"columns": []})).0, 400);
    assert_eq!(p.put(&format!("{ws}/board"), &c.priya, json!({"columns": [{"name": "A"}, {"name": "a"}]})).0, 400);
    assert_eq!(p.put(&format!("{ws}/board"), &c.priya, json!({"columns": [{"id": "ghost", "name": "A"}]})).0, 400);
    assert_eq!(p.post(&format!("/tasks/{tid}/move"), &c.rahul, json!({"column": "review"})).0, 400);
}

#[test]
fn every_change_writes_an_audit_row() {
    let p = start();
    let c = crew(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let t = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Audit me", "via": "Release agent"})));
    let id = t["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"notes": "n"})));
    p.ok(p.post(&format!("/tasks/{id}/move"), &c.rahul, json!({"column": "doing"})));
    p.ok(p.post(&format!("/tasks/{id}/comments"), &c.rahul, json!({"body": "hi"})));
    p.ok(p.put(&format!("{ws}/board"), &c.priya, json!({"columns": [{"id": "todo", "name": "To do"}, {"id": "doing", "name": "Doing"}]})));
    p.ok(p.delete(&format!("/tasks/{id}"), &c.rahul));
    let a = p.ok(p.get(&format!("/orgs/{}/audit?action=task&limit=50", c.w.org), &c.w.op));
    let rows = a["audit"].as_array().unwrap();
    let actions: Vec<&str> = rows.iter().map(|r| r["action"].as_str().unwrap()).collect();
    for want in ["task.create", "task.update", "task.move", "task.comment", "task.delete"] {
        assert!(actions.contains(&want), "missing {want}: {actions:?}");
    }
    let create = rows.iter().find(|r| r["action"] == "task.create").unwrap();
    assert_eq!(create["targetId"], id.as_str());
    assert_eq!(create["detail"]["title"], "Audit me");
    assert_eq!(create["detail"]["via"], "Release agent");
    assert_eq!(create["actorKind"], "user");
    let mv = rows.iter().find(|r| r["action"] == "task.move").unwrap();
    // the scope rides along so the real-time stream can route the event to the people who see that board
    assert_eq!(mv["detail"], json!({"title": "Audit me", "from": "To do", "to": "Doing", "workspaceId": c.w.eng, "projectId": null}));
    let cols = p.ok(p.get(&format!("/orgs/{}/audit?action=board.columns", c.w.org), &c.w.op));
    assert_eq!(cols["audit"].as_array().unwrap().len(), 1);
    // a no-op patch does not write
    let t2 = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Same"})));
    let id2 = t2["task"]["id"].as_str().unwrap();
    let before = p.ok(p.get(&format!("/orgs/{}/audit?action=task.update", c.w.org), &c.w.op))["audit"].as_array().unwrap().len();
    p.ok(p.patch(&format!("/tasks/{id2}"), &c.rahul, json!({"title": "Same"})));
    let after = p.ok(p.get(&format!("/orgs/{}/audit?action=task.update", c.w.org), &c.w.op))["audit"].as_array().unwrap().len();
    assert_eq!(before, after);
}

/// Assignees are addresses: people and bots (whose owner must be able to work on the board), filtered by `me`, `mybots`,
/// `bots`, `unassigned` or an address. The objects that came before addresses are still read.
#[test]
fn assignees_are_addresses_of_people_and_bots() {
    let p = start();
    let c = crew(&p);
    let ws = format!("/workspaces/{}", c.w.eng);
    let me = |t: &str| p.ok(p.get("/me", t))["user"]["id"].as_str().unwrap().to_string();
    let (priya, lena, olga) = (me(&c.priya), me(&c.lena), me(&c.outsider));
    let rahul = c.rahul_id.clone();
    let new = |title: &str, extra: Value| {
        let mut body = json!({"title": title});
        body.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, body))["task"].clone()
    };
    let to_priya = new("Priya's", json!({"assignee": format!("user:{priya}"), "assigneeLabel": "ignored for people"}));
    assert_eq!((to_priya["assignee"].as_str(), to_priya["assigneeLabel"].as_str()), (Some(format!("user:{priya}").as_str()), Some("priya")));
    // a bot takes work once its owner registered it, and is called by its registered name whatever the request says
    let unregistered = p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "x", "assignee": format!("bot:{rahul}/triage")}));
    assert_eq!((unregistered.0, unregistered.1["error"]["detail"]["code"].as_str()), (400, Some("bot_not_registered")));
    let org_id = &c.w.org;
    // rahul gives priya's bot work below: the org shares bots
    p.ok(p.patch(&format!("/orgs/{org_id}"), &c.w.op, json!({"sharedBots": true})));
    p.ok(p.put(&format!("/orgs/{org_id}/bots/members"), &c.rahul, json!({"address": format!("bot:{rahul}/triage"), "name": "Triage bot"})));
    p.ok(p.put(&format!("/orgs/{org_id}/bots/members"), &c.priya, json!({"address": format!("bot:{priya}/scout"), "name": "Scout"})));
    let triage = new("Triage", json!({"assignee": format!("bot:{rahul}/triage"), "assigneeLabel": "Something else"}));
    assert_eq!((triage["assignee"].as_str(), triage["assigneeLabel"].as_str()), (Some(format!("bot:{rahul}/triage").as_str()), Some("Triage bot")));
    assert_eq!(triage["work"]["state"], "queued", "a bot's task is queued work");
    let scout = new("Scout", json!({"assignee": format!("bot:{priya}/scout")}));
    assert_eq!(scout["assigneeLabel"], "Scout");
    new("Legacy", json!({"assignee": {"kind": "agent", "name": "Release agent"}}));
    let nobody = new("Nobody", json!({}));

    // refused: owners who cannot work on the board, other portals, and anything that is not an address
    let refused = |assignee: Value| p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "x", "assignee": assignee}));
    for who in [format!("bot:{lena}/b"), format!("bot:{olga}/b"), "bot:usr_nobody/b".into(), format!("user:{olga}")] {
        assert_eq!(refused(json!(who)).0, 400, "{who}");
    }
    for remote in [format!("user:{priya}@other.test"), format!("bot:{rahul}/triage@other.test:8443")] {
        let r = refused(json!(remote));
        assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (400, Some("federation_disabled")), "{remote}");
    }
    for bad in [json!("rahul"), json!("user:"), json!(format!("bot:{rahul}")), json!("user:a@Other.test"), json!({"kind": "team", "id": "x"}), json!(3)] {
        assert_eq!(refused(bad.clone()).0, 400, "{bad}");
    }

    // filters, on a board and across the org
    let board = |q: &str, t: &str| {
        let mut v = ids(&p.ok(p.get(&format!("{ws}/board?assignee={}", q.replace('/', "%2F").replace(' ', "%20")), t)), "tasks");
        v.sort();
        v
    };
    assert_eq!(board("me", &c.priya), ["Priya's"]);
    assert_eq!(board("mybots", &c.rahul), ["Triage"]);
    assert_eq!(board("mybots", &c.priya), ["Scout"]);
    assert_eq!(board("bots", &c.rahul), ["Legacy", "Scout", "Triage"], "bots include the free-text agents");
    assert_eq!(board("agents", &c.rahul), ["Legacy", "Scout", "Triage"], "the old word, for one release");
    assert_eq!(board("agent:Release agent", &c.rahul), ["Legacy"]);
    assert_eq!(board("unassigned", &c.rahul), ["Nobody"]);
    assert_eq!(board(&format!("bot:{priya}/scout"), &c.lena), ["Scout"]);
    assert_eq!(board(&format!("user:{priya}"), &c.rahul), ["Priya's"]);
    let org = |q: &str, t: &str| ids(&p.ok(p.get(&format!("/orgs/{}/tasks?assignee={}", c.w.org, q.replace('/', "%2F").replace(' ', "%20")), t)), "tasks");
    assert_eq!(org("mybots", &c.priya), ["Scout"]);
    assert_eq!(org(&format!("bot:{rahul}/triage"), &c.priya), ["Triage"]);
    assert_eq!(org("me", &c.priya), ["Priya's"]);
    assert_eq!(p.get(&format!("{ws}/board?assignee=bot:x"), &c.rahul).0, 400);

    // PATCH takes both shapes; the bot's name goes with its address
    let id = nobody["id"].as_str().unwrap();
    let t = p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"assignee": {"kind": "user", "id": priya}})))["task"].clone();
    assert_eq!(t["assignee"], format!("user:{priya}"));
    let t = p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"assignee": format!("bot:{rahul}/triage")})))["task"].clone();
    assert_eq!((t["assignee"].as_str(), t["assigneeLabel"].as_str()), (Some(format!("bot:{rahul}/triage").as_str()), Some("Triage bot")));
    // a client that saw an older assignee, in either shape, cannot overwrite a teammate's change by accident
    let stale = p.patch(&format!("/tasks/{id}"), &c.priya, json!({"assignee": null, "base": {"assignee": {"kind": "user", "id": priya, "name": "priya"}}}));
    assert_eq!((stale.0, stale.1["error"]["detail"]["field"].as_str()), (409, Some("assignee")));
    let stale = p.patch(&format!("/tasks/{id}"), &c.priya, json!({"assignee": null, "base": {"assignee": null, "assigneeLabel": null}}));
    assert_eq!(stale.0, 409);
    let current = p.patch(&format!("/tasks/{id}"), &c.priya, json!({"assignee": null, "base": {"assignee": format!("bot:{rahul}/triage"), "assigneeLabel": "Triage bot"}}));
    assert!(p.ok(current)["task"]["assignee"].is_null());
}

#[test]
fn my_tasks_across_boards_only_shows_what_the_caller_can_read() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let me = |token: &str| p.ok(p.get(&format!("/orgs/{org}/tasks?assignee=me"), token));
    let rahul = json!({"kind": "user", "id": c.rahul_id});
    p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "In workspace", "assignee": rahul})));
    p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.rahul, json!({"title": "In project", "assignee": rahul, "column": "doing"})));
    p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "Someone else's"})));
    let mine = me(&c.rahul);
    let mut titles = ids(&mine, "tasks");
    titles.sort();
    assert_eq!(titles, ["In project", "In workspace"]);
    let proj = mine["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "In project").unwrap();
    assert_eq!(proj["scope"]["project"]["name"], "Mini 1.4");
    assert_eq!(proj["scope"]["workspace"]["name"], "Engineering");
    assert_eq!(proj["columnName"], "Doing");
    assert_eq!(proj["done"], false);
    // Somebody is on it once it has left the first column, and no longer when it is done.
    let begun = |list: &Value, title: &str| list["tasks"].as_array().unwrap().iter().find(|t| t["title"] == title).unwrap()["begun"].clone();
    assert_eq!((begun(&mine, "In project"), begun(&mine, "In workspace")), (json!(true), json!(false)));
    let t = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.rahul, json!({"title": "Shipped", "assignee": rahul, "column": "done"})));
    assert!(t["task"]["id"].is_string());
    let mine = me(&c.rahul);
    assert_eq!(mine["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "Shipped").unwrap()["done"], true);
    assert_eq!(begun(&mine, "Shipped"), false);
    p.ok(p.delete(&format!("/tasks/{}", t["task"]["id"].as_str().unwrap()), &c.rahul));
    // the same query for someone who cannot see those boards returns nothing; by user id works for readers
    assert_eq!(ids(&p.ok(p.get(&format!("/orgs/{org}/tasks?assignee=user:{}", c.rahul_id), &c.outsider)), "tasks").len(), 0);
    assert_eq!(ids(&p.ok(p.get(&format!("/orgs/{org}/tasks?assignee=user:{}", c.rahul_id), &c.lena)), "tasks").len(), 2);
    assert_eq!(ids(&me(&c.priya), "tasks").len(), 0);
    // not a member of the org: 404
    let (stranger, _) = p.register("x@other.test", "X", None);
    assert_eq!(p.get(&format!("/orgs/{org}/tasks"), &stranger).0, 404);
}

#[test]
fn demo_seed_creates_realistic_tasks_once() {
    let dir = tempfile::tempdir().unwrap();
    let pkg = |id: &str| -> Vec<u8> {
        let manifest = json!({
            "schema": "mini.app/v1", "id": id, "name": id, "version": "1.0.0", "publisher": {"id": "t", "name": "T"},
            "description": "d", "icon": "icon.svg", "category": "productivity", "entry": {"ui": "ui/index.html"},
            "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "capabilities": [{"id": "storage.kv", "reason": "state"}],
        });
        mini_portal_zip(&[("manifest.json", serde_json::to_vec(&manifest).unwrap()), ("ui/index.html", b"<p>hi</p>".to_vec()), ("icon.svg", b"<svg viewBox=\"0 0 16 16\"></svg>".to_vec())])
    };
    let pkgs = vec![pkg("dev.mini.teamboard")];
    let p = start_at(dir.path(), true, pkgs.clone());
    let creds = p.portal.as_ref().unwrap().demo().unwrap().clone();
    let pw = |email: &str| creds.accounts.iter().find(|a| a.email == email).unwrap().password.clone().unwrap();
    let login = |p: &TestPortal, email: &str| {
        p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": email, "password": pw(email)}))))["token"].as_str().unwrap().to_string()
    };
    let vinny = login(&p, "vinny@acme.test");
    let me = p.ok(p.get("/me", &vinny));
    let eng = me["orgs"][0]["workspaces"].as_array().unwrap().iter().find(|w| w["name"] == "Engineering").unwrap().clone();
    let mini14 = eng["projects"].as_array().unwrap().iter().find(|x| x["name"] == "Mini 1.4").unwrap()["id"].as_str().unwrap().to_string();
    let board = p.ok(p.get(&format!("/projects/{mini14}/board"), &vinny));
    let n = board["tasks"].as_array().unwrap().len();
    assert!(n >= 8, "{n} tasks");
    for col in ["todo", "doing", "review", "done"] {
        assert!(!column_titles(&board, col).is_empty(), "{col} is empty");
    }
    assert!(board["tasks"].as_array().unwrap().iter().any(|t| t["assignee"].is_null() && t["assigneeLabel"].is_string()));
    assert!(board["tasks"].as_array().unwrap().iter().any(|t| t["assignee"].as_str().is_some_and(|a| a.starts_with("user:"))));
    assert!(board["tasks"].as_array().unwrap().iter().any(|t| t["commentCount"].as_i64().unwrap() > 0));
    // vinny has tasks of his own; Lena heads Engineering, so she can read its board
    let mine = p.ok(p.get(&format!("/orgs/{}/tasks?assignee=me", creds.org_id), &vinny));
    assert!(!mine["tasks"].as_array().unwrap().is_empty());
    let lena = login(&p, "lena@acme.test");
    assert_eq!(p.get(&format!("/projects/{mini14}/board"), &lena).0, 200);
    // every seeded change went through the audited service layer
    let admin = login(&p, "admin@acme.test");
    let rows_before = p.ok(p.get(&format!("/orgs/{}/audit?action=task&limit=200", creds.org_id), &admin))["audit"].as_array().unwrap().len();
    assert!(rows_before >= n, "the seed went through the audited service layer");
    // someone deletes a task, then the seed runs again: nothing comes back and nothing is duplicated
    let first = board["tasks"][0]["id"].as_str().unwrap().to_string();
    p.ok(p.delete(&format!("/tasks/{first}"), &admin));
    drop(p);
    let p2 = start_at(dir.path(), true, pkgs);
    let admin = login(&p2, "admin@acme.test");
    let board2 = p2.ok(p2.get(&format!("/projects/{mini14}/board"), &admin));
    assert_eq!(board2["tasks"].as_array().unwrap().len(), n - 1);
}

/// Builds a .minipkg for the seed test.
fn mini_portal_zip(files: &[(&str, Vec<u8>)]) -> Vec<u8> {
    use std::io::Write;
    let mut w = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default();
    for (name, data) in files {
        w.start_file(*name, opts).unwrap();
        w.write_all(data).unwrap();
    }
    w.finish().unwrap().into_inner()
}

#[test]
fn assigned_plan_changes_are_exact_private_and_exclusive_with_signoff() {
    let render_signed_restore = std::env::var("MINI_P141_RENDER_SIGNED").as_deref() == Ok("1");
    let rehearse_restore = render_signed_restore || std::env::var("MINI_P141_RESTORE").as_deref() == Ok("1");
    let render_restored = std::env::var("MINI_P142_RENDER_RESTORED").as_deref() == Ok("1");
    let render_live_comparison = std::env::var("MINI_P151_LIVE_COMPARISON").as_deref() == Ok("1");
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(),false,vec![]);
    let c = crew(&p);
    let reviewer = p.ok(p.get("/me",&c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let (other, _) = p.join(&c.w.op,&c.w.org,"unrelated-reviewer@acme.test","member",&[&c.w.eng]);
    let project = format!("/projects/{}",c.w.project);
    let columns = p.ok(p.get(&format!("{project}/board"),&c.rahul))["board"]["columns"].clone();
    p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"),&c.w.op,json!({"values":{
        "columns":columns,"reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":reviewer,"requireExactReview":true}
    }})));
    let new_card = || {
        let value = p.ok(p.post(&format!("{project}/tasks"),&c.w.op,json!({
            "title":"Review a staged release", "assignee":format!("user:{}",c.rahul_id)
        })));
        format!("/tasks/{}",value["task"]["id"].as_str().unwrap())
    };
    let share = |card:&str, operation:&str| {
        let assignment = assigned_agent_review(&p,card,&c.rahul,&c.rahul_id);
        let root = format!("{card}/assigned-agent/admissions");
        let intent = "b".repeat(64);
        let admission = p.ok(p.post(&root,&c.rahul,json!({"assignment":assignment,"operationId":operation,"intentDigest":intent})));
        let review = json!({"assignment":assignment,"admissionId":admission["admission"]["id"],"intentDigest":intent,
            "output":"A text-only plan without actions."});
        let result = p.ok(p.post(&format!("{root}/{operation}/result"),&c.rahul,review));
        let input = json!({"assignment":assignment,"admissionId":admission["admission"]["id"],
            "resultId":result["result"]["id"],"resultDigest":result["result"]["digest"]});
        let preview = p.ok(p.post(&format!("{root}/{operation}/review-preview"),&c.rahul,input.clone()));
        p.ok(p.post(&format!("{root}/{operation}/review"),&c.rahul,json!({"review":input,"previewDigest":preview["previewDigest"]})));
        p.ok(p.get(&format!("{card}/assigned-agent/review-plan"),&c.priya))
    };
    let routes = |card:&str, plan:&Value| {
        let result = plan["plan"]["id"].as_str().unwrap();
        let base = format!("{card}/assigned-agent/review-plan/{result}");
        (format!("{base}/request-changes"),format!("{base}/sign-off"))
    };
    let feedback = "Include the rollback decision before the release window.";
    let request = |plan:&Value| json!({"planDigest":plan["plan"]["digest"],"workflowRevision":plan["workflowRevision"],
        "reviewedRevision":plan["reviewedRevision"],"acknowledgment":"text-plan-changes","feedback":feedback});
    let sign = |plan:&Value| json!({"planDigest":plan["plan"]["digest"],"workflowRevision":plan["workflowRevision"],
        "reviewedRevision":plan["reviewedRevision"],"acknowledgment":"text-plan-only"});
    let first = new_card();
    let neighbor = new_card();
    let plan = share(&first,"p133-first-plan-operation");
    let neighbor_before = p.ok(p.get(&neighbor,&c.rahul));
    assert_eq!(plan["supportsChangeRequests"],true);
    let (change_path, sign_path) = routes(&first,&plan);
    let before = p.ok(p.get(&first,&c.rahul));
    let close = |revision:&Value| json!({"column":"done","workflowRevision":plan["workflowRevision"],
        "reviewedRevision":revision});
    let blocked = |p:&TestPortal| {
        let (code, body) = p.patch(&first,&c.priya,close(&plan["reviewedRevision"]));
        assert_eq!(code,409);
        assert_eq!(body["error"]["detail"]["reason"],"assigned_plan_changes_unresolved");
    };
    assert_eq!(p.get(&change_path,&c.priya).0,404);
    assert_eq!(p.post(&change_path,&c.rahul,request(&plan)).0,404);
    assert_eq!(p.post(&change_path,&other,request(&plan)).0,404);
    let mut wrong_digest = request(&plan); wrong_digest["planDigest"] = json!("e".repeat(64));
    assert_eq!(p.post(&change_path,&c.priya,wrong_digest).0,409);
    let mut invalid = request(&plan); invalid["feedback"] = json!("x".repeat(2001));
    assert_eq!(p.post(&change_path,&c.priya,invalid).0,400);
    let (wrong_card,_) = routes(&neighbor,&plan);
    assert_eq!(p.get(&wrong_card,&c.priya).0,404);
    assert_eq!(p.post(&wrong_card,&c.priya,request(&plan)).0,404);
    // The rendered variant sends once and recovers the withheld response; the API variant leaves it unread.
    if std::env::var("MINI_P133_RENDER_TEAMBOARD").as_deref() == Ok("1") {
        let fixture = json!({"base":p.base,"org":c.w.org,"reviewerToken":c.priya,"otherToken":other,
            "allocatorToken":c.w.op,"task":before["task"],"plan":plan["plan"],"mode":"changes","workspace":c.w.eng,
            "project":c.w.project,"reviewerEmail":"priya@acme.test","reviewerId":reviewer,"otherEmail":"unrelated-reviewer@acme.test",
            "workflowRevision":plan["workflowRevision"],"reviewedRevision":plan["reviewedRevision"],"feedback":feedback});
        let result = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/teamboard","exec","vitest","run","test/collab-ui.test.ts","-t","reviews an Agent plan on a real Portal"])
            .current_dir(std::env::current_dir().unwrap().join("../..")).env("MINI_P110_TEAMBOARD_FIXTURE",fixture.to_string()).output().unwrap();
        let output = String::from_utf8_lossy(&result.stdout);
        assert!(result.status.success() && output.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "rendered change request proof missing: {output}\n{}",String::from_utf8_lossy(&result.stderr));
    } else {
        assert_eq!(p.post(&change_path,&c.priya,request(&plan)).0,200);
    }
    let receipt = p.ok(p.get(&change_path,&c.priya));
    let blocked_view = p.ok(p.get(&first,&c.priya));
    assert_eq!(blocked_view["assignedPlanCompletion"],json!({"status":"awaiting-publication"}));
    assert_eq!(blocked_view["completionReviewedRevision"],plan["reviewedRevision"]);
    assert!(p.ok(p.get(&first,&c.rahul))["assignedPlanCompletion"].is_null());
    blocked(&p);
    let inbox = format!("/orgs/{}/notifications",c.w.org);
    let event_path = format!("/orgs/{}/events?since=0&limit=500",c.w.org);
    let check_inbox_events = |p:&TestPortal, count:usize| {
        for (token, expected) in [(&c.rahul,count),(&c.priya,count),(&other,0)] {
            let page = p.ok(p.get(&event_path,token));
            let events:Vec<_> = page["events"].as_array().unwrap().iter()
                .filter(|e| e["type"] == "inbox.assigned_plan.changed").collect();
            assert_eq!(events.len(),expected);
            for event in events {
                assert_eq!(event["target"],json!({"kind":"org","id":c.w.org}));
                assert_eq!(event["scope"],json!({"kind":"org"}));
                assert!(event["actorId"].is_null());
                assert_eq!(event["data"],json!({}));
                assert!(!event.to_string().contains(first.trim_start_matches("/tasks/")));
            }
        }
    };
    check_inbox_events(&p,1);
    let notices = |p:&TestPortal, token:&str| p.ok(p.get(&inbox,token))["notifications"].as_array().unwrap().iter()
        .filter(|n| n["kind"] == "assigned_plan_changes").cloned().collect::<Vec<_>>();
    let review_notices = |p:&TestPortal, token:&str| p.ok(p.get(&inbox,token))["notifications"].as_array().unwrap().iter()
        .filter(|n| n["kind"] == "assigned_plan_revision_ready").cloned().collect::<Vec<_>>();
    assert!(review_notices(&p,&c.priya).is_empty());
    let author_rows = notices(&p,&c.rahul);
    assert_eq!(author_rows.len(),1);
    assert_eq!(author_rows[0]["taskId"],before["task"]["id"]);
    assert!(author_rows[0]["readAt"].is_null());
    assert_eq!(author_rows[0]["body"],"");
    for private in [feedback, plan["plan"]["output"].as_str().unwrap(), plan["plan"]["id"].as_str().unwrap()] {
        assert!(!author_rows[0].to_string().contains(private));
    }
    assert!(notices(&p,&c.priya).is_empty());
    assert!(notices(&p,&other).is_empty());
    let open_notice = format!("{inbox}/{}/assigned-plan-change",author_rows[0]["id"].as_str().unwrap());
    let opened = p.ok(p.get(&open_notice,&c.rahul));
    assert_eq!(opened["kind"],"assigned-plan-change-feedback");
    assert_eq!(opened["notificationId"],author_rows[0]["id"]);
    assert_eq!(opened["orgId"],c.w.org);
    assert_eq!(opened["authorId"],c.rahul_id);
    assert_eq!(opened["taskId"],before["task"]["id"]);
    assert_eq!(opened["projectId"],before["task"]["projectId"]);
    assert_eq!(opened["feedback"],feedback);
    assert!(!opened.to_string().contains(plan["plan"]["output"].as_str().unwrap()));
    assert!(!opened.to_string().contains(plan["plan"]["digest"].as_str().unwrap()));
    assert_eq!(notices(&p,&c.rahul),author_rows);
    assert_eq!(p.get(&open_notice,&c.priya).0,404);
    assert_eq!(p.get(&open_notice,&other).0,404);
    let mark = format!("{inbox}/{}/read",author_rows[0]["id"].as_str().unwrap());
    p.ok(p.post(&mark,&other,json!({})));
    assert_eq!(notices(&p,&c.rahul),author_rows);
    p.ok(p.post(&mark,&c.rahul,json!({})));
    let read_rows = notices(&p,&c.rahul);
    assert_eq!(read_rows[0]["id"],author_rows[0]["id"]);
    assert!(read_rows[0]["readAt"].is_number());
    assert_eq!(p.ok(p.post(&change_path,&c.priya,request(&plan))),receipt);
    assert_eq!(notices(&p,&c.rahul),read_rows);
    check_inbox_events(&p,1);
    if std::env::var("MINI_P136_RESTART").as_deref() == Ok("1") {
        drop(p);
        let p = start_at(dir.path(),false,vec![]);
        assert_eq!(notices(&p,&c.rahul),read_rows);
        assert_eq!(p.ok(p.get(&open_notice,&c.rahul)),opened);
        let reviewer2 = p.ok(p.get("/me",&other))["user"]["id"].clone();
        p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"),&c.w.op,json!({"values":{
            "columns":columns,"reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":reviewer2,"requireExactReview":true}
        }})));
        assert!(notices(&p,&c.rahul).is_empty());
        assert_eq!(p.get(&open_notice,&c.rahul).0,404);
        assert_eq!(p.ok(p.get(&change_path,&c.rahul)),receipt);
        return;
    }
    assert_eq!(receipt["kind"],"text-plan-changes-requested");
    assert_eq!(receipt["receipt"]["feedback"],feedback);
    assert_eq!(receipt["receipt"]["resultId"],plan["plan"]["id"]);
    assert_eq!(receipt["receipt"]["reviewedRevision"],plan["reviewedRevision"]);
    assert_eq!(p.ok(p.get(&change_path,&c.rahul)),receipt);
    assert_eq!(p.get(&change_path,&other).0,404);
    assert_eq!(p.get(&wrong_card,&c.rahul).0,404);
    assert_eq!(p.get(&sign_path,&c.priya).0,404);
    assert_eq!(p.post(&sign_path,&c.priya,sign(&plan)).1["error"]["detail"]["reason"],"assigned_agent_plan_already_decided");
    let mut altered = request(&plan); altered["feedback"] = json!("Silently replace the original decision");
    assert_eq!(p.post(&change_path,&c.priya,altered).0,409);
    assert_eq!(p.ok(p.get(&first,&c.rahul)),before);
    assert_eq!(p.ok(p.get(&neighbor,&c.rahul)),neighbor_before);
    let revision_preview_path = format!("{first}/assigned-agent/admissions/p133-first-plan-operation/revision-preview");
    let private_revision = "Revised private plan: verify the fallback owner before release.";
    let replacement_digest = mini_portal::service::hash_token(private_revision);
    let preview_input = json!({"resultId":plan["plan"]["id"],"planDigest":plan["plan"]["digest"],
        "workflowRevision":plan["workflowRevision"],"reviewedRevision":plan["reviewedRevision"],
        "feedbackRecordedAt":receipt["receipt"]["recordedAt"],"replacementDigest":replacement_digest});
    assert_eq!(p.post(&revision_preview_path,&c.priya,preview_input.clone()).0,404);
    assert_eq!(p.post(&revision_preview_path,&other,preview_input.clone()).0,404);
    let wrong_preview_path = format!("{neighbor}/assigned-agent/admissions/p133-first-plan-operation/revision-preview");
    assert_eq!(p.post(&wrong_preview_path,&c.rahul,preview_input.clone()).0,404);
    let mut unchanged_plan = preview_input.clone(); unchanged_plan["replacementDigest"] = plan["plan"]["digest"].clone();
    assert_eq!(p.post(&revision_preview_path,&c.rahul,unchanged_plan).0,400);
    let mut stale_feedback = preview_input.clone();
    stale_feedback["feedbackRecordedAt"] = json!(receipt["receipt"]["recordedAt"].as_i64().unwrap()+1);
    assert_eq!(p.post(&revision_preview_path,&c.rahul,stale_feedback).0,409);
    let prepared = p.ok(p.post(&revision_preview_path,&c.rahul,preview_input.clone()));
    assert_eq!(prepared["preview"]["originalResultId"],plan["plan"]["id"]);
    assert_eq!(prepared["preview"]["reviewer"]["id"],reviewer);
    assert_eq!(prepared["preview"]["replacementDigest"],preview_input["replacementDigest"]);
    assert_eq!(prepared["previewDigest"].as_str().unwrap().len(),64);
    assert_eq!(p.ok(p.post(&revision_preview_path,&c.rahul,preview_input.clone())),prepared);
    assert!(!prepared.to_string().contains(feedback));
    assert!(!prepared.to_string().contains("A text-only plan without actions."));
    let mut alternate_draft = preview_input.clone(); alternate_draft["replacementDigest"] = json!("7".repeat(64));
    assert_ne!(p.ok(p.post(&revision_preview_path,&c.rahul,alternate_draft.clone()))["previewDigest"],prepared["previewDigest"]);
    assert_eq!(p.ok(p.get(&first,&c.rahul)),before);
    assert_eq!(p.ok(p.get(&neighbor,&c.rahul)),neighbor_before);
    assert_eq!(p.ok(p.get(&format!("{first}/assigned-agent/review-plan"),&c.priya)),plan);
    let draft_path = revision_preview_path.replace("revision-preview","revision-draft");
    let draft_input = json!({"review":preview_input,"previewDigest":prepared["previewDigest"],"output":private_revision});
    assert_eq!(p.get(&draft_path,&c.rahul).0,404);
    assert_eq!(p.post(&draft_path,&c.priya,draft_input.clone()).0,404);
    assert_eq!(p.post(&draft_path,&other,draft_input.clone()).0,404);
    let mut unsafe_text = draft_input.clone();
    unsafe_text["output"] = json!("-----BEGIN PRIVATE KEY-----");
    assert_eq!(p.post(&draft_path,&c.rahul,unsafe_text).1["error"]["detail"]["reason"],"secret_detected");
    let mut empty = draft_input.clone(); empty["output"] = json!("   ");
    assert_eq!(p.post(&draft_path,&c.rahul,empty).0,400);
    let mut wrong_text = draft_input.clone(); wrong_text["output"] = json!("Different private plan not shown in preview");
    assert_eq!(p.post(&draft_path,&c.rahul,wrong_text).0,409);
    let mut wrong_preview = draft_input.clone(); wrong_preview["previewDigest"] = json!("0".repeat(64));
    assert_eq!(p.post(&draft_path,&c.rahul,wrong_preview).0,409);
    assert_eq!(p.get(&draft_path,&c.rahul).0,404);
    // One save may be unacknowledged. Competing exact retries must recover the same private record.
    let (first_save, repeat_save) = std::thread::scope(|scope| {
        let a = scope.spawn(|| p.ok(p.post(&draft_path,&c.rahul,draft_input.clone())));
        let b = scope.spawn(|| p.ok(p.post(&draft_path,&c.rahul,draft_input.clone())));
        (a.join().unwrap(),b.join().unwrap())
    });
    assert_eq!(first_save,repeat_save);
    let saved = p.ok(p.get(&draft_path,&c.rahul));
    assert_eq!(saved,first_save);
    assert_eq!(saved["draft"]["output"],private_revision);
    assert_eq!(saved["receipt"]["digest"],preview_input["replacementDigest"]);
    assert_eq!(saved["receipt"]["originalResultId"],plan["plan"]["id"]);
    assert!(saved["receipt"].get("output").is_none());
    assert_eq!(p.get(&draft_path,&c.priya).0,404);
    assert_eq!(p.get(&draft_path,&other).0,404);
    assert_eq!(p.ok(p.get(&format!("{first}/assigned-agent/review-plan"),&c.priya)),plan);
    assert_eq!(p.ok(p.get(&first,&c.rahul)),before);
    assert_eq!(p.ok(p.get(&neighbor,&c.rahul)),neighbor_before);
    let alternate_output = "Alternative reviewed revision.";
    alternate_draft["replacementDigest"] = json!(mini_portal::service::hash_token(alternate_output));
    let alternate_preview = p.ok(p.post(&revision_preview_path,&c.rahul,alternate_draft.clone()));
    assert_eq!(p.post(&draft_path,&c.rahul,json!({"review":alternate_draft,"previewDigest":alternate_preview["previewDigest"],
        "output":alternate_output})).1["error"]["detail"]["reason"],"assigned_agent_revision_already_saved");
    assert_eq!(p.ok(p.get(&draft_path,&c.rahul)),saved);
    let published_route = format!("{first}/assigned-agent/review-plan/{}/published-revision",plan["plan"]["id"].as_str().unwrap());
    let publication_path = revision_preview_path.replace("revision-preview","revision-publication");
    let publish_input = json!({"review":preview_input,"draftId":saved["receipt"]["id"],"previewDigest":prepared["previewDigest"],
        "acknowledgment":"publish-text-revision-only"});
    assert_eq!(p.get(&published_route,&c.priya).0,404);
    assert_eq!(p.get(&publication_path,&c.rahul).0,404);
    assert_eq!(p.post(&publication_path,&c.priya,publish_input.clone()).0,404);
    assert_eq!(p.post(&publication_path,&other,publish_input.clone()).0,404);
    let mut wrong_publish = publish_input.clone();
    wrong_publish["review"]["replacementDigest"] = json!("f".repeat(64));
    assert_eq!(p.post(&publication_path,&c.rahul,wrong_publish).0,409);
    let mut stale_publish = publish_input.clone();
    stale_publish["review"]["feedbackRecordedAt"] = json!(receipt["receipt"]["recordedAt"].as_i64().unwrap()+1);
    assert_eq!(p.post(&publication_path,&c.rahul,stale_publish.clone()).0,409);
    let (a_pub,b_pub) = std::thread::scope(|scope| {
        let a = scope.spawn(|| p.ok(p.post(&publication_path,&c.rahul,publish_input.clone())));
        let b = scope.spawn(|| p.ok(p.post(&publication_path,&c.rahul,publish_input.clone())));
        (a.join().unwrap(),b.join().unwrap())
    });
    assert_eq!(a_pub,b_pub);
    let published = p.ok(p.get(&publication_path,&c.rahul));
    assert!(notices(&p,&c.rahul).is_empty());
    assert_eq!(p.get(&open_notice,&c.rahul).0,404);
    assert_eq!(published,a_pub);
    let ready_rows = review_notices(&p,&c.priya);
    assert_eq!(ready_rows.len(),1);
    assert_eq!(ready_rows[0]["taskId"],before["task"]["id"]);
    assert!(ready_rows[0]["readAt"].is_null());
    for private in [feedback,private_revision,plan["plan"]["id"].as_str().unwrap()] {
        assert!(!ready_rows[0].to_string().contains(private));
    }
    assert!(review_notices(&p,&c.rahul).is_empty());
    assert!(review_notices(&p,&other).is_empty());
    let ready_id = ready_rows[0]["id"].as_str().unwrap();
    let review_preview = format!("{inbox}/{ready_id}/assigned-plan-revision");
    let preview = p.ok(p.get(&review_preview,&c.priya));
    assert_eq!(preview["kind"],"assigned-plan-revision-preview");
    assert_eq!(preview["version"],2);
    assert_eq!(preview["notificationId"],ready_id);
    assert_eq!(preview["reviewerId"],reviewer);
    assert_eq!(preview["text"],private_revision);
    assert!(preview["planDigest"].is_null());
    assert_eq!(review_notices(&p,&c.priya),ready_rows);
    assert_eq!(p.get(&review_preview,&c.rahul).0,404);
    assert_eq!(p.get(&review_preview,&other).0,404);
    p.ok(p.post(&format!("{inbox}/{ready_id}/read"),&c.priya,json!({})));
    let ready_read = review_notices(&p,&c.priya);
    assert!(ready_read[0]["readAt"].is_number());
    assert_eq!(p.ok(p.post(&publication_path,&c.rahul,publish_input.clone())),published);
    assert_eq!(review_notices(&p,&c.priya),ready_read);
    check_inbox_events(&p,2);
    if std::env::var("MINI_P136_REVIEWER_RESTART").as_deref() == Ok("1") {
        drop(p);
        let p = start_at(dir.path(),false,vec![]);
        assert_eq!(p.ok(p.get(&review_preview,&c.priya)),preview);
        assert_eq!(review_notices(&p,&c.priya),ready_read);
        p.ok(p.patch(&first,&c.w.op,json!({"notes":"Task changed after the preview."})));
        assert!(review_notices(&p,&c.priya).is_empty());
        assert_eq!(p.get(&review_preview,&c.priya).0,404);
        return;
    }
    assert_eq!(published["kind"],"text-plan-revision-published");
    assert_eq!(published["receipt"]["draftId"],saved["receipt"]["id"]);
    assert!(!published.to_string().contains(private_revision));
    assert_eq!(p.post(&publication_path,&c.rahul,stale_publish).0,409);
    assert_eq!(p.get(&publication_path,&c.priya).0,404);
    assert_eq!(p.get(&published_route,&other).0,404);
    let neighbor_published = published_route.replacen(&first,&neighbor,1);
    assert_eq!(p.get(&neighbor_published,&c.priya).0,404);
    let revised = p.ok(p.get(&published_route,&c.priya));
    assert_eq!(revised["version"],2);
    assert_eq!(revised["plan"]["id"],saved["receipt"]["id"]);
    assert_eq!(revised["plan"]["digest"],preview_input["replacementDigest"]);
    assert_eq!(revised["plan"]["output"],private_revision);
    assert_eq!(p.ok(p.get(&format!("{first}/assigned-agent/review-plan"),&c.priya)),plan);
    assert_eq!(p.ok(p.get(&change_path,&c.rahul)),receipt);
    assert_eq!(p.get(&sign_path,&c.priya).0,404);
    assert_eq!(p.ok(p.get(&first,&c.rahul)),before);
    assert_eq!(p.ok(p.get(&neighbor,&c.rahul)),neighbor_before);
    if std::env::var("MINI_P133_RENDER_REVISED").as_deref() == Ok("1") {
        let fixture = json!({"base":p.base,"org":c.w.org,"reviewerToken":c.priya,"otherToken":other,
            "allocatorToken":c.w.op,"task":before["task"],"plan":plan["plan"],"mode":"revised","workspace":c.w.eng,
            "project":c.w.project,"reviewerEmail":"priya@acme.test","reviewerId":reviewer,"otherEmail":"unrelated-reviewer@acme.test",
            "workflowRevision":plan["workflowRevision"],"reviewedRevision":plan["reviewedRevision"],"feedback":feedback,"versionTwo":private_revision});
        let result = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/teamboard","exec","vitest","run","test/collab-ui.test.ts","-t","reviews an Agent plan on a real Portal"])
            .current_dir(std::env::current_dir().unwrap().join("../..")).env("MINI_P110_TEAMBOARD_FIXTURE",fixture.to_string()).output().unwrap();
        let output = String::from_utf8_lossy(&result.stdout);
        assert!(result.status.success() && output.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "rendered revised read proof missing: {output}\n{}",String::from_utf8_lossy(&result.stderr));
    }
    assert_eq!(revised["supportsRevisionDecision"],true);
    assert_eq!(p.ok(p.get(&first,&c.priya))["assignedPlanCompletion"],json!({"status":"awaiting-decision"}));
    blocked(&p);
    let decision_path = format!("{published_route}/{}/decision",revised["plan"]["id"].as_str().unwrap());
    let decision_body = json!({"planDigest":revised["plan"]["digest"],"workflowRevision":revised["workflowRevision"],
        "reviewedRevision":revised["reviewedRevision"],"decision":"signed-off","acknowledgment":"revised-text-plan-only"});
    let second_feedback = "Add the exact restore owner to the revised plan.";
    let change_body = json!({"planDigest":revised["plan"]["digest"],"workflowRevision":revised["workflowRevision"],
        "reviewedRevision":revised["reviewedRevision"],"decision":"changes-requested",
        "acknowledgment":"revised-text-plan-changes","feedback":second_feedback});
    assert_eq!(p.get(&decision_path,&c.priya).0,404);
    let successor_path = revision_preview_path.replace("/revision-preview","/successor-preview");
    let successor_draft = successor_path.replace("/successor-preview",&format!("/successor-drafts/{}",revised["plan"]["id"].as_str().unwrap()));
    let successor_publication = format!("{successor_draft}/publication");
    let successor_review = format!("{published_route}/{}/successor",revised["plan"]["id"].as_str().unwrap());
    let leave_unpublished = std::env::var("MINI_P137_STALE_UNPUBLISHED").as_deref() == Ok("1");
    assert_eq!(p.get(&successor_publication,&c.rahul).0,404);
    assert_eq!(p.get(&successor_review,&c.priya).0,404);
    let third_text = "Third private plan: verify the named rollback owner and preserve the test data.";
    let mut successor_input = json!({
        "originalResultId":plan["plan"]["id"], "parentId":revised["plan"]["id"], "parentDigest":revised["plan"]["digest"],
        "workflowRevision":revised["workflowRevision"],"reviewedRevision":revised["reviewedRevision"],
        "decisionRecordedAt":1,"replacementDigest":mini_portal::service::hash_token(third_text)
    });
    assert_eq!(p.post(&successor_path,&c.rahul,successor_input.clone()).0,409);
    assert_eq!(p.get(&successor_draft,&c.rahul).0,404);
    assert_eq!(p.post(&decision_path,&c.rahul,decision_body.clone()).0,404);
    assert_eq!(p.post(&decision_path,&other,decision_body.clone()).0,404);
    let neighbor_decision = decision_path.replacen(&first,&neighbor,1);
    assert_eq!(p.post(&neighbor_decision,&c.priya,decision_body.clone()).0,404);
    let mut wrong_revision = decision_body.clone(); wrong_revision["planDigest"] = plan["plan"]["digest"].clone();
    assert_eq!(p.post(&decision_path,&c.priya,wrong_revision).0,409);
    let mut claims_done = decision_body.clone(); claims_done["acknowledgment"] = json!("task-done");
    assert_eq!(p.post(&decision_path,&c.priya,claims_done).0,400);
    assert_eq!(p.post(&sign_path,&c.priya,sign(&plan)).0,409);
    if std::env::var("MINI_P135_RENDER_DONE").as_deref() == Ok("1") {
        let fixture = json!({"base":p.base,"org":c.w.org,"reviewerToken":c.priya,"otherToken":other,
            "allocatorToken":c.w.op,"task":before["task"],"plan":plan["plan"],"mode":"revision-close","workspace":c.w.eng,
            "project":c.w.project,"reviewerEmail":"priya@acme.test","reviewerId":reviewer,"otherEmail":"unrelated-reviewer@acme.test",
            "workflowRevision":plan["workflowRevision"],"reviewedRevision":plan["reviewedRevision"],"feedback":feedback,
            "versionTwo":private_revision,"draftId":revised["plan"]["id"]});
        let result = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/teamboard","exec","vitest","run","test/collab-ui.test.ts","-t","reviews an Agent plan on a real Portal"])
            .current_dir(std::env::current_dir().unwrap().join("../..")).env("MINI_P110_TEAMBOARD_FIXTURE",fixture.to_string()).output().unwrap();
        let output = String::from_utf8_lossy(&result.stdout);
        assert!(result.status.success() && output.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "rendered revised closure proof missing: {output}\n{}",String::from_utf8_lossy(&result.stderr));
        assert_eq!(p.ok(p.get(&first,&c.rahul))["task"]["column"],"done");
        assert_eq!(p.ok(p.get(&decision_path,&c.priya))["receipt"]["decision"],"signed-off");
        assert_eq!(p.ok(p.get(&neighbor,&c.rahul)),neighbor_before);
        return;
    }
    let (a_v2,b_v2) = if rehearse_restore || render_restored || render_live_comparison {
        let changed = p.post(&decision_path,&c.priya,change_body.clone()).0;
        (p.post(&decision_path,&c.priya,decision_body.clone()).0, changed)
    } else if std::env::var("MINI_P133_RENDER_DECISION").as_deref() == Ok("1") {
        let fixture = json!({"base":p.base,"org":c.w.org,"reviewerToken":c.priya,"otherToken":other,
            "allocatorToken":c.w.op,"task":before["task"],"plan":plan["plan"],"mode":"revised-decision","workspace":c.w.eng,
            "project":c.w.project,"reviewerEmail":"priya@acme.test","reviewerId":reviewer,"otherEmail":"unrelated-reviewer@acme.test",
            "workflowRevision":plan["workflowRevision"],"reviewedRevision":plan["reviewedRevision"],"feedback":feedback,
            "versionTwo":private_revision,"draftId":revised["plan"]["id"],"secondFeedback":second_feedback});
        let result = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/teamboard","exec","vitest","run","test/collab-ui.test.ts","-t","reviews an Agent plan on a real Portal"])
            .current_dir(std::env::current_dir().unwrap().join("../..")).env("MINI_P110_TEAMBOARD_FIXTURE",fixture.to_string()).output().unwrap();
        let output = String::from_utf8_lossy(&result.stdout);
        assert!(result.status.success() && output.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
            "rendered revised decision proof missing: {output}\n{}",String::from_utf8_lossy(&result.stderr));
        (p.post(&decision_path,&c.priya,decision_body.clone()).0, p.get(&decision_path,&c.priya).0)
    } else if matches!(std::env::var("MINI_P135_SIGNOFF").as_deref(), Ok("1" | "0")) {
        (p.post(&decision_path,&c.priya,decision_body.clone()).0, p.post(&decision_path,&c.priya,change_body.clone()).0)
    } else {
        std::thread::scope(|scope| {
            let a = scope.spawn(|| p.post(&decision_path,&c.priya,decision_body.clone()).0);
            let b = scope.spawn(|| p.post(&decision_path,&c.priya,change_body.clone()).0);
            (a.join().unwrap(),b.join().unwrap())
        })
    };
    assert!(matches!((a_v2,b_v2),(200,409)|(409,200)), "{a_v2}, {b_v2}");
    let decision = p.ok(p.get(&decision_path,&c.rahul));
    assert!(review_notices(&p,&c.priya).is_empty());
    assert_eq!(p.get(&review_preview,&c.priya).0,404);
    let accepted = if a_v2 == 200 { decision_body } else { change_body };
    successor_input["decisionRecordedAt"] = decision["receipt"]["recordedAt"].clone();
    assert_eq!(p.post(&successor_path,&c.priya,successor_input.clone()).0,404);
    assert_eq!(p.post(&successor_path,&other,successor_input.clone()).0,404);
    let neighboring = successor_path.replacen(&first,&neighbor,1);
    assert_eq!(p.post(&neighboring,&c.rahul,successor_input.clone()).0,404);
    let outcomes = |p:&TestPortal, token:&str| p.ok(p.get(&inbox,token))["notifications"].as_array().unwrap().iter()
        .filter(|n| n["kind"] == "assigned_plan_revision_decided").cloned().collect::<Vec<_>>();
    let outcome_rows = outcomes(&p,&c.rahul);
    assert_eq!(outcome_rows.len(),1);
    assert_eq!(outcome_rows[0]["taskId"],before["task"]["id"]);
    assert!(outcome_rows[0]["readAt"].is_null());
    for private in [feedback,second_feedback,private_revision,revised["plan"]["digest"].as_str().unwrap()] {
        assert!(!outcome_rows[0].to_string().contains(private));
    }
    assert!(outcomes(&p,&c.priya).is_empty());
    assert!(outcomes(&p,&other).is_empty());
    let outcome_id = outcome_rows[0]["id"].as_str().unwrap();
    let outcome_open = format!("{inbox}/{outcome_id}/assigned-plan-outcome");
    let outcome = p.ok(p.get(&outcome_open,&c.rahul));
    assert_eq!(outcome["kind"],"assigned-plan-revision-outcome");
    assert_eq!(outcome["version"],2);
    assert_eq!(outcome["notificationId"],outcome_id);
    assert_eq!(outcome["authorId"],c.rahul_id);
    assert_eq!(outcome["decision"],accepted["decision"]);
    assert_eq!(outcome["feedback"],decision["receipt"]["feedback"]);
    assert_eq!(outcomes(&p,&c.rahul),outcome_rows);
    assert_eq!(p.get(&outcome_open,&c.priya).0,404);
    assert_eq!(p.get(&outcome_open,&other).0,404);
    p.ok(p.post(&format!("{inbox}/{outcome_id}/read"),&c.rahul,json!({})));
    let outcome_read = outcomes(&p,&c.rahul);
    assert!(outcome_read[0]["readAt"].is_number());
    assert_eq!(p.ok(p.post(&decision_path,&c.priya,accepted.clone())),decision);
    assert_eq!(outcomes(&p,&c.rahul),outcome_read);
    check_inbox_events(&p,3);
    let v3_rows = |p:&TestPortal, token:&str, kind:&str| p.ok(p.get(&inbox,token))["notifications"].as_array().unwrap().iter()
        .filter(|n| n["kind"] == kind).cloned().collect::<Vec<_>>();
    let ready_kind = "assigned_plan_successor_ready";
    let outcome_kind = "assigned_plan_successor_decided";
    let successor = if accepted["decision"] == "changes-requested" {
        let preview = p.ok(p.post(&successor_path,&c.rahul,successor_input.clone()));
        assert_eq!(preview["kind"],"assigned-plan-successor-preview");
        assert_eq!(preview["preview"]["taskId"],before["task"]["id"]);
        assert_eq!(preview["preview"]["ownerId"],c.rahul_id);
        assert_eq!(preview["preview"]["version"],3);
        assert_eq!(preview["preview"]["parentVersion"],2);
        assert_eq!(preview["preview"]["parentId"],revised["plan"]["id"]);
        assert_eq!(preview["preview"]["parentDigest"],revised["plan"]["digest"]);
        assert_eq!(preview["preview"]["decisionRecordedAt"],successor_input["decisionRecordedAt"]);
        assert_eq!(preview["preview"]["reviewer"]["id"],reviewer);
        for private in [private_revision,second_feedback,feedback] { assert!(!preview.to_string().contains(private)); }
        assert_eq!(p.ok(p.post(&successor_path,&c.rahul,successor_input.clone())),preview);
        for (key,value) in [
            ("parentId",json!("wrong-parent")),("parentDigest",plan["plan"]["digest"].clone()),
            ("reviewedRevision",json!("0".repeat(64))),("decisionRecordedAt",json!(0)),
        ] {
            let mut mismatched = successor_input.clone();
            mismatched[key] = value;
            assert_eq!(p.post(&successor_path,&c.rahul,mismatched).0,409);
        }
        let mut another = successor_input.clone();
        another["replacementDigest"] = json!("e".repeat(64));
        assert_ne!(p.ok(p.post(&successor_path,&c.rahul,another))["previewDigest"],preview["previewDigest"]);
        let mut unchanged = successor_input.clone();
        unchanged["replacementDigest"] = revised["plan"]["digest"].clone();
        assert_eq!(p.post(&successor_path,&c.rahul,unchanged).0,400);
        let save = json!({"review":successor_input,"previewDigest":preview["previewDigest"],
            "acknowledgment":"save-private-successor-only","output":third_text});
        assert_eq!(p.get(&successor_draft,&c.rahul).0,404);
        assert_eq!(p.post(&successor_draft,&c.priya,save.clone()).0,404);
        assert_eq!(p.post(&successor_draft,&other,save.clone()).0,404);
        let mut wrong = save.clone(); wrong["output"] = json!("Not the candidate.");
        assert_eq!(p.post(&successor_draft,&c.rahul,wrong).0,409);
        let mut wrong = save.clone(); wrong["previewDigest"] = json!("0".repeat(64));
        assert_eq!(p.post(&successor_draft,&c.rahul,wrong).0,409);
        let mut wrong = save.clone(); wrong["output"] = json!("-----BEGIN PRIVATE KEY-----");
        assert_eq!(p.post(&successor_draft,&c.rahul,wrong).1["error"]["detail"]["reason"],"secret_detected");
        let mut wrong = save.clone(); wrong["acknowledgment"] = json!("publish");
        assert_eq!(p.post(&successor_draft,&c.rahul,wrong).0,400);
        let other_text = "A competing private revision on the same parent.";
        let mut other_review = successor_input.clone();
        other_review["replacementDigest"] = json!(mini_portal::service::hash_token(other_text));
        let other_preview = p.ok(p.post(&successor_path,&c.rahul,other_review.clone()));
        let other_save = json!({"review":other_review,"previewDigest":other_preview["previewDigest"],
            "acknowledgment":"save-private-successor-only","output":other_text});
        let (a,b) = std::thread::scope(|scope| {
            let a = scope.spawn(|| p.post(&successor_draft,&c.rahul,save.clone()));
            let b = scope.spawn(|| p.post(&successor_draft,&c.rahul,other_save.clone()));
            (a.join().unwrap(),b.join().unwrap())
        });
        assert!(matches!((a.0,b.0),(200,409)|(409,200)));
        let (winner, receipt, loser) = if a.0 == 200 { (save,a.1,other_save) } else { (other_save,b.1,save) };
        assert_eq!(receipt["kind"],"assigned-plan-successor-draft");
        assert_eq!(receipt["version"],3);
        assert_eq!(receipt["receipt"]["parentId"],revised["plan"]["id"]);
        assert_eq!(receipt["receipt"]["digest"],winner["review"]["replacementDigest"]);
        assert_eq!(receipt["draft"]["output"],winner["output"]);
        assert!(receipt["receipt"]["output"].is_null());
        assert_eq!(p.ok(p.post(&successor_draft,&c.rahul,winner.clone())),receipt);
        assert_eq!(p.post(&successor_draft,&c.rahul,loser).0,409);
        assert_eq!(p.get(&successor_draft,&c.priya).0,404);
        assert_eq!(p.get(&successor_draft,&other).0,404);
        assert_eq!(p.ok(p.get(&first,&c.rahul)),before);
        assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
        assert_eq!(p.ok(p.get(&published_route,&c.priya)),revised);
        check_inbox_events(&p,3);
        assert_eq!(p.get(&successor_publication,&c.rahul).0,404);
        assert_eq!(p.get(&successor_review,&c.priya).0,404);
        let publication = json!({"review":winner["review"],"previewDigest":receipt["receipt"]["previewDigest"],
            "acknowledgment":"publish-text-successor-only","draftId":receipt["receipt"]["id"]});
        for (key,value,status) in [
            ("draftId",revised["plan"]["id"].clone(),409),
            ("previewDigest",json!("0".repeat(64)),409),
            ("acknowledgment",json!("close-task"),400),
        ] {
            let mut wrong = publication.clone(); wrong[key] = value;
            assert_eq!(p.post(&successor_publication,&c.rahul,wrong).0,status);
        }
        assert_eq!(p.post(&successor_publication,&c.priya,publication.clone()).0,404);
        assert_eq!(p.post(&successor_publication,&other,publication.clone()).0,404);
        assert!(v3_rows(&p,&c.priya,ready_kind).is_empty());
        if render_live_comparison {
            assert_eq!(p.get(&successor_review, &c.priya).0, 404);
            let child_id = receipt["receipt"]["id"].as_str().unwrap();
            let fixture = json!({"base":p.base,"org":c.w.org,"reviewerToken":c.priya,"otherToken":other,
                "allocatorToken":c.w.op,"task":before["task"],"plan":plan["plan"],"mode":"successor-close","workspace":c.w.eng,
                "project":c.w.project,"reviewerEmail":"priya@acme.test","reviewerId":reviewer,"otherEmail":"unrelated-reviewer@acme.test",
                "workflowRevision":plan["workflowRevision"],"reviewedRevision":plan["reviewedRevision"],"feedback":feedback,
                "versionTwo":private_revision,"draftId":revised["plan"]["id"],"versionThree":winner["output"],
                "successorId":child_id,"secondFeedback":second_feedback,
                "latePublication":{"authorToken":c.rahul,"path":successor_publication.trim_start_matches('/'),"body":publication}});
            let result = std::process::Command::new("corepack")
                .args(["pnpm","--filter","@mini-app/teamboard","exec","vitest","run","test/collab-ui.test.ts","-t","reviews an Agent plan on a real Portal"])
                .current_dir(std::env::current_dir().unwrap().join("../..")).env("MINI_P110_TEAMBOARD_FIXTURE",fixture.to_string()).output().unwrap();
            let output = String::from_utf8_lossy(&result.stdout);
            assert!(result.status.success() && output.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
                "rendered live comparison proof missing: {output}\n{}",String::from_utf8_lossy(&result.stderr));
            assert_eq!(p.ok(p.get(&first,&c.rahul))["task"]["column"],"done");
            assert_eq!(p.ok(p.get(&format!("{successor_review}/{child_id}/decision"),&c.rahul))["receipt"]["decision"],"signed-off");
            assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
            return;
        }
        let published_child = if leave_unpublished {
            None
        } else {
            let (a,b) = std::thread::scope(|scope| {
                let a = scope.spawn(|| p.ok(p.post(&successor_publication,&c.rahul,publication.clone())));
                let b = scope.spawn(|| p.ok(p.post(&successor_publication,&c.rahul,publication.clone())));
                (a.join().unwrap(),b.join().unwrap())
            });
            assert_eq!(a,b);
            assert_eq!(a["kind"],"assigned-plan-successor-published");
            assert_eq!(a["version"],3);
            assert_eq!(a["receipt"]["draftId"],receipt["receipt"]["id"]);
            assert_eq!(a["receipt"]["parentId"],revised["plan"]["id"]);
            assert_eq!(a["receipt"]["reviewerId"],reviewer);
            assert!(!a.to_string().contains(winner["output"].as_str().unwrap()));
            assert_eq!(p.ok(p.get(&successor_publication,&c.rahul)),a);
            assert_eq!(p.get(&successor_publication,&c.priya).0,404);
            assert_eq!(p.get(&successor_review,&c.rahul).0,404);
            assert_eq!(p.get(&successor_review,&other).0,404);
            assert_eq!(p.get(&successor_review.replacen(&first,&neighbor,1),&c.priya).0,404);
            assert_eq!(p.get(&successor_review.replace(a["receipt"]["parentId"].as_str().unwrap(),"wrong-parent"),&c.priya).0,404);
            let v3 = p.ok(p.get(&successor_review,&c.priya));
            assert_eq!(v3["version"],3);
            assert_eq!(v3["parentId"],revised["plan"]["id"]);
            assert_eq!(v3["plan"]["id"],receipt["receipt"]["id"]);
            assert_eq!(v3["plan"]["output"],winner["output"]);
            assert_eq!(p.ok(p.get(&published_route,&c.priya)),revised);
            assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
            assert_eq!(p.ok(p.get(&first,&c.rahul)),before);
            blocked(&p);
            check_inbox_events(&p,4);
            assert!(outcomes(&p,&c.rahul).is_empty());
            assert_eq!(p.get(&outcome_open,&c.rahul).0,404);
            let rows = v3_rows(&p,&c.priya,ready_kind);
            assert_eq!(rows.len(),1);
            assert!(rows[0]["readAt"].is_null());
            assert_eq!(rows[0]["body"],"");
            assert!(!rows[0].to_string().contains(winner["output"].as_str().unwrap()));
            assert!(!rows[0].to_string().contains(v3["plan"]["id"].as_str().unwrap()));
            let row_id = rows[0]["id"].as_str().unwrap();
            let open = format!("{inbox}/{row_id}/assigned-plan-successor");
            let preview = p.ok(p.get(&open,&c.priya));
            assert_eq!(preview["version"],3);
            assert_eq!(preview["text"],v3["plan"]["output"]);
            assert_eq!(preview["notificationId"],row_id);
            assert_eq!(p.get(&open,&c.rahul).0,404);
            assert_eq!(p.get(&open,&other).0,404);
            assert_eq!(v3_rows(&p,&c.priya,ready_kind),rows);
            p.ok(p.post(&format!("{inbox}/{row_id}/read"),&c.priya,json!({})));
            let read = v3_rows(&p,&c.priya,ready_kind);
            assert!(read[0]["readAt"].is_number());
            assert_eq!(p.ok(p.post(&successor_publication,&c.rahul,publication.clone())),a);
            assert_eq!(v3_rows(&p,&c.priya,ready_kind),read);
            check_inbox_events(&p,4);
            Some((a,v3,open,preview,read))
        };
        Some((preview,winner,receipt,publication,published_child))
    } else {
        assert_eq!(p.post(&successor_path,&c.rahul,successor_input.clone()).0,409);
        None
    };

    assert_eq!(decision["receipt"]["decision"],accepted["decision"]);
    assert_eq!(decision["receipt"]["feedback"],if a_v2 == 200 { Value::Null } else { json!(second_feedback) });
    assert_eq!(decision["version"],2);
    assert_eq!(decision["receipt"]["draftId"],saved["receipt"]["id"]);
    assert_eq!(decision["receipt"]["originalResultId"],plan["plan"]["id"]);
    assert!(!decision.to_string().contains(private_revision));
    assert_eq!(p.get(&decision_path,&other).0,404);
    assert_eq!(p.ok(p.post(&decision_path,&c.priya,accepted.clone())),decision);
    assert_eq!(p.ok(p.get(&first,&c.rahul)),before);
    assert_eq!(p.ok(p.get(&change_path,&c.rahul)),receipt);
    let stale = new_card();
    let stale_plan = share(&stale,"p133-stale-plan-operation");
    let (stale_path,_) = routes(&stale,&stale_plan);
    p.ok(p.patch(&stale,&c.w.op,json!({"notes":"Modified after the review opened"})));
    assert_eq!(p.post(&stale_path,&c.priya,request(&stale_plan)).0,404);
    let raced = new_card();
    let raced_plan = share(&raced,"p133-racing-plan-operation");
    let (race_change,race_sign) = routes(&raced,&raced_plan);
    let (a,b) = std::thread::scope(|scope| {
        let a = scope.spawn(|| p.post(&race_change,&c.priya,request(&raced_plan)).0);
        let b = scope.spawn(|| p.post(&race_sign,&c.priya,sign(&raced_plan)).0);
        (a.join().unwrap(),b.join().unwrap())
    });
    assert!(matches!((a,b),(200,409)|(409,200)), "{a}, {b}");
    assert_eq!(p.ok(p.get(&raced,&c.rahul))["task"]["column"],"review");
    let first_pre_restart = p.ok(p.get(&first,&c.rahul));
    drop(p);
    let p = start_at(dir.path(),false,vec![]);
    assert_eq!(p.ok(p.get(&change_path,&c.rahul)),receipt);
    assert_eq!(p.ok(p.post(&change_path,&c.priya,request(&plan))),receipt);
    assert_eq!(p.get(&change_path,&other).0,404);
    assert_eq!(p.get(&race_change,&c.priya).0,if a == 200 { 200 } else { 404 });
    assert_eq!(p.get(&race_sign,&c.priya).0,if b == 200 { 200 } else { 404 });
    assert_eq!(p.ok(p.get(&first,&c.rahul)),first_pre_restart);
    assert_eq!(p.ok(p.get(&draft_path,&c.rahul)),saved);
    assert_eq!(p.get(&draft_path,&c.priya).0,404);
    assert_eq!(p.ok(p.post(&draft_path,&c.rahul,draft_input)),saved);
    assert_eq!(p.ok(p.get(&publication_path,&c.rahul)),published);
    assert_eq!(p.ok(p.post(&publication_path,&c.rahul,publish_input)),published);
    assert_eq!(p.ok(p.get(&decision_path,&c.priya)),decision);
    assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
    assert_eq!(p.ok(p.post(&decision_path,&c.priya,accepted.clone())),decision);
    if successor.as_ref().is_some_and(|(_,_,_,_,published)| published.is_some()) {
        assert!(outcomes(&p,&c.rahul).is_empty());
        assert_eq!(p.get(&outcome_open,&c.rahul).0,404);
    } else {
        assert_eq!(outcomes(&p,&c.rahul),outcome_read);
        assert_eq!(p.ok(p.get(&outcome_open,&c.rahul)),outcome);
    }
    if let Some((expected,winner,receipt,publication,published_child)) = &successor {
        assert_eq!(&p.ok(p.post(&successor_path,&c.rahul,successor_input.clone())),expected);
        assert_eq!(&p.ok(p.get(&successor_draft,&c.rahul)),receipt);
        assert_eq!(&p.ok(p.post(&successor_draft,&c.rahul,winner.clone())),receipt);
        assert_eq!(p.get(&successor_draft,&other).0,404);
        if let Some((published_child,v3,review_open,review_preview,ready_read)) = published_child {
            assert_eq!(&v3_rows(&p,&c.priya,ready_kind),ready_read);
            assert_eq!(&p.ok(p.get(review_open,&c.priya)),review_preview);
            assert_eq!(&p.ok(p.get(&successor_publication,&c.rahul)),published_child);
            assert_eq!(&p.ok(p.post(&successor_publication,&c.rahul,publication.clone())),published_child);
            assert_eq!(&p.ok(p.get(&successor_review,&c.priya)),v3);
            assert_eq!(v3["supportsRevisionDecision"],true);
            assert_eq!(p.ok(p.get(&first,&c.priya))["assignedPlanCompletion"],json!({"status":"awaiting-decision"}));
            let child_id = v3["plan"]["id"].as_str().unwrap();
            let decision3 = format!("{successor_review}/{child_id}/decision");
            let signed = json!({"planDigest":v3["plan"]["digest"],"workflowRevision":v3["workflowRevision"],
                "reviewedRevision":v3["reviewedRevision"],"decision":"signed-off","acknowledgment":"successor-text-plan-only"});
            let more = json!({"planDigest":v3["plan"]["digest"],"workflowRevision":v3["workflowRevision"],
                "reviewedRevision":v3["reviewedRevision"],"decision":"changes-requested",
                "acknowledgment":"successor-text-plan-changes","feedback":"Identify who runs the last check."});
            assert_eq!(p.get(&decision3,&c.rahul).0,404);
            assert_eq!(p.post(&decision3,&c.rahul,signed.clone()).0,404);
            assert_eq!(p.post(&decision3,&other,signed.clone()).0,404);
            let mut old = signed.clone(); old["planDigest"] = revised["plan"]["digest"].clone();
            assert_eq!(p.post(&decision3,&c.priya,old).0,409);
            let mut old = signed.clone(); old["acknowledgment"] = json!("revised-text-plan-only");
            assert_eq!(p.post(&decision3,&c.priya,old).0,400);
            assert_eq!(p.post(&decision3.replacen(child_id,"wrong-child",1),&c.priya,signed.clone()).0,409);
            let restore_dir = (rehearse_restore || render_restored)
                .then(|| tempfile::tempdir().expect("isolated Portal backups"));
            let take_backup = |name: &str| {
                let path = restore_dir.as_ref().unwrap().path().join(name);
                let output = std::process::Command::new("python3")
                    .args(["-B", "../../tools/portal-drill/backup.py", "--online"])
                    .arg(dir.path()).arg(&path).output().expect("run Portal backup tool");
                assert!(output.status.success(), "Portal backup failed: {}", String::from_utf8_lossy(&output.stderr));
                let manifest: Value = serde_json::from_slice(
                    &std::fs::read(path.join("backup-manifest.json")).unwrap()
                ).unwrap();
                assert_eq!(manifest["schemaVersion"], 1);
                assert_eq!(manifest["contentSha256"].as_str().unwrap().len(), 64);
                (path, manifest)
            };
            if render_restored || std::env::var("MINI_P137_RENDER_DONE").as_deref() == Ok("1") {
                let restored = render_restored.then(|| {
                    let (backup, _) = take_backup("before-rendered-signoff");
                    let restored = start_at(&backup, false, vec![]);
                    assert_eq!(restored.ok(restored.get(&successor_review, &c.priya)), *v3);
                    restored
                });
                let fixture = json!({"base":p.base,"org":c.w.org,"reviewerToken":c.priya,"otherToken":other,
                    "allocatorToken":c.w.op,"task":before["task"],"plan":plan["plan"],"mode":"successor-close","workspace":c.w.eng,
                    "project":c.w.project,"reviewerEmail":"priya@acme.test","reviewerId":reviewer,"otherEmail":"unrelated-reviewer@acme.test",
                    "workflowRevision":plan["workflowRevision"],"reviewedRevision":plan["reviewedRevision"],"feedback":feedback,
                    "versionTwo":private_revision,"draftId":revised["plan"]["id"],"versionThree":v3["plan"]["output"],
                    "successorId":child_id,"secondFeedback":second_feedback,
                    "restoredBase":restored.as_ref().map(|restored| &restored.base)});
                let result = std::process::Command::new("corepack")
                    .args(["pnpm","--filter","@mini-app/teamboard","exec","vitest","run","test/collab-ui.test.ts","-t","reviews an Agent plan on a real Portal"])
                    .current_dir(std::env::current_dir().unwrap().join("../..")).env("MINI_P110_TEAMBOARD_FIXTURE",fixture.to_string()).output().unwrap();
                let output = String::from_utf8_lossy(&result.stdout);
                assert!(result.status.success() && output.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
                    "rendered successor closure proof missing: {output}\n{}",String::from_utf8_lossy(&result.stderr));
                assert_eq!(p.ok(p.get(&first,&c.rahul))["task"]["column"],"done");
                assert_eq!(p.ok(p.get(&decision3,&c.rahul))["receipt"]["decision"],"signed-off");
                assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
                if let Some(restored) = restored {
                    assert_eq!(restored.get(&decision3, &c.priya).0, 404);
                    assert_eq!(restored.ok(restored.get(&first, &c.priya))["task"]["column"], "review");
                    println!("P142: rendered 404 from restored Portal retained reviewer check without a write");
                }
                return;
            }
            let before_signoff = restore_dir.as_ref().map(|_| take_backup("before-signoff"));
            let finish3 = restore_dir.is_some() || std::env::var("MINI_P137_CLOSE").as_deref() == Ok("1");
            let (winner,other_choice) = if finish3 { (signed,more) } else { (more,signed) };
            let (a,b) = std::thread::scope(|scope| {
                let a = scope.spawn(|| p.ok(p.post(&decision3,&c.priya,winner.clone())));
                let b = scope.spawn(|| p.ok(p.post(&decision3,&c.priya,winner.clone())));
                (a.join().unwrap(),b.join().unwrap())
            });
            assert_eq!(a,b);
            assert_eq!(a["kind"],"assigned-plan-successor-decision");
            assert_eq!(a["version"],3);
            assert_eq!(a["parentId"],revised["plan"]["id"]);
            assert_eq!(a["receipt"]["draftId"],child_id);
            assert_eq!(a["receipt"]["decision"],winner["decision"]);
            assert_eq!(p.ok(p.get(&decision3,&c.rahul)),a);
            assert_eq!(p.get(&decision3,&other).0,404);
            assert_eq!(p.post(&decision3,&c.priya,other_choice).0,409);
            assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
            assert_eq!(p.ok(p.get(&first,&c.rahul))["task"]["column"],"review");
            check_inbox_events(&p,1);
            assert!(v3_rows(&p,&c.priya,ready_kind).is_empty());
            assert_eq!(p.get(review_open,&c.priya).0,404);
            let rows = v3_rows(&p,&c.rahul,outcome_kind);
            assert_eq!(rows.len(),1);
            assert_eq!(rows[0]["body"],"");
            assert!(rows[0]["readAt"].is_null());
            assert!(v3_rows(&p,&other,outcome_kind).is_empty());
            let row_id = rows[0]["id"].as_str().unwrap();
            let open = format!("{inbox}/{row_id}/assigned-plan-successor-outcome");
            let receipt = p.ok(p.get(&open,&c.rahul));
            assert_eq!(receipt["version"],3);
            assert_eq!(receipt["decision"],winner["decision"]);
            assert_eq!(receipt["feedback"],a["receipt"]["feedback"]);
            assert_eq!(p.get(&open,&c.priya).0,404);
            assert_eq!(p.get(&open,&other).0,404);
            assert_eq!(v3_rows(&p,&c.rahul,outcome_kind),rows);
            if finish3 {
                let current = p.ok(p.get(&first,&c.priya));
                let proof = &current["assignedPlanCompletion"]["reviewedRevision"];
                assert_eq!(current["assignedPlanCompletion"]["status"],"signed-off");
                assert_ne!(proof,&v3["reviewedRevision"]);
                let after_signoff = restore_dir.as_ref().map(|_| take_backup("after-signoff-before-done"));
                assert_eq!(p.patch(&first,&c.priya,close(&v3["reviewedRevision"])).0,409);
                assert_eq!(p.patch(&first,&other,close(proof)).0,409);
                assert_eq!(p.ok(p.patch(&first,&c.priya,close(proof)))["task"]["column"],"done");
                let proof = proof.as_str().unwrap();
                let workflow = plan["workflowRevision"].as_str().unwrap();
                let path = format!("{first}/completion-receipt?taskRevision={proof}&workflowRevision={workflow}");
                let receipt = p.ok(p.get(&path,&c.priya));
                assert!(receipt["receipt"]["recordedAt"].is_number());
                assert!(p.ok(p.get(&path,&c.rahul))["receipt"].is_null());
                drop(p);
                let p = start_at(dir.path(),false,vec![]);
                assert_eq!(p.ok(p.get(&path,&c.priya)),receipt);
                assert_eq!(p.ok(p.get(&decision3,&c.rahul)),a);
                assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
                if let (Some((before, before_id)), Some((after, after_id))) = (before_signoff, after_signoff) {
                    assert_ne!(before_id["backupId"], after_id["backupId"]);
                    assert_ne!(before_id["contentSha256"], after_id["contentSha256"]);
                    let earlier = start_at(&before, false, vec![]);
                    for token in [&c.rahul, &c.priya] {
                        assert_eq!(earlier.get(&decision3, token).0, 404);
                        assert_eq!(earlier.ok(earlier.get(&decision_path, token)), decision);
                    }
                    assert_eq!(earlier.ok(earlier.get(&successor_review, &c.priya)), *v3);
                    assert_eq!(earlier.get(&open, &c.rahul).0, 404);
                    assert_eq!(earlier.ok(earlier.get(review_open, &c.priya)), *review_preview);
                    let card = earlier.ok(earlier.get(&first, &c.priya));
                    assert_eq!(card["task"]["column"], "review");
                    assert_eq!(card["assignedPlanCompletion"]["status"], "awaiting-decision");
                    assert_eq!(earlier.patch(&first, &c.priya, close(&json!(proof))).0, 409);
                    assert_eq!(earlier.get(&decision3, &c.priya).0, 404);
                    let later = start_at(&after, false, vec![]);
                    for token in [&c.rahul, &c.priya] {
                        assert_eq!(later.ok(later.get(&decision3, token)), a);
                        assert_eq!(later.ok(later.get(&decision_path, token)), decision);
                    }
                    assert_eq!(later.get(&decision3, &other).0, 404);
                    assert_eq!(later.get(&open, &other).0, 404);
                    let card = later.ok(later.get(&first, &c.priya));
                    assert_eq!(card["task"]["column"], "review");
                    assert_eq!(card["assignedPlanCompletion"]["reviewedRevision"], proof);
                    assert!(later.ok(later.get(&path, &c.priya))["receipt"].is_null());
                    assert_eq!(p.ok(p.get(&first, &c.priya))["task"]["column"], "done");
                    if render_signed_restore {
                        let fixture = json!({"base":later.base,"org":c.w.org,"reviewerToken":c.priya,"otherToken":other,
                            "allocatorToken":c.w.op,"task":card["task"],"plan":plan["plan"],"mode":"successor-close","workspace":c.w.eng,
                            "project":c.w.project,"reviewerEmail":"priya@acme.test","reviewerId":reviewer,"otherEmail":"unrelated-reviewer@acme.test",
                            "workflowRevision":plan["workflowRevision"],"reviewedRevision":plan["reviewedRevision"],"feedback":feedback,
                            "versionTwo":private_revision,"draftId":revised["plan"]["id"],"versionThree":v3["plan"]["output"],
                            "successorId":child_id,"secondFeedback":second_feedback,"restoredSignedProof":proof});
                        let result = std::process::Command::new("corepack")
                            .args(["pnpm","--filter","@mini-app/teamboard","exec","vitest","run","test/collab-ui.test.ts","-t","reviews an Agent plan on a real Portal"])
                            .current_dir(std::env::current_dir().unwrap().join("../..")).env("MINI_P110_TEAMBOARD_FIXTURE",fixture.to_string()).output().unwrap();
                        let output = String::from_utf8_lossy(&result.stdout);
                        assert!(result.status.success() && output.lines().any(|line| line.contains("Tests") && line.contains("1 passed")),
                            "rendered restored sign-off proof missing: {output}\n{}",String::from_utf8_lossy(&result.stderr));
                        assert_eq!(later.ok(later.get(&decision3,&c.priya)),a);
                        assert_eq!(later.ok(later.get(&first,&c.priya))["task"]["column"],"review");
                        assert!(later.ok(later.get(&path,&c.priya))["receipt"].is_null());
                        println!("P141: fresh Team Board loaded exact backup sign-off without submitting or closing");
                    }
                    println!("P141: earlier backup lacks sign-off; later backup retains sign-off only; original still Done");
                }
                return;
            }
            let updates = p.ok(p.get(&first,&c.priya));
            assert_eq!(updates["assignedPlanCompletion"],json!({"status":"changes-requested"}));
            blocked(&p);
        }
    }
    let current = p.ok(p.get(&first,&c.priya));
    let finish = &current["assignedPlanCompletion"];
    assert_eq!(current["task"]["column"],"review");
    if accepted["decision"] == "signed-off" {
        assert_eq!(finish["status"],"signed-off");
        let proof = &finish["reviewedRevision"];
        assert!(proof.as_str().is_some_and(|s| s.len() == 64));
        assert_ne!(proof,&plan["reviewedRevision"]);
        assert_eq!(p.patch(&first,&c.priya,close(&plan["reviewedRevision"])).0,409);
        assert_eq!(p.patch(&first,&c.rahul,close(proof)).0,409);
        assert_eq!(p.patch(&first,&c.priya,close(&json!("a".repeat(64)))).0,409);
        assert_eq!(p.patch(&neighbor,&c.priya,close(proof)).0,409);
        if std::env::var("MINI_P135_SIGNOFF").as_deref() == Ok("1") {
            assert_eq!(p.ok(p.patch(&first,&c.priya,close(proof)))["task"]["column"],"done");
            let proof = proof.as_str().unwrap();
            let workflow = plan["workflowRevision"].as_str().unwrap();
            let path = format!("{first}/completion-receipt?taskRevision={proof}&workflowRevision={workflow}");
            let completion = p.ok(p.get(&path,&c.priya));
            assert!(completion["receipt"]["recordedAt"].as_i64().is_some());
            assert!(p.ok(p.get(&path,&c.rahul))["receipt"].is_null());
            drop(p);
            let p = start_at(dir.path(),false,vec![]);
            assert_eq!(p.ok(p.get(&path,&c.priya)),completion);
            assert!(outcomes(&p,&c.rahul).is_empty());
            assert_eq!(p.get(&outcome_open,&c.rahul).0,404);
            assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
            assert_eq!(p.ok(p.get(&neighbor,&c.rahul)),neighbor_before);
            return;
        }
    } else {
        assert_eq!(finish,&json!({"status":"changes-requested"}));
        blocked(&p);
    }
    let changed_reviewer = p.ok(p.get("/me",&other))["user"]["id"].clone();
    p.ok(p.put(&format!("{project}/apps/dev.mini.teamboard/config"),&c.w.op,json!({"values":{
        "columns":columns,"reviewWorkflow":{"reviewColumn":"review","doneColumn":"done","reviewerId":changed_reviewer,"requireExactReview":true}
    }})));
    assert_eq!(p.post(&revision_preview_path,&c.rahul,preview_input.clone()).0,409);
    assert_eq!(p.get(&published_route,&c.priya).0,404);
    assert_eq!(p.get(&published_route,&other).0,404);
    assert_eq!(p.post(&decision_path,&other,accepted).0,404);
    assert!(outcomes(&p,&c.rahul).is_empty());
    assert_eq!(p.get(&outcome_open,&c.rahul).0,404);
    assert_eq!(p.post(&successor_path,&c.rahul,successor_input.clone()).0,409);
    if let Some((_,winner,receipt,publication,published_child)) = &successor {
        assert_eq!(p.post(&successor_draft,&c.rahul,winner.clone()).0,409);
        assert_eq!(&p.ok(p.get(&successor_draft,&c.rahul)),receipt);
        assert_eq!(p.get(&successor_review,&c.priya).0,404);
        assert_eq!(p.get(&successor_review,&other).0,404);
        if let Some((historical,_,review_open,_,_)) = published_child {
            assert_eq!(p.get(review_open,&c.priya).0,404);
            assert_eq!(&p.ok(p.get(&successor_publication,&c.rahul)),historical);
        } else {
            assert_eq!(p.post(&successor_publication,&c.rahul,publication.clone()).0,409);
            assert_eq!(p.get(&successor_publication,&c.rahul).0,404);
        }
    }
    assert_eq!(p.ok(p.get(&decision_path,&c.rahul)),decision);
    assert_eq!(p.ok(p.get(&publication_path,&c.rahul)),published);
    p.ok(p.patch(&first,&c.w.op,json!({"assignee":format!("user:{}",reviewer)})));
    assert_eq!(p.post(&revision_preview_path,&c.rahul,preview_input.clone()).1["error"]["detail"]["reason"],"assigned_agent_revision_owner_changed");
    assert_eq!(p.post(&revision_preview_path,&c.priya,preview_input).0,404);
    let old_owner = p.post(&successor_path,&c.rahul,successor_input.clone());
    assert_eq!(old_owner.0,409);
    assert_eq!(old_owner.1["error"]["detail"]["reason"],"assigned_agent_successor_owner_changed");
    assert_eq!(p.post(&successor_path,&c.priya,successor_input).0,404);
    assert_eq!(p.ok(p.get(&change_path,&c.rahul)),receipt);
}
