//! App updates (AK6, AK23; docs/design/app-kinds.md § 5.3, decision D28): what the catalogue offers an installed app, the
//! per-app policy (`click` default, `auto-safe`, `off`), the organisation's `apps.autoUpdate` and version pins, the review
//! when an update adds permissions, update history and the rollback to the previous version.
//!
//! The rules, in one place:
//! * **Nothing installs by itself while the policy is `click`.** Only `POST /apps/{id}/update` (the person's click) or the
//!   review's confirm installs a new version. `auto-safe` is opt-in and installs only an update that adds no permission,
//!   only after it has been on offer for 12 hours, and never for packs with engines (big artifacts stay click-only).
//! * **An update that adds a permission installs nothing until the review is accepted** (Chrome's rule).
//! * A new version stays on probation for 24 hours with the old version kept on disk: if it fails to start (the host's own
//!   check, or the shell reporting through `POST /apps/{id}/started`), the old version is restored with its grants.

use crate::apps;
use crate::state::{HostState, PendingReview, S};
use crate::{policy, portal};
use mini_contract::{new_id, now_ms, Actor, Context, ErrorCode, Event, Grant, InstalledApp, MiniError, MiniResult, Scope, AUTO_GRANTED};
pub(crate) use mini_store::PROBATION_NS;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

pub const POLICY_NS: &str = "core:update-policy";
const SEEN_NS: &str = "core:update-seen";
const HISTORY_NS: &str = "core:update-history";
const ROLLOUT_ROLLBACK_NS: &str = "core:rollout-rollback";
const ERROR_NS: &str = "core:update-error";

/// An update must have been on offer this long before `auto-safe` installs it (the delay VS Code uses).
pub const AUTO_SAFE_DELAY_MS: i64 = 12 * 60 * 60 * 1000;
/// How long a new version is watched before probation ends.
pub const PROBATION_MS: i64 = 24 * 60 * 60 * 1000;
const HISTORY_KEPT: usize = 20;

// ---------------------------------------------------------------- policy

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Policy {
    Click,
    AutoSafe,
    Off,
}

impl Policy {
    pub fn parse(s: &str) -> Option<Policy> {
        match s {
            "click" => Some(Policy::Click),
            "auto-safe" => Some(Policy::AutoSafe),
            "off" => Some(Policy::Off),
            _ => None,
        }
    }
    pub fn as_str(self) -> &'static str {
        match self {
            Policy::Click => "click",
            Policy::AutoSafe => "auto-safe",
            Policy::Off => "off",
        }
    }
}

/// The policy in force for one app: where it came from and whether the person can change it.
#[derive(Debug, Clone, Copy)]
pub struct EffectivePolicy {
    pub value: Policy,
    /// `person` (the person chose), `org` (the organisation's `apps.autoUpdate`) or `default`.
    pub source: &'static str,
    pub locked: bool,
}

impl EffectivePolicy {
    pub fn to_json(self) -> Value {
        json!({ "value": self.value.as_str(), "source": self.source, "locked": self.locked })
    }
}

pub fn person_policy(state: &HostState, app_id: &str) -> Option<Policy> {
    state.store.kv_get(POLICY_NS, app_id).ok().flatten().and_then(|v| v.as_str().and_then(Policy::parse))
}

pub fn set_person_policy(state: &HostState, app_id: &str, p: Policy) -> MiniResult<()> {
    if p == Policy::Click {
        state.store.kv_delete(POLICY_NS, app_id)?;
    } else {
        state.store.kv_set(POLICY_NS, app_id, &json!(p.as_str()))?;
    }
    state.emit(Event::new("catalog.changed", json!({ "workspace": null, "installed": [], "suggested": [] })));
    Ok(())
}

pub fn effective_policy(state: &HostState, eff: &policy::Effective, app_id: &str) -> EffectivePolicy {
    if let Some(org) = policy::apps_auto_update(eff).and_then(|s| Policy::parse(&s)) {
        return EffectivePolicy { value: org, source: "org", locked: true };
    }
    match person_policy(state, app_id) {
        Some(p) => EffectivePolicy { value: p, source: "person", locked: false },
        None => EffectivePolicy { value: Policy::Click, source: "default", locked: false },
    }
}

fn pin_of(eff: &policy::Effective, app_id: &str) -> Option<String> {
    policy::app_pins(eff).into_iter().find(|(id, _)| id == app_id).map(|(_, v)| v)
}

// ---------------------------------------------------------------- permissions an update adds

/// Is `next` inside `prev`? Lists and flags may shrink, never grow (`mode` rw over r counts as growth).
fn constraint_within(prev: Option<&Value>, next: &Value) -> bool {
    match (prev, next) {
        (_, Value::Null) => true,
        (Some(Value::Array(p)), Value::Array(n)) => n.iter().all(|x| p.contains(x)),
        (None, Value::Array(n)) => n.is_empty(),
        (Some(Value::Bool(p)), Value::Bool(n)) => !n || *p,
        (None, Value::Bool(n)) => !n,
        (Some(Value::String(p)), Value::String(n)) => p == n || (p == "rw" && n == "r"),
        (Some(p), n) => p == n,
        (None, _) => false,
    }
}

fn caps_of(manifest: &Value) -> Vec<(String, Map<String, Value>, Option<String>)> {
    let mut out: Vec<_> = manifest["capabilities"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| {
            let id = c["id"].as_str()?.to_string();
            let mut rest = c.as_object()?.clone();
            rest.remove("id");
            let reason = rest.remove("reason").and_then(|r| r.as_str().map(String::from));
            Some((id, rest, reason))
        })
        .collect();
    // AK18: a version that starts to declare proactive triggers adds the "alerts in the top bar" line, so the update asks first.
    if let Ok(m) = serde_json::from_value::<mini_contract::Manifest>(manifest.clone()) {
        if mini_contract::topbar_activities::has_triggers(&m) {
            out.push((mini_contract::topbar_activities::CONSENT_ID.into(), Map::new(), Some(mini_contract::topbar_activities::consent_reason(&m)).filter(|s| !s.is_empty())));
        }
    }
    out
}

/// [`permissions_added`] for an installed app. Mini's own apps never ask for the "alerts in the top bar" line (AK18) and are
/// trusted with background work (AK11). For any other app, alerts or background work that CHANGED since the installed version are
/// asked about again (new ones already are: the alerts line is a capability line, see `caps_of`); unchanged ones keep the answer.
pub(crate) fn added_for(prev: &InstalledApp, next: &Value) -> Vec<Value> {
    let mut added = permissions_added(&serde_json::to_value(&prev.manifest).unwrap_or(Value::Null), next);
    if crate::apps::is_first_party(prev) {
        added.retain(|a| a["id"] != mini_contract::topbar_activities::CONSENT_ID);
        return added;
    }
    if let Ok(m) = serde_json::from_value::<mini_contract::Manifest>(next.clone()) {
        let alerts = mini_contract::topbar_activities::CONSENT_ID;
        let had_alerts = mini_contract::topbar_activities::has_triggers(&prev.manifest);
        if had_alerts && crate::apps::alerts_new_or_changed(Some(&prev.manifest), &m) && !added.iter().any(|a| a["id"] == alerts) {
            let reason = Some(mini_contract::topbar_activities::consent_reason(&m)).filter(|s| !s.is_empty());
            added.push(json!({ "id": alerts, "label": mini_contract::topbar_activities::CONSENT_LABEL, "reason": reason, "change": "wider" }));
        }
        if crate::apps::background_new_or_changed(Some(&prev.manifest), &m) {
            let change = if prev.manifest.background.is_some() { "wider" } else { "new" };
            added.push(json!({ "id": "background", "label": "Works in the background (stays off until you turn it on)", "reason": Value::Null, "change": change }));
        }
    }
    added
}

/// The permissions `next` asks for that `prev` did not: a capability that is new, or one whose limits grew (more hosts, more
/// folders, a wider mode). Capabilities Mini grants automatically never count. `[{id, label, reason, change: new|wider}]`.
pub fn permissions_added(prev: &Value, next: &Value) -> Vec<Value> {
    let old = caps_of(prev);
    caps_of(next)
        .into_iter()
        .filter(|(id, _, _)| !AUTO_GRANTED.contains(&id.as_str()))
        .filter_map(|(id, constraints, reason)| {
            let change = match old.iter().find(|(o, _, _)| *o == id) {
                None => "new",
                Some((_, prev_c, _)) => {
                    if constraints.iter().all(|(k, v)| constraint_within(prev_c.get(k), v)) {
                        return None;
                    }
                    "wider"
                }
            };
            let req = mini_contract::CapabilityRequest { id: id.clone(), reason: reason.clone().unwrap_or_default(), constraints: constraints.clone() };
            Some(json!({ "id": id, "label": apps::capability_label(&req), "reason": reason, "change": change }))
        })
        .collect()
}

// ---------------------------------------------------------------- kinds (fallback until mini-contract derives them)

/// What the package is (docs/design/app-kinds.md § 3): `mini_contract::kind_of_json`, the derivation mini-contract owns. The table
/// below is the fallback for a manifest it cannot read (a portal entry with a partial manifest): a declared `kind` wins, then
/// `webExtension`, `pack`/`engine`, `extends`, a top-level view, and last "service".
pub fn kind_of(manifest: &Value) -> &'static str {
    match mini_contract::kind_of_json(manifest) {
        Some(k) => k.as_str(),
        None => kind_fallback(manifest),
    }
}

fn kind_fallback(manifest: &Value) -> &'static str {
    if let Some(k) = manifest["kind"].as_str() {
        for known in ["app", "plugin", "extension", "service", "pack"] {
            if k == known {
                return known;
            }
        }
    }
    let has = |k: &str| manifest.get(k).map(|v| !v.is_null() && v.as_array().map(|a| !a.is_empty()).unwrap_or(true)).unwrap_or(false);
    if has("webExtension") {
        return "extension";
    }
    if has("pack") || has("engine") || has("languagePack") {
        return "pack";
    }
    if has("extends") {
        return "plugin";
    }
    const TOP: &[&str] = &["full-page", "pane", "dock", "window", "sidebar-panel", "topbar-island"];
    let top = manifest["views"].as_array().into_iter().flatten().any(|v| v["slots"].as_array().into_iter().flatten().filter_map(|s| s.as_str()).any(|s| TOP.contains(&s)));
    if top {
        return "app";
    }
    if has("actions") || has("background") || has("schedules") || !manifest["entry"]["worker"].is_null() {
        return "service";
    }
    "app"
}

// ---------------------------------------------------------------- the catalogue, with what the Library needs

pub fn listing_url(package_id: &str, file: &str) -> String {
    format!("/api/v1/catalog/{package_id}/listing/{file}")
}

/// The listing summary the packer wrote into `catalog.json` (or the portal sent), with the screenshot URLs filled in.
fn with_urls(package_id: &str, l: &Value) -> Value {
    let shots: Vec<Value> = l["screenshots"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| {
            let file = s["file"].as_str()?;
            Some(json!({ "file": file, "alt": s["alt"], "surface": s["surface"], "url": listing_url(package_id, file) }))
        })
        .collect();
    json!({
        "summary": l["summary"], "keywords": l["keywords"], "homepage": l["homepage"], "support": l["support"], "license": l["license"],
        "whatsNew": l["whatsNew"], "screenshots": shots,
    })
}

/// The entries of the catalogue bundled with Mini: works with no network.
pub fn local_entries() -> Vec<Value> {
    apps::local_catalog()
        .into_iter()
        .map(|l| {
            let mut v = json!({
                "packageId": l.package_id,
                "version": l.version,
                "name": l.manifest.name,
                "publisher": l.manifest.publisher.name,
                "description": l.manifest.description,
                "icon": format!("/api/v1/apps/{}/icon", l.package_id),
                "category": l.manifest.category,
                "scopeKind": "public",
                "scopeId": null,
                "availability": "available",
                "sha256": l.sha256,
                "manifest": l.manifest,
                "source": "local",
            });
            if let Some(listing) = &l.listing {
                v["listing"] = with_urls(&l.package_id, listing);
            }
            v
        })
        .collect()
}

/// Local entries plus the connected portals' (fail-soft per portal).
pub async fn catalogue(state: &S, ctx: &Context, q: Option<&str>) -> Vec<Value> {
    let mut out = local_entries();
    for mut v in portal::catalog(state, ctx, q).await {
        if let Some(l) = v.get("listing").cloned().filter(Value::is_object) {
            let pid = v["packageId"].as_str().unwrap_or_default().to_string();
            v["listing"] = with_urls(&pid, &l);
        }
        out.push(v);
    }
    out
}

/// Flatten `listing` into the fields of a catalogue entry (`summary`, `keywords`, `screenshots`, `whatsNew`) and add `kind` and
/// `extends` (`or_insert`: a value mini-contract already put there wins).
fn flatten_listing(v: &mut Value) {
    let manifest = v["manifest"].clone();
    let l = v.get("listing").cloned().unwrap_or(Value::Null);
    let obj = v.as_object_mut().expect("entry is an object");
    obj.entry("kind").or_insert_with(|| json!(kind_of(&manifest)));
    obj.entry("extends").or_insert_with(|| manifest["extends"].clone());
    obj.insert("summary".into(), l["summary"].clone());
    obj.insert("keywords".into(), if l["keywords"].is_array() { l["keywords"].clone() } else { json!([]) });
    obj.insert("screenshots".into(), if l["screenshots"].is_array() { l["screenshots"].clone() } else { json!([]) });
    obj.insert("whatsNew".into(), l["whatsNew"].clone());
}

/// Add what the Library needs to one catalogue entry for this context: installed state, the update on offer (with the org's
/// pin applied), the permissions it adds, the policy in force, `kind`, `extends`, screenshots and `whatsNew`.
pub fn decorate(state: &HostState, eff: &policy::Effective, visible: &[InstalledApp], suggested: bool, mut v: Value) -> Value {
    let pid = v["packageId"].as_str().unwrap_or_default().to_string();
    flatten_listing(&mut v);
    let installed = visible.iter().find(|a| a.id == pid);
    v["installed"] = json!(installed.is_some());
    v["installedVersion"] = json!(installed.map(|a| a.version.clone()));
    v["suggested"] = json!(suggested);
    let pin = pin_of(eff, &pid);
    let mut version = v["version"].as_str().unwrap_or_default().to_string();
    // A pinned app moves only to its pinned version. A portal that lists a newer one is ignored; one that lists only the latest
    // can still serve the pinned version by number (download takes a version).
    if let (Some(pin), Some(app)) = (&pin, installed) {
        if &version != pin && v["source"].as_str().map(|s| s.starts_with("portal:")).unwrap_or(false) && apps::semver_gt(pin, &app.version) {
            version = pin.clone();
            v["version"] = json!(pin);
            v["sha256"] = Value::Null;
            v["whatsNew"] = Value::Null;
        }
    }
    // A portal entry in Mini's namespace (an org listing a first-party app, e.g. in its template) is a mirror of the bundled app:
    // it is shown (with its availability, "required by Acme"), but it is never an update of the bundled app and a request to install
    // it installs the bundled copy (apps::catalog_entry_allowed, api::install).
    let mirror = !apps::catalog_entry_allowed(&v);
    let newer = !mirror && installed.map(|a| apps::semver_gt(&version, &a.version)).unwrap_or(false);
    let allowed = pin.as_ref().map(|p| *p == version).unwrap_or(true);
    v["firstPartyMirror"] = json!(mirror);
    v["updateAvailable"] = json!(newer && allowed);
    v["pinned"] = json!(pin);
    let pol = effective_policy(state, eff, &pid);
    v["updatePolicy"] = pol.to_json();
    let added = match installed {
        Some(a) if newer && allowed => added_for(a, &v["manifest"]),
        _ => Vec::new(),
    };
    v["permissionsAdded"] = json!(added);
    // The widgets an app offers, with previews, so the Widget Gallery can show them before install (AK8).
    v["widgets"] = json!(mini_contract::widgets::catalog_widgets(&v["manifest"]));
    let failed = last_error(state, &pid).filter(|e| e["version"] == v["version"]);
    v["updateError"] = failed.map(|e| json!({ "message": e["message"], "at": e["at"] })).unwrap_or(Value::Null);
    v
}

// ---------------------------------------------------------------- what is on offer

/// One entry per installed app that the catalogue has a newer version of (the newest of local and portal entries).
pub fn offers(state: &HostState, eff: &policy::Effective, entries: &[Value]) -> Vec<Value> {
    let mut best: Vec<&Value> = Vec::new();
    for e in entries.iter().filter(|e| e["installed"] == json!(true) && e["updateAvailable"] == json!(true)) {
        match best.iter().position(|b| b["packageId"] == e["packageId"]) {
            Some(i) => {
                if apps::semver_gt(e["version"].as_str().unwrap_or(""), best[i]["version"].as_str().unwrap_or("")) {
                    best[i] = e;
                }
            }
            None => best.push(e),
        }
    }
    let _ = eff;
    let seen = state.store.kv_get(SEEN_NS, "all").ok().flatten().unwrap_or(json!({}));
    best.into_iter()
        .map(|e| {
            let pid = e["packageId"].as_str().unwrap_or_default();
            json!({
                "appId": pid,
                "name": e["name"],
                "kind": e["kind"],
                "installedVersion": e["installedVersion"],
                "version": e["version"],
                "source": e["source"],
                "sha256": e["sha256"],
                "permissionsAdded": e["permissionsAdded"],
                "whatsNew": e["whatsNew"],
                "policy": e["updatePolicy"],
                "pinned": e["pinned"],
                "error": e["updateError"],
                "firstSeenAt": seen[pid]["at"],
            })
        })
        .collect()
}

/// Remember when each offered version was first seen (the 12-hour delay of `auto-safe` counts from there) and forget what is no
/// longer on offer.
pub fn record_seen(state: &HostState, offers: &[Value], now: i64) {
    let mut seen = state.store.kv_get(SEEN_NS, "all").ok().flatten().and_then(|v| v.as_object().cloned()).unwrap_or_default();
    let before = Value::Object(seen.clone());
    let mut next = Map::new();
    for o in offers {
        let pid = o["appId"].as_str().unwrap_or_default();
        let keep = seen.remove(pid).filter(|s| s["version"] == o["version"] && s["sha256"] == o["sha256"]);
        next.insert(pid.to_string(), keep.unwrap_or_else(|| json!({ "version": o["version"], "sha256": o["sha256"], "at": now })));
    }
    let after = Value::Object(next);
    if after != before {
        let _ = state.store.kv_set(SEEN_NS, "all", &after);
    }
}

/// `GET /api/v1/updates`: what is on offer now, and the new versions still on probation.
pub async fn list(state: &S, ctx: &Context) -> MiniResult<Value> {
    let now = now_ms();
    let entries = prepared_entries(state, ctx, None).await?;
    sweep(state, now);
    let eff = policy::effective(state, ctx);
    let list = offers(state, &eff, &entries);
    record_seen(state, &list, now);
    // `firstSeenAt` for versions seen just now.
    let list = offers(state, &eff, &entries);
    Ok(json!({ "updates": list, "probation": probation_list(state), "checkedAt": now }))
}

/// The catalogue decorated for `ctx` (what `/catalog` serves, before its text filter).
pub async fn prepared_entries(state: &S, ctx: &Context, q: Option<&str>) -> MiniResult<Vec<Value>> {
    let mut raw = catalogue(state, ctx, q).await;
    apply_rollout_rollbacks(state, ctx, &mut raw).await?;
    let visible = apps::visible_apps(state, ctx)?;
    let suggestions = state.store.kv_get("core:suggestions", &ctx.workspace)?.unwrap_or(json!([]));
    let eff = policy::effective(state, ctx);
    Ok(raw
        .into_iter()
        .map(|v| {
            let pid = v["packageId"].as_str().unwrap_or_default().to_string();
            let suggested = suggestions.as_array().map(|a| a.iter().any(|x| x["packageId"] == pid)).unwrap_or(false);
            decorate(state, &eff, &visible, suggested, v)
        })
        .collect())
}

async fn apply_rollout_rollbacks(state: &S, ctx: &Context, entries: &mut [Value]) -> MiniResult<()> {
    let (Some(account), Some(_)) = (&ctx.account, &ctx.org) else { return Ok(()) };
    let Some(acct) = state.store.account_get(account)? else { return Ok(()) };
    if !portal::context_known(&acct, ctx) { return Ok(()); }
    let source = format!("portal:{account}");
    let installs = apps::visible_installs(state, ctx)?;
    for entry in entries {
        let metadata = entry.clone();
        let rollout = &metadata["rollout"];
        if metadata["source"] != source || rollout["rollBack"] != true || rollout["stage"] != "rolledBack" {
            continue;
        }
        let (Some(id), Some(from), Some(to)) = (metadata["packageId"].as_str(), rollout["fromVersion"].as_str(), rollout["toVersion"].as_str()) else { continue };
        for app in installs.iter().filter(|(pid, _)| pid == id).flat_map(|(_, apps)| apps) {
            if app.source != source || app.version != to || app.scope.kind != mini_contract::ScopeKind::Workspace || app.scope.id.as_deref() != Some(ctx.workspace.as_str()) { continue; }
            let key = probation_key(id, &app.scope);
            let mut records = rollout_records(state, &key)?;
            if let Some(rec) = state.store.kv_get(PROBATION_NS, &key)? { records.push(rec); }
            let rec = records.into_iter().find(|rec| {
                serde_json::from_value::<InstalledApp>(rec["previous"].clone()).map(|previous| previous.version == from && previous.id == id && previous.scope == app.scope && previous.source == source && previous.dir.is_dir()).unwrap_or(false)
            });
            let result = match rec {
                Some(rec) => rollback_record(state, id, &app.scope, "the Portal rolled back the rollout", rec, Some(app)).map(|_| ()),
                None => match recover_rollout_version(state, account, app, from).await {
                    Ok(rec) => {
                        let fresh = rec["fresh"].as_bool().unwrap_or(false);
                        let dir = serde_json::from_value::<InstalledApp>(rec["previous"].clone()).ok().map(|app| app.dir);
                        let result = rollback_record(state, id, &app.scope, "the Portal rolled back the rollout", rec, Some(app)).map(|_| ());
                        if result.is_err() && fresh {
                            if let Some(dir) = dir { apps::remove_unused_dir(state, &dir); }
                        }
                        result
                    }
                    Err(err) => Err(err),
                },
            };
            if let Err(err) = result {
                entry["rollout"]["rollbackError"] = json!({ "message": err.message, "detail": { "reason": "rollback_version_unavailable", "cause": err.detail } });
            }
        }
    }
    Ok(())
}

async fn recover_rollout_version(state: &S, account: &str, current: &InstalledApp, version: &str) -> MiniResult<Value> {
    let acct = portal::account(state, account)?;
    let path = format!("packages/{}/versions", portal::enc(&current.id));
    let metadata = portal::call(state, &acct, "GET", &path, None).await?.into_result()?;
    let item = metadata["versions"].as_array().and_then(|versions| versions.iter().find(|item| item["version"] == version))
        .ok_or_else(|| MiniError::not_found("The rollback version is not available from the Portal."))?;
    if !item["blockedAt"].is_null() {
        return Err(MiniError::forbidden("The Portal blocked the rollback version."));
    }
    let hash = item["sha256"].as_str().filter(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| MiniError::invalid("The Portal did not provide a valid rollback checksum."))?;
    let bytes = portal::download(state, account, &current.id, Some(version)).await?;
    let pkg = apps::parse_package(bytes)?;
    if !pkg.sha256.eq_ignore_ascii_case(hash) || pkg.manifest.id != current.id || pkg.manifest.version != version || pkg.manifest.publisher.id != current.manifest.publisher.id {
        return Err(MiniError::new(ErrorCode::Conflict, "The rollback package does not match the Portal metadata or installed publisher."));
    }
    apps::check_namespace(&pkg.manifest, &current.source, true)?;
    apps::check_action_ids(state, &pkg.manifest)?;
    let installed = state.store.app_get(&current.id, &current.scope)?.ok_or_else(|| MiniError::new(ErrorCode::Conflict, "The app was removed while retrieving its rollback."))?;
    if installed.version != current.version || installed.sha256 != current.sha256 || installed.source != current.source || installed.installed_at != current.installed_at {
        return Err(MiniError::new(ErrorCode::Conflict, "The app changed while retrieving its rollback."));
    }
    let dest = state.packages_dir().join(&current.id).join(&pkg.sha256);
    if dest.exists() && !std::fs::read_to_string(dest.join(".sha256")).map(|marker| marker.trim().eq_ignore_ascii_case(&pkg.sha256)).unwrap_or(false) {
        return Err(MiniError::new(ErrorCode::Conflict, "The rollback version's existing files do not match the Portal package."));
    }
    let fresh = !dest.exists();
    let dir = apps::unpack(state, &pkg)?;
    let mut previous = installed.clone();
    previous.version = version.to_string();
    previous.manifest = pkg.manifest;
    previous.sha256 = pkg.sha256;
    previous.dir = dir;
    if let Err(why) = start_check(&previous) {
        if fresh { apps::remove_unused_dir(state, &previous.dir); }
        return Err(MiniError::new(ErrorCode::Conflict, format!("The rollback version cannot start: {why}")));
    }
    let mut capabilities: Vec<(String, Value)> = previous.manifest.capabilities.iter().filter(|c| !AUTO_GRANTED.contains(&c.id.as_str())).map(|c| (c.id.clone(), Value::Object(c.constraints.clone()))).collect();
    if mini_contract::topbar_activities::has_triggers(&previous.manifest) {
        capabilities.push((mini_contract::topbar_activities::CONSENT_ID.into(), json!({})));
    }
    let grants: Vec<Grant> = capabilities.into_iter().map(|(capability, constraints)| Grant {
        id: new_id("gr"), app_id: current.id.clone(), capability, constraints, scope: current.scope.clone(),
        decision: mini_contract::RuleDecision::Deny, granted_by: "user".into(), created_at: now_ms(), expires_at: None,
    }).collect();
    Ok(json!({ "previous": previous, "grants": grants, "to": current.version, "via": "portal", "fresh": fresh }))
}

// ---------------------------------------------------------------- applying an update

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub from: String,
    pub added: Vec<Value>,
    /// `click`, `auto` or `review`.
    pub via: String,
}

pub enum UpdateOutcome {
    Updated(Box<InstalledApp>),
    Review(Value),
}

/// Install the new package over the installed one in `scope`, or open the review when it adds permissions.
/// `auto`: the host is updating on its own (`auto-safe`): an update that needs the review is never installed.
pub fn begin_update(state: &HostState, bytes: Vec<u8>, scope: Scope, source: &str, auto: bool) -> MiniResult<UpdateOutcome> {
    let (pkg, raw) = apps::parse_package_manifest(bytes)?;
    apps::check_manifest_fields(&raw, source)?;
    apps::check_host_range(&pkg.manifest, env!("CARGO_PKG_VERSION"))?;
    // Mini's namespace only updates from a first-party source, whatever the package says about its publisher.
    apps::check_namespace(&pkg.manifest, source, true)?;
    let prev = state
        .store
        .app_get(&pkg.manifest.id, &scope)?
        .ok_or_else(|| MiniError::not_found("That app is not installed there, so there is nothing to update."))?;
    // An update comes from the source the install came from; first-party sources count as one. A package cannot become the update
    // of an app by declaring the same id and publisher: the recorded source decides (the publisher id below is a second guard).
    if apps::is_first_party_source(&prev.source) != apps::is_first_party_source(source) {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{} came from another source than this package, so it was not used as an update.", prev.manifest.name))
            .with_detail(json!({ "reason": "source_changed", "installedSource": prev.source, "source": source })));
    }
    if prev.manifest.publisher.id != pkg.manifest.publisher.id {
        return Err(MiniError::new(ErrorCode::Conflict, format!("This package comes from {} but {} is from {}, so it was not used as an update.", pkg.manifest.publisher.name, prev.manifest.name, prev.manifest.publisher.name))
            .with_detail(json!({ "reason": "publisher_changed" })));
    }
    if !apps::semver_gt(&pkg.manifest.version, &prev.version) && pkg.manifest.version != prev.version {
        return Err(MiniError::invalid(format!("{} {} is not newer than the {} you have.", pkg.manifest.name, pkg.manifest.version, prev.version)));
    }
    let added = added_for(&prev, &serde_json::to_value(&pkg.manifest).unwrap_or(Value::Null));
    if added.is_empty() {
        let via = if auto { "auto" } else { "click" };
        let app = apps::finish_update(state, pkg, scope, source, prev.required, UpdateInfo { from: prev.version.clone(), added, via: via.into() })?;
        return Ok(UpdateOutcome::Updated(Box::new(app)));
    }
    if auto {
        return Err(MiniError::new(ErrorCode::Conflict, "This update adds permissions, so it waits for a click.").with_detail(json!({ "reason": "needs_review" })));
    }
    let review = PendingReview {
        replaces: None,
        id: new_id("rev"),
        bytes: pkg.bytes,
        manifest: pkg.manifest,
        sha256: pkg.sha256,
        scope,
        source: source.into(),
        required: prev.required,
        created_at: now_ms(),
        update: Some(UpdateInfo { from: prev.version.clone(), added, via: "review".into() }),
    };
    Ok(UpdateOutcome::Review(apps::store_review(state, review)))
}

/// Pick the catalogue entry that updates `app`: the highest version offered (honouring the org's pin), and its package bytes.
async fn fetch_update(state: &S, ctx: &Context, app: &InstalledApp, want: Option<&str>) -> MiniResult<(Vec<u8>, String, String)> {
    let eff = policy::effective(state, ctx);
    if policy::apps_auto_update(&eff).as_deref() == Some("off") {
        return Err(MiniError::new(ErrorCode::DeniedByRule, "Your organisation has turned app updates off."));
    }
    let entries = prepared_entries(state, ctx, None).await?;
    let pin = pin_of(&eff, &app.id);
    let mut cands: Vec<&Value> = entries.iter().filter(|e| e["packageId"] == json!(app.id) && e["updateAvailable"] == json!(true)).collect();
    cands.sort_by(|a, b| {
        let (a, b) = (a["version"].as_str().unwrap_or(""), b["version"].as_str().unwrap_or(""));
        if apps::semver_gt(a, b) { std::cmp::Ordering::Less } else if apps::semver_gt(b, a) { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal }
    });
    let Some(e) = cands.into_iter().find(|e| want.map(|w| e["version"] == json!(w)).unwrap_or(true)) else {
        if let (Some(pin), Some(w)) = (&pin, want) {
            if pin != w {
                return Err(MiniError::new(ErrorCode::DeniedByRule, format!("Your organisation keeps {} at {pin}, so {w} cannot be installed.", app.manifest.name)));
            }
        }
        return Err(MiniError::new(ErrorCode::Conflict, format!("{} has no update to install.", app.manifest.name)).with_detail(json!({ "reason": "no_update" })));
    };
    let version = e["version"].as_str().unwrap_or_default().to_string();
    let source = e["source"].as_str().unwrap_or("local").to_string();
    let bytes = if source == "local" {
        apps::local_package_bytes(&app.id)?
    } else {
        let acct = source.trim_start_matches("portal:");
        portal::download(state, acct, &app.id, Some(&version)).await?
    };
    if let Some(expected) = e["sha256"].as_str() {
        if !crate::state::sha256_hex(&bytes).eq_ignore_ascii_case(expected) {
            return Err(MiniError::new(ErrorCode::Conflict, "The package does not match its catalogue checksum."));
        }
    }
    Ok((bytes, source, version))
}

/// `POST /api/v1/apps/{id}/update`: the person clicked the update icon or the Update button.
pub async fn update_now(state: &S, ctx: &Context, app_id: &str, scope: Option<Scope>, want: Option<&str>) -> MiniResult<(UpdateOutcome, String)> {
    let app = match &scope {
        Some(s) => state.store.app_get(app_id, s)?,
        None => apps::visible_app(state, ctx, app_id)?,
    }
    .ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    if app.source == "dev" {
        return Err(MiniError::new(ErrorCode::Conflict, "This is a development build linked from a folder. Rebuild it there.").with_detail(json!({ "reason": "dev_build" })));
    }
    let (bytes, source, version) = fetch_update(state, ctx, &app, want).await?;
    let s2 = state.clone();
    let scope = app.scope.clone();
    let name = app.manifest.name.clone();
    let out = tokio::task::spawn_blocking(move || begin_update(&s2, bytes, scope, &source, false))
        .await
        .map_err(|e| MiniError::internal(e.to_string()))?;
    match out {
        Ok(o) => {
            if let UpdateOutcome::Review(r) = &o {
                state.emit(Event::new("install.review", json!({ "review": r })));
            }
            Ok((o, version))
        }
        Err(e) => {
            if e.code != ErrorCode::NotFound && e.code != ErrorCode::DeniedByRule {
                note_error(state, app_id, &version, &format!("{name} {version} was not installed: {}", e.message));
            }
            Err(e)
        }
    }
}

// ---------------------------------------------------------------- the 12-hour auto-safe pass

/// Apply every `auto-safe` update that is ready: on offer for 12 hours, adds no permission, not pinned away, not a pack with
/// an engine, not a version that already failed. Returns the ids updated. `now` is a parameter so tests can move the clock.
pub async fn auto_tick(state: &S, now: i64) -> Vec<String> {
    let Ok(ctx) = state.current_context() else { return Vec::new() };
    let Ok(entries) = prepared_entries(state, &ctx, None).await else { return Vec::new() };
    sweep(state, now);
    let eff = policy::effective(state, &ctx);
    let list = offers(state, &eff, &entries);
    record_seen(state, &list, now);
    let seen = state.store.kv_get(SEEN_NS, "all").ok().flatten().unwrap_or(json!({}));
    let mut done = Vec::new();
    for o in &list {
        let pid = o["appId"].as_str().unwrap_or_default().to_string();
        let ready = seen[&pid]["at"].as_i64().map(|at| now - at >= AUTO_SAFE_DELAY_MS).unwrap_or(false);
        let policy_ok = o["policy"]["value"] == json!("auto-safe");
        let no_new = o["permissionsAdded"].as_array().map(|a| a.is_empty()).unwrap_or(false);
        let failed = o["error"].is_object();
        let Ok(Some(app)) = apps::visible_app(state, &ctx, &pid) else { continue };
        let big = app.manifest.engine.is_some() || o["kind"] == json!("pack");
        if !(ready && policy_ok && no_new && !failed && !big) || app.source == "dev" {
            continue;
        }
        let version = o["version"].as_str().unwrap_or_default().to_string();
        let got = fetch_update(state, &ctx, &app, Some(&version)).await;
        let Ok((bytes, source, _)) = got else { continue };
        let s2 = state.clone();
        let scope = app.scope.clone();
        let r = tokio::task::spawn_blocking(move || begin_update(&s2, bytes, scope, &source, true)).await;
        match r {
            Ok(Ok(UpdateOutcome::Updated(_))) => done.push(pid),
            Ok(Err(e)) => note_error(state, &pid, &version, &format!("{} {version} was not installed: {}", app.manifest.name, e.message)),
            _ => {}
        }
    }
    done
}

/// Check for auto-safe updates a minute after start and then every 30 minutes, until the host stops.
pub fn spawn(state: S, mut stop: tokio::sync::watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut delay = std::time::Duration::from_secs(60);
        loop {
            tokio::select! {
                _ = tokio::time::sleep(delay) => {}
                _ = stop.changed() => break,
            }
            delay = std::time::Duration::from_secs(30 * 60);
            if state.protection.is_unlocked() {
                let _ = auto_tick(&state, now_ms()).await;
            }
        }
    });
}

// ---------------------------------------------------------------- history, probation, rollback

fn history_push(state: &HostState, app_id: &str, entry: Value) {
    let mut list = history(state, app_id);
    list.insert(0, entry);
    list.truncate(HISTORY_KEPT);
    let _ = state.store.kv_set(HISTORY_NS, app_id, &Value::Array(list));
}

/// Newest first: `[{at, from, to, via: click|auto|review, result: updated|rolled-back, added: [id], error?}]`.
pub fn history(state: &HostState, app_id: &str) -> Vec<Value> {
    state.store.kv_get(HISTORY_NS, app_id).ok().flatten().and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

fn note_error(state: &HostState, app_id: &str, version: &str, message: &str) {
    let _ = state.store.kv_set(ERROR_NS, app_id, &json!({ "version": version, "message": message, "at": now_ms() }));
    state.emit(Event::new("app.update.failed", json!({ "appId": app_id, "version": version, "message": message })));
}

/// A new version was refused before it went live (it could not start): the old one stays, and the Library says so.
pub(crate) fn record_failure(state: &HostState, app_id: &str, version: &str, message: &str, kept: &str) {
    history_push(state, app_id, json!({ "at": now_ms(), "from": kept, "to": version, "via": "click", "result": "failed", "added": [], "error": message }));
    note_error(state, app_id, version, message);
    state.log(&Actor::System, Some(app_id), "app.update.failed", None, message.to_string(), "error", json!({ "version": version, "kept": kept }), None, None);
}

fn last_error(state: &HostState, app_id: &str) -> Option<Value> {
    state.store.kv_get(ERROR_NS, app_id).ok().flatten()
}

pub(crate) fn probation_key(app_id: &str, scope: &Scope) -> String {
    format!("{app_id}|{}", apps::scope_label(scope))
}

/// Called when a new version of an installed app replaced the old one (after its files are in place): keep the old install and
/// its grants for the rollback, and write the history line.
/// When the update moved the app's stored data (`migration`), the record also keeps the data from before and a digest of the data
/// right after, so a rollback can put the old data back as long as nothing has changed it since (Task 13).
pub(crate) fn on_updated(
    state: &HostState,
    prev: &InstalledApp,
    now_app: &InstalledApp,
    old_grants: &[Grant],
    grants: &[Grant],
    info: &UpdateInfo,
    migration: Option<&apps::migrate::Migration>,
) -> MiniResult<()> {
    if prev.dir != now_app.dir && prev.source != "dev" {
        let key = probation_key(&now_app.id, &now_app.scope);
        let older = state.store.kv_get(PROBATION_NS, &key)?;
        let candidate = grants.iter().map(|g| (&g.id, &g.capability)).collect::<Vec<_>>();
        let mut rec = json!({ "appId": now_app.id, "scope": now_app.scope, "previous": prev, "grants": old_grants, "at": now_ms(),
            "to": now_app.version, "sha256": now_app.sha256, "installedAt": now_app.installed_at, "via": info.via, "candidateGrants": candidate });
        if let Some(m) = migration {
            rec["migration"] = m.to_record();
        }
        state.store.app_install(now_app, grants, Some((PROBATION_NS, &key, &rec)))?;
        if now_app.source.starts_with("portal:") && now_app.scope.kind == mini_contract::ScopeKind::Workspace {
            let _ = retain_rollout_record(state, &key, &rec);
        }
        if let Some(dir) = older.as_ref().and_then(|rec| rec["previous"]["dir"].as_str()) {
            apps::remove_unused_dir(state, std::path::Path::new(dir));
        }
    } else {
        state.store.app_install(now_app, grants, None)?;
    }
    let _ = state.store.kv_delete(ERROR_NS, &now_app.id);
    let added: Vec<Value> = info.added.iter().map(|a| a["id"].clone()).collect();
    let mut line = json!({ "at": now_ms(), "from": prev.version, "to": now_app.version, "via": info.via, "result": "updated", "added": added });
    if let Some(m) = migration {
        line["migrated"] = json!({ "from": m.from, "to": m.to, "workspaces": m.workspaces });
    }
    history_push(state, &now_app.id, line);
    Ok(())
}

/// A refresh of a bundled copy moved the app's data (apps::refresh_bundled_installs): the history says so. There is no probation:
/// the version is the same, so there is nothing to go back to.
pub(crate) fn note_migrated(state: &HostState, app: &InstalledApp, from_version: &str, m: &apps::migrate::Migration) {
    let migrated = json!({ "from": m.from, "to": m.to, "workspaces": m.workspaces });
    history_push(state, &app.id, json!({ "at": now_ms(), "from": from_version, "to": app.version, "via": "bundled", "result": "updated", "added": [], "migrated": migrated }));
}

fn rollout_records(state: &HostState, key: &str) -> MiniResult<Vec<Value>> {
    Ok(match state.store.kv_get(ROLLOUT_ROLLBACK_NS, key)? {
        Some(Value::Array(records)) => records,
        Some(rec) => vec![rec],
        None => Vec::new(),
    })
}

fn retain_rollout_record(state: &HostState, key: &str, rec: &Value) -> MiniResult<()> {
    let mut records = rollout_records(state, key)?;
    records.retain(|old| old["previous"]["version"] != rec["previous"]["version"]);
    records.push(rec.clone());
    let remove = records.len().saturating_sub(2);
    let discarded: Vec<_> = records.drain(..remove).collect();
    state.store.kv_set(ROLLOUT_ROLLBACK_NS, key, &Value::Array(records))?;
    for old in discarded {
        if let Ok(previous) = serde_json::from_value::<InstalledApp>(old["previous"].clone()) {
            apps::remove_unused_dir(state, &previous.dir);
        }
    }
    Ok(())
}

fn probation_records(state: &HostState) -> Vec<(String, Value)> {
    state
        .store
        .kv_list(PROBATION_NS, "")
        .unwrap_or_default()
        .into_iter()
        .filter_map(|k| state.store.kv_get(PROBATION_NS, &k).ok().flatten().map(|v| (k, v)))
        .collect()
}

pub(crate) fn forget_rollback(state: &HostState, app_id: &str, scope: &Scope) -> MiniResult<()> {
    let key = probation_key(app_id, scope);
    let mut dirs = Vec::new();
    for ns in [PROBATION_NS, ROLLOUT_ROLLBACK_NS] {
        if let Some(value) = state.store.kv_get(ns, &key)? {
            let records = match value { Value::Array(records) => records, rec => vec![rec] };
            for rec in records {
                if let Ok(prev) = serde_json::from_value::<InstalledApp>(rec["previous"].clone()) {
                    dirs.push(prev.dir);
                }
            }
            state.store.kv_delete(ns, &key)?;
        }
    }
    for dir in dirs {
        apps::remove_unused_dir(state, &dir);
    }
    Ok(())
}

pub(crate) fn retains_dir(state: &HostState, dir: &std::path::Path) -> bool {
    [PROBATION_NS, ROLLOUT_ROLLBACK_NS].iter().any(|ns| {
        let Ok(keys) = state.store.kv_list(ns, "") else { return true };
        keys.iter().any(|key| match state.store.kv_get(ns, key) {
            Ok(Some(value)) => {
                let records = match value { Value::Array(records) => records, rec => vec![rec] };
                records.iter().any(|rec| serde_json::from_value::<InstalledApp>(rec["previous"].clone()).map(|app| app.dir == dir).unwrap_or(true))
            },
            Ok(None) => false,
            Err(_) => true,
        })
    })
}

fn probation_list(state: &HostState) -> Vec<Value> {
    probation_records(state).into_iter().map(|(_, r)| json!({ "appId": r["appId"], "version": r["to"], "scope": r["scope"], "at": r["at"] })).collect()
}

/// End probation; portal workspace updates retain their snapshot for rollout rollback.
fn finalise(state: &HostState, key: &str, rec: &Value) -> MiniResult<()> {
    if let Ok(prev) = serde_json::from_value::<InstalledApp>(rec["previous"].clone()) {
        if prev.source.starts_with("portal:") && prev.scope.kind == mini_contract::ScopeKind::Workspace && retain_rollout_record(state, key, rec).is_err() {
            return Err(MiniError::internal("Could not retain rollout rollback record."));
        }
    }
    if matches!(state.store.kv_compare_exchange(PROBATION_NS, key, Some(rec), None), Ok(true)) {
        if let Some(dir) = rec["previous"]["dir"].as_str() {
            apps::remove_unused_dir(state, std::path::Path::new(dir));
        }
    }
    Ok(())
}

/// End probations older than a day.
pub fn sweep(state: &HostState, now: i64) {
    if let Ok(keys) = state.store.kv_list(ROLLOUT_ROLLBACK_NS, "") {
        for key in keys {
            if let Ok(records) = rollout_records(state, &key) {
                if records.len() > 2 {
                    let _ = retain_rollout_record(state, &key, records.last().unwrap());
                }
            }
        }
    }
    for (k, r) in probation_records(state) {
        if now - r["at"].as_i64().unwrap_or(0) >= PROBATION_MS {
            let _ = finalise(state, &k, &r);
        }
    }
}

/// The host's own check that a freshly installed version can start: the files it names exist and are not empty.
pub fn start_check(app: &InstalledApp) -> Result<(), String> {
    for (what, rel) in [("screen", app.manifest.entry.ui.as_deref()), ("background code", app.manifest.entry.worker.as_deref())] {
        let Some(rel) = rel else { continue };
        match std::fs::metadata(app.dir.join(rel)) {
            Ok(m) if m.len() > 0 => {}
            Ok(_) => return Err(format!("its {what} ({rel}) is empty")),
            Err(_) => return Err(format!("its {what} ({rel}) is missing")),
        }
    }
    Ok(())
}

/// Put the previous version back (files, record and grants). Used when the new version fails to start.
/// Blocks while it waits for the failed version's terminals to exit: call it off the async runtime.
pub fn rollback(state: &HostState, app_id: &str, scope: &Scope, reason: &str) -> MiniResult<InstalledApp> {
    let lock = apps::app_lock(app_id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let key = probation_key(app_id, scope);
    let rec = state.store.kv_get(PROBATION_NS, &key)?.ok_or_else(|| MiniError::new(ErrorCode::Conflict, "There is no earlier version to go back to.").with_detail(json!({ "reason": "no_probation" })))?;
    let failed = state.store.app_get(app_id, scope)?.ok_or_else(|| MiniError::new(ErrorCode::Conflict, "There is no earlier version to go back to.").with_detail(json!({ "reason": "no_probation" })))?;
    rollback_locked(state, &failed, &key, &rec, reason)
}

fn rollback_record(state: &HostState, app_id: &str, scope: &Scope, reason: &str, rec: Value, expected: Option<&InstalledApp>) -> MiniResult<InstalledApp> {
    let lock = apps::app_lock(app_id);
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let failed = state.store.app_get(app_id, scope)?.ok_or_else(|| MiniError::new(ErrorCode::Conflict, "The app was removed before rollback."))?;
    if let Some(expected) = expected {
        if expected.version != failed.version || expected.sha256 != failed.sha256 || expected.source != failed.source || expected.installed_at != failed.installed_at {
            return Err(MiniError::new(ErrorCode::Conflict, "The app changed before rollback."));
        }
    }
    rollback_locked(state, &failed, &probation_key(app_id, scope), &rec, reason)
}

/// [`rollback`] of exactly `failed`, against the probation record `rec` read from `key`. The caller holds `apps::app_lock(&failed.id)`.
fn rollback_locked(state: &HostState, failed: &InstalledApp, key: &str, rec: &Value, reason: &str) -> MiniResult<InstalledApp> {
    let (app_id, scope) = (failed.id.as_str(), &failed.scope);
    let mut prev: InstalledApp = serde_json::from_value(rec["previous"].clone()).map_err(|e| MiniError::internal(format!("The earlier version could not be read: {e}")))?;
    prev.enabled = failed.enabled;
    prev.required = failed.required;
    if !prev.dir.is_dir() || apps::legacy_package_mismatch(state, &prev) {
        let _ = state.store.kv_compare_exchange(PROBATION_NS, key, Some(rec), None);
        return Err(MiniError::new(ErrorCode::Conflict, "The earlier package is missing or damaged.").with_detail(json!({ "reason": "previous_gone" })));
    }
    let to = failed.version.clone();
    // The failed version's code is about to be replaced: end the work it started first. If a terminal will not
    // close, the failed version stays installed and the probation stays, so the rollback can be asked for again;
    // its worker calls have been stopped and its terminals asked to close all the same.
    let current_grants: Vec<Grant> = state.store.grant_list(Some(app_id))?.into_iter().filter(|g| &g.scope == scope).collect();
    let mut grants: Vec<Grant> = serde_json::from_value(rec["grants"].clone()).map_err(|_| MiniError::internal("The previous grants could not be read."))?;
    let candidate_grants: Option<Vec<(String, String)>> = serde_json::from_value(rec["candidateGrants"].clone()).ok();
    let matching_candidate = rec["sha256"].as_str() == Some(failed.sha256.as_str()) && rec["installedAt"].as_i64() == Some(failed.installed_at);
    for grant in &mut grants {
        let matches: Vec<_> = current_grants.iter().filter(|g| g.capability == grant.capability).collect();
        let removed_by_update = matching_candidate && candidate_grants.as_ref().is_some_and(|gs| !gs.iter().any(|(_, cap)| cap == &grant.capability));
        if matches.is_empty() && !removed_by_update { grant.decision = mini_contract::RuleDecision::Deny; }
        for current in matches {
            if current.constraints != grant.constraints || current.decision == mini_contract::RuleDecision::Deny { grant.decision = mini_contract::RuleDecision::Deny; }
            else if current.decision == mini_contract::RuleDecision::Ask && grant.decision == mini_contract::RuleDecision::Allow { grant.decision = mini_contract::RuleDecision::Ask; }
            grant.expires_at = match (grant.expires_at, current.expires_at) { (Some(a), Some(b)) => Some(a.min(b)), (a, b) => a.or(b) };
        }
    }
    let mut required: Vec<(String, Value)> = prev.manifest.capabilities.iter().filter(|c| !AUTO_GRANTED.contains(&c.id.as_str())).map(|c| (c.id.clone(), Value::Object(c.constraints.clone()))).collect();
    if mini_contract::topbar_activities::has_triggers(&prev.manifest) { required.push((mini_contract::topbar_activities::CONSENT_ID.into(), json!({}))); }
    for (capability, constraints) in required {
        if !grants.iter().any(|g| g.capability == capability) {
            grants.push(Grant { id: new_id("gr"), app_id: app_id.into(), capability, constraints, scope: scope.clone(), decision: mini_contract::RuleDecision::Deny, granted_by: "user".into(), created_at: now_ms(), expires_at: None });
        }
    }
    apps::stop_owned_work(state, app_id, &failed.manifest.name, apps::Sweep::Fail)?;
    // The update moved the stored data: the earlier version can only have it back unchanged. If the new version has written to it
    // since, putting the old copy back would lose that work, so the rollback is refused and the new version stays. The data is
    // shared by every scope's copy (ruling 29): if a copy in another scope already reads the moved shape, going back would leave
    // that copy unable to open its data, so that is refused too.
    // Putting the data back holds off every other write to it until the earlier version is recorded, and it goes through the
    // migration journal: if Mini stops before the earlier version is recorded, the next start puts the moved data back and the
    // failed version stays; if it stops after, the next start records the earlier data version.
    let migration = rec.get("migration").filter(|m| !m.is_null()).cloned();
    let recorded = apps::migrate::recorded(state, app_id)?;
    if recorded > prev.manifest.data_version && !migration.as_ref().is_some_and(|m| m["from"].as_u64() == Some(prev.manifest.data_version as u64) && m["to"].as_u64() == Some(recorded as u64)) {
        return Err(MiniError::new(ErrorCode::Conflict, "The earlier version cannot read the current app data.").with_detail(json!({ "reason": "data_too_new" })));
    }
    let hold = migration.as_ref().map(|_| apps::migrate::Hold::new(state, app_id));
    let data_undo = match &migration {
        None => None,
        Some(m) => {
            let num = |k: &str| m[k].as_u64().unwrap_or(0) as u32;
            let (moved_from, moved_to) = (num("from"), num("to"));
            let pre = apps::migrate::prefix(app_id);
            let now_rows = state.store.kv_export_namespace_prefix(&pre)?;
            if Some(apps::migrate::digest(&now_rows).as_str()) != m["afterDigest"].as_str() {
                return Err(MiniError::new(
                    ErrorCode::Conflict,
                    format!(
                        "{} {to} has changed its data since it moved it, so going back to {} would lose that; {to} stays. Use {to}, or ask its developer for a fixed version.",
                        prev.manifest.name, prev.version
                    ),
                )
                .with_detail(json!({ "reason": "data_changed", "version": to, "kept": to })));
            }
            let other = state.store.app_list()?.into_iter().find(|a| a.id == app_id && &a.scope != scope && a.manifest.data_version > moved_from);
            if let Some(other) = other {
                return Err(MiniError::new(
                    ErrorCode::Conflict,
                    format!(
                        "{} {} in {} already reads the data {to} moved, so going back to {} would leave it unable to open the data; {to} stays.",
                        other.manifest.name,
                        other.version,
                        apps::scope_label(&other.scope),
                        prev.version
                    ),
                )
                .with_detail(json!({ "reason": "data_in_use", "version": to, "kept": to, "scope": other.scope })));
            }
            let before: Vec<mini_store::KvRow> = serde_json::from_value(m["before"].clone()).map_err(|e| MiniError::internal(format!("The earlier data could not be read: {e}")))?;
            apps::migrate::journal_write(
                state,
                &apps::migrate::JournalEntry {
                    kind: "rollback",
                    app_id,
                    scope,
                    version: &prev.version,
                    kept: Some(&to),
                    from: moved_to,
                    to: moved_from,
                    before: &now_rows,
                },
            )?;
            if let Err(e) = state.store.kv_restore_namespace_prefix(&pre, &before) {
                if let Err(why) = apps::migrate::restore(state, app_id, &now_rows, moved_to) {
                    return Err(MiniError::internal(format!("{}; {why}", e.message)));
                }
                return Err(e);
            }
            Some((now_rows, moved_from, moved_to))
        }
    };
    // Files, record, grants and the probation go back in one transaction, and only while `failed` is still the installed copy
    // and the probation record is the one read here.
    let probation = state.store.kv_get(PROBATION_NS, key)?;
    let expected_probation = probation.as_ref().map(|record| (PROBATION_NS, key, record));
    let restored = match state.store.app_rollback_if_unchanged(failed, &prev, &current_grants, &grants, expected_probation) {
        Ok(true) => Ok(prev.clone()),
        Ok(false) => Err(MiniError::new(ErrorCode::Conflict, "This installation changed before it could be rolled back.")),
        Err(e) => Err(e),
    };
    let prev = match restored {
        Ok(prev) => prev,
        Err(e) => {
            // The failed version is still the installed one: give it back the data it moved. If that also fails the journal
            // stays and the next start puts it back; the error says so.
            if let Some((rows, _, moved_to)) = &data_undo {
                if let Err(why) = apps::migrate::restore(state, app_id, rows, *moved_to) {
                    return Err(MiniError::internal(format!("{}; {why}", e.message)));
                }
            }
            return Err(e);
        }
    };
    if let Some((_, moved_from, _)) = &data_undo {
        apps::migrate::finish(state, app_id, *moved_from);
    }
    drop(hold);
    if failed.dir != prev.dir {
        apps::remove_unused_dir(state, &failed.dir);
    }
    let msg = if reason == "the Portal rolled back the rollout" {
        format!("The Portal rolled back {} {to}, so {} is back.", prev.manifest.name, prev.version)
    } else {
        format!("{} {to} could not start ({reason}), so {} is back.", prev.manifest.name, prev.version)
    };
    history_push(state, app_id, json!({ "at": now_ms(), "from": to, "to": prev.version, "via": rec["via"], "result": "rolled-back", "added": [], "error": reason }));
    note_error(state, app_id, &to, &msg);
    state.log(&Actor::System, Some(app_id), "app.update.rolledback", None, msg.clone(), "error", json!({ "from": to, "to": prev.version, "reason": reason }), None, None);
    state.emit(Event::new("apps.changed", json!({ "appId": app_id, "change": "installed" })));
    Ok(prev)
}

/// Accept a startup report for the exact installation the shell opened.
/// Blocks while a rollback waits for the failed version's terminals to exit: call it off the async runtime.
pub fn report_started(state: &HostState, app_id: &str, scope: &Scope, sha256: &str, installed_at: i64, ok: bool, error: Option<&str>) -> MiniResult<Value> {
    let lock = apps::app_lock(app_id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let key = probation_key(app_id, scope);
    let Some(rec) = state.store.kv_get(PROBATION_NS, &key)? else { return Ok(json!({ "probation": false })) };
    let Some(failed) = state.store.app_get(app_id, scope)?.filter(|app| app.sha256 == sha256 && app.installed_at == installed_at) else {
        return Ok(json!({ "probation": false }));
    };
    if rec["sha256"].as_str() != Some(sha256) || rec["installedAt"].as_i64() != Some(installed_at) {
        return Ok(json!({ "probation": false }));
    }
    if ok {
        // An iframe handshake does not exercise the app's UI or worker, so keep the rollback window.
        return Ok(json!({ "probation": true, "kept": rec["to"] }));
    }
    let prev = rollback_locked(state, &failed, &key, &rec, error.unwrap_or("it did not start"))?;
    Ok(json!({ "probation": false, "rolledBack": true, "version": prev.version }))
}

// ---------------------------------------------------------------- per-app extras for GET /apps/{id}

/// Listing material of the installed package (`listing/listing.json`), with screenshot URLs.
pub fn installed_listing(app: &InstalledApp) -> Value {
    let Ok(raw) = std::fs::read(app.dir.join("listing/listing.json")) else { return Value::Null };
    let Ok(l) = serde_json::from_slice::<Value>(&raw) else { return Value::Null };
    with_urls(&app.id, &l)
}

pub fn app_extras(state: &HostState, ctx: &Context, app: &InstalledApp) -> Value {
    let eff = policy::effective(state, ctx);
    let manifest = serde_json::to_value(&app.manifest).unwrap_or(Value::Null);
    let mut listing = installed_listing(app);
    if listing.is_null() {
        // Installed from the bundled catalogue before screenshots were added to it: the catalogue's listing is the same material.
        listing = local_entries().into_iter().find(|e| e["packageId"] == json!(app.id)).map(|e| e["listing"].clone()).unwrap_or(Value::Null);
    }
    json!({
        "kind": kind_of(&manifest),
        "listing": listing,
        "updatePolicy": effective_policy(state, &eff, &app.id).to_json(),
        "updateHistory": history(state, &app.id),
        "updatePinned": pin_of(&eff, &app.id),
        "updateError": last_error(state, &app.id).filter(|e| e["version"] != json!(app.version)).map(|e| json!({ "message": e["message"], "at": e["at"], "version": e["version"] })),
    })
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rollout_snapshot_survives_expired_probation() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().build().unwrap();
        let state = &host.state;
        let scope = Scope { kind: mini_contract::ScopeKind::Workspace, id: Some("account/workspace".into()) };
        let old_dir = state.packages_dir().join("example/1");
        let new_dir = state.packages_dir().join("example/2");
        std::fs::create_dir_all(&old_dir).unwrap();
        std::fs::write(old_dir.join(".sha256"), "").unwrap();
        std::fs::create_dir_all(&new_dir).unwrap();
        let mut prev = InstalledApp { id: "example".into(), version: "1".into(), manifest: Default::default(), scope: scope.clone(), enabled: true, required: false, source: "portal:account".into(), sha256: String::new(), installed_at: 0, dir: old_dir.clone() };
        prev.manifest.capabilities.push(mini_contract::CapabilityRequest { id: "host.process".into(), reason: String::new(), constraints: Map::new() });
        let mut current = prev.clone();
        current.version = "2".into();
        current.dir = new_dir;
        current.enabled = false;
        current.required = true;
        state.store.app_upsert(&current).unwrap();
        let grant = Grant { id: "grant".into(), app_id: "example".into(), capability: "net.fetch".into(), constraints: json!({}), scope: scope.clone(), decision: mini_contract::RuleDecision::Allow, granted_by: "user".into(), created_at: 0, expires_at: None };
        state.store.grant_insert(&grant).unwrap();
        on_updated(state, &prev, &current, &[grant.clone()], &[grant], &UpdateInfo { from: "1".into(), added: vec![], via: "click".into() }, None).unwrap();
        state.store.grants_delete_for_app("example", Some(&scope)).unwrap();
        let mut stale = current.clone();
        stale.version = "different".into();
        assert!(!state.store.app_rollback_if_unchanged(&stale, &prev, &[], &[], None).unwrap());
        assert_eq!(state.store.app_get("example", &scope).unwrap().unwrap().version, "2");
        sweep(state, now_ms() + PROBATION_MS + 1);
        assert!(probation_list(state).is_empty());
        assert!(old_dir.is_dir());
        assert_eq!(report_started(state, "example", &scope, &current.sha256, current.installed_at, false, None).unwrap()["probation"], false);
        let rec = rollout_records(state, &probation_key("example", &scope)).unwrap().remove(0);
        let restored = rollback_record(state, "example", &scope, "the Portal rolled back the rollout", rec, Some(&current)).unwrap();
        assert_eq!(restored.version, "1");
        assert!(!restored.enabled);
        assert!(restored.required);
        assert_eq!(state.store.app_get("example", &scope).unwrap().unwrap().version, "1");
        let grants = state.store.grant_list(Some("example")).unwrap();
        assert!(grants.iter().any(|g| g.capability == "net.fetch" && g.decision == mini_contract::RuleDecision::Deny));
        assert!(grants.iter().any(|g| g.capability == "host.process" && g.decision == mini_contract::RuleDecision::Deny));
    }

    #[test]
    fn added_permissions_are_new_capabilities_and_wider_limits() {
        let v1 = json!({ "capabilities": [{"id": "storage.kv"}, {"id": "net.fetch", "hosts": ["a.test"]}, {"id": "host.fs", "roots": ["${workspace}"], "mode": "r"}] });
        let same = json!({ "capabilities": [{"id": "storage.kv"}, {"id": "net.fetch", "hosts": ["a.test"]}, {"id": "host.fs", "roots": ["${workspace}"], "mode": "r"}, {"id": "notify"}] });
        assert!(permissions_added(&v1, &same).is_empty(), "automatic capabilities never count");
        let fewer = json!({ "capabilities": [{"id": "net.fetch", "hosts": []}] });
        assert!(permissions_added(&v1, &fewer).is_empty(), "a smaller list is not an addition");
        let new_cap = json!({ "capabilities": [{"id": "storage.kv"}, {"id": "host.pty"}] });
        let a = permissions_added(&v1, &new_cap);
        assert_eq!(a.len(), 1);
        assert_eq!(a[0]["id"], "host.pty");
        assert_eq!(a[0]["change"], "new");
        let wider = json!({ "capabilities": [{"id": "net.fetch", "hosts": ["a.test", "b.test"], "reason": "Sync"}] });
        let a = permissions_added(&v1, &wider);
        assert_eq!(a[0]["change"], "wider");
        assert_eq!(a[0]["reason"], "Sync");
        let rw = json!({ "capabilities": [{"id": "host.fs", "roots": ["${workspace}"], "mode": "rw"}] });
        assert_eq!(permissions_added(&v1, &rw)[0]["id"], "host.fs");
        let ro = json!({ "capabilities": [{"id": "host.fs", "roots": ["${workspace}"], "mode": "r"}] });
        assert!(permissions_added(&v1, &ro).is_empty());
    }

    #[test]
    fn kind_falls_back_to_the_design_table() {
        assert_eq!(kind_of(&json!({"views": [{"slots": ["pane"]}]})), "app");
        assert_eq!(kind_of(&json!({"engine": {"family": "chromium"}, "views": []})), "pack");
        assert_eq!(kind_of(&json!({"webExtension": {"x": 1}})), "extension");
        assert_eq!(kind_of(&json!({"extends": [{"app": "a"}], "views": []})), "plugin");
        assert_eq!(kind_of(&json!({"views": [], "actions": [{"id": "a"}], "entry": {"worker": "worker.js"}})), "service");
        assert_eq!(kind_of(&json!({"kind": "service", "views": [{"slots": ["pane"]}]})), "service", "a declared kind wins");
    }

    #[test]
    fn policy_names_round_trip() {
        for p in [Policy::Click, Policy::AutoSafe, Policy::Off] {
            assert_eq!(Policy::parse(p.as_str()), Some(p));
        }
        assert_eq!(Policy::parse("always"), None);
    }
}
