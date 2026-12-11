//! Telegram Bot API over `reqwest`: `getMe`, `getUpdates`, `sendMessage`, `sendChatAction`,
//! `setMessageReaction`, and `getFile` with the download it prepares.
//!
//! Bot API URLs carry the token (`/bot<token>/<method>`, `/file/bot<token>/<path>`), so every error built
//! here drops the request URL and redacts the token from anything the server said. What a failed download
//! said is not repeated at all.
use super::adapter::{
    is_media_type, Attachment, AttachmentKind, Batch, BoxFut, ChannelAdapter, ChannelError, FileOut, Identity, Inbound, Sender, MAX_RETRY_AFTER,
    RECEIVED_EMOJI,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::time::Duration;

const BASE: &str = "https://api.telegram.org";
/// Long-poll wait, in seconds. The request timeout must be longer.
const POLL_SECS: u64 = 25;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(40);
/// Used when a 429 carries no `parameters.retry_after`.
const DEFAULT_RETRY: Duration = Duration::from_secs(5);
const MAX_DESCRIPTION_CHARS: usize = 200;
/// The longest `file_path` taken from `getFile`. Telegram's are a folder and a file name.
/// The longest caption Telegram takes with a file.
const MAX_CAPTION_CHARS: usize = 1024;
const MAX_FILE_PATH: usize = 512;
/// The largest file the Bot API takes from a bot. A larger one is not sent.
const MAX_FILE_OUT_BYTES: u64 = 50 * 1024 * 1024;

pub struct Telegram {
    /// `None` only if the HTTP client could not be built; every call then fails as `Transient`.
    http: Option<reqwest::Client>,
    base: String,
}

impl Default for Telegram {
    fn default() -> Self {
        Self::new()
    }
}

impl Telegram {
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
        Self { http, base: base.trim_end_matches('/').to_owned() }
    }

    /// Call one Bot API method and return its `result`.
    async fn call(&self, token: &str, method: &str, body: Value) -> Result<Value, ChannelError> {
        self.request(token, method, |post| post.json(&body)).await
    }

    /// Post to one Bot API method, with the body `fill` gives the request, and return its `result`.
    async fn request(
        &self,
        token: &str,
        method: &str,
        fill: impl FnOnce(reqwest::RequestBuilder) -> reqwest::RequestBuilder,
    ) -> Result<Value, ChannelError> {
        let http = self.http.as_ref().ok_or_else(|| ChannelError::Transient("HTTP client unavailable".into()))?;
        let mut url =
            reqwest::Url::parse(&self.base).map_err(|_| ChannelError::Transient("bad Telegram base URL".into()))?;
        // Pushed as path segments so a token with `/`, `?` or `#` in it cannot reshape the URL.
        url.path_segments_mut()
            .map_err(|()| ChannelError::Transient("bad Telegram base URL".into()))?
            .pop_if_empty()
            .push(&format!("bot{token}"))
            .push(method);
        let failed = |error: reqwest::Error| {
            ChannelError::Transient(redact(&format!("Telegram {method} request failed: {}", error.without_url()), token))
        };
        let response = fill(http.post(url)).send().await.map_err(failed)?;
        let status = response.status();
        let bytes = response.bytes().await.map_err(failed)?;
        let reply: Reply = serde_json::from_slice(&bytes).unwrap_or_default();
        if status.is_success() && reply.ok {
            return Ok(reply.result);
        }
        // Telegram repeats the HTTP status in `error_code`; trust the body only when the status says OK.
        let code = if status.is_success() { reply.error_code.unwrap_or(0) } else { status.as_u16() };
        Err(match code {
            401 | 404 => ChannelError::Unauthorized,
            429 => ChannelError::RateLimited {
                retry_after: reply.parameters.retry_after.map_or(DEFAULT_RETRY, Duration::from_secs).min(MAX_RETRY_AFTER),
            },
            _ => {
                let description: String =
                    reply.description.unwrap_or_default().chars().take(MAX_DESCRIPTION_CHARS).collect();
                let detail = if description.is_empty() { "unexpected response".to_owned() } else { description };
                ChannelError::Transient(redact(&format!("Telegram {method} failed (HTTP {status}): {detail}", status = status.as_u16()), token))
            }
        })
    }

    /// Download `file_path`, which [`file_path_ok`] has passed, refusing a body longer than `max_bytes`: on
    /// its declared length before any of it is read, and again as it is read.
    ///
    /// The address holds the token. It goes nowhere but into the request: every error here is made without
    /// it, and without anything the server answered.
    async fn download(&self, token: &str, file_path: &str, max_bytes: u64) -> Result<Vec<u8>, ChannelError> {
        let http = self.http.as_ref().ok_or_else(|| ChannelError::Transient("HTTP client unavailable".into()))?;
        let mut url =
            reqwest::Url::parse(&self.base).map_err(|_| ChannelError::Transient("bad Telegram base URL".into()))?;
        url.path_segments_mut()
            .map_err(|()| ChannelError::Transient("bad Telegram base URL".into()))?
            .pop_if_empty()
            .push("file")
            .push(&format!("bot{token}"))
            .extend(file_path.split('/'));
        let failed = |error: reqwest::Error| {
            ChannelError::Transient(redact(&format!("Telegram file download failed: {}", error.without_url()), token))
        };
        let mut response = http.get(url).send().await.map_err(failed)?;
        let status = response.status();
        if !status.is_success() {
            return Err(match status.as_u16() {
                401 => ChannelError::Unauthorized,
                code => ChannelError::Transient(format!("Telegram file download failed (HTTP {code})")),
            });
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

impl ChannelAdapter for Telegram {
    fn id(&self) -> &'static str {
        "telegram"
    }

    fn name(&self) -> &'static str {
        "Telegram"
    }

    fn max_text(&self) -> usize {
        4096
    }
    fn setup_help(&self) -> &'static str {
        "Create a bot with @BotFather in Telegram and paste its token here."
    }

    fn identify<'a>(&'a self, token: &'a str) -> BoxFut<'a, Identity> {
        Box::pin(async move {
            let me: Me = decode(self.call(token, "getMe", json!({})).await?, "getMe")?;
            Ok(Identity { handle: me.username.or(me.first_name).unwrap_or_default() })
        })
    }

    /// The returned cursor is always the one to pass next: max `update_id` + 1, or the cursor given
    /// when nothing arrived.
    fn poll<'a>(&'a self, token: &'a str, cursor: Option<&'a str>) -> BoxFut<'a, Batch> {
        Box::pin(async move {
            let mut body = json!({ "timeout": POLL_SECS, "allowed_updates": ["message"] });
            // An unreadable cursor is dropped rather than sent: Telegram then re-delivers what is
            // unconfirmed and the de-dup window absorbs it, where a bad offset would stall the poll.
            if let Some(offset) = cursor.and_then(|c| c.parse::<i64>().ok()) {
                body["offset"] = json!(offset);
            }
            // Each update is read on its own: one Mini cannot read is skipped, where failing the batch would
            // bring the same batch back on every poll and the cursor would never move.
            let updates: Vec<Value> = decode(self.call(token, "getUpdates", body).await?, "getUpdates")?;
            let next = updates
                .iter()
                .filter_map(|update| update.get("update_id").and_then(Value::as_i64))
                .max()
                .map(|id| id.saturating_add(1).to_string());
            // An update that is not a readable message with text or a file is skipped; the cursor still
            // moves past it.
            let messages = updates
                .into_iter()
                .filter_map(|mut update| serde_json::from_value::<Message>(update.get_mut("message")?.take()).ok())
                .filter_map(inbound)
                .collect();
            Ok(Batch { messages, cursor: next.or_else(|| cursor.map(str::to_owned)) })
        })
    }

    /// Plain text: no `parse_mode`, so nothing in a reply is read as markup.
    fn send<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            self.call(token, "sendMessage", json!({ "chat_id": chat(chat_id), "text": text })).await.map(drop)
        })
    }

    fn edits(&self) -> bool {
        true
    }

    fn sends_files(&self) -> bool {
        true
    }

    /// `sendDocument`, so the file arrives as the file it is, whatever its type. A file over
    /// [`MAX_FILE_OUT_BYTES`] is refused here, before anything is sent.
    fn send_file<'a>(&'a self, token: &'a str, chat_id: &'a str, file: FileOut<'a>) -> BoxFut<'a, ()> {
        Box::pin(async move {
            if file.bytes.len() as u64 > MAX_FILE_OUT_BYTES {
                return Err(too_large(MAX_FILE_OUT_BYTES));
            }
            let (boundary, body) = document_form(chat_id, &file);
            let kind = format!("multipart/form-data; boundary={boundary}");
            self.request(token, "sendDocument", |post| post.header(reqwest::header::CONTENT_TYPE, kind).body(body)).await.map(drop)
        })
    }

    /// The id is Telegram's `message_id`, which is unique within the chat.
    fn send_returning_id<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, Option<String>> {
        Box::pin(async move {
            let sent = self.call(token, "sendMessage", json!({ "chat_id": chat(chat_id), "text": text })).await?;
            Ok(sent.get("message_id").and_then(Value::as_i64).map(|id| id.to_string()))
        })
    }

    /// Plain text, as `send` is.
    fn edit<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let body = json!({ "chat_id": chat(chat_id), "message_id": sent_id(message_id)?, "text": text });
            self.call(token, "editMessageText", body).await.map(drop)
        })
    }

    fn delete<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            let body = json!({ "chat_id": chat(chat_id), "message_id": sent_id(message_id)? });
            self.call(token, "deleteMessage", body).await.map(drop)
        })
    }

    fn typing<'a>(&'a self, token: &'a str, chat_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            self.call(token, "sendChatAction", json!({ "chat_id": chat(chat_id), "action": "typing" })).await.map(drop)
        })
    }

    /// One emoji reaction on the message. Setting it again changes nothing.
    fn received<'a>(&'a self, token: &'a str, chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move {
            // `inbound` made the id as `<chat>:<message>`; one of another chat is not reacted to.
            let message = message_id
                .strip_prefix(chat_id)
                .and_then(|rest| rest.strip_prefix(':'))
                .and_then(|id| id.parse::<i64>().ok())
                .ok_or_else(|| ChannelError::Transient("not a Telegram message id".into()))?;
            let body = json!({
                "chat_id": chat(chat_id),
                "message_id": message,
                "reaction": [{ "type": "emoji", "emoji": RECEIVED_EMOJI }],
            });
            self.call(token, "setMessageReaction", body).await.map(drop)
        })
    }

    /// `getFile` for where the file is, then the file. The size is checked against `max_bytes` three times:
    /// as the sender's app declared it, as Telegram declares it, and as the bytes arrive.
    fn fetch<'a>(&'a self, token: &'a str, attachment: &'a Attachment, max_bytes: u64) -> BoxFut<'a, Vec<u8>> {
        Box::pin(async move {
            if attachment.size.is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            let found: Found = decode(self.call(token, "getFile", json!({ "file_id": attachment.id })).await?, "getFile")?;
            if found.file_size.is_some_and(|size| size > max_bytes) {
                return Err(too_large(max_bytes));
            }
            let path = found.file_path.filter(|path| file_path_ok(path)).ok_or_else(|| unexpected("getFile"))?;
            self.download(token, &path, max_bytes).await
        })
    }
}

/// The `multipart/form-data` body of a `sendDocument` call, and its boundary: 128 random bits, so nothing in
/// the file can be taken for it. Written here because reqwest is built without its `multipart` feature.
///
/// The name and type came out of a run. In the part's headers the name loses its quotes, backslashes and
/// control characters, and a type that is not a bare `type/subtype` becomes `application/octet-stream`, so
/// neither can end its line and start a header or a part of its own.
fn document_form(chat_id: &str, file: &FileOut<'_>) -> (String, Vec<u8>) {
    let random: [u8; 16] = rand::random();
    let boundary = random.iter().fold(String::from("mini-"), |mut boundary, byte| {
        boundary.push_str(&format!("{byte:02x}"));
        boundary
    });
    let plain = |text: &str| text.chars().map(|c| if c.is_control() || matches!(c, '"' | '\\') { '_' } else { c }).collect::<String>();
    let mime = if is_media_type(file.mime) { file.mime } else { "application/octet-stream" };
    let mut body = Vec::with_capacity(file.bytes.len() + 512);
    let mut field = |name: &str, value: &str| {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes());
    };
    field("chat_id", &plain(chat_id));
    if let Some(caption) = file.caption {
        field("caption", &caption.chars().take(MAX_CAPTION_CHARS).collect::<String>());
    }
    let name = plain(file.name);
    body.extend_from_slice(
        format!("--{boundary}\r\nContent-Disposition: form-data; name=\"document\"; filename=\"{name}\"\r\nContent-Type: {mime}\r\n\r\n").as_bytes(),
    );
    body.extend_from_slice(file.bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    (boundary, body)
}

/// An id `send_returning_id` returned: Telegram's `message_id`, a number.
fn sent_id(message_id: &str) -> Result<i64, ChannelError> {
    message_id.parse().map_err(|_| ChannelError::Transient("not a Telegram message id".into()))
}

fn too_large(max_bytes: u64) -> ChannelError {
    ChannelError::Transient(format!("the Telegram file is larger than {max_bytes} bytes"))
}

/// Whether a `file_path` from `getFile` is a plain relative path (`photos/file_7.jpg`) that can be put after
/// `/file/bot<token>/` and stay under it: no empty, `.` or `..` part, and nothing but letters, digits, `_`,
/// `-` and `.` in a part, so no `%`, `\`, `?` or `#` either.
fn file_path_ok(path: &str) -> bool {
    let plain = |part: &str| {
        !part.is_empty() && part != "." && part != ".." && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
    };
    path.len() <= MAX_FILE_PATH && path.split('/').all(plain)
}

/// Telegram chat ids are integers; send them as such, and anything else as the string it is.
fn chat(chat_id: &str) -> Value {
    chat_id.parse::<i64>().map_or_else(|_| json!(chat_id), |id| json!(id))
}

fn redact(text: &str, token: &str) -> String {
    if token.is_empty() {
        return text.to_owned();
    }
    text.replace(token, "[token]")
}

fn decode<T: serde::de::DeserializeOwned>(result: Value, method: &str) -> Result<T, ChannelError> {
    serde_json::from_value(result).map_err(|_| unexpected(method))
}

fn unexpected(method: &str) -> ChannelError {
    ChannelError::Transient(format!("Telegram {method} returned an unexpected result"))
}

/// A message with a sender and text, or a file, becomes an `Inbound`; anything else is skipped. A file's
/// caption is its text.
fn inbound(message: Message) -> Option<Inbound> {
    let from = message.from?;
    // One file a message: a photo's last size is its largest, and a GIF is an animation that older
    // clients are also sent as a document, so the animation is looked at first.
    let attachments: Vec<Attachment> = [
        (AttachmentKind::Image, message.photo.into_iter().last()),
        (AttachmentKind::Video, message.animation),
        (AttachmentKind::File, message.document),
        (AttachmentKind::Video, message.video),
        (AttachmentKind::Video, message.video_note),
        (AttachmentKind::Audio, message.audio),
        (AttachmentKind::Audio, message.voice),
        (AttachmentKind::Image, message.sticker),
    ]
    .into_iter()
    .find_map(|(kind, file)| file.map(|file| Attachment { kind, name: file.file_name, mime: file.mime_type, size: file.file_size, id: file.file_id }))
    .into_iter()
    .collect();
    let text = match message.text {
        Some(text) => text,
        None if attachments.is_empty() => return None,
        None => message.caption.unwrap_or_default(),
    };
    let name = [from.first_name, from.last_name].into_iter().flatten().filter(|part| !part.is_empty()).collect::<Vec<_>>().join(" ");
    Some(Inbound {
        message_id: format!("{}:{}", message.chat.id, message.message_id),
        chat_id: message.chat.id.to_string(),
        private: message.chat.kind == "private",
        sender: Sender { id: from.id.to_string(), handle: from.username, name: (!name.is_empty()).then_some(name) },
        text,
        sent_at_ms: message.date.and_then(|seconds| seconds.checked_mul(1000)),
        attachments,
    })
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Reply {
    ok: bool,
    result: Value,
    description: Option<String>,
    error_code: Option<u16>,
    parameters: Parameters,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Parameters {
    retry_after: Option<u64>,
}

#[derive(Deserialize)]
struct Me {
    username: Option<String>,
    first_name: Option<String>,
}

#[derive(Deserialize)]
struct Message {
    message_id: i64,
    /// Unix seconds.
    #[serde(default)]
    date: Option<i64>,
    chat: Chat,
    from: Option<User>,
    text: Option<String>,
    caption: Option<String>,
    #[serde(default)]
    photo: Vec<File>,
    animation: Option<File>,
    document: Option<File>,
    video: Option<File>,
    video_note: Option<File>,
    audio: Option<File>,
    voice: Option<File>,
    sticker: Option<File>,
}

/// What every kind of file in a message has in common (a `PhotoSize`, a `Document`, a `Voice`).
#[derive(Deserialize)]
struct File {
    file_id: String,
    file_name: Option<String>,
    mime_type: Option<String>,
    file_size: Option<u64>,
}

/// What `getFile` says of a file: where to download it, when it can be, and how large it is.
#[derive(Deserialize)]
struct Found {
    file_path: Option<String>,
    file_size: Option<u64>,
}

#[derive(Deserialize)]
struct Chat {
    id: i64,
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Deserialize)]
struct User {
    id: i64,
    username: Option<String>,
    first_name: Option<String>,
    last_name: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::super::adapter::CredentialField;
    use super::*;
    use axum::{body::{Body, Bytes}, extract::{Path, State}, http::{HeaderMap, StatusCode}, response::Response, routing::{get, post}, Json, Router};
    use std::{collections::HashMap, sync::{Arc, Mutex}};

    const TOKEN: &str = "123456789:AAH-secret_bot_token_value";

    /// A stand-in Bot API: canned `(status, body)` per method, and a record of every call.
    #[derive(Clone, Default)]
    struct Fake {
        replies: Arc<Mutex<HashMap<&'static str, (u16, Value)>>>,
        calls: Arc<Mutex<Vec<(String, String, Value)>>>,
        /// What a download answers, and the `(bot, path)` of every download asked for.
        download: Arc<Mutex<Download>>,
        downloads: Arc<Mutex<Vec<(String, String)>>>,
    }

    /// What `GET /file/bot<token>/<path>` answers.
    #[derive(Clone, Default)]
    enum Download {
        #[default]
        Missing,
        /// The bytes, with their length declared.
        Whole(Vec<u8>),
        /// No length declared, and no end: the same chunk for as long as anyone reads.
        Endless,
        /// A failure whose body repeats the address it was asked for, token and all.
        Failing,
    }

    impl Fake {
        fn reply(&self, method: &'static str, status: u16, body: Value) -> &Self {
            self.replies.lock().unwrap().insert(method, (status, body));
            self
        }

        /// The body of the only call made to `method`, after checking the token went in the path.
        fn body(&self, method: &str) -> Value {
            let calls = self.calls.lock().unwrap();
            let mut found = calls.iter().filter(|(_, m, _)| m == method);
            let (bot, _, body) = found.next().unwrap_or_else(|| panic!("no call to {method}"));
            assert_eq!(bot, &format!("bot{TOKEN}"));
            assert!(found.next().is_none(), "more than one call to {method}");
            body.clone()
        }

        async fn serve(&self) -> Telegram {
            async fn handle(
                State(fake): State<Fake>,
                Path((bot, method)): Path<(String, String)>,
                headers: HeaderMap,
                body: Bytes,
            ) -> (StatusCode, Json<Value>) {
                // A JSON call is recorded as its body; an upload as its content type and its body as text.
                let kind = headers.get("content-type").and_then(|value| value.to_str().ok()).unwrap_or("").to_owned();
                let body = if kind.starts_with("multipart/") {
                    json!({ "contentType": kind, "body": String::from_utf8_lossy(&body) })
                } else {
                    serde_json::from_slice(&body).unwrap_or(Value::Null)
                };
                fake.calls.lock().unwrap().push((bot, method.clone(), body));
                let (status, reply) = fake
                    .replies
                    .lock()
                    .unwrap()
                    .get(method.as_str())
                    .cloned()
                    .unwrap_or((500, json!({ "ok": false, "description": "no canned reply" })));
                (StatusCode::from_u16(status).unwrap(), Json(reply))
            }
            async fn download(State(fake): State<Fake>, Path((bot, path)): Path<(String, String)>) -> Response {
                fake.downloads.lock().unwrap().push((bot.clone(), path.clone()));
                let answer = fake.download.lock().unwrap().clone();
                let (status, body) = match answer {
                    Download::Missing => (404, Body::empty()),
                    Download::Whole(bytes) => (200, Body::from(bytes)),
                    Download::Endless => {
                        let chunk = Ok::<_, std::convert::Infallible>(Bytes::from(vec![7u8; 64 * 1024]));
                        (200, Body::from_stream(futures_util::stream::repeat(chunk)))
                    }
                    Download::Failing => (500, Body::from(format!("cannot serve /file/{bot}/{path}"))),
                };
                Response::builder().status(status).body(body).unwrap()
            }
            let app = Router::new()
                .route("/{bot}/{method}", post(handle))
                .route("/file/{bot}/{*path}", get(download))
                .with_state(self.clone());
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
            Telegram::with_base(&base)
        }
    }

    fn ok(result: Value) -> Value {
        json!({ "ok": true, "result": result })
    }

    fn text_update(update_id: i64, chat_id: i64, kind: &str, message_id: i64, text: &str) -> Value {
        json!({
            "update_id": update_id,
            "message": {
                "message_id": message_id,
                "date": 1,
                "chat": { "id": chat_id, "type": kind },
                "from": { "id": 77, "is_bot": false, "first_name": "Ada", "last_name": "Byron", "username": "ada" },
                "text": text,
            }
        })
    }

    #[test]
    fn adapter_constants() {
        let telegram = Telegram::new();
        assert_eq!(telegram.id(), "telegram");
        assert_eq!(telegram.name(), "Telegram");
        assert_eq!(telegram.max_text(), 4096);
        // What Settings shows: one bot token, where to get it, and what the pairing row calls an account's id.
        assert_eq!(telegram.credentials(), [CredentialField { key: "token", label: "Bot token", help: "" }]);
        assert_eq!(telegram.setup_help(), "Create a bot with @BotFather in Telegram and paste its token here.");
        assert_eq!(telegram.account_label(), "Telegram ID");
        assert_eq!(telegram.unavailable(), None);
        assert_eq!(telegram.base, "https://api.telegram.org");
        assert_eq!(REQUEST_TIMEOUT, Duration::from_secs(40));
    }

    #[tokio::test]
    async fn identify_returns_the_bots_username() {
        let fake = Fake::default();
        fake.reply("getMe", 200, ok(json!({ "id": 1, "is_bot": true, "first_name": "Mini", "username": "mini_bot" })));
        let telegram = fake.serve().await;
        assert_eq!(telegram.identify(TOKEN).await, Ok(Identity { handle: "mini_bot".into() }));
        fake.body("getMe");
    }

    #[tokio::test]
    async fn poll_sends_timeout_allowed_updates_and_offset() {
        let fake = Fake::default();
        fake.reply("getUpdates", 200, ok(json!([])));
        let telegram = fake.serve().await;
        let batch = telegram.poll(TOKEN, Some("42")).await.unwrap();
        assert_eq!(fake.body("getUpdates"), json!({ "timeout": 25, "allowed_updates": ["message"], "offset": 42 }));
        // Nothing arrived: the cursor to use next is the one we had.
        assert_eq!(batch, Batch { messages: vec![], cursor: Some("42".into()) });
    }

    #[tokio::test]
    async fn first_poll_sends_no_offset() {
        let fake = Fake::default();
        fake.reply("getUpdates", 200, ok(json!([])));
        let telegram = fake.serve().await;
        let batch = telegram.poll(TOKEN, None).await.unwrap();
        assert_eq!(fake.body("getUpdates"), json!({ "timeout": 25, "allowed_updates": ["message"] }));
        assert_eq!(batch.cursor, None);
    }

    #[tokio::test]
    async fn an_unreadable_cursor_is_not_sent() {
        let fake = Fake::default();
        fake.reply("getUpdates", 200, ok(json!([])));
        let telegram = fake.serve().await;
        telegram.poll(TOKEN, Some("not-a-number")).await.unwrap();
        assert!(fake.body("getUpdates").get("offset").is_none());
    }

    #[tokio::test]
    async fn poll_maps_messages_and_advances_the_cursor_past_the_highest_update() {
        let fake = Fake::default();
        fake.reply(
            "getUpdates",
            200,
            ok(json!([
                text_update(11, 500, "private", 3, "hello"),
                // A photo: no text. Skipped, but it carries the highest update_id.
                { "update_id": 13, "message": { "message_id": 5, "chat": { "id": 500, "type": "private" }, "from": { "id": 77, "first_name": "Ada" }, "photo": [] } },
                text_update(12, -900, "supergroup", 4, "group chatter"),
                // Not a message at all, and one whose shape we cannot read: both skipped.
                { "update_id": 9 },
                { "update_id": 10, "message": { "message_id": "x" } },
            ])),
        );
        let telegram = fake.serve().await;
        let batch = telegram.poll(TOKEN, Some("9")).await.unwrap();
        assert_eq!(batch.cursor.as_deref(), Some("14"));
        assert_eq!(
            batch.messages,
            vec![
                Inbound {
                    message_id: "500:3".into(),
                    chat_id: "500".into(),
                    private: true,
                    sender: Sender { id: "77".into(), handle: Some("ada".into()), name: Some("Ada Byron".into()) },
                    text: "hello".into(),
                    sent_at_ms: Some(1_000),
                    attachments: Vec::new(),
                },
                Inbound {
                    message_id: "-900:4".into(),
                    chat_id: "-900".into(),
                    private: false,
                    sender: Sender { id: "77".into(), handle: Some("ada".into()), name: Some("Ada Byron".into()) },
                    text: "group chatter".into(),
                    sent_at_ms: Some(1_000),
                    attachments: Vec::new(),
                },
            ]
        );
    }

    #[tokio::test]
    async fn an_unreadable_update_is_skipped_and_the_cursor_moves_past_it() {
        let fake = Fake::default();
        fake.reply(
            "getUpdates",
            200,
            ok(json!([
                text_update(20, 500, "private", 3, "before"),
                // Not an update Mini can read: no id, an id of the wrong type, not an object. With an id, the cursor passes it.
                { "message": { "message_id": 9 } },
                { "update_id": "21" },
                "nonsense",
                { "update_id": 23, "message": "nonsense" },
                text_update(22, 500, "private", 4, "after"),
            ])),
        );
        let telegram = fake.serve().await;
        let batch = telegram.poll(TOKEN, Some("20")).await.expect("one unreadable update must not fail the batch");
        assert_eq!(batch.messages.iter().map(|message| message.text.as_str()).collect::<Vec<_>>(), vec!["before", "after"]);
        assert_eq!(batch.cursor.as_deref(), Some("24"));
    }

    #[tokio::test]
    async fn a_message_carries_the_time_it_was_sent_when_telegram_gives_one() {
        let fake = Fake::default();
        let mut dated = text_update(1, 500, "private", 3, "dated");
        dated["message"]["date"] = json!(1_796_895_005);
        let mut undated = text_update(2, 500, "private", 4, "undated");
        undated["message"].as_object_mut().unwrap().remove("date");
        fake.reply("getUpdates", 200, ok(json!([dated, undated])));
        let telegram = fake.serve().await;
        let batch = telegram.poll(TOKEN, None).await.unwrap();
        assert_eq!(batch.messages.iter().map(|message| message.sent_at_ms).collect::<Vec<_>>(), vec![Some(1_796_895_005_000), None]);
    }

    #[tokio::test]
    async fn a_retry_after_is_at_most_five_minutes() {
        let fake = Fake::default();
        fake.reply("sendMessage", 429, json!({ "ok": false, "error_code": 429, "parameters": { "retry_after": 86_400 } }));
        let telegram = fake.serve().await;
        assert_eq!(telegram.send(TOKEN, "500", "hi").await, Err(ChannelError::RateLimited { retry_after: Duration::from_secs(300) }));
    }

    #[tokio::test]
    async fn a_sender_without_username_or_last_name_still_maps() {
        let fake = Fake::default();
        fake.reply(
            "getUpdates",
            200,
            ok(json!([{ "update_id": 1, "message": { "message_id": 2, "chat": { "id": 5, "type": "private" }, "from": { "id": 6, "first_name": "Ada" }, "text": "hi" } }])),
        );
        let telegram = fake.serve().await;
        let batch = telegram.poll(TOKEN, None).await.unwrap();
        assert_eq!(batch.messages[0].sender, Sender { id: "6".into(), handle: None, name: Some("Ada".into()) });
    }

    #[tokio::test]
    async fn send_is_plain_text_with_no_parse_mode() {
        let fake = Fake::default();
        fake.reply("sendMessage", 200, ok(json!({ "message_id": 9 })));
        let telegram = fake.serve().await;
        telegram.send(TOKEN, "500", "*not* _markup_ <b>").await.unwrap();
        let body = fake.body("sendMessage");
        assert_eq!(body, json!({ "chat_id": 500, "text": "*not* _markup_ <b>" }));
        assert!(body.get("parse_mode").is_none());
    }

    #[tokio::test]
    async fn typing_sends_the_typing_chat_action() {
        let fake = Fake::default();
        fake.reply("sendChatAction", 200, ok(json!(true)));
        let telegram = fake.serve().await;
        telegram.typing(TOKEN, "500").await.unwrap();
        assert_eq!(fake.body("sendChatAction"), json!({ "chat_id": 500, "action": "typing" }));
    }

    #[tokio::test]
    async fn http_401_and_404_are_unauthorized() {
        for status in [401, 404] {
            let fake = Fake::default();
            let body = json!({ "ok": false, "error_code": status, "description": "Unauthorized" });
            fake.reply("getMe", status, body.clone()).reply("getUpdates", status, body);
            let telegram = fake.serve().await;
            assert_eq!(telegram.identify(TOKEN).await, Err(ChannelError::Unauthorized));
            assert_eq!(telegram.poll(TOKEN, None).await, Err(ChannelError::Unauthorized));
        }
    }

    #[tokio::test]
    async fn http_429_is_rate_limited_with_the_servers_retry_after() {
        let fake = Fake::default();
        fake.reply(
            "sendMessage",
            429,
            json!({ "ok": false, "error_code": 429, "description": "Too Many Requests: retry after 17", "parameters": { "retry_after": 17 } }),
        );
        fake.reply("sendChatAction", 429, json!({ "ok": false, "error_code": 429 }));
        let telegram = fake.serve().await;
        assert_eq!(
            telegram.send(TOKEN, "500", "hi").await,
            Err(ChannelError::RateLimited { retry_after: Duration::from_secs(17) })
        );
        assert_eq!(telegram.typing(TOKEN, "500").await, Err(ChannelError::RateLimited { retry_after: DEFAULT_RETRY }));
    }

    #[tokio::test]
    async fn other_failures_are_transient_with_the_token_redacted() {
        let fake = Fake::default();
        // A server that echoes the request path, token and all, in its description.
        fake.reply(
            "sendMessage",
            400,
            json!({ "ok": false, "error_code": 400, "description": format!("Bad Request: chat not found at /bot{TOKEN}/sendMessage") }),
        );
        fake.reply("getMe", 502, json!("bad gateway"));
        fake.reply("getUpdates", 200, json!({ "ok": false, "error_code": 500, "description": "Internal" }));
        let telegram = fake.serve().await;

        let Err(ChannelError::Transient(message)) = telegram.send(TOKEN, "500", "hi").await else {
            panic!("expected Transient");
        };
        assert!(message.contains("chat not found") && message.contains("400"), "{message}");
        assert!(!message.contains(TOKEN) && !message.contains("AAH-secret"), "{message}");

        let Err(ChannelError::Transient(message)) = telegram.identify(TOKEN).await else {
            panic!("expected Transient");
        };
        assert!(message.contains("502"), "{message}");

        assert!(matches!(telegram.poll(TOKEN, None).await, Err(ChannelError::Transient(_))));
    }

    fn media_update(update_id: i64, message_id: i64, media: Value) -> Value {
        let mut update = text_update(update_id, 500, "private", message_id, "");
        let message = update["message"].as_object_mut().unwrap();
        message.remove("text");
        message.extend(media.as_object().unwrap().clone());
        update
    }

    #[tokio::test]
    async fn poll_reads_a_file_with_its_caption_as_an_attachment() {
        let fake = Fake::default();
        fake.reply(
            "getUpdates",
            200,
            ok(json!([
                // A photo comes in several sizes: the last is the largest, and the one named.
                media_update(1, 1, json!({ "photo": [{ "file_id": "small", "file_size": 900 }, { "file_id": "large", "file_size": 90_000 }] })),
                media_update(2, 2, json!({ "caption": "the contract", "document": { "file_id": "doc", "file_name": "contract.pdf", "mime_type": "application/pdf", "file_size": 12_345 } })),
                media_update(3, 3, json!({ "voice": { "file_id": "voice", "mime_type": "audio/ogg" } })),
                // A GIF is an animation and, for older clients, the same file again as a document.
                media_update(4, 4, json!({ "animation": { "file_id": "gif", "mime_type": "video/mp4" }, "document": { "file_id": "gif", "mime_type": "video/mp4" } })),
                // Neither text nor a file (a location): still skipped.
                media_update(5, 5, json!({ "location": { "latitude": 1.0, "longitude": 2.0 } })),
                // A file whose shape cannot be read: the message is skipped, not half-read.
                media_update(6, 6, json!({ "caption": "run this", "document": { "file_id": 7 } })),
            ])),
        );
        let telegram = fake.serve().await;
        let batch = telegram.poll(TOKEN, None).await.unwrap();
        assert_eq!(batch.cursor.as_deref(), Some("7"));
        let read: Vec<(&str, &str, &[Attachment])> =
            batch.messages.iter().map(|message| (message.message_id.as_str(), message.text.as_str(), message.attachments.as_slice())).collect();
        assert_eq!(
            read,
            vec![
                ("500:1", "", &[Attachment { kind: AttachmentKind::Image, size: Some(90_000), id: "large".into(), ..Default::default() }][..]),
                (
                    "500:2",
                    "the contract",
                    &[Attachment {
                        kind: AttachmentKind::File,
                        name: Some("contract.pdf".into()),
                        mime: Some("application/pdf".into()),
                        size: Some(12_345),
                        id: "doc".into(),
                    }][..],
                ),
                ("500:3", "", &[Attachment { kind: AttachmentKind::Audio, mime: Some("audio/ogg".into()), id: "voice".into(), ..Default::default() }][..]),
                ("500:4", "", &[Attachment { kind: AttachmentKind::Video, mime: Some("video/mp4".into()), id: "gif".into(), ..Default::default() }][..]),
            ]
        );
        assert!(batch.messages.iter().all(|message| message.private && message.sender.id == "77"));
    }

    #[tokio::test]
    async fn an_ok_reply_with_the_wrong_shape_is_transient() {
        let fake = Fake::default();
        fake.reply("getUpdates", 200, ok(json!({ "not": "a list" })));
        let telegram = fake.serve().await;
        assert!(matches!(telegram.poll(TOKEN, None).await, Err(ChannelError::Transient(_))));
    }

    #[tokio::test]
    async fn an_error_from_a_closed_port_does_not_contain_the_token() {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let telegram = Telegram::with_base(&format!("http://127.0.0.1:{port}"));
        for result in [
            telegram.identify(TOKEN).await.map(drop),
            telegram.poll(TOKEN, None).await.map(drop),
            telegram.send(TOKEN, "500", "hi").await,
            telegram.typing(TOKEN, "500").await,
        ] {
            let error = result.unwrap_err();
            assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
            for rendered in [error.to_string(), format!("{error:?}")] {
                assert!(!rendered.contains(TOKEN) && !rendered.contains("AAH-secret"), "{rendered}");
                assert!(!rendered.contains("/bot"), "{rendered}");
            }
        }
    }

    #[tokio::test]
    async fn received_sets_one_reaction_on_the_message() {
        let fake = Fake::default();
        fake.reply("setMessageReaction", 200, ok(json!(true)));
        let telegram = fake.serve().await;
        // The bridge hands back the `message_id` the adapter made: `<chat>:<message>`.
        telegram.received(TOKEN, "500", "500:42").await.unwrap();
        assert_eq!(
            fake.body("setMessageReaction"),
            json!({ "chat_id": 500, "message_id": 42, "reaction": [{ "type": "emoji", "emoji": "\u{1f440}" }] })
        );
    }

    #[tokio::test]
    async fn received_asks_nothing_for_an_id_that_is_not_one_of_the_chats() {
        let fake = Fake::default();
        let telegram = fake.serve().await;
        for id in ["42", "501:42", "500:", "500:x", ""] {
            assert!(matches!(telegram.received(TOKEN, "500", id).await, Err(ChannelError::Transient(_))), "{id}");
        }
        assert!(fake.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_refused_reaction_is_an_error_without_the_token() {
        let fake = Fake::default();
        fake.reply("setMessageReaction", 400, json!({ "ok": false, "error_code": 400, "description": format!("Bad Request: REACTION_INVALID at /bot{TOKEN}/") }));
        let telegram = fake.serve().await;
        let error = telegram.received(TOKEN, "500", "500:42").await.unwrap_err();
        assert!(error.to_string().contains("REACTION_INVALID"), "{error}");
        assert!(!error.to_string().contains(TOKEN) && !error.to_string().contains("AAH-secret"), "{error}");
    }

    #[tokio::test]
    async fn a_sent_messages_id_comes_back_and_edits_and_deletes_it() {
        let fake = Fake::default();
        fake.reply("sendMessage", 200, ok(json!({ "message_id": 77, "chat": { "id": 500 } })));
        fake.reply("editMessageText", 200, ok(json!({ "message_id": 77 })));
        fake.reply("deleteMessage", 200, ok(json!(true)));
        let telegram = fake.serve().await;
        assert!(telegram.edits());
        let id = telegram.send_returning_id(TOKEN, "500", "Still working").await.unwrap();
        assert_eq!(id.as_deref(), Some("77"));
        assert_eq!(fake.body("sendMessage"), json!({ "chat_id": 500, "text": "Still working" }));
        // Plain text, as `send` is: no `parse_mode`.
        telegram.edit(TOKEN, "500", "77", "*3* steps").await.unwrap();
        assert_eq!(fake.body("editMessageText"), json!({ "chat_id": 500, "message_id": 77, "text": "*3* steps" }));
        telegram.delete(TOKEN, "500", "77").await.unwrap();
        assert_eq!(fake.body("deleteMessage"), json!({ "chat_id": 500, "message_id": 77 }));
    }

    #[tokio::test]
    async fn an_edit_of_something_that_is_not_a_message_id_asks_nothing_and_a_refused_one_keeps_the_token_out() {
        let fake = Fake::default();
        fake.reply("editMessageText", 400, json!({ "ok": false, "error_code": 400, "description": format!("Bad Request: message can't be edited at /bot{TOKEN}/") }));
        let telegram = fake.serve().await;
        for id in ["", "x", "500:77", "7 7"] {
            assert!(matches!(telegram.edit(TOKEN, "500", id, "text").await, Err(ChannelError::Transient(_))), "{id}");
            assert!(matches!(telegram.delete(TOKEN, "500", id).await, Err(ChannelError::Transient(_))), "{id}");
        }
        assert!(fake.calls.lock().unwrap().is_empty());
        let error = telegram.edit(TOKEN, "500", "77", "text").await.unwrap_err();
        assert!(error.to_string().contains("can't be edited"), "{error}");
        assert!(!error.to_string().contains(TOKEN) && !error.to_string().contains("AAH-secret"), "{error}");
        // A reply with no id in it: the message was sent, and cannot be edited.
        fake.reply("sendMessage", 200, ok(json!(true)));
        assert_eq!(telegram.send_returning_id(TOKEN, "500", "hi").await.unwrap(), None);
    }

    /// The boundary and the body of the one upload made to `method`.
    fn upload(fake: &Fake, method: &str) -> (String, String) {
        let call = fake.body(method);
        let boundary = call["contentType"].as_str().unwrap().strip_prefix("multipart/form-data; boundary=").unwrap().to_owned();
        (boundary, call["body"].as_str().unwrap().to_owned())
    }

    #[tokio::test]
    async fn send_file_uploads_the_document_with_its_name_type_and_caption() {
        let fake = Fake::default();
        fake.reply("sendDocument", 200, ok(json!({ "message_id": 78 })));
        let telegram = fake.serve().await;
        assert!(telegram.sends_files());
        let file = FileOut { name: "notes.md", mime: "text/markdown", bytes: b"# notes\r\nline two", caption: Some("as asked") };
        telegram.send_file(TOKEN, "500", file).await.unwrap();
        let (boundary, body) = upload(&fake, "sendDocument");
        assert!(boundary.len() >= 32 && boundary.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'), "{boundary}");
        let expected = format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"chat_id\"\r\n\r\n500\r\n\
             --{boundary}\r\nContent-Disposition: form-data; name=\"caption\"\r\n\r\nas asked\r\n\
             --{boundary}\r\nContent-Disposition: form-data; name=\"document\"; filename=\"notes.md\"\r\nContent-Type: text/markdown\r\n\r\n\
             # notes\r\nline two\r\n--{boundary}--\r\n"
        );
        assert_eq!(body, expected);
    }

    #[tokio::test]
    async fn a_file_too_large_for_telegram_is_refused_before_anything_is_sent() {
        let fake = Fake::default();
        let telegram = fake.serve().await;
        let file = |bytes| FileOut { name: "big.bin", mime: "application/octet-stream", bytes, caption: None };
        let bytes = vec![0u8; MAX_FILE_OUT_BYTES as usize + 1];
        let error = telegram.send_file(TOKEN, "500", file(&bytes)).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient(format!("the Telegram file is larger than {MAX_FILE_OUT_BYTES} bytes")));
        assert!(fake.calls.lock().unwrap().is_empty());
        // One byte fewer is sent: it is the stand-in, which takes far less, that refuses it or hangs up.
        let error = telegram.send_file(TOKEN, "500", file(&bytes[1..])).await.unwrap_err();
        assert!(matches!(&error, ChannelError::Transient(why) if why.starts_with("Telegram sendDocument ")), "{error:?}");
    }

    /// The name and type came from a run: neither can add a header or a part of its own.
    #[tokio::test]
    async fn a_file_name_or_type_cannot_reshape_the_upload() {
        let fake = Fake::default();
        fake.reply("sendDocument", 200, ok(json!({ "message_id": 78 })));
        let telegram = fake.serve().await;
        let file = FileOut { name: "a\"\r\nX-Evil: 1\r\n\r\n.txt", mime: "text/plain\r\nX-Evil: 2", bytes: b"x", caption: None };
        telegram.send_file(TOKEN, "500", file).await.unwrap();
        let (boundary, body) = upload(&fake, "sendDocument");
        assert!(!body.contains("\nX-Evil"), "{body}");
        assert!(body.contains("filename=\"a___X-Evil: 1____.txt\"\r\nContent-Type: application/octet-stream\r\n\r\nx\r\n"), "{body}");
        assert!(!body.contains("name=\"caption\""));
        assert_eq!(body.matches(&format!("--{boundary}")).count(), 3, "two parts and the end");
    }

    #[tokio::test]
    async fn a_refused_upload_is_an_error_without_the_token() {
        let fake = Fake::default();
        fake.reply("sendDocument", 413, json!({ "ok": false, "error_code": 413, "description": format!("Request Entity Too Large at /bot{TOKEN}/sendDocument") }));
        let telegram = fake.serve().await;
        let file = FileOut { name: "big.bin", mime: "application/octet-stream", bytes: b"x", caption: None };
        let error = telegram.send_file(TOKEN, "500", file).await.unwrap_err();
        assert!(error.to_string().contains("Too Large"), "{error}");
        assert!(!error.to_string().contains(TOKEN) && !error.to_string().contains("AAH-secret"), "{error}");
        let nowhere = Telegram::with_base("http://127.0.0.1:1");
        let file = FileOut { name: "big.bin", mime: "application/octet-stream", bytes: b"x", caption: None };
        secret_free(&nowhere.send_file(TOKEN, "500", file).await.unwrap_err());
    }

    fn photo(id: &str, size: Option<u64>) -> Attachment {
        Attachment { kind: AttachmentKind::Image, size, id: id.into(), ..Default::default() }
    }

    fn secret_free(error: &ChannelError) {
        for rendered in [error.to_string(), format!("{error:?}")] {
            assert!(!rendered.contains(TOKEN) && !rendered.contains("AAH-secret"), "{rendered}");
            assert!(!rendered.contains("/bot") && !rendered.contains("/file"), "{rendered}");
        }
    }

    #[tokio::test]
    async fn fetch_asks_for_the_files_path_and_downloads_it() {
        let fake = Fake::default();
        fake.reply("getFile", 200, ok(json!({ "file_id": "large", "file_unique_id": "u", "file_size": 5, "file_path": "photos/file_7.jpg" })));
        *fake.download.lock().unwrap() = Download::Whole(b"hello".to_vec());
        let telegram = fake.serve().await;
        assert_eq!(telegram.fetch(TOKEN, &photo("large", Some(5)), 5).await.unwrap(), b"hello");
        assert_eq!(fake.body("getFile"), json!({ "file_id": "large" }));
        assert_eq!(*fake.downloads.lock().unwrap(), [(format!("bot{TOKEN}"), "photos/file_7.jpg".to_owned())]);
    }

    #[tokio::test]
    async fn a_file_declared_larger_than_the_cap_is_refused_before_anything_is_asked() {
        let fake = Fake::default();
        let telegram = fake.serve().await;
        let error = telegram.fetch(TOKEN, &photo("large", Some(1025)), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("the Telegram file is larger than 1024 bytes".into()));
        assert!(fake.calls.lock().unwrap().is_empty() && fake.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_file_telegram_says_is_larger_than_the_cap_is_not_downloaded() {
        let fake = Fake::default();
        fake.reply("getFile", 200, ok(json!({ "file_id": "large", "file_size": 1025, "file_path": "photos/file_7.jpg" })));
        *fake.download.lock().unwrap() = Download::Whole(vec![0; 1025]);
        let telegram = fake.serve().await;
        // The sender's app said nothing about the size, or said less than the truth.
        for said in [None, Some(10)] {
            let error = telegram.fetch(TOKEN, &photo("large", said), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("the Telegram file is larger than 1024 bytes".into()));
        }
        assert!(fake.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_download_longer_than_the_cap_is_refused_without_reading_it_all() {
        let fake = Fake::default();
        fake.reply("getFile", 200, ok(json!({ "file_id": "large", "file_path": "documents/file_1.bin" })));
        let telegram = fake.serve().await;
        // The length is declared, and is over the cap: refused on the headers.
        *fake.download.lock().unwrap() = Download::Whole(vec![0; 1025]);
        let error = telegram.fetch(TOKEN, &photo("large", None), 1024).await.unwrap_err();
        assert_eq!(error, ChannelError::Transient("the Telegram file is larger than 1024 bytes".into()));
        // No length is declared and the body never ends: reading stops once it passes the cap, so this returns.
        *fake.download.lock().unwrap() = Download::Endless;
        let error = tokio::time::timeout(Duration::from_secs(10), telegram.fetch(TOKEN, &photo("large", None), 100_000)).await.unwrap().unwrap_err();
        assert_eq!(error, ChannelError::Transient("the Telegram file is larger than 100000 bytes".into()));
        // Exactly the cap is allowed.
        *fake.download.lock().unwrap() = Download::Whole(vec![1; 1024]);
        assert_eq!(telegram.fetch(TOKEN, &photo("large", None), 1024).await.unwrap().len(), 1024);
    }

    #[tokio::test]
    async fn a_file_path_that_could_leave_the_files_folder_is_refused() {
        let fake = Fake::default();
        *fake.download.lock().unwrap() = Download::Whole(b"x".to_vec());
        let telegram = fake.serve().await;
        for path in ["../getMe", "photos/../../x", "/etc/passwd", "photos//x", "./x", "photos/%2e%2e/x", "photos\\x", "a?b", "a#b", "", "photos/"] {
            fake.reply("getFile", 200, ok(json!({ "file_id": "large", "file_path": path })));
            let error = telegram.fetch(TOKEN, &photo("large", None), 1024).await.unwrap_err();
            assert_eq!(error, ChannelError::Transient("Telegram getFile returned an unexpected result".into()), "{path}");
        }
        // No path at all: Telegram gives none for a file over its own 20 MB limit.
        fake.reply("getFile", 200, ok(json!({ "file_id": "large" })));
        assert!(telegram.fetch(TOKEN, &photo("large", None), 1024).await.is_err());
        assert!(fake.downloads.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn the_token_is_in_no_fetch_error() {
        // A refused `getFile` whose description repeats the address.
        let fake = Fake::default();
        fake.reply("getFile", 400, json!({ "ok": false, "error_code": 400, "description": format!("Bad Request: no file at /bot{TOKEN}/getFile") }));
        let telegram = fake.serve().await;
        let refused = telegram.fetch(TOKEN, &photo("large", None), 1024).await.unwrap_err().to_string();
        assert!(refused.contains("no file at /bot[token]/getFile") && !refused.contains("AAH-secret"), "{refused}");
        // A download that fails, with a body that repeats the address; and one that is not there.
        fake.reply("getFile", 200, ok(json!({ "file_id": "large", "file_path": "photos/file_7.jpg" })));
        for answer in [Download::Failing, Download::Missing] {
            *fake.download.lock().unwrap() = answer;
            let error = telegram.fetch(TOKEN, &photo("large", None), 1024).await.unwrap_err();
            assert!(matches!(error, ChannelError::Transient(_)), "{error:?}");
            secret_free(&error);
        }
        // Too large.
        *fake.download.lock().unwrap() = Download::Endless;
        secret_free(&telegram.fetch(TOKEN, &photo("large", None), 10).await.unwrap_err());
        // Nothing listening at all: the error `reqwest` makes names the address, which is dropped.
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let nowhere = Telegram::with_base(&format!("http://127.0.0.1:{port}"));
        secret_free(&nowhere.fetch(TOKEN, &photo("large", None), 1024).await.unwrap_err());
        secret_free(&nowhere.download(TOKEN, "photos/file_7.jpg", 1024).await.unwrap_err());
        secret_free(&nowhere.received(TOKEN, "500", "500:42").await.unwrap_err());
    }

    #[tokio::test]
    async fn a_token_cannot_reshape_the_request_url() {
        let fake = Fake::default();
        fake.reply("getMe", 200, ok(json!({ "username": "mini_bot" })));
        let telegram = fake.serve().await;
        telegram.identify("1:a/../../x?y#z").await.unwrap();
        let calls = fake.calls.lock().unwrap();
        assert_eq!(calls.len(), 1);
        assert_eq!((calls[0].0.as_str(), calls[0].1.as_str()), ("bot1:a/../../x?y#z", "getMe"));
    }
}
