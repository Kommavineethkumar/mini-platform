//! Decision records: the team's durable "what we decided and why", kept next to the work it affects.
//!
//! A decision is an ordinary task labelled "Decision" (the teamboard's decision template keeps working unchanged). Its
//! substance lives in append-only versions (`decision_versions`): owner, outcome, rationale, evidence links and an
//! optional review date. Rules:
//!
//! - Anyone who may write tasks in the decision's scope may *suggest* a version. A suggestion never changes what applies.
//! - The decision's owner or a project manager ([`can_decide`]) approves or declines a suggestion. The current decision
//!   is the highest approved version; approving a later version supersedes the earlier ones without editing them.
//! - A version's content is never edited. Its status moves once, from `suggested` to `approved` or `declined`.
//! - Concurrent edits: a suggestion names the approved version it was written against (`baseVersion`); it is refused
//!   when that is no longer current, and it cannot be approved once another version has been approved since.
//! - Work (a task or a shared snapshot) reviewed under a decision is recorded in `decision_refs` with the version that
//!   applied at that moment, so a reader can see both that version and whether it still applies.
//! - Evidence is stored as written; whether this reader may still open it is decided on every read.
//!
//! A database with no versions behaves exactly as before: none of this runs unless a client calls it.

use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::service::{audit, conflict};
use crate::store::Tx;
use crate::tasks::{clean_due, date_after, TaskRow};
use mini_contract::{now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// The label that makes a task a decision record (the teamboard's `DECISION_LABEL`, matched case-insensitively).
pub const DECISION_LABEL: &str = "Decision";
pub const MAX_OUTCOME_CHARS: usize = 2_000;
pub const MAX_RATIONALE_CHARS: usize = 10_000;
pub const MAX_EVIDENCE: usize = 20;

/// A new version, as a client writes it.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionIn {
    pub owner_id: String,
    pub outcome: String,
    pub rationale: String,
    #[serde(default)]
    pub evidence: Vec<DecisionEvidence>,
    /// `YYYY-MM-DD`; empty or absent for none. Each version carries its own; approving does not change it.
    #[serde(default)]
    pub review_date: Option<String>,
    /// The approved version the writer was looking at (`None` when the decision had none yet).
    #[serde(default)]
    pub base_version: Option<i64>,
}

/// `POST /tasks/{id}/decision/reviews`: the task or snapshot reviewed under the decision's current version.
#[derive(Debug, Clone, Deserialize)]
pub struct ReviewIn {
    pub kind: DecisionLinkKind,
    pub id: String,
}

pub fn is_decision(t: &TaskRow) -> bool {
    t.labels.iter().any(|l| l.trim().eq_ignore_ascii_case(DECISION_LABEL))
}

fn task_target(t: &TaskRow) -> Target {
    match &t.project_id {
        Some(p) => Target::Project(p.clone()),
        None => Target::Workspace(t.workspace_id.clone()),
    }
}

/// The decision task, readable by `user`. Not-found for anything the user may not see, so existence does not leak.
fn find_decision(tx: &mut Tx<'_>, user: &User, task_id: &str) -> MiniResult<TaskRow> {
    let t = tx.task_by_id(task_id)?.ok_or_else(|| MiniError::not_found("Decision not found."))?;
    perm::require(tx, user, Perm::ReadTasks, &task_target(&t))?;
    if !is_decision(&t) {
        return Err(MiniError::invalid("Label the task \"Decision\" before recording a decision on it."));
    }
    Ok(t)
}

/// Who may approve or decline a suggested version: its owner or a project manager. This is the one place that rule
/// lives. "Project manager" is the portal's `ManageProject` permission (project managers, workspace and org admins);
/// for a workspace task with no project it is `ManageWorkspace`. Either way the person must still be able to write tasks
/// there, so someone who lost write access cannot approve.
pub fn can_decide(tx: &mut Tx<'_>, user: &User, decision: &TaskRow, v: &DecisionVersion) -> MiniResult<bool> {
    if !perm::can(tx, user, Perm::WriteTasks, &task_target(decision))? {
        return Ok(false);
    }
    if v.owner_id == user.id {
        return Ok(true);
    }
    match &decision.project_id {
        Some(p) => perm::can(tx, user, Perm::ManageProject, &Target::Project(p.clone())),
        None => perm::can(tx, user, Perm::ManageWorkspace, &Target::Workspace(decision.workspace_id.clone())),
    }
}

/// The highest approved version, which is the decision that applies now.
pub fn current(versions: &[DecisionVersion]) -> Option<&DecisionVersion> {
    versions.iter().filter(|v| v.status == DecisionStatus::Approved).max_by_key(|v| v.version)
}

/// May `user` open this snapshot now? It mirrors `snapshots::open` for a signed-in member: still live (not revoked or
/// expired), in the decision's org, and its workspace or project visible to the reader.
fn snapshot_readable(tx: &mut Tx<'_>, user: &User, org_id: &str, s: &SnapshotRow, now: i64) -> bool {
    if s.revoked_at.is_some() || s.expires_at <= now || s.org_id != org_id {
        return false;
    }
    if !perm::can(tx, user, Perm::ReadOrg, &Target::Org(s.org_id.clone())).unwrap_or(false) {
        return false;
    }
    if let Some(p) = &s.project_id {
        return perm::can(tx, user, Perm::ViewProject, &Target::Project(p.clone())).unwrap_or(false);
    }
    if let Some(w) = &s.workspace_id {
        return perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.clone())).unwrap_or(false);
    }
    true
}

/// The title of a linked task or snapshot when `user` may open it now; `None` when it is gone or no longer theirs to see.
fn linked_title(tx: &mut Tx<'_>, user: &User, org_id: &str, kind: DecisionLinkKind, id: &str) -> MiniResult<Option<String>> {
    match kind {
        DecisionLinkKind::Task => {
            let Some(t) = tx.task_by_id(id)? else { return Ok(None) };
            let ok = t.org_id == org_id && perm::can(tx, user, Perm::ReadTasks, &task_target(&t))?;
            Ok(ok.then_some(t.title))
        }
        DecisionLinkKind::Snapshot => {
            // An organisation page can change after it was read, so it is no evidence of what was known when this was decided.
            let Some(s) = tx.snapshot_by_id(id)?.filter(|s| s.kind != super::snapshots::PAGE_KIND) else { return Ok(None) };
            Ok(snapshot_readable(tx, user, org_id, &s, now_ms()).then_some(s.title))
        }
    }
}

fn person(tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
    Ok(match tx.user_by_id(id)? {
        Some(u) => json!({"id": u.id, "name": u.name}),
        None => json!({"id": id, "name": "Unknown"}),
    })
}

fn version_json(tx: &mut Tx<'_>, user: &User, decision: &TaskRow, v: &DecisionVersion, current: Option<i64>) -> MiniResult<Value> {
    let mut evidence = Vec::with_capacity(v.evidence.len());
    for e in &v.evidence {
        // A reader who may no longer open a link sees that it exists, not what it was.
        evidence.push(match linked_title(tx, user, &decision.org_id, e.kind, &e.id)? {
            Some(title) => json!({"kind": e.kind, "id": e.id, "readable": true, "title": title}),
            None => json!({"kind": e.kind, "id": e.id, "readable": false}),
        });
    }
    let decided_by = match &v.decided_by {
        Some(id) => person(tx, id)?,
        None => Value::Null,
    };
    let today = date_after(now_ms(), 0);
    let suggested = v.status == DecisionStatus::Suggested;
    // Whether this reader may approve or decline it now, and whether it was written against a version since replaced
    // (it can then only be declined). The same rules as `decide`; the server still checks on every call.
    let may_decide = suggested && can_decide(tx, user, decision, v)?;
    let stale = suggested && v.base_version != current;
    Ok(json!({
        "taskId": v.task_id,
        "version": v.version,
        "baseVersion": v.base_version,
        "status": v.status,
        "current": Some(v.version) == current,
        "superseded": v.status == DecisionStatus::Approved && current.is_some_and(|c| c > v.version),
        "owner": person(tx, &v.owner_id)?,
        "outcome": v.outcome,
        "rationale": v.rationale,
        "evidence": evidence,
        "reviewDate": v.review_date,
        "reviewDue": v.review_date.as_deref().is_some_and(|d| d <= today.as_str()),
        "createdBy": person(tx, &v.created_by)?,
        "createdAt": v.created_at,
        "decidedBy": decided_by,
        "decidedAt": v.decided_at,
        "canDecide": may_decide,
        "stale": stale,
    }))
}

fn secret_error(field: &str, hits: &[redact::Finding]) -> MiniError {
    let findings: Vec<Value> = hits.iter().map(|f| json!({"field": field, "kind": f.kind, "line": f.line})).collect();
    MiniError::invalid("This decision contains what looks like a secret. Remove it before saving.")
        .with_detail(json!({"code": "secrets_detected", "findings": findings}))
}

fn clean_text(field: &str, s: &str, max: usize) -> MiniResult<String> {
    let s = s.trim();
    if s.is_empty() || s.chars().count() > max {
        return Err(MiniError::invalid(format!("{field} must be 1–{max} characters.")));
    }
    let hits = redact::scan(s);
    if !hits.is_empty() {
        return Err(secret_error(field, &hits));
    }
    Ok(s.to_string())
}

/// `GET /tasks/{id}/decision`: the current version, every version (suggestions included) and the work reviewed under
/// each, as this reader may see it.
pub fn view(tx: &mut Tx<'_>, user: &User, task_id: &str) -> MiniResult<Value> {
    let decision = find_decision(tx, user, task_id)?;
    let versions = tx.decision_versions(task_id)?;
    let cur = current(&versions).map(|v| v.version);
    let mut out = Vec::with_capacity(versions.len());
    for v in versions.iter().rev() {
        out.push(version_json(tx, user, &decision, v, cur)?);
    }
    let current_json = match versions.iter().find(|v| Some(v.version) == cur) {
        Some(v) => version_json(tx, user, &decision, v, cur)?,
        None => Value::Null,
    };
    // Work the reader cannot open is left out entirely: listing it would say it exists.
    let mut reviewed = Vec::new();
    for r in tx.decision_refs_for_decision(task_id)? {
        if let Some(title) = linked_title(tx, user, &decision.org_id, r.ref_kind, &r.ref_id)? {
            reviewed.push(json!({
                "kind": r.ref_kind, "id": r.ref_id, "title": title, "version": r.version,
                "stillApplies": Some(r.version) == cur, "reviewedBy": person(tx, &r.created_by)?, "reviewedAt": r.created_at,
            }));
        }
    }
    let can_write = perm::can(tx, user, Perm::WriteTasks, &task_target(&decision))?;
    Ok(json!({
        "decision": {"taskId": decision.id, "title": decision.title, "workspaceId": decision.workspace_id, "projectId": decision.project_id},
        "current": current_json,
        "versions": out,
        "reviewedWork": reviewed,
        "canSuggest": can_write,
    }))
}

/// `POST /tasks/{id}/decision/versions`: write a suggested version. It applies only once approved.
pub fn suggest(tx: &mut Tx<'_>, user: &User, task_id: &str, input: VersionIn) -> MiniResult<Value> {
    let decision = find_decision(tx, user, task_id)?;
    perm::require(tx, user, Perm::WriteTasks, &task_target(&decision))?;
    let versions = tx.decision_versions(task_id)?;
    let cur = current(&versions).map(|v| v.version);
    if input.base_version != cur {
        return Err(conflict("This decision changed since you opened it. Review the current version and suggest again.")
            .with_detail(json!({"currentVersion": cur})));
    }
    let outcome = clean_text("outcome", &input.outcome, MAX_OUTCOME_CHARS)?;
    let rationale = clean_text("rationale", &input.rationale, MAX_RATIONALE_CHARS)?;
    let review_date = clean_due(input.review_date.as_deref().unwrap_or(""))
        .map_err(|_| MiniError::invalid("A review date looks like 2026-11-30."))?;
    let owner = tx
        .user_by_id(input.owner_id.trim())?
        .ok_or_else(|| MiniError::invalid("The owner must be someone who can see this decision."))?;
    if !perm::can(tx, &owner, Perm::ReadTasks, &task_target(&decision))? {
        return Err(MiniError::invalid("The owner must be someone who can see this decision."));
    }
    if input.evidence.len() > MAX_EVIDENCE {
        return Err(MiniError::invalid(format!("A decision cites at most {MAX_EVIDENCE} pieces of evidence.")));
    }
    let mut evidence: Vec<DecisionEvidence> = Vec::with_capacity(input.evidence.len());
    for e in input.evidence {
        let e = DecisionEvidence { kind: e.kind, id: e.id.trim().to_string() };
        if evidence.contains(&e) {
            continue;
        }
        // Only evidence the writer may open now; the same answer for "missing" and "not yours", so nothing leaks.
        if (e.kind == DecisionLinkKind::Task && e.id == decision.id)
            || linked_title(tx, user, &decision.org_id, e.kind, &e.id)?.is_none()
        {
            return Err(MiniError::invalid(format!("Evidence {} {} is not something you can open.", e.kind, e.id)));
        }
        evidence.push(e);
    }
    let v = DecisionVersion {
        task_id: decision.id.clone(),
        version: versions.iter().map(|v| v.version).max().unwrap_or(0) + 1,
        base_version: cur,
        status: DecisionStatus::Suggested,
        owner_id: owner.id,
        outcome,
        rationale,
        evidence,
        review_date,
        created_by: user.id.clone(),
        created_at: now_ms(),
        decided_by: None,
        decided_at: None,
    };
    tx.insert_decision_version(&v)?;
    audit(
        tx,
        Some(&decision.org_id),
        Some(user),
        "decision.suggest",
        "task",
        &decision.id,
        json!({"version": v.version, "baseVersion": v.base_version, "workspaceId": decision.workspace_id, "projectId": decision.project_id}),
    )?;
    Ok(json!({"version": version_json(tx, user, &decision, &v, cur)?}))
}

/// `POST /tasks/{id}/decision/versions/{n}/approve|decline`.
pub fn decide(tx: &mut Tx<'_>, user: &User, task_id: &str, version: i64, approve: bool) -> MiniResult<Value> {
    let decision = find_decision(tx, user, task_id)?;
    let versions = tx.decision_versions(task_id)?;
    let v = versions
        .iter()
        .find(|v| v.version == version)
        .ok_or_else(|| MiniError::not_found("That version does not exist."))?
        .clone();
    if !can_decide(tx, user, &decision, &v)? {
        return Err(MiniError::forbidden("Only the decision's owner or a project manager can approve or decline it."));
    }
    if v.status != DecisionStatus::Suggested {
        return Err(conflict(format!("Version {version} was already {}.", v.status)));
    }
    let cur = current(&versions).map(|v| v.version);
    if approve && v.base_version != cur {
        return Err(conflict("Another version was approved after this one was suggested. Suggest it again against the current version.")
            .with_detail(json!({"currentVersion": cur})));
    }
    let status = if approve { DecisionStatus::Approved } else { DecisionStatus::Declined };
    let at = now_ms();
    if !tx.decide_decision_version(task_id, version, status, &user.id, at)? {
        return Err(conflict(format!("Version {version} was already decided.")));
    }
    audit(
        tx,
        Some(&decision.org_id),
        Some(user),
        if approve { "decision.approve" } else { "decision.decline" },
        "task",
        &decision.id,
        json!({"version": version, "supersedes": if approve { cur } else { None }, "workspaceId": decision.workspace_id, "projectId": decision.project_id}),
    )?;
    let decided = DecisionVersion { status, decided_by: Some(user.id.clone()), decided_at: Some(at), ..v };
    let new_cur = if approve { Some(version) } else { cur };
    Ok(json!({"version": version_json(tx, user, &decision, &decided, new_cur)?}))
}

/// `POST /tasks/{id}/decision/reviews`: record that a task or snapshot was reviewed under the decision as it stands now.
pub fn record_review(tx: &mut Tx<'_>, user: &User, task_id: &str, kind: DecisionLinkKind, ref_id: &str) -> MiniResult<Value> {
    let decision = find_decision(tx, user, task_id)?;
    perm::require(tx, user, Perm::WriteTasks, &task_target(&decision))?;
    let ref_id = ref_id.trim();
    if kind == DecisionLinkKind::Task && ref_id == decision.id {
        return Err(MiniError::invalid("A decision is not reviewed under itself."));
    }
    let Some(title) = linked_title(tx, user, &decision.org_id, kind, ref_id)? else {
        return Err(MiniError::not_found("That work was not found."));
    };
    if kind == DecisionLinkKind::Task {
        let work = tx.task_by_id(ref_id)?.ok_or_else(|| MiniError::not_found("That work was not found."))?;
        perm::require(tx, user, Perm::WriteTasks, &task_target(&work))?;
    }
    let versions = tx.decision_versions(task_id)?;
    let Some(cur) = current(&versions).map(|v| v.version) else {
        return Err(MiniError::invalid("This decision has no approved version yet."));
    };
    let r = DecisionRef {
        decision_task_id: decision.id.clone(),
        ref_kind: kind,
        ref_id: ref_id.to_string(),
        version: cur,
        created_by: user.id.clone(),
        created_at: now_ms(),
    };
    let added = tx.insert_decision_ref(&r)?;
    if added {
        audit(
            tx,
            Some(&decision.org_id),
            Some(user),
            "decision.review",
            "task",
            &decision.id,
            json!({"version": cur, "kind": kind, "id": r.ref_id}),
        )?;
    }
    Ok(json!({"review": {"kind": kind, "id": r.ref_id, "title": title, "version": cur, "added": added}}))
}

/// Called by `tasks::delete_task`. A decision task that already has versions is history the team relies on, so it can
/// not be deleted (tasks cascade to their versions); supersede it instead. A decision task with no versions, and any
/// reviewed work, deletes as before: reviews of deleted work keep their row and read as an unreadable link.
pub fn guard_delete(tx: &mut Tx<'_>, t: &TaskRow) -> MiniResult<()> {
    if is_decision(t) && !tx.decision_versions(&t.id)?.is_empty() {
        return Err(conflict(
            "This decision has recorded versions and cannot be deleted. Suggest a new version to supersede it instead.",
        ));
    }
    Ok(())
}

/// `GET /tasks/{id}/decisions` (or a snapshot's): each decision this work was reviewed under that the reader may see,
/// with the version that applied at the latest review, the current version, and whether that still applies.
pub fn for_work(tx: &mut Tx<'_>, user: &User, kind: DecisionLinkKind, id: &str) -> MiniResult<Value> {
    let org_id = match kind {
        DecisionLinkKind::Task => {
            let t = tx.task_by_id(id)?.ok_or_else(|| MiniError::not_found("Not found."))?;
            perm::require(tx, user, Perm::ReadTasks, &task_target(&t))?;
            t.org_id
        }
        DecisionLinkKind::Snapshot => {
            let s = tx.snapshot_by_id(id)?.ok_or_else(|| MiniError::not_found("Not found."))?;
            if !snapshot_readable(tx, user, &s.org_id, &s, now_ms()) {
                return Err(MiniError::not_found("Not found."));
            }
            s.org_id
        }
    };
    // Latest review per decision (refs come oldest first, so later rows win).
    let mut latest: Vec<DecisionRef> = Vec::new();
    for r in tx.decision_refs_for_work(kind, id)? {
        match latest.iter_mut().find(|l| l.decision_task_id == r.decision_task_id) {
            Some(l) => *l = r,
            None => latest.push(r),
        }
    }
    let mut out = Vec::new();
    for r in latest {
        let Some(decision) = tx.task_by_id(&r.decision_task_id)? else { continue };
        if decision.org_id != org_id || !perm::can(tx, user, Perm::ReadTasks, &task_target(&decision))? {
            continue;
        }
        let versions = tx.decision_versions(&decision.id)?;
        let cur = current(&versions).map(|v| v.version);
        let Some(reviewed) = versions.iter().find(|v| v.version == r.version) else { continue };
        let current_json = match versions.iter().find(|v| Some(v.version) == cur) {
            Some(v) => version_json(tx, user, &decision, v, cur)?,
            None => Value::Null,
        };
        out.push(json!({
            "decision": {"taskId": decision.id, "title": decision.title},
            "reviewedUnder": version_json(tx, user, &decision, reviewed, cur)?,
            "current": current_json,
            "stillApplies": Some(r.version) == cur,
            "reviewedAt": r.created_at,
        }));
    }
    Ok(json!({"decisions": out}))
}

#[cfg(test)]
mod tests {
    use crate::collaboration_tests::common::*;
    use super::*;
    use crate::store::Store;

    fn store(p: &TestPortal) -> Store {
        p.portal.as_ref().unwrap().state().store.clone()
    }

    fn user(p: &TestPortal, email: &str) -> User {
        let email = email.to_string();
        p.rt.block_on(store(p).read(move |tx| Ok(tx.user_by_email(&email)?.unwrap().0))).unwrap()
    }

    fn run<T: Send + 'static>(p: &TestPortal, f: impl FnOnce(&mut Tx<'_>) -> MiniResult<T> + Send + 'static) -> MiniResult<T> {
        p.rt.block_on(store(p).write(f))
    }

    fn version_in(owner: &str, outcome: &str, evidence: Vec<DecisionEvidence>, base: Option<i64>) -> VersionIn {
        VersionIn {
            owner_id: owner.into(),
            outcome: outcome.into(),
            rationale: "Because the measurements said so.".into(),
            evidence,
            review_date: Some("2027-01-15".into()),
            base_version: base,
        }
    }

    fn task(p: &TestPortal, c: &Crew, title: &str, labels: serde_json::Value) -> String {
        let t = p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.rahul, json!({"title": title, "labels": labels})));
        t["task"]["id"].as_str().unwrap().to_string()
    }

    fn task_ev(id: &str) -> DecisionEvidence {
        DecisionEvidence { kind: DecisionLinkKind::Task, id: id.into() }
    }

    /// The fixture: one decision, approved, referenced by two reviewed tasks, then superseded by a second approved version.
    #[test]
    fn a_decision_changes_after_two_tasks_reference_it() {
        let p = start();
        let c = crew(&p);
        let (priya, rahul, lena, olga) = (
            user(&p, "priya@acme.test"),
            user(&p, "rahul@acme.test"),
            user(&p, "lena@acme.test"),
            user(&p, "olga@acme.test"),
        );
        let decision = task(&p, &c, "Storage engine", json!(["Decision"]));
        let bench = task(&p, &c, "Benchmark SQLite vs files", json!([]));
        let work_a = task(&p, &c, "Ship sync v1", json!([]));
        let work_b = task(&p, &c, "Ship export", json!([]));
        let plain = task(&p, &c, "Not a decision", json!([]));

        // A task without the label is not a decision; an empty record is not an error.
        let (r, id) = (rahul.clone(), plain.clone());
        assert!(run(&p, move |tx| view(tx, &r, &id)).is_err());
        let (r, d) = (rahul.clone(), decision.clone());
        let empty = run(&p, move |tx| view(tx, &r, &d)).unwrap();
        assert_eq!(empty["current"], Value::Null);
        assert_eq!(empty["versions"], json!([]));

        // Rahul suggests v1 with himself as owner; a suggestion is not the decision.
        let (r, d, b, owner) = (rahul.clone(), decision.clone(), bench.clone(), rahul.id.clone());
        let v1 = run(&p, move |tx| suggest(tx, &r, &d, version_in(&owner, "Use SQLite", vec![task_ev(&b)], None))).unwrap();
        assert_eq!(v1["version"]["status"], "suggested");
        let (r, d) = (rahul.clone(), decision.clone());
        assert_eq!(run(&p, move |tx| view(tx, &r, &d)).unwrap()["current"], Value::Null);

        // Recording a review needs an approved version.
        let (r, d, a) = (rahul.clone(), decision.clone(), work_a.clone());
        assert!(run(&p, move |tx| record_review(tx, &r, &d, DecisionLinkKind::Task, &a)).is_err());

        // The owner approves v1; two tasks are reviewed under it.
        let (r, d) = (rahul.clone(), decision.clone());
        assert_eq!(run(&p, move |tx| decide(tx, &r, &d, 1, true)).unwrap()["version"]["current"], true);
        for w in [&work_a, &work_b] {
            let (r, d, w) = (rahul.clone(), decision.clone(), w.clone());
            assert_eq!(run(&p, move |tx| record_review(tx, &r, &d, DecisionLinkKind::Task, &w)).unwrap()["review"]["version"], 1);
        }

        // Priya (workspace admin) supersedes it: v2 against base 1, approved as a manager.
        let (pr, d, owner) = (priya.clone(), decision.clone(), rahul.id.clone());
        run(&p, move |tx| suggest(tx, &pr, &d, version_in(&owner, "Use SQLite with WAL and a nightly export", vec![], Some(1)))).unwrap();
        let (pr, d) = (priya.clone(), decision.clone());
        run(&p, move |tx| decide(tx, &pr, &d, 2, true)).unwrap();

        // From the task: the version that applied when it was reviewed, the current one, and that it no longer applies.
        let (r, a) = (rahul.clone(), work_a.clone());
        let from_task = run(&p, move |tx| for_work(tx, &r, DecisionLinkKind::Task, &a)).unwrap();
        let d0 = &from_task["decisions"][0];
        assert_eq!(d0["reviewedUnder"]["version"], 1);
        assert_eq!(d0["reviewedUnder"]["outcome"], "Use SQLite");
        assert_eq!(d0["reviewedUnder"]["superseded"], true);
        assert_eq!(d0["current"]["version"], 2);
        assert_eq!(d0["stillApplies"], false);

        // The record keeps the past unedited and lists both reviews against v1.
        let (r, d) = (rahul.clone(), decision.clone());
        let rec = run(&p, move |tx| view(tx, &r, &d)).unwrap();
        assert_eq!(rec["current"]["version"], 2);
        assert_eq!(rec["versions"][1]["outcome"], "Use SQLite");
        assert_eq!(rec["versions"][1]["status"], "approved");
        assert_eq!(rec["reviewedWork"].as_array().unwrap().len(), 2);
        assert!(rec["reviewedWork"].as_array().unwrap().iter().all(|w| w["version"] == 1 && w["stillApplies"] == false));

        // Read-only: the guest can read the record but not suggest, approve or record reviews.
        let (l, d) = (lena.clone(), decision.clone());
        let as_guest = run(&p, move |tx| view(tx, &l, &d)).unwrap();
        assert_eq!(as_guest["canSuggest"], false);
        assert_eq!(as_guest["current"]["version"], 2);
        let (l, d, owner) = (lena.clone(), decision.clone(), lena.id.clone());
        assert!(run(&p, move |tx| suggest(tx, &l, &d, version_in(&owner, "x", vec![], Some(2)))).is_err());
        // An outsider cannot see it at all.
        let (o, d) = (olga.clone(), decision.clone());
        assert_eq!(run(&p, move |tx| view(tx, &o, &d)).unwrap_err().code, mini_contract::ErrorCode::NotFound);
    }

    #[test]
    fn suggestions_need_the_owner_or_a_manager_and_concurrent_edits_conflict() {
        let p = start();
        let c = crew(&p);
        let (priya, rahul) = (user(&p, "priya@acme.test"), user(&p, "rahul@acme.test"));
        let decision = task(&p, &c, "API style", json!(["decision"]));
        let (pr, d, owner) = (priya.clone(), decision.clone(), priya.id.clone());
        run(&p, move |tx| suggest(tx, &pr, &d, version_in(&owner, "REST", vec![], None))).unwrap();
        // Rahul is neither the owner nor a manager.
        let (r, d) = (rahul.clone(), decision.clone());
        assert_eq!(run(&p, move |tx| decide(tx, &r, &d, 1, true)).unwrap_err().code, mini_contract::ErrorCode::Forbidden);
        let (pr, d) = (priya.clone(), decision.clone());
        run(&p, move |tx| decide(tx, &pr, &d, 1, true)).unwrap();
        // Deciding twice conflicts; versions are never re-decided.
        let (pr, d) = (priya.clone(), decision.clone());
        assert_eq!(run(&p, move |tx| decide(tx, &pr, &d, 1, false)).unwrap_err().code, mini_contract::ErrorCode::Conflict);

        // Two people suggest against v1 at once; the first approval wins and the other cannot be approved.
        for (who, outcome) in [(rahul.clone(), "GraphQL"), (priya.clone(), "REST with OpenAPI")] {
            let (d, owner) = (decision.clone(), priya.id.clone());
            run(&p, move |tx| suggest(tx, &who, &d, version_in(&owner, outcome, vec![], Some(1)))).unwrap();
        }
        // The sheet is told who may decide each suggestion, and which ones were overtaken.
        let (r, d) = (rahul.clone(), decision.clone());
        let as_rahul = run(&p, move |tx| view(tx, &r, &d)).unwrap();
        assert_eq!(as_rahul["versions"][0]["canDecide"], false);
        let (pr, d) = (priya.clone(), decision.clone());
        let as_priya = run(&p, move |tx| view(tx, &pr, &d)).unwrap();
        assert_eq!(as_priya["versions"][0]["canDecide"], true);
        assert_eq!(as_priya["versions"][0]["stale"], false);
        let (pr, d) = (priya.clone(), decision.clone());
        run(&p, move |tx| decide(tx, &pr, &d, 3, true)).unwrap();
        let (pr, d) = (priya.clone(), decision.clone());
        let after = run(&p, move |tx| view(tx, &pr, &d)).unwrap();
        let v2 = after["versions"].as_array().unwrap().iter().find(|v| v["version"] == 2).unwrap().clone();
        assert_eq!(v2["stale"], true);
        assert_eq!(after["current"]["canDecide"], false);
        let (pr, d) = (priya.clone(), decision.clone());
        assert_eq!(run(&p, move |tx| decide(tx, &pr, &d, 2, true)).unwrap_err().code, mini_contract::ErrorCode::Conflict);
        // It can still be declined, and a suggestion against a stale base is refused.
        let (pr, d) = (priya.clone(), decision.clone());
        assert_eq!(run(&p, move |tx| decide(tx, &pr, &d, 2, false)).unwrap()["version"]["status"], "declined");
        let (r, d, owner) = (rahul.clone(), decision.clone(), priya.id.clone());
        let stale = run(&p, move |tx| suggest(tx, &r, &d, version_in(&owner, "SOAP", vec![], Some(1)))).unwrap_err();
        assert_eq!(stale.code, mini_contract::ErrorCode::Conflict);

        let (r, d) = (rahul.clone(), decision.clone());
        let rec = run(&p, move |tx| view(tx, &r, &d)).unwrap();
        let statuses: Vec<&str> = rec["versions"].as_array().unwrap().iter().map(|v| v["status"].as_str().unwrap()).collect();
        assert_eq!(statuses, ["approved", "declined", "approved"]);
        assert_eq!(rec["current"]["outcome"], "REST with OpenAPI");
        // Review dates are per version and untouched by approval.
        assert_eq!(rec["current"]["reviewDate"], "2027-01-15");
    }

    #[test]
    fn evidence_a_reader_can_no_longer_open_is_shown_as_unavailable() {
        let p = start();
        let c = crew(&p);
        let (priya, rahul) = (user(&p, "priya@acme.test"), user(&p, "rahul@acme.test"));
        let decision = task(&p, &c, "Retention", json!(["Decision"]));
        let snap = p.ok(p.post(
            &format!("/orgs/{}/snapshots", c.w.org),
            &c.priya,
            json!({"title": "Usage report", "kind": "report", "content": "numbers", "visibility": "org", "projectId": c.w.project}),
        ));
        let snap_id = snap["snapshot"]["id"].as_str().unwrap().to_string();
        let ev = task(&p, &c, "Usage notes", json!([]));
        // Evidence the writer cannot open is refused.
        let (r, d, owner) = (rahul.clone(), decision.clone(), rahul.id.clone());
        let bad = vec![DecisionEvidence { kind: DecisionLinkKind::Snapshot, id: "snap_missing".into() }];
        assert!(run(&p, move |tx| suggest(tx, &r, &d, version_in(&owner, "Keep 30 days", bad, None))).is_err());
        let (r, d, owner, s, e) = (rahul.clone(), decision.clone(), rahul.id.clone(), snap_id.clone(), ev.clone());
        let evidence = vec![DecisionEvidence { kind: DecisionLinkKind::Snapshot, id: s }, task_ev(&e)];
        run(&p, move |tx| suggest(tx, &r, &d, version_in(&owner, "Keep 30 days", evidence, None))).unwrap();
        let (r, d) = (rahul.clone(), decision.clone());
        let before = run(&p, move |tx| view(tx, &r, &d)).unwrap();
        assert_eq!(before["versions"][0]["evidence"][0]["readable"], true);
        assert_eq!(before["versions"][0]["evidence"][0]["title"], "Usage report");

        // The snapshot is revoked and the task deleted: the links stay in the record, unreadable and untitled.
        p.ok(p.call("DELETE", &format!("/orgs/{}/snapshots/{snap_id}", c.w.org), Some(&c.priya), None));
        p.ok(p.call("DELETE", &format!("/tasks/{ev}"), Some(&c.rahul), None));
        let (pr, d) = (priya.clone(), decision.clone());
        let after = run(&p, move |tx| view(tx, &pr, &d)).unwrap();
        let items = after["versions"][0]["evidence"].as_array().unwrap();
        assert_eq!(items.len(), 2);
        assert!(items.iter().all(|e| e["readable"] == false && e.get("title").is_none()));
    }

    /// The same rules over HTTP: routes, status codes, read-only access and the delete guard.
    #[test]
    fn decision_routes_over_http() {
        let p = start();
        let c = crew(&p);
        let rahul_id = c.rahul_id.clone();
        let mk = |title: &str, labels: serde_json::Value| -> String {
            p.ok(p.post(&format!("/projects/{}/tasks", c.w.project), &c.rahul, json!({"title": title, "labels": labels})))["task"]["id"]
                .as_str()
                .unwrap()
                .to_string()
        };
        let decision = mk("Storage engine", json!(["Decision"]));
        let work = mk("Ship sync v1", json!([]));
        let base = format!("/tasks/{decision}/decision");

        // An empty record reads fine; a non-decision task is refused.
        assert_eq!(p.ok(p.get(&base, &c.lena))["current"], Value::Null);
        assert_eq!(p.post(&format!("/tasks/{work}/decision/versions"), &c.rahul, json!({"ownerId": rahul_id, "outcome": "x", "rationale": "y"})).0, 400);

        // Rahul suggests and, as owner, approves v1; the guest cannot suggest.
        let v1 = json!({"ownerId": rahul_id, "outcome": "Use SQLite", "rationale": "Small and local.",
                        "evidence": [{"kind": "task", "id": work}], "reviewDate": "2027-01-15"});
        assert_eq!(p.post(&format!("{base}/versions"), &c.lena, v1.clone()).0, 403);
        assert_eq!(p.ok(p.post(&format!("{base}/versions"), &c.rahul, v1))["version"]["status"], "suggested");
        assert_eq!(p.post(&format!("{base}/versions/1/maybe"), &c.rahul, json!({})).0, 404);
        assert_eq!(p.ok(p.post(&format!("{base}/versions/1/approve"), &c.rahul, json!({})))["version"]["status"], "approved");
        assert_eq!(p.post(&format!("{base}/versions/1/approve"), &c.rahul, json!({})).0, 409);

        // Work is reviewed under v1, then Priya supersedes with v2.
        p.ok(p.post(&format!("{base}/reviews"), &c.rahul, json!({"kind": "task", "id": work})));
        let v2 = json!({"ownerId": rahul_id, "outcome": "Use SQLite with WAL", "rationale": "Measured.", "baseVersion": 1});
        p.ok(p.post(&format!("{base}/versions"), &c.priya, v2.clone()));
        // A second suggestion written against v1 after v2 is approved is stale.
        p.ok(p.post(&format!("{base}/versions/2/approve"), &c.priya, json!({})));
        assert_eq!(p.post(&format!("{base}/versions"), &c.rahul, v2).0, 409);

        let d = p.ok(p.get(&format!("/tasks/{work}/decisions"), &c.lena));
        let d0 = &d["decisions"][0];
        assert_eq!(d0["reviewedUnder"]["version"], 1);
        assert_eq!(d0["current"]["version"], 2);
        assert_eq!(d0["stillApplies"], false);

        // An outsider cannot see either the decision or the work's decisions.
        assert_eq!(p.get(&base, &c.outsider).0, 404);
        assert_eq!(p.get(&format!("/tasks/{work}/decisions"), &c.outsider).0, 404);

        // A snapshot path under the wrong org is not found.
        assert_eq!(p.get("/orgs/nope/snapshots/missing/decisions", &c.rahul).0, 404);

        // A decision with history cannot be deleted; the reviewed work still can.
        assert_eq!(p.delete(&format!("/tasks/{decision}"), &c.rahul).0, 409);
        p.ok(p.delete(&format!("/tasks/{work}"), &c.rahul));
        let rec = p.ok(p.get(&base, &c.rahul));
        assert_eq!(rec["versions"].as_array().unwrap().len(), 2);
        // Deleted work is no longer listed (listing it would say it exists); the versions are intact.
        assert!(rec["reviewedWork"].as_array().unwrap().iter().all(|r| r["id"] != work.as_str()));
    }
}
