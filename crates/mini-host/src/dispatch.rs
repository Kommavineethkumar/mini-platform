//! Action dispatcher: resolve → rules / agent mode / side effect → allow, deny or request → execute.

use crate::apps;
use crate::state::{HostState, PendingUi, S};
use mini_contract::{
    new_id, now_ms, ActionDef, Actor, ApprovalRequest, Context, Decision, ErrorCode, Event, Grant, Handler,
    InstalledApp, InvokeRequest, InvokeResponse, MiniError, MiniResult, RequestKind, RequestStatus, Risk, Rule,
    RuleDecision, Scope, ScopeKind, SideEffect, AUTO_GRANTED,
};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

pub const REQUEST_TTL_MS: i64 = 10 * 60 * 1000;
pub const UI_TIMEOUT: Duration = Duration::from_secs(30);
pub const MAX_WAIT_MS: u64 = 10 * 60 * 1000;

#[derive(Debug, Clone)]
pub enum Verdict {
    Allow,
    Ask,
    Deny(MiniError),
}

pub fn side_effect_str(s: SideEffect) -> &'static str {
    match s {
        SideEffect::None => "none",
        SideEffect::Local => "local",
        SideEffect::External => "external",
        SideEffect::Destructive => "destructive",
    }
}

pub fn risk_for(s: SideEffect) -> Risk {
    match s {
        SideEffect::None | SideEffect::Local => Risk::Low,
        SideEffect::External => Risk::Medium,
        SideEffect::Destructive => Risk::High,
    }
}

/// Glob with `*` (any run of chars). `terminal.*` matches `terminal.run.v1`.
pub fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti, mut star, mut mark) = (0usize, 0usize, None::<usize>, 0usize);
    while ti < t.len() {
        if pi < p.len() && (p[pi] == t[ti] || p[pi] == '?') {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            mark = ti;
            pi += 1;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

/// Input keys that say where an action or capability call reaches, in priority order.
pub const WHERE_KEYS: [&str; 6] = ["url", "href", "path", "cwd", "domain", "host"];

fn where_value(key: &str, raw: &str) -> Option<String> {
    if key == "url" || key == "href" {
        let rest = raw.split_once("://").map(|(_, r)| r).unwrap_or(raw);
        let host = rest.split(['/', '?', '#']).next().unwrap_or("");
        let host = host.rsplit_once('@').map(|(_, h)| h).unwrap_or(host);
        let host = host.split(':').next().unwrap_or(host);
        return (!host.is_empty()).then(|| host.to_ascii_lowercase());
    }
    Some(raw.to_string())
}

/// The "where" of a capability call, from its arguments (url host, path, domain). Capability
/// arguments are what the provider acts on, so any of the known keys counts.
pub fn where_target(input: &Value) -> Option<String> {
    for k in WHERE_KEYS {
        if let Some(v) = input.get(k).and_then(|v| v.as_str()).and_then(|u| where_value(k, u)) {
            return Some(v);
        }
    }
    None
}

/// The properties an action's input schema declares.
fn declared_properties(def: &ActionDef) -> Option<&serde_json::Map<String, Value>> {
    def.input.get("properties").and_then(|p| p.as_object())
}

/// The "where" of an action call: only from input properties the action's schema declares with a
/// recognized role (`url`, `href`, `path`, `cwd`, then `domain`, `host`), never from extra fields a
/// caller adds. The first declared key that has a value wins.
pub fn where_for_action(def: &ActionDef, input: &Value) -> Option<String> {
    let props = declared_properties(def)?;
    for k in WHERE_KEYS {
        if !props.contains_key(k) {
            continue;
        }
        if let Some(v) = input.get(k).and_then(|v| v.as_str()).and_then(|u| where_value(k, u)) {
            return Some(v);
        }
    }
    None
}

fn where_matches(rule_where: &str, target: Option<&str>) -> bool {
    if rule_where == "*" || rule_where.is_empty() {
        return true;
    }
    match target {
        None => false,
        Some(t) => {
            glob_match(rule_where, t)
                || (rule_where.starts_with('/') && t.starts_with(rule_where.trim_end_matches('*')))
                || t.ends_with(&format!(".{rule_where}"))
        }
    }
}

fn rule_scope_applies(rule: &Rule, ctx: &Context) -> bool {
    if let Some(org) = rule.source.strip_prefix("org:") {
        if ctx.org.as_deref() != Some(org) {
            return false;
        }
    }
    match &rule.scope {
        None => true,
        Some(s) => apps::in_context(
            &InstalledApp {
                id: String::new(),
                version: String::new(),
                manifest: dummy_manifest(),
                scope: s.clone(),
                enabled: true,
                required: false,
                source: String::new(),
                sha256: String::new(),
                installed_at: 0,
                dir: Default::default(),
            },
            ctx,
        ),
    }
}

fn dummy_manifest() -> mini_contract::Manifest {
    mini_contract::Manifest {
        schema: String::new(),
        id: String::new(),
        name: String::new(),
        version: String::new(),
        publisher: Default::default(),
        description: String::new(),
        icon: None,
        category: String::new(),
        entry: Default::default(),
        views: vec![],
        actions: vec![],
        capabilities: vec![],
        settings: vec![],
        org_settings: None,
        roles: vec![],
        min_host: None,
        engine: None,
        widgets: vec![],
        intents: vec![],
        skills: None,
    }
}

fn specificity(pattern: &str) -> usize {
    pattern.chars().filter(|c| *c != '*').count()
}

fn decision_rank(d: RuleDecision) -> u8 {
    match d {
        RuleDecision::Deny => 3,
        RuleDecision::Ask => 2,
        RuleDecision::Allow => 1,
    }
}

/// Pick the rule that decides: org rules beat local rules; then the most specific pattern;
/// then the stricter decision.
pub fn matching_rule<'a>(rules: &'a [Rule], actor_kinds: &[&str], id: &str, target: Option<&str>, ctx: &Context) -> Option<&'a Rule> {
    rules
        .iter()
        .filter(|r| actor_kinds.contains(&r.actor_kind.as_str()))
        .filter(|r| glob_match(&r.action_pattern, id))
        .filter(|r| where_matches(&r.r#where, target))
        .filter(|r| rule_scope_applies(r, ctx))
        .max_by_key(|r| {
            (
                r.source.starts_with("org:") as u8,
                specificity(&r.action_pattern) + (r.r#where != "*") as usize,
                decision_rank(r.decision),
            )
        })
}

/// Decide what to do for `actor` calling `id` (an action id or `cap:<capability>.<op>`).
pub fn evaluate(state: &HostState, actor: &Actor, id: &str, side: SideEffect, target: Option<&str>, ctx: &Context) -> MiniResult<Verdict> {
    evaluate_with_mode(state, actor, id, side, target, ctx, None)
}

fn mode_rank(m: &str) -> u8 {
    match m {
        "read" => 0,
        "ask" => 1,
        _ => 2,
    }
}

/// Rules with a decision-time expiry (`limits.expiresInMs` on `allow_always`) live in kv
/// `core:rule-expiry` / `<ruleId>`; expired ones are removed here.
pub fn live_rules(state: &HostState) -> MiniResult<Vec<Rule>> {
    let mut rules = state.store.rule_list()?;
    let expiring = state.store.kv_list(RULE_EXPIRY_NS, "")?;
    if !expiring.is_empty() {
        let now = now_ms();
        let mut dead = Vec::new();
        for id in expiring {
            match state.store.kv_get(RULE_EXPIRY_NS, &id)?.and_then(|v| v.as_i64()) {
                Some(at) if at <= now => dead.push(id),
                None => dead.push(id),
                _ => {}
            }
        }
        for id in dead {
            state.store.rule_delete(&id)?;
            state.store.kv_delete(RULE_EXPIRY_NS, &id)?;
            rules.retain(|r| r.id != id);
        }
    }
    Ok(rules)
}

pub const RULE_EXPIRY_NS: &str = "core:rule-expiry";

/// `grantedBy` of grants made by an `allow_always` decision on a request.
pub const GRANTED_BY_REQUEST: &str = "request";

/// `mode_cap`: an agent may ask for a stricter mode than the core `agent.mode` (never a looser one).
pub fn evaluate_with_mode(
    state: &HostState,
    actor: &Actor,
    id: &str,
    side: SideEffect,
    target: Option<&str>,
    ctx: &Context,
    mode_cap: Option<&str>,
) -> MiniResult<Verdict> {
    let rules = live_rules(state)?;
    let denied = |r: &Rule| {
        MiniError::new(
            ErrorCode::DeniedByRule,
            if r.source.starts_with("org:") {
                format!("Your organization's policy blocks {id}.")
            } else {
                format!("A rule blocks {id}.")
            },
        )
        .with_detail(json!({ "rule": r.id }))
    };
    match actor {
        Actor::User | Actor::System => {
            // People are not asked for their own actions; explicit deny rules still apply.
            match matching_rule(&rules, &["user"], id, target, ctx) {
                Some(r) if r.decision == RuleDecision::Deny => Ok(Verdict::Deny(denied(r))),
                _ => Ok(Verdict::Allow),
            }
        }
        Actor::App { .. } => match matching_rule(&rules, &["any"], id, target, ctx) {
            Some(r) => Ok(match r.decision {
                RuleDecision::Allow => Verdict::Allow,
                RuleDecision::Ask => Verdict::Ask,
                RuleDecision::Deny => Verdict::Deny(denied(r)),
            }),
            None => Ok(Verdict::Allow),
        },
        Actor::Agent { .. } | Actor::External { .. } => {
            let kind = actor.kind_str();
            if let Some(r) = matching_rule(&rules, &[kind, "any"], id, target, ctx) {
                return Ok(match r.decision {
                    RuleDecision::Allow => Verdict::Allow,
                    RuleDecision::Ask => Verdict::Ask,
                    RuleDecision::Deny => Verdict::Deny(denied(r)),
                });
            }
            let mut mode = state.agent_mode();
            if let Some(m) = mode_cap.filter(|m| matches!(*m, "read" | "ask" | "full")) {
                if mode_rank(m) < mode_rank(&mode) {
                    mode = m.to_string();
                }
            }
            Ok(match (mode.as_str(), side) {
                (_, SideEffect::None) => Verdict::Allow,
                ("read", _) => Verdict::Deny(MiniError::new(
                    ErrorCode::DeniedByRule,
                    format!("Agents are in read-only mode, so {id} was not run."),
                )),
                ("full", SideEffect::Local) => Verdict::Allow,
                _ => Verdict::Ask,
            })
        }
    }
}

// ---------------------------------------------------------------- requests

pub fn create_request(state: &HostState, req: ApprovalRequest) -> MiniResult<ApprovalRequest> {
    create_request_bound(state, req, None)
}

/// Create a request bound to the hash of the input the person is shown (see [`input_hash`]).
pub fn create_request_bound(state: &HostState, req: ApprovalRequest, input_hash: Option<&str>) -> MiniResult<ApprovalRequest> {
    state.store.request_insert_bound(&req, input_hash)?;
    state.emit(Event::new("request.created", json!({ "request": req })));
    state.log(
        &req.actor,
        req.app_id.as_deref(),
        "request.created",
        req.action.as_deref().or(req.capability.as_deref()),
        req.summary.clone(),
        "pending",
        json!({ "request": req.id, "risk": req.risk }),
        req.task.as_deref(),
        None,
    );
    Ok(req)
}

#[allow(clippy::too_many_arguments)]
pub fn new_request(
    kind: RequestKind,
    actor: &Actor,
    app_id: Option<&str>,
    action: Option<&str>,
    capability: Option<&str>,
    summary: String,
    detail: Value,
    risk: Risk,
    task: Option<&str>,
) -> ApprovalRequest {
    let now = now_ms();
    ApprovalRequest {
        id: new_id("req"),
        kind,
        actor: actor.clone(),
        app_id: app_id.map(Into::into),
        action: action.map(Into::into),
        capability: capability.map(Into::into),
        summary,
        detail,
        risk,
        status: RequestStatus::Pending,
        decision: None,
        limits: Value::Null,
        task: task.map(Into::into),
        created_at: now,
        expires_at: now + REQUEST_TTL_MS,
        decided_by: None,
        decided_at: None,
        routed_to: "user".into(),
    }
}

/// Read a request, expiring it lazily.
pub fn get_request(state: &HostState, id: &str) -> MiniResult<ApprovalRequest> {
    let mut r = state.store.request_get(id)?.ok_or_else(|| MiniError::not_found("No such request."))?;
    if r.status == RequestStatus::Pending && r.expires_at <= now_ms() {
        r.status = RequestStatus::Expired;
        state.store.request_update(&r)?;
        state.emit(Event::new("request.decided", json!({ "request": r })));
        let _ = state.decided.send(r.id.clone());
    }
    Ok(r)
}

/// Wait until the request leaves `pending`, or `timeout_ms` passes.
pub async fn wait_request(state: &S, id: &str, timeout_ms: u64) -> MiniResult<ApprovalRequest> {
    let mut rx = state.decided.subscribe();
    let deadline = tokio::time::Instant::now() + Duration::from_millis(timeout_ms.min(MAX_WAIT_MS));
    loop {
        let r = get_request(state, id)?;
        if r.status != RequestStatus::Pending {
            return Ok(r);
        }
        let until_expiry = Duration::from_millis((r.expires_at - now_ms()).max(0) as u64 + 5);
        let sleep_until = deadline.min(tokio::time::Instant::now() + until_expiry);
        tokio::select! {
            msg = rx.recv() => {
                match msg {
                    Ok(_) | Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(_) => return get_request(state, id),
                }
            }
            _ = tokio::time::sleep_until(sleep_until) => {
                if tokio::time::Instant::now() >= deadline {
                    return get_request(state, id);
                }
            }
        }
    }
}

pub fn decide(state: &HostState, id: &str, decision: Decision, limits: Option<Value>, note: Option<String>) -> MiniResult<ApprovalRequest> {
    let mut r = get_request(state, id)?;
    if r.status != RequestStatus::Pending {
        return Err(MiniError::new(ErrorCode::Conflict, format!("This request is already {:?}.", r.status).to_lowercase()));
    }
    let now = now_ms();
    r.status = if decision == Decision::Deny { RequestStatus::Denied } else { RequestStatus::Allowed };
    r.decision = Some(decision);
    r.decided_at = Some(now);
    r.decided_by = Some("user".into());
    // limits = {expiresInMs?, where?: "site"|"any"}; ignored for deny.
    let expires_in = if decision == Decision::Deny { None } else { limits.as_ref().and_then(|l| l["expiresInMs"].as_i64()).filter(|v| *v > 0) };
    let site_only = decision != Decision::Deny && limits.as_ref().and_then(|l| l["where"].as_str()) == Some("site");
    if let (Some(l), false) = (limits, decision == Decision::Deny) {
        r.limits = l;
    }
    if let Some(n) = note {
        if let Value::Object(m) = &mut r.detail {
            m.insert("note".into(), Value::String(n));
        }
    }
    if decision == Decision::AllowTask && r.task.is_none() {
        // No task to cover: behave like allow_once.
        r.decision = Some(Decision::AllowOnce);
    }
    state.store.request_update(&r)?;

    // Side effects of the decision.
    if decision == Decision::AllowAlways {
        match r.kind {
            RequestKind::Action | RequestKind::Capability | RequestKind::Credential => {
                let pattern = r.action.clone().or_else(|| {
                    r.capability.as_ref().map(|c| match r.detail.get("op").and_then(|v| v.as_str()) {
                        Some(op) => format!("cap:{c}.{op}"),
                        None => format!("cap:{c}.*"),
                    })
                });
                if let (Some(pattern), true) = (pattern, r.actor.is_agentic()) {
                    let site = r.detail.get("where").and_then(|v| v.as_str()).filter(|s| !s.is_empty());
                    let rule = Rule {
                        id: new_id("rule"),
                        actor_kind: r.actor.kind_str().into(),
                        action_pattern: pattern,
                        r#where: match (site_only, site) {
                            (true, Some(s)) => s.to_string(),
                            _ => "*".into(),
                        },
                        decision: RuleDecision::Allow,
                        scope: None,
                        source: "local".into(),
                        created_at: now,
                    };
                    state.store.rule_insert(&rule)?;
                    if let Some(ms) = expires_in {
                        state.store.kv_set(RULE_EXPIRY_NS, &rule.id, &json!(now + ms))?;
                    }
                } else if let (Some(cap), Some(app)) = (&r.capability, &r.app_id) {
                    state.store.grant_insert(&Grant {
                        id: new_id("gr"),
                        app_id: app.clone(),
                        capability: cap.clone(),
                        constraints: r.detail.get("constraints").cloned().unwrap_or(json!({})),
                        scope: Scope { kind: ScopeKind::User, id: None },
                        decision: RuleDecision::Allow,
                        // An explicit "always allow" from a request (not an install review).
                        granted_by: GRANTED_BY_REQUEST.into(),
                        created_at: now,
                        expires_at: expires_in.map(|ms| now + ms),
                    })?;
                }
            }
            _ => {}
        }
    }
    if r.kind == RequestKind::AgentConnect {
        if let Some(agent_id) = r.detail.get("agentId").and_then(|v| v.as_str()) {
            state.store.agent_set_status(agent_id, if decision == Decision::Deny { "denied" } else { "active" })?;
        }
    }
    state.emit(Event::new("request.decided", json!({ "request": r })));
    state.log(
        &Actor::User,
        r.app_id.as_deref(),
        "request.decided",
        r.action.as_deref().or(r.capability.as_deref()),
        format!("{}: {}", decision_label(decision), r.summary),
        if decision == Decision::Deny { "denied" } else { "ok" },
        json!({ "request": r.id, "decision": decision, "actor": r.actor }),
        r.task.as_deref(),
        None,
    );
    let _ = state.decided.send(r.id.clone());
    Ok(r)
}

fn decision_label(d: Decision) -> &'static str {
    match d {
        Decision::AllowOnce => "Allowed once",
        Decision::AllowTask => "Allowed for this task",
        Decision::AllowAlways => "Always allowed",
        Decision::Deny => "Denied",
    }
}

/// Canonical JSON: object keys sorted at every level, no whitespace. `null` input counts as `{}`.
pub fn canonical_json(v: &Value) -> String {
    fn write(v: &Value, out: &mut String) {
        match v {
            Value::Object(m) => {
                let mut keys: Vec<&String> = m.keys().collect();
                keys.sort();
                out.push('{');
                for (i, k) in keys.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str(&serde_json::to_string(k).unwrap_or_default());
                    out.push(':');
                    write(&m[*k], out);
                }
                out.push('}');
            }
            Value::Array(a) => {
                out.push('[');
                for (i, x) in a.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write(x, out);
                }
                out.push(']');
            }
            other => out.push_str(&other.to_string()),
        }
    }
    let mut out = String::new();
    match v {
        Value::Null => out.push_str("{}"),
        other => write(other, &mut out),
    }
    out
}

/// The hash an `allow_once` approval is bound to: SHA-256 of the canonical JSON of the input.
pub fn input_hash(v: &Value) -> String {
    crate::state::sha256_hex(canonical_json(v).as_bytes())
}

/// Approved requests that cover this call: an unconsumed `allow_once` for exactly this input
/// (`input_hash`), or an `allow_task` for this task.
pub fn has_allowance(state: &HostState, actor: &Actor, id: &str, task: Option<&str>, input_hash: Option<&str>) -> MiniResult<bool> {
    if let Some(t) = task {
        if state.ended_tasks.lock().unwrap().contains(t) {
            return Ok(false);
        }
    }
    Ok(state.store.request_take_allowance(actor, id, task, input_hash)?.is_some())
}

/// After a waiting call's request was allowed: use it. An `allow_once` approval is consumed
/// compare-and-set, so if another caller already used it this call is refused.
pub fn use_decided(state: &HostState, decided: &ApprovalRequest) -> MiniResult<()> {
    let first = state.store.request_consume(&decided.id)?;
    if !first && decided.decision == Some(Decision::AllowOnce) {
        return Err(MiniError::new(ErrorCode::Conflict, "That approval was already used.").with_detail(json!({ "request": decided.id })));
    }
    Ok(())
}

// ---------------------------------------------------------------- invoke

/// The app that declares `action` here. Installs refuse action ids another app already declares;
/// if two visible apps still declare the same id (installed before that check), nothing runs.
pub fn find_action(state: &HostState, ctx: &Context, action: &str) -> MiniResult<(InstalledApp, ActionDef)> {
    let mut found: Option<(InstalledApp, ActionDef)> = None;
    for app in apps::visible_apps(state, ctx)? {
        if !app.enabled {
            continue;
        }
        if let Some(def) = app.manifest.action(action) {
            if let Some((first, _)) = &found {
                return Err(MiniError::new(
                    ErrorCode::Conflict,
                    format!("Both {} and {} declare {action}. Remove one of them to use it.", first.manifest.name, app.manifest.name),
                ));
            }
            let def = def.clone();
            found = Some((app, def));
        }
    }
    found.ok_or_else(|| MiniError::not_found(format!("No installed app provides {action} here.")))
}

/// `ctx` if it names a context the person has (a local workspace, or a workspace/project in a
/// connected account's tree), filled in from the tree so `org` and `account` are always right.
pub fn known_context(state: &HostState, ctx: &Context) -> MiniResult<Option<Context>> {
    if ctx.workspace.starts_with("local:") {
        let ok = ctx.account.is_none() && ctx.org.is_none() && ctx.project.is_none() && state.store.workspace_get(&ctx.workspace)?.is_some();
        return Ok(ok.then(|| Context { workspace: ctx.workspace.clone(), ..Default::default() }));
    }
    for a in state.store.account_list()? {
        if ctx.account.as_deref().is_some_and(|x| x != a.id) {
            continue;
        }
        let Some(raw) = ctx.workspace.strip_prefix(&format!("{}/", a.id)) else { continue };
        for o in a.me["orgs"].as_array().into_iter().flatten() {
            for w in o["workspaces"].as_array().into_iter().flatten() {
                if w["id"].as_str() != Some(raw) {
                    continue;
                }
                let org = o["id"].as_str().map(String::from);
                if ctx.org.is_some() && ctx.org != org {
                    return Ok(None);
                }
                if let Some(p) = &ctx.project {
                    if !w["projects"].as_array().into_iter().flatten().any(|x| x["id"].as_str() == Some(p)) {
                        return Ok(None);
                    }
                }
                return Ok(Some(Context { account: Some(a.id.clone()), org, workspace: ctx.workspace.clone(), project: ctx.project.clone() }));
            }
        }
    }
    Ok(None)
}

/// The context a call runs in. Apps and agents may name another context the person has; anything
/// else they supply is ignored and the active context is used. The person (shell, CLI) and the host
/// itself keep what they pass. Known contexts are completed from the account tree, so org rules
/// apply whenever the context is in that org.
pub fn effective_context(state: &HostState, actor: &Actor, supplied: Option<&Context>) -> MiniResult<Context> {
    let trusted = matches!(actor, Actor::User | Actor::System);
    if let Some(c) = supplied {
        if let Some(k) = known_context(state, c)? {
            return Ok(k);
        }
        if trusted {
            return Ok(c.clone());
        }
    }
    let active = state.current_context()?;
    Ok(known_context(state, &active)?.unwrap_or(active))
}

/// Who a task id belongs to: the agent app whose run it is, or the external agent using it.
fn task_owner(actor: &Actor) -> Option<String> {
    match actor {
        Actor::Agent { app_id, .. } | Actor::App { app_id } => Some(format!("app:{app_id}")),
        Actor::External { agent_id, .. } => Some(format!("external:{agent_id}")),
        _ => None,
    }
}

/// Record the first agentic user of a task id as its owner.
pub fn claim_task(state: &HostState, actor: &Actor, task: &str) {
    if !actor.is_agentic() {
        return;
    }
    if let Some(owner) = task_owner(actor) {
        state.task_owners.lock().unwrap().entry(task.to_string()).or_insert(owner);
    }
}

/// End a task (its `allow_task` approvals stop working). Only the task's owner may end it; a task
/// nobody has used yet becomes the caller's.
pub fn end_task(state: &HostState, caller: &Actor, task: &str) -> MiniResult<()> {
    let me = task_owner(caller).ok_or_else(|| MiniError::forbidden("Only apps and agents end tasks."))?;
    let mut owners = state.task_owners.lock().unwrap();
    let owner = owners.entry(task.to_string()).or_insert_with(|| me.clone());
    if *owner != me {
        return Err(MiniError::forbidden("That task belongs to another app or agent."));
    }
    drop(owners);
    state.ended_tasks.lock().unwrap().insert(task.to_string());
    Ok(())
}

/// Live grant check for `app_id` × `capability`. Returns the effective constraints.
pub fn grant_constraints(state: &HostState, app: &InstalledApp, capability: &str) -> MiniResult<Value> {
    let declared = app.manifest.declares(capability).ok_or_else(|| {
        MiniError::new(
            ErrorCode::CapabilityNotDeclared,
            format!("{} did not declare {capability} in its manifest.", app.manifest.name),
        )
    })?;
    if AUTO_GRANTED.contains(&capability) {
        return Ok(Value::Object(declared.constraints.clone()));
    }
    let grants = state.store.grants_for(&app.id, capability)?;
    // A deny grant for this install's scope wins over older allows.
    if let Some(g) = grants.iter().find(|g| g.scope == app.scope).or_else(|| grants.first()) {
        if g.decision == RuleDecision::Allow {
            return Ok(g.constraints.clone());
        }
    }
    Err(MiniError::new(
        ErrorCode::CapabilityNotGranted,
        format!("{} has not been allowed to use {capability}.", app.manifest.name),
    ))
}

/// `actions.invoke` declared with `as: "agent"` and granted.
pub fn may_act_as_agent(state: &HostState, app: &InstalledApp) -> bool {
    let declared = app
        .manifest
        .declares("actions.invoke")
        .map(|c| c.constraints.get("as").and_then(|v| v.as_str()) == Some("agent"))
        .unwrap_or(false);
    declared && grant_constraints(state, app, "actions.invoke").is_ok()
}

/// CONTRACT § 3.2: an app allowed to act as agent passing `task` becomes `agent:<task>`.
pub fn effective_actor(state: &HostState, actor: Actor, task: Option<&str>) -> MiniResult<Actor> {
    if let (Actor::App { app_id }, Some(task)) = (&actor, task) {
        if let Some(app) = apps::find_app(state, app_id)? {
            if may_act_as_agent(state, &app) {
                return Ok(Actor::Agent { run_id: task.to_string(), app_id: app_id.clone() });
            }
        }
    }
    Ok(actor)
}

/// How strictly undeclared input keys are treated for this caller: agents and external agents may
/// not pass keys the schema does not declare (unless it says `additionalProperties`); apps may not
/// pass undeclared "where" keys (url, href, path, cwd, domain, host). People are not limited.
fn check_undeclared(def: &ActionDef, input: &Value, actor: &Actor) -> MiniResult<()> {
    let strict = actor.is_agentic();
    let where_only = matches!(actor, Actor::App { .. });
    if !strict && !where_only {
        return Ok(());
    }
    let Value::Object(obj) = input else { return Ok(()) };
    let open = match def.input.get("additionalProperties") {
        Some(Value::Bool(b)) => *b,
        Some(Value::Object(_)) => true,
        _ => false,
    };
    let empty = serde_json::Map::new();
    let props = declared_properties(def).unwrap_or(&empty);
    for k in obj.keys() {
        if props.contains_key(k) {
            continue;
        }
        let is_where = WHERE_KEYS.contains(&k.as_str());
        if is_where || (strict && !open) {
            return Err(MiniError::invalid(format!("{} does not take {k}.", def.id))
                .with_detail(json!({ "reason": "undeclared_input", "key": k })));
        }
    }
    Ok(())
}

fn validate_input(def: &ActionDef, input: &Value) -> MiniResult<()> {
    let schema = &def.input;
    if schema.get("type").and_then(|t| t.as_str()) == Some("object") {
        let obj = match input {
            Value::Object(o) => o,
            Value::Null => return check_required(schema, &serde_json::Map::new(), &def.id),
            _ => return Err(MiniError::invalid(format!("{} expects an object as input.", def.id))),
        };
        check_required(schema, obj, &def.id)?;
        if let Some(props) = schema.get("properties").and_then(|p| p.as_object()) {
            for (k, v) in obj {
                if let Some(t) = props.get(k).and_then(|p| p.get("type")).and_then(|t| t.as_str()) {
                    let ok = match t {
                        "string" => v.is_string(),
                        "number" => v.is_number(),
                        "integer" => v.is_i64() || v.is_u64(),
                        "boolean" => v.is_boolean(),
                        "array" => v.is_array(),
                        "object" => v.is_object(),
                        _ => true,
                    } || v.is_null();
                    if !ok {
                        return Err(MiniError::invalid(format!("{k} must be a {t}.")));
                    }
                }
            }
        }
    }
    Ok(())
}

fn check_required(schema: &Value, obj: &serde_json::Map<String, Value>, id: &str) -> MiniResult<()> {
    if let Some(req) = schema.get("required").and_then(|r| r.as_array()) {
        for k in req.iter().filter_map(|k| k.as_str()) {
            if !obj.contains_key(k) {
                return Err(MiniError::invalid(format!("{id} needs {k}.")));
            }
        }
    }
    Ok(())
}

fn summarize(app: &InstalledApp, def: &ActionDef, actor: &Actor) -> String {
    format!("{} wants to {} ({})", actor.label(), def.title.to_lowercase(), app.manifest.name)
}

pub async fn invoke(state: &S, actor: Actor, req: InvokeRequest) -> MiniResult<InvokeResponse> {
    invoke_with_mode(state, actor, req, None).await
}

/// `mode`: optional stricter agent mode for this call (CR A4), applied to agent/external actors only.
pub async fn invoke_with_mode(state: &S, actor: Actor, req: InvokeRequest, mode: Option<String>) -> MiniResult<InvokeResponse> {
    invoke_inner(state, actor, req, mode, false).await
}

/// Deliver an intent (CONTRACT § 3.8) to the handler action the person picked, as the **sending app**:
/// the receiver's rules, approvals and input checks apply as for any app call, but the sender needs no
/// `actions.invoke` grant (the person chose the handler in the chooser). See intents.rs.
pub async fn invoke_for_intent(state: &S, sender: Actor, req: InvokeRequest) -> MiniResult<InvokeResponse> {
    invoke_inner(state, sender, req, None, true).await
}

async fn invoke_inner(state: &S, actor: Actor, req: InvokeRequest, mode: Option<String>, via_intent: bool) -> MiniResult<InvokeResponse> {
    let actor = effective_actor(state, actor, req.task.as_deref())?;
    let ctx = effective_context(state, &actor, req.context.as_ref())?;
    let (app, def) = find_action(state, &ctx, &req.action)?;
    let invocation = new_id("inv");
    let task = req.task.as_deref();
    if let Some(t) = task {
        claim_task(state, &actor, t);
    }

    // An app calling another app's action needs actions.invoke.
    if let Actor::App { app_id } | Actor::Agent { app_id, .. } = &actor {
        if app_id != &app.id && !via_intent {
            let caller = apps::find_app(state, app_id)?.ok_or_else(|| MiniError::forbidden("Calling app is not installed."))?;
            grant_constraints(state, &caller, "actions.invoke")?;
        }
    }
    validate_input(&def, &req.input)?;
    check_undeclared(&def, &req.input, &actor)?;

    let target = where_for_action(&def, &req.input);
    let verdict = evaluate_with_mode(state, &actor, &def.id, def.side_effect, target.as_deref(), &ctx, mode.as_deref())?;
    let log_ctx = Some(&ctx);
    let mut approved_by: Option<String> = None;
    match verdict {
        Verdict::Allow => {}
        Verdict::Deny(error) => {
            state.log(
                &actor,
                Some(&app.id),
                "action.denied",
                Some(&def.id),
                format!("Blocked: {}", summarize(&app, &def, &actor)),
                "denied",
                json!({ "invocation": invocation, "error": error, "sideEffect": side_effect_str(def.side_effect) }),
                task,
                log_ctx,
            );
            return Ok(InvokeResponse::Denied { error, invocation });
        }
        Verdict::Ask => {
            let hash = input_hash(&req.input);
            if has_allowance(state, &actor, &def.id, task, Some(&hash))? {
                approved_by = Some("allowance".into());
            } else {
                let request = create_request_bound(
                    state,
                    new_request(
                        RequestKind::Action,
                        &actor,
                        Some(&app.id),
                        Some(&def.id),
                        None,
                        summarize(&app, &def, &actor),
                        json!({
                            "input": req.input,
                            "appName": app.manifest.name,
                            "actionTitle": def.title,
                            "sideEffect": side_effect_str(def.side_effect),
                            "where": target,
                            "invocation": invocation,
                            "context": ctx,
                        }),
                        risk_for(def.side_effect),
                        task,
                    ),
                    Some(&hash),
                )?;
                if req.wait_ms == 0 {
                    return Ok(InvokeResponse::Pending { request: request.id, expires_at: request.expires_at, invocation });
                }
                let decided = wait_request(state, &request.id, req.wait_ms).await?;
                match decided.status {
                    RequestStatus::Allowed => {
                        use_decided(state, &decided)?;
                        approved_by = Some(decided.id.clone());
                    }
                    RequestStatus::Denied => {
                        let error = MiniError::new(ErrorCode::RequestDenied, "The request was denied.")
                            .with_detail(json!({ "request": decided.id }));
                        return Ok(InvokeResponse::Denied { error, invocation });
                    }
                    RequestStatus::Expired => {
                        let error = MiniError::new(ErrorCode::RequestExpired, "Nobody answered the request in time.")
                            .with_detail(json!({ "request": decided.id }));
                        return Ok(InvokeResponse::Denied { error, invocation });
                    }
                    RequestStatus::Pending => {
                        return Ok(InvokeResponse::Pending { request: decided.id, expires_at: decided.expires_at, invocation });
                    }
                }
            }
        }
    }

    let started = now_ms();
    let result = execute(state, &app, &def, req.input.clone(), actor.clone(), ctx.clone(), req.task.clone(), &invocation).await;
    let detail = json!({
        "invocation": invocation,
        "sideEffect": side_effect_str(def.side_effect),
        "durationMs": now_ms() - started,
        "approvedBy": approved_by,
    });
    match result {
        Ok(output) => {
            state.log(&actor, Some(&app.id), "action.invoke", Some(&def.id), format!("{}: {}", actor.label(), def.title), "ok", detail, task, log_ctx);
            Ok(InvokeResponse::Ok { output, invocation })
        }
        Err(e) => {
            let mut detail = detail;
            detail["error"] = json!(e);
            state.log(&actor, Some(&app.id), "action.invoke", Some(&def.id), format!("{}: {} failed", actor.label(), def.title), "error", detail, task, log_ctx);
            Err(e)
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn execute(
    state: &S,
    app: &InstalledApp,
    def: &ActionDef,
    input: Value,
    actor: Actor,
    ctx: Context,
    task: Option<String>,
    invocation: &str,
) -> MiniResult<Value> {
    match def.handler {
        Handler::Worker => {
            let worker = state.worker.clone().ok_or_else(|| {
                MiniError::new(
                    ErrorCode::UnsupportedRole,
                    format!("{} runs in a worker, and this host has no worker runtime configured.", def.id),
                )
            })?;
            let timeout = Duration::from_millis(def.timeout_ms.unwrap_or(30_000).clamp(1, 600_000));
            let env: Arc<dyn mini_contract::HostEnv> = crate::env::host_env(state);
            match tokio::time::timeout(timeout, worker.run(app.clone(), def.id.clone(), input, actor, ctx, task, env)).await {
                Ok(r) => r,
                Err(_) => Err(MiniError::new(ErrorCode::Timeout, format!("{} took longer than {} s.", def.id, timeout.as_secs()))),
            }
        }
        Handler::Ui => {
            let (tx, rx) = tokio::sync::oneshot::channel();
            state
                .ui_pending
                .lock()
                .unwrap()
                .insert(invocation.to_string(), PendingUi { app_id: app.id.clone(), tx });
            state.emit(
                Event::new(
                    "action.ui_invoke",
                    json!({ "invocation": invocation, "appId": app.id, "action": def.id, "input": input, "actor": actor, "context": ctx, "task": task, "view": def.view }),
                )
                .for_app(&app.id),
            );
            let res = tokio::time::timeout(UI_TIMEOUT, rx).await;
            state.ui_pending.lock().unwrap().remove(invocation);
            match res {
                Ok(Ok(r)) => r,
                Ok(Err(_)) => Err(MiniError::internal("The app view closed before answering.")),
                Err(_) => Err(MiniError::new(
                    ErrorCode::Timeout,
                    format!("{} did not answer within 30 s. Is its view open?", app.manifest.name),
                )),
            }
        }
    }
}

/// Complete a `handler: "ui"` invocation. `app_id` is the caller's app (None for the shell).
pub fn ui_result(state: &HostState, app_id: Option<&str>, invocation: &str, result: MiniResult<Value>) -> MiniResult<()> {
    let mut pending = state.ui_pending.lock().unwrap();
    let entry = pending.get(invocation).ok_or_else(|| MiniError::not_found("No invocation is waiting with that id."))?;
    if let Some(a) = app_id {
        if a != entry.app_id {
            return Err(MiniError::forbidden("That invocation belongs to another app."));
        }
    }
    let entry = pending.remove(invocation).unwrap();
    let _ = entry.tx.send(result);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn globbing() {
        assert!(glob_match("terminal.*", "terminal.run.v1"));
        assert!(glob_match("*", "x"));
        assert!(!glob_match("terminal.*", "notes.create.v1"));
        assert!(glob_match("cap:host.fs.*", "cap:host.fs.read"));
        assert!(glob_match("*.example.com", "api.example.com"));
    }

    #[test]
    fn where_from_input() {
        assert_eq!(where_target(&json!({"url": "https://user@Api.Example.com:443/x"})).as_deref(), Some("api.example.com"));
        assert_eq!(where_target(&json!({"path": "/tmp/a"})).as_deref(), Some("/tmp/a"));
        assert_eq!(where_target(&json!({})), None);
    }

    #[test]
    fn where_only_from_declared_properties() {
        let def: ActionDef = serde_json::from_value(json!({
            "id": "x.read.v1", "title": "Read", "sideEffect": "local", "handler": "worker",
            "input": { "type": "object", "properties": { "path": { "type": "string" }, "text": { "type": "string" } } }
        }))
        .unwrap();
        assert_eq!(where_for_action(&def, &json!({"path": "/etc/passwd", "url": "https://ok.example/"})).as_deref(), Some("/etc/passwd"));
        assert_eq!(where_for_action(&def, &json!({"url": "https://ok.example/"})), None);
        let ext = Actor::External { agent_id: "a".into(), name: "A".into() };
        assert!(check_undeclared(&def, &json!({"path": "/x", "url": "https://ok.example/"}), &ext).is_err());
        assert!(check_undeclared(&def, &json!({"path": "/x", "other": 1}), &ext).is_err());
        assert!(check_undeclared(&def, &json!({"path": "/x", "text": "t"}), &ext).is_ok());
        let app = Actor::App { app_id: "a".into() };
        assert!(check_undeclared(&def, &json!({"path": "/x", "other": 1}), &app).is_ok());
        assert!(check_undeclared(&def, &json!({"cwd": "/"}), &app).is_err());
        assert!(check_undeclared(&def, &json!({"cwd": "/", "url": "u"}), &Actor::User).is_ok());
    }

    #[test]
    fn canonical_input_hash() {
        assert_eq!(canonical_json(&json!({"b": 1, "a": [{"d": 2, "c": null}]})), r#"{"a":[{"c":null,"d":2}],"b":1}"#);
        assert_eq!(input_hash(&Value::Null), input_hash(&json!({})));
        assert_ne!(input_hash(&json!({"url": "a"})), input_hash(&json!({"url": "b"})));
    }

    #[test]
    fn org_rules_win() {
        let mk = |src: &str, pat: &str, d| Rule {
            id: new_id("r"),
            actor_kind: "agent".into(),
            action_pattern: pat.into(),
            r#where: "*".into(),
            decision: d,
            scope: None,
            source: src.into(),
            created_at: 0,
        };
        let rules = vec![mk("local", "notes.create.v1", RuleDecision::Allow), mk("org:o1", "notes.*", RuleDecision::Deny)];
        let ctx = Context { workspace: "w".into(), org: Some("o1".into()), account: Some("a".into()), project: None };
        assert_eq!(matching_rule(&rules, &["agent"], "notes.create.v1", None, &ctx).unwrap().decision, RuleDecision::Deny);
        let local = Context { workspace: "w".into(), ..Default::default() };
        assert_eq!(matching_rule(&rules, &["agent"], "notes.create.v1", None, &local).unwrap().decision, RuleDecision::Allow);
    }
}
