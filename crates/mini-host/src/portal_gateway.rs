//! The org model gateway of a connected portal (`GET /portal/v1/orgs/{org}/gateway`), as far as `ModelCap` needs it.
//!
//! Each org's **public** gateway summary (no keys: members only see `keySet`) is cached in kv `core:portal_gateway`, key = `{accountId}/{orgId}` (two accounts can share an org id):
//! `{accountId, portalUrl, tokenItem, orgId, workspaceIds, enabled, defaultModel, allowedModels, providers: [{id, kind, keySet}]}`.
//! It is fetched with the account refresh and again when the live event feed says `gateway.updated`, and it is removed when the
//! account disconnects. `org_policy` (env.rs) then lends the model capability synthesized **gateway providers** that point at
//! the portal and read the account's sign-in token from the vault: nothing secret is copied, and the upstream provider
//! keys never leave the portal.

use crate::portal;
use crate::state::{HostState, S};
use mini_contract::Context;
use mini_store::AccountRow;
use serde_json::{json, Map, Value};

pub const NS: &str = "core:portal_gateway";

/// The kv key of one org's summary under one account.
fn key(account: &str, org_id: &str) -> String {
    format!("{account}/{org_id}")
}

/// What the host keeps for one org (see the module docs).
fn summary(acct: &AccountRow, org_id: &str, workspace_ids: Vec<String>, gateway: &Value) -> Value {
    let providers: Vec<Value> = gateway["providers"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| Some(json!({"id": p["id"].as_str()?, "kind": p["kind"].as_str()?, "keySet": p["keySet"].as_bool().unwrap_or(false)})))
        .collect();
    let models: Vec<&str> = gateway["allowedModels"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    json!({
        "accountId": acct.id, "portalUrl": acct.portal_url, "tokenItem": acct.token_item, "orgId": org_id, "workspaceIds": workspace_ids,
        "enabled": gateway["enabled"].as_bool().unwrap_or(false),
        "defaultModel": gateway["defaultModel"].as_str().filter(|s| !s.is_empty()),
        "allowedModels": models, "providers": providers,
    })
}

fn workspace_ids(me: &Value, org_id: &str) -> Vec<String> {
    me["orgs"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|o| o["id"].as_str() == Some(org_id))
        .map(|o| o["workspaces"].as_array().into_iter().flatten().filter_map(|w| w["id"].as_str().map(String::from)).collect())
        .unwrap_or_default()
}

/// Fetches one org's gateway summary and stores it. A portal that is unreachable keeps the cached copy; one that says the
/// gateway is not there (`403`/`404`: an old portal, or the person lost access) removes it.
pub async fn sync_org(state: &S, acct: &AccountRow, me: &Value, org_id: &str) {
    match portal::call(state, acct, "GET", &format!("orgs/{}/gateway", portal::enc(org_id)), None).await {
        Ok(r) if r.ok() => {
            let v = summary(acct, org_id, workspace_ids(me, org_id), &r.json()["gateway"]);
            if let Err(e) = state.store.kv_set(NS, &key(&acct.id, org_id), &v) {
                tracing::info!(org = org_id, error = %e.message, "gateway summary not stored");
            }
        }
        Ok(r) if r.status == 403 || r.status == 404 => {
            let _ = state.store.kv_delete(NS, &key(&acct.id, org_id));
        }
        Ok(r) => tracing::info!(org = org_id, status = r.status, "org gateway not available; using the cached copy"),
        Err(e) => tracing::info!(org = org_id, error = %e.message, "org gateway not refreshed; using the cached copy"),
    }
}

/// Every org in `me`; cached summaries of orgs the account no longer belongs to are dropped.
pub async fn sync(state: &S, acct: &AccountRow, me: &Value) {
    let orgs: Vec<String> = me["orgs"].as_array().into_iter().flatten().filter_map(|o| o["id"].as_str().map(String::from)).collect();
    for org in &orgs {
        sync_org(state, acct, me, org).await;
    }
    let keep: Vec<String> = orgs.iter().map(|o| key(&acct.id, o)).collect();
    if let Ok(keys) = state.store.kv_list(NS, &format!("{}/", acct.id)) {
        let gone: Vec<String> = keys.into_iter().filter(|k| !keep.contains(k)).collect();
        let _ = state.store.kv_delete_many(NS, &gone);
    }
}

/// Forget the summaries of an account (sign out).
pub fn forget_account(state: &HostState, account: &str) {
    if let Ok(keys) = state.store.kv_list(NS, &format!("{account}/")) {
        let _ = state.store.kv_delete_many(NS, &keys);
    }
}

/// The model a gateway model name belongs to, for splitting one allow-list over two wire formats.
fn is_claude(model: &str) -> bool {
    model.to_ascii_lowercase().contains("claude")
}

/// `gatewayProviders`, `gatewayAllowedModels` and a fallback `models.defaultModel` for `ctx`, or `None` when the context is not in
/// an org whose gateway is on and has at least one provider with a key.
pub fn additions(entry: &Value, ctx: &Context) -> Option<Map<String, Value>> {
    if entry["enabled"].as_bool() != Some(true) || ctx.account.as_deref() != entry["accountId"].as_str() || ctx.org.as_deref() != entry["orgId"].as_str() {
        return None;
    }
    let (portal_url, org_id, token) = (entry["portalUrl"].as_str()?, entry["orgId"].as_str()?, entry["tokenItem"].as_str()?);
    // Provider kinds that can serve a wire format, once each (the portal picks the stored provider of that kind).
    let mut kinds: Vec<&str> = Vec::new();
    for p in entry["providers"].as_array().into_iter().flatten().filter(|p| p["keySet"].as_bool() == Some(true)) {
        if let Some(k) = p["kind"].as_str().filter(|k| matches!(*k, "anthropic" | "openai" | "openai_compatible")) {
            if !kinds.contains(&k) {
                kinds.push(k);
            }
        }
    }
    if kinds.is_empty() {
        return None;
    }
    let allowed: Vec<String> = entry["allowedModels"].as_array().into_iter().flatten().filter_map(|m| m.as_str().map(String::from)).collect();
    let base = format!("{}/portal/v1/orgs/{}/gateway", portal_url.trim_end_matches('/'), portal::enc(org_id));
    // The portal's workspace id (not the host's `acct/ws` form), and only one this account really has.
    let workspace = portal::raw_workspace(ctx).filter(|w| entry["workspaceIds"].as_array().into_iter().flatten().any(|x| x.as_str() == Some(w.as_str())));
    let single = kinds.len() == 1;
    let mut models: Vec<Vec<String>> = kinds.iter().map(|kind| allowed.iter().filter(|m| single || is_claude(m) == (*kind == "anthropic")).cloned().collect()).collect();
    // The org's default model is offered (in pickers, and for a call that names no model) even when no allow-list lists it:
    // it goes to the descriptor that speaks its wire format.
    let default = entry["defaultModel"].as_str();
    let home = default.map(|m| {
        let want_anthropic = is_claude(m);
        kinds.iter().position(|k| (*k == "anthropic") == want_anthropic).unwrap_or(0)
    });
    if let (Some(m), Some(i)) = (default, home) {
        if !models[i].iter().any(|x| x == m) && !models.iter().any(|l| l.iter().any(|x| x == m)) {
            models[i].push(m.to_string());
        }
    }
    let descriptors: Vec<Value> = kinds
        .iter()
        .zip(models)
        .map(|(kind, models)| {
            let anthropic = *kind == "anthropic";
            let mut headers = json!({"X-Mini-Provider-Kind": kind});
            if let Some(w) = &workspace {
                headers["X-Mini-Workspace"] = json!(w);
            }
            json!({
                "id": format!("gateway-{}", kind.replace('_', "-")), "kind": kind, "gateway": true,
                // Anthropic clients append `/v1/messages`; OpenAI ones append `/chat/completions` to a base that ends in `/v1`.
                "baseUrl": if anthropic { base.clone() } else { format!("{base}/v1") },
                "apiKeyItem": token, "apiKeyField": "token", "models": models, "headers": headers,
            })
        })
        .collect();
    let mut out = Map::new();
    if !allowed.is_empty() {
        out.insert("gatewayAllowedModels".into(), json!(allowed));
    }
    if let Some(m) = default {
        let in_models = |d: &&Value| d["models"].as_array().is_some_and(|l| l.iter().any(|x| x.as_str() == Some(m)));
        if let Some(d) = descriptors.iter().find(in_models).or_else(|| descriptors.first()) {
            out.insert("gatewayDefaultModel".into(), json!(format!("{}/{m}", d["id"].as_str().unwrap_or_default())));
        }
    }
    out.insert("gatewayProviders".into(), Value::Array(descriptors));
    Some(out)
}

/// The org's summary with the account's live row merged in, cached in the org cache until a `core:` write or an account change.
fn merged_entry(state: &HostState, account: &str, org: &str) -> Option<std::sync::Arc<Value>> {
    let rev = crate::orgdata::gateway_rev(state);
    if let Some(hit) = crate::orgdata::gateway_cached(state, account, org, rev) {
        return hit;
    }
    // A failed read is not cached.
    let entry = state.store.kv_get(NS, &key(account, org)).ok()?.map(|mut entry| {
        // The account's live row wins over the cached copy: a new sign-in replaces the token item and the portal may have moved.
        if let Some(a) = state.store.account_get(account).ok().flatten() {
            entry["portalUrl"] = json!(a.portal_url);
            if let Some(item) = a.token_item {
                entry["tokenItem"] = json!(item);
            }
        }
        std::sync::Arc::new(entry)
    });
    crate::orgdata::gateway_put(state, account, org, rev, entry.clone());
    entry
}

/// `policy` (the published areas) plus what the org's gateway offers. A `models.defaultModel` the org published itself is kept.
pub fn augment(state: &HostState, ctx: &Context, mut policy: Value) -> Value {
    let (Some(account), Some(org)) = (ctx.account.as_deref(), ctx.org.as_deref()) else { return policy };
    let Some(entry) = merged_entry(state, account, org) else { return policy };
    let Some(mut add) = additions(&entry, ctx) else { return policy };
    let Some(obj) = policy.as_object_mut() else { return policy };
    if let Some(Value::String(default)) = add.remove("gatewayDefaultModel") {
        let models = obj.entry("models").or_insert_with(|| json!({}));
        if let Some(m) = models.as_object_mut() {
            if m.get("defaultModel").and_then(Value::as_str).is_none_or(|s| s.trim().is_empty()) {
                m.insert("defaultModel".into(), json!(default));
            }
        }
    }
    obj.extend(add);
    policy
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acct() -> AccountRow {
        AccountRow {
            id: "acct_1".into(),
            portal_url: "https://portal.acme.test/".into(),
            user: json!({"id": "u1"}),
            me: json!({}),
            status: "online".into(),
            token_item: Some("vit_tok".into()),
            created_at: 0,
            updated_at: 0,
        }
    }

    fn ctx(ws: &str) -> Context {
        Context { account: Some("acct_1".into()), org: Some("org_1".into()), workspace: ws.into(), project: None }
    }

    fn entry(gateway: Value) -> Value {
        summary(&acct(), "org_1", vec!["ws_e".into()], &gateway)
    }

    #[test]
    fn the_summary_keeps_only_the_public_shape() {
        let e = entry(json!({"enabled": true, "defaultModel": "claude-sonnet-5-5", "allowedModels": ["claude-sonnet-5-5"], "monthlyBudgetMicros": 5,
            "providers": [{"id": "gwp_1", "kind": "anthropic", "keySet": true, "baseUrl": "https://x", "keyHint": "…1234"}]}));
        assert_eq!(e["accountId"], "acct_1");
        assert_eq!(e["tokenItem"], "vit_tok");
        assert_eq!(e["workspaceIds"], json!(["ws_e"]));
        assert_eq!(e["providers"], json!([{"id": "gwp_1", "kind": "anthropic", "keySet": true}]));
        assert!(e.get("monthlyBudgetMicros").is_none() && !e.to_string().contains("1234"));
    }

    #[test]
    fn an_enabled_gateway_with_a_key_becomes_provider_descriptors() {
        let e = entry(json!({"enabled": true, "defaultModel": "claude-sonnet-5-5", "allowedModels": ["claude-sonnet-5-5", "gpt-4o"],
            "providers": [{"id": "a", "kind": "anthropic", "keySet": true}, {"id": "o", "kind": "openai", "keySet": true}, {"id": "n", "kind": "openai", "keySet": false}]}));
        let add = additions(&e, &ctx("acct_1/ws_e")).unwrap();
        let ps = add["gatewayProviders"].as_array().unwrap();
        assert_eq!(ps.len(), 2);
        assert_eq!(ps[0]["id"], "gateway-anthropic");
        assert_eq!(ps[0]["baseUrl"], "https://portal.acme.test/portal/v1/orgs/org_1/gateway");
        assert_eq!((ps[0]["apiKeyItem"].as_str(), ps[0]["apiKeyField"].as_str(), ps[0]["gateway"].as_bool()), (Some("vit_tok"), Some("token"), Some(true)));
        assert_eq!(ps[0]["headers"], json!({"X-Mini-Workspace": "ws_e", "X-Mini-Provider-Kind": "anthropic"}));
        assert_eq!(ps[1]["headers"]["X-Mini-Provider-Kind"], "openai");
        assert_eq!(ps[0]["models"], json!(["claude-sonnet-5-5"]));
        assert_eq!(ps[1]["baseUrl"], "https://portal.acme.test/portal/v1/orgs/org_1/gateway/v1");
        assert_eq!(ps[1]["models"], json!(["gpt-4o"]));
        assert_eq!(add["gatewayAllowedModels"], json!(["claude-sonnet-5-5", "gpt-4o"]));
        assert_eq!(add["gatewayDefaultModel"], "gateway-anthropic/claude-sonnet-5-5");
    }

    #[test]
    fn nothing_is_offered_when_off_keyless_or_in_another_org_or_account() {
        let on = |providers: Value| entry(json!({"enabled": true, "providers": providers}));
        assert!(additions(&entry(json!({"enabled": false, "providers": [{"id": "a", "kind": "anthropic", "keySet": true}]})), &ctx("acct_1/ws_e")).is_none());
        assert!(additions(&on(json!([{"id": "a", "kind": "anthropic", "keySet": false}])), &ctx("acct_1/ws_e")).is_none());
        assert!(additions(&on(json!([{"id": "g", "kind": "google", "keySet": true}])), &ctx("acct_1/ws_e")).is_none(), "no proxy for this kind");
        let e = on(json!([{"id": "a", "kind": "anthropic", "keySet": true}]));
        assert!(additions(&e, &Context { org: Some("org_2".into()), ..ctx("acct_1/ws_e") }).is_none());
        assert!(additions(&e, &Context { account: Some("acct_2".into()), ..ctx("acct_2/ws_e") }).is_none());
        assert!(additions(&e, &Context { account: None, org: None, workspace: "local:ws_1".into(), project: None }).is_none());
    }

    #[test]
    fn no_workspace_header_for_a_workspace_the_account_does_not_have() {
        let e = on_anthropic();
        let ps = additions(&e, &ctx("acct_1/ws_zzz")).unwrap();
        assert!(ps["gatewayProviders"][0]["headers"].get("X-Mini-Workspace").is_none());
        assert_eq!(ps["gatewayProviders"][0]["headers"]["X-Mini-Provider-Kind"], "openai_compatible");
        // no allow-list, no default: nothing to enforce
        assert!(ps.get("gatewayAllowedModels").is_none() && ps.get("gatewayDefaultModel").is_none());
    }

    fn on_anthropic() -> Value {
        entry(json!({"enabled": true, "providers": [{"id": "a", "kind": "openai_compatible", "keySet": true}, {"id": "b", "kind": "anthropic", "keySet": true}]}))
    }

    #[test]
    fn compatible_servers_keep_their_kind() {
        let ps = additions(&on_anthropic(), &ctx("acct_1/ws_e")).unwrap();
        let kinds: Vec<&str> = ps["gatewayProviders"].as_array().unwrap().iter().filter_map(|p| p["kind"].as_str()).collect();
        assert_eq!(kinds, ["openai_compatible", "anthropic"]);
        assert_eq!(ps["gatewayProviders"][0]["id"], "gateway-openai-compatible");
    }

    #[test]
    fn the_default_model_is_listed_even_without_an_allow_list() {
        let e = entry(json!({"enabled": true, "defaultModel": "claude-sonnet-5-5",
            "providers": [{"id": "o", "kind": "openai", "keySet": true}, {"id": "a", "kind": "anthropic", "keySet": true}]}));
        let add = additions(&e, &ctx("acct_1/ws_e")).unwrap();
        let ps = add["gatewayProviders"].as_array().unwrap();
        assert_eq!(ps[0]["models"], json!([]));
        assert_eq!(ps[1]["models"], json!(["claude-sonnet-5-5"]));
        assert_eq!(add["gatewayDefaultModel"], "gateway-anthropic/claude-sonnet-5-5");
        let e = entry(json!({"enabled": true, "defaultModel": "gpt-4o", "providers": [{"id": "o", "kind": "openai_compatible", "keySet": true}, {"id": "a", "kind": "anthropic", "keySet": true}]}));
        let add = additions(&e, &ctx("acct_1/ws_e")).unwrap();
        assert_eq!(add["gatewayProviders"][0]["models"], json!(["gpt-4o"]));
        assert_eq!(add["gatewayDefaultModel"], "gateway-openai-compatible/gpt-4o");
    }

    /// Sign-out drops every summary of the account in one write, and only that account's.
    #[test]
    fn forgetting_an_account_drops_only_its_summaries() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        for (a, o) in [("acct_1", "org_a"), ("acct_1", "org_b"), ("acct_1", "org_c"), ("acct_10", "org_a"), ("acct_2", "org_a")] {
            state.store.kv_set(NS, &key(a, o), &json!({ "enabled": true })).unwrap();
        }
        let before = state.store.kv_core_revision();
        forget_account(&state, "acct_1");
        assert_eq!(state.store.kv_core_revision() - before, 1, "one batched delete");
        assert_eq!(state.store.kv_list(NS, "").unwrap(), vec!["acct_10/org_a".to_string(), "acct_2/org_a".to_string()]);
        forget_account(&state, "nobody");
        assert_eq!(state.store.kv_list(NS, "").unwrap().len(), 2);
    }

    /// The merged entry is cached, and a summary write, an account change or a sign-out shows up on the next call.
    #[test]
    fn the_cached_entry_follows_summary_and_account_changes() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        let c = ctx("acct_1/ws_e");
        let base = json!({ "models": { "defaultModel": "" }, "net": { "allow": [] } });
        let key_of = |v: &Value| v["gatewayProviders"][0]["apiKeyItem"].clone();
        assert_eq!(augment(&state, &c, base.clone()), base, "no summary: unchanged");
        state.store.account_upsert(&acct()).unwrap();
        let on = json!({"enabled": true, "defaultModel": "claude-sonnet-5-5", "providers": [{"id": "a", "kind": "anthropic", "keySet": true}]});
        state.store.kv_set(NS, &key("acct_1", "org_1"), &entry(on)).unwrap();
        let first = augment(&state, &c, base.clone());
        assert_eq!(key_of(&first), json!("vit_tok"));
        assert_eq!(first["models"]["defaultModel"], json!("gateway-anthropic/claude-sonnet-5-5"));
        let rev = crate::orgdata::gateway_rev(&state);
        assert!(crate::orgdata::gateway_cached(&state, "acct_1", "org_1", rev).is_some_and(|e| e.is_some()), "cached");
        assert_eq!(augment(&state, &c, base.clone()), first, "a hit gives the same policy");
        // A new sign-in replaces the token item.
        state.store.account_upsert(&AccountRow { token_item: Some("vit_new".into()), ..acct() }).unwrap();
        assert_eq!(key_of(&augment(&state, &c, base.clone())), json!("vit_new"));
        // The org turns its gateway off.
        state.store.kv_set(NS, &key("acct_1", "org_1"), &entry(json!({"enabled": false}))).unwrap();
        assert_eq!(augment(&state, &c, base.clone()), base);
        state.store.kv_set(NS, &key("acct_1", "org_1"), &entry(json!({"enabled": true, "providers": [{"id": "a", "kind": "anthropic", "keySet": true}]}))).unwrap();
        assert!(augment(&state, &c, base.clone())["gatewayProviders"].is_array());
        forget_account(&state, "acct_1");
        assert_eq!(augment(&state, &c, base.clone()), base, "signed out");
    }
}
