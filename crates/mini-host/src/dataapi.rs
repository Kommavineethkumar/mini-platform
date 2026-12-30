//! HTTP for data protection (HOST_API.md "Data protection"): status, setup and unlock, the recovery key,
//! passphrase, retention, host-owned browsing history, Delete Browsing Data and the export of a person's own
//! data. Merged into the host router like `service::router`.

use crate::auth::Caller;
use crate::error::{err, forbidden, ApiError, ApiResult};
use crate::retention;
use crate::state::S;
use axum::extract::{Query, State};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use mini_contract::{new_id, now_ms, Actor, Decision, ErrorCode, Event, MiniError, RequestKind, RequestStatus, Risk};
use mini_store::{HistoryActor, HistoryEntry, HistoryQuery, TokenKind};
use serde_json::{json, Value};
use std::collections::HashMap;

type Q = Query<HashMap<String, String>>;
const BROWSER_APP: &str = "dev.mini.browser";

pub fn router(state: S) -> Router {
    Router::new()
        .route("/api/v1/data-protection/status", get(status))
        .route("/api/v1/data-protection/setup", post(setup))
        .route("/api/v1/data-protection/unlock", post(unlock))
        .route("/api/v1/data-protection/recovery-key", get(recovery_key))
        .route("/api/v1/data-protection/recovery-key/acknowledge", post(acknowledge))
        .route("/api/v1/data-protection/recovery-key/regenerate", post(regenerate))
        .route("/api/v1/data-protection/passphrase", put(set_passphrase).delete(remove_passphrase))
        .route("/api/v1/data-protection/lock", post(lock_now))
        .route("/api/v1/data-protection/auto-lock", put(auto_lock_put))
        .route("/api/v1/data-protection/touch-id", put(touch_id_put))
        .route("/api/v1/data-protection/migrate", post(migrate_now))
        .route("/api/v1/data-protection/erase", post(erase))
        .route("/api/v1/data-protection/sealed", get(sealed_list))
        .route("/api/v1/data-protection/retention", get(retention_get).put(retention_put))
        .route("/api/v1/data-protection/retention/answer", post(retention_answer))
        .route("/api/v1/data-protection/retention/sweep", post(retention_sweep))
        .route("/api/v1/history", get(history_list).post(history_record).delete(history_delete))
        .route("/api/v1/data/clear-browsing", post(clear_browsing))
        .route("/api/v1/data/export", post(export))
        .with_state(state)
}

async fn dp_blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, MiniError> + Send + 'static,
) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|e| err(ErrorCode::Internal, e.to_string()))?
        .map_err(ApiError)
}

async fn status(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let st = s.clone();
    Ok(Json(dp_blocking(move || Ok(st.protection.status(&st.store))).await?))
}

fn passphrase_of(b: &Value) -> Result<String, ApiError> {
    b["passphrase"].as_str().map(String::from).ok_or_else(|| err(ErrorCode::InvalidInput, "Choose a passphrase."))
}

/// After a key becomes available: sealing of legacy data, the daily sweep.
async fn after_unlock(s: &S) {
    // An update that was moving an app's data when Mini stopped is undone before anything is told that the data can be read.
    let st = s.clone();
    let recovered = tokio::task::spawn_blocking(move || crate::apps::migrate::recover_after_unlock(&st)).await.unwrap_or_default();
    if !recovered.is_empty() {
        tracing::warn!(apps = ?recovered, "put back the data of updates that were moving it when Mini stopped");
    }
    s.emit(Event::new("dataProtection.changed", json!({ "state": "ready" })));
    // The vault follows the keyring: looking at it now migrates a version 1 vault and leaves no old key behind.
    if let Some(v) = &s.vault {
        let v = v.clone();
        tokio::task::spawn_blocking(move || {
            let _ = v.status();
        });
    }
    crate::spawn_migration(s.clone());
    crate::agent_autoreg::after_unlock(s);
}

async fn setup(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let pass = passphrase_of(&b)?;
    let st = s.clone();
    dp_blocking(move || st.protection.setup(&st.store, &pass)).await?;
    after_unlock(&s).await;
    Ok(Json(s.protection.status(&s.store)))
}

async fn unlock(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let st = s.clone();
    let out: Value = if b["touchId"].as_bool() == Some(true) {
        // Touch ID stands in for the passphrase only where the key is already in the OS keychain and the person locked Mini
        // on purpose; the prompt is shown here, so a page cannot skip it.
        dp_blocking(move || {
            if !st.protection.locked_by_user_with_os_slot() {
                return Err(MiniError::new(ErrorCode::Conflict, format!("{} can open Mini only after you locked it and while this computer keeps its key.", crate::biometric::name_first())).with_detail(json!({ "reason": "touch_id_unavailable" })));
            }
            let gate = crate::biometric::installed();
            crate::biometric::require_with(gate.as_deref(), crate::biometric::enabled(&st.store), "unlock your data")?;
            st.protection.retry_os(&st.store).map(|_| json!({}))
        })
        .await?
    } else if b["retryOs"].as_bool() == Some(true) {
        dp_blocking(move || st.protection.retry_os(&st.store).map(|_| json!({}))).await?
    } else if let Some(k) = b["recoveryKey"].as_str().map(String::from) {
        match dp_blocking({
            let st = st.clone();
            let k = k.clone();
            move || st.protection.unlock_recovery(&st.store, &k)
        })
        .await
        {
            Ok(v) => v,
            Err(e) => {
                // A typo gets a "did you mean" the person confirms; it never unlocks by itself.
                let mut e = e;
                if let Some(fix) = mini_seal::recovery::suggest_fix(&k) {
                    e.0 = e.0.with_detail(json!({ "reason": "wrong_recovery_key", "suggestion": fix.to_string() }));
                }
                return Err(e);
            }
        }
    } else {
        let pass = passphrase_of(&b)?;
        dp_blocking(move || st.protection.unlock_passphrase(&st.store, &pass).map(|_| json!({}))).await?
    };
    after_unlock(&s).await;
    let mut st = s.protection.status(&s.store);
    st["result"] = out;
    Ok(Json(st))
}

async fn recovery_key(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let st = s.clone();
    let doc = dp_blocking(move || st.protection.recovery_for_display()).await?;
    Ok(Json(match doc {
        Some(d) => json!({ "pending": true, "recovery": d }),
        None => json!({ "pending": false }),
    }))
}

async fn acknowledge(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let st = s.clone();
    dp_blocking(move || st.protection.acknowledge()).await?;
    s.log(&Actor::User, None, "dataProtection.recovery_saved", None, "Recovery key saved", "ok", json!({}), None, None);
    crate::spawn_migration(s.clone());
    Ok(Json(s.protection.status(&s.store)))
}

async fn regenerate(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let rotate = b["rotate"].as_bool().unwrap_or(true);
    let st = s.clone();
    let doc = dp_blocking(move || st.protection.regenerate(&st.store, rotate)).await?;
    s.log(&Actor::User, None, "dataProtection.recovery_regenerated", None, "Recovery key regenerated", "ok", json!({ "rotated": rotate }), None, None);
    if rotate {
        crate::spawn_migration(s.clone());
    }
    Ok(Json(json!({ "recovery": doc })))
}

async fn set_passphrase(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let pass = passphrase_of(&b)?;
    let st = s.clone();
    dp_blocking(move || st.protection.set_passphrase(&pass)).await?;
    s.log(&Actor::User, None, "dataProtection.passphrase_set", None, "Passphrase added", "ok", json!({}), None, None);
    Ok(Json(s.protection.status(&s.store)))
}

async fn remove_passphrase(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let st = s.clone();
    dp_blocking(move || st.protection.remove_passphrase()).await?;
    s.log(&Actor::User, None, "dataProtection.passphrase_removed", None, "Passphrase removed", "ok", json!({}), None, None);
    Ok(Json(s.protection.status(&s.store)))
}

/// Lock now: the Lock button, auto-lock on idle or sleep. The sealed stores and the vault answer `sealed_locked`
/// until the passphrase or the recovery key is entered. Shell only.
async fn lock_now(State(s): State<S>, c: Caller, body: Option<Json<Value>>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let why = body.and_then(|b| b.0["reason"].as_str().map(String::from)).filter(|r| matches!(r.as_str(), "manual" | "idle" | "sleep")).unwrap_or_else(|| "manual".into());
    let st = s.clone();
    dp_blocking(move || st.protection.lock_now(&st.store)).await?;
    s.log(&Actor::User, None, "dataProtection.locked", None, "Mini locked", "ok", json!({ "reason": why }), None, None);
    s.emit(Event::new("dataProtection.changed", json!({ "state": "locked", "reason": "user_locked" })));
    Ok(Json(s.protection.status(&s.store)))
}

/// `{idleMinutes: 0..1440 (0 = off), onSleep: bool}`.
async fn auto_lock_put(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    if let Some(v) = b.get("idleMinutes") {
        let n = v.as_i64().filter(|n| (0..=1440).contains(n)).ok_or_else(|| err(ErrorCode::InvalidInput, "idleMinutes is a number of minutes from 0 (off) to 1440."))?;
        s.store.setting_set("privacy.autoLock.idleMinutes", &json!(n))?;
    }
    if let Some(v) = b.get("onSleep") {
        let on = v.as_bool().ok_or_else(|| err(ErrorCode::InvalidInput, "onSleep is true or false."))?;
        s.store.setting_set("privacy.autoLock.onSleep", &json!(on))?;
    }
    s.emit(Event::new("dataProtection.changed", json!({ "autoLock": true })));
    Ok(Json(s.protection.status(&s.store)))
}

/// `{enabled: bool}`: turn the Touch ID confirmation on or off. Either way the owner proves who they are first, so a page
/// cannot switch a protection off (or claim it works) by itself. Needs a computer that can ask.
async fn touch_id_put(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let on = b["enabled"].as_bool().ok_or_else(|| err(ErrorCode::InvalidInput, "enabled is true or false."))?;
    let st = s.clone();
    dp_blocking(move || {
        let was = crate::biometric::enabled(&st.store);
        if on != was {
            let gate = crate::biometric::installed();
            // `require_with(.., true, ..)`: the setting is not on yet when turning it on, and turning it off must ask too.
            match crate::biometric::require_with(gate.as_deref(), true, &format!("{} asking for {}", if on { "start" } else { "stop" }, crate::biometric::NAME)) {
                Ok(()) => {}
                // Turning it off when this computer cannot ask any more (restored settings, no fingerprints left):
                // there is nothing left to protect, and the person must not be stuck with a setting they cannot clear.
                Err(e) if !on && e.detail.as_ref().and_then(|d| d["reason"].as_str()) == Some("touch_id_unavailable") => {}
                Err(e) => return Err(e),
            }
            st.store.setting_set(crate::biometric::SETTING, &json!(on))?;
        }
        Ok(json!({}))
    })
    .await?;
    s.log(&Actor::User, None, "dataProtection.touchId", None, format!("Asking for {} turned {}", crate::biometric::NAME, if on { "on" } else { "off" }), "ok", json!({ "enabled": on }), None, None);
    s.emit(Event::new("dataProtection.changed", json!({ "touchId": on })));
    Ok(Json(s.protection.status(&s.store)))
}

async fn migrate_now(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    crate::spawn_migration(s.clone());
    Ok(Json(s.protection.status(&s.store)))
}

async fn erase(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    if b["confirm"].as_str() != Some("erase") {
        return Err(err(ErrorCode::InvalidInput, "Send {\"confirm\": \"erase\"} to erase sealed data."));
    }
    let st = s.clone();
    dp_blocking(move || st.protection.erase(&st.store)).await?;
    s.log(&Actor::User, None, "dataProtection.erased", None, "Sealed data erased", "ok", json!({}), None, None);
    Ok(Json(s.protection.status(&s.store)))
}

/// "What is sealed": the classes, where they live and what stays visible.
pub fn sealed_description() -> Value {
    json!({
        "sealed": [
            { "id": "chats", "label": "Chats, agent runs and recipes", "where": "app storage (Agent)" },
            { "id": "memory", "label": "Agent memory", "where": "app storage (Agent)" },
            { "id": "terminal", "label": "Terminal snapshots and saved scrollback", "where": "app storage (Terminal)" },
            { "id": "voice", "label": "Voice transcripts", "where": "app storage (Voice)" },
            { "id": "apps", "label": "Notes, tasks and everything else your apps keep", "where": "app storage" },
            { "id": "history", "label": "Browsing history (address, title)", "where": "browsing history" },
            { "id": "activity", "label": "Activity and request details (text, inputs)", "where": "activity log, requests" }
        ],
        "visible": [
            "Settings, installed apps, permissions, rules and layouts",
            "Names of stored items (keys), their sizes and times, who did what and when (actor, kind, result)",
            "Files you save, the pictures and PDFs in notes among them",
            "Website data kept by the web engine (cookies, cache): clear it in the Browser"
        ],
        "notProtected": ["Malware running as you while Mini is unlocked", "Swap, hibernation and crash files: use disk encryption"]
    })
}

async fn sealed_list(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    let mut d = sealed_description();
    d["counts"] = json!({ "history": s.store.history_count()? });
    Ok(Json(d))
}

// ---------------------------------------------------------------- retention

fn retention_view(s: &S) -> Value {
    let now = now_ms();
    json!({
        "classes": retention::effective(s),
        "preview": retention::preview(s, now),
        "lastSweep": retention::last_sweep(s),
    })
}

async fn retention_get(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_sc()?;
    Ok(Json(retention_view(&s)))
}

async fn retention_put(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let obj = b.as_object().ok_or_else(|| err(ErrorCode::InvalidInput, "Send an object such as {\"transcripts\": 30}."))?;
    // Every class is checked before any is saved, so a body with one bad value changes nothing.
    let mut chosen = Vec::with_capacity(obj.len());
    for (class, v) in obj {
        if !retention::CLASSES.iter().any(|(c, _)| c == class) {
            return Err(err(ErrorCode::InvalidInput, format!("Unknown class {class}. Use transcripts, audit or history.")));
        }
        let days = v.as_i64().filter(|d| (0..=3650).contains(d)).ok_or_else(|| err(ErrorCode::InvalidInput, format!("{class}: use a number of days from 0 (keep until deleted) to 3650.")))?;
        chosen.push((format!("retention.{class}.days"), days));
    }
    for (key, days) in &chosen {
        s.store.setting_set(key, &json!(days))?;
    }
    s.emit(Event::new("settings.changed", json!({ "keys": chosen.iter().map(|(k, _)| k).collect::<Vec<_>>() })));
    sweep_after_change(&s).await;
    Ok(Json(retention_view(&s)))
}

async fn retention_answer(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let choice = b["choice"].as_str().filter(|c| matches!(*c, "keep" | "delete")).ok_or_else(|| err(ErrorCode::InvalidInput, "choice must be keep or delete."))?;
    retention::answer_preview(&s, choice, now_ms())?;
    if choice == "delete" {
        sweep_after_change(&s).await;
    }
    Ok(Json(retention_view(&s)))
}

/// Sweep right after a retention change. The change is saved either way, so a failed sweep does not fail the request: it is
/// logged, and the failed classes are tried again at the next daily sweep.
async fn sweep_after_change(s: &S) {
    let st = s.clone();
    if let Err(e) = dp_blocking(move || retention::sweep(&st, now_ms())).await {
        tracing::warn!(error = %e.0.message, "retention sweep failed");
    }
}

async fn retention_sweep(State(s): State<S>, c: Caller, body: Option<Json<Value>>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    // `now` is accepted so a test can move the clock; the shell never sends it.
    let now = body.and_then(|b| b.0["now"].as_i64()).unwrap_or_else(now_ms);
    let st = s.clone();
    let r = dp_blocking(move || retention::sweep(&st, now)).await?;
    Ok(Json(json!({ "report": r, "retention": retention_view(&s) })))
}

// ---------------------------------------------------------------- history

fn history_caller(c: &Caller) -> Result<(), ApiError> {
    if c.is_shell() || c.app_id.as_deref() == Some(BROWSER_APP) || matches!(c.actor, Actor::Agent { .. }) {
        Ok(())
    } else {
        Err(forbidden("History content is not available to this caller. Use the Browser's history action, which asks first."))
    }
}

/// `profile` of a visit or a query: absent, `null` or `personal` is the personal profile; else `project-<key>`.
fn history_profile(v: Option<&Value>) -> Result<Option<String>, ApiError> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s == "personal" => Ok(None),
        Some(Value::String(s)) => match crate::engines::Store::parse(s) {
            Ok(store @ crate::engines::Store::Project(_)) => Ok(Some(store.as_str().to_string())),
            _ => Err(err(ErrorCode::InvalidInput, "profile must be personal or project-<key>.")),
        },
        Some(_) => Err(err(ErrorCode::InvalidInput, "profile must be personal or project-<key>.")),
    }
}

/// The workspace a visit was made in, as the Browser says it: the id its storage goes by. Absent or `null` is not said.
fn history_workspace(v: Option<&Value>) -> Result<Option<String>, ApiError> {
    match v {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if !s.is_empty() && s.len() <= 200 && !s.chars().any(char::is_control) => Ok(Some(s.clone())),
        Some(_) => Err(err(ErrorCode::InvalidInput, "workspace must be a workspace id.")),
    }
}

/// Which workspace a visit was in is for the person's own History page: the shell and the Browser, never an agent.
fn sees_history_workspace(c: &Caller) -> bool {
    (c.is_shell() || c.app_id.as_deref() == Some(BROWSER_APP)) && !matches!(c.actor, Actor::Agent { .. })
}

async fn history_record(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    history_caller(&c)?;
    if b["private"].as_bool() == Some(true) || b["actor"]["kind"] == "private" {
        // Never recorded (D7).
        return Ok(Json(json!({ "recorded": false, "reason": "private" })));
    }
    let url = b["url"].as_str().filter(|u| u.starts_with("http://") || u.starts_with("https://")).ok_or_else(|| err(ErrorCode::InvalidInput, "url must be a web address."))?;
    // Who: the agent's own token marks its visits; the Browser app (first party) may state it; anyone else is a person.
    let actor = match &c.actor {
        Actor::Agent { run_id, app_id } => HistoryActor { kind: "agent".into(), run: Some(run_id.clone()), app: Some(app_id.clone()), profile: None },
        _ if (c.is_shell() || c.app_id.as_deref() == Some(BROWSER_APP)) && b["actor"]["kind"] == "agent" => {
            HistoryActor { kind: "agent".into(), run: b["actor"]["run"].as_str().map(String::from), app: b["actor"]["app"].as_str().map(String::from), profile: None }
        }
        // A person's visit in a project profile says so (`profile: "project-<key>"`); agent visits are the agent store's.
        _ => HistoryActor { kind: "person".into(), run: None, app: None, profile: history_profile(b.get("profile"))? },
    };
    // Only the Browser and the shell know where a visit was. What an agent says of it is not kept.
    let workspace = if sees_history_workspace(&c) { history_workspace(b.get("workspace"))? } else { None };
    let run_name = match (actor.kind == "agent", actor.run.clone(), b["actor"]["runName"].as_str().or(b["runName"].as_str())) {
        (true, Some(run), Some(name)) => Some((run, name.to_string())),
        _ => None,
    };
    // The store writes run on the blocking pool; the refusals above and this one (cached setting) queue nothing to record.
    if actor.kind == "agent" && s.setting_cached("browser.history.agent")?.and_then(|v| v.as_str().map(String::from)).as_deref() == Some("off") {
        if let Some((run, name)) = run_name {
            let st = s.clone();
            dp_blocking(move || {
                retention::remember_run_name(&st, &run, &name);
                Ok(())
            })
            .await?;
        }
        return Ok(Json(json!({ "recorded": false, "reason": "agent_history_off" })));
    }
    let e = HistoryEntry {
        id: new_id("hist"),
        url: url.into(),
        title: b["title"].as_str().unwrap_or("").chars().take(300).collect(),
        visited_at: b["visitedAt"].as_i64().unwrap_or_else(now_ms),
        actor,
        workspace,
    };
    let st = s.clone();
    // Awaited: the row exists before the reply.
    let e = dp_blocking(move || {
        if let Some((run, name)) = run_name {
            retention::remember_run_name(&st, &run, &name);
        }
        st.store.history_insert(&e).map(|()| e)
    })
    .await?;
    Ok(Json(json!({ "recorded": true, "entry": e })))
}

async fn history_list(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    history_caller(&c)?;
    if !s.store.protection().is_ready() {
        // An empty list would be a lie while the key is missing.
        return Err(ApiError(mini_store::protect::locked_error(&s.store.protection().lock_reason().unwrap_or_default())));
    }
    let hq = HistoryQuery {
        q: q.get("q").cloned(),
        actor_kind: q.get("actor").cloned().filter(|a| matches!(a.as_str(), "person" | "agent")),
        run: q.get("run").cloned(),
        profile: match q.get("profile") {
            Some(p) if p == "personal" => Some(p.clone()),
            Some(p) => history_profile(Some(&json!(p)))?,
            None => None,
        },
        since: q.get("since").and_then(|v| v.parse().ok()),
        before: q.get("before").and_then(|v| v.parse().ok()),
        limit: q.get("limit").and_then(|v| v.parse().ok()).unwrap_or(50),
    };
    let places = sees_history_workspace(&c);
    // The keyset query decrypts every row and each new run name is a kv read: SQLite plus
    // crypto, so it runs on the blocking pool rather than stalling the async worker (W10 #3).
    let out = dp_blocking(move || {
        let entries = s.store.history_query(&hq)?;
        // Agent visits carry the run's name (`actor.runName`) when the Browser told the host one.
        let mut names: HashMap<String, Option<String>> = HashMap::new();
        let mut out = Vec::with_capacity(entries.len());
        for mut e in entries {
            if !places {
                e.workspace = None;
            }
            let run = e.actor.run.clone();
            let mut v = serde_json::to_value(&e).map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))?;
            if let Some(run) = run {
                let name = names.entry(run.clone()).or_insert_with(|| retention::run_name(&s, &run)).clone();
                if let Some(n) = name {
                    v["actor"]["runName"] = json!(n);
                }
            }
            out.push(v);
        }
        Ok(out)
    })
    .await?;
    Ok(Json(json!({ "entries": out })))
}

async fn history_delete(State(s): State<S>, c: Caller, Query(q): Q) -> ApiResult<Json<Value>> {
    history_caller(&c)?;
    crate::api::off_worker(move || {
        // One workspace's visits, from `since` on when it is given. An older Mini has no such delete and refuses it, so the Browser can
        // never delete more than it said.
        if let Some(ws) = q.get("workspace") {
            if !sees_history_workspace(&c) {
                return Err(forbidden("Only the shell and the Browser can delete a workspace's history."));
            }
            let ws = history_workspace(Some(&json!(ws)))?.ok_or_else(|| err(ErrorCode::InvalidInput, "workspace must be a workspace id."))?;
            let since = q.get("since").map(|v| v.parse::<i64>()).transpose().map_err(|_| err(ErrorCode::InvalidInput, "since must be a time in milliseconds."))?;
            return Ok(Json(retention::clear_history_workspace(&s, &ws, since)?));
        }
        let n = if let Some(id) = q.get("id") {
            retention::delete_history_visit(&s, id)?
        } else if let Some(p) = q.get("profile") {
            // Clearing one project profile's history (the personal one goes with Delete Browsing Data).
            let p = history_profile(Some(&json!(p)))?.ok_or_else(|| err(ErrorCode::InvalidInput, "profile must be a project profile."))?;
            retention::delete_history_profile(&s, &p)?
        } else if let Some(run) = q.get("run") {
            return Ok(Json(retention::clear_history(&s, None, false, Some(run))?));
        } else if q.get("actor").map(String::as_str) == Some("agent") {
            return Ok(Json(retention::clear_history(&s, None, true, None)?));
        } else {
            return Err(err(ErrorCode::InvalidInput, "Say what to delete: id, run, profile, workspace or actor=agent. To clear everything use Delete Browsing Data."));
        };
        Ok(Json(json!({ "cleared": n })))
    })
    .await
}

async fn clear_browsing(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<Json<Value>> {
    if !(c.is_shell() || c.app_id.as_deref() == Some(BROWSER_APP)) {
        return Err(forbidden("Only the shell and the Browser can delete browsing data."));
    }
    crate::api::off_worker(move || {
        let since = b["since"].as_i64();
        let agent_only = b["agentOnly"].as_bool().unwrap_or(false);
        let run = b["run"].as_str();
        // Agent storage (what agents saved for web sites) is not browsing history, so it goes only when asked for by name, and
        // only with a clear of everything: a range, the agent's visits or one run would otherwise leave an answer that is half true.
        let agent_storage = b["agentStorage"].as_bool().unwrap_or(false);
        if agent_storage && (since.is_some() || agent_only || run.is_some()) {
            return Err(err(ErrorCode::InvalidInput, "agentStorage can only be deleted together with all browsing data, not with since, agentOnly or run."));
        }
        // A Browser that is updating answers first, before anything is deleted, so the person can simply try again.
        if agent_storage {
            retention::ensure_browser_data_writable(&s)?;
        }
        // History goes first: if it fails nothing else has been deleted. Agent storage goes second and, because of the check above,
        // can only fail if the Browser began updating in the few moments between the two; the error then says so.
        let mut r = retention::clear_history(&s, since, agent_only, run)?;
        if agent_storage {
            let sites = retention::clear_agent_storage(&s)
                .map_err(|e| MiniError { message: format!("Your history was deleted, but agent storage was not: {}", e.message), ..e })?;
            r["agentStorage"] = json!(sites);
        }
        Ok(Json(r))
    })
    .await
}

// ---------------------------------------------------------------- export

/// What a release gate decided.
pub(crate) enum Gate {
    /// Go ahead; `Some(via)` when the CLI or an external agent asked and the person allowed it.
    Pass(Option<&'static str>),
    /// An approval is pending (`waitMs` 0, or still undecided when the wait ended): answer with this.
    Pending(axum::response::Response),
}

/// The approval a non-shell caller needs before the host hands out, or takes in, the person's private data: the shell
/// passes at once, the CLI and external agents raise a High-risk request (`via` marks the channel) and wait for the shell
/// to decide, `privacy.release.<via>` = `deny` refuses, and apps cannot ask at all. `bind` is hashed into the request so an
/// allow-once covers exactly this operation. `allow_mcp` false refuses external agents (backups and restores).
#[allow(clippy::too_many_arguments)]
pub(crate) async fn release_gate(
    s: &S,
    c: &Caller,
    b: &Value,
    action: &str,
    summary: &str,
    action_title: &str,
    bind: Value,
    allow_mcp: bool,
) -> Result<Gate, ApiError> {
    use axum::response::IntoResponse;
    let via = match c.kind {
        TokenKind::Shell => None,
        TokenKind::Cli if c.is_user() => Some("cli"),
        // `mini call --as-agent` speaks for an external agent, so it gets what one would get.
        TokenKind::Cli | TokenKind::External if allow_mcp => Some("mcp"),
        TokenKind::Cli | TokenKind::External => return Err(forbidden("External agents cannot do this. Use the Mini window or the command line.")),
        _ => return Err(forbidden("Apps cannot do this with the person's data.")),
    };
    if let Some(v) = via {
        if crate::release::mode(s, v) == "deny" {
            return Err(ApiError(MiniError::new(ErrorCode::DeniedByRule, "Mini does not hand your private content to this channel (Settings › Privacy and security › Privacy and data).").with_detail(json!({ "via": v }))));
        }
        let wait = b["waitMs"].as_u64().unwrap_or(10 * 60 * 1000);
        let hash = crate::dispatch::input_hash(&bind);
        let allowed = crate::dispatch::has_allowance(s, &c.actor, action, None, Some(&hash))?;
        if !allowed {
            let mut nr = crate::dispatch::new_request(RequestKind::Action, &c.actor, None, Some(action), None, summary.to_string(), json!({ "actionTitle": action_title, "appName": "Mini", "input": bind, "where": null }), Risk::High, None);
            crate::release::mark_request(&mut nr, v, true);
            let req = crate::dispatch::create_request_bound(s, nr, Some(&hash))?;
            if wait == 0 {
                return Ok(Gate::Pending((axum::http::StatusCode::ACCEPTED, Json(json!({ "status": "pending", "request": req.id }))).into_response()));
            }
            let d = crate::dispatch::wait_request(s, &req.id, wait).await?;
            match d.status {
                RequestStatus::Allowed if d.decision != Some(Decision::Deny) => crate::dispatch::use_decided(s, &d)?,
                RequestStatus::Pending => return Ok(Gate::Pending((axum::http::StatusCode::ACCEPTED, Json(json!({ "status": "pending", "request": d.id }))).into_response())),
                _ => return Err(err(ErrorCode::RequestDenied, "The request was not approved.")),
            }
        }
    }
    Ok(Gate::Pass(via))
}

/// The person's own data, unsealed through the host. The shell gets it at once (the person confirmed in the
/// UI); the CLI and external agents raise an approval request first and wait for the shell to decide.
async fn export(State(s): State<S>, c: Caller, Json(b): Json<Value>) -> ApiResult<axum::response::Response> {
    use axum::response::IntoResponse;
    let via = match release_gate(&s, &c, &b, "data.export", "Export all your Mini data (decrypted)", "Export my data", json!({ "export": b["include"] }), true).await? {
        Gate::Pending(r) => return Ok(r),
        Gate::Pass(v) => v,
    };
    let st = s.clone();
    // What an agent takes out does not say in which workspace a page was visited.
    let places = via != Some("mcp");
    let doc = dp_blocking(move || build_export(&st, places)).await?;
    s.log(&c.actor, None, "data.export", Some("data.export"), "Exported the person's data", "ok", json!({ "via": via }), None, None);
    Ok(Json(doc).into_response())
}

pub(crate) fn build_export(s: &S, places: bool) -> Result<Value, MiniError> {
    let mut kv: Vec<Value> = Vec::new();
    let unreadable = s.store.kv_dump_each(|ns, k, v, at| {
        if ns != mini_store::UNDO_NS && ns != crate::autobackup::NS {
            kv.push(json!({ "namespace": ns, "key": k, "value": v, "updatedAt": at }));
        }
        Ok(())
    })?;
    let activity = s.store.activity_query(&mini_store::ActivityQuery { limit: 1000, ..Default::default() })?;
    let requests = s.store.request_list(None, 1000)?;
    let mut history = s.store.history_query(&HistoryQuery { limit: 1000, ..Default::default() })?;
    if !places {
        history.iter_mut().for_each(|e| e.workspace = None);
    }
    Ok(json!({
        "format": "mini-export.v1",
        "exportedAt": now_ms(),
        "note": "Decrypted by Mini on request. Keep this file as private as the data in it.",
        "kv": kv, "unreadable": unreadable, "activity": activity, "requests": requests, "history": history,
    }))
}
