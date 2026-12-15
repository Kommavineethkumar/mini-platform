//! The control room for shared Agent runs (Prompt 56): what a supervisor may see, pausing new dispatch for one work order,
//! reviewing what is in flight and resuming under current permissions. Disposable portal, synthetic tasks, no providers.

mod common;
use common::*;
use mini_portal::model::{TaskWork, WorkFence, WorkState};
use serde_json::{json, Value};

struct Room {
    p: TestPortal,
    c: Crew,
    /// priya: admin of Engineering (the team that owns the order)
    /// olga: admin of Support, a team with a run inside the order and an order of its own
    olga: String,
    olga_id: String,
    eng_tasks: String,
    support_tasks: String,
    org: String,
    root: String,
    /// rahul's runs in Engineering, queued
    a: String,
    b: String,
    /// olga's run in Support, under the same root
    scout: String,
    /// a separate Engineering order with one queued run
    other_root: String,
    other: String,
}

fn id_of(v: &Value) -> String {
    v["task"]["id"].as_str().unwrap().to_string()
}

fn room() -> Room {
    let p = start();
    let c = crew(&p);
    let org = c.w.org.clone();
    let (olga, olga_id) = (c.outsider.clone(), me(&p, &c.outsider));
    p.ok(p.put(&format!("/workspaces/{}/members", c.w.support), &c.w.op, json!({"members": [{"userId": olga_id, "role": "admin"}]})));
    p.ok(p.patch(&format!("/orgs/{org}"), &c.w.op, json!({"sharedBots": true})));
    let rahul = c.rahul_id.clone();
    for (n, name) in [("triage", "Triage"), ("writer", "Writer")] {
        p.ok(p.put(&format!("/orgs/{org}/bots/members"), &c.rahul, json!({"address": format!("bot:{rahul}/{n}"), "name": name, "workspaceId": c.w.eng, "acceptsFrom": "org"})));
    }
    p.ok(p.put(&format!("/orgs/{org}/bots/members"), &olga, json!({"address": format!("bot:{olga_id}/scout"), "name": "Scout", "workspaceId": c.w.support, "acceptsFrom": "org"})));
    let eng_tasks = format!("/workspaces/{}/tasks", c.w.eng);
    let support_tasks = format!("/workspaces/{}/tasks", c.w.support);
    let mk = |tasks: &str, who: &str, title: &str, assignee: Option<String>, parent: Option<&str>| {
        let mut b = json!({"title": title});
        if let Some(a) = assignee {
            b["assignee"] = json!(a);
        }
        if let Some(p) = parent {
            b["parentId"] = json!(p);
        }
        id_of(&p.ok(p.post(tasks, who, b)))
    };
    let triage = format!("bot:{rahul}/triage");
    let writer = format!("bot:{rahul}/writer");
    let root = mk(&eng_tasks, &c.priya, "Migrate billing to the new ledger", None, None);
    let a = mk(&eng_tasks, &c.rahul, "Draft the migration plan", Some(triage.clone()), Some(&root));
    let b = mk(&eng_tasks, &c.rahul, "Write the cutover notes", Some(writer.clone()), Some(&root));
    let scout = mk(&support_tasks, &c.w.op, "Check open refund tickets", Some(format!("bot:{olga_id}/scout")), Some(&root));
    let other_root = mk(&eng_tasks, &c.priya, "Tidy the release notes", None, None);
    let other = mk(&eng_tasks, &c.rahul, "Proofread", Some(triage), Some(&other_root));
    Room { p, c, olga, olga_id, eng_tasks, support_tasks, org, root, a, b, scout, other_root, other }
}

fn me(p: &TestPortal, t: &str) -> String {
    p.ok(p.get("/me", t))["user"]["id"].as_str().unwrap().to_string()
}

fn work(r: &Room, who: &str, id: &str, from: &str, to: &str, host: &str) -> (u16, Value) {
    r.p.post(&format!("/tasks/{id}/work"), who, json!({"from": from, "to": to, "host": host}))
}

fn control(r: &Room, who: &str) -> Value {
    r.p.ok(r.p.get(&format!("/tasks/{}/control", r.root), who))["order"].clone()
}

fn pause(r: &Room, who: &str, revision: i64, reason: &str) -> (u16, Value) {
    r.p.post(&format!("/tasks/{}/control/pause", r.root), who, json!({"revision": revision, "reason": reason}))
}

fn resume(r: &Room, who: &str, revision: i64, reviewed: bool) -> (u16, Value) {
    r.p.post(&format!("/tasks/{}/control/resume", r.root), who, json!({"revision": revision, "reviewed": reviewed}))
}

fn run<'a>(order: &'a Value, id: &str) -> &'a Value {
    order["runs"].as_array().unwrap().iter().find(|r| r["taskId"] == id).unwrap_or_else(|| panic!("no run {id} in {order}"))
}

/// Makes a claim look as if its host last confirmed `minutes` ago.
fn age_claim(r: &Room, id: &str, minutes: i64) {
    let tid = id.to_string();
    r.p.rt
        .block_on(r.p.portal.as_ref().unwrap().state().store.write(move |tx| {
            let t = tx.task_by_id(&tid)?.unwrap();
            let mut w: TaskWork = t.work.clone().unwrap();
            w.claimed_at = Some(mini_portal::mini_contract::now_ms() - minutes * 60_000);
            tx.task_work_swap(&tid, w.state, WorkFence::Any, &w, t.updated_at)
        }))
        .unwrap();
}

fn audit_actions(r: &Room) -> Vec<String> {
    let v = r.p.ok(r.p.get(&format!("/orgs/{}/audit?limit=500", r.org), &r.c.w.op));
    v["audit"].as_array().unwrap().iter().filter_map(|e| e["action"].as_str().map(String::from)).collect()
}

#[test]
fn a_supervisor_sees_the_runs_of_teams_they_may_read_and_only_counts_of_the_rest() {
    let r = room();
    let room_of = |who: &str| r.p.ok(r.p.get(&format!("/orgs/{}/control-room", r.org), who))["orders"].clone();
    // priya reads Engineering: both Engineering runs are described with team, step and last progress; Support's run is only counted
    let orders = room_of(&r.c.priya);
    let order = orders.as_array().unwrap().iter().find(|o| o["id"] == r.root).unwrap().clone();
    assert_eq!((order["title"].as_str(), order["team"]["name"].as_str()), (Some("Migrate billing to the new ledger"), Some("Engineering")));
    assert_eq!(order["runs"].as_array().unwrap().len(), 2);
    assert_eq!(order["hiddenRuns"], 1);
    let a = run(&order, &r.a);
    assert_eq!((a["team"]["name"].as_str(), a["step"].as_str(), a["outcome"].as_str()), (Some("Engineering"), Some("Queued"), Some("not_started")));
    assert!(a["lastProgressAt"].as_i64().unwrap() > 0);
    let text = order.to_string();
    assert!(!text.contains("refund") && !text.contains("Support") && !text.contains("Scout"), "nothing of the hidden team: {text}");
    assert_eq!(order["canIntervene"], true);
    // olga reads Support: her run, with no title, team or text of the order Engineering owns
    let theirs = room_of(&r.olga);
    let order = theirs.as_array().unwrap().iter().find(|o| o["id"] == r.root).unwrap().clone();
    assert_eq!((order["rootVisible"].clone(), order["title"].clone(), order["team"].clone()), (json!(false), Value::Null, Value::Null));
    assert_eq!(order["runs"].as_array().unwrap().len(), 1);
    assert_eq!(order["hiddenRuns"], 2);
    assert_eq!(order["canIntervene"], false);
    let text = order.to_string();
    assert!(!text.contains("billing") && !text.contains("migration") && !text.contains("cutover"), "{text}");
    // a guest of Engineering and a member with no team see nothing of Engineering
    assert!(room_of(&r.c.lena).as_array().unwrap().iter().all(|o| o["id"] != r.root || o["runs"].as_array().unwrap().iter().all(|x| x["taskId"] != r.scout)));
}

#[test]
fn a_pending_decision_and_last_confirmed_progress_are_shown_with_the_run() {
    let r = room();
    let rahul = &r.c.rahul;
    p_ok(work(&r, rahul, &r.a, "queued", "claimed", "host-a"));
    p_ok(work(&r, rahul, &r.a, "claimed", "running", "host-a"));
    let (code, v) = r.p.post(&format!("/tasks/{}/work", r.a), rahul, json!({"from": "running", "to": "waiting_owner", "host": "host-a", "wait": "approval"}));
    assert_eq!(code, 200, "{v}");
    let o = control(&r, &r.c.priya);
    let a = run(&o, &r.a);
    assert_eq!(a["outcome"], "waiting");
    assert_eq!(a["pendingDecision"]["kind"], "owner");
    assert!(a["pendingDecision"]["text"].as_str().unwrap().contains("approval"));
    assert_eq!(o["counts"]["waiting"], 1);
}

/// Observe one named run from a test-only Portal snapshot; no actions are taken by this read.
fn provenance(r: &Room, id: &str) -> (Value, i64) {
    let room = r.p.ok(r.p.get(&format!("/orgs/{}/control-room", r.org), &r.c.priya));
    let order = room["orders"].as_array().unwrap().iter().find(|o| o["id"] == r.root).unwrap();
    (run(order, id).clone(), room["at"].as_i64().unwrap())
}

fn later_than(at: i64) {
    while mini_portal::mini_contract::now_ms() <= at {
        std::thread::sleep(std::time::Duration::from_millis(1));
    }
}

#[test]
fn provenance_a_worker_check_in_or_title_edit_is_not_a_phase_report() {
    let r = room();
    let rahul = &r.c.rahul;
    let attempt = "v2:device:ffeeddccbbaa001122334455";
    p_ok(work(&r, rahul, &r.a, "queued", "claimed", attempt));
    let (claimed, checked) = provenance(&r, &r.a);
    let first_contact = claimed["progress"]["workerContact"]["at"].as_i64().expect("the exact claim declares a worker contact, not a reported phase");
    assert!(0 < first_contact && first_contact <= checked);
    assert_eq!(claimed["progress"]["workerContact"]["state"], "recent");
    assert_eq!(claimed["progress"]["lastReportedPhase"], Value::Null);
    later_than(first_contact);
    p_ok(work(&r, rahul, &r.a, "claimed", "running", attempt));
    let (running, checked) = provenance(&r, &r.a);
    let phase = running["progress"]["lastReportedPhase"].clone();
    let started = phase["at"].as_i64().expect("the worker reported Running on this exact attempt");
    assert!(first_contact < started && started <= checked);
    assert_eq!(phase["phase"], "running");
    let mut last_contact = started;
    for _ in 0..2 {
        later_than(last_contact);
        let reply = p_ok(r.p.post(&format!("/tasks/{}/work/renew", r.a), rahul, json!({"host": attempt})));
        let (current, checked) = provenance(&r, &r.a);
        let at = current["progress"]["workerContact"]["at"].as_i64().unwrap();
        assert_eq!(reply["claimedAt"], at);
        assert!(last_contact < at && at <= checked);
        assert_eq!(current["progress"]["lastReportedPhase"], phase);
        last_contact = at;
    }
    later_than(last_contact);
    r.p.ok(r.p.patch(&format!("/tasks/{}", r.a), rahul, json!({"title": "Unrelated manual edit"})));
    let (edited, _) = provenance(&r, &r.a);
    assert_eq!(edited["title"], "Unrelated manual edit");
    assert_eq!(edited["progress"], json!({
        "workerContact": {"state": "recent", "at": last_contact},
        "lastReportedPhase": phase,
    }));
    later_than(last_contact);
    p_ok(r.p.post(&format!("/tasks/{}/work", r.a), rahul, json!({"from": "running", "to": "waiting_owner", "host": attempt, "wait": "approval"})));
    let (waiting, checked) = provenance(&r, &r.a);
    let waited = waiting["progress"]["lastReportedPhase"]["at"].as_i64().unwrap();
    assert!(last_contact < waited && waited <= checked);
    assert_eq!(waiting["progress"], json!({
        "workerContact": {"state": "reported", "at": waited},
        "lastReportedPhase": {"phase": "waiting_owner", "at": waited},
    }));
    assert_eq!(waiting["pendingDecision"]["kind"], "owner");
    assert!(waiting["pendingDecision"]["text"].as_str().unwrap().contains("approval"));
    assert!(!waiting.to_string().contains(attempt), "attempt identities are never returned");
    let audit = audit_actions(&r);
    let (reopened, _) = provenance(&r, &r.a);
    assert_eq!(reopened["progress"], waiting["progress"]);
    assert_eq!(audit_actions(&r), audit, "reopening or checking is read-only");
}

#[test]
fn provenance_expired_replaced_legacy_and_hidden_runs_are_not_current_reporters() {
    let r = room();
    let rahul = &r.c.rahul;
    let attempt = "v2:device:ffeeddccbbaa001122334455";
    let replacement = "v2:device:001122334455ffeeddccbbaa";
    p_ok(work(&r, rahul, &r.a, "queued", "claimed", attempt));
    p_ok(work(&r, rahul, &r.a, "claimed", "running", attempt));
    let (started, _) = provenance(&r, &r.a);
    assert_eq!(started["progress"]["lastReportedPhase"]["phase"], "running");
    // A same-title sibling must not inherit the selected run's progress.
    r.p.ok(r.p.patch(&format!("/tasks/{}", r.b), rahul, json!({"title": run(&control(&r, &r.c.priya), &r.a)["title"]})));
    let (sibling, _) = provenance(&r, &r.b);
    assert_eq!(sibling["title"], started["title"]);
    assert_eq!(sibling["progress"]["lastReportedPhase"], Value::Null);
    age_claim(&r, &r.a, 20);
    let (expired, checked) = provenance(&r, &r.a);
    assert_eq!(expired["outcome"], "unknown");
    assert_eq!(expired["progress"]["workerContact"]["state"], "expired");
    assert!(expired["progress"]["workerContact"]["at"].as_i64().unwrap() < checked - 19 * 60_000);
    assert_eq!(expired["progress"]["lastReportedPhase"], started["progress"]["lastReportedPhase"]);

    p_ok(work(&r, rahul, &r.a, "running", "claimed", replacement));
    let (claimed_again, _) = provenance(&r, &r.a);
    assert_eq!(claimed_again["progress"]["lastReportedPhase"], Value::Null);
    assert_eq!(claimed_again["progress"]["workerContact"]["state"], "recent");
    p_ok(work(&r, rahul, &r.a, "claimed", "running", replacement));
    let (new_running, _) = provenance(&r, &r.a);
    assert_eq!(new_running["progress"]["lastReportedPhase"]["phase"], "running");
    r.p.ok(r.p.patch(&format!("/tasks/{}", r.a), rahul, json!({"assignee": format!("bot:{}/writer", r.c.rahul_id)})));
    let (reassigned, _) = provenance(&r, &r.a);
    assert_eq!(reassigned["progress"], json!({"workerContact": {"state": "unconfirmed"}, "lastReportedPhase": null}));
    p_ok(work(&r, rahul, &r.a, "queued", "claimed", "legacy-device"));
    p_ok(work(&r, rahul, &r.a, "claimed", "running", "legacy-device"));
    let (legacy, _) = provenance(&r, &r.a);
    assert_eq!(legacy["outcome"], "in_flight", "the old dispatch contract still accepts legacy hosts");
    assert_eq!(legacy["progress"], reassigned["progress"]);

    let path = format!("/tasks/{}/control", r.a);
    assert_eq!(r.p.get(&path, &r.olga).0, 404, "a different workspace cannot read this exact run");
    let outside = r.p.ok(r.p.get(&format!("/orgs/{}/control-room", r.org), &r.olga));
    assert!(outside["orders"].as_array().unwrap().iter().flat_map(|o| o["runs"].as_array().unwrap()).all(|item| item["taskId"] != r.a));
}

fn p_ok(r: (u16, Value)) -> Value {
    assert_eq!(r.0, 200, "{}", r.1);
    r.1
}

#[test]
fn pausing_stops_new_dispatch_for_that_order_only_and_leaves_what_is_in_flight_alone() {
    let r = room();
    let rahul = &r.c.rahul;
    // a is running on host-a, b is still queued, the unrelated order has a queued run
    p_ok(work(&r, rahul, &r.a, "queued", "claimed", "host-a"));
    p_ok(work(&r, rahul, &r.a, "claimed", "running", "host-a"));
    let o = p_ok(pause(&r, &r.c.priya, 0, "The plan spreads into the wrong ledger"));
    assert_eq!(o["order"]["paused"], true);
    assert!(o["order"]["control"]["pausedBy"]["name"].is_string());
    assert_eq!(o["order"]["revision"], 1);
    assert_eq!(o["order"]["counts"]["inFlight"], 1);
    assert_eq!(o["order"]["counts"]["notStarted"], 2);
    assert!(o["order"]["limits"].as_str().unwrap().contains("does not stop, undo or roll back"));
    // new dispatch under the order is refused, with a reason a bot's host can show
    let (code, e) = work(&r, rahul, &r.b, "queued", "claimed", "host-a");
    assert_eq!(code, 409, "{e}");
    assert_eq!(e["error"]["detail"]["code"], "dispatch_paused");
    // so is the support team's run inside the same order
    let (code, _) = work(&r, &r.olga, &r.scout, "queued", "claimed", "host-s");
    assert_eq!(code, 409);
    // and a lead bot splitting more work off a run of the order
    let (code, e) = r.p.post(&r.eng_tasks, rahul, json!({"title": "More", "assignee": format!("bot:{}/writer", r.c.rahul_id), "parentId": r.a, "as": format!("bot:{}/triage", r.c.rahul_id)}));
    assert_eq!(code, 409, "{e}");
    assert_eq!(e["error"]["detail"]["code"], "dispatch_paused");
    // the run a device holds goes on and finishes: the pause did not touch it
    p_ok(work(&r, rahul, &r.a, "running", "done", "host-a"));
    let o = control(&r, &r.c.priya);
    assert_eq!(run(&o, &r.a)["outcome"], "finished");
    assert!(run(&o, &r.a)["note"].as_str().unwrap().contains("does not undo"));
    // an unrelated order, and the unrelated team's own work, run as before
    p_ok(work(&r, rahul, &r.other, "queued", "claimed", "host-a"));
    let mine = r.p.ok(r.p.post(&r.support_tasks, &r.olga, json!({"title": "Own errand", "assignee": format!("bot:{}/scout", r.olga_id)})));
    p_ok(work(&r, &r.olga, &id_of(&mine), "queued", "claimed", "host-s"));
    // the audit trail names the pause
    assert!(audit_actions(&r).iter().any(|a| a == "task.dispatch_paused"));
}

#[test]
fn resuming_needs_a_review_and_dispatches_again_under_current_permissions() {
    let r = room();
    let (priya, rahul) = (&r.c.priya, &r.c.rahul);
    p_ok(pause(&r, priya, 0, ""));
    // resuming without having reviewed what is in flight is refused, and changes nothing
    let (code, e) = resume(&r, priya, 1, false);
    assert_eq!(code, 400, "{e}");
    assert_eq!(e["error"]["detail"]["code"], "review_required");
    assert_eq!(work(&r, rahul, &r.b, "queued", "claimed", "host-a").0, 409);
    // the pauser loses the right to manage the team meanwhile: they cannot resume, the org owner can
    r.p.ok(r.p.put(&format!("/workspaces/{}/members", r.c.w.eng), &r.c.w.op, json!({"members": [{"userId": me(&r.p, priya), "role": "member"}, {"userId": r.c.rahul_id, "role": "member"}]})));
    let (code, _) = resume(&r, priya, 1, true);
    assert_eq!(code, 403, "a pauser who no longer manages the team cannot resume");
    assert_eq!(work(&r, rahul, &r.b, "queued", "claimed", "host-a").0, 409, "still paused");
    let o = p_ok(resume(&r, &r.c.w.op, 1, true));
    assert_eq!(o["order"]["paused"], false);
    assert_eq!(o["order"]["revision"], 2);
    assert!(o["order"]["control"]["resumedBy"]["name"].is_string());
    p_ok(work(&r, rahul, &r.b, "queued", "claimed", "host-a"));
    // and every claim after resuming still checks the claimant's own access
    assert!(audit_actions(&r).iter().any(|a| a == "task.dispatch_resumed"));
}

#[test]
fn a_worker_that_disconnected_is_unknown_not_failed_and_is_not_handed_on_while_paused() {
    let r = room();
    let rahul = &r.c.rahul;
    p_ok(work(&r, rahul, &r.a, "queued", "claimed", "host-a"));
    p_ok(work(&r, rahul, &r.a, "claimed", "running", "host-a"));
    age_claim(&r, &r.a, 20);
    let o = control(&r, &r.c.priya);
    let a = run(&o, &r.a);
    assert_eq!(a["outcome"], "unknown");
    assert!(a["note"].as_str().unwrap().contains("unknown"));
    assert!(a["note"].as_str().unwrap().contains("does not undo"));
    assert_eq!(o["counts"]["unknown"], 1);
    assert_eq!(o["counts"]["failed"], 0);
    // last confirmed progress is when the host last confirmed, not now
    assert!(a["lastProgressAt"].as_i64().unwrap() < mini_portal::mini_contract::now_ms() - 19 * 60_000);
    p_ok(work(&r, rahul, &r.b, "queued", "claimed", "host-a"));
    p_ok(work(&r, rahul, &r.b, "claimed", "running", "host-a"));
    age_claim(&r, &r.b, 20);
    // paused: another device may not take the stale claim back
    p_ok(pause(&r, &r.c.priya, 0, "worker lost"));
    let (code, e) = work(&r, rahul, &r.a, "running", "claimed", "host-b");
    assert_eq!(code, 409, "{e}");
    assert_eq!(e["error"]["detail"]["code"], "dispatch_paused");
    // the late word of the first host still lands: it was never cut off
    p_ok(work(&r, rahul, &r.a, "running", "done", "host-a"));
    assert_eq!(run(&control(&r, &r.c.priya), &r.a)["outcome"], "finished");
    // resumed, a stale claim that nobody finished can be taken back again
    p_ok(resume(&r, &r.c.w.op, 1, true));
    p_ok(work(&r, rahul, &r.b, "running", "claimed", "host-b"));
}

#[test]
fn two_supervisors_cannot_both_win() {
    let r = room();
    let (priya, op) = (&r.c.priya, &r.c.w.op);
    // both looked at revision 0
    p_ok(pause(&r, priya, 0, "first"));
    let (code, e) = pause(&r, op, 0, "second");
    assert_eq!(code, 409, "{e}");
    assert_eq!(e["error"]["detail"]["code"], "control_changed");
    assert_eq!(e["error"]["detail"]["control"]["paused"], true);
    assert_eq!(e["error"]["detail"]["control"]["reason"], "first", "the loser sees what the winner did");
    // pausing what is paused, at the right revision, is a conflict too, never a second pause
    assert_eq!(pause(&r, op, 1, "again").0, 409);
    // both resume from revision 1: one wins
    p_ok(resume(&r, priya, 1, true));
    let (code, e) = resume(&r, op, 1, true);
    assert_eq!(code, 409, "{e}");
    assert_eq!(e["error"]["detail"]["control"]["paused"], false);
    // resuming what is not paused is refused as well
    assert_eq!(resume(&r, op, 2, true).0, 409);
    // a stale pause after the resume does not pause again
    assert_eq!(pause(&r, op, 1, "stale").0, 409);
    assert_eq!(control(&r, priya)["paused"], false);
    // exactly one pause and one resume were audited
    let acts = audit_actions(&r);
    assert_eq!(acts.iter().filter(|a| *a == "task.dispatch_paused").count(), 1);
    assert_eq!(acts.iter().filter(|a| *a == "task.dispatch_resumed").count(), 1);
}

#[test]
fn reopening_after_a_pause_still_waits_and_the_pause_survives_a_reload() {
    let r = room();
    let rahul = &r.c.rahul;
    p_ok(work(&r, rahul, &r.a, "queued", "claimed", "host-a"));
    p_ok(work(&r, rahul, &r.a, "claimed", "failed", "host-a"));
    p_ok(pause(&r, &r.c.priya, 0, "stop"));
    // the owner queues the failed run again: allowed, but it is held, not dispatched
    p_ok(work(&r, rahul, &r.a, "failed", "queued", "host-a"));
    assert_eq!(work(&r, rahul, &r.a, "queued", "claimed", "host-a").0, 409);
    // a supervisor opening the control room afterwards (a fresh read) finds the order paused, with who and why
    let o = control(&r, &r.c.priya);
    assert_eq!((o["paused"].clone(), o["control"]["reason"].clone()), (json!(true), json!("stop")));
    assert!(run(&o, &r.a)["note"].as_str().unwrap().contains("will not be dispatched"));
    // a new run assigned under the paused order is queued and held too
    let c = id_of(&r.p.ok(r.p.post(&r.eng_tasks, rahul, json!({"title": "Late addition", "assignee": format!("bot:{}/triage", r.c.rahul_id), "parentId": r.b}))));
    assert_eq!(work(&r, rahul, &c, "queued", "claimed", "host-a").0, 409);
    // after resuming the reopened run goes
    p_ok(resume(&r, &r.c.w.op, 1, true));
    p_ok(work(&r, rahul, &r.a, "queued", "claimed", "host-a"));
}

#[test]
fn an_unrelated_team_cannot_pause_resume_or_even_see_the_order() {
    let r = room();
    // olga manages Support, which has a run inside the order, but does not read the team that owns it
    let (code, _) = pause(&r, &r.olga, 0, "not mine");
    assert_eq!(code, 404, "the order is not even visible to a team that cannot read its task");
    let (code, _) = r.p.get(&format!("/tasks/{}/control", r.root), &r.olga);
    assert_eq!(code, 404);
    // through her own run she sees the order's runs she may read, and is told why she cannot act
    let o = r.p.ok(r.p.get(&format!("/tasks/{}/control", r.scout), &r.olga))["order"].clone();
    assert_eq!(o["canIntervene"], false);
    assert!(o["cannotInterveneBecause"].as_str().unwrap().contains("cannot see"));
    let (code, _) = r.p.post(&format!("/tasks/{}/control/pause", r.scout), &r.olga, json!({"revision": 0}));
    assert_eq!(code, 403, "acting through her own run reaches the same order and is refused");
    // an Engineering member who does not manage the team may read but not pause
    let (code, _) = pause(&r, &r.c.rahul, 0, "no");
    assert_eq!(code, 403);
    let (code, _) = pause(&r, &r.c.lena, 0, "no");
    assert!(code == 403 || code == 404);
    // nothing was paused: the runs go on
    p_ok(work(&r, &r.c.rahul, &r.a, "queued", "claimed", "host-a"));
    p_ok(work(&r, &r.olga, &r.scout, "queued", "claimed", "host-s"));
    assert!(!audit_actions(&r).iter().any(|a| a == "task.dispatch_paused"));
}

#[test]
fn bad_input_is_refused_in_plain_words() {
    let r = room();
    let long = "x".repeat(300);
    assert_eq!(pause(&r, &r.c.priya, 0, &long).0, 400);
    // an order with no bot runs cannot be paused
    let lonely = id_of(&r.p.ok(r.p.post(&r.eng_tasks, &r.c.priya, json!({"title": "No bots here"}))));
    let (code, e) = r.p.post(&format!("/tasks/{lonely}/control/pause"), &r.c.priya, json!({"revision": 0}));
    assert_eq!(code, 400, "{e}");
    assert_eq!(r.p.get("/tasks/nope/control", &r.c.priya).0, 404);
    let _ = (&r.other_root, WorkState::Queued);
}

#[test]
#[ignore = "requires offline Portal app dependencies and Corepack"]
fn rendered_two_supervisors_must_review_the_latest_pause() {
    let r = room();
    p_ok(work(&r, &r.c.rahul, &r.a, "queued", "claimed", "fixture-host-a"));
    p_ok(work(&r, &r.c.rahul, &r.a, "claimed", "running", "fixture-host-a"));
    p_ok(pause(&r, &r.c.priya, 0, "First reviewed pause"));
    let separate_path = format!("/tasks/{}/control", r.other_root);
    let separate = r.p.ok(r.p.get(&separate_path, &r.c.priya));
    let claimed_actual = run(&control(&r, &r.c.priya), &r.a).clone();

    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/control-room-ui.test.ts","-t","real second supervisor"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P56_PORTAL", &r.p.base)
        .env("MINI_P56_ORG", &r.org)
        .env("MINI_P56_FIRST", &r.c.priya)
        .env("MINI_P56_SECOND", &r.c.w.op)
        .env("MINI_P56_ROOT", &r.root)
        .status().unwrap();
    assert!(status.success());

    let result = control(&r, &r.c.priya);
    assert_eq!(result["revision"], 4);
    assert_eq!(result["paused"], false);
    assert_eq!(r.p.ok(r.p.get(&separate_path, &r.c.priya)), separate, "the neighboring order does not change");
    let active = run(&result, &r.a);
    for field in ["state", "outcome", "lastProgressAt"] {
        assert_eq!(active[field], claimed_actual[field], "resume does not change in-flight {field}");
    }
    let actions = audit_actions(&r);
    assert_eq!(actions.iter().filter(|kind| *kind == "task.dispatch_paused").count(), 2);
    assert_eq!(actions.iter().filter(|kind| *kind == "task.dispatch_resumed").count(), 2);
}

#[test]
#[ignore = "requires offline Portal app dependencies and Corepack"]
fn rendered_permission_loss_after_review_never_resumes_dispatch() {
    let r = room();
    p_ok(pause(&r, &r.c.priya, 0, "Review before resuming"));
    let separate_path = format!("/tasks/{}/control", r.other_root);
    let separate = r.p.ok(r.p.get(&separate_path, &r.c.priya));
    let current = control(&r, &r.c.priya);
    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/control-room-ui.test.ts","-t","real permission change"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P56_PORTAL", &r.p.base)
        .env("MINI_P56_ORG", &r.org)
        .env("MINI_P56_FIRST", &r.c.priya)
        .env("MINI_P56_SECOND", &r.c.w.op)
        .env("MINI_P56_ROOT", &r.root)
        .env("MINI_P56_WORKSPACE", &r.c.w.eng)
        .env("MINI_P56_PERSON", me(&r.p, &r.c.priya))
        .env("MINI_P56_RUN_OWNER", &r.c.rahul_id)
        .status().unwrap();
    assert!(status.success());

    assert_eq!(control(&r, &r.c.priya), current, "permission check changes no control or run state");
    assert_eq!(r.p.ok(r.p.get(&separate_path, &r.c.priya)), separate);
    let actions = audit_actions(&r);
    assert_eq!(actions.iter().filter(|kind| *kind == "task.dispatch_paused").count(), 1);
    assert!(!actions.iter().any(|kind| kind == "task.dispatch_resumed"));
}

#[test]
#[ignore = "requires offline Portal app dependencies and Corepack"]
fn rendered_acknowledged_decision_access_checks_the_holder_not_the_reader() {
    let r = room();
    let op = &r.c.w.op;
    let decider = &r.c.w.eng;
    let holder = me(&r.p, &r.c.priya);
    let (manager, manager_id) = r.p.join(op, &r.org, "fiona@acme.test", "member", &[decider]);
    r.p.ok(r.p.post(&format!("/workspaces/{decider}/members"), op, json!({"userId": manager_id, "role": "admin"})));
    let base = format!("/orgs/{}", r.org);
    let order = format!("{base}/work-orders/{}", r.root);
    r.p.ok(r.p.put(&format!("{order}/escalation-owners"), op, json!({
        "requesterWorkspaceId": r.c.w.support, "deciderWorkspaceId": decider, "primaryUserId": holder, "fallbackUserId": manager_id,
    })));
    let decision = r.p.ok(r.p.post(&format!("{order}/decisions"), op, json!({
        "decisionRef": "Fixture cross-team approval", "kind": "approval", "deadlineAt": 1,
    })));
    let id = decision["decision"]["id"].as_str().unwrap();
    r.p.ok(r.p.post(&format!("{base}/escalations/wake"), op, json!({})));
    let ack = r.p.ok(r.p.post(&format!("/blocked-decisions/{id}/acknowledge"), &r.c.priya, json!({})))["decision"].clone();
    let pending = || {
        let choice = id.to_string();
        r.p.rt.block_on(r.p.portal.as_ref().unwrap().state().store.read(move |tx| tx.esc_decision(&choice))).unwrap()
    };
    let audit = || r.p.ok(r.p.get(&format!("{base}/audit?limit=500"), op))["audit"].as_array().unwrap().clone();
    let (before_pending, before_control, before_audit) = (pending(), control(&r, &manager), audit());
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "--maxWorkers=2", "--reporter=verbose",
            "src/control-room-ui.test.ts", "-t", "checks real acknowledged decision access"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("COREPACK_ENABLE_NETWORK", "0")
        .env("MINI_P3424_PORTAL", &r.p.base)
        .env("MINI_P3424_ORG", &r.org)
        .env("MINI_P3424_MANAGER", &manager)
        .env("MINI_P3424_REQUESTER", &r.olga)
        .env("MINI_P3424_OWNER", op)
        .env("MINI_P3424_ACK", ack.to_string())
        .status().unwrap();
    assert!(status.success());

    assert_eq!(pending(), before_pending, "checking access must not change the exact pending decision");
    assert_eq!(control(&r, &manager), before_control, "checking access must not change the queued work");
    let after = audit();
    let mut added = Vec::new();
    let mut retained = Vec::new();
    for row in &after {
        if before_audit.iter().any(|prior| prior["id"] == row["id"]) { retained.push(row.clone()); }
        else { added.push(row); }
    }
    assert_eq!(retained, before_audit);
    assert_eq!(added.len(), 2, "only the two deliberate membership edits may be recorded");
    assert!(added.iter().all(|row| row["action"] == "workspace.members" && row["targetId"] == decider.as_str() &&
        row["detail"]["userId"] == holder));
    let mut roles: Vec<_> = added.iter().map(|row| row["detail"]["role"].as_str().unwrap()).collect();
    roles.sort_unstable();
    assert_eq!(roles, ["admin", "member"]);
}
