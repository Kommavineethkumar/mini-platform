//! Project access review (docs/PORTAL_API.md § Project access review): who can use a project and why, one previewed change,
//! applied through the member endpoints and verified on fresh requests, and the explanation the removed teammate gets.

use crate::common;
use common::*;
use serde_json::{json, Value};
use std::time::Duration;

const WAIT: Duration = Duration::from_secs(5);
const APP: &str = "dev.mini.canvas";
const ALL: [&str; 10] = [
    "project", "tasks.read", "tasks.write", "canvas.read", "canvas.write", "packets",
    "conversations.read", "conversations.write", "agent.work", "agent.assign",
];

/// The crew, plus on the Mini 1.4 project: Mia its manager (in no workspace), Dana a direct member (in no workspace) with
/// an Agent, and Adam an org admin who is also a direct project viewer.
struct Team {
    c: Crew,
    mia: String,
    dana: String,
    dana_id: String,
    adam: String,
    adam_id: String,
    bot: String,
}

fn team(p: &TestPortal) -> Team {
    let c = crew(p);
    let org = c.w.org.clone();
    let (mia, mia_id) = p.join(&c.w.op, &org, "mia@acme.test", "member", &[]);
    let (dana, dana_id) = p.join(&c.w.op, &org, "dana@acme.test", "member", &[]);
    let (adam, adam_id) = p.join(&c.w.op, &org, "adam@acme.test", "admin", &[]);
    p.ok(p.put(&members(&c.w.project), &c.w.op, json!({"members": [
        {"userId": mia_id, "role": "manager"}, {"userId": dana_id, "role": "member"}, {"userId": adam_id, "role": "viewer"},
    ]})));
    let bot = format!("bot:{dana_id}/scout");
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &dana, json!({"address": bot, "name": "Scout"})));
    Team { c, mia, dana, dana_id, adam, adam_id, bot }
}

fn members(project: &str) -> String {
    format!("/projects/{project}/members")
}

fn access(t: &Team) -> String {
    format!("/projects/{}/access", t.c.w.project)
}

fn preview(p: &TestPortal, t: &Team, who: &str, change: Value) -> Resp {
    p.post(&format!("{}/preview", access(t)), who, change)
}

fn apply(p: &TestPortal, t: &Team, who: &str, change: Value, fingerprint: &Value) -> Resp {
    p.post(&format!("{}/apply", access(t)), who, json!({"change": change, "fingerprint": fingerprint}))
}

fn remove_project(user: &str) -> Value {
    json!({"kind": "removeProjectMember", "userId": user})
}

fn surface_keys(list: &Value) -> Vec<String> {
    list.as_array().unwrap().iter().map(|s| s["key"].as_str().unwrap().to_string()).collect()
}

fn person<'a>(view: &'a Value, user_id: &str) -> Option<&'a Value> {
    view["people"].as_array().unwrap().iter().find(|x| x["user"]["id"] == user_id)
}

fn reason_kinds(person: &Value) -> Vec<String> {
    person["reasons"].as_array().unwrap().iter().map(|r| r["kind"].as_str().unwrap().to_string()).collect()
}

fn id_of(v: &Value, key: &str) -> String {
    v[key]["id"].as_str().unwrap().to_string()
}

fn marker(p: &TestPortal, t: &Team, name: &str) {
    p.ok(p.post(&format!("/orgs/{}/skills", t.c.w.org), &t.c.w.op, json!({"name": name, "body": format!("body of {name}")})));
}

fn me_id(p: &TestPortal, token: &str) -> String {
    p.ok(p.get("/me", token))["user"]["id"].as_str().unwrap().to_string()
}

#[test]
fn the_view_explains_direct_workspace_and_inherited_org_access() {
    let p = start();
    let t = team(&p);
    let view = p.ok(p.get(&access(&t), &t.mia));
    assert_eq!(surface_keys(&view["surfaces"]), ALL);
    assert!(view["surfaces"][0]["checks"].as_array().unwrap().contains(&json!("ViewProject")));

    let dana = person(&view, &t.dana_id).expect("a direct member is listed");
    assert_eq!(reason_kinds(dana), ["project"]);
    assert_eq!(dana["reasons"][0]["role"], "member");
    assert!(dana["surfaces"].as_array().unwrap().iter().all(|s| s["allowed"] == true));
    assert_eq!(dana["agents"][0]["address"], t.bot.as_str());

    let rahul = person(&view, &t.c.rahul_id).expect("a workspace member is listed");
    assert_eq!((reason_kinds(rahul), rahul["reasons"][0]["scopeName"].as_str()), (vec!["workspace".to_string()], Some("Engineering")));
    let lena = person(&view, &me_id(&p, &t.c.lena)).expect("a guest in the workspace is listed");
    assert_eq!(lena["orgRole"], "guest");
    let lena_can: Vec<&str> = lena["surfaces"].as_array().unwrap().iter().filter(|s| s["allowed"] == true).map(|s| s["key"].as_str().unwrap()).collect();
    assert_eq!(lena_can, ["project", "tasks.read", "canvas.read", "packets", "conversations.read", "agent.work"], "a guest only reads");

    let adam = person(&view, &t.adam_id).expect("an org admin is listed");
    assert_eq!(reason_kinds(adam), ["org", "project"]);
    assert!(adam["reasons"][0]["text"].as_str().unwrap().contains("every project in the organisation"));
    let op = person(&view, &me_id(&p, &t.c.w.op)).expect("the org owner is listed");
    assert_eq!(reason_kinds(op), ["operator", "org"]);
    assert!(person(&view, &me_id(&p, &t.c.outsider)).is_none(), "someone with no path in is not listed");
    assert!(view["fingerprint"].as_str().is_some_and(|f| f.len() == 16));
}

#[test]
fn only_people_who_manage_the_project_see_preview_or_apply() {
    let p = start();
    let t = team(&p);
    let change = remove_project(&t.dana_id);
    let fp = p.ok(p.get(&access(&t), &t.c.priya))["fingerprint"].clone(); // a workspace admin manages its projects
    // a workspace member and a project member see the project but do not manage it; an outsider does not even see it
    for (who, status) in [(&t.c.rahul, 403), (&t.dana, 403), (&t.c.lena, 403), (&t.c.outsider, 404)] {
        assert_eq!(p.get(&access(&t), who).0, status);
        assert_eq!(preview(&p, &t, who, change.clone()).0, status);
        assert_eq!(apply(&p, &t, who, change.clone(), &fp).0, status);
    }
    assert_eq!(p.ok(p.get(&members(&t.c.w.project), &t.mia))["members"].as_array().unwrap().len(), 3, "nothing changed");
    // someone outside the org is not someone a manager may ask about
    let (_, stranger) = p.register("stranger@else.test", "Stranger", None);
    let stranger_id = stranger["user"]["id"].as_str().unwrap();
    assert_eq!(preview(&p, &t, &t.mia, remove_project(stranger_id)).0, 404);
}

#[test]
fn an_org_admins_access_is_reported_as_kept_and_stays_kept() {
    let p = start();
    let t = team(&p);
    let change = remove_project(&t.adam_id);
    let pv = p.ok(preview(&p, &t, &t.mia, change.clone()));
    assert_eq!((pv["membershipChanges"].as_bool(), pv["accessChanges"].as_bool()), (Some(true), Some(false)));
    assert_eq!(surface_keys(&pv["kept"]), ALL);
    assert!(pv["lost"].as_array().unwrap().is_empty());
    assert_eq!(pv["keptBecause"][0]["kind"], "org");
    let summary = pv["summary"].as_str().unwrap();
    assert!(summary.starts_with("Nothing changes for adam") && summary.contains("organisation admin"), "{summary}");

    let done = p.ok(apply(&p, &t, &t.mia, change, &pv["fingerprint"]));
    assert_eq!(done["verification"]["ok"], true);
    assert!(p.ok(p.get(&members(&t.c.w.project), &t.mia))["members"].as_array().unwrap().iter().all(|m| m["userId"] != t.adam_id.as_str()));
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.adam).0, 200, "still opens it");
    assert_eq!(p.ok(p.get("/me/access-notices", &t.adam))["notices"], json!([]), "nothing changed for them, so no notice");
}

#[test]
fn a_stale_preview_is_refused_and_changes_nothing() {
    let p = start();
    let t = team(&p);
    let change = remove_project(&t.dana_id);
    let pv = p.ok(preview(&p, &t, &t.mia, change.clone()));
    // someone else changes the project's members meanwhile
    p.ok(p.post(&members(&t.c.w.project), &t.c.w.op, json!({"userId": me_id(&p, &t.c.outsider), "role": "viewer"})));
    let r = apply(&p, &t, &t.mia, change.clone(), &pv["fingerprint"]);
    assert_eq!((r.0, r.1["error"]["code"].as_str(), r.1["error"]["detail"]["code"].as_str()), (409, Some("conflict"), Some("stale_preview")));
    assert_eq!(apply(&p, &t, &t.mia, change.clone(), &json!("0000000000000000")).0, 409);
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.dana).0, 200, "still a member");
    // previewed again, it goes through
    let fresh = p.ok(preview(&p, &t, &t.mia, change.clone()));
    assert_ne!(fresh["fingerprint"], pv["fingerprint"]);
    assert_eq!(p.ok(apply(&p, &t, &t.mia, change, &fresh["fingerprint"]))["verification"]["ok"], true);
}

/// Everything Dana meets in the project, made while she is a member, and her own work in another project.
struct Fixture {
    own_task: String,
    bot_task: String,
    assigned: String,
    conversation: String,
    packet: String,
    side_task: String,
}

fn fixture(p: &TestPortal, t: &Team) -> Fixture {
    let (org, project) = (&t.c.w.org, &t.c.w.project);
    let tasks = format!("/projects/{project}/tasks");
    let own_task = id_of(&p.ok(p.post(&tasks, &t.dana, json!({"title": "dana's research"}))), "task");
    p.ok(p.post(&format!("/tasks/{own_task}/comments"), &t.dana, json!({"body": "dana's finding"})));
    let bot_task = id_of(&p.ok(p.post(&tasks, &t.dana, json!({"title": "scout this", "assignee": t.bot}))), "task");
    let assigned = id_of(&p.ok(p.post(&tasks, &t.c.rahul, json!({"title": "for dana"}))), "task");
    p.ok(p.patch(&format!("/tasks/{assigned}"), &t.c.rahul, json!({"assignee": format!("user:{}", t.dana_id)})));
    let conv = p.ok(p.post(&format!("/orgs/{org}/conversations"), &t.c.rahul, json!({
        "kind": "channel", "title": "launch", "scope": {"kind": "project", "id": project}, "members": [format!("user:{}", t.dana_id)],
    })));
    let conversation = id_of(&conv, "conversation");
    p.ok(p.post(&format!("/orgs/{org}/conversations/{conversation}/messages"), &t.c.rahul, json!({"body": "kickoff"})));
    let packet = id_of(&p.ok(p.post(&format!("/orgs/{org}/snapshots"), &t.c.rahul, json!({
        "title": "Packet", "kind": "report", "content": "{\"type\":\"research-packet\"}", "projectId": project, "visibility": "org",
    }))), "snapshot");
    p.ok(p.post(&format!("/orgs/{org}/snapshots"), &t.c.rahul, json!({"title": "Link", "kind": "note", "content": "c", "projectId": project, "visibility": "link"})));
    p.ok(p.post(&format!("{}/ops", room(t)), &t.dana, json!({"session": "s_dana", "ops": [{"op": "set", "id": "frame_1", "value": {"note": "dana's feedback"}}]})));
    // Dana's private work elsewhere: a Support project only she and its workspace can see
    let side = id_of(&p.ok(p.post(&format!("/workspaces/{}/projects", t.c.w.support), &t.c.w.op, json!({"name": "Side"}))), "project");
    p.ok(p.put(&members(&side), &t.c.w.op, json!({"members": [{"userId": t.dana_id, "role": "member"}]})));
    let side_task = id_of(&p.ok(p.post(&format!("/projects/{side}/tasks"), &t.dana, json!({"title": "dana's side work"}))), "task");
    Fixture { own_task, bot_task, assigned, conversation, packet, side_task }
}

fn room(t: &Team) -> String {
    format!("/orgs/{}/collab/project/{}/{APP}/board", t.c.w.org, t.c.w.project)
}

fn queue(p: &TestPortal, t: &Team) -> usize {
    p.ok(p.get(&format!("/orgs/{}/work?owner=me", t.c.w.org), &t.dana))["tasks"].as_array().unwrap().len()
}

fn inbox_tasks(p: &TestPortal, t: &Team) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/notifications", t.c.w.org), &t.dana))["notifications"].as_array().unwrap().iter().map(|n| n["taskId"].clone()).collect()
}

fn snapshot_ids(p: &TestPortal, t: &Team) -> Vec<String> {
    p.ok(p.get(&format!("/orgs/{}/snapshots", t.c.w.org), &t.dana))["snapshots"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap().to_string()).collect()
}

fn audit_of(p: &TestPortal, t: &Team, query: &str) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/audit?{query}", t.c.w.org), &t.c.w.op))["audit"].as_array().unwrap().clone()
}

#[test]
fn the_preview_predicts_what_apply_does_and_every_surface_closes_on_fresh_requests() {
    let p = start();
    let t = team(&p);
    let fx = fixture(&p, &t);
    let (org, project) = (&t.c.w.org, &t.c.w.project);
    let events = format!("/orgs/{org}/events");

    // before: Dana uses every surface
    assert_eq!(queue(&p, &t), 1);
    assert!(inbox_tasks(&p, &t).contains(&json!(fx.assigned)));
    assert!(snapshot_ids(&p, &t).contains(&fx.packet));
    let dana_audit = audit_of(&p, &t, &format!("actor={}", t.dana_id)).len();
    assert!(dana_audit > 0);
    let live = p.sse(&events, &t.dana, None);
    assert_eq!(live.next_event(WAIT).unwrap().event, "ready");

    let change = remove_project(&t.dana_id);
    let pv = p.ok(preview(&p, &t, &t.mia, change.clone()));
    assert_eq!(surface_keys(&pv["lost"]), ALL);
    assert!(pv["kept"].as_array().unwrap().is_empty() && pv["keptBecause"].as_array().unwrap().is_empty());
    assert_eq!((pv["canOpenAfter"].as_bool(), pv["canApply"].as_bool()), (Some(false), Some(true)));
    assert!(pv["summary"].as_str().unwrap().starts_with("dana loses this project"));
    assert_eq!(pv["agents"][0]["address"], t.bot.as_str());
    assert_eq!(surface_keys(&pv["agents"][0]["lost"]), ["agent.work", "agent.assign"]);
    let h = &pv["history"];
    assert_eq!((h["tasksCreated"].as_u64(), h["comments"].as_u64(), h["tasksAssigned"].as_u64()), (Some(2), Some(1), Some(2)));
    // no org-wide activity count: her audit entries include work outside this project (registering her Agent is one)
    assert!(h.get("auditEntries").is_none(), "{h}");
    assert_eq!(pv["stillReachable"][0]["count"], 1, "the link snapshot is not closed by membership");
    assert!(pv["exported"]["notWithdrawable"].as_array().unwrap().len() >= 3);
    assert_eq!(pv["leadsCleared"], json!([]));

    let done = p.ok(apply(&p, &t, &t.mia, change, &pv["fingerprint"]));
    let v = &done["verification"];
    assert_eq!(v["ok"], true);
    for s in v["surfaces"].as_array().unwrap() {
        assert_eq!((s["expected"].as_bool(), s["allowed"].as_bool()), (Some(false), Some(false)), "{s}");
    }
    assert_eq!(v["agents"][0]["surfaces"].as_array().unwrap().len(), 2);
    assert!(v["agents"][0]["surfaces"].as_array().unwrap().iter().all(|s| s["allowed"] == false));
    // the Agent is checked through its own work: the task assigned to it, gated as its owner
    assert_eq!(v["agents"][0]["actsAs"], "owner");
    assert!(v["agents"][0]["text"].as_str().unwrap().contains("acts with"));
    let agent_tasks = v["agents"][0]["assignedTasks"].as_array().unwrap();
    assert!(agent_tasks.iter().any(|c| c["taskId"] == fx.bot_task.as_str() && c["allowed"] == false && c["ok"] == true), "{agent_tasks:?}");

    // fresh requests: the project and each surface on it
    let gone = p.get(&format!("/projects/{project}"), &t.dana);
    assert_eq!((gone.0, gone.1["error"]["detail"]["code"].as_str()), (404, Some("access_removed")));
    let message = gone.1["error"]["message"].as_str().unwrap();
    assert!(message.contains("mia removed you from the project “Mini 1.4”"), "{message}");
    assert_eq!(p.get(&format!("/projects/{project}/board"), &t.dana).0, 404);
    assert_eq!(p.get(&format!("/tasks/{}", fx.own_task), &t.dana).0, 404);
    assert_eq!(p.post(&format!("/tasks/{}/comments", fx.own_task), &t.dana, json!({"body": "one more"})).0, 404);
    assert_eq!(p.post(&format!("/projects/{project}/tasks"), &t.dana, json!({"title": "x"})).0, 404);
    assert_eq!(p.get(&room(&t), &t.dana).0, 404);
    assert_eq!(p.post(&format!("{}/ops", room(&t)), &t.dana, json!({"session": "s", "ops": [{"op": "set", "id": "x", "value": {}}]})).0, 404);
    assert!(!snapshot_ids(&p, &t).contains(&fx.packet));
    assert_eq!(p.get(&format!("/snapshots/{}", fx.packet), &t.dana).0, 404);
    let convs = format!("/orgs/{org}/conversations");
    assert_eq!(p.get(&format!("{convs}/{}/messages", fx.conversation), &t.dana).0, 404);
    assert!(p.ok(p.get(&convs, &t.dana))["conversations"].as_array().unwrap().iter().all(|c| c["id"] != fx.conversation.as_str()));
    assert!(!inbox_tasks(&p, &t).contains(&json!(fx.assigned)), "the inbox link is gone");
    // her Agent: the queued work leaves the queue, cannot be claimed, and no new work reaches it
    assert_eq!(queue(&p, &t), 0);
    assert_eq!(p.post(&format!("/tasks/{}/work", fx.bot_task), &t.dana, json!({"from": "queued", "to": "claimed", "host": "h"})).0, 404);
    let refused = p.patch(&format!("/tasks/{}", fx.assigned), &t.c.rahul, json!({"assignee": t.bot}));
    assert!(refused.0 == 400 && refused.1["error"]["message"].as_str().unwrap().contains("cannot work on this board"), "{}", refused.1);

    // live updates: the open stream gets no new project event, and a reconnect replaying everything gets none either
    let after = id_of(&p.ok(p.post(&format!("/projects/{project}/tasks"), &t.c.rahul, json!({"title": "after removal"}))), "task");
    marker(&p, &t, "after-removal");
    let carries_project = |frames: &[SseFrame]| frames.iter().any(|f| f.json()["scope"]["projectId"] == project.as_str());
    let seen = live.collect_until("skill.published", WAIT).expect("the marker arrives");
    assert!(!carries_project(&seen) && !seen.iter().any(|f| f.data.contains(&after)), "{seen:?}");
    let replay = p.sse(&events, &t.dana, Some("0"));
    let frames = replay.collect_until("skill.published", WAIT).expect("the replay reaches the marker");
    assert!(!carries_project(&frames), "a reconnect replays no project event");
    assert!(frames.iter().any(|f| f.data.contains(&fx.side_task)), "her other project's events still arrive");

    // history stays, attributed to her
    let task = p.ok(p.get(&format!("/tasks/{}", fx.own_task), &t.c.rahul));
    assert_eq!(task["task"]["createdBy"]["id"], t.dana_id.as_str());
    let comments = p.ok(p.get(&format!("/tasks/{}/comments", fx.own_task), &t.c.rahul));
    assert!(comments["comments"].as_array().unwrap().iter().any(|c| c["author"]["id"] == t.dana_id.as_str() && c["body"] == "dana's finding"), "{comments}");
    assert!(audit_of(&p, &t, &format!("actor={}", t.dana_id)).len() >= dana_audit);
    let doc = p.ok(p.get(&room(&t), &t.c.rahul));
    assert_eq!(doc["entries"]["frame_1"]["value"]["note"], "dana's feedback");
    let row = audit_of(&p, &t, "action=project.access_change").into_iter().next().expect("one audit row for the change");
    assert_eq!((row["detail"]["userId"].as_str(), row["detail"]["verified"].as_bool()), (Some(t.dana_id.as_str()), Some(true)));
    assert_eq!(row["detail"]["summary"], pv["summary"]);
    assert!(!audit_of(&p, &t, "action=project.members").is_empty(), "the member endpoint's own audit row is written too");

    // unrelated and private work is untouched
    assert_eq!(p.ok(p.get(&format!("/tasks/{}", fx.side_task), &t.dana))["task"]["title"], "dana's side work");
    assert_eq!(p.get(&format!("/projects/{project}"), &t.c.rahul).0, 200);
    assert_eq!(p.get(&format!("/tasks/{}", fx.side_task), &t.mia).0, 404, "the manager does not see her other project");

    // she is told why, and only she
    let notices = p.ok(p.get("/me/access-notices", &t.dana))["notices"].clone();
    assert_eq!((notices[0]["scopeKind"].as_str(), notices[0]["scopeName"].as_str()), (Some("project"), Some("Mini 1.4")));
    assert_eq!(notices[0]["removedBy"]["name"], "mia");
    let never = p.get(&format!("/projects/{project}"), &t.c.outsider);
    assert_eq!((never.0, never.1["error"]["detail"].clone()), (404, Value::Null), "someone who never had it learns nothing");
}

#[test]
fn a_workspace_removal_lists_other_projects_needs_a_workspace_admin_and_explains_itself() {
    let p = start();
    let t = team(&p);
    let docs = id_of(&p.ok(p.post(&format!("/workspaces/{}/projects", t.c.w.eng), &t.c.w.op, json!({"name": "Docs"}))), "project");
    let change = json!({"kind": "removeWorkspaceMember", "userId": t.c.rahul_id});

    let pv = p.ok(preview(&p, &t, &t.mia, change.clone()));
    assert_eq!(surface_keys(&pv["lost"]), ALL);
    assert_eq!(pv["workspace"]["losesWorkspace"], true);
    assert_eq!((pv["workspace"]["otherProjects"].clone(), pv["workspace"]["hiddenProjects"].clone()), (json!([]), json!(1)), "Mia cannot open Docs");
    assert_eq!(pv["canApply"], false, "Mia manages the project, not the workspace");
    assert_eq!(apply(&p, &t, &t.mia, change.clone(), &pv["fingerprint"]).0, 403);

    let pv = p.ok(preview(&p, &t, &t.c.priya, change.clone()));
    let others = pv["workspace"]["otherProjects"].as_array().unwrap();
    assert_eq!((others.len(), others[0]["name"].as_str(), others[0]["canOpenAfter"].as_bool()), (1, Some("Docs"), Some(false)));
    assert_eq!(surface_keys(&others[0]["lost"]), ALL);
    assert_eq!(pv["canApply"], true);
    let done = p.ok(apply(&p, &t, &t.c.priya, change, &pv["fingerprint"]));
    assert_eq!(done["verification"]["otherProjects"][0]["surfaces"].as_array().unwrap().iter().filter(|s| s["ok"] == true).count(), ALL.len());
    let gone = p.get(&format!("/projects/{docs}"), &t.c.rahul);
    assert_eq!(gone.1["error"]["detail"]["notice"]["scopeName"], "Engineering");
    assert!(gone.1["error"]["message"].as_str().unwrap().contains("the workspace “Engineering”"));
    // a project made after the removal was never theirs: a plain 404
    let later = id_of(&p.ok(p.post(&format!("/workspaces/{}/projects", t.c.w.eng), &t.c.w.op, json!({"name": "Later"}))), "project");
    assert_eq!(p.get(&format!("/projects/{later}"), &t.c.rahul).1["error"]["detail"], Value::Null);
}

#[test]
fn plain_member_removal_and_access_reviews_leave_the_same_notice_until_access_returns() {
    let p = start();
    let t = team(&p);
    let org = &t.c.w.org;
    // a plain DELETE on the member list
    p.ok(p.delete(&format!("{}/{}", members(&t.c.w.project), t.dana_id), &t.mia));
    assert_eq!(p.ok(p.get("/me/access-notices", &t.dana))["notices"][0]["via"], "members");
    // let back in: nothing to explain any more
    p.ok(p.post(&members(&t.c.w.project), &t.mia, json!({"userId": t.dana_id, "role": "member"})));
    assert_eq!(p.ok(p.get("/me/access-notices", &t.dana))["notices"], json!([]));

    // an access review that removes Lena from Engineering
    let lena_id = me_id(&p, &t.c.lena);
    let review = p.ok(p.post(&format!("/orgs/{org}/access-reviews"), &t.c.priya, json!({"scopeKind": "workspace", "scopeId": t.c.w.eng})));
    let id = review["review"]["id"].as_str().unwrap();
    p.ok(p.post(&format!("/access-reviews/{id}/items/{lena_id}/decide"), &t.c.priya, json!({"decision": "remove", "note": "left the team", "applyImmediately": true})));
    let notice = p.ok(p.get("/me/access-notices", &t.c.lena))["notices"][0].clone();
    assert_eq!((notice["scopeKind"].as_str(), notice["via"].as_str()), (Some("workspace"), Some("access_review")));
    assert!(notice["message"].as_str().unwrap().contains("in an access review"));
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.c.lena).1["error"]["detail"]["code"], "access_removed");
}

#[test]
fn a_project_manager_is_not_shown_sibling_projects_they_cannot_open() {
    let p = start();
    let t = team(&p);
    let secret = json!({"name": "Secret plans", "leadUserId": t.c.rahul_id});
    let secret_id = id_of(&p.ok(p.post(&format!("/workspaces/{}/projects", t.c.w.eng), &t.c.w.op, secret)), "project");
    let change = json!({"kind": "removeWorkspaceMember", "userId": t.c.rahul_id});

    // Mia manages Mini 1.4 only, and cannot open Secret plans
    assert_eq!(p.get(&format!("/projects/{secret_id}"), &t.mia).0, 404);
    let pv = p.ok(preview(&p, &t, &t.mia, change.clone()));
    let text = pv.to_string();
    assert!(!text.contains("Secret plans") && !text.contains(&secret_id), "the preview names a project Mia cannot open: {text}");
    assert_eq!(pv["workspace"]["otherProjects"], json!([]));
    assert_eq!(pv["workspace"]["hiddenProjects"], 1, "only a count of what she cannot see");
    let refused = apply(&p, &t, &t.mia, change.clone(), &pv["fingerprint"]);
    assert!(!refused.1.to_string().contains("Secret plans"));

    // a workspace admin can open it, so sees it by name, and so does what apply and verify return
    let pv = p.ok(preview(&p, &t, &t.c.priya, change.clone()));
    assert_eq!(pv["workspace"]["otherProjects"][0]["name"], "Secret plans");
    assert_eq!(pv["workspace"]["hiddenProjects"], 0);
    assert!(pv["leadsCleared"].as_array().unwrap().iter().any(|l| l["id"] == secret_id.as_str()));
    let done = p.ok(apply(&p, &t, &t.c.priya, change, &pv["fingerprint"]));
    assert_eq!(done["verification"]["otherProjects"][0]["name"], "Secret plans");
    // the removal notice names only the workspace, never the sibling project
    let notices = p.ok(p.get("/me/access-notices", &t.c.rahul));
    assert!(!notices.to_string().contains("Secret plans"));
}

#[test]
fn apply_refuses_a_change_other_than_the_one_previewed() {
    let p = start();
    let t = team(&p);
    let pv = p.ok(preview(&p, &t, &t.mia, remove_project(&t.dana_id)));
    let others = [
        remove_project(&t.adam_id),
        json!({"kind": "setProjectRole", "userId": t.dana_id, "role": "viewer"}),
        json!({"kind": "removeWorkspaceMember", "userId": t.c.rahul_id}),
    ];
    for other in others {
        let r = apply(&p, &t, &t.mia, other.clone(), &pv["fingerprint"]);
        assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (409, Some("stale_preview")), "{other} went through on Dana's preview");
    }
    let listed = p.ok(p.get(&members(&t.c.w.project), &t.mia));
    let role = |id: &str| listed["members"].as_array().unwrap().iter().find(|m| m["userId"] == id).map(|m| m["role"].clone());
    assert_eq!((role(&t.adam_id), role(&t.dana_id)), (Some(json!("viewer")), Some(json!("member"))), "nothing changed");
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.c.rahul).0, 200);
    // the change that was previewed still goes through on that fingerprint
    assert_eq!(p.ok(apply(&p, &t, &t.mia, remove_project(&t.dana_id), &pv["fingerprint"]))["verification"]["ok"], true);
}

#[test]
fn only_state_that_decides_the_change_makes_a_preview_stale() {
    let p = start();
    let t = team(&p);
    let docs = id_of(&p.ok(p.post(&format!("/workspaces/{}/projects", t.c.w.eng), &t.c.w.op, json!({"name": "Docs"}))), "project");
    let lena_id = me_id(&p, &t.c.lena);
    let change = remove_project(&t.dana_id);
    let pv = p.ok(preview(&p, &t, &t.mia, change.clone()));
    // a membership edit in a sibling project Mia cannot open says nothing about Dana's access here
    p.ok(p.post(&members(&docs), &t.c.w.op, json!({"userId": lena_id, "role": "viewer"})));
    assert_eq!(p.ok(preview(&p, &t, &t.mia, change.clone()))["fingerprint"], pv["fingerprint"]);
    // Dana joining the workspace does: she would keep the project through it
    p.ok(p.post(&format!("/workspaces/{}/members", t.c.w.eng), &t.c.w.op, json!({"userId": t.dana_id, "role": "member"})));
    let r = apply(&p, &t, &t.mia, change.clone(), &pv["fingerprint"]);
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (409, Some("stale_preview")));
    assert_eq!(p.get(&format!("/projects/{}", t.c.w.project), &t.dana).0, 200);

    // for a workspace removal, a new project in the workspace changes what it removes
    let ws_change = json!({"kind": "removeWorkspaceMember", "userId": t.c.rahul_id});
    let pv = p.ok(preview(&p, &t, &t.c.priya, ws_change.clone()));
    p.ok(p.post(&format!("/workspaces/{}/projects", t.c.w.eng), &t.c.w.op, json!({"name": "Later"})));
    let r = apply(&p, &t, &t.c.priya, ws_change.clone(), &pv["fingerprint"]);
    assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (409, Some("stale_preview")));
    let pv = p.ok(preview(&p, &t, &t.c.priya, ws_change.clone()));
    assert_eq!(p.ok(apply(&p, &t, &t.c.priya, ws_change, &pv["fingerprint"]))["verification"]["ok"], true);
}

#[test]
fn a_notice_is_cleared_when_access_returns_and_when_the_project_is_deleted() {
    let p = start();
    let t = team(&p);
    let (org, project) = (&t.c.w.org, &t.c.w.project);
    // removed from the project, let back in as an org admin, then losing that role (which leaves no notice of its
    // own): the old "Mia removed you from the project" notice is not brought back to explain the new loss
    p.ok(p.delete(&format!("{}/{}", members(project), t.dana_id), &t.mia));
    let member = format!("/orgs/{org}/members/{}", t.dana_id);
    p.ok(p.patch(&member, &t.c.w.op, json!({"role": "admin"})));
    p.ok(p.get(&format!("/projects/{project}"), &t.dana));
    p.ok(p.patch(&member, &t.c.w.op, json!({"role": "member"})));
    let (code, body) = p.get(&format!("/projects/{project}"), &t.dana);
    assert_eq!(code, 404);
    assert!(!body.to_string().contains("removed you from the project"), "stale notice shown: {body}");
    assert_eq!(p.ok(p.get("/me/access-notices", &t.dana))["notices"], json!([]));

    // a project deleted after a removal leaves nothing behind for the removed person
    // (Adam is an org admin and keeps access, so he gets no notice; Mia, removed by the owner, does)
    p.ok(p.delete(&format!("{}/{}", members(project), me_id(&p, &t.mia)), &t.c.w.op));
    assert_eq!(p.ok(p.get("/me/access-notices", &t.mia))["notices"].as_array().unwrap().len(), 1);
    p.ok(p.delete(&format!("/projects/{project}"), &t.c.w.op));
    assert_eq!(p.ok(p.get("/me/access-notices", &t.mia))["notices"], json!([]));
}

#[test]
fn applying_a_change_that_changes_nothing_is_refused_and_not_recorded() {
    let p = start();
    let t = team(&p);
    // Dana is already a member, and Mia's own workspace holds no membership of hers to remove
    for change in [
        json!({"kind": "setProjectRole", "userId": t.dana_id, "role": "member"}),
        json!({"kind": "removeWorkspaceMember", "userId": t.dana_id}),
    ] {
        let pv = p.ok(preview(&p, &t, &t.c.w.op, change.clone()));
        assert_eq!(pv["membershipChanges"], json!(false), "{pv}");
        let (code, body) = apply(&p, &t, &t.c.w.op, change, &pv["fingerprint"]);
        assert_eq!(code, 409, "{body}");
        assert_eq!(body["error"]["detail"]["code"], json!("no_change"), "{body}");
    }
    assert!(audit_of(&p, &t, "action=project.access_change").is_empty(), "a no-op was recorded as a verified change");
}

#[test]
fn a_manager_cannot_tell_an_unknown_user_id_from_someone_in_another_org() {
    let p = start();
    let t = team(&p);
    let (_, outsider) = p.register("elsewhere@other.test", "Elsewhere", None);
    let outsider_id = outsider["user"]["id"].as_str().unwrap();
    let answer = |id: &str| {
        let pv = preview(&p, &t, &t.mia, remove_project(id));
        let ap = apply(&p, &t, &t.mia, remove_project(id), &json!("0000000000000000"));
        (pv, ap)
    };
    let (known, unknown) = (answer(outsider_id), answer("usr_doesnotexist"));
    assert_eq!(known.0 .0, 404);
    assert_eq!(known, unknown, "the two 404s differ, so a manager can probe which user ids exist");
}

#[test]
fn demoting_to_viewer_keeps_reading_and_closes_writing_for_the_person_and_their_agent() {
    let p = start();
    let t = team(&p);
    let fx = fixture(&p, &t);
    let project = &t.c.w.project;
    let change = json!({"kind": "setProjectRole", "userId": t.dana_id, "role": "viewer"});
    let pv = p.ok(preview(&p, &t, &t.mia, change.clone()));
    assert_eq!(pv["canOpenAfter"], json!(true));
    let lost = surface_keys(&pv["lost"]);
    assert!(lost.contains(&"tasks.write".to_string()) && !lost.contains(&"tasks.read".to_string()), "{lost:?}");
    let done = p.ok(apply(&p, &t, &t.mia, change, &pv["fingerprint"]));
    assert_eq!(done["verification"]["ok"], json!(true), "{done}");
    // fresh requests: reading still works, writing does not, and nothing tells her she was removed
    p.ok(p.get(&format!("/tasks/{}", fx.own_task), &t.dana));
    p.ok(p.get(&format!("/tasks/{}/comments", fx.own_task), &t.dana));
    assert_eq!(p.post(&format!("/projects/{project}/tasks"), &t.dana, json!({"title": "after demotion"})).0, 403);
    assert_eq!(p.post(&format!("/tasks/{}/comments", fx.own_task), &t.dana, json!({"body": "after"})).0, 403);
    assert_eq!(p.ok(p.get("/me/access-notices", &t.dana))["notices"], json!([]));
    // her Agent loses what she lost
    let agent = &done["verification"]["agents"][0];
    for s in agent["surfaces"].as_array().unwrap() {
        assert_eq!(s["ok"], json!(true), "{agent}");
        if lost.iter().any(|k| s["key"] == json!(k)) {
            assert_eq!(s["allowed"], json!(false), "{agent}");
        }
    }
    assert_eq!(audit_of(&p, &t, "action=project.access_change").len(), 1);
}

#[test]
fn a_removal_that_leaves_another_path_says_plainly_that_access_is_kept() {
    let p = start();
    let t = team(&p);
    let project = &t.c.w.project;
    p.ok(p.post(&format!("/workspaces/{}/members", t.c.w.eng), &t.c.w.op, json!({"userId": t.dana_id, "role": "member"})));
    let pv = p.ok(preview(&p, &t, &t.mia, remove_project(&t.dana_id)));
    assert_eq!(pv["canOpenAfter"], json!(true), "{pv}");
    assert_eq!(pv["keptBecause"][0]["kind"], json!("workspace"), "{pv}");
    assert!(pv["summary"].as_str().unwrap().contains("still"), "{}", pv["summary"]);
    let done = p.ok(apply(&p, &t, &t.mia, remove_project(&t.dana_id), &pv["fingerprint"]));
    assert_eq!(done["verification"]["ok"], json!(true), "{done}");
    p.ok(p.get(&format!("/projects/{project}"), &t.dana));
    assert_eq!(p.ok(p.get("/me/access-notices", &t.dana))["notices"], json!([]));
    // what the view now says matches: she is in through the workspace only
    let view = p.ok(p.get(&format!("/projects/{project}/access"), &t.mia));
    assert_eq!(reason_kinds(person(&view, &t.dana_id).unwrap()), vec!["workspace".to_string()]);
}
