//! Hold the acceptance of a specific, not-yet-accepted cross-team request.
//! Work order IDs are not Agent Task or Compute Pool job IDs. This never
//! pauses an entire workspace, claims a job, or stops running work.
use super::{eligible_share, hidden, review_state, Share};
use crate::{
    model::{User, WorkOrderRow},
    perm::Perm,
    service::{
        audit, conflict, hash_token,
        work_orders::{in_ws, leads, workspace},
    },
    store::Tx,
};
use mini_contract::{new_id, now_ms, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

pub struct Hold {
    pub id: String,
    pub order: String,
    pub share: String,
    pub actor: String,
    pub binding: String,
    pub created_at: i64,
    pub released_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Confirm {
    hold_binding: String,
}

fn view(h: &Hold) -> Value {
    json!({"holdId":h.id,"workOrderId":h.order,"createdAt":h.created_at,"releasedAt":h.released_at,
        "scope":"new_acceptance_only","runningWorkStopped":false})
}

fn selected(tx: &mut dyn Tx, share: &Share, order: &str) -> MiniResult<WorkOrderRow> {
    if !share.projection["impact"]
        .as_array()
        .is_some_and(|rows| rows.iter().any(|r| r["workOrderId"] == order))
    {
        return Err(hidden());
    }
    tx.work_order_by_id(order)?
        .filter(|r| r.from_workspace_id == share.requester && r.to_workspace_id == share.recipient)
        .ok_or_else(hidden)
}

fn binding(tx: &mut dyn Tx, user: &User, share: &Share, row: &WorkOrderRow) -> MiniResult<String> {
    if !row.status.is_open() {
        return Err(conflict(
            "Only a request that has not been accepted can be held.",
        ));
    }
    let (_current, review) = review_state(tx, user, share)?;
    let review = review.ok_or_else(|| {
        conflict("The proposal or its work changed. Review a fresh share before placing a hold.")
    })?;
    let last_released = tx.last_released_goal_hold(&row.id)?;
    Ok(hash_token(
        &json!([
            1,
            "goal-acceptance-hold",
            review,
            row.id,
            row.status,
            row.updated_at,
            row.history.len(),
            last_released
        ])
        .to_string(),
    ))
}

pub fn preview(
    tx: &mut dyn Tx,
    user: &User,
    recipient: &str,
    share: &str,
    order: &str,
) -> MiniResult<Value> {
    let (s, _) = eligible_share(tx, user, recipient, share)?;
    let row = selected(tx, &s, order)?;
    if let Some(active) = tx.active_goal_hold(order)? {
        return Ok(
            json!({"workOrderId":row.id,"proposalRevision":s.revision,"workOrderStatus":row.status,"activeHold":view(&active)}),
        );
    }
    let exact = binding(tx, user, &s, &row)?;
    Ok(
        json!({"workOrderId":row.id,"proposalRevision":s.revision,"workOrderStatus":row.status,"holdBinding":exact,
        "scope":"new_acceptance_only","runningWorkStopped":false}),
    )
}

pub fn place(
    tx: &mut dyn Tx,
    user: &User,
    recipient: &str,
    share: &str,
    order: &str,
    body: Confirm,
) -> MiniResult<Value> {
    let (s, org) = eligible_share(tx, user, recipient, share)?;
    let row = selected(tx, &s, order)?;
    if let Some(prior) = tx
        .goal_hold_by_binding(&body.hold_binding)?
        .filter(|h| h.order == row.id && h.share == s.id && h.actor == user.id)
    {
        return Ok(view(&prior));
    }
    if tx.active_goal_hold(order)?.is_some() {
        return Err(conflict("This work order already has an acceptance hold."));
    }
    let exact = binding(tx, user, &s, &row)?;
    if exact != body.hold_binding {
        return Err(conflict("Review this exact request before placing a hold."));
    }
    let hold = Hold {
        id: new_id("goh"),
        order: row.id,
        share: s.id,
        actor: user.id.clone(),
        binding: exact,
        created_at: now_ms(),
        released_at: None,
    };
    tx.insert_goal_hold(&hold)?;
    audit(
        tx,
        Some(&org),
        Some(user),
        "portfolio.goal.acceptance_hold",
        "work_order",
        order,
        json!({"holdId":hold.id,"shareId":hold.share}),
    )?;
    Ok(view(&hold))
}

pub(super) fn controls(
    tx: &mut dyn Tx,
    share: &Share,
    current_and_fresh: bool,
) -> MiniResult<Value> {
    let mut out = Vec::new();
    for item in share.projection["impact"].as_array().ok_or_else(hidden)? {
        let id = item["workOrderId"].as_str().ok_or_else(hidden)?;
        if let Some(row) = tx.work_order_by_id(id)?.filter(|o| {
            o.from_workspace_id == share.requester && o.to_workspace_id == share.recipient
        }) {
            let hold = tx.active_goal_hold(id)?;
            out.push(json!({"workOrderId":id,"canReviewHold":current_and_fresh && row.status.is_open() && hold.is_none(),
                "activeHold":hold.as_ref().map(view)}));
        }
    }
    Ok(json!(out))
}

pub fn placed_receipt(
    tx: &mut dyn Tx,
    user: &User,
    recipient: &str,
    share: &str,
    order: &str,
    binding: &str,
) -> MiniResult<Value> {
    let (s, _) = eligible_share(tx, user, recipient, share)?;
    let row = selected(tx, &s, order)?;
    let hold = tx
        .goal_hold_by_binding(binding)?
        .filter(|h| h.order == row.id && h.share == s.id && h.actor == user.id)
        .ok_or_else(hidden)?;
    Ok(view(&hold))
}

pub fn read_receipt(tx: &mut dyn Tx, user: &User, order: &str, id: &str) -> MiniResult<Value> {
    let row = tx.work_order_by_id(order)?.ok_or_else(hidden)?;
    let recipient = workspace(tx, &row.to_workspace_id)?;
    if !in_ws(tx, user, Perm::WriteTasks, &recipient.id)? || !leads(tx, user, &recipient)? {
        return Err(hidden());
    }
    let hold = tx
        .goal_hold(id)?
        .filter(|h| h.order == row.id)
        .ok_or_else(hidden)?;
    Ok(view(&hold))
}

pub fn release(tx: &mut dyn Tx, user: &User, order: &str, id: &str) -> MiniResult<Value> {
    let row = tx.work_order_by_id(order)?.ok_or_else(hidden)?;
    let recipient = workspace(tx, &row.to_workspace_id)?;
    if !in_ws(tx, user, Perm::WriteTasks, &recipient.id)? || !leads(tx, user, &recipient)? {
        return Err(hidden());
    }
    let mut hold = tx
        .goal_hold(id)?
        .filter(|h| h.order == row.id)
        .ok_or_else(hidden)?;
    if hold.released_at.is_some() {
        return Ok(view(&hold));
    }
    let now = now_ms();
    tx.release_goal_hold(id, now)?;
    hold.released_at = Some(now);
    audit(
        tx,
        Some(&row.org_id),
        Some(user),
        "portfolio.goal.acceptance_hold_released",
        "work_order",
        order,
        json!({"holdId":hold.id}),
    )?;
    Ok(view(&hold))
}
