//! Joint runs (Prompt 58): a requesting team proposes a ceiling and one named sponsoring workspace; the sponsor approves with the
//! estimate in front of them; the producing team reports mock usage; the run reconciles once, with no double charge and no
//! fallback payer. Runs against a real Portal on a disposable database.

mod common;
use common::*;
use serde_json::{json, Value};

struct Teams {
    c: Crew,
    finance: String,
    finance_admin: String,
    support_admin: String,
}

fn path(org: &str, rest: &str) -> String {
    format!("/orgs/{org}/joint-runs{rest}")
}

/// Engineering (priya) requests, Finance (fiona) sponsors, Support (sam) produces.
fn teams(p: &TestPortal) -> Teams {
    let c = crew(p);
    let w = &c.w;
    let finance = p.ok(p.post(&format!("/orgs/{}/workspaces", w.org), &w.op, json!({"name": "Finance"})))["workspace"]["id"].as_str().unwrap().to_string();
    let admin = |email: &str, ws: &str| {
        let (t, id) = p.join(&w.op, &w.org, email, "member", &[ws]);
        p.ok(p.put(&format!("/workspaces/{ws}/members"), &w.op, json!({"members": [{"userId": id, "role": "admin"}]})));
        t
    };
    let finance_admin = admin("fiona@acme.test", &finance);
    let support_admin = admin("sam@acme.test", &w.support);
    Teams { c, finance, finance_admin, support_admin }
}

fn proposal(t: &Teams, id: &str, ceiling: i64) -> Value {
    json!({
        "requestId": id,
        "workOrder": {"id": "wo-7", "requestingWorkspaceId": t.c.w.eng, "producingWorkspaceId": t.c.w.support},
        "sponsorWorkspaceId": t.finance,
        "ceilingMicros": ceiling,
        "estimate": {"model": "claude-sonnet-5-5", "inputTokens": 1000, "outputTokens": 500}
    })
}

fn done(attempt: &str, retry_of: Option<&str>, outcome: &str, micros_in: i64, out: i64) -> Value {
    json!({"attemptId": attempt, "retryOf": retry_of, "outcome": outcome, "model": "claude-sonnet-5-5",
           "usage": {"inputTokens": micros_in, "outputTokens": out}})
}

fn set_budget(p: &TestPortal, t: &Teams, micros: i64) {
    p.ok(p.put(&format!("/orgs/{}/gateway", t.c.w.org), &t.c.w.op, json!({"enabled": true, "providers": [{"kind": "anthropic", "secret": "sk-ant-test-0000"}], "workspaceBudgetsMicros": {t.finance.clone(): micros}})));
}

#[test]
fn two_owners_agree_who_pays_and_reconcile_once() {
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    set_budget(&p, &t, 1_000_000);

    let proposed = p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, "jr-1", 50_000)));
    let run = &proposed["jointRun"];
    assert_eq!(run["state"], "proposed");
    // the requester sees the money; the estimate carries its basis (no gap)
    assert_eq!(run["estimate"]["micros"], 10_500);
    assert_eq!(run["estimate"]["basis"]["model"], "claude-sonnet-5-5");
    // the same request id again is the same run
    assert_eq!(p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, "jr-1", 50_000)))["jointRun"]["id"], "jr-1");

    // only the sponsor can approve; the requester and the producer cannot
    assert_eq!(p.post(&path(org, "/jr-1/approve"), &t.c.priya, json!({})).0, 403);
    assert_eq!(p.post(&path(org, "/jr-1/approve"), &t.support_admin, json!({})).0, 403);

    // the sponsor sees estimate, basis and capacity before approving
    let seen = p.ok(p.get(&path(org, "/jr-1"), &t.finance_admin));
    assert_eq!(seen["jointRun"]["capacity"]["fits"], true);
    assert_eq!(seen["jointRun"]["estimate"]["basis"]["rates"]["inputMicrosPerMtok"], 3_000_000);
    let approved = p.ok(p.post(&path(org, "/jr-1/approve"), &t.finance_admin, json!({})));
    assert_eq!(approved["jointRun"]["statement"]["reservedMicros"], 50_000);
    // approving again is a no-op
    assert_eq!(p.ok(p.post(&path(org, "/jr-1/approve"), &t.finance_admin, json!({})))["changed"], false);

    // the producer reports usage: attempt a1 fails, a2 retries it, a2 reported twice
    let a1 = p.ok(p.post(&path(org, "/jr-1/attempts"), &t.support_admin, done("a1", None, "failed", 1000, 100)));
    assert_eq!(a1["changed"], true);
    p.ok(p.post(&path(org, "/jr-1/attempts"), &t.support_admin, done("a2", Some("a1"), "completed", 1000, 500)));
    let again = p.ok(p.post(&path(org, "/jr-1/attempts"), &t.support_admin, done("a2", Some("a1"), "completed", 1000, 500)));
    assert_eq!(again["changed"], false);
    // a requester cannot report usage
    assert_eq!(p.post(&path(org, "/jr-1/attempts"), &t.c.priya, done("a3", None, "completed", 1, 1)).0, 403);

    let rec = p.ok(p.post(&path(org, "/jr-1/reconcile"), &t.finance_admin, json!({})));
    let st = &rec["jointRun"]["statement"];
    // a1: 3_000 + 1_500 = 4_500, a2: 3_000 + 7_500 = 10_500 -> 15_000 settled once, the rest released
    assert_eq!(st["settledMicros"], 15_000);
    assert_eq!(st["chargedMicros"], 15_000);
    assert_eq!(st["releasedMicros"], 35_000);
    assert_eq!(st["heldMicros"], 0);
    assert_eq!(rec["jointRun"]["state"], "reconciled");
    assert_eq!(p.ok(p.post(&path(org, "/jr-1/reconcile"), &t.c.priya, json!({})))["changed"], false);
    // nothing more can be booked
    assert_eq!(p.post(&path(org, "/jr-1/attempts"), &t.support_admin, done("a9", None, "completed", 1, 1)).0, 409);

    // the producer sees the work and no money; strangers do not see the run at all
    let prod = p.ok(p.get(&path(org, "/jr-1"), &t.support_admin))["jointRun"].clone();
    for k in ["statement", "estimate", "ceilingMicros", "sponsorWorkspace", "events"] {
        assert!(prod.get(k).is_none(), "{k} must not reach the producer");
    }
    assert!(prod["attempts"][0].get("costMicros").is_none());
    assert_eq!(p.get(&path(org, "/jr-1"), &t.c.outsider).0, 404);
    assert!(p.ok(p.get(&path(org, ""), &t.c.outsider))["jointRuns"].as_array().unwrap().is_empty());
}

#[test]
fn a_declined_sponsor_or_one_without_capacity_never_falls_back_to_another_payer() {
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    set_budget(&p, &t, 20_000);

    p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, "jr-2", 50_000)));
    // the ceiling does not fit the sponsor's workspace budget: refused, nothing reserved, and the run stays proposed
    let (code, err) = p.post(&path(org, "/jr-2/approve"), &t.finance_admin, json!({}));
    assert_eq!(code, 403, "{err}");
    let seen = p.ok(p.get(&path(org, "/jr-2"), &t.finance_admin))["jointRun"].clone();
    assert_eq!(seen["state"], "proposed");
    assert_eq!(seen["capacity"]["fits"], false);
    assert_eq!(p.post(&path(org, "/jr-2/attempts"), &t.support_admin, done("a1", None, "completed", 1, 1)).0, 409);
    // the refusal is kept: one event, one audit row with the ceiling and the shortfall, nothing reserved; pressing again adds nothing
    assert_eq!(p.post(&path(org, "/jr-2/approve"), &t.finance_admin, json!({})).0, 403);
    let seen = p.ok(p.get(&path(org, "/jr-2"), &t.finance_admin))["jointRun"].clone();
    let blocked = seen["events"].as_array().unwrap().iter().filter(|e| e["kind"] == "capacity_blocked").count();
    assert_eq!(blocked, 1);
    assert_eq!(seen["statement"]["reservedMicros"], 0);
    assert_eq!(seen["statement"]["chargedMicros"], 0);
    let audit = p.ok(p.get(&format!("/orgs/{org}/audit?action=joint_run.capacity_blocked"), &t.c.w.op));
    let rows: Vec<&Value> = audit["entries"].as_array().or(audit["audit"].as_array()).or(audit["rows"].as_array()).expect("audit rows").iter().collect();
    assert_eq!(rows.len(), 1, "{audit}");
    let d = &rows[0]["detail"];
    assert_eq!((d["runId"].clone(), d["ceilingMicros"].clone(), d["availableMicros"].clone(), d["shortfallMicros"].clone()), (json!("jr-2"), json!(50_000), json!(20_000), json!(30_000)));
    assert!(!d.to_string().contains("prompt"));

    // a decline is final and carries a note; there is no fallback and approving later does not revive it
    let d = p.ok(p.post(&path(org, "/jr-2/decline"), &t.finance_admin, json!({"decision": "decline", "note": "Not this quarter"})));
    assert_eq!(d["jointRun"]["state"], "declined");
    assert_eq!(p.post(&path(org, "/jr-2/approve"), &t.finance_admin, json!({})).0, 409);
    assert_eq!(p.post(&path(org, "/jr-2/attempts"), &t.support_admin, done("a1", None, "completed", 1, 1)).0, 409);
    // the gateway ledger shows nobody was charged
    let usage = p.ok(p.get(&format!("/orgs/{org}/gateway"), &t.c.w.op))["usage"].clone();
    assert_eq!(usage["costMicros"].as_i64().unwrap_or(0), 0);
}

#[test]
fn a_missing_price_is_shown_as_a_gap_and_confidential_inputs_are_refused() {
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    let mut unknown = proposal(&t, "jr-3", 50_000);
    unknown["estimate"] = json!({});
    let run = p.ok(p.post(&path(org, ""), &t.c.priya, unknown))["jointRun"].clone();
    assert!(run["estimate"]["micros"].is_null());
    assert!(!run["estimate"]["gap"].is_null());

    // a prompt (or any unknown field) is refused by name, and the text is never echoed back
    let mut leaky = proposal(&t, "jr-4", 50_000);
    leaky["prompt"] = json!("the customer's confidential brief");
    let (code, err) = p.post(&path(org, ""), &t.c.priya, leaky);
    assert_eq!(code, 400);
    assert!(!err.to_string().contains("confidential brief"));

    // a producer outside the requesting team cannot open a run for it
    assert_eq!(p.post(&path(org, ""), &t.support_admin, proposal(&t, "jr-5", 50_000)).0, 403);

    // an attempt whose model has no price books a gap, not an invented charge
    p.ok(p.post(&path(org, "/jr-3/approve"), &t.finance_admin, json!({})));
    let mut odd = done("a1", None, "completed", 1000, 500);
    odd["model"] = json!("acme-internal-7b");
    p.ok(p.post(&path(org, "/jr-3/attempts"), &t.support_admin, odd));
    let st = p.ok(p.get(&path(org, "/jr-3"), &t.finance_admin))["jointRun"]["statement"].clone();
    assert_eq!(st["gaps"], 1);
    assert_eq!(st["complete"], false);
    assert_eq!(st["settledMicros"], 0);
    assert_eq!(p.post(&path(org, "/jr-3/reconcile"), &t.finance_admin, json!({})).0, 409);
}
