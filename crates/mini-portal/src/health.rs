//! What the portal has seen of its own live parts, for `GET /admin/health` (docs/PORTAL_API.md).
//!
//! The board is fed by the code paths themselves: every event stream reports that it opened, is alive, fell behind
//! or closed ([`crate::events::stream`]), and every model-provider call reports whether it worked
//! ([`crate::gateway_proxy`]). A part nothing has reported on has no reading, so it shows `unknown`, and a reading
//! past [`HEALTH_FRESH_MS`] shows `stale`; neither is ever shown as healthy. Readings carry counts and times only:
//! no org, person, prompt, key or provider address.

use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::Mutex;

/// A live observation older than this reads `stale`, never `healthy`.
pub const HEALTH_FRESH_MS: i64 = 5 * 60_000;
/// The backup policy when the operator has not set one: a backup no older than a day.
pub const BACKUP_MAX_AGE_MS: i64 = 24 * 3_600_000;
/// Provider outcomes older than this no longer count toward "N of the last M".
const PROVIDER_WINDOW_MS: i64 = 15 * 60_000;
const PROVIDER_KEEP: usize = 10;

/// What an observer saw.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Signal {
    Healthy,
    Degraded,
    /// Not currently observed: nothing is wrong that we can see, but nothing is being seen either.
    Stale,
    Down,
}

impl Signal {
    pub fn as_str(self) -> &'static str {
        match self {
            Signal::Healthy => "healthy",
            Signal::Degraded => "degraded",
            Signal::Stale => "stale",
            Signal::Down => "down",
        }
    }
}

/// One reading: what was seen, when, and what to tell the operator.
#[derive(Clone, Debug)]
pub struct Seen {
    pub signal: Signal,
    pub observed_at: i64,
    pub detail: String,
}

#[repr(align(64))]
#[derive(Default)]
struct CachePadded<T>(T);

#[derive(Default)]
struct EventsLive {
    open: CachePadded<AtomicUsize>,
    ever: CachePadded<AtomicBool>,
    last_activity: CachePadded<AtomicI64>,
    last_closed: CachePadded<AtomicI64>,
    last_lag: CachePadded<AtomicI64>,
}

#[derive(Default)]
struct BoardState {
    /// (when, did the provider answer usefully), newest last.
    provider: VecDeque<(i64, bool)>,
    /// (when the last backup was taken, when someone recorded it)
    backup: Option<(i64, i64)>,
    backup_max_age_ms: Option<i64>,
}

#[derive(Default)]
pub struct HealthBoard {
    events: EventsLive,
    inner: Mutex<BoardState>,
}

impl HealthBoard {
    fn with<R>(&self, f: impl FnOnce(&mut BoardState) -> R) -> R {
        let mut g = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        f(&mut g)
    }

    // ---- collaboration events: cache-line-isolated lock-free atomics so 1M+ concurrent SSE streams never false-share

    pub fn stream_opened(&self, at: i64) {
        self.events.open.0.fetch_add(1, Ordering::Relaxed);
        if !self.events.ever.0.load(Ordering::Relaxed) {
            self.events.ever.0.store(true, Ordering::Release);
        }
        let prev = self.events.last_activity.0.load(Ordering::Relaxed);
        if at > prev {
            self.events.last_activity.0.fetch_max(at, Ordering::Relaxed);
        }
    }

    /// A stream sent a heartbeat or delivered an event.
    pub fn stream_alive(&self, at: i64) {
        let prev = self.events.last_activity.0.load(Ordering::Relaxed);
        if at > prev {
            self.events.last_activity.0.fetch_max(at, Ordering::Relaxed);
        }
    }

    /// A stream fell behind the hub and had to be caught up from the replay buffer.
    pub fn stream_lagged(&self, at: i64) {
        let prev = self.events.last_lag.0.load(Ordering::Relaxed);
        if at > prev {
            self.events.last_lag.0.fetch_max(at, Ordering::Relaxed);
        }
    }

    pub fn stream_closed(&self, at: i64) {
        let _ = self
            .events
            .open
            .0
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |n| Some(n.saturating_sub(1)));
        let prev = self.events.last_closed.0.load(Ordering::Relaxed);
        if at > prev {
            self.events.last_closed.0.fetch_max(at, Ordering::Relaxed);
        }
    }

    /// `None` until a stream has ever opened. With no stream open the answer is `Stale`, never `Down`: a client leaving and a
    /// stream failing both just drop the stream, so a missing subscriber is not evidence that delivery is broken. `Down` is
    /// reserved for the hub being shut down (the caller checks that). Telling the two apart would need the stream to record
    /// *why* it ended (an error path in `events.rs` versus the client closing).
    pub fn events_seen(&self, now: i64) -> Option<Seen> {
        if !self.events.ever.0.load(Ordering::Acquire) {
            return None;
        }
        let open = self.events.open.0.load(Ordering::Relaxed);
        let last_activity = self.events.last_activity.0.load(Ordering::Relaxed);
        let last_closed = self.events.last_closed.0.load(Ordering::Relaxed);
        let last_lag = self.events.last_lag.0.load(Ordering::Relaxed);
        Some(if open == 0 {
            Seen { signal: Signal::Stale, observed_at: last_closed, detail: "No client is subscribed to collaboration events, so delivery is not currently observed (the last stream closed). Normal when nobody is online; a client leaving cannot be told apart from a stream failing.".into() }
        } else if last_lag > 0 && now - last_lag <= HEALTH_FRESH_MS {
            Seen { signal: Signal::Degraded, observed_at: last_activity, detail: format!("{open} stream(s) open; one fell behind and had to resync.") }
        } else {
            Seen { signal: Signal::Healthy, observed_at: last_activity, detail: format!("{open} stream(s) open and delivering.") }
        })
    }

    // ---- model provider: reported by every gateway call

    /// A provider call ended: `ok` when it answered (or the caller's own request was at fault), not when the provider
    /// failed, timed out, was unreachable or refused the org's key.
    pub fn provider_result(&self, ok: bool, at: i64) {
        self.with(|b| {
            b.provider.push_back((at, ok));
            while b.provider.len() > PROVIDER_KEEP || b.provider.front().is_some_and(|f| at - f.0 > PROVIDER_WINDOW_MS) {
                b.provider.pop_front();
            }
        });
    }

    /// `None` until a provider call has been made.
    pub fn provider_seen(&self) -> Option<Seen> {
        self.with(|b| {
            let last = b.provider.back()?.0;
            let total = b.provider.len();
            let failed = b.provider.iter().filter(|o| !o.1).count();
            let trailing = b.provider.iter().rev().take_while(|o| !o.1).count();
            let (signal, detail) = if failed == 0 {
                (Signal::Healthy, format!("The last {total} provider request(s) succeeded."))
            } else if trailing >= 3 {
                (Signal::Down, format!("The last {trailing} provider requests in a row failed."))
            } else {
                (Signal::Degraded, format!("{failed} of the last {total} provider requests failed."))
            };
            Some(Seen { signal, observed_at: last, detail })
        })
    }

    // ---- backup

    /// The last backup: when it was taken and when it was recorded.
    pub fn record_backup(&self, taken_at: i64, observed_at: i64) {
        self.with(|b| b.backup = Some((taken_at, observed_at)));
    }

    /// The operator's backup policy: the oldest a backup may be.
    pub fn set_backup_max_age_ms(&self, ms: i64) {
        self.with(|b| b.backup_max_age_ms = Some(ms.max(1)));
    }

    pub fn backup(&self) -> (Option<(i64, i64)>, i64) {
        self.with(|b| (b.backup, b.backup_max_age_ms.unwrap_or(BACKUP_MAX_AGE_MS)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn events_read_unknown_then_stale_without_streams_then_healthy_while_open() {
        let b = HealthBoard::default();
        assert!(b.events_seen(10).is_none());
        b.stream_opened(100);
        assert_eq!(b.events_seen(110).unwrap().signal, Signal::Healthy);
        b.stream_alive(150);
        assert_eq!(b.events_seen(160).unwrap().observed_at, 150);
        b.stream_lagged(160);
        assert_eq!(b.events_seen(170).unwrap().signal, Signal::Degraded);
        assert_eq!(b.events_seen(160 + HEALTH_FRESH_MS + 1).unwrap().signal, Signal::Healthy);
        b.stream_closed(200);
        let s = b.events_seen(210).unwrap();
        assert_eq!((s.signal, s.observed_at), (Signal::Stale, 200));
    }

    #[test]
    fn provider_reads_by_recent_failures() {
        let b = HealthBoard::default();
        assert!(b.provider_seen().is_none());
        b.provider_result(true, 1);
        assert_eq!(b.provider_seen().unwrap().signal, Signal::Healthy);
        b.provider_result(false, 2);
        assert_eq!(b.provider_seen().unwrap().signal, Signal::Degraded);
        b.provider_result(false, 3);
        b.provider_result(false, 4);
        assert_eq!(b.provider_seen().unwrap().signal, Signal::Down);
        b.provider_result(true, 5);
        assert_eq!(b.provider_seen().unwrap().signal, Signal::Degraded);
        // old failures age out of the window
        b.provider_result(true, 5 + PROVIDER_WINDOW_MS + 1);
        assert_eq!(b.provider_seen().unwrap().signal, Signal::Healthy);
    }
}
