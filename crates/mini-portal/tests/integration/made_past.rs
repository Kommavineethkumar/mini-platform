//! What the shared records of an app made in Builder were before (service/collab_past.rs).

use crate::common;
use common::*;
use serde_json::{json, Value};

struct Made<'a> {
    p: &'a TestPortal,
    c: &'a Crew,
    vera: String,
    vera_id: String,
}

impl Made<'_> {
    fn at(&self, name: &str) -> String {
        format!("/orgs/{}/collab/workspace/{}/local.crm/ab12cd.{name}", self.c.w.org, self.c.w.eng)
    }
    fn ops(&self, room: &str, t: &str, ops: Value) -> Value {
        self.p.ok(self.p.post(&format!("{}/ops", self.at(room)), t, json!({"session": "s_test", "ops": ops})))
    }
    fn set(&self, t: &str, id: &str, value: Value) {
        let r = self.ops("t-leads", t, json!([{"op": "set", "id": id, "value": value}]));
        assert_eq!(r["rejected"], json!([]), "{r}");
    }
    fn past(&self, t: &str, q: &str) -> Value {
        self.p.ok(self.p.get(&format!("{}/past{q}", self.at("t-leads")), t))
    }
    /// `[kind, by, before, after]` of each change, newest first.
    fn told(&self, t: &str, q: &str) -> Vec<Value> {
        self.past(t, q)["changes"].as_array().unwrap().iter().map(|c| json!([c["id"], c["kind"], c["by"], c["before"], c["after"]])).collect()
    }
    fn level(&self, who: &str, level: &str) {
        let r = self.ops("sharing", &self.c.rahul, json!([{"op": "set", "id": format!("role-{who}"), "value": {"can": level}}]));
        assert_eq!(r["rejected"], json!([]), "{r}");
    }
}

fn made<'a>(p: &'a TestPortal, c: &'a Crew) -> Made<'a> {
    let (vera, vera_id) = p.join(&c.w.op, &c.w.org, "vera@acme.test", "member", &[&c.w.eng]);
    let m = Made { p, c, vera, vera_id };
    m.ops("sharing", &c.rahul, json!([
        {"op": "set", "id": "sharing", "value": {"on": true, "by": {"id": c.rahul_id, "name": "Rahul"}, "at": 1}},
        {"op": "set", "id": "roles", "value": {"all": "edit", "owner": {"id": c.rahul_id, "name": "Rahul"}}}]));
    m
}

#[test]
fn every_change_to_a_shared_record_is_kept_with_who_made_it() {
    let (p,) = (start(),);
    let c = crew(&p);
    let m = made(&p, &c);
    assert_eq!(p.ok(p.get(&m.at("sharing"), &m.vera))["made"], json!({"can": "edit", "past": true}));
    m.set(&c.rahul, "r1", json!({"name": "Acme", "stage": "New"}));
    // Going on with it shortly after is the same change; the same again is none.
    m.set(&c.rahul, "r1", json!({"name": "Acme Ltd", "stage": "New"}));
    m.set(&m.vera, "r1", json!({"name": "Acme Ltd", "stage": "Won"}));
    m.set(&c.priya, "r1", json!({"name": "Acme Ltd", "stage": "Won"}));
    m.set(&m.vera, "r1", json!({"name": "Acme Ltd", "stage": "Won", "note": "Call"}));
    m.set(&c.rahul, "r2", json!({"name": "Bolt"}));
    let (first, last) = (json!({"name": "Acme Ltd", "stage": "New"}), json!({"name": "Acme Ltd", "stage": "Won", "note": "Call"}));
    assert_eq!(m.told(&c.rahul, "?id=r1"), [
        json!(["r1", "edit", m.vera_id, first, last]),
        json!(["r1", "add", c.rahul_id, null, first]),
    ]);
    let past = m.past(&c.lena, "?id=r1");
    assert_eq!((&past["now"]["value"], &past["days"], &past["names"][&m.vera_id]), (&last, &json!(90), &p.ok(p.get("/me", &m.vera))["user"]["name"]));
    assert_eq!(m.told(&c.rahul, "").len(), 3);
    assert_eq!(m.told(&c.rahul, &format!("?before={}", m.past(&c.rahul, "")["changes"][0]["seq"])).len(), 2);

    // Putting something back is told as that, also right after one's own change.
    let r = m.ops("t-leads", &m.vera, json!([{"op": "set", "id": "r1", "value": first, "back": true}]));
    assert_eq!(r["rejected"], json!([]));
    assert_eq!(m.told(&c.rahul, "?id=r1")[0], json!(["r1", "back", m.vera_id, last, first]));
}

#[test]
fn a_removed_record_can_be_found_and_comes_back_only_while_it_is_gone() {
    let p = start();
    let c = crew(&p);
    let m = made(&p, &c);
    let acme = json!({"name": "Acme", "addedById": c.rahul_id});
    m.set(&c.rahul, "r1", acme.clone());
    m.ops("t-leads", &m.vera, json!([{"op": "del", "id": "r1"}, {"op": "del", "id": "never"}]));
    assert_eq!(m.told(&c.rahul, "?gone=1"), [json!(["r1", "gone", m.vera_id, acme, null])]);
    // Two people bring it back at once: one of them does.
    let back = json!([{"op": "set", "id": "r1", "value": acme, "ifSeq": 0, "back": true}]);
    assert_eq!(m.ops("t-leads", &c.rahul, back.clone())["applied"].as_array().unwrap().len(), 1);
    assert_eq!(m.ops("t-leads", &m.vera, back)["rejected"][0]["code"], "conflict");
    assert_eq!(m.told(&c.rahul, "?gone=1"), Vec::<Value>::new());
    // Many at once come in parts.
    for op in ["set", "del"] {
        for part in 0..2 {
            let list: Vec<Value> = (0..40).map(|i| json!({"op": op, "id": format!("m{part}x{i}"), "value": {"name": i}})).collect();
            m.ops("t-leads", &m.vera, json!(list));
        }
    }
    let page = m.past(&c.rahul, "?gone=1");
    let rest = m.past(&c.rahul, &format!("?gone=1&before={}", page["before"]));
    assert_eq!((page["changes"].as_array().unwrap().len(), rest["changes"].as_array().unwrap().len(), &rest["before"]), (60, 20, &Value::Null));
    let kinds: Vec<_> = m.told(&c.rahul, "?id=r1").iter().map(|c| c[1].clone()).collect();
    assert_eq!(kinds, ["back", "gone", "add"]);
}

#[test]
fn the_past_goes_by_the_same_levels_as_the_records() {
    let p = start();
    let c = crew(&p);
    let m = made(&p, &c);
    m.set(&c.rahul, "r1", json!({"name": "Acme"}));
    m.set(&c.rahul, "r2", json!({"name": "Bolt"}));
    m.ops("t-leads", &c.rahul, json!([{"op": "del", "id": "r2"}]));
    assert_eq!(m.told(&m.vera, "").len(), 3);
    // Who only looks sees what happened to what they see.
    m.level(&m.vera_id, "view");
    assert_eq!(m.told(&m.vera, "").len(), 1);
    assert_eq!((m.told(&m.vera, "?gone=1").len(), m.told(&m.vera, "?id=r2").len(), m.told(&m.vera, "?id=r1").len()), (0, 0, 1));
    m.level(&m.vera_id, "none");
    let path = |room: &str, q: &str| format!("{}/past{q}", m.at(room));
    for q in ["", "?gone=1", "?id=r1"] {
        assert_eq!(p.get(&path("t-leads", q), &m.vera).0, 403);
    }
    let (out, _) = p.join(&c.w.op, &c.w.org, "otto@acme.test", "member", &[]);
    assert!(matches!(p.get(&path("t-leads", ""), &out).0, 403 | 404));
    // Other rooms have none, and neither has another app's.
    assert_eq!(p.get(&path("comments", ""), &c.rahul).0, 404);
    assert_eq!(p.get(&path("t-leads", "").replace("local.crm", "dev.mini.notes"), &c.rahul).0, 404);
    assert_eq!(p.get(&path("t-leads", "?id=r1&gone=1"), &c.rahul).0, 400);

    // Those who look after the app can have it forgotten.
    m.level(&m.vera_id, "edit");
    assert_eq!(p.delete(&path("t-leads", "?id=r2"), &m.vera).0, 403);
    assert_eq!(p.ok(p.delete(&path("t-leads", "?id=r2"), &c.rahul))["dropped"], 2);
    assert_eq!((m.told(&c.rahul, "?gone=1").len(), m.told(&c.rahul, "").len()), (0, 1));
}

#[test]
fn a_record_that_is_forgotten_takes_what_was_said_about_it_along() {
    let p = start();
    let c = crew(&p);
    let m = made(&p, &c);
    let said = |table: &str, record: &str| json!({"t": table, "r": record, "text": "Call them"});
    m.set(&c.rahul, "r1", json!({"name": "Acme"}));
    m.ops("comments", &m.vera, json!([
        {"op": "set", "id": "c-1", "value": said("leads", "r1")}, {"op": "set", "id": "c-2", "value": said("leads", "r2")},
        {"op": "set", "id": "c-3", "value": said("deals", "r1")}, {"op": "set", "id": "c-4", "value": said("leads", "r1")}]));
    let forget = || p.ok(p.delete(&format!("{}/past?id=r1", m.at("t-leads")), &c.rahul));
    let talk = |q: &str| p.ok(p.get(&format!("{}{q}", m.at("comments")), &m.vera));
    // A record that is still there keeps them: only its history goes.
    assert_eq!(forget(), json!({"ok": true, "dropped": 1, "comments": 0}));
    let head = talk("")["head"].clone();
    m.ops("t-leads", &m.vera, json!([{"op": "del", "id": "r1"}]));
    let stream = p.sse(&format!("/orgs/{}/events", c.w.org), &m.vera, None);
    assert_eq!(forget(), json!({"ok": true, "dropped": 1, "comments": 2}));
    let e = std::iter::from_fn(|| stream.next_event(std::time::Duration::from_secs(10))).find(|e| e.event == "collab.ops").expect("a notice");
    assert!(e.data.contains("ab12cd.comments"), "{}", e.data);
    // Whoever reads on from where they were hears of it.
    let ops = talk(&format!("?since={head}"))["ops"].clone();
    let gone: Vec<_> = ops.as_array().unwrap().iter().map(|o| (o["op"].as_str().unwrap(), o["id"].as_str().unwrap())).collect();
    assert_eq!(gone, [("del", "c-1"), ("del", "c-4")]);
    let left = talk("")["entries"].as_object().unwrap().iter().filter(|(_, e)| e["tomb"] != true).map(|(k, _)| k.clone()).collect::<Vec<_>>();
    assert_eq!(left, ["c-2", "c-3"]);
    assert_eq!(forget(), json!({"ok": true, "dropped": 0, "comments": 0}));
}

#[test]
fn what_is_kept_has_an_end() {
    let p = start();
    let c = crew(&p);
    let m = made(&p, &c);
    // Two people in turn, so that every change counts.
    for i in 0..60 {
        m.set(if i % 2 == 0 { &c.rahul } else { &m.vera }, "r1", json!({"n": i}));
    }
    let past = m.told(&c.rahul, "?id=r1");
    assert_eq!((past.len(), &past[49][3], &past[0][4]), (50, &json!({"n": 9}), &json!({"n": 59})));
    // Dropping the records takes their past along.
    p.ok(p.delete(&m.at("t-leads"), &c.priya));
    assert_eq!(m.told(&c.rahul, "").len(), 0);
    m.set(&m.vera, "r1", json!({"n": 100}));
    assert_eq!(m.told(&c.rahul, "?id=r1").len(), 1);
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let sweep = |days: i64| p.rt.block_on(mini_portal::sweep::run_once(&store, mini_portal::mini_contract::now_ms() + days * 86_400_000)).collab_past;
    assert_eq!((sweep(89), sweep(91), sweep(91)), (None, Some(1), None));
}

#[test]
fn a_table_that_changes_a_lot_lets_go_of_the_oldest() {
    let p = start();
    let c = crew(&p);
    let m = made(&p, &c);
    // 40 KB each, written over and over by two people: more than 8 MB of what they were.
    let text = |i: usize| format!("{i}{}", "x".repeat(40_000));
    for i in 0..16 {
        let list: Vec<Value> = (0..20).map(|r| json!({"op": "set", "id": format!("r{r}"), "value": {"text": text(i)}})).collect();
        m.ops("t-leads", if i % 2 == 0 { &c.rahul } else { &m.vera }, json!(list));
    }
    let first = m.past(&c.rahul, "?id=r0");
    let n = first["changes"].as_array().unwrap().len();
    assert!((9..=13).contains(&n), "{n}");
    // A long answer comes in parts.
    let page = m.past(&c.rahul, "");
    assert!(page["changes"].as_array().unwrap().len() < 20 && page["before"].is_i64(), "{}", page["changes"].as_array().unwrap().len());
}
