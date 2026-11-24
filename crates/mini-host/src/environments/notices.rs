//! Notifications from a remote environment, raised on this computer.
//!
//! **Which event.** A server announces each notification its own delivery decided to show as `notification.shown`
//! ([`SHOWN_EVENT`]), emitted by `Delivery::show` at the one place it hands `Outgoing::Show` to its native sink, on
//! `GET /api/v1/events` to user callers only (`ws::visible`: the shell and relay sessions, never an app). `Event` flattens
//! its payload, so on the socket it reads `{"type": "notification.shown", "at": ms, "id", "title", "body", "urgent",
//! "count", "group", "open"}`: `title` and `body` already rendered at the level the server allows, and `open` the
//! `Route::view_open()` of its route (`{appId, viewId?, params?}`) or `null`. The server's preferences, Do Not Disturb,
//! focus, batching and limits have decided that it is sent. Nothing else on the socket (`toast`, `request.created`,
//! `island`, ...) is a notification yet: those are the engine's inputs, so none of them becomes a notice.
//!
//! **What this computer decides.** Whether it is shown: the [`Gate`] (the desktop's `Delivery::remote_level`, the same
//! switch, Do Not Disturb and presenting rules as a local notification), asked before a notice is broadcast. The
//! server's `urgent` reaches the gate (it passes Do Not Disturb, as locally) but not the notice; `count` and `group` are
//! not carried either: the server already coalesced, and the notice is raised as one banner.
//!
//! **The socket.** While an environment is open its [`Watch`] holds one events socket over the link. It ends with the
//! link, and the next one is opened once the link is back; what was sent meanwhile is not replayed (the events socket
//! has no history).

use super::{Environment, LinkClient};
use crate::delivery::{HIDDEN_BODY, HIDDEN_TITLE, SHOWN_EVENT};
use crate::relay::link::{LinkError, LinkStream, ReqHead, WsDecoder, WsMessage};
use mini_contract::redaction::Level;
use serde_json::Value;
use std::{
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};
use tokio::{sync::broadcast, task::JoinHandle, time::Instant};

/// The server's events socket.
const EVENTS_PATH: &str = "/api/v1/events";
/// After the server ended or refused the socket while the link stayed up: the wait before asking again.
const RETRY: Duration = Duration::from_secs(1);
/// How long one wait for the link to come back lasts before it is started again (offline waits forever, in these steps).
const LINK_WAIT: Duration = Duration::from_secs(60);
/// The most a socket may hold of a message still arriving. An event is a few hundred bytes; the server's socket sends
/// nothing near this, so a stream past it is not a Mini's and is dropped.
const BUFFERED_MAX: usize = 1024 * 1024;
/// The longest title and body a notice carries, in characters; longer ones are cut.
const TITLE_MAX: usize = 200;
const BODY_MAX: usize = 1000;
/// The largest `open` a notice carries, as JSON bytes; a notice with a larger one is dropped.
const OPEN_MAX: usize = 2000;
/// At most `RATE_MAX` notices from one environment are raised per `RATE_WINDOW`; the rest are dropped.
const RATE_MAX: u32 = 10;
const RATE_WINDOW: Duration = Duration::from_secs(10);

/// A notification an environment decided to show, as this computer raises it.
#[derive(Debug, Clone, PartialEq)]
pub struct RemoteNotice {
    pub env_id: String,
    /// The environment's name: the desktop shows it with the notice.
    pub env_name: String,
    pub title: String,
    pub body: String,
    /// `Route::view_open()` of the server: what to open when the notice is clicked, or `null`.
    pub open: Value,
}

/// This computer's say over a notice, given whether the server marked it urgent: `None` to drop it, else the most it
/// may say (see `delivery::remote_level`). It may block: it reads the operating system's Do Not Disturb.
pub type Gate = Arc<dyn Fn(bool) -> Option<Level> + Send + Sync>;

/// One environment's events socket, held while the environment is open. Dropping it closes the socket.
pub(crate) struct Watch(JoinHandle<()>);

impl Watch {
    /// Follows `env`'s events over `link` until dropped or the link stops for good, broadcasting every notice `gate`
    /// lets through on `out`.
    pub(crate) fn start(link: LinkClient, env: &Environment, gate: Gate, out: broadcast::Sender<RemoteNotice>) -> Watch {
        let task = Follow {
            link,
            env_id: env.id.clone(),
            env_name: env.name.clone(),
            gate,
            out,
            rate: Mutex::new(Rate::default()),
        };
        Watch(tokio::spawn(task.run()))
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.0.abort();
    }
}

struct Follow {
    link: LinkClient,
    env_id: String,
    env_name: String,
    gate: Gate,
    out: broadcast::Sender<RemoteNotice>,
    rate: Mutex<Rate>,
}

/// Counts one environment's notices in fixed windows of [`RATE_WINDOW`].
#[derive(Default)]
struct Rate {
    /// When the current window started, and how many notices it let through.
    window: Option<(Instant, u32)>,
    /// Whether the current window has logged its drops yet (once per window).
    logged: bool,
}

impl Rate {
    /// Whether one more notice may be raised at `now`.
    fn allow(&mut self, now: Instant) -> bool {
        match &mut self.window {
            Some((start, count)) if now.duration_since(*start) < RATE_WINDOW => {
                if *count < RATE_MAX {
                    *count += 1;
                    true
                } else {
                    false
                }
            }
            _ => {
                self.window = Some((now, 1));
                self.logged = false;
                true
            }
        }
    }

    /// Whether a drop is the first of its window, the one that is logged.
    fn first_drop(&mut self) -> bool {
        !std::mem::replace(&mut self.logged, true)
    }
}

impl Follow {
    async fn run(self) {
        loop {
            // The socket is a session's like any other on the link: it carries the session token.
            let token = match self.link.session_by(Instant::now() + LINK_WAIT).await {
                Ok(token) => token,
                Err(LinkError::Closed) => return,
                Err(_) => continue,
            };
            match self.link.open(head(&token)).await {
                Ok(stream) => self.follow(stream).await,
                Err(LinkError::Closed) => return,
                Err(error) => tracing::debug!(env = %self.env_id, %error, "could not open the environment's events"),
            }
            tokio::time::sleep(RETRY).await;
        }
    }

    /// Reads one socket until it ends.
    async fn follow(&self, mut stream: LinkStream) {
        match stream.response().await {
            Ok(head) if head.status == 101 => {}
            Ok(head) => {
                tracing::debug!(env = %self.env_id, status = head.status, "the environment refused its events");
                return;
            }
            Err(_) => return,
        }
        let mut decoder = WsDecoder::new();
        while let Some(Ok(chunk)) = stream.recv().await {
            decoder.push(&chunk);
            loop {
                match decoder.next_message() {
                    Ok(Some(WsMessage::Text(text))) => {
                        if let Some(shown) = Shown::parse(&text) {
                            self.raise(shown).await;
                        }
                    }
                    Ok(Some(WsMessage::Binary(_))) => {}
                    Ok(None) => break,
                    Err(_) => return stream.reset("the events did not decode"),
                }
            }
            if decoder.buffered() > BUFFERED_MAX {
                return stream.reset("an event too large");
            }
        }
    }

    /// Asks the gate, then broadcasts what it lets through. Nobody listening is not an error.
    async fn raise(&self, shown: Shown) {
        {
            let mut rate = self.rate.lock().unwrap_or_else(PoisonError::into_inner);
            if !rate.allow(Instant::now()) {
                if rate.first_drop() {
                    tracing::debug!(env = %self.env_id, "too many notices from the environment; dropping the rest of this window");
                }
                return;
            }
        }
        let gate = self.gate.clone();
        let urgent = shown.urgent;
        let Ok(Some(level)) = tokio::task::spawn_blocking(move || gate(urgent)).await else { return };
        let (title, body) = if level <= Level::Hidden {
            (HIDDEN_TITLE.to_owned(), HIDDEN_BODY.to_owned())
        } else {
            (shown.title, shown.body)
        };
        let _ = self.out.send(RemoteNotice { env_id: self.env_id.clone(), env_name: self.env_name.clone(), title, body, open: shown.open });
    }
}

/// The socket's request.
fn head(token: &str) -> ReqHead {
    ReqHead {
        method: "GET".to_owned(),
        path: EVENTS_PATH.to_owned(),
        headers: vec![("authorization".to_owned(), format!("Bearer {token}"))],
        ws: true,
    }
}

/// A `notification.shown` event, as far as a notice needs it.
#[derive(Debug, PartialEq)]
struct Shown {
    urgent: bool,
    title: String,
    body: String,
    open: Value,
}

impl Shown {
    /// The event a socket message is, when it is `notification.shown` with a title: `None` for every other event, for
    /// a malformed one and for one whose `open` is over [`OPEN_MAX`] bytes. An `open` that is not an object with an
    /// `appId` is `null` (nothing to open). The title and body are cut to [`TITLE_MAX`] and [`BODY_MAX`] characters.
    fn parse(text: &str) -> Option<Shown> {
        let v: Value = serde_json::from_str(text).ok()?;
        if v.get("type").and_then(Value::as_str) != Some(SHOWN_EVENT) {
            return None;
        }
        let text_of = |key: &str| v.get(key).and_then(Value::as_str).map(str::to_owned);
        let open = v.get("open").filter(|o| o.get("appId").is_some_and(Value::is_string)).cloned().unwrap_or(Value::Null);
        if serde_json::to_vec(&open).map_or(true, |bytes| bytes.len() > OPEN_MAX) {
            return None;
        }
        Some(Shown {
            urgent: v.get("urgent").and_then(Value::as_bool).unwrap_or(false),
            title: clip(text_of("title").filter(|t| !t.is_empty())?, TITLE_MAX),
            body: clip(text_of("body").unwrap_or_default(), BODY_MAX),
            open,
        })
    }
}

/// `text` cut to at most `max` characters, on a character boundary.
fn clip(mut text: String, max: usize) -> String {
    if let Some((at, _)) = text.char_indices().nth(max) {
        text.truncate(at);
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::delivery::{Outgoing, ENABLED_SETTING};
    use crate::environments::client::tests::{reach, server as link_server};
    use crate::environments::manager::tests::{client, server, Client, Server, NAME};
    use crate::environments::LinkState;
    use mini_contract::Event;
    use serde_json::json;
    use std::sync::Mutex;
    use tokio::sync::broadcast::{error::TryRecvError, Receiver};
    use tokio::time::timeout;

    /// A failure bound for waits that end on an event; never what a test measures.
    const LIMIT: Duration = Duration::from_secs(10);

    fn show_all() -> Gate {
        Arc::new(|_| Some(Level::Full))
    }

    fn shown(title: &str) -> Event {
        Event::new(SHOWN_EVENT, json!({"id": "n1", "title": title, "body": "b", "urgent": false, "count": 1, "group": "g", "open": null}))
    }

    /// Emits a marker on `host` until a notice comes back for it, so the socket is known to be open; returns every
    /// notice that arrived meanwhile (markers included).
    async fn sync(host: &crate::RunningHost, notices: &mut Receiver<RemoteNotice>, marker: &str) -> Vec<RemoteNotice> {
        let mut seen = Vec::new();
        timeout(LIMIT, async {
            loop {
                host.state.emit(shown(marker));
                if let Ok(Ok(n)) = timeout(Duration::from_millis(200), notices.recv()).await {
                    let done = n.title == marker;
                    seen.push(n);
                    if done {
                        return;
                    }
                }
            }
        })
        .await
        .expect("the events socket opened");
        seen
    }

    /// The next notice that is not a marker.
    async fn next_notice(notices: &mut Receiver<RemoteNotice>, marker: &str) -> RemoteNotice {
        timeout(LIMIT, async {
            loop {
                let n = notices.recv().await.unwrap();
                if n.title != marker {
                    return n;
                }
            }
        })
        .await
        .expect("a notice")
    }

    /// The manager of a computer paired with `s`, its gate set, the environment opened, and its events socket open.
    async fn opened(s: &Server, gate: Gate) -> (Arc<super::super::Manager>, Receiver<RemoteNotice>, Client, Environment) {
        let c = client();
        let env = c.paired(s).await;
        let m = c.manager();
        m.set_gate(gate);
        let mut notices = m.notices();
        m.open(&env.id).await.unwrap();
        sync(s.host(), &mut notices, "marker").await;
        (m, notices, c, env)
    }

    #[tokio::test]
    async fn a_server_delivery_event_becomes_a_remote_notice_with_the_environment_name() {
        let s = server("server").await;
        let (_m, mut notices, _c, env) = opened(&s, show_all()).await;
        // The server's own delivery decides: notifications on there, and its desktop listening for banners.
        s.host().state.store.setting_set(ENABLED_SETTING, &json!(true)).unwrap();
        let mut sink = s.host().delivery().subscribe();
        let view = json!({"appId": "dev.mini.agent", "viewId": "runs", "params": {"run": 9}});
        s.host().state.emit(Event::new("toast", json!({"appId": "dev.mini.agent", "text": "Saved", "deliver": true, "view": view})).for_app("dev.mini.agent"));
        let banner = timeout(LIMIT, async {
            loop {
                if let Ok(Outgoing::Show(n)) = sink.recv().await {
                    return n;
                }
            }
        })
        .await
        .expect("the server shows it");
        let notice = next_notice(&mut notices, "marker").await;
        assert_eq!(
            notice,
            RemoteNotice { env_id: env.id.clone(), env_name: NAME.into(), title: banner.title, body: banner.body, open: view }
        );
    }

    #[tokio::test]
    async fn other_events_produce_no_notice() {
        let s = server("server").await;
        let (_m, mut notices, _c, _env) = opened(&s, show_all()).await;
        let host = s.host();
        for ev in [
            Event::new("toast", json!({"appId": "dev.mini.agent", "text": "Saved", "deliver": true})).for_app("dev.mini.agent"),
            Event::new("request.created", json!({"request": {"id": "r1", "status": "pending", "appId": "dev.mini.agent", "summary": "Delete X"}})),
            Event::new("island", json!({"op": "start", "appId": "dev.mini.agent", "id": "a", "title": "Working"})),
            Event::new("view.open", json!({"appId": "core", "viewId": "requests"})),
            Event::new("settings.changed", json!({"keys": ["notifications.platform"]})),
            Event::new(SHOWN_EVENT, json!({"id": "n9", "body": "no title"})),
        ] {
            host.state.emit(ev);
        }
        host.state.emit(shown("after"));
        let n = timeout(LIMIT, notices.recv()).await.expect("a notice").unwrap();
        assert_eq!(n.title, "after", "the first notice after them is the marker: {n:?}");
        assert!(matches!(notices.try_recv(), Err(TryRecvError::Empty)));
    }

    #[tokio::test]
    async fn the_stream_is_reopened_after_a_reconnect() {
        let mut s = link_server().await;
        let link = s.client();
        let (tx, mut notices) = broadcast::channel(64);
        let _watch = Watch::start(link.clone(), s.env(), show_all(), tx);
        sync(s.host(), &mut notices, "before").await;
        s.stop().await;
        reach(&link, LinkState::Offline).await;
        s.host().state.emit(shown("missed"));
        s.start().await;
        reach(&link, LinkState::Connected).await;
        let seen = sync(s.host(), &mut notices, "after").await;
        assert!(seen.iter().all(|n| n.title != "missed"), "nothing sent while offline is replayed: {seen:?}");
        while let Ok(n) = notices.try_recv() {
            assert_ne!(n.title, "missed");
        }
    }

    #[tokio::test]
    async fn no_stream_is_held_for_an_environment_that_was_never_opened() {
        let s = server("server").await;
        let c = client();
        let env = c.paired(&s).await;
        let m = c.manager();
        m.set_gate(show_all());
        let mut notices = m.notices();
        for _ in 0..10 {
            s.host().state.emit(shown("unopened"));
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        assert!(matches!(notices.try_recv(), Err(TryRecvError::Empty)));
        let view = m.list().into_iter().find(|v| v.env.id == env.id).unwrap();
        assert_eq!((view.link, view.url), (LinkState::Offline, None), "no link, so no socket");
        assert_eq!(c.keys.reads(), 0, "nothing dialled");
    }

    #[tokio::test]
    async fn this_computers_gate_decides_whether_and_how_much_is_shown() {
        let s = link_server().await;
        let asked = Arc::new(Mutex::new(Vec::new()));
        let gate: Gate = {
            let asked = asked.clone();
            Arc::new(move |urgent| {
                asked.lock().unwrap().push(urgent);
                // Urgent ones only, and those hidden (as while presenting).
                urgent.then_some(Level::Hidden)
            })
        };
        let (tx, mut notices) = broadcast::channel(64);
        let _watch = Watch::start(s.client(), s.env(), gate, tx);
        let urgent = |title: &str| Event::new(SHOWN_EVENT, json!({"id": "n2", "title": title, "body": "secret", "urgent": true, "open": {"appId": "core", "viewId": "requests"}}));
        let n = timeout(LIMIT, async {
            loop {
                s.host().state.emit(shown("dropped"));
                s.host().state.emit(urgent("Deploy"));
                if let Ok(Ok(n)) = timeout(Duration::from_millis(200), notices.recv()).await {
                    return n;
                }
            }
        })
        .await
        .expect("the urgent one is shown");
        assert_eq!((n.title.as_str(), n.body.as_str()), (HIDDEN_TITLE, HIDDEN_BODY), "hidden here, whatever the server wrote");
        assert_eq!(n.open, json!({"appId": "core", "viewId": "requests"}), "still opens where it leads");
        let asked = asked.lock().unwrap().clone();
        assert!(asked.contains(&false) && asked.contains(&true), "the server's urgency reaches the gate: {asked:?}");
    }

    #[test]
    fn only_a_titled_shown_event_parses_and_a_bad_open_is_null() {
        let text = |v: Value| v.to_string();
        let ok = Shown::parse(&text(json!({"type": SHOWN_EVENT, "at": 1, "title": "T", "body": "B", "urgent": true, "open": {"appId": "a"}})));
        assert_eq!(ok, Some(Shown { urgent: true, title: "T".into(), body: "B".into(), open: json!({"appId": "a"}) }));
        let bad_open = Shown::parse(&text(json!({"type": SHOWN_EVENT, "title": "T", "open": {"viewId": "x"}}))).unwrap();
        assert_eq!((bad_open.open, bad_open.body, bad_open.urgent), (Value::Null, String::new(), false));
        assert_eq!(Shown::parse(&text(json!({"type": "toast", "title": "T"}))), None);
        assert_eq!(Shown::parse(&text(json!({"type": SHOWN_EVENT, "title": ""}))), None);
        assert_eq!(Shown::parse("not json"), None);
    }

    #[test]
    fn a_long_title_and_body_are_cut_on_a_character_boundary_and_a_large_open_drops_the_notice() {
        let text = |v: Value| v.to_string();
        // Multi-byte characters: a byte cut would split one.
        let shown = Shown::parse(&text(json!({"type": SHOWN_EVENT, "title": "é".repeat(300), "body": "ü".repeat(1500)}))).unwrap();
        assert_eq!(shown.title, "é".repeat(TITLE_MAX));
        assert_eq!(shown.body, "ü".repeat(BODY_MAX));
        let short = Shown::parse(&text(json!({"type": SHOWN_EVENT, "title": "T", "body": "B"}))).unwrap();
        assert_eq!((short.title.as_str(), short.body.as_str()), ("T", "B"));

        let open = |len: usize| json!({"appId": "a", "params": {"p": "x".repeat(len)}});
        let fits = serde_json::to_vec(&open(0)).unwrap().len();
        let at_max = open(OPEN_MAX - fits);
        assert_eq!(serde_json::to_vec(&at_max).unwrap().len(), OPEN_MAX);
        assert!(Shown::parse(&text(json!({"type": SHOWN_EVENT, "title": "T", "open": at_max}))).is_some());
        let over = open(OPEN_MAX - fits + 1);
        assert_eq!(Shown::parse(&text(json!({"type": SHOWN_EVENT, "title": "T", "open": over}))), None);
    }

    #[test]
    fn at_most_ten_notices_per_ten_seconds_and_one_logged_drop_per_window() {
        let start = Instant::now();
        let mut rate = Rate::default();
        for _ in 0..RATE_MAX {
            assert!(rate.allow(start));
        }
        assert!(!rate.allow(start + Duration::from_secs(9)));
        assert!(rate.first_drop());
        assert!(!rate.allow(start + Duration::from_secs(9)));
        assert!(!rate.first_drop(), "one log line per window");
        // A new window lets ten more through and logs its own first drop.
        let next = start + RATE_WINDOW;
        for _ in 0..RATE_MAX {
            assert!(rate.allow(next));
        }
        assert!(!rate.allow(next));
        assert!(rate.first_drop());
    }
}
