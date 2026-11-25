//! `GET /orgs/{org}/events`: live SSE, replay by cursor, JSON poll fallback and strict visibility.

mod common;
use common::*;
use serde_json::{json, Value};
use std::time::Duration;

fn events_path(org: &str) -> String {
    format!("/orgs/{org}/events")
}

fn types(frames: &[SseFrame]) -> Vec<String> {
    frames.iter().map(|f| f.event.clone()).collect()
}

fn poll_types(v: &Value) -> Vec<String> {
    v["events"].as_array().unwrap().iter().map(|e| e["type"].as_str().unwrap().to_string()).collect()
}

/// An org-wide event every member sees: used as the "everything before this has been delivered" marker.
fn marker(p: &TestPortal, c: &Crew, name: &str) {
    p.ok(p.post(&format!("/orgs/{}/skills", c.w.org), &c.w.op, json!({"name": name, "body": format!("body of {name}")})));
}

#[test]
fn live_stream_carries_board_task_policy_and_skill_changes_in_order() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let ws = format!("/workspaces/{}", c.w.eng);
    // the crew's joins are events too (ruling 20); this test reads what comes after them
    let base = head(&p, org, &c.rahul);
    let s = p.sse(&events_path(org), &c.rahul, Some(&base.to_string()));
    assert_eq!(s.status, 200);
    assert!(s.content_type.starts_with("text/event-stream"), "{}", s.content_type);
    let ready = s.next_event(WAIT).expect("ready");
    assert_eq!(ready.event, "ready");
    assert_eq!(ready.json()["head"], base);
    assert_eq!(ready.json()["orgId"], org.as_str());

    let t = p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": "Ship it"})));
    let id = t["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"notes": "soon"})));
    p.ok(p.post(&format!("/tasks/{id}/move"), &c.rahul, json!({"column": "doing"})));
    p.ok(p.post(&format!("/tasks/{id}/comments"), &c.rahul, json!({"body": "on it"})));
    p.ok(p.put(&format!("{ws}/board"), &c.priya, json!({"columns": [{"id": "todo", "name": "To do"}, {"id": "doing", "name": "Doing"}]})));
    p.ok(p.delete(&format!("/tasks/{id}"), &c.rahul));
    p.ok(p.put(&format!("/orgs/{org}/policies/devices"), &c.w.op, json!({"approval": "auto"})));
    p.ok(p.post(&format!("/orgs/{org}/policies/devices/publish"), &c.w.op, json!({})));
    marker(&p, &c, "done");

    let got = s.collect_until("skill.published", WAIT).expect("all events arrive");
    assert_eq!(
        types(&got),
        [
            "task.created", "task.updated", "task.moved", "task.commented", "appconfig.updated", "board.updated", "task.deleted",
            "policy.published", "skill.published"
        ]
    );
    // ids are the per-org sequence, one after another from the head
    let seqs: Vec<u64> = got.iter().map(|f| f.id.as_ref().unwrap().parse().unwrap()).collect();
    assert_eq!(seqs, (base + 1..=base + 9).collect::<Vec<u64>>());
    let created = got[0].json();
    assert_eq!(created["seq"], base + 1);
    assert_eq!(created["type"], "task.created");
    assert_eq!(created["orgId"], org.as_str());
    assert_eq!(created["target"], json!({"kind": "task", "id": id}));
    assert_eq!(created["scope"], json!({"kind": "workspace", "workspaceId": c.w.eng}));
    assert_eq!(created["data"]["title"], "Ship it");
    assert_eq!(got[2].json()["data"]["to"], "Doing");
    assert_eq!(got[4].json()["data"]["level"], "workspace");
    assert_eq!(got[7].json()["data"]["area"], "devices");
    assert_eq!(got[8].json()["scope"], json!({"kind": "org"}));
}

#[test]
fn poll_and_resume_cursors_replay_exactly_the_missed_events() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let ws = format!("/workspaces/{}", c.w.eng);
    // no cursor: nothing to replay, the response says where "now" is (after the crew's joins, which are events too)
    let now = p.ok(p.get(&events_path(org), &c.rahul));
    let b = now["cursor"].as_u64().unwrap();
    assert_eq!(now["events"].as_array().unwrap().len(), 0);

    for n in 1..=4 {
        p.ok(p.post(&format!("{ws}/tasks"), &c.rahul, json!({"title": format!("task {n}")})));
    }
    marker(&p, &c, "skill-a");
    let all = p.ok(p.get(&format!("{}?since={b}", events_path(org)), &c.rahul));
    assert_eq!(poll_types(&all), ["task.created", "task.created", "task.created", "task.created", "skill.published"]);
    assert_eq!((all["cursor"].as_u64(), all["head"].as_u64(), all["hasMore"].as_bool()), (Some(b + 5), Some(b + 5), Some(false)));
    assert_eq!(all["resync"], false);
    assert!(all["epoch"].as_i64().unwrap() > 0);

    // paging: limit 2 moves the cursor by two and says there is more
    let page1 = p.ok(p.get(&format!("{}?since={b}&limit=2", events_path(org)), &c.rahul));
    assert_eq!(page1["events"].as_array().unwrap().len(), 2);
    assert_eq!((page1["cursor"].as_u64(), page1["hasMore"].as_bool()), (Some(b + 2), Some(true)));
    let page2 = p.ok(p.get(&format!("{}?since={}&limit=10", events_path(org), page1["cursor"]), &c.rahul));
    assert_eq!(page2["events"][0]["seq"], b + 3);
    assert_eq!(page2["events"].as_array().unwrap().len(), 3);
    assert_eq!(page2["hasMore"], false);
    // caught up: an empty page, cursor unchanged
    let idle = p.ok(p.get(&format!("{}?since={}", events_path(org), b + 5), &c.rahul));
    assert_eq!((idle["events"].as_array().unwrap().len(), idle["cursor"].as_u64()), (0, Some(b + 5)));

    // a cursor from before a restart (ahead of the head) asks for a resync and returns nothing
    let stale = p.ok(p.get(&format!("{}?since=9999", events_path(org)), &c.rahul));
    assert_eq!((stale["resync"].as_bool(), stale["events"].as_array().unwrap().len(), stale["cursor"].as_u64()), (Some(true), 0, Some(b + 5)));

    // SSE resumes from Last-Event-ID: only the 4th and 5th are replayed, then live events follow
    let s = p.sse(&events_path(org), &c.rahul, Some(&(b + 3).to_string()));
    let ready = s.next_event(WAIT).unwrap();
    assert_eq!((ready.event.as_str(), ready.json()["head"].as_u64(), ready.json()["resync"].as_bool()), ("ready", Some(b + 5), Some(false)));
    let replay = [s.next_event(WAIT).unwrap(), s.next_event(WAIT).unwrap()];
    assert_eq!(replay.iter().map(|f| f.id.clone().unwrap()).collect::<Vec<_>>(), [(b + 4).to_string(), (b + 5).to_string()]);
    marker(&p, &c, "skill-b");
    let live = s.next_event(WAIT).unwrap();
    assert_eq!((live.event.as_str(), live.id.as_deref()), ("skill.published", Some((b + 6).to_string().as_str())));
    assert_eq!(live.json()["seq"], b + 6);
    // `?since=` works for SSE too, and a cursor ahead of the head is a resync
    let s2 = p.sse(&format!("{}?since={}", events_path(org), b + 100), &c.rahul, None);
    let frames = [s2.next_event(WAIT).unwrap(), s2.next_event(WAIT).unwrap()];
    assert_eq!(types(&frames), ["ready", "resync"]);
    assert_eq!(frames[1].json()["head"], b + 6);
}

#[test]
fn people_outside_a_workspace_or_project_never_get_its_task_events() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    // bob is in the org and in the Mini 1.4 project only (not in the Engineering workspace)
    let (bob, bob_id) = p.join(&c.w.op, org, "bob@acme.test", "member", &[]);
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members": [{"userId": bob_id, "role": "member"}]})));

    // the joins above are events too (ruling 20); this test reads the task events that come after them
    let base = head(&p, org, &c.w.op).to_string();
    let outsider = p.sse(&events_path(org), &c.outsider, Some(&base)); // Support only
    let project_member = p.sse(&events_path(org), &bob, Some(&base));
    let insider = p.sse(&events_path(org), &c.rahul, Some(&base)); // Engineering
    let guest = p.sse(&events_path(org), &c.lena, Some(&base)); // guest in Engineering: may read
    for s in [&outsider, &project_member, &insider, &guest] {
        assert_eq!(s.next_event(WAIT).unwrap().event, "ready");
    }

    let in_ws = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.rahul, json!({"title": "workspace secret"})));
    let in_project = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.rahul, json!({"title": "project secret"})));
    let in_support = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.support), &c.outsider, json!({"title": "support ticket"})));
    p.ok(p.post(&format!("/tasks/{}/comments", in_project["task"]["id"].as_str().unwrap()), &c.rahul, json!({"body": "hidden comment"})));
    p.ok(p.put(&format!("/projects/{}/board", c.w.project), &c.priya, json!({"columns": [{"id": "todo", "name": "Backlog"}, {"id": "done", "name": "Done"}]})));
    p.ok(p.put(&format!("/workspaces/{}/apps/dev.mini.teamboard/config", c.w.eng), &c.w.op, json!({"values": {"fields": [{"id": "x", "name": "X", "type": "text"}]}})));
    marker(&p, &c, "everyone-sees-this");

    let seen = |s: &SseClient| -> Vec<(String, Value)> {
        s.collect_until("skill.published", WAIT).expect("marker arrives").into_iter().map(|f| (f.event.clone(), f.json())).collect()
    };
    let kinds = |v: &[(String, Value)]| v.iter().map(|(k, _)| k.clone()).collect::<Vec<_>>();

    let o = seen(&outsider);
    assert_eq!(kinds(&o), ["task.created", "skill.published"], "Support's own task and the org-wide marker only: {o:?}");
    assert_eq!(o[0].1["data"]["title"], "support ticket");
    let all_text = serde_json::to_string(&o).unwrap();
    assert!(!all_text.contains("secret") && !all_text.contains("hidden comment") && !all_text.contains(in_ws["task"]["id"].as_str().unwrap()));

    // bob sees the project's tasks and board, not the workspace-level ones
    let b = seen(&project_member);
    assert_eq!(kinds(&b), ["task.created", "task.commented", "appconfig.updated", "board.updated", "skill.published"], "{b:?}");
    assert_eq!(b[0].1["data"]["title"], "project secret");
    assert_eq!(b[0].1["scope"]["kind"], "project");

    // workspace members see everything in the workspace and its projects
    let i = seen(&insider);
    assert_eq!(
        kinds(&i),
        ["task.created", "task.created", "task.commented", "appconfig.updated", "board.updated", "appconfig.updated", "skill.published"],
        "{i:?}"
    );
    assert_eq!(seen(&guest).len(), 7, "a guest of the workspace reads its board");

    // the poll fallback applies the same rules
    let polled = |t: &str| poll_types(&p.ok(p.get(&format!("{}?since={base}", events_path(org)), t)));
    assert_eq!(polled(&c.outsider), ["task.created", "skill.published"]);
    assert_eq!(polled(&bob), ["task.created", "task.commented", "appconfig.updated", "board.updated", "skill.published"]);
    assert_eq!(polled(&c.rahul).len(), 7);
    // and an org admin sees all of it (org-level admins can read every workspace)
    assert_eq!(polled(&c.w.op).len(), 8);
    let _ = in_support;
}

#[test]
fn access_removed_mid_stream_stops_delivery_immediately() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let s = p.sse(&events_path(org), &c.rahul, None);
    s.next_event(WAIT).unwrap();
    p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.priya, json!({"title": "visible"})));
    assert_eq!(s.next_event(WAIT).unwrap().event, "task.created");
    // rahul leaves the Engineering workspace (only priya stays): later task events no longer reach his open stream
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.eng), &c.w.op, json!({"members": [{"userId": priya_id, "role": "admin"}]})));
    p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.priya, json!({"title": "after removal"})));
    marker(&p, &c, "after");
    let got = s.collect_until("skill.published", WAIT).unwrap();
    assert_eq!(types(&got), ["org.tree_changed", "skill.published"], "no task event after the removal: {got:?}");
    let change = got[0].json();
    assert_eq!(change["scope"], json!({"kind": "org"}));
    assert_eq!(change["target"], json!({"kind": "org", "id": org}));
    assert_eq!(change["data"], json!({}));
    assert!(change["actorId"].is_null());
}

#[test]
fn workspace_and_project_lifecycle_poll_respects_visibility() {
    let p = start();
    let c = crew(&p);
    let path = events_path(&c.w.org);
    let head = p.ok(p.get(&path, &c.w.op))["cursor"].as_u64().unwrap();
    let poll = |token: &str, since: u64| p.ok(p.get(&format!("{path}?since={since}"), token));
    let private = p.ok(p.post(&format!("/orgs/{}/workspaces", c.w.org), &c.w.op, json!({"name": "Planning"})));
    let private_id = private["workspace"]["id"].as_str().unwrap();
    p.ok(p.patch(&format!("/workspaces/{private_id}"), &c.w.op, json!({"name": "Planning renamed"})));
    let project = p.ok(p.post(&format!("/workspaces/{}/projects", c.w.eng), &c.w.op, json!({"name": "Review"})));
    let project_id = project["project"]["id"].as_str().unwrap();
    let bundle = p.ok(p.post(&format!("/projects/{project_id}/export"), &c.w.op, json!({"artifactIds": []})));
    let imported = p.ok(p.post(&format!("/workspaces/{}/project-imports", c.w.eng), &c.w.op,
        json!({"bundle": bundle, "identityMap": {}, "name": "Imported Review"})));
    let imported_id = imported["project"]["id"].as_str().unwrap();

    let owner = poll(&c.w.op, head);
    assert_eq!(poll_types(&owner), ["workspace.created", "workspace.updated", "project.created", "project.created", "project.imported"]);
    assert_eq!(owner["events"][0]["scope"]["workspaceId"], private_id);
    let engineer = poll(&c.rahul, head);
    assert_eq!(poll_types(&engineer), ["project.created", "project.created", "project.imported"]);
    assert_eq!(engineer["events"][1]["scope"], json!({"kind": "project", "workspaceId": c.w.eng, "projectId": imported_id}));
    assert_eq!(engineer["events"][2]["scope"], json!({"kind": "project", "workspaceId": null, "projectId": imported_id}));
    assert_eq!(engineer["events"][2]["data"], json!({}));
    assert!(poll_types(&poll(&c.outsider, head)).is_empty());

    let head = owner["cursor"].as_u64().unwrap();
    p.ok(p.delete(&format!("/projects/{imported_id}"), &c.w.op));
    p.ok(p.delete(&format!("/workspaces/{private_id}"), &c.w.op));
    for token in [&c.rahul, &c.outsider] {
        let page = poll(token, head);
        assert_eq!(poll_types(&page), ["org.tree_changed", "org.tree_changed"]);
        for event in page["events"].as_array().unwrap() {
            assert_eq!(event["scope"], json!({"kind": "org"}));
            assert_eq!(event["target"], json!({"kind": "org", "id": c.w.org}));
            assert!(event["actorId"].is_null());
            assert_eq!(event["data"], json!({}));
        }
    }
}

/// Assigning a task announces `task.assigned` to the task's scope, which always holds the assignee, and leaves a
/// `task_assigned` notification for whoever answers for the address, unless they assigned it themselves.
#[test]
fn assigning_a_task_announces_it_and_notifies_the_assignee() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    // bob is only in the Mini 1.4 project; olga (outsider) only in Support
    let (bob, bob_id) = p.join(&c.w.op, org, "bob@acme.test", "member", &[]);
    p.ok(p.put(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"members": [{"userId": bob_id, "role": "member"}]})));
    let rahul = c.rahul_id.clone();
    let tasks = format!("/projects/{}/tasks", c.w.project);
    let notes = |t: &str| p.ok(p.get(&format!("/orgs/{org}/notifications"), t))["notifications"].as_array().unwrap().clone();
    let assigned = |t: &str| -> Vec<Value> {
        p.ok(p.get(&format!("{}?since=0", events_path(org)), t))["events"].as_array().unwrap().iter().filter(|e| e["type"] == "task.assigned").cloned().collect()
    };

    // only registered bots take work, under their registered name; rahul gives bob's bot work, so the org shares bots
    p.ok(p.patch(&format!("/orgs/{org}"), &c.w.op, json!({"sharedBots": true})));
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &bob, json!({"address": format!("bot:{bob_id}/helper"), "name": "Helper"})));
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": format!("bot:{rahul}/triage"), "name": "Triage"})));
    let to_bob = p.ok(p.post(&tasks, &c.rahul, json!({"title": "Bob's", "assignee": format!("user:{bob_id}")})))["task"]["id"].as_str().unwrap().to_string();
    let to_bots = p.ok(p.post(&tasks, &c.rahul, json!({"title": "Bob's bot"})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.patch(&format!("/tasks/{to_bots}"), &c.rahul, json!({"assignee": format!("bot:{bob_id}/helper")})));
    // the same address again (another name asked for, which the registry overrides) is not a new assignment
    p.ok(p.patch(&format!("/tasks/{to_bots}"), &c.rahul, json!({"assignee": format!("bot:{bob_id}/helper"), "assigneeLabel": "Helper 2"})));
    // assigning yourself or your own bot announces it (a bot's host picks work up from the event) but notifies nobody
    p.ok(p.post(&tasks, &c.rahul, json!({"title": "Mine", "assignee": format!("user:{rahul}")})));
    p.ok(p.post(&tasks, &c.rahul, json!({"title": "My bot's", "assignee": format!("bot:{rahul}/triage")})));
    // no address, no announcement: unassigning, or a free-text agent
    p.ok(p.patch(&format!("/tasks/{to_bob}"), &c.rahul, json!({"assignee": null})));
    p.ok(p.post(&tasks, &c.rahul, json!({"title": "Agent's", "assignee": {"kind": "agent", "name": "Release agent"}})));

    let got = notes(&bob);
    assert_eq!(got.len(), 2, "{got:?}");
    let by_task = |id: &str| got.iter().find(|n| n["taskId"] == id).unwrap().clone();
    let n = by_task(&to_bob);
    assert_eq!((n["kind"].as_str(), n["assignee"].as_str()), (Some("task_assigned"), Some(format!("user:{bob_id}").as_str())));
    assert_eq!((n["title"].as_str(), n["sender"].as_str(), n["projectId"].as_str()), (Some("Bob's"), Some("rahul"), Some(c.w.project.as_str())));
    assert!(n["readAt"].is_null() && n.get("commentId").is_none());
    assert_eq!(by_task(&to_bots)["assignee"], format!("bot:{bob_id}/helper"), "a bot's assignment goes to its owner");
    assert!(notes(&c.rahul).is_empty(), "nobody is told about their own assignment");

    let events = assigned(&bob);
    let who: Vec<&str> = events.iter().map(|e| e["data"]["assignee"].as_str().unwrap()).collect();
    let (bob_user, bob_bot, me, my_bot) = (format!("user:{bob_id}"), format!("bot:{bob_id}/helper"), format!("user:{rahul}"), format!("bot:{rahul}/triage"));
    assert_eq!(who, [bob_user.as_str(), bob_bot.as_str(), me.as_str(), my_bot.as_str()]);
    let e = &events[1];
    assert_eq!((e["data"]["owner"].as_str(), e["data"]["assigneeLabel"].as_str()), (Some(bob_id.as_str()), Some("Helper")));
    assert_eq!((e["target"]["id"].as_str(), e["scope"]["kind"].as_str(), e["actorId"].as_str()), (Some(to_bots.as_str()), Some("project"), Some(rahul.as_str())));
    assert_eq!(assigned(&c.rahul).len(), 4, "the project's people see it like any task change");
    assert!(assigned(&c.outsider).is_empty(), "nobody outside the project");

    // the notification is read like a mention
    let id = by_task(&to_bob)["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/orgs/{org}/notifications/{id}/read"), &bob, json!({})));
    assert!(notes(&bob).iter().find(|n| n["id"] == id.as_str()).unwrap()["readAt"].is_number());
}

#[test]
fn admin_only_and_routed_events_reach_only_the_people_who_may_see_them() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let (sara, _) = p.join(&c.w.op, org, "sara@acme.test", "approver", &[&c.w.eng]);
    // the joins above are events too (ruling 20); this test reads what comes after them
    let base = head(&p, org, &c.w.op);
    let after = base.to_string();
    let admin = p.sse(&events_path(org), &c.w.op, Some(&after));
    let approver = p.sse(&events_path(org), &sara, Some(&after));
    let member = p.sse(&events_path(org), &c.rahul, Some(&after));
    for s in [&admin, &approver, &member] {
        assert_eq!(s.next_event(WAIT).unwrap().event, "ready");
    }

    // a device that has to wait for approval
    p.ok(p.put(&format!("/orgs/{org}/policies/devices"), &c.w.op, json!({"approval": "manual"})));
    p.ok(p.post(&format!("/orgs/{org}/policies/devices/publish"), &c.w.op, json!({})));
    let login = p.ok(p.call(
        "POST",
        "/auth/login",
        None,
        Some(json!({"email": "rahul@acme.test", "password": "correct horse", "device": {"name": "Laptop", "os": "linux", "miniVersion": "1.0.0"}})),
    ));
    assert_eq!(login["device"]["status"], "pending");
    let device_id = login["device"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/orgs/{org}/devices/{device_id}/approve"), &c.w.op, json!({})));

    // agent requests: one for admins, one for approvers
    let to_admin = p.ok(p.post(&format!("/orgs/{org}/agent-requests"), &c.rahul, json!({"summary": "push to main", "risk": "high"})));
    let to_approver = p.ok(p.post(&format!("/orgs/{org}/agent-requests"), &c.rahul, json!({"summary": "new host", "routedToRole": "approver"})));
    let id_admin = to_admin["request"]["id"].as_str().unwrap().to_string();
    let id_approver = to_approver["request"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/agent-requests/{id_approver}/decide"), &sara, json!({"decision": "deny"})));
    p.ok(p.post(&format!("/agent-requests/{id_admin}/decide"), &c.w.op, json!({"decision": "allow"})));
    marker(&p, &c, "end");

    let kinds = |s: &SseClient| types(&s.collect_until("skill.published", WAIT).unwrap());
    // admins: policy, the pending device and its decision, and both requests
    assert_eq!(
        kinds(&admin),
        [
            "policy.published", "device.pending", "device.decided", "agent_request.created", "agent_request.created",
            "agent_request.decided", "agent_request.decided", "skill.published"
        ]
    );
    // the approver: the policy, the request routed to approvers and its decision (not devices, not the admin request)
    assert_eq!(kinds(&approver), ["policy.published", "agent_request.created", "agent_request.decided", "skill.published"]);
    // the requester sees both his requests being raised and decided, but nothing about devices
    let m = member.collect_until("skill.published", WAIT).unwrap();
    assert_eq!(types(&m), ["policy.published", "agent_request.created", "agent_request.created", "agent_request.decided", "agent_request.decided", "skill.published"]);
    let decided = m.iter().find(|f| f.event == "agent_request.decided").unwrap().json();
    assert_eq!(decided["data"]["requestId"], id_approver.as_str());
    // a plain member who is not the requester sees none of it
    let (other, _) = p.join(&c.w.op, org, "nina@acme.test", "member", &[&c.w.eng]);
    let polled = p.ok(p.get(&format!("{}?since={base}", events_path(org)), &other));
    let polled = poll_types(&polled);
    // after those: her own join, which every member of the org may read
    assert_eq!(polled, ["policy.published", "skill.published", "invite.accept"]);
    let device_event = p.ok(p.get(&format!("{}?since=0", events_path(org)), &c.w.op));
    let pending = device_event["events"].as_array().unwrap().iter().find(|e| e["type"] == "device.pending").unwrap();
    assert_eq!(pending["data"]["deviceId"], device_id.as_str());
    assert_eq!(pending["data"]["name"], "Laptop");
}

#[test]
fn listing_decisions_follow_their_scope() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let (dev, _) = p.join(&c.w.op, org, "dev@acme.test", "developer", &[&c.w.eng]);
    let outsider = p.sse(&events_path(org), &c.outsider, None);
    let insider = p.sse(&events_path(org), &c.rahul, None);
    outsider.next_event(WAIT).unwrap();
    insider.next_event(WAIT).unwrap();

    let pkg = settings_package("dev.acme.events", json!([]));
    let up = p.ok(p.upload(&dev, &pkg, &[("scopeKind", "workspace"), ("scopeId", &c.w.eng)]));
    let listing = up["listing"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/listings/{listing}/decide"), &c.w.op, json!({"decision": "approve"})));
    let up2 = p.ok(p.upload(&dev, &settings_package("dev.acme.orgwide", json!([])), &[("scopeKind", "org"), ("scopeId", org)]));
    p.ok(p.post(&format!("/listings/{}/decide", up2["listing"]["id"].as_str().unwrap()), &c.w.op, json!({"decision": "approve"})));
    marker(&p, &c, "end");

    let i = insider.collect_until("skill.published", WAIT).unwrap();
    assert_eq!(types(&i), ["listing.decided", "listing.decided", "skill.published"]);
    assert_eq!(i[0].json()["data"]["decision"], "approve");
    assert_eq!(i[0].json()["scope"], json!({"kind": "workspace", "workspaceId": c.w.eng}));
    assert_eq!(i[1].json()["scope"], json!({"kind": "org"}));
    let o = outsider.collect_until("skill.published", WAIT).unwrap();
    assert_eq!(types(&o), ["listing.decided", "skill.published"], "only the org-scope decision: {o:?}");
    assert_eq!(o[0].json()["data"]["packageId"], "dev.acme.orgwide");
}

#[test]
fn keepalives_flow_and_a_dead_token_ends_the_stream() {
    let p = start();
    let c = crew(&p);
    p.portal.as_ref().unwrap().state().events().set_keepalive(Duration::from_millis(100));
    let s = p.sse(&events_path(&c.w.org), &c.rahul, None);
    assert_eq!(s.next_event(WAIT).unwrap().event, "ready");
    let frame = s.next(WAIT).expect("a keepalive arrives");
    assert_eq!(frame.comment.as_deref(), Some("keepalive"));
    // signing out kills the token; the stream notices on its next check and ends
    p.ok(p.post("/auth/logout", &c.rahul, json!({})));
    assert!(s.ended(WAIT), "the stream of a signed-out token ends");
    // an anonymous request, a non-member and a bad org are refused up front
    assert_eq!(p.call("GET", &events_path(&c.w.org), None, None).0, 401);
    let (stranger, _) = p.register("stranger@else.test", "Stranger", None);
    assert_eq!(p.get(&events_path(&c.w.org), &stranger).0, 404);
    assert_eq!(p.get("/orgs/org_missing/events", &c.priya).0, 404);
}

#[test]
fn shutdown_ends_open_streams_instead_of_hanging() {
    let mut p = start();
    let c = crew(&p);
    let s = p.sse(&events_path(&c.w.org), &c.rahul, None);
    assert_eq!(s.next_event(WAIT).unwrap().event, "ready");
    let portal = p.portal.take().unwrap();
    let started = std::time::Instant::now();
    p.rt.block_on(portal.shutdown());
    assert!(started.elapsed() < Duration::from_secs(5), "graceful shutdown finished despite an open stream");
    assert!(s.ended(WAIT), "the stream was closed by the server");
}

#[test]
fn concurrent_publishes_deliver_in_order_over_live_and_resumed_sse_streams() {
    let p = start();
    let c = crew(&p);
    let org = c.w.org.clone();
    let ws = c.w.eng.clone();
    let rahul_id = c.rahul_id.clone();

    let live = p.sse(&events_path(&org), &c.rahul, None);
    let ready = live.next_event(WAIT).unwrap();
    assert_eq!(ready.event, "ready");
    let head = ready.json()["head"].as_u64().unwrap();

    let hub = p.portal.as_ref().unwrap().state().events().clone();
    const THREADS: usize = 4;
    const PER_THREAD: usize = 60;
    const TOTAL: u64 = (THREADS * PER_THREAD) as u64;
    let barrier = std::sync::Arc::new(std::sync::Barrier::new(THREADS + 1));
    let mut handles = Vec::with_capacity(THREADS);
    for t in 0..THREADS {
        let hub = hub.clone();
        let org = org.clone();
        let ws = ws.clone();
        let actor = rahul_id.clone();
        let barrier = barrier.clone();
        handles.push(std::thread::spawn(move || {
            barrier.wait();
            for n in 0..PER_THREAD {
                hub.publish_collab_ops(mini_portal::events::CollabDraft {
                    org_id: org.clone(),
                    actor_id: actor.clone(),
                    workspace_id: ws.clone(),
                    project_id: None,
                    target_id: "dev.mini.teamboard/concurrent".into(),
                    data: json!({"t": t, "n": n}),
                });
            }
        }));
    }

    barrier.wait();
    // Subscribe mid-flight from before the concurrent writes to exercise the live + replay boundary.
    let resumed = p.sse(&events_path(&org), &c.rahul, Some(&head.to_string()));
    assert_eq!(resumed.next_event(WAIT).unwrap().event, "ready");

    for h in handles {
        h.join().unwrap();
    }

    let expected: Vec<u64> = (head + 1..=head + TOTAL).collect();
    for (name, client) in [("live", &live), ("resumed", &resumed)] {
        let mut seqs = Vec::with_capacity(TOTAL as usize);
        for _ in 0..TOTAL {
            let f = client
                .next_event(WAIT)
                .unwrap_or_else(|| panic!("{name} stream stopped after {} of {TOTAL} events", seqs.len()));
            seqs.push(f.id.as_deref().unwrap().parse::<u64>().unwrap());
        }
        assert_eq!(seqs, expected, "{name} SSE stream saw drop, duplicate, or inversion");
    }
}

/// The org's event head now, as `token` sees it: the cursor to poll what comes next from.
fn head(p: &TestPortal, org: &str, token: &str) -> u64 {
    p.ok(p.get(&events_path(org), token))["cursor"].as_u64().unwrap()
}

/// The events `token` may see after `since` (the JSON poll applies the same visibility as the live stream).
fn seen_after(p: &TestPortal, org: &str, token: &str, since: u64) -> Vec<Value> {
    p.ok(p.get(&format!("{}?since={since}&limit=500", events_path(org)), token))["events"].as_array().unwrap().clone()
}

fn kinds_in(events: &[Value], areas: &[&str]) -> Vec<String> {
    events
        .iter()
        .map(|e| e["type"].as_str().unwrap().to_string())
        .filter(|k| areas.iter().any(|a| k.split('.').next() == Some(*a)))
        .collect()
}

/// Ruling 20 b, e, f: member changes reach whoever may read the changed list by reloading it (the org's people: every
/// member; a workspace's or project's members: who can see it; the invite list: org owners and admins), carry only ids,
/// and a removed member gets nothing more.
#[test]
fn member_and_invite_changes_reach_only_the_readers_of_the_list_they_change() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let since = head(&p, org, &c.w.op);

    // bob joins with no workspace (invite.create for admins, invite.accept for the org), then is staffed;
    // his new title is no event for anyone (ruling 21a): a reload of the people list shows it to those who may see it
    let (bob, bob_id) = p.join(&c.w.op, org, "bob@acme.test", "member", &[]);
    p.ok(p.patch(&format!("/orgs/{org}/members/{}", c.rahul_id), &c.w.op, json!({"role": "developer"})));
    p.ok(p.patch(&format!("/orgs/{org}/members/{bob_id}"), &c.w.op, json!({"title": "Analyst"})));
    let invite = p.ok(p.post(&format!("/orgs/{org}/invites"), &c.w.op, json!({"email": "carol@acme.test", "role": "member"})));
    p.ok(p.delete(&format!("/orgs/{org}/invites/{}", invite["invite"]["id"].as_str().unwrap()), &c.w.op));
    p.ok(p.post(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"userId": bob_id, "role": "member"})));
    p.ok(p.post(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"userId": bob_id, "role": "member"})));
    let bob_saw = seen_after(&p, org, &bob, since);
    p.ok(p.delete(&format!("/orgs/{org}/members/{bob_id}"), &c.w.op));

    let areas = ["member", "invite", "workspace", "project"];
    let admin = seen_after(&p, org, &c.w.op, since);
    assert_eq!(
        kinds_in(&admin, &areas),
        ["invite.create", "invite.accept", "member.role", "invite.create", "invite.revoke", "workspace.members", "project.members", "member.remove"],
        "an org admin reads every list"
    );
    // olga (member, Support): the org's people and Support's members; no invites, no Engineering project
    assert_eq!(
        kinds_in(&seen_after(&p, org, &c.outsider, since), &areas),
        ["invite.accept", "member.role", "workspace.members", "member.remove"]
    );
    // rahul (Engineering): the org's people and the Engineering project's members; no invites, not Support's members
    assert_eq!(
        kinds_in(&seen_after(&p, org, &c.rahul, since), &areas),
        ["invite.accept", "member.role", "project.members", "member.remove"]
    );
    // bob, while a member, read what he could; once removed he cannot read the org's events at all
    assert_eq!(kinds_in(&bob_saw, &areas), ["invite.accept", "member.role", "workspace.members", "project.members"]);
    assert_eq!(p.get(&format!("{}?since={since}", events_path(org)), &bob).0, 401, "removal revokes his tokens");

    // only the kind and the scope's ids travel: no names, emails, roles or titles
    for e in admin.iter().filter(|e| areas.iter().any(|a| e["type"].as_str().unwrap().starts_with(&format!("{a}.")))) {
        assert_eq!(e["data"], json!({}), "{e}");
    }
    let text = serde_json::to_string(&admin).unwrap();
    for secret in ["carol@acme.test", "bob@acme.test", "Analyst", "developer"] {
        assert!(!text.contains(secret), "{secret} in {text}");
    }
    let ws_event = admin.iter().find(|e| e["type"] == "workspace.members").unwrap();
    assert_eq!(ws_event["scope"], json!({"kind": "workspace", "workspaceId": c.w.support}));
    let project_event = admin.iter().find(|e| e["type"] == "project.members").unwrap();
    assert_eq!(project_event["scope"], json!({"kind": "project", "projectId": c.w.project, "workspaceId": c.w.eng}));
}

/// Ruling 21 a, c: every org-wide kind reaches a guest only if a guest's reload of the same list shows the change. A guest
/// reads the org's people without titles or reporting lines (`people::member_json`), and no audience kind means "who gets
/// the full people view", so a title or manager change (`member.update`, `member.reports`) is no feed event at all.
#[test]
fn a_guest_hears_only_the_org_wide_changes_a_reload_shows_them() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let since = head(&p, org, &c.w.op);
    // lena is a guest (in Engineering); her open stream starts where the org is now
    let guest = p.sse(&events_path(org), &c.lena, Some(&since.to_string()));
    guest.next_event(WAIT).unwrap(); // ready
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();

    // erin joins and dave joins reporting to her (invite.accept twice; the title and reporting lines are member.update)
    let (_, erin_id) = p.join(&c.w.op, org, "erin@acme.test", "member", &[]);
    let (_, dave_id) = p.join(&c.w.op, org, "dave@acme.test", "member", &[]);
    p.ok(p.patch(&format!("/orgs/{org}/members/{}", c.rahul_id), &c.w.op, json!({"title": "Staff engineer", "managerUserId": priya_id})));
    p.ok(p.patch(&format!("/orgs/{org}/members/{dave_id}"), &c.w.op, json!({"managerUserId": erin_id})));
    // erin leaves: dave's reporting line moves (member.reports), and she is removed (member.remove)
    p.ok(p.delete(&format!("/orgs/{org}/members/{erin_id}"), &c.w.op));
    // a role, a planned offboarding, a domain join, the partner-review pilot and the federation policy
    p.ok(p.patch(&format!("/orgs/{org}/members/{}", c.rahul_id), &c.w.op, json!({"role": "developer"})));
    let leaves_at: i64 = 4_102_444_800_000; // in 2100: dave stays, offboarding
    p.ok(p.post(&format!("/orgs/{org}/members/{dave_id}/offboard"), &c.w.op, json!({"at": leaves_at})));
    p.ok(p.put(&format!("/orgs/{org}/access"), &c.w.op, json!({"joinMode": "domain_auto_join", "allowedDomains": ["acme.test"]})));
    let (_, zed) = p.register("zed@acme.test", "Zed", None);
    let zed_id = zed["user"]["id"].as_str().unwrap().to_string();
    p.ok(p.put(&format!("/orgs/{org}/partner-shares/pilot"), &c.w.op, json!({"enabled": true})));
    p.ok(p.put(&format!("/orgs/{org}/federation"), &c.w.op, json!({"enabled": true, "allow": [], "deny": []})));
    marker(&p, &c, "end");

    // the reports did move, and the audit log has both kinds: the feed leaves them out on purpose
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit"), &c.w.op)).to_string();
    assert!(audit.contains("member.reports") && audit.contains("member.update"), "{audit}");
    let areas = ["member", "invite", "partner_share", "federation"];
    let expected = ["invite.accept", "invite.accept", "member.remove", "member.role", "member.offboard", "member.auto_join", "partner_share.pilot", "federation.policy"];
    let live: Vec<String> = types(&guest.collect_until("skill.published", WAIT).unwrap())
        .into_iter()
        .filter(|k| areas.iter().any(|a| k.split('.').next() == Some(*a)))
        .collect();
    assert_eq!(live, expected, "the guest's open stream");
    assert_eq!(kinds_in(&seen_after(&p, org, &c.lena, since), &areas), expected, "the guest's poll");
    // nobody hears of a title or a reporting line, not even an org admin who could read them
    for reader in [&c.w.op, &c.rahul, &c.outsider, &c.lena] {
        let kinds = kinds_in(&seen_after(&p, org, reader, since), &["member"]);
        assert!(!kinds.iter().any(|k| k == "member.update" || k == "member.reports"), "{kinds:?}");
    }

    // what lena's reload shows for each kind she heard of; and that it never shows titles or reporting lines
    let people = |q: &str| p.ok(p.get(&format!("/orgs/{org}/members{q}"), &c.lena))["members"].as_array().unwrap().clone();
    let person = |q: &str, id: &str| people(q).into_iter().find(|m| m["userId"] == id).unwrap_or_else(|| panic!("{id} not in {q}"));
    for m in people("") {
        assert!(m.get("title").is_none() && m.get("managerUserId").is_none(), "{m}");
    }
    assert_eq!(person("", &c.rahul_id)["role"], "developer", "member.role");
    assert_eq!(person("?status=removed", &erin_id)["status"], "removed", "member.remove");
    let dave = person("", &dave_id);
    assert_eq!((dave["status"].as_str(), dave["offboardAt"].as_i64()), (Some("offboarding"), Some(leaves_at)), "member.offboard");
    assert_eq!(person("", &zed_id)["role"], "member", "member.auto_join");
    person("", &dave_id); // invite.accept: dave (and erin, above) are in the list
    let shares = p.ok(p.get(&format!("/orgs/{org}/partner-shares"), &c.lena));
    assert_eq!(shares["pilot"]["enabled"], true, "partner_share.pilot");
    let fed = p.ok(p.get(&format!("/orgs/{org}/federation"), &c.lena));
    assert_eq!(fed["policy"]["enabled"], true, "federation.policy");
}

/// Ruling 21 b: the invite list is for org owners and admins only (`ManageMembers`), so a join tells the org that someone
/// joined (the joiner is the actor) without the invite's id; the admins still get the invite's own events with it.
#[test]
fn an_accepted_invite_tells_the_org_who_joined_but_not_which_invite() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let since = head(&p, org, &c.w.op);
    let (bob, bob_id) = p.join(&c.w.op, org, "bob@acme.test", "member", &[]);
    let invites = p.ok(p.get(&format!("/orgs/{org}/invites"), &c.w.op)).to_string();
    let invite_id = seen_after(&p, org, &c.w.op, since)
        .into_iter()
        .find(|e| e["type"] == "invite.create")
        .map(|e| e["target"]["id"].as_str().unwrap().to_string())
        .unwrap();
    assert!(invites.contains(&invite_id), "the admins' invite.create names the invite they can list");

    for reader in [&c.w.op, &c.rahul, &c.outsider, &c.lena, &bob] {
        let seen = seen_after(&p, org, reader, since);
        let accept = seen.iter().find(|e| e["type"] == "invite.accept").expect("every member hears of the join");
        assert_eq!((accept["actorId"].as_str(), &accept["target"]), (Some(bob_id.as_str()), &json!({"kind": "invite", "id": ""})));
        let accept_text = accept.to_string();
        assert!(!accept_text.contains(&invite_id), "{accept_text}");
    }
    for reader in [&c.rahul, &c.outsider, &c.lena, &bob] {
        let text = serde_json::to_string(&seen_after(&p, org, reader, since)).unwrap();
        assert!(!text.contains(&invite_id), "a reader who cannot list invites got the invite id: {text}");
    }
}

/// Step 5 of the review: an open stream of someone removed from the org delivers nothing more, not even the
/// events of a workspace they were in (the workspace case is `access_removed_mid_stream_stops_delivery_immediately`).
#[test]
fn a_member_removed_from_the_org_gets_nothing_more_on_an_open_stream() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let (bob, bob_id) = p.join(&c.w.op, org, "bob@acme.test", "member", &[&c.w.eng]);
    let s = p.sse(&events_path(org), &bob, None);
    s.next_event(WAIT).unwrap(); // ready
    p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.priya, json!({"title": "before"})));
    assert_eq!(s.next_event(WAIT).unwrap().event, "task.created");
    p.ok(p.delete(&format!("/orgs/{org}/members/{bob_id}"), &c.w.op));
    p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.eng), &c.priya, json!({"title": "after removal"})));
    marker(&p, &c, "after");
    let rest: Vec<SseFrame> = s.collect_for(Duration::from_secs(2)).into_iter().filter(|f| f.comment.is_none()).collect();
    assert_eq!(types(&rest), Vec::<String>::new(), "nothing after the removal");
    assert!(s.ended(WAIT), "the server ended the removed member's stream");
}

/// Ruling 21 d: a project's member change names its workspace in its scope whichever path made it (staffing the project,
/// or a previewed access change).
#[test]
fn every_project_member_change_names_its_workspace() {
    let p = start();
    let c = crew(&p);
    let org = &c.w.org;
    let (_, bob_id) = p.join(&c.w.op, org, "bob@acme.test", "member", &[&c.w.eng]);
    let (_, carl_id) = p.join(&c.w.op, org, "carl@acme.test", "member", &[&c.w.eng]);
    let since = head(&p, org, &c.w.op);
    p.ok(p.post(&format!("/projects/{}/members", c.w.project), &c.w.op, json!({"userId": carl_id, "role": "member"})));
    let change = json!({"kind": "setProjectRole", "userId": bob_id, "role": "member"});
    let pv = p.ok(p.post(&format!("/projects/{}/access/preview", c.w.project), &c.w.op, change.clone()));
    p.ok(p.post(&format!("/projects/{}/access/apply", c.w.project), &c.w.op, json!({"change": change, "fingerprint": pv["fingerprint"]})));
    let changes: Vec<Value> = seen_after(&p, org, &c.w.op, since).into_iter().filter(|e| e["type"] == "project.members").collect();
    // one from staffing carl; the access change records itself and the staffing it made
    assert_eq!(changes.len(), 3, "{changes:?}");
    for e in &changes {
        assert_eq!(e["scope"], json!({"kind": "project", "projectId": c.w.project, "workspaceId": c.w.eng}), "{e}");
    }
}
