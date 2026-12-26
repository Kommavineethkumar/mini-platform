//! Setting a portal up from a browser (`/setup`), and the settings its operator can change while it runs.

use crate::common;
use common::*;
use serde_json::{json, Value};

fn page(p: &TestPortal, path: &str) -> (u16, String, String) {
    let origin = p.base.strip_suffix("/portal/v1").unwrap();
    let agent: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).max_redirects(0).build().into();
    let res = agent.get(format!("{origin}{path}")).call().unwrap();
    let header = |k: &str| res.headers().get(k).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let (to, csp) = (header("location"), header("content-security-policy"));
    let status = res.status().as_u16();
    if status == 200 {
        assert!(csp.contains("script-src 'self'") && csp.contains("frame-ancestors 'none'"), "{path}: {csp}");
        assert_eq!(header("cache-control"), "no-store");
    }
    (status, to, res.into_body().read_to_string().unwrap())
}

fn settings(p: &TestPortal, token: &str) -> Value {
    p.ok(p.get("/admin/settings", token))["settings"].clone()
}

#[test]
fn a_new_portal_leads_to_its_setup_page_and_a_set_up_one_does_not() {
    let p = start();
    let code = p.setup_code.clone().unwrap();
    let (status, to, _) = page(&p, "/");
    assert_eq!((status, to.as_str()), (303, "/setup"));
    assert_eq!(p.ok(p.call("GET", "/setup", None, None)), json!({"needsOperator": true, "openSignUp": true}));
    let (status, _, html) = page(&p, "/setup");
    assert!(status == 200 && html.contains("Create your account") && !html.contains(&code), "the page never carries the code");
    for file in ["/setup/app.js", "/setup/app.css"] {
        assert_eq!(page(&p, file).0, 200, "{file}");
    }

    // What the page does, call by call: account, who may join, team, first workspace, invitation.
    let made = p.ok(p.call("POST", "/auth/register", None, Some(json!({"email": "it@acme.test", "name": "It", "password": "correct horse", "setupCode": code}))));
    let op = made["token"].as_str().unwrap().to_string();
    assert_eq!(settings(&p, &op), json!({"publicUrl": {"value": null, "fixed": false}, "signUp": {"value": "open", "fixed": false}}));
    p.ok(p.patch("/admin/settings", &op, json!({"signUp": "invite", "publicUrl": "https://portal.acme.test/"})));
    let org = p.ok(p.post("/orgs", &op, json!({"name": "Acme"})))["org"]["id"].as_str().unwrap().to_string();
    let ws = p.ok(p.post(&format!("/orgs/{org}/workspaces"), &op, json!({"name": "General"})))["workspace"]["id"].as_str().unwrap().to_string();
    let invite = p.ok(p.post(&format!("/orgs/{org}/invites"), &op, json!({"email": "ana@acme.test", "role": "member", "workspaceIds": [ws]})));
    assert!(invite["url"].as_str().unwrap().starts_with("https://portal.acme.test/invite/"), "the new address is used at once: {invite}");

    let (status, _, html) = page(&p, "/");
    assert!(status == 200 && html.contains("This is a Mini portal"), "{status}");
    assert_eq!(p.ok(p.call("GET", "/setup", None, None)), json!({"needsOperator": false, "openSignUp": false}));
    // Closed at once: no invitation, no account; with one, as before.
    assert_eq!(p.call("POST", "/auth/register", None, Some(json!({"email": "x@x.test", "name": "X", "password": "correct horse"}))).0, 403);
    let token = invite["token"].as_str().unwrap();
    let (ana, _) = p.register("ana@acme.test", "Ana", Some(token));
    assert_eq!(p.post("/orgs", &ana, json!({"name": "Mine"})).0, 403, "only the operator starts teams on a closed portal");
    assert_eq!((p.get("/admin/settings", &ana).0, p.patch("/admin/settings", &ana, json!({"signUp": "open"})).0), (403, 403));
    assert_eq!(p.call("GET", "/admin/settings", None, None).0, 401);
}

#[test]
fn settings_are_checked_kept_over_a_restart_and_yield_to_how_the_server_is_started() {
    let dir = tempfile::tempdir().unwrap();
    let op = {
        let p = start_at(dir.path(), false, vec![]);
        let (op, _) = p.register("it@acme.test", "It", None);
        for bad in ["portal.acme.test", "ftp://portal.acme.test", "https://portal.acme.test/team", "https://me@portal.acme.test", ""] {
            assert_eq!(p.patch("/admin/settings", &op, json!({"publicUrl": bad})).0, 400, "{bad}");
        }
        assert_eq!(p.patch("/admin/settings", &op, json!({"signUp": "sometimes"})).0, 400);
        assert_eq!(p.patch("/admin/settings", &op, json!({"closed": true})).0, 400, "an unknown setting is refused, not ignored");
        p.ok(p.patch("/admin/settings", &op, json!({"publicUrl": "https://portal.acme.test", "signUp": "invite"})));
        op
    };
    {
        let p = start_at(dir.path(), false, vec![]);
        assert_eq!(settings(&p, &op), json!({"publicUrl": {"value": "https://portal.acme.test", "fixed": false}, "signUp": {"value": "invite", "fixed": false}}));
        let none = p.ok(p.patch("/admin/settings", &op, json!({"publicUrl": null})));
        assert_eq!(none["settings"]["publicUrl"]["value"], Value::Null);
        assert_eq!(none["settings"]["signUp"]["value"], "invite", "left out: kept");
    }
    // Started with `--closed`: fixed, and a change is refused with where to make it.
    let p = start_closed(dir.path(), false, vec![], Some(true));
    assert_eq!(settings(&p, &op)["signUp"], json!({"value": "invite", "fixed": true}));
    let (status, v) = p.patch("/admin/settings", &op, json!({"signUp": "open"}));
    assert_eq!((status, v["error"]["detail"]["reason"].as_str()), (409, Some("set_at_start")), "{v}");
    assert!(v["error"]["message"].as_str().unwrap().contains("--closed"), "{v}");
    p.ok(p.patch("/admin/settings", &op, json!({"signUp": "invite"})));
}
