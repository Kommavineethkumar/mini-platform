//! What people say about themselves: written by themselves, read by members, found by what they can help with, and never by a
//! guest. Their hours stay in the one room that Schedule and the agent read.

use crate::common;
use common::*;
use serde_json::{json, Value};

fn full() -> Value {
    json!({"about": "I keep our prices right.", "help": ["Pricing", "Czech tax"], "languages": ["Czech", "English"], "zone": "Europe/Prague", "hours": {"from": 540, "to": 1020}})
}
fn room(c: &Crew, ws: &str) -> String {
    format!("/orgs/{}/collab/workspace/{ws}/core/about", c.w.org)
}
fn entry(p: &TestPortal, c: &Crew, ws: &str, token: &str) -> Value {
    p.ok(p.get(&room(c, ws), token))["entries"][format!("about-{}", c.rahul_id)]["value"].clone()
}

#[test]
fn hours_go_to_the_room_the_team_times_read_and_come_back_from_it() {
    let p = start();
    let c = crew(&p);
    let own = format!("/orgs/{}/profile", c.w.org);
    // What they said in "Meet your team" stays beside it.
    let id = format!("about-{}", c.rahul_id);
    p.ok(p.post(&format!("{}/ops", room(&c, &c.w.eng)), &c.rahul, json!({"ops": [{"op": "set", "id": id, "value": {"v": 1, "name": "Rahul", "does": "Prices"}}]})));
    let saved = p.ok(p.put(&own, &c.rahul, full()))["profile"].clone();
    assert_eq!((&saved["zone"], &saved["hours"], &saved["canSetHours"]), (&json!("Europe/Prague"), &json!({"from": 540, "to": 1020}), &json!(true)));
    let kept = entry(&p, &c, &c.w.eng, &c.priya);
    assert_eq!((&kept["does"], &kept["hours"]), (&json!("Prices"), &json!({"from": 540, "to": 1020, "zone": "Europe/Prague"})));

    // Changed in Mini's own window, the profile follows. Saving other words there leaves the hours as they are.
    let seq = p.ok(p.get(&room(&c, &c.w.eng), &c.rahul))["entries"][&id]["seq"].clone();
    let theirs = json!({"v": 1, "name": "Rahul", "does": "Prices", "hours": {"from": 600, "to": 1080, "zone": "Asia/Kolkata"}});
    p.ok(p.post(&format!("{}/ops", room(&c, &c.w.eng)), &c.rahul, json!({"ops": [{"op": "set", "id": id, "value": theirs, "ifSeq": seq}]})));
    let now = p.ok(p.get(&format!("/orgs/{}/profiles/{}", c.w.org, c.rahul_id), &c.priya))["profile"].clone();
    assert_eq!((&now["zone"], &now["hours"]["from"]), (&json!("Asia/Kolkata"), &json!(600)));

    // Taken away, the entry keeps what else it says.
    p.ok(p.put(&own, &c.rahul, json!({"about": "I keep our prices right."})));
    assert_eq!(entry(&p, &c, &c.w.eng, &c.priya), json!({"v": 1, "name": kept["name"], "does": "Prices"}));
}

#[test]
fn hours_follow_somebody_into_a_new_workspace_and_reach_members_of_others() {
    let p = start();
    let c = crew(&p);
    p.ok(p.put(&format!("/orgs/{}/profile", c.w.org), &c.rahul, full()));
    // Olga is in Support only, and reads them all the same.
    let seen = p.ok(p.get(&format!("/orgs/{}/profiles/{}", c.w.org, c.rahul_id), &c.outsider))["profile"].clone();
    assert_eq!((&seen["zone"], &seen["about"]), (&json!("Europe/Prague"), &json!("I keep our prices right.")));
    p.ok(p.post(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"userId": c.rahul_id, "role": "member"})));
    assert_eq!(entry(&p, &c, &c.w.support, &c.outsider)["hours"]["zone"], "Europe/Prague");
}

#[test]
fn a_zone_alone_and_the_one_mini_noted() {
    let p = start();
    let c = crew(&p);
    let one = format!("/orgs/{}/profiles/{}", c.w.org, c.rahul_id);
    let status = format!("/orgs/{}/collab/workspace/{}/core/status/ops", c.w.org, c.w.eng);
    p.ok(p.post(&status, &c.rahul, json!({"ops": [{"op": "set", "id": format!("zone:{}", c.rahul_id), "value": {"v": 1, "zone": "Asia/Tokyo"}}]})));
    // Where Mini noted it, it is known; elsewhere it is not.
    assert_eq!(p.ok(p.get(&one, &c.priya))["profile"]["notedZone"], "Asia/Tokyo");
    assert_eq!(p.ok(p.get(&one, &c.outsider))["profile"]["notedZone"], Value::Null);
    p.ok(p.put(&format!("/orgs/{}/profile", c.w.org), &c.rahul, json!({"zone": "Europe/Prague"})));
    let v = p.ok(p.get(&one, &c.priya))["profile"].clone();
    assert_eq!((&v["zone"], &v["notedZone"], &v["hours"]), (&json!("Europe/Prague"), &Value::Null, &Value::Null));
}

#[test]
fn people_are_found_by_name_title_and_what_they_can_help_with() {
    let p = start();
    let c = crew(&p);
    p.ok(p.put(&format!("/orgs/{}/profile", c.w.org), &c.rahul, full()));
    p.ok(p.patch(&format!("/orgs/{}/members/{}", c.w.org, c.priya_id), &c.w.op, json!({"title": "Pricing lead"})));
    let ids = |v: &Value, k: &str| v[k].as_array().unwrap().iter().map(|m| m["userId"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    for path in [format!("/orgs/{}/members?within=profile&q=pricing", c.w.org), format!("/orgs/{}/people?q=pricing", c.w.org)] {
        let v = p.ok(p.get(&path, &c.outsider));
        let key = if path.contains("/people") { "people" } else { "members" };
        let mut found = ids(&v, key);
        found.sort();
        let mut both = vec![c.priya_id.clone(), c.rahul_id.clone()];
        both.sort();
        assert_eq!(found, both, "{path}");
        for m in v[key].as_array().unwrap() {
            assert_eq!(m.get("found"), (m["userId"] == c.rahul_id.as_str()).then_some(&json!({"kind": "help", "text": "Pricing"})));
        }
    }
    // Words from different places come together; a word nobody has finds nobody.
    assert_eq!(ids(&p.ok(p.get(&format!("/orgs/{}/people?q=rahul%20czech", c.w.org), &c.priya)), "people"), std::slice::from_ref(&c.rahul_id));
    assert!(ids(&p.ok(p.get(&format!("/orgs/{}/people?q=pricing%20zebra", c.w.org), &c.priya)), "people").is_empty());
    // The Members page looks where it always did.
    assert!(ids(&p.ok(p.get(&format!("/orgs/{}/members?q=pricing", c.w.org), &c.priya)), "members").is_empty());
}

#[test]
fn a_guest_sees_no_more_than_before() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    p.ok(p.put(&format!("/orgs/{org}/profile"), &c.rahul, full()));
    assert_eq!(p.get(&format!("/orgs/{org}/profiles/{}", c.rahul_id), &c.lena).0, 403);
    assert_eq!(p.ok(p.get(&format!("/orgs/{org}/profiles"), &c.lena))["profiles"], json!([]));
    for path in [format!("/orgs/{org}/people?q=pricing"), format!("/orgs/{org}/members?within=profile&q=pricing")] {
        let v = p.ok(p.get(&path, &c.lena));
        assert!(v.get("people").or(v.get("members")).unwrap().as_array().unwrap().is_empty(), "{v}");
    }
    // Lena reads Engineering's rooms. The hours of a profile are not in what she reads, from the start or after a cursor.
    let at = room(&c, &c.w.eng);
    for path in [at.clone(), format!("{at}?since=0")] {
        let v = p.ok(p.get(&path, &c.lena)).to_string();
        assert!(!v.contains("Prague") && !v.contains("hours"), "{v}");
    }
    p.ok(p.put(&format!("/orgs/{org}/profile"), &c.rahul, json!({"zone": "Europe/Prague", "hours": {"from": 480, "to": 960}})));
    let v = p.ok(p.get(&format!("{at}?since=1"), &c.lena));
    assert!(v["ops"].as_array().is_some_and(|o| o.len() == 1) && !v.to_string().contains("Prague"), "{v}");
    // Nor in what the Portal tells everybody in the workspace.
    let v = p.ok(p.get(&format!("/orgs/{org}/events?since=0"), &c.lena)).to_string();
    assert!(!v.contains("Prague"), "{v}");
    // Their own profile is theirs to write; hours need a workspace they may write in.
    let own = p.ok(p.put(&format!("/orgs/{org}/profile"), &c.lena, json!({"help": ["Contracts"]})))["profile"].clone();
    assert_eq!((&own["help"], &own["canSetHours"]), (&json!(["Contracts"]), &json!(false)));
    assert_eq!(p.put(&format!("/orgs/{org}/profile"), &c.lena, json!({"zone": "Europe/Prague"})).0, 400);
}

#[test]
fn two_windows_do_not_write_over_each_other() {
    let p = start();
    let c = crew(&p);
    let own = format!("/orgs/{}/profile", c.w.org);
    let first = p.ok(p.put(&own, &c.rahul, json!({"about": "One", "from": 0})))["profile"]["updatedAt"].clone();
    assert_eq!(p.put(&own, &c.rahul, json!({"about": "Two", "from": 0})).0, 409);
    p.ok(p.put(&own, &c.rahul, json!({"about": "Two", "from": first})));
    // What is too long, or not a zone, is said and changes nothing.
    for bad in [json!({"about": "x".repeat(601)}), json!({"help": ["x".repeat(41)]}), json!({"zone": "+05:30"}), json!({"zone": "UTC", "hours": {"from": 60, "to": 60}}), json!({"hours": {"from": 60, "to": 90}})] {
        assert_eq!(p.put(&own, &c.rahul, bad.clone()).0, 400, "{bad}");
    }
    assert_eq!(p.ok(p.get(&own, &c.rahul))["profile"]["about"], "Two");
}

#[test]
fn hours_are_the_ones_of_the_workspaces_somebody_still_belongs_to() {
    let p = start();
    let c = crew(&p);
    let own = format!("/orgs/{}/profile", c.w.org);
    p.ok(p.put(&own, &c.rahul, full()));
    p.ok(p.post(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"userId": c.rahul_id, "role": "member"})));
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.eng, c.rahul_id), &c.w.op));
    let seen = |who: &str| p.ok(p.get(&format!("/orgs/{}/profiles/{}", c.w.org, c.rahul_id), who))["profile"].clone();
    assert_eq!(seen(&c.outsider)["zone"], "Europe/Prague", "still said in Support");
    // Cleared where they are, no other workspace says it for them.
    let cleared = p.ok(p.put(&own, &c.rahul, json!({"about": "Here now and then."})))["profile"].clone();
    assert_eq!((&cleared["zone"], &cleared["hours"]), (&Value::Null, &Value::Null));
    for who in [&c.priya, &c.outsider] {
        assert_eq!((&seen(who)["zone"], &seen(who)["hours"]), (&Value::Null, &Value::Null));
    }
}
