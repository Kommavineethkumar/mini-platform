//! Trust (TRUST-HOST.md): the ledger's read model, and revoke and restore. Every yes the host keeps is a line: a rule
//! (`rule:<id>`), an allowed task yes (`req:<id>`, the request row itself) or a capability grant made from a request
//! (`grant:<id>`). Lines are assembled on read from those stores; nothing here is a store of its own except the
//! tombstones (kv `core:trust-revoked`, `core:trust-ended`) and the use counts (kv `core:trust-use`).

use crate::dispatch::GRANTED_BY_REQUEST;
use crate::state::HostState;
use crate::trust_model::{self, DAY_MS};
use mini_contract::{
    now_ms, ActionKind, Actor, ApprovalRequest, Decision, ErrorCode, Event, Grant, MiniError, MiniResult, RequestStatus, Risk, Rule, RuleDecision, RuleOrigin,
    ScopeKind,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// kv namespace of struck lines: `<lineId>` → `{ line, rule | grant, revokedAt, until }`.
pub const REVOKED_NS: &str = "core:trust-revoked";
/// kv namespace of lines that reached their end: `<lineId>` → `{ line, endedAt, until }`.
pub const ENDED_NS: &str = "core:trust-ended";
/// kv namespace of use counts: `<lineId>` → `{ uses, lastUsedAt }`.
pub const USE_NS: &str = "core:trust-use";
/// How long a tombstone is kept, and so how long a struck line can be restored.
pub const TOMBSTONE_MS: i64 = 30 * DAY_MS;
/// A line ending within this is `expiring`.
pub const EXPIRING_MS: i64 = 3 * DAY_MS;
/// The most lines `GET /api/v1/trust` returns.
pub const MAX_LINES: usize = 500;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineRef {
    pub store: String,
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineWho {
    pub kind: String,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineScope {
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineLock {
    pub org_id: String,
}

/// One line of the ledger, in the shape of `TrustLine` in TRUST-HOST.md.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrustLine {
    pub id: String,
    pub r#ref: LineRef,
    pub source: String,
    pub decision: RuleDecision,
    pub who: LineWho,
    pub kind: ActionKind,
    pub action: String,
    pub r#where: String,
    pub where_label: String,
    pub scope: LineScope,
    pub risk: Risk,
    pub given_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub given_via: Option<String>,
    pub expires_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ends_with: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub legacy: Option<bool>,
    pub revocable: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked: Option<LineLock>,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revoked_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_from: Option<RuleOrigin>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uses: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_used_at: Option<i64>,
}

fn status_of(expires_at: Option<i64>, now: i64, revoked_at: Option<i64>) -> String {
    if revoked_at.is_some() {
        return "revoked".into();
    }
    match expires_at {
        Some(at) if at - now <= EXPIRING_MS => "expiring".into(),
        _ => "active".into(),
    }
}

fn where_label(w: &str) -> String {
    if w.is_empty() || w == "*" {
        "Anywhere".into()
    } else {
        w.to_string()
    }
}

fn who_of_rule(actor_kind: &str) -> LineWho {
    let name = match actor_kind {
        "agent" => "the agent",
        "external" => "external agents",
        "user" => "you",
        _ => "anyone",
    };
    LineWho { kind: actor_kind.to_string(), name: name.into(), id: None }
}

fn who_of_actor(actor: &Actor) -> LineWho {
    match actor {
        Actor::Agent { app_id, .. } => LineWho { kind: "agent".into(), name: actor.label(), id: Some(app_id.clone()) },
        Actor::External { agent_id, name } => LineWho { kind: "external".into(), name: name.clone(), id: Some(agent_id.clone()) },
        Actor::App { app_id } => LineWho { kind: "app".into(), name: app_id.clone(), id: Some(app_id.clone()) },
        Actor::User | Actor::System => LineWho { kind: "user".into(), name: "you".into(), id: None },
    }
}

fn scope_of_rule(state: &HostState, rule: &Rule) -> LineScope {
    let Some(scope) = &rule.scope else {
        return LineScope { kind: "everywhere".into(), id: None, label: "Everywhere".into() };
    };
    let (kind, word) = match scope.kind {
        ScopeKind::Workspace => ("workspace", "Workspace"),
        ScopeKind::Project => ("project", "Project"),
        _ => return LineScope { kind: "everywhere".into(), id: None, label: "Everywhere".into() },
    };
    let id = scope.id.clone().unwrap_or_default();
    let label = state.cached_workspace(&id).ok().flatten().map(|w| w.name).unwrap_or_else(|| format!("{word} {id}"));
    LineScope { kind: kind.into(), id: Some(id), label }
}

/// The use count of a line, if it was ever used.
fn uses_of(state: &HostState, line_id: &str) -> (Option<u64>, Option<i64>) {
    match state.store.kv_get(USE_NS, line_id) {
        Ok(Some(v)) => (v["uses"].as_u64(), v["lastUsedAt"].as_i64()),
        _ => (None, None),
    }
}

/// A rule keeps no risk: one made from a request shows the risk that request had; any other the lowest its kind can have.
fn rule_line_risk(state: &HostState, rule: &Rule, kind: ActionKind) -> Risk {
    let from = rule.created_from.as_ref().and_then(|o| o.request_id.as_deref());
    match from.and_then(|id| state.store.request_get(id).ok().flatten()) {
        Some(r) => trust_model::effective_risk(&r, kind),
        None => trust_model::rule_risk(kind),
    }
}

/// A rule's line.
pub fn line_from_rule(state: &HostState, rule: &Rule, now: i64) -> TrustLine {
    let org = rule.source.strip_prefix("org:").map(String::from);
    let kind = rule.kind.unwrap_or_else(|| trust_model::kind_of_action(&rule.action_pattern.replace('*', ""), None));
    let id = format!("rule:{}", rule.id);
    let (uses, last_used_at) = uses_of(state, &id);
    let legacy = org.is_none() && rule.decision == RuleDecision::Allow && rule.expires_at.is_none() && rule.created_from.is_none();
    TrustLine {
        r#ref: LineRef { store: "rule".into(), id: rule.id.clone() },
        id,
        source: if org.is_some() {
            "org"
        } else if rule.actor_kind == "external" {
            "guest"
        } else {
            "you"
        }
        .into(),
        decision: rule.decision,
        who: who_of_rule(&rule.actor_kind),
        kind,
        action: rule.action_pattern.clone(),
        r#where: if rule.r#where.is_empty() { "*".into() } else { rule.r#where.clone() },
        where_label: where_label(&rule.r#where),
        scope: scope_of_rule(state, rule),
        risk: rule_line_risk(state, rule, kind),
        given_at: rule.created_at,
        given_via: rule.created_from.as_ref().and_then(|o| o.via.clone()),
        expires_at: rule.expires_at,
        ends_with: rule.expires_at.map(|_| "time".into()),
        legacy: legacy.then_some(true),
        revocable: if org.is_some() { "admin-only" } else { "now" }.into(),
        locked: org.map(|org_id| LineLock { org_id }),
        status: status_of(rule.expires_at, now, None),
        revoked_at: None,
        created_from: rule.created_from.clone(),
        uses,
        last_used_at,
    }
}

/// An allowed task yes's line. `None` for a request that is not a task yes.
pub fn line_from_task_yes(state: &HostState, r: &ApprovalRequest, now: i64) -> Option<TrustLine> {
    let end = mini_store::task_yes_end(r)?;
    let task = r.task.clone()?;
    let kind = trust_model::kind_of(r);
    let bind = &r.detail["bind"];
    let place = match r.decision {
        Some(Decision::AllowTaskWhere) => bind["value"].as_str(),
        Some(Decision::AllowTaskSite) => r.detail["where"].as_str(),
        _ => None,
    }
    .filter(|p| !p.is_empty())
    .unwrap_or("*");
    let revoked_at = r.detail["revokedAt"].as_i64();
    let via = r.detail["decidedVia"].as_str().map(String::from);
    let id = format!("req:{}", r.id);
    let (uses, last_used_at) = uses_of(state, &id);
    Some(TrustLine {
        r#ref: LineRef { store: "request".into(), id: r.id.clone() },
        id,
        source: "task".into(),
        decision: RuleDecision::Allow,
        who: who_of_actor(&r.actor),
        kind,
        action: r.action.clone().or_else(|| r.capability.clone()).unwrap_or_default(),
        r#where: place.to_string(),
        where_label: where_label(place),
        scope: LineScope { kind: "task".into(), id: Some(task), label: "This task".into() },
        risk: trust_model::effective_risk(r, kind),
        given_at: r.decided_at.unwrap_or(r.created_at),
        given_via: via.clone(),
        expires_at: Some(end),
        ends_with: Some("task".into()),
        legacy: None,
        revocable: "now".into(),
        locked: None,
        status: status_of(Some(end), now, revoked_at),
        revoked_at,
        created_from: Some(RuleOrigin { request_id: Some(r.id.clone()), via }),
        uses,
        last_used_at,
    })
}

/// A capability grant made from a request's line.
pub fn line_from_grant(state: &HostState, g: &Grant, now: i64) -> TrustLine {
    let action = format!("cap:{}", g.capability);
    let kind = trust_model::kind_of_action(&action, None);
    let name =
        state.cached_apps().ok().and_then(|apps| apps.iter().find(|a| a.id == g.app_id).map(|a| a.manifest.name.clone())).unwrap_or_else(|| g.app_id.clone());
    let id = format!("grant:{}", g.id);
    let (uses, last_used_at) = uses_of(state, &id);
    TrustLine {
        r#ref: LineRef { store: "grant".into(), id: g.id.clone() },
        id,
        source: "app".into(),
        decision: g.decision,
        who: LineWho { kind: "app".into(), name, id: Some(g.app_id.clone()) },
        kind,
        action,
        r#where: "*".into(),
        where_label: "Anywhere".into(),
        scope: LineScope { kind: "everywhere".into(), id: None, label: "Everywhere".into() },
        risk: trust_model::rule_risk(kind),
        given_at: g.created_at,
        given_via: None,
        expires_at: g.expires_at,
        ends_with: g.expires_at.map(|_| "time".into()),
        legacy: None,
        revocable: "now".into(),
        locked: None,
        status: status_of(g.expires_at, now, None),
        revoked_at: None,
        created_from: None,
        uses,
        last_used_at,
    }
}

// ---------------------------------------------------------------- the read model

/// Task yeses are read from requests created this far back: the 8 hour cap plus the longest an admin-routed request
/// may wait before it is decided (24 hours).
const TASK_WINDOW_MS: i64 = mini_contract::TASK_YES_MAX_MS + DAY_MS;

/// Tombstones of `ns`, dropping those past their 30 days.
fn tombstones(state: &HostState, ns: &str, now: i64) -> MiniResult<Vec<(String, Value)>> {
    let mut out = Vec::new();
    for (k, v) in state.store.kv_get_prefix(ns, "")? {
        if v["until"].as_i64().is_none_or(|u| u <= now) {
            state.store.kv_delete(ns, &k)?;
            continue;
        }
        out.push((k, v));
    }
    Ok(out)
}

/// `GET /api/v1/trust`: every line, org lines first, then the soonest end (no end last), then the newest; at most
/// [`MAX_LINES`]. Without `include_blocks` only allow lines are listed. Lines struck within the last 30 days are listed
/// with status `revoked`.
pub fn lines(state: &HostState, include_blocks: bool) -> MiniResult<Vec<TrustLine>> {
    let now = now_ms();
    let mut out = Vec::new();
    // `live_rules` sweeps rules whose end has passed (with their tombstones) before they are listed.
    for rule in crate::dispatch::live_rules(state)?.iter() {
        out.push(line_from_rule(state, rule, now));
    }
    let ended = state.ended_tasks.lock().unwrap().clone();
    for r in state.store.request_task_yeses(now - TASK_WINDOW_MS, MAX_LINES * 2)? {
        if r.task.as_deref().is_some_and(|t| ended.contains(t)) {
            continue;
        }
        let Some(line) = line_from_task_yes(state, &r, now) else { continue };
        let alive = line.expires_at.is_some_and(|end| now < end);
        if alive || line.revoked_at.is_some() {
            out.push(line);
        }
    }
    for g in state.store.grant_list(None)? {
        if g.granted_by == GRANTED_BY_REQUEST && g.expires_at.is_none_or(|e| now < e) {
            out.push(line_from_grant(state, &g, now));
        }
    }
    for (_, v) in tombstones(state, REVOKED_NS, now)? {
        if let Ok(mut line) = serde_json::from_value::<TrustLine>(v["line"].clone()) {
            line.status = "revoked".into();
            line.revoked_at = v["revokedAt"].as_i64();
            out.push(line);
        }
    }
    tombstones(state, ENDED_NS, now)?; // only pruned here: an ended line is not listed
    if !include_blocks {
        out.retain(|l| l.decision == RuleDecision::Allow);
    }
    out.sort_by(|a, b| {
        let org = |l: &TrustLine| (l.source != "org") as u8;
        org(a).cmp(&org(b)).then_with(|| a.expires_at.unwrap_or(i64::MAX).cmp(&b.expires_at.unwrap_or(i64::MAX))).then_with(|| b.given_at.cmp(&a.given_at))
    });
    out.truncate(MAX_LINES);
    Ok(out)
}

// ---------------------------------------------------------------- audit and use

/// A line was made from a decision: an activity row `trust.created`, and `trust.changed`.
pub fn created(state: &HostState, line_id: &str, action: &str, r: &ApprovalRequest) {
    let via = r.detail["decidedVia"].as_str();
    state.log(
        &Actor::User,
        r.app_id.as_deref(),
        "trust.created",
        Some(action),
        format!("Always allowed: {}", r.summary),
        "ok",
        json!({ "line": line_id, "createdFrom": { "requestId": r.id, "via": via } }),
        None,
        None,
    );
    state.emit(Event::new("trust.changed", json!({ "line": line_id })));
}

/// A rule reached its end: delete it, keep a tombstone and log `trust.expired`. Nothing is logged if another caller
/// already took it out.
pub fn end_rule(state: &HostState, rule: &Rule, now: i64) -> MiniResult<()> {
    let line = line_from_rule(state, rule, now);
    if !state.store.rule_delete(&rule.id)? {
        return Ok(());
    }
    state.store.kv_set(ENDED_NS, &line.id, &json!({ "line": line, "rule": rule, "endedAt": now, "until": now + TOMBSTONE_MS }))?;
    state.log(
        &Actor::System,
        None,
        "trust.expired",
        Some(&rule.action_pattern),
        format!("A yes ended: {}", rule.action_pattern),
        "ok",
        json!({ "line": line.id, "expiresAt": rule.expires_at }),
        None,
        None,
    );
    Ok(())
}

/// A call ran on a line: count it in kv `core:trust-use/<lineId>`, and log `trust.used` the first time.
pub fn note_use(state: &HostState, line_id: &str, action: &str) {
    let now = now_ms();
    let uses = match state.store.kv_get(USE_NS, line_id) {
        Ok(Some(v)) => v["uses"].as_u64().unwrap_or(0) + 1,
        Ok(None) => 1,
        Err(_) => return,
    };
    if state.store.kv_set(USE_NS, line_id, &json!({ "uses": uses, "lastUsedAt": now })).is_err() {
        return;
    }
    if uses == 1 {
        state.log(&Actor::System, None, "trust.used", Some(action), format!("First use of a yes: {action}"), "ok", json!({ "line": line_id }), None, None);
    }
}

// ---------------------------------------------------------------- revoke and restore

fn parse_line_id(line_id: &str) -> MiniResult<(&str, &str)> {
    let (store, id) = line_id.split_once(':').ok_or_else(|| MiniError::not_found("No such line."))?;
    if id.is_empty() || !matches!(store, "rule" | "req" | "grant") {
        return Err(MiniError::not_found("No such line."));
    }
    Ok((store, id))
}

fn changed(state: &HostState, line_id: &str, rules: bool) {
    state.emit(Event::new("trust.changed", json!({ "line": line_id })));
    if rules {
        state.emit(Event::new("rules.changed", json!({ "rule": line_id.trim_start_matches("rule:") })));
    }
}

fn audit(state: &HostState, kind: &str, line: &TrustLine) {
    let word = if kind == "trust.revoked" { "Struck" } else { "Restored" };
    state.log(&Actor::User, None, kind, Some(&line.action), format!("{word}: {}", line.action), "ok", json!({ "line": line.id }), None, None);
}

/// A task yes that is still the line it was: allowed, its task alive.
fn live_task_yes(state: &HostState, id: &str) -> MiniResult<ApprovalRequest> {
    let r = state.store.request_get(id)?.filter(|r| mini_store::task_yes_end(r).is_some()).ok_or_else(|| MiniError::not_found("No such line."))?;
    let ended = r.task.as_deref().is_some_and(|t| state.ended_tasks.lock().unwrap().contains(t));
    if r.status != RequestStatus::Allowed || ended {
        return Err(MiniError::new(ErrorCode::Conflict, "That task has ended.").with_detail(json!({ "reason": "task_ended" })));
    }
    Ok(r)
}

/// `POST /api/v1/trust/{lineId}/revoke`: strike a line. A rule or grant is deleted and kept as a tombstone for 30 days;
/// a task yes gets `detail.revokedAt`. Org lines are refused. Returns the struck line.
pub fn revoke(state: &HostState, line_id: &str) -> MiniResult<TrustLine> {
    let now = now_ms();
    let (store, id) = parse_line_id(line_id)?;
    let line = match store {
        "rule" => {
            let rule = state.store.rule_get(id)?.ok_or_else(|| MiniError::not_found("No such line."))?;
            if rule.source != "local" {
                return Err(MiniError::forbidden("This line comes from your organization and cannot be struck here."));
            }
            let mut line = line_from_rule(state, &rule, now);
            line.status = "revoked".into();
            line.revoked_at = Some(now);
            state.store.kv_set(REVOKED_NS, &line.id, &json!({ "line": line, "rule": rule, "revokedAt": now, "until": now + TOMBSTONE_MS }))?;
            state.store.rule_delete(id)?;
            line
        }
        "grant" => {
            let grant = state.store.grant_get(id)?.filter(|g| g.granted_by == GRANTED_BY_REQUEST).ok_or_else(|| MiniError::not_found("No such line."))?;
            let mut line = line_from_grant(state, &grant, now);
            line.status = "revoked".into();
            line.revoked_at = Some(now);
            state.store.kv_set(REVOKED_NS, &line.id, &json!({ "line": line, "grant": grant, "revokedAt": now, "until": now + TOMBSTONE_MS }))?;
            state.store.grant_delete(id)?;
            line
        }
        _ => {
            let mut r = live_task_yes(state, id)?;
            if r.detail["revokedAt"].as_i64().is_none() {
                if !r.detail.is_object() {
                    r.detail = json!({});
                }
                r.detail["revokedAt"] = json!(now);
                if !state.store.request_update(&r)? {
                    return Err(MiniError::new(ErrorCode::Conflict, "That line just changed. Try again."));
                }
            }
            line_from_task_yes(state, &r, now).ok_or_else(|| MiniError::not_found("No such line."))?
        }
    };
    audit(state, "trust.revoked", &line);
    changed(state, &line.id, store == "rule");
    Ok(line)
}

fn expired_while_struck() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "This yes ended while it was struck. Give a new one instead.").with_detail(json!({ "reason": "expired_while_struck" }))
}

/// `POST /api/v1/trust/{lineId}/restore`: put a struck line back, within 30 days, with its original id and end. One that
/// ended while struck is refused (`expired_while_struck`); a task yes only while its task lives.
pub fn restore(state: &HostState, line_id: &str) -> MiniResult<TrustLine> {
    let now = now_ms();
    let (store, id) = parse_line_id(line_id)?;
    let line = match store {
        "rule" | "grant" => {
            let line_id = format!("{store}:{id}");
            let stone = state
                .store
                .kv_get(REVOKED_NS, &line_id)?
                .filter(|v| v["until"].as_i64().is_some_and(|u| now < u))
                .ok_or_else(|| MiniError::not_found("There is no struck line to restore."))?;
            if store == "rule" {
                let rule: Rule = serde_json::from_value(stone["rule"].clone()).map_err(|_| MiniError::internal("The struck line is unreadable."))?;
                if rule.expires_at.is_some_and(|e| e <= now) {
                    return Err(expired_while_struck());
                }
                if state.store.rule_get(&rule.id)?.is_none() {
                    state.store.rule_insert(&rule)?;
                }
                state.store.kv_delete(REVOKED_NS, &line_id)?;
                line_from_rule(state, &rule, now)
            } else {
                let grant: Grant = serde_json::from_value(stone["grant"].clone()).map_err(|_| MiniError::internal("The struck line is unreadable."))?;
                if grant.expires_at.is_some_and(|e| e <= now) {
                    return Err(expired_while_struck());
                }
                if state.store.grant_get(&grant.id)?.is_none() {
                    state.store.grant_insert(&grant)?;
                }
                state.store.kv_delete(REVOKED_NS, &line_id)?;
                line_from_grant(state, &grant, now)
            }
        }
        _ => {
            let mut r = live_task_yes(state, id)?;
            if mini_store::task_yes_end(&r).is_some_and(|end| end <= now) {
                return Err(expired_while_struck());
            }
            if let Some(m) = r.detail.as_object_mut() {
                if m.remove("revokedAt").is_some() && !state.store.request_update(&r)? {
                    return Err(MiniError::new(ErrorCode::Conflict, "That line just changed. Try again."));
                }
            }
            line_from_task_yes(state, &r, now).ok_or_else(|| MiniError::not_found("No such line."))?
        }
    };
    audit(state, "trust.restored", &line);
    changed(state, &line.id, store == "rule");
    Ok(line)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dispatch::{self, Verdict};
    use crate::HostBuilder;
    use mini_contract::{Context, RequestKind, SideEffect};

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    fn rule(id: &str, decision: RuleDecision, source: &str, expires_at: Option<i64>, created_from: Option<RuleOrigin>) -> Rule {
        Rule {
            id: id.into(),
            actor_kind: "agent".into(),
            action_pattern: "notes.edit.v1".into(),
            r#where: "*".into(),
            decision,
            scope: None,
            source: source.into(),
            created_at: now_ms(),
            expires_at,
            created_from,
            kind: None,
        }
    }

    fn agent() -> Actor {
        Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_1".into() }
    }

    fn allowed(state: &HostState) -> Option<String> {
        let ctx = Context::default();
        match dispatch::evaluate_detailed(state, &agent(), "notes.edit.v1", SideEffect::Local, None, &ctx, Some("ask")).unwrap() {
            (Verdict::Allow, by) => by,
            _ => None,
        }
    }

    #[test]
    fn a_legacy_rule_still_applies_and_is_listed_as_legacy() {
        let (_d, h) = host();
        let st = &h.state;
        st.store.rule_insert(&rule("r_old", RuleDecision::Allow, "local", None, None)).unwrap();
        assert_eq!(allowed(st).as_deref(), Some("r_old"), "a rule with no end still allows");
        let all = lines(st, false).unwrap();
        let line = all.iter().find(|l| l.id == "rule:r_old").unwrap();
        assert_eq!((line.legacy, line.expires_at, line.status.as_str()), (Some(true), None, "active"));
        let v = serde_json::to_value(line).unwrap();
        assert_eq!(v["expiresAt"], Value::Null, "expiresAt is null, not absent: {v}");
        // one made in Settings (it has an origin) is not legacy
        st.store.rule_insert(&rule("r_set", RuleDecision::Allow, "local", None, Some(RuleOrigin { request_id: None, via: Some("settings".into()) }))).unwrap();
        let all = lines(st, false).unwrap();
        assert_eq!(all.iter().find(|l| l.id == "rule:r_set").unwrap().legacy, None);
    }

    #[test]
    fn org_lines_come_first_locked_and_cannot_be_struck_and_blocks_are_left_out_unless_asked() {
        let (_d, h) = host();
        let st = &h.state;
        let now = now_ms();
        st.store.rule_insert(&rule("r_soon", RuleDecision::Allow, "local", Some(now + 2 * DAY_MS), None)).unwrap();
        st.store.rule_insert(&rule("r_later", RuleDecision::Allow, "local", Some(now + 20 * DAY_MS), None)).unwrap();
        st.store.rule_insert(&rule("r_deny", RuleDecision::Deny, "local", None, None)).unwrap();
        st.store.rules_replace_source("org:acme", &[rule("r_org", RuleDecision::Allow, "org:acme", None, None)]).unwrap();

        let all = lines(st, false).unwrap();
        let ids: Vec<&str> = all.iter().map(|l| l.id.as_str()).collect();
        assert_eq!(ids, ["rule:r_org", "rule:r_soon", "rule:r_later"], "org first, then the soonest end; blocks left out");
        let org = &all[0];
        assert_eq!((org.source.as_str(), org.revocable.as_str()), ("org", "admin-only"));
        assert_eq!(org.locked.as_ref().map(|l| l.org_id.as_str()), Some("acme"));
        assert_eq!(all[1].status, "expiring", "ends within 3 days");
        assert_eq!(all[2].status, "active");
        assert_eq!(all[1].who.kind, "agent");

        let with_blocks = lines(st, true).unwrap();
        assert!(with_blocks.iter().any(|l| l.id == "rule:r_deny" && l.decision == RuleDecision::Deny));

        let err = revoke(st, "rule:r_org").unwrap_err();
        assert_eq!(err.code, ErrorCode::Forbidden, "{err:?}");
        assert!(st.store.rule_get("r_org").unwrap().is_some(), "the org line stays");
    }

    #[test]
    fn a_struck_rule_stops_applying_comes_back_on_restore_and_not_once_its_end_passed() {
        let (_d, h) = host();
        let st = &h.state;
        let now = now_ms();
        st.store.rule_insert(&rule("r_a", RuleDecision::Allow, "local", Some(now + 30 * DAY_MS), None)).unwrap();
        assert_eq!(allowed(st).as_deref(), Some("r_a"));

        let line = revoke(st, "rule:r_a").unwrap();
        assert_eq!((line.status.as_str(), line.revoked_at.is_some()), ("revoked", true));
        assert_eq!(allowed(st), None, "struck: the next call asks");
        let listed = lines(st, false).unwrap();
        assert_eq!(listed.iter().find(|l| l.id == "rule:r_a").map(|l| l.status.as_str()), Some("revoked"), "listed as struck");

        let back = restore(st, "rule:r_a").unwrap();
        assert_eq!((back.id.as_str(), back.status.as_str(), back.expires_at), ("rule:r_a", "active", Some(now + 30 * DAY_MS)));
        assert_eq!(allowed(st).as_deref(), Some("r_a"), "restored with its id and its end");
        assert_eq!(restore(st, "rule:r_a").unwrap_err().code, ErrorCode::NotFound, "nothing left to restore");

        // a line whose end passes while it is struck cannot come back
        st.store.rule_insert(&rule("r_b", RuleDecision::Allow, "local", Some(now_ms() + 40), None)).unwrap();
        revoke(st, "rule:r_b").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(60));
        let err = restore(st, "rule:r_b").unwrap_err();
        assert_eq!((err.code, err.detail.as_ref().map(|d| d["reason"].clone())), (ErrorCode::Conflict, Some(json!("expired_while_struck"))));
        assert!(st.store.rule_get("r_b").unwrap().is_none());

        let acts = st.store.activity_query(&mini_store::ActivityQuery { limit: 50, ..Default::default() }).unwrap();
        assert_eq!(acts.iter().filter(|a| a.kind == "trust.revoked").count(), 2);
        assert_eq!(acts.iter().filter(|a| a.kind == "trust.restored").count(), 1);
    }

    #[test]
    fn an_org_admins_always_decides_one_request_and_makes_no_rule() {
        let (_d, h) = host();
        let st = &h.state;
        let mut r = dispatch::new_request(
            RequestKind::Action,
            &agent(),
            Some("dev.test.notes"),
            Some("notes.edit.v1"),
            None,
            "Edit".into(),
            json!({}),
            Risk::Low,
            None,
        );
        r.routed_to = "org:acme".into();
        st.store.request_insert(&r).unwrap();
        let d = dispatch::decide_full(st, &r.id, Decision::AllowAlways, None, None, None, "org:acme").unwrap();
        assert_eq!(d.status, RequestStatus::Allowed);
        assert!(st.store.rule_list().unwrap().is_empty(), "no local rule from an admin's decision");
        assert!(st.store.grant_list(None).unwrap().iter().all(|g| g.granted_by != GRANTED_BY_REQUEST));
        assert!(lines(st, true).unwrap().is_empty());

        // the person's own Always on the same request kind does make one, with an end
        let r = dispatch::new_request(
            RequestKind::Action,
            &agent(),
            Some("dev.test.notes"),
            Some("notes.edit.v1"),
            None,
            "Edit".into(),
            json!({}),
            Risk::Low,
            None,
        );
        st.store.request_insert(&r).unwrap();
        dispatch::decide(st, &r.id, Decision::AllowAlways, None, None).unwrap();
        let rules = st.store.rule_list().unwrap();
        assert_eq!(rules.len(), 1);
        let end = rules[0].expires_at.unwrap() - now_ms();
        assert!((89 * DAY_MS..=90 * DAY_MS).contains(&end), "a low-risk yes lasts 90 days: {end}");
        assert_eq!(rules[0].created_from.as_ref().and_then(|o| o.request_id.as_deref()), Some(r.id.as_str()));
    }

    #[test]
    fn a_harness_ask_keeps_every_choice_it_had() {
        let (_d, h) = host();
        let st = &h.state;
        for decision in [Decision::AllowTask, Decision::AllowAlways] {
            // No action and no capability: the agent's own tool, kept by the agent (spec step 10).
            let r = dispatch::new_request(
                RequestKind::Action,
                &agent(),
                Some("dev.test.agent"),
                None,
                None,
                "Claude wants to use its own tool".into(),
                json!({ "tool": "execute" }),
                Risk::High,
                Some("run_1"),
            );
            st.store.request_insert(&r).unwrap();
            let d = dispatch::decide(st, &r.id, decision, None, None).unwrap();
            assert_eq!(d.status, RequestStatus::Allowed, "{decision:?}");
        }
        assert!(st.store.rule_list().unwrap().is_empty(), "and stores no rule");
    }
}
