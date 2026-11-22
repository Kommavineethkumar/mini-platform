//! Person-to-person handoff of a parked, test-only Agent run (Prompt 43, Portal side).
//!
//! The run's owner offers it to one project teammate with a summary: the task, the completed steps, Portal snapshots
//! as evidence, the exact decision still open, the steps that may continue elsewhere and the steps that only work on
//! the owner's machine. The teammate accepts (optionally answering the decision and naming the step they continue
//! with) or declines; the owner may withdraw while the offer is open. Nothing personal moves: the summary refuses
//! unknown keys and anything that looks like a secret, and evidence is a reference the teammate must be able to open
//! under the snapshots' own visibility rules. A run has at most one live offer, every transition is a compare-and-set
//! on the version the caller saw, and every refusal is audited in the same transaction that refuses it.

use super::{audit, find_org, snapshots, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// The serialized summary may not exceed this many bytes.
pub const MAX_SUMMARY_BYTES: usize = 32 * 1024;
const MAX_STEPS: usize = 50;
const MAX_EVIDENCE: usize = 20;
const MAX_OPTIONS: usize = 10;
const DEFAULT_TTL_SEC: i64 = 24 * 3600;
const MIN_TTL_SEC: i64 = 5 * 60;
const MAX_TTL_SEC: i64 = 7 * 24 * 3600;

/// A transition's result: the outer error is a store failure (rolls back); the inner one is a refusal, returned only
/// after its audit row is written so the transaction commits with it.
pub type Outcome = MiniResult<MiniResult<Value>>;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OfferIn {
    pub project_id: String,
    pub run_id: String,
    pub to_user_id: String,
    /// Validated against [`Summary`]; kept raw here so its size and secrets are checked on what was sent.
    pub summary: Value,
    #[serde(default)]
    pub expires_in_sec: Option<i64>,
    /// Set when an agent or app writes for the caller; a handoff is a person's act, so any value is refused.
    #[serde(default)]
    pub via: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AcceptIn {
    pub version: i64,
    /// The teammate's answer to the open decision (`None`: leave it open).
    #[serde(default)]
    pub choice: Option<String>,
    /// The next allowed step the teammate continues with.
    #[serde(default)]
    pub continue_step: Option<String>,
    #[serde(default)]
    pub via: Option<String>,
}

/// Body of a decline (teammate) or a withdrawal (owner).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CloseIn {
    pub version: i64,
    #[serde(default)]
    pub reason: Option<String>,
    #[serde(default)]
    pub via: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Summary {
    task: String,
    #[serde(default)]
    note: Option<String>,
    #[serde(default)]
    completed_steps: Vec<Step>,
    /// Ids of `org`-visible Portal snapshots.
    #[serde(default)]
    evidence: Vec<String>,
    decision: Decision,
    #[serde(default)]
    next_steps: Vec<Step>,
    /// Steps that depend on the owner's machine (files, terminal, local tool approvals): shown, never continued.
    #[serde(default)]
    local_only_steps: Vec<Step>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    id: String,
    title: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Decision {
    question: String,
    #[serde(default)]
    options: Vec<String>,
}

#[derive(Clone, Copy)]
enum Act {
    Accept,
    Decline,
    Withdraw,
}

impl Act {
    fn name(self) -> &'static str {
        match self {
            Act::Accept => "accept",
            Act::Decline => "decline",
            Act::Withdraw => "withdraw",
        }
    }
}

fn refusal(code: ErrorCode, reason: &str, message: &str) -> MiniError {
    MiniError::new(code, message).with_detail(json!({"reason": reason}))
}

/// Audits a refusal as `handoff.refuse` and hands it back for the HTTP layer to answer with.
fn refuse(tx: &mut dyn Tx, org_id: &str, user: &User, target: (&str, &str), attempt: &str, err: MiniError) -> Outcome {
    let reason = err.detail.as_ref().and_then(|d| d.get("reason")).cloned().unwrap_or(Value::Null);
    audit(tx, Some(org_id), Some(user), "handoff.refuse", target.0, target.1, json!({"attempt": attempt, "reason": reason}))?;
    Ok(Err(err))
}

fn clean_text(s: &str, max: usize, what: &str) -> MiniResult<String> {
    let t = s.trim();
    if t.is_empty() || t.chars().count() > max || t.chars().any(|c| c.is_control() && c != '\n') {
        return Err(MiniError::invalid(format!("{what} must be 1–{max} characters.")));
    }
    Ok(t.to_string())
}

fn clean_opt(s: Option<&str>, max: usize, what: &str) -> MiniResult<Option<String>> {
    s.map(str::trim).filter(|s| !s.is_empty()).map(|s| clean_text(s, max, what)).transpose()
}

fn clean_id(s: &str, what: &str) -> MiniResult<String> {
    let t = s.trim();
    let ok = !t.is_empty() && t.len() <= 120 && t.chars().all(|c| c.is_ascii_alphanumeric() || "._:-".contains(c));
    if !ok {
        return Err(MiniError::invalid(format!("{what} must be 1–120 letters, digits, '.', '_', ':' or '-'.")));
    }
    Ok(t.to_string())
}

fn via_refusal(via: Option<&str>) -> Option<MiniError> {
    via.map(str::trim).filter(|v| !v.is_empty()).map(|_| {
        refusal(ErrorCode::Forbidden, "via_cannot_hand_off", "A person hands a run over; an agent or app writing for them cannot.")
    })
}

/// The run summary, validated: steps as `{id, title}` (next steps carry `localOnly`), evidence as snapshot ids.
struct CleanSummary {
    task: String,
    note: String,
    completed_steps: Value,
    evidence: Vec<String>,
    decision: Value,
    next_steps: Value,
}

fn clean_steps(steps: Vec<Step>, what: &str, seen: &mut Vec<String>) -> MiniResult<Vec<(String, String)>> {
    if steps.len() > MAX_STEPS {
        return Err(MiniError::invalid(format!("At most {MAX_STEPS} {what}.")));
    }
    steps
        .into_iter()
        .map(|s| {
            let id = clean_id(&s.id, "A step id")?;
            if seen.contains(&id) {
                return Err(MiniError::invalid(format!("Step id {id} is used twice.")));
            }
            seen.push(id.clone());
            Ok((id, clean_text(&s.title, 200, "A step title")?))
        })
        .collect()
}

fn clean_summary(raw: Value) -> MiniResult<CleanSummary> {
    let text = raw.to_string();
    if text.len() > MAX_SUMMARY_BYTES {
        return Err(MiniError::invalid(format!("A handoff summary is limited to {} KB.", MAX_SUMMARY_BYTES / 1024)));
    }
    let findings = redact::scan(&text);
    if !findings.is_empty() {
        let kinds: Vec<&str> = findings.iter().map(|f| f.kind).collect();
        return Err(MiniError::invalid("The summary contains what looks like a credential. Remove it: a handoff never carries secrets.")
            .with_detail(json!({"code": "secrets_detected", "kinds": kinds})));
    }
    let s: Summary = serde_json::from_value(raw).map_err(|e| MiniError::invalid(format!("Invalid handoff summary: {e}")))?;
    let mut seen = Vec::new();
    let done = clean_steps(s.completed_steps, "completed steps", &mut seen)?;
    let next = clean_steps(s.next_steps, "next steps", &mut seen)?;
    let local = clean_steps(s.local_only_steps, "local-only steps", &mut seen)?;
    if s.evidence.len() > MAX_EVIDENCE {
        return Err(MiniError::invalid(format!("At most {MAX_EVIDENCE} evidence snapshots.")));
    }
    let mut evidence: Vec<String> = Vec::new();
    for e in &s.evidence {
        let id = clean_id(e, "An evidence snapshot id")?;
        if !evidence.contains(&id) {
            evidence.push(id);
        }
    }
    if s.decision.options.len() > MAX_OPTIONS {
        return Err(MiniError::invalid(format!("At most {MAX_OPTIONS} decision options.")));
    }
    let mut options: Vec<String> = Vec::new();
    for o in &s.decision.options {
        let o = clean_text(o, 200, "A decision option")?;
        if options.contains(&o) {
            return Err(MiniError::invalid(format!("Decision option {o} is listed twice.")));
        }
        options.push(o);
    }
    let steps = |v: &[(String, String)]| v.iter().map(|(id, title)| json!({"id": id, "title": title})).collect::<Vec<_>>();
    let next_steps: Vec<Value> = next
        .iter()
        .map(|(id, title)| json!({"id": id, "title": title, "localOnly": false}))
        .chain(local.iter().map(|(id, title)| json!({"id": id, "title": title, "localOnly": true})))
        .collect();
    Ok(CleanSummary {
        task: clean_text(&s.task, 200, "The task")?,
        note: clean_opt(s.note.as_deref(), 4000, "The note")?.unwrap_or_default(),
        completed_steps: json!(steps(&done)),
        evidence,
        decision: json!({"question": clean_text(&s.decision.question, 1000, "The decision")?, "options": options}),
        next_steps: json!(next_steps),
    })
}

/// The caller's role in the project, when they are an active member of the org.
fn project_role(tx: &mut dyn Tx, org_id: &str, project_id: &str, user_id: &str) -> MiniResult<Option<ProjectRole>> {
    if !tx.org_member(org_id, user_id)?.is_some_and(|m| m.status == MemberStatus::Active) {
        return Ok(None);
    }
    Ok(tx.scope_member_role(MemberScope::Project, project_id, user_id)?.and_then(|r| ProjectRole::parse(&r).ok()))
}

/// Only a project member or manager may run (and so hand over or take) a run; a viewer cannot.
fn can_run(role: Option<ProjectRole>) -> bool {
    matches!(role, Some(ProjectRole::Manager | ProjectRole::Member))
}

/// May `user` open snapshot `id` of `org_id` under the snapshots' own rules (an `org` snapshot, live, in scope)?
fn can_open(tx: &mut dyn Tx, user: &User, org_id: &str, id: &str) -> MiniResult<bool> {
    if !tx.snapshot_by_id(id)?.is_some_and(|s| s.org_id == org_id) {
        return Ok(false);
    }
    match snapshots::open(tx, Some(user), id) {
        Ok(_) => Ok(true),
        Err(e) if e.code == ErrorCode::Internal => Err(e),
        Err(_) => Ok(false),
    }
}

fn evidence_ids(h: &HandoffRow) -> Vec<String> {
    h.evidence.as_array().into_iter().flatten().filter_map(|v| v.as_str().map(String::from)).collect()
}

fn effective_status(h: &HandoffRow, now: i64) -> HandoffStatus {
    if h.status == HandoffStatus::Offered && h.expires_at <= now {
        HandoffStatus::Expired
    } else {
        h.status
    }
}

/// The handoff as `viewer` may see it: evidence they cannot open is listed by id only, marked `accessible: false`.
fn view(tx: &mut dyn Tx, viewer: &User, h: &HandoffRow, now: i64) -> MiniResult<Value> {
    let mut evidence = Vec::new();
    for id in evidence_ids(h) {
        if can_open(tx, viewer, &h.org_id, &id)? {
            let title = tx.snapshot_by_id(&id)?.map(|s| s.title);
            evidence.push(json!({"snapshotId": id, "title": title, "accessible": true}));
        } else {
            evidence.push(json!({"snapshotId": id, "accessible": false}));
        }
    }
    let (local, next): (Vec<Value>, Vec<Value>) = h
        .next_steps
        .as_array()
        .into_iter()
        .flatten()
        .cloned()
        .partition(|s| s["localOnly"].as_bool() == Some(true));
    let strip = |v: Vec<Value>| v.into_iter().map(|s| json!({"id": s["id"], "title": s["title"]})).collect::<Vec<_>>();
    Ok(json!({
        "id": h.id, "orgId": h.org_id, "projectId": h.project_id, "runId": h.run_id,
        "from": user_brief(tx, &h.from_user_id)?, "to": user_brief(tx, &h.to_user_id)?,
        "status": effective_status(h, now), "version": h.version,
        "task": h.title, "note": h.summary,
        "completedSteps": h.completed_steps, "evidence": evidence, "decision": h.decision,
        "nextSteps": strip(next), "localOnlySteps": strip(local),
        "choice": h.choice, "continueStep": h.continue_step, "reason": h.reason,
        "createdAt": h.created_at, "expiresAt": h.expires_at, "decidedAt": h.decided_at,
        "decidedBy": h.decided_by.as_deref().map(|id| user_brief(tx, id)).transpose()?,
    }))
}

/// Marks every open offer past its expiry `expired` and audits each as a system action; returns how many.
pub fn expire_due(tx: &mut dyn Tx, now: i64) -> MiniResult<usize> {
    let expired = tx.expire_handoffs(now)?;
    for h in &expired {
        audit(tx, Some(&h.org_id), None, "handoff.expire", "handoff", &h.id, json!({"runId": h.run_id}))?;
    }
    Ok(expired.len())
}

/// `POST /orgs/{org}/handoffs`: the run's owner offers it to one project teammate.
pub fn offer(tx: &mut dyn Tx, user: &User, org_key: &str, input: OfferIn) -> Outcome {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let run_id = clean_id(&input.run_id, "The run id")?;
    let target = ("run", run_id.as_str());
    if let Some(e) = via_refusal(input.via.as_deref()) {
        return refuse(tx, &org.id, user, target, "offer", e);
    }
    let project = tx.project_by_id(&input.project_id)?.filter(|p| p.org_id == org.id).ok_or_else(|| MiniError::not_found("Project not found."))?;
    let summary = clean_summary(input.summary)?;
    let ttl = input.expires_in_sec.unwrap_or(DEFAULT_TTL_SEC);
    if !(MIN_TTL_SEC..=MAX_TTL_SEC).contains(&ttl) {
        return Err(MiniError::invalid(format!("expiresInSec must be between {MIN_TTL_SEC} and {MAX_TTL_SEC}.")));
    }
    if input.to_user_id == user.id {
        let e = refusal(ErrorCode::InvalidInput, "self", "Offer the run to a teammate, not to yourself.");
        return refuse(tx, &org.id, user, target, "offer", e);
    }
    if !can_run(project_role(tx, &org.id, &project.id, &user.id)?) {
        let e = refusal(ErrorCode::Forbidden, "not_member", "Only a member or manager of the project can hand over its runs.");
        return refuse(tx, &org.id, user, target, "offer", e);
    }
    if !can_run(project_role(tx, &org.id, &project.id, &input.to_user_id)?) {
        let e = refusal(ErrorCode::Forbidden, "not_teammate", "The teammate must be an active member or manager of the project.");
        return refuse(tx, &org.id, user, target, "offer", e);
    }
    for id in &summary.evidence {
        if !can_open(tx, user, &org.id, id)? {
            let e = MiniError::forbidden("Evidence must be organization snapshots you can open.")
                .with_detail(json!({"reason": "evidence_not_accessible", "snapshotIds": [id]}));
            return refuse(tx, &org.id, user, target, "offer", e);
        }
    }
    let now = now_ms();
    expire_due(tx, now)?;
    let live = |tx: &mut dyn Tx, e: MiniError| refuse(tx, &org.id, user, target, "offer", e);
    let duplicate = || refusal(ErrorCode::Conflict, "duplicate_offer", "This run already has an open offer or has been handed over.");
    if tx.open_handoff_for_run(&user.id, &run_id)?.is_some() {
        return live(tx, duplicate());
    }
    let h = HandoffRow {
        id: new_id("hof"),
        org_id: org.id.clone(),
        project_id: project.id.clone(),
        run_id: run_id.clone(),
        from_user_id: user.id.clone(),
        to_user_id: input.to_user_id.clone(),
        status: HandoffStatus::Offered,
        version: 1,
        title: summary.task,
        summary: summary.note,
        completed_steps: summary.completed_steps,
        evidence: json!(summary.evidence),
        decision: summary.decision,
        next_steps: summary.next_steps,
        choice: None,
        continue_step: None,
        reason: None,
        created_at: now,
        expires_at: now.saturating_add(ttl.saturating_mul(1000)),
        decided_at: None,
        decided_by: None,
    };
    match tx.insert_handoff(&h) {
        Ok(()) => {}
        // the partial unique index: an `accepted` handoff of the run, or an offer inserted since the check above
        Err(e) if e.code == ErrorCode::Conflict => return live(tx, duplicate()),
        Err(e) => return Err(e),
    }
    audit(tx, Some(&org.id), Some(user), "handoff.offer", "handoff", &h.id, json!({"runId": h.run_id, "projectId": h.project_id, "toUserId": h.to_user_id}))?;
    Ok(Ok(json!({"handoff": view(tx, user, &h, now)?})))
}

/// `GET /orgs/{org}/handoffs`: the caller's offers, sent and received, newest first.
pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let now = now_ms();
    let mut sent = Vec::new();
    for h in tx.handoffs_sent(&org.id, &user.id)? {
        sent.push(view(tx, user, &h, now)?);
    }
    let mut received = Vec::new();
    for h in tx.handoffs_received(&org.id, &user.id)? {
        received.push(view(tx, user, &h, now)?);
    }
    Ok(json!({"sent": sent, "received": received}))
}

/// The handoff `id` of the org, when `user` is one of its two people (anyone else: not found).
fn find_for(tx: &mut dyn Tx, user: &User, org_id: &str, id: &str) -> MiniResult<HandoffRow> {
    tx.handoff_by_id(id)?
        .filter(|h| h.org_id == org_id && (h.from_user_id == user.id || h.to_user_id == user.id))
        .ok_or_else(|| MiniError::not_found("Handoff not found."))
}

/// `GET /orgs/{org}/handoffs/{id}`: the offer as the caller may see it.
pub fn get(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    let h = find_for(tx, user, &org.id, id)?;
    Ok(json!({"handoff": view(tx, user, &h, now_ms())?}))
}

/// `POST /orgs/{org}/handoffs/{id}/accept`: the teammate takes the run over.
pub fn accept(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: AcceptIn) -> Outcome {
    let choice = clean_opt(input.choice.as_deref(), 1000, "The choice")?;
    let step = clean_opt(input.continue_step.as_deref(), 120, "The step")?;
    let close = Closing { version: input.version, via: input.via, reason: None, choice, step };
    transition(tx, user, org_key, id, Act::Accept, close)
}

/// `POST /orgs/{org}/handoffs/{id}/decline`: the teammate turns the offer down.
pub fn decline(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: CloseIn) -> Outcome {
    let reason = clean_opt(input.reason.as_deref(), 1000, "The reason")?;
    transition(tx, user, org_key, id, Act::Decline, Closing { version: input.version, via: input.via, reason, choice: None, step: None })
}

/// `POST /orgs/{org}/handoffs/{id}/withdraw`: the owner takes the offer back.
pub fn withdraw(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: CloseIn) -> Outcome {
    let reason = clean_opt(input.reason.as_deref(), 1000, "The reason")?;
    transition(tx, user, org_key, id, Act::Withdraw, Closing { version: input.version, via: input.via, reason, choice: None, step: None })
}

struct Closing {
    version: i64,
    via: Option<String>,
    reason: Option<String>,
    choice: Option<String>,
    step: Option<String>,
}

fn stale(h: &HandoffRow) -> MiniError {
    MiniError::new(ErrorCode::Conflict, "This offer has changed; reload it before deciding.")
        .with_detail(json!({"reason": "stale", "status": h.status, "version": h.version}))
}

/// Checks the teammate may take the run now and that their answer fits the offer.
fn accept_refusal(tx: &mut dyn Tx, user: &User, h: &HandoffRow, c: &Closing) -> MiniResult<Option<MiniError>> {
    if !can_run(project_role(tx, &h.org_id, &h.project_id, &user.id)?) {
        return Ok(Some(refusal(ErrorCode::Forbidden, "not_teammate", "You are no longer a member or manager of this project.")));
    }
    let mut missing = Vec::new();
    for id in evidence_ids(h) {
        if !can_open(tx, user, &h.org_id, &id)? {
            missing.push(id);
        }
    }
    if !missing.is_empty() {
        return Ok(Some(
            MiniError::forbidden("You cannot open all of this run's evidence; ask for access first. Taking the run does not grant it.")
                .with_detail(json!({"reason": "evidence_not_accessible", "snapshotIds": missing})),
        ));
    }
    if let Some(choice) = &c.choice {
        let options: Vec<&str> = h.decision["options"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        if !options.is_empty() && !options.contains(&choice.as_str()) {
            return Ok(Some(refusal(ErrorCode::InvalidInput, "unknown_choice", "Choose one of the decision's options.")));
        }
    }
    if let Some(step) = &c.step {
        let found = h.next_steps.as_array().into_iter().flatten().find(|s| s["id"].as_str() == Some(step.as_str()));
        match found {
            None => return Ok(Some(refusal(ErrorCode::InvalidInput, "unknown_step", "Continue with one of the run's next steps."))),
            Some(s) if s["localOnly"].as_bool() == Some(true) => {
                return Ok(Some(refusal(
                    ErrorCode::InvalidInput,
                    "local_only_step",
                    "This step only works on the owner's machine; redo it your own way or decline.",
                )))
            }
            Some(_) => {}
        }
    }
    Ok(None)
}

fn transition(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, act: Act, c: Closing) -> Outcome {
    let org = find_org(tx, org_key)?;
    let now = now_ms();
    expire_due(tx, now)?;
    let h = find_for(tx, user, &org.id, id)?;
    let target = ("handoff", h.id.as_str());
    if let Some(e) = via_refusal(c.via.as_deref()) {
        return refuse(tx, &org.id, user, target, act.name(), e);
    }
    let allowed = match act {
        Act::Accept | Act::Decline => h.to_user_id == user.id,
        Act::Withdraw => h.from_user_id == user.id,
    };
    if !allowed {
        let e = match act {
            Act::Withdraw => refusal(ErrorCode::Forbidden, "not_owner", "Only the run's owner can withdraw the offer."),
            _ => refusal(ErrorCode::Forbidden, "not_recipient", "Only the teammate it was offered to can answer the offer."),
        };
        return refuse(tx, &org.id, user, target, act.name(), e);
    }
    if h.status != HandoffStatus::Offered || h.version != c.version {
        return refuse(tx, &org.id, user, target, act.name(), stale(&h));
    }
    if matches!(act, Act::Accept) {
        if let Some(e) = accept_refusal(tx, user, &h, &c)? {
            return refuse(tx, &org.id, user, target, act.name(), e);
        }
    }
    let status = match act {
        Act::Accept => HandoffStatus::Accepted,
        Act::Decline => HandoffStatus::Declined,
        Act::Withdraw => HandoffStatus::Withdrawn,
    };
    let won = tx.decide_handoff(&HandoffDecision {
        id: &h.id,
        expected_version: c.version,
        status,
        decided_by: &user.id,
        decided_at: now,
        choice: c.choice.as_deref(),
        continue_step: c.step.as_deref(),
        reason: c.reason.as_deref(),
    })?;
    let current = tx.handoff_by_id(&h.id)?.ok_or_else(|| MiniError::internal("handoff vanished during its transition"))?;
    if !won {
        return refuse(tx, &org.id, user, target, act.name(), stale(&current));
    }
    let detail = json!({"runId": h.run_id, "choice": c.choice, "continueStep": c.step, "reason": c.reason});
    audit(tx, Some(&org.id), Some(user), &format!("handoff.{}", act.name()), "handoff", &h.id, detail)?;
    Ok(Ok(json!({"handoff": view(tx, user, &current, now)?})))
}
