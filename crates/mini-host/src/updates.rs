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
//!   check, or the shell reporting through `POST /apps/{id}/started`), the old version is restored with its grants. The person
//!   can ask for the same thing in that time (`POST /apps/{id}/rollback`), and it is recorded as their choice.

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

/// Store reads made by this module (counted in tests only: the `/catalog` and `/updates` read bench).
#[cfg(test)]
static KV_READS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
/// Work done per catalogue request (counted in tests only, read by the bench): entries decorated, `kind_of` derivations and
/// typed manifests converted to JSON.
#[cfg(test)]
static DECORATED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
#[cfg(test)]
static KINDS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
#[cfg(test)]
static MANIFEST_TO_JSON: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
fn kv_read(state: &HostState, ns: &str, key: &str) -> MiniResult<Option<Value>> {
    #[cfg(test)]
    KV_READS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    state.store.kv_get(ns, key)
}

pub fn person_policy(state: &HostState, app_id: &str) -> Option<Policy> {
    kv_read(state, POLICY_NS, app_id).ok().flatten().and_then(|v| v.as_str().and_then(Policy::parse))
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
    effective_with(eff, || person_policy(state, app_id))
}

/// [`effective_policy`] with the person's choice from `person` (read only when the organisation does not decide).
fn effective_with(eff: &policy::Effective, person: impl FnOnce() -> Option<Policy>) -> EffectivePolicy {
    if let Some(org) = policy::apps_auto_update(eff).and_then(|s| Policy::parse(&s)) {
        return EffectivePolicy { value: org, source: "org", locked: true };
    }
    match person() {
        Some(p) => EffectivePolicy { value: p, source: "person", locked: false },
        None => EffectivePolicy { value: Policy::Click, source: "default", locked: false },
    }
}

/// The per-app rows [`decorate`] reads, loaded for a whole catalogue in two prefix reads instead of two reads per entry.
/// `None` (the read failed, e.g. one row does not open) falls back to reading each key, which tolerates a bad row.
#[derive(Default)]
struct Known {
    policies: Option<std::collections::HashMap<String, Value>>,
    errors: Option<std::collections::HashMap<String, Value>>,
}

impl Known {
    fn load(state: &HostState) -> Known {
        let all = |ns| {
            #[cfg(test)]
            KV_READS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            state.store.kv_get_prefix(ns, "").ok().map(|rows| rows.into_iter().collect())
        };
        Known { policies: all(POLICY_NS), errors: all(ERROR_NS) }
    }
    fn policy(&self, state: &HostState, app_id: &str) -> Option<Policy> {
        match &self.policies {
            Some(m) => m.get(app_id).and_then(|v| v.as_str().and_then(Policy::parse)),
            None => person_policy(state, app_id),
        }
    }
    fn error(&self, state: &HostState, app_id: &str) -> Option<Value> {
        match &self.errors {
            Some(m) => m.get(app_id).cloned(),
            None => last_error(state, app_id),
        }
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

/// Constraints that only add reach: without one the capability reaches less, or nothing. Every other key an installed version had is a limit,
/// a word this Mini does not know included, so a version without it reaches further.
const REACHES_LESS_WITHOUT: &[&str] = &["actions", "apps", "as", "askLocal", "commands", "create", "fields", "hosts", "kinds", "manage", "mode", "privacy", "team"];
/// Flags that hold a capability back while they are `true`; left out is as wide as `false`.
const HOLDS_BACK: &[&str] = &["confined", "publicOnly"];

/// `roots` as the capability reads them (mini-caps `Roots::from_constraints`): left out is the workspace folder for `host.fs` and
/// `host.git`, and every folder (`None`) for `host.process`.
fn roots_of(id: &str, constraints: &Map<String, Value>) -> Option<Vec<Value>> {
    match constraints.get("roots").filter(|v| !v.is_null()) {
        Some(Value::Array(a)) => Some(a.clone()),
        Some(one) => Some(vec![one.clone()]),
        None if id == "host.process" => None,
        None => Some(vec![json!("${workspace}")]),
    }
}

/// Does capability `id` with the limits `next` reach nothing that it did not with `prev`?
fn limits_within(id: &str, prev: &Map<String, Value>, next: &Map<String, Value>) -> bool {
    // `actions.invoke`'s `actions` narrows: absent is every action, so it is compared on its own terms.
    let scope = mini_contract::invoke_scope::KEY;
    let scoped = id == "actions.invoke";
    if scoped && !mini_contract::invoke_scope::within(prev.get(scope), next.get(scope)) {
        return false;
    }
    if matches!(id, "host.fs" | "host.git" | "host.process") {
        let within = match (roots_of(id, prev), roots_of(id, next)) {
            (None, _) => true,
            (Some(_), None) => false,
            (Some(p), Some(n)) => n.iter().all(|r| p.contains(r)),
        };
        if !within {
            return false;
        }
    }
    let on = |c: &Map<String, Value>, flag: &str| c.get(flag) == Some(&Value::Bool(true));
    if HOLDS_BACK.iter().any(|flag| on(prev, flag) && !on(next, flag)) {
        return false;
    }
    let compared = |k: &str| k != "roots" && !HOLDS_BACK.contains(&k) && !(scoped && k == scope);
    let dropped = prev.iter().any(|(k, v)| compared(k) && !v.is_null() && !REACHES_LESS_WITHOUT.contains(&k.as_str()) && next.get(k).is_none_or(Value::is_null));
    !dropped && next.iter().filter(|(k, _)| compared(k)).all(|(k, v)| (k == "mode" && v == "r") || constraint_within(prev.get(k), v))
}

/// The line of an update whose actions would be asked about less (`added[].id`). Not a capability: no app declares it, and no grant holds it.
pub const ASKS_LESS_ID: &str = "agent.asks";
const ASKS_LESS_LABEL: &str = "Fewer questions from your agent";

/// The actions, by the names the person knows them under, that an agent could run with fewer questions in `next` than in `prev`: one that says
/// it does less harm than before (a `destructive` one now `none` runs even in read-only mode), one no longer asked every time, and one that no
/// longer says it reads sealed content. The word is the app's own, so a version that takes it back is shown before it is believed. A new action
/// is not compared: it is as new to the person as any other part of the update.
pub(crate) fn asks_less(prev: &mini_contract::Manifest, next: &mini_contract::Manifest) -> Vec<String> {
    let sealed = |a: &mini_contract::ActionDef| a.reads.as_deref() == Some("sealed");
    prev.actions
        .iter()
        .filter_map(|was| next.actions.iter().find(|a| a.id == was.id).map(|now| (was, now)))
        .filter(|(was, now)| now.side_effect < was.side_effect || (was.asks.is_some() && now.asks.is_none()) || (sealed(was) && !sealed(now)))
        .map(|(was, _)| was.title.clone())
        .collect()
}

/// The [`ASKS_LESS_ID`] line for these actions.
fn asks_less_line(actions: &[String]) -> Value {
    json!({ "id": ASKS_LESS_ID, "label": ASKS_LESS_LABEL, "reason": actions.join(", "), "change": "new" })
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
/// trusted with background work (AK11) and with what their actions say of themselves. For any other app, actions an agent would be asked
/// about less ([`asks_less`]) are one line, and alerts or background work that CHANGED since the installed version are
/// asked about again (new ones already are: the alerts line is a capability line, see `caps_of`); unchanged ones keep the answer.
pub(crate) fn added_for(prev: &InstalledApp, next: &Value) -> Vec<Value> {
    let mut added = permissions_added(&serde_json::to_value(&prev.manifest).unwrap_or(Value::Null), next);
    if crate::apps::is_first_party(prev) {
        added.retain(|a| a["id"] != mini_contract::topbar_activities::CONSENT_ID);
        return added;
    }
    if let Ok(m) = mini_contract::Manifest::deserialize(next) {
        let alerts = mini_contract::topbar_activities::CONSENT_ID;
        let had_alerts = mini_contract::topbar_activities::has_triggers(&prev.manifest);
        if had_alerts && crate::apps::alerts_new_or_changed(Some(&prev.manifest), &m) && !added.iter().any(|a| a["id"] == alerts) {
            let reason = Some(mini_contract::topbar_activities::consent_reason(&m)).filter(|s| !s.is_empty());
            added.push(json!({ "id": alerts, "label": mini_contract::topbar_activities::CONSENT_LABEL, "reason": reason, "change": "wider" }));
        }
        let less = asks_less(&prev.manifest, &m);
        if !less.is_empty() {
            added.push(asks_less_line(&less));
        }
        if crate::apps::background_new_or_changed(Some(&prev.manifest), &m) {
            let change = if prev.manifest.background.is_some() { "wider" } else { "new" };
            added.push(json!({ "id": "background", "label": "Works in the background (stays off until you turn it on)", "reason": Value::Null, "change": change }));
        }
    }
    added
}

/// The permissions `next` asks for that `prev` did not: a capability that is new, or one whose limits grew (more hosts, more
/// folders, a wider mode, a limit left out). Capabilities Mini grants automatically never count. `[{id, label, reason, change: new|wider}]`.
pub fn permissions_added(prev: &Value, next: &Value) -> Vec<Value> {
    let old = caps_of(prev);
    caps_of(next)
        .into_iter()
        .filter(|(id, _, _)| !AUTO_GRANTED.contains(&id.as_str()))
        .filter_map(|(id, constraints, reason)| {
            let change = match old.iter().find(|(o, _, _)| *o == id) {
                None => "new",
                Some((_, prev_c, _)) => {
                    if limits_within(&id, prev_c, &constraints) {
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
    #[cfg(test)]
    KINDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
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
        "whatsNew": l["whatsNew"], "needs": crate::listing::clean_needs(&l["needs"]), "screenshots": shots,
    })
}

/// The entries of the catalogue bundled with Mini, as they were built before the cache: works with no network.
fn local_entries() -> Vec<Value> {
    apps::parse_local_catalog()
        .into_iter()
        .map(|p| {
            #[cfg(test)]
            MANIFEST_TO_JSON.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let l = p.listing;
            let mut v = json!({
                "packageId": l.package_id,
                "version": l.version,
                "name": p.manifest.name,
                "publisher": p.manifest.publisher.name,
                "description": p.manifest.description,
                "icon": format!("/api/v1/apps/{}/icon", l.package_id),
                "iconLayers": crate::apps::icon_layer_count(&p.manifest),
                "category": p.manifest.category,
                "scopeKind": "public",
                "scopeId": null,
                "availability": "available",
                "sha256": l.sha256,
                "manifest": p.manifest,
                "source": "local",
            });
            if let Some(listing) = &p.library {
                v["listing"] = with_urls(&l.package_id, listing);
            }
            v
        })
        .collect()
}

/// The bundled entries with everything that does not depend on the request or the context, built once per process: the
/// manifest as JSON, the listing with its screenshot URLs, `kind`, `extends` and the flattened listing fields. Installed
/// state, pins, policy, suggestions, errors and widgets are added per request (`decorate_flat`), on a clone.
fn local_prepared() -> &'static [Value] {
    static CACHE: std::sync::OnceLock<Vec<Value>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| {
        let mut entries = local_entries();
        for e in &mut entries {
            flatten_listing(e);
            e["widgets"] = json!(mini_contract::widgets::catalog_widgets(&e["manifest"]));
        }
        entries
    })
}

/// The name of an app in Mini's own catalogue, whether it is installed or not.
pub(crate) fn bundled_name(id: &str) -> Option<&'static str> {
    local_prepared().iter().find(|e| e["packageId"].as_str() == Some(id)).and_then(|e| e["name"].as_str())
}

/// Whether one of Mini's own apps goes by this name.
pub(crate) fn is_bundled_name(name: &str) -> bool {
    let name = name.to_lowercase();
    local_prepared().iter().any(|e| e["name"].as_str().is_some_and(|n| n.to_lowercase() == name))
}

/// The connected portals' entries (fail-soft per portal), with the screenshot URLs filled in. Never cached: they depend on
/// the network, the account and the context.
async fn portal_entries(state: &S, ctx: &Context, q: Option<&str>) -> Vec<Value> {
    let mut read = portal::catalog(state, ctx, q).await;
    add_listing_urls(&mut read.entries);
    read.entries
}

fn add_listing_urls(out: &mut [Value]) {
    for v in out {
        if let Some(l) = v.get("listing").cloned().filter(Value::is_object) {
            let pid = v["packageId"].as_str().unwrap_or_default().to_string();
            v["listing"] = with_urls(&pid, &l);
        }
    }
}

/// Flatten `listing` into the fields of a catalogue entry (`summary`, `keywords`, `screenshots`, `whatsNew`) and add `kind` and
/// `extends` when the entry has no such key (a value mini-contract already put there wins, even `null`). Reads the manifest in
/// place: indexing a missing key yields `null` and inserts nothing.
fn flatten_listing(v: &mut Value) {
    let obj = v.as_object_mut().expect("entry is an object");
    let null = Value::Null;
    let manifest = obj.get("manifest").unwrap_or(&null);
    let kind = (!obj.contains_key("kind")).then(|| json!(kind_of(manifest)));
    let extends = (!obj.contains_key("extends")).then(|| manifest["extends"].clone());
    let l = obj.get("listing").unwrap_or(&null);
    let summary = l["summary"].clone();
    let keywords = if l["keywords"].is_array() { l["keywords"].clone() } else { json!([]) };
    let screenshots = if l["screenshots"].is_array() { l["screenshots"].clone() } else { json!([]) };
    let whats_new = l["whatsNew"].clone();
    if let Some(k) = kind {
        obj.insert("kind".into(), k);
    }
    if let Some(e) = extends {
        obj.insert("extends".into(), e);
    }
    obj.insert("summary".into(), summary);
    obj.insert("keywords".into(), keywords);
    obj.insert("screenshots".into(), screenshots);
    obj.insert("whatsNew".into(), whats_new);
}

/// Add what the Library needs to one catalogue entry for this context: installed state, the update on offer (with the org's
/// pin applied), the permissions it adds, the policy in force, `kind`, `extends`, screenshots and `whatsNew`.
pub fn decorate(state: &HostState, eff: &policy::Effective, visible: &[InstalledApp], suggested: bool, mut v: Value) -> Value {
    flatten_listing(&mut v);
    decorate_flat(state, eff, visible, suggested, v, &Known::default())
}
/// `{version, blockedAt}` when the installed copy is a version this entry's portal names in `blockedVersions` (the portal
/// operator blocked it everywhere), else `null`. Only an installed copy from that same portal counts: a bundled or dev copy
/// with the same number is not the blocked package. The Library card shows it as Blocked; who blocked it is never sent.
fn blocked_installed(v: &Value, installed: Option<&InstalledApp>) -> Value {
    let Some(app) = installed else { return Value::Null };
    if v["source"].as_str() != Some(app.source.as_str()) {
        return Value::Null;
    }
    v["blockedVersions"].as_array().into_iter().flatten()
        .find(|b| b["version"].as_str() == Some(app.version.as_str()))
        .map(|b| json!({"version": app.version, "blockedAt": b["blockedAt"]}))
        .unwrap_or(Value::Null)
}
/// [`decorate`] for an entry that `flatten_listing` already ran on (a clone of a cached local entry, or a portal entry).
fn decorate_flat(state: &HostState, eff: &policy::Effective, visible: &[InstalledApp], suggested: bool, mut v: Value, known: &Known) -> Value {
    #[cfg(test)]
    DECORATED.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let pid = v["packageId"].as_str().unwrap_or_default().to_string();
    let installed = visible.iter().find(|a| a.id == pid);
    v["installed"] = json!(installed.is_some());
    v["installedVersion"] = json!(installed.map(|a| a.version.clone()));
    v["blocked"] = blocked_installed(&v, installed);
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
    let pol = effective_with(eff, || known.policy(state, &pid));
    v["updatePolicy"] = pol.to_json();
    let added = match installed {
        Some(a) if newer && allowed => added_for(a, &v["manifest"]),
        _ => Vec::new(),
    };
    v["permissionsAdded"] = json!(added);
    // The widgets an app offers, with previews, so the Widget Gallery can show them before install (AK8).
    // Local bundled entries precompute this once in `local_prepared()`.
    if !v.get("widgets").is_some_and(Value::is_array) {
        v["widgets"] = json!(mini_contract::widgets::catalog_widgets(&v["manifest"]));
    }
    let failed = known.error(state, &pid).filter(|e| e["version"] == v["version"]);
    // The person went back from this very version: still on offer, never by itself (`auto_tick`).
    v["updateDeclined"] = json!(failed.as_ref().is_some_and(|e| !is_failure(e)));
    v["updateError"] = failed.filter(is_failure).map(|e| json!({ "message": e["message"], "at": e["at"] })).unwrap_or(Value::Null);
    v
}

// ---------------------------------------------------------------- what is on offer

/// One entry per installed app that the catalogue has a newer version of (the newest of local and portal entries).
pub fn offers(state: &HostState, eff: &policy::Effective, entries: &[Value]) -> Vec<Value> {
    let _ = eff;
    let seen = kv_read(state, SEEN_NS, "all").ok().flatten().unwrap_or(json!({}));
    offers_seen(entries, &seen)
}
/// [`offers`] with `firstSeenAt` taken from `seen` (the `core:update-seen` map).
fn offers_seen(entries: &[Value], seen: &Value) -> Vec<Value> {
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
                "declined": e["updateDeclined"],
                "firstSeenAt": seen[pid]["at"],
            })
        })
        .collect()
}

/// Remember when each offered version was first seen (the 12-hour delay of `auto-safe` counts from there) and forget what is no
/// longer on offer. Returns the map as written.
pub fn record_seen(state: &HostState, offers: &[Value], now: i64) -> Value {
    let mut seen = kv_read(state, SEEN_NS, "all").ok().flatten().and_then(|v| v.as_object().cloned()).unwrap_or_default();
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
    after
}

/// What is on offer, recorded as seen, with `firstSeenAt` including the versions seen just now: one read of the seen map
/// (and a write when it changed). Also returns that map.
fn offers_recorded(state: &HostState, entries: &[Value], now: i64) -> (Vec<Value>, Value) {
    let mut list = offers_seen(entries, &Value::Null);
    let seen = record_seen(state, &list, now);
    for o in &mut list {
        let at = seen[o["appId"].as_str().unwrap_or_default()]["at"].clone();
        o["firstSeenAt"] = at;
    }
    (list, seen)
}

/// The installed apps take the name and icon that is listed for them now (`app_look.rs`).
fn follow_looks(state: &HostState, ctx: &Context, entries: &[Value]) {
    if let Ok(visible) = apps::visible_apps(state, ctx) {
        crate::app_look::follow(state, &visible, entries);
    }
}

/// `GET /api/v1/updates`: what is on offer now, and the new versions still on probation.
pub async fn list(state: &S, ctx: &Context) -> MiniResult<Value> {
    let now = now_ms();
    let entries = prepared(state, ctx, None, Want::Installed, CatalogFetch::Live).await?;
    let (st, ctx) = (state.clone(), ctx.clone());
    tokio::task::spawn_blocking(move || {
        follow_looks(&st, &ctx, &entries);
        let probation = sweep_and_probation(&st, now);
        let (list, _) = offers_recorded(&st, &entries, now);
        json!({ "updates": list, "probation": probation, "checkedAt": now })
    })
    .await
    .map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))
}

/// Which catalogue entries a caller needs. Applied before an entry is cloned or decorated.
enum Want {
    /// `/catalog`.
    All,
    /// `/updates` and `auto_tick`: entries of apps installed (visible) here. The callers keep only installed entries anyway.
    Installed,
    /// One app's entries (applying its update).
    Id(String),
}

/// How `/api/v1/catalog` should source remote portal entries.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CatalogFetch {
    /// Strictly live portal check (concurrent across accounts; always refreshes SWR cache).
    Live,
    /// Stale-while-revalidate interactive read (serves cached portal snapshots in <1 ms, revalidates stale in background).
    Swr,
    /// Instant local-only bundled entries without waiting on remote portals.
    LocalOnly,
}

/// The catalogue decorated for `ctx` (what `/catalog` serves, before its text filter): the bundled entries, then the portals'.
pub async fn prepared_entries(state: &S, ctx: &Context, q: Option<&str>) -> MiniResult<Vec<Value>> {
    prepared(state, ctx, q, Want::All, CatalogFetch::Live).await
}
pub(crate) async fn prepared_entries_mode(state: &S, ctx: &Context, q: Option<&str>, mode: CatalogFetch) -> MiniResult<Vec<Value>> {
    prepared(state, ctx, q, Want::All, mode).await
}
/// Update coverage for the visible installed apps, measured by the same catalogue reads that supply offers.
#[allow(dead_code)]
pub(crate) async fn prepared_entries_with_status(state: &S, ctx: &Context, q: Option<&str>) -> MiniResult<(Vec<Value>, Vec<Value>)> {
    prepared_entries_with_status_mode(state, ctx, q, CatalogFetch::Live).await
}
pub(crate) async fn prepared_entries_with_status_mode(state: &S, ctx: &Context, q: Option<&str>, mode: CatalogFetch) -> MiniResult<(Vec<Value>, Vec<Value>)> {
    let mut read = match mode {
        CatalogFetch::Live => portal::catalog(state, ctx, q).await,
        CatalogFetch::Swr => portal::catalog_swr(state, ctx, q).await,
        CatalogFetch::LocalOnly => portal::CatalogRead::default(),
    };
    if !read.entries.is_empty() {
        add_listing_urls(&mut read.entries);
        apply_rollout_rollbacks(state, ctx, &mut read.entries).await?;
    }
    let (state, ctx) = (state.clone(), ctx.clone());
    tokio::task::spawn_blocking(move || {
        let visible = apps::visible_apps(&state, &ctx)?;
        let unchecked = if mode == CatalogFetch::LocalOnly {
            Vec::new()
        } else {
            visible
                .iter()
                .filter(|app| {
                    app.source
                        .strip_prefix("portal:")
                        .is_some_and(|account| !read.checked_accounts.contains(account))
                })
                .map(|app| json!({"id": app.id, "name": app.manifest.name}))
                .collect()
        };
        let entries = decorate_visible(&state, &ctx, read.entries, &Want::All, &visible)?;
        Ok((entries, unchecked))
    })
    .await
    .map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))?
}
/// [`prepared_entries`], keeping only what `want` asks for. The portal requests run here; the store reads, the clones of the
/// cached local entries and the decoration run on the blocking pool, not on a tokio worker.
async fn prepared(state: &S, ctx: &Context, q: Option<&str>, want: Want, mode: CatalogFetch) -> MiniResult<Vec<Value>> {
    let mut portal = match mode {
        CatalogFetch::Live => portal_entries(state, ctx, q).await,
        CatalogFetch::Swr => {
            let mut entries = portal::catalog_swr(state, ctx, q).await.entries;
            add_listing_urls(&mut entries);
            entries
        }
        CatalogFetch::LocalOnly => Vec::new(),
    };
    if !portal.is_empty() {
        apply_rollout_rollbacks(state, ctx, &mut portal).await?;
    }
    let (state, ctx) = (state.clone(), ctx.clone());
    tokio::task::spawn_blocking(move || decorate_all(&state, &ctx, portal, &want)).await.map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))?
}
fn decorate_all(state: &HostState, ctx: &Context, portal: Vec<Value>, want: &Want) -> MiniResult<Vec<Value>> {
    let visible = apps::visible_apps(state, ctx)?;
    decorate_visible(state, ctx, portal, want, &visible)
}
fn decorate_visible(state: &HostState, ctx: &Context, portal: Vec<Value>, want: &Want, visible: &[InstalledApp]) -> MiniResult<Vec<Value>> {
    let suggestions = kv_read(state, "core:suggestions", &ctx.workspace)?.unwrap_or(json!([]));
    let eff = policy::effective(state, ctx);
    Ok(decorate_entries(state, &eff, visible, &suggestions, local_prepared(), portal, want))
}
/// Decorate the cached `local` entries that `want` keeps (each cloned once, then decorated) and the `portal` entries it keeps
/// (flattened, then decorated), in that order.
fn decorate_entries(state: &HostState, eff: &policy::Effective, visible: &[InstalledApp], suggestions: &Value, local: &[Value], portal: Vec<Value>, want: &Want) -> Vec<Value> {
    let known = Known::load(state);
    let keep = |v: &Value| {
        let pid = v["packageId"].as_str().unwrap_or_default();
        match want {
            Want::All => true,
            Want::Installed => visible.iter().any(|a| a.id == pid),
            Want::Id(id) => v["packageId"].as_str() == Some(id.as_str()),
        }
    };
    let decorate = |v: Value| {
        let pid = v["packageId"].as_str().unwrap_or_default().to_string();
        let suggested = suggestions.as_array().map(|a| a.iter().any(|x| x["packageId"] == pid)).unwrap_or(false);
        decorate_flat(state, eff, visible, suggested, v, &known)
    };
    let mut out: Vec<Value> = local.iter().filter(|v| keep(v)).map(|v| decorate(v.clone())).collect();
    out.extend(portal.into_iter().filter(|v| keep(v)).map(|mut v| {
        flatten_listing(&mut v);
        decorate(v)
    }));
    out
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
                Some(rec) => rollback_record(state, id, &app.scope, Because::Portal, rec, Some(app)).map(|_| ()),
                None => match recover_rollout_version(state, account, app, from).await {
                    Ok(rec) => {
                        let fresh = rec["fresh"].as_bool().unwrap_or(false);
                        let dir = serde_json::from_value::<InstalledApp>(rec["previous"].clone()).ok().map(|app| app.dir);
                        let result = rollback_record(state, id, &app.scope, Because::Portal, rec, Some(app)).map(|_| ());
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
    previous.manifest = pkg.manifest.into();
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

pub struct PortalUpdateReview {
    pub context: Context,
    previous_sha256: String,
    previous_installed_at: i64,
}

pub(crate) fn stale_portal_review() -> MiniError {
    MiniError::new(ErrorCode::Conflict, "This update can’t be confirmed. The offer, workspace, or installed app changed. Check for updates and open a new review.")
        .with_detail(json!({ "reason": "update_review_offer_changed" }))
}

impl PortalUpdateReview {
    pub(crate) fn matches_install(&self, previous: &InstalledApp) -> bool {
        previous.sha256 == self.previous_sha256 && previous.installed_at == self.previous_installed_at
    }
}


/// Install the new package over the installed one in `scope`, or open the review when it adds permissions.
/// `auto`: the host is updating on its own (`auto-safe`): an update that needs the review is never installed.
pub fn begin_update(state: &HostState, bytes: Vec<u8>, scope: Scope, source: &str, auto: bool) -> MiniResult<UpdateOutcome> {
    begin_update_in_context(state, bytes, scope, source, auto, None)
}

fn begin_update_in_context(
    state: &HostState, bytes: Vec<u8>, scope: Scope, source: &str, auto: bool, context: Option<Context>,
) -> MiniResult<UpdateOutcome> {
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
        asks_less: if apps::is_first_party(&prev) { vec![] } else { asks_less(&prev.manifest, &pkg.manifest) },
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
        portal_update: context.filter(|_| source.starts_with("portal:")).map(|context| PortalUpdateReview {
            context, previous_sha256: prev.sha256, previous_installed_at: prev.installed_at,
        }),
    };
    Ok(UpdateOutcome::Review(apps::store_review(state, review)))
}

/// Pick the catalogue entry that updates `app`: the highest version offered (honouring the org's pin), and its package bytes.
async fn fetch_update(state: &S, ctx: &Context, app: &InstalledApp, want: Option<&str>) -> MiniResult<(Vec<u8>, String, String)> {
    let eff = policy::effective(state, ctx);
    if policy::apps_auto_update(&eff).as_deref() == Some("off") {
        return Err(MiniError::new(ErrorCode::DeniedByRule, "Your organisation has turned app updates off."));
    }
    let only = Want::Id(app.id.clone());
    let entries = if let Some(account) = app.source.strip_prefix("portal:") {
        let portal = portal::catalog_for_update(state, ctx, account).await?;
        let (state, ctx, origin) = (state.clone(), ctx.clone(), app.source.clone());
        tokio::task::spawn_blocking(move || {
            let mut rows = decorate_all(&state, &ctx, portal, &only)?;
            rows.retain(|row| row["source"].as_str() == Some(origin.as_str()));
            Ok::<_, MiniError>(rows)
        }).await.map_err(|e| MiniError::new(ErrorCode::Internal, e.to_string()))??
    } else if app.source == "local" && apps::is_first_party(app) {
        // First-party local apps cannot be updated from a portal (apps::catalog_entry_allowed drops reserved ids).
        prepared(state, ctx, None, only, CatalogFetch::LocalOnly).await?
    } else {
        prepared(state, ctx, None, only, CatalogFetch::Live).await?
    };
    fetch_update_from(state, &eff, &entries, app, want).await
}
/// [`fetch_update`] from catalogue entries already decorated for this context (they must include `app`'s), once the
/// organisation's "updates off" has been checked.
async fn fetch_update_from(state: &S, eff: &policy::Effective, entries: &[Value], app: &InstalledApp, want: Option<&str>) -> MiniResult<(Vec<u8>, String, String)> {
    let pin = pin_of(eff, &app.id);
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

/// Confirm against the current Portal offer without using the package or permissions shown by a different review.
pub(crate) async fn recheck_portal_review(state: &S, review: &PendingReview) -> MiniResult<()> {
    let Some(tracking) = &review.portal_update else { return Ok(()) };
    if state.current_context()? != tracking.context {
        return Err(stale_portal_review());
    }
    let installed = state.store.app_get(&review.manifest.id, &review.scope)?
        .filter(|app| tracking.matches_install(app) && app.source == review.source)
        .ok_or_else(stale_portal_review)?;
    let (bytes, origin, version) = fetch_update(state, &tracking.context, &installed, Some(&review.manifest.version)).await
        .map_err(|e| if matches!(e.code, ErrorCode::Conflict | ErrorCode::NotFound | ErrorCode::DeniedByRule) {
            stale_portal_review()
        } else { e })?;
    if origin != review.source || version != review.manifest.version || crate::state::sha256_hex(&bytes) != review.sha256 {
        return Err(stale_portal_review());
    }
    Ok(())
}

/// `POST /api/v1/apps/{id}/update`: the person clicked the update icon or the Update button.
pub async fn update_now(
    state: &S, ctx: &Context, app_id: &str, scope: Option<Scope>, want: Option<&str>,
    expected_source: Option<&str>, expected_sha256: Option<&str>,
) -> MiniResult<(UpdateOutcome, String)> {
    if (expected_source.is_some() || expected_sha256.is_some()) && want.is_none() {
        return Err(MiniError::invalid("An exact update offer requires a version."));
    }
    if expected_sha256.is_some_and(|digest| digest.len() != 64 || !digest.bytes().all(|b| b.is_ascii_hexdigit())) {
        return Err(MiniError::invalid("The update offer did not contain a valid package checksum."));
    }
    let app = match &scope {
        Some(s) => state.store.app_get(app_id, s)?,
        None => apps::visible_app(state, ctx, app_id)?,
    }
    .ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    if app.source == "dev" {
        return Err(MiniError::new(ErrorCode::Conflict, "This is a development build linked from a folder. Rebuild it there.").with_detail(json!({ "reason": "dev_build" })));
    }
    let (bytes, source, version) = fetch_update(state, ctx, &app, want).await?;
    if expected_source.is_some_and(|expected| expected != source)
        || expected_sha256.is_some_and(|expected| !crate::state::sha256_hex(&bytes).eq_ignore_ascii_case(expected))
    {
        return Err(MiniError::new(ErrorCode::Conflict, "This update offer changed. Check for updates before trying again.")
            .with_detail(json!({ "reason": "update_offer_changed" })));
    }
    let s2 = state.clone();
    let scope = app.scope.clone();
    let name = app.manifest.name.clone();
    let context = ctx.clone();
    let out = tokio::task::spawn_blocking(move || begin_update_in_context(&s2, bytes, scope, &source, false, Some(context)))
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
/// an engine, not a version that already failed or that the person rolled back. Returns the ids updated. `now` is a parameter so tests can move the clock.
pub async fn auto_tick(state: &S, now: i64) -> Vec<String> {
    let Ok(ctx) = state.current_context() else { return Vec::new() };
    let Ok(entries) = prepared(state, &ctx, None, Want::Installed, CatalogFetch::Live).await else { return Vec::new() };
    follow_looks(state, &ctx, &entries);
    sweep(state, now);
    let (list, seen) = offers_recorded(state, &entries, now);
    let eff = policy::effective(state, &ctx);
    // The organisation turned updates off: nothing is fetched (`fetch_update` refuses).
    let off = policy::apps_auto_update(&eff).as_deref() == Some("off");
    let mut done = Vec::new();
    for o in &list {
        let pid = o["appId"].as_str().unwrap_or_default().to_string();
        let ready = seen[&pid]["at"].as_i64().map(|at| now - at >= AUTO_SAFE_DELAY_MS).unwrap_or(false);
        let policy_ok = o["policy"]["value"] == json!("auto-safe");
        let no_new = o["permissionsAdded"].as_array().map(|a| a.is_empty()).unwrap_or(false);
        let failed = o["error"].is_object() || o["declined"] == json!(true);
        let Ok(Some(app)) = apps::visible_app(state, &ctx, &pid) else { continue };
        let big = app.manifest.engine.is_some() || o["kind"] == json!("pack");
        if off || !(ready && policy_ok && no_new && !failed && !big) || app.source == "dev" {
            continue;
        }
        let version = o["version"].as_str().unwrap_or_default().to_string();
        let got = fetch_update_from(state, &eff, &entries, &app, Some(&version)).await;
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

/// Newest first: `[{at, from, to, via: click|auto|review, result: updated|failed|rolled-back, added: [id], error?, by?}]`. `by` is
/// on a rolled-back line: who went back (`person`, `portal`, or `mini` when the new version failed to start).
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
    kv_read(state, ERROR_NS, app_id).ok().flatten()
}

/// The person rolled this version back: kept beside the failed ones so `auto-safe` does not put it in again, but it is no
/// failure, so nothing shows it as one ([`is_failure`]).
fn note_declined(state: &HostState, app_id: &str, version: &str, message: &str) {
    let _ = state.store.kv_set(ERROR_NS, app_id, &json!({ "version": version, "message": message, "at": now_ms(), "by": "person" }));
}

/// Whether a record in `ERROR_NS` is an update that did not work, rather than one the person rolled back.
fn is_failure(e: &Value) -> bool {
    e["by"] != json!("person")
}

/// Why the previous version is put back: it decides the words in the history and the activity log, and nothing else.
#[derive(Clone, Copy)]
enum Because<'a> {
    /// The new version did not start.
    Failed(&'a str),
    /// The Portal rolled back the rollout.
    Portal,
    /// The person asked for it (`POST /apps/{id}/rollback`).
    Person,
}

const PORTAL_REASON: &str = "the Portal rolled back the rollout";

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
    data_copy: Option<&std::path::Path>,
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
        if let Some(copy) = data_copy {
            rec["dataCopy"] = json!(copy);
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
        .kv_get_prefix(PROBATION_NS, "")
        .unwrap_or_default()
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
        let Ok(rows) = state.store.kv_get_prefix(ns, "") else { return true };
        rows.into_iter().any(|(_, value)| {
            let records = match value { Value::Array(records) => records, rec => vec![rec] };
            records.iter().any(|rec| serde_json::from_value::<InstalledApp>(rec["previous"].clone()).map(|app| app.dir == dir).unwrap_or(true))
        })
    })
}

fn probation_entry(r: &Value) -> Value {
    json!({ "appId": r["appId"], "version": r["to"], "scope": r["scope"], "at": r["at"] })
}

#[allow(dead_code)]
fn probation_list(state: &HostState) -> Vec<Value> {
    probation_records(state).into_iter().map(|(_, r)| probation_entry(&r)).collect()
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

/// End probations older than a day, returning the remaining active probation entries in one pass.
fn sweep_and_probation(state: &HostState, now: i64) -> Vec<Value> {
    if let Ok(rows) = state.store.kv_get_prefix(ROLLOUT_ROLLBACK_NS, "") {
        for (key, value) in rows {
            if let Value::Array(records) = value {
                if records.len() > 2 {
                    if let Some(last) = records.last() {
                        let _ = retain_rollout_record(state, &key, last);
                    }
                }
            }
        }
    }
    let mut active = Vec::new();
    for (k, r) in probation_records(state) {
        if now - r["at"].as_i64().unwrap_or(0) >= PROBATION_MS {
            if finalise(state, &k, &r).is_err() {
                active.push(probation_entry(&r));
            }
        } else {
            active.push(probation_entry(&r));
        }
    }
    active
}

/// End probations older than a day.
pub fn sweep(state: &HostState, now: i64) {
    let _ = sweep_and_probation(state, now);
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
    rollback_locked(state, &failed, &key, &rec, Because::Failed(reason))
}

fn rollback_record(state: &HostState, app_id: &str, scope: &Scope, because: Because, rec: Value, expected: Option<&InstalledApp>) -> MiniResult<InstalledApp> {
    let lock = apps::app_lock(app_id);
    let _guard = lock.lock().unwrap_or_else(|e| e.into_inner());
    let failed = state.store.app_get(app_id, scope)?.ok_or_else(|| MiniError::new(ErrorCode::Conflict, "The app was removed before rollback."))?;
    if let Some(expected) = expected {
        if expected.version != failed.version || expected.sha256 != failed.sha256 || expected.source != failed.source || expected.installed_at != failed.installed_at {
            return Err(MiniError::new(ErrorCode::Conflict, "The app changed before rollback."));
        }
    }
    rollback_locked(state, &failed, &probation_key(app_id, scope), &rec, because)
}

/// [`rollback`] of exactly `failed`, against the probation record `rec` read from `key`. The caller holds `apps::app_lock(&failed.id)`.
fn rollback_locked(state: &HostState, failed: &InstalledApp, key: &str, rec: &Value, because: Because) -> MiniResult<InstalledApp> {
    let (app_id, scope) = (failed.id.as_str(), &failed.scope);
    let mut prev: InstalledApp = serde_json::from_value(rec["previous"].clone()).map_err(|e| MiniError::internal(format!("The earlier version could not be read: {e}")))?;
    prev.enabled = failed.enabled;
    prev.required = failed.required;
    if !prev.dir.is_dir() || apps::legacy_package_mismatch(state, &prev) {
        let _ = state.store.kv_compare_exchange(PROBATION_NS, key, Some(rec), None);
        return Err(MiniError::new(ErrorCode::Conflict, "The earlier package is missing or damaged.").with_detail(json!({ "reason": "previous_gone" })));
    }
    let to = failed.version.clone();
    let prev_version = prev.version.clone();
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
    // What an app's own server saved: the earlier version gets the copy from before the update only when the update changed the
    // shape of the data. What the newer version saved since is kept as a copy (service_data.rs).
    let own_data = crate::service_data::has_own_data(&failed.manifest) || crate::service_data::has_own_data(&prev.manifest);
    let _servers = own_data.then(|| state.services.hold(app_id));
    let mut own_data_undo = None;
    if let Some(copy) = rec["dataCopy"].as_str().filter(|_| failed.manifest.data_version > prev.manifest.data_version) {
        match crate::service_data::put_back(&state.services, app_id, std::path::Path::new(copy), &to) {
            Ok(newer) => own_data_undo = Some(newer),
            Err(e) => {
                // The newer version stays installed, so what it keeps in Mini goes back too.
                if let Some((rows, _, moved_to)) = &data_undo {
                    apps::migrate::restore(state, app_id, rows, *moved_to).map_err(|why| MiniError::internal(format!("{}; {why}", e.message)))?;
                }
                return Err(e);
            }
        }
    }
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
            if let Some(Some(newer)) = &own_data_undo {
                if let Err(why) = crate::service_data::put_back(&state.services, app_id, newer, &prev_version) {
                    tracing::warn!(app = app_id, error = %why.message, "the newer data could not be put back");
                }
            }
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
    let name = &prev.manifest.name;
    // The person's own choice is no failure: no error is kept or announced, and the log names them.
    let (by, error, msg) = match because {
        Because::Failed(reason) => ("mini", Some(reason), format!("{name} {to} could not start ({reason}), so {} is back.", prev.version)),
        Because::Portal => ("portal", Some(PORTAL_REASON), format!("The Portal rolled back {name} {to}, so {} is back.", prev.version)),
        Because::Person => ("person", None, format!("You rolled back {name} {to}, so {} is back.", prev.version)),
    };
    let mut line = json!({ "at": now_ms(), "from": to, "to": prev.version, "via": rec["via"], "result": "rolled-back", "added": [], "by": by });
    let mut data = json!({ "from": to, "to": prev.version, "by": by });
    let (actor, result) = match error {
        Some(reason) => {
            line["error"] = json!(reason);
            data["reason"] = json!(reason);
            note_error(state, app_id, &to, &msg);
            (Actor::System, "error")
        }
        None => {
            note_declined(state, app_id, &to, &msg);
            (Actor::User, "ok")
        }
    };
    history_push(state, app_id, line);
    state.log(&actor, Some(app_id), "app.update.rolledback", None, msg, result, data, None, None);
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
    let prev = rollback_locked(state, &failed, &key, &rec, Because::Failed(error.unwrap_or("it did not start")))?;
    Ok(json!({ "probation": false, "rolledBack": true, "version": prev.version }))
}

/// The person asked for the version before (`POST /apps/{id}/rollback`): the same rollback a failed start does, of exactly the
/// installation they were looking at and only while it is on probation, recorded as their choice.
/// Blocks while it waits for the new version's terminals to exit: call it off the async runtime.
pub fn rollback_by_person(state: &HostState, app_id: &str, scope: &Scope, sha256: &str, installed_at: i64) -> MiniResult<Value> {
    let lock = apps::app_lock(app_id);
    let _one_at_a_time = lock.lock().unwrap_or_else(|e| e.into_inner());
    let app = state.store.app_get(app_id, scope)?.ok_or_else(|| {
        // The reason tells this from a host that has no such route (both are 404).
        MiniError::not_found("That app is not installed.").with_detail(json!({ "reason": "not_installed" }))
    })?;
    if app.sha256 != sha256 || app.installed_at != installed_at {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{} changed since this page was read, so nothing was rolled back. Look at it again first.", app.manifest.name))
            .with_detail(json!({ "reason": "changed", "version": app.version })));
    }
    let key = probation_key(app_id, scope);
    let rec = state.store.kv_get(PROBATION_NS, &key)?.filter(|r| {
        r["sha256"].as_str() == Some(sha256) && r["installedAt"].as_i64() == Some(installed_at)
            // The sweep that ends probations runs now and then; a day is a day also before it has.
            && now_ms() - r["at"].as_i64().unwrap_or(0) < PROBATION_MS
    });
    let Some(rec) = rec else {
        return Err(MiniError::new(ErrorCode::Conflict, format!("Mini no longer keeps a version of {} to go back to: it does so for 24 hours after an update.", app.manifest.name))
            .with_detail(json!({ "reason": "no_probation", "version": app.version })));
    };
    let prev = rollback_locked(state, &app, &key, &rec, Because::Person)?;
    Ok(json!({ "rolledBack": true, "from": app.version, "version": prev.version }))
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
        listing = local_prepared().iter().find(|e| e["packageId"].as_str() == Some(app.id.as_str())).map(|e| e["listing"].clone()).unwrap_or(Value::Null);
    }
    json!({
        "kind": kind_of(&manifest),
        "listing": listing,
        "updatePolicy": effective_policy(state, &eff, &app.id).to_json(),
        "updateHistory": history(state, &app.id),
        "updatePinned": pin_of(&eff, &app.id),
        "updateError": last_error(state, &app.id).filter(|e| is_failure(e) && e["version"] != json!(app.version)).map(|e| json!({ "message": e["message"], "at": e["at"], "version": e["version"] })),
    })
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::Ordering::Relaxed;

    fn host() -> (tempfile::TempDir, S) {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        (dir, state)
    }
    /// What `decorate` reads per app, so a comparison sees it: person policies, an update error for the listed version and
    /// a stale one, and a suggestion.
    fn seed(state: &HostState, ctx: &Context) {
        let local = local_entries();
        let id = |i: usize| local[i]["packageId"].as_str().unwrap().to_string();
        set_person_policy(state, &id(0), Policy::AutoSafe).unwrap();
        set_person_policy(state, &id(1), Policy::Off).unwrap();
        state.store.kv_set(ERROR_NS, &id(2), &json!({ "version": local[2]["version"], "message": "did not start", "at": 5 })).unwrap();
        state.store.kv_set(ERROR_NS, &id(3), &json!({ "version": "0.0.1", "message": "old", "at": 6 })).unwrap();
        state.store.kv_set("core:suggestions", &ctx.workspace, &json!([{ "packageId": id(4) }])).unwrap();
    }

    /// Installs up to `n` bundled apps for the person and puts the first back to an old version, so one update is on offer.
    fn install_some(state: &HostState, n: usize) -> Vec<String> {
        let user = Scope { kind: mini_contract::ScopeKind::User, id: None };
        let mut ids = Vec::new();
        for l in apps::local_catalog() {
            if ids.len() == n {
                break;
            }
            let Ok(bytes) = apps::local_package_bytes(&l.package_id) else { continue };
            let done = match apps::begin_install(state, bytes, user.clone(), "local", false, true) {
                Ok(apps::InstallOutcome::Installed(_)) => true,
                Ok(apps::InstallOutcome::Review(r)) => {
                    let caps: Vec<String> = r["capabilities"].as_array().into_iter().flatten().filter_map(|c| c["id"].as_str().map(String::from)).collect();
                    apps::confirm_install(state, r["id"].as_str().unwrap_or_default(), &caps).is_ok()
                }
                Err(_) => false,
            };
            if done {
                ids.push(l.package_id.clone());
            }
        }
        let mut old = state.store.app_get(&ids[0], &user).unwrap().unwrap();
        old.version = "0.0.1".into();
        std::sync::Arc::make_mut(&mut old.manifest).version = "0.0.1".into();
        state.store.app_upsert(&old).unwrap();
        ids
    }

    /// The Library card's Blocked pill: an entry is `blocked` only when the copy installed here is a version that same portal
    /// names in `blockedVersions`; the newest allowed version on offer is not an update of a newer blocked copy.
    #[test]
    fn decorate_marks_an_installed_copy_whose_version_the_portal_blocked() {
        let (_dir, state) = host();
        let ids = install_some(&state, 1);
        let user = Scope { kind: mini_contract::ScopeKind::User, id: None };
        let mut app = state.store.app_get(&ids[0], &user).unwrap().unwrap();
        app.source = "portal:acct".into();
        app.version = "1.0.0".into();
        let ctx = state.current_context().unwrap();
        let eff = policy::effective(&state, &ctx);
        let entry = |source: &str, blocked: Value| json!({
            "packageId": ids[0], "version": "0.9.2", "name": "Term", "source": source, "manifest": {"id": ids[0], "version": "0.9.2"},
            "blockedVersions": blocked,
        });
        let on = decorate(&state, &eff, std::slice::from_ref(&app), false, entry("portal:acct", json!([{"version": "1.0.0", "blockedAt": 5}, {"version": "0.8.0", "blockedAt": 2}])));
        assert_eq!(on["blocked"], json!({"version": "1.0.0", "blockedAt": 5}));
        assert_eq!(on["installedVersion"], "1.0.0");
        assert_eq!(on["updateAvailable"], false);
        // another blocked version, another portal, or nothing installed: not blocked
        let other = decorate(&state, &eff, std::slice::from_ref(&app), false, entry("portal:acct", json!([{"version": "0.8.0", "blockedAt": 2}])));
        assert_eq!(other["blocked"], Value::Null);
        let elsewhere = decorate(&state, &eff, std::slice::from_ref(&app), false, entry("portal:other", json!([{"version": "1.0.0", "blockedAt": 5}])));
        assert_eq!(elsewhere["blocked"], Value::Null);
        let none = decorate(&state, &eff, &[], false, entry("portal:acct", json!([{"version": "1.0.0", "blockedAt": 5}])));
        assert_eq!(none["blocked"], Value::Null);
        assert_eq!(none["installed"], false);
    }

    /// `CATALOG_SNAPSHOT=<file> cargo test -p mini-host --lib snapshot_catalogue -- --ignored`: writes what `/catalog`, `/updates`
    /// and the `GET /apps/{id}` extras serve (clock fields zeroed), with no installs and with 4 (one update on offer that adds
    /// permissions), so two builds can be compared with `cmp`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "snapshot"]
    async fn snapshot_catalogue_output() {
        let Ok(path) = std::env::var("CATALOG_SNAPSHOT") else { return };
        let mask = |mut v: Value| {
            v["checkedAt"] = json!(0);
            for u in v["updates"].as_array_mut().into_iter().flatten() {
                u["firstSeenAt"] = json!(0);
            }
            v
        };
        let (_dir, state) = host();
        let ctx = state.current_context().unwrap();
        let mut out = vec![json!(prepared_entries(&state, &ctx, None).await.unwrap()), mask(list(&state, &ctx).await.unwrap())];
        let ids = install_some(&state, 4);
        seed(&state, &ctx);
        let user = Scope { kind: mini_contract::ScopeKind::User, id: None };
        let mut old = state.store.app_get(&ids[0], &user).unwrap().unwrap();
        std::sync::Arc::make_mut(&mut old.manifest).capabilities.retain(|c| AUTO_GRANTED.contains(&c.id.as_str()));
        state.store.app_upsert(&old).unwrap();
        out.push(json!(prepared_entries(&state, &ctx, None).await.unwrap()));
        out.push(mask(list(&state, &ctx).await.unwrap()));
        for id in &ids {
            let app = apps::visible_app(&state, &ctx, id).unwrap().unwrap();
            out.push(app_extras(&state, &ctx, &app));
        }
        std::fs::write(path, serde_json::to_vec_pretty(&out).unwrap()).unwrap();
    }

    /// Resident set of this process in KiB (`ps`), for the cache's memory cost.
    fn rss_kib() -> i64 {
        let out = std::process::Command::new("ps").args(["-o", "rss=", "-p", &std::process::id().to_string()]).output().unwrap();
        String::from_utf8_lossy(&out.stdout).trim().parse().unwrap_or(0)
    }

    fn median_us(mut v: Vec<u128>) -> u128 {
        v.sort_unstable();
        v[v.len() / 2]
    }

    /// `cargo test -p mini-host --lib bench_catalog -- --ignored --nocapture` (alone: the read counter is process-wide).
    /// Seeds 4 installs (one with an update on offer), so `/updates` measures real decoration and `added_for`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    #[ignore = "bench"]
    async fn bench_catalog_and_updates_reads() {
        let rss0 = rss_kib();
        let t = std::time::Instant::now();
        let listings = apps::local_catalog().len();
        let entries_now = local_prepared().len();
        let cold_us = t.elapsed().as_micros();
        let rss_cache = rss_kib() - rss0;
        let (_dir, state) = host();
        let ctx = state.current_context().unwrap();
        let installed = install_some(&state, 4);
        seed(&state, &ctx);
        let counters = [&KV_READS, &DECORATED, &KINDS, &MANIFEST_TO_JSON];
        let snap = || counters.map(|c| c.load(Relaxed));
        let delta = |a: [usize; 4], b: [usize; 4]| format!("kv_reads={} decorated={} kind_of={} manifest_to_json={}", b[0] - a[0], b[1] - a[1], b[2] - a[2], b[3] - a[3]);
        let n = snap();
        let got = prepared_entries(&state, &ctx, None).await.unwrap();
        let catalog_work = delta(n, snap());
        let bytes = serde_json::to_vec(&got).unwrap().len();
        let n = snap();
        let offered = list(&state, &ctx).await.unwrap()["updates"].as_array().map(Vec::len).unwrap_or(0);
        let updates_work = delta(n, snap());
        const N: usize = 200;
        let mut cat = Vec::with_capacity(N);
        for _ in 0..N {
            let t = std::time::Instant::now();
            prepared_entries(&state, &ctx, None).await.unwrap();
            cat.push(t.elapsed().as_micros());
        }
        let mut upd = Vec::with_capacity(N);
        for _ in 0..N {
            let t = std::time::Instant::now();
            list(&state, &ctx).await.unwrap();
            upd.push(t.elapsed().as_micros());
        }
        let (cat_mean, upd_mean) = (cat.iter().sum::<u128>() / N as u128, upd.iter().sum::<u128>() / N as u128);
        println!(
            "BENCH listings={listings} entries={} installed={} offered={offered} bytes={bytes} cold_us={cold_us} cold_rss_kib={rss_cache} (local_prepared={entries_now})",
            got.len(),
            installed.len()
        );
        println!("BENCH catalog {catalog_work} median_us={} mean_us={cat_mean}", median_us(cat));
        println!("BENCH updates {updates_work} median_us={} mean_us={upd_mean}", median_us(upd));
    }

    /// Golden: the batched decoration serialises byte for byte like decorating each entry with its own reads.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn batched_catalogue_is_byte_identical_to_per_entry_decoration() {
        let (_dir, state) = host();
        let ctx = state.current_context().unwrap();
        seed(&state, &ctx);
        let got = prepared_entries(&state, &ctx, None).await.unwrap();
        let visible = apps::visible_apps(&state, &ctx).unwrap();
        let suggestions = kv_read(&state, "core:suggestions", &ctx.workspace).unwrap().unwrap_or(json!([]));
        let eff = policy::effective(&state, &ctx);
        let want: Vec<Value> = local_entries()
            .into_iter()
            .chain(portal_entries(&state, &ctx, None).await)
            .map(|v| {
                let pid = v["packageId"].as_str().unwrap_or_default().to_string();
                let suggested = suggestions.as_array().map(|a| a.iter().any(|x| x["packageId"] == pid)).unwrap_or(false);
                decorate(&state, &eff, &visible, suggested, v)
            })
            .collect();
        assert!(got.len() > 5);
        assert_eq!(serde_json::to_string(&got).unwrap(), serde_json::to_string(&want).unwrap());
    }

    // ------------------------------------------------ the cached catalogue against the construction it replaced

    /// The local entries as built before the cache (`local_entries` over `local_catalog()`'s typed rows), kept verbatim.
    fn old_local_entries() -> Vec<Value> {
        apps::parse_local_catalog()
            .into_iter()
            .map(|p| {
                let l = p.listing;
                let mut v = json!({
                    "packageId": l.package_id,
                    "version": l.version,
                    "name": p.manifest.name,
                    "publisher": p.manifest.publisher.name,
                    "description": p.manifest.description,
                    "icon": format!("/api/v1/apps/{}/icon", l.package_id),
                    "iconLayers": crate::apps::icon_layer_count(&p.manifest),
                    "category": p.manifest.category,
                    "scopeKind": "public",
                    "scopeId": null,
                    "availability": "available",
                    "sha256": l.sha256,
                    "manifest": p.manifest,
                    "source": "local",
                });
                if let Some(listing) = &p.library {
                    v["listing"] = with_urls(&l.package_id, listing);
                }
                v
            })
            .collect()
    }

    /// `flatten_listing` as it was before the cache, verbatim.
    fn old_flatten_listing(v: &mut Value) {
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

    /// The uncached decoration: every entry rebuilt, flattened the old way and decorated, local then portal.
    fn uncached(state: &HostState, eff: &policy::Effective, visible: &[InstalledApp], suggestions: &Value, portal: &[Value]) -> Vec<Value> {
        let known = Known::load(state);
        old_local_entries()
            .into_iter()
            .chain(portal.iter().cloned())
            .map(|mut v| {
                let pid = v["packageId"].as_str().unwrap_or_default().to_string();
                let suggested = suggestions.as_array().map(|a| a.iter().any(|x| x["packageId"] == pid)).unwrap_or(false);
                old_flatten_listing(&mut v);
                decorate_flat(state, eff, visible, suggested, v, &known)
            })
            .collect()
    }

    /// Portal-shaped entries the bundled catalogue never has: a mirror of an installed bundled app with a newer version (the
    /// pin path), a partial manifest, a declared `kind: null`, a declared `extends`, a listing that is not an object, listing
    /// fields of the wrong type, no manifest, no package id.
    fn portal_fixtures(installed: &str) -> Vec<Value> {
        let shot = json!({ "file": "a.png", "alt": "A", "surface": "pane" });
        vec![
            json!({ "packageId": installed, "version": "99.0.0", "sha256": "ab", "source": "portal:acct1", "whatsNew": "new",
                    "manifest": { "id": installed, "views": [{ "slots": ["pane"] }] }, "listing": with_urls(installed, &json!({ "summary": "s", "screenshots": [shot] })) }),
            json!({ "packageId": "com.acme.notes", "version": "1.0.0", "source": "portal:acct1", "manifest": { "name": "Notes", "webExtension": { "x": 1 } } }),
            json!({ "packageId": "com.acme.kind", "version": "1.0.0", "source": "portal:acct1", "kind": null, "manifest": { "views": [{ "slots": ["pane"] }] } }),
            json!({ "packageId": "com.acme.ext", "version": "1.0.0", "source": "portal:acct1", "extends": [{ "app": "x" }], "manifest": { "extends": [{ "app": "y" }] } }),
            json!({ "packageId": "com.acme.text", "version": "1.0.0", "source": "portal:acct1", "listing": "text", "manifest": null }),
            json!({ "packageId": "com.acme.types", "version": "1.0.0", "source": "portal:acct1", "listing": { "keywords": "a", "screenshots": { "x": 1 }, "summary": 3, "whatsNew": ["w"] } }),
            json!({ "version": "1.0.0", "source": "portal:acct2", "manifest": { "engine": { "family": "chromium" } } }),
        ]
    }

    /// Two decoration contexts over one host: the person's installs with an org pinning two of them, a portal and a
    /// suggestion; and no installs, no org, another suggestion.
    fn two_contexts(state: &HostState, ctx: &Context, ids: &[String]) -> [(policy::Effective, Vec<InstalledApp>, Value); 2] {
        let local = local_prepared();
        let version = |id: &str| local.iter().find(|e| e["packageId"] == id).unwrap()["version"].clone();
        let mut areas = Map::new();
        areas.insert("apps".into(), json!({ "pins": [format!("{}@99.0.0", ids[1]), format!("{}@{}", ids[0], version(&ids[0]).as_str().unwrap())] }));
        let pinned = policy::Effective { org: Some("o1".into()), account: Some("a1".into()), role: Some("member".into()), fetched_at: Some(1), areas };
        let visible = apps::visible_apps(state, ctx).unwrap();
        [(pinned, visible, json!([{ "packageId": ids[2] }])), (policy::Effective::default(), Vec::new(), json!([{ "packageId": ids[3] }]))]
    }

    /// Golden (audit test a, b): the cached entries decorated per request serialise byte for byte like the uncached build, in two
    /// contexts with different installs, pins, policies and suggestions, decorated alternately from the same cache.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn cached_catalogue_is_byte_identical_to_the_uncached_build_in_every_context() {
        let (_dir, state) = host();
        let ctx = state.current_context().unwrap();
        let ids = install_some(&state, 4);
        assert_eq!(ids.len(), 4);
        seed(&state, &ctx);
        let portal = portal_fixtures(&ids[1]);
        let contexts = two_contexts(&state, &ctx, &ids);
        let cache_before = serde_json::to_string(local_prepared()).unwrap();
        let mut seen = Vec::new();
        for (eff, visible, suggestions) in [&contexts[0], &contexts[1], &contexts[0], &contexts[1]] {
            let got = decorate_entries(&state, eff, visible, suggestions, local_prepared(), portal.clone(), &Want::All);
            let want = uncached(&state, eff, visible, suggestions, &portal);
            assert_eq!(got.len(), local_prepared().len() + portal.len());
            assert_eq!(serde_json::to_string(&got).unwrap(), serde_json::to_string(&want).unwrap());
            seen.push(serde_json::to_string(&got).unwrap());
        }
        assert_ne!(seen[0], seen[1], "the contexts decorate differently");
        assert_eq!((&seen[0], &seen[1]), (&seen[2], &seen[3]), "no context bleeds into the next");
        assert_eq!(serde_json::to_string(local_prepared()).unwrap(), cache_before, "decoration never writes to the cache");
        let first = decorate_entries(&state, &contexts[0].0, &contexts[0].1, &contexts[0].2, local_prepared(), portal.clone(), &Want::All);
        let by_id = |id: &str| first.iter().find(|e| e["packageId"] == id && e["source"] == "local").unwrap().clone();
        assert_eq!((by_id(&ids[0])["updateAvailable"].clone(), by_id(&ids[0])["installedVersion"].clone()), (json!(true), json!("0.0.1")));
        assert_eq!(by_id(&ids[1])["pinned"], json!("99.0.0"));
        assert_eq!(first.iter().filter(|e| e["installed"] == json!(true)).count(), 4 + 1, "four bundled installs and their portal mirror");
        // The whole path, portal half included (no account here): what `/catalog` serves is the uncached build.
        let (eff, visible) = (policy::effective(&state, &ctx), apps::visible_apps(&state, &ctx).unwrap());
        let suggestions = kv_read(&state, "core:suggestions", &ctx.workspace).unwrap().unwrap_or(json!([]));
        let served = prepared_entries(&state, &ctx, None).await.unwrap();
        assert_eq!(serde_json::to_string(&served).unwrap(), serde_json::to_string(&uncached(&state, &eff, &visible, &suggestions, &[])).unwrap());
    }

    /// Audit test c: the `Installed` and `Id` filters keep exactly what the unfiltered list keeps after the callers' own filters
    /// (`offers` for `/updates` and `auto_tick`, the app's entries for an update).
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn installed_and_id_filters_match_the_unfiltered_catalogue() {
        let (_dir, state) = host();
        let ctx = state.current_context().unwrap();
        let ids = install_some(&state, 4);
        seed(&state, &ctx);
        let portal = portal_fixtures(&ids[1]);
        for (eff, visible, suggestions) in &two_contexts(&state, &ctx, &ids) {
            let run = |want: &Want| decorate_entries(&state, eff, visible, suggestions, local_prepared(), portal.clone(), want);
            let all = run(&Want::All);
            let installed = run(&Want::Installed);
            let want: Vec<&Value> = all.iter().filter(|e| e["installed"] == json!(true)).collect();
            assert_eq!(installed.iter().collect::<Vec<_>>(), want);
            assert_eq!(offers_seen(&installed, &Value::Null), offers_seen(&all, &Value::Null));
            for id in ids.iter().map(String::as_str).chain(["com.acme.notes", "nope", ""]) {
                let one = run(&Want::Id(id.to_string()));
                assert_eq!(one.iter().collect::<Vec<_>>(), all.iter().filter(|e| e["packageId"] == json!(id)).collect::<Vec<_>>(), "{id}");
            }
        }
        let all = prepared_entries(&state, &ctx, None).await.unwrap();
        let installed = prepared(&state, &ctx, None, Want::Installed, CatalogFetch::Live).await.unwrap();
        assert_eq!(installed.iter().collect::<Vec<_>>(), all.iter().filter(|e| e["installed"] == json!(true)).collect::<Vec<_>>());
        assert_eq!(offers_seen(&installed, &Value::Null).len(), 1);
    }

    /// An entry's `needs` reaches the Library as the valid program names only: a bad name, or a `needs` that is not a list, is
    /// dropped without touching the rest of the listing.
    #[test]
    fn a_listing_keeps_the_valid_needs_and_the_rest_of_its_fields() {
        let l = with_urls("dev.x", &json!({ "summary": "s", "homepage": "https://x.test", "needs": ["python3", "../sh", 4, "npx"] }));
        assert_eq!(l["needs"], json!(["python3", "npx"]));
        assert_eq!((l["summary"].as_str(), l["homepage"].as_str()), (Some("s"), Some("https://x.test")));
        assert_eq!(with_urls("dev.x", &json!({ "summary": "s", "needs": "python3" }))["needs"], json!([]));
        assert_eq!(with_urls("dev.x", &json!({ "summary": "s" }))["needs"], json!([]));
    }

    /// The new `flatten_listing` writes what the old one wrote, for every entry shape, and adds nothing when re-run on a
    /// cached entry.
    #[test]
    fn flatten_listing_matches_the_old_one_for_every_shape() {
        let mut shapes = portal_fixtures("dev.mini.agent");
        shapes.extend([json!({}), json!({ "manifest": { "extends": [{ "app": "a" }] } }), json!({ "kind": "app", "extends": null })]);
        shapes.extend(old_local_entries());
        for v in shapes {
            let (mut old, mut new) = (v.clone(), v.clone());
            old_flatten_listing(&mut old);
            flatten_listing(&mut new);
            assert_eq!(serde_json::to_string(&new).unwrap(), serde_json::to_string(&old).unwrap(), "{v}");
            assert_eq!(new.get("manifest").is_some(), v.get("manifest").is_some(), "reading the manifest inserts nothing");
        }
        for e in local_prepared() {
            let mut again = e.clone();
            flatten_listing(&mut again);
            assert_eq!(&again, e);
        }
    }

    /// The cache holds nothing about installs: an install, an update and an uninstall each show on the very next request.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn installs_updates_and_uninstalls_show_on_the_next_request() {
        let (_dir, state) = host();
        let ctx = state.current_context().unwrap();
        let user = Scope { kind: mini_contract::ScopeKind::User, id: None };
        let state_of = |es: Vec<Value>, id: &str| {
            let e = es.into_iter().find(|e| e["packageId"] == id).unwrap();
            (e["installed"].clone(), e["installedVersion"].clone(), e["updateAvailable"].clone())
        };
        let offered = |v: Value| v["updates"].as_array().unwrap().iter().map(|u| u["appId"].clone()).collect::<Vec<_>>();
        let first = local_prepared()[0]["packageId"].as_str().unwrap().to_string();
        assert_eq!(state_of(prepared_entries(&state, &ctx, None).await.unwrap(), &first).0, json!(false));
        let id = install_some(&state, 1).remove(0);
        let current = local_prepared().iter().find(|e| e["packageId"] == id.as_str()).unwrap()["version"].clone();
        assert_eq!(state_of(prepared_entries(&state, &ctx, None).await.unwrap(), &id), (json!(true), json!("0.0.1"), json!(true)));
        assert_eq!(offered(list(&state, &ctx).await.unwrap()), vec![json!(id)]);
        let mut app = state.store.app_get(&id, &user).unwrap().unwrap();
        app.version = current.as_str().unwrap().into();
        std::sync::Arc::make_mut(&mut app.manifest).version = app.version.clone();
        state.store.app_upsert(&app).unwrap();
        assert_eq!(state_of(prepared_entries(&state, &ctx, None).await.unwrap(), &id), (json!(true), current, json!(false)));
        assert!(offered(list(&state, &ctx).await.unwrap()).is_empty());
        apps::uninstall(&state, &id, &user, true).unwrap();
        assert_eq!(state_of(prepared_entries(&state, &ctx, None).await.unwrap(), &id), (json!(false), Value::Null, json!(false)));
        assert!(offered(list(&state, &ctx).await.unwrap()).is_empty());
    }

    /// H1 (engine-pack-updates): an engine pack that is behind the bundled one is listed as an offer of kind `pack`, and the
    /// twelve-hour pass never installs it, even with the person's policy on `auto-safe`: a pack is a big download and the
    /// person presses the button.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_newer_engine_pack_is_listed_as_a_pack_offer_and_the_auto_pass_leaves_it_for_the_click() {
        const PACK: &str = "dev.mini.engine.chromium";
        let (_dir, state) = host();
        let ctx = state.current_context().unwrap();
        let user = Scope { kind: mini_contract::ScopeKind::User, id: None };
        let bytes = apps::local_package_bytes(PACK).expect("the bundled catalogue has the Chromium engine pack");
        match apps::begin_install(&state, bytes, user.clone(), "local", false, true).unwrap() {
            apps::InstallOutcome::Installed(_) => {}
            apps::InstallOutcome::Review(r) => {
                let caps: Vec<String> = r["capabilities"].as_array().into_iter().flatten().filter_map(|c| c["id"].as_str().map(String::from)).collect();
                apps::confirm_install(&state, r["id"].as_str().unwrap_or_default(), &caps).unwrap();
            }
        }
        let mut old = state.store.app_get(PACK, &user).unwrap().unwrap();
        old.version = "0.0.1".into();
        std::sync::Arc::make_mut(&mut old.manifest).version = "0.0.1".into();
        state.store.app_upsert(&old).unwrap();
        set_person_policy(&state, PACK, Policy::AutoSafe).unwrap();

        let offers = list(&state, &ctx).await.unwrap();
        let offer = offers["updates"].as_array().unwrap().iter().find(|u| u["appId"] == PACK).unwrap_or_else(|| panic!("no offer for the engine pack: {offers}")).clone();
        assert_eq!(offer["kind"], json!("pack"), "{offer}");
        assert_eq!(offer["installedVersion"], json!("0.0.1"), "{offer}");

        // Twelve hours later, and a day after that, the pass still leaves it alone.
        let _ = auto_tick(&state, now_ms()).await;
        let later = now_ms() + 13 * 3_600_000;
        assert!(auto_tick(&state, later).await.is_empty(), "an engine pack is never updated by the automatic pass");
        assert!(auto_tick(&state, later + 24 * 3_600_000).await.is_empty());
        assert_eq!(state.store.app_get(PACK, &user).unwrap().unwrap().version, "0.0.1", "nothing was installed");
        let still = list(&state, &ctx).await.unwrap();
        assert!(still["updates"].as_array().unwrap().iter().any(|u| u["appId"] == PACK), "the offer waits for the click: {still}");
    }

    /// Golden: one pass of `offers_recorded` gives what `offers`, `record_seen`, `offers` again gave, and writes the same map.
    #[test]
    fn offers_recorded_matches_offers_twice() {
        let entry = |id: &str, v: &str| {
            json!({ "packageId": id, "name": id, "kind": "app", "installed": true, "updateAvailable": true, "version": v,
                    "installedVersion": "1.0.0", "source": "local", "sha256": format!("h{v}"), "permissionsAdded": [],
                    "whatsNew": null, "updatePolicy": { "value": "click" }, "pinned": null, "updateError": null })
        };
        let mut entries = vec![entry("a", "1.1.0"), entry("a", "1.2.0"), entry("b", "2.0.0"), entry("c", "3.0.0")];
        entries.push(json!({ "packageId": "d", "installed": false, "updateAvailable": true, "version": "9.0.0" }));
        let seen = json!({ "b": { "version": "2.0.0", "sha256": "h2.0.0", "at": 7 }, "c": { "version": "2.9.0", "sha256": "x", "at": 8 },
                           "gone": { "version": "1", "sha256": "y", "at": 9 } });
        let ((_d1, old), (_d2, new)) = (host(), host());
        for s in [&old, &new] {
            s.store.kv_set(SEEN_NS, "all", &seen).unwrap();
        }
        let eff = policy::effective(&old, &old.current_context().unwrap());
        let first = offers(&old, &eff, &entries);
        record_seen(&old, &first, 100);
        let want = offers(&old, &eff, &entries);
        let (got, map) = offers_recorded(&new, &entries, 100);
        assert_eq!(serde_json::to_string(&got).unwrap(), serde_json::to_string(&want).unwrap());
        let stored = |s: &HostState| kv_read(s, SEEN_NS, "all").unwrap().unwrap();
        assert_eq!(stored(&new), stored(&old));
        assert_eq!(map, stored(&new));
        assert_eq!(got.len(), 3);
        assert_eq!(got[0]["version"], json!("1.2.0"));
        assert_eq!(got[1]["firstSeenAt"], json!(7));
        assert_eq!(got[2]["firstSeenAt"], json!(100));
    }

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
        std::sync::Arc::make_mut(&mut prev.manifest).capabilities.push(mini_contract::CapabilityRequest { id: "host.process".into(), reason: String::new(), constraints: Map::new() });
        let mut current = prev.clone();
        current.version = "2".into();
        current.dir = new_dir;
        current.enabled = false;
        current.required = true;
        state.store.app_upsert(&current).unwrap();
        let grant = Grant { id: "grant".into(), app_id: "example".into(), capability: "net.fetch".into(), constraints: json!({}), scope: scope.clone(), decision: mini_contract::RuleDecision::Allow, granted_by: "user".into(), created_at: 0, expires_at: None };
        state.store.grant_insert(&grant).unwrap();
        on_updated(state, &prev, &current, std::slice::from_ref(&grant), std::slice::from_ref(&grant), &UpdateInfo { from: "1".into(), added: vec![], via: "click".into() }, None, None).unwrap();
        state.store.grants_delete_for_app("example", Some(&scope)).unwrap();
        // A day is a day for the person's rollback too, also before the sweep has ended the probation.
        let key = probation_key("example", &scope);
        let mut late = state.store.kv_get(PROBATION_NS, &key).unwrap().unwrap();
        late["at"] = json!(now_ms() - PROBATION_MS);
        state.store.kv_set(PROBATION_NS, &key, &late).unwrap();
        let refused = rollback_by_person(state, "example", &scope, &current.sha256, current.installed_at).unwrap_err();
        assert_eq!((refused.code, refused.detail.unwrap()["reason"].clone()), (ErrorCode::Conflict, json!("no_probation")));
        let mut stale = current.clone();
        stale.version = "different".into();
        assert!(!state.store.app_rollback_if_unchanged(&stale, &prev, &[], &[], None).unwrap());
        assert_eq!(state.store.app_get("example", &scope).unwrap().unwrap().version, "2");
        sweep(state, now_ms() + PROBATION_MS + 1);
        assert!(probation_list(state).is_empty());
        assert!(old_dir.is_dir());
        assert_eq!(report_started(state, "example", &scope, &current.sha256, current.installed_at, false, None).unwrap()["probation"], false);
        let rec = rollout_records(state, &probation_key("example", &scope)).unwrap().remove(0);
        let restored = rollback_record(state, "example", &scope, Because::Portal, rec, Some(&current)).unwrap();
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

        let server = |confined: Value| json!({"capabilities": [{"id": "host.service", "commands": ["python3"], "confined": confined}]});
        let free = json!({"capabilities": [{"id": "host.service", "commands": ["python3"]}]});
        assert_eq!(permissions_added(&server(json!(true)), &free)[0]["change"], "wider", "a server let out of its limits asks again");
        assert_eq!(permissions_added(&server(json!(true)), &server(json!(false)))[0]["change"], "wider");
        assert!(permissions_added(&server(json!(true)), &server(json!(true))).is_empty());
    }

    #[test]
    fn a_limit_left_out_is_wider_and_a_limit_added_is_not() {
        let caps = |c: Value| json!({ "capabilities": [c] });
        let wider = |a: &Value, b: &Value| permissions_added(&caps(a.clone()), &caps(b.clone())).len() == 1;
        // (held back, let go): taking the update from left to right asks, the other way round does not.
        for (held, free) in [
            (json!({"id": "net.fetch", "hosts": ["a.test"], "publicOnly": true}), json!({"id": "net.fetch", "hosts": ["a.test"]})),
            (json!({"id": "net.fetch", "hosts": ["a.test"], "publicOnly": true}), json!({"id": "net.fetch", "hosts": ["a.test"], "publicOnly": false})),
            (json!({"id": "host.service", "commands": ["python3"], "confined": true}), json!({"id": "host.service", "commands": ["python3"]})),
            // Without `roots` a program starts in any folder.
            (json!({"id": "host.process", "commands": ["git"], "roots": ["${workspace}"]}), json!({"id": "host.process", "commands": ["git"]})),
            (json!({"id": "host.process", "commands": ["git"], "roots": ["${workspace}"]}), json!({"id": "host.process", "commands": ["git"], "roots": null})),
            (json!({"id": "net.fetch", "hosts": ["a.test"]}), json!({"id": "net.fetch", "hosts": ["a.test"], "askLocal": true})),
            (json!({"id": "host.fs", "roots": ["${workspace}"]}), json!({"id": "host.fs", "roots": ["${workspace}"], "mode": "rw"})),
        ] {
            assert!(wider(&held, &free), "{held} -> {free}");
            assert!(!wider(&free, &held), "{free} -> {held}");
        }
        // Files and git without `roots` mean the workspace folder: more than one folder in it, no more than all of it.
        for id in ["host.fs", "host.git"] {
            assert!(wider(&json!({"id": id, "roots": ["/srv/notes"]}), &json!({"id": id})), "{id}");
            assert!(!wider(&json!({"id": id, "roots": ["${workspace}"]}), &json!({"id": id})), "{id}");
            assert!(!wider(&json!({"id": id}), &json!({"id": id, "roots": ["${workspace}"], "mode": "r"})), "{id}");
        }
        // A list that is what the app reaches: without it, it reaches nothing.
        assert!(!wider(&json!({"id": "net.fetch", "hosts": ["a.test"]}), &json!({"id": "net.fetch"})));
        assert!(!wider(&json!({"id": "system.read", "fields": ["cpu"]}), &json!({"id": "system.read"})));
        // A limit this Mini has no word for counts as one.
        assert!(wider(&json!({"id": "net.fetch", "hosts": ["a.test"], "perDay": 10}), &json!({"id": "net.fetch", "hosts": ["a.test"]})));
    }

    #[test]
    fn actions_an_agent_would_be_asked_about_less_are_named() {
        let of = |actions: Value| -> mini_contract::Manifest {
            serde_json::from_value(json!({
                "schema": "mini.app/v1", "id": "dev.test.board", "name": "Board", "version": "1.0.0", "publisher": {"id": "acme", "name": "Acme"},
                "entry": {"ui": "ui/index.html"}, "views": [{"id": "main", "title": "Main", "slots": ["pane"]}], "actions": actions,
            }))
            .unwrap()
        };
        let one = |extra: Value| {
            let mut a = json!({ "id": "board.a.v1", "title": "Send it", "sideEffect": "external", "handler": "worker" });
            for (k, v) in extra.as_object().unwrap() {
                a[k] = v.clone();
            }
            of(json!([a]))
        };
        let less = |a: Value, b: Value| asks_less(&one(a), &one(b));
        assert_eq!(less(json!({}), json!({"sideEffect": "none", "title": "Look at it"})), ["Send it"], "named as the person knows it");
        assert_eq!(less(json!({"sideEffect": "destructive"}), json!({})), ["Send it"]);
        assert_eq!(less(json!({"asks": "every-time"}), json!({})), ["Send it"]);
        assert_eq!(less(json!({"reads": "sealed"}), json!({})), ["Send it"]);
        assert!(less(json!({}), json!({})).is_empty());
        assert!(less(json!({"sideEffect": "none"}), json!({"sideEffect": "destructive", "asks": "every-time", "reads": "sealed"})).is_empty(), "asked about more");
        assert!(asks_less(&of(json!([])), &one(json!({"sideEffect": "none"}))).is_empty(), "a new action is new, not softened");
        assert!(asks_less(&one(json!({})), &of(json!([]))).is_empty(), "a removed one cannot run");
    }

    #[test]
    fn a_narrowed_actions_invoke_is_wider_only_when_it_reaches_further() {
        let caps = |c: Value| json!({ "capabilities": [c] });
        let open = caps(json!({"id": "actions.invoke"}));
        let kept = caps(json!({"id": "actions.invoke", "actions": ["*.kept.list.v1", "*.kept.about.v1"]}));
        let list = caps(json!({"id": "actions.invoke", "actions": ["*.kept.list.v1"]}));
        let more = caps(json!({"id": "actions.invoke", "actions": ["*.kept.list.v1", "board.task.create.v1"]}));
        let none = json!({ "capabilities": [] });
        // New: asked like any new capability, and the review names the actions.
        let a = permissions_added(&none, &kept);
        assert_eq!(a[0]["change"], "new");
        assert_eq!(a[0]["label"], "Can use only these actions of other apps: any app that has it (kept list, kept about)");
        // Mini's own apps are named by what the person knows them as, installed or not.
        let spending = caps(json!({"id": "actions.invoke", "actions": ["spending.add.v1", "acme.invoice_line.send.v2"]}));
        let label = permissions_added(&none, &spending)[0]["label"].as_str().unwrap().to_string();
        assert!(label.starts_with("Can use only these actions of other apps: Spending (add ") && label.ends_with(") and Acme (invoice line send)"), "{label}");
        assert!(!label.contains(".v"), "{label}");
        assert!(permissions_added(&open, &kept).is_empty(), "narrowing an open grant needs no review");
        assert!(permissions_added(&kept, &list).is_empty(), "fewer actions are not more");
        assert_eq!(permissions_added(&kept, &more)[0]["change"], "wider");
        assert_eq!(permissions_added(&kept, &open)[0]["change"], "wider", "dropping the list reaches every action");
        assert_eq!(permissions_added(&open, &caps(json!({"id": "actions.invoke", "as": "agent"})))[0]["change"], "wider");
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
