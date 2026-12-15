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
use super::{audit, conflict, evidence_grant, hash_token, p107_fixture_dispatch::result as fixture_result};
use crate::model::*;
use crate::perm::{self, Perm, Target};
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
const MAX_COMPARISON_DECISIONS: usize = 100;
const MAX_VERIFICATION_CHECKPOINTS: usize = 32;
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
    /// Explicit metadata-only declarations; an empty list preserves historical artifact hashes.
    #[serde(default, rename = "evidenceGrantIds", skip_serializing_if = "Vec::is_empty")]
    evidence_grant_ids: Vec<String>,
    /// A typed reference to this order's already published, checked test fixture.
    #[serde(default, rename = "fixturePublicationId", skip_serializing_if = "Option::is_none")]
    fixture_publication_id: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RunStatus {
    Succeeded,
    Failed,
}

/// What the providing team says its run did. A statement, not something the Portal observed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    submission_review_binding: Option<String>,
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
    /// Only returned by the joint comparison after checking access to both reports.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    comparison_decisions: Vec<ComparisonDecision>,
    /// One publication per destination revision. The preview key is never returned to providers.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    provider_summaries: Vec<PublishedProviderSummary>,
    /// A later provider report is not a change to any already-reviewed revision.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    verification_checkpoints: Vec<VerificationCheckpoint>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum VerificationOutcome {
    Passed,
    Failed,
    Unconfirmed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VerificationCheckpoint {
    id: String,
    request_id: String,
    binding: String,
    revision: u32,
    outcome: VerificationOutcome,
    reported_by: String,
    reported_at: i64,
    review: Option<VerificationReview>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct VerificationReview {
    by: String,
    at: i64,
    stood_in: bool,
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
    /// submit: previously read grants explicitly used by this report's named run.
    #[serde(default)]
    pub evidence_grant_ids: Vec<String>,
    #[serde(default)]
    pub fixture_publication_id: Option<String>,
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
    let mut evidence_grant_ids = input.evidence_grant_ids.clone();
    if evidence_grant_ids.len() > MAX_EVIDENCE || evidence_grant_ids.iter().any(|id| {
        !id.starts_with("eg_") || !(16..=80).contains(&id.len())
            || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    }) {
        return Err(MiniError::invalid("Choose valid evidence grants for this delivery."));
    }
    evidence_grant_ids.sort_unstable();
    if evidence_grant_ids.windows(2).any(|ids| ids[0] == ids[1]) {
        return Err(MiniError::invalid("List an evidence grant only once."));
    }
    let fixture_publication_id = input.fixture_publication_id.clone();
    if fixture_publication_id.as_deref().is_some_and(|id|
        !id.strip_prefix("fr_").is_some_and(valid_submission_binding)) {
        return Err(MiniError::invalid("Choose a published test result for this delivery."));
    }
    let a = Artifact { title, sections, evidence, checklist, evidence_grant_ids, fixture_publication_id };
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

fn validate_evidence_references(
    tx: &mut dyn Tx, user: &User, s: &Scene, artifact: &Artifact, run: Option<&RunReport>, now: i64,
) -> MiniResult<()> {
    if artifact.evidence_grant_ids.is_empty() { return Ok(()); }
    let run = run.ok_or_else(|| MiniError::invalid("A delivery that cites an evidence grant must name its run."))?;
    for id in &artifact.evidence_grant_ids {
        evidence_grant::validate_report_reference(tx, user, &s.order.id, &s.producing.id, id, &run.id, now)?;
    }
    Ok(())
}

/// Independent from a provider's self-reported run or granted evidence.
fn fixture_reference(tx: &mut dyn Tx, order: &str, artifact: &Artifact) -> MiniResult<Option<Value>> {
    let Some(id) = artifact.fixture_publication_id.as_deref() else { return Ok(None) };
    let shared = fixture_result::published_for_order(tx, order)?
        .filter(|result| result["publicationId"] == id)
        .ok_or_else(|| conflict("The selected test result is not published on this work order."))?;
    Ok(Some(shared))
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

pub(super) struct AcceptedEvidenceReferences {
    pub id: String,
    pub revision: u32,
    pub grant_ids: Vec<String>,
}

/// Metadata of the accepted revision only. The caller must already hold work-order access.
pub(super) fn accepted_evidence_references(tx: &mut dyn Tx, order: &str) -> MiniResult<Option<AcceptedEvidenceReferences>> {
    let Some(row) = tx.deliverable_for_work_order(order)? else { return Ok(None); };
    let d = decode(&row)?;
    Ok(d.revisions.into_iter().rev().find(|r| r.verdict.as_ref().is_some_and(|v| v.decision == Decision::Accepted))
        .filter(|r| !r.artifact.evidence_grant_ids.is_empty())
        .map(|r| AcceptedEvidenceReferences { id:d.id, revision:r.number, grant_ids:r.artifact.evidence_grant_ids }))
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

/// Historical facts people may see from either team; never the artifact, contract text, or private run id.
pub(super) fn append_timeline(
    tx: &mut dyn Tx, user: &User, work_order_id: &str, events: &mut Vec<super::work_orders::timeline::Event>,
) -> MiniResult<bool> {
    use super::work_orders::timeline::{Event, Source};
    let scene = order_scene(tx, user, work_order_id)?;
    let Some((delivery, _)) = load(tx, &scene)? else { return Ok(false); };
    let may_see_summary = !delivery.provider_summaries.is_empty()
        && can_read_provider_summary(tx, user, &scene, &delivery.contract.reviewer)?;
    let contract = delivery.contract;
    let mut record = |at, step, actor, revision: u32, phase, certainty, state| events.push(Event {
        at, source: Source::Deliverable, record: delivery.id.clone(), actor, step,
        sequence: revision as usize, revision: Some(revision), phase, certainty, state,
    });
    record(contract.proposed_at, "contract_proposed", Some(contract.proposed_by), contract.version, 0, "recorded", None);
    if let Some(agreement) = contract.agreed {
        record(agreement.at, "contract_agreed", Some(agreement.by), contract.version, 1, "recorded", None);
    }
    for revision in delivery.revisions {
        let author = Some(revision.submitted_by);
        if let Some(run) = revision.run {
            let status = match run.status { RunStatus::Succeeded => "succeeded", RunStatus::Failed => "failed" };
            record(revision.submitted_at, "run_outcome", author.clone(), revision.number, 2, "reported", Some(status));
        } else {
            record(revision.submitted_at, "run_outcome", None, revision.number, 2, "unknown", None);
        }
        record(revision.submitted_at, "delivery_submitted", author, revision.number, 3, "recorded", None);
        if let Some(verdict) = revision.verdict {
            record(verdict.at, "delivery_reviewed", Some(verdict.by), revision.number, 4, "recorded", Some(verdict.decision.as_str()));
        }
    }
    for item in delivery.verification_checkpoints {
        let Some(review) = item.review else { continue; };
        let state = match item.outcome {
            VerificationOutcome::Passed => "passed",
            VerificationOutcome::Failed => "failed",
            VerificationOutcome::Unconfirmed => "unconfirmed",
        };
        events.push(Event { at: item.reported_at, source: Source::VerificationCheckpoint, record: item.id.clone(),
            actor: Some(item.reported_by), step: "verification_reported", sequence: 0, revision: Some(item.revision),
            phase: 0, certainty: "reported", state: Some(state) });
        events.push(Event { at: review.at.max(item.reported_at), source: Source::VerificationCheckpoint, record: item.id,
            actor: Some(review.by), step: "verification_reviewed", sequence: 0, revision: Some(item.revision),
            phase: 1, certainty: "recorded", state: None });
    }
    if may_see_summary {
        // Only this already-published projection belongs in history. Do not surface the
        // comparison binding, reviewer, other provider, private decision or preview key.
        for summary in delivery.provider_summaries {
            events.push(Event { at: summary.published_at, source: Source::RecommendationSummary,
                record: delivery.id.clone(), actor: None, step: "recommendation_summary_published",
                sequence: summary.revision as usize, revision: Some(summary.revision), phase: 0, certainty: "recorded",
                state: Some(summary.outcome.as_str()) });
        }
    }
    Ok(true)
}

/// `GET /work-orders/{id}/deliverable` - the contract, every revision sent and every verdict, the same for both
/// teams. `deliverable` is null until a contract is proposed.
/// Open one immutable delivery revision without returning any other report or order history.
pub fn get_revision(tx: &mut dyn Tx, user: &User, work_order_id: &str, number: u32) -> MiniResult<Value> {
    let scene = order_scene(tx, user, work_order_id)?;
    let missing = || MiniError::not_found("Delivery revision not found.");
    let (delivery, _) = load(tx, &scene)?.ok_or_else(missing)?;
    let revision = delivery.revisions.iter().find(|r| r.number == number).ok_or_else(missing)?;
    let (may_review, _) = reviews(tx, &scene, user, &delivery)?;
    let can_review = scene.order.status == WorkOrderStatus::Accepted && delivery.state == State::Submitted &&
        delivery.stands(revision) && revision.verdict.is_none() && revision.submitted_by != user.id && may_review;
    let declared = evidence_grant::report_reference_status(
        tx, user, &scene.order.id, &revision.artifact.evidence_grant_ids, now_ms(),
    )?;
    let mut out = json!({
        "workOrderId":scene.order.id, "deliverableId":delivery.id,
        "currentRevision":delivery.revisions.last().map(|r| r.number), "canReview":can_review,
        "declaredEvidence":declared, "revision":revision_view(tx, &delivery, revision)?
    });
    if let Some(fixture) = fixture_reference(tx, &scene.order.id, &revision.artifact)? {
        out["fixtureEvidence"] = fixture;
    }
    Ok(out)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RevisionDecisionIn {
    binding: String,
    decision: Decision,
    #[serde(default)]
    reasons: Vec<String>,
}

/// Same transactional contract-review gates as the original decision path. A
/// stale selected revision cannot decide a newly submitted report.
pub fn review_revision(
    tx: &mut dyn Tx, user: &User, order: &str, number: u32, input: RevisionDecisionIn,
) -> MiniResult<Value> {
    let scene = order_scene(tx, user, order)?;
    let (delivery, _) = load(tx, &scene)?.ok_or_else(none_yet)?;
    if delivery.revisions.last().is_none_or(|revision| revision.number != number) {
        return Err(conflict("A different revision is current now. Open it before reviewing."));
    }
    if input.decision == Decision::Accepted && !input.reasons.is_empty() {
        return Err(MiniError::invalid("An acceptance does not include rejection or revision reasons."));
    }
    decide(tx, user, scene, input.decision, StepIn {
        binding: Some(input.binding), reasons: input.reasons, ..Default::default()
    }, now_ms())?;
    get_revision(tx, user, order, number)
}

pub fn get(tx: &mut dyn Tx, user: &User, work_order_id: &str) -> MiniResult<Value> {
    let s = order_scene(tx, user, work_order_id)?;
    Ok(match load(tx, &s)? {
        Some((d, row)) => json!({ "deliverable": view(tx, user, &s, &d, row.created_at, row.updated_at)? }),
        None => json!({ "deliverable": null, "outputTypes": OUTPUT_TYPES }),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VerificationProposalIn {
    binding: String,
    request_id: String,
    outcome: VerificationOutcome,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VerificationApprovalIn {
    binding: String,
}

fn accepted_verification_target(d: &Deliverable) -> Option<(u32, String)> {
    let r = d.revisions.last()?;
    if d.state != State::Accepted || !d.stands(r) || !r.verdict.as_ref().is_some_and(|v| v.decision == Decision::Accepted) {
        return None;
    }
    Some((r.number, d.binding(r)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct FollowUpPreviewQuery {
    task_id: String,
    expected_binding: String,
}

/// Preview one existing project task for the latest accepted report. Neither this preview nor its
/// returned labels authorize a link, change a task, or open anything the report cites.
pub(crate) fn preview_follow_up_task(
    tx: &mut dyn Tx,
    user: &User,
    org: &str,
    order: &str,
    revision: u32,
    query: &FollowUpPreviewQuery,
) -> MiniResult<Value> {
    let unavailable = || MiniError::not_found("The accepted result or destination task is unavailable.");
    let stored = tx.work_order_by_id(order)?.ok_or_else(unavailable)?;
    if stored.org_id != org || stored.status != WorkOrderStatus::Delivered {
        return Err(unavailable());
    }
    // Inherited management is not membership of the requesting team. Resolve actual workspace
    // membership and the active org role, then apply the ordinary view/management rules.
    let requester = perm::resolve(tx, user, &Target::Workspace(stored.from_workspace_id.clone()))?;
    if requester.org.is_none() || requester.workspace.is_none()
        || !perm::allowed(&requester, Perm::ViewWorkspace) || !perm::allowed(&requester, Perm::ManageWorkspace)
    {
        return Err(unavailable());
    }
    // Use the same source-report access and loader as get_revision, not team lead, ownership, or task access alone.
    let scene = order_scene(tx, user, order)?;
    if scene.consuming.org_id != org || scene.producing.org_id != org {
        return Err(unavailable());
    }
    let (delivery, row) = load(tx, &scene)?.ok_or_else(unavailable)?;
    let latest = delivery.revisions.last().ok_or_else(unavailable)?;
    let verdict = latest.verdict.as_ref().filter(|v| v.decision == Decision::Accepted).ok_or_else(unavailable)?;
    if row.org_id != org || row.work_order_id != order || delivery.work_order_id != order
        || row.id != delivery.id || row.state != State::Accepted.as_str()
        || delivery.state != State::Accepted || delivery.contract.output_type != "report"
        || !delivery.stands(latest) || !latest.failed().is_empty()
        || revision == 0 || revision != latest.number || query.expected_binding != delivery.binding(latest)
        || verdict.at <= 0 || !stored.result.as_ref().is_some_and(|result| {
            result.delivered_at == verdict.at && result.delivered_by == latest.submitted_by
        })
    {
        return Err(unavailable());
    }
    if hash_token(&encode(&latest.artifact)?) != latest.hash {
        return Err(MiniError::internal("The accepted result preview could not be checked."));
    }

    let task = tx.task_by_id(&query.task_id)?.ok_or_else(unavailable)?;
    let project_id = task.project_id.as_deref().ok_or_else(unavailable)?;
    if task.org_id != org || task.workspace_id != scene.consuming.id {
        return Err(unavailable());
    }
    let project = tx.project_by_id(project_id)?.filter(|project| project.org_id == org
        && project.workspace_id == scene.consuming.id).ok_or_else(unavailable)?;
    let destination = Target::Project(project.id.clone());
    if !perm::can(tx, user, Perm::ReadTasks, &destination)? || !perm::can(tx, user, Perm::WriteTasks, &destination)? {
        return Err(unavailable());
    }
    // Use the actual project board, not a synthesized empty board or the task's denormalized scope alone.
    let board = tx.board_by_key(&project.id)?.ok_or_else(unavailable)?;
    if board.id != task.board_id || board.key != project.id || board.org_id != org
        || board.workspace_id != project.workspace_id || board.project_id.as_deref() != Some(project.id.as_str())
    {
        return Err(unavailable());
    }
    Ok(json!({
        "v": 1,
        "orgId": org,
        "requesterWorkspaceId": scene.consuming.id,
        "workOrderId": order,
        "revision": latest.number,
        "acceptedAt": verdict.at,
        "task": {"id": task.id, "title": task.title},
        "project": {"id": project.id, "name": project.name},
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShiftMarkerPreviewQuery {
    producing_workspace_id: String,
}

/// Shared facts about the current retained delivery, not a marker or permission to save one.
/// Neither the raw report nor any other timeline source belongs in this projection.
pub(crate) fn preview_shift_marker(
    tx: &mut dyn Tx,
    user: &User,
    org: &str,
    order: &str,
    query: &ShiftMarkerPreviewQuery,
) -> MiniResult<Value> {
    let unavailable = || MiniError::not_found("The shift milestone preview is unavailable.");
    let stored = tx.work_order_by_id(order)?.ok_or_else(unavailable)?;
    if stored.org_id != org || stored.to_workspace_id != query.producing_workspace_id
        || stored.to_workspace_id == stored.from_workspace_id
        || !matches!(stored.status, WorkOrderStatus::Accepted | WorkOrderStatus::Delivered)
    {
        return Err(unavailable());
    }
    let provider = perm::resolve(tx, user, &Target::Workspace(stored.to_workspace_id.clone()))?;
    if provider.org.is_none() || provider.workspace.is_none()
        || !perm::allowed(&provider, Perm::ViewWorkspace) || !perm::allowed(&provider, Perm::ManageWorkspace)
    {
        return Err(unavailable());
    }
    // Same source access as the existing delivery revision, not possession of the order id.
    let scene = order_scene(tx, user, order)?;
    if scene.producing.org_id != org || scene.consuming.org_id != org {
        return Err(unavailable());
    }
    let (delivery, row) = load(tx, &scene)?.ok_or_else(unavailable)?;
    let latest = delivery.revisions.last().ok_or_else(unavailable)?;
    if row.org_id != org || row.work_order_id != order || delivery.work_order_id != order
        || row.id != delivery.id || row.state != delivery.state.as_str()
        || latest.number == 0 || latest.submitted_at <= 0 || !delivery.stands(latest)
        || delivery.revisions[..delivery.revisions.len() - 1].iter().any(|prior| prior.number >= latest.number)
    {
        return Err(unavailable());
    }
    // Submission and verdict are distinct identities even when the timestamps coincide. A
    // revision binding alone cannot tell us whether the current revision has been reviewed.
    let verdict = match (&latest.verdict, delivery.state, stored.status) {
        (None, State::Submitted, WorkOrderStatus::Accepted) => None,
        (Some(v), State::Rejected, WorkOrderStatus::Accepted) if v.decision == Decision::Rejected && v.at > 0 => Some(v),
        (Some(v), State::RevisionRequested, WorkOrderStatus::Accepted) if v.decision == Decision::RevisionRequested && v.at > 0 => Some(v),
        (Some(v), State::Accepted, WorkOrderStatus::Delivered) if v.decision == Decision::Accepted && v.at > 0
            && stored.result.as_ref().is_some_and(|result| {
                result.delivered_at == v.at && result.delivered_by == latest.submitted_by
            }) => Some(v),
        _ => return Err(unavailable()),
    };
    Ok(json!({
        "v": 1,
        "orgId": org,
        "producingWorkspaceId": scene.producing.id,
        "requestingWorkspaceId": scene.consuming.id,
        "workOrderId": order,
        "revision": latest.number,
        "submitted": {
            "deliverableId": delivery.id, "revision": latest.number, "step": "delivery_submitted", "at": latest.submitted_at
        },
        "verdict": verdict.map(|v| json!({
            "deliverableId": delivery.id, "revision": latest.number, "step": "delivery_reviewed",
            "at": v.at, "decision": v.decision.as_str()
        })),
    }))
}

fn verification_target(d: &Deliverable, expected: &str) -> MiniResult<(u32, String)> {
    accepted_verification_target(d).filter(|(_, binding)| binding == expected)
        .ok_or_else(|| conflict("Review the exact accepted revision before recording a separate verification.")
            .with_detail(json!({"code":"verification_revision_changed"})))
}

fn verification_view(tx: &mut dyn Tx, item: &VerificationCheckpoint) -> MiniResult<Value> {
    let review = match &item.review {
        Some(r) => Some(json!({"by":person(tx, &r.by)?, "at":r.at, "stoodIn":r.stood_in})),
        None => None,
    };
    Ok(json!({"id":item.id, "revision":item.revision, "outcome":item.outcome,
        "reportedBy":person(tx, &item.reported_by)?, "reportedAt":item.reported_at,
        "state":if review.is_some() { "reviewed" } else { "awaiting_review" }, "review":review,
        "scope":"not_reported", "portalObservedRun":false}))
}

fn may_see_verification(item: &VerificationCheckpoint, user: &User, can_review: bool) -> bool {
    item.review.is_some() || item.reported_by == user.id || can_review
}

fn missing_verification() -> MiniError {
    MiniError::not_found("Verification checkpoint not found.")
}

/// Look up a review receipt by checkpoint, applying the same visibility as the overview.
pub fn verification_checkpoint(tx: &mut dyn Tx, user: &User, order: &str, id: &str) -> MiniResult<Value> {
    let s = order_scene(tx, user, order)?;
    let (d, _) = load(tx, &s)?.ok_or_else(missing_verification)?;
    let (can_review, _) = reviews(tx, &s, user, &d)?;
    let item = d.verification_checkpoints.iter().find(|item| item.id == id && may_see_verification(item,user,can_review))
        .ok_or_else(missing_verification)?;
    Ok(json!({"workOrderId":order,"binding":item.binding,"checkpoint":verification_view(tx,item)?}))
}

/// A check by request identity is only for that proposal's original author, even after publication.
pub fn verification_proposal_receipt(tx: &mut dyn Tx, user: &User, order: &str, request: &str) -> MiniResult<Value> {
    let s = order_scene(tx, user, order)?;
    let (d, _) = load(tx, &s)?.ok_or_else(missing_verification)?;
    let item = d.verification_checkpoints.iter().find(|item| item.request_id == request && item.reported_by == user.id)
        .ok_or_else(missing_verification)?;
    Ok(json!({"workOrderId":order,"binding":item.binding,"requestId":request,"checkpoint":verification_view(tx,item)?}))
}

/// A read never launches a run and never equates a later report with the original verdict.
pub fn verification_checkpoints(tx: &mut dyn Tx, user: &User, order: &str) -> MiniResult<Value> {
    let s = order_scene(tx, user, order)?;
    let Some((d, _)) = load(tx, &s)? else {
        return Ok(json!({"acceptedRevision":null,"canPropose":false,"canReview":false,"checkpoints":[]}));
    };
    let (can_review, _) = reviews(tx, &s, user, &d)?;
    let target = accepted_verification_target(&d);
    let mut items = Vec::new();
    for item in &d.verification_checkpoints {
        if may_see_verification(item, user, can_review) {
            items.push(verification_view(tx, item)?);
        }
    }
    Ok(json!({
        "canPropose":target.is_some() && speaks_for(&s,user,Side::Producing),
        "canReview":target.is_some() && can_review,
        "acceptedRevision":target.map(|(number,binding)| json!({"number":number,"binding":binding})),
        "checkpoints":items
    }))
}

pub fn propose_verification(tx: &mut dyn Tx, user: &User, order: &str, input: VerificationProposalIn) -> MiniResult<Value> {
    let s = order_scene(tx, user, order)?;
    if !speaks_for(&s, user, Side::Producing) {
        return Err(MiniError::forbidden("Only the accountable person or a lead of the providing team can report a verification."));
    }
    let (mut d, row) = load(tx, &s)?.ok_or_else(none_yet)?;
    let (revision, binding) = verification_target(&d, &input.binding)?;
    let request = input.request_id;
    if request.is_empty() || request.len() > 128 || !request.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err(MiniError::invalid("requestId must contain 1–128 letters, digits, hyphens, or underscores."));
    }
    no_secrets("requestId", [request.as_str()])?;
    if let Some(previous) = d.verification_checkpoints.iter().find(|p| p.reported_by == user.id && p.request_id == request) {
        if previous.binding != binding || previous.outcome != input.outcome {
            return Err(conflict("This request ID already names a different verification report."));
        }
        return Ok(json!({"checkpoint":verification_view(tx,previous)?,"repeated":true}));
    }
    if d.verification_checkpoints.len() >= MAX_VERIFICATION_CHECKPOINTS {
        return Err(conflict("This work order has reached its verification checkpoint limit."));
    }
    let item = VerificationCheckpoint { id:new_id("vcp"), request_id:request, binding, revision, outcome:input.outcome,
        reported_by:user.id.clone(), reported_at:now_ms(), review:None };
    let view = verification_view(tx,&item)?;
    audit(tx,Some(&s.order.org_id),Some(user),"deliverable.verification_propose","deliverable",&d.id,
        json!({"workOrderId":order,"checkpointId":item.id,"revision":revision}))?;
    d.verification_checkpoints.push(item);
    // A pending report is not a change to the original delivery or a published milestone.
    save(tx,&s.order.org_id,&d,row.created_at,row.updated_at)?;
    Ok(json!({"checkpoint":view,"repeated":false}))
}

pub fn approve_verification(tx: &mut dyn Tx, user: &User, order: &str, id: &str, input: VerificationApprovalIn) -> MiniResult<Value> {
    let s = order_scene(tx, user, order)?;
    let (mut d, row) = load(tx, &s)?.ok_or_else(none_yet)?;
    let (can_review, stood_in) = reviews(tx, &s, user, &d)?;
    if !can_review {
        return Err(MiniError::forbidden("Only the work order's eligible reviewer can review a verification."));
    }
    let (revision, binding) = verification_target(&d, &input.binding)?;
    let item = d.verification_checkpoints.iter_mut().find(|p| p.id == id && p.binding == binding)
        .ok_or_else(|| MiniError::not_found("Verification checkpoint not found."))?;
    if item.reported_by == user.id {
        return Err(MiniError::forbidden("You cannot review your own verification report."));
    }
    if item.review.is_some() {
        return Ok(json!({"checkpoint":verification_view(tx,item)?,"repeated":true}));
    }
    item.review = Some(VerificationReview { by:user.id.clone(), at:now_ms(), stood_in });
    let view = verification_view(tx,item)?;
    audit(tx,Some(&s.order.org_id),Some(user),"deliverable.verification_review","deliverable",&d.id,
        json!({"workOrderId":order,"checkpointId":id,"revision":revision}))?;
    save(tx,&s.order.org_id,&d,row.created_at,row.updated_at)?;
    Ok(json!({"checkpoint":view,"repeated":false}))
}

/// Both revisions are explicit: "latest" cannot silently change either side of a review.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComparisonIn {
    other_order: String,
    left_revision: u32,
    right_revision: u32,
}

fn comparison_revision(delivery: &Deliverable, number: u32) -> MiniResult<&Revision> {
    delivery.revisions.iter().find(|revision| revision.number == number)
        .ok_or_else(|| MiniError::not_found("Recommendation comparison not found."))
}

fn comparison_source(scene: &Scene, delivery: &Deliverable, revision: &Revision) -> Value {
    json!({
        "workOrderId": scene.order.id,
        "provider": team_view(Side::Producing, scene),
        "revision": revision.number,
        "contractVersion": revision.contract_version,
        "isCurrent": delivery.contract.agreed.is_some() && delivery.contract.version == revision.contract_version
            && delivery.revisions.last().is_some_and(|latest| latest.number == revision.number),
        "title": revision.artifact.title,
        "evidenceCount": revision.artifact.evidence.len(),
    })
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum ComparisonOutcome {
    Preferred { #[serde(rename = "workOrderId")] work_order_id: String },
    Combine,
    Defer,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ComparisonDecision {
    id: String,
    binding: String,
    outcome: ComparisonOutcome,
    reason: String,
    reviewer_id: String,
    at: i64,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum ComparisonChoice { Left, Right, Combine, Defer }

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ComparisonDecisionIn {
    other_order: String,
    left_revision: u32,
    right_revision: u32,
    binding: String,
    choice: ComparisonChoice,
    reason: String,
}

struct ComparisonSide {
    scene: Scene,
    delivery: Deliverable,
    row: DeliverableRow,
    number: u32,
}

impl ComparisonSide {
    fn revision(&self) -> MiniResult<&Revision> {
        comparison_revision(&self.delivery, self.number)
    }
}

fn open_comparison(tx: &mut dyn Tx, user: &User, left_order: &str, input: ComparisonIn) -> MiniResult<(ComparisonSide, ComparisonSide)> {
    let missing = || MiniError::not_found("Recommendation comparison not found.");
    let left = order_scene(tx, user, left_order)?;
    let right = order_scene(tx, user, &input.other_order)?;
    if left.consuming.id != right.consuming.id || left.producing.id == right.producing.id
        || !left.writes_consuming || !right.writes_consuming {
        return Err(missing());
    }
    let (ld, lrow) = load(tx, &left)?.ok_or_else(missing)?;
    let (rd, rrow) = load(tx, &right)?.ok_or_else(missing)?;
    if ld.contract.reviewer != user.id || rd.contract.reviewer != user.id {
        return Err(missing());
    }
    Ok((
        ComparisonSide { scene: left, delivery: ld, row: lrow, number: input.left_revision },
        ComparisonSide { scene: right, delivery: rd, row: rrow, number: input.right_revision },
    ))
}

// The same two reviewed reports have one decision irrespective of display order.
fn comparison_binding(left: &ComparisonSide, l: &Revision, right: &ComparisonSide, r: &Revision) -> String {
    let mut bindings = [left.delivery.binding(l), right.delivery.binding(r)];
    bindings.sort();
    hash_token(&json!(["recommendation_comparison", bindings]).to_string())
}

fn canonical_side<'a>(left: &'a ComparisonSide, right: &'a ComparisonSide) -> &'a ComparisonSide {
    if left.scene.order.id < right.scene.order.id { left } else { right }
}

/// Read the two reports as submitted, without opening cited sources or deciding which text is true.
/// This never creates a decision or grants either provider access to the other's report.
pub fn compare(tx: &mut dyn Tx, user: &User, left_order: &str, input: ComparisonIn) -> MiniResult<Value> {
    let (left, right) = open_comparison(tx, user, left_order, input)?;
    let l = left.revision()?;
    let r = right.revision()?;
    let binding = comparison_binding(&left, l, &right, r);
    let decision = canonical_side(&left, &right).delivery.comparison_decisions.iter().find(|d| d.binding == binding);
    let mut sections = Vec::new();
    for section in &l.artifact.sections {
        let other = r.artifact.sections.iter().find(|other| same(&section.heading, &other.heading));
        let relation = match other {
            Some(other) if other.body == section.body => "same_text",
            Some(_) => "different_text",
            None => "left_only",
        };
        sections.push(json!({
            "heading": section.heading, "relation": relation,
            "left": section.body, "right": other.map(|section| section.body.as_str()),
        }));
    }
    for section in &r.artifact.sections {
        if !l.artifact.sections.iter().any(|other| same(&section.heading, &other.heading)) {
            sections.push(json!({"heading":section.heading,"relation":"right_only","left":null,"right":section.body}));
        }
    }
    Ok(json!({"comparison":{
        "left": comparison_source(&left.scene, &left.delivery, l),
        "right": comparison_source(&right.scene, &right.delivery, r),
        "binding": binding,
        "comparisonDecision": decision,
        "sections": sections,
        "evidenceStatus": "not_rechecked",
    }}))
}

/// Read-only availability of grants already cited by the exact reports. Do not open excerpts,
/// return source metadata, or infer whether a statement in either report is correct.
pub fn comparison_evidence(tx: &mut dyn Tx, user: &User, left_order: &str, input: ComparisonIn) -> MiniResult<Value> {
    let (left, right) = open_comparison(tx, user, left_order, input)?;
    let l = left.revision()?;
    let r = right.revision()?;
    let now = now_ms();
    let mut availability = |side: &ComparisonSide, revision: &Revision| -> MiniResult<&'static str> {
        let ids = &revision.artifact.evidence_grant_ids;
        if ids.is_empty() {
            return Ok("none_declared");
        }
        let statuses = evidence_grant::report_reference_status(tx, user, &side.scene.order.id, ids, now)?;
        Ok(if statuses.iter().all(|status| status["excerptRead"] == "grant_scoped") {
            "grant_scoped"
        } else {
            "unavailable"
        })
    };
    Ok(json!({
        "binding": comparison_binding(&left, l, &right, r),
        "left": {"workOrderId": left.scene.order.id, "revision": l.number, "status": availability(&left, l)?},
        "right": {"workOrderId": right.scene.order.id, "revision": r.number, "status": availability(&right, r)?},
    }))
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum ProviderOutcome { Preferred, NotPreferred, Combine, Defer }

impl ProviderOutcome {
    fn as_str(self) -> &'static str {
        match self {
            Self::Preferred => "preferred",
            Self::NotPreferred => "not_preferred",
            Self::Combine => "combine",
            Self::Defer => "defer",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct PublishedProviderSummary {
    revision: u32,
    outcome: ProviderOutcome,
    preview_key: String,
    published_at: i64,
}

impl PublishedProviderSummary {
    fn view(&self, order: &str) -> Value {
        json!({"workOrderId":order,"revision":self.revision,"outcome":self.outcome,"publishedAt":self.published_at})
    }
}

fn provider_projection(left: &ComparisonSide, l: &Revision, right: &ComparisonSide, r: &Revision, user: &User)
    -> MiniResult<(String, ProviderOutcome, String)>
{
    let binding = comparison_binding(left, l, right, r);
    let decision = canonical_side(left, right).delivery.comparison_decisions.iter()
        .find(|d| d.binding == binding && d.reviewer_id == user.id)
        .ok_or_else(|| conflict("Record your decision on these report revisions before preparing a summary."))?;
    let outcome = match &decision.outcome {
        ComparisonOutcome::Preferred { work_order_id } if work_order_id == &left.scene.order.id => ProviderOutcome::Preferred,
        ComparisonOutcome::Preferred { .. } => ProviderOutcome::NotPreferred,
        ComparisonOutcome::Combine => ProviderOutcome::Combine,
        ComparisonOutcome::Defer => ProviderOutcome::Defer,
    };
    let key = hash_token(&json!(["provider-summary-v1", binding, decision.id, left.scene.order.id, l.number, outcome]).to_string());
    Ok((binding, outcome, key))
}

/// Preview the minimum decision status for the provider of this order. Only the joint reviewer can
/// do this, and it does not give that provider access to the private decision or publish anything.
pub fn comparison_summary_preview(tx: &mut dyn Tx, user: &User, order_id: &str, input: ComparisonIn) -> MiniResult<Value> {
    let (left, right) = open_comparison(tx, user, order_id, input)?;
    let l = left.revision()?;
    let r = right.revision()?;
    let (binding, outcome, key) = provider_projection(&left, l, &right, r, user)?;
    let prior = left.delivery.provider_summaries.iter().find(|summary| summary.revision == l.number);
    let matching = prior.filter(|summary| summary.preview_key == key);
    if matching.is_none() && !comparison_is_current(&left, l, &right, r) {
        return Err(conflict("At least one report or its terms changed. Review current revisions before preparing a summary."));
    }
    let publication = if let Some(saved) = matching {
        json!({"state":"published","receipt":saved.view(order_id)})
    } else if prior.is_some() {
        json!({"state":"different_review"})
    } else {
        json!({"state":"ready"})
    };
    Ok(json!({"comparisonBinding":binding,"previewKey":key,"publication":publication,"summaryPreview":{
        "workOrderId":left.scene.order.id, "revision":l.number, "outcome":outcome, "state":"preview_only"
    }}))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublishProviderSummaryIn {
    other_order: String,
    left_revision: u32,
    right_revision: u32,
    preview_key: String,
}

pub fn publish_provider_summary(tx: &mut dyn Tx, user: &User, order_id: &str, input: PublishProviderSummaryIn) -> MiniResult<Value> {
    let (mut left, right) = open_comparison(tx, user, order_id, ComparisonIn {
        other_order: input.other_order, left_revision: input.left_revision, right_revision: input.right_revision,
    })?;
    let l = left.revision()?;
    let r = right.revision()?;
    let (_, outcome, key) = provider_projection(&left, l, &right, r, user)?;
    if input.preview_key != key {
        return Err(conflict("Open the current preview for this provider before publishing."));
    }
    if let Some(saved) = left.delivery.provider_summaries.iter().find(|s| s.revision == l.number) {
        return if saved.preview_key == key {
            Ok(json!({"summary":saved.view(order_id),"repeated":true}))
        } else {
            Err(conflict("A comparison summary was already published for this report revision."))
        };
    }
    if !comparison_is_current(&left, l, &right, r) {
        return Err(conflict("At least one report or its terms changed. Review current revisions before publishing."));
    }
    let summary = PublishedProviderSummary { revision: l.number, outcome, preview_key: key, published_at: now_ms() };
    let receipt = summary.view(order_id);
    left.delivery.provider_summaries.push(summary);
    // No ordinary deliverable event or report acceptance. Only the destination gets this projection.
    save(tx, &left.row.org_id, &left.delivery, left.row.created_at, left.row.updated_at)?;
    Ok(json!({"summary":receipt,"repeated":false}))
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProviderSummaryQuery {
    revision: u32,
}

fn can_read_provider_summary(tx: &mut dyn Tx, user: &User, scene: &Scene, reviewer: &str) -> MiniResult<bool> {
    Ok(in_ws(tx, user, Perm::ViewWorkspace, &scene.producing.id)?
        || (scene.writes_consuming && reviewer == user.id))
}

pub fn published_provider_summary(tx: &mut dyn Tx, user: &User, order_id: &str, query: ProviderSummaryQuery) -> MiniResult<Value> {
    let scene = order_scene(tx, user, order_id)?;
    let gone = || MiniError::not_found("Recommendation summary not found.");
    let (delivery, _) = load(tx, &scene)?.ok_or_else(gone)?;
    if !can_read_provider_summary(tx, user, &scene, &delivery.contract.reviewer)? {
        return Err(gone());
    }
    comparison_revision(&delivery, query.revision)?;
    Ok(json!({"summary":delivery.provider_summaries.iter()
        .find(|s| s.revision == query.revision).map(|s| s.view(order_id))}))
}

fn comparison_is_current(left: &ComparisonSide, l: &Revision, right: &ComparisonSide, r: &Revision) -> bool {
    left.delivery.stands(l) && right.delivery.stands(r)
        && !matches!(left.scene.order.status, WorkOrderStatus::Declined | WorkOrderStatus::Withdrawn)
        && !matches!(right.scene.order.status, WorkOrderStatus::Declined | WorkOrderStatus::Withdrawn)
}

/// Record only the requester's shared comparison verdict, not either delivery's acceptance.
pub fn decide_comparison(tx: &mut dyn Tx, user: &User, left_order: &str, input: ComparisonDecisionIn) -> MiniResult<Value> {
    let (left, right) = open_comparison(tx, user, left_order, ComparisonIn {
        other_order: input.other_order, left_revision: input.left_revision, right_revision: input.right_revision,
    })?;
    let l = left.revision()?;
    let r = right.revision()?;
    let binding = comparison_binding(&left, l, &right, r);
    if input.binding != binding {
        return Err(conflict("Open both report revisions again before recording a decision."));
    }
    let outcome = match input.choice {
        ComparisonChoice::Left => ComparisonOutcome::Preferred { work_order_id: left.scene.order.id.clone() },
        ComparisonChoice::Right => ComparisonOutcome::Preferred { work_order_id: right.scene.order.id.clone() },
        ComparisonChoice::Combine => ComparisonOutcome::Combine,
        ComparisonChoice::Defer => ComparisonOutcome::Defer,
    };
    let reason = prose("A decision rationale", &input.reason, MAX_REASON_CHARS)?;
    no_secrets("The decision rationale", [reason.as_str()])?;
    let store = canonical_side(&left, &right);
    if let Some(saved) = store.delivery.comparison_decisions.iter().find(|d| d.binding == binding) {
        return if saved.reviewer_id == user.id && saved.outcome == outcome && saved.reason == reason {
            Ok(json!({"decision": saved, "repeated": true}))
        } else {
            Err(conflict("A decision already stands for these report revisions."))
        };
    }
    if !comparison_is_current(&left, l, &right, r) {
        return Err(conflict("At least one report or its terms changed. Review current revisions."));
    }
    if l.submitted_by == user.id || r.submitted_by == user.id {
        return Err(MiniError::forbidden("The reviewer must not be the author of either report."));
    }
    if store.delivery.comparison_decisions.len() >= MAX_COMPARISON_DECISIONS {
        return Err(conflict("This work order has reached its comparison decision limit."));
    }
    let decision = ComparisonDecision { id: new_id("cmp"), binding, outcome, reason, reviewer_id: user.id.clone(), at: now_ms() };
    let mut delivery = store.delivery.clone();
    delivery.comparison_decisions.push(decision.clone());
    save(tx, &store.row.org_id, &delivery, store.row.created_at, store.row.updated_at)?;
    Ok(json!({"decision": decision, "repeated": false}))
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
                comparison_decisions: Vec::new(),
                provider_summaries: Vec::new(),
                verification_checkpoints: Vec::new(),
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeliveryDraft {
    title: String,
    sections: Vec<Section>,
    #[serde(default)]
    evidence: Vec<Evidence>,
    #[serde(default)]
    checklist: Vec<Item>,
    #[serde(default)]
    run: Option<RunReport>,
    #[serde(default)]
    evidence_grant_ids: Vec<String>,
    #[serde(default)]
    fixture_publication_id: Option<String>,
}
impl From<DeliveryDraft> for StepIn {
    fn from(d: DeliveryDraft) -> StepIn {
        StepIn { title:Some(d.title), sections:d.sections, evidence:d.evidence, checklist:d.checklist,
            run:d.run, evidence_grant_ids:d.evidence_grant_ids, fixture_publication_id:d.fixture_publication_id,
            ..Default::default() }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReviewedDeliveryIn {
    review_binding: String,
    draft: DeliveryDraft,
}

struct PreparedSubmission {
    artifact: Artifact,
    run: Option<RunReport>,
    hash: String,
    review_binding: Option<String>,
}
fn prepared(input: StepIn) -> MiniResult<PreparedSubmission> {
    let artifact = clean_artifact(&input)?;
    let run = clean_run(input.run.as_ref())?;
    let hash = hash_token(&encode(&artifact)?);
    Ok(PreparedSubmission { artifact, run, hash, review_binding:None })
}

fn require_provider(s: &Scene, user: &User) -> MiniResult<()> {
    if !speaks_for(s, user, Side::Producing) {
        return Err(MiniError::forbidden("Only the accountable person or a lead of the providing team can submit this delivery."));
    }
    Ok(())
}

fn require_open_submission(s: &Scene, d: &Deliverable) -> MiniResult<()> {
    if s.order.status != WorkOrderStatus::Accepted {
        return Err(conflict(format!("This work order is {}; only accepted work can be delivered.", s.order.status)));
    }
    if d.contract.agreed.is_none() {
        return Err(conflict("The contract is not agreed yet, so there is nothing to deliver against."));
    }
    if d.revisions.len() >= MAX_REVISIONS {
        return Err(conflict(format!("This work order already has {MAX_REVISIONS} revisions.")));
    }
    Ok(())
}

/// The next submission is tied to the report, run, agreed terms, submitting actor,
/// and the exact latest state the provider was working from, including review feedback.
fn submit_preview_binding(d: &Deliverable, user: &User, draft: &PreparedSubmission) -> String {
    let base = d.revisions.last().map(|r| json!([d.binding(r), r.verdict]));
    hash_token(&json!(["mini.delivery.submit-preview.v1", d.work_order_id, d.id, user.id,
        d.contract.version, base, draft.hash, draft.run]).to_string())
}

pub fn submission_context(tx: &mut dyn Tx, user: &User, order: &str) -> MiniResult<Value> {
    let scene = order_scene(tx, user, order)?;
    require_provider(&scene, user)?;
    let (delivery, _) = load(tx, &scene)?.ok_or_else(none_yet)?;
    require_open_submission(&scene, &delivery)?;
    let mut out = json!({"workOrderId":order,"deliverableId":delivery.id,
        "contractVersion":delivery.contract.version, "checks":delivery.contract.checks,
        "latestRevision":delivery.revisions.last().map(|r| r.number), "evidenceReferenceOptions":true
    });
    if let Some(fixture) = fixture_result::published_for_order(tx, order)? {
        out["availableFixtureEvidence"] = fixture;
    }
    Ok(out)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReferenceOptionsQuery {
    run_id: String,
}

pub fn evidence_reference_options(tx: &mut dyn Tx, user: &User, order: &str, query: ReferenceOptionsQuery) -> MiniResult<Value> {
    let scene = order_scene(tx, user, order)?;
    require_provider(&scene, user)?;
    let (delivery, _) = load(tx, &scene)?.ok_or_else(none_yet)?;
    require_open_submission(&scene, &delivery)?;
    let requested = RunReport { id:query.run_id, status:RunStatus::Succeeded };
    let run = clean_run(Some(&requested))?.ok_or_else(|| MiniError::invalid("Choose a named run."))?;
    let choices = evidence_grant::report_reference_choices(tx, user, &scene.order, &scene.producing.id, &run.id, now_ms())?;
    Ok(json!({"workOrderId":order,"deliverableId":delivery.id,"runId":run.id,"options":choices}))
}

pub fn preview_submission(tx: &mut dyn Tx, user: &User, order: &str, input: DeliveryDraft) -> MiniResult<Value> {
    let scene = order_scene(tx, user, order)?;
    require_provider(&scene, user)?;
    let (delivery, _) = load(tx, &scene)?.ok_or_else(none_yet)?;
    require_open_submission(&scene, &delivery)?;
    let draft = prepared(input.into())?;
    validate_evidence_references(tx, user, &scene, &draft.artifact, draft.run.as_ref(), now_ms())?;
    let checks = run_checks(&delivery.contract, &draft.artifact);
    let fixture = fixture_reference(tx, order, &draft.artifact)?;
    let mut out = json!({"workOrderId":order,"deliverableId":delivery.id,"contractVersion":delivery.contract.version,
        "baseRevision":delivery.revisions.last().map(|r| r.number),
        "candidateRevision":delivery.revisions.last().map_or(1, |r| r.number + 1),
        "reviewBinding":submit_preview_binding(&delivery, user, &draft),
        "artifactDigest":draft.hash,"artifact":draft.artifact,"run":draft.run,
        "checks":{"passed":checks.iter().all(|c| c.passed),"results":checks},"submitted":false
    });
    if let Some(fixture) = fixture { out["fixtureEvidence"] = fixture; }
    Ok(out)
}

fn valid_submission_binding(binding: &str) -> bool {
    binding.len() == 64 && binding.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub fn submission_receipt(tx: &mut dyn Tx, user: &User, order: &str, binding: &str) -> MiniResult<Value> {
    let scene = order_scene(tx, user, order)?;
    let missing = || MiniError::not_found("Reviewed delivery submission not found.");
    let (d, _) = load(tx, &scene)?.ok_or_else(missing)?;
    if !valid_submission_binding(binding) { return Err(missing()); }
    let receipt = d.revisions.iter().find(|r| r.submitted_by == user.id &&
        r.submission_review_binding.as_deref() == Some(binding)).ok_or_else(missing)?;
    Ok(json!({"workOrderId":order,"deliverableId":d.id,"reviewBinding":binding,
        "revision":receipt.number,"artifactDigest":receipt.hash,"run":receipt.run
    }))
}

pub fn submit_reviewed(tx: &mut dyn Tx, user: &User, order: &str, input: ReviewedDeliveryIn) -> MiniResult<Value> {
    let scene = order_scene(tx, user, order)?;
    require_provider(&scene, user)?;
    let (mut delivery, row) = load(tx, &scene)?.ok_or_else(none_yet)?;
    let mut draft = prepared(input.draft.into())?;
    if !valid_submission_binding(&input.review_binding) {
        return Err(MiniError::invalid("Review this exact delivery before submitting it."));
    }
    if let Some(saved) = delivery.revisions.iter().find(|r| r.submitted_by == user.id &&
        r.submission_review_binding.as_deref() == Some(&input.review_binding)) {
        if saved.hash != draft.hash || saved.run != draft.run {
            return Err(conflict("That preview already belongs to a different submitted report."));
        }
        return Ok(json!({"workOrderId":order,"deliverableId":delivery.id,
            "reviewBinding":input.review_binding,"revision":saved.number,"artifactDigest":saved.hash,"run":saved.run,"repeated":true
        }));
    }
    require_open_submission(&scene, &delivery)?;
    if input.review_binding != submit_preview_binding(&delivery, user, &draft) {
        return Err(conflict("The report, contract or latest review changed. Preview the exact report again."));
    }
    if delivery.revisions.last().is_some_and(|r| r.hash == draft.hash && r.contract_version == delivery.contract.version) {
        return Err(conflict("That artifact already has a revision under this contract. Open its report before submitting again."));
    }
    let now = now_ms();
    validate_evidence_references(tx, user, &scene, &draft.artifact, draft.run.as_ref(), now)?;
    fixture_reference(tx, order, &draft.artifact)?;
    draft.review_binding = Some(input.review_binding.clone());
    persist_submission(tx, user, &scene, &mut delivery, &row, draft, now)?;
    let saved = delivery.revisions.last().expect("persisted revision");
    Ok(json!({"workOrderId":order,"deliverableId":delivery.id,
        "reviewBinding":input.review_binding,"revision":saved.number,"artifactDigest":saved.hash,"run":saved.run,"repeated":false
    }))
}

fn submit(tx: &mut dyn Tx, user: &User, s: Scene, input: StepIn, now: i64) -> MiniResult<Value> {
    let (mut d, row) = load(tx, &s)?.ok_or_else(none_yet)?;
    require_provider(&s, user)?;
    if input.fixture_publication_id.is_some() {
        return Err(MiniError::invalid("Preview this delivery before attaching a checked test result."));
    }
    let draft = prepared(input)?;
    if let Some(last) = d.revisions.last() {
        if last.hash == draft.hash && last.contract_version == d.contract.version {
            if draft.run.is_some() && draft.run != last.run {
                return Err(conflict("This report is already saved with a different run record. Read that revision before submitting again.")
                    .with_detail(json!({"code":"run_report_changed","revision":last.number})));
            }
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
    require_open_submission(&s, &d)?;
    validate_evidence_references(tx, user, &s, &draft.artifact, draft.run.as_ref(), now)?;
    persist_submission(tx, user, &s, &mut d, &row, draft, now)?;
    answer(tx, user, &s, &d, row.created_at, now, false)
}

fn persist_submission(
    tx: &mut dyn Tx, user: &User, s: &Scene, d: &mut Deliverable, row: &DeliverableRow,
    draft: PreparedSubmission, now: i64,
) -> MiniResult<()> {
    let PreparedSubmission { artifact, run, hash, review_binding } = draft;
    let number = d.revisions.last().map_or(1, |r| r.number + 1);
    let checks = run_checks(&d.contract, &artifact);
    d.revisions.push(Revision {
        number,
        hash,
        artifact,
        submitted_by: user.id.clone(),
        submitted_at: now,
        run,
        submission_review_binding: review_binding,
        contract_version: d.contract.version,
        checks,
        verdict: None,
    });
    d.state = State::Submitted;
    d.note(now, user, "submit", Some(format!("Revision {number}")));
    save(tx, &s.order.org_id, d, row.created_at, now)?;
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
    Ok(())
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
        // Recheck the original terms in the same transaction as acceptance. A withdrawn
        // source cannot be made durable by a review opened before the withdrawal.
        validate_evidence_references(tx, user, &s, &last.artifact, last.run.as_ref(), now)?;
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
