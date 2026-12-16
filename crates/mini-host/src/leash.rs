//! Earned leash (TRUST-SPEC.md 6.12, build step 9b; TRUST-HOST.md Part 4): a lasting yes can grow, for a limited time,
//! from the record of how it behaved. It is a proposal engine on top of the ledger, not a second permission system: the
//! host never widens a line by itself. It keeps an append-only history per line (`leash_history` in mini-store), derives
//! the counters from it, computes a proposal the person may accept or refuse, and shortens a line on its own only when
//! that tightens: a rewind of a step the line approved, a "Not now", an expiry.
//!
//! The first half of this file is pure and is the twin of `ui/shell/src/state/leash.ts` (`maxLeash`, `leashCounters`,
//! `leashProposal`), checked against the shared cases in `sdk/js/contract/leash-proposal.cases.json`. The second half
//! reads and writes the stores.
//!
//! Defaults: proposals (the only thing that can widen) are off until the person turns on the Labs switch `labs.leash`
//! (a core setting, `false` when absent). Shortening is always on, because it only tightens. Accepting is always the
//! person's own act, from the main window or Settings.

use crate::state::HostState;
use crate::trust::TrustLine;
use crate::trust_model::{self, DAY_MS};
use mini_contract::{now_ms, ActionKind, Actor, ErrorCode, Event, MiniError, MiniResult, RequestStatus, Risk, Rule, RuleDecision};
use mini_store::LeashRow;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

// ================================================================ pure (twin of ui/shell/src/state/leash.ts)

/// The core setting that turns proposals on (Settings › Labs). Off when absent: nothing is ever proposed until the person
/// turns it on. Shortening does not depend on it.
pub const SETTING: &str = "labs.leash";
/// Clean uses needed to propose level 2, and level 3 (6.12 "Pure function").
pub const STREAK_FOR_2: u64 = 3;
pub const STREAK_FOR_3: u64 = 8;
/// Clean uses Mini waits for after "Not now" or a rewind before it proposes again.
pub const COOL_USES: u64 = 3;
/// "Not now" on a widened line shortens it to at most a week.
pub const NOT_NOW_CAP_MS: i64 = 7 * DAY_MS;

/// The highest leash a kind may earn at a risk, read off the 5.4 matrix: 3 where the cell offers Always, 2 where it
/// offers a task yes (T or T·) but no Always, 1 otherwise. High risk is always 1. So send and delete stop at 2, and pay,
/// install and anything high are 1: no proposal at all.
pub fn max_leash(kind: ActionKind, risk: Risk) -> u8 {
    let r = trust_model::risk_for_kind(kind, risk);
    if r == Risk::High {
        return 1;
    }
    let cell = trust_model::matrix_cell(kind, r);
    let parts: Vec<&str> = cell.split(' ').collect();
    if parts.contains(&"A") {
        3
    } else if parts.contains(&"T") || parts.contains(&"T·") {
        2
    } else {
        1
    }
}

/// What happened to a line (`leash_history.event`): the spec's events, plus `struck`, `denied` and `reported`, which reset
/// the streak (the shell's `LeashEvent`).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum LeashEvent {
    Used,
    Rewound,
    Forgiven,
    Proposed,
    Widened,
    Declined,
    Shortened,
    Expired,
    Struck,
    Denied,
    Reported,
}

impl LeashEvent {
    pub fn as_str(self) -> &'static str {
        match self {
            LeashEvent::Used => "used",
            LeashEvent::Rewound => "rewound",
            LeashEvent::Forgiven => "forgiven",
            LeashEvent::Proposed => "proposed",
            LeashEvent::Widened => "widened",
            LeashEvent::Declined => "declined",
            LeashEvent::Shortened => "shortened",
            LeashEvent::Expired => "expired",
            LeashEvent::Struck => "struck",
            LeashEvent::Denied => "denied",
            LeashEvent::Reported => "reported",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "used" => Some(LeashEvent::Used),
            "rewound" => Some(LeashEvent::Rewound),
            "forgiven" => Some(LeashEvent::Forgiven),
            "proposed" => Some(LeashEvent::Proposed),
            "widened" => Some(LeashEvent::Widened),
            "declined" => Some(LeashEvent::Declined),
            "shortened" => Some(LeashEvent::Shortened),
            "expired" => Some(LeashEvent::Expired),
            "struck" => Some(LeashEvent::Struck),
            "denied" => Some(LeashEvent::Denied),
            "reported" => Some(LeashEvent::Reported),
            _ => None,
        }
    }
    fn resets(self) -> bool {
        matches!(self, LeashEvent::Rewound | LeashEvent::Struck | LeashEvent::Denied | LeashEvent::Reported)
    }
    fn cools(self) -> bool {
        matches!(self, LeashEvent::Rewound | LeashEvent::Declined)
    }
}

/// One history entry, as the pure functions read it (`LeashHistoryEntry` in the shell).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub at: i64,
    pub event: LeashEvent,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub because: Option<String>,
    /// On `used`: the run was flagged by the guard. The use does not count, and while it is the last use, it blocks.
    #[serde(default)]
    pub flagged_run: bool,
    /// On `forgiven`: the `at` of the rewind it forgives.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub of: Option<i64>,
}

/// The counters, derived from the history (`LeashCounters` in the shell).
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Counters {
    pub uses: u64,
    pub rewinds: u64,
    pub forgiven: u64,
    pub clean_streak: u64,
    pub streak_since: Option<i64>,
    pub forgiven_in_streak: u64,
    pub cool_until_clean: u64,
    pub last_use_flagged: bool,
}

/// The counters of a history, in time order (a stable sort, so entries at the same time keep their order).
pub fn counters(history: &[HistoryEntry]) -> Counters {
    let mut sorted: Vec<&HistoryEntry> = history.iter().collect();
    sorted.sort_by_key(|e| e.at);
    let forgiven_at: Vec<i64> = sorted.iter().filter(|e| e.event == LeashEvent::Forgiven).filter_map(|e| e.of).collect();
    let mut c = Counters::default();
    for e in sorted {
        if e.event == LeashEvent::Used {
            c.uses += 1;
            c.last_use_flagged = e.flagged_run;
            if !e.flagged_run {
                if c.clean_streak == 0 {
                    c.streak_since = Some(e.at);
                }
                c.clean_streak += 1;
                c.cool_until_clean = c.cool_until_clean.saturating_sub(1);
            }
            continue;
        }
        if e.event == LeashEvent::Rewound {
            if forgiven_at.contains(&e.at) {
                c.forgiven += 1;
                if c.clean_streak > 0 {
                    c.forgiven_in_streak += 1;
                }
                continue;
            }
            c.rewinds += 1;
        }
        if e.event.resets() {
            c.clean_streak = 0;
            c.streak_since = None;
            c.forgiven_in_streak = 0;
        }
        if e.event.cools() {
            c.cool_until_clean = COOL_USES;
        }
    }
    c
}

/// How long an earned widening lasts: the longest a card gives at medium risk (30 days), never longer than the line's own
/// risk allows. `None` at high risk.
pub fn earned_ms(risk: Risk) -> Option<i64> {
    let own = trust_model::expiry_for(risk)?;
    let earned = trust_model::expiry_for(Risk::Medium)?;
    Some(own.1.min(earned.1))
}

/// The most a source may earn: harness, org and app never; guest and task lines only level 2.
fn source_cap(source: &str) -> u8 {
    match source {
        "you" => 3,
        "guest" | "task" => 2,
        _ => 1,
    }
}

/// The level a line holds now: an ended or expired widened line asks every time again, and so does one with no end.
pub fn level_at(level: u8, ends_at: Option<i64>, now: i64) -> u8 {
    if level <= 1 {
        return 1;
    }
    match ends_at {
        Some(end) if end > now => level,
        _ => 1,
    }
}

fn level_phrase(level: u8) -> &'static str {
    match level {
        3 => "runs without asking",
        2 => "asks once per task",
        _ => "asks every time",
    }
}

fn verb(kind: ActionKind) -> &'static str {
    match kind {
        ActionKind::Send => "send messages",
        ActionKind::Pay => "pay",
        ActionKind::Delete => "delete",
        ActionKind::Edit => "edit files",
        ActionKind::Run => "run commands",
        ActionKind::Site => "open pages",
        ActionKind::Share => "share data",
        ActionKind::Install => "install apps",
        ActionKind::Guest => "work in the pane",
        ActionKind::Credential => "fill saved logins",
        ActionKind::Connect => "connect",
        ActionKind::Update => "update apps",
        ActionKind::Other => "act",
    }
}

/// The line a proposal is about (`LeashSubject` in the shell).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Subject {
    pub kind: ActionKind,
    pub risk: Risk,
    pub source: String,
    pub status: String,
    pub level: u8,
    pub who: String,
    pub where_label: String,
    #[serde(default)]
    pub ends_at: Option<i64>,
}

/// One of the proposal card's four cells.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Cell {
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sub: Option<String>,
}

/// A proposal (`LeashProposal` in the shell): a card the person accepts ("Widen for 30 days") or refuses ("Not now").
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub from: u8,
    pub to: u8,
    pub title: String,
    pub because: String,
    pub what: Cell,
    pub r#where: Cell,
    pub cost: Cell,
    pub undo: Cell,
    pub accept_label: String,
    pub offered_at: i64,
    pub ends_at: i64,
    pub counters: Counters,
}

/// The proposal for a line, or `None` (the shell's `leashProposal`). Level 1 to 2 needs 3 clean uses in a row, 2 to 3
/// needs 8, one step at a time. None when the ceiling (`max_leash`, the source's cap, `ceiling` if given) is not higher,
/// an org ceiling covers the line, the line is overridden, struck or ended, Mini is cooling down after "Not now" or a
/// rewind, or the last use came from a run the guard flagged. `format_day` writes the days in the sentences.
pub fn leash_proposal(line: &Subject, history: &[HistoryEntry], ceiling: Option<u8>, now: i64, org_ceiling: bool, format_day: &dyn Fn(i64) -> String) -> Option<Proposal> {
    if org_ceiling || matches!(line.status.as_str(), "overridden" | "revoked" | "ended") {
        return None;
    }
    let max = max_leash(line.kind, line.risk);
    let cap = ceiling.unwrap_or(max).min(max).min(source_cap(&line.source));
    let from = level_at(line.level, line.ends_at, now);
    if from >= cap {
        return None;
    }
    let to = from + 1;
    let c = counters(history);
    let need = if to == 3 { STREAK_FOR_3 } else { STREAK_FOR_2 };
    if c.last_use_flagged || c.cool_until_clean > 0 || c.clean_streak < need {
        return None;
    }
    let ms = earned_ms(line.risk)?;
    let ends_at = now + ms;
    let days = ((ms as f64) / (DAY_MS as f64)).round() as i64;
    let placed = !line.where_label.is_empty() && line.where_label != "Anywhere";
    let where_words = if placed { format!(" in {}", line.where_label) } else { String::new() };
    let title = if to == 3 {
        format!("Let {} {}{} without asking", line.who, verb(line.kind), where_words)
    } else {
        format!("Let {} {}{}, asking once per task", line.who, verb(line.kind), where_words)
    };
    let forgave = match c.forgiven_in_streak {
        0 => "no rewinds".to_string(),
        1 => "one rewind you forgave".to_string(),
        n => format!("{n} rewinds you forgave"),
    };
    let since = c.streak_since.map(|at| format!(" since {}", format_day(at))).unwrap_or_default();
    let because = format!(
        "Because the last {n} runs went clean: {n} {u}{since}, {forgave}. Nothing widens until you accept, and it ends on its own.",
        n = c.clean_streak,
        u = if c.clean_streak == 1 { "use" } else { "uses" },
    );
    Some(Proposal {
        from,
        to,
        title,
        because,
        what: Cell { text: format!("Widen to {}", level_phrase(to)), sub: Some(format!("From {}", level_phrase(from))) },
        r#where: Cell {
            text: if line.where_label.is_empty() { "Anywhere".into() } else { line.where_label.clone() },
            sub: placed.then(|| "This place only".to_string()),
        },
        cost: Cell { text: "Nothing".into(), sub: None },
        undo: Cell { text: format!("Ends {}", format_day(ends_at)), sub: Some(format!("{days} days. A rewind shortens it at once.")) },
        accept_label: format!("Widen for {days} days"),
        offered_at: now,
        ends_at,
        counters: c,
    })
}

/// Civil date (UTC) of a time: (year, month 1-12, day 1-31).
fn civil(ms: i64) -> (i64, u32, u32) {
    let z = ms.div_euclid(DAY_MS) + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = yoe + era * 400 + i64::from(m <= 2);
    (y, m, d)
}

/// "2026-12-09" (UTC), the shared cases' format.
pub fn iso_day(ms: i64) -> String {
    let (y, m, d) = civil(ms);
    format!("{y:04}-{m:02}-{d:02}")
}

/// "9 December" (UTC), the host's words for a day in a `because` sentence.
pub fn long_day(ms: i64) -> String {
    const MONTHS: [&str; 12] = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
    let (_, m, d) = civil(ms);
    format!("{d} {}", MONTHS[(m - 1) as usize])
}

// ================================================================ the host

/// kv namespace of runs the guard flagged (a stained call was made in them): `<task>` → `{ at }`. A use in such a run does
/// not count, and while it is a line's last use, the line gets no proposal.
pub const FLAGGED_NS: &str = "core:leash-flagged";
/// How long a flagged run is remembered.
const FLAGGED_KEEP_MS: i64 = 2 * DAY_MS;
/// The longest a widened line may run from when it was widened, with a minute's slack for clocks.
const WIDENED_MAX_MS: i64 = 30 * DAY_MS + 60_000;

/// Whether proposals are on (the Labs switch `labs.leash`; off when absent).
pub fn proposals_on(state: &HostState) -> bool {
    matches!(state.setting_cached(SETTING), Ok(Some(Value::Bool(true))))
}

/// A line's history, as the pure functions read it. Rows with an unknown event are skipped.
pub fn history(state: &HostState, line_id: &str) -> Vec<LeashRow> {
    state.store.leash_history(line_id).unwrap_or_default()
}

fn entries(rows: &[LeashRow]) -> Vec<HistoryEntry> {
    rows.iter()
        .filter_map(|r| {
            Some(HistoryEntry {
                at: r.at,
                event: LeashEvent::parse(&r.event)?,
                run_id: r.run_id.clone(),
                because: r.because.clone(),
                flagged_run: r.detail["flaggedRun"].as_bool().unwrap_or(false),
                of: r.detail["of"].as_i64(),
            })
        })
        .collect()
}

/// The level the history last gave the line and since when: a `widened` row's level, until a shortening, an expiry or a
/// strike. `None` when no widening stands.
pub(crate) fn widened(rows: &[LeashRow]) -> Option<(u8, i64)> {
    let mut out = None;
    for r in rows {
        match r.event.as_str() {
            "widened" => out = Some((r.detail["level"].as_u64().unwrap_or(1).clamp(1, 3) as u8, r.at)),
            "shortened" | "expired" | "struck" => out = None,
            _ => {}
        }
    }
    out.filter(|(level, _)| *level > 1)
}

/// The leash of a rule, read off the line (6.12 "Levels, as ledger lines"): an allow rule runs without asking (3); an
/// ask rule the person widened, still inside its end, asks once per task (2); any other ask rule asks every time (1). A
/// deny rule has no leash. A widening with no end, or an end further than 30 days from when it was given, is not
/// honoured: the line reads as 1. Returns the level and since when it holds.
pub fn level_of(rule: &Rule, rows: &[LeashRow], now: i64) -> Option<(u8, i64)> {
    let w = widened(rows);
    match rule.decision {
        RuleDecision::Deny => None,
        RuleDecision::Allow => Some((3, w.map_or(rule.created_at, |(_, since)| since))),
        RuleDecision::Ask => match (w, rule.expires_at) {
            (Some((2, since)), Some(end)) if end > now && end - since <= WIDENED_MAX_MS => Some((2, since)),
            _ => {
                // A strike that ended a widening says why (its `because`); a strike of a line that already asked does not.
                let since = rows
                    .iter()
                    .rev()
                    .find(|r| matches!(r.event.as_str(), "shortened" | "expired") || (r.event == "struck" && r.because.is_some()))
                    .map_or(rule.created_at, |r| r.at);
                Some((1, since))
            }
        },
    }
}

/// Whether a rule can carry a leash at all: a person's own line (local) for the agent or external agents.
fn leash_rule(rule: &Rule) -> bool {
    rule.source == "local" && matches!(rule.actor_kind.as_str(), "agent" | "external")
}

/// What `/trust` shows of a line's leash (spec `LeashMeta`, plus `because`, `max` and the full proposal card).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LeashMeta {
    pub level: u8,
    /// When the line reached this level.
    pub since: i64,
    /// Mirrors `expiresAt` at levels 2 and 3; `null` at level 1.
    pub ends_at: Option<i64>,
    /// Uses since `since`.
    pub uses: u64,
    pub rewinds: u64,
    pub forgiven: u64,
    pub clean_streak: u64,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub cool_until_clean: u64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub last_use_flagged: bool,
    /// The most this line could ever earn (the matrix, the source, an exact action).
    pub max: u8,
    /// The newest sentence saying why the line is as it is ("Because you rewound it on 4 December, ...").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub because: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal: Option<Proposal>,
    /// The newest rewinds of a step this line approved (at most [`TICKS_SHOWN`], oldest first): each a red tick the person
    /// may forgive, which then shows as a ring (6.12 "Forgive"). Absent when there are none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub ticks: Vec<LeashTick>,
}

/// How many rewinds a line's row shows as ticks.
pub const TICKS_SHOWN: usize = 5;

/// One rewind of a step the line approved, as the ledger row shows it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LeashTick {
    /// When the rewind was recorded: what `POST /trust/{lineId}/leash/forgive` takes as `at`.
    pub at: i64,
    /// The person forgave it: it counts as clean.
    pub forgiven: bool,
    /// The run whose step was rewound.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run: Option<String>,
}

fn forgiven_of(rows: &[LeashRow]) -> Vec<i64> {
    rows.iter().filter(|r| r.event == "forgiven").filter_map(|r| r.detail["of"].as_i64()).collect()
}

fn ticks(rows: &[LeashRow]) -> Vec<LeashTick> {
    let forgiven = forgiven_of(rows);
    let all: Vec<LeashTick> =
        rows.iter().filter(|r| r.event == "rewound").map(|r| LeashTick { at: r.at, forgiven: forgiven.contains(&r.at), run: r.run_id.clone() }).collect();
    all[all.len().saturating_sub(TICKS_SHOWN)..].to_vec()
}

fn is_zero(n: &u64) -> bool {
    *n == 0
}

/// The risk the leash goes by for a line: a run line made in Settings covers any command, so it is high unless the line
/// was made from a request whose command Mini saw.
fn leash_risk(rule: &Rule, line: &TrustLine) -> Risk {
    let from_request = rule.created_from.as_ref().is_some_and(|o| o.request_id.is_some());
    if line.kind == ActionKind::Run && !from_request && rule.risk.is_none() {
        Risk::High
    } else {
        line.risk
    }
}

/// The most a rule may earn beyond the matrix: a line with a wildcard action stops at 2 unless it edits or is a guest's
/// pane scope (a pane scope is a rule with the pane's app prefix, spec 7).
fn rule_ceiling(rule: &Rule, kind: ActionKind) -> u8 {
    if rule.action_pattern.contains(['*', '?']) && !matches!(kind, ActionKind::Edit | ActionKind::Guest) {
        2
    } else {
        3
    }
}

/// An org ceiling covers the line (rule 5): in an org's context a mode cap below Full sets a person's allow lines aside,
/// and an `agent.highRisk` entry for the action asks or blocks whatever the line says.
fn org_ceiling(state: &HostState, rule: &Rule) -> bool {
    let Ok(ctx) = state.current_context() else { return false };
    if ctx.org.is_none() {
        return false;
    }
    let eff = crate::policy::effective(state, &ctx);
    if crate::policy::limit_mode(&eff, "full") != "full" {
        return true;
    }
    let actor = Actor::Agent { run_id: String::new(), app_id: String::new() };
    let action = rule.action_pattern.replace(['*', '?'], "");
    crate::policy::high_risk(&eff, &actor, &action, &json!({})).is_some()
}

/// The index of the newest row that answers or resets a proposal: after it, a `proposed` row still waits.
fn last_answer(rows: &[LeashRow]) -> Option<usize> {
    rows.iter().rposition(|r| matches!(r.event.as_str(), "widened" | "declined" | "shortened" | "expired" | "struck" | "rewound" | "denied" | "reported"))
}

/// The `proposed` row that still waits for an answer, if any.
fn pending_proposed(rows: &[LeashRow]) -> Option<&LeashRow> {
    let i = rows.iter().rposition(|r| r.event == "proposed")?;
    (last_answer(rows).is_none_or(|a| a < i)).then(|| &rows[i])
}

/// The proposal for a rule's line, or `None`. Only with proposals on, for a person's own ask line (an allow line already
/// runs without asking), within every ceiling.
fn proposal_for(state: &HostState, rule: &Rule, line: &TrustLine, rows: &[LeashRow], now: i64) -> Option<Proposal> {
    if !proposals_on(state) || !leash_rule(rule) || rule.decision != RuleDecision::Ask {
        return None;
    }
    let (level, _) = level_of(rule, rows, now)?;
    let subject = Subject {
        kind: line.kind,
        risk: leash_risk(rule, line),
        source: line.source.clone(),
        status: line.status.clone(),
        level,
        who: line.who.name.clone(),
        where_label: line.where_label.clone(),
        ends_at: (level > 1).then_some(rule.expires_at).flatten(),
    };
    let mut p = leash_proposal(&subject, &entries(rows), Some(rule_ceiling(rule, line.kind)), now, org_ceiling(state, rule), &long_day)?;
    if let Some(row) = pending_proposed(rows) {
        p.offered_at = row.at;
    }
    Some(p)
}

/// The leash of a rule's line for `/trust`, or `None` for a line that carries none (org, deny, an app's own rule).
pub fn meta_for(state: &HostState, rule: &Rule, line: &TrustLine, now: i64) -> Option<LeashMeta> {
    if !leash_rule(rule) {
        return None;
    }
    let rows = history(state, &line.id);
    let (level, since) = level_of(rule, &rows, now)?;
    let c = counters(&entries(&rows));
    let uses = rows.iter().filter(|r| r.event == "used" && r.at >= since).count() as u64;
    let max = max_leash(line.kind, leash_risk(rule, line)).min(source_cap(&line.source)).min(rule_ceiling(rule, line.kind));
    Some(LeashMeta {
        level,
        since,
        ends_at: if level > 1 { rule.expires_at } else { None },
        uses,
        rewinds: c.rewinds,
        forgiven: c.forgiven,
        clean_streak: c.clean_streak,
        cool_until_clean: c.cool_until_clean,
        last_use_flagged: c.last_use_flagged,
        max,
        because: rows.iter().rev().find_map(|r| r.because.clone()),
        proposal: proposal_for(state, rule, line, &rows, now),
        ticks: ticks(&rows),
    })
}

fn row(line_id: &str, at: i64, event: LeashEvent, run_id: Option<&str>, because: Option<String>, detail: Value) -> LeashRow {
    LeashRow { line_id: line_id.to_string(), at, event: event.as_str().into(), run_id: run_id.map(String::from), because, detail }
}

fn changed(state: &HostState, line_id: &str, rules: bool) {
    state.emit(Event::new("trust.changed", json!({ "line": line_id, "leash": true })));
    if rules {
        state.emit(Event::new("rules.changed", json!({ "rule": line_id.trim_start_matches("rule:") })));
    }
}

fn audit(state: &HostState, actor: &Actor, kind: &str, rule_action: &str, summary: String, detail: Value, task: Option<&str>) {
    state.log(actor, None, kind, Some(rule_action), summary, "ok", detail, task, None);
}

/// The level of an ask line now (1 or 2), for the request it raises.
pub fn ask_level(state: &HostState, rule: &Rule) -> u8 {
    let rows = history(state, &format!("rule:{}", rule.id));
    level_of(rule, &rows, now_ms()).map_or(1, |(l, _)| l)
}

/// A question raised by a line at level 2 (6.12): the card offers only the bound task yes and Don't allow (in the card's
/// own order), the task yes primary. A card with no task yes to offer (no place to bind, no task) is left as it is.
pub fn narrow_to_task(r: &mut mini_contract::ApprovalRequest) {
    let Some(offers) = r.detail["card"]["offers"].as_array_mut() else { return };
    if !offers.iter().any(|o| o["id"] == "task") {
        return;
    }
    offers.retain(|o| o["id"] == "task" || o["id"] == "deny");
    for o in offers.iter_mut() {
        if let Some(m) = o.as_object_mut() {
            if m.get("id").and_then(Value::as_str) == Some("task") {
                m.insert("primary".into(), Value::Bool(true));
            } else {
                m.remove("primary");
            }
        }
    }
}

// ---------------------------------------------------------------- flagged runs and uses

/// A run the guard flagged: a stained call was made in it (TRUST-HOST.md Part 2). Its uses do not count.
pub fn flag_run(state: &HostState, task: &str) {
    let now = now_ms();
    if let Ok(old) = state.store.kv_get_prefix(FLAGGED_NS, "") {
        for (k, v) in old {
            if v["at"].as_i64().is_none_or(|at| now - at > FLAGGED_KEEP_MS) {
                let _ = state.store.kv_delete(FLAGGED_NS, &k);
            }
        }
    }
    let _ = state.store.kv_set(FLAGGED_NS, task, &json!({ "at": now }));
}

fn run_flagged(state: &HostState, task: Option<&str>) -> bool {
    let Some(t) = task else { return false };
    let rev = state.store.kv_leash_flagged_revision();
    if let Ok(g) = state.caches.leash_flagged.read() {
        if g.0 == rev {
            if let Some(&hit) = g.1.get(t) {
                return hit;
            }
        }
    }
    let hit = state.store.kv_get(FLAGGED_NS, t).ok().flatten().is_some();
    if let Ok(mut g) = state.caches.leash_flagged.write() {
        if g.0 != rev || g.1.len() > 256 {
            g.0 = rev;
            g.1.clear();
        }
        g.1.insert(t.to_string(), hit);
    }
    hit
}

/// A call ran on a line (`rule:<id>`: an allow rule, or an ask line whose question the person said yes to): append `used`,
/// marked when the run was flagged, and propose when the line has earned it (with proposals on).
pub fn note_use(state: &HostState, line_id: &str, task: Option<&str>) {
    if !line_id.starts_with("rule:") {
        return;
    }
    let flagged = run_flagged(state, task);
    if let Some(t) = task {
        let rev = state.store.leash_revision();
        let key = (line_id.to_string(), t.to_string());
        if let Ok(g) = state.caches.leash_counted.read() {
            if g.0 == rev {
                if let Some(&was_flagged) = g.1.get(&key) {
                    if was_flagged || !flagged {
                        return;
                    }
                }
            }
        }
        if counted_in_run(&history(state, line_id), t, flagged) {
            if let Ok(mut g) = state.caches.leash_counted.write() {
                if g.0 != rev || g.1.len() > 512 {
                    g.0 = rev;
                    g.1.clear();
                }
                g.1.insert(key, flagged);
            }
            return;
        }
    }
    let detail = if flagged { json!({ "flaggedRun": true }) } else { Value::Null };
    if state.store.leash_append(&[row(line_id, now_ms(), LeashEvent::Used, task, None, detail)]).is_err() {
        return;
    }
    if let Some(t) = task {
        let rev = state.store.leash_revision();
        if let Ok(mut g) = state.caches.leash_counted.write() {
            if g.0 != rev || g.1.len() > 512 {
                g.0 = rev;
                g.1.clear();
            }
            g.1.insert((line_id.to_string(), t.to_string()), flagged);
        }
    }
    maybe_propose(state, line_id);
}

/// A run counts once on a line: "the last 8 runs went clean" means 8 runs, not 8 calls in one run under a task yes.
/// Another call in a run already counted is not a new use, unless the run has since been flagged (that use is recorded,
/// so the streak sees it) or something reset the streak after it.
fn counted_in_run(rows: &[LeashRow], task: &str, flagged: bool) -> bool {
    let mut seen: Option<bool> = None; // Some(flagged) of the run's use since the last reset
    for r in rows {
        let Some(event) = LeashEvent::parse(&r.event) else { continue };
        if event == LeashEvent::Used && r.run_id.as_deref() == Some(task) {
            let was = r.detail["flaggedRun"].as_bool().unwrap_or(false);
            seen = Some(seen.unwrap_or(false) || was);
        } else if event.resets() {
            seen = None;
        }
    }
    seen.is_some_and(|was| was || !flagged)
}

/// Append a row that changes no line (`struck`, `denied`).
pub fn note(state: &HostState, line_id: &str, event: LeashEvent, task: Option<&str>) {
    let _ = state.store.leash_append(&[row(line_id, now_ms(), event, task, None, Value::Null)]);
}

/// When a line has earned a proposal and none waits yet, record `proposed` and log `leash.proposed` (nothing changes on
/// the line).
fn maybe_propose(state: &HostState, line_id: &str) {
    let Some(id) = line_id.strip_prefix("rule:") else { return };
    let Ok(Some(rule)) = state.store.rule_get(id) else { return };
    let now = now_ms();
    let rows = history(state, line_id);
    if pending_proposed(&rows).is_some() {
        return;
    }
    let line = crate::trust::line_from_rule(state, &rule, now);
    let Some(p) = proposal_for(state, &rule, &line, &rows, now) else { return };
    if state.store.leash_append(&[row(line_id, now, LeashEvent::Proposed, None, Some(p.because.clone()), json!({ "to": p.to }))]).is_err() {
        return;
    }
    audit(state, &Actor::System, "leash.proposed", &rule.action_pattern, p.title.clone(), json!({ "line": line_id, "to": p.to, "because": p.because }), None);
    changed(state, line_id, false);
}

// ---------------------------------------------------------------- accept and decline (the person's own act)

/// Where the person may answer a proposal (rule 7): the main window (no `via`, or `main`), Settings, the ledger or the
/// Requests page. Never the island, the menu bar, the phone, the lock screen, a Portal or the Dashboard.
pub const ANSWER_SURFACES: &[&str] = &["main", "settings", "ledger", "requests"];

/// The body of `POST /api/v1/trust/{lineId}/leash/accept` and `/decline`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerBody {
    /// The level the person saw on the card; refused when the proposal has changed since.
    #[serde(default)]
    pub to: Option<u8>,
    /// Where the person answered (as `decidedVia`).
    #[serde(default)]
    pub via: Option<String>,
}

fn refusal(code: ErrorCode, message: &str, reason: &str) -> MiniError {
    MiniError::new(code, message).with_detail(json!({ "reason": reason }))
}

/// Refuse an answer from a surface that is not the main window or Settings.
pub fn check_surface(via: Option<&str>) -> MiniResult<()> {
    match via {
        None => Ok(()),
        Some(v) if ANSWER_SURFACES.contains(&v) => Ok(()),
        Some(_) => Err(refusal(ErrorCode::Forbidden, "Answer this in Mini's main window or in Settings.", "surface_not_allowed")),
    }
}

fn leash_line(state: &HostState, line_id: &str) -> MiniResult<Rule> {
    let id = line_id.strip_prefix("rule:").filter(|id| !id.is_empty()).ok_or_else(|| refusal(ErrorCode::NotFound, "No such line.", "not_a_leash_line"))?;
    let rule = state.store.rule_get(id)?.ok_or_else(|| MiniError::not_found("No such line."))?;
    if !leash_rule(&rule) {
        return Err(refusal(ErrorCode::Forbidden, "This line cannot be widened.", "not_a_leash_line"));
    }
    Ok(rule)
}

fn line_with_meta(state: &HostState, rule: &Rule, now: i64) -> TrustLine {
    let mut line = crate::trust::line_from_rule(state, rule, now);
    line.leash = meta_for(state, rule, &line, now);
    line
}

/// `POST /api/v1/trust/{lineId}/leash/accept`: the person widens the line one level, as the proposal says. The line ends
/// 30 days from now (never later); level 2 keeps it an ask line (the first call in a task asks), level 3 makes it an
/// allow line. Refused with `no_proposal` when there is no proposal now (proposals off, not earned, cooling down, a
/// flagged run, an org ceiling), and with `proposal_changed` when it no longer goes to `to`. Logs `leash.widened`.
pub fn accept(state: &HostState, line_id: &str, body: &AnswerBody) -> MiniResult<TrustLine> {
    check_surface(body.via.as_deref())?;
    let rule = leash_line(state, line_id)?;
    let now = now_ms();
    let line = crate::trust::line_from_rule(state, &rule, now);
    let rows = history(state, line_id);
    let p = proposal_for(state, &rule, &line, &rows, now).ok_or_else(|| refusal(ErrorCode::Conflict, "There is nothing to widen here now.", "no_proposal"))?;
    if body.to.is_some_and(|to| to != p.to) {
        return Err(refusal(ErrorCode::Conflict, "This proposal changed. Look at it again.", "proposal_changed"));
    }
    let risk = leash_risk(&rule, &line);
    let ms = earned_ms(risk).ok_or_else(|| refusal(ErrorCode::Conflict, "There is nothing to widen here now.", "no_proposal"))?;
    if p.to > max_leash(line.kind, risk) {
        return Err(refusal(ErrorCode::Conflict, "There is nothing to widen here now.", "no_proposal"));
    }
    let mut widened = rule.clone();
    widened.decision = if p.to == 3 { RuleDecision::Allow } else { RuleDecision::Ask };
    widened.expires_at = Some(now + ms.min(30 * DAY_MS));
    let ends = widened.expires_at.unwrap_or(now);
    let because = format!("You widened this to {} on {}. It ends {}.", level_phrase(p.to), long_day(now), long_day(ends));
    let detail = json!({ "level": p.to, "endsAt": ends, "wasEndsAt": rule.expires_at, "via": body.via });
    if !state.store.leash_apply(Some(&widened), &[row(line_id, now, LeashEvent::Widened, None, Some(because.clone()), detail)])? {
        return Err(MiniError::not_found("No such line."));
    }
    audit(state, &Actor::User, "leash.widened", &rule.action_pattern, because, json!({ "line": line_id, "level": p.to, "expiresAt": ends, "via": body.via }), None);
    changed(state, line_id, true);
    Ok(line_with_meta(state, &widened, now))
}

/// `POST /api/v1/trust/{lineId}/leash/decline` ("Not now"): the level stays; a widened line ends within 7 days at most;
/// Mini waits for 3 clean uses before it proposes again. Refused with `no_proposal` when nothing is proposed. Logs
/// `leash.declined`.
pub fn decline(state: &HostState, line_id: &str, body: &AnswerBody) -> MiniResult<TrustLine> {
    check_surface(body.via.as_deref())?;
    let rule = leash_line(state, line_id)?;
    let now = now_ms();
    let line = crate::trust::line_from_rule(state, &rule, now);
    let rows = history(state, line_id);
    if pending_proposed(&rows).is_none() && proposal_for(state, &rule, &line, &rows, now).is_none() {
        return Err(refusal(ErrorCode::Conflict, "There is no proposal to answer.", "no_proposal"));
    }
    let (level, _) = level_of(&rule, &rows, now).unwrap_or((1, now));
    let mut out = rule.clone();
    let because = match rule.expires_at {
        Some(was) if level > 1 && was > now + NOT_NOW_CAP_MS => {
            out.expires_at = Some(now + NOT_NOW_CAP_MS);
            format!("Because you said not now, this ends {} (was {}).", long_day(now + NOT_NOW_CAP_MS), long_day(was))
        }
        _ => format!("Because you said not now, Mini won't propose again until {COOL_USES} more clean uses."),
    };
    let shortened = out.expires_at != rule.expires_at;
    let detail = json!({ "endsAt": out.expires_at, "wasEndsAt": rule.expires_at, "via": body.via });
    let r = row(line_id, now, LeashEvent::Declined, None, Some(because.clone()), detail);
    if !state.store.leash_apply(shortened.then_some(&out), &[r])? {
        return Err(MiniError::not_found("No such line."));
    }
    audit(state, &Actor::User, "leash.declined", &rule.action_pattern, because, json!({ "line": line_id, "expiresAt": out.expires_at, "was": rule.expires_at, "via": body.via }), None);
    changed(state, line_id, shortened);
    Ok(line_with_meta(state, &out, now))
}

/// The body of `POST /api/v1/trust/{lineId}/leash/forgive`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForgiveBody {
    /// The rewind to forgive (a tick's `at`); the newest one not yet forgiven when absent.
    #[serde(default)]
    pub at: Option<i64>,
    /// Where the person forgave it (the same four surfaces as accept and decline).
    #[serde(default)]
    pub via: Option<String>,
}

/// `POST /api/v1/trust/{lineId}/leash/forgive` (6.12 "Forgive"): the person forgives a rewind of a step the line approved.
/// The red tick becomes a ring and the rewind counts as clean, so the streak it broke counts again. It never widens
/// anything: the line keeps its level and its end, and any widening it earns back is still only a proposal the person
/// must accept. Refused with `no_rewind` when there is no such rewind or it was already forgiven. Logs `leash.forgiven`.
pub fn forgive(state: &HostState, line_id: &str, body: &ForgiveBody) -> MiniResult<TrustLine> {
    check_surface(body.via.as_deref())?;
    let rule = leash_line(state, line_id)?;
    let now = now_ms();
    let rows = history(state, line_id);
    let forgiven = forgiven_of(&rows);
    let of = rows
        .iter()
        .rev()
        .filter(|r| r.event == "rewound" && !forgiven.contains(&r.at))
        .find(|r| body.at.is_none_or(|at| at == r.at))
        .map(|r| r.at)
        .ok_or_else(|| refusal(ErrorCode::Conflict, "There is no rewind to forgive here.", "no_rewind"))?;
    let detail = json!({ "of": of, "via": body.via });
    state.store.leash_append(&[row(line_id, now, LeashEvent::Forgiven, None, None, detail)])?;
    let summary = format!("You forgave the rewind on {}. It counts as clean; nothing was widened.", long_day(of));
    audit(state, &Actor::User, "leash.forgiven", &rule.action_pattern, summary, json!({ "line": line_id, "of": of, "via": body.via }), None);
    changed(state, line_id, false);
    maybe_propose(state, line_id);
    Ok(line_with_meta(state, &rule, now))
}

// ---------------------------------------------------------------- strike and restore of a widened line

/// What striking a rule line does (TRUST-HOST.md Part 6): a strike only ever tightens.
#[derive(Debug, Clone)]
#[allow(clippy::large_enum_variant)] // short-lived result value; boxing would touch every caller for no gain
pub enum Strike {
    /// The line was widened by the earned leash: the widening ends and the line goes back to asking every time (the rule
    /// kept, as an ask line with no end). The rule as it now is.
    Narrowed(Rule),
    /// An ask line that already asks every time: it is kept as it is, because deleting it would loosen (in Full mode the
    /// action would run unasked). Its streak ends and any proposal is answered.
    StillAsks,
    /// Any other line: deleted, as before.
    Delete,
}

/// Strike a person's rule (`trust::revoke`): end a standing widening (level 2 or 3) and keep the line asking, keep an ask
/// line that already asks every time, or say the rule is to be deleted. Writes `struck` in every case; a widening's end is
/// written with the rule change in one transaction.
pub fn strike(state: &HostState, rule: &Rule, now: i64) -> MiniResult<Strike> {
    let line_id = format!("rule:{}", rule.id);
    if leash_rule(rule) && rule.decision != RuleDecision::Deny {
        let rows = history(state, &line_id);
        if let Some((level, _)) = widened(&rows) {
            let mut back = rule.clone();
            back.decision = RuleDecision::Ask;
            back.expires_at = None;
            let because = format!("You struck this on {}. It asks every time again.", long_day(now));
            let detail = json!({ "level": 1, "wasLevel": level, "wasEndsAt": rule.expires_at, "wasDecision": rule.decision });
            if !state.store.leash_apply(Some(&back), &[row(&line_id, now, LeashEvent::Struck, None, Some(because), detail)])? {
                return Err(MiniError::not_found("No such line."));
            }
            return Ok(Strike::Narrowed(back));
        }
    }
    note(state, &line_id, LeashEvent::Struck, None);
    Ok(if rule.decision == RuleDecision::Ask { Strike::StillAsks } else { Strike::Delete })
}

/// Whether a line still is what a strike left it: the same who, action, place and scope, an ask line at level 1. Only then
/// may Restore put the struck widening back (a line the person changed or that was widened again since is left alone).
pub fn still_narrowed(live: &Rule, struck: &Rule, now: i64, rows: &[LeashRow]) -> bool {
    live.decision == RuleDecision::Ask
        && live.actor_kind == struck.actor_kind
        && live.action_pattern == struck.action_pattern
        && live.r#where == struck.r#where
        && live.scope == struck.scope
        && live.constraints == struck.constraints
        && level_of(live, rows, now).is_none_or(|(l, _)| l <= 1)
}

/// Restore a struck widening (`trust::restore`): the rule as it was when struck (`struck`, its decision and its original
/// end, which has not passed), with a `widened` row so it reads at its level again. `insert` when the rule is gone.
pub fn restore_widening(state: &HostState, struck: &Rule, level: u8, insert: bool, now: i64) -> MiniResult<()> {
    let line_id = format!("rule:{}", struck.id);
    let ends = struck.expires_at.ok_or_else(|| MiniError::internal("A struck widening has an end."))?;
    let because = format!("You restored this on {}. It ends {}.", long_day(now), long_day(ends));
    let r = row(&line_id, now, LeashEvent::Widened, None, Some(because), json!({ "level": level.clamp(2, 3), "endsAt": ends, "restored": true }));
    if insert {
        state.store.rule_insert(struck)?;
        state.store.leash_append(&[r])?;
    } else if !state.store.leash_apply(Some(struck), &[r])? {
        return Err(MiniError::not_found("No such line."));
    }
    changed(state, &line_id, true);
    Ok(())
}

// ---------------------------------------------------------------- shortening on its own (only ever tightens)

/// A line that reached its end while widened (from `live_rules`): it is not deleted but goes back to asking every time
/// (an ask line with no end), with an `expired` row and `leash.expired`. The same for any ask line of the person's that
/// had an end, widened or not: deleting an ask rule in Full mode would let the action run unasked, so an ask line's end
/// only ever takes it back to asking every time. `None` for an allow line that was not widened, so it ends the ordinary
/// way (`trust::end_rule`). Returns the rule as it now is.
pub fn expire_widened(state: &HostState, rule: &Rule, now: i64) -> MiniResult<Option<Rule>> {
    if !leash_rule(rule) {
        return Ok(None);
    }
    let line_id = format!("rule:{}", rule.id);
    let rows = history(state, &line_id);
    let level = match (widened(&rows), rule.decision) {
        (Some((level, _)), RuleDecision::Ask | RuleDecision::Allow) => level,
        (None, RuleDecision::Ask) => 1,
        _ => return Ok(None),
    };
    let mut back = rule.clone();
    back.decision = RuleDecision::Ask;
    back.expires_at = None;
    let ended = rule.expires_at.unwrap_or(now);
    let because = format!("Ended {}. It asks every time again.", long_day(ended));
    let detail = json!({ "level": level, "wasEndsAt": rule.expires_at });
    if !state.store.leash_apply(Some(&back), &[row(&line_id, now, LeashEvent::Expired, None, Some(because.clone()), detail)])? {
        return Ok(None);
    }
    audit(state, &Actor::System, "leash.expired", &rule.action_pattern, because, json!({ "line": line_id, "level": level, "expiresAt": rule.expires_at }), None);
    changed(state, &line_id, false);
    Ok(Some(back))
}

/// Shorten a rule line whose step was rewound: back to asking every time at once (an ask line, no end), with `rewound` and
/// `shortened` rows written with the change in one transaction. A line already at level 1 only gets `rewound` (its
/// streak starts again). Returns whether the line changed.
fn shorten_rule(state: &HostState, rule: &Rule, task: &str, now: i64) -> MiniResult<bool> {
    let line_id = format!("rule:{}", rule.id);
    let rows = history(state, &line_id);
    let rewound = row(&line_id, now, LeashEvent::Rewound, Some(task), None, Value::Null);
    let level = level_of(rule, &rows, now).map_or(1, |(l, _)| l);
    if !leash_rule(rule) || (level <= 1 && rule.decision == RuleDecision::Ask) {
        state.store.leash_append(&[rewound])?;
        return Ok(false);
    }
    let mut back = rule.clone();
    back.decision = RuleDecision::Ask;
    back.expires_at = None;
    let because = format!("Because you rewound it on {}, it asks every time again.", long_day(now));
    let shortened = row(&line_id, now, LeashEvent::Shortened, Some(task), Some(because.clone()), json!({ "level": 1, "wasLevel": level, "wasEndsAt": rule.expires_at }));
    if !state.store.leash_apply(Some(&back), &[rewound, shortened])? {
        return Ok(false);
    }
    audit(state, &Actor::User, "leash.shortened", &rule.action_pattern, because, json!({ "line": line_id, "from": level, "run": task }), Some(task));
    changed(state, &line_id, true);
    Ok(true)
}

/// Shorten a task yes whose step was rewound: it is struck (it asks again for the rest of the task).
fn shorten_task_yes(state: &HostState, id: &str, task: &str, now: i64) -> MiniResult<bool> {
    let line_id = format!("req:{id}");
    let Some(mut r) = state.store.request_get(id)? else { return Ok(false) };
    let live = r.status == RequestStatus::Allowed && mini_store::task_yes_end(&r).is_some_and(|end| now < end) && r.detail["revokedAt"].is_null();
    let rewound = row(&line_id, now, LeashEvent::Rewound, Some(task), None, Value::Null);
    if !live {
        state.store.leash_append(&[rewound])?;
        return Ok(false);
    }
    if !r.detail.is_object() {
        r.detail = json!({});
    }
    r.detail["revokedAt"] = json!(now);
    if !state.store.request_update(&r)? {
        return Ok(false);
    }
    let because = format!("Because you rewound it on {}, it asks every time again.", long_day(now));
    state.store.leash_append(&[rewound, row(&line_id, now, LeashEvent::Shortened, Some(task), Some(because.clone()), json!({ "level": 1 }))])?;
    audit(state, &Actor::User, "leash.shortened", r.action.as_deref().unwrap_or(""), because, json!({ "line": line_id, "run": task }), Some(task));
    changed(state, &line_id, false);
    Ok(true)
}

/// The body of `POST /api/v1/trust/leash/rewound` and of the capability op `actions.invoke/rewound`.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RewoundBody {
    /// The run (task) whose steps were rewound.
    pub task: String,
    /// Only steps of these actions (the writes the rewind put back); all of the run's steps when absent.
    #[serde(default)]
    pub actions: Option<Vec<String>>,
}

/// What a rewind came to: the lines it shortened, and the lines whose streak it only ended.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Rewound {
    pub shortened: Vec<String>,
    pub touched: Vec<String>,
}

/// A rewind of a run's steps (Replay, `rewind-files.ts`). The host reads which line approved each step from its own
/// activity rows (`approvedBy: "rule:<id>"`, `trustLine: "req:<id>"`, `leashLine: "rule:<id>"`), never from the caller,
/// so a caller can only name a run and the actions it put back. A step approved by an allow line or a widened line
/// shortens that line at once; a task yes is struck; an ask line at level 1 only has its streak ended; a step nobody
/// approved for longer than once (a plain Allow once, or no ask at all) touches no line. `app` limits the rows to calls
/// that app's agent made (the capability op); the shell passes `None`.
pub fn rewound(state: &HostState, body: &RewoundBody, app: Option<&str>) -> MiniResult<Rewound> {
    let task = body.task.trim();
    if task.is_empty() || task.len() > 200 {
        return Err(MiniError::invalid("task is required.").with_detail(json!({ "reason": "bad_task" })));
    }
    let now = now_ms();
    let mut lines: Vec<String> = Vec::new();
    for ev in state.store.activity_for_task(task, "action.invoke", 2000)? {
        if ev.result != "ok" {
            continue;
        }
        if let Some(app) = app {
            let mine = matches!(&ev.actor, Actor::Agent { app_id, .. } | Actor::App { app_id } if app_id == app);
            if !mine {
                continue;
            }
        }
        if let (Some(only), Some(action)) = (&body.actions, &ev.action) {
            if !only.iter().any(|a| a == action) {
                continue;
            }
        }
        for key in ["approvedBy", "trustLine", "leashLine"] {
            if let Some(l) = ev.detail[key].as_str().filter(|l| l.starts_with("rule:") || l.starts_with("req:")) {
                if !lines.iter().any(|x| x == l) {
                    lines.push(l.to_string());
                }
            }
        }
    }
    let mut out = Rewound::default();
    for line in lines {
        let changed = if let Some(id) = line.strip_prefix("rule:") {
            match state.store.rule_get(id)? {
                Some(rule) if rule.source == "local" => shorten_rule(state, &rule, task, now)?,
                Some(_) => continue,
                None => {
                    state.store.leash_append(&[row(&line, now, LeashEvent::Rewound, Some(task), None, Value::Null)])?;
                    false
                }
            }
        } else {
            shorten_task_yes(state, line.trim_start_matches("req:"), task, now)?
        };
        if changed {
            out.shortened.push(line);
        } else {
            out.touched.push(line);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_796_385_600_000; // 2026-12-04T12:00:00Z

    fn line(kind: ActionKind, risk: Risk, level: u8) -> Subject {
        Subject {
            kind,
            risk,
            source: "you".into(),
            status: "active".into(),
            level,
            who: "the agent".into(),
            where_label: "Notes".into(),
            ends_at: (level > 1).then_some(NOW + 10 * DAY_MS),
        }
    }

    fn uses(n: u64) -> Vec<HistoryEntry> {
        (0..n).map(|i| HistoryEntry { at: NOW - (n - i) as i64 * DAY_MS, event: LeashEvent::Used, run_id: None, because: None, flagged_run: false, of: None }).collect()
    }

    fn propose(l: &Subject, h: &[HistoryEntry]) -> Option<u8> {
        leash_proposal(l, h, None, NOW, false, &iso_day).map(|p| p.to)
    }

    #[test]
    fn max_leash_follows_the_matrix() {
        use ActionKind::*;
        let table: &[(ActionKind, [u8; 3])] = &[
            (Send, [2, 2, 1]),
            (Pay, [1, 1, 1]),
            (Delete, [2, 2, 1]),
            (Edit, [3, 3, 1]),
            (Run, [3, 2, 1]),
            (Site, [3, 2, 1]),
            (Share, [2, 2, 1]),
            (Install, [1, 1, 1]),
            (Guest, [3, 3, 1]),
            (Credential, [2, 2, 1]),
            (Connect, [1, 1, 1]),
            (Update, [1, 1, 1]),
            (Other, [1, 1, 1]),
        ];
        for (kind, want) in table {
            let got = [Risk::Low, Risk::Medium, Risk::High].map(|r| max_leash(*kind, r));
            assert_eq!(&got, want, "{kind:?}");
        }
    }

    #[test]
    fn the_proposal_table() {
        let rows: &[(ActionKind, Risk, u8, u64, Option<u8>)] = &[
            (ActionKind::Edit, Risk::Low, 1, 2, None),
            (ActionKind::Edit, Risk::Low, 1, 3, Some(2)),
            (ActionKind::Edit, Risk::Low, 1, 9, Some(2)),
            (ActionKind::Edit, Risk::Low, 2, 7, None),
            (ActionKind::Edit, Risk::Low, 2, 8, Some(3)),
            (ActionKind::Run, Risk::Medium, 2, 20, None),
            (ActionKind::Send, Risk::Medium, 1, 3, Some(2)),
            (ActionKind::Send, Risk::Medium, 2, 50, None),
            (ActionKind::Delete, Risk::Medium, 2, 50, None),
            (ActionKind::Pay, Risk::High, 1, 50, None),
            (ActionKind::Install, Risk::Medium, 1, 50, None),
            (ActionKind::Edit, Risk::High, 1, 50, None),
        ];
        for (kind, risk, level, streak, want) in rows {
            assert_eq!(propose(&line(*kind, *risk, *level), &uses(*streak)), *want, "{kind:?} {risk:?} {level} {streak}");
        }
    }

    #[test]
    fn ceilings_flags_and_cooling_block() {
        let l = line(ActionKind::Edit, Risk::Low, 1);
        assert!(leash_proposal(&l, &uses(3), None, NOW, true, &iso_day).is_none(), "an org ceiling");
        assert!(leash_proposal(&l, &uses(9), Some(1), NOW, false, &iso_day).is_none(), "a given ceiling");
        for status in ["overridden", "revoked", "ended"] {
            assert!(propose(&Subject { status: status.into(), ..l.clone() }, &uses(3)).is_none(), "{status}");
        }
        for source in ["harness", "org", "app"] {
            assert!(propose(&Subject { source: source.into(), ..l.clone() }, &uses(9)).is_none(), "{source}");
        }
        let mut flagged = uses(3);
        flagged.push(HistoryEntry { at: NOW - 1, event: LeashEvent::Used, run_id: None, because: None, flagged_run: true, of: None });
        assert_eq!(counters(&flagged).clean_streak, 3, "a flagged use does not count");
        assert!(propose(&l, &flagged).is_none(), "and blocks while it is the last use");
        let mut declined = uses(3);
        declined.push(HistoryEntry { at: NOW - 1, event: LeashEvent::Declined, run_id: None, because: None, flagged_run: false, of: None });
        assert_eq!(counters(&declined).cool_until_clean, 3);
        assert!(propose(&l, &declined).is_none());
    }

    #[test]
    fn a_rewind_resets_and_a_forgiven_one_counts_clean() {
        let mut h = uses(5);
        let rewind_at = NOW - DAY_MS / 2;
        h.push(HistoryEntry { at: rewind_at, event: LeashEvent::Rewound, run_id: None, because: None, flagged_run: false, of: None });
        let c = counters(&h);
        assert_eq!((c.clean_streak, c.rewinds, c.cool_until_clean), (0, 1, 3));
        h.push(HistoryEntry { at: NOW - 1, event: LeashEvent::Forgiven, run_id: None, because: None, flagged_run: false, of: Some(rewind_at) });
        let c = counters(&h);
        assert_eq!((c.clean_streak, c.rewinds, c.forgiven, c.forgiven_in_streak, c.cool_until_clean), (5, 0, 1, 1, 0));
    }

    #[test]
    fn the_words_and_the_numbers_agree() {
        let p = leash_proposal(&line(ActionKind::Edit, Risk::Low, 1), &uses(3), None, NOW, false, &iso_day).unwrap();
        assert_eq!(p.title, "Let the agent edit files in Notes, asking once per task");
        assert_eq!(p.because, "Because the last 3 runs went clean: 3 uses since 2026-12-01, no rewinds. Nothing widens until you accept, and it ends on its own.");
        assert_eq!(p.accept_label, "Widen for 30 days");
        assert_eq!(p.ends_at - NOW, 30 * DAY_MS);
        assert!(!format!("{} {}", p.title, p.accept_label).contains(['?']) && !p.accept_label.contains("Always"));
    }

    #[test]
    fn an_earned_widening_is_never_longer_than_30_days() {
        assert_eq!(earned_ms(Risk::Low), Some(30 * DAY_MS));
        assert_eq!(earned_ms(Risk::Medium), Some(30 * DAY_MS));
        assert_eq!(earned_ms(Risk::High), None);
    }

    #[test]
    fn days_are_written_in_utc() {
        assert_eq!(iso_day(NOW), "2026-12-04");
        assert_eq!(long_day(NOW), "4 December");
        assert_eq!(iso_day(0), "1970-01-01");
        assert_eq!(iso_day(951_782_400_000), "2000-02-29");
    }

    #[test]
    fn a_widening_without_an_end_is_not_honoured() {
        let rule = Rule {
            id: "r1".into(),
            actor_kind: "agent".into(),
            action_pattern: "notes.edit.v1".into(),
            r#where: "*".into(),
            decision: RuleDecision::Ask,
            scope: None,
            source: "local".into(),
            created_at: 1,
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        };
        let w = LeashRow { line_id: "rule:r1".into(), at: NOW - DAY_MS, event: "widened".into(), run_id: None, because: None, detail: json!({ "level": 2 }) };
        assert_eq!(level_of(&rule, std::slice::from_ref(&w), NOW).unwrap().0, 1, "no end: it asks every time");
        let with_end = Rule { expires_at: Some(NOW + 29 * DAY_MS), ..rule.clone() };
        assert_eq!(level_of(&with_end, std::slice::from_ref(&w), NOW).unwrap().0, 2);
        let too_long = Rule { expires_at: Some(NOW + 60 * DAY_MS), ..rule.clone() };
        assert_eq!(level_of(&too_long, std::slice::from_ref(&w), NOW).unwrap().0, 1, "an end past 30 days is not an earned one");
        let ended = Rule { expires_at: Some(NOW - 1), ..rule.clone() };
        assert_eq!(level_of(&ended, std::slice::from_ref(&w), NOW).unwrap().0, 1, "an expired line asks again");
        assert_eq!(level_of(&Rule { decision: RuleDecision::Allow, ..rule.clone() }, &[], NOW).unwrap().0, 3);
        assert!(level_of(&Rule { decision: RuleDecision::Deny, ..rule }, &[], NOW).is_none());
    }

    // ------------------------------------------------------------ on a host

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    fn ask_rule(id: &str, action: &str) -> Rule {
        Rule {
            id: id.into(),
            actor_kind: "agent".into(),
            action_pattern: action.into(),
            r#where: "*".into(),
            decision: RuleDecision::Ask,
            scope: None,
            source: "local".into(),
            created_at: 1,
            expires_at: None,
            created_from: None,
            kind: None,
            risk: None,
            constraints: None,
        }
    }

    fn used(st: &HostState, line: &str, n: usize) {
        for _ in 0..n {
            st.store.leash_append(&[row(line, now_ms(), LeashEvent::Used, Some("run_1"), None, Value::Null)]).unwrap();
        }
    }

    fn proposals(st: &HostState, on: bool) {
        st.store.setting_set(SETTING, &json!(on)).unwrap();
    }

    fn meta(st: &HostState, id: &str) -> Option<LeashMeta> {
        let rule = st.store.rule_get(id).unwrap().unwrap();
        let line = crate::trust::line_from_rule(st, &rule, now_ms());
        meta_for(st, &rule, &line, now_ms())
    }

    fn activity(st: &HostState, kind: &str) -> Vec<mini_contract::ActivityEvent> {
        st.store.activity_query(&mini_store::ActivityQuery { limit: 500, ..Default::default() }).unwrap().into_iter().filter(|a| a.kind == kind).collect()
    }

    #[test]
    fn proposals_are_off_until_the_labs_switch_is_on() {
        let (_d, h) = host();
        let st = &h.state;
        st.store.rule_insert(&ask_rule("r1", "notes.edit.v1")).unwrap();
        used(st, "rule:r1", 3);
        let m = meta(st, "r1").unwrap();
        assert_eq!((m.level, m.clean_streak, m.max), (1, 3, 3));
        assert!(m.proposal.is_none(), "off by default");
        let err = accept(st, "rule:r1", &AnswerBody::default()).unwrap_err();
        assert_eq!(err.detail.unwrap()["reason"], "no_proposal");
        proposals(st, true);
        assert_eq!(meta(st, "r1").unwrap().proposal.unwrap().to, 2);
    }

    #[test]
    fn a_run_counts_once_until_it_is_flagged_or_reset() {
        let (_d, h) = host();
        let st = &h.state;
        st.store.rule_insert(&ask_rule("r1", "notes.edit.v1")).unwrap();
        note_use(st, "rule:r1", Some("run_a"));
        note_use(st, "rule:r1", Some("run_a"));
        note_use(st, "rule:r1", Some("run_b"));
        assert_eq!(meta(st, "r1").unwrap().clean_streak, 2, "two runs, three calls");
        flag_run(st, "run_a");
        note_use(st, "rule:r1", Some("run_a"));
        note_use(st, "rule:r1", Some("run_a"));
        let m = meta(st, "r1").unwrap();
        assert_eq!((m.uses, m.clean_streak, m.last_use_flagged), (3, 2, true), "the flagged use is recorded once");
        note(st, "rule:r1", LeashEvent::Denied, Some("run_b"));
        note_use(st, "rule:r1", Some("run_b"));
        assert_eq!(meta(st, "r1").unwrap().clean_streak, 1, "after a reset the run counts again");
    }

    #[test]
    fn accept_widens_one_level_never_past_30_days_or_the_matrix() {
        let (_d, h) = host();
        let st = &h.state;
        proposals(st, true);
        st.store.rule_insert(&ask_rule("r1", "notes.edit.v1")).unwrap();
        used(st, "rule:r1", 3);
        let line = accept(st, "rule:r1", &AnswerBody { to: Some(2), via: Some("settings".into()) }).unwrap();
        let rule = st.store.rule_get("r1").unwrap().unwrap();
        assert_eq!(rule.decision, RuleDecision::Ask, "level 2 still asks, once per task");
        let end = rule.expires_at.expect("a widened line always has an end");
        assert!(end - now_ms() <= 30 * DAY_MS && end - now_ms() > 29 * DAY_MS);
        assert_eq!(line.leash.as_ref().unwrap().level, 2);
        assert!(line.leash.as_ref().unwrap().because.as_deref().unwrap().starts_with("You widened this to asks once per task on "));
        assert_eq!(activity(st, "leash.widened").len(), 1);
        // the next level needs 8 clean uses, and the card must still say 3
        let err = accept(st, "rule:r1", &AnswerBody::default()).unwrap_err();
        assert_eq!(err.detail.unwrap()["reason"], "no_proposal");
        used(st, "rule:r1", 8);
        let err = accept(st, "rule:r1", &AnswerBody { to: Some(2), via: None }).unwrap_err();
        assert_eq!(err.detail.unwrap()["reason"], "proposal_changed");
        accept(st, "rule:r1", &AnswerBody { to: Some(3), via: None }).unwrap();
        let rule = st.store.rule_get("r1").unwrap().unwrap();
        assert_eq!(rule.decision, RuleDecision::Allow, "level 3 runs without asking");
        assert!(rule.expires_at.unwrap() - now_ms() <= 30 * DAY_MS);
        assert!(meta(st, "r1").unwrap().proposal.is_none(), "3 is the top");

        // send stops at 2; pay, install and a wildcard run line get no proposal at all
        st.store.rule_insert(&Rule { kind: Some(ActionKind::Send), ..ask_rule("r_send", "mail.send.v1") }).unwrap();
        used(st, "rule:r_send", 3);
        accept(st, "rule:r_send", &AnswerBody::default()).unwrap();
        used(st, "rule:r_send", 50);
        let m = meta(st, "r_send").unwrap();
        assert_eq!((m.level, m.max), (2, 2));
        assert!(m.proposal.is_none(), "send never reaches 3");
        assert_eq!(accept(st, "rule:r_send", &AnswerBody::default()).unwrap_err().detail.unwrap()["reason"], "no_proposal");
        for (id, action, kind) in [("r_pay", "shop.pay.v1", ActionKind::Pay), ("r_inst", "apps.install.v1", ActionKind::Install), ("r_run", "terminal.*", ActionKind::Run)] {
            st.store.rule_insert(&Rule { kind: Some(kind), ..ask_rule(id, action) }).unwrap();
            used(st, &format!("rule:{id}"), 50);
            let m = meta(st, id).unwrap();
            assert_eq!(m.max, 1, "{id}");
            assert!(m.proposal.is_none(), "{id}");
        }
    }

    #[test]
    fn not_now_caps_a_widened_line_at_7_days_and_cools_down() {
        let (_d, h) = host();
        let st = &h.state;
        proposals(st, true);
        st.store.rule_insert(&ask_rule("r1", "notes.edit.v1")).unwrap();
        assert_eq!(decline(st, "rule:r1", &AnswerBody::default()).unwrap_err().detail.unwrap()["reason"], "no_proposal");
        used(st, "rule:r1", 3);
        accept(st, "rule:r1", &AnswerBody::default()).unwrap();
        used(st, "rule:r1", 8);
        assert_eq!(meta(st, "r1").unwrap().proposal.unwrap().to, 3);
        let line = decline(st, "rule:r1", &AnswerBody::default()).unwrap();
        let rule = st.store.rule_get("r1").unwrap().unwrap();
        assert!(rule.expires_at.unwrap() - now_ms() <= NOT_NOW_CAP_MS, "at most 7 days now");
        assert_eq!(rule.decision, RuleDecision::Ask, "the level stays");
        let m = line.leash.unwrap();
        assert_eq!((m.level, m.cool_until_clean), (2, 3));
        assert!(m.proposal.is_none());
        assert!(m.because.unwrap().starts_with("Because you said not now, this ends "));
        assert_eq!(activity(st, "leash.declined").len(), 1);
        used(st, "rule:r1", 3);
        assert_eq!(meta(st, "r1").unwrap().proposal.unwrap().to, 3, "proposed again after 3 clean uses");
    }

    #[test]
    fn answers_come_only_from_the_main_window_or_settings() {
        for via in ["island", "menubar", "phone", "portal", "dashboard", "lock", "channel", "run", ""] {
            let err = check_surface(Some(via)).unwrap_err();
            assert_eq!((err.code, err.detail.unwrap()["reason"].as_str()), (ErrorCode::Forbidden, Some("surface_not_allowed")), "{via}");
        }
        for via in [None, Some("main"), Some("settings"), Some("ledger"), Some("requests")] {
            assert!(check_surface(via).is_ok(), "{via:?}");
        }
    }

    #[test]
    fn a_widened_line_that_ends_asks_again_and_a_plain_one_ends_as_before() {
        let (_d, h) = host();
        let st = &h.state;
        proposals(st, true);
        st.store.rule_insert(&ask_rule("r1", "notes.edit.v1")).unwrap();
        used(st, "rule:r1", 3);
        accept(st, "rule:r1", &AnswerBody::default()).unwrap();
        used(st, "rule:r1", 8);
        accept(st, "rule:r1", &AnswerBody::default()).unwrap();
        // its end comes
        let mut rule = st.store.rule_get("r1").unwrap().unwrap();
        rule.expires_at = Some(now_ms() - 1);
        st.store.rule_update(&rule).unwrap();
        let mut plain = ask_rule("r_plain", "notes.create.v1");
        (plain.decision, plain.expires_at) = (RuleDecision::Allow, Some(now_ms() - 1));
        st.store.rule_insert(&plain).unwrap();
        let live = crate::dispatch::live_rules(st).unwrap();
        let back = live.iter().find(|r| r.id == "r1").expect("an ended widened line is not deleted");
        assert_eq!((back.decision, back.expires_at), (RuleDecision::Ask, None), "it asks every time again");
        assert!(!live.iter().any(|r| r.id == "r_plain"), "a plain yes ends as before");
        let m = meta(st, "r1").unwrap();
        assert_eq!(m.level, 1);
        assert!(m.because.unwrap().starts_with("Ended "));
        assert_eq!(activity(st, "leash.expired").len(), 1);
        assert_eq!(activity(st, "trust.expired").len(), 1, "only the plain one ended the old way");
        assert!(m.clean_streak >= 11, "the counters persist, so Mini may propose again");
    }

    #[test]
    fn a_strike_ends_the_streak_and_writes_no_declined() {
        let (_d, h) = host();
        let st = &h.state;
        proposals(st, true);
        let mut r = ask_rule("r1", "notes.edit.v1");
        (r.decision, r.expires_at) = (RuleDecision::Allow, Some(now_ms() + DAY_MS));
        st.store.rule_insert(&r).unwrap();
        used(st, "rule:r1", 5);
        crate::trust::revoke(st, "rule:r1").unwrap();
        let rows = history(st, "rule:r1");
        assert_eq!(rows.last().unwrap().event, "struck");
        assert!(!rows.iter().any(|x| x.event == "declined"));
        assert_eq!(counters(&entries(&rows)).clean_streak, 0);
    }

    /// `max_leash` and `leash_proposal` give the shell's answers for every case in
    /// sdk/js/contract/leash-proposal.cases.json (read at test time: the shell may add cases).
    #[test]
    fn proposals_equal_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/leash-proposal.cases.json");
        let text = std::fs::read_to_string(&path).expect("sdk/js/contract/leash-proposal.cases.json");
        let file: Value = serde_json::from_str(&text).unwrap();
        let now = file["now"].as_i64().unwrap();
        let max = file["maxLeash"].as_array().expect("maxLeash");
        assert_eq!(max.len(), 39);
        for m in max {
            let kind: ActionKind = serde_json::from_value(m["kind"].clone()).unwrap();
            let risk: Risk = serde_json::from_value(m["risk"].clone()).unwrap();
            assert_eq!(u64::from(max_leash(kind, risk)), m["max"].as_u64().unwrap(), "{m}");
        }
        let cases = file["cases"].as_array().expect("cases");
        assert!(cases.len() >= 30, "{}", cases.len());
        for c in cases {
            let subject: Subject = serde_json::from_value(c["line"].clone()).unwrap();
            let history: Vec<HistoryEntry> = serde_json::from_value(c["history"].clone()).unwrap();
            let ceiling = c["ceiling"].as_u64().map(|n| n as u8);
            let got = leash_proposal(&subject, &history, ceiling, now, c["orgCeiling"] == true, &iso_day);
            assert_eq!(serde_json::to_value(counters(&history)).unwrap(), c["counters"], "counters of {}", c["name"]);
            match (&got, c["expect"].is_null()) {
                (None, true) => {}
                (Some(p), false) => assert_eq!(serde_json::to_value(p).unwrap(), c["expect"], "{}", c["name"]),
                _ => panic!("{}: got {got:?}, want {}", c["name"], c["expect"]),
            }
        }
    }
}
