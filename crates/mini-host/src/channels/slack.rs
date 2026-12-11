//! Slack over Socket Mode: direct messages with the bot, no public URL.
//!
//! Web API calls (`auth.test`, `apps.connections.open`, `chat.postMessage`, `reactions.add`, `files.info`) carry
//! their token in the `Authorization` header, and so does the download of a file, which goes to Slack's file
//! host and nowhere else. The socket's address carries a one-use ticket, so no error built here repeats an
//! address, and nothing Slack said is repeated unless it is shaped like one of its error codes.
//!
//! **Session.** The first `poll` asks who the bot is, then opens the socket; a task per socket reads it from
//! then on, whether or not a poll is running, so a dropped poll loses nothing and pings are always answered.
//! `session_ended` closes every socket and forgets what was read. Each task also pings its socket, and one
//! that has gone quiet (a sleeping laptop, a changed network) is treated as closed.
//!
//! **Acknowledgement.** Slack sends an envelope again until it is acknowledged. An envelope carrying a
//! message for the owner is acknowledged when the engine comes back for the next batch, which it does only
//! after dealing with the last, never when the message is read off the socket: a message the host did not
//! get to is sent again, and its `message_id` is the same each time, so the engine drops the repeat.
//! Every other envelope is acknowledged at once.
use super::adapter::{
    credential, Attachment, AttachmentKind, Batch, BoxFut, ChannelAdapter, ChannelError, CredentialField, FileOut, Identity, Inbound,
    Sender, MAX_RETRY_AFTER,
};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::{
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};
use tokio::{
    sync::{mpsc, Notify},
    task::JoinHandle,
    time::Instant,
};
use tokio_tungstenite::tungstenite::{protocol::WebSocketConfig, Message};
use zeroize::Zeroizing;

const BASE: &str = "https://slack.com/api";
const AUTH_TEST: &str = "auth.test";
const OPEN: &str = "apps.connections.open";
const POST_MESSAGE: &str = "chat.postMessage";
const ADD_REACTION: &str = "reactions.add";
const FILES_INFO: &str = "files.info";
const UPDATE: &str = "chat.update";
const DELETE: &str = "chat.delete";
const UPLOAD_URL: &str = "files.getUploadURLExternal";
const COMPLETE_UPLOAD: &str = "files.completeUploadExternal";
/// Slack's name for [`super::adapter::RECEIVED_EMOJI`]: it takes names, not the character.
const RECEIVED_REACTION: &str = "eyes";

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
/// A file takes longer than a Web API call.
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(40);
/// Everything a poll does before it starts waiting: who the bot is, the socket's address, the socket.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// How long a poll waits for a message. With `CONNECT_TIMEOUT` on top it stays inside the bridge's 30 seconds.
const WAIT: Duration = Duration::from_secs(15);
/// Used when a rate limit carries no `Retry-After`.
const DEFAULT_RETRY: Duration = Duration::from_secs(5);
/// How often a socket is pinged. One that says nothing at all for twice this long is taken as closed.
const KEEPALIVE: Duration = Duration::from_secs(30);
/// Messages kept for the next poll. Past this an envelope is left unacknowledged, for Slack to send again.
const MAX_WAITING: usize = 256;
/// Envelopes are small; nothing Slack sends for a direct message comes near this.
const MAX_FRAME_BYTES: usize = 1 << 20;
const MAX_ERROR_CODE_CHARS: usize = 64;
/// The longest file id taken from an event. Slack's are about a dozen characters.
const MAX_FILE_ID_CHARS: usize = 64;
/// The longest file name sent with an upload; a longer one keeps its start and its ending.
const MAX_FILE_NAME_CHARS: usize = 200;
/// The longest text sent along with a file.
const MAX_CAPTION_CHARS: usize = 1000;

/// The one host Slack serves a workspace's files from, and takes uploads at. The bot token is sent to no
/// other, and a file's bytes are sent to no other.
const FILE_HOST: &str = "files.slack.com";

const SOCKET_CLOSED: &str = "the Slack Socket Mode connection closed";
const SOCKET_OFF: &str = "Socket Mode is switched off for the Slack app";

const FIELDS: &[CredentialField] = &[
    CredentialField {
        key: "appToken",
        label: "App-level token",
        help: "Starts with xapp-. Basic Information, App-Level Tokens, with the connections:write scope.",
    },
    CredentialField {
        key: "botToken",
        label: "Bot token",
        help: "Starts with xoxb-. OAuth & Permissions, Bot User OAuth Token, shown once the app is installed.",
    },
];

const SETUP_HELP: &str = "\
Create an app at api.slack.com/apps (From scratch).
Socket Mode: turn it on, and create the app-level token it offers with the connections:write scope.
OAuth & Permissions: add the bot scopes im:history, chat:write, reactions:write, files:read and files:write.
Event Subscriptions: turn on, and under bot events subscribe to message.im.
App Home: turn on the Messages tab and allow people to send messages from it.
Install the app to your workspace, then copy the Bot User OAuth Token.
Paste both tokens here.";

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

pub struct Slack {
    /// `None` only if the HTTP client could not be built; every call then fails as `Transient`.
    http: Option<reqwest::Client>,
    base: String,
    wait: Duration,
    keepalive: Duration,
    /// One more origin (`http://127.0.0.1:<port>`) a file may be downloaded from (tests). Otherwise only
    /// [`FILE_HOST`], over `https`.
    files_at: Option<String>,
    session: Mutex<Option<Session>>,
}

/// What `identify` began and `session_ended` ends. Dropping it closes its sockets.
struct Session {
    /// The credential it was opened with: another one never uses these sockets.
    credential: Zeroizing<String>,
    me: Arc<Me>,
    link: Arc<Link>,
    sockets: Vec<JoinHandle<()>>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.sockets.iter().for_each(JoinHandle::abort);
    }
}

/// The bot, as `auth.test` names it.
struct Me {
    user: String,
    team: String,
}

/// What the socket tasks and `poll` share.
struct Link {
    inbox: Mutex<Inbox>,
    arrived: Notify,
}

struct Inbox {
    /// Read off a socket, not yet handed to the engine.
    waiting: Vec<Held>,
    /// Handed to the engine by the last poll: acknowledged when it comes back.
    handed: Vec<Ack>,
    /// No socket is open, or the open one said it is about to close.
    wants_socket: bool,
    /// Why the session cannot go on. The next poll ends it and reports this.
    lost: Option<&'static str>,
}

struct Held {
    message: Inbound,
    ack: Ack,
}

/// An envelope and the socket it came from, which is the one that must acknowledge it.
struct Ack {
    envelope_id: String,
    socket: mpsc::UnboundedSender<String>,
}

impl Ack {
    fn send(self) {
        // The socket may be gone; Slack then sends the envelope again on another.
        let _ = self.socket.send(self.envelope_id);
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Link {
    fn new() -> Self {
        let inbox = Inbox { waiting: Vec::new(), handed: Vec::new(), wants_socket: true, lost: None };
        Self { inbox: Mutex::new(inbox), arrived: Notify::new() }
    }

    fn lose(&self, reason: &'static str) {
        lock(&self.inbox).lost.get_or_insert(reason);
        self.arrived.notify_one();
    }
}

struct Keys {
    app: Zeroizing<String>,
    bot: Zeroizing<String>,
}

impl Keys {
    fn read(token: &str) -> Result<Self, ChannelError> {
        let field = |key| credential(token, key).filter(|value| !value.trim().is_empty()).ok_or(ChannelError::Unauthorized);
        Ok(Self { app: field("appToken")?, bot: field("botToken")? })
    }
}

/// What one text frame from Slack asks for.
enum Frame {
    Ignore,
    Acknowledge(String),
    Hold(String, Inbound),
    /// This socket closes soon: open another.
    Retire,
    /// Socket Mode was switched off.
    Off,
}

impl Default for Slack {
    fn default() -> Self {
        Self::new()
    }
}

impl Slack {
    pub fn new() -> Self {
        Self::with_base(BASE)
    }

    /// Point the adapter at another server (tests).
    pub fn with_base(base: &str) -> Self {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(REQUEST_TIMEOUT)
            .build()
            .ok();
        Self { http, base: base.trim_end_matches('/').to_owned(), wait: WAIT, keepalive: KEEPALIVE, files_at: None, session: Mutex::new(None) }
    }

    /// Whether a socket address is one to connect to: encrypted, unless the adapter was pointed elsewhere.
    fn dials(&self, url: &str) -> bool {
        url.starts_with("wss://") || (self.base != BASE && url.starts_with("ws://"))
    }

    /// Call one Web API method and return its body once Slack says `ok`.
    async fn call(&self, method: &'static str, token: &str, body: Option<Value>) -> Result<Value, ChannelError> {
        self.post(method, token, body.map(|body| ("application/json; charset=utf-8", body.to_string()))).await
    }

    /// As [`Self::call`], for a method that takes its arguments as a form and not as JSON: `form` is
    /// already encoded.
    async fn call_form(&self, method: &'static str, token: &str, form: String) -> Result<Value, ChannelError> {
        self.post(method, token, Some(("application/x-www-form-urlencoded", form))).await
    }

    /// `body` is a content type and the text of that type.
    async fn post(&self, method: &'static str, token: &str, body: Option<(&'static str, String)>) -> Result<Value, ChannelError> {
        use reqwest::header::{CONTENT_TYPE, RETRY_AFTER};
        let http = self.http.as_ref().ok_or_else(|| ChannelError::Transient("HTTP client unavailable".into()))?;
        let request = http.post(format!("{}/{method}", self.base)).bearer_auth(token);
        let request = match body {
            Some((kind, body)) => request.header(CONTENT_TYPE, kind).body(body),
            None => request.header(CONTENT_TYPE, "application/x-www-form-urlencoded"),
        };
        let failed = || ChannelError::Transient(format!("Slack {method} request failed"));
        let response = request.send().await.map_err(|_| failed())?;
        let status = response.status();
        let seconds = response.headers().get(RETRY_AFTER).and_then(|value| value.to_str().ok()?.trim().parse().ok());
        let limited = || {
            let retry_after = seconds.map_or(DEFAULT_RETRY, Duration::from_secs).min(MAX_RETRY_AFTER);
            ChannelError::RateLimited { retry_after }
        };
        if status.as_u16() == 429 {
            return Err(limited());
        }
        if !status.is_success() {
            return Err(ChannelError::Transient(format!("Slack {method} failed (HTTP {})", status.as_u16())));
        }
        let bytes = response.bytes().await.map_err(|_| failed())?;
        let reply: Value = serde_json::from_slice(&bytes).map_err(|_| unexpected(method))?;
        if reply["ok"] == true {
            return Ok(reply);
        }
        Err(match reply["error"].as_str() {
            Some(
                "invalid_auth" | "not_authed" | "account_inactive" | "token_revoked" | "token_expired"
                | "not_allowed_token_type",
            ) => ChannelError::Unauthorized,
            Some("ratelimited" | "rate_limited") => limited(),
            // Only what is shaped like one of Slack's codes is repeated: nothing else could hold a token.
            Some(code) if is_error_code(code) => refused(method, code),
            _ => ChannelError::Transient(format!("Slack {method} failed")),
        })
    }

    /// Download `url`, which [`file_url`] has passed, refusing a body longer than `max_bytes`: on its
    /// declared length before any of it is read, and again as it is read. `is_page` says the file is itself
    /// a web page, by Slack's account of it.
    ///
    /// The bot token goes in the `Authorization` header. A redirect is not followed, so the token goes
    /// nowhere but to the host `file_url` passed, and no error here repeats the address or anything the
    /// server answered.
    async fn download(&self, bot_token: &str, url: reqwest::Url, is_page: bool, max_bytes: u64) -> Result<Vec<u8>, ChannelError> {
        let http = self.http.as_ref().ok_or_else(|| ChannelError::Transient("HTTP client unavailable".into()))?;
        let failed = |_: reqwest::Error| ChannelError::Transient("Slack file download request failed".into());
        let mut response = http.get(url).bearer_auth(bot_token).timeout(DOWNLOAD_TIMEOUT).send().await.map_err(failed)?;
        let status = response.status();
        if !status.is_success() {
            return Err(ChannelError::Transient(format!("Slack file download failed (HTTP {})", status.as_u16())));
        }
        // Slack answers a file request it does not accept with status 200 and a page to sign in at.
        let a_page = || ChannelError::Transient("Slack answered with a web page instead of the file; it may need the files:read scope".into());
        let kind = response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|value| value.to_str().ok());
        if !is_page && kind.is_some_and(is_html) {
            return Err(a_page());
        }
        if response.content_length().is_some_and(|length| length > max_bytes) {
            return Err(too_large(max_bytes));
        }
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(failed)? {
            if (bytes.len() as u64).saturating_add(chunk.len() as u64) > max_bytes {
                return Err(too_large(max_bytes));
            }
            bytes.extend_from_slice(&chunk);
        }
        // The same page, whatever type it was served as.
        if !is_page && opens_as_html(&bytes) {
            return Err(a_page());
        }
        Ok(bytes)
    }

    /// Post `bytes` to `url`, an upload address [`file_url`] has passed.
    ///
    /// The address is what lets the bytes in, so the bot token is not sent with them, a redirect is not
    /// followed, and no error here repeats the address or anything the server answered.
    async fn upload(&self, url: reqwest::Url, bytes: &[u8]) -> Result<(), ChannelError> {
        use reqwest::header::{CONTENT_TYPE, RETRY_AFTER};
        let http = self.http.as_ref().ok_or_else(|| ChannelError::Transient("HTTP client unavailable".into()))?;
        let request = http.post(url).header(CONTENT_TYPE, "application/octet-stream").body(bytes.to_vec()).timeout(DOWNLOAD_TIMEOUT);
        let response = request.send().await.map_err(|_| ChannelError::Transient("Slack file upload request failed".into()))?;
        match response.status().as_u16() {
            // Slack says 200 and nothing else is an upload that worked.
            200 => Ok(()),
            429 => {
                let seconds = response.headers().get(RETRY_AFTER).and_then(|value| value.to_str().ok()?.trim().parse().ok());
                Err(ChannelError::RateLimited { retry_after: seconds.map_or(DEFAULT_RETRY, Duration::from_secs).min(MAX_RETRY_AFTER) })
            }
            code => Err(ChannelError::Transient(format!("Slack file upload failed (HTTP {code})"))),
        }
    }

    async fn who(&self, bot_token: &str) -> Result<(Identity, Me), ChannelError> {
        let reply = self.call(AUTH_TEST, bot_token, None).await?;
        let field = |key: &str| reply[key].as_str().filter(|value| !value.is_empty()).map(str::to_owned);
        match (field("user"), field("user_id"), field("team_id")) {
            (Some(handle), Some(user), Some(team)) => Ok((Identity { handle }, Me { user, team })),
            _ => Err(unexpected(AUTH_TEST)),
        }
    }

    /// A fresh socket address. It holds a one-use ticket, so it goes nowhere but into `connect`.
    async fn address(&self, app_token: &str) -> Result<Zeroizing<String>, ChannelError> {
        let reply = self.call(OPEN, app_token, None).await?;
        reply["url"].as_str().map(|url| Zeroizing::new(url.to_owned())).ok_or_else(|| unexpected(OPEN))
    }

    async fn connect(&self, app_token: &str) -> Result<Socket, ChannelError> {
        let url = self.address(app_token).await?;
        if !self.dials(&url) {
            return Err(ChannelError::Transient("Slack gave an unusable Socket Mode address".into()));
        }
        let config = WebSocketConfig::default().max_message_size(Some(MAX_FRAME_BYTES)).max_frame_size(Some(MAX_FRAME_BYTES));
        let (socket, _) = tokio_tungstenite::connect_async_with_config(url.as_str(), Some(config), false)
            .await
            .map_err(|_| ChannelError::Transient("could not open the Slack Socket Mode connection".into()))?;
        Ok(socket)
    }

    /// The session for this credential: the one already open, after acknowledging what the last poll handed
    /// over, or a new one. Safe to drop mid-await: a session is kept only once its socket is open.
    async fn session(&self, token: &str, keys: &Keys) -> Result<(Arc<Me>, Arc<Link>), ChannelError> {
        let open = {
            let mut session = lock(&self.session);
            match session.as_ref() {
                Some(open) if open.credential.as_str() == token => {
                    let mut inbox = lock(&open.link.inbox);
                    if let Some(reason) = inbox.lost {
                        drop(inbox);
                        *session = None;
                        return Err(ChannelError::Transient(reason.into()));
                    }
                    inbox.handed.drain(..).for_each(Ack::send);
                    Some((open.me.clone(), open.link.clone(), inbox.wants_socket))
                }
                _ => {
                    *session = None;
                    None
                }
            }
        };
        let (me, link) = match open {
            Some((me, link, false)) => return Ok((me, link)),
            Some((me, link, true)) => (me, link),
            None => (Arc::new(self.who(&keys.bot).await?.1), Arc::new(Link::new())),
        };
        self.attach(token, keys, &me, &link).await?;
        Ok((me, link))
    }

    /// Open a socket and start the task that reads it.
    async fn attach(&self, token: &str, keys: &Keys, me: &Arc<Me>, link: &Arc<Link>) -> Result<(), ChannelError> {
        let socket = self.connect(&keys.app).await?;
        let mut session = lock(&self.session);
        let session = session.get_or_insert_with(|| Session {
            credential: Zeroizing::new(token.to_owned()),
            me: me.clone(),
            link: link.clone(),
            sockets: Vec::new(),
        });
        session.sockets.retain(|task| !task.is_finished());
        session.sockets.push(tokio::spawn(attend(socket, link.clone(), me.clone(), self.keepalive)));
        lock(&link.inbox).wants_socket = false;
        Ok(())
    }

    fn end(&self) {
        *lock(&self.session) = None;
    }
}

/// Read one socket until it closes: hold what is for the owner, acknowledge the rest, send the
/// acknowledgements `poll` releases. Pings are answered by the socket itself as it is read.
async fn attend(mut socket: Socket, link: Arc<Link>, me: Arc<Me>, keepalive: Duration) {
    let (release, mut released) = mpsc::unbounded_channel::<String>();
    let mut retiring = false;
    let mut heard = Instant::now();
    let mut beat = tokio::time::interval_at(heard + keepalive, keepalive);
    loop {
        let text = tokio::select! {
            _ = beat.tick() => {
                let quiet = heard.elapsed() >= keepalive * 2;
                if quiet || socket.send(Message::Ping(Default::default())).await.is_err() {
                    break;
                }
                continue;
            }
            Some(envelope_id) = released.recv() => {
                if acknowledge(&mut socket, &envelope_id).await.is_err() {
                    break;
                }
                continue;
            }
            frame = socket.next() => match frame {
                Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                Some(Ok(frame)) => {
                    heard = Instant::now();
                    match frame {
                        Message::Text(text) => text,
                        _ => continue,
                    }
                }
            },
        };
        match read_frame(text.as_str(), &me) {
            Frame::Ignore => {}
            Frame::Acknowledge(envelope_id) => {
                if acknowledge(&mut socket, &envelope_id).await.is_err() {
                    break;
                }
            }
            Frame::Hold(envelope_id, message) => {
                let mut inbox = lock(&link.inbox);
                if inbox.waiting.len() < MAX_WAITING {
                    inbox.waiting.push(Held { message, ack: Ack { envelope_id, socket: release.clone() } });
                    drop(inbox);
                    link.arrived.notify_one();
                }
            }
            Frame::Retire => {
                if !retiring {
                    retiring = true;
                    lock(&link.inbox).wants_socket = true;
                    link.arrived.notify_one();
                }
            }
            Frame::Off => {
                link.lose(SOCKET_OFF);
                return;
            }
        }
    }
    // A socket that said it would close is replaced already, or will be by the next poll.
    if !retiring {
        link.lose(SOCKET_CLOSED);
    }
}

async fn acknowledge(socket: &mut Socket, envelope_id: &str) -> Result<(), ()> {
    let frame = json!({ "envelope_id": envelope_id }).to_string();
    socket.send(Message::Text(frame.into())).await.map_err(drop)
}

fn read_frame(text: &str, me: &Me) -> Frame {
    let Ok(frame) = serde_json::from_str::<Value>(text) else {
        return Frame::Ignore;
    };
    if frame["type"] == "disconnect" {
        return if frame["reason"] == "link_disabled" { Frame::Off } else { Frame::Retire };
    }
    let Some(envelope_id) = frame["envelope_id"].as_str().map(str::to_owned) else {
        return Frame::Ignore;
    };
    let message = (frame["type"] == "events_api").then(|| inbound(&frame["payload"]["event"], me)).flatten();
    match message {
        Some(message) => Frame::Hold(envelope_id, message),
        None => Frame::Acknowledge(envelope_id),
    }
}

/// A new message a person sent the bot directly, with text or with files; anything else is skipped.
///
/// A message that shares files has the subtype `file_share`, and is the one subtype admitted: every other
/// (an edit, a deletion, a bot's, someone joining) is not a new message from a person. Its text is the
/// files' caption and may be empty; a message without files must have text.
fn inbound(event: &Value, me: &Me) -> Option<Inbound> {
    let text = |key: &str| event[key].as_str().filter(|value| !value.is_empty());
    let shares_files = event["subtype"] == "file_share";
    let new_message = event["type"] == "message" && event["channel_type"] == "im" && (event["subtype"].is_null() || shares_files);
    if !new_message || !event["bot_id"].is_null() {
        return None;
    }
    let attachments = files(&event["files"])?;
    if shares_files && attachments.is_empty() {
        return None;
    }
    let said = match text("text") {
        Some(said) => unescape(said),
        None if attachments.is_empty() => return None,
        None => String::new(),
    };
    let (user, channel, ts) = (text("user")?, text("channel")?, text("ts")?);
    if user == me.user {
        return None;
    }
    // A member ID is unique within a workspace only: someone from another one is named with theirs.
    let id = match text("user_team").or_else(|| text("team")) {
        Some(team) if team != me.team => format!("{team}:{user}"),
        _ => user.to_owned(),
    };
    Some(Inbound {
        message_id: format!("{channel}:{ts}"),
        chat_id: channel.to_owned(),
        private: true,
        sender: Sender { id, ..Default::default() },
        text: said,
        sent_at_ms: sent_at_ms(ts),
        attachments,
    })
}

/// The files of a message event, or `None` when it has some that cannot be named.
///
/// What is kept of a file is Slack's id for it (`F0RDC39U1`), never an address: `files.info` with the bot
/// token (scope `files:read`) turns the id into `url_private_download`, which is fetched with the same
/// token in the `Authorization` header. A file from another workspace comes with its id and nothing else.
fn files(listed: &Value) -> Option<Vec<Attachment>> {
    if listed.is_null() {
        return Some(Vec::new());
    }
    let text = |file: &Value, key: &str| file[key].as_str().filter(|value| !value.is_empty()).map(str::to_owned);
    listed
        .as_array()?
        .iter()
        .map(|file| {
            let id = text(file, "id").filter(|id| is_file_id(id))?;
            let mime = text(file, "mimetype");
            Some(Attachment {
                kind: mime.as_deref().map_or(AttachmentKind::File, AttachmentKind::from_mime),
                name: text(file, "name"),
                mime,
                size: file["size"].as_u64(),
                id,
            })
        })
        .collect()
}

/// The address to download a file from, if `url` is one Slack serves files at: `https`, [`FILE_HOST`], the
/// default port, and no user or password. `also` is one more origin allowed (tests).
fn file_url(url: &str, also: Option<&str>) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(url).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let slacks = url.scheme() == "https" && url.port().is_none() && url.host_str() == Some(FILE_HOST);
    (slacks || also.is_some_and(|origin| url.origin().ascii_serialization() == origin)).then_some(url)
}

/// A message as `chat.postMessage` takes it: escaped plain text that mentions, links and unfurls nothing.
fn message(chat_id: &str, text: &str) -> Value {
    json!({
        "channel": chat_id,
        "text": escape(text),
        "mrkdwn": false,
        "parse": "none",
        "link_names": false,
        "unfurl_links": false,
        "unfurl_media": false,
    })
}

/// An id `send_returning_id` returned: a `ts`.
fn sent_ts(message_id: &str) -> Result<&str, ChannelError> {
    Some(message_id).filter(|ts| sent_at_ms(ts).is_some()).ok_or_else(|| ChannelError::Transient("not a Slack message id".into()))
}

/// `error`, or what to do about it when it is `method` refused for want of the scope that sends files (an
/// app installed before Mini asked for it).
fn needs_files_write(method: &str, error: ChannelError) -> ChannelError {
    if error == refused(method, "missing_scope") {
        return ChannelError::Transient(
            "Slack needs the files:write scope to send files: add it under OAuth & Permissions and reinstall the app".into(),
        );
    }
    error
}

/// A file name as Slack is given it: every control character, quote, backslash, path separator and
/// character that reorders or breaks the line becomes `_`, so the name cannot name a folder or show an
/// ending it does not have. At most [`MAX_FILE_NAME_CHARS`], and `file` when nothing is left.
fn file_name(name: &str) -> String {
    let unsafe_in_a_name = |c: char| {
        c.is_control() || matches!(c, '"' | '\\' | '/' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
    };
    let plain: Vec<char> = name.chars().map(|c| if unsafe_in_a_name(c) { '_' } else { c }).collect();
    if plain.iter().all(|c| matches!(c, '.' | '_' | ' ')) {
        return "file".to_owned();
    }
    if plain.len() <= MAX_FILE_NAME_CHARS {
        return plain.into_iter().collect();
    }
    // The ending says what kind of file it is.
    const ENDING: usize = 20;
    plain[..MAX_FILE_NAME_CHARS - ENDING].iter().chain(&plain[plain.len() - ENDING..]).collect()
}

/// `value` as one value of an `application/x-www-form-urlencoded` body: everything but letters, digits
/// and `-._~` is percent-encoded, so it cannot end its field and start another.
fn form_value(value: &str) -> String {
    value.bytes().fold(String::with_capacity(value.len()), |mut encoded, byte| {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            encoded.push(char::from(byte));
        } else {
            encoded.push_str(&format!("%{byte:02X}"));
        }
        encoded
    })
}

fn is_file_id(id: &str) -> bool {
    id.len() <= MAX_FILE_ID_CHARS && id.bytes().all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit())
}

/// Whether a MIME type, with or without parameters, is that of a web page.
fn is_html(mime: &str) -> bool {
    mime.split(';').next().unwrap_or_default().trim().eq_ignore_ascii_case("text/html")
}

/// Whether a body opens as a web page does: `<!doctype html` or `<html`, in any case, after nothing but
/// a byte order mark and white space. The type it was served as is not asked.
fn opens_as_html(body: &[u8]) -> bool {
    let body = body.strip_prefix(b"\xef\xbb\xbf").unwrap_or(body);
    let body = body.trim_ascii_start();
    let opens_with = |tag: &[u8]| body.len() >= tag.len() && body[..tag.len()].eq_ignore_ascii_case(tag);
    let ends_a_name = |after: usize| body.get(after).is_none_or(|byte| byte.is_ascii_whitespace() || matches!(byte, b'>' | b'/'));
    if opens_with(b"<html") {
        return ends_a_name(5);
    }
    const DOCTYPE: &[u8] = b"<!doctype";
    if !opens_with(DOCTYPE) {
        return false;
    }
    let named = body[DOCTYPE.len()..].trim_ascii_start();
    named.len() >= 4 && named[..4].eq_ignore_ascii_case(b"html") && named.get(4).is_none_or(|byte| byte.is_ascii_whitespace() || *byte == b'>')
}

fn too_large(max_bytes: u64) -> ChannelError {
    ChannelError::Transient(format!("the Slack file is larger than {max_bytes} bytes"))
}

/// A Slack `ts` (`seconds.microseconds`) as epoch milliseconds.
fn sent_at_ms(ts: &str) -> Option<i64> {
    let (seconds, fraction) = ts.split_once('.').unwrap_or((ts, ""));
    let digits = |part: &str| part.bytes().all(|byte| byte.is_ascii_digit());
    if seconds.is_empty() || !digits(seconds) || !digits(fraction) {
        return None;
    }
    let millis: i64 = format!("{fraction:0<3}")[..3].parse().ok()?;
    seconds.parse::<i64>().ok()?.checked_mul(1000)?.checked_add(millis)
}

/// The three characters Slack's markup is made of, as it asks for them. With `parse: none` nothing else
/// in a message is control text, so an escaped reply cannot mention, link or format.
fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

fn unescape(text: &str) -> String {
    text.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&")
}

fn is_error_code(code: &str) -> bool {
    let plain = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_';
    !code.is_empty() && code.len() <= MAX_ERROR_CODE_CHARS && code.bytes().all(plain)
}

/// Slack answered `ok: false` with `code`, which [`is_error_code`] has passed.
fn refused(method: &str, code: &str) -> ChannelError {
    ChannelError::Transient(format!("Slack {method} failed: {code}"))
}

fn unexpected(method: &str) -> ChannelError {
    ChannelError::Transient(format!("Slack {method} returned an unexpected result"))
}

impl Inbox {
    /// Everything waiting, once each: an envelope Slack sent twice is one message, acknowledged twice.
    fn hand_over(&mut self) -> Batch {
        let mut messages: Vec<Inbound> = Vec::new();
        for Held { message, ack } in self.waiting.drain(..) {
            if messages.iter().all(|seen| seen.message_id != message.message_id) {
                messages.push(message);
            }
            self.handed.push(ack);
        }
        Batch { messages, cursor: None }
    }
}

impl ChannelAdapter for Slack {
    fn id(&self) -> &'static str {
        "slack"
    }

    fn name(&self) -> &'static str {
        "Slack"
    }

    /// Slack asks for messages of at most 4,000 characters and cuts at 40,000; escaping makes a unit at
    /// most five, which stays well inside the second.
    fn max_text(&self) -> usize {
        4000
    }

    fn credentials(&self) -> &'static [CredentialField] {
        FIELDS
    }

    fn setup_help(&self) -> &'static str {
        SETUP_HELP
    }

    fn account_label(&self) -> String {
        "Slack member ID".into()
    }

    /// Checks both tokens. The socket address the app token is checked with is thrown away unused.
    fn identify<'a>(&'a self, token: &'a str) -> BoxFut<'a, Identity> {
        Box::pin(async move {
            let keys = Keys::read(token)?;
            let (identity, _) = self.who(&keys.bot).await?;
            self.address(&keys.app).await?;
            Ok(identity)
        })
    }

    /// Slack has no cursor: what was missed while no socket was open is not delivered later.
    fn poll<'a>(&'a self, token: &'a str, _cursor: Option<&'a str>) -> BoxFut<'a, Batch> {
        Box::pin(async move {
            let keys = Keys::read(token)?;
            let (me, link) = tokio::time::timeout(CONNECT_TIMEOUT, self.session(token, &keys))
                .await
                .map_err(|_| ChannelError::Transient("Slack took too long to connect".into()))??;
            let deadline = Instant::now() + self.wait;
            loop {
                let wants_socket = {
                    let mut inbox = lock(&link.inbox);
                    if let Some(reason) = inbox.lost {
                        drop(inbox);
                        self.end();
                        return Err(ChannelError::Transient(reason.into()));
                    }
                    if !inbox.waiting.is_empty() {
                        // Nothing awaits between taking the messages and returning them.
                        return Ok(inbox.hand_over());
                    }
                    inbox.wants_socket
                };
                if wants_socket {
                    match tokio::time::timeout_at(deadline, self.attach(token, &keys, &me, &link)).await {
                        Ok(attached) => attached?,
                        Err(_) => return Ok(Batch::default()),
                    }
                } else if tokio::time::timeout_at(deadline, link.arrived.notified()).await.is_err() {
                    return Ok(Batch::default());
                }
            }
        })
    }

    fn send<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let keys = Keys::read(token)?;
            self.call(POST_MESSAGE, &keys.bot, Some(message(chat_id, text))).await.map(drop)
        })
    }

    fn edits(&self) -> bool {
        true
    }

    /// The id is the message's `ts`, which with the channel is what Slack knows a message by.
    fn send_returning_id<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, Option<String>> {
        Box::pin(async move {
            let keys = Keys::read(token)?;
            let sent = self.call(POST_MESSAGE, &keys.bot, Some(message(chat_id, text))).await?;
            Ok(sent["ts"].as_str().filter(|ts| sent_at_ms(ts).is_some()).map(str::to_owned))
        })
    }

    /// Escaped as `send` escapes, with `parse: none`: an edit cannot mention or link either. `chat.update`
    /// has no `mrkdwn` switch, so `*` and `_` in an edited line may show as formatting.
    fn edit<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let keys = Keys::read(token)?;
            let body = json!({ "channel": chat_id, "ts": sent_ts(message_id)?, "text": escape(text), "parse": "none", "link_names": false });
            self.call(UPDATE, &keys.bot, Some(body)).await.map(drop)
        })
    }

    fn delete<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let keys = Keys::read(token)?;
            self.call(DELETE, &keys.bot, Some(json!({ "channel": chat_id, "ts": sent_ts(message_id)? }))).await.map(drop)
        })
    }

    fn sends_files(&self) -> bool {
        true
    }

    /// Slack's three steps, which need the bot scope `files:write`: ask where to upload, post the bytes
    /// there, then say the upload is complete and which chat it is for. The bytes go only to an address on
    /// [`FILE_HOST`] over `https`. Slack works out the file's type from its name and its bytes.
    fn send_file<'a>(&'a self, token: &'a str, chat_id: &'a str, file: FileOut<'a>) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let keys = Keys::read(token)?;
            let name = file_name(file.name);
            // This method reads a form and nothing else.
            let form = format!("filename={}&length={}", form_value(&name), file.bytes.len());
            let place = self.call_form(UPLOAD_URL, &keys.bot, form).await.map_err(|error| needs_files_write(UPLOAD_URL, error))?;
            let id = place["file_id"].as_str().filter(|id| !id.is_empty() && is_file_id(id)).ok_or_else(|| unexpected(UPLOAD_URL))?;
            let url = place["upload_url"]
                .as_str()
                .and_then(|url| file_url(url, self.files_at.as_deref()))
                .ok_or_else(|| ChannelError::Transient("Slack gave an upload address that is not on its file host".into()))?;
            self.upload(url, file.bytes).await?;
            let mut body = json!({ "files": [{ "id": id, "title": name }], "channel_id": chat_id });
            if let Some(caption) = file.caption.filter(|caption| !caption.is_empty()) {
                body["initial_comment"] = json!(escape(&caption.chars().take(MAX_CAPTION_CHARS).collect::<String>()));
            }
            self.call(COMPLETE_UPLOAD, &keys.bot, Some(body)).await.map(drop).map_err(|error| needs_files_write(COMPLETE_UPLOAD, error))
        })
    }

    /// The `eyes` reaction on the message, which needs the bot scope `reactions:write`. An app installed
    /// without it (before Mini asked for it) is refused with `missing_scope`: that is not an error worth
    /// anyone's attention, and neither is a reaction that is already there.
    fn received<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let keys = Keys::read(token)?;
            // `inbound` made the id as `<channel>:<ts>`; one of another chat is not reacted to.
            let ts = message_id
                .strip_prefix(chat_id)
                .and_then(|rest| rest.strip_prefix(':'))
                .filter(|ts| sent_at_ms(ts).is_some())
                .ok_or_else(|| ChannelError::Transient("not a Slack message id".into()))?;
            let body = json!({ "channel": chat_id, "timestamp": ts, "name": RECEIVED_REACTION });
            match self.call(ADD_REACTION, &keys.bot, Some(body)).await {
                Err(quiet) if quiet == refused(ADD_REACTION, "missing_scope") || quiet == refused(ADD_REACTION, "already_reacted") => Ok(()),
                other => other.map(drop),
            }
        })
    }

    /// `files.info` for where the file is, which needs the bot scope `files:read`, then the file, with the
    /// bot token. The size is checked against `max_bytes` three times: as the event declared it, as
    /// `files.info` declares it, and as the bytes arrive.
    fn fetch<'a>(&'a self, token: &'a str, attachment: &'a Attachment, max_bytes: u64) -> BoxFut<'a, Vec<u8>> {
        Box::pin(async move {
            if attachment.size.is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            let keys = Keys::read(token)?;
            // Letters and digits only, so it goes into the form as it is.
            let id = Some(attachment.id.as_str())
                .filter(|id| !id.is_empty() && is_file_id(id))
                .ok_or_else(|| ChannelError::Transient("not a Slack file id".into()))?;
            let reply = match self.call_form(FILES_INFO, &keys.bot, format!("file={id}")).await {
                // An app installed before Mini asked for the scope: say what to add.
                Err(error) if error == refused(FILES_INFO, "missing_scope") => {
                    return Err(ChannelError::Transient("Slack needs the files:read scope to read files".into()))
                }
                other => other?,
            };
            let file = reply.get("file").filter(|file| file.is_object()).ok_or_else(|| unexpected(FILES_INFO))?;
            if file["size"].as_u64().is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            // A file kept somewhere else (Google Drive, say) has an address there, which is not asked.
            let url = ["url_private_download", "url_private"]
                .into_iter()
                .find_map(|key| file_url(file[key].as_str()?, self.files_at.as_deref()))
                .ok_or_else(|| ChannelError::Transient("Slack gave an unusable address for the file".into()))?;
            let is_page = file["mimetype"].as_str().is_some_and(is_html);
            self.download(&keys.bot, url, is_page, max_bytes).await
        })
    }

    /// Slack has no "is typing" for an app over the Web API.
    fn typing<'a>(&'a self, _token: &'a str, _chat_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async { Ok(()) })
    }

    fn session_ended(&self) {
        self.end();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{Body, Bytes},
        extract::{
            ws::{Message as AxMsg, WebSocket, WebSocketUpgrade},
            Path, Query, State,
        },
        http::{HeaderMap, HeaderValue, StatusCode},
        response::{IntoResponse, Response},
        routing::{get, post},
        Json, Router,
    };
    use std::{
        collections::HashMap,
        net::SocketAddr,
        sync::{
            atomic::{AtomicU64, Ordering},
            OnceLock,
        },
    };

    const APP: &str = "xapp-1-A0SECRET-app-level-token";
    const BOT: &str = "xoxb-12345-SECRET-bot-token";
    const OPEN: &str = "apps.connections.open";
    const AUTH: &str = "auth.test";
    const POST: &str = "chat.postMessage";
    const REACT: &str = "reactions.add";
    const INFO: &str = "files.info";

    fn token() -> String {
        json!({ "appToken": APP, "botToken": BOT }).to_string()
    }

    /// An upload made: its path and query, its `Authorization` header, its `Content-Type` and its body.
    #[derive(Clone, Debug, PartialEq)]
    struct Upload {
        path: String,
        auth: String,
        kind: String,
        body: Vec<u8>,
    }

    #[derive(Clone)]
    struct Canned {
        status: u16,
        retry_after: Option<&'static str>,
        body: Value,
    }

    /// What `GET /files-pri/...` answers.
    #[derive(Clone, Default)]
    enum Download {
        #[default]
        Missing,
        /// The bytes, with their length declared.
        Whole(Vec<u8>),
        /// No length declared, and no end: the same chunk for as long as anyone reads.
        Endless,
        /// A failure whose body repeats the address and the `Authorization` header it was asked with.
        Failing,
        /// What Slack answers a request it does not accept: a page to sign in at, and status 200.
        SignIn,
        /// A page under another name: this body, declared as this type (or as none when it is empty).
        Disguised(&'static str, &'static [u8]),
        /// A redirect to this address.
        Elsewhere(String),
    }

    /// One Socket Mode connection, seen from Slack's side.
    struct Peer {
        ticket: String,
        to_client: mpsc::UnboundedSender<AxMsg>,
        from_client: mpsc::UnboundedReceiver<AxMsg>,
    }

    impl Peer {
        fn say(&self, frame: Value) {
            self.to_client.send(AxMsg::Text(frame.to_string().into())).unwrap();
        }

        /// The next text frame the adapter sent.
        async fn heard(&mut self) -> Value {
            loop {
                let frame = tokio::time::timeout(Duration::from_secs(3), self.from_client.recv()).await;
                match frame.expect("the adapter sent nothing") {
                    Some(AxMsg::Text(text)) => return serde_json::from_str(text.as_str()).unwrap(),
                    Some(_) => {}
                    None => panic!("the adapter closed the socket"),
                }
            }
        }

        /// No text frame arrives for a while.
        async fn silent(&mut self) {
            let wait = tokio::time::sleep(Duration::from_millis(150));
            tokio::pin!(wait);
            loop {
                tokio::select! {
                    () = &mut wait => return,
                    frame = self.from_client.recv() => match frame {
                        Some(AxMsg::Text(text)) => panic!("unexpected frame: {}", text.as_str()),
                        Some(_) => {}
                        None => panic!("the adapter closed the socket"),
                    },
                }
            }
        }

        /// A WebSocket ping is answered with a pong carrying the same bytes.
        async fn ping(&mut self) {
            self.to_client.send(AxMsg::Ping(Bytes::from_static(b"are you there"))).unwrap();
            loop {
                let frame = tokio::time::timeout(Duration::from_secs(3), self.from_client.recv()).await;
                match frame.expect("no pong") {
                    Some(AxMsg::Pong(bytes)) if bytes.as_ref() == b"are you there" => return,
                    Some(_) => {}
                    None => panic!("the adapter closed the socket"),
                }
            }
        }

        /// The adapter closes the socket.
        async fn closed(&mut self) {
            let gone = async {
                loop {
                    match self.from_client.recv().await {
                        None | Some(AxMsg::Close(_)) => return,
                        Some(_) => {}
                    }
                }
            };
            tokio::time::timeout(Duration::from_secs(3), gone).await.expect("the socket stayed open");
        }
    }

    /// A stand-in Slack: canned replies per Web API method with a record of every call, and a Socket Mode
    /// endpoint whose connections the test drives as [`Peer`]s.
    #[derive(Clone)]
    struct Fake {
        replies: Arc<Mutex<HashMap<&'static str, Canned>>>,
        /// `(method, Authorization header, JSON body or null)`.
        calls: Arc<Mutex<Vec<(String, String, Value)>>>,
        /// What a download answers, and the `(path, Authorization header)` of every download asked for.
        download: Arc<Mutex<Download>>,
        downloads: Arc<Mutex<Vec<(String, String)>>>,
        /// What an upload answers (200 when nothing is set), and every upload made.
        upload: Arc<Mutex<Option<Canned>>>,
        uploads: Arc<Mutex<Vec<Upload>>>,
        opened: mpsc::UnboundedSender<Peer>,
        peers: Arc<tokio::sync::Mutex<mpsc::UnboundedReceiver<Peer>>>,
        addr: Arc<OnceLock<SocketAddr>>,
        tickets: Arc<AtomicU64>,
    }

    impl Fake {
        fn new() -> Self {
            let (opened, peers) = mpsc::unbounded_channel();
            let fake = Self {
                replies: Arc::default(),
                calls: Arc::default(),
                download: Arc::default(),
                downloads: Arc::default(),
                upload: Arc::default(),
                uploads: Arc::default(),
                opened,
                peers: Arc::new(tokio::sync::Mutex::new(peers)),
                addr: Arc::default(),
                tickets: Arc::default(),
            };
            fake.reply(AUTH, json!({ "ok": true, "user": "mini", "user_id": "UBOT", "team_id": "THOME", "bot_id": "B1" }));
            fake.reply(POST, json!({ "ok": true, "channel": "D1", "ts": "1.2" }));
            fake
        }

        fn reply(&self, method: &'static str, body: Value) -> &Self {
            self.reply_with(method, 200, None, body)
        }

        fn reply_with(&self, method: &'static str, status: u16, retry_after: Option<&'static str>, body: Value) -> &Self {
            self.replies.lock().unwrap().insert(method, Canned { status, retry_after, body });
            self
        }

        fn fail(&self, method: &'static str, error: &str) -> &Self {
            self.reply(method, json!({ "ok": false, "error": error }))
        }

        /// `(Authorization header, body)` of every call to `method`, in order.
        fn calls(&self, method: &str) -> Vec<(String, Value)> {
            let calls = self.calls.lock().unwrap();
            calls.iter().filter(|(m, _, _)| m == method).map(|(_, auth, body)| (auth.clone(), body.clone())).collect()
        }

        /// The next Socket Mode connection the adapter opens.
        async fn peer(&self) -> Peer {
            let mut peers = self.peers.lock().await;
            tokio::time::timeout(Duration::from_secs(3), peers.recv()).await.expect("no socket was opened").unwrap()
        }

        async fn attend(self, mut socket: WebSocket, ticket: String) {
            let (to_client, mut outbox) = mpsc::unbounded_channel();
            let (inbox, from_client) = mpsc::unbounded_channel();
            let hello = json!({ "type": "hello", "num_connections": 1, "connection_info": { "app_id": "A1" } });
            if socket.send(AxMsg::Text(hello.to_string().into())).await.is_err() {
                return;
            }
            let _ = self.opened.send(Peer { ticket, to_client, from_client });
            loop {
                tokio::select! {
                    out = outbox.recv() => match out {
                        Some(frame) => {
                            if socket.send(frame).await.is_err() {
                                return;
                            }
                        }
                        // The test dropped the peer: Slack goes away without a word.
                        None => return,
                    },
                    frame = socket.recv() => match frame {
                        Some(Ok(frame)) => {
                            let _ = inbox.send(frame);
                        }
                        _ => return,
                    },
                }
            }
        }

        async fn serve(&self) -> Slack {
            async fn api(State(fake): State<Fake>, Path(method): Path<String>, headers: HeaderMap, body: Bytes) -> Response {
                let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
                // JSON as it is; a form as its text; nothing as null.
                let body = serde_json::from_slice(&body).unwrap_or_else(|_| match String::from_utf8_lossy(&body) {
                    form if form.is_empty() => Value::Null,
                    form => Value::String(form.into_owned()),
                });
                fake.calls.lock().unwrap().push((method.clone(), auth, body));
                let canned = fake.replies.lock().unwrap().get(method.as_str()).cloned();
                let canned = canned.unwrap_or_else(|| {
                    assert_eq!(method, OPEN, "no canned reply for {method}");
                    let ticket = fake.tickets.fetch_add(1, Ordering::Relaxed);
                    let url = format!("ws://{}/link?ticket=SECRET-TICKET-{ticket}&app_id=A1", fake.addr.get().unwrap());
                    Canned { status: 200, retry_after: None, body: json!({ "ok": true, "url": url }) }
                });
                let mut response = (StatusCode::from_u16(canned.status).unwrap(), Json(canned.body)).into_response();
                if let Some(seconds) = canned.retry_after {
                    response.headers_mut().insert("retry-after", HeaderValue::from_static(seconds));
                }
                response
            }
            async fn link(State(fake): State<Fake>, Query(query): Query<HashMap<String, String>>, ws: WebSocketUpgrade) -> Response {
                let ticket = query.get("ticket").cloned().unwrap_or_default();
                ws.on_upgrade(move |socket| fake.attend(socket, ticket))
            }
            async fn download(State(fake): State<Fake>, Path(path): Path<String>, headers: HeaderMap) -> Response {
                let auth = headers.get("authorization").and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
                fake.downloads.lock().unwrap().push((format!("/files-pri/{path}"), auth.clone()));
                let answer = fake.download.lock().unwrap().clone();
                let response = Response::builder();
                let (response, body) = match answer {
                    Download::Missing => (response.status(404), Body::empty()),
                    Download::Whole(bytes) => (response.status(200).header("content-type", "image/png"), Body::from(bytes)),
                    Download::Endless => {
                        let chunk = Ok::<_, std::convert::Infallible>(Bytes::from(vec![7u8; 64 * 1024]));
                        (response.status(200), Body::from_stream(futures_util::stream::repeat(chunk)))
                    }
                    Download::Failing => (response.status(500), Body::from(format!("cannot serve /files-pri/{path} to {auth}"))),
                    Download::SignIn => {
                        (response.status(200).header("content-type", "text/html; charset=utf-8"), Body::from("<!DOCTYPE html><title>Sign in</title>"))
                    }
                    Download::Disguised("", page) => (response.status(200), Body::from(page)),
                    Download::Disguised(kind, page) => (response.status(200).header("content-type", kind), Body::from(page)),
                    Download::Elsewhere(to) => (response.status(302).header("location", to), Body::empty()),
                };
                response.body(body).unwrap()
            }
            async fn upload(State(fake): State<Fake>, uri: axum::http::Uri, headers: HeaderMap, body: Bytes) -> Response {
                let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).unwrap_or_default().to_owned();
                fake.uploads.lock().unwrap().push(Upload { path: uri.to_string(), auth: header("authorization"), kind: header("content-type"), body: body.to_vec() });
                let canned = fake.upload.lock().unwrap().clone();
                let Some(canned) = canned else { return (StatusCode::OK, "OK - 5").into_response() };
                // A failure that repeats the address it was asked for.
                let mut response = (StatusCode::from_u16(canned.status).unwrap(), format!("cannot take {uri}")).into_response();
                if let Some(seconds) = canned.retry_after {
                    response.headers_mut().insert("retry-after", HeaderValue::from_static(seconds));
                }
                response
            }
            let app = Router::new()
                .route("/link", get(link))
                .route("/upload/v1/{*path}", post(upload))
                .route("/files-pri/{*path}", get(download))
                .route("/{method}", post(api))
                .with_state(self.clone());
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let addr = listener.local_addr().unwrap();
            self.addr.set(addr).unwrap();
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            let mut slack = Slack::with_base(&format!("http://{addr}"));
            slack.wait = Duration::from_secs(3);
            slack.files_at = Some(format!("http://{addr}"));
            slack
        }
    }

    fn envelope(id: &str, event: Value) -> Value {
        json!({
            "envelope_id": id,
            "type": "events_api",
            "accepts_response_payload": false,
            "retry_attempt": 0,
            "retry_reason": "",
            "payload": { "team_id": "THOME", "type": "event_callback", "event_id": "Ev1", "event": event },
        })
    }

    fn im(user: &str, text: &str, ts: &str) -> Value {
        json!({
            "type": "message", "channel_type": "im", "channel": "D1", "user": user, "text": text,
            "ts": ts, "event_ts": ts, "team": "THOME", "client_msg_id": "c-1",
        })
    }

    fn hi() -> Inbound {
        Inbound {
            message_id: "D1:1700000000.000100".into(),
            chat_id: "D1".into(),
            private: true,
            sender: Sender { id: "UADA".into(), handle: None, name: None },
            text: "hi".into(),
            sent_at_ms: Some(1_700_000_000_000),
            attachments: Vec::new(),
        }
    }

    async fn poll(slack: &Slack, token: &str) -> Result<Batch, ChannelError> {
        tokio::time::timeout(Duration::from_secs(10), slack.poll(token, None)).await.expect("poll did not return")
    }

    /// Poll while Slack's side does `script` with the connection the poll opens.
    async fn poll_while(slack: &Slack, fake: &Fake, script: impl FnOnce(&Peer)) -> (Result<Batch, ChannelError>, Peer) {
        let token = token();
        tokio::join!(poll(slack, &token), async {
            let peer = fake.peer().await;
            script(&peer);
            peer
        })
    }

    /// Start a session with a poll that finds nothing, and return its connection.
    async fn open(slack: &mut Slack, fake: &Fake) -> Peer {
        let wait = std::mem::replace(&mut slack.wait, Duration::from_millis(200));
        let (batch, peer) = poll_while(slack, fake, |_| ()).await;
        assert_eq!(batch, Ok(Batch::default()));
        slack.wait = wait;
        peer
    }

    /// An empty poll: the engine coming back for more.
    async fn poll_empty(slack: &mut Slack) {
        let wait = std::mem::replace(&mut slack.wait, Duration::from_millis(100));
        assert_eq!(poll(slack, &token()).await, Ok(Batch::default()));
        slack.wait = wait;
    }

    /// No error may name a token, the socket address or its ticket.
    fn assert_no_secret(error: &ChannelError) {
        for text in [error.to_string(), format!("{error:?}")] {
            for secret in [APP, BOT, "SECRET", "ticket", "ws://", "wss://", "127.0.0.1"] {
                assert!(!text.contains(secret), "{secret} in {text}");
            }
        }
    }

    #[test]
    fn what_settings_shows() {
        let slack = Slack::new();
        assert_eq!(slack.id(), "slack");
        assert_eq!(slack.name(), "Slack");
        assert_eq!(slack.account_label(), "Slack member ID");
        assert_eq!(slack.unavailable(), None);
        let fields = slack.credentials();
        assert_eq!(fields.iter().map(|f| f.key).collect::<Vec<_>>(), ["appToken", "botToken"]);
        assert!(fields.iter().all(|f| !f.label.is_empty() && !f.help.is_empty() && !f.help.contains('\n')));
        assert!(fields[0].help.contains("xapp-") && fields[0].help.contains("connections:write"));
        assert!(fields[1].help.contains("xoxb-"));
        let help = slack.setup_help();
        for needed in ["api.slack.com/apps", "Socket Mode", "connections:write", "im:history", "chat:write", "reactions:write", "files:read", "files:write", "message.im", "Messages"] {
            assert!(help.contains(needed), "{needed} missing from the setup help");
        }
        // Only the scopes the code needs.
        for unneeded in ["im:read", "users:read", "im:write"] {
            assert!(!help.contains(unneeded), "{unneeded} is not needed");
        }
    }

    #[test]
    fn replies_are_short_enough_after_escaping() {
        // Every unit could be an ampersand, which is five characters on the wire.
        assert_eq!(Slack::new().max_text(), 4000);
        assert!(escape(&"&".repeat(Slack::new().max_text())).len() < 40_000);
    }

    #[tokio::test]
    async fn identify_names_the_bot_and_checks_both_tokens() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        assert_eq!(slack.identify(&token()).await, Ok(Identity { handle: "mini".into() }));
        assert_eq!(fake.calls(AUTH), vec![(format!("Bearer {BOT}"), Value::Null)]);
        assert_eq!(fake.calls(OPEN), vec![(format!("Bearer {APP}"), Value::Null)]);
        // Checking the app token opens no socket.
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(fake.peers.lock().await.try_recv().is_err());
    }

    #[tokio::test]
    async fn every_auth_error_is_unauthorized() {
        for code in ["invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired", "not_allowed_token_type"] {
            let fake = Fake::new();
            let slack = fake.fail(AUTH, code).serve().await;
            assert_eq!(slack.identify(&token()).await, Err(ChannelError::Unauthorized), "{code}");
            assert_eq!(poll(&slack, &token()).await, Err(ChannelError::Unauthorized), "{code}");
            fake.fail(POST, code);
            assert_eq!(slack.send(&token(), "D1", "hi").await, Err(ChannelError::Unauthorized), "{code}");
        }
    }

    #[tokio::test]
    async fn a_wrong_app_token_is_refused_at_identify_and_at_poll() {
        let fake = Fake::new();
        let slack = fake.fail(OPEN, "invalid_auth").serve().await;
        assert_eq!(slack.identify(&token()).await, Err(ChannelError::Unauthorized));
        assert_eq!(poll(&slack, &token()).await, Err(ChannelError::Unauthorized));
    }

    #[tokio::test]
    async fn a_missing_field_is_unauthorized_without_a_call() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let incomplete = [
            String::new(),
            BOT.to_owned(),
            json!({ "appToken": APP }).to_string(),
            json!({ "botToken": BOT }).to_string(),
            json!({ "appToken": APP, "botToken": "  " }).to_string(),
            json!({ "appToken": "", "botToken": BOT }).to_string(),
        ];
        for token in &incomplete {
            assert_eq!(slack.identify(token).await, Err(ChannelError::Unauthorized), "{token}");
            assert_eq!(poll(&slack, token).await, Err(ChannelError::Unauthorized), "{token}");
            assert_eq!(slack.send(token, "D1", "hi").await, Err(ChannelError::Unauthorized), "{token}");
        }
        assert!(fake.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_direct_message_is_returned_once_and_acknowledged_when_the_engine_comes_back() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        let (batch, mut peer) =
            poll_while(&slack, &fake, |peer| peer.say(envelope("e1", im("UADA", "hi", "1700000000.000100")))).await;
        assert_eq!(batch, Ok(Batch { messages: vec![hi()], cursor: None }));
        // The poll opened the session itself: who the bot is, then the socket.
        assert_eq!(fake.calls(AUTH).len(), 1);
        assert_eq!(fake.calls(OPEN), vec![(format!("Bearer {APP}"), Value::Null)]);
        // Not acknowledged while the engine still holds the batch.
        peer.silent().await;
        poll_empty(&mut slack).await;
        assert_eq!(peer.heard().await, json!({ "envelope_id": "e1" }));
        // One socket, one identity lookup, for the whole session.
        poll_empty(&mut slack).await;
        assert_eq!((fake.calls(AUTH).len(), fake.calls(OPEN).len()), (1, 1));
        peer.silent().await;
    }

    #[tokio::test]
    async fn an_envelope_slack_retries_is_the_same_message() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        let mut peer = open(&mut slack, &fake).await;
        let retried = |id: &str| {
            let mut envelope = envelope(id, im("UADA", "hi", "1700000000.000100"));
            envelope["retry_attempt"] = json!(1);
            envelope["retry_reason"] = json!("timeout");
            envelope
        };
        // Sent again while the first still waits for a poll: handed over as one message.
        peer.say(envelope("e1", im("UADA", "hi", "1700000000.000100")));
        peer.say(retried("e2"));
        peer.ping().await;
        assert_eq!(poll(&slack, &token()).await.unwrap().messages, vec![hi()]);
        // Sent again after that: the same id, for the engine to drop.
        peer.say(retried("e3"));
        peer.ping().await;
        assert_eq!(poll(&slack, &token()).await.unwrap().messages, vec![hi()]);
        assert_eq!(peer.heard().await, json!({ "envelope_id": "e1" }));
        assert_eq!(peer.heard().await, json!({ "envelope_id": "e2" }));
        poll_empty(&mut slack).await;
        assert_eq!(peer.heard().await, json!({ "envelope_id": "e3" }));
    }

    #[tokio::test]
    async fn only_a_persons_direct_message_is_handed_over() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let ts = "1700000000.000100";
        let with = |key: &str, value: Value| {
            let mut event = im("UADA", "no", ts);
            event[key] = value;
            event
        };
        let skipped = vec![
            // Not a direct message, so never private.
            with("channel_type", json!("channel")),
            with("channel_type", json!("group")),
            with("channel_type", json!("mpim")),
            with("channel_type", Value::Null),
            // Not a person, or not a new message.
            with("bot_id", json!("B2")),
            with("subtype", json!("message_changed")),
            with("subtype", json!("bot_message")),
            with("subtype", json!("channel_join")),
            with("subtype", json!("thread_broadcast")),
            // Said to share a file, and has none Mini can name.
            with("subtype", json!("file_share")),
            {
                let mut event = with("subtype", json!("file_share"));
                event["files"] = json!([{ "id": "../files.info", "name": "x" }]);
                event
            },
            {
                let mut event = with("subtype", json!("file_share"));
                event["files"] = json!("F1");
                event
            },
            // The bot's own.
            im("UBOT", "no", ts),
            // Not readable as a message.
            with("user", Value::Null),
            with("text", json!("")),
            with("ts", json!(17)),
            json!({ "type": "reaction_added", "user": "UADA", "channel_type": "im" }),
            json!("nonsense"),
        ];
        let count = skipped.len();
        let (batch, mut peer) = poll_while(&slack, &fake, |peer| {
            for (at, event) in skipped.into_iter().enumerate() {
                peer.say(envelope(&format!("skip-{at}"), event));
            }
            // Other kinds of envelope are acknowledged too; frames without an id are not.
            peer.say(json!({ "envelope_id": "slash", "type": "slash_commands", "payload": { "command": "/mini" } }));
            peer.say(json!({ "type": "something_new" }));
            peer.say(envelope("wanted", im("UADA", "hi", ts)));
        })
        .await;
        assert_eq!(batch, Ok(Batch { messages: vec![hi()], cursor: None }));
        // Nothing to lose in those, so they are acknowledged at once, in order.
        for at in 0..count {
            assert_eq!(peer.heard().await, json!({ "envelope_id": format!("skip-{at}") }));
        }
        assert_eq!(peer.heard().await, json!({ "envelope_id": "slash" }));
        peer.silent().await;
    }

    #[tokio::test]
    async fn a_message_is_read_as_slack_sent_it() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        let mut peer = open(&mut slack, &fake).await;
        peer.say(envelope("e1", im("UADA", "a &lt;b&gt; &amp;amp; c", "1700000000.123456")));
        // Someone from another workspace: the id says which.
        let mut guest = im("UADA", "hello", "1700000001.000000");
        guest["team"] = json!("TAWAY");
        guest["channel"] = json!("D2");
        peer.say(envelope("e2", guest));
        let mut connect = im("UEVE", "hey", "1700000002");
        connect["user_team"] = json!("TFAR");
        peer.say(envelope("e3", connect));
        peer.ping().await;
        let messages = poll(&slack, &token()).await.unwrap().messages;
        let read: Vec<_> = messages.iter().map(|m| (m.message_id.as_str(), m.sender.id.as_str(), m.text.as_str(), m.sent_at_ms)).collect();
        assert_eq!(
            read,
            [
                ("D1:1700000000.123456", "UADA", "a <b> &amp; c", Some(1_700_000_000_123)),
                ("D2:1700000001.000000", "TAWAY:UADA", "hello", Some(1_700_000_001_000)),
                ("D1:1700000002", "TFAR:UEVE", "hey", Some(1_700_000_002_000)),
            ]
        );
        assert!(messages.iter().all(|m| m.private && m.sender.handle.is_none() && m.sender.name.is_none()));
    }

    #[test]
    fn a_timestamp_slack_would_not_send_has_no_time() {
        assert_eq!(sent_at_ms("1700000000.5"), Some(1_700_000_000_500));
        for odd in ["", ".", "soon", "1.x", "-1.000", "99999999999999999999.0"] {
            assert_eq!(sent_at_ms(odd), None, "{odd}");
        }
    }

    #[tokio::test]
    async fn a_disconnect_notice_opens_a_new_socket_from_a_fresh_address() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        let token = token();
        let (batch, (mut old, mut new)) = tokio::join!(poll(&slack, &token), async {
            let old = fake.peer().await;
            old.say(json!({ "type": "disconnect", "reason": "warning", "debug_info": { "host": "wss-111.slack.com" } }));
            let new = fake.peer().await;
            // Until Slack closes it, the old socket still delivers.
            old.say(envelope("on-old", im("UADA", "hi", "1700000000.000100")));
            (old, new)
        });
        assert_eq!(batch, Ok(Batch { messages: vec![hi()], cursor: None }));
        assert_ne!(old.ticket, new.ticket);
        assert_eq!(fake.calls(OPEN).len(), 2);
        // A second notice on the same socket opens nothing more.
        old.say(json!({ "type": "disconnect", "reason": "refresh_requested" }));
        let (batch, ()) = tokio::join!(poll(&slack, &token), async {
            new.say(envelope("on-new", im("UADA", "again", "1700000005.000100")));
        });
        assert_eq!(batch.unwrap().messages[0].text, "again");
        // Each acknowledgement goes to the socket its envelope came from.
        assert_eq!(old.heard().await, json!({ "envelope_id": "on-old" }));
        poll_empty(&mut slack).await;
        assert_eq!(new.heard().await, json!({ "envelope_id": "on-new" }));
        assert_eq!(fake.calls(OPEN).len(), 2);
        // Slack closing the old socket, as announced, is not an error.
        drop(old);
        poll_empty(&mut slack).await;
        assert_eq!(fake.calls(OPEN).len(), 2);
    }

    #[tokio::test]
    async fn a_socket_lost_without_notice_is_a_setback_and_the_next_poll_reconnects() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let token = token();
        let (result, ()) = tokio::join!(poll(&slack, &token), async { drop(fake.peer().await) });
        let error = result.unwrap_err();
        assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
        assert_no_secret(&error);
        let (batch, _peer) =
            poll_while(&slack, &fake, |peer| peer.say(envelope("e1", im("UADA", "hi", "1700000000.000100")))).await;
        assert_eq!(batch.unwrap().messages, vec![hi()]);
    }

    #[tokio::test]
    async fn socket_mode_switched_off_is_a_setback() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let (result, mut peer) =
            poll_while(&slack, &fake, |peer| peer.say(json!({ "type": "disconnect", "reason": "link_disabled" }))).await;
        assert_eq!(result, Err(ChannelError::Transient("Socket Mode is switched off for the Slack app".into())));
        peer.closed().await;
    }

    #[tokio::test]
    async fn a_poll_with_nothing_to_report_returns_empty_in_time() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        slack.wait = Duration::from_millis(200);
        let started = std::time::Instant::now();
        assert_eq!(poll(&slack, &token()).await, Ok(Batch::default()));
        assert!(started.elapsed() >= Duration::from_millis(200));
        assert!(started.elapsed() < Duration::from_secs(3));
        // What ships waits less than the 30 seconds the bridge allows, even with a slow connect on top.
        let shipped = Slack::new();
        assert!(shipped.wait + CONNECT_TIMEOUT < Duration::from_secs(30));
        assert!(REQUEST_TIMEOUT <= CONNECT_TIMEOUT);
    }

    #[tokio::test]
    async fn a_poll_dropped_while_waiting_loses_nothing() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let token = token();
        let mut peer = {
            let waiting = slack.poll(&token, None);
            tokio::pin!(waiting);
            tokio::select! {
                result = &mut waiting => panic!("the poll returned {result:?}"),
                peer = async {
                    let mut peer = fake.peer().await;
                    peer.ping().await;
                    peer
                } => peer,
            }
        };
        // No poll is running: the socket outlives it and keeps what arrives.
        peer.ping().await;
        peer.say(envelope("e1", im("UADA", "hi", "1700000000.000100")));
        tokio::time::sleep(Duration::from_millis(100)).await;
        // A poll dropped before it ran takes nothing either.
        drop(slack.poll(&token, None));
        assert_eq!(poll(&slack, &token).await.unwrap().messages, vec![hi()]);
        assert_eq!(fake.calls(OPEN).len(), 1);
    }

    #[tokio::test]
    async fn the_end_of_the_session_closes_the_socket_and_forgets_what_it_held() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        let (batch, mut peer) =
            poll_while(&slack, &fake, |peer| peer.say(envelope("e1", im("UADA", "hi", "1700000000.000100")))).await;
        assert_eq!(batch.unwrap().messages, vec![hi()]);
        peer.say(envelope("e2", im("UADA", "unread", "1700000009.000100")));
        peer.ping().await;
        slack.session_ended();
        peer.closed().await;
        // Ending twice, or with nothing open, is fine.
        slack.session_ended();
        // The next session starts from nothing: a new socket, and neither message's envelope acknowledged
        // (Slack sends those again).
        slack.wait = Duration::from_millis(200);
        let (batch, mut next) = poll_while(&slack, &fake, |_| ()).await;
        assert_eq!(batch, Ok(Batch::default()));
        assert_ne!(next.ticket, peer.ticket);
        assert_eq!(fake.calls(AUTH).len(), 2);
        next.silent().await;
    }

    #[tokio::test]
    async fn another_credential_never_uses_the_socket_of_the_last() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        slack.wait = Duration::from_millis(200);
        let (_, mut first) = poll_while(&slack, &fake, |peer| peer.say(envelope("e1", im("UADA", "hi", "1700000000.000100")))).await;
        let other = json!({ "appToken": "xapp-2-other", "botToken": "xoxb-other" }).to_string();
        let (batch, second) = tokio::join!(poll(&slack, &other), fake.peer());
        // Not even to acknowledge what the first one was handed.
        assert_eq!(batch, Ok(Batch::default()));
        first.closed().await;
        assert_ne!(first.ticket, second.ticket);
        assert_eq!(fake.calls(OPEN).last().unwrap().0, "Bearer xapp-2-other");
        assert_eq!(fake.calls(AUTH).last().unwrap().0, "Bearer xoxb-other");
    }

    #[tokio::test]
    async fn a_ping_is_answered() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        slack.wait = Duration::from_millis(300);
        let token = token();
        let (batch, _peer) = tokio::join!(poll(&slack, &token), async {
            let mut peer = fake.peer().await;
            peer.ping().await;
            peer
        });
        assert_eq!(batch, Ok(Batch::default()));
    }

    #[tokio::test]
    async fn a_socket_that_goes_quiet_is_a_setback_and_one_that_answers_is_kept() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        slack.keepalive = Duration::from_millis(40);
        // Slack's side answers the adapter's pings: the socket outlives many of them.
        let mut peer = open(&mut slack, &fake).await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        poll_empty(&mut slack).await;
        peer.ping().await;
        assert_eq!(fake.calls(OPEN).len(), 1);
        slack.session_ended();

        // A socket that opens and then neither reads nor writes.
        let quiet = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        fake.reply(OPEN, json!({ "ok": true, "url": format!("ws://{}/link?ticket=SECRET-9", quiet.local_addr().unwrap()) }));
        let held = tokio::spawn(async move {
            let (stream, _) = quiet.accept().await.unwrap();
            let socket = tokio_tungstenite::accept_async(stream).await.unwrap();
            tokio::time::sleep(Duration::from_secs(30)).await;
            drop(socket);
        });
        let error = poll(&slack, &token()).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("the Slack Socket Mode connection closed".into()));
        held.abort();
    }

    #[tokio::test]
    async fn send_is_plain_text_that_cannot_mention_or_link() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let text = "<!channel> <!here> <@U123> <https://evil.example|click> a < b && c > d *not bold* &amp;";
        assert_eq!(slack.send(&token(), "D1", text).await, Ok(()));
        let escaped = "&lt;!channel&gt; &lt;!here&gt; &lt;@U123&gt; &lt;https://evil.example|click&gt; a &lt; b &amp;&amp; c &gt; d *not bold* &amp;amp;";
        assert_eq!(
            fake.calls(POST),
            vec![(
                format!("Bearer {BOT}"),
                json!({
                    "channel": "D1", "text": escaped, "mrkdwn": false, "parse": "none", "link_names": false,
                    "unfurl_links": false, "unfurl_media": false,
                })
            )]
        );
        // Sending opens no socket and needs no session.
        assert!(fake.calls(OPEN).is_empty());
    }

    #[tokio::test]
    async fn received_adds_the_eyes_reaction_to_the_message() {
        let fake = Fake::new();
        fake.reply(REACT, json!({ "ok": true }));
        let slack = fake.serve().await;
        // The bridge hands back the `message_id` the adapter made: `<channel>:<ts>`.
        assert_eq!(slack.received(&token(), "D1", "D1:1700000000.000100").await, Ok(()));
        assert_eq!(fake.calls(REACT), vec![(format!("Bearer {BOT}"), json!({ "channel": "D1", "timestamp": "1700000000.000100", "name": "eyes" }))]);
        assert!(fake.calls(OPEN).is_empty());
    }

    #[tokio::test]
    async fn a_reaction_without_the_scope_or_already_there_fails_quietly() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        // An app installed before `reactions:write` was asked for: the mark is simply not shown.
        for code in ["missing_scope", "already_reacted"] {
            fake.reply(REACT, json!({ "ok": false, "error": code, "needed": "reactions:write", "provided": "im:history,chat:write" }));
            assert_eq!(slack.received(&token(), "D1", "D1:1700000000.000100").await, Ok(()), "{code}");
        }
        // Anything else is an error for the bridge to drop, and names no token.
        fake.fail(REACT, "message_not_found");
        let error = slack.received(&token(), "D1", "D1:1700000000.000100").await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Slack reactions.add failed: message_not_found".into()));
        fake.fail(REACT, BOT);
        assert_no_secret(&slack.received(&token(), "D1", "D1:1700000000.000100").await.unwrap_err());
    }

    #[tokio::test]
    async fn received_asks_nothing_for_an_id_that_is_not_one_of_the_chats() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        for id in ["1700000000.000100", "D2:1700000000.000100", "D1:", "D1:yesterday", "D1:17.5/../x", ""] {
            assert!(matches!(slack.received(&token(), "D1", id).await, Err(ChannelError::Transient(_))), "{id}");
        }
        assert!(fake.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_shared_file_is_one_message_with_its_attachments_and_its_caption() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let private = "https://files.slack.com/files-pri/THOME-F0RDC39U1/cat.png";
        let mut shared = im("UADA", "what is this &amp; why?", "1700000000.000100");
        shared["subtype"] = json!("file_share");
        shared["upload"] = json!(true);
        shared["files"] = json!([
            { "id": "F0RDC39U1", "name": "cat.png", "title": "cat", "mimetype": "image/png", "filetype": "png", "size": 2048, "url_private": private, "url_private_download": private },
            { "id": "F0RDC39U2", "name": "memo.m4a", "mimetype": "audio/mp4", "size": 512, "url_private": private },
            { "id": "F0RDC39U3", "name": "clip.mp4", "mimetype": "video/mp4", "size": 9000 },
            { "id": "F0RDC39U4", "name": "notes.pdf", "mimetype": "application/pdf", "size": 12 },
            // A file from another workspace: Slack says only that it exists.
            { "id": "F0RDC39U5", "file_access": "check_file_info" },
        ]);
        // A file with nothing said about it.
        let mut bare = im("UADA", "", "1700000001.000100");
        bare["subtype"] = json!("file_share");
        bare["files"] = json!([{ "id": "F0RDC39U6", "name": "a.txt", "mimetype": "text/plain", "size": 7 }]);
        let (batch, _peer) = poll_while(&slack, &fake, |peer| {
            peer.say(envelope("file-1", shared));
            peer.say(envelope("file-2", bare));
        })
        .await;
        let mut messages = batch.unwrap().messages;
        while messages.len() < 2 {
            messages.extend(poll(&slack, &token()).await.unwrap().messages);
        }
        let file = |kind, name: &str, mime: &str, size, id: &str| Attachment {
            kind,
            name: Some(name.into()),
            mime: Some(mime.into()),
            size: Some(size),
            id: id.into(),
        };
        assert_eq!(messages[0], Inbound {
            text: "what is this & why?".into(),
            attachments: vec![
                file(AttachmentKind::Image, "cat.png", "image/png", 2048, "F0RDC39U1"),
                file(AttachmentKind::Audio, "memo.m4a", "audio/mp4", 512, "F0RDC39U2"),
                file(AttachmentKind::Video, "clip.mp4", "video/mp4", 9000, "F0RDC39U3"),
                file(AttachmentKind::File, "notes.pdf", "application/pdf", 12, "F0RDC39U4"),
                Attachment { id: "F0RDC39U5".into(), ..Default::default() },
            ],
            ..hi()
        });
        assert_eq!((messages[1].message_id.as_str(), messages[1].text.as_str()), ("D1:1700000001.000100", ""));
        assert_eq!(messages[1].attachments, [file(AttachmentKind::File, "a.txt", "text/plain", 7, "F0RDC39U6")]);
        // The address a file is served from is kept nowhere: only Slack's id for it is.
        assert!(!format!("{messages:?}").contains("files.slack.com"));
    }

    /// Where the file `F0RDC39U1` is downloaded from, and where it is shown, after the origin.
    const DOWNLOAD: &str = "/files-pri/THOME-F0RDC39U1/download/cat.png";
    const SHOWN: &str = "/files-pri/THOME-F0RDC39U1/cat.png";
    const TOO_LARGE: &str = "the Slack file is larger than 1024 bytes";

    fn image(id: &str, size: Option<u64>) -> Attachment {
        Attachment { kind: AttachmentKind::Image, size, id: id.into(), ..Default::default() }
    }

    /// What `files.info` says of the file, with the two addresses given.
    fn info(download: Option<&str>, shown: Option<&str>, size: Option<u64>) -> Value {
        json!({ "ok": true, "file": {
            "id": "F0RDC39U1", "name": "cat.png", "mimetype": "image/png", "filetype": "png", "size": size,
            "url_private": shown, "url_private_download": download,
        } })
    }

    impl Fake {
        /// `files.info` answers with the file at this stand-in, of the size given.
        fn has_file(&self, size: Option<u64>) -> &Self {
            let origin = format!("http://{}", self.addr.get().unwrap());
            self.reply(INFO, info(Some(&format!("{origin}{DOWNLOAD}")), Some(&format!("{origin}{SHOWN}")), size))
        }

        fn answers(&self, download: Download) -> &Self {
            *self.download.lock().unwrap() = download;
            self
        }
    }

    #[tokio::test]
    async fn fetch_asks_where_the_file_is_and_downloads_it_with_the_bot_token() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        fake.has_file(Some(5)).answers(Download::Whole(b"hello".to_vec()));
        assert_eq!(slack.fetch(&token(), &image("F0RDC39U1", Some(5)), 5).await.unwrap(), b"hello");
        // `files.info` takes a form, not JSON.
        assert_eq!(fake.calls(INFO), [(format!("Bearer {BOT}"), json!("file=F0RDC39U1"))]);
        assert_eq!(*fake.downloads.lock().unwrap(), [(DOWNLOAD.to_owned(), format!("Bearer {BOT}"))]);
        // A file with no address to download from is read from the one it is shown at.
        let origin = format!("http://{}", fake.addr.get().unwrap());
        fake.reply(INFO, info(None, Some(&format!("{origin}{SHOWN}")), None));
        assert_eq!(slack.fetch(&token(), &image("F0RDC39U1", None), 5).await.unwrap(), b"hello");
        assert_eq!(fake.downloads.lock().unwrap()[1], (SHOWN.to_owned(), format!("Bearer {BOT}")));
    }

    #[tokio::test]
    async fn a_file_declared_larger_than_the_cap_is_refused_before_anything_is_asked() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let error = slack.fetch(&token(), &image("F0RDC39U1", Some(1025)), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient(TOO_LARGE.into()));
        assert!(fake.calls.lock().unwrap().is_empty() && fake.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_file_slack_says_is_larger_than_the_cap_is_not_downloaded() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        fake.has_file(Some(1025)).answers(Download::Whole(vec![0; 1025]));
        // The event said nothing about the size (a file from another workspace), or less than the truth.
        for said in [None, Some(10)] {
            let error = slack.fetch(&token(), &image("F0RDC39U1", said), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient(TOO_LARGE.into()));
        }
        assert!(fake.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_download_longer_than_the_cap_is_refused_without_reading_it_all() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        // Slack declares five bytes, or nothing; the file is longer.
        for declared in [Some(5), None] {
            // The length is in the headers, and is over the cap: refused on the headers.
            fake.has_file(declared).answers(Download::Whole(vec![0; 1025]));
            let error = slack.fetch(&token(), &image("F0RDC39U1", declared), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient(TOO_LARGE.into()));
            // No length in the headers and the body never ends: reading stops once it passes the cap.
            fake.answers(Download::Endless);
            let (token, file) = (token(), image("F0RDC39U1", declared));
            let error = tokio::time::timeout(Duration::from_secs(10), slack.fetch(&token, &file, 100_000)).await.unwrap().unwrap_err();
            assert_eq!(error, ChannelError::Transient("the Slack file is larger than 100000 bytes".into()));
        }
        // Exactly the cap is allowed.
        fake.answers(Download::Whole(vec![1; 1024]));
        assert_eq!(slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap().len(), 1024);
    }

    /// The host is compared whole, after the address is parsed: not as an ending, not as a part, and not as
    /// text somewhere in the address. Downloads and uploads go through this one check.
    #[test]
    fn only_the_exact_file_host_is_taken_whatever_else_an_address_holds() {
        for host in [FILE_HOST] {
            let refused = [
                // The host as the start of another, as the end of another with no dot between, under it and beside it.
                format!("https://{host}.evil.example/x"),
                format!("https://evil{host}/x"),
                format!("https://evil-{host}/x"),
                format!("https://evil.example.{host}/x"),
                format!("https://{host}evil.example/x"),
                // Named, and not where the request would go.
                format!("https://{host}@evil.example/x"),
                format!("https://{host}:pw@evil.example/x"),
                format!("https://evil.example/{host}/x"),
                format!("https://evil.example/x?{host}"),
                format!("https://evil.example/x#{host}"),
                format!("https://evil.example\\@{host}/x"),
                // The host itself, reached another way.
                format!("https://user@{host}/x"),
                format!("https://:pw@{host}/x"),
                format!("https://{host}:8443/x"),
                format!("https://{host}:80/x"),
                format!("https://{host}./x"),
                format!("http://{host}/x"),
                format!("http://{host}:443/x"),
                format!("wss://{host}/x"),
                format!("//{host}/x"),
            ];
            for url in refused {
                assert!(file_url(&url, None).is_none(), "{url}");
            }
            // Capitals and a port that is the default are the same address once parsed, and it is the parsed
            // address that is asked.
            for url in [format!("https://{}/x", host.to_ascii_uppercase()), format!("HTTPS://{host}:443/x")] {
                let taken = file_url(&url, None).unwrap_or_else(|| panic!("{url}"));
                assert_eq!(taken.as_str(), format!("https://{host}/x"), "{url}");
            }
        }
    }

    #[tokio::test]
    async fn a_file_is_downloaded_only_over_https_from_slacks_file_host() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        fake.answers(Download::Whole(b"x".to_vec()));
        let origin = format!("http://{}", fake.addr.get().unwrap());
        let other_port = format!("http://127.0.0.1:1{DOWNLOAD}");
        let other_scheme = origin.replace("http://", "https://") + DOWNLOAD;
        for url in [
            "https://evil.example/files-pri/THOME-F0RDC39U1/download/cat.png",
            "http://files.slack.com/files-pri/THOME-F0RDC39U1/download/cat.png",
            "https://files.slack.com.evil.example/files-pri/THOME-F0RDC39U1/download/cat.png",
            "https://evil.example/files.slack.com/cat.png",
            "https://slack.com/files-pri/THOME-F0RDC39U1/download/cat.png",
            "https://x.files.slack.com/files-pri/THOME-F0RDC39U1/download/cat.png",
            "https://user:pw@files.slack.com/files-pri/THOME-F0RDC39U1/download/cat.png",
            "https://files.slack.com:8443/files-pri/THOME-F0RDC39U1/download/cat.png",
            "file:///etc/passwd",
            "/files-pri/THOME-F0RDC39U1/download/cat.png",
            "not a url",
            "",
            other_port.as_str(),
            other_scheme.as_str(),
        ] {
            // In both places, and in the only one a file kept elsewhere (Google Drive, say) has.
            for reply in [info(Some(url), Some(url), None), info(None, Some(url), None)] {
                fake.reply(INFO, reply);
                let error = slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap_err();
                assert_eq!(error, ChannelError::Transient("Slack gave an unusable address for the file".into()), "{url}");
            }
        }
        // No address at all: a file hidden by the workspace's plan, or deleted.
        fake.reply(INFO, json!({ "ok": true, "file": { "id": "F0RDC39U1" } }));
        assert!(slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.is_err());
        assert!(fake.downloads.lock().unwrap().is_empty());
        // Slack's own is taken, and the adapter Mini ships takes nothing else.
        let slacks = "https://files.slack.com/files-pri/THOME-F0RDC39U1/download/cat.png";
        assert_eq!(file_url(slacks, None).map(String::from).as_deref(), Some(slacks));
        assert!(Slack::new().files_at.is_none());
        assert!(file_url(&format!("{origin}{DOWNLOAD}"), None).is_none());
    }

    #[tokio::test]
    async fn a_sign_in_page_or_a_redirect_is_a_failure_and_not_the_file() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        // Slack answers 200 with a page to sign in at when it does not accept the token for the file.
        fake.has_file(None).answers(Download::SignIn);
        let error = slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Slack answered with a web page instead of the file; it may need the files:read scope".into()));
        // A redirect is not followed, wherever it leads.
        let origin = format!("http://{}", fake.addr.get().unwrap());
        fake.answers(Download::Elsewhere(format!("{origin}/files-pri/elsewhere")));
        let error = slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Slack file download failed (HTTP 302)".into()));
        assert_eq!(fake.downloads.lock().unwrap().len(), 2);
        // A file Slack itself says is a web page is one.
        let mut page = info(Some(&format!("{origin}{DOWNLOAD}")), None, None);
        page["file"]["mimetype"] = json!("text/html");
        fake.reply(INFO, page).answers(Download::SignIn);
        assert!(slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap().starts_with(b"<!DOCTYPE html>"));
    }

    /// The page to sign in at is known by what it is, not only by what the server calls it: a body that
    /// opens as a web page is not taken for a file that `files.info` does not say is one.
    #[tokio::test]
    async fn a_web_page_under_another_type_is_not_the_file() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        let page = ChannelError::Transient("Slack answered with a web page instead of the file; it may need the files:read scope".into());
        for (kind, body) in [
            ("image/png", &b"<!DOCTYPE html><title>Sign in</title>"[..]),
            ("", b"<!doctype HTML>\n<html>"),
            ("application/octet-stream", b"<html lang=\"en\"><head>"),
            ("image/png", b"\xef\xbb\xbf\r\n\t <HTML>"),
            ("text/plain", b"  <!DoCtYpE hTmL PUBLIC \"-//W3C//DTD HTML 4.01//EN\">"),
        ] {
            fake.has_file(None).answers(Download::Disguised(kind, body));
            let error = slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap_err();
            assert_eq!(error, page, "{kind}");
        }
        // What only has such words in it, or is too short to say, is the file.
        for body in [&b"\x89PNG\r\n\x1a\n<html>"[..], b"<htm", b"<!doctype svg>", b"<htmlish>", b"<svg><html/></svg>", b"", b"   "] {
            fake.has_file(None).answers(Download::Disguised("image/png", body));
            assert_eq!(slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap(), body);
        }
        // A file Slack itself says is a web page is one, whatever it is served as.
        let origin = format!("http://{}", fake.addr.get().unwrap());
        let mut declared = info(Some(&format!("{origin}{DOWNLOAD}")), None, None);
        declared["file"]["mimetype"] = json!("text/html");
        fake.reply(INFO, declared).answers(Download::Disguised("application/octet-stream", b"<!DOCTYPE html><p>mine</p>"));
        assert!(slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap().starts_with(b"<!DOCTYPE html>"));
    }

    #[tokio::test]
    async fn a_missing_files_scope_says_which_scope_is_needed() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        fake.reply(INFO, json!({ "ok": false, "error": "missing_scope", "needed": "files:read", "provided": "im:history,chat:write" }));
        let error = slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Slack needs the files:read scope to read files".into()));
        assert!(fake.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_file_that_is_not_there_is_a_clear_error() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        // Not the id of a file: nothing is asked.
        let long = "F".repeat(MAX_FILE_ID_CHARS + 1);
        for id in ["", "f0rdc39u1", "../auth.test", "F1&token=x", "F1 F2", "F0RDC39U1/x", long.as_str()] {
            let error = slack.fetch(&token(), &image(id, None), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("not a Slack file id".into()), "{id}");
        }
        assert!(fake.calls.lock().unwrap().is_empty());
        for code in ["file_not_found", "file_deleted"] {
            fake.fail(INFO, code);
            let error = slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient(format!("Slack files.info failed: {code}")));
        }
        // An answer that describes no file.
        fake.reply(INFO, json!({ "ok": true }));
        let error = slack.fetch(&token(), &image("F0RDC39U1", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Slack files.info returned an unexpected result".into()));
        assert!(fake.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn no_fetch_error_names_a_token_or_an_address() {
        let fake = Fake::new();
        let mut slack = fake.serve().await;
        let file = image("F0RDC39U1", None);
        // A refused token; a credential with no bot token in it; an error that is not one of Slack's codes.
        fake.fail(INFO, "invalid_auth");
        assert_eq!(slack.fetch(&token(), &file, 1024).await, Err(ChannelError::Unauthorized));
        assert_eq!(slack.fetch(&json!({ "appToken": APP }).to_string(), &file, 1024).await, Err(ChannelError::Unauthorized));
        fake.fail(INFO, &format!("no file for Bearer {BOT}"));
        assert_no_secret(&slack.fetch(&token(), &file, 1024).await.unwrap_err());
        // A download that fails, with a body that repeats the address and the token; one that is not there;
        // one too large; a page to sign in at.
        fake.has_file(None);
        for (answer, cap) in [(Download::Failing, 1024), (Download::Missing, 1024), (Download::Endless, 10), (Download::SignIn, 1024)] {
            fake.answers(answer);
            let error = slack.fetch(&token(), &file, cap).await.unwrap_err();
            assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
            assert_no_secret(&error);
        }
        // Nothing listening where the file is, and nothing listening at all.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let nowhere = format!("http://127.0.0.1:{port}");
        fake.reply(INFO, info(Some(&format!("{nowhere}{DOWNLOAD}")), None, None));
        slack.files_at = Some(nowhere.clone());
        let before = fake.downloads.lock().unwrap().len();
        assert_no_secret(&slack.fetch(&token(), &file, 1024).await.unwrap_err());
        assert_eq!(fake.downloads.lock().unwrap().len(), before);
        assert_no_secret(&Slack::with_base(&nowhere).fetch(&token(), &file, 1024).await.unwrap_err());
    }

    #[tokio::test]
    async fn typing_does_nothing_and_succeeds() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        assert_eq!(slack.typing(&token(), "D1").await, Ok(()));
        assert_eq!(slack.typing("", "D1").await, Ok(()));
        assert!(fake.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn rate_limits_say_how_long_to_wait() {
        let limited = |retry_after: u64| Some(ChannelError::RateLimited { retry_after: Duration::from_secs(retry_after) });
        let fake = Fake::new();
        let slack = fake.serve().await;
        // HTTP 200 with `ok: false`.
        fake.reply_with(POST, 200, Some("17"), json!({ "ok": false, "error": "ratelimited" }));
        assert_eq!(slack.send(&token(), "D1", "hi").await.err(), limited(17));
        fake.reply_with(POST, 200, None, json!({ "ok": false, "error": "rate_limited" }));
        assert_eq!(slack.send(&token(), "D1", "hi").await.err(), limited(DEFAULT_RETRY.as_secs()));
        // HTTP 429, with a body or without.
        fake.reply_with(POST, 429, Some("30"), json!({ "ok": false, "error": "ratelimited" }));
        assert_eq!(slack.send(&token(), "D1", "hi").await.err(), limited(30));
        fake.reply_with(POST, 429, None, Value::Null);
        assert_eq!(slack.send(&token(), "D1", "hi").await.err(), limited(DEFAULT_RETRY.as_secs()));
        fake.reply_with(POST, 429, Some("soon"), Value::Null);
        assert_eq!(slack.send(&token(), "D1", "hi").await.err(), limited(DEFAULT_RETRY.as_secs()));
        // Slack cannot park the channel for a day.
        fake.reply_with(POST, 429, Some("86400"), Value::Null);
        assert_eq!(slack.send(&token(), "D1", "hi").await.err(), limited(MAX_RETRY_AFTER.as_secs()));
        // The same for the calls a session starts with.
        fake.reply_with(AUTH, 429, Some("9"), Value::Null);
        assert_eq!(slack.identify(&token()).await.err(), limited(9));
        assert_eq!(poll(&slack, &token()).await.err(), limited(9));
        fake.reply(AUTH, json!({ "ok": true, "user": "mini", "user_id": "UBOT", "team_id": "THOME" }));
        fake.reply_with(OPEN, 200, Some("4"), json!({ "ok": false, "error": "ratelimited" }));
        assert_eq!(slack.identify(&token()).await.err(), limited(4));
        assert_eq!(poll(&slack, &token()).await.err(), limited(4));
    }

    #[tokio::test]
    async fn other_failures_are_transient_and_name_slacks_error() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        fake.fail(POST, "channel_not_found");
        assert_eq!(
            slack.send(&token(), "D1", "hi").await,
            Err(ChannelError::Transient("Slack chat.postMessage failed: channel_not_found".into()))
        );
        fake.reply_with(POST, 503, None, json!("unavailable"));
        assert_eq!(
            slack.send(&token(), "D1", "hi").await,
            Err(ChannelError::Transient("Slack chat.postMessage failed (HTTP 503)".into()))
        );
        fake.reply(AUTH, json!({ "ok": true, "user": 7 }));
        assert_eq!(
            slack.identify(&token()).await,
            Err(ChannelError::Transient("Slack auth.test returned an unexpected result".into()))
        );
        fake.reply(AUTH, json!({ "ok": true, "user": "mini", "user_id": "UBOT", "team_id": "THOME" }));
        fake.reply(OPEN, json!({ "ok": true }));
        assert_eq!(
            slack.identify(&token()).await,
            Err(ChannelError::Transient("Slack apps.connections.open returned an unexpected result".into()))
        );
    }

    #[tokio::test]
    async fn no_error_names_a_token_or_the_socket_address() {
        // A server that repeats what it was sent.
        let fake = Fake::new();
        let slack = fake.serve().await;
        let echo = format!("bad token {BOT} or {APP}");
        fake.fail(AUTH, &echo).fail(POST, &echo);
        for error in [slack.identify(&token()).await.unwrap_err(), slack.send(&token(), "D1", "hi").await.unwrap_err()] {
            assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
            assert_no_secret(&error);
        }
        fake.reply_with(POST, 500, None, json!({ "ok": false, "error": echo }));
        assert_no_secret(&slack.send(&token(), "D1", "hi").await.unwrap_err());

        // A socket address nothing listens on, one that refuses the upgrade, and one that is not a socket.
        let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
        let addr = fake.addr.get().unwrap();
        fake.reply(AUTH, json!({ "ok": true, "user": "mini", "user_id": "UBOT", "team_id": "THOME" }));
        for url in [
            format!("ws://{closed}/link?ticket=SECRET-1"),
            format!("ws://{addr}/nothing-here?ticket=SECRET-2"),
            format!("http://{addr}/link?ticket=SECRET-3"),
            "ticket=SECRET-4".to_owned(),
        ] {
            fake.reply(OPEN, json!({ "ok": true, "url": url }));
            let error = poll(&slack, &token()).await.unwrap_err();
            assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
            assert_no_secret(&error);
        }

        // Slack out of reach altogether.
        let slack = Slack::with_base(&format!("http://{closed}"));
        for error in [
            slack.identify(&token()).await.unwrap_err(),
            poll(&slack, &token()).await.unwrap_err(),
            slack.send(&token(), "D1", "hi").await.unwrap_err(),
        ] {
            assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
            assert_no_secret(&error);
        }
    }

    #[test]
    fn only_an_encrypted_socket_is_dialled_from_the_real_api() {
        let real = Slack::new();
        assert!(real.dials("wss://wss-primary.slack.com/link/?ticket=1&app_id=2"));
        assert!(!real.dials("ws://wss-primary.slack.com/link/?ticket=1"));
        assert!(!real.dials("https://slack.com/"));
        assert!(!real.dials(""));
        let local = Slack::with_base("http://127.0.0.1:9");
        assert!(local.dials("ws://127.0.0.1:9/link") && local.dials("wss://example.com/"));
    }

    const UPDATE: &str = "chat.update";
    const DELETE: &str = "chat.delete";
    const UPLOAD_URL: &str = "files.getUploadURLExternal";
    const COMPLETE: &str = "files.completeUploadExternal";
    /// The path of the upload address the stand-in hands out. What follows `/upload/v1/` is what lets the
    /// bytes in, so it is a secret too.
    const UPLOAD_PATH: &str = "/upload/v1/SECRET-upload-ticket?x=1";

    #[tokio::test]
    async fn a_sent_messages_ts_comes_back_and_edits_and_deletes_it() {
        let fake = Fake::new();
        fake.reply(POST, json!({ "ok": true, "channel": "D1", "ts": "1700000000.000200" }));
        fake.reply(UPDATE, json!({ "ok": true, "channel": "D1", "ts": "1700000000.000200", "text": "x" }));
        fake.reply(DELETE, json!({ "ok": true, "channel": "D1", "ts": "1700000000.000200" }));
        let slack = fake.serve().await;
        assert!(slack.edits());
        assert_eq!(slack.send_returning_id(&token(), "D1", "Working… <!here>").await, Ok(Some("1700000000.000200".to_owned())));
        let sent = fake.calls(POST);
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].0, format!("Bearer {BOT}"));
        assert_eq!(
            sent[0].1,
            json!({
                "channel": "D1", "text": "Working… &lt;!here&gt;", "mrkdwn": false, "parse": "none", "link_names": false,
                "unfurl_links": false, "unfurl_media": false,
            })
        );
        assert_eq!(slack.edit(&token(), "D1", "1700000000.000200", "Reading <@U1> & <https://evil.example|x>").await, Ok(()));
        assert_eq!(
            fake.calls(UPDATE),
            vec![(
                format!("Bearer {BOT}"),
                json!({
                    "channel": "D1", "ts": "1700000000.000200", "parse": "none", "link_names": false,
                    "text": "Reading &lt;@U1&gt; &amp; &lt;https://evil.example|x&gt;",
                })
            )]
        );
        assert_eq!(slack.delete(&token(), "D1", "1700000000.000200").await, Ok(()));
        assert_eq!(fake.calls(DELETE), vec![(format!("Bearer {BOT}"), json!({ "channel": "D1", "ts": "1700000000.000200" }))]);
        assert!(fake.calls(OPEN).is_empty());
    }

    /// The message is sent either way; with no `ts` to keep, it is simply never edited.
    #[tokio::test]
    async fn a_sent_message_with_no_usable_ts_comes_back_without_an_id() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        for reply in [json!({ "ok": true }), json!({ "ok": true, "ts": 12 }), json!({ "ok": true, "ts": "1.2&channel=C9" })] {
            fake.reply(POST, reply.clone());
            assert_eq!(slack.send_returning_id(&token(), "D1", "hi").await, Ok(None), "{reply}");
        }
    }

    #[tokio::test]
    async fn an_edit_or_a_delete_of_something_that_is_not_a_ts_asks_nothing() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        for id in ["", "abc", "D1:1.2", "1.2 ", "1.2\n", "-1.2", "1.2.3"] {
            assert_eq!(slack.edit(&token(), "D1", id, "x").await, Err(ChannelError::Transient("not a Slack message id".into())), "{id:?}");
            assert_eq!(slack.delete(&token(), "D1", id).await, Err(ChannelError::Transient("not a Slack message id".into())), "{id:?}");
        }
        assert!(fake.calls(UPDATE).is_empty() && fake.calls(DELETE).is_empty());
    }

    #[tokio::test]
    async fn a_refused_or_slowed_edit_or_delete_is_mapped_and_names_no_secret() {
        let fake = Fake::new();
        let slack = fake.serve().await;
        fake.fail(UPDATE, "message_not_found");
        assert_eq!(slack.edit(&token(), "D1", "1.2", "x").await, Err(ChannelError::Transient("Slack chat.update failed: message_not_found".into())));
        fake.fail(DELETE, "cant_delete_message");
        assert_eq!(slack.delete(&token(), "D1", "1.2").await, Err(ChannelError::Transient("Slack chat.delete failed: cant_delete_message".into())));
        // Something that is not one of Slack's codes is not repeated.
        fake.fail(UPDATE, &format!("bad token {BOT}"));
        let error = slack.edit(&token(), "D1", "1.2", "x").await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Slack chat.update failed".into()));
        fake.fail(UPDATE, "token_revoked");
        assert_eq!(slack.edit(&token(), "D1", "1.2", "x").await, Err(ChannelError::Unauthorized));
        fake.fail(DELETE, "invalid_auth");
        assert_eq!(slack.delete(&token(), "D1", "1.2").await, Err(ChannelError::Unauthorized));
        fake.reply_with(UPDATE, 429, Some("7"), json!({ "ok": false, "error": "ratelimited" }));
        assert_eq!(slack.edit(&token(), "D1", "1.2", "x").await, Err(ChannelError::RateLimited { retry_after: Duration::from_secs(7) }));
        fake.reply_with(DELETE, 429, None, json!({ "ok": false, "error": "ratelimited" }));
        assert_eq!(slack.delete(&token(), "D1", "1.2").await, Err(ChannelError::RateLimited { retry_after: DEFAULT_RETRY }));
        fake.reply_with(POST, 500, None, json!(format!("upstream said {BOT}")));
        assert_no_secret(&slack.send_returning_id(&token(), "D1", "x").await.unwrap_err());
        let nowhere = Slack::with_base("http://127.0.0.1:1");
        for error in [nowhere.edit(&token(), "D1", "1.2", "x").await, nowhere.delete(&token(), "D1", "1.2").await] {
            assert_no_secret(&error.unwrap_err());
        }
        assert_eq!(slack.edit("{}", "D1", "1.2", "x").await, Err(ChannelError::Unauthorized));
    }

    /// A stand-in that hands out an upload address of its own and takes the upload.
    async fn uploading(fake: &Fake) -> Slack {
        let slack = fake.serve().await;
        let url = format!("http://{}{UPLOAD_PATH}", fake.addr.get().unwrap());
        fake.reply(UPLOAD_URL, json!({ "ok": true, "upload_url": url, "file_id": "F0UPLOAD1" }));
        fake.reply(COMPLETE, json!({ "ok": true, "files": [{ "id": "F0UPLOAD1", "title": "notes.md" }] }));
        slack
    }

    fn notes(caption: Option<&'static str>) -> FileOut<'static> {
        FileOut { name: "notes.md", mime: "text/markdown", bytes: b"# notes\r\nline two", caption }
    }

    #[tokio::test]
    async fn send_file_asks_for_an_address_uploads_the_bytes_and_shares_the_file_in_the_chat() {
        let fake = Fake::new();
        let slack = uploading(&fake).await;
        assert!(slack.sends_files());
        assert_eq!(slack.send_file(&token(), "D1", notes(Some("as asked <!channel>"))).await, Ok(()));
        // A form, which is the only thing this method reads.
        assert_eq!(fake.calls(UPLOAD_URL), vec![(format!("Bearer {BOT}"), json!("filename=notes.md&length=17"))]);
        // The bytes as they are, to the address Slack gave, without the bot token: the address is the permission.
        assert_eq!(
            *fake.uploads.lock().unwrap(),
            [Upload { path: UPLOAD_PATH.into(), auth: String::new(), kind: "application/octet-stream".into(), body: b"# notes\r\nline two".to_vec() }]
        );
        assert_eq!(
            fake.calls(COMPLETE),
            vec![(
                format!("Bearer {BOT}"),
                json!({ "files": [{ "id": "F0UPLOAD1", "title": "notes.md" }], "channel_id": "D1", "initial_comment": "as asked &lt;!channel&gt;" })
            )]
        );
        fake.calls.lock().unwrap().clear();
        assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Ok(()));
        assert_eq!(fake.calls(COMPLETE)[0].1, json!({ "files": [{ "id": "F0UPLOAD1", "title": "notes.md" }], "channel_id": "D1" }));
    }

    /// The name came from a run. It is one value of the form and one string of the JSON, whatever is in it.
    #[tokio::test]
    async fn a_file_name_cannot_reshape_the_form_or_name_a_folder() {
        let fake = Fake::new();
        let slack = uploading(&fake).await;
        let file = FileOut { name: "../a b&length=1&x=\"\r\n\\é\u{202e}.txt", mime: "text/plain\r\nX-Evil: 2", bytes: b"xyz", caption: None };
        assert_eq!(slack.send_file(&token(), "D1", file).await, Ok(()));
        assert_eq!(fake.calls(UPLOAD_URL)[0].1, json!("filename=.._a%20b%26length%3D1%26x%3D____%C3%A9_.txt&length=3"));
        assert_eq!(fake.calls(COMPLETE)[0].1["files"][0]["title"], ".._a b&length=1&x=____é_.txt");
        let uploads = fake.uploads.lock().unwrap();
        assert_eq!((uploads.len(), uploads[0].kind.as_str()), (1, "application/octet-stream"));
    }

    #[test]
    fn a_file_name_is_made_plain_and_short_and_keeps_its_ending() {
        assert_eq!(file_name("notes.md"), "notes.md");
        assert_eq!(file_name("/etc/passwd"), "_etc_passwd");
        assert_eq!(file_name("a\\b\"c\0d\te\u{2028}f"), "a_b_c_d_e_f");
        for nameless in ["", ".", "..", " ", "\r\n", "/"] {
            assert_eq!(file_name(nameless), "file", "{nameless:?}");
        }
        let short = file_name(&format!("{}.tar.gz", "é".repeat(5000)));
        assert_eq!(short.chars().count(), MAX_FILE_NAME_CHARS);
        assert!(short.starts_with("éé") && short.ends_with("é.tar.gz"), "{short}");
        assert_eq!(form_value("a-b_c.d~e"), "a-b_c.d~e");
        assert_eq!(form_value("a b&c=d+e%é\n"), "a%20b%26c%3Dd%2Be%25%C3%A9%0A");
    }

    /// The bytes go to Slack's file host over https and nowhere else, and the bot token goes to neither.
    #[tokio::test]
    async fn an_upload_address_on_another_host_is_refused_and_nothing_is_uploaded() {
        let fake = Fake::new();
        let slack = uploading(&fake).await;
        let port = fake.addr.get().unwrap().port();
        let foreign = [
            "https://files.slack.com.evil.example/upload/v1/abc".to_owned(),
            "https://evil.example/upload/v1/abc".to_owned(),
            "http://files.slack.com/upload/v1/abc".to_owned(),
            "https://files.slack.com:8443/upload/v1/abc".to_owned(),
            "https://files.slack.com@evil.example/upload/v1/abc".to_owned(),
            "https://user:pass@files.slack.com/upload/v1/abc".to_owned(),
            format!("http://localhost:{port}/upload/v1/abc"),
            format!("http://127.0.0.1:{}/upload/v1/abc", port.wrapping_add(1)),
            "file:///etc/passwd".to_owned(),
            "not a url".to_owned(),
            String::new(),
        ];
        for url in &foreign {
            fake.reply(UPLOAD_URL, json!({ "ok": true, "upload_url": url, "file_id": "F0UPLOAD1" }));
            let error = slack.send_file(&token(), "D1", notes(None)).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("Slack gave an upload address that is not on its file host".into()), "{url}");
        }
        fake.reply(UPLOAD_URL, json!({ "ok": true, "file_id": "F0UPLOAD1" }));
        assert!(matches!(slack.send_file(&token(), "D1", notes(None)).await, Err(ChannelError::Transient(_))));
        assert!(fake.uploads.lock().unwrap().is_empty() && fake.calls(COMPLETE).is_empty());
        // Slack's own, as it really is.
        assert!(file_url("https://files.slack.com/upload/v1/CwABAAAAXAoAAVnX", None).is_some());
    }

    #[tokio::test]
    async fn a_file_id_that_is_not_one_is_not_completed() {
        let fake = Fake::new();
        let slack = uploading(&fake).await;
        let url = format!("http://{}{UPLOAD_PATH}", fake.addr.get().unwrap());
        for id in [json!("F1\",\"x\":\""), json!(""), json!(7), Value::Null] {
            fake.reply(UPLOAD_URL, json!({ "ok": true, "upload_url": url, "file_id": id }));
            assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Err(unexpected(UPLOAD_URL)), "{id}");
        }
        assert!(fake.uploads.lock().unwrap().is_empty() && fake.calls(COMPLETE).is_empty());
    }

    #[tokio::test]
    async fn an_app_without_files_write_is_told_which_scope_to_add() {
        let fake = Fake::new();
        let slack = uploading(&fake).await;
        let needed = ChannelError::Transient(
            "Slack needs the files:write scope to send files: add it under OAuth & Permissions and reinstall the app".into(),
        );
        fake.fail(UPLOAD_URL, "missing_scope");
        assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Err(needed.clone()));
        assert!(fake.uploads.lock().unwrap().is_empty());
        let url = format!("http://{}{UPLOAD_PATH}", fake.addr.get().unwrap());
        fake.reply(UPLOAD_URL, json!({ "ok": true, "upload_url": url, "file_id": "F0UPLOAD1" }));
        fake.fail(COMPLETE, "missing_scope");
        assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Err(needed));
    }

    #[tokio::test]
    async fn a_refused_or_slowed_upload_is_mapped_and_names_no_secret() {
        let fake = Fake::new();
        let mut slack = uploading(&fake).await;
        let canned = |status, retry_after| Some(Canned { status, retry_after, body: Value::Null });
        // The upload itself: its address is in no error, whatever the host answered.
        *fake.upload.lock().unwrap() = canned(500, None);
        let error = slack.send_file(&token(), "D1", notes(None)).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Slack file upload failed (HTTP 500)".into()));
        *fake.upload.lock().unwrap() = canned(302, None);
        assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Err(ChannelError::Transient("Slack file upload failed (HTTP 302)".into())));
        *fake.upload.lock().unwrap() = canned(429, Some("11"));
        assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Err(ChannelError::RateLimited { retry_after: Duration::from_secs(11) }));
        assert!(fake.calls(COMPLETE).is_empty(), "a file that was not uploaded was shared");
        *fake.upload.lock().unwrap() = None;
        // The two Web API calls around it.
        fake.fail(COMPLETE, "channel_not_found");
        assert_eq!(
            slack.send_file(&token(), "D1", notes(None)).await,
            Err(ChannelError::Transient("Slack files.completeUploadExternal failed: channel_not_found".into()))
        );
        fake.reply_with(COMPLETE, 429, Some("4"), json!({ "ok": false, "error": "ratelimited" }));
        assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Err(ChannelError::RateLimited { retry_after: Duration::from_secs(4) }));
        fake.reply_with(UPLOAD_URL, 429, Some("86400"), json!({ "ok": false, "error": "ratelimited" }));
        assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Err(ChannelError::RateLimited { retry_after: MAX_RETRY_AFTER }));
        fake.fail(UPLOAD_URL, "invalid_auth");
        assert_eq!(slack.send_file(&token(), "D1", notes(None)).await, Err(ChannelError::Unauthorized));
        fake.fail(UPLOAD_URL, &format!("no {BOT}"));
        assert_no_secret(&slack.send_file(&token(), "D1", notes(None)).await.unwrap_err());
        // An address nothing listens at.
        let closed = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap();
        slack.files_at = Some(format!("http://{closed}"));
        fake.reply(UPLOAD_URL, json!({ "ok": true, "upload_url": format!("http://{closed}{UPLOAD_PATH}"), "file_id": "F0UPLOAD1" }));
        let error = slack.send_file(&token(), "D1", notes(None)).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Slack file upload request failed".into()));
        assert_no_secret(&Slack::with_base("http://127.0.0.1:1").send_file(&token(), "D1", notes(None)).await.unwrap_err());
    }
}
