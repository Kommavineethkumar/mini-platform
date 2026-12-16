//! A short memory of `portal.api` GET answers, for the apps that ask for one (CHANGE_REQUESTS portal-kept-PK1).
//!
//! A worker runs in a fresh QuickJS context for every call and cannot keep anything between calls, so a reader that walks
//! a tree (the Portal's `kept.items` answers for Notes walk the knowledge tree a folder at a time, 6 to 40 GETs) walks it
//! again for every question. `portal.api/request` therefore takes an optional `maxAgeMs` on a GET: an answer this host
//! got for the same question no longer ago than that is given again, without asking the portal.
//!
//! What keeps it safe:
//! * Opt-in, per call. A call without `maxAgeMs` always asks the portal, and is never answered from here; every other
//!   app sees the portal exactly as before.
//! * Never shared. An answer is kept for one app, one account, one portal session (the account's token, hashed, so a new
//!   sign-in never meets the old one's answers), one context (organisation, workspace, project) and one path with its
//!   query. One app's answers are never given to another, and one context's never in another.
//! * Short. At most [`MAX_AGE_MS`] (a minute), the longest the Portal allows a person's access to go unchecked; the
//!   caller can ask for less.
//! * Dropped on any write. Any request through the host to an account's portal that is not a GET (from any app, through
//!   the capability or the host's proxy route) drops every answer kept for that account: what the write changed is
//!   never read back stale. Disconnecting the account drops them too.
//! * Only answers worth keeping: a success, or "not there" and "not yours" (403, 404, 405, which a tree walk asks often).
//!   A server error, a rate limit or a sign-in failure is never kept. Bodies over [`MAX_BODY_BYTES`] are not kept.
//! * Memory only, bounded by [`MAX_ENTRIES`]; nothing is written to disk.

use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::time::{Duration, Instant};

use serde_json::Value;

/// The longest a caller may ask an answer to be kept.
pub const MAX_AGE_MS: u64 = 60_000;
/// How many answers are kept at most, over every app and account.
pub const MAX_ENTRIES: usize = 256;
/// An answer bigger than this (its raw body) is not kept.
pub const MAX_BODY_BYTES: usize = 256 * 1024;

/// Who asked, as whom, where, and what.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct ReadKey {
    pub app: String,
    pub account: String,
    /// A hash of the account's portal token: a new sign-in is a new session.
    pub session: u64,
    pub org: Option<String>,
    pub workspace: String,
    pub project: Option<String>,
    /// The path with its query, as sent.
    pub target: String,
}

/// The hash of a portal token used in [`ReadKey::session`]. Only ever compared in memory.
pub fn session_of(token: &str) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    token.hash(&mut h);
    h.finish()
}

/// A kept answer: when it was got, its status and its body.
#[derive(Debug, Clone)]
struct Kept {
    at: Instant,
    status: u16,
    body: Value,
}

/// An answer given again: its status, its body, and how old it is.
#[derive(Debug, Clone, PartialEq)]
pub struct Hit {
    pub status: u16,
    pub body: Value,
    pub age_ms: u64,
}

/// The answers kept, over every app and account of this host.
#[derive(Default)]
pub struct PortalReads {
    kept: HashMap<ReadKey, Kept>,
    /// Writes (and disconnects) seen per account. A read asked before one of them and answered after it is not kept.
    writes: HashMap<String, u64>,
}

/// Whether an answer with this status may be kept.
pub fn keepable(status: u16) -> bool {
    (200..300).contains(&status) || (403..=405).contains(&status)
}

impl PortalReads {
    /// The answer kept for `key`, if it is no older than `max_age_ms` (itself at most [`MAX_AGE_MS`]).
    pub fn get(&mut self, key: &ReadKey, max_age_ms: u64) -> Option<Hit> {
        self.get_at(key, max_age_ms, Instant::now())
    }

    fn get_at(&mut self, key: &ReadKey, max_age_ms: u64, now: Instant) -> Option<Hit> {
        let max_age = Duration::from_millis(max_age_ms.min(MAX_AGE_MS));
        let kept = self.kept.get(key)?;
        let age = now.saturating_duration_since(kept.at);
        if age > max_age {
            // Too old for this caller; once older than anyone may ask for, it is of no use to anyone.
            if age > Duration::from_millis(MAX_AGE_MS) {
                self.kept.remove(key);
            }
            return None;
        }
        Some(Hit { status: kept.status, body: kept.body.clone(), age_ms: age.as_millis() as u64 })
    }

    /// The account's count of writes so far: read it before asking the portal, and give it to [`PortalReads::put`].
    pub fn generation(&self, account: &str) -> u64 {
        self.writes.get(account).copied().unwrap_or(0)
    }

    /// Keep an answer for `key`, if its status and size allow it and no write reached the account since the read was
    /// asked (`generation`, from [`PortalReads::generation`] before asking).
    pub fn put(&mut self, key: ReadKey, generation: u64, status: u16, body: Value, body_bytes: usize) {
        if self.generation(&key.account) != generation {
            return;
        }
        self.put_at(key, status, body, body_bytes, Instant::now());
    }

    fn put_at(&mut self, key: ReadKey, status: u16, body: Value, body_bytes: usize, now: Instant) {
        if !keepable(status) || body_bytes > MAX_BODY_BYTES {
            self.kept.remove(&key);
            return;
        }
        if self.kept.len() >= MAX_ENTRIES && !self.kept.contains_key(&key) {
            let limit = Duration::from_millis(MAX_AGE_MS);
            self.kept.retain(|_, k| now.saturating_duration_since(k.at) <= limit);
            while self.kept.len() >= MAX_ENTRIES {
                let Some(oldest) = self.kept.iter().min_by_key(|(_, k)| k.at).map(|(k, _)| k.clone()) else { break };
                self.kept.remove(&oldest);
            }
        }
        self.kept.insert(key, Kept { at: now, status, body });
    }

    /// Drop every answer kept for an account: a write went to its portal, or it was disconnected.
    pub fn forget_account(&mut self, account: &str) {
        self.kept.retain(|k, _| k.account != account);
        *self.writes.entry(account.to_string()).or_default() += 1;
    }

    /// How many answers are kept (for tests and diagnostics).
    pub fn len(&self) -> usize {
        self.kept.len()
    }

    pub fn is_empty(&self) -> bool {
        self.kept.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn key(app: &str, account: &str, workspace: &str, target: &str) -> ReadKey {
        ReadKey {
            app: app.into(),
            account: account.into(),
            session: session_of("tok"),
            org: Some("org_1".into()),
            workspace: workspace.into(),
            project: None,
            target: target.into(),
        }
    }

    #[test]
    fn an_answer_is_given_again_only_to_the_same_question_within_its_age() {
        let mut r = PortalReads::default();
        let t0 = Instant::now();
        let k = key("dev.mini.portal", "acct_1", "acct_1/ws_1", "orgs/org_1/knowledge/tree?path=");
        r.put_at(k.clone(), 200, json!({"items": []}), 12, t0);
        let hit = r.get_at(&k, 20_000, t0 + Duration::from_secs(5)).unwrap();
        assert_eq!((hit.status, hit.body, hit.age_ms), (200, json!({"items": []}), 5_000));
        assert!(r.get_at(&k, 2_000, t0 + Duration::from_secs(5)).is_none(), "the caller asked for fresher");
        assert!(r.get_at(&k, 600_000, t0 + Duration::from_secs(61)).is_none(), "never older than a minute, whatever is asked");
        assert!(r.is_empty(), "an answer past a minute is dropped");
    }

    #[test]
    fn one_app_account_session_or_context_never_meets_anothers_answers() {
        let mut r = PortalReads::default();
        let t0 = Instant::now();
        let k = key("dev.mini.portal", "acct_1", "acct_1/ws_1", "orgs/org_1/knowledge/tree?path=");
        r.put_at(k.clone(), 200, json!(1), 1, t0);
        let later = t0 + Duration::from_secs(1);
        assert!(r.get_at(&ReadKey { app: "dev.mini.notes".into(), ..k.clone() }, 60_000, later).is_none(), "another app");
        assert!(r.get_at(&ReadKey { account: "acct_2".into(), ..k.clone() }, 60_000, later).is_none(), "another account");
        assert!(r.get_at(&ReadKey { session: session_of("new sign-in"), ..k.clone() }, 60_000, later).is_none(), "another session");
        assert!(r.get_at(&ReadKey { workspace: "acct_1/ws_2".into(), ..k.clone() }, 60_000, later).is_none(), "another workspace");
        assert!(r.get_at(&ReadKey { project: Some("prj_1".into()), ..k.clone() }, 60_000, later).is_none(), "another project");
        assert!(r.get_at(&ReadKey { org: Some("org_2".into()), ..k.clone() }, 60_000, later).is_none(), "another organisation");
        assert!(r.get_at(&ReadKey { target: "orgs/org_1/knowledge/tree?path=a".into(), ..k.clone() }, 60_000, later).is_none(), "another path");
        assert!(r.get_at(&k, 60_000, later).is_some());
    }

    #[test]
    fn only_answers_worth_keeping_are_kept() {
        let mut r = PortalReads::default();
        let t0 = Instant::now();
        for (status, kept) in [(200, true), (204, true), (403, true), (404, true), (405, true), (401, false), (429, false), (500, false), (503, false)] {
            let k = key("a", "acct_1", "w", &format!("s{status}"));
            r.put_at(k.clone(), status, json!(null), 1, t0);
            assert_eq!(r.get_at(&k, 60_000, t0).is_some(), kept, "{status}");
        }
        let big = key("a", "acct_1", "w", "big");
        r.put_at(big.clone(), 200, json!("x"), MAX_BODY_BYTES + 1, t0);
        assert!(r.get_at(&big, 60_000, t0).is_none(), "a body over the cap");
        // a failure after a success leaves nothing stale behind it
        let k = key("a", "acct_1", "w", "then-failed");
        r.put_at(k.clone(), 200, json!(1), 1, t0);
        r.put_at(k.clone(), 500, json!(null), 1, t0);
        assert!(r.get_at(&k, 60_000, t0).is_none());
    }

    #[test]
    fn a_write_or_a_disconnect_drops_the_accounts_answers_only() {
        let mut r = PortalReads::default();
        let t0 = Instant::now();
        r.put_at(key("a", "acct_1", "w", "x"), 200, json!(1), 1, t0);
        r.put_at(key("b", "acct_1", "w", "y"), 200, json!(1), 1, t0);
        r.put_at(key("a", "acct_2", "w", "x"), 200, json!(1), 1, t0);
        r.forget_account("acct_1");
        assert_eq!(r.len(), 1);
        assert!(r.get_at(&key("a", "acct_2", "w", "x"), 60_000, t0).is_some());
    }

    #[test]
    fn a_read_a_write_overtook_is_not_kept() {
        let mut r = PortalReads::default();
        let k = key("a", "acct_1", "w", "x");
        let asked = r.generation("acct_1");
        r.forget_account("acct_1"); // a write went out while the read was on its way
        r.put(k.clone(), asked, 200, json!("before the write"), 1);
        assert!(r.is_empty());
        let asked = r.generation("acct_1");
        r.forget_account("acct_2"); // another account's write does not matter
        r.put(k.clone(), asked, 200, json!("fresh"), 1);
        assert_eq!(r.get(&k, 60_000).map(|h| h.body), Some(json!("fresh")));
    }

    #[test]
    fn it_never_holds_more_than_its_cap_and_drops_the_oldest_first() {
        let mut r = PortalReads::default();
        let t0 = Instant::now();
        for i in 0..MAX_ENTRIES + 10 {
            r.put_at(key("a", "acct_1", "w", &format!("p{i}")), 200, json!(i), 1, t0 + Duration::from_millis(i as u64));
        }
        assert_eq!(r.len(), MAX_ENTRIES);
        let now = t0 + Duration::from_millis((MAX_ENTRIES + 10) as u64);
        assert!(r.get_at(&key("a", "acct_1", "w", "p0"), 60_000, now).is_none(), "the oldest went");
        assert!(r.get_at(&key("a", "acct_1", "w", &format!("p{}", MAX_ENTRIES + 9)), 60_000, now).is_some(), "the newest stayed");
    }
}
