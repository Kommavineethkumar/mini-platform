//! Deliverables (Prompt 55): what a cross-team work order is to hand over, and whether the team that asked for it
//! accepted it.
//!
//! A run finishing and the work being accepted are different facts, so they are kept apart. The two teams first
//! agree a contract: an output type, named acceptance checks and a reviewer from the asking team. The providing
//! team then submits a delivery (a structured report, the evidence it cites and a short checklist), optionally with
//! what its run reported. The Portal runs the contract's checks on exactly what was sent and stores the outcome
//! with that revision. Only then does the reviewer accept, reject with reasons, or ask for another revision.
//!
//! What this guarantees:
//! - An order with an agreed contract is closed by the reviewer's acceptance and by nothing else. A run that
//!   reports success changes nothing on its own, and a revision with a failed check cannot be accepted.
//! - Every revision is kept as sent, with its own checks and the feedback it got. Sending again adds a revision;
//!   it never rewrites one.
//! - Checks belong to the revision and the contract version they ran against. A verdict must quote the `binding`
//!   of the revision it judges, so a decision made about one revision cannot land on the next, and a revision
//!   checked under terms that have since changed has to be sent again.
//! - Sending the same delivery twice is one delivery.
//!
//! What it does not claim: the run report is the providing team's own statement. The Portal has no way to confirm
//! that a run happened or how it ended, and says so in every answer.

use super::boundary_release::{order_scene, Scene, Side};
use super::work_orders::{in_ws, person};
use super::{audit, conflict, hash_token};
use crate::model::*;
use crate::perm::Perm;
use crate::redact;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The output types a contract can name. One today: a structured report with cited evidence and a checklist.
pub const OUTPUT_TYPES: &[&str] = &["report"];

const MAX_CHECKS: usize = 20;
const MAX_NAME_CHARS: usize = 80;
const MAX_LINE_CHARS: usize = 120;
const MAX_TITLE_CHARS: usize = 200;
const MAX_SECTIONS: usize = 20;
const MAX_SECTION_CHARS: usize = 20_000;
const MAX_EVIDENCE: usize = 50;
const MAX_QUOTE_CHARS: usize = 2000;
const MAX_URL_CHARS: usize = 2000;
const MAX_CHECKLIST: usize = 30;
const MAX_ARTIFACT_BYTES: usize = 64 * 1024;
const MAX_REASONS: usize = 5;
const MAX_REASON_CHARS: usize = 500;
const MAX_REVISIONS: usize = 50;
const MAX_EVENTS: usize = 200;
/// How many evidence links the closed work order carries as its result.
const MAX_RESULT_LINKS: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum State {
    /// Terms are on the table; the other team has not agreed to them.
    Proposed,
    /// Terms are agreed and nothing checked under them is waiting for a verdict.
    Agreed,
    /// The latest revision is waiting for the reviewer.
    Submitted,
    Rejected,
    RevisionRequested,
    Accepted,
}

impl State {
    fn as_str(self) -> &'static str {
        match self {
            State::Proposed => "proposed",
            State::Agreed => "agreed",
            State::Submitted => "submitted",
            State::Rejected => "rejected",
            State::RevisionRequested => "revision_requested",
            State::Accepted => "accepted",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CheckKind {
    /// The report has a section with this heading, and it is not empty.
    Section,
    /// The evidence cites this source, with a link or a quote from it.
    Source,
    /// The checklist has this item and it is ticked.
    Checklist,
}

/// One named acceptance check. `value` is the heading, source or checklist item it looks for.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Check {
    pub name: String,
    pub kind: CheckKind,
    pub value: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Stamp {
    by: String,
    at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Contract {
    /// Counts every change of terms, from 1. Agreement and checks are always about one version.
    version: u32,
    output_type: String,
    checks: Vec<Check>,
    /// User id of the person in the asking team who decides.
    reviewer: String,
    proposed_by: String,
    proposed_side: Side,
    proposed_at: i64,
    #[serde(default)]
    agreed: Option<Stamp>,
}

impl Contract {
    fn same_terms(&self, output_type: &str, checks: &[Check], reviewer: &str) -> bool {
        self.output_type == output_type && self.checks == checks && self.reviewer == reviewer
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Section {
    pub heading: String,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Evidence {
    pub source: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quote: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Item {
    pub item: String,
    #[serde(default)]
    pub done: bool,
}

/// What was sent, kept exactly as sent.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct Artifact {
    title: String,
    sections: Vec<Section>,
    evidence: Vec<Evidence>,
    checklist: Vec<Item>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunStatus {
    Succeeded,
    Failed,
}

/// What the providing team says its run did. A statement, not something the Portal observed.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunReport {
    pub id: String,
    pub status: RunStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CheckResult {
    name: String,
    kind: CheckKind,
    value: String,
    passed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Decision {
    Accepted,
    Rejected,
    RevisionRequested,
}

impl Decision {
    fn as_str(self) -> &'static str {
        match self {
            Decision::Accepted => "accepted",
            Decision::Rejected => "rejected",
            Decision::RevisionRequested => "revision_requested",
        }
    }

    /// How a refusal names a verdict that already stands.
    fn done(self) -> &'static str {
        match self {
            Decision::Accepted => "accepted",
            Decision::Rejected => "rejected",
            Decision::RevisionRequested => "sent back for another revision",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Verdict {
    decision: Decision,
    by: String,
    at: i64,
    #[serde(default)]
    reasons: Vec<String>,
    /// A lead of the asking team decided because the named reviewer no longer works in it.
    #[serde(default)]
    stood_in: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Revision {
    number: u32,
    /// Digest of the artifact as sent.
    hash: String,
    artifact: Artifact,
    submitted_by: String,
    submitted_at: i64,
    #[serde(default)]
    run: Option<RunReport>,
    /// The contract version these checks ran against.
    contract_version: u32,
    checks: Vec<CheckResult>,
    #[serde(default)]
    verdict: Option<Verdict>,
}

impl Revision {
    fn failed(&self) -> Vec<&str> {
        self.checks.iter().filter(|c| !c.passed).map(|c| c.name.as_str()).collect()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Event {
    at: i64,
    by: String,
    action: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Deliverable {
    id: String,
    work_order_id: String,
    state: State,
    contract: Contract,
    #[serde(default)]
    revisions: Vec<Revision>,
    #[serde(default)]
    events: Vec<Event>,
}

impl Deliverable {
    /// What a verdict has to quote: this revision, this content, checked under these terms.
    fn binding(&self, r: &Revision) -> String {
        hash_token(&json!([self.id, r.number, r.hash, r.contract_version]).to_string())
    }

    /// Whether a revision's checks still speak for the delivery: it is the latest, and the terms it was checked
    /// under are the agreed ones.
    fn stands(&self, r: &Revision) -> bool {
        self.revisions.last().is_some_and(|l| l.number == r.number)
            && r.contract_version == self.contract.version
            && self.contract.agreed.is_some()
    }

    fn note(&mut self, at: i64, by: &User, action: &str, note: Option<String>) {
        self.events.push(Event { at, by: by.id.clone(), action: action.into(), note });
        if self.events.len() > MAX_EVENTS {
            let extra = self.events.len() - MAX_EVENTS;
            self.events.drain(..extra);
        }
    }
}

/// What a step may carry. Each step reads only its own fields.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepIn {
    /// propose: one of [`OUTPUT_TYPES`]
    #[serde(default)]
    pub output_type: Option<String>,
    /// propose: the named acceptance checks
    #[serde(default)]
    pub checks: Vec<Check>,
    /// propose: user id of the reviewer, someone who works in the asking team
    #[serde(default)]
    pub reviewer: Option<String>,
    /// propose: which team the caller speaks for, needed only by someone who speaks for both
    #[serde(default)]
    pub side: Option<Side>,
    /// agree: the contract version the caller read
    #[serde(default)]
    pub version: Option<u32>,
    /// submit: the report
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub sections: Vec<Section>,
    #[serde(default)]
    pub evidence: Vec<Evidence>,
    #[serde(default)]
    pub checklist: Vec<Item>,
    /// submit: what the run reported, if a run produced this
    #[serde(default)]
    pub run: Option<RunReport>,
    /// accept, reject, revise: the binding of the revision the caller read
    #[serde(default)]
    pub binding: Option<String>,
    /// reject, revise: why
    #[serde(default)]
    pub reasons: Vec<String>,
}

fn same(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

/// A trimmed, single-line field of 1 to `max` characters.
fn line(field: &str, raw: &str, max: usize) -> MiniResult<String> {
    let t = raw.trim();
    if t.is_empty() || t.chars().count() > max || t.chars().any(char::is_control) {
        return Err(MiniError::invalid(format!("{field} must be 1-{max} characters on one line.")));
    }
    Ok(t.to_string())
}

/// A trimmed block of text of 1 to `max` characters.
fn prose(field: &str, raw: &str, max: usize) -> MiniResult<String> {
    let t = raw.trim();
    if t.is_empty() || t.chars().count() > max {
        return Err(MiniError::invalid(format!("{field} must be 1-{max} characters.")));
    }
    Ok(t.to_string())
}

/// Everything here crosses a team boundary and is kept as sent, so a secret is refused rather than rewritten.
fn no_secrets<'a>(what: &str, texts: impl IntoIterator<Item = &'a str>) -> MiniResult<()> {
    if texts.into_iter().any(|t| !redact::scan(t).is_empty()) {
        return Err(MiniError::invalid(format!(
            "{what} looks like it contains a secret (an API key, token or private key). Remove it and send again."
        )));
    }
    Ok(())
}

fn clean_checks(raw: Vec<Check>) -> MiniResult<Vec<Check>> {
    if raw.is_empty() || raw.len() > MAX_CHECKS {
        return Err(MiniError::invalid(format!("A contract needs 1-{MAX_CHECKS} acceptance checks.")));
    }
    let mut out: Vec<Check> = Vec::with_capacity(raw.len());
    for c in raw {
        let name = line("A check's name", &c.name, MAX_NAME_CHARS)?;
        let value = line("A check's value", &c.value, MAX_TITLE_CHARS)?;
        if out.iter().any(|o| same(&o.name, &name)) {
            return Err(MiniError::invalid(format!("Two checks are named \"{name}\". Each check needs its own name.")));
        }
        out.push(Check { name, kind: c.kind, value });
    }
    no_secrets("The contract", out.iter().flat_map(|c| [c.name.as_str(), c.value.as_str()]))?;
    Ok(out)
}

fn clean_artifact(input: &StepIn) -> MiniResult<Artifact> {
    let title = line("title", input.title.as_deref().unwrap_or(""), MAX_TITLE_CHARS)?;
    if input.sections.is_empty() || input.sections.len() > MAX_SECTIONS {
        return Err(MiniError::invalid(format!("A report needs 1-{MAX_SECTIONS} sections.")));
    }
    if input.evidence.len() > MAX_EVIDENCE {
        return Err(MiniError::invalid(format!("A delivery cites at most {MAX_EVIDENCE} pieces of evidence.")));
    }
    if input.checklist.len() > MAX_CHECKLIST {
        return Err(MiniError::invalid(format!("A checklist has at most {MAX_CHECKLIST} items.")));
    }
    let mut sections: Vec<Section> = Vec::with_capacity(input.sections.len());
    for s in &input.sections {
        let heading = line("A section heading", &s.heading, MAX_LINE_CHARS)?;
        if sections.iter().any(|o| same(&o.heading, &heading)) {
            return Err(MiniError::invalid(format!("Two sections are headed \"{heading}\".")));
        }
        // An empty section is kept as sent: whether that is acceptable is for the contract's checks to say.
        let body = s.body.trim();
        if body.chars().count() > MAX_SECTION_CHARS {
            return Err(MiniError::invalid(format!("A section is limited to {MAX_SECTION_CHARS} characters.")));
        }
        sections.push(Section { heading, body: body.to_string() });
    }
    let mut evidence: Vec<Evidence> = Vec::with_capacity(input.evidence.len());
    for e in &input.evidence {
        let source = line("An evidence source", &e.source, MAX_LINE_CHARS)?;
        let url = match e.url.as_deref().map(str::trim).filter(|u| !u.is_empty()) {
            None => None,
            Some(u) => {
                let web = u.starts_with("https://") || u.starts_with("http://");
                if !web || u.chars().count() > MAX_URL_CHARS || u.chars().any(char::is_whitespace) {
                    return Err(MiniError::invalid("Each evidence link needs an http(s) address."));
                }
                Some(u.to_string())
            }
        };
        let quote = match e.quote.as_deref().map(str::trim).filter(|q| !q.is_empty()) {
            None => None,
            Some(q) => Some(prose("An evidence quote", q, MAX_QUOTE_CHARS)?),
        };
        evidence.push(Evidence { source, url, quote });
    }
    let mut checklist: Vec<Item> = Vec::with_capacity(input.checklist.len());
    for i in &input.checklist {
        let item = line("A checklist item", &i.item, MAX_TITLE_CHARS)?;
        if checklist.iter().any(|o| same(&o.item, &item)) {
            return Err(MiniError::invalid(format!("The checklist lists \"{item}\" twice.")));
        }
        checklist.push(Item { item, done: i.done });
    }
    let a = Artifact { title, sections, evidence, checklist };
    no_secrets(
        "The delivery",
        std::iter::once(a.title.as_str())
            .chain(a.sections.iter().flat_map(|s| [s.heading.as_str(), s.body.as_str()]))
            .chain(a.evidence.iter().flat_map(|e| [e.source.as_str(), e.url.as_deref().unwrap_or(""), e.quote.as_deref().unwrap_or("")]))
            .chain(a.checklist.iter().map(|i| i.item.as_str())),
    )?;
    if encode(&a)?.len() > MAX_ARTIFACT_BYTES {
        return Err(MiniError::invalid(format!("A delivery is limited to {} KB.", MAX_ARTIFACT_BYTES / 1024)));
    }
    Ok(a)
}

fn clean_run(raw: Option<&RunReport>) -> MiniResult<Option<RunReport>> {
    let Some(r) = raw else {
        return Ok(None);
    };
    let id = r.id.trim();
    if id.is_empty() || id.chars().count() > MAX_LINE_CHARS || id.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(MiniError::invalid(format!("run.id must be 1-{MAX_LINE_CHARS} characters with no spaces.")));
    }
    no_secrets("run.id", [id])?;
    Ok(Some(RunReport { id: id.to_string(), status: r.status }))
}

fn clean_reasons(raw: &[String]) -> MiniResult<Vec<String>> {
    let reasons: Vec<&str> = raw.iter().map(|r| r.trim()).filter(|r| !r.is_empty()).collect();
    if reasons.is_empty() || reasons.len() > MAX_REASONS {
        return Err(MiniError::invalid(format!("Give 1-{MAX_REASONS} reasons.")));
    }
    let mut out = Vec::with_capacity(reasons.len());
    for r in reasons {
        out.push(prose("A reason", r, MAX_REASON_CHARS)?);
    }
    no_secrets("A reason", out.iter().map(String::as_str))?;
    Ok(out)
}

/// The contract's checks against one artifact. Nothing but the two arguments decides the outcome, so the same
/// delivery under the same terms always checks the same way.
fn run_checks(contract: &Contract, a: &Artifact) -> Vec<CheckResult> {
    contract
        .checks
        .iter()
        .map(|c| {
            let problem = match c.kind {
                CheckKind::Section => match a.sections.iter().find(|s| same(&s.heading, &c.value)) {
                    None => Some("The report has no section with this heading."),
                    Some(s) if s.body.is_empty() => Some("The section is empty."),
                    Some(_) => None,
                },
                CheckKind::Source => match a.evidence.iter().find(|e| same(&e.source, &c.value)) {
                    None => Some("The evidence does not cite this source."),
                    Some(e) if e.url.is_none() && e.quote.is_none() => Some("The source is named, but nothing from it is linked or quoted."),
                    Some(_) => None,
                },
                CheckKind::Checklist => match a.checklist.iter().find(|i| same(&i.item, &c.value)) {
                    None => Some("The checklist has no such item."),
                    Some(i) if !i.done => Some("The item is not ticked."),
                    Some(_) => None,
                },
            };
            CheckResult { name: c.name.clone(), kind: c.kind, value: c.value.clone(), passed: problem.is_none(), detail: problem.map(Into::into) }
        })
        .collect()
}

fn encode<T: Serialize>(v: &T) -> MiniResult<String> {
    serde_json::to_string(v).map_err(|e| MiniError::internal(e.to_string()))
}

fn decode(row: &DeliverableRow) -> MiniResult<Deliverable> {
    serde_json::from_str(&row.body).map_err(|e| MiniError::internal(format!("deliverable {} is unreadable: {e}", row.id)))
}

fn save(tx: &mut dyn Tx, org_id: &str, d: &Deliverable, created_at: i64, now: i64) -> MiniResult<()> {
    tx.put_deliverable(&DeliverableRow {
        org_id: org_id.into(),
        id: d.id.clone(),
        work_order_id: d.work_order_id.clone(),
        state: d.state.as_str().into(),
        body: encode(d)?,
        created_at,
        updated_at: now,
    })
}

/// Whether the order's handover is governed by an agreed contract. The plain `deliver` step of a work order asks
/// this, so a contract cannot be stepped around.
pub(super) fn governs(tx: &mut dyn Tx, work_order_id: &str) -> MiniResult<bool> {
    Ok(match tx.deliverable_for_work_order(work_order_id)? {
        Some(row) => decode(&row)?.contract.agreed.is_some(),
        None => false,
    })
}

/// Who may settle terms and hand work over for a team: the same people who may withdraw or deliver the order.
/// For the asking team that is the requester or a lead; for the providing team, the accountable person or a lead.
fn speaks_for(s: &Scene, user: &User, side: Side) -> bool {
    match side {
        Side::Consuming => s.leads_consuming || (s.writes_consuming && s.order.requested_by == user.id),
        Side::Producing => s.leads_producing || (s.writes_producing && s.order.owner_user_id.as_deref() == Some(user.id.as_str())),
    }
}

fn side_of(s: &Scene, user: &User, asked: Option<Side>) -> MiniResult<Side> {
    match (speaks_for(s, user, Side::Consuming), speaks_for(s, user, Side::Producing), asked) {
        (true, true, Some(side)) => Ok(side),
        (true, true, None) => Err(MiniError::invalid("You speak for both teams on this work order. Say which one with `side`.")),
        (true, false, None | Some(Side::Consuming)) => Ok(Side::Consuming),
        (false, true, None | Some(Side::Producing)) => Ok(Side::Producing),
        (false, false, _) => Err(MiniError::forbidden(
            "Only the requester, the accountable person or a lead of either team can set this work order's contract.",
        )),
        _ => Err(MiniError::forbidden("You do not speak for that team on this work order.")),
    }
}

fn works_in(tx: &mut dyn Tx, user_id: &str, ws: &Workspace) -> MiniResult<bool> {
    match tx.user_by_id(user_id)? {
        Some(u) => in_ws(tx, &u, Perm::WriteTasks, &ws.id),
        None => Ok(false),
    }
}

/// Whether the caller decides on a delivery: the named reviewer, or a lead of the asking team once the reviewer
/// no longer works in it. The second value says it was the lead standing in.
fn reviews(tx: &mut dyn Tx, s: &Scene, user: &User, d: &Deliverable) -> MiniResult<(bool, bool)> {
    if user.id == d.contract.reviewer {
        return Ok((s.writes_consuming, false));
    }
    let stands_in = s.leads_consuming && !works_in(tx, &d.contract.reviewer, &s.consuming)?;
    Ok((stands_in, stands_in))
}

fn open(status: WorkOrderStatus) -> bool {
    matches!(status, WorkOrderStatus::Submitted | WorkOrderStatus::Clarifying | WorkOrderStatus::Accepted)
}

fn team_view(side: Side, s: &Scene) -> Value {
    let ws = match side {
        Side::Producing => &s.producing,
        Side::Consuming => &s.consuming,
    };
    json!({ "id": ws.id, "name": ws.name })
}

fn revision_view(tx: &mut dyn Tx, d: &Deliverable, r: &Revision) -> MiniResult<Value> {
    let verdict = match &r.verdict {
        Some(v) => json!({
            "decision": v.decision.as_str(), "by": person(tx, &v.by)?, "at": v.at, "reasons": v.reasons, "stoodIn": v.stood_in,
        }),
        None => Value::Null,
    };
    Ok(json!({
        "number": r.number,
        "hash": r.hash,
        "binding": d.binding(r),
        "submittedBy": person(tx, &r.submitted_by)?,
        "submittedAt": r.submitted_at,
        "run": r.run.as_ref().map(|run| json!({ "id": run.id, "reported": run.status, "verified": false })),
        "contractVersion": r.contract_version,
        "checks": {
            "passed": r.failed().is_empty(),
            // Checked under earlier terms, or no longer the latest revision: these results decide nothing now.
            "superseded": !d.stands(r),
            "results": r.checks,
        },
        "verdict": verdict,
        "artifact": r.artifact,
    }))
}

fn view(tx: &mut dyn Tx, user: &User, s: &Scene, d: &Deliverable, created_at: i64, updated_at: i64) -> MiniResult<Value> {
    let c = &d.contract;
    let latest = d.revisions.last();
    let waiting = d.state == State::Submitted;
    let (may_review, _) = reviews(tx, s, user, d)?;
    let mut history = Vec::with_capacity(d.events.len());
    for e in &d.events {
        history.push(json!({ "at": e.at, "by": person(tx, &e.by)?, "action": e.action, "note": e.note }));
    }
    let mut revisions = Vec::with_capacity(d.revisions.len());
    for r in &d.revisions {
        revisions.push(revision_view(tx, d, r)?);
    }
    let agreed = match &c.agreed {
        Some(a) => json!({ "by": person(tx, &a.by)?, "at": a.at }),
        None => Value::Null,
    };
    let settling = open(s.order.status) && d.state != State::Accepted;
    Ok(json!({
        "id": d.id,
        "workOrderId": d.work_order_id,
        "status": d.state.as_str(),
        "requester": team_view(Side::Consuming, s),
        "provider": team_view(Side::Producing, s),
        // The three facts kept apart: what the run said, what was handed over, and what the asking team decided.
        "summary": {
            "ran": match latest.and_then(|r| r.run.as_ref()) {
                Some(run) => json!(run.status),
                None => json!("not_reported"),
            },
            "delivered": latest.map(|r| r.number),
            "checksPassed": latest.map(|r| d.stands(r) && r.failed().is_empty()),
            "verdict": latest.and_then(|r| r.verdict.as_ref()).map(|v| v.decision.as_str()),
            "accepted": d.state == State::Accepted,
            "orderStatus": s.order.status.as_str(),
            "note": "The run report is the providing team's own statement; the Portal did not observe the run.",
        },
        "contract": {
            "version": c.version,
            "outputType": c.output_type,
            "checks": c.checks,
            "reviewer": person(tx, &c.reviewer)?,
            "proposedBy": person(tx, &c.proposed_by)?,
            "proposedSide": c.proposed_side.as_str(),
            "proposedAt": c.proposed_at,
            "agreed": agreed,
        },
        "revisions": revisions,
        "history": history,
        "can": {
            "propose": settling && (speaks_for(s, user, Side::Consuming) || speaks_for(s, user, Side::Producing)),
            "agree": settling && c.agreed.is_none() && user.id != c.proposed_by && speaks_for(s, user, c.proposed_side.other()),
            "submit": s.order.status == WorkOrderStatus::Accepted && c.agreed.is_some() && speaks_for(s, user, Side::Producing),
            "review": waiting && s.order.status == WorkOrderStatus::Accepted && may_review
                && latest.is_some_and(|r| d.stands(r) && r.submitted_by != user.id),
        },
        "createdAt": created_at,
        "updatedAt": updated_at,
    }))
}

fn load(tx: &mut dyn Tx, s: &Scene) -> MiniResult<Option<(Deliverable, DeliverableRow)>> {
    Ok(match tx.deliverable_for_work_order(&s.order.id)? {
        Some(row) => Some((decode(&row)?, row)),
        None => None,
    })
}

fn answer(tx: &mut dyn Tx, user: &User, s: &Scene, d: &Deliverable, created_at: i64, updated_at: i64, repeated: bool) -> MiniResult<Value> {
    Ok(json!({ "deliverable": view(tx, user, s, d, created_at, updated_at)?, "repeated": repeated }))
}

/// `GET /work-orders/{id}/deliverable` - the contract, every revision sent and every verdict, the same for both
/// teams. `deliverable` is null until a contract is proposed.
pub fn get(tx: &mut dyn Tx, user: &User, work_order_id: &str) -> MiniResult<Value> {
    let s = order_scene(tx, user, work_order_id)?;
    Ok(match load(tx, &s)? {
        Some((d, row)) => json!({ "deliverable": view(tx, user, &s, &d, row.created_at, row.updated_at)? }),
        None => json!({ "deliverable": null, "outputTypes": OUTPUT_TYPES }),
    })
}

/// `POST /work-orders/{id}/deliverable/{step}` - propose, agree (the contract), submit (a delivery), accept,
/// reject, revise (the reviewer's verdict). Repeating a step that already took effect returns the deliverable with
/// `repeated: true` and changes nothing.
pub fn step(tx: &mut dyn Tx, user: &User, work_order_id: &str, step: &str, input: StepIn) -> MiniResult<Value> {
    step_at(tx, user, work_order_id, step, input, now_ms())
}

fn step_at(tx: &mut dyn Tx, user: &User, work_order_id: &str, step: &str, input: StepIn, now: i64) -> MiniResult<Value> {
    let s = order_scene(tx, user, work_order_id)?;
    match step {
        "propose" => propose(tx, user, s, input, now),
        "agree" => agree(tx, user, s, input, now),
        "submit" => submit(tx, user, s, input, now),
        "accept" => decide(tx, user, s, Decision::Accepted, input, now),
        "reject" => decide(tx, user, s, Decision::Rejected, input, now),
        "revise" => decide(tx, user, s, Decision::RevisionRequested, input, now),
        _ => Err(MiniError::not_found("Unknown deliverable step.")),
    }
}

fn closed(s: &Scene) -> MiniError {
    conflict(format!("This work order is {}; its contract can no longer change.", s.order.status))
}

fn propose(tx: &mut dyn Tx, user: &User, s: Scene, input: StepIn, now: i64) -> MiniResult<Value> {
    let side = side_of(&s, user, input.side)?;
    let output_type = input.output_type.as_deref().map(str::trim).unwrap_or("");
    if !OUTPUT_TYPES.contains(&output_type) {
        return Err(MiniError::invalid(format!("outputType must be one of: {}.", OUTPUT_TYPES.join(", "))));
    }
    let checks = clean_checks(input.checks)?;
    let reviewer = input.reviewer.as_deref().map(str::trim).filter(|r| !r.is_empty()).ok_or_else(|| MiniError::invalid("reviewer is required."))?;
    let existing = load(tx, &s)?;
    if let Some((d, row)) = &existing {
        // The same terms again are not a change: nobody has to agree twice.
        if d.contract.same_terms(output_type, &checks, reviewer) {
            return answer(tx, user, &s, d, row.created_at, row.updated_at, true);
        }
        if d.state == State::Accepted {
            return Err(conflict("This delivery is already accepted; its contract can no longer change."));
        }
    }
    if !open(s.order.status) {
        return Err(closed(&s));
    }
    if !works_in(tx, reviewer, &s.consuming)? {
        return Err(MiniError::invalid(format!("The reviewer must be someone who works on tasks in {}.", s.consuming.name)));
    }
    let (mut d, created_at) = match existing {
        Some((d, row)) => (d, row.created_at),
        None => (
            Deliverable {
                id: new_id("dlv"),
                work_order_id: s.order.id.clone(),
                state: State::Proposed,
                contract: Contract {
                    version: 0,
                    output_type: String::new(),
                    checks: Vec::new(),
                    reviewer: String::new(),
                    proposed_by: String::new(),
                    proposed_side: side,
                    proposed_at: now,
                    agreed: None,
                },
                revisions: Vec::new(),
                events: Vec::new(),
            },
            now,
        ),
    };
    d.contract = Contract {
        version: d.contract.version + 1,
        output_type: output_type.to_string(),
        checks,
        reviewer: reviewer.to_string(),
        proposed_by: user.id.clone(),
        proposed_side: side,
        proposed_at: now,
        agreed: None,
    };
    d.state = State::Proposed;
    d.note(now, user, "propose", Some(format!("Contract version {}", d.contract.version)));
    save(tx, &s.order.org_id, &d, created_at, now)?;
    audit(
        tx,
        Some(&s.order.org_id),
        Some(user),
        "deliverable.propose",
        "deliverable",
        &d.id,
        json!({
            "workOrderId": d.work_order_id, "contractVersion": d.contract.version, "side": side.as_str(),
            "outputType": d.contract.output_type, "checks": d.contract.checks.len(), "reviewer": d.contract.reviewer,
        }),
    )?;
    answer(tx, user, &s, &d, created_at, now, false)
}

fn none_yet() -> MiniError {
    conflict("No contract has been proposed for this work order yet.")
}

fn agree(tx: &mut dyn Tx, user: &User, s: Scene, input: StepIn, now: i64) -> MiniResult<Value> {
    let (mut d, row) = load(tx, &s)?.ok_or_else(none_yet)?;
    let version = input.version.ok_or_else(|| MiniError::invalid("version is required: say which contract version you are agreeing to."))?;
    if !speaks_for(&s, user, d.contract.proposed_side.other()) {
        return Err(MiniError::forbidden("Only someone who speaks for the other team can agree to these terms."));
    }
    if user.id == d.contract.proposed_by {
        return Err(MiniError::forbidden("You proposed these terms; someone else has to agree to them for the other team."));
    }
    if version != d.contract.version {
        return Err(conflict("The contract changed since you read it. Read it again before agreeing.").with_detail(json!({ "version": d.contract.version })));
    }
    if let Some(a) = &d.contract.agreed {
        if a.by == user.id {
            return answer(tx, user, &s, &d, row.created_at, row.updated_at, true);
        }
        return Err(conflict("These terms are already agreed."));
    }
    if !open(s.order.status) {
        return Err(closed(&s));
    }
    // The reviewer is part of what is agreed, so they still have to be someone who can do it.
    if !works_in(tx, &d.contract.reviewer, &s.consuming)? {
        return Err(conflict(format!("The named reviewer no longer works in {}. Propose the contract again with another reviewer.", s.consuming.name)));
    }
    d.contract.agreed = Some(Stamp { by: user.id.clone(), at: now });
    d.state = State::Agreed;
    d.note(now, user, "agree", Some(format!("Contract version {}", d.contract.version)));
    save(tx, &s.order.org_id, &d, row.created_at, now)?;
    audit(
        tx,
        Some(&s.order.org_id),
        Some(user),
        "deliverable.agree",
        "deliverable",
        &d.id,
        json!({ "workOrderId": d.work_order_id, "contractVersion": d.contract.version }),
    )?;
    answer(tx, user, &s, &d, row.created_at, now, false)
}

fn submit(tx: &mut dyn Tx, user: &User, s: Scene, input: StepIn, now: i64) -> MiniResult<Value> {
    let (mut d, row) = load(tx, &s)?.ok_or_else(none_yet)?;
    if !speaks_for(&s, user, Side::Producing) {
        return Err(MiniError::forbidden("Only the accountable person or a lead of the providing team can submit this delivery."));
    }
    let artifact = clean_artifact(&input)?;
    let run = clean_run(input.run.as_ref())?;
    let hash = hash_token(&encode(&artifact)?);
    if let Some(last) = d.revisions.last() {
        if last.hash == hash && last.contract_version == d.contract.version {
            return match &last.verdict {
                // The same delivery sent twice is one delivery, whoever sends it and whatever state it is in.
                None | Some(Verdict { decision: Decision::Accepted, .. }) => answer(tx, user, &s, &d, row.created_at, row.updated_at, true),
                Some(v) => Err(conflict(format!(
                    "This is revision {}, which was already {}. Change it before sending it again.",
                    last.number,
                    v.decision.done()
                ))),
            };
        }
    }
    if s.order.status != WorkOrderStatus::Accepted {
        return Err(conflict(format!("This work order is {}; only accepted work can be delivered.", s.order.status)));
    }
    if d.contract.agreed.is_none() {
        return Err(conflict("The contract is not agreed yet, so there is nothing to deliver against."));
    }
    if d.revisions.len() >= MAX_REVISIONS {
        return Err(conflict(format!("This work order already has {MAX_REVISIONS} revisions.")));
    }
    let number = d.revisions.last().map_or(1, |r| r.number + 1);
    let checks = run_checks(&d.contract, &artifact);
    d.revisions.push(Revision {
        number,
        hash,
        artifact,
        submitted_by: user.id.clone(),
        submitted_at: now,
        run,
        contract_version: d.contract.version,
        checks,
        verdict: None,
    });
    d.state = State::Submitted;
    d.note(now, user, "submit", Some(format!("Revision {number}")));
    save(tx, &s.order.org_id, &d, row.created_at, now)?;
    let r = &d.revisions[d.revisions.len() - 1];
    audit(
        tx,
        Some(&s.order.org_id),
        Some(user),
        "deliverable.submit",
        "deliverable",
        &d.id,
        json!({
            "workOrderId": d.work_order_id, "revision": r.number, "hash": r.hash, "contractVersion": r.contract_version,
            "runId": r.run.as_ref().map(|x| x.id.clone()), "runReported": r.run.as_ref().map(|x| x.status),
            "checksFailed": r.failed(),
        }),
    )?;
    answer(tx, user, &s, &d, row.created_at, now, false)
}

fn decide(tx: &mut dyn Tx, user: &User, s: Scene, decision: Decision, input: StepIn, now: i64) -> MiniResult<Value> {
    let (mut d, row) = load(tx, &s)?.ok_or_else(none_yet)?;
    let (may, stood_in) = reviews(tx, &s, user, &d)?;
    if !may {
        return Err(MiniError::forbidden(
            "Only the contract's reviewer decides on this delivery (or a lead of the asking team, once the reviewer has left it).",
        ));
    }
    let Some(last) = d.revisions.last() else {
        return Err(conflict("Nothing has been delivered on this work order yet."));
    };
    let quoted = input.binding.as_deref().map(str::trim).filter(|b| !b.is_empty()).ok_or_else(|| {
        MiniError::invalid("binding is required: quote the binding of the revision you read, so the decision lands on that revision.")
    })?;
    let current = d.binding(last);
    if quoted != current {
        return Err(conflict("A different revision is current now. Read it before deciding.")
            .with_detail(json!({ "binding": current, "revision": last.number })));
    }
    if let Some(v) = &last.verdict {
        if v.decision == decision && v.by == user.id {
            return answer(tx, user, &s, &d, row.created_at, row.updated_at, true);
        }
        return Err(conflict(format!("Revision {} was already {}.", last.number, v.decision.done())));
    }
    if s.order.status != WorkOrderStatus::Accepted {
        return Err(conflict(format!("This work order is {}; its delivery can no longer be decided.", s.order.status)));
    }
    if !d.stands(last) {
        return Err(conflict(
            "The contract changed after this revision was checked. It has to be sent again and checked under the agreed terms.",
        ));
    }
    if last.submitted_by == user.id {
        return Err(MiniError::forbidden("You sent this revision; someone else has to review it."));
    }
    let reasons = match decision {
        Decision::Accepted => {
            let failed = last.failed();
            if !failed.is_empty() {
                return Err(conflict(format!(
                    "Revision {} fails {} of the contract's checks, so it cannot be accepted. Reject it or ask for another revision.",
                    last.number,
                    failed.len()
                ))
                .with_detail(json!({ "failed": failed })));
            }
            Vec::new()
        }
        Decision::Rejected | Decision::RevisionRequested => clean_reasons(&input.reasons)?,
    };
    let number = last.number;
    let hash = last.hash.clone();
    if decision == Decision::Accepted {
        // Acceptance is what closes the order: the work order becomes delivered here and nowhere else.
        let mut w = s.order.clone();
        let was = w.status;
        w.result = Some(WorkOrderResult {
            summary: format!("{} (revision {number}, accepted against the contract)", last.artifact.title),
            links: last
                .artifact
                .evidence
                .iter()
                .filter_map(|e| e.url.as_ref().map(|url| WorkOrderLink { label: e.source.clone(), url: url.clone() }))
                .take(MAX_RESULT_LINKS)
                .collect(),
            delivered_by: last.submitted_by.clone(),
            delivered_at: now,
        });
        w.status = WorkOrderStatus::Delivered;
        w.history.push(WorkOrderEvent {
            at: now,
            by: user.id.clone(),
            action: "deliver".into(),
            note: Some(format!("Revision {number} accepted against the contract")),
        });
        w.updated_at = now;
        if !tx.update_work_order(&w, was)? {
            return Err(conflict("Someone else changed this work order first. Reload it and try again."));
        }
    }
    let i = d.revisions.len() - 1;
    d.revisions[i].verdict = Some(Verdict { decision, by: user.id.clone(), at: now, reasons: reasons.clone(), stood_in });
    d.state = match decision {
        Decision::Accepted => State::Accepted,
        Decision::Rejected => State::Rejected,
        Decision::RevisionRequested => State::RevisionRequested,
    };
    let action = match decision {
        Decision::Accepted => "accept",
        Decision::Rejected => "reject",
        Decision::RevisionRequested => "revise",
    };
    d.note(now, user, action, Some(format!("Revision {number}")));
    save(tx, &s.order.org_id, &d, row.created_at, now)?;
    audit(
        tx,
        Some(&s.order.org_id),
        Some(user),
        &format!("deliverable.{action}"),
        "deliverable",
        &d.id,
        json!({
            "workOrderId": d.work_order_id, "revision": number, "hash": hash, "contractVersion": d.contract.version,
            "reasons": reasons.len(), "stoodIn": stood_in,
        }),
    )?;
    // The order's status moved under the scene on acceptance; read it again so the answer shows it closed.
    let s = order_scene(tx, user, &d.work_order_id)?;
    answer(tx, user, &s, &d, row.created_at, now, false)
}
