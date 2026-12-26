//! The event sockets' bus (ws.rs): each host event as the sockets send it, serialised once per audience and shared by
//! every socket, with high-rate keyed updates coalesced.
//!
//! [`HostState::emit`](super::HostState::emit) puts every event on `events` for host tasks, unchanged and at once, and on
//! this bus for the event sockets. Here a run of latest-wins updates for one key (a page's title, cursor, audible state or
//! one download's progress; an engine download's byte count) goes out at most once per [`WINDOW`]: the first at once, then
//! the newest at the end of the window, the ones between dropped. Any other event about the same page (for `engine.*`,
//! the same engine; for `engine.changed`, any engine) first sends what is held for it, so a socket never sees an update
//! arrive after the event that followed it. Events of other kinds pass straight through.

use crate::state::FxHashMap;
use axum::extract::ws::Utf8Bytes;
use mini_contract::Event;
use serde_json::{Map, Value};
use std::borrow::Cow;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};
use tokio::sync::broadcast;

/// The shortest gap between two sends of one key: one display frame.
pub(crate) const WINDOW: Duration = Duration::from_millis(16);
/// Slots kept before idle ones are pruned on the publishing path (a held one is never pruned).
const SLOTS_SOFT_CAP: usize = 256;

/// An event as the event sockets send it.
pub struct WireEvent {
    pub event: Arc<Event>,
    full: OnceLock<Option<Utf8Bytes>>,
    redacted: OnceLock<Option<Utf8Bytes>>,
}

impl WireEvent {
    pub fn new(event: Arc<Event>) -> Self {
        Self { event, full: OnceLock::new(), redacted: OnceLock::new() }
    }

    /// The text a socket sends: user callers get the event as emitted, others the shape [`redact`] leaves. Serialised the
    /// first time an audience asks, then shared (a reference-count bump) by every other socket of that audience.
    pub fn text(&self, user: bool) -> Option<Utf8Bytes> {
        if user || !redacts(&self.event.kind) {
            self.full.get_or_init(|| serialise(&self.event)).clone()
        } else {
            self.redacted.get_or_init(|| serialise(&redact(&self.event))).clone()
        }
    }
}

fn serialise(ev: &Event) -> Option<Utf8Bytes> {
    serde_json::to_string(ev).ok().map(Utf8Bytes::from)
}

/// Engine events every app sees, but only in outline: no paths, URLs or error detail of the host's.
fn redacts(kind: &str) -> bool {
    matches!(kind, "engine.changed" | "engine.progress")
}

fn redact(ev: &Event) -> Event {
    let keys: &[&str] = if ev.kind == "engine.changed" { &["from", "to"] } else { &["id", "phase", "received", "total"] };
    let mut payload = Map::new();
    for key in keys {
        if let Some(v) = ev.payload.get(*key) {
            payload.insert((*key).into(), v.clone());
        }
    }
    if ev.payload.get("error").is_some_and(|v| !v.is_null()) {
        payload.insert("error".into(), Value::from("Engine operation failed."));
    }
    Event { kind: ev.kind.clone(), at: ev.at, app_id: ev.app_id.clone(), payload }
}

/// What a coalescing key belongs to: the events that end a run of its updates are those of the same scope.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
enum Scope {
    Page { app: Option<String>, id: String },
    Engine(String),
    Collab { app: Option<String>, room: String },
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct Key {
    scope: Scope,
    what: Cow<'static, str>,
}

/// Which held updates an event must send ahead of itself.
#[derive(Debug, PartialEq)]
enum Ends {
    Scope(Scope),
    Engines,
}

impl Ends {
    fn covers(&self, scope: &Scope) -> bool {
        match self {
            Ends::Scope(s) => s == scope,
            Ends::Engines => matches!(scope, Scope::Engine(_)),
        }
    }
}

#[derive(Debug, PartialEq)]
enum Class {
    /// A latest-wins update: only the newest of a run needs to arrive.
    Latest(Key),
    /// Ordering-sensitive: goes at once, after what is held for its scope.
    Ends(Ends),
    /// Unrelated to any key: goes at once.
    Other,
}

fn classify(ev: &Event) -> Class {
    let field = |k: &str| ev.payload.get(k).and_then(Value::as_str);
    match ev.kind.as_str() {
        "engine.progress" => {
            let Some(id) = field("id") else { return Class::Ends(Ends::Engines) };
            let scope = Scope::Engine(id.to_owned());
            let failed = ev.payload.get("error").is_some_and(|v| !v.is_null());
            // Only the byte count of a running download repeats; a new phase, a failure or the end is a transition.
            if !failed && field("phase") == Some("downloading") {
                Class::Latest(Key { scope, what: Cow::Borrowed("progress") })
            } else {
                Class::Ends(Ends::Scope(scope))
            }
        }
        "engine.changed" => Class::Ends(Ends::Engines),
        "portal.collab.presence" => {
            let Some(room) = field("room").or_else(|| ev.payload.get("targetId").and_then(Value::as_str)) else {
                return Class::Other;
            };
            let data = ev.payload.get("data");
            let session = data.and_then(|d| d.get("session")).and_then(Value::as_str).unwrap_or("");
            if session.is_empty() {
                return Class::Other;
            }
            let scope = Scope::Collab { app: ev.app_id.clone(), room: room.to_owned() };
            let bye = data.and_then(|d| d.get("bye")).and_then(Value::as_bool) == Some(true);
            if bye {
                Class::Ends(Ends::Scope(scope))
            } else {
                Class::Latest(Key { scope, what: Cow::Owned(session.to_owned()) })
            }
        }
        "webview.event" => {
            let Some(id) = field("id") else { return Class::Other };
            let scope = Scope::Page { app: ev.app_id.clone(), id: id.to_owned() };
            match field("event") {
                Some("title") => Class::Latest(Key { scope, what: Cow::Borrowed("title") }),
                Some("cursor") => Class::Latest(Key { scope, what: Cow::Borrowed("cursor") }),
                Some("audible") => Class::Latest(Key { scope, what: Cow::Borrowed("audible") }),
                Some("sharing") => Class::Latest(Key { scope, what: Cow::Borrowed("sharing") }),
                Some("download") if field("state") == Some("progress") => match field("downloadId") {
                    Some(d) => Class::Latest(Key { scope, what: Cow::Owned(format!("download:{d}")) }),
                    None => Class::Ends(Ends::Scope(scope)),
                },
                _ => Class::Ends(Ends::Scope(scope)),
            }
        }
        _ => Class::Other,
    }
}

/// One key: when it last went out, and the newest update held back since (with its publish order).
struct Slot {
    sent: Instant,
    held: Option<(u64, Arc<Event>)>,
}

#[derive(Default)]
struct Slots {
    map: FxHashMap<Key, Slot>,
    seq: u64,
    /// A flush thread is running.
    worker: bool,
    /// The bus was dropped: nothing more is held.
    closed: bool,
}

impl Slots {
    /// Remove the slots `ends` covers, returning their held updates in publish order.
    fn take(&mut self, ends: &Ends) -> Vec<Arc<Event>> {
        let mut held = Vec::new();
        self.map.retain(|key, slot| {
            if !ends.covers(&key.scope) {
                return true;
            }
            held.extend(slot.held.take());
            false
        });
        in_order(held)
    }

    /// Take every held update whose window is over (all of them when `all`), and drop idle slots past theirs. Returns
    /// them in publish order, with when the next slot's window ends (`None`: no slot left).
    fn due(&mut self, now: Instant, window: Duration, all: bool) -> (Vec<Arc<Event>>, Option<Instant>) {
        let (mut due, mut next) = (Vec::new(), None::<Instant>);
        self.map.retain(|_, slot| {
            let at = slot.sent + window;
            match slot.held.take() {
                Some(h) if all || at <= now => {
                    due.push(h);
                    slot.sent = now;
                    let at = now + window;
                    next = Some(next.map_or(at, |n| n.min(at)));
                    true
                }
                // Held, or idle but still inside its window: kept until then.
                held => {
                    let keep = held.is_some() || at > now;
                    slot.held = held;
                    if keep {
                        next = Some(next.map_or(at, |n| n.min(at)));
                    }
                    keep
                }
            }
        });
        (in_order(due), next)
    }
}

fn in_order(mut held: Vec<(u64, Arc<Event>)>) -> Vec<Arc<Event>> {
    held.sort_unstable_by_key(|(seq, _)| *seq);
    held.into_iter().map(|(_, ev)| ev).collect()
}

/// Event kinds visible to app/agent sockets regardless of `event.app_id` (mirrors `ws::visible`).
#[inline]
fn is_app_shared_kind(kind: &str) -> bool {
    matches!(
        kind,
        "context.changed"
            | "engine.changed"
            | "engine.progress"
            | "memoryPressure"
            | "models.changed"
            | "request.created"
            | "request.decided"
    )
}

struct Shared {
    capacity: usize,
    tx: broadcast::Sender<Arc<WireEvent>>,
    /// Cross-app events visible to app/agent sockets (`is_app_shared_kind`).
    app_shared: broadcast::Sender<Arc<WireEvent>>,
    /// Per-app channels for `event.app_id == Some(app_id)` events, isolating app sockets from other apps' traffic.
    apps: std::sync::RwLock<FxHashMap<Box<str>, broadcast::Sender<Arc<WireEvent>>>>,
    /// Fast guard avoiding an `RwLock::read` + hash lookup when no per-app channels are registered.
    has_app_channels: AtomicBool,
    window: Duration,
    slots: Mutex<Slots>,
    wake: Condvar,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, Slots> {
        self.slots.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[inline]
    fn has_any_receivers(&self) -> bool {
        self.tx.receiver_count() > 0 || self.app_shared.receiver_count() > 0
    }

    fn send(&self, event: Arc<Event>) {
        let global_n = self.tx.receiver_count();
        let shared_kind = is_app_shared_kind(&event.kind);
        let shared_n = if shared_kind { self.app_shared.receiver_count() } else { 0 };
        let app_tx = if !shared_kind && self.has_app_channels.load(Ordering::Relaxed) {
            event.app_id.as_deref().and_then(|app_id| {
                self.apps
                    .read()
                    .ok()
                    .and_then(|m| m.get(app_id).filter(|tx| tx.receiver_count() > 0).cloned())
            })
        } else {
            None
        };
        if global_n == 0 && shared_n == 0 && app_tx.is_none() {
            return;
        }
        let wire = Arc::new(WireEvent::new(event));
        match (global_n > 0, shared_n > 0, app_tx) {
            (true, false, None) => {
                let _ = self.tx.send(wire);
            }
            (false, true, None) => {
                let _ = self.app_shared.send(wire);
            }
            (false, false, Some(tx)) => {
                let _ = tx.send(wire);
            }
            (g, s, a) => {
                if g {
                    let _ = self.tx.send(wire.clone());
                }
                if s {
                    let _ = self.app_shared.send(wire.clone());
                }
                if let Some(tx) = a {
                    let _ = tx.send(wire);
                }
            }
        }
    }
}

/// The event sockets' bus. See the module docs.
pub struct WireBus {
    shared: Arc<Shared>,
}

impl Default for WireBus {
    fn default() -> Self {
        Self::new(1024, WINDOW)
    }
}

impl WireBus {
    pub fn new(capacity: usize, window: Duration) -> Self {
        let (tx, _) = broadcast::channel(capacity);
        let (app_shared, _) = broadcast::channel(capacity);
        Self {
            shared: Arc::new(Shared {
                capacity,
                tx,
                app_shared,
                apps: std::sync::RwLock::new(FxHashMap::default()),
                has_app_channels: AtomicBool::new(false),
                window,
                slots: Mutex::default(),
                wake: Condvar::new(),
            }),
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Arc<WireEvent>> {
        self.shared.tx.subscribe()
    }

    /// Subscribe an app/agent socket to its own per-app channel plus the cross-app shared channel,
    /// eliminating cross-app wakeups under high connection and event fan-out.
    pub fn subscribe_app(&self, app_id: &str) -> (broadcast::Receiver<Arc<WireEvent>>, broadcast::Receiver<Arc<WireEvent>>) {
        let shared_rx = self.shared.app_shared.subscribe();
        if self.shared.has_app_channels.load(Ordering::Relaxed) {
            if let Ok(map) = self.shared.apps.read() {
                if let Some(tx) = map.get(app_id) {
                    return (tx.subscribe(), shared_rx);
                }
            }
        }
        let mut map = self.shared.apps.write().unwrap_or_else(PoisonError::into_inner);
        // Prune idle app channels when map grows so unused apps keep zero memory.
        if map.len() >= 64 {
            map.retain(|_, tx| tx.receiver_count() > 0);
        }
        let tx = map
            .entry(app_id.into())
            .or_insert_with(|| broadcast::channel(self.shared.capacity).0);
        self.shared.has_app_channels.store(true, Ordering::Release);
        (tx.subscribe(), shared_rx)
    }

    #[inline]
    pub fn has_receivers(&self) -> bool {
        self.shared.has_any_receivers()
    }

    /// Put `event` on the bus, at once or (a latest-wins update inside its key's window) held for the flush thread.
    pub fn publish(&self, event: Arc<Event>) {
        let shared = &self.shared;
        // Nobody listening: nothing to hold back or serialise.
        if !shared.has_any_receivers() {
            return;
        }
        let key = match classify(&event) {
            Class::Other => return shared.send(event),
            Class::Ends(ends) => {
                // Sent under the lock, so a flush of the same scope cannot overtake the event.
                let mut slots = shared.lock();
                for held in slots.take(&ends) {
                    shared.send(held);
                }
                return shared.send(event);
            }
            Class::Latest(key) => key,
        };
        let (now, window) = (Instant::now(), shared.window);
        let mut slots = shared.lock();
        if slots.closed {
            return shared.send(event);
        }
        if slots.map.len() >= SLOTS_SOFT_CAP {
            slots.map.retain(|_, s| s.held.is_some() || s.sent + window > now);
        }
        slots.seq += 1;
        let seq = slots.seq;
        match slots.map.get_mut(&key) {
            Some(slot) if slot.held.is_some() || slot.sent + window > now => slot.held = Some((seq, event)),
            _ => {
                slots.map.insert(key, Slot { sent: now, held: None });
                return shared.send(event);
            }
        }
        if slots.worker {
            shared.wake.notify_one();
            return;
        }
        let worker = shared.clone();
        match std::thread::Builder::new().name("mini-events-coalesce".into()).spawn(move || flush_loop(&worker)) {
            Ok(_) => slots.worker = true,
            // No thread: hold nothing back.
            Err(e) => {
                tracing::warn!(error = %e, "could not start the event coalescer; sending updates uncoalesced");
                let (held, _) = slots.due(now, window, true);
                for ev in held {
                    shared.send(ev);
                }
            }
        }
    }
}

impl Drop for WireBus {
    fn drop(&mut self) {
        self.shared.lock().closed = true;
        self.shared.wake.notify_all();
    }
}

/// Sends each held update when its window ends; stays briefly parked across bursts so rapid updates reuse one OS
/// thread, then exits once idle (or, after sending all that is held, when the bus is dropped).
fn flush_loop(shared: &Shared) {
    let idle_grace = (shared.window * 16).min(Duration::from_millis(500));
    let mut slots = shared.lock();
    let mut idle_since: Option<Instant> = None;
    loop {
        let now = Instant::now();
        let closed = slots.closed;
        let (due, next) = slots.due(now, shared.window, closed);
        for ev in due {
            shared.send(ev);
        }
        if closed {
            slots.worker = false;
            return;
        }
        let wait = match next {
            Some(at) => {
                idle_since = None;
                at.saturating_duration_since(Instant::now())
            }
            None => {
                let start = *idle_since.get_or_insert(now);
                let elapsed = now.saturating_duration_since(start);
                if elapsed >= idle_grace {
                    slots.worker = false;
                    return;
                }
                idle_grace - elapsed
            }
        };
        slots = shared.wake.wait_timeout(slots, wait).unwrap_or_else(PoisonError::into_inner).0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::sync::broadcast::error::TryRecvError;

    fn page(app: &str, id: &str, what: &str, fields: Value) -> Arc<Event> {
        let mut ev = Event::new("webview.event", fields).for_app(app);
        ev.payload.insert("id".into(), json!(id));
        ev.payload.insert("event".into(), json!(what));
        Arc::new(ev)
    }

    fn title(id: &str, t: &str) -> Arc<Event> {
        page("browser", id, "title", json!({ "title": t }))
    }

    fn progress(id: &str, phase: &str, received: u64) -> Arc<Event> {
        Arc::new(Event::new("engine.progress", json!({ "id": id, "phase": phase, "received": received, "total": 100, "error": null })))
    }

    /// What is on the bus now, as `(kind, event, title-or-phase-or-received)`.
    fn now(rx: &mut broadcast::Receiver<Arc<WireEvent>>) -> Vec<String> {
        let mut got = Vec::new();
        loop {
            match rx.try_recv() {
                Ok(w) => {
                    let p = &w.event.payload;
                    let detail = ["title", "phase", "received", "state"]
                        .iter()
                        .filter_map(|k| p.get(*k).map(|v| v.to_string().trim_matches('"').to_owned()))
                        .collect::<Vec<_>>()
                        .join(",");
                    let what = p.get("event").and_then(Value::as_str).unwrap_or("");
                    got.push(format!("{}:{}:{}:{}", w.event.kind, p.get("id").and_then(Value::as_str).unwrap_or(""), what, detail));
                }
                Err(TryRecvError::Empty) | Err(TryRecvError::Closed) => return got,
                Err(TryRecvError::Lagged(_)) => continue,
            }
        }
    }

    /// Long enough that a test's own publishing never spans it, so what is held is decided by the test alone.
    const TEST_WINDOW: Duration = Duration::from_millis(150);

    fn bus() -> WireBus {
        WireBus::new(1024, TEST_WINDOW)
    }

    fn after_window() {
        std::thread::sleep(TEST_WINDOW * 3);
    }

    #[test]
    fn a_burst_sends_the_first_at_once_and_the_newest_after_the_window() {
        let bus = bus();
        let mut rx = bus.subscribe();
        for t in ["a", "b", "c", "d"] {
            bus.publish(title("p1", t));
        }
        assert_eq!(now(&mut rx), ["webview.event:p1:title:a"], "the first goes at once, the rest are held");
        after_window();
        assert_eq!(now(&mut rx), ["webview.event:p1:title:d"], "only the newest of the run follows");
        after_window();
        bus.publish(title("p1", "e"));
        assert_eq!(now(&mut rx), ["webview.event:p1:title:e"], "after a quiet window the next goes at once again");
    }

    #[test]
    fn an_ending_event_sends_what_is_held_for_its_page_first() {
        let bus = bus();
        let mut rx = bus.subscribe();
        bus.publish(title("p1", "a"));
        bus.publish(title("p1", "b"));
        bus.publish(page("browser", "p1", "cursor", json!({ "cursor": "pointer" })));
        bus.publish(page("browser", "p1", "cursor", json!({ "cursor": "text" })));
        bus.publish(title("p1", "c"));
        bus.publish(page("browser", "p1", "loaded", json!({ "title": "final" })));
        // At once, no wait: each key's first, then the held cursor and title in the order of their newest updates, then
        // `loaded`.
        assert_eq!(
            now(&mut rx),
            [
                "webview.event:p1:title:a",
                "webview.event:p1:cursor:",
                "webview.event:p1:cursor:",
                "webview.event:p1:title:c",
                "webview.event:p1:loaded:final",
            ]
        );
        after_window();
        assert_eq!(now(&mut rx), Vec::<String>::new(), "nothing held was sent twice");
        bus.publish(title("p1", "next"));
        assert_eq!(now(&mut rx), ["webview.event:p1:title:next"], "the run restarted with the ending event");
    }

    #[test]
    fn another_pages_events_neither_flush_nor_lose_what_is_held() {
        let bus = bus();
        let mut rx = bus.subscribe();
        bus.publish(title("p1", "a"));
        bus.publish(title("p1", "b"));
        bus.publish(page("browser", "p2", "closed", json!({})));
        bus.publish(page("other.app", "p1", "loaded", json!({})));
        bus.publish(Arc::new(Event::new("apps.changed", json!({}))));
        let got = now(&mut rx);
        assert_eq!(got.len(), 4, "{got:?}");
        assert!(!got.iter().any(|g| g.ends_with("title:b")), "{got:?}");
        after_window();
        assert_eq!(now(&mut rx), ["webview.event:p1:title:b"]);
    }

    #[test]
    fn engine_progress_coalesces_while_downloading_and_its_end_goes_in_order() {
        let bus = bus();
        let mut rx = bus.subscribe();
        for n in [1, 2, 3] {
            bus.publish(progress("pack", "downloading", n));
        }
        bus.publish(progress("other", "downloading", 1));
        bus.publish(progress("other", "downloading", 2));
        bus.publish(progress("pack", "verifying", 100));
        assert_eq!(
            now(&mut rx),
            [
                "engine.progress:pack::downloading,1",
                "engine.progress:other::downloading,1",
                "engine.progress:pack::downloading,3",
                "engine.progress:pack::verifying,100",
            ],
            "a phase change sends its engine's held count first; another engine's stays held"
        );
        bus.publish(progress("pack", "downloading", 4));
        bus.publish(Arc::new(Event::new("engine.changed", json!({ "from": "a", "to": "b" }))));
        let got = now(&mut rx);
        assert_eq!(got.len(), 3, "{got:?}");
        assert_eq!(got[0], "engine.progress:pack::downloading,4", "the run restarted after the phase change");
        assert_eq!(got[1], "engine.progress:other::downloading,2", "engine.changed sends every engine's held count first");
        assert!(got[2].starts_with("engine.changed"));
    }

    #[test]
    fn a_failed_download_tick_is_never_held() {
        let bus = bus();
        let mut rx = bus.subscribe();
        bus.publish(progress("pack", "downloading", 1));
        bus.publish(progress("pack", "downloading", 2));
        let mut failed = Event::new("engine.progress", json!({ "id": "pack", "phase": "downloading", "received": 2, "total": 100 }));
        failed.payload.insert("error".into(), json!("boom"));
        bus.publish(Arc::new(failed));
        assert_eq!(now(&mut rx).len(), 3, "the held tick, then the failure, at once");
    }

    #[test]
    fn download_progress_is_keyed_per_download_and_its_end_is_in_order() {
        let bus = bus();
        let mut rx = bus.subscribe();
        let dl = |d: &str, state: &str, n: u64| page("browser", "p1", "download", json!({ "downloadId": d, "state": state, "receivedBytes": n }));
        bus.publish(dl("d1", "progress", 1));
        bus.publish(dl("d2", "progress", 1));
        bus.publish(dl("d1", "progress", 2));
        bus.publish(dl("d1", "completed", 3));
        let got = now(&mut rx);
        assert_eq!(got, ["webview.event:p1:download:progress", "webview.event:p1:download:progress", "webview.event:p1:download:progress", "webview.event:p1:download:completed"]);
    }

    #[test]
    fn each_audience_is_serialised_once_and_shared() {
        let bus = bus();
        let (mut a, mut b) = (bus.subscribe(), bus.subscribe());
        let mut ev = Event::new("engine.progress", json!({ "id": "pack", "phase": "ready", "received": 1, "total": 1 }));
        ev.payload.insert("error".into(), json!("/Users/me/secret: disk full"));
        bus.publish(Arc::new(ev));
        let (x, y) = (a.try_recv().unwrap(), b.try_recv().unwrap());
        assert!(Arc::ptr_eq(&x, &y), "one wire event for every socket");
        let (full1, full2) = (x.text(true).unwrap(), y.text(true).unwrap());
        assert_eq!(full1.as_str().as_ptr(), full2.as_str().as_ptr(), "user sockets share one serialisation");
        assert!(full1.as_str().contains("disk full"));
        let (r1, r2) = (x.text(false).unwrap(), y.text(false).unwrap());
        assert_eq!(r1.as_str().as_ptr(), r2.as_str().as_ptr(), "app sockets share the redacted one");
        assert!(!r1.as_str().contains("secret") && r1.as_str().contains("Engine operation failed."), "{}", r1.as_str());
        let plain = WireEvent::new(title("p1", "t"));
        assert_eq!(plain.text(false).unwrap().as_str().as_ptr(), plain.text(true).unwrap().as_str().as_ptr(), "unredacted kinds have one text");
    }

    #[test]
    fn nobody_listening_holds_nothing() {
        let bus = bus();
        bus.publish(title("p1", "a"));
        bus.publish(title("p1", "b"));
        let slots = bus.shared.lock();
        assert!(slots.map.is_empty() && !slots.worker);
    }

    #[test]
    fn the_flush_thread_exits_when_idle_and_dropping_the_bus_sends_what_is_held() {
        let bus = bus();
        let mut rx = bus.subscribe();
        bus.publish(title("p1", "a"));
        bus.publish(title("p1", "b"));
        assert!(bus.shared.lock().worker);
        after_window();
        assert_eq!(now(&mut rx).len(), 2);
        let deadline = Instant::now() + Duration::from_secs(2);
        while bus.shared.lock().worker {
            assert!(Instant::now() < deadline, "the flush thread outlived its work");
            std::thread::sleep(WINDOW);
        }
        assert!(bus.shared.lock().map.is_empty(), "idle slots are dropped with it");

        bus.publish(title("p1", "c"));
        bus.publish(title("p1", "d"));
        drop(bus);
        let deadline = Instant::now() + Duration::from_secs(2);
        let mut got = Vec::new();
        while got.len() < 2 && Instant::now() < deadline {
            got.extend(now(&mut rx));
            std::thread::sleep(Duration::from_millis(2));
        }
        assert_eq!(got, ["webview.event:p1:title:c", "webview.event:p1:title:d"]);
    }

    #[test]
    fn classification() {
        assert_eq!(classify(&Event::new("apps.changed", json!({}))), Class::Other);
        assert_eq!(classify(&Event::new("webview.event", json!({ "event": "title" }))), Class::Other, "no page id");
        assert_eq!(classify(&Event::new("engine.progress", json!({ "phase": "downloading" }))), Class::Ends(Ends::Engines));
        assert!(matches!(classify(&page("a", "p", "loading", json!({}))), Class::Ends(Ends::Scope(_))));
        assert!(matches!(classify(&page("a", "p", "audible", json!({}))), Class::Latest(_)));
        assert!(matches!(classify(&page("a", "p", "sharing", json!({}))), Class::Latest(_)));
        assert!(matches!(classify(&page("a", "p", "download", json!({ "state": "started", "downloadId": "d" }))), Class::Ends(_)));
        let pres = |sess: &str, bye: bool| Event::new(
            "portal.collab.presence",
            json!({ "room": "canvas", "data": { "session": sess, "bye": bye, "live": { "x": 1 } } }),
        ).for_app("dev.mini.canvas");
        assert!(matches!(classify(&pres("s1", false)), Class::Latest(_)));
        assert!(matches!(classify(&pres("s1", true)), Class::Ends(Ends::Scope(_))));
    }

    #[test]
    fn wave7_collab_presence_coalesces_per_session_and_flushes_bye() {
        let bus = bus();
        let mut rx = bus.subscribe();
        let t0 = Instant::now();
        // 200 rapid presence updates across 4 peer sessions (50 each) in one burst
        for i in 0..50 {
            for s in 0..4 {
                bus.publish(Arc::new(
                    Event::new(
                        "portal.collab.presence",
                        json!({ "room": "canvas", "data": { "session": format!("s{s}"), "live": { "x": i } } }),
                    )
                    .for_app("dev.mini.canvas"),
                ));
            }
        }
        // Peer s0 disconnects immediately: must flush without waiting
        bus.publish(Arc::new(
            Event::new(
                "portal.collab.presence",
                json!({ "room": "canvas", "data": { "session": "s0", "bye": true } }),
            )
            .for_app("dev.mini.canvas"),
        ));
        let pub_us = t0.elapsed().as_secs_f64() * 1_000_000.0;
        after_window();
        let mut delivered = 0usize;
        let mut saw_bye = false;
        while let Ok(w) = rx.try_recv() {
            delivered += 1;
            if w.event.payload["data"]["bye"] == json!(true) {
                saw_bye = true;
            }
        }
        println!("[WAVE7 GUARD host/WireBus 201 presence burst] publish_total={pub_us:.0}us delivered={delivered} saw_bye={saw_bye}");
        assert!(saw_bye, "bye presence must never be dropped");
        // 4 leading-edge + at most 4 trailing-edge + 1 bye = at most 9 (vs 201 uncoalesced -> >95% reduction)
        assert!(delivered <= 12, "presence burst did not coalesce: delivered={delivered}");
    }
}
