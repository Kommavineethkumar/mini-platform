//! `/_relay/link`: the server end of the link. A remote Mini opens it with its relay session's token; each stream it
//! opens is one request against this host's guarded router, made as that session, exactly as the same request over
//! the tunnel would be (Host, Origin, bearer, read-only, surface and instance checks all run per stream). Socket
//! streams (`ws: true`) dial this host's own gateway port, so they pass the same guard as a socket opened through the
//! tunnel. The link closes with `4401` once the session is no longer valid.
use super::{
    hello_message, local_hello, mux, read_hello, ws_encode, LinkStream, ReqHead, ResHead, Role, WsDecoder, WsMessage,
    FRAME_MAX, LINK_PROTOCOL, MESSAGE_MAX, WS_MESSAGE_MAX,
};
use crate::{
    relay::rpc::{self, socket_caller, Rpc},
    state::S,
};
use axum::{
    body::{Body, Bytes},
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, Request, State,
    },
    http::{header, HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    Extension, Router,
};
use futures_util::{SinkExt, StreamExt};
use std::{
    net::SocketAddr,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::{
    sync::{mpsc, oneshot},
    task::JoinSet,
};
use tokio_tungstenite::tungstenite::{self, client::IntoClientRequest};
use tower::ServiceExt;

/// How long the peer has to send its hello once the socket is open.
const HELLO_LIMIT: Duration = Duration::from_secs(5);
/// How long a socket stream's dial to the gateway may take.
const DIAL_LIMIT: Duration = Duration::from_secs(10);
/// Largest link message accepted: a packed message is at most `MESSAGE_MAX` bytes of frames before deflate, and
/// deflate grows incompressible input by well under this margin.
const LINK_MESSAGE_MAX: usize = 2 * MESSAGE_MAX;
/// Link messages buffered between the socket and the multiplexer, each way.
const TRANSPORT_DEPTH: usize = 8;
/// Request body chunks buffered between a stream and the handler reading them.
const BODY_DEPTH: usize = 4;
/// Close code for a peer this host cannot talk to; the reason names what differs (`protocol` or `api`).
const CLOSE_MISMATCH: u16 = 4406;
/// Close code for a link whose session ended.
const CLOSE_SESSION_ENDED: u16 = 4401;

/// Headers that describe one connection, not the request, plus `Content-Length`: the link frames bodies itself.
const CONNECTION_HEADERS: [&str; 10] = [
    "connection",
    "content-length",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "proxy-connection",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

/// The fixed answer to a stream request whose credential is not the link's own session or one minted under it.
pub(crate) const NOT_THE_LINKS_SESSION: &str = "This request's credential is not this link's session.";

/// What every stream on one link carries, fixed at upgrade: the public request metadata of the socket.
struct Ctx {
    inner: Router,
    state: S,
    /// The link's relay session: every credential a stream carries must belong to it.
    session: String,
    /// The link's session is read-only: so is every request over it, whichever of its credentials it carries.
    read_only: bool,
    /// The hash of the credential the link was opened with. A request dispatched over the link stops once it is no
    /// longer valid, whether or not the link is still there.
    hash: String,
    host: HeaderValue,
    origin: Option<HeaderValue>,
    user_agent: Option<HeaderValue>,
    connect: Option<ConnectInfo<SocketAddr>>,
    gateway_port: Option<u16>,
    /// Bytes of socket messages being reassembled, across all of the link's socket streams.
    reassembling: Reassembly,
}

/// The link's budget for partly arrived socket messages. A single message may use all of it (the gateway's own
/// sockets accept up to `WS_MESSAGE_MAX`); what the budget stops is one peer holding a message's worth per stream.
#[derive(Default)]
pub(crate) struct Reassembly {
    held: AtomicUsize,
}

impl Reassembly {
    /// One whole message at the cap, plus the start of the next one in the same chunk.
    const MAX: usize = WS_MESSAGE_MAX + FRAME_MAX;

    fn take(&self, bytes: usize) -> bool {
        self.held
            .try_update(Ordering::AcqRel, Ordering::Acquire, |held| {
                held.checked_add(bytes).filter(|&total| total <= Self::MAX)
            })
            .is_ok()
    }

    fn give_back(&self, bytes: usize) {
        self.held.fetch_sub(bytes, Ordering::AcqRel);
    }
}

/// A socket stream's share of [`Reassembly`], returned when the stream's pump ends or is aborted.
struct Held<'a> {
    budget: &'a Reassembly,
    bytes: usize,
}

impl Held<'_> {
    /// Tracks the decoder's buffer: takes what it grew by, returns what it shrank by. False if the link's budget
    /// cannot cover the growth.
    fn track(&mut self, buffered: usize) -> bool {
        if buffered > self.bytes {
            if !self.budget.take(buffered - self.bytes) {
                return false;
            }
        } else {
            self.budget.give_back(self.bytes - buffered);
        }
        self.bytes = buffered;
        true
    }
}

impl Drop for Held<'_> {
    fn drop(&mut self) {
        self.budget.give_back(self.bytes);
    }
}

/// `GET /_relay/link`. The guard has already checked the upgrade; this repeats the socket checks `/_relay/rpc` makes
/// and only accepts a relay session's own token (not one minted under it, such as an app's), dialled by a remote
/// Mini rather than from a browser page: with no fetch metadata, or with this server's own page's (`same-origin` /
/// `none`). A link reads every app's files, so no app frame or other site may open one.
pub(in crate::relay) async fn upgrade(
    State(rpc): State<Rpc>,
    ws: WebSocketUpgrade,
    uri: Uri,
    headers: HeaderMap,
    connect: Option<Extension<ConnectInfo<SocketAddr>>>,
) -> Response {
    let socket = match socket_caller(&rpc.state, &uri, &headers) {
        Ok(socket) => socket,
        Err(status) => return status.into_response(),
    };
    let Some(session) = socket.caller.relay_session.clone() else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let own_session = rpc::socket_token(&uri, &headers).is_some_and(|token| {
        rpc.state.relay.sessions.lock().unwrap().get(&rpc.state, token).is_some_and(|s| s.metadata.id == session)
    });
    if !own_session || crate::grants::asker(&headers) == crate::grants::Asker::Foreign {
        return StatusCode::FORBIDDEN.into_response();
    }
    let ctx = Arc::new(Ctx {
        inner: rpc.inner,
        state: rpc.state.clone(),
        session,
        read_only: socket.caller.read_only,
        hash: socket.caller.token_hash.clone(),
        host: socket.host,
        origin: socket.origin,
        user_agent: socket.user_agent,
        connect: connect.map(|c| c.0),
        gateway_port: rpc.state.relay.gateway_port(),
        reassembling: Reassembly::default(),
    });
    let (state, hash) = (rpc.state, socket.caller.token_hash);
    ws.max_message_size(LINK_MESSAGE_MAX)
        .max_frame_size(LINK_MESSAGE_MAX)
        .on_upgrade(move |socket| serve(socket, state, hash, ctx))
}

async fn serve(mut socket: WebSocket, state: S, hash: String, ctx: Arc<Ctx>) {
    if rpc::send_message(&mut socket, Message::Binary(hello_message(local_hello()).into())).await.is_err() {
        return;
    }
    let peer = match tokio::time::timeout(HELLO_LIMIT, socket.recv()).await {
        Ok(Some(Ok(Message::Binary(message)))) => read_hello(&message),
        _ => None,
    };
    let Some(peer) = peer else {
        return rpc::close(&mut socket, 1002, "hello").await;
    };
    if peer.protocol != LINK_PROTOCOL {
        return rpc::close(&mut socket, CLOSE_MISMATCH, "protocol").await;
    }
    if peer.api != mini_contract::HOST_API_VERSION {
        return rpc::close(&mut socket, CLOSE_MISMATCH, "api").await;
    }

    let (outbound_tx, outbound_rx) = mpsc::channel(TRANSPORT_DEPTH);
    let (inbound_tx, inbound_rx) = mpsc::channel(TRANSPORT_DEPTH);
    let (close_tx, close_rx) = oneshot::channel();
    let transport = tokio::spawn(carry(socket, outbound_rx, inbound_tx, close_rx));
    let (handle, mut incoming) = mux::spawn(Transport::new(outbound_tx, inbound_rx), Role::Server);

    let revoked = crate::auth::wait_until_invalid(&state, &hash);
    tokio::pin!(revoked);
    let mut close_tx = Some(close_tx);
    let mut streams = JoinSet::new();
    loop {
        tokio::select! {
            biased;
            _ = &mut revoked => {
                if let Some(close) = close_tx.take() {
                    let _ = close.send((CLOSE_SESSION_ENDED, "Relay session ended."));
                }
                break;
            }
            _ = handle.closed() => break,
            accepted = incoming.accept() => match accepted {
                Some((head, stream)) => {
                    streams.spawn(serve_stream(ctx.clone(), head, stream));
                }
                None => break,
            },
            Some(_) = streams.join_next(), if !streams.is_empty() => {}
        }
    }
    // A closed link stops the stream tasks; requests already dispatched run on until they finish or the session is
    // revoked, each watching the session itself (see `serve_http`).
    streams.abort_all();
    handle.close();
    drop((handle, incoming));
    let _ = transport.await;
}

/// The multiplexer's transport: whole link messages over two channels, which [`carry`] joins to the socket.
struct Transport {
    sink: std::pin::Pin<Box<dyn futures_util::Sink<Vec<u8>, Error = String> + Send>>,
    rx: mpsc::Receiver<Vec<u8>>,
}

impl Transport {
    fn new(tx: mpsc::Sender<Vec<u8>>, rx: mpsc::Receiver<Vec<u8>>) -> Self {
        let sink = futures_util::sink::unfold(tx, |tx, message: Vec<u8>| async move {
            tx.send(message).await.map_err(|_| "the link socket closed".to_string())?;
            Ok::<_, String>(tx)
        });
        Self { sink: Box::pin(sink), rx }
    }
}

impl futures_util::Sink<Vec<u8>> for Transport {
    type Error = String;
    fn poll_ready(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), String>> {
        self.sink.as_mut().poll_ready(cx)
    }
    fn start_send(mut self: std::pin::Pin<&mut Self>, item: Vec<u8>) -> Result<(), String> {
        self.sink.as_mut().start_send(item)
    }
    fn poll_flush(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), String>> {
        self.sink.as_mut().poll_flush(cx)
    }
    fn poll_close(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<Result<(), String>> {
        self.sink.as_mut().poll_close(cx)
    }
}

impl futures_util::Stream for Transport {
    type Item = Result<Vec<u8>, String>;
    fn poll_next(mut self: std::pin::Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<Option<Self::Item>> {
        self.rx.poll_recv(cx).map(|message| message.map(Ok))
    }
}

/// Joins the socket to the multiplexer's channels until either ends, or closes it with the code it is asked to.
async fn carry(
    mut socket: WebSocket,
    mut outbound: mpsc::Receiver<Vec<u8>>,
    inbound: mpsc::Sender<Vec<u8>>,
    mut close: oneshot::Receiver<(u16, &'static str)>,
) {
    let mut can_close = true;
    loop {
        tokio::select! {
            biased;
            asked = &mut close, if can_close => match asked {
                Ok((code, reason)) => return rpc::close(&mut socket, code, reason).await,
                Err(_) => can_close = false,
            },
            message = outbound.recv() => match message {
                Some(message) => {
                    if rpc::send_message(&mut socket, Message::Binary(message.into())).await.is_err() {
                        return;
                    }
                }
                None => return rpc::close(&mut socket, 1000, "").await,
            },
            frame = socket.recv() => match frame {
                Some(Ok(Message::Binary(message))) => {
                    if inbound.send(message.to_vec()).await.is_err() {
                        return;
                    }
                }
                Some(Ok(Message::Text(_))) => return rpc::close(&mut socket, 1003, "Binary messages only.").await,
                Some(Ok(Message::Ping(_) | Message::Pong(_))) => {}
                Some(Ok(Message::Close(_)) | Err(_)) | None => return,
            },
        }
    }
}

async fn serve_stream(ctx: Arc<Ctx>, head: ReqHead, mut stream: LinkStream) {
    if let Err(refusal) = admit(&ctx, &head) {
        return refuse(&mut stream, refusal).await;
    }
    if head.ws {
        serve_socket(&ctx, head, stream).await;
    } else {
        serve_http(&ctx, head, stream).await;
    }
}

/// Why a stream request is answered `403` without being dispatched.
#[derive(Debug, PartialEq)]
enum Refusal {
    /// It carries a live credential that is not the link's session or one minted under it.
    NotTheLinks,
    /// The link's session is read-only and the request is not.
    ReadOnly,
}

/// Holds a stream request to the link's own session. Every live credential it carries (a bearer, a `?token=`, the
/// relay cookie) must be the link's session itself or a token minted under it. A request with none, or with one that
/// is no live credential at all (the host and the gateway both treat it as absent, and the server answers `401`),
/// goes on as it is, for the host's routes to decide. Over a read-only link, every request is held to read-only.
fn admit(ctx: &Ctx, head: &ReqHead) -> Result<(), Refusal> {
    let foreign = |token: &str| {
        crate::auth::resolve(&ctx.state, token).is_ok_and(|caller| caller.relay_session.as_deref() != Some(ctx.session.as_str()))
    };
    if credentials(head).iter().any(|token| foreign(token)) {
        return Err(Refusal::NotTheLinks);
    }
    let path = head.path.split(['?', '#']).next().unwrap_or_default();
    let method = Method::from_bytes(head.method.as_bytes()).unwrap_or(Method::POST);
    if !ctx.read_only {
        return Ok(());
    }
    // Inside the API the read-only route list decides. Outside it a read-only link only reads, so a route added
    // there later cannot become a way to write.
    let allowed = if path.starts_with("/api/") || path == "/mcp" {
        crate::auth::read_only_route_allowed(&method, path)
    } else {
        matches!(method, Method::GET | Method::HEAD | Method::OPTIONS)
    };
    if allowed { Ok(()) } else { Err(Refusal::ReadOnly) }
}

/// Every credential a stream request carries, wherever the host or the gateway would read one: each
/// `Authorization` value (its bearer token, or the whole value for any other scheme), each `token` query parameter,
/// and each relay cookie. Query names and values are percent-decoded, as the gateway reads them.
fn credentials(head: &ReqHead) -> Vec<String> {
    let mut found = Vec::new();
    for (name, value) in &head.headers {
        if name.eq_ignore_ascii_case(header::AUTHORIZATION.as_str()) {
            let value = value.trim();
            let bearer = value
                .split_at_checked(7)
                .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer "))
                .map(|(_, token)| token.trim());
            found.push(bearer.unwrap_or(value).to_owned());
        } else if name.eq_ignore_ascii_case(header::COOKIE.as_str()) {
            found.extend(value.split(';').filter_map(|pair| pair.trim().strip_prefix("__Host-mini-relay=")).map(str::to_owned));
        }
    }
    let query = head.path.split_once('?').map(|(_, query)| query.split('#').next().unwrap_or_default());
    for pair in query.into_iter().flat_map(|query| query.split('&')) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        if crate::auth::percent_decode(key).eq_ignore_ascii_case("token") {
            found.push(crate::auth::percent_decode(value));
        }
    }
    found
}

/// Answers a refused stream request with `403` and its fixed body.
async fn refuse(stream: &mut LinkStream, refusal: Refusal) {
    let body = match refusal {
        Refusal::NotTheLinks => NOT_THE_LINKS_SESSION,
        Refusal::ReadOnly => "This remote session is read-only.",
    };
    let headers = vec![("content-type".to_owned(), "text/plain; charset=utf-8".to_owned())];
    if stream.respond(ResHead { status: StatusCode::FORBIDDEN.as_u16(), headers }).await.is_ok()
        && stream.send(Bytes::from_static(body.as_bytes())).await.is_ok()
    {
        stream.end();
    }
}

/// Whether a header named `name` (any case) describes the request rather than one connection.
pub(crate) fn forwarded(name: &str) -> bool {
    !CONNECTION_HEADERS.iter().any(|h| h.eq_ignore_ascii_case(name))
}

/// Headers the stream may set: not the connection's, and not the ones the socket fixed at upgrade.
fn stream_header(name: &str) -> bool {
    forwarded(name) && ![header::HOST, header::ORIGIN, header::USER_AGENT].iter().any(|h| h.as_str().eq_ignore_ascii_case(name))
}

/// A response's headers as the link carries them. Values that are not text cannot be carried and are left out.
pub(crate) fn head_headers(headers: &HeaderMap) -> Vec<(String, String)> {
    headers
        .iter()
        .filter(|(name, _)| forwarded(name.as_str()))
        .filter_map(|(name, value)| Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned())))
        .collect()
}

/// The stream's path as a request target: origin-form only, so a stream cannot name another host.
fn target(path: &str) -> Option<Uri> {
    path.starts_with('/').then(|| path.parse().ok()).flatten()
}

/// Answers with `status` and no body.
async fn answer(stream: &mut LinkStream, status: StatusCode) {
    if stream.respond(ResHead { status: status.as_u16(), headers: vec![] }).await.is_ok() {
        stream.end();
    }
}

async fn serve_http(ctx: &Ctx, head: ReqHead, mut stream: LinkStream) {
    let (body_tx, body_rx) = mpsc::channel(BODY_DEPTH);
    let Some(request) = build_request(ctx, &head, body_of(body_rx)) else {
        return answer(&mut stream, StatusCode::BAD_REQUEST).await;
    };
    let inner = ctx.inner.clone();
    let (state, hash) = (ctx.state.clone(), ctx.hash.clone());
    // As with an RPC call, a dispatched request is never cancelled by its stream or link going away: it runs to
    // completion. Only the revocation of the link's session stops it, which the request watches for itself, so it
    // is stopped even when the link has already gone.
    let mut response = tokio::spawn(async move {
        let revoked = crate::auth::wait_until_invalid(&state, &hash);
        tokio::select! {
            biased;
            () = revoked => None,
            Ok(response) = inner.oneshot(request) => Some(response),
        }
    });
    let mut body_tx = Some(body_tx);
    let response = loop {
        tokio::select! {
            done = &mut response => break done,
            chunk = stream.recv(), if body_tx.is_some() => {
                let Some(tx) = &body_tx else { continue };
                match chunk {
                    Some(Ok(bytes)) => {
                        // The handler stopped reading the body: nothing more of it is wanted.
                        if tx.send(BodyPart::Data(bytes)).await.is_err() {
                            body_tx = None;
                        }
                    }
                    // `recv` gives `None` only after the peer's `End`: the body is whole.
                    None => {
                        let _ = tx.send(BodyPart::End).await;
                        body_tx = None;
                    }
                    // A reset or a closed link: nobody can get the response, and the handler sees a failed body.
                    Some(Err(error)) => {
                        let _ = tx.send(BodyPart::Failed(std::io::Error::other(error.to_string()))).await;
                        return;
                    }
                }
            }
        }
    };
    let response = match response {
        Ok(Some(response)) => response,
        // The session was revoked: the link is closing, and nobody may have the answer.
        Ok(None) => return stream.reset("the link's session ended"),
        Err(_) => return answer(&mut stream, StatusCode::INTERNAL_SERVER_ERROR).await,
    };
    let (parts, body) = response.into_parts();
    let head = ResHead { status: parts.status.as_u16(), headers: head_headers(&parts.headers) };
    if stream.respond(head).await.is_err() {
        // The head did not fit in a frame (or the stream is gone, and this fails too).
        return answer(&mut stream, StatusCode::BAD_GATEWAY).await;
    }
    let mut body = body.into_data_stream();
    while let Some(chunk) = body.next().await {
        match chunk {
            Ok(bytes) if bytes.is_empty() => {}
            Ok(bytes) => {
                if stream.send(bytes).await.is_err() {
                    return;
                }
            }
            Err(_) => return stream.reset("the response body failed"),
        }
    }
    stream.end();
}

/// The request a stream makes: its method, path and own headers, with the socket's public `Host`, `Origin` and
/// `User-Agent`, as `rpc.rs` dispatches a call.
fn build_request(ctx: &Ctx, head: &ReqHead, body: Body) -> Option<Request> {
    let method = Method::from_bytes(head.method.as_bytes()).ok()?;
    let mut request = Request::builder().method(method).uri(target(&head.path)?).header(header::HOST, ctx.host.clone());
    for (name, value) in [(header::ORIGIN, &ctx.origin), (header::USER_AGENT, &ctx.user_agent)] {
        if let Some(value) = value {
            request = request.header(name, value.clone());
        }
    }
    for (name, value) in head.headers.iter().filter(|(name, _)| stream_header(name)) {
        request = request.header(name.as_str(), value.as_str());
    }
    let mut request = request.body(body).ok()?;
    if let Some(connect) = ctx.connect {
        request.extensions_mut().insert(connect);
    }
    if own_read(ctx, head) {
        request.extensions_mut().insert(LinkRead(()));
    }
    Some(request)
}

/// Marks a stream request that reads (`GET` / `HEAD`) with the link's own session token and nothing else. Only this
/// module can make one, and it travels as a request extension, never a header: no client can send it. The gateway
/// and the host serve a package file to such a request on its public path, with no grant and no redirect, because
/// the session (a paired Mini showing this server's shell) is the authority, as it is for an asset grant.
#[derive(Clone, Copy, Debug)]
pub(crate) struct LinkRead(());

fn own_read(ctx: &Ctx, head: &ReqHead) -> bool {
    let carried = credentials(head);
    matches!(head.method.as_str(), "GET" | "HEAD")
        && !carried.is_empty()
        && carried.iter().all(|token| crate::state::hash_token(token) == ctx.hash)
}

/// What a stream hands its request body.
enum BodyPart {
    Data(Bytes),
    /// The peer ended the stream: the body is whole.
    End,
    Failed(std::io::Error),
}

/// The body chunks a stream hands over, as a request body. It ends cleanly only on `BodyPart::End`. If the sender
/// goes away without one (the link dropped, the session was revoked and the stream task aborted), the body fails,
/// so a handler never takes a cut-off upload for a whole one. `Content-Length` is not passed through, so nothing
/// else would catch a short body.
fn body_of(rx: mpsc::Receiver<BodyPart>) -> Body {
    Body::from_stream(futures_util::stream::unfold(Some(rx), |rx| async move {
        let mut rx = rx?;
        match rx.recv().await {
            Some(BodyPart::Data(bytes)) => Some((Ok(bytes), Some(rx))),
            Some(BodyPart::End) => None,
            Some(BodyPart::Failed(error)) => Some((Err(error), None)),
            None => Some((Err(std::io::Error::other("the stream went away before its body ended")), None)),
        }
    }))
}

async fn serve_socket(ctx: &Ctx, head: ReqHead, mut stream: LinkStream) {
    let Some(port) = ctx.gateway_port else {
        return answer(&mut stream, StatusCode::SERVICE_UNAVAILABLE).await;
    };
    let Some(request) = socket_request(ctx, port, &head) else {
        return answer(&mut stream, StatusCode::BAD_REQUEST).await;
    };
    let upstream = match tokio::time::timeout(DIAL_LIMIT, tokio_tungstenite::connect_async(request)).await {
        Ok(Ok((upstream, response))) => {
            let headers = response
                .headers()
                .iter()
                .filter(|(name, _)| forwarded(name.as_str()) && *name != header::SEC_WEBSOCKET_ACCEPT)
                .filter_map(|(name, value)| Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned())))
                .collect();
            if stream.respond(ResHead { status: 101, headers }).await.is_err() {
                return;
            }
            upstream
        }
        Ok(Err(tungstenite::Error::Http(response))) => {
            return answer(&mut stream, response.status()).await;
        }
        _ => return answer(&mut stream, StatusCode::BAD_GATEWAY).await,
    };
    pump(upstream, stream, &ctx.reassembling).await;
}

/// The gateway request for a socket stream: the stream's headers, minus the handshake's own, and the socket's public
/// `Host`, `Origin` and `User-Agent`.
fn socket_request(ctx: &Ctx, port: u16, head: &ReqHead) -> Option<tungstenite::handshake::client::Request> {
    target(&head.path)?;
    let mut request = format!("ws://127.0.0.1:{port}{}", head.path).into_client_request().ok()?;
    let headers = request.headers_mut();
    for (name, value) in &head.headers {
        let handshake = name.len() > 14 && name[..14].eq_ignore_ascii_case("sec-websocket-");
        if !stream_header(name) || (handshake && !name.eq_ignore_ascii_case("sec-websocket-protocol")) {
            continue;
        }
        headers.append(HeaderName::from_bytes(name.as_bytes()).ok()?, HeaderValue::from_str(value).ok()?);
    }
    headers.insert(header::HOST, ctx.host.clone());
    for (name, value) in [(header::ORIGIN, &ctx.origin), (header::USER_AGENT, &ctx.user_agent)] {
        if let Some(value) = value {
            headers.insert(name, value.clone());
        }
    }
    Some(request)
}

/// Relays messages between a socket stream and its upstream socket until either side ends. The upstream is the
/// gateway's socket here, and the window's socket in the client's loopback endpoint.
pub(crate) async fn pump<U, E>(upstream: U, mut stream: LinkStream, budget: &Reassembly)
where
    U: futures_util::Sink<tungstenite::Message> + futures_util::Stream<Item = Result<tungstenite::Message, E>>,
{
    let (mut up_tx, mut up_rx) = upstream.split();
    let mut decoder = WsDecoder::new();
    let mut held = Held { budget, bytes: 0 };
    let mut peer_done = false;
    loop {
        tokio::select! {
            chunk = stream.recv(), if !peer_done => match chunk {
                Some(Ok(bytes)) => {
                    // The link's other socket streams may be holding part of the budget: past it, this stream ends.
                    if !held.track(decoder.buffered().saturating_add(bytes.len())) {
                        stream.reset("socket messages over the link's reassembly budget");
                        let _ = up_tx.close().await;
                        return;
                    }
                    decoder.push(&bytes);
                    loop {
                        let message = match decoder.next_message() {
                            Ok(Some(WsMessage::Text(text))) => tungstenite::Message::Text(text.into()),
                            Ok(Some(WsMessage::Binary(bytes))) => tungstenite::Message::Binary(bytes),
                            Ok(None) => {
                                // Only shrinks here, which always succeeds: hand back what the messages took.
                                held.track(decoder.buffered());
                                break;
                            }
                            Err(error) => {
                                stream.reset(&error.to_string());
                                let _ = up_tx.close().await;
                                return;
                            }
                        };
                        if up_tx.send(message).await.is_err() {
                            return stream.reset("the socket closed");
                        }
                    }
                }
                // The peer closed its side: close upstream and relay what it still sends until it closes too.
                None => {
                    peer_done = true;
                    let _ = up_tx.close().await;
                }
                Some(Err(_)) => {
                    let _ = up_tx.close().await;
                    return;
                }
            },
            message = up_rx.next() => {
                let message = match message {
                    Some(Ok(tungstenite::Message::Text(text))) => WsMessage::Text(text.as_str().to_owned()),
                    Some(Ok(tungstenite::Message::Binary(bytes))) => WsMessage::Binary(bytes),
                    Some(Ok(tungstenite::Message::Ping(_) | tungstenite::Message::Pong(_) | tungstenite::Message::Frame(_))) => continue,
                    Some(Ok(tungstenite::Message::Close(_))) | None => return stream.end(),
                    Some(Err(_)) => return stream.reset("the socket failed"),
                };
                let Ok(encoded) = ws_encode(&message) else {
                    let _ = up_tx.close().await;
                    return stream.reset("message too large");
                };
                if stream.send(encoded).await.is_err() {
                    let _ = up_tx.close().await;
                    return;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Hello, Incoming, LinkError, MuxHandle, PATH, WS_MESSAGE_MAX};
    use super::*;
    use crate::relay::{
        rpc::tests::{fixture, fixture_with, paired, Fixture, Socket, EVENTS_PATH, FIRST_EVENT, ORIGIN, UPLOAD_PATH},
        sessions::Scope,
    };
    use tungstenite::Message as Wire;

    /// Opens `/_relay/link` as a remote Mini would, without exchanging hellos.
    async fn dial(f: &Fixture, token: Option<&str>) -> Result<Socket, tungstenite::Error> {
        let query = token.map(|t| format!("?token={t}")).unwrap_or_default();
        let mut request = format!("ws://{}{PATH}{query}", f.addr).into_client_request().unwrap();
        request.headers_mut().insert("host", HeaderValue::from_static("relay.test"));
        request.headers_mut().insert("origin", HeaderValue::from_static(ORIGIN));
        tokio_tungstenite::connect_async(request).await.map(|(socket, _)| socket)
    }

    /// The next binary message, skipping control messages.
    async fn next_binary(socket: &mut Socket) -> Vec<u8> {
        loop {
            match socket.next().await.unwrap().unwrap() {
                Wire::Binary(bytes) => return bytes.to_vec(),
                Wire::Ping(_) | Wire::Pong(_) => {}
                other => panic!("expected a binary message, got {other:?}"),
            }
        }
    }

    /// Sends `hello` and returns the server's.
    async fn exchange(socket: &mut Socket, hello: Hello) -> Hello {
        socket.send(Wire::Binary(hello_message(hello).into())).await.unwrap();
        read_hello(&next_binary(socket).await).expect("the server's first message is its hello")
    }

    /// The close frame the server ends `socket` with, skipping link traffic.
    async fn close_of(socket: &mut Socket) -> (u16, String) {
        let wait = async {
            while let Some(message) = socket.next().await {
                if let Wire::Close(frame) = message.unwrap() {
                    let frame = frame.expect("a close code");
                    return (u16::from(frame.code), frame.reason.to_string());
                }
            }
            panic!("the socket ended without a close frame")
        };
        tokio::time::timeout(Duration::from_secs(5), wait).await.expect("the server closes the link")
    }

    struct Link {
        handle: MuxHandle,
        server: Hello,
        _incoming: Incoming,
    }

    /// A client end of the link, as Task 6 will build it.
    async fn link(f: &Fixture, token: &str) -> Link {
        let mut socket = dial(f, Some(token)).await.unwrap();
        let server = exchange(&mut socket, local_hello()).await;
        let io = socket
            .filter_map(|message| async move {
                match message {
                    Ok(Wire::Binary(bytes)) => Some(Ok(bytes.to_vec())),
                    Ok(_) => None,
                    Err(error) => Some(Err(error.to_string())),
                }
            })
            .with(|message: Vec<u8>| async move { Ok::<_, tungstenite::Error>(Wire::Binary(message.into())) })
            .sink_map_err(|error| error.to_string());
        let (handle, incoming) = mux::spawn(Box::pin(io), Role::Client);
        Link { handle, server, _incoming: incoming }
    }

    fn head(method: &str, path: &str, token: Option<&str>, ws: bool) -> ReqHead {
        let headers = token.map(|t| vec![("authorization".to_string(), format!("Bearer {t}"))]).unwrap_or_default();
        ReqHead { method: method.into(), path: path.into(), headers, ws }
    }

    /// One request through the link: status and the whole body.
    async fn request(link: &Link, head: ReqHead, body: &[u8]) -> (u16, Vec<u8>) {
        let mut stream = link.handle.open(head).await.unwrap();
        for chunk in body.chunks(64 * 1024) {
            stream.send(Bytes::copy_from_slice(chunk)).await.unwrap();
        }
        stream.end();
        let status = stream.response().await.unwrap().status;
        let mut out = Vec::new();
        while let Some(chunk) = stream.recv().await {
            out.extend_from_slice(&chunk.unwrap());
        }
        (status, out)
    }

    /// The same request over plain HTTP through the gateway, for comparison.
    async fn over_http(f: &Fixture, method: &str, path: &str, token: &str, body: &'static str) -> u16 {
        reqwest::Client::new()
            .request(method.parse().unwrap(), format!("http://{}{path}", f.addr))
            .header("host", "relay.test")
            .header("origin", ORIGIN)
            .header("content-type", "application/json")
            .bearer_auth(token)
            .body(body)
            .send()
            .await
            .unwrap()
            .status()
            .as_u16()
    }

    #[tokio::test]
    async fn hello_carries_protocol_api_version_and_shell_build() {
        let hello = local_hello();
        assert_eq!(hello.protocol, LINK_PROTOCOL);
        assert_eq!(hello.api, mini_contract::HOST_API_VERSION);
        assert_eq!(hello.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(hello.shell_build, crate::assets::shell_build_id());
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        assert_eq!(link(&f, &session.token).await.server, hello);
    }

    #[tokio::test]
    async fn get_status_through_the_link_returns_200_and_the_relay_session() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let (status, body) = request(&link, head("GET", "/api/v1/status", Some(&session.token), false), b"").await;
        assert_eq!(status, 200);
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["relaySession"], session.metadata.id.as_str());
    }

    #[tokio::test]
    async fn a_request_without_a_bearer_token_gets_401() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        assert_eq!(request(&link, head("GET", "/api/v1/status", None, false), b"").await.0, 401);
    }

    #[tokio::test]
    async fn api_v1_relay_is_forbidden_through_the_link() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let (status, _) = request(&link, head("GET", "/api/v1/relay/sessions", Some(&session.token), false), b"").await;
        assert_eq!(status, 403);
    }

    #[tokio::test]
    async fn a_read_only_device_cannot_post_a_write_route() {
        let f = fixture().await;
        let session = paired(&f, Scope::ReadOnly);
        let link = link(&f, &session.token).await;
        let body = r#"{"panes":[],"mode":"2"}"#;
        let mut write = head("PUT", "/api/v1/layout", Some(&session.token), false);
        write.headers.push(("content-type".into(), "application/json".into()));
        let (status, _) = request(&link, write, body.as_bytes()).await;
        assert_eq!(status, 403);
        assert_eq!(status, over_http(&f, "PUT", "/api/v1/layout", &session.token, body).await);
    }

    #[tokio::test]
    async fn a_read_only_link_cannot_write_outside_the_api() {
        use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
        // No host route outside `/api/` and `/mcp` writes today; a route added there later is still held.
        let writes = Arc::new(AtomicUsize::new(0));
        let route = {
            let writes = writes.clone();
            axum::routing::post(move || async move {
                writes.fetch_add(1, SeqCst);
                "written"
            })
        };
        let f = fixture_with(|builder| builder.extra_routes(Router::new().route("/hook", route))).await;
        let read_only = paired(&f, Scope::ReadOnly);
        let link_ro = link(&f, &read_only.token).await;
        let (status, body) = request(&link_ro, head("POST", "/hook", Some(&read_only.token), false), b"").await;
        assert_eq!((status, body.as_slice()), (403, "This remote session is read-only.".as_bytes()));
        assert_eq!(writes.load(SeqCst), 0);
        // Reading outside the API is still allowed, and a full link may write.
        let (status, _) = request(&link_ro, head("GET", "/", Some(&read_only.token), false), b"").await;
        assert_ne!(status, 403);
        let full = paired(&f, Scope::Full);
        let link_full = link(&f, &full.token).await;
        let (status, _) = request(&link_full, head("POST", "/hook", Some(&full.token), false), b"").await;
        assert_eq!(status, 200);
        assert_eq!(writes.load(SeqCst), 1);
    }

    #[tokio::test]
    async fn an_event_stream_delivers_events_as_data_frames() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let mut stream = link.handle.open(head("GET", EVENTS_PATH, Some(&session.token), false)).await.unwrap();
        stream.end();
        let head = stream.response().await.unwrap();
        assert_eq!(head.status, 200);
        assert!(head.headers.iter().any(|(name, value)| name == "content-type" && value == "text/event-stream"));
        let first = tokio::time::timeout(Duration::from_secs(5), stream.recv()).await.expect("the first event arrives");
        assert_eq!(first.unwrap().unwrap(), FIRST_EVENT.as_bytes());
        // The stream stays open: the event arrived before any end.
        assert!(tokio::time::timeout(Duration::from_millis(200), stream.recv()).await.is_err());
    }

    /// A terminal that echoes its input.
    struct Echo {
        output: tokio::sync::broadcast::Sender<Vec<u8>>,
        input: tokio::sync::mpsc::UnboundedSender<crate::PtyInput>,
    }

    impl crate::PtyApi for Echo {
        fn attach(&self, _: &str) -> Option<crate::PtyAttachment> {
            Some((self.input.clone(), self.output.subscribe(), vec![]))
        }
    }

    /// The fixture with an echoing terminal at `/api/v1/ws/pty/test`.
    async fn echo_fixture() -> Fixture {
        let (input, mut input_rx) = tokio::sync::mpsc::unbounded_channel();
        let output = tokio::sync::broadcast::channel(16).0;
        let echo = output.clone();
        tokio::spawn(async move {
            while let Some(crate::PtyInput::Data(bytes)) = input_rx.recv().await {
                let _ = echo.send(bytes);
            }
        });
        fixture_with(|builder| builder.pty(Arc::new(Echo { output, input }))).await
    }

    #[tokio::test]
    async fn a_websocket_stream_echoes_through_the_link() {
        let f = echo_fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        assert!(echoes(&link, &session.token).await.contains("hi"));
    }

    /// Opens the echoing terminal over `link`, types `echo hi`, and returns the first output.
    async fn echoes(link: &Link, token: &str) -> String {
        let mut stream = link.handle.open(head("GET", "/api/v1/ws/pty/test", Some(token), true)).await.unwrap();
        assert_eq!(stream.response().await.unwrap().status, 101);
        stream.send(ws_encode(&WsMessage::Binary(Bytes::from_static(b"echo hi\n"))).unwrap()).await.unwrap();
        let mut decoder = WsDecoder::new();
        let heard = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if let Some(WsMessage::Binary(bytes)) = decoder.next_message().unwrap() {
                    return bytes;
                }
                decoder.push(&stream.recv().await.unwrap().unwrap());
            }
        })
        .await
        .expect("the terminal answers");
        String::from_utf8_lossy(&heard).into_owned()
    }

    #[tokio::test]
    async fn a_4_mib_upload_arrives_intact() {
        use sha2::Digest;
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let body: Vec<u8> = (0..4 * 1024 * 1024u32).map(|i| (i.wrapping_mul(2_654_435_761) >> 13) as u8).collect();
        let (status, stored) = request(&link, head("POST", UPLOAD_PATH, Some(&session.token), false), &body).await;
        assert_eq!(status, 200);
        assert_eq!(String::from_utf8(stored).unwrap(), hex::encode(sha2::Sha256::digest(&body)));
    }

    #[tokio::test]
    async fn protocol_2_is_refused_with_close_4406_protocol() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let mut socket = dial(&f, Some(&session.token)).await.unwrap();
        assert_eq!(exchange(&mut socket, Hello { protocol: 2, ..local_hello() }).await, local_hello());
        assert_eq!(close_of(&mut socket).await, (4406, "protocol".into()));
    }

    #[tokio::test]
    async fn another_api_is_refused_with_close_4406_api_but_another_build_is_accepted() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let mut socket = dial(&f, Some(&session.token)).await.unwrap();
        exchange(&mut socket, Hello { api: "v0".into(), ..local_hello() }).await;
        assert_eq!(close_of(&mut socket).await, (4406, "api".into()));

        let mut socket = dial(&f, Some(&session.token)).await.unwrap();
        exchange(&mut socket, Hello { version: "0.0.1".into(), shell_build: "other".into(), ..local_hello() }).await;
        // Accepted: the link stays up and the server's multiplexer starts pinging.
        assert!(!next_binary(&mut socket).await.is_empty());
    }

    #[tokio::test]
    async fn revoking_the_session_closes_the_link_with_4401() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let survivor = paired(&f, Scope::Full);
        let mut socket = dial(&f, Some(&session.token)).await.unwrap();
        exchange(&mut socket, local_hello()).await;
        let other = link(&f, &survivor.token).await;
        assert!(f.host.state.relay.sessions.lock().unwrap().revoke(&f.host.state, &session.metadata.id).unwrap());
        assert_eq!(close_of(&mut socket).await, (4401, "Relay session ended.".into()));
        // Only that session's link closes.
        let (status, _) = request(&other, head("GET", "/api/v1/status", Some(&survivor.token), false), b"").await;
        assert_eq!(status, 200);
    }

    #[tokio::test]
    async fn a_revocation_by_another_process_closes_the_link_within_1_2_s() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let mut socket = dial(&f, Some(&session.token)).await.unwrap();
        exchange(&mut socket, local_hello()).await;
        let other = mini_store::Store::open(f.host.state.store.path().unwrap()).unwrap();
        let revoked = std::time::Instant::now();
        assert!(other.token_delete(&crate::state::hash_token(&session.token)).unwrap());
        assert_eq!(close_of(&mut socket).await, (4401, "Relay session ended.".into()));
        let after = revoked.elapsed();
        println!("link closed {after:?} after an external revocation");
        assert!(after <= Duration::from_millis(1200), "the link outlived an external revocation: {after:?}");
    }

    #[tokio::test]
    async fn no_token_on_the_upgrade_gets_401_and_no_socket() {
        let f = fixture().await;
        match dial(&f, None).await {
            Err(tungstenite::Error::Http(response)) => assert_eq!(response.status(), 401),
            other => panic!("expected a refused upgrade, got {:?}", other.map(|_| ())),
        }
    }

    #[tokio::test]
    async fn a_closed_link_fails_its_streams() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let mut stream = link.handle.open(head("GET", EVENTS_PATH, Some(&session.token), false)).await.unwrap();
        stream.end();
        assert_eq!(stream.response().await.unwrap().status, 200);
        link.handle.close();
        let ended = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                match stream.recv().await {
                    Some(Ok(_)) => continue,
                    other => return other,
                }
            }
        });
        assert!(matches!(ended.await.unwrap(), Some(Err(LinkError::Closed))));
    }

    /// A test route that reads its body to the end and reports how that went.
    const CUT_PATH: &str = "/api/v1/test-cut-upload";

    /// How the `CUT_PATH` handler's body ended: cleanly or with an error, and the bytes read before that.
    #[derive(Debug)]
    struct BodyRead {
        clean: bool,
        bytes: usize,
    }

    /// The fixture with `CUT_PATH`, the bytes its handler has read so far, and each finished read.
    async fn cut_fixture() -> (Fixture, Arc<std::sync::atomic::AtomicUsize>, mpsc::UnboundedReceiver<BodyRead>) {
        use std::sync::atomic::{AtomicUsize, Ordering};
        let (tx, rx) = mpsc::unbounded_channel();
        let progress = Arc::new(AtomicUsize::new(0));
        let seen = progress.clone();
        let route = axum::routing::post(move |body: Body| async move {
            let mut data = body.into_data_stream();
            let mut bytes = 0;
            let clean = loop {
                match data.next().await {
                    Some(Ok(chunk)) => {
                        bytes += chunk.len();
                        seen.store(bytes, Ordering::SeqCst);
                    }
                    Some(Err(_)) => break false,
                    None => break true,
                }
            };
            let _ = tx.send(BodyRead { clean, bytes });
            StatusCode::OK
        });
        let f = fixture_with(|builder| builder.extra_routes(Router::new().route(CUT_PATH, route))).await;
        (f, progress, rx)
    }

    /// Starts an upload to `CUT_PATH` and returns once the handler has read part of it; the stream is not ended.
    async fn start_cut_upload(
        link: &Link,
        token: &str,
        progress: &std::sync::atomic::AtomicUsize,
    ) -> (LinkStream, usize) {
        let mut stream = link.handle.open(head("POST", CUT_PATH, Some(token), false)).await.unwrap();
        let sent = 256 * 1024;
        stream.send(Bytes::from(vec![7u8; sent])).await.unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            while progress.load(std::sync::atomic::Ordering::SeqCst) == 0 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("the handler starts reading the body");
        (stream, sent)
    }

    async fn finished_read(reads: &mut mpsc::UnboundedReceiver<BodyRead>) -> BodyRead {
        tokio::time::timeout(Duration::from_secs(5), reads.recv()).await.expect("the handler finishes").unwrap()
    }

    #[tokio::test]
    async fn an_upload_cut_off_by_a_link_drop_fails_the_request() {
        let (f, progress, mut reads) = cut_fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let (_stream, sent) = start_cut_upload(&link, &session.token, &progress).await;
        link.handle.close();
        let read = finished_read(&mut reads).await;
        assert!(!read.clean, "a body cut off by a dropped link must fail, got {read:?}");
        assert!(read.bytes <= sent, "{read:?}");
    }

    #[tokio::test]
    async fn an_upload_cut_off_by_revocation_stops_the_request() {
        let (f, progress, mut reads) = cut_fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let (_stream, _) = start_cut_upload(&link, &session.token, &progress).await;
        assert!(f.host.state.relay.sessions.lock().unwrap().revoke(&f.host.state, &session.metadata.id).unwrap());
        // The handler is stopped where it is: it never takes the body, whole or failed.
        tokio::time::pause();
        let read = tokio::time::timeout(Duration::from_secs(10), reads.recv()).await;
        assert!(read.is_err(), "a request over a revoked session ran on: {read:?}");
    }

    #[tokio::test]
    async fn an_upload_that_is_reset_fails_the_request_and_one_that_ends_is_whole() {
        let (f, progress, mut reads) = cut_fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let (mut stream, _) = start_cut_upload(&link, &session.token, &progress).await;
        stream.reset("cancelled");
        assert!(!finished_read(&mut reads).await.clean, "a reset stream's body must fail");

        let (status, _) = request(&link, head("POST", CUT_PATH, Some(&session.token), false), &[1u8; 100_000]).await;
        assert_eq!(status, 200);
        let read = finished_read(&mut reads).await;
        assert!(read.clean && read.bytes == 100_000, "{read:?}");
    }

    #[tokio::test]
    async fn a_socket_message_over_the_cap_resets_only_that_stream() {
        let f = echo_fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let mut big = link.handle.open(head("GET", "/api/v1/ws/pty/test", Some(&session.token), true)).await.unwrap();
        assert_eq!(big.response().await.unwrap().status, 101);
        // A binary message header announcing one byte over the cap; its body never needs to arrive.
        let mut header = vec![0x02];
        header.extend_from_slice(&(WS_MESSAGE_MAX as u32 + 1).to_be_bytes());
        big.send(Bytes::from(header)).await.unwrap();
        let ended = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                match big.recv().await {
                    Some(Ok(_)) => continue,
                    other => return other,
                }
            }
        });
        assert!(matches!(ended.await.unwrap(), Some(Err(LinkError::Reset(_)))));
        assert!(echoes(&link, &session.token).await.contains("hi"));
    }

    #[test]
    fn socket_streams_share_one_reassembly_budget_per_link() {
        let budget = Reassembly::default();
        let mut first = Held { budget: &budget, bytes: 0 };
        let mut second = Held { budget: &budget, bytes: 0 };
        // One whole message at the cap fits on its own.
        assert!(first.track(WS_MESSAGE_MAX + 5));
        assert!(!second.track(FRAME_MAX));
        // A refused growth takes nothing.
        assert_eq!(second.bytes, 0);
        // Shrinking hands bytes back to the other streams.
        assert!(first.track(1));
        assert!(second.track(FRAME_MAX));
        drop(first);
        assert_eq!(budget.held.load(Ordering::Acquire), FRAME_MAX);
        drop(second);
        assert_eq!(budget.held.load(Ordering::Acquire), 0);
    }

    /// A link request carrying `credential` where `place` names: a bearer header, a socket's `?token=`, or the
    /// relay cookie.
    fn carrying(method: &str, path: &str, credential: &str, place: &str) -> ReqHead {
        match place {
            "bearer" => head(method, path, Some(credential), false),
            "query" => head(method, &format!("{path}?token={credential}"), None, false),
            "cookie" => ReqHead {
                method: method.into(),
                path: path.into(),
                headers: vec![("cookie".into(), format!("__Host-mini-relay={credential}"))],
                ws: false,
            },
            _ => unreachable!("{place}"),
        }
    }

    /// Asserts a link request was refused as not the link's own, and that the host never ran it.
    async fn assert_refused(f: &Fixture, link: &Link, head: ReqHead) {
        let label = format!("{} {} {:?}", head.method, head.path, head.headers);
        let (status, body) = request(link, head, b"").await;
        assert_eq!(status, 403, "{label}");
        assert_eq!(body, NOT_THE_LINKS_SESSION.as_bytes(), "{label}");
        assert_eq!(f.hits.load(std::sync::atomic::Ordering::SeqCst), 0, "{label}");
    }

    /// An app token minted under `session`, as the host mints one for a view the session opens.
    fn app_token_of(f: &Fixture, session: &crate::relay::sessions::Session) -> String {
        let parent = serde_json::json!({ "parentToken": crate::state::hash_token(&session.token) });
        f.host.state.mint_token(mini_store::TokenKind::App, Some("dev.test.link"), None, parent, Some(60_000)).unwrap().0
    }

    #[tokio::test]
    async fn a_link_request_with_another_sessions_token_is_refused() {
        let f = fixture().await;
        let session = paired(&f, Scope::ReadOnly);
        let other = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let others_app = app_token_of(&f, &other);
        for credential in [other.token.as_str(), others_app.as_str()] {
            for place in ["bearer", "query", "cookie"] {
                assert_refused(&f, &link, carrying("POST", "/api/v1/dev/test-count", credential, place)).await;
            }
        }
        // Next to the link's own token, another credential is still another session's.
        let mut both = head("POST", "/api/v1/dev/test-count", Some(&session.token), false);
        both.headers.push(("cookie".into(), format!("__Host-mini-relay={}", other.token)));
        assert_refused(&f, &link, both).await;
    }

    #[tokio::test]
    async fn a_link_request_with_a_local_shell_token_is_refused() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let shell = f.host.shell_token.clone();
        assert_refused(&f, &link, head("POST", "/api/v1/dev/test-count", Some(&shell), false)).await;
        assert_refused(&f, &link, head("GET", "/api/v1/status", Some(&shell), false)).await;
    }

    #[tokio::test]
    async fn a_read_only_link_cannot_write_with_an_app_token_of_its_own_session() {
        let f = fixture().await;
        let session = paired(&f, Scope::ReadOnly);
        let link = link(&f, &session.token).await;
        let app = app_token_of(&f, &session);
        let (status, _) = request(&link, head("POST", "/api/v1/dev/test-count", Some(&app), false), b"{}").await;
        assert_eq!(status, 403);
        assert_eq!(f.hits.load(std::sync::atomic::Ordering::SeqCst), 0);
        let (status, _) = request(&link, head("GET", "/api/v1/status", Some(&app), false), b"").await;
        assert_eq!(status, 200);
    }

    #[tokio::test]
    async fn a_link_request_with_the_links_own_token_is_served() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let (status, _) = request(&link, head("POST", "/api/v1/dev/test-count", Some(&session.token), false), b"").await;
        assert_eq!(status, 200);
        assert_eq!(f.hits.load(std::sync::atomic::Ordering::SeqCst), 1);
        // The session's cookie authorizes resources, as over plain HTTP.
        let (status, _) = request(&link, carrying("GET", "/", &session.token, "cookie"), b"").await;
        assert_eq!(status, 200);
    }

    #[tokio::test]
    async fn an_app_token_minted_under_the_links_session_is_served() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        let app = app_token_of(&f, &session);
        let (status, _) = request(&link, head("POST", "/api/v1/dev/test-count", Some(&app), false), b"").await;
        assert_eq!(status, 200);
        assert_eq!(f.hits.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_request_in_flight_is_stopped_when_the_links_session_is_revoked() {
        use std::sync::atomic::Ordering::SeqCst;
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        // A route that takes two seconds; it counts when it starts and when it finishes.
        let mut stream = link.handle.open(head("PUT", "/api/v1/test-slow", Some(&session.token), false)).await.unwrap();
        stream.end();
        tokio::time::timeout(Duration::from_secs(5), async {
            while f.hits.load(SeqCst) == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the route started");
        assert!(f.host.state.relay.sessions.lock().unwrap().revoke(&f.host.state, &session.metadata.id).unwrap());
        // Paused time runs every timer due, the route's own included, without waiting for it.
        tokio::time::pause();
        tokio::time::sleep(Duration::from_secs(10)).await;
        assert_eq!(f.finished.load(SeqCst), 0, "the request ran on after revocation");
    }

    #[tokio::test]
    async fn a_request_outliving_its_link_is_stopped_when_the_session_is_revoked() {
        use std::sync::atomic::Ordering::SeqCst;
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        // A route that takes two seconds; it counts when it starts and when it finishes.
        let mut stream = link.handle.open(head("PUT", "/api/v1/test-slow", Some(&session.token), false)).await.unwrap();
        stream.end();
        tokio::time::timeout(Duration::from_secs(5), async {
            while f.hits.load(SeqCst) == 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .expect("the route started");
        // The link goes: its socket closes and the server's loop for it ends, leaving the request running with no
        // link around it. Nothing outside the loop shows that it has ended (it waits on the host's token signal,
        // which keeps no count), so it is given real time to. Were it still up at the revocation, it would stop the
        // request itself, and the assertion below would hold by that path instead.
        drop((stream, link));
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert!(f.host.state.relay.sessions.lock().unwrap().revoke(&f.host.state, &session.metadata.id).unwrap());
        // Paused time runs every timer due, the route's own included, without waiting for it.
        tokio::time::pause();
        tokio::time::sleep(Duration::from_secs(10)).await;
        assert_eq!(f.finished.load(SeqCst), 0, "the request ran on after its link was gone and its session revoked");
    }

    #[test]
    fn every_credential_a_stream_carries_is_found() {
        let carried = ReqHead {
            method: "GET".into(),
            path: "/api/v1/events?a=1&%74oKen=q%5F1&token=q2#token=not".into(),
            headers: vec![
                ("Authorization".into(), "bEaReR  b1 ".into()),
                ("authorization".into(), "Basic b2".into()),
                ("Cookie".into(), "x=1; __Host-mini-relay=c1;__Host-mini-relay=c2".into()),
                ("x-token".into(), "ignored".into()),
            ],
            ws: false,
        };
        assert_eq!(credentials(&carried), ["b1", "Basic b2", "c1", "c2", "q_1", "q2"]);
        assert!(credentials(&head("GET", "/api/v1/status", None, false)).is_empty());
    }

    /// An app file the link reads, and another installed app's file.
    const LINK_FILE: &str = "/apps/dev.test.link/1.0.0/main.js";
    const OTHER_FILE: &str = "/apps/dev.test.other/1.0.0/main.js";

    /// Installs `dev.test.link` and `dev.test.other` on the fixture's host. Each one's `main.js` names its app.
    /// The returned folder holds the installed files.
    fn install_apps(f: &Fixture) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        for id in ["dev.test.link", "dev.test.other"] {
            let app_dir = dir.path().join(id);
            std::fs::create_dir(&app_dir).unwrap();
            let manifest = serde_json::json!({"schema":"mini.app/v1","id":id,"name":"Link fixture","version":"1.0.0",
                "publisher":{"id":"test","name":"Test"},"entry":{"ui":"index.html"},
                "views":[{"id":"main","title":"Test","slots":["pane"],"default":"pane"}]});
            std::fs::write(app_dir.join("manifest.json"), manifest.to_string()).unwrap();
            std::fs::write(app_dir.join("index.html"), "<script type=\"module\" src=\"./main.js\"></script>").unwrap();
            std::fs::write(app_dir.join("main.js"), main_js(id)).unwrap();
            crate::apps::dev_link(&f.host.state, &app_dir).unwrap();
        }
        dir
    }

    fn main_js(id: &str) -> String {
        format!("export const app = \"{id}\";")
    }

    fn grants_held(f: &Fixture) -> usize {
        f.host.state.relay.sessions.lock().unwrap().asset_count()
    }

    #[tokio::test]
    async fn a_paired_client_loads_an_app_file_over_the_link() {
        let f = fixture().await;
        let _apps = install_apps(&f);
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        for (path, id) in [(LINK_FILE, "dev.test.link"), (OTHER_FILE, "dev.test.other")] {
            let (status, body) = request(&link, head("GET", path, Some(&session.token), false), b"").await;
            assert_eq!(status, 200, "{path}: {}", String::from_utf8_lossy(&body));
            assert_eq!(body, main_js(id).as_bytes());
            let (status, _) = request(&link, head("HEAD", path, Some(&session.token), false), b"").await;
            assert_eq!(status, 200, "HEAD {path}");
        }
    }

    #[tokio::test]
    async fn a_link_file_read_mints_no_grant_and_gets_no_redirect() {
        let f = fixture().await;
        let _apps = install_apps(&f);
        let session = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        // Even with the headers of the shell's own navigation, which over HTTP would get a grant and a redirect.
        let mut navigation = head("GET", LINK_FILE, Some(&session.token), false);
        navigation.headers.push(("sec-fetch-site".into(), "same-origin".into()));
        navigation.headers.push(("referer".into(), format!("{ORIGIN}/")));
        for request_head in [head("GET", LINK_FILE, Some(&session.token), false), navigation] {
            let mut stream = link.handle.open(request_head).await.unwrap();
            stream.end();
            let response = stream.response().await.unwrap();
            assert_eq!(response.status, 200);
            assert!(!response.headers.iter().any(|(name, _)| name.eq_ignore_ascii_case("location")), "{:?}", response.headers);
        }
        assert_eq!(grants_held(&f), 0);
        // A file read only: any other method on a package file is refused, and nothing is minted.
        for method in ["POST", "PUT", "DELETE"] {
            let (status, _) = request(&link, head(method, LINK_FILE, Some(&session.token), false), b"x").await;
            assert_eq!(status, 403, "{method}");
        }
        assert_eq!(grants_held(&f), 0);
    }

    #[tokio::test]
    async fn a_link_request_with_another_token_cannot_read_an_app_file() {
        let f = fixture().await;
        let _apps = install_apps(&f);
        let session = paired(&f, Scope::Full);
        let other = paired(&f, Scope::Full);
        let link = link(&f, &session.token).await;
        // A child (app) token of the link's own session is not the session itself: it gets no file.
        let own_app = app_token_of(&f, &session);
        let (status, body) = request(&link, head("GET", OTHER_FILE, Some(&own_app), false), b"").await;
        assert_eq!((status, body.as_slice()), (403, crate::auth::NOT_OWN_PAGE.as_bytes()));
        // Another session's token, or its app's, is refused before dispatch.
        for credential in [other.token.clone(), app_token_of(&f, &other)] {
            let (status, body) = request(&link, head("GET", OTHER_FILE, Some(&credential), false), b"").await;
            assert_eq!((status, body.as_slice()), (403, NOT_THE_LINKS_SESSION.as_bytes()));
        }
        // No credential at all is no link read either.
        let (status, _) = request(&link, head("GET", OTHER_FILE, None, false), b"").await;
        assert_eq!(status, 403);
        // The link's token next to a child token is not the session's alone.
        let mut both = head("GET", OTHER_FILE, Some(&session.token), false);
        both.path = format!("{OTHER_FILE}?token={own_app}");
        let (status, _) = request(&link, both, b"").await;
        assert_eq!(status, 403);
        assert_eq!(grants_held(&f), 0);
    }

    #[tokio::test]
    async fn a_plain_request_cannot_claim_to_be_a_link_read() {
        let f = fixture().await;
        let _apps = install_apps(&f);
        let session = paired(&f, Scope::Full);
        let guesses = [
            ("x-mini-link", "1"),
            ("x-mini-link-read", "true"),
            ("x-relay-link", "1"),
            ("x-link-file-read", "1"),
            ("via", "mini-link"),
            ("x-forwarded-for", "127.0.0.1"),
        ];
        for (name, value) in guesses {
            let response = reqwest::Client::new()
                .get(format!("http://{}{OTHER_FILE}", f.addr))
                .header("host", "relay.test")
                .header(name, value)
                .bearer_auth(&session.token)
                .send()
                .await
                .unwrap();
            assert_eq!(response.status(), 403, "HTTP with {name}");
            assert!(response.headers().get("location").is_none());
        }
        let mut socket = crate::relay::rpc::tests::connect(&f, &session.token).await;
        // An RPC frame has no room for a marker (extra keys are invalid), and a plain one is no link read.
        let marked = serde_json::json!({"id":"1","method":"GET","path":OTHER_FILE,"link":true,"headers":{"x-mini-link":"1"}});
        let plain = serde_json::json!({"id":"2","method":"GET","path":OTHER_FILE});
        for frame in [marked, plain] {
            let reply = crate::relay::rpc::tests::call(&mut socket, frame).await;
            assert!(matches!(reply["status"].as_u64(), Some(400 | 403 | 404)), "RPC: {reply}");
            assert!(!reply.to_string().contains("dev.test.other\\\""), "RPC served the file: {reply}");
        }
        assert_eq!(grants_held(&f), 0);
    }

    #[tokio::test]
    async fn a_read_only_link_reads_app_files_and_cannot_post_to_them() {
        let f = fixture().await;
        let _apps = install_apps(&f);
        let session = paired(&f, Scope::ReadOnly);
        let link = link(&f, &session.token).await;
        let (status, body) = request(&link, head("GET", LINK_FILE, Some(&session.token), false), b"").await;
        assert_eq!((status, body), (200, main_js("dev.test.link").into_bytes()));
        let (status, _) = request(&link, head("HEAD", LINK_FILE, Some(&session.token), false), b"").await;
        assert_eq!(status, 200);
        let (status, _) = request(&link, head("POST", LINK_FILE, Some(&session.token), false), b"x").await;
        assert_eq!(status, 403);
    }

    /// Opens `/_relay/link` with `token` and `headers` (in place of the remote Mini's own `Origin`).
    async fn dial_as(f: &Fixture, token: &str, headers: &[(&'static str, &str)]) -> Result<Socket, tungstenite::Error> {
        let mut request = format!("ws://{}{PATH}?token={token}", f.addr).into_client_request().unwrap();
        request.headers_mut().insert("host", HeaderValue::from_static("relay.test"));
        for (name, value) in headers {
            request.headers_mut().insert(*name, HeaderValue::from_str(value).unwrap());
        }
        tokio_tungstenite::connect_async(request).await.map(|(socket, _)| socket)
    }

    #[tokio::test]
    async fn a_browser_page_cannot_open_a_link() {
        let f = fixture().await;
        let session = paired(&f, Scope::Full);
        let app = app_token_of(&f, &session);
        /// Who is asking, with which token, and the page headers its browser adds.
        type Page<'a> = (&'a str, &'a str, Vec<(&'static str, &'a str)>);
        let pages: [Page; 6] = [
            ("a foreign site", &session.token, vec![("origin", "https://evil.example")]),
            ("a sandboxed frame with the session", &session.token, vec![("origin", "null")]),
            ("a cross-site page", &session.token, vec![("origin", ORIGIN), ("sec-fetch-site", "cross-site")]),
            ("a same-site page", &session.token, vec![("sec-fetch-site", "same-site")]),
            ("an app frame with its app token", &app, vec![("origin", "null"), ("sec-fetch-site", "cross-site")]),
            ("an app token without a page", &app, vec![]),
        ];
        for (label, token, headers) in pages {
            assert!(dial_as(&f, token, &headers).await.is_err(), "{label} opened a link");
        }
        // The remote Mini's own dial (no `Origin`), and this server's own page, still open one.
        assert!(dial_as(&f, &session.token, &[]).await.is_ok());
        assert!(dial_as(&f, &session.token, &[("origin", ORIGIN), ("sec-fetch-site", "same-origin")]).await.is_ok());
    }
}
