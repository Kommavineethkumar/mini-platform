//! The model gateway's decision log (`org_gateway_requests`): one row per proxied request saying whether it was allowed,
//! declined or is still waiting for its reply, why, and what it cost once settled. It never holds a prompt, a reply or a key.
//!
//! - A teammate reads their own rows and, after a refusal, a next step that names what to do (`next_step`).
//! - An org admin reads every row with who sent it, and per-member spend for the month: who used the budget.
//! - `reconcile` compares what the Portal booked for one Agent run with the run outcome the caller reports.
//!
//! Requests carry `Idempotency-Key: <run>:<turn>:<attempt>` (docs/design/portal-realtime-and-gateway.md § 5.3). A retry
//! with a key that is already waiting or allowed is refused before anything is sent, so a retried call is never paid twice.

use super::{audit, find_org, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::service::gateway::{month_and_day, ProxyRoute};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};

/// The longest idempotency key or run id kept.
pub const MAX_KEY: usize = 200;

/// Who asked, for what: everything about a request the log keeps before a decision.
#[derive(Debug, Clone, Default)]
pub struct Ask {
    pub org_key: String,
    pub workspace: Option<String>,
    pub model: Option<String>,
    pub client_request_id: Option<String>,
    pub run_id: Option<String>,
}

/// A key or run id as kept: trimmed, printable, at most [`MAX_KEY`] characters; anything else is dropped.
pub fn clean_key(s: Option<&str>) -> Option<String> {
    let s = s?.trim();
    (!s.is_empty() && s.len() <= MAX_KEY && !s.chars().any(char::is_control)).then(|| s.to_string())
}

/// The run an idempotency key names (`<run>:<turn>:<attempt>`), when no `X-Mini-Run` header said.
pub fn run_of_key(key: &str) -> Option<String> {
    let (run, rest) = key.split_once(':')?;
    (!run.is_empty() && !rest.is_empty()).then(|| run.to_string())
}

/// A `waiting` row older than this can no longer be waiting on its provider: the upstream client gives up after 30 minutes
/// (`gateway_proxy::agent_for`), so such a row was left by a Portal crash or restart mid-call, or by a settle that could
/// not be written. Unmarked rows expire; a provider-accepted request with unconfirmed usage keeps its hold.
pub const STALE_WAITING_MS: i64 = 35 * 60 * 1000;

/// What a teammate can do after a refusal, worded for them; `None` when nothing they can do helps.
pub fn next_step(reason: &str, scope: Option<&str>) -> Option<&'static str> {
    Some(match (reason, scope) {
        ("budget_exceeded", Some("member")) => "Your daily allowance resets at midnight UTC. If the work cannot wait, ask an org admin to raise the per-member allowance.",
        ("budget_exceeded", Some("workspace")) => "This workspace's monthly budget is used up. It resets on the 1st (UTC); a workspace or org admin can raise it in Portal > Gateway.",
        ("budget_exceeded", _) => "The organisation's monthly budget is used up. It resets on the 1st (UTC); ask an org owner or admin to raise it in Portal > Gateway.",
        ("pricing_unavailable", _) => "Choose a priced model allowed by your organisation. This request was not sent.",
        ("model_not_allowed", _) => "Pick one of the allowed models (shown with this refusal), or ask an org admin to allow this one.",
        ("gateway_disabled", _) => "The organisation's model gateway is off. Ask an org owner or admin to turn it on.",
        ("duplicate_request", _) => "This exact call was already sent. Wait for it to finish, or retry with a new attempt number.",
        ("already_answered", _) => "This exact call was already answered and charged; the reply is not kept, so it cannot be sent again. Retrying with a new attempt number sends it again and is charged again.",
        ("usage_attested_correction", _) => "An administrator corrected the booked estimate. The original request is not resent.",
        ("usage_attested_charge", _) => "An administrator recorded provider-confirmed usage for this request. The original request is not resent.",
        ("usage_hold_released", _) => "An administrator released this hold after recording no-charge evidence. The original request is not resent.",
        ("usage_unconfirmed", _) => "The provider accepted this request but returned no usage. Portal is still holding the estimate; do not resend it.",
        ("outcome_unknown", _) => "The Portal lost track of this call before its reply was booked, so the provider may have charged for it. Retrying sends it again.",
        _ => return None,
    })
}

fn org_of(tx: &mut dyn Tx, org_key: &str) -> Option<String> {
    find_org(tx, org_key).ok().map(|o| o.id)
}

/// Refuses a retry whose key already has a waiting or allowed request in this org for this user.
pub fn check_duplicate(tx: &mut dyn Tx, org: &str, user: &str, key: Option<&str>) -> MiniResult<()> {
    let Some(key) = key else { return Ok(()) };
    let now = now_ms();
    for (id, state, at, stored_reason) in tx.gateway_idempotency_candidates(org, user, key)? {
        let unconfirmed = stored_reason.as_deref() == Some("usage_unconfirmed");
        if state == "waiting" && !unconfirmed && at < now - STALE_WAITING_MS {
            // Not billed (nothing was read back), but said plainly: the provider may have charged for it.
            tx.gateway_request_finish(&id, "failed", Some("outcome_unknown"), &UsageTotals::default(), now)?;
            continue;
        }
        // Still waiting and already answered are refused alike (never sent or paid twice) but said apart.
        let (reason, message) = if stored_reason.as_deref() == Some("usage_attested_charge") {
            ("usage_attested_charge", "An administrator recorded usage for this request. The original request is not resent.")
        } else if stored_reason.as_deref() == Some("usage_attested_correction") {
            ("usage_attested_correction", "This request’s booked estimate was corrected. The original request is not resent.")
        } else if stored_reason.as_deref() == Some("usage_hold_released") {
            ("usage_hold_released", "This request’s hold was released. The original request is not resent.")
        } else if unconfirmed {
            ("usage_unconfirmed", "This request was accepted but its usage could not be confirmed. It will not be sent again.")
        } else if state == "allowed" {
            ("already_answered", "This request was already answered and charged; it is not sent or paid for twice.")
        } else {
            ("duplicate_request", "This request is still waiting for its reply; it is not sent or paid for twice.")
        };
        return Err(MiniError::new(ErrorCode::Conflict, message).with_detail(json!({
            "code": "duplicate_request", "reason": reason, "requestId": id, "state": state,
            "nextStep": next_step(reason, None),
        })));
    }
    Ok(())
}

/// Records an admitted request as `waiting` under `id` (the `x-mini-request-id` the caller gets).
/// `estimate` is the call's worst-case cost (its size plus the most output it may ask for), held as the row's cost while
/// it waits so the budgets count it; settling replaces it with what was booked, and a failure clears it.
pub fn admitted(tx: &mut dyn Tx, id: &str, route: &ProxyRoute, ask: &Ask, estimate: i64) -> MiniResult<()> {
    let now = now_ms();
    tx.gateway_request_insert(&GatewayRequestRow {
        id: id.to_string(),
        org_id: route.org_id.clone(),
        workspace_id: route.workspace_id.clone(),
        user_id: route.user_id.clone(),
        at: now,
        client_request_id: ask.client_request_id.clone(),
        run_id: ask.run_id.clone(),
        model: route.model.clone(),
        provider_kind: route.provider_kind.clone(),
        state: "waiting".into(),
        usage: UsageTotals { cost_micros: estimate.max(0), ..Default::default() },
        updated_at: now,
        ..Default::default()
    })
}

/// Records a refusal by rule (`denied_by_rule` or a duplicate). Refusals that are not about this org's rules (no such org,
/// no access, a malformed request) are not the gateway's decisions and leave no row: an outsider cannot fill the log.
pub fn declined(tx: &mut dyn Tx, id: &str, user: &User, ask: &Ask, err: &MiniError) -> MiniResult<()> {
    let reason = err.detail.as_ref().and_then(|d| d.get("reason")).and_then(Value::as_str);
    let rule = matches!(err.code, ErrorCode::DeniedByRule) || matches!(reason, Some("duplicate_request" | "already_answered"));
    let Some(org_id) = org_of(tx, &ask.org_key).filter(|_| rule) else { return Ok(()) };
    if !perm::can(tx, user, Perm::UseGateway, &Target::Org(org_id.clone()))? {
        return Ok(());
    }
    let workspace_id = match ask.workspace.as_deref() {
        Some(w) => tx.workspace_by_id(w)?.filter(|ws| ws.org_id == org_id).map(|ws| ws.id).unwrap_or_default(),
        None => String::new(),
    };
    let now = now_ms();
    tx.gateway_request_insert(&GatewayRequestRow {
        id: id.to_string(),
        org_id,
        workspace_id,
        user_id: user.id.clone(),
        at: now,
        client_request_id: ask.client_request_id.clone(),
        run_id: ask.run_id.clone(),
        model: ask.model.clone().unwrap_or_default(),
        provider_kind: String::new(),
        state: "declined".into(),
        reason: reason.map(String::from),
        scope: err.detail.as_ref().and_then(|d| d.get("scope")).and_then(Value::as_str).map(String::from),
        updated_at: now,
        ..Default::default()
    })
}

/// A refusal as the caller gets it: the rule's detail plus the request id and the next step.
pub fn explain(mut err: MiniError, id: &str) -> MiniError {
    if let Some(d) = err.detail.as_mut().and_then(Value::as_object_mut) {
        let reason = d.get("reason").and_then(Value::as_str).map(String::from);
        let scope = d.get("scope").and_then(Value::as_str).map(String::from);
        if let Some(step) = reason.as_deref().and_then(|r| next_step(r, scope.as_deref())) {
            d.insert("nextStep".into(), json!(step));
        }
        d.entry("requestId").or_insert(json!(id));
    }
    err
}

/// Settles a waiting request as `allowed` with what was booked; `estimated` when the provider reported incomplete usage and the
/// cost came from sizes.
pub fn settled(tx: &mut dyn Tx, id: &str, u: &UsageTotals, estimated: bool, settled_at: i64, provider_reference: Option<&str>) -> MiniResult<bool> {
    let changed = tx.gateway_request_finish(id, "allowed", estimated.then_some("usage_estimated"), u, settled_at)?;
    if let Some(reference) = provider_reference.filter(|_| changed && estimated) {
        tx.gateway_note_usage_reference(id, reference)?;
    }
    Ok(changed)
}

/// Ends a waiting request that the provider failed: nothing was booked.
pub fn failed(tx: &mut dyn Tx, id: &str, reason: &str) -> MiniResult<()> {
    tx.gateway_request_finish(id, "failed", Some(reason), &UsageTotals::default(), now_ms())?;
    Ok(())
}

fn row_json(tx: &mut dyn Tx, r: &GatewayRequestRow, with_user: bool, ws_name: Option<String>) -> MiniResult<Value> {
    let waiting = r.state == "waiting";
    let mut v = json!({
        "id": r.id, "at": r.at, "updatedAt": r.updated_at, "state": r.state, "reason": r.reason, "scope": r.scope,
        "model": r.model, "providerKind": r.provider_kind, "workspaceId": (!r.workspace_id.is_empty()).then_some(&r.workspace_id),
        "workspaceName": ws_name, "runId": r.run_id, "clientRequestId": r.client_request_id,
        "inputTokens": r.usage.input_tokens, "outputTokens": r.usage.output_tokens,
        // A waiting row's cost is the estimate held against the budgets, not a charge: shown apart from what was booked.
        "costMicros": if waiting { 0 } else { r.usage.cost_micros }, "heldMicros": if waiting { r.usage.cost_micros } else { 0 },
        "estimated": r.reason.as_deref() == Some("usage_estimated"),
        "nextStep": (r.state == "declined" || matches!(r.reason.as_deref(), Some("outcome_unknown" | "usage_unconfirmed" | "usage_hold_released"))).then(|| r.reason.as_deref().and_then(|x| next_step(x, r.scope.as_deref()))).flatten(),
    });
    if with_user {
        v["user"] = user_brief(tx, &r.user_id)?;
    }
    Ok(v)
}

fn workspace_label(tx: &mut dyn Tx, user: &User, admin: bool, ws_id: &str) -> MiniResult<Option<String>> {
    if ws_id.is_empty() {
        return Ok(None);
    }
    Ok(match tx.workspace_by_id(ws_id)? {
        Some(w) if admin || perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))? => Some(w.name),
        _ => None,
    })
}

/// `GET /orgs/{org}/gateway/requests?user=&workspace=&run=&since=&limit=`: the decision log. A member sees only their own
/// requests (a `user` other than themselves is refused); an org owner or admin sees everyone's, with who sent each, and the
/// month's spend per member.
/// Private review of the amount booked, not a provider usage receipt or a correction.
pub fn estimate_review(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let r = tx.gateway_estimate_review(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("That Gateway request has no booked usage estimate."))?;
    let (month, day) = month_and_day(r.settled_at);
    Ok(json!({
        "requestId":id, "workspaceId":(!r.workspace_id.is_empty()).then_some(r.workspace_id),
        "model":r.model, "providerKind":r.provider_kind, "settledAt":r.settled_at, "billingMonth":month, "billingDay":day,
        "costMicros":r.usage.cost_micros, "inputTokens":r.usage.input_tokens, "outputTokens":r.usage.output_tokens,
        "providerReference":r.provider_reference, "usageStatus":"booked_estimate", "supportsEstimateCorrection":true,
    }))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EstimateCorrectionIn {
    settled_at: i64,
    provider_reference: String,
    evidence_reference: String,
    confirmed_usage_and_cost: bool,
    before: GatewayEstimateAmounts,
    after: GatewayEstimateAmounts,
}

pub fn estimate_correction_receipt(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let receipt = tx.gateway_estimate_correction(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("No usage estimate correction was recorded for that Gateway request."))?;
    Ok(json!({"receipt":receipt}))
}

pub fn correct_estimate(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: EstimateCorrectionIn) -> MiniResult<Value> {
    use super::gateway::{MAX_MICROS, MAX_TOKENS};
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let valid = |a: &GatewayEstimateAmounts| (0..=MAX_TOKENS).contains(&a.input_tokens) &&
        (0..=MAX_TOKENS).contains(&a.output_tokens) && (0..=MAX_MICROS).contains(&a.cost_micros);
    if !input.confirmed_usage_and_cost || input.settled_at < 0 || !valid(&input.before) || !valid(&input.after) ||
        !valid_case_ref(&input.evidence_reference, &input.provider_reference) {
        return Err(MiniError::invalid("Confirm separate provider evidence and supply both exact counts and the actual cost."));
    }
    if let Some(receipt) = tx.gateway_estimate_correction(&org.id, id)? {
        if receipt.recorded_by == user.id && receipt.settled_at == input.settled_at && receipt.provider_reference == input.provider_reference &&
            receipt.evidence_reference == input.evidence_reference && receipt.before == input.before && receipt.after == input.after {
            return Ok(json!({"receipt":receipt, "changed":false}));
        }
        return Err(MiniError::new(ErrorCode::Conflict, "A correction was already recorded. Check the original receipt."));
    }
    let estimate = tx.gateway_estimate_review(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("That Gateway request has no booked usage estimate."))?;
    let changed = || MiniError::new(ErrorCode::Conflict, "The booked estimate no longer matches the exact review.");
    if estimate.settled_at != input.settled_at || estimate.provider_reference.as_deref() != Some(input.provider_reference.as_str()) ||
        estimate.usage.input_tokens != input.before.input_tokens || estimate.usage.output_tokens != input.before.output_tokens ||
        estimate.usage.cost_micros != input.before.cost_micros {
        return Err(changed());
    }
    let (billing_month, billing_day) = month_and_day(estimate.settled_at);
    let receipt = GatewayEstimateCorrection {
        request_id:id.into(), workspace_id:estimate.workspace_id, requester_id:estimate.user_id,
        provider_kind:estimate.provider_kind, provider_reference:input.provider_reference, evidence_reference:input.evidence_reference,
        settled_at:estimate.settled_at, billing_month, billing_day, before:input.before, after:input.after,
        recorded_by:user.id.clone(), recorded_at:now_ms(),
    };
    if !tx.gateway_correct_estimate(&org.id, &receipt)? { return Err(changed()); }
    audit(tx, Some(&org.id), Some(user), "gateway.usage_estimate_corrected", "gateway_request", id,
        json!({"billingMonth":receipt.billing_month,"beforeCostMicros":receipt.before.cost_micros,"afterCostMicros":receipt.after.cost_micros}))?;
    Ok(json!({"receipt":receipt, "changed":true}))
}

/// An organization administrator can locate the provider-side request for this exact unresolved hold.
pub fn usage_hold_review(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let review = tx.gateway_usage_hold_review(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("That Gateway request has no unresolved usage hold."))?;
    Ok(json!({
        "requestId": id, "workspaceId": (!review.workspace_id.is_empty()).then_some(review.workspace_id),
        "model": review.model, "providerKind": review.provider_kind,
        "heldMicros": review.held_micros, "updatedAt": review.updated_at,
        "providerReference": review.provider_reference, "usageStatus":"unconfirmed", "supportsNoChargeRelease":true, "supportsPositiveUsageBooking":true, "supportsReviewClosure":true,
    }))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsageReviewClosureIn {
    held_micros: i64,
    provider_reference: String,
    confirmed_close_review: bool,
}

fn closure_receipt(row: &GatewayUsageReviewClosure) -> Value {
    json!({
        "requestId":row.request_id, "reviewedUpdatedAt":row.reviewed_updated_at,
        "nextReviewedUpdatedAt":row.next_reviewed_updated_at, "heldMicros":row.held_micros,
        "providerReference":row.provider_reference, "closedBy":row.closed_by, "closedAt":row.closed_at,
        "resolution":"review_closed_hold_retained",
    })
}

pub fn usage_review_closure_receipt(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, revision: i64) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let receipt = tx.gateway_usage_review_closure(&org.id, id, revision)?
        .ok_or_else(|| MiniError::not_found("No closure was recorded for that Gateway review version."))?;
    Ok(json!({"receipt":closure_receipt(&receipt)}))
}

pub fn close_usage_review(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, revision: i64, input: UsageReviewClosureIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    if !input.confirmed_close_review || revision < 0 || input.held_micros < 0 {
        return Err(MiniError::invalid("Confirm that you want to close this exact unresolved review without changing the hold."));
    }
    if let Some(receipt) = tx.gateway_usage_review_closure(&org.id, id, revision)? {
        if receipt.closed_by == user.id && receipt.held_micros == input.held_micros && receipt.provider_reference == input.provider_reference {
            return Ok(json!({"receipt":closure_receipt(&receipt), "changed":false}));
        }
        return Err(MiniError::new(ErrorCode::Conflict, "This review version was already closed. Check the recorded closure."));
    }
    let settled = || MiniError::new(ErrorCode::Conflict, "This review no longer has an unresolved hold. Check for a recorded resolution.")
        .with_detail(json!({"reason":"usage_hold_not_open"}));
    let review = tx.gateway_usage_hold_review(&org.id, id)?.ok_or_else(settled)?;
    let changed = || MiniError::new(ErrorCode::Conflict, "The held request no longer matches this review version. Check for a recorded closure.")
        .with_detail(json!({"reason":"usage_hold_changed"}));
    if review.updated_at != revision || review.held_micros != input.held_micros ||
        review.provider_reference.as_deref() != Some(input.provider_reference.as_str())
    {
        return Err(changed());
    }
    let now = now_ms();
    let closure = GatewayUsageReviewClosure {
        request_id:id.into(), reviewed_updated_at:revision, next_reviewed_updated_at:now.max(revision.checked_add(1).ok_or_else(changed)?),
        held_micros:input.held_micros, provider_reference:input.provider_reference,
        closed_by:user.id.clone(), closed_at:now,
    };
    if !tx.gateway_close_usage_review(&org.id, &closure)? { return Err(changed()); }
    audit(tx, Some(&org.id), Some(user), "gateway.usage_review_closed", "gateway_request", id,
        json!({"reviewedUpdatedAt":revision,"heldMicros":closure.held_micros}))?;
    Ok(json!({"receipt":closure_receipt(&closure), "changed":true}))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsageHoldReleaseIn {
    reviewed_updated_at: i64,
    held_micros: i64,
    provider_reference: String,
    evidence_reference: String,
    confirmed_no_charge: bool,
}

fn release_receipt(row: &crate::model::GatewayUsageHoldRelease) -> Value {
    json!({
        "requestId":row.request_id, "reviewedUpdatedAt":row.reviewed_updated_at, "releasedMicros":row.released_micros,
        "providerReference":row.provider_reference, "evidenceReference":row.evidence_reference,
        "releasedBy":row.released_by, "releasedAt":row.released_at, "resolution":"operator_attested_no_charge",
    })
}

pub fn usage_hold_release_receipt(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let receipt = tx.gateway_usage_hold_release_receipt(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("No release was recorded for that Gateway request."))?;
    Ok(json!({"receipt":release_receipt(&receipt)}))
}

fn valid_case_ref(case: &str, provider_reference: &str) -> bool {
    let lower = case.to_ascii_lowercase();
    case != provider_reference && !lower.contains("sk_") && !lower.contains("sk-") &&
        case.strip_prefix("case_").is_some_and(|suffix| (4..=80).contains(&suffix.len()) &&
            suffix.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-'))
}

pub fn release_usage_hold(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: UsageHoldReleaseIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    if !input.confirmed_no_charge || input.reviewed_updated_at < 0 || input.held_micros < 0 ||
        !valid_case_ref(&input.evidence_reference, &input.provider_reference)
    {
        return Err(MiniError::invalid("Confirm that the provider reported no charge and enter a separate case_ evidence reference (not a key or receipt contents)."));
    }
    if let Some(receipt) = tx.gateway_usage_hold_release_receipt(&org.id, id)? {
        if receipt.released_by == user.id && receipt.reviewed_updated_at == input.reviewed_updated_at &&
            receipt.released_micros == input.held_micros && receipt.provider_reference == input.provider_reference &&
            receipt.evidence_reference == input.evidence_reference
        {
            return Ok(json!({"receipt":release_receipt(&receipt), "changed":false}));
        }
        return Err(MiniError::new(ErrorCode::Conflict, "A release is already recorded. Check the original receipt."));
    }
    let review = tx.gateway_usage_hold_review(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("That Gateway request has no unresolved usage hold."))?;
    let changed = || MiniError::new(ErrorCode::Conflict, "The held request does not match the reviewed evidence. Review it again.")
        .with_detail(json!({"reason":"usage_hold_changed"}));
    if review.updated_at != input.reviewed_updated_at || review.held_micros != input.held_micros ||
        review.provider_reference.as_deref() != Some(input.provider_reference.as_str())
    {
        return Err(changed());
    }
    let release = crate::model::GatewayUsageHoldRelease {
        request_id:id.into(), reviewed_updated_at:input.reviewed_updated_at, released_micros:input.held_micros,
        provider_reference:input.provider_reference, evidence_reference:input.evidence_reference,
        released_by:user.id.clone(), released_at:now_ms(),
    };
    if !tx.gateway_release_usage_hold(&org.id, &release)? { return Err(changed()); }
    audit(tx, Some(&org.id), Some(user), "gateway.usage_hold_released", "gateway_request", id,
        json!({"releasedMicros":release.released_micros, "resolution":"operator_attested_no_charge"}))?;
    Ok(json!({"receipt":release_receipt(&release), "changed":true}))
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsageHoldChargeIn {
    reviewed_updated_at: i64,
    held_micros: i64,
    provider_reference: String,
    evidence_reference: String,
    confirmed_usage_and_cost: bool,
    cost_micros: i64,
    input_tokens: i64,
    output_tokens: i64,
}

fn charge_receipt(row: &crate::model::GatewayUsageHoldCharge) -> Value {
    json!({
        "requestId":row.request_id, "reviewedUpdatedAt":row.reviewed_updated_at, "heldMicros":row.held_micros,
        "providerReference":row.provider_reference, "evidenceReference":row.evidence_reference,
        "recordedBy":row.recorded_by, "recordedAt":row.recorded_at, "month":super::gateway::month_and_day(row.recorded_at).0,
        "costMicros":row.usage.cost_micros, "inputTokens":row.usage.input_tokens, "outputTokens":row.usage.output_tokens,
        "resolution":"operator_attested_charge",
    })
}

pub fn usage_hold_charge_receipt(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let receipt = tx.gateway_usage_hold_charge_receipt(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("No positive-cost resolution was recorded for that Gateway request."))?;
    Ok(json!({"receipt":charge_receipt(&receipt)}))
}

pub fn book_usage_hold(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: UsageHoldChargeIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    use super::gateway::{month_and_day, MAX_MICROS, MAX_TOKENS};
    if !input.confirmed_usage_and_cost || input.reviewed_updated_at < 0 || input.held_micros < 0 ||
        !(1..=MAX_MICROS).contains(&input.cost_micros) || !(0..=MAX_TOKENS).contains(&input.input_tokens) ||
        !(0..=MAX_TOKENS).contains(&input.output_tokens) ||
        !valid_case_ref(&input.evidence_reference, &input.provider_reference)
    {
        return Err(MiniError::invalid("Confirm separate provider evidence and supply a positive cost and both exact token counts."));
    }
    if let Some(receipt) = tx.gateway_usage_hold_charge_receipt(&org.id, id)? {
        if receipt.recorded_by == user.id && receipt.reviewed_updated_at == input.reviewed_updated_at &&
            receipt.held_micros == input.held_micros && receipt.provider_reference == input.provider_reference &&
            receipt.evidence_reference == input.evidence_reference && receipt.usage.cost_micros == input.cost_micros &&
            receipt.usage.input_tokens == input.input_tokens && receipt.usage.output_tokens == input.output_tokens
        {
            return Ok(json!({"receipt":charge_receipt(&receipt), "changed":false}));
        }
        return Err(MiniError::new(ErrorCode::Conflict, "Usage was already recorded. Check the original receipt."));
    }
    let review = tx.gateway_usage_hold_review(&org.id, id)?
        .ok_or_else(|| MiniError::not_found("That Gateway request has no unresolved usage hold."))?;
    let changed = || MiniError::new(ErrorCode::Conflict, "The held request does not match the reviewed evidence. Review it again.")
        .with_detail(json!({"reason":"usage_hold_changed"}));
    if review.updated_at != input.reviewed_updated_at || review.held_micros != input.held_micros ||
        review.provider_reference.as_deref() != Some(input.provider_reference.as_str())
    {
        return Err(changed());
    }
    let now = now_ms();
    let charge = crate::model::GatewayUsageHoldCharge {
        request_id:id.into(), reviewed_updated_at:input.reviewed_updated_at, held_micros:input.held_micros,
        provider_kind:review.provider_kind, provider_reference:input.provider_reference, evidence_reference:input.evidence_reference,
        recorded_by:user.id.clone(), recorded_at:now,
        usage:UsageTotals { input_tokens:input.input_tokens, output_tokens:input.output_tokens, cost_micros:input.cost_micros, requests:1 },
    };
    if !tx.gateway_book_usage_hold(&org.id, &charge)? { return Err(changed()); }
    // Book in the UTC period of resolution, for the original requester, with no provider dispatch.
    let (month, day) = month_and_day(now);
    tx.gateway_usage_record(&org.id, &review.workspace_id, &review.user_id, &month, &day, &charge.usage)?;
    audit(tx, Some(&org.id), Some(user), "gateway.usage_hold_charge_recorded", "gateway_request", id,
        json!({"costMicros":charge.usage.cost_micros,"heldMicros":charge.held_micros,"resolution":"operator_attested_charge"}))?;
    Ok(json!({"receipt":charge_receipt(&charge), "changed":true}))
}

pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str, q: &Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let admin = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let s = |k: &str| q.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
    let asked_user = s("user");
    if !admin && asked_user.as_deref().is_some_and(|u| u != user.id) {
        return Err(MiniError::forbidden("Only org owners and admins can see other members' model requests."));
    }
    let workspace = s("workspace");
    if let Some(w) = workspace.as_deref() {
        let ws = tx.workspace_by_id(w)?.filter(|ws| ws.org_id == org.id).ok_or_else(|| MiniError::not_found("Workspace not found."))?;
        if !admin {
            perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.id))?;
        }
    }
    let num = |k: &str| q.get(k).and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse().ok())));
    let filter = GatewayRequestFilter {
        user_id: if admin { asked_user } else { Some(user.id.clone()) },
        workspace_id: workspace,
        run_id: s("run"),
        client_request_id: None,
        since_ms: num("since").unwrap_or(0).max(0),
        limit: num("limit").unwrap_or(100).clamp(1, 500),
    };
    let rows = tx.gateway_requests(&org.id, &filter)?;
    let mut out = Vec::with_capacity(rows.len());
    for r in &rows {
        let ws = workspace_label(tx, user, admin, &r.workspace_id)?;
        out.push(row_json(tx, r, admin, ws)?);
    }
    let (month, _) = month_and_day(now_ms());
    let by_member = if admin {
        let mut v = Vec::new();
        for (uid, t) in tx.gateway_usage_by_user(&org.id, &month)? {
            v.push(json!({"user": user_brief(tx, &uid)?, "spentMicros": t.cost_micros, "inputTokens": t.input_tokens, "outputTokens": t.output_tokens, "requests": t.requests}));
        }
        Some(v)
    } else {
        None
    };
    Ok(json!({"requests": out, "canSeeEveryone": admin, "month": month, "byMember": by_member}))
}

/// `POST /orgs/{org}/gateway/reconcile {runId, inputTokens, outputTokens, requests?}`: what the Portal booked for one Agent
/// run, next to the run outcome the caller reports. Members reconcile their own runs; admins anyone's. The answer names the
/// difference and never shows other members' requests to a member.
///
/// The run id is whatever the caller's `Idempotency-Key` / `X-Mini-Run` said, so another member can tag calls with the same
/// id. A member's reconcile only ever counts their own rows, so that cannot change it. An admin's counts every member's rows
/// under the id; when more than one member has some, the answer is `several_members` with each member's share rather than a
/// silent sum, and `userId` narrows it to one member.
pub fn reconcile(tx: &mut dyn Tx, user: &User, org_key: &str, body: &Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::UseGateway, &Target::Org(org.id.clone()))?;
    let admin = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let run = clean_key(body.get("runId").and_then(Value::as_str)).ok_or_else(|| MiniError::invalid("runId must be the Agent run's id."))?;
    let count = |k: &str| -> MiniResult<Option<i64>> {
        match body.get(k) {
            None | Some(Value::Null) => Ok(None),
            Some(v) => v.as_i64().filter(|n| *n >= 0).map(Some).ok_or_else(|| MiniError::invalid(format!("{k} must be a whole number of 0 or more."))),
        }
    };
    let (input, output, requests) = (count("inputTokens")?, count("outputTokens")?, count("requests")?);
    let for_user = match body.get("userId") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_str().map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| MiniError::invalid("userId must be a member's id."))?.to_string()),
    };
    if for_user.as_deref().is_some_and(|u| !admin && u != user.id) {
        return Err(MiniError::forbidden("Only org owners and admins can reconcile other members' runs."));
    }
    let filter = GatewayRequestFilter { user_id: if admin { for_user } else { Some(user.id.clone()) }, run_id: Some(run.clone()), limit: 1000, ..Default::default() };
    let rows = tx.gateway_requests(&org.id, &filter)?;
    let members = tx.gateway_run_totals(&org.id, &run, filter.user_id.as_deref())?;
    let mut booked = UsageTotals::default();
    let (mut waiting, mut declined, mut failed, mut estimated, mut released) = (0, 0, 0, 0, 0);
    for totals in &members {
        booked.input_tokens += totals.usage.input_tokens;
        booked.output_tokens += totals.usage.output_tokens;
        booked.cost_micros += totals.usage.cost_micros;
        booked.requests += totals.usage.requests;
        waiting += totals.waiting;
        declined += totals.declined;
        failed += totals.failed;
        estimated += totals.estimated;
        released += totals.released;
    }
    let mut diffs = Vec::new();
    for (name, reported, portal) in [("inputTokens", input, booked.input_tokens), ("outputTokens", output, booked.output_tokens), ("requests", requests, booked.requests)] {
        if let Some(rep) = reported.filter(|r| *r != portal) {
            diffs.push(json!({"field": name, "run": rep, "portal": portal}));
        }
    }
    let verdict = if members.is_empty() {
        "unknown_run"
    } else if members.len() > 1 {
        diffs.clear();
        "several_members"
    } else if waiting > 0 {
        "pending"
    } else if estimated > 0 {
        "estimated"
    } else if released > 0 {
        "released"
    } else if diffs.is_empty() {
        "match"
    } else {
        "mismatch"
    };
    let explain = match verdict {
        "unknown_run" => "The Portal has no gateway requests for this run: it did not go through this organisation's gateway, or it is not yours.",
        "pending" => "Some requests do not have final usage. Check their status before trying again.",
        "released" => "An administrator released a hold after recording no-charge evidence. It was not booked or resent.",
        "match" => "The Portal booked exactly what the run reports.",
        "several_members" => "More than one member's calls carry this run id, so they are not compared with one run's outcome; pick a member to reconcile their share.",
        "estimated" => "The provider did not supply complete usage for some requests. Portal booked estimates, so these totals are not a confirmed match.",
        _ => "The Portal's booking differs from the run outcome; the requests below show what was booked for each call.",
    };
    let mut list = Vec::with_capacity(rows.len());
    for r in &rows {
        let ws = workspace_label(tx, user, admin, &r.workspace_id)?;
        list.push(row_json(tx, r, admin, ws)?);
    }
    let by_member = if members.len() > 1 {
        let mut v = Vec::with_capacity(members.len());
        for totals in &members {
            let usage = &totals.usage;
            v.push(json!({"user": user_brief(tx, &totals.user_id)?, "requests": usage.requests,
                "inputTokens": usage.input_tokens, "outputTokens": usage.output_tokens, "costMicros": usage.cost_micros}));
        }
        Some(v)
    } else {
        None
    };
    Ok(json!({
        "runId": run, "verdict": verdict, "explain": explain, "differences": diffs, "byMember": by_member,
        "portal": {"inputTokens": booked.input_tokens, "outputTokens": booked.output_tokens, "costMicros": booked.cost_micros, "requests": booked.requests,
                   "waiting": waiting, "declined": declined, "failed": failed, "estimated": estimated, "released": released},
        "requests": list,
        "requestDetailsTruncated": booked.requests + waiting + declined + failed > rows.len() as i64,
    }))
}

/// A fresh decision id, the same one the caller sees as `x-mini-request-id`.
pub fn new_request_id() -> String {
    new_id("gwr")
}
