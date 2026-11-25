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
    let (month, day) = month_and_day(now_ms());
    let total = tx.gateway_usage_sum(&org.id, &UsageFilter { month_ym: month.clone(), ..Default::default() })?;
    let mine = tx.gateway_usage_sum(&org.id, &UsageFilter { month_ym: month.clone(), day_ymd: Some(day), user_id: Some(user.id.clone()), ..Default::default() })?;
    let mut by_ws = Vec::new();
    for (ws_id, t) in tx.gateway_usage_by_workspace(&org.id, &month)? {
        // Workspace names are only shown to people who can see the workspace; others get the spend without a name.
        let name = if ws_id.is_empty() {
            Some("No workspace".to_string())
        } else {
            match tx.workspace_by_id(&ws_id)? {
                Some(w) if can_manage || perm::can(tx, user, Perm::ViewWorkspace, &Target::Workspace(w.id.clone()))? => Some(w.name),
                _ => None,
            }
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
        "usage": {
            "month": month, "spentMicros": total.cost_micros, "remainingMicros": remaining(cfg.monthly_budget_micros, total.cost_micros),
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
    let new = GatewayConfigRow { org_id: org.id.clone(), config: cfg.stored(), updated_by: user.id.clone(), updated_at: now_ms() };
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

/// `POST /orgs/{org}/gateway/meter`: checks the gateway switch, the model allow-list and the budgets, then records
/// the request. A refusal records nothing. A refused call is `403 denied_by_rule` with `detail.reason`:
/// `gateway_disabled`, `model_not_allowed` or `budget_exceeded` (`detail.scope`: `org`, `member` or `workspace`,
/// with `limitMicros` and `spentMicros`). Cost is what the caller reports; the portal does not price tokens.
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
    let (month, day) = month_and_day(now_ms());
    let month_filter = UsageFilter { month_ym: month.clone(), ..Default::default() };
    let over = |scope: &str, limit: i64, spent: i64| {
        denied(
            "budget_exceeded",
            format!("This request would go over the {scope} budget."),
            json!({"scope": scope, "period": month, "limitMicros": limit, "spentMicros": spent, "requestMicros": cost}),
        )
    };
    let org_spent = tx.gateway_usage_sum(&org.id, &month_filter)?.cost_micros;
    if cfg.monthly_budget_micros > 0 && org_spent + cost > cfg.monthly_budget_micros {
        return Err(over("org", cfg.monthly_budget_micros, org_spent));
    }
    let ws_budget = cfg.workspace_budgets.get(&ws_id).and_then(Value::as_i64).unwrap_or(0);
    if ws_budget > 0 && !ws_id.is_empty() {
        let spent = tx.gateway_usage_sum(&org.id, &UsageFilter { workspace_id: Some(ws_id.clone()), ..month_filter.clone() })?.cost_micros;
        if spent + cost > ws_budget {
            return Err(over("workspace", ws_budget, spent));
        }
    }
    let mine_today = tx.gateway_usage_sum(&org.id, &UsageFilter { day_ymd: Some(day.clone()), user_id: Some(user.id.clone()), ..month_filter.clone() })?.cost_micros;
    if cfg.per_member_daily_micros > 0 && mine_today + cost > cfg.per_member_daily_micros {
        return Err(over("member", cfg.per_member_daily_micros, mine_today));
    }
    tx.gateway_usage_record(&org.id, &ws_id, &user.id, &month, &day, &UsageTotals { input_tokens: input, output_tokens: output, cost_micros: cost, requests: 1 })?;
    let spent = org_spent + cost;
    Ok(json!({
        "allowed": true, "model": model, "month": month, "spentMicros": spent,
        "remainingMicros": remaining(cfg.monthly_budget_micros, spent),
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

/// Checks before a request is forwarded: the caller may use the gateway (and see the `X-Mini-Workspace` workspace), the gateway is
/// on, the model is allowed and no budget is already used up. Same refusals as [`meter`] (`gateway_disabled`, `model_not_allowed`,
/// `budget_exceeded`); nothing is recorded. The reply names the provider whose stored key the portal will use.
pub fn proxy_preflight(tx: &mut dyn Tx, user: &User, org_key: &str, workspace: Option<&str>, wire: Wire, model: Option<&str>, kind_hint: Option<&str>) -> MiniResult<ProxyRoute> {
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
    let (month, day) = month_and_day(now_ms());
    let month_filter = UsageFilter { month_ym: month.clone(), ..Default::default() };
    // Calls already admitted but not yet booked count at their admission estimate (a stale `waiting` row no longer does),
    // so concurrent calls cannot all pass while the ledger still shows room.
    let since = now_ms() - super::gateway_log::STALE_WAITING_MS;
    let over = |scope: &str, limit: i64, spent: i64| {
        denied("budget_exceeded", format!("The {scope} budget is used up."), json!({"scope": scope, "period": month, "limitMicros": limit, "spentMicros": spent}))
    };
    let org_used = if cfg.monthly_budget_micros > 0 {
        let spent = tx.gateway_usage_sum(&org.id, &month_filter)?.cost_micros
            + tx.gateway_inflight_micros(&org.id, None, None, since)?;
        if spent >= cfg.monthly_budget_micros {
            return Err(over("org", cfg.monthly_budget_micros, spent));
        }
        spent
    } else { 0 };
    let ws_budget = cfg.workspace_budgets.get(&ws_id).and_then(Value::as_i64).unwrap_or(0);
    if ws_budget > 0 && !ws_id.is_empty() {
        let spent = tx.gateway_usage_sum(&org.id, &UsageFilter { workspace_id: Some(ws_id.clone()), ..month_filter.clone() })?.cost_micros
            + tx.gateway_inflight_micros(&org.id, Some(&ws_id), None, since)?;
        if spent >= ws_budget {
            return Err(over("workspace", ws_budget, spent));
        }
    }
    if cfg.per_member_daily_micros > 0 {
        let spent = tx.gateway_usage_sum(&org.id, &UsageFilter { day_ymd: Some(day), user_id: Some(user.id.clone()), ..month_filter })?.cost_micros
            + tx.gateway_inflight_micros(&org.id, None, Some(&user.id), since)?;
        if spent >= cfg.per_member_daily_micros {
            return Err(over("member", cfg.per_member_daily_micros, spent));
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
        remaining_micros: remaining(cfg.monthly_budget_micros, org_used).as_i64(),
    })
}

/// Books a finished (or cut-off) proxied request in the usage ledger. Never refuses: a request that went over its budget
/// is booked at what it cost, and the next pre-flight stops the spending.
pub fn proxy_settle(tx: &mut dyn Tx, route: &ProxyRoute, input_tokens: i64, output_tokens: i64, cost_micros: i64) -> MiniResult<()> {
    let (month, day) = month_and_day(now_ms());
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
