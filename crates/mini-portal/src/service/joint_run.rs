//! Joint runs (docs/PORTAL_API.md § Joint runs, Prompt 58): who pays for one job shared by two teams, and how its cost
//! reconciles. The rules live in [`crate::joint_run`] (pure); this module loads and saves a run, works out who the caller
//! acts for, reads the sponsor's capacity and writes the audit trail.
//!
//! A person acts for a workspace when they may manage it (workspace admin or org admin). Roles are per run: *requester* (the
//! requesting workspace), *sponsor* (the named paying workspace) and *producer* (the producing workspace). What each sees is
//! decided by [`joint_run::view`], and this module never returns a run any other way.

use super::{audit, find_org};
use crate::joint_run::{self as jr, AttemptIn, Capacity, DecideIn, JointRun, ProposeIn, Recorded, Roles};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::service::gateway::month_and_day;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde_json::{json, Value};

fn acts_for(tx: &mut Tx<'_>, user: &User, ws: &str) -> MiniResult<bool> {
    perm::can(tx, user, Perm::ManageWorkspace, &Target::Workspace(ws.to_string()))
}

fn roles_of(tx: &mut Tx<'_>, user: &User, run: &JointRun) -> MiniResult<Roles> {
    Ok(Roles {
        requester: acts_for(tx, user, &run.work_order.requesting_workspace_id)?,
        sponsor: acts_for(tx, user, &run.sponsor_workspace_id)?,
        producer: acts_for(tx, user, &run.work_order.producing_workspace_id)?,
    })
}

fn decode(row: &JointRunRow) -> MiniResult<JointRun> {
    serde_json::from_str(&row.body).map_err(|e| MiniError::internal(format!("joint run {} is unreadable: {e}", row.id)))
}

fn save(tx: &mut Tx<'_>, org_id: &str, run: &JointRun, created_at: i64, now: i64) -> MiniResult<()> {
    let body = serde_json::to_string(run).map_err(|e| MiniError::internal(e.to_string()))?;
    tx.put_joint_run(&JointRunRow { org_id: org_id.into(), id: run.id.clone(), work_order_id: run.work_order.id.clone(), state: run.state.as_str().into(), body, created_at, updated_at: now })
}

fn load(tx: &mut Tx<'_>, org_id: &str, id: &str) -> MiniResult<(JointRun, i64)> {
    let row = tx.joint_run(org_id, id)?.ok_or_else(|| MiniError::not_found("Joint run not found."))?;
    Ok((decode(&row)?, row.created_at))
}

#[derive(Clone, Copy, Default)]
pub(super) struct JointCommitment {
    pub reserved: i64,
    pub settled: i64,
}

impl JointCommitment {
    fn add(&mut self, run: &JointRun) {
        let amount = run.committed_micros();
        if run.state == jr::State::Reconciled {
            self.settled = self.settled.saturating_add(amount);
        } else {
            self.reserved = self.reserved.saturating_add(amount);
        }
    }
}

/// Joint Run commitments by sponsor, not included in ordinary Gateway usage.
pub(super) fn commitments(
    tx: &mut Tx<'_>, org: &str, period: &str, except_run: Option<&str>,
) -> MiniResult<(JointCommitment, std::collections::HashMap<String, JointCommitment>)> {
    let mut everyone = JointCommitment::default();
    let mut by_workspace = std::collections::HashMap::<_, JointCommitment>::new();
    for row in tx.joint_runs_for_org(org)? {
        if Some(row.id.as_str()) == except_run { continue; }
        let run = decode(&row)?;
        if run.reserved_period.as_deref() != Some(period) { continue; }
        everyone.add(&run);
        by_workspace.entry(run.sponsor_workspace_id.clone()).or_default().add(&run);
    }
    Ok((everyone, by_workspace))
}

fn sponsor_capacity(tx: &mut Tx<'_>, org: &str, workspace: &str, now: i64, run: &str) -> MiniResult<Capacity> {
    let caps = super::gateway::shared_model_capacity(tx, org, workspace, now, Some(run))?;
    Ok(caps.binding().cloned().unwrap_or(Capacity { scope: "unlimited", limit_micros: None, used_micros: 0 }))
}

fn names_of(tx: &mut Tx<'_>, run: &JointRun) -> MiniResult<jr::Names> {
    let mut names = jr::Names::new();
    for id in [&run.work_order.requesting_workspace_id, &run.work_order.producing_workspace_id, &run.sponsor_workspace_id] {
        if let Some(w) = tx.workspace_by_id(id)? {
            names.insert(w.id, w.name);
        }
    }
    Ok(names)
}

fn present(tx: &mut Tx<'_>, user: &User, org_id: &str, run: &JointRun) -> MiniResult<Value> {
    let roles = roles_of(tx, user, run)?;
    if !roles.any() {
        return Err(MiniError::not_found("Joint run not found."));
    }
    let names = names_of(tx, run)?;
    let capacity = if roles.sponsor && run.state == jr::State::Proposed {
        Some(sponsor_capacity(tx, org_id, &run.sponsor_workspace_id, now_ms(), &run.id)?)
    } else {
        None
    };
    Ok(jr::view(run, roles, &names, capacity.as_ref()))
}

fn need(roles: Roles, ok: bool, what: &str) -> MiniResult<()> {
    if !roles.any() {
        return Err(MiniError::not_found("Joint run not found."));
    }
    if ok { Ok(()) } else { Err(MiniError::forbidden(what)) }
}

pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = vec![];
    for row in tx.joint_runs_for_org(&org.id)? {
        let run = decode(&row)?;
        if roles_of(tx, user, &run)?.any() {
            out.push(present(tx, user, &org.id, &run)?);
        }
    }
    Ok(json!({"jointRuns": out}))
}

pub fn get(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let (run, _) = load(tx, &org.id, id)?;
    Ok(json!({"jointRun": present(tx, user, &org.id, &run)?}))
}

/// Compare against Portal's order, not the caller's copy of its two teams. A mismatched or
/// foreign address is indistinguishable from a missing one.
fn require_accepted_order(tx: &mut Tx<'_>, org: &str, target: &jr::WorkOrderRef) -> MiniResult<()> {
    let missing = || MiniError::not_found("That work order is not available for these teams.");
    let order = tx.work_order_by_id(&target.id)?
        .filter(|order| order.org_id == org && order.from_workspace_id == target.requesting_workspace_id
            && order.to_workspace_id == target.producing_workspace_id)
        .ok_or_else(missing)?;
    if order.status != WorkOrderStatus::Accepted {
        return Err(jr::conflict("Only an accepted work order can start a sponsored run."));
    }
    Ok(())
}

pub fn propose(tx: &mut Tx<'_>, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let input: ProposeIn = jr::parse(body)?;
    for (id, what) in [
        (&input.work_order.requesting_workspace_id, "requesting workspace"),
        (&input.work_order.producing_workspace_id, "producing workspace"),
        (&input.sponsor_workspace_id, "sponsoring workspace"),
    ] {
        if !tx.workspace_by_id(id)?.is_some_and(|w| w.org_id == org.id) {
            return Err(MiniError::invalid(format!("The {what} is not a workspace of this organisation.")));
        }
    }
    if !acts_for(tx, user, &input.work_order.requesting_workspace_id)? {
        return Err(MiniError::forbidden("Only an owner of the requesting workspace can propose who pays for its work order."));
    }
    let id = input.request_id.clone().unwrap_or_else(|| new_id("jr"));
    let now = now_ms();
    let estimate = jr::make_estimate(input.estimate.as_ref())?;
    let run = JointRun::propose(id.clone(), &input, estimate, &user.id, now)?;
    if let Some(row) = tx.joint_run(&org.id, &id)? {
        let existing = decode(&row)?;
        if !existing.same_proposal(&run) {
            return Err(jr::conflict("This request id was already used for a different proposal."));
        }
        return Ok(json!({"jointRun": present(tx, user, &org.id, &existing)?}));
    }
    require_accepted_order(tx, &org.id, &run.work_order)?;
    for row in tx.joint_runs_for_org(&org.id)? {
        if row.work_order_id == run.work_order.id && decode(&row)?.state.is_active() {
            return Err(jr::conflict("This work order already has an open joint run; cancel or reconcile it first."));
        }
    }
    save(tx, &org.id, &run, now, now)?;
    audit(tx, Some(&org.id), Some(user), "joint_run.propose", "joint_run", &id, json!({
        "workOrderId": run.work_order.id, "sponsorWorkspaceId": run.sponsor_workspace_id, "ceilingMicros": run.ceiling_micros, "estimateMicros": run.estimate.micros,
    }))?;
    Ok(json!({"jointRun": present(tx, user, &org.id, &run)?}))
}

/// Loads the run, checks the caller's roles with `allowed`, applies `act` (true when it changed something), and saves + audits then.
fn act(
    tx: &mut Tx<'_>,
    user: &User,
    org_key: &str,
    id: &str,
    allowed: fn(Roles) -> bool,
    (what, action): (&str, &str),
    act: impl FnOnce(&mut Tx<'_>, &mut JointRun, i64) -> MiniResult<(bool, Value)>,
) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let (mut run, created) = load(tx, &org.id, id)?;
    let roles = roles_of(tx, user, &run)?;
    need(roles, allowed(roles), what)?;
    let now = now_ms();
    let (changed, detail) = act(tx, &mut run, now)?;
    if changed {
        save(tx, &org.id, &run, created, now)?;
        audit(tx, Some(&org.id), Some(user), action, "joint_run", id, detail)?;
    }
    Ok(json!({"jointRun": present(tx, user, &org.id, &run)?, "changed": changed}))
}

pub fn approve(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org_id = find_org(tx, org_key)?.id;
    let uid = user.id.clone();
    act(tx, user, org_key, id, |r| r.sponsor, ("Only an owner of the sponsoring workspace can approve.", "joint_run.approve"), |tx, run, now| {
        if run.state == jr::State::Proposed {
            require_accepted_order(tx, &org_id, &run.work_order)?;
        }
        let period = month_and_day(now).0;
        let cap = sponsor_capacity(tx, &org_id, &run.sponsor_workspace_id, now, &run.id)?;
        let changed = run.approve(&uid, &cap, &period, now)?;
        Ok((changed, json!({"reservedMicros": run.reserved_micros, "period": period, "capacityScope": cap.scope})))
    })
}

/// Records a refused approval. The refusal rolled back the transaction that raised it, so this runs in its own: one audit row and
/// one event, and only when the sponsor really has no capacity now. Nothing is reserved; the run stays proposed.
pub fn note_capacity_block(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<()> {
    let org = find_org(tx, org_key)?;
    let (mut run, created) = load(tx, &org.id, id)?;
    if !roles_of(tx, user, &run)?.sponsor {
        return Ok(());
    }
    let now = now_ms();
    let cap = sponsor_capacity(tx, &org.id, &run.sponsor_workspace_id, now, &run.id)?;
    if cap.can_hold(run.ceiling_micros) || !run.note_capacity_blocked(&user.id, now) {
        return Ok(());
    }
    save(tx, &org.id, &run, created, now)?;
    let available = cap.available();
    audit(tx, Some(&org.id), Some(user), "joint_run.capacity_blocked", "joint_run", id, json!({
        "runId": id, "ceilingMicros": run.ceiling_micros, "availableMicros": available,
        "shortfallMicros": available.map(|a| run.ceiling_micros - a), "capacityScope": cap.scope,
    }))
}

pub fn decline(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, body: Value) -> MiniResult<Value> {
    let input: DecideIn = jr::parse(body)?;
    if input.decision != "decline" {
        return Err(MiniError::invalid("decision must be \"decline\"; approving is its own action."));
    }
    let note = input.note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    if note.as_ref().is_some_and(|n| n.chars().count() > 500) {
        return Err(MiniError::invalid("note must be at most 500 characters."));
    }
    let uid = user.id.clone();
    act(tx, user, org_key, id, |r| r.sponsor, ("Only an owner of the sponsoring workspace can decline.", "joint_run.decline"), move |_, run, now| {
        Ok((run.decline(&uid, note, now)?, json!({"hasNote": run.decision_note.is_some()})))
    })
}

pub fn cancel(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let uid = user.id.clone();
    act(tx, user, org_key, id, |r| r.requester || r.sponsor, ("Only the requesting or sponsoring workspace can cancel.", "joint_run.cancel"), move |_, run, now| {
        Ok((run.cancel(&uid, now)?, json!({"reservedMicros": run.reserved_micros})))
    })
}

pub fn reconcile(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, review: Option<&str>) -> MiniResult<Value> {
    let uid = user.id.clone();
    act(tx, user, org_key, id, |r| r.requester || r.sponsor, ("Only the requesting or sponsoring workspace can reconcile.", "joint_run.reconcile"), move |_, run, now| {
        if let Some(expected) = review {
            if run.settlement_review().as_deref() != Some(expected) {
                return Err(jr::conflict("The settlement changed. Review the current amounts before reconciling.")
                    .with_detail(json!({"reason":"settlement_review_changed", "review":expected})));
            }
        }
        let changed = run.reconcile(&uid, now)?;
        let st = run.statement();
        Ok((changed, json!({"reservedMicros": st.reserved_micros, "chargedMicros": st.charged_micros, "releasedMicros": st.released_micros, "unfundedMicros": st.unfunded_micros})))
    })
}

pub fn record_attempt(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, body: Value) -> MiniResult<Value> {
    let input: AttemptIn = jr::parse(body)?;
    let uid = user.id.clone();
    act(tx, user, org_key, id, |r| r.producer, ("Only an owner of the producing workspace reports usage.", "joint_run.attempt"), move |_, run, now| {
        let rec = run.record_attempt(&input, &uid, now)?;
        let a = run.attempts.iter().find(|a| a.attempt_id == input.attempt_id);
        let detail = json!({"attemptId": input.attempt_id, "retryOf": input.retry_of, "outcome": input.outcome, "costMicros": a.and_then(|a| a.cost_micros), "gap": a.and_then(|a| a.gap)});
        Ok((rec != Recorded::Repeat, detail))
    })
}
