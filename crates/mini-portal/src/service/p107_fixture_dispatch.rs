//! P107 reviewed dispatch for one built-in numeric fixture. Review grants
//! neither job admission nor permission; confirm and claim recheck the binding.
use super::{
    boundary_release::order_scene, conflict, hash_token, portfolio::goal_change::team_review,
};
use crate::{
    compute_pool,
    model::{User, WorkOrderRow, WorkOrderStatus},
    store::Tx,
};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[path = "p107_fixture_result.rs"]
pub mod result;

const FIXTURE: &str = "three-counts-v1";
const KIND: &str = "data.summarize";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Draft {
    pool_id: String,
    fixture_id: String,
    goal_review_id: Option<String>,
}

fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn receiving_lead(
    tx: &mut dyn Tx,
    user: &User,
    order: &str,
) -> MiniResult<super::boundary_release::Scene> {
    let scene = order_scene(tx, user, order)?;
    if !scene.leads_producing || !scene.writes_producing {
        return Err(MiniError::not_found("Fixture dispatch not found."));
    }
    Ok(scene)
}

pub fn choices(tx: &mut dyn Tx, user: &User, order: &str) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    if scene.order.status != WorkOrderStatus::Accepted
        || tx.fixture_dispatch_for_order(order)?.is_some()
    {
        return Err(conflict(
            "Only an accepted work order without a dispatch can choose a test pool.",
        ));
    }
    crate::perm::require(
        tx,
        user,
        crate::perm::Perm::UseGateway,
        &crate::perm::Target::Org(scene.order.org_id.clone()),
    )?;
    const LIMIT: usize = 50;
    let choices = tx
        .pool()
        .fixture_pool_choices(&scene.order.org_id, LIMIT as i64 + 1)?;
    let items: Vec<_> = choices
        .iter()
        .take(LIMIT)
        .map(|(id, name)| json!({"id":id,"name":name}))
        .collect();
    Ok(json!({"workOrderId":order,"fixtureId":FIXTURE,"pools":items,"more":choices.len()>LIMIT}))
}

pub fn preview(tx: &mut dyn Tx, user: &User, order: &str, draft: Draft) -> MiniResult<Value> {
    let (view, _, _) = contract(tx, user, order, &draft)?;
    if tx.fixture_dispatch_for_order(order)?.is_some() {
        return Err(conflict(
            "This work order already has a reviewed fixture dispatch.",
        ));
    }
    Ok(view)
}

fn contract(
    tx: &mut dyn Tx,
    user: &User,
    order: &str,
    draft: &Draft,
) -> MiniResult<(
    Value,
    compute_pool::store::PoolRow,
    compute_pool::store::GrantRow,
)> {
    let scene = receiving_lead(tx, user, order)?;
    if scene.order.status != WorkOrderStatus::Accepted
        || scene.order.decided_at.is_none()
        || scene.order.owner_user_id.is_none()
    {
        return Err(conflict(
            "Only an accepted work order has a dispatch contract to review.",
        ));
    }
    if draft.fixture_id != FIXTURE
        || !valid_id(&draft.pool_id)
        || draft
            .goal_review_id
            .as_deref()
            .is_some_and(|id| !valid_id(id))
    {
        return Err(MiniError::invalid(
            "Choose the built-in numeric fixture and an explicit local pool.",
        ));
    }
    let (pool, grant) = compute_pool::service::review_local_fixture_pool(
        tx,
        user,
        &scene.order.org_id,
        &draft.pool_id,
    )?;
    let goal = draft
        .goal_review_id
        .as_deref()
        .map(|id| {
            team_review::acknowledged_dispatch_review(tx, user, &scene.producing.id, id, order)
        })
        .transpose()?;
    let policy_version = tx.fixture_pool_policy_version(&pool.id, &grant.team_org_id)?;
    let input = json!({"op":"sum","values":[2,3,5]});
    compute_pool::validate_input(KIND, &input)?;
    let input_digest = hash_token(&input.to_string());
    let accepted = hash_token(
        &json!([
            1,
            &scene.order.id,
            &scene.order.org_id,
            &scene.consuming.id,
            &scene.producing.id,
            scene.order.status,
            scene.order.decided_at,
            scene.order.decided_by,
            scene.order.owner_user_id,
            scene.order.bot_id,
            scene.order.updated_at,
            scene.order.history.len()
        ])
        .to_string(),
    );
    let digest = hash_token(
        &json!([
            1,
            "review-fixture-dispatch",
            &user.id,
            &accepted,
            &pool.id,
            &pool.name,
            &pool.status,
            pool.lease_ms,
            pool.max_queue,
            grant.max_queued,
            grant.max_concurrent,
            grant.terms_ref,
            policy_version,
            &goal,
            FIXTURE,
            KIND,
            &input_digest
        ])
        .to_string(),
    );
    Ok((
        json!({
            "workOrderId":scene.order.id,"receivingWorkspaceId":scene.producing.id,"acceptedOrderVersion":accepted,
            "fixture":{"id":FIXTURE,"kind":KIND,"input":input,"inputDigest":input_digest},
            "pool":{"id":pool.id,"name":pool.name},"goalReview":goal,"reviewBinding":digest,
            "dispatchState":"not_queued","grantsAccess":false,
        }),
        pool,
        grant,
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Confirm {
    request_id: String,
    review_binding: String,
    draft: Draft,
}

pub struct Dispatch {
    pub order: String,
    pub job: String,
    pub actor: String,
    pub request: String,
    pub fingerprint: String,
    pub binding: String,
    pub draft: String,
    pub queued_at: i64,
}

impl Dispatch {
    fn shared_id(&self) -> String {
        format!(
            "fd_{}",
            hash_token(&format!("p107-shared-dispatch:{}", self.job))
        )
    }

    fn receipt(&self) -> Value {
        json!({
            "workOrderId":self.order, "dispatchId":self.shared_id(), "jobId":self.job, "requestId":self.request,
            "reviewBinding":self.binding, "queuedAt": self.queued_at,
            "admissionState":"queued", "grantsAccess":false,
        })
    }
}

pub fn confirm(
    tx: &mut dyn Tx,
    user: &User,
    order: &str,
    input: Confirm,
    now: i64,
) -> MiniResult<Value> {
    receiving_lead(tx, user, order)?;
    if !valid_id(&input.request_id)
        || input.review_binding.len() != 64
        || !input.review_binding.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(MiniError::invalid(
            "Choose an exact review binding and request ID.",
        ));
    }
    let serialized =
        serde_json::to_string(&input.draft).map_err(|e| MiniError::internal(e.to_string()))?;
    let fingerprint = hash_token(&json!([&input.review_binding, &serialized]).to_string());
    if let Some(saved) = tx.fixture_dispatch_for_order(order)? {
        if saved.actor == user.id
            && saved.request == input.request_id
            && saved.fingerprint == fingerprint
        {
            return Ok(saved.receipt());
        }
        return Err(conflict(
            "This work order already has a reviewed fixture dispatch.",
        ));
    }
    let (view, pool, grant) = contract(tx, user, order, &input.draft)?;
    if view["reviewBinding"] != input.review_binding {
        return Err(conflict(
            "The reviewed fixture contract has changed. Review it again before queuing.",
        ));
    }
    let job = compute_pool::service::enqueue_job(
        tx,
        user,
        &pool,
        &grant,
        compute_pool::service::JobIn {
            kind: KIND.into(),
            input: view["fixture"]["input"].clone(),
        },
        now,
        1,
    )?;
    let saved = Dispatch {
        order: order.into(),
        job: job.id,
        actor: user.id.clone(),
        request: input.request_id,
        fingerprint,
        binding: input.review_binding,
        draft: serialized,
        queued_at: now,
    };
    tx.insert_fixture_dispatch(&saved)?;
    Ok(saved.receipt())
}

pub fn receipt(tx: &mut dyn Tx, user: &User, order: &str, request: &str) -> MiniResult<Value> {
    receiving_lead(tx, user, order)?;
    let dispatch = tx
        .fixture_dispatch_for_order(order)?
        .filter(|d| d.actor == user.id && d.request == request)
        .ok_or_else(|| MiniError::not_found("No matching fixture dispatch has been confirmed."))?;
    Ok(dispatch.receipt())
}

/// Claim checks the exact contract again in the lease transaction. An
/// ineligible fixture does not block another queued job. No new grant or
/// synthetic substitute is inferred when the original binding is stale.
pub(crate) fn claim_allowed(
    tx: &mut dyn Tx,
    d: &Dispatch,
    job: &compute_pool::store::JobRow,
) -> MiniResult<bool> {
    Ok(job.attempts == 0 && current_approval_matches(tx, d, job)?)
}

/// Pool-only re-reviews don't erase a previously selected goal. The admission stays immutable.
fn effective_draft(tx: &mut dyn Tx, d: &Dispatch) -> MiniResult<Draft> {
    let mut draft: Draft = serde_json::from_str(&d.draft).map_err(|e| MiniError::internal(e.to_string()))?;
    if let Some(goal) = tx.latest_fixture_replacement_goal(&d.job)? {
        draft.goal_review_id = Some(goal);
    }
    Ok(draft)
}

fn current_approval_matches(
    tx: &mut dyn Tx,
    d: &Dispatch,
    job: &compute_pool::store::JobRow,
) -> MiniResult<bool> {
    let latest = tx.latest_fixture_review(&d.job)?;
    let (actor, contract_binding) = latest
        .as_ref()
        .map(|x| (x.actor.as_str(), x.contract_binding.as_str()))
        .unwrap_or((&d.actor, &d.binding));
    let Some(actor) = tx.user_by_id(actor)? else {
        return Ok(false);
    };
    let draft = effective_draft(tx, d)?;
    match contract(tx, &actor, &d.order, &draft) {
        Ok((view, pool, grant)) => {
            let view_input = view["fixture"]["input"].to_string();
            Ok(view["reviewBinding"] == contract_binding
                && pool.id == job.pool_id
                && grant.team_org_id == job.team_org_id
                && job.kind == KIND
                && job.input == view_input)
        }
        Err(e)
            if matches!(
                e.code,
                ErrorCode::Forbidden | ErrorCode::NotFound | ErrorCode::Conflict
            ) =>
        {
            Ok(false)
        }
        Err(e) => Err(e),
    }
}

/// Safe for both teams after the caller has authorized the exact work order.
/// This is the pool's observation, not a disclosed result or a general Agent run.
pub(crate) fn shared_status(
    tx: &mut dyn Tx,
    order: &WorkOrderRow,
    now: i64,
) -> MiniResult<Option<Value>> {
    let Some(d) = tx.fixture_dispatch_for_order(&order.id)? else {
        return Ok((order.status == WorkOrderStatus::Accepted)
            .then(|| json!({"dispatchId":null, "state":"not_queued"})));
    };
    let job = tx.pool().job_get(&d.job)?;
    let state = match job.as_ref().filter(|job| {
        job.kind == KIND && job.submitted_by == d.actor && job.team_org_id == order.org_id
    }) {
        Some(job) => match job.state.as_str() {
            "queued" if claim_allowed(tx, &d, job)? => "queued",
            "queued" => "needs_review",
            "held" if claim_allowed(tx, &d, job)? => "held",
            "held" => "held_needs_review",
            "leased" if job.lease_expires_at.is_some_and(|until| until >= now) => "claimed",
            "leased" => "outcome_unknown",
            "failed" if job.error.as_deref() == Some("lease_expired") => "outcome_unknown",
            "failed" => "failed",
            "done" => "finished",
            "cancelled" if job.error.as_deref() == Some("grant_removed") => "revoked",
            "cancelled" => "cancelled",
            _ => "unavailable",
        },
        None => "unavailable",
    };
    Ok(Some(json!({"dispatchId":d.shared_id(), "state":state})))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmControl {
    dispatch_id: String,
    request_id: String,
    review_binding: String,
}

pub struct Control {
    pub job: String,
    pub version: i64,
    pub actor: String,
    pub request: String,
    pub action: String,
    pub binding: String,
    pub at: i64,
}

impl Control {
    fn receipt(&self, d: &Dispatch) -> Value {
        json!({"workOrderId":d.order, "dispatchId":d.shared_id(), "action":self.action,
            "requestId":self.request, "reviewBinding":self.binding, "recordedAt":self.at,
            "transitionedTo":if self.action == "hold" {"held"} else {"queued"},
            "runningWorkAffected":false})
    }
}

fn control_contract(
    tx: &mut dyn Tx,
    user: &User,
    order: &WorkOrderRow,
    d: &Dispatch,
    action: &str,
) -> MiniResult<(compute_pool::store::JobRow, i64, String)> {
    if !matches!(action, "hold" | "release") {
        return Err(MiniError::invalid("Choose hold or release."));
    }
    if order.status != WorkOrderStatus::Accepted {
        return Err(conflict(
            "Only an accepted order can change its test dispatch.",
        ));
    }
    let job = tx
        .pool()
        .job_get(&d.job)?
        .filter(|job| {
            job.kind == KIND && job.team_org_id == order.org_id && job.submitted_by == d.actor
        })
        .ok_or_else(|| MiniError::not_found("Fixture dispatch not found."))?;
    let expected = if action == "hold" { "queued" } else { "held" };
    if job.state != expected || job.attempts != 0 || job.runner_id.is_some() {
        return Err(conflict(
            "The test job is no longer in the reviewable pre-claim state.",
        ));
    }
    if action == "release" {
        if !claim_allowed(tx, d, &job)? {
            return Err(conflict(
                "This test job needs a fresh dispatch review before it can return to the queue.",
            ));
        }
        let (pool, grant) = compute_pool::service::review_local_fixture_pool(
            tx,
            user,
            &order.org_id,
            &job.pool_id,
        )?;
        compute_pool::service::check_queue_room(tx, &pool, &grant)?;
    }
    let version = tx.fixture_control_version(&job.id)?;
    let approval_revision = tx.latest_fixture_review(&job.id)?.map_or(0, |r| r.revision);
    let binding = hash_token(
        &json!([
            1,
            "p107-dispatch-control",
            &user.id,
            &d.order,
            &d.job,
            &d.binding,
            order.updated_at,
            &job.state,
            version,
            approval_revision,
            action
        ])
        .to_string(),
    );
    Ok((job, version, binding))
}

fn dispatch_for_order(tx: &mut dyn Tx, order: &str) -> MiniResult<Dispatch> {
    tx.fixture_dispatch_for_order(order)?
        .ok_or_else(|| MiniError::not_found("Fixture dispatch not found."))
}

pub fn preview_control(
    tx: &mut dyn Tx,
    user: &User,
    order: &str,
    action: &str,
) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    let (_, _, binding) = control_contract(tx, user, &scene.order, &d, action)?;
    Ok(
        json!({"workOrderId":order,"dispatchId":d.shared_id(),"action":action,
        "reviewBinding":binding,"runningWorkAffected":false}),
    )
}

pub fn confirm_control(
    tx: &mut dyn Tx,
    user: &User,
    order: &str,
    action: &str,
    input: ConfirmControl,
    now: i64,
) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    if !valid_id(&input.request_id)
        || !valid_id(&input.review_binding)
        || input.review_binding.len() != 64
    {
        return Err(MiniError::invalid(
            "Choose an exact control review and request ID.",
        ));
    }
    if d.shared_id() != input.dispatch_id {
        return Err(conflict(
            "The reviewed test dispatch does not match this order.",
        ));
    }
    if let Some(saved) = tx.fixture_control_request(&d.job, &user.id, &input.request_id)? {
        if saved.action == action && saved.binding == input.review_binding {
            return Ok(saved.receipt(&d));
        }
        return Err(conflict(
            "This request already confirmed a different test dispatch action.",
        ));
    }
    let (mut job, version, binding) = control_contract(tx, user, &scene.order, &d, action)?;
    if binding != input.review_binding {
        return Err(conflict(
            "The test dispatch changed. Review it again before continuing.",
        ));
    }
    job.state = if action == "hold" { "held" } else { "queued" }.into();
    tx.pool().job_update(&job)?;
    let saved = Control {
        job: job.id,
        version: version + 1,
        actor: user.id.clone(),
        request: input.request_id,
        action: action.into(),
        binding,
        at: now,
    };
    tx.insert_fixture_control(&saved)?;
    Ok(saved.receipt(&d))
}

pub fn control_receipt(
    tx: &mut dyn Tx,
    user: &User,
    order: &str,
    request: &str,
) -> MiniResult<Value> {
    receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    let saved = tx
        .fixture_control_request(&d.job, &user.id, request)?
        .ok_or_else(|| MiniError::not_found("No matching fixture control has been confirmed."))?;
    Ok(saved.receipt(&d))
}

/// A new approval of the same, never-claimed fixture. The admission and every
/// earlier review stay immutable. A refresh never releases the job.
pub struct ReviewRevision {
    pub job: String,
    pub revision: i64,
    pub actor: String,
    pub request: String,
    pub binding: String,
    pub contract_binding: String,
    pub recorded_at: i64,
    pub replacement_goal_review_id: Option<String>,
}

impl ReviewRevision {
    fn receipt(&self, d: &Dispatch) -> Value {
        let mut receipt = json!({
            "workOrderId":d.order, "dispatchId":d.shared_id(), "requestId":self.request,
            "reviewBinding":self.binding, "revision":self.revision, "recordedAt":self.recorded_at,
            "action":"re-review", "transitionedTo":"held", "runningWorkAffected":false, "grantsAccess":false,
        });
        if let Some(goal) = &self.replacement_goal_review_id {
            receipt["replacementGoalReviewId"] = json!(goal);
        }
        receipt
    }
}

struct FreshReview {
    job: compute_pool::store::JobRow,
    snapshot: Value,
    revision: i64,
    binding: String,
    contract_binding: String,
}

fn renewal_contract(
    tx: &mut dyn Tx,
    user: &User,
    order: &WorkOrderRow,
    d: &Dispatch,
    replacement_goal: Option<&str>,
) -> MiniResult<FreshReview> {
    let mut job = tx
        .pool()
        .job_get(&d.job)?
        .filter(|j| j.kind == KIND && j.team_org_id == order.org_id && j.submitted_by == d.actor)
        .ok_or_else(|| MiniError::not_found("Fixture dispatch not found."))?;
    if order.status != WorkOrderStatus::Accepted
        || !matches!(job.state.as_str(), "queued" | "held")
        || job.attempts != 0
        || job.runner_id.is_some()
        || job.started_at.is_some()
    {
        return Err(conflict(
            "Only a never-claimed test job on an accepted work order can be re-reviewed.",
        ));
    }
    if claim_allowed(tx, d, &job)? {
        return Err(conflict("This test job already has a current review."));
    }
    let mut draft = effective_draft(tx, d)?;
    let mut predecessor = None;
    if let Some(goal) = replacement_goal {
        let previous = draft.goal_review_id.as_deref().ok_or_else(|| conflict("This test job has no goal review to replace."))?;
        predecessor = Some(team_review::dispatch_goal_predecessor(tx, user, &order.to_workspace_id, &order.id, previous, goal)?);
        draft.goal_review_id = Some(goal.into());
    }
    let (mut snapshot, pool, grant) = contract(tx, user, &order.id, &draft)?;
    let snapshot_input = snapshot["fixture"]["input"].to_string();
    if pool.id != job.pool_id
        || grant.team_org_id != job.team_org_id
        || snapshot_input != job.input
    {
        return Err(conflict(
            "A new review cannot change this test job's pool, team, or input.",
        ));
    }
    let contract_binding = snapshot["reviewBinding"]
        .as_str()
        .ok_or_else(|| MiniError::internal("The test dispatch review has no binding."))?
        .to_owned();
    let revision = tx
        .latest_fixture_review(&d.job)?
        .map_or(1, |r| r.revision + 1);
    let control_version = tx.fixture_control_version(&d.job)?;
    let binding = hash_token(
        &json!([
            1,
            "p107-renewal",
            &user.id,
            &d.order,
            &d.job,
            &contract_binding,
            revision,
            control_version,
            &job.state
        ])
        .to_string(),
    );
    snapshot["dispatchState"] = json!(job.state);
    snapshot["dispatchId"] = json!(d.shared_id());
    snapshot["reviewBinding"] = json!(binding);
    snapshot["revision"] = json!(revision);
    snapshot["onConfirm"] = json!("held");
    if let Some(previous) = predecessor {
        snapshot["replacesGoalRevision"] = json!(previous);
        snapshot["previewOnly"] = json!(true);
        snapshot["confirmAvailable"] = json!(true);
    }
    snapshot["action"] = json!("re-review");
    snapshot["runningWorkAffected"] = json!(false);
    snapshot["poolPolicy"] = json!({
        "maxQueued":grant.max_queued, "maxConcurrent":grant.max_concurrent,
        "leaseMs":pool.lease_ms,
    });
    // Even a stale queued job must await a deliberate release after re-review.
    job.state = "held".into();
    Ok(FreshReview {
        job,
        snapshot,
        revision,
        binding,
        contract_binding,
    })
}

pub fn preview_renewal(tx: &mut dyn Tx, user: &User, order: &str) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    Ok(renewal_contract(tx, user, &scene.order, &d, None)?.snapshot)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReplacementGoalPreview {
    goal_review_id: String,
}

pub fn replacement_goal_choice(tx: &mut dyn Tx, user: &User, order: &str) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    let draft = effective_draft(tx, &d)?;
    let Some(prior) = draft.goal_review_id.as_deref() else {
        return Ok(json!({"preview":null}));
    };
    let Some(goal) = team_review::current_dispatch_successor(tx, user, &scene.order.to_workspace_id, order, prior)? else {
        return Ok(json!({"preview":null}));
    };
    let review = renewal_contract(tx, user, &scene.order, &d, Some(&goal))?;
    Ok(json!({"preview":review.snapshot}))
}

pub fn preview_replacement_goal(
    tx: &mut dyn Tx, user: &User, order: &str, input: ReplacementGoalPreview,
) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    if !valid_id(&input.goal_review_id) {
        return Err(MiniError::invalid("Choose an exact goal review."));
    }
    Ok(renewal_contract(tx, user, &scene.order, &d, Some(&input.goal_review_id))?.snapshot)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmReplacementGoal {
    dispatch_id: String,
    request_id: String,
    review_binding: String,
    goal_review_id: String,
}

pub fn confirm_replacement_goal(
    tx: &mut dyn Tx, user: &User, order: &str, input: ConfirmReplacementGoal, now: i64,
) -> MiniResult<Value> {
    if !valid_id(&input.goal_review_id) {
        return Err(MiniError::invalid("Choose an exact goal review."));
    }
    let control = ConfirmControl { dispatch_id: input.dispatch_id, request_id: input.request_id, review_binding: input.review_binding };
    confirm_review(tx, user, order, control, Some(input.goal_review_id), now)
}

pub fn confirm_renewal(
    tx: &mut dyn Tx, user: &User, order: &str, input: ConfirmControl, now: i64,
) -> MiniResult<Value> {
    confirm_review(tx, user, order, input, None, now)
}

fn confirm_review(
    tx: &mut dyn Tx, user: &User, order: &str, input: ConfirmControl, goal: Option<String>, now: i64,
) -> MiniResult<Value> {
    let scene = receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    if !valid_id(&input.request_id)
        || !valid_id(&input.review_binding)
        || input.review_binding.len() != 64
    {
        return Err(MiniError::invalid(
            "Choose an exact renewal review and request ID.",
        ));
    }
    if d.shared_id() != input.dispatch_id {
        return Err(conflict(
            "The reviewed test dispatch does not match this order.",
        ));
    }
    if let Some(saved) = tx.fixture_review_request(&d.job, &user.id, &input.request_id)? {
        if saved.binding == input.review_binding && saved.replacement_goal_review_id == goal {
            return Ok(saved.receipt(&d));
        }
        return Err(conflict(
            "This request already confirmed a different test dispatch review.",
        ));
    }
    let FreshReview {
        job,
        revision,
        binding,
        contract_binding,
        ..
    } = renewal_contract(tx, user, &scene.order, &d, goal.as_deref())?;
    if binding != input.review_binding {
        return Err(conflict(
            "The test dispatch changed. Review it again before confirming.",
        ));
    }
    tx.pool().job_update(&job)?;
    let review = ReviewRevision {
        job: job.id,
        revision,
        actor: user.id.clone(),
        request: input.request_id,
        binding,
        contract_binding,
        recorded_at: now,
        replacement_goal_review_id: goal,
    };
    tx.insert_fixture_review(&review)?;
    Ok(review.receipt(&d))
}

pub fn renewal_receipt(
    tx: &mut dyn Tx,
    user: &User,
    order: &str,
    request: &str,
) -> MiniResult<Value> {
    receiving_lead(tx, user, order)?;
    let d = dispatch_for_order(tx, order)?;
    let saved = tx
        .fixture_review_request(&d.job, &user.id, request)?
        .ok_or_else(|| MiniError::not_found("No matching fixture re-review has been confirmed."))?;
    Ok(saved.receipt(&d))
}
