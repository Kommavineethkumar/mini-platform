//! End-to-end tests against a real portal and SQLite database.
#[path = "../tests/common/mod.rs"]
pub(crate) mod common;
use common::*;
use serde_json::json;

#[test]
fn threads_reactions_mentions_and_concurrent_task_edits_are_scoped() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(
        &format!("/workspaces/{}/tasks", c.w.eng),
        &c.priya,
        json!({"title":"Design","notes":"one\ntwo\nthree"}),
    ))["task"]
        .clone();
    let id = task["id"].as_str().unwrap();
    let comments = format!("/tasks/{id}/comments");
    let first = p.ok(p.post(
        &comments,
        &c.priya,
        json!({"body":format!("Review this @{{{}}}",c.rahul_id)}),
    ))["comment"]
        .clone();
    let parent = first["id"].as_str().unwrap();
    let reply = p.ok(p.post(
        &comments,
        &c.rahul,
        json!({"body":"Looks good","parentId":parent}),
    ));
    assert_eq!(reply["comment"]["thread"]["parentId"], parent);
    let reaction = format!("{comments}/{parent}/reactions");
    assert_eq!(
        p.ok(p.post(&reaction, &c.rahul, json!({"emoji":"👍"})))["reactions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert_eq!(
        p.ok(p.post(&reaction, &c.rahul, json!({"emoji":"👍"})))["reactions"],
        json!([])
    );
    assert_eq!(p.post(&reaction, &c.outsider, json!({"emoji":"👍"})).0, 404);
    let inbox = format!("/orgs/{}/notifications", c.w.org);
    let notifications = p.ok(p.get(&inbox, &c.rahul));
    assert_eq!(notifications["notifications"].as_array().unwrap().len(), 1);
    assert_eq!(p.ok(p.get(&inbox, &c.outsider))["notifications"], json!([]));
    let notification = notifications["notifications"][0]["id"].as_str().unwrap();
    p.ok(p.post(&format!("{inbox}/{notification}/read"), &c.rahul, json!({})));
    assert!(p.ok(p.get(&inbox, &c.rahul))["notifications"][0]["readAt"].is_number());
    p.ok(p.call(
        "PATCH",
        &format!("/tasks/{id}"),
        Some(&c.priya),
        Some(json!({"base":task,"notes":"ONE\ntwo\nthree"})),
    ));
    let merged = p.ok(p.call(
        "PATCH",
        &format!("/tasks/{id}"),
        Some(&c.rahul),
        Some(json!({"base":task,"notes":"one\ntwo\nTHREE","title":"Updated"})),
    ));
    assert_eq!(merged["task"]["notes"], "ONE\ntwo\nTHREE");
    assert_eq!(
        p.call(
            "PATCH",
            &format!("/tasks/{id}"),
            Some(&c.priya),
            Some(json!({"base":task,"title":"Other title"}))
        )
        .0,
        409
    );
}

#[test]
fn field_versions_only_advance_for_changed_fields_and_stale_line_edits_merge() {
    let p = start();
    let c = crew(&p);
    let room = format!(
        "/orgs/{}/collab/workspace/{}/dev.mini.teamboard/board",
        c.w.org, c.w.eng
    );
    let base = json!({"title":"Design","notes":"one\ntwo\nthree"});
    p.ok(p.post(
        &format!("{room}/ops"),
        &c.priya,
        json!({"ops":[{"op":"set","id":"card","ifSeq":0,"value":base}]}),
    ));
    p.ok(p.post(&format!("{room}/ops"),&c.priya,json!({"ops":[{"op":"set","id":"card","ifSeq":1,"value":{"title":"Renamed","notes":"one\ntwo\nthree"}}]})));
    let before = p.ok(p.get(&room, &c.rahul));
    assert_eq!(
        before["entries"]["card"]["fieldVersions"],
        json!({"title":2,"notes":1})
    );
    let merged=p.ok(p.post(&format!("{room}/ops"),&c.rahul,json!({"ops":[{"op":"set","id":"card","ifSeq":1,"base":base,"value":{"title":"Design","notes":"one\ntwo\nTHREE"}}]})));
    assert_eq!(merged["rejected"], json!([]));
    assert_eq!(merged["applied"][0]["value"]["title"], "Renamed");
    let after = p.ok(p.get(&room, &c.rahul));
    assert_eq!(
        after["entries"]["card"]["fieldVersions"],
        json!({"title":2,"notes":3})
    );
    let conflict=p.ok(p.post(&format!("{room}/ops"),&c.rahul,json!({"ops":[{"op":"set","id":"card","ifSeq":1,"base":base,"value":{"title":"Conflicting rename","notes":"one\ntwo\nthree"}}]})));
    assert_eq!(conflict["rejected"][0]["code"], "conflict");
}
