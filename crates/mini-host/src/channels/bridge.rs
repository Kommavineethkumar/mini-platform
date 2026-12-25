//! The bridge: a channel's poll loop, the rules an inbound chat message passes before it may reach the
//! agent, and the per-chat workers that run the agent and send its answer back.
//!
//! The security boundary is [`route`]: a connected account runs the agent as the owner (`Actor::User`), so
//! the allowlist there, checked again in [`answer`] just before the run, is the only barrier. Text from
//! anyone else never reaches a [`Runner`], and a file from anyone else is never fetched.
//!
//! Files in: a connected sender's attachments are checked in [`route`] against what the agent takes, on what
//! the platform declares, then fetched in [`answer`] under the same caps and handed to the agent with the
//! caption as the prompt. The bytes are held in memory for that one call and nowhere else. A voice message is
//! turned into text first ([`listen`]), and its words are the prompt.
//!
//! Files out: the files a run wrote follow its answer into the chat ([`Link::send_files`]), each read through
//! [`Runner::file`], which confines the path to the Workspace folder, and sent only to the account whose
//! message started the run. A file that cannot be read or sent is named in one line and waits in Mini.
//!
//! Every ask carries a run id made here ([`new_run_id`]) and kept for the chat while the ask is in flight. It
//! is how `/stop` cancels that run and no other, and how a long run's progress is read for the status message
//! of a platform that can edit one ([`ChannelAdapter::edits`]).
//!
//! Approvals in chat: a request the bridge's own `agent.ask.v1` call was handed back, and a request the run
//! of that call raises while the chat waits for it ([`Runner::raised`]: its `task` is the run id made here,
//! matched exactly). The older note follows; it holds for the first kind.
//!
//! Approvals in chat: only a request the bridge's own `agent.ask.v1` call was handed back
//! (`InvokeResponse::Pending`) is offered, because only that one is tied to the chat's message by the host
//! itself. See [`HostRunner`] for why requests raised inside a run are not.
use super::adapter::{is_media_type, Attachment, AttachmentKind, Batch, BoxFut, ChannelAdapter, ChannelError, FileOut, Inbound, MAX_RETRY_AFTER};
use super::pairing::Redeem;
use super::state::MAX_ACCOUNTS;
use super::text::{self, MAX_INBOUND_CHARS};
use super::{lock, rejected, Core, Inner, RunState, Slot, PENDING_TTL_MS};
use crate::dispatch;
use crate::state::S;
use base64::Engine as _;
use mini_contract::{now_ms, Actor, ApprovalRequest, CapCall, CapOutput, Decision, ErrorCode, Event, InvokeRequest, InvokeResponse, MiniError, RequestKind, RequestStatus, Risk};
use serde_json::{json, Value};
use std::{collections::VecDeque, future::Future, io::Read as _, path::Path, pin::Pin, sync::Arc, time::Duration};
use tokio::sync::{broadcast, mpsc, watch};

/// At most this many messages of one chat are outstanding (the one being answered included).
pub const MAX_QUEUE: usize = 5;

const PRIVATE: &str = "This bot is private. Its owner can connect you from Mini's Settings.";
const LOCKED_OUT: &str = "Too many wrong codes. Try again in an hour.";
const QUEUE_FULL: &str = "Still working on your earlier messages. Send this again in a moment.";
const TOO_LONG: &str = "That message is too long for me to take in one go.";
const FILE_UNSUPPORTED: &str = "I can take images (PNG, JPEG, WebP, GIF), voice messages and plain text files here. That is another kind of file, so nothing was run.";
const FILE_TOO_LARGE: &str = "That is too large for me: an image or a voice message can be up to 4 MB and a text file up to 256 KB, 6 MB in one message. Nothing was run.";
const TOO_MANY_FILES: &str = "That is too many files for one message: I can take 6. Nothing was run.";
/// Nothing set up in Mini can turn this voice message into text.
const NO_LISTENER: &str = "I can't read voice messages yet. In Mini, add a speech to text model under Settings › Agent › Models, or send it as text. Nothing was run.";
/// It was heard and there were no words in it, or the speech model failed.
const NOT_HEARD: &str = "I couldn't make out that voice message, so nothing was run. Send it again, or as text.";
/// The prompt for a file sent with no caption.
const NO_CAPTION: &str = "Here is a file.";
const OFFER: &str = "Reply YES to allow once or NO to deny.";
const OPEN_MINI: &str = "Mini needs your approval. Open Mini to approve.";
const HELP: &str = "Send a message and Mini's agent answers it. /new starts a fresh conversation. /stop drops the messages that are waiting.";
const NEW_CONVERSATION: &str = "Starting a fresh conversation.";
const NOT_ALLOWED: &str = "Okay. Not allowed.";
const NOTHING_RUNNING: &str = "Nothing is running.";
const STOP_WAITING: &str = "Dropped the messages that were waiting.";
const ALLOWED: &str = "Okay. Allowed once.";
// Said when the agent took the cancel. A cancel is a flag the run reads at its next step, so the chat is told
// the run is stopping, not that it has stopped: what it was doing at that moment may still finish.
const STOPPING: &str = "Stopping. The step it is on may still finish.";
const STOPPING_DROPPED: &str = "Stopping. The step it is on may still finish. Dropped the messages that were waiting.";
// Said when the agent could not carry out the cancel.
const STOP_RUNNING: &str = "I can't stop the answer I'm working on from here. Open Mini to stop it.";
const STOP_RUNNING_DROPPED: &str = "I can't stop the answer I'm working on from here. Open Mini to stop it. Dropped the messages that were waiting.";

const HOUR_MS: i64 = 60 * 60 * 1000;
/// How long a chat's offer lasts when its request names no expiry of its own.
const OFFER_TTL_MS: i64 = 9 * 60 * 1000;
/// Senders remembered for the once-an-hour refusal. Beyond this, new senders get no reply at all.
const MAX_REFUSED: usize = 1024;
/// Longer than any pairing code as typed; longer text is not tried as one.
const MAX_CODE_TEXT: usize = 64;
const MAX_REASON_CHARS: usize = 200;
/// A message the platform says was sent longer ago than this when it arrives is not acted on. Turning a
/// channel on can deliver a day of backlog; what was asked then is not what the owner wants done now.
const MAX_AGE_MS: i64 = 10 * 60 * 1000;
const TYPING_EVERY: Duration = Duration::from_secs(4);
/// A typing call still unanswered after this is dropped. Shorter than `TYPING_EVERY`: at most one per chat is in flight.
const TYPING_TIMEOUT: Duration = Duration::from_secs(3);
/// A "received" mark still unanswered after this is dropped.
const RECEIVED_TIMEOUT: Duration = Duration::from_secs(3);
/// The longest one `poll` may take. An adapter is asked to come back within 30 seconds (Telegram's long poll
/// is 25, its request timeout 40); one that has not by now is dropped and counts as having no news, so the
/// tick every poll gives the bridge (`accept_from`) cannot be held up by a platform that never answers.
const POLL_LIMIT: Duration = Duration::from_secs(60);
const BACKOFF_FIRST: Duration = Duration::from_secs(2);
/// A poll that brought nothing is not followed by the next sooner than this after it began: a platform (or a
/// portal) that answers an empty poll at once, instead of waiting for news, is not asked in a spin.
const EMPTY_POLL_EVERY: Duration = Duration::from_secs(1);
const BACKOFF_MAX: Duration = Duration::from_secs(60);
/// How often a channel that is on, and whose platform cannot run here now, looks whether it can.
const AVAILABLE_AGAIN_EVERY: Duration = if cfg!(test) { Duration::from_millis(50) } else { Duration::from_secs(30) };
/// Longest wait before the one retry of a rate-limited send.
const MAX_SEND_WAIT: Duration = Duration::from_secs(30);

/// How many of the files a run wrote follow its answer into the chat. The rest are counted in one line.
const MAX_FILES_OUT: usize = 5;
/// The largest file sent to a chat: under what every platform here takes for any kind of file (the lowest
/// is WhatsApp's 5 MB for an image).
const MAX_FILE_OUT_BYTES: u64 = 4 * 1024 * 1024;
/// The longest one file may take to send.
const FILE_SEND_LIMIT: Duration = Duration::from_secs(60);
/// How many files of one answer are looked at, at most; the agent lists ten.
const MAX_FILES_LISTED: usize = 16;
/// The longest path a listed file may have (`outPath` of `ASK_FILE_LIMITS`).
const MAX_FILE_OUT_PATH: usize = 1024;
/// The longest file name a chat is shown or a platform is given.
const MAX_FILE_NAME_CHARS: usize = 80;

/// The event a new approval request is announced with (`dispatch::create_request`).
const REQUEST_CREATED: &str = "request.created";
/// How many requests of one run may wait to be said in its chat. One more than that is decided in Mini.
const RAISED_BUFFER: usize = 8;
const CANCEL_ACTION: &str = "agent.run.cancel.v1";
const PROGRESS_ACTION: &str = "agent.run.get.v1";
/// The longest `/stop` waits for the agent to take the cancel: the poll loop does not move meanwhile.
const CANCEL_LIMIT: Duration = Duration::from_secs(10);
/// How long a run takes before a chat that can be edited is sent a status message.
const PROGRESS_AFTER: Duration = if cfg!(test) { Duration::from_millis(100) } else { Duration::from_secs(10) };
/// The status message is edited at most this often, and only when it has something new to say.
const PROGRESS_EVERY: Duration = if cfg!(test) { Duration::from_millis(40) } else { Duration::from_secs(5) };
/// The longest one step of a status message may take: asking the agent, sending, editing or deleting.
const STATUS_TIMEOUT: Duration = Duration::from_secs(3);
/// What a status message that cannot be deleted is left saying.
const PROGRESS_DONE: &str = "Done.";

/// What `agent.ask.v1` takes as `attachments` (`ASK_FILE_LIMITS` in apps/agent/src/core/ask-files.ts, D63). The
/// agent checks them again; they are checked here first so that nothing it would refuse is fetched.
const MAX_FILES_IN: usize = 6;
/// One image, decoded.
const MAX_IMAGE_BYTES: u64 = 4 * 1024 * 1024;
/// One voice message. A few minutes of what the chat apps record is well under it.
const MAX_VOICE_BYTES: u64 = 4 * 1024 * 1024;
/// The longest the voice messages of one message may take to become text.
const LISTEN_LIMIT: Duration = Duration::from_secs(120);
/// One text document, decoded.
const MAX_TEXT_BYTES: u64 = 256 * 1024;
/// All the files of one message together, decoded.
const MAX_FILES_IN_BYTES: u64 = 6 * 1024 * 1024;
/// The longest the files of one message may take to fetch, all together.
const FETCH_LIMIT: Duration = Duration::from_secs(60);
/// Types beside `text/*` the agent takes as plain text (`TEXT_TYPES`, same file).
const TEXT_TYPES: [&str; 8] = [
    "application/json",
    "application/x-ndjson",
    "application/xml",
    "application/yaml",
    "application/x-yaml",
    "application/toml",
    "application/csv",
    "application/javascript",
];

const ASK_ACTION: &str = "agent.ask.v1";
/// How a chat's calls and decisions are marked in the dispatcher (`release.rs`, `DECIDE_SURFACES`).
const VIA: &str = "channel";
/// `ApprovalRequest::routed_to` of a request the person decides themselves.
const DECIDER: &str = "user";

/// What a sender is told when their code is accepted. It names their own account id, which is the one thing
/// about them that they did not choose: the owner checks it against the id Mini shows before pressing Connect.
/// `account_label` is what the platform calls the id, e.g. "Telegram ID" (`ChannelAdapter::account_label`).
fn code_accepted(account_label: &str, sender_id: &str) -> String {
    format!("Almost there. Open Mini and press Connect to finish. Your {account_label} is {sender_id}: check it matches what Mini shows.")
}

/// What a sender is told when their file could not be fetched. The platform's error is not repeated to the
/// chat: it goes to the log, where a `ChannelError` never carries a credential.
fn not_fetched(platform: &str) -> String {
    format!("I couldn't get that file from {platform}, so nothing was run.")
}

pub type RunFut<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

/// One file that came with a chat message, fetched: what `agent.ask.v1` takes as an attachment.
#[derive(Clone, PartialEq, Eq)]
pub struct FileIn {
    /// As the sender's app named it, if it did. The agent keeps it as a label only.
    pub name: Option<String>,
    /// `image/png`, `image/jpeg`, `image/webp` or `image/gif`, as the bytes say; or the text or audio type the
    /// platform declared, without its parameters. Audio never reaches the agent: it becomes text first ([`listen`]).
    pub mime: String,
    pub bytes: Vec<u8>,
}

impl std::fmt::Debug for FileIn {
    /// Without the bytes: they are a sender's file and have no place in a log line.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "FileIn({:?}, {}, {} bytes)", self.name, self.mime, self.bytes.len())
    }
}

/// One chat message as the agent is asked it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Ask {
    pub prompt: String,
    /// A new conversation when `None`.
    pub conversation_id: Option<String>,
    /// The files that came with the message, within the agent's caps.
    pub files: Vec<FileIn>,
    /// The id the run is to have ([`new_run_id`]): the bridge names the run, so it can ask after it and
    /// stop it while the ask is in flight.
    pub run_id: String,
}

/// A new run id, in the form `agent.ask.v1` takes (`^run_[a-z0-9]{12,60}$`): 96 random bits as 24 hex digits.
fn new_run_id() -> String {
    let bytes: [u8; 12] = rand::random();
    bytes.iter().fold(String::from("run_"), |mut id, byte| {
        id.push_str(&format!("{byte:02x}"));
        id
    })
}

/// How far a run in flight has come, as far as a chat is told.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Progress {
    /// It waits for the person (an approval or a question).
    pub waiting: bool,
    /// How many tool steps it has taken.
    pub steps: u64,
}

/// A run's progress out of what `agent.run.get.v1` returns; `None` once the run is no longer in flight.
///
/// Only `status` and the step count are read. What the run wrote, its plan's titles and the names of the
/// actions it took are left where they are: a chat is told a count, in the bridge's own words.
fn read_progress(output: &Value) -> Option<Progress> {
    let waiting = match output.get("status").and_then(Value::as_str)? {
        "running" => false,
        "waiting" => true,
        _ => return None,
    };
    Some(Progress { waiting, steps: output.get("steps").and_then(Value::as_u64).unwrap_or(0) })
}

/// The status message for a run in flight. Every word of it is written here.
fn progress_line(progress: Option<Progress>) -> String {
    match progress {
        Some(Progress { waiting: true, .. }) => "Waiting for your answer.".to_owned(),
        Some(Progress { steps: 1, .. }) => "Still working: 1 step so far.".to_owned(),
        Some(Progress { steps, .. }) if steps > 1 => format!("Still working: {steps} steps so far."),
        _ => "Still working\u{2026}".to_owned(),
    }
}

/// What became of one chat message given to the agent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AskResult {
    /// The run ended; `text` is what the chat is told. `files`: what the run wrote, to send after it;
    /// `files_omitted`: how many more it wrote and did not list.
    Answer { text: String, conversation_id: Option<String>, files: Vec<FileRef>, files_omitted: u64 },
    /// The call itself waits for the person. `offer`: a YES or NO in the chat may decide it, until the
    /// request expires at `expires_at_ms` (zero or less when the runner cannot say).
    Pending { request: String, summary: String, offer: bool, expires_at_ms: i64 },
    Failed { reason: String },
}

/// A file a run wrote, as the agent lists it. Every field is the run's own word: the path is confined before
/// anything is read ([`Runner::file`]), the name and type are made plain before they are used ([`file_name`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileRef {
    pub name: String,
    /// Relative to the Workspace folder unless absolute.
    pub path: String,
    pub mime: String,
}

/// The files of an `agent.ask.v1` output (`files` and `filesOmitted`, D63).
fn read_files(output: &Value) -> (Vec<FileRef>, u64) {
    let listed: Vec<FileRef> = output
        .get("files")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|file| {
            let field = |name: &str| file.get(name).and_then(Value::as_str).filter(|value| !value.trim().is_empty());
            let path = field("path").filter(|path| path.len() <= MAX_FILE_OUT_PATH)?;
            let name = field("name").unwrap_or_else(|| path.rsplit(['/', '\\']).next().unwrap_or(""));
            Some(FileRef { name: name.to_owned(), path: path.to_owned(), mime: file_mime(field("mimeType").unwrap_or("")) })
        })
        .collect();
    let omitted = output.get("filesOmitted").and_then(Value::as_u64).unwrap_or(0);
    let over = listed.len().saturating_sub(MAX_FILES_LISTED) as u64;
    (listed.into_iter().take(MAX_FILES_LISTED).collect(), omitted.saturating_add(over))
}

/// The name a chat is shown and a platform is given for a file: the last part of what the run called it,
/// as one plain line.
fn file_name(file: &FileRef) -> String {
    let named = if file.name.trim().is_empty() { &file.path } else { &file.name };
    let last = named.rsplit(['/', '\\']).next().unwrap_or("");
    text::label(last, MAX_FILE_NAME_CHARS).unwrap_or_else(|| "file".to_owned())
}

/// A media type as a platform is given it: lower case, without parameters, and `application/octet-stream`
/// for anything that is not a bare `type/subtype`.
fn file_mime(mime: &str) -> String {
    let mime = mime.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    if is_media_type(&mime) {
        mime
    } else {
        "application/octet-stream".to_owned()
    }
}

/// The one line said after an answer about the files that did not follow it: those named, which could not be
/// read or sent, and `more` that were not tried. `None` when every file was sent.
fn files_waiting(names: &[String], more: u64) -> Option<String> {
    let files = if more == 1 { "file" } else { "files" };
    match (names.is_empty(), more) {
        (true, 0) => None,
        (true, 1) => Some("1 more file is waiting for you in Mini.".to_owned()),
        (true, _) => Some(format!("{more} more files are waiting for you in Mini.")),
        (false, 0) => Some(format!("Waiting for you in Mini: {}.", names.join(", "))),
        (false, _) => Some(format!("Waiting for you in Mini: {} and {more} more {files}.", names.join(", "))),
    }
}

/// The bytes of the file at `path` in the Workspace folder `folder`, when it is a file inside that folder
/// of at most `max_bytes` (and not empty). `path` is a run's word: it goes through the confinement every
/// folder-confined action uses (`mini_caps::file_within`, which is `Roots::resolve`), so an absolute path
/// outside the folder, a symlink that leads out of it and any `..` are refused before anything is opened.
/// Blocking: call it from `spawn_blocking`.
fn read_workspace_file(folder: &Path, path: &str, max_bytes: u64) -> Option<Vec<u8>> {
    let file = mini_caps::file_within(folder, path).ok()?;
    let size = std::fs::metadata(&file).ok()?.len();
    if size == 0 || size > max_bytes {
        return None;
    }
    // The file may have grown since: no more than the cap is read, and one byte past it is a refusal.
    let mut bytes = Vec::new();
    std::fs::File::open(&file).ok()?.take(max_bytes.saturating_add(1)).read_to_end(&mut bytes).ok()?;
    (!bytes.is_empty() && bytes.len() as u64 <= max_bytes).then_some(bytes)
}

/// A request the run of an `ask` raised while the ask was in flight (one of the agent's own tool calls).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Raised {
    pub request: String,
    pub summary: String,
    /// A YES or NO in the chat may decide it, by the rule of [`AskResult::Pending`].
    pub offer: bool,
    /// When the request expires (zero or less when the runner cannot say).
    pub expires_at_ms: i64,
}

/// The agent, as the bridge sees it. Tests use a fake; the host's is [`HostRunner`].
pub trait Runner: Send + Sync {
    /// Run the agent on `ask` for channel `channel`.
    fn ask<'a>(&'a self, ask: Ask, channel: &'a str) -> RunFut<'a, AskResult>;
    /// Decide a request an `ask` returned as `Pending { offer: true }`: allow once, or deny.
    fn decide(&self, request: &str, allow: bool) -> Result<(), String>;
    /// The bytes of a file a run wrote ([`FileRef::path`]), when it is a file inside the Workspace folder of
    /// at most `max_bytes`. `None` for anything else: nothing outside that folder is ever read.
    fn file<'a>(&'a self, path: &'a str, max_bytes: u64) -> RunFut<'a, Option<Vec<u8>>>;
    /// What is said in a voice message, through the speech to text model the person chose in Mini. `Err` is what
    /// the chat is told.
    fn transcribe<'a>(&'a self, voice: &'a FileIn) -> RunFut<'a, Result<String, String>>;
    /// The requests run `run_id` raises from now on, and no other run's. Called before the `ask` that
    /// starts the run, so none is missed; dropping the receiver ends it.
    fn raised(&self, run_id: &str) -> mpsc::Receiver<Raised>;
    /// Stop the run an `ask` in flight was given as [`Ask::run_id`]. `false`: it was not stopped.
    fn cancel<'a>(&'a self, run_id: &'a str) -> RunFut<'a, bool>;
    /// How far the run of an `ask` in flight has come; `None` when that cannot be said.
    fn progress<'a>(&'a self, run_id: &'a str) -> RunFut<'a, Option<Progress>>;
}

/// The real runner: `agent.ask.v1` through the dispatcher as the owner, the way Remote's `invoke_action`
/// does it (remote.rs).
///
/// Requests raised *inside* a run (the agent's own tool calls) carry the run id (`ApprovalRequest::task`).
/// The bridge makes that id itself and hands it to the agent ([`Ask::run_id`]), so a pending request whose
/// `task` is exactly that id is the chat's run's, with certainty, and [`raised`](Runner::raised) passes it on.
/// Nothing else ties a request to a chat: not the app that raised it, not `triggerSource` (caller-supplied
/// input), not when it came.
pub(crate) struct HostRunner {
    state: S,
}

impl HostRunner {
    pub(crate) fn new(state: S) -> Self {
        Self { state }
    }

    /// Tell an open Agent view to follow the chat, as Remote does for its prompts.
    fn follow(&self, phase: &str, conversation: Option<&str>, run: Option<&str>) {
        let mut data = json!({ "phase": phase, "action": ASK_ACTION, "source": VIA, "at": now_ms() });
        if let Some(conversation) = conversation.filter(|id| !id.is_empty()) {
            data["conversationId"] = json!(conversation);
        }
        if let Some(run) = run.filter(|id| !id.is_empty()) {
            data["runId"] = json!(run);
        }
        let event = json!({ "name": crate::remote::AGENT_REMOTE_PROMPT_EVENT, "data": data });
        self.state.emit(Event::new("app.event", event).for_app(crate::remote::AGENT_APP_ID));
    }

    /// One of the agent's own actions, called as the owner the way `ask` is; its output if it ran. One that
    /// would need a decision is not waited for.
    async fn call(&self, action: &str, input: Value) -> Option<Value> {
        let context = self.state.current_context().ok()?;
        let request = InvokeRequest { action: action.into(), input, context: Some(context), task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
        match dispatch::invoke_via(&self.state, Actor::User, request, None, Some(VIA)).await {
            Ok(InvokeResponse::Ok { output, .. }) => Some(output),
            _ => None,
        }
    }

    /// The request the call was handed back, and whether a chat reply may decide it ([`offerable`]).
    fn pending(&self, request: String, expires_at_ms: i64) -> AskResult {
        match dispatch::get_request(&self.state, &request) {
            Ok(r) => AskResult::Pending { request, summary: short(&r.summary), offer: offerable(&r), expires_at_ms },
            Err(_) => AskResult::Pending { request, summary: String::new(), offer: false, expires_at_ms },
        }
    }
}

/// Whether a chat reply may decide a request: low risk, the person's own to decide (not routed to an org
/// admin), and not a question (a chat line is not an answer form).
fn offerable(request: &ApprovalRequest) -> bool {
    let risk = crate::card::of(request).map_or(request.risk, |card| card.risk.max(request.risk));
    risk == Risk::Low && request.routed_to == DECIDER && request.kind != RequestKind::Question
}

/// The request a `request.created` event announces, if run `run_id` raised it and it is pending.
///
/// The event says which request; the request itself is read from the store, and its `task` must be exactly
/// the run's id. A request of another run, of no run, or one already decided is nothing to this chat.
///
/// `task` is the caller's to choose, so it is not enough: the request's actor must be the Agent app acting as
/// this run, which the dispatcher derives from the caller's own token ([`dispatch::effective_actor`]). Another
/// app that names the run in `task` is itself, never the Agent app, and its request waits in Mini.
fn raised_by(state: &S, event: &Event, run_id: &str) -> Option<Raised> {
    if event.kind != REQUEST_CREATED {
        return None;
    }
    let announced = event.payload.get("request")?;
    if announced.get("task").and_then(Value::as_str) != Some(run_id) {
        return None;
    }
    let request = dispatch::get_request(state, announced.get("id")?.as_str()?).ok()?;
    if request.task.as_deref() != Some(run_id) || request.status != RequestStatus::Pending {
        return None;
    }
    if !matches!(&request.actor, Actor::Agent { run_id: run, app_id } if run == run_id && app_id == crate::remote::AGENT_APP_ID) {
        return None;
    }
    Some(Raised { summary: short(&request.summary), offer: offerable(&request), expires_at_ms: request.expires_at, request: request.id })
}

impl Runner for HostRunner {
    fn ask<'a>(&'a self, ask: Ask, channel: &'a str) -> RunFut<'a, AskResult> {
        Box::pin(async move {
            let context = match self.state.current_context() {
                Ok(context) => context,
                Err(e) => return failed(&e),
            };
            let input = ask_input(&ask, channel);
            // The files are in `input` now, and go with it when the call is over.
            let Ask { conversation_id, run_id, .. } = ask;
            // `wait_ms: 0`: a call that needs the person's yes comes straight back as `Pending`, so the chat
            // can be told; the run itself is awaited however long it takes (the dispatcher's 600 s cap).
            let request =
                InvokeRequest { action: ASK_ACTION.into(), input, context: Some(context), task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
            self.follow("start", conversation_id.as_deref(), Some(&run_id));
            let response = dispatch::invoke_via(&self.state, Actor::User, request, None, Some(VIA)).await;
            let (conversation, run) = match &response {
                Ok(InvokeResponse::Ok { output, .. }) => (output["conversationId"].as_str(), output["runId"].as_str()),
                _ => (conversation_id.as_deref(), None),
            };
            self.follow("done", conversation, run);
            crate::remote::broadcast_remote_update(&self.state, "agent");
            match response {
                Ok(InvokeResponse::Ok { output, .. }) => read_output(&output),
                Ok(InvokeResponse::Pending { request, expires_at, .. }) => self.pending(request, expires_at),
                Ok(InvokeResponse::Denied { error, .. }) => failed(&error),
                Err(e) => failed(&e),
            }
        })
    }

    fn decide(&self, request: &str, allow: bool) -> Result<(), String> {
        let decision = if allow { Decision::AllowOnce } else { Decision::Deny };
        dispatch::decide_from(&self.state, request, decision, None, None, None, DECIDER, Some(VIA))
            .map(drop)
            .map_err(|e| short(&e.message))
    }

    fn file<'a>(&'a self, path: &'a str, max_bytes: u64) -> RunFut<'a, Option<Vec<u8>>> {
        Box::pin(async move {
            let context = self.state.current_context().ok()?;
            let folder = crate::env::host_env(&self.state).workspace_folder(&context)?;
            let path = path.to_owned();
            tokio::task::spawn_blocking(move || read_workspace_file(&folder, &path, max_bytes)).await.ok().flatten()
        })
    }

    /// `model/transcribe` as the person, so their own choice of speech model and their organization's policy hold,
    /// as they do when they speak to Voice.
    fn transcribe<'a>(&'a self, voice: &'a FileIn) -> RunFut<'a, Result<String, String>> {
        Box::pin(async move {
            let (Ok(context), Some(model)) = (self.state.current_context(), self.state.caps.get("model")) else {
                return Err(NO_LISTENER.to_owned());
            };
            let audio = base64::engine::general_purpose::STANDARD.encode(&voice.bytes);
            let call = CapCall {
                actor: Actor::User,
                app_id: None,
                context,
                op: "transcribe".into(),
                args: json!({ "audio": audio, "mime": voice.mime }),
                constraints: json!({}),
                env: crate::env::host_env(&self.state),
            };
            match model.call(call).await {
                Ok(CapOutput::Json(said)) => Ok(said.get("text").and_then(Value::as_str).unwrap_or("").to_owned()),
                Ok(CapOutput::Stream(_)) => Err(NOT_HEARD.to_owned()),
                Err(e) => {
                    tracing::debug!("could not turn a voice message into text: {}", e.message);
                    // Nothing set up, or only a model on this computer, which reads WAV and not what chat apps record.
                    let setup = matches!(e.code, ErrorCode::NotFound | ErrorCode::InvalidInput);
                    Err(if setup { NO_LISTENER } else { NOT_HEARD }.to_owned())
                }
            }
        })
    }

    fn raised(&self, run_id: &str) -> mpsc::Receiver<Raised> {
        // Subscribed here, before the run exists, so its first request is not missed.
        let mut events = self.state.events.subscribe();
        let (raises, raised) = mpsc::channel(RAISED_BUFFER);
        let (state, run_id) = (self.state.clone(), run_id.to_owned());
        tokio::spawn(async move {
            loop {
                let event = tokio::select! {
                    // The ask is over: nobody is listening.
                    () = raises.closed() => return,
                    event = events.recv() => event,
                };
                match event {
                    Ok(event) => {
                        // A full buffer drops the request from the chat; it waits in Mini like any other.
                        if let Some(raised) = raised_by(&state, &event, &run_id) {
                            let _ = raises.try_send(raised);
                        }
                    }
                    // Events were missed: a request among them waits in Mini like any other.
                    Err(broadcast::error::RecvError::Lagged(_)) => {}
                    Err(broadcast::error::RecvError::Closed) => return,
                }
            }
        });
        raised
    }

    fn cancel<'a>(&'a self, run_id: &'a str) -> RunFut<'a, bool> {
        Box::pin(async move {
            let output = self.call(CANCEL_ACTION, json!({ "task": run_id })).await;
            output.is_some_and(|output| output.get("cancelled").and_then(Value::as_bool) == Some(true))
        })
    }

    fn progress<'a>(&'a self, run_id: &'a str) -> RunFut<'a, Option<Progress>> {
        Box::pin(async move { read_progress(&self.call(PROGRESS_ACTION, json!({ "task": run_id })).await?) })
    }
}

/// What the chat is told when a run hit the dispatcher's 10 minute limit. In `ask` mode that is how a run ends
/// that waited for an approval nobody gave, in the chat or in Mini.
const RAN_TOO_LONG: &str = "it ran for 10 minutes, the longest Mini lets a run take, and was stopped. \
    If it was waiting for your approval, open Mini to approve it, then send your message again.";

/// The `agent.ask.v1` input for one chat message.
///
/// `mode: "ask"`: a run started from a chat asks before anything with a side effect, local ones included,
/// whatever agent mode the owner has set for the runs they start at the computer. The agent reads `mode` as
/// "stricter only" (apps/agent/src/worker.ts, `effectiveMode`), so it tightens `full` to `ask` and leaves
/// `read` as it is. It goes in the input, which is what sets the run's mode; the `mode` argument of
/// `dispatch::invoke_via` caps how this one call is judged and does nothing for a call made as the owner.
///
/// `attachments` (D63): each file as `{name, mimeType, data}` with `data` its bytes as padded base64, the one
/// form the agent takes. It is absent when the message had no file, so such an ask is what it always was.
fn ask_input(ask: &Ask, channel: &str) -> Value {
    let mut input = json!({ "prompt": ask.prompt, "runId": ask.run_id, "triggerSource": format!("channel:{channel}"), "mode": "ask" });
    if let Some(conversation) = &ask.conversation_id {
        input["conversationId"] = json!(conversation);
    }
    if !ask.files.is_empty() {
        let attachment = |file: &FileIn| {
            let mut entry = json!({ "mimeType": file.mime, "data": base64::engine::general_purpose::STANDARD.encode(&file.bytes) });
            if let Some(name) = &file.name {
                entry["name"] = json!(name);
            }
            entry
        };
        input["attachments"] = ask.files.iter().map(attachment).collect();
    }
    input
}

/// How the agent takes a file, going by what the platform declares of it. `None`: it takes no such file.
#[derive(Debug, Clone, PartialEq, Eq)]
enum Taken {
    /// One of the four image types; which one is read from the bytes ([`image_type`]).
    Image,
    /// Plain text, with the type to give the agent.
    Text(String),
    /// A voice message, with its type. The agent gets its words, not the recording.
    Voice(String),
}

impl Taken {
    fn cap(&self) -> u64 {
        match self {
            Taken::Image => MAX_IMAGE_BYTES,
            Taken::Text(_) => MAX_TEXT_BYTES,
            Taken::Voice(_) => MAX_VOICE_BYTES,
        }
    }
}

/// A declared type decides: an image of the four kinds, audio, or plain text (`text/*` and [`TEXT_TYPES`]). With no
/// type declared, what the platform called a photo is an image if its bytes turn out to be one, what it called audio
/// is taken for the Ogg that chat apps record, and anything else is not taken. A PDF, video, an archive: none of them.
fn taken(attachment: &Attachment) -> Option<Taken> {
    let Some(mime) = &attachment.mime else {
        return match attachment.kind {
            AttachmentKind::Image => Some(Taken::Image),
            AttachmentKind::Audio => Some(Taken::Voice("audio/ogg".to_owned())),
            _ => None,
        };
    };
    let mime = mime.split(';').next().unwrap_or("").trim().to_ascii_lowercase();
    match mime.as_str() {
        "image/png" | "image/jpeg" | "image/webp" | "image/gif" => Some(Taken::Image),
        "application/ogg" => Some(Taken::Voice("audio/ogg".to_owned())),
        audio if audio.starts_with("audio/") => Some(Taken::Voice(mime)),
        text if text.starts_with("text/") || TEXT_TYPES.contains(&text) => Some(Taken::Text(mime)),
        _ => None,
    }
}

/// Which of the four image types `bytes` begin as, by the same first bytes the agent checks (`isImageOf`).
fn image_type(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF8") {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP".as_slice()) {
        Some("image/webp")
    } else {
        None
    }
}

/// Why the files of a message cannot go to the agent, going by what the platform declares and before any of
/// them is fetched; `None` when they can. A size nobody declared is found out as the file is fetched.
fn files_refused(attachments: &[Attachment]) -> Option<&'static str> {
    if attachments.len() > MAX_FILES_IN {
        return Some(TOO_MANY_FILES);
    }
    let mut total: u64 = 0;
    for attachment in attachments {
        let Some(taken) = taken(attachment) else {
            return Some(FILE_UNSUPPORTED);
        };
        let size = attachment.size.unwrap_or(0);
        total = total.saturating_add(size);
        if size > taken.cap() || total > MAX_FILES_IN_BYTES {
            return Some(FILE_TOO_LARGE);
        }
    }
    None
}

/// Fetch the files of a connected sender's message, each under its own cap and all of them under the cap for
/// one message. `Err` is what the chat is told; nothing is run then.
///
/// Called only from [`answer`], after the allowlist: nobody else's file is ever asked for.
async fn fetch_files(adapter: &dyn ChannelAdapter, token: &str, attachments: &[Attachment]) -> Result<Vec<FileIn>, String> {
    let mut files = Vec::with_capacity(attachments.len());
    let mut room = MAX_FILES_IN_BYTES;
    for attachment in attachments {
        let Some(taken) = taken(attachment) else {
            return Err(FILE_UNSUPPORTED.to_owned());
        };
        let cap = taken.cap().min(room);
        let bytes = match adapter.fetch(token, attachment, cap).await {
            // An adapter is not trusted to have kept to the cap, and the agent takes no empty file.
            Ok(bytes) if !bytes.is_empty() && bytes.len() as u64 <= cap => bytes,
            Ok(_) => return Err(not_fetched(adapter.name())),
            Err(e) => {
                tracing::debug!(channel = adapter.id(), "could not fetch a file: {e}");
                return Err(not_fetched(adapter.name()));
            }
        };
        room = room.saturating_sub(bytes.len() as u64);
        let mime = match taken {
            Taken::Image => image_type(&bytes).ok_or_else(|| FILE_UNSUPPORTED.to_owned())?.to_owned(),
            Taken::Text(mime) | Taken::Voice(mime) => mime,
        };
        files.push(FileIn { name: attachment.name.clone(), mime, bytes });
    }
    Ok(files)
}

/// Take the voice messages out of `files` and turn each into text, in order. `Ok(None)` when there were none; `Err`
/// is what the chat is told, and nothing is run then: a request is never guessed from half of what was sent.
async fn listen(runner: &dyn Runner, files: &mut Vec<FileIn>) -> Result<Option<String>, String> {
    let (voices, rest): (Vec<_>, Vec<_>) = std::mem::take(files).into_iter().partition(|file| file.mime.starts_with("audio/"));
    *files = rest;
    if voices.is_empty() {
        return Ok(None);
    }
    let hearing = async {
        let mut said = Vec::with_capacity(voices.len());
        for voice in &voices {
            let text = runner.transcribe(voice).await?;
            let text = text.trim();
            if text.is_empty() {
                return Err(NOT_HEARD.to_owned());
            }
            said.push(text.to_owned());
        }
        Ok(said.join("\n\n"))
    };
    let said = tokio::time::timeout(LISTEN_LIMIT, hearing).await.unwrap_or_else(|_| Err(NOT_HEARD.to_owned()))?;
    if said.chars().count() > MAX_INBOUND_CHARS {
        return Err(TOO_LONG.to_owned());
    }
    Ok(Some(said))
}

/// The answer to a voice message begins with what was heard, so a mishearing shows before its answer is trusted.
fn with_heard(heard: Option<&str>, answer: String) -> String {
    const SHOWN: usize = 200;
    let Some(heard) = heard else {
        return answer;
    };
    let line = heard.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut shown: String = line.chars().take(SHOWN).collect();
    if line.chars().count() > SHOWN {
        shown.push('\u{2026}');
    }
    format!("I heard: \u{201c}{shown}\u{201d}\n\n{answer}")
}

fn failed(error: &MiniError) -> AskResult {
    let reason = match error.code {
        ErrorCode::Timeout => RAN_TOO_LONG.to_owned(),
        _ => short(&error.message),
    };
    AskResult::Failed { reason }
}

/// The first line of `text` as one plain line of at most `MAX_REASON_CHARS` characters, empty when nothing
/// visible is left.
///
/// A request's summary and an error's message carry words someone else chose (an app's name, a file's, a
/// recipient's), and the chat shows them above "Reply YES". So they are cleaned as a sender's name is
/// ([`text::label`]): no bidirectional controls or invisible characters, and no control character that a chat
/// app would draw as a second line.
fn short(text: &str) -> String {
    text::label(text.lines().next().unwrap_or(""), MAX_REASON_CHARS).unwrap_or_default()
}

/// What the chat is told for an `agent.ask.v1` output (`AskOutput` in apps/agent/src/worker.ts).
fn read_output(output: &Value) -> AskResult {
    let field = |name: &str| output.get(name).and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty());
    let held = output.get("resultsHeld").and_then(Value::as_bool).unwrap_or(false);
    let said = match field("status").unwrap_or("done") {
        // Neither happens to the owner's own message; said plainly if it ever does.
        "queued" => Some("That is waiting for you to start it in Mini."),
        "duplicate" => Some("That was already started, so nothing new ran."),
        _ if held => Some("Done. The result is waiting for you in Mini."),
        _ => field("text"),
    };
    // `note`: why a run ended early (it waited for an approval longer than a headless run can).
    let text = match (said, field("note")) {
        (Some(said), Some(note)) => format!("{said}\n\n{note}"),
        (Some(said), None) => said.to_owned(),
        (None, Some(note)) => note.to_owned(),
        (None, None) => match field("status") {
            Some("done") | None => "Done.",
            Some("stopped") => "The run was stopped before it answered.",
            Some(_) => "The run is not finished. Open Mini to see it.",
        }
        .to_owned(),
    };
    // A result that is held back for the person to see in Mini takes its files with it.
    let (files, files_omitted) = if held { (Vec::new(), 0) } else { read_files(output) };
    AskResult::Answer { text, conversation_id: field("conversationId").map(str::to_owned), files, files_omitted }
}

/// The kinds of refusal a sender who is not connected can be sent, each at most once an hour.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Refusal {
    Private,
    LockedOut,
}

/// One chat's outstanding work.
#[derive(Default)]
pub(crate) struct Chat {
    queue: VecDeque<Job>,
    /// A worker task owns this chat until its queue is empty.
    working: bool,
    /// The worker is answering a message now.
    current: bool,
    /// The message whose call waits for a YES or NO in this chat.
    awaiting: Option<Awaiting>,
    /// The id of the run the worker is waiting on, from the moment the agent is asked until it answers.
    run: Option<String>,
    /// `/stop` cancelled that run: its closing line is not sent, the chat was already told.
    cancelled: bool,
}

impl Chat {
    fn outstanding(&self) -> usize {
        self.queue.len() + usize::from(self.current)
    }
}

struct Job {
    message: Inbound,
    /// Set for a message asked again after a YES: the conversation it was first asked with, so the
    /// allow-once (bound to the call's input) covers it.
    conversation: Option<Option<String>>,
}

/// An offer made to a chat. It is the account's that sent the message, and it is good until `expires_at_ms` or
/// until anything but a YES or NO is said in the chat, whichever is first: a later "yes" is then an answer to
/// whatever the conversation has moved on to, not to this. A chat has at most one.
struct Awaiting {
    request: String,
    /// The id of the account it was offered to: the sender of the message that was asked.
    sender: String,
    expires_at_ms: i64,
    /// For a call that itself waits: the message and its conversation, to ask again after a YES. `None`
    /// for a request raised by a run in flight, which goes on by itself once decided and ends with it.
    again: Option<(Inbound, Option<String>)>,
}

/// Withdraw the offer made to a chat, if there is one.
fn withdraw_offer(inner: &mut Inner, chat_id: &str) {
    if let Some(chat) = inner.chats.get_mut(chat_id) {
        chat.awaiting = None;
        if !chat.working && chat.queue.is_empty() {
            inner.chats.remove(chat_id);
        }
    }
}

/// `Some(true)` for YES and `Some(false)` for NO, in any case and with space around; anything else is `None`.
fn yes_or_no(text: &str) -> Option<bool> {
    let text = text.trim();
    if text.eq_ignore_ascii_case("yes") {
        Some(true)
    } else if text.eq_ignore_ascii_case("no") {
        Some(false)
    } else {
        None
    }
}

/// Drop a chat's queued work. A worker in flight keeps the entry and finds nothing more to do.
pub(crate) fn drop_chat(inner: &mut Inner, chat_id: &str) {
    if let Some(chat) = inner.chats.get_mut(chat_id) {
        chat.queue.clear();
        chat.awaiting = None;
        if !chat.working {
            inner.chats.remove(chat_id);
        }
    }
}

pub(crate) fn drop_chats(inner: &mut Inner) {
    inner.chats.retain(|_, chat| {
        chat.queue.clear();
        chat.awaiting = None;
        chat.working
    });
}

/// Send `text` to a chat in as many messages as the platform needs. A rate-limited send is retried once.
///
/// Every one of those messages starts with `prefix` (empty for Mini's own words): text an app sent says which
/// app wrote it in each message, so no cut can leave a message that reads as Mini's own.
pub(crate) async fn deliver(adapter: &dyn ChannelAdapter, token: &str, chat_id: &str, prefix: &str, text: &str) -> Result<(), ChannelError> {
    let room = adapter.max_text().saturating_sub(prefix.encode_utf16().count());
    for chunk in text::chunks(text, room) {
        let chunk = if prefix.is_empty() { chunk } else { format!("{prefix}{chunk}") };
        match adapter.send(token, chat_id, &chunk).await {
            Err(ChannelError::RateLimited { retry_after }) => {
                tokio::time::sleep(retry_after.min(MAX_SEND_WAIT)).await;
                adapter.send(token, chat_id, &chunk).await?;
            }
            other => other?,
        }
    }
    Ok(())
}

/// What one channel's tasks share: the engine's core, the channel, the agent, and the host's stop signal.
#[derive(Clone)]
pub(crate) struct Link {
    core: Arc<Core>,
    slot: Arc<Slot>,
    runner: Arc<dyn Runner>,
    stop: watch::Receiver<bool>,
}

impl Link {
    pub(crate) fn new(core: Arc<Core>, slot: Arc<Slot>, runner: Arc<dyn Runner>, stop: watch::Receiver<bool>) -> Self {
        Self { core, slot, runner, stop }
    }

    async fn reply(&self, chat_id: &str, text: &str) {
        let channel = self.slot.adapter.id();
        match self.core.token(&self.slot).await {
            Ok(Some(token)) => {
                if let Err(e) = deliver(self.slot.adapter.as_ref(), &token, chat_id, "", text).await {
                    tracing::warn!(channel, "could not send a reply: {e}");
                }
            }
            Ok(None) => {}
            Err(e) => tracing::warn!(channel, "could not send a reply: {}", e.message),
        }
    }

    /// The files of one message, fetched within [`FETCH_LIMIT`], or what the chat is told instead.
    async fn fetch(&self, attachments: &[Attachment]) -> Result<Vec<FileIn>, String> {
        let adapter = self.slot.adapter.as_ref();
        let Ok(Some(token)) = self.core.token(&self.slot).await else {
            return Err(not_fetched(adapter.name()));
        };
        match tokio::time::timeout(FETCH_LIMIT, fetch_files(adapter, &token, attachments)).await {
            Ok(fetched) => fetched,
            Err(_) => {
                tracing::debug!(channel = adapter.id(), "fetching a message's files took too long");
                Err(not_fetched(adapter.name()))
            }
        }
    }

    /// Send the files a run wrote after its answer: the first [`MAX_FILES_OUT`], each of at most
    /// [`MAX_FILE_OUT_BYTES`], read through the runner, which confines the path to the Workspace folder. Then
    /// one line for those that did not follow: named if they could not be read or sent, counted if they were
    /// not tried. On a platform that takes no files nothing is read, and they are all named.
    ///
    /// Only for the account whose message started the run, while it is connected and the channel on: the
    /// allowlist is looked at again before every file.
    async fn send_files(&self, chat_id: &str, answered: &Answered) {
        let adapter = self.slot.adapter.as_ref();
        let connected = || {
            let inner = lock(&self.slot.inner);
            inner.state.enabled && inner.state.connected(&answered.sender).is_some() && !stopping(&self.stop)
        };
        let mut waiting = Vec::new();
        let mut more = answered.files_omitted;
        for (at, file) in answered.files.iter().enumerate() {
            if at >= MAX_FILES_OUT {
                more = more.saturating_add(1);
                continue;
            }
            let name = file_name(file);
            if !adapter.sends_files() {
                waiting.push(name);
                continue;
            }
            if !connected() {
                return;
            }
            let Some(bytes) = self.runner.file(&file.path, MAX_FILE_OUT_BYTES).await else {
                tracing::debug!(channel = adapter.id(), "a file a run wrote was not sent: not a file in the Workspace folder, or too large");
                waiting.push(name);
                continue;
            };
            // Reading took time, and the bytes are the owner's: the allowlist once more.
            if !connected() {
                return;
            }
            let Ok(Some(token)) = self.core.token(&self.slot).await else {
                return;
            };
            let out = FileOut { name: &name, mime: &file_mime(&file.mime), bytes: &bytes, caption: None };
            match tokio::time::timeout(FILE_SEND_LIMIT, adapter.send_file(&token, chat_id, out)).await {
                Ok(Ok(())) => {}
                Ok(Err(e)) => {
                    tracing::debug!(channel = adapter.id(), "could not send a file: {e}");
                    waiting.push(name);
                }
                Err(_) => {
                    tracing::debug!(channel = adapter.id(), "sending a file took too long");
                    waiting.push(name);
                }
            }
        }
        if let Some(line) = files_waiting(&waiting, more).filter(|_| connected()) {
            self.reply(chat_id, &line).await;
        }
    }

    /// Say in the chat that its run raised a request, and offer the decision there if a chat may make it
    /// and no other offer is outstanding; otherwise say where it is decided. Said only to the account whose
    /// message started the run (`sender`), while it is connected and the channel on.
    async fn offer(&self, chat_id: &str, sender: &str, raised: Raised) {
        let Raised { request, summary, offer, expires_at_ms } = raised;
        let line = {
            let mut inner = lock(&self.slot.inner);
            if !inner.state.enabled || inner.state.connected(sender).is_none() {
                return;
            }
            let now = self.core.now();
            let Some(chat) = inner.chats.get_mut(chat_id) else {
                return;
            };
            if chat.awaiting.as_ref().is_some_and(|awaiting| now >= awaiting.expires_at_ms) {
                chat.awaiting = None;
            }
            if offer && chat.awaiting.is_none() {
                // The offer ends when the request does, so a late YES is never spent on a request that is gone.
                let expires_at_ms = if expires_at_ms > 0 { expires_at_ms } else { now.saturating_add(OFFER_TTL_MS) };
                chat.awaiting = Some(Awaiting { request, sender: sender.to_owned(), expires_at_ms, again: None });
                OFFER
            } else {
                OPEN_MINI
            }
        };
        self.reply(chat_id, &if summary.is_empty() { line.to_owned() } else { format!("{summary}\n\n{line}") }).await;
    }

    /// Tell the chat how far run `run_id` has come: send the status message the first time, edit it after
    /// that, and only when there is something new to say. A courtesy: each step is bounded by
    /// [`STATUS_TIMEOUT`] and a failure is worth a debug line.
    async fn report(&self, chat_id: &str, run_id: &str, status: &mut Option<Status>) {
        let adapter = self.slot.adapter.as_ref();
        let progress = tokio::time::timeout(STATUS_TIMEOUT, self.runner.progress(run_id)).await.ok().flatten();
        let line = progress_line(progress);
        if status.as_ref().is_some_and(|status| status.id.is_none() || status.line == line) {
            return;
        }
        let Ok(Some(token)) = self.core.token(&self.slot).await else {
            return;
        };
        match status {
            None => {
                let sent = tokio::time::timeout(STATUS_TIMEOUT, adapter.send_returning_id(&token, chat_id, &line)).await;
                let id = match sent {
                    Ok(Ok(id)) => id,
                    // It may have been sent all the same, so it is not sent again.
                    Ok(Err(e)) => {
                        tracing::debug!(channel = adapter.id(), "could not send a status message: {e}");
                        None
                    }
                    Err(_) => None,
                };
                *status = Some(Status { id, line });
            }
            Some(Status { id: Some(id), line: said }) => {
                match tokio::time::timeout(STATUS_TIMEOUT, adapter.edit(&token, chat_id, id, &line)).await {
                    Ok(Ok(())) => *said = line,
                    Ok(Err(e)) => tracing::debug!(channel = adapter.id(), "could not edit a status message: {e}"),
                    Err(_) => {}
                }
            }
            Some(Status { id: None, .. }) => {}
        }
    }

    /// The run is over: take the status message away, or failing that leave it saying so.
    async fn settle(&self, chat_id: &str, status: Option<Status>) {
        let Some(Status { id: Some(id), line }) = status else {
            return;
        };
        let adapter = self.slot.adapter.as_ref();
        let Ok(Some(token)) = self.core.token(&self.slot).await else {
            return;
        };
        if matches!(tokio::time::timeout(STATUS_TIMEOUT, adapter.delete(&token, chat_id, &id)).await, Ok(Ok(()))) || line == PROGRESS_DONE {
            return;
        }
        match tokio::time::timeout(STATUS_TIMEOUT, adapter.edit(&token, chat_id, &id, PROGRESS_DONE)).await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => tracing::debug!(channel = adapter.id(), "could not close a status message: {e}"),
            Err(_) => tracing::debug!(channel = adapter.id(), "closing a status message took too long"),
        }
    }

    /// Show the chat that an answer is being written. Only a courtesy, so it is never waited for: it runs
    /// on its own and is dropped if the platform has not answered in `TYPING_TIMEOUT`.
    fn typing(&self, chat_id: &str) {
        let (link, chat_id) = (self.clone(), chat_id.to_owned());
        tokio::spawn(async move {
            let _ = tokio::time::timeout(TYPING_TIMEOUT, async {
                if let Ok(Some(token)) = link.core.token(&link.slot).await {
                    let _ = link.slot.adapter.typing(&token, &chat_id).await;
                }
            })
            .await;
        });
    }

    /// Show the sender that their message landed. Only a courtesy, so it is never waited for: it runs on its
    /// own beside the agent, and [`courtesy`] bounds it and swallows its failure.
    fn received(&self, chat_id: &str, message_id: &str) {
        let (link, chat_id, message_id) = (self.clone(), chat_id.to_owned(), message_id.to_owned());
        tokio::spawn(async move {
            let adapter = link.slot.adapter.as_ref();
            let mark = async {
                match link.core.token(&link.slot).await {
                    Ok(Some(token)) => adapter.received(&token, &chat_id, &message_id).await,
                    _ => Ok(()),
                }
            };
            courtesy(adapter.id(), mark).await;
        });
    }
}

/// The status message of a run in flight: the platform's id for it (`None`: sent, or tried, and it cannot be
/// edited) and what it says now.
struct Status {
    id: Option<String>,
    line: String,
}

/// Wait for a "received" mark for at most `RECEIVED_TIMEOUT`. It is only a courtesy: a failure is worth one
/// debug line (a `ChannelError` never carries a credential) and nothing else.
async fn courtesy(channel: &'static str, mark: impl Future<Output = Result<(), ChannelError>>) {
    match tokio::time::timeout(RECEIVED_TIMEOUT, mark).await {
        Ok(Ok(())) => {}
        Ok(Err(e)) => tracing::debug!(channel, "could not mark a message as received: {e}"),
        Err(_) => tracing::debug!(channel, "marking a message as received took too long"),
    }
}

/// What [`route`] decided for one message. Everything but `Queued` and `Decide` ends there.
enum Step {
    Ignore,
    Reply(&'static str),
    /// The sender redeemed the pairing code and is now pending.
    Paired,
    /// The channel's state changed: save it, then reply.
    Saved(&'static str),
    /// Queued for the chat's worker; `start` when the chat has none.
    Queued { start: bool },
    /// A YES or NO to the request this chat was offered.
    Decide { awaiting: Box<Awaiting>, allow: bool },
    /// `/stop` while the chat's own run `run` is in flight. `waiting`: queued messages were dropped with it.
    Stop { run: String, waiting: bool },
}

/// The rules of the inbound flow, in one place and without I/O. Only a connected sender's private
/// message ever leaves here as `Queued` or `Decide`.
///
/// `quiet` is [`ChannelAdapter::silent_to_strangers`]: a sender who is not connected is then never replied
/// to, whatever they sent, unless it was a live pairing code.
fn route(inner: &mut Inner, message: Inbound, now: i64, quiet: bool) -> Step {
    if !message.private {
        return Step::Ignore;
    }
    if message.sent_at_ms.is_some_and(|sent| now.saturating_sub(sent) > MAX_AGE_MS) {
        return Step::Ignore;
    }
    if inner.state.connected(&message.sender.id).is_none() {
        return stranger(inner, &message, now, quiet);
    }
    // A message with a file is its file and a caption. The caption is the prompt and nothing else: never a
    // YES or NO and never a command. Like anything else said in the chat, it moves the conversation on from
    // what was offered. A file the agent would not take (DECISIONS.md D63) is refused in words here, on what
    // the platform declares of it, so it is never fetched and its caption is not run without it.
    let with_files = !message.attachments.is_empty();
    if with_files {
        if let Some(refusal) = files_refused(&message.attachments) {
            withdraw_offer(inner, &message.chat_id);
            return Step::Reply(refusal);
        }
    }
    // Anything said in the chat that is not a YES or NO moves the conversation on from what was offered.
    let decision = if with_files { None } else { yes_or_no(&message.text) };
    if decision.is_none() {
        withdraw_offer(inner, &message.chat_id);
    }
    if message.text.chars().count() > MAX_INBOUND_CHARS {
        return Step::Reply(TOO_LONG);
    }
    let text = message.text.trim();
    // Telegram sends a command as `/new`, `/new@the_bot`, or `/start <payload>`.
    let command = if with_files { "" } else { text.split_whitespace().next().and_then(|word| word.split('@').next()).unwrap_or("") };
    match command {
        "/start" | "/help" => return Step::Reply(HELP),
        "/new" => {
            inner.state.conversations.remove(&message.chat_id);
            return Step::Saved(NEW_CONVERSATION);
        }
        "/stop" => {
            let chat = inner.chats.get(&message.chat_id);
            let (waiting, running) = chat.map_or((false, false), |chat| (!chat.queue.is_empty(), chat.current));
            // The run this chat is waiting on, and no other: the id was made here and is kept with the chat.
            let run = chat.filter(|chat| chat.current).and_then(|chat| chat.run.clone());
            drop_chat(inner, &message.chat_id);
            if let Some(run) = run {
                return Step::Stop { run, waiting };
            }
            return Step::Reply(match (running, waiting) {
                (true, true) => STOP_RUNNING_DROPPED,
                (true, false) => STOP_RUNNING,
                (false, true) => STOP_WAITING,
                (false, false) => NOTHING_RUNNING,
            });
        }
        _ => {}
    }
    let chat = inner.chats.entry(message.chat_id.clone()).or_default();
    // YES and NO mean something only to the account that was offered a decision, while the offer lasts;
    // otherwise they are messages.
    if let Some(allow) = decision {
        if chat.awaiting.as_ref().is_some_and(|awaiting| now >= awaiting.expires_at_ms) {
            chat.awaiting = None;
        }
        if chat.awaiting.as_ref().is_some_and(|awaiting| awaiting.sender == message.sender.id) {
            if let Some(awaiting) = chat.awaiting.take() {
                return Step::Decide { awaiting: Box::new(awaiting), allow };
            }
        }
    }
    if chat.outstanding() >= MAX_QUEUE {
        return Step::Reply(QUEUE_FULL);
    }
    chat.queue.push_back(Job { message, conversation: None });
    Step::Queued { start: !std::mem::replace(&mut chat.working, true) }
}

/// A sender who is not connected: a live pairing code makes them pending; anything else is refused, at
/// most once an hour, and goes no further. On a `quiet` channel anything else is not answered at all.
fn stranger(inner: &mut Inner, message: &Inbound, now: i64, quiet: bool) -> Step {
    let sender = &message.sender.id;
    // A code is tried only when it could be honoured, so a full channel never spends one.
    let room = inner.state.accounts.len() < MAX_ACCOUNTS || inner.state.accounts.iter().any(|account| &account.id == sender);
    let redeemed = if room && message.text.len() <= MAX_CODE_TEXT { inner.pairing.redeem(sender, &message.text, now) } else { Redeem::Wrong };
    let kind = match redeemed {
        Redeem::Ok if inner.state.add_pending(&message.sender, &message.chat_id, now).is_ok() => return Step::Paired,
        Redeem::LockedOut => Refusal::LockedOut,
        Redeem::Ok | Redeem::Wrong => Refusal::Private,
    };
    // The channel is a person's own account: the people who write to them must not hear from Mini. That is
    // every refusal there is (not connected, wrong code, locked out, no room for another account).
    if quiet {
        return Step::Ignore;
    }
    inner.refused.retain(|_, at| now.saturating_sub(*at) < HOUR_MS);
    let key = (sender.clone(), kind);
    if inner.refused.contains_key(&key) || inner.refused.len() >= MAX_REFUSED {
        return Step::Ignore;
    }
    inner.refused.insert(key, now);
    Step::Reply(match kind {
        Refusal::Private => PRIVATE,
        Refusal::LockedOut => LOCKED_OUT,
    })
}

/// Take one polled batch: drop repeats, act on the rest, then move the cursor.
///
/// The ids are saved as seen *before* anything is done with the messages, and the cursor after. So a
/// crash in between re-delivers the batch and the de-dup window drops it: a message is never run twice.
///
/// The batch was polled under `generation` of the channel (`Slot::reload`). `configure` and `forget` move
/// the generation on in the same step as they reset the channel, so a batch that came back as one of them
/// ran is another bot's, or nobody's: it is dropped whole, from wherever it had got to. Its ids and cursor
/// are not recorded, its messages are not acted on, and nothing of it is saved.
async fn accept_from(link: &Link, generation: u64, batch: Batch) {
    let (fresh, lapsed): (Vec<Inbound>, bool) = {
        let mut inner = lock(&link.slot.inner);
        if stale(link, generation) {
            return;
        }
        // Every poll that comes back, with news or without, is also the tick that drops pending accounts the
        // owner did not connect in time.
        let lapsed = inner.state.expire_pending(link.core.now(), PENDING_TTL_MS);
        (batch.messages.into_iter().filter(|message| inner.state.first_sight(&message.message_id)).collect(), lapsed)
    };
    if lapsed || !fresh.is_empty() {
        link.core.persist_from(&link.slot, generation).await;
    }
    if lapsed {
        link.core.note(&link.slot);
    }
    for message in fresh {
        inbound(link, generation, message).await;
    }
    let moved = {
        let mut inner = lock(&link.slot.inner);
        if stale(link, generation) {
            return;
        }
        match batch.cursor {
            Some(cursor) if inner.state.cursor.as_deref() != Some(cursor.as_str()) => {
                inner.state.cursor = Some(cursor);
                true
            }
            _ => false,
        }
    };
    if moved {
        link.core.persist_from(&link.slot, generation).await;
    }
}

/// [`accept_from`] for a batch polled just now.
#[cfg(test)]
pub(crate) async fn accept(link: &Link, batch: Batch) {
    let generation = *link.slot.reload.borrow();
    accept_from(link, generation, batch).await;
}

/// Whether the channel was reconfigured or forgotten since `generation`. Asked with `inner` locked, it is
/// answered for as long as the lock is held: both of those move the generation on under that lock.
fn stale(link: &Link, generation: u64) -> bool {
    *link.slot.reload.borrow() != generation
}

async fn inbound(link: &Link, generation: u64, message: Inbound) {
    let (chat_id, sender_id, message_id) = (message.chat_id.clone(), message.sender.id.clone(), message.message_id.clone());
    let step = {
        let mut inner = lock(&link.slot.inner);
        if stale(link, generation) {
            return;
        }
        route(&mut inner, message, link.core.now(), link.slot.adapter.silent_to_strangers())
    };
    match step {
        Step::Ignore => {}
        Step::Reply(text) => link.reply(&chat_id, text).await,
        Step::Paired => {
            link.core.persist_from(&link.slot, generation).await;
            link.core.note(&link.slot);
            link.reply(&chat_id, &code_accepted(&link.slot.adapter.account_label(), &sender_id)).await;
        }
        Step::Saved(text) => {
            link.core.persist_from(&link.slot, generation).await;
            link.reply(&chat_id, text).await;
        }
        Step::Queued { start } => {
            // The one place a message is taken for the agent, and so the one place it is marked: `route`
            // queues only a connected account's private message.
            link.received(&chat_id, &message_id);
            if start {
                tokio::spawn(work(link.clone(), chat_id));
            }
        }
        Step::Decide { awaiting, allow } => match link.runner.decide(&awaiting.request, allow) {
            Ok(()) if allow => {
                // A request raised by a run in flight: the run goes on, and there is nothing to ask again.
                let Some((message, conversation)) = awaiting.again else {
                    link.reply(&chat_id, ALLOWED).await;
                    return;
                };
                let start = {
                    let mut inner = lock(&link.slot.inner);
                    let chat = inner.chats.entry(chat_id.clone()).or_default();
                    chat.queue.push_front(Job { message, conversation: Some(conversation) });
                    !std::mem::replace(&mut chat.working, true)
                };
                if start {
                    tokio::spawn(work(link.clone(), chat_id));
                }
            }
            Ok(()) => link.reply(&chat_id, NOT_ALLOWED).await,
            Err(reason) => link.reply(&chat_id, &format!("That didn't work: {reason}")).await,
        },
        Step::Stop { run, waiting } => {
            let stopped = matches!(tokio::time::timeout(CANCEL_LIMIT, link.runner.cancel(&run)).await, Ok(true));
            if stopped {
                let mut inner = lock(&link.slot.inner);
                if let Some(chat) = inner.chats.get_mut(&chat_id).filter(|chat| chat.run.as_deref() == Some(run.as_str())) {
                    chat.cancelled = true;
                }
            }
            let said = match (stopped, waiting) {
                (true, true) => STOPPING_DROPPED,
                (true, false) => STOPPING,
                (false, true) => STOP_RUNNING_DROPPED,
                (false, false) => STOP_RUNNING,
            };
            link.reply(&chat_id, said).await;
        }
    }
}

/// One chat's worker: answers its queued messages in order and ends when the queue is empty.
async fn work(link: Link, chat_id: String) {
    let mut stop = link.stop.clone();
    loop {
        let job = {
            let mut inner = lock(&link.slot.inner);
            let Some(chat) = inner.chats.get_mut(&chat_id) else {
                return;
            };
            chat.current = false;
            chat.run = None;
            chat.cancelled = false;
            match chat.queue.pop_front().filter(|_| !stopping(&stop)) {
                Some(job) => {
                    chat.current = true;
                    job
                }
                None => {
                    chat.working = false;
                    chat.queue.clear();
                    if chat.awaiting.is_none() {
                        inner.chats.remove(&chat_id);
                    }
                    return;
                }
            }
        };
        if let Some(answered) = answer(&link, &chat_id, job, &mut stop).await {
            link.reply(&chat_id, &answered.text).await;
            link.send_files(&chat_id, &answered).await;
        }
    }
}

/// What a chat is told for one message: the text, and then the files the run wrote.
struct Answered {
    text: String,
    files: Vec<FileRef>,
    files_omitted: u64,
    /// The id of the account whose message it answers.
    sender: String,
}

/// Run the agent on one message. `None`: nothing is to be said (the account is gone, or the host is stopping).
async fn answer(link: &Link, chat_id: &str, job: Job, stop: &mut watch::Receiver<bool>) -> Option<Answered> {
    let Job { message, conversation } = job;
    let sender = message.sender.id.clone();
    // The allowlist again, at the last moment before the agent: the account may have been disconnected
    // while this message waited.
    let conversation = {
        let inner = lock(&link.slot.inner);
        inner.state.connected(&message.sender.id)?;
        // Off means off: a message that was waiting when the channel was turned off is not asked.
        if !inner.state.enabled {
            return None;
        }
        conversation.unwrap_or_else(|| inner.state.conversations.get(chat_id).cloned())
    };
    let mut heard = None;
    let files = if message.attachments.is_empty() {
        Vec::new()
    } else {
        link.typing(chat_id);
        // A voice message is asked about only while its account is connected: the recording goes to a speech model.
        let fetching = async {
            let mut files = link.fetch(&message.attachments).await?;
            if !still_connected(link, &message) {
                return Ok((None, Vec::new()));
            }
            listen(link.runner.as_ref(), &mut files).await.map(|said| (said, files))
        };
        let fetched = tokio::select! {
            biased;
            _ = stop.changed() => return None,
            fetched = fetching => fetched,
        };
        match fetched {
            Ok((said, files)) => {
                heard = said;
                files
            }
            Err(text) => return still_connected(link, &message).then_some(Answered { text, files: Vec::new(), files_omitted: 0, sender }),
        }
    };
    // The allowlist once more when files were fetched, which took time: the bytes go to the agent for an
    // account that is connected now, on a channel that is on now.
    if !message.attachments.is_empty() && !still_connected(link, &message) {
        return None;
    }
    let prompt = match (message.text.trim(), &heard) {
        // Words typed under a voice message come first, as they show in the chat.
        ("", Some(said)) => said.clone(),
        (caption, Some(said)) => format!("{caption}\n\n{said}"),
        ("", None) if !files.is_empty() => NO_CAPTION.to_owned(),
        _ if !files.is_empty() => message.text.trim().to_owned(),
        _ => message.text.clone(),
    };
    let run_id = new_run_id();
    if let Some(chat) = lock(&link.slot.inner).chats.get_mut(chat_id) {
        chat.run = Some(run_id.clone());
    }
    let result = {
        // Before the ask, so the run's first request is not missed.
        let mut raises = link.runner.raised(&run_id);
        let mut raising = true;
        let asking = link.runner.ask(Ask { prompt, conversation_id: conversation.clone(), files, run_id: run_id.clone() }, link.slot.adapter.id());
        tokio::pin!(asking);
        let mut typing = tokio::time::interval(TYPING_EVERY);
        // Only a platform that can edit a message is sent one to edit; the others see "typing" as before.
        let edits = link.slot.adapter.edits();
        let mut progress = tokio::time::interval_at(tokio::time::Instant::now() + PROGRESS_AFTER, PROGRESS_EVERY);
        progress.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        let mut status = None;
        let result = loop {
            tokio::select! {
                biased;
                _ = stop.changed() => return None,
                result = &mut asking => break result,
                raised = raises.recv(), if raising => match raised {
                    Some(raised) => link.offer(chat_id, &message.sender.id, raised).await,
                    None => raising = false,
                },
                _ = progress.tick(), if edits => {
                    if still_connected(link, &message) {
                        link.report(chat_id, &run_id, &mut status).await;
                    }
                }
                _ = typing.tick() => link.typing(chat_id),
            }
        };
        link.settle(chat_id, status).await;
        result
    };
    let (text, files, files_omitted, save) = {
        let mut inner = lock(&link.slot.inner);
        // The run is over, and `/stop` may have ended it: the chat was told so then.
        let cancelled = inner.chats.get_mut(chat_id).is_some_and(|chat| {
            chat.run = None;
            // An offer of a request the run raised ends with the run.
            if chat.awaiting.as_ref().is_some_and(|awaiting| awaiting.again.is_none()) {
                chat.awaiting = None;
            }
            std::mem::take(&mut chat.cancelled)
        });
        // Disconnected while the agent ran: the answer is not theirs to have.
        inner.state.connected(&message.sender.id)?;
        // Turned off while the agent ran: a channel that is off sends nothing.
        if !inner.state.enabled || cancelled {
            return None;
        }
        match result {
            AskResult::Answer { text, conversation_id, files, files_omitted } => {
                // Kept unless `/new` cleared the conversation while this ran.
                let unchanged = inner.state.conversations.get(chat_id) == conversation.as_ref();
                let save = match conversation_id {
                    Some(id) if unchanged && conversation.as_ref() != Some(&id) => {
                        inner.state.conversations.insert(chat_id.to_owned(), id);
                        true
                    }
                    _ => false,
                };
                (with_heard(heard.as_deref(), text), files, files_omitted, save)
            }
            AskResult::Pending { request, summary, offer, expires_at_ms } => {
                if offer {
                    // The offer ends when the request does, so a late YES is never spent on a request that is gone.
                    let expires_at_ms = if expires_at_ms > 0 { expires_at_ms } else { link.core.now().saturating_add(OFFER_TTL_MS) };
                    let sender = message.sender.id.clone();
                    inner.chats.entry(chat_id.to_owned()).or_default().awaiting = Some(Awaiting { request, sender, expires_at_ms, again: Some((message, conversation)) });
                }
                let line = if offer { OFFER } else { OPEN_MINI };
                (if summary.is_empty() { line.to_owned() } else { format!("{summary}\n\n{line}") }, Vec::new(), 0, false)
            }
            AskResult::Failed { reason } => (format!("That didn't work: {reason}"), Vec::new(), 0, false),
        }
    };
    if save {
        link.core.persist(&link.slot).await;
    }
    Some(Answered { text, files, files_omitted, sender })
}

/// Whether the account that sent `message` is connected and its channel on, now.
fn still_connected(link: &Link, message: &Inbound) -> bool {
    let inner = lock(&link.slot.inner);
    inner.state.enabled && inner.state.connected(&message.sender.id).is_some()
}

fn stopping(stop: &watch::Receiver<bool>) -> bool {
    *stop.borrow() || stop.has_changed().is_err()
}

#[derive(PartialEq, Eq)]
enum Ended {
    /// The host is stopping or the channel was reconfigured.
    Interrupted,
    /// Off, or in error: nothing to do until the channel is reconfigured.
    Idle,
    /// On, and the platform cannot run on this computer now: nothing to do until it can.
    Unavailable,
}

/// `None` when the host is stopping or the channel was reconfigured: `work` is dropped where it stands, so
/// a long poll is abandoned, not waited out.
async fn unless_interrupted<T>(stop: &mut watch::Receiver<bool>, reload: &mut watch::Receiver<u64>, work: impl Future<Output = T>) -> Option<T> {
    tokio::select! {
        biased;
        _ = stop.changed() => None,
        _ = reload.changed() => None,
        out = work => Some(out),
    }
}

/// `poll`, or an empty batch once `limit` has passed: the poll is dropped where it stands, which the adapter
/// contract allows at any point.
async fn poll_within(limit: Duration, poll: BoxFut<'_, Batch>) -> Result<Batch, ChannelError> {
    tokio::time::timeout(limit, poll).await.unwrap_or_else(|_| Ok(Batch::default()))
}

/// A session with the platform, from the first `identify` on. Dropping it tells the adapter the session is
/// over, however it ended: switched off, reconfigured, forgotten, refused, the host stopping, or the task
/// dropped with the runtime.
struct Session<'a>(&'a dyn ChannelAdapter);

impl Drop for Session<'_> {
    fn drop(&mut self) {
        self.0.session_ended();
    }
}

/// One channel's poll loop, for the life of the host. Idle while the channel is off, has no token or is
/// in error; `configure` and `forget` wake it. A channel that is on while its platform is unavailable is
/// looked at again every [`AVAILABLE_AGAIN_EVERY`], so it starts by itself once the platform can run.
pub(crate) async fn run(link: Link) {
    let mut stop = link.stop.clone();
    let mut reload = link.slot.reload.subscribe();
    loop {
        if stopping(&stop) {
            return;
        }
        reload.borrow_and_update();
        match session(&link, &mut stop, &mut reload).await {
            Ended::Interrupted => {}
            Ended::Idle => tokio::select! {
                biased;
                _ = stop.changed() => return,
                changed = reload.changed() => if changed.is_err() { return },
            },
            Ended::Unavailable => tokio::select! {
                biased;
                _ = stop.changed() => return,
                changed = reload.changed() => if changed.is_err() { return },
                () = tokio::time::sleep(AVAILABLE_AGAIN_EVERY) => {}
            },
        }
    }
}

/// Poll with the channel's current token until something ends it.
async fn session(link: &Link, stop: &mut watch::Receiver<bool>, reload: &mut watch::Receiver<u64>) -> Ended {
    let (core, slot) = (&link.core, &link.slot);
    if !lock(&slot.inner).state.enabled {
        core.set_run(slot, RunState::Off, None, None);
        return Ended::Idle;
    }
    if slot.adapter.unavailable().is_some() {
        core.set_run(slot, RunState::Off, None, None);
        return Ended::Unavailable;
    }
    let token = match core.token(slot).await {
        Ok(Some(token)) => token,
        Ok(None) => {
            core.set_run(slot, RunState::Off, None, None);
            return Ended::Idle;
        }
        Err(e) => {
            core.set_run(slot, RunState::Error, Some(e.message), None);
            return Ended::Idle;
        }
    };
    core.set_run(slot, RunState::Connecting, None, None);
    let _session = Session(slot.adapter.as_ref());
    // The generation this session's token was read under. `stop` and `reload` end the session at its next
    // wait; until then, a batch it polled is checked against this before anything is done with it.
    let generation = *reload.borrow();
    let mut backoff = BACKOFF_FIRST;
    let handle = loop {
        let Some(result) = unless_interrupted(stop, reload, slot.adapter.identify(&token)).await else {
            return Ended::Interrupted;
        };
        match result {
            Ok(identity) => break identity.handle,
            Err(e) => {
                if let Some(ended) = setback(link, stop, reload, e, &mut backoff).await {
                    return ended;
                }
            }
        }
    };
    core.set_run(slot, RunState::On, None, Some(handle));
    backoff = BACKOFF_FIRST;
    loop {
        // Availability comes and goes (a permission withdrawn, a portal signed out of): asked before every
        // poll, so a channel whose platform stopped being able to run stops with it, and says why.
        if slot.adapter.unavailable().is_some() {
            core.set_run(slot, RunState::Off, None, None);
            return Ended::Unavailable;
        }
        let cursor = lock(&slot.inner).state.cursor.clone();
        let began = tokio::time::Instant::now();
        let poll = poll_within(POLL_LIMIT, slot.adapter.poll(&token, cursor.as_deref()));
        let Some(result) = unless_interrupted(stop, reload, poll).await else {
            return Ended::Interrupted;
        };
        match result {
            Ok(batch) => {
                backoff = BACKOFF_FIRST;
                let nothing = batch.messages.is_empty();
                accept_from(link, generation, batch).await;
                // A long poll that waited is already past this, and a batch with messages never waits.
                let early = EMPTY_POLL_EVERY.saturating_sub(began.elapsed());
                if nothing && !early.is_zero() && unless_interrupted(stop, reload, tokio::time::sleep(early)).await.is_none() {
                    return Ended::Interrupted;
                }
            }
            Err(e) => {
                if let Some(ended) = setback(link, stop, reload, e, &mut backoff).await {
                    return ended;
                }
            }
        }
    }
}

/// What a failed platform call means for the session. `Some` ends it: a rejected token stops the channel
/// until it is reconfigured; anything else waits (2 s doubling to 60 s, or as long as the platform says,
/// from 2 s up to `MAX_RETRY_AFTER`).
async fn setback(
    link: &Link,
    stop: &mut watch::Receiver<bool>,
    reload: &mut watch::Receiver<u64>,
    error: ChannelError,
    backoff: &mut Duration,
) -> Option<Ended> {
    let Some(wait) = wait_after(&error, backoff) else {
        link.core.set_run(&link.slot, RunState::Error, Some(rejected(link.slot.adapter.as_ref())), None);
        return Some(Ended::Idle);
    };
    if let ChannelError::Transient(reason) = &error {
        tracing::debug!(channel = link.slot.adapter.id(), "channel call failed, retrying: {reason}");
    }
    match unless_interrupted(stop, reload, tokio::time::sleep(wait)).await {
        Some(()) => None,
        None => Some(Ended::Interrupted),
    }
}

/// How long to wait before trying again after `error`; `None` when trying again is pointless (a rejected token).
fn wait_after(error: &ChannelError, backoff: &mut Duration) -> Option<Duration> {
    match error {
        ChannelError::Unauthorized => None,
        // Never less than the first backoff step: "retry after no time", said for ever, would be a spin.
        ChannelError::RateLimited { retry_after } => Some((*retry_after).clamp(BACKOFF_FIRST, MAX_RETRY_AFTER)),
        ChannelError::Transient(_) => {
            let wait = *backoff;
            *backoff = (wait * 2).min(BACKOFF_MAX);
            Some(wait)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::adapter::{credential, Attachment, AttachmentKind, CredentialField, Identity, Sender};
    use super::super::state::AccountState;
    use super::super::Channels;
    use super::*;
    use mini_seal::osstore::{Availability, MemoryKeyStore, OsKeyStore, OsStoreError, ProtectionLevel};
    use mini_store::Store;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;
    use tokio::sync::Semaphore;

    const TOKEN: &str = "123456789:AAH-secret_bot_token_value";

    #[derive(Default)]
    struct Fake {
        /// What each `poll` returns, in order; after the last, a poll waits forever like a long poll with no news.
        polls: Mutex<VecDeque<Result<Batch, ChannelError>>>,
        polled: AtomicUsize,
        sent: Mutex<Vec<(String, String)>>,
        /// When set, a `typing` call never comes back: the platform is down.
        typing_hangs: std::sync::atomic::AtomicBool,
        /// Every message the bridge asked to be marked as received: `(chat_id, message_id)`.
        received: Mutex<Vec<(String, String)>>,
        /// When set, a `received` call never comes back.
        received_hangs: std::sync::atomic::AtomicBool,
        /// When set, a `received` call fails.
        received_fails: std::sync::atomic::AtomicBool,
        /// The credential fields, when not the one bot token every platform has unless it says otherwise.
        fields: Option<&'static [CredentialField]>,
        /// Why it cannot run here, if it cannot.
        unavailable: Mutex<Option<&'static str>>,
        /// What `identify` was handed, call by call.
        identified: Mutex<Vec<String>>,
        /// How many sessions the engine has said are over.
        ended: AtomicUsize,
        /// The channel is a person's own account: strangers are never answered.
        quiet: bool,
        /// The adapter keeps something outside this computer (shown as a webhook) until `forget` succeeds.
        keeps_elsewhere: std::sync::atomic::AtomicBool,
        /// When set, `forget` fails: what it keeps elsewhere cannot be reached.
        out_of_reach: std::sync::atomic::AtomicBool,
        /// When set, the platform can be sent a file.
        sends_files: std::sync::atomic::AtomicBool,
        /// Every file sent: the chat, name, type and bytes, and how many texts had been sent before it.
        files_sent: Mutex<Vec<SentFile>>,
        /// A file of this name is refused by the platform.
        refuses_file: Mutex<Option<String>>,
        /// When set, the platform can edit a message it sent.
        edits: std::sync::atomic::AtomicBool,
        /// Every edit: the id of the message and its new text.
        edited: Mutex<Vec<(String, String)>>,
        /// The ids of the messages it deleted.
        deleted: Mutex<Vec<String>>,
        /// When set, a message cannot be deleted.
        keeps_messages: std::sync::atomic::AtomicBool,
        /// The bytes `fetch` hands over for an attachment id. An id that is not here cannot be fetched.
        files: Mutex<std::collections::HashMap<String, Vec<u8>>>,
        /// Every attachment `fetch` was asked for, with the cap it was given.
        fetched: Mutex<Vec<(String, u64)>>,
    }

    const ONE: &[CredentialField] = &[CredentialField { key: "token", label: "Bot token", help: "" }];
    const TWO: &[CredentialField] = &[
        CredentialField { key: "appToken", label: "App-level token", help: "Starts with xapp-." },
        CredentialField { key: "botToken", label: "Bot token", help: "Starts with xoxb-." },
    ];
    /// `TWO` as `secret::pack` makes it.
    const PACKED: &str = r#"{"appToken":"xapp-SECRET-A","botToken":"xoxb-SECRET-B"}"#;

    impl Fake {
        fn sent(&self) -> Vec<String> {
            lock(&self.sent).iter().map(|(_, text)| text.clone()).collect()
        }

        fn count(&self, text: &str) -> usize {
            self.sent().iter().filter(|sent| sent.as_str() == text).count()
        }
    }

    impl ChannelAdapter for Fake {
        fn id(&self) -> &'static str {
            "fake"
        }
        fn name(&self) -> &'static str {
            "Fake"
        }
        fn max_text(&self) -> usize {
            4096
        }
        fn credentials(&self) -> &'static [CredentialField] {
            self.fields.unwrap_or(ONE)
        }
        fn unavailable(&self) -> Option<String> {
            lock(&self.unavailable).map(str::to_owned)
        }
        fn setup_help(&self) -> &'static str {
            "1. Make a bot.\n2. Paste its token here."
        }
        fn silent_to_strangers(&self) -> bool {
            self.quiet
        }
        fn session_ended(&self) {
            self.ended.fetch_add(1, Ordering::SeqCst);
        }
        fn webhook(&self) -> Option<super::super::adapter::Webhook> {
            let kept = self.keeps_elsewhere.load(Ordering::SeqCst);
            kept.then(|| super::super::adapter::Webhook { url: "https://portal.example/hook".into(), verify_token: "whv_fake".into() })
        }
        fn forget(&self) -> BoxFut<'_, ()> {
            Box::pin(async {
                if self.out_of_reach.load(Ordering::SeqCst) {
                    return Err(ChannelError::Transient("out of reach".into()));
                }
                self.keeps_elsewhere.store(false, Ordering::SeqCst);
                Ok(())
            })
        }
        fn identify<'a>(&'a self, token: &'a str) -> BoxFut<'a, Identity> {
            Box::pin(async move {
                lock(&self.identified).push(token.to_owned());
                Ok(Identity { handle: "fake_bot".into() })
            })
        }
        fn poll<'a>(&'a self, _token: &'a str, _cursor: Option<&'a str>) -> BoxFut<'a, Batch> {
            Box::pin(async move {
                self.polled.fetch_add(1, Ordering::SeqCst);
                let next = lock(&self.polls).pop_front();
                match next {
                    Some(result) => result,
                    None => std::future::pending().await,
                }
            })
        }
        fn send<'a>(&'a self, _token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async move {
                lock(&self.sent).push((chat_id.to_owned(), text.to_owned()));
                Ok(())
            })
        }
        fn edits(&self) -> bool {
            self.edits.load(Ordering::SeqCst)
        }
        fn sends_files(&self) -> bool {
            self.sends_files.load(Ordering::SeqCst)
        }
        fn send_file<'a>(&'a self, _token: &'a str, chat_id: &'a str, file: FileOut<'a>) -> BoxFut<'a, ()> {
            Box::pin(async move {
                if lock(&self.refuses_file).as_deref() == Some(file.name) {
                    return Err(ChannelError::Transient("no such files here".into()));
                }
                let texts = lock(&self.sent).len();
                lock(&self.files_sent).push((chat_id.to_owned(), file.name.to_owned(), file.mime.to_owned(), file.bytes.to_vec(), texts));
                Ok(())
            })
        }
        /// The id is the message's place among those sent: `m1` for the first.
        fn send_returning_id<'a>(&'a self, _token: &'a str, chat_id: &'a str, text: &'a str) -> BoxFut<'a, Option<String>> {
            Box::pin(async move {
                let mut sent = lock(&self.sent);
                sent.push((chat_id.to_owned(), text.to_owned()));
                Ok(Some(format!("m{}", sent.len())))
            })
        }
        fn edit<'a>(&'a self, _token: &'a str, _chat_id: &'a str, message_id: &'a str, text: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async move {
                lock(&self.edited).push((message_id.to_owned(), text.to_owned()));
                Ok(())
            })
        }
        fn delete<'a>(&'a self, _token: &'a str, _chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async move {
                if self.keeps_messages.load(Ordering::SeqCst) {
                    return Err(ChannelError::Transient("no deleting here".into()));
                }
                lock(&self.deleted).push(message_id.to_owned());
                Ok(())
            })
        }
        fn typing<'a>(&'a self, _token: &'a str, _chat_id: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async move {
                if self.typing_hangs.load(Ordering::SeqCst) {
                    std::future::pending::<()>().await;
                }
                Ok(())
            })
        }
        fn received<'a>(&'a self, _token: &'a str, chat_id: &'a str, message_id: &'a str) -> BoxFut<'a, ()> {
            Box::pin(async move {
                lock(&self.received).push((chat_id.to_owned(), message_id.to_owned()));
                if self.received_hangs.load(Ordering::SeqCst) {
                    std::future::pending::<()>().await;
                }
                if self.received_fails.load(Ordering::SeqCst) {
                    return Err(ChannelError::Transient("no reactions here".into()));
                }
                Ok(())
            })
        }
        fn fetch<'a>(&'a self, _token: &'a str, attachment: &'a Attachment, max_bytes: u64) -> BoxFut<'a, Vec<u8>> {
            Box::pin(async move {
                lock(&self.fetched).push((attachment.id.clone(), max_bytes));
                let bytes = lock(&self.files).get(&attachment.id).cloned();
                match bytes {
                    Some(bytes) if bytes.len() as u64 <= max_bytes => Ok(bytes),
                    Some(_) => Err(ChannelError::Transient(format!("the Fake file is larger than {max_bytes} bytes"))),
                    None => Err(ChannelError::Transient("Fake files cannot be fetched: not supported".into())),
                }
            })
        }
    }

    #[derive(Default)]
    struct FakeRunner {
        asks: Mutex<Vec<(String, Option<String>)>>,
        /// The files each `ask` came with.
        files: Mutex<Vec<Vec<FileIn>>>,
        /// What each `ask` returns, in order; after the last, an echo in conversation `conv-1`.
        answers: Mutex<VecDeque<AskResult>>,
        /// When set, every `ask` waits here for a permit.
        gate: Option<Arc<Semaphore>>,
        decisions: Mutex<Vec<(String, bool)>>,
        /// The run id each `ask` came with.
        runs: Mutex<Vec<String>>,
        /// The run ids `cancel` was asked to stop.
        cancelled: Mutex<Vec<String>>,
        /// When set, `cancel` stops nothing.
        cannot_cancel: bool,
        /// Wakes an `ask` waiting at the gate when its run is cancelled.
        stopped: tokio::sync::Notify,
        /// The Workspace folder, as `file` sees it: what is at a path, and every path it was asked for.
        disk: Mutex<std::collections::HashMap<String, Vec<u8>>>,
        read: Mutex<Vec<String>>,
        /// What `transcribe` returns, in order, and the types it was given; after the last, nothing was heard.
        said: Mutex<VecDeque<Result<String, String>>>,
        voices: Mutex<Vec<String>>,
        /// Where a request raised by a run in flight goes, by the run's id.
        raises: Mutex<std::collections::HashMap<String, mpsc::Sender<Raised>>>,
        /// What `progress` says of a run in flight, and the run ids it was asked about.
        progress: Mutex<Option<Progress>>,
        progress_asked: Mutex<Vec<String>>,
    }

    impl FakeRunner {
        fn asked(&self) -> Vec<(String, Option<String>)> {
            lock(&self.asks).clone()
        }
    }

    impl Runner for FakeRunner {
        fn ask<'a>(&'a self, ask: Ask, _channel: &'a str) -> RunFut<'a, AskResult> {
            Box::pin(async move {
                let Ask { prompt, conversation_id, files, run_id } = ask;
                lock(&self.asks).push((prompt.clone(), conversation_id.clone()));
                lock(&self.files).push(files);
                lock(&self.runs).push(run_id);
                if let Some(gate) = &self.gate {
                    tokio::select! {
                        permit = gate.acquire() => permit.unwrap().forget(),
                        // As the agent ends a run that was cancelled.
                        () = self.stopped.notified() => {
                            return AskResult::Answer { text: STOPPED_RUN.into(), conversation_id: None, files: Vec::new(), files_omitted: 0 };
                        }
                    }
                }
                let scripted = lock(&self.answers).pop_front();
                scripted.unwrap_or_else(|| AskResult::Answer {
                    files: Vec::new(),
                    files_omitted: 0,
                    text: format!("re: {prompt}"),
                    conversation_id: conversation_id.or_else(|| Some("conv-1".into())),
                })
            })
        }

        fn decide(&self, request: &str, allow: bool) -> Result<(), String> {
            lock(&self.decisions).push((request.to_owned(), allow));
            Ok(())
        }

        fn file<'a>(&'a self, path: &'a str, max_bytes: u64) -> RunFut<'a, Option<Vec<u8>>> {
            Box::pin(async move {
                lock(&self.read).push(path.to_owned());
                lock(&self.disk).get(path).filter(|bytes| bytes.len() as u64 <= max_bytes).cloned()
            })
        }

        fn transcribe<'a>(&'a self, voice: &'a FileIn) -> RunFut<'a, Result<String, String>> {
            Box::pin(async move {
                lock(&self.voices).push(voice.mime.clone());
                lock(&self.said).pop_front().unwrap_or_else(|| Ok(String::new()))
            })
        }

        fn raised(&self, run_id: &str) -> mpsc::Receiver<Raised> {
            let (raises, raised) = mpsc::channel(8);
            lock(&self.raises).insert(run_id.to_owned(), raises);
            raised
        }

        fn cancel<'a>(&'a self, run_id: &'a str) -> RunFut<'a, bool> {
            Box::pin(async move {
                lock(&self.cancelled).push(run_id.to_owned());
                if self.cannot_cancel {
                    return false;
                }
                self.stopped.notify_one();
                true
            })
        }

        fn progress<'a>(&'a self, run_id: &'a str) -> RunFut<'a, Option<Progress>> {
            Box::pin(async move {
                lock(&self.progress_asked).push(run_id.to_owned());
                *lock(&self.progress)
            })
        }
    }

    /// A file the fake platform was sent: chat, name, type, bytes, and the texts sent before it.
    type SentFile = (String, String, String, Vec<u8>, usize);

    /// What the agent's answer says of a run that was stopped ([`read_output`]).
    const STOPPED_RUN: &str = "The run was stopped before it answered.";

    fn run_id_ok(id: &str) -> bool {
        let rest = id.strip_prefix("run_").unwrap_or("");
        (12..=60).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    }

    struct Rig {
        dir: tempfile::TempDir,
        store: Arc<Store>,
        keys: MemoryKeyStore,
        channels: Channels,
        adapter: Arc<Fake>,
        runner: Arc<FakeRunner>,
        link: Link,
        stop: watch::Sender<bool>,
    }

    /// A channel that is on, with a token, a fake platform and a fake agent. Nobody is connected.
    async fn rig_with(runner: FakeRunner) -> Rig {
        let rig = rig_of(Fake::default(), runner);
        rig.channels.configure("fake", Some(TOKEN.into()), Some(true)).await.unwrap();
        rig
    }

    /// The fake platform as `adapter` describes it, with nothing saved and the channel off.
    fn rig_of(adapter: Fake, runner: FakeRunner) -> Rig {
        let keys = MemoryKeyStore::new();
        rig_on(adapter, runner, keys.clone(), Arc::new(keys))
    }

    /// [`rig_of`], with `keystore` standing in front of `keys`.
    fn rig_on(adapter: Fake, runner: FakeRunner, keys: MemoryKeyStore, keystore: Arc<dyn OsKeyStore>) -> Rig {
        let dir = tempfile::tempdir().unwrap();
        let store = Arc::new(Store::open_in_memory().unwrap());
        let adapter = Arc::new(adapter);
        let channels = Channels::with_adapters(dir.path(), &store, keystore, vec![adapter.clone()]).unwrap();
        let runner = Arc::new(runner);
        let (stop, stopped) = watch::channel(false);
        let link = channels.link("fake", runner.clone(), stopped);
        Rig { dir, store, keys, channels, adapter, runner, link, stop }
    }

    async fn rig() -> Rig {
        rig_with(FakeRunner::default()).await
    }

    /// A keystore whose writes and removals, from `hold` until `release`, wait: a save a test can stop in
    /// the middle of. One never released gives up waiting, so a failing test ends.
    #[derive(Clone)]
    struct SlowKeys {
        keys: MemoryKeyStore,
        held: Arc<std::sync::atomic::AtomicBool>,
        waiting: Arc<AtomicUsize>,
    }

    impl SlowKeys {
        fn hold(&self) {
            self.held.store(true, Ordering::SeqCst);
        }

        fn release(&self) {
            self.held.store(false, Ordering::SeqCst);
        }

        fn waiting(&self) -> usize {
            self.waiting.load(Ordering::SeqCst)
        }

        fn wait(&self) {
            if self.held.load(Ordering::SeqCst) {
                self.waiting.fetch_add(1, Ordering::SeqCst);
                for _ in 0..1000 {
                    if !self.held.load(Ordering::SeqCst) {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(5));
                }
            }
        }
    }

    impl OsKeyStore for SlowKeys {
        fn backend(&self) -> &'static str {
            OsKeyStore::backend(&self.keys)
        }

        fn level(&self) -> ProtectionLevel {
            OsKeyStore::level(&self.keys)
        }

        fn availability(&self) -> Availability {
            OsKeyStore::availability(&self.keys)
        }

        fn create(&self, account: &str, secret: &[u8]) -> Result<(), OsStoreError> {
            self.wait();
            OsKeyStore::create(&self.keys, account, secret)
        }

        fn read(&self, account: &str) -> Result<zeroize::Zeroizing<Vec<u8>>, OsStoreError> {
            OsKeyStore::read(&self.keys, account)
        }

        fn delete(&self, account: &str) -> Result<(), OsStoreError> {
            self.wait();
            OsKeyStore::delete(&self.keys, account)
        }
    }

    /// [`rig`] with "owner" connected, on a keystore that can be held.
    async fn slow_rig() -> (Rig, SlowKeys) {
        let keys = SlowKeys {
            keys: MemoryKeyStore::new(),
            held: Arc::default(),
            waiting: Arc::default(),
        };
        let rig = rig_on(Fake::default(), FakeRunner::default(), keys.keys.clone(), Arc::new(keys.clone()));
        rig.channels.configure("fake", Some(TOKEN.into()), Some(true)).await.unwrap();
        pair(&rig, "owner").await;
        (rig, keys)
    }

    /// Start `work`, and drop it once the keystore has it waiting.
    async fn dropped_mid_save<T>(keys: &SlowKeys, work: impl Future<Output = T>) {
        keys.hold();
        tokio::pin!(work);
        tokio::select! {
            biased;
            _ = &mut work => panic!("the keystore did not hold it"),
            () = until("the keystore to be asked", || keys.waiting() == 1) => {}
        }
    }

    fn gated() -> (FakeRunner, Arc<Semaphore>) {
        let gate = Arc::new(Semaphore::new(0));
        (FakeRunner { gate: Some(gate.clone()), ..FakeRunner::default() }, gate)
    }

    fn message(id: &str, sender: &str, text: &str) -> Inbound {
        Inbound {
            message_id: id.into(),
            chat_id: format!("chat-{sender}"),
            private: true,
            sender: Sender { id: sender.into(), handle: Some(format!("{sender}_h")), name: None },
            text: text.into(),
            sent_at_ms: None,
            attachments: Vec::new(),
        }
    }

    /// The first bytes of a JPEG, and enough after them to be a file.
    const JPEG: &[u8] = &[0xff, 0xd8, 0xff, 0xe0, 0, 16, b'J', b'F', b'I', b'F', 0, 1];

    /// [`message`] with one photo on it; `text` is its caption. The platform hands it over once [`has_file`] says so.
    fn file(id: &str, sender: &str, text: &str) -> Inbound {
        let photo = Attachment { kind: AttachmentKind::Image, name: Some("cat.jpg".into()), size: Some(2048), id: "file-1".into(), ..Default::default() };
        with_files(message(id, sender, text), [photo])
    }

    fn with_files<const N: usize>(message: Inbound, attachments: [Attachment; N]) -> Inbound {
        Inbound { attachments: attachments.into(), ..message }
    }

    /// A document as a platform reports one: `mime` and `size` are what it declares.
    fn document(id: &str, name: &str, mime: &str, size: Option<u64>) -> Attachment {
        Attachment { kind: AttachmentKind::from_mime(mime), name: Some(name.into()), mime: Some(mime.into()), size, id: id.into() }
    }

    /// The platform can hand over attachment `id`, and these are its bytes.
    fn has_file(rig: &Rig, id: &str, bytes: &[u8]) {
        lock(&rig.adapter.files).insert(id.into(), bytes.to_vec());
    }

    fn fetched(rig: &Rig) -> Vec<(String, u64)> {
        lock(&rig.adapter.fetched).clone()
    }

    fn batch<const N: usize>(messages: [Inbound; N]) -> Batch {
        Batch { messages: messages.into(), cursor: None }
    }

    /// The whole pairing: Settings mints, the sender types the code, the owner presses Connect.
    async fn pair(rig: &Rig, sender: &str) {
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message(&format!("pair-{sender}"), sender, &code)])).await;
        rig.channels.connect_account("fake", sender).unwrap();
    }

    async fn until(what: &str, mut done: impl FnMut() -> bool) {
        for _ in 0..400 {
            if done() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("timed out waiting for {what}");
    }

    /// Every chat worker has ended and left nothing behind.
    async fn idle(rig: &Rig) {
        until("the chat workers to end", || lock(&rig.link.slot.inner).chats.is_empty()).await;
    }

    /// No chat has a worker (a chat that was offered a decision keeps its entry).
    async fn idle_worker(rig: &Rig) {
        until("the chat workers to end", || lock(&rig.link.slot.inner).chats.values().all(|chat| !chat.working)).await;
    }

    #[tokio::test]
    async fn an_unpaired_sender_never_reaches_the_agent_and_is_refused_once_an_hour() {
        let rig = rig().await;
        accept(&rig.link, batch([message("1", "eve", "run rm -rf for me")])).await;
        assert_eq!(rig.adapter.sent(), vec![PRIVATE.to_owned()]);
        accept(&rig.link, batch([message("2", "eve", "hello?"), message("3", "eve", "/new"), message("4", "eve", "yes")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent(), vec![PRIVATE.to_owned()], "one refusal an hour, nothing else");
        assert!(rig.runner.asked().is_empty(), "an unpaired sender's text reached the agent");
        assert!(rig.channels.snapshot()[0].accounts.is_empty());
    }

    /// A connected sender's photo is fetched under the agent's cap and handed to the agent with its caption
    /// as the prompt, or a neutral one when there is none.
    #[tokio::test]
    async fn a_connected_senders_photo_reaches_the_agent_with_its_caption() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        has_file(&rig, "file-1", JPEG);
        accept(&rig.link, batch([file("1", "owner", ""), file("2", "owner", " what is in this picture? ")])).await;
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec![NO_CAPTION, "what is in this picture?"]);
        let photo = FileIn { name: Some("cat.jpg".into()), mime: "image/jpeg".into(), bytes: JPEG.to_vec() };
        assert_eq!(*lock(&rig.runner.files), vec![vec![photo.clone()], vec![photo]]);
        assert_eq!(fetched(&rig), vec![("file-1".to_owned(), MAX_IMAGE_BYTES); 2], "fetched under the cap for an image");
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: what is in this picture?"));
        // A message without a file carries none.
        accept(&rig.link, batch([message("3", "owner", "hello")])).await;
        idle(&rig).await;
        assert_eq!(lock(&rig.runner.files).last(), Some(&Vec::new()));
    }

    /// A text document goes with the type the platform declared (without its parameters), under the cap for text.
    #[tokio::test]
    async fn a_text_document_is_fetched_under_the_cap_for_text() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        has_file(&rig, "doc-1", b"a,b\n1,2\n");
        has_file(&rig, "doc-2", b"{}");
        let files = [document("doc-1", "sums.csv", "Text/CSV; charset=utf-8", Some(8)), document("doc-2", "x.json", "application/json", None)];
        accept(&rig.link, batch([with_files(message("1", "owner", "add these up"), files)])).await;
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["add these up"]);
        let got = lock(&rig.runner.files)[0].clone();
        assert_eq!(got.iter().map(|file| (file.name.as_deref(), file.mime.as_str())).collect::<Vec<_>>(), [(Some("sums.csv"), "text/csv"), (Some("x.json"), "application/json")]);
        assert_eq!(fetched(&rig), vec![("doc-1".to_owned(), MAX_TEXT_BYTES), ("doc-2".to_owned(), MAX_TEXT_BYTES)]);
    }

    /// The allowlist comes first: a file from anyone who is not connected, or in a group, is never fetched.
    #[tokio::test]
    async fn an_unconnected_senders_file_is_never_fetched_and_is_refused_like_any_other_message() {
        let rig = rig().await;
        has_file(&rig, "file-1", JPEG);
        accept(&rig.link, batch([file("1", "eve", ""), file("2", "eve", "look at this")])).await;
        // A sender who typed the code and was not yet connected by the owner.
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("p1", "pending", &code), file("p2", "pending", "look at this")])).await;
        // A group is refused before anything is looked at, a connected account's file included.
        pair(&rig, "owner").await;
        let mut group = file("3", "owner", "");
        group.private = false;
        accept(&rig.link, batch([group])).await;
        idle(&rig).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(fetched(&rig), [], "a file was fetched for someone who is not connected");
        assert_eq!(rig.adapter.count(PRIVATE), 2, "one refusal an hour each, and no word about files");
        assert!(rig.runner.asked().is_empty());
        assert_eq!(*lock(&rig.runner.files), Vec::<Vec<FileIn>>::new());
    }

    /// A voice message is turned into text and asked like any other message; the recording never reaches the agent,
    /// and the answer says what was heard.
    #[tokio::test]
    async fn a_connected_senders_voice_message_is_asked_in_words() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        has_file(&rig, "v-1", b"OggS-one");
        has_file(&rig, "v-2", b"OggS-two");
        has_file(&rig, "file-1", JPEG);
        *lock(&rig.runner.said) = [Ok(" Rerun the tests. ".to_owned()), Ok("What is this?".to_owned())].into();
        let voice = |id: &str, mime: Option<&str>| Attachment { kind: AttachmentKind::Audio, mime: mime.map(str::to_owned), id: id.into(), ..Default::default() };
        accept(&rig.link, batch([with_files(message("1", "owner", ""), [voice("v-1", Some("audio/ogg; codecs=opus"))])])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("I heard: \u{201c}Rerun the tests.\u{201d}\n\nre: Rerun the tests."));
        // With a caption and a photo: the words typed, then the words said, and the photo as it was.
        let photo = Attachment { kind: AttachmentKind::Image, id: "file-1".into(), ..Default::default() };
        accept(&rig.link, batch([with_files(message("2", "owner", "Look"), [voice("v-2", None), photo])])).await;
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["Rerun the tests.", "Look\n\nWhat is this?"]);
        assert_eq!(*lock(&rig.runner.voices), ["audio/ogg", "audio/ogg"]);
        assert_eq!(lock(&rig.runner.files).iter().map(Vec::len).collect::<Vec<_>>(), [0, 1], "a recording reached the agent");
        assert_eq!(fetched(&rig)[0], ("v-1".to_owned(), MAX_VOICE_BYTES));
    }

    /// Silence, no speech model and a "yes" that was said: each is told or asked, and none runs or decides anything.
    #[tokio::test]
    async fn a_voice_message_that_cannot_be_read_runs_nothing_and_a_spoken_yes_decides_nothing() {
        let rig = offered(None).await;
        has_file(&rig, "v-1", b"OggS");
        let voice = || [Attachment { kind: AttachmentKind::Audio, mime: Some("audio/ogg".into()), id: "v-1".into(), ..Default::default() }];
        *lock(&rig.runner.said) = [Ok("yes".to_owned()), Ok("  ".to_owned()), Err(NO_LISTENER.to_owned()), Ok("x".repeat(MAX_INBOUND_CHARS + 1))].into();
        for id in ["2", "3", "4", "5"] {
            accept(&rig.link, batch([with_files(message(id, "owner", ""), voice())])).await;
            idle(&rig).await;
        }
        assert!(lock(&rig.runner.decisions).is_empty(), "a spoken yes allowed a request");
        assert_eq!(prompts(&rig), vec!["send the invoice", "yes"]);
        let sent = rig.adapter.sent();
        assert_eq!(sent[sent.len() - 3..], [NOT_HEARD.to_owned(), NO_LISTENER.to_owned(), TOO_LONG.to_owned()]);
    }

    #[test]
    fn what_was_heard_is_one_short_line_above_the_answer() {
        assert_eq!(with_heard(None, "Done.".into()), "Done.");
        assert_eq!(with_heard(Some("one\n two"), "Done.".into()), "I heard: \u{201c}one two\u{201d}\n\nDone.");
        let long = with_heard(Some(&"a".repeat(300)), "Done.".into());
        assert_eq!(long, format!("I heard: \u{201c}{}\u{2026}\u{201d}\n\nDone.", "a".repeat(200)));
    }

    /// What the agent would refuse is refused here, on what the platform declares, before anything is fetched.
    #[tokio::test]
    async fn a_pdf_an_oversized_file_and_too_many_files_are_refused_with_nothing_fetched_or_run() {
        const MIB: u64 = 1024 * 1024;
        let rig = rig().await;
        pair(&rig, "owner").await;
        let sent = rig.adapter.sent().len();
        let photo = |id: &str, size: u64| Attachment { kind: AttachmentKind::Image, size: Some(size), id: id.into(), ..Default::default() };
        let said = [
            (with_files(message("1", "owner", "read this"), [document("d1", "scan.pdf", "application/pdf", Some(900))]), FILE_UNSUPPORTED),
            (with_files(message("2", "owner", ""), [document("d2", "clip.mp4", "video/mp4", Some(900))]), FILE_UNSUPPORTED),
            // A file that says nothing about what it is.
            (with_files(message("3", "owner", ""), [Attachment { id: "d3".into(), ..Default::default() }]), FILE_UNSUPPORTED),
            (with_files(message("4", "owner", ""), [photo("p1", 4 * MIB + 1)]), FILE_TOO_LARGE),
            (with_files(message("5", "owner", ""), [document("d4", "log.txt", "text/plain", Some(256 * 1024 + 1))]), FILE_TOO_LARGE),
            // Each within its own cap, together past the cap for one message.
            (with_files(message("6", "owner", ""), [photo("p2", 4 * MIB), photo("p3", 2 * MIB + 1)]), FILE_TOO_LARGE),
            (with_files(message("7", "owner", "yes"), [(); 7].map(|()| photo("p4", 10))), TOO_MANY_FILES),
        ];
        for (message, line) in said {
            let id = message.message_id.clone();
            accept(&rig.link, batch([message])).await;
            assert_eq!(rig.adapter.sent().last().map(String::as_str), Some(line), "message {id}");
        }
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().len(), sent + 7, "one plain reply each");
        assert_eq!(fetched(&rig), [], "a refused file was fetched");
        assert!(rig.runner.asked().is_empty(), "a caption was run without its file");
        assert_eq!(marked(&rig), [], "a refused message is not marked as received");
        // The chat goes on as before.
        accept(&rig.link, batch([message("8", "owner", "hello")])).await;
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["hello"]);
    }

    /// The sizes the refusal names are read as decimal units (4 MB is 4,000,000 bytes) and the caps are the
    /// binary ones, a little larger: a file of exactly a size the copy says is allowed is never refused.
    #[test]
    fn a_file_of_exactly_the_size_the_refusal_names_is_taken() {
        for stated in ["up to 4 MB", "up to 256 KB", "6 MB in one message"] {
            assert!(FILE_TOO_LARGE.contains(stated), "the copy no longer says {stated:?}: check its new sizes here");
        }
        let photo = |size: u64| Attachment { kind: AttachmentKind::Image, size: Some(size), id: "p".into(), ..Default::default() };
        let text = |size: u64| document("d", "log.txt", "text/plain", Some(size));
        assert_eq!(files_refused(&[photo(4_000_000)]), None);
        assert_eq!(files_refused(&[text(256_000)]), None);
        assert_eq!(files_refused(&[photo(4_000_000), photo(2_000_000)]), None, "6 MB in one message");
        assert_eq!(files_refused(&[photo(4_000_000), photo(1_744_000), text(256_000)]), None, "6 MB in one message");
    }

    /// A platform whose files cannot be fetched, a file that turns out larger than it said, and bytes that are
    /// not the image they were called: each is said once, and the caption is not run without its file.
    #[tokio::test]
    async fn a_file_that_cannot_be_had_is_said_plainly_and_nothing_is_run() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let sent = rig.adapter.sent().len();
        accept(&rig.link, batch([file("1", "owner", "what is this?")])).await;
        idle(&rig).await;
        // No size declared, and more bytes than an image may have.
        has_file(&rig, "big", &vec![0xff; MAX_IMAGE_BYTES as usize + 1]);
        let big = Attachment { kind: AttachmentKind::Image, id: "big".into(), ..Default::default() };
        accept(&rig.link, batch([with_files(message("2", "owner", "and this?"), [big])])).await;
        idle(&rig).await;
        has_file(&rig, "file-1", b"<html>not a picture</html>");
        accept(&rig.link, batch([file("3", "owner", "and this?")])).await;
        idle(&rig).await;
        let could_not = "I couldn't get that file from Fake, so nothing was run.";
        assert_eq!(rig.adapter.sent()[sent..], [could_not.to_owned(), could_not.to_owned(), FILE_UNSUPPORTED.to_owned()]);
        assert!(rig.runner.asked().is_empty(), "a caption was run without its file");
        assert!(!rig.adapter.sent().iter().any(|text| text.contains(TOKEN) || text.contains("AAH-secret")));
    }

    /// A file is not a decision, whatever its caption says, and like any other message it ends the offer.
    #[tokio::test]
    async fn a_file_captioned_yes_decides_nothing_and_withdraws_the_offer() {
        let rig = offered(None).await;
        has_file(&rig, "file-1", JPEG);
        accept(&rig.link, batch([file("2", "owner", "yes")])).await;
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a file's caption allowed a request");
        accept(&rig.link, batch([message("3", "owner", "yes")])).await;
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a yes after a file allowed the old request");
        assert_eq!(prompts(&rig), vec!["send the invoice", "yes", "yes"]);
        assert_eq!(lock(&rig.runner.files).iter().map(Vec::len).collect::<Vec<_>>(), [0, 1, 0], "the caption ran with its file");
    }

    /// A command is typed, not captioned: a file's caption is the prompt, whatever it says.
    #[tokio::test]
    async fn a_files_caption_is_never_a_command() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        has_file(&rig, "file-1", JPEG);
        accept(&rig.link, batch([file("1", "owner", "/new")])).await;
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["/new"]);
        assert_eq!(rig.adapter.count(NEW_CONVERSATION), 0);
    }

    /// A caption too long to take is refused before its file is fetched.
    #[tokio::test]
    async fn an_over_long_caption_is_refused_before_its_file_is_fetched() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        has_file(&rig, "file-1", JPEG);
        accept(&rig.link, batch([file("1", "owner", &"x".repeat(MAX_INBOUND_CHARS + 1))])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some(TOO_LONG));
        assert_eq!(fetched(&rig), []);
        assert!(rig.runner.asked().is_empty());
    }

    /// The account was removed while its file waited behind another message: the file is not fetched.
    #[tokio::test]
    async fn a_file_queued_by_an_account_that_is_then_removed_is_not_fetched() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        has_file(&rig, "file-1", JPEG);
        accept(&rig.link, batch([message("1", "owner", "one"), file("2", "owner", "two")])).await;
        until("the first ask", || rig.runner.asked().len() == 1).await;
        rig.channels.remove_account("fake", "owner").unwrap();
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(fetched(&rig), [], "a file was fetched for an account that is no longer connected");
        assert_eq!(prompts(&rig), vec!["one"]);
    }

    #[test]
    fn a_file_is_typed_by_what_its_bytes_are_and_what_the_platform_declares() {
        let image = |mime: Option<&str>| Attachment { kind: AttachmentKind::Image, mime: mime.map(str::to_owned), ..Default::default() };
        assert_eq!(taken(&image(None)), Some(Taken::Image));
        assert_eq!(taken(&image(Some("image/PNG"))), Some(Taken::Image));
        assert_eq!(taken(&image(Some("image/heic"))), None);
        assert_eq!(taken(&image(Some("image/svg+xml"))), None);
        assert_eq!(taken(&document("d", "a.md", "text/markdown; charset=utf-8", None)), Some(Taken::Text("text/markdown".into())));
        assert_eq!(taken(&document("d", "a.toml", "application/toml", None)), Some(Taken::Text("application/toml".into())));
        assert_eq!(taken(&document("d", "a.pdf", "application/pdf", None)), None);
        assert_eq!(taken(&document("d", "a.zip", "application/zip", None)), None);
        assert_eq!(taken(&Attachment { kind: AttachmentKind::Video, ..Default::default() }), None);

        assert_eq!(image_type(JPEG), Some("image/jpeg"));
        assert_eq!(image_type(b"\x89PNG\r\n\x1a\n...."), Some("image/png"));
        assert_eq!(image_type(b"GIF89a...."), Some("image/gif"));
        assert_eq!(image_type(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(image_type(b"RIFF\0\0\0\0WAVEfmt "), None);
        assert_eq!(image_type(b"%PDF-1.7"), None);
        assert_eq!(image_type(b""), None);
    }

    #[tokio::test]
    async fn a_group_message_is_ignored_even_from_a_connected_account() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let sent = rig.adapter.sent().len();
        let mut group = message("g1", "owner", "hello from a group");
        group.private = false;
        let mut stranger = message("g2", "eve", "hello from a group");
        stranger.private = false;
        accept(&rig.link, batch([group, stranger])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().len(), sent, "no reply to a group");
        assert!(rig.runner.asked().is_empty());
    }

    #[tokio::test]
    async fn pairing_makes_a_sender_pending_and_only_connect_lets_them_ask() {
        let rig = rig().await;
        let mut changes = rig.channels.changes();
        let code = rig.channels.mint_code("fake").unwrap().display;
        assert!(rig.channels.snapshot()[0].pairing_expires_ms.is_some());

        accept(&rig.link, batch([message("1", "owner", &code)])).await;
        let accounts = rig.channels.snapshot()[0].accounts.clone();
        assert_eq!(accounts.len(), 1);
        assert_eq!((accounts[0].id.as_str(), accounts[0].state), ("owner", AccountState::Pending));
        assert_eq!(rig.adapter.sent(), vec![code_accepted("Fake ID", "owner")]);
        assert_eq!(rig.channels.snapshot()[0].pairing_expires_ms, None, "the code is spent");

        accept(&rig.link, batch([message("2", "owner", "what is on my calendar?")])).await;
        idle(&rig).await;
        assert!(rig.runner.asked().is_empty(), "a pending sender reached the agent");
        assert_eq!(rig.adapter.sent(), vec![code_accepted("Fake ID", "owner"), PRIVATE.to_owned()]);

        rig.channels.connect_account("fake", "owner").unwrap();
        accept(&rig.link, batch([message("3", "owner", "what is on my calendar?")])).await;
        idle(&rig).await;
        assert_eq!(rig.runner.asked(), vec![("what is on my calendar?".to_owned(), None)]);
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: what is on my calendar?"));

        let mut ids = Vec::new();
        while let Ok(id) = changes.try_recv() {
            ids.push(id);
        }
        assert!(ids.len() >= 3 && ids.iter().all(|id| id == "fake"), "a change note is the channel id and nothing else: {ids:?}");
    }

    #[tokio::test]
    async fn the_code_accepted_reply_names_the_senders_own_id() {
        let rig = rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("1", "777000111", &code)])).await;
        assert_eq!(
            rig.adapter.sent(),
            vec!["Almost there. Open Mini and press Connect to finish. Your Fake ID is 777000111: check it matches what Mini shows.".to_owned()]
        );
    }

    #[tokio::test]
    async fn a_pending_account_expires_with_the_code_window() {
        let rig = rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("1", "owner", &code)])).await;
        rig.channels.advance(super::super::pairing::CODE_TTL - Duration::from_secs(1));
        accept(&rig.link, batch([])).await;
        assert_eq!(rig.channels.snapshot()[0].accounts.len(), 1, "still inside the window");

        rig.channels.advance(Duration::from_secs(2));
        // Before any poll comes back, Settings no longer lists it and Connect no longer works.
        assert!(rig.channels.snapshot()[0].accounts.is_empty(), "an expired pending account is still shown");
        let mut changes = rig.channels.changes();
        accept(&rig.link, batch([])).await;
        assert_eq!(changes.try_recv().ok().as_deref(), Some("fake"), "dropping it is a change");
        assert_eq!(rig.store.setting_get("channels.fake.state").unwrap().unwrap()["accounts"], json!([]));
        assert_eq!(rig.channels.connect_account("fake", "owner").unwrap_err().code, ErrorCode::NotFound);
        assert!(rig.channels.snapshot()[0].accounts.is_empty());
    }

    #[tokio::test]
    async fn connect_refuses_an_expired_pending_account_even_before_the_next_poll() {
        let rig = rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("1", "owner", &code)])).await;
        rig.channels.advance(super::super::pairing::CODE_TTL + Duration::from_secs(1));
        assert_eq!(rig.channels.connect_account("fake", "owner").unwrap_err().code, ErrorCode::NotFound);
        accept(&rig.link, batch([message("2", "owner", "hello")])).await;
        idle(&rig).await;
        assert!(rig.runner.asked().is_empty());
        // A connected account does not expire.
        pair(&rig, "friend").await;
        rig.channels.advance(super::super::pairing::CODE_TTL * 3);
        accept(&rig.link, batch([])).await;
        assert_eq!(rig.channels.snapshot()[0].accounts.iter().map(|account| account.id.as_str()).collect::<Vec<_>>(), vec!["friend"]);
    }

    #[tokio::test]
    async fn a_senders_name_and_handle_enter_state_without_invisible_or_control_characters() {
        let rig = rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        let mut disguised = message("1", "eve", &code);
        // Right-to-left override, zero-width space and joiner, a line break, a NUL.
        disguised.sender.name = Some("Vin\u{202e}ny\u{200b}\n  the\0 owner\u{2066}".into());
        disguised.sender.handle = Some("vin\u{200d}ny\u{feff}".into());
        accept(&rig.link, batch([disguised])).await;
        let account = rig.channels.snapshot()[0].accounts[0].clone();
        assert_eq!((account.name.as_deref(), account.handle.as_deref()), (Some("Vinny the owner"), Some("vinny")));
    }

    #[tokio::test]
    async fn a_second_sender_cannot_reuse_a_spent_code() {
        let rig = rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("1", "owner", &code), message("2", "eve", &code)])).await;
        let accounts = rig.channels.snapshot()[0].accounts.clone();
        assert_eq!(accounts.iter().map(|account| account.id.as_str()).collect::<Vec<_>>(), vec!["owner"]);
        assert_eq!(rig.adapter.sent(), vec![code_accepted("Fake ID", "owner"), PRIVATE.to_owned()]);
    }

    #[tokio::test]
    async fn queued_messages_are_asked_in_order_and_carry_the_conversation() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one"), message("2", "owner", "two"), message("3", "owner", "three")])).await;
        gate.add_permits(3);
        idle(&rig).await;
        assert_eq!(
            rig.runner.asked(),
            vec![
                ("one".to_owned(), None),
                ("two".to_owned(), Some("conv-1".to_owned())),
                ("three".to_owned(), Some("conv-1".to_owned())),
            ]
        );
        let replies: Vec<String> = rig.adapter.sent().into_iter().filter(|text| text.starts_with("re: ")).collect();
        assert_eq!(replies, vec!["re: one", "re: two", "re: three"]);
    }

    #[tokio::test]
    async fn a_long_answer_is_sent_in_chunks() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let sent = rig.adapter.sent().len();
        lock(&rig.runner.answers).push_back(AskResult::Answer { text: "a".repeat(9_000), conversation_id: None, files: Vec::new(), files_omitted: 0 });
        accept(&rig.link, batch([message("1", "owner", "write a lot")])).await;
        idle(&rig).await;
        let chunks = rig.adapter.sent().split_off(sent);
        assert_eq!(chunks.iter().map(String::len).collect::<Vec<_>>(), vec![4096, 4096, 808]);
        assert_eq!(chunks.concat(), "a".repeat(9_000));
    }

    /// Review Focus 1: the cursor was not saved (a crash, or the platform repeating itself), so the same
    /// message arrives again, in this run of the host and in the next.
    #[tokio::test]
    async fn a_redelivered_message_is_asked_once() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let again = || Ok(Batch { messages: vec![message("m1", "owner", "only once")], cursor: Some("7".into()) });
        lock(&rig.adapter.polls).extend([again(), again()]);
        let task = tokio::spawn(run(rig.link.clone()));
        until("the third poll", || rig.adapter.polled.load(Ordering::SeqCst) >= 3).await;
        idle(&rig).await;
        assert_eq!(rig.runner.asked().len(), 1, "{:?}", rig.runner.asked());
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(2), task).await.expect("the poll loop ends at stop").unwrap();

        // The host starts again over the same profile and the platform delivers the message once more.
        let adapter = Arc::new(Fake::default());
        let channels = Channels::with_adapters(rig.dir.path(), &rig.store, Arc::new(rig.keys.clone()), vec![adapter.clone()]).unwrap();
        let runner = Arc::new(FakeRunner::default());
        let (_stop, stopped) = watch::channel(false);
        let link = channels.link("fake", runner.clone(), stopped);
        assert_eq!(channels.snapshot()[0].accounts[0].state, AccountState::Connected, "the account survived the restart");
        accept(&link, batch([message("m1", "owner", "only once")])).await;
        until("the restarted host to settle", || lock(&link.slot.inner).chats.is_empty()).await;
        assert!(runner.asked().is_empty(), "the message ran again after a restart");
        assert!(adapter.sent().is_empty());
    }

    /// Review Focus 3.
    #[tokio::test]
    async fn a_rejected_token_stops_the_poll_loop_with_a_plain_error() {
        let rig = rig().await;
        lock(&rig.adapter.polls).push_back(Err(ChannelError::Unauthorized));
        let task = tokio::spawn(run(rig.link.clone()));
        until("the channel to report the error", || rig.channels.snapshot()[0].state == RunState::Error).await;
        let snapshot = rig.channels.snapshot().remove(0);
        assert_eq!(snapshot.error.as_deref(), Some("Fake rejected the bot token. Paste a new one in Settings."));
        tokio::time::sleep(Duration::from_millis(150)).await;
        assert_eq!(rig.adapter.polled.load(Ordering::SeqCst), 1, "the loop kept polling with a rejected token");
        assert!(!task.is_finished(), "the loop waits to be reconfigured");

        // A new token starts it again.
        rig.channels.configure("fake", Some("987:replacement".into()), None).await.unwrap();
        until("polling to resume", || rig.adapter.polled.load(Ordering::SeqCst) == 2).await;
        assert_eq!(rig.channels.snapshot()[0].state, RunState::On);
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(2), task).await.expect("the poll loop ends at stop").unwrap();
    }

    #[tokio::test]
    async fn a_platform_that_says_to_retry_at_once_is_not_polled_in_a_spin() {
        let rig = rig().await;
        lock(&rig.adapter.polls).extend((0..20).map(|_| Err(ChannelError::RateLimited { retry_after: Duration::ZERO })));
        let task = tokio::spawn(run(rig.link.clone()));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(rig.adapter.polled.load(Ordering::SeqCst), 1, "the loop spun on a rate limit of no time");
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_millis(500), task).await.expect("the wait is given up at stop").unwrap();
    }

    #[tokio::test]
    async fn empty_polls_that_come_straight_back_are_about_a_second_apart() {
        let rig = rig().await;
        lock(&rig.adapter.polls).extend((0..20).map(|_| Ok(Batch::default())));
        let task = tokio::spawn(run(rig.link.clone()));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(rig.adapter.polled.load(Ordering::SeqCst), 1, "the loop spun on a platform that does not wait");
        // And it does go on.
        until("the next poll", || rig.adapter.polled.load(Ordering::SeqCst) == 2).await;
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_millis(500), task).await.expect("the wait is given up at stop").unwrap();
    }

    #[tokio::test]
    async fn a_poll_with_messages_is_followed_by_the_next_at_once() {
        let rig = rig().await;
        lock(&rig.adapter.polls).extend([Ok(batch([message("1", "eve", "one")])), Ok(batch([message("2", "eve", "two")]))]);
        let task = tokio::spawn(run(rig.link.clone()));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(rig.adapter.polled.load(Ordering::SeqCst), 3, "a batch with messages was held back");
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(2), task).await.expect("the poll loop ends at stop").unwrap();
    }

    #[tokio::test]
    async fn stop_abandons_a_long_poll_and_a_running_ask() {
        let (runner, _gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        let task = tokio::spawn(run(rig.link.clone()));
        until("the long poll", || rig.adapter.polled.load(Ordering::SeqCst) == 1).await;
        assert_eq!(rig.channels.snapshot()[0].bot.as_deref(), Some("fake_bot"));
        accept(&rig.link, batch([message("1", "owner", "never answered")])).await;
        until("the ask", || rig.runner.asked().len() == 1).await;
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(2), task).await.expect("the poll loop ends at stop").unwrap();
        idle(&rig).await;
    }

    #[tokio::test]
    async fn turning_a_channel_off_stops_polling() {
        let rig = rig().await;
        let task = tokio::spawn(run(rig.link.clone()));
        until("the long poll", || rig.adapter.polled.load(Ordering::SeqCst) == 1).await;
        rig.channels.configure("fake", None, Some(false)).await.unwrap();
        until("the channel to go off", || rig.channels.snapshot()[0].state == RunState::Off).await;
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(rig.adapter.polled.load(Ordering::SeqCst), 1);
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(2), task).await.expect("the poll loop ends at stop").unwrap();
    }

    /// Review Focus 4.
    #[tokio::test]
    async fn a_message_queued_by_an_account_that_is_then_removed_is_not_asked() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        let sent = rig.adapter.sent().len();
        accept(&rig.link, batch([message("1", "owner", "one"), message("2", "owner", "two")])).await;
        until("the first ask", || rig.runner.asked().len() == 1).await;
        rig.channels.remove_account("fake", "owner").unwrap();
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(rig.runner.asked(), vec![("one".to_owned(), None)], "the queued message ran after its account was removed");
        assert_eq!(rig.adapter.sent().len(), sent, "an answer went to a removed account");
        assert!(rig.channels.snapshot()[0].accounts.is_empty());

        // And nothing from them runs afterwards.
        accept(&rig.link, batch([message("3", "owner", "three")])).await;
        idle(&rig).await;
        assert_eq!(rig.runner.asked().len(), 1);
    }

    #[tokio::test]
    async fn a_channel_turned_off_mid_answer_sends_nothing_and_asks_nothing_more() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        let sent = rig.adapter.sent().len();
        accept(&rig.link, batch([message("1", "owner", "one"), message("2", "owner", "two")])).await;
        until("the first ask", || rig.runner.asked().len() == 1).await;
        rig.channels.configure("fake", None, Some(false)).await.unwrap();
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(rig.runner.asked(), vec![("one".to_owned(), None)], "a waiting message ran after the channel was turned off");
        assert_eq!(rig.adapter.sent().len(), sent, "a channel that is off sent an answer");
    }

    /// `/stop` cancels the run the chat is waiting on, by the id the bridge gave it, and says so once: the
    /// stopped run's own closing line is not sent after it.
    #[tokio::test]
    async fn stop_cancels_the_running_answer_and_drops_the_waiting_messages() {
        let (runner, _gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one"), message("2", "owner", "two")])).await;
        until("the first ask", || rig.runner.asked().len() == 1).await;
        accept(&rig.link, batch([message("3", "owner", "/stop")])).await;
        idle(&rig).await;
        assert_eq!(*lock(&rig.runner.cancelled), *lock(&rig.runner.runs), "the run that was cancelled is the one that was asked");
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some(STOPPING_DROPPED));
        assert_eq!(rig.adapter.count(STOPPED_RUN), 0, "the stop was said twice");
        assert_eq!(rig.runner.asked(), vec![("one".to_owned(), None)], "a dropped message ran");

        // With nothing waiting, it says only that it is stopping. The chat goes on.
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one")])).await;
        until("the ask", || rig.runner.asked().len() == 1).await;
        accept(&rig.link, batch([message("2", "owner", "/stop")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some(STOPPING));
        // A cancel is a flag the run reads at its next step: the chat is told it is stopping, never that it has stopped.
        for said in [STOPPING, STOPPING_DROPPED] {
            assert!(said.starts_with("Stopping.") && !said.contains("Stopped"), "{said}");
        }
        gate.add_permits(10);
        accept(&rig.link, batch([message("3", "owner", "two")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: two"));
        assert_eq!(lock(&rig.runner.cancelled).len(), 1);
    }

    /// The agent could not stop it: the chat is told where it can be stopped, and the answer still comes.
    #[tokio::test]
    async fn a_stop_the_agent_cannot_carry_out_says_to_open_mini() {
        let (runner, gate) = gated();
        let rig = rig_with(FakeRunner { cannot_cancel: true, ..runner }).await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one"), message("2", "owner", "two")])).await;
        until("the first ask", || rig.runner.asked().len() == 1).await;
        accept(&rig.link, batch([message("3", "owner", "/stop")])).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some(STOP_RUNNING_DROPPED));
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: one"));
        assert_eq!(rig.runner.asked().len(), 1, "a dropped message ran");
    }

    /// A chat stops its own run and no other: another connected account's `/stop` cancels nothing.
    #[tokio::test]
    async fn a_stop_in_another_chat_cancels_nothing() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        pair(&rig, "friend").await;
        accept(&rig.link, batch([message("1", "owner", "one")])).await;
        until("the ask", || rig.runner.asked().len() == 1).await;
        accept(&rig.link, batch([message("2", "friend", "/stop"), message("3", "eve", "/stop")])).await;
        assert_eq!((rig.adapter.count(NOTHING_RUNNING), rig.adapter.count(PRIVATE)), (1, 1));
        assert_eq!(*lock(&rig.runner.cancelled), Vec::<String>::new());
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: one"));
    }

    #[tokio::test]
    async fn every_ask_carries_a_new_run_id_the_agent_takes() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one"), message("2", "owner", "two")])).await;
        idle(&rig).await;
        let runs = lock(&rig.runner.runs).clone();
        assert_eq!(runs.len(), 2);
        assert!(runs.iter().all(|id| run_id_ok(id)), "{runs:?}");
        assert_ne!(runs[0], runs[1]);
        assert!((0..200).all(|_| run_id_ok(&new_run_id())));
    }

    fn wrote(name: &str, path: &str, mime: &str) -> FileRef {
        FileRef { name: name.into(), path: path.into(), mime: mime.into() }
    }

    /// A connected owner on a platform that takes files when `sends`; the next answer is "done" with `files`.
    async fn answering_with(sends: bool, files: Vec<FileRef>, files_omitted: u64) -> Rig {
        let rig = rig().await;
        rig.adapter.sends_files.store(sends, Ordering::SeqCst);
        pair(&rig, "owner").await;
        lock(&rig.runner.answers).push_back(AskResult::Answer { text: "done".into(), conversation_id: None, files, files_omitted });
        rig
    }

    /// The files a run wrote follow its answer into the chat that asked, read through the runner (which
    /// confines the path) under the cap for one file.
    #[tokio::test]
    async fn the_files_a_run_wrote_are_sent_after_its_answer() {
        let rig = answering_with(true, vec![wrote("notes.md", "out/notes.md", "text/markdown"), wrote("chart.png", "chart.png", "image/png")], 0).await;
        lock(&rig.runner.disk).extend([("out/notes.md".to_owned(), b"# notes".to_vec()), ("chart.png".to_owned(), b"\x89PNG".to_vec())]);
        accept(&rig.link, batch([message("1", "owner", "write it up")])).await;
        idle(&rig).await;
        let answered = rig.adapter.sent().len();
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("done"), "nothing is said after files that were sent");
        assert_eq!(
            *lock(&rig.adapter.files_sent),
            [
                ("chat-owner".to_owned(), "notes.md".to_owned(), "text/markdown".to_owned(), b"# notes".to_vec(), answered),
                ("chat-owner".to_owned(), "chart.png".to_owned(), "image/png".to_owned(), b"\x89PNG".to_vec(), answered),
            ]
        );
        assert_eq!(*lock(&rig.runner.read), ["out/notes.md", "chart.png"]);
    }

    /// A platform that takes no files: nothing is read, and one line names what waits in Mini.
    #[tokio::test]
    async fn a_platform_that_takes_no_files_is_told_what_waits_in_mini() {
        let rig = answering_with(false, vec![wrote("notes.md", "out/notes.md", "text/markdown"), wrote("chart.png", "chart.png", "image/png")], 0).await;
        lock(&rig.runner.disk).insert("out/notes.md".to_owned(), b"# notes".to_vec());
        accept(&rig.link, batch([message("1", "owner", "write it up")])).await;
        idle(&rig).await;
        let sent = rig.adapter.sent();
        assert_eq!(sent[sent.len() - 2..], ["done".to_owned(), "Waiting for you in Mini: notes.md, chart.png.".to_owned()]);
        assert_eq!(*lock(&rig.runner.read), Vec::<String>::new(), "a file was read that could not be sent");
        assert!(lock(&rig.adapter.files_sent).is_empty());
    }

    /// A file that is not there, is outside the Workspace or is too large (the runner hands over nothing), or
    /// that the platform refuses, is named; the others are sent.
    #[tokio::test]
    async fn a_file_that_cannot_be_read_or_sent_is_named_and_the_rest_are_sent() {
        let files = vec![
            wrote("passwd", "/etc/passwd", "text/plain"),
            wrote("big.bin", "big.bin", "application/octet-stream"),
            wrote("ok.txt", "ok.txt", "text/plain"),
            wrote("odd.txt", "odd.txt", "text/plain"),
        ];
        let rig = answering_with(true, files, 0).await;
        lock(&rig.runner.disk).extend([
            ("big.bin".to_owned(), vec![0; MAX_FILE_OUT_BYTES as usize + 1]),
            ("ok.txt".to_owned(), b"ok".to_vec()),
            ("odd.txt".to_owned(), b"odd".to_vec()),
        ]);
        *lock(&rig.adapter.refuses_file) = Some("odd.txt".into());
        accept(&rig.link, batch([message("1", "owner", "write it up")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("Waiting for you in Mini: passwd, big.bin, odd.txt."));
        let names: Vec<String> = lock(&rig.adapter.files_sent).iter().map(|sent| sent.1.clone()).collect();
        assert_eq!(names, ["ok.txt"]);
    }

    /// At most `MAX_FILES_OUT` files follow an answer; the rest, and those the agent left out, are counted.
    #[tokio::test]
    async fn files_past_the_count_are_counted_not_sent() {
        let files: Vec<FileRef> = (0..MAX_FILES_OUT + 2).map(|n| wrote(&format!("f{n}.txt"), &format!("f{n}.txt"), "text/plain")).collect();
        let rig = answering_with(true, files, 3).await;
        for n in 0..MAX_FILES_OUT + 2 {
            lock(&rig.runner.disk).insert(format!("f{n}.txt"), b"x".to_vec());
        }
        accept(&rig.link, batch([message("1", "owner", "write it up")])).await;
        idle(&rig).await;
        assert_eq!(lock(&rig.adapter.files_sent).len(), MAX_FILES_OUT);
        assert_eq!(lock(&rig.runner.read).len(), MAX_FILES_OUT);
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("5 more files are waiting for you in Mini."));
    }

    /// The files are the account's whose message started the run: gone with the account.
    #[tokio::test]
    async fn no_file_is_read_or_sent_for_an_account_removed_while_the_run_was_in_flight() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        rig.adapter.sends_files.store(true, Ordering::SeqCst);
        pair(&rig, "owner").await;
        lock(&rig.runner.answers).push_back(AskResult::Answer { text: "done".into(), conversation_id: None, files: vec![wrote("ok.txt", "ok.txt", "text/plain")], files_omitted: 0 });
        lock(&rig.runner.disk).insert("ok.txt".to_owned(), b"ok".to_vec());
        accept(&rig.link, batch([message("1", "owner", "write it up")])).await;
        until("the ask", || rig.runner.asked().len() == 1).await;
        rig.channels.remove_account("fake", "owner").unwrap();
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(*lock(&rig.runner.read), Vec::<String>::new());
        assert!(lock(&rig.adapter.files_sent).is_empty());
    }

    /// The confinement itself: nothing outside the Workspace folder is ever read, however it is named.
    #[test]
    fn a_path_outside_the_workspace_is_never_read() {
        let dir = tempfile::tempdir().unwrap();
        let workspace = dir.path().join("workspace");
        std::fs::create_dir_all(workspace.join("out")).unwrap();
        std::fs::write(workspace.join("out/notes.md"), b"# notes").unwrap();
        std::fs::write(workspace.join("empty.txt"), b"").unwrap();
        std::fs::write(dir.path().join("secret.txt"), b"secret").unwrap();
        let read = |path: &str| read_workspace_file(&workspace, path, 64);

        assert_eq!(read("out/notes.md").as_deref(), Some(b"# notes".as_slice()));
        let inside = workspace.join("out/notes.md");
        assert_eq!(read(inside.to_str().unwrap()).as_deref(), Some(b"# notes".as_slice()), "an absolute path inside is read");

        let outside = dir.path().join("secret.txt");
        for path in ["../secret.txt", "out/../../secret.txt", "out/../out/notes.md", outside.to_str().unwrap(), "/etc/hosts", "", "out", "missing.txt", "empty.txt", "out/notes.md\0"] {
            assert_eq!(read(path), None, "{path:?}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&outside, workspace.join("link.txt")).unwrap();
            std::os::unix::fs::symlink(dir.path(), workspace.join("up")).unwrap();
            std::os::unix::fs::symlink(workspace.join("out/notes.md"), workspace.join("near.md")).unwrap();
            assert_eq!(read("link.txt"), None, "a link to a file outside was followed");
            assert_eq!(read("up/secret.txt"), None, "a link to a folder outside was followed");
            assert_eq!(read("near.md").as_deref(), Some(b"# notes".as_slice()), "a link that stays inside is read");
        }
        // Larger than the cap, and a Workspace that has no folder.
        assert_eq!(read_workspace_file(&workspace, "out/notes.md", 6), None);
        assert_eq!(read_workspace_file(&dir.path().join("nowhere"), "out/notes.md", 64), None);
    }

    #[test]
    fn the_files_of_an_answer_are_read_out_of_the_output_and_named_plainly() {
        let output = json!({
            "status": "done",
            "text": "done",
            "files": [
                { "name": "notes.md", "path": "out/notes.md", "mimeType": "text/markdown", "size": 7, "created": true },
                { "name": "x", "mimeType": "text/plain" },
                { "path": "deep/dir/chart.png" },
                "junk",
            ],
            "filesOmitted": 2,
        });
        let AskResult::Answer { files, files_omitted, .. } = read_output(&output) else { panic!("not an answer") };
        assert_eq!(files, [wrote("notes.md", "out/notes.md", "text/markdown"), wrote("chart.png", "deep/dir/chart.png", "application/octet-stream")]);
        assert_eq!(files_omitted, 2);
        // A result that is held back takes its files with it.
        let held = json!({ "status": "done", "resultsHeld": true, "files": [{ "name": "a", "path": "a" }] });
        assert!(matches!(read_output(&held), AskResult::Answer { files, .. } if files.is_empty()));

        // What the chat and the platform are given as a name and a type is plain, whatever the run wrote.
        assert_eq!(file_name(&wrote("a\u{202e}b\r\n.txt", "x", "")), "ab .txt");
        assert_eq!(file_name(&wrote("", "deep/dir/", "")), "file");
        assert_eq!(file_name(&wrote("../../etc/passwd", "x", "")), "passwd");
        assert_eq!(file_mime("Text/Markdown; charset=utf-8"), "text/markdown");
        for odd in ["", "text", "text/pl ain", "text/plain\r\nX: 1", "/plain"] {
            assert_eq!(file_mime(odd), "application/octet-stream", "{odd:?}");
        }

        assert_eq!(files_waiting(&[], 0), None);
        assert_eq!(files_waiting(&["a.txt".to_owned()], 0).as_deref(), Some("Waiting for you in Mini: a.txt."));
        assert_eq!(files_waiting(&["a.txt".to_owned(), "b.png".to_owned()], 1).as_deref(), Some("Waiting for you in Mini: a.txt, b.png and 1 more file."));
        assert_eq!(files_waiting(&[], 1).as_deref(), Some("1 more file is waiting for you in Mini."));
        assert_eq!(files_waiting(&[], 4).as_deref(), Some("4 more files are waiting for you in Mini."));
    }

    /// A connected owner whose message "one" is with the agent, which will not answer until the gate opens.
    async fn running() -> (Rig, Arc<Semaphore>) {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one")])).await;
        until("the ask", || rig.runner.asked().len() == 1).await;
        (rig, gate)
    }

    /// The owner's run in flight (the first there was) raises `request`: low risk and theirs to decide when `offer`.
    async fn raise(rig: &Rig, request: &str, offer: bool, expires_in: Option<Duration>) {
        let run = lock(&rig.runner.runs).first().cloned().unwrap();
        let raises = lock(&rig.runner.raises).get(&run).cloned().unwrap();
        let expires_at_ms = expires_in.map_or(0, |after| rig.link.core.now() + after.as_millis() as i64);
        let sent = rig.adapter.sent().len();
        raises.send(Raised { request: request.into(), summary: format!("Send {request}"), offer, expires_at_ms }).await.unwrap();
        if lock(&rig.link.slot.inner).state.connected("owner").is_some() {
            until("the request to be said in the chat", || rig.adapter.sent().len() > sent).await;
        }
    }

    /// A request the run raises while the chat waits is offered there, and YES decides it: it is not queued
    /// as a message, and the run goes on to its answer.
    #[tokio::test]
    async fn a_request_raised_by_the_chats_run_is_offered_there_and_yes_allows_it_once() {
        let (rig, gate) = running().await;
        raise(&rig, "req_7", true, None).await;
        assert_eq!(rig.adapter.sent().last().cloned(), Some(format!("Send req_7\n\n{OFFER}")));
        accept(&rig.link, batch([message("2", "owner", " Yes ")])).await;
        assert_eq!(*lock(&rig.runner.decisions), vec![("req_7".to_owned(), true)]);
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some(ALLOWED));
        // Spent: a second YES is a message like any other.
        accept(&rig.link, batch([message("3", "owner", "yes")])).await;
        assert_eq!(lock(&rig.runner.decisions).len(), 1);
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["one", "yes"], "the YES that decided was also asked");
        assert_eq!(marked(&rig).len(), 2, "a decision is not marked as a message taken for the agent");
    }

    #[tokio::test]
    async fn no_to_a_request_raised_by_the_run_denies_it() {
        let (rig, gate) = running().await;
        raise(&rig, "req_7", true, None).await;
        accept(&rig.link, batch([message("2", "owner", "NO")])).await;
        assert_eq!(*lock(&rig.runner.decisions), vec![("req_7".to_owned(), false)]);
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some(NOT_ALLOWED));
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["one"]);
    }

    /// Above low risk, a question, or an org admin's to decide: the chat is told where to decide it, and a
    /// YES decides nothing. With no offer outstanding it is an ordinary message.
    #[tokio::test]
    async fn a_raised_request_a_chat_may_not_decide_is_sent_to_mini_and_yes_is_an_ordinary_message() {
        let (rig, gate) = running().await;
        raise(&rig, "req_7", false, None).await;
        assert_eq!(rig.adapter.sent().last().cloned(), Some(format!("Send req_7\n\n{OPEN_MINI}")));
        accept(&rig.link, batch([message("2", "owner", "yes")])).await;
        gate.add_permits(10);
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a chat decided a request it was not offered");
        assert_eq!(prompts(&rig), vec!["one", "yes"]);
    }

    /// Anything else said in the chat withdraws the offer, as it does the offer of a call that waits.
    #[tokio::test]
    async fn another_message_withdraws_the_offer_of_a_raised_request() {
        let (rig, gate) = running().await;
        raise(&rig, "req_7", true, None).await;
        accept(&rig.link, batch([message("2", "owner", "what is it for?")])).await;
        accept(&rig.link, batch([message("3", "owner", "yes")])).await;
        gate.add_permits(10);
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a late yes allowed the old request");
        assert_eq!(prompts(&rig), vec!["one", "what is it for?", "yes"]);
    }

    #[tokio::test]
    async fn the_offer_of_a_raised_request_expires_with_the_request_and_ends_with_the_run() {
        let (rig, gate) = running().await;
        raise(&rig, "req_7", true, Some(Duration::from_secs(60))).await;
        rig.channels.advance(Duration::from_secs(61));
        accept(&rig.link, batch([message("2", "owner", "yes")])).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a yes after the request expired decided it");
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["one", "yes"]);

        // The run answers with its offer still open: the offer is gone with it.
        let (rig, gate) = running().await;
        raise(&rig, "req_8", true, None).await;
        gate.add_permits(10);
        idle(&rig).await;
        accept(&rig.link, batch([message("2", "owner", "yes")])).await;
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a yes after the run ended decided its request");
        assert_eq!(prompts(&rig), vec!["one", "yes"]);
    }

    /// One offer to a chat at a time: a second request is decided in Mini, and YES decides the first.
    #[tokio::test]
    async fn a_second_raised_request_is_not_offered_while_the_first_is() {
        let (rig, gate) = running().await;
        raise(&rig, "req_7", true, None).await;
        raise(&rig, "req_8", true, None).await;
        assert_eq!(rig.adapter.sent().last().cloned(), Some(format!("Send req_8\n\n{OPEN_MINI}")));
        accept(&rig.link, batch([message("2", "owner", "yes")])).await;
        assert_eq!(*lock(&rig.runner.decisions), vec![("req_7".to_owned(), true)]);
        // The first is decided, so the next is offered.
        raise(&rig, "req_9", true, None).await;
        assert_eq!(rig.adapter.sent().last().cloned(), Some(format!("Send req_9\n\n{OFFER}")));
        gate.add_permits(10);
        idle(&rig).await;
    }

    /// Only the account whose message started the run is offered its requests, and only while connected.
    #[tokio::test]
    async fn a_raised_request_is_not_said_to_an_account_that_was_removed_nor_decided_by_another() {
        let (rig, gate) = running().await;
        pair(&rig, "friend").await;
        raise(&rig, "req_7", true, None).await;
        accept(&rig.link, batch([message("2", "friend", "yes")])).await;
        until("the friend's own ask", || rig.runner.asked().len() == 2).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "another account decided the request");
        rig.channels.remove_account("fake", "owner").unwrap();
        let sent = rig.adapter.sent().len();
        raise(&rig, "req_8", true, None).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(rig.adapter.sent().len(), sent, "a request was said to an account that is no longer connected");
        gate.add_permits(10);
        idle(&rig).await;
    }

    /// The real runner: only a pending request whose `task` is exactly the run's id, raised by the Agent app
    /// acting as that run, is passed on.
    #[tokio::test]
    async fn the_host_runner_passes_on_only_requests_raised_by_that_run() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let runner = HostRunner::new(host.state.clone());
        let run = new_run_id();
        let mut raised = runner.raised(&run);
        let create_as = |actor: Actor, risk, task: Option<&str>| {
            let request = dispatch::new_request(RequestKind::Action, &actor, None, Some("mail.send.v1"), None, "Send the invoice".into(), json!({}), risk, task);
            dispatch::create_request(&host.state, request).unwrap().id
        };
        let agent = |run: &str| Actor::Agent { run_id: run.to_owned(), app_id: crate::remote::AGENT_APP_ID.to_owned() };
        let create = |risk, task: Option<&str>| create_as(agent(task.unwrap_or("run_none")), risk, task);
        // Another run's, one longer by a character, one with no task: never this chat's.
        let other = new_run_id();
        create(Risk::Low, Some(&other));
        create(Risk::Low, Some(&format!("{run}0")));
        create(Risk::Low, Some(&run[..run.len() - 1]));
        create(Risk::Low, None);
        // `task` is the caller's to choose. Another app that names this run (as an agent, as itself), an
        // outside agent and the person's own call are not the Agent app's run: never this chat's either.
        create_as(Actor::Agent { run_id: run.clone(), app_id: "dev.test.other".into() }, Risk::Low, Some(&run));
        create_as(Actor::App { app_id: "dev.test.other".into() }, Risk::Low, Some(&run));
        create_as(Actor::External { agent_id: "agent_1".into(), name: "Other".into() }, Risk::Low, Some(&run));
        create_as(Actor::User, Risk::Low, Some(&run));
        let low = create(Risk::Low, Some(&run));
        let next = tokio::time::timeout(Duration::from_secs(5), raised.recv()).await.unwrap().unwrap();
        assert_eq!((next.request.as_str(), next.summary.as_str(), next.offer), (low.as_str(), "Send the invoice", true));
        assert!(next.expires_at_ms > 0);
        let medium = create(Risk::Medium, Some(&run));
        let next = tokio::time::timeout(Duration::from_secs(5), raised.recv()).await.unwrap().unwrap();
        assert_eq!((next.request.as_str(), next.offer), (medium.as_str(), false));
        assert!(raised.try_recv().is_err(), "a request of another run was passed on");

        // A YES in the chat is a decision made through `channel`, at low risk only.
        runner.decide(&low, true).unwrap();
        assert_eq!(dispatch::get_request(&host.state, &low).unwrap().detail["decidedVia"], json!("channel"));
        assert!(runner.decide(&medium, true).is_err());
    }

    /// The real runner against the real dispatcher: asking after a run every few seconds writes no Activity
    /// row, while the ask, a stop, and the same read made from anywhere but a channel are all recorded.
    #[tokio::test]
    async fn the_host_runners_progress_polls_do_not_fill_the_activity_log() {
        struct Worker;
        impl mini_contract::WorkerExecutor for Worker {
            fn run(
                &self,
                _app: mini_contract::InstalledApp,
                action: String,
                _input: Value,
                _actor: Actor,
                _context: mini_contract::Context,
                _task: Option<String>,
                _env: std::sync::Arc<dyn mini_contract::HostEnv>,
            ) -> mini_contract::BoxFuture<'static, mini_contract::MiniResult<Value>> {
                Box::pin(async move {
                    Ok(match action.as_str() {
                        PROGRESS_ACTION => json!({ "status": "running", "steps": 2 }),
                        CANCEL_ACTION => json!({ "cancelled": true }),
                        _ => json!({ "text": "done", "conversationId": "c1", "runId": "run_1" }),
                    })
                })
            }
        }
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).worker(std::sync::Arc::new(Worker)).build().unwrap();
        let app = dir.path().join("agent-app");
        std::fs::create_dir(&app).unwrap();
        let text = json!({ "type": "string" });
        let manifest = json!({
            "schema": "mini.app/v1", "id": "dev.test.agent", "name": "Agent fixture", "version": "1.0.0",
            "publisher": { "id": "test", "name": "Test" }, "entry": { "ui": "index.html", "worker": "worker.js" },
            "views": [{ "id": "main", "title": "Test", "slots": ["pane"], "default": "pane" }],
            "actions": [
                { "id": ASK_ACTION, "title": "Ask Mini's agent", "sideEffect": "local", "handler": "worker", "input": { "type": "object", "properties": { "prompt": text, "runId": text } } },
                { "id": CANCEL_ACTION, "title": "Stop the agent's current run", "sideEffect": "local", "handler": "worker", "input": { "type": "object", "properties": { "task": text } } },
                { "id": PROGRESS_ACTION, "title": "Get one agent run", "sideEffect": "none", "handler": "worker", "input": { "type": "object", "properties": { "task": text } } }
            ]
        });
        std::fs::write(app.join("manifest.json"), manifest.to_string()).unwrap();
        std::fs::write(app.join("index.html"), "agent fixture").unwrap();
        std::fs::write(app.join("worker.js"), "export default {};").unwrap();
        crate::apps::dev_link(&host.state, &app).unwrap();
        let rows = |action: &str| {
            let all = host.state.store.activity_query(&mini_store::ActivityQuery { limit: 200, ..Default::default() }).unwrap();
            all.into_iter().filter(|row| row.kind == "action.invoke" && row.action.as_deref() == Some(action)).count()
        };

        let runner = HostRunner::new(host.state.clone());
        let run = new_run_id();
        for _ in 0..3 {
            assert!(runner.progress(&run).await.is_some(), "the poll did not reach the agent");
        }
        assert_eq!(rows(PROGRESS_ACTION), 0, "a progress poll wrote an Activity row");

        // What acts is still recorded: the ask itself and a stop, both made through the channel.
        let ask = Ask { prompt: "hello".into(), conversation_id: None, files: Vec::new(), run_id: run.clone() };
        assert!(matches!(runner.ask(ask, "fake").await, AskResult::Answer { .. }));
        assert_eq!(rows(ASK_ACTION), 1, "an ask through a channel was not recorded");
        assert!(runner.cancel(&run).await);
        assert_eq!(rows(CANCEL_ACTION), 1, "a stop through a channel was not recorded");

        // The same read made by the person from anywhere else is a row, as it always was.
        let context = host.state.current_context().unwrap();
        let request = InvokeRequest { action: PROGRESS_ACTION.into(), input: json!({ "task": run }), context: Some(context), task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
        assert!(matches!(dispatch::invoke_via(&host.state, Actor::User, request, None, None).await, Ok(InvokeResponse::Ok { .. })));
        assert_eq!(rows(PROGRESS_ACTION), 1, "the person's own read from Mini was not recorded");
    }

    /// The status messages a chat was sent: everything that is not an answer or a pairing line.
    fn statuses(rig: &Rig) -> Vec<String> {
        rig.adapter.sent().into_iter().filter(|text| text.starts_with("Still working") || text.starts_with("Waiting")).collect()
    }

    /// A long run on a platform that can edit: one status message, edited as the run goes, gone when the
    /// answer comes.
    #[tokio::test]
    async fn a_long_run_gets_one_status_message_that_is_edited_and_then_removed() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        rig.adapter.edits.store(true, Ordering::SeqCst);
        pair(&rig, "owner").await;
        let before = rig.adapter.sent().len();
        accept(&rig.link, batch([message("1", "owner", "one")])).await;
        until("the status message", || statuses(&rig).len() == 1).await;
        assert_eq!(statuses(&rig), ["Still working\u{2026}"]);
        let id = format!("m{}", before + 1);
        *lock(&rig.runner.progress) = Some(Progress { waiting: false, steps: 3 });
        until("the first edit", || lock(&rig.adapter.edited).len() == 1).await;
        *lock(&rig.runner.progress) = Some(Progress { waiting: true, steps: 3 });
        until("the second edit", || lock(&rig.adapter.edited).len() == 2).await;
        // Nothing new to say: nothing is edited.
        tokio::time::sleep(PROGRESS_EVERY * 4).await;
        assert_eq!(*lock(&rig.adapter.edited), [(id.clone(), "Still working: 3 steps so far.".to_owned()), (id.clone(), "Waiting for your answer.".to_owned())]);
        assert!(lock(&rig.runner.progress_asked).iter().all(|run| *run == lock(&rig.runner.runs)[0]), "asked about another run");
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(*lock(&rig.adapter.deleted), [id]);
        assert_eq!(statuses(&rig).len(), 1, "one status message for one run");
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: one"));
    }

    #[tokio::test]
    async fn a_status_message_that_cannot_be_deleted_is_edited_to_say_it_is_done() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        rig.adapter.edits.store(true, Ordering::SeqCst);
        rig.adapter.keeps_messages.store(true, Ordering::SeqCst);
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one")])).await;
        until("the status message", || statuses(&rig).len() == 1).await;
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(lock(&rig.adapter.edited).last().map(|(_, text)| text.clone()).as_deref(), Some(PROGRESS_DONE));
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: one"));
    }

    /// A platform that cannot edit is sent no status message however long the run takes, and a run that
    /// answers before the threshold is sent none either.
    #[tokio::test]
    async fn no_status_message_without_editing_or_for_a_quick_answer() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one")])).await;
        tokio::time::sleep(PROGRESS_AFTER * 3).await;
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(statuses(&rig), Vec::<String>::new());
        assert_eq!(*lock(&rig.runner.progress_asked), Vec::<String>::new());

        let rig = rig_with(FakeRunner::default()).await;
        rig.adapter.edits.store(true, Ordering::SeqCst);
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "one")])).await;
        idle(&rig).await;
        assert_eq!(statuses(&rig), Vec::<String>::new());
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: one"));
    }

    /// The status line is made of these words and a count, and of nothing the run wrote.
    #[test]
    fn a_status_line_says_only_a_count_and_whether_it_waits() {
        assert_eq!(progress_line(None), "Still working\u{2026}");
        assert_eq!(progress_line(Some(Progress { waiting: false, steps: 0 })), "Still working\u{2026}");
        assert_eq!(progress_line(Some(Progress { waiting: false, steps: 1 })), "Still working: 1 step so far.");
        assert_eq!(progress_line(Some(Progress { waiting: false, steps: 12 })), "Still working: 12 steps so far.");
        assert_eq!(progress_line(Some(Progress { waiting: true, steps: 12 })), "Waiting for your answer.");

        let running = json!({ "runId": "run_x", "status": "running", "steps": 4, "text": "secret words", "card": { "title": "rm -rf", "lastAction": "files.write.v1" } });
        assert_eq!(read_progress(&running), Some(Progress { waiting: false, steps: 4 }));
        assert_eq!(read_progress(&json!({ "status": "waiting" })), Some(Progress { waiting: true, steps: 0 }));
        // A run that is over has no progress to report.
        for status in ["done", "stopped", "error", "queued"] {
            assert_eq!(read_progress(&json!({ "status": status, "steps": 4 })), None, "{status}");
        }
        assert_eq!(read_progress(&json!({})), None);
    }

    /// Turning a channel on can bring a day of backlog with it: what was sent long ago is not acted on now.
    #[tokio::test]
    async fn a_message_sent_more_than_ten_minutes_before_it_arrives_is_ignored() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let sent = rig.adapter.sent().len();
        let now = rig.link.core.now();
        let aged = |id: &str, text: &str, minutes: i64| Inbound { sent_at_ms: Some(now - minutes * 60_000), ..message(id, "owner", text) };
        let code = rig.channels.mint_code("fake").unwrap().display;
        let late_code = Inbound { sent_at_ms: Some(now - 11 * 60_000), ..message("5", "eve", &code) };
        accept(&rig.link, batch([aged("1", "delete the old backups", 24 * 60), aged("2", "/new", 11), aged("3", "still fresh", 9), message("4", "owner", "undated"), late_code])).await;
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["still fresh", "undated"]);
        assert_eq!(rig.adapter.sent().split_off(sent), vec!["re: still fresh", "re: undated"], "an old message is not answered either");
        assert_eq!(rig.channels.snapshot()[0].accounts.len(), 1, "an old message redeemed the code");
        // Seen all the same: it does not run when the platform delivers it again.
        accept(&rig.link, batch([aged("1", "delete the old backups", 0)])).await;
        idle(&rig).await;
        assert_eq!(prompts(&rig).len(), 2);
    }

    #[tokio::test]
    async fn a_typing_call_that_never_returns_does_not_hold_up_the_answer() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        rig.adapter.typing_hangs.store(true, Ordering::SeqCst);
        accept(&rig.link, batch([message("1", "owner", "are you there?")])).await;
        until("the ask", || rig.runner.asked().len() == 1).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
        gate.add_permits(1);
        until("the answer", || rig.adapter.sent().last().map(String::as_str) == Some("re: are you there?")).await;
        idle(&rig).await;
    }

    fn marked(rig: &Rig) -> Vec<(String, String)> {
        lock(&rig.adapter.received).clone()
    }

    #[tokio::test]
    async fn a_connected_senders_message_is_marked_as_received_once_when_it_is_queued() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        assert!(marked(&rig).is_empty(), "the pairing code is not a message for the agent");
        accept(&rig.link, batch([message("1", "owner", "first"), message("2", "owner", "second")])).await;
        // Both are marked while the first is still being answered: the mark says "landed", not "answered".
        until("the marks", || marked(&rig).len() == 2).await;
        assert_eq!(marked(&rig), [("chat-owner".to_owned(), "1".to_owned()), ("chat-owner".to_owned(), "2".to_owned())]);
        assert_eq!(rig.runner.asked().len(), 1);
        gate.add_permits(2);
        idle(&rig).await;
        // A repeat of a message already taken is dropped, and so is not marked again.
        accept(&rig.link, batch([message("1", "owner", "first")])).await;
        idle(&rig).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(marked(&rig).len(), 2);
    }

    #[tokio::test]
    async fn nothing_is_marked_as_received_for_a_message_that_is_not_run() {
        let rig = rig().await;
        // Not connected: a stranger, and a sender who typed the code but was not yet connected by the owner.
        accept(&rig.link, batch([message("s1", "eve", "hello"), file("s2", "eve", "look")])).await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("p1", "pending", &code), message("p2", "pending", "let me in")])).await;
        pair(&rig, "owner").await;
        // Connected, but nothing is run: a group, commands, a file, a message that is too long.
        let mut group = message("g1", "owner", "hello from a group");
        group.private = false;
        let long = "x".repeat(MAX_INBOUND_CHARS + 1);
        accept(
            &rig.link,
            batch([
                group,
                message("c1", "owner", "/help"),
                message("c2", "owner", "/new"),
                message("c3", "owner", "/stop"),
                with_files(message("f1", "owner", "what is this?"), [document("d1", "scan.pdf", "application/pdf", Some(900))]),
                message("l1", "owner", &long),
            ]),
        )
        .await;
        idle(&rig).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert!(rig.runner.asked().is_empty());
        assert_eq!(marked(&rig), [], "nothing was run, so nothing is marked");
    }

    #[tokio::test]
    async fn a_yes_or_no_to_an_offer_is_not_marked_as_received() {
        let rig = offered(None).await;
        let before = marked(&rig);
        assert_eq!(before.len(), 1, "the message that was offered was marked when it was queued");
        // The yes runs the message that was offered, which was marked already; the yes itself is not one.
        accept(&rig.link, batch([message("2", "owner", "yes")])).await;
        until("the allowed run", || rig.runner.asked().len() == 2).await;
        idle_worker(&rig).await;
        tokio::time::sleep(Duration::from_millis(30)).await;
        assert_eq!(marked(&rig), before);
    }

    #[tokio::test]
    async fn a_mark_that_never_returns_or_fails_does_not_hold_up_the_answer() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        rig.adapter.received_hangs.store(true, Ordering::SeqCst);
        let started = std::time::Instant::now();
        accept(&rig.link, batch([message("1", "owner", "are you there?")])).await;
        until("the answer", || rig.adapter.sent().last().map(String::as_str) == Some("re: are you there?")).await;
        assert!(started.elapsed() < RECEIVED_TIMEOUT, "the answer did not wait for the mark");
        assert_eq!(marked(&rig).len(), 1);
        rig.adapter.received_hangs.store(false, Ordering::SeqCst);
        rig.adapter.received_fails.store(true, Ordering::SeqCst);
        accept(&rig.link, batch([message("2", "owner", "and now?")])).await;
        until("the second answer", || rig.adapter.sent().last().map(String::as_str) == Some("re: and now?")).await;
        idle(&rig).await;
        assert_eq!(marked(&rig).len(), 2);
        assert_eq!(rig.adapter.count("re: and now?"), 1, "a failed mark says nothing in the chat");
    }

    #[tokio::test(start_paused = true)]
    async fn a_mark_that_never_returns_is_dropped_after_its_timeout() {
        let adapter = Arc::new(Fake::default());
        adapter.received_hangs.store(true, Ordering::SeqCst);
        let hung = adapter.clone();
        let mark = tokio::spawn(async move { courtesy("fake", hung.received(TOKEN, "chat", "1")).await });
        tokio::time::sleep(RECEIVED_TIMEOUT - Duration::from_millis(1)).await;
        assert!(!mark.is_finished());
        tokio::time::sleep(Duration::from_millis(2)).await;
        assert!(mark.is_finished());
        assert_eq!(lock(&adapter.received).len(), 1);
    }

    #[test]
    fn the_wait_after_a_failed_call_is_bounded() {
        let mut backoff = BACKOFF_FIRST;
        let day = ChannelError::RateLimited { retry_after: Duration::from_secs(86_400) };
        assert_eq!(wait_after(&day, &mut backoff), Some(Duration::from_secs(300)), "a platform cannot park the channel for a day");
        assert_eq!(wait_after(&ChannelError::RateLimited { retry_after: Duration::from_secs(7) }, &mut backoff), Some(Duration::from_secs(7)));
        assert_eq!(backoff, BACKOFF_FIRST, "a rate limit is not a failure to back off from");
        for none in [Duration::ZERO, Duration::from_millis(1), Duration::from_secs(1)] {
            assert_eq!(wait_after(&ChannelError::RateLimited { retry_after: none }, &mut backoff), Some(BACKOFF_FIRST), "{none:?} is no wait at all");
        }
        let waits: Vec<u64> = (0..7).filter_map(|_| wait_after(&ChannelError::Transient("down".into()), &mut backoff)).map(|wait| wait.as_secs()).collect();
        assert_eq!(waits, vec![2, 4, 8, 16, 32, 60, 60]);
        assert_eq!(wait_after(&ChannelError::Unauthorized, &mut backoff), None);
    }

    #[tokio::test]
    async fn the_sixth_outstanding_message_gets_the_queue_full_reply() {
        let (runner, gate) = gated();
        let rig = rig_with(runner).await;
        pair(&rig, "owner").await;
        let messages: [Inbound; 6] = std::array::from_fn(|n| message(&format!("m{n}"), "owner", &format!("message {n}")));
        accept(&rig.link, batch(messages)).await;
        assert_eq!(rig.adapter.count(QUEUE_FULL), 1);
        gate.add_permits(10);
        idle(&rig).await;
        assert_eq!(rig.runner.asked().len(), MAX_QUEUE);
        assert!(!rig.runner.asked().iter().any(|(prompt, _)| prompt == "message 5"));
    }

    #[tokio::test]
    async fn commands_and_over_long_text_are_answered_without_the_agent() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "first")])).await;
        idle(&rig).await;
        accept(
            &rig.link,
            batch([
                message("2", "owner", "/start"),
                message("3", "owner", "/new@fake_bot"),
                message("4", "owner", "/stop"),
                message("5", "owner", &"x".repeat(MAX_INBOUND_CHARS + 1)),
                message("6", "owner", "second"),
            ]),
        )
        .await;
        idle(&rig).await;
        assert_eq!(rig.runner.asked(), vec![("first".to_owned(), None), ("second".to_owned(), None)], "/new cleared the conversation");
        let sent = rig.adapter.sent();
        for line in [HELP, NEW_CONVERSATION, NOTHING_RUNNING, TOO_LONG] {
            assert!(sent.iter().any(|text| text == line), "missing {line:?} in {sent:?}");
        }
    }

    #[tokio::test]
    async fn a_pending_call_is_offered_in_chat_only_when_the_runner_says_so() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let pending = |offer| AskResult::Pending { request: "req_1".into(), summary: "Ask Mini's agent".into(), offer, expires_at_ms: 0 };
        lock(&rig.runner.answers).extend([pending(false), pending(true)]);

        accept(&rig.link, batch([message("1", "owner", "do the thing")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("Ask Mini's agent\n\nMini needs your approval. Open Mini to approve."));
        // Nothing was offered, so YES is an ordinary message (and gets the second scripted answer).
        accept(&rig.link, batch([message("2", "owner", "YES")])).await;
        until("the offer", || rig.adapter.sent().last().map(String::as_str) == Some("Ask Mini's agent\n\nReply YES to allow once or NO to deny.")).await;
        assert!(lock(&rig.runner.decisions).is_empty());

        // Now YES decides the request and the message that raised it is asked again.
        accept(&rig.link, batch([message("3", "owner", " yes ")])).await;
        idle(&rig).await;
        assert_eq!(*lock(&rig.runner.decisions), vec![("req_1".to_owned(), true)]);
        assert_eq!(rig.runner.asked().iter().map(|(prompt, _)| prompt.as_str()).collect::<Vec<_>>(), vec!["do the thing", "YES", "YES"]);
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some("re: YES"));

        // NO denies and asks nothing.
        lock(&rig.runner.answers).push_back(pending(true));
        accept(&rig.link, batch([message("4", "owner", "again")])).await;
        until("the second offer", || rig.adapter.sent().last().is_some_and(|text| text.ends_with(OFFER))).await;
        idle_worker(&rig).await;
        accept(&rig.link, batch([message("5", "owner", "No")])).await;
        until("the denial", || rig.adapter.sent().last().map(String::as_str) == Some(NOT_ALLOWED)).await;
        assert_eq!(lock(&rig.runner.decisions).last(), Some(&("req_1".to_owned(), false)));
        assert_eq!(rig.runner.asked().len(), 4);
    }

    /// A chat that was just offered `req_1` for its message "send the invoice"; the request expires at `expires_at_ms`.
    async fn offered(expires_in: Option<Duration>) -> Rig {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let expires_at_ms = expires_in.map_or(0, |after| rig.link.core.now() + after.as_millis() as i64);
        lock(&rig.runner.answers).push_back(AskResult::Pending { request: "req_1".into(), summary: "Ask Mini's agent".into(), offer: true, expires_at_ms });
        accept(&rig.link, batch([message("1", "owner", "send the invoice")])).await;
        until("the offer", || rig.adapter.sent().last().is_some_and(|text| text.ends_with(OFFER))).await;
        idle_worker(&rig).await;
        rig
    }

    fn prompts(rig: &Rig) -> Vec<String> {
        rig.runner.asked().into_iter().map(|(prompt, _)| prompt).collect()
    }

    /// The reviewer's case: an offer, then other talk, then a yes that answers something else.
    #[tokio::test]
    async fn an_offer_is_withdrawn_by_any_other_message_in_the_chat() {
        let rig = offered(None).await;
        accept(&rig.link, batch([message("2", "owner", "never mind, what is the weather?")])).await;
        idle(&rig).await;
        // The agent asked something of its own, and this yes is the answer to that.
        accept(&rig.link, batch([message("3", "owner", "yes")])).await;
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a later yes allowed the old request");
        assert_eq!(prompts(&rig), vec!["send the invoice", "never mind, what is the weather?", "yes"]);

        // A command is another message too.
        let rig = offered(None).await;
        accept(&rig.link, batch([message("2", "owner", "/help"), message("3", "owner", "YES")])).await;
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a yes after /help allowed the old request");
        assert_eq!(prompts(&rig), vec!["send the invoice", "YES"]);
    }

    #[tokio::test]
    async fn an_offer_expires_with_its_request() {
        let rig = offered(Some(Duration::from_secs(120))).await;
        rig.channels.advance(Duration::from_secs(121));
        accept(&rig.link, batch([message("2", "owner", "yes")])).await;
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a yes decided an expired offer");
        assert_eq!(prompts(&rig), vec!["send the invoice", "yes"], "after the expiry YES is an ordinary message");

        // Inside the request's life it still decides.
        let rig = offered(Some(Duration::from_secs(120))).await;
        rig.channels.advance(Duration::from_secs(119));
        accept(&rig.link, batch([message("2", "owner", "yes")])).await;
        idle(&rig).await;
        assert_eq!(*lock(&rig.runner.decisions), vec![("req_1".to_owned(), true)]);
    }

    #[tokio::test]
    async fn an_offer_whose_request_names_no_expiry_lasts_nine_minutes() {
        let rig = offered(None).await;
        rig.channels.advance(Duration::from_secs(9 * 60 + 1));
        accept(&rig.link, batch([message("2", "owner", "NO")])).await;
        idle(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "a no decided an expired offer");
        assert_eq!(prompts(&rig), vec!["send the invoice", "NO"]);
    }

    #[tokio::test]
    async fn only_the_account_that_was_offered_a_decision_can_make_it() {
        let rig = offered(None).await;
        pair(&rig, "friend").await;
        // Another connected account, writing in the chat the offer was made in.
        let mut other = message("2", "friend", "yes");
        other.chat_id = "chat-owner".into();
        accept(&rig.link, batch([other])).await;
        idle_worker(&rig).await;
        assert!(lock(&rig.runner.decisions).is_empty(), "another account decided the offer");
        // The account it was made to still can.
        accept(&rig.link, batch([message("3", "owner", "no")])).await;
        until("the denial", || rig.adapter.sent().last().map(String::as_str) == Some(NOT_ALLOWED)).await;
        assert_eq!(*lock(&rig.runner.decisions), vec![("req_1".to_owned(), false)]);
    }

    #[tokio::test]
    async fn the_token_is_in_no_snapshot_setting_or_change_note() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        assert!(rig.channels.snapshot()[0].has_token);
        assert!(!format!("{:?}", rig.channels.snapshot()).contains("AAH-secret"));
        let settings = serde_json::to_string(&rig.store.settings_all().unwrap()).unwrap();
        assert!(!settings.contains("AAH-secret"), "{settings}");
        assert!(settings.contains("channels.fake.state"), "{settings}");
    }

    #[tokio::test]
    async fn a_forget_the_adapter_could_not_finish_says_what_is_left_and_finishes_when_asked_again() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        rig.adapter.keeps_elsewhere.store(true, Ordering::SeqCst);
        rig.adapter.out_of_reach.store(true, Ordering::SeqCst);
        let error = rig.channels.forget("fake").await.unwrap_err();
        assert_eq!(error.code, ErrorCode::UpstreamError);
        // Everything on this computer is gone, and the listing still says there is something to remove.
        let snapshot = rig.channels.snapshot().remove(0);
        assert_eq!((snapshot.has_token, snapshot.enabled, snapshot.accounts.len()), (false, false, 0));
        assert!(snapshot.webhook.is_some(), "nothing tells the owner the removal is unfinished");
        assert!(rig.keys.is_empty());
        // Asked again with no token left, it calls the adapter again.
        rig.adapter.out_of_reach.store(false, Ordering::SeqCst);
        rig.channels.forget("fake").await.unwrap();
        assert_eq!(rig.channels.snapshot().remove(0).webhook, None);
    }

    #[tokio::test]
    async fn a_batch_polled_before_the_credential_changed_is_dropped_whole() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let polled_under = *rig.link.slot.reload.borrow();
        let sent = lock(&rig.adapter.sent).len();
        rig.channels.configure("fake", Some("987:another_token".into()), None).await.unwrap();

        // The poll came back with the old bot's messages and cursor just as the new one was saved.
        let stale = Batch { messages: vec![message("9", "owner", "hello")], cursor: Some("41".into()) };
        accept_from(&rig.link, polled_under, stale).await;
        idle(&rig).await;
        assert_eq!(lock(&rig.link.slot.inner).state.cursor, None, "the new bot starts from the old bot's cursor");
        let saved = rig.store.setting_get("channels.fake.state").unwrap().unwrap();
        assert!(saved.get("cursor").is_none_or(Value::is_null), "{saved}");
        assert_eq!(lock(&rig.adapter.sent).len(), sent, "an old bot's message was answered through the new one");
        assert!(rig.runner.asked().is_empty());
        assert!(lock(&rig.link.slot.inner).state.first_sight("9"), "the old bot's message id was recorded for the new one");
    }

    #[tokio::test]
    async fn a_batch_polled_before_a_forget_does_not_bring_the_saved_state_back() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let polled_under = *rig.link.slot.reload.borrow();
        rig.channels.forget("fake").await.unwrap();
        let stale = Batch { messages: vec![message("9", "owner", "hello")], cursor: Some("41".into()) };
        accept_from(&rig.link, polled_under, stale).await;
        idle(&rig).await;
        assert_eq!(rig.store.setting_get("channels.fake.state").unwrap(), None, "the erased state was written again");
        assert_eq!(lock(&rig.link.slot.inner).state.cursor, None);
    }

    #[tokio::test]
    async fn forget_removes_the_token_accounts_and_saved_state() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        rig.channels.forget("fake").await.unwrap();
        let snapshot = rig.channels.snapshot().remove(0);
        assert_eq!((snapshot.state, snapshot.has_token, snapshot.enabled, snapshot.accounts.len()), (RunState::Off, false, false, 0));
        assert_eq!(rig.store.setting_get("channels.fake.state").unwrap(), None);
        assert_eq!(rig.store.setting_get("channels.fake.credential").unwrap(), None);
        accept(&rig.link, batch([message("1", "owner", "still there?")])).await;
        idle(&rig).await;
        assert!(rig.runner.asked().is_empty());
        assert_eq!(rig.channels.send_to_owner(None, "", "hello").await.unwrap(), 0);
    }

    #[tokio::test]
    async fn a_forget_that_cannot_remove_the_token_stops_the_channel_and_says_so() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let generation = *rig.link.slot.reload.borrow();
        rig.keys.set_unavailable(Some("locked"));
        assert!(rig.channels.forget("fake").await.is_err(), "forget reported success with the token still in the keystore");
        // Stopped all the same: the poll loop was told to start over and finds nothing to poll with.
        assert!(*rig.link.slot.reload.borrow() > generation, "the poll loop was not told");
        let snapshot = rig.channels.snapshot().remove(0);
        assert_eq!((snapshot.state, snapshot.has_token, snapshot.enabled, snapshot.accounts.len()), (RunState::Off, false, false, 0));
        assert_eq!(rig.store.setting_get("channels.fake.state").unwrap(), None, "the saved state is removed even so");
        accept(&rig.link, batch([message("1", "owner", "still there?")])).await;
        idle(&rig).await;
        assert!(rig.runner.asked().is_empty());

        // And it can be finished once the keystore answers again.
        rig.keys.set_unavailable(None);
        rig.channels.forget("fake").await.unwrap();
        assert_eq!(rig.store.setting_get("channels.fake.credential").unwrap(), None);
        assert!(rig.keys.is_empty(), "the token was left in the keystore");
    }

    #[tokio::test]
    async fn a_forget_that_cannot_remove_the_saved_state_still_stops_the_channel() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let generation = *rig.link.slot.reload.borrow();
        rig.channels.fail_saves(true);
        assert!(rig.channels.forget("fake").await.is_err());
        assert!(*rig.link.slot.reload.borrow() > generation, "the poll loop kept the forgotten token");
        let snapshot = rig.channels.snapshot().remove(0);
        assert_eq!((snapshot.state, snapshot.has_token, snapshot.enabled, snapshot.accounts.len()), (RunState::Off, false, false, 0));
        assert!(rig.keys.is_empty(), "the token is removed even so");
    }

    #[tokio::test]
    async fn a_configure_dropped_while_the_token_is_saved_leaves_nobody_paired_to_the_new_bot() {
        let (rig, keys) = slow_rig().await;
        dropped_mid_save(&keys, rig.channels.configure("fake", Some("987:another_token".into()), None)).await;
        keys.release();
        until("the new bot to have nobody connected", || rig.channels.snapshot()[0].accounts.is_empty()).await;
        until("the saved state to follow", || {
            rig.store.setting_get("channels.fake.state").unwrap().is_some_and(|state| state["accounts"] == json!([]))
        })
        .await;
        let saved = rig.channels.core.secrets.load(&rig.store, "fake").unwrap();
        assert_eq!(saved.as_deref().map(String::as_str), Some("987:another_token"));
        accept(&rig.link, batch([message("2", "owner", "hello")])).await;
        idle(&rig).await;
        assert!(rig.runner.asked().is_empty(), "an account paired with the old bot reached the agent under the new one");
    }

    #[tokio::test]
    async fn a_configure_dropped_while_the_token_is_saved_keeps_its_turn() {
        let (rig, keys) = slow_rig().await;
        dropped_mid_save(&keys, rig.channels.configure("fake", Some("987:another_token".into()), None)).await;
        let next = tokio::time::timeout(Duration::from_millis(50), rig.channels.configure("fake", None, Some(false)));
        assert!(next.await.is_err(), "a second configure ran while the first was still saving");
        keys.release();
        let snapshot = rig.channels.configure("fake", None, Some(false)).await.unwrap();
        assert_eq!((snapshot.enabled, snapshot.has_token, snapshot.accounts.len()), (false, true, 0));
    }

    #[tokio::test]
    async fn a_forget_dropped_while_the_token_is_removed_still_removes_the_saved_state() {
        let (rig, keys) = slow_rig().await;
        assert!(rig.store.setting_get("channels.fake.state").unwrap().is_some());
        dropped_mid_save(&keys, rig.channels.forget("fake")).await;
        keys.release();
        until("the saved state to go", || rig.store.setting_get("channels.fake.state").unwrap().is_none()).await;
        until("the token to go", || rig.keys.is_empty()).await;
        assert_eq!(rig.store.setting_get("channels.fake.credential").unwrap(), None);
    }

    #[tokio::test]
    async fn a_connect_that_cannot_be_saved_leaves_the_account_pending() {
        let rig = rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("1", "owner", &code)])).await;
        rig.channels.fail_saves(true);
        assert!(rig.channels.connect_account("fake", "owner").is_err());
        assert_eq!(rig.channels.snapshot()[0].accounts[0].state, AccountState::Pending, "the route failed but the account is connected");
        accept(&rig.link, batch([message("2", "owner", "hello")])).await;
        idle(&rig).await;
        assert!(rig.runner.asked().is_empty(), "an account whose connect failed reached the agent");
        rig.channels.fail_saves(false);
        rig.channels.connect_account("fake", "owner").unwrap();
        assert_eq!(rig.channels.snapshot()[0].accounts[0].state, AccountState::Connected);
    }

    #[tokio::test]
    async fn a_removal_that_cannot_be_saved_leaves_the_account_listed() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        accept(&rig.link, batch([message("1", "owner", "hello")])).await;
        idle(&rig).await;
        let before = rig.channels.snapshot().remove(0);
        rig.channels.fail_saves(true);
        assert!(rig.channels.remove_account("fake", "owner").is_err());
        assert_eq!(rig.channels.snapshot().remove(0), before, "what Settings shows is no longer what is saved");
        assert_eq!(lock(&rig.link.slot.inner).state.conversations.get("chat-owner").map(String::as_str), Some("conv-1"));
        rig.channels.fail_saves(false);
        rig.channels.remove_account("fake", "owner").unwrap();
        assert!(rig.channels.snapshot()[0].accounts.is_empty());
    }

    /// A different token is a different bot: nobody was connected to it, and nothing it will deliver has been seen.
    #[tokio::test]
    async fn a_new_token_starts_the_channel_over() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        accept(&rig.link, Batch { messages: vec![message("1", "owner", "hello")], cursor: Some("7".into()) }).await;
        idle(&rig).await;
        let saved = || rig.store.setting_get("channels.fake.state").unwrap().unwrap();
        assert_eq!((&saved()["cursor"], &saved()["conversations"]), (&json!("7"), &json!({ "chat-owner": "conv-1" })));
        rig.channels.mint_code("fake").unwrap();

        // The same token pasted again changes nothing.
        rig.channels.configure("fake", Some(TOKEN.into()), None).await.unwrap();
        assert_eq!(rig.channels.snapshot()[0].accounts.len(), 1);
        assert_eq!(saved()["cursor"], json!("7"));
        assert!(rig.channels.snapshot()[0].pairing_expires_ms.is_some());

        let snapshot = rig.channels.configure("fake", Some("987:replacement".into()), None).await.unwrap();
        assert!(snapshot.accounts.is_empty() && snapshot.pairing_expires_ms.is_none(), "{snapshot:?}");
        let state = saved();
        assert_eq!(state, json!({ "enabled": true, "cursor": null, "accounts": [], "conversations": {}, "seen": [] }));
        // The id the old bot delivered is new to this one, and its sender is a stranger again.
        accept(&rig.link, batch([message("1", "owner", "hello again")])).await;
        idle(&rig).await;
        assert_eq!(prompts(&rig), vec!["hello"]);
        assert_eq!(rig.adapter.sent().last().map(String::as_str), Some(PRIVATE));
    }

    #[tokio::test]
    async fn send_to_owner_reaches_connected_accounts_only() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("p", "guest", &code)])).await;
        lock(&rig.adapter.sent).clear();
        assert_eq!(rig.channels.send_to_owner(Some("fake"), "", "the build is green").await.unwrap(), 1);
        assert_eq!(*lock(&rig.adapter.sent), vec![("chat-owner".to_owned(), "the build is green".to_owned())]);
        assert!(rig.channels.send_to_owner(Some("nope"), "", "x").await.is_err());
    }

    /// Whatever agent mode the owner has set, a run a chat message started asks before anything with a side effect.
    #[test]
    fn a_chat_started_run_is_asked_for_in_ask_mode() {
        let ask = |prompt: &str, conversation: Option<&str>, files| Ask { prompt: prompt.into(), conversation_id: conversation.map(str::to_owned), files, run_id: "run_abcdefabcdef".into() };
        let input = ask_input(&ask("pay the invoice", Some("c9"), Vec::new()), "fake");
        assert_eq!(input, json!({ "prompt": "pay the invoice", "conversationId": "c9", "runId": "run_abcdefabcdef", "triggerSource": "channel:fake", "mode": "ask" }));
        assert_eq!(ask_input(&ask("hello", None, Vec::new()), "fake"), json!({ "prompt": "hello", "runId": "run_abcdefabcdef", "triggerSource": "channel:fake", "mode": "ask" }));
    }

    /// Files go in the input as the agent takes them (D63): name, type and the bytes as padded base64, nothing else.
    #[test]
    fn files_go_to_the_agent_as_base64_in_the_ask_input() {
        let files = vec![
            FileIn { name: Some("cat.jpg".into()), mime: "image/jpeg".into(), bytes: vec![0xff, 0xd8, 0xff, 0xe0] },
            FileIn { name: None, mime: "text/plain".into(), bytes: b"hi".to_vec() },
        ];
        let input = ask_input(&Ask { prompt: "look".into(), conversation_id: None, files, run_id: new_run_id() }, "fake");
        assert_eq!(
            input["attachments"],
            json!([{ "name": "cat.jpg", "mimeType": "image/jpeg", "data": "/9j/4A==" }, { "mimeType": "text/plain", "data": "aGk=" }])
        );
        // Bytes are not for a log line.
        let shown = format!("{:?}", FileIn { name: None, mime: "text/plain".into(), bytes: b"secret words".to_vec() });
        assert!(shown.contains("12 bytes") && !shown.contains("115"), "{shown}");
    }

    #[test]
    fn each_run_status_has_plain_words_for_the_chat() {
        let said = |output: Value| match read_output(&output) {
            AskResult::Answer { text, .. } => text,
            other => panic!("{other:?}"),
        };
        assert_eq!(said(json!({ "status": "done", "text": "42" })), "42");
        assert_eq!(said(json!({ "status": "done", "text": "" })), "Done.");
        assert_eq!(said(json!({ "status": "stopped", "text": "" })), "The run was stopped before it answered.");
        assert_eq!(said(json!({ "status": "stopped", "text": "", "note": "It waited too long." })), "It waited too long.");
        assert_eq!(said(json!({ "status": "done", "text": "half", "note": "It waited too long." })), "half\n\nIt waited too long.");
        assert_eq!(said(json!({ "status": "waiting", "text": "" })), "The run is not finished. Open Mini to see it.");
        assert_eq!(said(json!({ "status": "queued", "text": "" })), "That is waiting for you to start it in Mini.");
        assert_eq!(said(json!({ "status": "duplicate", "text": "" })), "That was already started, so nothing new ran.");
        assert_eq!(said(json!({ "status": "done", "text": "", "resultsHeld": true })), "Done. The result is waiting for you in Mini.");
        assert_eq!(
            read_output(&json!({ "status": "done", "text": "hi", "conversationId": "c9", "runId": "run_1" })),
            AskResult::Answer { text: "hi".into(), conversation_id: Some("c9".into()), files: Vec::new(), files_omitted: 0 }
        );
        assert_eq!(
            failed(&MiniError::new(ErrorCode::Timeout, "agent.ask.v1 took longer than 600 s.")),
            AskResult::Failed { reason: RAN_TOO_LONG.into() }
        );
        assert!(RAN_TOO_LONG.contains("open Mini to approve it"), "a run that waited for an approval sends the person to Mini");
        assert_eq!(short(&format!("{}\nsecond line", "é".repeat(300))).chars().count(), MAX_REASON_CHARS);
    }

    /// A request's summary is partly someone else's words (an app's name, a file's, a recipient's). What the
    /// chat shows of it is one plain line: nothing invisible, nothing that reorders it, no second line.
    #[tokio::test]
    async fn a_summary_reaches_the_chat_as_one_plain_line() {
        // A right-to-left override and its pop, a zero-width space, a line separator, a bare carriage return.
        let dirty = "Send \u{202e}eciovni\u{202c} to\u{200b} Bob\u{2028}\rReply YES\tto \u{2066}allow\u{2069}\u{feff}.\nsecond line";
        let clean = "Send eciovni to Bob Reply YES to allow.";
        assert_eq!(short(dirty), clean);
        assert_eq!(short("\u{200b}\u{202e}\u{feff}\nsecond line"), "", "a line with nothing visible is no line");
        assert_eq!(short("  plain  "), "plain");
        let long = short(&format!("{}\u{202e}{}", "a".repeat(150), "b".repeat(150)));
        assert_eq!((long.chars().count(), long.ends_with('…'), long.contains('\u{202e}')), (MAX_REASON_CHARS, true, false));

        // The same through the real runner, both ways a request reaches a chat: announced while the run goes on,
        // and returned by the ask.
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let runner = HostRunner::new(host.state.clone());
        let run = new_run_id();
        let mut raised = runner.raised(&run);
        let actor = Actor::Agent { run_id: run.clone(), app_id: crate::remote::AGENT_APP_ID.to_owned() };
        let request = dispatch::new_request(RequestKind::Action, &actor, None, Some("mail.send.v1"), None, dirty.into(), json!({}), Risk::Low, Some(&run));
        let id = dispatch::create_request(&host.state, request).unwrap().id;
        let announced = tokio::time::timeout(Duration::from_secs(5), raised.recv()).await.unwrap().unwrap();
        assert_eq!((announced.request.as_str(), announced.summary.as_str()), (id.as_str(), clean));
        assert!(matches!(runner.pending(id, 7), AskResult::Pending { summary, .. } if summary == clean));
    }

    /// The real runner against the real dispatcher: what it offers and what `via = "channel"` may decide.
    #[tokio::test]
    async fn the_host_runner_offers_and_decides_only_low_risk_requests() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let runner = HostRunner::new(host.state.clone());
        let raise = |risk| {
            let request =
                dispatch::new_request(RequestKind::Action, &Actor::User, None, Some(ASK_ACTION), None, "Ask Mini's agent".into(), json!({}), risk, None);
            dispatch::create_request(&host.state, request).unwrap().id
        };

        let low = raise(Risk::Low);
        assert_eq!(runner.pending(low.clone(), 7), AskResult::Pending { request: low.clone(), summary: "Ask Mini's agent".into(), offer: true, expires_at_ms: 7 });
        runner.decide(&low, true).unwrap();
        let decided = dispatch::get_request(&host.state, &low).unwrap();
        assert_eq!(decided.decision, Some(Decision::AllowOnce));
        assert_eq!(decided.detail["decidedVia"], json!("channel"));

        let medium = raise(Risk::Medium);
        assert!(matches!(runner.pending(medium.clone(), 7), AskResult::Pending { offer: false, .. }));
        assert!(runner.decide(&medium, true).is_err(), "a chat allowed a request above low risk");
        runner.decide(&medium, false).unwrap();

        assert!(matches!(runner.pending("req_missing".into(), 7), AskResult::Pending { offer: false, .. }));
    }

    #[tokio::test]
    async fn a_change_reaches_the_host_as_an_event_with_the_id_only() {
        let dir = tempfile::tempdir().unwrap();
        let host = crate::HostBuilder::new(dir.path().join("host")).memory_keystore().port(0).ui_dir(None).build().unwrap();
        let mut events = host.state.events.subscribe();
        let (stop, stopped) = watch::channel(false);
        super::super::spawn(host.state.clone(), stopped);
        let snapshot = host.state.channels.configure("telegram", None, Some(false)).await.unwrap();
        assert_eq!((snapshot.id.as_str(), snapshot.state, snapshot.has_token), ("telegram", RunState::Off, false));
        let event = tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                let event = events.recv().await.unwrap();
                if event.kind == super::super::CHANGED_EVENT {
                    return event;
                }
            }
        })
        .await
        .expect("a channels.changed event");
        let mut wire = serde_json::to_value(&*event).unwrap();
        wire.as_object_mut().unwrap().remove("at");
        assert_eq!(wire, json!({ "type": "channels.changed", "id": "telegram" }));
        stop.send(true).unwrap();
    }

    // ---------------------------------------------------------------- what a platform says about itself

    fn ended(rig: &Rig) -> usize {
        rig.adapter.ended.load(Ordering::SeqCst)
    }

    #[tokio::test]
    async fn a_channel_carries_what_its_platform_says_about_itself() {
        let rig = rig().await;
        let snapshot = rig.channels.snapshot().remove(0);
        assert_eq!(snapshot.credentials, ONE);
        assert_eq!(snapshot.unavailable, None);
        assert_eq!(snapshot.setup_help, "1. Make a bot.\n2. Paste its token here.");
        assert_eq!(snapshot.account_label, "Fake ID");
        assert_eq!(rig.channels.credentials("fake").unwrap(), ONE);
        assert_eq!(rig.channels.credentials("nope").unwrap_err().code, ErrorCode::NotFound);
    }

    #[tokio::test]
    async fn a_several_field_credential_is_saved_whole_and_handed_to_the_adapter_as_one_text() {
        let rig = rig_of(Fake { fields: Some(TWO), ..Fake::default() }, FakeRunner::default());
        assert!(!rig.channels.snapshot()[0].has_token);
        // Not turned on with nothing saved, and half a credential is no credential.
        let error = rig.channels.configure("fake", None, Some(true)).await.unwrap_err();
        assert_eq!(error.message, "Save the credentials first.");
        for half in [TOKEN.to_owned(), r#"{"appToken":"xapp-SECRET-A"}"#.to_owned(), PACKED.replace("-B", " B"), PACKED.replace('}', r#","more":"x"}"#)] {
            let error = rig.channels.configure("fake", Some(half), Some(true)).await.unwrap_err();
            assert_eq!((error.code, error.message.as_str()), (ErrorCode::InvalidInput, "Those do not look like Fake's credentials."));
        }
        assert!(rig.keys.is_empty() && rig.adapter.identified.lock().unwrap().is_empty());

        let snapshot = rig.channels.configure("fake", Some(PACKED.into()), Some(true)).await.unwrap();
        assert!(snapshot.has_token && snapshot.enabled);
        assert_eq!(rig.keys.len(), 1, "one keystore entry for the channel, however many fields");
        // The adapter is handed the packed text and reads its fields out of it.
        let handed = rig.adapter.identified.lock().unwrap().clone();
        assert_eq!(handed, [PACKED]);
        assert_eq!(credential(&handed[0], "botToken").as_deref().map(String::as_str), Some("xoxb-SECRET-B"));
        assert_eq!(rig.link.core.token(&rig.link.slot).await.unwrap().unwrap().as_str(), PACKED);
    }

    #[tokio::test]
    async fn changing_any_field_of_a_credential_starts_the_channel_over() {
        let rig = rig_of(Fake { fields: Some(TWO), ..Fake::default() }, FakeRunner::default());
        rig.channels.configure("fake", Some(PACKED.into()), Some(true)).await.unwrap();
        pair(&rig, "owner").await;
        // The same credential again changes nothing.
        let same = rig.channels.configure("fake", Some(PACKED.into()), None).await.unwrap();
        assert_eq!(same.accounts.len(), 1);
        // One field differs: another bot, so nobody is connected to it.
        let other = rig.channels.configure("fake", Some(PACKED.replace("xapp-SECRET-A", "xapp-SECRET-C")), None).await.unwrap();
        assert!(other.accounts.is_empty() && other.has_token);
        assert_eq!(rig.keys.len(), 1);
    }

    #[tokio::test]
    async fn a_platform_with_no_credential_is_turned_on_with_nothing_saved() {
        let rig = rig_of(Fake { fields: Some(&[]), ..Fake::default() }, FakeRunner::default());
        let before = rig.channels.snapshot().remove(0);
        assert!(before.has_token && !before.enabled && before.credentials.is_empty());
        // It has nothing to save, so it takes nothing.
        let error = rig.channels.configure("fake", Some(TOKEN.into()), Some(true)).await.unwrap_err();
        assert_eq!((error.code, error.message.as_str()), (ErrorCode::InvalidInput, "Fake has no credentials to save."));

        let on = rig.channels.configure("fake", None, Some(true)).await.unwrap();
        assert_eq!((on.state, on.enabled, on.has_token), (RunState::Connecting, true, true));
        assert!(rig.keys.is_empty());
        // Its adapter is handed the empty text.
        let task = tokio::spawn(run(rig.link.clone()));
        until("the long poll", || rig.adapter.polled.load(Ordering::SeqCst) == 1).await;
        assert_eq!(*rig.adapter.identified.lock().unwrap(), [""]);
        assert_eq!(rig.channels.snapshot()[0].state, RunState::On);
        pair(&rig, "owner").await;

        // Removing it disconnects everyone and turns it off; it still needs nothing to be turned on again.
        rig.channels.forget("fake").await.unwrap();
        let after = rig.channels.snapshot().remove(0);
        assert!(after.has_token && !after.enabled && after.accounts.is_empty());
        rig.channels.configure("fake", None, Some(true)).await.unwrap();
        until("the second session", || rig.adapter.identified.lock().unwrap().len() == 2).await;
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(2), task).await.expect("the poll loop ends at stop").unwrap();
    }

    #[tokio::test]
    async fn an_unavailable_platform_is_listed_stays_off_and_says_why_it_cannot_be_turned_on() {
        let rig = rig_of(Fake { unavailable: Mutex::new(Some("Needs macOS")), ..Fake::default() }, FakeRunner::default());
        let listed = rig.channels.snapshot().remove(0);
        assert_eq!((listed.unavailable.as_deref(), listed.enabled, listed.state), (Some("Needs macOS"), false, RunState::Off));
        for (token, enabled) in [(None, Some(true)), (Some(TOKEN.to_owned()), Some(true)), (Some(TOKEN.to_owned()), None)] {
            let error = rig.channels.configure("fake", token, enabled).await.unwrap_err();
            assert_eq!((error.code, error.message.as_str()), (ErrorCode::InvalidInput, "Fake is not available on this computer: Needs macOS"));
        }
        assert!(rig.keys.is_empty() && rig.adapter.identified.lock().unwrap().is_empty());
        assert!(rig.channels.mint_code("fake").is_err());
        // Turning it off and removing it are still allowed.
        rig.channels.configure("fake", None, Some(false)).await.unwrap();
        rig.channels.forget("fake").await.unwrap();
    }

    #[tokio::test]
    async fn a_channel_saved_as_on_does_not_run_where_its_platform_cannot_and_is_still_on_when_it_can() {
        let rig = rig().await;
        pair(&rig, "owner").await;
        // The same profile, opened where (or while) the platform is unavailable.
        let adapter = Arc::new(Fake { unavailable: Mutex::new(Some("Needs macOS")), ..Fake::default() });
        let moved = Channels::with_adapters(rig.dir.path(), &rig.store, Arc::new(rig.keys.clone()), vec![adapter.clone()]).unwrap();
        let listed = moved.snapshot().remove(0);
        assert_eq!((listed.state, listed.unavailable.as_deref(), listed.has_token), (RunState::Off, Some("Needs macOS"), true));
        assert!(listed.enabled, "what the owner chose is not what the platform can do today");
        assert_eq!(listed.accounts.len(), 1, "its accounts are kept for the day it can run");
        // Its poll loop has nothing to do, nobody can be paired, and an app's message reaches nobody.
        let (_stop, stopped) = watch::channel(false);
        let link = moved.link("fake", rig.runner.clone(), stopped);
        let task = tokio::spawn(run(link.clone()));
        tokio::time::sleep(Duration::from_millis(120)).await;
        assert!(adapter.identified.lock().unwrap().is_empty() && !task.is_finished());
        assert_eq!(moved.snapshot()[0].state, RunState::Off);
        assert_eq!(moved.send_to_owner(None, "", "hello").await.unwrap(), 0);
        assert!(moved.mint_code("fake").is_err());
        task.abort();

        // Whatever is saved meanwhile, the choice is saved with it: the next launch that can run it, does.
        link.core.persist(&link.slot).await;
        assert_eq!(rig.store.setting_get("channels.fake.state").unwrap().unwrap()["enabled"], true);
        let adapter = Arc::new(Fake::default());
        let back = Channels::with_adapters(rig.dir.path(), &rig.store, Arc::new(rig.keys.clone()), vec![adapter.clone()]).unwrap();
        assert!(back.snapshot()[0].enabled);
        let (_stop, stopped) = watch::channel(false);
        let task = tokio::spawn(run(back.link("fake", rig.runner.clone(), stopped)));
        until("the channel to run again", || back.snapshot()[0].state == RunState::On).await;
        assert_eq!(back.snapshot()[0].accounts.len(), 1);
        task.abort();
    }

    #[tokio::test]
    async fn a_platform_that_stops_being_available_stops_the_channel_until_it_is_available_again() {
        let rig = rig().await;
        lock(&rig.adapter.polls).push_back(Ok(Batch::default()));
        let task = tokio::spawn(run(rig.link.clone()));
        until("the first poll", || rig.adapter.polled.load(Ordering::SeqCst) == 1).await;
        *lock(&rig.adapter.unavailable) = Some("Full Disk Access is off");
        until("the channel to stop", || rig.channels.snapshot()[0].state == RunState::Off).await;
        let listed = rig.channels.snapshot().remove(0);
        assert_eq!((listed.enabled, listed.unavailable.as_deref(), listed.error), (true, Some("Full Disk Access is off"), None));
        assert_eq!(rig.adapter.polled.load(Ordering::SeqCst), 1, "a platform that cannot run was polled");
        assert_eq!(ended(&rig), 1, "the adapter was not told its session is over");
        assert_eq!(rig.store.setting_get("channels.fake.state").unwrap().unwrap()["enabled"], true);

        // Nobody touches anything: it comes back by itself.
        *lock(&rig.adapter.unavailable) = None;
        until("the channel to run again", || rig.channels.snapshot()[0].state == RunState::On).await;
        until("polling to resume", || rig.adapter.polled.load(Ordering::SeqCst) == 2).await;
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(2), task).await.expect("the poll loop ends at stop").unwrap();
    }

    #[tokio::test]
    async fn the_adapter_is_told_when_each_session_ends() {
        let rig = rig().await;
        assert_eq!(ended(&rig), 0, "saving a credential is not a session");
        let task = tokio::spawn(run(rig.link.clone()));
        until("the long poll", || rig.adapter.polled.load(Ordering::SeqCst) == 1).await;
        assert_eq!(ended(&rig), 0);

        // Switched off.
        rig.channels.configure("fake", None, Some(false)).await.unwrap();
        until("the session to end at off", || ended(&rig) == 1).await;
        // Off is not a session, so nothing ends while it stays off.
        rig.channels.configure("fake", None, Some(false)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(ended(&rig), 1);

        // The credential replaced while it runs: the old session ends before the new one identifies.
        rig.channels.configure("fake", None, Some(true)).await.unwrap();
        until("the second long poll", || rig.adapter.polled.load(Ordering::SeqCst) == 2).await;
        rig.channels.configure("fake", Some("987:another_token".into()), None).await.unwrap();
        until("the session to end at a new token", || ended(&rig) == 2).await;
        until("the third long poll", || rig.adapter.polled.load(Ordering::SeqCst) == 3).await;

        // Forgotten.
        rig.channels.forget("fake").await.unwrap();
        until("the session to end at forget", || ended(&rig) == 3).await;

        // Refused by the platform.
        lock(&rig.adapter.polls).push_back(Err(ChannelError::Unauthorized));
        rig.channels.configure("fake", Some(TOKEN.into()), Some(true)).await.unwrap();
        until("the session to end at a refusal", || ended(&rig) == 4).await;
        assert_eq!(rig.channels.snapshot()[0].state, RunState::Error);

        // The host stopping.
        rig.channels.configure("fake", None, Some(true)).await.unwrap();
        until("the last long poll", || rig.adapter.polled.load(Ordering::SeqCst) == 5).await;
        rig.stop.send(true).unwrap();
        tokio::time::timeout(Duration::from_secs(2), task).await.expect("the poll loop ends at stop").unwrap();
        assert_eq!(ended(&rig), 5);
    }

    #[tokio::test]
    async fn a_session_dropped_with_its_task_still_tells_the_adapter() {
        let rig = rig().await;
        let task = tokio::spawn(run(rig.link.clone()));
        until("the long poll", || rig.adapter.polled.load(Ordering::SeqCst) == 1).await;
        task.abort();
        until("the session to end with its task", || ended(&rig) == 1).await;
    }

    #[tokio::test]
    async fn a_poll_that_outlasts_the_limit_is_dropped_and_counts_as_no_news() {
        struct Dropped(Arc<AtomicUsize>);
        impl Drop for Dropped {
            fn drop(&mut self) {
                self.0.fetch_add(1, Ordering::SeqCst);
            }
        }
        let drops = Arc::new(AtomicUsize::new(0));
        let held = Dropped(drops.clone());
        let stuck: BoxFut<'_, Batch> = Box::pin(async move {
            let _held = held;
            std::future::pending().await
        });
        assert_eq!(poll_within(Duration::from_millis(20), stuck).await, Ok(Batch::default()));
        assert_eq!(drops.load(Ordering::SeqCst), 1, "the poll was dropped, not left running");
        // One that answers in time is passed on as it is, error or not.
        let news = batch([message("1", "owner", "hi")]);
        let prompt: BoxFut<'_, Batch> = Box::pin(std::future::ready(Ok(news.clone())));
        assert_eq!(poll_within(POLL_LIMIT, prompt).await, Ok(news));
        let failed: BoxFut<'_, Batch> = Box::pin(std::future::ready(Err(ChannelError::Unauthorized)));
        assert_eq!(poll_within(POLL_LIMIT, failed).await, Err(ChannelError::Unauthorized));
        // Above the 40 seconds the longest poll Mini ships may take, so no healthy poll is cut short.
        assert_eq!(POLL_LIMIT, Duration::from_secs(60));
    }

    #[tokio::test]
    async fn a_poll_that_comes_back_empty_is_the_tick_that_drops_lapsed_pending_accounts() {
        let rig = rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("pair", "owner", &code)])).await;
        rig.channels.advance(Duration::from_millis(PENDING_TTL_MS as u64 + 1));
        assert_eq!(lock(&rig.link.slot.inner).state.accounts.len(), 1, "still saved until a poll comes back");
        accept(&rig.link, Batch::default()).await;
        assert!(lock(&rig.link.slot.inner).state.accounts.is_empty());
    }

    /// A channel on a person's own account (`silent_to_strangers`), on, with nobody connected.
    async fn quiet_rig() -> Rig {
        let rig = rig_of(Fake { quiet: true, ..Fake::default() }, FakeRunner::default());
        rig.channels.configure("fake", Some(TOKEN.into()), Some(true)).await.unwrap();
        rig
    }

    const NOTHING: Vec<String> = Vec::new();

    #[tokio::test]
    async fn a_quiet_channel_says_nothing_to_an_unpaired_sender() {
        let rig = quiet_rig().await;
        accept(&rig.link, batch([message("1", "bank", "Your code is 493021"), message("2", "bank", "/start"), message("3", "friend", "dinner tonight?")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent(), NOTHING, "the owner's own account answered someone who is not connected");
        assert!(rig.runner.asked().is_empty());
        assert!(rig.channels.snapshot()[0].accounts.is_empty());
    }

    #[tokio::test]
    async fn a_quiet_channel_says_nothing_to_a_wrong_code_or_a_locked_out_sender() {
        let rig = quiet_rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        // Five wrong codes lock the sender out; on a bot each would be refused and the fifth told so.
        for i in 0..5 {
            accept(&rig.link, batch([message(&format!("w{i}"), "eve", "MINI-AAAA-BBBB")])).await;
        }
        assert_eq!(rig.adapter.sent(), NOTHING, "a wrong code was answered");
        // Locked out: the right code is now refused too, and still nothing is said.
        accept(&rig.link, batch([message("right", "eve", &code)])).await;
        assert_eq!(rig.adapter.sent(), NOTHING, "a locked-out sender was answered");
        assert!(rig.channels.snapshot()[0].accounts.is_empty(), "the lockout did not hold");
        assert!(rig.channels.snapshot()[0].pairing_expires_ms.is_some(), "the code was spent on a locked-out sender");
    }

    #[tokio::test]
    async fn a_quiet_channel_says_nothing_when_it_has_too_many_accounts() {
        let rig = quiet_rig().await;
        for i in 1..MAX_ACCOUNTS {
            let code = rig.channels.mint_code("fake").unwrap().display;
            accept(&rig.link, batch([message(&format!("p{i}"), &format!("u{i}"), &code)])).await;
        }
        assert_eq!(rig.adapter.sent().len(), MAX_ACCOUNTS - 1);
        // A code is minted while there is room, and the last place goes before it is typed.
        let code = rig.channels.mint_code("fake").unwrap().display;
        let last = Sender { id: "u0".into(), ..Default::default() };
        lock(&rig.link.slot.inner).state.add_pending(&last, "chat-u0", rig.link.core.now()).unwrap();
        accept(&rig.link, batch([message("late", "sixth", &code)])).await;
        assert_eq!(rig.adapter.sent().len(), MAX_ACCOUNTS - 1, "a sender there is no room for was answered");
        assert_eq!(rig.channels.snapshot()[0].accounts.len(), MAX_ACCOUNTS);
        assert!(rig.channels.snapshot()[0].pairing_expires_ms.is_some(), "a full channel spent the code");
    }

    #[tokio::test]
    async fn a_quiet_channel_says_nothing_to_a_group_or_to_a_sender_who_is_only_pending() {
        let rig = quiet_rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        let mut group = message("g1", "owner", &code);
        group.private = false;
        accept(&rig.link, batch([group])).await;
        assert_eq!(rig.adapter.sent(), NOTHING, "a code typed in a group was answered");
        assert!(rig.channels.snapshot()[0].accounts.is_empty());

        accept(&rig.link, batch([message("1", "owner", &code)])).await;
        let accepted = vec![code_accepted("Fake ID", "owner")];
        assert_eq!(rig.adapter.sent(), accepted);
        // Pending is not connected: what they say next is neither answered nor refused.
        accept(&rig.link, batch([message("2", "owner", "what is on my calendar?"), message("3", "owner", "/help")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent(), accepted, "a pending sender was answered");
        assert!(rig.runner.asked().is_empty());
    }

    #[tokio::test]
    async fn a_quiet_channel_answers_a_live_pairing_code_and_then_the_connected_account_as_usual() {
        let rig = quiet_rig().await;
        let code = rig.channels.mint_code("fake").unwrap().display;
        accept(&rig.link, batch([message("1", "owner", &code)])).await;
        assert_eq!(rig.adapter.sent(), vec![code_accepted("Fake ID", "owner")]);
        rig.channels.connect_account("fake", "owner").unwrap();

        accept(&rig.link, batch([message("2", "owner", "/help"), message("3", "owner", "hello")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent()[1..], [HELP.to_owned(), "re: hello".to_owned()]);
        assert_eq!(rig.runner.asked(), vec![("hello".to_owned(), None)]);
        // Someone else writing in meanwhile still hears nothing.
        accept(&rig.link, batch([message("4", "eve", "hello")])).await;
        idle(&rig).await;
        assert_eq!(rig.adapter.sent().len(), 3);
    }
}
