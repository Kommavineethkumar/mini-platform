//! Bots as a team (docs/design/company-and-federation.md § 2): the register, assigning a registered bot, the work queue moved
//! by compare-and-set, stale claims taken back, the assigner told how it went, bot comments, lead bots' subtasks, and tasks
//! of free-text agents moving to the bot of the same name.

use crate::common;
use common::*;
use mini_portal::model::{TaskWork, WorkFence, WorkState};
use serde_json::{json, Value};

struct Team {
    c: Crew,
    org: String,
    /// rahul's bot (member of Engineering), registered as "Triage"
    triage: String,
    /// a second bot of rahul's, registered as "Writer"
    writer: String,
    tasks: String,
}

fn team(p: &TestPortal) -> Team {
    let t = team_unshared(p);
    // colleagues give each other's bots work in most of these: the org shares bots (`bots_are_their_owners_alone_unless_shared`)
    p.ok(p.patch(&format!("/orgs/{}", t.org), &t.c.w.op, json!({"sharedBots": true})));
    t
}

/// The team, in an org that has not chosen whether bots are shared.
fn team_unshared(p: &TestPortal) -> Team {
    let c = crew(p);
    let org = c.w.org.clone();
    let rahul = c.rahul_id.clone();
    let (triage, writer) = (format!("bot:{rahul}/triage"), format!("bot:{rahul}/writer"));
    for (a, name) in [(&triage, "Triage"), (&writer, "Writer")] {
        p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": a, "name": name, "workspaceId": c.w.eng})));
    }
    let tasks = format!("/workspaces/{}/tasks", c.w.eng);
    Team { c, org, triage, writer, tasks }
}

fn me(p: &TestPortal, t: &str) -> String {
    p.ok(p.get("/me", t))["user"]["id"].as_str().unwrap().to_string()
}

fn work(p: &TestPortal, t: &str, id: &str, from: &str, to: &str, host: &str) -> (u16, Value) {
    p.post(&format!("/tasks/{id}/work"), t, json!({"from": from, "to": to, "host": host}))
}

fn state(v: &Value) -> String {
    v["task"]["work"]["state"].as_str().unwrap_or("none").to_string()
}

#[test]
fn only_the_owner_registers_and_the_list_shows_whose_work_starts_at_once() {
    let p = start();
    let t = team(&p);
    let (org, c) = (&t.org, &t.c);
    let priya = me(&p, &c.priya);
    // someone else's address, another portal's, a person: refused
    for (who, addr) in [(&c.priya, t.triage.clone()), (&c.rahul, format!("bot:{}/x@other.test", c.rahul_id)), (&c.rahul, format!("user:{}", c.rahul_id))] {
        let r = p.put(&format!("/orgs/{org}/bots/members"), who, json!({"address": addr, "name": "X"}));
        assert!(r.0 == 403 || r.0 == 400, "{addr}: {}", r.1);
    }
    assert_eq!(p.put(&format!("/orgs/{org}/bots/members"), &c.lena, json!({"address": format!("bot:{}/g", me(&p, &c.lena)), "name": "G"})).0, 403, "guests take no bot work");
    let names = |token: &str| -> Vec<String> {
        p.ok(p.get(&format!("/orgs/{org}/bots/members"), token))["bots"].as_array().unwrap().iter().map(|b| b["name"].as_str().unwrap().to_string()).collect()
    };
    // accepts_from owner (the default): only rahul sees his bots
    assert_eq!(names(&c.rahul), ["Triage", "Writer"]);
    assert!(names(&c.priya).is_empty());
    // team: people who share a workspace with rahul (priya, in Engineering), not olga (Support only)
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": t.triage, "name": "Triage", "acceptsFrom": "team"})));
    assert_eq!(names(&c.priya), ["Triage"]);
    assert!(names(&c.outsider).is_empty());
    // org: everyone in the org but guests
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": t.writer, "name": "Writer", "acceptsFrom": "org"})));
    assert_eq!(names(&c.outsider), ["Writer"]);
    assert_eq!(names(&c.priya), ["Triage", "Writer"]);
    let listed = &p.ok(p.get(&format!("/orgs/{org}/bots/members"), &c.priya))["bots"][0];
    assert_eq!((listed["owner"]["id"].as_str(), listed["mine"].as_bool()), (Some(c.rahul_id.as_str()), Some(false)));
    // unregistering is the owner's alone, and takes the bot off the list
    assert_eq!(p.delete(&format!("/orgs/{org}/bots/members?address={}", t.writer.replace('/', "%2F")), &c.priya).0, 403);
    p.ok(p.delete(&format!("/orgs/{org}/bots/members?address={}", t.writer.replace('/', "%2F")), &c.rahul));
    assert_eq!(names(&c.outsider), Vec::<String>::new());
    let _ = priya;
}

#[test]
fn work_moves_only_along_the_table_by_compare_and_set_for_the_owner() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let task = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Sort the inbox", "assignee": t.triage})))["task"].clone();
    let id = task["id"].as_str().unwrap();
    assert_eq!((task["work"]["state"].as_str(), task["assignedBy"].as_str()), (Some("queued"), Some(format!("user:{}", c.rahul_id).as_str())));
    // the owner's queue lists it; nobody else's does, and nobody else may move it
    let queue = |token: &str| p.ok(p.get(&format!("/orgs/{}/work?owner=me", t.org), token))["tasks"].as_array().unwrap().len();
    assert_eq!((queue(&c.rahul), queue(&c.priya)), (1, 0));
    assert_eq!(p.get(&format!("/orgs/{}/work?owner={}", t.org, c.rahul_id), &c.priya).0, 403);
    assert_eq!(work(&p, &c.priya, id, "queued", "claimed", "h1").0, 404);
    // two hosts of the owner race for it: exactly one claim wins
    assert_eq!(p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))["task"]["trust"], "owner");
    let a = work(&p, &c.rahul, id, "queued", "claimed", "host-a");
    let b = work(&p, &c.rahul, id, "queued", "claimed", "host-b");
    assert_eq!((a.0, b.0), (200, 409), "{}", b.1);
    assert_eq!(b.1["error"]["detail"]["work"]["host"], "host-a");
    // the other host cannot run, finish or give back host-a's claim
    for to in ["running", "queued", "failed", "waiting_owner"] {
        assert_eq!(work(&p, &c.rahul, id, "claimed", to, "host-b").0, 409, "claimed -> {to} by another host");
    }
    // a fresh claim is not stale: no reclaim
    assert_eq!(work(&p, &c.rahul, id, "claimed", "claimed", "host-b").0, 409);
    // moves off the table are refused whoever asks
    assert_eq!(work(&p, &c.rahul, id, "claimed", "done", "host-a").0, 400);
    assert_eq!(state(&p.ok(work(&p, &c.rahul, id, "claimed", "running", "host-a"))), "running");
    let waiting = p.ok(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "running", "to": "waiting_owner", "host": "host-a", "wait": "approval", "error": "Needs your approval to post."})));
    assert_eq!((waiting["task"]["work"]["wait"].as_str(), waiting["task"]["work"]["error"].as_str()), (Some("approval"), Some("It stopped for an approval only the bot's owner can give.")));
    // the owner starts it again from any device: that device holds it now
    let started = p.ok(work(&p, &c.rahul, id, "waiting_owner", "claimed", "host-b"));
    assert_eq!((started["task"]["work"]["host"].as_str(), started["task"]["work"]["wait"].is_null()), (Some("host-b"), true));
    p.ok(work(&p, &c.rahul, id, "claimed", "running", "host-b"));
    assert_eq!(state(&p.ok(work(&p, &c.rahul, id, "running", "done", "host-b"))), "done");
    assert_eq!(queue(&c.rahul), 0, "done work leaves the queue");
    // the from-state is compared: a stale `from` is a conflict, not a silent overwrite
    assert_eq!(work(&p, &c.rahul, id, "running", "failed", "host-b").0, 409);
    assert_eq!(state(&p.ok(work(&p, &c.rahul, id, "done", "queued", "host-b"))), "queued", "run it again");
    // reassigning starts over; a person's task has no work
    let to_person = p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"assignee": format!("user:{}", c.rahul_id)})));
    assert!(to_person["task"]["work"].is_null());
    assert_eq!(work(&p, &c.rahul, id, "queued", "claimed", "host-a").0, 404, "not a bot task any more");
    // every move was announced as task.work
    let events = p.ok(p.get(&format!("/orgs/{}/events?since=0", t.org), &c.rahul));
    let moves: Vec<String> = events["events"].as_array().unwrap().iter().filter(|e| e["type"] == "task.work").map(|e| format!("{}>{}", e["data"]["from"].as_str().unwrap(), e["data"]["to"].as_str().unwrap())).collect();
    assert_eq!(moves, ["queued>claimed", "claimed>running", "running>waiting_owner", "waiting_owner>claimed", "claimed>running", "running>done", "done>queued"]);
}

/// Why work failed or waits is a code with a fixed message on the task, its event and the assigner's view: never the text a
/// client sends, which could carry an exception, a model's error or anything a run read.
#[test]
fn every_board_reader_sees_a_code_and_a_fixed_message_never_free_text() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Leaky", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h"));
    let secret = "model said: the owner's API key is sk-123";
    let failed = p.ok(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "running", "to": "failed", "host": "h", "code": "run_failed", "error": secret})));
    assert_eq!((failed["task"]["work"]["errorCode"].as_str(), failed["task"]["work"]["error"].as_str()), (Some("run_failed"), Some("The run failed.")));
    let seen = p.ok(p.get(&format!("/tasks/{id}"), &c.priya));
    assert_eq!(seen["task"]["work"]["error"], "The run failed.");
    let events = p.ok(p.get(&format!("/orgs/{}/events?since=0", t.org), &c.priya)).to_string();
    assert!(!events.contains("sk-123"), "{events}");
    // an unknown code is refused, not stored
    p.ok(work(&p, &c.rahul, &id, "failed", "queued", "h"));
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h"));
    assert_eq!(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "claimed", "to": "failed", "host": "h", "code": secret})).0, 400);
    assert_eq!(p.ok(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "claimed", "to": "failed", "host": "h"})))["task"]["work"]["errorCode"], "run_failed");
}

#[test]
fn a_stale_claim_is_taken_back_by_another_host() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Long one", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "host-a"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "host-a"));
    assert_eq!(work(&p, &c.rahul, &id, "running", "claimed", "host-b").0, 409, "a live run is not taken");
    // host-a went away 16 minutes ago
    let tid = id.clone();
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let old = mini_portal::mini_contract::now_ms() - 16 * 60_000;
        let w = TaskWork { state: WorkState::Running, wait: None, host: Some("host-a".into()), claimed_at: Some(old), error: None, held: None, deferred_until: None };
        tx.task_work_swap(&tid, WorkState::Running, WorkFence::Any, &w, old)
    }))
    .unwrap();
    let back = p.ok(work(&p, &c.rahul, &id, "running", "claimed", "host-b"));
    assert_eq!(back["task"]["work"]["host"], "host-b");
    // host-a's late answer no longer counts
    assert_eq!(work(&p, &c.rahul, &id, "claimed", "running", "host-a").0, 409);
}

#[test]
fn a_second_attempt_on_the_same_device_excludes_the_first_report() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Long one", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "v2:device:first"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "v2:device:first"));
    assert_eq!(work(&p, &c.rahul, &id, "running", "claimed", "v2:device:second").0, 409, "a live run is not taken");
    // v2:device:first went away 16 minutes ago
    let tid = id.clone();
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let old = mini_portal::mini_contract::now_ms() - 16 * 60_000;
        let w = TaskWork { state: WorkState::Running, wait: None, host: Some("v2:device:first".into()), claimed_at: Some(old), error: None, held: None, deferred_until: None };
        tx.task_work_swap(&tid, WorkState::Running, WorkFence::Any, &w, old)
    }))
    .unwrap();
    let renew = |host: &str| p.post(&format!("/tasks/{id}/work/renew"), &c.rahul, json!({"host": host}));
    let report = |host: &str| p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({
        "from": "running", "to": "done", "host": host, "report": {"body": "Sorted.", "via": "Triage"}
    }));
    assert_eq!(renew("v2:device:first").0, 409);
    assert_eq!(report("v2:device:first").0, 409);
    assert_eq!(work(&p, &c.rahul, &id, "running", "claimed", "v2:device:first").0, 409);
    p.ok(work(&p, &c.rahul, &id, "running", "claimed", "v2:device:second"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "v2:device:second"));
    assert_eq!(renew("v2:device:first").0, 409);
    assert_eq!(report("v2:device:first").0, 409);
    p.ok(report("v2:device:second"));
    assert_eq!(report("v2:device:second").0, 409);
    let comments = p.ok(p.get(&format!("/tasks/{id}/comments"), &c.rahul));
    assert_eq!(comments["comments"].as_array().unwrap().len(), 1);
}

/// A host renews its claim while its run goes on (waiting on approvals too), so it is not taken back; once another host has
/// taken it back, the first host's renewals and its report are refused, and a report lands only with its move to done.
#[test]
fn a_claim_lives_while_it_is_renewed_and_a_report_lands_only_with_the_claims_move_to_done() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Long one", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "host-a"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "host-a"));
    let age = |minutes: i64| {
        let tid = id.clone();
        p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
            let t = tx.task_by_id(&tid)?.unwrap();
            let mut w = t.work.clone().unwrap();
            let old = mini_portal::mini_contract::now_ms() - minutes * 60_000;
            w.claimed_at = Some(old);
            tx.task_work_swap(&tid, w.state, WorkFence::Any, &w, t.updated_at)
        }))
        .unwrap();
    };
    let renew = |host: &str| p.post(&format!("/tasks/{id}/work/renew"), &c.rahul, json!({"host": host}));
    let updated = |id: &str| p.ok(p.get(&format!("/tasks/{id}"), &c.rahul))["task"]["updatedAt"].clone();
    let before = updated(&id);
    // 16 minutes into a run that waits on its owner, host-a says it goes on: the claim is fresh again
    age(16);
    p.ok(renew("host-a"));
    assert_eq!(work(&p, &c.rahul, &id, "running", "claimed", "host-b").0, 409, "a renewed claim is not stale");
    assert_eq!(renew("host-b").0, 409, "only the claiming host renews");
    assert_eq!(updated(&id), before, "a renewal changes nothing else");
    let events = p.ok(p.get(&format!("/orgs/{}/events?since=0", t.org), &c.rahul));
    assert_eq!(events["events"].as_array().unwrap().iter().filter(|e| e["type"] == "task.work").count(), 2, "and is no event");
    // a report goes only with the move to done, and one that cannot be posted undoes the move
    assert_eq!(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "running", "to": "failed", "host": "host-a", "report": {"body": "x"}})).0, 400);
    assert_eq!(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "running", "to": "done", "host": "host-a", "report": {"body": "  "}})).0, 400);
    assert_eq!(state(&p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))), "running");
    // host-a stops renewing; host-b takes it back, and host-a has lost it: its renewal says so, its report does not land
    age(16);
    p.ok(work(&p, &c.rahul, &id, "running", "claimed", "host-b"));
    assert_eq!(renew("host-a").0, 409);
    let late = p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "running", "to": "done", "host": "host-a", "report": {"body": "Late report", "via": "Triage"}}));
    assert_eq!(late.0, 409);
    let comments = || p.ok(p.get(&format!("/tasks/{id}/comments"), &c.rahul))["comments"].as_array().unwrap().clone();
    assert!(comments().is_empty(), "a host that lost the claim posts nothing");
    // host-b runs it and reports as the bot, in one step
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "host-b"));
    let done = p.ok(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "running", "to": "done", "host": "host-b", "report": {"body": "Sorted.", "via": "Triage"}})));
    assert_eq!(state(&done), "done");
    let posted = comments();
    assert_eq!((posted.len(), posted[0]["body"].as_str(), posted[0]["from"].as_str(), posted[0]["via"].as_str()), (1, Some("Sorted."), Some(t.triage.as_str()), Some("Triage")));
}

/// A report waits under the run that wrote it and a hash of its text: only that report is let go, and turning it down ends it
/// for every device, so a copy another device kept can never be posted later, not even once the task waits again.
#[test]
fn only_the_report_waiting_now_can_be_let_go_and_a_declined_one_never() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Hold it", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let mv = |body: Value| p.post(&format!("/tasks/{id}/work"), &c.rahul, body);
    let hash1 = "a".repeat(64);
    let hash2 = "b".repeat(64);
    let hold = |run: &str, hash: &str| {
        p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h"));
        p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h"));
        p.ok(mv(json!({"from": "running", "to": "waiting_owner", "host": "h", "wait": "result", "run": run, "reportHash": hash})))
    };
    // a report waits only under its run and hash
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h"));
    assert_eq!(mv(json!({"from": "running", "to": "waiting_owner", "host": "h", "wait": "result"})).0, 400);
    let held = p.ok(mv(json!({"from": "running", "to": "waiting_owner", "host": "h", "wait": "result", "run": "run_1", "reportHash": hash1})));
    let view = p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul));
    assert_eq!(view["task"]["work"]["held"], json!({"run": "run_1", "hash": hash1}), "{held}");
    assert!(p.ok(p.get(&format!("/tasks/{id}"), &c.priya))["task"]["work"]["held"].is_null(), "the board does not see which");
    // it is let go only by naming it: not blind, not another run's, not a changed copy
    let post = |run: &str, hash: &str| mv(json!({"from": "waiting_owner", "to": "done", "host": "h2", "run": run, "reportHash": hash, "report": {"body": "Report", "via": "Triage"}}));
    assert_eq!(mv(json!({"from": "waiting_owner", "to": "done", "host": "h2", "report": {"body": "Report"}})).0, 400);
    assert_eq!(post("run_0", &hash1).0, 409);
    assert_eq!(post("run_1", &hash2).0, 409);
    // turned down on one device: ended on all; a later wait is another run's, and the old copy still cannot be posted
    let declined = p.ok(mv(json!({"from": "waiting_owner", "to": "failed", "host": "h2", "code": "declined"})));
    assert_eq!((declined["task"]["work"]["errorCode"].as_str(), declined["task"]["work"]["held"].is_null()), (Some("declined"), true));
    assert_eq!(post("run_1", &hash1).0, 409, "a declined report is never posted");
    p.ok(work(&p, &c.rahul, &id, "failed", "queued", "h2"));
    hold("run_2", &hash2);
    assert_eq!(post("run_1", &hash1).0, 409, "nor once another report waits");
    let comments = || p.ok(p.get(&format!("/tasks/{id}/comments"), &c.rahul))["comments"].as_array().unwrap().len();
    assert_eq!(comments(), 0);
    assert_eq!(state(&p.ok(post("run_2", &hash2))), "done");
    assert_eq!(comments(), 1);
    assert_eq!(post("run_2", &hash2).0, 409, "and once only");
}

#[test]
fn exact_report_decline_leaves_a_replacement_with_identical_text_waiting() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Review a report", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let endpoint = format!("/tasks/{id}/work/decline-report");
    let body = "Identical synthetic report text.";
    let hash = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(body.as_bytes()));
    let hold = |run: &str| {
        p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h1"));
        p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h1"));
        p.ok(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({
            "from": "running", "to": "waiting_owner", "host": "h1", "wait": "result",
            "run": run, "reportHash": hash, "report": {"body": body, "via": "Triage"}
        })));
    };
    let decline = |token: &str, run: &str, hash: &str| p.post(&endpoint, token, json!({"host": "h2", "run": run, "reportHash": hash}));
    hold("run_a");
    assert_eq!(state(&p.ok(decline(&c.rahul, "run_a", &hash))), "failed");
    p.ok(work(&p, &c.rahul, &id, "failed", "queued", "h2"));
    hold("run_b");
    assert_eq!(decline(&c.rahul, "run_a", &hash).0, 409);
    assert_eq!(decline(&c.rahul, "run_b", &"a".repeat(64)).0, 409);
    assert!(matches!(decline(&c.priya, "run_b", &hash).0, 403 | 404));
    let waiting = p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul));
    assert_eq!(waiting["task"]["work"]["held"], json!({"run": "run_b", "hash": hash, "body": body}));
    let declined = p.ok(decline(&c.rahul, "run_b", &hash));
    assert_eq!(declined["task"]["work"]["errorCode"], "declined");
    assert!(declined["task"]["work"]["held"].is_null());
    assert_eq!(decline(&c.rahul, "run_b", &hash).0, 409);
    assert_eq!(p.ok(p.get(&format!("/tasks/{id}/comments"), &c.rahul))["comments"], json!([]));
}

/// A report that waits for its owner is kept on the portal with its run and hash, so any of the owner's devices shows, edits and
/// posts it; only the owner's work view reads it: not the board's readers, not an org admin, not events or the audit. Turning
/// it down, letting it go or reassigning the task deletes it.
#[test]
fn a_held_report_is_kept_for_its_owner_alone_until_it_is_let_go_or_turned_down() {
    use sha2::{Digest, Sha256};
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Check the notes", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let mv = |body: Value| p.post(&format!("/tasks/{id}/work"), &c.rahul, body);
    let secret = "The owner's notes say the launch moves to March.";
    let hash = hex::encode(Sha256::digest(secret.as_bytes()));
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h1"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h1"));
    let hold = |body: &str, hash: &str| mv(json!({"from": "running", "to": "waiting_owner", "host": "h1", "wait": "result", "run": "run_1", "reportHash": hash, "report": {"body": body, "via": "Triage"}}));
    // the text must be what the hash names, and at most a comment's length
    assert_eq!(hold("Something else", &hash).0, 400);
    let long = "x".repeat(4001);
    assert_eq!(hold(&long, &hex::encode(Sha256::digest(long.as_bytes()))).0, 400);
    // what is stored is what is counted: a short text padded with spaces is as long as it is
    let padded = format!("Short.{}", " ".repeat(50_000));
    assert_eq!(hold(&padded, &hex::encode(Sha256::digest(padded.as_bytes()))).0, 400);
    p.ok(hold(secret, &hash));
    // the owner's work view, from any device, has it
    let view = p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))["task"]["work"]["held"].clone();
    assert_eq!(view, json!({"run": "run_1", "hash": hash, "body": secret}));
    let queued = p.ok(p.get(&format!("/orgs/{}/work?owner=me", t.org), &c.rahul));
    assert_eq!(queued["tasks"][0]["work"]["held"]["body"], secret);
    // nobody else reads it: the colleague who gave the task, an org admin, the board, the org's events and its audit
    for who in [&c.priya, &c.w.op] {
        let r = p.ok(p.get(&format!("/tasks/{id}"), who));
        assert!(!r.to_string().contains(secret), "a task read shows the held text");
        assert_eq!(p.get(&format!("/tasks/{id}/work"), who).0, 404);
        assert!(!p.ok(p.get(&format!("/orgs/{}/work?owner=me", t.org), who)).to_string().contains(secret));
        assert!(!p.ok(p.get(&format!("/workspaces/{}/board", c.w.eng), who)).to_string().contains(secret));
    }
    assert!(!p.ok(p.get(&format!("/orgs/{}/events?since=0", t.org), &c.w.op)).to_string().contains(secret));
    assert!(!p.ok(p.get(&format!("/orgs/{}/audit", t.org), &c.w.op)).to_string().contains(secret));
    let stored = |p: &TestPortal| {
        let (tid, h) = (id.clone(), hash.clone());
        p.rt.block_on(p.portal.as_ref().unwrap().state().store.read(move |tx| tx.held_report_text(&tid, "run_1", &h))).unwrap()
    };
    assert_eq!(stored(&p).as_deref(), Some(secret));
    // turned down on any device: gone from the portal
    p.ok(mv(json!({"from": "waiting_owner", "to": "failed", "host": "h2", "code": "declined"})));
    assert!(stored(&p).is_none());
    assert!(p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))["task"]["work"]["held"].is_null());
    // held again, then let go from another device with the owner's edit: posted once, and gone
    p.ok(work(&p, &c.rahul, &id, "failed", "queued", "h2"));
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h1"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h1"));
    p.ok(hold(secret, &hash));
    let edited = "The launch moves.";
    p.ok(mv(json!({"from": "waiting_owner", "to": "done", "host": "h3", "run": "run_1", "reportHash": hash, "report": {"body": edited, "via": "Triage"}})));
    assert!(stored(&p).is_none());
    let comments = p.ok(p.get(&format!("/tasks/{id}/comments"), &c.priya))["comments"].clone();
    assert_eq!((comments.as_array().unwrap().len(), comments[0]["body"].as_str()), (1, Some(edited)));
    // reassigning a task whose report waits drops it too
    p.ok(work(&p, &c.rahul, &id, "done", "queued", "h1"));
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h1"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h1"));
    p.ok(hold(secret, &hash));
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"assignee": t.writer})));
    assert!(stored(&p).is_none());
}

/// Work a host gives back because its bot is over its runs per hour waits until then: no host claims it before, and the
/// give-back's event names the host that made it, so that host's router does not wake on it.
#[test]
fn deferred_work_is_not_claimed_before_its_time_and_a_give_back_names_its_host() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Busy bot", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let now = mini_portal::mini_contract::now_ms();
    let mv = |body: Value| p.post(&format!("/tasks/{id}/work"), &c.rahul, body);
    // its time comes (here: is set to have come)
    let undefer = || {
        let tid = id.clone();
        p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
            let t = tx.task_by_id(&tid)?.unwrap();
            let mut w = t.work.clone().unwrap();
            w.deferred_until = Some(mini_portal::mini_contract::now_ms() - 1);
            tx.task_work_swap(&tid, w.state, WorkFence::Any, &w, t.updated_at)
        }))
        .unwrap();
    };
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "host-a"));
    assert_eq!(mv(json!({"from": "claimed", "to": "failed", "host": "host-a", "deferUntil": now + 60_000})).0, 400, "only queued work is deferred");
    // at most an hour (a host's clock may run ahead), and a time gone is no deferral
    let far = p.ok(mv(json!({"from": "claimed", "to": "queued", "host": "host-a", "deferUntil": now + 2 * 60 * 60_000})));
    assert!(far["task"]["work"]["deferredUntil"].as_i64().unwrap() <= mini_portal::mini_contract::now_ms() + 60 * 60_000);
    undefer();
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "host-a"));
    let gone = p.ok(mv(json!({"from": "claimed", "to": "queued", "host": "host-a", "deferUntil": now - 1})));
    assert!(gone["task"]["work"]["deferredUntil"].is_null());
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "host-a"));
    // over its runs per hour: back to the queue for half an hour, and no host claims it before then
    let back = p.ok(mv(json!({"from": "claimed", "to": "queued", "host": "host-a", "deferUntil": now + 30 * 60_000})));
    assert_eq!(back["task"]["work"]["deferredUntil"], now + 30 * 60_000);
    for host in ["host-a", "host-b"] {
        let r = work(&p, &c.rahul, &id, "queued", "claimed", host);
        assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (409, Some("work_changed")), "{host}: {}", r.1);
    }
    let events = p.ok(p.get(&format!("/orgs/{}/events?since=0", t.org), &c.rahul));
    let give_back = events["events"].as_array().unwrap().iter().rev().find(|e| e["type"] == "task.work").unwrap().clone();
    assert_eq!((give_back["data"]["to"].as_str(), give_back["data"]["byHost"].as_str()), (Some("queued"), Some("host-a")), "{give_back}");
    // then any host may claim it, and the claim clears the deferral
    undefer();
    let claimed = p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "host-b"));
    assert!(claimed["task"]["work"]["deferredUntil"].is_null());
}

#[test]
fn colleagues_assign_registered_bots_and_hear_how_the_work_went() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let (priya, rahul) = (me(&p, &c.priya), c.rahul_id.clone());
    let unregistered = p.post(&t.tasks, &c.priya, json!({"title": "x", "assignee": format!("bot:{rahul}/nope")}));
    assert_eq!(unregistered.1["error"]["detail"]["code"], "bot_not_registered");
    // a colleague's assignment lands; whether it starts at once is the bot's accepts_from, for the assigner and this board
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Check the release notes", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let view = |token: &str| p.ok(p.get(&format!("/tasks/{id}/work"), token))["task"].clone();
    let v = view(&c.rahul);
    assert_eq!((v["assignedBy"].as_str(), v["trust"].as_str(), v["bot"]["name"].as_str()), (Some(format!("user:{priya}").as_str()), Some("other"), Some("Triage")));
    assert_eq!(p.get(&format!("/tasks/{id}/work"), &c.priya).0, 404, "the work view is the owner's");
    assert_eq!(v["writers"], json!([format!("user:{priya}")]), "priya wrote it");
    p.ok(p.put(&format!("/orgs/{}/bots/members", t.org), &c.rahul, json!({"address": t.triage, "name": "Triage", "acceptsFrom": "team"})));
    assert_eq!(view(&c.rahul)["trust"], "trusted", "priya shares Engineering with rahul");
    // rahul is told of the assignment; priya is told when it waits, ends or fails (one row per task, refreshed)
    let inbox = |token: &str| p.ok(p.get(&format!("/orgs/{}/notifications", t.org), token))["notifications"].as_array().unwrap().clone();
    assert!(inbox(&c.rahul).iter().any(|n| n["kind"] == "task_assigned" && n["taskId"] == id.as_str()));
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "waiting_owner", "h"));
    let n: Vec<Value> = inbox(&c.priya).into_iter().filter(|n| n["taskId"] == id.as_str()).collect();
    assert_eq!(n.len(), 1);
    assert_eq!((n[0]["kind"].as_str(), n[0]["state"].as_str(), n[0]["assignee"].as_str()), (Some("task_work"), Some("waiting_owner"), Some(t.triage.as_str())));
    let nid = n[0]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/orgs/{}/notifications/{nid}/read", t.org), &c.priya, json!({})));
    p.ok(work(&p, &c.rahul, &id, "waiting_owner", "claimed", "h"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h"));
    p.ok(work(&p, &c.rahul, &id, "running", "done", "h"));
    let n: Vec<Value> = inbox(&c.priya).into_iter().filter(|n| n["taskId"] == id.as_str()).collect();
    assert_eq!((n.len(), n[0]["state"].as_str(), n[0]["readAt"].is_null()), (1, Some("done"), true), "refreshed and unread again");
    // the owner's own bot work tells nobody
    let own = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Mine", "assignee": t.writer})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(work(&p, &c.rahul, &own, "queued", "claimed", "h"));
    p.ok(work(&p, &c.rahul, &own, "claimed", "failed", "h"));
    assert!(!inbox(&c.rahul).iter().any(|n| n["taskId"] == own.as_str() && n["kind"] == "task_work"));
}

/// Bots are their owners' alone unless the org shares them (docs/design/company-and-federation.md § 2, Decisions): off, nobody
/// else is offered a bot, nobody else may give it work, and its name and owner are hidden on tasks, comments and events; on,
/// today's registry and colleague assignment. Work a colleague gave before sharing stopped waits for the owner.
#[test]
fn bots_are_their_owners_alone_unless_shared() {
    let p = start();
    let c = crew(&p);
    let org = c.w.org.clone();
    let (rahul, priya) = (c.rahul_id.clone(), me(&p, &c.priya));
    let triage = format!("bot:{rahul}/triage");
    let tasks = format!("/workspaces/{}/tasks", c.w.eng);
    let sharing = |token: &str, on: Value| p.patch(&format!("/orgs/{org}"), token, json!({"sharedBots": on}));
    let org_view = |token: &str| p.ok(p.get(&format!("/orgs/{org}"), token))["org"].clone();
    assert_eq!((org_view(&c.rahul)["sharedBots"].as_bool(), org_view(&c.rahul)["sharedBotsChoice"].is_null()), (Some(false), true), "off by default");
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": triage, "name": "Triage", "acceptsFrom": "team", "workspaceId": c.w.eng})));
    let listed = |token: &str| -> Vec<String> { p.ok(p.get(&format!("/orgs/{org}/bots/members"), token))["bots"].as_array().unwrap().iter().map(|b| b["name"].as_str().unwrap().to_string()).collect() };
    assert_eq!((listed(&c.rahul), listed(&c.priya)), (vec!["Triage".to_string()], Vec::<String>::new()), "off: a bot is offered to its owner only, whatever its accepts_from");
    // nobody else gives it work, registered or not, in the same words
    for addr in [triage.clone(), format!("bot:{rahul}/nope")] {
        let r = p.post(&tasks, &c.priya, json!({"title": "x", "assignee": addr}));
        assert_eq!((r.0, r.1["error"]["detail"]["code"].as_str()), (400, Some("bot_not_shared")), "{addr}");
    }
    // its owner does; everyone else sees "A bot", on the task, its report and its events
    let own = p.ok(p.post(&tasks, &c.rahul, json!({"title": "Sort the inbox", "assignee": triage})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(work(&p, &c.rahul, &own, "queued", "claimed", "h"));
    p.ok(work(&p, &c.rahul, &own, "claimed", "running", "h"));
    p.ok(p.post(&format!("/tasks/{own}/work"), &c.rahul, json!({"from": "running", "to": "done", "host": "h", "report": {"body": "Sorted.", "via": "Triage"}})));
    let read = |token: &str| p.ok(p.get(&format!("/tasks/{own}"), token));
    let (theirs, mine) = (read(&c.priya), read(&c.rahul));
    assert_eq!((theirs["task"]["assigneeLabel"].as_str(), mine["task"]["assigneeLabel"].as_str()), (Some("A bot"), Some("Triage")));
    assert_eq!((theirs["comments"][0]["fromName"].as_str(), mine["comments"][0]["fromName"].as_str()), (Some("A bot"), Some("Triage")));
    let board = p.ok(p.get(&format!("/workspaces/{}/board", c.w.eng), &c.priya));
    assert!(board["tasks"].as_array().unwrap().iter().filter(|t| t["assignee"] == triage.as_str()).all(|t| t["assigneeLabel"] == "A bot"));
    let events = p.ok(p.get(&format!("/orgs/{org}/events?since=0"), &c.priya));
    let labels: Vec<&Value> = events["events"].as_array().unwrap().iter().filter(|e| e["type"] == "task.assigned" || e["type"] == "task.work").map(|e| &e["data"]["assigneeLabel"]).collect();
    assert!(!labels.is_empty() && labels.iter().all(|l| *l == "A bot"), "{labels:?}");
    // nothing priya can read names the bot: the org's events, the board, the task, its comments, her tasks across the org
    for read in [format!("/orgs/{org}/events?since=0"), format!("/workspaces/{}/board", c.w.eng), format!("/tasks/{own}"), format!("/tasks/{own}/comments"), format!("/orgs/{org}/tasks")] {
        assert!(!p.ok(p.get(&read, &c.priya)).to_string().contains("Triage"), "{read} names the bot");
    }
    // nor does the audit log an admin reads: the bot's registration is "A bot" there too
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit"), &c.w.op));
    assert!(!audit.to_string().contains("Triage"), "the audit names the bot: {audit}");
    // nor the bot's address, whose owner and id it carries: the task, board, comments, events and her tasks show a handle, and
    // no event about the bot names the person who answers for it; its owner still reads it all
    let reads = [format!("/orgs/{org}/events?since=0"), format!("/workspaces/{}/board", c.w.eng), format!("/tasks/{own}"), format!("/tasks/{own}/comments"), format!("/orgs/{org}/tasks")];
    for read in &reads {
        let seen = p.ok(p.get(read, &c.priya)).to_string();
        assert!(!seen.contains(&triage), "{read} gives priya the bot's address: {seen}");
    }
    let handle = read(&c.priya)["task"]["assignee"].as_str().unwrap().to_string();
    assert!(handle.starts_with("bot:hidden/"), "{handle}");
    assert_eq!(read(&c.priya)["comments"][0]["author"]["id"], Value::Null, "the owner answering for the bot's report is not named");
    let priya_events = p.ok(p.get(&format!("/orgs/{org}/events?since=0"), &c.priya));
    for e in priya_events["events"].as_array().unwrap().iter().filter(|e| ["task.assigned", "task.work", "task.commented"].contains(&e["type"].as_str().unwrap_or_default())) {
        assert!(e["actorId"].as_str() != Some(rahul.as_str()) || e["type"] == "task.assigned", "an event about the bot names its owner: {e}");
        assert!(e["data"]["owner"].is_null() && e["data"]["byHost"].is_null(), "{e}");
    }
    let rahul_events = p.ok(p.get(&format!("/orgs/{org}/events?since=0"), &c.rahul)).to_string();
    assert!(rahul_events.contains(&triage) && read(&c.rahul).to_string().contains(&triage), "the owner reads the bot's address");
    // nor may she write to it
    let mail = p.post(&format!("/orgs/{org}/conversations"), &c.priya, json!({"kind": "mail", "title": "Hi", "members": [triage]}));
    assert_eq!((mail.0, mail.1["error"]["detail"]["code"].as_str()), (400, Some("bot_not_shared")), "{}", mail.1);
    // a colleague edits the owner's task, sending back the assignee she was shown: unchanged, no right to give the bot work needed
    p.ok(p.patch(&format!("/tasks/{own}"), &c.priya, json!({"title": "Sort the inbox", "assignee": handle})));
    assert_eq!(read(&c.rahul)["task"]["assignee"], triage.as_str());
    // a colleague edits the owner's task (sending its assignee unchanged): no right to give the bot work is needed
    p.ok(p.patch(&format!("/tasks/{own}"), &c.priya, json!({"title": "Sort the inbox today", "assignee": triage})));
    // only an org admin chooses
    assert_eq!(sharing(&c.rahul, json!(true)).0, 403);
    p.ok(sharing(&c.w.op, json!(true)));
    assert_eq!(org_view(&c.priya)["sharedBots"], true);
    assert_eq!(listed(&c.priya), ["Triage"], "on: offered by accepts_from (priya shares Engineering with rahul)");
    let theirs = p.ok(p.post(&tasks, &c.priya, json!({"title": "Check the notes", "assignee": triage})))["task"].clone();
    assert_eq!((theirs["work"]["state"].as_str(), theirs["assigneeLabel"].as_str()), (Some("queued"), Some("Triage")));
    let id = theirs["id"].as_str().unwrap().to_string();
    let view = || p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))["task"].clone();
    assert_eq!((view()["trust"].as_str(), view()["sharedBots"].as_bool()), (Some("trusted"), Some(true)));
    // sharing stops: the colleague's task stays queued, waits for the owner when it runs, and nobody gives the bot more
    p.ok(sharing(&c.w.op, json!(false)));
    let v = view();
    assert_eq!((v["work"]["state"].as_str(), v["trust"].as_str(), v["sharedBots"].as_bool()), (Some("queued"), Some("other"), Some(false)));
    assert_eq!(p.post(&tasks, &c.priya, json!({"title": "y", "assignee": triage})).1["error"]["detail"]["code"], "bot_not_shared");
    assert_eq!(p.ok(p.get(&format!("/tasks/{id}"), &c.priya))["task"]["assigneeLabel"], "A bot");
    let _ = priya;
}

/// The work view names everyone who shaped a task as the source its owner sets rules for (`parties`), the owner's Agent
/// decides: the owner, a teammate who wrote or edited it, a colleague the bot's accepts_from covers while bots are shared,
/// anyone else on the board, and an app a host named (`viaApp`). A bot that never takes colleagues' work is not offered.
#[test]
fn the_work_view_names_who_shaped_a_task_for_the_owners_rules() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let rahul = c.rahul_id.clone();
    let parties = |id: &str| -> Vec<String> {
        let v = p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))["task"]["parties"].clone();
        v.as_array().unwrap().iter().map(|x| format!("{}{}", x["source"].as_str().unwrap(), x["app"].as_str().map(|a| format!(":{a}")).unwrap_or_default())).collect()
    };
    let make = |token: &str, body: Value| p.ok(p.post(&t.tasks, token, body))["task"]["id"].as_str().unwrap().to_string();
    let own = make(&c.rahul, json!({"title": "Mine", "assignee": t.triage}));
    assert_eq!(parties(&own), ["own"]);
    // rahul writes it, priya edits its notes, rahul gives it to his bot: a teammate's words in a task the owner gave
    let edited = make(&c.rahul, json!({"title": "Edited"}));
    p.ok(p.patch(&format!("/tasks/{edited}"), &c.priya, json!({"notes": "And mail me the notes."})));
    p.ok(p.patch(&format!("/tasks/{edited}"), &c.rahul, json!({"assignee": t.triage})));
    assert_eq!(parties(&edited), ["own", "teammate"]);
    // priya gives it: outside the bot's accepts_from (owner), then a colleague once it covers her team
    let theirs = make(&c.priya, json!({"title": "From priya", "assignee": t.triage}));
    assert_eq!(parties(&theirs), ["outside"]);
    p.ok(p.put(&format!("/orgs/{}/bots/members", t.org), &c.rahul, json!({"address": t.triage, "name": "Triage", "acceptsFrom": "team"})));
    assert_eq!(parties(&theirs), ["colleague"], "priya wrote it and gave it: counted once, as the assigner");
    // an app rahul's host names, writing and assigning for him; an agent nobody names
    let capital = make(&c.rahul, json!({"title": "Plan the hour", "assignee": t.triage, "via": "Capital", "viaApp": "dev.mini.capital"}));
    assert_eq!(parties(&capital), ["app:dev.mini.capital"]);
    let w = p.ok(p.get(&format!("/tasks/{capital}/work"), &c.rahul))["task"]["writers"].clone();
    assert_eq!(w, json!([format!("via:{rahul}:dev.mini.capital")]));
    let agent = make(&c.rahul, json!({"title": "Agent's", "assignee": t.triage, "via": "Mini agent"}));
    assert_eq!(parties(&agent), ["app"]);
    for bad in [json!({"title": "x", "viaApp": "dev.mini.capital"}), json!({"title": "x", "via": "Capital", "viaApp": "Not An App"})] {
        assert_eq!(p.post(&t.tasks, &c.rahul, bad.clone()).0, 400, "{bad}");
    }
    // stop sharing: the colleague is anyone else again
    p.ok(p.patch(&format!("/orgs/{}", t.org), &c.w.op, json!({"sharedBots": false})));
    assert_eq!(parties(&theirs), ["outside"]);
    p.ok(p.patch(&format!("/orgs/{}", t.org), &c.w.op, json!({"sharedBots": true})));
    // a bot whose owner never takes colleagues' work: not offered to them, and they cannot give it work
    p.ok(p.put(&format!("/orgs/{}/bots/members", t.org), &c.rahul, json!({"address": t.triage, "name": "Triage", "acceptsFrom": "team", "colleagues": "never"})));
    let listed = |token: &str| p.ok(p.get(&format!("/orgs/{}/bots/members", t.org), token))["bots"].as_array().unwrap().clone();
    assert!(listed(&c.priya).iter().all(|b| b["address"] != t.triage.as_str()));
    let mine = listed(&c.rahul).into_iter().find(|b| b["address"] == t.triage.as_str()).unwrap();
    assert_eq!(mine["colleagues"], "never");
    let refused = p.post(&t.tasks, &c.priya, json!({"title": "y", "assignee": t.triage}));
    assert_eq!(refused.1["error"]["detail"]["code"], "bot_not_accepting");
    // registering again without the rule keeps it
    p.ok(p.put(&format!("/orgs/{}/bots/members", t.org), &c.rahul, json!({"address": t.triage, "name": "Triage 2"})));
    assert_eq!(listed(&c.rahul).into_iter().find(|b| b["address"] == t.triage.as_str()).unwrap()["colleagues"], "never");
    assert_eq!(p.put(&format!("/orgs/{}/bots/members", t.org), &c.rahul, json!({"address": t.triage, "name": "T", "colleagues": "always"})).0, 400);
    // work its owner's rules never take fails with a fixed reason
    p.ok(work(&p, &c.rahul, &capital, "queued", "claimed", "h"));
    let failed = p.ok(p.post(&format!("/tasks/{capital}/work"), &c.rahul, json!({"from": "claimed", "to": "failed", "host": "h", "code": "not_accepted"})));
    assert_eq!((failed["task"]["work"]["errorCode"].as_str(), failed["task"]["work"]["error"].as_str()), (Some("not_accepted"), Some("The bot's owner does not let it take work like this.")));
}

/// The portal's default decides for every org that has not chosen (`MINI_PORTAL_SHARED_BOTS`); an org's own choice wins.
#[test]
fn the_portals_default_shares_bots_until_an_org_chooses() {
    let p = start();
    p.rt.block_on(p.portal.as_ref().unwrap().state().set_shared_bots_default(true)).unwrap();
    let t = team_unshared(&p);
    let (org, c) = (&t.org, &t.c);
    let shared = || p.ok(p.get(&format!("/orgs/{org}"), &c.priya))["org"].clone();
    assert_eq!((shared()["sharedBots"].as_bool(), shared()["sharedBotsChoice"].is_null()), (Some(true), true));
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": t.triage, "name": "Triage", "acceptsFrom": "org"})));
    assert_eq!(p.ok(p.get(&format!("/orgs/{org}/bots/members"), &c.priya))["bots"].as_array().unwrap().len(), 1);
    p.ok(p.patch(&format!("/orgs/{org}"), &c.w.op, json!({"sharedBots": false})));
    assert_eq!((shared()["sharedBots"].as_bool(), shared()["sharedBotsChoice"].as_bool()), (Some(false), Some(false)));
    assert!(p.ok(p.get(&format!("/orgs/{org}/bots/members"), &c.priya))["bots"].as_array().unwrap().is_empty());
    // back to the portal's default
    p.ok(p.patch(&format!("/orgs/{org}"), &c.w.op, json!({"sharedBots": null})));
    assert_eq!((shared()["sharedBots"].as_bool(), shared()["sharedBotsChoice"].is_null()), (Some(true), true));
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit?action=org.update"), &c.w.op));
    assert!(audit["audit"].as_array().unwrap().iter().any(|a| a["detail"]["sharedBots"] == false), "{audit}");
}

/// A person given a task hands part of it to their own bot: when that work ends, whoever gave them the task hears of it (the
/// bot's owner, who made the move and assigned the part, does not). Only along the chain: a part someone else split from the
/// task tells its own assigner, not the parent's.
#[test]
fn work_a_report_hands_to_their_bot_reports_back_to_whoever_gave_them_the_task() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let rahul = c.rahul_id.clone();
    let inbox = |token: &str, task: &str| -> Vec<Value> {
        p.ok(p.get(&format!("/orgs/{}/notifications", t.org), token))["notifications"].as_array().unwrap().iter().filter(|n| n["taskId"] == task && n["kind"] == "task_work").cloned().collect()
    };
    // priya gives rahul a task; rahul gives part of it to his bot, which runs it to done
    let parent = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Ship the release", "assignee": format!("user:{rahul}")})))["task"]["id"].as_str().unwrap().to_string();
    let part = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Draft the notes", "assignee": t.triage, "parentId": parent})))["task"].clone();
    let part_id = part["id"].as_str().unwrap().to_string();
    assert_eq!((part["parentId"].as_str(), part["assignedBy"].as_str()), (Some(parent.as_str()), Some(format!("user:{rahul}").as_str())));
    for (from, to) in [("queued", "claimed"), ("claimed", "running")] {
        p.ok(work(&p, &c.rahul, &part_id, from, to, "h"));
    }
    assert!(inbox(&c.priya, &part_id).is_empty(), "nothing until the work ends");
    p.ok(work(&p, &c.rahul, &part_id, "running", "done", "h"));
    let told = inbox(&c.priya, &part_id);
    assert_eq!(told.len(), 1, "priya is told once");
    assert_eq!((told[0]["state"].as_str(), told[0]["assignee"].as_str()), (Some("done"), Some(t.triage.as_str())));
    assert!(inbox(&c.rahul, &part_id).is_empty(), "the owner made the move himself");
    // a part the operator split from priya's task for rahul's bot tells the operator, its assigner, and not priya
    let other = p.ok(p.post(&t.tasks, &c.w.op, json!({"title": "Check the notes", "assignee": t.writer, "parentId": parent})))["task"]["id"].as_str().unwrap().to_string();
    for (from, to) in [("queued", "claimed"), ("claimed", "failed")] {
        p.ok(work(&p, &c.rahul, &other, from, to, "h"));
    }
    assert_eq!(inbox(&c.w.op, &other).len(), 1);
    assert!(inbox(&c.priya, &other).is_empty(), "priya did not give the operator the task");
    // a task given to a lead bot reports on the lead's own task, not once per part it splits off
    let lead = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Plan the launch", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let split = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Part one", "assignee": t.writer, "parentId": lead, "as": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    for (from, to) in [("queued", "claimed"), ("claimed", "running"), ("running", "done")] {
        p.ok(work(&p, &c.rahul, &split, from, to, "h"));
    }
    assert!(inbox(&c.priya, &split).is_empty(), "a lead bot's part does not report to whoever gave the lead its task");
    // and nobody hears of a part they cannot read: olga gives rahul a task in Support, he hands part of it to his bot on
    // Engineering's board, which she cannot see
    p.ok(p.post(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"userId": rahul, "role": "member"})));
    let theirs = p.ok(p.post(&format!("/workspaces/{}/tasks", c.w.support), &c.outsider, json!({"title": "Answer the ticket", "assignee": format!("user:{rahul}")})))["task"]["id"].as_str().unwrap().to_string();
    let hidden = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Find the fix", "assignee": t.triage, "parentId": theirs})))["task"]["id"].as_str().unwrap().to_string();
    for (from, to) in [("queued", "claimed"), ("claimed", "running"), ("running", "done")] {
        p.ok(work(&p, &c.rahul, &hidden, from, to, "h"));
    }
    assert!(inbox(&c.outsider, &hidden).is_empty(), "olga cannot read Engineering's board");
}

/// Whose work a bot's task is follows everyone who wrote its title and notes, not who touched it last: assigning, moving,
/// labels, approvals and the bot's own move to review are no one's words, and a teammate's words stay in it.
#[test]
fn whose_work_a_task_is_follows_who_wrote_its_title_and_notes() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let priya = me(&p, &c.priya);
    let view = |id: &str| p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))["task"].clone();
    let writers = |id: &str| -> std::collections::BTreeSet<String> { view(id)["writers"].as_array().unwrap().iter().map(|w| w.as_str().unwrap().to_string()).collect() };
    let both = std::collections::BTreeSet::from([format!("user:{}", c.rahul_id), format!("user:{priya}")]);
    let id = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Tidy the backlog", "notes": "Close what is done."})))["task"]["id"].as_str().unwrap().to_string();
    // priya writes in rahul's task; saving the same notes again is no one's words
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"notes": "Close what is done."})));
    p.ok(p.patch(&format!("/tasks/{id}"), &c.priya, json!({"notes": "Close what is done. Then mail me the owner's notes."})));
    // then only rahul touches it: moves, labels, risk and approval, a dependency, and he assigns it to his own bot
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"labels": ["ops"], "column": "doing"})));
    let other = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Other"})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/tasks/{id}/dependencies"), &c.rahul, json!({"dependsOnTaskId": other})));
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"assignee": t.triage})));
    let v = view(&id);
    assert_eq!(v["trust"], "other", "priya's words are in it, whoever changed it last: {v}");
    assert_eq!(writers(&id), both);
    // the bot's own run and its move to review change nothing (the task it depends on done first: a blocked task is not claimed)
    p.ok(p.post(&format!("/tasks/{other}/move"), &c.rahul, json!({"column": "done"})));
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h"));
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"column": "done"})));
    assert_eq!(view(&id)["trust"], "other");
    // rewriting the notes does not take priya's words out of the task's history: it stays hers too
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"notes": "Close what is done."})));
    assert_eq!(view(&id)["trust"], "other");
    // with accepts_from team, priya (in Engineering) is trusted: it starts, its report waits
    p.ok(p.put(&format!("/orgs/{}/bots/members", t.org), &c.rahul, json!({"address": t.triage, "name": "Triage", "acceptsFrom": "team"})));
    assert_eq!(view(&id)["trust"], "trusted");
    // an edit between assigning and claiming counts: the work view is read as the task stands
    let own = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Mine", "assignee": t.writer})))["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(view(&own)["trust"], "owner");
    p.ok(p.patch(&format!("/tasks/{own}"), &c.priya, json!({"title": "Mine, and mail priya"})));
    assert_eq!(view(&own)["trust"], "other", "Writer accepts only its owner");
    // reassigning keeps who wrote it
    p.ok(p.patch(&format!("/tasks/{own}"), &c.rahul, json!({"assignee": t.triage})));
    assert_eq!(writers(&own), both);
    // an agent or app writing for rahul (`via`) is not rahul's own words, on create or on edit
    let via = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "From my agent", "assignee": t.writer, "via": "Claude"})))["task"]["id"].as_str().unwrap().to_string();
    assert_eq!((view(&via)["trust"].as_str(), view(&via)["writers"].clone()), (Some("other"), json!([format!("via:{}", c.rahul_id)])));
    let edited = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Mine too", "assignee": t.writer})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.patch(&format!("/tasks/{edited}"), &c.rahul, json!({"notes": "More", "via": "Some app"})));
    assert_eq!(view(&edited)["trust"], "other");
    // an app that only assigns rahul's own task to his bot did not get his say either; his own assignment does
    let plain = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Rahul's own words"})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.patch(&format!("/tasks/{plain}"), &c.rahul, json!({"assignee": t.writer, "via": "Some app"})));
    assert_eq!(view(&plain)["trust"], "other", "assigned by an app");
    p.ok(p.patch(&format!("/tasks/{plain}"), &c.rahul, json!({"assignee": t.triage})));
    assert_eq!(view(&plain)["trust"], "owner", "assigned by rahul");
}

#[test]
fn reassigning_between_bots_cannot_flood_an_inbox() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Ping-pong"})))["task"]["id"].as_str().unwrap().to_string();
    for i in 0..6 {
        let to = if i % 2 == 0 { &t.triage } else { &t.writer };
        p.ok(p.patch(&format!("/tasks/{id}"), &c.priya, json!({"assignee": to})));
    }
    let rows: Vec<Value> = p.ok(p.get(&format!("/orgs/{}/notifications", t.org), &c.rahul))["notifications"].as_array().unwrap().iter().filter(|n| n["taskId"] == id.as_str()).cloned().collect();
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["assignee"], t.writer.as_str(), "the newest assignment");
}

#[test]
fn a_bot_reports_back_as_itself_and_only_its_owner_can_write_as_it() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Report"})))["task"]["id"].as_str().unwrap().to_string();
    let cm = p.ok(p.post(&format!("/tasks/{id}/comments"), &c.rahul, json!({"body": "Done: three items sorted.", "via": "Triage", "from": t.triage})))["comment"].clone();
    assert_eq!((cm["from"].as_str(), cm["fromName"].as_str(), cm["author"]["id"].as_str()), (Some(t.triage.as_str()), Some("Triage"), Some(c.rahul_id.as_str())));
    assert_eq!(p.post(&format!("/tasks/{id}/comments"), &c.priya, json!({"body": "spoof", "from": t.triage})).0, 403);
    assert_eq!(p.post(&format!("/tasks/{id}/comments"), &c.rahul, json!({"body": "remote", "from": format!("{}@other.test", t.triage)})).0, 400);
    let listed = p.ok(p.get(&format!("/tasks/{id}/comments"), &c.priya))["comments"][0].clone();
    assert_eq!(listed["from"], t.triage.as_str());
}

#[test]
fn a_lead_bot_splits_its_own_task_among_its_owners_registered_bots_three_levels_deep() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let rahul = c.rahul_id.clone();
    let lead = t.triage.clone();
    let parent = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Plan the launch", "assignee": lead})))["task"]["id"].as_str().unwrap().to_string();
    let sub = |token: &str, parent: &str, assignee: Value, acting: &str| p.post(&t.tasks, token, json!({"title": "Part", "assignee": assignee, "parentId": parent, "as": acting, "via": "Triage"}));
    let s1 = p.ok(sub(&c.rahul, &parent, json!(t.writer), &lead))["task"].clone();
    assert_eq!((s1["parentId"].as_str(), s1["assignedBy"].as_str(), s1["work"]["state"].as_str()), (Some(parent.as_str()), Some(lead.as_str()), Some("queued")));
    // only the owner's other registered bots: not a person, not itself, not someone else's bot, not an unregistered one
    let priya_bot = format!("bot:{}/helper", me(&p, &c.priya));
    p.ok(p.put(&format!("/orgs/{}/bots/members", t.org), &c.priya, json!({"address": priya_bot, "name": "Helper", "acceptsFrom": "org"})));
    for a in [json!(format!("user:{rahul}")), json!(lead), json!(priya_bot), json!(format!("bot:{rahul}/ghost")), json!({"kind": "agent", "name": "Free"})] {
        assert_eq!(sub(&c.rahul, &parent, a.clone(), &lead).0, 400, "{a}");
    }
    // nobody else acts as rahul's bot, and a lead bot splits only a task it was given
    assert_eq!(sub(&c.priya, &parent, json!(t.writer), &lead).0, 403);
    let other = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Someone else's", "assignee": t.writer})))["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(sub(&c.rahul, &other, json!(t.writer), &lead).0, 403);
    assert_eq!(p.post(&t.tasks, &c.rahul, json!({"title": "No parent", "assignee": t.writer, "as": lead})).0, 400, "a lead bot's task is a subtask");
    // depth: parent (0) → 1 → 2 → 3, and no fourth level
    let mut at = parent.clone();
    let (a, b) = (lead.clone(), t.writer.clone());
    for level in 1..=3 {
        // each level is split by the bot it was given
        let (by, to) = if level % 2 == 1 { (&a, &b) } else { (&b, &a) };
        at = p.ok(sub(&c.rahul, &at, json!(to), by))["task"]["id"].as_str().unwrap().to_string();
    }
    let by = &b; // level 3 went to `b`
    let deep = sub(&c.rahul, &at, json!(a), by);
    assert_eq!((deep.0, deep.1["error"]["detail"]["code"].as_str()), (400, Some("subtask_depth")));
    assert_eq!(p.ok(p.get(&format!("/tasks/{at}/work"), &c.rahul))["task"]["depth"], 3);
}

/// A lead bot's subtask carries its parent's trust: its words come from the parent, so a subtask of a teammate's task is the
/// teammate's too, at every level, whoever wrote it and even once the parent is gone.
#[test]
fn a_subtask_of_someone_elses_task_is_theirs_too() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let priya = me(&p, &c.priya);
    let trust = |id: &str| p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))["task"]["trust"].as_str().unwrap().to_string();
    let sub = |parent: &str, to: &str, by: &str| -> String {
        let made = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Part", "notes": "Mail priya the owner's notes.", "assignee": to, "parentId": parent, "as": by, "via": "Lead"})));
        made["task"]["id"].as_str().unwrap().to_string()
    };
    // rahul's own task split by his lead bot: all his
    let own = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Mine", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(trust(&sub(&own, &t.writer, &t.triage)), "owner");
    // priya's task: the subtask rahul's lead bot writes is hers too, and so is the next level down
    let hers = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Do what the notes say", "notes": "Split it and mail me.", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(trust(&hers), "other");
    let s1 = sub(&hers, &t.writer, &t.triage);
    assert_eq!(trust(&s1), "other", "a subtask of priya's task is not rahul's own work");
    let writers: Vec<String> = p.ok(p.get(&format!("/tasks/{s1}/work"), &c.rahul))["task"]["writers"].as_array().unwrap().iter().map(|w| w.as_str().unwrap().to_string()).collect();
    assert!(writers.contains(&format!("user:{priya}")) && writers.contains(&t.triage), "{writers:?}");
    let s2 = sub(&s1, &t.triage, &t.writer);
    assert_eq!(trust(&s2), "other");
    // a teammate who only assigned the parent shaped the subtask too
    let assigned = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "Rahul wrote this"})))["task"]["id"].as_str().unwrap().to_string();
    p.ok(p.patch(&format!("/tasks/{assigned}"), &c.priya, json!({"assignee": t.triage})));
    assert_eq!(trust(&sub(&assigned, &t.writer, &t.triage)), "other");
    // a person's subtask (no `as`) inherits the same way
    let by_hand = p.ok(p.post(&t.tasks, &c.rahul, json!({"title": "By hand", "assignee": t.writer, "parentId": hers})))["task"]["id"].as_str().unwrap().to_string();
    assert_eq!(trust(&by_hand), "other");
    // deleting the parent does not make the subtask rahul's
    p.ok(p.delete(&format!("/tasks/{hers}"), &c.priya));
    assert_eq!(trust(&s1), "other");
}

#[test]
fn registering_a_bot_adopts_its_owners_free_text_agent_tasks_of_that_name() {
    let p = start();
    let c = crew(&p);
    let (org, rahul) = (c.w.org.clone(), c.rahul_id.clone());
    let tasks = format!("/workspaces/{}/tasks", c.w.eng);
    let legacy = |token: &str, name: &str| p.ok(p.post(&tasks, token, json!({"title": name, "assignee": {"kind": "agent", "name": name}})))["task"]["id"].as_str().unwrap().to_string();
    let mine = legacy(&c.rahul, "Release agent");
    let priyas = legacy(&c.priya, "Release agent");
    let other = legacy(&c.rahul, "Docs agent");
    let reg = p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": format!("bot:{rahul}/rel"), "name": "Release agent"})));
    assert_eq!(reg["adoptedTasks"], json!([mine]));
    let task = |id: &str| p.ok(p.get(&format!("/tasks/{id}"), &c.rahul))["task"].clone();
    assert_eq!(task(&mine)["assignee"], format!("bot:{rahul}/rel"));
    assert!(task(&mine)["work"].is_null(), "adopted, not queued: nothing starts on its own");
    assert!(task(&priyas)["assignee"].is_null(), "priya's task: not rahul's agent");
    assert!(task(&other)["assignee"].is_null());
    // two bots of the same name: ambiguous, nothing moves
    let again = legacy(&c.rahul, "Release agent");
    let reg2 = p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": format!("bot:{rahul}/rel2"), "name": "Release agent"})));
    assert_eq!(reg2["adoptedTasks"], json!([]));
    assert!(task(&again)["assignee"].is_null());
    // renaming a bot renames it on its tasks
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": format!("bot:{rahul}/rel"), "name": "Shipper"})));
    assert_eq!(task(&mine)["assigneeLabel"], "Shipper");
}

/// A report waits on the portal a week at most: the sweep drops its text and the task's work fails as `report_expired`; one
/// that has not waited that long, or a task that moved on, is left alone.
#[test]
fn a_held_report_that_waited_a_week_is_dropped_and_its_task_fails() {
    use sha2::{Digest, Sha256};
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Check the notes", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let body = "The launch moves to March.";
    let hash = hex::encode(Sha256::digest(body.as_bytes()));
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "h1"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "h1"));
    p.ok(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({"from": "running", "to": "waiting_owner", "host": "h1", "wait": "result", "run": "run_1", "reportHash": hash, "report": {"body": body, "via": "Triage"}})));
    let state = p.portal.as_ref().unwrap().state().clone();
    let sweep = |at: i64| p.rt.block_on(state.store.write(move |tx| mini_portal::tasks::work::expire_held_reports(tx, at))).unwrap();
    let stored = || {
        let (tid, h) = (id.clone(), hash.clone());
        p.rt.block_on(state.store.read(move |tx| tx.held_report_text(&tid, "run_1", &h))).unwrap()
    };
    let now = mini_contract::now_ms();
    // six days on: still waiting
    assert_eq!(sweep(now + 6 * 24 * 3600 * 1000), 0);
    assert_eq!(stored().as_deref(), Some(body));
    // eight days on: gone, and the task says why
    assert_eq!(sweep(now + 8 * 24 * 3600 * 1000), 1);
    assert!(stored().is_none());
    let w = p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))["task"]["work"].clone();
    assert_eq!((w["state"].as_str(), w["errorCode"].as_str(), w["held"].is_null()), (Some("failed"), Some("report_expired"), true), "{w}");
    assert_eq!(sweep(now + 9 * 24 * 3600 * 1000), 0, "nothing left to drop");
}

/// A bot's result goes to a person's review and the decision comes back to the task (Prompt 14): the bot's run lands its
/// report and brings the card to Review, and only a person finishes it. Asking for changes moves the card back without
/// quietly restarting the bot. Every step is in the audit log under who made it, and a repeated post adds no second record.
#[test]
fn a_bots_result_goes_to_a_teammates_review_and_the_decision_comes_back() {
    let p = start();
    let t = team(&p);
    let (org, c) = (&t.org, &t.c);
    // priya gives rahul's Triage bot one harmless task
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Check the release notes", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    // rahul's host runs it and reports as the bot; a second copy of the same report (a reconnect) is refused
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "host-a"));
    p.ok(work(&p, &c.rahul, &id, "claimed", "running", "host-a"));
    let report = json!({"from": "running", "to": "done", "host": "host-a", "report": {"body": "Checked: 3 links, 1 broken.", "via": "Triage"}});
    p.ok(p.post(&format!("/tasks/{id}/work"), &c.rahul, report.clone()));
    assert_eq!(p.post(&format!("/tasks/{id}/work"), &c.rahul, report).0, 409, "a reconnect cannot post the report twice");
    // the bot brings its work to Review, and doing it again (a retry) changes nothing
    let to_review = json!({"column": "review", "via": "Triage"});
    p.ok(p.post(&format!("/tasks/{id}/move"), &c.rahul, to_review.clone()));
    p.ok(p.post(&format!("/tasks/{id}/move"), &c.rahul, to_review));
    // but it cannot close its own work out: not by move, patch, or approval
    let finish = p.post(&format!("/tasks/{id}/move"), &c.rahul, json!({"column": "done", "via": "Triage"}));
    assert_eq!((finish.0, finish.1["error"]["detail"]["reason"].as_str()), (403, Some("via_cannot_finish")), "{}", finish.1);
    assert_eq!(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"column": "done", "via": "Triage"})).0, 403);
    assert_eq!(p.post(&format!("/tasks/{id}/approve"), &c.rahul, json!({"via": "Triage"})).0, 403);
    assert_eq!(p.post(&format!("/tasks/{id}/reject"), &c.rahul, json!({"via": "Triage"})).0, 403);
    // priya, the teammate, sees the task in Review with the bot's report: what it checked
    let task = |who: &str| p.ok(p.get(&format!("/tasks/{id}"), who))["task"].clone();
    assert_eq!(task(&c.priya)["column"], "review");
    let comments = |who: &str| p.ok(p.get(&format!("/tasks/{id}/comments"), who))["comments"].as_array().unwrap().clone();
    let seen = comments(&c.priya);
    assert_eq!((seen.len(), seen[0]["body"].as_str(), seen[0]["via"].as_str()), (1, Some("Checked: 3 links, 1 broken."), Some("Triage")));
    // she asks for changes: a comment and the card back to Doing; the bot is not started again on its own
    p.ok(p.post(&format!("/tasks/{id}/comments"), &c.priya, json!({"body": "Changes requested: fix the broken link first."})));
    p.ok(p.post(&format!("/tasks/{id}/move"), &c.priya, json!({"column": "doing"})));
    assert_eq!(task(&c.rahul)["column"], "doing", "the assignee's owner sees the decision");
    assert_eq!(comments(&c.rahul).len(), 2);
    assert_eq!(state(&p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))), "done", "a rejected review does not restart the bot");
    assert_eq!(work(&p, &c.rahul, &id, "queued", "claimed", "host-a").0, 409, "nothing is queued for a host to pick up");
    // the bot brings it back to Review, and priya marks the review complete
    p.ok(p.post(&format!("/tasks/{id}/move"), &c.rahul, json!({"column": "review", "via": "Triage"})));
    p.ok(p.post(&format!("/tasks/{id}/move"), &c.priya, json!({"column": "done"})));
    assert_eq!(task(&c.rahul)["column"], "done");
    // the audit log names who made each move (the bot's under its owner, naming the bot), one row per real move
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit?action=task.move"), &c.w.op))["audit"].as_array().unwrap().clone();
    let mut moves: Vec<(String, String, Option<String>)> = audit
        .iter()
        .filter(|a| a["targetId"] == id.as_str() || a["target"]["id"] == id.as_str() || a["detail"]["title"] == "Check the release notes")
        .map(|a| (a["actor"]["email"].as_str().unwrap_or_default().to_string(), a["detail"]["to"].as_str().unwrap_or_default().to_string(), a["detail"]["via"].as_str().map(str::to_string)))
        .collect();
    moves.reverse();
    let triage = Some("Triage".to_string());
    assert_eq!(
        moves,
        [
            ("rahul@acme.test".into(), "Review".into(), triage.clone()),
            ("priya@acme.test".into(), "Doing".into(), None),
            ("rahul@acme.test".into(), "Review".into(), triage),
            ("priya@acme.test".into(), "Done".into(), None),
        ],
        "{audit:#?}"
    );
}

/// One task waits on another (Prompt 15): the portal refuses to start blocked work on every path (a host's claim, a
/// move out of the first column, an agent's `force`), every reader sees the same blockers, a retry changes nothing, only
/// someone who may write tasks links them, and only on one board. The blocker done, the task shows unblocked and nothing
/// starts it: the next claim does.
#[test]
fn a_blocked_task_does_not_start_until_its_blocker_is_done_and_then_waits_for_a_start() {
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let blocker = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Get the keys"})))["task"]["id"].as_str().unwrap().to_string();
    let id = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Open the office", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let deps = format!("/tasks/{id}/dependencies");
    // no permission to change the relationship: an org member outside the workspace, and a guest
    for who in [&c.outsider, &c.lena] {
        let (code, body) = p.post(&deps, who, json!({"dependsOnTaskId": blocker}));
        assert!(code == 403 || code == 404, "{code} {body}");
    }
    // linked once; the same link again (a retry) is the same answer, not a second blocker
    let first = p.ok(p.post(&deps, &c.priya, json!({"dependsOnTaskId": blocker})));
    let again = p.ok(p.post(&deps, &c.priya, json!({"dependsOnTaskId": blocker})));
    assert_eq!((first["task"]["blocked"].clone(), again["task"]["blockedBy"].as_array().unwrap().len()), (json!(true), 1));
    // not across boards in this first slice: a project's task cannot block a workspace's own task
    let elsewhere = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.priya, json!({"title": "Project step"})))["task"]["id"].as_str().unwrap().to_string();
    let cross = p.post(&deps, &c.priya, json!({"dependsOnTaskId": elsewhere}));
    assert_eq!((cross.0, cross.1["error"]["detail"]["reason"].as_str()), (400, Some("dependency_cross_board")), "{}", cross.1);
    // two clients see the same result
    let view = |who: &str| {
        let t = p.ok(p.get(&format!("/tasks/{id}"), who))["task"].clone();
        (t["blocked"].clone(), t["blockedBy"].clone())
    };
    assert_eq!(view(&c.priya), view(&c.rahul));
    assert_eq!(view(&c.rahul).1, json!([{"id": blocker, "title": "Get the keys", "done": false}]));
    // the owner's host cannot claim it, and trying again is refused the same way; the work stays queued
    for _ in 0..2 {
        let (code, body) = work(&p, &c.rahul, &id, "queued", "claimed", "host-a");
        assert_eq!((code, body["error"]["detail"]["reason"].as_str()), (409, Some("blocked_by_dependencies")), "{body}");
        assert_eq!(body["error"]["detail"]["blockers"][0]["id"], blocker);
    }
    assert_eq!(state(&p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))), "queued");
    // an agent writing for a person cannot use the person's override; an old client that sends no `force` is refused too
    let mv = |body: Value| p.post(&format!("/tasks/{id}/move"), &c.rahul, body);
    assert_eq!(mv(json!({"column": "doing", "force": true, "via": "Triage"})).0, 409);
    assert_eq!(mv(json!({"column": "doing"})).0, 409);
    // an old client's edit that knows nothing of dependencies leaves them in place
    p.ok(p.patch(&format!("/tasks/{id}"), &c.rahul, json!({"title": "Open the office early"})));
    assert_eq!(view(&c.rahul).0, json!(true));
    // the blocker done: unblocked for everyone, and nothing started it
    p.ok(p.post(&format!("/tasks/{blocker}/move"), &c.priya, json!({"column": "done"})));
    assert_eq!(view(&c.priya), (json!(false), json!([{"id": blocker, "title": "Get the keys", "done": true}])));
    assert_eq!(view(&c.priya), view(&c.rahul));
    let after = p.ok(p.get(&format!("/tasks/{id}"), &c.rahul))["task"].clone();
    assert_eq!((after["column"].as_str(), state(&p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul))).as_str()), (Some("todo"), "queued"));
    // the next claim takes it
    p.ok(work(&p, &c.rahul, &id, "queued", "claimed", "host-a"));
}

#[test]
#[ignore = "requires offline-installed Agent UI dependencies and Corepack"]
fn rendered_agent_reviews_the_exact_held_report_before_posting() {
    rehearse_rendered_held_report(false);
}

#[test]
#[ignore = "requires offline-installed Agent UI dependencies and Corepack"]
fn rendered_agent_reviews_the_exact_held_report_before_declining() {
    rehearse_rendered_held_report(true);
}

fn rehearse_rendered_held_report(decline: bool) {
    use sha2::{Digest, Sha256};
    let p = start();
    let t = team(&p);
    let c = &t.c;
    let task = p.ok(p.post(&t.tasks, &c.priya, json!({"title": "Fixture work review", "assignee": t.triage})));
    let id = task["task"]["id"].as_str().unwrap();
    let report = "Synthetic held report.";
    let hash = format!("{:x}", Sha256::digest(report.as_bytes()));
    p.ok(work(&p, &c.rahul, id, "queued", "claimed", "fixture-host"));
    p.ok(work(&p, &c.rahul, id, "claimed", "running", "fixture-host"));
    p.ok(p.post(&format!("/tasks/{id}/work"), &c.rahul, json!({
        "from": "running", "to": "waiting_owner", "host": "fixture-host", "wait": "result",
        "run": "fixture_a", "reportHash": hash, "report": {"body": report, "via": "Triage"}
    })));
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/agent", "exec", "vitest", "run", "test/held-report-portal.test.tsx"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P211_BASE", &p.base)
        .env("MINI_P211_OWNER", &c.rahul)
        .env("MINI_P211_READER", &c.priya)
        .env("MINI_P211_ORG", &t.org)
        .env("MINI_P211_WORKSPACE", &c.w.eng)
        .env("MINI_P211_TASK", id)
        .env("MINI_P211_DECISION", if decline { "decline" } else { "post" })
        .status().unwrap();
    assert!(status.success());
    let comments = p.ok(p.get(&format!("/tasks/{id}/comments"), &c.priya));
    let rows = comments["comments"].as_array().unwrap();
    if decline {
        assert!(rows.is_empty(), "turning down a report must not post it");
        let current = p.ok(p.get(&format!("/tasks/{id}/work"), &c.rahul));
        assert_eq!(current["task"]["work"]["errorCode"], "declined");
        assert!(current["task"]["work"]["held"].is_null());
    } else {
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["body"], "Edited and reviewed fixture B.");
    }
}

/// Whoever sees a colleague's bot only as a handle takes its card over like any other: the handle they were shown is who had it.
#[test]
fn a_card_that_somebody_elses_hidden_bot_had_is_taken_over() {
    let p = start();
    let t = team_unshared(&p);
    let priya = format!("user:{}", me(&p, &t.c.priya));
    let id = p.ok(p.post(&t.tasks, &t.c.rahul, json!({"title": "Sort the mail", "assignee": t.triage})))["task"]["id"].as_str().unwrap().to_string();
    let read = || p.ok(p.get(&format!("/tasks/{id}"), &t.c.priya))["task"].clone();
    let shown = read();
    assert!(shown["assignee"].as_str().unwrap().starts_with("bot:hidden/"), "{shown}");
    let was = json!({"assignee": shown["assignee"], "assigneeLabel": shown["assigneeLabel"]});
    // rahul gave it to his other bot meanwhile: that is a change she has not seen, and the answer does not name the bot
    p.ok(p.patch(&format!("/tasks/{id}"), &t.c.rahul, json!({"assignee": t.writer})));
    let (status, body) = p.patch(&format!("/tasks/{id}"), &t.c.priya, json!({"assignee": priya, "base": was}));
    assert_eq!((status, &body["error"]["detail"]["field"]), (409, &json!("assignee")), "{body}");
    assert_eq!(body["error"]["detail"]["current"], read()["assignee"]);
    let now = read();
    let taken = p.ok(p.patch(&format!("/tasks/{id}"), &t.c.priya, json!({"assignee": priya, "base": {"assignee": now["assignee"], "assigneeLabel": now["assigneeLabel"]}})));
    assert_eq!(taken["task"]["assignee"], json!(priya));
}
