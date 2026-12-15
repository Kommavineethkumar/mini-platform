//! Prompt 59: a blocked cross-team job reaches one human who may act, once, without a silent change of authority.
//! Rules are tested through the service with a fixture clock (no sleeps); the routes get one end-to-end pass.

mod common;
use common::*;
use mini_contract::{ErrorCode, MiniError};
use mini_portal::service::blocked_escalation as be;
use mini_portal::store::Tx;
use serde_json::{json, Value};

const DEADLINE: i64 = 1_000_000;
const HOUR: i64 = 3_600_000;

struct Cast {
    p: TestPortal,
    org: String,
    eng: String,     // the deciding team
    support: String, // the requesting team
    finance: String, // an unrelated team
    op: String,
    priya: String, // ws admin of Engineering: qualifies for approvals
    priya_id: String,
    fiona: String, // ws admin of Engineering: qualifies
    fiona_id: String,
    rahul: String, // plain member of Engineering: does not qualify
    rahul_id: String,
    olga: String, // member of Support (requester team)
    fran: String, // member of Finance only
}

fn cast() -> Cast {
    let p = start();
    let w = world(&p);
    let finance = p.ok(p.post(&format!("/orgs/{}/workspaces", w.org), &w.op, json!({"name": "Finance"})))["workspace"]["id"].as_str().unwrap().to_string();
    let admin_of = |p: &TestPortal, token: &str, id: &str| p.ok(p.post(&format!("/workspaces/{}/members", w.eng), token, json!({"userId": id, "role": "admin"})));
    let (priya, priya_id) = p.join(&w.op, &w.org, "priya@acme.test", "member", &[&w.eng]);
    admin_of(&p, &w.op, &priya_id);
    let (fiona, fiona_id) = p.join(&w.op, &w.org, "fiona@acme.test", "member", &[&w.eng]);
    admin_of(&p, &w.op, &fiona_id);
    let (rahul, rahul_id) = p.join(&w.op, &w.org, "rahul@acme.test", "member", &[&w.eng]);
    let (olga, _) = p.join(&w.op, &w.org, "olga@acme.test", "member", &[&w.support]);
    let (fran, _) = p.join(&w.op, &w.org, "fran@acme.test", "member", &[&finance]);
    Cast { p, org: w.org, eng: w.eng, support: w.support, finance, op: w.op, priya, priya_id, fiona, fiona_id, rahul, rahul_id, olga, fran }
}

impl Cast {
    fn run<T: Send + 'static>(&self, f: impl FnOnce(&mut dyn Tx) -> mini_contract::MiniResult<T> + Send + 'static) -> mini_contract::MiniResult<T> {
        self.p.rt.block_on(self.p.portal.as_ref().unwrap().state().store.write(f))
    }
    /// Calls a service function as the user with the token's account.
    fn as_user<T: Send + 'static>(&self, token: &str, f: impl FnOnce(&mut dyn Tx, &mini_portal::model::User) -> mini_contract::MiniResult<T> + Send + 'static) -> mini_contract::MiniResult<T> {
        let me = self.p.ok(self.p.get("/me", token))["user"]["id"].as_str().unwrap().to_string();
        self.run(move |tx| {
            let u = tx.user_by_id(&me)?.unwrap();
            f(tx, &u)
        })
    }
    fn owners(&self, primary: &str, fallback: &str) {
        let (org, eng, support, op) = (self.org.clone(), self.eng.clone(), self.support.clone(), self.op.clone());
        let (pr, fb) = (primary.to_string(), fallback.to_string());
        self.as_user(&op, move |tx, u| {
            be::put_work_order(tx, u, &org, "wo_1", json!({"requesterWorkspaceId": support, "deciderWorkspaceId": eng, "primaryUserId": pr, "fallbackUserId": fb}), 1)
        })
        .unwrap();
        let (org, op) = (self.org.clone(), self.op.clone());
        self.as_user(&op, move |tx, u| be::register_decision(tx, u, &org, "wo_1", json!({"decisionRef": "d1", "kind": "approval", "deadlineAt": DEADLINE}), 2))
            .unwrap();
    }
    fn decision_id(&self) -> String {
        let (org, op) = (self.org.clone(), self.op.clone());
        let v = self.as_user(&op, move |tx, u| be::list(tx, u, &org, Some("wo_1"), false, 0)).unwrap();
        v["decisions"][0]["id"].as_str().unwrap().to_string()
    }
    fn wake(&self, now: i64) -> Value {
        let org = self.org.clone();
        self.run(move |tx| {
            let org = tx.org_by_id(&org)?.unwrap().id;
            be::wake(tx, &org, now)
        })
        .unwrap()
    }
    fn view(&self, token: &str, now: i64) -> Value {
        let (org, t) = (self.org.clone(), token.to_string());
        let _ = &t;
        self.as_user(token, move |tx, u| be::list(tx, u, &org, Some("wo_1"), false, now)).unwrap()["decisions"][0].clone()
    }
    fn audit_count(&self, action: &str) -> usize {
        let (org, action) = (self.org.clone(), action.to_string());
        self.run(move |tx| {
            let rows = tx.audit(&mini_portal::model::AuditQuery { org_id: Some(org), limit: 1000, ..Default::default() })?;
            Ok(rows.iter().filter(|r| r.action == action).count())
        })
        .unwrap()
    }
}

fn code(e: &MiniError) -> String {
    e.detail.as_ref().and_then(|d| d["code"].as_str()).unwrap_or_default().to_string()
}

#[test]
fn nothing_happens_before_the_deadline_and_one_wake_routes_to_the_present_primary() {
    let c = cast();
    c.owners(&c.priya_id, &c.fiona_id);
    assert_eq!(c.wake(DEADLINE - 1)["created"].as_array().unwrap().len(), 0);
    let d = c.view(&c.priya, DEADLINE - 1);
    assert_eq!(d["blocked"], false);
    assert!(d["escalation"].is_null());

    assert_eq!(c.wake(DEADLINE)["created"].as_array().unwrap().len(), 1);
    let d = c.view(&c.priya, DEADLINE + HOUR);
    assert_eq!(d["blocked"], true);
    assert_eq!(d["blockedReason"]["code"], "decision_overdue");
    assert_eq!(d["blockedReason"]["waitingOn"]["name"], "Engineering");
    assert_eq!(d["blockedReason"]["requestedBy"]["name"], "Support");
    assert_eq!(d["escalation"]["routedTo"]["id"], c.priya_id.as_str());
    assert_eq!(d["escalation"]["role"], "primary");
    assert_eq!(d["escalation"]["state"], "routed");
}

#[test]
fn repeated_wakes_create_one_escalation_and_time_never_approves() {
    let c = cast();
    c.owners(&c.priya_id, &c.fiona_id);
    for i in 0..5 {
        c.wake(DEADLINE + i * HOUR);
    }
    // a month later, still nothing decided and still one notice
    for i in 0..3 {
        c.wake(DEADLINE + 720 * HOUR + i);
    }
    assert_eq!(c.audit_count("escalation.created"), 1);
    assert_eq!(c.audit_count("escalation.rerouted"), 0);
    let d = c.view(&c.priya, DEADLINE + 720 * HOUR);
    assert_eq!(d["status"], "pending");
    assert!(d["resolution"].is_null());
    assert_eq!(d["escalation"]["routeCount"], 1);
    assert_eq!(c.audit_count("decision.resolved"), 0);
}

#[test]
fn an_absent_primary_sends_it_to_the_fallback_who_qualifies_and_it_says_why() {
    let c = cast();
    c.owners(&c.priya_id, &c.fiona_id);
    let (org, priya) = (c.org.clone(), c.priya.clone());
    c.as_user(&priya, move |tx, u| be::set_primary_away(tx, u, &org, "wo_1", true, 10)).unwrap();
    c.wake(DEADLINE);
    let d = c.view(&c.olga, DEADLINE);
    assert_eq!(d["escalation"]["routedTo"]["id"], c.fiona_id.as_str());
    assert_eq!(d["escalation"]["role"], "fallback");
    assert_eq!(d["escalation"]["reason"], "primary_away");
    assert_eq!(c.audit_count("escalation.primary_away"), 1);
}

#[test]
fn a_fallback_who_does_not_qualify_gets_nothing_and_cannot_decide() {
    let c = cast();
    // Rahul is named fallback but is only a member of the deciding team
    c.owners(&c.priya_id, &c.rahul_id);
    let (org, priya) = (c.org.clone(), c.priya.clone());
    c.as_user(&priya, move |tx, u| be::set_primary_away(tx, u, &org, "wo_1", true, 10)).unwrap();
    c.wake(DEADLINE);
    let d = c.view(&c.priya, DEADLINE);
    assert_eq!(d["escalation"]["state"], "unrouted");
    assert_eq!(d["escalation"]["reason"], "no_eligible_owner");
    assert!(d["escalation"]["routedTo"].is_null());
    let id = c.decision_id();
    let err = c.as_user(&c.rahul, move |tx, u| be::resolve(tx, u, &id, "approved", DEADLINE + 1)).unwrap_err();
    assert_eq!(err.code, ErrorCode::Forbidden);
    assert_eq!(code(&err), "escalation_not_eligible");
    assert_eq!(c.view(&c.priya, DEADLINE + 2)["status"], "pending");
}

#[test]
fn a_fallback_who_loses_access_cannot_act_and_the_job_moves_visibly_to_whoever_still_qualifies() {
    let c = cast();
    c.owners(&c.priya_id, &c.fiona_id);
    let (org, priya) = (c.org.clone(), c.priya.clone());
    c.as_user(&priya, move |tx, u| be::set_primary_away(tx, u, &org, "wo_1", true, 10)).unwrap();
    c.wake(DEADLINE);
    assert_eq!(c.view(&c.priya, DEADLINE)["escalation"]["routedTo"]["id"], c.fiona_id.as_str());

    // Fiona is demoted from team admin before she picks it up
    c.p.ok(c.p.post(&format!("/workspaces/{}/members", c.eng), &c.op, json!({"userId": c.fiona_id, "role": "member"})));
    let id = c.decision_id();
    let id2 = id.clone();
    let err = c.as_user(&c.fiona, move |tx, u| be::acknowledge(tx, u, &id, DEADLINE + 1)).unwrap_err();
    assert_eq!(code(&err), "escalation_not_eligible");
    let err = c.as_user(&c.fiona, move |tx, u| be::resolve(tx, u, &id2, "approved", DEADLINE + 1)).unwrap_err();
    assert_eq!(code(&err), "escalation_not_eligible");

    // with the primary back, the next wake hands it over once, visibly and in the audit trail
    let (org, priya) = (c.org.clone(), c.priya.clone());
    c.as_user(&priya, move |tx, u| be::set_primary_away(tx, u, &org, "wo_1", false, 20)).unwrap();
    assert_eq!(c.wake(DEADLINE + 2)["rerouted"].as_array().unwrap().len(), 1);
    c.wake(DEADLINE + 3);
    let d = c.view(&c.olga, DEADLINE + 3);
    assert_eq!(d["escalation"]["routedTo"]["id"], c.priya_id.as_str());
    assert_eq!(d["escalation"]["routeCount"], 2);
    assert_eq!(c.audit_count("escalation.rerouted"), 1);
    assert_eq!(c.audit_count("escalation.created"), 1);
}

#[test]
fn losing_access_with_nobody_left_makes_it_unrouted_not_silently_someone_elses() {
    let c = cast();
    c.owners(&c.priya_id, &c.fiona_id);
    for (token_id, _) in [(&c.priya_id, ()), (&c.fiona_id, ())] {
        c.p.ok(c.p.post(&format!("/workspaces/{}/members", c.eng), &c.op, json!({"userId": token_id, "role": "member"})));
    }
    c.wake(DEADLINE);
    let d = c.view(&c.olga, DEADLINE);
    assert_eq!(d["escalation"]["state"], "unrouted");
    assert_eq!(d["blocked"], true);
}

#[test]
fn a_late_response_after_another_owner_resolved_is_rejected_and_changes_nothing() {
    let c = cast();
    c.owners(&c.priya_id, &c.fiona_id);
    let (org, priya) = (c.org.clone(), c.priya.clone());
    c.as_user(&priya, move |tx, u| be::set_primary_away(tx, u, &org, "wo_1", true, 10)).unwrap();
    c.wake(DEADLINE);
    let id = c.decision_id();

    // the primary comes back and decides before the fallback does
    let idp = id.clone();
    let done = c.as_user(&c.priya, move |tx, u| be::resolve(tx, u, &idp, "rejected", DEADLINE + 5)).unwrap();
    assert_eq!(done["decision"]["resolution"]["outcome"], "rejected");
    let before = c.audit_count("decision.resolved");

    for attempt in 0..2 {
        let idf = id.clone();
        let err = if attempt == 0 {
            c.as_user(&c.fiona, move |tx, u| be::resolve(tx, u, &idf, "approved", DEADLINE + 9)).unwrap_err()
        } else {
            c.as_user(&c.fiona, move |tx, u| be::acknowledge(tx, u, &idf, DEADLINE + 9)).unwrap_err()
        };
        assert_eq!(err.code, ErrorCode::Conflict);
        assert_eq!(code(&err), "escalation_already_resolved");
        let d = err.detail.unwrap();
        assert_eq!(d["resolvedBy"]["id"], c.priya_id.as_str());
        assert_eq!(d["outcome"], "rejected");
    }
    let d = c.view(&c.olga, DEADLINE + 10);
    assert_eq!(d["resolution"]["outcome"], "rejected");
    assert_eq!(d["resolution"]["by"]["id"], c.priya_id.as_str());
    assert!(d["escalation"]["acknowledgedAt"].is_null());
    assert_eq!(d["blocked"], false);
    assert_eq!(c.audit_count("decision.resolved"), before);
    assert_eq!(c.audit_count("escalation.acknowledged"), 0);
    // later wakes leave a resolved decision alone
    assert_eq!(c.wake(DEADLINE + 100 * HOUR)["created"].as_array().unwrap().len(), 0);
}

#[test]
fn acknowledgement_is_visible_to_both_teams_without_exposing_private_content() {
    let c = cast();
    c.owners(&c.priya_id, &c.fiona_id);
    c.wake(DEADLINE);
    let id = c.decision_id();
    // only the person it was routed to can acknowledge
    let idf = id.clone();
    let err = c.as_user(&c.fiona, move |tx, u| be::acknowledge(tx, u, &idf, DEADLINE + 1)).unwrap_err();
    assert_eq!(code(&err), "escalation_not_routed_to_you");
    let (idp, idp2) = (id.clone(), id.clone());
    c.as_user(&c.priya, move |tx, u| be::acknowledge(tx, u, &idp, DEADLINE + 2)).unwrap();
    // acknowledging again is harmless: the first one stands, one audit row
    let again = c.as_user(&c.priya, move |tx, u| be::acknowledge(tx, u, &idp2, DEADLINE + 50)).unwrap();
    assert_eq!(again["decision"]["escalation"]["acknowledgedAt"], DEADLINE + 2);
    assert_eq!(c.audit_count("escalation.acknowledged"), 1);

    for who in [&c.priya, &c.olga] {
        let d = c.view(who, DEADLINE + 3);
        assert_eq!(d["escalation"]["state"], "acknowledged");
        assert_eq!(d["escalation"]["acknowledgedBy"]["id"], c.priya_id.as_str());
        assert!(!d.to_string().contains("@acme.test"), "emails must not appear");
    }
    // a team that is party to neither side sees nothing
    let (org, fran) = (c.org.clone(), c.fran.clone());
    let v = c.as_user(&fran, move |tx, u| be::list(tx, u, &org, None, false, DEADLINE + 3)).unwrap();
    assert_eq!(v["decisions"].as_array().unwrap().len(), 0);
    let _ = &c.finance;
}

#[test]
fn only_the_deciding_teams_admin_names_owners_and_the_teams_never_change() {
    let c = cast();
    let (org, eng, support, olga) = (c.org.clone(), c.eng.clone(), c.support.clone(), c.olga.clone());
    let body = json!({"requesterWorkspaceId": support, "deciderWorkspaceId": eng, "primaryUserId": c.priya_id});
    let b2 = body.clone();
    // the requesting team cannot see the deciding team's workspace at all; a plain member of it can see but not name owners
    let org2 = org.clone();
    let b3 = b2.clone();
    let err = c.as_user(&olga, move |tx, u| be::put_work_order(tx, u, &org2, "wo_1", b3, 1)).unwrap_err();
    assert_eq!(err.code, ErrorCode::NotFound);
    let err = c.as_user(&c.rahul, move |tx, u| be::put_work_order(tx, u, &org, "wo_1", b2, 1)).unwrap_err();
    assert_eq!(err.code, ErrorCode::Forbidden);
    c.owners(&c.priya_id, &c.fiona_id);
    // swapping the teams later is refused
    let (org, op) = (c.org.clone(), c.op.clone());
    let swapped = json!({"requesterWorkspaceId": c.eng, "deciderWorkspaceId": c.support});
    let err = c.as_user(&op, move |tx, u| be::put_work_order(tx, u, &org, "wo_1", swapped, 5)).unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidInput);
    // an owner must belong to the deciding team, and be a different person from the fallback
    let (org, op, olga_id) = (c.org.clone(), c.op.clone(), c.p.ok(c.p.get("/me", &c.olga))["user"]["id"].as_str().unwrap().to_string());
    let err = c.as_user(&op, move |tx, u| be::put_work_order(tx, u, &org, "wo_1", json!({"fallbackUserId": olga_id}), 6)).unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidInput);
    let (org, op, pid) = (c.org.clone(), c.op.clone(), c.priya_id.clone());
    let err = c.as_user(&op, move |tx, u| be::put_work_order(tx, u, &org, "wo_1", json!({"fallbackUserId": pid}), 7)).unwrap_err();
    assert_eq!(err.code, ErrorCode::InvalidInput);
    assert_eq!(c.audit_count("escalation.owners_set"), 1);
}

#[test]
fn the_routes_carry_the_whole_flow_and_a_late_call_is_a_typed_409() {
    let c = cast();
    let p = &c.p;
    let base = format!("/orgs/{}", c.org);
    p.ok(p.put(
        &format!("{base}/work-orders/wo_9/escalation-owners"),
        &c.op,
        json!({"requesterWorkspaceId": c.support, "deciderWorkspaceId": c.eng, "primaryUserId": c.priya_id, "fallbackUserId": c.fiona_id}),
    ));
    let reg = p.ok(p.post(&format!("{base}/work-orders/wo_9/decisions"), &c.op, json!({"decisionRef": "d1", "kind": "approval", "deadlineAt": 1})));
    let id = reg["decision"]["id"].as_str().unwrap().to_string();
    // registering again is the same decision
    let again = p.ok(p.post(&format!("{base}/work-orders/wo_9/decisions"), &c.op, json!({"decisionRef": "d1", "kind": "approval", "deadlineAt": 1})));
    assert_eq!(again["decision"]["id"], id.as_str());

    assert_eq!(p.post(&format!("{base}/escalations/wake"), &c.rahul, json!({})).0, 403);
    for _ in 0..3 {
        p.ok(p.post(&format!("{base}/escalations/wake"), &c.op, json!({})));
    }
    let mine = p.ok(p.get(&format!("{base}/blocked-decisions?routedToMe=true"), &c.priya));
    assert_eq!(mine["decisions"].as_array().unwrap().len(), 1);
    assert_eq!(mine["decisions"][0]["blocked"], true);
    assert_eq!(p.ok(p.get(&format!("{base}/blocked-decisions?routedToMe=true"), &c.fiona))["decisions"].as_array().unwrap().len(), 0);

    p.ok(p.post(&format!("/blocked-decisions/{id}/acknowledge"), &c.priya, json!({})));
    assert_eq!(p.post(&format!("/blocked-decisions/{id}/resolve"), &c.priya, json!({"outcome": "maybe"})).0, 400);
    p.ok(p.post(&format!("/blocked-decisions/{id}/resolve"), &c.fiona, json!({"outcome": "approved"})));
    let late = p.post(&format!("/blocked-decisions/{id}/resolve"), &c.priya, json!({"outcome": "rejected"}));
    assert_eq!(late.0, 409);
    assert_eq!(late.1["error"]["detail"]["code"], "escalation_already_resolved");
    assert_eq!(late.1["error"]["detail"]["outcome"], "approved");
    assert_eq!(p.post(&format!("/blocked-decisions/{id}/resolve"), &c.rahul, json!({"outcome": "approved"})).0, 403);
    let all = p.ok(p.get(&format!("{base}/blocked-decisions"), &c.olga));
    assert_eq!(all["decisions"][0]["resolution"]["outcome"], "approved");
}

#[test]
fn decision_access_checks_only_the_exact_acknowledged_holder_without_writes() {
    let c = cast();
    let p = &c.p;
    c.owners(&c.priya_id, &c.fiona_id);
    c.wake(DEADLINE);
    let id = c.decision_id();
    let order = format!("/orgs/{}/work-orders/wo_1", c.org);
    let route = |org: &str, wo: &str, chosen: &str, workspace: &str, escalated: i64, generation: i64, at: i64| {
        format!("/orgs/{org}/work-orders/{wo}/blocked-decisions/{chosen}/decision-access?deciderWorkspaceId={workspace}&escalatedAt={escalated}&routeCount={generation}&acknowledgedAt={at}")
    };
    let ack_path = format!("/blocked-decisions/{id}/acknowledge");
    let acked = p.ok(p.post(&ack_path, &c.priya, json!({})));
    let ack = acked["decision"]["escalation"]["acknowledgedAt"].as_i64().unwrap();
    let path = route(&c.org, "wo_1", &id, &c.eng, DEADLINE, 1, ack);

    // A deliberately stale-but-unexpired manager token remains usable without a sliding session write.
    // TestPortal owns this temporary DB and all identities are synthetic.
    let db = rusqlite::Connection::open(p._dir.as_ref().unwrap().path().join("portal.db")).unwrap();
    db.busy_timeout(std::time::Duration::from_secs(2)).unwrap();
    let manager = mini_portal::service::hash_token(&c.fiona);
    db.execute("UPDATE tokens SET last_used_at = 1 WHERE token_hash = ?1", [&manager]).unwrap();
    let session = || db.query_row("SELECT last_used_at, expires_at FROM tokens WHERE token_hash = ?1", [&manager], |row| {
        Ok((row.get::<_, i64>(0)?, row.get::<_, i64>(1)?))
    }).unwrap();
    let session_before = session();
    assert_eq!(session_before.0, 1);
    let snapshot = || {
        let (org, id) = (c.org.clone(), id.clone());
        p.rt.block_on(p.portal.as_ref().unwrap().state().store.read(move |tx| {
            Ok((tx.esc_decision(&id)?, tx.esc_work_order(&org, "wo_1")?,
                tx.audit(&mini_portal::model::AuditQuery { org_id: Some(org), limit: 1000, ..Default::default() })?
                    .into_iter().map(|row| row.id).collect::<Vec<_>>()))
        })).unwrap()
    };
    let assert_status = |token: &str, expected| {
        let (status, headers, body) = p.get_with_headers(&path, Some(token), &[]);
        assert_eq!(status, 200, "authorized exact acknowledged decision should return its current decision access: {body}");
        assert!(headers.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
        let checked = body["checkedAt"].as_i64().unwrap();
        assert!(checked >= ack);
        assert_eq!(body, json!({
            "v": 1, "orgId": c.org, "workOrderId": "wo_1", "decisionId": id,
            "deciderWorkspaceId": c.eng, "escalatedAt": DEADLINE, "routeCount": 1, "acknowledgedAt": ack,
            "checkedAt": checked, "status": expected,
        }));
    };
    let before = snapshot();
    assert_status(&c.fiona, "eligible");
    assert_status(&c.op, "eligible"); // ordinary existing operator policy, not a new grant
    assert_eq!(snapshot(), before);
    assert_eq!(session(), session_before);

    // A second work order has the same human decision reference, but is not this receipt.
    let other = format!("/orgs/{}/work-orders/wo_2", c.org);
    p.ok(p.put(&format!("{other}/escalation-owners"), &c.op, json!({
        "requesterWorkspaceId": c.support, "deciderWorkspaceId": c.eng, "primaryUserId": c.priya_id,
    })));
    let second = p.ok(p.post(&format!("{other}/decisions"), &c.op, json!({
        "decisionRef": "d1", "kind": "approval", "deadlineAt": DEADLINE,
    })));
    let second_id = second["decision"]["id"].as_str().unwrap();
    c.wake(DEADLINE);
    for stale in [
        route(&c.org, "wo_2", &id, &c.eng, DEADLINE, 1, ack),
        route(&c.org, "wo_1", second_id, &c.eng, DEADLINE, 1, ack),
        route(&c.org, "wo_2", second_id, &c.eng, DEADLINE, 1, ack), // not yet acknowledged
        route(&c.org, "wo_1", &id, &c.finance, DEADLINE, 1, ack),
        route(&c.org, "wo_1", &id, &c.eng, DEADLINE + 1, 1, ack),
        route(&c.org, "wo_1", &id, &c.eng, DEADLINE, 2, ack),
        route(&c.org, "wo_1", &id, &c.eng, DEADLINE, 1, ack + 1),
    ] {
        assert_eq!(p.get(&stale, &c.fiona).0, 404, "{stale}");
    }
    let denied = p.get(&path, &c.fran);
    assert_eq!(denied.0, 404);
    for token in [&c.rahul, &c.olga] {
        assert_eq!(p.get(&path, token), denied);
    }
    let anon = p.get_with_headers(&path, None, &[]);
    assert_eq!(anon.0, 401);
    assert!(anon.1.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
    assert_eq!(p.get(&path, "invalid_synthetic_token").0, 401);

    p.ok(p.put(&format!("{order}/escalation-owners/away"), &c.priya, json!({"away": true})));
    assert_status(&c.fiona, "eligible"); // being away is not a loss of decision permission
    let count = snapshot();
    let member = format!("/workspaces/{}/members", c.eng);
    let change_role = |role| p.ok(p.post(&member, &c.op, json!({"userId": c.priya_id, "role": role})));
    change_role("member");
    assert_status(&c.fiona, "ineligible"); // Fiona qualifies but is not the holder who acknowledged
    assert_eq!(p.get(&path, &c.priya), denied);
    assert_eq!(db.execute("DELETE FROM workspace_members WHERE workspace_id = ?1 AND user_id = ?2",
        [&c.eng, &c.priya_id]).unwrap(), 1);
    let mine = p.ok(p.get(&format!("/orgs/{}/blocked-decisions?routedToMe=true", c.org), &c.priya));
    assert_eq!(mine["decisions"].as_array().unwrap().len(), 2); // both existing routed rows still visible via old list
    assert_eq!(p.get(&path, &c.priya), denied); // being shown the historical acknowledgment confers no read access here
    assert_status(&c.fiona, "ineligible");
    change_role("admin");

    // Fail only the holder's policy lookup in this disposable fixture, not the manager auth/read.
    assert_eq!(db.execute("UPDATE workspace_members SET role = ?1 WHERE workspace_id = ?2 AND user_id = ?3",
        rusqlite::params![&[0_u8, 1][..], c.eng, c.priya_id]).unwrap(), 1);
    let (status, headers, error) = p.get_with_headers(&path, Some(&c.fiona), &[]);
    assert_eq!(status, 500);
    assert!(headers.iter().any(|(k, v)| k == "cache-control" && v == "no-store"));
    assert_eq!(error, MiniError::internal("Decision access could not be checked.").to_body());
    assert_eq!(db.execute("UPDATE workspace_members SET role = 'admin' WHERE workspace_id = ?1 AND user_id = ?2",
        [&c.eng, &c.priya_id]).unwrap(), 1);
    let before_recheck = snapshot();
    assert_status(&c.fiona, "eligible");
    assert_eq!(snapshot(), before_recheck);
    assert_eq!(snapshot().0, count.0); // every permission change left the exact acknowledgment untouched
    assert_eq!(session(), session_before);

    p.ok(p.post(&format!("/blocked-decisions/{id}/resolve"), &c.fiona, json!({"outcome": "approved"})));
    assert_eq!(p.get(&path, &c.fiona).0, 404);
}

/// Ruling 20 c, f: escalation and decision events reach who can read the decision by reloading (who can see the requesting
/// or the deciding team) and carry only the kind and the team's id. An unrelated team gets none of them.
#[test]
fn escalation_and_decision_events_reach_only_the_two_teams() {
    let c = cast();
    let events = format!("/orgs/{}/events", c.org);
    let since = c.p.ok(c.p.get(&events, &c.op))["cursor"].as_u64().unwrap();
    c.owners(&c.priya_id, &c.fiona_id);
    let (org, priya) = (c.org.clone(), c.priya.clone());
    c.as_user(&priya, move |tx, u| be::set_primary_away(tx, u, &org, "wo_1", true, 10)).unwrap();
    c.wake(DEADLINE);
    // fiona, the fallback it went to, stops qualifying; with the primary back the next wake reroutes it to priya
    c.p.ok(c.p.post(&format!("/workspaces/{}/members", c.eng), &c.op, json!({"userId": c.fiona_id, "role": "member"})));
    let (org, priya) = (c.org.clone(), c.priya.clone());
    c.as_user(&priya, move |tx, u| be::set_primary_away(tx, u, &org, "wo_1", false, 20)).unwrap();
    c.wake(DEADLINE + 2);
    let id = c.decision_id();
    let id2 = id.clone();
    c.as_user(&c.priya, move |tx, u| be::acknowledge(tx, u, &id, DEADLINE + 3)).unwrap();
    c.as_user(&c.priya, move |tx, u| be::resolve(tx, u, &id2, "approved", DEADLINE + 4)).unwrap();

    let seen = |token: &str| -> Vec<Value> {
        let v = c.p.ok(c.p.get(&format!("{events}?since={since}&limit=500"), token));
        v["events"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|e| ["escalation.", "decision."].iter().any(|a| e["type"].as_str().unwrap().starts_with(a)))
            .cloned()
            .collect()
    };
    let kinds = |v: &[Value]| v.iter().map(|e| e["type"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let all = [
        "escalation.owners_set",
        "decision.registered",
        "escalation.primary_away",
        "escalation.created",
        "escalation.primary_away",
        "escalation.rerouted",
        "escalation.acknowledged",
        "decision.resolved",
    ];
    // a deciding-team member who does not qualify and a requesting-team member both read the list, so both hear each change once
    let rahul = seen(&c.rahul);
    assert_eq!(kinds(&rahul), all, "deciding team");
    let olga = seen(&c.olga);
    assert_eq!(kinds(&olga), all, "requesting team");
    assert!(seen(&c.fran).is_empty(), "an unrelated team hears nothing: {:?}", seen(&c.fran));
    for e in &rahul {
        assert_eq!(e["scope"], json!({"kind": "workspace", "workspaceId": c.eng}), "{e}");
        assert_eq!(e["data"], json!({}), "only ids travel: {e}");
    }
    for e in &olga {
        assert_eq!(e["scope"], json!({"kind": "workspace", "workspaceId": c.support}), "{e}");
    }
    // and a decider's own list really does hold the decision a reload would show
    assert_eq!(c.view(&c.olga, DEADLINE + 5)["status"], "resolved");
}

/// The portal's periodic sweep asks before it writes. An overdue decision stays pending until a person resolves it, yet
/// it is work only twice: when its escalation is created, and when its holder can no longer hold it.
#[test]
fn the_periodic_sweep_opens_a_write_only_when_a_wake_would_change_something() {
    use mini_portal::sweep::{self, Due, Swept};
    let c = cast();
    let store = c.p.portal.as_ref().unwrap().state().store.clone();
    let tick = |now: i64| c.p.rt.block_on(sweep::run_once(&store, now));
    let due = |now: i64| c.p.rt.block_on(store.read(move |tx| sweep::due(tx, now))).unwrap();

    // nothing registered: no job has work, so the tick commits nothing
    assert!(!due(DEADLINE).any());
    assert_eq!(tick(DEADLINE), Swept::default());

    c.owners(&c.priya_id, &c.fiona_id);
    assert!(!due(DEADLINE - 1).any(), "not before the deadline");
    assert_eq!(due(DEADLINE), Due { escalations: true, ..Default::default() });
    assert_eq!(tick(DEADLINE), Swept { escalations: Some(1), ..Default::default() });
    assert_eq!(c.audit_count("escalation.created"), 1);
    assert_eq!(c.view(&c.priya, DEADLINE)["escalation"]["routedTo"]["id"], c.priya_id.as_str());

    // still pending and still overdue, but held by someone who qualifies: quiet for as long as it waits
    for i in 1..4 {
        assert!(!due(DEADLINE + i * HOUR).any(), "hour {i}");
        assert_eq!(tick(DEADLINE + i * HOUR), Swept::default(), "hour {i}");
    }

    // its holder steps away: one more write hands it to the fallback, then quiet again
    let (org, priya) = (c.org.clone(), c.priya.clone());
    c.as_user(&priya, move |tx, u| be::set_primary_away(tx, u, &org, "wo_1", true, DEADLINE + 4 * HOUR)).unwrap();
    assert_eq!(tick(DEADLINE + 5 * HOUR), Swept { escalations: Some(1), ..Default::default() });
    assert_eq!(c.view(&c.priya, DEADLINE + 5 * HOUR)["escalation"]["routedTo"]["id"], c.fiona_id.as_str());
    assert_eq!(c.audit_count("escalation.rerouted"), 1);
    assert_eq!(tick(DEADLINE + 6 * HOUR), Swept::default());
    assert_eq!(c.audit_count("escalation.created"), 1);
}
