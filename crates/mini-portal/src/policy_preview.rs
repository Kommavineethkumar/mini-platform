//! Prompt 57: preview the impact of an Agent policy change across teams.
//!
//! Everything here is **pure**: it reads two policy documents and fixture inputs and returns a report. It never
//! dispatches a tool, never touches the store and never changes an effective policy. The service layer
//! (`service::policy_preview`) loads the policies, pins the report to the draft it evaluated and enforces who may ask.
//!
//! Rule matching mirrors the host's `mini_host::policy::high_risk` (`agent.highRisk`: first matching rule wins; `action`
//! is a glob on the tool id plus optional words that must appear in the input; `appliesTo` is a role or `Everyone`;
//! `decision` is `blocked`, `member` or an admin route with `routeTo`/`slaMinutes`). The portal crate does not depend on
//! the host, so this is a copy; `tests/policy_preview.rs` pins the shared behaviour.
//!
//! Seams assumed for unmerged work (prompts 51, 52, 55): a *work order* is only the narrow fixture shape [`WorkOrder`]
//! below, and "approver" is what main really has today: the person (`member`), or the org's `approvers` / `admins`
//! (`routeTo`). When prompt 52's approval routing lands, `Approver` is the one type to widen.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const MAX_TEAMS: usize = 20;
pub const MAX_ORDERS: usize = 200;
pub const MAX_RULES: usize = 200;

/// A fixture team. `rules` are the team's own `agent.highRisk` rules (same shape as the org's); a team can tighten what
/// the org decided but never loosen it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FixtureTeam {
    pub id: String,
    pub label: String,
    /// The org role the team's people act under, matched against a rule's `appliesTo`.
    #[serde(default)]
    pub role: Option<String>,
    #[serde(default)]
    pub rules: Vec<Value>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RunState {
    Queued,
    Running,
}

/// A synthetic work order: the narrowest shape the simulation needs. It carries one protected action the order would
/// take next. It is never executed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WorkOrder {
    pub id: String,
    pub team_id: String,
    pub state: RunState,
    /// The tool id of the protected action, e.g. `shell.run`.
    pub action: String,
    #[serde(default)]
    pub input: Value,
}

/// Who decides a protected action. What main has: nobody (allowed), the person, or an org-level approver group.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Decision {
    Allowed,
    Member,
    Admin { route_to: String, sla_minutes: i64 },
    Blocked,
}

impl Decision {
    fn rank(&self) -> u8 {
        match self {
            Decision::Allowed => 0,
            Decision::Member => 1,
            Decision::Admin { .. } => 2,
            Decision::Blocked => 3,
        }
    }

    /// The approver this decision names, for comparing "who decides" before and after.
    pub fn approver(&self) -> String {
        match self {
            Decision::Allowed => "none".into(),
            Decision::Member => "person".into(),
            Decision::Admin { route_to, .. } => route_to.clone(),
            Decision::Blocked => "blocked".into(),
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Org,
    Team,
    /// No rule matched.
    None,
}

/// The rule that made the difference. `rule` is the rule's `action` text only, never the other team's rules.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Deciding {
    pub source: Source,
    pub rule: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub decision: Decision,
    pub deciding: Deciding,
    /// A team rule that disagrees with the org rule (looser decision, or another approver at the same strictness).
    /// The org rule wins; the report says so instead of hiding it.
    pub conflict: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Change {
    Unchanged,
    BecomesBlocked,
    NewlyAllowed,
    ApproverChanged,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CaseResult {
    pub order_id: String,
    pub team_id: String,
    pub state: RunState,
    pub action: String,
    pub change: Change,
    pub current: Outcome,
    pub proposed: Outcome,
    /// What the report tells the reader to do about an affected case.
    pub guidance: String,
    /// An affected case must pass a fresh authorization check before its next protected action. Queued cases get it at
    /// dispatch (the new policy is read then); running cases keep going under the old decision until their next
    /// protected action asks again. The simulation itself never performs or skips that check.
    pub fresh_authorization_required: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TeamRules {
    pub team_id: String,
    pub label: String,
    pub role: Option<String>,
    /// Org rules plus this team's rules, in the order they are consulted, for current and proposed.
    pub current: Vec<RuleView>,
    pub proposed: Vec<RuleView>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RuleView {
    pub source: Source,
    pub action: String,
    pub applies_to: String,
    pub decision: Decision,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Warning {
    /// `no_published_policy`, `baseline_moved`, `invalid_rule`, `unknown_team`, `rules_not_a_list`, `too_many_rules`.
    pub code: String,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Counts {
    pub unchanged: usize,
    pub becomes_blocked: usize,
    pub newly_allowed: usize,
    pub approver_changed: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub teams: Vec<TeamRules>,
    pub queued: Vec<CaseResult>,
    pub running: Vec<CaseResult>,
    /// Cases whose team is not in the fixtures: reported, never guessed.
    pub unevaluated: Vec<String>,
    pub counts: Counts,
    pub warnings: Vec<Warning>,
}

pub struct Inputs<'a> {
    /// The org's published `agent` policy; `None` when it never published one (everything is then allowed, as the host does).
    pub current: Option<&'a Value>,
    pub proposed: &'a Value,
    pub teams: &'a [FixtureTeam],
    pub orders: &'a [WorkOrder],
}

// ---------------------------------------------------------------- fixtures

/// Two teams and a handful of orders, enough to show every kind of change. Used when a request names none.
pub fn default_fixtures() -> (Vec<FixtureTeam>, Vec<WorkOrder>) {
    let teams = vec![
        FixtureTeam { id: "support".into(), label: "Support".into(), role: Some("member".into()), rules: vec![] },
        FixtureTeam {
            id: "finance".into(),
            label: "Finance".into(),
            role: Some("member".into()),
            rules: vec![json!({"action": "payments.send", "decision": "blocked"})],
        },
    ];
    let o = |id: &str, team: &str, state, action: &str, input: Value| WorkOrder { id: id.into(), team_id: team.into(), state, action: action.into(), input };
    let orders = vec![
        o("wo-1", "support", RunState::Queued, "shell.run", json!({"cmd": "rm -rf build"})),
        o("wo-2", "support", RunState::Running, "email.send", json!({"to": "customer@example.com"})),
        o("wo-3", "finance", RunState::Queued, "payments.send", json!({"amount": 90})),
        o("wo-4", "finance", RunState::Running, "files.write", json!({"path": "ledger.csv"})),
        o("wo-5", "finance", RunState::Queued, "email.send", json!({"to": "vendor@example.com"})),
    ];
    (teams, orders)
}

/// Rejects fixtures that are malformed or too large, with a message the caller can show.
pub fn check_fixtures(teams: &[FixtureTeam], orders: &[WorkOrder]) -> Result<(), String> {
    if teams.is_empty() || teams.len() > MAX_TEAMS {
        return Err(format!("Name between 1 and {MAX_TEAMS} fixture teams."));
    }
    if orders.len() > MAX_ORDERS {
        return Err(format!("A preview takes at most {MAX_ORDERS} work orders."));
    }
    let mut seen = std::collections::HashSet::new();
    for t in teams {
        if t.id.trim().is_empty() || t.id.len() > 64 || t.label.len() > 120 || !seen.insert(t.id.as_str()) {
            return Err(format!("Team id {:?} is empty, too long or listed twice.", t.id));
        }
        if t.rules.len() > MAX_RULES {
            return Err(format!("A team can carry at most {MAX_RULES} rules."));
        }
    }
    let mut ids = std::collections::HashSet::new();
    for o in orders {
        if o.id.trim().is_empty() || o.id.len() > 64 || o.action.trim().is_empty() || o.action.len() > 200 || !ids.insert(o.id.as_str()) {
            return Err(format!("Work order {:?} needs a unique id and an action.", o.id));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- matching (mirror of the host)

fn glob_match(pattern: &str, text: &str) -> bool {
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

fn applies_to(spec: &str, role: Option<&str>) -> bool {
    let s = spec.trim().to_ascii_lowercase();
    if s.is_empty() || s == "everyone" || s == "all" || s == "anyone" {
        return true;
    }
    let want = s.strip_suffix('s').unwrap_or(&s);
    role.is_some_and(|r| r.eq_ignore_ascii_case(want) || r.eq_ignore_ascii_case(&s))
}

fn decision_of(rule: &Value) -> Decision {
    match rule["decision"].as_str() {
        Some("blocked") => Decision::Blocked,
        Some("member") => Decision::Member,
        _ => Decision::Admin {
            route_to: rule["routeTo"].as_str().unwrap_or("approvers").to_string(),
            sla_minutes: rule["slaMinutes"].as_i64().unwrap_or(30),
        },
    }
}

/// Key-sorted JSON text: equal values give equal text whatever order their keys were stored in.
pub fn canonical(v: &Value) -> String {
    fn sorted(v: &Value) -> Value {
        match v {
            Value::Object(m) => {
                let ordered: BTreeMap<&String, Value> = m.iter().map(|(k, v)| (k, sorted(v))).collect();
                Value::Object(ordered.into_iter().map(|(k, v)| (k.clone(), v)).collect::<Map<_, _>>())
            }
            Value::Array(a) => Value::Array(a.iter().map(sorted).collect()),
            other => other.clone(),
        }
    }
    serde_json::to_string(&sorted(v)).unwrap_or_default()
}

/// SHA-256 of the canonical draft content. A preview is pinned to this: any edit changes it.
pub fn content_hash(v: &Value) -> String {
    hex::encode(Sha256::digest(canonical(v).as_bytes()))
}

/// The usable rules of an `agent` policy, plus warnings for what cannot be used.
fn rules_of<'a>(policy: Option<&'a Value>, label: &str, warnings: &mut Vec<Warning>) -> Vec<&'a Value> {
    let Some(raw) = policy.and_then(|p| p.get("highRisk")) else { return vec![] };
    let Some(list) = raw.as_array() else {
        warnings.push(Warning { code: "rules_not_a_list".into(), message: format!("{label}: highRisk is not a list, so it is treated as having no rules.") });
        return vec![];
    };
    let mut out = Vec::new();
    for (i, r) in list.iter().enumerate() {
        if r["action"].as_str().is_none_or(|a| a.trim().is_empty()) {
            warnings.push(Warning { code: "invalid_rule".into(), message: format!("{label}: rule {} has no action and is skipped.", i + 1) });
        } else {
            out.push(r);
        }
    }
    out
}

fn first_match<'a>(rules: &[&'a Value], role: Option<&str>, id: &str, input: &Value) -> Option<&'a Value> {
    let hay = canonical(input).to_ascii_lowercase();
    rules.iter().copied().find(|r| {
        let spec = r["action"].as_str().unwrap_or_default();
        let mut words = spec.split_whitespace();
        let Some(pat) = words.next() else { return false };
        let id_hit = glob_match(pat, id) || (!pat.contains('*') && glob_match(&format!("{pat}.*"), id));
        id_hit
            && words.all(|w| hay.contains(&w.to_ascii_lowercase()) || id.to_ascii_lowercase().contains(&w.to_ascii_lowercase()))
            && applies_to(r["appliesTo"].as_str().unwrap_or("Everyone"), role)
    })
}

/// One action under one policy set: the org's first match, the team's first match, the stricter wins (org on a tie).
pub fn evaluate(org_rules: &[&Value], team_rules: &[&Value], role: Option<&str>, action: &str, input: &Value) -> Outcome {
    let org = first_match(org_rules, role, action, input);
    let team = first_match(team_rules, role, action, input);
    let name = |r: &Value| r["action"].as_str().unwrap_or_default().to_string();
    match (org, team) {
        (None, None) => Outcome { decision: Decision::Allowed, deciding: Deciding { source: Source::None, rule: None }, conflict: None },
        (Some(o), None) => Outcome { decision: decision_of(o), deciding: Deciding { source: Source::Org, rule: Some(name(o)) }, conflict: None },
        (None, Some(t)) => Outcome { decision: decision_of(t), deciding: Deciding { source: Source::Team, rule: Some(name(t)) }, conflict: None },
        (Some(o), Some(t)) => {
            let (od, td) = (decision_of(o), decision_of(t));
            if td.rank() > od.rank() {
                Outcome { decision: td, deciding: Deciding { source: Source::Team, rule: Some(name(t)) }, conflict: None }
            } else {
                let conflict = if td.rank() < od.rank() {
                    Some(format!("A team rule ({}) would allow more than the org rule ({}); the org rule wins.", name(t), name(o)))
                } else if td.approver() != od.approver() {
                    Some(format!("A team rule ({}) names another approver than the org rule ({}); the org rule wins.", name(t), name(o)))
                } else {
                    None
                };
                Outcome { decision: od, deciding: Deciding { source: Source::Org, rule: Some(name(o)) }, conflict }
            }
        }
    }
}

fn classify(current: &Decision, proposed: &Decision) -> Change {
    match (current, proposed) {
        (Decision::Blocked, Decision::Blocked) => Change::Unchanged,
        (_, Decision::Blocked) => Change::BecomesBlocked,
        (Decision::Blocked, _) => Change::NewlyAllowed,
        (c, p) if c.approver() != p.approver() => Change::ApproverChanged,
        _ => Change::Unchanged,
    }
}

fn guidance(state: RunState, change: Change) -> &'static str {
    match (state, change) {
        (_, Change::Unchanged) => "No change.",
        (RunState::Queued, _) => "Queued: decided under the new policy when it is dispatched, with a fresh authorization check.",
        (RunState::Running, _) => "Running: keeps going; its next protected action must pass a fresh authorization check under the new policy.",
    }
}

fn view(source: Source, rules: &[&Value]) -> Vec<RuleView> {
    rules
        .iter()
        .map(|r| RuleView {
            source,
            action: r["action"].as_str().unwrap_or_default().to_string(),
            applies_to: r["appliesTo"].as_str().unwrap_or("Everyone").to_string(),
            decision: decision_of(r),
        })
        .collect()
}

/// The impact report. Pure: same inputs, same report; nothing is dispatched or stored.
pub fn simulate(inp: &Inputs) -> Report {
    let mut warnings = Vec::new();
    if inp.current.is_none() {
        warnings.push(Warning {
            code: "no_published_policy".into(),
            message: "No agent policy is published yet, so the current policy allows everything.".into(),
        });
    }
    let cur_org = rules_of(inp.current, "Current org policy", &mut warnings);
    let new_org = rules_of(Some(inp.proposed), "Proposed draft", &mut warnings);
    let team_rules: Vec<(&FixtureTeam, Vec<&Value>)> = inp
        .teams
        .iter()
        .map(|t| {
            let list: Vec<&Value> = t.rules.iter().filter(|r| r["action"].as_str().is_some_and(|a| !a.trim().is_empty())).collect();
            (t, list)
        })
        .collect();

    let teams = team_rules
        .iter()
        .map(|(t, rules)| {
            let mut current = view(Source::Org, &cur_org);
            current.extend(view(Source::Team, rules));
            let mut proposed = view(Source::Org, &new_org);
            proposed.extend(view(Source::Team, rules));
            TeamRules { team_id: t.id.clone(), label: t.label.clone(), role: t.role.clone(), current, proposed }
        })
        .collect();

    let (mut queued, mut running, mut unevaluated) = (vec![], vec![], vec![]);
    let mut counts = Counts::default();
    for o in inp.orders {
        let Some((team, rules)) = team_rules.iter().find(|(t, _)| t.id == o.team_id) else {
            warnings.push(Warning { code: "unknown_team".into(), message: format!("Work order {} names a team that is not in the fixtures; it is not evaluated.", o.id) });
            unevaluated.push(o.id.clone());
            continue;
        };
        let role = team.role.as_deref();
        let current = evaluate(&cur_org, rules, role, &o.action, &o.input);
        let proposed = evaluate(&new_org, rules, role, &o.action, &o.input);
        let change = classify(&current.decision, &proposed.decision);
        match change {
            Change::Unchanged => counts.unchanged += 1,
            Change::BecomesBlocked => counts.becomes_blocked += 1,
            Change::NewlyAllowed => counts.newly_allowed += 1,
            Change::ApproverChanged => counts.approver_changed += 1,
        }
        let case = CaseResult {
            order_id: o.id.clone(),
            team_id: o.team_id.clone(),
            state: o.state,
            action: o.action.clone(),
            change,
            current,
            proposed,
            guidance: guidance(o.state, change).into(),
            fresh_authorization_required: change != Change::Unchanged,
        };
        match o.state {
            RunState::Queued => queued.push(case),
            RunState::Running => running.push(case),
        }
    }
    Report { teams, queued, running, unevaluated, counts, warnings }
}

/// What one team's lead may see: that team's rules and orders only. Other teams' rules, orders and the ids of orders that
/// are not theirs are removed. Org rules stay: they apply to everyone.
pub fn redact_for_team(report: &Report, team_id: &str) -> Report {
    let mut r = report.clone();
    r.teams.retain(|t| t.team_id == team_id);
    r.queued.retain(|c| c.team_id == team_id);
    r.running.retain(|c| c.team_id == team_id);
    r.unevaluated.clear();
    r.warnings.retain(|w| w.code != "unknown_team");
    r.counts = Counts::default();
    for c in r.queued.iter().chain(r.running.iter()) {
        match c.change {
            Change::Unchanged => r.counts.unchanged += 1,
            Change::BecomesBlocked => r.counts.becomes_blocked += 1,
            Change::NewlyAllowed => r.counts.newly_allowed += 1,
            Change::ApproverChanged => r.counts.approver_changed += 1,
        }
    }
    r
}

// ---------------------------------------------------------------- stored preview

/// A report pinned to the draft it evaluated.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewRow {
    pub id: String,
    pub org_id: String,
    pub area: String,
    /// Hash of the exact draft content evaluated.
    pub draft_hash: String,
    pub draft_version: i64,
    /// The published version the preview compared against (0 when none).
    pub base_version: i64,
    pub created_by: String,
    pub created_at: i64,
    pub report: Report,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Freshness {
    Fresh,
    /// The draft was edited after the preview.
    DraftChanged,
    /// The draft was discarded or published after the preview.
    DraftGone,
    /// Another publish moved the baseline the preview compared against.
    BaselineMoved,
}

/// Whether a stored preview still describes what publishing would do.
pub fn freshness(row: &PreviewRow, draft: Option<&Value>, published_version: i64) -> Freshness {
    match draft {
        None => Freshness::DraftGone,
        Some(d) if content_hash(d) != row.draft_hash => Freshness::DraftChanged,
        Some(_) if published_version != row.base_version => Freshness::BaselineMoved,
        Some(_) => Freshness::Fresh,
    }
}
