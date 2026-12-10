//! `host.pty` — pseudo-terminal sessions, plus the global [`PtyManager`] the host's WebSocket bridge attaches to.
//!
//! Threads per session (all block in the kernel, none poll): a reader (pty → coalescing pipe), a flusher
//! (pipe → scrollback + broadcast, honouring client flow control, see [`crate::pty_stream`]), a writer
//! (mpsc → pty, also applies resizes) and a waiter (reaps the child, emits `pty.exit`).
use crate::pty_stream::{FlowClient, FlowGate, Pipe, Replay, Scrollback, FLOW_HIGH, FLOW_LOW, FLOW_STALL, FLUSH_MAX, FLUSH_WINDOW, PENDING_MAX, READ_BUF};
use crate::roots::{expand, Roots};
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use portable_pty::{ChildKiller, CommandBuilder, PtySize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use std::time::Duration;
use tokio::sync::{broadcast, mpsc};

pub const SCROLLBACK_BYTES: usize = 256 * 1024;
pub const MAX_FINISHED: usize = 8;
pub(crate) const MAX_RUNNING: usize = 32;
const MAX_WRITE: usize = 1024 * 1024;
/// Bytes of [`PtyManager::write`] calls a session holds before they reach the terminal. A program that stops reading
/// its input (stopped, or busy with a full tty buffer) makes further writes fail with `RateLimited`: the whole call is
/// refused and nothing of it is queued, so input is never dropped part-way or reordered. Four of the largest writes
/// (a paste or a fast typist stays far below it); a write into an empty queue always fits. Per session, so at most
/// `MAX_RUNNING` times this process-wide. Clients of [`PtyManager::attach`] are not counted here.
const MAX_QUEUED_INPUT: usize = 4 * MAX_WRITE;
const SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(3);

/// What a client sends to a session.
pub enum PtyInput {
    Data(Vec<u8>),
    Resize { cols: u16, rows: u16 },
}

/// Live metadata of a session, read from its output (OSC 0/2 titles, OSC 7 folders, OSC 133 command marks) or set
/// explicitly (`rename`, `update`). Kept apart from [`State`] so the flusher never holds the exit lock.
#[derive(Default, Clone, Debug, PartialEq)]
pub struct Meta {
    /// The title the shell or program set (OSC 0 / OSC 2).
    pub title: Option<String>,
    /// The folder the shell reported last (OSC 7), or the one it started in.
    pub cwd: String,
    /// Exit code of the last command the shell reported (OSC 133;D).
    pub last_exit_code: Option<i32>,
    /// A command is running (between OSC 133;C and 133;D).
    pub command_running: bool,
    /// A name the person gave the session (overrides any title).
    pub custom_name: Option<String>,
    /// BEL characters seen outside escape sequences.
    pub bells: u64,
    /// When output last arrived (ms since the epoch).
    pub last_output_at: i64,
    /// What the program in the session last said about itself (OSC 7501). Emptied when the shell is back.
    pub program: Option<ProgramStatus>,
    /// When the program last sent a report (ms since the epoch), a repeat of the same state included. `program.at` is
    /// when the state began; this is what output is measured against to tell "printed more since it last said so".
    pub program_seen_at: i64,
    /// The shell has sent at least one OSC 133 mark, so `command_running == false` means "at its prompt".
    saw_marks: bool,
}

/// The state a program reports about itself (OSC 7501 `state=`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProgramState {
    Idle,
    Working,
    Blocked,
    Done,
    Error,
}

impl ProgramState {
    fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "idle" => Self::Idle,
            "working" => Self::Working,
            "blocked" => Self::Blocked,
            "done" => Self::Done,
            "error" => Self::Error,
            _ => return None,
        })
    }

    fn wire(self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Working => "working",
            Self::Blocked => "blocked",
            Self::Done => "done",
            Self::Error => "error",
        }
    }
}

/// What a blocked program is waiting for (OSC 7501 `kind=`).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum BlockKind {
    Permission,
    Question,
    Auth,
}

impl BlockKind {
    fn parse(s: &str) -> Option<Self> {
        Some(match s {
            "permission" => Self::Permission,
            "question" => Self::Question,
            "auth" => Self::Auth,
            _ => return None,
        })
    }

    fn wire(self) -> &'static str {
        match self {
            Self::Permission => "permission",
            Self::Question => "question",
            Self::Auth => "auth",
        }
    }
}

/// What the program in a session last said about itself (OSC 7501, root record only).
#[derive(Clone, Debug, PartialEq)]
pub struct ProgramStatus {
    pub state: ProgramState,
    /// Only kept when `state` is [`ProgramState::Blocked`].
    pub kind: Option<BlockKind>,
    /// The program's short id: 1 to [`PROGRAM_APP_MAX`] bytes of `[A-Za-z0-9_.+-]`.
    pub app: Option<String>,
    /// 0 to 100, only kept while working or blocked.
    pub progress: Option<u8>,
    /// The program's own one-line note, cleaned like a title (no control characters, [`NAME_MAX`] characters).
    pub msg: Option<String>,
    /// When `state` or `kind` last changed (ms since the epoch), not every repeat. 0 in a parsed report.
    pub at: i64,
}

impl ProgramStatus {
    fn json(&self) -> Value {
        json!({
            "state": self.state.wire(),
            "kind": self.kind.map(BlockKind::wire),
            "app": self.app,
            "progress": self.progress,
            "msg": self.msg,
            "at": self.at,
        })
    }
}

/// One OSC 7501 report about the program itself: a new status, or "forget what I said".
#[derive(Debug, PartialEq)]
pub enum ProgramReport {
    Set(ProgramStatus),
    Clear,
}

/// Most bytes of an unfinished escape sequence carried over to the next chunk.
const OSC_MAX: usize = 4096;
const NAME_MAX: usize = 200;
const PROGRAM_APP_MAX: usize = 32;
/// Most base64 characters of a `msg` (2048 bytes of text); a longer one discards its report.
const PROGRAM_MSG_B64_MAX: usize = 2732;
/// What the host types back when a program asks whether its status is read (`OSC 7501 ; ?`). It goes into the pty as
/// input, so it must never hold a line ending or any control byte but the two ESCs that frame it.
const PROGRAM_STATUS_REPLY: &[u8] = b"\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\";
/// At most one reply per session in this long, however many probes the output carries.
const PROGRAM_REPLY_MIN_MS: i64 = 2000;
/// `msg` is base64 in the standard alphabet; programs differ on whether they pad it.
const PROGRAM_MSG_B64: base64::engine::GeneralPurpose = base64::engine::GeneralPurpose::new(
    &base64::alphabet::STANDARD,
    base64::engine::GeneralPurposeConfig::new().with_decode_padding_mode(base64::engine::DecodePaddingMode::Indifferent),
);

/// Scans pty output for the OSC sequences [`Meta`] follows. Sequences split across chunks are carried over (up to
/// [`OSC_MAX`] bytes); everything else passes through untouched (the scanner only reads).
#[derive(Default)]
pub struct OscScanner {
    pending: Vec<u8>,
    in_osc: bool,
}

/// What one chunk of output changed.
#[derive(Debug, Default, PartialEq)]
pub struct OscEvents {
    pub title: Option<String>,
    pub cwd: Option<String>,
    pub prompt: bool,
    pub command_start: bool,
    pub command_end: Option<Option<i32>>,
    pub bells: u64,
    /// The last report the program made about itself in this chunk (OSC 7501).
    pub program: Option<ProgramReport>,
    /// The chunk asked whether program status is read (`OSC 7501 ; ?`). A flag, never a count.
    pub program_query: bool,
}

impl OscScanner {
    pub fn feed(&mut self, data: &[u8]) -> OscEvents {
        let mut ev = OscEvents::default();
        let mut i = 0;
        while i < data.len() {
            let b = data[i];
            if self.in_osc {
                // Terminated by BEL or ST (ESC \).
                if b == 0x07 || (b == b'\\' && self.pending.last() == Some(&0x1b)) {
                    if b == b'\\' { self.pending.pop(); }
                    let body = std::mem::take(&mut self.pending);
                    self.in_osc = false;
                    apply_osc(&body, &mut ev);
                } else if b == 0x18 || b == 0x1a {
                    self.in_osc = false; // CAN / SUB abort the sequence
                    self.pending.clear();
                } else if self.pending.len() < OSC_MAX {
                    self.pending.push(b);
                } else {
                    // Too long to be anything we follow: drop it, keep scanning for its end.
                    if b == 0x1b { self.pending.clear(); self.pending.push(b); }
                }
                i += 1;
                continue;
            }
            if b == 0x1b {
                if i + 1 < data.len() {
                    if data[i + 1] == b']' { self.in_osc = true; self.pending.clear(); i += 2; continue; }
                } else {
                    // ESC at the very end: the next chunk decides.
                    self.pending = vec![0x1b];
                    i += 1;
                    continue;
                }
            } else if b == b']' && self.pending == [0x1b] {
                self.in_osc = true;
                self.pending.clear();
                i += 1;
                continue;
            } else if b == 0x07 {
                ev.bells += 1;
            }
            if !self.in_osc { self.pending.clear(); }
            i += 1;
        }
        ev
    }
}

/// Percent-decode the path of an OSC 7 `file://host/path` URL.
pub fn osc7_path(url: &str) -> Option<String> {
    let rest = url.strip_prefix("file://")?;
    let path = &rest[rest.find('/')?..];
    let bytes = path.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(std::str::from_utf8(&bytes[i + 1..i + 3]).ok()?, 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    let p = String::from_utf8(out).ok()?;
    (p.starts_with('/') && !p.contains('\0')).then_some(p)
}

fn clean_text(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(NAME_MAX).collect::<String>().trim().to_string()
}

fn apply_osc(body: &[u8], ev: &mut OscEvents) {
    let text = String::from_utf8_lossy(body);
    let (code, rest) = text.split_once(';').unwrap_or((&text, ""));
    match code {
        "0" | "2" => ev.title = Some(clean_text(rest)),
        "7" => { if let Some(p) = osc7_path(rest) { ev.cwd = Some(p); } }
        "133" => {
            let mut parts = rest.split(';');
            match parts.next() {
                Some("A") => ev.prompt = true,
                Some("C") => ev.command_start = true,
                Some("D") => ev.command_end = Some(parts.next().and_then(|c| c.trim().parse().ok())),
                _ => {}
            }
        }
        "7501" => {
            if rest.trim() == "?" {
                ev.program_query = true;
            } else if let Some(report) = parse_program_report(rest) {
                ev.program = Some(report);
            }
        }
        _ => {}
    }
}

/// Read one OSC 7501 body (`key=value` pairs joined by `:`) as a report about the program itself. `None` when the
/// body is not a usable report: no known `state`, a child record (`id=`), or a `msg` that does not decode.
pub fn parse_program_report(body: &str) -> Option<ProgramReport> {
    let (mut state, mut kind, mut app, mut progress, mut msg) = (None, None, None, None, None);
    for part in body.split(':') {
        let Some((key, value)) = part.split_once('=') else { continue };
        let (key, value) = (key.trim(), value.trim());
        if key.is_empty() || !key.bytes().all(|b| b.is_ascii_lowercase()) {
            continue;
        }
        match key {
            // A child record (a subagent, a background task). Only the program itself is followed.
            "id" => return None,
            "state" => state = Some(value),
            "kind" => kind = BlockKind::parse(value),
            "app" => {
                let ok = (1..=PROGRAM_APP_MAX).contains(&value.len())
                    && value.bytes().all(|b| b.is_ascii_alphanumeric() || b"_.+-".contains(&b));
                app = ok.then(|| value.to_string());
            }
            "progress" => {
                let digits = !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit());
                progress = if digits { value.parse::<u8>().ok().filter(|p| *p <= 100) } else { None };
            }
            "msg" => {
                if value.len() > PROGRAM_MSG_B64_MAX {
                    return None;
                }
                let text = String::from_utf8(PROGRAM_MSG_B64.decode(value).ok()?).ok()?;
                msg = Some(clean_text(&text)).filter(|m| !m.is_empty());
            }
            // `title` and anything newer: read past.
            _ => {}
        }
    }
    let state = match state? {
        "clear" => return Some(ProgramReport::Clear),
        s => ProgramState::parse(s)?,
    };
    Some(ProgramReport::Set(ProgramStatus {
        state,
        kind: kind.filter(|_| state == ProgramState::Blocked),
        app,
        progress: progress.filter(|_| matches!(state, ProgramState::Working | ProgramState::Blocked)),
        msg,
        at: 0,
    }))
}

/// Whether to answer a status probe, and with what. The answer is typed into the pty because of something the pty
/// printed (a program, but also a file shown with `cat`), so it is held back unless the session asked for answers
/// (`on`), the shell is not known to sit at its prompt, and the last answer is at least [`PROGRAM_REPLY_MIN_MS`] old.
fn program_reply(query: bool, on: bool, at_prompt: bool, since_last_ms: i64) -> Option<&'static [u8]> {
    (query && on && !at_prompt && since_last_ms >= PROGRAM_REPLY_MIN_MS).then_some(PROGRAM_STATUS_REPLY)
}

impl Meta {
    /// Fold what a chunk of output reported into the session's metadata. True when something a list shows changed.
    pub fn apply(&mut self, ev: &OscEvents, now: i64) -> bool {
        self.last_output_at = now;
        self.bells += ev.bells;
        let mut changed = false;
        if let Some(t) = &ev.title {
            let next = (!t.is_empty()).then_some(t.as_str());
            if self.title.as_deref() != next {
                self.title = next.map(str::to_owned);
                changed = true;
            }
        }
        if let Some(c) = &ev.cwd {
            if self.cwd != *c {
                self.cwd = c.clone();
                changed = true;
            }
        }
        if ev.command_start && !self.command_running {
            self.command_running = true;
            changed = true;
        }
        if let Some(code) = ev.command_end {
            if self.command_running || self.last_exit_code != code {
                self.command_running = false;
                self.last_exit_code = code;
                changed = true;
            }
        }
        if ev.prompt && self.command_running {
            self.command_running = false;
            changed = true;
        }
        self.saw_marks |= ev.prompt || ev.command_start || ev.command_end.is_some();
        // A chunk is a fold and keeps no order, so the shell coming back is judged last: the program that reported
        // has exited, and its status must not outlive it even when both arrived together.
        let program = if ev.prompt || ev.command_end.is_some() {
            None
        } else {
            match &ev.program {
                Some(ProgramReport::Set(p)) => {
                    // Not a change a list shows by itself, so a program that repeats its report does not make every
                    // view read the list again; whoever reads it next gets this next to `lastOutputAt`.
                    self.program_seen_at = now;
                    let at = match &self.program {
                        Some(old) if old.state == p.state && old.kind == p.kind => old.at,
                        _ => now,
                    };
                    Some(ProgramStatus { at, ..p.clone() })
                }
                Some(ProgramReport::Clear) => None,
                None => self.program.clone(),
            }
        };
        if self.program != program {
            self.program = program;
            changed = true;
        }
        changed
    }

    /// The shell is known to be waiting at its prompt. Never true for a shell that sends no OSC 133 marks.
    fn at_prompt(&self) -> bool {
        self.saw_marks && !self.command_running
    }
}

/// Plain text of terminal output: escape sequences (CSI, OSC, other ESC pairs) and control characters other than
/// newlines and tabs removed, carriage-return overwrites resolved per line. For exporting a scrollback snapshot.
pub fn strip_ansi(data: &[u8]) -> String {
    let s = String::from_utf8_lossy(data);
    let mut out = String::with_capacity(s.len());
    let mut it = s.chars().peekable();
    let mut line = String::new();
    while let Some(c) = it.next() {
        match c {
            '\u{1b}' => match it.peek().copied() {
                Some('[') => {
                    it.next();
                    while let Some(&n) = it.peek() { it.next(); if ('@'..='~').contains(&n) { break; } }
                }
                Some(']') | Some('P') | Some('_') | Some('^') => {
                    it.next();
                    while let Some(n) = it.next() {
                        if n == '\u{7}' { break; }
                        if n == '\u{1b}' && it.peek() == Some(&'\\') { it.next(); break; }
                    }
                }
                Some(_) => { it.next(); }
                None => {}
            },
            '\n' => { out.push_str(line.trim_end()); out.push('\n'); line.clear(); }
            '\r' => { if it.peek() != Some(&'\n') { line.clear(); } }
            '\t' => line.push('\t'),
            '\u{8}' => { line.pop(); }
            c if c.is_control() => {}
            c => line.push(c),
        }
    }
    out.push_str(line.trim_end());
    out
}

#[derive(Default)]
struct State {
    exited: bool,
    exit_code: Option<i32>,
    ended_at: i64,
}

struct Session {
    id: String,
    owner: Option<String>,
    profile: PathBuf,
    cwd: String,
    shell: String,
    pid: Option<u32>,
    started_at: i64,
    size: Mutex<(u16, u16)>,
    state: Mutex<State>,
    exited: AtomicBool,
    input: mpsc::UnboundedSender<PtyInput>,
    /// [`PtyManager::write`] bytes sent on `input` and not yet written by the writer (see [`queue_input`]).
    queued_input: Mutex<usize>,
    out: broadcast::WeakSender<Vec<u8>>,
    scrollback: Mutex<Scrollback>,
    meta: Mutex<Meta>,
    /// Answer the status probe of a program in this session (see [`program_reply`]). Off unless the spawn asked.
    program_replies: AtomicBool,
    flow: Arc<FlowGate>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
}

impl Session {
    /// Subscribe under the scrollback lock, which also orders the final marker and sender drop.
    fn subscribe_output(&self) -> broadcast::Receiver<Vec<u8>> {
        match self.out.upgrade() {
            Some(out) => out.subscribe(),
            None => broadcast::channel(1).1, // already drained: replay the snapshot, then EOF
        }
    }

    fn info(&self) -> Value {
        let (cols, rows) = *lock(&self.size);
        let st = lock(&self.state);
        let m = lock(&self.meta).clone();
        json!({
            "id": self.id,
            // The folder the shell reports now (OSC 7), else where it started; `startCwd` is always the latter.
            "cwd": if m.cwd.is_empty() { self.cwd.clone() } else { m.cwd.clone() },
            "startCwd": self.cwd,
            // `title` is only a name the person gave; what the shell set is `oscTitle` (a list decides which to show).
            "title": m.custom_name,
            "customName": m.custom_name,
            "oscTitle": m.title,
            "lastExitCode": m.last_exit_code,
            "commandRunning": m.command_running,
            "bells": m.bells,
            "lastOutputAt": if m.last_output_at > 0 { Some(m.last_output_at) } else { None },
            "program": m.program.as_ref().map(|p| {
                let mut v = p.json();
                v["seen"] = json!(m.program_seen_at.max(p.at));
                v
            }),
            "shell": self.shell,
            "pid": self.pid,
            "cols": cols,
            "rows": rows,
            "startedAt": self.started_at,
            "status": if st.exited { "exited" } else { "running" },
            "exitCode": st.exit_code,
        })
    }
}

#[derive(Default)]
struct Registry {
    sessions: HashMap<String, Arc<Session>>,
    spawn_tickets: HashMap<PathBuf, Weak<AtomicBool>>,
}

/// Options for [`PtyManager::spawn`]. `cwd` must already be validated by the caller.
pub struct SpawnOptions {
    pub cwd: PathBuf,
    pub shell: Option<String>,
    /// Arguments for the shell. `None` uses `-l` only for the default Unix shell.
    pub args: Option<Vec<String>>,
    pub cols: u16,
    pub rows: u16,
    pub env: Vec<(String, String)>,
    pub owner: Option<String>,
}

/// What [`PtyManager::attach`] returns: input sender, live output, scrollback so far.
pub type Attached = (
    mpsc::UnboundedSender<PtyInput>,
    broadcast::Receiver<Vec<u8>>,
    Vec<u8>,
);

/// What [`PtyManager::attach_from`] returns: input sender, live output, the replay that precedes it, flow handle.
pub type AttachedFrom = (
    mpsc::UnboundedSender<PtyInput>,
    broadcast::Receiver<Vec<u8>>,
    Replay,
    FlowClient,
);

#[derive(Clone, Default)]
pub struct PtyManager {
    reg: Arc<Mutex<Registry>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self::default()
    }

    /// The process-wide registry (the host's WebSocket bridge and the capability share it).
    pub fn global() -> &'static PtyManager {
        static G: OnceLock<PtyManager> = OnceLock::new();
        G.get_or_init(PtyManager::new)
    }

    /// Attach a client: `(input sender, live output, scrollback so far)`. Output after the snapshot arrives on
    /// the receiver without gaps or repeats. Works for finished sessions too (history only).
    pub fn attach(&self, id: &str) -> Option<Attached> {
        let s = lock(&self.reg).sessions.get(id).cloned()?;
        let sb = lock(&s.scrollback);
        let rx = s.subscribe_output();
        let snapshot = sb.snapshot();
        drop(sb);
        Some((s.input.clone(), rx, snapshot))
    }

    /// Like [`PtyManager::attach`], plus a flow-control handle registered atomically with the snapshot (the replay counts
    /// as sent). The handle only gates the session's output after [`FlowClient::enable`]; dropping it unregisters.
    pub fn attach_flow(&self, id: &str) -> Option<(Attached, FlowClient)> {
        let s = lock(&self.reg).sessions.get(id).cloned()?;
        let sb = lock(&s.scrollback);
        let rx = s.subscribe_output();
        let snapshot = sb.snapshot();
        let flow = s.flow.register(snapshot.len());
        drop(sb);
        Some(((s.input.clone(), rx, snapshot), flow))
    }

    /// Like [`PtyManager::attach_flow`], but a client that names the position it reached gets only what followed it
    /// when the scrollback still holds all of it. The replay counts as sent for flow control.
    pub fn attach_from(&self, id: &str, after: Option<u64>) -> Option<AttachedFrom> {
        let s = lock(&self.reg).sessions.get(id).cloned()?;
        let sb = lock(&s.scrollback);
        let rx = s.subscribe_output();
        let replay = sb.replay(after);
        let flow = s.flow.register(replay.bytes.len());
        drop(sb);
        Some((s.input.clone(), rx, replay, flow))
    }

    /// `Some(exit code)` once the child is reaped, even while PTY output is draining. The inner code may be
    /// unknown. Returns `None` while the child runs or when there is no such session.
    pub fn exit_status(&self, id: &str) -> Option<Option<i32>> {
        let s = lock(&self.reg).sessions.get(id).cloned()?;
        let st = lock(&s.state);
        st.exited.then_some(st.exit_code)
    }

    pub fn owner_of(&self, id: &str) -> Option<Option<String>> {
        lock(&self.reg).sessions.get(id).map(|s| s.owner.clone())
    }

    pub fn list(&self) -> Vec<Value> {
        let mut v: Vec<Arc<Session>> = lock(&self.reg).sessions.values().cloned().collect();
        v.sort_by_key(|s| s.started_at);
        v.iter().map(|s| s.info()).collect()
    }

    /// Every session with the app that spawned it (`None` for sessions without an owner), oldest first.
    pub fn list_with_owner(&self) -> Vec<(Option<String>, Value)> {
        let mut v: Vec<Arc<Session>> = lock(&self.reg).sessions.values().cloned().collect();
        v.sort_by_key(|s| s.started_at);
        v.iter().map(|s| (s.owner.clone(), s.info())).collect()
    }

    /// Hang up every running session owned by `owner`. Returns how many were running.
    pub fn kill_owned_by(&self, owner: &str) -> usize {
        let ids: Vec<String> = lock(&self.reg)
            .sessions
            .values()
            .filter(|s| s.owner.as_deref() == Some(owner) && !s.exited.load(Ordering::SeqCst))
            .map(|s| s.id.clone())
            .collect();
        ids.iter().filter(|id| self.kill(id).is_ok()).count()
    }

    pub fn info(&self, id: &str) -> Option<Value> {
        lock(&self.reg).sessions.get(id).map(|s| s.info())
    }

    /// The session's live metadata (title, folder, last exit code, name).
    pub fn meta(&self, id: &str) -> Option<Meta> {
        lock(&self.reg).sessions.get(id).map(|s| lock(&s.meta).clone())
    }

    /// Give the session a name (`None` or blank clears it). Works for finished sessions too.
    pub fn rename(&self, id: &str, name: Option<&str>) -> MiniResult<Value> {
        let s = self.get(id)?;
        let name = name.map(clean_text).filter(|n| !n.is_empty());
        lock(&s.meta).custom_name = name;
        Ok(s.info())
    }

    /// Whether the host answers a status probe (`OSC 7501 ; ?`) printed in this session. Answering changes what the
    /// program draws and types bytes into the pty, so a session only gets it when its spawn asked.
    pub fn set_program_replies(&self, id: &str, on: bool) -> MiniResult<()> {
        self.get(id)?.program_replies.store(on, Ordering::SeqCst);
        Ok(())
    }

    /// Explicit metadata updates from a client that parsed the output itself: `cwd` (absolute) and/or `title`.
    pub fn update_meta(&self, id: &str, cwd: Option<&str>, title: Option<&str>) -> MiniResult<Value> {
        let s = self.get(id)?;
        if let Some(c) = cwd {
            if !c.starts_with('/') || c.contains('\0') || c.len() > 4096 {
                return Err(MiniError::invalid("`cwd` must be an absolute path"));
            }
        }
        {
            let mut m = lock(&s.meta);
            if let Some(c) = cwd { m.cwd = c.to_string(); }
            if let Some(t) = title { let t = clean_text(t); m.title = (!t.is_empty()).then_some(t); }
        }
        Ok(s.info())
    }

    /// The raw bytes kept in the session's scrollback (what a reattaching client replays).
    pub fn scrollback_snapshot(&self, id: &str) -> Option<Vec<u8>> {
        let s = lock(&self.reg).sessions.get(id).cloned()?;
        let sb = lock(&s.scrollback);
        Some(sb.snapshot())
    }

    /// The scrollback as plain text (escape sequences removed), for export or saving.
    pub fn scrollback_text(&self, id: &str) -> Option<String> {
        self.scrollback_snapshot(id).map(|b| strip_ansi(&b))
    }

    pub fn write(&self, id: &str, data: Vec<u8>) -> MiniResult<()> {
        let s = self.get(id)?;
        if s.exited.load(Ordering::SeqCst) {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                "the terminal session has ended",
            ));
        }
        queue_input(&s.queued_input, &s.input, data)
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> MiniResult<()> {
        if !(1..=1000).contains(&cols) || !(1..=1000).contains(&rows) {
            return Err(MiniError::invalid(
                "cols and rows must be between 1 and 1000",
            ));
        }
        let s = self.get(id)?;
        if s.exited.load(Ordering::SeqCst) {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                "the terminal session has ended",
            ));
        }
        *lock(&s.size) = (cols, rows);
        s.input
            .send(PtyInput::Resize { cols, rows })
            .map_err(|_| MiniError::new(ErrorCode::Conflict, "the terminal session has ended"))
    }

    /// Hang up the session's process group; escalate to SIGKILL if it lingers.
    pub fn kill(&self, id: &str) -> MiniResult<()> {
        let s = self.get(id)?;
        if s.exited.load(Ordering::SeqCst) {
            return Ok(());
        }
        #[cfg(unix)]
        if let Some(pid) = s.pid {
            signal_group(pid, libc::SIGHUP);
            signal_group(pid, libc::SIGCONT);
            let s2 = s.clone();
            let _ = std::thread::Builder::new()
                .name("pty-kill".into())
                .spawn(move || {
                    for _ in 0..15 {
                        std::thread::sleep(Duration::from_millis(100));
                        if s2.exited.load(Ordering::SeqCst) {
                            return;
                        }
                    }
                    if let Some(pid) = s2.pid {
                        signal_group(pid, libc::SIGKILL);
                    }
                });
            return Ok(());
        }
        let _ = lock(&s.killer).kill();
        Ok(())
    }

    /// The app-facing `host.pty` `kill`. A running session is hung up (see [`Self::kill`]) and stays listed until its
    /// process has exited, so it still counts against `MAX_RUNNING` and for an uninstall's sweep of an app's live
    /// terminals, and its exit status can be read afterwards. A session that has already ended is removed at once:
    /// `kill` alone is a no-op then, and the Terminal's close button would leave it listed, coming straight back as a
    /// row and a tab (the Terminal closes a session it hung up again once it has ended).
    pub fn close(&self, id: &str) -> MiniResult<()> {
        let s = self.get(id)?;
        if s.exited.load(Ordering::SeqCst) {
            lock(&self.reg).sessions.remove(id);
            return Ok(());
        }
        self.kill(id)
    }

    /// Kill every running session across all profiles. Test cleanup only: a Host shuts down its own terminals with
    /// [`Self::shutdown_profile`], never another profile's.
    #[cfg(test)]
    pub fn kill_all(&self) {
        let ids: Vec<String> = lock(&self.reg).sessions.keys().cloned().collect();
        for id in ids {
            let _ = self.kill(&id);
        }
    }

    /// The largest un-acknowledged amount among the session's flow-controlled clients. Tests only.
    #[cfg(test)]
    pub fn flow_max_unacked(&self, id: &str) -> Option<u64> {
        Some(lock(&self.reg).sessions.get(id)?.flow.max_unacked())
    }

    /// Shut down one Host's terminals after its server has stopped accepting requests.
    /// Returns whether all children were reaped and their terminal output finished draining.
    pub async fn shutdown_profile(&self, profile: &Path) -> bool {
        let ticket = self.spawn_ticket(profile);
        let sessions: Vec<_> = {
            let reg = lock(&self.reg);
            ticket.store(true, Ordering::SeqCst);
            reg.sessions
                .values()
                .filter(|s| s.profile == profile)
                .cloned()
                .collect()
        };
        for session in &sessions {
            let _ = self.kill(&session.id);
        }
        let drained = tokio::time::timeout(SHUTDOWN_TIMEOUT, async {
            while sessions
                .iter()
                .any(|s| !s.exited.load(Ordering::SeqCst) || s.out.upgrade().is_some())
            {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .is_ok();
        // A restarted Host can admit new spawns, while queued spawns still hold the closed ticket.
        lock(&self.reg).spawn_tickets.remove(profile);
        drained
    }

    fn get(&self, id: &str) -> MiniResult<Arc<Session>> {
        lock(&self.reg)
            .sessions
            .get(id)
            .cloned()
            .ok_or_else(|| MiniError::not_found("no such terminal session"))
    }

    fn prune(&self) {
        let mut reg = lock(&self.reg);
        let mut finished: Vec<(i64, String)> = reg
            .sessions
            .values()
            .filter(|s| s.exited.load(Ordering::SeqCst))
            .map(|s| (lock(&s.state).ended_at, s.id.clone()))
            .collect();
        if finished.len() <= MAX_FINISHED {
            return;
        }
        finished.sort();
        for (_, id) in finished.iter().take(finished.len() - MAX_FINISHED) {
            reg.sessions.remove(id);
        }
    }

    pub fn spawn(&self, opts: SpawnOptions, env: Arc<dyn HostEnv>) -> MiniResult<Value> {
        let profile = env.profile_dir();
        let ticket = self.spawn_ticket(&profile);
        self.spawn_with_ticket(opts, env, profile, ticket)
    }

    // Capture admission before dispatching to the blocking pool. A queued spawn can outlive its HTTP request.
    fn spawn_ticket(&self, profile: &Path) -> Arc<AtomicBool> {
        let mut reg = lock(&self.reg);
        reg.spawn_tickets.retain(|_, ticket| ticket.strong_count() != 0);
        if let Some(ticket) = reg.spawn_tickets.get(profile).and_then(Weak::upgrade) {
            return ticket;
        }
        let ticket = Arc::new(AtomicBool::new(false));
        reg.spawn_tickets
            .insert(profile.to_path_buf(), Arc::downgrade(&ticket));
        ticket
    }

    fn spawn_with_ticket(
        &self,
        opts: SpawnOptions,
        env: Arc<dyn HostEnv>,
        profile: PathBuf,
        ticket: Arc<AtomicBool>,
    ) -> MiniResult<Value> {
        let (shell, args) = shell_command(opts.shell, opts.args);

        let pty = portable_pty::native_pty_system();
        let pair = pty
            .openpty(PtySize {
                rows: opts.rows,
                cols: opts.cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| MiniError::internal(format!("could not open a terminal: {e}")))?;
        let mut cmd = CommandBuilder::new(&shell);
        cmd.args(&args);
        cmd.cwd(&opts.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        for (k, v) in &opts.env {
            cmd.env(k, v);
        }
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| MiniError::internal(format!("terminal reader: {e}")))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| MiniError::internal(format!("terminal writer: {e}")))?;
        let master = pair.master;

        let (in_tx, mut in_rx) = mpsc::unbounded_channel::<PtyInput>();
        let (out_tx, _) = broadcast::channel::<Vec<u8>>(256);
        let id = new_id("pty");
        // Process creation and registration must be atomic with respect to the shutdown snapshot.
        let mut reg = lock(&self.reg);
        if ticket.load(Ordering::SeqCst) {
            return Err(MiniError::new(ErrorCode::Conflict, "the terminal's Host is shutting down"));
        }
        let running = reg.sessions.values().filter(|s| !s.exited.load(Ordering::SeqCst)).count();
        if running >= MAX_RUNNING {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                format!("too many open terminals (limit {MAX_RUNNING})"),
            ));
        }
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| MiniError::invalid(format!("could not start `{shell}`: {e}")))?;
        // The slave end must be closed here, otherwise the reader never sees EOF.
        drop(pair.slave);
        let pid = child.process_id();
        let killer = child.clone_killer();
        let session = Arc::new(Session {
            id: id.clone(),
            owner: opts.owner.clone(),
            profile,
            cwd: opts.cwd.to_string_lossy().into_owned(),
            shell: shell.clone(),
            pid,
            started_at: now_ms(),
            size: Mutex::new((opts.cols, opts.rows)),
            state: Mutex::new(State::default()),
            exited: AtomicBool::new(false),
            input: in_tx,
            queued_input: Mutex::new(0),
            out: out_tx.downgrade(),
            scrollback: Mutex::new(Scrollback::default()),
            meta: Mutex::new(Meta { cwd: opts.cwd.to_string_lossy().into_owned(), ..Meta::default() }),
            program_replies: AtomicBool::new(false),
            flow: Arc::new(FlowGate::default()),
            killer: Mutex::new(killer),
        });
        reg.sessions.insert(id.clone(), session.clone());
        drop(reg);
        let info = session.info();

        // pty -> pipe (coalescing); pipe -> scrollback + subscribers (honouring client flow control)
        let (reaped_tx, reaped_rx) = std::sync::mpsc::channel::<()>();
        let (done_tx, done_rx) = std::sync::mpsc::channel::<()>();
        let pipe = Arc::new(Pipe::new(FLUSH_WINDOW, FLUSH_MAX, PENDING_MAX));
        {
            let pipe = pipe.clone();
            spawn_thread("pty-reader", move || {
                let mut buf = vec![0u8; READ_BUF];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => pipe.push(&buf[..n]),
                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                        Err(_) => break,
                    }
                }
                pipe.close();
            })?;
        }
        {
            let s = session.clone();
            spawn_thread("pty-flusher", move || {
                let mut osc = OscScanner::default();
                // Only this thread answers probes, so the time of the last answer lives here, on a clock that
                // cannot step backwards.
                let mut last_reply: Option<std::time::Instant> = None;
                while let Some(chunk) = pipe.next() {
                    let ev = osc.feed(&chunk);
                    let at_prompt = {
                        let mut m = lock(&s.meta);
                        m.apply(&ev, now_ms());
                        m.at_prompt()
                    };
                    // The host sees each output byte once, so a scrollback replay can never re-answer an old probe.
                    // Sent like an attached client's bytes: uncounted, so a full write queue cannot drop it.
                    let since_last = last_reply.map_or(i64::MAX, |t| i64::try_from(t.elapsed().as_millis()).unwrap_or(i64::MAX));
                    if let Some(reply) = program_reply(ev.program_query, s.program_replies.load(Ordering::SeqCst), at_prompt, since_last) {
                        last_reply = Some(std::time::Instant::now());
                        let _ = s.input.send(PtyInput::Data(reply.to_vec()));
                    }
                    // Pause here (not in the reader) so the pipe fills and the child blocks on its write.
                    s.flow.wait(FLOW_HIGH, FLOW_LOW, FLOW_STALL, &s.exited);
                    let n = chunk.len();
                    let mut sb = lock(&s.scrollback);
                    sb.push(&chunk, SCROLLBACK_BYTES);
                    // Sent while holding the lock so attach() sees a consistent snapshot.
                    s.flow.sent(n);
                    let _ = out_tx.send(chunk);
                }
                // The pipe has drained. Wait for the exit status before ending the stream.
                if reaped_rx.recv().is_ok() {
                    let _sb = lock(&s.scrollback);
                    let _ = out_tx.send(Vec::new());
                    drop(out_tx);
                }
                let _ = done_tx.send(());
            })?;
        }

        // clients -> pty (also owns the master so resize works and the pty stays open). Inside a Tokio runtime
        // this is a task, not a thread: an idle terminal holds no thread for its input, and each burst of input
        // is written on the shared blocking pool. Without a runtime it falls back to a dedicated thread.
        {
            let s = session.clone();
            let mut io = PtyIo { writer, master };
            // Only on a multi-thread runtime: a current-thread runtime whose one thread blocks (a synchronous
            // caller waiting on the terminal) would never get to run the writer task.
            let rt = tokio::runtime::Handle::try_current()
                .ok()
                .filter(|h| h.runtime_flavor() == tokio::runtime::RuntimeFlavor::MultiThread);
            match rt {
                Some(rt) => {
                    rt.spawn(async move {
                        while let Some(first) = in_rx.recv().await {
                            // Everything already queued goes down in one blocking hop.
                            let (batch, counted) = take_batch(&s.queued_input, first, &mut in_rx);
                            let ended = s.clone();
                            let done = tokio::task::spawn_blocking(move || {
                                let stop = batch.into_iter().any(|m| io.apply(m, &ended.exited));
                                (io, stop)
                            })
                            .await;
                            release_input(&s.queued_input, counted);
                            match done {
                                Ok((back, false)) => io = back,
                                Ok((back, true)) => {
                                    io = back;
                                    break;
                                }
                                Err(_) => return,
                            }
                        }
                        // Closing the master can block on Windows (ConPTY), so not on a runtime worker.
                        let _ = tokio::task::spawn_blocking(move || drop(io)).await;
                    });
                }
                None => {
                    spawn_thread("pty-writer", move || {
                        while let Some(first) = in_rx.blocking_recv() {
                            let (batch, counted) = take_batch(&s.queued_input, first, &mut in_rx);
                            let stop = batch.into_iter().any(|m| io.apply(m, &s.exited));
                            release_input(&s.queued_input, counted);
                            if stop {
                                break;
                            }
                        }
                        drop(io);
                    })?;
                }
            }
        }

        // reap
        {
            let s = session.clone();
            let mgr = self.clone();
            spawn_thread("pty-waiter", move || {
                let code = match child.wait() {
                    Ok(st) => st.exit_code() as i32,
                    Err(_) => -1,
                };
                {
                    let mut st = lock(&s.state);
                    st.exited = true;
                    st.exit_code = Some(code);
                    st.ended_at = now_ms();
                }
                s.exited.store(true, Ordering::SeqCst);
                s.flow.wake();
                // Release the master before waiting for output EOF (ConPTY needs this to close its output).
                let _ = s.input.send(PtyInput::Resize { cols: 0, rows: 0 });
                let _ = reaped_tx.send(());
                // Give the usual drain a chance to finish before emitting pty.exit. An open slave can
                // keep the stream alive longer, so limit the wait for the process event only.
                let _ = done_rx.recv_timeout(Duration::from_millis(300));
                mgr.prune();
                let mut ev = Event::new("pty.exit", json!({ "id": s.id, "exitCode": code }));
                if let Some(o) = &s.owner {
                    ev = ev.for_app(o);
                }
                env.emit(ev);
            })?;
        }
        self.prune();
        Ok(info)
    }
}

/// The write side of a session: the input stream and the master (kept open so the pty stays alive and resizes).
struct PtyIo {
    writer: Box<dyn Write + Send>,
    master: Box<dyn portable_pty::MasterPty + Send>,
}

impl PtyIo {
    /// Apply one client message (blocking). Returns `true` once the session has exited and input should stop.
    fn apply(&mut self, msg: PtyInput, exited: &AtomicBool) -> bool {
        match msg {
            PtyInput::Data(d) => {
                self.writer.write_all(&d).and_then(|_| self.writer.flush()).is_err()
                    && exited.load(Ordering::SeqCst)
            }
            PtyInput::Resize { cols, rows } => {
                if exited.load(Ordering::SeqCst) {
                    return true; // wake-up sent by the waiter
                }
                let _ = self.master.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 });
                false
            }
        }
    }
}

/// Queue `data` for the writer, counted in `queued`, or refuse all of it with `RateLimited` when the session already
/// holds [`MAX_QUEUED_INPUT`] bytes. Counting and sending happen under one lock, which [`take_batch`] also takes, so
/// the count it reads is exactly the counted bytes in its batch even while attached clients send uncounted input.
fn queue_input(queued: &Mutex<usize>, input: &mpsc::UnboundedSender<PtyInput>, data: Vec<u8>) -> MiniResult<()> {
    let mut q = lock(queued);
    if *q > 0 && *q + data.len() > MAX_QUEUED_INPUT {
        return Err(MiniError::new(
            ErrorCode::RateLimited,
            "the terminal is not reading its input yet; nothing was written, try again shortly",
        ));
    }
    let len = data.len();
    input
        .send(PtyInput::Data(data))
        .map_err(|_| MiniError::new(ErrorCode::Conflict, "the terminal session has ended"))?;
    *q += len;
    Ok(())
}

/// `first` and everything queued behind it, in order, with the [`queue_input`] bytes among them. The writer gives
/// them back with [`release_input`] once the batch is written, before it takes the next one.
fn take_batch(queued: &Mutex<usize>, first: PtyInput, input: &mut mpsc::UnboundedReceiver<PtyInput>) -> (Vec<PtyInput>, usize) {
    let q = lock(queued);
    let mut batch = vec![first];
    while let Ok(m) = input.try_recv() {
        batch.push(m);
    }
    (batch, *q)
}

fn release_input(queued: &Mutex<usize>, counted: usize) {
    let mut q = lock(queued);
    *q = q.saturating_sub(counted);
}

fn spawn_thread(name: &str, f: impl FnOnce() + Send + 'static) -> MiniResult<()> {
    std::thread::Builder::new()
        .name(name.into())
        .spawn(f)
        .map(|_| ())
        .map_err(|e| MiniError::internal(format!("could not start a helper thread: {e}")))
}

#[cfg(unix)]
pub(crate) fn signal_group(pid: u32, sig: i32) {
    // The child is a session leader (portable-pty calls setsid), so its pid is its process group id.
    unsafe {
        libc::kill(-(pid as i32), sig);
    }
}

/// The first executable named `name` on PATH (a bare name only: no slashes).
pub fn find_on_path(name: &str) -> Option<String> {
    if name.is_empty() || name.contains('/') || name.contains('\0') {
        return None;
    }
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(name)).find(|p| is_executable(p)).map(|p| p.to_string_lossy().into_owned())
}

fn is_executable(p: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        p.metadata().map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        p.is_file()
    }
}

fn shell_command(shell: Option<String>, args: Option<Vec<String>>) -> (String, Vec<String>) {
    let args = args.unwrap_or_else(|| {
        if cfg!(unix) && shell.is_none() {
            vec!["-l".into()]
        } else {
            Vec::new()
        }
    });
    (shell.unwrap_or_else(default_shell), args)
}

#[cfg(windows)]
pub fn default_shell() -> String {
    windows_shell(std::env::var("COMSPEC").ok())
}

#[cfg(any(windows, test))]
fn windows_shell(comspec: Option<String>) -> String {
    comspec
        .filter(|shell| Path::new(shell).is_file())
        .unwrap_or_else(|| "cmd.exe".into())
}

#[cfg(not(windows))]
pub fn default_shell() -> String {
    if let Ok(s) = std::env::var("SHELL") {
        if !s.is_empty() && Path::new(&s).is_file() {
            return s;
        }
    }
    for c in ["/bin/zsh", "/bin/bash", "/bin/sh"] {
        if Path::new(c).is_file() {
            return c.to_string();
        }
    }
    "/bin/sh".to_string()
}

// ------------------------------------------------------------------ capability

pub struct PtyCap;

fn id_arg(args: &Value) -> MiniResult<&str> {
    arg_str(args, "id")
}

fn dim(args: &Value, key: &str, default: u16) -> MiniResult<u16> {
    match opt_u64(args, key)? {
        None => Ok(default),
        Some(v) if (1..=1000).contains(&v) => Ok(v as u16),
        Some(_) => Err(MiniError::invalid(format!(
            "`{key}` must be between 1 and 1000"
        ))),
    }
}

fn check_owner(mgr: &PtyManager, call: &CapCall, id: &str) -> MiniResult<()> {
    match mgr.owner_of(id) {
        None => Err(MiniError::not_found("no such terminal session")),
        Some(Some(owner)) => match &call.app_id {
            Some(a) if *a != owner => {
                Err(MiniError::forbidden("that terminal belongs to another app"))
            }
            _ => Ok(()),
        },
        Some(None) => Ok(()),
    }
}

fn spawn_cwd(call: &CapCall) -> MiniResult<PathBuf> {
    let env = call.env.as_ref();
    let ctx = &call.context;
    let roots = Roots::from_constraints(&call.constraints, env, ctx, false)?;
    let requested = opt_str(&call.args, "cwd");
    let default = || {
        env.workspace_folder(ctx)
            .filter(|p| p.is_dir())
            .or_else(home_dir)
            .unwrap_or_else(|| PathBuf::from("/"))
    };
    let dir = match (&roots, requested) {
        (Some(r), Some(c)) => {
            let p = r.user_path(c, env, ctx)?;
            let (p, exists) = r.resolve(&p)?;
            if !exists {
                return Err(MiniError::not_found("that folder does not exist"));
            }
            p
        }
        (Some(r), None) => match env
            .workspace_folder(ctx)
            .and_then(|w| w.canonicalize().ok())
        {
            Some(w) if r.contains(&w) => w,
            _ => r.first().to_path_buf(),
        },
        (None, Some(c)) => {
            let p = expand(c, env, ctx)
                .ok_or_else(|| MiniError::invalid("this workspace has no folder"))?;
            if !p.is_absolute() {
                return Err(MiniError::invalid("`cwd` must be an absolute path"));
            }
            p
        }
        (None, None) => default(),
    };
    if !dir.is_dir() {
        return Err(MiniError::invalid("`cwd` is not a folder"));
    }
    Ok(dir)
}

fn env_pairs(args: &Value) -> MiniResult<Vec<(String, String)>> {
    let mut out = Vec::new();
    match args.get("env") {
        None | Some(Value::Null) => {}
        Some(Value::Object(m)) => {
            for (k, v) in m {
                let v = v
                    .as_str()
                    .ok_or_else(|| MiniError::invalid("`env` values must be strings"))?;
                if k.is_empty() || k.contains('=') || k.contains('\0') || v.contains('\0') {
                    return Err(MiniError::invalid("`env` has an invalid name or value"));
                }
                let up = k.to_ascii_uppercase();
                if up.starts_with("LD_") || up.starts_with("DYLD_") {
                    return Err(MiniError::forbidden("loader variables cannot be set"));
                }
                out.push((k.clone(), v.to_string()));
            }
        }
        Some(_) => return Err(MiniError::invalid("`env` must be an object")),
    }
    Ok(out)
}

impl Capability for PtyCap {
    fn id(&self) -> &'static str {
        "host.pty"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["spawn", "write", "resize", "kill", "list", "info", "rename", "update", "snapshot"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "spawn" | "write" => SideEffect::External,
            "kill" | "rename" | "update" => SideEffect::Local,
            _ => SideEffect::None,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let mgr = PtyManager::global();
            match call.op.as_str() {
                "spawn" => {
                    let cwd = spawn_cwd(&call)?;
                    // A profile's command may be a bare name (`htop`, `fish`): it is looked up on PATH like a shell would.
                    let shell = match opt_str(&call.args, "shell") {
                        Some(s) if Path::new(s).is_absolute() => Some(s.to_string()),
                        Some(s) => Some(find_on_path(s).ok_or_else(|| MiniError::invalid(format!("`{s}` was not found on PATH")))?),
                        None => None,
                    };
                    if let Some(s) = &shell {
                        if !Path::new(s).is_file() {
                            return Err(MiniError::invalid(
                                "`shell` must be the absolute path of an installed shell",
                            ));
                        }
                    }
                    let name = opt_str(&call.args, "name").map(String::from);
                    let args = match call.args.get("args") {
                        None | Some(Value::Null) => None,
                        Some(Value::Array(a)) => Some(
                            a.iter()
                                .map(|v| {
                                    v.as_str()
                                        .map(String::from)
                                        .ok_or_else(|| MiniError::invalid("`args` must be strings"))
                                })
                                .collect::<MiniResult<Vec<_>>>()?,
                        ),
                        Some(_) => return Err(MiniError::invalid("`args` must be a list")),
                    };
                    let opts = SpawnOptions {
                        cwd,
                        shell,
                        args,
                        cols: dim(&call.args, "cols", 80)?,
                        rows: dim(&call.args, "rows", 24)?,
                        env: env_pairs(&call.args)?,
                        owner: call.app_id.clone(),
                    };
                    let env = call.env.clone();
                    let profile = env.profile_dir();
                    let ticket = mgr.spawn_ticket(&profile);
                    // Set right after the spawn, in the same blocking step: a program would have to start and print
                    // its probe within microseconds to be missed, and a missed probe only means it does not report.
                    let program_status = call.args.get("programStatus").and_then(Value::as_bool).unwrap_or(false);
                    let info = blocking(move || {
                        let info = mgr.spawn_with_ticket(opts, env, profile, ticket)?;
                        if let (true, Some(id)) = (program_status, info["id"].as_str()) {
                            mgr.set_program_replies(id, true)?;
                        }
                        Ok(info)
                    })
                    .await?;
                    match (name, info["id"].as_str()) {
                        (Some(n), Some(id)) => json(mgr.rename(id, Some(&n))?),
                        _ => json(info),
                    }
                }
                "write" => {
                    let id = id_arg(&call.args)?;
                    check_owner(mgr, &call, id)?;
                    let data = arg_str(&call.args, "data")?;
                    let bytes = match opt_str(&call.args, "encoding").unwrap_or("utf8") {
                        "utf8" | "utf-8" => data.as_bytes().to_vec(),
                        "base64" => base64::engine::general_purpose::STANDARD
                            .decode(data)
                            .map_err(|_| MiniError::invalid("`data` is not valid base64"))?,
                        _ => {
                            return Err(MiniError::invalid(
                                "`encoding` must be \"utf8\" or \"base64\"",
                            ))
                        }
                    };
                    if bytes.len() > MAX_WRITE {
                        return Err(MiniError::invalid("`data` is larger than 1 MB"));
                    }
                    mgr.write(id, bytes)?;
                    json(json!({ "ok": true }))
                }
                "resize" => {
                    let id = id_arg(&call.args)?;
                    check_owner(mgr, &call, id)?;
                    mgr.resize(id, dim(&call.args, "cols", 0)?, dim(&call.args, "rows", 0)?)?;
                    json(json!({ "ok": true }))
                }
                "kill" => {
                    let id = id_arg(&call.args)?;
                    check_owner(mgr, &call, id)?;
                    mgr.close(id)?;
                    json(json!({ "ok": true }))
                }
                "list" => {
                    let sessions: Vec<Value> = mgr
                        .list()
                        .into_iter()
                        .filter(|s| {
                            let id = s["id"].as_str().unwrap_or("");
                            check_owner(mgr, &call, id).is_ok()
                        })
                        .collect();
                    json(json!({ "sessions": sessions }))
                }
                "info" => {
                    let id = id_arg(&call.args)?;
                    check_owner(mgr, &call, id)?;
                    json(mgr.info(id).ok_or_else(|| MiniError::not_found("no such terminal session"))?)
                }
                "rename" => {
                    let id = id_arg(&call.args)?;
                    check_owner(mgr, &call, id)?;
                    let name = match call.args.get("name") {
                        None | Some(Value::Null) => None,
                        Some(Value::String(s)) => Some(s.as_str()),
                        Some(_) => return Err(MiniError::invalid("`name` must be a string or null")),
                    };
                    json(mgr.rename(id, name)?)
                }
                "update" => {
                    let id = id_arg(&call.args)?;
                    check_owner(mgr, &call, id)?;
                    json(mgr.update_meta(id, opt_str(&call.args, "cwd"), opt_str(&call.args, "title"))?)
                }
                "snapshot" => {
                    let id = id_arg(&call.args)?;
                    check_owner(mgr, &call, id)?;
                    let raw = mgr.scrollback_snapshot(id).ok_or_else(|| MiniError::not_found("no such terminal session"))?;
                    let max = opt_u64(&call.args, "maxBytes")?.unwrap_or(SCROLLBACK_BYTES as u64).clamp(1, SCROLLBACK_BYTES as u64) as usize;
                    let truncated = raw.len() > max;
                    let tail = &raw[raw.len().saturating_sub(max)..];
                    json(json!({ "id": id, "text": strip_ansi(tail), "bytes": raw.len(), "truncated": truncated }))
                }
                other => Err(unknown_op("host.pty", other)),
            }
        })
    }
}

#[cfg(test)]
mod meta_tests {
    use super::*;
    use crate::testutil::*;

    #[test]
    fn osc_titles_folders_and_command_marks() {
        let mut sc = OscScanner::default();
        let ev = sc.feed(b"hi\x1b]0;vim main.rs\x07 \x1b]7;file://mac.local/Users/me/My%20Code\x1b\\\x07");
        assert_eq!(ev.title.as_deref(), Some("vim main.rs"));
        assert_eq!(ev.cwd.as_deref(), Some("/Users/me/My Code"));
        assert_eq!(ev.bells, 1);
        let ev = sc.feed(b"\x1b]133;A\x07$ \x1b]133;C\x07");
        assert!(ev.prompt && ev.command_start);
        let ev = sc.feed(b"\x1b]133;D;2\x07");
        assert_eq!(ev.command_end, Some(Some(2)));
        // Split across chunks, including right after the ESC.
        assert_eq!(sc.feed(b"out\x1b").title, None);
        assert_eq!(sc.feed(b"]2;par").title, None);
        assert_eq!(sc.feed(b"tial\x07").title.as_deref(), Some("partial"));
        // An over-long sequence is dropped without eating what follows.
        let mut long = b"\x1b]2;".to_vec();
        long.extend(std::iter::repeat(b'x').take(OSC_MAX * 2));
        long.extend(b"\x07\x1b]2;ok\x07");
        assert_eq!(sc.feed(&long).title.as_deref(), Some("ok"));
    }

    #[test]
    fn meta_folds_events() {
        let mut m = Meta { cwd: "/start".into(), ..Meta::default() };
        assert!(m.apply(&OscEvents { command_start: true, ..Default::default() }, 1));
        assert!(m.command_running);
        assert!(m.apply(&OscEvents { command_end: Some(Some(1)), cwd: Some("/x".into()), ..Default::default() }, 2));
        assert_eq!((m.last_exit_code, m.command_running, m.cwd.as_str()), (Some(1), false, "/x"));
        assert!(!m.apply(&OscEvents { bells: 2, ..Default::default() }, 3));
        assert_eq!(m.bells, 2);
        assert_eq!(osc7_path("file:///tmp/a%2Fb"), Some("/tmp/a/b".into()));
        assert_eq!(osc7_path("http://x/y"), None);
    }

    fn set(ev: &OscEvents) -> &ProgramStatus {
        match &ev.program {
            Some(ProgramReport::Set(p)) => p,
            other => panic!("expected a status, got {other:?}"),
        }
    }

    fn status(state: ProgramState) -> ProgramStatus {
        ProgramStatus { state, kind: None, app: None, progress: None, msg: None, at: 0 }
    }

    fn b64(text: &[u8]) -> String {
        base64::engine::general_purpose::STANDARD.encode(text)
    }

    #[test]
    fn osc_program_status_reports() {
        let mut sc = OscScanner::default();
        let ev = sc.feed(b"\x1b]7501;state=working:app=claude\x07");
        assert_eq!(*set(&ev), ProgramStatus { app: Some("claude".into()), ..status(ProgramState::Working) });
        assert!(!ev.program_query);
        // ST-terminated, with a kind and a progress.
        let ev = sc.feed(b"\x1b]7501;state=blocked:kind=permission:progress=40\x1b\\");
        let want = ProgramStatus { kind: Some(BlockKind::Permission), progress: Some(40), ..status(ProgramState::Blocked) };
        assert_eq!(*set(&ev), want);
        for (kind, want) in [("question", BlockKind::Question), ("auth", BlockKind::Auth)] {
            let ev = sc.feed(format!("\x1b]7501;state=blocked:kind={kind}\x07").as_bytes());
            assert_eq!(set(&ev).kind, Some(want));
        }
        for (state, want) in [("idle", ProgramState::Idle), ("done", ProgramState::Done), ("error", ProgramState::Error)] {
            let ev = sc.feed(format!("\x1b]7501;state={state}\x07").as_bytes());
            assert_eq!(*set(&ev), status(want));
        }
        // Keys and values are trimmed; a `title` and an unknown key are read past.
        let ev = sc.feed(format!("\x1b]7501; state = working : title={} : later=1 : msg={}\x07", b64(b"t"), b64(b"Running tests")).as_bytes());
        assert_eq!(*set(&ev), ProgramStatus { msg: Some("Running tests".into()), ..status(ProgramState::Working) });
        // Padding is optional.
        let unpadded = b64(b"hello").trim_end_matches('=').to_string();
        assert_ne!(unpadded, b64(b"hello"));
        let ev = sc.feed(format!("\x1b]7501;state=working:msg={unpadded}\x07").as_bytes());
        assert_eq!(set(&ev).msg.as_deref(), Some("hello"));
        // Split across three chunks.
        assert_eq!(sc.feed(b"out\x1b]75").program, None);
        assert_eq!(sc.feed(b"01;state=do").program, None);
        assert_eq!(*set(&sc.feed(b"ne:app=codex\x07")), ProgramStatus { app: Some("codex".into()), ..status(ProgramState::Done) });
        assert_eq!(sc.feed(b"\x1b]7501;state=clear\x07").program, Some(ProgramReport::Clear));
        // The probe, with and without spaces.
        for probe in [&b"\x1b]7501;?\x07"[..], b"\x1b]7501; ? \x1b\\"] {
            let ev = sc.feed(probe);
            assert!(ev.program_query);
            assert_eq!(ev.program, None);
        }
        // Two reports in one chunk: the last wins.
        let ev = sc.feed(b"\x1b]7501;state=working\x07text\x1b]7501;state=idle\x07");
        assert_eq!(*set(&ev), status(ProgramState::Idle));
    }

    #[test]
    fn osc_program_status_rejects() {
        let mut sc = OscScanner::default();
        let mut report = |body: &str| sc.feed(format!("\x1b]7501;{body}\x07").as_bytes());
        for body in ["", "app=claude", "state=", "state=thinking", "state=Working", "working", "?state=working"] {
            let ev = report(body);
            assert_eq!((ev.program, ev.program_query), (None, false), "{body:?}");
        }
        // A kind on a state that is not blocked, an unknown kind, and a progress on a finished state are dropped;
        // the report still applies.
        assert_eq!(*set(&report("state=working:kind=permission")), status(ProgramState::Working));
        assert_eq!(*set(&report("state=blocked:kind=network")), status(ProgramState::Blocked));
        assert_eq!(*set(&report("state=done:progress=40")), status(ProgramState::Done));
        for progress in ["101", "x", "", "+5", "-1", "4.5", "1000"] {
            assert_eq!(*set(&report(&format!("state=working:progress={progress}"))), status(ProgramState::Working), "{progress:?}");
        }
        assert_eq!(set(&report("state=working:progress=0")).progress, Some(0));
        assert_eq!(set(&report("state=working:progress=100")).progress, Some(100));
        let long_app = "a".repeat(PROGRAM_APP_MAX + 1);
        for app in ["my app", long_app.as_str(), "", "claude/code", "cl\u{e4}ude"] {
            assert_eq!(*set(&report(&format!("state=idle:app={app}"))), status(ProgramState::Idle), "{app:?}");
        }
        assert_eq!(set(&report(&format!("state=idle:app={}", "a".repeat(PROGRAM_APP_MAX)))).app.as_deref(), Some(&long_app[1..]));
        assert_eq!(set(&report("state=idle:app=Oh-My_pi.v2+x")).app.as_deref(), Some("Oh-My_pi.v2+x"));
        // A key that is not lowercase letters is skipped, not an error.
        assert_eq!(*set(&report("state=working:App=claude:x1=2:=3")), status(ProgramState::Working));
        // A child record is not the program itself: the whole report is ignored, wherever the `id` sits.
        for body in ["id=task/1:state=working", "state=working:id=", "state=clear:id=a"] {
            assert_eq!(report(body).program, None, "{body:?}");
        }
        // A `msg` that cannot be read discards its report.
        let over = "A".repeat(PROGRAM_MSG_B64_MAX + 4);
        for msg in ["***", b64(&[0xff, 0xfe]).as_str(), over.as_str()] {
            assert_eq!(report(&format!("state=working:msg={msg}")).program, None);
        }
        assert_eq!(set(&report(&format!("state=working:msg={}", "QUJD".repeat(PROGRAM_MSG_B64_MAX / 4)))).msg.as_ref().map(|m| m.chars().count()), Some(NAME_MAX));
        // Decoded text is cleaned like a title: no line break, no escape, no control character.
        let ev = report(&format!("state=working:msg={}", b64(b" rm -rf\r\n\x1b[31mred\x07 \t")));
        assert_eq!(set(&ev).msg.as_deref(), Some("rm -rf[31mred"));
        assert_eq!(*set(&report(&format!("state=working:msg={}", b64(b"\n\x1b")))), status(ProgramState::Working));
        assert_eq!(*set(&report("state=working:msg=")), status(ProgramState::Working));
        // An over-long report is dropped without eating what follows.
        let mut long = b"\x1b]7501;state=working:msg=".to_vec();
        long.extend(vec![b'A'; OSC_MAX * 2]);
        long.extend(b"\x07\x1b]7501;state=idle\x07");
        assert_eq!(*set(&sc.feed(&long)), status(ProgramState::Idle));
        // Titles, folders and command marks in the same chunk are read as before.
        let ev = sc.feed(b"\x1b]0;vim\x07\x1b]7501;state=working\x07\x1b]7;file://h/opt/x\x07\x1b]133;C\x07\x07");
        assert_eq!((ev.title.as_deref(), ev.cwd.as_deref(), ev.command_start, ev.bells), (Some("vim"), Some("/opt/x"), true, 1));
        assert_eq!(*set(&ev), status(ProgramState::Working));
    }

    #[test]
    fn osc_program_query_is_one_per_chunk() {
        let mut sc = OscScanner::default();
        let ev = sc.feed(&b"\x1b]7501;?\x07".repeat(1000));
        assert_eq!(ev, OscEvents { program_query: true, ..Default::default() });
    }

    #[test]
    fn meta_folds_program_status() {
        let report = |p: ProgramStatus| OscEvents { program: Some(ProgramReport::Set(p)), ..Default::default() };
        let working = || status(ProgramState::Working);
        let mut m = Meta::default();
        assert!(m.apply(&report(working()), 10));
        assert_eq!(m.program, Some(ProgramStatus { at: 10, ..working() }));
        assert_eq!(m.program_seen_at, 10);
        // The same report again: nothing a list shows changed, and `at` still says when it started, but the
        // program was heard from again, so output up to now is not "more output since it said so".
        assert!(!m.apply(&report(working()), 20));
        assert_eq!(m.program.as_ref().map(|p| p.at), Some(10));
        assert_eq!(m.program_seen_at, 20);
        // Output with no report leaves both alone.
        assert!(!m.apply(&OscEvents::default(), 25));
        assert_eq!(m.program.as_ref().map(|p| p.at), Some(10));
        assert_eq!(m.program_seen_at, 20);
        // A new note or progress is a change, but not a new state.
        assert!(m.apply(&report(ProgramStatus { msg: Some("tests".into()), ..working() }), 30));
        assert!(m.apply(&report(ProgramStatus { msg: Some("tests".into()), progress: Some(5), ..working() }), 31));
        assert_eq!(m.program.as_ref().map(|p| (p.at, p.msg.as_deref(), p.progress)), Some((10, Some("tests"), Some(5))));
        // A new state, or a new kind of the same state, restamps.
        assert!(m.apply(&report(status(ProgramState::Blocked)), 40));
        assert_eq!(m.program, Some(ProgramStatus { at: 40, ..status(ProgramState::Blocked) }));
        assert!(m.apply(&report(ProgramStatus { kind: Some(BlockKind::Auth), ..status(ProgramState::Blocked) }), 50));
        assert_eq!(m.program.as_ref().map(|p| p.at), Some(50));
        assert!(m.apply(&OscEvents { program: Some(ProgramReport::Clear), ..Default::default() }, 60));
        assert_eq!(m.program, None);
        assert!(!m.apply(&OscEvents { program: Some(ProgramReport::Clear), ..Default::default() }, 61));
        // The shell is back: whatever reported has exited.
        m.apply(&report(working()), 70);
        assert!(m.apply(&OscEvents { prompt: true, ..Default::default() }, 71));
        assert_eq!(m.program, None);
        m.apply(&report(working()), 80);
        assert!(m.apply(&OscEvents { command_end: Some(None), ..Default::default() }, 81));
        assert_eq!(m.program, None);
        // The prompt wins over a report that came in the same chunk, whichever was printed first.
        m.apply(&report(working()), 90);
        m.apply(&OscEvents { prompt: true, ..report(status(ProgramState::Done)) }, 91);
        assert_eq!(m.program, None);
        assert!(!m.apply(&OscEvents { prompt: true, ..report(working()) }, 92));
        assert_eq!(m.program, None);
        // A command starting is not the shell coming back.
        assert!(m.apply(&OscEvents { command_start: true, ..report(working()) }, 93));
        assert_eq!(m.program.as_ref().map(|p| p.at), Some(93));
    }

    #[test]
    fn meta_saw_marks() {
        for mark in [
            OscEvents { prompt: true, ..Default::default() },
            OscEvents { command_start: true, ..Default::default() },
            OscEvents { command_end: Some(None), ..Default::default() },
        ] {
            let mut m = Meta::default();
            assert!(!m.saw_marks);
            // Without marks the host cannot tell a prompt from a running program, so it never claims one.
            m.apply(&OscEvents { title: Some("zsh".into()), bells: 1, ..Default::default() }, 1);
            assert!(!m.saw_marks && !m.at_prompt());
            m.apply(&mark, 2);
            assert!(m.saw_marks, "{mark:?}");
            assert_eq!(m.at_prompt(), !mark.command_start);
            m.apply(&OscEvents::default(), 3);
            assert!(m.saw_marks);
        }
    }

    #[test]
    fn program_reply_only_when_asked() {
        let reply = program_reply(true, true, false, PROGRAM_REPLY_MIN_MS).expect("a reply");
        assert!(reply.starts_with(b"\x1b]7501;?"));
        assert!(reply.ends_with(b"\x1b\\"));
        assert_eq!(program_reply(true, true, false, i64::MAX), Some(reply));
        assert_eq!(program_reply(true, false, false, i64::MAX), None, "the session did not ask for answers");
        assert_eq!(program_reply(false, true, false, i64::MAX), None, "nothing asked");
        assert_eq!(program_reply(true, true, true, i64::MAX), None, "the shell is at its prompt");
        assert_eq!(program_reply(true, true, false, PROGRAM_REPLY_MIN_MS - 1), None, "answered a moment ago");
        assert_eq!(program_reply(true, true, false, -1), None);
    }

    #[test]
    fn program_reply_has_no_line_ending() {
        let r = PROGRAM_STATUS_REPLY;
        assert!(!r.contains(&b'\r') && !r.contains(&b'\n'));
        let (first, last) = (0, r.len() - 2);
        assert_eq!((r[first], r[last], r[last + 1]), (0x1b, 0x1b, b'\\'));
        for (i, b) in r.iter().enumerate() {
            assert!(i == first || i == last || (0x20..0x7f).contains(b), "byte {b:#04x} at {i}");
        }
        // It names exactly the states and kinds the scanner reads.
        let text = std::str::from_utf8(&r[2..last]).unwrap();
        let lists: Vec<&str> = text.strip_prefix("7501;?:").unwrap().split(':').collect();
        let (states, kinds) = (lists[0].strip_prefix("states=").unwrap(), lists[1].strip_prefix("kinds=").unwrap());
        assert_eq!(lists.len(), 2);
        assert!(states.split(',').all(|s| ProgramState::parse(s).is_some_and(|p| p.wire() == s)));
        assert!(kinds.split(',').all(|k| BlockKind::parse(k).is_some_and(|p| p.wire() == k)));
        assert_eq!((states.split(',').count(), kinds.split(',').count()), (5, 3));
    }

    #[test]
    fn strip_ansi_keeps_text() {
        let t = strip_ansi(b"\x1b[1;32mok\x1b[0m done\r\nprogress 10%\rprogress 100%\n\x1b]0;t\x07end\x08D");
        assert_eq!(t, "ok done\nprogress 100%\nenD");
    }

    #[test]
    fn default_shell_arguments_and_profile_overrides() {
        let (shell, args) = shell_command(None, None);
        assert_eq!(shell, default_shell());
        #[cfg(unix)]
        assert_eq!(args, ["-l"]);
        #[cfg(windows)]
        assert!(args.is_empty());

        let profile_args = vec!["one argument with spaces".into()];
        assert_eq!(shell_command(None, Some(profile_args.clone())).1, profile_args);
        assert!(shell_command(Some("custom".into()), None).1.is_empty());
        assert_eq!(
            shell_command(Some("custom".into()), Some(profile_args.clone())),
            ("custom".into(), profile_args)
        );
    }

    #[test]
    fn windows_shell_uses_comspec_if_it_names_a_file() {
        let executable = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        assert_eq!(windows_shell(Some(executable.clone())), executable);
        assert_eq!(windows_shell(None), "cmd.exe");
        assert_eq!(windows_shell(Some(String::new())), "cmd.exe");
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing.exe").to_string_lossy().into_owned();
        assert_eq!(windows_shell(Some(missing)), "cmd.exe");
    }

    #[test]
    fn find_on_path_only_takes_bare_names() {
        assert!(find_on_path("sh").is_some());
        assert_eq!(find_on_path("/bin/sh"), None);
        assert_eq!(find_on_path("no-such-command-here-123"), None);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn profile_shutdown_rejects_a_spawn_queued_before_shutdown() {
        let env = FakeEnv::temp();
        let profile = env.profile_dir();
        let mgr = PtyManager::new();
        let queued = mgr.spawn_ticket(&profile);
        assert!(mgr.shutdown_profile(&profile).await);

        let opts = SpawnOptions {
            cwd: profile.clone(),
            shell: Some("/bin/sh".into()),
            args: Some(vec!["-c".into(), "exit 0".into()]),
            cols: 80,
            rows: 24,
            env: vec![],
            owner: None,
        };
        let error = mgr
            .spawn_with_ticket(opts, env, profile.clone(), queued)
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::Conflict);
        assert!(mgr.list().is_empty());
        assert!(!mgr.spawn_ticket(&profile).load(Ordering::SeqCst));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn process_exit_event_does_not_end_a_stream_still_flushing() {
        let env = FakeEnv::temp();
        let mgr = PtyManager::new();
        let script = "stty -echo; printf ready; IFS= read -r line; printf tail; exit 7";
        let info = mgr
            .spawn(
                SpawnOptions {
                    cwd: std::env::temp_dir(),
                    shell: Some("/bin/sh".into()),
                    args: Some(vec!["-c".into(), script.into()]),
                    cols: 80,
                    rows: 24,
                    env: vec![],
                    owner: None,
                },
                env.clone(),
            )
            .unwrap();
        let id = info["id"].as_str().unwrap();
        let (input, mut output, mut ready) = mgr.attach(id).unwrap();
        let timeout = Duration::from_secs(5);
        while ready.len() < b"ready".len() {
            ready.extend(tokio::time::timeout(timeout, output.recv()).await.unwrap().unwrap());
        }
        assert_eq!(ready, b"ready");

        let session = mgr.get(id).unwrap();
        {
            // Hold back publication of the tail until the waiter has emitted the process event.
            let _scrollback = lock(&session.scrollback);
            input.send(PtyInput::Data(b"\n".to_vec())).unwrap();
            assert_eq!(env.wait_event("pty.exit", timeout).unwrap().payload["exitCode"], 7);
            assert_eq!(output.try_recv(), Err(broadcast::error::TryRecvError::Empty));
        }

        let mut tail = Vec::new();
        loop {
            let chunk = tokio::time::timeout(timeout, output.recv()).await.unwrap().unwrap();
            if chunk.is_empty() {
                break;
            }
            tail.extend(chunk);
        }
        assert_eq!(tail, b"tail");
    }

    #[test]
    fn queued_input_is_bounded_whole_and_in_order() {
        let (tx, mut rx) = mpsc::unbounded_channel::<PtyInput>();
        let queued = Mutex::new(0);
        let chunk = |b: u8| vec![b; MAX_WRITE];
        for b in 1..=4 {
            queue_input(&queued, &tx, chunk(b)).unwrap();
        }
        assert_eq!(*lock(&queued), MAX_QUEUED_INPUT);
        // Over the bound: refused whole, nothing queued, and the error says so.
        let e = queue_input(&queued, &tx, vec![9]).unwrap_err();
        assert_eq!(e.code, ErrorCode::RateLimited);
        assert_eq!(*lock(&queued), MAX_QUEUED_INPUT);

        // An attached client's input is not counted but keeps its place in line.
        tx.send(PtyInput::Resize { cols: 100, rows: 30 }).unwrap();
        let first = rx.try_recv().unwrap();
        let (batch, counted) = take_batch(&queued, first, &mut rx);
        assert_eq!(counted, MAX_QUEUED_INPUT);
        let order: Vec<u8> = batch
            .iter()
            .map(|m| match m {
                PtyInput::Data(d) => d[0],
                PtyInput::Resize { .. } => 0,
            })
            .collect();
        assert_eq!(order, [1, 2, 3, 4, 0]);
        // Still counted while the writer works on the batch; free once it is written.
        assert!(queue_input(&queued, &tx, vec![9]).is_err());
        release_input(&queued, counted);
        assert_eq!(*lock(&queued), 0);
        // A single write larger than the bound still goes through when nothing is waiting.
        queue_input(&queued, &tx, vec![7; MAX_QUEUED_INPUT + 1]).unwrap();
    }

    /// A shell that stops itself before reading: writes queue up to the bound, the next is refused, and once the
    /// program reads again every accepted byte arrives and the bound frees up. No runtime, so the writer is a thread.
    #[cfg(unix)]
    #[test]
    fn writes_to_a_stopped_terminal_back_off_and_lose_nothing() {
        let env = FakeEnv::temp();
        let mgr = PtyManager::new();
        let total = MAX_QUEUED_INPUT;
        let script = format!("stty raw -echo; printf R; kill -STOP $$; head -c {total} | wc -c; sleep 5");
        let info = mgr
            .spawn(
                SpawnOptions {
                    cwd: std::env::temp_dir(),
                    shell: Some("/bin/sh".into()),
                    args: Some(vec!["-c".into(), script]),
                    cols: 80,
                    rows: 24,
                    env: vec![],
                    owner: None,
                },
                env,
            )
            .unwrap();
        let id = info["id"].as_str().unwrap().to_string();
        let pid = info["pid"].as_i64().unwrap() as libc::pid_t;
        let end = std::time::Instant::now() + Duration::from_secs(10);
        let wait_for = |text: &str| {
            while !mgr.scrollback_text(&id).unwrap().contains(text) {
                assert!(std::time::Instant::now() < end, "no {text:?} from the terminal");
                std::thread::sleep(Duration::from_millis(10));
            }
        };
        wait_for("R");

        for b in 0..(total / MAX_WRITE) {
            mgr.write(&id, vec![b'a' + b as u8; MAX_WRITE]).unwrap();
        }
        let e = mgr.write(&id, b"x".to_vec()).unwrap_err();
        assert_eq!(e.code, ErrorCode::RateLimited);

        unsafe { libc::kill(pid, libc::SIGCONT) };
        wait_for(&total.to_string());
        let session = mgr.get(&id).unwrap();
        while *lock(&session.queued_input) != 0 {
            assert!(std::time::Instant::now() < end, "queue never drained");
            std::thread::sleep(Duration::from_millis(10));
        }
        mgr.write(&id, b"x".to_vec()).unwrap();
        let _ = mgr.kill(&id);
    }

    #[tokio::test]
    async fn live_metadata_rename_and_snapshot() {
        let env = FakeEnv::temp();
        let mgr = PtyManager::new();
        let info = mgr
            .spawn(
                SpawnOptions {
                    cwd: std::env::temp_dir(),
                    shell: Some("/bin/sh".into()),
                    args: Some(vec!["-c".into(), "printf '\\033]2;build\\007\\033]7;file://h/opt/x\\007\\033]133;D;3\\007\\033[31mred\\033[0m\\n'; sleep 0.3".into()]),
                    cols: 80,
                    rows: 24,
                    env: vec![],
                    owner: None,
                },
                env,
            )
            .unwrap();
        let id = info["id"].as_str().unwrap().to_string();
        assert!(info["title"].is_null());
        let end = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while mgr.meta(&id).unwrap().last_exit_code.is_none() {
            assert!(std::time::Instant::now() < end, "no metadata");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        let i = mgr.info(&id).unwrap();
        assert_eq!(i["oscTitle"], "build");
        assert_eq!(i["cwd"], "/opt/x");
        assert_eq!(i["lastExitCode"], 3);
        assert!(i["startCwd"].as_str().is_some());
        let r = mgr.rename(&id, Some("  my\u{7} shell ")).unwrap();
        assert_eq!(r["title"], "my shell");
        assert_eq!(mgr.rename(&id, Some("")).unwrap()["customName"], Value::Null);
        assert!(mgr.update_meta(&id, Some("relative"), None).is_err());
        assert_eq!(mgr.update_meta(&id, Some("/srv"), Some("t2")).unwrap()["cwd"], "/srv");
        assert!(mgr.scrollback_text(&id).unwrap().contains("red"));
        assert!(!mgr.scrollback_text(&id).unwrap().contains("\x1b"));
        let _ = mgr.kill(&id);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn live_program_status_is_read_from_output() {
        let env = FakeEnv::temp();
        let mgr = PtyManager::new();
        let info = mgr
            .spawn(
                SpawnOptions {
                    cwd: std::env::temp_dir(),
                    shell: Some("/bin/sh".into()),
                    args: Some(vec!["-c".into(), "printf '\\033]7501;state=working:app=codex:progress=7\\007'; sleep 5".into()]),
                    cols: 80,
                    rows: 24,
                    env: vec![],
                    owner: None,
                },
                env,
            )
            .unwrap();
        let id = info["id"].as_str().unwrap().to_string();
        assert!(info["program"].is_null());
        let started = now_ms();
        let end = std::time::Instant::now() + Duration::from_secs(5);
        while mgr.meta(&id).unwrap().program.is_none() {
            assert!(std::time::Instant::now() < end, "no program status");
            std::thread::sleep(Duration::from_millis(10));
        }
        let p = mgr.info(&id).unwrap()["program"].clone();
        assert_eq!((&p["state"], &p["app"], &p["progress"]), (&json!("working"), &json!("codex"), &json!(7)));
        assert!(p["kind"].is_null() && p["msg"].is_null());
        assert!((started - 5000..=now_ms()).contains(&p["at"].as_i64().unwrap()), "{p}");
        // `seen` is when it last said so; a first report is both.
        assert_eq!(p["seen"], p["at"]);
        assert_eq!(p.as_object().unwrap().len(), 7);
        assert!(mgr.set_program_replies("nope", true).is_err());
        let _ = mgr.kill(&id);
    }
}
