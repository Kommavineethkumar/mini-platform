//! Joint runs (Prompt 58): a requesting team proposes a ceiling and one named sponsoring workspace; the sponsor approves with the
//! estimate in front of them; the producing team reports mock usage; the run reconciles once, with no double charge and no
//! fallback payer. Runs against a real Portal on a disposable database.

use crate::common;
use common::*;
use serde_json::{json, Value};

struct Teams {
    c: Crew,
    finance: String,
    finance_admin: String,
    support_admin: String,
    order_id: String,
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
    let order_id = p.ok(p.post(&format!("/workspaces/{}/work-orders",w.eng),&c.priya,
        json!({"to":w.support,"objective":"Joint fixture work","acceptance":"Return a synthetic result"})))["order"]["id"].as_str().unwrap().to_owned();
    p.ok(p.post(&format!("/work-orders/{order_id}/accept"),&support_admin,json!({})));
    Teams { c, finance, finance_admin, support_admin, order_id }
}

fn proposal(t: &Teams, id: &str, ceiling: i64) -> Value {
    json!({
        "requestId": id,
        "workOrder": {"id": t.order_id, "requestingWorkspaceId": t.c.w.eng, "producingWorkspaceId": t.c.w.support},
        "sponsorWorkspaceId": t.finance,
        "ceilingMicros": ceiling,
        "estimate": {"model": "claude-sonnet-4-6", "inputTokens": 1000, "outputTokens": 500}
    })
}

fn done(attempt: &str, retry_of: Option<&str>, outcome: &str, micros_in: i64, out: i64) -> Value {
    json!({"attemptId": attempt, "retryOf": retry_of, "outcome": outcome, "model": "claude-sonnet-4-6",
           "usage": {"inputTokens": micros_in, "outputTokens": out}})
}

fn set_budget(p: &TestPortal, t: &Teams, micros: i64) {
    p.ok(p.put(&format!("/orgs/{}/gateway", t.c.w.org), &t.c.w.op, json!({"enabled": true, "providers": [{"kind": "anthropic", "secret": "sk-ant-test-0000"}], "workspaceBudgetsMicros": {t.finance.clone(): micros}})));
}

#[test]
fn sponsorship_is_bound_to_the_exact_accepted_portal_order() {
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    let route = path(org,"");
    let mut missing = proposal(&t,"phantom",50_000);
    missing["workOrder"]["id"] = json!("wo-missing");
    assert_eq!(p.post(&route,&t.c.priya,missing).0,404);
    let mut wrong_team = proposal(&t,"wrong-team",50_000);
    wrong_team["workOrder"]["producingWorkspaceId"] = json!(t.finance);
    assert_eq!(p.post(&route,&t.c.priya,wrong_team).0,404);
    let pending = p.ok(p.post(&format!("/workspaces/{}/work-orders",t.c.w.eng),&t.c.priya,
        json!({"to":t.c.w.support,"objective":"Joint fixture work","acceptance":"Return a synthetic result","key":"same-title-pending"})));
    let mut wrong_status = proposal(&t,"not-accepted",50_000);
    wrong_status["workOrder"]["id"] = pending["order"]["id"].clone();
    assert_eq!(p.post(&route,&t.c.priya,wrong_status).0,409);
    assert!(p.ok(p.get(&route,&t.finance_admin))["jointRuns"].as_array().unwrap().is_empty());

    let exact = proposal(&t,"exact-review",50_000);
    let proposed = p.ok(p.post(&route,&t.c.priya,exact.clone()));
    assert_eq!(proposed["jointRun"]["workOrder"]["id"],t.order_id);
    p.ok(p.post(&format!("/work-orders/{}/deliver",t.order_id),&t.support_admin,json!({"summary":"Fixture returned"})));
    assert_eq!(p.post(&path(org,"/exact-review/approve"),&t.finance_admin,json!({})).0,409);
    let viewed = p.ok(p.get(&path(org,"/exact-review"),&t.finance_admin))["jointRun"].clone();
    assert_eq!(viewed["state"],"proposed");
    assert_eq!(viewed["statement"]["reservedMicros"],0);
    assert_eq!(p.ok(p.post(&route,&t.c.priya,exact))["jointRun"]["id"],"exact-review");
    assert_eq!(p.ok(p.post(&path(org,"/exact-review/cancel"),&t.finance_admin,json!({})))["jointRun"]["state"],"cancelled");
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
    assert_eq!(run["estimate"]["basis"]["model"], "claude-sonnet-4-6");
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
    for k in ["statement", "estimate", "ceilingMicros", "sponsorWorkspace", "events", "settlementReview", "settlementReceipt"] {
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

#[test]
fn cancelled_reservation_requires_a_fresh_review_and_releases_only_once() {
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    let id = "/cancelled-reviewed";
    p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, &id[1..], 50_000)));
    let approve = p.ok(p.post(&path(org, &format!("{id}/approve")), &t.finance_admin, json!({})));
    let earlier = &approve["jointRun"]["settlementReview"];
    let cancelled = p.ok(p.post(&path(org, &format!("{id}/cancel")), &t.c.priya, json!({})));
    assert_eq!(cancelled["jointRun"]["statement"]["heldMicros"], 50_000);
    let after = &cancelled["jointRun"]["settlementReview"];
    assert!(after.is_string() && earlier != after);
    let route = path(org, &format!("{id}/reconcile-reviewed"));
    assert_eq!(p.post(&route, &t.support_admin, json!({"review":after})).0, 403);
    assert_eq!(p.post(&route, &t.finance_admin, json!({"review":earlier})).0, 409);
    let settled = p.ok(p.post(&route, &t.finance_admin, json!({"review":after})));
    assert_eq!(settled["jointRun"]["statement"]["releasedMicros"], 50_000);
    assert_eq!(settled["jointRun"]["statement"]["chargedMicros"], 0);
    assert_eq!(settled["jointRun"]["settlementReceipt"]["review"], *after);
    assert_eq!(p.ok(p.post(&route, &t.c.priya, json!({"review":after})))["changed"], false);
}

fn meter(p: &TestPortal, org: &str, who: &str, workspace: &str, cost: i64) -> (u16, Value) {
    p.post(&format!("/orgs/{org}/gateway/meter"), who, json!({
        "workspaceId":workspace, "model":"claude-sonnet-4-6", "inputTokens":1000, "outputTokens":500, "costMicros":cost,
    }))
}

#[test]
fn direct_metering_counts_a_joint_hold_until_settlement_and_only_the_charge_after() {
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    set_budget(&p, &t, 100_000);
    p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, "shared-cap", 80_000)));
    p.ok(p.post(&path(org, "/shared-cap/approve"), &t.finance_admin, json!({})));
    let (status, denied) = meter(&p, org, &t.finance_admin, &t.finance, 30_000);
    assert_eq!(status, 403, "{denied}");
    assert_eq!(denied["error"]["detail"]["scope"], "workspace");
    assert_eq!(denied["error"]["detail"]["spentMicros"], 80_000);
    let gw_path = format!("/orgs/{org}/gateway");
    let finance = p.ok(p.get(&gw_path, &t.finance_admin));
    assert_eq!(finance["usage"]["spentMicros"], 0);
    let org_capacity = &finance["usage"]["budgetCapacity"]["organization"];
    assert_eq!(org_capacity["jointReservedMicros"], 80_000);
    assert_eq!(org_capacity["committedMicros"], 80_000);
    assert!(org_capacity["availableMicros"].is_null());
    let mine = finance["usage"]["budgetCapacity"]["workspaces"].as_array().unwrap().iter()
        .find(|row| row["workspaceId"] == t.finance).unwrap();
    assert_eq!(mine["capacity"]["bookedMicros"], 0);
    assert_eq!(mine["capacity"]["availableMicros"], 20_000, "a reservation-only workspace must still be present");
    let neighbor = p.ok(p.get(&gw_path, &t.c.rahul));
    assert!(neighbor["usage"]["budgetCapacity"]["workspaces"].as_array().unwrap().iter()
        .all(|row| row["workspaceId"] != t.finance), "a workspace member cannot see Finance's breakdown");
    // With no org cap, the sponsoring workspace's hold does not bind a neighbor.
    assert_eq!(meter(&p, org, &t.c.priya, &t.c.w.eng, 30_000).0, 200);
    p.ok(p.post(&path(org, "/shared-cap/attempts"), &t.support_admin, done("fixture", None, "completed", 0, 1000)));
    let cancel = p.ok(p.post(&path(org, "/shared-cap/cancel"), &t.c.priya, json!({})));
    assert_eq!(meter(&p, org, &t.finance_admin, &t.finance, 30_000).0, 403);
    let checked = p.ok(p.post(&path(org, "/shared-cap/reconcile-reviewed"), &t.finance_admin,
        json!({"review":cancel["jointRun"]["settlementReview"]})));
    assert_eq!(checked["jointRun"]["statement"]["chargedMicros"], 15_000);
    assert_eq!(checked["jointRun"]["statement"]["releasedMicros"], 65_000);
    assert_eq!(meter(&p, org, &t.finance_admin, &t.finance, 85_000).0, 200);
    assert_eq!(meter(&p, org, &t.finance_admin, &t.finance, 1).0, 403);
    // Gateway's recorded usage is still just meter entries, not booked twice.
    let dashboard = p.ok(p.get(&gw_path, &t.c.w.op));
    assert_eq!(dashboard["usage"]["spentMicros"], 115_000);
    let mine = dashboard["usage"]["budgetCapacity"]["workspaces"].as_array().unwrap().iter()
        .find(|row| row["workspaceId"] == t.finance).unwrap();
    assert_eq!(mine["capacity"]["jointReservedMicros"], 0);
    assert_eq!(mine["capacity"]["jointSettledMicros"], 15_000);
    assert_eq!(mine["capacity"]["committedMicros"], 100_000);
    assert_eq!(mine["capacity"]["availableMicros"], 0);
}

#[test]
fn joint_approval_respects_the_org_cap_even_with_a_workspace_cap() {
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    p.ok(p.put(&format!("/orgs/{org}/gateway"), &t.c.w.op, json!({
        "enabled":true, "monthlyBudgetMicros":60_000,
        "providers":[{"kind":"anthropic","secret":"sk-ant-test-0000"}],
        "workspaceBudgetsMicros":{t.finance.clone():100_000},
    })));
    assert_eq!(meter(&p, org, &t.c.priya, &t.c.w.eng, 45_000).0, 200);
    let offer = p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, "org-ceiling", 50_000)));
    assert_eq!(offer["jointRun"]["workOrder"]["id"], t.order_id);
    let (status, denied) = p.post(&path(org, "/org-ceiling/approve"), &t.finance_admin, json!({}));
    assert_eq!(status, 403, "{denied}");
    assert_eq!(denied["error"]["detail"]["scope"], "org");
    assert_eq!(denied["error"]["detail"]["availableMicros"], 15_000);
    let still = p.ok(p.get(&path(org, "/org-ceiling"), &t.finance_admin));
    assert_eq!(still["jointRun"]["state"], "proposed");
    assert_eq!(still["jointRun"]["statement"]["reservedMicros"], 0);
    p.ok(p.post(&path(org, "/org-ceiling/cancel"), &t.c.priya, json!({})));
    p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, "exact-boundary", 15_000)));
    p.ok(p.post(&path(org, "/exact-boundary/approve"), &t.finance_admin, json!({})));
    let (status, denied) = meter(&p, org, &t.c.priya, &t.c.w.eng, 1);
    assert_eq!(status, 403);
    assert_eq!(denied["error"]["detail"]["scope"], "org");
}

#[test]
fn simultaneous_joint_approval_and_meter_cannot_both_take_the_same_capacity() {
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    set_budget(&p, &t, 100_000);
    p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, "competing", 80_000)));
    let gate = std::sync::Barrier::new(2);
    let (approve, booked) = std::thread::scope(|s| {
        let approve = s.spawn(|| {
            gate.wait();
            p.post(&path(org, "/competing/approve"), &t.finance_admin, json!({})).0
        });
        let booked = s.spawn(|| {
            gate.wait();
            meter(&p, org, &t.finance_admin, &t.finance, 30_000).0
        });
        (approve.join().unwrap(), booked.join().unwrap())
    });
    assert!(matches!((approve, booked), (200, 403) | (403, 200)));
    let run = p.ok(p.get(&path(org, "/competing"), &t.finance_admin));
    assert_eq!(run["jointRun"]["statement"]["reservedMicros"], if approve == 200 { 80_000 } else { 0 });
    let snapshot = p.ok(p.get(&format!("/orgs/{org}/gateway"), &t.c.w.op));
    assert_eq!(snapshot["usage"]["spentMicros"], if booked == 200 { 30_000 } else { 0 });
}

#[test]
fn waiting_gateway_estimates_reduce_joint_capacity_without_booking_usage() {
    use mini_portal::model::{GatewayRequestRow, UsageTotals};
    let p = start();
    let t = teams(&p);
    let org = &t.c.w.org;
    set_budget(&p, &t, 100_000);
    let person = p.ok(p.get("/me", &t.finance_admin));
    let now = mini_contract::now_ms();
    let store = &p.portal.as_ref().unwrap().state().store;
    store.write_blocking(|tx| tx.gateway_request_insert(&GatewayRequestRow {
        id: "fixture-p130-inflight".into(), org_id: org.clone(), workspace_id: t.finance.clone(),
        user_id: person["user"]["id"].as_str().unwrap().into(), at: now, updated_at: now,
        state: "waiting".into(), usage: UsageTotals { cost_micros: 40_000, ..Default::default() },
        ..Default::default()
    })).unwrap();
    p.ok(p.post(&path(org, ""), &t.c.priya, proposal(&t, "while-waiting", 70_000)));
    let (status, refused) = p.post(&path(org, "/while-waiting/approve"), &t.finance_admin, json!({}));
    assert_eq!(status, 403);
    assert_eq!(refused["error"]["detail"]["availableMicros"], 60_000);
    let waiting = p.ok(p.get(&format!("/orgs/{org}/gateway"), &t.finance_admin));
    let mine = waiting["usage"]["budgetCapacity"]["workspaces"].as_array().unwrap().iter()
        .find(|row| row["workspaceId"] == t.finance).unwrap();
    assert_eq!(mine["capacity"]["pendingMicros"], 40_000);
    assert_eq!(mine["capacity"]["bookedMicros"], 0);
    assert_eq!(mine["capacity"]["availableMicros"], 60_000);
    assert!(store.write_blocking(|tx| tx.gateway_request_finish("fixture-p130-inflight", "failed", Some("fixture"),
        &UsageTotals::default(), mini_contract::now_ms())).unwrap());
    p.ok(p.post(&path(org, "/while-waiting/approve"), &t.finance_admin, json!({})));
    assert_eq!(p.ok(p.get(&format!("/orgs/{org}/gateway"), &t.c.w.op))["usage"]["spentMicros"], 0);
}

#[test]
#[ignore = "requires offline Portal app dependencies"]
fn rendered_joint_run_chooses_the_exact_accepted_order() {
    let p = start();
    let t = teams(&p);
    let w = &t.c.w;
    set_budget(&p, &t, 100_000);
    let asker = p.ok(p.get("/me",&t.c.priya))["user"]["id"].as_str().unwrap().to_owned();
    let sponsor = p.ok(p.get("/me",&t.finance_admin))["user"]["id"].as_str().unwrap().to_owned();
    p.ok(p.post(&format!("/workspaces/{}/members",t.finance),&w.op,json!({"userId":asker,"role":"member"})));
    let make = |to: &str, key: &str| p.ok(p.post(&format!("/workspaces/{}/work-orders",w.eng),&t.c.priya,
        json!({"to":to,"objective":"Joint fixture work","acceptance":"Return a synthetic result","key":key})))["order"]["id"].as_str().unwrap().to_owned();
    let same_title = make(&t.finance,"joint-same-title-accepted");
    p.ok(p.post(&format!("/work-orders/{same_title}/accept"),&t.finance_admin,json!({})));
    let pending = make(&w.support,"joint-same-title-pending");
    let status = std::process::Command::new("corepack")
        .args(["pnpm","--filter","@mini-app/portal","exec","vitest","run","src/jointRun-ui.test.ts","-t","real Portal"])
        .current_dir(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../.."))
        .env("MINI_P58_PORTAL",&p.base).env("MINI_P58_ORG",&w.org)
        .env("MINI_P58_REQUESTER",&t.c.priya).env("MINI_P58_SPONSOR_TOKEN",&t.finance_admin)
        .env("MINI_P58_REQUESTER_ID",&asker).env("MINI_P58_SPONSOR_ID",&sponsor)
        .env("MINI_P58_PRODUCER_TOKEN",&t.support_admin)
        .env("MINI_P58_FROM",&w.eng).env("MINI_P58_TO",&w.support).env("MINI_P58_SPONSOR",&t.finance)
        .env("MINI_P58_ORDER",&t.order_id).env("MINI_P58_NEIGHBOR",&same_title)
        .env("MINI_P58_PENDING",&pending).status().unwrap();
    assert!(status.success());
    let listing = p.ok(p.get(&path(&w.org,""),&t.finance_admin));
    let rows = listing["jointRuns"].as_array().unwrap();
    assert_eq!(rows.len(),1);
    assert_eq!(rows[0]["workOrder"]["id"],t.order_id);
    assert_eq!(rows[0]["sponsorWorkspace"]["id"],t.finance);
    assert_eq!(rows[0]["ceilingMicros"],50_000);
    assert_eq!(rows[0]["statement"]["reservedMicros"],50_000);
    assert_eq!(rows[0]["state"],"reconciled");
    assert_eq!(rows[0]["statement"]["chargedMicros"],30_000);
    assert_eq!(rows[0]["statement"]["releasedMicros"],20_000);
    assert_eq!(rows[0]["statement"]["heldMicros"],0);
    assert_eq!(rows[0]["settlementReceipt"]["by"],sponsor);
    assert_eq!(rows[0]["events"].as_array().unwrap().iter().filter(|event| event["kind"] == "reconciled").count(),1);
    assert_eq!(rows[0]["events"].as_array().unwrap().iter().filter(|event| event["kind"] == "approved" && event["by"] == sponsor).count(),1);
}
