//! Retention (D7, D10; docs/design/data-protection.md § 8, DP7): how long transcripts, audit rows and browsing
//! history are kept, the org override, the daily job and "Delete Browsing Data".
//!
//! Settings (days, `0` = keep until deleted): `retention.transcripts.days` (default 30),
//! `retention.audit.days` (90), `retention.history.days` (0, D10). Org policy (area `data`, flat dotted keys or
//! nested objects): `retention.<class>.maxDays` caps what the person may choose, `retention.<class>.minDays`
//! is a hold; when they conflict the hold wins and `source` says so.

use crate::state::HostState;
use mini_contract::{now_ms, Actor, ErrorCode, Event, MiniError, MiniResult};
use mini_store::{HistoryQuery, Store, UnplacedVisit};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex, Weak};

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
/// Pages the person closed, with their addresses: the ones that "Reopen closed tab" brings back, and the ones kept for a project
/// (`KV.closed` and `KV.projectTabs` in apps/browser/src/core/types.ts). The Browser's own Clear history takes them along too.
const BROWSER_CLOSED_KEYS: [&str; 2] = ["browser.closed", "browser.projectTabs"];
/// What the Browser keeps for agents, one key per web site: this prefix and then the site's origin. It must match
/// `KV.agentStoragePrefix` in apps/browser/src/core/types.ts.
const BROWSER_AGENT_STORAGE_PREFIX: &str = "browser.agentStorage.";
/// The words of pages a person read (Labs, Find pages by what they said). It must match `WORDS_PREFIX` in
/// apps/browser/src/core/pageWordsStore.ts, which says what the rows are: `p.` and `w.` hold one page each.
const BROWSER_PAGE_WORDS_PREFIX: &str = "browser.pageWords.";

/// What the person typed on pages (Labs, Keep what you type), one key per text box. It must match `KV.typedPrefix` in
/// apps/browser/src/core/types.ts. It goes with the history of the pages it was typed on.
const BROWSER_TYPED_PREFIX: &str = "browser.typed.";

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

/// A restore brought back conversations older than the limit. They are asked about like the ones an upgrade finds, and held back
/// until then, or the next daily sweep would take what the person just got back. An answer of "keep" goes for them as well.
pub fn ask_again_after_restore(state: &HostState, now: i64) -> MiniResult<()> {
    if transcripts_older(state, now) == 0 {
        return Ok(());
    }
    if preview_doc(state)["answered"] == "keep" {
        return answer_preview(state, "keep", now).map(|_| ());
    }
    state.store.kv_set(NS, "preview", &json!({ "firstSeenAt": now }))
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
    let _claim = Claimed(state);
    let mut doc = preview_doc(state);
    if !doc.is_object() {
        doc = json!({ "firstSeenAt": now });
        state.store.kv_set(NS, "preview", &doc)?;
    }
    let mut report = json!({ "at": now, "transcripts": 0, "audit": 0, "requests": 0, "history": 0, "receipts": 0, "heldBackTranscripts": 0 });
    let eff = effective(state);
    let decls = declared(state);
    // Each class runs on its own: a storage error in one is kept for the end and the other classes still run.
    let mut failed: Vec<(&'static str, MiniError)> = Vec::new();
    // Transcripts: the upgrade question and the "keep what exists" answer cover every transcript prefix, built in or declared.
    let any_transcript_limit = decls.iter().any(|d| d.class == "transcripts" && declared_days(&eff["transcripts"], d.days) > 0);
    if any_transcript_limit {
        let r = (|| -> MiniResult<()> {
            let answered = doc["answered"].as_str();
            let grace_over = now >= doc["firstSeenAt"].as_i64().unwrap_or(now) + PREVIEW_GRACE_MS;
            let had_old = transcripts_older(state, now) > 0 && doc["sweptOnce"].is_null();
            if answered.is_none() && !grace_over && had_old {
                report["heldBackTranscripts"] = json!(transcripts_older(state, now));
                return Ok(());
            }
            let mut n = 0;
            for d in decls.iter().filter(|d| d.class == "transcripts") {
                let days = declared_days(&eff["transcripts"], d.days);
                if days <= 0 {
                    continue;
                }
                let cutoff = now - days * DAY_MS;
                // "Keep older items": what was last written before that answer never expires, except under an organisation's own limit.
                let kept_before = match doc["keepBefore"].as_i64() {
                    Some(t) if answered == Some("keep") => t,
                    _ => i64::MIN,
                };
                let org_cutoff = eff["transcripts"]["orgMax"].as_i64().map_or(i64::MIN, |max| now - max * DAY_MS);
                // An app whose data is being moved to a new version is skipped this time; the next sweep catches up.
                n += skip_moving(crate::apps::migrate::app_write(state, &d.app, || {
                    let kept_too_long = state.store.kv_delete_between(&d.app, &d.prefix, i64::MIN, org_cutoff.min(kept_before))?;
                    Ok(kept_too_long + state.store.kv_delete_between(&d.app, &d.prefix, kept_before, cutoff)?)
                }))?;
            }
            report["transcripts"] = json!(n);
            doc["sweptOnce"] = json!(true);
            state.store.kv_set(NS, "preview", &doc)
        })();
        note_failure(&mut failed, "transcripts", r);
    }
    let a_days = eff["audit"]["days"].as_i64().unwrap_or(0);
    if a_days > 0 {
        let cutoff = now - a_days * DAY_MS;
        let r = (|| -> MiniResult<()> {
            report["audit"] = json!(state.store.activity_delete_before(cutoff)?);
            report["requests"] = json!(state.store.requests_delete_decided_before(cutoff)?);
            Ok(())
        })();
        note_failure(&mut failed, "audit", r);
    }
    let r = (|| -> MiniResult<()> {
        // Apps' own visit lists (class `history`).
        let mut n = 0;
        for d in decls.iter().filter(|d| d.class == "history") {
            let days = declared_days(&eff["history"], d.days);
            if days > 0 {
                n += skip_moving(crate::apps::migrate::app_write(state, &d.app, || state.store.kv_delete_older(&d.app, &d.prefix, now - days * DAY_MS)))?;
            }
        }
        let h_days = eff["history"]["days"].as_i64().unwrap_or(0);
        if h_days > 0 {
            let cutoff = now - h_days * DAY_MS;
            n += state.store.history_delete_before(cutoff)?;
            n += rewrite_browser_history(state, |e| e["visitedAt"].as_i64().is_some_and(|at| at < cutoff))?;
            // The words of a page go when it was last read that long ago. The Browser tidies its list when it next looks.
            for kind in ["p.", "w."] {
                let prefix = format!("{BROWSER_PAGE_WORDS_PREFIX}{kind}");
                skip_moving(crate::apps::migrate::app_write(state, BROWSER_APP, || state.store.kv_delete_older(BROWSER_APP, &prefix, cutoff)))?;
            }
            forget_run_names(state);
        }
        report["history"] = json!(n);
        Ok(())
    })();
    note_failure(&mut failed, "history", r);
    // Invoke receipts (receipts.rs) have their own fixed limits; a retry of a call this old runs as a new call.
    let r = crate::receipts::prune(state, now).map(|n| report["receipts"] = json!(n));
    note_failure(&mut failed, "receipts", r);
    // The way back of a restore holds earlier values, so it ends on its own date whatever the periods above are.
    let r = state.store.restore_undo_sweep(now).map(|_| ());
    note_failure(&mut failed, "restores", r);
    let total: i64 = ["transcripts", "audit", "requests", "history", "receipts"].iter().map(|k| report[*k].as_i64().unwrap_or(0)).sum();
    if total > 0 {
        let _ = state.store.checkpoint();
    }
    if failed.is_empty() {
        state.store.kv_set(NS, "lastSweep", &json!({ "at": now, "report": report }))?;
        state.log(&Actor::System, None, "retention.sweep", None, "Retention sweep", "ok", report.clone(), None, None);
        return Ok(report);
    }
    // Still recorded as the last sweep (the other classes did run); the failed classes are tried again at the next daily
    // sweep. The report and the activity row name classes, never content.
    let classes: Vec<&str> = failed.iter().map(|(c, _)| *c).collect();
    report["errors"] = json!(classes);
    state.store.kv_set(NS, "lastSweep", &json!({ "at": now, "report": report }))?;
    state.log(&Actor::System, None, "retention.sweep", None, "Retention sweep could not finish", "error", report, None, None);
    let (_, first) = failed.swap_remove(0);
    Err(MiniError::new(first.code, format!("Old {} could not be removed: {}", classes.join(", "), first.message)))
}

fn note_failure(failed: &mut Vec<(&'static str, MiniError)>, class: &'static str, r: MiniResult<()>) {
    if let Err(e) = r {
        failed.push((class, e));
    }
}

/// When did the sweep last run (ms), if ever.
pub fn last_sweep(state: &HostState) -> Option<i64> {
    state.store.kv_get(NS, "lastSweep").ok().flatten().and_then(|v| v["at"].as_i64())
}

/// How often the Browser's history list is read again when the Browser saved a visit between the host's read and its write.
const BROWSER_HISTORY_ATTEMPTS: usize = 3;

/// Entries of the Browser app's own history list (kv `browser.history`, a list of `{url,title,visitedAt,by}`) in every
/// workspace that match `hit` are removed. Returns how many. The Browser writes the same list, so the new list replaces the
/// one that was read only if it is still there: otherwise a visit saved meanwhile would be lost, and the list is read again.
fn rewrite_browser_history(state: &HostState, hit: impl Fn(&Value) -> bool) -> MiniResult<usize> {
    let mut removed = 0;
    for ns in state.store.kv_namespaces_with_key(BROWSER_APP, BROWSER_HISTORY_KEY)? {
        removed += rewrite_browser_list(state, &ns, BROWSER_HISTORY_KEY, &hit, || state.store.kv_get(&ns, BROWSER_HISTORY_KEY))?;
    }
    Ok(removed)
}

/// The pages closed since `since` go from what one workspace's Browser (`ns`) keeps of closed pages.
fn forget_closed_pages(state: &HostState, ns: &str, since: Option<i64>) -> MiniResult<()> {
    let hit = |e: &Value| since.is_none_or(|s| e["closedAt"].as_i64().unwrap_or(0) >= s);
    for key in BROWSER_CLOSED_KEYS {
        rewrite_browser_list(state, ns, key, hit, || state.store.kv_get(ns, key))?;
    }
    Ok(())
}

/// One list of one workspace (`ns`), as [`rewrite_browser_history`] has it: rows, or `{tabs: rows}`. `read` reads the list; only the
/// pass whose swap lands counts.
fn rewrite_browser_list(state: &HostState, ns: &str, key: &str, hit: impl Fn(&Value) -> bool, mut read: impl FnMut() -> MiniResult<Option<Value>>) -> MiniResult<usize> {
    for _ in 0..BROWSER_HISTORY_ATTEMPTS {
        let Some(old) = read()? else { return Ok(0) };
        let Some(list) = old.as_array().or_else(|| old["tabs"].as_array()) else { return Ok(0) };
        let keep: Vec<Value> = list.iter().filter(|e| !hit(e)).cloned().collect();
        let gone = list.len() - keep.len();
        if gone == 0 {
            return Ok(0);
        }
        let mut new = old.clone();
        if new.is_array() { new = Value::Array(keep) } else { new["tabs"] = Value::Array(keep) }
        let swap = || state.store.kv_compare_exchange(ns, key, Some(&old), Some(&new));
        match crate::apps::migrate::app_write(state, BROWSER_APP, swap) {
            Ok(true) => {
                // The same word the kv capability sends after a write, so a Browser view watching the list reads it again.
                let workspace = ns.strip_prefix(&format!("app:{BROWSER_APP}:")).unwrap_or_default();
                state.emit(Event::new("storage.changed", json!({ "workspace": workspace, "key": key })).for_app(BROWSER_APP));
                return Ok(gone);
            }
            Ok(false) => {}
            // The Browser's data is being moved to a new version: skipped this time, like the other app data.
            Err(e) if crate::apps::migrate::is_updating(&e) => return Ok(0),
            Err(e) => return Err(e),
        }
    }
    Err(MiniError::new(ErrorCode::Conflict, "The Browser kept changing its history list; try again."))
}

/// Delete Browsing Data for history, across every store that holds it: the host's history table and the
/// Browser app's list. `since` limits it to recent visits; `agent_only` to visits marked as the agent's.
///
/// It blocks (the deletes, and a WAL checkpoint that waits for every reader), like the other deletes here: async handlers call it
/// through `api::off_worker`.
pub fn clear_history(state: &HostState, since: Option<i64>, agent_only: bool, run: Option<&str>) -> MiniResult<Value> {
    clear_history_now(state, since, agent_only, run)
}

/// Delete one visit from the host's history table. Returns how many rows went.
pub fn delete_history_visit(state: &HostState, id: &str) -> MiniResult<usize> {
    state.store.history_delete_id(id)
}

/// Delete every visit of one profile from the host's history table (the Browser clears its own list first). A profile can
/// hold many rows. Then drops the names of runs left without a visit and checkpoints the WAL so the deleted pages do not linger there.
pub fn delete_history_profile(state: &HostState, profile: &str) -> MiniResult<usize> {
    let n = state.store.history_delete_profile(profile)?;
    forget_run_names(state);
    let _ = state.store.checkpoint();
    Ok(n)
}

/// Delete one workspace's browsing history (Labs: History by workspace): the visits that say they were made there, the Browser's own
/// list of that workspace, and the host's rows for exactly the visits in that list. `left` is how many visits in the range do not say
/// their workspace and are still kept: nobody can tell whose they are, so the page says so instead of guessing.
pub fn clear_history_workspace(state: &HostState, workspace: &str, since: Option<i64>) -> MiniResult<Value> {
    // Before anything goes: a Browser that is being updated answers "try again", and its list would otherwise stay.
    ensure_browser_data_writable(state)?;
    let ns = format!("app:{BROWSER_APP}:{workspace}");
    let in_range = |e: &Value| since.is_none_or(|s| e["visitedAt"].as_i64().unwrap_or(0) >= s);
    let own = state.store.kv_get(&ns, BROWSER_HISTORY_KEY)?;
    let own: Vec<UnplacedVisit> = own
        .as_ref()
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter(|e| in_range(e))
        .filter_map(|e| {
            Some(UnplacedVisit {
                url: e["url"].as_str()?.into(),
                visited_at: e["visitedAt"].as_i64()?,
                kind: if e["by"] == "agent" { "agent" } else { "person" },
                profile: e["profile"].as_str().map(String::from),
            })
        })
        .collect();
    let mut host = state.store.history_delete_unplaced(&own)?;
    host += state.store.history_delete_workspace(workspace, since)?;
    let app = rewrite_browser_list(state, &ns, BROWSER_HISTORY_KEY, in_range, || state.store.kv_get(&ns, BROWSER_HISTORY_KEY))?;
    forget_closed_pages(state, &ns, since)?;
    let left = state.store.history_count_unplaced(since)?;
    forget_run_names(state);
    let _ = state.store.checkpoint();
    state.log(&Actor::User, None, "history.cleared", None, "Browsing history cleared", "ok", json!({ "host": host, "app": app, "agentOnly": false, "since": since }), None, None);
    Ok(json!({ "cleared": host + app, "host": host, "browserApp": app, "left": left }))
}

/// Answers with the plain "the Browser is updating, try again" error while the Browser's data is being moved to a new version,
/// and with nothing otherwise. A delete that must not be skipped asks this first, so it can refuse before anything is deleted.
pub fn ensure_browser_data_writable(state: &HostState) -> MiniResult<()> {
    crate::apps::migrate::app_write(state, BROWSER_APP, || Ok(()))
}

/// Delete everything agents saved for web sites in the Browser ("agent storage"), in every workspace: every site's key and,
/// inside it, the page-scoped entries. Returns how many site stores were removed (a site kept in two workspaces counts twice).
/// Unlike the history sweep this does not skip the Browser while its data is being moved to a new version: it answers that it
/// is updating, so a person who asked to delete is told it has not happened instead of being told it has. The activity row is
/// written as the person's own action because only the shell and the Browser, acting for the person, may ask for this delete.
pub fn clear_agent_storage(state: &HostState) -> MiniResult<usize> {
    let n = crate::apps::migrate::app_write(state, BROWSER_APP, || {
        state
            .store
            .kv_delete_older(BROWSER_APP, BROWSER_AGENT_STORAGE_PREFIX, i64::MAX)
    })?;
    if n > 0 {
        // One word for every site at once (naming the prefix, not each key), so an open agent storage view reads again.
        state.emit(Event::new("storage.changed", json!({ "prefix": BROWSER_AGENT_STORAGE_PREFIX })).for_app(BROWSER_APP));
    }
    let _ = state.store.checkpoint();
    state.log(
        &Actor::User,
        None,
        "agentStorage.cleared",
        None,
        "Agent storage cleared",
        "ok",
        json!({ "sites": n }),
        None,
        None,
    );
    Ok(n)
}

fn clear_history_now(state: &HostState, since: Option<i64>, agent_only: bool, run: Option<&str>) -> MiniResult<Value> {
    let mut host = 0usize;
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
    let app = rewrite_browser_history(state, |e| {
        let at = e["visitedAt"].as_i64().unwrap_or(0);
        let agent = e["by"] == "agent" || e["actor"]["kind"] == "agent";
        let in_run = run.is_some_and(|r| e["actor"]["run"] == r);
        if run.is_some() { in_run } else if agent_only { agent } else { since.is_none_or(|s| at >= s) }
    })?;
    if !agent_only && run.is_none() {
        // An agent's tabs are never kept once closed, so the rest is the person's.
        for key in BROWSER_CLOSED_KEYS {
            for ns in state.store.kv_namespaces_with_key(BROWSER_APP, key)? {
                forget_closed_pages(state, &ns, since)?;
            }
        }
    }
    // An agent's visits hold nothing the person typed. A text typed in since `since` was last written in that time.
    if !agent_only && run.is_none() {
        let n = skip_moving(crate::apps::migrate::app_write(state, BROWSER_APP, || state.store.kv_delete_since(BROWSER_APP, BROWSER_TYPED_PREFIX, since.unwrap_or(i64::MIN))))?;
        if n > 0 {
            // The prefix, not each key: an open Browser reads what is left.
            state.emit(Event::new("storage.changed", json!({ "prefix": BROWSER_TYPED_PREFIX })).for_app(BROWSER_APP));
        }
    }
    // With all of the history goes what pages said, in every workspace. For a part of it, or in a workspace whose Browser is not
    // open, the Browser compares its pages with the visits that are left (apps/browser/src/pageWords.ts `tieToHistory`).
    if run.is_none() && !agent_only && since.is_none() {
        let words = skip_moving(crate::apps::migrate::app_write(state, BROWSER_APP, || state.store.kv_delete_older(BROWSER_APP, BROWSER_PAGE_WORDS_PREFIX, i64::MAX)))?;
        if words > 0 {
            state.emit(Event::new("storage.changed", json!({ "prefix": BROWSER_PAGE_WORDS_PREFIX })).for_app(BROWSER_APP));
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

/// Hosts (by store) whose daily sweep [`due`] has handed out and when; one ends with that sweep, or after [`CLAIM_MS`] if the
/// caller never ran it.
static CLAIMS: Mutex<Vec<(Weak<Store>, i64)>> = Mutex::new(Vec::new());
const CLAIM_MS: i64 = 10 * 60_000;

/// The daily job: sweep when more than a day has passed since the last one. A yes is given once: it claims the sweep
/// for this host until that sweep ends, so two callers asking together (the start-up sweep and the hourly check) start
/// one sweep, not two. A caller told yes must run [`sweep`].
pub fn due(state: &HostState, now_ms_: i64) -> bool {
    // Read the last sweep under the lock: a sweep records itself before it lets go of its claim.
    let mut claims = CLAIMS.lock().unwrap_or_else(|e| e.into_inner());
    // A last sweep in the future was made while the clock was wrong. Waiting for that day could stop the job for years.
    if !last_sweep(state).is_none_or(|t| now_ms_ - t >= DAY_MS || t - now_ms_ >= DAY_MS) {
        return false;
    }
    claims.retain(|(w, at)| w.strong_count() > 0 && now_ms_ - at < CLAIM_MS);
    if claims.iter().any(|(w, _)| std::ptr::eq(w.as_ptr(), Arc::as_ptr(&state.store))) {
        return false;
    }
    claims.push((Arc::downgrade(&state.store), now_ms_));
    true
}

/// Ends this host's claim (if any) when a sweep returns, whether it finished or failed.
struct Claimed<'a>(&'a HostState);

impl Drop for Claimed<'_> {
    fn drop(&mut self) {
        let mut claims = CLAIMS.lock().unwrap_or_else(|e| e.into_inner());
        claims.retain(|(w, _)| !std::ptr::eq(w.as_ptr(), Arc::as_ptr(&self.0.store)));
    }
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

    fn host() -> (tempfile::TempDir, crate::state::S) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        (dir, state)
    }

    fn sweeps(state: &super::HostState) -> usize {
        let q = mini_store::ActivityQuery { limit: 100, ..Default::default() };
        state.store.activity_query(&q).unwrap().iter().filter(|e| e.kind == "retention.sweep").count()
    }

    /// The start-up sweep and the hourly check asking at once (Item 8): one sweep, however the two interleave.
    #[test]
    fn two_callers_asking_together_start_one_sweep() {
        let (_dir, state) = host();
        let now = super::now_ms();
        let barrier = std::sync::Barrier::new(8);
        std::thread::scope(|s| {
            for _ in 0..8 {
                s.spawn(|| {
                    barrier.wait();
                    if super::due(&state, now) {
                        super::sweep(&state, now).unwrap();
                    }
                });
            }
        });
        assert_eq!(sweeps(&state), 1);
        assert!(!super::due(&state, now + 1), "recorded: not due again for a day");
        assert!(super::due(&state, now + super::DAY_MS), "a day later it is");
    }

    const AGENT_NS: &str = "app:dev.mini.agent:local:ws_1";

    fn has(state: &super::HostState, key: &str) -> bool {
        state.store.kv_get(AGENT_NS, key).unwrap().is_some()
    }

    #[test]
    fn keep_older_items_keeps_them_and_later_ones_still_expire() {
        let (_dir, state) = host();
        state.store.kv_set(AGENT_NS, "conv:old", &json!("x")).unwrap();
        let answered = super::now_ms() + 1;
        super::answer_preview(&state, "keep", answered).unwrap();
        while super::now_ms() <= answered {
            std::thread::yield_now();
        }
        state.store.kv_set(AGENT_NS, "conv:new", &json!("y")).unwrap();
        super::sweep(&state, answered + 32 * super::DAY_MS).unwrap();
        assert!(has(&state, "conv:old"), "the person chose to keep it");
        assert!(!has(&state, "conv:new"), "written after the answer, so it expires");
    }

    #[test]
    fn old_conversations_a_restore_brought_back_are_asked_about_first() {
        let (_dir, state) = host();
        let now = super::now_ms();
        super::sweep(&state, now).unwrap();
        state.store.kv_set(AGENT_NS, "conv:back", &json!("x")).unwrap();
        let later = now + 60 * super::DAY_MS;
        super::ask_again_after_restore(&state, later).unwrap();
        super::sweep(&state, later + super::DAY_MS).unwrap();
        assert!(has(&state, "conv:back"), "held back until the person answers");
        assert!(super::preview(&state, later)["answered"].is_null());
        super::answer_preview(&state, "delete", later).unwrap();
        super::sweep(&state, later + 2 * super::DAY_MS).unwrap();
        assert!(!has(&state, "conv:back"));
    }

    #[test]
    fn keep_also_goes_for_what_a_later_restore_brought_back() {
        let (_dir, state) = host();
        let now = super::now_ms();
        super::answer_preview(&state, "keep", now - super::DAY_MS).unwrap();
        state.store.kv_set(AGENT_NS, "conv:back", &json!("x")).unwrap();
        let later = now + 60 * super::DAY_MS;
        super::ask_again_after_restore(&state, later).unwrap();
        super::sweep(&state, later + super::DAY_MS).unwrap();
        assert!(has(&state, "conv:back"));
    }

    #[test]
    fn a_sweep_made_while_the_clock_was_ahead_does_not_stop_later_ones() {
        let (_dir, state) = host();
        let now = super::now_ms();
        super::sweep(&state, now + 400 * super::DAY_MS).unwrap();
        assert!(super::due(&state, now + super::DAY_MS));
        super::sweep(&state, now + super::DAY_MS).unwrap();
        assert!(!super::due(&state, now + super::DAY_MS + 1), "back to once a day");
    }

    #[test]
    fn a_claim_ends_with_its_sweep_or_expires() {
        let (_dir, state) = host();
        let (_dir2, other) = host();
        let now = super::now_ms();
        assert!(super::due(&state, now));
        assert!(!super::due(&state, now), "claimed");
        assert!(super::due(&other, now), "per host");
        // a sweep that ends without recording (it failed) lets the next check try again
        drop(super::Claimed(&state));
        assert!(super::due(&state, now));
        // a yes nobody acted on does not stop the job for good
        assert!(!super::due(&state, now + super::CLAIM_MS - 1));
        assert!(super::due(&state, now + super::CLAIM_MS));
        // an explicit sweep (Settings, "Run now") is never held back by a claim
        super::sweep(&other, now).unwrap();
        assert_eq!(sweeps(&other), 1);
    }

    /// Deleting agent storage takes every site's key (in every workspace) and nothing else: not the Browser's history list, not
    /// another key of the Browser, and not another app's key that happens to look alike.
    #[test]
    fn clearing_agent_storage_takes_every_site_in_every_workspace_and_nothing_else() {
        let (_dir, state) = host();
        let site = json!({ "site": { "k": { "value": 1, "at": 5 } }, "pages": { "/cart": { "p": { "value": 2, "at": 6 } } } });
        for (ns, key) in [
            (
                "app:dev.mini.browser:local:ws_1",
                "browser.agentStorage.https://shop.example",
            ),
            (
                "app:dev.mini.browser:local:ws_1",
                "browser.agentStorage.https://other.example:8443",
            ),
            (
                "app:dev.mini.browser:local:ws_2",
                "browser.agentStorage.https://shop.example",
            ),
        ] {
            state.store.kv_set(ns, key, &site).unwrap();
        }
        let keep = [
            ("app:dev.mini.browser:local:ws_1", "browser.history"),
            ("app:dev.mini.browser:local:ws_1", "browser.settings"),
            (
                "app:dev.mini.agent:local:ws_1",
                "browser.agentStorage.https://shop.example",
            ),
        ];
        for (ns, key) in keep {
            state.store.kv_set(ns, key, &json!([1])).unwrap();
        }
        assert_eq!(super::clear_agent_storage(&state).unwrap(), 3);
        for (ns, key) in keep {
            assert!(
                state.store.kv_get(ns, key).unwrap().is_some(),
                "{ns} {key} stays"
            );
        }
        for ns in [
            "app:dev.mini.browser:local:ws_1",
            "app:dev.mini.browser:local:ws_2",
        ] {
            assert!(
                state
                    .store
                    .kv_list(ns, "browser.agentStorage.")
                    .unwrap()
                    .is_empty(),
                "{ns}"
            );
        }
        assert_eq!(
            super::clear_agent_storage(&state).unwrap(),
            0,
            "nothing left to delete"
        );
        assert!(super::ensure_browser_data_writable(&state).is_ok());
        let q = mini_store::ActivityQuery {
            limit: 100,
            ..Default::default()
        };
        let rows = state.store.activity_query(&q).unwrap();
        let logged = rows
            .iter()
            .filter(|e| e.kind == "agentStorage.cleared")
            .collect::<Vec<_>>();
        assert_eq!(logged.len(), 2);
        assert!(
            !rows.iter().any(|e| e.kind == "agentStorage.cleared"
                && e.detail.to_string().contains("shop.example")),
            "the log names no site"
        );
    }

    /// While the Browser's data is being moved to a new version the delete refuses, says why, and removes nothing, so a person is
    /// never told agent storage is gone when it is not.
    #[test]
    fn clearing_agent_storage_refuses_while_the_browser_is_updating() {
        let (_dir, state) = host();
        let ns = "app:dev.mini.browser:local:ws_1";
        let key = "browser.agentStorage.https://shop.example";
        state.store.kv_set(ns, key, &json!({ "site": { "k": { "value": 1, "at": 5 } }, "pages": {} })).unwrap();
        {
            let _hold = crate::apps::migrate::Hold::new(&state, "dev.mini.browser");
            let refused = super::clear_agent_storage(&state).unwrap_err();
            assert!(crate::apps::migrate::is_updating(&refused), "{refused:?}");
            assert!(super::ensure_browser_data_writable(&state).is_err());
            assert!(state.store.kv_get(ns, key).unwrap().is_some(), "nothing was deleted");
        }
        assert_eq!(super::clear_agent_storage(&state).unwrap(), 1, "once the update is over it goes");
    }

    fn storage_changed(rx: &mut tokio::sync::broadcast::Receiver<std::sync::Arc<mini_contract::Event>>) -> Vec<serde_json::Map<String, serde_json::Value>> {
        let mut out = Vec::new();
        while let Ok(e) = rx.try_recv() {
            if e.kind == "storage.changed" {
                assert_eq!(e.app_id.as_deref(), Some(super::BROWSER_APP), "only the Browser hears it");
                out.push(e.payload.clone());
            }
        }
        out
    }

    /// An open agent storage section hears that every site went: one key-less word naming the prefix, and none when nothing went.
    #[test]
    fn clearing_agent_storage_tells_the_browser_once() {
        let (_dir, state) = host();
        state
            .store
            .kv_set("app:dev.mini.browser:local:ws_1", "browser.agentStorage.https://shop.example", &json!({ "site": {}, "pages": {} }))
            .unwrap();
        let mut rx = state.events.subscribe();
        assert_eq!(super::clear_agent_storage(&state).unwrap(), 1);
        let seen = storage_changed(&mut rx);
        assert_eq!(seen.len(), 1);
        assert_eq!(seen[0]["prefix"], super::BROWSER_AGENT_STORAGE_PREFIX);
        assert!(seen[0].get("key").is_none());
        assert_eq!(super::clear_agent_storage(&state).unwrap(), 0);
        assert!(storage_changed(&mut rx).is_empty(), "nothing deleted, nothing said");
    }

    /// What the person typed on pages goes with their history, all of it or from the time chosen, and never with an agent's visits.
    #[test]
    fn clearing_history_takes_the_closed_pages_of_that_time_with_it() {
        let (_dir, state) = host();
        let ns = "app:dev.mini.browser:local:ws_1";
        let row = |n: i64| json!({ "url": format!("https://{n}.example/"), "title": "x", "closedAt": n });
        let fill = || {
            state.store.kv_set(ns, "browser.closed", &json!([row(30), row(10)])).unwrap();
            state.store.kv_set(ns, "browser.projectTabs", &json!({ "v": 1, "tabs": [row(30), row(10)] })).unwrap();
        };
        let left = |key: &str| state.store.kv_get(ns, key).unwrap().unwrap();
        fill();
        super::clear_history(&state, None, true, None).unwrap();
        super::clear_history(&state, None, false, Some("run_1")).unwrap();
        assert_eq!(left("browser.closed").as_array().unwrap().len(), 2, "an agent's visits are not the person's closed pages");
        let mut rx = state.events.subscribe();
        super::clear_history(&state, Some(20), false, None).unwrap();
        assert_eq!(left("browser.closed"), json!([row(10)]));
        assert_eq!(left("browser.projectTabs"), json!({ "v": 1, "tabs": [row(10)] }));
        assert_eq!(storage_changed(&mut rx).iter().filter(|e| e["key"] == "browser.closed").count(), 1, "an open Browser reads it again");
        super::clear_history(&state, None, false, None).unwrap();
        assert_eq!(left("browser.closed"), json!([]));
        fill();
        super::clear_history_workspace(&state, "local:ws_1", None).unwrap();
        assert_eq!(left("browser.projectTabs"), json!({ "v": 1, "tabs": [] }));
    }

    #[test]
    fn clearing_history_takes_what_was_typed_with_it() {
        let (_dir, state) = host();
        let ns = "app:dev.mini.browser:local:ws_1";
        let left = || state.store.kv_list(ns, "browser.typed").unwrap();
        for k in ["browser.typed.a", "browser.typed.b", "browser.typedOff"] {
            state.store.kv_set(ns, k, &json!({ "text": "x" })).unwrap();
        }
        super::clear_history(&state, None, true, None).unwrap();
        super::clear_history(&state, None, false, Some("run_1")).unwrap();
        super::clear_history(&state, Some(super::now_ms() + 60_000), false, None).unwrap();
        assert_eq!(left().len(), 3, "an agent's visits, a run and a later time take nothing");
        let mut rx = state.events.subscribe();
        super::clear_history(&state, Some(super::now_ms() - 60_000), false, None).unwrap();
        assert_eq!(left(), vec!["browser.typedOff".to_string()], "the sites it is turned off for stay");
        let seen = storage_changed(&mut rx);
        assert_eq!(seen.iter().filter(|p| p.get("prefix") == Some(&json!(super::BROWSER_TYPED_PREFIX))).count(), 1);
        state.store.kv_set(ns, "browser.typed.c", &json!({ "text": "x" })).unwrap();
        super::clear_history(&state, None, false, None).unwrap();
        assert_eq!(left().len(), 1);
    }

    /// The person's own export says where a page was visited; what an agent takes out does not, though it lists the page.
    #[test]
    fn an_export_for_an_agent_leaves_out_where_a_page_was_visited() {
        let (_dir, state) = host();
        let visit: mini_store::HistoryEntry = serde_json::from_value(json!({ "id": "v1", "url": "https://a.example/", "title": "A", "visitedAt": 1, "actor": { "kind": "person" }, "workspace": "ws_sentinel" })).unwrap();
        state.store.history_insert(&visit).unwrap();
        assert_eq!(crate::dataapi::build_export(&state, true).unwrap()["history"][0]["workspace"], "ws_sentinel");
        let agents = crate::dataapi::build_export(&state, false).unwrap();
        assert_eq!(agents["history"][0]["url"], "https://a.example/");
        assert!(!agents["history"].to_string().contains("ws_sentinel"));
    }

    /// A Browser that is being updated: nothing goes, so the person can simply try again.
    #[test]
    fn clearing_one_workspace_waits_for_an_updating_browser() {
        let (_dir, state) = host();
        state.store.history_insert(&serde_json::from_value(json!({ "id": "v1", "url": "https://a.example/", "title": "A", "visitedAt": 1, "actor": { "kind": "person" }, "workspace": "ws_a" })).unwrap()).unwrap();
        {
            let _hold = crate::apps::migrate::Hold::new(&state, "dev.mini.browser");
            assert!(super::clear_history_workspace(&state, "ws_a", None).is_err());
            assert_eq!(state.store.history_count().unwrap(), 1);
        }
        assert_eq!(super::clear_history_workspace(&state, "ws_a", None).unwrap()["host"], 1);
    }

    /// Clearing history rewrites the Browser's own list through compare-and-swap, keeps what does not match, counts what went,
    /// and tells the Browser in that workspace so it reads the list again rather than writing back its cached copy.
    #[test]
    fn clearing_agent_history_rewrites_the_browser_list_and_tells_it() {
        let (_dir, state) = host();
        let ns = "app:dev.mini.browser:local:ws_1";
        let list = json!([
            { "url": "https://a.example", "visitedAt": 1, "by": "person" },
            { "url": "https://b.example", "visitedAt": 2, "by": "agent" },
            { "url": "https://c.example", "visitedAt": 3, "actor": { "kind": "agent", "run": "run_1" } },
        ]);
        state.store.kv_set(ns, super::BROWSER_HISTORY_KEY, &list).unwrap();
        state.store.kv_set("app:dev.mini.browser:local:ws_2", super::BROWSER_HISTORY_KEY, &json!([{ "url": "https://d.example", "by": "person" }])).unwrap();
        let mut rx = state.events.subscribe();
        let out = super::clear_history(&state, None, true, None).unwrap();
        assert_eq!(out["browserApp"], 2);
        let left = state.store.kv_get(ns, super::BROWSER_HISTORY_KEY).unwrap().unwrap();
        assert_eq!(left, json!([{ "url": "https://a.example", "visitedAt": 1, "by": "person" }]));
        let seen = storage_changed(&mut rx);
        assert_eq!(seen.len(), 1, "only the workspace whose list changed: {seen:?}");
        assert_eq!(seen[0]["workspace"], "local:ws_1");
        assert_eq!(seen[0]["key"], super::BROWSER_HISTORY_KEY);
    }

    /// What pages said (Labs, Find pages by what they said) goes with all of the history, in every workspace, and with its time
    /// limit. A clear of the last hour, or of the agent's visits, leaves it to the Browser, which knows which pages those were.
    #[test]
    fn the_words_of_pages_go_with_the_history() {
        let (_dir, state) = host();
        let (one, two) = ("app:dev.mini.browser:local:ws_1", "app:dev.mini.browser:local:ws_2");
        let fill = || {
            for ns in [one, two] {
                for key in ["i.a", "p.a0", "w.a0"] {
                    state.store.kv_set(ns, &format!("{}{key}", super::BROWSER_PAGE_WORDS_PREFIX), &json!({ "text": "x" })).unwrap();
                }
            }
            state.store.kv_set(one, "browser.pageWordsKeeping", &json!(true)).unwrap();
            state.store.kv_set("app:dev.mini.notes:local:ws_1", "browser.pageWords.p.a0", &json!(1)).unwrap();
        };
        let left = |ns: &str| state.store.kv_list(ns, super::BROWSER_PAGE_WORDS_PREFIX).unwrap().len();
        fill();
        super::clear_history(&state, None, true, None).unwrap();
        super::clear_history(&state, None, false, Some("run_1")).unwrap();
        super::clear_history(&state, Some(1), false, None).unwrap();
        assert_eq!((left(one), left(two)), (3, 3));
        let mut rx = state.events.subscribe();
        super::clear_history(&state, None, false, None).unwrap();
        assert_eq!((left(one), left(two)), (0, 0));
        let seen = storage_changed(&mut rx);
        assert!(seen.iter().any(|e| e.get("prefix") == Some(&json!(super::BROWSER_PAGE_WORDS_PREFIX))), "{seen:?}");
        assert!(state.store.kv_get(one, "browser.pageWordsKeeping").unwrap().is_some(), "only the pages");
        assert_eq!(left("app:dev.mini.notes:local:ws_1"), 1, "another app's rows stay");

        fill();
        state.store.setting_set("retention.history.days", &json!(30)).unwrap();
        let now = mini_contract::now_ms();
        super::sweep(&state, now + 29 * super::DAY_MS).unwrap();
        assert_eq!(left(one), 3, "not yet");
        super::sweep(&state, now + 31 * super::DAY_MS).unwrap();
        assert_eq!((left(one), left(two)), (1, 1), "the list stays, for the Browser to tidy");
    }

    /// The swap is made against the list that was read: a list changed since (a visit the Browser saved meanwhile) is not
    /// overwritten. The rewrite reads it again and keeps the new visit.
    #[test]
    fn the_browser_history_rewrite_never_overwrites_a_list_it_did_not_read() {
        let (_dir, state) = host();
        let ns = "app:dev.mini.browser:local:ws_1";
        let old = json!([{ "url": "https://a.example", "by": "agent" }]);
        state.store.kv_set(ns, super::BROWSER_HISTORY_KEY, &old).unwrap();
        let agent = |e: &serde_json::Value| e["by"] == "agent";
        // The first read returns `old`, then the Browser saves a visit before the host writes; later reads see that save.
        let mut reads = 0;
        let read = || {
            reads += 1;
            if reads == 1 {
                let now = json!([{ "url": "https://a.example", "by": "agent" }, { "url": "https://new.example", "by": "person" }]);
                state.store.kv_set(ns, super::BROWSER_HISTORY_KEY, &now).unwrap();
                return Ok(Some(old.clone()));
            }
            state.store.kv_get(ns, super::BROWSER_HISTORY_KEY)
        };
        assert_eq!(super::rewrite_browser_list(&state, ns, super::BROWSER_HISTORY_KEY, agent, read).unwrap(), 1, "counted once, from the pass that landed");
        assert_eq!(reads, 2, "the stale read was dropped and the list read again");
        assert_eq!(
            state.store.kv_get(ns, super::BROWSER_HISTORY_KEY).unwrap().unwrap(),
            json!([{ "url": "https://new.example", "by": "person" }]),
            "the visit saved meanwhile survives"
        );
    }

    /// Deleting one profile's visits also drops the name of a run whose only visits were in that profile.
    #[test]
    fn deleting_a_profile_forgets_runs_left_without_a_visit() {
        let (_dir, state) = host();
        let visit = |id: &str, run: &str, profile: Option<&str>| mini_store::HistoryEntry {
            id: id.into(),
            url: format!("https://{id}.example"),
            title: id.into(),
            visited_at: 10,
            actor: mini_store::HistoryActor { kind: "agent".into(), run: Some(run.into()), app: None, profile: profile.map(String::from) },
            workspace: None,
        };
        state.store.history_insert(&visit("v1", "run_p", Some("project-k"))).unwrap();
        state.store.history_insert(&visit("v2", "run_other", None)).unwrap();
        super::remember_run_name(&state, "run_p", "Project run");
        super::remember_run_name(&state, "run_other", "Other run");
        assert_eq!(super::delete_history_profile(&state, "project-k").unwrap(), 1);
        assert_eq!(super::run_name(&state, "run_p"), None, "its only visit went");
        assert_eq!(super::run_name(&state, "run_other").as_deref(), Some("Other run"));
        assert_eq!(super::delete_history_visit(&state, "v2").unwrap(), 1);
    }
}
