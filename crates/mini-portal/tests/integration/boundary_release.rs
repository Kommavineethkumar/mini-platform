//! Boundary releases (Prompt 52): a report leaves the team that did the work and enters a project of the team that
//! asked for it, only once each team has approved its own half of the same terms. Covers a veto from either team,
//! an expired approval, a changed report or destination, a late retry, a repeated click, an approver who stops
//! leading their team, and one person trying to approve for both teams.

use crate::common;
use common::*;
use mini_contract::{ErrorCode, MiniResult};
use mini_portal::model::{User, WorkOrderStatus};
use mini_portal::service::boundary_release::{self as br, StepIn};
use mini_portal::store::Tx;
use serde_json::{json, Value};

const HOUR: i64 = 3600 * 1000;

/// Engineering asked for the work, so it is the consuming team: priya leads it, rahul is a member, and the report
/// lands in its project `Mini 1.4`. Support did the work, so it is the producing team: sam and tara lead it, omar
/// is a member. The org admin (`op`) leads both.
struct Teams {
    c: Crew,
    sam: String,
    tara: String,
    omar: String,
    /// In the organization, in neither team.
    nadia: String,
    /// The accepted work order between the two teams.
    order: String,
}

fn teams(p: &TestPortal) -> Teams {
    let c = crew(p);
    let (op, org, sup) = (c.w.op.clone(), c.w.org.clone(), c.w.support.clone());
    let (sam, sam_id) = p.join(&op, &org, "sam@acme.test", "member", &[&sup]);
    p.ok(p.post(&format!("/workspaces/{sup}/members"), &op, json!({"userId": sam_id, "role": "admin"})));
    let (tara, tara_id) = p.join(&op, &org, "tara@acme.test", "member", &[&sup]);
    p.ok(p.patch(&format!("/workspaces/{sup}"), &op, json!({"leadUserId": tara_id})));
    let (omar, _) = p.join(&op, &org, "omar@acme.test", "member", &[&sup]);
    let (nadia, _) = p.join(&op, &org, "nadia@acme.test", "member", &[]);
    let order = submit(p, &c);
    p.ok(p.post(&format!("/work-orders/{order}/accept"), &sam, json!({})));
    Teams { c, sam, tara, omar, nadia, order }
}

/// Rahul (Engineering) asks Support for a piece of work; returns the order's id.
fn submit(p: &TestPortal, c: &Crew) -> String {
    let body = json!({"to": c.w.support, "objective": "Summarise refund tickets for 1.4", "acceptance": "A report Engineering can publish"});
    p.ok(p.post(&format!("/workspaces/{}/work-orders", c.w.eng), &c.rahul, body))["order"]["id"].as_str().unwrap().to_string()
}

fn releases(order: &str) -> String {
    format!("/work-orders/{order}/releases")
}

fn release(id: &str) -> String {
    format!("/boundary-releases/{id}")
}

fn step(id: &str, step: &str) -> String {
    format!("/boundary-releases/{id}/{step}")
}

fn report(t: &Teams) -> Value {
    json!({"title": "Refund tickets, 1.4", "content": "Forty tickets, three themes.", "destination": t.c.w.project})
}

/// Omar (Support) parks the standard report for Engineering's project; returns the release.
fn propose(p: &TestPortal, t: &Teams) -> Value {
    p.ok(p.post(&releases(&t.order), &t.omar, report(t)))["release"].clone()
}

fn id_of(r: &Value) -> String {
    r["id"].as_str().unwrap().to_string()
}

fn binding_of(r: &Value) -> Value {
    json!({"binding": r["binding"]})
}

fn read(p: &TestPortal, id: &str, token: &str) -> Value {
    p.ok(p.get(&release(id), token))["release"].clone()
}

/// Both teams approve the release as it stands now: sam for Support, priya for Engineering.
fn approve_both(p: &TestPortal, t: &Teams, id: &str) -> Value {
    let b = binding_of(&read(p, id, &t.sam));
    p.ok(p.post(&step(id, "approve"), &t.sam, b.clone()));
    p.ok(p.post(&step(id, "approve"), &t.c.priya, b))["release"].clone()
}

/// Reports published into `project`, as an Engineering member sees them.
fn landed(p: &TestPortal, t: &Teams, project: &str) -> Vec<Value> {
    p.ok(p.get(&format!("/orgs/{}/snapshots", t.c.w.org), &t.c.rahul))["snapshots"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|s| s["projectId"] == json!(project) && s["kind"] == json!("report"))
        .cloned()
        .collect()
}

fn standing(r: &Value) -> (Option<&str>, Option<&str>) {
    (r["approvals"]["producing"]["standing"].as_str(), r["approvals"]["consuming"]["standing"].as_str())
}

fn actions(r: &Value) -> Vec<String> {
    r["history"].as_array().unwrap().iter().map(|e| e["action"].as_str().unwrap().to_string()).collect()
}

fn new_project(p: &TestPortal, t: &Teams, ws: &str, name: &str) -> String {
    p.ok(p.post(&format!("/workspaces/{ws}/projects"), &t.c.w.op, json!({"name": name})))["project"]["id"].as_str().unwrap().to_string()
}

/// Calls the service as the token's user, so a test can say what time it is.
fn as_user<T: Send + 'static>(p: &TestPortal, token: &str, f: impl FnOnce(&mut dyn Tx, &User) -> MiniResult<T> + Send + 'static) -> MiniResult<T> {
    let me = p.ok(p.get("/me", token))["user"]["id"].as_str().unwrap().to_string();
    p.rt.block_on(p.portal.as_ref().unwrap().state().store.write(move |tx| {
        let u = tx.user_by_id(&me)?.unwrap();
        f(tx, &u)
    }))
}

fn step_at(p: &TestPortal, token: &str, id: &str, step: &'static str, input: StepIn, now: i64) -> MiniResult<Value> {
    let id = id.to_string();
    as_user(p, token, move |tx, u| br::step_at(tx, u, &id, step, input, now))
}

fn quoting(r: &Value) -> StepIn {
    StepIn { binding: r["binding"].as_str().map(str::to_string), ..StepIn::default() }
}

#[test]
fn a_report_is_published_only_after_each_team_approves_its_half() {
    let p = start();
    let t = teams(&p);

    let r = propose(&p, &t);
    let id = id_of(&r);
    assert_eq!((r["status"].as_str(), r["action"].as_str(), r["report"]["revision"].as_u64()), (Some("parked"), Some("publish_report"), Some(1)));
    assert_eq!((r["producing"]["name"].as_str(), r["consuming"]["name"].as_str()), (Some("Support"), Some("Engineering")));
    assert_eq!(r["destination"]["id"], json!(t.c.w.project));
    assert_eq!(r["separation"], json!(true));

    // Each side is told which half is theirs; members can read but not decide.
    assert_eq!(read(&p, &id, &t.sam)["can"]["approve"], json!(["producing"]));
    assert_eq!(read(&p, &id, &t.c.priya)["can"]["approve"], json!(["consuming"]));
    assert_eq!(read(&p, &id, &t.c.w.op)["can"]["approve"], json!(["producing", "consuming"]));
    for member in [&t.omar, &t.c.rahul] {
        assert_eq!(read(&p, &id, member)["can"]["approve"], json!([]));
        assert_eq!(p.post(&step(&id, "approve"), member, binding_of(&r)).0, 403);
    }
    // A lead approves for their own team only.
    assert_eq!(p.post(&step(&id, "approve"), &t.sam, json!({"binding": r["binding"], "side": "consuming"})).0, 403);
    assert_eq!(p.post(&step(&id, "approve"), &t.c.priya, json!({"binding": r["binding"], "side": "producing"})).0, 403);

    // One team's approval is not enough, however often anyone asks.
    let one = p.ok(p.post(&step(&id, "approve"), &t.sam, binding_of(&r)))["release"].clone();
    assert_eq!((one["status"].as_str(), standing(&one)), (Some("parked"), (Some("current"), None)));
    assert_eq!(one["approvals"]["producing"]["by"]["name"], json!("sam"));
    assert_eq!(one["binding"], r["binding"], "approving does not change the terms");
    for who in [&t.sam, &t.omar, &t.c.priya] {
        assert_eq!(p.post(&step(&id, "publish"), who, binding_of(&r)).0, 409);
    }
    assert!(landed(&p, &t, &t.c.w.project).is_empty());

    let both = p.ok(p.post(&step(&id, "approve"), &t.c.priya, binding_of(&r)))["release"].clone();
    assert_eq!((both["status"].as_str(), standing(&both)), (Some("ready"), (Some("current"), Some("current"))));
    assert_eq!(both["can"]["publish"], json!(true));
    assert!(landed(&p, &t, &t.c.w.project).is_empty(), "approving does not publish");

    // Publishing is its own confirmation, by the proposer or a lead, against the same terms.
    assert_eq!(p.post(&step(&id, "publish"), &t.c.rahul, binding_of(&r)).0, 403);
    let done = p.ok(p.post(&step(&id, "publish"), &t.omar, binding_of(&r)));
    assert_eq!((done["repeated"].clone(), done["release"]["status"].as_str()), (json!(false), Some("published")));
    assert_eq!(actions(&done["release"]), ["propose", "approve.producing", "approve.consuming", "publish"]);

    // It landed in the consuming team's project, word for word, and nowhere the producing team could not already see.
    let shots = landed(&p, &t, &t.c.w.project);
    assert_eq!(shots.len(), 1);
    assert_eq!(shots[0]["id"], done["release"]["published"]["snapshotId"]);
    let shot = format!("/snapshots/{}", shots[0]["id"].as_str().unwrap());
    let open = p.ok(p.get(&shot, &t.c.rahul));
    assert_eq!((open["snapshot"]["title"].as_str(), open["content"].as_str()), (Some("Refund tickets, 1.4"), Some("Forty tickets, three themes.")));
    assert_ne!(p.get(&shot, &t.nadia).0, 200);
}

#[test]
fn either_team_can_stop_the_release_for_good() {
    let p = start();
    let t = teams(&p);

    // The consuming team stops it before anyone approved. A reason is required, and members cannot veto.
    let id = id_of(&propose(&p, &t));
    assert_eq!(p.post(&step(&id, "veto"), &t.c.rahul, json!({"reason": "No"})).0, 403);
    assert_eq!(p.post(&step(&id, "veto"), &t.c.priya, json!({})).0, 400);
    let v = p.ok(p.post(&step(&id, "veto"), &t.c.priya, json!({"reason": "Not in this project"})));
    assert_eq!((v["release"]["status"].as_str(), v["release"]["stopped"]["side"].as_str()), (Some("stopped"), Some("consuming")));
    assert_eq!(v["release"]["stopped"]["reason"], json!("Not in this project"));
    assert_eq!(p.ok(p.post(&step(&id, "veto"), &t.c.priya, json!({"reason": "Again"})))["repeated"], json!(true));
    let stopped = read(&p, &id, &t.sam);
    for (verb, who) in [("approve", &t.sam), ("publish", &t.sam), ("revise", &t.omar), ("veto", &t.tara)] {
        let body = json!({"binding": stopped["binding"], "reason": "x", "content": "New text"});
        assert_eq!(p.post(&step(&id, verb), who, body).0, 409, "{verb} after a veto");
    }

    // The producing team stops one that both teams had already approved: nothing can publish it afterwards.
    let id = id_of(&propose(&p, &t));
    let ready = approve_both(&p, &t, &id);
    assert_eq!(ready["status"], json!("ready"));
    let v = p.ok(p.post(&step(&id, "veto"), &t.tara, json!({"reason": "Numbers are wrong"})))["release"].clone();
    assert_eq!((v["status"].as_str(), v["stopped"]["side"].as_str(), v["stopped"]["by"]["name"].as_str()), (Some("stopped"), Some("producing"), Some("tara")));
    for who in [&t.omar, &t.sam, &t.c.priya, &t.c.w.op] {
        assert_eq!(p.post(&step(&id, "publish"), who, binding_of(&ready)).0, 409);
    }
    assert!(landed(&p, &t, &t.c.w.project).is_empty());

    // Someone who leads both teams has to say which one they stop it for.
    let id = id_of(&propose(&p, &t));
    assert_eq!(p.post(&step(&id, "veto"), &t.c.w.op, json!({"reason": "Hold"})).0, 400);
    let v = p.ok(p.post(&step(&id, "veto"), &t.c.w.op, json!({"reason": "Hold", "side": "producing"})));
    assert_eq!(v["release"]["stopped"]["side"], json!("producing"));
}

#[test]
fn an_approval_stops_counting_when_the_report_or_destination_changes() {
    let p = start();
    let t = teams(&p);
    let other = new_project(&p, &t, &t.c.w.eng, "Mini 1.5");

    // Both approved; then the producing team rewrites the report.
    let first = propose(&p, &t);
    let id = id_of(&first);
    assert_eq!(approve_both(&p, &t, &id)["status"], json!("ready"));
    // The consuming team cannot change what the report says.
    assert_eq!(p.post(&step(&id, "revise"), &t.c.priya, json!({"content": "Forty-one tickets."})).0, 403);
    let v2 = p.ok(p.post(&step(&id, "revise"), &t.omar, json!({"content": "Forty-one tickets, three themes."})))["release"].clone();
    assert_eq!((v2["status"].as_str(), v2["report"]["revision"].as_u64()), (Some("parked"), Some(2)));
    assert_ne!(v2["binding"], first["binding"]);
    assert_ne!(v2["report"]["hash"], first["report"]["hash"]);
    assert_eq!(standing(&v2), (Some("stale"), Some("stale")), "both approvals are on record but no longer count");

    // The old terms publish nothing and approve nothing, whoever quotes them; the new terms need both teams again.
    assert_eq!(p.post(&step(&id, "publish"), &t.omar, binding_of(&first)).0, 409);
    assert_eq!(p.post(&step(&id, "approve"), &t.sam, binding_of(&first)).0, 409);
    assert_eq!(p.post(&step(&id, "publish"), &t.omar, binding_of(&v2)).0, 409);
    assert_eq!(p.post(&step(&id, "approve"), &t.sam, json!({})).0, 400, "a decision has to say what it decided on");
    let half = p.ok(p.post(&step(&id, "approve"), &t.sam, binding_of(&v2)))["release"].clone();
    assert_eq!(standing(&half), (Some("current"), Some("stale")));
    assert_eq!(p.post(&step(&id, "publish"), &t.omar, binding_of(&v2)).0, 409);

    // Saying the same thing again is not a change.
    let same = p.ok(p.post(&step(&id, "revise"), &t.omar, json!({"content": "Forty-one tickets, three themes."})));
    assert_eq!((same["repeated"].clone(), same["release"]["binding"].clone()), (json!(true), v2["binding"].clone()));
    assert_eq!(standing(&same["release"]), (Some("current"), Some("stale")));

    // The consuming team moves it to another of its projects: the report is the same, the terms are not.
    let moved = p.ok(p.post(&step(&id, "revise"), &t.c.priya, json!({"destination": other})))["release"].clone();
    assert_eq!((moved["destination"]["id"].clone(), moved["report"]["revision"].as_u64()), (json!(other), Some(2)));
    assert_eq!(moved["report"]["hash"], v2["report"]["hash"]);
    assert_ne!(moved["binding"], v2["binding"]);
    assert_eq!(standing(&moved), (Some("stale"), Some("stale")));
    assert_eq!(p.post(&step(&id, "publish"), &t.omar, binding_of(&v2)).0, 409);

    // A destination is always a project of the team that asked, and nobody outside the two teams can touch it.
    let theirs = new_project(&p, &t, &t.c.w.support, "Support desk");
    assert_eq!(p.post(&step(&id, "revise"), &t.sam, json!({"destination": theirs})).0, 400);
    assert_eq!(p.post(&step(&id, "revise"), &t.sam, json!({"destination": "proj_nope"})).0, 400);
    assert_eq!(p.post(&step(&id, "revise"), &t.nadia, json!({"destination": t.c.w.project})).0, 404);

    // Approved afresh, it lands where the current terms say, and only there.
    assert_eq!(approve_both(&p, &t, &id)["status"], json!("ready"));
    p.ok(p.post(&step(&id, "publish"), &t.sam, binding_of(&moved)));
    assert!(landed(&p, &t, &t.c.w.project).is_empty());
    let shots = landed(&p, &t, &other);
    assert_eq!(shots.len(), 1);
    let open = p.ok(p.get(&format!("/snapshots/{}", shots[0]["id"].as_str().unwrap()), &t.c.priya));
    assert_eq!(open["content"], json!("Forty-one tickets, three themes."));
}

#[test]
fn approvals_expire_with_the_release() {
    let p = start();
    let t = teams(&p);

    // An expiry has to leave time to decide, and not be open-ended.
    let now = mini_contract::now_ms();
    for bad in [now - HOUR, now + 1000, now + 31 * 24 * HOUR] {
        let mut body = report(&t);
        body["expiresAt"] = json!(bad);
        assert_eq!(p.post(&releases(&t.order), &t.omar, body).0, 400, "expiresAt {bad}");
    }

    let mut body = report(&t);
    body["expiresAt"] = json!(now + 2 * HOUR);
    let r = p.ok(p.post(&releases(&t.order), &t.omar, body))["release"].clone();
    let id = id_of(&r);
    assert_eq!(r["expiresAt"], json!(now + 2 * HOUR));
    let ready = approve_both(&p, &t, &id);
    assert_eq!(ready["status"], json!("ready"));

    // Past the expiry both approvals are worth nothing: no publish, no fresh approval, no silent extension.
    let late = now + 2 * HOUR;
    for (who, verb) in [(&t.omar, "publish"), (&t.sam, "publish"), (&t.c.priya, "approve"), (&t.omar, "revise")] {
        let mut input = quoting(&ready);
        if verb == "revise" {
            input.content = Some("Later text".into());
        }
        let err = step_at(&p, who, &id, verb, input, late).unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict, "{verb} after expiry: {}", err.message);
    }
    assert!(landed(&p, &t, &t.c.w.project).is_empty());
    // One millisecond earlier it would still have gone through, so it is the clock that stopped it.
    assert!(late - 1 < r["expiresAt"].as_i64().unwrap());

    // A new expiry is new terms: the release can start again, but with fresh approvals from both teams.
    let again = step_at(&p, &t.c.priya, &id, "revise", StepIn { expires_at: Some(late + 2 * HOUR), ..StepIn::default() }, late).unwrap()["release"].clone();
    assert_ne!(again["binding"], ready["binding"]);
    assert_eq!((again["status"].as_str(), standing(&again)), (Some("parked"), (Some("stale"), Some("stale"))));
    let err = step_at(&p, &t.omar, &id, "publish", quoting(&again), late + 1).unwrap_err();
    assert_eq!(err.code, ErrorCode::Conflict);
    step_at(&p, &t.sam, &id, "approve", quoting(&again), late + 1).unwrap();
    step_at(&p, &t.c.priya, &id, "approve", quoting(&again), late + 1).unwrap();
    let done = step_at(&p, &t.omar, &id, "publish", quoting(&again), late + 2).unwrap();
    assert_eq!(done["release"]["status"], json!("published"));
    assert_eq!(landed(&p, &t, &t.c.w.project).len(), 1);

    // An expired release does not block the next one on the same order.
    let mut body = report(&t);
    body["expiresAt"] = json!(mini_contract::now_ms() + 2 * HOUR);
    let stale = id_of(&p.ok(p.post(&releases(&t.order), &t.omar, body))["release"]);
    assert_eq!(p.post(&releases(&t.order), &t.omar, report(&t)).0, 409, "one waiting release per order");
    let (order, input) = (t.order.clone(), br::ProposeIn { title: "Next".into(), content: "Next report".into(), destination: None, expires_at: None, separation: None });
    let next = as_user(&p, &t.omar, move |tx, u| br::propose_at(tx, u, &order, input, mini_contract::now_ms() + 3 * HOUR)).unwrap();
    assert_ne!(next["release"]["id"], json!(stale));
}

#[test]
fn a_repeated_click_or_a_late_retry_publishes_once() {
    let p = start();
    let t = teams(&p);
    let id = id_of(&propose(&p, &t));
    let ready = approve_both(&p, &t, &id);

    // Approving twice is one approval.
    let twice = p.ok(p.post(&step(&id, "approve"), &t.sam, binding_of(&ready)));
    assert_eq!(twice["repeated"], json!(true));
    assert_eq!(actions(&twice["release"]), ["propose", "approve.producing", "approve.consuming"]);

    // Two people publish at the same moment: one report lands.
    let url = step(&id, "publish");
    let body = binding_of(&ready);
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| p.post(&url, &t.omar, body.clone()));
        let b = s.spawn(|| p.post(&url, &t.c.priya, body.clone()));
        (a.join().unwrap(), b.join().unwrap())
    });
    assert_eq!((a.0, b.0), (200, 200), "{} / {}", a.1, b.1);
    let mut repeats = [a.1["repeated"].as_bool().unwrap(), b.1["repeated"].as_bool().unwrap()];
    repeats.sort_unstable();
    assert_eq!(repeats, [false, true], "exactly one of them published");
    assert_eq!(a.1["release"]["published"]["snapshotId"], b.1["release"]["published"]["snapshotId"]);
    assert_eq!(landed(&p, &t, &t.c.w.project).len(), 1);

    // A retry that arrives later gets the first result back, and the trail shows one publish.
    for who in [&t.omar, &t.sam, &t.c.priya] {
        let again = p.ok(p.post(&url, who, body.clone()));
        assert_eq!((again["repeated"].clone(), again["release"]["status"].as_str()), (json!(true), Some("published")));
        assert_eq!(again["release"]["published"]["snapshotId"], a.1["release"]["published"]["snapshotId"]);
    }
    let end = read(&p, &id, &t.sam);
    assert_eq!(actions(&end), ["propose", "approve.producing", "approve.consuming", "publish"]);
    assert_eq!(landed(&p, &t, &t.c.w.project).len(), 1);

    // Once out, it cannot be approved, revised or vetoed into another publish.
    assert_eq!(p.post(&step(&id, "approve"), &t.tara, body.clone()).0, 409);
    assert_eq!(p.post(&step(&id, "revise"), &t.omar, json!({"content": "Second edition"})).0, 409);
    assert_eq!(p.post(&step(&id, "veto"), &t.c.priya, json!({"reason": "Too late"})).0, 409);

    // A retry of an approval made against terms that have since changed does not revive them.
    let id = id_of(&propose(&p, &t));
    let old = approve_both(&p, &t, &id);
    let new = p.ok(p.post(&step(&id, "revise"), &t.omar, json!({"title": "Refund tickets, 1.4 (final)"})))["release"].clone();
    for (who, verb) in [(&t.sam, "approve"), (&t.c.priya, "approve"), (&t.omar, "publish")] {
        let r = p.post(&step(&id, verb), who, binding_of(&old));
        assert_eq!(r.0, 409, "late {verb}");
        assert_eq!(r.1["error"]["detail"]["binding"], new["binding"], "the refusal says what the terms are now");
    }
    assert_eq!(standing(&read(&p, &id, &t.sam)), (Some("stale"), Some("stale")));
    assert_eq!(landed(&p, &t, &t.c.w.project).len(), 1);
}

#[test]
fn one_person_cannot_approve_for_both_teams() {
    let p = start();
    let t = teams(&p);
    let op = &t.c.w.op;

    // The org admin leads both teams. They must say which one they act for, and get one of the two approvals.
    let r = propose(&p, &t);
    let id = id_of(&r);
    assert_eq!(p.post(&step(&id, "approve"), op, binding_of(&r)).0, 400);
    let mine = p.ok(p.post(&step(&id, "approve"), op, json!({"binding": r["binding"], "side": "producing"})))["release"].clone();
    assert_eq!(standing(&mine), (Some("current"), None));
    let both = p.post(&step(&id, "approve"), op, json!({"binding": r["binding"], "side": "consuming"}));
    assert_eq!(both.0, 403, "{}", both.1);
    assert_eq!(p.post(&step(&id, "publish"), op, binding_of(&r)).0, 409);
    assert_eq!(read(&p, &id, op)["status"], json!("parked"));

    // Another lead of the same team taking over their half does not free them to approve the other one twice over.
    p.ok(p.post(&step(&id, "approve"), &t.sam, binding_of(&r)));
    let other = p.ok(p.post(&step(&id, "approve"), op, json!({"binding": r["binding"], "side": "consuming"})))["release"].clone();
    assert_eq!((other["status"].as_str(), other["approvals"]["producing"]["by"]["name"].as_str()), (Some("ready"), Some("sam")));
    assert_eq!(p.post(&step(&id, "approve"), op, json!({"binding": r["binding"], "side": "producing"})).0, 403, "still one half each");
    p.ok(p.post(&step(&id, "publish"), op, binding_of(&r)));
    assert_eq!(landed(&p, &t, &t.c.w.project).len(), 1);

    // Separation can be waived only by an org admin, at the start, where both teams can see it.
    let mut waived = report(&t);
    waived["separation"] = json!(false);
    for who in [&t.omar, &t.sam, &t.tara] {
        assert_eq!(p.post(&releases(&t.order), who, waived.clone()).0, 403);
    }
    let r = p.ok(p.post(&releases(&t.order), op, waived))["release"].clone();
    let id = id_of(&r);
    assert_eq!(r["separation"], json!(false));
    for side in ["producing", "consuming"] {
        p.ok(p.post(&step(&id, "approve"), op, json!({"binding": r["binding"], "side": side})));
    }
    assert_eq!(read(&p, &id, &t.sam)["status"], json!("ready"));
    p.ok(p.post(&step(&id, "publish"), op, binding_of(&r)));
    assert_eq!(landed(&p, &t, &t.c.w.project).len(), 2);
}

#[test]
fn what_the_approvals_rested_on_is_checked_again_at_publish() {
    let p = start();
    let t = teams(&p);
    let (op, sup) = (t.c.w.op.clone(), t.c.w.support.clone());

    // Tara approved as Support's lead, then stopped being its lead: her approval no longer carries the team.
    let r = propose(&p, &t);
    let id = id_of(&r);
    p.ok(p.post(&step(&id, "approve"), &t.tara, binding_of(&r)));
    assert_eq!(p.ok(p.post(&step(&id, "approve"), &t.c.priya, binding_of(&r)))["release"]["status"], json!("ready"));
    p.ok(p.patch(&format!("/workspaces/{sup}"), &op, json!({"leadUserId": null})));
    let lapsed = read(&p, &id, &t.sam);
    assert_eq!((lapsed["status"].as_str(), standing(&lapsed)), (Some("parked"), (Some("lapsed"), Some("current"))));
    assert_eq!(p.post(&step(&id, "publish"), &t.omar, binding_of(&r)).0, 409);
    assert_eq!(p.post(&step(&id, "approve"), &t.tara, binding_of(&r)).0, 403);
    // A current lead approves in her place; the other team's approval was never in doubt.
    assert_eq!(p.ok(p.post(&step(&id, "approve"), &t.sam, binding_of(&r)))["release"]["status"], json!("ready"));

    // The destination closes after both approved: nothing lands in a project that is no longer open.
    p.ok(p.patch(&format!("/projects/{}", t.c.w.project), &op, json!({"status": "archived"})));
    let closed = p.post(&step(&id, "publish"), &t.omar, binding_of(&r));
    assert_eq!(closed.0, 409, "{}", closed.1);
    assert!(landed(&p, &t, &t.c.w.project).is_empty());
    p.ok(p.patch(&format!("/projects/{}", t.c.w.project), &op, json!({"status": "active"})));
    p.ok(p.post(&step(&id, "publish"), &t.omar, binding_of(&r)));
    assert_eq!(landed(&p, &t, &t.c.w.project).len(), 1);
}

#[test]
fn a_release_needs_live_work_between_the_two_teams() {
    let p = start();
    let t = teams(&p);

    // Only the team doing the work proposes what leaves it; people on neither team are told nothing exists.
    assert_eq!(p.post(&releases(&t.order), &t.c.rahul, report(&t)).0, 403);
    assert_eq!(p.post(&releases(&t.order), &t.c.priya, report(&t)).0, 403);
    assert_eq!(p.post(&releases(&t.order), &t.nadia, report(&t)).0, 404);
    assert_eq!(p.get(&releases(&t.order), &t.nadia).0, 404);
    assert_eq!(p.post(&releases("wo_nope"), &t.omar, report(&t)).0, 404);

    // An order nobody accepted yet carries no release, and neither does one that was turned down.
    let waiting = submit(&p, &t.c);
    assert_eq!(p.post(&releases(&waiting), &t.omar, report(&t)).0, 409);
    p.ok(p.post(&format!("/work-orders/{waiting}/decline"), &t.sam, json!({"note": "No capacity"})));
    assert_eq!(p.post(&releases(&waiting), &t.omar, report(&t)).0, 409);

    // What crosses the boundary is checked before it is parked: a secret is refused, not rewritten.
    let secret = "sk-proj-AbCd1234EfGh5678IjKl9012";
    for (field, value) in [("title", format!("Key {secret}")), ("content", format!("Use {secret} to log in")), ("content", "   ".to_string()), ("title", String::new())] {
        let mut body = report(&t);
        body[field] = json!(value);
        let r = p.post(&releases(&t.order), &t.omar, body);
        assert_eq!(r.0, 400, "{field}: {}", r.1);
        assert!(!r.1.to_string().contains(secret));
    }
    assert_eq!(p.ok(p.get(&releases(&t.order), &t.sam))["releases"], json!([]));

    // A release with no destination yet can be read by both teams but not approved by either.
    let mut body = report(&t);
    body.as_object_mut().unwrap().remove("destination");
    let r = p.ok(p.post(&releases(&t.order), &t.omar, body))["release"].clone();
    let id = id_of(&r);
    assert_eq!((r["destination"].clone(), r["can"]["approve"].clone()), (Value::Null, json!([])));
    assert_eq!(p.post(&step(&id, "approve"), &t.sam, binding_of(&r)).0, 409);
    assert_eq!(read(&p, &id, &t.c.rahul)["side"], json!("consuming"));
    assert_eq!(read(&p, &id, &t.omar)["side"], json!("producing"));
    assert_eq!(p.get(&release(&id), &t.nadia).0, 404);
    assert_eq!(p.post(&step(&id, "veto"), &t.nadia, json!({"reason": "No"})).0, 404);
    assert_eq!(p.post(&step(&id, "shred"), &t.sam, json!({})).0, 404);
    assert_eq!(p.ok(p.get(&releases(&t.order), &t.c.rahul))["releases"].as_array().unwrap().len(), 1);

    // Delivering the work does not disturb a release that both teams approved.
    let named = p.ok(p.post(&step(&id, "revise"), &t.c.priya, json!({"destination": t.c.w.project})))["release"].clone();
    assert_eq!(approve_both(&p, &t, &id)["status"], json!("ready"));
    p.ok(p.post(&format!("/work-orders/{}/deliver", t.order), &t.sam, json!({"summary": "Report attached"})));
    assert_eq!(read(&p, &id, &t.sam)["status"], json!("ready"));

    // No step of a work order takes accepted work back today. The publish checks the order anyway, so set the
    // order aside in the store and see that the check holds: the release drops out of ready and stays unpublished.
    let order = t.order.clone();
    let moved = as_user(&p, &t.c.w.op, move |tx, _| {
        let mut w = tx.work_order_by_id(&order)?.unwrap();
        let was = w.status;
        w.status = WorkOrderStatus::Withdrawn;
        tx.update_work_order(&w, was)
    });
    assert!(moved.unwrap());
    assert_eq!(read(&p, &id, &t.sam)["status"], json!("parked"));
    assert_eq!(read(&p, &id, &t.sam)["can"]["publish"], json!(false));
    assert_eq!(p.post(&step(&id, "publish"), &t.omar, binding_of(&named)).0, 409);
    assert!(landed(&p, &t, &t.c.w.project).is_empty());
}

#[test]
fn every_decision_is_recorded_for_the_organization() {
    let p = start();
    let t = teams(&p);
    let r = propose(&p, &t);
    let id = id_of(&r);
    approve_both(&p, &t, &id);
    p.ok(p.post(&step(&id, "approve"), &t.sam, binding_of(&r)));
    p.ok(p.post(&step(&id, "publish"), &t.omar, binding_of(&r)));
    p.ok(p.post(&step(&id, "publish"), &t.omar, binding_of(&r)));
    let stopped = id_of(&propose(&p, &t));
    p.ok(p.post(&step(&stopped, "veto"), &t.c.priya, json!({"reason": "Duplicate"})));

    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=100", t.c.w.org), &t.c.w.op));
    let rows: Vec<&Value> = audit["audit"].as_array().unwrap().iter().filter(|a| a["targetKind"] == json!("boundary_release")).collect();
    let mut seen: Vec<(&str, &str)> = rows.iter().map(|a| (a["action"].as_str().unwrap(), a["targetId"].as_str().unwrap())).collect();
    seen.sort_unstable();
    let mut want = vec![
        ("boundary_release.propose", id.as_str()),
        ("boundary_release.approve", id.as_str()),
        ("boundary_release.approve", id.as_str()),
        ("boundary_release.publish", id.as_str()),
        ("boundary_release.propose", stopped.as_str()),
        ("boundary_release.veto", stopped.as_str()),
    ];
    want.sort_unstable();
    assert_eq!(seen, want, "repeated clicks leave no second record");

    // Each record names the terms it was made on, and the publish names what landed.
    let publish = rows.iter().find(|a| a["action"] == json!("boundary_release.publish")).unwrap();
    assert_eq!(publish["detail"]["binding"], r["binding"]);
    assert_eq!(publish["detail"]["destination"], json!(t.c.w.project));
    assert_eq!(publish["detail"]["snapshotId"], landed(&p, &t, &t.c.w.project)[0]["id"]);
    assert!(!audit.to_string().contains("Forty tickets"), "the report's text stays out of the audit log");
}

#[test]
fn quota_refusal_does_not_publish_or_record_a_success() {
    let p = start(); let t = teams(&p);
    let org = &t.c.w.org; let op = &t.c.w.op;
    p.ok(p.put(&format!("/orgs/{org}/policies/data"), op, json!({"snapshotPayloadLimitBytes": 2})));
    p.ok(p.post(&format!("/orgs/{org}/policies/data/publish"), op, json!({})));
    let id = id_of(&propose(&p, &t)); let r = approve_both(&p, &t, &id);
    let refusal = p.post(&step(&id, "publish"), &t.omar, binding_of(&r));
    assert_eq!(refusal.0, 409, "{}", refusal.1);
    assert_eq!(refusal.1["error"]["detail"]["code"], "snapshot_storage_limit");
    assert_ne!(read(&p, &id, &t.sam)["status"], "published");
    assert!(landed(&p, &t, &t.c.w.project).is_empty());
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit?action=snapshot&limit=100"), op));
    assert!(audit["audit"].as_array().unwrap().iter().all(|a| a["action"] != "snapshot.create"));
}

#[test]
fn shared_timeline_shows_approval_standing_without_exposing_release_content() {
    let p = start();
    let t = teams(&p);
    let proposed = propose(&p, &t);
    let id = id_of(&proposed);
    let view = || p.ok(p.get(&format!("/work-orders/{}/timeline", t.order), &t.c.rahul));
    assert_eq!(view()["coverage"]["approvalReleases"], "retained_history");
    p.ok(p.post(&step(&id, "approve"), &t.sam, binding_of(&proposed)));
    let approval = |r: &Value| r["events"].as_array().unwrap().iter()
        .find(|e| e["recordId"] == id && e["step"] == "release_producer_approved").unwrap().clone();
    let original = approval(&view());
    assert_eq!(original["state"], "approval_current");

    let revised = p.ok(p.post(&step(&id, "revise"), &t.omar, json!({"content": "PRIVATE-REVISED-REPORT"})))["release"].clone();
    assert_ne!(revised["binding"], proposed["binding"]);
    let stale = approval(&view());
    assert_eq!(stale["id"], original["id"]);
    assert_eq!(stale["state"], "approval_stale");
    let ready = approve_both(&p, &t, &id);
    let published = p.ok(p.post(&step(&id, "publish"), &t.sam, binding_of(&ready)))["release"].clone();
    let finished = view();
    let events = finished["events"].as_array().unwrap();
    assert!(events.iter().any(|e| e["id"] == original["id"] && e["state"] == "approval_historical"));
    assert_eq!(events.iter().filter(|e| e["state"] == "approval_used").count(), 2);
    assert!(events.iter().any(|e| e["recordId"] == id && e["step"] == "release_published"));
    assert_eq!(finished, p.ok(p.get(&format!("/work-orders/{}/timeline", t.order), &t.omar)));
    assert_eq!(p.get(&format!("/work-orders/{}/timeline", t.order), &t.nadia).0, 404);
    for private in ["Refund tickets, 1.4", "PRIVATE-REVISED-REPORT", &t.c.w.project,
        published["published"]["snapshotId"].as_str().unwrap(), ready["binding"].as_str().unwrap()] {
        assert!(!finished.to_string().contains(private), "found unshared timeline detail {private}");
    }

    let second = propose(&p, &t);
    let cancelled = id_of(&second);
    p.ok(p.post(&step(&cancelled, "veto"), &t.c.priya, json!({"reason":"PRIVATE-STOP-DETAIL"})));
    let stopped = view();
    assert!(stopped["events"].as_array().unwrap().iter().any(|e| e["recordId"] == cancelled && e["step"] == "release_stopped"));
    assert!(!stopped.to_string().contains("PRIVATE-STOP-DETAIL"));
}

#[test]
fn trimmed_release_history_keeps_retained_approval_timeline_ids_stable() {
    let p = start();
    let t = teams(&p);
    let release = propose(&p, &t);
    let id = id_of(&release);
    let begin = mini_contract::now_ms();
    let key = id.clone();
    as_user(&p, &t.omar, move |tx, user| {
        for n in 1..=199 {
            br::step_at(tx, user, &key, "revise", StepIn { content: Some(format!("Fixture report {n}")), ..StepIn::default() }, begin + n)?;
        }
        Ok(())
    }).unwrap();

    let path = format!("/work-orders/{}/timeline", t.order);
    let retained = |doc: &Value| doc["events"].as_array().unwrap().iter().rev()
        .find(|e| e["step"] == "release_terms_changed").unwrap().clone();
    let before = p.ok(p.get(&path, &t.c.rahul));
    let previous = retained(&before);
    step_at(&p, &t.omar, &id, "revise", StepIn { content: Some("Fixture report 200".into()), ..StepIn::default() }, begin + 200).unwrap();
    let after = p.ok(p.get(&path, &t.c.rahul));
    assert_eq!(after["earlierEventsOmitted"].as_u64(), Some(before["earlierEventsOmitted"].as_u64().unwrap() + 1));
    assert!(after["events"].as_array().unwrap().contains(&previous));
    assert_ne!(retained(&after)["id"], previous["id"]);
}
