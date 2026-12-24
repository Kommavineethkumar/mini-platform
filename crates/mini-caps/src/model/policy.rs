//! Org policy limits on model calls (`models.*`; CONTRACT § 4 "Org policy"). The host passes the published policy
//! through `HostEnv::org_policy`; a key the org has not published is not enforced.
//!
//! * `models.allowedProviders`: provider kinds members may use.
//! * `models.allowOwnKeys`: `false` refuses providers that use an API key the person added (local keyless ones stay).
//! * `models.maxTokensPerRun`: input + output tokens an agent run may use through `model/complete` (0 = no limit).
//! * `models.defaultModel`: `model` or `provider/model`, used when neither the call nor the person's own routing
//!   names one. A default no configured (and allowed) provider offers is ignored, never an error.
//! * `data.blockSecretsInPrompts`: `true` removes what looks like a credential (API keys, tokens, private keys,
//!   `password=…` pairs) from everything sent to a model and leaves a visible marker in its place.

use super::wire::{Block, Request};
use super::Provider;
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
            return Err(denied(format!("Your organisation doesn't allow {kind} models here. Pick another provider in Settings › Agent › Models."), "models.allowedProviders"));
        }
    }
    if models["allowOwnKeys"].as_bool() == Some(false) && has_key {
        return Err(denied("Your organisation doesn't allow models that use your own API keys here. Use a local model, or ask an admin.".into(), "models.allowOwnKeys"));
    }
    Ok(())
}

/// [`check_provider`] for a configured provider. A **gateway** provider is the organization's own: it is not "your own API key",
/// so `models.allowOwnKeys: false` lets it through (and still refuses a personal key). The provider-kind list applies to both.
pub fn check_provider_for(policy: &Value, p: &Provider) -> MiniResult<()> {
    check_provider(policy, p.kind.as_str(), (p.api_key_item.is_some() || p.kind == super::Kind::LocalAgent) && !p.gateway)
}

/// May `model` be used through `p`? [`check_provider_for`], plus the models the org's gateway offers (`gatewayAllowedModels`,
/// supplied by the host from the gateway settings; empty or absent = every model the gateway has).
pub fn check_use(policy: &Value, p: &Provider, model: &str) -> MiniResult<()> {
    check_provider_for(policy, p)?;
    if p.gateway {
        if let Some(list) = policy["gatewayAllowedModels"].as_array().filter(|l| !l.is_empty()) {
            let bare = model.split_once('/').map(|(_, m)| m).unwrap_or(model);
            if !list.iter().any(|m| m.as_str().is_some_and(|m| m == model || m == bare)) {
                return Err(denied(format!("Your organisation's gateway doesn't offer {model}. Pick one of its models in Settings › Agent › Models."), "models.gatewayAllowedModels"));
            }
        }
    }
    Ok(())
}

/// `models.maxTokensPerRun`, 0 when absent.
pub fn run_limit(policy: &Value) -> u64 {
    policy["models"]["maxTokensPerRun"].as_u64().unwrap_or(0)
}

/// `models.defaultModel` resolved against what is configured: `(provider id, model)`. Only a provider the org
/// allows counts, so the default can never route a call somewhere `check_provider` would refuse.
pub fn default_route(policy: &Value, providers: &[Provider]) -> Option<(String, String)> {
    let want = policy["models"]["defaultModel"].as_str().map(str::trim).filter(|s| !s.is_empty())?;
    let allowed = |p: &Provider| check_provider_for(policy, p).is_ok();
    if let Some((pid, model)) = want.split_once('/') {
        if let Some(p) = providers.iter().find(|p| p.id == pid && allowed(p) && check_use(policy, p, model).is_ok()) {
            return Some((p.id.clone(), model.to_string()));
        }
    }
    providers.iter().find(|p| allowed(p) && check_use(policy, p, want).is_ok() && p.models.iter().any(|m| m == want)).map(|p| (p.id.clone(), want.to_string()))
}

/// `data.blockSecretsInPrompts` is on only for an explicit `true`.
pub fn block_secrets(policy: &Value) -> bool {
    policy["data"]["blockSecretsInPrompts"].as_bool() == Some(true)
}

pub const SECRET_MARK: &str = "[removed: looks like a secret, blocked by your organisation's policy]";

fn is_sep(c: char) -> bool {
    c.is_whitespace() || matches!(c, '"' | '\'' | '`' | ',' | ';' | '(' | ')' | '[' | ']' | '{' | '}' | '<' | '>')
}

fn token_chars(t: &str, ok: impl Fn(char) -> bool) -> bool {
    t.chars().all(ok)
}

/// Does a token (no spaces) look like a credential by its shape? Prefixes of well-known providers with the
/// length they really have, or a JWT. Deliberately narrow: a false alarm replaces text the model needed.
fn secret_shape(t: &str) -> bool {
    let n = t.len();
    if n < 20 {
        return false;
    }
    let key = |c: char| c.is_ascii_alphanumeric() || c == '_' || c == '-';
    for (prefix, min) in [("sk-ant-", 24), ("sk-", 28), ("sk_live_", 24), ("sk_test_", 24), ("rk_live_", 24), ("ghp_", 36), ("gho_", 36), ("ghu_", 36), ("ghs_", 36), ("ghr_", 36), ("github_pat_", 40), ("glpat-", 20), ("xoxb-", 24), ("xoxp-", 24), ("xoxa-", 24), ("xoxs-", 24), ("npm_", 36), ("AIza", 39)] {
        if n >= min && t.starts_with(prefix) && token_chars(&t[prefix.len()..], key) {
            return true;
        }
    }
    if n == 20 && (t.starts_with("AKIA") || t.starts_with("ASIA")) && token_chars(t, |c| c.is_ascii_uppercase() || c.is_ascii_digit()) {
        return true;
    }
    // JWT: header and payload are base64url JSON ("eyJ…"), then a signature.
    if n >= 40 && t.starts_with("eyJ") {
        let mut parts = t.split('.');
        if let (Some(p0), Some(p1), Some(p2), None) = (parts.next(), parts.next(), parts.next(), parts.next()) {
            return p1.starts_with("eyJ")
                && !p2.is_empty()
                && token_chars(p0, key)
                && token_chars(p1, key)
                && token_chars(p2, key);
        }
    }
    false
}

/// Names that make the value after `=` or `:` a secret (`password=hunter2`, `API_KEY: abc123`).
fn secret_name(name: &str) -> bool {
    let trimmed = name.trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '_');
    if trimmed.len() < 3 {
        return false;
    }
    let mut buf = [0u8; 64];
    let mut len = 0usize;
    for b in trimmed.bytes() {
        if b == b'-' || b == b'_' {
            continue;
        }
        if len >= buf.len() {
            let n: String = trimmed.to_ascii_lowercase().replace(['-', '_'], "");
            return ["password", "passwd", "pwd", "secret", "apikey", "accesstoken", "authtoken", "privatekey", "clientsecret"].iter().any(|k| n.ends_with(k));
        }
        buf[len] = b.to_ascii_lowercase();
        len += 1;
    }
    let tail = &buf[..len];
    [b"password".as_slice(), b"passwd", b"pwd", b"secret", b"apikey", b"accesstoken", b"authtoken", b"privatekey", b"clientsecret"]
        .iter()
        .any(|k| tail.ends_with(k))
}

fn placeholder(v: &str) -> bool {
    v.chars().all(|c| matches!(c, '*' | 'x' | 'X' | '.' | '•')) || v.starts_with('$') || v.starts_with("<") || v.eq_ignore_ascii_case("null") || v.eq_ignore_ascii_case("none") || v.eq_ignore_ascii_case("true") || v.eq_ignore_ascii_case("false")
}

/// Returns `Some(prefix_keep_bytes)` if `t` should be replaced with `t[..prefix_keep_bytes] + SECRET_MARK`.
#[inline]
fn token_scrub_split(t: &str) -> Option<usize> {
    if t.is_empty() {
        return None;
    }
    if secret_shape(t) {
        return Some(0);
    }
    if let Some(i) = t.find(['=', ':']) {
        let (name, rest) = (&t[..i], &t[i + 1..]);
        let rest = rest.trim_start_matches(['=', ':']);
        if !name.is_empty() && rest.len() >= 6 && secret_name(name) && !placeholder(rest) {
            return Some(i + 1);
        }
        if secret_shape(rest) {
            return Some(i + 1);
        }
    }
    None
}

fn scrub_cow(text: &str) -> (std::borrow::Cow<'_, str>, usize) {
    let mut hits = 0usize;
    // Fast path: most prompts have no PEM blocks; only allocate `body` if one is actually scrubbed.
    let body: std::borrow::Cow<'_, str> = if text.contains("-----BEGIN ") {
        let mut buf = String::with_capacity(text.len());
        let mut rest = text;
        while let Some(start) = rest.find("-----BEGIN ") {
            let after = &rest[start..];
            let Some(label_end) = after[11..].find("-----") else { break };
            if !after[11..11 + label_end].contains("PRIVATE KEY") {
                buf.push_str(&rest[..start + 11]);
                rest = &rest[start + 11..];
                continue;
            }
            buf.push_str(&rest[..start]);
            hits += 1;
            buf.push_str(SECRET_MARK);
            rest = match after.find("-----END ") {
                Some(e) => match after[e + 9..].find("-----") {
                    Some(close) => &after[e + 9 + close + 5..],
                    None => "",
                },
                None => "",
            };
        }
        if hits == 0 {
            std::borrow::Cow::Borrowed(text)
        } else {
            buf.push_str(rest);
            std::borrow::Cow::Owned(buf)
        }
    } else {
        std::borrow::Cow::Borrowed(text)
    };

    let src = body.as_ref();
    let mut out: Option<String> = None;
    let mut copied = 0usize;
    let mut tok_start = 0usize;
    for (idx, c) in src.char_indices() {
        if is_sep(c) {
            let tok = &src[tok_start..idx];
            if let Some(keep) = token_scrub_split(tok) {
                let buf = out.get_or_insert_with(|| String::with_capacity(src.len() + 64));
                buf.push_str(&src[copied..tok_start + keep]);
                buf.push_str(SECRET_MARK);
                copied = idx;
                hits += 1;
            }
            tok_start = idx + c.len_utf8();
        }
    }
    let tok = &src[tok_start..];
    if let Some(keep) = token_scrub_split(tok) {
        let buf = out.get_or_insert_with(|| String::with_capacity(src.len() + 64));
        buf.push_str(&src[copied..tok_start + keep]);
        buf.push_str(SECRET_MARK);
        copied = src.len();
        hits += 1;
    }
    if let Some(mut buf) = out {
        buf.push_str(&src[copied..]);
        (std::borrow::Cow::Owned(buf), hits)
    } else {
        (body, hits)
    }
}

/// Replace what looks like a credential in `text`; returns the new text and how many things were replaced.
pub fn scrub(text: &str) -> (String, usize) {
    let (cow, hits) = scrub_cow(text);
    (cow.into_owned(), hits)
}

fn scrub_value(v: &mut Value, hits: &mut usize) {
    match v {
        Value::String(s) => {
            let (cow, n) = scrub_cow(s);
            if n > 0 {
                *s = cow.into_owned();
                *hits += n;
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| scrub_value(x, hits)),
        Value::Object(o) => o.values_mut().for_each(|x| scrub_value(x, hits)),
        _ => {}
    }
}

/// Remove credentials from everything a request would send (system prompt, text, tool results and tool inputs).
/// Returns how many were removed.
pub fn scrub_request(req: &mut Request) -> usize {
    let mut hits = 0;
    if let Some(sys) = req.system.as_mut() {
        let (t, n) = scrub(sys);
        *sys = t;
        hits += n;
    }
    if let Some(t) = req.tail.as_mut() {
        let (x, n) = scrub(t);
        *t = x;
        hits += n;
    }
    for m in &mut req.messages {
        for b in &mut m.blocks {
            match b {
                Block::Text(t) => {
                    let (x, n) = scrub(t);
                    *t = x;
                    hits += n;
                }
                Block::ToolResult { content, .. } => {
                    let (x, n) = scrub(content);
                    *content = x;
                    hits += n;
                }
                Block::ToolUse { input, .. } => scrub_value(input, &mut hits),
                Block::Image { .. } | Block::Thinking { .. } | Block::RedactedThinking { .. } => {}
            }
        }
    }
    hits
}

/// Tokens used so far by each agent run (this process only; a run is short-lived).
#[derive(Default)]
pub struct RunTokens(Mutex<HashMap<String, u64>>);

impl RunTokens {
    /// Tokens the run may still use, or an error once the limit is reached.
    pub fn remaining(&self, run: &str, limit: u64) -> MiniResult<u64> {
        let used = self.0.lock().unwrap().get(run).copied().unwrap_or(0);
        if used >= limit {
            return Err(denied(format!("This run reached your organisation's limit of {limit} tokens. Start a new task to continue."), "models.maxTokensPerRun"));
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
    fn default_model_resolves_only_to_an_allowed_configured_provider() {
        let providers = super::super::parse_providers(Some(json!([
            {"id": "local", "kind": "ollama", "models": ["llama3"]},
            {"id": "cloud", "kind": "anthropic", "apiKeyItem": "it_1", "models": ["claude-sonnet-4-5"]}
        ])))
        .unwrap();
        let by = |m: &str| json!({"models": {"defaultModel": m}});
        assert_eq!(default_route(&by("claude-sonnet-4-5"), &providers), Some(("cloud".into(), "claude-sonnet-4-5".into())));
        assert_eq!(default_route(&by("local/llama3"), &providers), Some(("local".into(), "llama3".into())));
        assert_eq!(default_route(&by("nope"), &providers), None, "an unknown model is ignored, not an error");
        assert_eq!(default_route(&json!({}), &providers), None);
        assert_eq!(default_route(&by("  "), &providers), None);
        let no_keys = json!({"models": {"defaultModel": "claude-sonnet-4-5", "allowOwnKeys": false}});
        assert_eq!(default_route(&no_keys, &providers), None, "never routes to a provider the org refuses");
    }

    #[test]
    fn a_gateway_provider_is_not_a_personal_key_and_has_its_own_model_list() {
        let providers = super::super::active_providers(
            Some(json!([{"id": "mine", "kind": "anthropic", "apiKeyItem": "it_1", "models": ["claude-own"]}])),
            &json!({"gatewayProviders": [{"id": "gw", "kind": "anthropic", "apiKeyItem": "it_p", "apiKeyField": "token", "models": ["claude-a", "claude-b"]}]}),
        )
        .unwrap();
        assert_eq!(providers.len(), 2);
        let (mine, gw) = (&providers[0], &providers[1]);
        assert!(gw.gateway && gw.api_key_field.as_deref() == Some("token") && !mine.gateway);
        let off = json!({"models": {"allowOwnKeys": false}, "gatewayAllowedModels": ["claude-a"]});
        assert!(check_provider_for(&off, mine).is_err());
        assert!(check_provider_for(&off, gw).is_ok());
        assert!(check_use(&off, gw, "claude-a").is_ok());
        assert!(check_use(&off, gw, "gw/claude-a").is_ok(), "a provider prefix is ignored");
        assert_eq!(check_use(&off, gw, "claude-b").unwrap_err().detail.unwrap()["policy"], "models.gatewayAllowedModels");
        let kinds = json!({"models": {"allowedProviders": ["ollama"]}});
        assert!(check_use(&kinds, gw, "claude-a").is_err(), "the kind list still applies");
        // the org default resolves to the gateway and only to an allowed model of it
        let d = |m: &str| json!({"models": {"allowOwnKeys": false, "defaultModel": m}, "gatewayAllowedModels": ["claude-a"]});
        assert_eq!(default_route(&d("gw/claude-a"), &providers), Some(("gw".into(), "claude-a".into())));
        assert_eq!(default_route(&d("claude-b"), &providers), None);
        assert_eq!(default_route(&d("claude-own"), &providers), None, "never the personal key");
    }

    #[test]
    fn secrets_are_removed_but_ordinary_text_is_not() {
        let key = format!("sk-ant-api03-{}", "a1B2c3D4".repeat(4));
        let (t, n) = scrub(&format!("use {key} for the call, then API_KEY={key}"));
        assert_eq!(n, 2, "{t}");
        assert!(!t.contains("a1B2c3D4") && t.contains(SECRET_MARK) && t.contains("API_KEY="), "{t}");
        let (t, n) = scrub("password=hunter2hunter2 and \"token\": \"abcdef123456\" ok");
        assert!(n >= 1 && !t.contains("hunter2hunter2"), "{t}");
        let (t, n) = scrub(&format!("aws {} done", "AKIAIOSFODNN7EXAMPLE"));
        assert_eq!((n, t.contains("AKIA")), (1, false));
        let jwt = format!("eyJ{}.eyJ{}.{}", "h".repeat(20), "p".repeat(20), "s".repeat(20));
        assert_eq!(scrub(&jwt).1, 1);
        let pem = "before\n-----BEGIN RSA PRIVATE KEY-----\nMIIEabc\n-----END RSA PRIVATE KEY-----\nafter";
        let (t, n) = scrub(pem);
        assert_eq!(n, 1);
        assert!(t.starts_with("before") && t.ends_with("after") && !t.contains("MIIE"), "{t}");
        for ok in ["The password field is required", "token: abc", "sk-short", "password=***", "password=$PASSWORD", "see https://example.com/a?b=c", "-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----", "commit 0123456789abcdef0123456789abcdef01234567"] {
            let (t, n) = scrub(ok);
            assert_eq!((n, t.as_str()), (0, ok), "false alarm on {ok:?}");
        }
        assert!(block_secrets(&json!({"data": {"blockSecretsInPrompts": true}})));
        assert!(!block_secrets(&json!({"data": {"blockSecretsInPrompts": "yes"}})), "only a real true turns it on");
        assert!(!block_secrets(&json!({})));
    }

    #[test]
    fn a_request_is_scrubbed_everywhere_it_carries_text() {
        let key = format!("ghp_{}", "Z9y8X7w6".repeat(5));
        let mut req = Request::parse(&json!({
            "system": format!("token is {key}"),
            "messages": [
                {"role": "user", "content": format!("here {key}")},
                {"role": "assistant", "content": [{"type": "tool_use", "id": "t1", "name": "run", "input": {"cmd": format!("curl -H {key}")}}]},
                {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "t1", "content": format!("echo {key}")}]}
            ]
        }))
        .unwrap();
        assert_eq!(scrub_request(&mut req), 4);
        let all = format!("{:?}", (&req.system, &req.messages));
        assert!(!all.contains("Z9y8X7w6"), "{all}");
        assert_eq!(scrub_request(&mut req), 0, "nothing left to remove");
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
