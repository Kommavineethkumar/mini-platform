//! Cross-team work orders: one team (a workspace) asks another team in the same org for a piece of work, and
//! neither joins the other's workspace to do it.
//!
//! The order itself is the only thing both teams read. It carries what each side chose to put on it — an
//! objective, an acceptance condition, links — and nothing of either workspace's board, chats or artifacts. Who
//! may read or move it is worked out from workspace membership on every call, so a requester who leaves their
//! team loses the order with it, while the team keeps tracking it.
//!
//! The receiving team's lead decides: accept (naming an accountable person, and optionally a registered Agent),
//! decline, or ask a question. Every change of status is a compare-and-set, so two leads accepting at once
//! cannot both win.

use super::{audit, conflict};
#[path = "work_order_timeline.rs"]
pub mod timeline;
#[path = "work_order_assignment.rs"]
pub mod assignment;

use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::redact;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

const MAX_TEXT_CHARS: usize = 2000;
const MAX_LINKS: usize = 10;
const MAX_LABEL_CHARS: usize = 120;
const MAX_URL_CHARS: usize = 2000;
const MAX_KEY_CHARS: usize = 120;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkOrderIn {
    /// The receiving team's workspace id.
    pub to: String,
    pub objective: String,
    pub acceptance: String,
    #[serde(default)]
    pub links: Vec<WorkOrderLink>,
    /// The requester's own key for this request; sending it again returns the first order.
    #[serde(default)]
    pub key: Option<String>,
}

/// What a step may carry. Each step reads only its own fields.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StepIn {
    /// clarify: the question · answer: the reply · decline: the reason · otherwise an optional remark
    #[serde(default)]
    pub note: Option<String>,
    /// accept: the accountable person's user id (the accepting lead when left out)
    #[serde(default)]
    pub owner: Option<String>,
    /// accept: a registered Agent that person may use
    #[serde(default)]
    pub bot: Option<String>,
    /// deliver: what was done
    #[serde(default)]
    pub summary: Option<String>,
    /// deliver: what the receiving team chooses to show
    #[serde(default)]
    pub links: Vec<WorkOrderLink>,
}

/// Which of the order's two teams the caller can see.
struct Sides {
    requesting: bool,
    receiving: bool,
}

pub(super) fn workspace(tx: &mut Tx<'_>, id: &str) -> MiniResult<Workspace> {
    tx.workspace_by_id(id)?.ok_or_else(|| MiniError::not_found("Workspace not found."))
}

pub(super) fn in_ws(tx: &mut Tx<'_>, user: &User, perm: Perm, ws_id: &str) -> MiniResult<bool> {
    perm::can(tx, user, perm, &Target::Workspace(ws_id.to_string()))
}

fn sides(tx: &mut Tx<'_>, user: &User, w: &WorkOrderRow) -> MiniResult<Sides> {
    Ok(Sides {
        requesting: in_ws(tx, user, Perm::ViewWorkspace, &w.from_workspace_id)?,
        receiving: in_ws(tx, user, Perm::ViewWorkspace, &w.to_workspace_id)?,
    })
}

/// A team's lead: whoever manages the workspace, or its named lead while they can still work in it.
pub(super) fn leads(tx: &mut Tx<'_>, user: &User, ws: &Workspace) -> MiniResult<bool> {
    if in_ws(tx, user, Perm::ManageWorkspace, &ws.id)? {
        return Ok(true);
    }
    Ok(ws.lead_user_id.as_deref() == Some(user.id.as_str()) && in_ws(tx, user, Perm::WriteTasks, &ws.id)?)
}

/// The order, for someone on either side of it. Anyone else is told it does not exist.
fn load(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<(WorkOrderRow, Sides)> {
    let gone = || MiniError::not_found("Work order not found.");
    let w = tx.work_order_by_id(id)?.ok_or_else(gone)?;
    let s = sides(tx, user, &w)?;
    if !s.requesting && !s.receiving {
        return Err(gone());
    }
    Ok((w, s))
}

fn text(field: &str, raw: &str) -> MiniResult<String> {
    let t = raw.trim();
    if t.is_empty() {
        return Err(MiniError::invalid(format!("{field} is required.")));
    }
    if t.chars().count() > MAX_TEXT_CHARS {
        return Err(MiniError::invalid(format!("{field} must be at most {MAX_TEXT_CHARS} characters.")));
    }
    // An order crosses a team boundary, so it is refused rather than quietly rewritten.
    if !redact::scan(t).is_empty() {
        return Err(MiniError::invalid(format!(
            "{field} looks like it contains a secret (an API key, token or private key). Remove it and send again."
        )));
    }
    Ok(t.to_string())
}

fn optional_text(field: &str, raw: Option<String>) -> MiniResult<Option<String>> {
    match raw.as_deref().map(str::trim) {
        None | Some("") => Ok(None),
        Some(t) => text(field, t).map(Some),
    }
}

fn required_text(field: &str, raw: Option<String>) -> MiniResult<String> {
    optional_text(field, raw)?.ok_or_else(|| MiniError::invalid(format!("{field} is required.")))
}

fn clean_links(links: Vec<WorkOrderLink>) -> MiniResult<Vec<WorkOrderLink>> {
    if links.len() > MAX_LINKS {
        return Err(MiniError::invalid(format!("A work order carries at most {MAX_LINKS} links.")));
    }
    links
        .into_iter()
        .map(|l| {
            let url = l.url.trim();
            let label = l.label.trim();
            let web = url.starts_with("https://") || url.starts_with("http://");
            if !web || url.chars().count() > MAX_URL_CHARS || url.chars().any(char::is_whitespace) {
                return Err(MiniError::invalid("Each link needs an http(s) address."));
            }
            if label.chars().count() > MAX_LABEL_CHARS {
                return Err(MiniError::invalid(format!("A link label must be at most {MAX_LABEL_CHARS} characters.")));
            }
            if !redact::scan(url).is_empty() || !redact::scan(label).is_empty() {
                return Err(MiniError::invalid("A link looks like it contains a secret. Remove it and send again."));
            }
            Ok(WorkOrderLink { label: if label.is_empty() { url.to_string() } else { label.to_string() }, url: url.to_string() })
        })
        .collect()
}

pub(super) fn person(tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
    Ok(match tx.user_by_id(id)? {
        Some(u) => json!({"id": u.id, "name": u.name}),
        None => json!({"id": id, "name": "Unknown"}),
    })
}

pub(super) fn team(tx: &mut Tx<'_>, id: &str) -> MiniResult<Value> {
    Ok(match tx.workspace_by_id(id)? {
        Some(w) => json!({"id": w.id, "name": w.name}),
        None => json!({"id": id, "name": "Unknown"}),
    })
}

/// The Agent named on the order. A bot private to the receiving workspace keeps its name there.
fn agent(tx: &mut Tx<'_>, w: &WorkOrderRow, s: &Sides) -> MiniResult<Value> {
    let Some(id) = &w.bot_id else { return Ok(Value::Null) };
    Ok(match tx.bot_by_id(id)? {
        Some(b) if s.receiving || b.workspace_id.is_none() => json!({"id": b.id, "name": b.name}),
        _ => json!({"private": true}),
    })
}

/// What the caller may do next, so a client never has to guess the rules.
fn caps(tx: &mut Tx<'_>, user: &User, w: &WorkOrderRow) -> MiniResult<Value> {
    let from = workspace(tx, &w.from_workspace_id)?;
    let to = workspace(tx, &w.to_workspace_id)?;
    let writes_from = in_ws(tx, user, Perm::WriteTasks, &from.id)?;
    let leads_to = leads(tx, user, &to)?;
    let owns = w.owner_user_id.as_deref() == Some(user.id.as_str()) && in_ws(tx, user, Perm::WriteTasks, &to.id)?;
    Ok(json!({
        "withdraw": w.status.is_open() && ((w.requested_by == user.id && writes_from) || leads(tx, user, &from)?),
        "answer": w.status == WorkOrderStatus::Clarifying && writes_from,
        "decide": w.status.is_open() && leads_to,
        "deliver": w.status == WorkOrderStatus::Accepted && (owns || leads_to),
    }))
}

fn view(tx: &mut Tx<'_>, user: &User, w: &WorkOrderRow, s: &Sides) -> MiniResult<Value> {
    let mut history = Vec::with_capacity(w.history.len());
    for e in &w.history {
        history.push(json!({"at": e.at, "by": person(tx, &e.by)?, "action": e.action, "note": e.note}));
    }
    let side = match (s.requesting, s.receiving) {
        (true, true) => "both",
        (true, false) => "requesting",
        _ => "receiving",
    };
    let mut view = json!({
        "id": w.id,
        "status": w.status,
        "side": side,
        "from": team(tx, &w.from_workspace_id)?,
        "to": team(tx, &w.to_workspace_id)?,
        "requestedBy": person(tx, &w.requested_by)?,
        "objective": w.objective,
        "acceptance": w.acceptance,
        "links": w.links,
        "decidedBy": w.decided_by.as_deref().map(|id| person(tx, id)).transpose()?,
        "decidedAt": w.decided_at,
        "owner": w.owner_user_id.as_deref().map(|id| person(tx, id)).transpose()?,
        "agent": agent(tx, w, s)?,
        "result": w.result,
        "history": history,
        "can": caps(tx, user, w)?,
        "createdAt": w.created_at,
        "updatedAt": w.updated_at,
    });
    if let Some(hold) = tx.active_goal_hold(&w.id)? {
        view["acceptanceHold"] = json!({"holdId":hold.id,"heldAt":hold.created_at,"scope":"new_acceptance_only"});
        view["can"]["accept"] = json!(false);
    }
    if s.receiving && matches!(w.status, WorkOrderStatus::Accepted | WorkOrderStatus::Delivered)
        && (w.status == WorkOrderStatus::Accepted || tx.fixture_dispatch_for_order(&w.id)?.is_some())
        && in_ws(tx, user, Perm::WriteTasks, &w.to_workspace_id)?
    {
        let receiving = workspace(tx, &w.to_workspace_id)?;
        if leads(tx, user, &receiving)? {
            view["canControlFixtureDispatch"] = json!(true);
        }
    }
    if let Some(service) = tx.work_order_service(&w.id)? {
        view["service"] = super::agent_services::describe(tx, &service, false)?;
    }
    Ok(view)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AssignmentPreflightQuery {
    pub nominee: String,
}

fn assignment_review_scene(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<(WorkOrderRow, Workspace)> {
    let (order, scope) = load(tx, user, id)?;
    let receiving = workspace(tx, &order.to_workspace_id)?;
    if !scope.receiving || !in_ws(tx, user, Perm::WriteTasks, &receiving.id)? || !leads(tx, user, &receiving)? {
        return Err(MiniError::not_found("Work order not found."));
    }
    Ok((order, receiving))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AssignmentNomineesQuery { pub q: String }

pub fn assignment_nominees(tx: &mut Tx<'_>, user: &User, id: &str, query: AssignmentNomineesQuery) -> MiniResult<Value> {
    let (order, receiving) = assignment_review_scene(tx, user, id)?;
    if order.status != WorkOrderStatus::Accepted { return Err(conflict("This order is no longer accepted.")); }
    let query = query.q.trim();
    if !(2..=80).contains(&query.chars().count()) { return Err(MiniError::invalid("Enter 2 to 80 characters of a teammate’s name.")); }
    let term = query.to_lowercase();
    let mut matched = tx.scope_members(MemberScope::Workspace, &receiving.id)?;
    matched.retain(|member| member.name.to_lowercase().contains(&term)
        && order.owner_user_id.as_deref() != Some(member.user_id.as_str()));
    matched.sort_unstable_by(|a, b| (&a.name, &a.user_id).cmp(&(&b.name, &b.user_id)));
    let mut people = Vec::new();
    for member in matched {
        if let Some(person) = tx.user_by_id(&member.user_id)? {
            if in_ws(tx, &person, Perm::WriteTasks, &receiving.id)? {
                people.push(json!({"id":member.user_id, "name":member.name}));
                if people.len() > 20 { break; }
            }
        }
    }
    let has_more = people.len() > 20;
    people.truncate(20);
    Ok(json!({"workOrderId":order.id, "query":query, "people":people, "hasMore":has_more}))
}

/// A receiving lead's read of the exact order and chosen teammate. This does not authorize an
/// offer or assert that Portal has observed all work. Do not return any execution identifiers.
pub fn assignment_preflight(tx: &mut Tx<'_>, user: &User, id: &str, query: AssignmentPreflightQuery) -> MiniResult<Value> {
    let (order, receiving) = assignment_review_scene(tx, user, id)?;
    assignment_preflight_for(tx, user, &order, &receiving, query.nominee.trim())
}

pub(super) fn fixture_requires_assignment_review(state: Option<&str>) -> bool {
    state.is_some_and(|state| !matches!(state, "not_queued" | "finished" | "failed" | "revoked" | "cancelled"))
}

fn assignment_preflight_for(tx: &mut Tx<'_>, user: &User, order: &WorkOrderRow, receiving: &Workspace, nominee: &str) -> MiniResult<Value> {
    if nominee.is_empty() || nominee.len() > 128 {
        return Err(MiniError::invalid("Choose a receiving teammate."));
    }
    let eligible = match tx.user_by_id(nominee)? {
        Some(person) => tx.scope_member_role(MemberScope::Workspace, &receiving.id, &person.id)?.is_some()
            && in_ws(tx, &person, Perm::WriteTasks, &receiving.id)?,
        None => false,
    };
    let fixture = super::p107_fixture_dispatch::shared_status(tx, order, now_ms())?;
    let fixture_state = fixture.as_ref().and_then(|value| value["state"].as_str());
    let mut blockers = Vec::new();
    if order.status != WorkOrderStatus::Accepted { blockers.push("order_not_accepted"); }
    if !eligible { blockers.push("nominee_ineligible"); }
    if order.owner_user_id.as_deref() == Some(nominee) { blockers.push("already_assigned"); }
    if order.bot_id.is_some() { blockers.push("registered_agent_requires_review"); }
    // A terminal fixture or lack of a fixture is not evidence about private Agent execution.
    if fixture_requires_assignment_review(fixture_state) {
        blockers.push("fixture_dispatch_requires_review");
    }
    let mut view = json!({
        "workOrderId": order.id, "nomineeId": nominee, "nomineeEligible": eligible,
        "fixtureState": fixture_state, "blockers": blockers, "agentExecution": "not_observed_by_portal",
    });
    if blockers.is_empty() {
        let delivery = tx.deliverable_for_work_order(&order.id)?;
        let binding = json!(["p129-assignment-offer-v1", user.id, nominee, order.id, receiving.id, order.status,
            order.owner_user_id, order.bot_id, order.objective, order.acceptance, order.history.len(), order.updated_at,
            delivery.map(|row| (row.id, row.updated_at, super::hash_token(&row.body))), fixture]);
        view["reviewBinding"] = json!(super::hash_token(&binding.to_string()));
    }
    Ok(view)
}

/// `GET /workspaces/{ws}/work-orders` — what this team sent and received, and the teams it can send to.
pub fn list(tx: &mut Tx<'_>, user: &User, ws_id: &str) -> MiniResult<Value> {
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws_id.to_string()))?;
    let ws = workspace(tx, ws_id)?;
    let (mut sent, mut received) = (Vec::new(), Vec::new());
    for w in tx.work_orders_for_workspace(&ws.id)? {
        let s = sides(tx, user, &w)?;
        let v = view(tx, user, &w, &s)?;
        if w.from_workspace_id == ws.id {
            sent.push(v);
        } else {
            received.push(v);
        }
    }
    // Only a name and an id: enough to address a team, nothing about what is in it.
    let teams: Vec<Value> = if in_ws(tx, user, Perm::WriteTasks, &ws.id)? {
        let others = tx.workspaces_for_org(&ws.org_id)?;
        others.into_iter().filter(|t| t.id != ws.id).map(|t| json!({"id": t.id, "name": t.name})).collect()
    } else {
        Vec::new()
    };
    Ok(json!({"sent": sent, "received": received, "teams": teams}))
}

/// `GET /work-orders/{id}`
pub fn get(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let (w, s) = load(tx, user, id)?;
    Ok(json!({"order": view(tx, user, &w, &s)?}))
}

pub(super) fn request_key(raw: Option<&str>) -> MiniResult<Option<&str>> {
    let key = raw.map(str::trim).filter(|k| !k.is_empty());
    if key.is_some_and(|k| k.chars().count() > MAX_KEY_CHARS) {
        return Err(MiniError::invalid(format!("key must be at most {MAX_KEY_CHARS} characters.")));
    }
    Ok(key)
}

/// `POST /workspaces/{ws}/work-orders` — send an order from this team to another. Sending the same request
/// again (same key, or the same open request with no key) returns the first order with `duplicate: true`.
pub fn create(tx: &mut Tx<'_>, user: &User, ws_id: &str, input: WorkOrderIn) -> MiniResult<Value> {
    create_with_service(tx, user, ws_id, input, None)
}

pub(super) fn create_with_service(tx: &mut Tx<'_>, user: &User, ws_id: &str, input: WorkOrderIn, service: Option<(&str, i64)>) -> MiniResult<Value> {
    perm::require(tx, user, Perm::WriteTasks, &Target::Workspace(ws_id.to_string()))?;
    let from = workspace(tx, ws_id)?;
    let to = tx
        .workspace_by_id(input.to.trim())?
        .filter(|t| t.org_id == from.org_id)
        .ok_or_else(|| MiniError::not_found("That team is not in this organisation."))?;
    if to.id == from.id {
        return Err(MiniError::invalid("A work order goes to another team. Use a task for your own."));
    }
    let objective = text("objective", &input.objective)?;
    let acceptance = text("acceptance", &input.acceptance)?;
    let links = clean_links(input.links)?;
    let key = request_key(input.key.as_deref())?;

    let same_content = |w: &WorkOrderRow| {
        w.to_workspace_id == to.id && w.objective == objective && w.acceptance == acceptance && w.links == links
    };
    let same_service = |tx: &mut Tx<'_>, w: &WorkOrderRow| -> MiniResult<bool> {
        let attached = tx.work_order_service(&w.id)?;
        Ok(attached.as_ref().map(|s| (s.id.as_str(), s.revision)) == service)
    };
    let earlier = if let Some(k) = key {
        let found = tx.work_order_by_key(&from.id, k)?;
        if let Some(w) = &found {
            if !same_content(w) || !same_service(tx, w)? {
                return Err(conflict("That key was already used for a different work order."));
            }
        }
        found
    } else {
        let mut found = None;
        for w in tx.work_orders_for_workspace(&from.id)? {
            if w.from_workspace_id == from.id && w.requested_by == user.id && w.status.is_open()
                && same_content(&w) && same_service(tx, &w)? {
                found = Some(w);
                break;
            }
        }
        found
    };
    if let Some(w) = earlier {
        let s = sides(tx, user, &w)?;
        return Ok(json!({"order": view(tx, user, &w, &s)?, "duplicate": true}));
    }

    let now = now_ms();
    let id = new_id("wo");
    let w = WorkOrderRow {
        dedupe_key: key.map(str::to_string).unwrap_or_else(|| id.clone()),
        id,
        org_id: from.org_id.clone(),
        from_workspace_id: from.id.clone(),
        to_workspace_id: to.id.clone(),
        requested_by: user.id.clone(),
        objective,
        acceptance,
        links,
        status: WorkOrderStatus::Submitted,
        decided_by: None,
        decided_at: None,
        owner_user_id: None,
        bot_id: None,
        result: None,
        history: vec![WorkOrderEvent { at: now, by: user.id.clone(), action: "submit".into(), note: None }],
        created_at: now,
        updated_at: now,
    };
    tx.insert_work_order(&w)?;
    if let Some((id, revision)) = service { tx.link_work_order_service(&w.id, id, revision)?; }
    audit(
        tx,
        Some(&w.org_id),
        Some(user),
        "work_order.submit",
        "work_order",
        &w.id,
        json!({"from": w.from_workspace_id, "to": w.to_workspace_id}),
    )?;
    let s = sides(tx, user, &w)?;
    Ok(json!({"order": view(tx, user, &w, &s)?, "duplicate": false}))
}

/// `POST /work-orders/{id}/{step}` — withdraw · answer (requesting team) · clarify · accept · decline · deliver
/// (receiving team). Repeating a step that already took effect returns the order with `repeated: true`; a step
/// someone else got to first is a conflict.
pub fn step(tx: &mut Tx<'_>, user: &User, id: &str, step: &str, input: StepIn) -> MiniResult<Value> {
    use WorkOrderStatus::*;
    let (mut w, s) = load(tx, user, id)?;
    let was = w.status;
    let now = now_ms();
    let from = workspace(tx, &w.from_workspace_id)?;
    let to = workspace(tx, &w.to_workspace_id)?;
    let repeated = |tx: &mut Tx<'_>, w: &WorkOrderRow| -> MiniResult<Value> {
        Ok(json!({"order": view(tx, user, w, &s)?, "repeated": true}))
    };
    let settled = |what: &str| conflict(format!("This work order is already {was}; it can no longer be {what}."));

    let note = match step {
        "withdraw" => {
            let own = w.requested_by == user.id && in_ws(tx, user, Perm::WriteTasks, &from.id)?;
            if !own && !leads(tx, user, &from)? {
                return Err(MiniError::forbidden("Only the requester or their team's lead can withdraw this work order."));
            }
            if was == Withdrawn {
                return repeated(tx, &w);
            }
            if !was.is_open() {
                return Err(settled("withdrawn"));
            }
            w.status = Withdrawn;
            optional_text("note", input.note)?
        }
        "answer" => {
            if !in_ws(tx, user, Perm::WriteTasks, &from.id)? {
                return Err(MiniError::forbidden("Only the requesting team can answer a question on this work order."));
            }
            if was != Clarifying {
                return Err(conflict("There is no open question on this work order."));
            }
            w.status = Submitted;
            Some(required_text("note", input.note)?)
        }
        "clarify" | "accept" | "decline" => {
            if !leads(tx, user, &to)? {
                return Err(MiniError::forbidden("Only a lead of the receiving team can decide this work order."));
            }
            let target = match step {
                "accept" => Accepted,
                "decline" => Declined,
                _ => Clarifying,
            };
            if was == target && (target == Clarifying || w.decided_by.as_deref() == Some(user.id.as_str())) {
                return repeated(tx, &w);
            }
            if !was.is_open() {
                return Err(settled(if target == Declined { "declined" } else { "accepted" }));
            }
            if target == Accepted && tx.active_goal_hold(&w.id)?.is_some() {
                return Err(conflict("This request is held for goal review. Release its acceptance hold before accepting."));
            }
            w.status = target;
            match target {
                Clarifying => Some(required_text("note", input.note)?),
                Declined => {
                    let reason = required_text("note", input.note)?;
                    w.decided_by = Some(user.id.clone());
                    w.decided_at = Some(now);
                    Some(reason)
                }
                _ => {
                    let owner_id = input.owner.as_deref().map(str::trim).filter(|o| !o.is_empty()).unwrap_or(&user.id);
                    let owner = tx.user_by_id(owner_id)?;
                    let fits = match &owner {
                        Some(o) => in_ws(tx, o, Perm::WriteTasks, &to.id)?,
                        None => false,
                    };
                    if !fits {
                        return Err(MiniError::invalid(
                            "The accountable person must be a member of the receiving team who can work on its tasks.",
                        ));
                    }
                    if let Some(bot_id) = input.bot.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
                        let registered = tx.bot_by_id(bot_id)?.is_some_and(|b| {
                            b.org_id == w.org_id && b.workspace_id.as_ref().is_none_or(|ws| *ws == to.id)
                        });
                        if !registered {
                            return Err(MiniError::invalid("That Agent is not registered for the receiving team."));
                        }
                        w.bot_id = Some(bot_id.to_string());
                    }
                    w.owner_user_id = Some(owner_id.to_string());
                    w.decided_by = Some(user.id.clone());
                    w.decided_at = Some(now);
                    optional_text("note", input.note)?
                }
            }
        }
        "deliver" => {
            let owns = w.owner_user_id.as_deref() == Some(user.id.as_str())
                && in_ws(tx, user, Perm::WriteTasks, &to.id)?;
            if !owns && !leads(tx, user, &to)? {
                return Err(MiniError::forbidden(
                    "Only the accountable person or a lead of the receiving team can deliver this work order.",
                ));
            }
            if was == Delivered && w.result.as_ref().is_some_and(|r| r.delivered_by == user.id) {
                return repeated(tx, &w);
            }
            if was != Accepted {
                return Err(conflict(format!("This work order is {was}; only accepted work can be delivered.")));
            }
            // With an agreed contract the asking team's reviewer closes the order, not the team that did the work.
            if super::deliverable::governs(tx, &w.id)? {
                return Err(conflict(
                    "This work order has an agreed contract. Submit the delivery for review; it is delivered when the reviewer accepts it.",
                ));
            }
            w.result = Some(WorkOrderResult {
                summary: required_text("summary", input.summary)?,
                links: clean_links(input.links)?,
                delivered_by: user.id.clone(),
                delivered_at: now,
            });
            w.status = Delivered;
            optional_text("note", input.note)?
        }
        _ => return Err(MiniError::not_found("Unknown work order step.")),
    };

    w.history.push(WorkOrderEvent { at: now, by: user.id.clone(), action: step.to_string(), note });
    w.updated_at = now;
    if !tx.update_work_order(&w, was)? {
        return Err(conflict("Someone else changed this work order first. Reload it and try again."));
    }
    audit(
        tx,
        Some(&w.org_id),
        Some(user),
        &format!("work_order.{step}"),
        "work_order",
        &w.id,
        json!({"from": w.from_workspace_id, "to": w.to_workspace_id, "status": w.status}),
    )?;
    Ok(json!({"order": view(tx, user, &w, &s)?}))
}
