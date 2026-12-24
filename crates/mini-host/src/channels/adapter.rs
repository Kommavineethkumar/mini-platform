//! The adapter trait every messaging platform implements, and the message types shared with the bridge.
use serde::Serialize;
use std::{collections::BTreeMap, future::Future, pin::Pin, time::Duration};
use zeroize::{Zeroize, Zeroizing};

/// The longest a platform's "retry after" is honoured: a platform (or whoever answers in its place) cannot
/// park a channel for longer by asking.
pub const MAX_RETRY_AFTER: Duration = Duration::from_secs(5 * 60);

/// The one mark every platform that has reactions leaves on a message the agent took: "seen".
pub const RECEIVED_EMOJI: &str = "\u{1f440}";

/// One secret the owner pastes into Settings so the platform lets Mini in: a bot token, an app-level token.
///
/// Settings shows `label` over a masked input and `help` under it. The value is never shown again.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct CredentialField {
    /// Names the value in `PUT /channels/{id}` and in the text the adapter is handed, e.g. `"botToken"`.
    pub key: &'static str,
    /// What the owner calls it, e.g. `"Bot token"`. Errors use it too.
    pub label: &'static str,
    /// One plain line on where to find it. May be empty.
    pub help: &'static str,
}

/// The platform's one credential when [`ChannelAdapter::credentials`] is not overridden.
const ONE_TOKEN: &[CredentialField] = &[CredentialField { key: "token", label: "Bot token", help: "" }];

/// One field of a several-field credential, as an adapter is handed it in `token`.
///
/// `None` when `token` is not that kind of text or has no such field. A platform with one field does not need
/// this: its `token` is the value itself.
pub fn credential(token: &str, key: &str) -> Option<Zeroizing<String>> {
    let mut fields: BTreeMap<String, String> = serde_json::from_str(token).ok()?;
    let found = fields.remove(key).map(Zeroizing::new);
    fields.values_mut().for_each(Zeroize::zeroize);
    found
}

/// Who sent an inbound message, as the platform names them.
///
/// Build it with `..Default::default()`, so a field added later does not break the adapter.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Sender {
    pub id: String,
    pub handle: Option<String>,
    pub name: Option<String>,
}

/// What a file sent in a chat is, as the platform names it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum AttachmentKind {
    Image,
    Audio,
    Video,
    /// Anything else, and anything the platform does not name.
    #[default]
    File,
}

impl AttachmentKind {
    /// The kind a MIME type names: its `image/`, `audio/` or `video/` prefix, and `File` for anything else.
    pub fn from_mime(mime: &str) -> Self {
        let kind = mime.split('/').next().unwrap_or_default().trim();
        match kind.to_ascii_lowercase().as_str() {
            "image" => Self::Image,
            "audio" => Self::Audio,
            "video" => Self::Video,
            _ => Self::File,
        }
    }
}

/// A file that came with a message: what the platform says about it, not its bytes.
///
/// Every field was chosen by the sender or their app, and none of it is trusted: `name` is never a path.
/// The bytes are fetched only for a connected sender, through [`ChannelAdapter::fetch`], under the
/// agent's caps (DECISIONS.md D64).
///
/// Build it with `..Default::default()`, so a field added later does not break the adapter.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Attachment {
    pub kind: AttachmentKind,
    pub name: Option<String>,
    pub mime: Option<String>,
    /// In bytes, when the platform says.
    pub size: Option<u64>,
    /// The platform's id for the file, which the adapter that made this could fetch it by
    /// ([`ChannelAdapter::fetch`]). Not a secret, and must not be one: never a credential, never a URL that
    /// carries one, and never a path on this computer.
    pub id: String,
}

/// One message from the platform.
///
/// Build it with `..Default::default()`, so a field added later does not break the adapter. The defaults are
/// the safe ones: a message that does not say its chat is private is refused as a group.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Inbound {
    /// Platform id, unique per channel: the de-dup key.
    pub message_id: String,
    /// Where to reply.
    pub chat_id: String,
    /// False for groups; groups are refused.
    pub private: bool,
    pub sender: Sender,
    pub text: String,
    /// When the platform says the message was sent (epoch milliseconds), if it says.
    pub sent_at_ms: Option<i64>,
    /// The files that came with the message. With one, `text` is its caption and may be empty.
    pub attachments: Vec<Attachment>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Batch {
    pub messages: Vec<Inbound>,
    /// Pass to the next `poll`. `None` means "keep the cursor you have".
    pub cursor: Option<String>,
}

/// The bot's own name, for Settings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub handle: String,
}

/// Where a platform that delivers by webhook must be told to send, for the owner to paste into the
/// platform's own settings. Both values are secrets of a kind (the address lets anyone write to the inbox
/// behind it), so only the owner is shown them and `Debug` prints neither.
#[derive(Clone, PartialEq, Eq)]
pub struct Webhook {
    pub url: String,
    pub verify_token: String,
}

impl std::fmt::Debug for Webhook {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Webhook(..)")
    }
}

/// One file to send to a chat ([`ChannelAdapter::send_file`]).
#[derive(Clone, Copy, PartialEq, Eq)]
pub struct FileOut<'a> {
    /// A file name with no folder in it.
    pub name: &'a str,
    /// `type/subtype`, or `application/octet-stream` when nothing better is known.
    pub mime: &'a str,
    pub bytes: &'a [u8],
    /// Text to show with the file, where the platform has such a thing.
    pub caption: Option<&'a str>,
}

/// The longest file name sent with an upload; a longer one keeps its start and its ending.
pub const MAX_FILE_NAME_CHARS: usize = 200;

/// A file name as a platform is given it, in a part's header or a message: every control character, quote,
/// backslash, path separator and character that reorders or breaks the line becomes `_`, so the name
/// cannot end its quoted string or its line, name a folder, or show an ending it does not have. At most
/// [`MAX_FILE_NAME_CHARS`], and `file` when nothing is left.
pub fn file_name(name: &str) -> String {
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

/// Whether `mime` is a bare `type/subtype` of the characters a media type is made of: nothing that could end a
/// header line or start a parameter.
pub fn is_media_type(mime: &str) -> bool {
    let part = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'+' | b'-' | b'_'));
    mime.len() <= 100 && mime.split_once('/').is_some_and(|(kind, subtype)| part(kind) && part(subtype))
}

/// Never carries the bot token: adapters strip it before building a `Transient`.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum ChannelError {
    /// The platform rejected the token: stop and show an error.
    #[error("the platform rejected the bot token")]
    Unauthorized,
    /// `retry_after` is at most [`MAX_RETRY_AFTER`].
    #[error("rate limited; retry in {}s", retry_after.as_secs())]
    RateLimited { retry_after: Duration },
    /// Back off and retry.
    #[error("{0}")]
    Transient(String),
}

pub type BoxFut<'a, T> = Pin<Box<dyn Future<Output = Result<T, ChannelError>> + Send + 'a>>;

/// One messaging platform. `channels::shipped` lists the ones Mini ships.
///
/// # The `token` argument
///
/// `identify`, `poll`, `send`, `typing`, `received` and `fetch` are handed the channel's credential as one string, shaped by
/// [`credentials`](Self::credentials): for one field it is that field's value; for several it is a JSON
/// object of key to value, read with [`credential`]; for none it is the empty string. It is a secret: it
/// must not reach an error, a log line or a [`ChannelError::Transient`] message.
///
/// # Platforms that hold a connection
///
/// The bridge only ever calls `poll`. A platform that pushes (a gateway WebSocket, a relay) keeps its
/// connection inside the adapter, behind a lock, opens it on the first `identify` or `poll`, and has `poll`
/// hand over what arrived since the last call. See [`poll`](Self::poll) and
/// [`session_ended`](Self::session_ended).
pub trait ChannelAdapter: Send + Sync {
    /// Stable id used in settings keys, routes and `triggerSource`, e.g. `"telegram"`.
    fn id(&self) -> &'static str;
    /// Display name, e.g. `"Telegram"`.
    fn name(&self) -> &'static str;
    /// Longest message the platform accepts, in the unit `text::chunks` counts (UTF-16 code units).
    fn max_text(&self) -> usize;

    /// The secrets the owner must save before the channel can be turned on, in the order Settings asks for
    /// them. Empty for a platform that needs none. The default is one field, `token`, labelled "Bot token".
    fn credentials(&self) -> &'static [CredentialField] {
        ONE_TOKEN
    }

    /// `None` when the platform can run on this computer. Otherwise a short plain reason the owner reads,
    /// with no full stop, e.g. `"Needs macOS"`: the channel is listed, does not run and cannot be turned on.
    ///
    /// Called on every listing and before every poll, so it must be cheap and must not block.
    fn unavailable(&self) -> Option<String> {
        None
    }

    /// Plain text for Settings on how to get the credentials (or, with none, what to allow), one step per
    /// line. No markup. May be empty.
    fn setup_help(&self) -> &'static str {
        ""
    }

    /// What the platform calls [`Sender::id`], e.g. `"Telegram ID"`, `"Phone number"`. The owner compares
    /// it between the chat and Settings before connecting an account.
    fn account_label(&self) -> String {
        format!("{} ID", self.name())
    }

    /// True when the channel is a person's own account, not a bot (iMessage on the owner's Apple ID):
    /// everyone who writes to that person would otherwise get an automatic reply in the person's name.
    ///
    /// The bridge then says nothing at all to a sender who is not connected: no "this bot is private", no
    /// lockout notice, nothing to a wrong code. The one exception is the reply to a message that is itself
    /// a live pairing code. Connected accounts are answered as on any channel. The default is `false`.
    fn silent_to_strangers(&self) -> bool {
        false
    }

    /// Who the credential signs in as. `Unauthorized` when the platform refuses it.
    ///
    /// Called when a credential is saved for a channel that is on (to refuse a wrong one before it is
    /// stored), and again at the start of every session.
    fn identify<'a>(&'a self, token: &'a str) -> BoxFut<'a, Identity>;

    /// The messages that arrived since `cursor`, waiting a while when there are none.
    ///
    /// What the bridge requires:
    /// - **Return in bounded time.** With nothing to report, return `Ok(Batch::default())` within 30
    ///   seconds. Every return, empty or not, is the tick on which the bridge drops pending accounts whose
    ///   time ran out. The bridge gives up on a call after 60 seconds: it drops the future and goes on as if
    ///   it had returned an empty batch.
    /// - **Safe to drop mid-await.** The bridge drops the future, wherever it is waiting, when the channel
    ///   is switched off, reconfigured or forgotten, when the host stops, and at the 60 second limit. Nothing
    ///   may be lost by that: take a message out of the adapter's own buffer only in the step that returns
    ///   it, with no `.await` in between.
    /// - **One call at a time**, never concurrently with another `poll` of the same channel. `send` and
    ///   `typing` do run concurrently with it, from other tasks.
    /// - **`cursor`** is what the last batch returned, saved to disk by the bridge after it has dealt with
    ///   the batch, or `None` at first. `Batch::cursor: None` keeps the saved one. A platform without
    ///   cursors returns `None` always.
    /// - **Repeats are fine.** The bridge remembers the last 512 `message_id`s of a channel and drops a
    ///   message it has seen. Returning a message twice is harmless; never returning it is not.
    /// - **Errors.** `Unauthorized` stops the channel until the owner saves the credential again.
    ///   `RateLimited` waits as long as it says (at most [`MAX_RETRY_AFTER`]). `Transient` is retried after
    ///   2 seconds, doubling to 60.
    fn poll<'a>(&'a self, token: &'a str, cursor: Option<&'a str>) -> BoxFut<'a, Batch>;

    /// Send `text` (at most [`max_text`](Self::max_text) units) to `chat_id`, an [`Inbound::chat_id`].
    fn send<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()>;

    /// Whether a message this adapter sent can be changed afterwards: [`send_returning_id`](Self::send_returning_id)
    /// returns an id and [`edit`](Self::edit) takes it. The default is `false`.
    ///
    /// When `true`, a run that takes long is shown in the chat as one short status message that the bridge
    /// edits as the run goes and removes when the answer comes. When `false`, the chat sees "typing" and
    /// nothing else until the answer.
    fn edits(&self) -> bool {
        false
    }

    /// [`send`](Self::send), returning the id the platform gave the message, for [`edit`](Self::edit) and
    /// [`delete`](Self::delete). `None`: the message was sent and cannot be named. The default sends and
    /// returns `None`. The id is the adapter's own: the bridge only hands it back, with the same `chat_id`.
    fn send_returning_id<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, Option<String>> {
        Box::pin(async move { self.send(token, chat_id, text).await.map(|()| None) })
    }

    /// Replace the text of `message_id`, which [`send_returning_id`](Self::send_returning_id) returned for
    /// `chat_id`, with `text` (at most [`max_text`](Self::max_text) units). The default refuses: not supported.
    ///
    /// A courtesy like `typing`: the bridge drops the call after 3 seconds and only logs its error at debug
    /// level, so return one freely, but never with a credential in it.
    fn edit<'a>(&'a self, _token: &'a str, _chat_id: &'a str, _message_id: &'a str, _text: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move { Err(ChannelError::Transient(format!("{} messages cannot be edited: not supported", self.name()))) })
    }

    /// Remove `message_id`, which [`send_returning_id`](Self::send_returning_id) returned for `chat_id`. The
    /// default refuses: not supported, and the bridge then edits the message to a closing word instead.
    fn delete<'a>(&'a self, _token: &'a str, _chat_id: &'a str, _message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async move { Err(ChannelError::Transient(format!("{} messages cannot be deleted: not supported", self.name()))) })
    }

    /// Whether [`send_file`](Self::send_file) works here. The default is `false`: a file a run wrote is
    /// then not read at all, and the chat is told its name and that it waits in Mini.
    fn sends_files(&self) -> bool {
        false
    }

    /// Send one file to `chat_id` as a document. The default refuses: not supported.
    ///
    /// The bridge calls it after the text of an answer, once for each file the run wrote (at most 5 of at
    /// most 4 MiB each), only for the connected account whose message started the run, and gives up on a
    /// call after 60 seconds. `file` came out of a run: its name and type are plain text already
    /// ([`is_media_type`] holds for the type), but put neither into a header or an address unescaped. An
    /// error names the file in the chat as waiting in Mini; never put a credential in it.
    fn send_file<'a>(&'a self, _token: &'a str, _chat_id: &'a str, _file: FileOut<'a>) -> BoxFut<'a, ()> {
        Box::pin(async move { Err(ChannelError::Transient(format!("{} files cannot be sent: not supported", self.name()))) })
    }

    /// Show the chat that an answer is being written. A courtesy: return `Ok(())` if the platform has no
    /// such thing. Dropped by the bridge after 3 seconds.
    fn typing<'a>(&'a self, token: &'a str, chat_id: &'a str) -> BoxFut<'a, ()>;

    /// Show the sender that `message_id` (an [`Inbound::message_id`], sent in `chat_id`) landed: a reaction
    /// of [`RECEIVED_EMOJI`], or a read receipt. A courtesy, and the default does nothing.
    ///
    /// The bridge calls it once, when a connected account's message is queued for the agent, and never for
    /// anyone else's message, a group's, a command's or a refused one. It runs on its own beside the agent,
    /// is dropped after 3 seconds, and its error is only logged at debug level: return one freely, but
    /// never with a credential in it.
    fn received<'a>(&'a self, _token: &'a str, _chat_id: &'a str, _message_id: &'a str) -> BoxFut<'a, ()> {
        Box::pin(async { Ok(()) })
    }

    /// The bytes of `attachment`, which this adapter reported in an [`Inbound`], when they are at most
    /// `max_bytes`. The default refuses: the platform's files cannot be fetched (yet).
    ///
    /// An adapter that implements it must refuse a file the platform declares larger than `max_bytes`
    /// before downloading, stop reading the body once it passes `max_bytes`, and keep the credential and any
    /// address that carries it out of every error. `attachment` came from a sender: nothing in it is trusted.
    ///
    /// The bridge calls this for a connected sender's files only (DECISIONS.md D64).
    fn fetch<'a>(&'a self, _token: &'a str, _attachment: &'a Attachment, _max_bytes: u64) -> BoxFut<'a, Vec<u8>> {
        Box::pin(async move { Err(ChannelError::Transient(format!("{} files cannot be fetched: not supported", self.name()))) })
    }

    /// The session that `identify` began is over: the channel was switched off, its credential was replaced
    /// or forgotten, the platform refused the credential, or the host is stopping. Close what the adapter
    /// holds open; the next `identify` starts from nothing, perhaps with another credential.
    ///
    /// Called once per session, after its last `poll` was dropped or returned. It is not async and must not
    /// block: hand a slow close to a task. `send` may still be called afterwards (a last reply) and should
    /// fail or reconnect rather than hang. The default does nothing.
    fn session_ended(&self) {}

    /// The callback address and verify token the owner pastes into the platform's settings, for a platform
    /// that delivers by webhook and has them. Only the owner is ever shown them.
    ///
    /// Called on every listing, so it must be cheap and must not block. The default is `None`.
    fn webhook(&self) -> Option<Webhook> {
        None
    }

    /// The owner forgot the channel: give up what the adapter made for it outside this computer (an inbox on
    /// the portal). Called after the credential and the saved state are removed, with no token.
    ///
    /// An error is reported to the owner and leaves the adapter able to try again: forgetting the channel
    /// once more calls this once more. The default does nothing.
    fn forget(&self) -> BoxFut<'_, ()> {
        Box::pin(async { Ok(()) })
    }
}

/// Transient error reported when a channel file exceeds `max_bytes`.
pub(super) fn too_large(platform: &str, max_bytes: u64) -> ChannelError {
    ChannelError::Transient(format!("the {platform} file is larger than {max_bytes} bytes"))
}

/// Replace `token` in `text` with `"[token]"` when non-empty.
pub(super) fn redact_secret(text: &str, token: &str) -> String {
    if token.is_empty() {
        return text.to_owned();
    }
    text.replace(token, "[token]")
}

/// Read an HTTP response body up to `max_bytes`, failing early on `Content-Length` or while streaming.
pub(super) async fn read_bounded_body(
    mut response: reqwest::Response,
    max_bytes: u64,
    platform: &str,
    failed: impl Fn(reqwest::Error) -> ChannelError,
) -> Result<Vec<u8>, ChannelError> {
    if response.content_length().is_some_and(|length| length > max_bytes) {
        return Err(too_large(platform, max_bytes));
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(&failed)? {
        if (bytes.len() as u64).saturating_add(chunk.len() as u64) > max_bytes {
            return Err(too_large(platform, max_bytes));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_name_is_made_plain_and_short_and_keeps_its_ending() {
        assert_eq!(file_name("notes.md"), "notes.md");
        assert_eq!(file_name("résumé 2026.pdf"), "résumé 2026.pdf");
        assert_eq!(file_name("/etc/passwd"), "_etc_passwd");
        assert_eq!(file_name("a\\b\"c\0d\te\u{2028}f"), "a_b_c_d_e_f");
        for nameless in ["", ".", "..", " ", "\r\n", "/"] {
            assert_eq!(file_name(nameless), "file", "{nameless:?}");
        }
        let short = file_name(&format!("{}.tar.gz", "é".repeat(5000)));
        assert_eq!(short.chars().count(), MAX_FILE_NAME_CHARS);
        assert!(short.starts_with("éé") && short.ends_with("é.tar.gz"), "{short}");
    }

    /// An adapter that implements only what the trait requires.
    struct Bare;

    impl ChannelAdapter for Bare {
        fn id(&self) -> &'static str {
            "bare"
        }
        fn name(&self) -> &'static str {
            "Bare"
        }
        fn max_text(&self) -> usize {
            100
        }
        fn identify<'a>(&'a self, _token: &'a str) -> BoxFut<'a, Identity> {
            Box::pin(async { Ok(Identity { handle: "bare_bot".into() }) })
        }
        fn poll<'a>(&'a self, _token: &'a str, _cursor: Option<&'a str>) -> BoxFut<'a, Batch> {
            Box::pin(async { Ok(Batch::default()) })
        }
        fn send<'a>(&'a self, _token: &'a str, _chat_id: &'a str, _text: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async { Ok(()) })
        }
        fn typing<'a>(&'a self, _token: &'a str, _chat_id: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async { Ok(()) })
        }
    }

    #[test]
    fn an_adapter_that_describes_nothing_is_a_one_token_platform_usable_everywhere() {
        let bare = Bare;
        assert_eq!(bare.credentials(), [CredentialField { key: "token", label: "Bot token", help: "" }]);
        assert_eq!(bare.unavailable(), None);
        assert_eq!(bare.setup_help(), "");
        assert_eq!(bare.account_label(), "Bare ID");
        assert!(!bare.silent_to_strangers());
        assert!(!bare.edits());
        assert!(!bare.sends_files());
        bare.session_ended();
        assert_eq!(bare.webhook(), None);
    }

    #[tokio::test]
    async fn an_adapter_that_implements_neither_marks_nothing_and_fetches_nothing() {
        let bare = Bare;
        assert_eq!(bare.received("token", "chat", "message").await, Ok(()));
        let refused = bare.fetch("token", &Attachment::default(), 1024).await;
        assert_eq!(refused, Err(ChannelError::Transient("Bare files cannot be fetched: not supported".into())));
    }

    #[test]
    fn a_mime_type_names_the_kind_of_file() {
        for (mime, kind) in [
            ("image/png", AttachmentKind::Image),
            ("IMAGE/JPEG", AttachmentKind::Image),
            ("audio/ogg; codecs=opus", AttachmentKind::Audio),
            ("video/mp4", AttachmentKind::Video),
            ("application/pdf", AttachmentKind::File),
            ("imagery", AttachmentKind::File),
            ("", AttachmentKind::File),
        ] {
            assert_eq!(AttachmentKind::from_mime(mime), kind, "{mime}");
        }
    }

    #[test]
    fn a_field_is_read_out_of_a_several_field_credential() {
        let packed = r#"{"appToken":"xapp-1-A","botToken":"xoxb-\"quoted\"\\"}"#;
        assert_eq!(credential(packed, "appToken").as_deref().map(String::as_str), Some("xapp-1-A"));
        assert_eq!(credential(packed, "botToken").as_deref().map(String::as_str), Some(r#"xoxb-"quoted"\"#));
        assert_eq!(credential(packed, "missing"), None);
        // Not an object of strings: a single token, nothing at all, or something else entirely.
        for other in ["123456789:AAH-one_token", "", "[\"a\"]", r#"{"appToken":7}"#, "{"] {
            assert_eq!(credential(other, "appToken"), None, "{other}");
        }
    }

    #[test]
    fn senders_and_messages_are_built_from_defaults() {
        let message = Inbound { message_id: "1".into(), chat_id: "c".into(), text: "hi".into(), sender: Sender { id: "7".into(), ..Default::default() }, ..Default::default() };
        // The default is the safe one: not private, so a message that says nothing about its chat is refused.
        assert!(!message.private);
        assert_eq!((message.sender.handle, message.sender.name, message.sent_at_ms), (None, None, None));
        assert!(message.attachments.is_empty());
        assert_eq!(Attachment::default().kind, AttachmentKind::File);
    }
}
