//! WebSockets: events (CONTRACT § 7) and PTY I/O.

use crate::auth::Caller;
use crate::backends::PtyInput;
use crate::error::{err, ApiResult};
use crate::state::S;
use crate::{apps, dispatch};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::response::Response;
use mini_contract::{Actor, ErrorCode, Event};
use mini_store::TokenKind;
use tokio::sync::broadcast::error::RecvError;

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
                "context.changed" => true,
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

pub async fn events(State(s): State<S>, caller: Caller, ws: WebSocketUpgrade) -> Response {
    ws.on_upgrade(move |socket| events_loop(s, caller, socket))
}

async fn events_loop(s: S, caller: Caller, mut socket: WebSocket) {
    let mut rx = s.events.subscribe();
    let hello = Event::new("hello", serde_json::json!({ "actor": caller.actor }));
    if socket.send(Message::Text(serde_json::to_string(&hello).unwrap_or_default().into())).await.is_err() {
        return;
    }
    loop {
        tokio::select! {
            ev = rx.recv() => match ev {
                Ok(ev) => {
                    if !visible(&caller, &ev) {
                        continue;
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
        // Tokens can be revoked while connected (uninstall/disable/agent revoke).
        if !caller.is_user() && s.store.token_lookup(&caller.token_hash).ok().flatten().is_none() {
            break;
        }
    }
    let _ = socket.send(Message::Close(None)).await;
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
    let (input, mut output, scrollback) = pty.attach(&id).ok_or_else(|| err(ErrorCode::NotFound, "No such terminal session."))?;
    Ok(ws.on_upgrade(move |mut socket| async move {
        if !scrollback.is_empty() && socket.send(Message::Binary(scrollback.into())).await.is_err() {
            return;
        }
        loop {
            tokio::select! {
                out = output.recv() => match out {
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
                        let parsed: Option<serde_json::Value> = serde_json::from_str(t.as_str()).ok();
                        let resize = parsed.as_ref().filter(|v| v["type"] == "resize").and_then(|v| {
                            Some((v["cols"].as_u64()? as u16, v["rows"].as_u64()? as u16))
                        });
                        let ev = match resize {
                            Some((cols, rows)) => PtyInput::Resize { cols: cols.clamp(1, 1000), rows: rows.clamp(1, 1000) },
                            None => PtyInput::Data(t.as_bytes().to_vec()),
                        };
                        if input.send(ev).is_err() { break; }
                    }
                    Some(Ok(Message::Ping(p))) => { let _ = socket.send(Message::Pong(p)).await; }
                    Some(Ok(_)) => {}
                    Some(Err(_)) | None => break,
                },
            }
        }
        let _ = socket.send(Message::Close(None)).await;
    }))
}
