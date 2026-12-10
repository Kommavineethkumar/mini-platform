//! The adapter trait every messaging platform implements, and the message types shared with the bridge.
use std::{future::Future, pin::Pin, time::Duration};

/// The longest a platform's "retry after" is honoured: a platform (or whoever answers in its place) cannot
/// park a channel for longer by asking.
pub const MAX_RETRY_AFTER: Duration = Duration::from_secs(5 * 60);

/// Who sent an inbound message, as the platform names them.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Sender {
    pub id: String,
    pub handle: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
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

pub trait ChannelAdapter: Send + Sync {
    /// Stable id used in settings keys, routes and `triggerSource`, e.g. `"telegram"`.
    fn id(&self) -> &'static str;
    /// Display name, e.g. `"Telegram"`.
    fn name(&self) -> &'static str;
    /// Longest message the platform accepts, in the unit `text::chunks` counts (UTF-16 code units).
    fn max_text(&self) -> usize;
    fn identify<'a>(&'a self, token: &'a str) -> BoxFut<'a, Identity>;
    fn poll<'a>(&'a self, token: &'a str, cursor: Option<&'a str>) -> BoxFut<'a, Batch>;
    fn send<'a>(&'a self, token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()>;
    fn typing<'a>(&'a self, token: &'a str, chat_id: &'a str) -> BoxFut<'a, ()>;
}
