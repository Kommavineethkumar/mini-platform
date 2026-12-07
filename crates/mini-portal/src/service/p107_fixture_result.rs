//! The only publishable dispatch result is one fixed, completed numeric fixture.
//! Never publish the runner response, job ID, pool policy or private approval.
use super::{
    conflict, current_approval_matches, dispatch_for_order, hash_token, order_scene,
    receiving_lead, valid_id, ConfirmControl, Dispatch, FIXTURE, KIND,
};
use crate::{
    compute_pool,
    model::{User, WorkOrderRow, WorkOrderStatus},
    store::Tx,
};
use mini_contract::{MiniError, MiniResult};
use serde_json::{json, Value};

pub struct Publication {
    pub job: String,
    pub actor: String,
    pub request: String,
    pub binding: String,
    pub approval_revision: i64,
    pub sum: i64,
    pub observed_at: i64,
    pub published_at: i64,
}

impl Publication {
    fn shared_id(&self) -> String {
        format!("fr_{}", hash_token(&format!("p107-result:{}", self.job)))
    }

    fn shared(&self, d: &Dispatch) -> Value {
        json!({
            "publicationId":self.shared_id(),
            "dispatchId":d.shared_id(), "kind":"fixture_sum", "sum":self.sum,
            "verification":"matches_fixed_fixture", "observedAt":self.observed_at, "sharedAt":self.published_at,
        })
    }

    fn receipt(&self, d: &Dispatch) -> Value {
        json!({"workOrderId":d.order, "dispatchId":d.shared_id(), "requestId":self.request,
            "reviewBinding":self.binding, "approvalRevision":self.approval_revision, "result":self.shared(d),
            "action":"share-result", "runningWorkAffected":false, "transitionedTo":"shared"})
    }
}

struct ReviewedResult {
    sum: i64,
    observed_at: i64,
    approval_revision: i64,
    binding: String,
}

fn review(
    tx: &mut dyn Tx,
    user: &User,
    order: &WorkOrderRow,
    d: &Dispatch,
) -> MiniResult<ReviewedResult> {
    if order.status != WorkOrderStatus::Accepted {
        return Err(conflict(
            "Only an accepted work order can publish a new test result.",
        ));
    }
    let missing = || conflict("No completed result matches this fixed test dispatch.");
    let job = tx
        .pool()
        .job_get(&d.job)?
        .filter(|j| {
            j.kind == KIND
                && j.team_org_id == order.org_id
                && j.submitted_by == d.actor
                && j.state == "done"
                && j.attempts == 1
                && j.error.is_none()
                && j.runner_id.is_none()
                && j.lease_hash.is_none()
                && j.lease_expires_at.is_none()
        })
        .ok_or_else(missing)?;
    let observed_at = job
        .finished_at
        .filter(|ended| job.started_at.is_some_and(|start| *ended >= start))
        .ok_or_else(missing)?;
    if !current_approval_matches(tx, d, &job)? {
        return Err(conflict(
            "The completed test job belongs to an earlier review and cannot be newly shared.",
        ));
    }
    let raw = job.result.as_deref().ok_or_else(missing)?;
    let actual: Value = serde_json::from_str(raw).map_err(|_| missing())?;
    let input = json!({"op":"sum","values":[2,3,5]});
    let input_text = input.to_string();
    if job.input != input_text {
        return Err(missing());
    }
    let expected = compute_pool::run_fixture(KIND, &input).map_err(|_| missing())?;
    let sum = expected["value"].as_f64().ok_or_else(missing)?;
    if !actual.as_object().is_some_and(|result| {
        result.len() == 1 && result.get("value").and_then(Value::as_f64) == Some(sum)
    }) {
        return Err(missing());
    }
    let current = tx.latest_fixture_review(&job.id)?;
    let (approval_revision, contract) = current
        .as_ref()
        .map(|r| (r.revision, r.contract_binding.as_str()))
        .unwrap_or((0, d.binding.as_str()));
    let binding = hash_token(
        &json!([
            1,
            "share-fixture-result",
            &user.id,
            &order.id,
            &order.org_id,
            &order.from_workspace_id,
            &order.to_workspace_id,
            order.updated_at,
            order.decided_at,
            &order.owner_user_id,
            order.history.len(),
            &job.id,
            &job.pool_id,
            job.started_at,
            observed_at,
            job.attempts,
            &job.input_hash,
            hash_token(raw),
            approval_revision,
            contract,
            FIXTURE,
            sum
        ])
        .to_string(),
    );
    Ok(ReviewedResult {
        sum: sum as i64,
        observed_at,
        approval_revision,
        binding,
    })
}

pub fn preview(tx: &mut dyn Tx, user: &User, order: &str) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    if tx.fixture_result_publication(&d.job)?.is_some() {
        return Err(conflict(
            "This test result has already been shared with the requesting team.",
        ));
    }
    let r = review(tx, user, &scene.order, &d)?;
    Ok(
        json!({"workOrderId":order, "dispatchId":d.shared_id(), "reviewBinding":r.binding,
        "approvalRevision":r.approval_revision, "requestingWorkspaceId":scene.consuming.id,
        "result":{"kind":"fixture_sum","sum":r.sum,"verification":"matches_fixed_fixture","observedAt":r.observed_at},
        "published":false,"grantsAccess":false, "action":"share-result", "runningWorkAffected":false}),
    )
}

pub fn publish(
    tx: &mut dyn Tx,
    user: &User,
    order: &str,
    input: ConfirmControl,
    now: i64,
) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    if !valid_id(&input.request_id)
        || input.review_binding.len() != 64
        || !input.review_binding.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err(MiniError::invalid(
            "Choose an exact result review and request ID.",
        ));
    }
    if d.shared_id() != input.dispatch_id {
        return Err(conflict(
            "The reviewed test result does not match this work order.",
        ));
    }
    if let Some(saved) = tx.fixture_result_publication(&d.job)? {
        if saved.actor == user.id
            && saved.request == input.request_id
            && saved.binding == input.review_binding
        {
            return Ok(saved.receipt(&d));
        }
        return Err(conflict(
            "This test result has already been shared with the requesting team.",
        ));
    }
    let r = review(tx, user, &scene.order, &d)?;
    if r.binding != input.review_binding {
        return Err(conflict(
            "The result or work order changed. Review it again before sharing.",
        ));
    }
    let row = Publication {
        job: d.job.clone(),
        actor: user.id.clone(),
        request: input.request_id,
        binding: r.binding,
        approval_revision: r.approval_revision,
        sum: r.sum,
        observed_at: r.observed_at,
        published_at: now,
    };
    tx.insert_fixture_result_publication(&row)?;
    Ok(row.receipt(&d))
}

pub fn receipt(tx: &mut dyn Tx, user: &User, order: &str, request: &str) -> MiniResult<Value> {
    receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    let saved = tx
        .fixture_result_publication(&d.job)?
        .filter(|p| p.actor == user.id && p.request == request)
        .ok_or_else(|| {
            MiniError::not_found("No matching fixture result share has been confirmed.")
        })?;
    Ok(saved.receipt(&d))
}

/// Use only after the caller authorizes the exact work order. This exposes
/// the immutable publication, never a private runner result.
pub(crate) fn published_for_order(tx: &mut dyn Tx, order: &str) -> MiniResult<Option<Value>> {
    Ok(match tx.fixture_dispatch_for_order(order)? {
        Some(d) => tx.fixture_result_publication(&d.job)?.map(|p| p.shared(&d)),
        None => None,
    })
}

/// Only after timeline authorization for this exact order. A completed but unshared job has no milestone.
pub(crate) fn append_timeline(
    tx: &mut dyn Tx, order: &str, events: &mut Vec<crate::service::work_orders::timeline::Event>,
) -> MiniResult<()> {
    use crate::service::work_orders::timeline::{Event, Source};
    let Some(dispatch) = tx.fixture_dispatch_for_order(order)? else { return Ok(()); };
    let Some(result) = tx.fixture_result_publication(&dispatch.job)? else { return Ok(()); };
    events.push(Event {
        at: result.published_at, source: Source::FixtureResult, record: result.shared_id(), actor: None,
        step: "fixture_result_shared", sequence: 0, revision: None, phase: 0, certainty: "recorded", state: None,
    });
    Ok(())
}

pub fn shared(tx: &mut dyn Tx, user: &User, order: &str) -> MiniResult<Value> {
    order_scene(tx, user, order)?;
    Ok(json!({"workOrderId":order,"result":published_for_order(tx, order)?}))
}
