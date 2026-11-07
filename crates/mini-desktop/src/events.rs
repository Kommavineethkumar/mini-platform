//! `webview.event` events (CONTRACT § 3.1, § 7).

use mini_contract::{Event, HostEnv};
use serde_json::{json, Map, Value};
use std::sync::{Arc, OnceLock};

/// Where webview events go. The real sink forwards to the host's event stream; tests collect them.
pub trait EventSink: Send + Sync {
    fn emit(&self, event: Event);
}

/// Build `{type:"webview.event", appId, id, event, ...fields}`, delivered only to the owning app
/// (and the shell). `fields` must be an object (or null).
pub fn webview_event(app_id: &str, id: &str, kind: &str, fields: Value) -> Event {
    let mut payload = Map::new();
    payload.insert("id".into(), json!(id));
    payload.insert("event".into(), json!(kind));
    if let Value::Object(extra) = fields {
        for (k, v) in extra {
            // never let a field overwrite the routing keys
            if k != "id" && k != "event" && k != "appId" && k != "type" {
                payload.insert(k, v);
            }
        }
    }
    Event::new("webview.event", Value::Object(payload)).for_app(app_id)
}

/// Forwards to the host once it is running (the host is created after the capability).
#[derive(Default)]
pub struct HostSink {
    env: OnceLock<Arc<dyn HostEnv>>,
}

impl HostSink {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }
    pub fn attach(&self, env: Arc<dyn HostEnv>) {
        let _ = self.env.set(env);
    }
}

impl EventSink for HostSink {
    fn emit(&self, event: Event) {
        if let Some(env) = self.env.get() {
            env.emit(event);
        }
    }
}

/// Convenience used by the main-thread code.
#[derive(Clone)]
pub struct Emitter {
    pub sink: Arc<dyn EventSink>,
    pub app_id: String,
    pub id: String,
}

impl Emitter {
    pub fn emit(&self, kind: &str, fields: Value) {
        self.sink.emit(webview_event(&self.app_id, &self.id, kind, fields));
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    pub struct Collect(pub Mutex<Vec<Event>>);
    impl EventSink for Collect {
        fn emit(&self, event: Event) {
            self.0.lock().unwrap().push(event);
        }
    }

    #[test]
    fn event_shape_matches_the_contract() {
        let e = webview_event("dev.mini.browser", "wv_1", "navigated", json!({"url": "https://example.com/"}));
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["type"], "webview.event");
        assert_eq!(v["appId"], "dev.mini.browser");
        assert_eq!(v["id"], "wv_1");
        assert_eq!(v["event"], "navigated");
        assert_eq!(v["url"], "https://example.com/");
        assert!(v["at"].as_i64().unwrap() > 0);
        // appId must appear exactly once in the wire text
        let text = serde_json::to_string(&e).unwrap();
        assert_eq!(text.matches("\"appId\"").count(), 1, "{text}");
    }

    #[test]
    fn fields_cannot_overwrite_routing_keys() {
        let e = webview_event("a", "wv_1", "title", json!({"id": "other", "event": "closed", "appId": "evil", "type": "x", "title": "T"}));
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["id"], "wv_1");
        assert_eq!(v["event"], "title");
        assert_eq!(v["appId"], "a");
        assert_eq!(v["type"], "webview.event");
        assert_eq!(v["title"], "T");
    }

    #[test]
    fn sink_drops_events_before_the_host_is_attached() {
        let s = HostSink::new();
        s.emit(webview_event("a", "wv_1", "loaded", Value::Null)); // must not panic
    }
}
