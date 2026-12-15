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

#[test]
fn shared_order_timeline_distinguishes_a_reported_run_from_an_accepted_delivery() {
    let d = tempfile::tempdir().unwrap();
    let p = start_at(d.path(), false, vec![]);
    let t = teams(&p);
    let id = agreed(&p, &t);
    let history = format!("/work-orders/{id}/timeline");
    assert_eq!(p.get(&history, &t.nadia).0, 404);
    assert_eq!(p.get("/work-orders/unknown-id/timeline", &t.nadia).0, 404);
    let mut without_report = delivery();
    without_report.as_object_mut().unwrap().remove("run");
    let first = send(&p, &t, &id, without_report);
    let before = p.ok(p.get(&history, &t.c.rahul));
    let rows = before["events"].as_array().unwrap();
    let unclear = rows.iter().find(|e| e["step"] == "run_outcome").unwrap();
    assert_eq!(unclear["certainty"], "unknown");
    assert_eq!(unclear["actor"], Value::Null);
    let prior_id = unclear["id"].clone();

    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&first, &["PRIVATE-REVIEW-NOTE"])));
    let second = send(&p, &t, &id, titled("PRIVATE-ARTIFACT-TITLE"));
    p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&second)));

    let report = p.ok(p.get(&history, &t.omar));
    assert_eq!(report, p.ok(p.get(&history, &t.c.rahul)), "both allowed teams see the same metadata");
    assert_eq!(report["coverage"]["agentExecution"], "not_observed_by_portal");
    let events = report["events"].as_array().unwrap();
    assert!(events.iter().any(|e| e["id"] == prior_id && e["certainty"] == "unknown"));
    assert!(events.windows(2).all(|pair| pair[0]["at"].as_i64() <= pair[1]["at"].as_i64()));
    let reported = events.iter().find(|e| e["step"] == "run_outcome" && e["revision"] == 2).unwrap();
    assert_eq!(reported["state"], "succeeded");
    assert_eq!(reported["certainty"], "reported");
    let reviewed = events.iter().find(|e| e["step"] == "delivery_reviewed" && e["revision"] == 2).unwrap();
    assert_eq!(reviewed["state"], "accepted");
    assert_eq!(reviewed["certainty"], "recorded");
    assert_eq!(reviewed["actor"]["id"], t.priya_id);
    let wire = report.to_string();
    for text in ["PRIVATE-REVIEW-NOTE", "PRIVATE-ARTIFACT-TITLE", "Double charges lead", "run-refunds-41", "docs.acme.test"] {
        assert!(!wire.contains(text), "unexpected timeline detail: {text}");
    }
    drop(p);
    let p = start_at(d.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&history, &t.c.rahul)), report);
}

/// Runs the read-only Portal history screen against real work orders in a disposable Portal.
#[test]
#[ignore = "requires Corepack and Portal JS dependencies"]
fn rendered_work_order_timeline() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);
    let mut unknown = delivery();
    unknown.as_object_mut().unwrap().remove("run");
    let first = send(&p, &t, &id, unknown);
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&first, &["Fixture revision"])));
    let second = send(&p, &t, &id, titled("Second fixture delivery"));
    p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&second)));
    if std::env::var_os("MINI_P3428_WIRE_MODE").is_some() {
        let w = &t.c.w;
        let (inherited, inherited_id) = p.join(&w.op, &w.org, "shift-wire-org-admin@acme.test", "admin", &[]);
        let decoy = agreed(&p, &t);
        send(&p, &t, &decoy, titled("Second fixture delivery"));
        assert_ne!(decoy, id);
        let exact = |order| format!("/work-orders/{order}/deliverable/revisions/2");
        let revision = p.ok(p.get(&exact(&id), &w.op))["revision"].clone();
        let submitted_at = revision["submittedAt"].as_i64().unwrap();
        let reviewed_at = revision["verdict"]["at"].as_i64().unwrap();
        assert_eq!(revision["verdict"]["decision"], "accepted");
        let snapshot = || {
            let sessions = [&t.sam, &t.c.priya, &inherited].map(|token| mini_portal::service::hash_token(token));
            let auth = p.rt.block_on(p.portal.as_ref().unwrap().state().store.read(move |tx| {
                sessions.into_iter().map(|hash| {
                    let record = tx.token_by_hash(&hash)?.unwrap();
                    Ok((record.last_used_at, record.expires_at))
                }).collect::<mini_contract::MiniResult<Vec<_>>>()
            })).unwrap();
            (p.ok(p.get(&format!("/work-orders/{id}"), &w.op)),
                p.ok(p.get(&format!("/work-orders/{decoy}"), &w.op)),
                p.ok(p.get(&dlv(&id), &w.op)), p.ok(p.get(&dlv(&decoy), &w.op)),
                p.ok(p.get(&format!("/work-orders/{id}/timeline"), &w.op)),
                p.ok(p.get(&format!("/orgs/{}/audit?limit=500", w.org), &w.op)), auth)
        };
        let before = snapshot();
        let status = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","--maxWorkers=2","--reporter=verbose",
                "src/work-order-history.test.ts","-t","reads the real producer shift milestone preview"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("COREPACK_ENABLE_NETWORK", "0")
            .env("MINI_P3428_PORTAL", &p.base).env("MINI_P3428_ORG", &w.org)
            .env("MINI_P3428_FROM", &w.eng).env("MINI_P3428_TO", &w.support)
            .env("MINI_P3428_ORDER", &id).env("MINI_P3428_DECOY", &decoy)
            .env("MINI_P3428_PRODUCER", &t.sam).env("MINI_P3428_PRODUCER_ID", &t.sam_id)
            .env("MINI_P3428_REQUESTER", &t.c.priya).env("MINI_P3428_REQUESTER_ID", &t.priya_id)
            .env("MINI_P3428_INHERITED", &inherited).env("MINI_P3428_INHERITED_ID", &inherited_id)
            .env("MINI_P3428_SUBMITTED_AT", submitted_at.to_string())
            .env("MINI_P3428_REVIEWED_AT", reviewed_at.to_string())
            .status().unwrap();
        assert!(status.success());
        assert_eq!(snapshot(), before, "the shift preview changed a work order, delivery, audit or session");
        return;
    }
    let release = p.ok(p.post(&format!("/work-orders/{id}/releases"), &t.omar, json!({
        "title":"Not for the timeline", "content":"PRIVATE-RELEASE-TEXT", "destination":t.c.w.project,
    })))["release"].clone();
    let release_id = release["id"].as_str().unwrap();
    let request = |action: &str| format!("/boundary-releases/{release_id}/{action}");
    p.ok(p.post(&request("approve"), &t.sam, json!({"binding":release["binding"]})));
    let revised = p.ok(p.post(&request("revise"), &t.omar, json!({"content":"PRIVATE-NEXT-RELEASE-TEXT"})))["release"].clone();
    for lead in [&t.sam, &t.c.priya] {
        p.ok(p.post(&request("approve"), lead, json!({"binding":revised["binding"]})));
    }
    p.ok(p.post(&request("publish"), &t.sam, json!({"binding":revised["binding"]})));
    assert_eq!(p.get(&format!("/work-orders/{id}/timeline"), &t.nadia).0, 404);
    if std::env::var_os("MINI_P100_TIMELINE").is_some() {
        let route = format!("/work-orders/{id}/verification-checkpoints");
        let exact = binding(&second)["binding"].clone();
        let checkpoint = p.ok(p.post(&route,&t.omar,json!({"binding":exact,"requestId":"PRIVATE-REQUEST-KEY","outcome":"failed"})));
        let identity = checkpoint["checkpoint"]["id"].as_str().unwrap();
        p.ok(p.post(&format!("{route}/{identity}/approve"),&t.c.priya,json!({"binding":exact})));
        p.ok(p.post(&route,&t.omar,json!({"binding":exact,"requestId":"PRIVATE-PENDING-KEY","outcome":"unconfirmed"})));
    }
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/work-order-history.test.ts", "-t", "real Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P63_PORTAL", &p.base)
        .env("MINI_P63_REQUESTER", &t.c.rahul)
        .env("MINI_P63_PROVIDER", &t.omar)
        .env("MINI_P63_OUTSIDER", &t.nadia)
        .env("MINI_P63_FROM", &t.c.w.eng)
        .env("MINI_P63_TO", &t.c.w.support)
        .env("MINI_P63_ORDER", &id)
        .env("MINI_P100_REVIEWER", &t.c.priya)
        .env("MINI_P100_REVIEWER_ID", &t.priya_id)
        .env("MINI_P100_PROVIDER_ID", &t.omar_id)
        .env("MINI_P100_PRIOR_BINDING", binding(&first)["binding"].as_str().unwrap())
        .status().unwrap();
    assert!(status.success());
}

/// Uses pinned first-party Portal assets and real app KV in two restarted disposable Mini profiles.
#[test]
#[ignore = "requires offline Portal app dependencies and a pinned provider-disabled Mini fixture"]
fn rendered_verification_after_private_host_restarts() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);
    let first = send(&p, &t, &id, without_ledger());
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&first, &["Fixture revision"])));
    let second = send(&p, &t, &id, delivery());
    p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&second)));
    let root = std::env::current_dir().unwrap().join("../..");
    assert!(root.join("pnpm-workspace.yaml").is_file(), "expected repository root above the crate");
    let status = std::process::Command::new("corepack")
        .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/work-order-history.test.ts", "-t", "both private Mini hosts restart"])
        .current_dir(root)
        .env("MINI_P100_PACKAGED", "1")
        .env("MINI_P63_PORTAL", &p.base)
        .env("MINI_P63_FROM", &t.c.w.eng)
        .env("MINI_P63_TO", &t.c.w.support)
        .env("MINI_P63_ORDER", &id)
        .env("MINI_P100_ORG", &t.c.w.org)
        .env("MINI_P100_REVIEWER_ID", &t.priya_id)
        .env("MINI_P100_PROVIDER_ID", &t.omar_id)
        .status().unwrap();
    assert!(status.success());
}

#[test]
fn named_reviewer_compares_two_frozen_recommendations_without_changing_either() {
    recommendation_comparison(false);
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_recommendation_comparison() {
    recommendation_comparison(true);
}

fn recommendation_comparison(render: bool) {
    let data = tempfile::tempdir().unwrap();
    let p = start_at(data.path(), false, vec![]);
    let t = teams(&p);
    let first = agreed(&p, &t);
    let right_ws = p.ok(p.post(&format!("/orgs/{}/workspaces", t.c.w.org), &t.c.w.op, json!({"name":"Research"})))
        ["workspace"]["id"].as_str().unwrap().to_string();
    let (second_lead, second_lead_id) = p.join(&t.c.w.op, &t.c.w.org, "research@acme.test", "member", &[&right_ws]);
    p.ok(p.post(&format!("/workspaces/{right_ws}/members"), &t.c.w.op, json!({"userId":second_lead_id,"role":"admin"})));
    let second = p.ok(p.post(&format!("/workspaces/{}/work-orders", t.c.w.eng), &t.c.rahul, json!({
        "to":right_ws,"objective":"Summarise refund tickets for 1.4","acceptance":"See the contract"
    })))["order"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&order_step(&second,"accept"), &second_lead, json!({"owner":second_lead_id})));
    p.ok(p.post(&step(&second,"propose"), &t.c.rahul, contract(&t.priya_id)));
    p.ok(p.post(&step(&second,"agree"), &second_lead, json!({"version":1})));

    let source_secret = "Synthetic supporting source, never returned by availability";
    let snapshot = p.ok(p.post(&format!("/orgs/{}/snapshots", t.c.w.org), &t.c.rahul, json!({
        "title":"Private fixture source","kind":"note","content":source_secret,"workspaceId":t.c.w.eng,
    })))["snapshot"]["id"].as_str().unwrap().to_owned();
    let lend = |order: &str, reader: &str, run: &str| {
        let id = p.ok(p.post(&format!("/work-orders/{order}/evidence-grants"), &t.c.rahul, json!({
            "snapshotId":snapshot,"runId":run,"shareBack":true,
        })))["grant"]["id"].as_str().unwrap().to_owned();
        p.ok(p.post(&format!("/evidence-grants/{id}/read"), reader, json!({"runId":run})));
        id
    };
    let left_grant = lend(&first, &t.omar, "run-refunds-41");
    let right_grant = lend(&second, &second_lead, "run-refunds-41");
    let mut initial = delivery();
    initial["evidenceGrantIds"] = json!([left_grant]);
    let original = send(&p, &t, &first, initial);
    let mut competing = delivery();
    competing["evidenceGrantIds"] = json!([right_grant]);
    competing["sections"][1]["body"] = json!("Wording confusion leads; double charges are second.");
    competing["sections"].as_array_mut().unwrap().push(json!({"heading":"Unanswered questions","body":"Does this hold next week?"}));
    let alternate = p.ok(p.post(&step(&second,"submit"), &second_lead, competing))["deliverable"].clone();
    let route = format!("/work-orders/{first}/recommendation-comparison?otherOrder={second}&leftRevision=1&rightRevision=1");
    let report = p.ok(p.get(&route, &t.c.priya))["comparison"].clone();
    let preview_route = route.replace("recommendation-comparison?", "recommendation-comparison/summary-preview?");
    assert_eq!(p.get(&preview_route, &t.c.priya).0, 409, "no summary before a recorded decision");
    assert_eq!(report["left"]["isCurrent"], true);
    assert_eq!(report["right"]["evidenceCount"], 2);
    assert_eq!(report["evidenceStatus"], "not_rechecked");
    assert_eq!(report["sections"][0]["relation"], "same_text");
    assert_eq!(report["sections"][1]["relation"], "different_text");
    assert_eq!(report["sections"][2]["relation"], "right_only");
    assert!(report["sections"][1]["right"].as_str().unwrap().starts_with("Wording confusion"));
    assert!(!report.to_string().contains("https://docs.acme.test/ledger"));
    assert!(!report.to_string().contains("42 refunds in week 14"));
    assert!(!report.to_string().contains("run-refunds-41"));
    let evidence = route.replace("recommendation-comparison?", "recommendation-comparison/evidence?");
    let side = |id: &str, revision: u32, status: &str| json!({"workOrderId":id,"revision":revision,"status":status});
    let evidence_before = p.ok(p.get(&evidence, &t.c.priya));
    assert_eq!(evidence_before, json!({"binding":report["binding"],"left":side(&first,1,"grant_scoped"),"right":side(&second,1,"grant_scoped")}));
    for denied in [&t.omar, &second_lead, &t.c.rahul] {
        assert_eq!(p.get(&evidence, denied).0, 404);
    }
    let response = p.agent.get(format!("{}{}", p.base, evidence)).header("Authorization", format!("Bearer {}", t.c.priya)).call().unwrap();
    assert_eq!(response.headers().get("Cache-Control").unwrap(), "no-store");
    assert_eq!(p.ok(p.get(&route, &t.c.priya))["comparison"], report);
    p.ok(p.post(&format!("/evidence-grants/{left_grant}/revoke"), &t.c.rahul, json!({"reason":"Withdraw the left grant"})));
    let after_withdrawal = p.ok(p.get(&evidence, &t.c.priya));
    assert_eq!(after_withdrawal, json!({"binding":report["binding"],"left":side(&first,1,"unavailable"),"right":side(&second,1,"grant_scoped")}));
    for hidden in [&left_grant, &right_grant, &snapshot, source_secret, "run-refunds-41", "recordedReads"] {
        assert!(!after_withdrawal.to_string().contains(hidden));
    }
    assert_eq!(p.ok(p.get(&route, &t.c.priya))["comparison"], report, "checking availability never changes a report or decision");

    assert_eq!(p.get(&route, &t.omar).0, 404, "provider on only one order cannot compare");
    assert_eq!(p.get(&route, &t.c.rahul).0, 404, "requester is not the named reviewer");
    assert_eq!(p.get(&route.replace("rightRevision=1","rightRevision=2"), &t.c.priya).0, 404);
    assert_eq!(p.get(&route.replace(&second,&first), &t.c.priya).0, 404, "one submission cannot fill both sides");
    assert_eq!(read(&p, &first, &t.c.priya)["history"], original["history"]);
    assert_eq!(read(&p, &second, &t.c.priya)["history"], alternate["history"]);
    let decide_route = format!("/work-orders/{first}/recommendation-comparison");
    let mut decision = json!({
        "otherOrder":second,"leftRevision":1,"rightRevision":1,
        "binding":report["binding"],"choice":"combine","reason":"Both teams identified a distinct cause."
    });
    assert_eq!(p.post(&decide_route, &t.omar, decision.clone()).0, 404);
    assert_eq!(p.post(&decide_route, &t.c.rahul, decision.clone()).0, 404);
    assert!(report["comparisonDecision"].is_null());
    let saved = p.ok(p.post(&decide_route, &t.c.priya, decision.clone()));
    assert_eq!(saved["repeated"], false);
    assert_eq!(saved["decision"]["outcome"]["kind"], "combine");
    assert_eq!(saved["decision"]["reviewerId"], t.priya_id);
    assert_eq!(p.ok(p.get(&route, &t.c.priya))["comparison"]["comparisonDecision"], saved["decision"]);
    let early_preview = p.ok(p.get(&preview_route, &t.c.priya));
    let early_key = early_preview["previewKey"].clone();
    let left_preview = early_preview["summaryPreview"].clone();
    let right_preview_route = format!("/work-orders/{second}/recommendation-comparison/summary-preview?otherOrder={first}&leftRevision=1&rightRevision=1");
    let right_preview = p.ok(p.get(&right_preview_route, &t.c.priya))["summaryPreview"].clone();
    assert_eq!(left_preview, json!({"workOrderId":first,"revision":1,"outcome":"combine","state":"preview_only"}));
    assert_eq!(right_preview, json!({"workOrderId":second,"revision":1,"outcome":"combine","state":"preview_only"}));
    assert_eq!(p.get(&preview_route, &t.omar).0, 404, "the provider does not gain access to the joint decision");
    assert_eq!(p.get(&right_preview_route, &second_lead).0, 404);
    assert_eq!(p.get(&preview_route, &t.c.rahul).0, 404, "not the named reviewer");
    let retry = p.ok(p.post(&decide_route, &t.c.priya, decision.clone()));
    assert_eq!(retry["repeated"], true);
    assert_eq!(retry["decision"], saved["decision"]);
    let mut reverse = decision.clone();
    reverse["otherOrder"] = json!(first);
    let reverse_route = format!("/work-orders/{second}/recommendation-comparison");
    assert_eq!(p.ok(p.post(&reverse_route, &t.c.priya, reverse))["decision"], saved["decision"]);
    let mut changed = decision.clone();
    changed["choice"] = json!("right");
    assert_eq!(p.post(&decide_route, &t.c.priya, changed).0, 409);
    assert!(!read(&p, &first, &t.omar).to_string().contains("Both teams identified"));
    assert!(!read(&p, &second, &second_lead).to_string().contains("Both teams identified"));
    assert_eq!(read(&p, &first, &t.c.priya)["history"], original["history"]);
    assert_eq!(read(&p, &second, &t.c.priya)["history"], alternate["history"]);

    p.ok(p.post(&step(&first,"revise"), &t.c.priya, with_reasons(&original,&["Check the next week"])));
    let mut newer = delivery();
    newer["sections"][1]["body"] = json!("The next week changed the conclusion.");
    send(&p, &t, &first, newer);
    let historical = p.ok(p.get(&route, &t.c.priya))["comparison"].clone();
    assert_eq!(p.get(&preview_route, &t.c.priya).0, 409, "old decision still readable but cannot draft a new summary");
    let publish_left = format!("/work-orders/{first}/recommendation-comparison/summary");
    let publish_right = format!("/work-orders/{second}/recommendation-comparison/summary");
    assert_eq!(p.post(&publish_left, &t.c.priya, json!({
        "otherOrder":second,"leftRevision":1,"rightRevision":1,"previewKey":early_key
    })).0, 409, "an unshared preview cannot be sent after a fresh report arrives");
    assert_eq!(historical["left"]["isCurrent"], false);
    assert_eq!(historical["sections"],report["sections"],"a late revision never rewrites a comparison");
    let fresh = p.ok(p.get(&route.replace("leftRevision=1","leftRevision=2"), &t.c.priya))["comparison"].clone();
    assert_eq!(fresh["sections"][1]["left"],"The next week changed the conclusion.");
    assert_eq!(p.ok(p.get(&evidence, &t.c.priya)), after_withdrawal, "same-titled newer revisions must not replace the selected evidence");
    assert_eq!(p.ok(p.get(&evidence.replace("leftRevision=1","leftRevision=2"), &t.c.priya)),
        json!({"binding":fresh["binding"],"left":side(&first,2,"none_declared"),"right":side(&second,1,"grant_scoped")}));

    assert_eq!(historical["comparisonDecision"], saved["decision"]);
    assert!(fresh["comparisonDecision"].is_null());
    decision["leftRevision"] = json!(2);
    assert_eq!(p.post(&decide_route, &t.c.priya, decision.clone()).0, 409, "a decision must name the exact pair read");
    decision["binding"] = fresh["binding"].clone();
    decision["choice"] = json!("defer");
    decision["reason"] = json!("Collect comparable evidence for the next week.");
    assert_eq!(p.ok(p.post(&decide_route, &t.c.priya, decision))["decision"]["outcome"]["kind"], "defer");

    p.ok(p.post(&step(&second,"revise"), &t.c.priya, with_reasons(&alternate,&["Recheck the sample size"])));
    let mut latest_second = titled("A fresh second report");
    let latest_right_grant = lend(&second, &second_lead, "run-refunds-revised");
    latest_second["run"]["id"] = json!("run-refunds-revised");
    latest_second["evidenceGrantIds"] = json!([latest_right_grant]);
    p.ok(p.post(&step(&second,"submit"), &second_lead, latest_second));
    p.ok(p.post(&format!("/evidence-grants/{latest_right_grant}/revoke"), &t.c.rahul, json!({"reason":"Withdraw after the second report is submitted"})));
    let stale_pair = p.ok(p.get(&route.replace("rightRevision=1","rightRevision=2"), &t.c.priya))["comparison"].clone();
    assert_eq!(p.post(&decide_route, &t.c.priya, json!({
        "otherOrder":second,"leftRevision":1,"rightRevision":2,
        "binding":stale_pair["binding"],"choice":"left","reason":"This report was not the current one."
    })).0, 409, "a historical revision cannot get a new decision even with the correct binding");
    let current_pair_route = route.replace("leftRevision=1","leftRevision=2").replace("rightRevision=1","rightRevision=2");
    let current_pair = p.ok(p.get(&current_pair_route, &t.c.priya))["comparison"].clone();
    if render {
        let status = std::process::Command::new("corepack")
            .args(["pnpm", "--filter", "@mini-app/portal", "exec", "vitest", "run", "src/work-order-history.test.ts", "-t", "renders two exact"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("MINI_P64_PORTAL", &p.base)
            .env("MINI_P64_REVIEWER", &t.c.priya)
            .env("MINI_P64_WORKSPACE", &t.c.w.eng)
            .env("MINI_P64_LEFT", &first)
            .env("MINI_P64_RIGHT", &second)
            .env("MINI_P64_PROVIDER", &second_lead)
            .env("MINI_P64_PROVIDER_WORKSPACE", &right_ws)
            .env("MINI_P64_OTHER_PROVIDER", &t.omar)
            .env("MINI_P64_OTHER_WORKSPACE", &t.c.w.support)
            .status().unwrap();
        assert!(status.success());
    }
    for (grant, borrower) in [(&left_grant, &t.omar), (&right_grant, &second_lead), (&latest_right_grant, &second_lead)] {
        let record = p.ok(p.get(&format!("/evidence-grants/{grant}"), borrower));
        assert_eq!(record["grant"]["reads"]["count"], 1, "availability checks must never open the supporting excerpt");
    }
    let preference = p.ok(p.post(&decide_route,&t.c.priya,json!({
        "otherOrder":second,"leftRevision":2,"rightRevision":2,
        "binding":current_pair["binding"],"choice":"right","reason":"The current report covers the new sample."
    })));
    assert_eq!(preference["decision"]["outcome"],json!({"kind":"preferred","workOrderId":second}));
    let now_left = preview_route.replace("leftRevision=1","leftRevision=2").replace("rightRevision=1","rightRevision=2");
    let now_right = right_preview_route.replace("leftRevision=1","leftRevision=2").replace("rightRevision=1","rightRevision=2");
    assert_eq!(p.ok(p.get(&now_left, &t.c.priya))["summaryPreview"],
        json!({"workOrderId":first,"revision":2,"outcome":"not_preferred","state":"preview_only"}));
    assert_eq!(p.ok(p.get(&now_right, &t.c.priya))["summaryPreview"],
        json!({"workOrderId":second,"revision":2,"outcome":"preferred","state":"preview_only"}));
    assert_eq!(preference["repeated"],render, "the rendered run already saved exactly this decision");
    let get_left = format!("/work-orders/{first}/recommendation-summary?revision=2");
    let get_right = format!("/work-orders/{second}/recommendation-summary?revision=2");
    let right_envelope = p.ok(p.get(&now_right, &t.c.priya));
    assert_eq!(p.ok(p.get(&get_right, &second_lead))["summary"].is_null(), !render,
        "preview alone does not publish; the rendered run explicitly confirms");
    let timeline = |order: &str| format!("/work-orders/{order}/timeline");
    let published_rows = |value: Value| value["events"].as_array().unwrap().iter()
        .filter(|event| event["step"] == "recommendation_summary_published").cloned().collect::<Vec<_>>();
    if !render {
        assert!(published_rows(p.ok(p.get(&timeline(&second), &second_lead))).is_empty(),
            "mere comparison, decision and preview must not appear on the destination timeline");
    }
    let send_right = json!({"otherOrder":first,"leftRevision":2,"rightRevision":2,"previewKey":right_envelope["previewKey"]});
    let wrong_recipient = json!({"otherOrder":second,"leftRevision":2,"rightRevision":2,"previewKey":right_envelope["previewKey"]});
    assert_eq!(p.post(&publish_left,&t.c.priya,wrong_recipient).0,409,"a preview does not authorize a different recipient");
    assert_eq!(p.post(&publish_right,&second_lead,send_right.clone()).0,404);
    let left_history = read(&p,&first,&t.c.priya)["history"].clone();
    let right_history = read(&p,&second,&t.c.priya)["history"].clone();
    let published = p.ok(p.post(&publish_right,&t.c.priya,send_right.clone()));
    assert_eq!(published["repeated"],render);
    let published_summary = published["summary"].clone();
    assert_eq!(published_summary, json!({"workOrderId":second,"revision":2,"outcome":"preferred","publishedAt":published_summary["publishedAt"]}));
    assert!(published_summary["publishedAt"].as_i64().is_some());
    let repeated = p.ok(p.post(&publish_right,&t.c.priya,send_right));
    assert_eq!(repeated, json!({"summary":published_summary,"repeated":true}));
    assert_eq!(p.ok(p.get(&get_right,&second_lead))["summary"],published_summary);
    assert_eq!(p.ok(p.get(&now_right,&t.c.priya))["publication"],json!({"state":"published","receipt":published_summary}));
    assert_eq!(p.ok(p.get(&now_left,&t.c.priya))["publication"],json!({"state":"ready"}));
    assert_eq!(p.get(&get_right,&t.omar).0,404);
    assert_eq!(p.ok(p.get(&get_left,&t.omar))["summary"],Value::Null);
    let provider_rows = published_rows(p.ok(p.get(&timeline(&second), &second_lead)));
    assert_eq!(provider_rows.len(), 1);
    let milestone = &provider_rows[0];
    assert_eq!(milestone["source"], "recommendationSummary");
    assert_eq!(milestone["revision"], 2);
    assert_eq!(milestone["at"], published_summary["publishedAt"]);
    assert_eq!(milestone["state"], "preferred");
    assert_eq!(milestone["certainty"], "recorded");
    assert!(milestone["actor"].is_null());
    let shared = milestone.to_string();
    assert!(!shared.contains(right_envelope["previewKey"].as_str().unwrap()));
    assert!(!shared.contains(&first));
    assert!(!shared.contains("The current report covers the new sample."));
    assert_eq!(published_rows(p.ok(p.get(&timeline(&second), &t.c.priya))), provider_rows);
    assert!(published_rows(p.ok(p.get(&timeline(&second), &t.c.rahul))).is_empty(),
        "a requester who is not the designated reviewer must not learn that the summary was published");
    assert!(published_rows(p.ok(p.get(&timeline(&first), &t.omar))).is_empty());

    assert_eq!(read(&p,&first,&t.c.priya)["history"],left_history);
    assert_eq!(read(&p,&second,&t.c.priya)["history"],right_history);

    // The same provider revision is now paired with a fresh report from the other provider.
    let latest_left = read(&p, &first, &t.c.priya);
    p.ok(p.post(&step(&first, "revise"), &t.c.priya, with_reasons(&latest_left, &["Compare one more sample"])));
    send(&p, &t, &first, titled("Third version for comparison"));
    let pair_three = current_pair_route.replace("leftRevision=2", "leftRevision=3");
    let comparison_three = p.ok(p.get(&pair_three, &t.c.priya));
    p.ok(p.post(&decide_route, &t.c.priya, json!({"otherOrder":second,"leftRevision":3,"rightRevision":2,
        "binding":comparison_three["comparison"]["binding"],"choice":"right","reason":"This is a separate comparison."})));
    let competing_check = now_right.replace("rightRevision=2", "rightRevision=3");
    let competing_preview = p.ok(p.get(&competing_check, &t.c.priya));
    assert_eq!(competing_preview["publication"], json!({"state":"different_review"}));
    assert_eq!(p.post(&publish_right,&t.c.priya,json!({"otherOrder":first,"leftRevision":2,"rightRevision":3,
        "previewKey":competing_preview["previewKey"]})).0,409);
    assert_eq!(p.ok(p.get(&now_right,&t.c.priya))["publication"], json!({"state":"published","receipt":published_summary}),
        "historical comparison can recover its own receipt without publishing");
    drop(p);
    let p = start_at(data.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&route, &t.c.priya))["comparison"]["comparisonDecision"], saved["decision"]);
    assert_eq!(p.ok(p.get(&current_pair_route, &t.c.priya))["comparison"]["comparisonDecision"], preference["decision"]);
    p.ok(p.delete(&format!("/workspaces/{}/members/{}", t.c.w.eng, t.priya_id), &t.c.w.op));
    assert_eq!(p.get(&route, &t.c.priya).0, 404, "a former reviewer cannot reopen the pair");
    assert_eq!(p.get(&now_left, &t.c.priya).0, 404, "revocation closes access to the draft, too");
    assert_eq!(p.ok(p.get(&get_right, &second_lead))["summary"], published_summary);
    assert_eq!(published_rows(p.ok(p.get(&timeline(&second), &second_lead))), provider_rows,
        "restart and a new comparison do not add or retarget the milestone");
    assert_eq!(p.get(&get_right, &t.c.priya).0, 404, "former reviewer cannot read via their old role");
    p.ok(p.delete(&format!("/workspaces/{right_ws}/members/{second_lead_id}"), &t.c.w.op));
    assert_eq!(p.get(&get_right, &second_lead).0, 404, "former provider access cannot reopen the published summary");
}

#[test]
fn an_unchanged_artifact_cannot_confirm_a_different_agent_run() {
    let temp = tempfile::tempdir().unwrap();
    let p = start_at(temp.path(), false, vec![]);
    let t = teams(&p);
    let id = agreed(&p, &t);
    let submit = step(&id, "submit");
    let timeline = format!("/work-orders/{id}/timeline");

    let original = delivery();
    let saved = send(&p, &t, &id, original.clone());
    let before = p.ok(p.get(&timeline, &t.c.rahul));
    assert_eq!(p.ok(p.post(&submit, &t.sam, original.clone()))["repeated"], true);

    let mut changed_id = original.clone();
    changed_id["run"]["id"] = json!("different-private-run");
    let mut changed_outcome = original.clone();
    changed_outcome["run"]["status"] = json!("failed");
    let (a, b) = std::thread::scope(|s| {
        let left = s.spawn(|| p.post(&submit, &t.omar, changed_id));
        let right = p.post(&submit, &t.sam, changed_outcome);
        (left.join().unwrap(), right)
    });
    for rejected in [a, b] {
        assert_eq!(rejected.0, 409);
        assert_eq!(rejected.1["error"]["detail"]["code"], "run_report_changed");
        assert_eq!(rejected.1["error"]["detail"]["revision"], 1);
        assert!(!rejected.1.to_string().contains("different-private-run"));
    }

    let mut artifact_only = original.clone();
    artifact_only.as_object_mut().unwrap().remove("run");
    let replay = p.ok(p.post(&submit, &t.omar, artifact_only));
    assert_eq!(replay["repeated"], true, "legacy callers not asserting a run may check the saved artifact");
    assert_eq!(replay["deliverable"]["revisions"], saved["revisions"]);
    assert_eq!(read(&p, &id, &t.c.priya)["revisions"], saved["revisions"]);
    assert_eq!(p.ok(p.get(&timeline, &t.omar)), before);
    assert_eq!(p.ok(p.get(&timeline, &t.c.rahul)), before);

    drop(p);
    let p = start_at(temp.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&timeline, &t.c.rahul)), before);
    let mut separate = titled("The next explicitly revised report");
    separate["run"] = json!({"id":"next-checked-run","status":"failed"});
    let revised = send(&p, &t, &id, separate);
    assert_eq!(revised["revisions"][0]["run"]["reported"], "succeeded");
    assert_eq!(revised["revisions"][1]["run"]["reported"], "failed");
    let history = p.ok(p.get(&timeline, &t.c.rahul));
    assert!(!history.to_string().contains("next-checked-run"));
    assert_eq!(history["events"].as_array().unwrap().iter()
        .filter(|e| e["step"] == "run_outcome" && e["certainty"] == "reported").count(), 2);
}

#[test]
fn repeating_an_unattributed_artifact_does_not_add_a_run_to_its_revision() {
    let p = start();
    let t = teams(&p);
    let id = agreed(&p, &t);
    let mut without_run = delivery();
    without_run.as_object_mut().unwrap().remove("run");
    let saved = send(&p, &t, &id, without_run);
    let rejected = p.post(&step(&id, "submit"), &t.omar, delivery());
    assert_eq!(rejected.0, 409);
    assert_eq!(rejected.1["error"]["detail"]["code"], "run_report_changed");
    assert_eq!(read(&p, &id, &t.c.priya)["revisions"], saved["revisions"]);
    let history = p.ok(p.get(&format!("/work-orders/{id}/timeline"), &t.c.rahul));
    let run = history["events"].as_array().unwrap().iter().find(|e| e["step"] == "run_outcome").unwrap();
    assert_eq!(run["certainty"], "unknown");
}

#[test]
fn a_later_verification_requires_its_own_review_and_never_changes_the_delivery() {
    let temp = tempfile::tempdir().unwrap();
    let p = start_at(temp.path(), false, vec![]);
    let t = teams(&p);
    let id = agreed(&p, &t);
    let route = format!("/work-orders/{id}/verification-checkpoints");
    let current = send(&p, &t, &id, delivery());
    let based_on = binding(&current)["binding"].clone();
    let offered = json!({"binding":based_on,"requestId":"separate-check","outcome":"failed"});
    assert_eq!(p.post(&route, &t.omar, offered.clone()).0, 409, "not a way to accept pending work");
    let accepted = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&current)))["deliverable"].clone();
    let original_order = p.ok(p.get(&order(&id), &t.c.rahul));
    let timeline_route = format!("/work-orders/{id}/timeline");
    let current_timeline = p.ok(p.get(&timeline_route, &t.c.rahul));
    let lookup = format!("{route}/requests/separate-check");
    assert_eq!(p.get(&lookup,&t.omar).0,404);

    assert_eq!(p.get(&route,&t.nadia).0,404);
    assert_eq!(p.post(&route, &t.c.rahul, offered.clone()).0, 403);
    assert_eq!(p.post(&route, &t.omar, json!({"binding":"stale","requestId":"stale","outcome":"passed"})).0, 409);
    assert_eq!(p.post(&route, &t.omar, json!({"binding":based_on,"requestId":"raw","outcome":"passed","log":"PRIVATE-MODEL-OUTPUT"})).0, 400);
    let proposed = p.ok(p.post(&route, &t.omar, offered.clone()));
    assert_eq!(proposed["repeated"], false);
    let first = &proposed["checkpoint"];
    assert_eq!(first["state"], "awaiting_review");
    assert_eq!(first["revision"], 1);
    assert_eq!(first["outcome"], "failed");
    assert_eq!(first["scope"], "not_reported");
    assert!(first["review"].is_null());
    let key = first["id"].as_str().unwrap();
    let item = format!("{route}/{key}");
    let review = format!("{item}/approve");
    let account_receipt = p.ok(p.get(&lookup,&t.omar));
    assert_eq!(account_receipt, json!({"workOrderId":id,"binding":based_on,"requestId":"separate-check","checkpoint":first}));
    assert_eq!(p.get(&lookup,&t.sam).0,404);
    assert_eq!(p.get(&lookup,&t.c.priya).0,404);
    assert_eq!(p.get(&item,&t.c.rahul).0,404);
    assert_eq!(p.ok(p.get(&item,&t.c.priya))["checkpoint"],*first);
    assert_eq!(p.ok(p.get(&timeline_route,&t.c.rahul)),current_timeline, "pending checkpoint does not publish a milestone");
    assert_eq!(p.ok(p.get(&route,&t.c.rahul))["checkpoints"], json!([]), "a requester who is not reviewer does not see pending reports");
    assert_eq!(p.ok(p.get(&route,&t.c.priya))["checkpoints"], json!([first]));
    assert_eq!(p.ok(p.post(&route,&t.omar,offered.clone()))["repeated"], true);
    let changed = p.post(&route, &t.omar, json!({"binding":based_on,"requestId":"separate-check","outcome":"passed"}));
    assert_eq!(changed.0, 409);
    assert_eq!(p.post(&review, &t.omar, json!({"binding":based_on})).0, 403);
    assert_eq!(p.post(&review, &t.c.priya, json!({"binding":"stale"})).0, 409);
    let (a,b) = std::thread::scope(|s| {
        let first = s.spawn(|| p.post(&review, &t.c.priya, json!({"binding":based_on})));
        let second = p.post(&review, &t.c.priya, json!({"binding":based_on}));
        (first.join().unwrap(), second)
    });
    assert_eq!((a.0,b.0),(200,200));
    assert_ne!(a.1["repeated"],b.1["repeated"]);
    assert_eq!(a.1["checkpoint"],b.1["checkpoint"]);
    let checked = a.1["checkpoint"].clone();
    assert_eq!(checked["state"],"reviewed");
    assert_eq!(checked["outcome"],"failed");
    assert_eq!(checked["review"]["by"]["id"],t.priya_id);
    assert_eq!(checked["portalObservedRun"],false);
    assert!(!checked.to_string().contains("separate-check"));
    assert!(!checked.to_string().contains("run-refunds-41"));
    assert_eq!(p.ok(p.get(&order(&id), &t.c.rahul)), original_order);
    assert_eq!(read(&p,&id,&t.c.priya), accepted);
    let timeline_after = p.ok(p.get(&timeline_route,&t.c.rahul));
    assert_eq!(timeline_after,p.ok(p.get(&timeline_route,&t.omar)));
    let events = timeline_after["events"].as_array().unwrap();
    let original: Vec<_> = events.iter().filter(|e| e["source"] != "verificationCheckpoint").cloned().collect();
    assert_eq!(json!(original),current_timeline["events"]);
    let later: Vec<_> = events.iter().filter(|e| e["source"] == "verificationCheckpoint").collect();
    assert_eq!(later.len(),2);
    assert_eq!(later[0]["step"],"verification_reported");
    assert_eq!(later[0]["state"],"failed");
    assert_eq!(later[0]["certainty"],"reported");
    assert_eq!(later[0]["actor"]["id"],t.omar_id);
    assert_eq!(later[0]["revision"],1);
    assert_eq!(later[1]["step"],"verification_reviewed");
    assert_eq!(later[1]["certainty"],"recorded");
    assert_eq!(later[1]["actor"]["id"],t.priya_id);
    assert_eq!(later[1]["recordId"],key);
    assert!(!timeline_after.to_string().contains("run-refunds-41"));
    assert!(!timeline_after.to_string().contains("separate-check"));

    let second = p.ok(p.post(&route,&t.omar,json!({"binding":based_on,"requestId":"another-check","outcome":"passed"})));
    assert_ne!(second["checkpoint"]["id"],key);
    assert_eq!(second["checkpoint"]["state"],"awaiting_review");
    assert_eq!(p.ok(p.get(&route,&t.c.rahul))["checkpoints"],json!([checked]));
    drop(p);
    let p = start_at(temp.path(), false, vec![]);
    assert_eq!(p.ok(p.get(&route,&t.c.rahul))["checkpoints"],json!([checked]));
    assert_eq!(p.get(&route,&t.nadia).0,404);
    assert_eq!(p.ok(p.post(&review, &t.c.priya, json!({"binding":based_on})))["repeated"],true);
    assert_eq!(p.ok(p.get(&lookup,&t.omar))["checkpoint"],checked);
    assert_eq!(p.ok(p.get(&item,&t.c.rahul)),json!({"workOrderId":id,"binding":based_on,"checkpoint":checked}));
    assert_eq!(p.get(&lookup,&t.c.rahul).0,404);
    assert_eq!(p.ok(p.get(&timeline_route,&t.c.rahul)),timeline_after);
    assert_eq!(read(&p,&id,&t.c.priya),accepted);
}

#[test]
#[ignore = "requires Corepack and offline Portal JS dependencies"]
fn rendered_exact_delivery_revisions_do_not_substitute_other_orders_or_reports() {
    let p = start();
    let t = teams(&p);
    let order = agreed(&p, &t);
    let old = p.ok(p.post(&step(&order, "submit"), &t.omar, without_ledger()))["deliverable"].clone();
    let mut change = binding(&old);
    change["reasons"] = json!(["Please include the ledger"]);
    p.ok(p.post(&step(&order, "revise"), &t.c.priya, change));
    let snapshots = format!("/orgs/{}/snapshots", t.c.w.org);
    let source = p.ok(p.post(&snapshots,&t.c.rahul,json!({
        "title":"Linked fixture evidence","kind":"note","content":"Synthetic source fragment not quoted in report.",
        "workspaceId":t.c.w.eng
    })))["snapshot"]["id"].as_str().unwrap().to_owned();
    let grant = p.ok(p.post(&format!("/work-orders/{order}/evidence-grants"),&t.c.rahul,json!({
        "snapshotId":source,"runId":"run-refunds-41","shareBack":true
    })))["grant"]["id"].as_str().unwrap().to_owned();
    p.ok(p.post(&format!("/evidence-grants/{grant}/read"),&t.omar,json!({"runId":"run-refunds-41"})));
    let mut report = titled("Accepted fixture report");
    report["evidenceGrantIds"] = json!([grant]);
    let next = p.ok(p.post(&step(&order, "submit"), &t.omar, report))["deliverable"].clone();
    p.ok(p.post(&step(&order, "accept"), &t.c.priya, binding(&next)));
    let exact = |rev| format!("{}/revisions/{rev}", dlv(&order));
    let original = p.ok(p.get(&exact(1), &t.c.priya));
    assert_eq!(original["currentRevision"], 2);
    assert_eq!(original["revision"]["number"], 1);
    assert!(original.get("revisions").is_none() && original.get("history").is_none());
    assert!(!original.to_string().contains("Accepted fixture report"));
    let accepted = p.ok(p.get(&exact(2), &t.omar));
    assert_eq!(accepted["revision"]["verdict"]["decision"], "accepted");
    assert_ne!(original["revision"]["hash"], accepted["revision"]["hash"]);
    assert_eq!(original["declaredEvidence"], json!([]));
    assert_eq!(accepted["declaredEvidence"],json!([{
        "id":grant,"sourceState":"shared","excerptRead":"unavailable","recordedReads":1
    }]));
    assert_eq!(p.get(&exact(3), &t.c.priya).0, 404);
    assert_eq!(p.get(&exact(1), &t.nadia).0, 404);
    for (url, token) in [(exact(1), &t.c.priya),(exact(2), &t.omar),(exact(1), &t.nadia)] {
        let response = p.agent.get(format!("{}{}",p.base,url)).header("Authorization",format!("Bearer {token}")).call().unwrap();
        assert_eq!(response.headers().get("Cache-Control").unwrap(), "no-store");
    }
    if std::env::var_os("MINI_P3425_WIRE_MODE").is_some() {
        let w = &t.c.w;
        let (nonmember, _) = p.join(&w.op, &w.org, "wire-admin@acme.test", "admin", &[]);
        let decoy_project = p.ok(p.post(&format!("/workspaces/{}/projects", w.support), &w.op,
            json!({"name":"Mini 1.4"})))["project"]["id"].as_str().unwrap().to_string();
        let title = "Follow-up wire fixture";
        let task = |project: &str, notes: &str| {
            p.ok(p.post(&format!("/projects/{project}/tasks"), &w.op,
                json!({"title":title,"notes":notes})))["task"]["id"].as_str().unwrap().to_string()
        };
        let target = task(&w.project, "Private requesting-task fixture notes.");
        let neighbor = task(&decoy_project, "Private providing-task fixture notes.");
        assert_ne!(target, neighbor);
        let approval = &accepted["revision"];
        let preview = |destination: &str| format!(
            "/orgs/{}/work-orders/{order}/deliverable/revisions/2/follow-up-task-preview?taskId={destination}&expectedBinding={}",
            w.org, approval["binding"].as_str().unwrap());
        assert_eq!(p.get(&preview(&neighbor), &t.c.priya).0, 404);
        let snapshot = || {
            let tokens = [&t.c.priya, &t.omar, &nonmember].map(|token| mini_portal::service::hash_token(token));
            let sessions = p.rt.block_on(p.portal.as_ref().unwrap().state().store.read(move |tx| {
                let mut times = Vec::new();
                for hash in tokens {
                    let token = tx.token_by_hash(&hash)?.unwrap();
                    times.push((token.last_used_at, token.expires_at));
                }
                Ok(times)
            })).unwrap();
            (p.ok(p.get(&format!("/tasks/{target}"), &w.op)), p.ok(p.get(&format!("/tasks/{neighbor}"), &w.op)),
                p.ok(p.get(&exact(2), &w.op)), p.ok(p.get(&format!("/work-orders/{order}"), &w.op)),
                p.ok(p.get(&format!("/work-orders/{order}/timeline"), &w.op)),
                p.ok(p.get(&format!("/orgs/{}/audit?limit=500", w.org), &w.op)), sessions)
        };
        let before = snapshot();
        let status = std::process::Command::new("corepack")
            .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","--maxWorkers=2","--reporter=verbose",
                "src/work-order-deliverable.test.ts","-t","checks the real accepted follow-up preview"])
            .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
            .env("COREPACK_ENABLE_NETWORK","0")
            .env("MINI_P3425_PORTAL", &p.base).env("MINI_P3425_ORG", &w.org)
            .env("MINI_P3425_FROM", &w.eng).env("MINI_P3425_TO", &w.support)
            .env("MINI_P3425_ORDER", &order).env("MINI_P3425_TASK", &target)
            .env("MINI_P3425_REQUESTER", &t.c.priya).env("MINI_P3425_PROVIDER", &t.omar)
            .env("MINI_P3425_NONMEMBER", &nonmember)
            .status().unwrap();
        assert!(status.success());
        assert_eq!(snapshot(), before, "the real preview changed a report, task, audit or session");
        return;
    }
    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/work-order-deliverable.test.ts"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P55_EXACT_PORTAL",&p.base)
        .env("MINI_P55_EXACT_ORDER",&order)
        .env("MINI_P55_WITHDRAW_PATH",format!("{snapshots}/{source}"))
        .env("MINI_P55_WITHDRAW_ACTOR",&t.c.rahul)
        .env("MINI_P55_DECLARED_GRANT",&grant)
        .env("MINI_P55_EXACT_REQUESTER",&t.c.priya)
        .env("MINI_P55_EXACT_PROVIDER",&t.omar)
        .env("MINI_P55_EXACT_FROM",&t.c.w.eng)
        .env("MINI_P55_EXACT_TO",&t.c.w.support)
        .status().unwrap();
    assert!(status.success());
    assert_eq!(order_status(&p, &order, &t.c.priya), "delivered");
    let after=p.ok(p.get(&exact(2),&t.c.priya));
    assert_eq!(after["revision"],accepted["revision"]);
    assert_eq!(after["declaredEvidence"],json!([{
        "id":grant,"sourceState":"revoked","excerptRead":"unavailable","recordedReads":1
    }]));
}

#[test]
#[ignore = "requires Corepack and offline Portal JS dependencies"]
fn rendered_exact_review_refuses_stale_reports_and_recovers_lost_confirmation() {
    let p = start();
    let t = teams(&p);
    let order = agreed(&p, &t);
    p.ok(p.post(&step(&order,"submit"),&t.omar,without_ledger()));
    let selected = format!("{}/revisions/1",dlv(&order));
    let reviewer = p.ok(p.get(&selected,&t.c.priya));
    assert_eq!(reviewer["canReview"], true);
    assert_eq!(p.ok(p.get(&selected,&t.omar))["canReview"], false);
    let denied = p.post(&format!("{selected}/decision"),&t.omar,
        json!({"binding":reviewer["revision"]["binding"],"decision":"accepted"}));
    assert_eq!(denied.0,403);
    let missing_check = p.post(&format!("{selected}/decision"),&t.c.priya,
        json!({"binding":reviewer["revision"]["binding"],"decision":"accepted"}));
    assert_eq!(missing_check.0,409);
    assert_eq!(order_status(&p,&order,&t.c.priya),"accepted");

    let status=std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/work-order-deliverable.test.ts"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P55_REVIEW_MODE","1")
        .env("MINI_P55_EXACT_PORTAL",&p.base)
        .env("MINI_P55_EXACT_ORDER",&order)
        .env("MINI_P55_EXACT_REQUESTER",&t.c.priya)
        .env("MINI_P55_EXACT_PROVIDER",&t.omar)
        .env("MINI_P55_EXACT_FROM",&t.c.w.eng)
        .env("MINI_P55_EXACT_TO",&t.c.w.support)
        .status().unwrap();
    assert!(status.success());
    assert_eq!(order_status(&p,&order,&t.c.priya),"delivered");
    let events=p.ok(p.get(&format!("/orgs/{}/audit?action=deliverable.accept&limit=20",t.c.w.org),&t.c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(),1);
    for num in [1,2,3] {
        let state=p.ok(p.get(&format!("{}/revisions/{num}",dlv(&order)),&t.c.priya));
        assert_eq!(state["canReview"],false);
        assert_eq!(state["revision"]["verdict"]["decision"], match num {
            1=>json!("revision_requested"), 3=>json!("accepted"), _=>Value::Null,
        });
    }
}

#[test]
fn reviewed_provider_submission_preserves_exact_preview_and_private_receipt() {
    let dir = tempfile::tempdir().unwrap();
    let p = start_at(dir.path(),false,vec![]);
    let t = teams(&p);
    let order = agreed(&p,&t);
    let context = step(&order,"submission-context");
    let preview = step(&order,"submit-preview");
    let send = step(&order,"submit-reviewed");
    let draft = without_ledger();
    assert_eq!(p.ok(p.get(&context,&t.omar))["contractVersion"],1);
    assert_eq!(p.get(&context,&t.c.priya).0,403);
    assert_eq!(p.post(&preview,&t.nadia,draft.clone()).0,404);
    assert_eq!(p.post(&preview,&t.c.priya,draft.clone()).0,403);
    let checked = p.ok(p.post(&preview,&t.omar,draft.clone()));
    assert_eq!(checked["workOrderId"],order);
    assert_eq!(checked["submitted"],false);
    assert_eq!(checked["checks"]["passed"],false);
    assert_eq!(checked["candidateRevision"],1);
    assert!(checked["baseRevision"].is_null());
    assert_eq!(p.ok(p.post(&preview,&t.omar,draft.clone()))["reviewBinding"],checked["reviewBinding"]);
    assert_eq!(read(&p,&order,&t.omar)["revisions"],json!([]));
    let key = checked["reviewBinding"].as_str().unwrap();
    let receipt = format!("{}/submissions/{key}",dlv(&order));
    assert_eq!(p.get(&receipt,&t.omar).0,404);
    let original = json!({"reviewBinding":key,"draft":draft});
    let mut changed_run = original.clone();
    changed_run["draft"]["run"]["id"]=json!("changed-run-record");
    assert_eq!(p.post(&send,&t.omar,changed_run).0,409);
    let mut changed_report = original.clone();
    changed_report["draft"]["title"]=json!("Changed after preview");
    assert_eq!(p.post(&send,&t.omar,changed_report).0,409);
    assert_eq!(p.post(&send,&t.tara,original.clone()).0,409,"a different provider cannot reuse the preview");

    let gate=std::sync::Barrier::new(2);
    let receipts=std::thread::scope(|s| {
        let first=s.spawn(|| {gate.wait(); p.ok(p.post(&send,&t.omar,original.clone()))});
        let second=s.spawn(|| {gate.wait(); p.ok(p.post(&send,&t.omar,original.clone()))});
        [first.join().unwrap(),second.join().unwrap()]
    });
    assert_eq!(receipts.iter().filter(|v|v["repeated"]==false).count(),1);
    assert!(receipts.iter().all(|v|v["revision"]==1 && v["artifactDigest"]==checked["artifactDigest"]));
    assert_eq!(p.ok(p.get(&receipt,&t.omar))["reviewBinding"],key);
    assert_eq!(p.get(&receipt,&t.tara).0,404);
    assert_eq!(p.get(&receipt,&t.c.priya).0,404);
    let http = p.agent.get(format!("{}{}",p.base,receipt))
        .header("Authorization",format!("Bearer {}",t.omar)).call().unwrap();
    assert_eq!(http.headers().get("Cache-Control").unwrap(),"no-store");

    let corrected=titled("A corrected work report");
    let before_review=p.ok(p.post(&preview,&t.omar,corrected.clone()));
    let mut change=binding(&read(&p,&order,&t.omar));
    change["reasons"]=json!(["Please add the missing ledger"]);
    p.ok(p.post(&step(&order,"revise"),&t.c.priya,change));
    assert_eq!(p.post(&send,&t.omar,json!({"reviewBinding":before_review["reviewBinding"],"draft":corrected})).0,409,
        "review feedback changed even though the last revision number is the same");
    let before_contract=p.ok(p.post(&preview,&t.omar,corrected.clone()));
    let mut new_terms=contract(&t.priya_id);
    new_terms["checks"][0]["name"]=json!("Show the required findings");
    p.ok(p.post(&step(&order,"propose"),&t.c.rahul,new_terms));
    assert_eq!(p.post(&preview,&t.omar,corrected.clone()).0,409,"new terms are not agreed");
    p.ok(p.post(&step(&order,"agree"),&t.omar,json!({"version":2})));
    assert_eq!(p.post(&send,&t.omar,json!({"reviewBinding":before_contract["reviewBinding"],"draft":corrected})).0,409);
    let before_sibling=p.ok(p.post(&preview,&t.omar,corrected.clone()));
    p.ok(p.post(&step(&order,"submit"),&t.omar,titled("Another report was submitted first")));
    assert_eq!(p.post(&send,&t.omar,json!({"reviewBinding":before_sibling["reviewBinding"],"draft":corrected})).0,409);
    let fresh=p.ok(p.post(&preview,&t.omar,corrected.clone()));
    assert_eq!(fresh["baseRevision"],2);
    assert_eq!(fresh["contractVersion"],2);
    assert_eq!(fresh["checks"]["passed"],true);
    let final_input=json!({"reviewBinding":fresh["reviewBinding"],"draft":corrected});
    assert_eq!(p.ok(p.post(&send,&t.omar,final_input))["revision"],3);
    let historical = p.ok(p.post(&send,&t.omar,original));
    assert_eq!(historical["repeated"],true);
    assert_eq!(historical["revision"],1);
    assert_eq!(read(&p,&order,&t.omar)["revisions"].as_array().unwrap().len(),3);
    let events=p.ok(p.get(&format!("/orgs/{}/audit?action=deliverable.submit&limit=30",t.c.w.org),&t.c.w.op));
    assert_eq!(events["audit"].as_array().unwrap().len(),3);
    drop(p);

    let p=start_at(dir.path(),false,vec![]);
    let recovered=p.ok(p.get(&receipt,&t.omar));
    assert_eq!(recovered["revision"],1);
    assert_eq!(recovered["artifactDigest"],checked["artifactDigest"]);
    assert_eq!(p.get(&receipt,&t.tara).0,404);
}

#[test]
#[ignore = "requires Corepack and offline Portal JS dependencies"]
fn rendered_provider_draft_submits_exact_report_and_recovers_once() {
    let p=start();
    let t=teams(&p);
    let order=agreed(&p,&t);
    let run="fixture-report-evidence-68";
    let snapshots=format!("/orgs/{}/snapshots",t.c.w.org);
    let give = |title:&str,share:bool,read_it:bool| {
        let snapshot=p.ok(p.post(&snapshots,&t.c.rahul,json!({
            "title":title,"kind":"note","content":"Private synthetic excerpt never included in a report.","workspaceId":t.c.w.eng
        })))["snapshot"]["id"].clone();
        let grant=p.ok(p.post(&format!("/work-orders/{order}/evidence-grants"),&t.c.rahul,json!({
            "snapshotId":snapshot,"runId":run,"shareBack":share
        })))["grant"]["id"].as_str().unwrap().to_owned();
        if read_it {
            p.ok(p.post(&format!("/evidence-grants/{grant}/read"),&t.omar,json!({"runId":run})));
        }
        grant
    };
    let eligible=give("Allowed fixture reference",true,true);
    give("Not a selectable fixture (unread)",true,false);
    give("Not a selectable fixture (no share-back)",false,true);
    let route=format!("{}/evidence-options?runId={run}",dlv(&order));
    assert_eq!(p.get(&route,&t.c.priya).0,403);
    let options=p.ok(p.get(&route,&t.omar));
    assert_eq!(options["options"].as_array().unwrap().len(),1);
    assert_eq!(options["options"][0]["id"],eligible);
    let status=std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/work-order-deliverable.test.ts"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P55_COMPOSE_MODE","1")
        .env("MINI_P55_COMPOSE_PERSON",&t.omar_id)
        .env("MINI_P68_COMPOSE_GRANT",&eligible)
        .env("MINI_P68_COMPOSE_RUN",run)
        .env("MINI_P55_EXACT_PORTAL",&p.base)
        .env("MINI_P55_EXACT_ORDER",&order)
        .env("MINI_P55_EXACT_REQUESTER",&t.c.priya)
        .env("MINI_P55_EXACT_PROVIDER",&t.omar)
        .env("MINI_P55_EXACT_FROM",&t.c.w.eng)
        .env("MINI_P55_EXACT_TO",&t.c.w.support)
        .status().unwrap();
    assert!(status.success());
    let delivery=read(&p,&order,&t.c.priya);
    assert_eq!(delivery["revisions"].as_array().unwrap().len(),2);
    assert_eq!(delivery["revisions"][1]["artifact"]["title"],"Provider reviewed report");
    assert_eq!(delivery["revisions"][1]["artifact"]["evidenceGrantIds"],json!([eligible]));
    assert_eq!(delivery["revisions"][1]["verdict"]["decision"],"accepted");
    assert_eq!(order_status(&p,&order,&t.c.priya),"delivered");
    let audit=p.ok(p.get(&format!("/orgs/{}/audit?action=deliverable.submit&limit=30",t.c.w.org),&t.c.w.op));
    assert_eq!(audit["audit"].as_array().unwrap().len(),2);
}

#[test]
fn accepted_follow_up_task_preview_is_exact_and_read_only_for_the_requesting_manager() {
    let p = start();
    let t = teams(&p);
    let w = &t.c.w;
    let id = agreed(&p, &t);
    let first = send(&p, &t, &id, delivery());
    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&first, &["Add the current week"])));
    let mut revised = delivery();
    revised["sections"][0]["body"] = json!("Current refund findings, kept private in preview");
    let latest = send(&p, &t, &id, revised);
    let result = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&latest)));
    let accepted = &result["deliverable"]["revisions"][1];
    let current = accepted["binding"].as_str().unwrap();
    let prev = first["revisions"][0]["binding"].as_str().unwrap();
    let accepted_at = accepted["verdict"]["at"].as_i64().unwrap();
    assert_eq!(accepted["number"], 2);
    assert_eq!(order_status(&p, &id, &t.c.priya), "delivered");

    let task_title = "Follow up receipts";
    let project_name = "Mini 1.4";
    let task_in = |project: &str| {
        p.ok(p.post(&format!("/projects/{project}/tasks"), &w.op, json!({
            "title": task_title, "notes": "Private follow-up notes",
        })))["task"]["id"].as_str().unwrap().to_string()
    };
    let destination = task_in(&w.project);
    let other_project = p.ok(p.post(&format!("/workspaces/{}/projects", w.support), &w.op,
        json!({"name": project_name})))["project"]["id"].as_str().unwrap().to_string();
    let provider_task = task_in(&other_project);
    let in_same_project = task_in(&w.project);
    let path = |org: &str, order: &str, revision: u32, task: &str, quote: &str| {
        format!("/orgs/{org}/work-orders/{order}/deliverable/revisions/{revision}/follow-up-task-preview?taskId={task}&expectedBinding={quote}")
    };
    let preview = path(&w.org, &id, 2, &destination, current);

    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.busy_timeout(std::time::Duration::from_secs(2)).unwrap();
    let manager = mini_portal::service::hash_token(&t.c.priya);
    db.execute("UPDATE tokens SET last_used_at = 1 WHERE token_hash = ?1", [&manager]).unwrap();
    let token_state = || db.query_row("SELECT last_used_at, expires_at FROM tokens WHERE token_hash = ?1", [&manager], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?))
    }).unwrap();
    let session = token_state();
    let snapshot = || {
        let (org, order, task) = (w.org.clone(), id.clone(), destination.clone());
        p.rt.block_on(p.portal.as_ref().unwrap().state().store.read(move |tx| {
            let source = tx.deliverable_for_work_order(&order)?.unwrap();
            let o = tx.work_order_by_id(&order)?.unwrap();
            let d = tx.task_by_id(&task)?.unwrap();
            let audit = tx.audit(&mini_portal::model::AuditQuery { org_id: Some(org), limit: 1000, ..Default::default() })?;
            Ok((source.body, source.updated_at, o.updated_at, d.title, d.notes, d.updated_at,
                audit.into_iter().map(|row| row.id).collect::<Vec<_>>()))
        })).unwrap()
    };

    let before = snapshot();
    let (status, headers, body) = p.get_with_headers(&preview, Some(&t.c.priya), &[]);
    assert_eq!(status, 200, "requesting manager should get one exact read-only accepted-result task preview: {body}");
    assert!(headers.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
    assert_eq!(body, json!({
        "v": 1, "orgId": w.org, "requesterWorkspaceId": w.eng, "workOrderId": id,
        "revision": 2, "acceptedAt": accepted_at, "task": {"id": destination, "title": task_title},
        "project": {"id": w.project, "name": project_name},
    }));
    assert_eq!(p.ok(p.get(&path(&w.org, &id, 2, &in_same_project, current), &t.c.priya))["task"]["id"], in_same_project);
    assert_eq!(snapshot(), before);
    assert_eq!(token_state(), session);
    assert_eq!(session.0, 1);

    let denied = p.get(&preview, &t.nadia);
    assert_eq!(denied.0, 404);
    let nadia = p.ok(p.get("/me", &t.nadia))["user"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/projects/{}/members", w.project), &w.op, json!({"userId": nadia, "role": "manager"})));
    assert_eq!(p.get(&format!("/tasks/{destination}"), &t.nadia).0, 200);
    assert_eq!(p.get(&dlv(&id), &t.nadia).0, 404);
    assert_eq!(p.get(&preview, &t.nadia), denied); // exact destination grant alone is not source read or team management

    assert_eq!(p.get(&preview, &t.sam), denied); // can read the report as provider, not manage the requesting team
    assert_eq!(p.get(&preview, &t.c.rahul), denied); // can read the report and edit the task, not manage the team
    assert_eq!(p.get(&preview, &t.c.lena), denied); // asking workspace guest is read-only
    assert_eq!(p.get_with_headers(&preview, None, &[]).0, 401);
    assert_eq!(p.get(&preview, "invalid_synthetic_token").0, 401);

    let decoy = agreed(&p, &t);
    assert_ne!(decoy, id);
    let original = send(&p, &t, &decoy, delivery());
    let unaccepted = original["revisions"][0]["binding"].as_str().unwrap();
    for off_scope in [
        path(&w.org, &id, 1, &destination, prev), // older same-title result
        path(&w.org, &id, 2, &destination, prev),
        path(&w.org, &decoy, 1, &destination, unaccepted), // same-title order without a verdict
        path("different-fixture-org", &id, 2, &destination, current),
        path(&w.org, &id, 2, &provider_task, current), // same task and project names, wrong team
        path(&w.org, &id, 2, "missing-fixture-task", current),
    ] {
        assert_eq!(p.get(&off_scope, &w.op), denied, "{off_scope}");
    }
    let ordinary = submit_order(&p, &t);
    p.ok(p.post(&order_step(&ordinary, "accept"), &t.sam, json!({"owner": t.omar_id})));
    p.ok(p.post(&order_step(&ordinary, "deliver"), &t.omar, json!({"summary": "A plain delivered work order"})));
    assert_eq!(p.get(&path(&w.org, &ordinary, 2, &destination, current), &w.op), denied);

    let members = format!("/workspaces/{}/members", w.eng);
    let change_role = |role| p.ok(p.post(&members, &w.op, json!({"userId": t.priya_id, "role": role})));
    change_role("member");
    assert_eq!(p.get(&preview, &t.c.priya), denied);
    change_role("admin");

    // Only the task's approved fixture label is readable. A failure to read the typed source remains unknown,
    // not an empty/replaced preview, and the internal storage diagnosis stays private.
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let order_id = id.clone();
    let original = p.rt.block_on(store.read(move |tx| Ok(tx.deliverable_for_work_order(&order_id)?.unwrap()))).unwrap();
    let mut corrupted = original.clone();
    let mut artifact: Value = serde_json::from_str(&corrupted.body).unwrap();
    artifact["revisions"][1]["artifact"]["title"] = json!("Corrupted accepted title (fixture only)");
    corrupted.body = serde_json::to_string(&artifact).unwrap();
    p.rt.block_on(store.write(move |tx| tx.put_deliverable(&corrupted))).unwrap();
    let (status, headers, error) = p.get_with_headers(&preview, Some(&t.c.priya), &[]);
    assert_eq!(status, 500);
    assert!(headers.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
    assert_eq!(error, mini_contract::MiniError::internal("The accepted result preview could not be checked.").to_body());
    p.rt.block_on(store.write(move |tx| tx.put_deliverable(&original))).unwrap();
    assert_eq!(p.ok(p.get(&preview, &t.c.priya)), body);
    assert_eq!(token_state(), session);
}

fn accepted_preview_subject(p: &TestPortal, t: &Teams) -> (String, String, String) {
    let order = agreed(p, t);
    let draft = send(p, t, &order, delivery());
    let current = binding(&draft)["binding"].as_str().unwrap().to_string();
    p.ok(p.post(&step(&order, "accept"), &t.c.priya, binding(&draft)));
    let task = p.ok(p.post(&format!("/projects/{}/tasks", t.c.w.project), &t.c.w.op,
        json!({"title": "Prepare follow-up", "notes": "Private fixture notes"})))["task"]["id"].as_str().unwrap().to_string();
    let uri = format!("/orgs/{}/work-orders/{order}/deliverable/revisions/1/follow-up-task-preview?taskId={task}&expectedBinding={current}", t.c.w.org);
    (order, task, uri)
}

#[test]
fn follow_up_preview_hardening_requires_actual_requesting_membership_even_with_inherited_manage() {
    let p = start();
    let t = teams(&p);
    let w = &t.c.w;
    let (source, task, preview) = accepted_preview_subject(&p, &t);
    let (admin, admin_id) = p.join(&w.op, &w.org, "fixture-nonmember-admin@acme.test", "admin", &[]);
    let op_id = p.ok(p.get("/me", &w.op))["user"]["id"].as_str().unwrap().to_string();
    let members = format!("/workspaces/{}/members", w.eng);
    assert_eq!(p.delete(&format!("{members}/{op_id}"), &w.op).0, 200);
    let denied = p.get(&preview, &t.nadia);
    assert_eq!(denied.0, 404);

    let proves_inheritance_not_membership = |id: &str| {
        let (id, eng) = (id.to_string(), w.eng.clone());
        p.rt.block_on(p.portal.as_ref().unwrap().state().store.read(move |tx| {
            use mini_portal::perm::{self, Perm, Target};
            let user = tx.user_by_id(&id)?.unwrap();
            let exact = Target::Workspace(eng);
            let roles = perm::resolve(tx, &user, &exact)?;
            Ok((roles.org.is_some(), roles.workspace.is_none(), perm::can(tx, &user, Perm::ManageWorkspace, &exact)?))
        })).unwrap()
    };
    assert_eq!(proves_inheritance_not_membership(&admin_id), (true, true, true));
    assert_eq!(proves_inheritance_not_membership(&op_id), (true, true, true));
    for token in [&admin, &w.op] {
        assert_eq!(p.get(&dlv(&source), token).0, 200); // ordinary historical read unaffected
        assert_eq!(p.get(&format!("/tasks/{task}"), token).0, 200);
        assert_eq!(p.get(&preview, token), denied, "inherited manager without requesting membership must not see a preview");
    }

    let expected = p.ok(p.get(&preview, &t.c.priya)); // original legitimate manager still works
    assert_eq!(expected["task"]["id"], task);
    p.ok(p.post(&members, &w.op, json!({"userId": admin_id, "role": "member"})));
    assert_eq!(p.ok(p.get(&preview, &admin)), expected); // actual member plus ordinary inherited Manage
}

#[test]
fn follow_up_preview_hardening_rejects_an_orphan_or_disjoint_board_and_sanitizes_storage_failure() {
    let p = start();
    let t = teams(&p);
    let w = &t.c.w;
    let (_source, task, preview) = accepted_preview_subject(&p, &t);
    let expected = p.ok(p.get(&preview, &t.c.priya));
    let denied = p.get(&preview, &t.nadia);
    let sibling = p.ok(p.post(&format!("/workspaces/{}/projects", w.support), &w.op,
        json!({"name": "Mini 1.4"})))["project"]["id"].as_str().unwrap().to_string();
    p.ok(p.post(&format!("/projects/{sibling}/tasks"), &w.op, json!({"title": "Prepare follow-up"})));
    // Only this owned ephemeral TestPortal has these fixture rows.
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.busy_timeout(std::time::Duration::from_secs(2)).unwrap();
    let board_at = |project: &str| {
        db.query_row("SELECT id, columns_json FROM task_boards WHERE scope_key = ?1", [project],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))).unwrap()
    };
    let (board, columns) = board_at(&w.project);
    let (other_board, _) = board_at(&sibling);

    let set_task_board = |id: &str| {
        assert_eq!(db.execute("UPDATE tasks SET board_id = ?1 WHERE id = ?2", [id, task.as_str()]).unwrap(), 1);
    };
    set_task_board(&other_board); // task's own org/workspace/project are unchanged
    assert_eq!(p.get(&preview, &t.c.priya), denied, "the exact task is not on the canonical board");
    set_task_board(&board);

    let set_key = |key: &str| {
        assert_eq!(db.execute("UPDATE task_boards SET scope_key = ?1 WHERE id = ?2", [key, board.as_str()]).unwrap(), 1);
    };
    set_key("missing-canonical-board-fixture");
    assert_eq!(p.get(&preview, &t.c.priya), denied, "a missing canonical board must not be fabricated or followed");
    let missing: i64 = db.query_row("SELECT COUNT(*) FROM task_boards WHERE scope_key = ?1", [&w.project], |row| row.get(0)).unwrap();
    assert_eq!(missing, 0);
    set_key(&w.project);

    let set_workspace = |id: &str| {
        assert_eq!(db.execute("UPDATE task_boards SET workspace_id = ?1 WHERE id = ?2", [id, board.as_str()]).unwrap(), 1);
    };
    set_workspace(&w.support); // same board ID and key; inconsistent canonical board scope
    assert_eq!(p.get(&preview, &t.c.priya), denied);
    set_workspace(&w.eng);

    let set_columns = |value: &str| {
        assert_eq!(db.execute("UPDATE task_boards SET columns_json = ?1 WHERE id = ?2", [value, board.as_str()]).unwrap(), 1);
    };
    set_columns("not readable in this disposable fixture");
    let (status, headers, error) = p.get_with_headers(&preview, Some(&t.c.priya), &[]);
    assert_eq!(status, 500);
    assert!(headers.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
    assert_eq!(error, mini_contract::MiniError::internal("The accepted result preview could not be checked.").to_body());
    set_columns(&columns);
    assert_eq!(p.ok(p.get(&preview, &t.c.priya)), expected);
}

fn shift_preview_path(org: &str, order: &str, producing: &str) -> String {
    format!("/orgs/{org}/work-orders/{order}/shift-marker-preview?producingWorkspaceId={producing}")
}

#[test]
fn outgoing_shift_preview_is_exact_and_read_only_for_the_current_producer_manager() {
    let p = start();
    let t = teams(&p);
    let w = &t.c.w;
    let id = agreed(&p, &t);
    let decoy = agreed(&p, &t);
    assert_ne!(id, decoy); // same objective and report title
    let (inherited, inherited_id) = p.join(&w.op, &w.org, "fixture-shift-org-admin@acme.test", "admin", &[]);
    let operator_id = p.ok(p.get("/me", &w.op))["user"]["id"].as_str().unwrap().to_string();
    let roster = format!("/workspaces/{}/members", w.support);
    assert_eq!(p.delete(&format!("{roster}/{operator_id}"), &w.op).0, 200);
    let first = send(&p, &t, &id, delivery());
    let quote = binding(&first);
    let path = shift_preview_path(&w.org, &id, &w.support);
    let session_hash = mini_portal::service::hash_token(&t.sam);
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.busy_timeout(std::time::Duration::from_secs(2)).unwrap();
    db.execute("UPDATE tokens SET last_used_at = 1 WHERE token_hash = ?1", [&session_hash]).unwrap();
    let session = || db.query_row("SELECT last_used_at, expires_at FROM tokens WHERE token_hash = ?1", [&session_hash], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?))
    }).unwrap();
    let token_before = session();
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let snapshot = || {
        let (org, order) = (w.org.clone(), id.clone());
        p.rt.block_on(store.read(move |tx| {
            let d = tx.deliverable_for_work_order(&order)?.unwrap();
            let o = tx.work_order_by_id(&order)?.unwrap();
            let audit = tx.audit(&mini_portal::model::AuditQuery { org_id: Some(org), limit: 1000, ..Default::default() })?;
            Ok((d.body, d.updated_at, o.status, o.updated_at, o.history.len(),
                audit.into_iter().map(|row| row.id).collect::<Vec<_>>()))
        })).unwrap()
    };
    let before = snapshot();
    let (status, headers, body) = p.get_with_headers(&path, Some(&t.sam), &[]);
    assert_eq!(status, 200, "the producer manager must read only the exact shift milestones: {body}");
    assert!(headers.iter().any(|(k,v)| k == "cache-control" && v == "no-store"));
    assert_eq!(body, json!({
        "v":1, "orgId":w.org, "producingWorkspaceId":w.support, "requestingWorkspaceId":w.eng,
        "workOrderId":id, "revision":1,
        "submitted":{"deliverableId":first["id"],"revision":1,"step":"delivery_submitted","at":first["revisions"][0]["submittedAt"]},
        "verdict":null,
    }));
    assert_eq!(snapshot(), before);
    assert_eq!(session(), token_before);
    assert_eq!(token_before.0, 1);

    let denied = p.get(&path, &t.nadia);
    assert_eq!(denied, (404, mini_contract::MiniError::not_found("The shift milestone preview is unavailable.").to_body()));
    for token in [&t.c.priya, &t.tara, &t.omar, &w.op, &inherited] {
        assert_eq!(p.get(&format!("/work-orders/{id}/timeline"), token).0, 200);
        assert_eq!(p.get(&path, token), denied);
    }
    assert_eq!(p.get(&shift_preview_path(&w.org, &id, &w.eng), &t.sam), denied);
    assert_eq!(p.get(&shift_preview_path("fixture-other-org", &id, &w.support), &t.sam), denied);
    let sibling = shift_preview_path(&w.org, &decoy, &w.support);
    assert_eq!(p.get(&sibling, &t.sam), denied);
    let decoy_delivery = send(&p, &t, &decoy, delivery());
    let sibling_result = p.ok(p.get(&sibling, &t.sam));
    assert_eq!(sibling_result["workOrderId"], decoy);
    assert_eq!(sibling_result["submitted"]["deliverableId"], decoy_delivery["id"]);
    assert_ne!(sibling_result["submitted"]["deliverableId"], body["submitted"]["deliverableId"]);
    p.ok(p.post(&roster, &w.op, json!({"userId":inherited_id,"role":"member"})));
    assert_eq!(p.ok(p.get(&path, &inherited)), body); // actual member plus inherited Manage is eligible
    assert_eq!(p.get_with_headers(&path, None, &[]).0, 401);
    assert_eq!(p.get_with_headers(&path, Some(&t.nadia), &[]).1.iter().find(|(k,_)| k == "cache-control").unwrap().1, "no-store");

    p.ok(p.post(&step(&id, "revise"), &t.c.priya, with_reasons(&first, &["Synthetic reason not in preview"])));
    let revised = p.ok(p.get(&path, &t.sam));
    assert_eq!(revised["submitted"], body["submitted"]);
    assert_eq!(revised["verdict"]["decision"], "revision_requested");
    assert!(!revised.to_string().contains("Synthetic reason"));
    let second = send(&p, &t, &id, titled("New report, never included in preview"));
    let second_submitted = p.ok(p.get(&path, &t.sam));
    assert_eq!(second_submitted["revision"], 2);
    assert_eq!(second_submitted["verdict"], Value::Null);
    assert_ne!(second_submitted["submitted"], body["submitted"]);
    assert_ne!(binding(&second), quote);
    let accepted = p.ok(p.post(&step(&id, "accept"), &t.c.priya, binding(&second)));
    let at = accepted["deliverable"]["revisions"][1]["verdict"]["at"].as_i64().unwrap();

    // Tied timestamps can occur; the canonical step plus record/revision must decide identity.
    let stored_order = id.clone();
    let original = p.rt.block_on(store.read(move |tx| Ok(tx.deliverable_for_work_order(&stored_order)?.unwrap()))).unwrap();
    let mut tied = original.clone();
    let mut raw: Value = serde_json::from_str(&tied.body).unwrap();
    raw["revisions"][1]["submittedAt"] = json!(at);
    tied.body = raw.to_string();
    p.rt.block_on(store.write(move |tx| tx.put_deliverable(&tied))).unwrap();
    let before_tied = snapshot();
    let tied_result = p.ok(p.get(&path, &t.sam));
    assert_eq!(tied_result["submitted"], json!({
        "deliverableId":first["id"], "revision":2,"step":"delivery_submitted","at":at,
    }));
    assert_eq!(tied_result["verdict"], json!({
        "deliverableId":first["id"], "revision":2,"step":"delivery_reviewed","at":at,"decision":"accepted",
    }));
    assert_eq!(snapshot(), before_tied);
    assert_eq!(session(), token_before);

    p.ok(p.post(&format!("/workspaces/{}/members", w.support), &w.op, json!({"userId":t.sam_id,"role":"member"})));
    assert_eq!(p.get(&path, &t.sam), denied);
    assert_eq!(p.get(&format!("/work-orders/{id}/timeline"), &t.sam).0, 200);
    assert_eq!(p.delete(&format!("{roster}/{}", t.sam_id), &w.op).0, 200);
    assert_eq!(p.get(&path, &t.sam), denied);
}

#[test]
fn outgoing_shift_preview_reports_unreadable_source_without_storage_details() {
    let p = start();
    let t = teams(&p);
    let w = &t.c.w;
    let id = agreed(&p, &t);
    send(&p, &t, &id, delivery());
    let store = p.portal.as_ref().unwrap().state().store.clone();
    let subject = id.clone();
    let original = p.rt.block_on(store.read(move |tx| Ok(tx.deliverable_for_work_order(&subject)?.unwrap()))).unwrap();
    let mut corrupted = original;
    corrupted.body = "SYNTHETIC INTERNAL DATA".into();
    p.rt.block_on(store.write(move |tx| tx.put_deliverable(&corrupted))).unwrap();
    let (status,headers,body) = p.get_with_headers(&shift_preview_path(&w.org, &id, &w.support), Some(&t.sam), &[]);
    assert_eq!(status, 500);
    assert!(headers.iter().any(|(k,v)| k == "cache-control" && v == "no-store"));
    assert_eq!(body, mini_contract::MiniError::internal("The shift milestone preview could not be checked.").to_body());
}
