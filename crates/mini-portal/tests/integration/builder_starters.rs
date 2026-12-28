//! Organisation-shared Builder starters HTTP integration tests.

use crate::common;
use common::*;
use serde_json::{json, Value};

fn starters_url(org: &str) -> String {
    format!("/orgs/{org}/builder-starters")
}

fn starter_payload(name: &str, html: &str) -> Value {
    json!({
        "name": name,
        "about": "Track team requests and due dates.",
        "icon": "checklist",
        "has": ["Requests", "Status filters"],
        "appId": "dev.mini.app.team-requests",
        "html": html,
        "header": {
            "name": name,
            "description": "Track team requests and due dates.",
            "icon": "checklist",
            "permissions": ["storage.kv"]
        },
        "plan": "APP: Team Requests\nFOR: Track team requests and due dates."
    })
}

const SAMPLE_HTML: &str = "<!doctype html><html><head><title>Team Requests</title></head><body><h1>Team Requests</h1></body></html>";
const UPDATED_HTML: &str = "<!doctype html><html><head><title>Team Requests v2</title></head><body><h1>Team Requests v2</h1></body></html>";

#[test]
fn org_builder_starters_publish_list_patch_and_retract() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;

    // Signed out gets 401
    assert_eq!(p.call("GET", &starters_url(org), None, None).0, 401);

    // Org member (Rahul) publishes a starter
    let created = p.ok(p.post(&starters_url(org), &c.rahul, starter_payload("Team Requests", SAMPLE_HTML)));
    let id = created["starter"]["id"].as_str().expect("starter id").to_string();
    assert_eq!(created["starter"]["version"], 1);
    assert_eq!(created["starter"]["name"], "Team Requests");
    assert_eq!(created["starter"]["mine"], true);
    assert_eq!(created["starter"]["canEdit"], true);

    // Same payload again is idempotent (version stays 1)
    let mut same = starter_payload("Team Requests", SAMPLE_HTML);
    same["id"] = json!(id);
    let again = p.ok(p.post(&starters_url(org), &c.rahul, same));
    assert_eq!(again["starter"]["version"], 1);

    // Changing HTML bumps version to 2
    let mut v2 = starter_payload("Team Requests", UPDATED_HTML);
    v2["id"] = json!(id);
    let updated = p.ok(p.post(&starters_url(org), &c.rahul, v2));
    assert_eq!(updated["starter"]["version"], 2);

    // Guest (Lena) can list and read the starter, but cannot publish or delete
    let feed = p.ok(p.get(&starters_url(org), &c.lena));
    assert_eq!(feed["starters"].as_array().unwrap().len(), 1);
    assert_eq!(feed["starters"][0]["id"], id);
    assert_eq!(feed["starters"][0]["version"], 2);
    assert_eq!(feed["canPublish"], false);
    assert_eq!(feed["starters"][0]["canEdit"], false);

    let full = p.ok(p.get(&format!("{}/{id}", starters_url(org)), &c.lena));
    assert_eq!(full["starter"]["html"], UPDATED_HTML);
    assert_eq!(full["starter"]["header"]["name"], "Team Requests");
    // The plan a version of Builder sends along is its maker's: nobody gets it, the maker included.
    assert!(full["starter"].get("plan").is_none() && updated["starter"].get("plan").is_none(), "{full}");

    assert_eq!(p.post(&starters_url(org), &c.lena, starter_payload("Guest Starter", SAMPLE_HTML)).0, 403);
    assert_eq!(p.delete(&format!("{}/{id}", starters_url(org)), &c.lena).0, 403);

    // Author can rename/reword via PATCH
    let patched = p.ok(p.patch(
        &format!("{}/{id}", starters_url(org)),
        &c.rahul,
        json!({ "name": "Ops Requests", "about": "Shared intake for ops." }),
    ));
    assert_eq!(patched["starter"]["name"], "Ops Requests");
    assert_eq!(patched["starter"]["about"], "Shared intake for ops.");

    // Org admin (operator) can manage and remove another member's starter
    let admin_feed = p.ok(p.get(&starters_url(org), &c.w.op));
    assert_eq!(admin_feed["canManage"], true);
    assert_eq!(admin_feed["starters"][0]["canEdit"], true);

    p.ok(p.delete(&format!("{}/{id}", starters_url(org)), &c.w.op));
    assert_eq!(p.get(&format!("{}/{id}", starters_url(org)), &c.rahul).0, 404);
    assert_eq!(p.ok(p.get(&starters_url(org), &c.rahul))["starters"].as_array().unwrap().len(), 0);
}

#[test]
fn org_builder_starter_rejects_secrets_and_local_paths() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;

    let with_secret = starter_payload("Leak", "<html><body>token: ghp_1234567890abcdefghij1234567890abcd</body></html>");
    assert_eq!(p.post(&starters_url(org), &c.rahul, with_secret).0, 400);

    let with_path = starter_payload("Local Path", "<html><body>/Users/alice/Documents/notes.txt</body></html>");
    assert_eq!(p.post(&starters_url(org), &c.rahul, with_path).0, 400);
}

#[test]
fn org_builder_starter_header_is_read_like_the_page() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let mut inside = starter_payload("Header", SAMPLE_HTML);
    inside["header"]["settings"] = json!([{ "default": "Bearer abcdef" }]);
    let (status, said) = p.post(&starters_url(org), &c.rahul, inside);
    assert_eq!(status, 400);
    assert!(said.to_string().contains("Starter header"), "{said}");
}

#[test]
fn org_builder_starter_under_a_removed_ones_id_is_its_new_makers() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let mut first = starter_payload("Team Requests", SAMPLE_HTML);
    first["id"] = json!("requests");
    p.ok(p.post(&starters_url(org), &c.rahul, first.clone()));
    let one = format!("{}/requests", starters_url(org));
    p.ok(p.delete(&one, &c.rahul));
    p.ok(p.post(&starters_url(org), &c.outsider, first));
    let (theirs, not) = (p.ok(p.get(&one, &c.outsider))["starter"].clone(), p.ok(p.get(&one, &c.rahul))["starter"].clone());
    assert_eq!((&theirs["mine"], &theirs["canEdit"]), (&json!(true), &json!(true)));
    assert_eq!((&not["mine"], &not["canEdit"]), (&json!(false), &json!(false)));
    assert_eq!(p.patch(&one, &c.rahul, json!({ "name": "Mine" })).0, 403);
    p.ok(p.patch(&one, &c.outsider, json!({ "name": "Support requests" })));
}
