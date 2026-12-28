//! Sharing an app with people of a workspace (docs/design/builder-share.md): everyone or named people, the inbox rows that tell
//! them, asking an admin, new versions, changing who it is for, and stopping. What must be refused is here too.
use crate::common::*;
use serde_json::{json, Value};

fn app(id: &str, version: &str) -> Vec<u8> {
    app_saying(id, version, None)
}
/// The same app with the maker's own words about this version in it.
fn app_saying(id: &str, version: &str, news: Option<&str>) -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": "Equipment", "version": version,
        "publisher": {"id": "asha", "name": "Asha"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "storage.kv", "reason": "Keep the list"}],
    });
    let (manifest, listing) = (serde_json::to_vec(&manifest).unwrap(), serde_json::to_vec(&json!({ "whatsNew": news })).unwrap());
    let mut files: Vec<(&str, &[u8])> = vec![("manifest.json", &manifest), ("ui/index.html", b"<html></html>")];
    if news.is_some() {
        files.push(("listing/listing.json", &listing));
    }
    mini_portal::scan::build_package(&files).unwrap()
}

struct Team {
    w: World,
    asha: (String, String), // workspace admin
    ravi: (String, String),
    priya: (String, String),
    olga: (String, String), // in another workspace
}

fn team(p: &TestPortal) -> Team {
    let w = world(p);
    let join = |name: &str, ws: &str| p.join(&w.op, &w.org, &format!("{name}@acme.test"), "member", &[ws]);
    let (asha, ravi, priya, olga) = (join("asha", &w.eng), join("ravi", &w.eng), join("priya", &w.eng), join("olga", &w.support));
    p.ok(p.post(&format!("/workspaces/{}/members", w.eng), &w.op, json!({"userId": asha.1, "role": "admin"})));
    Team { w, asha, ravi, priya, olga }
}

const ID: &str = "com.asha.equipment";

fn share(p: &TestPortal, t: &Team, who: &str, version: &str, people: Option<&str>) -> (u16, Value) {
    let mut f = vec![("scopeKind", "workspace"), ("scopeId", t.w.eng.as_str())];
    if let Some(x) = people {
        f.push(("people", x));
    }
    p.upload(who, &app(ID, version), &f)
}
/// The version of the app this person can get in Engineering, if any.
fn gets(p: &TestPortal, t: &Team, who: &str) -> Option<String> {
    let c = p.ok(p.get(&format!("/catalog?org={}&workspace={}", t.w.org, t.w.eng), who));
    c["items"].as_array().unwrap().iter().find(|i| i["packageId"] == ID).map(|i| i["version"].as_str().unwrap().to_string())
}
fn can_download(p: &TestPortal, who: &str, version: &str) -> u16 {
    p.get(&format!("/packages/{ID}/versions/{version}/download"), who).0
}
/// `(kind, sender, id, read)` of the rows about apps in this person's inbox.
fn told(p: &TestPortal, t: &Team, who: &str) -> Vec<(String, String, String, bool)> {
    let r = p.ok(p.get(&format!("/orgs/{}/notifications?apps=1", t.w.org), who));
    let s = |v: &Value| v.as_str().unwrap_or_default().to_string();
    r["notifications"].as_array().unwrap().iter().filter(|n| s(&n["kind"]).starts_with("app_"))
        .map(|n| { assert_eq!(n["title"], "Equipment"); assert_eq!(n["packageId"], ID); (s(&n["kind"]), s(&n["sender"]), s(&n["id"]), !n["readAt"].is_null()) })
        .collect()
}
fn kinds(p: &TestPortal, t: &Team, who: &str) -> Vec<String> {
    told(p, t, who).into_iter().map(|x| x.0).collect()
}
fn stop(p: &TestPortal, t: &Team, who: &str) -> (u16, Value) {
    p.post(&format!("/packages/{ID}/unshare"), who, json!({"scopeKind": "workspace", "scopeId": t.w.eng}))
}

#[test]
fn an_offered_version_says_what_its_maker_wrote_about_it() {
    let p = start();
    let t = team(&p);
    let item = |who: &str| p.ok(p.get(&format!("/catalog?org={}&workspace={}", t.w.org, t.w.eng), who))["items"][0].clone();
    let scope = [("scopeKind", "workspace"), ("scopeId", t.w.eng.as_str())];
    p.ok(share(&p, &t, &t.asha.0, "1.0.1", None));
    assert!(item(&t.ravi.0).get("listing").is_none(), "a version without words says nothing");
    p.ok(p.upload(&t.asha.0, &app_saying(ID, "1.0.2", Some("The phone is called mobile now.")), &scope));
    assert_eq!(item(&t.ravi.0)["version"], "1.0.2");
    assert_eq!(item(&t.ravi.0)["listing"], json!({ "whatsNew": "The phone is called mobile now." }));
    // the next version has nothing to say: the words of the one before are not repeated for it
    p.ok(share(&p, &t, &t.asha.0, "1.0.3", None));
    assert!(item(&t.ravi.0).get("listing").is_none());
}

#[test]
fn everyone_in_the_workspace_is_told_once_and_nobody_else() {
    let p = start();
    let t = team(&p);
    assert_eq!(p.ok(share(&p, &t, &t.asha.0, "1.0.1", None))["listing"]["status"], "approved");
    assert_eq!(gets(&p, &t, &t.ravi.0).as_deref(), Some("1.0.1"));
    assert_eq!(kinds(&p, &t, &t.ravi.0), ["app_shared"]);
    assert_eq!(kinds(&p, &t, &t.priya.0), ["app_shared"]);
    assert!(kinds(&p, &t, &t.asha.0).is_empty(), "the person who shares is not told");
    assert!(kinds(&p, &t, &t.olga.0).is_empty(), "someone in another workspace is not told");
    assert_eq!(can_download(&p, &t.olga.0, "1.0.1"), 404);
    // an older Mini, which does not ask for these rows, gets none
    let old = p.ok(p.get(&format!("/orgs/{}/notifications", t.w.org), &t.ravi.0));
    assert_eq!(old["notifications"].as_array().unwrap().len(), 0);
    // a new version is an update, not news
    p.ok(share(&p, &t, &t.asha.0, "1.0.2", None));
    assert_eq!(gets(&p, &t, &t.ravi.0).as_deref(), Some("1.0.2"));
    let row = told(&p, &t, &t.ravi.0);
    assert_eq!(row.len(), 1);
    // read stays read, for this person only
    p.ok(p.post(&format!("/orgs/{}/notifications/{}/read", t.w.org, row[0].2), &t.ravi.0, json!({})));
    assert!(told(&p, &t, &t.ravi.0)[0].3);
    assert!(!told(&p, &t, &t.priya.0)[0].3);
}

#[test]
fn named_people_get_it_and_the_rest_of_the_workspace_does_not() {
    let p = start();
    let t = team(&p);
    let l = p.ok(share(&p, &t, &t.asha.0, "1.0.1", Some(&t.ravi.1)))["listing"].clone();
    assert_eq!(l["people"][0]["id"], json!(t.ravi.1));
    assert_eq!(gets(&p, &t, &t.ravi.0).as_deref(), Some("1.0.1"));
    assert_eq!(can_download(&p, &t.ravi.0, "1.0.1"), 200);
    assert_eq!(gets(&p, &t, &t.asha.0).as_deref(), Some("1.0.1"));
    assert_eq!(gets(&p, &t, &t.priya.0), None);
    assert_eq!(can_download(&p, &t.priya.0, "1.0.1"), 404);
    assert_eq!(p.get(&format!("/packages/{ID}"), &t.priya.0).0, 404);
    assert_eq!(p.get(&format!("/packages/{ID}/versions"), &t.priya.0).0, 404);
    assert!(kinds(&p, &t, &t.priya.0).is_empty());
    // nor does the workspace's event feed name it to the others
    let feed = |who: &str| p.ok(p.get(&format!("/orgs/{}/events?since=0&limit=200", t.w.org), who)).to_string();
    assert!(!feed(&t.priya.0).contains(ID));
    assert!(feed(&t.ravi.0).contains(ID));

    // the same version for one more person: only the new one is told, and there is one listing, not two
    let relist = |people: Value| p.post(&format!("/packages/{ID}/versions/1.0.1/listings"), &t.asha.0, json!({"scopeKind": "workspace", "scopeId": t.w.eng, "people": people}));
    p.ok(relist(json!([t.ravi.1, t.priya.1])));
    assert_eq!(kinds(&p, &t, &t.priya.0), ["app_shared"]);
    let live = |p: &TestPortal| p.ok(p.get(&format!("/orgs/{}/listings", t.w.org), &t.asha.0))["listings"].as_array().unwrap().iter().filter(|l| l["status"] == "approved").count();
    assert_eq!(live(&p), 1);
    assert_eq!(relist(json!([t.priya.1, t.ravi.1])).0, 409, "the same people again is a repeat");
    // fewer people: the one left out no longer gets it, an older version included
    p.ok(share(&p, &t, &t.asha.0, "1.0.2", Some(&t.priya.1)));
    assert_eq!(gets(&p, &t, &t.ravi.0), None);
    assert_eq!(can_download(&p, &t.ravi.0, "1.0.1"), 404);
    assert!(kinds(&p, &t, &t.ravi.0).is_empty());
    // and back to everyone
    p.ok(p.post(&format!("/packages/{ID}/versions/1.0.2/listings"), &t.asha.0, json!({"scopeKind": "workspace", "scopeId": t.w.eng})));
    assert_eq!(gets(&p, &t, &t.ravi.0).as_deref(), Some("1.0.2"));
}

#[test]
fn only_people_who_are_here_can_be_named() {
    let p = start();
    let t = team(&p);
    for (who, why) in [(t.olga.1.as_str(), "in another workspace"), ("usr_nobody", "nobody"), (t.asha.1.as_str(), "only the sender"), (" , ", "empty")] {
        assert_eq!(share(&p, &t, &t.asha.0, "1.0.1", Some(who)).0, 400, "{why}");
    }
    let everywhere = p.upload(&t.w.op, &app(ID, "1.0.1"), &[("scopeKind", "org"), ("scopeId", &t.w.org), ("people", &t.ravi.1)]);
    assert_eq!(everywhere.0, 400, "people are chosen in a workspace or project");
    let must = p.upload(&t.asha.0, &app(ID, "1.0.1"), &[("scopeKind", "workspace"), ("scopeId", &t.w.eng), ("people", &t.ravi.1), ("availability", "required")]);
    assert_eq!(must.0, 400, "an app cannot be required of chosen people");
    assert_eq!(gets(&p, &t, &t.ravi.0), None, "nothing was kept from a refused share");
    // someone taken out of the workspace afterwards gets nothing more
    p.ok(share(&p, &t, &t.asha.0, "1.0.1", Some(&t.ravi.1)));
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", t.w.eng, t.ravi.1), &t.w.op));
    assert_eq!(can_download(&p, &t.ravi.0, "1.0.1"), 404);
    assert!(kinds(&p, &t, &t.ravi.0).is_empty());
}

fn member_share(p: &TestPortal, t: &Team, on: bool) {
    let pol = format!("/orgs/{}/policies/publishing", t.w.org);
    p.ok(p.put(&pol, &t.w.op, json!({"memberShare": on})));
    p.ok(p.post(&format!("{pol}/publish"), &t.w.op, json!({})));
}
fn alone(p: &TestPortal, t: &Team, who: &str) -> bool {
    p.ok(p.get(&format!("/workspaces/{}/members", t.w.eng), who))["mayShareAlone"].as_bool().unwrap()
}

#[test]
fn a_member_shares_their_own_app_in_their_own_workspace_without_an_admin() {
    let p = start();
    let t = team(&p);
    assert!(alone(&p, &t, &t.ravi.0));
    assert_eq!(p.ok(share(&p, &t, &t.ravi.0, "1.0.1", Some(&t.priya.1)))["listing"]["status"], "approved");
    assert_eq!(gets(&p, &t, &t.priya.0).as_deref(), Some("1.0.1"));
    assert_eq!(kinds(&p, &t, &t.priya.0), ["app_shared"]);
    assert!(kinds(&p, &t, &t.asha.0).is_empty(), "there is nothing for the admin to answer");
    // An admin still sees it, and can still take it out.
    let all = p.ok(p.get(&format!("/orgs/{}/listings", t.w.org), &t.w.op));
    let id = all["listings"][0]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/listings/{id}/decide"), &t.asha.0, json!({"decision": "block", "note": "Not here"})));
    assert_eq!(gets(&p, &t, &t.priya.0), None);
    // A block is not gone round by sharing again, nor by a new version: the admin is asked from now on.
    assert!(share(&p, &t, &t.ravi.0, "1.0.1", None).0 >= 400);
    let next = p.ok(share(&p, &t, &t.ravi.0, "1.0.2", None))["listing"].clone();
    assert_eq!(next["status"], "pending");
    assert_eq!(gets(&p, &t, &t.priya.0), None);
    p.ok(p.post(&format!("/listings/{}/decide", next["id"].as_str().unwrap()), &t.asha.0, json!({"decision": "approve"})));
    assert_eq!(p.ok(share(&p, &t, &t.ravi.0, "1.0.3", None))["listing"]["status"], "approved", "a yes counts for what comes after it");
}

#[test]
fn a_member_shares_alone_only_where_they_work_and_never_as_required() {
    let p = start();
    let t = team(&p);
    let put = |who: &str, id: &str, f: &[(&str, &str)]| p.upload(who, &app(id, "1.0.0"), f);
    // A new version of an app someone else made would reach everyone who has it.
    p.ok(share(&p, &t, &t.asha.0, "1.0.1", None));
    assert_eq!(p.ok(share(&p, &t, &t.ravi.0, "1.0.2", None))["listing"]["status"], "pending");
    assert_eq!(gets(&p, &t, &t.priya.0).as_deref(), Some("1.0.1"));
    // Someone else's workspace, or the whole organization, or an app nobody can turn down.
    assert!(put(&t.ravi.0, "com.ravi.a", &[("scopeKind", "workspace"), ("scopeId", &t.w.support)]).0 >= 400);
    assert_eq!(p.ok(put(&t.ravi.0, "com.ravi.b", &[("scopeKind", "org"), ("scopeId", &t.w.org)]))["listing"]["status"], "pending");
    assert!(put(&t.ravi.0, "com.ravi.c", &[("scopeKind", "workspace"), ("scopeId", &t.w.eng), ("availability", "required")]).0 >= 400);
    let guest = p.join(&t.w.op, &t.w.org, "gus@partner.test", "guest", &[&t.w.eng]);
    assert!(!alone(&p, &t, &guest.0));
    assert!(share(&p, &t, &guest.0, "1.0.1", None).0 >= 400);
}

#[test]
fn a_member_asks_an_admin_and_hears_the_answer() {
    let p = start();
    let t = team(&p);
    let bad = p.put(&format!("/orgs/{}/policies/publishing", t.w.org), &t.w.op, json!({"memberShare": "no"}));
    assert_eq!(bad.0, 400);
    member_share(&p, &t, false);
    assert!(!alone(&p, &t, &t.ravi.0) && alone(&p, &t, &t.asha.0));
    let ask = |v: &str| p.ok(share(&p, &t, &t.ravi.0, v, Some(&t.priya.1)))["listing"].clone();
    let l = ask("1.0.1");
    assert_eq!(l["status"], "pending", "naming people does not go round the admin");
    assert_eq!(gets(&p, &t, &t.priya.0), None);
    assert_eq!(can_download(&p, &t.priya.0, "1.0.1"), 404);
    assert!(kinds(&p, &t, &t.priya.0).is_empty());
    assert_eq!(kinds(&p, &t, &t.asha.0), ["app_review"]);
    let decide = |l: &Value, body: Value| p.ok(p.post(&format!("/listings/{}/decide", l["id"].as_str().unwrap()), &t.asha.0, body));
    decide(&l, json!({"decision": "reject", "note": "Add a due date first"}));
    assert_eq!(kinds(&p, &t, &t.ravi.0), ["app_decided"]);
    assert!(kinds(&p, &t, &t.asha.0).is_empty(), "an answered request leaves the admin's inbox");
    let l = ask("1.0.2");
    decide(&l, json!({"decision": "approve"}));
    assert_eq!(gets(&p, &t, &t.priya.0).as_deref(), Some("1.0.2"));
    assert_eq!(kinds(&p, &t, &t.priya.0), ["app_shared"]);
    assert_eq!(kinds(&p, &t, &t.ravi.0), ["app_decided", "app_decided"]);
}

#[test]
fn stopping_takes_every_version_back_at_once() {
    let p = start();
    let t = team(&p);
    assert_eq!(stop(&p, &t, &t.asha.0).0, 404, "nothing to stop");
    p.ok(share(&p, &t, &t.asha.0, "1.0.1", None));
    p.ok(share(&p, &t, &t.asha.0, "1.0.2", None));
    assert_eq!(stop(&p, &t, &t.ravi.0).0, 404, "someone else's share is not theirs to stop");
    assert_eq!(p.ok(stop(&p, &t, &t.asha.0))["withdrawn"], 2);
    assert_eq!(gets(&p, &t, &t.ravi.0), None, "the older version does not come back");
    assert_eq!(can_download(&p, &t.ravi.0, "1.0.1"), 404);
    assert!(kinds(&p, &t, &t.ravi.0).is_empty());
    // sharing again is news again
    p.ok(share(&p, &t, &t.asha.0, "1.0.3", None));
    assert_eq!(kinds(&p, &t, &t.ravi.0), ["app_shared"]);
}

#[test]
fn the_switch_in_settings_and_the_publishing_policy_are_one_value() {
    let p = start();
    let t = team(&p);
    let area = format!("/orgs/{}/policies/publishing", t.w.org);
    let set = |who: &str, body: serde_json::Value| p.patch(&area, who, body);
    let row = || {
        let all = p.ok(p.get(&format!("/orgs/{}/policies", t.w.org), &t.w.op));
        all["policies"].as_array().unwrap().iter().find(|r| r["area"] == "publishing").unwrap().clone()
    };
    assert!(p.ok(p.get("/health", ""))["features"].as_array().unwrap().iter().any(|f| f == "policy.keys"));
    // Only who may change the policy may change the switch; anyone in the organization sees how it is set.
    let guest = p.join(&t.w.op, &t.w.org, "gus@partner.test", "guest", &[&t.w.eng]);
    for who in [&t.ravi.0, &guest.0] {
        assert_eq!(set(who, json!({"memberShare": false})).0, 403);
    }
    assert_eq!(set(&t.w.op, json!({"memberShare": "no"})).0, 400);
    assert_eq!(set(&t.w.op, json!({})).0, 400);
    assert_eq!(set(&t.w.op, json!([])).0, 400);
    assert!(row()["published"].is_null() && alone(&p, &t, &t.ravi.0), "a refused change changes nothing");

    // Someone has published other rules and is still working on a draft.
    p.ok(p.put(&area, &t.w.op, json!({"publishRequires": "member", "approverCanApproveOrg": false})));
    p.ok(p.post(&format!("{area}/publish"), &t.w.op, json!({})));
    p.ok(p.put(&area, &t.w.op, json!({"publishRequires": "developer", "approverCanApproveOrg": false})));

    // Shared while members may; one more is still waiting when the switch goes back on.
    assert_eq!(p.ok(share(&p, &t, &t.ravi.0, "1.0.1", None))["listing"]["status"], "approved");
    p.ok(set(&t.w.op, json!({"memberShare": false})));
    let off = row();
    assert_eq!(off["published"]["json"], json!({"publishRequires": "member", "approverCanApproveOrg": false, "memberShare": false}));
    assert_eq!(off["published"]["version"], 2);
    assert_eq!(off["draft"]["json"], json!({"publishRequires": "developer", "approverCanApproveOrg": false, "memberShare": false}), "the draft keeps its edits and is not published");
    assert_eq!(p.ok(p.get(&format!("/orgs/{}/policy", t.w.org), &t.ravi.0))["policies"]["publishing"]["json"]["memberShare"], false);
    assert!(!alone(&p, &t, &t.ravi.0));
    assert_eq!(gets(&p, &t, &t.priya.0).as_deref(), Some("1.0.1"), "what was shared stays shared");
    let next = p.ok(share(&p, &t, &t.ravi.0, "1.0.2", None))["listing"].clone();
    assert_eq!(next["status"], "pending");

    // The same value again is not a new version.
    p.ok(set(&t.w.op, json!({"memberShare": false})));
    assert_eq!(row()["published"]["version"], 2);

    p.ok(set(&t.w.op, json!({"memberShare": true})));
    assert!(alone(&p, &t, &t.ravi.0));
    assert_eq!(gets(&p, &t, &t.priya.0).as_deref(), Some("1.0.1"), "what was waiting still waits for its answer");
    p.ok(p.post(&format!("/listings/{}/decide", next["id"].as_str().unwrap()), &t.asha.0, json!({"decision": "approve"})));
    assert_eq!(gets(&p, &t, &t.priya.0).as_deref(), Some("1.0.2"));

    // Publishing the draft afterwards does not undo the switch.
    p.ok(p.post(&format!("{area}/publish"), &t.w.op, json!({})));
    assert_eq!(row()["published"]["json"], json!({"publishRequires": "developer", "approverCanApproveOrg": false, "memberShare": true}));
}
