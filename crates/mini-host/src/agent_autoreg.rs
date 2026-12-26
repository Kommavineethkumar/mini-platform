//! Detected coding agents become model providers by themselves, and API keys in the environment become
//! providers read live from it.
//!
//! - A signed-in agent found by [`crate::agent_detect`] is registered through the ordinary ACP registration
//!   path (`core:acp`), turned on, and checked in the background to fill its models.
//! - Removing such a registration leaves a tombstone, so no rescan ever brings it back; restoring one is explicit.
//! - While the vault is locked nothing is registered and detected agents are reported as `locked`.
//! - An env key (`OPENAI_API_KEY`, ...) is never copied: the provider names the variable (`apiKeyEnv`), the
//!   key is read at call time, and the provider is gone as soon as the variable is unset. Only its model
//!   list is cached (`core:models/envModels`).
use crate::acp_registration::Registration;
use crate::agent_detect::{AgentStatus, DetectedAgent};
use crate::api::ACP_NS;
use crate::model_discovery::{EnvKey, ENV_KEYS};
use crate::state::S;
use mini_contract::{Event, MiniError, MiniResult};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::time::Duration;

/// Plain namespace: readable while the vault is locked, and it holds no secrets here.
const MODEL_NS: &str = "core:models";
/// Detected ids and command fingerprints of agent registrations the person removed.
const TOMBSTONES: &str = "detectedRemoved";
/// `{ VAR: { models, error?, at } }` for the env-key providers; never the key itself.
const ENV_MODELS: &str = "envModels";

/// One rescan at a time: two racing scans would both see an agent as new.
static RESCAN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

pub(crate) fn is_sealed_locked(error: &MiniError) -> bool {
    error.detail.as_ref().is_some_and(|detail| detail["reason"] == "sealed_locked")
}

// ------------------------------------------------------------------ startup

/// At startup: once the login shell's PATH is in (bounded wait), register what is signed in.
pub(crate) fn start(s: S) {
    tokio::spawn(async move {
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while crate::shell_env::snapshot().is_none() && tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        if let Err(error) = rescan(&s).await {
            tracing::warn!("agent auto-registration failed: {}", error.message);
        }
    });
}

/// After an unlock: agents found while locked can be registered now.
pub(crate) fn after_unlock(s: &S) {
    if s.detect_agents {
        start(s.clone());
    }
}

// ------------------------------------------------------------------ rescan

async fn detect() -> Vec<DetectedAgent> {
    tokio::task::spawn_blocking(crate::agent_detect::detect).await.unwrap_or_else(|error| {
        tracing::warn!("agent detection failed: {error}");
        Vec::new()
    })
}

/// Detect, register what is new, check it in the background, refresh env-key models. Returns [`view`].
pub(crate) async fn rescan(s: &S) -> MiniResult<Value> {
    let _one_at_a_time = RESCAN.lock().await;
    let agents = detect().await;
    let view = rescan_with(s, &agents)?;
    spawn_env_refresh(s);
    Ok(view)
}

/// [`rescan`] against a given detection result (tests pass fakes).
pub(crate) fn rescan_with(s: &S, agents: &[DetectedAgent]) -> MiniResult<Value> {
    match register_detected(s, agents) {
        Ok(added) => {
            if !added.is_empty() {
                s.emit(Event::new("models.changed", json!({ "detected": added })));
            }
            check_in_background(s, unchecked(s, agents)?);
        }
        Err(error) if is_sealed_locked(&error) => {}
        Err(error) => return Err(error),
    }
    view(s, agents)
}

/// Register every signed-in agent that is neither registered (by detected id or command) nor removed.
/// Returns the new registration ids. Idempotent.
pub(crate) fn register_detected(s: &S, agents: &[DetectedAgent]) -> MiniResult<Vec<String>> {
    let removed = tombstones(s)?;
    let registered = registered(s)?;
    let mut added = Vec::new();
    for agent in agents.iter().filter(|a| a.status == AgentStatus::SignedIn) {
        if is_removed(&removed, agent) || find(&registered, agent).is_some() {
            continue;
        }
        let id = registration_id(&agent.id);
        if insert(s, &id, agent)? {
            added.push(id);
        }
    }
    Ok(added)
}

fn insert(s: &S, id: &str, agent: &DetectedAgent) -> MiniResult<bool> {
    let registration = Registration {
        name: agent.name.clone(),
        command: agent.command.clone(),
        args: agent.args.clone(),
        profile: agent.profile.clone(),
        allow_turns: true,
    };
    if let Err(message) = registration.validate() {
        tracing::warn!(agent = %agent.id, "detected agent not registered: {message}");
        return Ok(false);
    }
    let mut row = serde_json::to_value(&registration).map_err(|e| MiniError::internal(e.to_string()))?;
    // Signed-in agents are on by default; the person can turn them off.
    row["allowTurns"] = json!(true);
    row["detectedId"] = json!(agent.id);
    // Deterministic id + insert-if-absent: a concurrent registration of the same agent is a no-op.
    s.store.kv_compare_exchange(ACP_NS, id, None, Some(&row))
}

/// Registrations of detected agents with neither a status nor a recorded failure (new, or interrupted).
fn unchecked(s: &S, agents: &[DetectedAgent]) -> MiniResult<Vec<String>> {
    let registered = registered(s)?;
    Ok(agents
        .iter()
        .filter_map(|agent| find(&registered, agent))
        .filter(|r| r.row["status"].is_null() && r.row["checkError"].is_null())
        .map(|r| r.id.clone())
        .collect())
}

fn check_in_background(s: &S, ids: Vec<String>) {
    for id in ids {
        let s = s.clone();
        tokio::spawn(async move {
            if let Err(error) = check_and_record(&s, &id, false).await {
                tracing::info!(registration = %id, "agent check failed: {}", error.message);
            }
        });
    }
}

/// Run `check()` and record the outcome on the registration: models and quota on success, the reason on
/// failure (the registration stays listed). Emits `models.changed` either way.
///
/// A `quiet` check is one nobody asked for. A recorded failure makes the agent unreachable and takes it
/// out of the usable model providers, so a quiet check that fails records nothing and emits nothing: it
/// can bring newer information, never worse. Its success is recorded like any other.
pub(crate) async fn check_and_record(s: &S, id: &str, quiet: bool) -> MiniResult<Value> {
    let row = s.store.kv_get(ACP_NS, id)?.ok_or_else(|| MiniError::not_found("No such ACP registration."))?;
    let registration: Registration =
        serde_json::from_value(row).map_err(|_| MiniError::internal("Invalid stored ACP registration."))?;
    let outcome = registration.check().await;
    let at = mini_contract::now_ms();
    let result = match outcome {
        Ok(status) => {
            let mut status = serde_json::to_value(&status).unwrap_or(Value::Null);
            status["checkedAt"] = json!(at);
            // Only a reading taken now is a history sample; a carried one was recorded when it was read.
            let fresh = has_windows(&status["usage"]);
            // `update_acp` may run this more than once, so each run merges into its own copy.
            let row = crate::api::update_acp(s, id, |row| {
                let mut merged = status.clone();
                keep_last_quota(row, &mut merged, u64::try_from(at).unwrap_or_default());
                row["status"] = merged;
                if let Some(row) = row.as_object_mut() {
                    row.remove("checkError");
                }
                if fresh {
                    crate::api::append_acp_usage(row, json!({"at": at, "kind": "quota", "windows": status["usage"]}));
                }
            })?;
            Ok(row["status"].clone())
        }
        Err(message) if quiet => return Err(MiniError::invalid(message)),
        Err(message) => {
            crate::api::update_acp(s, id, |row| row["checkError"] = json!({ "reason": message, "at": at }))?;
            Err(MiniError::invalid(message))
        }
    };
    s.emit(Event::new("models.changed", json!({ "provider": id })));
    result
}

/// How long a quota reading outlives checks that brought none. The shell hides a reading at the same age.
const QUOTA_KEEP_MS: u64 = 24 * 60 * 60 * 1000;

fn has_windows(usage: &Value) -> bool {
    usage.as_array().is_some_and(|windows| !windows.is_empty())
}

/// Carries the previous quota reading into a fresh status that has none, and stamps when the
/// reading was taken. `status.usageAt` (ms) is set whenever `status.usage` is a non-empty array.
///
/// A status whose `usage` is an empty array is left alone: the runtime answered and reported no
/// windows, so an account that has no quota any more does not show an old one. Only `null` (no
/// answer) takes the previous reading, and only for `QUOTA_KEEP_MS` after it was read.
fn keep_last_quota(previous: &Value, status: &mut Value, at: u64) {
    if has_windows(&status["usage"]) {
        status["usageAt"] = json!(at);
        return;
    }
    let last = &previous["status"];
    if !status["usage"].is_null() || !has_windows(&last["usage"]) {
        return;
    }
    // Rows written before `usageAt` existed read their quota at the check itself.
    let Some(taken) = last["usageAt"].as_u64().or_else(|| last["checkedAt"].as_u64()) else {
        return;
    };
    if at.saturating_sub(taken) <= QUOTA_KEEP_MS {
        status["usage"] = last["usage"].clone();
        status["usageAt"] = json!(taken);
    }
}

// ------------------------------------------------------------------ removal and restore

/// A registration is being deleted: remember it so a rescan never re-adds it. Manual registrations are
/// remembered by command too, so the detected twin of a removed manual one stays away as well.
pub(crate) fn remember_removal(s: &S, row: &Value) -> MiniResult<()> {
    let mut keys = Vec::new();
    if let Some(id) = row["detectedId"].as_str() {
        keys.push(id.to_owned());
    }
    keys.extend(row_fingerprint(row));
    update_tombstones(s, |set| set.extend(keys.iter().cloned()))
}

/// Forget the removal of a detected agent and register it again (if signed in).
pub(crate) async fn restore(s: &S, detected_id: &str) -> MiniResult<Value> {
    let _one_at_a_time = RESCAN.lock().await;
    let agents = detect().await;
    let agent = agents
        .iter()
        .find(|a| a.id == detected_id)
        .ok_or_else(|| MiniError::not_found("That agent is not on this computer any more."))?;
    restore_with(s, agent, &agents)
}

pub(crate) fn restore_with(s: &S, agent: &DetectedAgent, agents: &[DetectedAgent]) -> MiniResult<Value> {
    let forget = [agent.id.clone(), agent_fingerprint(agent)];
    update_tombstones(s, |set| forget.iter().for_each(|k| { set.remove(k); }))?;
    rescan_with(s, agents)
}

fn tombstones(s: &S) -> MiniResult<HashSet<String>> {
    Ok(s.store
        .kv_get(MODEL_NS, TOMBSTONES)?
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| v.as_str().map(str::to_owned))
        .collect())
}

fn update_tombstones(s: &S, mut change: impl FnMut(&mut HashSet<String>)) -> MiniResult<()> {
    for _ in 0..8 {
        let current = s.store.kv_get(MODEL_NS, TOMBSTONES)?;
        let mut set: HashSet<String> = current
            .as_ref()
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect())
            .unwrap_or_default();
        change(&mut set);
        let mut sorted: Vec<_> = set.into_iter().collect();
        sorted.sort();
        if s.store.kv_compare_exchange(MODEL_NS, TOMBSTONES, current.as_ref(), Some(&json!(sorted)))? {
            return Ok(());
        }
    }
    Err(MiniError::new(mini_contract::ErrorCode::Conflict, "The list of removed agents changed meanwhile. Try again."))
}

fn is_removed(removed: &HashSet<String>, agent: &DetectedAgent) -> bool {
    removed.contains(&agent.id) || removed.contains(&agent_fingerprint(agent))
}

// ------------------------------------------------------------------ matching

struct Registered {
    id: String,
    row: Value,
    fingerprint: Option<String>,
}

/// Every ACP registration. Fails with `sealed_locked` while the vault is locked.
fn registered(s: &S) -> MiniResult<Vec<Registered>> {
    // Checked up front: with no rows yet, nothing below would read a sealed value and notice.
    if let Some(reason) = s.store.protection().lock_reason() {
        return Err(mini_store::protect::locked_error(&reason));
    }
    let mut out = Vec::new();
    for id in s.store.kv_list(ACP_NS, "acp_")? {
        if let Some(row) = s.store.kv_get(ACP_NS, &id)? {
            out.push(Registered { fingerprint: row_fingerprint(&row), id, row });
        }
    }
    Ok(out)
}

fn find<'a>(registered: &'a [Registered], agent: &DetectedAgent) -> Option<&'a Registered> {
    let fingerprint = agent_fingerprint(agent);
    registered
        .iter()
        .find(|r| r.row["detectedId"] == agent.id.as_str())
        .or_else(|| registered.iter().find(|r| r.fingerprint.as_deref() == Some(fingerprint.as_str())))
}

/// Executable name (not path: `claude` and `/opt/homebrew/bin/claude` are the same agent), args, profile.
fn fingerprint(command: &str, args: &[String], profile: Option<&(String, String)>) -> String {
    let exe = std::path::Path::new(command).file_name().and_then(|n| n.to_str()).unwrap_or(command);
    format!("cmd:{}", json!([exe, args, profile]))
}

fn agent_fingerprint(agent: &DetectedAgent) -> String {
    fingerprint(&agent.command, &agent.args, agent.profile.as_ref())
}

fn row_fingerprint(row: &Value) -> Option<String> {
    let registration: Registration = serde_json::from_value(row.clone()).ok()?;
    Some(fingerprint(&registration.command, &registration.args, registration.profile.as_ref()))
}

fn registration_id(detected_id: &str) -> String {
    format!("acp_det_{}", &hex::encode(Sha256::digest(detected_id.as_bytes()))[..16])
}

// ------------------------------------------------------------------ view

/// What Settings shows under "Detected on this Mac".
///
/// `state`: `locked` (vault locked) · `removed` (tombstoned) · `needsSignIn` · `installed` (not usable as
/// detected) · `checking` (registered, no check yet) · `unreachable` (last check failed; `reason`) · `ready`.
pub(crate) fn view(s: &S, agents: &[DetectedAgent]) -> MiniResult<Value> {
    let removed = tombstones(s)?;
    let (registered, locked) = match registered(s) {
        Ok(registered) => (registered, false),
        Err(error) if is_sealed_locked(&error) => (Vec::new(), true),
        Err(error) => return Err(error),
    };
    let rows: Vec<Value> = agents
        .iter()
        .map(|agent| {
            let registration = find(&registered, agent);
            let failed = registration.and_then(|r| failure(&r.row));
            let state = if locked {
                "locked"
            } else if let Some(r) = registration {
                if failed.is_some() {
                    "unreachable"
                } else if r.row["status"].is_null() {
                    "checking"
                } else {
                    "ready"
                }
            } else if is_removed(&removed, agent) {
                "removed"
            } else {
                match agent.status {
                    AgentStatus::NeedsSignIn => "needsSignIn",
                    _ => "installed",
                }
            };
            json!({
                "id": agent.id, "name": agent.name, "agent": agent.agent, "detectedStatus": agent.status,
                "binaryPath": agent.binary_path, "state": state, "reason": failed,
                // What Settings needs to register a not-yet-signed-in agent so it can be signed in.
                "command": agent.command, "args": agent.args, "profile": agent.profile,
                "registration": registration.map(|r| crate::api::acp_public(&r.id, &r.row)),
            })
        })
        .collect();
    Ok(json!({ "locked": locked, "agents": rows, "envProviders": env_view(s)? }))
}

/// The last check failed after the last success.
fn failure(row: &Value) -> Option<String> {
    let error = &row["checkError"];
    let reason = error["reason"].as_str()?;
    let newer = error["at"].as_u64().unwrap_or(0) >= row["status"]["checkedAt"].as_u64().unwrap_or(0);
    newer.then(|| reason.to_owned())
}

// ------------------------------------------------------------------ env keys

/// Known key variables that are set now, one per provider family (`GEMINI_API_KEY` before `GOOGLE_API_KEY`).
fn live_env_keys() -> Vec<&'static EnvKey> {
    let mut seen = HashSet::new();
    ENV_KEYS
        .iter()
        .filter(|k| crate::shell_env::effective_env(k.var).is_some())
        .filter(|k| seen.insert(k.provider))
        .collect()
}

fn env_kind(key: &EnvKey) -> &'static str {
    if key.base_url.is_some() { "openai_compatible" } else { key.provider }
}

pub(crate) fn env_provider_id(key: &EnvKey) -> String {
    format!("env_{}", key.var.to_ascii_lowercase())
}

/// The person already added this provider themselves (Settings → Models); theirs wins.
fn covered_by_own(own: &Value, key: &EnvKey) -> bool {
    own.as_array().is_some_and(|rows| {
        rows.iter().any(|p| {
            p["kind"] == env_kind(key)
                && match key.base_url {
                    None => true,
                    Some(base) => p["baseUrl"].as_str().is_some_and(|b| b.trim_end_matches('/') == base),
                }
        })
    })
}

/// Model providers for the env keys set now (with known models), lent to `ModelCap` via
/// `local_model_providers`. The key is read at call time through [`env_secret`].
pub(crate) fn env_providers(s: &S) -> MiniResult<Vec<Value>> {
    let cache = s.store.kv_get(MODEL_NS, ENV_MODELS)?.unwrap_or(Value::Null);
    let own = s.store.kv_get(MODEL_NS, "providers")?.unwrap_or(Value::Null);
    Ok(live_env_keys()
        .into_iter()
        .filter(|key| !covered_by_own(&own, key))
        .filter_map(|key| {
            let models = cache[key.var]["models"].as_array().filter(|m| !m.is_empty())?;
            let mut row = json!({
                "id": env_provider_id(key), "name": format!("{} · {}", key.name, key.var), "kind": env_kind(key),
                "apiKeyEnv": key.var, "models": models,
            });
            if let Some(base) = key.base_url {
                row["baseUrl"] = json!(base);
            }
            Some(row)
        })
        .collect())
}

/// The host's own model providers for `ModelCap`, split into usable ones (`{id, name, kind, models, ...}`)
/// and ones the person turned on that cannot be used now (`{id, name, kind, reason}`): an agent registration
/// whose last check failed or that has no models yet, an env key whose catalog could not be fetched.
/// While the vault is locked agent registrations are skipped (unreadable) and env-key providers still count.
pub(crate) fn model_providers(s: &S) -> MiniResult<(Vec<Value>, Vec<Value>)> {
    let (mut usable, mut unusable) = (Vec::new(), Vec::new());
    let ids = s.store.kv_list(ACP_NS, "acp_")?;
    for id in &ids {
        let row = match s.store.kv_get(ACP_NS, id) {
            Ok(Some(row)) => row,
            Ok(None) => continue,
            Err(error) if is_sealed_locked(&error) => {
                usable.clear();
                unusable.clear();
                break;
            }
            Err(error) => return Err(error),
        };
        if row["allowTurns"] != true {
            continue;
        }
        let models = row["status"]["models"].as_array().filter(|m| !m.is_empty());
        let reason = match (failure(&row), models) {
            (Some(reason), _) => Some(reason),
            (None, None) if row["status"].is_null() => Some("Checking this agent…".to_owned()),
            (None, None) => Some("This agent reported no models.".to_owned()),
            (None, Some(_)) => None,
        };
        match (reason, models) {
            (None, Some(models)) => {
                usable.push(json!({ "id": id, "name": row["name"], "kind": "local_agent", "models": models }))
            }
            (reason, _) => {
                unusable.push(json!({ "id": id, "name": row["name"], "kind": "local_agent", "reason": reason }))
            }
        }
    }
    usable.extend(env_providers(s)?);
    let cache = s.store.kv_get(MODEL_NS, ENV_MODELS)?.unwrap_or(Value::Null);
    let own = s.store.kv_get(MODEL_NS, "providers")?.unwrap_or(Value::Null);
    for key in live_env_keys() {
        let entry = &cache[key.var];
        if covered_by_own(&own, key) || entry["models"].as_array().is_some_and(|m| !m.is_empty()) {
            continue;
        }
        let reason = entry["error"].as_str().unwrap_or("Fetching this provider's models…");
        unusable.push(json!({
            "id": env_provider_id(key), "name": format!("{} · {}", key.name, key.var), "kind": env_kind(key),
            "reason": reason,
        }));
    }
    Ok((usable, unusable))
}

fn env_view(s: &S) -> MiniResult<Vec<Value>> {
    let cache = s.store.kv_get(MODEL_NS, ENV_MODELS)?.unwrap_or(Value::Null);
    let own = s.store.kv_get(MODEL_NS, "providers")?.unwrap_or(Value::Null);
    Ok(live_env_keys()
        .into_iter()
        .map(|key| {
            let entry = &cache[key.var];
            json!({
                "id": env_provider_id(key), "envVar": key.var, "provider": key.provider, "name": key.name,
                "models": entry["models"].as_array().cloned().unwrap_or_default(),
                "reason": entry["error"], "coveredByOwn": covered_by_own(&own, key),
            })
        })
        .collect())
}

/// The live value of a known key variable. Unknown variables are refused: a provider row cannot read
/// arbitrary environment.
pub(crate) fn env_secret(var: &str) -> MiniResult<String> {
    if crate::model_discovery::env_key(var).is_none() {
        return Err(MiniError::invalid(format!("{var} is not a model API key variable.")));
    }
    crate::shell_env::effective_env(var)
        .ok_or_else(|| MiniError::invalid(format!("{var} is no longer set in your environment.")))
}

/// Refresh the cached model lists of the env-key providers (network, bounded), then `models.changed`.
fn spawn_env_refresh(s: &S) {
    let s = s.clone();
    tokio::spawn(async move {
        let mut cache = serde_json::Map::new();
        for key in live_env_keys() {
            let Some(secret) = crate::shell_env::effective_env(key.var) else { continue };
            let (kind, base) = (env_kind(key), key.base_url);
            let fetched =
                tokio::task::spawn_blocking(move || crate::model_discovery::fetch_models(kind, base, Some(&secret))).await;
            let at = mini_contract::now_ms();
            let entry = match fetched {
                Ok(Ok(models)) => json!({ "models": models, "at": at }),
                Ok(Err(reason)) => json!({ "models": [], "error": reason, "at": at }),
                Err(_) => continue,
            };
            cache.insert(key.var.to_owned(), entry);
        }
        match s.store.kv_set(MODEL_NS, ENV_MODELS, &Value::Object(cache)) {
            Ok(()) => s.emit(Event::new("models.changed", json!({ "env": true }))),
            Err(error) => tracing::warn!("env model cache not saved: {}", error.message),
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn host() -> (tempfile::TempDir, S) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        (dir, state)
    }

    fn agent(id: &str, status: AgentStatus, command: &str) -> DetectedAgent {
        DetectedAgent {
            id: id.into(),
            name: format!("Agent {id}"),
            agent: "claude",
            status,
            command: command.into(),
            args: vec![],
            profile: None,
            binary_path: command.into(),
        }
    }

    /// An absolute path that does not exist: `check()` fails fast with a reason.
    const MISSING: &str = "/nonexistent/mini-test-agent";

    fn agents_of(view: &Value) -> Vec<Value> {
        view["agents"].as_array().cloned().unwrap()
    }

    #[tokio::test]
    async fn rescan_registers_signed_in_agents_once() {
        let (_dir, s) = host();
        let found = [
            agent("claude", AgentStatus::SignedIn, MISSING),
            agent("codex", AgentStatus::NeedsSignIn, "/nonexistent/codex"),
        ];
        let added = register_detected(&s, &found).unwrap();
        assert_eq!(added.len(), 1, "only the signed-in agent");
        assert!(register_detected(&s, &found).unwrap().is_empty(), "a second scan adds nothing");
        assert_eq!(registered(&s).unwrap().len(), 1);
        let row = s.store.kv_get(ACP_NS, &added[0]).unwrap().unwrap();
        assert_eq!(row["allowTurns"], true, "signed-in agents start on");
        assert_eq!(row["detectedId"], "claude");

        let view = view(&s, &found).unwrap();
        let rows = agents_of(&view);
        assert_eq!(rows[0]["state"], "checking");
        assert_eq!(rows[0]["registration"]["id"], added[0].as_str());
        assert_eq!(rows[1]["state"], "needsSignIn");
        assert!(rows[1]["registration"].is_null(), "not signed in, so not registered");
        assert!(rows[1]["command"].as_str().is_some_and(|c| !c.is_empty()), "Settings can register it to sign in");
        assert!(rows[1]["args"].is_array());
    }

    #[tokio::test]
    async fn an_existing_manual_registration_is_not_duplicated() {
        let (_dir, s) = host();
        let manual = json!({ "name": "Mine", "command": "/usr/local/bin/claude", "args": [], "profile": null, "allowTurns": false });
        s.store.kv_set(ACP_NS, "acp_manual", &manual).unwrap();
        // Same executable by bare name: the same agent.
        assert!(register_detected(&s, &[agent("claude", AgentStatus::SignedIn, "claude")]).unwrap().is_empty());
    }

    #[tokio::test]
    async fn removed_agents_stay_removed_until_restored() {
        let (_dir, s) = host();
        let found = [agent("claude", AgentStatus::SignedIn, MISSING)];
        let id = register_detected(&s, &found).unwrap().remove(0);
        let row = s.store.kv_get(ACP_NS, &id).unwrap().unwrap();
        remember_removal(&s, &row).unwrap();
        s.store.kv_delete(ACP_NS, &id).unwrap();

        assert!(register_detected(&s, &found).unwrap().is_empty(), "never re-added");
        assert_eq!(agents_of(&view(&s, &found).unwrap())[0]["state"], "removed");

        let view = restore_with(&s, &found[0], &found).unwrap();
        assert_eq!(agents_of(&view)[0]["state"], "checking", "restored and registered again");
    }

    #[tokio::test]
    async fn a_failed_check_keeps_the_agent_listed_with_the_reason() {
        let (_dir, s) = host();
        let found = [agent("claude", AgentStatus::SignedIn, MISSING)];
        let id = register_detected(&s, &found).unwrap().remove(0);
        assert!(check_and_record(&s, &id, false).await.is_err());
        let row = agents_of(&view(&s, &found).unwrap()).remove(0);
        assert_eq!(row["state"], "unreachable");
        assert!(row["reason"].as_str().is_some_and(|r| !r.is_empty()));
        assert_eq!(row["registration"]["id"], id.as_str());
        assert!(unchecked(&s, &found).unwrap().is_empty(), "a failed check is not retried on every scan");
    }

    #[tokio::test]
    async fn an_unreachable_agent_is_an_unavailable_model_provider_with_its_reason() {
        let (_dir, s) = host();
        let found = [agent("claude", AgentStatus::SignedIn, MISSING)];
        let id = register_detected(&s, &found).unwrap().remove(0);
        let (usable, unusable) = model_providers(&s).unwrap();
        assert!(usable.iter().all(|p| p["id"] != id.as_str()), "no models yet: not selectable");
        assert_eq!(unusable[0]["reason"], "Checking this agent…");

        // Even with models from an earlier check, a newer failure makes it unusable.
        crate::api::update_acp(&s, &id, |row| {
            row["status"] = json!({ "models": ["sonnet"], "checkedAt": 1 });
        })
        .unwrap();
        assert_eq!(model_providers(&s).unwrap().0[0]["id"], id.as_str());
        assert!(check_and_record(&s, &id, false).await.is_err());
        let (usable, unusable) = model_providers(&s).unwrap();
        assert!(usable.iter().all(|p| p["id"] != id.as_str()));
        assert_eq!(unusable[0]["id"], id.as_str());
        assert_eq!(unusable[0]["name"], "Agent claude");
        assert!(unusable[0]["reason"].as_str().is_some_and(|r| !r.is_empty() && r != "Checking this agent…"));
    }

    #[tokio::test]
    async fn a_quiet_failed_check_records_nothing_and_keeps_the_agent_usable() {
        let (_dir, s) = host();
        let found = [agent("claude", AgentStatus::SignedIn, MISSING)];
        let id = register_detected(&s, &found).unwrap().remove(0);
        crate::api::update_acp(&s, &id, |row| {
            row["status"] = json!({ "models": ["sonnet"], "usage": windows(), "usageAt": 1, "checkedAt": 1 });
        })
        .unwrap();
        let before = s.store.kv_get(ACP_NS, &id).unwrap().unwrap();
        let mut events = s.events.subscribe();

        let error = check_and_record(&s, &id, true).await.unwrap_err();
        assert!(!error.message.is_empty(), "the caller still learns why");
        let row = s.store.kv_get(ACP_NS, &id).unwrap().unwrap();
        assert!(row["checkError"].is_null());
        assert_eq!(row, before, "nothing at all is written");
        assert!(events.try_recv().is_err(), "and nothing is announced");
        assert_eq!(model_providers(&s).unwrap().0[0]["id"], id.as_str());
        assert_eq!(agents_of(&view(&s, &found).unwrap())[0]["state"], "ready");

        // The same failure asked for by the person is recorded.
        assert!(check_and_record(&s, &id, false).await.is_err());
        assert!(!s.store.kv_get(ACP_NS, &id).unwrap().unwrap()["checkError"].is_null());
    }

    /// A stand-in `claude` that reports quota only while the file `<itself>.quota` exists.
    #[cfg(unix)]
    fn claude_with_switchable_quota(dir: &std::path::Path) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let script = r#"#!/bin/sh
while IFS= read -r frame; do
  case "$frame" in
    *'"subtype":"initialize"'*) printf '%s\n' '{"type":"control_response","response":{"subtype":"success","request_id":"initialize","response":{"models":[{"value":"sonnet"}]}}}' ;;
    *'"subtype":"get_usage"'*)
      if [ -e "$0.quota" ]; then
        printf '%s\n' '{"type":"control_response","response":{"subtype":"success","request_id":"get_usage","response":{"rate_limits":{"seven_day":{"utilization":38,"resets_at":1700600000}}}}}'
      else
        printf '%s\n' '{"type":"control_response","response":{"subtype":"error","request_id":"get_usage","error":"none"}}'
      fi ;;
  esac
done
"#;
        let path = dir.join("claude");
        std::fs::write(&path, script).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        std::fs::write(dir.join("claude.quota"), "").unwrap();
        path
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_check_without_a_quota_answer_keeps_the_stored_reading() {
        let (dir, s) = host();
        let claude = claude_with_switchable_quota(dir.path());
        let found = [agent("claude", AgentStatus::SignedIn, claude.to_str().unwrap())];
        let id = register_detected(&s, &found).unwrap().remove(0);
        let stored = || s.store.kv_get(ACP_NS, &id).unwrap().unwrap();

        let first = check_and_record(&s, &id, false).await.unwrap();
        assert_eq!(first["usage"][0]["label"], "Weekly");
        assert_eq!(first["usage"][0]["usedPercent"], 38.0);
        assert_eq!(first["usageAt"], first["checkedAt"], "read at this check");
        assert_eq!(first, stored()["status"], "the answer is what the list reads");
        assert_eq!(stored()["history"].as_array().unwrap().len(), 1);

        // The runtime stops answering the quota request. Models still come back, so the check succeeds.
        std::fs::remove_file(dir.path().join("claude.quota")).unwrap();
        tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        let second = check_and_record(&s, &id, true).await.unwrap();
        assert_eq!(second["usage"], first["usage"], "the last reading is kept");
        assert_eq!(second["usageAt"], first["usageAt"], "with the time it was read");
        assert!(second["checkedAt"].as_i64() > first["checkedAt"].as_i64());
        assert_eq!(second, stored()["status"]);
        assert_eq!(stored()["history"].as_array().unwrap().len(), 1, "a carried reading is not a new sample");
    }

    const HOUR_MS: u64 = 60 * 60 * 1000;
    /// When the checks below run.
    const NOW: u64 = 1_700_000_000_000;

    fn windows() -> Value {
        json!([{ "label": "Weekly", "usedPercent": 38.0, "durationMinutes": 10_080, "resetsAt": 1_700_600_000 }])
    }

    /// What a check that got models but no quota answer serialises to.
    fn status_without_quota() -> Value {
        json!({ "authMethodsOffered": true, "models": ["sonnet"], "usage": null, "checkedAt": NOW })
    }

    #[test]
    fn a_fresh_reading_is_stamped_with_its_time() {
        let previous = json!({ "status": { "usage": [{ "usedPercent": 99.0 }], "usageAt": NOW - HOUR_MS, "checkedAt": NOW - HOUR_MS } });
        let mut status = status_without_quota();
        status["usage"] = windows();
        keep_last_quota(&previous, &mut status, NOW);
        assert_eq!(status["usage"], windows(), "the new reading wins over the old one");
        assert_eq!(status["usageAt"], NOW);
    }

    #[test]
    fn a_refresh_without_quota_keeps_the_last_reading_and_its_time() {
        let read_at = NOW - HOUR_MS;
        let previous = json!({ "status": { "models": ["opus"], "usage": windows(), "usageAt": read_at, "checkedAt": NOW - 60_000 } });
        let fresh = status_without_quota();
        let mut first = fresh.clone();
        keep_last_quota(&previous, &mut first, NOW);
        assert_eq!(first["usage"], windows());
        assert_eq!(first["usageAt"], read_at, "the reading keeps the time it was taken, not the check's");
        assert_eq!(first["checkedAt"], NOW);
        assert_eq!(first["models"], json!(["sonnet"]), "only the quota is carried");

        // `update_acp` may run its closure again on a clone of the same fresh status.
        let mut second = fresh.clone();
        keep_last_quota(&previous, &mut second, NOW);
        assert_eq!(first, second);
        // And a later check carries the carried reading on, still with its first time.
        let mut later = fresh;
        keep_last_quota(&json!({ "status": first }), &mut later, NOW + HOUR_MS);
        assert_eq!(later["usageAt"], read_at);
    }

    #[test]
    fn an_older_row_without_usage_at_falls_back_to_checked_at() {
        let checked_at = NOW - 2 * HOUR_MS;
        let previous = json!({ "status": { "usage": windows(), "checkedAt": checked_at } });
        let mut status = status_without_quota();
        keep_last_quota(&previous, &mut status, NOW);
        assert_eq!(status["usage"], windows());
        assert_eq!(status["usageAt"], checked_at);
    }

    #[test]
    fn an_answer_with_no_windows_clears_the_last_reading() {
        let previous = json!({ "status": { "usage": windows(), "usageAt": NOW - HOUR_MS, "checkedAt": NOW - HOUR_MS } });
        let mut status = status_without_quota();
        status["usage"] = json!([]);
        keep_last_quota(&previous, &mut status, NOW);
        assert_eq!(status["usage"], json!([]));
        assert!(status.get("usageAt").is_none());
    }

    #[test]
    fn a_reading_older_than_a_day_is_not_carried_forward() {
        let carried = |read_at: u64| {
            let previous = json!({ "status": { "usage": windows(), "usageAt": read_at, "checkedAt": NOW - HOUR_MS } });
            let mut status = status_without_quota();
            keep_last_quota(&previous, &mut status, NOW);
            status
        };
        assert_eq!(carried(NOW - QUOTA_KEEP_MS)["usage"], windows(), "a day old to the millisecond is still kept");
        let dropped = carried(NOW - QUOTA_KEEP_MS - 1);
        assert!(dropped["usage"].is_null());
        assert!(dropped.get("usageAt").is_none());
    }

    #[test]
    fn nothing_is_invented_when_there_was_never_a_reading() {
        for previous in [
            json!({}),
            json!({ "status": null }),
            json!({ "status": { "models": ["sonnet"], "usage": null, "checkedAt": NOW - HOUR_MS } }),
            json!({ "status": { "usage": [], "checkedAt": NOW - HOUR_MS } }),
            // A reading with no time at all cannot be aged, so it is not carried.
            json!({ "status": { "usage": windows() } }),
        ] {
            let mut status = status_without_quota();
            keep_last_quota(&previous, &mut status, NOW);
            assert_eq!(status, status_without_quota(), "{previous}");
        }
    }

    #[tokio::test]
    async fn a_locked_vault_reports_detected_agents_as_locked() {
        let (_dir, s) = host();
        let found = [agent("claude", AgentStatus::SignedIn, MISSING)];
        s.protection.lock_now(&s.store).unwrap();
        let view = rescan_with(&s, &found).unwrap();
        assert_eq!(view["locked"], true);
        assert_eq!(agents_of(&view)[0]["state"], "locked", "listed, not gone");
        assert!(s.store.kv_list(ACP_NS, "acp_").unwrap().is_empty(), "nothing registered while locked");
    }

    #[test]
    fn env_secret_only_reads_known_key_variables() {
        assert!(env_secret("HOME").is_err());
        assert!(env_secret("PATH").is_err());
    }

    #[test]
    fn own_providers_cover_env_keys() {
        let openai = crate::model_discovery::env_key("OPENAI_API_KEY").unwrap();
        let groq = crate::model_discovery::env_key("GROQ_API_KEY").unwrap();
        let own = json!([{ "kind": "openai" }, { "kind": "openai_compatible", "baseUrl": "https://example.com/v1" }]);
        assert!(covered_by_own(&own, openai));
        assert!(!covered_by_own(&own, groq));
        assert!(covered_by_own(&json!([{ "kind": "openai_compatible", "baseUrl": "https://api.groq.com/openai/v1/" }]), groq));
    }
}
