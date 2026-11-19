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
    let t = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.rahul, json!({"title": "Shipped", "assignee": rahul, "column": "done"})));
    assert!(t["task"]["id"].is_string());
    let mine = me(&c.rahul);
    assert_eq!(mine["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "Shipped").unwrap()["done"], true);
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
    // vinny has tasks of his own; Lena (guest in Support only) cannot see the Engineering board
    let mine = p.ok(p.get(&format!("/orgs/{}/tasks?assignee=me", creds.org_id), &vinny));
    assert!(!mine["tasks"].as_array().unwrap().is_empty());
    let lena = login(&p, "lena@acme.test");
    assert_eq!(p.get(&format!("/projects/{mini14}/board"), &lena).0, 404);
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
