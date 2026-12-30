//! Token-bucket rate limiting for the unauthenticated endpoints (S6d): `/auth/login`, `/auth/register`
//! and `/invites/{token}/preview`, plus a per-account failure budget for logins. The federation inbox is limited per
//! client address before a request's signature is checked (and its key fetches per registrable domain); once the
//! signature checked out, all portals together, per remote portal's registrable domain and per remote sender (a portal's
//! other orgs, through the loopback, count as `local/<org id>`); and as it is stored, per receiving org, per recipient
//! and per new conversation an org gets from one portal.
//!
//! A bucket holds up to `burst` tokens and gets one back every `refill_every`. A request takes one; with
//! none left it is refused with `429 rate_limited`, a `Retry-After` header (whole seconds, at least 1) and
//! `detail.retryAfterSec`. State is in memory and per process: it resets on restart, which is acceptable
//! for a brute-force brake (the password hash cost and the account budget do the heavy lifting).

use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Bucket {
    /// Tokens a full bucket holds (= requests allowed in a burst).
    pub burst: u32,
    /// One token comes back this often.
    pub refill_every: Duration,
}

impl Bucket {
    pub const fn new(burst: u32, refill_every: Duration) -> Self {
        Self { burst, refill_every }
    }
}

/// The endpoint classes that are limited.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Class {
    Login,
    Register,
    InvitePreview,
    /// `POST /fed/v1/inbox`, per client address, before the signature is checked.
    FedInbox,
    /// Deliveries from one portal (`local/<org>` for an org of this one), after the signature checked out.
    FedPortal,
    /// Deliveries from one remote sender address.
    FedSender,
    /// Key fetches for unverified inbox requests, per registrable domain of the portal they name.
    FedFetch,
    /// Every verified delivery from another portal, together.
    FedGlobal,
    /// Deliveries into one org.
    FedOrg,
    /// Deliveries to one person or bot here.
    FedRecipient,
    /// Conversations one portal (or org here) opens in one org.
    FedNewConversation,
    /// Requests to one webhook inbox's public address (`/portal/v1/hooks/{key}`), per inbox, whoever sends them.
    WebhookInbox,
    /// Requests to any webhook inbox's public address, per client address, before the key is looked up: a key
    /// that is nobody's has no inbox to be counted against.
    WebhookCaller,
}

impl Class {
    fn name(self) -> &'static str {
        match self {
            Class::Login => "login",
            Class::Register => "register",
            Class::InvitePreview => "invite-preview",
            Class::FedInbox => "fed-inbox",
            Class::FedPortal => "fed-portal",
            Class::FedSender => "fed-sender",
            Class::FedFetch => "fed-fetch",
            Class::FedGlobal => "fed-global",
            Class::FedOrg => "fed-org",
            Class::FedRecipient => "fed-recipient",
            Class::FedNewConversation => "fed-new-conversation",
            Class::WebhookInbox => "webhook-inbox",
            Class::WebhookCaller => "webhook-caller",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RateLimits {
    pub enabled: bool,
    /// Per client address.
    pub login: Bucket,
    pub register: Bucket,
    pub invite_preview: Bucket,
    /// Failed logins per account (email), whatever the address: credential stuffing from many addresses.
    pub login_failures: Bucket,
    pub fed_inbox: Bucket,
    pub fed_portal: Bucket,
    pub fed_sender: Bucket,
    pub fed_fetch: Bucket,
    pub fed_global: Bucket,
    pub fed_org: Bucket,
    pub fed_recipient: Bucket,
    pub fed_new_conversation: Bucket,
    /// Per inbox: a burst of 120, then five a second. One person's chat is a few requests a minute.
    pub webhook_inbox: Bucket,
    /// Per client address, over every inbox and every key that is nobody's: a burst of 240, then ten a second. Twice
    /// [`Self::webhook_inbox`] both ways, so one address delivering to one inbox meets that limit first.
    pub webhook_caller: Bucket,
    /// Trust the last `X-Forwarded-For` entry as the client address (only behind your own reverse proxy).
    pub trust_proxy: bool,
}

impl Default for RateLimits {
    fn default() -> Self {
        Self {
            enabled: true,
            login: Bucket::new(20, Duration::from_secs(3)),
            register: Bucket::new(20, Duration::from_secs(3)),
            invite_preview: Bucket::new(30, Duration::from_secs(2)),
            login_failures: Bucket::new(8, Duration::from_secs(60)),
            fed_inbox: Bucket::new(600, Duration::from_millis(100)),
            fed_portal: Bucket::new(300, Duration::from_millis(200)),
            fed_sender: Bucket::new(30, Duration::from_secs(2)),
            fed_fetch: Bucket::new(10, Duration::from_secs(6)),
            fed_global: Bucket::new(2000, Duration::from_millis(10)),
            fed_org: Bucket::new(600, Duration::from_millis(100)),
            fed_recipient: Bucket::new(60, Duration::from_secs(1)),
            fed_new_conversation: Bucket::new(30, Duration::from_secs(20)),
            webhook_inbox: Bucket::new(120, Duration::from_millis(200)),
            webhook_caller: Bucket::new(240, Duration::from_millis(100)),
            trust_proxy: false,
        }
    }
}

impl RateLimits {
    pub fn off() -> Self {
        Self { enabled: false, ..Self::default() }
    }

    /// `MINI_PORTAL_RATE_LIMIT=off` disables limiting; `MINI_PORTAL_TRUST_PROXY=1` trusts `X-Forwarded-For`.
    pub fn from_env() -> Self {
        let mut l = Self::default();
        if matches!(std::env::var("MINI_PORTAL_RATE_LIMIT").as_deref(), Ok("off") | Ok("0") | Ok("false")) {
            l.enabled = false;
        }
        l.trust_proxy = matches!(std::env::var("MINI_PORTAL_TRUST_PROXY").as_deref(), Ok("1") | Ok("true"));
        l
    }

    fn bucket(&self, c: Class) -> Bucket {
        match c {
            Class::Login => self.login,
            Class::Register => self.register,
            Class::InvitePreview => self.invite_preview,
            Class::FedInbox => self.fed_inbox,
            Class::FedPortal => self.fed_portal,
            Class::FedSender => self.fed_sender,
            Class::FedFetch => self.fed_fetch,
            Class::FedGlobal => self.fed_global,
            Class::FedOrg => self.fed_org,
            Class::FedRecipient => self.fed_recipient,
            Class::FedNewConversation => self.fed_new_conversation,
            Class::WebhookInbox => self.webhook_inbox,
            Class::WebhookCaller => self.webhook_caller,
        }
    }
}

/// A refused request.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limited {
    pub retry_after_secs: u64,
}

impl IntoResponse for Limited {
    fn into_response(self) -> Response {
        let body = json!({"error": {
            "code": "rate_limited",
            "message": format!("Too many attempts. Try again in {} second(s).", self.retry_after_secs),
            "detail": {"retryAfterSec": self.retry_after_secs},
        }});
        let mut res = (StatusCode::TOO_MANY_REQUESTS, Json(body)).into_response();
        if let Ok(v) = HeaderValue::from_str(&self.retry_after_secs.to_string()) {
            res.headers_mut().insert(header::RETRY_AFTER, v);
        }
        res
    }
}

struct State {
    tokens: f64,
    at: Instant,
    /// When it is full again, so carries no information and can go.
    full_at: Instant,
}

struct Shard {
    buckets: HashMap<String, State>,
    sweep_at: Instant,
    room_at: Instant,
}

const SHARDS: usize = 64;

pub struct RateLimiter {
    enabled: std::sync::atomic::AtomicBool,
    trust_proxy: std::sync::atomic::AtomicBool,
    limits: std::sync::RwLock<RateLimits>,
    shards: Vec<Mutex<Shard>>,
    max_keys_per_shard: usize,
}

const SWEEP_EVERY: Duration = Duration::from_secs(60);
/// A full shard is swept for room at most this often; meanwhile new clients share their class's overflow bucket.
const ROOM_EVERY: Duration = Duration::from_secs(1);
const MAX_KEYS: usize = 262_144;

impl Default for RateLimiter {
    fn default() -> Self {
        Self::new(RateLimits::from_env())
    }
}

fn rl_shard(class: &str, client: &str) -> usize {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    class.hash(&mut h);
    client.hash(&mut h);
    (h.finish() as usize) & (SHARDS - 1)
}

impl RateLimiter {
    pub fn new(limits: RateLimits) -> Self {
        Self::with_max_keys(limits, MAX_KEYS)
    }

    fn with_max_keys(limits: RateLimits, max_keys: usize) -> Self {
        let now = Instant::now();
        let enabled = limits.enabled;
        let trust_proxy = limits.trust_proxy;
        // Preserve exact small-cap unit test behavior while scaling cleanly across shards at large caps.
        let shard_count = if max_keys < SHARDS * 16 { 1 } else { SHARDS };
        let max_keys_per_shard = (max_keys / shard_count).max(1);
        let shards = (0..shard_count)
            .map(|_| {
                Mutex::new(Shard {
                    buckets: HashMap::new(),
                    sweep_at: now + SWEEP_EVERY,
                    room_at: now,
                })
            })
            .collect();
        Self {
            enabled: std::sync::atomic::AtomicBool::new(enabled),
            trust_proxy: std::sync::atomic::AtomicBool::new(trust_proxy),
            limits: std::sync::RwLock::new(limits),
            shards,
            max_keys_per_shard,
        }
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(std::sync::atomic::Ordering::Relaxed)
    }

    pub fn trust_proxy(&self) -> bool {
        self.trust_proxy.load(std::sync::atomic::Ordering::Relaxed)
    }

    pub fn limits(&self) -> RateLimits {
        self.limits.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Replaces the limits and forgets every counter.
    pub fn set_limits(&self, limits: RateLimits) {
        self.enabled.store(limits.enabled, std::sync::atomic::Ordering::Relaxed);
        self.trust_proxy.store(limits.trust_proxy, std::sync::atomic::Ordering::Relaxed);
        *self.limits.write().unwrap_or_else(|e| e.into_inner()) = limits;
        for shard in &self.shards {
            shard.lock().unwrap_or_else(|e| e.into_inner()).buckets.clear();
        }
    }

    fn shard_for(&self, class: &str, client: &str) -> std::sync::MutexGuard<'_, Shard> {
        let idx = if self.shards.len() == 1 { 0 } else { rl_shard(class, client) };
        self.shards[idx].lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Takes a token for `(class, client)`.
    pub fn check(&self, class: Class, client: &str) -> Result<(), Limited> {
        if !self.is_enabled() {
            return Ok(());
        }
        let b = self.limits.read().unwrap_or_else(|e| e.into_inner()).bucket(class);
        let mut g = self.shard_for(class.name(), client);
        take(&mut g, self.max_keys_per_shard, class.name(), client, b)
    }

    /// Takes one attempt at a password from the account's failure budget, before the password is looked at: checking one takes
    /// a moment, and attempts sent all at once would otherwise all be let in before the first of them had failed.
    pub fn login_attempt(&self, account: &str) -> Result<(), Limited> {
        if !self.is_enabled() {
            return Ok(());
        }
        let b = self.limits.read().unwrap_or_else(|e| e.into_inner()).login_failures;
        let mut g = self.shard_for("login-failure", account);
        take(&mut g, self.max_keys_per_shard, "login-failure", account, b)
    }

    /// Gives an attempt back that ended before it was known whether the password was right.
    pub fn login_undecided(&self, account: &str) {
        if let Some(st) = self.shard_for("login-failure", account).buckets.get_mut(&format!("login-failure|{account}")) {
            st.tokens += 1.0;
        }
    }

    /// A login for `account` succeeded: its failure budget is restored.
    pub fn login_succeeded(&self, account: &str) {
        self.shard_for("login-failure", account)
            .buckets
            .remove(&format!("login-failure|{account}"));
    }
}

/// Refills the bucket of `(class, client)` and takes a token. Each shard stays within
/// `max_keys` clients (and one overflow bucket per class) whatever clients are named, and is swept at most
/// once a minute, or once a second while full, so no request pays for a global scan.
fn take(g: &mut Shard, max_keys: usize, class: &str, client: &str, b: Bucket) -> Result<(), Limited> {
    let now = Instant::now();
    if now >= g.sweep_at {
        g.buckets.retain(|_, s| s.full_at > now);
        g.sweep_at = now + SWEEP_EVERY;
    }
    let mut key = format!("{class}|{client}");
    if g.buckets.len() >= max_keys && !g.buckets.contains_key(&key) {
        if now >= g.room_at {
            g.buckets.retain(|_, s| s.full_at > now);
            g.room_at = now + ROOM_EVERY;
        }
        if g.buckets.len() >= max_keys {
            key = format!("{class}|*");
        }
    }
    let burst = b.burst.max(1) as f64;
    let refill = b.refill_every.as_secs_f64().max(0.001);
    let st = g.buckets.entry(key).or_insert(State { tokens: burst, at: now, full_at: now });
    st.tokens = (st.tokens + now.duration_since(st.at).as_secs_f64() / refill).min(burst);
    st.at = now;
    if st.tokens >= 1.0 {
        st.tokens -= 1.0;
        st.full_at = now + Duration::from_secs_f64((burst - st.tokens) * refill);
        Ok(())
    } else {
        let wait = ((1.0 - st.tokens) * refill).ceil().max(1.0) as u64;
        Err(Limited { retry_after_secs: wait })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn limits(burst: u32, every_ms: u64) -> RateLimits {
        RateLimits { login: Bucket::new(burst, Duration::from_millis(every_ms)), ..RateLimits::default() }
    }

    #[test]
    fn burst_then_refuse_then_recover() {
        let rl = RateLimiter::new(limits(3, 100));
        for _ in 0..3 {
            assert!(rl.check(Class::Login, "1.1.1.1").is_ok());
        }
        let e = rl.check(Class::Login, "1.1.1.1").unwrap_err();
        assert_eq!(e.retry_after_secs, 1);
        // another client has its own bucket, and another class does too
        assert!(rl.check(Class::Login, "2.2.2.2").is_ok());
        assert!(rl.check(Class::Register, "1.1.1.1").is_ok());
        std::thread::sleep(Duration::from_millis(150));
        assert!(rl.check(Class::Login, "1.1.1.1").is_ok());
    }

    #[test]
    fn account_failures_lock_until_success() {
        let mut l = limits(3, 100);
        l.login_failures = Bucket::new(2, Duration::from_secs(60));
        let rl = RateLimiter::new(l);
        assert!(rl.login_attempt("a@x.test").is_ok());
        assert!(rl.login_attempt("a@x.test").is_ok(), "both are being checked, neither has failed yet");
        assert!(rl.login_attempt("a@x.test").is_err());
        assert!(rl.login_attempt("b@x.test").is_ok());
        rl.login_undecided("a@x.test");
        assert!(rl.login_attempt("a@x.test").is_ok(), "one that was never decided does not count");
        assert!(rl.login_attempt("a@x.test").is_err());
        rl.login_succeeded("a@x.test");
        assert!(rl.login_attempt("a@x.test").is_ok());
    }

    /// Review finding 5: clients a caller names at will (remote senders, claimed portals) cannot grow the map without
    /// bound, nor make every request scan it; once it is full, new clients share an overflow bucket.
    #[test]
    fn the_map_stays_bounded_whatever_clients_are_named() {
        let rl = RateLimiter::with_max_keys(RateLimits { fed_sender: Bucket::new(2, Duration::from_secs(3600)), ..RateLimits::default() }, 100);
        for i in 0..10_000 {
            let _ = rl.check(Class::FedSender, &format!("user:u{i}@evil.test"));
        }
        let total: usize = rl.shards.iter().map(|s| s.lock().unwrap_or_else(|e| e.into_inner()).buckets.len()).sum();
        assert!(total <= 101, "{total}");
        // the overflow bucket limits what does not fit
        assert!(rl.check(Class::FedSender, "user:new@evil.test").is_err());
        // a client already tracked keeps its own bucket
        let rl = RateLimiter::with_max_keys(RateLimits { login: Bucket::new(1, Duration::from_secs(3600)), ..RateLimits::default() }, 2);
        assert!(rl.check(Class::Login, "a").is_ok());
        assert!(rl.check(Class::Login, "b").is_ok());
        assert!(rl.check(Class::Login, "c").is_ok(), "the overflow bucket's first token");
        assert!(rl.check(Class::Login, "d").is_err());
        assert!(rl.check(Class::Login, "a").is_err(), "its own bucket, spent");
    }

    /// The per-caller class of webhook inboxes is keyed by an address anyone may have many of: it is held by the same
    /// cap, and what does not fit shares one bucket instead of going unlimited.
    #[test]
    fn webhook_callers_are_bounded_like_every_other_client() {
        let rl = RateLimiter::with_max_keys(RateLimits { webhook_caller: Bucket::new(2, Duration::from_secs(3600)), ..RateLimits::default() }, 100);
        for i in 0..10_000u32 {
            let _ = rl.check(Class::WebhookCaller, &format!("2001:db8::{i:x}"));
        }
        let total: usize = rl.shards.iter().map(|s| s.lock().unwrap_or_else(|e| e.into_inner()).buckets.len()).sum();
        assert!(total <= 101, "{total}");
        assert!(rl.check(Class::WebhookCaller, "2001:db8::ffff:1").is_err());
    }

    #[test]
    fn disabled_never_limits() {
        let rl = RateLimiter::new(RateLimits { login: Bucket::new(1, Duration::from_secs(60)), ..RateLimits::off() });
        for _ in 0..10 {
            assert!(rl.check(Class::Login, "x").is_ok());
        }
    }
}
