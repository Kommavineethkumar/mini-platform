//! Deliverables (Prompt 55): the two teams of a work order agree a contract, the providing team submits a
//! delivery, the Portal checks it, and the asking team's reviewer accepts it, rejects it or asks for another
//! revision. Covers a run that reports success with a required source missing, duplicate submission, revisions
//! and their feedback being kept, checks from an earlier revision or earlier terms not carrying over, who may take
//! each step, and the order closing only on acceptance.

mod common;
use common::*;
use serde_json::{json, Value};

/// Engineering asks (rahul requests, priya is its workspace admin, lena a guest); Support provides (sam is its
/// workspace admin, tara its named lead, omar the member who does the work, olga an ordinary member).
struct Teams {
    c: Crew,
    priya_id: String,
    sam: String,
    sam_id: String,
    tara: String,
    omar: String,
    omar_id: String,
    /// In the organization, in neither team.
    nadia: String,
}

fn teams(p: &TestPortal) -> Teams {
    let c = crew(p);
    let (op, org, sup) = (c.w.op.clone(), c.w.org.clone(), c.w.support.clone());
    let (sam, sam_id) = p.join(&op, &org, "sam@acme.test", "member", &[&sup]);
    p.ok(p.post(&format!("/workspaces/{sup}/members"), &op, json!({"userId": sam_id, "role": "admin"})));
    let (tara, tara_id) = p.join(&op, &org, "tara@acme.test", "member", &[&sup]);
    p.ok(p.patch(&format!("/workspaces/{sup}"), &op, json!({"leadUserId": tara_id})));
    let (omar, omar_id) = p.join(&op, &org, "omar@acme.test", "member", &[&sup]);
    let (nadia, _) = p.join(&op, &org, "nadia@acme.test", "member", &[]);
    let priya_id = p.ok(p.get("/me", &c.priya))["user"]["id"].as_str().unwrap().to_string();
    Teams { c, priya_id, sam, sam_id, tara, omar, omar_id, nadia }
}

fn order(id: &str) -> String {
    format!("/work-orders/{id}")
}

fn order_step(id: &str, step: &str) -> String {
    format!("/work-orders/{id}/{step}")
}

fn dlv(id: &str) -> String {
    format!("/work-orders/{id}/deliverable")
}

fn step(id: &str, step: &str) -> String {
    format!("/work-orders/{id}/deliverable/{step}")
}

/// Rahul (Engineering) asks Support for a refund report; returns the order's id.
fn submit_order(p: &TestPortal, t: &Teams) -> String {
    let body = json!({"to": t.c.w.support, "objective": "Summarise refund tickets for 1.4", "acceptance": "See the contract"});
    p.ok(p.post(&format!("/workspaces/{}/work-orders", t.c.w.eng), &t.c.rahul, body))["order"]["id"].as_str().unwrap().to_string()
}

fn order_status(p: &TestPortal, id: &str, token: &str) -> String {
    p.ok(p.get(&order(id), token))["order"]["status"].as_str().unwrap().to_string()
}

const SECTION: &str = "Has a findings section";
const SOURCE: &str = "Cites the refund ledger";
const CHECKLIST: &str = "Wording checked with Legal";

/// A report, with a findings section, the refund ledger cited and the wording checked, reviewed by `reviewer`.
fn contract(reviewer: &str) -> Value {
    json!({
        "outputType": "report",
        "checks": [
            {"name": SECTION, "kind": "section", "value": "Findings"},
            {"name": SOURCE, "kind": "source", "value": "Refund ledger"},
            {"name": CHECKLIST, "kind": "checklist", "value": "Wording checked with Legal"},
        ],
        "reviewer": reviewer,
    })
}

/// The fixture delivery: a structured report, cited evidence and a short checklist, from a run that says it
/// succeeded. It meets [`contract`].
fn delivery() -> Value {
    json!({
        "title": "Refund tickets, 1.4",
        "sections": [
            {"heading": "Summary", "body": "Forty tickets in three themes."},
            {"heading": "Findings", "body": "Double charges lead; wording confusion is second."},
        ],
        "evidence": [
            {"source": "Refund ledger", "url": "https://docs.acme.test/ledger", "quote": "42 refunds in week 14"},
            {"source": "Support macros", "quote": "Macro 12 covers refunds"},
        ],
        "checklist": [{"item": "Wording checked with Legal", "done": true}],
        "run": {"id": "run-refunds-41", "status": "succeeded"},
    })
}

/// The fixture delivery with the refund ledger left out of the evidence.
fn without_ledger() -> Value {
    let mut d = delivery();
    d["evidence"] = json!([{"source": "Support macros", "quote": "Macro 12 covers refunds"}]);
    d
}

fn titled(title: &str) -> Value {
    let mut d = delivery();
    d["title"] = json!(title);
    d
}

/// An order Support accepted with omar accountable, under a contract rahul proposed and omar agreed to.
fn agreed_with(p: &TestPortal, t: &Teams, reviewer: &str) -> String {
    let id = submit_order(p, t);
    p.ok(p.post(&order_step(&id, "accept"), &t.sam, json!({"owner": t.omar_id})));
    p.ok(p.post(&step(&id, "propose"), &t.c.rahul, contract(reviewer)));
    p.ok(p.post(&step(&id, "agree"), &t.omar, json!({"version": 1})));
    id
}

/// The usual case: priya reviews.
fn agreed(p: &TestPortal, t: &Teams) -> String {
    agreed_with(p, t, &t.priya_id)
}

fn read(p: &TestPortal, id: &str, token: &str) -> Value {
    p.ok(p.get(&dlv(id), token))["deliverable"].clone()
}

/// What a verdict on the latest revision has to quote.
fn binding(d: &Value) -> Value {
    let b = d["revisions"].as_array().unwrap().last().unwrap()["binding"].clone();
    json!({"binding": b})
}

fn with_reasons(d: &Value, reasons: &[&str]) -> Value {
    let mut b = binding(d);
    b["reasons"] = json!(reasons);
    b
}

/// Omar submits `body`; returns the deliverable.
fn send(p: &TestPortal, t: &Teams, id: &str, body: Value) -> Value {
    p.ok(p.post(&step(id, "submit"), &t.omar, body))["deliverable"].clone()
}

fn failed(rev: &Value) -> Vec<&str> {
    rev["checks"]["results"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["passed"] == json!(false))
        .map(|c| c["name"].as_str().unwrap())
        .collect()
}

fn actions(d: &Value) -> Vec<&str> {
    d["history"].as_array().unwrap().iter().map(|e| e["action"].as_str().unwrap()).collect()
}

#[test]
fn terms_are_agreed_before_work_starts_and_the_reviewer_accepts_the_delivery() {
    let p = start();
    let t = teams(&p);
    let id = submit_order(&p, &t);

    // Nothing is there until someone proposes terms; the answer says which output types exist.
    let empty = p.ok(p.get(&dlv(&id), &t.c.rahul));
    assert_eq!(empty["deliverable"], Value::Null);
    assert_eq!(empty["outputTypes"], json!(["report"]));
    assert_eq!(p.post(&step(&id, "agree"), &t.tara, json!({"version": 1})).0, 409);

    // The requester proposes before Support has even accepted the order.
    let v = p.ok(p.post(&step(&id, "propose"), &t.c.rahul, contract(&t.priya_id)));
    assert_eq!(v["repeated"], json!(false));
    let d = &v["deliverable"];
    assert_eq!(d["status"].as_str(), Some("proposed"));
    assert_eq!(d["contract"]["version"], json!(1));
    assert_eq!(d["contract"]["outputType"].as_str(), Some("report"));
    assert_eq!(d["contract"]["reviewer"]["name"].as_str(), Some("priya"));
    assert_eq!(d["contract"]["proposedSide"].as_str(), Some("consuming"));
    assert_eq!(d["contract"]["agreed"], Value::Null);
    assert_eq!(d["requester"]["name"].as_str(), Some("Engineering"));
    assert_eq!(d["provider"]["name"].as_str(), Some("Support"));
    assert_eq!(d["can"]["agree"], json!(false), "the proposer does not agree with themselves");
    assert_eq!(read(&p, &id, &t.tara)["can"]["agree"], json!(true));

    // Agreement comes from someone who speaks for the other team, about the version they read.
    assert_eq!(p.post(&step(&id, "agree"), &t.c.rahul, json!({"version": 1})).0, 403);
    assert_eq!(p.post(&step(&id, "agree"), &t.c.priya, json!({"version": 1})).0, 403, "a lead of the proposing team");
    assert_eq!(p.post(&step(&id, "agree"), &t.omar, json!({"version": 1})).0, 403, "not accountable for it yet");
    assert_eq!(p.post(&step(&id, "agree"), &t.tara, json!({})).0, 400);
    let stale = p.post(&step(&id, "agree"), &t.tara, json!({"version": 7}));
    assert_eq!(stale.0, 409);
    assert_eq!(stale.1["error"]["detail"]["version"], json!(1));
    let v = p.ok(p.post(&step(&id, "agree"), &t.tara, json!({"version": 1})));
    assert_eq!(v["deliverable"]["status"].as_str(), Some("agreed"));
    assert_eq!(v["deliverable"]["contract"]["agreed"]["by"]["name"].as_str(), Some("tara"));
    assert_eq!(p.ok(p.post(&step(&id, "agree"), &t.tara, json!({"version": 1})))["repeated"], json!(true));
    assert_eq!(p.post(&step(&id, "agree"), &t.sam, json!({"version": 1})).0, 409, "already agreed");
    // The same terms proposed again are not a change.
    let again = p.ok(p.post(&step(&id, "propose"), &t.c.rahul, contract(&t.priya_id)));
    assert_eq!(again["repeated"], json!(true));
    assert_eq!(again["deliverable"]["status"].as_str(), Some("agreed"));

    // Nothing can be delivered until Support takes the order on.
    assert_eq!(p.post(&step(&id, "submit"), &t.sam, delivery()).0, 409);
    p.ok(p.post(&order_step(&id, "accept"), &t.sam, json!({"owner": t.omar_id})));

    // The run finished and the delivery passes every check. The order is still open: nobody has accepted it.
    let d = send(&p, &t, &id, delivery());
    assert_eq!(d["status"].as_str(), Some("submitted"));
    assert_eq!(d["summary"]["ran"].as_str(), Some("succeeded"));
    assert_eq!(d["summary"]["delivered"], json!(1));
    assert_eq!(d["summary"]["checksPassed"], json!(true));
    assert_eq!(d["summary"]["accepted"], json!(false));
    assert_eq!(d["summary"]["orderStatus"].as_str(), Some("accepted"));
    let rev = &d["revisions"][0];
    assert_eq!(rev["run"], json!({"id": "run-refunds-41", "reported": "succeeded", "verified": false}));
    assert_eq!(rev["submittedBy"]["name"].as_str(), Some("omar"));
    assert_eq!(rev["checks"]["passed"], json!(true));
    assert_eq!(rev["checks"]["results"].as_array().unwrap().len(), 3);
    assert_eq!(rev["artifact"]["sections"][1]["heading"].as_str(), Some("Findings"));
    assert_eq!(rev["verdict"], Value::Null);
    assert_eq!(order_status(&p, &id, &t.c.rahul), "accepted");

    // With a contract, the team that did the work cannot close the order on its own.
    assert_eq!(p.post(&order_step(&id, "deliver"), &t.omar, json!({"summary": "Done"})).0, 409);
    assert_eq!(order_status(&p, &id, &t.c.rahul), "accepted");

    // Both teams read the same delivery; only what each may do differs.
    let (theirs, ours) = (read(&p, &id, &t.omar), read(&p, &id, &t.c.priya));
    assert_eq!(theirs["revisions"], ours["revisions"]);
    assert_eq!(theirs["summary"], ours["summary"]);
    assert_eq!(theirs["can"]["review"], json!(false));
    assert_eq!(ours["can"]["review"], json!(true));

    // The reviewer accepts, and that is what closes the order.
    let v = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&ours)));
    let d = &v["deliverable"];
    assert_eq!(d["status"].as_str(), Some("accepted"));
    assert_eq!(d["summary"]["accepted"], json!(true));
    assert_eq!(d["summary"]["verdict"].as_str(), Some("accepted"));
    assert_eq!(d["summary"]["orderStatus"].as_str(), Some("delivered"));
    assert_eq!(d["revisions"][0]["verdict"]["by"]["name"].as_str(), Some("priya"));
    assert_eq!(d["revisions"][0]["verdict"]["stoodIn"], json!(false));
    assert_eq!(actions(d), ["propose", "agree", "submit", "accept"]);
    assert_eq!(p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&ours)))["repeated"], json!(true));

    // The original order carries what was accepted, for both teams.
    for who in [&t.c.rahul, &t.omar] {
        let o = p.ok(p.get(&order(&id), who))["order"].clone();
        assert_eq!(o["status"].as_str(), Some("delivered"));
        assert!(o["result"]["summary"].as_str().unwrap().starts_with("Refund tickets, 1.4 (revision 1"));
        assert_eq!(o["result"]["links"], json!([{"label": "Refund ledger", "url": "https://docs.acme.test/ledger"}]));
        assert_eq!(o["result"]["deliveredBy"].as_str(), Some(t.omar_id.as_str()));
    }

    // Once accepted, neither the terms nor the delivery move again.
    let mut other = contract(&t.priya_id);
    other["checks"][0]["value"] = json!("Risks");
    assert_eq!(p.post(&step(&id, "propose"), &t.c.rahul, other).0, 409);
    assert_eq!(p.post(&step(&id, "submit"), &t.omar, titled("Refund tickets, 1.4 (final)")).0, 409);
    assert_eq!(p.ok(p.post(&step(&id, "submit"), &t.omar, delivery()))["repeated"], json!(true));
    assert_eq!(read(&p, &id, &t.c.rahul)["revisions"].as_array().unwrap().len(), 1);
}

#[test]
fn a_run_that_reports_success_with_a_required_source_missing_does_not_close_the_order() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);

    // The run says it succeeded; the delivery does not cite the refund ledger.
    let d = send(&p, &t, &id, without_ledger());
    assert_eq!(d["summary"]["ran"].as_str(), Some("succeeded"));
    assert_eq!(d["summary"]["checksPassed"], json!(false));
    assert_eq!(d["summary"]["accepted"], json!(false));
    assert_eq!(failed(&d["revisions"][0]), [SOURCE]);
    let miss = d["revisions"][0]["checks"]["results"].as_array().unwrap().iter().find(|c| c["name"] == json!(SOURCE)).unwrap();
    assert_eq!(miss["detail"].as_str(), Some("The evidence does not cite this source."));
    assert_eq!(order_status(&p, &id, &t.c.rahul), "accepted");

    // It cannot be accepted, by the reviewer or around them.
    let r = p.post(&step(&id, "accept"), &t.c.priya, binding(&d));
    assert_eq!(r.0, 409, "{}", r.1);
    assert_eq!(r.1["error"]["detail"]["failed"], json!([SOURCE]));
    assert_eq!(p.post(&order_step(&id, "deliver"), &t.omar, json!({"summary": "The run succeeded"})).0, 409);
    assert_eq!(order_status(&p, &id, &t.c.rahul), "accepted");
    assert_eq!(read(&p, &id, &t.c.rahul)["status"].as_str(), Some("submitted"));

    // Naming the source without linking or quoting anything from it is not citing it either.
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&d, &["Cite the refund ledger"])));
    let mut named = delivery();
    named["evidence"] = json!([{"source": "Refund ledger"}]);
    let d = send(&p, &t, &id, named);
    assert_eq!(failed(&d["revisions"][1]), [SOURCE]);
    assert_eq!(p.post(&step(&id, "accept"), &t.c.priya, binding(&d)).0, 409);

    // A run that says it failed is shown as that; what decides is still the delivery and the reviewer.
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&d, &["Quote the ledger"])));
    let mut honest = delivery();
    honest["run"] = json!({"id": "run-refunds-43", "status": "failed"});
    let d = send(&p, &t, &id, honest);
    assert_eq!(d["summary"]["ran"].as_str(), Some("failed"));
    assert_eq!(d["summary"]["checksPassed"], json!(true));
    let d = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&d)))["deliverable"].clone();
    assert_eq!(d["summary"]["accepted"], json!(true));
    assert_eq!(order_status(&p, &id, &t.c.rahul), "delivered");
}

#[test]
fn sending_the_same_delivery_twice_is_one_delivery() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);

    // The accountable person and a lead send the same delivery at the same moment.
    let url = step(&id, "submit");
    let (a, b) = std::thread::scope(|s| {
        let a = s.spawn(|| p.post(&url, &t.omar, delivery()));
        let b = s.spawn(|| p.post(&url, &t.sam, delivery()));
        (a.join().unwrap(), b.join().unwrap())
    });
    assert_eq!((a.0, b.0), (200, 200), "{} {}", a.1, b.1);
    let mut repeats = [a.1["repeated"].as_bool().unwrap(), b.1["repeated"].as_bool().unwrap()];
    repeats.sort_unstable();
    assert_eq!(repeats, [false, true], "exactly one of them made the delivery");

    // A retry later is the same delivery again, with its checks and binding unchanged.
    let first = read(&p, &id, &t.c.priya);
    let again = p.ok(p.post(&url, &t.omar, delivery()));
    assert_eq!(again["repeated"], json!(true));
    assert_eq!(again["deliverable"]["revisions"], first["revisions"]);
    assert_eq!(first["revisions"].as_array().unwrap().len(), 1);
    assert_eq!(first["summary"]["delivered"], json!(1));

    // Sent back, the same text cannot be sent again as if it were new.
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&first, &["Add the week 15 numbers"])));
    let r = p.post(&url, &t.omar, delivery());
    assert_eq!(r.0, 409, "{}", r.1);
    assert_eq!(read(&p, &id, &t.c.priya)["revisions"].as_array().unwrap().len(), 1);
    // Changed, it is the next revision.
    let d = send(&p, &t, &id, titled("Refund tickets, 1.4 (weeks 14-15)"));
    assert_eq!(d["summary"]["delivered"], json!(2));

    // One delivery was recorded per revision, not per request.
    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=100", t.c.w.org), &t.c.w.op));
    let sent = audit["audit"].as_array().unwrap().iter().filter(|a| a["action"] == json!("deliverable.submit")).count();
    assert_eq!(sent, 2);
}

#[test]
fn a_resubmission_keeps_what_was_sent_and_the_feedback_it_got() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);

    // A verdict other than acceptance needs its reasons.
    let d = send(&p, &t, &id, without_ledger());
    assert_eq!(p.post(&step(&id, "revise"), &t.c.priya, binding(&d)).0, 400);
    assert_eq!(p.post(&step(&id, "reject"), &t.c.priya, with_reasons(&d, &["  "])).0, 400);
    let d = p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&d, &["Cite the refund ledger", "Say which week"])))
        ["deliverable"]
        .clone();
    assert_eq!(d["status"].as_str(), Some("revision_requested"));
    assert_eq!(d["summary"]["verdict"].as_str(), Some("revision_requested"));
    assert_eq!(order_status(&p, &id, &t.c.rahul), "accepted");
    // The verdict stands: it is not given twice, or changed.
    assert_eq!(p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&d, &["Again"])))["repeated"], json!(true));
    assert_eq!(p.post(&step(&id, "reject"), &t.c.priya, with_reasons(&d, &["No"])).0, 409);
    let first = d["revisions"][0].clone();

    // The provider sends a corrected revision, which the reviewer turns down for a different reason.
    let d = send(&p, &t, &id, delivery());
    assert_eq!(d["status"].as_str(), Some("submitted"));
    let d = p.ok(p.post(&step(&id, "reject"), &t.c.priya, with_reasons(&d, &["The themes are not the ones we asked about"])))
        ["deliverable"]
        .clone();
    assert_eq!(d["status"].as_str(), Some("rejected"));
    assert_eq!(order_status(&p, &id, &t.c.rahul), "accepted", "a rejection does not close the order");

    // A third revision is accepted.
    let d = send(&p, &t, &id, titled("Refund tickets, 1.4 (by release theme)"));
    let d = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&d)))["deliverable"].clone();

    // Every revision is still there as it was sent, with the checks it got and what the reviewer said about it.
    let revs = d["revisions"].as_array().unwrap();
    assert_eq!(revs.len(), 3);
    assert_eq!(revs[0]["artifact"], first["artifact"]);
    assert_eq!(revs[0]["hash"], first["hash"]);
    assert_eq!(revs[0]["artifact"]["evidence"], json!([{"source": "Support macros", "quote": "Macro 12 covers refunds"}]));
    assert_eq!(failed(&revs[0]), [SOURCE]);
    assert_eq!(revs[0]["verdict"]["decision"].as_str(), Some("revision_requested"));
    assert_eq!(revs[0]["verdict"]["reasons"], json!(["Cite the refund ledger", "Say which week"]));
    assert_eq!(revs[0]["verdict"]["by"]["name"].as_str(), Some("priya"));
    assert_eq!(revs[1]["artifact"]["title"].as_str(), Some("Refund tickets, 1.4"));
    assert_eq!(revs[1]["verdict"]["decision"].as_str(), Some("rejected"));
    assert_eq!(revs[1]["verdict"]["reasons"], json!(["The themes are not the ones we asked about"]));
    assert_eq!(revs[2]["verdict"]["decision"].as_str(), Some("accepted"));
    assert_eq!(revs[2]["verdict"]["reasons"], json!([]));
    // Only the latest revision's checks speak for the delivery.
    assert_eq!(
        revs.iter().map(|r| r["checks"]["superseded"].as_bool().unwrap()).collect::<Vec<_>>(),
        [true, true, false]
    );
    assert_eq!(actions(&d), ["propose", "agree", "submit", "revise", "submit", "reject", "submit", "accept"]);
    // The provider reads the same trail.
    assert_eq!(read(&p, &id, &t.omar)["revisions"], d["revisions"]);
}

#[test]
fn checks_from_an_earlier_revision_or_earlier_terms_do_not_carry_over() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);

    // Revision 1 passes. The reviewer reads it, and while they do the provider sends a revision that does not.
    let one = send(&p, &t, &id, delivery());
    assert_eq!(one["summary"]["checksPassed"], json!(true));
    assert_eq!(p.post(&step(&id, "accept"), &t.c.priya, json!({})).0, 400, "a verdict has to say what it is about");
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&one, &["Add the checklist date"])));
    let mut unticked = titled("Refund tickets, 1.4 (dated)");
    unticked["checklist"] = json!([{"item": "Wording checked with Legal", "done": false}]);
    let two = send(&p, &t, &id, unticked);
    assert_ne!(binding(&one), binding(&two));

    // Revision 1's passing checks do not accept revision 2: the stale decision is refused and told what is current.
    let r = p.post(&step(&id, "accept"), &t.c.priya, binding(&one));
    assert_eq!(r.0, 409, "{}", r.1);
    assert_eq!(r.1["error"]["detail"]["revision"], json!(2));
    assert_eq!(json!({"binding": r.1["error"]["detail"]["binding"]}), binding(&two));
    // Revision 2 was checked on its own, and fails on its own.
    assert_eq!(failed(&two["revisions"][1]), [CHECKLIST]);
    assert_eq!(two["revisions"][0]["checks"]["superseded"], json!(true));
    assert_eq!(p.post(&step(&id, "accept"), &t.c.priya, binding(&two)).0, 409);
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&two, &["Tick the Legal check once it is done"])));

    // Revision 3 passes the agreed terms. Before it is decided, the requester changes the terms.
    let three = send(&p, &t, &id, titled("Refund tickets, 1.4 (dated, checked)"));
    assert_eq!(three["summary"]["checksPassed"], json!(true));
    let mut wider = contract(&t.priya_id);
    wider["checks"].as_array_mut().unwrap().push(json!({"name": "Has a risks section", "kind": "section", "value": "Risks"}));
    let v = p.ok(p.post(&step(&id, "propose"), &t.c.rahul, wider.clone()));
    let d = &v["deliverable"];
    assert_eq!(d["status"].as_str(), Some("proposed"));
    assert_eq!(d["contract"]["version"], json!(2));
    assert_eq!(d["contract"]["agreed"], Value::Null);
    assert_eq!(d["revisions"][2]["checks"]["superseded"], json!(true));
    assert_eq!(d["summary"]["checksPassed"], json!(false), "passing the old terms says nothing about the new ones");
    assert_eq!(read(&p, &id, &t.c.priya)["can"]["review"], json!(false));

    // Unagreed terms decide nothing, and nothing can be delivered against them.
    let r = p.post(&step(&id, "accept"), &t.c.priya, binding(&three));
    assert_eq!(r.0, 409, "{}", r.1);
    assert!(r.1["error"]["message"].as_str().unwrap().contains("contract changed"));
    assert_eq!(p.post(&step(&id, "submit"), &t.omar, titled("Refund tickets, 1.4 (v2)")).0, 409);
    assert_eq!(p.post(&step(&id, "agree"), &t.omar, json!({"version": 1})).0, 409, "the version they read is gone");
    p.ok(p.post(&step(&id, "agree"), &t.omar, json!({"version": 2})));

    // Agreed again: revision 3 was still checked under version 1, so it still cannot be accepted.
    assert_eq!(p.post(&step(&id, "accept"), &t.c.priya, binding(&three)).0, 409);
    assert_eq!(order_status(&p, &id, &t.c.rahul), "accepted");

    // The same text sent again is a new revision now, because it has to be checked against the new terms.
    let v = p.ok(p.post(&step(&id, "submit"), &t.omar, titled("Refund tickets, 1.4 (dated, checked)")));
    assert_eq!(v["repeated"], json!(false));
    let four = v["deliverable"].clone();
    let rev = &four["revisions"][3];
    assert_eq!(rev["hash"], four["revisions"][2]["hash"]);
    assert_eq!(rev["contractVersion"], json!(2));
    assert_eq!(rev["checks"]["results"].as_array().unwrap().len(), 4);
    assert_eq!(failed(rev), ["Has a risks section"]);
    assert_ne!(binding(&four), binding(&three));
    assert_eq!(p.post(&step(&id, "accept"), &t.c.priya, binding(&three)).0, 409);
    assert_eq!(p.post(&step(&id, "accept"), &t.c.priya, binding(&four)).0, 409);
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&four, &["Add the risks"])));

    // With the section the new terms ask for, it passes and is accepted.
    let mut full = titled("Refund tickets, 1.4 (dated, checked)");
    full["sections"].as_array_mut().unwrap().push(json!({"heading": "Risks", "body": "Wording may change again in 1.5."}));
    let five = send(&p, &t, &id, full);
    assert_eq!(five["summary"]["checksPassed"], json!(true));
    let done = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&five)))["deliverable"].clone();
    assert_eq!(done["summary"]["accepted"], json!(true));
    assert_eq!(done["revisions"].as_array().unwrap().len(), 5);
    assert_eq!(order_status(&p, &id, &t.c.rahul), "delivered");
}

#[test]
fn only_the_right_people_settle_terms_deliver_and_decide() {
    let p = start();
    let t = teams(&p);
    let id = submit_order(&p, &t);
    p.ok(p.post(&order_step(&id, "accept"), &t.sam, json!({"owner": t.omar_id})));

    // Someone on neither team is told the order does not exist, whatever they try.
    assert_eq!(p.get(&dlv(&id), &t.nadia).0, 404);
    assert_eq!(p.post(&step(&id, "propose"), &t.nadia, contract(&t.priya_id)).0, 404);
    assert_eq!(p.get(&dlv("wo_nope"), &t.c.rahul).0, 404);

    // Terms are set by the requester, the accountable person or a lead, not by anyone who can see the order.
    assert_eq!(p.post(&step(&id, "propose"), &t.c.lena, contract(&t.priya_id)).0, 403, "a guest of the asking team");
    assert_eq!(p.post(&step(&id, "propose"), &t.c.outsider, contract(&t.priya_id)).0, 403, "a member of Support");

    // The terms have to be usable: a known output type, named checks, a reviewer who works in the asking team.
    let bad = |patch: &dyn Fn(&mut Value)| {
        let mut body = contract(&t.priya_id);
        patch(&mut body);
        p.post(&step(&id, "propose"), &t.c.rahul, body).0
    };
    assert_eq!(bad(&|b| b["outputType"] = json!("slides")), 400);
    assert_eq!(bad(&|b| b["checks"] = json!([])), 400);
    assert_eq!(bad(&|b| b["checks"][1]["name"] = json!(SECTION.to_uppercase())), 400, "two checks with one name");
    assert_eq!(bad(&|b| b["checks"][0]["value"] = json!("sk-proj-AbCd1234EfGh5678IjKl9012")), 400);
    assert_eq!(bad(&|b| b["reviewer"] = json!(t.omar_id)), 400, "a reviewer from the providing team");
    assert_eq!(bad(&|b| b["reviewer"] = json!("u_nope")), 400);
    assert_eq!(bad(&|b| b["reviewer"] = json!("")), 400);
    assert_eq!(p.ok(p.get(&dlv(&id), &t.c.rahul))["deliverable"], Value::Null, "nothing was stored by a refusal");

    // The provider may propose too; then it is the asking team that agrees.
    let v = p.ok(p.post(&step(&id, "propose"), &t.omar, contract(&t.c.rahul_id)));
    assert_eq!(v["deliverable"]["contract"]["proposedSide"].as_str(), Some("producing"));
    assert_eq!(p.post(&step(&id, "agree"), &t.sam, json!({"version": 1})).0, 403, "the proposing team's own lead");
    assert_eq!(p.post(&step(&id, "agree"), &t.c.lena, json!({"version": 1})).0, 403);
    // Until it is agreed, a proposal binds nobody: delivery against it is refused.
    assert_eq!(p.post(&step(&id, "submit"), &t.omar, delivery()).0, 409);
    p.ok(p.post(&step(&id, "agree"), &t.c.rahul, json!({"version": 1})));

    // Only the accountable person or a lead of the providing team delivers.
    assert_eq!(p.post(&step(&id, "submit"), &t.c.outsider, delivery()).0, 403);
    assert_eq!(p.post(&step(&id, "submit"), &t.c.rahul, delivery()).0, 403);
    assert_eq!(p.post(&step(&id, "submit"), &t.nadia, delivery()).0, 404);
    let d = send(&p, &t, &id, delivery());

    // Only the reviewer decides, while they still work in the asking team.
    for who in [&t.c.priya, &t.omar, &t.sam, &t.c.lena] {
        assert_eq!(p.post(&step(&id, "accept"), who, binding(&d)).0, 403);
        assert_eq!(p.post(&step(&id, "reject"), who, with_reasons(&d, &["No"])).0, 403);
    }
    assert_eq!(p.post(&step(&id, "accept"), &t.nadia, binding(&d)).0, 404);
    assert_eq!(read(&p, &id, &t.c.priya)["can"]["review"], json!(false));
    assert_eq!(read(&p, &id, &t.c.rahul)["can"]["review"], json!(true));

    // The reviewer leaves Engineering: they lose the order with the team, and a lead of the team decides instead.
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", t.c.w.eng, t.c.rahul_id), &t.c.w.op));
    assert_eq!(p.post(&step(&id, "accept"), &t.c.rahul, binding(&d)).0, 404);
    assert_eq!(p.post(&step(&id, "accept"), &t.sam, binding(&d)).0, 403, "a lead of the other team does not stand in");
    let done = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&d)))["deliverable"].clone();
    assert_eq!(done["revisions"][0]["verdict"]["by"]["name"].as_str(), Some("priya"));
    assert_eq!(done["revisions"][0]["verdict"]["stoodIn"], json!(true));
    assert_eq!(order_status(&p, &id, &t.c.priya), "delivered");
}

#[test]
fn nobody_reviews_a_delivery_they_sent() {
    let p = start();
    let t = teams(&p);
    // Sam leads Support and also works in Engineering, and Engineering named sam as the reviewer.
    p.ok(p.post(&format!("/workspaces/{}/members", t.c.w.eng), &t.c.w.op, json!({"userId": t.sam_id, "role": "member"})));
    let id = agreed_with(&p, &t, &t.sam_id);

    let d = p.ok(p.post(&step(&id, "submit"), &t.sam, delivery()))["deliverable"].clone();
    assert_eq!(read(&p, &id, &t.sam)["can"]["review"], json!(false));
    let r = p.post(&step(&id, "accept"), &t.sam, binding(&d));
    assert_eq!(r.0, 403, "{}", r.1);
    assert_eq!(order_status(&p, &id, &t.c.rahul), "accepted");

    // A revision somebody else sent is theirs to decide.
    p.ok(p.post(&step(&id, "submit"), &t.omar, titled("Refund tickets, 1.4 (sent by omar)")));
    let d = read(&p, &id, &t.sam);
    assert_eq!(d["can"]["review"], json!(true));
    p.ok(p.post(&step(&id, "accept"), &t.sam, binding(&d)));
    assert_eq!(order_status(&p, &id, &t.c.rahul), "delivered");
}

#[test]
fn a_delivery_is_refused_whole_when_it_is_malformed_or_carries_a_secret() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);

    let bad = |patch: &dyn Fn(&mut Value)| {
        let mut body = delivery();
        patch(&mut body);
        p.post(&step(&id, "submit"), &t.omar, body).0
    };
    assert_eq!(bad(&|b| b["title"] = json!(" ")), 400);
    assert_eq!(bad(&|b| b["sections"] = json!([])), 400);
    assert_eq!(bad(&|b| b["sections"][1]["heading"] = json!("summary")), 400, "two sections with one heading");
    assert_eq!(bad(&|b| b["evidence"][0]["url"] = json!("file:///etc/passwd")), 400);
    assert_eq!(bad(&|b| b["checklist"] = json!([{"item": "A", "done": true}, {"item": "a"}])), 400);
    assert_eq!(bad(&|b| b["run"] = json!({"id": "two words", "status": "succeeded"})), 400);
    // What crosses to the other team is kept as sent, so a credential is refused rather than rewritten.
    let secret = "sk-proj-AbCd1234EfGh5678IjKl9012";
    assert_eq!(bad(&|b| b["sections"][0]["body"] = json!(format!("Use {secret} to rerun"))), 400);
    assert_eq!(bad(&|b| b["evidence"][1]["quote"] = json!(format!("token {secret}"))), 400);
    let d = read(&p, &id, &t.c.priya);
    assert_eq!(d["revisions"], json!([]));
    assert_eq!(d["summary"]["ran"].as_str(), Some("not_reported"));
    assert_eq!(d["summary"]["delivered"], Value::Null);

    // A delivery need not come from a run at all, and an empty section is kept for the checks to judge.
    let mut by_hand = delivery();
    by_hand.as_object_mut().unwrap().remove("run");
    by_hand["sections"][1]["body"] = json!("");
    let d = send(&p, &t, &id, by_hand);
    assert_eq!(d["summary"]["ran"].as_str(), Some("not_reported"));
    assert_eq!(d["revisions"][0]["run"], Value::Null);
    assert_eq!(failed(&d["revisions"][0]), [SECTION]);
    // A reason is held to the same rule as the delivery.
    assert_eq!(p.post(&step(&id, "reject"), &t.c.priya, with_reasons(&d, &[&format!("Remove {secret}")])).0, 400);
    assert_eq!(p.post(&step(&id, "shred"), &t.c.priya, binding(&d)).0, 404);
}

#[test]
fn an_order_without_agreed_terms_is_delivered_as_before() {
    let p = start();
    let t = teams(&p);

    // No contract at all: the plain delivery of a work order is unchanged.
    let id = submit_order(&p, &t);
    p.ok(p.post(&order_step(&id, "accept"), &t.sam, json!({"owner": t.omar_id})));
    assert_eq!(p.post(&step(&id, "submit"), &t.omar, delivery()).0, 409, "nothing to deliver against");
    p.ok(p.post(&order_step(&id, "deliver"), &t.omar, json!({"summary": "Done"})));
    assert_eq!(order_status(&p, &id, &t.c.rahul), "delivered");
    assert_eq!(p.post(&step(&id, "propose"), &t.c.rahul, contract(&t.priya_id)).0, 409, "too late for terms");

    // Terms the other team never agreed to do not hold the order either.
    let id = submit_order(&p, &t);
    p.ok(p.post(&order_step(&id, "accept"), &t.sam, json!({"owner": t.omar_id})));
    p.ok(p.post(&step(&id, "propose"), &t.c.rahul, contract(&t.priya_id)));
    p.ok(p.post(&order_step(&id, "deliver"), &t.omar, json!({"summary": "Done"})));
    let d = read(&p, &id, &t.c.rahul);
    assert_eq!(d["status"].as_str(), Some("proposed"));
    assert_eq!(d["summary"]["accepted"], json!(false));
    assert_eq!(d["summary"]["orderStatus"].as_str(), Some("delivered"));
    assert_eq!(p.post(&step(&id, "agree"), &t.omar, json!({"version": 1})).0, 409);
}

#[test]
fn an_order_that_closes_takes_its_terms_with_it() {
    let p = start();
    let t = teams(&p);

    // Terms were agreed before Support accepted the order; then the requester withdraws it.
    let id = submit_order(&p, &t);
    p.ok(p.post(&step(&id, "propose"), &t.c.rahul, contract(&t.priya_id)));
    p.ok(p.post(&step(&id, "agree"), &t.tara, json!({"version": 1})));
    p.ok(p.post(&order_step(&id, "withdraw"), &t.c.rahul, json!({"note": "Release slipped"})));
    assert_eq!(p.post(&step(&id, "submit"), &t.sam, delivery()).0, 409);
    let mut other = contract(&t.priya_id);
    other["checks"][0]["value"] = json!("Risks");
    assert_eq!(p.post(&step(&id, "propose"), &t.c.rahul, other).0, 409);

    // Both teams still see what was agreed and that nothing was delivered or accepted.
    for who in [&t.c.priya, &t.sam] {
        let d = read(&p, &id, who);
        assert_eq!(d["status"].as_str(), Some("agreed"));
        assert_eq!(d["summary"]["delivered"], Value::Null);
        assert_eq!(d["summary"]["accepted"], json!(false));
        assert_eq!(d["summary"]["orderStatus"].as_str(), Some("withdrawn"));
        assert_eq!(d["can"], json!({"propose": false, "agree": false, "submit": false, "review": false}));
    }

    // Declined is the same: terms proposed on an order Support turns down go nowhere.
    let id = submit_order(&p, &t);
    p.ok(p.post(&step(&id, "propose"), &t.c.rahul, contract(&t.priya_id)));
    p.ok(p.post(&order_step(&id, "decline"), &t.sam, json!({"note": "No capacity"})));
    assert_eq!(p.post(&step(&id, "agree"), &t.tara, json!({"version": 1})).0, 409);
    assert_eq!(read(&p, &id, &t.c.rahul)["summary"]["orderStatus"].as_str(), Some("declined"));
}

#[test]
fn every_step_is_recorded_for_the_organization_without_the_text() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);
    let d = send(&p, &t, &id, without_ledger());
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&d, &["Cite the refund ledger"])));
    let d = send(&p, &t, &id, delivery());
    // Retries and refusals leave no record of their own.
    p.ok(p.post(&step(&id, "submit"), &t.omar, delivery()));
    assert_eq!(p.post(&step(&id, "accept"), &t.omar, binding(&d)).0, 403);
    let d = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&d)))["deliverable"].clone();

    let audit = p.ok(p.get(&format!("/orgs/{}/audit?limit=100", t.c.w.org), &t.c.w.op));
    let rows: Vec<&Value> = audit["audit"].as_array().unwrap().iter().filter(|a| a["targetKind"] == json!("deliverable")).collect();
    let mut seen: Vec<&str> = rows.iter().map(|a| a["action"].as_str().unwrap()).collect();
    seen.sort_unstable();
    assert_eq!(
        seen,
        ["deliverable.accept", "deliverable.agree", "deliverable.propose", "deliverable.revise", "deliverable.submit", "deliverable.submit"]
    );
    assert!(rows.iter().all(|a| a["targetId"] == d["id"]));
    let first = rows.iter().find(|a| a["action"] == json!("deliverable.submit") && a["detail"]["revision"] == json!(1)).unwrap();
    assert_eq!(first["detail"]["hash"], d["revisions"][0]["hash"]);
    assert_eq!(first["detail"]["checksFailed"], json!([SOURCE]));
    assert_eq!(first["detail"]["runReported"].as_str(), Some("succeeded"));
    // The log names revisions by hash; the report and the feedback stay with the two teams.
    let text = serde_json::to_string(&rows).unwrap();
    assert!(!text.contains("Forty tickets") && !text.contains("Cite the refund ledger"), "{text}");
}
