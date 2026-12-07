//! Private offers to move accountability for one order. Saving an offer does not assign it,
//! start a run or move approvals, data or credentials to the nominee.
use super::{assignment_preflight_for, assignment_review_scene, in_ws, leads, load, request_key, workspace};
use crate::model::{MemberScope, User, WorkOrderEvent, WorkOrderRow};
use crate::perm::Perm;
use crate::service::{audit, conflict};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

const OFFER_TTL_MS: i64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone)]
pub struct Offer {
    pub id: String,
    pub order: String,
    pub lead: String,
    pub nominee: String,
    pub request: String,
    pub review_binding: String,
    pub created_at: i64,
    pub expires_at: i64,
    pub state: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Confirm {
    nominee_id: String,
    request_id: String,
    review_binding: String,
    confirmed_no_known_active_work: bool,
}

fn view(row: &Offer, now: i64) -> Value {
    let state = if row.state == "offered" && row.expires_at <= now { "expired" } else { &row.state };
    json!({"id":row.id, "workOrderId":row.order, "nomineeId":row.nominee,
        "proposedBy":row.lead, "state":state, "createdAt":row.created_at, "expiresAt":row.expires_at})
}

pub fn confirm(tx: &mut dyn Tx, user: &User, id: &str, input: Confirm) -> MiniResult<Value> {
    let (order, receiving) = assignment_review_scene(tx, user, id)?;
    let request = request_key(Some(&input.request_id))?.ok_or_else(|| MiniError::invalid("Missing offer request ID."))?;
    let nominee = input.nominee_id.trim();
    if nominee == user.id || !input.confirmed_no_known_active_work {
        return Err(MiniError::invalid("Choose another receiving teammate and explicitly confirm you reviewed active work."));
    }
    let now = now_ms();
    if let Some(existing) = tx.assignment_offer_receipt(id, &user.id, request)? {
        if existing.nominee != nominee || existing.review_binding != input.review_binding {
            return Err(conflict("This request already saved a different offer."));
        }
        return Ok(json!({"offer":view(&existing, now), "repeated":true}));
    }
    let preflight = assignment_preflight_for(tx, user, &order, &receiving, nominee)?;
    if preflight["reviewBinding"].as_str() != Some(input.review_binding.as_str()) {
        return Err(conflict("The assignment review changed. Check this order and teammate again."));
    }
    if tx.has_open_assignment_offer(id, now)? {
        return Err(conflict("A handoff offer is already waiting on this order."));
    }
    let row = Offer {
        id:new_id("wao"), order:order.id, lead:user.id.clone(), nominee:nominee.into(),
        request:request.into(), review_binding:input.review_binding, created_at:now,
        expires_at:now + OFFER_TTL_MS, state:"offered".into(),
    };
    // Both checks and the insert are in Portal's write transaction. Nothing updates the order.
    tx.insert_assignment_offer(&row)?;
    Ok(json!({"offer":view(&row, now),"repeated":false}))
}

pub fn receipt(tx: &mut dyn Tx, user: &User, id: &str, request: &str) -> MiniResult<Value> {
    assignment_review_scene(tx, user, id)?;
    let Some(request) = request_key(Some(request))? else { return Err(MiniError::invalid("Missing offer request ID.")); };
    let offer = tx.assignment_offer_receipt(id, &user.id, request)?;
    Ok(json!({"offer":offer.as_ref().map(|row| view(row, now_ms()))}))
}

pub fn read(tx: &mut dyn Tx, user: &User, id: &str, offer: &str) -> MiniResult<Value> {
    let missing = || MiniError::not_found("Handoff offer not found.");
    let (order, _) = load(tx, user, id)?;
    let row = tx.assignment_offer(id, offer)?.ok_or_else(missing)?;
    if user.id == row.lead {
        assignment_review_scene(tx, user, id)?;
    } else if user.id != row.nominee
        || tx.scope_member_role(MemberScope::Workspace, &order.to_workspace_id, &user.id)?.is_none()
        || !in_ws(tx, user, Perm::WriteTasks, &order.to_workspace_id)?
    {
        return Err(missing());
    }
    Ok(json!({"offer":view(&row, now_ms())}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Accept { confirmed: bool }

/// Change only accountability on the exact accepted order. The original lead's review must
/// still match in this write transaction, including any fixture that appeared after the offer.
pub fn accept(tx: &mut dyn Tx, user: &User, id: &str, offer: &str, input: Accept) -> MiniResult<Value> {
    let missing = || MiniError::not_found("Handoff offer not found.");
    let (mut order, _) = load(tx, user, id)?;
    let mut row = tx.assignment_offer(id, offer)?.ok_or_else(missing)?;
    if user.id != row.nominee
        || tx.scope_member_role(MemberScope::Workspace, &order.to_workspace_id, &user.id)?.is_none()
        || !in_ws(tx, user, Perm::WriteTasks, &order.to_workspace_id)?
    {
        return Err(missing());
    }
    if !input.confirmed { return Err(MiniError::invalid("Confirm the handoff before accepting.")); }
    let now = now_ms();
    if row.state == "accepted" { return Ok(json!({"offer":view(&row,now),"repeated":true})); }
    if row.state != "offered" || row.expires_at <= now {
        return Err(conflict("This handoff offer is no longer open."));
    }

    let changed = || conflict("This work order changed since the offer was reviewed. Ask the receiving lead to review it again.");
    let lead = tx.user_by_id(&row.lead)?.ok_or_else(changed)?;
    let (_, receiving) = assignment_review_scene(tx, &lead, id).map_err(|error| {
        if matches!(error.code, ErrorCode::NotFound | ErrorCode::Forbidden) { changed() } else { error }
    })?;
    let preflight = assignment_preflight_for(tx, &lead, &order, &receiving, &row.nominee)?;
    if preflight["reviewBinding"].as_str() != Some(row.review_binding.as_str()) { return Err(changed()); }

    // The offer and order updates are atomic. Any failure rolls both back.
    if !tx.accept_assignment_offer(id, offer, &user.id, now)? { return Err(changed()); }
    order.owner_user_id = Some(user.id.clone());
    order.updated_at = now;
    order.history.push(WorkOrderEvent { at:now, by:user.id.clone(), action:"assignment_transferred".into(), note:None });
    if !tx.update_work_order(&order, order.status)? { return Err(changed()); }
    audit(tx, Some(&order.org_id), Some(user), "work_order.assignment_transferred", "work_order", id,
        json!({"receivingWorkspace":order.to_workspace_id}))?;
    row.state = "accepted".into();
    Ok(json!({"offer":view(&row,now),"repeated":false}))
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DismissAction { Withdraw, Decline }

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Dismiss { action: DismissAction, confirmed: bool }

/// Close only the private offer. Even when its original review went stale, do not touch the order.
pub fn dismiss(tx: &mut dyn Tx, user: &User, id: &str, offer: &str, input: Dismiss) -> MiniResult<Value> {
    let missing = || MiniError::not_found("Handoff offer not found.");
    let (order, _) = load(tx, user, id)?;
    let mut row = tx.assignment_offer(id, offer)?.ok_or_else(missing)?;
    let state = match input.action {
        DismissAction::Withdraw => {
            if user.id != row.lead { return Err(missing()); }
            assignment_review_scene(tx,user,id)?;
            "withdrawn"
        }
        DismissAction::Decline => {
            if user.id != row.nominee
                || tx.scope_member_role(MemberScope::Workspace, &order.to_workspace_id, &user.id)?.is_none()
                || !in_ws(tx, user, Perm::WriteTasks, &order.to_workspace_id)?
            {
                return Err(missing());
            }
            "declined"
        }
    };
    if !input.confirmed { return Err(MiniError::invalid("Confirm the handoff decision before continuing.")); }
    let now = now_ms();
    if row.state == state { return Ok(json!({"offer":view(&row,now),"repeated":true})); }
    if row.state != "offered" || row.expires_at <= now || !tx.dismiss_assignment_offer(id,offer,state,now)? {
        return Err(conflict("This handoff offer is no longer open."));
    }
    row.state = state.into();
    Ok(json!({"offer":view(&row,now),"repeated":false}))
}

/// Include private handoff details only in the authenticated receiving actor's projection.
pub(super) fn add_timeline_status(tx: &mut dyn Tx, user: &User, order: &WorkOrderRow, out: &mut Value) -> MiniResult<()> {
    let receiving = &order.to_workspace_id;
    if !in_ws(tx, user, Perm::WriteTasks, receiving)? { return Ok(()); }
    if let Some(offer) = tx.recent_assignment_offer(&order.id, &user.id, true)? {
        if tx.scope_member_role(MemberScope::Workspace, receiving, &user.id)?.is_some() {
            out["incomingAssignmentOffer"] = view(&offer,now_ms());
            out["canDismissAssignmentOffers"] = json!(true);
        }
    }
    if let Some(offer) = tx.recent_assignment_offer(&order.id, &user.id, false)? {
        let team = workspace(tx,receiving)?;
        if leads(tx,user,&team)? {
            out["canRecoverAssignmentOffer"] = json!(true);
            out["outgoingAssignmentOffer"] = view(&offer,now_ms());
            out["canDismissAssignmentOffers"] = json!(true);
        }
    }
    Ok(())
}
