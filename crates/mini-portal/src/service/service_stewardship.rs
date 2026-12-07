//! Human acceptance for changing a listing's stewardship. No work order, bot or authorization is transferred.
use super::{assignee_task_access, current, lead_workspace, save};
use crate::model::{MemberScope, User, WorkOrderStatus};
use crate::perm::{self, Perm, Target};
use crate::service::{audit, conflict, p107_fixture_dispatch, work_orders::{fixture_requires_assignment_review, leads, workspace}};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Debug, Clone)]
pub struct Transfer {
    pub id: String,
    pub service: String,
    pub workspace: String,
    pub proposer: String,
    pub nominee: String,
    pub revision: i64,
    pub state: String,
    pub accepted_revision: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Offer { to_user_id: String, expected_revision: i64 }

fn view(offer: &Transfer) -> Value {
    json!({"id":offer.id,"serviceId":offer.service,"workspaceId":offer.workspace,"proposedBy":offer.proposer,
        "toUserId":offer.nominee,"listingRevision":offer.revision,"state":offer.state,"acceptedRevision":offer.accepted_revision})
}

const WORK_REVIEW_LIMIT: usize = 100;

fn impact(tx: &mut dyn Tx, w: &str, service: &str, include_review: bool) -> MiniResult<(Value, Option<Value>)> {
    let (mut awaiting, mut accepted, mut checked) = (0, 0usize, 0usize);
    let (mut assignment, mut execution) = (0, 0);
    let now = now_ms();
    for order in tx.work_orders_for_workspace(w)? {
        if order.to_workspace_id != w || !(order.status.is_open() || order.status == WorkOrderStatus::Accepted) { continue; }
        if !tx.work_order_service(&order.id)?.is_some_and(|s| s.id == service) { continue; }
        if order.status != WorkOrderStatus::Accepted { awaiting += 1; continue; }
        accepted += 1;
        if !include_review || checked >= WORK_REVIEW_LIMIT { continue; }
        checked += 1;
        if assignee_task_access(tx, &order)? != "can_write_tasks" { assignment += 1; }
        let fixture = p107_fixture_dispatch::shared_status(tx, &order, now)?;
        if order.bot_id.is_some() || fixture_requires_assignment_review(fixture.as_ref().and_then(|v| v["state"].as_str())) {
            execution += 1;
        }
    }
    let review = include_review.then(|| json!({
        "acceptedChecked":checked,"acceptedUnchecked":accepted - checked,
        "assignmentNeedsReview":assignment,"knownExecutionNeedsReview":execution,"privateExecution":"not_observed"
    }));
    Ok((json!({"awaitingDecision":awaiting,"accepted":accepted,"existingWorkChanges":false}),review))
}

pub fn offer(tx: &mut dyn Tx, user: &User, ws: &str, service: &str, input: Offer) -> MiniResult<Value> {
    let row = current(tx, user, ws, service, input.expected_revision)?;
    let team = workspace(tx, ws)?;
    if row.owner_id == input.to_user_id || user.id == input.to_user_id {
        return Err(MiniError::invalid("Choose a different team lead to receive the listing."));
    }
    let nominee = tx.user_by_id(&input.to_user_id)?.ok_or_else(|| MiniError::invalid("Choose an eligible team lead."))?;
    if !leads(tx, &nominee, &team)? { return Err(MiniError::invalid("The recipient must already be a lead of this team.")); }
    if tx.latest_service_transfer(service)?.is_some_and(|t| t.state == "offered") {
        return Err(conflict("A stewardship offer is already waiting. Cancel it before making another."));
    }
    let transfer = Transfer { id:new_id("stf"),service:row.id,workspace:team.id,proposer:user.id.clone(),
        nominee:nominee.id,revision:row.revision,state:"offered".into(),accepted_revision:None };
    tx.insert_service_transfer(&transfer)?;
    audit(tx, Some(&row.org_id), Some(user), "agent_service.stewardship.offer", "agent_service", &transfer.service,
        json!({"transferId":transfer.id,"toUserId":transfer.nominee,"listingRevision":row.revision}))?;
    Ok(json!({"transfer":view(&transfer),"impact":impact(tx, ws, service, false)?.0}))
}

pub fn read(tx: &mut dyn Tx, user: &User, ws: &str, service: &str) -> MiniResult<Value> {
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.into()))?;
    let team = workspace(tx, ws)?;
    let lead = leads(tx, user, &team)?;
    let visible = tx.latest_service_transfer(service)?.filter(|r| r.workspace == ws && (lead || r.nominee == user.id));
    if !lead && visible.is_none() { return Ok(json!({"transfer":null})); }
    let current = tx.latest_service(service)?.filter(|row| row.workspace_id == ws && row.org_id == team.org_id)
        .ok_or_else(|| MiniError::not_found("Service not found."))?;
    let mut nominees = Vec::new();
    if lead && !current.retired {
        let mut ids: Vec<_> = tx.scope_members(MemberScope::Workspace, ws)?.into_iter().map(|m| m.user_id).collect();
        ids.extend(team.lead_user_id.iter().cloned());
        ids.sort();
        ids.dedup();
        for id in ids {
            if id == user.id || id == current.owner_id { continue; }
            if let Some(candidate) = tx.user_by_id(&id)? {
                if leads(tx, &candidate, &team)? {
                    nominees.push(json!({"id":candidate.id,"name":candidate.name}));
                }
            }
        }
    }
    let ready = visible.as_ref().is_some_and(|t| t.state == "offered" && !current.retired && current.revision == t.revision);
    let (counts, review) = impact(tx, ws, service, lead)?;
    let mut response = json!({"transfer":visible.as_ref().map(view), "nominees":nominees, "revision":current.revision,
        "impact":counts,"canAccept":ready && lead && visible.as_ref().is_some_and(|t| user.id == t.nominee),
        "stale":visible.as_ref().is_some_and(|t| t.state == "offered" && !ready)});
    if let Some(review) = review { response["workReview"] = review; }
    Ok(response)
}

/// Read one offer privately as its nominated recipient, even after a later offer supersedes it.
pub fn receipt(tx: &mut dyn Tx, user: &User, ws: &str, service: &str, id: &str) -> MiniResult<Value> {
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.into()))?;
    let offer = tx.service_transfer(id)?
        .filter(|t| t.workspace == ws && t.service == service && t.nominee == user.id)
        .ok_or_else(|| MiniError::not_found("Stewardship offer not found."))?;
    Ok(json!({"transfer":view(&offer)}))
}

pub fn settle(tx: &mut dyn Tx, user: &User, ws: &str, service: &str, id: &str, action: &str) -> MiniResult<Value> {
    perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.into()))?;
    let team = workspace(tx, ws)?;
    let mut offer = tx.service_transfer(id)?.filter(|t| t.workspace == ws && t.service == service)
        .ok_or_else(|| MiniError::not_found("Stewardship offer not found."))?;
    let next = match action {
        "accept" if offer.nominee == user.id && leads(tx, user, &team)? => "accepted",
        "decline" if offer.nominee == user.id => "declined",
        "cancel" => { lead_workspace(tx, user, ws)?; "cancelled" }
        _ => return Err(MiniError::not_found("Stewardship offer not found or unavailable to you.")),
    };
    if offer.state == next { return Ok(json!({"transfer":view(&offer),"repeated":true})); }
    if offer.state != "offered" { return Err(conflict("This offer is no longer open.")); }

    if next == "accepted" {
        // Recheck current listing and current human authority in this same immediate transaction.
        let mut row = current(tx, user, ws, service, offer.revision)?;
        row.owner_id = user.id.clone();
        row.revision += 1;
        row.created_at = now_ms();
        offer.accepted_revision = Some(row.revision);
        save(tx, user, row, "agent_service.stewardship.accept")?;
    } else {
        audit(tx, Some(&team.org_id), Some(user), "agent_service.stewardship.close", "agent_service", service,
            json!({"transferId":offer.id,"state":next}))?;
    }
    offer.state = next.into();
    if !tx.settle_service_transfer(&offer)? { return Err(conflict("This offer is no longer open.")); }
    Ok(json!({"transfer":view(&offer),"repeated":false}))
}
