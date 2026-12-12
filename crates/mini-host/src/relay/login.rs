//! Signing in to the browser page with the email and password of the connected accounts-server account.
//!
//! The host has no logins of its own. It checks the password with the accounts server (which creates no device or token for
//! it) and, on a yes, `Sessions::open_signed_in` opens the session. Nothing here stores or logs an email, a password, an
//! account id or the accounts server's answer.
use super::config::Config;
use crate::{portal, state::S};
use mini_contract::ErrorCode;
use mini_store::AccountRow;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};

/// Wrong answers that cost nothing before the waits begin.
pub const FREE_FAILURES: u32 = 5;
/// The wait after the last free failure; each further failure doubles it.
pub const BASE_WAIT: Duration = Duration::from_secs(30);
pub const MAX_WAIT: Duration = Duration::from_secs(900);
/// What a request is told when another attempt is still being checked.
const BUSY_WAIT: Duration = Duration::from_secs(1);

#[derive(Default)]
struct Counter {
    failures: u32,
    blocked_until: Option<Instant>,
    /// An attempt has passed `check` and not yet ended.
    in_flight: bool,
}

/// One counter for the whole host (not per address): this is a single-person host behind a proxy whose client address
/// cannot be trusted. One attempt is checked at a time, so racing requests cannot all pass before any failure is counted.
#[derive(Default)]
pub struct Throttle(Mutex<Counter>);

impl Throttle {
    fn counter(&self) -> std::sync::MutexGuard<'_, Counter> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Reserve the attempt, or say how long to wait. The reservation ends with `failed`, `succeeded` or `release`.
    pub fn check(&self, now: Instant) -> Result<(), Duration> {
        let mut c = self.counter();
        if let Some(until) = c.blocked_until.filter(|u| *u > now) {
            return Err(until - now);
        }
        if c.in_flight {
            return Err(BUSY_WAIT);
        }
        c.in_flight = true;
        Ok(())
    }

    /// A wrong answer: it counts, and from the last free one on it starts a wait that doubles up to `MAX_WAIT`.
    pub fn failed(&self, now: Instant) {
        let mut c = self.counter();
        c.in_flight = false;
        c.failures = c.failures.saturating_add(1);
        if c.failures >= FREE_FAILURES {
            let doublings = (c.failures - FREE_FAILURES).min(16);
            let wait = BASE_WAIT.saturating_mul(1 << doublings).min(MAX_WAIT);
            c.blocked_until = Some(now + wait);
            tracing::warn!(wait_secs = wait.as_secs(), "browser sign-in is locked out after repeated wrong answers");
        }
    }

    pub fn succeeded(&self) {
        *self.counter() = Counter::default();
    }

    /// End a reserved attempt that says nothing about the password (the accounts server was unreachable, the Mini is locked).
    pub fn release(&self) {
        self.counter().in_flight = false;
    }
}

/// A reserved attempt. If the request is dropped before it ends (the browser went away), the reservation is released
/// rather than blocking every later sign-in.
struct Attempt<'a> {
    throttle: &'a Throttle,
    ended: bool,
}

impl Attempt<'_> {
    fn failed(&mut self) {
        self.ended = true;
        self.throttle.failed(Instant::now());
    }
    fn succeeded(&mut self) {
        self.ended = true;
        self.throttle.succeeded();
    }
}

impl Drop for Attempt<'_> {
    fn drop(&mut self) {
        if !self.ended {
            self.throttle.release();
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Readiness {
    Ready,
    /// No account to sign in to: the chosen one is gone, or none is chosen and there is not exactly one.
    NotSetUp,
    /// Mini's keys (or the vault) are locked, so the account's token cannot be read.
    Locked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoginError {
    /// Wrong email or password; the two are not told apart.
    Denied,
    Throttled(Duration),
    NotSetUp,
    Locked,
    /// The accounts server could not answer.
    Unavailable,
}

fn locked(state: &S) -> bool {
    !state.protection.is_unlocked() || state.vault().and_then(|v| v.status()).map(|s| s["locked"].as_bool().unwrap_or(false)).unwrap_or(false)
}

/// Why there is no account to sign in to.
enum Missing {
    Locked,
    NotSetUp,
    /// The account list could not be read: a fault, not a setting, so a sign-in is `Unavailable`.
    Unreadable,
}

/// The account the page signs in to, or why there is none.
fn resolve(state: &S, cfg: &Config) -> Result<AccountRow, Missing> {
    if locked(state) {
        return Err(Missing::Locked);
    }
    let mut accounts = state.store.account_list().map_err(|_| Missing::Unreadable)?;
    if cfg.sign_in_account.is_empty() {
        return if accounts.len() == 1 { Ok(accounts.remove(0)) } else { Err(Missing::NotSetUp) };
    }
    accounts.into_iter().find(|a| a.id == cfg.sign_in_account).ok_or(Missing::NotSetUp)
}

/// What the sign-in page shows. An unreadable account list reads as not set up there.
pub fn readiness(state: &S, cfg: &Config) -> Readiness {
    match resolve(state, cfg) {
        Ok(_) => Readiness::Ready,
        Err(Missing::Locked) => Readiness::Locked,
        Err(Missing::NotSetUp | Missing::Unreadable) => Readiness::NotSetUp,
    }
}

fn same_email(a: &str, b: &str) -> bool {
    a.trim().to_lowercase() == b.trim().to_lowercase()
}

/// Check again under the session lock. The owner may have switched accounts or locked Mini
/// while the accounts server was verifying the password.
pub(super) fn still_current(state: &S, cfg: &Config, verified_id: &str) -> bool {
    state.relay.config(state).is_ok_and(|current| !cfg.connection_changed(&current))
        && resolve(state, cfg).is_ok_and(|account| account.id == verified_id)
}

/// Return the account whose password was verified.
pub async fn sign_in(state: &S, cfg: &Config, throttle: &Throttle, email: &str, password: &str) -> Result<String, LoginError> {
    throttle.check(Instant::now()).map_err(LoginError::Throttled)?;
    let mut attempt = Attempt { throttle, ended: false };
    let acct = match resolve(state, cfg) {
        Ok(acct) => acct,
        Err(Missing::Locked) => {
            tracing::warn!("browser sign-in refused: Mini is locked");
            return Err(LoginError::Locked);
        }
        Err(Missing::Unreadable) => {
            tracing::warn!("browser sign-in could not read the account list");
            return Err(LoginError::Unavailable);
        }
        Err(Missing::NotSetUp) => {
            tracing::warn!("browser sign-in refused: no account is set up for it");
            return Err(LoginError::NotSetUp);
        }
    };
    // A wrong email never reaches the accounts server, and looks exactly like a wrong password.
    // A stored email that is empty matches nothing, not even an empty one typed.
    if !acct.user["email"].as_str().is_some_and(|known| !known.trim().is_empty() && same_email(known, email)) {
        attempt.failed();
        tracing::warn!("browser sign-in refused: wrong email or password");
        return Err(LoginError::Denied);
    }
    match portal::verify_password(state, &acct, password).await {
        Ok(true) => {
            attempt.succeeded();
            Ok(acct.id)
        }
        Ok(false) => {
            attempt.failed();
            tracing::warn!("browser sign-in refused: wrong email or password");
            Err(LoginError::Denied)
        }
        Err(e) if e.code == ErrorCode::RateLimited => {
            let wait = e.detail.as_ref().and_then(|d| d["retryAfterMs"].as_u64()).map_or(BASE_WAIT, Duration::from_millis);
            tracing::warn!(wait_secs = wait.as_secs(), "browser sign-in is being slowed by the accounts server");
            Err(LoginError::Throttled(wait))
        }
        Err(_) if locked(state) => {
            tracing::warn!("browser sign-in refused: Mini is locked");
            Err(LoginError::Locked)
        }
        Err(_) => {
            tracing::warn!("browser sign-in could not reach the accounts server");
            Err(LoginError::Unavailable)
        }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use axum::{extract::State, http::StatusCode, routing::post, Json, Router};
    use serde_json::{json, Value};
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };

    #[test]
    fn five_failures_are_free_then_waits_double_to_the_cap() {
        let t = Throttle::default();
        let now = Instant::now();
        for _ in 0..4 {
            assert!(t.check(now).is_ok());
            t.failed(now);
        }
        assert!(t.check(now).is_ok(), "the fifth attempt is still admitted");
        t.failed(now);
        let wait = t.check(now).expect_err("the fifth failure starts the wait");
        assert_eq!(wait, BASE_WAIT);
        assert!(t.check(now + wait - Duration::from_millis(1)).is_err());
        assert!(t.check(now + wait).is_ok(), "the wait is over");
        // Each failure from the fifth on, as the throttle sees it.
        let schedule: Vec<u64> = (5..=11)
            .map(|n| {
                let t = Throttle::default();
                t.0.lock().unwrap().failures = n - 1;
                t.failed(now);
                t.check(now).unwrap_err().as_secs()
            })
            .collect();
        assert_eq!(schedule, [30, 60, 120, 240, 480, 900, 900]);
    }

    #[test]
    fn success_resets_the_throttle() {
        let t = Throttle::default();
        let now = Instant::now();
        for _ in 0..7 {
            t.failed(now);
        }
        assert!(t.check(now).is_err());
        t.succeeded();
        assert!(t.check(now).is_ok());
        t.failed(now);
        assert!(t.check(now).is_ok(), "the count starts over");
    }

    #[test]
    fn racing_attempts_at_the_edge_admit_only_one() {
        let t = Arc::new(Throttle::default());
        let now = Instant::now();
        let admitted: usize = (0..16)
            .map(|_| {
                let t = t.clone();
                std::thread::spawn(move || t.check(now).is_ok())
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|h| h.join().unwrap() as usize)
            .sum();
        assert_eq!(admitted, 1);
        t.release();
        assert!(t.check(now).is_ok(), "a released attempt frees the slot without counting");
        assert_eq!(t.0.lock().unwrap().failures, 0);
    }

    pub(crate) struct Portal {
        pub(crate) calls: Arc<AtomicUsize>,
        pub(crate) reply: Arc<Mutex<(StatusCode, Value)>>,
        pub(crate) url: String,
    }

    /// A local accounts server: `valid` is true exactly for the password "right", unless `reply` says otherwise.
    pub(crate) async fn portal() -> Portal {
        let calls = Arc::new(AtomicUsize::new(0));
        let reply = Arc::new(Mutex::new((StatusCode::OK, Value::Null)));
        type Shared = (Arc<AtomicUsize>, Arc<Mutex<(StatusCode, Value)>>);
        async fn verify(State((calls, reply)): State<Shared>, Json(body): Json<Value>) -> (StatusCode, Json<Value>) {
            calls.fetch_add(1, Ordering::SeqCst);
            let (status, fixed) = reply.lock().unwrap().clone();
            if !fixed.is_null() || status != StatusCode::OK {
                return (status, Json(fixed));
            }
            (StatusCode::OK, Json(json!({"valid": body["password"] == "right"})))
        }
        let router = Router::new().route("/portal/v1/auth/verify-password", post(verify)).with_state((calls.clone(), reply.clone()));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        Portal { calls, reply, url }
    }

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("profile")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    pub(crate) fn connect(state: &S, id: &str, portal_url: &str, email: Option<&str>) {
        let item = state.vault().unwrap().create(crate::backends::portal_token_item(id, portal_url, "fixture-token")).unwrap();
        let user = email.map_or(json!({"id": "u1"}), |e| json!({"id": "u1", "email": e}));
        let acct = AccountRow {
            id: id.into(), portal_url: portal_url.into(), user, me: json!({}), status: "online".into(),
            token_item: item["id"].as_str().map(String::from), created_at: 0, updated_at: 0,
        };
        state.store.account_upsert(&acct).unwrap();
    }

    fn cfg(account: &str) -> Config {
        Config { sign_in_account: account.into(), ..Config::default() }
    }

    #[tokio::test]
    async fn account_is_the_configured_one() {
        let (_dir, host) = host();
        connect(&host.state, "acct_a", "http://127.0.0.1:1", Some("a@x.test"));
        connect(&host.state, "acct_b", "http://127.0.0.1:1", Some("b@x.test"));
        assert_eq!(readiness(&host.state, &cfg("acct_b")), Readiness::Ready);
        assert_eq!(readiness(&host.state, &cfg("acct_gone")), Readiness::NotSetUp);
    }

    #[tokio::test]
    async fn single_account_is_used_when_unset() {
        let (_dir, host) = host();
        assert_eq!(readiness(&host.state, &cfg("")), Readiness::NotSetUp, "no account at all");
        connect(&host.state, "acct_a", "http://127.0.0.1:1", Some("a@x.test"));
        assert_eq!(readiness(&host.state, &cfg("")), Readiness::Ready);
    }

    #[tokio::test]
    async fn several_accounts_and_unset_is_not_set_up() {
        let (_dir, host) = host();
        connect(&host.state, "acct_a", "http://127.0.0.1:1", Some("a@x.test"));
        connect(&host.state, "acct_b", "http://127.0.0.1:1", Some("b@x.test"));
        assert_eq!(readiness(&host.state, &cfg("")), Readiness::NotSetUp);
        let throttle = Throttle::default();
        assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "a@x.test", "right").await, Err(LoginError::NotSetUp));
        assert!(throttle.check(Instant::now()).is_ok(), "not being set up is not a failure, and releases the attempt");
        assert_eq!(throttle.0.lock().unwrap().failures, 0);
    }

    #[tokio::test]
    async fn changing_the_sign_in_account_invalidates_pending_verification() {
        let (_dir, host) = host();
        let state = &host.state;
        let config = cfg("");
        connect(state, "acct_a", "http://127.0.0.1:1", Some("owner@example.test"));
        assert!(still_current(state, &config, "acct_a"));
        state.store.account_delete("acct_a").unwrap();
        connect(state, "acct_b", "http://127.0.0.1:2", Some("owner@example.test"));
        assert!(!still_current(state, &config, "acct_a"));
        state.store.setting_set("relay.config", &json!(cfg("acct_b"))).unwrap();
        assert!(!still_current(state, &config, "acct_b"));
    }

    #[tokio::test]
    async fn email_match_ignores_case_and_spaces() {
        let (_dir, host) = host();
        let p = portal().await;
        connect(&host.state, "acct_a", &p.url, Some(" Owner@Example.test "));
        let throttle = Throttle::default();
        assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "  owner@EXAMPLE.test", "right").await, Ok("acct_a".into()));
        assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "owner@example.test", "wrong").await, Err(LoginError::Denied));
        assert_eq!(p.calls.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn other_email_is_denied_without_calling_the_portal_and_counts() {
        let (_dir, host) = host();
        let p = portal().await;
        connect(&host.state, "acct_a", &p.url, Some("owner@example.test"));
        let throttle = Throttle::default();
        let wrong_email = sign_in(&host.state, &cfg(""), &throttle, "someone@else.test", "right").await;
        let wrong_password = sign_in(&host.state, &cfg(""), &throttle, "owner@example.test", "wrong").await;
        assert_eq!(wrong_email, Err(LoginError::Denied));
        assert_eq!(wrong_email, wrong_password, "the two cannot be told apart");
        assert_eq!(p.calls.load(Ordering::SeqCst), 1, "only the right email reached the accounts server");
        assert_eq!(throttle.0.lock().unwrap().failures, 2);
    }

    #[tokio::test]
    async fn an_account_without_an_email_never_matches() {
        let (_dir, host) = host();
        let p = portal().await;
        connect(&host.state, "acct_a", &p.url, None);
        let throttle = Throttle::default();
        assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "", "right").await, Err(LoginError::Denied));
        assert_eq!((p.calls.load(Ordering::SeqCst), throttle.0.lock().unwrap().failures), (0, 1));
    }

    #[tokio::test]
    async fn empty_stored_email_never_matches() {
        let (_dir, host) = host();
        let p = portal().await;
        connect(&host.state, "acct_a", &p.url, Some(""));
        let throttle = Throttle::default();
        assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "", "right").await, Err(LoginError::Denied));
        assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "  ", "right").await, Err(LoginError::Denied));
        assert_eq!((p.calls.load(Ordering::SeqCst), throttle.0.lock().unwrap().failures), (0, 2));
    }

    #[tokio::test]
    async fn portal_unreachable_is_unavailable_and_does_not_count() {
        let (_dir, host) = host();
        // Nothing listens on this port.
        connect(&host.state, "acct_a", "http://127.0.0.1:1", Some("owner@example.test"));
        let throttle = Throttle::default();
        assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "owner@example.test", "right").await, Err(LoginError::Unavailable));
        assert_eq!(throttle.0.lock().unwrap().failures, 0);
        assert!(throttle.check(Instant::now()).is_ok(), "the reservation was released");
        // 5xx and a body that is not an answer are also unavailable, and also free.
        let p = portal().await;
        connect(&host.state, "acct_a", &p.url, Some("owner@example.test"));
        for reply in [(StatusCode::BAD_GATEWAY, json!({})), (StatusCode::UNAUTHORIZED, json!({})), (StatusCode::OK, json!({"nope": 1}))] {
            *p.reply.lock().unwrap() = reply;
            throttle.release();
            assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "owner@example.test", "right").await, Err(LoginError::Unavailable));
        }
        assert_eq!(throttle.0.lock().unwrap().failures, 0);
    }

    #[tokio::test]
    async fn the_portals_own_limit_is_throttled_and_does_not_count_here() {
        let (_dir, host) = host();
        let p = portal().await;
        connect(&host.state, "acct_a", &p.url, Some("owner@example.test"));
        *p.reply.lock().unwrap() = (StatusCode::TOO_MANY_REQUESTS, json!({}));
        let throttle = Throttle::default();
        let got = sign_in(&host.state, &cfg(""), &throttle, "owner@example.test", "right").await;
        assert!(matches!(got, Err(LoginError::Throttled(d)) if d > Duration::ZERO), "{got:?}");
        assert_eq!(throttle.0.lock().unwrap().failures, 0);
    }

    #[tokio::test]
    async fn locked_vault_is_locked() {
        let (_dir, host) = host();
        let p = portal().await;
        connect(&host.state, "acct_a", &p.url, Some("owner@example.test"));
        host.state.protection.lock_now(&host.state.store).unwrap();
        assert_eq!(readiness(&host.state, &cfg("")), Readiness::Locked);
        let throttle = Throttle::default();
        assert_eq!(sign_in(&host.state, &cfg(""), &throttle, "owner@example.test", "right").await, Err(LoginError::Locked));
        assert_eq!((p.calls.load(Ordering::SeqCst), throttle.0.lock().unwrap().failures), (0, 0));
        assert!(throttle.check(Instant::now()).is_ok(), "locked releases the attempt");
    }

    #[tokio::test]
    async fn a_dropped_request_releases_its_reservation() {
        let (_dir, host) = host();
        let p = portal().await;
        connect(&host.state, "acct_a", &p.url, Some("owner@example.test"));
        let throttle = Throttle::default();
        let state = host.state.clone();
        let config = cfg("");
        {
            let pending = sign_in(&state, &config, &throttle, "owner@example.test", "right");
            tokio::pin!(pending);
            // Poll once up to its first suspension, then abandon it.
            let _ = tokio::time::timeout(Duration::from_millis(0), &mut pending).await;
        }
        assert!(throttle.check(Instant::now()).is_ok());
    }
}
