//! What the host keeps from each org of a connected portal account: the **published policy** (CONTRACT § 4
//! "Org policy") and the **team skills** (§ 3.9). Fetched when an account connects or refreshes (and by the
//! 10-minute housekeeping refresh), cached in memory and in kv `core:org-cache` so it still applies offline.
//! A failed fetch keeps what was cached. Nothing here is secret.

use crate::state::{HostState, S};
use crate::portal;
use mini_contract::{now_ms, MiniResult};
use mini_store::AccountRow;
use serde_json::{json, Map, Value};
use std::collections::HashMap;

pub const NS: &str = "core:org-cache";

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
}

impl OrgEntry {
    fn to_json(&self) -> Value {
        json!({
            "policyAt": self.policy_at, "policies": self.policies, "skillsAt": self.skills_at,
            "skills": self.skills.iter().map(|s| json!({"name": s.name, "description": s.description, "version": s.version, "body": s.body})).collect::<Vec<_>>(),
        })
    }
    fn from_json(v: &Value) -> OrgEntry {
        OrgEntry {
            policy_at: v["policyAt"].as_i64(),
            policies: v["policies"].as_object().cloned().unwrap_or_default(),
            skills_at: v["skillsAt"].as_i64(),
            skills: v["skills"]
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
                .collect(),
        }
    }
}

#[derive(Default)]
pub struct OrgCache {
    map: HashMap<String, OrgEntry>,
}

fn key(acct: &str, org: &str) -> String {
    format!("{acct}/{org}")
}

/// The cached entry for an org of an account (memory first, then the database).
pub fn get(state: &HostState, acct: &str, org: &str) -> Option<OrgEntry> {
    let k = key(acct, org);
    if let Some(e) = state.org_cache.lock().unwrap().map.get(&k) {
        return Some(e.clone());
    }
    let v = state.store.kv_get(NS, &k).ok().flatten()?;
    let e = OrgEntry::from_json(&v);
    state.org_cache.lock().unwrap().map.insert(k, e.clone());
    Some(e)
}

pub fn put(state: &HostState, acct: &str, org: &str, entry: OrgEntry) {
    let k = key(acct, org);
    let _ = state.store.kv_set(NS, &k, &entry.to_json());
    state.org_cache.lock().unwrap().map.insert(k, entry);
}

/// Forget everything cached for an account (sign out).
pub fn forget_account(state: &HostState, acct: &str) {
    let prefix = format!("{acct}/");
    state.org_cache.lock().unwrap().map.retain(|k, _| !k.starts_with(&prefix));
    if let Ok(keys) = state.store.kv_list(NS, &prefix) {
        for k in keys {
            let _ = state.store.kv_delete(NS, &k);
        }
    }
}

/// Fetch the published policy and team skills of every org in `me` and cache them. Fail-soft per org and per kind.
pub async fn sync(state: &S, acct: &AccountRow, me: &Value) {
    for org in me["orgs"].as_array().into_iter().flatten() {
        let Some(org_id) = org["id"].as_str() else { continue };
        let mut entry = get(state, &acct.id, org_id).unwrap_or_default();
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
        if changed {
            put(state, &acct.id, org_id, entry);
        }
    }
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
