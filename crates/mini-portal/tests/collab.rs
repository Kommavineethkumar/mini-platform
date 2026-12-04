//! Collab rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.2): load, ops, presence, delete, roles, limits, events.

mod common;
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
    assert_eq!(p.delete(&r, &c.rahul).0, 403, "a plain member");
    assert_eq!(p.ok(p.delete(&r, &c.priya))["deleted"], true, "the workspace admin");
    assert_eq!(p.ok(p.delete(&r, &c.w.op))["deleted"], false);
    let doc = p.ok(p.get(&r, &c.rahul));
    assert_eq!((doc["head"].as_i64(), doc["entries"].clone()), (Some(0), json!({})));
    // a fresh room starts numbering again
    assert_eq!(p.ok(ops(&p, &r, &c.rahul, json!([{"op": "set", "id": "a", "value": 1}])))["head"], 1);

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
    assert_eq!(p.ok(p.get(&format!("{r}?since=1"), &c.priya))["ops"][0]["id"], "big");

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
