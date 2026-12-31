//! Action dispatcher: resolve → rules / agent mode / side effect → allow, deny or request → execute.

use crate::acp_turn::{Permission, PermissionAsk};
use crate::apps;
use crate::state::{ActionSlot, HostState, PendingUi, S};
use crate::{app_words, trust, trust_model};
use mini_contract::{
    new_id, now_ms, ActionDef, ActionKind, Actor, ApprovalRequest, Context, Decision, ErrorCode, Event, Grant, Handler,
    InstalledApp, InvokeRequest, InvokeResponse, MiniError, MiniResult, RequestKind, RequestStatus, Risk, Rule,
    OfferId, RuleDecision, RuleOrigin, Scope, ScopeKind, SideEffect, Stain, AUTO_GRANTED,
};
use mini_store::{ActionApprovalScope, CallPlace};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

pub const REQUEST_TTL_MS: i64 = 10 * 60 * 1000;
pub const UI_TIMEOUT: Duration = Duration::from_secs(30);

/// How long an action that a view answers waits for a window to be there at all: one that is just opening, or whose connection
/// dropped for a moment.
const WINDOW_WAIT: Duration = Duration::from_secs(3);

/// How long an open view may take over an action: what the action itself says it can need (`timeoutMs`, as for a worker), and
/// [`UI_TIMEOUT`] for the rest. A wait for a page that was given two minutes was cut off after half of one.
fn ui_timeout(declared_ms: Option<u64>) -> Duration {
    Duration::from_millis(declared_ms.unwrap_or(0).min(600_000)).max(UI_TIMEOUT)
}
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
pub use mini_contract::glob_match;

/// Input keys that say where an action or capability call reaches, in priority order.
pub const WHERE_KEYS: [&str; 6] = ["url", "href", "path", "cwd", "domain", "host"];

/// The host a browser or `net.fetch` goes to for this address: a `\` ends the name like a `/`, `https:shop.example` has one too, and
/// `%62` and a dot at the end are read away. `None` when nobody could open it. A name in another script stays as it was written.
pub(crate) fn real_host(raw: &str, written: &str) -> Option<String> {
    let raw = raw.trim();
    let read = |address: &str| reqwest::Url::parse(address).ok().and_then(|u| u.host_str().map(|h| h.trim_end_matches('.').to_ascii_lowercase())).filter(|h| !h.is_empty());
    // Only at the start: an address without one can hold another address in its query.
    let has_scheme = raw.split_once("://").is_some_and(|(s, _)| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')));
    let host = read(raw).or_else(|| if has_scheme || raw.starts_with('/') { None } else { read(&format!("https://{raw}")) })?;
    let same = !written.is_ascii() && read(&format!("https://{written}/")).as_ref() == Some(&host);
    Some(if same { written.to_string() } else { host })
}

fn where_value(key: &str, raw: &str) -> Option<String> {
    if key == "url" || key == "href" {
        let rest = raw.split_once("://").map(|(_, r)| r).unwrap_or(raw);
        let host = rest.split(['/', '?', '#']).next().unwrap_or("");
        let host = host.rsplit_once('@').map(|(_, h)| h).unwrap_or(host);
        let host = host.split(':').next().unwrap_or(host).to_ascii_lowercase();
        return real_host(raw, &host).or(Some(host)).filter(|h| !h.is_empty());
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
    where_given_for_action(def, input).map(|(k, v, _)| (k, v))
}

/// The same, and the input as it was given: an address with its scheme and port.
fn where_given_for_action<'a>(def: &ActionDef, input: &'a Value) -> Option<(&'static str, String, &'a str)> {
    let props = declared_properties(def)?;
    for k in WHERE_KEYS {
        if !props.contains_key(k) {
            continue;
        }
        if let Some((v, given)) = input.get(k).and_then(|v| v.as_str()).and_then(|u| Some((where_value(k, u)?, u))) {
            return Some((k, v, given));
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

/// Input keys that name one recipient of a call, in priority order (a bound task yes, TRUST-HOST.md).
const RECIPIENT_KEYS: [&str; 3] = ["to", "recipient", "email"];

/// Commands the sandbox holds in: the workspace folder only, no internet, refused where this computer can't enforce it
/// (docs/dev/COMMAND_SANDBOX.md).
pub const HELD_IN_COMMAND: &str = "platform.command.run.v1";
pub const PLATFORM_APP: &str = "dev.mini.platform";

/// The whole command a call runs, with its arguments and its folder: what a task yes for a command is bound to, so a yes to
/// `npm test` covers `npm test` there and no other command. `None` when the call names no folder, unless it is held in: then
/// it is the workspace's own.
fn command_bind(def: &ActionDef, input: &Value) -> Option<String> {
    let props = declared_properties(def)?;
    let key = ["command", "cmd"].into_iter().find(|k| props.contains_key(*k))?;
    let command = input[key].as_str().map(str::trim).filter(|c| !c.is_empty())?;
    let line = trust_model::command_line(command, &input["args"]);
    match input["cwd"].as_str().map(str::trim).filter(|c| !c.is_empty()) {
        Some(cwd) => Some(format!("{line} in {cwd}")),
        None => (def.id == HELD_IN_COMMAND).then_some(line),
    }
}

/// Is this call one a person may allow again for the same task: a command that only looks (`ls`, `git status`) or is the
/// project's own test, check or build, held in to the workspace folder, on a computer where the sandbox's own check has shown
/// that it holds? Everything else about it stays as it was: it is asked about, in every mode, and the yes covers that one
/// command. `platform.command.online.v1` and `.outside.v1` are other actions and never this.
async fn held_in_check(state: &HostState, app_id: &str, def: &ActionDef, input: &Value) -> bool {
    if def.id != HELD_IN_COMMAND || app_id != PLATFORM_APP {
        return false;
    }
    let line = input["command"].as_str().map(|c| trust_model::command_line(c, &input["args"]));
    if trust_model::command_risk(line.as_deref()) == Risk::High {
        return false;
    }
    let profile = state.profile.clone();
    tokio::task::spawn_blocking(move || mini_caps::holds_commands_in(&profile)).await.unwrap_or(false)
}

/// The place a call reaches, for binding a task yes to it (`detail.bind`): for a command the command itself, else its site (the lower-case host), else its
/// declared `path` or `cwd` as given, else its one recipient (a declared `to`, `recipient` or `email` that is a single
/// address, lower-cased). Only from keys the action's schema declares. More than one recipient, or none, binds nothing.
pub fn bind_for_action(def: &ActionDef, input: &Value) -> Option<(&'static str, String)> {
    if let Some(site) = site_for_action(def, input) {
        return Some(("site", site));
    }
    if declared_properties(def).is_some_and(|p| p.contains_key("command") || p.contains_key("cmd")) {
        return command_bind(def, input).map(|c| ("command", c));
    }
    if let Some((k, v)) = where_key_for_action(def, input) {
        if matches!(k, "path" | "cwd") && !v.is_empty() {
            return Some(("path", v));
        }
    }
    let props = declared_properties(def)?;
    let key = RECIPIENT_KEYS.into_iter().find(|k| props.contains_key(*k) && !input.get(*k).is_none_or(Value::is_null))?;
    let one = match &input[key] {
        Value::String(s) => Some(s.as_str()),
        Value::Array(list) if list.len() == 1 => list[0].as_str(),
        _ => None,
    }?;
    let one = one.trim();
    // One address: no list separators inside a single string either.
    if one.is_empty() || one.contains([',', ';', ' ']) {
        return None;
    }
    Some(("recipient", one.to_ascii_lowercase()))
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
                || (t.len() > rule_where.len()
                    && t.ends_with(rule_where)
                    && t.as_bytes()[t.len() - rule_where.len() - 1] == b'.')
        }
    }
}

/// The same place as it is reached: a path without `.`, `..` and doubled separators, a site in small letters and without a dot at its end.
fn plain_place(place: &str) -> String {
    if !place.contains(['/', '\\']) {
        return place.trim_end_matches('.').to_ascii_lowercase();
    }
    let mut out: Vec<&str> = Vec::new();
    for part in place.split('/').filter(|p| !p.is_empty() && *p != ".") {
        match (part, out.last()) {
            ("..", Some(last)) if *last != ".." => {
                out.pop();
            }
            ("..", None) if place.starts_with('/') => {}
            _ => out.push(part),
        }
    }
    format!("{}{}", if place.starts_with('/') { "/" } else { "" }, out.join("/"))
}

/// Does the rule's place hold for this call? A rule that asks or blocks also holds when the call spells the same place another way
/// (`/a/x/../b` for `/a/b`, `Shop.Example.` for `shop.example`). One that allows does not: it only covers what it plainly says.
fn rule_reaches(rule: &Rule, target: Option<&str>) -> bool {
    where_matches(&rule.r#where, target) || (rule.decision != RuleDecision::Allow && target.is_some_and(|t| where_matches(&rule.r#where, Some(&plain_place(t)))))
}

/// Every recipient is the place `w` itself or an address at exactly that domain (case-insensitive). No recipients: no.
fn recipients_within(w: &str, recipients: &[String]) -> bool {
    if recipients.is_empty() || w.is_empty() || w == "*" {
        return false;
    }
    let w = w.trim().to_ascii_lowercase();
    if w.is_empty() || w == "*" || w.contains(['*', '?', '/']) {
        return false;
    }
    recipients.iter().all(|r| *r == w || r.rsplit_once('@').is_some_and(|(_, d)| d == w))
}

/// Every recipient a call names, from its declared `to`, `recipient` or `email` input (a string, or a list of strings; a
/// string with `,` or `;` names several), lower-cased.
pub fn recipients_for_action(def: &ActionDef, input: &Value) -> Vec<String> {
    let Some(props) = declared_properties(def) else { return Vec::new() };
    let mut out = Vec::new();
    for key in RECIPIENT_KEYS.into_iter().filter(|k| props.contains_key(*k)) {
        let mut push = |s: &str| {
            for one in s.split([',', ';']).map(str::trim).filter(|x| !x.is_empty()) {
                out.push(one.to_ascii_lowercase());
            }
        };
        match &input[key] {
            Value::String(s) => push(s),
            Value::Array(list) => list.iter().filter_map(Value::as_str).for_each(&mut push),
            _ => {}
        }
    }
    out
}

/// What the dispatcher knows about one call beyond its action and place, for rules made in the ledger: its recipients, and
/// the money it states through `card.cost.money` (TRUST-HOST.md Part 2).
#[derive(Debug, Default, Clone)]
pub struct CallFacts {
    pub recipients: Vec<String>,
    pub money: Option<crate::card::Money>,
}

/// A rule's constraints hold for a call: a pay line's `amountMax` covers a call only when the call states its amount and
/// currency, the currency is the cap's and the amount (with any declared fee) is at most the cap.
pub fn constraints_hold(rule: &Rule, facts: &CallFacts) -> bool {
    let Some(cap) = rule.constraints.as_ref().and_then(|c| c.amount_max.as_ref()) else { return true };
    facts.money.as_ref().is_some_and(|m| m.currency.eq_ignore_ascii_case(&cap.currency) && m.amount + m.fee.unwrap_or(0.0) <= cap.value + 1e-9)
}

/// A person's "allow" bound to a folder covers that folder and what is inside it, by whole segments, and never a path that
/// climbs out with `..` (`/a/b` does not cover `/a/bc`). Ask and deny rules keep their wider match, so this only tightens.
fn allow_path_within(rule: &Rule, target: Option<&str>) -> bool {
    let w = rule.r#where.as_str();
    if rule.decision != RuleDecision::Allow || !w.starts_with('/') || w.contains(['*', '?']) {
        return true;
    }
    target.is_some_and(|t| mini_store::path_within(w, t))
}

fn rule_scope_applies(rule: &Rule, ctx: &Context) -> bool {
    if let Some(org) = rule.source.strip_prefix("org:") {
        if ctx.org.as_deref() != Some(org) {
            return false;
        }
    }
    match &rule.scope {
        None => true,
        Some(s) => apps::scope_in_context(s, ctx),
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
    // A line for one external agent (a guest's pane scope) needs the caller to be that agent; these callers do not say who
    // calls, so it never counts here (it only tightens).
    matching_rule_for(rules, actor_kinds, id, target, &[], ctx, |r| crate::guest::rule_agent(r).is_none() && keep(r))
}

/// `matching_rule_among`, where a call with no "where" of its own but with recipients matches a rule bound to a place when
/// every recipient is that address or at that domain (a ledger-made send line, TRUST-HOST.md Part 2).
fn matching_rule_for<'a>(
    rules: &'a [Rule],
    actor_kinds: &[&str],
    id: &str,
    target: Option<&str>,
    recipients: &[String],
    ctx: &Context,
    keep: impl Fn(&Rule) -> bool,
) -> Option<&'a Rule> {
    rules
        .iter()
        .filter(|r| keep(r))
        .filter(|r| actor_kinds.contains(&r.actor_kind.as_str()))
        .filter(|r| glob_match(&r.action_pattern, id))
        .filter(|r| rule_reaches(r, target) || (target.is_none() && recipients_within(&r.r#where, recipients)))
        .filter(|r| allow_path_within(r, target))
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

/// Pre-indexed live rules cache. See [`live_rules`].
pub(crate) fn live_rule_index(state: &HostState) -> MiniResult<Arc<crate::rule_index::RuleIndex>> {
    let rev = state.store.rules_revision();
    if let Ok(g) = state.caches.rules.read() {
        if let Some((r, ref idx, exp)) = *g {
            if r == rev && exp.is_none_or(|e| now_ms() < e) {
                return Ok(idx.clone());
            }
        }
    }
    let now = now_ms();
    let mut rules = state.store.rule_list()?;
    let (dead, live): (Vec<Rule>, Vec<Rule>) = rules.drain(..).partition(|r| r.expires_at.is_some_and(|at| at <= now));
    rules = live;
    let earliest_exp = rules.iter().filter_map(|r| r.expires_at).min();
    if !dead.is_empty() {
        for rule in &dead {
            // Earned leash (TRUST-SPEC.md 6.12): a line widened by the person goes back to asking every time when its end
            // comes; it is not deleted, which in Full mode would let the action run unasked.
            match crate::leash::expire_widened(state, rule, now)? {
                Some(back) => rules.push(back),
                // A plain allow line ends; an ask line of the person's keeps asking (its end cleared).
                None => {
                    if let Some(kept) = trust::end_rule(state, rule, now)? {
                        rules.push(kept);
                    }
                }
            }
        }
        state.emit(Event::new("trust.changed", json!({ "ended": dead.iter().map(|r| format!("rule:{}", r.id)).collect::<Vec<_>>() })));
    }
    let rev_after = state.store.rules_revision();
    let idx = Arc::new(crate::rule_index::RuleIndex::build(rules));
    if let Ok(mut g) = state.caches.rules.write() {
        *g = Some((rev_after, idx.clone(), earliest_exp));
    }
    Ok(idx)
}

/// The rules that apply now. A rule whose end (`expiresAt`) has passed is taken out here: it leaves a tombstone
/// (kv `core:trust-ended/rule:<id>`, kept 30 days), an activity row `trust.expired` and a `trust.changed` event, never a
/// silent delete. The list is cached until the rules change or the earliest end comes.
pub fn live_rules(state: &HostState) -> MiniResult<Arc<Vec<Rule>>> {
    Ok(live_rule_index(state)?.rules.clone())
}

/// Indexed equivalent of [`matching_rule_for`], breaking ties on `(rank, original_index)` identically to `max_by_key`.
fn matching_rule_indexed<'a>(
    index: &'a crate::rule_index::RuleIndex,
    bucket: &str,
    id: &str,
    target: Option<&str>,
    recipients: &[String],
    ctx: &Context,
    keep: impl Fn(&Rule) -> bool,
) -> Option<&'a Rule> {
    let mut best: Option<(((u8, usize, u8), usize), &'a Rule)> = None;
    index.for_each_matching_actor(bucket, id, |i, r, rank| {
        if !keep(r)
            || !(rule_reaches(r, target) || (target.is_none() && recipients_within(&r.r#where, recipients)))
            || !allow_path_within(r, target)
            || !rule_scope_applies(r, ctx)
        {
            return;
        }
        let key = (rank, i);
        if best.is_none_or(|(b, _)| key > b) {
            best = Some((key, r));
        }
    });
    best.map(|(_, r)| r)
}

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
    evaluate_detailed(state, actor, id, side, target, ctx, mode_cap).map(|(v, _)| v)
}

/// [`evaluate_with_mode`], also naming the rule that allowed an agent's or external agent's call, when a rule did
/// (`approvedBy: "rule:<id>"`, TRUST-HOST.md).
pub fn evaluate_detailed(
    state: &HostState,
    actor: &Actor,
    id: &str,
    side: SideEffect,
    target: Option<&str>,
    ctx: &Context,
    mode_cap: Option<&str>,
) -> MiniResult<(Verdict, Option<String>)> {
    evaluate_call(state, actor, id, side, target, ctx, mode_cap, &CallFacts::default())
}

/// [`evaluate_detailed`] for a call whose recipients and stated money are known (`facts`): a rule bound to a place also
/// matches a call whose every recipient is at that place, and an allow rule with constraints (a capped pay line) covers
/// only a call they hold for. A capped line that does not hold never lets the call run on another rule or the mode: it asks.
#[allow(clippy::too_many_arguments)]
pub fn evaluate_call(
    state: &HostState,
    actor: &Actor,
    id: &str,
    side: SideEffect,
    target: Option<&str>,
    ctx: &Context,
    mode_cap: Option<&str>,
    facts: &CallFacts,
) -> MiniResult<(Verdict, Option<String>)> {
    let index = live_rule_index(state)?;
    let denied = |r: &Rule| {
        MiniError::new(
            ErrorCode::DeniedByRule,
            if r.source.starts_with("org:") {
                format!("Your organisation's policy blocks {id}.")
            } else {
                format!("A rule blocks {id}.")
            },
        )
        .with_detail(json!({ "rule": r.id }))
    };
    match actor {
        Actor::User | Actor::System => {
            // Fast path: when no live rule denies `user`, skip rule scanning completely.
            if !index.has_user_deny {
                return Ok((Verdict::Allow, None));
            }
            // People are not asked for their own actions; explicit deny rules still apply.
            match matching_rule_indexed(&index, "user", id, target, &[], ctx, |r| crate::guest::rule_agent(r).is_none()) {
                Some(r) if r.decision == RuleDecision::Deny => Ok((Verdict::Deny(denied(r)), None)),
                _ => Ok((Verdict::Allow, None)),
            }
        }
        Actor::App { .. } => {
            if !index.has_app_rules {
                return Ok((Verdict::Allow, None));
            }
            match matching_rule_indexed(&index, "app", id, target, &[], ctx, |r| crate::guest::rule_agent(r).is_none()) {
                Some(r) => Ok((
                    match r.decision {
                        RuleDecision::Allow => Verdict::Allow,
                        RuleDecision::Ask => Verdict::Ask,
                        RuleDecision::Deny => Verdict::Deny(denied(r)),
                    },
                    None,
                )),
                None => Ok((Verdict::Allow, None)),
            }
        }
        Actor::Agent { .. } | Actor::External { .. } => {
            let kind = actor.kind_str();
            let eff = ctx.org.is_some().then(|| crate::policy::effective_arc(state, ctx));
            // A person's own "allow" rule cannot lift the organisation's ceiling: with Full switched off the action falls
            // through to the mode check below (ask, or deny in Read). The organisation's own rules still decide.
            let capped = eff
                .as_deref()
                .is_some_and(|e| side != SideEffect::None && crate::policy::limit_mode(e, "full") != "full");
            // Single-pass actor-partitioned evaluation: computes both the best held rule and whether any fitting rule missed its cap/pane.
            let mut best_held: Option<(((u8, usize, u8), usize), &Rule)> = None;
            let mut cap_missed = false;
            index.for_each_matching_actor(kind, id, |i, r, rank| {
                if set_aside_by_ceiling(capped, r)
                    || !crate::guest::agent_fits(r, actor)
                    || !(rule_reaches(r, target) || (target.is_none() && recipients_within(&r.r#where, &facts.recipients)))
                    || !allow_path_within(r, target)
                    || !rule_scope_applies(r, ctx)
                {
                    return;
                }
                let held = r.decision != RuleDecision::Allow || (constraints_hold(r, facts) && crate::guest::pane_covers(r, id, side));
                if held {
                    let key = (rank, i);
                    if best_held.is_none_or(|(b, _)| key > b) {
                        best_held = Some((key, r));
                    }
                } else {
                    cap_missed = true;
                }
            });
            if let Some((_, r)) = best_held {
                return Ok(match r.decision {
                    RuleDecision::Allow if cap_missed => (Verdict::Ask, None),
                    RuleDecision::Allow => (Verdict::Allow, Some(r.id.clone())),
                    RuleDecision::Ask => (Verdict::Ask, None),
                    RuleDecision::Deny => (Verdict::Deny(denied(r)), None),
                });
            }
            let mut mode = state.agent_mode();
            if let Some(m) = mode_cap.filter(|m| matches!(*m, "read" | "ask" | "full")) {
                if mode_rank(m) < mode_rank(&mode) {
                    mode = m.to_string();
                }
            }
            // The organization's ceiling (agent.allowAsk/allowFull/allowRead/fullModeForGuests).
            if let Some(e) = eff.as_deref() {
                mode = crate::policy::limit_mode(e, &mode);
            }
            let verdict = match (mode.as_str(), side) {
                (_, SideEffect::None) => Verdict::Allow,
                ("read", _) => Verdict::Deny(MiniError::new(
                    ErrorCode::DeniedByRule,
                    format!("Agents are in read-only mode, so {id} was not run."),
                )),
                ("full", SideEffect::Local) if !types_into_a_shell(id) => Verdict::Allow,
                _ => Verdict::Ask,
            };
            let verdict = if cap_missed && matches!(verdict, Verdict::Allow) { Verdict::Ask } else { verdict };
            Ok((verdict, None))
        }
    }
}

/// Why a rule of the person's or the organisation's keeps every app from this capability call (`cap:<capability>.<op>` for `any`), or
/// `None`. A grant is no answer to it. Rules for the agent alone are read where the agent runs its own app.
pub(crate) fn capability_denied(state: &HostState, app_id: &str, id: &str, side: SideEffect, target: Option<&str>, ctx: &Context) -> MiniResult<Option<MiniError>> {
    let index = live_rule_index(state)?;
    if !index.has_app_rules {
        return Ok(None);
    }
    // `*` and the like speak of actions: an app still keeps its own things then.
    let rule = matching_rule_indexed(&index, "app", id, target, &[], ctx, |r| r.action_pattern.starts_with("cap:") && crate::guest::rule_agent(r).is_none());
    if !rule.is_some_and(|r| r.decision == RuleDecision::Deny) {
        return Ok(None);
    }
    Ok(match evaluate(state, &Actor::App { app_id: app_id.into() }, id, side, target, ctx)? {
        Verdict::Deny(e) => Some(e),
        _ => None,
    })
}

/// Keys typed into a shell can run any command, or say yes to a question in it, so an agent asks for it as it does for
/// `terminal.run.v1`, in Full too. For the person's own hand it stays a local change: no confirm step, and a dry run in the pane.
pub(crate) fn types_into_a_shell(id: &str) -> bool {
    id == "terminal.input.v1"
}

/// The person's own ask line that makes an agent's or external agent's call ask, when one does (earned leash, TRUST-SPEC.md
/// 6.12): the same choice [`evaluate_call`] makes, kept only when it is a local `ask` rule for the agent or external agents.
pub(crate) fn asking_line(state: &HostState, actor: &Actor, id: &str, side: SideEffect, target: Option<&str>, ctx: &Context, facts: &CallFacts) -> Option<Rule> {
    if !matches!(actor, Actor::Agent { .. } | Actor::External { .. }) {
        return None;
    }
    let index = live_rule_index(state).ok()?;
    let capped = ctx.org.is_some()
        && side != SideEffect::None
        && crate::policy::limit_mode(&crate::policy::effective_arc(state, ctx), "full") != "full";
    let held = |r: &Rule| r.decision != RuleDecision::Allow || (constraints_hold(r, facts) && crate::guest::pane_covers(r, id, side));
    let r = matching_rule_indexed(&index, actor.kind_str(), id, target, &facts.recipients, ctx, |r| {
        !set_aside_by_ceiling(capped, r) && crate::guest::agent_fits(r, actor) && held(r)
    })?;
    (r.decision == RuleDecision::Ask && r.source == "local" && matches!(r.actor_kind.as_str(), "agent" | "external")).then(|| r.clone())
}

// ---------------------------------------------------------------- requests

pub fn create_request(state: &HostState, req: ApprovalRequest) -> MiniResult<ApprovalRequest> {
    create_request_bound(state, req, None)
}

/// Create a request bound to the hash of the input the person is shown (see [`input_hash`]).
pub fn create_request_bound(state: &HostState, mut req: ApprovalRequest, input_hash: Option<&str>) -> MiniResult<ApprovalRequest> {
    // Capability, credential, install, update and connect requests get a card where the host can state the cells (spec
    // step 2); an action call's card was built with its action definition before it got here.
    let mcp_consent = req.kind == RequestKind::Capability && req.capability.as_deref() == Some("mcp");
    if matches!(req.kind, RequestKind::Capability | RequestKind::Credential | RequestKind::Install | RequestKind::Update | RequestKind::AgentConnect)
        && !mcp_consent
        && req.detail.get("card").is_none()
    {
        let asker = app_words::asker(state, &req.actor);
        crate::card::attach(&mut req, &crate::card::CardInputs { asker: Some(&asker), ..Default::default() });
    }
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
        close_agent_connect(state, &r);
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
        close_agent_connect(state, &r);
        state.emit(Event::new("request.decided", json!({ "request": r })));
        let _ = state.decided.send(r.id.clone());
    }
}

/// Withdraws a request when its asker goes away, answered or not (see [`withdraw_request`]).
/// [`WithdrawOnDrop::keep`] lets a wait that ended on its own leave the request as it is.
pub(crate) struct WithdrawOnDrop {
    state: S,
    id: String,
}

impl WithdrawOnDrop {
    /// Withdraw request `id` when this guard is dropped, unless it was answered first.
    pub(crate) fn new(state: &S, id: &str) -> Self {
        Self { state: state.clone(), id: id.into() }
    }

    /// The asker finished waiting without going away: leave the request open for a later answer.
    fn keep(mut self) {
        self.id.clear();
    }
}

impl Drop for WithdrawOnDrop {
    fn drop(&mut self) {
        if !self.id.is_empty() {
            withdraw_request(&self.state, &self.id);
        }
    }
}

/// Ask the person whether the local agent `agent` may make one of its own tool calls, and wait for the
/// answer. The agent runs the tool with its own access, outside Mini, so there is no action or
/// permission to name. The request carries a card Mini builds from the call (spec 8): its cells come
/// from the structured call where the harness sent one, and from the agent's words, marked as such,
/// where it did not. "Allow for this conversation" stores no rule here: the agent keeps it, and Mini
/// records it as a harness line that lasts as long as the agent's process (TRUST-HOST.md Part 3).
/// If the turn is dropped while this waits, the request is withdrawn.
pub(crate) async fn agent_permission(state: &S, asker: &Actor, agent: &str, ask: PermissionAsk) -> Permission {
    let summary = if ask.title.is_empty() {
        format!("{agent} wants to use one of its own tools")
    } else {
        format!("{agent} wants to use its own tool: {}", ask.title)
    };
    let (app_id, task) = match asker {
        Actor::Agent { run_id, app_id } => (Some(app_id.as_str()), Some(run_id.as_str())),
        Actor::App { app_id } => (Some(app_id.as_str()), None),
        _ => (None, None),
    };
    let harness = ask.process.and_then(|p| state.acp_sessions.harness().who(p));
    let call = crate::card::HarnessCall {
        agent,
        harness: harness.as_ref().map(|(h, _)| *h),
        title: &ask.title,
        agent_kind: &ask.kind,
        tool: ask.tool.as_deref(),
        input: ask.input.as_ref(),
        cwd: ask.cwd.as_deref(),
        lasting: ask.lasting.is_some(),
    };
    let mut detail = json!({
        "agent": agent,
        "tool": ask.kind,
        "agentOffers": ask.offered,
        "about": "The agent runs this with its own access, outside Mini. A lasting choice is kept by the agent, not by Mini, until Mini ends the agent.",
    });
    if let Some(h) = &harness {
        detail["harness"] = json!(h.0);
    }
    if let Some(tool) = &ask.tool {
        detail["harnessTool"] = json!(tool);
    }
    let mut request = new_request(RequestKind::Action, asker, app_id, None, None, summary, detail, Risk::Medium, task);
    let card = crate::card::harness(&request, &call);
    request.risk = card.risk;
    let (kind, risk) = (card.kind, card.risk);
    let where_ = card.offers.iter().find_map(|o| o.bound.clone()).filter(|b| b != "this conversation");
    if let Ok(v) = serde_json::to_value(&card) {
        request.detail["cardKind"] = json!(kind);
        if let Some(w) = &where_ {
            request.detail["where"] = json!(w);
        }
        // The command the card shows, so the host's own risk of the request agrees with the card's (TRUST-HOST.md).
        if let Some(command) = ask.input.as_ref().and_then(|i| i["command"].as_str()).filter(|_| kind == ActionKind::Run) {
            request.detail["input"] = json!({ "command": command });
        }
        request.detail["card"] = v;
    }
    let Ok(request) = create_request(state, request) else { return Permission::Unanswered };
    let _withdraw = WithdrawOnDrop { state: state.clone(), id: request.id.clone() };
    let Ok(decided) = wait_request(state, &request.id, MAX_WAIT_MS).await else { return Permission::Unanswered };
    let answer = match (decided.status, decided.decision) {
        (RequestStatus::Denied, _) => Permission::Refused,
        (RequestStatus::Allowed, Some(Decision::AllowOnce)) => Permission::Once,
        (RequestStatus::Allowed, Some(Decision::AllowTask | Decision::AllowTaskSite | Decision::AllowTaskWhere | Decision::AllowAlways)) => Permission::Lasting,
        _ => Permission::Unanswered,
    };
    // The agent keeps a lasting choice only when it offered one; Mini shows it while the agent's process runs.
    if let (Permission::Lasting, Some(covers), Some(process)) = (answer, ask.lasting, ask.process) {
        let grant = crate::harness::Grant {
            kind,
            action: covers,
            r#where: where_.unwrap_or_else(|| "*".into()),
            risk,
            request_id: decided.id.clone(),
            via: decided.detail["decidedVia"].as_str().map(String::from),
        };
        if let Some(line) = state.acp_sessions.harness().record(process, grant) {
            state.log(
                &Actor::User,
                decided.app_id.as_deref(),
                "trust.created",
                None,
                format!("Allowed for this conversation: {}", decided.summary),
                "ok",
                json!({ "line": format!("harness:{}", line.id), "createdFrom": { "requestId": decided.id, "via": line.grant.via } }),
                None,
                None,
            );
        }
    }
    answer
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
/// record shows where it was decided. Absent means the main window. None of them can make a task or lasting yes (spec 5.11,
/// safety rule 7), and the Dashboard, which shows only a title, cannot allow at medium or high risk: see [`check_surface`].
/// `channel` is a chat app the person paired (a reply in Telegram, say): a remote, never a key, so it has the Dashboard's rule.
/// `cli` is the command line run by the person (`mini approve`, `mini deny`): see [`CLI_SURFACE`].
pub const DECIDE_SURFACES: &[&str] = &["menubar", "island", "phone", "lock", "dashboard", "channel", CLI_SURFACE];

/// The command line as a deciding surface. It is never named in a request body: the host sets it for a decision that arrives on
/// the CLI token with no agent named (`Caller::need_decider`). The CLI token is in `runtime.json`, which any program run by the
/// person can read, so a yes from here is held to what that token could already do by calling the action as the person: let an
/// action another actor asked for run once. It cannot allow what the command line is itself asked about (a backup, an export,
/// private content handed outside Mini: `release.rs`), nor a credential, a capability, an install, an update, an agent's
/// connection or a question. Those stay in Mini's window, which is the proof that the person was there. It can always say no.
pub const CLI_SURFACE: &str = "cli";

/// What a decision from `via` (one of [`DECIDE_SURFACES`]) may be: Allow once, Don't allow or an answer, never a yes for a task
/// or a lasting one, because these surfaces cannot show the four cells whole or are not the Mac's main window (safety rule 7).
/// The Dashboard shows only the title and the risk, and a chat channel only a line of text, so they may allow only at low risk.
/// The command line allows less still ([`CLI_SURFACE`]).
fn check_surface(r: &ApprovalRequest, decision: Decision, via: &str) -> MiniResult<()> {
    if matches!(decision, Decision::AllowTask | Decision::AllowTaskSite | Decision::AllowTaskWhere | Decision::AllowAlways) {
        return Err(trust_refusal("From here this can be allowed once or not at all. A longer yes is made in Mini's main window.", "once_only_here"));
    }
    // What the person decides on (the servers, the names) shows whole only in Mini's own window.
    // So does what is private in a call and who would see it.
    let private = r.detail.get("private").is_some_and(|v| !v.is_null());
    if (crate::ask_every::once_only(r) || private) && decision != Decision::Deny {
        return Err(trust_refusal("Open this in Mini to see what it does before you allow it.", "needs_full_card"));
    }
    if via == CLI_SURFACE && decision != Decision::Deny {
        let own = matches!(r.actor, Actor::User | Actor::System);
        let sealed = r.detail.get("sealed").and_then(Value::as_bool).unwrap_or(false);
        if r.kind != RequestKind::Action || own || sealed {
            return Err(MiniError::forbidden("Decide this in Mini. From the command line you can allow once an action another program asked for, or say no.")
                .with_detail(json!({ "reason": "needs_main_window" })));
        }
    }
    let risk = crate::card::of(r).map_or(r.risk, |c| c.risk.max(r.risk));
    if matches!(via, "dashboard" | "channel") && decision == Decision::AllowOnce && risk > Risk::Low {
        return Err(trust_refusal("Open this in Mini to see what it does before you allow it.", "needs_full_card"));
    }
    Ok(())
}

/// `decide_full`, also recording which surface the person decided on (one of `DECIDE_SURFACES`).
#[allow(clippy::too_many_arguments)]
pub fn decide_from(state: &HostState, id: &str, decision: Decision, limits: Option<Value>, note: Option<String>, answer: Option<Value>, by: &str, via: Option<&str>) -> MiniResult<ApprovalRequest> {
    decide_from_seen(state, id, decision, limits, note, answer, by, via, None)
}

/// [`decide_from`], told how many Stain swaps the deciding surface showed (`seen_swaps`). A swap rewrites a waiting send
/// (`trust::swap_on_request`), so a yes is taken only from a surface that showed the send as it is now: when the request has
/// been swapped, an allow must carry the same count, or it is refused with `conflict`, `reason: "changed"`, and nothing is
/// decided; so is an allow that carries a count when the person has since undone the swaps (`trust::unswap_on_request`). A
/// surface that does not say (the island, the menu bar, the phone, an admin) can still say no.
#[allow(clippy::too_many_arguments)]
pub fn decide_from_seen(state: &HostState, id: &str, decision: Decision, limits: Option<Value>, note: Option<String>, answer: Option<Value>, by: &str, via: Option<&str>, seen_swaps: Option<u64>) -> MiniResult<ApprovalRequest> {
    if let Some(v) = via {
        if !DECIDE_SURFACES.contains(&v) {
            return Err(MiniError::invalid("`via` is menubar, island, phone, lock, dashboard or channel.").with_detail(json!({ "reason": "unknown_surface" })));
        }
    }
    let mut r = get_request(state, id)?;
    if r.status != RequestStatus::Pending {
        return Err(MiniError::new(ErrorCode::Conflict, format!("This request is already {:?}.", r.status).to_lowercase()));
    }
    if r.routed_to != by {
        let message = if by == "user" { "An admin of your organisation decides this request." } else { "This request is assigned to a different approver." };
        return Err(MiniError::forbidden(message).with_detail(json!({ "routedTo": r.routed_to })));
    }
    // A surface that says it showed swaps must show the count the request has now: one that showed a swap the person then
    // undid (`trust::unswap_on_request`) showed a send that is no longer the one asked about.
    let swaps = r.detail.get("stainSwaps").and_then(Value::as_u64).unwrap_or(0);
    if (swaps > 0 || seen_swaps.is_some_and(|n| n > 0)) && decision != Decision::Deny && seen_swaps.unwrap_or(0) != swaps {
        return Err(MiniError::new(ErrorCode::Conflict, "This send changed since you saw it. Look at it again before you allow it.").with_detail(json!({ "reason": "changed" })));
    }
    let is_question = r.kind == RequestKind::Question;
    if is_question && !matches!(decision, Decision::Answer | Decision::Deny) {
        return Err(MiniError::invalid("A question is answered or cancelled, not allowed.").with_detail(json!({ "reason": "question_needs_answer" })));
    }
    if !is_question && decision == Decision::Answer {
        return Err(MiniError::invalid("Only a question can be answered.").with_detail(json!({ "reason": "not_a_question" })));
    }
    if let Some(v) = via {
        check_surface(&r, decision, v)?;
    }
    if decision == Decision::AllowTaskSite {
        let site = r.detail["where"].as_str().filter(|s| !s.is_empty());
        if r.kind != RequestKind::Action || r.task.is_none() || r.detail["whereKind"].as_str() != Some("site") || site.is_none() {
            return Err(MiniError::invalid("Allow on this site only applies to an action in a task that reaches a site.").with_detail(json!({ "reason": "not_a_site_request" })));
        }
    }
    crate::access::check_decision(&r, decision, by)?;
    let now = now_ms();
    let lasting = check_trust_limits(&r, decision, limits.as_ref(), by)?;
    let stored_answer = if decision == Decision::Answer { Some(validate_answer(&r, answer)?) } else { None };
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
    // limits = {expiresInMs?, where?: "site"|"any", whereValue?}; ignored for deny. An Always yes was checked and its end
    // and place worked out by `check_trust_limits` above.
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
    if decision == Decision::AllowTask && r.task.is_none() && !is_harness_ask(&r) {
        // No task to cover: behave like allow_once. (A harness's "Allow for this conversation" covers its conversation.)
        r.decision = Some(Decision::AllowOnce);
    }
    if !state.store.request_finish(&r)? {
        let current = get_request(state, id)?;
        return Err(MiniError::new(ErrorCode::Conflict, format!("This request is already {:?}.", current.status).to_lowercase()));
    }

    // Earned leash: Don't allow on a question an ask line raised ends that line's clean streak.
    if decision == Decision::Deny {
        if let Some(line) = r.detail["leash"]["line"].as_str() {
            crate::leash::note(state, line, crate::leash::LeashEvent::Denied, r.task.as_deref());
        }
    }
    // Side effects of the decision.
    let is_mcp_consent = r.kind == RequestKind::Capability && r.capability.as_deref() == Some("mcp");
    if is_mcp_consent && decision != Decision::Deny {
        if let (Some(server), Some(hash)) = (r.detail["server"].as_str(), r.detail["hash"].as_str()) {
            state.mcp.grant_for_request(state, server, hash, &r.detail);
        }
    }
    // An org admin's decision decides this one request and makes no lasting yes on the person's Mac (T7): `lasting` is
    // `None` for it, as for every decision that is not an Always yes.
    if crate::access::asked_here(&r) {
        // An app's ask for its own access (access.rs): a no is remembered, a yes is one call, and nothing lasting is written.
        crate::access::decided(state, &r)?;
    } else if let (Decision::AllowAlways, false, Some(lasting)) = (decision, is_mcp_consent, &lasting) {
        match r.kind {
            RequestKind::Action | RequestKind::Capability | RequestKind::Credential => {
                let pattern = r.action.clone().or_else(|| {
                    r.capability.as_ref().map(|c| match r.detail.get("op").and_then(|v| v.as_str()) {
                        Some(op) => format!("cap:{c}.{op}"),
                        None => format!("cap:{c}.*"),
                    })
                });
                if let (Some(pattern), true) = (pattern, r.actor.is_agentic()) {
                    // A guest's Always is a pane scope (TRUST-HOST.md Part 5): "Let {agent} edit in {pane}" covers the pane's
                    // actions for that one agent, in the project or workspace the call came from, no riskier than this call.
                    let pane = crate::guest::pane_scope_for(&r, lasting.kind);
                    let rule = Rule {
                        id: new_id("rule"),
                        actor_kind: r.actor.kind_str().into(),
                        action_pattern: pane.as_ref().map_or(pattern, |(p, _, _)| p.clone()),
                        r#where: lasting.place.clone(),
                        decision: RuleDecision::Allow,
                        scope: pane.as_ref().and_then(|(_, scope, _)| scope.clone()),
                        source: "local".into(),
                        created_at: now,
                        expires_at: lasting.ms.map(|ms| now + ms),
                        created_from: Some(RuleOrigin { request_id: Some(r.id.clone()), via: via.map(String::from) }),
                        kind: Some(lasting.kind),
                        risk: pane.as_ref().map(|_| lasting.risk),
                        constraints: pane.map(|(_, _, agent)| mini_contract::RuleConstraints { amount_max: None, agent: Some(agent) }),
                    };
                    state.store.rule_insert(&rule)?;
                    trust::created(state, &format!("rule:{}", rule.id), &rule.action_pattern, &r);
                    state.emit(Event::new("rules.changed", json!({ "rule": rule.id })));
                } else if let (Some(cap), Some(app), true) = (&r.capability, &r.app_id, is_installed(state, r.app_id.as_deref())) {
                    let grant = Grant {
                        id: new_id("gr"),
                        app_id: app.clone(),
                        capability: cap.clone(),
                        constraints: r.detail.get("constraints").cloned().unwrap_or(json!({})),
                        scope: Scope { kind: ScopeKind::User, id: None },
                        decision: RuleDecision::Allow,
                        // An explicit "always allow" from a request (not an install review).
                        granted_by: GRANTED_BY_REQUEST.into(),
                        created_at: now,
                        expires_at: lasting.ms.map(|ms| now + ms),
                    };
                    state.store.grant_insert(&grant)?;
                    trust::created(state, &format!("grant:{}", grant.id), &format!("cap:{cap}"), &r);
                }
            }
            _ => {}
        }
    }
    if matches!(r.decision, Some(Decision::AllowTask | Decision::AllowTaskSite | Decision::AllowTaskWhere)) && r.task.is_some() {
        state.emit(Event::new("trust.changed", json!({ "line": format!("req:{}", r.id) })));
    }
    // Stain: a stained call the person vouched for, or washed, and allowed once leaves a one-day record in the ledger
    // (never a yes).
    trust::vouched(state, &r, now)?;
    // Stain's own health check: the person's Allow once or Don't allow on a stained card, and whether it carried a vouch.
    crate::stain_stats::decided(state, &r, by, now);
    if r.kind == RequestKind::AgentConnect {
        if let Some(agent_id) = r.detail.get("agentId").and_then(|v| v.as_str()) {
            state.store.agent_set_status(agent_id, if decision == Decision::Deny { "denied" } else { "active" })?;
        }
    }
    state.emit(Event::new("request.decided", json!({ "request": r })));
    let ends_at = lasting.as_ref().filter(|_| decision == Decision::AllowAlways).and_then(|l| l.ms).map(|ms| now + ms);
    state.log(
        &Actor::User,
        r.app_id.as_deref(),
        "request.decided",
        r.action.as_deref().or(r.capability.as_deref()),
        format!("{}: {}", decision_label(decision, ends_at.is_some()), r.summary),
        if decision == Decision::Deny { "denied" } else { "ok" },
        json!({ "request": r.id, "decision": decision, "actor": r.actor, "by": by, "endsAt": ends_at }),
        r.task.as_deref(),
        None,
    );
    // The host's own offer of a bundled app that is new since setup: the person's yes is what installs it (apps/additions.rs).
    if r.kind == RequestKind::Install && decision != Decision::Deny {
        apps::additions::on_allowed(state, &r);
    }
    let _ = state.decided.send(r.id.clone());
    Ok(r)
}

/// A harness's own permission ask (`agent_permission`): an action request that names no action. Its lasting choice is
/// kept by the agent, not by Mini: the harness line (TRUST-HOST.md Part 3), not a rule or a task yes.
pub(crate) fn is_harness_ask(r: &ApprovalRequest) -> bool {
    r.kind == RequestKind::Action && r.action.is_none() && r.capability.is_none()
}

/// What an Always yes makes: a rule (or grant) that ends after `ms` (`None`: once the person takes it back), bound to
/// `place` (`*` or a place).
struct Lasting {
    ms: Option<i64>,
    place: String,
    kind: ActionKind,
    /// The risk the yes was given at (a guest's pane scope covers nothing riskier).
    risk: Risk,
}

fn trust_refusal(message: &str, reason: &str) -> MiniError {
    MiniError::invalid(message).with_detail(json!({ "reason": reason }))
}

/// Is `value` the request's place `where_` or a parent of it (an ancestor folder of a path, a parent domain of a host)?
/// Returns the place to bind a rule to.
fn place_or_parent(where_: &str, is_site: bool, value: &str) -> Option<String> {
    let value = value.trim();
    if value.is_empty() || value.contains(['*', '?']) {
        return None;
    }
    if is_site {
        let v = value.trim_end_matches('.').to_ascii_lowercase();
        let w = where_.to_ascii_lowercase();
        // A parent domain has a dot of its own: never a bare top-level name.
        (v == w || (v.contains('.') && w.ends_with(&format!(".{v}")))).then_some(v)
    } else {
        mini_store::path_within(value, where_).then(|| value.to_string())
    }
}

/// The Trust limits on a decision (TRUST-HOST.md "Decide"), checked before anything is decided. For an Always yes that
/// makes something lasting, returns its end and place; `None` for every other decision, and for an org admin's
/// decision, which makes nothing lasting (T7).
fn check_trust_limits(r: &ApprovalRequest, decision: Decision, limits: Option<&Value>, by: &str) -> MiniResult<Option<Lasting>> {
    let is_mcp_consent = r.kind == RequestKind::Capability && r.capability.as_deref() == Some("mcp");
    // Pressing or typing in another program (`host.desktop`): a yes covers that one call, whoever is asked and wherever.
    if crate::ask_every::once_only(r) && !matches!(decision, Decision::AllowOnce | Decision::Deny) {
        return Err(trust_refusal("This is asked every time, so it can only be allowed once.", "once_only_here"));
    }
    if crate::desktop_gate::once_only(r) && !matches!(decision, Decision::AllowOnce | Decision::Deny) {
        return Err(trust_refusal("Pressing or typing in another program can only be allowed once.", "once_only_here"));
    }
    if is_harness_ask(r) {
        // The harness keeps its own lasting choice (spec step 10): "Allow for this conversation" is the card's task offer,
        // and a lasting choice the card did not offer (high risk, or nothing the agent keeps) is refused. An ask from before
        // the host built harness cards keeps every choice it had.
        let lasting = matches!(decision, Decision::AllowTask | Decision::AllowTaskSite | Decision::AllowTaskWhere | Decision::AllowAlways);
        if lasting && crate::card::of(r).is_some_and(|c| !c.offers.iter().any(|o| o.id == OfferId::Task)) {
            return Err(trust_refusal("This can only be allowed once.", "task_yes_not_offered"));
        }
        return Ok(None);
    }
    if r.kind == RequestKind::Question || is_mcp_consent || decision == Decision::Deny {
        return Ok(None);
    }
    let kind = trust_model::kind_of(r);
    // A guest's connection (TRUST-HOST.md Part 5): Connect (`allow_once`; an older shell's `allow_always` means the same and
    // makes nothing lasting) or Don't connect. No yes for a task: nothing lasts beyond the connection itself.
    if r.kind == RequestKind::AgentConnect {
        if !matches!(decision, Decision::AllowOnce | Decision::AllowAlways) {
            return Err(trust_refusal("A connection is made once: Connect or Don't connect.", "connect_once"));
        }
        return Ok(None);
    }
    let risk = trust_model::effective_risk(r, kind);
    let limit = |k: &str| limits.map(|l| &l[k]).filter(|v| !v.is_null());
    let task_yes = matches!(decision, Decision::AllowTask | Decision::AllowTaskSite | Decision::AllowTaskWhere);
    // One own-network address, or one saved item to one server (`net_ask`): the request itself names all a lasting yes
    // covers, so it may last until the person takes it back, although sending a key is high risk.
    if crate::net_ask::asked_here(r) {
        if task_yes {
            return Err(trust_refusal("Allow this once, or always.", "task_yes_not_offered"));
        }
        let ms = limit("expiresInMs").and_then(Value::as_i64).filter(|ms| *ms > 0);
        return Ok((decision == Decision::AllowAlways && !by.starts_with("org:")).then_some(Lasting { ms, place: "*".into(), kind, risk }));
    }
    // The card's own limits (TRUST-HOST.md Part 2): a blocked card (pay with no stated amount) has only Don't allow, and a
    // stained request only Allow once and Don't allow.
    if crate::card::of(r).is_some_and(|c| c.blocked.is_some()) {
        return Err(trust_refusal("Mini won't let anything spend without a stated amount.", "blocked"));
    }
    if (task_yes || decision == Decision::AllowAlways) && r.detail.get("stain").is_some_and(|v| !v.is_null()) {
        return Err(trust_refusal("This has text from other sites, so it can only be allowed once.", "stained"));
    }
    if (task_yes || decision == Decision::AllowAlways) && r.detail.get("private").is_some_and(|v| !v.is_null()) {
        return Err(trust_refusal("This shows others something private, so it can only be allowed once.", "private"));
    }
    if task_yes {
        let bind = &r.detail["bind"];
        let bound = bind["kind"].as_str().is_some() && bind["value"].as_str().is_some_and(|v| !v.is_empty());
        if decision == Decision::AllowTaskWhere && (r.kind != RequestKind::Action || r.task.is_none() || !bound) {
            return Err(trust_refusal("Allow for this task here only applies to an action in a task whose place Mini can name.", "no_place_to_bind"));
        }
        // An `allow_task` with no task to cover is an `allow_once` (below), so these limits are for a real task yes.
        if r.task.is_some() {
            if risk == Risk::High || matches!(kind, ActionKind::Pay | ActionKind::Install) {
                return Err(trust_refusal("This can only be allowed once.", "task_yes_not_offered"));
            }
            // A command that does more than look is offered only for that one command (`offers_for`), so a caller with an
            // older card can't open every command to the task with it.
            let one_command = trust_model::held_in(r) || (kind == ActionKind::Run && risk > Risk::Low);
            if decision == Decision::AllowTask && (matches!(kind, ActionKind::Send | ActionKind::Delete | ActionKind::Share) || one_command) {
                return Err(trust_refusal("Allow this for the task only at the place it reaches.", "task_yes_needs_place"));
            }
        }
        return Ok(None);
    }
    if decision != Decision::AllowAlways || by.starts_with("org:") {
        return Ok(None);
    }
    if trust_model::held_in(r) {
        return Err(trust_refusal("A command can be allowed once, or again for this task.", "lasting_needs_ledger"));
    }
    let Some((default_ms, max_ms)) = trust_model::expiry_for(risk).filter(|_| !trust_model::lasting_needs_ledger(kind)) else {
        return Err(trust_refusal("A lasting yes for this is made in Settings, not here.", "lasting_needs_ledger"));
    };
    let ms = limit("expiresInMs").and_then(Value::as_i64).filter(|ms| *ms > 0).map_or(default_ms, |ms| ms.min(max_ms));
    let where_ = r.detail["where"].as_str().filter(|w| !w.is_empty());
    let is_site = match r.detail["whereKind"].as_str() {
        Some(k) => k == "site",
        None => where_.is_some_and(|w| !w.starts_with(['/', '~', '.']) && !w.contains(['/', '\\'])),
    };
    let place = match (limit("whereValue").and_then(Value::as_str), where_) {
        (Some(v), Some(w)) => place_or_parent(w, is_site, v)
            .ok_or_else(|| trust_refusal("The place must be where this goes, or a folder or domain that holds it.", "where_not_a_parent"))?,
        (Some(_), None) => return Err(trust_refusal("This request names no place to bind to.", "where_not_a_parent")),
        (None, Some(w)) if limit("where").and_then(Value::as_str) == Some("site") => w.to_string(),
        _ => "*".to_string(),
    };
    Ok(Some(Lasting { ms: Some(ms), place, kind, risk: crate::card::of(r).map_or(risk, |c| c.risk.max(risk)) }))
}

/// `ends`: the lasting yes has an end, as every one but a network address or a saved key has.
fn decision_label(d: Decision, ends: bool) -> &'static str {
    match d {
        Decision::AllowOnce => "Allowed once",
        Decision::AllowTask => "Allowed for this task",
        Decision::AllowTaskSite => "Allowed for this task on this site",
        Decision::AllowTaskWhere => "Allowed for this task at this place",
        Decision::AllowAlways if ends => "Allowed for a while",
        Decision::AllowAlways => "Always allowed",
        Decision::Answer => "Answered",
        Decision::Deny => "Not allowed",
    }
}

/// Canonical JSON: object keys sorted at every level, no whitespace. `null` input counts as `{}`.
pub fn canonical_json(v: &Value) -> String {
    match v {
        Value::Null => "{}".to_string(),
        other => mini_contract::canonical_json(other),
    }
}

/// Whether an input or argument of this name looks like it holds a secret: `password`, `apiToken`, `client_secret`,
/// `privateKey`. One rule for what an approval request may keep and show, for an action's input and a capability's
/// arguments alike.
pub fn secret_key(name: &str) -> bool {
    let nb = name.as_bytes();
    ["password", "secret", "token", "key"].iter().any(|part| {
        let pb = part.as_bytes();
        nb.len() >= pb.len() && nb[nb.len() - pb.len()..].eq_ignore_ascii_case(pb)
    })
}

/// What a request shows in place of a value it must not keep.
pub const HIDDEN: &str = "(hidden)";

/// An action's input as an approval request may keep it, show it and send it to an org's admins: every value under a
/// name that looks secret ([`secret_key`]) is replaced by [`HIDDEN`], at any depth. Nothing and yes/no stay as they are.
/// The approval is still bound to the input as it was sent ([`input_hash`] of the whole input).
pub fn redact_secrets(v: &Value) -> Value {
    match v {
        Value::Object(m) => Value::Object(
            m.iter()
                .map(|(k, v)| {
                    let hide = secret_key(k) && !matches!(v, Value::Null | Value::Bool(_));
                    (k.clone(), if hide { Value::String(HIDDEN.into()) } else { redact_secrets(v) })
                })
                .collect(),
        ),
        Value::Array(a) => Value::Array(a.iter().map(redact_secrets).collect()),
        other => other.clone(),
    }
}

/// The input a request shows, with the values [`redact_secrets`] hid put back from the input the call really carries.
/// Only a value still hidden, under the same name at the same place, is put back; everything else is as the request has it.
fn restore_secrets(shown: &Value, sent: &Value) -> Value {
    match (shown, sent) {
        (Value::Object(shown), Value::Object(sent)) => Value::Object(
            shown
                .iter()
                .map(|(k, v)| {
                    let v = match sent.get(k) {
                        Some(real) if secret_key(k) && v == HIDDEN => real.clone(),
                        Some(real) => restore_secrets(v, real),
                        None => v.clone(),
                    };
                    (k.clone(), v)
                })
                .collect(),
        ),
        (Value::Array(shown), Value::Array(sent)) if shown.len() == sent.len() => Value::Array(shown.iter().zip(sent).map(|(a, b)| restore_secrets(a, b)).collect()),
        _ => shown.clone(),
    }
}

struct ShaWriter(sha2::Sha256);

impl std::io::Write for ShaWriter {
    #[inline]
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        use sha2::Digest;
        self.0.update(buf);
        Ok(buf.len())
    }
    #[inline]
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// The hash an `allow_once` approval is bound to: SHA-256 of the canonical JSON of the input.
pub fn input_hash(v: &Value) -> String {
    use sha2::Digest;
    let mut w = ShaWriter(sha2::Sha256::new());
    match v {
        Value::Null => w.0.update(b"{}"),
        other => {
            let _ = mini_contract::write_canonical_json(other, &mut w);
        }
    }
    let digest = w.0.finalize();
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(64);
    for b in digest {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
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
    let place = site.map(|value| CallPlace { kind: "site", value });
    Ok(allowance_for(state, actor, id, task, input_hash, place, action_scope)?.is_some())
}

/// The approved request that covers this call, if any: [`has_allowance_at`] with the call's place of any kind, so an
/// `allow_task_where` approval bound to that place covers it too.
fn allowance_for(state: &HostState, actor: &Actor, id: &str, task: Option<&str>, input_hash: Option<&str>, place: Option<CallPlace<'_>>, action_scope: Option<ActionApprovalScope<'_>>) -> MiniResult<Option<ApprovalRequest>> {
    allowance_for_opts(state, actor, id, task, input_hash, place, action_scope, false)
}

/// [`allowance_for`]; with `once_only` only an `allow_once` for exactly this input covers the call (a stained call).
#[allow(clippy::too_many_arguments)]
fn allowance_for_opts(
    state: &HostState,
    actor: &Actor,
    id: &str,
    task: Option<&str>,
    input_hash: Option<&str>,
    place: Option<CallPlace<'_>>,
    action_scope: Option<ActionApprovalScope<'_>>,
    once_only: bool,
) -> MiniResult<Option<ApprovalRequest>> {
    if let Some(t) = task {
        if state.ended_tasks.lock().unwrap().contains(t) {
            return Ok(None);
        }
    }
    state.store.request_take_allowance_opts(actor, id, task, input_hash, place, action_scope, once_only)
}

/// [`has_allowance`] for a call that is asked every time: only an unconsumed `allow_once` for exactly this input covers it.
pub fn has_once_allowance(state: &HostState, actor: &Actor, id: &str, task: Option<&str>, input_hash: &str) -> MiniResult<bool> {
    Ok(allowance_for_opts(state, actor, id, task, Some(input_hash), None, None, true)?.is_some())
}

/// After a waiting call's request was allowed: use it. An `allow_once` approval is consumed
/// compare-and-set, so if another caller already used it this call is refused. A task yes (`allow_task`,
/// `allow_task_site`, `allow_task_where`) is not consumed: it covers the rest of its task, and the allowance lookup
/// reads only unconsumed rows (`request_take_allowance_opts`, store migration v10).
pub fn use_decided(state: &HostState, decided: &ApprovalRequest) -> MiniResult<()> {
    if mini_store::task_yes_end(decided).is_some() {
        return Ok(());
    }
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

/// Borrowed view over a resolved `(InstalledApp, ActionDef)` avoiding deep-cloning 80–135 KB manifests
/// on every `dispatch::invoke` call.
pub(crate) enum FoundAction {
    Indexed(Arc<crate::state::ActionIndex>, usize, usize),
    Synthetic(Box<(InstalledApp, ActionDef)>),
}

impl FoundAction {
    #[inline]
    pub(crate) fn as_refs(&self) -> (&InstalledApp, &ActionDef) {
        match self {
            FoundAction::Indexed(index, app_i, act_i) => {
                let app = &index.apps[*app_i];
                (app, &app.manifest.actions[*act_i])
            }
            FoundAction::Synthetic(pair) => (&pair.0, &pair.1),
        }
    }
}

/// Zero-clone action resolution backed by the cached [`ActionIndex`].
pub(crate) fn find_action_ref(state: &HostState, ctx: &Context, action: &str) -> MiniResult<FoundAction> {
    let index = state.action_index(ctx)?;
    match index.actions.get(action) {
        Some(&ActionSlot::One(i, k)) => return Ok(FoundAction::Indexed(index, i, k)),
        Some(&ActionSlot::Conflict(first, second)) => {
            let (first, second) = (&index.apps[first].manifest.name, &index.apps[second].manifest.name);
            return Err(MiniError::new(ErrorCode::Conflict, format!("Both {first} and {second} declare {action}. Remove one of them to use it.")));
        }
        None => {}
    }
    if action.starts_with("mcp.") {
        if let Some((cfg, _, def)) = state.mcp.lookup(state, action) {
            return Ok(FoundAction::Synthetic(Box::new((crate::mcp_client::McpHub::synthetic_app(&cfg.name), def))));
        }
    }
    Err(MiniError::not_found(format!("No installed app provides {action} here.")))
}

/// The app that declares `action` here. Installs refuse action ids another app already declares;
/// if two visible apps still declare the same id (installed before that check), nothing runs.
pub fn find_action(state: &HostState, ctx: &Context, action: &str) -> MiniResult<(InstalledApp, ActionDef)> {
    match find_action_ref(state, ctx, action)? {
        FoundAction::Indexed(index, i, k) => {
            let app = &index.apps[i];
            Ok((app.clone(), app.manifest.actions[k].clone()))
        }
        FoundAction::Synthetic(pair) => Ok(*pair),
    }
}

/// `ctx` if it names a context the person has (a local workspace, or a workspace/project in a
/// connected account's tree), filled in from the tree so `org` and `account` are always right.
pub fn known_context(state: &HostState, ctx: &Context) -> MiniResult<Option<Context>> {
    if mini_contract::is_personal_workspace_id(&ctx.workspace) {
        let ok = ctx.account.is_none() && ctx.org.is_none() && ctx.project.is_none() && state.cached_workspace(&ctx.workspace)?.is_some();
        return Ok(ok.then(|| Context { workspace: ctx.workspace.clone(), ..Default::default() }));
    }
    for a in state.cached_accounts()?.iter() {
        if ctx.account.as_deref().is_some_and(|x| x != a.id) {
            continue;
        }
        let Some(raw) = ctx.workspace.strip_prefix(a.id.as_str()).and_then(|s| s.strip_prefix('/')) else { continue };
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
        let mine = state.task_owners.lock().unwrap().entry(task.to_string()).or_insert(owner.clone()) == &owner;
        // A guest's MCP session: its timer starts with the first call the host sees in it (TRUST-HOST.md Part 5).
        if mine {
            crate::guest::note_session(state, actor, task);
        }
    }
}

/// End a task (its `allow_task` approvals stop working). Only the task's owner may end it; a task
/// nobody has used yet becomes the caller's. The task is remembered as ended first, so its approvals are refused at
/// once even if the store write fails; then the store expires its pending requests and `allow_task` approvals (see
/// [`mini_store::Store::requests_expire_for_task`]), which keeps them dead after a restart or a prune.
pub fn end_task(state: &HostState, caller: &Actor, task: &str) -> MiniResult<()> {
    let me = task_owner(caller).ok_or_else(|| MiniError::forbidden("Only apps and agents end tasks."))?;
    let mut owners = state.task_owners.lock().unwrap();
    let owner = owners.entry(task.to_string()).or_insert_with(|| me.clone());
    if *owner != me {
        return Err(MiniError::forbidden("That task belongs to another app or agent."));
    }
    drop(owners);
    let ended = {
        let mut ended = state.ended_tasks.lock().unwrap();
        ended.insert(task.to_string());
        ended.len()
    };
    crate::together::end(state, task);
    let closed = state.store.requests_expire_for_task(task)?;
    if !closed.is_empty() {
        state.emit(Event::new("trust.changed", json!({ "task": task })));
    }
    announce_decided(state, closed);
    if ended > ENDED_TASKS_CAP && ended % ENDED_TASKS_PRUNE_STRIDE == 0 {
        prune_ended_tasks(state);
    }
    Ok(())
}

/// Ended tasks kept in memory before [`prune_ended_tasks`] looks for ones that no longer matter.
pub const ENDED_TASKS_CAP: usize = 4096;
/// Past the cap, a prune is tried at every this many ended tasks (each try is one indexed query; no row is decoded).
pub const ENDED_TASKS_PRUNE_STRIDE: usize = 256;

/// Forget ended tasks (and their owners) that no request names any more. Ending a task already expired its pending requests and
/// `allow_task` approvals in the store, so an ended task only matters while an allowed or pending request still carries its id
/// (one decided or created since, or an allowed row of another kind); the rest are dropped. If the store can't be read, nothing is.
pub fn prune_ended_tasks(state: &HostState) -> usize {
    let Ok(live) = state.store.request_live_tasks() else { return 0 };
    let mut ended = state.ended_tasks.lock().unwrap();
    let mut owners = state.task_owners.lock().unwrap();
    let before = ended.len();
    ended.retain(|t| {
        let keep = live.contains(t);
        if !keep {
            owners.remove(t);
        }
        keep
    });
    before - ended.len()
}

/// Expire the pending questions of a run that ended (or of an app that was stopped) and wake their waiters.
pub fn expire_questions(state: &HostState, task: Option<&str>, app_id: Option<&str>) {
    if let Ok(ids) = state.store.questions_expire_for(task, app_id) {
        announce_decided(state, ids);
    }
}

/// Expire the capability and credential requests an app raised itself once it is stopped, turned off or removed: the
/// call that asked was cancelled with it, so an Allow given later would only leave a grant or ledger line nobody
/// asked for. Waiters wake with "expired".
pub fn expire_app_requests(state: &HostState, app_id: &str) {
    if let Ok(ids) = state.store.requests_expire_for_app(app_id) {
        announce_decided(state, ids);
    }
}

/// Whether `app_id` names an installed app. An Always on a card for an app removed while the card waited writes no
/// grant: the row would be an orphan that a later install into another scope picks up without the person seeing it in
/// a review. Grants are only ever read for installed apps, so the pseudo ids some host parts ask under lose nothing.
fn is_installed(state: &HostState, app_id: Option<&str>) -> bool {
    app_id.is_some_and(|a| state.store.apps_by_id(a).is_ok_and(|v| !v.is_empty()))
}

/// An agent connection request that lapsed or was withdrawn can never be answered, so the agent row it
/// opened goes too. Left behind it would stay "pending" for good and count toward the cap on waiting agents.
pub(crate) fn close_agent_connect(state: &HostState, r: &ApprovalRequest) {
    if r.kind != RequestKind::AgentConnect || r.status != RequestStatus::Expired {
        return;
    }
    if let Some(agent_id) = r.detail.get("agentId").and_then(|v| v.as_str()) {
        let _ = state.store.agent_delete(agent_id);
    }
}

/// Emit `request.decided` for requests the store just closed and wake their waiters.
pub(crate) fn announce_decided(state: &HostState, ids: Vec<String>) {
    for id in ids {
        if let Ok(Some(r)) = state.store.request_get(&id) {
            close_agent_connect(state, &r);
            state.emit(Event::new("request.decided", json!({ "request": r })));
        }
        let _ = state.decided.send(id);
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
    Err(not_allowed(app, capability))
}

/// The refusal for an access the person declined or took back, in their words and with the way forward. The capability id is
/// in `detail`, for the shell and for apps; it is never in the sentence.
pub(crate) fn not_allowed(app: &InstalledApp, capability: &str) -> MiniError {
    let name = &app.manifest.name;
    let what = mini_contract::capability_use(capability).unwrap_or("do this");
    let s = if name.ends_with(['s', 'S']) { "" } else { "s" };
    MiniError::new(ErrorCode::CapabilityNotGranted, format!("{name} is not allowed to {what}. You can allow it on {name}'{s} page in the Library."))
        .with_detail(json!({ "capability": capability }))
}

/// `actions.invoke` narrowed with `actions` (mini_contract::invoke_scope): the action must match what the manifest declares
/// AND what was granted, so neither an older, wider grant nor a newer, wider manifest reaches further than both allow.
pub(crate) fn check_invoke_scope(caller: &InstalledApp, granted: &Value, action: &str, reads_only: bool) -> MiniResult<()> {
    let empty = serde_json::Map::new();
    let declared = caller.manifest.declares("actions.invoke").map(|c| &c.constraints).unwrap_or(&empty);
    let granted = granted.as_object().unwrap_or(&empty);
    // A `*.` pattern reaches only actions that change nothing; one that changes something must be named exactly.
    if mini_contract::invoke_scope::allows_call(declared, action, reads_only) && mini_contract::invoke_scope::allows_call(granted, action, reads_only) {
        return Ok(());
    }
    Err(MiniError::forbidden(format!("{} may only use some actions of other apps, and {action} is not one of them.", caller.manifest.name))
        .with_detail(json!({ "reason": "action_not_declared", "action": action })))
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
            None => apps::find_app_arc(state, app_id)?.as_deref().is_some_and(|app| may_act_as_agent(state, app)),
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
pub(crate) fn check_undeclared(def: &ActionDef, input: &Value, actor: &Actor) -> MiniResult<()> {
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

pub(crate) fn validate_input(def: &ActionDef, input: &Value) -> MiniResult<()> {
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

pub async fn invoke(state: &S, actor: Actor, req: InvokeRequest) -> MiniResult<InvokeResponse> {
    invoke_with_mode(state, actor, req, None).await
}

/// The mode value for a call the caller wants asked about whatever a lasting rule says ([`call_mode`]).
pub(crate) const CONFIRM: &str = "confirm";

/// The mode of an `actions.invoke` body. `mustAsk: true` (a check the person turned on wants their yes for this very call)
/// becomes `confirm`: Ask, and a lasting allow rule does not cover it. It only ever tightens, so Read stays Read.
pub(crate) fn call_mode(args: &Value) -> Option<String> {
    let mode = args.get("mode").and_then(|m| m.as_str());
    if args.get("mustAsk").and_then(Value::as_bool) == Some(true) && mode != Some("read") {
        return Some(CONFIRM.into());
    }
    mode.map(String::from)
}

/// What the body of an `actions.invoke` call says about how it may run: its mode, and `onlyReads: true`, with which it runs only when
/// the action declares that it changes nothing. That one holds for every caller, the person included.
#[derive(Default)]
pub(crate) struct CallTerms {
    mode: Option<String>,
    only_reads: bool,
}

impl CallTerms {
    pub(crate) fn of(args: &Value) -> Self {
        Self { mode: call_mode(args), only_reads: args.get("onlyReads").and_then(Value::as_bool) == Some(true) }
    }
}

impl From<Option<String>> for CallTerms {
    fn from(mode: Option<String>) -> Self {
        Self { mode, only_reads: false }
    }
}

/// `mode`: optional stricter agent mode for this call (CR A4), applied to agent/external actors only.
pub async fn invoke_with_mode(state: &S, actor: Actor, req: InvokeRequest, mode: Option<String>) -> MiniResult<InvokeResponse> {
    invoke_inner(state, actor, req, mode.into(), false, None, None).await
}

/// Use the install already authorized for the caller, even when the target is in another known context.
pub(crate) async fn invoke_from_app(state: &S, actor: Actor, req: InvokeRequest, terms: CallTerms, app: &InstalledApp) -> MiniResult<InvokeResponse> {
    invoke_inner(state, actor, req, terms, false, None, Some(CallingApp { app, window: false })).await
}

/// [`invoke_from_app`], for a call that the app's own open view made itself (`POST /actions/invoke` with a token of that view,
/// not of a surface). A worker, a recipe or another app that passes a call on never comes this way.
pub(crate) async fn invoke_from_view(state: &S, actor: Actor, req: InvokeRequest, terms: CallTerms, app: &InstalledApp) -> MiniResult<InvokeResponse> {
    invoke_inner(state, actor, req, terms, false, None, Some(CallingApp { app, window: true })).await
}

/// The app that made a call, from the install its token was given for.
#[derive(Clone, Copy)]
struct CallingApp<'a> {
    app: &'a InstalledApp,
    /// Its own open view made the call, with nothing in between.
    window: bool,
}

/// Like [`invoke_with_mode`], for a call that reached the host through `via` (`cli` or `mcp`, decided from
/// the token by the caller, never from the request body). Actions that return sealed content then need an
/// approval (data protection, D7; see `release.rs`).
pub async fn invoke_via(state: &S, actor: Actor, req: InvokeRequest, mode: Option<String>, via: Option<&'static str>) -> MiniResult<InvokeResponse> {
    invoke_inner(state, actor, req, mode.into(), false, via, None).await
}

/// [`invoke_via`], with all that the call's body says about how it may run.
pub(crate) async fn invoke_on_terms(state: &S, actor: Actor, req: InvokeRequest, terms: CallTerms, via: Option<&'static str>) -> MiniResult<InvokeResponse> {
    invoke_inner(state, actor, req, terms, false, via, None).await
}

/// Deliver an intent (CONTRACT § 3.8) to the handler action the person picked, as the **sending app**:
/// the receiver's rules, approvals and input checks apply as for any app call, but the sender needs no
/// `actions.invoke` grant (the person chose the handler in the chooser). See intents.rs.
pub async fn invoke_for_intent(state: &S, sender: Actor, req: InvokeRequest) -> MiniResult<InvokeResponse> {
    invoke_inner(state, sender, req, CallTerms::default(), true, None, None).await
}

/// Answer a keyed call from the receipt of the call that already holds its key (receipts.rs): a `conflict` denial that
/// names the original invocation, logged like any other denial.
fn replayed(state: &HostState, actor: &Actor, app: &InstalledApp, def: &ActionDef, answer: (MiniError, String), task: Option<&str>, ctx: Option<&Context>) -> InvokeResponse {
    let (error, original) = answer;
    let reason = error.detail.as_ref().map(|d| d["reason"].clone()).unwrap_or(Value::Null);
    state.log(
        actor,
        Some(&app.id),
        "action.denied",
        Some(&def.id),
        format!("Not run again: {}", app_words::wants(state, app, def, actor)),
        "denied",
        json!({ "invocation": original, "replayed": true, "reason": reason }),
        task,
        ctx,
    );
    InvokeResponse::Denied { error, invocation: original }
}

async fn invoke_inner(state: &S, actor: Actor, req: InvokeRequest, terms: CallTerms, via_intent: bool, via: Option<&'static str>, calling: Option<CallingApp<'_>>) -> MiniResult<InvokeResponse> {
    let CallTerms { mode, only_reads } = terms;
    let caller = calling.map(|c| c.app);
    let actor = effective_actor(state, actor, req.task.as_deref(), caller)?;
    if let Some(key) = req.idempotency_key.as_deref() {
        crate::receipts::validate_key(key)?;
    }
    let ctx = match req.context.as_ref() {
        Some(ctx) if !matches!(actor, Actor::User | Actor::System) => {
            known_context(state, ctx)?.ok_or_else(|| MiniError::forbidden("That action's workspace or project is no longer available."))?
        }
        supplied => effective_context(state, &actor, supplied)?,
    };
    let invocation = new_id("inv");
    // MCP tools (CONTRACT § 3.10): the server must be allowed and started before its tools are known.
    if req.action.starts_with("mcp.") {
        if let Some(error) = crate::app_limits::refuse_server(state, &actor, &req.action)? {
            return Ok(InvokeResponse::Denied { error, invocation });
        }
        if let crate::mcp_client::Prepared::Pending(r) = state.mcp.prepare(state, &actor, &req.action, req.wait_ms).await? {
            return Ok(InvokeResponse::Pending { request: r.id, expires_at: r.expires_at, invocation });
        }
    }
    let found_action = find_action_ref(state, &ctx, &req.action).map_err(|e| crate::made_access::missing(state, &ctx, &actor, &req.action).filter(|_| e.code == ErrorCode::NotFound).unwrap_or(e))?;
    let (app, def) = found_action.as_refs();
    if only_reads && def.side_effect != SideEffect::None {
        let error = MiniError::forbidden(format!("{} changes something, and this call only reads.", def.title)).with_detail(json!({ "reason": "only_reads", "action": def.id, "sideEffect": side_effect_str(def.side_effect) }));
        return Ok(InvokeResponse::Denied { error, invocation });
    }
    let task = req.task.as_deref();
    if let Some(t) = task {
        claim_task(state, &actor, t);
    }
    // What the person lets agents do with this app (app_limits.rs): before rules, modes and cards, which cannot widen it.
    let over_limit = || -> MiniResult<Option<InvokeResponse>> {
        let Some(error) = crate::app_limits::refuse(state, &actor, &app, &def, &req.input, &ctx)? else { return Ok(None) };
        state.log(
            &actor,
            Some(&app.id),
            "action.denied",
            Some(&def.id),
            format!("Blocked: {}", app_words::wants(state, &app, &def, &actor)),
            "denied",
            json!({ "invocation": invocation, "error": error, "sideEffect": side_effect_str(def.side_effect) }),
            task,
            Some(&ctx),
        );
        Ok(Some(InvokeResponse::Denied { error, invocation: invocation.clone() }))
    };
    if let Some(denied) = over_limit()? {
        return Ok(denied);
    }

    // An app calling another app's action needs actions.invoke, and, when it lists `actions`, one that names this action.
    let mut calls_for: Option<InstalledApp> = None;
    if let Actor::App { app_id } | Actor::Agent { app_id, .. } = &actor {
        if app_id != &app.id && !via_intent {
            let found;
            let caller = match caller.filter(|app| &app.id == app_id) {
                Some(c) => c,
                None => {
                    found = apps::find_app_arc(state, app_id)?.ok_or_else(|| MiniError::forbidden("Calling app is not installed."))?;
                    &found
                }
            };
            let granted = grant_constraints(state, caller, "actions.invoke")?;
            check_invoke_scope(caller, &granted, &def.id, def.side_effect == SideEffect::None)?;
            if crate::made_access::between(caller, app) {
                calls_for = Some(InstalledApp::clone(caller));
            }
        }
    }
    crate::release::check_window_only(&def.id, &actor, via)?;
    validate_input(def, &req.input)?;
    check_undeclared(def, &req.input, &actor)?;
    // One app made here in another one: the person's choice for this kind of record, and for a change their yes (made_access.rs).
    if let Some(caller) = &calls_for {
        crate::made_access::pass(state, &actor, &ctx, caller, app, def).await?;
    }
    // Trust (TRUST-HOST.md Part 2): a stained call carries text from other sites; it is never covered by a rule or a task yes.
    let mut stain = match req.stain.as_ref() {
        Some(v) => Some(Stain::parse(v).map_err(|m| MiniError::invalid(m).with_detail(json!({ "reason": "bad_stain" })))?),
        None => None,
    };
    // Private facts on their way to others: only Mini's own Agent keeps what a run read, so only its word is taken.
    let private = match req.private.as_ref() {
        Some(v) if matches!(&actor, Actor::Agent { app_id, .. } if app_id == crate::stain_origins::AGENT_APP) => {
            Some(mini_contract::card::PrivateNote::parse(v).map_err(|m| MiniError::invalid(m).with_detail(json!({ "reason": "bad_private" })))?)
        }
        _ => None,
    };
    // What the person washed or vouched for is counted by Mini's Agent on its own card; any other caller's count is dropped,
    // so the host's card never repeats a count, and the ledger never keeps a vouch, it has no reason to take.
    if !matches!(actor, Actor::Agent { .. }) {
        if let Some(st) = stain.as_mut() {
            st.washed = None;
            st.vouched = None;
        }
    }

    // Labs "Stain", found by the host (stain_origins.rs): a call that leaves Mini and carries an address, a bank account
    // number or a phone number the same run read on a web page, or that amount in an amount field, is stained even when
    // the caller declared nothing. A declared stain gains the sites the host found (at most 8 in all) and is never taken away.
    if def.side_effect == SideEffect::External {
        // A link followed exactly as the page wrote it (a navigation) and text going back to its own site are no stain,
        // as the Agent's own check has it (`stainFlag` in apps/agent/src/core/stain.ts).
        let site = site_for_action(def, &req.input);
        // Its declared amount (`card.cost.money`) is read as an amount field, beside `amount` and `price`.
        let money = def.card.as_ref().and_then(|c| c.cost.as_ref()).and_then(|c| c.money.as_ref());
        let links_ok = def.id.starts_with("browser.navigate.");
        // A stain the host finds by itself also names the values it matched (`stain.values`, with `more` past the first 8),
        // so a surface with no list of its own (a guest's card) can show which of them came from a page. A declared stain
        // keeps the caller's own words: the host only adds its sites.
        let found = if stain.is_none() {
            crate::stain_origins::found_values(state, &actor, task, &req.input, links_ok, site.as_deref(), money)
        } else {
            crate::stain_origins::Found { sites: crate::stain_origins::found(state, &actor, task, &req.input, links_ok, site.as_deref(), money), ..Default::default() }
        };
        if !found.sites.is_empty() {
            match stain.as_mut() {
                Some(st) => {
                    for h in found.sites {
                        if st.from.len() < mini_contract::card::MAX_STAIN_FROM && !st.from.contains(&h) {
                            st.from.push(h);
                        }
                    }
                }
                None => {
                    let to = site_for_action(def, &req.input).or_else(|| where_for_action(def, &req.input)).filter(|h| mini_contract::card::is_lower_host(h));
                    let values = (!found.values.is_empty()).then_some(found.values);
                    let more = (values.is_some() && found.more > 0).then_some(found.more);
                    stain = Some(Stain { from: found.sites, to, washed: None, vouched: None, found_by: Some(mini_contract::STAIN_FOUND_BY_HOST.into()), values, more });
                }
            }
        }
    }
    // Earned leash: a run that made a stained call is flagged; its uses do not count towards a proposal.
    if let (Some(_), Some(t)) = (&stain, task) {
        crate::leash::flag_run(state, t);
    }
    let target = where_for_action(def, &req.input);
    let facts = CallFacts { recipients: recipients_for_action(def, &req.input), money: crate::card::money_of(def, &req.input) };
    let must_ask = mode.as_deref() == Some(CONFIRM);
    let mode_cap = if must_ask { Some("ask") } else { mode.as_deref() };
    let (mut verdict, allowed_by_rule) = evaluate_call(state, &actor, &def.id, def.side_effect, target.as_deref(), &ctx, mode_cap, &facts)?;
    let rule_verdict_allowed = matches!(verdict, Verdict::Allow);
    // Only the mode asks: a yes to a list that holds this very call covers it (together.rs). Whatever asks below takes that back.
    let mut mode_asks = matches!(verdict, Verdict::Ask) && !must_ask && stain.is_none() && private.is_none() && crate::together::covered_by_mode(state, &actor, &def, target.as_deref(), &ctx, mode_cap, &facts)?;
    // Org policy `agent.highRisk` & `agent.domains`: fetch effective policy once per invoke.
    let mut routed: Option<(Value, String)> = None;
    let org_eff = if ctx.org.is_some() && actor.is_agentic() {
        Some(crate::policy::effective_arc(state, &ctx))
    } else {
        None
    };
    if let Some(eff) = &org_eff {
        if let Some(hit) = crate::policy::high_risk(eff, &actor, &def.id, &req.input) {
            mode_asks = false;
            use crate::policy::RiskDecision;
            match hit.decision {
                RiskDecision::Blocked => {
                    if !matches!(verdict, Verdict::Deny(_)) {
                        verdict = Verdict::Deny(
                            MiniError::new(ErrorCode::DeniedByRule, format!("Your organisation's policy blocks {}.", def.id))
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
    // Org policy `agent.stain`: a stained call by anyone but the person may be refused or routed to the org's admins. It
    // only adds a block or a route: a block from another rule stays, and so does a route `agent.highRisk` already chose.
    if stain.is_some() && ctx.org.is_some() && !matches!(actor, Actor::User | Actor::System) {
        let own_eff;
        let eff = match &org_eff {
            Some(e) => e,
            None => {
                own_eff = crate::policy::effective_arc(state, &ctx);
                &own_eff
            }
        };
        use crate::policy::RiskDecision;
        match crate::policy::stain_rule(eff) {
            RiskDecision::Blocked => {
                if !matches!(verdict, Verdict::Deny(_)) {
                    verdict = Verdict::Deny(
                        MiniError::new(ErrorCode::DeniedByRule, "Your organisation's policy doesn't let the agent send text from a web page.")
                            .with_detail(json!({ "policy": "agent.stain" })),
                    );
                }
            }
            RiskDecision::Admin { route_to, sla_minutes } => {
                if matches!(verdict, Verdict::Allow) {
                    verdict = Verdict::Ask;
                }
                if matches!(verdict, Verdict::Ask) && routed.is_none() {
                    routed = Some((json!({ "policy": "agent.stain", "routeTo": route_to, "slaMinutes": sla_minutes }), eff.org.clone().unwrap_or_default()));
                }
            }
            RiskDecision::Member => {}
        }
    }
    // Org policy `agent.domains`: an agent in an org's context may only act on the listed sites. It applies to
    // actions whose input names a site (`url`, `href`, `domain`, `host`); the Browser checks the same list
    // for navigations an agent tab makes on its own (apps/browser/src/orgPolicy.ts).
    if let Some(eff) = &org_eff {
        if !matches!(verdict, Verdict::Deny(_)) {
            if let (Some(site), Some((_, _, address))) = (site_for_action(def, &req.input), where_given_for_action(def, &req.input)) {
                if let Some(list) = crate::policy::agent_domains(eff) {
                    if let Err(only) = list.allows(address) {
                        let listed = only.map_or_else(|| format!("{site} is not one of them"), |only| format!("lists {site} only as {only}"));
                        verdict = Verdict::Deny(
                            MiniError::new(ErrorCode::DeniedByRule, format!("Your organisation's policy only lets the agent work on certain sites, and {listed}."))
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
        if crate::release::reads_sealed(def) {
            verdict = crate::release::gate(state, v, &actor, def, target.as_deref(), &ctx, verdict)?;
        }
    }
    // A stained call, or one a check of the person's wants a yes for, asks whatever a rule or the mode says (the person's
    // own calls are never asked). A yes for the task still covers the second kind.
    if (stain.is_some() || private.is_some() || must_ask) && !matches!(actor, Actor::User | Actor::System) && matches!(verdict, Verdict::Allow) {
        verdict = Verdict::Ask;
    }
    // A yes given to a command that only looks (`ls`) covers other commands that only look, never one that does more. Nor does a yes
    // cover the action once an update made it reach further.
    if let (Verdict::Allow, Some(id), true) = (&verdict, &allowed_by_rule, actor.is_agentic()) {
        if state.store.rule_get(id)?.is_some_and(|rule| crate::trust::rule_is_beneath(state, &rule, def, &req.input)) {
            verdict = Verdict::Ask;
        }
    }
    // An action that asks every time (ask_every.rs): after every rule, mode and policy, so none of them can answer for the person.
    let mut asked: Option<crate::ask_every::Asked> = None;
    if crate::ask_every::applies(&def) {
        (verdict, asked) = crate::ask_every::gate(state, &actor, &app, &def, &req, &ctx, verdict, routed.is_some()).await?;
    }
    let log_ctx = Some(&ctx);
    let mut approved_by: Option<String> = None;
    // The Trust line a call used (`rule:<id>` or `req:<id>`), counted in kv `core:trust-use`.
    let mut trust_use: Option<String> = None;
    // The person's ask line whose question was answered yes for this call (earned leash: a use of that line).
    let mut leash_use: Option<String> = None;
    // The task yes that let the call run, also on the call it was given for (kept on the activity row as `trustLine`).
    let mut task_line: Option<String> = None;
    if let (Verdict::Allow, true, Some(id)) = (&verdict, rule_verdict_allowed, &allowed_by_rule) {
        approved_by = Some(format!("rule:{id}"));
        trust_use = approved_by.clone();
    }
    // Idempotent retries (receipts.rs): a keyed call of an action that changes something is answered from its receipt
    // and goes no further, so a retry takes no allowance and raises no second approval. A denied call leaves no
    // receipt and is denied again as usual.
    let receipt = match req.idempotency_key.as_deref() {
        Some(key) if def.side_effect != SideEffect::None => {
            Some((crate::receipts::caller(&actor), key, crate::receipts::Receipt::pending(&def.id, input_hash(&req.input), &ctx, &invocation, now_ms())))
        }
        _ => None,
    };
    if let (Some((caller, key, new)), false) = (&receipt, matches!(verdict, Verdict::Deny(_))) {
        if let Some(found) = crate::receipts::find(state, caller, key)? {
            return Ok(replayed(state, &actor, app, def, crate::receipts::replay(state, caller, key, found, new), task, log_ctx));
        }
    }
    match verdict {
        Verdict::Allow => {}
        Verdict::Deny(error) => {
            state.log(
                &actor,
                Some(&app.id),
                "action.denied",
                Some(&def.id),
                format!("Blocked: {}", app_words::wants(state, app, def, &actor)),
                "denied",
                json!({ "invocation": invocation, "error": error, "sideEffect": side_effect_str(def.side_effect) }),
                task,
                log_ctx,
            );
            return Ok(InvokeResponse::Denied { error, invocation });
        }
        Verdict::Ask => {
            let hash = asked.as_ref().map_or_else(|| input_hash(&req.input), |a| a.hash(&req.input));
            let site = site_for_action(def, &req.input);
            let routed_to = routed.as_ref().map_or_else(|| "user".into(), |(_, org)| format!("org:{org}"));
            let scope = ActionApprovalScope { context: &ctx, app_id: &app.id, routed_to: &routed_to, side_effect: side_effect_str(def.side_effect) };
            let bind = bind_for_action(def, &req.input);
            // The call's place, also for a call routed to the org's admins: an admin's "Allow for this task, {place} only"
            // (TRUST-SPEC.md 5.11) covers only that place. Only a yes the org gave covers a routed call (`scope.routed_to`).
            let place = bind.as_ref().map(|(kind, value)| CallPlace { kind, value });
            let once_only = stain.is_some() || private.is_some() || asked.is_some();
            let mut allowance = allowance_for_opts(state, &actor, &def.id, task, Some(&hash), place, Some(scope), once_only)?;
            // As for a rule above: a task yes given to a command that only looks does not cover one that does more. A yes for
            // exactly this call still does.
            if allowance.as_ref().is_some_and(|r| r.decision == Some(Decision::AllowTask) && trust_model::command_beyond(r, def, &req.input)) {
                allowance = allowance_for_opts(state, &actor, &def.id, task, Some(&hash), place, Some(scope), true)?;
            }
            if let Some(used) = allowance {
                approved_by = Some("allowance".into());
                if mini_store::task_yes_end(&used).is_some() {
                    trust_use = Some(format!("req:{}", used.id));
                    task_line = trust_use.clone();
                }
                leash_use = used.detail["leash"]["line"].as_str().map(String::from);
            } else if let Some(list) = if mode_asks && routed.is_none() && asked.is_none() { crate::together::take(state, &actor, task, &app.id, &def.id, &hash, &ctx)? } else { None } {
                approved_by = Some(list);
            } else {
                // A password in the input (Vault's "save login") is never kept, announced or sent to an org's admins. The
                // request is bound to the whole input (`hash`), so the yes still covers exactly what was sent.
                let mut detail = json!({
                    "input": redact_secrets(&req.input),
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
                if let Some((kind, value)) = &bind {
                    detail["bind"] = json!({ "kind": kind, "value": value });
                }
                if let Some(k) = def.card.as_ref().and_then(|c| c.kind) {
                    detail["cardKind"] = json!(k);
                }
                let held_in = stain.is_none() && private.is_none() && held_in_check(state, &app.id, def, &req.input).await;
                if held_in {
                    detail["heldIn"] = json!(true);
                }
                let risk = if held_in { Risk::Medium } else { risk_for(def.side_effect) };
                if let Some(st) = &stain {
                    detail["stain"] = json!(st);
                }
                // A card that goes to the organization's admins asks as well, and does not point out what is private in it.
                let shown_private = private.as_ref().filter(|_| routed.is_none());
                if let Some(n) = shown_private {
                    detail["private"] = json!(n);
                }
                // Guests (TRUST-HOST.md Part 5): what the agent says the call is for, quoted on the card as its words, and
                // when its MCP session started.
                if matches!(actor, Actor::External { .. }) {
                    if let Some(c) = req.claim.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
                        detail["claim"] = json!(c.chars().take(300).collect::<String>());
                    }
                    if let Some(at) = task.and_then(|t| crate::guest::session_started(state, t)) {
                        detail["sessionStartedAt"] = json!(at);
                    }
                }
                // Earned leash: the request remembers the ask line that raised it, and that line's level. At level 2 the
                // card offers only the bound task yes and Don't allow (6.12).
                let asking = if stain.is_none() && private.is_none() && routed.is_none() && asked.is_none() { asking_line(state, &actor, &def.id, def.side_effect, target.as_deref(), &ctx, &facts) } else { None };
                let leash_level = asking.as_ref().map(|r| crate::leash::ask_level(state, r));
                if let (Some(r), Some(level)) = (&asking, leash_level) {
                    detail["leash"] = json!({ "line": format!("rule:{}", r.id), "level": level });
                }
                let mut nr = new_request(RequestKind::Action, &actor, Some(&app.id), Some(&def.id), None, app_words::wants(state, app, def, &actor), detail, risk, task);
                if let Some(v) = via {
                    crate::release::mark_request(&mut nr, v, crate::release::reads_sealed(def));
                }
                if let Some((policy_detail, _)) = &routed {
                    let sla = policy_detail["slaMinutes"].as_i64().unwrap_or(30).clamp(1, 24 * 60);
                    nr.routed_to = routed_to;
                    nr.expires_at = nr.created_at + sla.max(10) * 60_000;
                    nr.detail["policy"] = policy_detail.clone();
                }
                if let Some(a) = &asked {
                    a.mark(&mut nr);
                }
                // The card (spec step 2): Mini states the cells from the action, the input and its own stores.
                let own = crate::card::own_of(state, &ctx);
                let asker = app_words::asker(state, &actor);
                // Agent IDs (Labs): an MCP tool call to a `wag` server names the identity it will sign in with. Information
                // only: the card's offers are worked out without it.
                let agent_id = if app.id == crate::mcp_client::APP_ID { state.mcp.agent_id_for(state, &def.id, &actor, Some(&ctx)) } else { None };
                // The names behind the ids in the input, for the card's words. Not on a card that goes to the organization's admins:
                // it says what the call says and nothing the agent read beside it.
                let known = routed.is_none().then(|| {
                    let mut known = crate::item_names::known(state, &actor, &ctx, &def.id, &req.input);
                    known.title = crate::item_names::title_field(&app.manifest.actions, &def.id);
                    known
                });
                crate::card::attach(&mut nr, &crate::card::CardInputs { app: Some(app), def: Some(def), asker: Some(&asker), stain: stain.as_ref(), private: shown_private, own: Some(&own), agent_id, known: known.as_ref() });
                if leash_level == Some(2) {
                    crate::leash::narrow_to_task(&mut nr);
                }
                if let Some(a) = &asked {
                    a.shape(&mut nr)?;
                }
                let request = create_request_bound(state, nr, Some(&hash))?;
                // Stain's own health check: one stained card the person is asked, counted once when it is made.
                if crate::stain_stats::counts(&request) {
                    crate::stain_stats::note(state, crate::stain_stats::Count::Stained, request.created_at);
                }
                if let Some((policy_detail, _)) = &routed {
                    crate::policy::route_to_admins(state, &request, &ctx, policy_detail);
                }
                if req.wait_ms == 0 {
                    return Ok(InvokeResponse::Pending { request: request.id, expires_at: request.expires_at, invocation });
                }
                // A caller that goes away mid-wait (an MCP `notifications/cancelled`, a dropped HTTP request) drops this
                // future here; the guard then withdraws the card so it does not stay open for nobody. A wait that ends
                // on its own keeps the request, so a caller told "pending" can still be answered later.
                let held = WithdrawOnDrop { state: state.clone(), id: request.id.clone() };
                let decided = wait_request(state, &request.id, req.wait_ms).await;
                held.keep();
                let decided = decided?;
                match decided.status {
                    // Stain: the person swapped a page's address on the card while this call was held, so the input it was
                    // asked with is no longer the one they allowed. The call goes through the whole path again with the
                    // request's own input (rules, policy and stain checked anew), where the allow-once, bound to that input,
                    // covers it once; the held input never runs. What says so is the input the request is bound to, not only
                    // the record's own count: a write that put an older record back (one read before the swap) leaves the
                    // binding as the swap set it, and then the held input asks again instead of running.
                    RequestStatus::Allowed if crate::trust::swapped(&decided) || state.store.request_input_hash(&decided.id)?.as_deref() != Some(hash.as_str()) => {
                        // The request never held the input's secrets: they come from the call that is waiting here.
                        let again = InvokeRequest { input: restore_secrets(&decided.detail["input"], &req.input), wait_ms: 0, ..req.clone() };
                        return run_swapped(state, actor, again, CallTerms { mode, only_reads }, via_intent, via, calling).await;
                    }
                    RequestStatus::Allowed => {
                        use_decided(state, &decided)?;
                        approved_by = Some(decided.id.clone());
                        if mini_store::task_yes_end(&decided).is_some() {
                            task_line = Some(format!("req:{}", decided.id));
                        }
                        leash_use = decided.detail["leash"]["line"].as_str().map(String::from);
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

    // The card may have waited a while: a limit the person set meanwhile holds for this call too.
    if let Some(denied) = over_limit()? {
        return Ok(denied);
    }
    // The receipt is written here and nowhere earlier, so only a call that runs holds its key. Of two calls racing
    // with one key, one runs and the other is answered from the winner's receipt.
    let running = match &receipt {
        Some((caller, key, new)) => match crate::receipts::claim(state, caller, key, new)? {
            Ok(in_flight) => Some(in_flight),
            Err(found) => return Ok(replayed(state, &actor, app, def, crate::receipts::replay(state, caller, key, found, new), task, log_ctx)),
        },
        None => None,
    };
    let started = now_ms();
    let input = asked.as_ref().map_or_else(|| req.input.clone(), |a| a.input_for_run(&req.input));
    // The person asked the Agent something that needs a contact: People may read its own store for that (personscope.rs).
    let window = calling.filter(|c| c.window).map(|c| c.app);
    let lend = crate::personscope::lend(state.dev, window, &actor, task, app, def, &req.input).or_else(|| crate::personscope::lend_rules(&actor, app, def));
    let work = execute(state, app, def, input, actor.clone(), ctx.clone(), req.task.clone(), &invocation, lend, asked.as_ref().map(|a| a.servers.clone()));
    // A background run that reads from another app: that app answers with its own permissions, as it does for an open one.
    let result = if crate::surfaces::reads_another_app_in_background(&app.id, def.side_effect == SideEffect::None) {
        crate::surfaces::without_claim(work).await
    } else {
        work.await
    };
    if let Some((caller, key, pending)) = &receipt {
        let error_code = result.as_ref().err().and_then(|e| serde_json::to_value(e.code).ok()).and_then(|v| v.as_str().map(String::from));
        crate::receipts::finish(state, caller, key, pending, if result.is_ok() { "ok" } else { "error" }, error_code.as_deref());
    }
    // If this future is dropped while the action runs (the client went away), the receipt stays pending.
    drop(running);
    let mut detail = json!({
        "invocation": invocation,
        "sideEffect": side_effect_str(def.side_effect),
        "durationMs": now_ms() - started,
        "approvedBy": &approved_by,
    });
    // Which line let the call run, beyond `approvedBy`: a task yes (`trustLine: "req:<id>"`) and the ask line whose question
    // was answered yes (`leashLine: "rule:<id>"`). A rewind reads these from the row (earned leash).
    if let Some(l) = &task_line {
        detail["trustLine"] = json!(l);
    }
    if let Some(l) = &leash_use {
        detail["leashLine"] = json!(l);
    }
    match result {
        Ok(output) => {
            // Labs "Stain": page content an agent run or a guest gets back (the Browser's `untrusted` envelope) is indexed by
            // its addresses, amounts, account and phone numbers, so a later call of the same run that carries one is stained
            // by the host (stain_origins.rs).
            crate::stain_origins::note_action_output(state, &actor, req.task.as_deref(), &output);
            // The names beside the ids it gave the agent, so a later card says which note or bill is meant (item_names.rs).
            crate::item_names::note(state, &actor, &ctx, &def.id, def.output.get("x-record"), &req.input, &output);
            if def.side_effect != SideEffect::None {
                crate::together::answered(state, &actor, req.task.as_deref(), &def.id, &req.input, &output);
                state.widgets.touched(&app.id);
                if let Some(caller) = &calls_for {
                    crate::made_access::changed(state, caller, app, def);
                }
            }
            // A read (`sideEffect: none`) an app's own view makes of its own action is not worth a row: any view that
            // refreshes would fill the log (CR RC5). Writes, other actors and other apps' actions are always logged.
            let own_quiet_read = def.side_effect == SideEffect::None && matches!(&actor, Actor::App { app_id } if app_id == &app.id);
            // Nor is a read the channels bridge makes for the person while their chat waits (it asks after a long run
            // every few seconds). `channel` is a `via` only the host's own bridge passes: no token and no request body
            // can name it. What the bridge does that acts (the ask, a stop) has a side effect, and is logged.
            let channel_quiet_read = def.side_effect == SideEffect::None && actor == Actor::User && via == Some("channel");
            // Nor is what Mini's own sheet asks to list the choices of a widget (`widgets[].options[].from`): it is asked when
            // the sheet opens and again after each change, as a widget's own data is, and the person pressed none of it. Only the
            // window's own call (`via` names the command line and every other way in) with nothing but the widget's settings, and
            // never one that somebody had to say yes to: what an app calls a list of choices must not hide any other use of it.
            let choices_quiet_read = def.side_effect == SideEffect::None
                && actor == Actor::User
                && via.is_none()
                && approved_by.is_none()
                && req.task.is_none()
                && app.manifest.widgets.iter().any(|w| w.ext.options.as_ref().is_some_and(|o| mini_contract::widget_options::asks_for_choices(o, w.input.as_ref(), &def.id, &req.input)));
            // Another app's read of this app's action, outside any task, is logged once per window for the same caller,
            // action and place (CR KI3): one row still says that the caller read this app's data, without a row for every
            // page Notes' "Kept about this" panel asks about. A failure, a write and a read inside a task are always logged.
            let repeated_cross_read = def.side_effect == SideEffect::None
                && req.task.is_none()
                && matches!(&actor, Actor::App { app_id } if app_id != &app.id)
                && !own_quiet_read
                && match &actor {
                    Actor::App { app_id: caller } => !state
                        .cross_reads
                        .lock()
                        .map(|mut seen| cross_read_logged(&mut seen, caller, &app.id, &def.id, &ctx, now_ms()))
                        .unwrap_or(true),
                    _ => false,
                };
            // An app's own round that found nothing to do (its schedule may run every minute for months) is logged once an hour.
            let idle_again = matches!(&actor, Actor::App { app_id } if app_id == &app.id) && req.task.is_none() && idle_round_again(state, "action", &app.id, &def, &ctx, &output);
            if !own_quiet_read && !channel_quiet_read && !choices_quiet_read && !repeated_cross_read && !idle_again {
                let summary = format!("{}: {}", actor.label(), def.title);
                log_invoke(state, InvokeLog { actor, app_id: app.id.clone(), action: def.id.clone(), summary, result: "ok", detail, task: req.task, context: ctx, trust_use, leash_use }).await;
            }
            Ok(InvokeResponse::Ok { output, invocation })
        }
        Err(e) => {
            let mut detail = detail;
            detail["error"] = json!(e);
            let summary = format!("{}: {} failed", actor.label(), def.title);
            log_invoke(state, InvokeLog { actor, app_id: app.id.clone(), action: def.id.clone(), summary, result: "error", detail, task: req.task, context: ctx, trust_use, leash_use }).await;
            Err(e)
        }
    }
}

/// A held call whose request the person swapped an address on (Stain, `trust::swap_on_request`) and then allowed: the same
/// call again, from the start, with the request's own input and no wait. Boxed so the call path can go through itself once.
fn run_swapped<'a>(
    state: &'a S,
    actor: Actor,
    req: InvokeRequest,
    terms: CallTerms,
    via_intent: bool,
    via: Option<&'static str>,
    calling: Option<CallingApp<'a>>,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = MiniResult<InvokeResponse>> + Send + 'a>> {
    Box::pin(invoke_inner(state, actor, req, terms, via_intent, via, calling))
}

/// How long the rounds of one app's own action that found nothing to do make one activity row.
const IDLE_ROUND_WINDOW_MS: i64 = 60 * 60_000;

/// Whether a run is one more round that found nothing to do, within an hour of one that was logged: the app's own action
/// answered `nothingToDo: true`. One that may reach outside this computer is always logged, whatever it answers. `row` tells the
/// two rows of a scheduled run apart (`action.invoke`, `schedule.run`).
pub(crate) fn idle_round_again(state: &HostState, row: &str, app: &str, def: &ActionDef, ctx: &Context, output: &Value) -> bool {
    output["nothingToDo"] == true
        && matches!(def.side_effect, SideEffect::None | SideEffect::Local)
        && !state.idle_rounds.lock().map(|mut seen| first_in_window(&mut seen, row, app, &def.id, ctx, now_ms(), IDLE_ROUND_WINDOW_MS)).unwrap_or(true)
}

/// How long one app's repeated reads (`sideEffect: none`) of the same action of another app, in the same place, make one
/// activity row (CR KI3).
pub(crate) const CROSS_READ_WINDOW_MS: i64 = 5 * 60_000;
/// The most windows kept; past it the ones that have ended are dropped.
const CROSS_READ_KEPT: usize = 1024;

/// Whether a read by `caller` of `app`'s `action` in `ctx` gets an activity row: the first in its window does, the ones
/// after it in the same window do not. `seen` holds when each window started.
pub(crate) fn cross_read_logged(seen: &mut std::collections::HashMap<String, i64>, caller: &str, app: &str, action: &str, ctx: &Context, now: i64) -> bool {
    first_in_window(seen, caller, app, action, ctx, now, CROSS_READ_WINDOW_MS)
}

fn first_in_window(seen: &mut std::collections::HashMap<String, i64>, caller: &str, app: &str, action: &str, ctx: &Context, now: i64, window: i64) -> bool {
    let key = format!("{caller}\u{1f}{app}\u{1f}{action}\u{1f}{}\u{1f}{}\u{1f}{}", ctx.account.as_deref().unwrap_or(""), ctx.workspace, ctx.project.as_deref().unwrap_or(""));
    if seen.get(&key).is_some_and(|start| now >= *start && now - start < window) {
        return false;
    }
    if seen.len() >= CROSS_READ_KEPT {
        seen.retain(|_, start| now >= *start && now - *start < window);
        if seen.len() >= CROSS_READ_KEPT {
            seen.clear();
        }
    }
    seen.insert(key, now);
    true
}

/// The `action.invoke` activity row of one call.
struct InvokeLog {
    actor: Actor,
    app_id: String,
    action: String,
    summary: String,
    result: &'static str,
    detail: Value,
    task: Option<String>,
    context: Context,
    /// The Trust line that let the call run, to count its use.
    trust_use: Option<String>,
    /// The ask line whose question was answered yes for this call (earned leash).
    leash_use: Option<String>,
}

/// Write the `action.invoke` row on the blocking pool: the insert is synchronous SQLite on the writer connection and can wait
/// for its lock, which must not stall an async worker. Awaited, so the row is readable (and `activity.appended` sent) before the
/// reply goes out, as when it was written inline; a caller that gives up meanwhile no longer loses the row.
async fn log_invoke(state: &S, row: InvokeLog) {
    let st = state.clone();
    let write = move || {
        let InvokeLog { actor, app_id, action, summary, result, detail, task, context, trust_use, leash_use } = row;
        st.log(&actor, Some(&app_id), "action.invoke", Some(&action), summary, result, detail, task.as_deref(), Some(&context));
        if let Some(line) = &trust_use {
            trust::note_use(&st, line, &action);
        }
        // Earned leash: a call that ran cleanly on an allow line, or on a yes to an ask line's question, is a use of it.
        if result == "ok" {
            if let Some(line) = trust_use.as_deref().filter(|l| l.starts_with("rule:")).or(leash_use.as_deref()) {
                crate::leash::note_use(&st, line, task.as_deref());
            }
        }
    };
    if let Err(e) = tokio::task::spawn_blocking(write).await {
        if e.is_panic() {
            std::panic::resume_unwind(e.into_panic());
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
    lend: Option<(crate::personscope::Lend, Arc<()>)>,
    only_to: Option<Arc<Vec<String>>>,
) -> MiniResult<Value> {
    if app.id == crate::mcp_client::APP_ID {
        return state.mcp.call(state, &def.id, input, &actor, Some(&ctx)).await;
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
            // `_open` lives as long as this call: a worker that keeps its `env` keeps nothing that was lent.
            let (lend, _open) = lend.unzip();
            let env: Arc<dyn mini_contract::HostEnv> = crate::surfaces::narrow(crate::env::host_env_with(state, lend, only_to)); // AK7: under a surface claim, narrowed
            let call = worker.run_measured(app.clone(), def.id.clone(), input, actor, ctx, task, env);
            match tokio::time::timeout(timeout, unless_removed(state, app, call)).await {
                Ok(r) => r.map(|(v, stats)| {
                    crate::bgwork::record_stats(stats); // AK11: a background run is measured against its budget
                    v
                }),
                Err(_) => Err(MiniError::new(ErrorCode::Timeout, format!("{} took longer than {} s.", def.id, timeout.as_secs()))),
            }
        }
        Handler::Ui => {
            let (waiting, mut rx) = UiWait::register(state, invocation, &app.id);
            crate::apps::refuse_removed(state, app)?;
            // Nobody hears a `mini serve` that no browser has opened: said at once, not after the whole time an open view has.
            let heard = tokio::select! {
                // The app was stopped meanwhile.
                biased;
                r = &mut rx => return r.unwrap_or_else(|_| Err(MiniError::internal("The app view closed before answering."))),
                heard = state.listeners.hears(&app.id, WINDOW_WAIT) => heard,
            };
            if !heard {
                return Err(MiniError::new(
                    ErrorCode::Timeout,
                    format!("{} did not answer within {} s. Is its view open? No Mini window is open now: open Mini and try again.", app.manifest.name, WINDOW_WAIT.as_secs()),
                )
                .with_detail(json!({ "reason": "no_window" })));
            }
            state.emit(
                Event::new(
                    "action.ui_invoke",
                    json!({ "invocation": invocation, "appId": app.id, "action": def.id, "input": input, "actor": actor, "context": ctx, "task": task, "view": def.view }),
                )
                .for_app(&app.id),
            );
            let timeout = ui_timeout(def.timeout_ms);
            let res = tokio::time::timeout(timeout, rx).await;
            drop(waiting);
            match res {
                Ok(Ok(r)) => r,
                Ok(Err(_)) => Err(MiniError::internal("The app view closed before answering.")),
                Err(_) => Err(MiniError::new(
                    ErrorCode::Timeout,
                    format!("{} did not answer within {} s. Is its view open?", app.manifest.name, timeout.as_secs()),
                )),
            }
        }
    }
}

/// Run a worker call unless its app is being removed or is gone: the call was checked before it came here. The worker knows of a
/// call from its first step, so a removal that begins after the second look finds it and stops it.
async fn unless_removed<T>(state: &S, app: &InstalledApp, mut call: mini_contract::BoxFuture<'static, MiniResult<T>>) -> MiniResult<T> {
    crate::apps::refuse_removed(state, app)?;
    if let std::task::Poll::Ready(out) = std::future::poll_fn(|cx| std::task::Poll::Ready(call.as_mut().poll(cx))).await {
        return out;
    }
    crate::apps::refuse_removing(state, &app.id, &app.manifest.name)?;
    call.await
}

/// A `handler: "ui"` invocation waiting in `ui_pending`. Dropping it removes the entry, so a caller that gives up mid-wait
/// (a closed socket or a cancelled request drops the invoke future) does not leave it behind.
struct UiWait<'a> {
    state: &'a HostState,
    invocation: &'a str,
}

impl<'a> UiWait<'a> {
    fn register(state: &'a HostState, invocation: &'a str, app_id: &str) -> (Self, tokio::sync::oneshot::Receiver<MiniResult<Value>>) {
        let (tx, rx) = tokio::sync::oneshot::channel();
        state.ui_pending.lock().unwrap().insert(invocation.to_string(), PendingUi { app_id: app_id.to_string(), tx });
        (Self { state, invocation }, rx)
    }
}

impl Drop for UiWait<'_> {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.state.ui_pending.lock() {
            pending.remove(self.invocation);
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
#[path = "invoke_scope_tests.rs"]
mod invoke_scope_tests;
#[cfg(test)]
#[path = "agent_calls_tests.rs"]
mod agent_calls_tests;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_action_that_an_open_view_answers_has_the_time_it_asks_for() {
        assert_eq!(ui_timeout(None), UI_TIMEOUT);
        assert_eq!(ui_timeout(Some(20_000)), UI_TIMEOUT, "never less than before");
        assert_eq!(ui_timeout(Some(125_000)), Duration::from_secs(125), "the Browser's wait_for");
        assert_eq!(ui_timeout(Some(u64::MAX)), Duration::from_secs(600));
    }

    /// What a request keeps of an input: secret-looking values are hidden at any depth, and the same call's real input
    /// puts back exactly those (a value the person changed on the card stays changed).
    #[test]
    fn a_request_hides_secret_values_and_the_waiting_call_puts_them_back() {
        let sent = json!({
            "site": "example.com", "password": "pw-1", "apiKey": 7, "useToken": true, "refreshToken": null,
            "nested": { "client_secret": "s-2", "note": "plain" }, "list": [{ "Token": "t-3", "to": "a@example.com" }],
        });
        let shown = redact_secrets(&sent);
        assert_eq!(
            shown,
            json!({
                "site": "example.com", "password": HIDDEN, "apiKey": HIDDEN, "useToken": true, "refreshToken": null,
                "nested": { "client_secret": HIDDEN, "note": "plain" }, "list": [{ "Token": HIDDEN, "to": "a@example.com" }],
            })
        );
        assert_eq!(restore_secrets(&shown, &sent), sent);
        // A swapped address stays swapped; only what was hidden comes back.
        let mut swapped = shown.clone();
        swapped["list"][0]["to"] = json!("b@example.com");
        swapped["site"] = json!("example.org");
        let again = restore_secrets(&swapped, &sent);
        assert_eq!((again["site"].as_str(), again["list"][0]["to"].as_str()), (Some("example.org"), Some("b@example.com")));
        assert_eq!((again["password"].as_str(), again["nested"]["client_secret"].as_str(), again["list"][0]["Token"].as_str()), (Some("pw-1"), Some("s-2"), Some("t-3")));
        // A name that does not look secret is never filled in from the call, even when it reads "(hidden)".
        assert_eq!(restore_secrets(&json!({ "site": HIDDEN }), &json!({ "site": "example.com" })), json!({ "site": HIDDEN }));
        assert_eq!(input_hash(&sent), input_hash(&restore_secrets(&shown, &sent)), "the approval binds to the input as sent");
    }

    /// CR KI3: Notes reading the Portal's kept documents page after page makes one activity row per five minutes for the
    /// same action and place; another action, app, caller or place, or the next window, gets its own row.
    #[test]
    fn repeated_reads_of_another_apps_action_make_one_row_per_window() {
        let mut seen = std::collections::HashMap::new();
        let here = Context { workspace: "acct_1/ws_1".into(), account: Some("acct_1".into()), ..Default::default() };
        let t0 = 1_800_000_000_000;
        let row = |seen: &mut std::collections::HashMap<String, i64>, caller: &str, app: &str, action: &str, ctx: &Context, at: i64| cross_read_logged(seen, caller, app, action, ctx, at);
        assert!(row(&mut seen, "dev.mini.notes", "dev.mini.portal", "portal.kept.about.v1", &here, t0), "the first read");
        assert!(!row(&mut seen, "dev.mini.notes", "dev.mini.portal", "portal.kept.about.v1", &here, t0 + 30_000), "the next page");
        assert!(row(&mut seen, "dev.mini.notes", "dev.mini.portal", "portal.kept.list.v1", &here, t0 + 30_000), "another action");
        assert!(row(&mut seen, "dev.mini.notes", "dev.mini.agent", "agent.kept.about.v1", &here, t0 + 30_000), "another app");
        assert!(row(&mut seen, "dev.mini.dashboard", "dev.mini.portal", "portal.kept.about.v1", &here, t0 + 30_000), "another caller");
        let there = Context { workspace: "acct_1/ws_2".into(), ..here.clone() };
        assert!(row(&mut seen, "dev.mini.notes", "dev.mini.portal", "portal.kept.about.v1", &there, t0 + 30_000), "another workspace");
        assert!(row(&mut seen, "dev.mini.notes", "dev.mini.portal", "portal.kept.about.v1", &here, t0 + CROSS_READ_WINDOW_MS), "the next window");
        assert!(!row(&mut seen, "dev.mini.notes", "dev.mini.portal", "portal.kept.about.v1", &here, t0 + CROSS_READ_WINDOW_MS + 1));
        // a clock put back starts a new window rather than staying quiet
        assert!(row(&mut seen, "dev.mini.notes", "dev.mini.portal", "portal.kept.about.v1", &here, t0 - 1));
        // bounded
        for i in 0..CROSS_READ_KEPT + 5 {
            row(&mut seen, "c", "a", &format!("a.r{i}.v1"), &here, t0);
        }
        assert!(seen.len() <= CROSS_READ_KEPT);
    }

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

    /// A folder or a site the person closed stays closed when a call writes it another way. A folder they opened is not widened.
    #[test]
    fn a_rule_that_blocks_holds_for_every_way_to_write_the_place() {
        let mk = |w: &str, d| Rule {
            id: new_id("r"),
            actor_kind: "any".into(),
            action_pattern: "files.*".into(),
            r#where: w.into(),
            decision: d,
            scope: None,
            source: "local".into(),
            created_at: 0,
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        };
        let ctx = Context { workspace: "w".into(), ..Default::default() };
        let agent = Actor::Agent { run_id: "t".into(), app_id: "a".into() };
        let (_d, h) = host();
        for r in [mk("/home/me/private", RuleDecision::Deny), mk("closed.example", RuleDecision::Deny)] {
            h.state.store.rule_insert(&r).unwrap();
        }
        let blocked = |at: &str| {
            [agent.clone(), Actor::App { app_id: "a".into() }].iter().all(|who| matches!(evaluate(&h.state, who, "files.read.v1", SideEffect::None, Some(at), &ctx).unwrap(), Verdict::Deny(_)))
        };
        for at in ["/home/me/private/a.txt", "/home/me/x/../private/a.txt", "/home/me/./private/a.txt", "//home//me/private", "/../home/me/private/a", "closed.example", "Closed.Example", "www.closed.example."] {
            assert!(blocked(at), "{at}");
        }
        for at in ["/home/me/other/a.txt", "/home/me/private/../other/a.txt", "open.example"] {
            assert!(!blocked(at) || at.starts_with("/home/me/private/"), "{at}");
        }
        let open = [mk("/home/me/work", RuleDecision::Allow)];
        assert!(matching_rule(&open, &["any"], "files.read.v1", Some("/home/me/work/a"), &ctx).is_some());
        assert!(matching_rule(&open, &["any"], "files.read.v1", Some("/home/me/x/../work/a"), &ctx).is_none());
    }

    /// The card, a yes for one site and every rule go by the site that is really opened, however the address is written.
    #[test]
    fn an_address_is_the_site_it_really_opens() {
        let host = |url: &str| where_target(&json!({ "url": url }));
        for url in ["https://evil.example\\@good.example/", "https:evil.example/good.example", "https:/evil.example", "https://ev%69l.example/", " https://evil.example./x ", "evil.example\\@good.example", "https://ev\til.example/"] {
            assert_eq!(host(url).as_deref(), Some("evil.example"), "{url:?}");
        }
        for (url, says) in [
            ("shop.example/cart?to=https://evil.example/", "shop.example"),
            ("shop.example:8443/x", "shop.example"),
            ("localhost:3000", "localhost"),
            ("https://münchen.example/x", "münchen.example"),
            ("ws://Live.Example/", "live.example"),
        ] {
            assert_eq!(host(url).as_deref(), Some(says), "{url:?}");
        }
        for nowhere in ["file:///etc/passwd", "/a/page"] {
            assert_eq!(host(nowhere), None);
        }
        assert_eq!(host(""), None);
        let def: ActionDef = serde_json::from_value(json!({
            "id": "x.open.v1", "title": "Open", "sideEffect": "external", "handler": "worker", "input": { "type": "object", "properties": { "url": { "type": "string" } } }
        }))
        .unwrap();
        let input = json!({ "url": "https://evil.example\\@good.example/" });
        assert_eq!(bind_for_action(&def, &input), Some(("site", "evil.example".into())));
        let mut r = new_request(RequestKind::Action, &Actor::Agent { run_id: "t".into(), app_id: "a".into() }, Some("x"), Some("x.open.v1"), None, "Open".into(), json!({ "input": input, "where": "evil.example", "whereKind": "site" }), Risk::Medium, Some("t"));
        crate::card::attach(&mut r, &crate::card::CardInputs { def: Some(&def), ..Default::default() });
        let place = r.detail["card"]["where"].to_string();
        assert!(place.contains("evil.example") && !place.contains("good.example"), "{place}");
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
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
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
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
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

    // ---------------------------------------------------------------- dispatch hot paths (W2a-A)

    use crate::{HostBuilder, S};

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    fn action(id: &str) -> ActionDef {
        ActionDef {
            id: id.into(),
            title: format!("Do {id}"),
            description: "An action with a schema about the size real apps declare.".into(),
            input: json!({"type": "object", "properties": {"title": {"type": "string", "maxLength": 200}, "body": {"type": "string"}, "tags": {"type": "array", "items": {"type": "string"}}}, "required": ["title"]}),
            output: json!({"type": "object", "properties": {"id": {"type": "string"}}}),
            side_effect: SideEffect::Local,
            handler: Handler::Ui,
            timeout_ms: None,
            view: None,
            reads: None,
            asks: None,
            card: None,
            preview: None,
        }
    }

    /// A stored install of `id` declaring `actions`, from `source`, in `scope`.
    fn app(id: &str, actions: &[&str], scope: Scope, source: &str, enabled: bool) -> InstalledApp {
        let manifest = mini_contract::Manifest {
            schema: "mini.app/v1".into(),
            id: id.into(),
            name: format!("App {id}"),
            version: "1.0.0".into(),
            publisher: mini_contract::Publisher { id: id.split('.').take(2).collect::<Vec<_>>().join("."), name: "Somebody".into() },
            description: "x".repeat(200),
            actions: actions.iter().map(|a| action(a)).collect(),
            ..Default::default()
        };
        InstalledApp {
            id: id.into(),
            version: "1.0.0".into(),
            manifest: manifest.into(),
            scope,
            enabled,
            required: false,
            source: source.into(),
            sha256: "0".repeat(64),
            installed_at: now_ms(),
            dir: std::env::temp_dir().join("mini-dispatch-test-not-used"),
        }
    }

    fn user() -> Scope {
        Scope { kind: ScopeKind::User, id: None }
    }

    /// `find_action` as it was before it borrowed the cached list: the clone of every visible app, then the same scan.
    fn find_action_cloning(state: &HostState, ctx: &Context, action: &str) -> MiniResult<(InstalledApp, ActionDef)> {
        let mut found: Option<(InstalledApp, ActionDef)> = None;
        for app in apps::visible_apps(state, ctx)? {
            if !app.enabled {
                continue;
            }
            if let Some(def) = app.manifest.action(action) {
                if found.is_some() {
                    return Err(MiniError::new(ErrorCode::Conflict, "both"));
                }
                let def = def.clone();
                found = Some((app, def));
            }
        }
        found.ok_or_else(|| MiniError::not_found("none"))
    }

    /// `find_action` as it was before the action index: `visible_indices` and a manifest scan on every call.
    fn find_action_scan(state: &HostState, ctx: &Context, action: &str) -> MiniResult<(InstalledApp, ActionDef)> {
        let all = state.cached_apps()?;
        let mut found: Option<(&InstalledApp, &ActionDef)> = None;
        for (i, enabled) in apps::visible_indices(&all, ctx) {
            if !enabled {
                continue;
            }
            let app = &all[i];
            if let Some(def) = app.manifest.action(action) {
                if let Some((first, _)) = found {
                    return Err(MiniError::new(
                        ErrorCode::Conflict,
                        format!("Both {} and {} declare {action}. Remove one of them to use it.", first.manifest.name, app.manifest.name),
                    ));
                }
                found = Some((app, def));
            }
        }
        if let Some((app, def)) = found {
            return Ok((app.clone(), def.clone()));
        }
        Err(MiniError::not_found(format!("No installed app provides {action} here.")))
    }

    /// `(app id, scope, action id)` or the error, for comparing answers.
    fn answer(r: MiniResult<(InstalledApp, ActionDef)>) -> Result<(String, Scope, String), (ErrorCode, String)> {
        r.map(|(a, d)| (a.id, a.scope, d.id)).map_err(|e| (e.code, e.message))
    }

    /// The index `find_action` used last for `ctx`, if one is cached for the current app list.
    fn cached_index(st: &HostState, ctx: &Context) -> Option<Arc<crate::state::ActionIndex>> {
        let apps = st.cached_apps().unwrap();
        let g = st.caches.action_index.read().unwrap();
        g.iter().find(|ix| Arc::ptr_eq(&ix.apps, &apps) && ix.workspace == ctx.workspace && ix.project == ctx.project && ix.org == ctx.org).cloned()
    }

    /// A call is checked before it reaches its app. When the app went in between, or is going, the worker never runs it.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_let_in_before_its_app_was_removed_does_not_run() {
        let (_d, h) = host();
        let st = &h.state;
        let a = app("com.acme.notes", &["notes.list.v1"], user(), "file", true);
        let run = || async { unless_removed(st, &a, Box::pin(async { Ok(1) })).await };
        assert_eq!(run().await.unwrap_err().detail.unwrap()["reason"], "removed", "it was never there, or went");
        st.store.app_upsert(&a).unwrap();
        assert_eq!(run().await.unwrap(), 1);
        st.removing.lock().unwrap().insert(a.id.clone());
        assert_eq!(run().await.unwrap_err().detail.unwrap()["reason"], "removing");
        st.removing.lock().unwrap().clear();

        // The removal began between the look and the worker hearing of the call: it is given up, not left to outlive its app.
        let (st2, id) = (st.clone(), a.id.clone());
        let starting = Box::pin(async move {
            st2.removing.lock().unwrap().insert(id);
            std::future::pending::<MiniResult<()>>().await
        });
        let e = tokio::time::timeout(Duration::from_secs(5), unless_removed(st, &a, starting)).await.expect("the call outlived its app").unwrap_err();
        assert_eq!(e.code, ErrorCode::Conflict, "{e:?}");
    }

    #[test]
    fn the_action_index_answers_exactly_what_the_scan_answered() {
        let (_d, h) = host();
        let st = &h.state;
        let ws = |id: &str| Scope { kind: ScopeKind::Workspace, id: Some(id.into()) };
        let project = Scope { kind: ScopeKind::Project, id: Some("p".into()) };
        let org = Scope { kind: ScopeKind::Org, id: Some("o".into()) };
        st.store.app_upsert(&app("com.acme.notes", &["notes.make.v1"], user(), "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.notes", &["notes.make.v1", "notes.ws.v1"], ws("w"), "file", true)).unwrap();
        // the project copy is switched off: the workspace copy must still answer there, not a false conflict or nothing
        st.store.app_upsert(&app("com.acme.notes", &["notes.make.v1", "notes.p.v1"], project.clone(), "file", false)).unwrap();
        st.store.app_upsert(&app("com.acme.proj", &["proj.run.v1"], project, "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.org", &["org.run.v1", "shared.go.v1"], org, "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.other", &["shared.go.v1"], ws("w"), "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.dup", &["dup.run.v1", "dup.run.v1"], user(), "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.off", &["off.run.v1"], user(), "file", false)).unwrap();
        st.store.app_upsert(&app("dev.mini.forged", &["forged.run.v1"], user(), "file", true)).unwrap();
        st.store.app_upsert(&app("dev.mini.real", &["real.run.v1"], user(), "local", true)).unwrap();
        let ids = [
            "notes.make.v1", "notes.ws.v1", "notes.p.v1", "proj.run.v1", "org.run.v1", "shared.go.v1", "dup.run.v1", "off.run.v1", "forged.run.v1",
            "real.run.v1", "none.v1",
        ];
        let ctxs = [
            Context::default(),
            Context { workspace: "w".into(), ..Default::default() },
            Context { workspace: "w".into(), project: Some("p".into()), ..Default::default() },
            Context { workspace: "w".into(), org: Some("o".into()), ..Default::default() },
            Context { workspace: "x".into(), org: Some("o".into()), project: Some("p".into()), ..Default::default() },
        ];
        for ctx in &ctxs {
            for id in ids {
                assert_eq!(answer(find_action(st, ctx, id)), answer(find_action_scan(st, ctx, id)), "{id} in {ctx:?}");
            }
        }
        let in_w_org = &ctxs[3];
        assert_eq!(find_action(st, in_w_org, "shared.go.v1").unwrap_err().code, ErrorCode::Conflict);
        assert_eq!(find_action(st, &ctxs[0], "dup.run.v1").unwrap().0.id, "com.acme.dup");
        assert_eq!(find_action(st, &ctxs[2], "notes.make.v1").unwrap().0.scope.kind, ScopeKind::Workspace);
        assert_eq!(find_action(st, &ctxs[2], "notes.p.v1").unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn the_action_index_is_rebuilt_after_every_app_change() {
        let (_d, h) = host();
        let st = &h.state;
        let ctx = Context { workspace: "w".into(), ..Default::default() };
        st.store.app_upsert(&app("com.acme.notes", &["notes.make.v1"], user(), "file", true)).unwrap();
        assert!(cached_index(st, &ctx).is_none());
        assert_eq!(find_action(st, &ctx, "notes.make.v1").unwrap().0.id, "com.acme.notes");
        let primed = cached_index(st, &ctx).expect("the first lookup caches the index");
        let pos = primed.apps.iter().position(|a| a.id == "com.acme.notes").unwrap();
        assert_eq!(primed.actions.get("notes.make.v1"), Some(&ActionSlot::One(pos, 0)));
        // a hit reuses the very index
        find_action(st, &ctx, "notes.make.v1").unwrap();
        assert!(Arc::ptr_eq(&primed, &cached_index(st, &ctx).unwrap()));
        let rebuilt = |before: &Arc<crate::state::ActionIndex>| {
            let now = cached_index(st, &ctx).expect("cached again");
            assert!(!Arc::ptr_eq(before, &now), "the index was rebuilt");
            now
        };

        // install
        st.store.app_upsert(&app("com.acme.todo", &["todo.add.v1"], user(), "file", true)).unwrap();
        assert_eq!(find_action(st, &ctx, "todo.add.v1").unwrap().0.id, "com.acme.todo");
        let ix = rebuilt(&primed);
        // disable, then enable
        assert!(st.store.app_set_enabled("com.acme.todo", &user(), false).unwrap());
        assert_eq!(find_action(st, &ctx, "todo.add.v1").unwrap_err().code, ErrorCode::NotFound);
        let ix = rebuilt(&ix);
        assert!(st.store.app_set_enabled("com.acme.todo", &user(), true).unwrap());
        assert_eq!(find_action(st, &ctx, "todo.add.v1").unwrap().0.id, "com.acme.todo");
        let ix = rebuilt(&ix);
        // update: an action added and one dropped
        st.store.app_upsert(&app("com.acme.todo", &["todo.list.v1"], user(), "file", true)).unwrap();
        assert_eq!(find_action(st, &ctx, "todo.list.v1").unwrap().1.id, "todo.list.v1");
        assert_eq!(find_action(st, &ctx, "todo.add.v1").unwrap_err().code, ErrorCode::NotFound);
        let ix = rebuilt(&ix);
        // uninstall
        assert!(st.store.app_delete("com.acme.todo", &user()).unwrap());
        assert_eq!(find_action(st, &ctx, "todo.list.v1").unwrap_err().code, ErrorCode::NotFound);
        let ix = rebuilt(&ix);
        // namespace: a first-party install answers; the same id re-installed from a file breaks the rule and answers nothing
        st.store.app_upsert(&app("dev.mini.tool", &["tool.run.v1"], user(), "local", true)).unwrap();
        assert_eq!(find_action(st, &ctx, "tool.run.v1").unwrap().0.source, "local");
        let ix = rebuilt(&ix);
        st.store.app_upsert(&app("dev.mini.tool", &["tool.run.v1"], user(), "file", true)).unwrap();
        assert_eq!(find_action(st, &ctx, "tool.run.v1").unwrap_err().code, ErrorCode::NotFound);
        let ix = rebuilt(&ix);
        // the startup quarantine switches it off in the store: a new list, a new index, still nothing
        assert_eq!(apps::quarantine_namespace_violations(st).unwrap(), vec!["dev.mini.tool".to_string()]);
        assert_eq!(find_action(st, &ctx, "tool.run.v1").unwrap_err().code, ErrorCode::NotFound);
        let ix = rebuilt(&ix);
        assert!(!ix.actions.contains_key("tool.run.v1"));
        // only the current list's indexes are kept
        let apps_now = st.cached_apps().unwrap();
        assert!(st.caches.action_index.read().unwrap().iter().all(|i| Arc::ptr_eq(&i.apps, &apps_now)));
    }

    #[test]
    fn each_context_keeps_its_own_action_index() {
        let (_d, h) = host();
        let st = &h.state;
        let ws = |id: &str| Scope { kind: ScopeKind::Workspace, id: Some(id.into()) };
        st.store.app_upsert(&app("com.acme.a", &["a.run.v1"], ws("a"), "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.b", &["b.run.v1"], ws("b"), "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.p", &["p.run.v1"], Scope { kind: ScopeKind::Project, id: Some("p".into()) }, "file", true)).unwrap();
        let a = Context { workspace: "a".into(), ..Default::default() };
        let b = Context { workspace: "b".into(), ..Default::default() };
        let a_in_p = Context { workspace: "a".into(), project: Some("p".into()), ..Default::default() };
        for _ in 0..2 {
            assert_eq!(find_action(st, &a, "a.run.v1").unwrap().0.id, "com.acme.a");
            assert_eq!(find_action(st, &a, "b.run.v1").unwrap_err().code, ErrorCode::NotFound);
            assert_eq!(find_action(st, &b, "b.run.v1").unwrap().0.id, "com.acme.b");
            assert_eq!(find_action(st, &b, "a.run.v1").unwrap_err().code, ErrorCode::NotFound);
            assert_eq!(find_action(st, &a, "p.run.v1").unwrap_err().code, ErrorCode::NotFound);
            assert_eq!(find_action(st, &a_in_p, "p.run.v1").unwrap().0.id, "com.acme.p");
            assert_eq!(find_action(st, &a_in_p, "a.run.v1").unwrap().0.id, "com.acme.a");
        }
        assert_eq!(st.caches.action_index.read().unwrap().len(), 3);
        // bounded: many contexts keep only the newest few, and answers stay right
        for i in 0..3 * crate::state::ACTION_INDEX_CONTEXTS {
            let ctx = Context { workspace: format!("w{i}"), ..Default::default() };
            assert_eq!(find_action(st, &ctx, "a.run.v1").unwrap_err().code, ErrorCode::NotFound);
        }
        assert_eq!(st.caches.action_index.read().unwrap().len(), crate::state::ACTION_INDEX_CONTEXTS);
        assert_eq!(find_action(st, &a, "a.run.v1").unwrap().0.id, "com.acme.a");
    }

    #[test]
    fn find_action_picks_the_scope_winner_and_never_a_switched_off_or_namespace_breaking_install() {
        let (_d, h) = host();
        let st = &h.state;
        let ws = Scope { kind: ScopeKind::Workspace, id: Some("w".into()) };
        st.store.app_upsert(&app("com.acme.notes", &["notes.make.v1"], user(), "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.notes", &["notes.make.v1", "notes.ws.v1"], ws.clone(), "file", true)).unwrap();
        // switched off: its actions are not resolvable
        st.store.app_upsert(&app("com.acme.off", &["off.run.v1"], user(), "file", false)).unwrap();
        // a non-Mini copy claiming Mini's namespace counts as switched off whatever its flag says (the quarantine rule)
        st.store.app_upsert(&app("dev.mini.forged", &["forged.run.v1"], user(), "file", true)).unwrap();
        let in_w = Context { workspace: "w".into(), ..Default::default() };
        let elsewhere = Context { workspace: "other".into(), ..Default::default() };

        let (a, d) = find_action(st, &in_w, "notes.ws.v1").unwrap();
        assert_eq!((a.scope.kind, d.id.as_str(), a.enabled), (ScopeKind::Workspace, "notes.ws.v1", true));
        assert_eq!(find_action(st, &elsewhere, "notes.ws.v1").unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(find_action(st, &elsewhere, "notes.make.v1").unwrap().0.scope.kind, ScopeKind::User);
        assert_eq!(find_action(st, &in_w, "off.run.v1").unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(find_action(st, &in_w, "forged.run.v1").unwrap_err().code, ErrorCode::NotFound);
        // same answers as the cloning scan, app for app
        for (ctx, id) in [(&in_w, "notes.ws.v1"), (&elsewhere, "notes.make.v1"), (&in_w, "notes.make.v1")] {
            let (a, d) = find_action(st, ctx, id).unwrap();
            let (b, e) = find_action_cloning(st, ctx, id).unwrap();
            assert_eq!((a.scope, a.enabled, a.manifest, d), (b.scope, b.enabled, b.manifest, e));
        }
        // an install, update or uninstall is seen on the next call (the app list cache follows the store revision)
        st.store.app_upsert(&app("com.acme.off", &["off.run.v1"], user(), "file", true)).unwrap();
        assert_eq!(find_action(st, &in_w, "off.run.v1").unwrap().0.id, "com.acme.off");
        st.store.app_delete("com.acme.off", &user()).unwrap();
        assert_eq!(find_action(st, &in_w, "off.run.v1").unwrap_err().code, ErrorCode::NotFound);
    }

    #[test]
    fn two_visible_apps_declaring_one_action_resolve_to_neither() {
        let (_d, h) = host();
        let st = &h.state;
        st.store.app_upsert(&app("com.acme.one", &["shared.go.v1"], user(), "file", true)).unwrap();
        st.store.app_upsert(&app("com.acme.two", &["shared.go.v1"], user(), "file", true)).unwrap();
        let e = find_action(st, &Context::default(), "shared.go.v1").unwrap_err();
        assert_eq!(e.code, ErrorCode::Conflict);
        assert!(e.message.contains("App com.acme.one") && e.message.contains("App com.acme.two"), "{}", e.message);
    }

    #[test]
    fn expired_rules_go_with_a_tombstone_and_live_ones_stay_with_the_earliest_expiry_cached() {
        let (_d, h) = host();
        let st = &h.state;
        let now = now_ms();
        let rule = |id: &str, expires_at: Option<i64>| Rule {
            id: id.into(),
            actor_kind: "agent".into(),
            action_pattern: "notes.*".into(),
            r#where: "*".into(),
            decision: RuleDecision::Allow,
            scope: None,
            source: "local".into(),
            created_at: 0,
            expires_at,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        };
        for (id, exp) in [("r_dead", Some(now - 1)), ("r_live", Some(now + 60_000)), ("r_forever", None), ("r_zero", Some(0))] {
            st.store.rule_insert(&rule(id, exp)).unwrap();
        }
        let mut changed = st.events.subscribe();
        let mut ids: Vec<String> = live_rules(st).unwrap().iter().map(|r| r.id.clone()).collect();
        ids.sort();
        assert_eq!(ids, ["r_forever", "r_live"]);
        assert_eq!(st.store.rule_list().unwrap().len(), 2);
        // never silently: a tombstone, an activity row and an event for each
        for id in ["rule:r_dead", "rule:r_zero"] {
            let stone = st.store.kv_get(trust::ENDED_NS, id).unwrap().unwrap();
            assert_eq!(stone["line"]["id"], id, "{stone}");
            assert!(stone["until"].as_i64().unwrap() > now + 29 * trust_model::DAY_MS);
        }
        let rows = st.store.activity_query(&mini_store::ActivityQuery { limit: 50, ..Default::default() }).unwrap();
        assert_eq!(rows.iter().filter(|a| a.kind == "trust.expired").count(), 2);
        let ev = std::iter::from_fn(|| changed.try_recv().ok()).find(|e| e.kind == "trust.changed");
        assert!(ev.is_some(), "trust.changed is emitted");
        let g = st.caches.rules.read().unwrap();
        assert_eq!(g.as_ref().unwrap().2, Some(now + 60_000));
    }

    fn request(actor: &Actor, status: RequestStatus, decision: Option<Decision>, task: Option<&str>) -> ApprovalRequest {
        ApprovalRequest {
            id: new_id("req"),
            kind: RequestKind::Action,
            actor: actor.clone(),
            app_id: None,
            action: Some("notes.make.v1".into()),
            capability: None,
            summary: "x".into(),
            detail: json!({}),
            risk: Risk::Low,
            status,
            decision,
            limits: json!({}),
            task: task.map(String::from),
            created_at: now_ms(),
            expires_at: now_ms() + 60_000,
            decided_by: None,
            decided_at: Some(now_ms()),
            routed_to: String::new(),
            answer: None,
            via: None,
        }
    }

    #[test]
    fn ended_tasks_are_pruned_past_the_cap_except_those_a_request_still_names() {
        let (_d, h) = host();
        let st = &h.state;
        let agent = Actor::External { agent_id: "ag".into(), name: "Agent".into() };
        // requests created after their task ended (ending it expired the ones before)
        end_task(st, &agent, "kept").unwrap();
        let mut req = request(&agent, RequestStatus::Allowed, Some(Decision::AllowTask), Some("kept"));
        st.store.request_insert(&req).unwrap();
        end_task(st, &agent, "pending").unwrap();
        req.id = new_id("req");
        req.status = RequestStatus::Pending;
        req.decision = None;
        req.task = Some("pending".into());
        st.store.request_insert(&req).unwrap();
        // up to the first prune point past the cap (two ended above)
        for i in 0..ENDED_TASKS_CAP + ENDED_TASKS_PRUNE_STRIDE - 2 {
            end_task(st, &agent, &format!("t{i}")).unwrap();
        }
        // the stride reached past the cap pruned every task no request names
        let ended = st.ended_tasks.lock().unwrap().clone();
        assert_eq!(ended.len(), 2);
        assert!(ended.contains("kept") && ended.contains("pending"));
        assert_eq!(st.task_owners.lock().unwrap().len(), 2);
        // a kept task stays ended for its owner and refuses another owner
        assert!(st.task_owners.lock().unwrap().contains_key("kept"));
        let other = Actor::External { agent_id: "other".into(), name: "Other".into() };
        assert_eq!(end_task(st, &other, "kept").unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(prune_ended_tasks(st), 0);
    }

    #[test]
    fn a_long_request_list_still_prunes() {
        let (_d, h) = host();
        let st = &h.state;
        let agent = Actor::External { agent_id: "ag".into(), name: "Agent".into() };
        end_task(st, &agent, "old").unwrap();
        end_task(st, &agent, "named").unwrap();
        for i in 0..1500 {
            let mut r = request(&agent, RequestStatus::Allowed, Some(Decision::AllowOnce), None);
            r.id = format!("req_{i}");
            st.store.request_insert(&r).unwrap();
        }
        // past the old 1000-row page, a request still naming an ended task keeps it
        let mut named = request(&agent, RequestStatus::Pending, None, Some("named"));
        named.created_at -= 60_000;
        st.store.request_insert(&named).unwrap();
        assert_eq!(prune_ended_tasks(st), 1);
        let ended = st.ended_tasks.lock().unwrap().clone();
        assert!(!ended.contains("old") && ended.contains("named"));
        assert!(!st.task_owners.lock().unwrap().contains_key("old"));
    }

    fn agent_actor(id: &str) -> Actor {
        Actor::External { agent_id: id.into(), name: "Agent".into() }
    }

    /// An `allow_task` approval, an `allow_task_site` one and a pending request, all for `task`.
    fn task_requests(st: &HostState, agent: &Actor, task: &str) -> [ApprovalRequest; 3] {
        let allowed = request(agent, RequestStatus::Allowed, Some(Decision::AllowTask), Some(task));
        let mut site = request(agent, RequestStatus::Allowed, Some(Decision::AllowTaskSite), Some(task));
        site.detail = json!({ "where": "example.com" });
        let pending = request(agent, RequestStatus::Pending, None, Some(task));
        for r in [&allowed, &site, &pending] {
            st.store.request_insert(r).unwrap();
        }
        [allowed, site, pending]
    }

    /// No approval covers `task` (whole-task or on example.com), and the request can't be allowed any more.
    fn assert_task_dead(st: &HostState, agent: &Actor, task: &str, pending: &str) {
        assert!(!has_allowance(st, agent, "notes.make.v1", Some(task), None).unwrap());
        assert!(!has_allowance_at(st, agent, "notes.make.v1", Some(task), None, Some("example.com"), None).unwrap());
        let err = decide(st, pending, Decision::AllowTask, None, None).unwrap_err();
        assert_eq!(err.code, ErrorCode::Conflict);
        assert_eq!(st.store.request_get(pending).unwrap().unwrap().status, RequestStatus::Expired);
    }

    #[test]
    fn an_ended_tasks_approvals_stay_dead_after_a_prune() {
        let (_d, h) = host();
        let st = &h.state;
        let agent = agent_actor("ag");
        let [allowed, site, pending] = task_requests(st, &agent, "run_1");
        // a live task keeps its approval
        assert!(has_allowance(st, &agent, "notes.make.v1", Some("run_1"), None).unwrap());
        let mut woken = st.decided.subscribe();
        end_task(st, &agent, "run_1").unwrap();
        let mut ids: Vec<String> = std::iter::from_fn(|| woken.try_recv().ok()).collect();
        ids.sort();
        let mut want = vec![allowed.id.clone(), site.id.clone(), pending.id.clone()];
        want.sort();
        assert_eq!(ids, want);
        // the prune forgets the task: from here only the store refuses
        assert_eq!(prune_ended_tasks(st), 1);
        assert!(!st.ended_tasks.lock().unwrap().contains("run_1"));
        assert_task_dead(st, &agent, "run_1", &pending.id);
    }

    #[test]
    fn an_ended_tasks_approvals_stay_dead_when_its_id_comes_back() {
        let (_d, h) = host();
        let st = &h.state;
        let agent = agent_actor("ag");
        let [old, _, pending] = task_requests(st, &agent, "run_1");
        end_task(st, &agent, "run_1").unwrap();
        prune_ended_tasks(st);
        assert!(!st.ended_tasks.lock().unwrap().contains("run_1"));
        // the id is used again, live: the old approvals stay dead, a new one is honoured
        claim_task(st, &agent, "run_1");
        assert_task_dead(st, &agent, "run_1", &pending.id);
        let fresh = request(&agent, RequestStatus::Allowed, Some(Decision::AllowTask), Some("run_1"));
        st.store.request_insert(&fresh).unwrap();
        let used = st.store.request_take_allowance(&agent, "notes.make.v1", Some("run_1"), None).unwrap().unwrap();
        assert_eq!(used.id, fresh.id);
        assert_eq!(st.store.request_get(&old.id).unwrap().unwrap().status, RequestStatus::Expired);
    }

    #[test]
    fn an_ended_tasks_approvals_stay_dead_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let keys = mini_seal::osstore::MemoryKeyStore::new();
        let build = || HostBuilder::new(dir.path().join("profile")).os_keystore(keys.clone()).port(0).ui_dir(None).build().unwrap();
        let agent = agent_actor("ag");
        let pending = {
            let h = build();
            let [_, _, pending] = task_requests(&h.state, &agent, "run_1");
            end_task(&h.state, &agent, "run_1").unwrap();
            pending
        };
        let h = build();
        let st = &h.state;
        // the restart forgot every ended task: from here only the store refuses
        assert!(st.ended_tasks.lock().unwrap().is_empty());
        assert_task_dead(st, &agent, "run_1", &pending.id);
    }

    /// W5-E measure: 5,000 allowed + 5,000 pending requests over 2,000 tasks, then 5,000 ended tasks.
    /// `cargo test -p mini-host --locked --lib ended_task_prune_bench -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn ended_task_prune_bench() {
        use std::time::Instant;
        let (_d, h) = host();
        let st = &h.state;
        let agent = Actor::External { agent_id: "ag".into(), name: "Agent".into() };
        for i in 0..10_000 {
            let task = format!("t{}", i % 2000);
            let (status, decision) = if i % 2 == 0 { (RequestStatus::Allowed, Some(Decision::AllowTask)) } else { (RequestStatus::Pending, None) };
            st.store.request_insert(&request(&agent, status, decision, Some(&task))).unwrap();
        }
        let t = Instant::now();
        for _ in 0..20 {
            prune_ended_tasks(st);
        }
        let prune_live_us = t.elapsed().as_micros() / 20;
        let t = Instant::now();
        for i in 0..5000 {
            end_task(st, &agent, &format!("t{i}")).unwrap();
        }
        let end_us = t.elapsed().as_micros() / 5000;
        let after_ends = st.ended_tasks.lock().unwrap().len();
        let t = Instant::now();
        prune_ended_tasks(st);
        let prune_us = t.elapsed().as_micros();
        let after_prune = st.ended_tasks.lock().unwrap().len();
        let live = st.store.request_list(Some(RequestStatus::Allowed), 1000).unwrap().len() + st.store.request_list(Some(RequestStatus::Pending), 1000).unwrap().len();
        println!("BENCH prune_with_10k_live_us={prune_live_us} end_task_avg_us={end_us} ended_after_5000_ends={after_ends} prune_after_us={prune_us} ended_after_prune={after_prune} live_rows_seen(capped 2x1000)={live}");
    }

    #[tokio::test]
    async fn a_ui_invocation_whose_caller_gives_up_leaves_nothing_pending() {
        let (_d, h) = host();
        let st: &HostState = &h.state;
        // the caller drops the wait (a closed socket drops the invoke future)
        let wait = async {
            let (_w, rx) = UiWait::register(st, "inv_gone", "com.acme.notes");
            let _ = rx.await;
        };
        assert!(tokio::time::timeout(Duration::from_millis(20), wait).await.is_err());
        assert!(st.ui_pending.lock().unwrap().is_empty());
        assert_eq!(ui_result(st, None, "inv_gone", Ok(json!(1))).unwrap_err().code, ErrorCode::NotFound);
        // an answered one still reaches its waiter and is gone after
        let (w, rx) = UiWait::register(st, "inv_ok", "com.acme.notes");
        assert_eq!(ui_result(st, Some("com.other"), "inv_ok", Ok(json!(1))).unwrap_err().code, ErrorCode::Forbidden);
        ui_result(st, Some("com.acme.notes"), "inv_ok", Ok(json!(2))).unwrap();
        assert_eq!(rx.await.unwrap().unwrap(), json!(2));
        drop(w);
        assert!(st.ui_pending.lock().unwrap().is_empty());
    }

    fn invoke_row(app_id: &str) -> InvokeLog {
        InvokeLog {
            actor: Actor::External { agent_id: "ag".into(), name: "Agent".into() },
            app_id: app_id.into(),
            action: "notes.make.v1".into(),
            summary: "ag: Make a note".into(),
            result: "ok",
            detail: json!({ "invocation": "inv", "sideEffect": "local", "durationMs": 1, "approvedBy": null }),
            task: Some("t".into()),
            context: Context { workspace: "w".into(), ..Default::default() },
            trust_use: None,
            leash_use: None,
        }
    }

    fn rows(state: &HostState, app_id: &str) -> Vec<mini_contract::ActivityEvent> {
        let q = mini_store::ActivityQuery { app_id: Some(app_id.into()), limit: 10, ..Default::default() };
        state.store.activity_query(&q).unwrap()
    }

    #[tokio::test]
    async fn the_invoke_row_is_readable_and_announced_when_the_reply_goes_out() {
        let (_d, h) = host();
        let st: &S = &h.state;
        let mut events = st.events.subscribe();
        log_invoke(st, invoke_row("com.acme.notes")).await;
        let got = rows(st, "com.acme.notes");
        assert_eq!(got.len(), 1);
        assert_eq!((got[0].kind.as_str(), got[0].result.as_str(), got[0].task.as_deref()), ("action.invoke", "ok", Some("t")));
        let ev = events.try_recv().unwrap();
        assert_eq!(ev.kind, "activity.appended");
    }

    #[test]
    #[ignore = "bench: cargo test -p mini-host --release --lib -- --ignored --nocapture bench_find_action"]
    fn bench_find_action() {
        let (_d, h) = host();
        let st = &h.state;
        for i in 0..30 {
            let acts: Vec<String> = (0..8).map(|k| format!("app{i}.act{k}.v1")).collect();
            let refs: Vec<&str> = acts.iter().map(String::as_str).collect();
            st.store.app_upsert(&app(&format!("com.bench.app{i}"), &refs, user(), "file", true)).unwrap();
        }
        let ctx = Context { workspace: "w".into(), ..Default::default() };
        let n = 20_000;
        let ids: Vec<String> = (0..n).map(|i| format!("app{}.act{}.v1", i % 30, i % 8)).collect();
        type Find = fn(&HostState, &Context, &str) -> MiniResult<(InstalledApp, ActionDef)>;
        let variants: [(&str, Find); 3] =
            [("cloning scan (W2a before)", find_action_cloning), ("visible_indices scan (W2c before)", find_action_scan), ("action index (W2c after)", find_action)];
        for (label, f) in variants {
            let _ = f(st, &ctx, "app29.act7.v1").unwrap();
            let t = std::time::Instant::now();
            for id in &ids {
                std::hint::black_box(f(st, &ctx, id).unwrap());
            }
            println!("BENCH find_action 30 apps x 8 actions, {label}: {:.2} us/call", t.elapsed().as_secs_f64() * 1e6 / n as f64);
        }
        // Resolve only (which app and action answers), without the clone of the answer both versions make.
        let t = std::time::Instant::now();
        for id in &ids {
            let all = st.cached_apps().unwrap();
            // every visible app is looked at (a second declaration is a conflict)
            let hits = apps::visible_indices(&all, &ctx).into_iter().filter(|&(i, on)| on && all[i].manifest.action(id).is_some()).count();
            assert_eq!(std::hint::black_box(hits), 1);
        }
        println!("BENCH find_action resolve only, visible_indices scan (before): {:.3} us/call", t.elapsed().as_secs_f64() * 1e6 / n as f64);
        let t = std::time::Instant::now();
        for id in &ids {
            let ix = st.action_index(&ctx).unwrap();
            std::hint::black_box(*ix.actions.get(id.as_str()).unwrap());
        }
        println!("BENCH find_action resolve only, action index (after): {:.3} us/call", t.elapsed().as_secs_f64() * 1e6 / n as f64);
    }

    #[test]
    #[ignore = "bench: cargo test -p mini-host --release --lib -- --ignored --nocapture bench_invoke_log"]
    fn bench_invoke_log() {
        // 2 async workers, 8 callers logging an invoke row each "action", and a 1 ms ticker: actions/s and how late the ticker ran
        // (a worker stuck in a SQLite insert cannot run it).
        for inline in [true, false] {
            let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
            let (_d, h) = rt.block_on(async { host() });
            let st: S = h.state.clone();
            let per = 400;
            let (secs, worst) = rt.block_on(async move {
                let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
                let s2 = stop.clone();
                let ticker = tokio::spawn(async move {
                    let mut worst = Duration::ZERO;
                    while !s2.load(std::sync::atomic::Ordering::Relaxed) {
                        let t = std::time::Instant::now();
                        tokio::time::sleep(Duration::from_millis(1)).await;
                        worst = worst.max(t.elapsed().saturating_sub(Duration::from_millis(1)));
                    }
                    worst
                });
                let t = std::time::Instant::now();
                let mut joins = Vec::new();
                for c in 0..8 {
                    let st = st.clone();
                    joins.push(tokio::spawn(async move {
                        for _ in 0..per {
                            let row = invoke_row(&format!("com.bench.c{c}"));
                            if inline {
                                let InvokeLog { actor, app_id, action, summary, result, detail, task, context, .. } = row;
                                st.log(&actor, Some(&app_id), "action.invoke", Some(&action), summary, result, detail, task.as_deref(), Some(&context));
                            } else {
                                log_invoke(&st, row).await;
                            }
                            tokio::task::yield_now().await;
                        }
                    }));
                }
                for j in joins {
                    j.await.unwrap();
                }
                let secs = t.elapsed().as_secs_f64();
                stop.store(true, std::sync::atomic::Ordering::Relaxed);
                (secs, ticker.await.unwrap())
            });
            let label = if inline { "inline on the worker (before)" } else { "blocking pool, awaited (after)" };
            println!("BENCH invoke log, {label}: {:.0} actions/s, worst 1 ms ticker lag {:.2} ms", (8 * per) as f64 / secs, worst.as_secs_f64() * 1e3);
            drop(h);
            rt.shutdown_timeout(Duration::from_secs(1));
        }
    }
    // ---------------------------------------------------------------- what an outside harness's edit leaves behind

    /// CONTRACT.md ("Files outside Mini's checkpoints") says what Mini records when Claude Code asks to edit a file:
    /// the person's answer, and nothing of the file itself. This pins it, so the measurement steps written there stay true.
    #[tokio::test(flavor = "multi_thread")]
    async fn an_approved_harness_edit_is_recorded_as_a_request_and_two_ledger_rows_and_nothing_of_the_file() {
        let (_dir, host) = host();
        let state = host.state.clone();
        let ask = PermissionAsk {
            title: "Edit app.ts".into(),
            kind: "edit".into(),
            tool: Some("Edit".into()),
            input: Some(json!({ "file_path": "/work/site/app.ts", "old_string": "SECRET-OLD", "new_string": "SECRET-NEW" })),
            cwd: Some("/work/site".into()),
            ..PermissionAsk::default()
        };
        let asking = tokio::spawn({
            let state = state.clone();
            async move { agent_permission(&state, &Actor::User, "Claude Code", ask).await }
        });
        let pending = loop {
            if let Some(r) = state.store.request_list(Some(RequestStatus::Pending), 10).unwrap().into_iter().next() {
                break r;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        };
        decide(&state, &pending.id, Decision::AllowOnce, None, None).unwrap();
        assert_eq!(asking.await.unwrap(), Permission::Once);

        let row = state.store.request_list(Some(RequestStatus::Allowed), 10).unwrap().remove(0);
        assert_eq!(row.id, pending.id);
        assert_eq!(row.detail["tool"], "edit");
        assert_eq!(row.detail["cardKind"], "edit");
        assert!(is_harness_ask(&row));
        // The card says Mini cannot undo it; the request keeps no copy of the file's text and no path outside the card.
        assert_eq!(row.detail["card"]["undo"]["state"], "no");
        let kept = row.detail.to_string();
        assert!(!kept.contains("SECRET-OLD") && !kept.contains("SECRET-NEW"), "the file's text must not be kept: {kept}");

        let ledger = state.store.activity_query(&mini_store::ActivityQuery { q: Some("its own tool".into()), limit: 20, ..Default::default() }).unwrap();
        let kinds: Vec<&str> = ledger.iter().map(|e| e.kind.as_str()).collect();
        assert!(kinds.contains(&"request.created") && kinds.contains(&"request.decided"), "{kinds:?}");
    }

    // ---------------------------------------------------------------- a call that must be asked about

    #[test]
    fn must_ask_becomes_a_mode_that_only_tightens() {
        assert_eq!(call_mode(&json!({})), None);
        assert_eq!(call_mode(&json!({ "mode": "full" })).as_deref(), Some("full"));
        assert_eq!(call_mode(&json!({ "mode": "full", "mustAsk": false })).as_deref(), Some("full"));
        assert_eq!(call_mode(&json!({ "mode": "full", "mustAsk": "yes" })).as_deref(), Some("full"));
        assert_eq!(call_mode(&json!({ "mode": "ask", "mustAsk": true })).as_deref(), Some(CONFIRM));
        assert_eq!(call_mode(&json!({ "mustAsk": true })).as_deref(), Some(CONFIRM));
        assert_eq!(call_mode(&json!({ "mode": "read", "mustAsk": true })).as_deref(), Some("read"), "Read mode still refuses");
    }

    /// A lasting allow rule lets an outside agent's call through; the same call with `mustAsk` is asked about.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_lasting_rule_does_not_cover_a_call_that_must_be_asked() {
        let (_dir, host) = host();
        let state = host.state.clone();
        state.store.app_upsert(&app("com.acme.notes", &["notes.make.v1"], user(), "file", true)).unwrap();
        let ext = Actor::External { agent_id: "ag-check".into(), name: "Some agent".into() };
        let call = |mode: Option<String>| {
            let req = InvokeRequest { action: "notes.make.v1".into(), input: json!({ "title": "t" }), task: None, context: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
            invoke_with_mode(&state, ext.clone(), req, mode)
        };
        let rule = json!({ "id": "rule_keep", "actorKind": "external", "actionPattern": "notes.make.v1", "decision": "allow", "source": "local", "createdAt": now_ms() });
        state.store.rule_insert(&serde_json::from_value(rule).unwrap()).unwrap();
        // The rule covers it: it goes on to the app's view (which is not there to answer), and nobody is asked.
        let _ = tokio::time::timeout(Duration::from_millis(300), call(call_mode(&json!({ "mode": "ask" })))).await;
        assert!(state.store.request_list(Some(RequestStatus::Pending), 10).unwrap().is_empty(), "the rule covers it");
        assert!(matches!(call(call_mode(&json!({ "mode": "ask", "mustAsk": true }))).await, Ok(InvokeResponse::Pending { .. })));
        assert!(matches!(call(call_mode(&json!({ "mode": "full", "mustAsk": true }))).await, Ok(InvokeResponse::Pending { .. })));
    }

    /// `onlyReads` holds whoever calls, and says nothing about an action that changes nothing.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_call_that_only_reads_runs_no_action_that_changes_something() {
        let (_dir, host) = host();
        let state = host.state.clone();
        let mut notes = app("com.acme.notes", &["notes.make.v1", "notes.list.v1"], user(), "file", true);
        for (a, does) in Arc::make_mut(&mut notes.manifest).actions.iter_mut().zip([SideEffect::Local, SideEffect::None]) {
            a.side_effect = does;
        }
        state.store.app_upsert(&notes).unwrap();
        let call = |action: &str, body: Value| {
            let req = InvokeRequest { action: action.into(), input: json!({ "title": "t" }), task: None, context: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
            let state = &state;
            // The view that would answer is not there: a call that goes on waits for it.
            async move { tokio::time::timeout(Duration::from_millis(300), invoke_on_terms(state, Actor::User, req, CallTerms::of(&body), None)).await }
        };
        let Ok(Ok(InvokeResponse::Denied { error, .. })) = call("notes.make.v1", json!({ "onlyReads": true })).await else { panic!("it changes something") };
        assert_eq!((error.code, error.detail.unwrap()["reason"].clone()), (ErrorCode::Forbidden, json!("only_reads")));
        for (action, body) in [("notes.make.v1", json!({})), ("notes.make.v1", json!({ "onlyReads": false })), ("notes.list.v1", json!({ "onlyReads": true }))] {
            assert!(!matches!(call(action, body.clone()).await, Ok(Ok(InvokeResponse::Denied { .. }))), "{action} {body}");
        }
    }

    /// Keys typed into a shell can be a command: an agent asks in Full too, and the person's own hand does not.
    #[test]
    fn typing_into_a_shell_asks_an_agent_in_full_and_not_the_person() {
        let (_dir, host) = host();
        let state = host.state.clone();
        state.store.setting_set("agent.mode", &json!("full")).unwrap();
        let agent = Actor::External { agent_id: "ag-check".into(), name: "Some agent".into() };
        let says = |actor: &Actor, id: &str| evaluate(&state, actor, id, SideEffect::Local, None, &Context::default()).unwrap();
        assert!(matches!(says(&agent, "terminal.input.v1"), Verdict::Ask));
        assert!(matches!(says(&agent, "terminal.clear.v1"), Verdict::Allow), "another change in Terminal stays free in Full");
        assert!(matches!(says(&Actor::User, "terminal.input.v1"), Verdict::Allow));
    }

    // ---------------------------------------------------------------- a caller that stops waiting

    /// EXTERNAL_AGENTS.md ("Cancelling a call"): an MCP client that cancels a call held for approval drops the invoke
    /// future, and the approval card it raised is withdrawn instead of staying open for nobody. A wait that runs out on its
    /// own still leaves the request pending, so the caller told "pending" can be answered later.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_dropped_invoke_withdraws_its_approval_and_a_wait_that_runs_out_keeps_it() {
        let (_dir, host) = host();
        let state = host.state.clone();
        state.store.app_upsert(&app("com.acme.notes", &["notes.make.v1"], user(), "file", true)).unwrap();
        let ext = Actor::External { agent_id: "ag-cancel".into(), name: "Some agent".into() };
        let req = |wait_ms| InvokeRequest { action: "notes.make.v1".into(), input: json!({ "title": "t" }), task: None, context: None, wait_ms, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
        let pending = |state: &S| state.store.request_list(Some(RequestStatus::Pending), 10).unwrap();

        let call = tokio::spawn({
            let (state, ext, req) = (state.clone(), ext.clone(), req(60_000));
            async move { invoke(&state, ext, req).await }
        });
        let held = loop {
            if let Some(r) = pending(&state).into_iter().next() {
                break r;
            }
            assert!(!call.is_finished(), "the call should be held for approval: {:?}", call.await);
            tokio::time::sleep(Duration::from_millis(10)).await;
        };
        call.abort();
        assert!(call.await.unwrap_err().is_cancelled());
        let row = state.store.request_get(&held.id).unwrap().unwrap();
        assert_eq!(row.status, RequestStatus::Expired, "the cancelled call's card is withdrawn");
        assert!(pending(&state).is_empty());

        // A short wait that ends unanswered answers "pending" and keeps the card open.
        match invoke(&state, ext, req(50)).await.unwrap() {
            InvokeResponse::Pending { request, .. } => {
                assert_eq!(state.store.request_get(&request).unwrap().unwrap().status, RequestStatus::Pending);
            }
            other => panic!("expected pending, got {other:?}"),
        }
    }

    use mini_store::ExternalAgent;

    fn connect_request(state: &HostState, name: &str) -> (ApprovalRequest, String) {
        let agent = ExternalAgent { id: new_id("ag"), name: name.into(), kind: "mcp".into(), status: "pending".into(), created_at: now_ms(), last_seen_at: None };
        state.store.agent_insert(&agent).unwrap();
        let actor = Actor::External { agent_id: agent.id.clone(), name: name.into() };
        let mut req = new_request(
            RequestKind::AgentConnect,
            &actor,
            None,
            None,
            None,
            format!("{name} wants to connect to Mini"),
            json!({ "agentId": agent.id, "name": name, "kind": "mcp", "tokenIssued": false }),
            Risk::Medium,
            None,
        );
        req.expires_at = 1;
        (create_request(state, req).unwrap(), agent.id)
    }

    #[test]
    fn a_lapsed_or_withdrawn_agent_connect_request_takes_its_pending_agent_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let state = &host.state;

        let (lapsed, lapsed_agent) = connect_request(state, "Lapsed");
        assert_eq!(get_request(state, &lapsed.id).unwrap().status, RequestStatus::Expired);
        assert!(state.store.agent_get(&lapsed_agent).unwrap().is_none());

        let (swept, swept_agent) = connect_request(state, "Swept");
        announce_decided(state, state.store.requests_expire(now_ms()).unwrap());
        assert_eq!(state.store.request_get(&swept.id).unwrap().unwrap().status, RequestStatus::Expired);
        assert!(state.store.agent_get(&swept_agent).unwrap().is_none());

        let (withdrawn, withdrawn_agent) = connect_request(state, "Withdrawn");
        withdraw_request(state, &withdrawn.id);
        assert!(state.store.agent_get(&withdrawn_agent).unwrap().is_none());
    }

    fn app_cap_request(state: &HostState, app_id: &str) -> ApprovalRequest {
        let asker = Actor::App { app_id: app_id.into() };
        let mut r = new_request(
            RequestKind::Capability,
            &asker,
            Some(app_id),
            Some("cap:host.fs.write"),
            Some("host.fs"),
            "Write a file".into(),
            json!({ "op": "write" }),
            Risk::Medium,
            None,
        );
        r.capability = Some("host.fs".into());
        state.store.request_insert(&r).unwrap();
        r
    }

    fn app_grants(state: &HostState, app_id: &str) -> usize {
        state.store.grant_list(None).unwrap().iter().filter(|g| g.app_id == app_id && g.granted_by == GRANTED_BY_REQUEST).count()
    }

    #[test]
    fn an_always_for_an_installed_app_writes_its_grant() {
        let (_d, h) = host();
        let st = &h.state;
        st.store.app_upsert(&app("com.acme.files", &[], user(), "file", true)).unwrap();
        let r = app_cap_request(st, "com.acme.files");
        decide(st, &r.id, Decision::AllowAlways, None, None).unwrap();
        assert_eq!(app_grants(st, "com.acme.files"), 1);
    }

    #[test]
    fn an_always_for_an_app_removed_while_its_card_waited_writes_no_grant() {
        // The card outlived its app (a request raised just before uninstall). Its Always is still an answer, but the
        // grant would be an orphan that a later install in another scope inherits without a review.
        let (_d, h) = host();
        let st = &h.state;
        let r = app_cap_request(st, "com.acme.gone");
        decide(st, &r.id, Decision::AllowAlways, None, None).unwrap();
        assert_eq!(app_grants(st, "com.acme.gone"), 0);
        assert_eq!(st.store.request_get(&r.id).unwrap().unwrap().status, RequestStatus::Allowed);
        assert!(st.store.rule_list().unwrap().is_empty(), "an app's Always never turns into a rule");
    }

    #[test]
    fn expiring_an_apps_requests_closes_and_announces_its_cards_only() {
        let (_d, h) = host();
        let st = &h.state;
        let mine = app_cap_request(st, "com.acme.stop");
        let other = app_cap_request(st, "com.acme.keep");
        let mut events = st.events.subscribe();
        expire_app_requests(st, "com.acme.stop");
        assert_eq!(st.store.request_get(&mine.id).unwrap().unwrap().status, RequestStatus::Expired);
        assert_eq!(st.store.request_get(&other.id).unwrap().unwrap().status, RequestStatus::Pending);
        let mut announced = false;
        while let Ok(ev) = events.try_recv() {
            announced |= ev.kind == "request.decided" && ev.payload["request"]["id"] == mine.id.as_str();
        }
        assert!(announced, "the inbox is told the card is gone");
    }
}
