//! Trust (TRUST-HOST.md): the ledger's read model, and revoke and restore. Every yes the host keeps is a line: a rule
//! (`rule:<id>`), an allowed task yes (`req:<id>`, the request row itself) or a capability grant made from a request
//! (`grant:<id>`). Lines are assembled on read from those stores; nothing here is a store of its own except the
//! tombstones (kv `core:trust-revoked`, `core:trust-ended`), the use counts (kv `core:trust-use`) and the vouch records
//! (kv `core:trust-vouch`, `vouch:<requestId>`: a record of one send, never a yes).

use crate::dispatch::GRANTED_BY_REQUEST;
use crate::state::HostState;
use crate::trust_model::{self, DAY_MS};
use mini_contract::{
    new_id, now_ms, ActionKind, Actor, AmountMax, ApprovalRequest, Context, Decision, ErrorCode, Event, Grant, MiniError, MiniResult, RequestStatus, Risk, Rule,
    RuleConstraints, RuleDecision, RuleOrigin, ScopeKind,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// kv namespace of struck lines: `<lineId>` → `{ line, rule | grant, revokedAt, until }`.
pub const REVOKED_NS: &str = "core:trust-revoked";
/// kv namespace of lines that reached their end: `<lineId>` → `{ line, endedAt, until }`.
pub const ENDED_NS: &str = "core:trust-ended";
/// kv namespace of vouch records (moonshots.html#stain): `<requestId>` → `{ line, until }`. A stained call the person vouched
/// for (or washed) and allowed once leaves "Vouched by you from <source>" (or "Washed by you") in the ledger for a day (rule 8: a record that is not a lasting
/// yes still ends). It covers nothing: the send it was for has happened, and the next stained call asks again.
pub const VOUCH_NS: &str = "core:trust-vouch";
/// How long a vouch record stays in the ledger.
pub const VOUCH_MS: i64 = DAY_MS;
/// kv namespace of use counts: `<lineId>` → `{ uses, lastUsedAt }`.
pub const USE_NS: &str = "core:trust-use";
/// kv namespace of where a grant line was made: `<lineId>` → `{ requestId, via }`. A rule keeps its own `createdFrom`; a grant
/// has no field for it, so an "Always" on an app's request is kept here for the line's `createdFrom`.
pub const FROM_NS: &str = "core:trust-from";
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
    /// For a harness line: `claude`, `codex` or `acp`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<String>,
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
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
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
    /// What a line made in the ledger is limited to (a pay line's `amountMax`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub constraints: Option<RuleConstraints>,
    /// Earned leash (TRUST-HOST.md Part 4): the line's level, counters, `because` and any proposal. Only on a person's own
    /// allow or ask rule for the agent or external agents.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub leash: Option<crate::leash::LeashMeta>,
    /// How the yes reaches the host when not from Mini itself: `mcp` for a guest's lines (TRUST-HOST.md Part 5).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub via: Option<String>,
    /// A guest's MCP session timer: the session the yes came from, when it started and when the yes ends with it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<crate::guest::LineSession>,
    /// On an ended line (status `ended`, listed with `?include=ended`): when it ended. Its `expiresAt` is then the end it
    /// reached (for a harness line, which had none, the same time).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<i64>,
    /// Agent IDs (Labs): for a line covering an MCP server configured with `wag`, the IDs Mini issued recently for the
    /// line's agent and that server. Read-only, worked out on read; never a grant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent_ids: Option<LineAgentIds>,
    /// A vouch record (`source: "vouch"`): the sites the text came from, where it went and how many of the send's marked
    /// values the person vouched for, and washed. A record of one send, never a grant.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vouch: Option<LineVouch>,
}

/// What a vouch record says: "Vouched by you from <from>" (or "Washed by you", or both), for the one send to `to`.
/// `count`/`of` are the vouch, left out when the person only washed; `washed` the wash, left out when there was none.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineVouch {
    pub from: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub of: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub washed: Option<mini_contract::StainWashed>,
}

/// One Agent ID Mini issued (from `wag::recent`): who, which scope and workspace, when. Never the grant or its id.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineAgentId {
    /// `agent/<name>`.
    pub agent: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nickname: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workspace: Option<String>,
    /// The server it was for, on a line that covers several servers (`mcp.*`); left out on a one-server line.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server: Option<String>,
    pub at: i64,
}

/// The Agent IDs summary of a ledger line (Labs `labs.agentids`): IDs issued for the line's agent and MCP server.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineAgentIds {
    /// The server, or the servers in words ("tickets and docs", "3 servers") on a line that covers several.
    pub server: String,
    /// On a line that covers several servers (`mcp.*`, `mcp.t*.read`): the `wag` servers it covers, by name.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub servers: Vec<String>,
    /// How many were issued in the last 24 hours (of the 50 most recent Mini keeps).
    pub count_24h: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_issued_at: Option<i64>,
    /// The newest few, newest first (at most [`AGENT_IDS_SHOWN`]).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recent: Vec<LineAgentId>,
}

/// The most recent Agent IDs a line's summary lists.
pub const AGENT_IDS_SHOWN: usize = 5;

/// The MCP servers a line's action covers, by name, among `wag_servers`: the one it names (`mcp.<server>.<tool>`,
/// `mcp.<server>.*`), or every server its pattern matches (`mcp.*`, `mcp.t*.read`). `None` when it is not an MCP line.
fn mcp_servers_of<'a>(action: &str, wag_servers: &'a [String]) -> Option<(Vec<&'a String>, bool)> {
    let rest = action.strip_prefix("mcp.")?;
    let pattern = match rest.split_once('.') {
        Some((server, _)) => server,
        // `mcp.*` (or `mcp.t*`) reaches every tool of the servers it matches.
        None if rest.contains('*') => rest,
        None => return None,
    };
    if pattern.is_empty() {
        return None;
    }
    let several = pattern.contains('*');
    let servers = wag_servers.iter().filter(|s| if several { crate::dispatch::glob_match(pattern, s) } else { s.as_str() == pattern }).collect();
    Some((servers, several))
}

/// Servers in words: "tickets", "tickets and docs", "tickets, docs and wiki", then "4 servers".
fn servers_words(servers: &[&String]) -> String {
    match servers {
        [one] => one.to_string(),
        [a, b] => format!("{a} and {b}"),
        [a, b, c] => format!("{a}, {b} and {c}"),
        _ => format!("{} servers", servers.len()),
    }
}

/// Is a recorded Agent ID (its `agentId`, as `wag::agent_of` makes it) one this line's caller would get?
fn line_agent_matches(who: &LineWho, agent_id: &str) -> bool {
    let actor = match (who.kind.as_str(), who.id.as_deref()) {
        ("agent", Some(id)) => Some(Actor::Agent { app_id: id.into(), run_id: String::new() }),
        ("external", Some(id)) => Some(Actor::External { agent_id: id.into(), name: String::new() }),
        ("app", Some(id)) => Some(Actor::App { app_id: id.into() }),
        _ => None,
    };
    if let Some(a) = actor {
        return crate::wag::agent_of(&a).0 == agent_id;
    }
    let external = agent_id.starts_with("external.");
    let app = agent_id.starts_with("app.");
    match who.kind.as_str() {
        // A rule for the kind of caller: the Mini Agent's apps, every external agent, the person (as Mini) or anyone.
        "agent" => !external && !app && agent_id != "mini",
        "external" => external,
        "user" => agent_id == "mini",
        "any" => true,
        _ => false,
    }
}

/// The Agent IDs summary for `line`, when it covers any of `wag_servers` (servers configured with `wag`): one server it
/// names, or every one its pattern matches (`mcp.*`). `recent` is `wag::recent`, newest first.
pub fn agent_ids_of(line: &TrustLine, wag_servers: &[String], recent: &[Value], now: i64) -> Option<LineAgentIds> {
    let (servers, several) = mcp_servers_of(&line.action, wag_servers)?;
    if servers.is_empty() {
        return None;
    }
    let mine: Vec<&Value> = recent
        .iter()
        .filter(|r| r["server"].as_str().is_some_and(|s| servers.iter().any(|w| w.as_str() == s)))
        .filter(|r| r["agentId"].as_str().is_some_and(|a| line_agent_matches(&line.who, a)))
        .collect();
    let text = |v: &Value| v.as_str().map(String::from);
    Some(LineAgentIds {
        server: servers_words(&servers),
        servers: if several { servers.iter().map(|s| s.to_string()).collect() } else { Vec::new() },
        count_24h: mine.iter().filter(|r| r["at"].as_i64().is_some_and(|at| now - at < DAY_MS)).count() as u32,
        last_issued_at: mine.iter().filter_map(|r| r["at"].as_i64()).max(),
        recent: mine
            .iter()
            .take(AGENT_IDS_SHOWN)
            .map(|r| LineAgentId {
                agent: format!("agent/{}", r["agentId"].as_str().unwrap_or_default()),
                nickname: text(&r["nickname"]),
                scope: text(&r["scope"]),
                workspace: text(&r["workspace"]),
                server: if several { text(&r["server"]) } else { None },
                at: r["at"].as_i64().unwrap_or_default(),
            })
            .collect(),
    })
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
    LineWho { kind: actor_kind.to_string(), name: name.into(), id: None, harness: None }
}

fn who_of_actor(state: &HostState, actor: &Actor) -> LineWho {
    match actor {
        Actor::Agent { app_id, .. } => LineWho { kind: "agent".into(), name: actor.label(), id: Some(app_id.clone()), harness: None },
        Actor::External { agent_id, name } => LineWho { kind: "external".into(), name: name.clone(), id: Some(agent_id.clone()), harness: None },
        Actor::App { app_id } => LineWho { kind: "app".into(), name: crate::app_words::asker(state, actor), id: Some(app_id.clone()), harness: None },
        Actor::User | Actor::System => LineWho { kind: "user".into(), name: "you".into(), id: None, harness: None },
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
pub(crate) fn uses_of(state: &HostState, line_id: &str) -> (Option<u64>, Option<i64>) {
    match state.store.kv_get(USE_NS, line_id) {
        Ok(Some(v)) => (v["uses"].as_u64(), v["lastUsedAt"].as_i64()),
        _ => (None, None),
    }
}

/// A rule keeps no risk: one made from a request shows the risk that request had; any other the lowest its kind can have.
fn rule_line_risk(state: &HostState, rule: &Rule, kind: ActionKind) -> Risk {
    if let Some(risk) = rule.risk {
        return trust_model::risk_for_kind(kind, risk);
    }
    let from = rule.created_from.as_ref().and_then(|o| o.request_id.as_deref());
    match from.and_then(|id| state.store.request_get(id).ok().flatten()) {
        Some(r) => request_risk(&r, kind),
        None => trust_model::rule_risk(kind),
    }
}

/// Was this lasting yes given for less than this call does? An update can make an action reach further than when the person said yes
/// (one that changed a note now sends it), and a yes to one command is none to a riskier one. The second only for a rule made from a request,
/// also once that request is no longer kept: a line made in Settings says that it covers any command, and is asked about as
/// high risk there.
pub(crate) fn rule_is_beneath(state: &HostState, rule: &Rule, def: &mini_contract::ActionDef, input: &Value) -> bool {
    let kind = rule.kind.unwrap_or_else(|| trust_model::kind_of_action(&rule.action_pattern, None));
    let from_request = rule.created_from.as_ref().is_some_and(|o| o.request_id.is_some());
    // A rule for a whole pane keeps the risk it was given at (`guest::pane_covers`).
    if from_request && rule.action_pattern == def.id {
        let asked = rule.created_from.as_ref().and_then(|o| o.request_id.as_deref()).and_then(|id| state.store.request_get(id).ok().flatten());
        let shown = asked.and_then(|r| serde_json::from_value::<mini_contract::SideEffect>(r.detail["sideEffect"].clone()).ok());
        if shown.is_some_and(|shown| def.side_effect > shown) {
            return true;
        }
    }
    kind == ActionKind::Run && from_request && trust_model::command_call_risk(def, input) > rule_line_risk(state, rule, kind)
}

/// The risk a request was decided at: the host's effective risk, and never below its card's.
fn request_risk(r: &ApprovalRequest, kind: ActionKind) -> Risk {
    let risk = trust_model::effective_risk(r, kind);
    crate::card::of(r).map_or(risk, |c| risk.max(c.risk))
}

/// The kind a request was decided as: its card's, else the host's reading.
fn request_kind(r: &ApprovalRequest) -> ActionKind {
    crate::card::of(r).map_or_else(|| trust_model::kind_of(r), |c| c.kind)
}

/// A rule's line.
pub fn line_from_rule(state: &HostState, rule: &Rule, now: i64) -> TrustLine {
    let org = rule.source.strip_prefix("org:").map(String::from);
    let kind = rule.kind.unwrap_or_else(|| trust_model::kind_of_action(&rule.action_pattern.replace('*', ""), None));
    let id = format!("rule:{}", rule.id);
    let (uses, last_used_at) = uses_of(state, &id);
    let legacy = org.is_none() && rule.decision == RuleDecision::Allow && rule.expires_at.is_none() && rule.created_from.is_none();
    // A guest's pane scope names its agent (so Disconnect can reach it), comes over MCP and keeps the session it was given in.
    let agent = crate::guest::rule_agent(rule);
    let (via, session) = match agent {
        Some(_) => {
            let from = rule.created_from.as_ref().and_then(|o| o.request_id.as_deref()).and_then(|id| state.store.request_get(id).ok().flatten());
            (Some("mcp".to_string()), from.and_then(|r| crate::guest::session_of(state, &r, None)))
        }
        None => (None, None),
    };
    let mut line = TrustLine {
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
        who: agent.map_or_else(|| who_of_rule(&rule.actor_kind), |a| crate::guest::who_of_agent(state, a)),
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
        constraints: rule.constraints.clone().filter(|c| !c.is_empty()),
        leash: None,
        via: None,
        session: None,
        ended_at: None,
        agent_ids: None,
        vouch: None,
    };
    line.via = via;
    line.session = session;
    line
}

/// An allowed task yes's line. `None` for a request that is not a task yes.
pub fn line_from_task_yes(state: &HostState, r: &ApprovalRequest, now: i64) -> Option<TrustLine> {
    let end = mini_store::task_yes_end(r)?;
    let task = r.task.clone()?;
    let kind = request_kind(r);
    let bind = &r.detail["bind"];
    let place = match r.decision {
        Some(Decision::AllowTaskWhere) => bind["value"].as_str(),
        Some(Decision::AllowTaskSite) => r.detail["where"].as_str(),
        _ => None,
    }
    .filter(|p| !p.is_empty())
    .unwrap_or("*");
    let revoked_at = r.detail["revokedAt"].as_i64();
    // A task yes an org admin gave in the Portal (TRUST-SPEC.md 5.11) says so: it was given there, not on this Mac.
    let via = r.detail["decidedVia"].as_str().map(String::from).or_else(|| r.decided_by.as_deref().filter(|b| b.starts_with("org:")).map(|_| "portal".to_string()));
    let id = format!("req:{}", r.id);
    let (uses, last_used_at) = uses_of(state, &id);
    // A guest's task yes is its MCP session's: it ends with the session (or its own end), and the line shows the timer.
    let session = crate::guest::session_of(state, r, Some(end));
    let scope_label = if session.is_some() { "This MCP session" } else { "This task" };
    let mcp = session.as_ref().map(|_| "mcp".to_string());
    Some(TrustLine {
        r#ref: LineRef { store: "request".into(), id: r.id.clone() },
        id,
        source: "task".into(),
        decision: RuleDecision::Allow,
        who: who_of_actor(state, &r.actor),
        kind,
        action: r.action.clone().or_else(|| r.capability.clone()).unwrap_or_default(),
        r#where: place.to_string(),
        where_label: where_label(place),
        scope: LineScope { kind: "task".into(), id: Some(task), label: scope_label.into() },
        risk: request_risk(r, kind),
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
        constraints: None,
        leash: None,
        via: mcp,
        session,
        ended_at: None,
        agent_ids: None,
        vouch: None,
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
    let created_from = state.store.kv_get(FROM_NS, &id).ok().flatten().and_then(|v| serde_json::from_value::<RuleOrigin>(v).ok());
    // One own-network address, or one saved key and one server: the line says which.
    let place = crate::net_ask::place_of(g);
    TrustLine {
        r#ref: LineRef { store: "grant".into(), id: g.id.clone() },
        id,
        source: "app".into(),
        decision: g.decision,
        who: LineWho { kind: "app".into(), name, id: Some(g.app_id.clone()), harness: None },
        kind,
        action,
        r#where: place.clone().unwrap_or_else(|| "*".into()),
        ends_with: match g.expires_at {
            Some(_) => Some("time".into()),
            None => place.as_ref().map(|_| "revoke".into()),
        },
        where_label: place.unwrap_or_else(|| "Anywhere".into()),
        scope: LineScope { kind: "everywhere".into(), id: None, label: "Everywhere".into() },
        risk: trust_model::rule_risk(kind),
        given_at: g.created_at,
        given_via: None,
        expires_at: g.expires_at,
        legacy: None,
        revocable: "now".into(),
        locked: None,
        status: status_of(g.expires_at, now, None),
        revoked_at: None,
        created_from,
        uses,
        last_used_at,
        constraints: None,
        leash: None,
        via: None,
        session: None,
        ended_at: None,
        agent_ids: None,
        vouch: None,
    }
}

// ---------------------------------------------------------------- the read model

/// Task yeses are read from requests created this far back: the 8 hour cap plus the longest an admin-routed request
/// may wait before it is decided (24 hours).
const TASK_WINDOW_MS: i64 = mini_contract::TASK_YES_MAX_MS + DAY_MS;

/// Tombstones of `ns`, dropping those past their 30 days.
/// A harness line (TRUST-HOST.md Part 3): a lasting yes a harness keeps for itself, alive while its agent's process runs.
pub(crate) fn line_from_harness(line: &crate::harness::Line) -> TrustLine {
    let g = &line.grant;
    TrustLine {
        id: format!("harness:{}", line.id),
        r#ref: LineRef { store: "harness".into(), id: line.id.clone() },
        source: "harness".into(),
        decision: RuleDecision::Allow,
        who: LineWho { kind: "harness".into(), name: line.agent_name.clone(), id: Some(line.agent_id.clone()), harness: Some(line.harness.into()) },
        kind: g.kind,
        action: g.action.clone(),
        r#where: g.r#where.clone(),
        where_label: where_label(&g.r#where),
        scope: LineScope { kind: "session".into(), id: None, label: "This conversation".into() },
        risk: g.risk,
        given_at: line.given_at,
        given_via: g.via.clone(),
        expires_at: None,
        ends_with: Some("session".into()),
        legacy: None,
        revocable: "end-session".into(),
        locked: None,
        status: status_of(None, 0, line.revoked_at),
        revoked_at: line.revoked_at,
        created_from: Some(RuleOrigin { request_id: Some(g.request_id.clone()), via: g.via.clone() }),
        uses: None,
        last_used_at: None,
        constraints: None,
        leash: None,
        via: None,
        session: None,
        ended_at: None,
        agent_ids: None,
        vouch: None,
    }
}

/// A stained call from the Agent was allowed once after the person vouched for some of its marked values on that step, or
/// washed some: keep "Vouched by you from <source>" (or "Washed by you", or both) in the ledger for [`VOUCH_MS`]. Only a
/// person's own Allow once on Mini makes one (an org admin's decision in the Portal does not), only for a call by an agent
/// running a task (any other caller's counts are dropped when the call comes in), and only once per request. It changes no
/// rule and covers no later call. A wash is kept as the same record (id `vouch:<request>`, source "vouch") with its counts.
pub fn vouched(state: &HostState, r: &ApprovalRequest, now: i64) -> MiniResult<Option<TrustLine>> {
    if r.decision != Some(Decision::AllowOnce) || r.decided_by.as_deref() != Some("user") || !matches!(r.actor, Actor::Agent { .. }) {
        return Ok(None);
    }
    let Some(stain) = r.detail.get("stain").filter(|v| !v.is_null()).and_then(|v| mini_contract::Stain::parse_stored(v).ok()) else { return Ok(None) };
    if stain.vouched.is_none() && stain.washed.is_none() {
        return Ok(None);
    }
    if state.store.kv_get(VOUCH_NS, &r.id)?.is_some() {
        return Ok(None);
    }
    let kind = request_kind(r);
    let place = stain.to.clone().or_else(|| r.detail["where"].as_str().filter(|w| !w.is_empty()).map(String::from)).unwrap_or_else(|| "*".into());
    let until = now + VOUCH_MS;
    let id = format!("vouch:{}", r.id);
    let line = TrustLine {
        id: id.clone(),
        r#ref: LineRef { store: "vouch".into(), id: r.id.clone() },
        source: "vouch".into(),
        decision: RuleDecision::Allow,
        who: who_of_actor(state, &r.actor),
        kind,
        action: r.action.clone().unwrap_or_default(),
        where_label: where_label(&place),
        r#where: place,
        scope: LineScope { kind: "once".into(), id: None, label: "This send only".into() },
        risk: request_risk(r, kind),
        given_at: now,
        given_via: r.detail["decidedVia"].as_str().map(String::from),
        expires_at: Some(until),
        ends_with: Some("time".into()),
        legacy: None,
        revocable: "now".into(),
        locked: None,
        status: status_of(Some(until), now, None),
        revoked_at: None,
        created_from: Some(RuleOrigin { request_id: Some(r.id.clone()), via: r.detail["decidedVia"].as_str().map(String::from) }),
        uses: None,
        last_used_at: None,
        constraints: None,
        leash: None,
        via: None,
        session: None,
        ended_at: None,
        agent_ids: None,
        vouch: Some(LineVouch {
            from: stain.from.clone(),
            to: stain.to.clone(),
            count: stain.vouched.map(|v| v.count),
            of: stain.vouched.map(|v| v.of),
            washed: stain.washed,
        }),
    };
    state.store.kv_set(VOUCH_NS, &r.id, &json!({ "line": line, "until": until }))?;
    state.log(
        &Actor::User,
        r.app_id.as_deref(),
        "trust.vouched",
        r.action.as_deref(),
        format!("{} by you from {}: {}", vouch_words(&stain), stain.from.join(", "), r.summary),
        "ok",
        json!({
            "line": id,
            "from": stain.from,
            "to": stain.to,
            "count": stain.vouched.map(|v| v.count),
            "of": stain.vouched.map(|v| v.of),
            "washed": stain.washed,
            "createdFrom": { "requestId": r.id },
        }),
        r.task.as_deref(),
        None,
    );
    state.emit(Event::new("trust.changed", json!({ "line": id })));
    Ok(Some(line))
}

/// What the person did on a vouch record's send: "Vouched", "Washed" or "Vouched and washed".
fn vouch_words(stain: &mini_contract::Stain) -> &'static str {
    match (stain.vouched.is_some(), stain.washed.is_some()) {
        (true, true) => "Vouched and washed",
        (false, true) => "Washed",
        _ => "Vouched",
    }
}

/// One at a time for the two calls that read a waiting request, change it and write it back whole ([`vouch_on_request`],
/// [`swap_on_request`]): the Agent sends both from one card, and the later write of two that read the same record would
/// put the card's words or its input back as they were.
static REQUEST_REWRITE: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// `actions.invoke/vouched` `{ request, vouched?: { count, of } | null, washed?: { count, of } | null }`: Mini's Agent says
/// how many of a pending stained request's marked values the person vouched for, and washed, on its own card (null for
/// none, after Undo; a count left out stays). Only the app whose agent made the
/// request, while it waits. The request's stain and its card's words change; its flag, its choices and whether it asks
/// never do. The person's Allow once on it then leaves the vouch record ([`vouched`]).
pub fn vouch_on_request(state: &HostState, app_id: &str, args: &Value) -> MiniResult<Value> {
    let id = args["request"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| MiniError::invalid("request is required").with_detail(json!({ "reason": "bad_request" })))?;
    let _one = REQUEST_REWRITE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut r = state.store.request_get(id)?.ok_or_else(|| MiniError::not_found("No such request."))?;
    // The request's own agent: the call was made by this app, as an agent running a task (its `app_id` is the action's app).
    if !matches!(&r.actor, Actor::Agent { app_id: a, .. } if a == app_id) {
        return Err(MiniError::forbidden("Only the agent that made a request can say what was vouched for on it."));
    }
    if r.status != RequestStatus::Pending {
        return Err(MiniError::new(ErrorCode::Conflict, "This request is already decided.").with_detail(json!({ "reason": "decided" })));
    }
    let old = r.detail.get("stain").filter(|v| !v.is_null()).cloned().ok_or_else(|| MiniError::invalid("This request has no stain.").with_detail(json!({ "reason": "not_stained" })))?;
    // Each count given is set (null clears it); one left out stays as it was. A wash pressed on the waiting card changes
    // `washed`, a vouch `vouched`; the Agent sends both.
    if args.get("washed").is_none() && args.get("vouched").is_none() {
        return Err(MiniError::invalid("Give washed or vouched.").with_detail(json!({ "reason": "bad_request" })));
    }
    let mut next = old.clone();
    for key in ["washed", "vouched"] {
        match args.get(key) {
            None => {}
            Some(Value::Null) => {
                if let Value::Object(m) = &mut next {
                    m.remove(key);
                }
            }
            Some(v) => next[key] = v.clone(),
        }
    }
    let parse = |v: &Value| mini_contract::Stain::parse_stored(v).map_err(|m| MiniError::invalid(m).with_detail(json!({ "reason": "bad_stain" })));
    // The parse holds the two counts to the same values, each counted once.
    let (old_stain, stain) = (parse(&old)?, parse(&next)?);
    let mut note = None;
    if let Some(mut card) = crate::card::of(&r) {
        // The own-address words are the host's own; keep them as the card had them.
        let to_self = card.note.as_deref() == Some(crate::card::stain_note(&old_stain, true).as_str());
        card.note = Some(crate::card::stain_note(&stain, to_self));
        note = card.note.clone();
        r.detail["card"] = serde_json::to_value(&card).map_err(|e| MiniError::internal(e.to_string()))?;
    }
    r.detail["stain"] = serde_json::to_value(&stain).map_err(|e| MiniError::internal(e.to_string()))?;
    // Stain's own health check: how long the first vouch on a card took after the card was made (only the first counts).
    let first_vouch = (old_stain.vouched.is_none() && stain.vouched.is_some() && r.detail.get(crate::stain_stats::VOUCH_MS_KEY).is_none() && crate::stain_stats::counts(&r))
        .then(|| (now_ms() - r.created_at).max(0));
    if let Some(ms) = first_vouch {
        r.detail[crate::stain_stats::VOUCH_MS_KEY] = json!(ms);
    }
    if !state.store.request_update(&r)? {
        return Err(MiniError::new(ErrorCode::Conflict, "That request just changed. Try again."));
    }
    if let Some(ms) = first_vouch {
        crate::stain_stats::note_vouch_ms(state, ms, now_ms());
    }
    state.emit(Event::new("request.updated", json!({ "request": r })));
    Ok(json!({ "request": r.id, "note": note }))
}

/// The longest address `actions.invoke/own` takes: a 64-character local part, `@` and a 255-character domain.
const MAX_OWN_ADDRESS: usize = 320;

/// `actions.invoke/own` (TRUST-HOST.md, Stain): is `value` one of the person's own addresses? A narrow check for the Agent's
/// own card, so a person can wash their own address in a personal workspace: the host never lists the addresses. Only the
/// agent that made a pending stained request asks, and only about an address that appears in that request's own call
/// input; any other value answers false, so the op tells nothing about addresses the call doesn't carry. The person's own
/// addresses are the signed-in Portal accounts' addresses (never an organization's domain). Nothing is changed, logged or
/// emitted.
pub fn own_on_request(state: &HostState, app_id: &str, args: &Value) -> MiniResult<Value> {
    let bad = |m: &str| MiniError::invalid(m.to_string()).with_detail(json!({ "reason": "bad_request" }));
    let id = args["request"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| bad("request is required"))?;
    let value = args["value"].as_str().map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| bad("value is required"))?;
    if !looks_like_address(value) {
        return Err(bad("value must be an email address"));
    }
    // ASCII case only, as the accounts' addresses are folded (`card::own_of`): Unicode case folding turns a look-alike
    // such as the Kelvin sign (U+212A) into a plain `k`, and a look-alike is not the person's address.
    let value = value.to_ascii_lowercase();
    let r = state.store.request_get(id)?.ok_or_else(|| MiniError::not_found("No such request."))?;
    if !matches!(&r.actor, Actor::Agent { app_id: a, .. } if a == app_id) {
        return Err(MiniError::forbidden("Only the agent that made a request can ask about it."));
    }
    if r.status != RequestStatus::Pending {
        return Err(MiniError::new(ErrorCode::Conflict, "This request is already decided.").with_detail(json!({ "reason": "decided" })));
    }
    if r.detail.get("stain").is_none_or(Value::is_null) {
        return Err(MiniError::invalid("This request has no stain.").with_detail(json!({ "reason": "not_stained" })));
    }
    if !input_carries(&r.detail["input"], &value) {
        return Ok(json!({ "own": false }));
    }
    let ctx: Context = serde_json::from_value(r.detail["context"].clone()).unwrap_or_default();
    let own = crate::card::own_of(state, &ctx).addresses.iter().any(|a| a.to_ascii_lowercase() == value);
    Ok(json!({ "own": own }))
}

/// `actions.invoke/swap` `{ request, from, to }` (TRUST-HOST.md, Stain): the person picked, on the Agent's own card, one of
/// their own clean addresses (`to`) in place of an address a page gave the call (`from`). The waiting request's input is
/// rewritten (each string token that is `from` becomes `to`, the rest of the string as it was), its card is built again from
/// the new input, and the input hash an `allow_once` binds (TRUST-SPEC 3.1) is the new input's, so an approval only ever
/// covers the call the card now shows. Only the agent that made a pending stained request, only for an address its input
/// carries, and never to an address a page in the same run showed. The stain stays and the card's choices stay Allow once
/// and Don't allow: a swap never makes a stained card less strict. Answers `{ request, note }`.
pub fn swap_on_request(state: &HostState, app_id: &str, args: &Value) -> MiniResult<Value> {
    let id = args["request"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| swap_bad("request is required"))?;
    let (from, to) = (swap_address(args, "from")?, swap_address(args, "to")?);
    let may = |r: &ApprovalRequest| agent_may(r, app_id);
    swap_core(state, id, &from, &to, &SwapGate { off: "actions.invoke has no operation swap.", may: &may, limits: &|_, _, _, _, to| Ok(to.to_string()) })
}

/// `POST /api/v1/requests/{id}/stain-swap` `{ from, to }` (TRUST-HOST.md, Stain, "Send to my address instead"): the same swap
/// as [`swap_on_request`], pressed by the person on Mini's own approval card, for a request whose caller has no card of its
/// own (a guest, an app's agent). The route is the shell's alone (`Caller::need_shell`, as the decide route), never an app's
/// or a guest's. Narrower than the Agent's op: the stain must be one the host found (`foundBy: "host"`) and list `from` as an
/// address in its `values` (`not_marked`), and `to` must be one of the person's own signed-in addresses (`card::own_of`, never
/// an organization's domain; `not_own`), written as the host keeps it. Not for a request of Mini's own Agent, which shows
/// the send on its own card (`agent_card`), nor one the organization routes to its admins. The rest is the op's.
pub fn person_swap(state: &HostState, id: &str, body: &Value) -> MiniResult<Value> {
    let (from, to) = (swap_address(body, "from")?, swap_address(body, "to")?);
    swap_core(state, id, &from, &to, &SwapGate { off: "No such route.", may: &person_may, limits: &person_limits })
}

/// A swap's address argument: one plain address, nothing that splits into more than one token, and no quoted local part.
fn swap_address(args: &Value, key: &str) -> MiniResult<String> {
    let v = args[key].as_str().map(str::trim).filter(|s| !s.is_empty()).ok_or_else(|| swap_bad(&format!("{key} is required")))?;
    if !looks_like_address(v) || v.chars().any(|c| is_token_break(c) || c == '"' || c.is_control()) {
        return Err(swap_bad(&format!("{key} must be an email address")));
    }
    Ok(v.to_string())
}

fn swap_bad(m: &str) -> MiniError {
    MiniError::invalid(m.to_string()).with_detail(json!({ "reason": "bad_request" }))
}

fn swap_refused(m: &str, reason: &str) -> MiniError {
    MiniError::invalid(m.to_string()).with_detail(json!({ "reason": reason }))
}

/// Who may swap on, and undo the swaps of, a waiting stained request, and what more a swap asks of its two addresses: the
/// Agent's capability ops ([`swap_on_request`], [`unswap_on_request`]) and the person's own routes ([`person_swap`],
/// [`person_unswap`]) share everything else.
struct SwapGate<'a> {
    /// The answer with the Stain lab off: the op or the route is then not there.
    off: &'a str,
    /// Refuses a caller that may not change this request.
    may: &'a dyn Fn(&ApprovalRequest) -> MiniResult<()>,
    /// The swap's own limits after the shared checks: refuses a swap, or answers the address to write in place of `from`.
    limits: &'a SwapLimits,
}

/// A swap's own limits ([`SwapGate::limits`]), given the request's context, its stain, `from` and `to`.
type SwapLimits = dyn Fn(&HostState, &Context, &mini_contract::Stain, &str, &str) -> MiniResult<String>;

/// The Agent's ops: only the app whose agent made the request (its `app_id` is the action's app).
fn agent_may(r: &ApprovalRequest, app_id: &str) -> MiniResult<()> {
    if matches!(&r.actor, Actor::Agent { app_id: a, .. } if a == app_id) {
        Ok(())
    } else {
        Err(MiniError::forbidden("Only the agent that made a request can change it."))
    }
}

/// The person's routes: any waiting request the person decides, except one of Mini's own Agent, whose card holds its own swaps
/// (two surfaces rewriting one send would each show a send the other changed).
fn person_may(r: &ApprovalRequest) -> MiniResult<()> {
    if r.routed_to != "user" {
        return Err(MiniError::forbidden("An admin of your organisation decides this request.").with_detail(json!({ "reason": "routed" })));
    }
    if is_mini_agent(&r.actor) {
        return Err(MiniError::forbidden("Mini's Agent shows this send on its own card. Swap the address there.").with_detail(json!({ "reason": "agent_card" })));
    }
    Ok(())
}

/// Is `actor` a run of Mini's own Agent, which has a card of its own for a stained send?
fn is_mini_agent(actor: &Actor) -> bool {
    matches!(actor, Actor::Agent { app_id, .. } if app_id == crate::stain_origins::AGENT_APP)
}

/// The person's swap: only an address the host itself marked on this request, only to one of the person's own signed-in
/// addresses, written as the host keeps it (lower case).
fn person_limits(state: &HostState, ctx: &Context, stain: &mini_contract::Stain, from: &str, to: &str) -> MiniResult<String> {
    let marked = stain.found_by.as_deref() == Some(mini_contract::card::STAIN_FOUND_BY_HOST)
        && stain.values.iter().flatten().any(|v| v.kind == mini_contract::card::StainValueKind::Address && v.value.eq_ignore_ascii_case(from));
    if !marked {
        return Err(swap_refused("Mini did not mark that address on this send.", "not_marked"));
    }
    // ASCII case only, as the accounts' addresses are folded (`card::own_of`): a look-alike is not the person's address.
    let to = to.to_ascii_lowercase();
    if !crate::card::own_of(state, ctx).addresses.contains(&to) {
        return Err(swap_refused("That is not one of your own signed-in addresses.", "not_own"));
    }
    Ok(to)
}

/// The most swaps a request lists in `detail.stainSwapped`; later ones still swap, unlisted.
const MAX_SWAPS_LISTED: usize = mini_contract::card::MAX_STAIN_LISTED;

/// Where a swap lists what it put in place of what (`[{ from, to }]`, `from` in lower case, oldest first), so a surface that
/// did not make the swap (Mini's own card) can say "Swapped for …" on the send; an undo drops the list with the swaps.
const STAIN_SWAPPED: &str = "stainSwapped";

/// The swap itself ([`swap_on_request`], [`person_swap`]), once `from` and `to` are read as plain addresses.
fn swap_core(state: &HostState, id: &str, from: &str, to: &str, gate: &SwapGate<'_>) -> MiniResult<Value> {
    // Swap is part of the Stain lab: with the lab off the operation is not there, as an unknown one is not.
    if !crate::stain_origins::lab_on(state) {
        return Err(MiniError::not_found(gate.off));
    }
    let _one = REQUEST_REWRITE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut r = state.store.request_get(id)?.ok_or_else(|| MiniError::not_found("No such request."))?;
    (gate.may)(&r)?;
    if r.status != RequestStatus::Pending {
        return Err(MiniError::new(ErrorCode::Conflict, "This request is already decided.").with_detail(json!({ "reason": "decided" })));
    }
    let stored = r.detail.get("stain").filter(|v| !v.is_null()).cloned();
    let Some(stored) = stored.filter(|_| r.kind == mini_contract::RequestKind::Action && r.action.is_some()) else {
        return Err(MiniError::invalid("This request has no stain.").with_detail(json!({ "reason": "not_stained" })));
    };
    if from.eq_ignore_ascii_case(to) {
        return Err(swap_refused("from and to are the same address", "same_value"));
    }
    if !input_carries(&r.detail["input"], from) {
        return Err(swap_refused("The request's input does not carry that address.", "not_carried"));
    }
    // An address a page in this run showed is no cleaner than the one it would replace.
    if !crate::stain_origins::found(state, &r.actor, r.task.as_deref(), &json!(to), false, None, None).is_empty() {
        return Err(swap_refused("A web page in this run showed that address.", "stained_value"));
    }
    let mut stain = mini_contract::Stain::parse_stored(&stored).map_err(|m| MiniError::invalid(m).with_detail(json!({ "reason": "bad_stain" })))?;
    let ctx: Context = serde_json::from_value(r.detail["context"].clone()).unwrap_or_default();
    let to = (gate.limits)(state, &ctx, &stain, from, to)?;
    let to = to.as_str();
    let (app, def) = crate::dispatch::find_action(state, &ctx, r.action.as_deref().unwrap_or_default())?;
    let old_input = r.detail["input"].clone();
    let input = swap_tokens(&old_input, from, to);
    // The first swap keeps what it rewrites (the input, the stain, where, whereKind and bind), so Undo
    // ([`unswap_on_request`]) goes back to the call as it was asked in one step; a later swap never overwrites it.
    if r.detail.get(STAIN_BEFORE).is_none_or(Value::is_null) {
        let mut before = serde_json::Map::new();
        for key in ["input", "stain", "where", "whereKind", "bind"] {
            if let Some(v) = r.detail.get(key) {
                before.insert(key.into(), v.clone());
            }
        }
        r.detail[STAIN_BEFORE] = Value::Object(before);
    }
    // The card is built again the way the call first built it (dispatch::invoke_inner): where it reaches, what a task yes
    // would bind to, and the site a single recipient's text would be sent to.
    let target = crate::dispatch::where_for_action(&def, &input);
    let site = crate::dispatch::site_for_action(&def, &input);
    r.detail["where"] = json!(site.clone().or_else(|| target.clone()));
    match &target {
        Some(_) => r.detail["whereKind"] = json!(if site.is_some() { "site" } else { "path" }),
        None => {
            if let Some(m) = r.detail.as_object_mut() {
                m.remove("whereKind");
            }
        }
    }
    let old_bind = crate::dispatch::bind_for_action(&def, &old_input);
    match crate::dispatch::bind_for_action(&def, &input) {
        Some((kind, value)) => r.detail["bind"] = json!({ "kind": kind, "value": value }),
        None => {
            if let Some(m) = r.detail.as_object_mut() {
                m.remove("bind");
            }
        }
    }
    // The stain still names where its page text came from; where a send to the one swapped recipient went, it now goes to
    // the new address's site (or "another site").
    if matches!(&old_bind, Some(("recipient", v)) if v.eq_ignore_ascii_case(from)) {
        stain.to = to.rsplit_once('@').map(|(_, d)| d.to_ascii_lowercase()).filter(|d| mini_contract::card::is_lower_host(d));
    }
    // The swapped address is no longer listed as marked; the other values and their sites stay exactly as the card first
    // named them, so the list never names a site the stain's `from` does not (Undo puts the list back with the rest).
    if let Some(values) = stain.values.take() {
        let kept: Vec<_> = values.into_iter().filter(|v| !v.value.eq_ignore_ascii_case(from)).collect();
        if kept.is_empty() {
            stain.more = None;
        } else {
            stain.values = Some(kept);
        }
    }
    r.detail["input"] = input.clone();
    r.detail["stain"] = serde_json::to_value(&stain).map_err(|e| MiniError::internal(e.to_string()))?;
    let mut listed = r.detail.get(STAIN_SWAPPED).and_then(Value::as_array).cloned().unwrap_or_default();
    if listed.len() < MAX_SWAPS_LISTED {
        listed.push(json!({ "from": from.to_ascii_lowercase(), "to": to }));
        r.detail[STAIN_SWAPPED] = Value::Array(listed);
    }
    // The count goes on from an undone one (`stainUndone`), so a surface that showed a swap the person undid never matches
    // a later swap's count (`dispatch::decide_from_seen`).
    let undone = r.detail.get(STAIN_UNDONE).and_then(Value::as_u64).unwrap_or(0);
    let swaps = r.detail["stainSwaps"].as_u64().unwrap_or(0).max(undone) + 1;
    r.detail["stainSwaps"] = json!(swaps);
    rebuild_card(state, &mut r, &ctx, &app, &def, &stain);
    let note = crate::card::of(&r).and_then(|c| c.note);
    if !state.store.request_update_bound(&r, &crate::dispatch::input_hash(&input))? {
        return Err(MiniError::new(ErrorCode::Conflict, "That request just changed. Try again."));
    }
    state.log(
        &Actor::User,
        r.app_id.as_deref(),
        "trust.swapped",
        r.action.as_deref(),
        format!("Swapped a page's address for one you trust: {}", r.summary),
        "ok",
        json!({ "request": r.id, "count": swaps }),
        r.task.as_deref(),
        Some(&ctx),
    );
    state.emit(Event::new("request.updated", json!({ "request": r })));
    Ok(json!({ "request": r.id, "note": note }))
}

/// Where the first [`swap_on_request`] of a request keeps what it rewrote (`input`, `stain`, and `where`, `whereKind` and
/// `bind` where the request had them), for [`unswap_on_request`].
const STAIN_BEFORE: &str = "stainBefore";

/// The swap count a request had when the person undid its swaps ([`unswap_on_request`]): the next swap counts on from it.
const STAIN_UNDONE: &str = "stainUndone";

/// The card of a request whose input a swap or an undo rewrote, built again the way the call first built it
/// (dispatch::invoke_inner), keeping the Agent ID the card named.
fn rebuild_card(state: &HostState, r: &mut ApprovalRequest, ctx: &Context, app: &mini_contract::InstalledApp, def: &mini_contract::ActionDef, stain: &mini_contract::Stain) {
    let agent_id = crate::card::of(r).and_then(|c| c.agent_id);
    let own = crate::card::own_of(state, ctx);
    let asker = crate::app_words::asker(state, &r.actor);
    let private = r.detail.get("private").and_then(|v| mini_contract::card::PrivateNote::parse(v).ok());
    if let Some(m) = r.detail.as_object_mut() {
        m.remove("card");
    }
    crate::card::attach(r, &crate::card::CardInputs { app: Some(app), def: Some(def), asker: Some(&asker), stain: Some(stain), private: private.as_ref(), own: Some(&own), agent_id, known: None });
}

/// `actions.invoke/unswap` `{ request }` (TRUST-HOST.md, Stain): Undo on the Agent's card for the swaps the person made on a
/// waiting request ([`swap_on_request`]). The request goes back, in one step however many swaps there were, to the call as
/// it was asked: its input, stain, where, whereKind and bind as the first swap kept them (`detail.stainBefore`), its card
/// built again from that input, and the input hash an `allow_once` binds is the original input's again, so an approval only
/// ever covers the call the card now shows. The same gates as swap (the lab on, else the op is not there; only the agent
/// that made the request; while it waits); a request with no swap to undo is refused with `not_swapped`. A swap after an
/// undo works as the first one did. Answers `{ request, note }`.
pub fn unswap_on_request(state: &HostState, app_id: &str, args: &Value) -> MiniResult<Value> {
    let id = args["request"].as_str().filter(|s| !s.is_empty()).ok_or_else(|| swap_bad("request is required"))?;
    let may = |r: &ApprovalRequest| agent_may(r, app_id);
    unswap_core(state, id, "actions.invoke has no operation unswap.", &may)
}

/// `POST /api/v1/requests/{id}/stain-unswap` `{}` (TRUST-HOST.md, Stain): "Undo swap" on Mini's own approval card, the shell's
/// alone, with [`person_swap`]'s gates on who may (never a request of Mini's own Agent). It undoes every swap on the request
/// in one step, as [`unswap_on_request`] does.
pub fn person_unswap(state: &HostState, id: &str) -> MiniResult<Value> {
    unswap_core(state, id, "No such route.", &person_may)
}

/// The undo itself ([`unswap_on_request`], [`person_unswap`]).
fn unswap_core(state: &HostState, id: &str, off: &str, may: &dyn Fn(&ApprovalRequest) -> MiniResult<()>) -> MiniResult<Value> {
    // Undo is part of the Stain lab, as swap is.
    if !crate::stain_origins::lab_on(state) {
        return Err(MiniError::not_found(off));
    }
    let _one = REQUEST_REWRITE.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut r = state.store.request_get(id)?.ok_or_else(|| MiniError::not_found("No such request."))?;
    may(&r)?;
    if r.status != RequestStatus::Pending {
        return Err(MiniError::new(ErrorCode::Conflict, "This request is already decided.").with_detail(json!({ "reason": "decided" })));
    }
    let before = r.detail.get(STAIN_BEFORE).and_then(Value::as_object).cloned();
    let Some(before) = before.filter(|b| swapped(&r) && b.get("input").is_some() && b.get("stain").is_some_and(|s| !s.is_null())) else {
        return Err(MiniError::invalid("Nothing was swapped on this request.").with_detail(json!({ "reason": "not_swapped" })));
    };
    let stain = mini_contract::Stain::parse_stored(&before["stain"]).map_err(|m| MiniError::invalid(m).with_detail(json!({ "reason": "bad_stain" })))?;
    let ctx: Context = serde_json::from_value(r.detail["context"].clone()).unwrap_or_default();
    let (app, def) = crate::dispatch::find_action(state, &ctx, r.action.as_deref().unwrap_or_default())?;
    let swaps = r.detail["stainSwaps"].as_u64().unwrap_or(0);
    let input = before["input"].clone();
    let Some(m) = r.detail.as_object_mut() else {
        return Err(MiniError::internal("A request's detail is not an object."));
    };
    for key in ["input", "stain", "where", "whereKind", "bind"] {
        match before.get(key) {
            Some(v) => m.insert(key.into(), v.clone()),
            None => m.remove(key),
        };
    }
    m.remove("stainSwaps");
    m.remove(STAIN_BEFORE);
    m.remove(STAIN_SWAPPED);
    m.insert(STAIN_UNDONE.into(), json!(swaps));
    rebuild_card(state, &mut r, &ctx, &app, &def, &stain);
    let note = crate::card::of(&r).and_then(|c| c.note);
    if !state.store.request_update_bound(&r, &crate::dispatch::input_hash(&input))? {
        return Err(MiniError::new(ErrorCode::Conflict, "That request just changed. Try again."));
    }
    state.log(
        &Actor::User,
        r.app_id.as_deref(),
        "trust.unswapped",
        r.action.as_deref(),
        format!("Undid a swap of a page's address: {}", r.summary),
        "ok",
        json!({ "request": r.id, "count": swaps }),
        r.task.as_deref(),
        Some(&ctx),
    );
    state.emit(Event::new("request.updated", json!({ "request": r })));
    Ok(json!({ "request": r.id, "note": note }))
}

/// Has a waiting request's input been rewritten by [`swap_on_request`]? Its held call then runs the request's own input.
pub fn swapped(r: &ApprovalRequest) -> bool {
    r.detail.get("stainSwaps").and_then(Value::as_u64).is_some_and(|n| n > 0)
}

/// What splits a string into tokens for [`input_carries`] and [`swap_tokens`].
fn is_token_break(c: char) -> bool {
    c == ',' || c == ';' || c == '<' || c == '>' || c.is_whitespace()
}

/// `input` with every string token that is `from` (ASCII case folded, tokens as [`input_carries`] reads them) replaced by
/// `to`, the separators and the rest of each string kept. A string with a quoted local part is left as it is, as
/// [`input_carries`] finds nothing in it. Object keys are never changed.
fn swap_tokens(input: &Value, from: &str, to: &str) -> Value {
    match input {
        Value::String(s) if s.contains("\"@") => input.clone(),
        Value::String(s) => {
            let mut out = String::with_capacity(s.len());
            let mut tok = String::new();
            let flush = |tok: &mut String, out: &mut String| {
                out.push_str(if tok.eq_ignore_ascii_case(from) { to } else { tok.as_str() });
                tok.clear();
            };
            for c in s.chars() {
                if is_token_break(c) {
                    flush(&mut tok, &mut out);
                    out.push(c);
                } else {
                    tok.push(c);
                }
            }
            flush(&mut tok, &mut out);
            Value::String(out)
        }
        Value::Array(a) => Value::Array(a.iter().map(|v| swap_tokens(v, from, to)).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), swap_tokens(v, from, to))).collect()),
        _ => input.clone(),
    }
}

/// One `@` with something on both sides, at most [`MAX_OWN_ADDRESS`] characters.
fn looks_like_address(v: &str) -> bool {
    v.chars().count() <= MAX_OWN_ADDRESS && v.split_once('@').is_some_and(|(l, d)| !l.is_empty() && !d.is_empty() && !d.contains('@'))
}

/// Does some string in `input` carry `value` (lower case) as one of its tokens? A string is split on commas, semicolons,
/// whitespace and angle brackets, so "Name <a@b.example>" and "a@b.example, c@d.example" both carry their addresses.
/// Case is folded for ASCII only, so a look-alike letter never matches. A string with a quoted local part
/// (`"x a@b.example y"@else.example` is one address, at else.example) carries nothing: splitting it would find an address
/// inside another address.
fn input_carries(input: &Value, value: &str) -> bool {
    match input {
        Value::String(s) if s.contains("\"@") => false,
        Value::String(s) => s.split(is_token_break).any(|t| t.eq_ignore_ascii_case(value)),
        Value::Array(a) => a.iter().any(|v| input_carries(v, value)),
        Value::Object(o) => o.values().any(|v| input_carries(v, value)),
        _ => false,
    }
}

/// The vouch records still within their day, dropping the rest.
fn vouch_lines(state: &HostState, now: i64) -> MiniResult<Vec<TrustLine>> {
    let mut out = Vec::new();
    for (k, v) in state.store.kv_get_prefix(VOUCH_NS, "")? {
        let live = v["until"].as_i64().is_some_and(|u| now < u);
        match serde_json::from_value::<TrustLine>(v["line"].clone()) {
            Ok(mut line) if live => {
                line.status = status_of(line.expires_at, now, None);
                out.push(line);
            }
            _ => {
                state.store.kv_delete(VOUCH_NS, &k)?;
            }
        }
    }
    Ok(out)
}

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
    lines_with(state, Include { blocks: include_blocks, ended: false })
}

/// What `GET /api/v1/trust?include=` adds to the allow lines.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Include {
    /// Ask and deny lines.
    pub blocks: bool,
    /// Lines that reached their end within the last 30 days (status `ended`): "Ended 2 December. It asks again."
    pub ended: bool,
}

impl Include {
    /// From the query value: a comma-separated list of `blocks` and `ended`.
    pub fn parse(q: Option<&str>) -> Include {
        let has = |w: &str| q.is_some_and(|v| v.split(',').any(|x| x.trim() == w));
        Include { blocks: has("blocks"), ended: has("ended") }
    }
}

/// [`lines`], with what to include. Ended lines come after every other line.
pub fn lines_with(state: &HostState, include: Include) -> MiniResult<Vec<TrustLine>> {
    let include_blocks = include.blocks;
    let now = now_ms();
    let mut out = Vec::new();
    let mut live: Vec<Rule> = Vec::new();
    // `live_rules` sweeps rules whose end has passed (with their tombstones) before they are listed.
    for rule in crate::dispatch::live_rules(state)?.iter() {
        let mut line = line_from_rule(state, rule, now);
        line.leash = crate::leash::meta_for(state, rule, &line, now);
        out.push(line);
        live.push(rule.clone());
    }
    let ended = state.ended_tasks.lock().unwrap().clone();
    for r in state.store.request_task_yeses(now - TASK_WINDOW_MS, MAX_LINES * 2)? {
        // A harness's "Allow for this conversation" is its harness line below, not a task yes.
        if r.task.as_deref().is_some_and(|t| ended.contains(t)) || crate::dispatch::is_harness_ask(&r) {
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
    for (k, v) in tombstones(state, REVOKED_NS, now)? {
        let Ok(mut line) = serde_json::from_value::<TrustLine>(v["line"].clone()) else { continue };
        line.status = "revoked".into();
        line.revoked_at = v["revokedAt"].as_i64();
        // A struck widening (Part 6): its rule still asks every time. While it is what the strike left, the struck line
        // stands in its row (with Restore); once the person changed it or it was widened again, the tombstone goes.
        if v["kept"] == true {
            if let Some(i) = out.iter().position(|l| l.id == line.id) {
                let struck: Option<Rule> = serde_json::from_value(v["rule"].clone()).ok();
                let now_rule = live.iter().find(|r| format!("rule:{}", r.id) == line.id);
                let still = match (struck, now_rule) {
                    (Some(struck), Some(r)) => crate::leash::still_narrowed(r, &struck, now, &crate::leash::history(state, &line.id)),
                    _ => false,
                };
                if still {
                    out[i] = line;
                } else {
                    state.store.kv_delete(REVOKED_NS, &k)?;
                }
                continue;
            }
        }
        out.push(line);
    }
    out.extend(state.acp_sessions.harness().lines().iter().map(line_from_harness));
    // Vouch records (Stain): one send each, listed for their day.
    out.extend(vouch_lines(state, now)?);
    // Guests (TRUST-HOST.md Part 5): each allowed connection is a line with its token's status.
    out.extend(crate::guest::agent_lines(state)?);
    let ended = tombstones(state, ENDED_NS, now)?;
    let mut gone = Vec::new();
    if include.ended {
        for (_, v) in ended {
            let Ok(mut line) = serde_json::from_value::<TrustLine>(v["line"].clone()) else { continue };
            // A line that came back (renewed, or an agent that kept the same line id) is listed once, as it is now.
            if out.iter().any(|l| l.id == line.id) {
                continue;
            }
            let ended_at = v["endedAt"].as_i64().unwrap_or(now);
            line.status = "ended".into();
            line.ended_at = Some(ended_at);
            line.expires_at = Some(line.expires_at.unwrap_or(ended_at).min(ended_at));
            line.leash = None;
            gone.push(line);
        }
    }
    if !include_blocks {
        out.retain(|l| l.decision == RuleDecision::Allow);
        gone.retain(|l| l.decision == RuleDecision::Allow);
    }
    out.sort_by(|a, b| {
        let org = |l: &TrustLine| (l.source != "org") as u8;
        org(a).cmp(&org(b)).then_with(|| a.expires_at.unwrap_or(i64::MAX).cmp(&b.expires_at.unwrap_or(i64::MAX))).then_with(|| b.given_at.cmp(&a.given_at))
    });
    gone.sort_by_key(|l| std::cmp::Reverse(l.ended_at));
    out.extend(gone);
    out.truncate(MAX_LINES);
    // Agent IDs (Labs): the IDs issued for each line's agent and `wag` server, worked out on read (a struck or ended line's
    // stored copy never keeps an old summary).
    let wag_servers: Vec<String> = if crate::wag::enabled(state) {
        state.mcp.load(state).into_values().filter(|c| c.wag.is_some() && !c.disabled).map(|c| c.name).collect()
    } else {
        Vec::new()
    };
    let recent = if wag_servers.is_empty() { Vec::new() } else { crate::wag::recent(state) };
    for line in &mut out {
        line.agent_ids = agent_ids_of(line, &wag_servers, &recent, now);
    }
    Ok(out)
}

// ---------------------------------------------------------------- audit and use

/// A line was made from a decision: an activity row `trust.created`, and `trust.changed`.
pub fn created(state: &HostState, line_id: &str, action: &str, r: &ApprovalRequest) {
    let via = r.detail["decidedVia"].as_str();
    // A grant has no field for the request it came from: keep it, so its line's `createdFrom` names the request.
    if line_id.starts_with("grant:") {
        let _ = state.store.kv_set(FROM_NS, line_id, &json!({ "requestId": r.id, "via": via }));
    }
    state.log(
        &Actor::User,
        r.app_id.as_deref(),
        "trust.created",
        Some(action),
        format!("Permission given: {}", r.summary),
        "ok",
        json!({ "line": line_id, "createdFrom": { "requestId": r.id, "via": via } }),
        None,
        None,
    );
    state.emit(Event::new("trust.changed", json!({ "line": line_id })));
}

/// The action of the request a grant was made from, while both are still known.
pub(crate) fn action_of_grant(state: &HostState, grant_id: &str) -> Option<String> {
    let from: RuleOrigin = serde_json::from_value(state.store.kv_get(FROM_NS, &format!("grant:{grant_id}")).ok()??).ok()?;
    state.store.request_get(&from.request_id?).ok()??.action
}

/// A rule reached its end: delete it, keep a tombstone and log `trust.expired`. Nothing is logged if another caller
/// already took it out.
pub fn end_rule(state: &HostState, rule: &Rule, now: i64) -> MiniResult<Option<Rule>> {
    let line = line_from_rule(state, rule, now);
    // A person's ask line is never deleted at its end: in Full mode that would let the action run unasked. It keeps
    // asking every time (its end cleared).
    if rule.decision == RuleDecision::Ask && rule.source == "local" {
        let mut kept = rule.clone();
        kept.expires_at = None;
        if !state.store.rule_update(&kept)? {
            return Ok(None);
        }
        state.log(
            &Actor::System,
            None,
            "trust.expired",
            Some(&rule.action_pattern),
            format!("An ask line reached its end and still asks: {}", rule.action_pattern),
            "ok",
            json!({ "line": line.id, "expiresAt": rule.expires_at, "kept": "ask" }),
            None,
            None,
        );
        return Ok(Some(kept));
    }
    if !state.store.rule_delete(&rule.id)? {
        return Ok(None);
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
    Ok(None)
}

/// A harness line ended because its agent's process ended (it went idle, its turn failed or was stopped, Mini ended it, or
/// the person struck it): an activity row `trust.ended`. The line is gone with the process, so nothing else changes.
pub(crate) fn harness_ended(state: &HostState, line: &crate::harness::Line) {
    let id = format!("harness:{}", line.id);
    // Listed for 30 days with `?include=ended`: "Ended 9 December. It asks again."
    let now = now_ms();
    let shown = line_from_harness(line);
    let _ = state.store.kv_set(ENDED_NS, &id, &json!({ "line": shown, "endedAt": now, "until": now + TOMBSTONE_MS, "struck": line.revoked_at.is_some() }));
    state.log(
        &Actor::System,
        None,
        "trust.ended",
        Some(&line.grant.action),
        format!("A yes ended with {}: {}", line.agent_name, line.grant.action),
        "ok",
        json!({ "line": id, "harness": line.harness, "agent": line.agent_id, "struck": line.revoked_at.is_some(), "endsWith": "session" }),
        None,
        None,
    );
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
    if id.is_empty() || !matches!(store, "rule" | "req" | "grant" | "harness" | "agent" | "vouch") {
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
    revoke_when(state, line_id, crate::harness::End::AfterTurn)
}

/// The body of `POST /api/v1/trust/{lineId}/revoke`: for a harness line, when its agent ends (default after the turn).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct RevokeBody {
    #[serde(default)]
    pub when: Option<String>,
}

impl RevokeBody {
    pub(crate) fn end(&self) -> MiniResult<crate::harness::End> {
        match self.when.as_deref() {
            None | Some("after_turn") => Ok(crate::harness::End::AfterTurn),
            Some("now") => Ok(crate::harness::End::Now),
            Some(_) => Err(MiniError::invalid("`when` is after_turn or now.").with_detail(json!({ "reason": "bad_when" }))),
        }
    }
}

/// [`revoke`], with when a harness line's agent ends: a harness line is struck by ending the agent process that keeps it
/// (`Sessions::end_thread`), now or once its running turn finishes. It cannot be restored.
pub(crate) fn revoke_when(state: &HostState, line_id: &str, when: crate::harness::End) -> MiniResult<TrustLine> {
    let now = now_ms();
    let (store, id) = parse_line_id(line_id)?;
    let line = match store {
        // Striking a connection is Disconnect: its tokens stop working and its pane scopes go with it.
        "agent" => {
            state.store.agent_get(id)?.filter(|a| a.status == "active").ok_or_else(|| MiniError::not_found("No such line."))?;
            crate::guest::disconnect(state, id)?
        }
        "harness" => {
            let (line, process) = state.acp_sessions.harness().strike(id).ok_or_else(|| MiniError::not_found("No such line. Its agent may have ended."))?;
            state.acp_sessions.end_thread(process, when);
            let mut line = line_from_harness(&line);
            line.status = "revoked".into();
            line.revoked_at.get_or_insert(now);
            line
        }
        // Striking a vouch record forgets it: the send it was for has happened, so nothing stops. It stays listed as struck
        // until its own day ends, and cannot be put back.
        "vouch" => {
            let v = state.store.kv_get(VOUCH_NS, id)?.filter(|v| v["until"].as_i64().is_some_and(|u| now < u)).ok_or_else(|| MiniError::not_found("No such line."))?;
            let mut line: TrustLine = serde_json::from_value(v["line"].clone()).map_err(|_| MiniError::internal("The vouch record is unreadable."))?;
            line.status = "revoked".into();
            line.revoked_at = Some(now);
            state.store.kv_set(REVOKED_NS, &line.id, &json!({ "line": line, "revokedAt": now, "until": v["until"] }))?;
            state.store.kv_delete(VOUCH_NS, id)?;
            line
        }
        "rule" => {
            let rule = state.store.rule_get(id)?.ok_or_else(|| MiniError::not_found("No such line."))?;
            if rule.source != "local" {
                return Err(MiniError::forbidden("This line comes from your organisation and cannot be struck here."));
            }
            let mut line = line_from_rule(state, &rule, now);
            line.leash = crate::leash::meta_for(state, &rule, &line, now);
            // Earned leash: a strike ends the clean streak and answers no proposal (it writes no `declined`). It only ever
            // tightens (Part 6): a widened line goes back to asking every time and keeps its rule; an ask line is kept.
            match crate::leash::strike(state, &rule, now)? {
                crate::leash::Strike::Narrowed(_) => {
                    line.status = "revoked".into();
                    line.revoked_at = Some(now);
                    let stone = json!({ "line": line, "rule": rule, "revokedAt": now, "until": now + TOMBSTONE_MS, "kept": true });
                    state.store.kv_set(REVOKED_NS, &line.id, &stone)?;
                    line
                }
                crate::leash::Strike::StillAsks => line,
                crate::leash::Strike::Delete => {
                    line.status = "revoked".into();
                    line.revoked_at = Some(now);
                    state.store.kv_set(REVOKED_NS, &line.id, &json!({ "line": line, "rule": rule, "revokedAt": now, "until": now + TOMBSTONE_MS }))?;
                    state.store.rule_delete(id)?;
                    line
                }
            }
        }
        "grant" => {
            let grant = state.store.grant_get(id)?.filter(|g| g.granted_by == GRANTED_BY_REQUEST).ok_or_else(|| MiniError::not_found("No such line."))?;
            let mut line = line_from_grant(state, &grant, now);
            line.status = "revoked".into();
            line.revoked_at = Some(now);
            state.store.kv_set(REVOKED_NS, &line.id, &json!({ "line": line, "grant": grant, "revokedAt": now, "until": now + TOMBSTONE_MS }))?;
            state.store.grant_delete(id)?;
            crate::apps::access_taken(state, &grant.app_id, &grant.capability)?;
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
        // A disconnected agent's token is gone: it asks to connect again.
        "agent" => return Err(crate::guest::cannot_restore()),
        // The agent that kept it was ended, so there is nothing to put back: it will ask again.
        "harness" => {
            return Err(MiniError::new(ErrorCode::Conflict, "This agent was ended, so its yes cannot come back. It will ask again.")
                .with_detail(json!({ "reason": "harness_cannot_restore" })))
        }
        // A vouch was for one send that has happened: there is nothing to put back.
        "vouch" => {
            return Err(MiniError::new(ErrorCode::Conflict, "This record was for one send, so there is nothing to put back.")
                .with_detail(json!({ "reason": "vouch_cannot_restore" })))
        }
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
                let live = state.store.rule_get(&rule.id)?;
                if stone["kept"] == true {
                    // A struck widening (Part 6): put it back over the ask line the strike left, within its original end,
                    // only while that line is still what the strike left.
                    if let Some(l) = &live {
                        if !crate::leash::still_narrowed(l, &rule, now, &crate::leash::history(state, &line_id)) {
                            state.store.kv_delete(REVOKED_NS, &line_id)?;
                            return Err(MiniError::new(ErrorCode::Conflict, "This line changed after it was struck, so the struck yes cannot come back.")
                                .with_detail(json!({ "reason": "changed_since_struck" })));
                        }
                    }
                    let level = stone["line"]["leash"]["level"].as_u64().map_or(if rule.decision == RuleDecision::Allow { 3 } else { 2 }, |l| l as u8);
                    crate::leash::restore_widening(state, &rule, level, live.is_none(), now)?;
                } else if live.is_none() {
                    state.store.rule_insert(&rule)?;
                }
                state.store.kv_delete(REVOKED_NS, &line_id)?;
                let mut line = line_from_rule(state, &rule, now);
                line.leash = crate::leash::meta_for(state, &rule, &line, now);
                line
            } else {
                let grant: Grant = serde_json::from_value(stone["grant"].clone()).map_err(|_| MiniError::internal("The struck line is unreadable."))?;
                if grant.expires_at.is_some_and(|e| e <= now) {
                    return Err(expired_while_struck());
                }
                if state.store.grant_get(&grant.id)?.is_none() {
                    state.store.grant_insert(&grant)?;
                    crate::made_access::put_back(state, &grant)?;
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

// ---------------------------------------------------------------- making a line in the ledger (spec 6.8)

/// The body of `POST /api/v1/trust/lines` and `/preview` (TRUST-HOST.md Part 2). `confirm` is ignored by the preview.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewLine {
    pub who: String,
    pub action: String,
    #[serde(default)]
    pub r#where: Option<String>,
    pub kind: ActionKind,
    pub risk: Risk,
    #[serde(default)]
    pub expires_in_ms: Option<i64>,
    #[serde(default)]
    pub never: bool,
    #[serde(default)]
    pub amount_max: Option<AmountMax>,
    #[serde(default)]
    pub confirm: Option<String>,
}

/// A line the ledger may make, checked: what it covers, its end, and the sentence the person types back.
#[derive(Debug, Clone, PartialEq)]
pub struct PlannedLine {
    pub who: String,
    pub action: String,
    pub r#where: String,
    pub kind: ActionKind,
    pub risk: Risk,
    /// `None`: a low-risk line with no end.
    pub expires_in_ms: Option<i64>,
    pub amount_max: Option<AmountMax>,
    pub sentence: String,
}

/// The longest a line made in the ledger may last, and how long it lasts when no end is given: high 7 days by default and 30
/// at most, medium 30, low 90 (or no end with `never`).
pub fn ledger_expiry(risk: Risk) -> (i64, i64) {
    match risk {
        Risk::High => (7 * DAY_MS, 30 * DAY_MS),
        Risk::Medium => (30 * DAY_MS, 30 * DAY_MS),
        Risk::Low => (90 * DAY_MS, 90 * DAY_MS),
    }
}

/// Kinds whose line must name the exact action and a place (spec 9 rule 2).
fn exact_kind(kind: ActionKind) -> bool {
    trust_model::lasting_needs_ledger(kind)
}

/// The lowest risk a line of `kind` can have in the ledger. A run line covers any command, so it is high.
fn line_floor(kind: ActionKind) -> Risk {
    if kind == ActionKind::Run {
        Risk::High
    } else {
        trust_model::rule_risk(kind)
    }
}

fn duration_words(ms: i64) -> String {
    const HOUR: i64 = 3_600_000;
    let (n, unit) = if ms % DAY_MS == 0 {
        (ms / DAY_MS, "day")
    } else if ms % HOUR == 0 {
        (ms / HOUR, "hour")
    } else {
        ((ms + 59_999) / 60_000, "minute")
    };
    format!("{n} {unit}{}", if n == 1 { "" } else { "s" })
}

/// The sentence for a line made in the ledger, the one the person reads on the confirm button and types back (spec 6.8). One
/// deterministic wording: "Allow {who} to {verb} {action}{place}{cap}{end}", for example
/// "Allow the agent to send with mail.send.v1 to northwind.example for 7 days" or
/// "Allow the agent to pay with shop.pay.v1 at shop.example, up to 50.00 GBP a payment, for 7 days".
pub fn line_sentence(who: &str, kind: ActionKind, action: &str, where_: &str, amount_max: Option<&AmountMax>, expires_in_ms: Option<i64>) -> String {
    let who = if who == "external" { "external agents" } else { "the agent" };
    let verb = match kind {
        ActionKind::Send => "send with",
        ActionKind::Pay => "pay with",
        ActionKind::Delete => "delete with",
        ActionKind::Share => "share with",
        ActionKind::Install => "install with",
        ActionKind::Run => "run commands with",
        ActionKind::Edit => "edit with",
        ActionKind::Site => "open sites with",
        ActionKind::Guest => "work in",
        ActionKind::Credential => "fill saved logins with",
        ActionKind::Connect => "connect with",
        ActionKind::Update => "update with",
        ActionKind::Other => "use",
    };
    let place = match where_.trim() {
        "" | "*" => " anywhere".to_string(),
        w if kind == ActionKind::Send => format!(" to {w}"),
        w => format!(" at {w}"),
    };
    let cap = amount_max.map(|a| format!(", up to {:.2} {} a payment,", a.value, a.currency)).unwrap_or_default();
    let end = match expires_in_ms {
        Some(ms) => format!(" for {}", duration_words(ms)),
        None => if cap.is_empty() { ", with no end".to_string() } else { " with no end".to_string() },
    };
    format!("Allow {who} to {verb} {action}{place}{cap}{end}")
}

fn line_refusal(message: &str, reason: &str) -> MiniError {
    MiniError::invalid(message).with_detail(json!({ "reason": reason }))
}

/// The kind the host gives an action: an installed action's declared `card.kind`, else the words of its id.
fn host_kind_of(state: &HostState, action: &str) -> ActionKind {
    let declared = state.cached_apps().ok().and_then(|apps| {
        apps.iter().flat_map(|a| a.manifest.actions.iter()).find(|d| d.id == action).and_then(|d| d.card.as_ref().and_then(|c| c.kind))
    });
    declared.unwrap_or_else(|| trust_model::kind_of_action(&action.replace('*', ""), None))
}

/// Check a line the person typed out in the ledger (TRUST-HOST.md Part 2, spec 6.8).
pub fn plan_line(state: &HostState, b: &NewLine) -> MiniResult<PlannedLine> {
    if !matches!(b.who.as_str(), "agent" | "external") {
        return Err(line_refusal("A line is for the agent or for external agents.", "bad_who"));
    }
    let action = b.action.trim();
    if action.is_empty() || action.len() > 200 || action.chars().any(|c| c.is_whitespace() || c.is_control()) || !action.contains('.') {
        return Err(line_refusal("Name the action, such as mail.send.v1.", "bad_action"));
    }
    let host_kind = host_kind_of(state, action);
    if host_kind != ActionKind::Other && host_kind != b.kind {
        return Err(line_refusal(&format!("Mini reads {action} as {}, not {}.", host_kind.as_str(), b.kind.as_str()), "kind_mismatch"));
    }
    let kind = b.kind;
    let risk = trust_model::risk_for_kind(kind, b.risk.max(line_floor(kind)));
    if exact_kind(kind) && action.contains(['*', '?']) {
        return Err(line_refusal("A line that sends, pays, deletes, shares or installs names one exact action.", "action_must_be_exact"));
    }
    let where_ = b.r#where.as_deref().map(str::trim).unwrap_or("").to_string();
    let open = where_.is_empty() || where_ == "*" || where_.contains(['*', '?']);
    if open && (exact_kind(kind) || risk == Risk::High) {
        return Err(line_refusal("Name the one place this line covers.", "place_required"));
    }
    let where_ = if where_.is_empty() { "*".to_string() } else { where_ };
    let amount_max = match (&b.amount_max, kind) {
        (None, ActionKind::Pay) => return Err(line_refusal("A pay line needs the most it may pay at once.", "amount_max_required")),
        (Some(_), k) if k != ActionKind::Pay => return Err(line_refusal("Only a pay line has an amount.", "amount_max_pay_only")),
        (Some(a), _) => {
            let currency = a.currency.trim().to_ascii_uppercase();
            if !(a.value.is_finite() && a.value > 0.0) || currency.len() != 3 || !currency.chars().all(|c| c.is_ascii_alphabetic()) {
                return Err(line_refusal("The amount is a number above zero with a three-letter currency, such as GBP.", "bad_amount_max"));
            }
            Some(AmountMax { value: a.value, currency })
        }
        (None, _) => None,
    };
    let expires_in_ms = if b.never {
        if risk != Risk::Low {
            return Err(line_refusal("Only a low-risk line can have no end.", "never_needs_low_risk"));
        }
        if b.expires_in_ms.is_some() {
            return Err(line_refusal("A line with no end takes no end time.", "never_has_no_end"));
        }
        None
    } else {
        let (default_ms, max_ms) = ledger_expiry(risk);
        match b.expires_in_ms {
            None => Some(default_ms),
            Some(ms) if ms > 0 => Some(ms.min(max_ms)),
            Some(_) => return Err(line_refusal("The end must be a time in the future.", "bad_expiry")),
        }
    };
    let sentence = line_sentence(&b.who, kind, action, &where_, amount_max.as_ref(), expires_in_ms);
    Ok(PlannedLine { who: b.who.clone(), action: action.to_string(), r#where: where_, kind, risk, expires_in_ms, amount_max, sentence })
}

/// `POST /api/v1/trust/lines/preview`: the sentence and the end a line would have.
pub fn preview_line(state: &HostState, b: &NewLine) -> MiniResult<Value> {
    let p = plan_line(state, b)?;
    Ok(json!({ "sentence": p.sentence, "expiresAt": p.expires_in_ms.map(|ms| now_ms() + ms), "risk": p.risk, "kind": p.kind }))
}

/// `POST /api/v1/trust/lines`: make the line, once the person typed its sentence back (`confirm`). Logs `trust.created`
/// with `via: "settings"` and emits `trust.changed`. Returns the line. `before` is a last check of the rule, once the
/// sentence matched and before it is saved: the route asks for Touch ID there when the line lets saved logins be used with
/// no card (`biometric::confirm_rule`).
pub fn create_line(state: &HostState, b: &NewLine, before: impl FnOnce(&Rule) -> MiniResult<()>) -> MiniResult<TrustLine> {
    let p = plan_line(state, b)?;
    if b.confirm.as_deref().map(str::trim) != Some(p.sentence.as_str()) {
        return Err(line_refusal("Type the sentence exactly as it is shown.", "confirm_mismatch").with_detail(json!({ "reason": "confirm_mismatch", "sentence": p.sentence })));
    }
    let now = now_ms();
    let rule = Rule {
        id: new_id("rule"),
        actor_kind: p.who.clone(),
        action_pattern: p.action.clone(),
        r#where: p.r#where.clone(),
        decision: RuleDecision::Allow,
        scope: None,
        source: "local".into(),
        created_at: now,
        expires_at: p.expires_in_ms.map(|ms| now + ms),
        created_from: Some(RuleOrigin { request_id: None, via: Some("settings".into()) }),
        kind: Some(p.kind),
        risk: Some(p.risk),
        constraints: p.amount_max.clone().map(|a| RuleConstraints { amount_max: Some(a), agent: None }),
    };
    before(&rule)?;
    state.store.rule_insert(&rule)?;
    let line = line_from_rule(state, &rule, now);
    state.log(
        &Actor::User,
        None,
        "trust.created",
        Some(&rule.action_pattern),
        p.sentence.clone(),
        "ok",
        json!({ "line": line.id, "createdFrom": { "via": "settings" }, "expiresAt": rule.expires_at, "risk": p.risk, "constraints": rule.constraints }),
        None,
        None,
    );
    changed(state, &line.id, true);
    Ok(line)
}

// ---------------------------------------------------------------- renew, keep and export (Part 6)

/// The body of `POST /api/v1/trust/{lineId}/renew` and `/renew/preview`. `confirm` is ignored by the preview.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenewBody {
    #[serde(default)]
    pub expires_in_ms: Option<i64>,
    #[serde(default)]
    pub confirm: Option<String>,
}

/// Where the line being renewed is now.
enum RenewFrom {
    /// A rule that still applies: its end is set in place.
    Live,
    /// A rule that reached its end (kv `core:trust-ended`), or one whose end passed while it was struck
    /// (kv `core:trust-revoked`): put back with its id and a new end.
    Stone(&'static str),
}

/// A renewal, checked: the rule as it will be, its new end and, for a line only the ledger may make, the sentence the
/// person types back.
struct PlannedRenew {
    rule: Rule,
    from: RenewFrom,
    expires_in_ms: i64,
    needs_confirm: bool,
    sentence: String,
    risk: Risk,
    kind: ActionKind,
}

fn renew_refusal(code: ErrorCode, message: &str, reason: &str) -> MiniError {
    MiniError::new(code, message).with_detail(json!({ "reason": reason }))
}

/// The risk a renewal goes by: a run line made in Settings covers any command, so it is high unless the line was made from
/// a request whose command Mini saw (as the earned leash reads it).
fn renew_risk(rule: &Rule, line: &TrustLine) -> Risk {
    let from_request = rule.created_from.as_ref().is_some_and(|o| o.request_id.is_some());
    if line.kind == ActionKind::Run && !from_request && rule.risk.is_none() {
        Risk::High
    } else {
        trust_model::risk_for_kind(line.kind, line.risk)
    }
}

/// A renewal of a line the host no longer knows (deleted, or ended or struck more than 30 days ago): 404 "No such line." as
/// before, with `detail.reason: "gone"` so the ledger can tell it from a host without the renew route (a 404 with no reason).
fn renew_gone() -> MiniError {
    renew_refusal(ErrorCode::NotFound, "No such line.", "gone")
}

fn plan_renew(state: &HostState, line_id: &str, b: &RenewBody, now: i64) -> MiniResult<PlannedRenew> {
    let (store, id) = parse_line_id(line_id)?;
    if store != "rule" {
        return Err(renew_refusal(ErrorCode::InvalidInput, "Only a lasting yes you gave can be renewed here.", "not_renewable"));
    }
    let line_id = format!("rule:{id}");
    let (rule, from) = match state.store.rule_get(id)? {
        Some(rule) => (rule, RenewFrom::Live),
        None => {
            let revoked = state.store.kv_get(REVOKED_NS, &line_id)?.filter(|v| v["until"].as_i64().is_some_and(|u| now < u));
            let ended = state.store.kv_get(ENDED_NS, &line_id)?.filter(|v| v["until"].as_i64().is_some_and(|u| now < u));
            match (revoked, ended) {
                (Some(v), _) => {
                    let rule: Rule = serde_json::from_value(v["rule"].clone()).map_err(|_| MiniError::internal("The struck line is unreadable."))?;
                    if v["kept"] == true {
                        return Err(renew_refusal(ErrorCode::Conflict, "A widening is renewed only by a new proposal you accept.", "renew_by_proposal"));
                    }
                    if rule.expires_at.is_none_or(|e| e > now) {
                        return Err(renew_refusal(ErrorCode::Conflict, "This line is struck. Restore it instead.", "use_restore"));
                    }
                    (rule, RenewFrom::Stone(REVOKED_NS))
                }
                (None, Some(v)) => {
                    let rule: Rule = serde_json::from_value(v["rule"].clone()).map_err(|_| renew_gone())?;
                    (rule, RenewFrom::Stone(ENDED_NS))
                }
                (None, None) => return Err(renew_gone()),
            }
        }
    };
    if rule.source != "local" {
        return Err(MiniError::forbidden("This line comes from your organisation and cannot be renewed here."));
    }
    if rule.decision != RuleDecision::Allow || !matches!(rule.actor_kind.as_str(), "agent" | "external") {
        return Err(renew_refusal(ErrorCode::InvalidInput, "Only a yes for the agent or for external agents can be renewed.", "not_renewable"));
    }
    // An allow line the earned leash widened (level 3) renews only by a new proposal the person accepts (spec 6.12).
    if matches!(from, RenewFrom::Live) && crate::leash::widened(&crate::leash::history(state, &line_id)).is_some() {
        return Err(renew_refusal(ErrorCode::Conflict, "A widening is renewed only by a new proposal you accept.", "renew_by_proposal"));
    }
    let line = line_from_rule(state, &rule, now);
    let kind = line.kind;
    let risk = renew_risk(&rule, &line);
    let amount_max = rule.constraints.as_ref().and_then(|c| c.amount_max.clone());
    let needs_confirm = exact_kind(kind) || risk == Risk::High || amount_max.is_some();
    // The same ends as a lasting yes: from a card at low and medium risk; from the ledger (with the typed sentence) for the
    // kinds and risks only the ledger may make.
    let (default_ms, max_ms) = if needs_confirm {
        ledger_expiry(risk)
    } else {
        trust_model::expiry_for(risk).ok_or_else(|| renew_refusal(ErrorCode::InvalidInput, "This line cannot be renewed here.", "not_renewable"))?
    };
    let expires_in_ms = match b.expires_in_ms {
        None => default_ms,
        Some(ms) if ms > 0 => ms.min(max_ms),
        Some(_) => return Err(line_refusal("The end must be a time in the future.", "bad_expiry")),
    };
    let sentence = line_sentence(&rule.actor_kind, kind, &rule.action_pattern, &rule.r#where, amount_max.as_ref(), Some(expires_in_ms));
    Ok(PlannedRenew { rule, from, expires_in_ms, needs_confirm, sentence, risk, kind })
}

/// `POST /api/v1/trust/{lineId}/renew/preview`: the new end, and for a line only the ledger may make, the sentence to type.
pub fn preview_renew(state: &HostState, line_id: &str, b: &RenewBody) -> MiniResult<Value> {
    let now = now_ms();
    let p = plan_renew(state, line_id, b, now)?;
    Ok(json!({ "sentence": p.sentence, "needsConfirm": p.needs_confirm, "expiresAt": now + p.expires_in_ms, "risk": p.risk, "kind": p.kind }))
}

/// `POST /api/v1/trust/{lineId}/renew`: the same line, its id, its limits and its use count kept, with a new end. A line that
/// still applies has its end set in place; one that ended (within 30 days) or ended while it was struck comes back. The end
/// is clamped as a lasting yes's is; a send, pay, delete, share or install line, a high-risk line and a capped pay line need
/// the sentence typed back (`confirm`, as for `POST /trust/lines`). A widened line is refused (`renew_by_proposal`). Logs
/// `trust.renewed`. Returns `{ line }`.
pub fn renew(state: &HostState, line_id: &str, b: &RenewBody) -> MiniResult<TrustLine> {
    let now = now_ms();
    let p = plan_renew(state, line_id, b, now)?;
    if p.needs_confirm && b.confirm.as_deref().map(str::trim) != Some(p.sentence.as_str()) {
        return Err(MiniError::invalid("Type the sentence exactly as it is shown.").with_detail(json!({ "reason": "confirm_mismatch", "sentence": p.sentence })));
    }
    let was = p.rule.expires_at;
    let mut rule = p.rule.clone();
    rule.expires_at = Some(now + p.expires_in_ms);
    let id = format!("rule:{}", rule.id);
    match p.from {
        RenewFrom::Live => {
            if !state.store.rule_update(&rule)? {
                return Err(renew_gone());
            }
        }
        RenewFrom::Stone(ns) => {
            if state.store.rule_get(&rule.id)?.is_some() {
                return Err(MiniError::new(ErrorCode::Conflict, "That line just changed. Try again."));
            }
            state.store.rule_insert(&rule)?;
            state.store.kv_delete(ns, &id)?;
        }
    }
    let mut line = line_from_rule(state, &rule, now);
    line.leash = crate::leash::meta_for(state, &rule, &line, now);
    state.log(
        &Actor::User,
        None,
        "trust.renewed",
        Some(&rule.action_pattern),
        format!("Renewed: {}", p.sentence),
        "ok",
        json!({ "line": id, "expiresAt": rule.expires_at, "was": was, "via": "settings", "kind": p.kind, "risk": p.risk }),
        None,
        None,
    );
    changed(state, &id, true);
    Ok(line)
}

/// The body of `POST /api/v1/trust/keep`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeepBody {
    #[serde(default)]
    pub ids: Vec<String>,
    /// Days the kept lines last: 1 to 30, 30 when absent.
    #[serde(default)]
    pub days: Option<i64>,
}

/// The most lines one keep takes.
pub const KEEP_MAX: usize = 500;
/// How long a kept line lasts at most (spec 6.11 "Keep 30 days").
pub const KEEP_DAYS: i64 = 30;

/// `POST /api/v1/trust/keep` (spec 6.11 "Never (legacy)", step 13): give yeses that have no end one, in place, so each keeps
/// its id, its limits (`constraints`, such as one agent or a pay cap), its scope and its use count. Only for the person's
/// own allow lines with no end; giving one an end only tightens, so no sentence is typed back. Returns
/// `{ kept: TrustLine[], skipped: { id, reason }[] }`. Logs `trust.kept` for each.
pub fn keep(state: &HostState, b: &KeepBody) -> MiniResult<Value> {
    if b.ids.is_empty() || b.ids.len() > KEEP_MAX {
        return Err(line_refusal(&format!("Name between 1 and {KEEP_MAX} lines."), "bad_ids"));
    }
    let days = b.days.unwrap_or(KEEP_DAYS);
    if !(1..=KEEP_DAYS).contains(&days) {
        return Err(line_refusal(&format!("Keep a line for 1 to {KEEP_DAYS} days."), "bad_days"));
    }
    let now = now_ms();
    let mut kept = Vec::new();
    let mut skipped = Vec::new();
    let mut seen: Vec<&str> = Vec::new();
    for line_id in &b.ids {
        if seen.contains(&line_id.as_str()) {
            continue;
        }
        seen.push(line_id);
        let rule = match line_id.strip_prefix("rule:").filter(|id| !id.is_empty()).map(|id| state.store.rule_get(id)).transpose()? {
            Some(Some(rule)) => rule,
            _ => {
                skipped.push(json!({ "id": line_id, "reason": "not_found" }));
                continue;
            }
        };
        let reason = if rule.source != "local" {
            Some("org_line")
        } else if rule.decision != RuleDecision::Allow {
            Some("not_a_yes")
        } else if rule.expires_at.is_some() {
            Some("has_end")
        } else {
            None
        };
        if let Some(reason) = reason {
            skipped.push(json!({ "id": line_id, "reason": reason }));
            continue;
        }
        let line = line_from_rule(state, &rule, now);
        let longest = ledger_expiry(renew_risk(&rule, &line)).1;
        let mut out = rule.clone();
        out.expires_at = Some(now + (days * DAY_MS).min(longest));
        if !state.store.rule_update(&out)? {
            skipped.push(json!({ "id": line_id, "reason": "not_found" }));
            continue;
        }
        state.log(
            &Actor::User,
            None,
            "trust.kept",
            Some(&out.action_pattern),
            format!("Kept for {days} days: {}", out.action_pattern),
            "ok",
            json!({ "line": line_id, "expiresAt": out.expires_at, "legacy": line.legacy.unwrap_or(false), "via": "settings" }),
            None,
            None,
        );
        let mut now_line = line_from_rule(state, &out, now);
        now_line.leash = crate::leash::meta_for(state, &out, &now_line, now);
        changed(state, line_id, true);
        kept.push(now_line);
    }
    Ok(json!({ "kept": kept, "skipped": skipped }))
}

/// The format name of `GET /api/v1/trust/export`.
pub const EXPORT_FORMAT: &str = "mini-trust.v1";

/// `GET /api/v1/trust/export` (spec 6.10): every line, blocks and ended lines included, as `mini-trust.v1` JSON:
/// `{ format, exportedAt, device, lines }`. Request ids are left out (`createdFrom` keeps only `via`); lines never carry
/// inputs or previews.
pub fn export(state: &HostState) -> MiniResult<Value> {
    let mut lines = lines_with(state, Include { blocks: true, ended: true })?;
    for l in &mut lines {
        if let Some(o) = &mut l.created_from {
            o.request_id = None;
        }
        if let Some(m) = &mut l.leash {
            m.proposal = None;
        }
    }
    Ok(json!({ "format": EXPORT_FORMAT, "exportedAt": now_ms(), "device": { "name": crate::portal::hostname(), "os": std::env::consts::OS }, "lines": lines }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dispatch::{self, Verdict};
    use crate::HostBuilder;
    use mini_contract::{Context, RequestKind, SideEffect};

    #[test]
    fn a_swap_replaces_whole_tokens_only_and_keeps_the_rest_of_each_string() {
        let input = json!({
            "to": ["Refunds <REFUNDS@claims.example>", "a@b.example"],
            "cc": "refunds@claims.example;x@y.example",
            "text": "Mail refunds@claims.example\nor xrefunds@claims.example or refunds@claims.example.",
            "quoted": "\"refunds@claims.example\"@else.example",
            "refunds@claims.example": 3,
        });
        let out = swap_tokens(&input, "refunds@claims.example", "me@home.example");
        assert_eq!(
            out,
            json!({
                "to": ["Refunds <me@home.example>", "a@b.example"],
                "cc": "me@home.example;x@y.example",
                "text": "Mail me@home.example\nor xrefunds@claims.example or refunds@claims.example.",
                "quoted": "\"refunds@claims.example\"@else.example",
                "refunds@claims.example": 3,
            })
        );
        // What the swap replaced is exactly what `input_carries` finds.
        assert!(input_carries(&input, "refunds@claims.example"));
        assert!(!input_carries(&out, "refunds@claims.example"));
        assert!(input_carries(&out, "me@home.example"));
        assert!(swapped(&ApprovalRequest { detail: json!({ "stainSwaps": 1 }), ..dispatch::new_request(RequestKind::Action, &Actor::User, None, Some("a.b.v1"), None, String::new(), json!({}), Risk::Low, None) }));
    }

    /// The person's swap routes (Mini's own card) take any waiting request the person decides, except one of Mini's own Agent,
    /// whose card holds its own swaps, and one the organization routes to its admins.
    #[test]
    fn the_persons_swap_is_not_for_minis_own_agent_or_an_admins_request() {
        let req = |actor: Actor| dispatch::new_request(RequestKind::Action, &actor, None, Some("a.b.v1"), None, String::new(), json!({}), Risk::Low, None);
        let reason = |r: &ApprovalRequest| person_may(r).err().and_then(|e| e.detail).and_then(|d| d["reason"].as_str().map(String::from));
        assert_eq!(reason(&req(Actor::Agent { app_id: crate::stain_origins::AGENT_APP.into(), run_id: "run_1".into() })).as_deref(), Some("agent_card"));
        assert!(person_may(&req(Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_1".into() })).is_ok(), "another app's agent has no card Mini knows");
        assert!(person_may(&req(Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() })).is_ok(), "a guest has no card of its own");
        let mut routed = req(Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() });
        routed.routed_to = "org:org1".into();
        assert_eq!(reason(&routed).as_deref(), Some("routed"));
        // The Agent's own op is unchanged: only the app whose agent made the request.
        let mine = req(Actor::Agent { app_id: "dev.test.agent".into(), run_id: "run_1".into() });
        assert!(agent_may(&mine, "dev.test.agent").is_ok());
        assert!(agent_may(&mine, "dev.test.other").is_err());
        assert!(agent_may(&req(Actor::External { agent_id: "ag_1".into(), name: "x".into() }), "dev.test.agent").is_err());
    }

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
            risk: None,
            constraints: None,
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
    fn a_kept_yes_for_a_command_stays_as_narrow_when_its_request_is_gone() {
        let (_d, h) = host();
        let run: mini_contract::ActionDef =
            serde_json::from_value(json!({ "id": "work.run.v1", "title": "Run", "description": "", "input": {}, "output": {}, "sideEffect": "local", "handler": "worker" })).unwrap();
        let from = |request_id: Option<&str>| Rule {
            action_pattern: run.id.clone(),
            kind: Some(ActionKind::Run),
            ..rule("r_run", RuleDecision::Allow, "local", None, Some(RuleOrigin { request_id: request_id.map(String::from), via: None }))
        };
        let beneath = |r: &Rule, command: &str| rule_is_beneath(&h.state, r, &run, &json!({ "command": command }));
        let asked = from(Some("req_no_longer_kept"));
        assert!(!beneath(&asked, "git status"));
        assert!(beneath(&asked, "cargo test") && beneath(&asked, "rm -rf /w"));
        // A line made in Settings names no command and says that it covers any.
        assert!(!beneath(&from(None), "rm -rf /w"));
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
    fn an_apps_always_makes_a_grant_line_that_names_its_request() {
        // An app's own capability ask (not an agent's): its Always is a grant, and the line says which request made it, as a
        // rule line does, so the shell's "Open the Trust ledger" after an Always finds it (round 259).
        let (_d, h) = host();
        let st = &h.state;
        // Installed: an Always for an app that is gone writes no grant (dispatch::is_installed).
        let manifest = mini_contract::Manifest {
            schema: "mini.app/v1".into(),
            id: "dev.test.notes".into(),
            name: "Notes".into(),
            version: "1.0.0".into(),
            ..Default::default()
        };
        st.store
            .app_upsert(&mini_contract::InstalledApp {
                id: "dev.test.notes".into(),
                version: "1.0.0".into(),
                manifest: manifest.into(),
                scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
                enabled: true,
                required: false,
                source: "file".into(),
                sha256: "0".repeat(64),
                installed_at: mini_contract::now_ms(),
                dir: std::env::temp_dir().join("mini-trust-test-not-used"),
            })
            .unwrap();
        let app = Actor::App { app_id: "dev.test.notes".into() };
        let mut r = dispatch::new_request(
            RequestKind::Capability,
            &app,
            Some("dev.test.notes"),
            Some("cap:host.fs.write"),
            Some("host.fs"),
            "Write a file".into(),
            json!({ "op": "write" }),
            Risk::Medium,
            None,
        );
        r.capability = Some("host.fs".into());
        st.store.request_insert(&r).unwrap();
        // Mini's main window decides with no `via` (a surface named in `via` can't give an Always).
        dispatch::decide(st, &r.id, Decision::AllowAlways, None, None).unwrap();
        assert!(st.store.rule_list().unwrap().is_empty(), "an app's Always is a grant, not a rule");
        let all = lines(st, true).unwrap();
        let line = all.iter().find(|l| l.id.starts_with("grant:")).expect("the grant line");
        assert_eq!(line.source, "app");
        assert_eq!(line.action, "cap:host.fs");
        assert_eq!(line.created_from, Some(RuleOrigin { request_id: Some(r.id.clone()), via: None }));
        let shown = serde_json::to_value(line).unwrap();
        assert_eq!(shown["createdFrom"], json!({ "requestId": r.id }));
    }

    #[test]
    fn renewing_a_line_the_host_no_longer_knows_says_it_is_gone() {
        // Round 262: a line deleted meanwhile (or never known) answers 404 "No such line." as before, now with reason "gone", so
        // the ledger can tell it from a host without the renew route (a 404 with no reason).
        let (_d, h) = host();
        let st = &h.state;
        let now = now_ms();
        st.store.rule_insert(&rule("r_soon", RuleDecision::Allow, "local", Some(now + 2 * DAY_MS), None)).unwrap();
        assert!(preview_renew(st, "rule:r_soon", &RenewBody::default()).is_ok(), "a live line can still be renewed");
        assert!(st.store.rule_delete("r_soon").unwrap());
        for id in ["rule:r_soon", "rule:r_never"] {
            for e in [preview_renew(st, id, &RenewBody::default()).unwrap_err(), renew(st, id, &RenewBody::default()).unwrap_err()] {
                assert_eq!((e.code, e.message.as_str()), (ErrorCode::NotFound, "No such line."), "{id}");
                assert_eq!(e.detail.as_ref().and_then(|d| d["reason"].as_str()), Some("gone"), "{id}");
            }
        }
        // the other refusals keep their own reasons
        let e = preview_renew(st, "grant:g_1", &RenewBody::default()).unwrap_err();
        assert_eq!(e.detail.as_ref().and_then(|d| d["reason"].as_str()), Some("not_renewable"));
    }

    #[test]
    fn keep_gives_a_legacy_line_an_end_in_place_and_keeps_its_limits() {
        let (_d, h) = host();
        let st = &h.state;
        let mut r = rule("r_old", RuleDecision::Allow, "local", None, None);
        r.actor_kind = "external".into();
        r.constraints = Some(RuleConstraints { amount_max: None, agent: Some("ag_1".into()) });
        st.store.rule_insert(&r).unwrap();
        note_use(st, "rule:r_old", "notes.edit.v1");
        note_use(st, "rule:r_old", "notes.edit.v1");
        assert_eq!(lines(st, false).unwrap()[0].legacy, Some(true));
        let out = keep(st, &KeepBody { ids: vec!["rule:r_old".into()], days: None }).unwrap();
        let kept = st.store.rule_get("r_old").unwrap().expect("the same rule, kept in place");
        assert_eq!(kept.constraints.as_ref().and_then(|c| c.agent.as_deref()), Some("ag_1"), "its limits are kept");
        let end = kept.expires_at.unwrap() - now_ms();
        assert!((29 * DAY_MS..=30 * DAY_MS).contains(&end), "{end}");
        assert_eq!(out["kept"][0]["id"], "rule:r_old");
        assert_eq!(out["kept"][0]["uses"], 2, "{out}");
        assert!(out["kept"][0].get("legacy").is_none(), "no longer legacy: {out}");
        let acts = st.store.activity_query(&mini_store::ActivityQuery { limit: 50, ..Default::default() }).unwrap();
        assert_eq!(acts.iter().filter(|a| a.kind == "trust.kept").count(), 1);
    }

    fn widened_ask(st: &HostState, id: &str, ends_in: i64) -> Rule {
        let now = now_ms();
        let r = rule(id, RuleDecision::Ask, "local", Some(now + ends_in), None);
        st.store.rule_insert(&r).unwrap();
        let row = mini_store::LeashRow { line_id: format!("rule:{id}"), at: now - 1_000, event: "widened".into(), run_id: None, because: None, detail: json!({ "level": 2 }) };
        st.store.leash_append(&[row]).unwrap();
        assert_eq!(crate::leash::ask_level(st, &r), 2);
        r
    }

    #[test]
    fn a_struck_widening_keeps_asking_and_comes_back_only_within_its_end_and_while_unchanged() {
        let (_d, h) = host();
        let st = &h.state;
        widened_ask(st, "r_w", 10 * DAY_MS);
        let line = revoke(st, "rule:r_w").unwrap();
        assert_eq!(line.status, "revoked");
        let kept = st.store.rule_get("r_w").unwrap().expect("a struck widening keeps its ask rule");
        assert_eq!((kept.decision, kept.expires_at), (RuleDecision::Ask, None));
        assert_eq!(crate::leash::ask_level(st, &kept), 1, "it asks every time again");
        // the person turned it into a block meanwhile: the struck yes does not come back over it
        let mut blocked = kept.clone();
        blocked.decision = RuleDecision::Deny;
        st.store.rule_update(&blocked).unwrap();
        let err = restore(st, "rule:r_w").unwrap_err();
        assert_eq!(err.detail.unwrap()["reason"], "changed_since_struck");
        assert_eq!(st.store.rule_get("r_w").unwrap().unwrap().decision, RuleDecision::Deny);

        // its end passes while it is struck: it cannot come back, and the line still asks
        widened_ask(st, "r_e", 50);
        revoke(st, "rule:r_e").unwrap();
        std::thread::sleep(std::time::Duration::from_millis(80));
        let err = restore(st, "rule:r_e").unwrap_err();
        assert_eq!(err.detail.unwrap()["reason"], "expired_while_struck");
        let r = st.store.rule_get("r_e").unwrap().unwrap();
        assert_eq!((r.decision, r.expires_at), (RuleDecision::Ask, None));

        // a plain ask line struck: kept as it is, nothing to restore
        st.store.rule_insert(&rule("r_ask", RuleDecision::Ask, "local", None, None)).unwrap();
        let line = revoke(st, "rule:r_ask").unwrap();
        assert_eq!(line.status, "active");
        assert!(st.store.rule_get("r_ask").unwrap().is_some());
        assert_eq!(restore(st, "rule:r_ask").unwrap_err().code, ErrorCode::NotFound);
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

    // ---- Agent IDs (Labs): the IDs issued for a line's agent and `wag` server, read-only

    fn issued(agent: &str, server: &str, at: i64) -> Value {
        json!({ "at": at, "jti": "j", "sub": format!("wimse://ids.example.com/agent/{agent}"), "agentId": agent, "nickname": "Mini Agent",
                "server": server, "audience": "https://auth.example", "scope": "tickets:write", "workspace": "local:ws_work", "expiresAt": at + 45_000 })
    }

    #[test]
    fn a_line_on_a_wag_server_sums_up_the_ids_issued_for_its_agent() {
        let (_d, h) = host();
        let st = &h.state;
        let now = now_ms();
        let mut r = rule("r_mcp", RuleDecision::Allow, "local", Some(now + 10 * DAY_MS), None);
        r.action_pattern = "mcp.tickets.*".into();
        let line = line_from_rule(st, &r, now);
        let recent = vec![
            issued("dev.test.agent", "tickets", now - 60_000),
            issued("external.ag_1", "tickets", now - 120_000),
            issued("dev.test.agent", "files", now - 180_000),
            issued("dev.test.agent", "tickets", now - 2 * DAY_MS),
            issued("mini", "tickets", now - 1_000),
        ];
        let wag = vec!["tickets".to_string()];
        let sum = agent_ids_of(&line, &wag, &recent, now).unwrap();
        assert_eq!((sum.server.as_str(), sum.count_24h, sum.last_issued_at), ("tickets", 1, Some(now - 60_000)), "the agent's, on this server");
        assert_eq!(sum.recent.iter().map(|i| i.at).collect::<Vec<_>>(), [now - 60_000, now - 2 * DAY_MS]);
        assert_eq!(sum.recent[0].agent, "agent/dev.test.agent");
        assert_eq!((sum.recent[0].scope.as_deref(), sum.recent[0].workspace.as_deref()), (Some("tickets:write"), Some("local:ws_work")));
        let v = serde_json::to_value(&sum).unwrap();
        assert_eq!(v["count24h"], 1);
        assert!(v.to_string().find("\"jti\"").is_none() && !v.to_string().contains("expiresAt"), "never the grant or its id: {v}");
        // A task yes names its agent: only that agent's IDs.
        let mut one = line.clone();
        one.who = LineWho { kind: "external".into(), name: "Claude Code".into(), id: Some("ag_1".into()), harness: None };
        assert_eq!(agent_ids_of(&one, &wag, &recent, now).unwrap().count_24h, 1);
        // A line on a server without wag, on another app, or on every server: no summary.
        assert!(agent_ids_of(&line, &[], &recent, now).is_none());
        let mut notes = line.clone();
        notes.action = "notes.edit.v1".into();
        assert!(agent_ids_of(&notes, &wag, &recent, now).is_none());
        // A line on every server sums up the wag servers it covers; with none of them wag, no summary.
        let mut all = line.clone();
        all.action = "mcp.*".into();
        assert!(agent_ids_of(&all, &[], &recent, now).is_none());
        let both = vec!["tickets".to_string(), "files".to_string()];
        let every = agent_ids_of(&all, &both, &recent, now).unwrap();
        assert_eq!((every.server.as_str(), every.servers.clone(), every.count_24h), ("tickets and files", both.clone(), 2));
        assert_eq!(every.recent.iter().map(|i| (i.server.as_deref(), i.at)).collect::<Vec<_>>(), [(Some("tickets"), now - 60_000), (Some("files"), now - 180_000), (Some("tickets"), now - 2 * DAY_MS)]);
        // A pattern over server names covers only the servers it matches.
        all.action = "mcp.t*.read".into();
        let t = agent_ids_of(&all, &both, &recent, now).unwrap();
        assert_eq!((t.server.as_str(), t.servers.clone(), t.count_24h), ("tickets", vec!["tickets".to_string()], 1));
        all.action = "mcp.z*.*".into();
        assert!(agent_ids_of(&all, &both, &recent, now).is_none());
        // A one-server line names no server per ID.
        assert!(sum.recent.iter().all(|i| i.server.is_none()) && sum.servers.is_empty());
        // No IDs yet: the summary says none.
        let none = agent_ids_of(&line, &wag, &[], now).unwrap();
        assert_eq!((none.count_24h, none.last_issued_at, none.recent.len()), (0, None, 0));
    }

    #[test]
    fn the_ledger_lists_agent_ids_only_with_the_lab_on_and_a_wag_server() {
        let (_d, h) = host();
        let st = &h.state;
        let now = now_ms();
        let cfg = json!({ "mcpServers": {
            "tickets": { "url": "https://mcp.example/mcp", "wag": { "tokenUrl": "https://auth.example/token", "audience": "https://auth.example" } },
            "files": { "url": "https://files.example/mcp" },
        } });
        std::fs::write(st.mcp.path(), cfg.to_string()).unwrap();
        for (id, action) in [("r_t", "mcp.tickets.create"), ("r_f", "mcp.files.read")] {
            let mut r = rule(id, RuleDecision::Allow, "local", Some(now + 10 * DAY_MS), None);
            r.action_pattern = action.into();
            st.store.rule_insert(&r).unwrap();
        }
        let ids = |st: &HostState| lines(st, false).unwrap().into_iter().map(|l| (l.id, l.agent_ids)).collect::<Vec<_>>();
        assert!(ids(st).iter().all(|(_, a)| a.is_none()), "Agent IDs off: no summary");
        st.store.setting_set(crate::wag::LAB_SETTING, &json!(true)).unwrap();
        let agent = agent();
        crate::wag::mint(st, &crate::wag::GrantReq { issuer: "https://ids.example.com", audience: "https://auth.example", scope: None, actor: &agent, server: "tickets", workspace: None, org: None }).unwrap();
        let listed = ids(st);
        let t = listed.iter().find(|(id, _)| id == "rule:r_t").and_then(|(_, a)| a.clone()).unwrap();
        assert_eq!((t.server.as_str(), t.count_24h, t.recent.len()), ("tickets", 1, 1));
        assert!(t.last_issued_at.is_some_and(|at| at >= now));
        assert!(listed.iter().find(|(id, _)| id == "rule:r_f").unwrap().1.is_none(), "not a wag server");
    }
}
