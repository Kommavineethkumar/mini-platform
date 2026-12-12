//! Host housekeeping: pending approval requests expire on time, and about every ten minutes portals refresh,
//! expired tokens are purged and Labs Stain's origin index forgets in the database what is past a day.
//!
//! Event-driven: one task sleeps until the earliest pending request expires or the next refresh is due, and is woken
//! early only when a request is created (its deadline may be the new earliest). With nothing pending it wakes once per
//! refresh period, nothing in between.

use crate::{portal, state::S};
use mini_contract::{now_ms, Event, RequestStatus};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, watch};
use tokio::time::Instant;

/// How many pending requests are read to find the earliest expiry.
const PENDING_SCAN: usize = 1000;
/// When more requests are pending than [`PENDING_SCAN`] reads, the unread ones may expire first: check this often.
const OVERFLOW_RECHECK_MS: i64 = 5_000;

/// The refresh period: about ten minutes, spread over a 100 s window per host so a fleet does not refresh in step.
pub(crate) fn refresh_period() -> Duration {
    Duration::from_secs((110 + rand::random::<u64>() % 21) * 5)
}

/// When the earliest pending request expires (epoch ms), or `None` when nothing is pending.
pub(crate) fn next_request_expiry(state: &S) -> Option<i64> {
    let pending = state.store.request_list(Some(RequestStatus::Pending), PENDING_SCAN).ok()?;
    let earliest = pending.iter().map(|r| r.expires_at).min()?;
    if pending.len() >= PENDING_SCAN {
        return Some(earliest.min(now_ms() + OVERFLOW_RECHECK_MS));
    }
    Some(earliest)
}

/// Expire the pending requests due at `now` and announce each as decided. Returns the expired ids.
pub(crate) fn expire_due(state: &S, now: i64) -> Vec<String> {
    let ids = state.store.requests_expire(now).unwrap_or_default();
    for id in &ids {
        if let Ok(Some(r)) = state.store.request_get(id) {
            state.emit(Event::new("request.decided", json!({ "request": r })));
        }
        let _ = state.decided.send(id.clone());
    }
    ids
}

/// Why the task woke.
enum Wake {
    /// A deadline passed.
    Due,
    /// A request was created (or events were missed): recompute the deadline.
    Recompute,
    Stop,
}

/// Spawn the housekeeping task: an initial portal refresh, then the event-driven loop.
pub fn spawn(state: S, mut stop: watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut events = state.events.subscribe();
        portal::refresh_all(&state).await;
        let period = refresh_period();
        let mut next_refresh = Instant::now() + period;
        loop {
            let s2 = state.clone();
            let expiry = tokio::task::spawn_blocking(move || next_request_expiry(&s2)).await.ok().flatten();
            let deadline = match expiry {
                Some(at) => next_refresh.min(Instant::now() + Duration::from_millis((at - now_ms()).max(0) as u64)),
                None => next_refresh,
            };
            match wait(deadline, &mut events, &mut stop).await {
                Wake::Stop => break,
                Wake::Recompute => continue,
                Wake::Due => {}
            }
            if expiry.is_some_and(|at| at <= now_ms()) {
                let s2 = state.clone();
                let _ = tokio::task::spawn_blocking(move || expire_due(&s2, now_ms())).await;
            }
            if Instant::now() >= next_refresh {
                let s2 = state.clone();
                let _ = tokio::task::spawn_blocking(move || {
                    let _ = s2.store.tokens_delete_expired();
                    crate::stain_origins::sweep(&s2);
                })
                .await;
                portal::refresh_all(&state).await;
                next_refresh = Instant::now() + period;
            }
        }
    });
}

/// Sleep until `deadline`, a request is created, or stop. Other host events are skipped without touching the store.
async fn wait(deadline: Instant, events: &mut broadcast::Receiver<Arc<Event>>, stop: &mut watch::Receiver<bool>) -> Wake {
    let sleep = tokio::time::sleep_until(deadline);
    tokio::pin!(sleep);
    loop {
        tokio::select! {
            _ = &mut sleep => return Wake::Due,
            r = events.recv() => match r {
                Ok(ev) if ev.kind == "request.created" => return Wake::Recompute,
                Ok(_) => {}
                Err(broadcast::error::RecvError::Lagged(_)) => return Wake::Recompute,
                Err(broadcast::error::RecvError::Closed) => return Wake::Stop,
            },
            _ = stop.changed() => return Wake::Stop,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mini_contract::{Actor, RequestKind, Risk};

    fn host() -> (tempfile::TempDir, crate::Host) {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap();
        (dir, host)
    }

    fn pending(state: &S, ttl_ms: i64) -> String {
        let mut r = crate::dispatch::new_request(
            RequestKind::Action,
            &Actor::User,
            None,
            None,
            None,
            "Test".into(),
            json!({}),
            Risk::Low,
            None,
        );
        r.expires_at = now_ms() + ttl_ms;
        state.store.request_insert(&r).unwrap();
        r.id
    }

    #[test]
    fn the_refresh_period_is_about_ten_minutes_in_five_second_steps() {
        for _ in 0..50 {
            let p = refresh_period().as_secs();
            assert!((550..=650).contains(&p) && p.is_multiple_of(5), "{p}");
        }
    }

    #[test]
    fn the_next_wake_is_the_earliest_pending_expiry_and_none_when_idle() {
        let (_dir, host) = host();
        let s = &host.state;
        assert_eq!(next_request_expiry(s), None, "nothing pending: no request deadline");
        pending(s, 60_000);
        let soon = pending(s, 5_000);
        let at = next_request_expiry(s).unwrap();
        assert_eq!(at, s.store.request_get(&soon).unwrap().unwrap().expires_at, "the earliest one");
    }

    #[test]
    fn expiring_announces_each_request_as_decided() {
        let (_dir, host) = host();
        let s = &host.state;
        let mut events = s.events.subscribe();
        let mut decided = s.decided.subscribe();
        let id = pending(s, -1);
        let later = pending(s, 60_000);
        assert_eq!(expire_due(s, now_ms()), vec![id.clone()]);
        assert_eq!(s.store.request_get(&id).unwrap().unwrap().status, RequestStatus::Expired);
        assert_eq!(s.store.request_get(&later).unwrap().unwrap().status, RequestStatus::Pending);
        assert_eq!(decided.try_recv().unwrap(), id);
        let kinds: Vec<String> = std::iter::from_fn(|| events.try_recv().ok()).map(|e| e.kind.clone()).collect();
        assert!(kinds.contains(&"request.decided".to_string()), "{kinds:?}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_request_created_while_idle_expires_on_time_without_polling() {
        let (_dir, host) = host();
        let s = host.state.clone();
        let (_stop_tx, stop) = watch::channel(false);
        let mut decided = s.decided.subscribe();
        spawn(s.clone(), stop);
        tokio::time::sleep(Duration::from_millis(100)).await;
        let id = pending(&s, 300);
        // The task is asleep until its ~10 minute refresh: only the created event can make it notice the new deadline.
        s.emit(Event::new("request.created", json!({ "request": s.store.request_get(&id).unwrap() })));
        let got = tokio::time::timeout(Duration::from_secs(3), decided.recv()).await.expect("expired on time").unwrap();
        assert_eq!(got, id);
    }
}
