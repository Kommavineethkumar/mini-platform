//! Who looks after a shared app, and retiring one (`service::app_keeping`): asking, saying yes or no, an owner who leaves, an admin
//! who takes over, and an app that is retired and brought back. Everything that must be refused is here too.
use crate::common::*;
use serde_json::{json, Value};

const ID: &str = "com.ravi.equipment";
const NEWER: &str = "com.asha.stock";

fn app(id: &str, name: &str, version: &str) -> Vec<u8> {
    let manifest = json!({
        "schema": "mini.app/v1", "id": id, "name": name, "version": version,
        "publisher": {"id": "acme", "name": "Acme"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}],
        "capabilities": [{"id": "storage.kv", "reason": "Keep the list"}],
    });
    mini_portal::scan::build_package(&[("manifest.json", &serde_json::to_vec(&manifest).unwrap()), ("ui/index.html", b"<html></html>")]).unwrap()
}

type Who = (String, String);
struct Team {
    w: World,
    asha: Who, // workspace admin
    ravi: Who, // made the app
    priya: Who,
    vera: Who, // may look, not change
    olga: Who, // in another workspace
}

fn team(p: &TestPortal) -> Team {
    let w = world(p);
    let join = |name: &str, ws: &str| p.join(&w.op, &w.org, &format!("{name}@acme.test"), "member", &[ws]);
    let (asha, ravi, priya, vera, olga) = (join("asha", &w.eng), join("ravi", &w.eng), join("priya", &w.eng), join("vera", &w.eng), join("olga", &w.support));
    p.ok(p.post(&format!("/workspaces/{}/members", w.eng), &w.op, json!({"userId": asha.1, "role": "admin"})));
    p.ok(p.post(&format!("/workspaces/{}/members", w.eng), &w.op, json!({"userId": vera.1, "role": "viewer"})));
    Team { w, asha, ravi, priya, vera, olga }
}

/// Shares `version` with the workspace; an admin lets it in when it has to wait.
fn share(p: &TestPortal, t: &Team, who: &Who, version: &str, people: Option<&str>) -> (u16, Value) {
    let mut f = vec![("scopeKind", "workspace"), ("scopeId", t.w.eng.as_str())];
    if let Some(x) = people {
        f.push(("people", x));
    }
    let r = p.upload(&who.0, &app(ID, "Equipment", version), &f);
    if r.0 < 300 && r.1["listing"]["status"] == "pending" {
        p.ok(p.post(&format!("/listings/{}/decide", r.1["listing"]["id"].as_str().unwrap()), &t.asha.0, json!({"decision": "approve"})));
    }
    r
}
fn shared(p: &TestPortal) -> Team {
    let t = team(p);
    p.ok(share(p, &t, &t.ravi, "1.0.1", None));
    t
}
fn step(p: &TestPortal, t: &Team, who: &Who, step: &str, mut body: Value) -> (u16, Value) {
    body["org"] = json!(t.w.org);
    p.post(&format!("/packages/{ID}/keeping/{step}"), &who.0, body)
}
fn ask(p: &TestPortal, t: &Team, by: &Who, to: &Who) -> (u16, Value) {
    step(p, t, by, "offer", json!({"to": to.1, "note": "The list is up to date."}))
}
fn keeping(p: &TestPortal, t: &Team, who: &Who) -> (u16, Value) {
    p.get(&format!("/packages/{ID}/keeping?org={}&people=1", t.w.org), &who.0)
}
fn owner(p: &TestPortal, t: &Team) -> String {
    p.ok(keeping(p, t, &t.asha))["owner"]["id"].as_str().unwrap().to_string()
}
fn may(k: &Value) -> Vec<&str> {
    ["handOver", "take", "answer", "retire", "bringBack"].into_iter().filter(|c| k["can"][*c] == json!(true)).collect()
}
fn listed(p: &TestPortal, t: &Team, who: &Who, route: &str) -> Option<Value> {
    let c = p.ok(p.get(&format!("/{route}?org={}&workspace={}", t.w.org, t.w.eng), &who.0));
    c["items"].as_array().unwrap().iter().find(|i| i["packageId"] == ID).cloned()
}
fn can_download(p: &TestPortal, who: &Who, version: &str) -> u16 {
    p.get(&format!("/packages/{ID}/versions/{version}/download"), &who.0).0
}
fn rows(p: &TestPortal, t: &Team, who: &Who) -> Vec<Value> {
    let r = p.ok(p.get(&format!("/orgs/{}/notifications?keeping=1", t.w.org), &who.0));
    r["notifications"].as_array().unwrap().iter().filter(|n| n["packageId"] == ID).cloned().collect()
}
fn kinds(p: &TestPortal, t: &Team, who: &Who) -> Vec<String> {
    rows(p, t, who).iter().map(|n| n["kind"].as_str().unwrap().to_string()).collect()
}
fn leave(p: &TestPortal, t: &Team, who: &Who, body: Value) {
    p.ok(p.post(&format!("/orgs/{}/members/{}/offboard", t.w.org, who.1), &t.w.op, body));
}
fn feed(p: &TestPortal, t: &Team, who: &Who) -> usize {
    let e = p.ok(p.get(&format!("/orgs/{}/events?since=0&limit=200", t.w.org), &who.0));
    e["events"].as_array().unwrap().iter().filter(|e| e["type"] == "package.keeping").count()
}

#[test]
fn an_app_changes_hands_when_the_next_one_says_yes() {
    let p = start();
    let t = shared(&p);
    let k = p.ok(keeping(&p, &t, &t.ravi));
    assert_eq!((k["owner"]["name"].as_str(), k["isOwner"].as_bool()), (Some("ravi"), Some(true)));
    assert_eq!(may(&k), ["handOver", "retire"]);
    let could: Vec<&str> = k["people"].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap()).collect();
    assert!(could.contains(&"priya") && could.contains(&"asha") && !could.contains(&"ravi") && !could.contains(&"vera") && !could.contains(&"olga"), "{could:?}");
    // everybody who has it sees whose it is, and nothing they could press
    let k = p.ok(keeping(&p, &t, &t.priya));
    assert_eq!(k["owner"]["name"], "ravi");
    assert!(may(&k).is_empty() && k["people"].is_null());

    let k = p.ok(ask(&p, &t, &t.ravi, &t.priya));
    assert_eq!(k["offer"]["to"]["name"], "priya");
    assert_eq!(owner(&p, &t), t.ravi.1, "nothing changes before the yes");
    let row = &rows(&p, &t, &t.priya)[0];
    assert_eq!((row["kind"].as_str(), row["sender"].as_str(), row["title"].as_str(), row["body"].as_str(), row["workspaceId"].as_str()),
        (Some("app_offer"), Some("ravi"), Some("Equipment"), Some("The list is up to date."), Some(t.w.eng.as_str())));
    assert_eq!(may(&p.ok(keeping(&p, &t, &t.priya))), ["answer"]);
    // who is asked is between them, whoever may pass it on, and nobody else; an older Mini gets no row
    assert!(p.ok(keeping(&p, &t, &t.vera))["offer"].is_null());
    assert!(kinds(&p, &t, &t.vera).is_empty());
    let old = p.ok(p.get(&format!("/orgs/{}/notifications?apps=1", t.w.org), &t.priya.0));
    assert!(!old.to_string().contains("app_offer"));
    assert_eq!((feed(&p, &t, &t.vera), feed(&p, &t, &t.priya)), (0, 1));

    let k = p.ok(step(&p, &t, &t.priya, "accept", json!({})));
    assert_eq!((k["isOwner"].as_bool(), k["owner"]["name"].as_str(), k["offer"].is_null()), (Some(true), Some("priya"), true));
    assert!(kinds(&p, &t, &t.priya).is_empty(), "answered");
    assert_eq!(kinds(&p, &t, &t.ravi), ["app_passed"]);
    assert_eq!(rows(&p, &t, &t.ravi)[0]["sender"], "priya");
    assert_eq!(feed(&p, &t, &t.vera), 1);
    // it is the same app with the same versions, for everybody who had it
    for who in [&t.ravi, &t.priya, &t.vera] {
        assert_eq!(listed(&p, &t, who, "catalog").unwrap()["version"], "1.0.1");
        assert_eq!(can_download(&p, who, "1.0.1"), 200);
    }
    // the next version is the new owner's to share alone; one from the old owner waits for an admin now, as anybody's would
    let old = p.ok(p.upload(&t.ravi.0, &app(ID, "Equipment", "1.0.2"), &[("scopeKind", "workspace"), ("scopeId", &t.w.eng)]));
    assert_eq!(old["listing"]["status"], "pending");
    let new = p.ok(p.upload(&t.priya.0, &app(ID, "Equipment", "1.0.3"), &[("scopeKind", "workspace"), ("scopeId", &t.w.eng)]));
    assert_eq!(new["listing"]["status"], "approved");
    assert_eq!(listed(&p, &t, &t.ravi, "catalog").unwrap()["version"], "1.0.3");
    assert_eq!(may(&p.ok(keeping(&p, &t, &t.ravi))), Vec::<&str>::new());
}

#[test]
fn only_the_owner_or_an_admin_there_asks_and_only_the_person_asked_answers() {
    let p = start();
    let t = shared(&p);
    assert_eq!(ask(&p, &t, &t.priya, &t.vera).0, 403);
    assert_eq!(ask(&p, &t, &t.olga, &t.priya).0, 404, "somebody who can't see the app learns nothing");
    assert_eq!(keeping(&p, &t, &t.olga).0, 404);
    let (token, user) = p.register("stranger@else.test", "stranger", None);
    let out = (token, user["user"]["id"].as_str().unwrap().to_string());
    assert_eq!(keeping(&p, &t, &out).0, 404);
    // only somebody who can share the next version where people have it
    for (to, why) in [(&t.vera, "may only look"), (&t.olga, "in another workspace"), (&out, "in no organisation here"), (&("".into(), "usr_nobody".into()), "nobody")] {
        let r = ask(&p, &t, &t.ravi, to);
        assert_eq!((r.0, r.1["error"]["detail"]["reason"].as_str().or(r.1["detail"]["reason"].as_str())), (400, Some("not_able")), "{why}: {}", r.1);
    }
    assert_eq!(ask(&p, &t, &t.ravi, &t.ravi).0, 400);
    assert_eq!(step(&p, &t, &t.ravi, "offer", json!({})).0, 400);
    assert_eq!(step(&p, &t, &t.ravi, "sell", json!({})).0, 404);

    p.ok(ask(&p, &t, &t.ravi, &t.priya));
    for who in [&t.ravi, &t.asha, &t.vera, &t.olga] {
        assert_eq!(step(&p, &t, who, "accept", json!({})).0, 404);
        assert_eq!(step(&p, &t, who, "decline", json!({})).0, 404);
    }
    assert_eq!(step(&p, &t, &t.vera, "take_back", json!({})).0, 403);
    // somebody else is asked instead: the first one no longer is
    p.ok(ask(&p, &t, &t.ravi, &t.asha));
    assert!(kinds(&p, &t, &t.priya).is_empty());
    assert_eq!(step(&p, &t, &t.priya, "accept", json!({})).0, 404);
    p.ok(step(&p, &t, &t.ravi, "take_back", json!({})));
    assert!(kinds(&p, &t, &t.asha).is_empty());
    assert_eq!(step(&p, &t, &t.asha, "accept", json!({})).0, 404);
    assert_eq!(step(&p, &t, &t.ravi, "take_back", json!({})).0, 409);
    // no: whoever asked hears, and it stays theirs
    p.ok(ask(&p, &t, &t.ravi, &t.priya));
    p.ok(step(&p, &t, &t.priya, "decline", json!({})));
    assert_eq!(kinds(&p, &t, &t.ravi), ["app_declined"]);
    assert_eq!(owner(&p, &t), t.ravi.1);
    // asking again takes that row away
    p.ok(ask(&p, &t, &t.ravi, &t.priya));
    assert!(kinds(&p, &t, &t.ravi).is_empty());
    // whoever may no longer share there can't say yes any more
    p.ok(p.post(&format!("/workspaces/{}/members", t.w.eng), &t.w.op, json!({"userId": t.priya.1, "role": "viewer"})));
    assert_eq!(step(&p, &t, &t.priya, "accept", json!({})).0, 403);
    assert_eq!(owner(&p, &t), t.ravi.1);
}

#[test]
fn an_admin_who_is_one_no_longer_leaves_no_offer_behind() {
    let p = start();
    let t = shared(&p);
    p.ok(ask(&p, &t, &t.asha, &t.priya));
    assert_eq!(kinds(&p, &t, &t.priya), ["app_offer"]);
    p.ok(p.post(&format!("/workspaces/{}/members", t.w.eng), &t.w.op, json!({"userId": t.asha.1, "role": "member"})));
    assert!(kinds(&p, &t, &t.priya).is_empty());
    assert_eq!(step(&p, &t, &t.priya, "accept", json!({})).0, 404);
    assert_eq!(step(&p, &t, &t.asha, "take", json!({})).0, 403);
}

#[test]
fn when_its_owner_leaves_an_admin_is_asked_to_choose_and_nobody_loses_the_app() {
    let p = start();
    let t = shared(&p);
    leave(&p, &t, &t.ravi, json!({}));
    let k = p.ok(keeping(&p, &t, &t.asha));
    assert_eq!((k["owner"]["name"].as_str(), k["owner"]["here"].as_bool()), (Some("ravi"), Some(false)));
    assert_eq!(may(&k), ["handOver", "take", "retire"]);
    let could: Vec<&str> = k["people"].as_array().unwrap().iter().map(|x| x["name"].as_str().unwrap()).collect();
    assert!(could.contains(&"priya") && !could.contains(&"asha"), "whoever can take it on at once is not somebody to ask: {could:?}");
    assert_eq!(kinds(&p, &t, &t.asha), ["app_alone"]);
    assert!(kinds(&p, &t, &t.priya).is_empty(), "only whoever can do something about it is told");
    assert_eq!(p.ok(keeping(&p, &t, &t.priya))["owner"]["here"], false);
    assert_eq!(can_download(&p, &t.priya, "1.0.1"), 200);
    assert_eq!(step(&p, &t, &t.priya, "take", json!({})).0, 403);
    assert!(step(&p, &t, &t.ravi, "retire", json!({})).0 >= 400, "whoever left decides nothing");
    // somebody is asked: nothing waits on the admin; they say no: it does again
    p.ok(ask(&p, &t, &t.asha, &t.priya));
    assert!(kinds(&p, &t, &t.asha).is_empty());
    p.ok(step(&p, &t, &t.priya, "decline", json!({})));
    let mut again = kinds(&p, &t, &t.asha);
    again.sort();
    assert_eq!(again, ["app_alone", "app_declined"]);
    p.ok(step(&p, &t, &t.asha, "take", json!({})));
    assert!(kinds(&p, &t, &t.asha).is_empty());
    assert_eq!(owner(&p, &t), t.asha.1);
    p.ok(share(&p, &t, &t.asha, "1.0.2", None));
    assert_eq!(listed(&p, &t, &t.priya, "catalog").unwrap()["version"], "1.0.2");
}

#[test]
fn an_app_goes_to_whoever_an_admin_named_when_its_owner_was_removed() {
    let p = start();
    let t = shared(&p);
    leave(&p, &t, &t.ravi, json!({"transferTo": t.priya.1}));
    assert_eq!(owner(&p, &t), t.priya.1);
    assert_eq!(kinds(&p, &t, &t.priya), ["app_given"]);
    assert!(kinds(&p, &t, &t.asha).is_empty());
    p.ok(share(&p, &t, &t.priya, "1.0.2", None));
}

#[test]
fn what_was_asked_before_the_owner_left_can_still_be_answered() {
    let p = start();
    let t = shared(&p);
    p.ok(ask(&p, &t, &t.ravi, &t.priya));
    leave(&p, &t, &t.ravi, json!({}));
    assert!(kinds(&p, &t, &t.asha).is_empty(), "somebody is asked already");
    p.ok(step(&p, &t, &t.priya, "accept", json!({})));
    assert_eq!(owner(&p, &t), t.priya.1);
}

#[test]
fn an_app_for_chosen_people_stays_with_them_and_the_one_before() {
    let p = start();
    let t = team(&p);
    p.ok(share(&p, &t, &t.ravi, "1.0.1", Some(&t.priya.1)));
    assert_eq!(keeping(&p, &t, &t.vera).0, 404);
    p.ok(ask(&p, &t, &t.ravi, &t.priya));
    p.ok(step(&p, &t, &t.priya, "accept", json!({})));
    for who in [&t.ravi, &t.priya] {
        assert!(listed(&p, &t, who, "catalog").is_some());
    }
    assert!(listed(&p, &t, &t.vera, "catalog").is_none());
    assert_eq!(feed(&p, &t, &t.vera), 0, "nobody else hears of it");
}

#[test]
fn an_app_shared_with_everyone_is_not_passed_on_from_one_place() {
    let p = start();
    let t = shared(&p);
    let r = p.ok(p.post(&format!("/packages/{ID}/versions/1.0.1/listings"), &t.ravi.0, json!({"scopeKind": "public"})));
    let id = r["listing"]["id"].as_str().or(r["id"].as_str()).unwrap().to_string();
    p.ok(p.post(&format!("/listings/{id}/decide"), &t.w.op, json!({"decision": "approve"})));
    assert_eq!(ask(&p, &t, &t.ravi, &t.priya).0, 409);
    assert_eq!(step(&p, &t, &t.asha, "take", json!({})).0, 409);
    let k = p.ok(keeping(&p, &t, &t.ravi));
    assert_eq!(may(&k), ["retire"]);
    assert!(k["blocked"].as_str().unwrap().contains("Stop sharing it there first"));
}

#[test]
fn a_retired_app_leaves_the_catalogue_and_its_copies_and_records_stay() {
    let p = start();
    let t = shared(&p);
    p.ok(p.upload(&t.asha.0, &app(NEWER, "Stock", "1.0.1"), &[("scopeKind", "workspace"), ("scopeId", &t.w.eng)]));
    assert_eq!(step(&p, &t, &t.priya, "retire", json!({})).0, 403);
    assert_eq!(step(&p, &t, &t.olga, "retire", json!({})).0, 404);
    assert_eq!(step(&p, &t, &t.ravi, "retire", json!({"instead": ID})).0, 400);
    assert_eq!(step(&p, &t, &t.ravi, "retire", json!({"instead": "com.nobody.app"})).0, 400);
    p.ok(ask(&p, &t, &t.ravi, &t.priya));
    let k = p.ok(step(&p, &t, &t.ravi, "retire", json!({"note": "  Stock does this now.  ", "instead": NEWER})));
    assert_eq!((k["retired"]["reason"].as_str(), k["retired"]["instead"]["name"].as_str()), (Some("Stock does this now."), Some("Stock")));
    assert_eq!(may(&k), ["bringBack"]);
    assert_eq!(step(&p, &t, &t.ravi, "retire", json!({})).0, 409);
    // whoever was asked is not any more, and hears what happened, as everybody else does
    assert_eq!(kinds(&p, &t, &t.priya), ["app_retired"]);
    let row = &rows(&p, &t, &t.vera)[0];
    assert_eq!((row["body"].as_str(), row["instead"]["packageId"].as_str()), (Some("Stock does this now."), Some(NEWER)));
    assert!(kinds(&p, &t, &t.ravi).is_empty() && kinds(&p, &t, &t.olga).is_empty());

    for who in [&t.ravi, &t.priya, &t.vera, &t.asha] {
        assert!(listed(&p, &t, who, "catalog").is_none());
        // somebody with a new computer still gets it, to read what the team kept in it
        let r = listed(&p, &t, who, "retired-apps").unwrap();
        assert_eq!((r["version"].as_str(), r["retired"]["by"]["name"].as_str()), (Some("1.0.1"), Some("ravi")));
        assert_eq!(can_download(&p, who, "1.0.1"), 200);
    }
    assert!(p.ok(p.get(&format!("/retired-apps?org={}", t.w.org), &t.olga.0))["items"].as_array().unwrap().is_empty());
    // no new version, no new place, no new owner
    let r = share(&p, &t, &t.ravi, "1.0.2", None);
    assert_eq!(r.0, 409, "{}", r.1);
    assert_eq!(p.post(&format!("/packages/{ID}/versions/1.0.1/listings"), &t.ravi.0, json!({"scopeKind": "workspace", "scopeId": t.w.eng, "people": [t.priya.1]})).0, 409);
    assert_eq!(ask(&p, &t, &t.ravi, &t.priya).0, 409);

    assert_eq!(step(&p, &t, &t.priya, "bring_back", json!({})).0, 403);
    p.ok(step(&p, &t, &t.asha, "bring_back", json!({})));
    assert_eq!(step(&p, &t, &t.asha, "bring_back", json!({})).0, 409);
    assert!(listed(&p, &t, &t.priya, "catalog").is_some() && listed(&p, &t, &t.priya, "retired-apps").is_none());
    assert!(kinds(&p, &t, &t.priya).is_empty());
    p.ok(share(&p, &t, &t.ravi, "1.0.2", None));
}

#[test]
fn a_retired_app_is_required_of_nobody() {
    let p = start();
    let t = team(&p);
    let r = p.upload(&t.asha.0, &app(ID, "Equipment", "1.0.1"), &[("scopeKind", "workspace"), ("scopeId", &t.w.eng), ("availability", "required")]);
    p.ok(r);
    let must = || {
        let e = p.ok(p.get(&format!("/orgs/{}/templates/effective?workspace={}", t.w.org, t.w.eng), &t.priya.0));
        e["items"].as_array().unwrap().iter().any(|a| a["packageId"] == ID && a["required"] == true)
    };
    assert!(must());
    p.ok(step(&p, &t, &t.asha, "retire", json!({})));
    assert!(!must());
    assert_eq!(listed(&p, &t, &t.priya, "retired-apps").unwrap()["availability"], "available");
    p.ok(step(&p, &t, &t.asha, "bring_back", json!({})));
    assert!(must());
}

#[test]
fn whoever_published_an_app_and_left_gets_no_newer_version_of_it() {
    let p = start();
    let t = shared(&p);
    leave(&p, &t, &t.ravi, json!({}));
    p.ok(share(&p, &t, &t.asha, "1.0.2", None));
    let ravi: Who = (p.login("ravi@acme.test"), t.ravi.1.clone());
    assert_eq!((can_download(&p, &ravi, "1.0.1"), can_download(&p, &ravi, "1.0.2")), (200, 404));
    let seen = p.ok(p.get(&format!("/packages/{ID}/versions"), &ravi.0));
    let versions: Vec<&str> = seen["versions"].as_array().unwrap().iter().map(|v| v["version"].as_str().unwrap()).collect();
    assert_eq!((versions, seen["versions"][0]["listings"].clone()), (vec!["1.0.1"], json!([])), "what they made, not where it went since");
    assert_eq!(p.get(&format!("/packages/{ID}/use"), &ravi.0).0, 404);
    assert_eq!((can_download(&p, &t.priya, "1.0.2"), can_download(&p, &t.asha, "1.0.1")), (200, 200));
}
