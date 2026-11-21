mod common;

use common::{crew, start, Crew, TestPortal};
use serde_json::{json, Value};

fn sign_in(p: &TestPortal, sub: &str, email: &str) -> String {
    let s = p.ok(p.post("/auth/oidc/acme/start", "", json!({})));
    let ex = p.ok(p.post(
        "/auth/oidc/acme/exchange",
        "",
        json!({"state": s["state"], "codeVerifier": s["codeVerifier"], "nonce": s["nonce"], "subject": sub, "email": email, "name": "Maya Lin"}),
    ));
    ex["token"].as_str().unwrap().to_owned()
}

fn setup(p: &TestPortal, c: &Crew) -> String {
    p.ok(p.put(
        &format!("/orgs/{}/sso", c.w.org),
        &c.w.op,
        json!({"enabled": true, "issuer": "https://idp.acme.test", "authorizationEndpoint": "https://idp.acme.test/a",
               "tokenEndpoint": "https://idp.acme.test/t", "clientId": "x", "clientSecret": "s", "defaultRole": "guest", "jitProvisioning": true}),
    ));
    let maya = sign_in(p, "sub-maya", "maya@acme.test");
    p.ok(p.put(
        &format!("/orgs/{}/idp/mappings", c.w.org),
        &c.w.op,
        json!({"mappings": [{"group": "eng", "workspaceId": c.w.eng, "role": "member"}]}),
    ));
    maya
}

fn ws_status(p: &TestPortal, c: &Crew, token: &str) -> u16 {
    p.get(&format!("/workspaces/{}", c.w.eng), token).0
}

#[test]
fn preview_is_read_only_and_apply_is_idempotent_and_revocable() {
    let p = start();
    let c = crew(&p);
    let maya = setup(&p, &c);
    let base = format!("/orgs/{}/idp", c.w.org);
    let groups = json!({"eng": ["sub-maya", "sub-nobody"]});

    let pv = p.ok(p.post(&format!("{base}/preview"), &c.w.op, json!({"groups": groups})));
    assert_eq!(pv["applied"], false);
    assert_eq!(pv["gain"].as_array().unwrap().len(), 1);
    assert_ne!(ws_status(&p, &c, &maya), 200, "preview must not change access");

    let ap = p.ok(p.post(&format!("{base}/apply"), &c.w.op, json!({"eventId": "e1", "groups": groups})));
    assert_eq!(ap["applied"], true);
    assert_eq!(ws_status(&p, &c, &maya), 200);

    let dup: Value = p.ok(p.post(&format!("{base}/apply"), &c.w.op, json!({"eventId": "e1", "groups": {"eng": []}})));
    assert_eq!(dup["duplicate"], true);
    assert_eq!(ws_status(&p, &c, &maya), 200, "a replayed event changes nothing");

    p.ok(p.post(&format!("{base}/apply"), &c.w.op, json!({"eventId": "e2", "groups": {"eng": []}})));
    assert_ne!(ws_status(&p, &c, &maya), 200, "leaving the group revokes access");

    // An outage (no group data) removes nobody.
    p.ok(p.post(&format!("{base}/apply"), &c.w.op, json!({"eventId": "e3"})));
    assert_eq!(p.get(&format!("/orgs/{}", c.w.org), &c.w.op).0, 200);
}

#[test]
fn only_admins_manage_mappings() {
    let p = start();
    let c = crew(&p);
    setup(&p, &c);
    let r = p.put(&format!("/orgs/{}/idp/mappings", c.w.org), &c.rahul, json!({"mappings": []}));
    assert_eq!(r.0, 403);
}
