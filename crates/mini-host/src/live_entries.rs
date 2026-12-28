//! The live entries that are up now (CONTRACT § 3.11 "What is up now"). The shell's registry lives in its page, so a reload, a second
//! window or a window that was restarted starts empty and would drop every later `update` of a countdown that is still running. The
//! host therefore remembers what is up ([`mini_caps::notify_live`]) and gives it to a shell that starts or comes back.
//!
//! Fed from [`HostState::emit`](crate::state::HostState::emit), the one door every `island.activity` event goes through (an app's
//! `notify/activity`, already validated, and the host's own alerts). Like the events it carries no workspace: an entry stays up over
//! a switch, and an app that is stopped, switched off or removed takes its own with it.
//!
//! A copy is kept in the store (`core:live`, never an app's to read), written a moment after a change and when the host stops, so
//! what still holds comes back with Mini, and with it what ended lately.
//!
//! HTTP (the shell only: an entry's buttons carry the action and input that run as the person): `GET /api/v1/island/activities`,
//! and `DELETE /api/v1/island/activities/ended` to clear what ended lately.

use crate::auth::Caller;
use crate::error::ApiResult;
use crate::state::{HostState, S};
use axum::extract::State;
use axum::routing::{delete, get};
use axum::{Json, Router};
use mini_caps::notify::ACTIVITY_VERSION;
use mini_caps::notify_live::LiveEntries;
use mini_contract::{now_ms, Event};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;
use tokio::sync::{watch, Notify};

/// What ended lately was cleared, or the whole list with a removed account: read it again. Only the person's own windows hear it (ws.rs: it names no app).
const ENDED_EVENT: &str = "island.ended";
const NS: &str = "core:live";
const KEY: &str = "entries";
/// How long changes gather before they are written: a download says how far it is every second.
const SETTLE: Duration = Duration::from_secs(2);
/// How soon a store that could not be read (Mini is locked) is tried again.
const RETRY: Duration = Duration::from_secs(5);

pub struct Hub {
    /// When this host began to keep the list. A shell that comes back to another host process must not take what is missing here
    /// for ended: the new process has not heard of it.
    since: i64,
    live: Mutex<LiveEntries>,
    changed: Notify,
    /// What an earlier Mini kept has been taken in: before that, nothing is written over it.
    resumed: AtomicBool,
}

impl Default for Hub {
    fn default() -> Self {
        Self { since: now_ms(), live: Mutex::default(), changed: Notify::new(), resumed: AtomicBool::new(false) }
    }
}

impl Hub {
    fn lock(&self) -> MutexGuard<'_, LiveEntries> {
        self.live.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn hear(&self, event: &Event) {
        match event.kind.as_str() {
            "island.activity" => self.lock().hear(&event.payload, event.at),
            "apps.changed" => {
                let Some(app) = event.payload.get("appId").and_then(Value::as_str) else { return };
                match event.payload.get("change").and_then(Value::as_str) {
                    Some("stopped" | "disabled") => self.lock().drop_app(app),
                    Some("uninstalled") => self.lock().forget_app(app),
                    _ => return,
                }
            }
            _ => return,
        }
        self.changed.notify_one();
    }

    /// Take in what the store has, once. False when it cannot be read yet.
    fn resume(&self, state: &S) -> bool {
        if self.resumed.load(Ordering::Acquire) {
            return true;
        }
        let saved = match state.store.kv_get(NS, KEY) {
            Ok(saved) => saved,
            Err(_) => return false,
        };
        if let Some(saved) = saved {
            self.lock().resume(&saved, now_ms());
        }
        self.resumed.store(true, Ordering::Release);
        true
    }

    fn save(&self, state: &HostState) {
        if !self.resumed.load(Ordering::Acquire) {
            return;
        }
        let now = self.lock().save(now_ms());
        if let Err(e) = state.store.kv_set(NS, KEY, &now) {
            tracing::warn!(error = %e.message, "the live entries could not be kept");
        }
    }

    /// An account was removed: the list starts empty, here and in the store. No entry says which account it is about, so all go. An
    /// app that is still at it hears that its entry is not up (`is_up`) and starts it again.
    pub fn forget_all(&self, state: &HostState) {
        self.resumed.store(true, Ordering::Release);
        *self.lock() = LiveEntries::default();
        self.save(state);
        self.changed.notify_one();
        state.emit(Event::new(ENDED_EVENT, json!({})));
    }

    pub fn is_up(&self, app: &str, id: &str) -> bool {
        self.lock().is_up(app, id, now_ms())
    }

    pub fn now(&self, now: i64) -> Value {
        let mut live = self.lock();
        json!({ "v": ACTIVITY_VERSION, "since": self.since, "activities": live.list(now), "ended": live.ended(now) })
    }
}

/// Bring back what an earlier Mini kept, then write what changes, until the host stops.
pub fn spawn(state: S, mut stop: watch::Receiver<bool>) {
    // Before anything is served, so the first window finds it all. A locked store is read once it opens.
    state.live_entries.resume(&state);
    tokio::spawn(async move {
        let hub = &state.live_entries;
        loop {
            let resumed = hub.resumed.load(Ordering::Acquire);
            tokio::select! {
                _ = hub.changed.notified(), if resumed => {
                    tokio::select! { _ = tokio::time::sleep(SETTLE) => {}, _ = stop.changed() => break }
                }
                _ = tokio::time::sleep(RETRY), if !resumed => {}
                _ = stop.changed() => break,
            }
            let s = state.clone();
            let _ = tokio::task::spawn_blocking(move || {
                s.live_entries.resume(&s);
                s.live_entries.save(&s);
            })
            .await;
        }
        let s = state.clone();
        let _ = tokio::task::spawn_blocking(move || s.live_entries.save(&s)).await;
    });
}

async fn http_now(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    Ok(Json(s.live_entries.now(now_ms())))
}

async fn http_clear_ended(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    s.live_entries.lock().clear_ended();
    s.live_entries.changed.notify_one();
    // The other windows of Mini show the same list.
    s.emit(Event::new(ENDED_EVENT, json!({})));
    Ok(Json(json!({ "ok": true })))
}

pub fn router(state: S) -> Router {
    Router::new().route("/api/v1/island/activities", get(http_now)).route("/api/v1/island/activities/ended", delete(http_clear_ended)).with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn start(app: &str, id: &str) -> Event {
        Event::new("island.activity", json!({ "v": 1, "appId": app, "op": "start", "id": id, "activity": { "id": id, "kind": "timer", "title": "Focus", "priority": "normal" } })).for_app(app)
    }

    #[test]
    fn an_app_that_stops_or_goes_takes_its_entries_and_no_other_change_does() {
        for (change, left) in [("stopped", 1), ("disabled", 1), ("uninstalled", 1), ("installed", 2), ("enabled", 2)] {
            let hub = Hub::default();
            let first = start("dev.a", "one");
            hub.hear(&first);
            hub.hear(&start("dev.b", "one"));
            hub.hear(&Event::new("apps.changed", json!({ "appId": "dev.a", "change": change })));
            let now = hub.now(now_ms());
            assert_eq!(now["activities"].as_array().unwrap().len(), left, "{change}: {now}");
            assert_eq!((hub.is_up("dev.a", "one"), hub.is_up("dev.b", "one"), hub.is_up("dev.b", "two")), (left == 2, true, false), "{change}");
            if left == 2 {
                assert_eq!(now["activities"][0]["at"], first.at, "the shell knows an entry by the time of its start event");
            }
        }
    }
}
