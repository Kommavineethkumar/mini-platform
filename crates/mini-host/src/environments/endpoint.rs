//! The loopback endpoint: a window's view of one remote environment.
//!
//! The endpoint listens on `127.0.0.1:{env.port}` and forwards what the window asks for over the
//! environment's link, one link stream per request. The window holds one credential, the
//! endpoint's random window token; the endpoint swaps it for the link's current session token as
//! each request leaves, so the session token (which changes on renewal) never reaches the window.
//! Immutable shell and app files may come from a local cache without a token.

use super::{Environment, LinkClient, LinkState};
use crate::relay::link::{
    head_too_large,
    server::{forwarded, head_headers, pump, Reassembly},
    LinkError, LinkStream, ReqHead,
};
use axum::{
    body::{Body, Bytes},
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        FromRequestParts, Request, State,
    },
    http::{header, request::Parts, HeaderMap, HeaderName, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    Router,
};
use futures_util::{future::BoxFuture, Sink, SinkExt, Stream, StreamExt};
use rand::RngCore;
use std::{
    fmt, io,
    net::Ipv4Addr,
    sync::{Arc, Mutex, PoisonError},
    time::Duration,
};
use tokio::{
    net::TcpListener,
    sync::watch,
    task::JoinHandle,
    time::{timeout, Instant},
};
use tokio_tungstenite::tungstenite;
use tower::ServiceExt;

/// How long a request waits for a live link (and a session) before it gets `504`.
const OPEN_WAIT: Duration = Duration::from_secs(10);
/// How long [`Endpoint::shutdown`] waits for its connections to finish before cutting them.
const SHUTDOWN_LIMIT: Duration = Duration::from_secs(5);
const WINDOW_TOKEN_PREFIX: &str = "mwin_";
/// The endpoint's own `401`: the request had no token, or not this window's.
const UNAUTHORIZED: &str = "This window has no token for that request.";
/// The environment routes the window's app talks to; they are this computer's, not the server's.
const LOCAL_PREFIX: &str = "/api/v1/environments";
/// The server's developer routes: one of them hands out a credential, so a window never
/// reaches them, whatever token it holds.
const DEV_PREFIX: &str = "/api/v1/dev";
/// The endpoint's `404` for [`DEV_PREFIX`].
const DEV_REFUSED: &str = "This window does not reach the environment's developer routes.";
/// Request headers the endpoint never forwards: they name this endpoint, or carry the window's
/// credential (which the endpoint re-adds as the server's).
const LOCAL_HEADERS: [&str; 4] = ["host", "origin", "cookie", "authorization"];

/// Immutable files (the shell's, and installed apps' versions) served from this computer.
pub trait LocalFiles: Send + Sync {
    /// The file at `path`, or `None` to have the server answer (with a token).
    fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Option<Response>>;
}

/// No local files: every request goes to the server.
pub struct NoFiles;

impl LocalFiles for NoFiles {
    fn get<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Option<Response>> {
        Box::pin(async { None })
    }
}

/// The `/api/v1/environments` routes, answered here and never forwarded.
pub type LocalApi = Router;

#[derive(Debug)]
pub enum BindError {
    /// The environment's port is taken; no other port is tried, since the window's origin is
    /// the port.
    PortInUse(u16),
    Io(io::Error),
    /// No environment has this id (or it was removed).
    Unknown(String),
}

impl fmt::Display for BindError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            BindError::PortInUse(port) => write!(f, "port {port} is in use"),
            BindError::Io(error) => write!(f, "could not listen: {error}"),
            BindError::Unknown(id) => write!(f, "no environment {id}"),
        }
    }
}

impl std::error::Error for BindError {}

/// A listening endpoint. Dropping it stops it as [`shutdown`](Self::shutdown) does, without
/// waiting.
pub struct Endpoint {
    inner: Arc<Inner>,
    stop: watch::Sender<bool>,
    serving: JoinHandle<()>,
}

struct Inner {
    port: u16,
    /// The environment's name, for the page a window gets while the server cannot be reached.
    name: String,
    window_token: String,
    link: LinkClient,
    files: Arc<dyn LocalFiles>,
    local: LocalApi,
    /// The server's public authority (`host[:port]`), as the origins in its headers name it.
    server: Option<String>,
    /// Bytes of socket messages being reassembled, across all of this endpoint's sockets.
    budget: Reassembly,
    /// Turns true (or closes) when the endpoint stops.
    stop: watch::Receiver<bool>,
    /// The bound on a request's wait for a live link: [`OPEN_WAIT`] outside tests.
    open_wait: Duration,
    /// The grants this endpoint has given the window's app frames, each for one package's files.
    /// Never held across an `.await`.
    grants: Mutex<crate::grants::Grants<()>>,
}

impl Endpoint {
    /// Listens on `127.0.0.1:{env.port}`, and only there.
    pub async fn bind(
        env: &Environment,
        link: LinkClient,
        files: Arc<dyn LocalFiles>,
        local: LocalApi,
    ) -> Result<Endpoint, BindError> {
        Self::bind_waiting(env, link, files, local, OPEN_WAIT).await
    }

    /// [`bind`](Self::bind), with `open_wait` as the bound on a request's wait for the link.
    async fn bind_waiting(
        env: &Environment,
        link: LinkClient,
        files: Arc<dyn LocalFiles>,
        local: LocalApi,
        open_wait: Duration,
    ) -> Result<Endpoint, BindError> {
        let port = env.port;
        if port == 0 {
            let error = io::Error::new(io::ErrorKind::InvalidInput, "this environment has no port");
            return Err(BindError::Io(error));
        }
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port))
            .await
            .map_err(|error| match error.kind() {
                io::ErrorKind::AddrInUse => BindError::PortInUse(port),
                _ => BindError::Io(error),
            })?;
        let server = reqwest::Url::parse(&env.address)
            .ok()
            .map(|url| url.authority().to_owned())
            .filter(|authority| !authority.is_empty());
        let (stop, stopping) = watch::channel(false);
        let inner = Arc::new(Inner {
            port,
            name: env.name.clone(),
            window_token: window_token(),
            link,
            files,
            local,
            server,
            budget: Reassembly::default(),
            stop: stopping.clone(),
            open_wait,
            grants: Mutex::default(),
        });
        let app = Router::new().fallback(handle).with_state(inner.clone());
        // Graceful shutdown drops the listener as soon as `stop` fires, then waits for the
        // connections, which every handler, body and socket ends on the same signal.
        let serve = axum::serve(listener, app).with_graceful_shutdown(stopped(stopping));
        let serving = tokio::spawn(async move {
            let _ = serve.await;
        });
        Ok(Endpoint {
            inner,
            stop,
            serving,
        })
    }

    pub fn url(&self) -> String {
        format!("http://127.0.0.1:{}", self.inner.port)
    }

    /// The one credential the window holds: random, made at bind, kept in memory only.
    pub fn window_token(&self) -> &str {
        &self.inner.window_token
    }

    /// Closes the listener and ends every request in flight: waiting ones get `503`, bodies
    /// being sent fail, sockets close and their link streams reset.
    pub async fn shutdown(self) {
        self.stop.send_replace(true);
        let abort = self.serving.abort_handle();
        if timeout(SHUTDOWN_LIMIT, self.serving).await.is_err() {
            abort.abort();
        }
    }
}

fn window_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rng().fill_bytes(&mut bytes);
    format!("{WINDOW_TOKEN_PREFIX}{}", hex::encode(bytes))
}

/// Resolves once the endpoint stops (or its [`Endpoint`] is gone).
async fn stopped(mut stop: watch::Receiver<bool>) {
    let _ = stop.wait_for(|stopped| *stopped).await;
}

async fn handle(State(inner): State<Arc<Inner>>, request: Request) -> Response {
    let stop = inner.stop.clone();
    tokio::select! {
        response = route(inner, request) => response,
        () = stopped(stop) => {
            (StatusCode::SERVICE_UNAVAILABLE, "This environment's window is closing.").into_response()
        }
    }
}

async fn route(inner: Arc<Inner>, request: Request) -> Response {
    // Before anything else: a page elsewhere may not use this endpoint, nor may a name rebound
    // to 127.0.0.1.
    let Some(origin) = inner.own_request(request.headers()) else {
        return (
            StatusCode::FORBIDDEN,
            "This endpoint answers its own window only.",
        )
            .into_response();
    };
    if request
        .uri()
        .path()
        .starts_with(crate::grants::GRANT_PREFIX)
    {
        return granted(inner, request, origin).await;
    }
    // The earlier rules first, then the mint, as on the local host and the gateway.
    if refused_file(&request, origin) {
        return not_own_page();
    }
    if let Some(response) = grant_for_navigation(&inner, &request) {
        return response;
    }
    match origin {
        RequestOrigin::Own => answer(inner, request, false).await,
        // A sandboxed frame of the window (an app's page) gets what its token entitles it to,
        // readable by it as the local host's CORS layer makes it.
        RequestOrigin::Sandboxed if request.method() == Method::OPTIONS => sandboxed_preflight(),
        RequestOrigin::Sandboxed => {
            let mut response = answer(inner, request, true).await;
            readable_by_sandboxed(response.headers_mut());
            response
        }
    }
}

/// What an app's public file path (`/apps/{id}/{version}/...`) answers once [`refused_file`] has
/// let it through, by who the browser says is asking ([`crate::grants::asker`]): a foreign asker (a
/// sandboxed app frame, another site) is refused with nothing minted; anyone else (the window's own
/// navigation, or a browser without fetch metadata whose `Referer` named this endpoint's page) gets
/// a fresh grant and a redirect to the grant path. A path that names no package is not found. The
/// same order and answers as the local host's `assets::app_asset`.
fn grant_for_navigation(inner: &Inner, request: &Request) -> Option<Response> {
    use crate::grants::{asker, Asker, Package, GRANT_PREFIX};
    let path = request.uri().path();
    if !file_request(request) || !path.starts_with("/apps/") {
        return None;
    }
    match asker(request.headers()) {
        Asker::Foreign => Some(not_own_page()),
        Asker::Own | Asker::Unknown => {
            let Some(package) = Package::of_path(path) else {
                return Some(StatusCode::NOT_FOUND.into_response());
            };
            let grant = inner
                .grants
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .mint((), package, mini_contract::now_ms());
            let target = request
                .uri()
                .path_and_query()
                .map_or(path, |target| target.as_str());
            let location = format!("{GRANT_PREFIX}{grant}{target}");
            let response = Response::builder()
                .status(StatusCode::TEMPORARY_REDIRECT)
                .header(header::LOCATION, location)
                .header(header::CACHE_CONTROL, "no-store")
                .body(Body::empty())
                .ok()?;
            Some(response)
        }
    }
}

/// `/_grant/{grant}/apps/{id}/{version}/{file}`: an app's file under a live grant that covers
/// exactly that package. The grant is checked before the cache or the server is asked, and is the
/// only authority, so no `Referer` or fetch metadata is asked of the opaque frame.
async fn granted(inner: Arc<Inner>, mut request: Request, origin: RequestOrigin) -> Response {
    let Some((grant, public)) = request
        .uri()
        .path()
        .strip_prefix(crate::grants::GRANT_PREFIX)
        .and_then(|rest| rest.split_once('/'))
        .map(|(grant, public)| (grant.to_owned(), format!("/{public}")))
    else {
        return not_own_page();
    };
    let live = under(&public, "/apps")
        && is_file(&public)
        && inner
            .grants
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .open(&grant, &public, mini_contract::now_ms())
            .is_some();
    if !live {
        return not_own_page();
    }
    let sandboxed = origin == RequestOrigin::Sandboxed;
    if sandboxed && request.method() == Method::OPTIONS {
        return sandboxed_preflight();
    }
    let target = match request.uri().query() {
        Some(query) => format!("{public}?{query}"),
        None => public.clone(),
    };
    let Ok(uri) = target.parse::<Uri>() else {
        return not_own_page();
    };
    *request.uri_mut() = uri;
    if !file_request(&request) {
        return not_own_page();
    }
    let mut response = answer(inner, request, sandboxed).await;
    name_grant_in_csp(response.headers_mut(), &grant, &public);
    if sandboxed {
        readable_by_sandboxed(response.headers_mut());
    }
    response
}

/// Points the app CSP's package path (`/apps/{id}/{version}/`) at the grant path, replacing any
/// grant the server's own CSP named, as the local host's CSP names the grant path alone.
fn name_grant_in_csp(headers: &mut HeaderMap, grant: &str, public: &str) {
    let mut parts = public
        .strip_prefix("/apps/")
        .unwrap_or_default()
        .splitn(3, '/');
    let (Some(id), Some(version)) = (parts.next(), parts.next()) else {
        return;
    };
    let own = format!("/apps/{id}/{version}/");
    let granted = format!("{}{grant}{own}", crate::grants::GRANT_PREFIX);
    let Some(value) = headers
        .get(header::CONTENT_SECURITY_POLICY)
        .and_then(|value| value.to_str().ok())
    else {
        return;
    };
    // The CSP is the paired server's: split on what it says, never slice it by computed offsets,
    // and leave it as it came on anything unexpected.
    let marker = crate::grants::GRANT_PREFIX.trim_end_matches('/');
    let mut out = String::with_capacity(value.len() + granted.len());
    let mut rest = value;
    while let Some((mut before, after)) = rest.split_once(own.as_str()) {
        rest = after;
        if before.ends_with("/api/v1") {
            out.push_str(before);
            out.push_str(&own);
            continue;
        }
        if let Some((outside, tail)) = before.rsplit_once(marker) {
            match tail.strip_prefix('/') {
                // The server's own grant right before the package path: replaced by this one.
                Some(grant) if !grant.is_empty() && !grant.contains(['/', ' ']) => before = outside,
                // A grant path with no grant in it: not a CSP this endpoint rewrites.
                Some("") => return,
                None if tail.is_empty() => return,
                _ => {}
            }
        }
        out.push_str(before);
        out.push_str(&granted);
    }
    out.push_str(rest);
    if let Ok(value) = HeaderValue::from_str(&out) {
        headers.insert(header::CONTENT_SECURITY_POLICY, value);
    }
}

/// Whether `request` is for a file the window could be answered from the cache (or the server)
/// and the browser does not say a page of this endpoint asked for it ([`crate::auth::from_own_page`]):
/// another website could otherwise frame or fetch it. It is decided before anything else answers,
/// and a token does not excuse it, as anyone can send one (a made-up one would still be answered
/// from the cache, which fetches a miss with this device's credential). A preflight is answered no
/// more generously than the request it clears, so one for a file is held to the same rule. A
/// sandboxed frame's token-less request for a shell file keeps its 401 (it is never served).
fn refused_file(request: &Request, origin: RequestOrigin) -> bool {
    let path = request.uri().path();
    let held = match origin {
        RequestOrigin::Sandboxed if request.method() == Method::OPTIONS => is_file(path),
        RequestOrigin::Sandboxed => {
            file_request(request) && (under(path, "/apps") || bearer(request.headers()).is_some())
        }
        RequestOrigin::Own => file_request(request),
    };
    held && !crate::auth::from_own_page(request.headers())
}

/// Whether `request` reads a file: a `GET` or `HEAD` of a file path that is not a WebSocket.
fn file_request(request: &Request) -> bool {
    !is_websocket(request)
        && matches!(*request.method(), Method::GET | Method::HEAD)
        && is_file(request.uri().path())
}

/// Where a request the endpoint accepts comes from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum RequestOrigin {
    /// The window itself: no `Origin`, or this endpoint's.
    Own,
    /// A sandboxed frame (`Origin: null`): an app's page, but just as well any `file:` or
    /// `data:` page on this computer, so it is trusted with nothing beyond its token.
    Sandboxed,
}

/// The methods and request headers an app's call may use, as the local host allows them.
const SANDBOXED_METHODS: &str = "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS";
const SANDBOXED_HEADERS: &str =
    "authorization, content-type, accept, range, x-mini-as-agent, x-mini-instance, last-event-id";
const SANDBOXED_EXPOSED: &str = "accept-ranges, content-range, content-length, etag, retry-after";

/// The local host's answer to a sandboxed frame's preflight. It carries no credential and reaches
/// nothing: the call it clears still has to bring its token.
fn sandboxed_preflight() -> Response {
    let mut response = StatusCode::NO_CONTENT.into_response();
    let headers = response.headers_mut();
    readable_by_sandboxed(headers);
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static(SANDBOXED_METHODS),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static(SANDBOXED_HEADERS),
    );
    headers.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("600"),
    );
    response
}

/// Lets a sandboxed frame read a reply: `null` itself, never `*` and never with credentials.
fn readable_by_sandboxed(headers: &mut HeaderMap) {
    headers.remove(header::ACCESS_CONTROL_ALLOW_CREDENTIALS);
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static(NULL_ORIGIN),
    );
    headers.insert(
        header::ACCESS_CONTROL_EXPOSE_HEADERS,
        HeaderValue::from_static(SANDBOXED_EXPOSED),
    );
    headers.append(header::VARY, HeaderValue::from_static("origin"));
}

/// The `Origin` a sandboxed frame sends.
const NULL_ORIGIN: &str = "null";

/// Removes the headers by which a browser names the page that made a request: `Referer` and
/// the `Sec-Fetch-*` metadata.
fn strip_page_headers(headers: &mut HeaderMap) {
    headers.remove(header::REFERER);
    let metadata: Vec<HeaderName> = headers
        .keys()
        .filter(|name| name.as_str().starts_with("sec-fetch-"))
        .cloned()
        .collect();
    for name in metadata {
        headers.remove(name);
    }
}

/// Answers a request from the window (`sandboxed` false) or one of its sandboxed frames.
async fn answer(inner: Arc<Inner>, mut request: Request, sandboxed: bool) -> Response {
    let path = request.uri().path().to_owned();
    let path = path.as_str();
    if under(path, DEV_PREFIX) {
        return (StatusCode::NOT_FOUND, DEV_REFUSED).into_response();
    }
    // An app's sandboxed frame has no token for the shared fonts. They are the same public bytes in every Mini, so
    // they are answered from this computer's copy; the window's own request for them goes on to the server.
    if sandboxed && *request.method() == Method::GET {
        if let Some(font) = crate::assets::shared_font_at(path) {
            return font;
        }
    }
    let websocket = is_websocket(&request);
    let token = bearer(request.headers())
        .or_else(|| websocket.then(|| query_token(request.uri())).flatten());
    if under(path, LOCAL_PREFIX) {
        if !token.is_some_and(|token| same_token(&token, &inner.window_token)) {
            return unauthorized();
        }
        return match inner.local.clone().oneshot(request).await {
            Ok(response) => response,
            Err(never) => match never {},
        };
    }
    // A sandboxed frame loads an app's files and nothing of the shell's: those are the window's.
    // [`refused_file`] has already held any file request to the window's own pages.
    let local = file_request(&request) && (!sandboxed || under(path, "/apps"));
    if local {
        if let Some(response) = inner.files.get(path).await {
            return local_file(&inner, path, response);
        }
        // The shell's files are kept per server build, which only the server's hello names: a
        // window that loads before the link's first hello (a launch, a switch) waits for it
        // rather than getting the no-token answer, which nothing would retry.
        if token.is_none() && !under(path, "/apps") && inner.link.server().is_none() {
            let navigation = is_navigation(&request);
            let deadline = Instant::now() + inner.open_wait;
            if inner.link.session_by(deadline).await.is_err() {
                return unreachable(&inner, navigation);
            }
            if let Some(response) = inner.files.get(path).await {
                return local_file(&inner, path, response);
            }
        }
        // The server holds a token-less file to its own pages, and the window's Referer and fetch
        // metadata describe this endpoint's page, not the server's: the endpoint has judged the
        // request above, so it reaches the server as the cache's own fetches do, without them.
        strip_page_headers(request.headers_mut());
    }
    match token {
        Some(token) => forward(inner, request, token, websocket).await,
        None => unauthorized(),
    }
}

/// The fixed refusal of a file to a page that is not the window's ([`crate::auth::from_own_page`]).
fn not_own_page() -> Response {
    (StatusCode::FORBIDDEN, crate::auth::NOT_OWN_PAGE).into_response()
}

/// A local file's response, with its headers made the window's as a forwarded response's are: a
/// cached file keeps the headers the server sent with it, which name the server's origins.
fn local_file(inner: &Inner, path: &str, response: Response) -> Response {
    let (mut parts, body) = response.into_parts();
    let headers = parts
        .headers
        .iter()
        .filter_map(|(name, value)| {
            Some((name.as_str().to_owned(), value.to_str().ok()?.to_owned()))
        })
        .collect();
    let mut secrets = vec![inner.window_token.clone()];
    secrets.extend(inner.link.session_token());
    parts.headers = response_headers(inner, headers, &secrets);
    if under(path, "/apps") {
        crate::auth::send_own_referer(&mut parts.headers);
    }
    Response::from_parts(parts, body)
}

fn unauthorized() -> Response {
    (StatusCode::UNAUTHORIZED, UNAUTHORIZED).into_response()
}

/// Whether the window is loading a page (rather than a script, a style or a fetch).
fn is_navigation(request: &Request) -> bool {
    request.uri().path() == "/"
        || request
            .headers()
            .get_all(header::ACCEPT)
            .iter()
            .filter_map(|value| value.to_str().ok())
            .any(|value| value.to_ascii_lowercase().contains("text/html"))
}

/// What the no-link page tells the person, by what the link is doing.
enum NoLink {
    /// Waiting can fix it: the page says so and reloads.
    Retrying,
    /// The server no longer accepts this computer.
    PairAgain,
    /// The two Minis cannot talk.
    UpdateNeeded,
}

impl NoLink {
    /// Exhaustive, so a new link state has to be placed here rather than falling into "retrying".
    fn of(state: &LinkState) -> Self {
        match state {
            LinkState::Revoked => Self::PairAgain,
            // The message names what to update, but it comes from the server: never on the page.
            LinkState::Mismatch { message: _ } => Self::UpdateNeeded,
            LinkState::Connecting
            | LinkState::Connected
            | LinkState::Offline
            | LinkState::PortInUse { port: _ } => Self::Retrying,
        }
    }
}

/// The answer to a shell request when the server could not be reached in time, or cannot be by
/// waiting: a navigation gets a page that keeps trying, or says why waiting will not help, and
/// offers the window's own computer when the desktop's bridge is there; anything else a bare `503`.
fn unreachable(inner: &Inner, navigation: bool) -> Response {
    let no_store = [(header::CACHE_CONTROL, "no-store")];
    if !navigation {
        return (StatusCode::SERVICE_UNAVAILABLE, no_store).into_response();
    }
    let name = html_escape(&inner.name);
    let (refresh, title, text) = match NoLink::of(&inner.link.state().borrow()) {
        NoLink::Retrying => (
            r#"<meta http-equiv="refresh" content="3">"#,
            format!("Can't reach {name}"),
            format!("<p>Can't reach {name}. Trying again…</p>"),
        ),
        NoLink::PairAgain => (
            "",
            format!("{name} needs to be paired again"),
            format!("<p>{name} needs to be paired again.</p>\n<p>Remove it and add it again from the environment list.</p>"),
        ),
        NoLink::UpdateNeeded => (
            "",
            format!("{name} can't be used until Mini is updated"),
            format!("<p>{name} can't be used until Mini is updated.</p>"),
        ),
    };
    let page = format!(
        r#"<!doctype html>
<html><head><meta charset="utf-8">{refresh}<title>{title}</title>
<style>body{{font:15px -apple-system,system-ui,sans-serif;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh;margin:0;gap:12px;color:#555}}button{{font:inherit}}</style>
</head><body>{text}<button id="local" hidden>Use this computer instead</button>
<script>(function(){{var w=window,b=document.getElementById("local");if(!(w.__MINI__&&w.ipc&&w.ipc.postMessage))return;b.hidden=false;b.onclick=function(){{try{{w.ipc.postMessage(JSON.stringify({{type:"environment.switch",id:"local"}}));}}catch(e){{}}}};}})();</script>
</body></html>
"#
    );
    (
        StatusCode::SERVICE_UNAVAILABLE,
        no_store,
        [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
        page,
    )
        .into_response()
}

fn html_escape(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => escaped.push_str("&amp;"),
            '<' => escaped.push_str("&lt;"),
            '>' => escaped.push_str("&gt;"),
            '"' => escaped.push_str("&quot;"),
            '\'' => escaped.push_str("&#39;"),
            c => escaped.push(c),
        }
    }
    escaped
}

impl Inner {
    /// Exactly one `Host`, naming this endpoint, and at most one `Origin`: this endpoint's, or a
    /// sandboxed frame's `null`. `None` for any other request.
    fn own_request(&self, headers: &HeaderMap) -> Option<RequestOrigin> {
        let host = single(headers, header::HOST)?;
        let own = [
            format!("127.0.0.1:{}", self.port),
            format!("localhost:{}", self.port),
        ];
        if !own.iter().any(|own| own == host) {
            return None;
        }
        match headers.get_all(header::ORIGIN).iter().count() {
            0 => Some(RequestOrigin::Own),
            1 => match single(headers, header::ORIGIN)? {
                origin if origin == format!("http://{host}") => Some(RequestOrigin::Own),
                NULL_ORIGIN => Some(RequestOrigin::Sandboxed),
                _ => None,
            },
            _ => None,
        }
    }

    /// The server's public origins in a header value, as this endpoint's.
    fn rewrite(&self, value: &str) -> String {
        let Some(server) = &self.server else {
            return value.to_owned();
        };
        let local = format!("127.0.0.1:{}", self.port);
        [
            ("https://", "http://"),
            ("http://", "http://"),
            ("wss://", "ws://"),
            ("ws://", "ws://"),
        ]
        .into_iter()
        .fold(value.to_owned(), |value, (scheme, local_scheme)| {
            replace_origin(
                &value,
                &format!("{scheme}{server}"),
                &format!("{local_scheme}{local}"),
            )
        })
    }
}

/// The only value of `name`, if there is exactly one and it is text.
fn single(headers: &HeaderMap, name: HeaderName) -> Option<&str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?;
    values
        .next()
        .is_none()
        .then(|| value.to_str().ok())
        .flatten()
}

/// Replaces `from` where it is a whole origin: not where it begins a longer host or port.
fn replace_origin(value: &str, from: &str, to: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some((before, after)) = rest.split_once(from) {
        out.push_str(before);
        let longer = after
            .starts_with(|c: char| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '@'));
        out.push_str(if longer { from } else { to });
        rest = after;
    }
    out.push_str(rest);
    out
}

fn is_websocket(request: &Request) -> bool {
    request.method() == Method::GET
        && single(request.headers(), header::UPGRADE)
            .is_some_and(|upgrade| upgrade.eq_ignore_ascii_case("websocket"))
}

/// The bearer token of the request's one `Authorization` header.
fn bearer(headers: &HeaderMap) -> Option<String> {
    let value = single(headers, header::AUTHORIZATION)?;
    let token = value
        .strip_prefix("Bearer ")
        .or_else(|| value.strip_prefix("bearer "))?;
    (!token.is_empty()).then(|| token.to_owned())
}

/// The `token` query parameter: a socket cannot carry an `Authorization` header from a page.
fn query_token(uri: &Uri) -> Option<String> {
    let url = reqwest::Url::parse(&format!("http://endpoint/?{}", uri.query()?)).ok()?;
    url.query_pairs()
        .find(|(name, _)| name == "token")
        .map(|(_, value)| value.into_owned())
        .filter(|token| !token.is_empty())
}

/// The request target without its `token` parameter: the credential travels in the head's
/// `Authorization` header instead, so no token rides in a URL past this endpoint.
/// Every other parameter is kept byte for byte, in order.
fn target_without_token(uri: &Uri) -> Option<String> {
    let Some(query) = uri.query() else {
        return Some(uri.path().to_owned());
    };
    let kept: Vec<&str> = query
        .split('&')
        .filter(|segment| !names_token(segment))
        .collect();
    if kept.is_empty() {
        return Some(uri.path().to_owned());
    }
    Some(format!("{}?{}", uri.path(), kept.join("&")))
}

/// Whether a query segment's name decodes to `token`, as [`query_token`] reads names.
fn names_token(segment: &str) -> bool {
    let name = segment.split('=').next().unwrap_or_default();
    reqwest::Url::parse(&format!("http://endpoint/?{name}"))
        .ok()
        .and_then(|url| url.query_pairs().next().map(|(name, _)| name == "token"))
        .unwrap_or(false)
}

/// Whether `path` names an immutable file: an app version's file, or the shell's (anything
/// outside the API, MCP, the relay's own routes and `/apps`).
fn is_file(path: &str) -> bool {
    if let Some(rest) = path.strip_prefix("/apps/") {
        let mut parts = rest.splitn(3, '/');
        return [parts.next(), parts.next(), parts.next()]
            .iter()
            .all(|part| part.is_some_and(|part| !part.is_empty()));
    }
    !["/api", "/mcp", "/_relay", "/apps"]
        .iter()
        .any(|prefix| under(path, prefix))
}

fn under(path: &str, prefix: &str) -> bool {
    path.strip_prefix(prefix)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// Compares in time that depends only on the length (every window token's is the same).
fn same_token(presented: &str, window: &str) -> bool {
    let (presented, window) = (presented.as_bytes(), window.as_bytes());
    if presented.len() != window.len() {
        return false;
    }
    let difference = presented
        .iter()
        .zip(window)
        .fold(0u8, |difference, (a, b)| difference | (a ^ b));
    std::hint::black_box(difference) == 0
}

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
async fn forward(inner: Arc<Inner>, request: Request, token: String, websocket: bool) -> Response {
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
    let mut stream = match inner.link.open_by(head, deadline).await {
        Ok(stream) => stream,
        Err(error) => return link_failure(error),
    };
    if let Some(upgrade) = upgrade {
        return socket(inner, stream, upgrade, &secrets).await;
    }
    if upload(&mut stream, body).await.is_err() {
        return (
            StatusCode::BAD_REQUEST,
            "The request body could not be read.",
        )
            .into_response();
    }
    respond(&inner, stream, &secrets).await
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

/// The window's request body failed part-way; the stream has been reset.
struct BodyUnreadable;

/// Streams the request body onto the link, then ends the stream's request side. A body the
/// server stops taking ends the upload; the response (or the link's failure) says why.
async fn upload(stream: &mut LinkStream, body: Body) -> Result<(), BodyUnreadable> {
    let mut body = body.into_data_stream();
    loop {
        match body.next().await {
            Some(Ok(bytes)) => {
                if stream.send(bytes).await.is_err() {
                    return Ok(());
                }
            }
            Some(Err(_)) => {
                stream.reset("the window's request body failed");
                return Err(BodyUnreadable);
            }
            None => {
                stream.end();
                return Ok(());
            }
        }
    }
}

/// The server's response, its body streamed from the link as the window reads it.
async fn respond(inner: &Inner, mut stream: LinkStream, secrets: &[String]) -> Response {
    let head = match stream.response().await {
        Ok(head) => head,
        Err(error) => return link_failure(error),
    };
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
fn response_headers(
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
        stream.end();
        let mut response = Response::new(response_body(stream, inner.stop.clone()));
        *response.status_mut() = status;
        *response.headers_mut() = response_headers(&inner, head.headers, secrets);
        return response;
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::environments::{LinkState, Store};
    use crate::relay::{
        device_tests::{gateway_app, pair, revoke_session},
        link::FRAME_MAX,
        sessions::Scope,
    };
    use axum::{body::Body, response::IntoResponse, routing::get, Router};
    use futures_util::{SinkExt, StreamExt};
    use mini_seal::osstore::MemoryKeyStore;
    use std::{
        net::SocketAddr,
        sync::{
            atomic::{AtomicUsize, Ordering},
            Arc, Mutex, OnceLock,
        },
        time::Duration,
    };
    use tokio::{
        net::TcpListener,
        sync::Notify,
        task::{JoinHandle, JoinSet},
        time::timeout,
    };
    use tokio_tungstenite::tungstenite;

    /// A failure bound for waits that end on an event; never what a test measures.
    const LIMIT: Duration = Duration::from_secs(10);
    const NAME: &str = "Studio";
    /// What the endpoint itself says when a request carries no usable token.
    const LOCAL_401: &str = "This window has no token for that request.";
    /// A short bound on the wait for the link, for tests of what happens when it runs out.
    const SHORT_WAIT: Duration = Duration::from_millis(300);

    async fn bounded<F: std::future::Future>(what: &str, future: F) -> F::Output {
        timeout(LIMIT, future)
            .await
            .unwrap_or_else(|_| panic!("timed out: {what}"))
    }

    /// What the test routes on the server signal and count.
    #[derive(Default)]
    struct Signals {
        /// Lets `/api/v1/test-events` send its second event.
        release: Notify,
        /// `/api/v1/test-hold` has been entered.
        entered: Notify,
        /// Calls to `/api/v1/test-hold`.
        holds: AtomicUsize,
        /// The host's own port and the server's public port, once known.
        ports: OnceLock<(u16, u16)>,
    }

    /// Routes inside the server's guarded router, reached only with a valid bearer.
    fn test_routes(signals: Arc<Signals>) -> Router {
        let events = signals.clone();
        let hold = signals.clone();
        let headers = signals;
        Router::new()
            .route(
                "/api/v1/test-events",
                get(move || {
                    let signals = events.clone();
                    async move {
                        let body = futures_util::stream::unfold(0, move |step| {
                            let signals = signals.clone();
                            async move {
                                match step {
                                    0 => Some((Ok::<_, std::io::Error>("data: one\n\n"), 1)),
                                    1 => {
                                        signals.release.notified().await;
                                        Some((Ok("data: two\n\n"), 2))
                                    }
                                    _ => None,
                                }
                            }
                        });
                        (
                            [("content-type", "text/event-stream")],
                            Body::from_stream(body),
                        )
                    }
                }),
            )
            .route(
                "/api/v1/test-cut",
                get(|| async {
                    let first = futures_util::stream::iter([Ok::<_, std::io::Error>("first")]);
                    Body::from_stream(first.chain(futures_util::stream::pending()))
                }),
            )
            .route(
                "/api/v1/test-hold",
                get(move || {
                    let signals = hold.clone();
                    async move {
                        signals.holds.fetch_add(1, Ordering::SeqCst);
                        signals.entered.notify_one();
                        std::future::pending::<()>().await;
                        "never"
                    }
                }),
            )
            .route(
                "/api/v1/test-headers",
                get(move || {
                    let signals = headers.clone();
                    async move {
                        let (host, public) = *signals.ports.get().expect("ports are known");
                        // The app CSP's shape (`assets::app_asset`), naming the host's own origin.
                        let csp = format!(
                            "default-src 'self' http://127.0.0.1:{host}/apps/notes/1.0.0/; \
                             connect-src http://127.0.0.1:{host} ws://127.0.0.1:{host}"
                        );
                        (
                            [
                                ("content-security-policy", csp),
                                ("location", format!("https://127.0.0.1:{public}/next")),
                                ("set-cookie", "__Host-mini-relay=secret; Path=/".into()),
                                ("x-test", "kept".into()),
                            ],
                            "headers",
                        )
                    }
                }),
            )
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

    fn echo() -> Arc<Echo> {
        let (input, mut input_rx) = tokio::sync::mpsc::unbounded_channel();
        let output = tokio::sync::broadcast::channel(16).0;
        let echo = output.clone();
        tokio::spawn(async move {
            while let Some(crate::PtyInput::Data(bytes)) = input_rx.recv().await {
                let _ = echo.send(bytes);
            }
        });
        Arc::new(Echo { output, input })
    }

    /// A served host behind the real relay gateway, reached through a proxy that can drop every
    /// connection, plus a store paired with it.
    struct Server {
        _dir: tempfile::TempDir,
        _profile: tempfile::TempDir,
        host: crate::RunningHost,
        target: SocketAddr,
        port: u16,
        proxy: Option<JoinHandle<()>>,
        env: Environment,
        store: Arc<Store>,
        signals: Arc<Signals>,
    }

    impl Server {
        /// Drops every proxied connection and stops accepting.
        async fn stop(&mut self) {
            let proxy = self.proxy.take().expect("the proxy is running");
            proxy.abort();
            let _ = proxy.await;
        }

        /// Accepts connections again, on the same port.
        async fn start(&mut self) {
            let listener = TcpListener::bind(("127.0.0.1", self.port)).await.unwrap();
            self.proxy = Some(tokio::spawn(proxy(listener, self.target)));
        }
    }

    async fn proxy(listener: TcpListener, target: SocketAddr) {
        // Owned by this task: aborting it drops every connection.
        let mut connections = JoinSet::new();
        while let Ok((mut inbound, _)) = listener.accept().await {
            connections.spawn(async move {
                if let Ok(mut outbound) = tokio::net::TcpStream::connect(target).await {
                    let _ = tokio::io::copy_bidirectional(&mut inbound, &mut outbound).await;
                }
            });
        }
    }

    async fn server() -> Server {
        server_with(false).await
    }

    /// A server whose host runs in dev mode when `dev` is set.
    async fn server_with(dev: bool) -> Server {
        let dir = tempfile::tempdir().unwrap();
        let signals = Arc::new(Signals::default());
        let host = crate::HostBuilder::new(dir.path())
            .memory_keystore()
            .port(0)
            .dev(dev)
            .pty(echo())
            .extra_routes(test_routes(signals.clone()))
            .build()
            .unwrap()
            .serve()
            .await
            .unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let target = listener.local_addr().unwrap();
        let app = gateway_app(&host, target.port());
        tokio::spawn(async move {
            axum::serve(
                listener,
                app.into_make_service_with_connect_info::<SocketAddr>(),
            )
            .await
            .unwrap()
        });
        let public = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = public.local_addr().unwrap().port();
        *host.state.relay.url_override.lock().unwrap() = Some(format!("https://127.0.0.1:{port}"));
        signals.ports.set((host.state.port(), port)).unwrap();
        let proxy = Some(tokio::spawn(proxy(public, target)));

        let profile = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::load(profile.path(), Arc::new(MemoryKeyStore::new())));
        let code = pair(&host, Scope::Full, true);
        let mut env = store
            .add(&format!("http://127.0.0.1:{port}/#pair={code}"), NAME)
            .await
            .unwrap();
        // The store hands out 7430..; tests run side by side, so each takes a port of its own.
        env.port = free_port().await;
        Server {
            _dir: dir,
            _profile: profile,
            host,
            target,
            port,
            proxy,
            env,
            store,
            signals,
        }
    }

    async fn free_port() -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        listener.local_addr().unwrap().port()
    }

    /// Waits for `link` to be in `want`.
    async fn reach(link: &LinkClient, want: LinkState) {
        let mut state = link.state();
        let reached = timeout(LIMIT, state.wait_for(|state| *state == want))
            .await
            .is_ok();
        assert!(reached, "expected {want:?}, still {:?}", *state.borrow());
    }

    /// Serves every path it is asked for, and remembers which.
    #[derive(Default)]
    struct AllFiles {
        asked: Mutex<Vec<String>>,
    }

    impl LocalFiles for AllFiles {
        fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Option<Response>> {
            Box::pin(async move {
                self.asked.lock().unwrap().push(path.to_owned());
                Some(format!("file {path}").into_response())
            })
        }
    }

    fn local_api() -> LocalApi {
        Router::new()
            .route("/api/v1/environments", get(|| async { "local" }))
            .fallback(|| async { (StatusCode::NOT_FOUND, NO_LOCAL_ROUTE) })
    }

    /// The local API's answer for a path it has no route for.
    const NO_LOCAL_ROUTE: &str = "no local route";

    /// A server, a connected link to it, and an endpoint for it.
    struct Window {
        s: Server,
        link: LinkClient,
        endpoint: Endpoint,
        http: reqwest::Client,
    }

    impl Window {
        fn url(&self, path: &str) -> String {
            format!("{}{path}", self.endpoint.url())
        }

        fn port(&self) -> u16 {
            self.s.env.port
        }

        /// `GET path`, with `token` as a bearer if given.
        async fn get(&self, path: &str, token: Option<&str>) -> reqwest::Response {
            let mut request = self.http.get(self.url(path));
            if let Some(token) = token {
                request = request.bearer_auth(token);
            }
            bounded("a response", request.send()).await.unwrap()
        }
    }

    async fn window_with(files: Arc<dyn LocalFiles>) -> Window {
        window_from(server().await, files, OPEN_WAIT).await
    }

    /// A window on `s`, whose requests wait at most `open_wait` for the link.
    async fn window_from(s: Server, files: Arc<dyn LocalFiles>, open_wait: Duration) -> Window {
        let link = LinkClient::start(s.env.clone(), s.store.clone());
        reach(&link, LinkState::Connected).await;
        let endpoint = Endpoint::bind_waiting(&s.env, link.clone(), files, local_api(), open_wait)
            .await
            .unwrap_or_else(|_| panic!("the endpoint binds"));
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        Window {
            s,
            link,
            endpoint,
            http,
        }
    }

    async fn window() -> Window {
        window_with(Arc::new(NoFiles)).await
    }

    async fn text(response: reqwest::Response) -> String {
        bounded("a body", response.text()).await.unwrap()
    }

    #[tokio::test]
    async fn an_api_call_with_the_window_token_reaches_the_server() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        assert!(token.starts_with("mwin_"));
        let hex = &token["mwin_".len()..];
        assert_eq!(hex.len(), 64);
        assert!(hex.bytes().all(|b| b.is_ascii_hexdigit()));
        assert_eq!(w.endpoint.url(), format!("http://127.0.0.1:{}", w.port()));

        let response = w.get("/api/v1/status", Some(&token)).await;
        assert_eq!(response.status(), 200);
        let body: serde_json::Value = serde_json::from_str(&text(response).await).unwrap();
        assert_eq!(body["shellBuild"], crate::assets::shell_build_id());
    }

    #[tokio::test]
    async fn an_api_call_without_a_token_gets_401_and_opens_no_stream() {
        let w = window().await;
        let response = w.get("/api/v1/status", None).await;
        assert_eq!(response.status(), 401);
        assert_eq!(text(response).await, LOCAL_401);
        // With the link stopped, anything that tried it would fail with 502: these never do.
        w.link.stop();
        for path in ["/api/v1/status", "/api/v1/events", "/mcp"] {
            assert_eq!(w.get(path, None).await.status(), 401, "{path}");
        }
        assert_eq!(w.get("/api/v1/status", Some("nope")).await.status(), 502);
    }

    #[tokio::test]
    async fn an_api_call_with_a_wrong_token_gets_the_servers_401() {
        let w = window().await;
        let response = w.get("/api/v1/status", Some("mwin_nope")).await;
        assert_eq!(response.status(), 401);
        assert_ne!(text(response).await, LOCAL_401, "the server answered");
    }

    #[tokio::test]
    async fn no_route_returns_a_token() {
        // Dev mode: the server's dev routes exist, and one of them answers with the shell token.
        let w = window_from(server_with(true).await, Arc::new(NoFiles), OPEN_WAIT).await;
        let window_token = w.endpoint.window_token().to_owned();
        let session = w.link.session_token().expect("a session");
        let shell = w.s.host.state.shell_token.clone();
        let cookie = format!("__Host-mini-relay={session}");

        // The precondition: over the link itself the route exists and hands a credential out.
        // The relay's guard answers it from the session cookie (not the bearer) with the
        // session's token.
        let mut stream = bounded(
            "a stream",
            w.link.open(ReqHead {
                method: "GET".into(),
                path: "/api/v1/dev/shell-token".into(),
                headers: vec![("cookie".into(), cookie.clone())],
                ws: false,
            }),
        )
        .await
        .unwrap();
        stream.end();
        let head = bounded("the head", stream.response()).await.unwrap();
        assert_eq!(head.status, 200);
        let mut direct = Vec::new();
        while let Some(chunk) = bounded("the body", stream.recv()).await {
            direct.extend_from_slice(&chunk.unwrap());
        }
        assert!(String::from_utf8_lossy(&direct).contains(&session));

        // A window that sends the cookie too gets nothing back.
        let request = w
            .http
            .get(w.url("/api/v1/dev/shell-token"))
            .bearer_auth(&window_token)
            .header("cookie", &cookie)
            .send();
        let response = bounded("a response", request).await.unwrap();
        assert_eq!(response.status(), 404);
        let body = text(response).await;
        assert!(!body.contains(&session) && !body.contains(&shell), "{body}");

        // Through the endpoint, nothing under `/api/v1/dev` is reached, whatever the token.
        for path in [
            "/api/v1/dev",
            "/api/v1/dev/",
            "/api/v1/dev/shell-token",
            "/api/v1/dev/x/y",
        ] {
            for token in [None, Some(window_token.as_str()), Some(session.as_str())] {
                let response = w.get(path, token).await;
                assert_eq!(response.status(), 404, "{path} {token:?}");
                assert_eq!(text(response).await, DEV_REFUSED, "{path} {token:?}");
            }
        }
        let post = w
            .http
            .post(w.url("/api/v1/dev/link"))
            .bearer_auth(&window_token)
            .send();
        assert_eq!(bounded("a response", post).await.unwrap().status(), 404);
        // Segment-bounded: a sibling name is not under it.
        let sibling = w.get("/api/v1/developer", Some(&window_token)).await;
        assert_ne!(text(sibling).await, DEV_REFUSED);

        let response = w.get("/api/v1/dev/shell-token", Some(&window_token)).await;
        assert!(!format!("{:?}", response.headers()).contains(&shell));
        assert!(!text(response).await.contains(&shell));
        let response = w.get("/api/v1/dev/shell-token", Some(&window_token)).await;
        let headers = format!("{:?}", response.headers());
        let body = text(response).await;
        for secret in [&window_token, &session] {
            assert!(!body.contains(secret.as_str()), "{body}");
            assert!(!headers.contains(secret.as_str()), "{headers}");
        }
    }

    /// Every `GET` (or `any`) route in `api.rs`'s table, with its parameters filled in.
    fn api_get_routes() -> Vec<String> {
        let source = include_str!("../api.rs");
        let table = source.split("#[cfg(test)]").next().unwrap_or_default();
        let mut paths = Vec::new();
        // Routes before the `/api/v1` nest are the API's, relative to it; those after are the
        // root router's.
        let mut root = false;
        for line in table.lines() {
            root |= line.contains(".nest(\"/api/v1\"");
            let Some(at) = line.find(".route(\"") else {
                continue;
            };
            let rest = &line[at + ".route(\"".len()..];
            let Some((path, methods)) = rest.split_once('"') else {
                continue;
            };
            if !methods.contains("get(") && !methods.contains("any(") {
                continue;
            }
            let filled: Vec<String> = path
                .split('/')
                .map(|segment| match segment {
                    s if s.starts_with("{*") => "a/b.js".to_owned(),
                    s if s.starts_with('{') => "x1".to_owned(),
                    s => s.to_owned(),
                })
                .collect();
            let filled = filled.join("/");
            paths.push(if root {
                filled
            } else {
                format!("/api/v1{filled}")
            });
        }
        assert!(paths.len() > 50, "the route table was read: {paths:?}");
        paths
    }

    #[tokio::test]
    async fn only_shell_and_app_files_are_served_without_a_token() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        let mut served = vec![];
        for path in api_get_routes() {
            // The local host's grant path: a window's endpoint has its own grants (the client
            // endpoint's commit), so this route is not part of what it mirrors.
            if path.starts_with(crate::grants::GRANT_PREFIX) {
                continue;
            }
            let response = w.get(&path, None).await;
            if path.starts_with("/apps/") {
                // Served only under a fresh grant, as on the local host.
                let response = follow_grant(&w, response, &path).await;
                assert_eq!(response.status(), 200, "{path}");
                served.push(path);
            } else if path.starts_with("/shared/v1/fonts/") {
                // The shell's shared fonts: a file of the window's, like the shell's own.
                assert_eq!(response.status(), 200, "{path}");
                assert_eq!(text(response).await, format!("file {path}"));
                served.push(path);
            } else if under(&path, DEV_PREFIX) {
                // Refused before any token or file is looked at.
                assert_eq!(response.status(), 404, "{path}");
                assert_eq!(text(response).await, DEV_REFUSED, "{path}");
            } else {
                assert_eq!(response.status(), 401, "{path}");
            }
        }
        for path in [
            "/mcp",
            "/api",
            "/api/",
            "/api/v1/relay",
            "/api/v1/environments",
            "/_relay/session",
            "/_relay/link",
            "/_relay/font/sans.woff2",
            "/apps/notes",
            "/apps/notes/1.0.0",
        ] {
            assert_eq!(w.get(path, None).await.status(), 401, "{path}");
        }
        for path in [
            "/",
            "/index.html",
            "/assets/index-abc.js",
            "/licenses/NOTICE",
            "/settings/general",
            "/apps/notes/1.0.0/index.html",
        ] {
            let response = w.get(path, None).await;
            let response = if path.starts_with("/apps/") {
                follow_grant(&w, response, path).await
            } else {
                response
            };
            assert_eq!(response.status(), 200, "{path}");
            assert_eq!(text(response).await, format!("file {path}"));
            served.push(path.to_owned());
        }
        let head = bounded("HEAD", w.http.head(w.url("/index.html")).send()).await;
        assert_eq!(head.unwrap().status(), 200);
        served.push("/index.html".into());
        // A file path asked for any other way is not a file.
        let post = bounded("POST", w.http.post(w.url("/index.html")).send()).await;
        assert_eq!(post.unwrap().status(), 401);
        let upgrade = w
            .http
            .get(w.url("/index.html"))
            .header("connection", "upgrade")
            .header("upgrade", "websocket")
            .header("sec-websocket-version", "13")
            .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==");
        assert_eq!(
            bounded("upgrade", upgrade.send()).await.unwrap().status(),
            401
        );
        assert!(
            served.iter().any(|path| path.starts_with("/apps/x1/x1/")),
            "the app file route was walked: {served:?}"
        );
        assert_eq!(*files.asked.lock().unwrap(), served);
    }

    #[tokio::test]
    async fn a_file_the_cache_lacks_comes_from_the_server_and_needs_a_token() {
        let w = window().await;
        assert_eq!(w.get("/", None).await.status(), 401);
        let token = w.endpoint.window_token().to_owned();
        assert_eq!(w.get("/", Some(&token)).await.status(), 200);
        // Asked for by the window's own page: the Referer names the endpoint, not the server, and
        // the server, which serves its files to its own pages only, still serves it.
        let own_page = format!("http://127.0.0.1:{}/", w.port());
        let response = w
            .http
            .get(w.url("/"))
            .bearer_auth(&token)
            .header("referer", own_page)
            .header("sec-fetch-site", "same-origin")
            .send()
            .await
            .unwrap();
        assert_eq!(response.status(), 200);
    }

    #[tokio::test]
    async fn the_environments_api_is_local_and_needs_the_window_token() {
        let w = window().await;
        let window_token = w.endpoint.window_token().to_owned();
        let session = w.link.session_token().expect("a session");
        let response = w.get("/api/v1/environments", Some(&window_token)).await;
        assert_eq!(response.status(), 200);
        assert_eq!(text(response).await, "local");
        // Not the server's: its router has no such route, and its tokens do not open this one.
        let response = w.get("/api/v1/environments/x", Some(&window_token)).await;
        assert_eq!(response.status(), 404);
        assert_eq!(text(response).await, NO_LOCAL_ROUTE);
        for token in [None, Some(session.as_str()), Some("nope")] {
            let response = w.get("/api/v1/environments", token).await;
            assert_eq!(response.status(), 401, "{token:?}");
            assert_eq!(text(response).await, LOCAL_401);
        }
    }

    #[tokio::test]
    async fn a_foreign_origin_or_host_header_gets_403() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let port = w.port();
        let ask = |host: Option<String>, origin: Option<&'static str>, path: &'static str| {
            let mut request = w.http.get(w.url(path)).bearer_auth(&token);
            if let Some(host) = host {
                request = request.header("host", host);
            }
            if let Some(origin) = origin {
                request = request.header("origin", origin);
            }
            async move {
                bounded("a response", request.send())
                    .await
                    .unwrap()
                    .status()
            }
        };
        let own = format!("http://127.0.0.1:{port}");
        let own: &'static str = Box::leak(own.into_boxed_str());
        let other: &'static str = Box::leak(format!("http://localhost:{port}").into_boxed_str());
        for (host, origin) in [
            (Some("evil.test".to_owned()), None),
            (Some(format!("evil.test:{port}")), None),
            (Some("127.0.0.1:1".to_owned()), None),
            (Some("127.0.0.1".to_owned()), None),
            (None, Some("http://evil.test")),
            // A rebound host with a sandboxed frame's origin is refused all the same.
            (Some(format!("evil.test:{port}")), Some("null")),
            (None, Some("https://127.0.0.1")),
            (None, Some(other)),
        ] {
            assert_eq!(
                ask(host.clone(), origin, "/api/v1/status").await,
                403,
                "{host:?} {origin:?}"
            );
            // Before any file or token rule.
            assert_eq!(
                ask(host.clone(), origin, "/").await,
                403,
                "{host:?} {origin:?}"
            );
        }
        assert_eq!(ask(None, Some(own), "/api/v1/status").await, 200);
        assert_eq!(
            ask(
                Some(format!("localhost:{port}")),
                Some(other),
                "/api/v1/status"
            )
            .await,
            200
        );
    }

    #[tokio::test]
    async fn an_event_stream_arrives_incrementally() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let mut response = w.get("/api/v1/test-events", Some(&token)).await;
        assert_eq!(response.status(), 200);
        assert_eq!(response.headers()["content-type"], "text/event-stream");
        let mut seen = String::new();
        // The second event is held back on the server until the first has arrived here.
        while !seen.contains("data: one") {
            let chunk = bounded("the first event", response.chunk()).await.unwrap();
            seen.push_str(&String::from_utf8_lossy(
                &chunk.expect("more of the stream"),
            ));
        }
        assert!(!seen.contains("two"));
        w.s.signals.release.notify_one();
        while let Some(chunk) = bounded("the rest", response.chunk()).await.unwrap() {
            seen.push_str(&String::from_utf8_lossy(&chunk));
        }
        assert_eq!(seen, "data: one\n\ndata: two\n\n");
    }

    #[tokio::test]
    async fn a_pty_websocket_echoes() {
        let w = window().await;
        let url = format!(
            "ws://127.0.0.1:{}/api/v1/ws/pty/test?token={}",
            w.port(),
            w.endpoint.window_token()
        );
        let (mut socket, _) = bounded("the upgrade", tokio_tungstenite::connect_async(url))
            .await
            .unwrap();
        socket
            .send(tungstenite::Message::Binary(b"echo hi\n".to_vec().into()))
            .await
            .unwrap();
        let heard = bounded("the echo", async {
            loop {
                match socket.next().await {
                    Some(Ok(tungstenite::Message::Binary(bytes))) => return bytes,
                    Some(Ok(_)) => continue,
                    other => panic!("the socket ended: {other:?}"),
                }
            }
        })
        .await;
        assert!(String::from_utf8_lossy(&heard).contains("hi"));
        // Without a token the upgrade is refused here.
        let bare = format!("ws://127.0.0.1:{}/api/v1/ws/pty/test", w.port());
        match bounded("a refusal", tokio_tungstenite::connect_async(bare)).await {
            Err(tungstenite::Error::Http(response)) => assert_eq!(response.status(), 401),
            other => panic!("expected 401, got {:?}", other.map(|_| ())),
        }
    }

    #[tokio::test]
    async fn the_app_csp_names_the_endpoint_not_the_server() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let response = w.get("/api/v1/test-headers", Some(&token)).await;
        let csp = response.headers()["content-security-policy"]
            .to_str()
            .unwrap()
            .to_owned();
        let location = response.headers()["location"].to_str().unwrap().to_owned();
        let port = w.port();
        let (host, public) = *w.s.signals.ports.get().unwrap();
        assert!(
            csp.contains(&format!("http://127.0.0.1:{port}/apps/notes/1.0.0/")),
            "{csp}"
        );
        assert!(
            csp.contains(&format!(
                "connect-src http://127.0.0.1:{port} ws://127.0.0.1:{port}"
            )),
            "{csp}"
        );
        for server in [public, host] {
            assert!(!csp.contains(&format!(":{server}")), "{csp}");
        }
        assert_eq!(location, format!("http://127.0.0.1:{port}/next"));
    }

    /// A cached file: served with the headers the server sent with it, naming the server's origin.
    #[derive(Default)]
    struct CachedFile {
        csp: OnceLock<String>,
    }

    impl LocalFiles for CachedFile {
        fn get<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Option<Response>> {
            Box::pin(async move {
                let csp = self.csp.get().expect("the server's CSP").clone();
                Some(([("content-security-policy", csp)], "cached").into_response())
            })
        }
    }

    #[tokio::test]
    async fn a_cached_files_csp_names_the_endpoint_not_the_server() {
        let files = Arc::new(CachedFile::default());
        let w = window_with(files.clone()).await;
        let (host, public) = *w.s.signals.ports.get().unwrap();
        let server_csp = format!(
            "default-src 'self' https://127.0.0.1:{public}/apps/notes/1.0.0/; \
             connect-src https://127.0.0.1:{public} wss://127.0.0.1:{public}"
        );
        files.csp.set(server_csp).unwrap();
        let response = w.get("/assets/app.js", None).await;
        assert_eq!(response.status(), 200);
        let csp = response.headers()["content-security-policy"]
            .to_str()
            .unwrap()
            .to_owned();
        let port = w.port();
        assert!(
            csp.contains(&format!("http://127.0.0.1:{port}/apps/notes/1.0.0/")),
            "{csp}"
        );
        assert!(
            csp.contains(&format!(
                "connect-src http://127.0.0.1:{port} ws://127.0.0.1:{port}"
            )),
            "{csp}"
        );
        for server in [public, host] {
            assert!(!csp.contains(&format!(":{server}")), "{csp}");
        }
    }

    #[tokio::test]
    async fn set_cookie_is_dropped() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let response = w.get("/api/v1/test-headers", Some(&token)).await;
        assert_eq!(response.status(), 200);
        assert!(response.headers().get("set-cookie").is_none());
        assert_eq!(response.headers()["x-test"], "kept");
    }

    #[tokio::test]
    async fn a_port_in_use_fails_with_port_in_use_and_no_other_port_is_tried() {
        let s = server().await;
        let held = TcpListener::bind(("127.0.0.1", s.env.port)).await.unwrap();
        let link = LinkClient::start(s.env.clone(), s.store.clone());
        let files: Arc<dyn LocalFiles> = Arc::new(NoFiles);
        match Endpoint::bind(&s.env, link.clone(), files.clone(), local_api()).await {
            Err(BindError::PortInUse(port)) => assert_eq!(port, s.env.port),
            Err(other) => panic!("expected PortInUse, got {other}"),
            Ok(endpoint) => panic!("bound {} while the port was taken", endpoint.url()),
        }
        drop(held);
        let endpoint = Endpoint::bind(&s.env, link, files, local_api())
            .await
            .unwrap_or_else(|_| panic!("the freed port binds"));
        assert_eq!(endpoint.url(), format!("http://127.0.0.1:{}", s.env.port));
        endpoint.shutdown().await;
    }

    #[tokio::test]
    async fn the_window_token_still_works_after_the_session_is_renewed() {
        let mut w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let first = w.link.session_token().expect("a session");
        // The server forgets the session while the link is down: the client must exchange again.
        w.s.stop().await;
        reach(&w.link, LinkState::Offline).await;
        w.s.host
            .state
            .store
            .token_delete(&crate::state::hash_token(&first))
            .unwrap();
        w.s.start().await;
        reach(&w.link, LinkState::Connected).await;
        let second = w.link.session_token().expect("a new session");
        assert_ne!(second, first);
        assert_eq!(w.endpoint.window_token(), token);
        assert_eq!(w.get("/api/v1/status", Some(&token)).await.status(), 200);
        assert_eq!(w.get("/api/v1/status", Some(&first)).await.status(), 401);
    }

    #[tokio::test]
    async fn a_request_while_the_link_is_down_gets_504_once_the_wait_runs_out() {
        let mut w = window_from(server().await, Arc::new(NoFiles), SHORT_WAIT).await;
        let token = w.endpoint.window_token().to_owned();
        let session = w.link.session_token().expect("a session");
        w.s.stop().await;
        reach(&w.link, LinkState::Offline).await;
        // The window's token waits for a session, any other token for a stream: both under
        // the one bound, which a 10 s wait inside the link would overrun.
        for token in [&token, &session] {
            let request = w
                .http
                .get(w.url("/api/v1/test-hold"))
                .bearer_auth(token)
                .send();
            let response = timeout(OPEN_WAIT / 2, request)
                .await
                .expect("an answer within the endpoint's bound")
                .unwrap();
            assert_eq!(response.status(), 504);
        }
        assert_eq!(w.s.signals.holds.load(Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_request_after_the_link_is_stopped_fails_at_once_with_502() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let session = w.link.session_token().expect("a session");
        w.link.stop();
        // `window()` waits the full 10 s: an answer well before it is not a timeout.
        for token in [&token, &session] {
            let request = w
                .http
                .get(w.url("/api/v1/test-hold"))
                .bearer_auth(token)
                .send();
            let response = timeout(OPEN_WAIT / 2, request)
                .await
                .expect("an answer at once")
                .unwrap();
            assert_eq!(response.status(), 502);
        }
        assert_eq!(w.s.signals.holds.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn the_token_parameter_is_cut_and_the_rest_of_the_query_kept_byte_for_byte() {
        let cut = |target: &str| target_without_token(&target.parse::<Uri>().unwrap());
        assert_eq!(
            cut("/ws?a=%20b&flag&token=X&c=1+2&token=Y").as_deref(),
            Some("/ws?a=%20b&flag&c=1+2")
        );
        assert_eq!(cut("/ws?token=X").as_deref(), Some("/ws"));
        assert_eq!(cut("/ws").as_deref(), Some("/ws"));
        assert_eq!(
            cut("/ws?tokens=1&x=%2F").as_deref(),
            Some("/ws?tokens=1&x=%2F")
        );
        assert_eq!(cut("/ws?token&a=1").as_deref(), Some("/ws?a=1"));
    }

    #[tokio::test]
    async fn only_the_environments_api_and_below_is_local() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let response = w.get("/api/v1/environmentsX", Some(&token)).await;
        assert_eq!(response.status(), 404);
        assert_ne!(text(response).await, NO_LOCAL_ROUTE, "answered locally");
        // Without a token it is no local route either: the endpoint's own 401.
        let response = w.get("/api/v1/environmentsX", None).await;
        assert_eq!(text(response).await, LOCAL_401);
    }

    #[tokio::test]
    async fn an_environment_without_a_port_is_refused() {
        let s = server().await;
        let mut env = s.env.clone();
        env.port = 0;
        let link = LinkClient::start(env.clone(), s.store.clone());
        match Endpoint::bind(&env, link, Arc::new(NoFiles), local_api()).await {
            Err(BindError::Io(error)) => {
                assert_eq!(error.kind(), io::ErrorKind::InvalidInput);
                assert_eq!(error.to_string(), "this environment has no port");
            }
            Err(BindError::PortInUse(port)) => panic!("PortInUse({port})"),
            Err(BindError::Unknown(id)) => panic!("Unknown({id})"),
            Ok(endpoint) => panic!("bound {}", endpoint.url()),
        }
    }

    #[tokio::test]
    async fn a_request_in_flight_when_the_link_drops_gets_502_and_is_not_resent() {
        let mut w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let request = w
            .http
            .get(w.url("/api/v1/test-hold"))
            .bearer_auth(&token)
            .send();
        let pending = tokio::spawn(request);
        bounded("the server's handler", w.s.signals.entered.notified()).await;
        w.s.stop().await;
        let response = bounded("an answer", pending).await.unwrap().unwrap();
        assert_eq!(response.status(), 502);
        w.s.start().await;
        reach(&w.link, LinkState::Connected).await;
        assert_eq!(w.get("/api/v1/status", Some(&token)).await.status(), 200);
        assert_eq!(w.s.signals.holds.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn a_response_cut_by_a_link_drop_is_an_error_to_the_client() {
        let mut w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let mut response = w.get("/api/v1/test-cut", Some(&token)).await;
        assert_eq!(response.status(), 200);
        let first = bounded("the first chunk", response.chunk()).await.unwrap();
        assert_eq!(first.as_deref(), Some(&b"first"[..]));
        w.s.stop().await;
        let rest = bounded("the cut", response.chunk()).await;
        assert!(rest.is_err(), "a cut body must fail, got {rest:?}");
    }

    #[tokio::test]
    async fn a_head_over_the_frame_limit_gets_431() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let big = "a".repeat(FRAME_MAX);
        let request = w
            .http
            .get(w.url("/api/v1/status"))
            .bearer_auth(&token)
            .header("x-big", big);
        let response = bounded("an answer", request.send()).await.unwrap();
        assert_eq!(response.status(), 431);
    }

    #[tokio::test]
    async fn shutdown_closes_the_port_and_ends_in_flight_requests() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let port = w.port();
        let mut events = w.get("/api/v1/test-events", Some(&token)).await;
        let first = bounded("the first event", events.chunk()).await.unwrap();
        assert!(first.is_some());
        let Window {
            s, link, endpoint, ..
        } = w;
        bounded("shutdown", endpoint.shutdown()).await;
        let rest = bounded("the end", events.chunk()).await;
        assert!(rest.is_err(), "an in-flight stream fails, got {rest:?}");
        let mut env = s.env.clone();
        env.port = port;
        let again = Endpoint::bind(&env, link, Arc::new(NoFiles), local_api()).await;
        assert!(again.is_ok(), "the port is free again");
    }

    /// The shell's files as the cache serves them: only once the link has had the server's
    /// hello. Signals each time it is asked.
    struct ShellFiles {
        link: LinkClient,
        asked: Notify,
    }

    impl LocalFiles for ShellFiles {
        fn get<'a>(&'a self, _: &'a str) -> BoxFuture<'a, Option<Response>> {
            Box::pin(async move {
                self.asked.notify_one();
                self.link.server()?;
                Some("the index".into_response())
            })
        }
    }

    /// A window opened while its server cannot be reached: the link has had no hello, as when
    /// a window is restored on a remote environment at launch. The endpoint names the
    /// environment `name`.
    async fn window_before_hello(name: &str, open_wait: Duration) -> (Window, Arc<ShellFiles>) {
        let mut s = server().await;
        s.stop().await;
        window_without_hello(s, name, open_wait).await
    }

    /// A window whose link to `s` starts now, so it has had no hello yet. The endpoint names the
    /// environment `name`.
    async fn window_without_hello(
        s: Server,
        name: &str,
        open_wait: Duration,
    ) -> (Window, Arc<ShellFiles>) {
        let link = LinkClient::start(s.env.clone(), s.store.clone());
        let files = Arc::new(ShellFiles {
            link: link.clone(),
            asked: Notify::new(),
        });
        let mut env = s.env.clone();
        env.name = name.to_owned();
        let endpoint =
            Endpoint::bind_waiting(&env, link.clone(), files.clone(), local_api(), open_wait)
                .await
                .unwrap_or_else(|_| panic!("the endpoint binds"));
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap();
        let w = Window {
            s,
            link,
            endpoint,
            http,
        };
        (w, files)
    }

    #[tokio::test]
    async fn a_shell_request_made_before_the_links_hello_is_served_once_the_link_connects() {
        let (mut w, files) = window_before_hello(NAME, OPEN_WAIT).await;
        let request = tokio::spawn(
            w.http
                .get(w.url("/"))
                .header(header::ACCEPT, "text/html")
                .send(),
        );
        bounded("the endpoint asks for the file", files.asked.notified()).await;
        assert!(w.link.server().is_none(), "the link has had no hello yet");
        w.s.start().await;
        let response = bounded("a response", request).await.unwrap().unwrap();
        assert_eq!(response.status(), 200);
        assert_eq!(text(response).await, "the index");
    }

    #[tokio::test]
    async fn a_shell_request_gets_the_retry_page_when_the_link_never_connects() {
        let (w, _files) = window_before_hello("<Studio & \"co\">'", SHORT_WAIT).await;
        let response = w.get("/", None).await;
        assert_eq!(response.status(), 503);
        let headers = response.headers().clone();
        assert_eq!(headers[header::CACHE_CONTROL], "no-store");
        let page = text(response).await;
        assert!(
            page.contains("Can't reach &lt;Studio &amp; &quot;co&quot;&gt;&#39;. Trying again…"),
            "{page}"
        );
        assert!(
            page.contains(r#"<meta http-equiv="refresh" content="3">"#),
            "{page}"
        );
        assert!(!page.contains("<Studio"), "the name is escaped: {page}");
        assert!(
            !page.contains(w.endpoint.window_token()),
            "no token in the page"
        );
        let server = reqwest::Url::parse(&w.s.env.address).unwrap();
        let server = server.host_str().unwrap();
        assert!(!page.contains(server), "no server address in the page");
        // A navigation elsewhere than `/` is one too when it asks for HTML.
        let response = bounded(
            "a response",
            w.http
                .get(w.url("/settings/general"))
                .header(header::ACCEPT, "text/html,application/xhtml+xml")
                .send(),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), 503);
        assert!(text(response).await.contains("Trying again…"));
    }

    #[tokio::test]
    async fn a_non_navigation_request_gets_a_plain_503_when_the_link_never_connects() {
        let (w, _files) = window_before_hello(NAME, SHORT_WAIT).await;
        let response = bounded(
            "a response",
            w.http
                .get(w.url("/assets/index-abc.js"))
                .header(header::ACCEPT, "*/*")
                .send(),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), 503);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert!(text(response).await.is_empty());
    }

    /// A window restored at launch on an environment whose server signed this computer out
    /// while it was closed: the link ends `Revoked` before any hello.
    async fn revoked_window(name: &str) -> Window {
        let s = server().await;
        let earlier = LinkClient::start(s.env.clone(), s.store.clone());
        reach(&earlier, LinkState::Connected).await;
        let token = earlier.session_token().unwrap();
        earlier.stop();
        // Signs the session out and forgets the device it came from.
        revoke_session(&s.host, &token);
        let (w, _files) = window_without_hello(s, name, SHORT_WAIT).await;
        reach(&w.link, LinkState::Revoked).await;
        w
    }

    /// The parts every no-link page shares, whatever it says: a `503` that is never cached, the
    /// way back to this computer, and nothing of the server's or the window's.
    async fn no_link_page(w: &Window, response: reqwest::Response) -> String {
        assert_eq!(response.status(), 503);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        let page = text(response).await;
        assert!(
            page.contains(r#"<button id="local" hidden>Use this computer instead</button>"#),
            "{page}"
        );
        assert!(
            !page.contains(w.endpoint.window_token()),
            "no token in the page"
        );
        if let Some(server) = reqwest::Url::parse(&w.s.env.address)
            .ok()
            .and_then(|url| url.host_str().map(str::to_owned))
        {
            assert!(!page.contains(&server), "no server address in the page");
        }
        page
    }

    #[tokio::test]
    async fn a_revoked_environments_page_says_to_pair_again_and_does_not_reload() {
        let w = revoked_window(NAME).await;
        let page = no_link_page(&w, w.get("/", None).await).await;
        assert!(
            page.contains(
                "<p>Studio needs to be paired again.</p>\n<p>Remove it and add it again from the environment list.</p>"
            ),
            "{page}"
        );
        assert!(
            !page.contains("refresh"),
            "the page does not reload: {page}"
        );
        assert!(!page.contains("Trying again"), "{page}");
        // Anything that is not a page still gets the bare 503.
        let response = bounded(
            "a response",
            w.http
                .get(w.url("/assets/index-abc.js"))
                .header(header::ACCEPT, "*/*")
                .send(),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), 503);
        assert!(text(response).await.is_empty());
    }

    #[tokio::test]
    async fn the_pair_again_page_escapes_the_environments_name() {
        let w = revoked_window("<Studio & \"co\">'").await;
        let page = no_link_page(&w, w.get("/", None).await).await;
        assert!(
            page.contains("&lt;Studio &amp; &quot;co&quot;&gt;&#39; needs to be paired again."),
            "{page}"
        );
        assert!(!page.contains("<Studio"), "the name is escaped: {page}");
    }

    #[tokio::test]
    async fn a_mismatched_environments_page_says_an_update_is_needed_and_does_not_reload() {
        let mut s = server().await;
        // An address the link refuses before dialling: a final mismatch, whose message comes
        // from the link rather than the page.
        s.env.address = "http://studio.test".to_owned();
        let (w, _files) = window_without_hello(s, NAME, SHORT_WAIT).await;
        let mut state = w.link.state();
        let reached = timeout(
            LIMIT,
            state.wait_for(|state| matches!(state, LinkState::Mismatch { .. })),
        )
        .await
        .is_ok();
        assert!(reached, "the link ends in a mismatch");
        let LinkState::Mismatch { message } = state.borrow().clone() else {
            unreachable!("waited for a mismatch")
        };
        let page = no_link_page(&w, w.get("/", None).await).await;
        assert!(
            page.contains("<p>Studio can't be used until Mini is updated.</p>"),
            "{page}"
        );
        assert!(
            !page.contains(&message),
            "the link's message is not shown: {page}"
        );
        assert!(
            !page.contains("refresh"),
            "the page does not reload: {page}"
        );
        assert!(!page.contains("Trying again"), "{page}");
    }

    #[tokio::test]
    async fn an_offline_environments_page_still_retries() {
        let (w, _files) = window_before_hello(NAME, SHORT_WAIT).await;
        let page = no_link_page(&w, w.get("/", None).await).await;
        assert!(
            matches!(
                *w.link.state().borrow(),
                LinkState::Connecting | LinkState::Offline
            ),
            "the link is still trying"
        );
        assert!(
            page.contains("<p>Can't reach Studio. Trying again…</p>"),
            "{page}"
        );
        assert!(
            page.contains(r#"<meta http-equiv="refresh" content="3">"#),
            "{page}"
        );
    }

    #[tokio::test]
    async fn a_token_less_request_for_an_api_path_is_still_401_with_the_link_up() {
        let w = window().await;
        // Neither waits: with the link up, a token-less request the cache cannot answer is
        // refused at once.
        for path in ["/api/v1/status", "/"] {
            let request = w.http.get(w.url(path)).send();
            let response = timeout(OPEN_WAIT / 2, request)
                .await
                .expect("an answer without waiting for the link")
                .unwrap();
            assert_eq!(response.status(), 401, "{path}");
            assert_eq!(text(response).await, LOCAL_401, "{path}");
        }
    }

    /// A sandboxed frame's `Origin`: an app's page, and any `file:` or `data:` page.
    const NULL: &str = "null";

    /// The `Referer` an app's page on this endpoint sends from its sandboxed frame.
    fn app_page(w: &Window) -> String {
        w.url("/apps/notes/1.0.0/index.html")
    }

    /// `GET path` from a sandboxed frame of an app's page here, with `token` as a bearer if given.
    async fn get_from_null(w: &Window, path: &str, token: Option<&str>) -> reqwest::Response {
        let mut request = w
            .http
            .get(w.url(path))
            .header("origin", NULL)
            .header("referer", app_page(w));
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        bounded("a response", request.send()).await.unwrap()
    }

    /// The cross-origin answer the local host's CORS layer gives a `null` origin: that origin
    /// itself, never with credentials.
    fn assert_null_may_read(response: &reqwest::Response) {
        let headers = response.headers();
        assert_eq!(
            headers
                .get("access-control-allow-origin")
                .and_then(|value| value.to_str().ok()),
            Some(NULL)
        );
        assert!(headers.get("access-control-allow-credentials").is_none());
    }

    #[tokio::test]
    async fn an_apps_script_requested_from_a_sandboxed_frame_is_served() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        let path = "/apps/notes/1.0.0/main.js";
        // Without fetch metadata the Referer names this endpoint's page: a grant and a redirect,
        // then the file under the grant.
        let redirect = get_from_null(&w, path, None).await;
        let granted = redirect.headers()["location"].to_str().unwrap().to_owned();
        let response = follow_grant(&w, redirect, path).await;
        assert_eq!(response.status(), 200);
        assert_null_may_read(&response);
        assert_eq!(text(response).await, format!("file {path}"));
        let head = w
            .http
            .head(w.url(&granted))
            .header("origin", NULL)
            .header("referer", app_page(&w))
            .send();
        assert_eq!(bounded("HEAD", head).await.unwrap().status(), 200);
        assert_eq!(*files.asked.lock().unwrap(), [path, path]);
        // The window's own replies gain no cross-origin header.
        let own = w.get(path, None).await;
        assert!(own.headers().get("access-control-allow-origin").is_none());
    }

    /// Asserts `response` to the public path `path` is the `307` to a grant path for it, and
    /// returns the answer at that grant path, asked for as the redirected request would be.
    async fn follow_grant(
        w: &Window,
        response: reqwest::Response,
        path: &str,
    ) -> reqwest::Response {
        assert_eq!(response.status(), 307, "{path}");
        let location = response.headers()["location"].to_str().unwrap().to_owned();
        assert!(
            location.starts_with(crate::grants::GRANT_PREFIX),
            "{location}"
        );
        assert!(location.ends_with(path), "{location}");
        get_from_null(w, &location, None).await
    }

    /// An app's script, which an app's page loads without a token.
    const APP_SCRIPT: &str = "/apps/notes/1.0.0/main.js";

    /// A page of another website.
    const FOREIGN_PAGE: &str = "https://evil.example/page.html";

    /// `GET path` without a token, sending `headers`.
    async fn get_sending(w: &Window, path: &str, headers: &[(&str, &str)]) -> reqwest::Response {
        let mut request = w.http.get(w.url(path));
        for (name, value) in headers {
            request = request.header(*name, *value);
        }
        bounded("a response", request.send()).await.unwrap()
    }

    /// Asserts `response` is the refusal of a file to a page that is not the window's.
    async fn assert_not_own_page(response: reqwest::Response) {
        assert_eq!(response.status(), 403);
        assert_eq!(text(response).await, crate::auth::NOT_OWN_PAGE);
    }

    #[tokio::test]
    async fn a_null_origin_request_without_a_referer_gets_no_app_file() {
        let w = window_with(Arc::new(AllFiles::default())).await;
        let response = get_sending(&w, APP_SCRIPT, &[("origin", NULL)]).await;
        assert_not_own_page(response).await;
    }

    #[tokio::test]
    async fn a_null_origin_request_with_a_foreign_referer_gets_no_app_file() {
        let w = window_with(Arc::new(AllFiles::default())).await;
        let headers = [("origin", NULL), ("referer", FOREIGN_PAGE)];
        assert_not_own_page(get_sending(&w, APP_SCRIPT, &headers).await).await;
    }

    /// The grant path an app's public path is redirected to (a `307` with no-store), for a request
    /// that carries `headers`.
    async fn grant_path(w: &Window, path: &str, headers: &[(&str, &str)]) -> String {
        let response = get_sending(w, path, headers).await;
        assert_eq!(response.status(), 307);
        assert_eq!(response.headers()["cache-control"], "no-store");
        let location = response.headers()["location"].to_str().unwrap().to_owned();
        assert!(
            location.starts_with(crate::grants::GRANT_PREFIX),
            "{location}"
        );
        assert!(location.ends_with(path), "{location}");
        location
    }

    /// How many grants the endpoint holds for the window's app frames.
    fn grants_held(w: &Window) -> usize {
        w.endpoint.inner.grants.lock().unwrap().len()
    }

    #[tokio::test]
    async fn the_shell_frame_navigation_gets_a_grant_and_the_frame_loads_its_own_files() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        let page = app_page(&w);
        // The shell frames the page: each navigation is handed a fresh grant path.
        let own = [("sec-fetch-site", "same-origin")];
        let granted = grant_path(&w, "/apps/notes/1.0.0/index.html", &own).await;
        let again = grant_path(&w, "/apps/notes/1.0.0/index.html", &own).await;
        assert_ne!(granted, again);
        assert_eq!(grants_held(&w), 2);
        // Its opaque frame loads a script under the grant, naming no Referer or fetch metadata.
        let script = granted.replace("index.html", "main.js");
        let response = get_from_null(&w, &script, None).await;
        assert_eq!(response.status(), 200);
        assert_null_may_read(&response);
        assert_eq!(text(response).await, format!("file {APP_SCRIPT}"));
        assert_eq!(*files.asked.lock().unwrap(), [APP_SCRIPT]);
        // The frame itself, by its public path, gets no grant.
        let headers = [
            ("origin", NULL),
            ("referer", page.as_str()),
            ("sec-fetch-site", "cross-site"),
        ];
        assert_not_own_page(get_sending(&w, APP_SCRIPT, &headers).await).await;
        assert_eq!(files.asked.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_grant_for_one_app_does_not_open_another() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        let own = [("sec-fetch-site", "same-origin")];
        let granted = grant_path(&w, "/apps/notes/1.0.0/index.html", &own).await;
        // Another app, another version, a version that only starts with this one, and paths that
        // climb out of the package: none is under the grant.
        for public in [
            "/apps/other/1.0.0/main.js",
            "/apps/notes/2.0.0/main.js",
            "/apps/notes/1.0.01/main.js",
            "/apps/notes/1.0.0/..%2F..%2Fother/1.0.0/main.js",
            "/apps/notes/1.0.0/%2e%2e/%2e%2e/other/1.0.0/main.js",
            "/apps/notes/1.0.0/../../other/1.0.0/main.js",
        ] {
            let other = granted.replace("/apps/notes/1.0.0/index.html", public);
            let response = get_from_null(&w, &other, None).await;
            assert_eq!(response.status(), 403, "{public}");
            assert_eq!(text(response).await, crate::auth::NOT_OWN_PAGE, "{public}");
        }
        assert!(files.asked.lock().unwrap().is_empty());
        // A made-up grant opens nothing either, with or without fetch metadata.
        let made_up = "/_grant/masset_nope/apps/notes/1.0.0/main.js";
        assert_not_own_page(get_from_null(&w, made_up, None).await).await;
        assert_not_own_page(w.get(made_up, None).await).await;
        assert!(files.asked.lock().unwrap().is_empty());
    }

    /// A cache that holds nothing, so every file it is asked for goes on to the server; it
    /// remembers what it was asked.
    #[derive(Default)]
    struct EmptyCache {
        asked: Mutex<Vec<String>>,
    }

    impl LocalFiles for EmptyCache {
        fn get<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Option<Response>> {
            Box::pin(async move {
                self.asked.lock().unwrap().push(path.to_owned());
                None
            })
        }
    }

    /// The headers of a request from the notes app's sandboxed frame, as a browser with fetch
    /// metadata sends them.
    fn from_app_frame(w: &Window) -> [(&'static str, String); 3] {
        [
            ("origin", NULL.to_owned()),
            ("referer", app_page(w)),
            ("sec-fetch-site", "cross-site".to_owned()),
        ]
    }

    /// `GET path` from the notes app's sandboxed frame, with `token` as a bearer if given.
    async fn get_from_app_frame(w: &Window, path: &str, token: Option<&str>) -> reqwest::Response {
        let mut request = w.http.get(w.url(path));
        for (name, value) in from_app_frame(w) {
            request = request.header(name, value);
        }
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        bounded("a response", request.send()).await.unwrap()
    }

    /// Asserts `response` is the endpoint's own refusal, with no redirect to a grant path.
    async fn assert_no_grant(response: reqwest::Response) {
        assert!(response.headers().get("location").is_none());
        assert!(response
            .headers()
            .get("access-control-allow-origin")
            .is_none());
        assert_not_own_page(response).await;
    }

    #[tokio::test]
    async fn an_app_frame_cannot_get_another_apps_file() {
        // A cached file: refused before the cache is consulted.
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        for path in ["/apps/other/1.0.0/main.js", "/apps/other/1.0.0/index.html"] {
            assert_no_grant(get_from_app_frame(&w, path, None).await).await;
        }
        assert!(files.asked.lock().unwrap().is_empty());
        assert_eq!(grants_held(&w), 0);
        // A file the cache does not hold, which would be fetched from the paired server with the
        // window's credential: refused before the cache or the server is asked.
        let files = Arc::new(EmptyCache::default());
        let w = window_with(files.clone()).await;
        let token = w.endpoint.window_token().to_owned();
        let response = get_from_app_frame(&w, "/apps/other/1.0.0/main.js", Some(&token)).await;
        assert_no_grant(response).await;
        assert!(files.asked.lock().unwrap().is_empty());
        assert_eq!(grants_held(&w), 0);
    }

    #[tokio::test]
    async fn an_app_frame_cannot_get_a_grant_by_naming_its_own_app() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        // Its own page and its own script, by their public paths: no grant, no file.
        for path in ["/apps/notes/1.0.0/index.html", APP_SCRIPT] {
            assert_no_grant(get_from_app_frame(&w, path, None).await).await;
            // A same-site frame (another port of this machine) is no more the window.
            let headers = [("origin", NULL), ("sec-fetch-site", "same-site")];
            assert_no_grant(get_sending(&w, path, &headers).await).await;
        }
        assert!(files.asked.lock().unwrap().is_empty());
        assert_eq!(grants_held(&w), 0);
        // Not with the window's credential either, when the file would come from the server.
        let files = Arc::new(EmptyCache::default());
        let w = window_with(files.clone()).await;
        let token = w.endpoint.window_token().to_owned();
        assert_no_grant(get_from_app_frame(&w, APP_SCRIPT, Some(&token)).await).await;
        assert!(files.asked.lock().unwrap().is_empty());
        assert_eq!(grants_held(&w), 0);
    }

    #[tokio::test]
    async fn a_browser_without_fetch_metadata_keeps_the_old_rule() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        // No `Sec-Fetch-Site`: the Referer decides, as on the local host. This endpoint's page gets a
        // grant and the redirect to it, and the file is served only under the grant path.
        let response = get_from_null(&w, APP_SCRIPT, None).await;
        assert_eq!(response.status(), 307);
        let location = response.headers()["location"].to_str().unwrap().to_owned();
        assert!(
            location.starts_with(crate::grants::GRANT_PREFIX),
            "{location}"
        );
        assert!(location.ends_with(APP_SCRIPT), "{location}");
        assert_eq!(grants_held(&w), 1);
        assert!(files.asked.lock().unwrap().is_empty());
        let response = get_from_null(&w, &location, None).await;
        assert_eq!(response.status(), 200);
        assert_null_may_read(&response);
        assert_eq!(text(response).await, format!("file {APP_SCRIPT}"));
        // Any other page gets nothing.
        let headers = [("origin", NULL), ("referer", FOREIGN_PAGE)];
        assert_no_grant(get_sending(&w, APP_SCRIPT, &headers).await).await;
        assert_no_grant(get_sending(&w, APP_SCRIPT, &[("origin", NULL)]).await).await;
        assert_eq!(*files.asked.lock().unwrap(), [APP_SCRIPT]);
        assert_eq!(grants_held(&w), 1);
    }

    #[tokio::test]
    async fn a_refused_request_mints_nothing() {
        let w = window_with(Arc::new(AllFiles::default())).await;
        let own = [("sec-fetch-site", "same-origin")];
        grant_path(&w, "/apps/notes/1.0.0/index.html", &own).await;
        assert_eq!(grants_held(&w), 1);
        let foreign = [("sec-fetch-site", "cross-site"), ("referer", FOREIGN_PAGE)];
        for headers in [&foreign[..], &[("sec-fetch-site", "same-site")]] {
            assert_no_grant(get_sending(&w, "/apps/notes/1.0.0/index.html", headers).await).await;
        }
        assert_no_grant(get_from_app_frame(&w, APP_SCRIPT, None).await).await;
        assert_eq!(grants_held(&w), 1);
    }

    /// The earlier rules come first, then the mint: a request that says `same-origin` but names
    /// another site's page in `Referer` is refused with nothing minted, as on the local host.
    #[tokio::test]
    async fn a_same_origin_request_naming_a_foreign_page_mints_nothing() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        for path in ["/apps/notes/1.0.0/index.html", APP_SCRIPT] {
            let headers = [("sec-fetch-site", "same-origin"), ("referer", FOREIGN_PAGE)];
            assert_no_grant(get_sending(&w, path, &headers).await).await;
        }
        assert_eq!(grants_held(&w), 0);
        assert!(files.asked.lock().unwrap().is_empty());
    }

    /// `GET target` to the window's endpoint as raw bytes, so no client normalises it: status and reply.
    async fn raw_get(w: &Window, target: &str) -> (u16, String) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", w.port()))
            .await
            .unwrap();
        let request = format!(
            "GET {target} HTTP/1.1\r\nhost: 127.0.0.1:{}\r\norigin: null\r\nsec-fetch-site: cross-site\r\nconnection: close\r\n\r\n",
            w.port()
        );
        stream.write_all(request.as_bytes()).await.unwrap();
        let mut reply = Vec::new();
        stream.read_to_end(&mut reply).await.unwrap();
        let reply = String::from_utf8_lossy(&reply).into_owned();
        let status = reply
            .split(' ')
            .nth(1)
            .and_then(|s| s.parse().ok())
            .expect("a status line");
        (status, reply)
    }

    /// A `..` under a grant, sent as the raw bytes a browser never sends (plain and
    /// percent-encoded), opens nothing outside the package and asks nothing of the cache.
    #[tokio::test]
    async fn a_raw_dot_dot_under_a_grant_does_not_climb_out_of_the_package() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        let granted = grant_path(
            &w,
            "/apps/notes/1.0.0/index.html",
            &[("sec-fetch-site", "same-origin")],
        )
        .await;
        let (status, _) = raw_get(&w, &granted.replace("index.html", "main.js")).await;
        assert_eq!(status, 200, "the grant itself works over a raw request");
        files.asked.lock().unwrap().clear();
        for public in [
            "/apps/notes/1.0.0/../../other/1.0.0/main.js",
            "/apps/notes/1.0.0/./../../other/1.0.0/main.js",
            "/apps/notes/1.0.0/..%2F..%2Fother/1.0.0/main.js",
            "/apps/notes/1.0.0/%2e%2e/%2e%2e/other/1.0.0/main.js",
            "/apps/notes/1.0.0/%2E%2E%2F%2E%2E%2Fother%2F1.0.0%2Fmain.js",
        ] {
            let (status, reply) =
                raw_get(&w, &granted.replace("/apps/notes/1.0.0/index.html", public)).await;
            assert_eq!(status, 403, "{public}");
            assert!(
                reply.ends_with(crate::auth::NOT_OWN_PAGE),
                "{public}: {reply}"
            );
        }
        assert!(files.asked.lock().unwrap().is_empty());
    }

    /// The paired server's CSP is peer data: a grant left empty, or a CSP cut short, leaves it as
    /// it came, and nothing panics.
    #[test]
    fn an_unexpected_csp_from_the_server_is_left_unchanged() {
        for csp in [
            "default-src 'self' http://127.0.0.1:1/_grant/apps/notes/1.0.0/; img-src 'self'",
            "default-src 'self' http://127.0.0.1:1/_grant//apps/notes/1.0.0/",
            "default-src 'self' http://127.0.0.1:1/_grant/apps/notes/1.0.0/",
            "default-src 'self' http://127.0.0.1:1/_grant",
            "default-src 'self' http://127.0.0.1:1/_grant/masset_x/apps/notes/1.0",
        ] {
            let mut headers = HeaderMap::new();
            headers.insert(
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static(csp),
            );
            name_grant_in_csp(&mut headers, "masset_new", "/apps/notes/1.0.0/index.html");
            assert_eq!(headers[header::CONTENT_SECURITY_POLICY], csp);
        }
        // The expected shape is still rewritten: the server's own grant is replaced by this one.
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("default-src 'self' http://127.0.0.1:1/_grant/masset_old/apps/notes/1.0.0/; connect-src http://127.0.0.1:1/api/v1/apps/notes/1.0.0/"),
        );
        name_grant_in_csp(&mut headers, "masset_new", "/apps/notes/1.0.0/index.html");
        assert_eq!(
            headers[header::CONTENT_SECURITY_POLICY],
            "default-src 'self' http://127.0.0.1:1/_grant/masset_new/apps/notes/1.0.0/; connect-src http://127.0.0.1:1/api/v1/apps/notes/1.0.0/"
        );
    }

    #[tokio::test]
    async fn a_grant_path_names_itself_alone_in_the_app_csp() {
        let files = Arc::new(CachedFile::default());
        let w = window_with(files.clone()).await;
        let (_, public) = *w.s.signals.ports.get().unwrap();
        files
            .csp
            .set(format!(
                "default-src 'self' https://127.0.0.1:{public}/apps/notes/1.0.0/; \
                 img-src https://127.0.0.1:{public}/apps/notes/1.0.0/"
            ))
            .unwrap();
        let own = [("sec-fetch-site", "same-origin")];
        let granted = grant_path(&w, "/apps/notes/1.0.0/index.html", &own).await;
        let script = granted.replace("index.html", "app.js");
        let response = get_from_null(&w, &script, None).await;
        assert_eq!(response.status(), 200);
        let csp = response.headers()["content-security-policy"]
            .to_str()
            .unwrap()
            .to_owned();
        let grant = granted.trim_end_matches("/apps/notes/1.0.0/index.html");
        let port = w.port();
        assert!(
            csp.contains(&format!("http://127.0.0.1:{port}{grant}/apps/notes/1.0.0/")),
            "{csp}"
        );
        assert!(!csp.contains(&format!("{port}/apps/notes")), "{csp}");
    }

    #[tokio::test]
    async fn a_cross_site_script_include_gets_no_app_file() {
        let w = window_with(Arc::new(AllFiles::default())).await;
        for path in [APP_SCRIPT, "/assets/index-abc.js"] {
            let headers = [("sec-fetch-site", "cross-site"), ("referer", FOREIGN_PAGE)];
            assert_not_own_page(get_sending(&w, path, &headers).await).await;
            // A browser that sends no fetch metadata is judged by the Referer alone.
            let headers = [("referer", FOREIGN_PAGE)];
            assert_not_own_page(get_sending(&w, path, &headers).await).await;
        }
    }

    /// Requests from pages that are not the window's: a sandboxed frame without a Referer, one
    /// naming another site, and another site's script include.
    const FOREIGN_REQUESTS: [&[(&str, &str)]; 3] = [
        &[("origin", NULL)],
        &[("origin", NULL), ("referer", FOREIGN_PAGE)],
        &[("sec-fetch-site", "cross-site"), ("referer", FOREIGN_PAGE)],
    ];

    #[tokio::test]
    async fn a_refused_app_file_request_fetches_nothing_from_the_server() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        for headers in FOREIGN_REQUESTS {
            assert_not_own_page(get_sending(&w, APP_SCRIPT, headers).await).await;
        }
        assert!(files.asked.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_refused_shell_file_request_fetches_nothing_from_the_server() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        for path in ["/assets/index-abc.js", "/"] {
            // A sandboxed frame gets none of the shell's files, as before: the token-less 401.
            for headers in &FOREIGN_REQUESTS[..2] {
                let response = get_sending(&w, path, headers).await;
                assert_eq!(response.status(), 401, "{path}");
                assert_eq!(text(response).await, LOCAL_401, "{path}");
            }
            // Another site's page that is not sandboxed is refused as a foreign page.
            assert_not_own_page(get_sending(&w, path, FOREIGN_REQUESTS[2]).await).await;
        }
        assert!(files.asked.lock().unwrap().is_empty());
    }

    /// Asserts a file request from a page that is not the window's was refused before anything
    /// was asked of the cache (which fetches a miss from the server) or forwarded to the server:
    /// the endpoint's own fixed 403, with nothing that lets the page read it.
    async fn assert_refused_before_the_server(response: reqwest::Response, files: &AllFiles) {
        assert!(response
            .headers()
            .get("access-control-allow-origin")
            .is_none());
        assert_not_own_page(response).await;
        assert!(files.asked.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_sandboxed_request_with_a_made_up_token_gets_no_app_file() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        for headers in &FOREIGN_REQUESTS[..2] {
            let headers = [*headers, &[("authorization", "Bearer x")]].concat();
            let response = get_sending(&w, APP_SCRIPT, &headers).await;
            assert_refused_before_the_server(response, &files).await;
        }
    }

    /// An app frame's font request has no token. The shared fonts are the same public bytes in every Mini, so the
    /// endpoint answers from its own copy and asks the server and the cache nothing.
    #[tokio::test]
    async fn a_sandboxed_frame_loads_the_shared_fonts_from_this_computer() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        let path = "/shared/v1/fonts/GoogleSansCode-Variable-Latin.woff2";
        let response = get_sending(&w, path, FOREIGN_REQUESTS[0]).await;
        assert_eq!(response.status(), 200);
        assert_eq!(response.headers()["content-type"], "font/woff2");
        assert!(response.headers().contains_key("access-control-allow-origin"));
        assert_eq!(response.bytes().await.unwrap().as_ref(), crate::assets::FONT_MONO);
        assert!(files.asked.lock().unwrap().is_empty());
        let other = get_sending(&w, "/shared/v1/fonts/other.woff2", FOREIGN_REQUESTS[0]).await;
        assert_ne!(other.status(), 200);
    }

    #[tokio::test]
    async fn a_sandboxed_request_with_a_made_up_token_gets_no_shell_file() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        for path in ["/assets/index-abc.js", "/"] {
            for headers in &FOREIGN_REQUESTS[..2] {
                let headers = [*headers, &[("authorization", "Bearer x")]].concat();
                let response = get_sending(&w, path, &headers).await;
                assert_refused_before_the_server(response, &files).await;
            }
        }
    }

    #[tokio::test]
    async fn a_sandboxed_preflight_for_a_file_is_answered_only_to_the_windows_pages() {
        let w = window_with(Arc::new(AllFiles::default())).await;
        let preflight = |headers: &[(&str, &str)]| {
            let mut request = w
                .http
                .request(Method::OPTIONS, w.url(APP_SCRIPT))
                .header("access-control-request-method", "GET")
                .header("access-control-request-headers", "authorization");
            for (name, value) in headers {
                request = request.header(*name, *value);
            }
            bounded("a preflight", request.send())
        };
        for headers in &FOREIGN_REQUESTS[..2] {
            let response = preflight(headers).await.unwrap();
            assert!(response
                .headers()
                .get("access-control-allow-origin")
                .is_none());
            assert_not_own_page(response).await;
        }
        let page = app_page(&w);
        let response = preflight(&[("origin", NULL), ("referer", page.as_str())])
            .await
            .unwrap();
        assert_eq!(response.status(), 204);
        assert_null_may_read(&response);
    }

    #[tokio::test]
    async fn a_foreign_page_framing_an_app_page_without_a_referer_gets_nothing() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        // `<iframe referrerpolicy="no-referrer">` on another site: the frame's navigation carries
        // no Origin and no Referer, and the browser reports it cross-site.
        let headers = [("accept", "text/html"), ("sec-fetch-site", "cross-site")];
        let response = get_sending(&w, "/apps/notes/1.0.0/index.html", &headers).await;
        assert_not_own_page(response).await;
        assert!(files.asked.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn the_windows_first_navigation_still_loads() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        // The desktop webview's first load sends no Origin and no Referer; a browser typing the
        // URL also sends `Sec-Fetch-Site: none`.
        let response = get_sending(&w, "/", &[("accept", "text/html")]).await;
        assert_eq!(response.status(), 200);
        let typed = [("accept", "text/html"), ("sec-fetch-site", "none")];
        assert_eq!(get_sending(&w, "/", &typed).await.status(), 200);
        // The shell's own scripts then name the shell's page.
        let shell = w.url("/");
        let headers = [
            ("referer", shell.as_str()),
            ("sec-fetch-site", "same-origin"),
        ];
        let script = get_sending(&w, "/assets/index-abc.js", &headers).await;
        assert_eq!(script.status(), 200);
        assert_eq!(
            *files.asked.lock().unwrap(),
            ["/", "/", "/assets/index-abc.js"]
        );
    }

    /// Serves every path as an HTML page that asks for no Referer at all.
    struct NoReferrerPages;

    impl LocalFiles for NoReferrerPages {
        fn get<'a>(&'a self, _path: &'a str) -> BoxFuture<'a, Option<Response>> {
            Box::pin(async {
                let headers = [
                    (header::CONTENT_TYPE, "text/html; charset=utf-8"),
                    (header::REFERRER_POLICY, "no-referrer"),
                ];
                Some((headers, "<!doctype html>").into_response())
            })
        }
    }

    #[tokio::test]
    async fn app_html_is_served_with_a_referrer_policy() {
        let w = window_with(Arc::new(NoReferrerPages)).await;
        let shell = w.url("/");
        // The shell frames an app's page: a same-origin navigation naming the shell.
        let headers = [
            ("referer", shell.as_str()),
            ("sec-fetch-site", "same-origin"),
        ];
        let granted = grant_path(&w, "/apps/notes/1.0.0/index.html", &headers).await;
        let page = get_sending(&w, &granted, &headers).await;
        assert_eq!(page.status(), 200);
        let policy = page
            .headers()
            .get("referrer-policy")
            .map(|v| v.to_str().unwrap());
        assert_eq!(policy, Some(crate::auth::APP_REFERRER_POLICY));
        // The shell's own page is not an app's: its policy is left as served.
        let own = get_sending(&w, "/", &[("accept", "text/html")]).await;
        let policy = own
            .headers()
            .get("referrer-policy")
            .map(|v| v.to_str().unwrap());
        assert_eq!(policy, Some("no-referrer"));
    }

    #[tokio::test]
    async fn a_null_origin_without_a_token_reaches_no_api() {
        let files = Arc::new(AllFiles::default());
        let w = window_with(files.clone()).await;
        for path in [
            "/api/v1/test-hold",
            "/api/v1/environments",
            "/",
            "/index.html",
            "/assets/index-abc.js",
            "/apps/notes",
        ] {
            let response = get_from_null(&w, path, None).await;
            assert_eq!(response.status(), 401, "{path}");
            assert_eq!(text(response).await, LOCAL_401, "{path}");
        }
        let post = w
            .http
            .post(w.url("/api/v1/test-hold"))
            .header("origin", NULL)
            .send();
        assert_eq!(bounded("POST", post).await.unwrap().status(), 401);
        let upgrade = w
            .http
            .get(w.url("/api/v1/ws/pty/test"))
            .header("origin", NULL)
            .header("connection", "upgrade")
            .header("upgrade", "websocket")
            .header("sec-websocket-version", "13")
            .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==");
        assert_eq!(
            bounded("upgrade", upgrade.send()).await.unwrap().status(),
            401
        );
        assert_eq!(w.s.signals.holds.load(Ordering::SeqCst), 0);
        assert!(files.asked.lock().unwrap().is_empty(), "no shell file");
        // The window's own origin, token-less, with the link up: still the 401.
        let own = format!("http://127.0.0.1:{}", w.port());
        let response = w.http.get(w.url("/api/v1/status")).header("origin", own);
        let response = bounded("a response", response.send()).await.unwrap();
        assert_eq!(response.status(), 401);
        assert_eq!(text(response).await, LOCAL_401);
    }

    #[tokio::test]
    async fn a_null_origin_with_the_apps_token_is_forwarded() {
        let w = window().await;
        // A token the server issued, which the endpoint carries as it is: an app's token is one.
        let token = w.link.session_token().expect("a session");
        let response = get_from_null(&w, "/api/v1/status", Some(&token)).await;
        assert_eq!(response.status(), 200);
        assert_null_may_read(&response);
        let body: serde_json::Value = serde_json::from_str(&text(response).await).unwrap();
        assert_eq!(body["shellBuild"], crate::assets::shell_build_id());
        // A token the server refuses: the server's 401, not the endpoint's.
        let response = get_from_null(&w, "/api/v1/status", Some("mini_nope")).await;
        assert_eq!(response.status(), 401);
        assert_ne!(text(response).await, LOCAL_401);
    }

    #[tokio::test]
    async fn a_preflight_from_a_sandboxed_frame_is_answered() {
        let w = window().await;
        let preflight = w
            .http
            .request(reqwest::Method::OPTIONS, w.url("/api/v1/test-hold"))
            .header("origin", NULL)
            .header("access-control-request-method", "POST")
            .header(
                "access-control-request-headers",
                "authorization,content-type",
            );
        let response = bounded("a preflight", preflight.send()).await.unwrap();
        assert!(response.status().is_success(), "{}", response.status());
        assert_null_may_read(&response);
        let listed = |name: &str| {
            response
                .headers()
                .get(name)
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default()
                .to_ascii_lowercase()
        };
        assert!(listed("access-control-allow-methods").contains("post"));
        let allowed = listed("access-control-allow-headers");
        assert!(allowed.contains("authorization") && allowed.contains("content-type"));
        assert_eq!(w.s.signals.holds.load(Ordering::SeqCst), 0);
        // From the window's own origin a preflight is not answered: it never needs one.
        let own = format!("http://127.0.0.1:{}", w.port());
        let preflight = w
            .http
            .request(reqwest::Method::OPTIONS, w.url("/api/v1/test-hold"))
            .header("origin", own)
            .header("access-control-request-method", "POST");
        let response = bounded("a preflight", preflight.send()).await.unwrap();
        assert_eq!(response.status(), 401);
        assert!(response
            .headers()
            .get("access-control-allow-origin")
            .is_none());
    }

    #[tokio::test]
    async fn a_foreign_origin_is_still_refused() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let other_port = format!("http://127.0.0.1:{}", w.port() ^ 1);
        for origin in ["https://evil.example", other_port.as_str(), "nulls", "Null"] {
            for path in ["/api/v1/status", "/apps/notes/1.0.0/main.js"] {
                let request = w
                    .http
                    .get(w.url(path))
                    .bearer_auth(&token)
                    .header("origin", origin);
                let response = bounded("a response", request.send()).await.unwrap();
                assert_eq!(response.status(), 403, "{origin} {path}");
            }
        }
    }

    #[tokio::test]
    async fn a_second_origin_header_is_still_refused() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let own = format!("http://127.0.0.1:{}", w.port());
        for (first, second) in [(NULL, NULL), (NULL, own.as_str()), (own.as_str(), NULL)] {
            let request = w
                .http
                .get(w.url("/apps/notes/1.0.0/main.js"))
                .bearer_auth(&token)
                .header("origin", first)
                .header("origin", second);
            let response = bounded("a response", request.send()).await.unwrap();
            assert_eq!(response.status(), 403, "{first} {second}");
        }
    }

    #[tokio::test]
    async fn a_rebound_host_is_still_refused() {
        let w = window().await;
        let token = w.endpoint.window_token().to_owned();
        let port = w.port();
        for host in [
            "evil.test".to_owned(),
            format!("evil.test:{port}"),
            "127.0.0.1:1".to_owned(),
        ] {
            for origin in [None, Some(NULL)] {
                let mut request = w
                    .http
                    .get(w.url("/apps/notes/1.0.0/main.js"))
                    .bearer_auth(&token)
                    .header("host", host.as_str());
                if let Some(origin) = origin {
                    request = request.header("origin", origin);
                }
                let response = bounded("a response", request.send()).await.unwrap();
                assert_eq!(response.status(), 403, "{host} {origin:?}");
            }
        }
    }

    #[tokio::test]
    async fn a_null_origin_does_not_wait_for_the_link() {
        let (w, files) = window_before_hello(NAME, OPEN_WAIT).await;
        assert!(w.link.server().is_none(), "the link has had no hello yet");
        for path in ["/", "/index.html", "/assets/index-abc.js"] {
            let request = w
                .http
                .get(w.url(path))
                .header("origin", NULL)
                .header(header::ACCEPT, "text/html")
                .send();
            let response = timeout(OPEN_WAIT / 2, request)
                .await
                .expect("an answer without waiting for the link")
                .unwrap();
            assert_eq!(response.status(), 401, "{path}");
            assert_eq!(text(response).await, LOCAL_401, "{path}");
        }
        assert!(
            timeout(Duration::ZERO, files.asked.notified())
                .await
                .is_err(),
            "no shell file was asked for"
        );
    }
}
