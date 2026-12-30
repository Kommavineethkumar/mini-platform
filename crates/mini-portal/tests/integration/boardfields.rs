//! Team board custom fields, workflow columns and templates over HTTP.

use crate::common;
use common::*;
use serde_json::{json, Value};

const APP: &str = "dev.mini.teamboard";

struct Z {
    p: TestPortal,
    c: Crew,
    priya_id: String,
}

fn z() -> Z {
    let p = start();
    let c = crew(&p);
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();
    Z { p, c, priya_id }
}

impl Z {
    fn ws(&self) -> String {
        format!("/workspaces/{}", self.c.w.eng)
    }
    fn pj(&self) -> String {
        format!("/projects/{}", self.c.w.project)
    }
    fn cfg_ws(&self) -> String {
        format!("{}/apps/{APP}/config", self.ws())
    }
    /// Sets the Engineering workspace's fields as its admin.
    fn set_fields(&self, fields: Value) -> Resp {
        self.p.put(&self.cfg_ws(), &self.c.priya, json!({"values": {"fields": fields}}))
    }
    fn board(&self, token: &str) -> Value {
        self.p.ok(self.p.get(&format!("{}/board", self.ws()), token))
    }
    fn create(&self, token: &str, body: Value) -> Resp {
        self.p.post(&format!("{}/tasks", self.ws()), token, body)
    }
}

fn all_types() -> Value {
    json!([
        {"id": "summary", "name": "Summary", "type": "text"},
        {"id": "details", "name": "Details", "type": "longtext"},
        {"id": "points", "name": "Points", "type": "number", "min": 0, "max": 100},
        {"id": "size", "name": "Size", "type": "select", "options": [
            {"id": "s", "label": "Small", "color": "green"}, {"id": "l", "label": "Large", "color": "red"}]},
        {"id": "parts", "name": "Parts", "type": "multiselect", "options": [{"id": "a", "label": "A"}, {"id": "b", "label": "B"}]},
        {"id": "start", "name": "Start", "type": "date"},
        {"id": "owner", "name": "Owner", "type": "person"},
        {"id": "bot", "name": "Bot", "type": "agent"},
        {"id": "blocked", "name": "Blocked", "type": "checkbox"},
        {"id": "link", "name": "Link", "type": "url"},
        {"id": "tags", "name": "Tags", "type": "tags"}
    ])
}

#[test]
fn a_fresh_org_gets_the_simple_template() {
    let z = z();
    let b = z.board(&z.c.rahul);
    assert_eq!(b["board"]["template"], "simple");
    assert_eq!(b["board"]["onboarded"], false);
    let names: Vec<&str> = b["board"]["fields"].as_array().unwrap().iter().map(|f| f["name"].as_str().unwrap()).collect();
    assert_eq!(names, ["Priority"]);
    assert_eq!(b["board"]["cardFields"], json!(["priority"]));
    assert_eq!(b["board"]["sources"]["fields"], "default");
    // the only field works by name or id, and a label is as good as an id
    let t = z.p.ok(z.create(&z.c.rahul, json!({"title": "A", "fields": {"Priority": "High"}})));
    assert_eq!(t["task"]["fields"], json!({"priority": "high"}));
    let t2 = z.p.ok(z.create(&z.c.rahul, json!({"title": "B", "fields": {"priority": "low"}})));
    assert_eq!(t2["task"]["fields"], json!({"priority": "low"}));
    // a task with no values has an empty map
    assert_eq!(z.p.ok(z.create(&z.c.rahul, json!({"title": "C"})))["task"]["fields"], json!({}));
}

#[test]
fn all_eleven_field_types_store_typed_values() {
    let z = z();
    z.p.ok(z.set_fields(all_types()));
    let b = z.board(&z.c.rahul);
    assert_eq!(b["board"]["fields"].as_array().unwrap().len(), 11);
    assert_eq!(b["board"]["sources"]["fields"], "workspace");
    let made = z.p.ok(z.create(
        &z.c.rahul,
        json!({"title": "Everything", "fields": {
            "Summary": " short ", "details": "line 1\nline 2", "points": "5", "Size": "Small", "parts": ["a", "B", "a"],
            "start": "2026-12-01", "owner": "priya@acme.test", "bot": "agent:Release bot", "blocked": false,
            "link": "https://example.com/x", "tags": ["x", "X", " y "]}}),
    ));
    assert_eq!(
        made["task"]["fields"],
        json!({"summary": "short", "details": "line 1\nline 2", "points": 5, "size": "s", "parts": ["a", "b"], "start": "2026-12-01",
               "owner": z.priya_id, "bot": "Release bot", "blocked": false, "link": "https://example.com/x", "tags": ["x", "y"]})
    );
    // it reads back the same, from the board and from the task
    let id = made["task"]["id"].as_str().unwrap();
    assert_eq!(z.p.ok(z.p.get(&format!("/tasks/{id}"), &z.c.lena))["task"]["fields"], made["task"]["fields"]);
    // PATCH changes only the keys it names; null clears
    let t = z.p.ok(z.p.patch(&format!("/tasks/{id}"), &z.c.rahul, json!({"fields": {"points": 8, "Size": null}})));
    assert_eq!(t["task"]["fields"]["points"], 8);
    assert!(t["task"]["fields"].get("size").is_none());
    assert_eq!(t["task"]["fields"]["summary"], "short");
    let a = z.p.ok(z.p.get(&format!("/orgs/{}/audit?action=task.update", z.c.w.org), &z.c.w.op));
    let mut keys: Vec<String> = a["audit"][0]["detail"]["fields"].as_array().unwrap().iter().map(|k| k.as_str().unwrap().to_string()).collect();
    keys.sort();
    assert_eq!(keys, ["field:points", "field:size"]);
    // the org-wide list carries them too
    let all = z.p.ok(z.p.get(&format!("/orgs/{}/tasks", z.c.w.org), &z.c.rahul));
    assert_eq!(all["tasks"][0]["fields"]["points"], 8);
}

#[test]
fn bad_values_are_refused_in_plain_words() {
    let z = z();
    z.p.ok(z.set_fields(all_types()));
    let bad = |fields: Value| {
        let (st, v) = z.create(&z.c.rahul, json!({"title": "x", "fields": fields}));
        assert_eq!(st, 400, "{fields} -> {v}");
        v["error"]["message"].as_str().unwrap().to_string()
    };
    assert!(bad(json!({"points": 101})).contains("between 0 and 100"));
    assert!(bad(json!({"points": "lots"})).contains("number"));
    assert!(bad(json!({"size": "Huge"})).contains("Options: Small, Large"));
    assert!(bad(json!({"parts": ["a", "z"]})).contains("not an option"));
    assert!(bad(json!({"start": "2026-02-30"})).contains("2026-11-30"));
    assert!(bad(json!({"link": "ftp://example.com"})).contains("http"));
    assert!(bad(json!({"link": "javascript:alert(1)"})).contains("http"));
    assert!(bad(json!({"blocked": "yes"})).contains("true or false"));
    assert!(bad(json!({"summary": 5})).contains("text"));
    assert!(bad(json!({"nope": 1})).contains("no field 'nope'"));
    assert!(bad(json!({"owner": "lena@acme.test"})).contains("not a member"), "a guest cannot own work");
    assert!(bad(json!({"owner": "olga@acme.test"})).contains("not a member"), "nor someone outside the workspace");
    assert!(bad(json!({"owner": "nobody"})).contains("not a member"));
    assert!(bad(json!({"tags": (0..13).map(|i| format!("t{i}")).collect::<Vec<_>>()})).contains("12"));
    assert!(bad(json!({"summary": "x".repeat(201)})).contains("200"));
    // nothing half-written
    assert_eq!(z.board(&z.c.rahul)["tasks"].as_array().unwrap().len(), 0);
    // fields of a task need write access
    let t = z.p.ok(z.create(&z.c.rahul, json!({"title": "ok", "fields": {"points": 1}})));
    let id = t["task"]["id"].as_str().unwrap();
    assert_eq!(z.p.patch(&format!("/tasks/{id}"), &z.c.lena, json!({"fields": {"points": 2}})).0, 403);
    assert_eq!(z.p.patch(&format!("/tasks/{id}"), &z.c.outsider, json!({"fields": {"points": 2}})).0, 404);
}

#[test]
fn required_fields_and_defaults() {
    let z = z();
    let old = z.p.ok(z.create(&z.c.rahul, json!({"title": "made before"})));
    z.p.ok(z.set_fields(json!([
        {"id": "sev", "name": "Severity", "type": "select", "required": true, "options": [{"id": "minor", "label": "Minor"}, {"id": "major", "label": "Major"}]},
        {"id": "env", "name": "Environment", "type": "text", "default": "prod"}
    ])));
    let (st, v) = z.create(&z.c.rahul, json!({"title": "x"}));
    assert_eq!(st, 400);
    assert!(v["error"]["message"].as_str().unwrap().contains("Severity is required"));
    let t = z.p.ok(z.create(&z.c.rahul, json!({"title": "x", "fields": {"Severity": "Major"}})));
    assert_eq!(t["task"]["fields"], json!({"sev": "major", "env": "prod"}));
    let id = t["task"]["id"].as_str().unwrap();
    // a required value cannot be cleared; an optional one can
    assert_eq!(z.p.patch(&format!("/tasks/{id}"), &z.c.rahul, json!({"fields": {"sev": null}})).0, 400);
    let t = z.p.ok(z.p.patch(&format!("/tasks/{id}"), &z.c.rahul, json!({"fields": {"env": null}})));
    assert_eq!(t["task"]["fields"], json!({"sev": "major"}));
    // the task made before the field existed can still be edited, and moved
    let oid = old["task"]["id"].as_str().unwrap();
    z.p.ok(z.p.patch(&format!("/tasks/{oid}"), &z.c.rahul, json!({"title": "renamed", "column": "doing"})));
    // a bad default is refused when the fields are saved
    assert_eq!(z.set_fields(json!([{"id": "a", "name": "A", "type": "select", "options": [{"label": "X"}], "default": "Y"}])).0, 400);
}

#[test]
fn hiding_removing_retyping_and_deleting_options_never_loses_values() {
    let z = z();
    let sizes = |opts: Value, kind: &str| json!([{"id": "size", "name": "Size", "type": kind, "options": opts}, {"id": "note", "name": "Note", "type": "text"}]);
    let opts = json!([{"id": "s", "label": "Small"}, {"id": "l", "label": "Large"}]);
    z.p.ok(z.set_fields(sizes(opts.clone(), "select")));
    let t = z.p.ok(z.create(&z.c.rahul, json!({"title": "t", "fields": {"size": "l", "note": "keep me"}})));
    let id = t["task"]["id"].as_str().unwrap().to_string();
    let read = || z.p.ok(z.p.get(&format!("/tasks/{id}"), &z.c.rahul))["task"]["fields"].clone();
    assert_eq!(read(), json!({"size": "l", "note": "keep me"}));

    // an option is deleted: the value is not shown, an edit of another field does not touch it
    z.p.ok(z.set_fields(sizes(json!([{"id": "s", "label": "Small"}]), "select")));
    assert_eq!(read(), json!({"note": "keep me"}));
    z.p.ok(z.p.patch(&format!("/tasks/{id}"), &z.c.rahul, json!({"fields": {"note": "still here"}})));
    // …and the option coming back brings the value back
    z.p.ok(z.set_fields(sizes(opts.clone(), "select")));
    assert_eq!(read(), json!({"size": "l", "note": "still here"}));
    // choosing the deleted option is refused while it is gone
    z.p.ok(z.set_fields(sizes(json!([{"id": "s", "label": "Small"}]), "select")));
    assert_eq!(z.p.patch(&format!("/tasks/{id}"), &z.c.rahul, json!({"fields": {"size": "l"}})).0, 400);

    // the type changes: single select -> multi select reads as a list of one
    z.p.ok(z.set_fields(sizes(opts.clone(), "multiselect")));
    assert_eq!(read()["size"], json!(["l"]));
    // -> number: the value no longer fits, is not shown, and survives
    z.p.ok(z.set_fields(sizes(json!([]), "number")));
    assert!(read().get("size").is_none());
    z.p.ok(z.set_fields(sizes(opts.clone(), "select")));
    assert_eq!(read()["size"], "l");

    // hiding keeps the field in the set (flagged) and the value readable by clients that want it
    let mut f = sizes(opts.clone(), "select");
    f[0]["hidden"] = json!(true);
    z.p.ok(z.set_fields(f));
    assert_eq!(z.board(&z.c.rahul)["board"]["fields"][0]["hidden"], true);
    assert_eq!(read()["size"], "l");
    // removing the field takes it out of the board; adding it back restores the value
    z.p.ok(z.set_fields(json!([{"id": "note", "name": "Note", "type": "text"}])));
    assert!(read().get("size").is_none());
    assert_eq!(z.p.patch(&format!("/tasks/{id}"), &z.c.rahul, json!({"fields": {"size": "l"}})).0, 400);
    z.p.ok(z.set_fields(sizes(opts, "select")));
    assert_eq!(read()["size"], "l");
}

/// A card keeps what a field held before its type changed or an option went. The person who opens it sees none of that, so
/// giving the field a value is no conflict with a teammate.
#[test]
fn a_value_nobody_sees_any_more_is_no_conflict() {
    let z = z();
    let fields = |size: &str, parts: Value| json!([{"id": "size", "name": "Size", "type": size}, {"id": "parts", "name": "Parts", "type": "multiselect", "options": parts}]);
    let (a, b, c) = (json!({"id": "a", "label": "A"}), json!({"id": "b", "label": "B"}), json!({"id": "c", "label": "C"}));
    z.p.ok(z.set_fields(fields("text", json!([a, b, c]))));
    let id = z.p.ok(z.create(&z.c.rahul, json!({"title": "t", "fields": {"size": "three days", "parts": ["a", "b"]}})))["task"]["id"].as_str().unwrap().to_string();
    z.p.ok(z.set_fields(fields("number", json!([a, c]))));
    let read = || z.p.ok(z.p.get(&format!("/tasks/{id}"), &z.c.rahul))["task"].clone();
    let seen = read();
    assert_eq!(seen["fields"], json!({"parts": ["a"]}));
    let save = |fields: Value| z.p.patch(&format!("/tasks/{id}"), &z.c.rahul, json!({"fields": fields, "base": {"fields": seen["fields"]}}));
    z.p.ok(save(json!({"size": 3})));
    z.p.ok(save(json!({"parts": ["a", "c"]})));
    assert_eq!(read()["fields"], json!({"size": 3, "parts": ["a", "c"]}));
    // what somebody changed since is one still, told as it is shown
    let (status, body) = save(json!({"size": 8}));
    assert_eq!((status, &body["error"]["detail"]["current"]["size"]), (409, &json!(3)), "{body}");
}

#[test]
fn tasks_filter_by_field_value() {
    let z = z();
    z.p.ok(z.set_fields(all_types()));
    for (title, f) in [
        ("a", json!({"size": "s", "parts": ["a"], "owner": "priya@acme.test", "blocked": true, "tags": ["x"]})),
        ("b", json!({"size": "l", "parts": ["a", "b"]})),
        ("c", json!({})),
    ] {
        z.p.ok(z.create(&z.c.rahul, json!({"title": title, "fields": f})));
    }
    let titles = |q: &str| -> Vec<String> {
        let v = z.p.ok(z.p.get(&format!("{}/board?field={}", z.ws(), q), &z.c.rahul));
        v["tasks"].as_array().unwrap().iter().map(|t| t["title"].as_str().unwrap().to_string()).collect()
    };
    assert_eq!(titles("size:Large"), ["b"]);
    assert_eq!(titles("Size:s"), ["a"]);
    assert_eq!(titles("parts:a"), ["a", "b"]);
    assert_eq!(titles("parts:B"), ["b"]);
    assert_eq!(titles("size:none"), ["c"]);
    assert_eq!(titles("blocked:true"), ["a"]);
    assert_eq!(titles("tags:X"), ["a"]);
    assert_eq!(titles(&format!("owner:{}", z.priya_id)), ["a"]);
    assert_eq!(z.p.get(&format!("{}/board?field=nope:1", z.ws()), &z.c.rahul).0, 400);
    assert_eq!(z.p.get(&format!("{}/board?field=size", z.ws()), &z.c.rahul).0, 400);
}

#[test]
fn only_board_admins_change_the_setup_and_the_columns_stay_safe() {
    let z = z();
    let cfg = z.cfg_ws();
    assert_eq!(z.p.put(&cfg, &z.c.rahul, json!({"values": {"fields": []}})).0, 403);
    assert_eq!(z.p.put(&cfg, &z.c.lena, json!({"values": {"fields": []}})).0, 403);
    let b = z.board(&z.c.priya);
    assert_eq!(b["can"]["columns"], true);
    assert_eq!(b["can"]["levels"], json!({"org": false, "workspace": true, "project": false}));
    assert_eq!(z.board(&z.c.rahul)["can"]["columns"], false);
    assert_eq!(z.board(&z.c.w.op)["can"]["levels"]["org"], true);

    // a column with tasks cannot be dropped through the setup either
    z.p.ok(z.create(&z.c.rahul, json!({"title": "t", "column": "doing"})));
    let (st, v) = z.p.put(&cfg, &z.c.priya, json!({"values": {"columns": [{"id": "todo", "name": "To do"}, {"id": "done", "name": "Done"}]}}));
    assert_eq!(st, 409, "{v}");
    assert_eq!(v["error"]["detail"]["reason"], "columns_in_use");
    assert_eq!(v["error"]["detail"]["columns"][0]["name"], "Doing");
    // renaming keeps the id, so it is fine; ids are made for new columns
    let r = z.p.ok(z.p.put(&cfg, &z.c.priya, json!({"values": {"columns": [{"id": "todo", "name": "Backlog"}, {"id": "doing", "name": "Active"}, {"name": "Shipped"}]}})));
    let cols: Vec<(String, String)> = r["values"]["columns"].as_array().unwrap().iter().map(|c| (c["id"].as_str().unwrap().into(), c["name"].as_str().unwrap().into())).collect();
    assert_eq!(cols[2], ("shipped".to_string(), "Shipped".to_string()));
    // the legacy columns endpoint writes the same place
    z.p.ok(z.p.put(&format!("{}/board", z.ws()), &z.c.priya, json!({"columns": [{"id": "todo", "name": "Queue"}, {"id": "doing", "name": "Active"}]})));
    assert_eq!(z.p.ok(z.p.get(&cfg, &z.c.priya))["layers"]["workspace"]["columns"][0]["name"], "Queue");
    // a field set that is malformed is refused whole
    assert_eq!(z.set_fields(json!([{"name": "Due", "type": "date"}])).0, 400, "built-in names are taken");
    assert_eq!(z.set_fields(json!([{"name": "A", "type": "text"}, {"name": "a", "type": "text"}])).0, 400);
    assert_eq!(z.set_fields(json!((0..31).map(|i| json!({"name": format!("F{i}"), "type": "text"})).collect::<Vec<_>>())).0, 400);
    assert_eq!(z.p.put(&cfg, &z.c.priya, json!({"values": {"cardFields": ["a", "b", "c"]}})).0, 400);
}

#[test]
fn a_project_board_follows_its_workspace_until_it_has_a_setup_of_its_own() {
    let z = z();
    z.p.ok(z.set_fields(all_types()));
    let pj = z.p.ok(z.p.get(&format!("{}/board", z.pj()), &z.c.rahul));
    assert_eq!(pj["board"]["fields"].as_array().unwrap().len(), 11);
    assert_eq!(pj["board"]["sources"]["fields"], "workspace");
    // the project overrides the fields; the workspace is untouched
    let (_, mid) = (0, z.c.rahul_id.clone());
    z.p.ok(z.p.put(&format!("{}/members", z.pj()), &z.c.w.op, json!({"members": [{"userId": mid, "role": "manager"}]})));
    z.p.ok(z.p.put(&format!("{}/apps/{APP}/config", z.pj()), &z.c.rahul, json!({"values": {"fields": [{"id": "x", "name": "X", "type": "text"}]}})));
    let pj = z.p.ok(z.p.get(&format!("{}/board", z.pj()), &z.c.rahul));
    assert_eq!(pj["board"]["fields"].as_array().unwrap().len(), 1);
    assert_eq!(pj["board"]["sources"]["fields"], "project");
    assert_eq!(pj["can"]["levels"], json!({"org": false, "workspace": false, "project": true}));
    assert_eq!(z.board(&z.c.rahul)["board"]["fields"].as_array().unwrap().len(), 11);
    // "reset to inherited" at the project
    z.p.ok(z.p.put(&format!("{}/apps/{APP}/config", z.pj()), &z.c.rahul, json!({"values": {"fields": null}})));
    assert_eq!(z.p.ok(z.p.get(&format!("{}/board", z.pj()), &z.c.rahul))["board"]["fields"].as_array().unwrap().len(), 11);
}

// ---------------------------------------------------------------- templates

fn names(v: &Value) -> Vec<String> {
    v.as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap().to_string()).collect()
}

#[test]
fn four_templates_ship_and_an_org_admin_applies_one_to_the_org() {
    let z = z();
    let tpls = z.p.ok(z.p.get(&format!("/orgs/{}/board-templates", z.c.w.org), &z.c.rahul));
    let list = tpls["templates"].as_array().unwrap();
    assert_eq!(names(&tpls["templates"]), ["Simple", "Software team", "Support desk", "Marketing"]);
    assert!(list.iter().all(|t| t["builtin"] == true && t["columns"].as_array().unwrap().len() >= 4));
    let sw = &list[1];
    assert_eq!(names(&sw["fields"]), ["Type", "Priority", "Story points", "Sprint", "Component"]);
    assert_eq!(names(&list[2]["fields"]), ["Priority", "Customer", "Channel", "SLA due"]);
    assert_eq!(names(&list[3]["fields"]), ["Channel", "Campaign", "Publish date", "Owner"]);

    let apply = |token: &str, id: &str, body: Value| z.p.post(&format!("/orgs/{}/board-templates/{id}/apply", z.c.w.org), token, body);
    // members and workspace admins cannot set the org default
    assert_eq!(apply(&z.c.rahul, "support", json!({"level": "org"})).0, 403);
    assert_eq!(apply(&z.c.priya, "support", json!({"level": "org"})).0, 403);
    assert_eq!(apply(&z.c.w.op, "nope", json!({"level": "org"})).0, 404);
    assert_eq!(apply(&z.c.w.op, "support", json!({"level": "workspace"})).0, 400, "needs a workspace id");
    let r = z.p.ok(apply(&z.c.w.op, "support", json!({"level": "org"})));
    assert_eq!(r["applied"]["template"], "support");
    assert_eq!(r["config"]["values"]["onboarded"], true);
    // both workspaces now use it
    let eng = z.board(&z.c.rahul);
    assert_eq!(names(&eng["board"]["fields"]), ["Priority", "Customer", "Channel", "SLA due"]);
    assert_eq!(eng["board"]["sources"]["fields"], "org");
    assert_eq!(names(&eng["board"]["columns"]), ["New", "Open", "Waiting on customer", "Resolved"]);
    assert_eq!(eng["board"]["onboarded"], true);
    // a workspace admin applies another template to their workspace only
    let r = z.p.ok(apply(&z.c.priya, "marketing", json!({"level": "workspace", "workspaceId": z.c.w.eng})));
    assert_eq!(r["config"]["sources"]["fields"], "workspace");
    assert_eq!(names(&z.board(&z.c.rahul)["board"]["fields"]), ["Channel", "Campaign", "Publish date", "Owner"]);
    let sup = z.p.ok(z.p.get(&format!("/workspaces/{}/board", z.c.w.support), &z.c.w.op));
    assert_eq!(names(&sup["board"]["fields"]), ["Priority", "Customer", "Channel", "SLA due"]);
    // …but not to a workspace they do not run
    assert_eq!(apply(&z.c.priya, "marketing", json!({"level": "workspace", "workspaceId": z.c.w.support})).0, 404);
    // both applications are in the audit log
    let a = z.p.ok(z.p.get(&format!("/orgs/{}/audit?action=board.template.apply", z.c.w.org), &z.c.w.op));
    assert_eq!(a["audit"].as_array().unwrap().len(), 2);
    assert_eq!(a["audit"][0]["detail"]["template"], "marketing");
    assert_eq!(a["audit"][0]["detail"]["level"], "workspace");
}

#[test]
fn applying_a_template_never_strands_tasks() {
    let z = z();
    let apply = |body: Value| z.p.post(&format!("/orgs/{}/board-templates/support/apply", z.c.w.org), &z.c.priya, body);
    z.p.ok(z.create(&z.c.rahul, json!({"title": "on the workspace board", "column": "doing"})));
    z.p.ok(z.p.post(&format!("{}/tasks", z.pj()), &z.c.rahul, json!({"title": "on the project board", "column": "review"})));
    z.p.ok(z.create(&z.c.rahul, json!({"title": "stays", "column": "todo"})));
    let body = json!({"level": "workspace", "workspaceId": z.c.w.eng});

    // 'Doing' and 'Review' do not exist in Support desk: refused, and told where
    let (st, v) = apply(body.clone());
    assert_eq!(st, 409, "{v}");
    assert_eq!(v["error"]["detail"]["reason"], "columns_in_use");
    let boards = v["error"]["detail"]["boards"].as_array().unwrap();
    assert_eq!(boards.len(), 3, "one entry per board and column, project board included: {v}");
    assert!(boards.iter().any(|b| b["board"].as_str().unwrap().contains("Mini 1.4")));
    assert!(boards.iter().all(|b| b["firstColumn"] == "New"));
    // nothing changed
    assert_eq!(names(&z.board(&z.c.rahul)["board"]["columns"]), ["To do", "Doing", "Review", "Done"]);
    // a dry run says what would move
    let mut dry = body.clone();
    dry["moveTasks"] = json!(true);
    dry["dryRun"] = json!(true);
    let d = z.p.ok(apply(dry));
    assert_eq!(d["dryRun"], true);
    assert_eq!(d["moves"].as_array().unwrap().len(), 3, "todo, doing and review all disappear: {d}");
    assert_eq!(names(&z.board(&z.c.rahul)["board"]["columns"]), ["To do", "Doing", "Review", "Done"]);
    // the real thing moves them, in order, to the first column
    let mut go = body;
    go["moveTasks"] = json!(true);
    let r = z.p.ok(apply(go));
    assert_eq!(r["moves"].as_array().unwrap().len(), 3);
    let b = z.board(&z.c.rahul);
    assert_eq!(column_titles(&b, "new"), ["on the workspace board", "stays"]);
    let pb = z.p.ok(z.p.get(&format!("{}/board", z.pj()), &z.c.rahul));
    assert_eq!(column_titles(&pb, "new"), ["on the project board"]);
    let a = z.p.ok(z.p.get(&format!("/orgs/{}/audit?action=board.template.apply", z.c.w.org), &z.c.w.op));
    assert_eq!(a["audit"][0]["detail"]["tasksMoved"], 3);
}

#[test]
fn reset_below_makes_boards_with_their_own_setup_follow() {
    let z = z();
    z.p.ok(z.set_fields(json!([{"id": "x", "name": "X", "type": "text"}])));
    let apply = |body: Value| z.p.post(&format!("/orgs/{}/board-templates/software/apply", z.c.w.org), &z.c.w.op, body);
    // an org default alone leaves Engineering on its own fields
    z.p.ok(apply(json!({"level": "org"})));
    assert_eq!(names(&z.board(&z.c.rahul)["board"]["fields"]), ["X"]);
    let r = z.p.ok(apply(json!({"level": "org", "resetBelow": true})));
    assert_eq!(r["overridesCleared"], 1);
    let b = z.board(&z.c.rahul);
    assert_eq!(names(&b["board"]["fields"]), ["Type", "Priority", "Story points", "Sprint", "Component"]);
    assert_eq!(b["board"]["sources"]["fields"], "org");
    // the workspace row is left with nothing, so it is gone
    assert_eq!(z.p.ok(z.p.get(&z.cfg_ws(), &z.c.priya))["layers"]["workspace"], json!({}));
}

#[test]
fn an_admin_saves_a_boards_setup_as_a_custom_template() {
    let z = z();
    z.p.ok(z.set_fields(all_types()));
    let save = |token: &str, body: Value| z.p.post(&format!("/orgs/{}/board-templates", z.c.w.org), token, body);
    assert_eq!(save(&z.c.priya, json!({"name": "Mine", "workspaceId": z.c.w.eng})).0, 403, "templates are the org admins'");
    assert_eq!(save(&z.c.w.op, json!({"name": "Simple", "workspaceId": z.c.w.eng})).0, 409, "a shipped name");
    let t = z.p.ok(save(&z.c.w.op, json!({"name": "Engineering setup", "description": "All the types", "workspaceId": z.c.w.eng})));
    let id = t["template"]["id"].as_str().unwrap().to_string();
    assert_eq!(t["template"]["builtin"], false);
    assert_eq!(t["template"]["fields"].as_array().unwrap().len(), 11);
    assert_eq!(save(&z.c.w.op, json!({"name": "engineering SETUP"})).0, 409, "names are unique");
    // listed after the shipped ones, readable by members
    let l = z.p.ok(z.p.get(&format!("/orgs/{}/board-templates", z.c.w.org), &z.c.rahul));
    assert_eq!(names(&l["templates"]).last().unwrap(), "Engineering setup");
    // apply it to the Support workspace
    let r = z.p.ok(z.p.post(&format!("/orgs/{}/board-templates/{id}/apply", z.c.w.org), &z.c.w.op, json!({"level": "workspace", "workspaceId": z.c.w.support})));
    assert_eq!(r["config"]["values"]["template"], id.as_str());
    let sup = z.p.ok(z.p.get(&format!("/workspaces/{}/board", z.c.w.support), &z.c.w.op));
    assert_eq!(sup["board"]["fields"].as_array().unwrap().len(), 11);
    // another org cannot use it
    let (other, _) = z.p.register("eve@other.test", "Eve", None);
    let o2 = z.p.ok(z.p.post("/orgs", &other, json!({"name": "Other", "slug": "other"})))["org"]["id"].as_str().unwrap().to_string();
    assert_eq!(z.p.post(&format!("/orgs/{o2}/board-templates/{id}/apply"), &other, json!({"level": "org"})).0, 404);
    // deleting: custom yes, shipped no, members no
    assert_eq!(z.p.delete(&format!("/orgs/{}/board-templates/{id}", z.c.w.org), &z.c.rahul).0, 403);
    assert_eq!(z.p.delete(&format!("/orgs/{}/board-templates/simple", z.c.w.org), &z.c.w.op).0, 403);
    z.p.ok(z.p.delete(&format!("/orgs/{}/board-templates/{id}", z.c.w.org), &z.c.w.op));
    assert_eq!(names(&z.p.ok(z.p.get(&format!("/orgs/{}/board-templates", z.c.w.org), &z.c.rahul))["templates"]).len(), 4);
    // boards that used it keep working
    assert_eq!(z.p.ok(z.p.get(&format!("/workspaces/{}/board", z.c.w.support), &z.c.w.op))["board"]["fields"].as_array().unwrap().len(), 11);
}

// ---------------------------------------------------------------- seed and migration

fn demo_login(p: &TestPortal, email: &str) -> String {
    let creds = p.portal.as_ref().unwrap().demo().unwrap().clone();
    let pw = creds.accounts.iter().find(|a| a.email == email).unwrap().password.clone().unwrap();
    p.ok(p.call("POST", "/auth/login", None, Some(json!({"email": email, "password": pw}))))["token"].as_str().unwrap().to_string()
}

fn demo_ids(p: &TestPortal, token: &str) -> (String, String, String) {
    let me = p.ok(p.get("/me", token));
    let org = me["orgs"][0].clone();
    let ws = |n: &str| org["workspaces"].as_array().unwrap().iter().find(|w| w["name"] == n).unwrap().clone();
    let eng = ws("Engineering");
    let project = eng["projects"].as_array().unwrap().iter().find(|p| p["name"] == "Mini 1.4").unwrap()["id"].as_str().unwrap().to_string();
    (org["id"].as_str().unwrap().into(), project, ws("Support")["id"].as_str().unwrap().into())
}

#[test]
fn the_demo_seeds_software_team_on_engineering_and_reseeding_changes_nothing() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), true, vec![]);
    let admin = demo_login(&p, "admin@acme.test");
    let priya = demo_login(&p, "priya@acme.test");
    let (org, project, support) = demo_ids(&p, &admin);

    let b = p.ok(p.get(&format!("/projects/{project}/board"), &priya));
    assert_eq!(b["board"]["template"], "software");
    assert_eq!(names(&b["board"]["fields"]), ["Type", "Priority", "Story points", "Sprint", "Component"]);
    assert_eq!(b["board"]["sources"]["fields"], "workspace");
    assert_eq!(names(&b["board"]["columns"]), ["Backlog", "To do", "In progress", "In review", "Done"]);
    assert_eq!(b["tasks"].as_array().unwrap().len(), 9);
    let task = |title: &str| b["tasks"].as_array().unwrap().iter().find(|t| t["title"] == title).unwrap().clone();
    assert_eq!(task("Fix focus ring in the context switcher")["fields"], json!({"type": "bug", "priority": "high", "points": 1, "sprint": "s42", "component": ["frontend", "design"]}));
    assert!(b["tasks"].as_array().unwrap().iter().all(|t| t["fields"].as_object().unwrap().len() == 5), "every seeded task has values");
    // Support still has the default, and the org has not chosen a template yet (the one-time card)
    let s = p.ok(p.get(&format!("/workspaces/{support}/board"), &admin));
    assert_eq!(names(&s["board"]["fields"]), ["Priority"]);
    assert_eq!(s["board"]["onboarded"], false);

    // someone edits a task and another deletes one; a re-seed must leave both alone
    let id = task("Tab sleeping")["id"].as_str().unwrap().to_string();
    p.ok(p.patch(&format!("/tasks/{id}"), &priya, json!({"fields": {"points": 13}})));
    let gone = task("Release notes for 1.4")["id"].as_str().unwrap().to_string();
    p.ok(p.delete(&format!("/tasks/{gone}"), &priya));
    let audit_before = p.ok(p.get(&format!("/orgs/{org}/audit?limit=500"), &admin))["audit"].as_array().unwrap().len();
    drop(p);
    // sessions are stored, so the same tokens still work after a restart

    let p2 = start_at(dir.path(), true, vec![]);
    let b2 = p2.ok(p2.get(&format!("/projects/{project}/board"), &admin));
    assert_eq!(b2["tasks"].as_array().unwrap().len(), 8, "the deleted task did not come back");
    assert_eq!(b2["tasks"].as_array().unwrap().iter().find(|t| t["title"] == "Tab sleeping").unwrap()["fields"]["points"], 13);
    assert_eq!(names(&b2["board"]["fields"]).len(), 5);
    let audit_after = p2.ok(p2.get(&format!("/orgs/{org}/audit?limit=500"), &admin))["audit"].as_array().unwrap().len();
    assert_eq!(audit_before, audit_after, "a second seed writes nothing");
}

#[test]
fn the_migration_pins_existing_boards_and_adds_task_fields() {
    let dir = tempfile::tempdir().unwrap();
    let (org, ws, token);
    {
        let p = start_at(dir.path(), false, vec![]);
        let w = world(&p);
        // a board and a task exist, with a column set an admin chose back then
        p.ok(p.put(&format!("/workspaces/{}/board", w.eng), &w.op, json!({"columns": [{"id": "todo", "name": "Queue"}, {"id": "doing", "name": "Active"}]})));
        p.ok(p.post(&format!("/workspaces/{}/tasks", w.eng), &w.op, json!({"title": "old task", "column": "doing"})));
        (org, ws, token) = (w.org.clone(), w.eng.clone(), w.op.clone());
        // a fresh sibling workspace board that nobody has written to has no stored columns at all
        drop(p);
    }
    // roll the database back to what version 3 looked like, from before migrations had names
    {
        let c = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
        c.execute_batch(
            "DROP TABLE org_access; DROP TABLE org_bots; DROP TABLE org_gateway_usage; DROP TABLE org_gateway_config; DROP TABLE snapshots; DROP TABLE setup_code; DROP TABLE skills; DROP TABLE app_config; DROP TABLE board_templates; ALTER TABLE tasks DROP COLUMN fields_json; \
             DROP INDEX tasks_org_assignee_created; DROP INDEX tasks_assignee; ALTER TABLE tasks DROP COLUMN assignee; ALTER TABLE tasks DROP COLUMN assignee_label; \
             ALTER TABLE tasks ADD COLUMN assignee_kind TEXT NULL; ALTER TABLE tasks ADD COLUMN assignee_id TEXT NULL; \
             DROP INDEX org_members_manager; ALTER TABLE org_members DROP COLUMN title; ALTER TABLE org_members DROP COLUMN manager_user_id; \
             ALTER TABLE workspaces DROP COLUMN description; ALTER TABLE workspaces DROP COLUMN lead_user_id; ALTER TABLE invites DROP COLUMN project_ids_json; \
             DROP INDEX tasks_milestone; ALTER TABLE tasks DROP COLUMN milestone_id; \
             ALTER TABLE projects DROP COLUMN description; ALTER TABLE projects DROP COLUMN status; ALTER TABLE projects DROP COLUMN target_date; ALTER TABLE projects DROP COLUMN lead_user_id; \
             ALTER TABLE projects DROP COLUMN health; ALTER TABLE tasks DROP COLUMN risk; ALTER TABLE tasks DROP COLUMN approval_status; ALTER TABLE tasks DROP COLUMN approved_by; \
             ALTER TABLE tasks DROP COLUMN approved_at; ALTER TABLE org_webhooks DROP COLUMN description; \
             ALTER TABLE collab_entries DROP COLUMN field_versions_json; DROP INDEX conversations_open; ALTER TABLE conversations DROP COLUMN open; \
             DROP TABLE org_bot_members; DROP INDEX tasks_work; DROP INDEX tasks_parent; DROP INDEX tasks_org_giver_created; \
             ALTER TABLE tasks DROP COLUMN work_state; ALTER TABLE tasks DROP COLUMN work_wait; ALTER TABLE tasks DROP COLUMN claimed_by_host; ALTER TABLE tasks DROP COLUMN claimed_at; \
             ALTER TABLE tasks DROP COLUMN work_error; ALTER TABLE tasks DROP COLUMN assigned_by; ALTER TABLE tasks DROP COLUMN parent_task_id; ALTER TABLE task_comments DROP COLUMN from_address; \
             ALTER TABLE tasks DROP COLUMN content_by_json; ALTER TABLE tasks DROP COLUMN held_run; ALTER TABLE tasks DROP COLUMN held_hash; ALTER TABLE tasks DROP COLUMN deferred_until; \
             ALTER TABLE tasks DROP COLUMN assigned_via; \
             ALTER TABLE conversation_members DROP COLUMN from_seq; DROP INDEX fed_outbox_org; DROP INDEX fed_outbox_sender; ALTER TABLE fed_outbox DROP COLUMN sender_id; \
             UPDATE task_boards SET columns_json = '[{\"id\":\"todo\",\"name\":\"Queue\"},{\"id\":\"doing\",\"name\":\"Active\"}]'; \
             DROP TABLE schema_migrations; PRAGMA user_version = 3;",
        )
        .unwrap();
    }
    let p = start_at(dir.path(), false, vec![]);
    // sessions survived (tokens table untouched)
    let c = p.ok(p.get(&format!("/workspaces/{ws}/apps/{APP}/config"), &token));
    assert_eq!(c["layers"]["workspace"]["columns"][0]["name"], "Queue", "{c}");
    assert_eq!(c["sources"]["columns"], "workspace");
    let b = p.ok(p.get(&format!("/workspaces/{ws}/board"), &token));
    assert_eq!(names(&b["board"]["columns"]), ["Queue", "Active"]);
    assert_eq!(b["tasks"][0]["title"], "old task");
    assert_eq!(b["tasks"][0]["fields"], json!({}), "existing tasks get an empty field map");
    // the org default does not move a pinned board
    p.ok(p.post(&format!("/orgs/{org}/board-templates/support/apply"), &token, json!({"level": "org"})));
    assert_eq!(names(&p.ok(p.get(&format!("/workspaces/{ws}/board"), &token))["board"]["columns"]), ["Queue", "Active"]);
}
