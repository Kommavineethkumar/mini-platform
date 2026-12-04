mod common;

use serde_json::json;

#[test]
fn fixture_e_invite_page_enrolls_in_intended_org() {
    let p = common::start();
    let w = common::world(&p);
    p.ok(p.post("/orgs", &w.op, json!({"name":"Other","slug":"other"})));
    let email = "invitee@acme.test";
    let invite = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op,
        json!({"email":email,"role":"member","workspaceIds":[w.eng]})));
    let token = invite["token"].as_str().unwrap();
    let page = |key: &str| {
        let origin = p.base.strip_suffix("/portal/v1").unwrap();
        let res = p.agent.get(format!("{origin}/invite/{key}")).call().unwrap();
        assert_eq!(res.headers()["cache-control"], "no-store");
        assert_eq!(res.headers()["referrer-policy"], "no-referrer");
        assert_eq!(res.headers()["x-content-type-options"], "nosniff");
        assert_eq!(res.headers()["x-frame-options"], "DENY");
        assert!(res.headers()["content-security-policy"].to_str().unwrap().contains("script-src 'self'"));
        assert!(res.headers()["content-type"].to_str().unwrap().starts_with("text/html"));
        (res.status().as_u16(), res.into_body().read_to_string().unwrap())
    };
    let (status, html) = page(token);
    assert_eq!(status, 200);
    assert!(html.contains("Join Acme") && html.contains("Engineering") && html.contains(email));
    assert!(!html.contains(token));
    let (status, html) = page("invalid");
    assert_eq!(status, 404);
    assert!(html.contains("invalid") && !html.contains("<form"));
    let (session, _) = p.register(email, "Invitee", Some(token));
    let me = p.ok(p.get("/me", &session));
    let orgs = me["orgs"].as_array().unwrap();
    assert_eq!(orgs.len(), 1);
    assert_eq!(orgs[0]["id"], w.org);
    assert_eq!(orgs[0]["role"], "member");
    let spaces = orgs[0]["workspaces"].as_array().unwrap();
    assert_eq!(spaces.len(), 1);
    assert_eq!(spaces[0]["id"], w.eng);
    let (status, html) = page(token);
    assert_eq!(status, 410);
    assert!(html.contains("already been used") && !html.contains("<form"));
    let (status, error) = p.call("POST", "/auth/register", None,
        Some(json!({"name":"Other","email":"other@acme.test","password":"correct horse","inviteToken":token})));
    assert_eq!(status, 400);
    assert!(error["error"]["message"].as_str().unwrap().contains("accepted"));
}
