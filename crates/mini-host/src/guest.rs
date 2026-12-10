//! Guests (TRUST-SPEC.md 7, TRUST-HOST.md Part 5): external agents that reach Mini over MCP.
//!
//! - **Connect** is a request of kind `agent_connect` with a card of kind `connect` (card.rs): Connect or Don't connect only.
//!   An allowed connection is a ledger line `agent:<id>` with its token's status; striking it is Disconnect.
//! - **Calls** arrive as ordinary requests with `via: "mcp"` and `task` = the MCP session id. The host remembers when it first
//!   saw each session (`HostState::guest_sessions`) and shows it as the session's timer.
//! - **Pane scope.** "Always for this…" on a guest's card makes a rule for that one agent: `actorKind: "external"`, pattern
//!   `{appprefix}.*`, scoped to the project or workspace, with `constraints.agent`. It covers only what the card could allow
//!   for good: never a send, pay, delete, share, install, credential or command, never a destructive call, and never a call of
//!   higher risk than the one it was given for. Anything else still asks.
//! - **Disconnect** revokes the agent's tokens (as before) and strikes its pane scopes, which no other agent could use.

use crate::dispatch::risk_for;
use crate::state::HostState;
use crate::trust::{self, LineRef, LineScope, LineWho, TrustLine};
use crate::trust_model;
use mini_contract::{
    now_ms, ActionKind, Actor, ApprovalRequest, Context, ErrorCode, Event, MiniError, MiniResult, Risk, Rule, RuleDecision, Scope, ScopeKind,
    SideEffect,
};
use serde::{Deserialize, Serialize};
use serde_json::json;

/// How many MCP sessions the host remembers the start of; past this the oldest go.
pub const MAX_SESSIONS: usize = 4096;

/// The MCP session timer on a guest's line: the session (the invocation `task`), when the host first saw it, and when the
/// yes on this line ends with it (a task yes's own end; absent for a pane scope, which outlives the session).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineSession {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub started_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ends_at: Option<i64>,
}

// ---------------------------------------------------------------- sessions

/// An external agent used `task` (its MCP session): remember when the host first saw it.
pub fn note_session(state: &HostState, actor: &Actor, task: &str) {
    if !matches!(actor, Actor::External { .. }) {
        return;
    }
    let mut m = state.guest_sessions.lock().unwrap();
    if m.contains_key(task) {
        return;
    }
    if m.len() >= MAX_SESSIONS {
        if let Some(oldest) = m.iter().min_by_key(|(_, at)| **at).map(|(k, _)| k.clone()) {
            m.remove(&oldest);
        }
    }
    m.insert(task.to_string(), now_ms());
}

/// When the host first saw MCP session `task`, if it remembers.
pub fn session_started(state: &HostState, task: &str) -> Option<i64> {
    state.guest_sessions.lock().unwrap().get(task).copied()
}

// ---------------------------------------------------------------- pane scopes

/// The external agent a rule is for (`constraints.agent`), if it is for one.
pub fn rule_agent(rule: &Rule) -> Option<&str> {
    rule.constraints.as_ref().and_then(|c| c.agent.as_deref())
}

/// A rule for one external agent applies only to that agent's calls. A rule for no agent in particular applies as before.
pub fn agent_fits(rule: &Rule, actor: &Actor) -> bool {
    match rule_agent(rule) {
        None => true,
        Some(a) => matches!(actor, Actor::External { agent_id, .. } if agent_id == a),
    }
}

/// A pane scope: a guest line that covers a whole pane (`notes.*`).
pub fn is_pane_rule(rule: &Rule) -> bool {
    rule.kind == Some(ActionKind::Guest) && rule.action_pattern.contains(['*', '?'])
}

/// Kinds a pane scope never covers: each of them asks unless a line names its exact action (spec 9 rule 2), and a command
/// or a saved login is never covered by a whole pane either.
fn never_by_pane(kind: ActionKind) -> bool {
    trust_model::lasting_needs_ledger(kind) || matches!(kind, ActionKind::Credential | ActionKind::Run)
}

/// Does a pane scope cover a call of action `id` with side effect `side`? Never a destructive call, never one of higher risk
/// than the line was given at, never a kind [`never_by_pane`]. Any other line covers as it always did.
pub fn pane_covers(rule: &Rule, id: &str, side: SideEffect) -> bool {
    if !is_pane_rule(rule) {
        return true;
    }
    let given = rule.risk.unwrap_or(Risk::Low);
    side != SideEffect::Destructive && risk_for(side) <= given && !never_by_pane(trust_model::kind_of_action(id, Some("mcp")))
}

/// The pane prefix of an action id: `notes.create.v1` → `notes`.
pub fn pane_prefix(action: &str) -> Option<&str> {
    action.split('.').next().filter(|p| !p.is_empty() && !p.starts_with("cap:") && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'))
}

/// What an Always on a guest's request makes in place of a rule for the exact action: the pane pattern, the project or
/// workspace the call came from, and the agent it is for. `None` when the request is not a guest's call into a pane.
pub fn pane_scope_for(r: &ApprovalRequest, kind: ActionKind) -> Option<(String, Option<Scope>, String)> {
    let Actor::External { agent_id, .. } = &r.actor else { return None };
    if kind != ActionKind::Guest || r.via.as_deref() != Some("mcp") {
        return None;
    }
    let prefix = pane_prefix(r.action.as_deref()?)?;
    let ctx: Option<Context> = serde_json::from_value(r.detail["context"].clone()).ok();
    let scope = ctx.map(|c| match c.project {
        Some(p) if !p.is_empty() => Scope { kind: ScopeKind::Project, id: Some(p) },
        _ => Scope { kind: ScopeKind::Workspace, id: Some(c.workspace) },
    });
    Some((format!("{prefix}.*"), scope, agent_id.clone()))
}

// ---------------------------------------------------------------- the ledger

/// Who a guest's rule line is for: the agent's own name and id.
pub fn who_of_agent(state: &HostState, agent_id: &str) -> LineWho {
    let name = state.store.agent_get(agent_id).ok().flatten().map(|a| a.name).unwrap_or_else(|| "an external agent".into());
    LineWho { kind: "external".into(), name, id: Some(agent_id.to_string()), harness: None }
}

/// The session a guest's request came in, with its timer.
pub fn session_of(state: &HostState, r: &ApprovalRequest, ends_at: Option<i64>) -> Option<LineSession> {
    if r.via.as_deref() != Some("mcp") || !matches!(r.actor, Actor::External { .. }) {
        return None;
    }
    let id = r.task.clone()?;
    let started_at = session_started(state, &id).or_else(|| r.detail["sessionStartedAt"].as_i64()).or(Some(r.created_at));
    Some(LineSession { id, started_at, ends_at })
}

/// The line of an allowed connection: `agent:<id>`, with its token's status. Struck lines come from their tombstone.
pub fn line_from_agent(a: &mini_store::ExternalAgent) -> TrustLine {
    TrustLine {
        id: format!("agent:{}", a.id),
        r#ref: LineRef { store: "agent".into(), id: a.id.clone() },
        source: "guest".into(),
        decision: RuleDecision::Allow,
        who: LineWho { kind: "external".into(), name: a.name.clone(), id: Some(a.id.clone()), harness: None },
        kind: ActionKind::Connect,
        action: "connect".into(),
        r#where: "*".into(),
        where_label: "Mini".into(),
        scope: LineScope { kind: "everywhere".into(), id: None, label: "Lists apps only until you allow each pane".into() },
        risk: Risk::Medium,
        given_at: a.created_at,
        given_via: None,
        expires_at: None,
        ends_with: Some("disconnect".into()),
        legacy: None,
        revocable: "now".into(),
        locked: None,
        status: if a.status == "active" { "active" } else { "revoked" }.into(),
        revoked_at: None,
        created_from: None,
        uses: None,
        last_used_at: a.last_seen_at,
        constraints: None,
        leash: None,
        via: Some("mcp".into()),
        session: None,
        ended_at: None,
        agent_ids: None,
        vouch: None,
    }
}

/// Lines of the connections that are allowed now (struck ones are listed from their tombstones).
pub fn agent_lines(state: &HostState) -> MiniResult<Vec<TrustLine>> {
    Ok(state.store.agent_list()?.iter().filter(|a| a.status == "active").map(line_from_agent).collect())
}

// ---------------------------------------------------------------- Disconnect

/// Disconnect an external agent: its tokens stop working at once, it is marked revoked, its connection line is kept struck
/// for 30 days (it cannot be restored: the agent has to ask to connect again), and its pane scopes are struck, since no other
/// agent can use them. Logs `agent.revoked`. Used by `DELETE /api/v1/agents/{id}` and by striking its `agent:<id>` line.
pub fn disconnect(state: &HostState, agent_id: &str) -> MiniResult<TrustLine> {
    let now = now_ms();
    let agent = state.store.agent_get(agent_id)?.ok_or_else(|| MiniError::not_found("No such agent."))?;
    let was_active = agent.status == "active";
    state.store.tokens_delete_for_agent(agent_id)?;
    state.store.agent_set_status(agent_id, "revoked")?;
    state.token_changed.notify_waiters();
    let mut line = line_from_agent(&agent);
    line.status = "revoked".into();
    line.revoked_at = Some(now);
    if was_active {
        state.store.kv_set(trust::REVOKED_NS, &line.id, &json!({ "line": line, "agentId": agent_id, "revokedAt": now, "until": now + trust::TOMBSTONE_MS }))?;
    }
    for rule in state.store.rule_list()? {
        if rule.source == "local" && rule_agent(&rule) == Some(agent_id) {
            trust::revoke(state, &format!("rule:{}", rule.id))?;
        }
    }
    state.log(&Actor::User, None, "agent.revoked", None, format!("Disconnected {}", agent.name), "ok", json!({ "agentId": agent_id }), None, None);
    state.emit(Event::new("trust.changed", json!({ "line": line.id })));
    Ok(line)
}

/// A connection cannot be restored: the agent asks to connect again.
pub fn cannot_restore() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "This agent was disconnected. It has to ask before it connects again.").with_detail(json!({ "reason": "agent_cannot_restore" }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::RuleConstraints;

    fn rule(pattern: &str, kind: Option<ActionKind>, risk: Option<Risk>, agent: Option<&str>) -> Rule {
        Rule {
            id: "r1".into(),
            actor_kind: "external".into(),
            action_pattern: pattern.into(),
            r#where: "*".into(),
            decision: RuleDecision::Allow,
            scope: None,
            source: "local".into(),
            created_at: 0,
            expires_at: None,
            created_from: None,
            kind,
            risk,
            constraints: agent.map(|a| RuleConstraints { amount_max: None, agent: Some(a.into()) }),
        }
    }

    #[test]
    fn a_pane_scope_covers_only_what_a_card_could_allow_for_good() {
        let pane = rule("notes.*", Some(ActionKind::Guest), Some(Risk::Low), Some("ag_1"));
        assert!(pane_covers(&pane, "notes.create.v1", SideEffect::Local));
        assert!(pane_covers(&pane, "notes.list.v1", SideEffect::None));
        assert!(!pane_covers(&pane, "notes.sync.v1", SideEffect::External), "higher risk than it was given at");
        assert!(!pane_covers(&pane, "notes.edit.v1", SideEffect::Destructive), "destructive");
        assert!(!pane_covers(&pane, "notes.delete.v1", SideEffect::Local), "a delete names its exact action");
        assert!(!pane_covers(&pane, "notes.send.v1", SideEffect::Local), "a send names its exact action");
        assert!(!pane_covers(&pane, "notes.share.v1", SideEffect::Local));
        assert!(!pane_covers(&pane, "notes.run.v1", SideEffect::Local), "a command");
        let medium = rule("notes.*", Some(ActionKind::Guest), Some(Risk::Medium), Some("ag_1"));
        assert!(pane_covers(&medium, "notes.sync.v1", SideEffect::External));
        // an exact rule, or one that is not a guest's pane, covers as before
        assert!(pane_covers(&rule("notes.delete.v1", Some(ActionKind::Delete), None, None), "notes.delete.v1", SideEffect::Destructive));
        assert!(pane_covers(&rule("notes.*", None, None, None), "notes.delete.v1", SideEffect::Destructive));
    }

    #[test]
    fn a_line_for_one_agent_fits_only_that_agent() {
        let pane = rule("notes.*", Some(ActionKind::Guest), Some(Risk::Low), Some("ag_1"));
        let one = Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() };
        let other = Actor::External { agent_id: "ag_2".into(), name: "Codex".into() };
        assert!(agent_fits(&pane, &one));
        assert!(!agent_fits(&pane, &other));
        assert!(!agent_fits(&pane, &Actor::Agent { app_id: "a".into(), run_id: "r".into() }));
        assert!(agent_fits(&rule("notes.*", None, None, None), &other));
    }

    #[test]
    fn the_pane_prefix_is_the_first_word_of_the_action() {
        assert_eq!(pane_prefix("notes.create.v1"), Some("notes"));
        assert_eq!(pane_prefix("cap:vault.fill"), None);
        assert_eq!(pane_prefix(".x"), None);
        assert_eq!(pane_prefix("we ird.x"), None);
    }
}
