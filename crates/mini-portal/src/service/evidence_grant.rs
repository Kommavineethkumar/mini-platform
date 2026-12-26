//! Evidence grants (Prompt 54): one team lends another a piece of evidence for one Agent run on one work order.
//!
//! The person who shared a snapshot picks some of its lines. Those lines are copied and redacted at that moment, so
//! what the borrowing team reads is exactly what the lender previewed, whatever happens to the snapshot's text
//! afterwards. The copy is lent to the other team of a work order, for one named run, until an expiry.
//!
//! Nothing here widens anyone's reach: the borrowing team does not join the lender's workspace, cannot open the
//! snapshot, and sees only the grant's description until a read is allowed. Every read is decided again from what
//! is true at that moment - the reader still works in the borrowing team, names the run the grant was made for,
//! the grant is neither revoked nor expired, the work order is still open, the snapshot is still shared, and the
//! lender still works in the team that lent it. A run that was queued while all of that held gets nothing if any
//! of it has stopped holding by the time it starts.
//!
//! What a grant cannot do is said in every answer rather than left to be assumed: revoking stops future reads, it
//! does not take back a read that already happened, and the Portal cannot follow what a run derives from the
//! excerpt. `shareBack` is the lender's stated term for that, handed to the model with the text.

use super::work_orders::{in_ws, leads, person, team, workspace};
use super::{audit, conflict, hash_token, snapshots};
use crate::model::*;
use crate::perm::Perm;
use crate::redact;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const MAX_EXCERPT_BYTES: usize = 64 * 1024;
pub const MAX_GRANTS_PER_ORDER: usize = 50;
const MAX_RUN_CHARS: usize = 120;
const MAX_NOTE_CHARS: usize = 500;
/// How many of the latest reads a grant lists; the count and the first read are kept for all of them.
const MAX_READS: usize = 50;
const MIN_WINDOW_MS: i64 = 60 * 1000;
const DEFAULT_WINDOW_MS: i64 = 24 * 3600 * 1000;
const MAX_WINDOW_MS: i64 = 30 * 24 * 3600 * 1000;

/// What is stored. An expired grant is still `Active`: expiry is read off the clock, never written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum State {
    Active,
    Revoked,
}

impl State {
    fn as_str(self) -> &'static str {
        match self {
            State::Active => "active",
            State::Revoked => "revoked",
        }
    }
}

/// Whether a grant can be read right now, and if not, the first reason why.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Status {
    Active,
    Revoked,
    Expired,
    /// The work order was declined, withdrawn or delivered.
    Closed,
    /// The snapshot the excerpt came from was revoked or has expired.
    SourceGone,
    /// The lender no longer works in the team that lent it.
    Lapsed,
}

impl Status {
    fn as_str(self) -> &'static str {
        match self {
            Status::Active => "active",
            Status::Revoked => "revoked",
            Status::Expired => "expired",
            Status::Closed => "closed",
            Status::SourceGone => "source_gone",
            Status::Lapsed => "lapsed",
        }
    }

    fn refusal(self) -> &'static str {
        match self {
            Status::Active => "This evidence can be read.",
            Status::Revoked => "This evidence was revoked; it can no longer be read.",
            Status::Expired => "This evidence grant has expired; it can no longer be read.",
            Status::Closed => "The work order this evidence was lent for is closed; it can no longer be read.",
            Status::SourceGone => "The snapshot this evidence came from is no longer shared; it can no longer be read.",
            Status::Lapsed => "The person who lent this evidence no longer works in the team that lent it; it can no longer be read.",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    snapshot_id: String,
    title: String,
    kind: String,
    from_line: usize,
    to_line: usize,
    /// How many lines the snapshot had when the excerpt was taken.
    lines: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Redaction {
    kind: String,
    /// 1-based line of the snapshot.
    line: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Reading {
    at: i64,
    by: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Revocation {
    at: i64,
    by: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Grant {
    /// Empty for a preview, which is never stored.
    id: String,
    work_order_id: String,
    source: Source,
    /// The frozen, redacted text: what every allowed read returns.
    excerpt: String,
    hash: String,
    redactions: Vec<Redaction>,
    lender_workspace_id: String,
    borrower_workspace_id: String,
    run_id: String,
    share_back: bool,
    expires_at: i64,
    granted_by: String,
    granted_at: i64,
    state: State,
    #[serde(default)]
    revoked: Option<Revocation>,
    #[serde(default)]
    read_count: u64,
    #[serde(default)]
    first_read_at: Option<i64>,
    /// The latest `MAX_READS` reads, oldest first.
    #[serde(default)]
    reads: Vec<Reading>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrantIn {
    /// A snapshot the caller shared.
    pub snapshot_id: String,
    /// The one run that may read the excerpt.
    pub run_id: String,
    /// The workspace that borrows it. Only needed by someone who works in both of the order's teams.
    #[serde(default)]
    pub to: Option<String>,
    /// First and last line to lend, 1-based and inclusive. Left out: the whole snapshot.
    #[serde(default)]
    pub from_line: Option<usize>,
    #[serde(default)]
    pub to_line: Option<usize>,
    /// Epoch ms after which nothing can be read. A day from now when left out.
    #[serde(default)]
    pub expires_at: Option<i64>,
    /// May what the run derives from the excerpt be shared back on the work order? No, unless said.
    #[serde(default)]
    pub share_back: Option<bool>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadIn {
    pub run_id: String,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RevokeIn {
    #[serde(default)]
    pub reason: Option<String>,
}

/// A grant's order and two teams, and what the caller is to each of them.
struct Parties {
    order: WorkOrderRow,
    lender: Workspace,
    borrower: Workspace,
    sees_lender: bool,
    sees_borrower: bool,
    writes_borrower: bool,
    leads_lender: bool,
}

impl Parties {
    fn of(tx: &mut Tx<'_>, user: &User, order: WorkOrderRow, lender_id: &str, borrower_id: &str) -> MiniResult<Self> {
        let lender = workspace(tx, lender_id)?;
        let borrower = workspace(tx, borrower_id)?;
        Ok(Self {
            sees_lender: in_ws(tx, user, Perm::ViewWorkspace, &lender.id)?,
            sees_borrower: in_ws(tx, user, Perm::ViewWorkspace, &borrower.id)?,
            writes_borrower: in_ws(tx, user, Perm::WriteTasks, &borrower.id)?,
            leads_lender: leads(tx, user, &lender)?,
            order,
            lender,
            borrower,
        })
    }

    fn side(&self) -> &'static str {
        match (self.sees_lender, self.sees_borrower) {
            (true, true) => "both",
            (true, false) => "lender",
            _ => "borrower",
        }
    }
}

/// Evidence is lent for work that is still to be done: an order that is waiting on a decision or accepted.
fn workable(status: WorkOrderStatus) -> bool {
    status.is_open() || status == WorkOrderStatus::Accepted
}

/// The order, for someone who can see either of its teams. Anyone else is told it does not exist.
fn order_for(tx: &mut Tx<'_>, user: &User, work_order_id: &str) -> MiniResult<WorkOrderRow> {
    let gone = || MiniError::not_found("Work order not found.");
    let order = tx.work_order_by_id(work_order_id)?.ok_or_else(gone)?;
    let sees = in_ws(tx, user, Perm::ViewWorkspace, &order.from_workspace_id)? || in_ws(tx, user, Perm::ViewWorkspace, &order.to_workspace_id)?;
    if sees {
        Ok(order)
    } else {
        Err(gone())
    }
}

fn decode(row: &EvidenceGrantRow) -> MiniResult<Grant> {
    serde_json::from_str(&row.body).map_err(|e| MiniError::internal(format!("evidence grant {} is unreadable: {e}", row.id)))
}

fn save(tx: &mut Tx<'_>, org_id: &str, g: &Grant, now: i64) -> MiniResult<()> {
    let body = serde_json::to_string(g).map_err(|e| MiniError::internal(e.to_string()))?;
    tx.put_evidence_grant(&EvidenceGrantRow {
        org_id: org_id.into(),
        id: g.id.clone(),
        work_order_id: g.work_order_id.clone(),
        state: g.state.as_str().into(),
        body,
        created_at: g.granted_at,
        updated_at: now,
    })
}

fn load(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<(Grant, EvidenceGrantRow, Parties)> {
    let gone = || MiniError::not_found("Evidence grant not found.");
    let row = tx.evidence_grant(id)?.ok_or_else(gone)?;
    let g = decode(&row)?;
    let order = tx.work_order_by_id(&row.work_order_id)?.ok_or_else(gone)?;
    let p = Parties::of(tx, user, order, &g.lender_workspace_id, &g.borrower_workspace_id)?;
    if !p.sees_lender && !p.sees_borrower {
        return Err(gone());
    }
    Ok((g, row, p))
}

fn run_id(raw: &str) -> MiniResult<String> {
    let t = raw.trim();
    if t.is_empty() || t.chars().count() > MAX_RUN_CHARS || t.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(MiniError::invalid(format!("runId must be 1-{MAX_RUN_CHARS} characters with no spaces.")));
    }
    if !redact::scan(t).is_empty() {
        return Err(MiniError::invalid("runId looks like it contains a secret. Remove it and send again."));
    }
    Ok(t.to_string())
}

/// Which of the order's teams lends and which borrows: `(lender, borrower)` workspace ids. The lender is a team
/// the caller works in; the borrower is the other one.
fn direction(tx: &mut Tx<'_>, user: &User, order: &WorkOrderRow, to: Option<&str>) -> MiniResult<(String, String)> {
    let (a, b) = (&order.from_workspace_id, &order.to_workspace_id);
    let outsider = || MiniError::forbidden("Only someone working in one of the work order's two teams can lend evidence on it.");
    let (lender, borrower) = match to.map(str::trim).filter(|t| !t.is_empty()) {
        Some(t) if t == a => (b, a),
        Some(t) if t == b => (a, b),
        Some(_) => return Err(MiniError::invalid("to must be one of the work order's two teams.")),
        None => match (in_ws(tx, user, Perm::WriteTasks, a)?, in_ws(tx, user, Perm::WriteTasks, b)?) {
            (true, false) => (a, b),
            (false, true) => (b, a),
            (true, true) => return Err(MiniError::invalid("You work in both teams. Say which one borrows the evidence with to.")),
            (false, false) => return Err(outsider()),
        },
    };
    if !in_ws(tx, user, Perm::WriteTasks, lender)? {
        return Err(outsider());
    }
    Ok((lender.clone(), borrower.clone()))
}

/// The snapshot to lend from: one the caller shared, still live, and not tied to some other workspace.
fn source(tx: &mut Tx<'_>, user: &User, order: &WorkOrderRow, lender_id: &str, snapshot_id: &str, now: i64) -> MiniResult<SnapshotRow> {
    let snap = tx
        .snapshot_by_id(snapshot_id.trim())?
        .filter(|s| s.org_id == order.org_id && s.created_by == user.id)
        .ok_or_else(|| MiniError::not_found("Snapshot not found among the ones you shared."))?;
    if !snapshots::live(&snap, now) {
        return Err(conflict("That snapshot has expired or was revoked; there is nothing left to lend from it."));
    }
    if snap.workspace_id.as_deref().is_some_and(|w| w != lender_id) {
        return Err(MiniError::invalid("That snapshot belongs to another workspace. Lend it from the team it belongs to."));
    }
    Ok(snap)
}

struct Excerpt {
    text: String,
    redactions: Vec<Redaction>,
    from_line: usize,
    to_line: usize,
    lines: usize,
}

/// Lines `from..=to` of `content`, with anything that looks like a secret replaced. The whole text is scanned, not
/// only the chosen lines, so a key that starts above the excerpt is still caught where it runs into it.
fn excerpt(content: &str, from: Option<usize>, to: Option<usize>) -> MiniResult<Excerpt> {
    let mut spans: Vec<(usize, usize)> = Vec::new();
    let mut at = 0;
    for line in content.split_inclusive('\n') {
        spans.push((at, at + line.len()));
        at += line.len();
    }
    let lines = spans.len();
    let (from_line, to_line) = (from.unwrap_or(1), to.unwrap_or(lines));
    if from_line == 0 || from_line > to_line || to_line > lines {
        return Err(MiniError::invalid(format!("fromLine and toLine must be within 1-{lines}, first then last.")));
    }
    let start = spans[from_line - 1].0;
    let end = start + content[start..spans[to_line - 1].1].trim_end_matches(['\n', '\r']).len();
    let raw = &content[start..end];
    if raw.trim().is_empty() {
        return Err(MiniError::invalid("Those lines are empty."));
    }
    let hits: Vec<redact::Finding> = redact::scan(content)
        .into_iter()
        .filter(|f| f.end > start && f.start < end)
        .map(|f| redact::Finding { kind: f.kind, line: f.line.max(from_line), start: f.start.max(start) - start, end: f.end.min(end) - start })
        .collect();
    let text = redact::redact(raw, &hits);
    if text.len() > MAX_EXCERPT_BYTES {
        return Err(MiniError::invalid(format!("An excerpt is limited to {} KB. Lend fewer lines.", MAX_EXCERPT_BYTES / 1024)));
    }
    let redactions = hits.iter().map(|f| Redaction { kind: f.kind.to_string(), line: f.line }).collect();
    Ok(Excerpt { text, redactions, from_line, to_line, lines })
}

/// When the grant stops. Never later than its snapshot does, than the org's snapshot retention allows for
/// something shared now, or than 30 days.
fn expiry(tx: &mut Tx<'_>, snap: &SnapshotRow, raw: Option<i64>, now: i64) -> MiniResult<i64> {
    let retention = snapshots::Retention::of(tx, &snap.org_id, now)?;
    let latest = [Some(snap.expires_at), retention.max_expiry, Some(now + MAX_WINDOW_MS)].into_iter().flatten().min().unwrap_or(now + MAX_WINDOW_MS);
    match raw {
        None => Ok((now + DEFAULT_WINDOW_MS).min(latest)),
        Some(at) if at < now + MIN_WINDOW_MS => Err(MiniError::invalid("expiresAt must be at least one minute from now.")),
        Some(at) if at > latest => Err(MiniError::invalid(
            "expiresAt is later than this evidence may be lent for: at most 30 days, and no longer than its snapshot or the organisation's snapshot retention allow.",
        )
        .with_detail(json!({"latest": latest}))),
        Some(at) => Ok(at),
    }
}

/// Everything a grant would be, checked, without storing it. A preview and a real grant are built by this one
/// function, so the lender is shown exactly what would be lent.
fn draft(tx: &mut Tx<'_>, user: &User, work_order_id: &str, input: GrantIn, now: i64) -> MiniResult<(Grant, Parties)> {
    let order = order_for(tx, user, work_order_id)?;
    if !workable(order.status) {
        return Err(conflict(format!("This work order is {}; evidence can only be lent while its work is still open.", order.status.as_str())));
    }
    let (lender_id, borrower_id) = direction(tx, user, &order, input.to.as_deref())?;
    let run_id = run_id(&input.run_id)?;
    let snap = source(tx, user, &order, &lender_id, &input.snapshot_id, now)?;
    let x = excerpt(&snap.content, input.from_line, input.to_line)?;
    let expires_at = expiry(tx, &snap, input.expires_at, now)?;
    let g = Grant {
        id: String::new(),
        work_order_id: order.id.clone(),
        source: Source { snapshot_id: snap.id, title: snap.title, kind: snap.kind, from_line: x.from_line, to_line: x.to_line, lines: x.lines },
        hash: hash_token(&x.text),
        excerpt: x.text,
        redactions: x.redactions,
        lender_workspace_id: lender_id.clone(),
        borrower_workspace_id: borrower_id.clone(),
        run_id,
        share_back: input.share_back.unwrap_or(false),
        expires_at,
        granted_by: user.id.clone(),
        granted_at: now,
        state: State::Active,
        revoked: None,
        read_count: 0,
        first_read_at: None,
        reads: Vec::new(),
    };
    let p = Parties::of(tx, user, order, &lender_id, &borrower_id)?;
    Ok((g, p))
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum SourceState {
    Shared,
    Revoked,
    Expired,
    Unavailable,
}

fn source_state(tx: &mut Tx<'_>, g: &Grant, now: i64) -> MiniResult<SourceState> {
    Ok(match tx.snapshot_lifecycle_dates(&g.source.snapshot_id)? {
        Some((_, Some(_))) => SourceState::Revoked,
        Some((expires, None)) if expires <= now => SourceState::Expired,
        Some(_) => SourceState::Shared,
        None => SourceState::Unavailable,
    })
}

fn status(tx: &mut Tx<'_>, p: &Parties, g: &Grant, now: i64, source: SourceState) -> MiniResult<Status> {
    if g.state == State::Revoked {
        return Ok(Status::Revoked);
    }
    if now >= g.expires_at {
        return Ok(Status::Expired);
    }
    if !workable(p.order.status) {
        return Ok(Status::Closed);
    }
    if source != SourceState::Shared {
        return Ok(Status::SourceGone);
    }
    let lender_still_there = match tx.user_by_id(&g.granted_by)? {
        Some(lender) => in_ws(tx, &lender, Perm::WriteTasks, &p.lender.id)?,
        None => false,
    };
    Ok(if lender_still_there { Status::Active } else { Status::Lapsed })
}

/// The exact text handed to the run's model: the excerpt, framed with where it came from and what it is for.
fn model_context(g: &Grant, lender: &str) -> String {
    let share = if g.share_back {
        "What you derive from it may be shared back on the work order."
    } else {
        "Do not repeat it, or anything derived from it, outside your answer to this run."
    };
    format!(
        "[Evidence lent by {lender} for work order {}, run {}: lines {}-{} of \"{}\". Use it only to answer this work order. {share}]\n{}\n[End of lent evidence]",
        g.work_order_id, g.run_id, g.source.from_line, g.source.to_line, g.source.title, g.excerpt,
    )
}

fn recall(g: &Grant) -> Value {
    let note = match g.read_count {
        0 => "Nothing has been read yet. Revoking this, or letting it expire, stops every future read.".to_string(),
        n => format!(
            "Read {n} time(s) by the borrowing team. Revoking stops future reads; it cannot take back what was already read, or anything a run derived from it."
        ),
    };
    json!({"possible": g.read_count == 0, "note": note})
}

fn retention_view(stored: bool, source: SourceState, status: Status) -> Value {
    json!({
        "sourceState": source,
        "excerptRead": if status == Status::Active { "grant_scoped" } else { "unavailable" },
        "grantRecordRetained": stored,
        "priorReadsCanBeRecalled": false,
        "derivedCopiesTracked": false
    })
}

fn view(tx: &mut Tx<'_>, user: &User, p: &Parties, g: &Grant, updated_at: i64, now: i64) -> MiniResult<Value> {
    let stored = !g.id.is_empty();
    let source = source_state(tx, g, now)?;
    let status = status(tx, p, g, now, source)?;
    let owner = g.granted_by == user.id;
    let mut recent = Vec::with_capacity(g.reads.len());
    for r in &g.reads {
        recent.push(json!({"at": r.at, "by": person(tx, &r.by)?}));
    }
    let revoked = match &g.revoked {
        Some(r) => json!({"at": r.at, "by": person(tx, &r.by)?, "reason": r.reason}),
        None => Value::Null,
    };
    // An inactive grant is a lifecycle record, not a way to reopen its old excerpt. Active
    // borrowers must use the checked, audited read; only the original lender gets this preview.
    let evidence = if owner && status == Status::Active {
        json!({"content": g.excerpt, "modelContext": model_context(g, &p.lender.name)})
    } else {
        Value::Null
    };
    Ok(json!({
        "id": if stored { json!(g.id) } else { Value::Null },
        "workOrderId": g.work_order_id,
        "status": status.as_str(),
        "side": p.side(),
        "from": team(tx, &p.lender.id)?,
        "to": team(tx, &p.borrower.id)?,
        "runId": g.run_id,
        "source": g.source,
        "bytes": g.excerpt.len(),
        "hash": g.hash,
        "redactions": g.redactions,
        "shareBack": g.share_back,
        "expiresAt": g.expires_at,
        "grantedBy": person(tx, &g.granted_by)?,
        "grantedAt": g.granted_at,
        "updatedAt": updated_at,
        "revoked": revoked,
        "reads": {"count": g.read_count, "firstAt": g.first_read_at, "recent": recent},
        "recall": recall(g),
        "retention": retention_view(stored, source, status),
        // What the Portal checks on every read, and what it has no way to check.
        "enforced": {"reader": true, "run": true, "expiry": true, "revocation": true, "recallAfterRead": false, "derivedOutput": false},
        "evidence": evidence,
        "path": if stored { json!(format!("/portal/v1/evidence-grants/{}/read", g.id)) } else { Value::Null },
        "can": {
            "read": stored && status == Status::Active && p.writes_borrower,
            "revoke": stored && g.state == State::Active && (owner || p.leads_lender),
        },
    }))
}

/// Add lifecycle metadata only. Reading the timeline does not read an excerpt or increase its use count.
pub(super) fn append_timeline(
    tx: &mut Tx<'_>, user: &User, work_order_id: &str, events: &mut Vec<super::work_orders::timeline::Event>,
) -> MiniResult<usize> {
    use super::work_orders::timeline::{Event, Source};
    let order = order_for(tx, user, work_order_id)?;
    let mut retained = 0;
    for row in tx.evidence_grants_for_work_order(&order.id)? {
        let grant = decode(&row)?;
        let party = Parties::of(tx, user, order.clone(), &grant.lender_workspace_id, &grant.borrower_workspace_id)?;
        if !party.sees_lender && !party.sees_borrower { continue; }
        retained += 1;
        let mut record = |at, step, actor, phase| events.push(Event {
            at, source: Source::EvidenceGrant, record: grant.id.clone(), actor, step,
            sequence: 0, revision: None, phase, certainty: "recorded", state: None,
        });
        record(grant.granted_at, "evidence_granted", Some(grant.granted_by.clone()), 0);
        if let Some(at) = grant.first_read_at {
            // If a grant's older reads were trimmed, don't attribute the first read to a later reader.
            let actor = (grant.read_count == grant.reads.len() as u64)
                .then(|| grant.reads.first().filter(|reading| reading.at == at).map(|reading| reading.by.clone())).flatten();
            record(at, "first_evidence_read", actor, 1);
        }
        if let Some(revocation) = grant.revoked {
            record(revocation.at, "evidence_revoked", Some(revocation.by), 2);
        }
    }
    Ok(retained)
}

/// `GET /work-orders/{id}/evidence-grants` - every grant made on the order, newest first.
pub fn list(tx: &mut Tx<'_>, user: &User, work_order_id: &str) -> MiniResult<Value> {
    let order = order_for(tx, user, work_order_id)?;
    let now = now_ms();
    let mut out = Vec::new();
    for row in tx.evidence_grants_for_work_order(&order.id)? {
        let g = decode(&row)?;
        let p = Parties::of(tx, user, order.clone(), &g.lender_workspace_id, &g.borrower_workspace_id)?;
        out.push(view(tx, user, &p, &g, row.updated_at, now)?);
    }
    Ok(json!({"grants": out}))
}

fn report_reference_terms(g: &Grant, order: &str, borrower: &str, run: &str) -> bool {
    g.work_order_id == order && g.borrower_workspace_id == borrower && g.run_id == run && g.share_back && g.read_count > 0
}

pub(super) fn report_reference_choices(
    tx: &mut Tx<'_>, user: &User, order: &WorkOrderRow, borrower: &str, run: &str, now: i64,
) -> MiniResult<Vec<Value>> {
    let mut choices = Vec::new();
    for row in tx.evidence_grants_for_work_order(&order.id)? {
        let g = decode(&row)?;
        if !report_reference_terms(&g, &order.id, borrower, run) { continue; }
        let parties = Parties::of(tx, user, order.clone(), &g.lender_workspace_id, &g.borrower_workspace_id)?;
        if !parties.writes_borrower { continue; }
        let source = source_state(tx, &g, now)?;
        if status(tx, &parties, &g, now, source)? == Status::Active {
            choices.push(json!({"id":g.id,"sourceTitle":g.source.title,"expiresAt":g.expires_at}));
        }
    }
    Ok(choices)
}

/// Recording a reference cannot open the grant or extend its term. It is a declared report
/// reference for a grant that actually has a prior checked read, not proof the model used it.
pub(super) fn validate_report_reference(
    tx: &mut Tx<'_>, user: &User, order: &str, borrower: &str, id: &str, run: &str, now: i64,
) -> MiniResult<()> {
    let unavailable = || conflict("A cited grant is no longer available for this report. Review the evidence references and submit again.");
    let (g, _, parties) = match load(tx, user, id) {
        Ok(grant) => grant,
        Err(error) if error.code == mini_contract::ErrorCode::NotFound => return Err(unavailable()),
        Err(error) => return Err(error),
    };
    if !report_reference_terms(&g, order, borrower, run) {
        return Err(unavailable());
    }
    let source = source_state(tx, &g, now)?;
    if status(tx, &parties, &g, now, source)? != Status::Active {
        return Err(unavailable());
    }
    Ok(())
}

/// Live access status for only the grant IDs already stored with a selected report.
pub(super) fn report_reference_status(
    tx: &mut Tx<'_>, user: &User, order: &str, ids: &[String], now: i64,
) -> MiniResult<Vec<Value>> {
    ids.iter().map(|id| {
        let absent = || json!({"id":id,"sourceState":"unavailable","excerptRead":"unavailable","recordedReads":null});
        let (grant, _, parties) = match load(tx, user, id) {
            Ok(row) => row,
            Err(error) if error.code == mini_contract::ErrorCode::NotFound => return Ok(absent()),
            Err(error) => return Err(error),
        };
        if grant.work_order_id != order { return Ok(absent()); }
        let source = source_state(tx, &grant, now)?;
        let active = status(tx, &parties, &grant, now, source)? == Status::Active;
        Ok(json!({
            "id":id,"sourceState":source,"excerptRead":if active { "grant_scoped" } else { "unavailable" },
            "recordedReads":grant.read_count
        }))
    }).collect()
}

/// Metadata-only view of a work order's evidence, including active grants without their excerpts.
pub fn lifecycle(tx: &mut Tx<'_>, user: &User, work_order_id: &str) -> MiniResult<Value> {
    let order = order_for(tx, user, work_order_id)?;
    let now = now_ms();
    let accepted = if order.status == WorkOrderStatus::Delivered {
        super::deliverable::accepted_evidence_references(tx, &order.id)?
    } else { None };
    let mut rows = Vec::new();
    for row in tx.evidence_grants_for_work_order(&order.id)? {
        let g = decode(&row)?;
        let parties = Parties::of(tx, user, order.clone(), &g.lender_workspace_id, &g.borrower_workspace_id)?;
        if !parties.sees_lender && !parties.sees_borrower { continue; }
        let source = source_state(tx, &g, now)?;
        let status = status(tx, &parties, &g, now, source)?;
        let mut summary = json!({
            "id":g.id, "sourceTitle":g.source.title, "status":status.as_str(), "expiresAt":g.expires_at,
            "recordedReads":g.read_count, "retention":retention_view(true, source, status)
        });
        if let Some(report) = accepted.as_ref().filter(|r| r.grant_ids.contains(&g.id)) {
            summary["retainedReport"] = json!({
                "deliverableId":report.id,"revision":report.revision,"relationship":"declared_and_accepted"
            });
        }
        rows.push(summary);
    }
    Ok(json!({"workOrderId":order.id,"grants":rows,"supportsRetainedReportReferences":true}))
}

/// `GET /evidence-grants/{id}`
pub fn get(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    get_at(tx, user, id, now_ms())
}

pub fn get_at(tx: &mut Tx<'_>, user: &User, id: &str, now: i64) -> MiniResult<Value> {
    let (g, row, p) = load(tx, user, id)?;
    Ok(json!({"grant": view(tx, user, &p, &g, row.updated_at, now)?}))
}

/// `POST /work-orders/{id}/evidence-grants/preview` - what a grant would hand over, without making one.
pub fn preview(tx: &mut Tx<'_>, user: &User, work_order_id: &str, input: GrantIn) -> MiniResult<Value> {
    preview_at(tx, user, work_order_id, input, now_ms())
}

pub fn preview_at(tx: &mut Tx<'_>, user: &User, work_order_id: &str, input: GrantIn, now: i64) -> MiniResult<Value> {
    let (g, p) = draft(tx, user, work_order_id, input, now)?;
    Ok(json!({"preview": view(tx, user, &p, &g, now, now)?}))
}

/// `POST /work-orders/{id}/evidence-grants` - lend the excerpt to the other team's named run.
pub fn create(tx: &mut Tx<'_>, user: &User, work_order_id: &str, input: GrantIn) -> MiniResult<Value> {
    create_at(tx, user, work_order_id, input, now_ms())
}

pub fn create_at(tx: &mut Tx<'_>, user: &User, work_order_id: &str, input: GrantIn, now: i64) -> MiniResult<Value> {
    let (mut g, p) = draft(tx, user, work_order_id, input, now)?;
    if tx.evidence_grants_for_work_order(&g.work_order_id)?.len() >= MAX_GRANTS_PER_ORDER {
        return Err(conflict(format!("A work order can carry at most {MAX_GRANTS_PER_ORDER} evidence grants.")));
    }
    g.id = new_id("eg");
    save(tx, &p.order.org_id, &g, now)?;
    audit(
        tx,
        Some(&p.order.org_id),
        Some(user),
        "evidence_grant.create",
        "evidence_grant",
        &g.id,
        json!({
            "workOrderId": g.work_order_id, "from": g.lender_workspace_id, "to": g.borrower_workspace_id, "runId": g.run_id,
            "snapshotId": g.source.snapshot_id, "fromLine": g.source.from_line, "toLine": g.source.to_line,
            "bytes": g.excerpt.len(), "hash": g.hash, "redactions": g.redactions.len(), "expiresAt": g.expires_at, "shareBack": g.share_back,
        }),
    )?;
    Ok(json!({"grant": view(tx, user, &p, &g, now, now)?}))
}

/// `POST /evidence-grants/{id}/read` - the excerpt, for the run it was lent to.
pub fn read(tx: &mut Tx<'_>, user: &User, id: &str, input: ReadIn) -> MiniResult<Value> {
    read_at(tx, user, id, input, now_ms())
}

pub fn read_at(tx: &mut Tx<'_>, user: &User, id: &str, input: ReadIn, now: i64) -> MiniResult<Value> {
    let (mut g, _, p) = load(tx, user, id)?;
    if !p.writes_borrower {
        return Err(MiniError::forbidden(format!("Only someone working in {} can read this evidence, for the run it was lent to.", p.borrower.name)));
    }
    if input.run_id.trim() != g.run_id {
        return Err(MiniError::forbidden("This evidence was lent to a different run."));
    }
    let source = source_state(tx, &g, now)?;
    let status = status(tx, &p, &g, now, source)?;
    if status != Status::Active {
        return Err(conflict(status.refusal()).with_detail(json!({"status": status.as_str()})));
    }
    g.read_count += 1;
    g.first_read_at.get_or_insert(now);
    g.reads.push(Reading { at: now, by: user.id.clone() });
    if g.reads.len() > MAX_READS {
        let extra = g.reads.len() - MAX_READS;
        g.reads.drain(..extra);
    }
    save(tx, &p.order.org_id, &g, now)?;
    audit(
        tx,
        Some(&p.order.org_id),
        Some(user),
        "evidence_grant.read",
        "evidence_grant",
        &g.id,
        json!({"workOrderId": g.work_order_id, "runId": g.run_id, "hash": g.hash, "count": g.read_count}),
    )?;
    Ok(json!({
        "grant": view(tx, user, &p, &g, now, now)?,
        "evidence": {
            "title": g.source.title, "kind": g.source.kind, "fromLine": g.source.from_line, "toLine": g.source.to_line,
            "content": g.excerpt, "hash": g.hash, "redactions": g.redactions.len(),
        },
        "modelContext": model_context(&g, &p.lender.name),
        "terms": {"runId": g.run_id, "expiresAt": g.expires_at, "shareBack": g.share_back},
    }))
}

/// `POST /evidence-grants/{id}/revoke` - stop every future read. Asking again changes nothing.
pub fn revoke(tx: &mut Tx<'_>, user: &User, id: &str, input: RevokeIn) -> MiniResult<Value> {
    revoke_at(tx, user, id, input, now_ms())
}

pub fn revoke_at(tx: &mut Tx<'_>, user: &User, id: &str, input: RevokeIn, now: i64) -> MiniResult<Value> {
    let (mut g, row, p) = load(tx, user, id)?;
    if g.granted_by != user.id && !p.leads_lender {
        return Err(MiniError::forbidden(format!("Only the person who lent this evidence or a lead of {} can revoke it.", p.lender.name)));
    }
    if g.state == State::Revoked {
        return Ok(json!({"grant": view(tx, user, &p, &g, row.updated_at, now)?, "repeated": true}));
    }
    let reason = match input.reason.as_deref().map(str::trim).filter(|r| !r.is_empty()) {
        Some(r) if r.chars().count() > MAX_NOTE_CHARS => return Err(MiniError::invalid(format!("reason must be at most {MAX_NOTE_CHARS} characters."))),
        Some(r) if !redact::scan(r).is_empty() => return Err(MiniError::invalid("reason looks like it contains a secret. Remove it and send again.")),
        r => r.map(str::to_string),
    };
    g.state = State::Revoked;
    g.revoked = Some(Revocation { at: now, by: user.id.clone(), reason: reason.clone() });
    save(tx, &p.order.org_id, &g, now)?;
    audit(
        tx,
        Some(&p.order.org_id),
        Some(user),
        "evidence_grant.revoke",
        "evidence_grant",
        &g.id,
        json!({"workOrderId": g.work_order_id, "runId": g.run_id, "reads": g.read_count, "reason": reason}),
    )?;
    Ok(json!({"grant": view(tx, user, &p, &g, now, now)?, "repeated": false}))
}
