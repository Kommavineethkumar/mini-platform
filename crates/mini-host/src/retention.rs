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
    let days = days_of(state, "transcripts");
    if days <= 0 {
        return 0;
    }
    let cutoff = now - days * DAY_MS;
    TRANSCRIPT_PREFIXES.iter().map(|(a, p)| state.store.kv_count_older(a, p, cutoff).unwrap_or(0)).sum()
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
    let t_days = eff["transcripts"]["days"].as_i64().unwrap_or(0);
    if t_days > 0 {
        let mut cutoff = now - t_days * DAY_MS;
        let answered = doc["answered"].as_str();
        let grace_over = now >= doc["firstSeenAt"].as_i64().unwrap_or(now) + PREVIEW_GRACE_MS;
        let had_old = transcripts_older(state, now) > 0 && doc["sweptOnce"].is_null();
        if answered == Some("keep") {
            // Only rows older than the limit that were also written after the answer can expire.
            cutoff = cutoff.min(doc["keepBefore"].as_i64().unwrap_or(cutoff));
        }
        if answered.is_none() && !grace_over && had_old {
            report["heldBackTranscripts"] = json!(transcripts_older(state, now));
        } else {
            let mut n = 0;
            for (a, p) in TRANSCRIPT_PREFIXES {
                n += state.store.kv_delete_older(a, p, cutoff)?;
            }
            report["transcripts"] = json!(n);
            doc["sweptOnce"] = json!(true);
            state.store.kv_set(NS, "preview", &doc)?;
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
        report["history"] = json!(n);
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
            state.store.kv_set(&ns, BROWSER_HISTORY_KEY, &Value::Array(keep))?;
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
            state.store.kv_set(&ns, BROWSER_HISTORY_KEY, &Value::Array(keep))?;
        }
    }
    let _ = state.store.checkpoint();
    state.log(&Actor::User, None, "history.cleared", None, "Browsing history cleared", "ok", json!({ "host": host, "app": app, "agentOnly": agent_only, "since": since }), None, None);
    Ok(json!({ "cleared": host + app, "host": host, "browserApp": app }))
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
