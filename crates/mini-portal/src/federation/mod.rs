//! Federation (docs/design/company-and-federation.md § 3): mail and direct messages between orgs, on this portal or on
//! another one. Every cross-org message goes through the outbox ([`outbox`]) and an inbox ([`inbox`]); another org on this
//! portal is the loopback transport, so one path covers both. Each org keeps its own copy of a cross-org conversation, and
//! no org's rows, events or notifications reach another org.

pub mod inbox;
pub mod keys;
pub mod net;
pub mod outbox;
pub mod partner_orders;
pub mod policy;
pub mod routes;
pub mod share;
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

/// A peer's keys are fetched again after this, so a key it revoked stops being accepted within the hour.
pub const KEY_REFRESH: Duration = Duration::from_secs(3600);
/// While fetching them again fails, a peer's last keys are used at most this long after they were fetched.
pub const KEY_CACHE: Duration = Duration::from_secs(24 * 3600);
/// A peer is asked again for its keys at most this often (unknown key ids, failed fetches).
pub const REFETCH_AFTER: Duration = Duration::from_secs(60);
pub const WELL_KNOWN: &str = "/.well-known/mini-portal";
/// Peers whose keys are kept at once.
pub const MAX_PEERS: usize = 1024;
/// Key fetches for inbox requests at once; more are answered `429` rather than queued on the blocking pool the store uses.
/// A request whose portal's keys are cached takes none.
pub const KEY_LOOKUPS: usize = 8;
/// Fetches at once of keys a peer already gave (refreshes, at most one a minute per peer), apart from [`KEY_LOOKUPS`] so
/// unverified requests can never keep a peer's revoked key alive by keeping the refresh from happening.
pub const KEY_REFRESHES: usize = 2;
pub const INBOX: &str = "/fed/v1/inbox";

/// The operator's settings: `--federation`, `--federation-insecure-local`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Config {
    pub enabled: bool,
    /// Plain HTTP and loopback or private peers, for tests on one machine. Never in production.
    pub insecure_local: bool,
    /// The first retry wait; doubles up to [`outbox::MAX_RETRY_MS`].
    pub retry_base_ms: i64,
    /// Outbox rows waiting per org and per sender before sending outside the org is refused.
    pub max_pending: (i64, i64),
}

impl Default for Config {
    fn default() -> Self {
        Config { enabled: false, insecure_local: false, retry_base_ms: outbox::FIRST_RETRY_MS, max_pending: (outbox::MAX_PENDING_ORG, outbox::MAX_PENDING_SENDER) }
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
            ..Config::default()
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
    partner_result_status_version: Option<u64>,
}

struct Cached {
    /// When `got` was fetched.
    at: Instant,
    /// When a fetch was last tried (`at`, or later when a refresh failed and the keys were kept).
    tried: Instant,
    got: Result<PeerKeys, String>,
}

/// What the cache answers for a peer's keys, without asking the peer.
#[derive(Debug)]
pub enum Cache {
    Keys(String, Vec<PublicKey>),
    /// Keys to fetch again (older than [`KEY_REFRESH`], or without the key id asked for), to use until that succeeds.
    Stale(String, Vec<PublicKey>),
    /// A fetch failed a moment ago.
    Failed(String),
    /// Nothing usable: fetch.
    Miss,
}

/// The cache's answer for keys fetched `age` ago and last tried `tried` ago, when the request needs `key_id`. A peer is
/// asked again at most every [`REFETCH_AFTER`].
fn cache_answer(c: &Cached, key_id: Option<&str>, age: Duration, tried: Duration) -> Cache {
    match &c.got {
        Err(e) if tried < REFETCH_AFTER => Cache::Failed(e.clone()),
        Ok(p) if age < KEY_CACHE => {
            let listed = key_id.is_none_or(|k| p.keys.iter().any(|x| x.id == k));
            if (listed && age < KEY_REFRESH) || tried < REFETCH_AFTER {
                Cache::Keys(p.inbox.clone(), p.keys.clone())
            } else {
                Cache::Stale(p.inbox.clone(), p.keys.clone())
            }
        }
        _ => Cache::Miss,
    }
}

/// The registrable part of a host, roughly: the IPv4 address, or the last two labels (three under a country's generic
/// second level, as in `example.co.uk`), without the port. Hosts under one name share limits, so wildcard DNS or many
/// ports do not multiply them. Erring towards fewer labels only ever groups more hosts together.
pub fn domain_of(host: &Host) -> String {
    let name = host.as_str().split(':').next().unwrap_or_default();
    let labels: Vec<&str> = name.split('.').collect();
    if labels.len() == 4 && labels.iter().all(|l| l.bytes().all(|c| c.is_ascii_digit())) {
        return name.to_string();
    }
    const SECOND_LEVEL: &[&str] = &["ac", "co", "com", "edu", "gov", "ltd", "me", "net", "or", "org", "plc", "sch"];
    let n = labels.len();
    let keep = if n >= 3 && labels[n - 1].len() == 2 && SECOND_LEVEL.contains(&labels[n - 2]) { 3 } else { 2 };
    labels[n.saturating_sub(keep)..].join(".")
}

/// Federation's state in a running portal. Off until configured.
pub struct Federation {
    config: RwLock<Config>,
    identity: RwLock<Option<Identity>>,
    keys: RwLock<Option<Arc<KeyRing>>>,
    peers: Mutex<HashMap<Host, Cached>>,
    wake: tokio::sync::Notify,
    wake_local: tokio::sync::Notify,
    /// One delivery pass to other portals at a time (the worker and tests).
    pub(crate) pass: tokio::sync::Mutex<()>,
    /// One delivery pass to this portal's other orgs at a time.
    pub(crate) pass_local: tokio::sync::Mutex<()>,
    /// Portals with rows on their way, which a new pass leaves alone; `done` when that set empties.
    on_the_way: Mutex<std::collections::HashSet<Peer>>,
    done: tokio::sync::Notify,
    /// Deliveries to other portals at once ([`outbox::PARALLEL`]).
    pub(crate) sending: Arc<tokio::sync::Semaphore>,
    /// When old nonces and finished outbox rows were last cleared (ms).
    pub(crate) swept_at: std::sync::atomic::AtomicI64,
    pub(crate) lookups: tokio::sync::Semaphore,
    pub(crate) refreshes: tokio::sync::Semaphore,
    /// The enabled orgs' policies, to refuse a key fetch for a portal none of them could admit; `None` after a change.
    admitting: RwLock<Option<Arc<Vec<OrgPolicy>>>>,
    policy_gen: std::sync::atomic::AtomicU64,
}

impl Default for Federation {
    fn default() -> Self {
        Federation {
            config: RwLock::new(Config::default()),
            identity: RwLock::new(None),
            keys: RwLock::new(None),
            peers: Mutex::new(HashMap::new()),
            wake: tokio::sync::Notify::new(),
            wake_local: tokio::sync::Notify::new(),
            pass: tokio::sync::Mutex::new(()),
            pass_local: tokio::sync::Mutex::new(()),
            on_the_way: Mutex::new(Default::default()),
            done: tokio::sync::Notify::new(),
            sending: Arc::new(tokio::sync::Semaphore::new(outbox::PARALLEL)),
            swept_at: std::sync::atomic::AtomicI64::new(0),
            lookups: tokio::sync::Semaphore::new(KEY_LOOKUPS),
            refreshes: tokio::sync::Semaphore::new(KEY_REFRESHES),
            admitting: RwLock::new(None),
            policy_gen: std::sync::atomic::AtomicU64::new(0),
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
        FedCtx { enabled: c.enabled, host, max_pending: c.max_pending }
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
            "partnerResultStatusVersion": 2,
        }))
    }

    /// Delivery is due: run the passes now rather than at the next tick.
    pub fn wake(&self) {
        self.wake.notify_one();
        self.wake_local.notify_one();
    }

    /// Until no portal has rows on their way.
    pub(crate) async fn on_the_way_done(&self) {
        loop {
            let done = self.done.notified();
            if self.on_the_way.lock().unwrap_or_else(|e| e.into_inner()).is_empty() {
                return;
            }
            done.await;
        }
    }

    /// Another pass to other portals is due now.
    pub(crate) fn wake_remote(&self) {
        self.wake.notify_one();
    }

    pub(crate) async fn woken(&self, local: bool) {
        if local { self.wake_local.notified().await } else { self.wake.notified().await }
    }

    /// Some org's policy changed: the next [`Federation::admitting`] reads them again.
    pub fn policies_changed(&self) {
        self.policy_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        put(&self.admitting, None);
    }

    /// The enabled orgs' policies as last read, and the generation to hand [`Federation::set_admitting`] after reading them.
    pub fn admitting(&self) -> (u64, Option<Arc<Vec<OrgPolicy>>>) {
        (self.policy_gen.load(std::sync::atomic::Ordering::SeqCst), read(&self.admitting))
    }

    /// Keeps policies read at generation `gen`, unless one changed meanwhile.
    pub fn set_admitting(&self, gen: u64, v: Vec<OrgPolicy>) -> Arc<Vec<OrgPolicy>> {
        let v = Arc::new(v);
        let mut slot = self.admitting.write().unwrap_or_else(|e| e.into_inner());
        if self.policy_gen.load(std::sync::atomic::Ordering::SeqCst) == gen {
            *slot = Some(v.clone());
        }
        v
    }

    /// What is known of `host`'s keys without asking it (see [`cache_answer`]).
    pub fn cached_peer(&self, host: &Host, key_id: Option<&str>) -> Cache {
        match self.peers.lock().unwrap_or_else(|e| e.into_inner()).get(host) {
            Some(c) => cache_answer(c, key_id, c.at.elapsed(), c.tried.elapsed()),
            None => Cache::Miss,
        }
    }

    /// A refresh of `host`'s keys starts now: the next is due in [`REFETCH_AFTER`], whoever asks and however it ends.
    pub(crate) fn refreshing(&self, host: &Host) {
        if let Some(c) = self.peers.lock().unwrap_or_else(|e| e.into_inner()).get_mut(host) {
            c.tried = Instant::now();
        }
    }

    /// The inbox URL and keys of `host`, from the cache or else fetched. Blocking (HTTP).
    pub fn peer(&self, host: &Host, key_id: Option<&str>) -> Result<(String, Vec<PublicKey>), String> {
        match self.cached_peer(host, key_id) {
            Cache::Keys(inbox, keys) => Ok((inbox, keys)),
            Cache::Failed(e) => Err(e),
            Cache::Miss => self.fetch_now(host),
            Cache::Stale(inbox, keys) => Ok(self.fetch_now(host).unwrap_or((inbox, keys))),
        }
    }

    /// Asks `host` for its keys and caches the answer. A failure replaces keys only once they are past [`KEY_CACHE`];
    /// until then they stay, and the failure only delays the next try. Blocking (HTTP).
    pub fn fetch_now(&self, host: &Host) -> Result<(String, Vec<PublicKey>), String> {
        let lock = || self.peers.lock().unwrap_or_else(|e| e.into_inner());
        let got = self.fetch_peer(host);
        if let Err(e) = &got {
            tracing::warn!(%host, error = %e, "federation: could not read a peer's keys");
        }
        let out = got.clone().map(|p| (p.inbox, p.keys));
        let mut peers = lock();
        if got.is_err() {
            if let Some(c) = peers.get_mut(host).filter(|c| c.got.is_ok() && c.at.elapsed() < KEY_CACHE) {
                c.tried = Instant::now();
                return out;
            }
        }
        if peers.len() >= MAX_PEERS {
            // Failed lookups first: hosts anyone can name. Known peers are fetched again when needed.
            peers.retain(|_, c| c.got.is_ok());
            if peers.len() >= MAX_PEERS {
                peers.clear();
            }
        }
        let now = Instant::now();
        peers.insert(host.clone(), Cached { at: now, tried: now, got });
        out
    }

    fn base_of(&self, host: &Host) -> String {
        format!("{}://{host}", if self.config().insecure_local { "http" } else { "https" })
    }

    /// Check version-aware metadata support without falling back to stale compatibility information.
    pub(super) fn supports_partner_result_versions(&self, host: &Host) -> bool {
        self.fetch_peer(host).is_ok_and(|p| p.partner_result_status_version == Some(2))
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
        Ok(PeerKeys { inbox: inbox.to_string(), keys, partner_result_status_version: v["partnerResultStatusVersion"].as_u64() })
    }

    /// Forgets what is known about peers (tests).
    pub fn forget_peers(&self) {
        self.peers.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }
}

/// A portal's rows on their way: while it lives, no other pass starts on that portal.
pub(crate) struct OnTheWay {
    state: crate::http::PortalState,
    host: Peer,
}

impl OnTheWay {
    /// `None` when `host` already has rows on their way.
    pub(crate) fn start(state: crate::http::PortalState, host: Peer) -> Option<OnTheWay> {
        let new = state.federation().on_the_way.lock().unwrap_or_else(|e| e.into_inner()).insert(host.clone());
        // Only build the guard when the claim is ours: `new.then_some(OnTheWay { .. })` built one either way, and dropping
        // the unused one took `host` out of the set, freeing the claim of the pass still sending to that portal.
        if new {
            Some(OnTheWay { state, host })
        } else {
            None
        }
    }
}

impl Drop for OnTheWay {
    fn drop(&mut self) {
        let fed = self.state.federation();
        let mut set = fed.on_the_way.lock().unwrap_or_else(|e| e.into_inner());
        set.remove(&self.host);
        if set.is_empty() {
            fed.done.notify_waiters();
        }
    }
}

// ---------------------------------------------------------------- what the message service sees

/// Federation as one request sees it: is it on, and this portal's host (`None` when it cannot reach other portals).
#[derive(Debug, Clone)]
pub struct FedCtx {
    pub enabled: bool,
    pub host: Option<Host>,
    /// [`Config::max_pending`].
    pub max_pending: (i64, i64),
}

impl FedCtx {
    pub fn off() -> FedCtx {
        FedCtx { enabled: false, host: None, max_pending: Config::default().max_pending }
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

pub fn reach(tx: &mut Tx<'_>, org_id: &str, a: &Address) -> MiniResult<Reach> {
    if let Some(h) = a.host() {
        return Ok(Reach::Remote(h.clone()));
    }
    Ok(if active(tx, org_id, &a.owner())? { Reach::Here } else { Reach::Local })
}

pub fn active(tx: &mut Tx<'_>, org_id: &str, user_id: &str) -> MiniResult<bool> {
    Ok(tx.org_member(org_id, user_id)?.is_some_and(|m| m.status == MemberStatus::Active))
}

/// The org where `user_id` receives mail from outside: their choice while they are active there, else the oldest org
/// they are active in.
pub fn receive_org(tx: &mut Tx<'_>, user_id: &str) -> MiniResult<Option<Org>> {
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
pub fn holding_org(tx: &mut Tx<'_>, origin: &wire::FedId, a: &Address) -> MiniResult<Option<String>> {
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
pub fn recipient_org(tx: &mut Tx<'_>, origin: &wire::FedId, a: &Address) -> MiniResult<Option<Org>> {
    if let Some(org) = holding_org(tx, origin, a)? {
        return tx.org_by_id(&org);
    }
    receive_org(tx, &a.owner())
}

/// Where a conversation started: its origin when it is a copy of one from elsewhere, else here.
pub fn origin_of(tx: &mut Tx<'_>, conversation_id: &str) -> MiniResult<wire::FedId> {
    Ok(tx.fed_copy_origin(conversation_id)?.and_then(|o| wire::FedId::parse(&o)).unwrap_or_else(|| wire::FedId::local(conversation_id)))
}

pub fn org_policy(tx: &mut Tx<'_>, org_id: &str) -> MiniResult<OrgPolicy> {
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
            "This organisation does not exchange mail with {}. An org admin can allow it under Federation.",
            if *peer == Peer::Local { "that organisation" } else { peer.as_str() }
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
    /// Who wrote the message (a user id), for [`Config::max_pending`].
    pub sender_id: String,
    pub dest: Peer,
    /// A [`wire::Delivery`] as this portal stores it (see [`wire`]).
    pub payload: String,
    pub attempts: i64,
    pub created_at: i64,
    pub next_at: i64,
    pub state: OutboxState,
    pub last_error: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A pass that finds a portal already being sent to leaves that claim alone. It used to free it (the guard it did not
    /// get was built and dropped anyway), so the next pass sent to the same portal at once and wrote over the outbox rows
    /// of the first (tests/federation.rs `a_portal_that_does_not_answer_holds_up_no_one_else` saw `(5, 1)`).
    #[test]
    fn a_portal_already_being_sent_to_cannot_be_claimed_again() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::open_state(dir.path(), None, Some(false)).unwrap();
        let host = Peer::parse("busy.test").unwrap();
        let on_the_way = |s: &crate::http::PortalState| s.federation().on_the_way.lock().unwrap().contains(&host);

        let first = OnTheWay::start(state.clone(), host.clone()).expect("the first pass claims the portal");
        assert!(OnTheWay::start(state.clone(), host.clone()).is_none(), "a second pass is turned away");
        assert!(on_the_way(&state), "turning it away leaves the first pass's claim in place");
        assert!(OnTheWay::start(state.clone(), host.clone()).is_none(), "so a third pass is turned away too");

        drop(first);
        assert!(!on_the_way(&state));
        assert!(OnTheWay::start(state.clone(), host.clone()).is_some(), "once the first is done, the portal can be claimed");
    }

    #[test]
    fn hosts_under_one_registrable_name_share_one_domain() {
        let d = |h: &str| domain_of(&Host::parse(h).unwrap());
        assert_eq!(d("mini.acme.com"), "acme.com");
        assert_eq!(d("a.b.c.evil.com:8443"), "evil.com");
        assert_eq!(d("acme.com"), "acme.com");
        assert_eq!(d("portal.acme.co.uk"), "acme.co.uk");
        assert_eq!(d("x.y.evil.com.au"), "evil.com.au");
        assert_eq!(d("127.0.0.1:9000"), "127.0.0.1");
        assert_eq!(d("10.1.2.3"), "10.1.2.3");
        assert_eq!(d("localhost:8080"), "localhost");
        assert_eq!(d("example.de"), "example.de");
    }

    #[test]
    fn the_cache_answers_without_a_fetch_until_it_must_ask_again() {
        let keys = PeerKeys { inbox: "https://a.test/fed/v1/inbox".into(), partner_result_status_version: None, keys: vec![PublicKey { id: "k1".into(), key: ed25519_dalek::SigningKey::from_bytes(&[1; 32]).verifying_key(), not_after: None }] };
        let ok = Cached { at: Instant::now(), tried: Instant::now(), got: Ok(keys) };
        let s = |c: &Cache| match c {
            Cache::Keys(..) => "keys",
            Cache::Stale(..) => "stale",
            Cache::Failed(_) => "failed",
            Cache::Miss => "miss",
        };
        let secs = Duration::from_secs;
        assert_eq!(s(&cache_answer(&ok, Some("k1"), secs(5), secs(5))), "keys");
        assert_eq!(s(&cache_answer(&ok, Some("k2"), secs(5), secs(5))), "keys", "an unknown key id waits for REFETCH_AFTER");
        assert_eq!(s(&cache_answer(&ok, Some("k2"), REFETCH_AFTER, REFETCH_AFTER)), "stale");
        // after an hour they are asked again (a key revoked there goes), and used until the answer comes
        assert_eq!(s(&cache_answer(&ok, Some("k1"), KEY_REFRESH, KEY_REFRESH)), "stale");
        // a refresh that failed a moment ago keeps them, without asking on every request
        assert_eq!(s(&cache_answer(&ok, Some("k1"), KEY_REFRESH, secs(5))), "keys");
        assert_eq!(s(&cache_answer(&ok, Some("k1"), KEY_CACHE, secs(5))), "miss", "never past the cap");
        let bad = Cached { at: Instant::now(), tried: Instant::now(), got: Err("down".into()) };
        assert_eq!(s(&cache_answer(&bad, None, secs(5), secs(5))), "failed");
        assert_eq!(s(&cache_answer(&bad, None, REFETCH_AFTER, REFETCH_AFTER)), "miss");
    }
}
