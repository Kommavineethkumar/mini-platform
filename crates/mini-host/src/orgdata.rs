//! What the host keeps from each org of a connected portal account: the **published policy** (CONTRACT § 4
//! "Org policy") and the **team skills** (§ 3.9): the org's own, and those published to each workspace and project
//! the person can see. Fetched when an account connects or refreshes (and by the 10-minute housekeeping refresh),
//! cached in memory and in kv `core:org-cache` so it still applies offline. A failed fetch keeps what was cached;
//! a scope the portal refuses (403/404) is dropped, so losing access to a project also loses its skills.
//! Nothing here is secret.

use crate::state::{HostState, S};
use crate::portal;
use mini_contract::{now_ms, MiniResult};
use mini_store::AccountRow;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::Arc;

pub const NS: &str = "core:org-cache";
/// Workspaces plus projects whose skills one sync fetches per org.
const MAX_SCOPES: usize = 200;

#[derive(Debug, Clone, Default)]
pub struct TeamSkill {
    pub name: String,
    pub description: String,
    pub version: i64,
    pub body: String,
}

#[derive(Debug, Clone, Default)]
pub struct OrgEntry {
    /// When the policy was last fetched successfully (ms).
    pub policy_at: Option<i64>,
    /// `area -> {version, publishedAt, json}`, published rows only.
    pub policies: Map<String, Value>,
    pub skills_at: Option<i64>,
    pub skills: Vec<TeamSkill>,
    /// Live skills published to one workspace or project, by [`scope_key`]. A missing key means the scope was never
    /// fetched or the person cannot see it.
    pub scoped: BTreeMap<String, Vec<TeamSkill>>,
}

/// `workspace:<id>` or `project:<id>` (portal ids, without the account prefix).
pub fn scope_key(kind: &str, id: &str) -> String {
    format!("{kind}:{id}")
}

fn skills_json(list: &[TeamSkill]) -> Value {
    json!(list.iter().map(|s| json!({"name": s.name, "description": s.description, "version": s.version, "body": s.body})).collect::<Vec<_>>())
}

impl OrgEntry {
    fn to_json(&self) -> Value {
        json!({
            "policyAt": self.policy_at, "policies": self.policies, "skillsAt": self.skills_at,
            "skills": skills_json(&self.skills),
            "scoped": self.scoped.iter().map(|(k, v)| (k.clone(), skills_json(v))).collect::<Map<String, Value>>(),
        })
    }
    fn from_json(v: &Value) -> OrgEntry {
        OrgEntry {
            policy_at: v["policyAt"].as_i64(),
            policies: v["policies"].as_object().cloned().unwrap_or_default(),
            skills_at: v["skillsAt"].as_i64(),
            skills: parse_skills(v),
            scoped: v["scoped"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(k, list)| (k.clone(), parse_skills(&json!({ "skills": list }))))
                .collect(),
        }
    }
}

#[derive(Default)]
pub struct OrgCache {
    map: HashMap<String, Arc<OrgEntry>>,
    /// The merged gateway summary per `acct/org` ([`crate::portal_gateway::augment`]; `None`: there is none), with the store
    /// revisions (core kv, accounts) it was read at. Any `core:` write or account change makes it stale.
    gateway: HashMap<String, (GatewayRev, Option<Arc<Value>>)>,
}

/// (core kv revision, account revision).
type GatewayRev = (u64, u64);

/// The revisions a cached gateway summary is valid for.
pub fn gateway_rev(state: &HostState) -> (u64, u64) {
    (state.store.kv_org_policy_revision(), state.store.account_revision())
}

/// The cached gateway summary of `acct/org` if it was read at `rev` (`Some(None)`: known to be absent).
pub fn gateway_cached(state: &HostState, acct: &str, org: &str, rev: (u64, u64)) -> Option<Option<Arc<Value>>> {
    let cache = state.org_cache.lock().unwrap();
    cache.gateway.get(&key(acct, org)).filter(|(r, _)| *r == rev).map(|(_, v)| v.clone())
}

pub fn gateway_put(state: &HostState, acct: &str, org: &str, rev: (u64, u64), entry: Option<Arc<Value>>) {
    state.org_cache.lock().unwrap().gateway.insert(key(acct, org), (rev, entry));
}

fn key(acct: &str, org: &str) -> String {
    format!("{acct}/{org}")
}

/// The cached entry for an org of an account (memory first, then the database).
pub fn get(state: &HostState, acct: &str, org: &str) -> Option<Arc<OrgEntry>> {
    let k = key(acct, org);
    if let Some(e) = state.org_cache.lock().unwrap().map.get(&k) {
        return Some(e.clone());
    }
    let v = state.store.kv_get(NS, &k).ok().flatten()?;
    let e = Arc::new(OrgEntry::from_json(&v));
    state.org_cache.lock().unwrap().map.insert(k, e.clone());
    Some(e)
}

pub fn put(state: &HostState, acct: &str, org: &str, entry: OrgEntry) {
    let k = key(acct, org);
    let _ = state.store.kv_set(NS, &k, &entry.to_json());
    state.org_cache.lock().unwrap().map.insert(k, Arc::new(entry));
}

/// Forget everything cached for an account (sign out).
pub fn forget_account(state: &HostState, acct: &str) {
    let prefix = format!("{acct}/");
    {
        let mut cache = state.org_cache.lock().unwrap();
        cache.map.retain(|k, _| !k.starts_with(&prefix));
        cache.gateway.retain(|k, _| !k.starts_with(&prefix));
    }
    if let Ok(keys) = state.store.kv_list(NS, &prefix) {
        let _ = state.store.kv_delete_many(NS, &keys);
    }
}

/// Fetch the published policy and team skills of every org in `me` and cache them. Fail-soft per org and per kind.
pub async fn sync(state: &S, acct: &AccountRow, me: &Value) {
    for org in me["orgs"].as_array().into_iter().flatten() {
        let Some(org_id) = org["id"].as_str() else { continue };
        let mut entry = get(state, &acct.id, org_id).map(|a| (*a).clone()).unwrap_or_default();
        let mut changed = false;
        match portal::call(state, acct, "GET", &format!("orgs/{}/policy", portal::enc(org_id)), None).await {
            Ok(r) if r.ok() => {
                entry.policies = r.json()["policies"].as_object().cloned().unwrap_or_default();
                entry.policy_at = Some(now_ms());
                changed = true;
            }
            Ok(r) => tracing::info!(org = org_id, status = r.status, "org policy not available"),
            Err(e) => tracing::info!(org = org_id, error = %e.message, "org policy not refreshed; using the cached copy"),
        }
        match portal::call(state, acct, "GET", &format!("orgs/{}/skills", portal::enc(org_id)), None).await {
            Ok(r) if r.ok() => {
                entry.skills = parse_skills(&r.json());
                entry.skills_at = Some(now_ms());
                changed = true;
            }
            Ok(r) => tracing::info!(org = org_id, status = r.status, "team skills not available"),
            Err(e) => tracing::info!(org = org_id, error = %e.message, "team skills not refreshed; using the cached copy"),
        }
        changed |= sync_scoped(state, acct, org, &mut entry).await;
        if changed {
            put(state, &acct.id, org_id, entry);
        }
    }
}

/// The workspaces and projects of one org in `me`, as [`scope_key`]s with their skills path.
fn scopes(org: &Value) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for w in org["workspaces"].as_array().into_iter().flatten() {
        let Some(wid) = w["id"].as_str() else { continue };
        out.push((scope_key("workspace", wid), format!("workspaces/{}/skills", portal::enc(wid))));
        for p in w["projects"].as_array().into_iter().flatten() {
            let Some(pid) = p["id"].as_str() else { continue };
            out.push((scope_key("project", pid), format!("projects/{}/skills", portal::enc(pid))));
        }
    }
    out.truncate(MAX_SCOPES);
    out
}

/// Refresh the workspace and project skills of one org. Scopes no longer in `me`, or that the portal refuses, are
/// dropped; a network failure keeps the cached copy. True when anything changed.
async fn sync_scoped(state: &S, acct: &AccountRow, org: &Value, entry: &mut OrgEntry) -> bool {
    let wanted = scopes(org);
    let before = entry.scoped.len();
    entry.scoped.retain(|k, _| wanted.iter().any(|(w, _)| w == k));
    let mut changed = entry.scoped.len() != before;
    for (key, path) in wanted {
        match portal::call(state, acct, "GET", &path, None).await {
            Ok(r) if r.ok() => {
                entry.scoped.insert(key, parse_skills(&r.json()));
                changed = true;
            }
            Ok(r) if matches!(r.status, 403 | 404) => changed |= entry.scoped.remove(&key).is_some(),
            Ok(r) => tracing::info!(scope = %key, status = r.status, "scoped skills not available"),
            Err(e) => tracing::info!(scope = %key, error = %e.message, "scoped skills not refreshed; using the cached copy"),
        }
    }
    changed
}

pub fn parse_skills(v: &Value) -> Vec<TeamSkill> {
    v["skills"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|s| {
            Some(TeamSkill {
                name: s["name"].as_str()?.to_string(),
                description: s["description"].as_str().unwrap_or_default().to_string(),
                version: s["version"].as_i64().unwrap_or(1),
                body: s["body"].as_str()?.to_string(),
            })
        })
        .collect()
}

/// Re-fetch every account now (what `POST /api/v1/policy/refresh` does).
pub async fn refresh_all(state: &S) -> MiniResult<()> {
    portal::refresh_all(state).await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Sign-out forgets the account's cached orgs, stored and in memory, in one write, and leaves other accounts' alone.
    #[test]
    fn forgetting_an_account_drops_only_its_orgs() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        for (a, o) in [("acct_1", "org_a"), ("acct_1", "org_b"), ("acct_1", "org_c"), ("acct_10", "org_a"), ("acct_2", "org_a")] {
            put(&state, a, o, OrgEntry::default());
        }
        let before = state.store.kv_core_revision();
        forget_account(&state, "acct_1");
        assert_eq!(state.store.kv_core_revision() - before, 1, "one batched delete");
        assert_eq!(state.store.kv_list(NS, "").unwrap(), vec!["acct_10/org_a".to_string(), "acct_2/org_a".to_string()]);
        assert!(get(&state, "acct_1", "org_a").is_none());
        assert!(get(&state, "acct_10", "org_a").is_some());
    }
}
