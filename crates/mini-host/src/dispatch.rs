//! Action dispatcher: resolve → rules / agent mode / side effect → allow, deny or request → execute.

use crate::acp_turn::{Permission, PermissionAsk};
use crate::apps;
use crate::state::{HostState, PendingUi, S};
use mini_contract::{
    new_id, now_ms, ActionDef, Actor, ApprovalRequest, Context, Decision, ErrorCode, Event, Grant, Handler,
    InstalledApp, InvokeRequest, InvokeResponse, MiniError, MiniResult, RequestKind, RequestStatus, Risk, Rule,
    RuleDecision, Scope, ScopeKind, SideEffect, AUTO_GRANTED,
};
use mini_store::ActionApprovalScope;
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
    where_key_for_action(def, input).map(|(_, v)| v)
}

/// Like [`where_for_action`], with the input key it came from.
fn where_key_for_action(def: &ActionDef, input: &Value) -> Option<(&'static str, String)> {
    let props = declared_properties(def)?;
    for k in WHERE_KEYS {
        if !props.contains_key(k) {
            continue;
        }
        if let Some(v) = input.get(k).and_then(|v| v.as_str()).and_then(|u| where_value(k, u)) {
            return Some((k, v));
        }
    }
    None
}

/// The site (lower-case host) an action call reaches, when its "where" is a site rather than a path
/// (`url`, `href`, `domain`, `host`): what `allow_task_site` is keyed on (CONTRACT § 4, H6b).
pub fn site_for_action(def: &ActionDef, input: &Value) -> Option<String> {
    let (k, v) = where_key_for_action(def, input)?;
    if !matches!(k, "url" | "href" | "domain" | "host") {
        return None;
    }
    let host = v.trim().to_ascii_lowercase();
    let host = host.split_once("://").map(|(_, r)| r).unwrap_or(&host);
    let host = host.split(['/', '?', '#']).next().unwrap_or("");
    let host = host.rsplit_once('@').map(|(_, h)| h).unwrap_or(host);
    let host = match host.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) && !h.contains(':') => h,
        _ => host,
    };
    (!host.is_empty()).then(|| host.to_string())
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
                manifest: blank_manifest(),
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

pub(crate) fn blank_manifest() -> mini_contract::Manifest {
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
        max_host: None,
        data_version: 0,
        host_api: None,
        engine: None,
        widgets: vec![],
        intents: vec![],
        skills: None,
        provides: vec![],
        consumes: vec![],
        retention: vec![],
        ..Default::default()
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
    matching_rule_among(rules, actor_kinds, id, target, ctx, |_| true)
}

/// Under the organisation's ceiling a person's own "allow" rule is set aside; the organisation's own rules still count.
fn set_aside_by_ceiling(capped: bool, r: &Rule) -> bool {
    capped && r.decision == RuleDecision::Allow && !r.source.starts_with("org:")
}

/// `matching_rule` over only the rules `keep` accepts. A rule that is left out here never beats the others, so the next
/// best rule decides (not nothing).
fn matching_rule_among<'a>(rules: &'a [Rule], actor_kinds: &[&str], id: &str, target: Option<&str>, ctx: &Context, keep: impl Fn(&Rule) -> bool) -> Option<&'a Rule> {
    rules
        .iter()
        .filter(|r| keep(r))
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
pub fn live_rules(state: &HostState) -> MiniResult<Arc<Vec<Rule>>> {
    let rev = state.store.rules_revision();
    let now = now_ms();
    if let Ok(g) = state.caches.rules.read() {
        if let Some((r, ref rules, exp)) = *g {
            if r == rev && exp.is_none_or(|e| now < e) {
                return Ok(rules.clone());
            }
        }
    }
    let mut rules = state.store.rule_list()?;
    let expiring = state.store.kv_list(RULE_EXPIRY_NS, "")?;
    let mut earliest_exp: Option<i64> = None;
    if !expiring.is_empty() {
        let mut dead = Vec::new();
        for id in expiring {
            match state.store.kv_get(RULE_EXPIRY_NS, &id)?.and_then(|v| v.as_i64()) {
                Some(at) if at <= now => dead.push(id),
                Some(at) => earliest_exp = Some(earliest_exp.map_or(at, |cur| cur.min(at))),
                None => dead.push(id),
            }
        }
        for id in dead {
            state.store.rule_delete(&id)?;
            state.store.kv_delete(RULE_EXPIRY_NS, &id)?;
            rules.retain(|r| r.id != id);
        }
    }
    let rev_after = state.store.rules_revision();
    let arc = Arc::new(rules);
    if let Ok(mut g) = state.caches.rules.write() {
        *g = Some((rev_after, arc.clone(), earliest_exp));
    }
    Ok(arc)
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
            // A person's own "allow" rule cannot lift the organisation's ceiling: with Full switched off the action falls
            // through to the mode check below (ask, or deny in Read). The organisation's own rules still decide.
            let capped = ctx.org.is_some()
                && side != SideEffect::None
                && crate::policy::limit_mode(&crate::policy::effective(state, ctx), "full") != "full";
            let rule = matching_rule_among(&rules, &[kind, "any"], id, target, ctx, |r| !set_aside_by_ceiling(capped, r));
            if let Some(r) = rule {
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
            // The organization's ceiling (agent.allowAsk/allowFull/allowRead/fullModeForGuests).
            if ctx.org.is_some() {
                mode = crate::policy::limit_mode(&crate::policy::effective(state, ctx), &mode);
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
        answer: None,
        via: None,
    }
}

/// Read a request, expiring it lazily.
pub fn get_request(state: &HostState, id: &str) -> MiniResult<ApprovalRequest> {
    let mut r = state.store.request_get(id)?.ok_or_else(|| MiniError::not_found("No such request."))?;
    if r.status == RequestStatus::Pending && r.expires_at <= now_ms() {
        r.status = RequestStatus::Expired;
        if !state.store.request_finish(&r)? {
            return state.store.request_get(id)?.ok_or_else(|| MiniError::not_found("No such request."));
        }
        state.emit(Event::new("request.decided", json!({ "request": r })));
        let _ = state.decided.send(r.id.clone());
    }
    Ok(r)
}

/// Close a request whose asker stopped waiting, so it leaves the person's inbox. A request that was
/// already answered is left as it is.
pub fn withdraw_request(state: &HostState, id: &str) {
    let Ok(Some(mut r)) = state.store.request_get(id) else { return };
    if r.status != RequestStatus::Pending {
        return;
    }
    r.status = RequestStatus::Expired;
    if matches!(state.store.request_finish(&r), Ok(true)) {
        state.emit(Event::new("request.decided", json!({ "request": r })));
        let _ = state.decided.send(r.id.clone());
    }
}

/// Withdraws a request when its asker goes away, answered or not (see [`withdraw_request`]).
struct WithdrawOnDrop {
    state: S,
    id: String,
}

impl Drop for WithdrawOnDrop {
    fn drop(&mut self) {
        withdraw_request(&self.state, &self.id);
    }
}

/// Ask the person whether the local agent `agent` may make one of its own tool calls, and wait for the
/// answer. The agent runs the tool with its own access, outside Mini, so there is no action or
/// permission to name: "always allow" stores no rule here and lasts only as long as the agent keeps it.
/// If the turn is dropped while this waits, the request is withdrawn.
pub(crate) async fn agent_permission(state: &S, asker: &Actor, agent: &str, ask: PermissionAsk) -> Permission {
    let summary = if ask.title.is_empty() {
        format!("{agent} wants to use one of its own tools")
    } else {
        format!("{agent} wants to use its own tool: {}", ask.title)
    };
    let risk = match ask.kind.as_str() {
        "read" | "search" | "think" => Risk::Low,
        "edit" | "delete" | "move" | "execute" => Risk::High,
        _ => Risk::Medium,
    };
    let (app_id, task) = match asker {
        Actor::Agent { run_id, app_id } => (Some(app_id.as_str()), Some(run_id.as_str())),
        Actor::App { app_id } => (Some(app_id.as_str()), None),
        _ => (None, None),
    };
    let detail = json!({
        "agent": agent,
        "tool": ask.kind,
        "agentOffers": ask.offered,
        "about": "The agent runs this with its own access, outside Mini. A lasting choice is kept by the agent, not by Mini.",
    });
    let request = new_request(RequestKind::Action, asker, app_id, None, None, summary, detail, risk, task);
    let Ok(request) = create_request(state, request) else { return Permission::Unanswered };
    let _withdraw = WithdrawOnDrop { state: state.clone(), id: request.id.clone() };
    let Ok(decided) = wait_request(state, &request.id, MAX_WAIT_MS).await else { return Permission::Unanswered };
    match (decided.status, decided.decision) {
        (RequestStatus::Denied, _) => Permission::Refused,
        (RequestStatus::Allowed, Some(Decision::AllowOnce)) => Permission::Once,
        (RequestStatus::Allowed, Some(Decision::AllowTask | Decision::AllowTaskSite | Decision::AllowAlways)) => Permission::Lasting,
        _ => Permission::Unanswered,
    }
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
    decide_full(state, id, decision, limits, note, None, "user")
}

const MAX_ANSWER_CHARS: usize = 2000;

/// Check the person's answer against the question and keep only the known fields.
fn validate_answer(r: &ApprovalRequest, answer: Option<Value>) -> MiniResult<Value> {
    let a = answer.ok_or_else(|| MiniError::invalid("An answer is required."))?;
    let obj = a.as_object().ok_or_else(|| MiniError::invalid("The answer must be an object."))?;
    let mut out = serde_json::Map::new();
    if let Some(c) = obj.get("choiceId").filter(|c| !c.is_null()) {
        let c = c.as_str().ok_or_else(|| MiniError::invalid("choiceId must be text."))?;
        let known = r.detail["choices"].as_array().into_iter().flatten().any(|x| x["id"].as_str() == Some(c));
        if !known {
            return Err(MiniError::invalid("That is not one of the choices.").with_detail(json!({ "reason": "unknown_choice" })));
        }
        out.insert("choiceId".into(), json!(c));
    }
    if let Some(t) = obj.get("text").filter(|t| !t.is_null()) {
        let t = t.as_str().ok_or_else(|| MiniError::invalid("text must be text."))?;
        if r.detail["allowText"].as_bool() != Some(true) {
            return Err(MiniError::invalid("This question does not take a typed answer.").with_detail(json!({ "reason": "text_not_allowed" })));
        }
        if t.chars().count() > MAX_ANSWER_CHARS {
            return Err(MiniError::invalid(format!("An answer can be at most {MAX_ANSWER_CHARS} characters.")).with_detail(json!({ "reason": "answer_too_long", "max": MAX_ANSWER_CHARS })));
        }
        if !t.trim().is_empty() {
            out.insert("text".into(), json!(t.trim()));
        }
    }
    if obj.get("done").and_then(|d| d.as_bool()) == Some(true) {
        if r.detail["waitFor"].is_null() {
            return Err(MiniError::invalid("This question is not waiting for a tab.").with_detail(json!({ "reason": "no_wait_for" })));
        }
        out.insert("done".into(), json!(true));
    }
    if out.is_empty() {
        return Err(MiniError::invalid("Choose an option or write an answer."));
    }
    Ok(Value::Object(out))
}

/// Decide a request. `by` is `user` (the shell) or `org:<id>` (an admin, through the portal).
#[allow(clippy::too_many_arguments)]
pub fn decide_full(state: &HostState, id: &str, decision: Decision, limits: Option<Value>, note: Option<String>, answer: Option<Value>, by: &str) -> MiniResult<ApprovalRequest> {
    decide_from(state, id, decision, limits, note, answer, by, None)
}

/// Surfaces outside the main window where the person can decide a request. Kept with the request as `detail.decidedVia`, so the
/// record shows where it was decided. Absent means the main window.
pub const DECIDE_SURFACES: &[&str] = &["menubar", "island"];

/// `decide_full`, also recording which surface the person decided on (one of `DECIDE_SURFACES`).
#[allow(clippy::too_many_arguments)]
pub fn decide_from(state: &HostState, id: &str, decision: Decision, limits: Option<Value>, note: Option<String>, answer: Option<Value>, by: &str, via: Option<&str>) -> MiniResult<ApprovalRequest> {
    if let Some(v) = via {
        if !DECIDE_SURFACES.contains(&v) {
            return Err(MiniError::invalid("`via` is menubar or island.").with_detail(json!({ "reason": "unknown_surface" })));
        }
    }
    let mut r = get_request(state, id)?;
    if r.status != RequestStatus::Pending {
        return Err(MiniError::new(ErrorCode::Conflict, format!("This request is already {:?}.", r.status).to_lowercase()));
    }
    if r.routed_to != by {
        let message = if by == "user" { "An admin of your organization decides this request." } else { "This request is assigned to a different approver." };
        return Err(MiniError::forbidden(message).with_detail(json!({ "routedTo": r.routed_to })));
    }
    let is_question = r.kind == RequestKind::Question;
    if is_question && !matches!(decision, Decision::Answer | Decision::Deny) {
        return Err(MiniError::invalid("A question is answered or cancelled, not allowed.").with_detail(json!({ "reason": "question_needs_answer" })));
    }
    if !is_question && decision == Decision::Answer {
        return Err(MiniError::invalid("Only a question can be answered.").with_detail(json!({ "reason": "not_a_question" })));
    }
    if decision == Decision::AllowTaskSite {
        let site = r.detail["where"].as_str().filter(|s| !s.is_empty());
        if r.kind != RequestKind::Action || r.task.is_none() || r.detail["whereKind"].as_str() != Some("site") || site.is_none() {
            return Err(MiniError::invalid("Allow on this site only applies to an action in a task that reaches a site.").with_detail(json!({ "reason": "not_a_site_request" })));
        }
    }
    let stored_answer = if decision == Decision::Answer { Some(validate_answer(&r, answer)?) } else { None };
    let now = now_ms();
    r.status = if decision == Decision::Deny { RequestStatus::Denied } else { RequestStatus::Allowed };
    r.decision = Some(decision);
    r.decided_at = Some(now);
    r.decided_by = Some(by.into());
    if let Some(a) = stored_answer {
        r.answer = Some(a.clone());
        if let Value::Object(m) = &mut r.detail {
            m.insert("answer".into(), a);
        }
    }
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
    if let Some(v) = via {
        if let Value::Object(m) = &mut r.detail {
            m.insert("decidedVia".into(), Value::String(v.into()));
        }
    }
    if decision == Decision::AllowTask && r.task.is_none() {
        // No task to cover: behave like allow_once.
        r.decision = Some(Decision::AllowOnce);
    }
    if !state.store.request_finish(&r)? {
        let current = get_request(state, id)?;
        return Err(MiniError::new(ErrorCode::Conflict, format!("This request is already {:?}.", current.status).to_lowercase()));
    }

    // Side effects of the decision.
    let is_mcp_consent = r.kind == RequestKind::Capability && r.capability.as_deref() == Some("mcp");
    if is_mcp_consent && decision != Decision::Deny {
        if let (Some(server), Some(hash)) = (r.detail["server"].as_str(), r.detail["hash"].as_str()) {
            state.mcp.grant_for_request(state, server, hash);
        }
    }
    if decision == Decision::AllowAlways && !is_mcp_consent {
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
        json!({ "request": r.id, "decision": decision, "actor": r.actor, "by": by }),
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
        Decision::AllowTaskSite => "Allowed for this task on this site",
        Decision::AllowAlways => "Always allowed",
        Decision::Answer => "Answered",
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
    has_allowance_at(state, actor, id, task, input_hash, None, None)
}

/// [`has_allowance`], also counting an `allow_task_site` approval for `site` (H6b).
fn has_allowance_at(state: &HostState, actor: &Actor, id: &str, task: Option<&str>, input_hash: Option<&str>, site: Option<&str>, action_scope: Option<ActionApprovalScope<'_>>) -> MiniResult<bool> {
    if let Some(t) = task {
        if state.ended_tasks.lock().unwrap().contains(t) {
            return Ok(false);
        }
    }
    Ok(state.store.request_take_allowance_at(actor, id, task, input_hash, site, action_scope)?.is_some())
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

// ---------------------------------------------------------------- questions (CONTRACT § 4, H32)

pub const QUESTION_TTL_MS: i64 = 30 * 60 * 1000;

/// `actions.invoke/ask`: raise a `question` request for an agent run. `actor` must already be the run's
/// `Actor::Agent` (an app allowed to act as agent becomes one through [`effective_actor`]).
pub fn ask_question(state: &HostState, actor: &Actor, args: &Value) -> MiniResult<ApprovalRequest> {
    let Actor::Agent { run_id, app_id } = actor else {
        return Err(MiniError::forbidden("Only an agent run can ask a question."));
    };
    let task = args.get("task").and_then(|t| t.as_str()).ok_or_else(|| MiniError::invalid("task is required."))?;
    if task != run_id {
        return Err(MiniError::forbidden("A run can only ask its own questions."));
    }
    claim_task(state, actor, task);
    if state.task_owners.lock().unwrap().get(task).map(String::as_str) != Some(format!("app:{app_id}").as_str()) {
        return Err(MiniError::forbidden("That task belongs to another app or agent."));
    }
    if state.ended_tasks.lock().unwrap().contains(task) {
        return Err(MiniError::new(ErrorCode::Conflict, "That run has ended.").with_detail(json!({ "reason": "task_ended" })));
    }
    let prompt = args.get("prompt").and_then(|p| p.as_str()).map(str::trim).filter(|p| !p.is_empty()).ok_or_else(|| MiniError::invalid("prompt is required."))?;
    if prompt.chars().count() > 1000 {
        return Err(MiniError::invalid("A prompt can be at most 1000 characters."));
    }
    let mut choices: Vec<Value> = Vec::new();
    match args.get("choices") {
        None | Some(Value::Null) => {}
        Some(Value::Array(list)) => {
            if list.len() > 8 {
                return Err(MiniError::invalid("A question can have at most 8 choices."));
            }
            for c in list {
                let id = c.get("id").and_then(|i| i.as_str()).unwrap_or_default();
                let label = c.get("label").and_then(|i| i.as_str()).map(str::trim).unwrap_or_default();
                let id_ok = !id.is_empty() && id.len() <= 40 && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'));
                if !id_ok || label.is_empty() || label.chars().count() > 100 {
                    return Err(MiniError::invalid("Each choice needs an id (letters, digits, . _ -, up to 40) and a label of up to 100 characters."));
                }
                if choices.iter().any(|x| x["id"] == id) {
                    return Err(MiniError::invalid(format!("The choice id {id} is used twice.")));
                }
                choices.push(json!({ "id": id, "label": label }));
            }
        }
        _ => return Err(MiniError::invalid("choices must be a list.")),
    }
    let allow_text = args.get("allowText").and_then(|b| b.as_bool()).unwrap_or(false);
    let wait_for = match args.get("waitFor") {
        None | Some(Value::Null) => Value::Null,
        Some(w) => {
            let kind = w.get("kind").and_then(|k| k.as_str()).unwrap_or_default();
            if !matches!(kind, "sign-in" | "mfa" | "captcha" | "other") {
                return Err(MiniError::invalid("waitFor.kind must be sign-in, mfa, captcha or other."));
            }
            let tab = w.get("tabId").and_then(|t| t.as_str());
            if tab.is_some_and(|t| t.chars().count() > 100) {
                return Err(MiniError::invalid("waitFor.tabId is too long."));
            }
            json!({ "kind": kind, "appId": w.get("appId").and_then(|a| a.as_str()).unwrap_or(app_id), "tabId": tab })
        }
    };
    if choices.is_empty() && !allow_text && wait_for.is_null() {
        return Err(MiniError::invalid("A question needs choices, a typed answer or a tab to wait for."));
    }
    let summary: String = prompt.chars().take(200).collect();
    let mut r = new_request(
        RequestKind::Question,
        actor,
        Some(app_id),
        Some("actions.invoke/ask"),
        None,
        summary,
        json!({ "prompt": prompt, "choices": choices, "allowText": allow_text, "waitFor": wait_for }),
        Risk::Low,
        Some(task),
    );
    r.expires_at = r.created_at + QUESTION_TTL_MS;
    create_request(state, r)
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
    if found.is_none() && action.starts_with("mcp.") {
        if let Some((cfg, _, def)) = state.mcp.lookup(state, action) {
            return Ok((crate::mcp_client::McpHub::synthetic_app(&cfg.name), def));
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
    expire_questions(state, Some(task), None);
    Ok(())
}

/// Expire the pending questions of a run that ended (or of an app that was stopped) and wake their waiters.
pub fn expire_questions(state: &HostState, task: Option<&str>, app_id: Option<&str>) {
    if let Ok(ids) = state.store.questions_expire_for(task, app_id) {
        for id in ids {
            if let Ok(Some(r)) = state.store.request_get(&id) {
                state.emit(Event::new("request.decided", json!({ "request": r })));
            }
            let _ = state.decided.send(id);
        }
    }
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
    let grants = state.cached_grants_for(&app.id, capability)?;
    // An install review is scoped. Only an explicit per-user request decision can apply across installs.
    let grant = grants.iter().find(|g| g.scope == app.scope).or_else(|| {
        grants.iter().find(|g| g.scope.kind == ScopeKind::User && g.granted_by == GRANTED_BY_REQUEST)
    });
    if let Some(g) = grant {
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
pub(crate) fn effective_actor(state: &HostState, actor: Actor, task: Option<&str>, caller: Option<&InstalledApp>) -> MiniResult<Actor> {
    if let (Actor::App { app_id }, Some(task)) = (&actor, task) {
        let allowed = match caller.filter(|app| &app.id == app_id) {
            Some(app) => may_act_as_agent(state, app),
            None => apps::find_app(state, app_id)?.as_ref().is_some_and(|app| may_act_as_agent(state, app)),
        };
        if allowed {
            return Ok(Actor::Agent { run_id: task.to_string(), app_id: app_id.clone() });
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
    invoke_inner(state, actor, req, mode, false, None, None).await
}

/// Use the install already authorized for the caller, even when the target is in another known context.
pub(crate) async fn invoke_from_app(state: &S, actor: Actor, req: InvokeRequest, mode: Option<String>, app: &InstalledApp) -> MiniResult<InvokeResponse> {
    invoke_inner(state, actor, req, mode, false, None, Some(app)).await
}

/// Like [`invoke_with_mode`], for a call that reached the host through `via` (`cli` or `mcp`, decided from
/// the token by the caller, never from the request body). Actions that return sealed content then need an
/// approval (data protection, D7; see `release.rs`).
pub async fn invoke_via(state: &S, actor: Actor, req: InvokeRequest, mode: Option<String>, via: Option<&'static str>) -> MiniResult<InvokeResponse> {
    invoke_inner(state, actor, req, mode, false, via, None).await
}

/// Deliver an intent (CONTRACT § 3.8) to the handler action the person picked, as the **sending app**:
/// the receiver's rules, approvals and input checks apply as for any app call, but the sender needs no
/// `actions.invoke` grant (the person chose the handler in the chooser). See intents.rs.
pub async fn invoke_for_intent(state: &S, sender: Actor, req: InvokeRequest) -> MiniResult<InvokeResponse> {
    invoke_inner(state, sender, req, None, true, None, None).await
}

async fn invoke_inner(state: &S, actor: Actor, req: InvokeRequest, mode: Option<String>, via_intent: bool, via: Option<&'static str>, caller: Option<&InstalledApp>) -> MiniResult<InvokeResponse> {
    let actor = effective_actor(state, actor, req.task.as_deref(), caller)?;
    let ctx = match req.context.as_ref() {
        Some(ctx) if !matches!(actor, Actor::User | Actor::System) => {
            known_context(state, ctx)?.ok_or_else(|| MiniError::forbidden("That action's workspace or project is no longer available."))?
        }
        supplied => effective_context(state, &actor, supplied)?,
    };
    let invocation = new_id("inv");
    // MCP tools (CONTRACT § 3.10): the server must be allowed and started before its tools are known.
    if req.action.starts_with("mcp.") {
        if let crate::mcp_client::Prepared::Pending(r) = state.mcp.prepare(state, &actor, &req.action, req.wait_ms).await? {
            return Ok(InvokeResponse::Pending { request: r.id, expires_at: r.expires_at, invocation });
        }
    }
    let (app, def) = find_action(state, &ctx, &req.action)?;
    let task = req.task.as_deref();
    if let Some(t) = task {
        claim_task(state, &actor, t);
    }

    // An app calling another app's action needs actions.invoke.
    if let Actor::App { app_id } | Actor::Agent { app_id, .. } = &actor {
        if app_id != &app.id && !via_intent {
            if let Some(caller) = caller.filter(|app| &app.id == app_id) {
                grant_constraints(state, caller, "actions.invoke")?;
            } else {
                let caller = apps::find_app(state, app_id)?.ok_or_else(|| MiniError::forbidden("Calling app is not installed."))?;
                grant_constraints(state, &caller, "actions.invoke")?;
            }
        }
    }
    validate_input(&def, &req.input)?;
    check_undeclared(&def, &req.input, &actor)?;

    let target = where_for_action(&def, &req.input);
    let mut verdict = evaluate_with_mode(state, &actor, &def.id, def.side_effect, target.as_deref(), &ctx, mode.as_deref())?;
    // Org policy `agent.highRisk` & `agent.domains`: fetch effective policy once per invoke.
    let mut routed: Option<(Value, String)> = None;
    let org_eff = if ctx.org.is_some() && actor.is_agentic() {
        Some(crate::policy::effective(state, &ctx))
    } else {
        None
    };
    if let Some(eff) = &org_eff {
        if let Some(hit) = crate::policy::high_risk(eff, &actor, &def.id, &req.input) {
            use crate::policy::RiskDecision;
            match hit.decision {
                RiskDecision::Blocked => {
                    if !matches!(verdict, Verdict::Deny(_)) {
                        verdict = Verdict::Deny(
                            MiniError::new(ErrorCode::DeniedByRule, format!("Your organization's policy blocks {}.", def.id))
                                .with_detail(json!({ "policy": "agent.highRisk", "rule": hit.rule })),
                        );
                    }
                }
                RiskDecision::Member => {
                    if matches!(verdict, Verdict::Allow) {
                        verdict = Verdict::Ask;
                    }
                }
                RiskDecision::Admin { route_to, sla_minutes } => {
                    if matches!(verdict, Verdict::Allow) {
                        verdict = Verdict::Ask;
                    }
                    if matches!(verdict, Verdict::Ask) {
                        routed = Some((json!({ "policy": "agent.highRisk", "rule": hit.rule, "routeTo": route_to, "slaMinutes": sla_minutes }), eff.org.clone().unwrap_or_default()));
                    }
                }
            }
        }
    }
    // Org policy `agent.domains`: an agent in an org's context may only act on the listed sites. It applies to
    // actions whose input names a site (`url`, `href`, `domain`, `host`); the Browser checks the same list
    // for navigations an agent tab makes on its own (apps/browser/src/orgPolicy.ts).
    if let Some(eff) = &org_eff {
        if !matches!(verdict, Verdict::Deny(_)) {
            if let Some(site) = site_for_action(&def, &req.input) {
                if let Some(list) = crate::policy::agent_domains(eff) {
                    if !crate::policy::domain_listed(&list, &site, false) {
                        verdict = Verdict::Deny(
                            MiniError::new(
                                ErrorCode::DeniedByRule,
                                format!("Your organization's policy only lets the agent work on certain sites, and {site} is not one of them."),
                            )
                            .with_detail(json!({ "policy": "agent.domains", "site": site })),
                        );
                    }
                }
            }
        }
    }
    // Data protection (D7): sealed content reaches the CLI, MCP and other apps only after an approval.
    let via = crate::release::effective_via(via, &actor, &app.id);
    if let Some(v) = via {
        if crate::release::reads_sealed(&def) {
            verdict = crate::release::gate(state, v, &actor, &def, target.as_deref(), &ctx, verdict)?;
        }
    }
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
            let site = site_for_action(&def, &req.input);
            let routed_to = routed.as_ref().map_or_else(|| "user".into(), |(_, org)| format!("org:{org}"));
            let scope = ActionApprovalScope { context: &ctx, app_id: &app.id, routed_to: &routed_to };
            let approved_site = if routed.is_none() { site.as_deref() } else { None };
            if has_allowance_at(state, &actor, &def.id, task, Some(&hash), approved_site, Some(scope))? {
                approved_by = Some("allowance".into());
            } else {
                let mut detail = json!({
                    "input": req.input,
                    "appName": app.manifest.name,
                    "actionTitle": def.title,
                    "sideEffect": side_effect_str(def.side_effect),
                    "where": site.clone().or_else(|| target.clone()),
                    "invocation": invocation,
                    "context": ctx,
                });
                if target.is_some() {
                    detail["whereKind"] = json!(if site.is_some() { "site" } else { "path" });
                }
                let mut nr = new_request(RequestKind::Action, &actor, Some(&app.id), Some(&def.id), None, summarize(&app, &def, &actor), detail, risk_for(def.side_effect), task);
                if let Some(v) = via {
                    crate::release::mark_request(&mut nr, v, crate::release::reads_sealed(&def));
                }
                if let Some((policy_detail, _)) = &routed {
                    let sla = policy_detail["slaMinutes"].as_i64().unwrap_or(30).clamp(1, 24 * 60);
                    nr.routed_to = routed_to;
                    nr.expires_at = nr.created_at + sla.max(10) * 60_000;
                    nr.detail["policy"] = policy_detail.clone();
                }
                let request = create_request_bound(state, nr, Some(&hash))?;
                if let Some((policy_detail, _)) = &routed {
                    crate::policy::route_to_admins(state, &request, &ctx, policy_detail);
                }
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
            // A read (`sideEffect: none`) an app's own view makes of its own action is not worth a row: any view that
            // refreshes would fill the log (CR RC5). Writes, other actors and other apps' actions are always logged.
            let own_quiet_read = def.side_effect == SideEffect::None && matches!(&actor, Actor::App { app_id } if app_id == &app.id);
            if !own_quiet_read {
                state.log(&actor, Some(&app.id), "action.invoke", Some(&def.id), format!("{}: {}", actor.label(), def.title), "ok", detail, task, log_ctx);
            }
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
    if app.id == crate::mcp_client::APP_ID {
        return state.mcp.call(state, &def.id, input).await;
    }
    // A copy that reads an older shape of data than another scope's newer copy moved it to does not run (Task 13, ruling 29).
    crate::apps::migrate::check_open(state, app)?;
    match def.handler {
        Handler::Worker => {
            let worker = state.worker.clone().ok_or_else(|| {
                MiniError::new(
                    ErrorCode::UnsupportedRole,
                    format!("{} runs in a worker, and this host has no worker runtime configured.", def.id),
                )
            })?;
            let timeout = Duration::from_millis(def.timeout_ms.unwrap_or(30_000).clamp(1, 600_000));
            let env: Arc<dyn mini_contract::HostEnv> = crate::surfaces::narrow(crate::env::host_env(state)); // AK7: under a surface claim, narrowed
            match tokio::time::timeout(timeout, worker.run_measured(app.clone(), def.id.clone(), input, actor, ctx, task, env)).await {
                Ok(r) => r.map(|(v, stats)| {
                    crate::bgwork::record_stats(stats); // AK11: a background run is measured against its budget
                    v
                }),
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

    #[test]
    fn a_capped_allow_leaves_the_broader_deny_it_beat_to_decide() {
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
        let rules = vec![mk("local", "notes.create.v1", RuleDecision::Allow), mk("local", "notes.*", RuleDecision::Deny)];
        let ctx = Context { workspace: "w".into(), ..Default::default() };
        // uncapped, the specific Allow beats the broader Deny
        assert_eq!(matching_rule(&rules, &["agent"], "notes.create.v1", None, &ctx).unwrap().decision, RuleDecision::Allow);
        // with the Allow set aside (the ceiling), the Deny decides
        let r = matching_rule_among(&rules, &["agent"], "notes.create.v1", None, &ctx, |r| !set_aside_by_ceiling(true, r));
        assert_eq!(r.unwrap().decision, RuleDecision::Deny);
        // the organisation's own Allow rule is not set aside by the ceiling, and nothing is set aside without one
        let org_allow = mk("org:o1", "notes.create.v1", RuleDecision::Allow);
        assert!(!set_aside_by_ceiling(true, &org_allow));
        assert!(!set_aside_by_ceiling(false, &rules[0]));
        assert!(set_aside_by_ceiling(true, &rules[0]));
    }
}
