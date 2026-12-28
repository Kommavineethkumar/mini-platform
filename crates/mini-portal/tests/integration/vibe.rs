//! App styles and the vibe check (docs/design/builder-styles.md): who sets them, what counts together, and that an app waits
//! wherever its place asks for a check, whatever the client sends. What must be refused is here too.
use crate::common::*;
use serde_json::{json, Value};

const ID: &str = "com.ravi.equipment";
const BUILDER: &str = "dev.mini.builder";

fn app(version: &str, extra: Option<&str>) -> Vec<u8> {
    let mut caps = vec![json!({"id": "storage.kv", "reason": "Keep the list"})];
    if let Some(x) = extra {
        caps.push(json!({"id": x, "reason": "Needed"}));
    }
    let manifest = json!({
        "schema": "mini.app/v1", "id": ID, "name": "Equipment", "version": version,
        "publisher": {"id": "ravi", "name": "Ravi"}, "entry": {"ui": "ui/index.html"},
        "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "capabilities": caps,
    });
    mini_portal::scan::build_package(&[("manifest.json", &serde_json::to_vec(&manifest).unwrap()), ("ui/index.html", b"<html></html>")]).unwrap()
}

struct Team {
    w: World,
    asha: (String, String), // workspace admin
    ravi: (String, String),
    olga: (String, String), // in another workspace
    bot: String,
}

fn team(p: &TestPortal) -> Team {
    let w = world(p);
    let join = |name: &str, ws: &str| p.join(&w.op, &w.org, &format!("{name}@acme.test"), "member", &[ws]);
    let (asha, ravi, olga) = (join("asha", &w.eng), join("ravi", &w.eng), join("olga", &w.support));
    p.ok(p.post(&format!("/workspaces/{}/members", w.eng), &w.op, json!({"userId": asha.1, "role": "admin"})));
    let bot = format!("bot:{}/style", asha.1);
    p.ok(p.put(&format!("/orgs/{}/bots/members", w.org), &asha.0, json!({"address": bot, "name": "Style bot", "workspaceId": w.eng})));
    Team { w, asha, ravi, olga, bot }
}

impl Team {
    fn set(&self, p: &TestPortal, who: &str, values: Value) -> (u16, Value) {
        p.put(&format!("/workspaces/{}/apps/{BUILDER}/config", self.w.eng), who, json!({"values": values}))
    }
    fn mode(&self, p: &TestPortal, check: Value) {
        p.ok(self.set(p, &self.asha.0, json!({"vibeCheck": check})));
    }
    fn bot_mode(&self, p: &TestPortal, then: &str) {
        self.mode(p, json!({"mode": "bot", "bot": self.bot, "botName": "Style bot", "whenClear": then}));
    }
    fn share(&self, p: &TestPortal, who: &str, package: &[u8], vibe: Option<Value>) -> Value {
        let v = vibe.map(|v| v.to_string());
        let mut f = vec![("scopeKind", "workspace"), ("scopeId", self.w.eng.as_str())];
        if let Some(v) = &v {
            f.push(("vibe", v));
        }
        p.ok(p.upload(who, package, &f))["listing"].clone()
    }
    fn answer(&self, p: &TestPortal, who: &str, l: &Value, kind: &str, result: Value) -> (u16, Value) {
        p.post(&format!("/listings/{}/vibe", l["id"].as_str().unwrap()), who, json!({"as": kind, "sha256": l["sha256"], "result": result}))
    }
    fn decide(&self, p: &TestPortal, who: &str, l: &Value, vibe: Option<&str>) -> (u16, Value) {
        let mut b = json!({"decision": "approve"});
        if let Some(v) = vibe {
            b["vibe"] = json!(v);
        }
        p.post(&format!("/listings/{}/decide", l["id"].as_str().unwrap()), who, b)
    }
    fn work(&self, p: &TestPortal, who: &str) -> Vec<Value> {
        p.ok(p.get(&format!("/orgs/{}/vibe/work", self.w.org), who))["apps"].as_array().unwrap().clone()
    }
    /// Kinds of the inbox rows about apps.
    fn told(&self, p: &TestPortal, who: &str) -> Vec<String> {
        p.ok(p.get(&format!("/orgs/{}/notifications?apps=1", self.w.org), who))["notifications"].as_array().unwrap().iter()
            .map(|n| n["kind"].as_str().unwrap().to_string()).filter(|k| k.starts_with("app_")).collect()
    }
    fn gets(&self, p: &TestPortal, who: &str) -> bool {
        p.ok(p.get(&format!("/catalog?org={}&workspace={}", self.w.org, self.w.eng), who))["items"].as_array().unwrap().iter().any(|i| i["packageId"] == ID)
    }
}

fn result(verdict: &str) -> Value {
    let state = if verdict == "clear" { "ok" } else { "off" };
    json!({"verdict": verdict, "style": {"id": "house", "name": "House"}, "items": [{"rule": "One main button", "state": state, "where": "Save", "by": "model"}]})
}

#[test]
fn only_an_admin_of_the_place_sets_its_styles_and_everyone_there_reads_them() {
    let p = start();
    let t = team(&p);
    let house = json!({"items": [{"id": "house", "name": "House", "look": {"accent": "#0E7490"}, "rules": ["Say technician, not user"]}]});
    assert_eq!(t.set(&p, &t.ravi.0, json!({"styles": house})).0, 403);
    assert_eq!(t.set(&p, &t.olga.0, json!({"vibeCheck": {"mode": "off"}})).0, 404, "not even told that the workspace is there");
    p.ok(t.set(&p, &t.asha.0, json!({"styles": house, "defaultStyle": "house", "vibeCheck": {"mode": "maker"}})));
    assert_eq!(t.set(&p, &t.asha.0, json!({"styles": {"items": [{"id": "x", "name": "X", "look": {"accent": "red;}"}}]}})).0, 400);
    // the organisation adds its own; both can be chosen
    p.ok(p.put(&format!("/orgs/{}/apps/{BUILDER}/config", t.w.org), &t.w.op, json!({"values": {"styles": {"items": [{"id": "brand", "name": "Brand"}]}}})));
    let c = p.ok(p.get(&format!("/orgs/{}/apps/{BUILDER}/config?workspace={}", t.w.org, t.w.eng), &t.ravi.0));
    let ids: Vec<_> = c["values"]["styles"]["items"].as_array().unwrap().iter().map(|s| (s["id"].as_str().unwrap(), s["from"].as_str().unwrap())).collect();
    assert_eq!(ids, [("house", "workspace"), ("brand", "org")]);
    // what an app is checked against
    let q = |who: &str, style: &str| p.get(&format!("/vibe?scopeKind=workspace&scopeId={}&style={style}", t.w.eng), who);
    let place = p.ok(q(&t.ravi.0, "brand"));
    assert_eq!((&place["guide"]["id"], &place["check"]["mode"], &place["decides"]), (&json!("brand"), &json!("maker"), &json!(false)));
    assert_eq!(p.ok(q(&t.ravi.0, "friendly"))["guide"]["id"], "house", "a place with styles of its own is not checked against another");
    assert_eq!(p.ok(q(&t.asha.0, ""))["decides"], true);
    assert_eq!(q(&t.olga.0, "").0, 404);
}

#[test]
fn where_the_maker_confirms_a_share_without_a_check_waits() {
    let p = start();
    let t = team(&p);
    assert_eq!(t.share(&p, &t.ravi.0, &app("1.0.1", None), None)["status"], "approved", "nothing is asked until someone asks for it");
    t.mode(&p, json!({"mode": "maker"}));
    let l = t.share(&p, &t.ravi.0, &app("1.0.2", None), None);
    assert_eq!((&l["status"], &l["vibe"]["waitsFor"]), (&json!("pending"), &json!("admin")), "an older Mini, or a hand-made call, waits for an admin");
    assert_eq!(t.told(&p, &t.asha.0).iter().filter(|k| *k == "app_review").count(), 1);
    let l = t.share(&p, &t.ravi.0, &app("1.0.3", None), Some(json!({"result": result("look"), "confirmed": true, "note": "Two buttons on purpose"})));
    assert_eq!(l["status"], "approved", "the person decides, and what they saw is kept");
    let c = &l["vibe"]["checks"][0];
    assert_eq!((&c["kind"], &c["verdict"], &c["note"]), (&json!("maker"), &json!("look"), &json!("Two buttons on purpose")));
    // what was said is not for everyone who can get the app
    let seen = |who: &str| p.ok(p.get(&format!("/packages/{ID}/versions"), who)).to_string();
    let other = p.join(&t.w.op, &t.w.org, "lee@acme.test", "member", &[&t.w.eng]);
    assert!(t.gets(&p, &other.0));
    assert!(!seen(&other.0).contains("Two buttons on purpose"));
    assert!(seen(&t.asha.0).contains("Two buttons on purpose"));
}

#[test]
fn where_an_admin_clears_it_nobody_else_can() {
    let p = start();
    let t = team(&p);
    t.mode(&p, json!({"mode": "admin"}));
    let l = t.share(&p, &t.ravi.0, &app("1.0.1", None), Some(json!({"result": result("clear"), "confirmed": true})));
    assert_eq!(l["status"], "pending");
    assert!(!t.gets(&p, &t.ravi.0));
    // the person who asked cannot answer for the admin
    assert_eq!(t.answer(&p, &t.ravi.0, &l, "admin", result("clear")).0, 403);
    assert_eq!(t.answer(&p, &t.ravi.0, &l, "bot", result("clear")).0, 403);
    assert_eq!(t.decide(&p, &t.ravi.0, &l, Some("cleared")).0, 403);
    // an admin says that it is cleared; a yes that says nothing of it (an older Mini) is refused with a reason
    let (code, e) = t.decide(&p, &t.asha.0, &l, None);
    assert_eq!((code, &e["error"]["detail"]["reason"]), (400, &json!("vibe_needed")));
    let ran = p.ok(t.answer(&p, &t.asha.0, &l, "admin", result("look")));
    assert_eq!(ran["listing"]["vibe"]["checks"].as_array().unwrap().len(), 2, "the admin ran it too");
    assert_eq!(ran["listing"]["status"], "pending", "a check by an admin is not yet their yes");
    assert_eq!(p.ok(t.decide(&p, &t.asha.0, &l, Some("cleared")))["listing"]["status"], "approved");
    assert!(t.gets(&p, &t.ravi.0));
    let log = p.ok(p.get(&format!("/orgs/{}/audit?limit=50", t.w.org), &t.w.op)).to_string();
    assert!(log.contains("\"vibe\":\"cleared\""), "kept in the log");

    // one that nobody looked at cannot be called cleared, but an admin may let it in without a check
    let l = t.share(&p, &t.ravi.0, &app("1.0.2", None), None);
    let (code, e) = t.decide(&p, &t.asha.0, &l, Some("cleared"));
    assert_eq!((code, &e["error"]["detail"]["reason"]), (400, &json!("vibe_unchecked")));
    p.ok(t.decide(&p, &t.asha.0, &l, Some("skipped")));
    // an admin's own app needs their own word, not another admin's
    let mine = |v: &str| p.upload(&t.asha.0, &app(v, None), &[("scopeKind", "workspace"), ("scopeId", t.w.eng.as_str())]);
    assert_eq!(p.ok(mine("1.0.3"))["listing"]["status"], "pending");
    assert_eq!(t.share(&p, &t.asha.0, &app("1.0.4", None), Some(json!({"result": result("clear"), "confirmed": true})))["status"], "approved");
}

#[test]
fn a_bot_shares_a_clear_app_and_leaves_the_rest_to_an_admin() {
    let p = start();
    let t = team(&p);
    assert_eq!(t.set(&p, &t.w.op, json!({"vibeCheck": {"mode": "bot", "bot": t.bot, "whenClear": "publish"}})).0, 403, "somebody else's bot cannot be given work");
    assert_eq!(t.set(&p, &t.asha.0, json!({"vibeCheck": {"mode": "bot", "bot": format!("bot:{}/none", t.asha.1)}})).0, 400, "nor one that is not here");
    t.bot_mode(&p, "publish");
    let l = t.share(&p, &t.ravi.0, &app("1.0.1", None), Some(json!({"result": result("clear"), "confirmed": true})));
    assert_eq!((&l["status"], &l["vibe"]["waitsFor"]), (&json!("pending"), &json!("bot")), "what the maker says of it is not the bot's answer");
    assert!(t.told(&p, &t.asha.0).is_empty(), "the bot is on it, so no one is asked yet");
    let w = t.work(&p, &t.asha.0);
    assert_eq!((w.len(), &w[0]["listingId"], &w[0]["sha256"]), (1, &l["id"], &l["sha256"]));
    assert!(t.work(&p, &t.ravi.0).is_empty());
    // the wrong package, then the answer
    assert_eq!(p.post(&format!("/listings/{}/vibe", l["id"].as_str().unwrap()), &t.asha.0, json!({"as": "bot", "sha256": "00", "result": result("clear")})).0, 409);
    let a = p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("clear")));
    assert_eq!((&a["shared"], &a["listing"]["status"]), (&json!(true), &json!("approved")));
    assert!(t.gets(&p, &t.ravi.0));
    assert!(t.work(&p, &t.asha.0).is_empty());
    assert_eq!(t.told(&p, &t.ravi.0), ["app_decided"], "whoever asked hears of it");
    let told = p.ok(p.get(&format!("/orgs/{}/notifications?apps=1", t.w.org), &t.ravi.0));
    assert_eq!(told["notifications"].as_array().unwrap().iter().find(|n| n["kind"] == "app_decided").unwrap()["sender"], "Style bot", "and that it was the bot, not its owner");

    // something to look at, or no check at all, is left to an admin, who is told now
    for (v, verdict, why) in [("1.0.2", "look", "look"), ("1.0.3", "unchecked", "unchecked")] {
        let l = t.share(&p, &t.ravi.0, &app(v, None), None);
        let a = p.ok(t.answer(&p, &t.asha.0, &l, "bot", result(verdict)));
        assert_eq!((&a["shared"], &a["held"], &a["listing"]["vibe"]["waitsFor"]), (&json!(false), &json!(why), &json!("admin")));
        assert!(t.told(&p, &t.asha.0).contains(&"app_review".to_string()));
        assert_eq!(t.answer(&p, &t.asha.0, &l, "bot", result("clear")).0, 409, "one answer");
        p.ok(t.decide(&p, &t.asha.0, &l, Some("skipped")));
    }
}

#[test]
fn a_bot_never_decides_what_the_check_is_not_about() {
    let p = start();
    let t = team(&p);
    // the workspace wants to say yes itself
    t.bot_mode(&p, "wait");
    let l = t.share(&p, &t.ravi.0, &app("1.0.1", None), None);
    assert_eq!(p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("clear")))["held"], "wait");
    p.ok(t.decide(&p, &t.asha.0, &l, Some("cleared")));
    t.bot_mode(&p, "publish");
    // members may not share alone here, and the new version reaches the web: that is an admin's to allow
    p.ok(p.put(&format!("/orgs/{}/policies/publishing", t.w.org), &t.w.op, json!({"memberShare": false})));
    p.ok(p.post(&format!("/orgs/{}/policies/publishing/publish", t.w.org), &t.w.op, json!({})));
    let l = t.share(&p, &t.ravi.0, &app("1.0.2", Some("net.fetch")), None);
    assert_eq!(p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("clear")))["held"], "access");
    // refused once by an admin: a bot does not overrule that
    p.ok(p.post(&format!("/listings/{}/decide", l["id"].as_str().unwrap()), &t.asha.0, json!({"decision": "reject"})));
    let l = t.share(&p, &t.ravi.0, &app("1.0.3", None), None);
    assert_eq!(p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("clear")))["held"], "refused");
    p.ok(t.decide(&p, &t.asha.0, &l, Some("cleared")));
    // with nothing new to reach, the bot is enough again
    let l = t.share(&p, &t.ravi.0, &app("1.0.4", None), None);
    assert_eq!(p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("clear")))["shared"], true);

    // a bot whose owner is no longer an admin leaves the place to its admins
    let l = t.share(&p, &t.ravi.0, &app("1.0.5", None), None);
    p.ok(p.post(&format!("/workspaces/{}/members", t.w.eng), &t.w.op, json!({"userId": t.asha.1, "role": "member"})));
    assert!(t.work(&p, &t.asha.0).is_empty());
    assert_eq!(t.answer(&p, &t.asha.0, &l, "bot", result("clear")).0, 403);
    let place = p.ok(p.get(&format!("/listings/pending?org={}", t.w.org), &t.w.op));
    assert_eq!((&place["listings"][0]["vibe"]["check"]["mode"], &place["listings"][0]["vibe"]["waitsFor"]), (&json!("admin"), &json!("admin")));
}

#[test]
fn a_project_or_workspace_cannot_ask_for_less_than_the_organisation() {
    let p = start();
    let t = team(&p);
    p.ok(p.put(&format!("/orgs/{}/apps/{BUILDER}/config", t.w.org), &t.w.op, json!({"values": {"vibeCheck": {"mode": "admin"}}})));
    t.mode(&p, json!({"mode": "off"}));
    let l = t.share(&p, &t.ravi.0, &app("1.0.1", None), None);
    assert_eq!(l["status"], "pending");
    p.ok(t.decide(&p, &t.asha.0, &l, Some("skipped")));
    // changing who a version is for that is in use here asks nothing again
    let again = p.ok(p.post(&format!("/packages/{ID}/versions/1.0.1/listings"), &t.ravi.0, json!({"scopeKind": "workspace", "scopeId": t.w.eng, "people": [t.asha.1]})));
    assert_eq!(again["listing"]["status"], "approved");
    // nor does keeping an app to oneself
    assert_eq!(p.ok(p.upload(&t.ravi.0, &app("1.0.9", None), &[("scopeKind", "user")]))["listing"]["status"], "approved");
}

fn house() -> Value {
    json!({"items": [{"id": "house", "name": "House", "rules": ["One main button"]}]})
}
fn only_passing(t: &Team, p: &TestPortal, check: Value) {
    p.ok(t.set(p, &t.asha.0, json!({"styles": house(), "defaultStyle": "house", "vibeCheck": check})));
}
fn try_share(t: &Team, p: &TestPortal, who: &str, package: &[u8], vibe: Option<Value>) -> (u16, Value) {
    let v = vibe.map(|v| v.to_string());
    let mut f = vec![("scopeKind", "workspace"), ("scopeId", t.w.eng.as_str())];
    if let Some(v) = &v {
        f.push(("vibe", v));
    }
    p.upload(who, package, &f)
}

#[test]
fn where_only_apps_that_pass_are_shared_nobody_shares_another() {
    let p = start();
    let t = team(&p);
    only_passing(&t, &p, json!({"mode": "maker", "mustPass": true}));
    let yes = |r: Value| Some(json!({"result": r, "confirmed": true}));
    let mut other = result("clear");
    other["style"]["id"] = json!("mini");
    let mut partial = result("clear");
    partial["items"][0]["rule"] = json!("Another rule");
    // the admin is held to it like everybody else
    for who in [&t.ravi.0, &t.asha.0] {
        for (vibe, why) in [(None, "no check"), (yes(result("look")), "something to change"), (yes(result("unchecked")), "not checked"), (yes(other.clone()), "another style"), (yes(partial.clone()), "a rule left out")] {
            let (st, b) = try_share(&t, &p, who, &app("1.0.0", None), vibe);
            assert_eq!((st, &b["error"]["detail"]["reason"]), (403, &json!("vibe_must_pass")), "{why}: {b}");
        }
    }
    assert!(!t.gets(&p, &t.asha.0), "nothing was sent");
    let (st, b) = try_share(&t, &p, &t.asha.0, &app("1.0.0", None), yes(result("clear")));
    assert_eq!((st, &b["listing"]["status"]), (200, &json!("approved")), "{b}");

    // a project of the workspace cannot let go of it
    let e = p.ok(p.get(&format!("/orgs/{}/apps/{BUILDER}/config?workspace={}", t.w.org, t.w.eng), &t.ravi.0));
    assert_eq!(e["values"]["vibeCheck"], json!({"mode": "maker", "mustPass": true}));
    p.ok(p.put(&format!("/orgs/{}/apps/{BUILDER}/config", t.w.org), &t.w.op, json!({"values": {"vibeCheck": {"mode": "admin"}}})));
    let e = p.ok(p.get(&format!("/orgs/{}/apps/{BUILDER}/config?workspace={}", t.w.org, t.w.eng), &t.ravi.0));
    assert_eq!(e["values"]["vibeCheck"], json!({"mode": "admin", "mustPass": true}), "the strictest of both");
}

#[test]
fn an_admin_cannot_let_in_what_does_not_pass() {
    let p = start();
    let t = team(&p);
    only_passing(&t, &p, json!({"mode": "admin", "mustPass": true}));
    // the word of whoever asks is shown, and does not count
    let l = t.share(&p, &t.ravi.0, &app("1.0.0", None), Some(json!({"result": result("clear"), "confirmed": true})));
    assert_eq!((&l["status"], &l["vibe"]["passes"]), (&json!("pending"), &json!(false)));
    for said in [None, Some("skipped"), Some("cleared")] {
        assert_eq!(t.decide(&p, &t.asha.0, &l, said).0, 403, "{said:?}");
    }
    p.ok(t.answer(&p, &t.asha.0, &l, "admin", result("look")));
    assert_eq!(t.decide(&p, &t.asha.0, &l, Some("cleared")).0, 403);
    let a = p.ok(t.answer(&p, &t.asha.0, &l, "admin", result("clear")));
    assert_eq!(a["listing"]["vibe"]["passes"], true);
    // a rule that was added meanwhile was not looked at
    p.ok(t.set(&p, &t.asha.0, json!({"styles": {"items": [{"id": "house", "name": "House", "rules": ["One main button", "Say technician"]}]}})));
    assert_eq!(t.decide(&p, &t.asha.0, &l, Some("cleared")).0, 403);
    p.ok(t.set(&p, &t.asha.0, json!({"styles": house()})));
    p.ok(t.decide(&p, &t.asha.0, &l, Some("cleared")));
    assert!(t.gets(&p, &t.asha.0));
}

#[test]
fn a_bot_sends_back_what_does_not_pass_and_the_next_version_is_not_held_for_it() {
    let p = start();
    let t = team(&p);
    only_passing(&t, &p, json!({"mode": "bot", "bot": t.bot, "botName": "Style bot", "whenClear": "publish", "mustPass": true}));
    let l = t.share(&p, &t.ravi.0, &app("1.0.0", None), None);
    let a = p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("look")));
    assert_eq!((&a["shared"], &a["held"], &a["listing"]["status"]), (&json!(false), &json!("failed"), &json!("rejected")));
    assert!(a["listing"]["note"].as_str().unwrap().contains("One main button"));
    let told = p.ok(p.get(&format!("/orgs/{}/notifications?apps=1", t.w.org), &t.ravi.0));
    let n = told["notifications"].as_array().unwrap().iter().find(|n| n["kind"] == "app_decided").unwrap();
    assert_eq!((&n["sender"], &n["status"]), (&json!("Style bot"), &json!("rejected")));
    assert!(t.told(&p, &t.asha.0).is_empty(), "the admin has nothing to do");
    let mine = p.ok(p.get(&format!("/packages/{ID}/versions"), &t.ravi.0));
    assert_eq!(mine["versions"][0]["listings"][0]["vibe"]["held"], "failed", "whoever asked is not told that a person said no");
    // the next version passes and goes out
    let l = t.share(&p, &t.ravi.0, &app("1.0.1", None), None);
    let a = p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("clear")));
    assert_eq!((&a["shared"], &a["listing"]["status"]), (&json!(true), &json!("approved")), "{a}");
    // a bot that could not check is no answer: an admin runs it
    let l = t.share(&p, &t.ravi.0, &app("1.0.2", None), None);
    p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("unchecked")));
    assert!(t.told(&p, &t.asha.0).contains(&"app_review".to_string()));
    assert_eq!(t.decide(&p, &t.asha.0, &l, Some("skipped")).0, 403);
}

#[test]
fn where_somebody_else_has_to_look_a_bot_lets_in_nothing_new_from_anybody() {
    let p = start();
    let t = team(&p);
    // Mina may let apps in there herself, and the organisation wants another person to look at what she makes.
    let mina = p.join(&t.w.op, &t.w.org, "mina@acme.test", "member", &[&t.w.eng]);
    p.ok(p.post(&format!("/workspaces/{}/members", t.w.eng), &t.w.op, json!({"userId": mina.1, "role": "admin"})));
    let policy = format!("/orgs/{}/policies/publishing", t.w.org);
    p.ok(p.put(&policy, &t.w.op, json!({"reviewOwnPublish": true})));
    p.ok(p.post(&format!("{policy}/publish"), &t.w.op, json!({})));
    t.bot_mode(&p, "publish");
    let share = |package: &[u8]| {
        let l = p.ok(p.upload(&mina.0, package, &[("scopeKind", "project"), ("scopeId", t.w.project.as_str())]))["listing"].clone();
        assert_eq!(l["status"], "pending");
        l
    };
    let l = share(&app("1.0.1", None));
    assert_eq!(p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("clear")))["shared"], true, "nothing new to reach");
    let l = share(&app("1.0.2", Some("net.fetch")));
    assert_eq!(p.ok(t.answer(&p, &t.asha.0, &l, "bot", result("clear")))["held"], "access");
}

#[test]
fn what_a_check_found_is_for_whoever_asked_and_whoever_decides() {
    let p = start();
    let t = team(&p);
    t.mode(&p, json!({"mode": "admin"}));
    let project = [("scopeKind", "project"), ("scopeId", t.w.project.as_str())];
    for who in [&t.ravi, &p.join(&t.w.op, &t.w.org, "lee@acme.test", "member", &[&t.w.eng])] {
        p.ok(p.post(&format!("/projects/{}/members", t.w.project), &t.w.op, json!({"userId": who.1, "role": "member"})));
    }
    let lee = p.login("lee@acme.test");
    let vibe = json!({"result": result("look"), "confirmed": true, "note": "Two buttons on purpose"}).to_string();
    p.ok(p.upload(&t.ravi.0, &app("1.0.1", None), &[project[0], project[1], ("vibe", vibe.as_str())]));
    let seen = |who: &str| p.ok(p.get(&format!("/listings/pending?scope=project&project={}", t.w.project), who))["listings"][0].clone();
    for who in [&t.ravi.0, &t.asha.0] {
        assert!(seen(who)["vibe"].to_string().contains("Two buttons on purpose"));
    }
    assert_eq!((&seen(&lee)["packageId"], &seen(&lee)["vibe"]), (&json!(ID), &Value::Null), "the others see that it waits");
}
