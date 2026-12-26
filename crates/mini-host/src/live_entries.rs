//! The live entries that are up now (CONTRACT § 3.11 "What is up now"). The shell's registry lives in its page, so a reload, a second
//! window or a window that was restarted starts empty and would drop every later `update` of a countdown that is still running. The
//! host therefore remembers what is up ([`mini_caps::notify_live`]) and gives it to a shell that starts or comes back.
//!
//! Fed from [`HostState::emit`](crate::state::HostState::emit), the one door every `island.activity` event goes through (an app's
//! `notify/activity`, already validated, and the host's own alerts). Like the events it carries no workspace: an entry stays up over
//! a switch. In memory only, and an app that is stopped, switched off or removed takes its own with it.
//!
//! HTTP (the shell only: an entry's buttons carry the action and input that run as the person): `GET /api/v1/island/activities`.

use crate::auth::Caller;
use crate::error::ApiResult;
use crate::state::S;
use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use mini_caps::notify::ACTIVITY_VERSION;
use mini_caps::notify_live::LiveEntries;
use mini_contract::{now_ms, Event};
use serde_json::{json, Value};
use std::sync::{Mutex, MutexGuard};

pub struct Hub {
    /// When this host began to keep the list. A shell that comes back to another host process must not take what is missing here
    /// for ended: the new process has not heard of it.
    since: i64,
    live: Mutex<LiveEntries>,
}

impl Default for Hub {
    fn default() -> Self {
        Self { since: now_ms(), live: Mutex::default() }
    }
}

impl Hub {
    fn lock(&self) -> MutexGuard<'_, LiveEntries> {
        self.live.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn hear(&self, event: &Event) {
        match event.kind.as_str() {
            "island.activity" => self.lock().hear(&event.payload, event.at),
            "apps.changed" if matches!(event.payload.get("change").and_then(Value::as_str), Some("stopped" | "disabled" | "uninstalled")) => {
                if let Some(app) = event.payload.get("appId").and_then(Value::as_str) {
                    self.lock().drop_app(app);
                }
            }
            _ => {}
        }
    }

    pub fn is_up(&self, app: &str, id: &str) -> bool {
        self.lock().is_up(app, id, now_ms())
    }

    pub fn now(&self, now: i64) -> Value {
        json!({ "v": ACTIVITY_VERSION, "since": self.since, "activities": self.lock().list(now) })
    }
}

async fn http_now(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    Ok(Json(s.live_entries.now(now_ms())))
}

pub fn router(state: S) -> Router {
    Router::new().route("/api/v1/island/activities", get(http_now)).with_state(state)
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
