//! End-to-end tests against a real portal and SQLite database.
// The shared fixture is also compiled into `relay_tests` and the integration tests; each
// compilation unit keeps its own copy of the fixture state, so the duplicate load is intended.
#[allow(clippy::duplicate_mod)]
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

/// Prompt 22: one inbox for an assignment, a review request and a mention, each kept once per piece of work.
#[test]
fn inbox_brings_together_assignment_review_and_mention_once_per_work() {
    let p = start();
    let c = crew(&p);
    let inbox = format!("/orgs/{}/notifications", c.w.org);
    let rows = |token: &str| p.ok(p.get(&inbox, token))["notifications"].as_array().unwrap().clone();
    let kinds = |token: &str| rows(token).iter().map(|n| n["kind"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let tasks = format!("/workspaces/{}/tasks", c.w.eng);
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();

    // a task assigned twice to Priya is one row, refreshed (unread again) rather than copied
    let assigned = p.ok(p.post(&tasks, &c.rahul, json!({"title":"Ship it"})))["task"]["id"].as_str().unwrap().to_string();
    let to_priya = json!({"assignee": format!("user:{priya_id}")});
    p.ok(p.patch(&format!("/tasks/{assigned}"), &c.rahul, to_priya.clone()));
    let first = rows(&c.priya);
    assert_eq!(first.len(), 1);
    assert_eq!(first[0]["kind"], "task_assigned");
    assert_eq!(first[0]["taskId"], assigned.as_str());
    let row = first[0]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("{inbox}/{row}/read"), &c.priya, json!({})));
    p.ok(p.patch(&format!("/tasks/{assigned}"), &c.rahul, json!({"assignee": null})));
    p.ok(p.patch(&format!("/tasks/{assigned}"), &c.rahul, to_priya));
    let again = rows(&c.priya);
    assert_eq!(again.len(), 1, "a repeated assignment is the same row");
    assert!(again[0]["readAt"].is_null(), "and it is unread again");
    assert!(again[0].get("via").is_none(), "a person's own assignment names nothing else");

    // one that a team's rule or an agent makes for somebody says so, however it is made, and settles like any other
    p.ok(p.patch(&format!("/tasks/{assigned}"), &c.rahul, json!({"assignee": null})));
    p.ok(p.patch(&format!("/tasks/{assigned}"), &c.rahul, json!({"assignee": format!("user:{priya_id}"), "via": "Team rule"})));
    assert_eq!((rows(&c.priya).len(), rows(&c.priya)[0]["via"].as_str()), (1, Some("Team rule")));
    p.ok(p.patch(&format!("/tasks/{assigned}"), &c.rahul, json!({"assignee": null})));
    let settled = rows(&c.priya);
    assert_eq!((settled[0]["settled"].as_bool(), settled[0].get("via")), (Some(true), None));
    assert!(settled[0]["readAt"].is_i64());
    let made = p.ok(p.post(&tasks, &c.rahul, json!({"title":"Check it","assignee": format!("user:{priya_id}"),"via":"Team rule"})))["task"]["id"].as_str().unwrap().to_string();
    assert!(rows(&c.priya).iter().any(|n| n["taskId"] == made.as_str() && n["via"] == "Team rule"));
    p.ok(p.delete(&format!("/tasks/{made}"), &c.rahul));

    // a review request reaches everyone who can decide it (Priya, workspace admin; the org owner), once per task,
    // and never the asker, a guest or someone outside the workspace
    let risky = p.ok(p.post(&tasks, &c.rahul, json!({"title":"Deploy","risk":"high"})))["task"]["id"].as_str().unwrap().to_string();
    for _ in 0..3 {
        p.ok(p.post(&format!("/tasks/{risky}/request-approval"), &c.rahul, json!({"note":"Ready"})));
    }
    let review = |token: &str| rows(token).into_iter().filter(|n| n["kind"] == "review_requested").collect::<Vec<_>>();
    assert_eq!(review(&c.priya).len(), 1);
    assert_eq!(review(&c.priya)[0]["taskId"], risky.as_str());
    assert_eq!(review(&c.priya)[0]["workspaceId"], c.w.eng.as_str());
    assert_eq!(review(&c.w.op).len(), 1);
    assert!(review(&c.rahul).is_empty());
    assert!(rows(&c.lena).is_empty());
    assert!(rows(&c.outsider).is_empty());

    // a mention, twice in one comment, is one row; the inbox now holds all three kinds of work
    let comments = format!("/tasks/{risky}/comments");
    p.ok(p.post(&comments, &c.rahul, json!({"body": format!("@{{{priya_id}}} see the plan, @{{{priya_id}}}")})));
    let mut all = kinds(&c.priya);
    all.sort();
    assert_eq!(all, ["review_requested", "task", "task_assigned"]);

    // once decided, the review request is no longer something to do: it leaves every decider's queue
    p.ok(p.post(&format!("/tasks/{risky}/approve"), &c.priya, json!({})));
    assert!(review(&c.priya).is_empty());
    assert!(review(&c.w.op).is_empty());
    // asking again (after an edit) brings back exactly one row
    p.ok(p.post(&format!("/tasks/{risky}/request-approval"), &c.rahul, json!({})));
    assert_eq!(review(&c.priya).len(), 1);

    // an item the reader can no longer open is not offered: a deleted task takes its rows with it
    assert_eq!(p.delete(&format!("/tasks/{assigned}"), &c.rahul).0 / 100, 2);
    assert!(rows(&c.priya).iter().all(|n| n["taskId"] != assigned.as_str()));

    // another organisation's inbox is not Priya's to read
    let other = p.ok(p.post("/orgs", &c.rahul, json!({"name":"Side","slug":"side"})))["org"]["id"].as_str().unwrap().to_string();
    assert!(p.get(&format!("/orgs/{other}/notifications"), &c.priya).0 >= 400);
    assert!(p.ok(p.get(&format!("/orgs/{other}/notifications"), &c.rahul))["notifications"].as_array().unwrap().is_empty());
}

#[test]
fn reviewed_checklist_rejects_the_other_team_and_preserves_a_fresh_merge() {
    let p = start();
    let c = crew(&p);
    let config = format!("/workspaces/{}/apps/dev.mini.teamboard/config", c.w.eng);
    p.ok(p.put(&config, &c.w.op, json!({"values":{"fields":[{"id":"qa","name":"QA notes","type":"text"}]}})));
    let id = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.priya,
        json!({"title":"Release checklist","notes":"Before review","fields":{"qa":"Pending"}})))["task"]["id"]
        .as_str().unwrap().to_owned();
    let path = format!("/tasks/{id}");
    let a = p.ok(p.get(&path, &c.priya))["reviewedRevision"].clone();
    let b = p.ok(p.get(&path, &c.rahul))["reviewedRevision"].clone();
    assert_eq!(
        p.patch(&path, &c.rahul, json!({"title":"Not my review","reviewedRevision":a})).0,
        409
    );
    let first = p.ok(p.patch(&path, &c.priya, json!({"title":"Reviewed release checklist","reviewedRevision":a})));
    assert_eq!(first["task"]["title"], "Reviewed release checklist");
    let stale = p.patch(&path, &c.rahul, json!({"notes":"New QA evidence","reviewedRevision":b}));
    assert_eq!(stale.0, 409);
    assert_eq!(stale.1["error"]["detail"]["reason"], "reviewed_task_changed");
    assert_eq!(p.ok(p.get(&path, &c.rahul))["task"]["notes"], "Before review");
    let fresh = p.ok(p.get(&path, &c.rahul))["reviewedRevision"].clone();
    let merged = p.ok(p.patch(&path, &c.rahul, json!({"notes":"New QA evidence","reviewedRevision":fresh})));
    assert_eq!(merged["task"]["title"], "Reviewed release checklist");
    assert_eq!(merged["task"]["notes"], "New QA evidence");
    let replay = p.patch(&path, &c.rahul, json!({"notes":"New QA evidence","reviewedRevision":fresh}));
    assert_eq!(replay.0, 409);
    let before_removed = p.ok(p.get(&path, &c.rahul))["reviewedRevision"].clone();
    p.ok(p.put(&config, &c.w.op, json!({"values":{"fields":[]}})));
    assert_eq!(p.patch(&path, &c.rahul, json!({"fields":{"qa":"Passed"},"reviewedRevision":before_removed})).0, 409);
    let before_loss = p.ok(p.get(&path, &c.rahul))["reviewedRevision"].clone();
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", c.w.eng, c.rahul_id), &c.w.op));
    assert!(matches!(p.patch(&path, &c.rahul, json!({"notes":"No longer entitled","reviewedRevision":before_loss})).0, 403 | 404));
    assert_eq!(p.ok(p.get(&path, &c.priya))["task"]["notes"], "New QA evidence");
}

#[test]
fn simultaneous_reviewed_saves_do_not_overwrite_the_winner() {
    let p = start();
    let c = crew(&p);
    let task = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.priya,
        json!({"title":"Shared release checklist"})));
    let path = format!("/tasks/{}", task["task"]["id"].as_str().unwrap());
    let a = p.ok(p.get(&path, &c.priya))["reviewedRevision"].clone();
    let b = p.ok(p.get(&path, &c.rahul))["reviewedRevision"].clone();
    let start = std::sync::Barrier::new(2);
    let results = std::thread::scope(|s| {
        let x = s.spawn(|| {
            start.wait();
            p.patch(&path, &c.priya, json!({"notes":"Release approved","reviewedRevision":a}))
        });
        let y = s.spawn(|| {
            start.wait();
            p.patch(&path, &c.rahul, json!({"notes":"Release blocked","reviewedRevision":b}))
        });
        [x.join().unwrap(), y.join().unwrap()]
    });
    assert_eq!(results.iter().filter(|r| r.0 == 409).count(), 1);
    let winner = results.iter().find(|r| r.0 == 200).unwrap();
    assert_eq!(p.ok(p.get(&path, &c.priya))["task"]["notes"], winner.1["task"]["notes"]);
}
