//! Org model gateway settings, budgets and the usage ledger (docs/design/portal-realtime-and-gateway.md § 5).
//!
//! Money is integer micro-USD (`1_000_000 = $1`), never a float. An upstream provider key is stored with the
//! config and is never serialized back: clients see `keySet` and the last four characters (`keyHint`).
//! `meter` checks and records in one write transaction, so two concurrent calls cannot both squeeze under a limit.

use super::{audit, find_org, user_brief};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Map, Value};

pub const PROVIDER_KINDS: &[&str] = &["anthropic", "openai", "openai_compatible", "google", "bedrock", "vertex"];
pub const MAX_PROVIDERS: usize = 10;
pub const MAX_ALLOWED_MODELS: usize = 100;
/// 1 trillion micro-USD ($1M): far above any real budget, far below `i64::MAX`, so sums cannot overflow.
pub const MAX_MICROS: i64 = 1_000_000_000_000;
pub const MAX_TOKENS: i64 = 1_000_000_000;

// ---------------------------------------------------------------- time

/// `(YYYY-MM, YYYY-MM-DD)` of a unix-ms instant in UTC (proleptic Gregorian, Hinnant's civil_from_days).
pub fn month_and_day(ms: i64) -> (String, String) {
    let z = ms.div_euclid(86_400_000) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    (format!("{y:04}-{m:02}"), format!("{y:04}-{m:02}-{d:02}"))
}

fn utc_month_start(ms: i64, day: &str) -> i64 {
    let ordinal = day.rsplit('-').next().and_then(|d| d.parse::<i64>().ok()).unwrap_or(1);
    (ms.div_euclid(86_400_000) - ordinal + 1) * 86_400_000
}

// ---------------------------------------------------------------- stored config

/// The stored config with defaults filled in. `providers[].secret` is present here and only here.
#[derive(Debug, Clone)]
struct Config {
    enabled: bool,
    default_model: Option<String>,
    allowed_models: Vec<String>,
    monthly_budget_micros: i64,
    per_member_daily_micros: i64,
    workspace_budgets: Map<String, Value>,
    providers: Vec<Provider>,
}

#[derive(Debug, Clone)]
struct Provider {
    id: String,
    kind: String,
    base_url: Option<String>,
    secret: Option<String>,
}

impl Provider {
    fn key_hint(&self) -> Option<String> {
        let s = self.secret.as_deref()?;
        let tail: String = s.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
        Some(format!("…{tail}"))
    }
    fn stored(&self) -> Value {
        json!({"id": self.id, "kind": self.kind, "baseUrl": self.base_url, "secret": self.secret})
    }
    fn masked(&self, detail: bool) -> Value {
        let mut v = json!({"id": self.id, "kind": self.kind, "keySet": self.secret.is_some()});
        if detail {
            v["baseUrl"] = json!(self.base_url);
            v["keyHint"] = json!(self.key_hint());
        }
        v
    }
}

impl Config {
    fn load(row: Option<&GatewayConfigRow>) -> Config {
        let v = row.map(|r| &r.config).cloned().unwrap_or(Value::Null);
        let strs = |k: &str| -> Vec<String> {
            v.get(k).and_then(Value::as_array).map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default()
        };
        Config {
            enabled: v.get("enabled").and_then(Value::as_bool).unwrap_or(false),
            default_model: v.get("defaultModel").and_then(Value::as_str).map(String::from),
            allowed_models: strs("allowedModels"),
            monthly_budget_micros: v.get("monthlyBudgetMicros").and_then(Value::as_i64).unwrap_or(0),
            per_member_daily_micros: v.get("perMemberDailyMicros").and_then(Value::as_i64).unwrap_or(0),
            workspace_budgets: v.get("workspaceBudgetsMicros").and_then(Value::as_object).cloned().unwrap_or_default(),
            providers: v
                .get("providers")
                .and_then(Value::as_array)
                .map(|a| {
                    a.iter()
                        .filter_map(|p| {
                            Some(Provider {
                                id: p.get("id")?.as_str()?.to_string(),
                                kind: p.get("kind")?.as_str()?.to_string(),
                                base_url: p.get("baseUrl").and_then(Value::as_str).map(String::from),
                                secret: p.get("secret").and_then(Value::as_str).map(String::from),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default(),
        }
    }

    fn stored(&self) -> Value {
        json!({
            "enabled": self.enabled, "defaultModel": self.default_model, "allowedModels": self.allowed_models,
            "monthlyBudgetMicros": self.monthly_budget_micros, "perMemberDailyMicros": self.per_member_daily_micros,
            "workspaceBudgetsMicros": self.workspace_budgets,
            "providers": self.providers.iter().map(Provider::stored).collect::<Vec<_>>(),
        })
    }

    /// What a client may see. Members get the shape of the providers but not where they point.
    fn public(&self, row: Option<&GatewayConfigRow>, detail: bool, tx: &mut dyn Tx) -> MiniResult<Value> {
        let updated_by = match row {
            Some(r) => user_brief(tx, &r.updated_by)?,
            None => Value::Null,
        };
        Ok(json!({
            "enabled": self.enabled, "defaultModel": self.default_model, "allowedModels": self.allowed_models,
            "monthlyBudgetMicros": self.monthly_budget_micros, "perMemberDailyMicros": self.per_member_daily_micros,
            "workspaceBudgetsMicros": self.workspace_budgets,
            "providers": self.providers.iter().map(|p| p.masked(detail)).collect::<Vec<_>>(),
            "updatedAt": row.map(|r| r.updated_at), "updatedBy": updated_by,
        }))
    }
}

fn remaining(limit: i64, spent: i64) -> Value {
    if limit > 0 { json!((limit - spent).max(0)) } else { Value::Null }
}

// ---------------------------------------------------------------- read

/// `GET /orgs/{org}/gateway`.
pub fn get(tx: &mut dyn Tx, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let can_manage = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let row = tx.gateway_config(&org.id)?;
    let cfg = Config::load(row.as_ref());
    let now = now_ms();
    let (month, day) = month_and_day(now);
    let estimate_rows = tx.gateway_booked_estimates_by_workspace(&org.id, utc_month_start(now, &day), now)?;
    let estimated_total = estimate_rows.iter().fold(0_i64, |sum, (_, cost)| sum.saturating_add(*cost));
    let estimated_by_ws: std::collections::HashMap<_, _> = estimate_rows.into_iter().collect();
    let total = tx.gateway_usage_sum(&org.id, &UsageFilter { month_ym: month.clone(), ..Default::default() })?;
    let mine = tx.gateway_usage_sum(&org.id, &UsageFilter { month_ym: month.clone(), day_ymd: Some(day), user_id: Some(user.id.clone()), ..Default::default() })?;
    let booked = tx.gateway_usage_by_workspace(&org.id, &month)?;
    let booked_by_ws: std::collections::HashMap<_, _> = booked.iter().map(|(id, t)| (id.as_str(), t.cost_micros)).collect();
    let waiting = tx.gateway_inflight_by_workspace(&org.id, now - super::gateway_log::STALE_WAITING_MS)?;
    let (waiting_total, unconfirmed_total) = waiting.iter().fold((0_i64, 0_i64), |(sum, unsure), (_, held, unconfirmed)|
        (sum.saturating_add(*held), unsure.saturating_add(*unconfirmed)));
    let waiting: std::collections::HashMap<_, _> = waiting.into_iter().map(|(id, held, unconfirmed)| (id, (held, unconfirmed))).collect();
    let (joint, joint_by_ws) = super::joint_run::commitments(tx, &org.id, &month, None)?;
    let org_amounts = CapacityAmounts { booked: total.cost_micros, waiting: waiting_total, joint };
    let org_capacity = org_amounts.view(cfg.monthly_budget_micros, None, estimated_total, unconfirmed_total);
    let org_remainder = org_amounts.remainder(cfg.monthly_budget_micros);
    let mut visible_workspaces = std::collections::HashMap::new();
    let mut workspace_capacity = Vec::new();
    for ws in tx.workspaces_for_org(&org.id)? {
        if !can_manage && !perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.id.clone()))? { continue; }
        let (held, unconfirmed) = waiting.get(&ws.id).copied().unwrap_or_default();
        let amounts = CapacityAmounts {
            booked: booked_by_ws.get(ws.id.as_str()).copied().unwrap_or(0),
            waiting: held,
            joint: joint_by_ws.get(&ws.id).copied().unwrap_or_default(),
        };
        let limit = cfg.workspace_budgets.get(&ws.id).and_then(Value::as_i64).unwrap_or(0);
        workspace_capacity.push(json!({"workspaceId":ws.id, "capacity":amounts.view(limit, org_remainder, estimated_by_ws.get(&ws.id).copied().unwrap_or(0), unconfirmed)}));
        visible_workspaces.insert(ws.id, ws.name);
    }
    let mut by_ws = Vec::new();
    for (ws_id, t) in booked {
        // Workspace names are only shown to people who can see the workspace; others get the spend without a name.
        let name = if ws_id.is_empty() {
            Some("No workspace".to_string())
        } else {
            visible_workspaces.get(&ws_id).cloned()
        };
        let budget = cfg.workspace_budgets.get(&ws_id).and_then(Value::as_i64).unwrap_or(0);
        by_ws.push(json!({
            "workspaceId": if ws_id.is_empty() { Value::Null } else { json!(ws_id) }, "name": name,
            "spentMicros": t.cost_micros, "inputTokens": t.input_tokens, "outputTokens": t.output_tokens,
            "requests": t.requests, "budgetMicros": budget,
        }));
    }
    Ok(json!({
        "gateway": cfg.public(row.as_ref(), can_manage, tx)?,
        "canManage": can_manage,
        "supportsConditionalSave": true,
        "usage": {
            "month": month, "spentMicros": total.cost_micros, "remainingMicros": org_remainder.map(|left| left.max(0)),
            "budgetCapacity": {"organization":org_capacity, "workspaces":workspace_capacity},
            "inputTokens": total.input_tokens, "outputTokens": total.output_tokens, "requests": total.requests,
            "myTodayMicros": mine.cost_micros, "myTodayRemainingMicros": remaining(cfg.per_member_daily_micros, mine.cost_micros),
            "byWorkspace": by_ws,
        },
    }))
}

// ---------------------------------------------------------------- write

fn micros(v: &Value, what: &str) -> MiniResult<i64> {
    match v.as_i64() {
        Some(n) if (0..=MAX_MICROS).contains(&n) => Ok(n),
        _ => Err(MiniError::invalid(format!("{what} must be a whole number of micro-USD from 0 (unlimited) to {MAX_MICROS}."))),
    }
}

fn model_name(s: &str, what: &str) -> MiniResult<String> {
    let t = s.trim();
    if t.is_empty() || t.len() > 120 || t.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(MiniError::invalid(format!("{what} is a model id of 1 to 120 characters without spaces.")));
    }
    Ok(t.to_string())
}

fn base_url(s: &str) -> MiniResult<String> {
    let bad = || MiniError::invalid("A provider base URL is an https:// URL (http:// only for localhost) without credentials.");
    let t = s.trim();
    if t.len() > 300 || t.chars().any(|c| c.is_control() || c.is_whitespace()) || t.contains('@') || t.contains('#') || t.contains('?') {
        return Err(bad());
    }
    let uri = t.parse::<ureq::http::Uri>().map_err(|_| bad())?;
    let host = uri.host().unwrap_or_default();
    let ok = match uri.scheme_str() {
        Some("https") => !host.is_empty(),
        Some("http") => matches!(host, "localhost" | "127.0.0.1" | "[::1]" | "::1"),
        _ => false,
    };
    if ok { Ok(t.trim_end_matches('/').to_string()) } else { Err(bad()) }
}

fn parse_providers(list: &[Value], old: &[Provider]) -> MiniResult<Vec<Provider>> {
    if list.len() > MAX_PROVIDERS {
        return Err(MiniError::invalid(format!("At most {MAX_PROVIDERS} providers.")));
    }
    let mut out: Vec<Provider> = Vec::new();
    for p in list {
        let kind = p.get("kind").and_then(Value::as_str).unwrap_or_default();
        if !PROVIDER_KINDS.contains(&kind) {
            return Err(MiniError::invalid(format!("A provider kind is one of: {}.", PROVIDER_KINDS.join(", "))));
        }
        let id = p.get("id").and_then(Value::as_str).filter(|s| !s.is_empty());
        let prev = id.and_then(|i| old.iter().find(|o| o.id == i));
        if id.is_some() && prev.is_none() {
            return Err(MiniError::invalid("Unknown provider id; leave it out to add a provider."));
        }
        let base = match p.get("baseUrl") {
            None => prev.and_then(|o| o.base_url.clone()),
            Some(Value::Null) => None,
            Some(Value::String(s)) if s.trim().is_empty() => None,
            Some(Value::String(s)) => Some(base_url(s)?),
            Some(_) => return Err(MiniError::invalid("baseUrl must be a string.")),
        };
        // Absent keeps the stored key; null or "" removes it; a string replaces it. The key is never read back out.
        let secret = match p.get("secret") {
            None => prev.and_then(|o| o.secret.clone()),
            Some(Value::Null) => None,
            Some(Value::String(s)) if s.is_empty() => None,
            Some(Value::String(s)) => {
                let t = s.trim();
                if t.len() < 8 || t.len() > 512 || t.chars().any(|c| c.is_control() || c.is_whitespace()) {
                    return Err(MiniError::invalid("A provider key is 8 to 512 characters without spaces."));
                }
                Some(t.to_string())
            }
            Some(_) => return Err(MiniError::invalid("secret must be a string.")),
        };
        let id = id.map(String::from).unwrap_or_else(|| new_id("gwp"));
        if out.iter().any(|o| o.id == id) {
            return Err(MiniError::invalid("A provider appears twice."));
        }
        out.push(Provider { id, kind: kind.to_string(), base_url: base, secret });
    }
    Ok(out)
}

/// `PUT /orgs/{org}/gateway`: a partial update (keys left out stay as they are).
pub fn put(tx: &mut dyn Tx, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let obj = body.as_object().ok_or_else(|| MiniError::invalid("Send a JSON object."))?;
    let row = tx.gateway_config(&org.id)?;
    if let Some(v) = obj.get("expectedUpdatedAt") {
        let expected = if v.is_null() {
            None
        } else {
            Some(v.as_i64().filter(|n| *n >= 0)
                .ok_or_else(|| MiniError::invalid("expectedUpdatedAt must be the saved gateway timestamp or null."))?)
        };
        if expected != row.as_ref().map(|r| r.updated_at) {
            return Err(MiniError::new(ErrorCode::Conflict, "The gateway settings changed. Review the current settings before saving.")
                .with_detail(json!({"reason": "gateway_changed"})));
        }
    }
    let mut cfg = Config::load(row.as_ref());
    let mut changed: Vec<&str> = Vec::new();
    if let Some(v) = obj.get("enabled") {
        cfg.enabled = v.as_bool().ok_or_else(|| MiniError::invalid("enabled must be true or false."))?;
        changed.push("enabled");
    }
    if let Some(v) = obj.get("defaultModel") {
        cfg.default_model = match v {
            Value::Null => None,
            Value::String(s) if s.trim().is_empty() => None,
            Value::String(s) => Some(model_name(s, "defaultModel")?),
            _ => return Err(MiniError::invalid("defaultModel must be a string or null.")),
        };
        changed.push("defaultModel");
    }
    if let Some(v) = obj.get("allowedModels") {
        let list = v.as_array().ok_or_else(|| MiniError::invalid("allowedModels must be a list."))?;
        if list.len() > MAX_ALLOWED_MODELS {
            return Err(MiniError::invalid(format!("At most {MAX_ALLOWED_MODELS} allowed models.")));
        }
        let mut out: Vec<String> = Vec::new();
        for m in list {
            let m = model_name(m.as_str().unwrap_or_default(), "An allowed model")?;
            if !out.contains(&m) {
                out.push(m);
            }
        }
        cfg.allowed_models = out;
        changed.push("allowedModels");
    }
    if let Some(v) = obj.get("monthlyBudgetMicros") {
        cfg.monthly_budget_micros = micros(v, "monthlyBudgetMicros")?;
        changed.push("monthlyBudgetMicros");
    }
    if let Some(v) = obj.get("perMemberDailyMicros") {
        cfg.per_member_daily_micros = micros(v, "perMemberDailyMicros")?;
        changed.push("perMemberDailyMicros");
    }
    if let Some(v) = obj.get("workspaceBudgetsMicros") {
        let m = v.as_object().ok_or_else(|| MiniError::invalid("workspaceBudgetsMicros maps workspace ids to micro-USD."))?;
        let mut out = Map::new();
        for (ws, n) in m {
            let w = tx.workspace_by_id(ws)?.filter(|w| w.org_id == org.id).ok_or_else(|| MiniError::invalid("A workspace budget names a workspace that is not in this organization."))?;
            let n = micros(n, "A workspace budget")?;
            if n > 0 {
                out.insert(w.id, json!(n));
            }
        }
        cfg.workspace_budgets = out;
        changed.push("workspaceBudgetsMicros");
    }
    if let Some(v) = obj.get("providers") {
        let list = v.as_array().ok_or_else(|| MiniError::invalid("providers must be a list."))?;
        cfg.providers = parse_providers(list, &cfg.providers)?;
        changed.push("providers");
    }
    if let Some(d) = &cfg.default_model {
        if !cfg.allowed_models.is_empty() && !cfg.allowed_models.contains(d) {
            return Err(MiniError::invalid("The default model must be one of the allowed models."));
        }
    }
    if cfg.enabled && cfg.providers.is_empty() {
        return Err(MiniError::invalid("Add an upstream provider before turning the gateway on."));
    }
    // Two writes in one millisecond (or after a clock adjustment) must still have different review revisions.
    let now = now_ms();
    let updated_at = match row.as_ref() {
        Some(old) if old.updated_at >= now => old.updated_at.checked_add(1).ok_or_else(|| MiniError::internal("The saved gateway timestamp is out of range."))?,
        _ => now,
    };
    let new = GatewayConfigRow { org_id: org.id.clone(), config: cfg.stored(), updated_by: user.id.clone(), updated_at };
    tx.put_gateway_config(&new)?;
    // The audit row (and the `gateway.updated` event built from it) names what changed, never a key.
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "gateway.update",
        "gateway",
        &org.id,
        json!({
            "changed": changed, "enabled": cfg.enabled, "defaultModel": cfg.default_model,
            "monthlyBudgetMicros": cfg.monthly_budget_micros, "perMemberDailyMicros": cfg.per_member_daily_micros,
            "allowedModels": cfg.allowed_models.len(), "providers": cfg.providers.len(),
        }),
    )?;
    get(tx, user, &org.id)
}

// ---------------------------------------------------------------- meter

fn count(v: &Value, key: &str, max: i64) -> MiniResult<i64> {
    match v.get(key) {
        None | Some(Value::Null) => Ok(0),
        Some(n) => match n.as_i64() {
            Some(n) if (0..=max).contains(&n) => Ok(n),
            _ => Err(MiniError::invalid(format!("{key} must be a whole number from 0 to {max}."))),
        },
    }
}

fn denied(reason: &str, message: String, extra: Value) -> MiniError {
    let mut d = json!({"code": reason, "reason": reason});
    if let (Some(o), Some(e)) = (d.as_object_mut(), extra.as_object()) {
        o.extend(e.clone());
    }
    MiniError::new(ErrorCode::DeniedByRule, message).with_detail(d)
}

struct CapacityAmounts {
    booked: i64,
    waiting: i64,
    joint: super::joint_run::JointCommitment,
}

impl CapacityAmounts {
    fn used(&self) -> i64 {
        self.booked.saturating_add(self.waiting).saturating_add(self.joint.reserved).saturating_add(self.joint.settled)
    }

    fn remainder(&self, limit: i64) -> Option<i64> {
        (limit > 0).then(|| limit.saturating_sub(self.used()))
    }

    fn view(&self, limit: i64, org_remainder: Option<i64>, booked_estimates: i64, unconfirmed: i64) -> Value {
        let own = self.remainder(limit);
        let available = own.into_iter().chain(org_remainder).min().map(|left| left.max(0));
        json!({
            "bookedMicros": self.booked, "pendingMicros": self.waiting, "unconfirmedMicros": unconfirmed,
            "bookedEstimatedMicros": (0..=self.booked).contains(&booked_estimates).then_some(booked_estimates),
            "jointReservedMicros": self.joint.reserved, "jointSettledMicros": self.joint.settled,
            "committedMicros": self.used(), "limitMicros": (limit > 0).then_some(limit),
            "availableMicros": available, "limitedByOrganization": org_remainder.is_some_and(|org| own.is_none_or(|ws| org <= ws)),
        })
    }
}

/// Shared monthly cap snapshots; keep the organization and workspace pools separate.
pub(super) struct SharedModelCapacity {
    org: Option<crate::joint_run::Capacity>,
    workspace: Option<crate::joint_run::Capacity>,
}

impl SharedModelCapacity {
    pub(super) fn binding(&self) -> Option<&crate::joint_run::Capacity> {
        self.org.iter().chain(self.workspace.iter()).min_by_key(|cap| cap.limit_micros.map(|limit| limit.saturating_sub(cap.used_micros)))
    }
}

pub(super) fn shared_model_capacity(
    tx: &mut dyn Tx, org: &str, workspace: &str, now: i64, except_joint: Option<&str>,
) -> MiniResult<SharedModelCapacity> {
    let cfg = Config::load(tx.gateway_config(org)?.as_ref());
    shared_capacity_with_config(tx, org, workspace, now, except_joint, &cfg)
}

fn shared_capacity_with_config(
    tx: &mut dyn Tx, org: &str, workspace: &str, now: i64, except_joint: Option<&str>, cfg: &Config,
) -> MiniResult<SharedModelCapacity> {
    use crate::joint_run::Capacity;
    let workspace_limit = cfg.workspace_budgets.get(workspace).and_then(Value::as_i64).unwrap_or(0);
    let org_limit = cfg.monthly_budget_micros;
    if org_limit <= 0 && (workspace_limit <= 0 || workspace.is_empty()) {
        return Ok(SharedModelCapacity { org: None, workspace: None });
    }
    let (month, _) = month_and_day(now);
    let (org_joint, joint_by_ws) = super::joint_run::commitments(tx, org, &month, except_joint)?;
    let workspace_joint = joint_by_ws.get(workspace).copied().unwrap_or_default();
    // Like proxy admission, hold still-pending estimates until they are booked or expire.
    let since = now - super::gateway_log::STALE_WAITING_MS;
    let mut cap = |scope, workspace: Option<&str>, limit, joint| -> MiniResult<Capacity> {
        let booked = tx.gateway_usage_sum(org, &UsageFilter {
            month_ym: month.clone(), workspace_id: workspace.map(str::to_owned), ..Default::default()
        })?.cost_micros;
        let waiting = tx.gateway_inflight_micros(org, workspace, None, since)?;
        Ok(Capacity {
            scope, limit_micros: Some(limit),
            used_micros: CapacityAmounts { booked, waiting, joint }.used(),
        })
    };
    Ok(SharedModelCapacity {
        org: (org_limit > 0).then(|| cap("org", None, org_limit, org_joint)).transpose()?,
        workspace: (workspace_limit > 0 && !workspace.is_empty())
            .then(|| cap("workspace", Some(workspace), workspace_limit, workspace_joint)).transpose()?,
    })
}

/// `POST /orgs/{org}/gateway/meter`: checks the gateway switch, the model allow-list and the budgets, then records
/// the request. A refusal records nothing. A refused call is `403 denied_by_rule` with `detail.reason`:
/// `gateway_disabled`, `model_not_allowed` or `budget_exceeded` (`detail.scope`: `org`, `member` or `workspace`,
/// with `limitMicros` and `spentMicros` committed to that limit). Cost is reported by the caller, not priced here.
pub fn meter(tx: &mut dyn Tx, user: &User, org_key: &str, body: Value) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::UseGateway, &Target::Org(org.id.clone()))?;
    let model = model_name(body.get("model").and_then(Value::as_str).unwrap_or_default(), "model")?;
    let input = count(&body, "inputTokens", MAX_TOKENS)?;
    let output = count(&body, "outputTokens", MAX_TOKENS)?;
    let cost = count(&body, "costMicros", MAX_MICROS)?;
    let ws_id = match body.get("workspaceId").and_then(Value::as_str).filter(|s| !s.is_empty()) {
        Some(w) => {
            let ws = tx.workspace_by_id(w)?.filter(|ws| ws.org_id == org.id).ok_or_else(|| MiniError::not_found("Workspace not found."))?;
            perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.id.clone()))?;
            ws.id
        }
        None => String::new(),
    };
    let cfg = Config::load(tx.gateway_config(&org.id)?.as_ref());
    if !cfg.enabled {
        return Err(denied("gateway_disabled", "The organization model gateway is turned off.".into(), json!({})));
    }
    if !cfg.allowed_models.is_empty() && !cfg.allowed_models.contains(&model) {
        return Err(denied("model_not_allowed", format!("The model '{model}' is not allowed by your organization."), json!({"model": model, "allowedModels": cfg.allowed_models})));
    }
    let now = now_ms();
    let (month, day) = month_and_day(now);
    let month_filter = UsageFilter { month_ym: month.clone(), ..Default::default() };
    let over = |scope: &str, limit: i64, spent: i64| {
        denied(
            "budget_exceeded",
            format!("This request would go over the {scope} budget."),
            json!({"scope": scope, "period": month, "limitMicros": limit, "spentMicros": spent, "requestMicros": cost}),
        )
    };
    let capacity = shared_capacity_with_config(tx, &org.id, &ws_id, now, None, &cfg)?;
    if let Some((cap, limit)) = capacity.binding().and_then(|cap| cap.limit_micros.map(|limit| (cap, limit))) {
        if cap.used_micros.saturating_add(cost) > limit {
            return Err(over(cap.scope, limit, cap.used_micros));
        }
    }
    let org_spent = tx.gateway_usage_sum(&org.id, &month_filter)?.cost_micros;
    let mine_today = tx.gateway_usage_sum(&org.id, &UsageFilter { day_ymd: Some(day.clone()), user_id: Some(user.id.clone()), ..month_filter.clone() })?.cost_micros;
    if cfg.per_member_daily_micros > 0 && mine_today + cost > cfg.per_member_daily_micros {
        return Err(over("member", cfg.per_member_daily_micros, mine_today));
    }
    tx.gateway_usage_record(&org.id, &ws_id, &user.id, &month, &day, &UsageTotals { input_tokens: input, output_tokens: output, cost_micros: cost, requests: 1 })?;
    let spent = org_spent + cost;
    Ok(json!({
        "allowed": true, "model": model, "month": month, "spentMicros": spent,
        "remainingMicros": capacity.org.and_then(|cap| cap.available()).map(|free| free - cost),
        "memberTodayMicros": mine_today + cost, "memberTodayRemainingMicros": remaining(cfg.per_member_daily_micros, mine_today + cost),
    }))
}

// ---------------------------------------------------------------- upstream proxy (pre-flight and settlement)

/// Which wire format a proxied call speaks.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Wire {
    /// `POST …/gateway/v1/messages`.
    Anthropic,
    /// `POST …/gateway/v1/chat/completions`.
    OpenAi,
}

/// Everything the proxy needs after the pre-flight: who is calling, which provider to use and with which key.
/// `secret` is only ever put in an upstream request header: it is not `Debug`-printed and never leaves the process.
#[derive(Clone)]
pub struct ProxyRoute {
    pub org_id: String,
    pub workspace_id: String,
    pub user_id: String,
    pub provider_kind: String,
    pub base_url: Option<String>,
    pub secret: String,
    /// The model name to send upstream (a `providerId/` prefix removed).
    pub model: String,
    /// Remaining org budget for the month in micro-USD (`None` = unlimited).
    pub remaining_micros: Option<i64>,
    /// Estimated amount held atomically in the Gateway decision log before forwarding.
    pub held_micros: i64,
}

impl std::fmt::Debug for ProxyRoute {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ProxyRoute").field("org_id", &self.org_id).field("provider_kind", &self.provider_kind).field("model", &self.model).finish_non_exhaustive()
    }
}

/// The provider a request is for: an explicit `providerId/model` prefix names it, otherwise the first provider with a key
/// whose kind speaks this wire format; `kind_hint` (the client's `X-Mini-Provider-Kind`) prefers a provider of that exact kind.
fn pick_provider<'a>(cfg: &'a Config, wire: Wire, model: &str, kind_hint: Option<&str>) -> MiniResult<(&'a Provider, String)> {
    let speaks = |p: &Provider| match wire {
        Wire::Anthropic => p.kind == "anthropic",
        Wire::OpenAi => p.kind == "openai" || p.kind == "openai_compatible",
    };
    if let Some((prefix, rest)) = model.split_once('/') {
        if let Some(p) = cfg.providers.iter().find(|p| p.id == prefix) {
            if !speaks(p) {
                return Err(MiniError::invalid("That provider does not speak this API. Use the other gateway endpoint."));
            }
            return Ok((p, rest.to_string()));
        }
    }
    let hinted = kind_hint.and_then(|k| cfg.providers.iter().find(|p| p.kind == k && speaks(p) && p.secret.is_some()));
    hinted
        .or_else(|| cfg.providers.iter().find(|p| speaks(p) && p.secret.is_some()))
        .map(|p| (p, model.to_string()))
        .ok_or_else(|| MiniError::invalid("The organization has no upstream provider with a key for this API."))
}

/// The caller-supplied part of a proxied request that [`proxy_preflight`] checks.
#[derive(Clone, Copy)]
pub struct ProxyAsk<'a> {
    pub org_key: &'a str,
    pub workspace: Option<&'a str>,
    pub model: Option<&'a str>,
    pub kind_hint: Option<&'a str>,
    pub client_request_id: Option<&'a str>,
}

/// Checks before a request is forwarded: the caller may use the gateway (and see the `X-Mini-Workspace` workspace), the gateway is
/// on, the model is allowed and its estimate fits the shared monthly budget. Same refusals as [`meter`] (`gateway_disabled`, `model_not_allowed`,
/// `budget_exceeded`); nothing is recorded. The reply names the provider whose stored key the portal will use.
pub fn proxy_preflight(tx: &mut dyn Tx, user: &User, wire: Wire, ask: &ProxyAsk<'_>, estimate: impl FnOnce(&str) -> i64) -> MiniResult<ProxyRoute> {
    let ProxyAsk { org_key, workspace, model, kind_hint, client_request_id } = *ask;
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::UseGateway, &Target::Org(org.id.clone()))?;
    let sent = model_name(model.unwrap_or_default(), "model")?;
    let ws_id = match workspace.map(str::trim).filter(|s| !s.is_empty()) {
        Some(w) => {
            let ws = tx.workspace_by_id(w)?.filter(|ws| ws.org_id == org.id).ok_or_else(|| MiniError::not_found("Workspace not found."))?;
            perm::require(tx, user, Perm::ViewWorkspace, &Target::Workspace(ws.id.clone()))?;
            ws.id
        }
        None => String::new(),
    };
    let cfg = Config::load(tx.gateway_config(&org.id)?.as_ref());
    if !cfg.enabled {
        return Err(denied("gateway_disabled", "The organization model gateway is turned off.".into(), json!({})));
    }
    let (provider, model) = pick_provider(&cfg, wire, &sent, kind_hint)?;
    if !cfg.allowed_models.is_empty() && !cfg.allowed_models.contains(&sent) && !cfg.allowed_models.contains(&model) {
        return Err(denied("model_not_allowed", format!("The model '{model}' is not allowed by your organization."), json!({"model": model, "allowedModels": cfg.allowed_models})));
    }
    let secret = provider.secret.clone().ok_or_else(|| MiniError::invalid("The organization's provider has no key set."))?;
    // Tell an authorized retry about an existing outcome even if the hold now consumes its budget.
    super::gateway_log::check_duplicate(tx, &org.id, &user.id, client_request_id)?;
    let now = now_ms();
    let (month, day) = month_and_day(now);
    let month_filter = UsageFilter { month_ym: month.clone(), ..Default::default() };
    let since = now - super::gateway_log::STALE_WAITING_MS;
    let capacity = shared_capacity_with_config(tx, &org.id, &ws_id, now, None, &cfg)?;
    let binding = capacity.binding();
    if let Some(cap) = binding {
        // A model not in Portal's pricing table cannot enter a finite monthly pool on a guessed rate.
        if crate::gateway_proxy::pricing::known_rate(&model).is_none() {
            return Err(denied("pricing_unavailable", "Portal has no price for this model under the monthly budget.".into(),
                json!({"scope":cap.scope, "period":month})));
        }
    }
    let held = estimate(&model);
    if let Some((cap, limit)) = binding.and_then(|cap| cap.limit_micros.map(|limit| (cap, limit))) {
        if cap.used_micros >= limit || cap.used_micros.saturating_add(held) > limit {
            return Err(denied("budget_exceeded", format!("This request’s estimate does not fit the {} budget.", cap.scope),
                json!({"scope":cap.scope,"period":month,"limitMicros":limit,"spentMicros":cap.used_micros,"requestMicros":held})));
        }
    }
    if cfg.per_member_daily_micros > 0 {
        let spent = tx.gateway_usage_sum(&org.id, &UsageFilter { day_ymd: Some(day), user_id: Some(user.id.clone()), ..month_filter })?.cost_micros
            + tx.gateway_inflight_micros(&org.id, None, Some(&user.id), since)?;
        if spent >= cfg.per_member_daily_micros {
            return Err(denied("budget_exceeded", "The member budget is used up.".into(),
                json!({"scope":"member","period":month,"limitMicros":cfg.per_member_daily_micros,"spentMicros":spent})));
        }
    }
    Ok(ProxyRoute {
        org_id: org.id,
        workspace_id: ws_id,
        user_id: user.id.clone(),
        provider_kind: provider.kind.clone(),
        base_url: provider.base_url.clone(),
        secret,
        model,
        remaining_micros: capacity.org.and_then(|cap| cap.available()),
        held_micros: held,
    })
}

/// Books a finished (or cut-off) proxied request in the usage ledger. Never refuses: a request that went over its budget
/// is booked at what it cost, and the next pre-flight stops the spending.
pub fn proxy_settle(tx: &mut dyn Tx, route: &ProxyRoute, input_tokens: i64, output_tokens: i64, cost_micros: i64, settled_at: i64) -> MiniResult<()> {
    let (month, day) = month_and_day(settled_at);
    let add = UsageTotals {
        input_tokens: input_tokens.clamp(0, MAX_TOKENS),
        output_tokens: output_tokens.clamp(0, MAX_TOKENS),
        cost_micros: cost_micros.clamp(0, MAX_MICROS),
        requests: 1,
    };
    tx.gateway_usage_record(&route.org_id, &route.workspace_id, &route.user_id, &month, &day, &add)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_dates() {
        assert_eq!(month_and_day(0), ("1970-01".into(), "1970-01-01".into()));
        // 2026-11-11T12:00:00Z
        assert_eq!(month_and_day(1_794_398_400_000), ("2026-11".into(), "2026-11-11".into()));
        // leap day and the second before a month change
        assert_eq!(month_and_day(951_782_400_000).1, "2000-02-29");
        assert_eq!(month_and_day(1_798_761_599_000).1, "2026-12-31");
        assert_eq!(month_and_day(1_798_761_600_000).0, "2027-01");
        assert_eq!(month_and_day(-1).1, "1969-12-31");
        assert_eq!(utc_month_start(1_798_761_599_000, "2026-12-31"), 1_796_083_200_000);
        assert_eq!(utc_month_start(1_798_761_600_000, "2027-01-01"), 1_798_761_600_000);
    }

    #[test]
    fn base_urls_check_the_real_host() {
        for ok in ["https://api.openai.com", "http://127.0.0.1:8080/v1", "http://localhost:11434", "http://[::1]:9000/v1/", "https://llm.acme.test/v1/"] {
            assert!(base_url(ok).is_ok(), "{ok} should pass");
        }
        for bad in [
            "http://localhost.evil.com", "http://127.0.0.1.nip.io", "http://localhostevil.com", "http://example.com", "https://user:pw@host.com",
            "https://host.com/?k=v", "https://host.com/#frag", "https://", "ftp://host.com", "https://ho st.com", "http://localhost@evil.com", "",
        ] {
            assert!(base_url(bad).is_err(), "{bad} should be rejected");
        }
        assert_eq!(base_url("https://llm.acme.test/v1/").unwrap(), "https://llm.acme.test/v1");
    }

    #[test]
    fn a_kind_hint_prefers_the_matching_provider() {
        let p = |id: &str, kind: &str| Provider { id: id.into(), kind: kind.into(), base_url: None, secret: Some("sk-secret-value-1234".into()) };
        let mut cfg = Config::load(None);
        cfg.providers = vec![p("a", "openai"), p("b", "openai_compatible")];
        assert_eq!(pick_provider(&cfg, Wire::OpenAi, "m", None).unwrap().0.id, "a");
        assert_eq!(pick_provider(&cfg, Wire::OpenAi, "m", Some("openai_compatible")).unwrap().0.id, "b");
        assert_eq!(pick_provider(&cfg, Wire::OpenAi, "m", Some("anthropic")).unwrap().0.id, "a", "an unmatched hint falls back");
        assert_eq!(pick_provider(&cfg, Wire::OpenAi, "b/m", Some("openai")).unwrap().0.id, "b", "a providerId prefix wins");
    }

    #[test]
    fn key_hints_show_only_the_tail() {
        let p = Provider { id: "p".into(), kind: "openai".into(), base_url: None, secret: Some("sk-secret-value-1234".into()) };
        assert_eq!(p.key_hint().as_deref(), Some("…1234"));
        let m = p.masked(true).to_string();
        assert!(!m.contains("secret-value"));
    }
}
