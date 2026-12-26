//! Workspace kits: versioned, admin-published starting points that carry no sessions, local paths or secrets.

use crate::common;
use common::*;
use serde_json::{json, Value};

fn kits(org: &str) -> String {
    format!("/orgs/{org}/kits")
}

pub(crate) fn body() -> Value {
    json!({
        "format": 1,
        "host": {"minVersion": "0.1.0"},
        "apps": [{"appId": "dev.mini.browser", "required": true}, {"appId": "dev.mini.notes", "required": false}],
        "layout": {"mode": 2, "weights": [1, 1], "dock": null,
                   "panes": [{"col": 0, "appId": "dev.mini.browser", "viewId": "main"}, {"col": 1, "appId": "dev.mini.notes", "viewId": "main"}],
                   "sidePanel": null},
        "links": [{"title": "Team handbook", "url": "https://handbook.acme.test/start"}],
        "instructions": "Keep notes in the project, review before you ship."
    })
}

fn publish(p: &TestPortal, t: &str, org: &str, b: Value) -> common::Resp {
    p.post(&kits(org), t, json!({"name": "starter", "description": "Team starting workspace", "body": b}))
}

#[test]
fn admins_publish_versions_and_everyone_reads_the_latest() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;

    let v1 = p.ok(publish(&p, &c.w.op, org, body()));
    assert_eq!(v1["kit"]["version"], 1);
    assert_eq!(v1["kit"]["body"]["apps"][0]["appId"], "dev.mini.browser");

    // the same content again is a no-op; a change is v2
    assert_eq!(p.ok(publish(&p, &c.w.op, org, body()))["kit"]["version"], 1);
    let mut b2 = body();
    b2["instructions"] = json!("Keep notes in the project. Review before you ship. Ask in #team.");
    assert_eq!(p.ok(publish(&p, &c.w.op, org, b2))["kit"]["version"], 2);

    for t in [&c.rahul, &c.lena] {
        let l = p.ok(p.get(&kits(org), t));
        assert_eq!(l["kits"][0]["name"], "starter");
        assert_eq!(l["kits"][0]["version"], 2);
        let one = p.ok(p.get(&format!("{}/starter", kits(org)), t));
        assert_eq!(one["kit"]["version"], 2);
        let old = p.ok(p.get(&format!("{}/starter?version=1", kits(org)), t));
        assert_eq!(old["kit"]["body"]["instructions"], "Keep notes in the project, review before you ship.");
    }
    assert_eq!(p.get(&format!("{}/starter/versions", kits(org)), &c.rahul).0, 200);

    // members and guests cannot publish or retract
    assert_eq!(publish(&p, &c.rahul, org, body()).0, 403);
    assert_eq!(publish(&p, &c.lena, org, body()).0, 403);
    assert_eq!(p.delete(&format!("{}/starter", kits(org)), &c.rahul).0, 403);

    // signed out, nothing
    assert_eq!(p.call("GET", &kits(org), None, None).0, 401);

    // retract hides every version
    p.ok(p.delete(&format!("{}/starter", kits(org)), &c.w.op));
    assert_eq!(p.get(&format!("{}/starter", kits(org)), &c.rahul).0, 404);
    assert_eq!(p.ok(p.get(&kits(org), &c.rahul))["kits"].as_array().unwrap().len(), 0);
}

#[test]
fn a_kit_cannot_carry_sessions_local_paths_or_secrets() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;

    let with = |f: &dyn Fn(&mut Value)| {
        let mut b = body();
        f(&mut b);
        publish(&p, &c.w.op, org, b).0
    };
    // keys that name a session, a path, a command or a credential, at any depth
    assert_eq!(with(&|b| b["layout"]["panes"][0]["params"] = json!({"conversationId": "abc"})), 400);
    assert_eq!(with(&|b| b["sessions"] = json!([{"id": "1"}])), 400);
    assert_eq!(with(&|b| b["apps"][0]["path"] = json!("/x")), 400);
    assert_eq!(with(&|b| b["command"] = json!("rm -rf /")), 400);
    assert_eq!(with(&|b| b["token"] = json!("abc")), 400);
    // values that look like a local path or a secret, even under an allowed key
    assert_eq!(with(&|b| b["instructions"] = json!("Open /Users/vineeth/work/notes.md first")), 400);
    assert_eq!(with(&|b| b["instructions"] = json!("use sk-live-123456 for the api")), 400);
    assert_eq!(with(&|b| b["links"][0]["url"] = json!("https://u:pw@handbook.acme.test/")), 400);
    assert_eq!(with(&|b| b["links"][0]["url"] = json!("https://handbook.acme.test/?token=abc")), 400);
    assert_eq!(with(&|b| b["links"][0]["url"] = json!("file:///etc/passwd")), 400);
    assert_eq!(with(&|b| b["links"][0]["url"] = json!("javascript:alert(1)")), 400);
    // shape: unknown field, bad version, no apps, duplicate apps, wrong format
    assert_eq!(with(&|b| b["extra"] = json!(1)), 400);
    assert_eq!(with(&|b| b["host"]["minVersion"] = json!("new")), 400);
    assert_eq!(with(&|b| b["apps"] = json!([])), 400);
    assert_eq!(with(&|b| b["apps"] = json!([{"appId": "a.b"}, {"appId": "a.b"}])), 400);
    assert_eq!(with(&|b| b["format"] = json!(2)), 400);
    // nothing above was stored
    assert_eq!(p.ok(p.get(&kits(org), &c.rahul))["kits"].as_array().unwrap().len(), 0);

    // a path-like segment inside a web address is just a page
    let mut ok = body();
    ok["links"][0]["url"] = json!("https://handbook.acme.test/users/home");
    p.ok(publish(&p, &c.w.op, org, ok));
}
