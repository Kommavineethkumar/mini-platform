//! Escalating a blocked cross-team job to a human who can resolve it (Prompt 59).
//!
//! This is an agreed human escalation path, not a feed and not an approval bypass:
//!
//! * The deciding team names a primary owner and an eligible fallback for a work order.
//! * A pending decision past its deadline is *blocked*. One wake creates exactly one escalation for it, routed to the
//!   primary owner if they are present and still qualify, otherwise to the fallback if *they* qualify, otherwise to nobody
//!   (shown as unrouted to both teams).
//! * Being named gives no authority. Whoever acts must independently pass the decision's permission check against their
//!   access at that moment ([`qualifies`]). Elapsed time never resolves anything: [`wake`] only routes.
//! * Handing an unacknowledged escalation to someone else happens only when its holder stopped qualifying, and is audited
//!   and visible (`routeCount`, `routeReason`).
//!
//! Seam for prompts 51/52/55: a work order is `(orgId, workOrderId, requesterWorkspaceId, deciderWorkspaceId)` and a
//! pending decision is `(decisionRef, kind, deadlineAt)`; those prompts call [`register_decision`] and resolve through
//! [`resolve`]. Every function takes the clock as an argument so tests use a fixture clock.

use super::{audit, find_org};
use crate::perm::{self, Perm, Target};
use crate::store::escalation::{EscDecision, EscWorkOrder};
use crate::store::Tx;
use crate::model::User;
use mini_contract::{new_id, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// Decision kinds and the permission each demands, on the deciding team's workspace.
pub const KINDS: [&str; 2] = ["approval", "acceptance"];
pub const OUTCOMES: [&str; 2] = ["approved", "rejected"];

fn kind_perm(kind: &str) -> Perm {
    match kind {
        "acceptance" => Perm::WriteTasks,
        _ => Perm::ManageWorkspace,
    }
}

fn typed(code: ErrorCode, tag: &str, message: &str, detail: Value) -> MiniError {
    let mut d = detail;
    d["code"] = json!(tag);
    MiniError::new(code, message).with_detail(d)
}

fn clean_id(v: &str, what: &str) -> MiniResult<String> {
    let t = v.trim();
    if t.is_empty() || t.chars().count() > 120 || t.chars().any(char::is_control) {
        return Err(MiniError::invalid(format!("{what} must be 1–120 characters.")));
    }
    Ok(t.to_owned())
}

/// Does `user_id` hold the permission this decision kind needs on the deciding team *right now*?
pub fn qualifies(tx: &mut dyn Tx, user_id: &str, wo: &EscWorkOrder, kind: &str) -> bool {
    let Ok(Some(user)) = tx.user_by_id(user_id) else { return false };
    perm::can(tx, &user, kind_perm(kind), &Target::Workspace(wo.decider_ws.clone())).unwrap_or(false)
}

fn can_see(tx: &mut dyn Tx, user: &User, wo: &EscWorkOrder) -> bool {
    [&wo.requester_ws, &wo.decider_ws]
        .iter()
        .any(|ws| perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace((*ws).clone())).unwrap_or(false))
}

fn must_work_order(tx: &mut dyn Tx, org_id: &str, id: &str) -> MiniResult<EscWorkOrder> {
    tx.esc_work_order(org_id, id)?.ok_or_else(|| MiniError::not_found("Work order not found."))
}

fn must_decision(tx: &mut dyn Tx, id: &str) -> MiniResult<(EscDecision, EscWorkOrder)> {
    let d = tx.esc_decision(id)?.ok_or_else(|| MiniError::not_found("Decision not found."))?;
    let wo = must_work_order(tx, &d.org_id, &d.work_order_id)?;
    Ok((d, wo))
}

fn ws_in_org(tx: &mut dyn Tx, org_id: &str, id: &str) -> MiniResult<crate::model::Workspace> {
    match tx.workspace_by_id(id)? {
        Some(w) if w.org_id == org_id => Ok(w),
        _ => Err(MiniError::invalid("Workspace does not belong to this organization.")),
    }
}

/// An owner must be a person who can at least see the deciding team. Authority to *decide* is checked when they act.
fn check_owner(tx: &mut dyn Tx, decider_ws: &str, id: &Value, what: &str) -> MiniResult<Option<String>> {
    let Some(id) = id.as_str().filter(|s| !s.is_empty()) else { return Ok(None) };
    let user = tx.user_by_id(id)?.ok_or_else(|| MiniError::invalid(format!("{what} is not a person in this portal.")))?;
    if !perm::can(tx, &user, Perm::ViewWorkspace, &Target::Workspace(decider_ws.to_owned()))? {
        return Err(MiniError::invalid(format!("{what} must be a member of the deciding team.")));
    }
    Ok(Some(user.id))
}

// ---------------------------------------------------------------- naming owners

/// Creates or updates the owners of a work order. Only an admin of the deciding team may name them; the two teams of a work
/// order never change after it is created, so authority cannot move silently.
pub fn put_work_order(tx: &mut dyn Tx, user: &User, org_key: &str, work_order_id: &str, body: Value, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let id = clean_id(work_order_id, "workOrderId")?;
    let existing = tx.esc_work_order(&org.id, &id)?;
    let (requester, decider) = match &existing {
        Some(w) => {
            for (key, current) in [("requesterWorkspaceId", &w.requester_ws), ("deciderWorkspaceId", &w.decider_ws)] {
                if body[key].as_str().is_some_and(|v| v != current) {
                    return Err(MiniError::invalid("The teams of a work order cannot change."));
                }
            }
            (w.requester_ws.clone(), w.decider_ws.clone())
        }
        None => {
            let r = body["requesterWorkspaceId"].as_str().unwrap_or_default();
            let d = body["deciderWorkspaceId"].as_str().unwrap_or_default();
            if r == d {
                return Err(MiniError::invalid("A cross-team work order needs two different teams."));
            }
            (ws_in_org(tx, &org.id, r)?.id, ws_in_org(tx, &org.id, d)?.id)
        }
    };
    perm::require(tx, user, Perm::ManageWorkspace, &Target::Workspace(decider.clone()))?;
    let pick = |tx: &mut dyn Tx, key: &str, what: &str, keep: Option<&String>| -> MiniResult<Option<String>> {
        match body.get(key) {
            None => Ok(keep.cloned()),
            Some(Value::Null) => Ok(None),
            Some(v) => check_owner(tx, &decider, v, what),
        }
    };
    let primary = pick(tx, "primaryUserId", "The primary owner", existing.as_ref().and_then(|w| w.primary_user.as_ref()))?;
    let fallback = pick(tx, "fallbackUserId", "The fallback", existing.as_ref().and_then(|w| w.fallback_user.as_ref()))?;
    if primary.is_some() && primary == fallback {
        return Err(MiniError::invalid("The fallback must be a different person from the primary owner."));
    }
    let row = EscWorkOrder {
        org_id: org.id.clone(),
        work_order_id: id.clone(),
        requester_ws: requester,
        decider_ws: decider,
        primary_user: primary,
        fallback_user: fallback,
        primary_away: existing.as_ref().is_some_and(|w| w.primary_away),
        updated_by: user.id.clone(),
        updated_at: now,
    };
    if existing.as_ref() != Some(&row) {
        tx.esc_work_order_put(&row)?;
        audit(
            tx,
            Some(&org.id),
            Some(user),
            "escalation.owners_set",
            "work_order",
            &id,
            json!({"previous": existing.as_ref().map(|w| json!({"primary": w.primary_user, "fallback": w.fallback_user})),
                   "primary": row.primary_user, "fallback": row.fallback_user,
                   "requesterWorkspaceId": row.requester_ws, "deciderWorkspaceId": row.decider_ws}),
        )?;
    }
    work_order_json(tx, &row)
}

/// The primary owner (or an admin of the deciding team) marks the primary owner away or back.
pub fn set_primary_away(tx: &mut dyn Tx, user: &User, org_key: &str, work_order_id: &str, away: bool, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let mut wo = must_work_order(tx, &org.id, work_order_id)?;
    let is_primary = wo.primary_user.as_deref() == Some(user.id.as_str());
    if !is_primary {
        perm::require(tx, user, Perm::ManageWorkspace, &Target::Workspace(wo.decider_ws.clone()))?;
    }
    if wo.primary_away != away {
        wo.primary_away = away;
        wo.updated_by = user.id.clone();
        wo.updated_at = now;
        tx.esc_work_order_put(&wo)?;
        audit(tx, Some(&org.id), Some(user), "escalation.primary_away", "work_order", &wo.work_order_id, json!({"away": away, "requesterWorkspaceId": wo.requester_ws, "deciderWorkspaceId": wo.decider_ws}))?;
    }
    work_order_json(tx, &wo)
}

// ---------------------------------------------------------------- registering a pending decision

/// Registers a pending decision with its deadline. Registering the same `decisionRef` again changes nothing.
pub fn register_decision(tx: &mut dyn Tx, user: &User, org_key: &str, work_order_id: &str, body: Value, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let wo = must_work_order(tx, &org.id, work_order_id)?;
    let allowed = [&wo.decider_ws, &wo.requester_ws]
        .iter()
        .any(|ws| perm::can(tx, user, Perm::ManageWorkspace, &Target::Workspace((*ws).clone())).unwrap_or(false));
    if !allowed {
        return Err(MiniError::forbidden("You don't have permission to do that here."));
    }
    let decision_ref = clean_id(body["decisionRef"].as_str().unwrap_or_default(), "decisionRef")?;
    let kind = body["kind"].as_str().unwrap_or_default();
    if !KINDS.contains(&kind) {
        return Err(MiniError::invalid("kind must be approval or acceptance."));
    }
    let deadline = body["deadlineAt"]
        .as_i64()
        .filter(|t| *t > 0)
        .ok_or_else(|| MiniError::invalid("deadlineAt must be a positive Unix millisecond timestamp."))?;
    if let Some(found) = tx.esc_decision_by_ref(&org.id, &wo.work_order_id, &decision_ref)? {
        return decision_json(tx, &found, &wo, now);
    }
    let d = EscDecision {
        id: new_id("bdc"),
        org_id: org.id.clone(),
        work_order_id: wo.work_order_id.clone(),
        decision_ref,
        kind: kind.to_owned(),
        deadline_at: deadline,
        status: "pending".into(),
        created_at: now,
        escalated_at: None,
        route_user: None,
        route_role: None,
        route_reason: None,
        route_count: 0,
        ack_by: None,
        ack_at: None,
        resolved_by: None,
        resolved_at: None,
        outcome: None,
    };
    tx.esc_decision_insert(&d)?;
    audit(tx, Some(&org.id), Some(user), "decision.registered", "blocked_decision", &d.id,
        json!({"workOrderId": d.work_order_id, "kind": d.kind, "deadlineAt": d.deadline_at, "requesterWorkspaceId": wo.requester_ws, "deciderWorkspaceId": wo.decider_ws}))?;
    decision_json(tx, &d, &wo, now)
}

// ---------------------------------------------------------------- the wake

struct Route {
    user: Option<String>,
    role: Option<&'static str>,
    reason: &'static str,
}

/// Who should hold an escalation now. Primary if present and qualified; else the fallback if they qualify; else nobody.
fn choose(tx: &mut dyn Tx, wo: &EscWorkOrder, kind: &str) -> Route {
    let why_not_primary = match &wo.primary_user {
        None => "primary_not_named",
        Some(_) if wo.primary_away => "primary_away",
        Some(p) if !qualifies(tx, p, wo, kind) => "primary_lost_access",
        Some(p) => return Route { user: Some(p.clone()), role: Some("primary"), reason: "primary_available" },
    };
    match &wo.fallback_user {
        Some(f) if wo.primary_user.as_ref() != Some(f) && qualifies(tx, f, wo, kind) => {
            Route { user: Some(f.clone()), role: Some("fallback"), reason: why_not_primary }
        }
        _ => Route { user: None, role: None, reason: "no_eligible_owner" },
    }
}

/// Runs the escalation rules for one org at time `now`. Safe to run any number of times: a blocked decision gets exactly one
/// escalation (a guarded insert), an unacknowledged one moves only when its holder stopped qualifying, and nothing is ever
/// resolved here. Returns what changed.
pub fn wake(tx: &mut dyn Tx, org_id: &str, now: i64) -> MiniResult<Value> {
    let (mut created, mut rerouted) = (Vec::new(), Vec::new());
    for d in tx.esc_due(org_id, now)? {
        let Some(wo) = tx.esc_work_order(org_id, &d.work_order_id)? else { continue };
        let Some(next) = next_move(tx, &d, &wo) else { continue };
        match next {
            Move::Create(r) => {
                if tx.esc_escalate(&d.id, r.user.as_deref(), r.role, r.reason, now)? {
                    audit(tx, Some(org_id), None, "escalation.created", "blocked_decision", &d.id,
                        json!({"workOrderId": d.work_order_id, "kind": d.kind, "deadlineAt": d.deadline_at,
                               "routedTo": r.user, "role": r.role, "reason": r.reason, "requesterWorkspaceId": wo.requester_ws, "deciderWorkspaceId": wo.decider_ws}))?;
                    created.push(d.id.clone());
                }
            }
            Move::Reroute(r) => {
                if tx.esc_reroute(&d.id, r.user.as_deref(), r.role, r.reason)? {
                    audit(tx, Some(org_id), None, "escalation.rerouted", "blocked_decision", &d.id,
                        json!({"from": d.route_user, "to": r.user, "role": r.role, "reason": r.reason, "requesterWorkspaceId": wo.requester_ws, "deciderWorkspaceId": wo.decider_ws}))?;
                    rerouted.push(d.id.clone());
                }
            }
        }
    }
    Ok(json!({"created": created, "rerouted": rerouted}))
}

/// What a wake does to one overdue decision.
enum Move {
    /// Its one escalation, routed to whoever should hold it.
    Create(Route),
    /// An unacknowledged escalation whose holder stopped qualifying, handed to someone else (or to nobody).
    Reroute(Route),
}

/// The change a wake would make to one overdue decision, or `None` when it would leave it alone. Reads only, so the
/// same rule decides both what [`wake`] writes and whether [`wake_due`] asks for a write at all.
fn next_move(tx: &mut dyn Tx, d: &EscDecision, wo: &EscWorkOrder) -> Option<Move> {
    if d.escalated_at.is_none() {
        return Some(Move::Create(choose(tx, wo, &d.kind)));
    }
    if d.ack_at.is_some() {
        return None;
    }
    let holder_ok = d.route_user.as_deref().is_some_and(|u| {
        qualifies(tx, u, wo, &d.kind) && !(d.route_role.as_deref() == Some("primary") && wo.primary_away)
    });
    if holder_ok {
        return None;
    }
    let r = choose(tx, wo, &d.kind);
    (r.user != d.route_user).then_some(Move::Reroute(r))
}

/// Would [`wake_all`] change anything at `now`? Reads only. An overdue decision stays pending until a person resolves
/// it, so "something is overdue" is true for as long as it waits; this says whether there is anything left to *do*.
pub fn wake_due(tx: &mut dyn Tx, now: i64) -> MiniResult<bool> {
    for org in tx.esc_orgs_due(now)? {
        for d in tx.esc_due(&org, now)? {
            let Some(wo) = tx.esc_work_order(&org, &d.work_order_id)? else { continue };
            if next_move(tx, &d, &wo).is_some() {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// The portal's periodic sweep: [`wake`] for every org with something overdue.
pub fn wake_all(tx: &mut dyn Tx, now: i64) -> MiniResult<usize> {
    let mut changed = 0;
    for org in tx.esc_orgs_due(now)? {
        let r = wake(tx, &org, now)?;
        changed += r["created"].as_array().map_or(0, Vec::len) + r["rerouted"].as_array().map_or(0, Vec::len);
    }
    Ok(changed)
}

/// `POST /orgs/{org}/escalations/wake` for org admins: the same wake, on demand.
pub fn wake_org(tx: &mut dyn Tx, user: &User, org_key: &str, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    wake(tx, &org.id, now)
}

// ---------------------------------------------------------------- acting

/// The person an escalation was routed to confirms they have it. Visible to both teams; the first acknowledgement stands.
pub fn acknowledge(tx: &mut dyn Tx, user: &User, id: &str, now: i64) -> MiniResult<Value> {
    let (d, wo) = must_decision(tx, id)?;
    if !can_see(tx, user, &wo) && d.route_user.as_deref() != Some(user.id.as_str()) {
        return Err(MiniError::not_found("Decision not found."));
    }
    if d.status == "resolved" {
        return Err(already_resolved(tx, &d)?);
    }
    if d.escalated_at.is_none() {
        return Err(typed(ErrorCode::Conflict, "escalation_not_open", "This decision has not been escalated.", json!({})));
    }
    if d.route_user.as_deref() != Some(user.id.as_str()) {
        return Err(typed(ErrorCode::Forbidden, "escalation_not_routed_to_you", "This escalation was routed to someone else.", json!({})));
    }
    if !qualifies(tx, &user.id, &wo, &d.kind) {
        return Err(not_eligible());
    }
    if d.ack_at.is_none() && tx.esc_ack(&d.id, &user.id, now)? {
        audit(tx, Some(&d.org_id), Some(user), "escalation.acknowledged", "blocked_decision", &d.id,
            json!({"workOrderId": d.work_order_id, "role": d.route_role, "requesterWorkspaceId": wo.requester_ws, "deciderWorkspaceId": wo.decider_ws}))?;
    }
    let fresh = tx.esc_decision(&d.id)?.unwrap_or(d);
    decision_json(tx, &fresh, &wo, now)
}

/// Records the outcome of a pending decision. Anyone who independently qualifies for this decision on the deciding team
/// may do it, named owner or not; nobody else can, however the escalation was routed.
pub fn resolve(tx: &mut dyn Tx, user: &User, id: &str, outcome: &str, now: i64) -> MiniResult<Value> {
    let (d, wo) = must_decision(tx, id)?;
    if !can_see(tx, user, &wo) {
        return Err(MiniError::not_found("Decision not found."));
    }
    if !qualifies(tx, &user.id, &wo, &d.kind) {
        return Err(not_eligible());
    }
    if d.status == "resolved" {
        return Err(already_resolved(tx, &d)?);
    }
    if !OUTCOMES.contains(&outcome) {
        return Err(MiniError::invalid("outcome must be approved or rejected."));
    }
    if !tx.esc_resolve(&d.id, &user.id, now, outcome)? {
        let current = tx.esc_decision(&d.id)?.unwrap_or(d);
        return Err(already_resolved(tx, &current)?);
    }
    audit(tx, Some(&d.org_id), Some(user), "decision.resolved", "blocked_decision", &d.id,
        json!({"workOrderId": d.work_order_id, "kind": d.kind, "outcome": outcome,
               "wasEscalated": d.escalated_at.is_some(), "routedTo": d.route_user,
               "resolvedByRoutedOwner": d.route_user.as_deref() == Some(user.id.as_str()), "requesterWorkspaceId": wo.requester_ws, "deciderWorkspaceId": wo.decider_ws}))?;
    let fresh = tx.esc_decision(&d.id)?.unwrap_or(d);
    decision_json(tx, &fresh, &wo, now)
}

fn not_eligible() -> MiniError {
    typed(ErrorCode::Forbidden, "escalation_not_eligible",
        "You don't currently have the access needed to decide this. Being named as an owner doesn't grant it.", json!({}))
}

/// `409` for a response that arrives after someone else resolved the decision. Says who and when, nothing private.
fn already_resolved(tx: &mut dyn Tx, d: &EscDecision) -> MiniResult<MiniError> {
    let by = brief(tx, d.resolved_by.as_deref())?;
    Ok(typed(ErrorCode::Conflict, "escalation_already_resolved",
        "This was already decided, so your response was not applied.",
        json!({"resolvedBy": by, "resolvedAt": d.resolved_at, "outcome": d.outcome})))
}

// ---------------------------------------------------------------- reading

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DecisionAccessQuery {
    decider_workspace_id: String,
    escalated_at: i64,
    route_count: i64,
    acknowledged_at: i64,
}

/// Check current eligibility for the holder of one exact, still-pending acknowledgment. The receipt is immutable,
/// but being named, acknowledging, and remaining able to decide are separate states.
pub(crate) fn decision_access(
    tx: &mut dyn Tx,
    user: &User,
    org: &str,
    work_order: &str,
    id: &str,
    expected: &DecisionAccessQuery,
    now: i64,
) -> MiniResult<Value> {
    let hidden = || MiniError::not_found("The exact acknowledged decision is unavailable.");
    let wo = tx.esc_work_order(org, work_order)?.ok_or_else(hidden)?;
    if wo.decider_ws != expected.decider_workspace_id
        || !tx.workspace_by_id(&wo.decider_ws)?.is_some_and(|ws| ws.org_id == org)
    {
        return Err(hidden());
    }
    let target = Target::Workspace(wo.decider_ws.clone());
    if !perm::can(tx, user, Perm::ViewWorkspace, &target)? || !perm::can(tx, user, Perm::ManageWorkspace, &target)? {
        return Err(hidden());
    }
    let d = tx.esc_decision(id)?.ok_or_else(hidden)?;
    let Some(holder_id) = d.ack_by.as_deref().filter(|holder| !holder.is_empty()) else {
        return Err(hidden());
    };
    if d.org_id != org || d.work_order_id != work_order || d.status != "pending"
        || d.escalated_at != Some(expected.escalated_at) || d.ack_at != Some(expected.acknowledged_at)
        || expected.escalated_at <= 0 || expected.acknowledged_at < expected.escalated_at
        || d.route_count != expected.route_count || d.route_count <= 0
        || d.route_user.as_deref() != Some(holder_id)
    {
        return Err(hidden());
    }
    if !KINDS.contains(&d.kind.as_str()) {
        return Err(MiniError::internal("Decision access could not be checked."));
    }
    let eligible = match tx.user_by_id(holder_id)? {
        Some(holder) => perm::can(tx, &holder, Perm::ViewWorkspace, &target)?
            && perm::can(tx, &holder, kind_perm(&d.kind), &target)?,
        None => false,
    };
    Ok(json!({
        "v": 1,
        "orgId": d.org_id,
        "workOrderId": d.work_order_id,
        "decisionId": d.id,
        "deciderWorkspaceId": wo.decider_ws,
        "escalatedAt": expected.escalated_at,
        "routeCount": d.route_count,
        "acknowledgedAt": expected.acknowledged_at,
        "checkedAt": now,
        "status": if eligible { "eligible" } else { "ineligible" },
    }))
}

/// Decisions the caller's teams can see. `workOrderId` narrows to one job; `routedToMe` to what waits on the caller.
pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str, work_order: Option<&str>, routed_to_me: bool, now: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let mut out = Vec::new();
    for d in tx.esc_decisions(&org.id)? {
        if work_order.is_some_and(|w| w != d.work_order_id) {
            continue;
        }
        let mine = d.route_user.as_deref() == Some(user.id.as_str());
        if routed_to_me && !(mine && d.status == "pending") {
            continue;
        }
        let Some(wo) = tx.esc_work_order(&org.id, &d.work_order_id)? else { continue };
        if !mine && !can_see(tx, user, &wo) {
            continue;
        }
        let mut item = decision_json(tx, &d, &wo, now)?["decision"].take();
        // Whether the caller, as things stand now, independently qualifies to decide this kind. Being named as an owner never counts.
        item["callerCanDecide"] = json!(d.status == "pending" && qualifies(tx, &user.id, &wo, &d.kind));
        out.push(item);
    }
    Ok(json!({"decisions": out}))
}

pub fn get_work_order(tx: &mut dyn Tx, user: &User, org_key: &str, work_order_id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let wo = must_work_order(tx, &org.id, work_order_id)?;
    if !can_see(tx, user, &wo) {
        return Err(MiniError::not_found("Work order not found."));
    }
    work_order_json(tx, &wo)
}

fn brief(tx: &mut dyn Tx, id: Option<&str>) -> MiniResult<Value> {
    // names only: no email, nothing from either team's private content
    Ok(match id {
        None => Value::Null,
        Some(id) => match tx.user_by_id(id)? {
            Some(u) => json!({"id": u.id, "name": u.name}),
            None => json!({"id": id, "name": "Unknown"}),
        },
    })
}

fn team(tx: &mut dyn Tx, id: &str) -> MiniResult<Value> {
    Ok(match tx.workspace_by_id(id)? {
        Some(w) => json!({"id": w.id, "name": w.name}),
        None => json!({"id": id, "name": "Unknown"}),
    })
}

fn work_order_json(tx: &mut dyn Tx, wo: &EscWorkOrder) -> MiniResult<Value> {
    Ok(json!({"workOrder": {
        "id": wo.work_order_id,
        "requesterTeam": team(tx, &wo.requester_ws)?,
        "deciderTeam": team(tx, &wo.decider_ws)?,
        "primary": brief(tx, wo.primary_user.as_deref())?,
        "fallback": brief(tx, wo.fallback_user.as_deref())?,
        "primaryAway": wo.primary_away,
        "updatedAt": wo.updated_at,
    }}))
}

fn decision_json(tx: &mut dyn Tx, d: &EscDecision, wo: &EscWorkOrder, now: i64) -> MiniResult<Value> {
    let pending = d.status == "pending";
    let blocked = pending && now >= d.deadline_at;
    let requester = team(tx, &wo.requester_ws)?;
    let decider = team(tx, &wo.decider_ws)?;
    let blocked_reason = blocked.then(|| {
        json!({"code": "decision_overdue", "decisionKind": d.kind, "deadlineAt": d.deadline_at,
               "overdueMs": now - d.deadline_at, "waitingOn": decider.clone(), "requestedBy": requester.clone()})
    });
    let escalation = match d.escalated_at {
        None => Value::Null,
        Some(at) => {
            let state = if d.ack_at.is_some() { "acknowledged" } else if d.route_user.is_some() { "routed" } else { "unrouted" };
            json!({"at": at, "state": state, "routedTo": brief(tx, d.route_user.as_deref())?, "role": d.route_role,
                   "reason": d.route_reason, "routeCount": d.route_count,
                   "acknowledgedBy": brief(tx, d.ack_by.as_deref())?, "acknowledgedAt": d.ack_at})
        }
    };
    let resolution = if pending {
        Value::Null
    } else {
        json!({"by": brief(tx, d.resolved_by.as_deref())?, "at": d.resolved_at, "outcome": d.outcome})
    };
    Ok(json!({"decision": {
        "id": d.id, "workOrderId": d.work_order_id, "decisionRef": d.decision_ref, "kind": d.kind,
        "status": d.status, "deadlineAt": d.deadline_at, "blocked": blocked, "blockedReason": blocked_reason,
        "requesterTeam": requester, "deciderTeam": decider,
        "owners": {"primary": brief(tx, wo.primary_user.as_deref())?, "fallback": brief(tx, wo.fallback_user.as_deref())?,
                   "primaryAway": wo.primary_away},
        "escalation": escalation, "resolution": resolution,
    }}))
}
