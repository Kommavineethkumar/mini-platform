//! The model gateway's decision log (`org_gateway_requests`): one row per proxied request saying whether it was allowed,
//! declined or is still waiting for its reply, why, and what it cost once settled. It never holds a prompt, a reply or a key.
//!
//! - A teammate reads their own rows and, after a refusal, a next step that names what to do (`next_step`).
//! - An org admin reads every row with who sent it, and per-member spend for the month: who used the budget.
//! - `reconcile` compares what the Portal booked for one Agent run with the run outcome the caller reports.
//!
//! Requests carry `Idempotency-Key: <run>:<turn>:<attempt>` (docs/design/portal-realtime-and-gateway.md § 5.3). A retry
//! with a key that is already waiting or allowed is refused before anything is sent, so a retried call is never paid twice.

use super::{find_org, user_brief};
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
/// not be written. It is settled as `failed` / `outcome_unknown` on the next admission for its key and stops blocking it.
pub const STALE_WAITING_MS: i64 = 35 * 60 * 1000;

/// What a teammate can do after a refusal, worded for them; `None` when nothing they can do helps.
pub fn next_step(reason: &str, scope: Option<&str>) -> Option<&'static str> {
    Some(match (reason, scope) {
        ("budget_exceeded", Some("member")) => "Your daily allowance resets at midnight UTC. If the work cannot wait, ask an org admin to raise the per-member allowance.",
        ("budget_exceeded", Some("workspace")) => "This workspace's monthly budget is used up. It resets on the 1st (UTC); a workspace or org admin can raise it in Portal > Gateway.",
        ("budget_exceeded", _) => "The organisation's monthly budget is used up. It resets on the 1st (UTC); ask an org owner or admin to raise it in Portal > Gateway.",
        ("model_not_allowed", _) => "Pick one of the allowed models (shown with this refusal), or ask an org admin to allow this one.",
        ("gateway_disabled", _) => "The organisation's model gateway is off. Ask an org owner or admin to turn it on.",
        ("duplicate_request", _) => "This exact call was already sent. Wait for it to finish, or retry with a new attempt number.",
        ("already_answered", _) => "This exact call was already answered and charged; the reply is not kept, so it cannot be sent again. Retrying with a new attempt number sends it again and is charged again.",
        ("outcome_unknown", _) => "The Portal lost track of this call before its reply was booked, so the provider may have charged for it. Retrying sends it again.",
        _ => return None,
    })
}

fn org_of(tx: &mut dyn Tx, org_key: &str) -> Option<String> {
    find_org(tx, org_key).ok().map(|o| o.id)
}

/// Refuses a retry whose key already has a waiting or allowed request in this org for this user.
pub fn check_duplicate(tx: &mut dyn Tx, route: &ProxyRoute, key: Option<&str>) -> MiniResult<()> {
    let Some(key) = key else { return Ok(()) };
    let filter = GatewayRequestFilter { user_id: Some(route.user_id.clone()), client_request_id: Some(key.to_string()), limit: 20, ..Default::default() };
    let now = now_ms();
    let mut rows = tx.gateway_requests(&route.org_id, &filter)?;
    for r in rows.iter_mut().filter(|r| r.state == "waiting" && now - r.at > STALE_WAITING_MS) {
        // Not billed (nothing was read back), but said plainly: the provider may have charged for it.
        tx.gateway_request_finish(&r.id, "failed", Some("outcome_unknown"), &UsageTotals::default(), now)?;
        r.state = "failed".into();
    }
    if let Some(first) = rows.into_iter().find(|r| r.state == "waiting" || r.state == "allowed") {
        // Still waiting and already answered are refused alike (never sent or paid twice) but said apart.
        let (reason, message) = if first.state == "allowed" {
            ("already_answered", "This request was already answered and charged; it is not sent or paid for twice.")
        } else {
            ("duplicate_request", "This request is still waiting for its reply; it is not sent or paid for twice.")
        };
        return Err(MiniError::new(ErrorCode::Conflict, message).with_detail(json!({
            "code": "duplicate_request", "reason": reason, "requestId": first.id, "state": first.state,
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

/// Settles a waiting request as `allowed` with what was booked; `estimated` when the provider reported no usage and the
/// cost came from sizes.
pub fn settled(tx: &mut dyn Tx, id: &str, input: i64, output: i64, cost: i64, estimated: bool) -> MiniResult<()> {
    let u = UsageTotals { input_tokens: input.max(0), output_tokens: output.max(0), cost_micros: cost.max(0), requests: 1 };
    tx.gateway_request_finish(id, "allowed", estimated.then_some("usage_estimated"), &u, now_ms())?;
    Ok(())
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
        "nextStep": (r.state == "declined" || r.reason.as_deref() == Some("outcome_unknown")).then(|| r.reason.as_deref().and_then(|x| next_step(x, r.scope.as_deref()))).flatten(),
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
    let mut booked = UsageTotals::default();
    let (mut waiting, mut declined, mut failed, mut estimated) = (0, 0, 0, 0);
    for r in &rows {
        match r.state.as_str() {
            "allowed" => {
                booked.input_tokens += r.usage.input_tokens;
                booked.output_tokens += r.usage.output_tokens;
                booked.cost_micros += r.usage.cost_micros;
                booked.requests += 1;
                estimated += i64::from(r.reason.as_deref() == Some("usage_estimated"));
            }
            "waiting" => waiting += 1,
            "declined" => declined += 1,
            _ => failed += 1,
        }
    }
    let mut diffs = Vec::new();
    for (name, reported, portal) in [("inputTokens", input, booked.input_tokens), ("outputTokens", output, booked.output_tokens), ("requests", requests, booked.requests)] {
        if let Some(rep) = reported.filter(|r| *r != portal) {
            diffs.push(json!({"field": name, "run": rep, "portal": portal}));
        }
    }
    let mut members: Vec<&str> = rows.iter().map(|r| r.user_id.as_str()).collect();
    members.sort_unstable();
    members.dedup();
    let verdict = if rows.is_empty() {
        "unknown_run"
    } else if members.len() > 1 {
        diffs.clear();
        "several_members"
    } else if waiting > 0 {
        "pending"
    } else if diffs.is_empty() {
        "match"
    } else if estimated > 0 {
        "estimated"
    } else {
        "mismatch"
    };
    let explain = match verdict {
        "unknown_run" => "The Portal has no gateway requests for this run: it did not go through this organisation's gateway, or it is not yours.",
        "pending" => "Some of this run's requests are still waiting for a reply; reconcile again when the run has finished.",
        "match" => "The Portal booked exactly what the run reports.",
        "several_members" => "More than one member's calls carry this run id, so they are not compared with one run's outcome; pick a member to reconcile their share.",
        "estimated" => "The provider reported no usage for some requests, so the Portal booked a deliberate over-estimate from sizes.",
        _ => "The Portal's booking differs from the run outcome; the requests below show what was booked for each call.",
    };
    let mut list = Vec::with_capacity(rows.len());
    for r in &rows {
        let ws = workspace_label(tx, user, admin, &r.workspace_id)?;
        list.push(row_json(tx, r, admin, ws)?);
    }
    let by_member = if members.len() > 1 {
        let mut v = Vec::with_capacity(members.len());
        for uid in &members {
            let mine = rows.iter().filter(|r| r.user_id == *uid && r.state == "allowed");
            let (n, i, o, c) = mine.fold((0, 0, 0, 0), |(n, i, o, c), r| (n + 1, i + r.usage.input_tokens, o + r.usage.output_tokens, c + r.usage.cost_micros));
            v.push(json!({"user": user_brief(tx, uid)?, "requests": n, "inputTokens": i, "outputTokens": o, "costMicros": c}));
        }
        Some(v)
    } else {
        None
    };
    Ok(json!({
        "runId": run, "verdict": verdict, "explain": explain, "differences": diffs, "byMember": by_member,
        "portal": {"inputTokens": booked.input_tokens, "outputTokens": booked.output_tokens, "costMicros": booked.cost_micros, "requests": booked.requests,
                   "waiting": waiting, "declined": declined, "failed": failed, "estimated": estimated},
        "requests": list,
    }))
}

/// A fresh decision id, the same one the caller sees as `x-mini-request-id`.
pub fn new_request_id() -> String {
    new_id("gwr")
}
