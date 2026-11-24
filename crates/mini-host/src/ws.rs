//! WebSockets: events (CONTRACT § 7) and PTY I/O.

use crate::auth::Caller;
use crate::backends::PtyInput;
use crate::error::{err, ApiResult};
use crate::state::{Frame, S};
use crate::{apps, dispatch};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Extension, Path, State};
use axum::response::Response;
use mini_contract::{Actor, ErrorCode, Event};
use mini_store::TokenKind;
use std::sync::Arc;
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::broadcast::Receiver;

/// Which events a caller may see.
pub fn visible(caller: &Caller, ev: &Event) -> bool {
    if caller.is_user() {
        return true;
    }
    let request_actor = ev.payload.get("request").and_then(|r| r.get("actor"));
    match &caller.actor {
        Actor::App { app_id } | Actor::Agent { app_id, .. } => {
            if ev.app_id.as_deref() == Some(app_id.as_str()) {
                return true;
            }
            match ev.kind.as_str() {
                "context.changed" | "engine.changed" | "engine.progress" => true,
                "models.changed" => app_id == "dev.mini.agent",
                "request.created" | "request.decided" => request_actor
                    .and_then(|a| serde_json::from_value::<Actor>(a.clone()).ok())
                    .map(|a| match a {
                        Actor::App { app_id: x } | Actor::Agent { app_id: x, .. } => &x == app_id,
                        _ => false,
                    })
                    .unwrap_or(false),
                _ => false,
            }
        }
        Actor::External { .. } => match ev.kind.as_str() {
            "context.changed" | "apps.changed" => true,
            "request.created" | "request.decided" => request_actor
                .and_then(|a| serde_json::from_value::<Actor>(a.clone()).ok())
                .map(|a| a == caller.actor)
                .unwrap_or(false),
            _ => false,
        },
        _ => false,
    }
}

/// Does this caller's event stream keep the host's notification decision running ([`crate::delivery::RemoteReader`])?
/// A Relay session that receives `notification.shown`, full or read-only: a client that raises this host's
/// notifications itself. Whoever receives the event keeps the decision running, so what is decided reaches it; a
/// read-only reader changes no setting by doing so. The local shell has the host's own notifier for that.
pub(crate) fn reads_notices(caller: &Caller) -> bool {
    caller.relay_session.is_some() && visible(caller, &Event::new(crate::delivery::SHOWN_EVENT, serde_json::Value::Null))
}

pub async fn events(
    State(s): State<S>,
    caller: Caller,
    delivery: Option<Extension<crate::delivery::Delivery>>,
    ws: WebSocketUpgrade,
) -> Response {
    let delivery = delivery.map(|Extension(d)| d).filter(|_| reads_notices(&caller));
    ws.on_upgrade(move |socket| events_loop(s, caller, delivery, socket))
}

async fn events_loop(s: S, caller: Caller, delivery: Option<crate::delivery::Delivery>, mut socket: WebSocket) {
    let _open = crate::metrics::ws_guard(crate::metrics::WsKind::Events);
    // Held while this stream is open, dropped with it however it ends.
    let _reader = delivery.map(|d| d.remote_reader());
    tokio::select! {
        biased;
        _ = crate::auth::wait_until_invalid(&s, &caller.token_hash) => {},
        _ = async {
            let mut rx = s.events.subscribe();
            // Frames go only to their owning app's tokens: the shell and external agents never subscribe.
            let frame_app = match &caller.actor { Actor::App { app_id } | Actor::Agent { app_id, .. } => Some(app_id.as_str()), _ => None };
            let mut frames = frame_app.map(|_| s.frames.subscribe());
            let mut live = crate::auth::LiveCheck::new(&s, &caller.token_hash);
            let hello = Event::new("hello", serde_json::json!({ "actor": caller.actor }));
            if socket.send(Message::Text(serde_json::to_string(&hello).unwrap_or_default().into())).await.is_err() {
                return;
            }
            'events: loop {
                if !live.is_live() { break; }
                tokio::select! {
                    frame = next_frame(&mut frames) => match frame {
                        Ok(frame) => {
                            if frame_app != Some(frame.app_id.as_str()) {
                                continue;
                            }
                            // A token revoked or expired while this socket waited gets no picture.
                            if !live.is_live() || socket.send(Message::Text(frame.text.clone())).await.is_err() {
                                break;
                            }
                        }
                        Err(RecvError::Lagged(n)) => {
                            if !live.is_live() {
                                break;
                            }
                            let lag = Event::new("events.lagged", serde_json::json!({ "missed": n }));
                            if socket.send(Message::Text(serde_json::to_string(&lag).unwrap_or_default().into())).await.is_err() {
                                break;
                            }
                            // A frame missed may be a page's newest, which a viewer must draw and ack for the page to go on: the
                            // newest of each of the app's pages goes again in their place. Nothing is acked for the app.
                            let (Some(app), Some(rx)) = (frame_app, frames.as_mut()) else { continue };
                            for frame in s.frames_after_lag(app, rx) {
                                if socket.send(Message::Text(frame.text.clone())).await.is_err() {
                                    break 'events;
                                }
                            }
                        }
                        Err(RecvError::Closed) => break,
                    },
                    ev = rx.recv() => match ev {
                        Ok(ev) => {
                            if !visible(&caller, &ev) {
                                continue;
                            }
                            let mut ev = ev;
                            if !caller.is_user() && matches!(ev.kind.as_str(), "engine.changed" | "engine.progress") {
                                let keys: &[&str] = if ev.kind == "engine.changed" { &["from","to"] } else { &["id","phase","received","total"] };
                                let mut payload = serde_json::Map::new();
                                for key in keys { if let Some(v)=ev.payload.get(*key) { payload.insert((*key).into(),v.clone()); } }
                                if ev.payload.get("error").is_some_and(|v|!v.is_null()) { payload.insert("error".into(),serde_json::json!("Engine operation failed.")); }
                                ev.payload=payload;
                            }
                            let Ok(text) = serde_json::to_string(&ev) else { continue };
                            if socket.send(Message::Text(text.into())).await.is_err() {
                                break;
                            }
                        }
                        Err(RecvError::Lagged(n)) => {
                            let lag = Event::new("events.lagged", serde_json::json!({ "missed": n }));
                            let _ = socket.send(Message::Text(serde_json::to_string(&lag).unwrap_or_default().into())).await;
                        }
                        Err(RecvError::Closed) => break,
                    },
                    msg = socket.recv() => match msg {
                        Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                        Some(Ok(Message::Ping(p))) => { let _ = socket.send(Message::Pong(p)).await; }
                        Some(Ok(_)) => {}
                    },
                }
            }
        } => {},
    }
    let _ = tokio::time::timeout(std::time::Duration::from_secs(1), socket.send(Message::Close(None))).await;
}

/// The next frame for a socket that takes frames; never, for one that does not.
async fn next_frame(rx: &mut Option<Receiver<Arc<Frame>>>) -> Result<Arc<Frame>, RecvError> {
    match rx {
        Some(rx) => rx.recv().await,
        None => std::future::pending().await,
    }
}

/// A text frame a PTY client sent: control (JSON with a `type`) or, for anything else, typed text.
#[derive(Debug, PartialEq)]
pub(crate) enum PtyCtl {
    Resize { cols: u16, rows: u16 },
    /// The client wants flow control.
    Flow,
    /// The client processed this many more output bytes (implies `Flow`).
    Ack(u64),
    /// Not a control frame: text typed by a client that sends keystrokes as text.
    Text,
}

pub(crate) fn pty_ctl(t: &str) -> PtyCtl {
    // Keystrokes are binary frames; a text frame is control, so skip the JSON parse for ordinary text.
    if !t.starts_with('{') {
        return PtyCtl::Text;
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(t) else { return PtyCtl::Text };
    match v["type"].as_str() {
        Some("resize") => match (v["cols"].as_u64(), v["rows"].as_u64()) {
            (Some(c), Some(r)) => PtyCtl::Resize { cols: c.clamp(1, 1000) as u16, rows: r.clamp(1, 1000) as u16 },
            _ => PtyCtl::Text,
        },
        Some("flow") => PtyCtl::Flow,
        Some("ack") => PtyCtl::Ack(v["bytes"].as_u64().unwrap_or(0)),
        _ => PtyCtl::Text,
    }
}

/// What the host tells a client about the protocol, as the first text frame. Older clients skip unknown control frames; a
/// client that understands `flow` answers `{"type":"flow"}` and then acknowledges what it has processed.
pub(crate) fn pty_hello() -> String {
    format!(
        r#"{{"type":"hello","protocol":2,"flow":{{"high":{},"step":{}}}}}"#,
        mini_caps::pty_stream::FLOW_HIGH,
        32 * 1024
    )
}

pub(crate) fn pty_exit_frame(code: Option<i32>) -> String {
    match code {
        Some(c) => format!(r#"{{"type":"exit","code":{c}}}"#),
        None => r#"{"type":"exit"}"#.to_string(),
    }
}

pub async fn pty(State(s): State<S>, caller: Caller, Path(id): Path<String>, ws: WebSocketUpgrade) -> ApiResult<Response> {
    if !caller.is_shell() {
        if caller.kind == TokenKind::External {
            return Err(err(ErrorCode::Forbidden, "External agents cannot attach to terminals."));
        }
        let app_id = caller.app_id.clone().ok_or_else(|| err(ErrorCode::Forbidden, "Needs an app token."))?;
        let app = apps::find_app(&s, &app_id)?.ok_or_else(|| err(ErrorCode::Forbidden, "App not installed."))?;
        dispatch::grant_constraints(&s, &app, "host.pty")?;
    }
    let pty = s
        .pty
        .clone()
        .ok_or_else(|| err(ErrorCode::UnsupportedRole, "Terminals are not available in this host."))?;
    let ((input, mut output, scrollback), flow) = pty.attach_flow(&id).ok_or_else(|| err(ErrorCode::NotFound, "No such terminal session."))?;
    Ok(ws.on_upgrade(move |mut socket| async move {
        let _open = crate::metrics::ws_guard(crate::metrics::WsKind::Pty);
        tokio::select! {
            biased;
            _ = crate::auth::wait_until_invalid(&s, &caller.token_hash) => {},
            _ = async {
                if flow.is_some() && socket.send(Message::Text(pty_hello().into())).await.is_err() {
                    return;
                }
                if !scrollback.is_empty() && socket.send(Message::Binary(scrollback.into())).await.is_err() {
                    return;
                }
                // A session that already ended: the history is all there is. Say how it ended instead of waiting for output.
                if let Some(code) = pty.exit_status(&id) {
                    let _ = socket.send(Message::Text(pty_exit_frame(code).into())).await;
                    let _ = socket.send(Message::Close(None)).await;
                    return;
                }
                let mut live = crate::auth::LiveCheck::new(&s, &caller.token_hash);
                loop {
                    if !live.is_live() { break; }
                    tokio::select! {
                        out = output.recv() => match out {
                            // An empty message is the end-of-stream marker the session sends once the shell has exited and its output is flushed.
                            Ok(bytes) if bytes.is_empty() => {
                                let code = pty.exit_status(&id).flatten();
                                let _ = socket.send(Message::Text(pty_exit_frame(code).into())).await;
                                break;
                            }
                            Ok(bytes) => {
                                if socket.send(Message::Binary(bytes.into())).await.is_err() { break; }
                            }
                            Err(RecvError::Lagged(_)) => continue,
                            Err(RecvError::Closed) => {
                                let _ = socket.send(Message::Text(r#"{"type":"exit"}"#.into())).await;
                                break;
                            }
                        },
                        msg = socket.recv() => match msg {
                            Some(Ok(Message::Binary(b))) => { if input.send(PtyInput::Data(b.to_vec())).is_err() { break; } }
                            Some(Ok(Message::Text(t))) => {
                                let ev = match pty_ctl(t.as_str()) {
                                    PtyCtl::Resize { cols, rows } => PtyInput::Resize { cols, rows },
                                    PtyCtl::Flow => { if let Some(f) = &flow { f.enable(); } continue; }
                                    PtyCtl::Ack(n) => { if let Some(f) = &flow { f.enable(); f.ack(n); } continue; }
                                    PtyCtl::Text => PtyInput::Data(t.as_bytes().to_vec()),
                                };
                                if input.send(ev).is_err() { break; }
                            }
                            Some(Ok(Message::Ping(p))) => { let _ = socket.send(Message::Pong(p)).await; }
                            Some(Ok(_)) => {}
                            Some(Err(_)) | None => break,
                        },
                    }
                }
            } => {},
        }
        let _ = tokio::time::timeout(std::time::Duration::from_secs(1), socket.send(Message::Close(None))).await;
    }))
}

#[cfg(test)]
mod pty_tests {
    use super::*;

    #[test]
    fn engine_lifecycle_is_visible_to_apps_and_agents_but_not_unrelated_private_events() {
        for actor in [Actor::App {app_id:"browser".into()},Actor::Agent {app_id:"browser".into(),run_id:"run".into()}] {
            let caller=Caller {actor,kind:TokenKind::App,app_id:Some("browser".into()),token_hash:String::new(),surface:None,read_only:false,relay_session:None,instance:None};
            for kind in ["engine.changed","engine.progress"] {assert!(visible(&caller,&Event::new(kind,serde_json::json!({}))));}
            assert!(!visible(&caller,&Event::new("webview.frame",serde_json::json!({})).for_app("other")));
        }
    }

    /// `notification.shown` is in the same class as `toast` and `request.created`: user callers (the shell, a full or a
    /// read-only relay session) see it; an app-scoped or external caller never does, not even for its own app's notice.
    #[test]
    fn a_shown_notification_reaches_user_callers_only() {
        let shown = || Event::new(crate::delivery::SHOWN_EVENT, serde_json::json!({"id": "n1", "title": "Mini", "body": "hi"}));
        let caller = |actor: Actor, kind: TokenKind, app_id: Option<&str>, read_only: bool, relay: Option<&str>| Caller {
            actor, kind, app_id: app_id.map(Into::into), token_hash: String::new(), surface: None, read_only,
            relay_session: relay.map(Into::into), instance: None,
        };
        let shell = caller(Actor::User, TokenKind::Shell, None, false, None);
        let full_relay = caller(Actor::User, TokenKind::Shell, None, false, Some("s1"));
        let read_only_relay = caller(Actor::User, TokenKind::Shell, None, true, Some("s2"));
        for c in [&shell, &full_relay, &read_only_relay] {
            assert!(visible(c, &shown()), "{:?}", c.relay_session);
            assert_eq!(visible(c, &shown()), visible(c, &Event::new("toast", serde_json::json!({}))), "same class as toast");
        }
        let app = caller(Actor::App { app_id: "dev.mini.agent".into() }, TokenKind::App, Some("dev.mini.agent"), false, None);
        let agent = caller(Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "r".into() }, TokenKind::AgentRun, Some("dev.mini.agent"), false, None);
        let external = caller(Actor::External { agent_id: "ext".into(), name: "Ext".into() }, TokenKind::External, None, false, None);
        for c in [&app, &agent, &external] {
            assert!(!visible(c, &shown()), "{:?}", c.actor);
        }
    }

    /// A remote reader (an event stream that keeps a host's notification decision running) is a Relay session that
    /// receives `notification.shown`, full or read-only: not the local shell, never an app, agent or external caller,
    /// whatever relay claim it carries.
    #[test]
    fn a_read_only_sessions_stream_counts_as_a_reader() {
        let caller = |actor: Actor, kind: TokenKind, read_only: bool, relay: Option<&str>| Caller {
            actor, kind, app_id: None, token_hash: String::new(), surface: None, read_only, relay_session: relay.map(Into::into), instance: None,
        };
        assert!(reads_notices(&caller(Actor::User, TokenKind::Shell, false, Some("s1"))), "a full relay session");
        assert!(reads_notices(&caller(Actor::User, TokenKind::Shell, true, Some("s2"))), "a read-only relay session");
        assert!(!reads_notices(&caller(Actor::User, TokenKind::Shell, false, None)), "the local shell");
        let app = Actor::App { app_id: "dev.mini.agent".into() };
        let agent = Actor::Agent { app_id: "dev.mini.agent".into(), run_id: "r".into() };
        let external = Actor::External { agent_id: "ext".into(), name: "Ext".into() };
        for (actor, kind) in [(app, TokenKind::App), (agent, TokenKind::AgentRun), (external, TokenKind::External)] {
            assert!(!reads_notices(&caller(actor.clone(), kind, false, Some("s3"))), "{actor:?}");
        }
    }

    #[test]
    fn control_frames_are_recognised_and_typed_text_is_not() {
        assert_eq!(pty_ctl(r#"{"type":"resize","cols":120,"rows":30}"#), PtyCtl::Resize { cols: 120, rows: 30 });
        assert_eq!(pty_ctl(r#"{"type":"resize","cols":0,"rows":99999}"#), PtyCtl::Resize { cols: 1, rows: 1000 }, "clamped");
        assert_eq!(pty_ctl(r#"{"type":"resize","cols":"x"}"#), PtyCtl::Text);
        assert_eq!(pty_ctl(r#"{"type":"flow"}"#), PtyCtl::Flow);
        assert_eq!(pty_ctl(r#"{"type":"ack","bytes":32768}"#), PtyCtl::Ack(32768));
        assert_eq!(pty_ctl(r#"{"type":"ack"}"#), PtyCtl::Ack(0));
        assert_eq!(pty_ctl("ls -la\n"), PtyCtl::Text);
        assert_eq!(pty_ctl("{not json"), PtyCtl::Text);
        assert_eq!(pty_ctl(r#"{"type":"something-new"}"#), PtyCtl::Text);
    }

    #[test]
    fn hello_and_exit_frames_are_valid_json_that_older_clients_understand() {
        let h: serde_json::Value = serde_json::from_str(&pty_hello()).unwrap();
        assert_eq!(h["type"], "hello");
        assert_eq!(h["flow"]["high"], mini_caps::pty_stream::FLOW_HIGH);
        let e: serde_json::Value = serde_json::from_str(&pty_exit_frame(Some(3))).unwrap();
        assert_eq!((e["type"].as_str(), e["code"].as_i64()), (Some("exit"), Some(3)));
        let e: serde_json::Value = serde_json::from_str(&pty_exit_frame(None)).unwrap();
        assert_eq!(e["type"], "exit");
        assert!(e.get("code").is_none());
    }
}

#[cfg(test)]
mod frame_tests {
    use super::*;
    use futures_util::StreamExt;
    use std::time::Duration;
    use tokio_tungstenite::tungstenite::Message as Wire;

    type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

    async fn open(addr: std::net::SocketAddr, token: &str) -> Socket {
        let (mut ws, _) = tokio_tungstenite::connect_async(format!("ws://{addr}/api/v1/events?token={token}")).await.unwrap();
        let hello = ws.next().await.unwrap().unwrap();
        assert!(hello.to_text().unwrap().contains("\"hello\""));
        ws
    }

    /// What reaches the socket within `wait`, as text, up to its close (`true` when it closed).
    async fn drain(ws: &mut Socket, wait: Duration) -> (Vec<String>, bool) {
        let mut got = Vec::new();
        let closed = tokio::time::timeout(wait, async {
            while let Some(Ok(m)) = ws.next().await {
                match m {
                    Wire::Text(t) => got.push(t.to_string()),
                    Wire::Close(_) => return true,
                    _ => {}
                }
            }
            true
        })
        .await
        .unwrap_or(false);
        (got, closed)
    }

    fn frame(seq: u64, data: &str) -> Event {
        Event::new(crate::state::FRAME_EVENT, serde_json::json!({"id": "wv_1", "seq": seq, "mime": "image/jpeg", "data": data})).for_app("browser")
    }

    fn frames_in(texts: &[String]) -> usize {
        texts.iter().filter(|t| t.contains("\"webview.frame\"")).count()
    }

    #[tokio::test]
    async fn frames_reach_only_the_owning_app_and_never_a_revoked_or_expired_token() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let s = host.state.clone();
        let mint = |app: &str, ttl: Option<i64>| s.mint_token(TokenKind::App, Some(app), None, serde_json::json!({}), ttl).unwrap().0;
        let (browser, other, expiring, revoked) = (mint("browser", None), mint("other", None), mint("browser", Some(2_000)), mint("browser", None));
        let minted = tokio::time::Instant::now();
        let mut global = s.events.subscribe();
        let mut owner = open(host.addr, &browser).await;
        let mut other_ws = open(host.addr, &other).await;
        let mut shell_ws = open(host.addr, &host.shell_token).await;
        let mut expiring_ws = open(host.addr, &expiring).await;
        let mut revoked_ws = open(host.addr, &revoked).await;

        let picture = "x".repeat(96 * 1024);
        let sent = frame(1, &picture);
        let wire = serde_json::to_string(&sent).unwrap();
        // Less this test's own subscriber; each socket has two (its loop and its revocation watch), the host's tasks the rest.
        let (bus_subscribers, frame_subscribers) = (s.events.receiver_count() - 1, s.frames.receiver_count());
        s.emit(sent);
        for ws in [&mut owner, &mut expiring_ws, &mut revoked_ws] {
            let (got, _) = drain(ws, Duration::from_millis(300)).await;
            assert_eq!(got, vec![wire.clone()], "each of the owner's live tokens gets the event as before, byte for byte");
        }
        for ws in [&mut other_ws, &mut shell_ws] {
            assert_eq!(frames_in(&drain(ws, Duration::from_millis(150)).await.0), 0, "only the owning app sees frames");
        }
        while let Ok(ev) = global.try_recv() {
            assert_ne!(ev.kind, crate::state::FRAME_EVENT, "frames stay off the global bus");
        }
        // Before, each subscriber of the global bus deep-copied the picture and the shell was sent it too.
        println!(
            "one {}-byte frame: was {bus_subscribers} deep copies on the global bus, 4 serialisations and sends (3 owner + shell); now 1 serialisation, {frame_subscribers} Arc clones (app sockets), 3 owner sends",
            wire.len()
        );

        // Revocation: the socket closes without the picture, whichever of its checks sees it first.
        s.store.token_delete(&crate::state::hash_token(&revoked)).unwrap();
        s.emit(frame(2, "after-revoke"));
        let (got, closed) = drain(&mut revoked_ws, Duration::from_millis(1500)).await;
        assert!(closed && frames_in(&got) == 0, "revoked: {got:?}");
        let (got, closed) = drain(&mut expiring_ws, Duration::from_millis(200)).await;
        assert!(!closed && frames_in(&got) == 1, "the app's other tokens are untouched: {got:?}");

        // Expiry: past its end the token gets no more pictures.
        tokio::time::sleep_until(minted + Duration::from_millis(2_100)).await;
        s.emit(frame(3, "after-expiry"));
        let (got, closed) = drain(&mut expiring_ws, Duration::from_millis(1500)).await;
        assert!(closed && frames_in(&got) == 0, "expired: {got:?}");

        // The live owner keeps getting frames.
        assert_eq!(frames_in(&drain(&mut owner, Duration::from_millis(300)).await.0), 2);
        host.stop().await.unwrap();
    }

    #[test]
    fn nobody_listening_costs_no_serialisation() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().build().unwrap().state;
        let mut global = state.events.subscribe();
        state.emit(frame(1, "unseen"));
        assert!(global.try_recv().is_err(), "not on the global bus");
        let mut frames = state.frames.subscribe();
        state.emit(frame(2, "seen"));
        assert!(frames.try_recv().unwrap().text.as_str().contains("\"seen\""));
    }

    /// The host's delivery counts a Relay session's open event stream (full or read-only) as a remote reader while it
    /// is open; the local shell's stream is not counted.
    #[tokio::test]
    async fn a_relay_sessions_event_stream_is_a_remote_reader_while_open() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().serve().await.unwrap();
        let d = host.delivery();
        // The claims a Relay session's token carries (relay/sessions.rs `mint`).
        let epoch = host.state.relay.session_epoch();
        let mint = |id: &str, scope: &str| {
            let meta = serde_json::json!({ "relay": true, "relayScope": scope, "relaySession": id, "relayEpoch": epoch });
            host.state.mint_token(TokenKind::Shell, None, None, meta, Some(60_000)).unwrap().0
        };
        let (full, read_only) = (mint("mrs_full", "full"), mint("mrs_ro", "read-only"));
        let _shell = open(host.addr, &host.shell_token).await;
        assert_eq!(d.remote_readers(), 0, "the local shell is not a remote reader");
        let ro_ws = open(host.addr, &read_only).await;
        assert_eq!(d.remote_readers(), 1, "a read-only session's stream counts once open");
        let full_ws = open(host.addr, &full).await;
        assert_eq!(d.remote_readers(), 2, "a full session's stream counts once open");
        // Dropped connections, not polite closes: the count must not leak.
        for (ws, left) in [(full_ws, 1), (ro_ws, 0)] {
            drop(ws);
            tokio::time::timeout(Duration::from_secs(10), async {
                while d.remote_readers() != left {
                    tokio::task::yield_now().await;
                }
            })
            .await
            .expect("lowered when the stream ends");
        }
        host.stop().await.unwrap();
    }
}
