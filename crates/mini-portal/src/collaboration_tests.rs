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

/// What a refused save says: the field and what a teammate put there.
fn newer(r: (u16, serde_json::Value)) -> (String, serde_json::Value) {
    assert_eq!(r.0, 409, "{}", r.1);
    let detail = &r.1["error"]["detail"];
    assert_eq!(detail["reason"], "field_conflict", "{}", r.1);
    (detail["field"].as_str().unwrap().to_string(), detail["current"].clone())
}

#[test]
fn two_people_who_edit_a_project_do_not_wipe_each_other() {
    let p = start();
    let c = crew(&p);
    let path = format!("/projects/{}", c.w.project);
    p.ok(p.put(&format!("{path}/members"), &c.w.op, json!({"members": [{"userId": c.rahul_id, "role": "manager"}]})));
    let was = json!({"name": p.ok(p.get(&path, &c.rahul))["project"]["name"], "description": "", "targetDate": null, "leadUserId": null});
    // Priya and Rahul both opened it as `was`. What only one of them changed goes through.
    p.ok(p.patch(&path, &c.priya, json!({"description": "One\nTwo\nThree", "base": was})));
    p.ok(p.patch(&path, &c.rahul, json!({"targetDate": "2027-02-01", "base": was})));
    // The same field: refused with what it has now, and nothing of the save is kept.
    let (field, now) = newer(p.patch(&path, &c.rahul, json!({"description": "Mine", "leadUserId": c.rahul_id, "base": was})));
    assert_eq!((field.as_str(), now), ("description", json!("One\nTwo\nThree")));
    assert_eq!(p.ok(p.get(&path, &c.rahul))["project"]["leadUserId"], json!(null));
    let two = p.patch(&path, &c.rahul, json!({"description": "Mine", "targetDate": null, "name": "Mine too", "base": {"description": "", "targetDate": "2026-01-01", "name": was["name"]}}));
    assert_eq!(two.1["error"]["detail"]["conflicts"], json!({"description": "One\nTwo\nThree", "targetDate": "2027-02-01"}), "every one of them is named");
    // Seen, and saved again.
    p.ok(p.patch(&path, &c.rahul, json!({"description": "ONE\nTwo\nThree", "base": {"description": "One\nTwo\nThree"}})));
    // Different lines of a longer text keep both.
    p.ok(p.patch(&path, &c.priya, json!({"description": "One\nTwo\nTHREE", "base": {"description": "One\nTwo\nThree"}})));
    let project = p.ok(p.get(&path, &c.rahul))["project"].clone();
    assert_eq!((&project["description"], &project["targetDate"]), (&json!("ONE\nTwo\nTHREE"), &json!("2027-02-01")));
    // The same answer twice is no conflict, and an older window, which sends no base, saves as before.
    p.ok(p.patch(&path, &c.rahul, json!({"targetDate": "2027-02-01", "base": was})));
    p.ok(p.patch(&path, &c.rahul, json!({"description": "Old window"})));
    assert_eq!(p.ok(p.get(&path, &c.priya))["project"]["description"], "Old window");
}

#[test]
fn a_milestone_and_a_workspace_refuse_a_stale_field_only() {
    let p = start();
    let c = crew(&p);
    let made = p.ok(p.post(&format!("/projects/{}/milestones", c.w.project), &c.priya, json!({"title": "Beta", "dueDate": "2027-01-10"})))["milestone"].clone();
    let path = format!("/milestones/{}", made["id"].as_str().unwrap());
    p.ok(p.patch(&path, &c.priya, json!({"dueDate": "2027-01-20", "base": made})));
    assert_eq!(newer(p.patch(&path, &c.w.op, json!({"dueDate": null, "base": made}))), ("dueDate".into(), json!("2027-01-20")));
    p.ok(p.patch(&path, &c.w.op, json!({"title": "Beta 1", "status": "closed", "base": made})));
    let m = p.ok(p.patch(&path, &c.w.op, json!({"dueDate": null, "base": {"dueDate": "2027-01-20"}})))["milestone"].clone();
    assert_eq!((&m["title"], &m["dueDate"], &m["status"]), (&json!("Beta 1"), &json!(null), &json!("closed")));

    let path = format!("/workspaces/{}", c.w.eng);
    p.ok(p.patch(&path, &c.priya, json!({"description": "Builds it", "base": {"description": ""}})));
    assert_eq!(newer(p.patch(&path, &c.w.op, json!({"description": "Ships it", "base": {"description": ""}}))), ("description".into(), json!("Builds it")));
    p.ok(p.patch(&path, &c.w.op, json!({"name": "Engineers", "base": {"name": p.ok(p.get(&path, &c.w.op))["workspace"]["name"]}})));
    p.ok(p.patch(&path, &c.w.op, json!({"description": "Ships it"})));
}

#[test]
fn board_columns_and_app_settings_are_not_saved_over_a_teammates() {
    let p = start();
    let c = crew(&p);
    let board = format!("/projects/{}/board", c.w.project);
    let config = format!("/projects/{}/apps/dev.mini.teamboard/config", c.w.project);
    let shown = p.ok(p.get(&board, &c.priya))["board"].clone();
    let with = |cols: &serde_json::Value, name: &str| {
        let mut cols = cols.as_array().unwrap().clone();
        cols.push(json!({"id": name.to_lowercase(), "name": name}));
        json!(cols)
    };
    let hers = with(&shown["columns"], "Legal");
    p.ok(p.put(&config, &c.priya, json!({"values": {"onboarded": true, "columns": hers}, "base": {"columns": shown["columns"]}})));
    // He opened the settings before that, on either route.
    let his = with(&shown["columns"], "Blocked");
    assert_eq!(newer(p.put(&config, &c.w.op, json!({"values": {"onboarded": true, "columns": his}, "base": {"columns": shown["columns"]}}))), ("columns".into(), hers.clone()));
    assert_eq!(newer(p.put(&config, &c.w.op, json!({"values": {"columns": null}, "base": {"columns": shown["columns"]}}))).1, hers, "a reset takes nothing back unseen either");
    assert_eq!(newer(p.put(&board, &c.w.op, json!({"columns": shown["columns"], "base": {"columns": shown["columns"]}}))), ("columns".into(), hers.clone()));
    // Another setting of the same board, the default one as the board shows it, and a level that a window did not name in `base`.
    p.ok(p.put(&config, &c.w.op, json!({"values": {"fields": [{"id": "qa", "name": "QA", "type": "number", "min": 1}]}, "base": {"fields": shown["fields"], "columns": shown["columns"]}})));
    let fields = p.ok(p.get(&board, &c.priya))["board"]["fields"].clone();
    // A browser writes 1.0 as 1.
    let mut read = fields.clone();
    read[0]["min"] = json!(1);
    p.ok(p.put(&config, &c.priya, json!({"values": {"fields": []}, "base": {"fields": read}})));
    // Seen, and saved again; and an older window as before.
    let both = with(&hers, "Blocked");
    p.ok(p.put(&config, &c.w.op, json!({"values": {"columns": both}, "base": {"columns": hers}})));
    assert_eq!(p.ok(p.get(&board, &c.priya))["board"]["columns"], both);
    p.ok(p.put(&board, &c.w.op, json!({"columns": shown["columns"]})));
    assert_eq!(p.ok(p.get(&board, &c.priya))["board"]["columns"], shown["columns"]);
}

#[test]
fn settings_inherited_from_above_are_compared_with_what_the_level_shows() {
    let p = start();
    let c = crew(&p);
    let shown = p.ok(p.get(&format!("/projects/{}/board", c.w.project), &c.priya))["board"]["columns"].clone();
    let workspace = format!("/workspaces/{}/apps/dev.mini.teamboard/config", c.w.eng);
    let theirs = json!([{"id": "todo", "name": "To do"}, {"id": "done", "name": "Finished"}]);
    p.ok(p.put(&workspace, &c.w.op, json!({"values": {"columns": theirs}, "base": {"columns": shown}})));
    // The project followed the workspace when its settings were opened, so the columns on the screen have changed since.
    let project = format!("/projects/{}/apps/dev.mini.teamboard/config", c.w.project);
    let mine = json!([{"id": "todo", "name": "Next"}, {"id": "done", "name": "Done"}]);
    assert_eq!(newer(p.put(&project, &c.priya, json!({"values": {"columns": mine}, "base": {"columns": shown}}))).1, theirs);
    p.ok(p.put(&project, &c.priya, json!({"values": {"columns": mine}, "base": {"columns": theirs}})));
}

#[test]
fn how_people_join_whom_we_write_to_and_policies_refuse_a_stale_save() {
    let p = start();
    let c = crew(&p);
    let access = format!("/orgs/{}/access", c.w.org);
    let was = p.ok(p.get(&access, &c.w.op))["access"].clone();
    p.ok(p.put(&access, &c.w.op, json!({"allowedDomains": ["acme.example.com"], "base": was})));
    assert_eq!(newer(p.put(&access, &c.w.op, json!({"allowedDomains": ["other.example.com"], "base": was}))), ("allowedDomains".into(), json!(["acme.example.com"])));
    p.ok(p.put(&access, &c.w.op, json!({"joinMode": "domain_request", "base": was})));
    let now = p.ok(p.put(&access, &c.w.op, json!({"allowedDomains": ["other.example.com"]})))["access"].clone();
    assert_eq!((&now["joinMode"], &now["allowedDomains"]), (&json!("domain_request"), &json!(["other.example.com"])));

    let mail = format!("/orgs/{}/federation", c.w.org);
    let first = p.ok(p.put(&format!("{mail}?expectedUpdatedAt=0"), &c.w.op, json!({"enabled": true, "allow": ["partner.example.com"], "deny": []})))["policy"].clone();
    let (field, current) = newer(p.put(&format!("{mail}?expectedUpdatedAt=0"), &c.w.op, json!({"enabled": false, "allow": [], "deny": []})));
    assert_eq!((field.as_str(), &current["allow"], &current["updatedAt"]), ("policy", &first["allow"], &first["updatedAt"]));
    p.ok(p.put(&format!("{mail}?expectedUpdatedAt={}", first["updatedAt"]), &c.w.op, json!({"enabled": false, "allow": [], "deny": []})));
    p.ok(p.put(&mail, &c.w.op, json!({"enabled": true, "allow": [], "deny": []})));

    let policy = format!("/orgs/{}/policies/publishing", c.w.org);
    let draft = p.ok(p.put(&format!("{policy}?expectedUpdatedAt=0"), &c.w.op, json!({"json": {"memberShare": true}})))["policy"].clone();
    let (field, current) = newer(p.put(&format!("{policy}?expectedUpdatedAt=0"), &c.w.op, json!({"json": {"memberShare": false}})));
    assert_eq!((field.as_str(), &current["json"]), ("policy", &json!({"memberShare": true})));
    p.ok(p.put(&format!("{policy}?expectedUpdatedAt={}", draft["publishedAt"]), &c.w.op, json!({"json": {"memberShare": false}})));
    // Publishing says which draft was looked at, too.
    assert_eq!(newer(p.post(&format!("{policy}/publish?expectedUpdatedAt={}", draft["publishedAt"]), &c.w.op, json!({}))).1["json"], json!({"memberShare": false}));
    let now = p.ok(p.put(&policy, &c.w.op, json!({"json": {"memberShare": true}})))["policy"]["publishedAt"].clone();
    p.ok(p.post(&format!("{policy}/publish?expectedUpdatedAt={now}"), &c.w.op, json!({})));
}
