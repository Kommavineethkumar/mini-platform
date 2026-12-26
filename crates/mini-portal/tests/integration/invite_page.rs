use crate::common;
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
    let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>";
    p.ok(p.call("PATCH", &format!("/orgs/{}", w.org), Some(&w.op), Some(json!({"color": "#1f4fd1", "logoSvg": svg}))));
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
    assert!(html.contains("content=\"#1f4fd1\"") && html.contains("class=\"org-logo\""), "the team's look: {html}");
    let (status, html) = page("invalid");
    assert_eq!(status, 404);
    assert!(html.contains("invalid") && !html.contains("<form"));
    let (session, registered) = p.register(email, "Invitee", Some(token));
    let user_id = registered["user"]["id"].as_str().unwrap();
    let me = p.ok(p.get("/me", &session));
    let orgs = me["orgs"].as_array().unwrap();
    assert_eq!(orgs.len(), 1);
    assert_eq!(orgs[0]["id"], w.org);
    assert_eq!(orgs[0]["role"], "member");
    let spaces = orgs[0]["workspaces"].as_array().unwrap();
    assert_eq!(spaces.len(), 1);
    assert_eq!(spaces[0]["id"], w.eng);
    let (status, html) = page(token);
    assert_eq!(status, 200);
    assert!(html.contains("Sign in to continue") && html.contains("<form"));
    for secret in [token, email, "Acme", "Engineering", "org-logo", "#1f4fd1"] {
        assert!(!html.contains(secret));
    }
    assert!(!html.contains("Create account") && !html.contains("id=\"switch\""));
    assert_eq!(p.call("POST", "/invites/accept", None, Some(json!({"token":token}))).0, 401);
    let denied = p.post("/invites/accept", &w.op, json!({"token":token}));
    assert_eq!(denied.0, 400);
    assert!(!denied.1.to_string().contains(email) && !denied.1.to_string().contains("Acme"));
    let replay = p.ok(p.post("/invites/accept", &session, json!({"token":token})));
    assert_eq!(replay["org"]["id"], w.org);
    p.ok(p.delete(&format!("/orgs/{}/members/{user_id}", w.org), &w.op));
    let login = p.ok(p.call("POST", "/auth/login", None,
        Some(json!({"email":email,"password":"correct horse"}))));
    let denied = p.post("/invites/accept", login["token"].as_str().unwrap(), json!({"token":token}));
    assert_eq!(denied.0, 400);
    assert!(!denied.1.to_string().contains(email) && !denied.1.to_string().contains("Acme"));
    let (status, error) = p.call("POST", "/auth/register", None,
        Some(json!({"name":"Other","email":"other@acme.test","password":"correct horse","inviteToken":token})));
    assert_eq!(status, 400);
    assert!(error["error"]["message"].as_str().unwrap().contains("accepted"));
}

#[test]
fn replay_omits_revoked_scopes_and_workspace_installs() {
    let p = common::start();
    let w = common::world(&p);
    let package = common::audience_package("dev.acme.workspace", "person");
    p.ok(p.upload(&w.op, &package, &[("scopeKind", "workspace"), ("scopeId", &w.eng)]));
    p.ok(p.post(&format!("/orgs/{}/templates", w.org), &w.op, json!({
        "name":"Engineering apps", "scopeKind":"workspace", "scopeId":w.eng,
        "items":[{"packageId":"dev.acme.workspace","required":false}]
    })));
    let side = p.ok(p.post(&format!("/workspaces/{}/projects", w.support), &w.op,
        json!({"name":"Private project"})))["project"]["id"].as_str().unwrap().to_string();
    let invite = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op,
        json!({"email":"scopes@acme.test","workspaceIds":[w.eng],"projectIds":[side]})));
    let token = invite["token"].as_str().unwrap();
    let (session, registration) = p.register("scopes@acme.test", "Scopes", Some(token));
    let user_id = registration["user"]["id"].as_str().unwrap();
    let accept = || p.ok(p.post("/invites/accept", &session, json!({"token":token})));
    let initial = accept();
    assert_eq!(initial["workspaces"][0]["id"], w.eng);
    assert_eq!(initial["projects"][0]["id"], side);
    assert!(initial["installs"].to_string().contains("dev.acme.workspace"));

    p.ok(p.delete(&format!("/projects/{side}/members/{user_id}"), &w.op));
    assert_eq!(p.get(&format!("/projects/{side}"), &session).0, 404);
    let replay = accept();
    assert!(replay["projects"].as_array().unwrap().is_empty());
    assert!(replay["installs"].to_string().contains("dev.acme.workspace"));
    assert!(!replay.to_string().contains("Private project") && !replay.to_string().contains(&side));

    p.ok(p.delete(&format!("/workspaces/{}/members/{user_id}", w.eng), &w.op));
    assert_eq!(p.get(&format!("/workspaces/{}", w.eng), &session).0, 404);
    let replay = accept();
    assert!(replay["workspaces"].as_array().unwrap().is_empty());
    assert!(!replay.to_string().contains("Engineering") && !replay.to_string().contains(&w.eng));
    assert!(!replay["installs"].to_string().contains("dev.acme.workspace"));
}

/// A link that no longer works says why, and nothing about the team it was for.
#[test]
fn the_preview_of_a_finished_invite_carries_only_its_state() {
    let p = common::start();
    let w = common::world(&p);
    let invite = |email: &str| p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op,
        json!({"email": email, "workspaceIds": [w.eng], "projectIds": [w.project], "message": "See you Monday"})));
    let (used, closed) = (invite("used@acme.test"), invite("closed@acme.test"));
    let preview = |v: &serde_json::Value| p.ok(p.call("GET", &format!("/invites/{}/preview", v["token"].as_str().unwrap()), None, None));
    assert_eq!(preview(&used)["org"]["name"], "Acme", "an open invite says whose it is");
    p.register("used@acme.test", "Used", used["token"].as_str());
    p.ok(p.delete(&format!("/orgs/{}/invites/{}", w.org, closed["invite"]["id"].as_str().unwrap()), &w.op));
    for (inv, status) in [(&used, "accepted"), (&closed, "revoked")] {
        let v = preview(inv);
        assert_eq!(v["status"], status);
        for word in ["Acme", "acme", "Admin", "Engineering", "Mini 1.4", "Monday", w.org.as_str(), w.eng.as_str(), w.project.as_str()] {
            assert!(!v.to_string().contains(word), "{word}: {v}");
        }
        // an invite screen made for the whole answer still reads this one
        assert!(["id", "name"].iter().all(|k| v["org"][k].as_str().is_some_and(|s| !s.is_empty())), "{v}");
        assert!(v["workspaces"].is_array() && v["projects"].is_array() && v["expiresAt"].is_i64());
    }
}
