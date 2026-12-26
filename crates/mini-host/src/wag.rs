//! Agent IDs (Labs, `labs.agentids`): Workload Authorization Grants (WAG) for the MCP servers Mini connects to.
//!
//! WAG is an open OAuth profile (IETF draft-carleton-workload-authz-grant). Instead of one shared API key or
//! client secret, the agent platform (here, Mini) signs a short-lived grant for the one agent making the call. The
//! agent presents it at the server's token endpoint with the JWT bearer grant (RFC 7523) and gets an access token
//! that is scoped to that agent. The server's authorization server trusts Mini's issuer once, by its public keys.
//!
//! * Mini's issuer key is an Ed25519 key kept in `<profile>/wag/issuer.key` (0600). Grants are signed `EdDSA`.
//! * The key can be rotated: a new key signs from then on, and the retired key's public half stays in the published
//!   keys for [`PREVIOUS_GRACE_MS`] (kept in `<profile>/wag/previous.json`); its private half is gone at once.
//! * The next key can be made ahead of a rotation (`<profile>/wag/next.key`, 0600): its public half is published
//!   beside the signing key at once, so sign-in services have it cached before it signs, and the next rotation
//!   promotes it.
//! * A rotation because the key leaked takes the old key out of the published keys at once (no grace period), and
//!   throws away a prepared next key too, since it was kept in the same place.
//! * The issuer URL is where the person publishes Mini's discovery document and keys (they can't be served from
//!   this Mac's loopback address). Settings › MCP servers shows both documents to copy.
//! * Each grant names one agent in `sub` (`wimse://<issuer host>/agent/<agent>`), lives 45 seconds, carries a unique
//!   `jti`, and is recorded (who, which server, which scope, when) in the activity log and the recent list.
//! * Nothing here widens what an agent may do: a WAG server's tools are still actions that ask before they run,
//!   and the token only reaches the server the person configured.

use crate::state::HostState;
use base64::engine::general_purpose::URL_SAFE_NO_PAD as B64;
use base64::Engine as _;
use ed25519_dalek::{Signer, SigningKey, VerifyingKey};
use mini_contract::{now_ms, Actor, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// The core setting behind the Labs switch.
pub const LAB_SETTING: &str = "labs.agentids";
const NS: &str = "core:wag";
/// Grants live this long (the draft's profile and Claude's own platform use 45 seconds).
pub const GRANT_TTL_SECS: i64 = 45;
/// `nbf` is set this far before `iat` for clock skew.
const SKEW_SECS: i64 = 15;
const RECENT_MAX: usize = 50;
pub const GRANT_TYPE: &str = "urn:ietf:params:oauth:grant-type:jwt-bearer";
pub const TYP: &str = "oauth-wag+jwt";
pub const PLATFORM: &str = "mini";

/// Is the Labs switch on? Off unless the person turned it on.
pub fn enabled(state: &HostState) -> bool {
    state.store.setting_get(LAB_SETTING).ok().flatten().and_then(|v| v.as_bool()).unwrap_or(false)
}

// ---------------------------------------------------------------- the issuer key

fn key_path(profile: &Path) -> PathBuf {
    profile.join("wag").join("issuer.key")
}

fn previous_path(profile: &Path) -> PathBuf {
    profile.join("wag").join("previous.json")
}

fn next_path(profile: &Path) -> PathBuf {
    profile.join("wag").join("next.key")
}

/// How long a retired key's public half stays in the published keys after a rotation.
///
/// The retired key's own grants are dead within a minute (they live [`GRANT_TTL_SECS`]), so the window is not for
/// them; it is for the people and caches around the keys document. The person republishes it by hand wherever they
/// host it, some time after rotating, and sign-in services keep a fetched JWK Set for hours (a day is a common upper
/// bound for a cache or a refresh interval). Twenty-four hours covers one such cache lifetime and a day for the person
/// to republish, while still letting the old key drop out on its own soon after. Rotating because the key leaked
/// skips this window (see [`Rotation::Leaked`]).
pub const PREVIOUS_GRACE_MS: i64 = 24 * 60 * 60 * 1000;

/// One rotation at a time in this process, so two presses can't each retire a key the other just made.
static ROTATING: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn folder(profile: &Path) -> MiniResult<PathBuf> {
    let dir = profile.join("wag");
    std::fs::create_dir_all(&dir).map_err(|e| MiniError::internal(format!("could not create the Agent IDs folder: {e}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

/// Write a private key file that only this user can read (0600).
fn write_seed(path: &Path, seed: &[u8; 32], create_new: bool) -> std::io::Result<()> {
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true);
    if create_new {
        opts.create_new(true);
    } else {
        opts.create(true).truncate(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    use std::io::Write as _;
    let mut f = opts.open(path)?;
    f.write_all(seed)?;
    f.sync_all()
}

/// This profile's issuer key, made on first use.
pub fn signing_key(profile: &Path) -> MiniResult<SigningKey> {
    let path = key_path(profile);
    if let Ok(bytes) = std::fs::read(&path) {
        let seed: [u8; 32] = bytes.as_slice().try_into().map_err(|_| MiniError::internal("The Agent IDs key file is damaged."))?;
        return Ok(SigningKey::from_bytes(&seed));
    }
    folder(profile)?;
    let seed: [u8; 32] = rand::random();
    match write_seed(&path, &seed, true) {
        Ok(()) => Ok(SigningKey::from_bytes(&seed)),
        // Another caller made it first: use theirs.
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => signing_key(profile),
        Err(e) => Err(MiniError::internal(format!("could not save the Agent IDs key: {e}"))),
    }
}

/// A retired issuer key: its public half and until when it stays published.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Previous {
    pub key: VerifyingKey,
    /// When it was retired (ms).
    pub retired_at: i64,
    /// When it drops out of the published keys (ms).
    pub until: i64,
}

/// The retired key still in its grace period at `now` (ms), if any. A damaged or lapsed record counts as none.
pub fn previous_key(profile: &Path, now: i64) -> Option<Previous> {
    let v: Value = serde_json::from_slice(&std::fs::read(previous_path(profile)).ok()?).ok()?;
    let x: [u8; 32] = B64.decode(v["x"].as_str()?).ok()?.try_into().ok()?;
    let key = VerifyingKey::from_bytes(&x).ok()?;
    let (retired_at, until) = (v["retiredAt"].as_i64()?, v["until"].as_i64()?);
    if until <= now {
        // Its time is up: forget it (best effort; a later read ignores it anyway).
        let _ = std::fs::remove_file(previous_path(profile));
        return None;
    }
    Some(Previous { key, retired_at, until })
}

/// How a rotation treats the key it retires.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rotation {
    /// A planned rotation: the old key's public half stays published for [`PREVIOUS_GRACE_MS`], and a prepared next
    /// key (if any) becomes the signing key.
    Planned,
    /// The key leaked: the old key leaves the published keys at once (and so does any earlier retired key), and a
    /// prepared next key is thrown away for a fresh one, since it was kept beside the leaked key.
    Leaked,
}

/// A key made ahead of the next rotation: its public half and when it was made (ms, 0 when unknown).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Next {
    pub key: VerifyingKey,
    pub prepared_at: i64,
}

/// The prepared next key, if any. A damaged file counts as none.
pub fn next_key(profile: &Path) -> Option<Next> {
    let path = next_path(profile);
    let seed: [u8; 32] = std::fs::read(&path).ok()?.as_slice().try_into().ok()?;
    let prepared_at = std::fs::metadata(&path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as i64);
    Some(Next { key: SigningKey::from_bytes(&seed).verifying_key(), prepared_at })
}

/// Make the next key ahead of a rotation, or return the one already made. It signs nothing until a planned rotation.
pub fn prepare_next(profile: &Path) -> MiniResult<Next> {
    let _one = ROTATING.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(n) = next_key(profile) {
        return Ok(n);
    }
    folder(profile)?;
    let path = next_path(profile);
    // A damaged file is replaced.
    let _ = std::fs::remove_file(&path);
    let seed: [u8; 32] = rand::random();
    write_seed(&path, &seed, true).map_err(|e| MiniError::internal(format!("could not save the next Agent IDs key: {e}")))?;
    next_key(profile).ok_or_else(|| MiniError::internal("could not read the next Agent IDs key back"))
}

/// Rotate the issuer key at `now` (ms), planned: a new key signs from now on (the prepared next key when there is one),
/// the current key's public half is kept as the previous key until `now + PREVIOUS_GRACE_MS`, and its private half is
/// deleted. Any earlier previous key drops out. Returns the new signing key and the retired key.
pub fn rotate(profile: &Path, now: i64) -> MiniResult<(SigningKey, Previous)> {
    let (key, previous) = rotate_as(profile, now, Rotation::Planned)?;
    let previous = previous.ok_or_else(|| MiniError::internal("a planned rotation kept no previous key"))?;
    Ok((key, previous))
}

/// Rotate the issuer key at `now` (ms) as `how` says. Returns the new signing key and, for a planned rotation, the
/// retired key that stays published; a leaked key is not kept at all.
pub fn rotate_as(profile: &Path, now: i64, how: Rotation) -> MiniResult<(SigningKey, Option<Previous>)> {
    let _one = ROTATING.lock().unwrap_or_else(|e| e.into_inner());
    let old = signing_key(profile)?.verifying_key();
    let dir = folder(profile)?;
    let fail = |what: &str, e: std::io::Error| MiniError::internal(format!("could not rotate the Agent IDs key ({what}): {e}"));
    // 1. The new private key, beside the current one: the prepared next key for a planned rotation, else a fresh one.
    let next = dir.join("issuer.key.next");
    let _ = std::fs::remove_file(&next);
    let prepared: Option<[u8; 32]> = match how {
        Rotation::Planned => std::fs::read(next_path(profile)).ok().and_then(|b| b.as_slice().try_into().ok()),
        Rotation::Leaked => None,
    };
    let seed: [u8; 32] = prepared.unwrap_or_else(rand::random);
    write_seed(&next, &seed, true).map_err(|e| fail("new key", e))?;
    // 2. What stays published of the old key. Planned: its public half and its deadline (written whole, then moved into
    //    place). Leaked: nothing, and an earlier retired key goes too, so only the new key is published.
    let previous = match how {
        Rotation::Planned => {
            let previous = Previous { key: old, retired_at: now, until: now + PREVIOUS_GRACE_MS };
            let record = json!({ "x": B64.encode(old.as_bytes()), "kid": kid(&old), "alg": "EdDSA", "retiredAt": previous.retired_at, "until": previous.until });
            let tmp = dir.join("previous.json.tmp");
            std::fs::write(&tmp, record.to_string()).map_err(|e| { let _ = std::fs::remove_file(&next); fail("previous key", e) })?;
            std::fs::rename(&tmp, previous_path(profile)).map_err(|e| { let _ = std::fs::remove_file(&next); let _ = std::fs::remove_file(&tmp); fail("previous key", e) })?;
            Some(previous)
        }
        Rotation::Leaked => {
            match std::fs::remove_file(previous_path(profile)) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    let _ = std::fs::remove_file(&next);
                    return Err(fail("previous key", e));
                }
            }
            None
        }
    };
    // 3. The new key replaces the old file in one step, which removes the old private key. If Mini stops between 2
    //    and 3 in a planned rotation, the current key is also recorded as the previous one, and the published keys list
    //    it once. A leaked rotation that stops here leaves the leaked key signing; the person rotates again.
    std::fs::rename(&next, key_path(profile)).map_err(|e| { let _ = std::fs::remove_file(&next); fail("swap", e) })?;
    // 4. The prepared next key is used up (planned) or thrown away (leaked).
    let _ = std::fs::remove_file(next_path(profile));
    Ok((SigningKey::from_bytes(&seed), previous))
}

/// The keys to publish at `now` (ms): the signing key first, then the previous key while it is in its grace period.
pub fn published_keys(profile: &Path, now: i64) -> MiniResult<(VerifyingKey, Option<Previous>)> {
    let current = signing_key(profile)?.verifying_key();
    let previous = previous_key(profile, now).filter(|p| p.key != current);
    Ok((current, previous))
}

/// The key id: the first 16 characters of the base64url SHA-256 of the public key.
pub fn kid(key: &VerifyingKey) -> String {
    let h = Sha256::digest(key.as_bytes());
    B64.encode(h)[..16].to_string()
}

/// The JWK Set an authorization server reads (RFC 8037 OKP key).
pub fn jwks(key: &VerifyingKey) -> Value {
    jwks_of(std::slice::from_ref(key))
}

/// A JWK Set with every key given, in order (the signing key first).
pub fn jwks_of(keys: &[VerifyingKey]) -> Value {
    let keys: Vec<Value> = keys.iter().map(|k| json!({ "kty": "OKP", "crv": "Ed25519", "x": B64.encode(k.as_bytes()), "kid": kid(k), "alg": "EdDSA", "use": "sig" })).collect();
    json!({ "keys": keys })
}

/// The discovery document published at `{issuer}/.well-known/openid-configuration`.
pub fn discovery(issuer: &str) -> Value {
    json!({ "issuer": issuer, "jwks_uri": format!("{issuer}/jwks.json"), "id_token_signing_alg_values_supported": ["EdDSA"] })
}

// ---------------------------------------------------------------- configuration

/// An issuer URL: https, a host, no credentials, query or fragment, no trailing slash.
pub fn valid_issuer(s: &str) -> bool {
    secure_url(s) && !s.ends_with('/') && reqwest::Url::parse(s).ok().is_some_and(|u| u.query().is_none())
}

pub fn secure_url(s: &str) -> bool {
    s.len() <= 2000
        && reqwest::Url::parse(s).ok().is_some_and(|u| u.scheme() == "https" && u.host().is_some() && u.username().is_empty() && u.password().is_none() && u.fragment().is_none())
}

pub fn issuer(state: &HostState) -> Option<String> {
    state.store.kv_get(NS, "config").ok().flatten().and_then(|v| v["issuer"].as_str().map(String::from)).filter(|s| valid_issuer(s))
}

pub fn set_issuer(state: &HostState, issuer: Option<&str>) -> MiniResult<()> {
    match issuer.map(str::trim).filter(|s| !s.is_empty()) {
        None => state.store.kv_set(NS, "config", &json!({})),
        Some(s) if valid_issuer(s) => state.store.kv_set(NS, "config", &json!({ "issuer": s })),
        Some(_) => Err(MiniError::invalid("The issuer address must start with https://, with no query, fragment or trailing /.")),
    }
}

// ---------------------------------------------------------------- who a grant names

/// The agent a grant is for: its stable id and the name shown to the server (`nickname`).
pub fn agent_of(actor: &Actor) -> (String, String) {
    let clean = |s: &str| -> String {
        let s: String = s.chars().map(|c| if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') { c } else { '_' }).take(96).collect();
        if s.is_empty() { "_".into() } else { s }
    };
    match actor {
        Actor::Agent { app_id, .. } => (clean(app_id), "Mini Agent".into()),
        Actor::External { agent_id, name } => (format!("external.{}", clean(agent_id)), name.chars().take(64).collect()),
        Actor::App { app_id } => (format!("app.{}", clean(app_id)), app_id.chars().take(64).collect()),
        // The person, or Mini itself (listing tools): Mini's own identity.
        Actor::User | Actor::System => ("mini".into(), "Mini".into()),
    }
}

pub fn subject(issuer: &str, agent: &str) -> String {
    let host = reqwest::Url::parse(issuer).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
    format!("wimse://{host}/agent/{agent}")
}

// ---------------------------------------------------------------- the grant

#[derive(Debug, Clone)]
pub struct GrantReq<'a> {
    pub issuer: &'a str,
    /// The authorization server's issuer (the grant's only audience).
    pub audience: &'a str,
    pub scope: Option<&'a str>,
    pub actor: &'a Actor,
    pub server: &'a str,
    /// Where the agent is working (Mini's workspace id), so a server can trace and limit by it.
    pub workspace: Option<&'a str>,
    pub org: Option<&'a str>,
}

#[derive(Debug, Clone)]
pub struct Grant {
    pub jwt: String,
    pub jti: String,
    pub sub: String,
    pub claims: Value,
}

pub fn claims(req: &GrantReq, now_s: i64, jti: &str) -> Value {
    let (agent, nickname) = agent_of(req.actor);
    let mut c = json!({
        "iss": req.issuer,
        "sub": subject(req.issuer, &agent),
        "aud": [req.audience],
        "iat": now_s,
        "nbf": now_s - SKEW_SECS,
        "exp": now_s + GRANT_TTL_SECS,
        "jti": jti,
        "agent_id": agent,
        "nickname": nickname,
        "platform": PLATFORM,
    });
    if let Actor::Agent { run_id, .. } = req.actor {
        c["run_id"] = json!(run_id);
    }
    if let Some(s) = req.scope {
        c["scope"] = json!(s);
    }
    if let Some(w) = req.workspace {
        c["workspace"] = json!(w);
    }
    if let Some(o) = req.org {
        c["org"] = json!(o);
    }
    c
}

/// Sign a compact JWS (`EdDSA`, `typ: oauth-wag+jwt`).
pub fn sign(key: &SigningKey, claims: &Value) -> String {
    let header = json!({ "alg": "EdDSA", "typ": TYP, "kid": kid(&key.verifying_key()) });
    let input = format!("{}.{}", B64.encode(header.to_string()), B64.encode(claims.to_string()));
    let sig = key.sign(input.as_bytes());
    format!("{input}.{}", B64.encode(sig.to_bytes()))
}

pub fn new_jti() -> String {
    let b: [u8; 16] = rand::random();
    B64.encode(b)
}

/// Mint a grant for `req` and record it. The grant itself is never stored or logged.
pub fn mint(state: &HostState, req: &GrantReq) -> MiniResult<Grant> {
    let key = signing_key(&state.profile)?;
    let now_s = now_ms() / 1000;
    let jti = new_jti();
    let c = claims(req, now_s, &jti);
    let jwt = sign(&key, &c);
    let sub = c["sub"].as_str().unwrap_or_default().to_string();
    let row = json!({
        "at": now_ms(), "jti": jti, "sub": sub, "agentId": c["agent_id"], "nickname": c["nickname"],
        "server": req.server, "audience": req.audience, "scope": req.scope, "workspace": req.workspace, "expiresAt": (now_s + GRANT_TTL_SECS) * 1000,
    });
    remember(state, row.clone());
    state.emit(mini_contract::Event::new("wag.issued", json!({ "server": req.server, "agentId": c["agent_id"] })));
    state.log(req.actor, Some(crate::mcp_client::APP_ID), "wag.issued", None, format!("Gave {} a 45-second ID for MCP server {}", c["nickname"].as_str().unwrap_or("an agent"), req.server), "ok", row, None, None);
    Ok(Grant { jwt, jti, sub, claims: c })
}

fn remember(state: &HostState, row: Value) {
    let mut list = recent(state);
    list.insert(0, row);
    list.truncate(RECENT_MAX);
    let _ = state.store.kv_set(NS, "recent", &Value::Array(list));
}

/// The newest grants first (no grant text, only who, where and when).
pub fn recent(state: &HostState) -> Vec<Value> {
    state.store.kv_get(NS, "recent").ok().flatten().and_then(|v| v.as_array().cloned()).unwrap_or_default()
}

/// What Settings shows: the switch, the issuer, the documents to publish and the recent grants.
pub fn status_json(state: &HostState) -> MiniResult<Value> {
    let on = enabled(state);
    let mut v = json!({ "enabled": on, "issuer": issuer(state), "recent": recent(state), "ttlSeconds": GRANT_TTL_SECS });
    if on {
        let (key, previous) = published_keys(&state.profile, now_ms())?;
        v["kid"] = json!(kid(&key));
        v["graceSeconds"] = json!(PREVIOUS_GRACE_MS / 1000);
        let mut keys = vec![key];
        if let Some(n) = next_key(&state.profile).filter(|n| n.key != key) {
            v["next"] = json!({ "kid": kid(&n.key), "preparedAt": n.prepared_at });
            keys.push(n.key);
        }
        if let Some(p) = previous {
            v["previous"] = json!({ "kid": kid(&p.key), "retiredAt": p.retired_at, "until": p.until });
            keys.push(p.key);
        }
        v["jwks"] = jwks_of(&keys);
        if let Some(i) = issuer(state) {
            v["discovery"] = discovery(&i);
            v["discoveryUrl"] = json!(format!("{i}/.well-known/openid-configuration"));
            v["jwksUrl"] = json!(format!("{i}/jwks.json"));
        }
    }
    Ok(v)
}

/// Rotate the issuer key for the person (Settings' "Rotate key", or "The key leaked"), record it, and return the new
/// status.
pub fn rotate_for(state: &HostState, actor: &Actor, how: Rotation) -> MiniResult<Value> {
    if !enabled(state) {
        return Err(MiniError::invalid("Turn on Agent IDs in Settings › Advanced › Labs first."));
    }
    let promoted = how == Rotation::Planned && next_key(&state.profile).is_some();
    let old_kid = kid(&signing_key(&state.profile)?.verifying_key());
    let (key, previous) = rotate_as(&state.profile, now_ms(), how)?;
    let new_kid = kid(&key.verifying_key());
    let (detail, words) = match &previous {
        Some(p) => (
            json!({ "kid": new_kid, "previousKid": old_kid, "previousUntil": p.until, "preparedKey": promoted }),
            format!("Rotated the Agent IDs key: {new_kid} signs now{}, {old_kid} stays published for {} hours", if promoted { " (the key published ahead)" } else { "" }, PREVIOUS_GRACE_MS / 3_600_000),
        ),
        None => (
            json!({ "kid": new_kid, "previousKid": old_kid, "leaked": true }),
            format!("Rotated the Agent IDs key because it leaked: {new_kid} signs now, and {old_kid} is no longer published"),
        ),
    };
    state.emit(mini_contract::Event::new("wag.rotated", detail.clone()));
    state.log(actor, Some(crate::mcp_client::APP_ID), "wag.rotated", None, words, "ok", detail, None, None);
    status_json(state)
}

/// Make the next key ahead of a rotation for the person (Settings' "Publish the next key"), record it, and return the
/// new status. Nothing signs with it until the next planned rotation.
pub fn prepare_next_for(state: &HostState, actor: &Actor) -> MiniResult<Value> {
    if !enabled(state) {
        return Err(MiniError::invalid("Turn on Agent IDs in Settings › Advanced › Labs first."));
    }
    let had = next_key(&state.profile).is_some();
    let next = prepare_next(&state.profile)?;
    if !had {
        let next_kid = kid(&next.key);
        let detail = json!({ "nextKid": next_kid });
        state.emit(mini_contract::Event::new("wag.next", detail.clone()));
        state.log(actor, Some(crate::mcp_client::APP_ID), "wag.next", None, format!("Made the next Agent IDs key ahead of a rotation: {next_kid} is published and signs after the next rotation"), "ok", detail, None, None);
    }
    status_json(state)
}

// ---------------------------------------------------------------- the exchange

/// The token request body (RFC 7523 JWT bearer grant; no client id or secret).
pub fn token_form<'a>(grant: &'a str, resource: &'a str, scope: Option<&'a str>) -> Vec<(&'static str, &'a str)> {
    let mut form = vec![("grant_type", GRANT_TYPE), ("assertion", grant), ("resource", resource)];
    if let Some(s) = scope {
        form.push(("scope", s));
    }
    form
}

/// Read a token response: a bearer token and when to stop using it (5 seconds early).
pub fn parse_token(v: &Value) -> Option<(String, u64)> {
    let token = v["access_token"].as_str().filter(|s| s.len() >= 4 && s.len() <= 8192 && s.bytes().all(|b| (0x21..=0x7e).contains(&b)))?;
    if !v["token_type"].as_str().is_some_and(|s| s.eq_ignore_ascii_case("bearer")) {
        return None;
    }
    let expires = v["expires_in"].as_u64().filter(|s| *s > 5 && *s <= 86_400)?;
    Some((token.to_owned(), expires - 5))
}

/// Present `grant` at `token_url` and return the access token and its deadline.
pub async fn exchange(token_url: &str, grant: &Grant, resource: &str, scope: Option<&str>, timeout: Duration, server: &str) -> MiniResult<(String, std::time::Instant)> {
    let failure = |why: &str| MiniError::new(ErrorCode::UpstreamError, format!("MCP server {server}: the Agent ID was not accepted ({why})."));
    let client = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none()).timeout(timeout).build().map_err(|_| failure("no client"))?;
    let started = std::time::Instant::now();
    let mut response = client.post(token_url).form(&token_form(&grant.jwt, resource, scope)).send().await.map_err(|_| failure("token address unreachable"))?;
    let status = response.status();
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| failure("answer cut off"))? {
        if body.len() + chunk.len() > 64 * 1024 {
            return Err(failure("answer too large"));
        }
        body.extend_from_slice(&chunk);
    }
    let v: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    if !status.is_success() {
        let code = v["error"].as_str().filter(|e| e.len() <= 64 && e.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')).unwrap_or("refused");
        return Err(failure(code).with_detail(json!({ "reason": "wag_refused", "status": status.as_u16(), "error": code })));
    }
    let (token, secs) = parse_token(&v).ok_or_else(|| failure("bad token answer"))?;
    let deadline = started + Duration::from_secs(secs);
    if std::time::Instant::now() >= deadline {
        return Err(failure("token already expired"));
    }
    Ok((token, deadline))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signature, Verifier};

    fn agent() -> Actor {
        Actor::Agent { run_id: "run_1".into(), app_id: "dev.mini.agent".into() }
    }

    #[test]
    fn claims_name_one_agent_and_live_45_seconds() {
        let a = agent();
        let req = GrantReq { issuer: "https://ids.example.com/mini", audience: "https://auth.example.com", scope: Some("tickets:read"), actor: &a, server: "tickets", workspace: Some("local:ws_work"), org: None };
        let c = claims(&req, 1_000, "j1");
        assert_eq!(c["sub"], "wimse://ids.example.com/agent/dev.mini.agent");
        assert_eq!(c["aud"], json!(["https://auth.example.com"]));
        assert_eq!(c["exp"].as_i64().unwrap() - c["iat"].as_i64().unwrap(), 45);
        assert!(c["nbf"].as_i64().unwrap() < c["iat"].as_i64().unwrap());
        assert_eq!(c["platform"], "mini");
        assert_eq!(c["scope"], "tickets:read");
        assert_eq!(c["run_id"], "run_1");
        assert_eq!(c["jti"], "j1");
        assert_eq!(c["workspace"], "local:ws_work");
        assert!(c.get("org").is_none());
    }

    #[test]
    fn different_agents_get_different_subjects() {
        let ext = Actor::External { agent_id: "ag 7/../x".into(), name: "Claude Code".into() };
        let (id, nick) = agent_of(&ext);
        assert_eq!(id, "external.ag_7_.._x");
        assert_eq!(nick, "Claude Code");
        assert_ne!(subject("https://i.example.com", &id), subject("https://i.example.com", &agent_of(&agent()).0));
        assert_eq!(agent_of(&Actor::User).0, "mini");
        assert!(!claims(&GrantReq { issuer: "https://i.example.com", audience: "https://a", scope: None, actor: &Actor::User, server: "s", workspace: None, org: None }, 0, "j").as_object().unwrap().contains_key("scope"));
    }

    #[test]
    fn grant_verifies_against_the_published_key() {
        let key = SigningKey::from_bytes(&[7; 32]);
        let c = json!({ "iss": "https://i.example.com", "sub": "wimse://i.example.com/agent/mini" });
        let jwt = sign(&key, &c);
        let parts: Vec<&str> = jwt.split('.').collect();
        assert_eq!(parts.len(), 3);
        let header: Value = serde_json::from_slice(&B64.decode(parts[0]).unwrap()).unwrap();
        assert_eq!(header["typ"], TYP);
        assert_eq!(header["alg"], "EdDSA");
        let set = jwks(&key.verifying_key());
        assert_eq!(header["kid"], set["keys"][0]["kid"]);
        let x: [u8; 32] = B64.decode(set["keys"][0]["x"].as_str().unwrap()).unwrap().try_into().unwrap();
        let pk = VerifyingKey::from_bytes(&x).unwrap();
        let sig = Signature::from_slice(&B64.decode(parts[2]).unwrap()).unwrap();
        pk.verify(format!("{}.{}", parts[0], parts[1]).as_bytes(), &sig).unwrap();
        let body: Value = serde_json::from_slice(&B64.decode(parts[1]).unwrap()).unwrap();
        assert_eq!(body, c);
    }

    #[test]
    fn issuer_addresses_are_checked() {
        assert!(valid_issuer("https://ids.example.com/mini"));
        assert!(!valid_issuer("http://ids.example.com"));
        assert!(!valid_issuer("https://ids.example.com/"));
        assert!(!valid_issuer("https://u:p@ids.example.com"));
        assert!(!valid_issuer("https://ids.example.com?x=1"));
        assert!(!valid_issuer("https://ids.example.com#f"));
        assert_eq!(discovery("https://i.example.com")["jwks_uri"], "https://i.example.com/jwks.json");
    }

    #[test]
    fn token_request_and_answer() {
        let form = token_form("g", "https://mcp.example.com/mcp", Some("read"));
        assert_eq!(form[0], ("grant_type", GRANT_TYPE));
        assert!(form.iter().all(|(k, _)| *k != "client_id" && *k != "client_secret"));
        assert_eq!(token_form("g", "r", None).len(), 3);
        assert_eq!(parse_token(&json!({ "access_token": "abcd", "token_type": "Bearer", "expires_in": 300 })), Some(("abcd".into(), 295)));
        assert_eq!(parse_token(&json!({ "access_token": "abcd", "token_type": "mac", "expires_in": 300 })), None);
        assert_eq!(parse_token(&json!({ "access_token": "abcd", "token_type": "Bearer" })), None);
        assert_eq!(parse_token(&json!({ "access_token": "a b c", "token_type": "Bearer", "expires_in": 60 })), None);
    }

    #[test]
    fn the_key_is_made_once_and_kept_private() {
        let dir = tempfile::tempdir().unwrap();
        let a = signing_key(dir.path()).unwrap();
        let b = signing_key(dir.path()).unwrap();
        assert_eq!(a.verifying_key(), b.verifying_key());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(key_path(dir.path())).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    fn header_kid(jwt: &str) -> String {
        let header: Value = serde_json::from_slice(&B64.decode(jwt.split('.').next().unwrap()).unwrap()).unwrap();
        header["kid"].as_str().unwrap().to_string()
    }

    fn kids(set: &Value) -> Vec<String> {
        set["keys"].as_array().unwrap().iter().map(|k| k["kid"].as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn rotation_signs_with_the_new_key_and_keeps_the_old_one_published_for_the_grace_period() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        let old = signing_key(p).unwrap();
        let old_kid = kid(&old.verifying_key());
        let (cur, none) = published_keys(p, 1_000).unwrap();
        assert_eq!(kid(&cur), old_kid);
        assert!(none.is_none());

        let t = 10_000;
        let (new, prev) = rotate(p, t).unwrap();
        let new_kid = kid(&new.verifying_key());
        assert_ne!(new_kid, old_kid);
        assert_eq!(kid(&prev.key), old_kid);
        assert_eq!((prev.retired_at, prev.until), (t, t + PREVIOUS_GRACE_MS));

        // Signing uses the new key, and its kid is in the header.
        let key = signing_key(p).unwrap();
        assert_eq!(key.verifying_key(), new.verifying_key());
        let jwt = sign(&key, &json!({ "sub": "x" }));
        assert_eq!(header_kid(&jwt), new_kid);

        // During the grace period both keys are published, the signing key first.
        let (cur, prev) = published_keys(p, t + PREVIOUS_GRACE_MS - 1).unwrap();
        let mut keys = vec![cur];
        keys.extend(prev.map(|p| p.key));
        assert_eq!(kids(&jwks_of(&keys)), vec![new_kid.clone(), old_kid.clone()]);

        // After it the old key drops out, and its record is gone.
        let (cur, prev) = published_keys(p, t + PREVIOUS_GRACE_MS).unwrap();
        assert_eq!(kid(&cur), new_kid);
        assert!(prev.is_none());
        assert!(!previous_path(p).exists());
    }

    #[test]
    fn rotation_leaves_no_old_private_key_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        let old_seed = signing_key(p).unwrap().to_bytes();
        let (new, _) = rotate(p, 5).unwrap();
        // Only the new key's file and the public record remain; no file holds the old seed.
        let mut names: Vec<String> = std::fs::read_dir(p.join("wag")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, vec!["issuer.key".to_string(), "previous.json".to_string()]);
        for name in &names {
            let bytes = std::fs::read(p.join("wag").join(name)).unwrap();
            assert!(!bytes.windows(32).any(|w| w == old_seed), "{name} holds the old private key");
        }
        assert_eq!(std::fs::read(key_path(p)).unwrap(), new.to_bytes());
        let record: Value = serde_json::from_slice(&std::fs::read(previous_path(p)).unwrap()).unwrap();
        assert!(record.get("d").is_none());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(key_path(p)).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn a_second_rotation_replaces_the_previous_key() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        let first = kid(&signing_key(p).unwrap().verifying_key());
        let (second, _) = rotate(p, 1).unwrap();
        let (third, prev) = rotate(p, 2).unwrap();
        assert_eq!(kid(&prev.key), kid(&second.verifying_key()));
        let (cur, prev) = published_keys(p, 3).unwrap();
        assert_eq!(cur, third.verifying_key());
        let prev_kid = kid(&prev.unwrap().key);
        assert_eq!(prev_kid, kid(&second.verifying_key()));
        assert_ne!(prev_kid, first);
    }

    #[test]
    fn a_damaged_or_duplicate_previous_record_is_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        let cur = signing_key(p).unwrap().verifying_key();
        std::fs::write(previous_path(p), "not json").unwrap();
        assert!(published_keys(p, 0).unwrap().1.is_none());
        // A stop between recording the previous key and swapping in the new one: the current key is listed once.
        std::fs::write(previous_path(p), json!({ "x": B64.encode(cur.as_bytes()), "retiredAt": 0, "until": 100 }).to_string()).unwrap();
        assert!(published_keys(p, 1).unwrap().1.is_none());
    }

    #[test]
    fn status_shows_both_keys_after_a_rotation_and_rotation_needs_the_lab() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        assert!(rotate_for(&state, &Actor::User, Rotation::Planned).is_err(), "off by default");
        state.store.setting_set(LAB_SETTING, &json!(true)).unwrap();
        let before = status_json(&state).unwrap();
        let old_kid = before["kid"].as_str().unwrap().to_string();
        assert!(before.get("previous").is_none());
        assert_eq!(kids(&before["jwks"]), vec![old_kid.clone()]);
        let after = rotate_for(&state, &Actor::User, Rotation::Planned).unwrap();
        let new_kid = after["kid"].as_str().unwrap().to_string();
        assert_ne!(new_kid, old_kid);
        assert_eq!(after["previous"]["kid"], old_kid);
        let until = after["previous"]["until"].as_i64().unwrap();
        assert_eq!(until - after["previous"]["retiredAt"].as_i64().unwrap(), PREVIOUS_GRACE_MS);
        assert_eq!(after["graceSeconds"], PREVIOUS_GRACE_MS / 1000);
        assert_eq!(kids(&after["jwks"]), vec![new_kid, old_kid]);
    }

    #[test]
    fn the_next_key_is_published_ahead_and_signs_after_the_next_planned_rotation() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        let first = signing_key(p).unwrap().verifying_key();
        assert!(next_key(p).is_none());
        let next = prepare_next(p).unwrap();
        assert_ne!(next.key, first);
        // Asking again keeps the same next key, and the signing key has not changed.
        assert_eq!(prepare_next(p).unwrap().key, next.key);
        assert_eq!(signing_key(p).unwrap().verifying_key(), first);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(next_path(p)).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // A planned rotation promotes it, keeps the old key published, and uses the next key up.
        let (now, prev) = rotate(p, 50).unwrap();
        assert_eq!(now.verifying_key(), next.key);
        assert_eq!(prev.key, first);
        assert!(next_key(p).is_none());
        assert!(!next_path(p).exists());
        let mut names: Vec<String> = std::fs::read_dir(p.join("wag")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, vec!["issuer.key".to_string(), "previous.json".to_string()]);
    }

    #[test]
    fn a_leaked_rotation_stops_publishing_the_old_key_at_once_and_drops_the_next_key() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        let first = signing_key(p).unwrap();
        let first_seed = first.to_bytes();
        // An earlier planned rotation leaves a retired key in its grace period, and a next key is prepared.
        let (second, _) = rotate(p, 10).unwrap();
        let next = prepare_next(p).unwrap();
        let (third, previous) = rotate_as(p, 20, Rotation::Leaked).unwrap();
        assert!(previous.is_none());
        assert_ne!(third.verifying_key(), second.verifying_key());
        assert_ne!(third.verifying_key(), next.key, "the prepared key was kept beside the leaked one, so it is not used");
        assert_eq!(signing_key(p).unwrap().verifying_key(), third.verifying_key());
        // Only the new key is published, even inside the earlier grace period.
        let (cur, prev) = published_keys(p, 21).unwrap();
        assert_eq!(cur, third.verifying_key());
        assert!(prev.is_none());
        assert!(next_key(p).is_none());
        let names: Vec<String> = std::fs::read_dir(p.join("wag")).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        assert_eq!(names, vec!["issuer.key".to_string()]);
        let bytes = std::fs::read(key_path(p)).unwrap();
        assert!(bytes != second.to_bytes() && bytes != first_seed);
    }

    #[test]
    fn status_lists_the_next_key_and_a_leaked_rotation_is_logged_as_such() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        assert!(prepare_next_for(&state, &Actor::User).is_err(), "off by default");
        assert!(next_key(&state.profile).is_none());
        state.store.setting_set(LAB_SETTING, &json!(true)).unwrap();
        let cur_kid = status_json(&state).unwrap()["kid"].as_str().unwrap().to_string();
        let with_next = prepare_next_for(&state, &Actor::User).unwrap();
        let next_kid = with_next["next"]["kid"].as_str().unwrap().to_string();
        assert_eq!(with_next["kid"], cur_kid, "the next key does not sign yet");
        assert_eq!(kids(&with_next["jwks"]), vec![cur_kid.clone(), next_kid.clone()]);
        let rotated = rotate_for(&state, &Actor::User, Rotation::Planned).unwrap();
        assert_eq!(rotated["kid"], next_kid);
        assert!(rotated.get("next").is_none());
        assert_eq!(kids(&rotated["jwks"]), vec![next_kid.clone(), cur_kid]);
        let leaked = rotate_for(&state, &Actor::User, Rotation::Leaked).unwrap();
        let fresh = leaked["kid"].as_str().unwrap().to_string();
        assert!(leaked.get("previous").is_none());
        assert_eq!(kids(&leaked["jwks"]), vec![fresh]);
    }
}
