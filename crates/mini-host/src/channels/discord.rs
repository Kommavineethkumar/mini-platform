//! Discord bot, direct messages only: REST v10 over `reqwest` (`/users/@me`, `/gateway/bot`,
//! `/channels/{id}/messages`, `/channels/{id}/typing`, a message's `reactions`, one message for its files) and
//! the Gateway v10 WebSocket (JSON) over `tokio-tungstenite` for what arrives.
//!
//! The token goes in the `Authorization` header and in the gateway's Identify and Resume payloads, never in
//! a URL. Every error built here drops the request URL and redacts the token from anything the server said.
//! A file is downloaded from Discord's CDN at a signed address, which is a key to the file: it is asked for
//! afresh for each download, sent without the token, and kept out of every error.
//!
//! # The socket and `poll`
//!
//! Discord pushes messages down a WebSocket that must be answered with heartbeats on Discord's clock, and
//! the bridge does not poll on any clock: between two polls it may be handling a batch, or waiting out a
//! backoff. So the socket is not driven inside `poll`. A task the adapter owns holds it: the task
//! heartbeats, reconnects and resumes, and puts each message in a buffer; `poll` only takes from that
//! buffer, in one step with no await, so a dropped poll loses nothing. The first `poll` of a session starts
//! the task, a `poll` after the task has failed starts it again (resuming), `session_ended` aborts it, which
//! drops the socket without waiting, and a `poll` with another token aborts it and starts from nothing.
//!
//! The socket is dropped, not closed with 1000: Discord then keeps the gateway session for a while, which is
//! what lets Mini resume after a restart. Until Discord times the session out the bot still shows as online.
//!
//! # The cursor, and what is lost
//!
//! The cursor is the gateway session id, the sequence number of the last event handed to the bridge, and
//! the URL to resume at. After a restart the adapter resumes from it and Discord replays what was sent
//! since, with nothing repeated. That works only while Discord still holds the session, which is a matter
//! of minutes. After that Discord answers Invalid Session, the adapter identifies afresh, and every direct
//! message sent while Mini was not running is gone: Discord does not queue them for a bot that is offline,
//! and this adapter does not read channel history to find them.
use super::adapter::{
    is_media_type, Attachment, AttachmentKind, Batch, BoxFut, ChannelAdapter, ChannelError, FileOut, Identity, Inbound, Sender, MAX_RETRY_AFTER,
    RECEIVED_EMOJI,
};
use super::lock;
use futures_util::{SinkExt, StreamExt};
use reqwest::header::{HeaderValue, AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE, RETRY_AFTER};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::VecDeque,
    sync::{Arc, Mutex},
    time::Duration,
};
use time::{format_description::well_known::Rfc3339, OffsetDateTime};
use tokio::sync::Notify;
use tokio_tungstenite::tungstenite::Message;
use zeroize::Zeroizing;

const BASE: &str = "https://discord.com/api/v10";
/// Discord asks for this shape, `DiscordBot ($url, $versionNumber)`, and may refuse requests without it.
const USER_AGENT: &str = "DiscordBot (https://github.com/Kommavineethkumar/mini-platform, 0.1)";
const REQUEST_TIMEOUT: Duration = Duration::from_secs(40);
/// How long `poll` waits for a message before returning an empty batch. The bridge allows 30 seconds.
const POLL_WAIT: Duration = Duration::from_secs(25);
/// How long the gateway has to accept the connection, and then to say Hello.
const HANDSHAKE: Duration = Duration::from_secs(20);
/// Used when a 429 carries no `retry_after` and no `Retry-After`.
const DEFAULT_RETRY: Duration = Duration::from_secs(5);
const MAX_MESSAGE_CHARS: usize = 200;
/// The longest `content` Discord takes, which a file's caption is.
const MAX_CAPTION_CHARS: usize = 2000;
/// The longest file name sent with an upload; a longer one keeps its start and its ending.
const MAX_FILE_NAME_CHARS: usize = 200;
/// `DIRECT_MESSAGES`, the only intent asked for. It is not privileged, and Discord sends the text of a
/// direct message to the bot without the privileged `MESSAGE_CONTENT` intent.
const INTENTS: u64 = 1 << 12;
/// Messages held for the next `poll`. One more than this is dropped, and Discord's replay on a resume from
/// the saved cursor is the only way back to it; the bridge polls again within milliseconds, so this is
/// reached only by a flood while the bridge is backing off.
const MAX_BUFFERED: usize = 1000;
/// The first millisecond of 2015, which a snowflake's timestamp counts from.
const DISCORD_EPOCH_MS: i64 = 1_420_070_400_000;
/// The channel type of a direct message between two users.
const CHANNEL_DM: i64 = 1;
/// The hosts Discord serves attachments from. A file is downloaded from nowhere else.
const FILE_HOSTS: &[&str] = &["cdn.discordapp.com", "media.discordapp.net"];

/// The waits, so tests can shorten them.
#[derive(Clone, Copy)]
struct Timing {
    poll_wait: Duration,
    handshake: Duration,
}

pub struct Discord {
    rest: Rest,
    /// Accept a gateway at any address, over `ws` too (tests). Otherwise `wss` only, and a URL read back
    /// from the cursor must be Discord's.
    any_gateway: bool,
    timing: Timing,
    /// One more origin (`http://127.0.0.1:<port>`) a file may be downloaded from (tests). Otherwise only
    /// [`FILE_HOSTS`], over `https`.
    files_at: Option<String>,
    /// The gateway connection of the session in progress, and the token it signed in with.
    gateway: Mutex<Option<Gateway>>,
}

impl Default for Discord {
    fn default() -> Self {
        Self::new()
    }
}

impl Discord {
    pub fn new() -> Self {
        Self::build(BASE, false)
    }

    /// Point the adapter at another server, whose gateway may be anywhere.
    #[cfg(test)]
    fn with_base(base: &str) -> Self {
        Self::build(base, true)
    }

    fn build(base: &str, any_gateway: bool) -> Self {
        let http = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(REQUEST_TIMEOUT)
            .user_agent(USER_AGENT)
            .build()
            .ok();
        Self {
            rest: Rest { http, base: base.trim_end_matches('/').to_owned() },
            any_gateway,
            timing: Timing { poll_wait: POLL_WAIT, handshake: HANDSHAKE },
            files_at: None,
            gateway: Mutex::new(None),
        }
    }

    /// The buffer of the gateway connection signed in with `token`, starting the connection if there is
    /// none, if the one there signed in with another token, or if its task has given up.
    fn gateway(&self, token: &str, cursor: Option<&str>) -> Arc<Shared> {
        let mut slot = lock(&self.gateway);
        // Dropping a connection that belongs to another token aborts it: nothing of it is reused.
        let shared = match slot.take().filter(|gateway| gateway.token.as_str() == token) {
            Some(gateway) => {
                let shared = gateway.shared.clone();
                let mut inner = lock(&shared.inner);
                if !inner.ended {
                    drop(inner);
                    *slot = Some(gateway);
                    return shared;
                }
                // The task stopped on an error `poll` has reported. Start again with what it left: the
                // messages not yet taken, and the session to resume.
                inner.ended = false;
                inner.error = None;
                drop(inner);
                shared
            }
            None => Arc::new(Shared {
                inner: Mutex::new(Inner { session: Session::from_cursor(cursor, self.any_gateway), ..Inner::default() }),
                wake: Notify::new(),
            }),
        };
        let link = Link {
            rest: self.rest.clone(),
            token: Zeroizing::new(token.to_owned()),
            shared: shared.clone(),
            timing: self.timing,
            any_gateway: self.any_gateway,
        };
        *slot = Some(Gateway { token: Zeroizing::new(token.to_owned()), shared: shared.clone(), task: tokio::spawn(link.run()) });
        shared
    }
}

impl ChannelAdapter for Discord {
    fn id(&self) -> &'static str {
        "discord"
    }

    fn name(&self) -> &'static str {
        "Discord"
    }

    /// Discord's limit is 2000 characters and the engine counts UTF-16 code units. A text of 2000 UTF-16
    /// units is never more than 2000 code points, so the same number is within the limit whichever of the
    /// two Discord counts.
    fn max_text(&self) -> usize {
        2000
    }

    fn setup_help(&self) -> &'static str {
        "Open the Discord Developer Portal (discord.com/developers/applications) and choose New Application.\n\
         Open the Bot page of the application, choose Reset Token, and copy the token.\n\
         Paste the token here. No privileged intents are needed.\n\
         Open the Installation page and make sure User Install is selected, with the Discord Provided Link.\n\
         Open that install link in a browser and choose Add to my apps.\n\
         In Discord, open a direct message with the bot and write to it."
    }

    fn account_label(&self) -> String {
        "Discord user ID".to_owned()
    }

    fn identify<'a>(&'a self, token: &'a str) -> BoxFut<'a, Identity> {
        Box::pin(async move {
            let me: Me = decode(self.rest.call(token, "users/@me", reqwest::Method::GET, &["users", "@me"], None).await?, "users/@me")?;
            Ok(Identity { handle: me.username })
        })
    }

    /// Takes what the gateway task has buffered, waiting up to [`POLL_WAIT`] when there is nothing.
    ///
    /// The cursor returned with messages is the one as of the last of them, so a restart resumes after what
    /// the bridge has dealt with and not after what was only buffered.
    fn poll<'a>(&'a self, token: &'a str, cursor: Option<&'a str>) -> BoxFut<'a, Batch> {
        Box::pin(async move {
            let shared = self.gateway(token, cursor);
            let wait = tokio::time::sleep(self.timing.poll_wait);
            tokio::pin!(wait);
            loop {
                // The one step that takes from the buffer: it has no await, and it returns.
                if let Some(result) = shared.take() {
                    return result;
                }
                tokio::select! {
                    () = shared.wake.notified() => {}
                    () = &mut wait => {
                        let current = lock(&shared.inner).session.as_ref().and_then(Session::cursor);
                        return Ok(Batch { messages: Vec::new(), cursor: current.filter(|c| Some(c.as_str()) != cursor) });
                    }
                }
            }
        })
    }

    /// Plain text, and `allowed_mentions.parse` empty: nothing in a reply can ping a user, a role or everyone.
    fn send<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let body = json!({ "content": text, "allowed_mentions": { "parse": [] } });
            self.rest.call(token, "send", reqwest::Method::POST, &["channels", channel(chat_id)?, "messages"], Some(body)).await.map(drop)
        })
    }

    fn edits(&self) -> bool {
        true
    }

    /// The id is the message's snowflake. One that is not all digits is not kept, so it never reaches a URL.
    fn send_returning_id<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, Option<String>> {
        Box::pin(async move {
            let body = json!({ "content": text, "allowed_mentions": { "parse": [] } });
            let sent = self.rest.call(token, "send", reqwest::Method::POST, &["channels", channel(chat_id)?, "messages"], Some(body)).await?;
            Ok(sent.get("id").and_then(Value::as_str).filter(|id| channel(id).is_ok()).map(str::to_owned))
        })
    }

    /// Plain text that can mention nobody, as `send` is.
    fn edit<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let path = ["channels", channel(chat_id)?, "messages", channel(message_id)?];
            let body = json!({ "content": text, "allowed_mentions": { "parse": [] } });
            self.rest.call(token, "edit", reqwest::Method::PATCH, &path, Some(body)).await.map(drop)
        })
    }

    fn delete<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let path = ["channels", channel(chat_id)?, "messages", channel(message_id)?];
            self.rest.request(token, "delete", reqwest::Method::DELETE, &path, Sent::Nothing).await.map(drop)
        })
    }

    fn sends_files(&self) -> bool {
        true
    }

    /// One message with the file attached and the caption, if any, as its text. Discord refuses a file
    /// larger than the channel allows with HTTP 413.
    fn send_file<'a>(&'a self, token: &'a str, chat_id: &'a str, file: FileOut<'a>) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let path = ["channels", channel(chat_id)?, "messages"];
            let (boundary, body) = upload_form(&file);
            self.rest.request(token, "file upload", reqwest::Method::POST, &path, Sent::Form { boundary, body }).await.map(drop)
        })
    }

    fn typing<'a>(&'a self, token: &'a str, chat_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            self.rest.call(token, "typing", reqwest::Method::POST, &["channels", channel(chat_id)?, "typing"], None).await.map(drop)
        })
    }

    /// The bot's own reaction on the message. `Rest::call` percent-encodes the emoji, as Discord requires;
    /// in a DM no permission is needed, and adding it again changes nothing.
    fn received<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let path = ["channels", channel(chat_id)?, "messages", channel(message_id)?, "reactions", RECEIVED_EMOJI, "@me"];
            self.rest.call(token, "reaction", reqwest::Method::PUT, &path, None).await.map(drop)
        })
    }

    /// Reads the message again, in the chat its id names, for a fresh signed address of the file, then
    /// downloads it from Discord's CDN. A message that is not in that chat is not downloaded from.
    /// The size is checked against `max_bytes` three times: as it came with the message, as Discord declares
    /// it now, and as the bytes arrive.
    fn fetch<'a>(&'a self, token: &'a str, attachment: &'a Attachment, max_bytes: u64) -> BoxFut<'a, Vec<u8>> {
        Box::pin(async move {
            if attachment.size.is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            // `<channel>:<message>:<attachment>`, as `inbound` wrote it.
            let not_an_id = || ChannelError::Transient("not a Discord file id".into());
            let mut ids = attachment.id.split(':').map(|id| channel(id).map_err(|_| not_an_id()));
            let (Some(channel_id), Some(message_id), Some(file_id), None) = (ids.next(), ids.next(), ids.next(), ids.next()) else {
                return Err(not_an_id());
            };
            let (channel_id, message_id, file_id) = (channel_id?, message_id?, file_id?);
            let path = ["channels", channel_id, "messages", message_id];
            let stored: Stored = decode(self.rest.call(token, "file lookup", reqwest::Method::GET, &path, None).await?, "file lookup")?;
            // The message asked for is the one in the chat the id names, and what came back must say so.
            if stored.channel_id.as_deref() != Some(channel_id) {
                return Err(ChannelError::Transient("the Discord file is not in that chat".into()));
            }
            let file = stored
                .attachments
                .into_iter()
                .find(|file| file.id == file_id)
                .ok_or_else(|| ChannelError::Transient("the Discord message has no such file".into()))?;
            if file.size.is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            let url = file
                .url
                .and_then(|url| file_url(&url, self.files_at.as_deref()))
                .ok_or_else(|| ChannelError::Transient("Discord gave an unusable address for the file".into()))?;
            self.rest.download(url, max_bytes).await
        })
    }

    /// Aborts the gateway task, which drops the socket. Nothing here waits.
    fn session_ended(&self) {
        drop(lock(&self.gateway).take());
    }
}

/// A channel id is a snowflake: digits. Anything else is not sent, so it cannot reshape the request URL.
fn channel(chat_id: &str) -> Result<&str, ChannelError> {
    if !chat_id.is_empty() && chat_id.bytes().all(|b| b.is_ascii_digit()) {
        Ok(chat_id)
    } else {
        Err(ChannelError::Transient("not a Discord channel id".into()))
    }
}

fn too_large(max_bytes: u64) -> ChannelError {
    ChannelError::Transient(format!("the Discord file is larger than {max_bytes} bytes"))
}

/// The address to download a file from, if `url` is one Discord serves files at: `https`, a host in
/// [`FILE_HOSTS`], the default port, and no user or password. `also` is one more origin allowed (tests).
fn file_url(url: &str, also: Option<&str>) -> Option<reqwest::Url> {
    let url = reqwest::Url::parse(url).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let discords = url.scheme() == "https" && url.port().is_none() && url.host_str().is_some_and(|host| FILE_HOSTS.contains(&host));
    (discords || also.is_some_and(|origin| url.origin().ascii_serialization() == origin)).then_some(url)
}

fn redact(text: &str, token: &str) -> String {
    if token.is_empty() {
        return text.to_owned();
    }
    text.replace(token, "[token]")
}

fn decode<T: serde::de::DeserializeOwned>(result: Value, what: &str) -> Result<T, ChannelError> {
    serde_json::from_value(result).map_err(|_| ChannelError::Transient(format!("Discord {what} returned an unexpected result")))
}

/// How long a 429 asks for: seconds, perhaps with a fraction. At most [`MAX_RETRY_AFTER`].
fn retry_after(seconds: Option<f64>) -> Duration {
    seconds
        .filter(|seconds| seconds.is_finite() && *seconds >= 0.0)
        .map_or(DEFAULT_RETRY, |seconds| Duration::try_from_secs_f64(seconds).unwrap_or(MAX_RETRY_AFTER))
        .min(MAX_RETRY_AFTER)
}

/// What a REST call carries.
enum Sent {
    Nothing,
    Json(Value),
    /// A `multipart/form-data` body and the boundary between its parts.
    Form { boundary: String, body: Vec<u8> },
}

/// The `multipart/form-data` body that sends `file` as a message, and its boundary: `payload_json` with the
/// caption and no mentions, then the file as `files[0]`.
///
/// The name, the type and the caption came out of a run. The caption travels as JSON, where a line break is
/// two plain characters; the name goes through [`file_name`]; a type that is not a bare `type/subtype`
/// becomes `application/octet-stream`. So none of them can end its line and start a header or a part.
fn upload_form(file: &FileOut<'_>) -> (String, Vec<u8>) {
    let random: [u8; 16] = rand::random();
    let boundary = random.iter().fold(String::from("mini-"), |mut boundary, byte| {
        boundary.push_str(&format!("{byte:02x}"));
        boundary
    });
    let mut message = json!({ "allowed_mentions": { "parse": [] } });
    if let Some(caption) = file.caption.filter(|caption| !caption.is_empty()) {
        message["content"] = json!(caption.chars().take(MAX_CAPTION_CHARS).collect::<String>());
    }
    let name = file_name(file.name);
    let mime = if is_media_type(file.mime) { file.mime } else { "application/octet-stream" };
    let mut body = Vec::with_capacity(file.bytes.len() + 1024);
    body.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"payload_json\"\r\nContent-Type: application/json\r\n\r\n{message}\r\n").as_bytes(),
    );
    body.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"files[0]\"; filename=\"{name}\"\r\nContent-Type: {mime}\r\n\r\n").as_bytes(),
    );
    body.extend_from_slice(file.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (boundary, body)
}

/// A file name as it goes into a part's header: every control character, quote, backslash, path separator and
/// character that reorders or breaks the line becomes `_`, so the name cannot end its quoted string or its
/// line, name a folder, or show an ending it does not have. At most [`MAX_FILE_NAME_CHARS`], and `file`
/// when nothing is left.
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

/// Discord's REST API, with the token in the `Authorization` header.
#[derive(Clone)]
struct Rest {
    /// `None` only if the HTTP client could not be built; every call then fails as `Transient`.
    http: Option<reqwest::Client>,
    base: String,
}

impl Rest {
    /// Call one endpoint and return its JSON, `Null` when it answers with no body. `what` names the call
    /// in errors.
    async fn call(&self, token: &str, what: &str, method: reqwest::Method, path: &[&str], body: Option<Value>) -> Result<Value, ChannelError> {
        self.request(token, what, method, path, body.map_or(Sent::Nothing, Sent::Json)).await
    }

    /// As [`call`](Self::call), with any body.
    async fn request(&self, token: &str, what: &str, method: reqwest::Method, path: &[&str], body: Sent) -> Result<Value, ChannelError> {
        let http = self.http.as_ref().ok_or_else(|| ChannelError::Transient("HTTP client unavailable".into()))?;
        let mut url = reqwest::Url::parse(&self.base).map_err(|_| ChannelError::Transient("bad Discord base URL".into()))?;
        url.path_segments_mut().map_err(|()| ChannelError::Transient("bad Discord base URL".into()))?.pop_if_empty().extend(path);
        // A token that cannot be a header value cannot be one Discord issued.
        let mut authorization = HeaderValue::from_str(&format!("Bot {token}")).map_err(|_| ChannelError::Unauthorized)?;
        authorization.set_sensitive(true);
        let failed = |error: reqwest::Error| {
            ChannelError::Transient(redact(&format!("Discord {what} request failed: {}", error.without_url()), token))
        };
        let request = http.request(method, url).header(AUTHORIZATION, authorization);
        let request = match body {
            Sent::Json(body) => request.json(&body),
            Sent::Form { boundary, body } => request.header(CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}")).body(body),
            // Discord refuses a POST that does not say how long its body is, even when it has none.
            Sent::Nothing => request.header(CONTENT_LENGTH, HeaderValue::from_static("0")),
        };
        let response = request.send().await.map_err(failed)?;
        let status = response.status();
        let header = response.headers().get(RETRY_AFTER).and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<f64>().ok());
        let bytes = response.bytes().await.map_err(failed)?;
        if status.is_success() {
            return Ok(serde_json::from_slice(&bytes).unwrap_or(Value::Null));
        }
        let failure: Failure = serde_json::from_slice(&bytes).unwrap_or_default();
        Err(match status.as_u16() {
            401 => ChannelError::Unauthorized,
            429 => ChannelError::RateLimited { retry_after: retry_after(failure.retry_after.or(header)) },
            code => {
                let message: String = failure.message.unwrap_or_default().chars().take(MAX_MESSAGE_CHARS).collect();
                let detail = if message.is_empty() { "unexpected response" } else { message.as_str() };
                ChannelError::Transient(redact(&format!("Discord {what} failed (HTTP {code}): {detail}"), token))
            }
        })
    }

    /// Download `url`, which [`file_url`] has passed, refusing a body longer than `max_bytes`: on its
    /// declared length before any of it is read, and again as it is read.
    ///
    /// The address is signed and the signature is what lets it be read, so the bot token is not sent, a
    /// redirect is not followed, and every error here is made without the address and without anything
    /// the server answered.
    async fn download(&self, url: reqwest::Url, max_bytes: u64) -> Result<Vec<u8>, ChannelError> {
        let http = self.http.as_ref().ok_or_else(|| ChannelError::Transient("HTTP client unavailable".into()))?;
        let failed = |error: reqwest::Error| ChannelError::Transient(format!("Discord file download failed: {}", error.without_url()));
        let mut response = http.get(url).send().await.map_err(failed)?;
        let status = response.status();
        if !status.is_success() {
            return Err(ChannelError::Transient(format!("Discord file download failed (HTTP {})", status.as_u16())));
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
        Ok(bytes)
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Failure {
    message: Option<String>,
    retry_after: Option<f64>,
}

#[derive(Deserialize)]
struct GatewayBot {
    url: String,
}

#[derive(Deserialize)]
struct Me {
    username: String,
}

/// A gateway connection and the token it signed in with. Dropping it aborts the task, and with the task
/// goes the socket.
struct Gateway {
    token: Zeroizing<String>,
    shared: Arc<Shared>,
    task: tokio::task::JoinHandle<()>,
}

impl Drop for Gateway {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// What the gateway task and `poll` share.
struct Shared {
    inner: Mutex<Inner>,
    /// The task has put something in `inner` for `poll`: a message or an error.
    wake: Notify,
}

#[derive(Default)]
struct Inner {
    /// Each message with the cursor as of that message.
    queue: VecDeque<(Inbound, Option<String>)>,
    /// The gateway session to resume, once Discord has given one.
    session: Option<Session>,
    /// The bot's own user id, from Ready.
    me: Option<String>,
    /// Why the task stopped, until `poll` reports it.
    error: Option<ChannelError>,
    /// The task has stopped; the next `poll` starts another.
    ended: bool,
}

impl Shared {
    /// Everything buffered, or else the error the task stopped on, or else nothing yet.
    fn take(&self) -> Option<Result<Batch, ChannelError>> {
        let mut inner = lock(&self.inner);
        if let Some((_, cursor)) = inner.queue.back() {
            let cursor = cursor.clone();
            let messages = inner.queue.drain(..).map(|(message, _)| message).collect();
            return Some(Ok(Batch { messages, cursor }));
        }
        inner.error.take().map(Err)
    }
}

/// A gateway session that can be resumed. As JSON it is the cursor.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
struct Session {
    /// The sequence number of the last event received.
    seq: u64,
    #[serde(rename = "session")]
    id: String,
    /// `resume_gateway_url`. Without it the session is resumed at the URL `/gateway/bot` gives.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    url: Option<String>,
}

impl Session {
    /// The session a cursor names. Its URL is kept only if it is Discord's: the cursor comes from disk, and
    /// the token is sent to whatever answers there.
    fn from_cursor(cursor: Option<&str>, any_gateway: bool) -> Option<Session> {
        let mut session: Session = serde_json::from_str(cursor?).ok()?;
        if session.id.is_empty() {
            return None;
        }
        session.url = session.url.filter(|url| any_gateway || is_discords(url));
        Some(session)
    }

    fn cursor(&self) -> Option<String> {
        serde_json::to_string(self).ok()
    }
}

/// The URL to open a socket at: `base` with the protocol version and the encoding.
fn socket_url(base: &str, any_gateway: bool) -> Result<reqwest::Url, ChannelError> {
    // The URL is not quoted: it is not ours, and need not be a URL at all.
    let unusable = || ChannelError::Transient("Discord gave an unusable gateway URL".into());
    let mut url = reqwest::Url::parse(base).map_err(|_| unusable())?;
    if !(url.scheme() == "wss" || (any_gateway && url.scheme() == "ws")) {
        return Err(unusable());
    }
    url.set_query(Some("v=10&encoding=json"));
    Ok(url)
}

/// Whether `url` is a gateway of Discord's: `wss` at `discord.gg` or a host under it.
fn is_discords(url: &str) -> bool {
    reqwest::Url::parse(url).is_ok_and(|url| {
        let host = url.host_str().unwrap_or_default();
        url.scheme() == "wss" && url.username().is_empty() && url.password().is_none() && (host == "discord.gg" || host.ends_with(".discord.gg"))
    })
}

type Socket = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// One gateway payload, as Discord sends it.
#[derive(Deserialize)]
struct Payload {
    op: u64,
    #[serde(default)]
    d: Value,
    s: Option<u64>,
    t: Option<String>,
}

#[derive(Deserialize)]
struct Ready {
    session_id: String,
    resume_gateway_url: Option<String>,
    user: ReadyUser,
}

#[derive(Deserialize)]
struct ReadyUser {
    id: String,
}

/// How a connection that was lost ends: one that was in session is resumed at once, one that never got
/// that far is an error, so the bridge waits before the next.
fn lost(in_session: bool, why: &str) -> Result<(), ChannelError> {
    if in_session {
        Ok(())
    } else {
        Err(ChannelError::Transient(why.to_owned()))
    }
}

/// What the gateway task works with.
struct Link {
    rest: Rest,
    token: Zeroizing<String>,
    shared: Arc<Shared>,
    timing: Timing,
    any_gateway: bool,
}

impl Link {
    /// Hold a connection until one fails in a way that should wait, then leave the reason for `poll`: the
    /// bridge backs off, and its next `poll` starts the task again.
    async fn run(self) {
        let error = loop {
            // `Ok` is a connection that was in session and then dropped: resume at once.
            if let Err(error) = self.connection().await {
                break error;
            }
        };
        let mut inner = lock(&self.shared.inner);
        inner.error = Some(error);
        inner.ended = true;
        drop(inner);
        self.shared.wake.notify_one();
    }

    /// One connection, from the handshake to its end. `Ok` when it was in session and then lost, which is
    /// resumed at once; `Err` for everything that should wait first, or stop.
    async fn connection(&self) -> Result<(), ChannelError> {
        let resume_at = lock(&self.shared.inner).session.as_ref().and_then(|session| session.url.clone());
        let mut ws = match self.connect(resume_at.as_deref()).await {
            Ok(ws) => ws,
            Err(error) => {
                // A resume URL that did not answer is not tried twice: the next attempt asks for the gateway.
                if let (Some(_), Some(session)) = (resume_at, lock(&self.shared.inner).session.as_mut()) {
                    session.url = None;
                }
                return Err(error);
            }
        };
        // Until Hello gives the interval, this is the time Hello has to come.
        let mut interval: Option<Duration> = None;
        let mut acked = true;
        let mut in_session = false;
        let beat = tokio::time::sleep(self.timing.handshake);
        tokio::pin!(beat);
        loop {
            let text = tokio::select! {
                () = &mut beat => {
                    let Some(interval) = interval else {
                        return Err(ChannelError::Transient("the Discord gateway did not say hello".into()));
                    };
                    // No ACK since the last heartbeat: the connection is dead, whatever the socket says.
                    if !acked || self.heartbeat(&mut ws).await.is_err() {
                        return lost(in_session, "the Discord gateway stopped answering");
                    }
                    acked = false;
                    beat.as_mut().reset(tokio::time::Instant::now() + interval);
                    continue;
                }
                frame = ws.next() => match frame {
                    Some(Ok(Message::Text(text))) => text,
                    Some(Ok(Message::Close(frame))) => return self.closed(frame.map(|frame| u16::from(frame.code)), in_session),
                    Some(Ok(_)) => continue,
                    Some(Err(_)) | None => return lost(in_session, "the Discord gateway connection dropped"),
                },
            };
            let Ok(payload) = serde_json::from_str::<Payload>(text.as_str()) else { continue };
            match payload.op {
                // Dispatch.
                0 => in_session |= self.dispatch(payload),
                // Discord asks for a heartbeat now.
                1 => {
                    if self.heartbeat(&mut ws).await.is_err() {
                        return lost(in_session, "the Discord gateway connection dropped");
                    }
                }
                // Reconnect: Discord is about to drop this connection. The session can be resumed.
                7 => return lost(in_session, "the Discord gateway asked for a reconnect"),
                // Invalid Session. `d` says whether it can still be resumed; if not, the next connection
                // starts one. Either way the bridge waits first, which is the pause Discord wants here.
                9 => {
                    if payload.d != Value::Bool(true) {
                        lock(&self.shared.inner).session = None;
                    }
                    return Err(ChannelError::Transient("the Discord gateway ended the session".into()));
                }
                // Hello: sign in, and start heartbeating after a random part of the interval.
                10 if interval.is_none() => {
                    let Some(millis) = payload.d.get("heartbeat_interval").and_then(Value::as_u64) else {
                        return Err(ChannelError::Transient("the Discord gateway said an unexpected hello".into()));
                    };
                    let every = Duration::from_millis(millis.max(1));
                    if self.sign_in(&mut ws).await.is_err() {
                        return lost(in_session, "the Discord gateway connection dropped");
                    }
                    beat.as_mut().reset(tokio::time::Instant::now() + every.mul_f64(rand::random::<f64>()));
                    interval = Some(every);
                }
                // Heartbeat ACK.
                11 => acked = true,
                _ => {}
            }
        }
    }

    /// Open the socket: at `resume_at` if the session has such a URL, or else where `/gateway/bot` says.
    async fn connect(&self, resume_at: Option<&str>) -> Result<Socket, ChannelError> {
        let url = match resume_at {
            Some(url) => socket_url(url, self.any_gateway)?,
            None => {
                let found = self.rest.call(&self.token, "gateway/bot", reqwest::Method::GET, &["gateway", "bot"], None).await?;
                let gateway: GatewayBot = decode(found, "gateway/bot")?;
                socket_url(&gateway.url, self.any_gateway)?
            }
        };
        // The error is tungstenite's own text, which does not quote the URL; the token is in neither.
        let failed = |why: String| ChannelError::Transient(redact(&format!("could not connect to the Discord gateway: {why}"), &self.token));
        match tokio::time::timeout(self.timing.handshake, tokio_tungstenite::connect_async(url.as_str())).await {
            Ok(Ok((ws, _))) => Ok(ws),
            Ok(Err(error)) => Err(failed(error.to_string().chars().take(MAX_MESSAGE_CHARS).collect())),
            Err(_) => Err(failed("timed out".into())),
        }
    }

    /// Resume the session there is, or Identify for a new one, asking only for direct messages.
    async fn sign_in(&self, ws: &mut Socket) -> Result<(), ()> {
        let session = lock(&self.shared.inner).session.clone();
        let payload = match session {
            Some(session) => json!({ "op": 6, "d": { "token": self.token.as_str(), "session_id": session.id, "seq": session.seq } }),
            None => json!({
                "op": 2,
                "d": {
                    "token": self.token.as_str(),
                    "intents": INTENTS,
                    "properties": { "os": std::env::consts::OS, "browser": "mini", "device": "mini" },
                },
            }),
        };
        ws.send(Message::text(payload.to_string())).await.map_err(drop)
    }

    /// A heartbeat carries the last sequence number received, or null before there is one.
    async fn heartbeat(&self, ws: &mut Socket) -> Result<(), ()> {
        let seq = lock(&self.shared.inner).session.as_ref().map(|session| session.seq);
        ws.send(Message::text(json!({ "op": 1, "d": seq }).to_string())).await.map_err(drop)
    }

    /// One event. True when it says the session has begun: Ready after an Identify, Resumed after a Resume.
    fn dispatch(&self, payload: Payload) -> bool {
        let mut inner = lock(&self.shared.inner);
        let mut began = false;
        let mut message = None;
        match payload.t.as_deref() {
            Some("READY") => {
                if let Ok(ready) = serde_json::from_value::<Ready>(payload.d) {
                    inner.me = Some(ready.user.id);
                    inner.session = Some(Session { seq: payload.s.unwrap_or(0), id: ready.session_id, url: ready.resume_gateway_url });
                    began = true;
                }
            }
            Some("RESUMED") => began = true,
            Some("MESSAGE_CREATE") => message = inbound(payload.d, inner.me.as_deref()),
            _ => {}
        }
        if let (Some(session), Some(seq)) = (inner.session.as_mut(), payload.s) {
            session.seq = seq;
        }
        let Some(message) = message else { return began };
        if inner.queue.len() >= MAX_BUFFERED {
            tracing::debug!(channel = "discord", "too many messages waiting for the bridge; one is dropped");
            return began;
        }
        let cursor = inner.session.as_ref().and_then(Session::cursor);
        inner.queue.push_back((message, cursor));
        drop(inner);
        self.shared.wake.notify_one();
        began
    }

    /// What a close frame from Discord means.
    fn closed(&self, code: Option<u16>, in_session: bool) -> Result<(), ChannelError> {
        match code {
            // Authentication failed, invalid intents, disallowed intents: the credential, or what it may do.
            Some(4004 | 4013 | 4014) => Err(ChannelError::Unauthorized),
            // Invalid sequence, session timed out: Discord says to start a new session.
            Some(code @ (4007 | 4009)) => {
                lock(&self.shared.inner).session = None;
                Err(ChannelError::Transient(format!("the Discord gateway ended the session (close code {code})")))
            }
            // Sharding and API version: Discord will not take the same connection again, so do not hurry.
            Some(code @ 4010..=4012) => Err(ChannelError::Transient(format!("the Discord gateway refused the connection (close code {code})"))),
            Some(code) => lost(in_session, &format!("the Discord gateway closed the connection (close code {code})")),
            None => lost(in_session, "the Discord gateway closed the connection"),
        }
    }
}

/// A message with text or files from a person becomes an `Inbound`, the text being the files' caption;
/// anything else is skipped: a bot's or a webhook's, the bot's own, and one with neither (a sticker).
fn inbound(message: Value, me: Option<&str>) -> Option<Inbound> {
    let message: MessageCreate = serde_json::from_value(message).ok()?;
    let author = message.author;
    if author.bot || message.webhook_id.is_some() || me == Some(author.id.as_str()) {
        return None;
    }
    if message.content.is_empty() && message.attachments.is_empty() {
        return None;
    }
    // The address Discord gives for a file is signed: whoever holds it can read the file until it expires,
    // so it is not kept. What is kept names the file: `<channel>:<message>:<attachment>`, three snowflakes.
    // Reading the message again with the bot token (`GET /channels/{channel}/messages/{message}`) gives a
    // fresh address for the attachment of that id. A file whose ids are not ids cannot be named, and its
    // message is skipped.
    let attachments = message
        .attachments
        .into_iter()
        .map(|file| {
            let id = format!("{}:{}:{}", channel(&message.channel_id).ok()?, channel(&message.id).ok()?, channel(&file.id).ok()?);
            let mime = file.content_type.filter(|mime| !mime.is_empty());
            Some(Attachment {
                kind: mime.as_deref().map_or(AttachmentKind::File, AttachmentKind::from_mime),
                name: file.filename.filter(|name| !name.is_empty()),
                mime,
                size: file.size,
                id,
            })
        })
        .collect::<Option<Vec<_>>>()?;
    Some(Inbound {
        sent_at_ms: sent_at(message.timestamp.as_deref(), &message.id),
        message_id: message.id,
        chat_id: message.channel_id,
        // No server, and a channel known to be between two people. `channel_type` is optional in Discord's
        // MESSAGE_CREATE, and a group DM names no server either: one that comes without it is not private.
        private: message.guild_id.is_none() && message.channel_type == Some(CHANNEL_DM),
        sender: Sender {
            id: author.id,
            handle: author.username.filter(|username| !username.is_empty()),
            name: author.global_name.filter(|name| !name.is_empty()),
        },
        text: message.content,
        attachments,
    })
}

/// When the message was sent: its timestamp, or else the time its id was made.
fn sent_at(timestamp: Option<&str>, id: &str) -> Option<i64> {
    timestamp
        .and_then(|timestamp| OffsetDateTime::parse(timestamp, &Rfc3339).ok())
        .and_then(|at| i64::try_from(at.unix_timestamp_nanos() / 1_000_000).ok())
        .or_else(|| i64::try_from(id.parse::<u64>().ok()? >> 22).ok()?.checked_add(DISCORD_EPOCH_MS))
}

#[derive(Deserialize)]
struct MessageCreate {
    id: String,
    channel_id: String,
    guild_id: Option<String>,
    channel_type: Option<i64>,
    author: Author,
    #[serde(default)]
    content: String,
    timestamp: Option<String>,
    webhook_id: Option<String>,
    #[serde(default)]
    attachments: Vec<File>,
}

/// An attachment as Discord describes it, less the addresses it is served from.
#[derive(Deserialize)]
struct File {
    id: String,
    filename: Option<String>,
    content_type: Option<String>,
    size: Option<u64>,
}

/// A message read back for one of its files.
#[derive(Deserialize)]
struct Stored {
    /// The channel Discord says the message is in.
    channel_id: Option<String>,
    #[serde(default)]
    attachments: Vec<StoredFile>,
}

/// An attachment of a message read back: which it is, how long, and where it can be downloaded for now.
#[derive(Deserialize)]
struct StoredFile {
    id: String,
    size: Option<u64>,
    url: Option<String>,
}

#[derive(Deserialize)]
struct Author {
    id: String,
    username: Option<String>,
    global_name: Option<String>,
    #[serde(default)]
    bot: bool,
}

#[cfg(test)]
mod tests {
    use super::super::adapter::{AttachmentKind, CredentialField};
    use super::*;
    use axum::{
        body::{Body, Bytes},
        extract::State,
        http::{HeaderMap, Method, StatusCode, Uri},
        response::{IntoResponse, Response},
        Json, Router,
    };
    use std::{
        collections::HashMap,
        sync::atomic::{AtomicBool, Ordering},
        time::Instant,
    };
    use tokio::{net::TcpListener, sync::mpsc, time::timeout};
    use tokio_tungstenite::tungstenite::{
        handshake::server::{ErrorResponse, Request as Upgrade, Response as Upgraded},
        protocol::{frame::coding::CloseCode, CloseFrame},
    };

    const TOKEN: &str = "MTIzNDU2Nzg5.Gh-secret.discord_bot_token_value";
    const OTHER: &str = "OTg3NjU0MzIx.Zz-other.discord_bot_token_value";
    const BOT_ID: &str = "4242";
    /// Longer than anything here should take; a test that waits this long has failed.
    const LONG: Duration = Duration::from_secs(10);

    /// A status, a body and perhaps a `Retry-After`.
    type Canned = (u16, Value, Option<&'static str>);
    /// The route, the `Authorization` header and the body.
    type Call = (String, Option<String>, Value);

    /// A stand-in REST API: a canned reply per `"METHOD /path"`, and a record of every call. It is the
    /// stand-in CDN too: anything under `/attachments/` is a file.
    /// A download asked for: its address, and its `Authorization` header if it had one.
    type Asked = (String, Option<String>);

    /// An upload made: its route, its `Content-Type` and its body.
    type Upload = (String, String, Vec<u8>);

    #[derive(Clone, Default)]
    struct Api {
        replies: Arc<Mutex<HashMap<String, Canned>>>,
        calls: Arc<Mutex<Vec<Call>>>,
        /// What a download answers, and every download asked for.
        download: Arc<Mutex<Download>>,
        downloads: Arc<Mutex<Vec<Asked>>>,
        /// Every call that was not JSON.
        uploads: Arc<Mutex<Vec<Upload>>>,
    }

    /// What `GET /attachments/...` answers.
    #[derive(Clone, Default)]
    enum Download {
        #[default]
        Missing,
        /// The bytes, with their length declared.
        Whole(Vec<u8>),
        /// No length declared, and no end: the same chunk for as long as anyone reads.
        Endless,
        /// A failure whose body repeats the address it was asked for, signature and all.
        Failing,
        /// A redirect to this address.
        Elsewhere(String),
    }

    impl Api {
        fn reply(&self, route: &str, status: u16, body: Value) -> &Self {
            self.replies.lock().unwrap().insert(route.to_owned(), (status, body, None));
            self
        }

        /// As `reply`, with a `Retry-After` header.
        fn reply_after(&self, route: &str, status: u16, body: Value, retry_after: &'static str) -> &Self {
            self.replies.lock().unwrap().insert(route.to_owned(), (status, body, Some(retry_after)));
            self
        }

        fn count(&self, route: &str) -> usize {
            self.calls.lock().unwrap().iter().filter(|(r, _, _)| r == route).count()
        }

        /// The body of the only call made to `route`, after checking how the token was sent.
        fn body(&self, route: &str) -> Value {
            let calls = self.calls.lock().unwrap();
            let mut found = calls.iter().filter(|(r, _, _)| r == route);
            let (_, authorization, body) = found.next().unwrap_or_else(|| panic!("no call to {route}"));
            assert_eq!(authorization.as_deref(), Some(format!("Bot {TOKEN}").as_str()));
            assert!(found.next().is_none(), "more than one call to {route}");
            body.clone()
        }

        async fn handle(State(api): State<Api>, method: Method, uri: Uri, headers: HeaderMap, body: Bytes) -> Response {
            assert!(!uri.to_string().contains(TOKEN), "the token is in a URL");
            let route = format!("{method} {}", uri.path().trim_start_matches("/api/v10"));
            let authorization = headers.get("authorization").and_then(|v| v.to_str().ok()).map(str::to_owned);
            if uri.path().starts_with("/attachments/") {
                api.downloads.lock().unwrap().push((uri.to_string(), authorization));
                let answer = api.download.lock().unwrap().clone();
                let response = Response::builder();
                let (response, body) = match answer {
                    Download::Missing => (response.status(404), Body::empty()),
                    Download::Whole(bytes) => (response.status(200), Body::from(bytes)),
                    Download::Endless => {
                        let chunk = Ok::<_, std::convert::Infallible>(Bytes::from(vec![7u8; 64 * 1024]));
                        (response.status(200), Body::from_stream(futures_util::stream::repeat(chunk)))
                    }
                    Download::Failing => (response.status(500), Body::from(format!("cannot serve {uri}"))),
                    Download::Elsewhere(to) => (response.status(302).header("location", to), Body::empty()),
                };
                return response.body(body).unwrap();
            }
            let sent = serde_json::from_slice(&body).unwrap_or(Value::Null);
            let kind = headers.get("content-type").and_then(|v| v.to_str().ok()).unwrap_or_default();
            if kind.starts_with("multipart/") {
                api.uploads.lock().unwrap().push((route.clone(), kind.to_owned(), body.to_vec()));
            }
            api.calls.lock().unwrap().push((route.clone(), authorization, sent));
            let (status, reply, retry_after) =
                api.replies.lock().unwrap().get(&route).cloned().unwrap_or((500, json!({ "message": "no canned reply" }), None));
            let mut response = (StatusCode::from_u16(status).unwrap(), Json(reply)).into_response();
            if let Some(seconds) = retry_after {
                response.headers_mut().insert("retry-after", HeaderValue::from_static(seconds));
            }
            response
        }
    }

    enum Cmd {
        Send(Value),
        Close(u16, String),
    }

    /// One connection to the stand-in gateway, seen from the server. Dropping it drops the connection.
    ///
    /// The server answers heartbeats itself (unless told to keep quiet) and keeps them out of `next`, so a
    /// heartbeat that falls anywhere does not disturb a test.
    struct Socket {
        /// The path and query the adapter connected to.
        uri: String,
        out: mpsc::UnboundedSender<Cmd>,
        seen: mpsc::UnboundedReceiver<Value>,
        /// The `d` of every heartbeat.
        beats: Arc<Mutex<Vec<Value>>>,
    }

    impl Socket {
        fn send(&self, payload: Value) {
            self.out.send(Cmd::Send(payload)).unwrap();
        }

        fn close(&self, code: u16, reason: &str) {
            self.out.send(Cmd::Close(code, reason.to_owned())).unwrap();
        }

        /// The next payload the adapter sent that is not a heartbeat.
        async fn next(&mut self) -> Value {
            timeout(LONG, self.seen.recv()).await.expect("the adapter sent nothing").expect("the adapter went away")
        }

        /// Wait for the adapter to drop or close the connection.
        async fn gone(&mut self) {
            timeout(LONG, async { while self.seen.recv().await.is_some() {} }).await.expect("the socket is still open");
        }

        /// Wait until `count` heartbeats have arrived; the `d` of the last.
        async fn beats(&self, count: usize) -> Value {
            let started = Instant::now();
            loop {
                let beats = self.beats.lock().unwrap().clone();
                if beats.len() >= count {
                    return beats.last().cloned().unwrap_or(Value::Null);
                }
                assert!(started.elapsed() < LONG, "{} of {count} heartbeats", beats.len());
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        }

        /// Wait until the adapter has dealt with everything sent so far: it answers a heartbeat request in
        /// the order it reads, so its answer comes after them.
        async fn settled(&self) {
            let before = self.beats.lock().unwrap().len();
            self.send(json!({ "op": 1, "d": null }));
            self.beats(before + 1).await;
        }

        async fn serve(stream: tokio::net::TcpStream, found: mpsc::UnboundedSender<Socket>, quiet: Arc<AtomicBool>) {
            let uri = Arc::new(Mutex::new(String::new()));
            let asked = uri.clone();
            // The error type is tungstenite's to choose.
            #[allow(clippy::result_large_err)]
            let note = move |request: &Upgrade, response: Upgraded| -> Result<Upgraded, ErrorResponse> {
                *asked.lock().unwrap() = request.uri().to_string();
                Ok(response)
            };
            let Ok(mut ws) = tokio_tungstenite::accept_hdr_async(stream, note).await else { return };
            let (out, mut cmds) = mpsc::unbounded_channel();
            let (saw, seen) = mpsc::unbounded_channel();
            let beats = Arc::new(Mutex::new(Vec::new()));
            let uri = uri.lock().unwrap().clone();
            if found.send(Socket { uri, out, seen, beats: beats.clone() }).is_err() {
                return;
            }
            loop {
                tokio::select! {
                    cmd = cmds.recv() => match cmd {
                        Some(Cmd::Send(payload)) => {
                            if ws.send(Message::text(payload.to_string())).await.is_err() {
                                break;
                            }
                        }
                        Some(Cmd::Close(code, reason)) => {
                            let _ = ws.close(Some(CloseFrame { code: CloseCode::from(code), reason: reason.into() })).await;
                        }
                        None => break,
                    },
                    frame = ws.next() => match frame {
                        Some(Ok(Message::Text(text))) => {
                            let payload: Value = serde_json::from_str(text.as_str()).unwrap();
                            if payload["op"] == 1 {
                                beats.lock().unwrap().push(payload["d"].clone());
                                if !quiet.load(Ordering::SeqCst) && ws.send(Message::text(json!({ "op": 11 }).to_string())).await.is_err() {
                                    break;
                                }
                            } else if saw.send(payload).is_err() {
                                break;
                            }
                        }
                        Some(Ok(_)) => {}
                        _ => break,
                    },
                }
            }
        }
    }

    /// The connections made to the stand-in gateway, in order.
    struct Sockets {
        found: mpsc::UnboundedReceiver<Socket>,
        /// The gateway's address, as `/gateway/bot` gives it.
        ws: String,
    }

    impl Sockets {
        async fn next(&mut self) -> Socket {
            timeout(LONG, self.found.recv()).await.expect("no gateway connection").unwrap()
        }

        /// The next connection, taken through Hello and Identify to Ready as session `sess-1`, sequence 1.
        async fn opened(&mut self) -> Socket {
            let mut socket = self.next().await;
            socket.send(hello(45_000));
            assert_eq!(socket.next().await["op"], 2);
            socket.send(ready(1, "sess-1", &self.resume()));
            socket
        }

        fn resume(&self) -> String {
            format!("{}/resume", self.ws)
        }

        /// The cursor the adapter gives after `seq` of session `sess-1`.
        fn cursor(&self, seq: u64) -> String {
            json!({ "seq": seq, "session": "sess-1", "url": self.resume() }).to_string()
        }
    }

    struct Fake {
        api: Api,
        sockets: Sockets,
        discord: Discord,
        /// Stop the gateway answering heartbeats.
        quiet: Arc<AtomicBool>,
        /// Where the stand-in API listens, which is the one place the adapter may download files from.
        origin: String,
    }

    impl Fake {
        /// A REST API and a gateway on this computer, and an adapter pointed at them whose `poll` waits 50 ms.
        async fn start() -> Fake {
            let api = Api::default();
            let (found_tx, found) = mpsc::unbounded_channel();
            let quiet = Arc::new(AtomicBool::new(false));
            let gateway = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let ws = format!("ws://{}", gateway.local_addr().unwrap());
            let silence = quiet.clone();
            tokio::spawn(async move {
                while let Ok((stream, _)) = gateway.accept().await {
                    tokio::spawn(Socket::serve(stream, found_tx.clone(), silence.clone()));
                }
            });
            api.reply("GET /gateway/bot", 200, json!({ "url": ws, "shards": 1 }));
            let app = Router::new().fallback(Api::handle).with_state(api.clone());
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let origin = format!("http://{}", listener.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            let mut discord = Discord::with_base(&format!("{origin}/api/v10"));
            discord.timing.poll_wait = Duration::from_millis(50);
            discord.files_at = Some(origin.clone());
            Fake { api, sockets: Sockets { found, ws }, discord, quiet, origin }
        }
    }

    fn hello(interval_ms: u64) -> Value {
        json!({ "op": 10, "d": { "heartbeat_interval": interval_ms } })
    }

    fn ready(seq: u64, session: &str, resume: &str) -> Value {
        json!({
            "op": 0, "t": "READY", "s": seq,
            "d": { "v": 10, "session_id": session, "resume_gateway_url": resume, "user": { "id": BOT_ID, "username": "mini", "bot": true } },
        })
    }

    /// A direct message from Ada in channel 500, with `changes` laid over it.
    fn message(seq: u64, id: &str, changes: Value) -> Value {
        let mut d = json!({
            "id": id,
            "channel_id": "500",
            "channel_type": 1,
            "author": { "id": "77", "username": "ada", "global_name": "Ada Byron" },
            "content": "hello",
            "timestamp": "2026-12-10T08:30:00.123000+00:00",
        });
        for (key, value) in changes.as_object().cloned().unwrap_or_default() {
            d[key] = value;
        }
        json!({ "op": 0, "t": "MESSAGE_CREATE", "s": seq, "d": d })
    }

    /// Poll until a batch has messages.
    async fn until(discord: &Discord, token: &str, cursor: Option<&str>) -> Batch {
        let started = Instant::now();
        loop {
            let batch = discord.poll(token, cursor).await.unwrap();
            if !batch.messages.is_empty() {
                return batch;
            }
            assert!(started.elapsed() < LONG, "no message arrived");
        }
    }

    /// Poll until a poll fails.
    async fn until_err(discord: &Discord, token: &str, cursor: Option<&str>) -> ChannelError {
        let started = Instant::now();
        loop {
            match discord.poll(token, cursor).await {
                Err(error) => return error,
                Ok(batch) => assert!(batch.messages.is_empty()),
            }
            assert!(started.elapsed() < LONG, "poll did not fail");
        }
    }

    fn ids(batch: &Batch) -> Vec<&str> {
        batch.messages.iter().map(|m| m.message_id.as_str()).collect()
    }

    #[test]
    fn adapter_constants() {
        let discord = Discord::new();
        assert_eq!(discord.id(), "discord");
        assert_eq!(discord.name(), "Discord");
        assert_eq!(discord.max_text(), 2000);
        assert_eq!(discord.credentials(), [CredentialField { key: "token", label: "Bot token", help: "" }]);
        assert_eq!(discord.account_label(), "Discord user ID");
        assert_eq!(discord.unavailable(), None);
        assert!(discord.setup_help().lines().count() > 2);
        assert!(!discord.setup_help().contains(['<', '*', '`']));
        assert_eq!(discord.rest.base, "https://discord.com/api/v10");
        assert!(!discord.any_gateway);
        assert!(POLL_WAIT <= Duration::from_secs(30) && POLL_WAIT < REQUEST_TIMEOUT);
        assert_eq!(INTENTS, 4096);
        discord.session_ended();
    }

    #[tokio::test]
    async fn identify_returns_the_bots_username() {
        let fake = Fake::start().await;
        fake.api.reply("GET /users/@me", 200, json!({ "id": BOT_ID, "username": "mini_bot", "bot": true }));
        assert_eq!(fake.discord.identify(TOKEN).await, Ok(Identity { handle: "mini_bot".into() }));
        assert_eq!(fake.api.body("GET /users/@me"), Value::Null);
        assert_eq!(fake.api.count("GET /gateway/bot"), 0, "identify opens no socket");
    }

    #[tokio::test]
    async fn identify_with_a_refused_token_is_unauthorized() {
        let fake = Fake::start().await;
        fake.api.reply("GET /users/@me", 401, json!({ "message": "401: Unauthorized", "code": 0 }));
        assert_eq!(fake.discord.identify(TOKEN).await, Err(ChannelError::Unauthorized));
        // A token that cannot be a header value cannot be right either, and is not sent.
        assert_eq!(fake.discord.identify("bad\ntoken").await, Err(ChannelError::Unauthorized));
        assert_eq!(fake.api.count("GET /users/@me"), 1);
    }

    #[tokio::test]
    async fn hello_is_answered_by_an_identify_with_only_the_direct_message_intent() {
        let Fake { mut sockets, discord, api, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let mut socket = sockets.next().await;
        assert_eq!(socket.uri, "/?v=10&encoding=json");
        assert_eq!(api.body("GET /gateway/bot"), Value::Null);
        socket.send(hello(45_000));
        let identify = socket.next().await;
        assert_eq!(identify["op"], 2);
        assert_eq!(identify["d"]["token"], TOKEN);
        assert_eq!(identify["d"]["intents"], 1 << 12);
        let properties = identify["d"]["properties"].as_object().unwrap();
        assert!(["os", "browser", "device"].iter().all(|key| properties[*key].is_string()));
        let mut keys: Vec<&str> = identify["d"].as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["intents", "properties", "token"]);
    }

    #[tokio::test]
    async fn a_direct_message_is_returned_once() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.opened().await;
        socket.send(message(2, "900", json!({})));
        let batch = until(&discord, TOKEN, None).await;
        assert_eq!(
            batch.messages,
            [Inbound {
                message_id: "900".into(),
                chat_id: "500".into(),
                private: true,
                sender: Sender { id: "77".into(), handle: Some("ada".into()), name: Some("Ada Byron".into()) },
                text: "hello".into(),
                sent_at_ms: Some(1_796_891_400_123),
                attachments: Vec::new(),
            }]
        );
        assert_eq!(batch.cursor, Some(sockets.cursor(2)));
        // Nothing more, and the cursor the bridge now holds is not handed back again.
        assert_eq!(discord.poll(TOKEN, batch.cursor.as_deref()).await, Ok(Batch::default()));
    }

    #[tokio::test]
    async fn only_a_message_in_a_one_to_one_dm_is_private() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.opened().await;
        socket.send(message(2, "901", json!({ "guild_id": "31337", "channel_type": 0 })));
        // A group DM has no server either, but is not a private chat.
        socket.send(message(3, "902", json!({ "channel_type": 3 })));
        // Discord may leave the channel type out (the field is optional). A group DM would look the same, so
        // a chat that is not known to be between two people is not taken for one.
        socket.send(message(4, "903", json!({ "channel_type": null, "author": { "id": "78", "username": "bob", "global_name": null } })));
        // Known to be a DM: private.
        socket.send(message(5, "904", json!({ "channel_type": 1 })));
        // A server is never private, whatever type comes with it.
        socket.send(message(6, "905", json!({ "guild_id": "31337", "channel_type": 1 })));
        socket.settled().await;
        let batch = discord.poll(TOKEN, None).await.unwrap();
        assert_eq!(ids(&batch), ["901", "902", "903", "904", "905"]);
        assert_eq!(batch.messages.iter().map(|m| m.private).collect::<Vec<_>>(), [false, false, false, true, false]);
        assert_eq!(batch.messages[2].sender, Sender { id: "78".into(), handle: Some("bob".into()), name: None });
    }

    #[tokio::test]
    async fn bots_and_the_bot_itself_are_never_returned() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.opened().await;
        socket.send(message(2, "910", json!({ "author": { "id": "88", "username": "other_bot", "bot": true } })));
        // The bot's own message, even if Discord did not mark it as a bot's.
        socket.send(message(3, "911", json!({ "author": { "id": BOT_ID, "username": "mini" } })));
        socket.send(message(4, "912", json!({ "webhook_id": "5", "author": { "id": "89", "username": "hook" } })));
        // No text: an attachment or a sticker.
        socket.send(message(5, "913", json!({ "content": "" })));
        // Not a message Mini can read at all.
        socket.send(json!({ "op": 0, "t": "MESSAGE_CREATE", "s": 6, "d": { "id": 7 } }));
        socket.send(json!({ "op": 0, "t": "TYPING_START", "s": 7, "d": {} }));
        socket.send(message(8, "914", json!({})));
        let batch = until(&discord, TOKEN, None).await;
        assert_eq!(ids(&batch), ["914"]);
        assert_eq!(batch.cursor, Some(sockets.cursor(8)));
    }

    #[tokio::test]
    async fn the_sent_time_is_the_timestamp_or_else_the_time_in_the_id() {
        assert_eq!(sent_at(Some("2026-12-10T08:30:00.123000+00:00"), "1"), Some(1_796_891_400_123));
        assert_eq!(sent_at(Some("2026-12-10T09:30:00+01:00"), "1"), Some(1_796_891_400_000));
        let id = ((1_796_891_400_123_u64 - 1_420_070_400_000) << 22 | 0x2a).to_string();
        assert_eq!(sent_at(None, &id), Some(1_796_891_400_123));
        assert_eq!(sent_at(Some("yesterday"), &id), Some(1_796_891_400_123));
        assert_eq!(sent_at(None, "not-a-snowflake"), None);
    }

    #[tokio::test]
    async fn heartbeats_are_sent_on_the_gateways_interval_with_the_last_sequence() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let mut socket = sockets.next().await;
        let started = Instant::now();
        socket.send(hello(40));
        assert_eq!(socket.next().await["op"], 2);
        // Before Ready there is no sequence to give.
        assert_eq!(socket.beats(1).await, Value::Null);
        socket.send(ready(1, "sess-1", &sockets.resume()));
        socket.send(message(7, "900", json!({})));
        socket.settled().await;
        let count = socket.beats.lock().unwrap().len();
        assert_eq!(socket.beats(count + 3).await, json!(7));
        // Three more took about three intervals: they are paced, not sent in a burst.
        assert!(started.elapsed() >= Duration::from_millis(80), "{:?}", started.elapsed());
        // Polling or not, the connection is kept alive.
        assert_eq!(ids(&discord.poll(TOKEN, None).await.unwrap()), ["900"]);
    }

    #[tokio::test]
    async fn a_heartbeat_request_is_answered_at_once() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.opened().await;
        // The interval is 45 seconds, and its first beat falls anywhere in it: ask until one answers at once.
        let before = socket.beats.lock().unwrap().len();
        socket.send(json!({ "op": 1, "d": null }));
        assert_eq!(socket.beats(before + 1).await, json!(1));
    }

    #[tokio::test]
    async fn a_missed_heartbeat_ack_reconnects_and_resumes() {
        let Fake { mut sockets, discord, quiet, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        quiet.store(true, Ordering::SeqCst);
        let mut socket = sockets.next().await;
        socket.send(hello(200));
        assert_eq!(socket.next().await["op"], 2);
        socket.send(ready(1, "sess-1", &sockets.resume()));
        socket.send(message(2, "900", json!({})));
        // No ACK comes back: the adapter gives the connection up and opens another at the resume URL.
        socket.gone().await;
        quiet.store(false, Ordering::SeqCst);
        let mut second = sockets.next().await;
        assert_eq!(second.uri, "/resume?v=10&encoding=json");
        second.send(hello(45_000));
        assert_eq!(second.next().await, json!({ "op": 6, "d": { "token": TOKEN, "session_id": "sess-1", "seq": 2 } }));
        // What was buffered before the reconnect is still there, and no error reached the bridge.
        assert_eq!(ids(&discord.poll(TOKEN, None).await.unwrap()), ["900"]);
    }

    #[tokio::test]
    async fn a_dropped_socket_resumes_with_the_session_and_the_last_sequence() {
        let Fake { mut sockets, discord, api, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.opened().await;
        socket.send(message(2, "900", json!({})));
        socket.send(json!({ "op": 0, "t": "TYPING_START", "s": 3, "d": {} }));
        socket.settled().await;
        drop(socket);
        let mut second = sockets.next().await;
        assert_eq!(second.uri, "/resume?v=10&encoding=json");
        second.send(hello(45_000));
        assert_eq!(second.next().await, json!({ "op": 6, "d": { "token": TOKEN, "session_id": "sess-1", "seq": 3 } }));
        second.send(json!({ "op": 0, "t": "RESUMED", "s": 4, "d": {} }));
        second.send(message(5, "901", json!({})));
        second.settled().await;
        let batch = discord.poll(TOKEN, None).await.unwrap();
        assert_eq!(ids(&batch), ["900", "901"]);
        assert_eq!(batch.cursor, Some(sockets.cursor(5)));
        assert_eq!(api.count("GET /gateway/bot"), 1, "a resume does not ask for the gateway again");
        // And again, asked to by Discord this time (opcode 7).
        second.send(json!({ "op": 7, "d": null }));
        let mut third = sockets.next().await;
        third.send(hello(45_000));
        assert_eq!(third.next().await["d"]["seq"], 5);
    }

    #[tokio::test]
    async fn a_restart_resumes_from_the_saved_cursor() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        let cursor = sockets.cursor(41);
        assert_eq!(discord.poll(TOKEN, Some(&cursor)).await, Ok(Batch::default()));
        let mut socket = sockets.next().await;
        assert_eq!(socket.uri, "/resume?v=10&encoding=json");
        socket.send(hello(45_000));
        assert_eq!(socket.next().await, json!({ "op": 6, "d": { "token": TOKEN, "session_id": "sess-1", "seq": 41 } }));
        // Discord replays what was sent while Mini was away.
        socket.send(message(42, "900", json!({})));
        socket.send(json!({ "op": 0, "t": "RESUMED", "s": 43, "d": {} }));
        let batch = until(&discord, TOKEN, Some(&cursor)).await;
        assert_eq!(ids(&batch), ["900"]);
        assert_eq!(batch.cursor, Some(sockets.cursor(42)));
        socket.settled().await;
        assert_eq!(discord.poll(TOKEN, batch.cursor.as_deref()).await.unwrap().cursor, Some(sockets.cursor(43)));
    }

    #[tokio::test]
    async fn an_invalid_session_is_followed_by_a_fresh_identify() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        let cursor = sockets.cursor(41);
        assert_eq!(discord.poll(TOKEN, Some(&cursor)).await, Ok(Batch::default()));
        let mut socket = sockets.next().await;
        socket.send(hello(45_000));
        assert_eq!(socket.next().await["op"], 6);
        // Resumable: the same session is tried again, after the bridge's backoff.
        socket.send(json!({ "op": 9, "d": true }));
        assert!(matches!(until_err(&discord, TOKEN, Some(&cursor)).await, ChannelError::Transient(_)));
        socket.gone().await;
        assert_eq!(discord.poll(TOKEN, Some(&cursor)).await, Ok(Batch::default()));
        let mut second = sockets.next().await;
        second.send(hello(45_000));
        assert_eq!(second.next().await["d"]["session_id"], "sess-1");
        // Not resumable: the session is forgotten, and the next connection starts one.
        second.send(json!({ "op": 9, "d": false }));
        assert!(matches!(until_err(&discord, TOKEN, Some(&cursor)).await, ChannelError::Transient(_)));
        assert_eq!(discord.poll(TOKEN, Some(&cursor)).await, Ok(Batch::default()));
        let mut third = sockets.next().await;
        assert_eq!(third.uri, "/?v=10&encoding=json");
        third.send(hello(45_000));
        let identify = third.next().await;
        assert_eq!((&identify["op"], &identify["d"]["token"]), (&json!(2), &json!(TOKEN)));
    }

    #[tokio::test]
    async fn a_close_that_refuses_the_token_or_the_intents_is_unauthorized() {
        for code in [4004, 4013, 4014] {
            let Fake { mut sockets, discord, .. } = Fake::start().await;
            assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
            let mut socket = sockets.next().await;
            socket.send(hello(45_000));
            assert_eq!(socket.next().await["op"], 2);
            socket.close(code, "Authentication failed.");
            assert_eq!(until_err(&discord, TOKEN, None).await, ChannelError::Unauthorized, "close {code}");
        }
    }

    #[tokio::test]
    async fn any_other_close_is_transient() {
        // 4000 before the session began; 4009 ends the session, so the next connection identifies.
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let mut socket = sockets.next().await;
        socket.send(hello(45_000));
        assert_eq!(socket.next().await["op"], 2);
        socket.close(4000, "Unknown error.");
        assert!(matches!(until_err(&discord, TOKEN, None).await, ChannelError::Transient(_)));
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.opened().await;
        socket.settled().await;
        socket.close(4009, "Session timed out.");
        assert!(matches!(until_err(&discord, TOKEN, None).await, ChannelError::Transient(_)));
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let mut third = sockets.next().await;
        assert_eq!(third.uri, "/?v=10&encoding=json");
        third.send(hello(45_000));
        assert_eq!(third.next().await["op"], 2);
    }

    #[tokio::test]
    async fn a_refused_token_at_the_gateway_lookup_is_unauthorized() {
        let Fake { discord, api, .. } = Fake::start().await;
        api.reply("GET /gateway/bot", 401, json!({ "message": "401: Unauthorized", "code": 0 }));
        assert_eq!(until_err(&discord, TOKEN, None).await, ChannelError::Unauthorized);
        api.reply_after("GET /gateway/bot", 429, json!({ "message": "You are being rate limited.", "retry_after": 2.5, "global": false }), "3");
        assert_eq!(until_err(&discord, TOKEN, None).await, ChannelError::RateLimited { retry_after: Duration::from_millis(2500) });
    }

    #[tokio::test]
    async fn poll_with_nothing_to_report_returns_an_empty_batch_within_its_bound() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        let started = Instant::now();
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let waited = started.elapsed();
        assert!(waited >= Duration::from_millis(50) && waited < Duration::from_secs(5), "{waited:?}");
        // In session too, with the cursor as the only news.
        let socket = sockets.opened().await;
        socket.settled().await;
        let started = Instant::now();
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch { messages: vec![], cursor: Some(sockets.cursor(1)) }));
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[tokio::test]
    async fn a_poll_dropped_while_it_waits_loses_no_message() {
        let Fake { mut sockets, mut discord, .. } = Fake::start().await;
        discord.timing.poll_wait = Duration::from_secs(30);
        assert!(timeout(Duration::from_millis(50), discord.poll(TOKEN, None)).await.is_err());
        let socket = sockets.opened().await;
        // Dropped mid-wait, before the message.
        assert!(timeout(Duration::from_millis(50), discord.poll(TOKEN, None)).await.is_err());
        socket.send(message(2, "900", json!({})));
        socket.settled().await;
        // The message arrived with no poll in flight. A poll made and dropped without running takes nothing.
        drop(discord.poll(TOKEN, None));
        assert_eq!(ids(&timeout(LONG, discord.poll(TOKEN, None)).await.unwrap().unwrap()), ["900"]);
        // One that arrives while a poll waits ends the wait.
        let (batch, ()) = tokio::join!(timeout(LONG, discord.poll(TOKEN, None)), async {
            tokio::time::sleep(Duration::from_millis(50)).await;
            socket.send(message(3, "901", json!({})));
        });
        assert_eq!(ids(&batch.unwrap().unwrap()), ["901"]);
    }

    #[tokio::test]
    async fn session_ended_closes_the_socket_and_the_next_session_starts_from_nothing() {
        let Fake { mut sockets, discord, api, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let mut socket = sockets.opened().await;
        socket.send(message(2, "900", json!({})));
        socket.settled().await;
        let started = Instant::now();
        discord.session_ended();
        assert!(started.elapsed() < Duration::from_millis(100), "session_ended waited");
        socket.gone().await;
        // A last reply can still be sent.
        api.reply("POST /channels/500/messages", 200, json!({ "id": "1" }));
        assert_eq!(discord.send(TOKEN, "500", "bye").await, Ok(()));
        // The next session has no cursor here, so it identifies; what the old one buffered is not its.
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let mut second = sockets.next().await;
        second.send(hello(45_000));
        assert_eq!(second.next().await["op"], 2);
        discord.session_ended();
        discord.session_ended();
        second.gone().await;
    }

    #[tokio::test]
    async fn a_new_credential_never_reuses_the_old_connection() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let mut socket = sockets.opened().await;
        socket.send(message(2, "900", json!({})));
        socket.settled().await;
        // Even with the old cursor's session offered, and without `session_ended` in between.
        assert_eq!(discord.poll(OTHER, None).await, Ok(Batch::default()));
        socket.gone().await;
        let mut second = sockets.next().await;
        second.send(hello(45_000));
        let identify = second.next().await;
        assert_eq!((&identify["op"], &identify["d"]["token"]), (&json!(2), &json!(OTHER)));
        second.send(ready(1, "sess-2", &sockets.resume()));
        second.settled().await;
        assert!(discord.poll(OTHER, None).await.unwrap().messages.is_empty());
    }

    #[tokio::test]
    async fn send_posts_plain_text_that_can_mention_nobody() {
        let fake = Fake::start().await;
        fake.api.reply("POST /channels/500/messages", 200, json!({ "id": "1" }));
        assert_eq!(fake.discord.send(TOKEN, "500", "@everyone <@77> hi").await, Ok(()));
        assert_eq!(
            fake.api.body("POST /channels/500/messages"),
            json!({ "content": "@everyone <@77> hi", "allowed_mentions": { "parse": [] } })
        );
    }

    #[tokio::test]
    async fn typing_posts_to_the_channel_with_no_body() {
        let fake = Fake::start().await;
        fake.api.reply("POST /channels/500/typing", 204, Value::Null);
        assert_eq!(fake.discord.typing(TOKEN, "500").await, Ok(()));
        assert_eq!(fake.api.body("POST /channels/500/typing"), Value::Null);
    }

    /// `PUT` of the "seen" emoji, percent-encoded as Discord requires, as the bot's own reaction.
    const REACTION: &str = "PUT /channels/500/messages/900/reactions/%F0%9F%91%80/@me";

    #[tokio::test]
    async fn received_adds_the_bots_reaction_to_the_message() {
        let fake = Fake::start().await;
        fake.api.reply(REACTION, 204, Value::Null);
        assert_eq!(fake.discord.received(TOKEN, "500", "900").await, Ok(()));
        assert_eq!(fake.api.body(REACTION), Value::Null);
    }

    #[tokio::test]
    async fn a_refused_reaction_is_an_error_without_the_token() {
        let fake = Fake::start().await;
        fake.api.reply(REACTION, 403, json!({ "message": format!("Missing Permissions for Bot {TOKEN}"), "code": 50013 }));
        let error = fake.discord.received(TOKEN, "500", "900").await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Discord reaction failed (HTTP 403): Missing Permissions for Bot [token]".into()));
    }

    #[tokio::test]
    async fn a_file_sent_in_a_dm_is_one_message_with_its_attachments_and_its_caption() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.opened().await;
        let signed = "https://cdn.discordapp.com/attachments/500/1001/cat.png?ex=66&is=65&hm=abcdef";
        let files = json!([
            { "id": "1001", "filename": "cat.png", "content_type": "image/png", "size": 2048, "url": signed, "proxy_url": signed },
            { "id": "1002", "filename": "voice-message.ogg", "content_type": "audio/ogg", "size": 512, "url": signed, "duration_secs": 1.5 },
            { "id": "1003", "filename": "clip.mov", "content_type": "video/quicktime", "size": 9000, "url": signed },
            { "id": "1004", "filename": "notes", "size": 12, "url": signed },
        ]);
        socket.send(message(2, "920", json!({ "content": "what is this?", "attachments": files })));
        // A file with nothing said about it.
        socket.send(message(3, "921", json!({ "content": "", "attachments": [{ "id": "1005", "filename": "a.pdf", "content_type": "application/pdf", "size": 7, "url": signed }] })));
        let mut messages = until(&discord, TOKEN, None).await.messages;
        while messages.len() < 2 {
            messages.extend(until(&discord, TOKEN, None).await.messages);
        }
        let file = |kind, name: &str, mime: Option<&str>, size, id: &str| Attachment {
            kind,
            name: Some(name.into()),
            mime: mime.map(str::to_owned),
            size: Some(size),
            id: id.into(),
        };
        assert_eq!((messages[0].message_id.as_str(), messages[0].text.as_str(), messages[0].private), ("920", "what is this?", true));
        assert_eq!(
            messages[0].attachments,
            [
                file(AttachmentKind::Image, "cat.png", Some("image/png"), 2048, "500:920:1001"),
                file(AttachmentKind::Audio, "voice-message.ogg", Some("audio/ogg"), 512, "500:920:1002"),
                file(AttachmentKind::Video, "clip.mov", Some("video/quicktime"), 9000, "500:920:1003"),
                file(AttachmentKind::File, "notes", None, 12, "500:920:1004"),
            ]
        );
        assert_eq!((messages[1].message_id.as_str(), messages[1].text.as_str()), ("921", ""));
        assert_eq!(messages[1].attachments, [file(AttachmentKind::File, "a.pdf", Some("application/pdf"), 7, "500:921:1005")]);
        // The signed address Discord serves the file from is a key to it, and is kept nowhere.
        assert!(!format!("{messages:?}").contains("cdn.discordapp.com"));
    }

    #[tokio::test]
    async fn a_file_whose_ids_are_not_ids_is_skipped_and_a_bots_file_is_never_returned() {
        let Fake { mut sockets, discord, .. } = Fake::start().await;
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.opened().await;
        socket.send(message(2, "930", json!({ "content": "", "attachments": [{ "id": "../../users/@me", "filename": "x" }] })));
        socket.send(message(3, "931", json!({ "content": "", "attachments": [{ "id": "1", "filename": "x" }], "author": { "id": "88", "username": "other_bot", "bot": true } })));
        // Files Mini cannot read at all: the text is not run without them.
        socket.send(message(4, "932", json!({ "attachments": "none" })));
        socket.send(message(5, "933", json!({})));
        let batch = until(&discord, TOKEN, None).await;
        assert_eq!(ids(&batch), ["933"]);
        assert!(batch.messages[0].attachments.is_empty());
    }

    /// Reading the message a file came with.
    const LOOKUP: &str = "GET /channels/500/messages/920";
    /// What follows the origin in the signed address of the file `1001`.
    const SIGNED: &str = "/attachments/500/1001/cat.png?ex=66&is=65&hm=abcdef";
    const TOO_LARGE: &str = "the Discord file is larger than 1024 bytes";

    fn image(id: &str, size: Option<u64>) -> Attachment {
        Attachment { kind: AttachmentKind::Image, size, id: id.into(), ..Default::default() }
    }

    /// The message `920` as Discord returns it: two files, the second being `1001`, at `url`.
    fn stored(url: &str, size: Option<u64>) -> Value {
        let other = "https://cdn.discordapp.com/attachments/500/1000/notes.txt?ex=1&is=2&hm=3";
        json!({ "id": "920", "channel_id": "500", "content": "what is this?", "attachments": [
            { "id": "1000", "filename": "notes.txt", "size": 1, "url": other, "proxy_url": other },
            { "id": "1001", "filename": "cat.png", "content_type": "image/png", "size": size, "url": url, "proxy_url": url },
        ] })
    }

    /// Neither the token nor any part of a file's signed address.
    fn secret_free(error: &ChannelError) {
        for rendered in [error.to_string(), format!("{error:?}")] {
            assert!(!rendered.contains(TOKEN) && !rendered.contains("Gh-secret"), "{rendered}");
            assert!(!rendered.contains("attachments") && !rendered.contains("hm=") && !rendered.contains("127.0.0.1"), "{rendered}");
        }
    }

    #[tokio::test]
    async fn fetch_reads_the_message_again_and_downloads_the_file_of_that_id() {
        let fake = Fake::start().await;
        fake.api.reply(LOOKUP, 200, stored(&format!("{}{SIGNED}", fake.origin), Some(5)));
        *fake.api.download.lock().unwrap() = Download::Whole(b"hello".to_vec());
        assert_eq!(fake.discord.fetch(TOKEN, &image("500:920:1001", Some(5)), 5).await.unwrap(), b"hello");
        // The message is read with the bot token; the file is read with its signed address and no token.
        assert_eq!(fake.api.body(LOOKUP), Value::Null);
        assert_eq!(*fake.api.downloads.lock().unwrap(), [(SIGNED.to_owned(), None)]);
    }

    #[tokio::test]
    async fn a_file_declared_larger_than_the_cap_is_refused_before_anything_is_asked() {
        let fake = Fake::start().await;
        let error = fake.discord.fetch(TOKEN, &image("500:920:1001", Some(1025)), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient(TOO_LARGE.into()));
        assert!(fake.api.calls.lock().unwrap().is_empty() && fake.api.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_file_discord_says_is_larger_than_the_cap_is_not_downloaded() {
        let fake = Fake::start().await;
        fake.api.reply(LOOKUP, 200, stored(&format!("{}{SIGNED}", fake.origin), Some(1025)));
        *fake.api.download.lock().unwrap() = Download::Whole(vec![0; 1025]);
        // What came with the message said nothing about the size, or said less than the truth.
        for said in [None, Some(10)] {
            let error = fake.discord.fetch(TOKEN, &image("500:920:1001", said), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient(TOO_LARGE.into()));
        }
        assert!(fake.api.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_download_longer_than_the_cap_is_refused_without_reading_it_all() {
        let fake = Fake::start().await;
        // Discord declares five bytes, or nothing; the file is longer.
        for declared in [Some(5), None] {
            fake.api.reply(LOOKUP, 200, stored(&format!("{}{SIGNED}", fake.origin), declared));
            // The length is in the headers, and is over the cap: refused on the headers.
            *fake.api.download.lock().unwrap() = Download::Whole(vec![0; 1025]);
            let error = fake.discord.fetch(TOKEN, &image("500:920:1001", declared), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient(TOO_LARGE.into()));
            // No length in the headers and the body never ends: reading stops once it passes the cap.
            *fake.api.download.lock().unwrap() = Download::Endless;
            let error = timeout(LONG, fake.discord.fetch(TOKEN, &image("500:920:1001", declared), 100_000)).await.unwrap().unwrap_err();
            assert_eq!(error, ChannelError::Transient("the Discord file is larger than 100000 bytes".into()));
        }
        // Exactly the cap is allowed.
        *fake.api.download.lock().unwrap() = Download::Whole(vec![1; 1024]);
        assert_eq!(fake.discord.fetch(TOKEN, &image("500:920:1001", None), 1024).await.unwrap().len(), 1024);
    }

    #[tokio::test]
    async fn a_file_is_downloaded_only_over_https_from_discords_own_hosts() {
        let fake = Fake::start().await;
        *fake.api.download.lock().unwrap() = Download::Whole(b"x".to_vec());
        let other_port = format!("http://127.0.0.1:1{SIGNED}");
        let other_scheme = fake.origin.replace("http://", "https://") + SIGNED;
        for url in [
            "https://evil.example/attachments/500/1001/cat.png",
            "http://cdn.discordapp.com/attachments/500/1001/cat.png",
            "https://cdn.discordapp.com.evil.example/attachments/500/1001/cat.png",
            "https://evil.example/cdn.discordapp.com/cat.png",
            "https://user:pw@cdn.discordapp.com/attachments/500/1001/cat.png",
            "https://cdn.discordapp.com:8443/attachments/500/1001/cat.png",
            "ftp://cdn.discordapp.com/attachments/500/1001/cat.png",
            "file:///etc/passwd",
            "/attachments/500/1001/cat.png",
            "not a url",
            "",
            other_port.as_str(),
            other_scheme.as_str(),
        ] {
            fake.api.reply(LOOKUP, 200, stored(url, None));
            let error = fake.discord.fetch(TOKEN, &image("500:920:1001", None), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("Discord gave an unusable address for the file".into()), "{url}");
        }
        // No address at all.
        fake.api.reply(LOOKUP, 200, json!({ "id": "920", "attachments": [{ "id": "1001", "filename": "cat.png" }] }));
        assert!(fake.discord.fetch(TOKEN, &image("500:920:1001", None), 1024).await.is_err());
        assert!(fake.api.downloads.lock().unwrap().is_empty());
        // Discord's own are taken, and the adapter Mini ships takes nothing else.
        for url in ["https://cdn.discordapp.com/attachments/500/1001/cat.png?ex=66&is=65&hm=abcdef", "https://media.discordapp.net/attachments/500/1001/cat.png"] {
            assert_eq!(file_url(url, None).map(String::from).as_deref(), Some(url));
        }
        assert!(Discord::new().files_at.is_none());
        assert!(file_url(&format!("{}{SIGNED}", fake.origin), None).is_none());
    }

    /// The host is compared whole, after the address is parsed: not as an ending, not as a part, and not as
    /// text somewhere in the address. Downloads go through this one check.
    #[test]
    fn only_the_exact_file_host_is_taken_whatever_else_an_address_holds() {
        for host in ["cdn.discordapp.com", "media.discordapp.net"] {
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
    async fn a_download_that_redirects_is_not_followed() {
        let fake = Fake::start().await;
        fake.api.reply(LOOKUP, 200, stored(&format!("{}{SIGNED}", fake.origin), None));
        *fake.api.download.lock().unwrap() = Download::Elsewhere(format!("{}/attachments/elsewhere", fake.origin));
        let error = fake.discord.fetch(TOKEN, &image("500:920:1001", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Discord file download failed (HTTP 302)".into()));
        assert_eq!(fake.api.downloads.lock().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn a_file_that_is_not_there_is_a_clear_error() {
        let fake = Fake::start().await;
        // Not the id of a file: nothing is asked.
        for id in ["", "1001", "500:920", "500:920:1001:1", "500:920:x", "../../users/@me:920:1001", "500::1001", "500:920:", "500/920/1001"] {
            let error = fake.discord.fetch(TOKEN, &image(id, None), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("not a Discord file id".into()), "{id}");
        }
        assert!(fake.api.calls.lock().unwrap().is_empty());
        // The message is gone.
        fake.api.reply(LOOKUP, 404, json!({ "message": "Unknown Message", "code": 10008 }));
        let error = fake.discord.fetch(TOKEN, &image("500:920:1001", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Discord file lookup failed (HTTP 404): Unknown Message".into()));
        // The message is there and the file is not one of its files.
        fake.api.reply(LOOKUP, 200, stored(&format!("{}{SIGNED}", fake.origin), None));
        let error = fake.discord.fetch(TOKEN, &image("500:920:7777", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("the Discord message has no such file".into()));
        // Not a message at all.
        fake.api.reply(LOOKUP, 200, json!({ "attachments": "none" }));
        let error = fake.discord.fetch(TOKEN, &image("500:920:1001", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Discord file lookup returned an unexpected result".into()));
        assert!(fake.api.downloads.lock().unwrap().is_empty());
    }

    /// The id names the chat the file came in, and the message read back must say it is in that chat: a file
    /// of a message in any other channel the bot can read is not downloaded.
    #[tokio::test]
    async fn a_file_is_fetched_only_from_the_chat_its_id_names() {
        let fake = Fake::start().await;
        *fake.api.download.lock().unwrap() = Download::Whole(b"x".to_vec());
        // Another channel, ones that only look alike, and no channel at all.
        for elsewhere in [json!("501"), json!("5000"), json!("50"), json!("0500"), json!(""), Value::Null] {
            let mut message = stored(&format!("{}{SIGNED}", fake.origin), Some(1));
            message["channel_id"] = elsewhere.clone();
            fake.api.reply(LOOKUP, 200, message);
            let error = fake.discord.fetch(TOKEN, &image("500:920:1001", None), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("the Discord file is not in that chat".into()), "{elsewhere}");
        }
        assert!(fake.api.downloads.lock().unwrap().is_empty());
        // The chat in the id is the one asked about: nothing else in the id chooses the channel.
        fake.api.reply("GET /channels/777/messages/920", 200, stored(&format!("{}{SIGNED}", fake.origin), Some(1)));
        let error = fake.discord.fetch(TOKEN, &image("777:920:1001", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("the Discord file is not in that chat".into()));
        assert!(fake.api.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn neither_the_token_nor_a_signed_address_is_in_a_fetch_error() {
        let mut fake = Fake::start().await;
        let file = image("500:920:1001", None);
        // A refused lookup that repeats the token; and a refused token.
        fake.api.reply(LOOKUP, 403, json!({ "message": format!("Missing Access for Bot {TOKEN}"), "code": 50001 }));
        let error = fake.discord.fetch(TOKEN, &file, 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Discord file lookup failed (HTTP 403): Missing Access for Bot [token]".into()));
        fake.api.reply(LOOKUP, 401, json!({ "message": "401: Unauthorized", "code": 0 }));
        assert_eq!(fake.discord.fetch(TOKEN, &file, 1024).await, Err(ChannelError::Unauthorized));
        // A download that fails, with a body that repeats the address; one that is not there; one too large.
        fake.api.reply(LOOKUP, 200, stored(&format!("{}{SIGNED}", fake.origin), None));
        for (answer, cap) in [(Download::Failing, 1024), (Download::Missing, 1024), (Download::Endless, 10)] {
            *fake.api.download.lock().unwrap() = answer;
            let error = fake.discord.fetch(TOKEN, &file, cap).await.unwrap_err();
            assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
            secret_free(&error);
        }
        // Nothing listening where the file is: the error `reqwest` makes names the address, which is dropped.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let nowhere = format!("http://127.0.0.1:{port}");
        fake.api.reply(LOOKUP, 200, stored(&format!("{nowhere}{SIGNED}"), None));
        fake.discord.files_at = Some(nowhere.clone());
        let before = fake.api.downloads.lock().unwrap().len();
        secret_free(&fake.discord.fetch(TOKEN, &file, 1024).await.unwrap_err());
        assert_eq!(fake.api.downloads.lock().unwrap().len(), before);
        // Nothing listening at all.
        secret_free(&Discord::with_base(&format!("{nowhere}/api/v10")).fetch(TOKEN, &file, 1024).await.unwrap_err());
    }

    #[tokio::test]
    async fn a_chat_id_that_is_not_a_channel_id_is_not_sent() {
        let fake = Fake::start().await;
        for chat_id in ["", "../users/@me", "500/../501", "5 0", "abc"] {
            assert!(matches!(fake.discord.send(TOKEN, chat_id, "hi").await, Err(ChannelError::Transient(_))), "{chat_id}");
            assert!(matches!(fake.discord.typing(TOKEN, chat_id).await, Err(ChannelError::Transient(_))), "{chat_id}");
            assert!(matches!(fake.discord.received(TOKEN, chat_id, "900").await, Err(ChannelError::Transient(_))), "{chat_id}");
            assert!(matches!(fake.discord.received(TOKEN, "500", chat_id).await, Err(ChannelError::Transient(_))), "{chat_id}");
        }
        assert!(fake.api.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn http_429_is_rate_limited_for_as_long_as_discord_says() {
        let fake = Fake::start().await;
        let limited = |seconds: Value| json!({ "message": "You are being rate limited.", "retry_after": seconds, "global": false });
        // The body's wait, with its fraction, before the header's.
        fake.api.reply_after("POST /channels/500/messages", 429, limited(json!(1.5)), "2");
        assert_eq!(fake.discord.send(TOKEN, "500", "hi").await, Err(ChannelError::RateLimited { retry_after: Duration::from_millis(1500) }));
        // The header's when the body has none (a 429 from in front of the API).
        fake.api.reply_after("POST /channels/500/typing", 429, json!("slow down"), "7");
        assert_eq!(fake.discord.typing(TOKEN, "500").await, Err(ChannelError::RateLimited { retry_after: Duration::from_secs(7) }));
        // Neither.
        fake.api.reply("POST /channels/500/typing", 429, json!({}));
        assert_eq!(fake.discord.typing(TOKEN, "500").await, Err(ChannelError::RateLimited { retry_after: DEFAULT_RETRY }));
        // Never longer than the engine's cap, whatever is asked.
        for seconds in [json!(86_400), json!(1e300), json!(-1)] {
            fake.api.reply("GET /users/@me", 429, limited(seconds.clone()));
            let Err(ChannelError::RateLimited { retry_after }) = fake.discord.identify(TOKEN).await else { panic!("{seconds}") };
            assert!(retry_after <= MAX_RETRY_AFTER, "{seconds}");
        }
    }

    #[tokio::test]
    async fn other_failures_are_transient_with_the_token_redacted() {
        let fake = Fake::start().await;
        // A server that echoes the token in its message.
        fake.api.reply("POST /channels/500/messages", 403, json!({ "message": format!("Cannot send messages to this user ({TOKEN})"), "code": 50007 }));
        let Err(ChannelError::Transient(message)) = fake.discord.send(TOKEN, "500", "hi").await else { panic!("expected Transient") };
        assert!(message.contains("Cannot send messages to this user") && message.contains("403"), "{message}");
        assert!(!message.contains(TOKEN) && message.contains("[token]"), "{message}");
        // A not-found is not the token's fault: the token is not in the URL.
        fake.api.reply("POST /channels/500/typing", 404, json!({ "message": "Unknown Channel", "code": 10003 }));
        assert!(matches!(fake.discord.typing(TOKEN, "500").await, Err(ChannelError::Transient(_))));
        // A long message is cut.
        fake.api.reply("GET /users/@me", 500, json!({ "message": "x".repeat(5000) }));
        let Err(ChannelError::Transient(message)) = fake.discord.identify(TOKEN).await else { panic!("expected Transient") };
        assert!(message.len() < 300, "{}", message.len());
        // A reply of the wrong shape.
        fake.api.reply("GET /users/@me", 200, json!({ "not": "a user" }));
        assert!(matches!(fake.discord.identify(TOKEN).await, Err(ChannelError::Transient(_))));
    }

    #[tokio::test]
    async fn the_token_appears_in_no_error_text() {
        let closed = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap();
        let mut errors = Vec::new();

        // Nothing answers at all.
        let mut unreachable = Discord::with_base(&format!("http://{closed}/api/v10"));
        unreachable.timing.poll_wait = Duration::from_millis(50);
        errors.push(unreachable.identify(TOKEN).await.unwrap_err());
        errors.push(unreachable.send(TOKEN, "500", "hi").await.unwrap_err());
        errors.push(unreachable.typing(TOKEN, "500").await.unwrap_err());
        errors.push(until_err(&unreachable, TOKEN, None).await);

        // The API answers, with the token in what it says, and names a gateway nothing listens at.
        let Fake { mut sockets, discord, api, .. } = Fake::start().await;
        api.reply("GET /users/@me", 500, json!({ "message": format!("no such bot {TOKEN}") }));
        errors.push(discord.identify(TOKEN).await.unwrap_err());
        api.reply("GET /gateway/bot", 200, json!({ "url": format!("ws://{closed}/{TOKEN}") }));
        errors.push(until_err(&discord, TOKEN, None).await);
        api.reply("GET /gateway/bot", 200, json!({ "url": format!("not a url {TOKEN}") }));
        errors.push(until_err(&discord, TOKEN, None).await);
        api.reply("GET /gateway/bot", 200, json!({ "nothing": TOKEN }));
        errors.push(until_err(&discord, TOKEN, None).await);

        // The gateway answers, and closes with the token in its reason; then talks nonsense and hangs up.
        api.reply("GET /gateway/bot", 200, json!({ "url": sockets.ws }));
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.next().await;
        socket.send(hello(45_000));
        socket.close(4000, &format!("bad token {TOKEN}"));
        errors.push(until_err(&discord, TOKEN, None).await);
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let socket = sockets.next().await;
        socket.send(json!({ "op": "ten", "d": TOKEN }));
        socket.send(json!(TOKEN));
        drop(socket);
        errors.push(until_err(&discord, TOKEN, None).await);

        assert_eq!(errors.len(), 10);
        for error in errors {
            assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
            for rendered in [error.to_string(), format!("{error:?}")] {
                assert!(!rendered.contains(TOKEN) && !rendered.contains("secret"), "{rendered}");
            }
        }
    }

    #[tokio::test]
    async fn a_gateway_that_never_says_hello_is_given_up() {
        let Fake { mut sockets, mut discord, .. } = Fake::start().await;
        discord.timing.handshake = Duration::from_millis(100);
        assert_eq!(discord.poll(TOKEN, None).await, Ok(Batch::default()));
        let mut socket = sockets.next().await;
        assert!(matches!(until_err(&discord, TOKEN, None).await, ChannelError::Transient(_)));
        socket.gone().await;
    }

    #[test]
    fn a_cursor_names_a_session_and_its_url_only_if_the_url_is_discords() {
        let cursor = |url: &str| json!({ "session": "abc", "seq": 5, "url": url }).to_string();
        let read = |text: &str| Session::from_cursor(Some(text), false);
        let session = |url: Option<&str>| Some(Session { id: "abc".into(), seq: 5, url: url.map(str::to_owned) });
        for url in ["wss://gateway.discord.gg", "wss://gateway-us-east1-b.discord.gg/", "wss://discord.gg"] {
            assert_eq!(read(&cursor(url)), session(Some(url)), "{url}");
        }
        for url in [
            "wss://evil.example",
            "wss://discord.gg.evil.example",
            "wss://notdiscord.gg",
            "ws://gateway.discord.gg",
            "https://gateway.discord.gg",
            "wss://user@gateway.discord.gg",
            "gateway.discord.gg",
            "",
        ] {
            assert_eq!(read(&cursor(url)), session(None), "{url}");
        }
        assert_eq!(read(r#"{"session":"abc","seq":5}"#), session(None));
        // A test gateway is anywhere.
        assert_eq!(Session::from_cursor(Some(&cursor("ws://127.0.0.1:9")), true), session(Some("ws://127.0.0.1:9")));
        // Not a cursor of this adapter: start a session.
        for text in ["", "42", "null", r#"{"session":"abc"}"#, r#"{"session":"","seq":5}"#, r#"{"seq":5}"#] {
            assert_eq!(read(text), None, "{text}");
        }
        assert_eq!(Session::from_cursor(None, false), None);
        // What is written is what is read.
        let written = session(Some("wss://gateway.discord.gg")).unwrap().cursor().unwrap();
        assert_eq!(read(&written), session(Some("wss://gateway.discord.gg")));
    }

    #[test]
    fn a_socket_url_carries_the_version_and_the_encoding_and_is_wss() {
        let url = |base: &str, any: bool| socket_url(base, any).map(|url| url.to_string());
        assert_eq!(url("wss://gateway.discord.gg", false).as_deref(), Ok("wss://gateway.discord.gg/?v=10&encoding=json"));
        assert_eq!(url("wss://gateway.discord.gg/?v=6&compress=zlib-stream", false).as_deref(), Ok("wss://gateway.discord.gg/?v=10&encoding=json"));
        assert_eq!(url("ws://127.0.0.1:9/resume", true).as_deref(), Ok("ws://127.0.0.1:9/resume?v=10&encoding=json"));
        for base in ["ws://gateway.discord.gg", "https://discord.com", "not a url", ""] {
            assert!(matches!(url(base, false), Err(ChannelError::Transient(_))), "{base}");
        }
    }

    const MESSAGES: &str = "POST /channels/500/messages";
    const MESSAGE: &str = "PATCH /channels/500/messages/900";
    const REMOVAL: &str = "DELETE /channels/500/messages/900";

    #[tokio::test]
    async fn a_sent_messages_id_comes_back_and_edits_and_deletes_it() {
        let fake = Fake::start().await;
        assert!(fake.discord.edits());
        fake.api.reply(MESSAGES, 200, json!({ "id": "900", "channel_id": "500" }));
        assert_eq!(fake.discord.send_returning_id(TOKEN, "500", "Working… @everyone").await, Ok(Some("900".to_owned())));
        assert_eq!(fake.api.body(MESSAGES), json!({ "content": "Working… @everyone", "allowed_mentions": { "parse": [] } }));
        fake.api.reply(MESSAGE, 200, json!({ "id": "900" }));
        assert_eq!(fake.discord.edit(TOKEN, "500", "900", "Reading <@77>").await, Ok(()));
        assert_eq!(fake.api.body(MESSAGE), json!({ "content": "Reading <@77>", "allowed_mentions": { "parse": [] } }));
        fake.api.reply(REMOVAL, 204, Value::Null);
        assert_eq!(fake.discord.delete(TOKEN, "500", "900").await, Ok(()));
        assert_eq!(fake.api.body(REMOVAL), Value::Null);
    }

    /// The message is sent either way; with no id to keep, it is simply never edited.
    #[tokio::test]
    async fn a_sent_message_whose_id_is_not_an_id_comes_back_without_one() {
        let fake = Fake::start().await;
        for reply in [json!({ "id": "../900" }), json!({ "id": 900 }), json!({})] {
            fake.api.reply(MESSAGES, 200, reply.clone());
            assert_eq!(fake.discord.send_returning_id(TOKEN, "500", "hi").await, Ok(None), "{reply}");
        }
    }

    #[tokio::test]
    async fn an_edit_or_a_delete_of_something_that_is_not_a_message_id_asks_nothing() {
        let fake = Fake::start().await;
        for id in ["", "abc", "900/../../users/@me", "900?x=1", "９００"] {
            assert!(matches!(fake.discord.edit(TOKEN, "500", id, "x").await, Err(ChannelError::Transient(_))), "{id}");
            assert!(matches!(fake.discord.delete(TOKEN, "500", id).await, Err(ChannelError::Transient(_))), "{id}");
            assert!(matches!(fake.discord.edit(TOKEN, id, "900", "x").await, Err(ChannelError::Transient(_))), "{id}");
            assert!(matches!(fake.discord.delete(TOKEN, id, "900").await, Err(ChannelError::Transient(_))), "{id}");
        }
        assert!(fake.api.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_refused_or_slowed_edit_or_delete_is_mapped_and_keeps_the_token_out() {
        let fake = Fake::start().await;
        fake.api.reply(MESSAGE, 404, json!({ "message": format!("Unknown Message for Bot {TOKEN}"), "code": 10008 }));
        let error = fake.discord.edit(TOKEN, "500", "900", "x").await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Discord edit failed (HTTP 404): Unknown Message for Bot [token]".into()));
        fake.api.reply(REMOVAL, 403, json!({ "message": format!("Missing Access ({TOKEN})"), "code": 50001 }));
        let error = fake.discord.delete(TOKEN, "500", "900").await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Discord delete failed (HTTP 403): Missing Access ([token])".into()));
        fake.api.reply(MESSAGE, 401, json!({ "message": "401: Unauthorized" }));
        assert_eq!(fake.discord.edit(TOKEN, "500", "900", "x").await, Err(ChannelError::Unauthorized));
        fake.api.reply_after(MESSAGE, 429, json!({ "message": "You are being rate limited.", "retry_after": 0.5 }), "9");
        assert_eq!(fake.discord.edit(TOKEN, "500", "900", "x").await, Err(ChannelError::RateLimited { retry_after: Duration::from_millis(500) }));
        fake.api.reply_after(REMOVAL, 429, json!({}), "3");
        assert_eq!(fake.discord.delete(TOKEN, "500", "900").await, Err(ChannelError::RateLimited { retry_after: Duration::from_secs(3) }));
        let nowhere = Discord::with_base("http://127.0.0.1:1/api/v10");
        secret_free(&nowhere.edit(TOKEN, "500", "900", "x").await.unwrap_err());
        secret_free(&nowhere.delete(TOKEN, "500", "900").await.unwrap_err());
        secret_free(&nowhere.send_returning_id(TOKEN, "500", "x").await.unwrap_err());
    }

    /// The boundary and the body of the one upload made, after checking how the token was sent.
    fn upload(fake: &Fake) -> (String, String) {
        assert_eq!(fake.api.body(MESSAGES), Value::Null);
        let uploads = fake.api.uploads.lock().unwrap();
        let [(route, kind, body)] = uploads.as_slice() else { panic!("{} uploads", uploads.len()) };
        assert_eq!(route, MESSAGES);
        (kind.strip_prefix("multipart/form-data; boundary=").unwrap().to_owned(), String::from_utf8(body.clone()).unwrap())
    }

    #[tokio::test]
    async fn send_file_uploads_one_message_with_the_file_its_name_type_and_caption() {
        let fake = Fake::start().await;
        assert!(fake.discord.sends_files());
        fake.api.reply(MESSAGES, 200, json!({ "id": "901" }));
        let file = FileOut { name: "notes.md", mime: "text/markdown", bytes: b"# notes\r\nline two", caption: Some("as asked @everyone") };
        assert_eq!(fake.discord.send_file(TOKEN, "500", file).await, Ok(()));
        let (boundary, body) = upload(&fake);
        assert!(boundary.len() >= 32 && boundary.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'), "{boundary}");
        let expected = format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"payload_json\"\r\nContent-Type: application/json\r\n\r\n\
             {{\"allowed_mentions\":{{\"parse\":[]}},\"content\":\"as asked @everyone\"}}\r\n\
             --{boundary}\r\nContent-Disposition: form-data; name=\"files[0]\"; filename=\"notes.md\"\r\nContent-Type: text/markdown\r\n\r\n\
             # notes\r\nline two\r\n--{boundary}--\r\n"
        );
        assert_eq!(body, expected);
    }

    /// The name, the type and the caption came from a run: none can add a header or a part of its own, name a
    /// folder, or mention anyone.
    #[tokio::test]
    async fn a_file_name_type_or_caption_cannot_reshape_the_upload() {
        let fake = Fake::start().await;
        fake.api.reply(MESSAGES, 200, json!({ "id": "901" }));
        let file = FileOut {
            name: "../a\"\r\nX-Evil: 1\r\n\r\n\\b\u{202e}.txt",
            mime: "text/plain\r\nX-Evil: 2",
            bytes: b"x",
            caption: Some("hi\r\n--x\r\nX-Evil: 3"),
        };
        assert_eq!(fake.discord.send_file(TOKEN, "500", file).await, Ok(()));
        let (boundary, body) = upload(&fake);
        assert!(!body.contains("\nX-Evil"), "{body}");
        assert!(body.contains("filename=\".._a___X-Evil: 1_____b_.txt\"\r\nContent-Type: application/octet-stream\r\n\r\nx\r\n"), "{body}");
        assert!(body.contains(r#"{"allowed_mentions":{"parse":[]},"content":"hi\r\n--x\r\nX-Evil: 3"}"#), "{body}");
        assert_eq!(body.matches(&format!("--{boundary}")).count(), 3, "two parts and the end");
    }

    #[test]
    fn a_file_name_is_made_plain_and_short_and_keeps_its_ending() {
        assert_eq!(file_name("notes.md"), "notes.md");
        assert_eq!(file_name("résumé 2026.pdf"), "résumé 2026.pdf");
        assert_eq!(file_name("/etc/passwd"), "_etc_passwd");
        assert_eq!(file_name("a\\b\"c\0d\te\u{2028}f"), "a_b_c_d_e_f");
        for nameless in ["", ".", "..", " ", "\r\n", "/"] {
            assert_eq!(file_name(nameless), "file", "{nameless:?}");
        }
        let long = format!("{}.tar.gz", "é".repeat(5000));
        let short = file_name(&long);
        assert_eq!(short.chars().count(), MAX_FILE_NAME_CHARS);
        assert!(short.starts_with("éé") && short.ends_with("é.tar.gz"), "{short}");
    }

    #[tokio::test]
    async fn a_file_with_no_caption_and_a_long_one() {
        let fake = Fake::start().await;
        fake.api.reply(MESSAGES, 200, json!({ "id": "901" }));
        let file = FileOut { name: "a.bin", mime: "application/octet-stream", bytes: &[0, 159, 146, 150], caption: None };
        assert_eq!(fake.discord.send_file(TOKEN, "500", file).await, Ok(()));
        {
            let uploads = fake.api.uploads.lock().unwrap();
            let body = &uploads[0].2;
            assert!(body.windows(8).any(|w| w == b"\r\n\r\n\0\x9f\x92\x96"), "the bytes are sent as they are");
            assert!(String::from_utf8_lossy(body).contains("\r\n\r\n{\"allowed_mentions\":{\"parse\":[]}}\r\n"));
        }
        fake.api.uploads.lock().unwrap().clear();
        fake.api.calls.lock().unwrap().clear();
        let caption = "é".repeat(5000);
        let file = FileOut { name: "a.bin", mime: "application/octet-stream", bytes: b"x", caption: Some(&caption) };
        assert_eq!(fake.discord.send_file(TOKEN, "500", file).await, Ok(()));
        let (_, body) = upload(&fake);
        assert_eq!(body.matches('é').count(), 2000);
    }

    #[tokio::test]
    async fn a_refused_or_slowed_upload_is_mapped_and_keeps_the_token_out() {
        let fake = Fake::start().await;
        let file = || FileOut { name: "big.bin", mime: "application/octet-stream", bytes: b"x", caption: None };
        fake.api.reply(MESSAGES, 413, json!({ "message": format!("Request entity too large ({TOKEN})"), "code": 40005 }));
        let error = fake.discord.send_file(TOKEN, "500", file()).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("Discord file upload failed (HTTP 413): Request entity too large ([token])".into()));
        fake.api.reply(MESSAGES, 401, json!({ "message": "401: Unauthorized" }));
        assert_eq!(fake.discord.send_file(TOKEN, "500", file()).await, Err(ChannelError::Unauthorized));
        fake.api.reply_after(MESSAGES, 429, json!({ "message": "You are being rate limited.", "retry_after": 2.25 }), "9");
        assert_eq!(fake.discord.send_file(TOKEN, "500", file()).await, Err(ChannelError::RateLimited { retry_after: Duration::from_millis(2250) }));
        let before = fake.api.calls.lock().unwrap().len();
        assert!(matches!(fake.discord.send_file(TOKEN, "50/0", file()).await, Err(ChannelError::Transient(_))));
        assert_eq!(fake.api.calls.lock().unwrap().len(), before, "a chat id that is not one was sent");
        secret_free(&Discord::with_base("http://127.0.0.1:1/api/v10").send_file(TOKEN, "500", file()).await.unwrap_err());
    }
}
