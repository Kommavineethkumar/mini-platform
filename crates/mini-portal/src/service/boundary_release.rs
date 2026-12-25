//! Boundary releases (Prompt 52): one action that crosses from one team to another, parked until each team has
//! authorised its own half of it.
//!
//! The action is publishing a report into another team's project. The producing team (the one that took a work
//! order) wrote it; the consuming team (the one that asked) receives it. A lead of the producing team approves
//! what leaves, a lead of the consuming team approves what enters, and neither approval stands in for the other.
//!
//! Both approvals are given against one **binding**: a digest of the action, the report's text, the destination
//! project and the expiry. Change any of them and the digest changes, so approvals of the earlier terms are still
//! on record but no longer count. Every approval and the final publish must quote the binding the caller was
//! looking at, which is what stops a click made against yesterday's terms from acting on today's.
//!
//! Nothing here trusts what was true earlier. Publishing checks again that both approvers still lead their teams,
//! that the order is still live, that the destination is still an open project of the consuming team and that the
//! expiry has not passed. A release is published at most once; either team's lead can stop it for good.

use super::work_orders::{in_ws, leads, person, team, workspace};
use super::{audit, conflict, hash_token, snapshots};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The one action a release can carry today. It is part of the binding, so a second action could never reuse
/// approvals given for this one.
pub const ACTION: &str = "publish_report";

const MAX_TITLE_CHARS: usize = 200;
const MAX_NOTE_CHARS: usize = 500;
const MAX_EVENTS: usize = 200;
const MIN_WINDOW_MS: i64 = 60 * 1000;
const DEFAULT_WINDOW_MS: i64 = 24 * 3600 * 1000;
const MAX_WINDOW_MS: i64 = 30 * 24 * 3600 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Side {
    Producing,
    Consuming,
}

impl Side {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Side::Producing => "producing",
            Side::Consuming => "consuming",
        }
    }

    pub(super) fn other(self) -> Side {
        match self {
            Side::Producing => Side::Consuming,
            Side::Consuming => Side::Producing,
        }
    }
}

/// What is stored. An expired release is still `Parked`: expiry is read off the clock, never written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum State {
    Parked,
    Published,
    Stopped,
}

impl State {
    fn as_str(self) -> &'static str {
        match self {
            State::Parked => "parked",
            State::Published => "published",
            State::Stopped => "stopped",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Approval {
    by: String,
    at: i64,
    /// The terms this person approved. It counts only while it equals the release's current binding.
    binding: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Stop {
    side: Side,
    by: String,
    at: i64,
    reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Published {
    snapshot_id: String,
    by: String,
    at: i64,
    binding: String,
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
struct Release {
    id: String,
    work_order_id: String,
    title: String,
    content: String,
    /// Counts versions of the report's text, from 1.
    revision: u32,
    destination_project_id: Option<String>,
    expires_at: i64,
    /// One person may not hold both teams' approvals. Only an org admin can propose a release without it.
    separation: bool,
    proposed_by: String,
    state: State,
    producing: Option<Approval>,
    consuming: Option<Approval>,
    stopped: Option<Stop>,
    published: Option<Published>,
    #[serde(default)]
    events_omitted: usize,
    events: Vec<Event>,
}

impl Release {
    fn report_hash(&self) -> String {
        hash_token(&json!([self.title, self.content]).to_string())
    }

    /// The terms both teams decide on. The release's own id is part of it, so an approval cannot be carried to
    /// another release with the same text.
    fn binding(&self) -> String {
        hash_token(&json!([ACTION, self.id, self.report_hash(), self.destination_project_id, self.expires_at]).to_string())
    }

    fn approval(&self, side: Side) -> Option<&Approval> {
        match side {
            Side::Producing => self.producing.as_ref(),
            Side::Consuming => self.consuming.as_ref(),
        }
    }

    fn approval_mut(&mut self, side: Side) -> &mut Option<Approval> {
        match side {
            Side::Producing => &mut self.producing,
            Side::Consuming => &mut self.consuming,
        }
    }

    fn expired(&self, now: i64) -> bool {
        self.state == State::Parked && now >= self.expires_at
    }

    fn note(&mut self, at: i64, by: &User, action: &str, note: Option<String>) {
        self.events.push(Event { at, by: by.id.clone(), action: action.into(), note });
        if self.events.len() > MAX_EVENTS {
            let extra = self.events.len() - MAX_EVENTS;
            self.events.drain(..extra);
            self.events_omitted = self.events_omitted.saturating_add(extra);
        }
    }
}

/// How one team's approval stands right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Held {
    Missing,
    /// Given for terms that have since changed.
    Stale,
    /// Given by someone who no longer leads that team.
    Lapsed,
    Current,
}

impl Held {
    fn as_str(self) -> &'static str {
        match self {
            Held::Missing => "missing",
            Held::Stale => "stale",
            Held::Lapsed => "lapsed",
            Held::Current => "current",
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProposeIn {
    pub title: String,
    pub content: String,
    /// The consuming team's project the report would land in. It can be named later, by either team.
    #[serde(default)]
    pub destination: Option<String>,
    /// Epoch ms after which nothing can be approved or published. A day from now when left out.
    #[serde(default)]
    pub expires_at: Option<i64>,
    /// `false` lets one person approve for both teams; only an org admin may ask for that.
    #[serde(default)]
    pub separation: Option<bool>,
}

/// What a step may carry. Each step reads only its own fields.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepIn {
    /// approve, publish: the binding the caller was looking at
    #[serde(default)]
    pub binding: Option<String>,
    /// approve, veto: which team the caller acts for, when they lead both
    #[serde(default)]
    pub side: Option<Side>,
    /// veto: why
    #[serde(default)]
    pub reason: Option<String>,
    /// revise: the report's new text (producing team only)
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub content: Option<String>,
    /// revise: a different destination project
    #[serde(default)]
    pub destination: Option<String>,
    /// revise: a different expiry
    #[serde(default)]
    pub expires_at: Option<i64>,
}

/// The order a release hangs off, its two teams, and what the caller is to each of them. Deliverables (Prompt 55)
/// stand on the same scene.
pub(super) struct Scene {
    pub(super) order: WorkOrderRow,
    pub(super) producing: Workspace,
    pub(super) consuming: Workspace,
    pub(super) writes_producing: bool,
    pub(super) writes_consuming: bool,
    pub(super) leads_producing: bool,
    pub(super) leads_consuming: bool,
}

impl Scene {
    fn leads(&self, side: Side) -> bool {
        match side {
            Side::Producing => self.leads_producing,
            Side::Consuming => self.leads_consuming,
        }
    }

    fn team(&self, side: Side) -> &Workspace {
        match side {
            Side::Producing => &self.producing,
            Side::Consuming => &self.consuming,
        }
    }

    fn live(&self) -> bool {
        matches!(self.order.status, WorkOrderStatus::Accepted | WorkOrderStatus::Delivered)
    }
}

/// `None` for an order that is missing or that the caller is on neither side of: the two look the same from
/// outside, as they do for the order itself.
fn scene(tx: &mut Tx<'_>, user: &User, work_order_id: &str) -> MiniResult<Option<Scene>> {
    let Some(order) = tx.work_order_by_id(work_order_id)? else {
        return Ok(None);
    };
    let sees_consuming = in_ws(tx, user, Perm::ViewWorkspace, &order.from_workspace_id)?;
    let sees_producing = in_ws(tx, user, Perm::ViewWorkspace, &order.to_workspace_id)?;
    if !sees_consuming && !sees_producing {
        return Ok(None);
    }
    let consuming = workspace(tx, &order.from_workspace_id)?;
    let producing = workspace(tx, &order.to_workspace_id)?;
    Ok(Some(Scene {
        writes_producing: in_ws(tx, user, Perm::WriteTasks, &producing.id)?,
        writes_consuming: in_ws(tx, user, Perm::WriteTasks, &consuming.id)?,
        leads_producing: leads(tx, user, &producing)?,
        leads_consuming: leads(tx, user, &consuming)?,
        order,
        producing,
        consuming,
    }))
}

pub(super) fn order_scene(tx: &mut Tx<'_>, user: &User, work_order_id: &str) -> MiniResult<Scene> {
    scene(tx, user, work_order_id)?.ok_or_else(|| MiniError::not_found("Work order not found."))
}

fn decode(row: &BoundaryReleaseRow) -> MiniResult<Release> {
    serde_json::from_str(&row.body).map_err(|e| MiniError::internal(format!("boundary release {} is unreadable: {e}", row.id)))
}

fn save(tx: &mut Tx<'_>, org_id: &str, r: &Release, created_at: i64, now: i64) -> MiniResult<()> {
    let body = serde_json::to_string(r).map_err(|e| MiniError::internal(e.to_string()))?;
    tx.put_boundary_release(&BoundaryReleaseRow {
        org_id: org_id.into(),
        id: r.id.clone(),
        work_order_id: r.work_order_id.clone(),
        state: r.state.as_str().into(),
        body,
        created_at,
        updated_at: now,
    })
}

fn load(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<(Release, BoundaryReleaseRow, Scene)> {
    let gone = || MiniError::not_found("Release not found.");
    let row = tx.boundary_release(id)?.ok_or_else(gone)?;
    let scene = scene(tx, user, &row.work_order_id)?.ok_or_else(gone)?;
    Ok((decode(&row)?, row, scene))
}

/// A report crosses a team boundary, so a secret in it is refused rather than quietly rewritten: what the teams
/// approve has to be exactly what lands.
fn report_text(title: &str, content: &str) -> MiniResult<(String, String)> {
    let title = title.trim();
    if title.is_empty() || title.chars().count() > MAX_TITLE_CHARS || title.chars().any(char::is_control) {
        return Err(MiniError::invalid(format!("title must be 1-{MAX_TITLE_CHARS} characters on one line.")));
    }
    if content.trim().is_empty() {
        return Err(MiniError::invalid("content is empty."));
    }
    if content.len() > snapshots::MAX_CONTENT_BYTES {
        return Err(MiniError::invalid(format!("A report is limited to {} KB.", snapshots::MAX_CONTENT_BYTES / 1024)));
    }
    if !redact::scan(title).is_empty() || !redact::scan(content).is_empty() {
        return Err(MiniError::invalid(
            "The report looks like it contains a secret (an API key, token or private key). Remove it and send again.",
        ));
    }
    Ok((title.to_string(), content.to_string()))
}

fn note_text(field: &str, raw: Option<String>) -> MiniResult<String> {
    let t = raw.as_deref().map(str::trim).unwrap_or("");
    if t.is_empty() {
        return Err(MiniError::invalid(format!("{field} is required.")));
    }
    if t.chars().count() > MAX_NOTE_CHARS {
        return Err(MiniError::invalid(format!("{field} must be at most {MAX_NOTE_CHARS} characters.")));
    }
    if !redact::scan(t).is_empty() {
        return Err(MiniError::invalid(format!("{field} looks like it contains a secret. Remove it and send again.")));
    }
    Ok(t.to_string())
}

fn expiry(raw: Option<i64>, now: i64) -> MiniResult<i64> {
    let at = raw.unwrap_or(now + DEFAULT_WINDOW_MS);
    if at < now + MIN_WINDOW_MS || at > now + MAX_WINDOW_MS {
        return Err(MiniError::invalid("expiresAt must be between one minute and 30 days from now."));
    }
    Ok(at)
}

/// The destination, if it is still somewhere the report may land: an open project of the consuming team.
fn destination(tx: &mut Tx<'_>, s: &Scene, project_id: &str) -> MiniResult<Option<Project>> {
    Ok(tx
        .project_by_id(project_id)?
        .filter(|p| p.org_id == s.order.org_id && p.workspace_id == s.consuming.id && p.status != ProjectStatus::Archived))
}

fn named_destination(tx: &mut Tx<'_>, s: &Scene, raw: &str) -> MiniResult<String> {
    let id = raw.trim();
    destination(tx, s, id)?
        .map(|p| p.id)
        .ok_or_else(|| MiniError::invalid("The destination must be an open project of the team that asked for the work."))
}

fn held(tx: &mut Tx<'_>, s: &Scene, r: &Release, side: Side, binding: &str) -> MiniResult<Held> {
    let Some(a) = r.approval(side) else {
        return Ok(Held::Missing);
    };
    if a.binding != binding {
        return Ok(Held::Stale);
    }
    let still_leads = match tx.user_by_id(&a.by)? {
        Some(u) => leads(tx, &u, s.team(side))?,
        None => false,
    };
    Ok(if still_leads { Held::Current } else { Held::Lapsed })
}

/// Which team the caller acts for. Someone who leads both has to say; nobody is guessed into a side.
fn acting_side(s: &Scene, asked: Option<Side>, verb: &str) -> MiniResult<Side> {
    match (asked, s.leads_producing, s.leads_consuming) {
        (Some(side), _, _) if s.leads(side) => Ok(side),
        (Some(side), _, _) => Err(MiniError::forbidden(format!("Only a lead of the {} team can {verb} for it.", side.as_str()))),
        (None, true, false) => Ok(Side::Producing),
        (None, false, true) => Ok(Side::Consuming),
        (None, true, true) => Err(MiniError::invalid(format!("You lead both teams. Say which one you {verb} for: producing or consuming."))),
        (None, false, false) => Err(MiniError::forbidden(format!("Only a lead of one of the two teams can {verb} this release."))),
    }
}

fn status(tx: &mut Tx<'_>, s: &Scene, r: &Release, now: i64) -> MiniResult<&'static str> {
    Ok(match r.state {
        State::Published => "published",
        State::Stopped => "stopped",
        State::Parked if r.expired(now) => "expired",
        State::Parked => {
            let binding = r.binding();
            let both = held(tx, s, r, Side::Producing, &binding)? == Held::Current && held(tx, s, r, Side::Consuming, &binding)? == Held::Current;
            if both && s.live() {
                "ready"
            } else {
                "parked"
            }
        }
    })
}

fn approval_view(tx: &mut Tx<'_>, s: &Scene, r: &Release, side: Side, binding: &str) -> MiniResult<Value> {
    let standing = held(tx, s, r, side, binding)?;
    Ok(match r.approval(side) {
        Some(a) => json!({ "by": person(tx, &a.by)?, "at": a.at, "standing": standing.as_str() }),
        None => Value::Null,
    })
}

fn view(tx: &mut Tx<'_>, user: &User, s: &Scene, r: &Release, row: (i64, i64), now: i64) -> MiniResult<Value> {
    let binding = r.binding();
    let status = status(tx, s, r, now)?;
    let open = r.state == State::Parked;
    let mut history = Vec::with_capacity(r.events.len());
    for e in &r.events {
        history.push(json!({ "at": e.at, "by": person(tx, &e.by)?, "action": e.action, "note": e.note }));
    }
    let dest = match &r.destination_project_id {
        Some(id) => match tx.project_by_id(id)? {
            Some(p) => json!({ "id": p.id, "name": p.name }),
            None => json!({ "id": id, "name": "Unknown" }),
        },
        None => Value::Null,
    };
    let lead_sides: Vec<&str> = [Side::Producing, Side::Consuming].into_iter().filter(|side| s.leads(*side)).map(Side::as_str).collect();
    let is_lead = !lead_sides.is_empty();
    let side = match (s.writes_producing || s.leads_producing, s.writes_consuming || s.leads_consuming) {
        (true, true) => "both",
        (true, false) => "producing",
        (false, true) => "consuming",
        (false, false) => "viewer",
    };
    Ok(json!({
        "id": r.id,
        "workOrderId": r.work_order_id,
        "action": ACTION,
        "status": status,
        "side": side,
        "producing": team(tx, &s.producing.id)?,
        "consuming": team(tx, &s.consuming.id)?,
        "report": {
            "title": r.title, "content": r.content, "revision": r.revision,
            "hash": r.report_hash(), "bytes": r.content.len(),
        },
        "destination": dest,
        "expiresAt": r.expires_at,
        "binding": binding,
        "separation": r.separation,
        "approvals": {
            "producing": approval_view(tx, s, r, Side::Producing, &binding)?,
            "consuming": approval_view(tx, s, r, Side::Consuming, &binding)?,
        },
        "stopped": match &r.stopped {
            Some(x) => json!({ "side": x.side, "by": person(tx, &x.by)?, "at": x.at, "reason": x.reason }),
            None => Value::Null,
        },
        "published": match &r.published {
            Some(p) => json!({ "snapshotId": p.snapshot_id, "by": person(tx, &p.by)?, "at": p.at }),
            None => Value::Null,
        },
        "proposedBy": person(tx, &r.proposed_by)?,
        "history": history,
        "can": {
            "approve": if status == "parked" && r.destination_project_id.is_some() { lead_sides } else { Vec::new() },
            "veto": open && is_lead,
            "revise": open && (s.writes_producing || s.writes_consuming),
            "publish": status == "ready" && (is_lead || (r.proposed_by == user.id && s.writes_producing)),
        },
        "createdAt": row.0,
        "updatedAt": row.1,
    }))
}

/// The retained approval and publication history without reasons, document text, bindings or destination IDs.
pub(super) fn append_timeline(
    tx: &mut Tx<'_>, user: &User, work_order_id: &str, events: &mut Vec<super::work_orders::timeline::Event>,
) -> MiniResult<(usize, usize)> {
    use super::work_orders::timeline::{Event as TimelineEvent, Source};
    let scene = order_scene(tx, user, work_order_id)?;
    let rows = tx.boundary_releases_for_work_order(work_order_id)?;
    let now = now_ms();
    let mut omitted = 0usize;
    for row in &rows {
        let release = decode(row)?;
        omitted = omitted.saturating_add(release.events_omitted);
        let binding = release.binding();
        let last_producer = release.events.iter().rposition(|event| event.action == "approve.producing");
        let last_consumer = release.events.iter().rposition(|event| event.action == "approve.consuming");
        for (index, event) in release.events.iter().enumerate() {
            let (step, state) = match event.action.as_str() {
                "propose" => ("release_proposed", None),
                "revise" => ("release_terms_changed", None),
                "approve.producing" | "approve.consuming" => {
                    let (side, last, step) = if event.action == "approve.producing" {
                        (Side::Producing, last_producer, "release_producer_approved")
                    } else {
                        (Side::Consuming, last_consumer, "release_consumer_approved")
                    };
                    let standing = if last != Some(index) || release.state == State::Stopped {
                        "approval_historical"
                    } else if release.published.as_ref().is_some_and(|p| release.approval(side).is_some_and(|a| a.binding == p.binding)) {
                        "approval_used"
                    } else if release.expired(now) {
                        "approval_expired"
                    } else {
                        match held(tx, &scene, &release, side, &binding)? {
                            Held::Current => "approval_current",
                            Held::Stale => "approval_stale",
                            Held::Lapsed => "approval_lapsed",
                            Held::Missing => "approval_historical",
                        }
                    };
                    (step, Some(standing))
                }
                "veto.producing" | "veto.consuming" => ("release_stopped", None),
                "publish" => ("release_published", None),
                _ => continue,
            };
            events.push(TimelineEvent {
                at: event.at, source: Source::BoundaryRelease, record: release.id.clone(),
                actor: Some(event.by.clone()), step, sequence: release.events_omitted.saturating_add(index),
                revision: (step == "release_published").then_some(release.revision),
                phase: 0, certainty: "recorded", state,
            });
        }
    }
    Ok((rows.len(), omitted))
}

/// `GET /work-orders/{id}/releases` — every release proposed on the order, newest first.
pub fn list(tx: &mut Tx<'_>, user: &User, work_order_id: &str) -> MiniResult<Value> {
    let s = order_scene(tx, user, work_order_id)?;
    let now = now_ms();
    let mut out = Vec::new();
    for row in tx.boundary_releases_for_work_order(work_order_id)? {
        let r = decode(&row)?;
        out.push(view(tx, user, &s, &r, (row.created_at, row.updated_at), now)?);
    }
    Ok(json!({ "releases": out }))
}

/// `GET /boundary-releases/{id}`
pub fn get(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let (r, row, s) = load(tx, user, id)?;
    Ok(json!({ "release": view(tx, user, &s, &r, (row.created_at, row.updated_at), now_ms())? }))
}

/// `POST /work-orders/{id}/releases` — the producing team parks a report for both teams to decide on.
pub fn propose(tx: &mut Tx<'_>, user: &User, work_order_id: &str, input: ProposeIn) -> MiniResult<Value> {
    propose_at(tx, user, work_order_id, input, now_ms())
}

pub fn propose_at(tx: &mut Tx<'_>, user: &User, work_order_id: &str, input: ProposeIn, now: i64) -> MiniResult<Value> {
    let s = order_scene(tx, user, work_order_id)?;
    if !s.writes_producing {
        return Err(MiniError::forbidden("Only the team doing the work can propose what leaves it."));
    }
    if !s.live() {
        return Err(conflict(format!("This work order is {}; a report can be released only on accepted or delivered work.", s.order.status.as_str())));
    }
    for row in tx.boundary_releases_for_work_order(work_order_id)? {
        if row.state == State::Parked.as_str() && !decode(&row)?.expired(now) {
            return Err(conflict("A release is already waiting on this work order. Revise or stop that one first.").with_detail(json!({ "releaseId": row.id })));
        }
    }
    let (title, content) = report_text(&input.title, &input.content)?;
    let destination_project_id = match input.destination.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(d) => Some(named_destination(tx, &s, d)?),
        None => None,
    };
    let separation = input.separation.unwrap_or(true);
    if !separation && !perm::can(tx, user, Perm::ManageOrg, &Target::Org(s.order.org_id.clone()))? {
        return Err(MiniError::forbidden("Only an organisation admin can let one person approve for both teams."));
    }
    let mut r = Release {
        id: new_id("rel"),
        work_order_id: work_order_id.to_string(),
        title,
        content,
        revision: 1,
        destination_project_id,
        expires_at: expiry(input.expires_at, now)?,
        separation,
        proposed_by: user.id.clone(),
        state: State::Parked,
        producing: None,
        consuming: None,
        stopped: None,
        published: None,
        events_omitted: 0,
        events: Vec::new(),
    };
    r.note(now, user, "propose", None);
    save(tx, &s.order.org_id, &r, now, now)?;
    audit(
        tx,
        Some(&s.order.org_id),
        Some(user),
        "boundary_release.propose",
        "boundary_release",
        &r.id,
        json!({
            "workOrderId": r.work_order_id, "action": ACTION, "binding": r.binding(), "revision": r.revision,
            "destination": r.destination_project_id, "expiresAt": r.expires_at, "separation": r.separation,
        }),
    )?;
    Ok(json!({ "release": view(tx, user, &s, &r, (now, now), now)? }))
}

/// `POST /boundary-releases/{id}/{step}` — revise · approve · veto · publish.
pub fn step(tx: &mut Tx<'_>, user: &User, id: &str, step: &str, input: StepIn) -> MiniResult<Value> {
    step_at(tx, user, id, step, input, now_ms())
}

/// `step` at a given time, so the expiry rules can be exercised without waiting for the clock.
pub fn step_at(tx: &mut Tx<'_>, user: &User, id: &str, step: &str, input: StepIn, now: i64) -> MiniResult<Value> {
    let (mut r, row, s) = load(tx, user, id)?;
    let repeated = match step {
        "revise" => revise(tx, user, &s, &mut r, input, now)?,
        "approve" => approve(tx, user, &s, &mut r, input, now)?,
        "veto" => veto(user, &s, &mut r, input, now)?,
        "publish" => publish(tx, user, &s, &mut r, input, now)?,
        _ => return Err(MiniError::not_found("Unknown release step.")),
    };
    if !repeated {
        save(tx, &row.org_id, &r, row.created_at, now)?;
        audit(
            tx,
            Some(&row.org_id),
            Some(user),
            &format!("boundary_release.{step}"),
            "boundary_release",
            &r.id,
            json!({
                "workOrderId": r.work_order_id, "action": ACTION, "binding": r.binding(), "revision": r.revision,
                "destination": r.destination_project_id, "status": r.state.as_str(),
                "snapshotId": r.published.as_ref().map(|p| p.snapshot_id.clone()),
            }),
        )?;
    }
    let updated = if repeated { row.updated_at } else { now };
    Ok(json!({ "release": view(tx, user, &s, &r, (row.created_at, updated), now)?, "repeated": repeated }))
}

fn settled(r: &Release, verb: &str) -> MiniError {
    conflict(format!("This release is already {}; it can no longer be {verb}.", r.state.as_str()))
}

fn lapsed(verb: &str) -> MiniError {
    conflict(format!("This release expired before it was published; it can no longer be {verb}. Revise it with a new expiry to start again."))
}

/// The caller must be looking at the terms as they are now. A missing binding is refused too: a decision that
/// does not say what it decided on cannot be bound to anything.
fn quoted(r: &Release, input: &StepIn) -> MiniResult<String> {
    let current = r.binding();
    match input.binding.as_deref().map(str::trim) {
        None | Some("") => Err(MiniError::invalid("binding is required: send the binding of the release you are looking at.")),
        Some(b) if b != current => Err(conflict("This release changed since you looked at it. Read it again before deciding.").with_detail(json!({ "binding": current }))),
        Some(_) => Ok(current),
    }
}

/// Changes the terms. The report's text is the producing team's to change; where it lands and until when is
/// either team's. Any change makes a new binding, so approvals of the old terms stop counting.
fn revise(tx: &mut Tx<'_>, user: &User, s: &Scene, r: &mut Release, input: StepIn, now: i64) -> MiniResult<bool> {
    if r.state != State::Parked {
        return Err(settled(r, "revised"));
    }
    if !s.writes_producing && !s.writes_consuming {
        return Err(MiniError::forbidden("Only someone who works in one of the two teams can revise this release."));
    }
    let before = r.binding();
    if input.title.is_some() || input.content.is_some() {
        if !s.writes_producing {
            return Err(MiniError::forbidden("Only the team that wrote the report can change it."));
        }
        let was = r.report_hash();
        let (title, content) = report_text(input.title.as_deref().unwrap_or(&r.title), input.content.as_deref().unwrap_or(&r.content))?;
        r.title = title;
        r.content = content;
        if r.report_hash() != was {
            r.revision += 1;
        }
    }
    if let Some(d) = input.destination.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        r.destination_project_id = Some(named_destination(tx, s, d)?);
    }
    match input.expires_at {
        Some(at) => r.expires_at = expiry(Some(at), now)?,
        None if r.expired(now) => return Err(lapsed("revised without one")),
        None => {}
    }
    if r.binding() == before {
        return Ok(true);
    }
    r.note(now, user, "revise", Some(format!("revision {}", r.revision)));
    Ok(false)
}

fn approve(tx: &mut Tx<'_>, user: &User, s: &Scene, r: &mut Release, input: StepIn, now: i64) -> MiniResult<bool> {
    if r.state != State::Parked {
        return Err(settled(r, "approved"));
    }
    if r.expired(now) {
        return Err(lapsed("approved"));
    }
    let side = acting_side(s, input.side, "approve")?;
    let Some(project_id) = r.destination_project_id.clone() else {
        return Err(conflict("No destination has been named yet, so there is nothing to approve."));
    };
    let binding = quoted(r, &input)?;
    if side == Side::Consuming {
        // What enters a project is approved by someone who can see that project.
        if destination(tx, s, &project_id)?.is_none() || !perm::can(tx, user, Perm::ViewProject, &Target::Project(project_id))? {
            return Err(MiniError::forbidden("You cannot approve what enters a project you cannot open."));
        }
    }
    if r.approval(side).is_some_and(|a| a.by == user.id && a.binding == binding) {
        return Ok(true);
    }
    if r.separation && r.approval(side.other()).is_some_and(|a| a.by == user.id && a.binding == binding) {
        return Err(MiniError::forbidden(
            "You already approved this for the other team. Each team's approval has to come from a different person.",
        ));
    }
    *r.approval_mut(side) = Some(Approval { by: user.id.clone(), at: now, binding });
    r.note(now, user, &format!("approve.{}", side.as_str()), None);
    Ok(false)
}

/// Either team's lead stops the release for good, whatever the other team decided.
fn veto(user: &User, s: &Scene, r: &mut Release, input: StepIn, now: i64) -> MiniResult<bool> {
    match r.state {
        State::Stopped if r.stopped.as_ref().is_some_and(|x| x.by == user.id) => return Ok(true),
        State::Stopped => return Err(settled(r, "stopped again")),
        State::Published => return Err(conflict("This release is already published. Revoke the snapshot in the destination project instead.")),
        State::Parked => {}
    }
    let side = acting_side(s, input.side, "veto")?;
    let reason = note_text("reason", input.reason)?;
    r.state = State::Stopped;
    r.stopped = Some(Stop { side, by: user.id.clone(), at: now, reason: reason.clone() });
    r.note(now, user, &format!("veto.{}", side.as_str()), Some(reason));
    Ok(false)
}

fn waiting_on(side: Side, held: Held) -> MiniError {
    let team = side.as_str();
    conflict(match held {
        Held::Missing => format!("The {team} team has not approved this yet."),
        Held::Stale => format!("The {team} team approved an earlier version; it has to approve this one."),
        Held::Lapsed => format!("The {team} team's approval was given by someone who no longer leads that team."),
        Held::Current => format!("The {team} team's approval is in order."),
    })
}

/// Publishes once. Everything the approvals rested on is checked again here, in the same write as the publish.
fn publish(tx: &mut Tx<'_>, user: &User, s: &Scene, r: &mut Release, input: StepIn, now: i64) -> MiniResult<bool> {
    match r.state {
        // A second click, or a retry that arrives after the first one landed, gets the first result back.
        State::Published => return Ok(true),
        State::Stopped => return Err(settled(r, "published")),
        State::Parked => {}
    }
    let may = s.leads_producing || s.leads_consuming || (r.proposed_by == user.id && s.writes_producing);
    if !may {
        return Err(MiniError::forbidden("Only a lead of one of the two teams, or the person who proposed it, can publish this release."));
    }
    if r.expired(now) {
        return Err(lapsed("published"));
    }
    let binding = quoted(r, &input)?;
    if !s.live() {
        return Err(conflict(format!("The work order is {}; nothing can be published on it.", s.order.status.as_str())));
    }
    for side in [Side::Producing, Side::Consuming] {
        let h = held(tx, s, r, side, &binding)?;
        if h != Held::Current {
            return Err(waiting_on(side, h));
        }
    }
    if r.separation && r.producing.as_ref().map(|a| &a.by) == r.consuming.as_ref().map(|a| &a.by) {
        return Err(conflict("Both approvals came from one person; each team's has to come from a different one."));
    }
    let project = match &r.destination_project_id {
        Some(id) => destination(tx, s, id)?,
        None => None,
    }
    .ok_or_else(|| conflict("The destination is no longer an open project of the team that asked for the work."))?;
    let snapshot = snapshots::publish_report(tx, user, &project, &r.title, &r.content, now)?;
    r.state = State::Published;
    r.published = Some(Published { snapshot_id: snapshot.id, by: user.id.clone(), at: now, binding });
    r.note(now, user, "publish", None);
    Ok(false)
}
