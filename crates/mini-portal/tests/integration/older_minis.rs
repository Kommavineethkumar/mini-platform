//! A team updates its Minis one by one, and the Portal before or after them. What a Mini from before the levels of made apps
//! (service/collab_roles.rs) sends, and what it kept while it was offline, meets the rules of today here: what it may do is taken,
//! what it may not is refused by itself, and nothing beside it is lost. The same with real Minis of two versions is in
//! apps/builder/test/older-and-newer.integration.test.ts.

use crate::common;
use common::*;
use serde_json::{json, Value};

/// The rooms of an app made in Builder, in Engineering: `sharing` says that its records are shared, `t-leads` holds a table.
fn made(c: &Crew, what: &str) -> String {
    format!("/orgs/{}/collab/workspace/{}/local.crm/ab12cd.{what}", c.w.org, c.w.eng)
}

fn ops(p: &TestPortal, room: &str, t: &str, ops: Value) -> Value {
    p.ok(p.post(&format!("{room}/ops"), t, json!({"session": "s_older", "ops": ops})))
}

/// Which of the ops were not taken, and why.
fn refused(answer: &Value) -> Vec<(i64, String)> {
    answer["rejected"].as_array().unwrap().iter().map(|r| (r["i"].as_i64().unwrap(), r["code"].as_str().unwrap().into())).collect()
}

fn set(id: &str, value: Value) -> Value {
    json!({"op": "set", "id": id, "value": value})
}

/// Rahul shares the app's records, and Vera works with them. Her token and id.
fn shared(p: &TestPortal, c: &Crew) -> (String, String) {
    let vera = p.join(&c.w.op, &c.w.org, "vera@acme.test", "member", &[&c.w.eng]);
    let on = json!({"on": true, "by": {"id": c.rahul_id, "name": "Rahul"}, "at": 1});
    assert_eq!(refused(&ops(p, &made(c, "sharing"), &c.rahul, json!([set("sharing", on)]))), []);
    vera
}

/// What a newer Mini says for everybody (`all`), and for one person.
fn level(p: &TestPortal, c: &Crew, all: &str, one: Option<(&str, &str)>) {
    let mut list = vec![set("roles", json!({"all": all, "owner": {"id": c.rahul_id, "name": "Rahul"}, "by": {"id": c.rahul_id, "name": "Rahul"}, "at": 5}))];
    list.extend(one.map(|(who, can)| set(&format!("role-{who}"), json!({"can": can, "name": "Vera", "at": 5}))));
    assert_eq!(refused(&ops(p, &made(c, "sharing"), &c.rahul, json!(list))), []);
}

#[test]
fn what_an_older_mini_kept_offline_is_taken_or_refused_one_by_one_under_levels() {
    let p = start();
    let c = crew(&p);
    let (vera, vera_id) = shared(&p, &c);
    let leads = made(&c, "t-leads");
    let by = |id: &str, name: &str, stage: &str| json!({"name": name, "stage": stage, "addedBy": "Somebody", "addedById": id});
    let (hers, his, gone) = (by(&vera_id, "Lena", "new"), by(&c.rahul_id, "Acme", "new"), by(&vera_id, "Old one", "new"));
    ops(&p, &leads, &vera, json!([set("hers", hers.clone()), set("gone", gone)]));
    ops(&p, &leads, &c.rahul, json!([set("his", his.clone())]));
    // While she is offline, Rahul's newer app writes a field that hers has never heard of, and says that people change only what they added.
    let mut more = hers.clone();
    more["worth"] = json!(500);
    ops(&p, &leads, &c.rahul, json!([set("hers", more)]));
    level(&p, &c, "add", None);

    // What her Mini kept: each change with the value and the sequence that it began from.
    let kept = json!([
        {"op": "set", "id": "hers", "value": by(&vera_id, "Lena", "won"), "ifSeq": 1, "base": hers},
        {"op": "set", "id": "his", "value": by(&c.rahul_id, "Acme", "won"), "ifSeq": 3, "base": his},
        {"op": "set", "id": "added", "value": by(&vera_id, "Nora", "new"), "ifSeq": 0},
        {"op": "del", "id": "gone", "ifSeq": 2},
    ]);
    let answer = ops(&p, &leads, &vera, kept.clone());
    assert_eq!(refused(&answer), [(1, "not_yours".into())]);
    assert_eq!(answer["applied"].as_array().unwrap().len(), 3);
    let now = p.ok(p.get(&leads, &c.rahul))["entries"].clone();
    assert_eq!((&now["hers"]["value"]["stage"], &now["hers"]["value"]["worth"]), (&json!("won"), &json!(500)), "both changes stand");
    assert_eq!((&now["his"]["value"], &now["added"]["value"]["name"], &now["gone"]["tomb"]), (&his, &json!("Nora"), &json!(true)));

    // She may change everything after all: the same change goes through then.
    level(&p, &c, "add", Some((&vera_id, "edit")));
    assert_eq!(refused(&ops(&p, &leads, &vera, json!([kept[1]]))), []);
    assert_eq!(p.ok(p.get(&leads, &c.rahul))["entries"]["his"]["value"]["stage"], "won");
}

#[test]
fn an_older_mini_that_stops_sharing_and_shares_again_leaves_the_levels_as_they_were() {
    let p = start();
    let c = crew(&p);
    let (vera, vera_id) = shared(&p, &c);
    let (sharing, leads) = (made(&c, "sharing"), made(&c, "t-leads"));
    ops(&p, &leads, &c.rahul, json!([set("r1", json!({"n": 1}))]));
    level(&p, &c, "edit", Some((&vera_id, "view")));
    // It knows neither levels nor who stopped, and writes the switch as it always did.
    for (on, at) in [(false, 10), (true, 11)] {
        let word = json!({"on": on, "by": {"id": c.rahul_id, "name": "Rahul"}, "at": at});
        let cur = p.ok(p.get(&sharing, &c.rahul))["entries"]["sharing"]["seq"].clone();
        assert_eq!(refused(&ops(&p, &sharing, &c.rahul, json!([{"op": "set", "id": "sharing", "value": word, "ifSeq": cur}]))), []);
        assert_eq!(refused(&ops(&p, &leads, &vera, json!([set("r1", json!({"n": 2}))]))), [(0, "not_yours".into())], "on: {on}");
    }
    let said = p.ok(p.get(&sharing, &c.rahul))["entries"].clone();
    assert_eq!((&said["roles"]["value"]["all"], &said[format!("role-{vera_id}")]["value"]["can"]), (&json!("edit"), &json!("view")));
    assert_eq!(p.ok(p.get(&leads, &vera))["entries"]["r1"]["value"]["n"], 1);
}

#[test]
fn somebody_who_sees_the_records_again_hears_of_all_that_changed_meanwhile() {
    let p = start();
    let c = crew(&p);
    let (vera, vera_id) = shared(&p, &c);
    let leads = made(&c, "t-leads");
    ops(&p, &leads, &c.rahul, json!([set("r1", json!({"n": 1})), set("r2", json!({"n": 1}))]));
    let cursor = p.ok(p.get(&leads, &vera))["head"].as_i64().unwrap();
    level(&p, &c, "edit", Some((&vera_id, "none")));
    ops(&p, &leads, &c.rahul, json!([set("r1", json!({"n": 2})), {"op": "del", "id": "r2"}, set("r3", json!({"n": 1}))]));
    assert_eq!(p.get(&format!("{leads}?since={cursor}"), &vera).0, 403);
    level(&p, &c, "edit", Some((&vera_id, "edit")));
    // An older Mini reads on from where it was, and one that lost its place gets the whole.
    let on = p.ok(p.get(&format!("{leads}?since={cursor}"), &vera));
    let told: Vec<(&str, &str)> = on["ops"].as_array().unwrap().iter().map(|o| (o["op"].as_str().unwrap(), o["id"].as_str().unwrap())).collect();
    assert_eq!(told, [("set", "r1"), ("del", "r2"), ("set", "r3")]);
    assert_eq!(p.ok(p.get(&leads, &vera))["entries"]["r1"]["value"]["n"], 2);
}

/// The other way round: a Mini that is newer than this Portal sends words the Portal has never heard of.
#[test]
fn what_a_later_mini_adds_to_a_request_is_no_reason_to_refuse_it() {
    let p = start();
    let c = crew(&p);
    let (vera, vera_id) = shared(&p, &c);
    let sent = p.ok(p.post(&format!("{}/ops", made(&c, "t-leads")), &vera, json!({"session": "s_later", "hint": {"batch": 1}, "ops": [{"op": "set", "id": "r1", "value": {"n": 1, "later": {"a": 1}}, "why": "typed"}]})));
    assert_eq!(refused(&sent), []);
    assert_eq!(p.ok(p.get(&made(&c, "t-leads"), &c.rahul))["entries"]["r1"]["value"], json!({"n": 1, "later": {"a": 1}}));
    // What is said beside a level stays, for the Minis that know it.
    level(&p, &c, "edit", None);
    let word = json!({"can": "view", "name": "Vera", "until": 99, "note": "for now"});
    assert_eq!(refused(&ops(&p, &made(&c, "sharing"), &c.rahul, json!([set(&format!("role-{vera_id}"), word.clone())]))), []);
    assert_eq!(p.ok(p.get(&made(&c, "sharing"), &c.rahul))["entries"][format!("role-{vera_id}")]["value"], word);
    assert_eq!(p.ok(p.get(&made(&c, "t-leads"), &vera))["made"]["can"], "view");
}
