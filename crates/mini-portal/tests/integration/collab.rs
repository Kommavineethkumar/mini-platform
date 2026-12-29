//! Collab rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.2): load, ops, presence, delete, roles, limits, events.

use crate::common;
use common::*;
use serde_json::{json, Value};
use std::time::Duration;

const APP: &str = "dev.mini.teamboard";

fn room(c: &Crew, name: &str) -> String {
    format!("/orgs/{}/collab/workspace/{}/{APP}/{name}", c.w.org, c.w.eng)
}

fn project_room(c: &Crew, name: &str) -> String {
    format!("/orgs/{}/collab/project/{}/{APP}/{name}", c.w.org, c.w.project)
}

fn ops(p: &TestPortal, path: &str, t: &str, ops: Value) -> Resp {
    p.post(&format!("{path}/ops"), t, json!({"session": "s_test", "ops": ops}))
}

/// The `applied` receipts without their `at` (the portal's clock), after checking every receipt carries one.
fn receipts(applied: &Value) -> Value {
    let list = applied.as_array().expect("applied is a list");
    assert!(list.iter().all(|r| r["at"].as_i64().is_some_and(|at| at > 0)), "every receipt carries the portal's `at`: {applied}");
    list.iter().map(|r| json!({"i": r["i"], "seq": r["seq"]})).collect()
}

/// Joins `email` to Engineering and makes them a workspace `viewer` (the member list is replaced as a whole).
fn add_viewer(p: &TestPortal, c: &Crew, email: &str) -> (String, String) {
    let (t, id) = p.join(&c.w.op, &c.w.org, email, "member", &[&c.w.eng]);
    let path = format!("/workspaces/{}/members", c.w.eng);
    let current = p.ok(p.get(&path, &c.w.op));
    let members: Vec<Value> = current["members"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| json!({"userId": m["userId"], "role": if m["userId"] == json!(id) { json!("viewer") } else { m["role"].clone() }}))
        .collect();
    p.ok(p.put(&path, &c.w.op, json!({"members": members})));
    (t, id)
}

#[test]
fn notes_brief_initialization_is_atomic_between_two_members() {
    let p = start();
    let c = crew(&p);
    let r = project_room(&c, "notes.brief").replace(APP, "dev.mini.notes");
    let init = format!("{r}/notes-brief-initialize-v1");
    let body = |id: &str| json!({"sections": [{"id": id, "heading": id, "body": format!("Reviewed by {id}")}]});
    assert_eq!(p.ok(p.get(&r, &c.rahul))["head"], 0);
    assert_eq!(p.ok(p.get(&r, &c.priya))["head"], 0);
    let gate = std::sync::Barrier::new(2);
    let (first, second) = std::thread::scope(|s| {
        let a = s.spawn(|| { gate.wait(); p.post(&init, &c.rahul, body("alpha")) });
        let b = s.spawn(|| { gate.wait(); p.post(&init, &c.priya, body("beta")) });
        (a.join().unwrap(), b.join().unwrap())
    });
    let (winner, rejected, winner_id, rejected_id) = if first.0 == 200 {
        (first, second, "alpha", "beta")
    } else {
        (second, first, "beta", "alpha")
    };
    assert_eq!(winner.0, 200, "{:?}", winner.1);
    assert_eq!(rejected.0, 409, "{:?}", rejected.1);
    assert_eq!(rejected.1["error"]["detail"]["code"], "notes_brief_initialized");
    let a = p.ok(p.get(&r, &c.rahul));
    let b = p.ok(p.get(&r, &c.priya));
    assert_eq!(a["entries"], b["entries"]);
    assert_eq!(a["arrangement"]["order"]["value"], json!([winner_id]));
    assert_eq!(a["entries"][winner_id]["value"]["body"], format!("Reviewed by {winner_id}"));
    assert!(a["entries"].get(rejected_id).is_none());
    let other = format!("{}/notes-brief-initialize-v1", project_room(&c, "notes.brief"));
    assert_eq!(p.post(&other, &c.rahul, body("not_notes")).0, 404);
}

#[test]
fn ops_get_monotonic_seqs_and_since_returns_only_what_is_newer() {
    let p = start();
    let c = crew(&p);
    let r = room(&c, "board");
    // a room nobody wrote to is an empty document
    let empty = p.ok(p.get(&r, &c.rahul));
    assert_eq!((empty["head"].as_i64(), empty["entries"].clone(), empty["arrangement"].clone()), (Some(0), json!({}), json!({})));
    assert_eq!((empty["role"].as_str(), empty["capabilities"]["canWrite"].as_bool()), (Some("member"), Some(true)));

    let a = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "set", "id": "card_1", "value": {"title": "One"}},
        {"op": "set", "id": "card_2", "value": {"title": "Two"}},
        {"op": "arr", "key": "order", "value": ["card_1", "card_2"]},
    ])));
    assert_eq!(a["head"], 3);
    assert_eq!(receipts(&a["applied"]), json!([{"i": 0, "seq": 1}, {"i": 1, "seq": 2}, {"i": 2, "seq": 3}]));
    assert_eq!(a["rejected"], json!([]));

    let b = p.ok(ops(&p, &r, &c.priya, json!([{"op": "del", "id": "card_1"}, {"op": "set", "id": "card_2", "value": {"title": "Two!"}}])));
    assert_eq!((b["head"].as_i64(), receipts(&b["applied"])), (Some(5), json!([{"i": 0, "seq": 4}, {"i": 1, "seq": 5}])));

    // full document: tombstone kept, higher seq wins, arrangement apart
    let doc = p.ok(p.get(&r, &c.rahul));
    assert_eq!(doc["head"], 5);
    assert_eq!((doc["entries"]["card_1"]["tomb"].as_bool(), doc["entries"]["card_1"]["seq"].as_i64()), (Some(true), Some(4)));
    assert_eq!((doc["entries"]["card_2"]["value"]["title"].as_str(), doc["entries"]["card_2"]["seq"].as_i64()), (Some("Two!"), Some(5)));
    assert_eq!(doc["entries"]["card_2"]["by"], p.ok(p.get("/me", &c.priya))["user"]["id"]);
    assert_eq!((doc["arrangement"]["order"]["value"].clone(), doc["arrangement"]["order"]["seq"].as_i64()), (json!(["card_1", "card_2"]), Some(3)));

    // incremental: only seq > since, in order, as ops
    let inc = p.ok(p.get(&format!("{r}?since=3"), &c.rahul));
    assert_eq!(inc["head"], 5);
    assert!(inc.get("entries").is_none());
    let got: Vec<(String, i64)> = inc["ops"].as_array().unwrap().iter().map(|o| (o["op"].as_str().unwrap().to_string(), o["seq"].as_i64().unwrap())).collect();
    assert_eq!(got, vec![("del".to_string(), 4), ("set".to_string(), 5)]);
    assert_eq!(p.ok(p.get(&format!("{r}?since=5"), &c.rahul))["ops"], json!([]));
    // a cursor ahead of the head (the room was dropped) gets the document again
    assert!(p.ok(p.get(&format!("{r}?since=99"), &c.rahul))["entries"].is_object());

    // rooms are apart: another room, another app, the project
    for other in [room(&c, "other"), r.replace(APP, "dev.other.app"), project_room(&c, "board")] {
        assert_eq!(p.ok(p.get(&other, &c.rahul))["head"], 0, "{other}");
    }
}

#[test]
fn if_seq_is_compare_and_set_and_a_mismatch_is_rejected_as_conflict() {
    let p = start();
    let c = crew(&p);
    let r = room(&c, "cas");
    // ifSeq 0: only when there is no live entry
    assert_eq!(receipts(&p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "a", "value": 1, "ifSeq": 0}])))["applied"]), json!([{"i": 0, "seq": 1}]));
    let again = p.ok(ops(&p, &r, &c.priya, json!([{"op": "set", "id": "a", "value": 2, "ifSeq": 0}])));
    assert_eq!((again["head"].as_i64(), again["applied"].clone()), (Some(1), json!([])));
    assert_eq!((again["rejected"][0]["i"].as_i64(), again["rejected"][0]["code"].as_str()), (Some(0), Some("conflict")));
    assert_eq!((again["rejected"][0]["current"]["value"].as_i64(), again["rejected"][0]["current"]["seq"].as_i64()), (Some(1), Some(1)));

    // the right seq wins; a stale one loses; the rest of the request still applies
    let mixed = p.ok(ops(&p, &r, &c.priya, json!([
        {"op": "set", "id": "a", "value": 2, "ifSeq": 1},
        {"op": "set", "id": "a", "value": 3, "ifSeq": 1},
        {"op": "set", "id": "b", "value": "x"},
        {"op": "nope"},
        {"op": "del", "id": "a", "ifSeq": 7},
    ])));
    assert_eq!(receipts(&mixed["applied"]), json!([{"i": 0, "seq": 2}, {"i": 2, "seq": 3}]));
    let rejected: Vec<(i64, String)> = mixed["rejected"].as_array().unwrap().iter().map(|x| (x["i"].as_i64().unwrap(), x["code"].as_str().unwrap().to_string())).collect();
    assert_eq!(rejected, vec![(1, "conflict".to_string()), (3, "invalid".to_string()), (4, "conflict".to_string())]);
    assert_eq!(mixed["rejected"][0]["current"]["seq"], 2);

    // a deleted entry counts as absent for ifSeq, and the tombstone is what `current` shows
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "del", "id": "a", "ifSeq": 2}])));
    let stale = p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "a", "value": 9, "ifSeq": 2}])));
    assert_eq!((stale["rejected"][0]["code"].as_str(), stale["rejected"][0]["current"]["tomb"].as_bool()), (Some("conflict"), Some(true)));
    assert_eq!(p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "a", "value": 9, "ifSeq": 0}])))["applied"][0]["seq"], 5);
    // without ifSeq the last writer wins
    assert_eq!(p.ok(ops(&p, &r, &c.priya, json!([{"op": "set", "id": "a", "value": 10}])))["applied"][0]["seq"], 6);
    assert_eq!(p.ok(p.get(&r, &c.rahul))["entries"]["a"]["value"], 10);
}

#[test]
fn a_set_merges_from_its_base_even_when_if_seq_names_the_live_row() {
    let p = start();
    let c = crew(&p);
    let r = room(&c, "stale-base");
    let base = json!({"x": 0, "fill": "gray"});
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "shape", "value": base}])));
    p.ok(ops(&p, &r, &c.priya, json!([{"op": "set", "id": "shape", "value": {"x": 0, "fill": "blue"}}])));

    let merged = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "set", "id": "shape", "ifSeq": 2, "base": base, "value": {"x": 10, "fill": "gray"}}
    ])));
    assert_eq!(merged["applied"][0]["value"], json!({"x": 10, "fill": "blue"}));

    let conflict = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "set", "id": "shape", "ifSeq": 3, "base": base, "value": {"x": 0, "fill": "red"}}
    ])));
    assert_eq!(conflict["rejected"][0]["code"], "conflict");
    assert_eq!(conflict["head"], 3);

    let base_only = p.ok(ops(&p, &r, &c.priya, json!([
        {"op": "set", "id": "shape", "base": {"x": 0, "fill": "blue"}, "value": {"x": 0, "fill": "red"}}
    ])));
    assert_eq!(base_only["applied"][0]["value"], json!({"x": 10, "fill": "red"}));
    p.ok(ops(&p, &r, &c.priya, json!([{"op": "del", "id": "shape"}])));
    let deleted = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "set", "id": "shape", "ifSeq": 0, "base": base, "value": {"x": 10, "fill": "gray"}}
    ])));
    assert_eq!(deleted["rejected"][0]["code"], "conflict");
    assert_eq!(deleted["rejected"][0]["current"]["tomb"], true);
}

#[test]
fn viewers_and_guests_read_but_get_403_on_writes_and_outsiders_see_nothing() {
    let p = start();
    let c = crew(&p);
    let (vik, _) = add_viewer(&p, &c, "vik@acme.test");
    let r = room(&c, "roles");
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "a", "value": 1}])));

    for (who, t, role) in [("viewer", &vik, "viewer"), ("guest", &c.lena, "guest")] {
        let doc = p.ok(p.get(&r, t));
        assert_eq!((doc["entries"]["a"]["value"].as_i64(), doc["role"].as_str()), (Some(1), Some(role)), "{who}");
        assert_eq!(doc["capabilities"], json!({"canRead": true, "canWrite": false, "canArrange": false, "canManage": false}), "{who}");
        for body in [json!([{"op": "set", "id": "a", "value": 2}]), json!([{"op": "del", "id": "a"}]), json!([{"op": "arr", "key": "k", "value": 1}]), json!([])] {
            let (status, v) = ops(&p, &r, t, body.clone());
            assert_eq!((status, v["error"]["code"].as_str()), (403, Some("forbidden")), "{who} {body}");
        }
        assert_eq!(p.delete(&r, t).0, 403, "{who}");
        // presence is reading: allowed
        p.ok(p.post(&format!("{r}/presence"), t, json!({"session": "s_1"})));
        // the same in a project of the workspace
        let pr = project_room(&c, "roles");
        assert_eq!(p.get(&pr, t).0, 200, "{who}");
        assert_eq!(ops(&p, &pr, t, json!([{"op": "set", "id": "a", "value": 2}])).0, 403, "{who}");
    }
    // nothing changed
    let doc = p.ok(p.get(&r, &c.rahul));
    assert_eq!((doc["head"].as_i64(), doc["entries"]["a"]["value"].as_i64()), (Some(1), Some(1)));

    // a viewer cannot write tasks either
    assert_eq!(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &vik, json!({"title": "No"})).0, 403);
    assert_eq!(p.get(&format!("/workspaces/{}/board", c.w.eng), &vik).0, 200);

    // not in the workspace: the room does not exist for them
    assert_eq!(p.get(&r, &c.outsider).0, 404);
    assert_eq!(ops(&p, &r, &c.outsider, json!([{"op": "set", "id": "a", "value": 2}])).0, 404);
    assert_eq!(p.post(&format!("{r}/presence"), &c.outsider, json!({"session": "s_1"})).0, 404);
    assert_eq!(p.delete(&r, &c.outsider).0, 404);
    assert_eq!(p.call("GET", &r, None, None).0, 401);

    // an unknown role is still refused
    let bad = p.put(&format!("/workspaces/{}/members", c.w.eng), &c.w.op, json!({"members": [{"userId": c.rahul_id, "role": "spectator"}]}));
    assert_eq!(bad.0, 400);
}

#[test]
fn a_persons_own_switch_among_the_teams_rules_is_theirs_to_change() {
    let p = start();
    let c = crew(&p);
    let rules = format!("/orgs/{}/collab/workspace/{}/core/rules", c.w.org, c.w.eng);
    let (mine, off) = (format!("off-{}", c.rahul_id), json!({"v": 1, "off": true}));
    let a = p.ok(ops(&p, &rules, &c.rahul, json!([{"op": "set", "id": mine, "value": off}])));
    assert_eq!(a["rejected"], json!([]));
    // Not even who runs the place changes it, and what else they send goes through.
    let b = p.ok(ops(&p, &rules, &c.w.op, json!([
        {"op": "del", "id": mine}, {"op": "set", "id": mine, "value": {"v": 1, "off": false}}, {"op": "set", "id": "rule-1", "value": {"v": 1}}
    ])));
    assert_eq!(b["rejected"], json!([{"i": 0, "code": "not_yours"}, {"i": 1, "code": "not_yours"}]));
    assert_eq!(receipts(&b["applied"]), json!([{"i": 2, "seq": 2}]));
    assert_eq!(p.ok(p.get(&rules, &c.rahul))["entries"][&mine]["value"], off);
    // They take it back themselves, a teammate's rule is everybody's, and the same name in another room means nothing.
    let mine_again = p.ok(ops(&p, &rules, &c.rahul, json!([{"op": "del", "id": mine}, {"op": "set", "id": "rule-1", "value": {"v": 1, "on": false}}])));
    assert_eq!(mine_again["rejected"], json!([]));
    p.ok(ops(&p, &room(&c, "rules"), &c.rahul, json!([{"op": "set", "id": mine, "value": 1}])));
    assert_eq!(p.ok(ops(&p, &room(&c, "rules"), &c.w.op, json!([{"op": "del", "id": mine}])))["rejected"], json!([]));
}

#[test]
fn a_team_row_names_its_writer_and_whoever_it_named_before() {
    let p = start();
    let c = crew(&p);
    let core = |name: &str| room(&c, name).replace(APP, "core");
    let (items, shelf) = (core("items"), core("shelf"));
    let by = |id: &str, name: &str| json!({"by": id, "byName": name, "at": 1});
    let set = |id: &str, value: Value| json!([{"op": "set", "id": id, "value": value}]);
    let stored = |path: &str, id: &str| p.ok(p.get(path, &c.priya))["entries"][id]["value"].clone();

    // a name nobody put there is stored as the writer's own, and the receipt says so
    let r = p.ok(ops(&p, &items, &c.rahul, set("d", json!({"v": 1, "resolved": by(&c.priya_id, "priya"), "decided": [{"id": "m1", "text": "Go", "by": c.rahul_id, "byName": "Someone Else"}]}))));
    let want = json!({"v": 1, "resolved": by(&c.rahul_id, "rahul"), "decided": [{"id": "m1", "text": "Go", "by": c.rahul_id, "byName": "rahul"}]});
    assert_eq!((stored(&items, "d"), r["applied"][0]["value"].clone()), (want.clone(), want));

    // what a teammate wrote keeps their name through somebody else's change, removal and Undo
    let handed = json!({"v": 1, "with": {"to": c.rahul_id, "toName": "rahul", "by": c.priya_id, "byName": "priya", "at": 1}});
    p.ok(ops(&p, &items, &c.priya, set("h", handed.clone())));
    let done = json!({"v": 1, "done": {"by": c.rahul_id, "byName": "rahul", "from": c.priya_id, "fromName": "priya", "at": 2}});
    p.ok(ops(&p, &items, &c.rahul, set("h", done.clone())));
    assert_eq!(stored(&items, "h"), done);
    p.ok(ops(&p, &items, &c.rahul, set("h", handed.clone())));
    assert_eq!(stored(&items, "h"), handed);
    let shared = json!({"v": 1, "title": "Plan", "by": c.priya_id, "byName": "priya"});
    p.ok(ops(&p, &shelf, &c.priya, set("s", shared.clone())));
    p.ok(ops(&p, &shelf, &c.rahul, json!([{"op": "del", "id": "s"}])));
    let gone = p.ok(p.get(&shelf, &c.priya))["entries"]["s"].clone();
    assert!(gone.get("value").is_none() && !gone.to_string().contains("priya"), "{gone}");
    p.ok(ops(&p, &shelf, &c.rahul, set("s", shared.clone())));
    assert_eq!(stored(&shelf, "s"), shared);

    // a name alone, and people as an id with a name
    p.ok(ops(&p, &core("words"), &c.rahul, set("word:1", json!({"v": 1, "word": "ARR", "byName": "priya", "asked": {"id": c.priya_id, "name": "priya"}}))));
    assert_eq!(stored(&core("words"), "word:1"), json!({"v": 1, "word": "ARR", "byName": "rahul", "asked": {"id": c.rahul_id, "name": "rahul"}}));
    p.ok(ops(&p, &core("goals"), &c.rahul, set("week", json!({"v": 1, "by": "priya", "words": "Good"}))));
    assert_eq!(stored(&core("goals"), "week")["by"], "rahul");
    let who = json!({"v": 1, "topics": [{"topic": "Pay", "who": {"id": c.priya_id, "name": "priya"}}], "byName": "rahul"});
    p.ok(ops(&p, &core("starters"), &c.rahul, set("who-to-ask", who.clone())));
    assert_eq!(stored(&core("starters"), "who-to-ask"), who);
}

#[test]
fn an_entry_about_one_person_is_set_by_them() {
    let p = start();
    let c = crew(&p);
    let core = |name: &str| room(&c, name).replace(APP, "core");
    let (me, them) = (&c.rahul_id, &c.priya_id);
    for (name, mine, theirs) in [
        ("status", (format!("status:{me}"), json!({"v": 1})), (format!("status:{them}"), json!({"v": 1}))),
        ("status", (format!("zone:{me}"), json!({"v": 1})), (format!("zone:{them}"), json!({"v": 1}))),
        ("about", (format!("about-{me}"), json!({"v": 1})), (format!("about-{them}"), json!({"v": 1}))),
        ("starters", (format!("hello-{them}~{me}"), json!({"v": 1})), (format!("hello-{me}~{them}"), json!({"v": 1}))),
        ("activity", ("k1".into(), json!({"v": 1, "by": me, "byName": "rahul"})), ("k2".into(), json!({"v": 1, "by": them, "byName": "priya"}))),
        ("ruleruns", ("run-1".into(), json!({"v": 1, "who": {"id": me, "name": "rahul"}})), ("run-2".into(), json!({"v": 1, "who": {"id": them, "name": "priya"}}))),
    ] {
        let r = core(name);
        let set = |(id, value): &(String, Value)| json!([{"op": "set", "id": id, "value": value}]);
        assert_eq!(p.ok(ops(&p, &r, &c.rahul, set(&mine)))["rejected"], json!([]), "{name}");
        assert_eq!(p.ok(ops(&p, &r, &c.rahul, set(&theirs)))["rejected"], json!([{"i": 0, "code": "not_yours"}]), "{name}");
        // a teammate's Mini may still tidy it away
        assert_eq!(p.ok(ops(&p, &r, &c.priya, json!([{"op": "del", "id": mine.0}])))["rejected"], json!([]), "{name}");
    }
}

#[test]
fn what_a_person_was_told_of_is_theirs_and_two_devices_tell_once() {
    let p = start();
    let c = crew(&p);
    let told = room(&c, "told").replace(APP, "core");
    let (me, them) = (format!("due-{}", c.rahul_id), format!("due-{}", c.priya_id));
    let set = |id: &str, seq: u64| json!([{"op": "set", "id": id, "value": {"v": 1, "told": {"k3f": 20815}}, "ifSeq": seq}]);
    assert_eq!(p.ok(ops(&p, &told, &c.rahul, set(&me, 0)))["rejected"], json!([]));
    // the second device asks for the same, and learns that it was done
    assert_eq!(p.ok(ops(&p, &told, &c.rahul, set(&me, 0)))["rejected"][0]["code"], "conflict");
    // nobody says for somebody else that they were told, or takes that away
    assert_eq!(p.ok(ops(&p, &told, &c.rahul, set(&them, 0)))["rejected"], json!([{"i": 0, "code": "not_yours"}]));
    assert_eq!(p.ok(ops(&p, &told, &c.priya, set(&them, 0)))["rejected"], json!([]));
    let mates = p.ok(ops(&p, &told, &c.rahul, json!([{"op": "del", "id": them}])));
    assert_eq!((mates["applied"].as_array().map(Vec::len), mates["rejected"][0]["code"].as_str()), (Some(0), Some("not_yours")));
}

fn creative(c: &Crew) -> String {
    room(c, "session-1").replace(APP, "dev.mini.creative")
}

#[test]
fn a_creative_card_without_a_name_says_nothing_about_who_wrote_it() {
    let p = start();
    let c = crew(&p);
    let r = creative(&c);
    let events = format!("/orgs/{}/events", c.w.org);
    let base = p.ok(p.get(&events, &c.priya))["cursor"].as_u64().unwrap();
    assert_eq!(p.ok(p.get(&r, &c.priya))["features"], json!(["unsigned"]));
    let me = |id: &str, name: &str| json!({"id": id, "name": name});
    let bare = json!({"t": "card", "text": "We ship too late", "lane": "a", "anon": true, "at": 1});
    p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "set", "id": "one", "value": bare},
        {"op": "set", "id": "two", "value": bare},
        {"op": "arr", "key": "place:one", "value": 5},
        {"op": "set", "id": "named", "value": {"t": "card", "text": "Mine", "lane": "a", "by": me(&c.rahul_id, "rahul"), "at": 1}},
    ])));
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "del", "id": "two"}])));

    let poll = p.ok(p.get(&format!("{events}?since={base}"), &c.priya));
    let heard: Vec<&Value> = poll["events"].as_array().unwrap().iter().filter(|e| e["type"] == "collab.ops").collect();
    assert_eq!(heard.len(), 2);
    for e in heard {
        assert!(e["actorId"].is_null() && e["data"].get("ops").is_none(), "{e}");
        assert_eq!(e["data"]["session"], "");
    }
    for path in [r.clone(), format!("{r}?since=1"), format!("{r}?since=2")] {
        let read = p.ok(p.get(&path, &c.priya));
        if path == r {
            assert_eq!((read["entries"]["one"]["by"].as_str(), read["entries"]["two"]["by"].as_str()), (Some(""), Some("")));
            assert_eq!(read["arrangement"]["place:one"]["by"], "");
            assert_eq!(read["entries"]["named"]["by"], c.rahul_id);
        } else {
            for op in read["ops"].as_array().unwrap() {
                assert_eq!(op["by"], if op["id"] == "named" { c.rahul_id.as_str() } else { "" }, "{op}");
            }
        }
    }

    // only you put your own name on a card, and from then on it is an ordinary one
    let sign = |id: &str, name: &str| json!([{"op": "set", "id": "one", "value": {"t": "card", "text": "We ship too late", "lane": "a", "anon": true, "at": 1, "by": me(id, name), "named": 2}}]);
    let refused = p.ok(ops(&p, &r, &c.priya, sign(&c.rahul_id, "rahul")));
    assert_eq!((refused["applied"].clone(), refused["rejected"].clone()), (json!([]), json!([{"i": 0, "code": "not_yours"}])));
    assert_eq!(p.ok(ops(&p, &r, &c.rahul, sign(&c.rahul_id, "rahul")))["rejected"], json!([]));
    assert_eq!(p.ok(p.get(&r, &c.priya))["entries"]["one"]["by"], c.rahul_id);
}

#[test]
fn hidden_creative_votes_are_read_by_the_person_who_gave_them_until_shown() {
    let p = start();
    let c = crew(&p);
    let r = creative(&c);
    let events = format!("/orgs/{}/events", c.w.org);
    let rules = |hidden: bool| json!([{"op": "set", "id": "rules", "value": {"t": "rules", "votes": 3, "hidden": hidden, "at": 1}}]);
    let vote = |id: &str| json!([
        {"op": "set", "id": format!("v:one:{id}"), "value": {"t": "vote", "card": "one", "by": {"id": id, "name": "x"}, "at": 1}},
        {"op": "set", "id": format!("r:one:{id}:love"), "value": {"t": "react", "card": "one", "kind": "love", "by": {"id": id, "name": "x"}, "at": 1}},
    ]);
    p.ok(ops(&p, &r, &c.priya, json!([{"op": "set", "id": "one", "value": {"t": "card", "text": "A", "lane": "a", "by": {"id": c.priya_id, "name": "priya"}, "at": 1}}])));
    p.ok(ops(&p, &r, &c.priya, rules(true)));
    let base = p.ok(p.get(&events, &c.priya))["cursor"].as_u64().unwrap();
    p.ok(ops(&p, &r, &c.rahul, vote(&c.rahul_id)));
    p.ok(ops(&p, &r, &c.priya, vote(&c.priya_id)));
    let mine = |id: &str| json!([format!("r:one:{id}:love"), format!("v:one:{id}")]);
    let ballots = |doc: &Value| -> Value {
        let mut ids: Vec<String> = doc["entries"].as_object().unwrap().keys().filter(|k| k.starts_with("v:") || k.starts_with("r:")).cloned().collect();
        ids.sort();
        json!(ids)
    };
    assert_eq!(ballots(&p.ok(p.get(&r, &c.priya))), mine(&c.priya_id));
    assert_eq!(ballots(&p.ok(p.get(&r, &c.rahul))), mine(&c.rahul_id));
    let delta = p.ok(p.get(&format!("{r}?since=2"), &c.priya));
    assert!(delta["ops"].as_array().unwrap().iter().all(|o| o["by"] == c.priya_id), "{delta}");
    for e in p.ok(p.get(&format!("{events}?since={base}"), &c.priya))["events"].as_array().unwrap() {
        assert!(e["actorId"].is_null() && e["data"].get("ops").is_none(), "{e}");
    }
    // a clash over someone else's vote does not show it either
    let clash = p.ok(ops(&p, &r, &c.priya, json!([{"op": "set", "id": format!("v:one:{}", c.rahul_id), "value": {"t": "vote"}, "ifSeq": 0}])));
    assert_eq!(clash["rejected"], json!([{"i": 0, "code": "conflict"}]));

    // showing the votes numbers them again: whoever read past them, the person who showed them included, reads them now
    let shown = p.ok(ops(&p, &r, &c.priya, rules(false)));
    let (at, head) = (shown["applied"][0]["seq"].as_i64().unwrap(), shown["head"].as_i64().unwrap());
    assert_eq!(head, at + 4);
    let delta = p.ok(p.get(&format!("{r}?since={at}"), &c.priya));
    assert_eq!(delta["ops"].as_array().unwrap().len(), 4);
    assert_eq!(ballots(&p.ok(p.get(&r, &c.priya))).as_array().unwrap().len(), 4);
    assert_eq!(p.ok(p.get(&r, &c.rahul))["entries"][format!("v:one:{}", c.rahul_id)]["by"], c.rahul_id);
}

#[test]
fn what_a_person_said_in_a_poll_or_a_look_back_is_theirs() {
    let p = start();
    let c = crew(&p);
    let asked = format!("/orgs/{}/collab/workspace/{}/core/asked", c.w.org, c.w.eng);
    let (rahul, priya) = (c.rahul_id.clone(), p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string());
    let now = mini_contract::now_ms();
    let (poll, pick, note) = (format!("poll:lunch:{priya}"), format!("pick:lunch:{rahul}"), format!("note:launch:{rahul}:1"));
    let question = json!({"v": 1, "text": "Which day?", "answers": ["Mon", "Tue"], "name": "Priya", "asked": now});
    let answer = |n: Value| json!({"v": 1, "conversation": format!("poll.{priya}.abc-def"), "place": 1, "picks": n});
    p.ok(ops(&p, &asked, &c.priya, json!([{"op": "set", "id": poll, "value": question}, {"op": "set", "id": format!("look:launch:{priya}"), "value": {"v": 1, "about": "Launch", "asked": now}}])));
    let mine = p.ok(ops(&p, &asked, &c.rahul, json!([{"op": "set", "id": pick, "value": answer(json!([1]))}, {"op": "set", "id": note, "value": {"v": 1, "part": "well", "text": "On time", "asked": now}}])));
    assert_eq!(mine["rejected"], json!([]));

    // Neither whoever asked nor whoever runs the place writes it or takes it out, and the rest of what they send goes through.
    for (n, t) in [&c.priya, &c.w.op].into_iter().enumerate() {
        let a = p.ok(ops(&p, &asked, t, json!([
            {"op": "set", "id": pick, "value": answer(json!([0]))}, {"op": "del", "id": pick}, {"op": "del", "id": note}, {"op": "set", "id": format!("too:launch:{rahul}"), "value": {"v": 1, "notes": []}},
            {"op": "set", "id": format!("other-{n}"), "value": 1}
        ])));
        let refused: Vec<(i64, &str)> = a["rejected"].as_array().unwrap().iter().map(|r| (r["i"].as_i64().unwrap(), r["code"].as_str().unwrap())).collect();
        assert_eq!(refused, [(0, "not_yours"), (1, "not_yours"), (2, "not_yours"), (3, "not_yours")]);
        assert_eq!(a["applied"][0]["i"], 4);
    }
    let there = p.ok(p.get(&asked, &c.priya));
    assert_eq!((&there["entries"][&pick]["value"]["picks"], &there["entries"][&pick]["by"]), (&json!([1]), &json!(rahul)));
    assert_eq!(there["entries"][&note]["value"]["text"], "On time");

    // An answer that came after the poll was closed never counted: whoever asked takes it out and opens the poll again.
    let mut closed = question.clone();
    closed["closed"] = json!(1);
    p.ok(ops(&p, &asked, &c.priya, json!([{"op": "set", "id": poll, "value": closed}])));
    assert_eq!(p.ok(ops(&p, &asked, &c.priya, json!([{"op": "del", "id": pick}])))["rejected"][0]["code"], "not_yours");
    p.ok(ops(&p, &asked, &c.rahul, json!([{"op": "set", "id": pick, "value": answer(json!([0]))}])));
    assert_eq!(p.ok(ops(&p, &asked, &c.w.op, json!([{"op": "del", "id": pick}])))["rejected"][0]["code"], "not_yours");
    assert_eq!(p.ok(ops(&p, &asked, &c.priya, json!([{"op": "del", "id": pick}, {"op": "set", "id": poll, "value": question}])))["rejected"], json!([]));

    // Each takes back their own, and the same names in an app's room mean nothing.
    assert_eq!(p.ok(ops(&p, &asked, &c.rahul, json!([{"op": "set", "id": pick, "value": answer(json!([0])), "ifSeq": 0}, {"op": "del", "id": note}])))["rejected"], json!([]));
    p.ok(ops(&p, &room(&c, "asked"), &c.rahul, json!([{"op": "set", "id": pick, "value": 1}])));
    assert_eq!(p.ok(ops(&p, &room(&c, "asked"), &c.priya, json!([{"op": "del", "id": pick}])))["rejected"], json!([]));
}

#[test]
fn what_is_one_persons_own_in_an_apps_room_stays_theirs() {
    let p = start();
    let c = crew(&p);
    let at = |app: &str, name: &str| room(&c, name).replace(APP, app);
    let (rahul, priya) = (c.rahul_id.clone(), p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string());
    let codes = |a: &Value| -> Vec<(i64, String)> { a["rejected"].as_array().unwrap().iter().map(|r| (r["i"].as_i64().unwrap(), r["code"].as_str().unwrap().to_string())).collect() };

    // The days somebody is away: a teammate neither changes nor removes them, and the rest of what they send goes through.
    let (away, key) = (at("dev.mini.schedule", "schedule-away"), format!("0f1e2d3c~{priya}"));
    assert_eq!(codes(&p.ok(ops(&p, &away, &c.priya, json!([{"op": "set", "id": key, "value": {"from": "2026-12-28"}}])))), []);
    let a = p.ok(ops(&p, &away, &c.rahul, json!([
        {"op": "set", "id": key, "value": {"from": "2027-01-04"}}, {"op": "del", "id": key}, {"op": "set", "id": format!("aabb~{priya}"), "value": 1}, {"op": "set", "id": format!("ccdd~{rahul}"), "value": 1}
    ])));
    assert_eq!(codes(&a), [(0, "not_yours".into()), (1, "not_yours".into()), (2, "not_yours".into())]);
    assert_eq!(receipts(&a["applied"]), json!([{"i": 3, "seq": 2}]));
    let there = p.ok(p.get(&away, &c.rahul));
    assert_eq!((&there["entries"][&key]["value"]["from"], &there["entries"][&key]["by"]), (&json!("2026-12-28"), &json!(priya)));
    // Whoever runs the place takes one out, and writes nothing in their name.
    assert_eq!(codes(&p.ok(ops(&p, &away, &c.w.op, json!([{"op": "set", "id": key, "value": 1}, {"op": "del", "id": key}])))), [(0, "not_yours".into())]);
    // They say it again themselves, also over what was there, and take it back.
    assert_eq!(codes(&p.ok(ops(&p, &away, &c.priya, json!([{"op": "set", "id": key, "value": 1}, {"op": "set", "id": key, "value": 2}, {"op": "del", "id": key}])))), []);

    // What goes with a dish goes once the dish is out, in the same request too.
    let (dishes, wish) = (at("dev.mini.cookbook", "dishes"), format!("w:d1:{priya}"));
    p.ok(ops(&p, &dishes, &c.rahul, json!([{"op": "set", "id": "d:d1", "value": {"name": "Dal"}}])));
    p.ok(ops(&p, &dishes, &c.priya, json!([{"op": "set", "id": wish, "value": 1}])));
    assert_eq!(codes(&p.ok(ops(&p, &dishes, &c.rahul, json!([{"op": "del", "id": wish}])))), [(0, "not_yours".into())]);
    assert_eq!(codes(&p.ok(ops(&p, &dishes, &c.rahul, json!([{"op": "del", "id": "d:d1"}, {"op": "del", "id": wish}])))), []);

    // A vote: the card's, when somebody takes the card out and brings it back, and else the voter's.
    let (board, vote) = (at("dev.mini.creative", "s.s1"), format!("v:c1:{priya}"));
    let card = json!({"t": "card", "text": "Ship on Friday"});
    p.ok(ops(&p, &board, &c.rahul, json!([{"op": "set", "id": "c1", "value": card}])));
    p.ok(ops(&p, &board, &c.priya, json!([{"op": "set", "id": vote, "value": {"t": "vote"}}])));
    assert_eq!(codes(&p.ok(ops(&p, &board, &c.rahul, json!([{"op": "del", "id": vote}, {"op": "set", "id": vote, "value": {"t": "vote", "n": 3}}])))), [(0, "not_yours".into()), (1, "not_yours".into())]);
    assert_eq!(codes(&p.ok(ops(&p, &board, &c.rahul, json!([{"op": "del", "id": vote}, {"op": "del", "id": "c1"}])))), []);
    assert_eq!(codes(&p.ok(ops(&p, &board, &c.rahul, json!([{"op": "set", "id": "c1", "value": card}, {"op": "set", "id": vote, "value": {"t": "vote"}}])))), []);

    // The same ids in a room that has none of this mean nothing.
    p.ok(ops(&p, &room(&c, "schedule-away"), &c.priya, json!([{"op": "set", "id": key, "value": 1}])));
    assert_eq!(codes(&p.ok(ops(&p, &room(&c, "schedule-away"), &c.rahul, json!([{"op": "del", "id": key}])))), []);
}

#[test]
fn a_project_viewer_reads_the_project_room_only() {
    let p = start();
    let c = crew(&p);
    let (t, id) = p.join(&c.w.op, &c.w.org, "pia@acme.test", "member", &[]);
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members": [{"userId": id, "role": "viewer"}]})));
    let pr = project_room(&c, "plan");
    p.ok(ops(&p, &pr, &c.rahul, json!([{"op": "set", "id": "a", "value": 1}])));
    let doc = p.ok(p.get(&pr, &t));
    assert_eq!((doc["role"].as_str(), doc["entries"]["a"]["value"].as_i64()), (Some("viewer"), Some(1)));
    assert_eq!(ops(&p, &pr, &t, json!([{"op": "set", "id": "a", "value": 2}])).0, 403);
    assert_eq!(p.get(&room(&c, "plan"), &t).0, 404);
}

#[test]
fn limits_are_413_and_bad_paths_are_refused() {
    let p = start();
    let c = crew(&p);
    let r = room(&c, "limits");
    let many: Vec<Value> = (0..51).map(|i| json!({"op": "set", "id": format!("k{i}"), "value": i})).collect();
    let (status, v) = ops(&p, &r, &c.rahul, json!(many));
    assert_eq!((status, v["error"]["code"].as_str(), v["error"]["detail"]["code"].as_str()), (413, Some("too_large"), Some("collab_too_large")));
    assert_eq!(p.ok(ops(&p, &r, &c.rahul, json!(many[..50])))["head"], 50);

    let big = "x".repeat(64 * 1024);
    let (status, v) = ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "ok", "value": 1}, {"op": "set", "id": "big", "value": big}]));
    assert_eq!((status, v["error"]["detail"]["i"].as_i64()), (413, Some(1)));
    assert_eq!(ops(&p, &r, &c.rahul, json!([{"op": "arr", "key": "big", "value": big}])).0, 413);
    // nothing of a refused request was applied
    let doc = p.ok(p.get(&r, &c.rahul));
    assert_eq!((doc["head"].as_i64(), doc["entries"].get("ok").is_none()), (Some(50), true));
    // just under the limit goes through
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "fits", "value": "x".repeat(64 * 1024 - 2)}])));

    let org = &c.w.org;
    assert_eq!(p.get(&format!("/orgs/{org}/collab/org/{org}/{APP}/x"), &c.rahul).0, 400);
    assert_eq!(p.get(&format!("/orgs/{org}/collab/workspace/{}/{APP}/Bad%20Room", c.w.eng), &c.rahul).0, 400);
    assert_eq!(p.get(&format!("/orgs/{org}/collab/workspace/ws_missing/{APP}/x"), &c.rahul).0, 404);
    // a workspace of another org is not reachable through this org
    let other = p.ok(p.post("/orgs", &c.w.op, json!({"name": "Other", "slug": "other"})))["org"]["id"].as_str().unwrap().to_string();
    assert_eq!(p.get(&format!("/orgs/{other}/collab/workspace/{}/{APP}/x", c.w.eng), &c.w.op).0, 404);
}

#[test]
fn only_scope_managers_drop_a_room_and_scope_deletion_drops_its_rooms() {
    let p = start();
    let c = crew(&p);
    let r = room(&c, "drop");
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "a", "value": 1}])));
    let original = p.ok(p.get(&r, &c.rahul))["roomGeneration"].as_str().unwrap().to_owned();
    assert_eq!(p.ok(p.get(&format!("{r}?since=1"), &c.priya))["roomGeneration"], original);
    let events = format!("/orgs/{}/events", c.w.org);
    let cursor = p.ok(p.get(&events, &c.rahul))["cursor"].as_u64().unwrap();
    assert_eq!(p.delete(&r, &c.rahul).0, 403, "a plain member");
    assert_eq!(p.ok(p.delete(&r, &c.priya))["deleted"], true, "the workspace admin");
    assert_eq!(p.ok(p.delete(&r, &c.w.op))["deleted"], false);
    let changes = format!("{events}?since={cursor}");
    let replay = p.ok(p.get(&changes, &c.rahul));
    let updates = replay["events"].as_array().unwrap();
    assert_eq!(updates.len(), 1);
    assert_eq!(updates[0]["type"], "collab.ops");
    assert_eq!(updates[0]["target"]["id"], format!("{APP}/drop"));
    assert_eq!(updates[0]["data"], json!({"deleted": true, "head": 0}));
    assert_eq!(p.ok(p.get(&changes, &c.outsider))["events"], json!([]));
    let doc = p.ok(p.get(&r, &c.rahul));
    assert_eq!((doc["head"].as_i64(), doc["entries"].clone()), (Some(0), json!({})));
    // a fresh room starts numbering again
    let stale = json!([
        {"op": "set", "id": "a", "value": 2, "ifSeq": 1, "roomGeneration": original},
        {"op": "del", "id": "a", "roomGeneration": original},
        {"op": "arr", "key": "order", "value": ["old"], "roomGeneration": original}
    ]);
    let rejected = p.ok(ops(&p, &r, &c.rahul, stale.clone()));
    assert_eq!(rejected["head"], 0);
    assert_eq!(rejected["applied"], json!([]));
    let created = p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "a", "value": 1}])));
    assert_eq!(created["head"], 1);
    let replacement = p.ok(p.get(&format!("{r}?since=1"), &c.rahul));
    assert_ne!(replacement["roomGeneration"].as_str().unwrap(), original);
    assert_eq!(created["roomGeneration"], replacement["roomGeneration"]);
    let rejected = p.ok(ops(&p, &r, &c.rahul, stale));
    assert_eq!(rejected["head"], 1);
    assert_eq!(rejected["rejected"].as_array().unwrap().len(), 3);
    for row in rejected["rejected"].as_array().unwrap() {
        assert_eq!(row["code"], "room_replaced");
    }
    let fresh = json!([{"op": "set", "id": "a", "value": 3, "ifSeq": 1, "roomGeneration": created["roomGeneration"]}]);
    assert_eq!(p.ok(ops(&p, &r, &c.rahul, fresh))["head"], 2);

    // project manager drops a project room
    let pr = project_room(&c, "drop");
    p.ok(ops(&p, &pr, &c.rahul, json!([{"op": "set", "id": "a", "value": 1}])));
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members": [{"userId": c.rahul_id, "role": "manager"}]})));
    assert_eq!(p.ok(p.delete(&pr, &c.rahul))["deleted"], true);

    // deleting the project removes its rooms
    p.ok(ops(&p, &pr, &c.rahul, json!([{"op": "set", "id": "a", "value": 1}])));
    p.ok(p.delete(&format!("/projects/{}", c.w.project), &c.w.op));
    assert_eq!(p.get(&pr, &c.w.op).0, 404);
}

#[test]
fn restore_ops_are_fenced_by_the_room_generation_even_when_the_backup_was_empty() {
    let p = start();
    let c = crew(&p);
    let r = room(&c, "recovery");
    let other = project_room(&c, "recovery");
    let before = p.ok(p.get(&r, &c.rahul))["roomGeneration"].clone();
    let unrelated = p.ok(p.get(&other, &c.rahul))["roomGeneration"].clone();
    assert!(before.is_string());
    // Backup before the first write. There are no rows, yet a manager can cancel a pending replay.
    assert_eq!(p.ok(p.delete(&r, &c.priya))["deleted"], false);
    let current = p.ok(p.get(&r, &c.rahul))["roomGeneration"].clone();
    assert_ne!(current, before);
    assert_eq!(p.ok(p.get(&other, &c.rahul))["roomGeneration"], unrelated);
    let a = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "restore", "restoreOp": "set", "id": "old", "value": 1, "ifSeq": 0, "roomGeneration": before},
        {"op": "restore", "restoreOp": "set", "id": "new", "value": 2, "ifSeq": 0, "roomGeneration": current},
    ])));
    assert_eq!(a["roomGeneration"], current);
    assert_eq!(a["rejected"], json!([{"i": 0, "code": "room_changed"}]));
    assert_eq!(receipts(&a["applied"]), json!([{"i": 1, "seq": 1}]));

    // A racing deletion and a new room with the same name and sequence must still reject old ops.
    assert_eq!(p.ok(p.delete(&r, &c.priya))["deleted"], true);
    let fresh = p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "new", "value": 3}])));
    assert_ne!(fresh["roomGeneration"], current);
    let b = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "restore", "restoreOp": "del", "id": "new", "ifSeq": 1, "roomGeneration": current},
        {"op": "restore", "restoreOp": "arr", "key": "order", "value": ["old"], "ifSeq": 0, "roomGeneration": current},
        {"op": "restore", "restoreOp": "set", "id": "old", "value": 1, "ifSeq": 0},
        {"op": "restore", "restoreOp": "set", "id": "new", "value": 4, "ifSeq": 0, "roomGeneration": fresh["roomGeneration"]},
        {"op": "set", "id": "stale", "value": "offline", "roomGeneration": current},
        {"op": "del", "id": "new", "ifSeq": 1, "roomGeneration": current},
    ])));
    assert_eq!(b["applied"], json!([]));
    for i in 0..3 {
        assert_eq!(b["rejected"][i]["code"], "room_changed");
    }
    assert_eq!(b["rejected"][3]["code"], "conflict");
    assert_eq!(b["rejected"][4]["code"], "room_replaced");
    assert_eq!(b["rejected"][5]["code"], "room_replaced");
    let doc = p.ok(p.get(&r, &c.rahul));
    assert_eq!(doc["head"], 1);
    assert_eq!(doc["entries"]["new"]["value"], 3);
    assert_eq!(doc["arrangement"], json!({}));
}

#[test]
fn restore_checks_the_exact_revision_even_for_tombstones_and_arrangements() {
    let p = start();
    let c = crew(&p);
    let r = room(&c, "replay-race");
    let snapshot = p.ok(ops(&p, &r, &c.rahul, json!([{"op": "arr", "key": "order", "value": ["first"]}])));
    let generation = &snapshot["roomGeneration"];
    // Another member creates and deletes a card, then arranges the room after the recovering client read it.
    p.ok(ops(&p, &r, &c.priya, json!([
        {"op": "set", "id": "card", "value": 1},
        {"op": "del", "id": "card"},
        {"op": "arr", "key": "order", "value": ["other"]},
    ])));
    let stale = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "restore", "restoreOp": "set", "id": "card", "value": 2, "ifSeq": 0, "roomGeneration": generation},
        {"op": "restore", "restoreOp": "arr", "key": "order", "value": ["card"], "ifSeq": 1, "roomGeneration": generation},
        {"op": "restore", "restoreOp": "arr", "key": "order", "value": null, "roomGeneration": generation},
    ])));
    assert_eq!(stale["applied"], json!([]));
    assert_eq!(stale["head"], 4);
    assert_eq!(stale["rejected"][0]["code"], "conflict");
    assert_eq!(stale["rejected"][0]["current"]["tomb"], true);
    assert_eq!(stale["rejected"][1]["code"], "conflict");
    assert_eq!(stale["rejected"][1]["current"]["value"], json!(["other"]));
    assert_eq!(stale["rejected"][2]["code"], "invalid");

    // A backup containing these exact revisions still allows later writes to be recovered.
    let matched = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op": "restore", "restoreOp": "set", "id": "card", "value": 2, "ifSeq": 3, "roomGeneration": generation},
        {"op": "restore", "restoreOp": "arr", "key": "order", "value": ["card"], "ifSeq": 4, "roomGeneration": generation},
    ])));
    assert_eq!(receipts(&matched["applied"]), json!([{"i": 0, "seq": 5}, {"i": 1, "seq": 6}]));
}

/// How many rooms the portal's file has for people of this workspace themselves.
fn kept_for(p: &TestPortal, scope: &str) -> i64 {
    let file = p._dir.as_ref().unwrap().path().join("portal.db");
    rusqlite::Connection::open(file).unwrap().query_row("SELECT COUNT(*) FROM collab_rooms WHERE instr(scope_id, ?1) = 1", [scope], |r| r.get(0)).unwrap()
}

/// What one person keeps for the other computers they sign in on: one place for each person, and no way to name another's.
#[test]
fn a_persons_own_room_is_theirs_alone_on_every_computer() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let own = format!("/orgs/{org}/collab/person/{}/local.pantry/own.pantry.t-items", c.w.eng);
    let (viewer, viewer_id) = add_viewer(&p, &c, "vera@acme.test");
    let events = format!("/orgs/{org}/events");
    let (his, hers) = (p.sse(&events, &c.rahul, None), p.sse(&events, &c.priya, None));
    assert_eq!(his.next_event(WAIT).unwrap().event, "ready");
    assert_eq!(hers.next_event(WAIT).unwrap().event, "ready");
    let audited = p.ok(p.get(&format!("/orgs/{org}/audit?limit=500"), &c.w.op))["audit"].as_array().unwrap().len();

    let made = p.ok(ops(&p, &own, &c.rahul, json!([{"op": "set", "id": "a", "value": {"name": "Rice"}}])));
    assert_eq!(made["head"], 1);
    // A second sign-in of the same person reads and changes the same room.
    let second = p.login("rahul@acme.test");
    let doc = p.ok(p.get(&own, &second));
    assert_eq!(doc["entries"]["a"]["value"], json!({"name": "Rice"}));
    assert_eq!(doc["capabilities"], json!({"canRead": true, "canWrite": true, "canArrange": true, "canManage": true}));
    assert_eq!(p.ok(ops(&p, &own, &second, json!([{"op": "set", "id": "a", "value": {"name": "Rice", "qty": 2}, "ifSeq": 1}])))["head"], 2);

    // Everybody else, whoever runs the workspace included, finds a room of their own at that address, and it is empty.
    for (who, token) in [("the operator", &c.w.op), ("the workspace admin", &c.priya), ("a viewer", &viewer)] {
        let doc = p.ok(p.get(&own, token));
        assert_eq!((doc["head"].as_i64(), doc["entries"].clone()), (Some(0), json!({})), "{who}");
    }
    assert_eq!(p.get(&own, &c.outsider).0, 404, "not in the workspace");
    // Someone who may only look at the team's rooms still keeps their own things, and deletes only those.
    assert_eq!(p.ok(ops(&p, &own, &viewer, json!([{"op": "set", "id": "a", "value": {"name": "Tea"}}])))["head"], 1);
    assert_eq!(p.ok(p.delete(&own, &c.priya))["deleted"], false);
    assert_eq!(p.ok(p.get(&own, &c.rahul))["entries"]["a"]["value"]["qty"], 2);
    // No other way in: by the scope as it is kept, by naming someone, or as a room of the workspace.
    for scope in [format!("workspace/{}~{}", c.w.eng, c.rahul_id), format!("person/{}~{}", c.w.eng, c.rahul_id), format!("person/{}", c.rahul_id)] {
        assert_eq!(p.get(&format!("/orgs/{org}/collab/{scope}/local.pantry/own.pantry.t-items"), &c.w.op).0, 404, "{scope}");
    }
    let team = p.ok(p.get(&format!("/orgs/{org}/collab/workspace/{}/local.pantry/own.pantry.t-items", c.w.eng), &c.w.op));
    assert_eq!(team["entries"], json!({}));
    // Its name says what it is, and a project has none.
    assert_eq!(p.get(&format!("/orgs/{org}/collab/person/{}/local.pantry/pantry.t-items", c.w.eng), &c.rahul).0, 400);
    assert_eq!(p.post(&format!("/orgs/{org}/collab/person/{}/local.pantry/main/presence", c.w.eng), &c.rahul, json!({"session": "s"})).0, 400);
    assert_eq!(p.get(&format!("/orgs/{org}/collab/person/{}/local.pantry/own.x", c.w.project), &c.rahul).0, 404);

    // His other computer hears that something changed, not what; nobody else hears anything, now or on a replay.
    p.ok(p.post(&format!("{own}/presence"), &c.rahul, json!({"session": "s_r"})));
    p.ok(p.post(&format!("/orgs/{org}/skills"), &c.w.op, json!({"name": "marker", "body": "b"})));
    let heard = his.collect_until("skill.published", WAIT).expect("his");
    let told: Vec<Value> = heard.iter().filter(|f| f.event == "collab.ops").map(|f| f.json()).collect();
    assert_eq!(told.len(), 2);
    for e in &told {
        assert_eq!(e["target"]["id"], "local.pantry/own.pantry.t-items");
        assert!(e["data"].get("ops").is_none(), "{e}");
    }
    assert!(!heard.iter().any(|f| f.event != "skill.published" && f.data.contains("Rice")));
    let others = hers.collect_until("skill.published", WAIT).expect("hers");
    assert_eq!(others.iter().map(|f| f.event.as_str()).collect::<Vec<_>>(), vec!["skill.published"]);
    for (token, many) in [(&c.priya, 0), (&c.w.op, 0), (&viewer, 1), (&c.rahul, 2)] {
        let replay = p.ok(p.get(&format!("{events}?since=0"), token));
        assert_eq!(replay["events"].as_array().unwrap().iter().filter(|e| e["type"] == "collab.ops").count(), many, "{token}");
    }
    assert_eq!(p.ok(p.get(&format!("/orgs/{org}/audit?limit=500"), &c.w.op))["audit"].as_array().unwrap().len(), audited + 1, "only the skill");

    // Taken away by whoever it belongs to, and with the person when they leave.
    assert_eq!(p.ok(p.delete(&own, &c.rahul))["deleted"], true);
    assert_eq!(p.ok(p.get(&own, &second))["entries"], json!({}));
    assert_eq!(p.ok(p.get(&own, &viewer))["head"], 1);
    p.ok(p.delete(&format!("/orgs/{org}/members/{viewer_id}"), &c.w.op));
    assert_eq!(kept_for(&p, &format!("{}~", c.w.eng)), 0);
    // And with the workspace.
    p.ok(ops(&p, &own, &c.priya, json!([{"op": "set", "id": "a", "value": 1}])));
    assert_eq!(kept_for(&p, &format!("{}~", c.w.eng)), 1);
    p.ok(p.delete(&format!("/workspaces/{}", c.w.eng), &c.w.op));
    assert_eq!(kept_for(&p, &format!("{}~", c.w.eng)), 0);
}

#[test]
fn ops_and_presence_reach_the_org_feed_for_people_who_can_see_the_scope() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let events = format!("/orgs/{org}/events");
    // the crew's joins are events too (ruling 20): the room's first op comes right after them
    let base = p.ok(p.get(&events, &c.priya))["cursor"].as_u64().unwrap();
    let inside = p.sse(&events, &c.priya, None);
    let outside = p.sse(&events, &c.outsider, None);
    let ready = inside.next_event(WAIT).unwrap();
    assert_eq!(ready.event, "ready");
    let feed_head = ready.json()["head"].as_u64().unwrap();
    assert_eq!(feed_head, base, "the live head is the polled cursor");
    assert_eq!(outside.next_event(WAIT).unwrap().event, "ready");
    let audit_before = p.ok(p.get(&format!("/orgs/{org}/audit?limit=500"), &c.w.op))["audit"].as_array().unwrap().len();

    let r = project_room(&c, "feed");
    p.ok(p.post(&format!("{r}/presence"), &c.rahul, json!({"session": "s_r", "id": "spoofed", "name": "Spoofed", "role": "owner", "cursor": {"x": 1, "y": 2}})));
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "card_7", "value": {"t": 1}}])));
    // too big to inline: the event only says that the room moved
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "big", "value": "y".repeat(9 * 1024)}])));
    // an org-wide marker everyone sees
    p.ok(p.post(&format!("/orgs/{org}/skills"), &c.w.op, json!({"name": "marker", "body": "b"})));

    let got = inside.collect_until("skill.published", WAIT).expect("events");
    let kinds: Vec<&str> = got.iter().map(|f| f.event.as_str()).collect();
    assert_eq!(kinds, vec!["collab.presence", "collab.ops", "collab.ops", "skill.published"]);
    let presence = got[0].json();
    assert_eq!(got[0].id, None, "presence has no place in the sequence");
    assert_eq!(presence["scope"], json!({"kind": "project", "projectId": c.w.project, "workspaceId": c.w.eng}));
    assert_eq!(presence["target"], json!({"kind": "collab", "id": format!("{APP}/feed")}));
    let peer = &presence["data"]["peer"];
    assert_eq!((peer["id"].as_str(), peer["name"].as_str(), peer["role"].as_str(), peer["session"].as_str()), (Some(c.rahul_id.as_str()), Some("rahul"), Some("member"), Some("s_r")));
    assert_eq!(peer["cursor"], json!({"x": 1, "y": 2}));

    let first = got[1].json();
    let seq = feed_head + 1;
    assert_eq!(got[1].id.as_deref(), Some(seq.to_string().as_str()));
    assert_eq!(first["seq"], seq);
    assert_eq!(first["actorId"], c.rahul_id);
    assert_eq!(first["scope"]["kind"], "project");
    assert_eq!((first["data"]["head"].as_i64(), first["data"]["session"].as_str()), (Some(1), Some("s_test")));
    assert_eq!(first["data"]["ops"], json!([{"op": "set", "id": "card_7", "value": {"t": 1}, "seq": 1, "by": c.rahul_id, "at": first["data"]["ops"][0]["at"]}]));
    let second = got[2].json();
    assert_eq!(second["data"]["head"], 2);
    assert!(second["data"].get("ops").is_none(), "large ops are fetched with ?since=");
    let delta = p.ok(p.get(&format!("{r}?since=1"), &c.priya));
    assert_eq!(delta["ops"][0]["id"], "big");
    assert!(delta["roomGeneration"].is_string());
    assert_eq!(first["data"]["roomGeneration"], delta["roomGeneration"]);
    assert_eq!(second["data"]["roomGeneration"], delta["roomGeneration"]);

    // someone outside the workspace gets only the marker
    let other = outside.collect_until("skill.published", WAIT).expect("marker");
    assert_eq!(other.iter().map(|f| f.event.as_str()).collect::<Vec<_>>(), vec!["skill.published"]);

    // poll: ops are replayable, presence is not; neither is audited
    let poll = p.ok(p.get(&format!("{events}?since={feed_head}"), &c.priya));
    let polled: Vec<&str> = poll["events"].as_array().unwrap().iter().map(|e| e["type"].as_str().unwrap()).collect();
    assert_eq!(polled, vec!["collab.ops", "collab.ops", "skill.published"]);
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit?limit=500"), &c.w.op));
    let rows = audit["audit"].as_array().unwrap();
    assert_eq!(rows.len(), audit_before + 1, "only the skill");
    assert!(rows.iter().all(|a| !a["action"].as_str().unwrap().starts_with("collab")));

    // a rejected-only request announces nothing
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "card_7", "value": 1, "ifSeq": 99}])));
    assert!(inside.collect_for(Duration::from_millis(300)).iter().all(|f| f.comment.is_some()));
}

#[test]
fn live_presence_is_relayed_within_the_presence_limit_and_never_stored() {
    let p = start();
    let c = crew(&p);
    let events = format!("/orgs/{}/events", c.w.org);
    let inside = p.sse(&events, &c.priya, None);
    assert_eq!(inside.next_event(WAIT).unwrap().event, "ready");
    let r = room(&c, "canvas");
    let presence = format!("{r}/presence");
    let drag = json!({"drag": {"ids": ["a:1", "a:2"], "dx": 12.5, "dy": -3}});
    p.ok(p.post(&presence, &c.rahul, json!({"session": "s_r", "cursor": {"x": 1, "y": 2}, "live": drag})));
    // null clears it: the peer goes out without `live`
    p.ok(p.post(&presence, &c.rahul, json!({"session": "s_r", "live": null})));
    p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "marker", "value": 1}])));

    let got = inside.collect_until("collab.ops", WAIT).expect("events");
    let peers: Vec<Value> = got.iter().filter(|f| f.event == "collab.presence").map(|f| f.json()["data"]["peer"].clone()).collect();
    assert_eq!(peers.len(), 2);
    assert_eq!((peers[0]["live"].clone(), peers[0]["cursor"].clone()), (drag, json!({"x": 1, "y": 2})));
    assert!(peers[1].get("live").is_none());

    // the 4 KB limit counts `live`; a non-object is refused
    let ids: Vec<String> = (0..400).map(|i| format!("usr_abc:{i}")).collect();
    let (status, v) = p.post(&presence, &c.rahul, json!({"session": "s_r", "live": {"drag": {"ids": ids, "dx": 1, "dy": 1}}}));
    assert_eq!((status, v["error"]["detail"]["code"].as_str()), (413, Some("collab_too_large")));
    assert_eq!(p.post(&presence, &c.rahul, json!({"session": "s_r", "live": [1, 2]})).0, 400);
    // nothing of it is in the room
    let doc = p.ok(p.get(&r, &c.rahul));
    assert_eq!((doc["head"].as_i64(), doc["entries"].as_object().map(|e| e.len())), (Some(1), Some(1)));
}

/// Who is here: somebody who comes in is told at once who was heard already, as far as they may see it.
#[test]
fn a_new_stream_is_told_who_is_here_and_only_that() {
    let p = start();
    let c = crew(&p);
    let events = format!("/orgs/{}/events", c.w.org);
    // His own window listens: a portal relays, and remembers, only while somebody does.
    let his = p.sse(&events, &c.rahul, None);
    assert_eq!(his.next_event(WAIT).unwrap().event, "ready");
    let people = |scope: &str, id: &str| format!("/orgs/{}/collab/{scope}/{id}/core/people/presence", c.w.org);
    p.ok(p.post(&people("project", &c.w.project), &c.rahul, json!({"session": "s_r", "live": {"v": 1}})));
    p.ok(p.post(&people("workspace", &c.w.eng), &c.rahul, json!({"session": "s_gone"})));
    p.ok(p.post(&people("workspace", &c.w.eng), &c.rahul, json!({"session": "s_gone", "bye": true})));
    p.ok(p.post(&people("workspace", &c.w.eng), &c.priya, json!({"session": "s_p"})));
    p.ok(p.post(&format!("{}/presence", room(&c, "canvas")), &c.rahul, json!({"session": "s_r"})));
    let told = |token: &str, since: Option<&str>| -> Vec<Value> {
        let stream = p.sse(&events, token, since);
        stream.collect_for(Duration::from_millis(400)).iter().filter(|f| f.event == "collab.presence").map(|f| f.json()).collect()
    };
    for since in [None, Some("0")] {
        let got = told(&c.priya, since);
        assert_eq!(got.len(), 1, "one teammate's one window, not one's own, not one that left, not an app's room: {got:?}");
        assert_eq!((got[0]["actorId"].as_str(), got[0]["target"]["id"].as_str()), (Some(c.rahul_id.as_str()), Some("core/people")));
        assert_eq!((got[0]["data"]["peer"]["name"].as_str(), &got[0]["data"]["peer"]["live"]), (Some("rahul"), &json!({"v": 1})));
        assert_eq!(got[0]["scope"]["projectId"], c.w.project);
        assert!((0..30_000).contains(&got[0]["data"]["ago"].as_i64().unwrap()));
    }
    assert_eq!(told(&c.outsider, None), Vec::<Value>::new());
}

/// Two fixture members on this real Portal; the rendered Notes author uses the SDK's normal catch-up reads.
#[test]
#[ignore = "requires offline Notes JS test dependencies"]
fn rendered_notes_keeps_deleted_section_private_until_explicit_restore() {
    rendered_notes_fixture("MINI_P31_DELETION_FIXTURE", "P31 real Portal");
}

#[test]
#[ignore = "requires offline Notes JS test dependencies"]
fn rendered_notes_keeps_delayed_conflict_private() {
    rendered_notes_fixture("MINI_P163_SAVE_FIXTURE", "P163 real Portal");
}

#[test]
#[ignore = "requires offline Notes JS test dependencies"]
fn rendered_notes_rechecks_shared_section_before_delete() {
    rendered_notes_fixture("MINI_P183_DELETE_FIXTURE", "P183 real Portal");
}

#[test]
#[ignore = "requires a pinned provider-disabled Host, a Browser package and offline JS dependencies"]
fn rendered_browser_recovers_walkthrough_share_after_restart() {
    let p = start();
    let w = world(&p);
    let join = |role: &str, name: &str| {
        let email = format!("{role}-p120@fixture.test");
        let invite = p.ok(p.post(&format!("/orgs/{}/invites", w.org), &w.op,
            json!({"email":email,"role":"member","workspaceIds":[&w.eng]})));
        let (token, user) = p.register(&email, name, invite["token"].as_str());
        let id = user["user"]["id"].as_str().unwrap().to_owned();
        p.ok(p.post(&format!("/projects/{}/members", w.project), &w.op, json!({"userId":id,"role":"member"})));
        (token, id)
    };
    let (_, guide) = join("guide", "Guide");
    let (guest_token, guest) = join("guest", "Guest");
    let mut command = std::process::Command::new("corepack");
    for (target, source) in [("MINI_P120_HOST", "MINI_P184_HOST"), ("MINI_P120_HOST_SHA256", "MINI_P184_HOST_SHA256"),
        ("MINI_P120_APP", "MINI_P184_APP"), ("MINI_P120_APP_SHA256", "MINI_P184_APP_SHA256")] {
        command.env(target, std::env::var_os(source).unwrap_or_else(|| panic!("missing {source}")));
    }
    let status = command
        .args(["pnpm", "--filter", "@mini-app/browser", "exec", "vitest", "run", "src/ui/Walkthrough.test.tsx",
            "-t", "reopens the installed Browser profiles"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P120_PORTAL", p.base.strip_suffix("/portal/v1").unwrap())
        .env("MINI_P120_ORG", &w.org).env("MINI_P120_WORKSPACE", &w.eng).env("MINI_P120_PROJECT", &w.project)
        .env("MINI_P120_PRESENTER", guide).env("MINI_P120_FOLLOWER", guest)
        .env("MINI_P120_FOLLOWER_EVENTS_TOKEN", guest_token)
        .env("MINI_P120_REQUIRE_FENCED_SHARE", "1").env("MINI_P120_REQUIRE_FENCED_END", "1")
        .env("MINI_P184_REQUIRE_RECEIPT_RESTART", "1")
        .status().unwrap();
    assert!(status.success(), "installed Browser share recovery rehearsal failed");
}

fn rendered_notes_fixture(fixture_env: &str, filter: &str) {
    let p = start();
    let c = crew(&p);
    let room = project_room(&c, "notes.brief").replace(APP, "dev.mini.notes");
    let id = "sec_fixture_goal";
    p.ok(ops(&p, &room, &c.rahul, json!([
        {"op":"set", "id":id, "value":{"id":id,"heading":"Goal","body":"Original shared goal."}},
        {"op":"set", "id":"sec_fixture_risks", "value":{"id":"sec_fixture_risks","heading":"Risks","body":"None yet."}}
    ])));
    let f = json!({"base":p.base,"org":c.w.org,"workspace":c.w.eng,"project":c.w.project,
        "author":c.rahul,"authorId":c.rahul_id,"teammate":c.priya,"sectionId":id});
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/notes", "exec", "vitest", "run",
            "test/brief.ui.test.tsx", "-t", filter])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env(fixture_env, f.to_string())
        .status().unwrap();
    assert!(status.success(), "rendered Notes fixture failed: {filter}");
}

#[test]
#[ignore = "requires an exact provider-disabled packaged Canvas fixture"]
fn packaged_canvas_feedback_drafts_survive_host_restart() {
    let p = start();
    let c = crew(&p);
    for name in ["MINI_P81_HOST", "MINI_P81_HOST_SHA256", "MINI_P81_APP_SHA256"] {
        assert!(std::env::var_os(name).is_some(), "missing {name}");
    }
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/canvas", "exec", "vitest", "run", "test/collab.ui.test.tsx",
            "-t", "recovers private feedback drafts across a packaged Canvas host restart"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P81_PACKAGED_PORTAL", &p.base)
        .env("MINI_P81_ORG", &c.w.org)
        .env("MINI_P81_WORKSPACE", &c.w.eng)
        .env("MINI_P81_SENDER_ID", &c.rahul_id)
        .env("MINI_P81_RECIPIENT_ID", p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap())
        .status().unwrap();
    assert!(status.success(), "{status}");
}

#[test]
#[ignore = "requires an exact provider-disabled packaged Canvas fixture"]
fn packaged_canvas_workshop_respects_voting_stage_after_restart() {
    for voting in ["open", "closed", "in transit", "replaced"] {
        verify_packaged_canvas_workshop_stage(voting);
    }
}

#[test]
#[ignore = "requires pinned installed Canvas host and package fixtures"]
fn packaged_canvas_workshop_recovers_published_tasks_after_restart() {
    verify_packaged_canvas_workshop_stage("publication");
}

#[test]
#[ignore = "requires reusable pinned Canvas host and package fixtures"]
fn packaged_canvas_workshop_confirms_pending_vote_totals() {
    verify_packaged_canvas_workshop_stage("open");
}

fn verify_packaged_canvas_workshop_stage(voting: &str) {
    let p = start();
    let c = crew(&p);
    for name in ["MINI_P44_HOST", "MINI_P44_HOST_SHA256", "MINI_P44_APP_SHA256"] {
        assert!(std::env::var_os(name).is_some(), "missing {name}");
    }
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/canvas", "exec", "vitest", "run", "test/workshop.ui.test.tsx",
            "-t", &format!("recovers a workshop after a host restart: {voting}")])
        .current_dir(std::env::current_dir().unwrap().join("../.."))
        .env("MINI_P44_PACKAGED_PORTAL", &p.base)
        .env("MINI_P44_ORG", &c.w.org)
        .env("MINI_P44_WORKSPACE", &c.w.eng)
        .env("MINI_P44_AUTHOR", &c.rahul_id)
        .env("MINI_P44_FACILITATOR", p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap())
        .status().unwrap();
    assert!(status.success(), "{status}");
}

#[test]
fn walkthrough_steps_follow_the_presenters_guest_list_on_every_read() {
    let p = start();
    let c = crew(&p);
    let id = p.ok(p.get("/me", &c.priya))["user"]["id"].clone();
    let events = format!("/orgs/{}/events", c.w.org);
    for path in [room(&c, "walkthrough-people"), project_room(&c, "walkthrough-people")] {
        let r = path.replace(APP, "dev.mini.browser");
        let access = |guests: Value| json!({"op":"set","id":"access","value":{"guests":guests}});
        let invite = access(json!([{"id":id,"name":"Priya"}]));
        let step = |n: i64| json!({"op":"set","id":"step","value":{"seq":n,"url":"https://example.test/private","title":"Private","highlight":"members-only","at":n}});
        let feed = p.sse(&events, &c.priya, None);
        assert_eq!(feed.next_event(WAIT).unwrap().event, "ready");
        p.ok(ops(&p, &r, &c.rahul, json!([
            {"op":"set","id":"meta","value":{"title":"Review","started":1}}, access(json!([])), step(1)
        ])));
        let notice = feed.next_event(WAIT).unwrap().json();
        assert_eq!(notice["data"]["head"], 3);
        assert!(!notice.to_string().contains("members-only"));
        assert!(p.ok(p.get(&r, &c.priya))["entries"].get("step").is_none());
        p.ok(ops(&p, &r, &c.rahul, json!([invite])));
        assert_eq!(p.ok(p.get(&format!("{r}?since=3"), &c.priya))["entries"]["step"]["value"]["seq"], 1);
        p.ok(ops(&p, &r, &c.rahul, json!([access(json!([])), step(2)])));
        let removed = p.ok(p.get(&format!("{r}?since=4"), &c.priya));
        assert_eq!(removed["head"], 6);
        assert!(!removed.to_string().contains("members-only"));
        assert_eq!(ops(&p, &r, &c.priya, json!([invite])).0, 403);
        p.ok(ops(&p, &r, &c.rahul, json!([invite])));
        assert_eq!(p.ok(p.get(&r, &c.priya))["entries"]["step"]["value"]["seq"], 2);
    }
}

#[test]
fn walkthrough_end_checks_the_original_presenter_instance_and_head_atomically() {
    let p = start();
    let c = crew(&p);
    let r = project_room(&c, "walkthrough-review").replace(APP, "dev.mini.browser");
    let end = format!("{r}/walkthrough-end");
    let first = p.get(&r, &c.rahul);
    let epoch = first.1["walkthroughEpoch"].as_i64().unwrap();
    let ending = |token: &str, head: i64, started: i64, session: &str| {
        p.post(&end, token, json!({"expectedEpoch": epoch, "expectedHead": head, "started": started, "session": session}))
    };
    assert_eq!(ending(&c.rahul, 1, 12, "not-created").0, 409);
    assert_eq!(p.ok(p.get(&r, &c.rahul))["head"], 0);
    let room = p.ok(ops(&p, &r, &c.rahul, json!([
        {"op":"set", "id":"meta", "value":{"title":"Review","started":12}},
        {"op":"set", "id":"access", "value":{"guests":[]}},
        {"op":"set", "id":"step", "value":{"seq":1,"url":"https://example.test/initial","title":"Initial","at":13}}
    ])));
    assert_eq!(room["head"], 3);
    assert_eq!(ending(&c.priya, 3, 12, "other-user").0, 403);
    assert_eq!(ending(&c.rahul, 3, 13, "wrong-instance").0, 409);
    assert_eq!(p.post(&end, &c.rahul, json!({"expectedEpoch": epoch - 1, "expectedHead": 3, "started":12})).0, 409);
    let next = p.ok(ops(&p, &r, &c.rahul, json!([{
        "op":"set", "id":"step", "value":{"seq":2,"url":"https://example.test/latest","title":"Latest","at":14}
    }])));
    assert_eq!(next["head"], 4);
    assert_eq!(ending(&c.rahul, 3, 12, "old-window").0, 409);
    let before = p.ok(p.get(&r, &c.priya));
    assert!(before["entries"]["meta"]["value"].get("ended").is_none());
    let second = p.ok(p.call("POST", "/auth/login", None,
        Some(json!({"email":"rahul@acme.test","password":"correct horse"}))))["token"].as_str().unwrap().to_owned();
    assert_ne!(c.rahul, second);

    let start_together = std::sync::Barrier::new(2);
    let (first, second) = std::thread::scope(|s| {
        let first = s.spawn(|| { start_together.wait(); ending(&c.rahul, 4, 12, "presenter-one") });
        start_together.wait();
        let second = ending(&second, 4, 12, "presenter-two");
        (first.join().unwrap(), second)
    });
    let (accepted, stale) = if first.0 == 200 { (first, second) } else { (second, first) };
    assert_eq!(accepted.0, 200);
    assert_eq!(receipts(&accepted.1["applied"]), json!([{"i":0,"seq":5}]));
    assert_eq!(stale.0, 409);
    assert_eq!(ending(&c.rahul, 5, 12, "later-window").0, 409);
    let after = p.ok(p.get(&r, &c.priya));
    assert_eq!(after["head"], 5);
    assert_eq!(after["entries"]["meta"]["value"]["started"], 12);
    assert!(after["entries"]["meta"]["value"]["ended"].as_i64().is_some_and(|t| t >= 12));
    assert_eq!(after["entries"]["access"], before["entries"]["access"]);
    assert_eq!(after["entries"]["step"], before["entries"]["step"]);
}

#[test]
fn walkthrough_end_requires_a_fresh_portal_run_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let r = project_room(&c, "walkthrough-restart").replace(APP, "dev.mini.browser");
    let end = format!("{r}/walkthrough-end");
    p.ok(ops(&p, &r, &c.rahul, json!([{"op":"set","id":"meta","value":{"title":"Review","started":12}}])));
    let original = p.ok(p.get(&r, &c.rahul));
    let submitted = |epoch: &Value| json!({"expectedEpoch": epoch, "expectedHead":1,"started":12});
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let reopened = p.ok(p.get(&r, &c.rahul));
    assert_ne!(reopened["walkthroughEpoch"], original["walkthroughEpoch"]);
    assert_eq!(reopened["head"], original["head"]);
    assert_eq!(reopened["entries"], original["entries"]);
    assert_eq!(p.post(&end, &c.rahul, submitted(&original["walkthroughEpoch"])).0, 409);
    assert_eq!(p.ok(p.get(&r, &c.priya))["entries"], reopened["entries"]);
    let accepted = p.ok(p.post(&end, &c.rahul, submitted(&reopened["walkthroughEpoch"])));
    assert_eq!(receipts(&accepted["applied"]), json!([{"i":0,"seq":2}]));
}

#[test]
fn walkthrough_share_receipt_is_exact_private_and_restart_safe() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let room = project_room(&c, "walkthrough-share-receipts").replace(APP, "dev.mini.browser");
    let action = format!("{room}/walkthrough-share");
    let receipt_path = |id: &str| format!("{room}/walkthrough-share-receipt?operationId={id}");
    let probe = format!("{room}/walkthrough-share-receipt?probe=1");
    let original_id = "test-walkthrough-first";
    let later_id = "test-walkthrough-later";
    let missing = "test-walkthrough-missing";
    p.ok(ops(&p, &room, &c.rahul, json!([
        {"op":"set","id":"meta","value":{"title":"Review","started":12}},
        {"op":"set","id":"access","value":{"guests":[]}},
    ])));
    let snapshot = tempfile::tempdir().unwrap();
    rusqlite::Connection::open(dir.path().join("portal.db")).unwrap()
        .execute("VACUUM INTO ?1", [snapshot.path().join("portal.db").to_str().unwrap()]).unwrap();
    let before = p.ok(p.get(&room, &c.rahul));
    let epoch = before["walkthroughEpoch"].as_i64().unwrap();
    let share = |head: i64, id: &str, url: &str| json!({"expectedEpoch":epoch,"expectedHead":head,
        "started":12,"url":url,"title":"Page text is not a receipt","highlight":"Selection is not a receipt","operationId":id});
    assert_eq!(p.get(&receipt_path(original_id), &c.rahul).0, 404);
    assert_eq!(p.ok(p.get(&probe, &c.rahul)), json!({"walkthroughShareReceiptVersion":1,"started":12,"expectedEpoch":epoch,"head":2}));
    assert_eq!(p.get(&probe, &c.priya).0, 404);
    assert_eq!(p.get(&format!("{probe}&operationId={original_id}"), &c.rahul).0, 400);
    assert_eq!(p.get(&probe.replace("probe=1", "probe=2"), &c.rahul).0, 400);
    assert_eq!(p.ok(p.get(&room, &c.priya))["head"], 2);
    let first = p.ok(p.post(&action, &c.rahul, share(2, original_id, "https://example.test/first")));
    let second_token = p.ok(p.call("POST", "/auth/login", None,
        Some(json!({"email":"rahul@acme.test","password":"correct horse"}))))["token"].as_str().unwrap().to_owned();
    assert_ne!(c.rahul, second_token);
    // The same presenter in a second window cannot publish again under the first operation.
    assert_eq!(p.post(&action, &second_token, share(3, original_id, "https://example.test/other")).0, 409);
    assert_eq!(p.post(&action, &second_token, share(2, missing, "https://example.test/stale")).0, 409);
    let last = p.ok(p.post(&action, &second_token, share(3, later_id, "https://example.test/later")));
    assert_eq!(last["stepSeq"], 2);
    let exact = p.ok(p.get(&receipt_path(original_id), &c.rahul));
    assert_eq!(first["shareReceipt"], exact);
    assert_eq!(exact, json!({"operationId":original_id,"started":12,"expectedEpoch":epoch,
        "head":3,"stepSeq":1,"expiresAt":exact["expiresAt"]}));
    assert!(exact["expiresAt"].as_i64().is_some_and(|n| n > 0));
    assert_eq!(p.get(&receipt_path(original_id), &c.priya).0, 404);
    assert_eq!(p.get(&receipt_path(missing), &c.rahul).0, 404);
    let peer = p.ok(p.get(&room, &c.priya));
    assert_eq!(peer["head"], 4);
    assert!(peer["entries"].get("step").is_none());
    assert_eq!(p.ok(p.get(&room, &c.rahul))["entries"]["step"]["value"]["url"], "https://example.test/later");
    assert!(!peer.to_string().contains(original_id));
    drop(p);

    let p = start_at(dir.path(), false, vec![]);
    let reopened = p.ok(p.get(&room, &c.rahul));
    assert_ne!(reopened["walkthroughEpoch"], epoch);
    assert_eq!(p.ok(p.get(&receipt_path(original_id), &c.rahul)), exact);
    assert_eq!(p.ok(p.get(&receipt_path(later_id), &c.rahul))["stepSeq"], 2);
    assert_eq!(p.ok(p.get(&probe, &c.rahul)), json!({"walkthroughShareReceiptVersion":1,"started":12,
        "expectedEpoch":reopened["walkthroughEpoch"],"head":4}));
    assert_eq!(p.ok(p.get(&room, &c.priya))["head"], 4);
    // Only the exact historical acknowledgement expires; checking it does not touch the room.
    rusqlite::Connection::open(dir.path().join("portal.db")).unwrap()
        .execute("UPDATE walkthrough_share_receipts SET expires_at = 0 WHERE operation_id = ?1", [original_id]).unwrap();
    assert_eq!(p.get(&receipt_path(original_id), &c.rahul).0, 404);
    assert_eq!(p.ok(p.get(&receipt_path(later_id), &c.rahul))["stepSeq"], 2);
    assert_eq!(p.ok(p.get(&room, &c.priya))["head"], 4);
    p.ok(ops(&p, &room, &c.rahul, json!([
        {"op":"set","id":"meta","value":{"title":"Replacement","started":42}},
    ])));
    assert_eq!(p.get(&receipt_path(later_id), &c.rahul).0, 404);

    // A restored copy taken before the share cannot claim the operation or publish anything.
    let end = format!("{room}/walkthrough-end");
    p.ok(p.post(&end, &c.rahul, json!({"expectedEpoch":reopened["walkthroughEpoch"],"expectedHead":5,"started":42})));
    assert_eq!(p.get(&probe, &c.rahul).0, 404);

    let restored = start_at(snapshot.path(), false, vec![]);
    assert_eq!(restored.get(&receipt_path(original_id), &c.rahul).0, 404);
    assert_eq!(restored.get(&receipt_path(later_id), &c.rahul).0, 404);
    let before_share = restored.ok(restored.get(&room, &c.priya));
    assert_eq!(before_share["head"], 2);
    assert!(before_share["entries"].get("step").is_none());
}

#[test]
fn walkthrough_share_fences_competing_windows_and_numbers_only_confirmed_steps() {
    let p = start();
    let c = crew(&p);
    let room = project_room(&c, "walkthrough-sharing").replace(APP, "dev.mini.browser");
    let action = format!("{room}/walkthrough-share");
    let end = format!("{room}/walkthrough-end");
    let seeded = p.ok(ops(&p, &room, &c.rahul, json!([
        {"op":"set","id":"meta","value":{"title":"Review","started":12}},
        {"op":"set","id":"access","value":{"guests":[]}},
    ])));
    assert_eq!(seeded["head"], 2);
    let read = p.ok(p.get(&room, &c.priya));
    let epoch = read["walkthroughEpoch"].as_i64().unwrap();
    let payload = |head: i64, url: &str| json!({"expectedEpoch":epoch,"expectedHead":head,"started":12,
        "url":url,"title":"Reviewed page","highlight":"One selection"});
    let first = p.post(&action, &c.rahul, payload(2, "https://example.test/first"));
    let accepted = p.ok(first);
    assert_eq!(accepted["stepSeq"], 1);
    assert_eq!(receipts(&accepted["applied"]), json!([{"i":0,"seq":3}]));
    assert_eq!(p.post(&action, &c.priya, payload(3, "https://example.test/forbidden")).0, 403);
    assert_eq!(p.post(&action, &c.rahul, payload(2, "https://example.test/stale")).0, 409);
    for url in [
        "file:///tmp/private", "https://name:pass@example.test/", "https://example.test/?%61ccess_token=opaque",
        "https://example.test/#x=hello&%73ession=opaque",
    ] {
        assert_eq!(p.post(&action, &c.rahul, payload(3, url)).0, 400);
    }
    let too_long = json!({"expectedEpoch":epoch,"expectedHead":3,"started":12,
        "url":"https://example.test/page","title":"🚀".repeat(101)});
    assert_eq!(p.post(&action, &c.rahul, too_long).0, 400);
    let second_token = p.ok(p.call("POST", "/auth/login", None,
        Some(json!({"email":"rahul@acme.test","password":"correct horse"}))))["token"].as_str().unwrap().to_owned();
    assert_ne!(c.rahul, second_token);

    // Same presenter, two independent windows holding the same reviewed room revision.
    let together = std::sync::Barrier::new(2);
    let (left, right) = std::thread::scope(|s| {
        let left = s.spawn(|| { together.wait(); p.post(&action, &c.rahul, payload(3, "https://example.test/left")) });
        together.wait();
        let right = p.post(&action, &second_token, payload(3, "https://example.test/right"));
        (left.join().unwrap(), right)
    });
    let (accepted, refused, url) = if left.0 == 200 { (left, right, "https://example.test/left") }
        else { (right, left, "https://example.test/right") };
    assert_eq!((accepted.0, accepted.1["stepSeq"].as_i64(), refused.0), (200, Some(2), 409));
    assert_eq!(receipts(&accepted.1["applied"]), json!([{"i":0,"seq":4}]));
    let after = p.ok(p.get(&room, &c.rahul));
    assert_eq!(after["entries"]["step"]["value"]["url"], url);
    assert_eq!(after["entries"]["step"]["value"]["seq"], 2);
    assert_eq!(after["entries"]["access"], read["entries"]["access"]);
    p.ok(p.post(&end, &c.rahul, json!({"expectedEpoch":epoch,"expectedHead":4,"started":12})));
    assert_eq!(p.post(&action, &c.rahul, payload(5, "https://example.test/late")).0, 409);
    let ended = p.ok(p.get(&room, &c.rahul));
    assert_eq!(ended["head"], 5);
    assert_eq!(ended["entries"]["step"], after["entries"]["step"]);
}

#[test]
fn walkthrough_remove_guest_targets_the_exact_id_and_rejects_stale_review() {
    let p = start();
    let c = crew(&p);
    let room = project_room(&c, "walkthrough-guests").replace(APP, "dev.mini.browser");
    let guest_one = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let (_, guest_two) = p.join(&c.w.op, &c.w.org, "sam-other@acme.test", "member", &[&c.w.eng]);
    let action = format!("{room}/walkthrough-remove-guest");
    let end = format!("{room}/walkthrough-end");
    let seeded = p.ok(ops(&p, &room, &c.rahul, json!([
        {"op":"set","id":"meta","value":{"title":"Review","started":12}},
        {"op":"set","id":"access","value":{"guests":[{"id":guest_one,"name":"Sam"},{"id":guest_two,"name":"Sam"}]}},
        {"op":"set","id":"step","value":{"seq":1,"url":"https://example.test/retained","title":"Retained","at":13}},
    ])));
    assert_eq!(seeded["head"], 3);
    let before = p.ok(p.get(&room, &c.priya));
    let epoch = before["walkthroughEpoch"].as_i64().unwrap();
    let payload = |head: i64, guest: &str| json!({"expectedEpoch":epoch,"expectedHead":head,"started":12,"guestId":guest});
    assert_eq!(p.post(&action, &c.priya, payload(3, &guest_one)).0, 403);
    assert_eq!(p.post(&action, &c.rahul, payload(3, "Sam")).0, 409);
    let accepted = p.ok(p.post(&action, &c.rahul, payload(3, &guest_one)));
    assert_eq!(before["walkthroughRemoveGuest"], true);
    assert_eq!(receipts(&accepted["applied"]), json!([{"i":0,"seq":4}]));
    assert_eq!(p.post(&action, &c.rahul, payload(3, &guest_two)).0, 409);
    assert_eq!(p.post(&action, &c.rahul, payload(4, &guest_one)).0, 409);
    let after = p.ok(p.get(&room, &c.priya));
    assert_eq!(after["head"], 4);
    assert_eq!(after["entries"]["access"]["value"]["guests"], json!([{"id":guest_two,"name":"Sam"}]));
    assert!(after["entries"].get("step").is_none());
    assert_eq!(p.ok(p.get(&room, &c.rahul))["entries"]["step"], before["entries"]["step"]);
    assert_eq!(after["entries"]["meta"], before["entries"]["meta"]);
    p.ok(p.post(&end, &c.rahul, json!({"expectedEpoch":epoch,"expectedHead":4,"started":12})));
    assert_eq!(p.post(&action, &c.rahul, payload(5, &guest_two)).0, 409);
    assert_eq!(p.ok(p.get(&room, &c.priya))["entries"]["access"], after["entries"]["access"]);
}

#[test]
fn walkthrough_invite_search_and_write_are_scoped_to_the_exact_eligible_teammate() {
    let p = start();
    let c = crew(&p);
    let room = project_room(&c, "walkthrough-invites").replace(APP, "dev.mini.browser");
    let candidates = format!("{room}/walkthrough-invite-candidates");
    let action = format!("{room}/walkthrough-invite");
    let existing = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let outside = p.ok(p.get("/me", &c.outsider))["user"]["id"].as_str().unwrap().to_owned();
    let sam = |email: &str, workspace: &str| {
        let invitation = p.ok(p.post(&format!("/orgs/{}/invites", c.w.org), &c.w.op,
            json!({"email":email,"role":"member","workspaceIds":[workspace]})));
        let (_, registered) = p.register(email, "Sam", invitation["token"].as_str());
        registered["user"]["id"].as_str().unwrap().to_owned()
    };
    let one = sam("walkthrough-sam-one@acme.test", &c.w.eng);
    let two = sam("walkthrough-sam-two@acme.test", &c.w.eng);
    let other_workspace = sam("walkthrough-sam-three@acme.test", &c.w.support);
    p.ok(ops(&p, &room, &c.rahul, json!([
        {"op":"set","id":"meta","value":{"title":"Review","started":12}},
        {"op":"set","id":"access","value":{"guests":[{"id":existing,"name":"Priya"}]}},
        {"op":"set","id":"step","value":{"seq":1,"url":"https://example.test/retained","title":"Retained","at":13}},
    ])));
    let before = p.ok(p.get(&room, &c.priya));
    let epoch = before["walkthroughEpoch"].as_i64().unwrap();
    let lookup = |head, query: &str| json!({"expectedEpoch":epoch,"expectedHead":head,"started":12,"query":query});
    let invite = |head, guest: &str| json!({"expectedEpoch":epoch,"expectedHead":head,"started":12,"guestId":guest});
    let found = p.ok(p.post(&candidates, &c.rahul, lookup(3, "Sam")));
    assert_eq!(before["walkthroughInviteGuest"], true);
    let mut ids: Vec<_> = found["candidates"].as_array().unwrap().iter().map(|row| {
        assert_eq!(row.as_object().unwrap().len(), 2);
        assert_eq!(row["name"], "Sam");
        row["id"].as_str().unwrap()
    }).collect();
    ids.sort_unstable();
    let mut expected = [one.as_str(), two.as_str()];
    expected.sort_unstable();
    assert_eq!(ids, expected);
    assert_eq!(p.post(&candidates, &c.priya, lookup(3, "Sam")).0, 403);
    assert_eq!(p.post(&candidates, &c.rahul, lookup(2, "Sam")).0, 409);
    assert_eq!(p.post(&action, &c.rahul, invite(3, &outside)).0, 404);
    assert_eq!(p.post(&action, &c.rahul, invite(3, &other_workspace)).0, 404);
    assert_eq!(p.ok(p.get(&room, &c.rahul))["entries"], before["entries"]);

    let accepted = p.ok(p.post(&action, &c.rahul, invite(3, &two)));
    assert_eq!(receipts(&accepted["applied"]), json!([{"i":0,"seq":4}]));
    assert_eq!(p.post(&action, &c.rahul, invite(3, &one)).0, 409);
    assert_eq!(p.post(&action, &c.rahul, invite(4, &two)).0, 409);
    let after = p.ok(p.get(&room, &c.priya));
    assert_eq!(after["entries"]["access"]["value"]["guests"], json!([{"id":existing,"name":"Priya"},{"id":two,"name":"Sam"}]));
    assert_eq!(after["entries"]["step"], before["entries"]["step"]);
    assert_eq!(after["entries"]["meta"], before["entries"]["meta"]);
    assert_eq!(p.ok(p.post(&candidates, &c.rahul, lookup(4, "Sam")))["candidates"], json!([{"id":one,"name":"Sam"}]));
    p.ok(p.post(&format!("{room}/walkthrough-end"), &c.rahul, json!({"expectedEpoch":epoch,"expectedHead":4,"started":12})));
    assert_eq!(p.post(&action, &c.rahul, invite(5, &one)).0, 409);
}

#[test]
fn saved_walkthrough_presence_is_ephemeral_and_fenced_to_the_original_presenter() {
    let p = start();
    let c = crew(&p);
    let r = project_room(&c, "walkthrough-presence").replace(APP, "dev.mini.browser");
    let action = format!("{r}/walkthrough-presence");
    p.ok(ops(&p, &r, &c.rahul, json!([
        {"op":"set","id":"meta","value":{"title":"Review","started":12}},
        {"op":"set","id":"access","value":{"guests":[]}},
        {"op":"set","id":"step","value":{"seq":1,"url":"https://example.test/unchanged","title":"Existing page"}},
    ])));
    let before = p.ok(p.get(&r, &c.priya));
    let epoch = before["walkthroughEpoch"].as_i64().unwrap();
    assert_eq!(before["walkthroughPresence"], true);
    let beat = |head, started, epoch, bye| json!({"expectedEpoch":epoch,"expectedHead":head,
        "started":started,"session":"s_saved_presenter","bye":bye});
    let stream = p.sse(&format!("/orgs/{}/events", c.w.org), &c.priya, None);
    assert_eq!(stream.next_event(WAIT).unwrap().event, "ready");
    let here = p.post(&action, &c.rahul, beat(3, 12, epoch, false));
    assert_eq!(here.0, 200, "the original presenter can explicitly announce presence for the checked presentation");
    assert_eq!(here.1, json!({"ok":true}));
    let first = stream.collect_until("collab.presence", WAIT).unwrap().pop().unwrap();
    assert!(first.id.is_none());
    let data = first.json()["data"].clone();
    let presenter = p.ok(p.get("/me", &c.rahul))["user"]["id"].clone();
    assert_eq!(data["peer"]["id"], presenter);
    assert_eq!(data["session"], "s_saved_presenter");
    for absent in ["live","cursor","selection","url","title","started"] {
        assert!(data["peer"].get(absent).is_none());
    }
    assert_eq!(p.post(&action, &c.priya, beat(3, 12, epoch, false)).0, 403);
    assert_eq!(p.post(&action, &c.rahul, beat(2, 12, epoch, false)).0, 409);
    assert_eq!(p.post(&action, &c.rahul, beat(3, 13, epoch, false)).0, 409);
    assert_eq!(p.post(&action, &c.rahul, beat(3, 12, -1, false)).0, 409);
    assert_eq!(p.post(&action.replace("dev.mini.browser", APP), &c.rahul, beat(3, 12, epoch, false)).0, 404);
    let mut with_data = beat(3, 12, epoch, false);
    with_data["live"] = json!({"content":"fixture"});
    assert_eq!(p.post(&action, &c.rahul, with_data).0, 400);
    p.ok(p.post(&action, &c.rahul, beat(3, 12, epoch, true)));
    let left = stream.collect_until("collab.presence", WAIT).unwrap().pop().unwrap();
    assert_eq!(left.json()["data"]["bye"], true);
    assert_eq!(p.ok(p.get(&r, &c.priya))["entries"], before["entries"]);
    assert_eq!(p.ok(p.get(&r, &c.priya))["head"], before["head"]);
    p.ok(p.post(&format!("{r}/walkthrough-end"), &c.rahul, json!({"expectedEpoch":epoch,"expectedHead":3,"started":12})));
    assert_eq!(p.post(&action, &c.rahul, beat(4, 12, epoch, false)).0, 409);
    let remaining = stream.collect_until("collab.ops", WAIT).unwrap();
    assert!(remaining.iter().chain(&stream.collect_for(Duration::from_millis(200))).all(|frame| frame.event != "collab.presence"));
}

#[test]
fn canvas_frozen_vote_receipts_report_only_the_callers_exact_counted_revision() {
    let dir = tempfile::TempDir::new().unwrap();
    let p = start_at(dir.path(), false, vec![]);
    let c = crew(&p);
    let r = room(&c, "canvas-workshop").replace(APP, "dev.mini.canvas");
    let workshop = "abcdefghijkl";
    let lead = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let slot = format!("w:{lead}");
    let alpha = format!("i:{workshop}:aaaaaaaaaaaa");
    let beta = format!("i:{workshop}:bbbbbbbbbbbb");
    let own_ballot = format!("v:{workshop}:{}", c.rahul_id);
    let lead_ballot = format!("v:{workshop}:{lead}");
    let collecting = json!({"kind":"workshop","id":workshop,"title":"Test workshop","stage":"collect",
        "facilitator":{"id":lead,"name":"Priya"},"opened":{"collect":1}});
    let collected = p.ok(ops(&p, &r, &c.priya, json!([
        {"op":"set","id":slot,"ifSeq":0,"value":collecting}
    ])));
    let mut session = collecting;
    session["stage"] = json!("vote");
    session["opened"]["vote"] = json!(2);
    let initial = p.ok(ops(&p, &r, &c.priya, json!([
        {"op":"set","id":slot,"ifSeq":collected["applied"][0]["seq"],"value":session},
        {"op":"set","id":alpha,"value":{"kind":"idea","session":workshop,"author":{"id":lead,"name":"Priya"},"text":"Before close"}},
        {"op":"set","id":beta,"value":{"kind":"idea","session":workshop,"author":{"id":lead,"name":"Priya"},"text":"After close"}}
    ])));
    let submit = |p: &TestPortal, token: &str, id: &str, ideas: Value| p.ok(ops(p, &r, token, json!([
        {"op":"set","id":id,"value":{"kind":"ballot","session":workshop,"ideas":ideas}}
    ])));
    let before = submit(&p, &c.rahul, &own_ballot, json!([alpha]));
    // Corrupt or differently addressed ballots are ignored by the aggregate and by receipt derivation.
    let malformed = submit(&p, &c.priya, &lead_ballot, json!([beta, beta]));
    let epoch = p.ok(p.get(&r, &c.priya))["canvasWorkshopCloseEpoch"].as_i64().unwrap();
    let close = |head: &Value| json!({"workshopId":workshop,"expectedHead":head,"expectedEpoch":epoch,
        "expectedWorkshopSeq":initial["applied"][0]["seq"]});
    let route = format!("{r}/workshop-close");
    assert_eq!(p.post(&route, &c.priya, close(&before["head"])).0, 409);
    assert_eq!(p.post(&route, &c.rahul, close(&malformed["head"])).0, 409);
    let mut old_portal_run = close(&malformed["head"]);
    old_portal_run["expectedEpoch"] = json!(epoch - 1);
    assert_eq!(p.post(&route, &c.priya, old_portal_run).0, 409);
    assert_eq!(p.ok(p.get(&r, &c.priya))["head"], malformed["head"]);
    let closed = p.ok(p.post(&route, &c.priya, close(&malformed["head"])));
    let frozen = p.ok(p.get(&r, &c.rahul))["entries"][&slot]["value"].clone();
    assert_eq!(frozen["results"][0]["votes"], 1);
    assert_eq!(frozen["results"][1]["votes"], 0);
    assert_eq!(frozen["voters"], 1);
    assert_eq!(frozen["voteCloseSeal"], closed["seal"]);
    assert!(frozen.get("countedBallotSeq").is_none());
    let seal = closed["seal"].as_str().unwrap();
    let receipt = format!("{r}/workshop-ballot-receipt/{workshop}?seal={seal}");
    let counted = json!({"workshopId":workshop,"seal":seal,"countedBallotSeq":before["applied"][0]["seq"]});
    assert_eq!(p.ok(p.get(&receipt, &c.rahul)), counted);
    assert_eq!(p.ok(p.get(&receipt, &c.priya)), json!({"workshopId":workshop,"seal":seal,"countedBallotSeq":null}));
    assert!(matches!(p.get(&receipt, &c.outsider).0, 403 | 404));
    assert_eq!(p.get(&format!("{receipt}wrong"), &c.rahul).0, 404);
    assert_eq!(p.post(&route, &c.priya, close(&closed["head"])).0, 409);

    // The facilitator's other pane is still on the collecting revision and submits Open review and vote.
    let stale = p.ok(ops(&p, &r, &c.priya, json!([
        {"op":"set","id":slot,"ifSeq":collected["applied"][0]["seq"],"value":session}
    ])));
    assert_eq!(stale["applied"], json!([]));
    assert_eq!(stale["rejected"][0]["code"], "conflict");
    let after_stale = p.ok(p.get(&r, &c.rahul));
    assert_eq!(after_stale["head"], closed["head"]);
    assert_eq!(after_stale["entries"][&slot]["value"], frozen);
    assert_eq!(p.ok(p.get(&receipt, &c.rahul)), counted);

    let mut changed = frozen.clone();
    changed["results"][1]["votes"] = json!(1);
    assert_eq!(p.ok(ops(&p, &r, &c.priya, json!([{"op":"set","id":slot,"value":changed}])))["applied"], json!([]));
    let late = submit(&p, &c.rahul, &own_ballot, json!([beta]));
    assert_ne!(late["applied"][0]["seq"], before["applied"][0]["seq"]);
    assert_eq!(p.ok(p.get(&r, &c.priya))["entries"][&slot]["value"], frozen);
    assert_eq!(p.ok(p.get(&receipt, &c.rahul)), counted);
    assert_eq!(p.ok(p.get(&r, &c.priya))["head"], late["head"]);
    drop(p);
    let p = start_at(dir.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&receipt, &c.rahul)), counted);
    // Holding a receipt URL or having been counted does not preserve read access after leaving.
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.eng, c.rahul_id), &c.w.op));
    assert!(matches!(p.get(&receipt, &c.rahul).0, 403 | 404));
    let mut published = frozen;
    published["stage"] = json!("published");
    published["opened"]["published"] = json!(10_000);
    published["decision"] = json!({"idea":alpha,"title":"Before close","rationale":"","review":null,
        "followUps":[{"title":"Next step","assignee":null,"due":null}]});
    published["publication"] = json!({"state":"published","by":{"id":lead,"name":"Priya"},"at":10_000,
        "decisionTask":{"id":"tsk_fixture","title":"Before close"},"tasks":[]});
    assert_eq!(p.ok(ops(&p, &r, &c.priya, json!([{"op":"set","id":slot,"value":published}])))["applied"].as_array().unwrap().len(), 1);
    let next = json!({"kind":"workshop","id":"mnopqrstuvwx","title":"Next workshop","stage":"collect",
        "facilitator":{"id":lead,"name":"Priya"},"opened":{"collect":11_000}});
    assert_eq!(p.ok(ops(&p, &r, &c.priya, json!([{"op":"set","id":slot,"value":next}])))["applied"].as_array().unwrap().len(), 1);
    assert_eq!(p.ok(p.get(&receipt, &c.priya))["countedBallotSeq"], Value::Null);
}

#[test]
fn old_canvas_workshop_close_has_no_receipt_and_cannot_create_a_seal() {
    let p = start();
    let c = crew(&p);
    let r = room(&c, "canvas-workshop").replace(APP, "dev.mini.canvas");
    let lead = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let slot = format!("w:{lead}");
    let close = json!({"kind":"workshop","id":"abcdefghijkl","title":"Legacy workshop","stage":"decide",
        "facilitator":{"id":lead,"name":"Priya"},"opened":{"collect":1,"vote":2,"decide":3},"results":[],"voters":0});
    let mut forged = close.clone();
    forged["voteCloseSeal"] = json!("fake");
    assert_eq!(p.ok(ops(&p, &r, &c.priya, json!([{"op":"set","id":slot,"value":forged}])))["applied"], json!([]));
    assert_eq!(p.ok(ops(&p, &r, &c.priya, json!([{"op":"set","id":slot,"value":close}])))["applied"].as_array().unwrap().len(), 1);
    assert_eq!(p.get(&format!("{r}/workshop-ballot-receipt/abcdefghijkl?seal=fake"), &c.rahul).0, 404);
}

/// An app made in Builder: who may do what with its shared records holds here, not only on its screen.
#[test]
fn a_made_apps_levels_hold_for_every_writer() {
    let p = start();
    let c = crew(&p);
    let (vera, vera_id) = p.join(&c.w.op, &c.w.org, "vera@acme.test", "member", &[&c.w.eng]);
    let at = |name: &str| format!("/orgs/{}/collab/workspace/{}/local.crm/ab12cd.{name}", c.w.org, c.w.eng);
    let (control, leads, talk) = (at("sharing"), at("t-leads"), at("comments"));
    let set = |id: &str, value: Value| json!([{"op": "set", "id": id, "value": value}]);
    let del = |id: &str| json!([{"op": "del", "id": id}]);
    let send = |room: &str, t: &str, list: Value| p.ok(ops(&p, room, t, list))["rejected"].as_array().unwrap().iter().map(|r| r["code"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let can = |t: &str| p.ok(p.get(&control, t))["made"]["can"].as_str().unwrap_or("").to_string();
    let took: Vec<String> = Vec::new();
    let no = vec!["not_yours".to_string()];
    let mine = |who: &str, n: i64| json!({"n": n, "addedById": who});

    // Rahul shares. Nothing is said about who can do what: everybody changes everything, as before, but the switch is his.
    assert_eq!(send(&control, &c.rahul, set("sharing", json!({"on": true, "by": {"id": c.rahul_id, "name": "Rahul"}, "at": 1}))), took);
    assert_eq!(send(&leads, &c.rahul, set("r1", mine(&c.rahul_id, 1))), took);
    assert_eq!(send(&leads, &vera, set("r1", mine(&c.rahul_id, 2))), took);
    assert_eq!((can(&c.rahul), can(&vera), can(&c.priya), can(&c.lena)), ("manage".into(), "edit".into(), "manage".into(), "view".into()));
    assert_eq!(send(&control, &vera, set("sharing", json!({"on": false, "by": {"id": c.rahul_id}, "at": 1}))), no);
    assert_eq!(send(&control, &vera, set("roles", json!({"all": "edit", "owner": {"id": vera_id}}))), no);

    // Everybody adds. Vera changes and removes what she added, not what Rahul did; the rest of her request goes through.
    let all = |level: &str| set("roles", json!({"all": level, "owner": {"id": c.rahul_id, "name": "Rahul"}}));
    assert_eq!(send(&control, &c.rahul, all("add")), took);
    assert_eq!(can(&vera), "add");
    let mixed = json!([{"op": "set", "id": "r1", "value": mine(&c.rahul_id, 3)}, {"op": "set", "id": "r2", "value": mine(&vera_id, 1)}, {"op": "del", "id": "r1"}]);
    let r = p.ok(ops(&p, &leads, &vera, mixed));
    assert_eq!(receipts(&r["applied"]).as_array().unwrap().len(), 1);
    assert_eq!(r["rejected"], json!([{"i": 0, "code": "not_yours"}, {"i": 2, "code": "not_yours"}]));
    assert_eq!(p.ok(p.get(&leads, &c.rahul))["entries"]["r1"]["value"]["n"], 2, "it is as it was");
    assert_eq!(send(&leads, &c.rahul, set("r2", mine(&vera_id, 5))), took);
    assert_eq!(send(&leads, &vera, set("r2", mine(&vera_id, 6))), took);
    assert_eq!(send(&talk, &vera, set("c-1", json!({"t": "leads", "r": "r1", "text": "Ours?"}))), took);
    assert_eq!(send(&control, &vera, set(&format!("role-{vera_id}"), json!({"can": "manage"}))), no);

    // What somebody said stays in their words. Who changes every record clears away what was said about one that is gone.
    assert_eq!(send(&control, &c.rahul, all("edit")), took);
    let said = |record: &str, text: &str| json!({"t": "leads", "r": record, "text": text});
    assert_eq!(send(&talk, &c.rahul, set("c-2", said("r1", "Yes"))), took);
    assert_eq!(send(&talk, &c.rahul, set("c-3", said("r9", "Gone"))), took);
    assert_eq!((send(&talk, &vera, set("c-2", said("r1", "No"))), send(&talk, &vera, del("c-2"))), (no.clone(), no.clone()));
    assert_eq!((send(&talk, &vera, set("c-1", said("r1", "Ours, right?"))), send(&talk, &vera, del("c-3"))), (took.clone(), took.clone()));
    assert_eq!((send(&talk, &c.rahul, set("c-1", said("r1", "Theirs"))), send(&talk, &c.priya, del("c-2"))), (no.clone(), took.clone()));
    assert_eq!(p.ok(p.get(&talk, &c.rahul))["entries"]["c-1"]["value"]["text"], "Ours, right?");

    // Vera only looks, whatever everybody else may do, and then does not see them at all.
    let role = |level: &str| set(&format!("role-{vera_id}"), json!({"can": level, "name": "Vera"}));
    assert_eq!(send(&control, &c.rahul, role("view")), took);
    assert_eq!(send(&leads, &vera, set("r3", mine(&vera_id, 1))), no);
    assert_eq!(send(&leads, &vera, del("r2")), no);
    assert_eq!(send(&talk, &vera, del("c-1")), no);
    assert_eq!(p.ok(p.get(&leads, &vera))["entries"].as_object().unwrap().len(), 2);
    assert_eq!(send(&control, &c.rahul, role("none")), took);
    for (room, path) in [(&leads, leads.clone()), (&leads, format!("{leads}?since=1")), (&talk, talk.clone())] {
        let (status, body) = p.get(&path, &vera);
        assert_eq!((status, body["error"]["detail"]["code"].as_str()), (403, Some("collab_forbidden")), "{room} {body}");
    }
    // Said of the request and not of each change in it, so that a Mini keeps what waits for when the records are theirs again.
    let (status, body) = ops(&p, &leads, &vera, set("r3", mine(&vera_id, 1)));
    assert_eq!((status, &body["error"]["detail"]), (403, &json!({"code": "collab_forbidden", "can": "none"})), "{body}");
    assert_eq!(p.ok(p.get(&leads, &c.rahul))["entries"].get("r3"), None);
    let seen = p.ok(p.get(&control, &vera));
    assert_eq!(seen["made"], json!({"can": "none", "past": true}));
    assert!(seen["entries"].as_object().unwrap().keys().all(|k| ["sharing", "roles"].contains(&k.as_str()) || k.ends_with(&vera_id)), "{seen}");

    // Somebody Rahul lets manage says who can do what, and not who looks after the app. An admin of the workspace can.
    assert_eq!(send(&control, &c.rahul, role("manage")), took);
    assert_eq!(send(&control, &vera, all("view")), took);
    assert_eq!(send(&control, &vera, set("roles", json!({"all": "view", "owner": {"id": vera_id}}))), no);
    assert_eq!(send(&control, &vera, set("roles", json!({"all": "everything", "owner": {"id": c.rahul_id}}))), vec!["invalid".to_string()]);
    assert_eq!(send(&control, &c.priya, set("roles", json!({"all": "view", "owner": {"id": vera_id}}))), took);
    assert_eq!((can(&vera), can(&c.rahul)), ("manage".into(), "view".into()));
}

/// Being there counts as reading: it goes by the level somebody has, and by a change to it at once.
#[test]
fn being_in_a_made_apps_room_goes_by_the_level() {
    let p = start();
    let c = crew(&p);
    let (vera, vera_id) = p.join(&c.w.op, &c.w.org, "vera@acme.test", "member", &[&c.w.eng]);
    let at = |name: &str| format!("/orgs/{}/collab/workspace/{}/local.crm/ab12cd.{name}", c.w.org, c.w.eng);
    let set = |id: &str, value: Value| p.ok(ops(&p, &at("sharing"), &c.rahul, json!([{"op": "set", "id": id, "value": value}])));
    let here = |room: &str, t: &str| p.post(&format!("{}/presence", at(room)), t, json!({"session": "s_1"})).0;
    set("sharing", json!({"on": true, "by": {"id": c.rahul_id}, "at": 1}));
    assert_eq!((here("t-leads", &vera), here("sharing", &vera)), (200, 200));
    set("roles", json!({"all": "none", "owner": {"id": c.rahul_id}}));
    for _ in 0..2 {
        assert_eq!((here("t-leads", &vera), here("comments", &vera), here("sharing", &vera)), (403, 403, 200));
        assert_eq!((here("t-leads", &c.rahul), here("t-leads", &c.priya)), (200, 200));
    }
    for (level, status) in [("view", 200), ("none", 403), ("edit", 200)] {
        set(&format!("role-{vera_id}"), json!({"can": level}));
        assert_eq!((here("t-leads", &vera), here("t-leads", &vera)), (status, status), "{level}");
    }
    // While nothing changes, being there asks the database nothing.
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let reads = store.read_count();
    assert_eq!(here("t-leads", &vera), 200);
    assert_eq!(store.read_count(), reads);
}

/// A notice goes to the workspace and can be replayed after access changes. It never carries made-app records.
#[test]
fn a_made_apps_changes_are_not_told_to_who_may_not_see_them() {
    let p = start();
    let c = crew(&p);
    let at = |name: &str| format!("/orgs/{}/collab/workspace/{}/local.crm/ab12cd.{name}", c.w.org, c.w.eng);
    let stream = p.sse(&format!("/orgs/{}/events", c.w.org), &c.lena, None);
    let set = |room: &str, id: &str, value: Value| p.ok(ops(&p, &at(room), &c.rahul, json!([{"op": "set", "id": id, "value": value}])));
    set("sharing", "sharing", json!({"on": true, "by": {"id": c.rahul_id}, "at": 1}));
    set("t-leads", "r1", json!({"name": "open to all"}));
    set("sharing", "roles", json!({"all": "none", "owner": {"id": c.rahul_id}}));
    set("t-leads", "r2", json!({"name": "for a few"}));
    let mut told = Vec::new();
    while told.len() < 4 {
        let e = stream.next_event(WAIT).expect("a notice of every change");
        if e.event == "collab.ops" { told.push(e.data); }
    }
    for notice in &told {
        let event: Value = serde_json::from_str(notice).unwrap();
        assert!(event["data"].get("ops").is_none(), "{notice}");
    }
    assert!(told[1].contains("ab12cd.t-leads") && !told[1].contains("open to all"), "{}", told[1]);
    assert!(told[3].contains("ab12cd.t-leads") && !told[3].contains("for a few"), "{}", told[3]);
}

#[test]
fn made_app_replay_does_not_reveal_records_after_levels_change() {
    let p = start();
    let c = crew(&p);
    let events = format!("/orgs/{}/events", c.w.org);
    let base = p.ok(p.get(&events, &c.lena))["cursor"].as_u64().unwrap();
    let at = |name: &str| format!("/orgs/{}/collab/workspace/{}/local.crm/ab12cd.{name}", c.w.org, c.w.eng);
    let (control, leads) = (at("sharing"), at("t-leads"));
    let set = |room: &str, id: &str, value: Value| {
        let r = p.ok(ops(&p, room, &c.rahul, json!([{"op":"set","id":id,"value":value}])));
        assert_eq!(r["applied"].as_array().unwrap().len(), 1, "{r}");
    };
    // Even before a sharing row or levels exist, the record might need protection later.
    set(&leads, "r1", json!({"name":"before levels"}));
    set(&control, "sharing", json!({"on":true,"by":{"id":c.rahul_id},"at":1}));
    set(&control, "roles", json!({"all":"none","owner":{"id":c.rahul_id}}));
    set(&leads, "r2", json!({"name":"after levels"}));
    // A protected control write and removal of levels in a single request must also be compact.
    let r = p.ok(ops(&p, &control, &c.rahul, json!([
        {"op":"set","id":"role-fake","value":{"can":"view","name":"fictional role detail"}},
        {"op":"del","id":"roles"}
    ])));
    assert_eq!(r["applied"].as_array().unwrap().len(), 2, "{r}");
    set(&control, "roles", json!({"all":"none","owner":{"id":c.rahul_id}}));
    assert_eq!(p.get(&leads, &c.lena).0, 403);
    let poll = p.ok(p.get(&format!("{events}?since={base}&limit=100"), &c.lena));
    let heard: Vec<&Value> = poll["events"].as_array().unwrap().iter().filter(|e| e["type"] == "collab.ops").collect();
    assert_eq!(heard.len(), 6, "{poll}");
    for notice in heard {
        assert!(notice["data"].get("ops").is_none(), "{notice}");
        let wire = notice.to_string();
        assert!(!wire.contains("before levels") && !wire.contains("after levels") && !wire.contains("fictional role detail"), "{wire}");
    }
    // The authorised read still retrieves the exact records, and an ordinary app keeps inline events.
    let read = p.ok(p.get(&leads, &c.rahul));
    assert_eq!(read["entries"]["r1"]["value"]["name"], "before levels");
    assert_eq!(read["entries"]["r2"]["value"]["name"], "after levels");
    let ordinary = room(&c, "ordinary-inline");
    let r = p.ok(ops(&p, &ordinary, &c.rahul, json!([{"op":"set","id":"r1","value":{"name":"ordinary value"}}])));
    assert_eq!(r["applied"].as_array().unwrap().len(), 1, "{r}");
    let poll = p.ok(p.get(&format!("{events}?since={base}&limit=100"), &c.lena));
    assert!(poll["events"].as_array().unwrap().iter().any(|e| e["type"] == "collab.ops" && e["data"].get("ops").is_some() && e.to_string().contains("ordinary value")), "{poll}");
}
