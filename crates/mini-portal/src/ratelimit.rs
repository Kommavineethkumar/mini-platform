//! Token-bucket rate limiting for the unauthenticated endpoints (S6d): `/auth/login`, `/auth/register`
//! and `/invites/{token}/preview`, plus a per-account failure budget for logins. The federation inbox is limited per
//! client address before a request's signature is checked, then per remote portal and per remote sender (a portal's
//! other orgs, through the loopback, count as `local/<org>`).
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
}

struct Inner {
    limits: RateLimits,
    buckets: HashMap<String, State>,
    sweep_at: Instant,
}

pub struct RateLimiter {
    inner: Mutex<Inner>,
}

const SWEEP_EVERY: Duration = Duration::from_secs(60);
const IDLE_FORGET: Duration = Duration::from_secs(3600);
const MAX_KEYS: usize = 50_000;

impl Default for RateLimiter {
    fn default() -> Self {
        Self::new(RateLimits::from_env())
    }
}

impl RateLimiter {
    pub fn new(limits: RateLimits) -> Self {
        Self { inner: Mutex::new(Inner { limits, buckets: HashMap::new(), sweep_at: Instant::now() + SWEEP_EVERY }) }
    }

    pub fn limits(&self) -> RateLimits {
        self.lock().limits.clone()
    }

    /// Replaces the limits and forgets every counter.
    pub fn set_limits(&self, limits: RateLimits) {
        let mut g = self.lock();
        g.limits = limits;
        g.buckets.clear();
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Takes a token for `(class, client)`.
    pub fn check(&self, class: Class, client: &str) -> Result<(), Limited> {
        let mut g = self.lock();
        if !g.limits.enabled {
            return Ok(());
        }
        let b = g.limits.bucket(class);
        take(&mut g, format!("{}|{client}", class.name()), b, true)
    }

    /// Is the account still allowed another login attempt? Does not use up a token.
    pub fn login_allowed(&self, account: &str) -> Result<(), Limited> {
        let mut g = self.lock();
        if !g.limits.enabled {
            return Ok(());
        }
        let b = g.limits.login_failures;
        take(&mut g, format!("login-failure|{account}"), b, false)
    }

    /// A login for `account` failed.
    pub fn login_failed(&self, account: &str) {
        let mut g = self.lock();
        if g.limits.enabled {
            let b = g.limits.login_failures;
            let _ = take(&mut g, format!("login-failure|{account}"), b, true);
        }
    }

    /// A login for `account` succeeded: its failure budget is restored.
    pub fn login_succeeded(&self, account: &str) {
        self.lock().buckets.remove(&format!("login-failure|{account}"));
    }
}

/// Refills the bucket and (when `consume`) takes a token.
fn take(g: &mut Inner, key: String, b: Bucket, consume: bool) -> Result<(), Limited> {
    let now = Instant::now();
    if now >= g.sweep_at || g.buckets.len() > MAX_KEYS {
        // A bucket idle for an hour is full again and carries no information.
        g.buckets.retain(|_, s| now.duration_since(s.at) < IDLE_FORGET);
        g.sweep_at = now + SWEEP_EVERY;
    }
    let burst = b.burst.max(1) as f64;
    let refill = b.refill_every.as_secs_f64().max(0.001);
    let st = g.buckets.entry(key).or_insert(State { tokens: burst, at: now });
    st.tokens = (st.tokens + now.duration_since(st.at).as_secs_f64() / refill).min(burst);
    st.at = now;
    if st.tokens >= 1.0 {
        if consume {
            st.tokens -= 1.0;
        }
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
        assert!(rl.login_allowed("a@x.test").is_ok());
        rl.login_failed("a@x.test");
        rl.login_failed("a@x.test");
        assert!(rl.login_allowed("a@x.test").is_err());
        assert!(rl.login_allowed("b@x.test").is_ok());
        rl.login_succeeded("a@x.test");
        assert!(rl.login_allowed("a@x.test").is_ok());
    }

    #[test]
    fn disabled_never_limits() {
        let rl = RateLimiter::new(RateLimits { login: Bucket::new(1, Duration::from_secs(60)), ..RateLimits::off() });
        for _ in 0..10 {
            assert!(rl.check(Class::Login, "x").is_ok());
        }
    }
}
