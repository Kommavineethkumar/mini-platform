//! D8: the portal runs as one organisation on a self-hosted server and as several organisations on shared hosting.
//! Both are the same code; what differs is `MINI_PORTAL_CLOSED` (read when the server opens its store).
//! One test function, because the switch is a process-wide environment variable. `PortalConfig::closed`
//! (the `--closed` flag) wins over it.

mod common;
use common::*;
use serde_json::json;

fn org_id(p: &TestPortal, token: &str, name: &str, slug: &str) -> String {
    p.ok(p.post("/orgs", token, json!({"name": name, "slug": slug})))["org"]["id"].as_str().unwrap().to_string()
}

#[test]
fn one_organisation_on_a_server_of_its_own_and_several_on_shared_hosting() {
    // ---------------------------------------------------------------- shared hosting: anyone may register and create an org
    std::env::remove_var("MINI_PORTAL_CLOSED");
    {
        let p = start();
        let (host_co, _) = p.register("ops@hosting.test", "Hosting Co", None); // first user: the operator
        let (ana, _) = p.register("ana@acme.test", "Ana", None);
        let (bob, _) = p.register("bob@beta.test", "Bob", None);
        let acme = org_id(&p, &ana, "Acme", "acme");
        let beta = org_id(&p, &bob, "Beta", "beta");
        assert_eq!(p.post("/orgs", &bob, json!({"name": "Other Acme", "slug": "acme"})).0, 409, "a slug belongs to one org on the whole server");

        // Each owner sees their own org and nothing of the other: not even that it exists.
        let mine = |t: &str| -> Vec<String> { p.ok(p.get("/orgs", t))["orgs"].as_array().unwrap().iter().map(|o| o["slug"].as_str().unwrap().to_string()).collect() };
        assert_eq!(mine(&ana), vec!["acme"]);
        assert_eq!(mine(&bob), vec!["beta"]);
        for path in ["", "/members", "/workspaces", "/policy", "/policies", "/skills", "/audit", "/devices", "/invites"] {
            let (st, v) = p.get(&format!("/orgs/{acme}{path}"), &bob);
            assert_eq!(st, 404, "bob must not see Acme's {path}: {v}");
        }
        assert_eq!(p.put(&format!("/orgs/{acme}/policies/devices"), &bob, json!({"json": {"approval": "manual"}})).0, 404);

        // Policy and settings are per org.
        p.ok(p.put(&format!("/orgs/{acme}/policies/browser"), &ana, json!({"json": {"httpsOnly": true}})));
        p.ok(p.post(&format!("/orgs/{acme}/policies/browser/publish"), &ana, json!({})));
        assert_eq!(p.get(&format!("/orgs/{beta}/policy"), &bob).1["policies"], json!({}), "Beta published nothing");
        assert_eq!(p.get(&format!("/orgs/{acme}/policy"), &ana).1["policies"]["browser"]["json"]["httpsOnly"], true);

        // The operator of the server runs the hosting; org owners do not.
        assert_eq!(p.get("/admin/orgs", &ana).0, 403);
        let all = p.ok(p.get("/admin/orgs", &host_co));
        let slugs: Vec<&str> = all["orgs"].as_array().unwrap().iter().map(|o| o["slug"].as_str().unwrap()).collect();
        assert!(slugs.contains(&"acme") && slugs.contains(&"beta"), "{all}");

        // One person can belong to both; `me` lists them with the role in each, which is what a host builds its context tree from.
        let (cy, _) = p.join(&ana, &acme, "cy@both.test", "member", &[]);
        let inv = p.ok(p.post(&format!("/orgs/{beta}/invites"), &bob, json!({"email": "cy@both.test", "role": "guest"})));
        p.ok(p.post("/invites/accept", &cy, json!({"token": inv["token"]})));
        let me = p.ok(p.get("/me", &cy));
        let roles: std::collections::BTreeMap<String, String> = me["orgs"].as_array().unwrap().iter().map(|o| (o["slug"].as_str().unwrap().to_string(), o["role"].as_str().unwrap().to_string())).collect();
        assert_eq!(roles.get("acme").map(String::as_str), Some("member"));
        assert_eq!(roles.get("beta").map(String::as_str), Some("guest"));
        // And it reads the published policy of each org it is in.
        assert_eq!(p.get(&format!("/orgs/{acme}/policy"), &cy).0, 200);
        assert_eq!(p.get(&format!("/orgs/{beta}/policy"), &cy).0, 200);
    }

    // ---------------------------------------------------------------- one organisation on the customer's own server: invite-only
    std::env::set_var("MINI_PORTAL_CLOSED", "1");
    {
        let p = start();
        // The first account of a new server is its operator, even when it is closed: register it right after starting the server.
        let (op, first) = p.register("it@acme.test", "IT", None);
        assert_eq!(first["user"]["email"], "it@acme.test");
        let (st, v) = p.call("POST", "/auth/register", None, Some(json!({"email": "stranger@evil.test", "name": "Stranger", "password": "correct horse"})));
        assert_eq!(st, 403, "no registration without an invite: {v}");
        let acme = org_id(&p, &op, "Acme", "acme");
        let (ana, ana_id) = p.join(&op, &acme, "ana@acme.test", "admin", &[]);
        assert!(!ana_id.is_empty());
        // Members cannot start organisations of their own here; only the operator can.
        assert_eq!(p.post("/orgs", &ana, json!({"name": "Side org", "slug": "side"})).0, 403);
        let (st, v) = p.call("POST", "/auth/register", None, Some(json!({"email": "late@acme.test", "name": "Late", "password": "correct horse"})));
        assert_eq!(st, 403, "{v}");
        // The one organisation works as it does anywhere: policy published, readable by its members.
        p.ok(p.put(&format!("/orgs/{acme}/policies/devices"), &ana, json!({"json": {"approval": "manual"}})));
        p.ok(p.post(&format!("/orgs/{acme}/policies/devices/publish"), &ana, json!({})));
        assert_eq!(p.get(&format!("/orgs/{acme}/policy"), &ana).1["policies"]["devices"]["json"]["approval"], "manual");
    }

    // ---------------------------------------------------------------- `--closed` (PortalConfig::closed) wins over the variable
    let signup = |p: &TestPortal, email: &str| p.call("POST", "/auth/register", None, Some(json!({"email": email, "name": "N", "password": "correct horse"}))).0;
    let with_flag = |closed: Option<bool>| {
        let dir = tempfile::tempdir().unwrap();
        let mut p = start_closed(dir.path(), false, vec![], closed);
        p._dir = Some(dir);
        p.register("it@acme.test", "IT", None); // the operator, with the setup code
        p
    };
    std::env::remove_var("MINI_PORTAL_CLOSED");
    assert_eq!(signup(&with_flag(Some(true)), "a@x.test"), 403, "--closed with no variable: invite only");
    assert_eq!(signup(&with_flag(None), "a@x.test"), 200, "neither: open");
    std::env::set_var("MINI_PORTAL_CLOSED", "1");
    assert_eq!(signup(&with_flag(None), "a@x.test"), 403, "the variable alone still closes it");
    assert_eq!(signup(&with_flag(Some(true)), "a@x.test"), 403);
    assert_eq!(signup(&with_flag(Some(false)), "a@x.test"), 200, "--closed=false wins over MINI_PORTAL_CLOSED=1");
    std::env::remove_var("MINI_PORTAL_CLOSED");
}