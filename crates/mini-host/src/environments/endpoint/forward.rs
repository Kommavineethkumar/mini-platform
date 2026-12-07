//! Forwarding a window's request over the link: the request head with the window's bearer
//! swapped for the session's, the body streamed up, and the response (or the socket upgrade)
//! streamed back with any header that would carry a token dropped.

use super::{same_token, stopped, target_without_token, Inner, LOCAL_HEADERS};
use crate::relay::link::{
    head_too_large,
    server::{forwarded, head_headers, pump},
    LinkError, LinkStream, ReqHead, ResHead, Upload,
};
use axum::{
    body::{Body, Bytes},
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        FromRequestParts, Request,
    },
    http::{request::Parts, HeaderMap, HeaderName, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use futures_util::{Sink, SinkExt, Stream, StreamExt};
use std::{io, sync::Arc};
use tokio::{sync::watch, time::Instant};
use tokio_tungstenite::tungstenite;

/// The answer for a link that could not carry the request. No error text: it is the link's.
fn link_failure(error: LinkError) -> Response {
    match error {
        LinkError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "The environment is not connected.",
        )
            .into_response(),
        LinkError::Closed | LinkError::Reset(_) => (
            StatusCode::BAD_GATEWAY,
            "The link to the environment failed.",
        )
            .into_response(),
    }
}

fn too_large() -> Response {
    (
        StatusCode::REQUEST_HEADER_FIELDS_TOO_LARGE,
        "The request's headers are too large for the link.",
    )
        .into_response()
}

/// Forwards the request as one link stream, carrying `token` (or, for the window token, the
/// session's) as its bearer.
pub(super) async fn forward(
    inner: Arc<Inner>,
    request: Request,
    token: String,
    websocket: bool,
) -> Response {
    // One bound for the whole wait on the link: for the session and then for the stream.
    let deadline = Instant::now() + inner.open_wait;
    let (mut parts, body) = request.into_parts();
    let upgrade = if websocket {
        match WebSocketUpgrade::from_request_parts(&mut parts, &()).await {
            Ok(upgrade) => Some(upgrade),
            Err(rejection) => return rejection.into_response(),
        }
    } else {
        None
    };
    let Some(mut head) = head(&parts, websocket) else {
        return (
            StatusCode::BAD_REQUEST,
            "The request target cannot be read.",
        )
            .into_response();
    };
    head.headers
        .push(("authorization".to_owned(), format!("Bearer {token}")));
    // Before waiting for the link: a head over a frame cannot be sent however long it waits.
    if head_too_large(&head) {
        return too_large();
    }
    let mut secrets = vec![inner.window_token.clone()];
    if same_token(&token, &inner.window_token) {
        let session = match inner.link.session_by(deadline).await {
            Ok(session) => session,
            Err(error) => return link_failure(error),
        };
        if let Some(bearer) = head.headers.last_mut() {
            bearer.1 = format!("Bearer {session}");
        }
        if head_too_large(&head) {
            return too_large();
        }
        secrets.push(session);
    }
    let stream = match inner.link.open_by(head, deadline).await {
        Ok(stream) => stream,
        Err(error) => return link_failure(error),
    };
    if let Some(upgrade) = upgrade {
        return socket(inner, stream, upgrade, &secrets).await;
    }
    forward_http(&inner, stream, body, &secrets).await
}

/// The link head for a request: its method, target and headers, less the endpoint's own.
fn head(parts: &Parts, websocket: bool) -> Option<ReqHead> {
    let path = if websocket {
        target_without_token(&parts.uri)?
    } else {
        parts.uri.path_and_query().map_or_else(
            || parts.uri.path().to_owned(),
            |target| target.as_str().to_owned(),
        )
    };
    let headers = head_headers(&parts.headers)
        .into_iter()
        .filter(|(name, _)| !LOCAL_HEADERS.contains(&name.as_str()))
        .collect();
    Some(ReqHead {
        method: parts.method.as_str().to_owned(),
        path,
        headers,
        ws: websocket,
    })
}

/// Relay a request and allow the server to answer while the window is still producing its body.
async fn forward_http(
    inner: &Inner,
    mut stream: LinkStream,
    body: Body,
    secrets: &[String],
) -> Response {
    let mut body = body.into_data_stream();
    let head = loop {
        let chunk = tokio::select! {
            head = stream.response() => break head,
            chunk = body.next() => chunk,
        };
        match chunk {
            // The head is looked for while the chunk waits for credit, too.
            Some(Ok(bytes)) => match stream.send_or_response(bytes).await {
                Ok(Upload::Sent) => {}
                Ok(Upload::Answered(head)) => break Ok(head),
                Err(error) => break Err(error),
            },
            Some(Err(_)) => {
                stream.reset("the window's request body failed");
                return (
                    StatusCode::BAD_REQUEST,
                    "The request body could not be read.",
                )
                    .into_response();
            }
            None => {
                stream.end();
                break stream.response().await;
            }
        }
    };
    match head {
        Ok(head) => respond(inner, stream, head, secrets),
        Err(error) => link_failure(error),
    }
}

/// The server's response, its body streamed from the link as the window reads it.
fn respond(inner: &Inner, stream: LinkStream, head: ResHead, secrets: &[String]) -> Response {
    let Some(status) = StatusCode::from_u16(head.status)
        .ok()
        .filter(|status| !status.is_informational())
    else {
        return (
            StatusCode::BAD_GATEWAY,
            "The environment's answer was malformed.",
        )
            .into_response();
    };
    let mut response = Response::new(response_body(stream, inner.stop.clone()));
    *response.status_mut() = status;
    *response.headers_mut() = response_headers(inner, head.headers, secrets);
    response
}

/// The response headers the window may see: the connection's and `Set-Cookie` dropped, the
/// server's origins in `Content-Security-Policy` and `Location` made this endpoint's, and any
/// header that would carry a token dropped.
pub(super) fn response_headers(
    inner: &Inner,
    headers: Vec<(String, String)>,
    secrets: &[String],
) -> HeaderMap {
    let mut map = HeaderMap::new();
    for (name, value) in headers {
        if !forwarded(&name) || name.eq_ignore_ascii_case("set-cookie") {
            continue;
        }
        if secrets.iter().any(|secret| value.contains(secret.as_str())) {
            continue;
        }
        let rewritten = name.eq_ignore_ascii_case("content-security-policy")
            || name.eq_ignore_ascii_case("location");
        let value = if rewritten {
            inner.rewrite(&value)
        } else {
            value
        };
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_bytes(name.as_bytes()),
            HeaderValue::from_str(&value),
        ) {
            map.append(name, value);
        }
    }
    map
}

/// A response stream being read. Dropped before the server ended it (the window went away, or
/// the endpoint stopped), it resets the stream so the server stops sending.
struct Reading {
    stream: LinkStream,
    ended: bool,
}

impl Drop for Reading {
    fn drop(&mut self) {
        if !self.ended {
            self.stream.reset("the window stopped reading");
        }
    }
}

/// The body the window reads, pulled from the link one chunk at a time (the link's credit is the
/// back-pressure). It ends cleanly only on the server's end: a reset, a dropped link or the
/// endpoint stopping fails it, so the window never takes a cut body for a whole one.
fn response_body(stream: LinkStream, stop: watch::Receiver<bool>) -> Body {
    let reading = Reading {
        stream,
        ended: false,
    };
    let state = Some((reading, Box::pin(stopped(stop))));
    Body::from_stream(futures_util::stream::unfold(state, |state| async move {
        let (mut reading, mut stop) = state?;
        tokio::select! {
            chunk = reading.stream.recv() => match chunk {
                Some(Ok(bytes)) => Some((Ok::<Bytes, io::Error>(bytes), Some((reading, stop)))),
                Some(Err(_)) => Some((Err(io::Error::other("the link to the environment failed")), None)),
                None => {
                    reading.ended = true;
                    None
                }
            },
            () = &mut stop => Some((Err(io::Error::other("the endpoint closed")), None)),
        }
    }))
}

/// Answers a socket stream: the server's refusal as it is, or the upgrade, after which messages
/// are pumped both ways until either side closes or the endpoint stops.
async fn socket(
    inner: Arc<Inner>,
    mut stream: LinkStream,
    upgrade: WebSocketUpgrade,
    secrets: &[String],
) -> Response {
    let head = match stream.response().await {
        Ok(head) => head,
        Err(error) => return link_failure(error),
    };
    if head.status != StatusCode::SWITCHING_PROTOCOLS.as_u16() {
        stream.end();
        return respond(&inner, stream, head, secrets);
    }
    let protocol = head
        .headers
        .iter()
        .find(|(name, _)| name.eq_ignore_ascii_case("sec-websocket-protocol"))
        .map(|(_, protocol)| protocol.clone());
    let upgrade = match protocol {
        Some(protocol) => upgrade.protocols([protocol]),
        None => upgrade,
    };
    // A failed upgrade drops the stream unended, which resets it.
    upgrade.on_upgrade(move |window| async move {
        let stop = inner.stop.clone();
        tokio::select! {
            () = pump(adapt(window), stream, &inner.budget) => {}
            () = stopped(stop) => {}
        }
    })
}

/// The window's socket, speaking the messages [`pump`] relays.
fn adapt(
    window: WebSocket,
) -> impl Sink<tungstenite::Message, Error = axum::Error>
       + Stream<Item = Result<tungstenite::Message, axum::Error>>
       + Send {
    window
        .with(|message| futures_util::future::ready(to_window(message)))
        .map(|message| message.map(from_window))
}

fn to_window(message: tungstenite::Message) -> Result<Message, axum::Error> {
    Ok(match message {
        tungstenite::Message::Text(text) => Message::Text(text.as_str().into()),
        tungstenite::Message::Binary(bytes) => Message::Binary(bytes),
        tungstenite::Message::Ping(bytes) => Message::Ping(bytes),
        tungstenite::Message::Pong(bytes) => Message::Pong(bytes),
        tungstenite::Message::Close(_) => Message::Close(None),
        tungstenite::Message::Frame(_) => {
            return Err(axum::Error::new("raw frames are not relayed"))
        }
    })
}

fn from_window(message: Message) -> tungstenite::Message {
    match message {
        Message::Text(text) => tungstenite::Message::Text(text.as_str().into()),
        Message::Binary(bytes) => tungstenite::Message::Binary(bytes),
        Message::Ping(bytes) => tungstenite::Message::Ping(bytes),
        Message::Pong(bytes) => tungstenite::Message::Pong(bytes),
        Message::Close(_) => tungstenite::Message::Close(None),
    }
}
