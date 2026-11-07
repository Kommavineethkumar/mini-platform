//! Org policy limits on model calls (`models.*`; CONTRACT § 4 "Org policy"). The host passes the published policy
//! through `HostEnv::org_policy`; a key the org has not published is not enforced.
//!
//! * `models.allowedProviders`: provider kinds members may use.
//! * `models.allowOwnKeys`: `false` refuses providers that use an API key the person added (local keyless ones stay).
//! * `models.maxTokensPerRun`: input + output tokens an agent run may use through `model/complete` (0 = no limit).

use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;

fn denied(msg: String, key: &str) -> MiniError {
    MiniError::new(ErrorCode::DeniedByRule, msg).with_detail(json!({ "policy": key }))
}

/// May a provider of `kind` (with or without an API key) be used under this policy?
pub fn check_provider(policy: &Value, kind: &str, has_key: bool) -> MiniResult<()> {
    let models = &policy["models"];
    if let Some(list) = models["allowedProviders"].as_array().filter(|l| !l.is_empty()) {
        if !list.iter().any(|k| k.as_str() == Some(kind)) {
            return Err(denied(format!("Your organization doesn't allow {kind} models here. Pick another provider in Settings > Models."), "models.allowedProviders"));
        }
    }
    if models["allowOwnKeys"].as_bool() == Some(false) && has_key {
        return Err(denied("Your organization doesn't allow models that use your own API keys here. Use a local model, or ask an admin.".into(), "models.allowOwnKeys"));
    }
    Ok(())
}

/// `models.maxTokensPerRun`, 0 when absent.
pub fn run_limit(policy: &Value) -> u64 {
    policy["models"]["maxTokensPerRun"].as_u64().unwrap_or(0)
}

/// Tokens used so far by each agent run (this process only; a run is short-lived).
#[derive(Default)]
pub struct RunTokens(Mutex<HashMap<String, u64>>);

impl RunTokens {
    /// Tokens the run may still use, or an error once the limit is reached.
    pub fn remaining(&self, run: &str, limit: u64) -> MiniResult<u64> {
        let used = self.0.lock().unwrap().get(run).copied().unwrap_or(0);
        if used >= limit {
            return Err(denied(format!("This run reached your organization's limit of {limit} tokens. Start a new task to continue."), "models.maxTokensPerRun"));
        }
        Ok(limit - used)
    }

    pub fn add(&self, run: &str, tokens: u64) {
        let mut g = self.0.lock().unwrap();
        if g.len() > 5000 {
            g.clear();
        }
        *g.entry(run.to_string()).or_insert(0) += tokens;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn providers_and_keys() {
        let p = json!({"models": {"allowedProviders": ["ollama", "anthropic"], "allowOwnKeys": false}});
        assert!(check_provider(&p, "ollama", false).is_ok());
        assert!(check_provider(&p, "openai", false).is_err());
        let e = check_provider(&p, "anthropic", true).unwrap_err();
        assert_eq!(e.code, ErrorCode::DeniedByRule);
        assert_eq!(e.detail.unwrap()["policy"], "models.allowOwnKeys");
        assert!(check_provider(&json!({}), "openai", true).is_ok(), "nothing published, nothing enforced");
        assert!(check_provider(&json!({"models": {"allowedProviders": []}}), "openai", true).is_ok());
    }

    #[test]
    fn run_budget() {
        let r = RunTokens::default();
        assert_eq!(r.remaining("run_1", 100).unwrap(), 100);
        r.add("run_1", 60);
        assert_eq!(r.remaining("run_1", 100).unwrap(), 40);
        r.add("run_1", 50);
        assert!(r.remaining("run_1", 100).is_err());
        assert_eq!(r.remaining("run_2", 100).unwrap(), 100);
        assert_eq!(run_limit(&json!({"models": {"maxTokensPerRun": 7}})), 7);
        assert_eq!(run_limit(&json!({})), 0);
    }
}
