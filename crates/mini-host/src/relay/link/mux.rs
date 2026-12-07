//! The multiplexer: many request/response streams over one message transport.
//!
//! ## Structure
//! One task owns the transport, the stream table, the [`Packer`]/[`Unpacker`] pair and the
//! scheduler. The application reaches it three ways:
//! - [`MuxHandle`] → task: a bounded command channel ([`COMMAND_DEPTH`]) carrying `open`s, and a
//!   [`Notify`] for `close`.
//! - task → [`Incoming`]: a bounded channel of accepted streams ([`ACCEPT_BACKLOG`]). A request
//!   that arrives while it is full is reset, never queued.
//! - [`LinkStream`] ↔ task: one mutex-guarded state per stream (its outbound frames and its
//!   inbound data), a [`Notify`] that wakes the stream, and one shared [`Notify`] that wakes the
//!   writer. Neither side holds the mutex across an `await`.
//!
//! ## Bounds
//! - Sending: `send` waits while the stream has no credit or already has [`OUT_QUEUE_MAX`] bytes
//!   queued. The task writes one message at a time and only builds the next once the transport
//!   has taken the last, so a slow transport back-pressures every sender. A message takes at most
//!   one frame per stream (round robin) and at most [`MESSAGE_MAX`] bytes of frames.
//! - Receiving: a stream buffers only what its peer had credit for, at most [`INITIAL_WINDOW`]
//!   bytes; credit goes back (a `Window` of half the window) as the application `recv`s, so a
//!   slow reader back-pressures its peer. A peer that overruns its credit is reset.
//! - Control frames the peer provokes are coalesced (one `Pong`, one `Window` per stream) or
//!   capped: resets for refused requests queue up to [`MAX_PENDING_RESETS`] (reading pauses
//!   there; any more provoked by the same message are dropped), and at most [`MAX_PEER_STREAMS`]
//!   peer-opened streams exist at once.
//!
//! ## Lifetime
//! The task, and with it the link, ends when the transport fails or ends
//! ([`CloseReason::Transport`]), after [`SILENCE`] without a message ([`CloseReason::Silent`]),
//! on a message that does not unpack ([`CloseReason::Protocol`]), on [`MuxHandle::close`], or
//! once every [`MuxHandle`] clone, the [`Incoming`] and every [`LinkStream`] are gone (both
//! [`CloseReason::Local`]). It then drops the transport; every stream's `send`, `respond` and
//! `response` fail with [`LinkError::Closed`], and `recv` hands out data that had already arrived
//! before failing the same way (or yielding `None` if the peer had ended the stream).
//!
//! ## Streams
//! The [`Role::Client`] opens odd ids from 1 upwards; the [`Role::Server`] never opens. A request
//! at a client, with an even id, or with an id not above the last the peer opened is answered
//! with `Rst` and otherwise ignored. Frames for unknown or finished streams are ignored.
//!
//! ## Dropping and resetting
//! 1. Dropping a [`LinkStream`] before `end` (or calling `reset`) aborts it: queued data is
//!    discarded, the peer gets `Rst` and its `recv` yields `Err(Reset(_))`.
//! 2. Dropping it after `end` but before the peer's `End` delivers everything accepted: queued
//!    `Data`, any `Res` and the `End` are still written, in order and subject to credit as usual.
//!    Once the `End` is written an `Rst` ("stream dropped") tells the peer nobody reads its half
//!    any more. Data arriving after the drop is discarded, not buffered, and earns no credit.
//! 3. An `Rst` received after the peer's `End` leaves its half intact: buffered data is kept and
//!    `recv` hands it out, then yields `None`. Only our sending half is void: queued data is
//!    discarded and `send`/`respond` fail with `Reset`. If we had ended too, the stream is just
//!    finished.
//! 4. An `Rst` received before the peer's `End` aborts the stream as in 1: buffered data is
//!    discarded and `recv` yields `Err(Reset(reason))`.
//! 5. A stream dropped after `end` leaves the table once its queue, its `End` and any `Rst` it
//!    owes are written; it does not keep the task alive past that, and waiting for credit it
//!    blocks no other stream.

use std::collections::{BTreeMap, VecDeque};
use std::fmt;
use std::future::poll_fn;
use std::mem;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::task::{ready, Context, Poll};
use std::time::Duration;

use bytes::Bytes;
use futures_util::{Sink, Stream};
use serde::Serialize;
use tokio::sync::mpsc::error::TrySendError;
use tokio::sync::{mpsc, oneshot, watch, Notify};
use tokio::time::{self, Instant, MissedTickBehavior};

use super::frame::{
    Frame, FrameError, Packer, ReqHead, ResHead, Unpacker, FRAME_MAX, INITIAL_WINDOW,
};

/// How often the mux pings its peer.
const PING_EVERY: Duration = Duration::from_secs(5);
/// How long the peer may stay silent before the link is closed.
const SILENCE: Duration = Duration::from_secs(12);
/// `open` requests waiting for the task.
const COMMAND_DEPTH: usize = 32;
/// Accepted streams waiting for [`Incoming::accept`].
const ACCEPT_BACKLOG: usize = 32;
/// Streams the peer may have open at once.
const MAX_PEER_STREAMS: usize = 256;
/// Resets for refused requests waiting to be written.
const MAX_PENDING_RESETS: usize = 64;
/// Data bytes one stream may have queued for the writer.
const OUT_QUEUE_MAX: usize = 4 * FRAME_MAX;
/// Bytes of frames in one written message: a quarter of the 4 MiB a peer's `Unpacker` inflates.
pub(crate) const MESSAGE_MAX: usize = 1024 * 1024;
/// A frame's header (type, stream, length), as `frame.rs` lays it out.
const FRAME_HEADER: usize = 9;
/// Longest reset reason this side sends.
const REASON_MAX: usize = 1024;

/// Which side of the link this is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    /// Opens streams, with odd ids.
    Client,
    /// Accepts streams; never opens one.
    Server,
}

/// Why the link closed.
#[derive(Debug, PartialEq)]
pub enum CloseReason {
    /// The transport failed or ended.
    Transport(String),
    /// Nothing arrived for 12 s.
    Silent,
    /// A message did not unpack.
    Protocol(FrameError),
    /// This side closed it, or let go of every handle and stream.
    Local,
}

// `FrameError` (Task 2) is not `Clone`; its variants are plain data, so copy them by hand.
impl Clone for CloseReason {
    fn clone(&self) -> Self {
        match self {
            Self::Transport(message) => Self::Transport(message.clone()),
            Self::Silent => Self::Silent,
            Self::Protocol(error) => Self::Protocol(match error {
                FrameError::TooLarge => FrameError::TooLarge,
                FrameError::UnknownType(ty) => FrameError::UnknownType(*ty),
                FrameError::BadPayload => FrameError::BadPayload,
                FrameError::Inflate => FrameError::Inflate,
            }),
            Self::Local => Self::Local,
        }
    }
}

/// Why a stream operation failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkError {
    /// The link is closed.
    Closed,
    /// The stream was reset, by either side, or the call was refused (the reason says which).
    Reset(String),
    /// An operation took too long (produced by callers that bound one with a timeout).
    Timeout,
}

impl fmt::Display for LinkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Closed => f.write_str("the link is closed"),
            Self::Reset(reason) => write!(f, "the stream was reset: {reason}"),
            Self::Timeout => f.write_str("the link timed out"),
        }
    }
}

impl std::error::Error for LinkError {}

/// Starts the mux task over `io`, a transport that already carried the hello exchange.
pub fn spawn<T, E>(io: T, role: Role) -> (MuxHandle, Incoming)
where
    T: Sink<Vec<u8>, Error = E> + Stream<Item = Result<Vec<u8>, E>> + Send + Unpin + 'static,
    E: fmt::Display,
{
    let link = Arc::new(Link {
        writer: Notify::new(),
        close: Notify::new(),
        closed: watch::channel(None).0,
        #[cfg(test)]
        table_len: std::sync::atomic::AtomicUsize::new(0),
    });
    let (commands, command_rx) = mpsc::channel(COMMAND_DEPTH);
    let (accept, accept_rx) = mpsc::channel(ACCEPT_BACKLOG);
    let mux = Mux {
        role,
        link: link.clone(),
        streams: BTreeMap::new(),
        next_id: 1,
        last_peer_id: 0,
        resets: VecDeque::new(),
        ping_due: false,
        pong_due: false,
        round_from: 0,
        accept,
    };
    tokio::spawn(mux.run(io, command_rx));
    (
        MuxHandle {
            role,
            commands,
            link,
        },
        Incoming { streams: accept_rx },
    )
}

/// Opens streams and watches the link. Cheap to clone.
#[derive(Clone)]
pub struct MuxHandle {
    role: Role,
    commands: mpsc::Sender<Command>,
    link: Arc<Link>,
}

impl fmt::Debug for MuxHandle {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("MuxHandle")
            .field("role", &self.role)
            .finish_non_exhaustive()
    }
}

impl MuxHandle {
    /// Opens a stream carrying `head`. A server handle never opens: it gets [`LinkError::Closed`].
    pub async fn open(&self, head: ReqHead) -> Result<LinkStream, LinkError> {
        if self.role == Role::Server {
            return Err(LinkError::Closed);
        }
        if head_too_large(&head) {
            return Err(LinkError::Reset("head too large".into()));
        }
        let (reply, answer) = oneshot::channel();
        self.commands
            .send(Command::Open { head, reply })
            .await
            .map_err(|_| LinkError::Closed)?;
        answer.await.map_err(|_| LinkError::Closed)?
    }

    /// How many streams the task's table held after its last reap.
    #[cfg(test)]
    fn table_len(&self) -> usize {
        self.link
            .table_len
            .load(std::sync::atomic::Ordering::SeqCst)
    }

    /// Waits for the link to close and says why.
    pub async fn closed(&self) -> CloseReason {
        let mut reason = self.link.closed.subscribe();
        // The sender lives in `self.link`, so waiting only ends with a reason.
        let reason = reason
            .wait_for(Option::is_some)
            .await
            .ok()
            .and_then(|reason| reason.clone());
        reason.unwrap_or(CloseReason::Local)
    }

    /// Closes the link with [`CloseReason::Local`].
    pub fn close(&self) {
        self.link.close.notify_one();
    }
}

/// Streams the peer opens.
pub struct Incoming {
    streams: mpsc::Receiver<(ReqHead, LinkStream)>,
}

impl fmt::Debug for Incoming {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Incoming").finish_non_exhaustive()
    }
}

impl Incoming {
    /// The next stream the peer opened; `None` once the link has closed.
    pub async fn accept(&mut self) -> Option<(ReqHead, LinkStream)> {
        self.streams.recv().await
    }
}

/// One request/response exchange on the link.
pub struct LinkStream {
    cell: Arc<Cell>,
    link: Arc<Link>,
}

impl fmt::Debug for LinkStream {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LinkStream")
            .field("id", &self.cell.id)
            .finish_non_exhaustive()
    }
}

impl LinkStream {
    /// Sends the response head (the accepting side, once, before `end`).
    pub async fn respond(&mut self, head: ResHead) -> Result<(), LinkError> {
        if head_too_large(&head) {
            return Err(LinkError::Reset("head too large".into()));
        }
        let mut state = self.cell.lock();
        if let Some(error) = failure(&state) {
            return Err(error);
        }
        if self.cell.opened_here {
            return Err(LinkError::Reset("only the accepting side responds".into()));
        }
        if state.responded || state.local_end {
            return Err(LinkError::Reset("response already sent".into()));
        }
        state.responded = true;
        state.out.push_back(Frame::Res {
            stream: self.cell.id,
            head,
        });
        drop(state);
        self.link.writer.notify_one();
        Ok(())
    }

    /// Waits for the response head (the opening side, once).
    pub async fn response(&mut self) -> Result<ResHead, LinkError> {
        if !self.cell.opened_here {
            return Err(LinkError::Reset(
                "only the opening side gets a response".into(),
            ));
        }
        self.wait(response_step).await
    }

    /// Sends `bytes` as `Data` frames of at most [`FRAME_MAX`], waiting for credit as needed.
    pub async fn send(&mut self, mut bytes: Bytes) -> Result<(), LinkError> {
        let id = self.cell.id;
        loop {
            let queued = self.wait(|state| queue_data(state, id, &mut bytes)).await?;
            if !queued {
                return Ok(());
            }
            self.link.writer.notify_one();
        }
    }

    /// Sends `bytes` like [`send`](Self::send) until the response head arrives (the opening
    /// side, before taking the response). The head is looked for in the same wait that queues
    /// each frame, so an upload parked on credit still sees the peer answer. On
    /// [`Upload::Answered`] the bytes not yet queued are dropped and this half is neither ended
    /// nor reset: the response can still be read in full. Fails as [`response`](Self::response)
    /// would.
    pub(crate) async fn send_or_response(&mut self, mut bytes: Bytes) -> Result<Upload, LinkError> {
        if !self.cell.opened_here {
            return Err(LinkError::Reset(
                "only the opening side gets a response".into(),
            ));
        }
        let id = self.cell.id;
        loop {
            let upload = self
                .wait(|state| {
                    if let Some(answer) = response_step(state) {
                        return Some(answer.map(|head| Some(Upload::Answered(head))));
                    }
                    queue_data(state, id, &mut bytes)
                        .map(|queued| queued.map(|queued| (!queued).then_some(Upload::Sent)))
                })
                .await?;
            match upload {
                Some(upload) => return Ok(upload),
                None => self.link.writer.notify_one(),
            }
        }
    }

    /// The next chunk of data; `None` after the peer's `End`.
    pub async fn recv(&mut self) -> Option<Result<Bytes, LinkError>> {
        let link = self.link.clone();
        self.wait(|state| {
            if let Some(reason) = &state.reset {
                return Some(Some(Err(LinkError::Reset(reason.clone()))));
            }
            if let Some(chunk) = state.inbound.pop_front() {
                // A chunk is at most `FRAME_MAX`, so the count fits in a `u32`.
                state.consumed = state.consumed.saturating_add(chunk.len() as u32);
                if state.consumed >= INITIAL_WINDOW / 2 && !state.remote_end {
                    state.window_owed = state
                        .window_owed
                        .saturating_add(mem::take(&mut state.consumed));
                    link.writer.notify_one();
                }
                return Some(Some(Ok(chunk)));
            }
            if state.remote_end {
                return Some(None);
            }
            state.link_closed.then_some(Some(Err(LinkError::Closed)))
        })
        .await
    }

    /// Ends this side of the stream: the peer's `recv` yields `None` after the data sent so far.
    pub fn end(&mut self) {
        let mut state = self.cell.lock();
        if state.local_end || failure(&state).is_some() {
            return;
        }
        state.local_end = true;
        state.out.push_back(Frame::End {
            stream: self.cell.id,
        });
        drop(state);
        self.link.writer.notify_one();
    }

    /// Abandons the stream: queued data is dropped and the peer sees `Reset(reason)`.
    pub fn reset(&mut self, reason: &str) {
        let mut state = self.cell.lock();
        if failure(&state).is_some() {
            return;
        }
        state.reset_with(bounded_reason(reason));
        drop(state);
        self.link.writer.notify_one();
    }

    /// Runs `step` on the stream's state until it has an answer, sleeping between tries.
    async fn wait<R>(&self, mut step: impl FnMut(&mut State) -> Option<R>) -> R {
        loop {
            let answer = step(&mut self.cell.lock());
            if let Some(answer) = answer {
                return answer;
            }
            self.cell.wake.notified().await;
        }
    }
}

/// How [`LinkStream::send_or_response`] ended.
#[derive(Debug, PartialEq)]
pub(crate) enum Upload {
    /// Every byte is queued for the peer.
    Sent,
    /// The peer answered first; the rest of the bytes were not queued.
    Answered(ResHead),
}

/// One try at the response head: taken once it has arrived, or why it never will.
fn response_step(state: &mut State) -> Option<Result<ResHead, LinkError>> {
    match mem::take(&mut state.response) {
        Response::Ready(head) => {
            state.response = Response::Taken;
            return Some(Ok(head));
        }
        Response::Taken => {
            state.response = Response::Taken;
            return Some(Err(LinkError::Reset("response already taken".into())));
        }
        Response::Waiting => {}
    }
    if let Some(error) = failure(state) {
        return Some(Err(error));
    }
    state
        .remote_end
        .then(|| Err(LinkError::Reset("stream ended without a response".into())))
}

/// One try at queueing the next `Data` frame of `bytes`: `true` once queued, `false` when
/// nothing is left, `None` while the credit or the queue is spent.
fn queue_data(state: &mut State, id: u32, bytes: &mut Bytes) -> Option<Result<bool, LinkError>> {
    if let Some(error) = failure(state) {
        return Some(Err(error));
    }
    if state.local_end {
        return Some(Err(LinkError::Reset("send after end".into())));
    }
    if bytes.is_empty() {
        return Some(Ok(false));
    }
    if state.send_credit == 0 || state.out_bytes >= OUT_QUEUE_MAX {
        return None;
    }
    // Bounded by the credit, so the count fits in a `u32`.
    let len = bytes.len().min(FRAME_MAX).min(state.send_credit as usize);
    state.send_credit -= len as u32;
    state.out_bytes += len;
    state.out.push_back(Frame::Data {
        stream: id,
        bytes: bytes.split_to(len),
    });
    Some(Ok(true))
}

impl Drop for LinkStream {
    fn drop(&mut self) {
        // The task decides whether the stream ended cleanly or owes the peer a reset.
        self.cell.lock().dropped = true;
        self.link.writer.notify_one();
    }
}

/// State the task shares with every handle and stream.
struct Link {
    /// Wakes the task: a stream queued a frame, owes credit, reset or was dropped.
    writer: Notify,
    close: Notify,
    closed: watch::Sender<Option<CloseReason>>,
    /// The size of the stream table after the task's last reap.
    #[cfg(test)]
    table_len: std::sync::atomic::AtomicUsize,
}

enum Command {
    Open {
        head: ReqHead,
        reply: oneshot::Sender<Result<LinkStream, LinkError>>,
    },
}

/// One stream's state, shared by its [`LinkStream`] and the task.
struct Cell {
    id: u32,
    /// This side opened the stream (and so is the one that gets the response).
    opened_here: bool,
    state: Mutex<State>,
    /// Wakes the [`LinkStream`]: data, credit, room, a head, an end, a reset or the close arrived.
    wake: Notify,
}

impl Cell {
    fn new(id: u32, opened_here: bool) -> Self {
        let state = State {
            send_credit: INITIAL_WINDOW,
            ..State::default()
        };
        Self {
            id,
            opened_here,
            state: Mutex::new(state),
            wake: Notify::new(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        // Nothing panics while holding the lock; if it did, the state is still consistent enough.
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

#[derive(Default)]
enum Response {
    #[default]
    Waiting,
    Ready(ResHead),
    Taken,
}

#[derive(Default)]
struct State {
    /// Frames for the writer, in order; their data is already paid for with credit.
    out: VecDeque<Frame>,
    out_bytes: usize,
    /// Data bytes the peer can still take.
    send_credit: u32,
    responded: bool,
    /// `End` is queued or written.
    local_end: bool,
    /// A reset the peer is owed; taken when written.
    rst_out: Option<String>,
    dropped: bool,
    response: Response,
    inbound: VecDeque<Bytes>,
    /// Bytes handed to the application and not yet returned as credit.
    consumed: u32,
    /// Credit the task returns in its next message.
    window_owed: u32,
    remote_end: bool,
    /// Why the whole stream was reset, by either side: both halves are void.
    reset: Option<String>,
    /// Why the peer, after its own `End`, stopped reading: only our sending half is void, and
    /// what it sent stays readable.
    peer_stopped: Option<String>,
    /// Dropped after `end`, this side wrote its `End` and then `Rst` to stop the peer sending.
    stop_sent: bool,
    link_closed: bool,
}

impl State {
    /// Resets the stream from this side: drops what is queued either way and owes the peer `Rst`.
    fn reset_with(&mut self, reason: String) {
        self.out.clear();
        self.out_bytes = 0;
        self.inbound.clear();
        self.rst_out = Some(reason.clone());
        self.reset = Some(reason);
    }

    /// Nothing more will be sent or received, and every frame owed is written.
    fn finished(&self) -> bool {
        self.out.is_empty()
            && self.rst_out.is_none()
            && (self.reset.is_some()
                || self.peer_stopped.is_some()
                || self.stop_sent
                || (self.local_end && self.remote_end))
    }
}

/// Why the stream can no longer send, if it cannot.
fn failure(state: &State) -> Option<LinkError> {
    if let Some(reason) = state.reset.as_ref().or(state.peer_stopped.as_ref()) {
        return Some(LinkError::Reset(reason.clone()));
    }
    state.link_closed.then_some(LinkError::Closed)
}

/// A head whose JSON is over [`FRAME_MAX`] cannot be framed: the peer would refuse it.
pub(crate) fn head_too_large<H: Serialize>(head: &H) -> bool {
    !serde_json::to_vec(head).is_ok_and(|json| json.len() <= FRAME_MAX)
}

fn bounded_reason(reason: &str) -> String {
    let mut end = reason.len().min(REASON_MAX);
    while !reason.is_char_boundary(end) {
        end -= 1;
    }
    reason.get(..end).unwrap_or_default().to_owned()
}

/// The most bytes `frame` takes in a message (a head counts as the largest it can be).
fn wire_len(frame: &Frame) -> usize {
    FRAME_HEADER
        + match frame {
            Frame::Data { bytes, .. } => bytes.len(),
            Frame::Rst { reason, .. } => reason.len(),
            Frame::Window { .. } => 4,
            Frame::Hello(_) | Frame::Req { .. } | Frame::Res { .. } => FRAME_MAX,
            Frame::End { .. } | Frame::Ping | Frame::Pong => 0,
        }
}

/// The task's record of a stream.
struct Entry {
    cell: Arc<Cell>,
    /// Data bytes the peer may still send: credit granted and not yet used.
    recv_credit: u32,
}

impl Entry {
    fn new(cell: Arc<Cell>) -> Self {
        Self {
            cell,
            recv_credit: INITIAL_WINDOW,
        }
    }
}

/// What the transport did.
enum Io {
    Written(Result<(), String>),
    Read(Option<Result<Vec<u8>, String>>),
}

/// The task's state.
struct Mux {
    role: Role,
    link: Arc<Link>,
    streams: BTreeMap<u32, Entry>,
    next_id: u32,
    last_peer_id: u32,
    /// Resets for requests that never became streams.
    resets: VecDeque<Frame>,
    ping_due: bool,
    pong_due: bool,
    /// Where the next message's round robin starts.
    round_from: u32,
    accept: mpsc::Sender<(ReqHead, LinkStream)>,
}

impl Mux {
    // Generic over the transport alone (its error is a projection, `'static` with it): `spawn`'s
    // `E` carries no `'static` bound, and the task never holds an error across an `await`.
    async fn run<T>(mut self, mut io: T, mut commands: mpsc::Receiver<Command>)
    where
        T: Sink<Vec<u8>> + Stream<Item = Result<Vec<u8>, SinkError<T>>> + Unpin,
        SinkError<T>: fmt::Display,
    {
        let link = self.link.clone();
        let mut packer = Packer::new();
        let mut unpacker = Unpacker::new();
        let mut outbox: Option<Vec<u8>> = None;
        let mut writing = false;
        let mut handles_gone = false;
        let mut last_heard = Instant::now();
        let mut ping = time::interval_at(last_heard + PING_EVERY, PING_EVERY);
        ping.set_missed_tick_behavior(MissedTickBehavior::Delay);

        let reason = loop {
            if !writing {
                if let Some(frames) = self.next_message() {
                    outbox = Some(packer.pack(&frames));
                    writing = true;
                }
            }
            self.reap();
            #[cfg(test)]
            link.table_len
                .store(self.streams.len(), std::sync::atomic::Ordering::SeqCst);
            if handles_gone && self.accept.is_closed() && self.streams.is_empty() && !writing {
                break CloseReason::Local;
            }
            let can_read = self.resets.len() < MAX_PENDING_RESETS;
            tokio::select! {
                biased;
                () = link.close.notified() => break CloseReason::Local,
                event = poll_fn(|cx| poll_io(&mut io, &mut outbox, writing, can_read, cx)) => match event {
                    Io::Written(Ok(())) => writing = false,
                    Io::Written(Err(error)) | Io::Read(Some(Err(error))) => break CloseReason::Transport(error),
                    Io::Read(None) => break CloseReason::Transport("the transport ended".into()),
                    Io::Read(Some(Ok(message))) => {
                        last_heard = Instant::now();
                        // An `Unpacker` is unusable after an error, so the link ends with it.
                        match unpacker.unpack(&message) {
                            Ok(frames) => frames.into_iter().for_each(|frame| self.receive(frame)),
                            Err(error) => break CloseReason::Protocol(error),
                        }
                    }
                },
                command = commands.recv(), if !handles_gone => match command {
                    Some(Command::Open { head, reply }) => self.open(head, reply),
                    None => handles_gone = true,
                },
                // Only wakes the loop, which then checks whether everything is gone.
                () = self.accept.closed(), if !self.accept.is_closed() => {}
                () = link.writer.notified(), if !writing => {}
                _ = ping.tick() => self.ping_due = true,
                () = time::sleep_until(last_heard + SILENCE) => break CloseReason::Silent,
            }
        };

        // Refuse further opens and let the peer see the end before streams hear of it.
        drop(commands);
        drop(io);
        for entry in self.streams.values() {
            entry.cell.lock().link_closed = true;
            entry.cell.wake.notify_one();
        }
        self.link.closed.send_replace(Some(reason));
    }

    fn open(&mut self, head: ReqHead, reply: oneshot::Sender<Result<LinkStream, LinkError>>) {
        let id = self.next_id;
        let Some(next) = id.checked_add(2) else {
            let _ = reply.send(Err(LinkError::Reset("stream ids exhausted".into())));
            return;
        };
        self.next_id = next;
        let cell = Arc::new(Cell::new(id, true));
        cell.lock().out.push_back(Frame::Req { stream: id, head });
        self.streams.insert(id, Entry::new(cell.clone()));
        // If `open` was abandoned, the stream drops here and is reset like any other.
        let _ = reply.send(Ok(LinkStream {
            cell,
            link: self.link.clone(),
        }));
    }

    fn receive(&mut self, frame: Frame) {
        match frame {
            Frame::Ping => self.pong_due = true,
            Frame::Pong | Frame::Hello(_) => {}
            Frame::Req { stream, head } => self.accept_stream(stream, head),
            Frame::Data { stream, bytes } => self.data(stream, bytes),
            // The peer sends nothing of its own half after its `End`; it may still grant credit
            // for ours (`Window`) or abandon the stream (`Rst`).
            Frame::Res { stream, head } => self.update(stream, |cell, state| {
                if cell.opened_here
                    && !state.remote_end
                    && matches!(state.response, Response::Waiting)
                {
                    state.response = Response::Ready(head);
                }
            }),
            Frame::End { stream } => self.update(stream, |_, state| state.remote_end = true),
            // A stream both sides have finished is over; a late `Rst` changes nothing. After the
            // peer's `End`, an `Rst` only stops our sending: what the peer sent is complete and
            // stays readable. Before it, the whole stream is void.
            Frame::Rst { stream, reason } => self.update(stream, |_, state| {
                if state.finished() {
                    return;
                }
                state.out.clear();
                state.out_bytes = 0;
                if state.remote_end {
                    state.rst_out = None;
                    state.peer_stopped = Some(reason);
                } else {
                    state.inbound.clear();
                    state.reset = Some(reason);
                }
            }),
            Frame::Window { stream, credit } => self.update(stream, |_, state| {
                match state.send_credit.checked_add(credit) {
                    Some(total) => state.send_credit = total,
                    None => state.reset_with("flow-control window overflow".into()),
                }
            }),
        }
    }

    /// Applies `change` to a known stream that is not reset, and wakes it.
    fn update(&self, id: u32, change: impl FnOnce(&Cell, &mut State)) {
        let Some(entry) = self.streams.get(&id) else {
            return;
        };
        let mut state = entry.cell.lock();
        if state.reset.is_some() {
            return;
        }
        change(&entry.cell, &mut state);
        drop(state);
        entry.cell.wake.notify_one();
    }

    fn data(&mut self, id: u32, bytes: Bytes) {
        let Some(entry) = self.streams.get_mut(&id) else {
            return;
        };
        let mut state = entry.cell.lock();
        if state.reset.is_some() || state.remote_end {
            return;
        }
        // `decode` keeps a payload within `FRAME_MAX`; anything larger is past any credit anyway.
        let len = u32::try_from(bytes.len()).unwrap_or(u32::MAX);
        if len > entry.recv_credit {
            state.reset_with("flow-control window exceeded".into());
        } else {
            entry.recv_credit -= len;
            if len == 0 || state.dropped {
                return;
            }
            state.inbound.push_back(bytes);
        }
        drop(state);
        entry.cell.wake.notify_one();
    }

    fn accept_stream(&mut self, id: u32, head: ReqHead) {
        if self.role == Role::Client || id.is_multiple_of(2) || id <= self.last_peer_id {
            self.refuse(id, "invalid stream id");
            return;
        }
        self.last_peer_id = id;
        if self
            .streams
            .values()
            .filter(|entry| !entry.cell.opened_here)
            .count()
            >= MAX_PEER_STREAMS
        {
            self.refuse(id, "too many streams");
            return;
        }
        let cell = Arc::new(Cell::new(id, false));
        let stream = LinkStream {
            cell: cell.clone(),
            link: self.link.clone(),
        };
        match self.accept.try_send((head, stream)) {
            Ok(()) => {
                self.streams.insert(id, Entry::new(cell));
            }
            Err(TrySendError::Full(_)) => {
                self.refuse(id, "too many streams waiting to be accepted")
            }
            Err(TrySendError::Closed(_)) => self.refuse(id, "not accepting streams"),
        }
    }

    fn refuse(&mut self, id: u32, reason: &str) {
        if self.resets.len() < MAX_PENDING_RESETS {
            self.resets.push_back(Frame::Rst {
                stream: id,
                reason: reason.into(),
            });
        }
    }

    /// The frames of the next message: control frames, then one frame from each stream that has
    /// one ready, in round-robin order. `None` when there is nothing to send.
    fn next_message(&mut self) -> Option<Vec<Frame>> {
        let mut frames = Vec::new();
        if mem::take(&mut self.pong_due) {
            frames.push(Frame::Pong);
        }
        if mem::take(&mut self.ping_due) {
            frames.push(Frame::Ping);
        }
        frames.extend(self.resets.drain(..));
        for (&id, entry) in &mut self.streams {
            let mut state = entry.cell.lock();
            if state.dropped && !state.finished() && failure(&state).is_none() {
                if !state.local_end {
                    // Dropped mid-send: the stream is abandoned.
                    state.reset_with("stream dropped".into());
                } else if !state.remote_end {
                    // Dropped after `end`: what was sent still goes out, and once the `End` is
                    // written an `Rst` tells the peer nobody reads its half any more.
                    state.inbound.clear();
                    if state.out.is_empty() && !state.stop_sent {
                        state.rst_out = Some("stream dropped".into());
                        state.stop_sent = true;
                    }
                }
            }
            let owed = mem::take(&mut state.window_owed);
            if owed > 0 && state.reset.is_none() && !state.remote_end {
                entry.recv_credit = entry.recv_credit.saturating_add(owed);
                frames.push(Frame::Window {
                    stream: id,
                    credit: owed,
                });
            }
        }

        let mut size: usize = frames.iter().map(wire_len).sum();
        let mut stopped_at = None;
        let round = self
            .streams
            .range(self.round_from..)
            .chain(self.streams.range(..self.round_from));
        for (&id, entry) in round {
            if size + FRAME_HEADER + FRAME_MAX > MESSAGE_MAX {
                stopped_at = Some(id);
                break;
            }
            let mut state = entry.cell.lock();
            let frame = match state.rst_out.take() {
                Some(reason) => Frame::Rst { stream: id, reason },
                None => match state.out.pop_front() {
                    Some(frame) => frame,
                    None => continue,
                },
            };
            if let Frame::Data { bytes, .. } = &frame {
                state.out_bytes = state.out_bytes.saturating_sub(bytes.len());
                drop(state);
                entry.cell.wake.notify_one();
            }
            size += wire_len(&frame);
            frames.push(frame);
        }
        if let Some(id) = stopped_at {
            self.round_from = id;
        }
        (!frames.is_empty()).then_some(frames)
    }

    /// Forgets streams the application dropped once nothing more is owed on them.
    fn reap(&mut self) {
        self.streams.retain(|_, entry| {
            let state = entry.cell.lock();
            !(state.dropped && state.finished())
        });
    }
}

/// The error type of the transport `T`.
type SinkError<T> = <T as Sink<Vec<u8>>>::Error;

/// Polls the transport: finishes writing `outbox` (if `writing`), else reads (if `can_read`).
fn poll_io<T>(
    io: &mut T,
    outbox: &mut Option<Vec<u8>>,
    writing: bool,
    can_read: bool,
    cx: &mut Context<'_>,
) -> Poll<Io>
where
    T: Sink<Vec<u8>> + Stream<Item = Result<Vec<u8>, SinkError<T>>> + Unpin,
    SinkError<T>: fmt::Display,
{
    if writing {
        if let Poll::Ready(done) = poll_write(io, outbox, cx) {
            return Poll::Ready(Io::Written(done.map_err(|error| error.to_string())));
        }
    }
    if can_read {
        if let Poll::Ready(item) = Pin::new(&mut *io).poll_next(cx) {
            return Poll::Ready(Io::Read(
                item.map(|read| read.map_err(|error| error.to_string())),
            ));
        }
    }
    Poll::Pending
}

fn poll_write<T: Sink<Vec<u8>> + Unpin>(
    io: &mut T,
    outbox: &mut Option<Vec<u8>>,
    cx: &mut Context<'_>,
) -> Poll<Result<(), T::Error>> {
    if outbox.is_some() {
        ready!(Pin::new(&mut *io).poll_ready(cx))?;
        if let Some(message) = outbox.take() {
            Pin::new(&mut *io).start_send(message)?;
        }
    }
    Pin::new(io).poll_flush(cx)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::relay::link::frame::{
        Frame, Packer, ReqHead, ResHead, Unpacker, FRAME_MAX, INITIAL_WINDOW,
    };
    use bytes::Bytes;
    use futures_util::{Sink, Stream};
    use std::collections::VecDeque;
    use std::pin::Pin;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::task::{Context, Poll};
    use std::time::Duration;
    use tokio::sync::mpsc;
    use tokio::time::{sleep, timeout, Instant};

    /// Messages each direction of an in-memory transport holds before its writer waits.
    const PIPE_DEPTH: usize = 8;

    type BoxSink = Pin<Box<dyn Sink<Vec<u8>, Error = String> + Send>>;

    /// One end of an in-memory message transport: a bounded channel each way.
    struct Pipe {
        sink: BoxSink,
        rx: mpsc::Receiver<Vec<u8>>,
    }

    fn sink_of(tx: mpsc::Sender<Vec<u8>>) -> BoxSink {
        Box::pin(futures_util::sink::unfold(
            tx,
            |tx, message: Vec<u8>| async move {
                tx.send(message)
                    .await
                    .map_err(|_| "peer gone".to_string())?;
                Ok::<_, String>(tx)
            },
        ))
    }

    impl Sink<Vec<u8>> for Pipe {
        type Error = String;
        fn poll_ready(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), String>> {
            self.sink.as_mut().poll_ready(cx)
        }
        fn start_send(mut self: Pin<&mut Self>, item: Vec<u8>) -> Result<(), String> {
            self.sink.as_mut().start_send(item)
        }
        fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), String>> {
            self.sink.as_mut().poll_flush(cx)
        }
        fn poll_close(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Result<(), String>> {
            self.sink.as_mut().poll_close(cx)
        }
    }

    impl Stream for Pipe {
        type Item = Result<Vec<u8>, String>;
        fn poll_next(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<Option<Self::Item>> {
            self.rx.poll_recv(cx).map(|message| message.map(Ok))
        }
    }

    /// A client mux and a server mux joined by an in-memory transport.
    fn linked() -> ((MuxHandle, Incoming), (MuxHandle, Incoming)) {
        let (a_tx, a_rx) = mpsc::channel(PIPE_DEPTH);
        let (b_tx, b_rx) = mpsc::channel(PIPE_DEPTH);
        let client = spawn(
            Pipe {
                sink: sink_of(a_tx),
                rx: b_rx,
            },
            Role::Client,
        );
        let server = spawn(
            Pipe {
                sink: sink_of(b_tx),
                rx: a_rx,
            },
            Role::Server,
        );
        (client, server)
    }

    /// A hand-driven peer speaking raw frames, to check exactly what the mux puts on the wire.
    struct Raw {
        tx: mpsc::Sender<Vec<u8>>,
        rx: mpsc::Receiver<Vec<u8>>,
        packer: Packer,
        unpacker: Unpacker,
        queue: VecDeque<Frame>,
    }

    fn with_raw(role: Role) -> (MuxHandle, Incoming, Raw) {
        let (to_mux, from_raw) = mpsc::channel(PIPE_DEPTH);
        let (to_raw, from_mux) = mpsc::channel(PIPE_DEPTH);
        let (handle, incoming) = spawn(
            Pipe {
                sink: sink_of(to_raw),
                rx: from_raw,
            },
            role,
        );
        let raw = Raw {
            tx: to_mux,
            rx: from_mux,
            packer: Packer::new(),
            unpacker: Unpacker::new(),
            queue: VecDeque::new(),
        };
        (handle, incoming, raw)
    }

    impl Raw {
        async fn send(&mut self, frames: &[Frame]) {
            let message = self.packer.pack(frames);
            self.tx.send(message).await.expect("the mux is reading");
        }

        /// The next frame, pings included; `None` once the mux has dropped the transport.
        async fn any_frame(&mut self) -> Option<Frame> {
            loop {
                if let Some(frame) = self.queue.pop_front() {
                    return Some(frame);
                }
                let message = self.rx.recv().await?;
                self.queue.extend(
                    self.unpacker
                        .unpack(&message)
                        .expect("the mux sends valid messages"),
                );
            }
        }

        /// The next frame other than a ping.
        async fn frame(&mut self) -> Option<Frame> {
            loop {
                match self.any_frame().await? {
                    Frame::Ping => {}
                    frame => return Some(frame),
                }
            }
        }

        /// Every frame other than a ping until the mux has been quiet for a second.
        async fn drain(&mut self) -> Vec<Frame> {
            let mut frames = Vec::new();
            while let Ok(Some(frame)) = timeout(Duration::from_secs(1), self.frame()).await {
                frames.push(frame);
            }
            frames
        }
    }

    fn req(path: &str) -> ReqHead {
        ReqHead {
            method: "GET".into(),
            path: path.into(),
            headers: vec![],
            ws: false,
        }
    }

    fn ok() -> ResHead {
        ResHead {
            status: 200,
            headers: vec![],
        }
    }

    fn data_bytes(frames: &[Frame], id: u32) -> usize {
        frames
            .iter()
            .map(|frame| match frame {
                Frame::Data { stream, bytes } if *stream == id => bytes.len(),
                _ => 0,
            })
            .sum()
    }

    async fn read_all(stream: &mut LinkStream) -> Vec<u8> {
        let mut out = Vec::new();
        while let Some(chunk) = stream.recv().await {
            out.extend_from_slice(&chunk.expect("the stream ends cleanly"));
        }
        out
    }

    #[tokio::test(start_paused = true)]
    async fn a_request_and_its_response_cross_the_link() {
        let ((client, _client_incoming), (_server, mut incoming)) = linked();
        // Larger than the window, so the body only crosses if credit comes back.
        let body: Vec<u8> = (0..1_000_000u32).map(|i| (i % 251) as u8).collect();
        let server = tokio::spawn(async move {
            let (head, mut stream) = incoming.accept().await.expect("a stream");
            let got = read_all(&mut stream).await;
            let res = ResHead {
                status: 201,
                headers: vec![("x-echo".into(), "1".into())],
            };
            stream.respond(res).await.expect("respond");
            stream.send(Bytes::from(got.clone())).await.expect("send");
            stream.end();
            (head, got)
        });

        let mut stream = client.open(req("/upload")).await.expect("open");
        stream.send(Bytes::from(body.clone())).await.expect("send");
        stream.end();
        let head = stream.response().await.expect("response");
        assert_eq!(
            head,
            ResHead {
                status: 201,
                headers: vec![("x-echo".into(), "1".into())]
            }
        );
        let echoed = read_all(&mut stream).await;

        let (seen, got) = server.await.expect("server task");
        assert_eq!(seen, req("/upload"));
        assert_eq!(got, body);
        assert_eq!(echoed, body);
    }

    #[tokio::test(start_paused = true)]
    async fn two_streams_interleave() {
        let (client, _incoming, mut raw) = with_raw(Role::Client);
        let mut a = client.open(req("/a")).await.expect("open a");
        let mut b = client.open(req("/b")).await.expect("open b");
        let chunks = 8;
        // Each task hands its stream back: dropping it before `end` would reset it and discard
        // whatever is still queued.
        let send_a = tokio::spawn(async move {
            a.send(Bytes::from(vec![b'a'; chunks * FRAME_MAX]))
                .await
                .map(|()| a)
        });
        let send_b = tokio::spawn(async move {
            b.send(Bytes::from(vec![b'b'; chunks * FRAME_MAX]))
                .await
                .map(|()| b)
        });

        let frames = raw.drain().await;
        assert_eq!(
            frames[0],
            Frame::Req {
                stream: 1,
                head: req("/a")
            }
        );
        assert_eq!(
            frames[1],
            Frame::Req {
                stream: 3,
                head: req("/b")
            }
        );
        let order: Vec<u32> = frames
            .iter()
            .filter_map(|frame| match frame {
                Frame::Data { stream, bytes } => {
                    assert_eq!(bytes.len(), FRAME_MAX);
                    assert!(bytes
                        .iter()
                        .all(|&b| b == if *stream == 1 { b'a' } else { b'b' }));
                    Some(*stream)
                }
                _ => None,
            })
            .collect();
        assert_eq!(order.iter().filter(|&&s| s == 1).count(), chunks);
        assert_eq!(order.iter().filter(|&&s| s == 3).count(), chunks);

        // While both streams still have data, neither gets more than its queue's worth in a row.
        let both_until = order
            .iter()
            .rposition(|&s| s == 1)
            .min(order.iter().rposition(|&s| s == 3))
            .unwrap_or(0);
        let mut longest = 0;
        let mut run = 0;
        for (i, stream) in order[..=both_until].iter().enumerate() {
            run = if i > 0 && order[i - 1] == *stream {
                run + 1
            } else {
                1
            };
            longest = longest.max(run);
        }
        assert!(longest <= OUT_QUEUE_MAX / FRAME_MAX, "order {order:?}");
        assert!(send_a.await.expect("task a").is_ok());
        assert!(send_b.await.expect("task b").is_ok());
    }

    #[tokio::test(start_paused = true)]
    async fn a_one_byte_stream_is_not_delayed_by_an_8_mib_stream() {
        let ((client, _client_incoming), (_server, mut incoming)) = linked();
        let mut a = client.open(req("/big")).await.expect("open a");
        let (_, mut server_a) = incoming.accept().await.expect("accept a");
        let mut b = client.open(req("/small")).await.expect("open b");
        let (_, mut server_b) = incoming.accept().await.expect("accept b");

        let read = Arc::new(AtomicUsize::new(0));
        let counter = read.clone();
        tokio::spawn(async move {
            while let Some(Ok(chunk)) = server_a.recv().await {
                counter.fetch_add(chunk.len(), Ordering::SeqCst);
                sleep(Duration::from_millis(10)).await;
            }
        });
        tokio::spawn(async move { a.send(Bytes::from(vec![0u8; 8 << 20])).await });
        while read.load(Ordering::SeqCst) == 0 {
            sleep(Duration::from_millis(1)).await;
        }

        b.send(Bytes::from_static(b"!")).await.expect("send b");
        let got = server_b.recv().await.expect("a chunk").expect("no error");
        assert_eq!(&got[..], b"!");
        let delivered = read.load(Ordering::SeqCst);
        assert!(
            delivered < 512 * 1024,
            "stream A delivered {delivered} bytes first"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_sender_stops_at_the_window_and_resumes_on_credit() {
        let (_server, mut incoming, mut raw) = with_raw(Role::Server);
        raw.send(&[Frame::Req {
            stream: 1,
            head: req("/download"),
        }])
        .await;
        let (_, mut stream) = incoming.accept().await.expect("accept");
        let _sender = tokio::spawn(async move {
            stream.respond(ok()).await.expect("respond");
            stream.send(Bytes::from(vec![7u8; 1 << 20])).await
        });

        let first = raw.drain().await;
        assert_eq!(
            first[0],
            Frame::Res {
                stream: 1,
                head: ok()
            }
        );
        assert_eq!(data_bytes(&first, 1), INITIAL_WINDOW as usize);

        raw.send(&[Frame::Window {
            stream: 1,
            credit: 5000,
        }])
        .await;
        assert_eq!(data_bytes(&raw.drain().await, 1), 5000);
    }

    #[tokio::test(start_paused = true)]
    async fn credit_still_arrives_after_the_peer_has_ended_its_half() {
        let (_server, mut incoming, mut raw) = with_raw(Role::Server);
        raw.send(&[
            Frame::Req {
                stream: 1,
                head: req("/upload"),
            },
            Frame::End { stream: 1 },
        ])
        .await;
        let (_, mut stream) = incoming.accept().await.expect("accept");
        assert_eq!(stream.recv().await, None);
        // The stream is handed back so it is not reset while data is still queued.
        let _sender = tokio::spawn(async move {
            stream.respond(ok()).await.expect("respond");
            stream
                .send(Bytes::from(vec![7u8; 1 << 20]))
                .await
                .map(|()| stream)
        });
        assert_eq!(data_bytes(&raw.drain().await, 1), INITIAL_WINDOW as usize);

        raw.send(&[Frame::Window {
            stream: 1,
            credit: 5000,
        }])
        .await;
        assert_eq!(data_bytes(&raw.drain().await, 1), 5000);
    }

    #[tokio::test(start_paused = true)]
    async fn a_reader_returns_credit_once_it_has_consumed_half_the_window() {
        let (_server, mut incoming, mut raw) = with_raw(Role::Server);
        raw.send(&[Frame::Req {
            stream: 1,
            head: req("/upload"),
        }])
        .await;
        let (_, mut stream) = incoming.accept().await.expect("accept");
        let chunks = INITIAL_WINDOW as usize / FRAME_MAX;
        for _ in 0..chunks {
            raw.send(&[Frame::Data {
                stream: 1,
                bytes: Bytes::from(vec![1u8; FRAME_MAX]),
            }])
            .await;
        }

        for _ in 0..chunks / 2 - 1 {
            assert_eq!(
                stream.recv().await.expect("chunk").expect("no error").len(),
                FRAME_MAX
            );
        }
        assert_eq!(raw.drain().await, vec![]);
        assert_eq!(
            stream.recv().await.expect("chunk").expect("no error").len(),
            FRAME_MAX
        );
        assert_eq!(
            raw.drain().await,
            vec![Frame::Window {
                stream: 1,
                credit: INITIAL_WINDOW / 2
            }]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_peer_that_overruns_its_window_is_reset() {
        let (_server, mut incoming, mut raw) = with_raw(Role::Server);
        raw.send(&[Frame::Req {
            stream: 1,
            head: req("/upload"),
        }])
        .await;
        let (_, mut stream) = incoming.accept().await.expect("accept");
        for _ in 0..INITIAL_WINDOW as usize / FRAME_MAX {
            raw.send(&[Frame::Data {
                stream: 1,
                bytes: Bytes::from(vec![1u8; FRAME_MAX]),
            }])
            .await;
        }
        raw.send(&[Frame::Data {
            stream: 1,
            bytes: Bytes::from_static(b"x"),
        }])
        .await;

        assert!(matches!(
            raw.frame().await,
            Some(Frame::Rst { stream: 1, .. })
        ));
        assert!(matches!(
            stream.recv().await,
            Some(Err(LinkError::Reset(_)))
        ));
        // Only the stream is reset: the link still carries new ones.
        raw.send(&[Frame::Req {
            stream: 3,
            head: req("/next"),
        }])
        .await;
        assert_eq!(incoming.accept().await.expect("accept").0, req("/next"));
    }

    #[tokio::test(start_paused = true)]
    async fn closing_the_link_ends_every_open_stream_with_closed() {
        let ((client, _client_incoming), (server, mut incoming)) = linked();
        let mut a = client.open(req("/a")).await.expect("open a");
        let mut b = client.open(req("/b")).await.expect("open b");
        let (_, mut server_a) = incoming.accept().await.expect("accept a");
        let (_, mut server_b) = incoming.accept().await.expect("accept b");

        client.close();
        assert_eq!(client.closed().await, CloseReason::Local);
        for stream in [&mut a, &mut b] {
            assert_eq!(stream.recv().await, Some(Err(LinkError::Closed)));
            assert_eq!(
                stream.send(Bytes::from_static(b"x")).await,
                Err(LinkError::Closed)
            );
        }
        assert_eq!(client.open(req("/c")).await.err(), Some(LinkError::Closed));

        assert!(matches!(server.closed().await, CloseReason::Transport(_)));
        for stream in [&mut server_a, &mut server_b] {
            assert_eq!(stream.recv().await, Some(Err(LinkError::Closed)));
        }
    }

    #[tokio::test(start_paused = true)]
    async fn a_silent_peer_closes_the_link_after_12_seconds() {
        let start = Instant::now();
        let (handle, _incoming, _raw) = with_raw(Role::Client);
        assert_eq!(handle.closed().await, CloseReason::Silent);
        assert_eq!(start.elapsed(), Duration::from_secs(12));
    }

    #[tokio::test(start_paused = true)]
    async fn any_message_from_the_peer_restarts_the_silence_timer() {
        let start = Instant::now();
        let (handle, _incoming, mut raw) = with_raw(Role::Client);
        sleep(Duration::from_secs(10)).await;
        raw.send(&[Frame::Pong]).await;
        assert_eq!(handle.closed().await, CloseReason::Silent);
        assert_eq!(start.elapsed(), Duration::from_secs(22));
    }

    #[tokio::test(start_paused = true)]
    async fn the_mux_answers_a_ping_and_pings_every_5_seconds() {
        let start = Instant::now();
        let (_handle, _incoming, mut raw) = with_raw(Role::Client);
        raw.send(&[Frame::Ping]).await;
        assert_eq!(raw.any_frame().await, Some(Frame::Pong));
        assert_eq!(raw.any_frame().await, Some(Frame::Ping));
        assert_eq!(start.elapsed(), Duration::from_secs(5));
        assert_eq!(raw.any_frame().await, Some(Frame::Ping));
        assert_eq!(start.elapsed(), Duration::from_secs(10));
    }

    #[tokio::test(start_paused = true)]
    async fn dropping_a_stream_resets_it_on_the_peer() {
        let ((client, _client_incoming), (_server, mut incoming)) = linked();
        let stream = client.open(req("/a")).await.expect("open");
        let (_, mut server_stream) = incoming.accept().await.expect("accept");
        drop(stream);
        assert!(matches!(
            server_stream.recv().await,
            Some(Err(LinkError::Reset(_)))
        ));
    }

    fn body_of(len: usize) -> Vec<u8> {
        (0..len).map(|i| (i % 251) as u8).collect()
    }

    #[tokio::test(start_paused = true)]
    async fn an_upload_waiting_for_credit_still_takes_the_response() {
        let (client, _incoming, mut raw) = with_raw(Role::Client);
        let mut stream = client.open(req("/upload")).await.expect("open");
        let upload = Bytes::from(body_of(2 * INITIAL_WINDOW as usize));
        let uploader = tokio::spawn(async move {
            let upload = stream.send_or_response(upload).await;
            (stream, upload)
        });

        // The peer reads no request data: the upload spends the window and waits for credit.
        let first = raw.drain().await;
        assert_eq!(
            first[0],
            Frame::Req {
                stream: 1,
                head: req("/upload")
            }
        );
        assert_eq!(data_bytes(&first, 1), INITIAL_WINDOW as usize);
        assert!(!uploader.is_finished());

        let body = body_of(1000);
        raw.send(&[
            Frame::Res {
                stream: 1,
                head: ok(),
            },
            Frame::Data {
                stream: 1,
                bytes: Bytes::from(body.clone()),
            },
            Frame::End { stream: 1 },
        ])
        .await;
        let (mut stream, upload) = timeout(Duration::from_secs(5), uploader)
            .await
            .expect("the response wakes the upload")
            .expect("the uploader finishes");
        assert_eq!(upload, Ok(Upload::Answered(ok())));
        assert_eq!(read_all(&mut stream).await, body);
        // Nothing more of the request, and no `End` or `Rst`, while the response was read.
        assert_eq!(raw.drain().await, vec![]);
        drop(stream);
        assert!(matches!(
            raw.drain().await.as_slice(),
            [Frame::Rst { stream: 1, .. }]
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn a_stream_dropped_after_end_still_delivers_its_body() {
        let ((client, _client_incoming), (_server, mut incoming)) = linked();
        let mut stream = client.open(req("/a")).await.expect("open");
        let (_, mut server_stream) = incoming.accept().await.expect("accept");
        let body = body_of(100 * 1024);
        server_stream.respond(ok()).await.expect("respond");
        server_stream
            .send(Bytes::from(body.clone()))
            .await
            .expect("send");
        server_stream.end();
        drop(server_stream);

        assert_eq!(stream.response().await, Ok(ok()));
        assert_eq!(read_all(&mut stream).await, body);
        // The server's `Rst` follows its `End`: it is no longer reading.
        time::sleep(Duration::from_secs(1)).await;
        assert!(matches!(
            stream.send(Bytes::from_static(b"x")).await,
            Err(LinkError::Reset(_))
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn a_stream_dropped_after_end_delivers_a_body_larger_than_the_window() {
        let ((client, _client_incoming), (_server, mut incoming)) = linked();
        let mut stream = client.open(req("/big")).await.expect("open");
        let (_, mut server_stream) = incoming.accept().await.expect("accept");
        let body = body_of(2 * INITIAL_WINDOW as usize);
        let sent = body.clone();
        let sender = tokio::spawn(async move {
            server_stream.respond(ok()).await.expect("respond");
            server_stream.send(Bytes::from(sent)).await.expect("send");
            server_stream.end();
        });

        assert_eq!(stream.response().await, Ok(ok()));
        assert_eq!(read_all(&mut stream).await, body);
        sender.await.expect("the sender finishes");
    }

    #[tokio::test(start_paused = true)]
    async fn a_stream_dropped_after_end_fails_a_peer_that_is_still_uploading() {
        let ((client, _client_incoming), (server, mut incoming)) = linked();
        let body = body_of(INITIAL_WINDOW as usize / 2);
        let sent = body.clone();
        time::timeout(Duration::from_secs(60), async move {
            let mut stream = client.open(req("/up")).await.expect("open");
            // The server never reads, so this blocks once the client's credit is used.
            let uploader = tokio::spawn(async move {
                let result = stream
                    .send(Bytes::from(body_of(2 * INITIAL_WINDOW as usize)))
                    .await;
                (stream, result)
            });
            let (_, mut server_stream) = incoming.accept().await.expect("accept");
            server_stream.respond(ok()).await.expect("respond");
            server_stream.send(Bytes::from(sent)).await.expect("send");
            server_stream.end();
            drop(server_stream);

            let (mut stream, result) = uploader.await.expect("the uploader finishes");
            assert!(matches!(result, Err(LinkError::Reset(_))), "{result:?}");
            assert_eq!(stream.response().await, Ok(ok()));
            assert_eq!(read_all(&mut stream).await, body);
            assert_eq!(stream.recv().await, None);
            drop(stream);
            time::sleep(Duration::from_secs(1)).await;
            assert_eq!(client.table_len(), 0);
            assert_eq!(server.table_len(), 0);
        })
        .await
        .expect("nothing stalls");
    }

    #[tokio::test(start_paused = true)]
    async fn many_finished_streams_leave_the_table_empty() {
        let ((client, _client_incoming), (server, mut incoming)) = linked();
        for i in 0..200 {
            let mut stream = client.open(req("/n")).await.expect("open");
            let (_, mut server_stream) = incoming.accept().await.expect("accept");
            server_stream.respond(ok()).await.expect("respond");
            server_stream
                .send(Bytes::from_static(b"body"))
                .await
                .expect("send");
            server_stream.end();
            let server_stream = if i % 2 == 0 {
                drop(server_stream);
                None
            } else {
                Some(server_stream)
            };
            assert_eq!(stream.response().await, Ok(ok()));
            assert_eq!(read_all(&mut stream).await, b"body");
            stream.end();
            drop(stream);
            if let Some(mut server_stream) = server_stream {
                assert_eq!(server_stream.recv().await, None);
            }
        }
        time::sleep(Duration::from_secs(1)).await;
        assert_eq!(client.table_len(), 0);
        assert_eq!(server.table_len(), 0);
    }

    #[tokio::test(start_paused = true)]
    async fn an_explicit_reset_carries_its_reason() {
        let ((client, _client_incoming), (_server, mut incoming)) = linked();
        let mut stream = client.open(req("/a")).await.expect("open");
        let (_, mut server_stream) = incoming.accept().await.expect("accept");
        stream.reset("cancelled");
        assert_eq!(
            server_stream.recv().await,
            Some(Err(LinkError::Reset("cancelled".into())))
        );
        assert_eq!(
            stream.send(Bytes::from_static(b"x")).await,
            Err(LinkError::Reset("cancelled".into()))
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_stream_that_finished_cleanly_is_dropped_without_a_reset() {
        let (_server, mut incoming, mut raw) = with_raw(Role::Server);
        raw.send(&[
            Frame::Req {
                stream: 1,
                head: req("/a"),
            },
            Frame::End { stream: 1 },
        ])
        .await;
        let (_, mut stream) = incoming.accept().await.expect("accept");
        assert_eq!(stream.recv().await, None);
        stream.respond(ok()).await.expect("respond");
        stream.end();
        drop(stream);
        assert_eq!(
            raw.drain().await,
            vec![
                Frame::Res {
                    stream: 1,
                    head: ok()
                },
                Frame::End { stream: 1 }
            ]
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_frame_for_an_unknown_stream_is_ignored() {
        let (server, mut incoming, mut raw) = with_raw(Role::Server);
        raw.send(&[
            Frame::Data {
                stream: 9,
                bytes: Bytes::from_static(b"x"),
            },
            Frame::End { stream: 9 },
            Frame::Window {
                stream: 9,
                credit: 10,
            },
            Frame::Res {
                stream: 9,
                head: ok(),
            },
            Frame::Rst {
                stream: 9,
                reason: "x".into(),
            },
        ])
        .await;
        raw.send(&[Frame::Req {
            stream: 1,
            head: req("/a"),
        }])
        .await;
        let (head, mut stream) = incoming.accept().await.expect("accept");
        assert_eq!(head, req("/a"));
        stream.respond(ok()).await.expect("respond");
        assert_eq!(
            raw.frame().await,
            Some(Frame::Res {
                stream: 1,
                head: ok()
            })
        );
        assert!(timeout(Duration::from_secs(1), server.closed())
            .await
            .is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn an_invalid_request_id_is_reset_without_closing_the_link() {
        let (_server, mut incoming, mut raw) = with_raw(Role::Server);
        raw.send(&[Frame::Req {
            stream: 2,
            head: req("/even"),
        }])
        .await;
        assert!(matches!(
            raw.frame().await,
            Some(Frame::Rst { stream: 2, .. })
        ));

        raw.send(&[Frame::Req {
            stream: 3,
            head: req("/three"),
        }])
        .await;
        let (head, mut three) = incoming.accept().await.expect("accept");
        assert_eq!(head, req("/three"));

        // Reusing an id that is open, or one below it, is refused; stream 3 itself is untouched.
        raw.send(&[Frame::Req {
            stream: 3,
            head: req("/again"),
        }])
        .await;
        assert!(matches!(
            raw.frame().await,
            Some(Frame::Rst { stream: 3, .. })
        ));
        raw.send(&[Frame::Req {
            stream: 1,
            head: req("/old"),
        }])
        .await;
        assert!(matches!(
            raw.frame().await,
            Some(Frame::Rst { stream: 1, .. })
        ));
        three.respond(ok()).await.expect("respond");
        assert_eq!(
            raw.frame().await,
            Some(Frame::Res {
                stream: 3,
                head: ok()
            })
        );
        assert!(timeout(Duration::from_secs(1), incoming.accept())
            .await
            .is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn a_client_resets_a_request_from_its_peer() {
        let (_client, mut incoming, mut raw) = with_raw(Role::Client);
        raw.send(&[Frame::Req {
            stream: 1,
            head: req("/a"),
        }])
        .await;
        assert!(matches!(
            raw.frame().await,
            Some(Frame::Rst { stream: 1, .. })
        ));
        assert!(timeout(Duration::from_secs(1), incoming.accept())
            .await
            .is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn a_server_never_opens() {
        let (server, _incoming, _raw) = with_raw(Role::Server);
        assert_eq!(server.open(req("/a")).await.err(), Some(LinkError::Closed));
    }

    #[tokio::test(start_paused = true)]
    async fn a_head_over_frame_max_is_refused_without_sending() {
        let huge = vec![("x-big".to_string(), "y".repeat(FRAME_MAX))];
        let too_large = Some(LinkError::Reset("head too large".into()));

        let (client, _incoming, mut raw) = with_raw(Role::Client);
        let head = ReqHead {
            headers: huge.clone(),
            ..req("/a")
        };
        assert_eq!(client.open(head).await.err(), too_large);
        assert_eq!(raw.drain().await, vec![]);

        let (_server, mut incoming, mut raw) = with_raw(Role::Server);
        raw.send(&[Frame::Req {
            stream: 1,
            head: req("/a"),
        }])
        .await;
        let (_, mut stream) = incoming.accept().await.expect("accept");
        assert_eq!(
            stream
                .respond(ResHead {
                    headers: huge,
                    ..ok()
                })
                .await
                .err(),
            too_large
        );
        stream.respond(ok()).await.expect("respond");
        assert_eq!(
            raw.frame().await,
            Some(Frame::Res {
                stream: 1,
                head: ok()
            })
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_transport_that_ends_closes_the_link() {
        let (client, _incoming, mut raw) = with_raw(Role::Client);
        let mut stream = client.open(req("/a")).await.expect("open");
        assert!(matches!(
            raw.frame().await,
            Some(Frame::Req { stream: 1, .. })
        ));
        drop(raw);
        assert!(matches!(client.closed().await, CloseReason::Transport(_)));
        assert_eq!(stream.recv().await, Some(Err(LinkError::Closed)));
    }

    #[tokio::test(start_paused = true)]
    async fn a_corrupt_message_closes_the_link_as_a_protocol_error() {
        let (client, _incoming, raw) = with_raw(Role::Client);
        raw.tx
            .send(vec![0xff; 16])
            .await
            .expect("the mux is reading");
        assert!(matches!(client.closed().await, CloseReason::Protocol(_)));
    }

    #[tokio::test(start_paused = true)]
    async fn the_mux_task_ends_once_every_handle_and_stream_is_gone() {
        let (client, incoming, mut raw) = with_raw(Role::Client);
        let stream = client.open(req("/a")).await.expect("open");
        drop(client);
        drop(incoming);
        // A live stream keeps the link up.
        assert!(matches!(
            raw.frame().await,
            Some(Frame::Req { stream: 1, .. })
        ));
        assert_eq!(raw.drain().await, vec![]);
        drop(stream);
        assert!(matches!(
            raw.frame().await,
            Some(Frame::Rst { stream: 1, .. })
        ));
        assert_eq!(raw.frame().await, None);
    }
}
