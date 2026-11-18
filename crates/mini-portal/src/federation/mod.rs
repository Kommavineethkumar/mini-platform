//! Federation (docs/design/company-and-federation.md § 3): mail and direct messages between orgs, on this portal or on
//! another one. Every cross-org message goes through the outbox ([`outbox`]) and an inbox ([`inbox`]); another org on this
//! portal is the loopback transport, so one path covers both. Each org keeps its own copy of a cross-org conversation, and
//! no org's rows, events or notifications reach another org.

pub mod inbox;
pub mod keys;
pub mod net;
pub mod outbox;
pub mod policy;
pub mod routes;
pub mod sign;
pub mod wire;

use crate::model::{Address, MemberStatus, Org, Host};
use crate::store::Tx;
use keys::{KeyRing, PublicKey};
use mini_contract::{MiniError, MiniResult};
use policy::{OrgPolicy, Peer};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

/// A peer's keys are kept at most this long (Matrix's limit), and fetched again sooner for a key id they did not list.
pub const KEY_CACHE: Duration = Duration::from_secs(7 * 24 * 3600);
/// A peer is asked again for its keys at most this often (unknown key ids, failed fetches).
pub const REFETCH_AFTER: Duration = Duration::from_secs(60);
pub const WELL_KNOWN: &str = "/.well-known/mini-portal";
/// Peers whose keys are kept at once.
pub const MAX_PEERS: usize = 1024;
/// Key lookups for inbox requests at once; more are answered `429` rather than queued on the blocking pool the store uses.
pub const KEY_LOOKUPS: usize = 8;
pub const INBOX: &str = "/fed/v1/inbox";

/// The operator's settings: `--federation`, `--federation-insecure-local`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub enabled: bool,
    /// Plain HTTP and loopback or private peers, for tests on one machine. Never in production.
    pub insecure_local: bool,
    /// The first retry wait; doubles up to [`outbox::MAX_RETRY_MS`].
    pub retry_base_ms: i64,
}

impl Default for Config {
    fn default() -> Self {
        Config { enabled: false, insecure_local: false, retry_base_ms: outbox::FIRST_RETRY_MS }
    }
}

impl Config {
    /// `MINI_PORTAL_FEDERATION=1`, `MINI_PORTAL_FEDERATION_INSECURE_LOCAL=1`, and (with the latter only, for harnesses that
    /// restart a peer) `MINI_PORTAL_FEDERATION_RETRY_MS`.
    pub fn from_env(enabled: Option<bool>, insecure_local: Option<bool>) -> Config {
        let on = |k: &str| matches!(std::env::var(k).as_deref(), Ok("1") | Ok("true"));
        let insecure_local = insecure_local.unwrap_or_else(|| on("MINI_PORTAL_FEDERATION_INSECURE_LOCAL"));
        let retry = std::env::var("MINI_PORTAL_FEDERATION_RETRY_MS").ok().and_then(|v| v.parse::<i64>().ok()).filter(|v| *v >= 100);
        Config {
            enabled: enabled.unwrap_or_else(|| on("MINI_PORTAL_FEDERATION")),
            insecure_local,
            retry_base_ms: if insecure_local { retry.unwrap_or(outbox::FIRST_RETRY_MS) } else { outbox::FIRST_RETRY_MS },
        }
    }
}

/// How this portal is known to others.
#[derive(Debug, Clone)]
pub struct Identity {
    pub host: Host,
    /// `https://<host>` (or `http://` with insecure-local): where the well-known document and the inbox are.
    pub base: String,
}

impl Identity {
    /// From the public URL: `https://host[:port]` with no path. A default port is dropped and the host lowercased.
    pub fn from_url(url: &str, insecure_local: bool) -> Result<Identity, String> {
        let (scheme, rest) = url.split_once("://").ok_or("the public URL has no scheme")?;
        let scheme = scheme.to_ascii_lowercase();
        if scheme != "https" && !(insecure_local && scheme == "http") {
            return Err("federation needs an https:// public URL".into());
        }
        let authority = rest.trim_end_matches('/');
        if authority.contains(['/', '?', '#', '@']) {
            return Err("federation needs a public URL without a path (the well-known document lives at the root)".into());
        }
        let mut authority = authority.to_ascii_lowercase();
        let default = if scheme == "https" { ":443" } else { ":80" };
        if let Some(a) = authority.strip_suffix(default) {
            authority = a.to_string();
        }
        let host = Host::parse(&authority).ok_or_else(|| format!("'{authority}' is not a host name federation can use"))?;
        Ok(Identity { base: format!("{scheme}://{host}"), host })
    }
}

#[derive(Debug, Clone)]
struct PeerKeys {
    inbox: String,
    keys: Vec<PublicKey>,
}

struct Cached {
    at: Instant,
    got: Result<PeerKeys, String>,
}

/// Federation's state in a running portal. Off until configured.
pub struct Federation {
    config: RwLock<Config>,
    identity: RwLock<Option<Identity>>,
    keys: RwLock<Option<Arc<KeyRing>>>,
    peers: Mutex<HashMap<Host, Cached>>,
    wake: tokio::sync::Notify,
    /// One delivery pass at a time (the worker and tests).
    pub(crate) pass: tokio::sync::Mutex<()>,
    /// When old nonces and finished outbox rows were last cleared (ms).
    pub(crate) swept_at: std::sync::atomic::AtomicI64,
    pub(crate) lookups: tokio::sync::Semaphore,
}

impl Default for Federation {
    fn default() -> Self {
        Federation {
            config: RwLock::new(Config::default()),
            identity: RwLock::new(None),
            keys: RwLock::new(None),
            peers: Mutex::new(HashMap::new()),
            wake: tokio::sync::Notify::new(),
            pass: tokio::sync::Mutex::new(()),
            swept_at: std::sync::atomic::AtomicI64::new(0),
            lookups: tokio::sync::Semaphore::new(KEY_LOOKUPS),
        }
    }
}

fn read<T: Clone>(l: &RwLock<T>) -> T {
    l.read().unwrap_or_else(|e| e.into_inner()).clone()
}

fn put<T>(l: &RwLock<T>, v: T) {
    *l.write().unwrap_or_else(|e| e.into_inner()) = v;
}

impl Federation {
    pub fn config(&self) -> Config {
        read(&self.config)
    }
    pub fn set_config(&self, c: Config) {
        put(&self.config, c);
    }
    pub fn identity(&self) -> Option<Identity> {
        read(&self.identity)
    }
    pub fn set_identity(&self, i: Option<Identity>) {
        put(&self.identity, i);
    }
    pub fn keys(&self) -> Option<Arc<KeyRing>> {
        read(&self.keys)
    }
    pub fn set_keys(&self, k: KeyRing) {
        put(&self.keys, Some(Arc::new(k)));
    }

    /// What the message service needs to know.
    pub fn ctx(&self) -> FedCtx {
        let c = self.config();
        // Without keys this portal cannot sign, so it reaches only its own other orgs.
        let host = if self.keys().is_some() { self.identity().map(|i| i.host) } else { None };
        FedCtx { enabled: c.enabled, host }
    }

    pub fn inbox_url(&self) -> Option<String> {
        self.identity().map(|i| format!("{}{INBOX}", i.base))
    }

    /// `GET /.well-known/mini-portal`.
    pub fn well_known(&self) -> Option<Value> {
        let (id, keys) = (self.identity()?, self.keys()?);
        Some(json!({
            "host": id.host.as_str(), "inbox": format!("{}{INBOX}", id.base),
            "keys": keys.published.iter().map(PublicKey::to_json).collect::<Vec<_>>(),
        }))
    }

    /// Delivery is due: run a pass now rather than at the next tick.
    pub fn wake(&self) {
        self.wake.notify_one();
    }

    pub(crate) async fn woken(&self) {
        self.wake.notified().await;
    }

    /// The inbox URL and keys of `host`: cached up to [`KEY_CACHE`]; fetched again when `key_id` is not among them, or after
    /// a failed fetch, at most every [`REFETCH_AFTER`]. Blocking (HTTP).
    pub fn peer(&self, host: &Host, key_id: Option<&str>) -> Result<(String, Vec<PublicKey>), String> {
        let lock = || self.peers.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(c) = lock().get(host) {
            let age = c.at.elapsed();
            match &c.got {
                Err(e) if age < REFETCH_AFTER => return Err(e.clone()),
                Ok(p) if age < KEY_CACHE && (key_id.is_none_or(|k| p.keys.iter().any(|x| x.id == k)) || age < REFETCH_AFTER) => {
                    return Ok((p.inbox.clone(), p.keys.clone()));
                }
                _ => {}
            }
        }
        let got = self.fetch_peer(host);
        if let Err(e) = &got {
            tracing::warn!(%host, error = %e, "federation: could not read a peer's keys");
        }
        let out = got.clone().map(|p| (p.inbox, p.keys));
        let mut peers = lock();
        if peers.len() >= MAX_PEERS {
            // Failed lookups first: hosts anyone can name. Known peers are fetched again when needed.
            peers.retain(|_, c| c.got.is_ok());
            if peers.len() >= MAX_PEERS {
                peers.clear();
            }
        }
        peers.insert(host.clone(), Cached { at: Instant::now(), got });
        out
    }

    fn base_of(&self, host: &Host) -> String {
        format!("{}://{host}", if self.config().insecure_local { "http" } else { "https" })
    }

    fn fetch_peer(&self, host: &Host) -> Result<PeerKeys, String> {
        use base64::Engine;
        let base = self.base_of(host);
        let res = net::agent(self.config().insecure_local, net::KEY_FETCH_TIMEOUT).get(&format!("{base}{WELL_KNOWN}")).call().map_err(|e| e.to_string())?;
        if res.status().as_u16() != 200 {
            return Err(format!("{WELL_KNOWN} answered {}", res.status().as_u16()));
        }
        let bytes = res.into_body().with_config().limit(net::MAX_ANSWER_BYTES).read_to_vec().map_err(|e| e.to_string())?;
        let v: Value = serde_json::from_slice(&bytes).map_err(|_| format!("{WELL_KNOWN} is not JSON"))?;
        if v["host"].as_str() != Some(host.as_str()) {
            return Err(format!("{WELL_KNOWN} names another host"));
        }
        let inbox = v["inbox"].as_str().unwrap_or_default();
        if !inbox.strip_prefix(&base).is_some_and(|p| p.starts_with('/')) {
            return Err("its inbox is not on the same host".into());
        }
        let mut keys = Vec::new();
        for k in v["keys"].as_array().into_iter().flatten().take(16) {
            let bytes = base64::engine::general_purpose::STANDARD.decode(k["pub"].as_str().unwrap_or_default()).ok();
            let key = bytes.and_then(|b| <[u8; 32]>::try_from(b).ok()).and_then(|b| ed25519_dalek::VerifyingKey::from_bytes(&b).ok());
            let (Some(id), Some(key)) = (k["id"].as_str(), key) else { continue };
            if k["alg"] == "ed25519" {
                keys.push(PublicKey { id: id.to_string(), key, not_after: k["notAfter"].as_i64() });
            }
        }
        if keys.is_empty() {
            return Err(format!("{WELL_KNOWN} lists no ed25519 key"));
        }
        Ok(PeerKeys { inbox: inbox.to_string(), keys })
    }

    /// Forgets what is known about peers (tests).
    pub fn forget_peers(&self) {
        self.peers.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
}

// ---------------------------------------------------------------- what the message service sees

/// Federation as one request sees it: is it on, and this portal's host (`None` when it cannot reach other portals).
#[derive(Debug, Clone, Default)]
pub struct FedCtx {
    pub enabled: bool,
    pub host: Option<Host>,
}

impl FedCtx {
    pub fn off() -> FedCtx {
        FedCtx::default()
    }

    /// An address someone typed with this portal's own host is the local address.
    pub fn localize(&self, a: Address) -> Address {
        wire::strip_host(a, self.host.as_ref())
    }
}

/// How a member of a conversation of `org_id` is reached.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Reach {
    /// An active member of the org: no delivery.
    Here,
    /// Someone on this portal outside the org: the loopback.
    Local,
    /// On another portal.
    Remote(Host),
}

pub fn reach(tx: &mut dyn Tx, org_id: &str, a: &Address) -> MiniResult<Reach> {
    if let Some(h) = a.host() {
        return Ok(Reach::Remote(h.clone()));
    }
    Ok(if active(tx, org_id, &a.owner())? { Reach::Here } else { Reach::Local })
}

pub fn active(tx: &mut dyn Tx, org_id: &str, user_id: &str) -> MiniResult<bool> {
    Ok(tx.org_member(org_id, user_id)?.is_some_and(|m| m.status == MemberStatus::Active))
}

/// The org where `user_id` receives mail from outside: their choice while they are active there, else the oldest org
/// they are active in.
pub fn receive_org(tx: &mut dyn Tx, user_id: &str) -> MiniResult<Option<Org>> {
    if let Some(org) = tx.fed_receive_org(user_id)? {
        if active(tx, &org, user_id)? {
            return tx.org_by_id(&org);
        }
    }
    let oldest = tx
        .orgs_for_user(user_id)?
        .into_iter()
        .filter(|(_, m)| m.status == MemberStatus::Active)
        .min_by(|(a, ma), (b, mb)| ma.joined_at.cmp(&mb.joined_at).then_with(|| a.id.cmp(&b.id)));
    Ok(oldest.map(|(o, _)| o))
}

/// The org that already holds the conversation started at `origin` with `a` as a member, so an answer joins the
/// conversation it answers instead of opening a second one in the person's receiving org.
pub fn holding_org(tx: &mut dyn Tx, origin: &wire::FedId, a: &Address) -> MiniResult<Option<String>> {
    let mut candidates: Vec<(String, String)> = Vec::new();
    if origin.portal == Peer::Local {
        if let Some(c) = tx.conversation_by_id(&origin.id)? {
            candidates.push((c.id, c.org_id));
        }
    }
    candidates.extend(tx.fed_copies(&origin.to_string())?);
    for (conversation, org) in candidates {
        if tx.conversation_members(&conversation)?.iter().any(|m| m.address == *a) && active(tx, &org, &a.owner())? {
            return Ok(Some(org));
        }
    }
    Ok(None)
}

/// Where a recipient on this portal gets their copy: the org holding the conversation with them, else their receiving org.
pub fn recipient_org(tx: &mut dyn Tx, origin: &wire::FedId, a: &Address) -> MiniResult<Option<Org>> {
    if let Some(org) = holding_org(tx, origin, a)? {
        return tx.org_by_id(&org);
    }
    receive_org(tx, &a.owner())
}

/// Where a conversation started: its origin when it is a copy of one from elsewhere, else here.
pub fn origin_of(tx: &mut dyn Tx, conversation_id: &str) -> MiniResult<wire::FedId> {
    Ok(tx.fed_copy_origin(conversation_id)?.and_then(|o| wire::FedId::parse(&o)).unwrap_or_else(|| wire::FedId::local(conversation_id)))
}

pub fn org_policy(tx: &mut dyn Tx, org_id: &str) -> MiniResult<OrgPolicy> {
    Ok(tx.fed_policy(org_id)?.map(|r| r.policy).unwrap_or_default())
}

// ---------------------------------------------------------------- errors

pub fn coded(e: MiniError, code: &str, detail: Value) -> MiniError {
    let mut d = detail;
    d["code"] = json!(code);
    e.with_detail(d)
}

/// The portal does not federate (`400 federation_disabled`, as before federation existed).
pub fn disabled(a: &Address) -> MiniError {
    a.require_local().err().unwrap_or_else(|| MiniError::invalid("Federation is off on this portal."))
}

/// This org's policy does not let mail go to (or come from) `a`'s portal or org (`403 federation_denied`).
pub fn denied(a: &Address, peer: &Peer) -> MiniError {
    coded(
        MiniError::forbidden(format!(
            "This organization does not exchange mail with {}. An org admin can allow it under Federation.",
            if *peer == Peer::Local { "that organization" } else { peer.as_str() }
        )),
        "federation_denied",
        json!({"address": a, "portal": peer}),
    )
}

// ---------------------------------------------------------------- stored rows

/// `fed_org_policy`.
#[derive(Debug, Clone)]
pub struct PolicyRow {
    pub org_id: String,
    pub policy: OrgPolicy,
    pub updated_by: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OutboxState {
    Pending,
    Delivered,
    /// The receiver refused it for good (policy, unknown recipient, hop cap).
    Refused,
    /// Given up on after [`outbox::GIVE_UP_MS`].
    Failed,
}

impl OutboxState {
    pub fn as_str(self) -> &'static str {
        match self {
            OutboxState::Pending => "pending",
            OutboxState::Delivered => "delivered",
            OutboxState::Refused => "refused",
            OutboxState::Failed => "failed",
        }
    }
    pub fn parse(s: &str) -> MiniResult<OutboxState> {
        Ok(match s {
            "pending" => OutboxState::Pending,
            "delivered" => OutboxState::Delivered,
            "refused" => OutboxState::Refused,
            "failed" => OutboxState::Failed,
            _ => return Err(MiniError::internal(format!("unknown outbox state '{s}'"))),
        })
    }
}

/// `fed_outbox`: one message for one destination (`local` or a portal host).
#[derive(Debug, Clone)]
pub struct OutboxRow {
    pub id: String,
    pub org_id: String,
    pub conversation_id: String,
    pub message_id: String,
    pub dest: Peer,
    /// A [`wire::Delivery`] as this portal stores it (see [`wire`]).
    pub payload: String,
    pub attempts: i64,
    pub created_at: i64,
    pub next_at: i64,
    pub state: OutboxState,
    pub last_error: Option<String>,
}
