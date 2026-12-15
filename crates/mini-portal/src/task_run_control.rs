//! The control room for shared Agent runs (Prompt 56). A *work order* is a root task and every subtask split from it. A supervisor
//! sees the bot runs of the orders in the teams they may read, with who owns them, the step they are at, the decision they wait
//! for and when they last confirmed progress, and can do one thing: pause new dispatch for an order, review what is in flight,
//! then resume it under the permissions they hold *then*.
//!
//! Pausing only stops *new* dispatch: a queued run is not claimed, a stale claim is not taken back, a lead bot cannot split off
//! more work. It never stops, undoes or rewrites a run a device already holds, or one that finished, so each run says what is
//! known about it (`outcome`) and, for a claim that stopped confirming, that its outcome is unknown.
//!
//! Teams are workspaces of one org. Runs of a team the caller cannot read are counted, never described: no title, team, bot
//! or text. Moves go through compare-and-set on the order's `revision`, so two supervisors cannot both win.

use super::{assignee_label, audit, find_task, Names, Scope, TaskRow};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use WorkState::*;

/// The longest reason a supervisor gives for a pause.
pub const MAX_REASON: usize = 280;
/// How far up a task's parents to look for its work order (a subtask chain is never deeper than this).
const MAX_CLIMB: usize = super::work::MAX_SUBTASK_DEPTH + 1;

/// What is known about one run, from the portal's side only.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// Done: it happened, and a pause does not undo it.
    Finished,
    Failed,
    /// A device holds it and confirmed recently: it may still finish and report.
    InFlight,
    /// A device holds it but stopped confirming: it may have finished, or done part of its work.
    Unknown,
    /// The device reported and waits for a person.
    Waiting,
    /// Not claimed by any device yet.
    NotStarted,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Outcome::Finished => "finished",
            Outcome::Failed => "failed",
            Outcome::InFlight => "in_flight",
            Outcome::Unknown => "unknown",
            Outcome::Waiting => "waiting",
            Outcome::NotStarted => "not_started",
        }
    }
}

/// What a run's work says about its outcome at `now`.
pub fn outcome(w: &TaskWork, now: i64) -> Outcome {
    match w.state {
        Done => Outcome::Finished,
        Failed => Outcome::Failed,
        WaitingOwner => Outcome::Waiting,
        Queued => Outcome::NotStarted,
        Claimed | Running => match w.claimed_at {
            Some(at) if now - at <= super::work::RECLAIM_AFTER_MS => Outcome::InFlight,
            _ => Outcome::Unknown,
        },
    }
}

/// The checked run reports neither the device identifier nor the attempt nonce.
#[derive(Serialize)]
#[serde(tag = "state", rename_all = "snake_case")]
enum WorkerContact {
    Recent { at: i64 },
    Expired { at: i64 },
    Reported { at: i64 },
    Unconfirmed,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
enum ReportedPhase {
    Running,
    WaitingOwner,
}

#[derive(Serialize)]
struct PhaseReceipt {
    phase: ReportedPhase,
    at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Progress {
    worker_contact: WorkerContact,
    last_reported_phase: Option<PhaseReceipt>,
}

fn progress(w: &TaskWork, now: i64) -> Progress {
    let exact = w.host.as_deref().is_some_and(super::work::names_exact_attempt);
    let bounded = |at: Option<i64>| at.filter(|&at| exact && at > 0 && at <= now);
    let last_reported_phase = bounded(w.reported_phase_at)
        .and_then(|at| match w.state {
            Running => Some(PhaseReceipt { phase: ReportedPhase::Running, at }),
            WaitingOwner => Some(PhaseReceipt { phase: ReportedPhase::WaitingOwner, at }),
            _ => None,
        });
    let worker_contact = match w.state {
        Claimed | Running => match bounded(w.claimed_at) {
            Some(at) if now - at <= super::work::RECLAIM_AFTER_MS => WorkerContact::Recent { at },
            Some(at) => WorkerContact::Expired { at },
            None => WorkerContact::Unconfirmed,
        },
        WaitingOwner => last_reported_phase.as_ref()
            .map_or(WorkerContact::Unconfirmed, |phase| WorkerContact::Reported { at: phase.at }),
        _ => WorkerContact::Unconfirmed,
    };
    Progress { worker_contact, last_reported_phase }
}

fn outcome_note(o: Outcome, paused: bool, w: &TaskWork) -> String {
    match o {
        Outcome::Finished => "Finished. A pause does not undo it.".into(),
        Outcome::Failed => "Ended in failure. A pause does not change that.".into(),
        Outcome::InFlight => "Held by its owner's device, which confirmed recently. A pause does not stop it: it may still finish and report.".into(),
        Outcome::Unknown => "Its device stopped confirming. The outcome is unknown: it may have finished, or done part of its work. A pause does not undo or stop it, and it is not handed to another device while the order is paused.".into(),
        Outcome::Waiting => w.wait.map(|x| x.message().to_string()).unwrap_or_else(|| "It waits for its owner.".into()),
        Outcome::NotStarted if paused => "Not started. It is held and will not be dispatched while the order is paused.".into(),
        Outcome::NotStarted => "Not started. It waits to be claimed.".into(),
    }
}

fn step_text(w: &TaskWork) -> &'static str {
    match w.state {
        Queued => "Queued",
        Claimed => "Claimed by a device",
        Running => "Running",
        WaitingOwner => "Waiting for its owner",
        Done => "Done",
        Failed => "Failed",
    }
}

/// The root of `t`'s work order, following parents the store still has.
fn root_of(tx: &mut dyn Tx, t: &TaskRow) -> MiniResult<TaskRow> {
    let mut cur = t.clone();
    for _ in 0..MAX_CLIMB {
        let Some(p) = cur.parent_id.clone() else { break };
        match tx.task_by_id(&p)? {
            Some(parent) => cur = parent,
            None => break,
        }
    }
    Ok(cur)
}

fn pause_json(tx: &mut dyn Tx, names: &mut Names, p: Option<&DispatchPause>) -> MiniResult<Value> {
    let Some(p) = p else {
        return Ok(json!({"paused": false, "revision": 0}));
    };
    let who = |tx: &mut dyn Tx, names: &mut Names, id: &Option<String>| -> MiniResult<Value> {
        Ok(match id {
            Some(id) => {
                let u = names.user(tx, id)?;
                json!({"id": id, "name": u["name"]})
            }
            None => Value::Null,
        })
    };
    Ok(json!({
        "paused": p.paused, "revision": p.revision, "reason": p.reason,
        "pausedBy": who(tx, names, &p.paused_by)?, "pausedAt": p.paused_at,
        "resumedBy": who(tx, names, &p.resumed_by)?, "resumedAt": p.resumed_at,
    }))
}

fn moved(tx: &mut dyn Tx, root: &str, why: &str) -> MiniError {
    let mut names = Names::default();
    let cur = tx.dispatch_pause(root).ok().flatten();
    let control = pause_json(tx, &mut names, cur.as_ref()).unwrap_or(Value::Null);
    MiniError::new(ErrorCode::Conflict, why.to_string()).with_detail(json!({"code": "control_changed", "control": control}))
}

/// Refuses new dispatch under a paused work order: claiming queued work, taking a stale claim back, splitting off a subtask.
pub fn dispatch_gate(tx: &mut dyn Tx, t: &TaskRow) -> MiniResult<()> {
    let root = root_of(tx, t)?;
    match tx.dispatch_pause(&root.id)? {
        Some(p) if p.paused => {
            let mut names = Names::default();
            let control = pause_json(tx, &mut names, Some(&p))?;
            Err(MiniError::new(ErrorCode::Conflict, "This work order is paused: no new work is dispatched until a supervisor resumes it.")
                .with_detail(json!({"code": "dispatch_paused", "control": control})))
        }
        _ => Ok(()),
    }
}

/// What the caller may do with the order rooted at `root`: why not, in plain words, or `None` when they may.
fn why_not(tx: &mut dyn Tx, user: &User, root: &TaskRow) -> MiniResult<Option<&'static str>> {
    let sc = Scope::of_task(root);
    if !perm::can(tx, user, Perm::ReadTasks, &sc.target())? {
        return Ok(Some("This work order belongs to a team you cannot see. Only that team's managers, or an org admin, can pause it."));
    }
    if !perm::can(tx, user, Perm::ManageWorkspace, &Target::Workspace(root.workspace_id.clone()))? {
        return Ok(Some("Only managers of the team that owns this work order, or an org admin, can pause or resume it."));
    }
    Ok(None)
}

struct Visibility(HashMap<String, bool>);

impl Visibility {
    fn can_read(&mut self, tx: &mut dyn Tx, user: &User, t: &TaskRow) -> MiniResult<bool> {
        let sc = Scope::of_task(t);
        if let Some(v) = self.0.get(&sc.key) {
            return Ok(*v);
        }
        let v = perm::can(tx, user, Perm::ReadTasks, &sc.target())?;
        self.0.insert(sc.key, v);
        Ok(v)
    }
}

fn counts_json(c: &HashMap<&'static str, i64>) -> Value {
    let get = |k: &str| c.get(k).copied().unwrap_or(0);
    json!({
        "finished": get("finished"), "failed": get("failed"), "inFlight": get("in_flight"),
        "unknown": get("unknown"), "waiting": get("waiting"), "notStarted": get("not_started"),
    })
}

/// The work orders of an org that have runs the caller can see (only `only` when given), most urgent first.
fn orders(tx: &mut dyn Tx, user: &User, org_id: &str, only: Option<&str>, now: i64) -> MiniResult<Vec<Value>> {
    let all = tx.tasks_for_org(org_id, None)?;
    let by_id: HashMap<&str, &TaskRow> = all.iter().map(|t| (t.id.as_str(), t)).collect();
    let mut groups: Vec<(String, Vec<&TaskRow>)> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    for t in all.iter().filter(|t| t.work.is_some()) {
        let mut root = t;
        for _ in 0..MAX_CLIMB {
            match root.parent_id.as_deref().and_then(|p| by_id.get(p)) {
                Some(p) => root = p,
                None => break,
            }
        }
        if only.is_some_and(|o| o != root.id) {
            continue;
        }
        let i = *at.entry(root.id.clone()).or_insert_with(|| {
            groups.push((root.id.clone(), Vec::new()));
            groups.len() - 1
        });
        groups[i].1.push(t);
    }
    let pauses: HashMap<String, DispatchPause> = tx.dispatch_pauses_for_org(org_id)?.into_iter().map(|p| (p.task_id.clone(), p)).collect();
    let mut names = Names::default();
    let mut vis = Visibility(HashMap::new());
    let mut out: Vec<(bool, i64, Value)> = Vec::new();
    for (root_id, runs) in groups {
        let root = by_id[root_id.as_str()];
        let pause = pauses.get(&root_id);
        let paused = pause.is_some_and(|p| p.paused);
        let active = runs.iter().any(|t| t.work.as_ref().is_some_and(|w| !matches!(w.state, Done | Failed)));
        let mut seen = Vec::new();
        let mut hidden = 0;
        let mut counts: HashMap<&'static str, i64> = HashMap::new();
        let mut latest = 0;
        for t in &runs {
            let w = t.work.as_ref().expect("grouped by work");
            *counts.entry(outcome(w, now).as_str()).or_default() += 1;
            if !vis.can_read(tx, user, t)? {
                hidden += 1;
                continue;
            }
            let o = outcome(w, now);
            let legacy_progress = if matches!(w.state, Claimed | Running) { w.claimed_at.unwrap_or(t.updated_at) } else { t.updated_at };
            latest = latest.max(legacy_progress);
            let team = tx.workspace_by_id(&t.workspace_id)?.map(|w| json!({"id": w.id, "name": w.name}));
            let decision = if w.state == WaitingOwner {
                Some(json!({"kind": "owner", "text": w.wait.map(|x| x.message()).unwrap_or("It waits for its owner.")}))
            } else if t.approval_status == "pending" {
                Some(json!({"kind": "approval", "text": "An approval request for this task is open."}))
            } else {
                None
            };
            let parent_seen = match t.parent_id.as_deref().and_then(|p| by_id.get(p)) {
                Some(p) => vis.can_read(tx, user, p)?.then(|| p.id.clone()),
                None => None,
            };
            seen.push(json!({
                "taskId": t.id, "title": t.title, "team": team, "assignee": assignee_label(tx, user, &mut names, t)?,
                "parentId": parent_seen, "state": w.state, "step": step_text(w), "outcome": o.as_str(),
                "note": outcome_note(o, paused, w), "pendingDecision": decision,
                "lastProgressAt": legacy_progress, "heldByDevice": matches!(w.state, Claimed | Running),
                "progress": progress(w, now),
            }));
        }
        if seen.is_empty() || (!active && !paused) {
            continue;
        }
        let root_visible = vis.can_read(tx, user, root)?;
        let team = if root_visible { tx.workspace_by_id(&root.workspace_id)?.map(|w| json!({"id": w.id, "name": w.name})) } else { None };
        let blocker = why_not(tx, user, root)?;
        let ctl = pause_json(tx, &mut names, pause)?;
        out.push((paused, latest, json!({
            "id": root.id, "title": root_visible.then(|| root.title.clone()), "team": team, "rootVisible": root_visible,
            "paused": paused, "revision": pause.map_or(0, |p| p.revision), "control": ctl,
            "canIntervene": blocker.is_none(), "cannotInterveneBecause": blocker,
            "runs": seen, "hiddenRuns": hidden, "counts": counts_json(&counts),
            "limits": "Pausing stops new dispatch only. It does not stop, undo or roll back anything already claimed, running or finished.",
        })));
    }
    out.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)));
    Ok(out.into_iter().map(|x| x.2).collect())
}

/// `GET /orgs/{org}/control-room`: the active work orders with runs the caller may read.
pub fn room(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = crate::service::find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let now = now_ms();
    Ok(json!({"orders": orders(tx, user, &org.id, None, now)?, "at": now}))
}

/// `GET /tasks/{id}/control`: the work order `id` belongs to, to review before pausing or resuming.
pub fn get(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    view(tx, user, id)
}

fn view(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<Value> {
    let t = find_task(tx, id)?;
    perm::require(tx, user, Perm::ReadTasks, &Scope::of_task(&t).target())?;
    let root = root_of(tx, &t)?;
    let mut list = orders(tx, user, &t.org_id, Some(&root.id), now_ms())?;
    match list.pop() {
        Some(o) => Ok(json!({"order": o})),
        None => Err(MiniError::not_found("No bot runs in this work order that you can see.")),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PauseIn {
    /// The revision the caller saw (0 when the order was never paused).
    pub revision: i64,
    #[serde(default)]
    pub reason: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeIn {
    pub revision: i64,
    /// The caller looked at what is still in flight before resuming.
    #[serde(default)]
    pub reviewed: bool,
}

/// Loads the order for a move and checks, now, that the caller may make it.
fn for_move(tx: &mut dyn Tx, user: &User, id: &str) -> MiniResult<(TaskRow, Option<DispatchPause>)> {
    let t = find_task(tx, id)?;
    perm::require(tx, user, Perm::ReadTasks, &Scope::of_task(&t).target())?;
    let root = root_of(tx, &t)?;
    if let Some(why) = why_not(tx, user, &root)? {
        return Err(MiniError::forbidden(why));
    }
    let cur = tx.dispatch_pause(&root.id)?;
    Ok((root, cur))
}

/// Whether any task of the order has bot work, whoever may read it.
fn tree_has_runs(tx: &mut dyn Tx, root: &TaskRow) -> MiniResult<bool> {
    let all = tx.tasks_for_org(&root.org_id, None)?;
    let by_id: HashMap<&str, &TaskRow> = all.iter().map(|t| (t.id.as_str(), t)).collect();
    Ok(all.iter().filter(|t| t.work.is_some()).any(|t| {
        let mut top = t;
        for _ in 0..MAX_CLIMB {
            match top.parent_id.as_deref().and_then(|p| by_id.get(p)) {
                Some(p) => top = p,
                None => break,
            }
        }
        top.id == root.id
    }))
}

fn in_flight_detail(tx: &mut dyn Tx, user: &User, org_id: &str, root: &str) -> MiniResult<Value> {
    let o = orders(tx, user, org_id, Some(root), now_ms())?.pop().unwrap_or(Value::Null);
    Ok(o["counts"].clone())
}

/// `POST /tasks/{id}/control/pause {revision, reason}`: stop new dispatch for the order. Runs a device already holds go on.
pub fn pause(tx: &mut dyn Tx, user: &User, id: &str, input: PauseIn) -> MiniResult<Value> {
    let reason = input.reason.trim().to_string();
    if reason.chars().count() > MAX_REASON || reason.chars().any(|c| c.is_control() && c != '\n') {
        return Err(MiniError::invalid(format!("A reason is at most {MAX_REASON} characters of plain text.")));
    }
    let (root, cur) = for_move(tx, user, id)?;
    let rev = cur.as_ref().map_or(0, |p| p.revision);
    if input.revision != rev {
        return Err(moved(tx, &root.id, "Another supervisor changed this work order first. Review it again."));
    }
    if cur.as_ref().is_some_and(|p| p.paused) {
        return Err(moved(tx, &root.id, "This work order is already paused."));
    }
    if !tree_has_runs(tx, &root)? {
        return Err(MiniError::invalid("No bot runs in this work order."));
    }
    let now = now_ms();
    let next = DispatchPause {
        task_id: root.id.clone(),
        org_id: root.org_id.clone(),
        paused: true,
        revision: rev + 1,
        reason: reason.clone(),
        paused_by: Some(user.id.clone()),
        paused_at: Some(now),
        resumed_by: cur.as_ref().and_then(|p| p.resumed_by.clone()),
        resumed_at: cur.as_ref().and_then(|p| p.resumed_at),
    };
    if !tx.dispatch_pause_swap(&next, rev)? {
        return Err(moved(tx, &root.id, "Another supervisor changed this work order first. Review it again."));
    }
    let counts = in_flight_detail(tx, user, &root.org_id, &root.id)?;
    audit(tx, &root.org_id, user, None, "task.dispatch_paused", "task", &root.id, json!({"revision": next.revision, "reason": reason, "runs": counts}))?;
    view(tx, user, &root.id)
}

/// `POST /tasks/{id}/control/resume {revision, reviewed}`: dispatch again. The caller's permissions are checked now, not the
/// pauser's, and every claim after it still checks its own.
pub fn resume(tx: &mut dyn Tx, user: &User, id: &str, input: ResumeIn) -> MiniResult<Value> {
    let (root, cur) = for_move(tx, user, id)?;
    let rev = cur.as_ref().map_or(0, |p| p.revision);
    if input.revision != rev {
        return Err(moved(tx, &root.id, "Another supervisor changed this work order first. Review it again."));
    }
    let Some(cur) = cur.filter(|p| p.paused) else {
        return Err(moved(tx, &root.id, "This work order is not paused."));
    };
    if !input.reviewed {
        return Err(MiniError::invalid("Review what is still in flight before resuming.").with_detail(json!({"code": "review_required"})));
    }
    let now = now_ms();
    let next = DispatchPause { paused: false, revision: rev + 1, resumed_by: Some(user.id.clone()), resumed_at: Some(now), ..cur };
    if !tx.dispatch_pause_swap(&next, rev)? {
        return Err(moved(tx, &root.id, "Another supervisor changed this work order first. Review it again."));
    }
    let counts = in_flight_detail(tx, user, &root.org_id, &root.id)?;
    audit(tx, &root.org_id, user, None, "task.dispatch_resumed", "task", &root.id, json!({"revision": next.revision, "runs": counts}))?;
    view(tx, user, &root.id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn work(state: WorkState, claimed_at: Option<i64>) -> TaskWork {
        TaskWork { state, wait: None, host: Some("h".into()), claimed_at, reported_phase_at: None, error: None, held: None, deferred_until: None }
    }

    #[test]
    fn a_claim_that_stopped_confirming_is_unknown_never_assumed_finished_or_failed() {
        let now = 10_000_000;
        let fresh = work(Running, Some(now - 1000));
        let stale = work(Running, Some(now - super::super::work::RECLAIM_AFTER_MS - 1));
        assert_eq!(outcome(&fresh, now), Outcome::InFlight);
        assert_eq!(outcome(&stale, now), Outcome::Unknown);
        assert_eq!(outcome(&work(Claimed, None), now), Outcome::Unknown);
        assert_eq!(outcome(&work(Done, None), now), Outcome::Finished);
        assert_eq!(outcome(&work(Queued, None), now), Outcome::NotStarted);
    }

    #[test]
    fn the_notes_never_say_a_pause_undoes_anything() {
        let w = work(Running, Some(1));
        for o in [Outcome::Finished, Outcome::Failed, Outcome::InFlight, Outcome::Unknown, Outcome::NotStarted] {
            let n = outcome_note(o, true, &w).to_lowercase();
            assert!(!n.contains("undone") && !n.contains("rolled back") && !n.contains("cancelled"), "{n}");
        }
        assert!(outcome_note(Outcome::Unknown, true, &w).contains("unknown"));
    }
}
