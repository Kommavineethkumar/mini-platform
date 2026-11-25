//! Retention (D7, D10; docs/design/data-protection.md § 8, DP7): how long transcripts, audit rows and browsing
//! history are kept, the org override, the daily job and "Delete Browsing Data".
//!
//! Settings (days, `0` = keep until deleted): `retention.transcripts.days` (default 30),
//! `retention.audit.days` (90), `retention.history.days` (0, D10). Org policy (area `data`, flat dotted keys or
//! nested objects): `retention.<class>.maxDays` caps what the person may choose, `retention.<class>.minDays`
//! is a hold; when they conflict the hold wins and `source` says so.

use crate::state::HostState;
use mini_contract::{now_ms, Actor, MiniResult};
use mini_store::HistoryQuery;
use serde_json::{json, Value};

pub const DAY_MS: i64 = 86_400_000;
pub const CLASSES: [(&str, i64); 3] = [("transcripts", 30), ("audit", 90), ("history", 0)];
const NS: &str = "core:retention";
/// After this long without an answer to the upgrade question the first sweep goes ahead.
const PREVIEW_GRACE_MS: i64 = 7 * DAY_MS;

/// kv prefixes that hold transcripts, by app (apps will declare this in the manifest; first-party apps are
/// listed here meanwhile). Agent chats and runs, terminal snapshots and scrollback, voice transcripts.
pub const TRANSCRIPT_PREFIXES: &[(&str, &str)] = &[
    ("dev.mini.agent", "conv:"),
    ("dev.mini.agent", "run:"),
    ("dev.mini.agent", "draft:"),
    ("dev.mini.terminal", "snapshot"),
    ("dev.mini.terminal", "scrollback"),
    ("dev.mini.terminal", "history"),
    ("dev.mini.voice", "transcript"),
];
/// One declared piece of an app's storage: `storage.kv` keys starting with `prefix` hold `class` data; `days` is the
/// app's own limit (manifest `retention`, CONTRACT § 2 "Retention"). Built-in transcript prefixes have no `days`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Declared {
    pub app: String,
    pub prefix: String,
    pub class: &'static str,
    pub days: Option<u32>,
}

/// The built-in list plus what installed (enabled or not) apps declare in their manifests. An app's own declaration
/// wins over the built-in entry for the same prefix. One entry per `(app, prefix)`.
pub fn declared(state: &HostState) -> Vec<Declared> {
    let mut out: Vec<Declared> = TRANSCRIPT_PREFIXES.iter().map(|(a, p)| Declared { app: (*a).into(), prefix: (*p).into(), class: "transcripts", days: None }).collect();
    for app in state.store.app_list().unwrap_or_default() {
        for r in &app.manifest.retention {
            let class = if r.class == "history" { "history" } else { "transcripts" };
            let d = Declared { app: app.id.clone(), prefix: r.prefix.clone(), class, days: r.days };
            match out.iter_mut().find(|x| x.app == d.app && x.prefix == d.prefix) {
                Some(e) => *e = d,
                None => out.push(d),
            }
        }
    }
    out
}

/// The period that applies to one declared prefix, given the class's effective period (`effective()[class]`).
/// The shortest of the person's/organisation's and the app's wins; an organisation hold (`orgMin`) is a floor and the
/// organisation cap is already inside `days`. A person who explicitly chose "until I delete" (0) is not overridden by an app.
pub fn declared_days(class_eff: &Value, app_days: Option<u32>) -> i64 {
    let days = class_eff["days"].as_i64().unwrap_or(0);
    let Some(a) = app_days.map(i64::from) else { return days };
    if days == 0 && class_eff["source"] == "setting" {
        return 0;
    }
    let mut d = if days == 0 { a } else { days.min(a) };
    if let Some(hold) = class_eff["orgMin"].as_i64().filter(|h| *h > 0) {
        d = d.max(hold);
    }
    d
}

const BROWSER_APP: &str = "dev.mini.browser";
const BROWSER_HISTORY_KEY: &str = "browser.history";

fn org_number(area: &serde_json::Map<String, Value>, class: &str, which: &str) -> Option<i64> {
    let flat = format!("retention.{class}.{which}");
    let v = area.get(&flat).or_else(|| area.get("retention").and_then(|r| r.get(class)).and_then(|c| c.get(which)));
    v.and_then(|v| v.as_i64()).filter(|n| *n >= 0)
}

/// The effective value of every class: `{days, personDays, source, orgMax, orgMin, default}`.
pub fn effective(state: &HostState) -> Value {
    let eff = state.current_context().ok().map(|c| crate::policy::effective(state, &c)).unwrap_or_default();
    let area = eff.area("data").cloned().unwrap_or_default();
    let mut out = serde_json::Map::new();
    for (class, default) in CLASSES {
        let person = state.store.setting_get(&format!("retention.{class}.days")).ok().flatten().and_then(|v| v.as_i64()).filter(|n| *n >= 0).unwrap_or(default);
        let mut max = org_number(&area, class, "maxDays").filter(|n| *n > 0);
        // The older org key for audit stays honoured.
        if class == "audit" && max.is_none() {
            max = area.get("auditRetentionDays").and_then(|v| v.as_i64()).filter(|n| *n > 0);
        }
        let min = org_number(&area, class, "minDays").filter(|n| *n > 0);
        let mut days = person;
        let mut source = if state.store.setting_get(&format!("retention.{class}.days")).ok().flatten().is_some() { "setting" } else { "default" };
        if let Some(m) = max {
            if days == 0 || days > m {
                days = m;
                source = "org_max";
            }
        }
        if let Some(h) = min {
            if days != 0 && days < h {
                days = h;
                source = "org_hold";
            }
        }
        out.insert(class.into(), json!({ "days": days, "personDays": person, "default": default, "source": source, "orgMax": max, "orgMin": min, "locked": source.starts_with("org") }));
    }
    Value::Object(out)
}

pub fn days_of(state: &HostState, class: &str) -> i64 {
    effective(state)[class]["days"].as_i64().unwrap_or(0)
}

fn preview_doc(state: &HostState) -> Value {
    state.store.kv_get(NS, "preview").ok().flatten().unwrap_or(Value::Null)
}

/// Conversations and other transcript rows older than the current limit: what the upgrade question shows.
pub fn transcripts_older(state: &HostState, now: i64) -> i64 {
    let eff = effective(state);
    declared(state)
        .iter()
        .filter(|d| d.class == "transcripts")
        .map(|d| {
            let days = declared_days(&eff["transcripts"], d.days);
            if days <= 0 {
                0
            } else {
                state.store.kv_count_older(&d.app, &d.prefix, now - days * DAY_MS).unwrap_or(0)
            }
        })
        .sum()
}

/// The upgrade question: `{count, answered, firstSeenAt, graceEndsAt}`.
pub fn preview(state: &HostState, now: i64) -> Value {
    let doc = preview_doc(state);
    json!({
        "count": transcripts_older(state, now),
        "answered": doc["answered"],
        "firstSeenAt": doc["firstSeenAt"],
        "graceEndsAt": doc["firstSeenAt"].as_i64().map(|t| t + PREVIEW_GRACE_MS),
    })
}

/// `keep` (never delete what exists now: stop sweeping transcripts older than today) or `delete`.
pub fn answer_preview(state: &HostState, choice: &str, now: i64) -> MiniResult<Value> {
    let mut doc = preview_doc(state);
    if !doc.is_object() {
        doc = json!({ "firstSeenAt": now });
    }
    doc["answered"] = json!(choice);
    state.store.kv_set(NS, "preview", &doc)?;
    if choice == "keep" {
        // Keep what exists: only transcripts written from now on expire.
        doc["keepBefore"] = json!(now);
        state.store.kv_set(NS, "preview", &doc)?;
    }
    Ok(preview(state, now))
}

/// A write the sweep makes to an app's data is skipped (0 rows) while that app's data is being moved to a new version (Task 13).
fn skip_moving(r: MiniResult<usize>) -> MiniResult<usize> {
    match r {
        Err(e) if crate::apps::migrate::is_updating(&e) => Ok(0),
        other => other,
    }
}

/// Run the sweep. `now` is injected so tests control the clock. Writes one `retention.sweep` activity row
/// with counts only.
pub fn sweep(state: &HostState, now: i64) -> MiniResult<Value> {
    let mut doc = preview_doc(state);
    if !doc.is_object() {
        doc = json!({ "firstSeenAt": now });
        state.store.kv_set(NS, "preview", &doc)?;
    }
    let mut report = json!({ "at": now, "transcripts": 0, "audit": 0, "requests": 0, "history": 0, "heldBackTranscripts": 0 });
    let eff = effective(state);
    let decls = declared(state);
    // Transcripts: the upgrade question and the "keep what exists" answer cover every transcript prefix, built in or declared.
    let any_transcript_limit = decls.iter().any(|d| d.class == "transcripts" && declared_days(&eff["transcripts"], d.days) > 0);
    if any_transcript_limit {
        let answered = doc["answered"].as_str();
        let grace_over = now >= doc["firstSeenAt"].as_i64().unwrap_or(now) + PREVIEW_GRACE_MS;
        let had_old = transcripts_older(state, now) > 0 && doc["sweptOnce"].is_null();
        if answered.is_none() && !grace_over && had_old {
            report["heldBackTranscripts"] = json!(transcripts_older(state, now));
        } else {
            let mut n = 0;
            for d in decls.iter().filter(|d| d.class == "transcripts") {
                let days = declared_days(&eff["transcripts"], d.days);
                if days <= 0 {
                    continue;
                }
                let mut cutoff = now - days * DAY_MS;
                if answered == Some("keep") {
                    // Only rows older than the limit that were also written after the answer can expire.
                    cutoff = cutoff.min(doc["keepBefore"].as_i64().unwrap_or(cutoff));
                }
                // An app whose data is being moved to a new version is skipped this time; the next sweep catches up.
                n += skip_moving(crate::apps::migrate::app_write(state, &d.app, || state.store.kv_delete_older(&d.app, &d.prefix, cutoff)))?;
            }
            report["transcripts"] = json!(n);
            doc["sweptOnce"] = json!(true);
            state.store.kv_set(NS, "preview", &doc)?;
        }
    }
    // Apps' own visit lists (class `history`).
    let mut app_history = 0;
    for d in decls.iter().filter(|d| d.class == "history") {
        let days = declared_days(&eff["history"], d.days);
        if days > 0 {
            app_history += skip_moving(crate::apps::migrate::app_write(state, &d.app, || state.store.kv_delete_older(&d.app, &d.prefix, now - days * DAY_MS)))?;
        }
    }
    let a_days = eff["audit"]["days"].as_i64().unwrap_or(0);
    if a_days > 0 {
        let cutoff = now - a_days * DAY_MS;
        report["audit"] = json!(state.store.activity_delete_before(cutoff)?);
        report["requests"] = json!(state.store.requests_delete_decided_before(cutoff)?);
    }
    let h_days = eff["history"]["days"].as_i64().unwrap_or(0);
    if h_days > 0 {
        let cutoff = now - h_days * DAY_MS;
        let mut n = state.store.history_delete_before(cutoff)?;
        n += prune_browser_kv(state, |at| at < cutoff)?;
        report["history"] = json!(n + app_history);
        forget_run_names(state);
    } else if app_history > 0 {
        report["history"] = json!(app_history);
    }
    let total: i64 = ["transcripts", "audit", "requests", "history"].iter().map(|k| report[*k].as_i64().unwrap_or(0)).sum();
    if total > 0 {
        let _ = state.store.checkpoint();
    }
    state.store.kv_set(NS, "lastSweep", &json!({ "at": now, "report": report }))?;
    state.log(&Actor::System, None, "retention.sweep", None, "Retention sweep", "ok", report.clone(), None, None);
    Ok(report)
}

/// When did the sweep last run (ms), if ever.
pub fn last_sweep(state: &HostState) -> Option<i64> {
    state.store.kv_get(NS, "lastSweep").ok().flatten().and_then(|v| v["at"].as_i64())
}

/// Entries of the Browser app's own history list (kv `browser.history`, a list of `{url,title,visitedAt,by}`)
/// that match `drop(visitedAt)` are removed. Returns how many.
fn prune_browser_kv(state: &HostState, drop: impl Fn(i64) -> bool) -> MiniResult<usize> {
    let mut removed = 0;
    for ns in state.store.kv_namespaces_with_key(BROWSER_APP, BROWSER_HISTORY_KEY)? {
        let Some(Value::Array(list)) = state.store.kv_get(&ns, BROWSER_HISTORY_KEY)? else { continue };
        let keep: Vec<Value> = list.iter().filter(|e| !e["visitedAt"].as_i64().is_some_and(&drop)).cloned().collect();
        if keep.len() != list.len() {
            removed += list.len() - keep.len();
            skip_moving(crate::apps::migrate::app_write(state, BROWSER_APP, || state.store.kv_set(&ns, BROWSER_HISTORY_KEY, &Value::Array(keep))).map(|()| 0))?;
        }
    }
    Ok(removed)
}

/// Delete Browsing Data for history, across every store that holds it: the host's history table and the
/// Browser app's list. `since` limits it to recent visits; `agent_only` to visits marked as the agent's.
pub fn clear_history(state: &HostState, since: Option<i64>, agent_only: bool, run: Option<&str>) -> MiniResult<Value> {
    let mut host = 0usize;
    let mut app = 0usize;
    if let Some(r) = run {
        host += state.store.history_delete_run(r)?;
    } else if agent_only {
        host += state.store.history_delete_agent()?;
    } else if let Some(s) = since {
        host += state.store.history_delete_since(s)?;
    } else {
        host += state.store.history_delete_all()?;
    }
    // The Browser app marks agent visits `by: "agent"` and (later) `actor: {kind, run}`.
    for ns in state.store.kv_namespaces_with_key(BROWSER_APP, BROWSER_HISTORY_KEY)? {
        let Some(Value::Array(list)) = state.store.kv_get(&ns, BROWSER_HISTORY_KEY)? else { continue };
        let keep: Vec<Value> = list
            .iter()
            .filter(|e| {
                let at = e["visitedAt"].as_i64().unwrap_or(0);
                let agent = e["by"] == "agent" || e["actor"]["kind"] == "agent";
                let in_run = run.is_some_and(|r| e["actor"]["run"] == r);
                let hit = if run.is_some() { in_run } else if agent_only { agent } else { since.is_none_or(|s| at >= s) };
                !hit
            })
            .cloned()
            .collect();
        if keep.len() != list.len() {
            app += list.len() - keep.len();
            skip_moving(crate::apps::migrate::app_write(state, BROWSER_APP, || state.store.kv_set(&ns, BROWSER_HISTORY_KEY, &Value::Array(keep))).map(|()| 0))?;
        }
    }
    forget_run_names(state);
    let _ = state.store.checkpoint();
    state.log(&Actor::User, None, "history.cleared", None, "Browsing history cleared", "ok", json!({ "host": host, "app": app, "agentOnly": agent_only, "since": since }), None, None);
    Ok(json!({ "cleared": host + app, "host": host, "browserApp": app }))
}

/// Names of agent runs that visited pages (so the Browser can say "Agent: <run name>") live in a sealed kv namespace,
/// key = run id. They go when the visits of the run go.
pub const RUN_NAMES_NS: &str = "core:historyRuns";

pub fn run_name(state: &HostState, run: &str) -> Option<String> {
    state.store.kv_get(RUN_NAMES_NS, run).ok().flatten().and_then(|v| v["name"].as_str().map(String::from))
}

pub fn remember_run_name(state: &HostState, run: &str, name: &str) {
    let name: String = name.chars().filter(|c| !c.is_control()).take(80).collect();
    if name.trim().is_empty() || run.len() > 100 {
        return;
    }
    let _ = state.store.kv_set(RUN_NAMES_NS, run, &json!({ "name": name.trim(), "at": now_ms() }));
}

/// Drop the names of runs that have no visit left in the history table.
pub fn forget_run_names(state: &HostState) {
    let keep: std::collections::HashSet<String> = state.store.history_run_ids().unwrap_or_default().into_iter().collect();
    for k in state.store.kv_list(RUN_NAMES_NS, "").unwrap_or_default() {
        if !keep.contains(&k) {
            let _ = state.store.kv_delete(RUN_NAMES_NS, &k);
        }
    }
}

pub fn history_count(state: &HostState) -> i64 {
    state.store.history_query(&HistoryQuery { limit: 1, ..Default::default() }).map(|_| state.store.history_count().unwrap_or(0)).unwrap_or(0)
}

/// The daily job: sweep when more than a day has passed since the last one.
pub fn due(state: &HostState, now_ms_: i64) -> bool {
    last_sweep(state).is_none_or(|t| now_ms_ - t >= DAY_MS)
}

#[allow(dead_code)]
fn _unused() -> i64 {
    now_ms()
}

#[cfg(test)]
mod tests {
    use super::declared_days;
    use serde_json::json;

    #[test]
    fn an_app_can_shorten_but_never_lengthen_or_override_a_hold() {
        // Default period 30: an app asking for 7 gets 7, asking for 90 gets 30, asking for nothing gets 30.
        let eff = json!({ "days": 30, "source": "default" });
        assert_eq!(declared_days(&eff, Some(7)), 7);
        assert_eq!(declared_days(&eff, Some(90)), 30);
        assert_eq!(declared_days(&eff, None), 30);
        // The person's default "until I delete" (0): the app's period applies.
        let keep = json!({ "days": 0, "source": "default" });
        assert_eq!(declared_days(&keep, Some(14)), 14);
        assert_eq!(declared_days(&keep, None), 0);
        // A person who explicitly chose "until I delete" is not overridden by an app.
        let chosen = json!({ "days": 0, "source": "setting" });
        assert_eq!(declared_days(&chosen, Some(14)), 0);
        // An organisation hold is a floor: the app cannot go under it.
        let hold = json!({ "days": 30, "source": "default", "orgMin": 20 });
        assert_eq!(declared_days(&hold, Some(7)), 20);
        assert_eq!(declared_days(&hold, Some(25)), 25);
        // An organisation cap arrives as `days`: the app cannot go over it.
        let cap = json!({ "days": 10, "source": "org_max", "orgMax": 10 });
        assert_eq!(declared_days(&cap, Some(60)), 10);
        assert_eq!(declared_days(&cap, Some(3)), 3);
    }
}
