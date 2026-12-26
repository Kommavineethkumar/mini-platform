//! `host.pty` — pseudo-terminal sessions, plus the global [`PtyManager`] the host's WebSocket bridge attaches to.
//!
//! Threads per session (all block in the kernel, none poll): a reader (pty → coalescing pipe), a flusher
//! (pipe → scrollback + broadcast, honouring client flow control, see [`crate::pty_stream`]), a writer
//! (mpsc → pty, also applies resizes) and a waiter (reaps the child, emits `pty.exit`).
use crate::agent_cli::{parse_patterns, UserPattern};
use crate::agent_status::{self, Mark, Step, Tracker};
use crate::fg_proc::{self, Foreground};
use crate::pty_stream::{FlowClient, FlowGate, Pipe, Replay, Scrollback, FLOW_HIGH, FLOW_LOW, FLOW_STALL, FLUSH_MAX, FLUSH_WINDOW, PENDING_MAX, READ_BUF};
use crate::repo_head::{repo_head, RepoHead};
use crate::roots::{expand, no_base_folder, Roots};
use crate::shell_integration::BootstrapDir;
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock, Weak};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, mpsc};

/// Output kept per session for reattach replay. 1 MiB holds roughly a long
/// build log, so a window that reattaches to a shell still running in this
/// process (a closed and reopened window) shows it.
///
/// What this is not: shells still end when Mini quits (shutdown kills every
/// session), so this does not make a shell survive quitting. And the terminal
/// app's view keeps only its own `scrollback` lines (5000 by default, about
/// 400 KiB at 80 columns), so at the default setting part of a full replay is
/// dropped by the view. The most held is `MAX_RUNNING` sessions of this size
/// (an upper bound from these two constants, not a measurement); a client is
/// sent it as one snapshot message on attach.
pub const SCROLLBACK_BYTES: usize = 1024 * 1024;
pub const MAX_FINISHED: usize = 8;
/// The subcommand of the desktop binary that is the detached terminal host (`mini pty-host <folder>`).
pub const HELPER_SUBCOMMAND: &str = "pty-host";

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
    /// When the last command the shell reported started, and when it ended (ms since the epoch). A window that opens on
    /// a session later reads both here: the replayed marks do not say when. The end is `None` while it runs.
    pub command_started_at: Option<i64>,
    pub command_ended_at: Option<i64>,
    /// How many commands the shell has reported finished (OSC 133;D). A caller that typed a command compares this with
    /// the count it saw before, which tells a new finish from the previous command's leftover exit code.
    pub commands_ended: u64,
    /// The shell has sent at least one OSC 133 mark, so `command_running` and `commands_ended` can be trusted.
    pub integrated: bool,
}

/// Most bytes of an unfinished escape sequence carried over to the next chunk.
const OSC_MAX: usize = 4096;
/// Mini's own sequences (OSC 7771) carry a base64 payload of up to 8 KiB decoded, so they may run longer.
const PRIVATE_OSC_MAX: usize = 16 * 1024;
const PRIVATE_OSC_PREFIX: &[u8] = b"7771;";
const NAME_MAX: usize = 200;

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
    /// What the agent tracker follows, in the order it arrived (see [`agent_status`]).
    pub marks: Vec<Mark>,
    /// The exit code of each OSC 133;D in this chunk, in order (one per [`Mark::CommandEnd`] in `marks`).
    pub exit_codes: Vec<Option<i32>>,
}

impl OscScanner {
    fn carry_max(&self) -> usize {
        if self.pending.starts_with(PRIVATE_OSC_PREFIX) { PRIVATE_OSC_MAX } else { OSC_MAX }
    }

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
                } else if self.pending.len() < self.carry_max() {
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
                Some("A") => { ev.prompt = true; ev.marks.push(Mark::Prompt); }
                Some("C") => { ev.command_start = true; ev.marks.push(Mark::CommandStart); }
                Some("D") => {
                    let code = parts.next().and_then(|c| c.trim().parse().ok());
                    ev.command_end = Some(code);
                    ev.exit_codes.push(code);
                    ev.marks.push(Mark::CommandEnd);
                }
                _ => {}
            }
        }
        agent_status::OSC_PRIVATE => ev.marks.extend(agent_status::private_mark(rest)),
        "9" => ev.marks.extend(agent_status::osc9_mark(rest)),
        "777" => ev.marks.extend(agent_status::osc777_mark(rest)),
        _ => {}
    }
}

impl Meta {
    /// Fold what a chunk of output reported into the session's metadata. True when something a list shows changed.
    pub fn apply(&mut self, ev: &OscEvents, now: i64) -> bool {
        self.last_output_at = now;
        self.bells += ev.bells;
        let mut changed = false;
        if !self.integrated && (ev.prompt || ev.command_start || ev.command_end.is_some()) {
            self.integrated = true;
            changed = true;
        }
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
            self.command_started_at = Some(now);
            self.command_ended_at = None;
            changed = true;
        }
        if let Some(code) = ev.command_end {
            self.commands_ended += 1;
            changed = true;
            if self.command_running {
                self.command_ended_at = Some(now);
            }
            if self.command_running || self.last_exit_code != code {
                self.command_running = false;
                self.last_exit_code = code;
                changed = true;
            }
        }
        if ev.prompt && self.command_running {
            self.command_running = false;
            self.command_ended_at = Some(now);
            changed = true;
        }
        changed
    }
}

/// One command the shell ran and finished, for the `pty.command` event. `command` is `None` when the shell's own
/// history did not keep the line (OSC 7771;nokeep): it is never handed to anything that keeps a history.
#[derive(Debug, PartialEq)]
pub struct Finished {
    pub command: Option<String>,
    pub exit_code: Option<i32>,
    /// The folder the command started in.
    pub cwd: String,
}

/// Follows a session's marks into finished commands: the text the shell named (OSC 7771;cmd), then the start (OSC
/// 133;C), then the end with its exit code (OSC 133;D). A command the shell did not name, or that never reports an
/// end, is not a finished command.
#[derive(Default)]
pub struct CommandLog {
    /// Named, not started yet: its text, whether it may be kept.
    next: Option<(String, bool)>,
    /// Started: its text if it may be kept, and the folder it started in.
    running: Option<(Option<String>, String)>,
    /// Between a start mark and an end mark, named or not.
    started: bool,
}

impl CommandLog {
    /// Fold one chunk's events. `cwd` is the session's folder as it was before this chunk (a command starts in the
    /// folder of the prompt before it, even when the chunk that starts it also reports a new one).
    pub fn feed(&mut self, ev: &OscEvents, cwd: &str) -> Vec<Finished> {
        let mut out = Vec::new();
        let mut codes = ev.exit_codes.iter();
        for mark in &ev.marks {
            match mark {
                Mark::CommandText(text) => {
                    if self.started && self.running.is_none() {
                        // The prompt's own start mark came before ours named the command.
                        self.running = Some((Some(text.clone()), cwd.to_string()));
                    } else {
                        self.next = Some((text.clone(), true));
                    }
                }
                Mark::NoKeep => {
                    if let Some(next) = self.next.as_mut() {
                        next.1 = false;
                    } else if let Some(running) = self.running.as_mut() {
                        running.0 = None;
                    }
                }
                Mark::CommandStart => {
                    if let Some((text, keep)) = self.next.take() {
                        self.running = Some((keep.then_some(text), cwd.to_string()));
                    }
                    self.started = true;
                }
                Mark::CommandEnd => {
                    let exit_code = codes.next().copied().flatten();
                    if let Some((command, cwd)) = self.running.take() {
                        out.push(Finished { command, exit_code, cwd });
                    }
                    self.started = false;
                }
                Mark::Prompt => {
                    // A prompt with no end mark before it: the command's end was never reported.
                    self.running = None;
                    self.started = false;
                }
                Mark::Alias(_) | Mark::Agent(_) | Mark::Notify(_) => {}
            }
        }
        out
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
    /// The running command and the coding agent it started, if any. In memory only, like the scrollback.
    agent: Mutex<Tracker>,
    flow: Arc<FlowGate>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    /// The pty master, shared with the writer task, which closes it when the session ends (`None` from then on).
    master: SharedMaster,
    /// The foreground program as last read, and when.
    foreground: Mutex<(Option<Instant>, Option<Foreground>)>,
    /// The project its folder is in, as last read (see [`Session::repo`]).
    repo: Arc<(Mutex<RepoLook>, Condvar)>,
    /// The detached terminal host this session lives in, if any (see [`crate::pty_host`]).
    remote: Option<RemoteHandle>,
    /// Lets go of the host's connection without ending the session (set for sessions that live in the host).
    detach: Option<Box<dyn Fn() + Send + Sync>>,
}

#[cfg(unix)]
type RemoteHandle = Arc<crate::pty_remote::Remote>;
#[cfg(not(unix))]
type RemoteHandle = std::convert::Infallible;

/// What a session is made of besides its streams.
struct Link {
    pid: Option<u32>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    master: SharedMaster,
    remote: Option<RemoteHandle>,
    detach: Option<Box<dyn Fn() + Send + Sync>>,
}

/// The byte streams of a session and the wait for its end (its exit code).
struct Io {
    reader: Box<dyn Read + Send>,
    writer: Box<dyn Write + Send>,
    wait: Box<dyn FnOnce() -> i32 + Send>,
}

struct SessionInit {
    id: String,
    owner: Option<String>,
    profile: PathBuf,
    cwd: String,
    shell: String,
    started_at: i64,
    size: (u16, u16),
    meta: Meta,
    patterns: Vec<UserPattern>,
}

struct Chans {
    in_rx: mpsc::UnboundedReceiver<PtyInput>,
    out_tx: broadcast::Sender<Vec<u8>>,
}

/// A killer for a session that lives in the detached host: the shell is this user's child, so the signal reaches it.
#[derive(Debug)]
struct PidKiller(Option<u32>);

impl ChildKiller for PidKiller {
    fn kill(&mut self) -> std::io::Result<()> {
        #[cfg(unix)]
        if let Some(pid) = self.0 {
            signal_group(pid, libc::SIGKILL);
        }
        Ok(())
    }

    fn clone_killer(&self) -> Box<dyn ChildKiller + Send + Sync> {
        Box::new(PidKiller(self.0))
    }
}

/// What happens to a profile's shells when Mini quits. Stored per profile (`keep-shells` in its folder).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeepMode {
    /// Shells end with Mini.
    Off,
    /// Shells live in the detached host; Mini asks at each quit whether to keep them.
    Ask,
    /// Shells live in the detached host and are kept.
    On,
}

impl KeepMode {
    pub fn as_str(self) -> &'static str {
        match self {
            KeepMode::Off => "off",
            KeepMode::Ask => "ask",
            KeepMode::On => "on",
        }
    }
    pub fn parse(s: &str) -> Option<KeepMode> {
        match s {
            "off" => Some(KeepMode::Off),
            "ask" => Some(KeepMode::Ask),
            "on" => Some(KeepMode::On),
            _ => None,
        }
    }
}

/// The person chose, at the quit prompt, to end the shells this once.
static END_ON_QUIT: AtomicBool = AtomicBool::new(false);

/// Called by the desktop when the quit prompt was answered "end them": the next [`PtyManager::shutdown_profile`] kills
/// the detached shells too.
pub fn end_shells_on_quit() {
    END_ON_QUIT.store(true, Ordering::SeqCst);
}

#[cfg(test)]
pub(crate) fn reset_end_shells_on_quit_for_tests() {
    END_ON_QUIT.store(false, Ordering::SeqCst);
}

/// The profile's keep-shells setting; always `Off` where there is no detached host (not Unix).
pub fn keep_mode(profile: &Path) -> KeepMode {
    #[cfg(unix)]
    {
        crate::pty_remote::keep_mode(profile)
    }
    #[cfg(not(unix))]
    {
        let _ = profile;
        KeepMode::Off
    }
}

/// Change the setting. It applies to shells opened from now on (a shell already running in Mini stays in Mini).
pub fn set_keep_mode(profile: &Path, mode: KeepMode) -> std::io::Result<()> {
    #[cfg(unix)]
    {
        crate::pty_remote::set_keep_mode(profile, mode)
    }
    #[cfg(not(unix))]
    {
        let _ = (profile, mode);
        Err(std::io::Error::new(std::io::ErrorKind::Unsupported, "terminals cannot outlive Mini on this system"))
    }
}

fn keep_shells(profile: &Path) -> bool {
    keep_mode(profile) != KeepMode::Off
}

/// Does a quit end the detached shells (the person said so at the prompt)?
fn keep_at_quit(profile: &Path) -> bool {
    keep_shells(profile) && !END_ON_QUIT.load(Ordering::SeqCst)
}

/// The detached host for `profile` when "keep shells" is on and this build has one to start.
#[cfg(unix)]
fn detached_host(profile: &Path) -> Option<RemoteHandle> {
    if !crate::pty_remote::keep_shells(profile) {
        return None;
    }
    let host = crate::pty_remote::Remote::for_profile(profile)?;
    match host.ensure() {
        Ok(()) => Some(Arc::new(host)),
        Err(e) => {
            tracing::warn!("terminal host unavailable, keeping shells in Mini only: {e}");
            None
        }
    }
}

#[cfg(not(unix))]
fn detached_host(_profile: &Path) -> Option<RemoteHandle> {
    None
}

/// Attach to session `id` in the host: its link and streams. The replay of what the host kept arrives first.
#[cfg(unix)]
fn remote_link(host: &RemoteHandle, id: &str, pid: Option<u32>) -> Result<(Link, Io), String> {
    let (stream, _) = host.attach(id)?;
    let (tx, rx) = std::sync::mpsc::channel::<i32>();
    let writer = stream.try_clone().map_err(|e| e.to_string())?;
    let closer = stream.try_clone().map_err(|e| e.to_string())?;
    Ok((
        Link {
            pid,
            killer: Box::new(PidKiller(pid)),
            master: Arc::new(Mutex::new(None)),
            remote: Some(host.clone()),
            detach: Some(Box::new(move || {
                let _ = closer.shutdown(std::net::Shutdown::Both);
            })),
        },
        Io {
            reader: Box::new(crate::pty_remote::StreamReader::new(stream, tx)),
            writer: Box::new(crate::pty_remote::StreamWriter(writer)),
            wait: Box::new(move || rx.recv().unwrap_or(-1)),
        },
    ))
}

impl Session {
    fn new(init: SessionInit, link: Link) -> (Session, Chans) {
        let (in_tx, in_rx) = mpsc::unbounded_channel::<PtyInput>();
        let (out_tx, _) = broadcast::channel::<Vec<u8>>(256);
        let mut tracker = Tracker::default();
        tracker.set_patterns(init.patterns);
        let session = Session {
            id: init.id,
            owner: init.owner,
            profile: init.profile,
            cwd: init.cwd,
            shell: init.shell,
            pid: link.pid,
            started_at: init.started_at,
            size: Mutex::new(init.size),
            state: Mutex::new(State::default()),
            exited: AtomicBool::new(false),
            input: in_tx,
            queued_input: Mutex::new(0),
            out: out_tx.downgrade(),
            scrollback: Mutex::new(Scrollback::default()),
            meta: Mutex::new(init.meta),
            agent: Mutex::new(tracker),
            flow: Arc::new(FlowGate::default()),
            killer: Mutex::new(link.killer),
            master: link.master,
            foreground: Mutex::new((None, None)),
            repo: Arc::default(),
            remote: link.remote,
            detach: link.detach,
        };
        (session, Chans { in_rx, out_tx })
    }

    /// Tell the host what a returning Mini needs to know about this session (best effort, off the caller's thread).
    fn push_meta(&self) {
        #[cfg(unix)]
        if let Some(host) = self.remote.clone() {
            let m = lock(&self.meta).clone();
            let meta = json!({
                "startedAt": self.started_at, "startCwd": self.cwd, "shell": self.shell,
                "cwd": m.cwd, "title": m.title, "customName": m.custom_name,
            });
            let id = self.id.clone();
            let _ = std::thread::Builder::new().name("pty-meta".into()).spawn(move || {
                let _ = host.call(&crate::pty_host::Req::SetMeta { id, meta });
            });
        }
    }
}

type SharedMaster = Arc<Mutex<Option<Box<dyn MasterPty + Send>>>>;

/// How long a read of the foreground program is reused. Callers ask on every list refresh; the OS is asked at most this often.
const FOREGROUND_TTL: Duration = Duration::from_millis(250);
/// The same for the project a folder is in. A new folder and a command that ended are looked at at once.
const REPO_TTL: Duration = Duration::from_secs(1);
/// How long a list waits for that. A folder on a disk that does not answer costs a list this once, not its rows.
const REPO_WAIT: Duration = Duration::from_millis(60);

/// What was read of a session's project, and for what: the folder and how many commands had ended there.
#[derive(Default)]
struct RepoLook {
    of: Option<(String, u64, Instant)>,
    repo: Option<RepoHead>,
    /// The folder a thread is reading about, and since when.
    busy: Option<(String, Instant)>,
}

impl Session {
    /// The program in the terminal's foreground when it is not the shell (a prompt shows `None`), reading the OS at most
    /// every [`FOREGROUND_TTL`]. `None` as well once the session ended or where the platform cannot say.
    #[cfg(unix)]
    fn group_leader(&self) -> Option<i32> {
        if let Some(host) = &self.remote {
            let r = host.call(&crate::pty_host::Req::Pgid { id: self.id.clone() }).ok()?;
            return r.get("pgid").and_then(Value::as_i64).map(|p| p as i32);
        }
        lock(&self.master).as_ref().and_then(|m| m.process_group_leader())
    }

    #[cfg(not(unix))]
    fn group_leader(&self) -> Option<i32> {
        None
    }

    fn foreground(&self) -> Option<Foreground> {
        let mut cache = lock(&self.foreground);
        if let (Some(at), fg) = &*cache {
            if at.elapsed() < FOREGROUND_TTL {
                return fg.clone();
            }
        }
        let leader = if self.exited.load(Ordering::SeqCst) {
            None
        } else {
            self.group_leader()
        };
        let fg = leader.and_then(|l| fg_proc::describe(l, self.pid));
        *cache = (Some(Instant::now()), fg.clone());
        fg
    }

    /// The project the session's folder is in and its branch. Read when asked, on a thread of its own and at most every
    /// [`REPO_TTL`], so nothing is read while nobody looks and `git switch` in this or another terminal is seen.
    fn repo(&self, cwd: &str, ended: u64) -> Option<RepoHead> {
        let (look, done) = &*self.repo;
        let (from, mut l) = (Instant::now(), lock(look));
        loop {
            if l.of.as_ref().is_some_and(|(c, n, at)| c == cwd && *n == ended && at.elapsed() < REPO_TTL) {
                break;
            }
            let since = match &l.busy {
                Some((c, since)) if c == cwd => *since,
                // Nobody reads, or the reader is stuck in a folder the shell has left.
                _ => {
                    let (me, folder) = (self.repo.clone(), cwd.to_string());
                    let read = move || {
                        let repo = repo_head(Path::new(&folder));
                        let mut l = lock(&me.0);
                        if l.busy.as_ref().is_some_and(|(c, _)| *c == folder) {
                            *l = RepoLook { of: Some((folder, ended, Instant::now())), repo, busy: None };
                            me.1.notify_all();
                        }
                    };
                    if spawn_thread("pty-repo", read).is_err() {
                        break;
                    }
                    let now = Instant::now();
                    l.busy = Some((cwd.to_string(), now));
                    now
                }
            };
            let left = REPO_WAIT.saturating_sub(from.elapsed().max(since.elapsed()));
            if left.is_zero() {
                break;
            }
            l = done.wait_timeout(l, left).unwrap_or_else(|e| e.into_inner()).0;
        }
        // What is known of another folder says nothing of this one.
        l.of.as_ref().filter(|(c, ..)| c == cwd)?;
        l.repo.clone()
    }

    /// Subscribe under the scrollback lock, which also orders the final marker and sender drop.
    fn subscribe_output(&self) -> broadcast::Receiver<Vec<u8>> {
        match self.out.upgrade() {
            Some(out) => out.subscribe(),
            None => broadcast::channel(1).1, // already drained: replay the snapshot, then EOF
        }
    }

    fn info(&self) -> Value {
        let (cols, rows) = *lock(&self.size);
        let m = lock(&self.meta).clone();
        // The folder the shell reports now (OSC 7), else where it started; `startCwd` is always the latter.
        let cwd = if m.cwd.is_empty() { self.cwd.clone() } else { m.cwd.clone() };
        let repo = self.repo(&cwd, m.commands_ended).map(|r| r.to_json());
        let st = lock(&self.state);
        let (command, agent) = {
            let mut a = lock(&self.agent);
            a.refresh(now_ms());
            (a.command().map(String::from), a.agent_json())
        };
        // The program in the foreground when it is not the shell: its name and folder only, never its arguments.
        let foreground = self.foreground().map(|f| json!({ "name": f.name, "cwd": f.cwd }));
        json!({
            "id": self.id,
            "cwd": cwd,
            "startCwd": self.cwd,
            "repo": repo,
            // `title` is only a name the person gave; what the shell set is `oscTitle` (a list decides which to show).
            "title": m.custom_name,
            "customName": m.custom_name,
            "oscTitle": m.title,
            "lastExitCode": m.last_exit_code,
            "commandRunning": m.command_running,
            "commandStartedAt": m.command_started_at,
            "commandEndedAt": m.command_ended_at,
            "commandsEnded": m.commands_ended,
            "shellIntegration": m.integrated,
            // The running command's text (shell integration names it) and the agent it started; null otherwise.
            // Terminal text (D7): handed only to the app that owns the session, as `snapshot` is, and never stored.
            "command": command,
            "agent": agent,
            "foreground": foreground,
            "bells": m.bells,
            "lastOutputAt": if m.last_output_at > 0 { Some(m.last_output_at) } else { None },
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

/// What a terminal is asked to do beyond running its program. The default asks for nothing.
#[derive(Default)]
pub struct TermOptions {
    /// Load Mini's bootstrap into zsh, bash or fish (see [`crate::shell_integration`]); other programs start as ever.
    pub shell_integration: bool,
    /// Command lines the person counts as coding agents, besides the known ones.
    pub agent_patterns: Vec<UserPattern>,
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

    /// Whether the caller may use session `id`: `app_id` is the calling app, `None` for the shell.
    pub fn can_access(&self, id: &str, app_id: Option<&str>) -> MiniResult<()> {
        let owner = self.owner_of(id).ok_or_else(|| MiniError::not_found("no such terminal session"))?;
        owner_allows(owner.as_deref(), app_id)
    }

    pub fn list(&self) -> Vec<Value> {
        let mut v: Vec<Arc<Session>> = lock(&self.reg).sessions.values().cloned().collect();
        v.sort_by_key(|s| s.started_at);
        v.iter().map(|s| s.info()).collect()
    }

    /// How many of `profile`'s shells are still running, and how many of those live in the detached host.
    pub fn running_for(&self, profile: &Path) -> (usize, usize) {
        let reg = lock(&self.reg);
        let live = reg.sessions.values().filter(|s| s.profile == profile && !s.exited.load(Ordering::SeqCst));
        live.fold((0, 0), |(all, kept), s| (all + 1, kept + usize::from(s.detach.is_some())))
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
        s.push_meta();
        Ok(s.info())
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
        s.push_meta();
        Ok(s.info())
    }

    /// The Claude Code run in a session, for `transcript`: the session's current folder and when the agent was
    /// first seen. `None` when no Claude Code runs there or the folder is not known.
    pub fn claude_run(&self, id: &str) -> MiniResult<Option<(String, i64)>> {
        let s = self.get(id)?;
        let started = match lock(&s.agent).session() {
            Some(a) if a.kind.id == crate::pty_transcript::CLAUDE_ID => a.started_at,
            _ => return Ok(None),
        };
        let m = lock(&s.meta);
        let cwd = if m.cwd.is_empty() { s.cwd.clone() } else { m.cwd.clone() };
        Ok((!cwd.is_empty()).then_some((cwd, started)))
    }

    /// Replace the command-line patterns the session counts as agents. They apply from the next command on.
    pub fn set_agent_patterns(&self, id: &str, patterns: Vec<UserPattern>) -> MiniResult<()> {
        lock(&self.get(id)?.agent).set_patterns(patterns);
        Ok(())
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
            #[cfg(unix)]
            if let Some(host) = s.remote.clone() {
                // The host keeps a finished session until told it was seen; closing it is that.
                let id = id.to_string();
                let _ = std::thread::Builder::new().name("pty-forget".into()).spawn(move || {
                    let _ = host.call(&crate::pty_host::Req::Forget { id });
                });
            }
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
        // With "keep shells" on, the sessions that live in the detached host stay there: Mini only lets go of them.
        let keep = keep_at_quit(profile);
        for session in &sessions {
            match &session.detach {
                Some(detach) if keep => detach(),
                _ => {
                    let _ = self.kill(&session.id);
                }
            }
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
        self.spawn_with_ticket(opts, TermOptions::default(), env, profile, ticket)
    }

    /// [`Self::spawn`] with shell integration and/or the person's agent patterns.
    pub fn spawn_term(&self, opts: SpawnOptions, term: TermOptions, env: Arc<dyn HostEnv>) -> MiniResult<Value> {
        let profile = env.profile_dir();
        let ticket = self.spawn_ticket(&profile);
        self.spawn_with_ticket(opts, term, env, profile, ticket)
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
        term: TermOptions,
        env: Arc<dyn HostEnv>,
        profile: PathBuf,
        ticket: Arc<AtomicBool>,
    ) -> MiniResult<Value> {
        let (shell, mut args) = shell_command(opts.shell, opts.args);
        // Dropped (and its folder removed) when the session ends, or on any early return below.
        let mut bootstrap = if term.shell_integration { integrate(&shell, &mut args, &opts.env) } else { None };

        let id = new_id("pty");
        let mut cmd = CommandBuilder::new(&shell);
        cmd.args(&args);
        cmd.cwd(&opts.cwd);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        // Lets programs know they run in Mini's Terminal, and that it reads the agent status protocol.
        cmd.env("TERM_PROGRAM", "Mini");
        cmd.env("TERM_PROGRAM_VERSION", env!("CARGO_PKG_VERSION"));
        cmd.env("MINI_TERMINAL", "1");
        cmd.env("MINI_AGENT_PROTOCOL", "1");
        for (k, v) in &opts.env {
            cmd.env(k, v);
        }
        // Derived from the caller's values (PATH with the bootstrap folder appended), so set after them.
        for (k, v) in bootstrap.iter().flat_map(|(_, vars)| vars) {
            cmd.env(k, v);
        }
        // With "keep shells" on (and a helper to hold them) the terminal lives in the detached host instead.
        let remote = detached_host(&profile);
        let local = match remote {
            Some(_) => None,
            None => {
                let pair = portable_pty::native_pty_system()
                    .openpty(PtySize { rows: opts.rows, cols: opts.cols, pixel_width: 0, pixel_height: 0 })
                    .map_err(|e| MiniError::internal(format!("could not open a terminal: {e}")))?;
                let reader = pair
                    .master
                    .try_clone_reader()
                    .map_err(|e| MiniError::internal(format!("terminal reader: {e}")))?;
                let writer = pair
                    .master
                    .take_writer()
                    .map_err(|e| MiniError::internal(format!("terminal writer: {e}")))?;
                Some((pair, reader, writer))
            }
        };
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
        let started_at = now_ms();
        let cwd_text = opts.cwd.to_string_lossy().into_owned();
        let (link, io) = match (remote, local) {
            #[cfg(unix)]
            (Some(host), _) => {
                let cleanup = bootstrap.take().map(|(dir, _)| dir.into_path());
                let req = crate::pty_host::SpawnReq {
                    id: id.clone(),
                    owner: opts.owner.clone(),
                    shell: shell.clone(),
                    args: args.clone(),
                    cwd: cwd_text.clone(),
                    env: cmd.iter_full_env_as_str().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
                    cols: opts.cols,
                    rows: opts.rows,
                    meta: json!({ "startedAt": started_at, "startCwd": cwd_text, "shell": shell }),
                    cleanup: cleanup.as_ref().map(|p| p.to_string_lossy().into_owned()),
                };
                let reply = match host.call(&crate::pty_host::Req::Spawn(req)) {
                    Ok(r) => r,
                    Err(e) => {
                        if let Some(dir) = cleanup {
                            let _ = std::fs::remove_dir_all(dir);
                        }
                        return Err(MiniError::invalid(format!("could not start `{shell}`: {e}")));
                    }
                };
                let pid = reply.get("pid").and_then(Value::as_u64).map(|p| p as u32);
                match remote_link(&host, &id, pid) {
                    Ok(pair) => pair,
                    Err(e) => {
                        let _ = host.call(&crate::pty_host::Req::Forget { id: id.clone() });
                        return Err(MiniError::internal(e));
                    }
                }
            }
            (_, Some((pair, reader, writer))) => {
                let master: SharedMaster = Arc::new(Mutex::new(Some(pair.master)));
                let mut child = pair
                    .slave
                    .spawn_command(cmd)
                    .map_err(|e| MiniError::invalid(format!("could not start `{shell}`: {e}")))?;
                // The slave end must be closed here, otherwise the reader never sees EOF.
                drop(pair.slave);
                let pid = child.process_id();
                let killer = child.clone_killer();
                (
                    Link { pid, killer, master, remote: None, detach: None },
                    Io {
                        reader: Box::new(reader),
                        writer,
                        wait: Box::new(move || match child.wait() {
                            Ok(st) => st.exit_code() as i32,
                            Err(_) => -1,
                        }),
                    },
                )
            }
            _ => return Err(MiniError::internal("no terminal backend")),
        };
        let (session, chans) = Session::new(
            SessionInit {
                id: id.clone(),
                owner: opts.owner.clone(),
                profile,
                cwd: cwd_text.clone(),
                shell: shell.clone(),
                started_at,
                size: (opts.cols, opts.rows),
                meta: Meta { cwd: cwd_text, ..Meta::default() },
                patterns: term.agent_patterns,
            },
            link,
        );
        let session = Arc::new(session);
        reg.sessions.insert(id, session.clone());
        drop(reg);
        let info = session.info();
        self.run_session(session, chans, io, env, bootstrap.map(|(dir, _)| dir))?;
        self.prune();
        Ok(info)
    }

    /// Take back the sessions a detached host kept running since Mini last quit (or since this process last let go of
    /// them): each comes back with the output the host kept. Returns how many were attached. Starts no host.
    #[cfg(unix)]
    pub fn restore_detached(&self, env: Arc<dyn HostEnv>) -> usize {
        let profile = env.profile_dir();
        let host = Arc::new(crate::pty_remote::Remote::existing(&profile));
        let Ok(list) = host.list() else { return 0 };
        let ticket = self.spawn_ticket(&profile);
        let mut restored = 0;
        for d in list {
            let Some(id) = d.get("id").and_then(Value::as_str).map(String::from) else { continue };
            let meta = d.get("meta").cloned().unwrap_or(Value::Null);
            let text = |k: &str| meta.get(k).and_then(Value::as_str).map(String::from);
            let mut reg = lock(&self.reg);
            if ticket.load(Ordering::SeqCst) {
                break;
            }
            match reg.sessions.get(&id) {
                Some(have) if !have.exited.load(Ordering::SeqCst) => continue,
                Some(_) => {
                    reg.sessions.remove(&id);
                }
                None => {}
            }
            let pid = d.get("pid").and_then(Value::as_u64).map(|p| p as u32);
            let (link, io) = match remote_link(&host, &id, pid) {
                Ok(pair) => pair,
                Err(e) => {
                    tracing::warn!(%id, "could not take back a terminal: {e}");
                    continue;
                }
            };
            let cwd = text("startCwd").unwrap_or_default();
            let (session, chans) = Session::new(
                SessionInit {
                    id: id.clone(),
                    owner: d.get("owner").and_then(Value::as_str).map(String::from),
                    profile: profile.clone(),
                    cwd: cwd.clone(),
                    shell: text("shell").unwrap_or_default(),
                    started_at: meta.get("startedAt").and_then(Value::as_i64).unwrap_or_else(now_ms),
                    size: (
                        d.get("cols").and_then(Value::as_u64).unwrap_or(80) as u16,
                        d.get("rows").and_then(Value::as_u64).unwrap_or(24) as u16,
                    ),
                    meta: Meta {
                        cwd: text("cwd").unwrap_or(cwd),
                        title: text("title"),
                        custom_name: text("customName"),
                        ..Meta::default()
                    },
                    patterns: Vec::new(),
                },
                link,
            );
            let session = Arc::new(session);
            reg.sessions.insert(id, session.clone());
            drop(reg);
            if self.run_session(session, chans, io, env.clone(), None).is_ok() {
                restored += 1;
            }
        }
        restored
    }

    /// Start the threads that move a session's bytes (reader, flusher, writer) and reap it (waiter).
    fn run_session(&self, session: Arc<Session>, chans: Chans, io: Io, env: Arc<dyn HostEnv>, bootstrap: Option<BootstrapDir>) -> MiniResult<()> {
        let Io { mut reader, writer, wait } = io;
        let master = session.master.clone();
        let remote = session.remote.clone();
        let Chans { mut in_rx, out_tx } = chans;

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
            let env = env.clone();
            spawn_thread("pty-flusher", move || {
                let mut osc = OscScanner::default();
                let mut log = CommandLog::default();
                while let Some(chunk) = pipe.next() {
                    let ev = osc.feed(&chunk);
                    let cwd_before = {
                        let mut meta = lock(&s.meta);
                        let before = if meta.cwd.is_empty() { s.cwd.clone() } else { meta.cwd.clone() };
                        meta.apply(&ev, now_ms());
                        before
                    };
                    if !ev.marks.is_empty() {
                        agent_step(&s, &env, |t| t.apply(&ev.marks, now_ms()));
                        for done in log.feed(&ev, &cwd_before) {
                            emit_command(&s, &env, done);
                        }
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
            let env = env.clone();
            let mut io = PtyIo { writer, master: master.clone(), remote: remote.map(|r| (r, s.id.clone())) };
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
                            note_input(&s, &env, &batch);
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
                            note_input(&s, &env, &batch);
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
                let code = wait();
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
                // Whatever ran in the terminal is over, an agent included; then its bootstrap folder can go.
                agent_step(&s, &env, |t| t.exit(now_ms()));
                drop(bootstrap);
                mgr.prune();
                let mut ev = Event::new("pty.exit", json!({ "id": s.id, "exitCode": code }));
                if let Some(o) = &s.owner {
                    ev = ev.for_app(o);
                }
                env.emit(ev);
            })?;
        }
        Ok(())
    }
}

/// The write side of a session: the input stream and the master (kept open so the pty stays alive and resizes).
struct PtyIo {
    writer: Box<dyn Write + Send>,
    master: SharedMaster,
    /// The host that holds the terminal (and the session's id there), which resizes it when there is no local master.
    remote: Option<(RemoteHandle, String)>,
}

impl Drop for PtyIo {
    fn drop(&mut self) {
        // Taken out under the lock, closed outside it: closing can block (ConPTY) and must not stall a foreground read.
        let master = lock(&self.master).take();
        drop(master);
    }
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
                if let Some(m) = lock(&self.master).as_ref() {
                    let _ = m.resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 });
                }
                #[cfg(unix)]
                if let Some((host, id)) = &self.remote {
                    let _ = host.call(&crate::pty_host::Req::Resize { id: id.clone(), cols, rows });
                }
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

/// Tell the owning app (as `pty.exit` and `pty.agent` are) that a command finished: `pty.command {id, command,
/// exitCode, cwd}`. Terminal text, like `info().command`: only the owner hears it (a session no app owns tells no
/// one), and the host keeps none of it.
fn emit_command(s: &Arc<Session>, env: &Arc<dyn HostEnv>, done: Finished) {
    let Some(owner) = &s.owner else { return };
    let payload = json!({ "id": s.id, "command": done.command, "exitCode": done.exit_code, "cwd": done.cwd });
    env.emit(Event::new("pty.command", payload).for_app(owner));
}

/// Run one tracker call and do what it asks: emit `pty.agent { id, agent }` (to the owning app, as `pty.exit` is)
/// and/or come back when a Ctrl-C window or a held-back event is due. Emitted under the tracker's lock, so events
/// leave in the order the states were reached.
fn agent_step(s: &Arc<Session>, env: &Arc<dyn HostEnv>, f: impl FnOnce(&mut Tracker) -> Step) {
    let wake_in = {
        let mut t = lock(&s.agent);
        let step = f(&mut t);
        if step.emit {
            let mut ev = Event::new("pty.agent", json!({ "id": s.id, "agent": t.agent_json() }));
            if let Some(o) = &s.owner {
                ev = ev.for_app(o);
            }
            env.emit(ev);
        }
        step.wake_in
    };
    if let Some(ms) = wake_in {
        agent_wake_in(s.clone(), env.clone(), ms);
    }
}

/// Come back to the tracker in `ms`. Short-lived, and at most one is pending per deadline; if the thread cannot
/// start, the next call asks again. (Not part of [`agent_step`]: a generic function cannot spawn itself.)
fn agent_wake_in(s: Arc<Session>, env: Arc<dyn HostEnv>, ms: u64) {
    let _ = spawn_thread("pty-agent-timer", move || {
        std::thread::sleep(Duration::from_millis(ms));
        agent_step(&s, &env, |t| t.wake(now_ms()));
    });
}

/// Tell the agent tracker about input on its way to the terminal: Ctrl-C and Enter are all it looks for.
fn note_input(s: &Arc<Session>, env: &Arc<dyn HostEnv>, batch: &[PtyInput]) {
    for m in batch {
        if let PtyInput::Data(d) = m {
            if d.iter().any(|b| matches!(b, 0x03 | b'\r' | 0x1b)) {
                agent_step(s, env, |t| t.input(d, now_ms()));
            }
        }
    }
}

/// Set up shell integration when `shell` is one with a bootstrap: its private folder and the variables to set, with
/// `args` replaced by the ones that load it. `None` (the program starts exactly as without it) for anything else,
/// or when the folder cannot be made.
#[cfg(unix)]
fn integrate(shell: &str, args: &mut Vec<String>, caller_env: &[(String, String)]) -> Option<(BootstrapDir, Vec<(String, String)>)> {
    use crate::shell_integration::{plan, ShellKind};
    let kind = ShellKind::of(shell)?;
    let dir = match BootstrapDir::create(kind) {
        Ok(dir) => dir,
        Err(e) => {
            tracing::warn!("shell integration skipped: {e}");
            return None;
        }
    };
    // What the shell would inherit: the caller's value if it sets one, else the Host's own.
    let var = |name: &str| caller_env.iter().rev().find(|(k, _)| k == name).map(|(_, v)| v.clone()).or_else(|| std::env::var(name).ok());
    let launch = plan(kind, args, dir.path(), var)?;
    *args = launch.args;
    Some((dir, launch.env))
}

#[cfg(not(unix))]
fn integrate(_shell: &str, _args: &mut Vec<String>, _caller_env: &[(String, String)]) -> Option<(BootstrapDir, Vec<(String, String)>)> {
    None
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
    // On Windows a program is `ssh.exe`, and people (and Mini's SSH profiles) write `ssh`.
    let names = if cfg!(windows) { crate::util::program_file_names(name, std::env::var("PATHEXT").ok().as_deref()) } else { vec![name.to_string()] };
    std::env::split_paths(&path)
        .flat_map(|d| names.iter().map(move |n| d.join(n)))
        .find(|p| is_executable(p))
        .map(|p| p.to_string_lossy().into_owned())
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

/// The shell in the account database for the person running Mini.
#[cfg(not(windows))]
fn account_shell() -> Option<String> {
    let mut entry: libc::passwd = unsafe { std::mem::zeroed() };
    let mut text = vec![0 as libc::c_char; 16 * 1024];
    let mut found: *mut libc::passwd = std::ptr::null_mut();
    // SAFETY: `entry`, `text` and `found` outlive the call and `text.len()` is its size; `getpwuid_r` is thread-safe.
    let failed = unsafe { libc::getpwuid_r(libc::getuid(), &mut entry, text.as_mut_ptr(), text.len(), &mut found) };
    if failed != 0 || found.is_null() || entry.pw_shell.is_null() {
        return None;
    }
    // SAFETY: on success `pw_shell` is a NUL-terminated string inside `text`.
    let shell = unsafe { std::ffi::CStr::from_ptr(entry.pw_shell) }.to_str().ok()?;
    (!shell.is_empty()).then(|| shell.to_string())
}

#[cfg(not(windows))]
pub fn default_shell() -> String {
    if let Ok(s) = std::env::var("SHELL") {
        if !s.is_empty() && Path::new(&s).is_file() {
            return s;
        }
    }
    // Started without `SHELL` (some login managers, a systemd unit): the shell of the person's account, as other terminals do.
    if let Some(s) = account_shell().filter(|s| Path::new(s).is_file()) {
        return s;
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
    mgr.can_access(id, call.app_id.as_deref())
}

/// The one rule for who may use a terminal owned by `owner`: its own app, or the shell (`app_id` `None`). A session the
/// shell started (no owner) is open to any app holding `host.pty`. Exposed so hosts that look sessions up through
/// another backend apply the same rule as [`PtyManager::can_access`].
pub fn owner_allows(owner: Option<&str>, app_id: Option<&str>) -> MiniResult<()> {
    match (owner, app_id) {
        (Some(owner), Some(app)) if app != owner => Err(MiniError::forbidden("that terminal belongs to another app")),
        _ => Ok(()),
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
            .unwrap_or_else(home_or_root)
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
            let p = expand(c, env, ctx).ok_or_else(|| no_base_folder(c))?;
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
    Ok(crate::util::start_folder(dir))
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

/// Can this build keep shells beyond Mini (a Unix system with a host to start)?
fn keep_available() -> bool {
    #[cfg(unix)]
    {
        crate::pty_remote::available()
    }
    #[cfg(not(unix))]
    {
        false
    }
}

fn keep_status(profile: &Path) -> Value {
    #[cfg(unix)]
    let forced = crate::pty_remote::keep_forced_by_env();
    #[cfg(not(unix))]
    let forced = false;
    json!({ "mode": keep_mode(profile).as_str(), "available": keep_available(), "forcedByEnvironment": forced })
}

impl Capability for PtyCap {
    fn id(&self) -> &'static str {
        "host.pty"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["spawn", "write", "resize", "kill", "list", "info", "rename", "update", "snapshot", "transcript", "keep", "setKeep"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "spawn" | "write" => SideEffect::External,
            "kill" | "rename" | "update" | "setKeep" => SideEffect::Local,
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
                    let term = TermOptions {
                        shell_integration: opt_bool(&call.args, "shellIntegration").unwrap_or(false),
                        agent_patterns: parse_patterns(&call.args).unwrap_or_default(),
                    };
                    let env = call.env.clone();
                    let profile = env.profile_dir();
                    let ticket = mgr.spawn_ticket(&profile);
                    let info = blocking(move || mgr.spawn_with_ticket(opts, term, env, profile, ticket)).await?;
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
                    let sessions: Vec<Value> = blocking(|| Ok(PtyManager::global().list()))
                        .await?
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
                    if let Some(patterns) = parse_patterns(&call.args) {
                        mgr.set_agent_patterns(id, patterns)?;
                    }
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
                "transcript" => {
                    let id = id_arg(&call.args)?;
                    check_owner(mgr, &call, id)?;
                    let Some((cwd, agent_started)) = mgr.claude_run(id)? else { return json(Value::Null) };
                    let Some(root) = crate::pty_transcript::projects_root() else { return json(Value::Null) };
                    json(blocking(move || Ok(crate::pty_transcript::claude_transcript(&root, &cwd, Some(agent_started)))).await?)
                }
                "keep" => {
                    let profile = call.env.profile_dir();
                    json(keep_status(&profile))
                }
                "setKeep" => {
                    // Shells that outlive Mini are the person's call (or the terminal app they use): an agent cannot
                    // leave processes running on its own say.
                    if matches!(call.actor, Actor::Agent { .. } | Actor::External { .. }) {
                        return Err(MiniError::forbidden("only the person or an app can change whether terminals outlive Mini"));
                    }
                    let mode = opt_str(&call.args, "mode")
                        .and_then(KeepMode::parse)
                        .ok_or_else(|| MiniError::invalid("`mode` must be \"off\", \"ask\" or \"on\""))?;
                    let profile = call.env.profile_dir();
                    if mode != KeepMode::Off && !keep_available() {
                        return Err(MiniError::new(ErrorCode::Conflict, "this build has no terminal host to keep shells in"));
                    }
                    set_keep_mode(&profile, mode).map_err(|e| MiniError::internal(format!("could not save the setting: {e}")))?;
                    json(keep_status(&profile))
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
        long.extend(std::iter::repeat_n(b'x', OSC_MAX * 2));
        long.extend(b"\x07\x1b]2;ok\x07");
        assert_eq!(sc.feed(&long).title.as_deref(), Some("ok"));
    }

    #[test]
    fn meta_counts_finished_commands_and_notes_shell_integration() {
        let mut m = Meta::default();
        assert!(!m.integrated);
        // Output with no OSC 133 mark says nothing about the shell.
        m.apply(&OscEvents::default(), 1);
        assert_eq!((m.integrated, m.commands_ended), (false, 0));
        m.apply(&OscEvents { command_start: true, ..Default::default() }, 2);
        m.apply(&OscEvents { command_end: Some(Some(0)), ..Default::default() }, 3);
        // The same exit code again still counts: a caller can tell a new finish from the last command's leftover.
        m.apply(&OscEvents { command_end: Some(Some(0)), ..Default::default() }, 4);
        assert_eq!((m.integrated, m.commands_ended, m.last_exit_code), (true, 2, Some(0)));
    }

    #[test]
    fn scrollback_holds_at_most_scrollback_bytes_per_session() {
        let mut sb = crate::pty_stream::Scrollback::default();
        let chunk = vec![b'x'; 300 * 1024];
        for _ in 0..10 {
            sb.push(&chunk, SCROLLBACK_BYTES);
        }
        assert_eq!(sb.len(), SCROLLBACK_BYTES);
        assert_eq!(sb.total(), 10 * chunk.len() as u64);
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

    #[test]
    fn meta_says_when_the_last_command_ran() {
        let start = OscEvents { command_start: true, ..Default::default() };
        let end = OscEvents { command_end: Some(Some(0)), ..Default::default() };
        let mut m = Meta::default();
        m.apply(&end, 5); // an end with nothing run (the first prompt) is no command
        assert_eq!((m.command_started_at, m.command_ended_at), (None, None));
        m.apply(&start, 10);
        m.apply(&OscEvents::default(), 15); // its output does not move the start
        assert_eq!((m.command_started_at, m.command_ended_at), (Some(10), None));
        m.apply(&end, 20);
        m.apply(&end, 25); // an empty Enter reports the old code again
        assert_eq!((m.command_started_at, m.command_ended_at), (Some(10), Some(20)));
        m.apply(&start, 30);
        assert_eq!((m.command_started_at, m.command_ended_at), (Some(30), None));
        // A start and an end in one chunk of output: both count, and nothing is left running.
        m.apply(&end, 40);
        m.apply(&OscEvents { command_start: true, command_end: Some(Some(1)), ..Default::default() }, 50);
        assert_eq!((m.command_started_at, m.command_ended_at, m.command_running), (Some(50), Some(50), false));
    }

    #[test]
    fn the_command_log_names_each_finished_command_once() {
        let b64 = |s: &str| base64::engine::general_purpose::STANDARD.encode(s);
        let mut sc = OscScanner::default();
        let mut log = CommandLog::default();
        let mut feed = |chunk: String, cwd: &str| log.feed(&sc.feed(chunk.as_bytes()), cwd);
        let done = |command: Option<&str>, exit_code: Option<i32>, cwd: &str| Finished { command: command.map(String::from), exit_code, cwd: cwd.into() };

        // Named, started, ended across chunks; the folder is the one the command started in.
        assert!(feed(format!("\x1b]133;A\x07$ \x1b]7771;cmd;{}\x07\x1b]133;C\x07", b64("make test")), "/w").is_empty());
        assert_eq!(feed("ok\r\n\x1b]133;D;2\x07\x1b]7;file:///w/sub\x07\x1b]133;A\x07".into(), "/w"), [done(Some("make test"), Some(2), "/w")]);
        // Two commands in one chunk keep their own exit codes.
        let two = format!("\x1b]7771;cmd;{}\x07\x1b]133;C\x07\x1b]133;D;0\x07\x1b]133;A\x07\x1b]7771;cmd;{}\x07\x1b]133;C\x07\x1b]133;D\x07", b64("true"), b64("ls"));
        assert_eq!(feed(two, "/w/sub"), [done(Some("true"), Some(0), "/w/sub"), done(Some("ls"), None, "/w/sub")]);
        // A line the shell's history left out ends with no text.
        let quiet = format!("\x1b]133;A\x07\x1b]7771;cmd;{}\x07\x1b]7771;nokeep;\x07\x1b]133;C\x07\x1b]133;D;0\x07", b64("export TOKEN=x"));
        assert_eq!(feed(quiet, "/w"), [done(None, Some(0), "/w")]);
        // The prompt's own start mark before ours named the command.
        assert_eq!(feed(format!("\x1b]133;C\x07\x1b]7771;cmd;{}\x07\x1b]133;D;1\x07", b64("false")), "/w"), [done(Some("false"), Some(1), "/w")]);
        // An unnamed command, an empty Enter, and a command whose end never came are not finished commands.
        assert!(feed("\x1b]133;A\x07\x1b]133;C\x07\x1b]133;D;0\x07\x1b]133;A\x07\x1b]133;D;0\x07".into(), "/w").is_empty());
        assert!(feed(format!("\x1b]7771;cmd;{}\x07\x1b]133;C\x07\x1b]133;A\x07\x1b]133;D;0\x07", b64("vim")), "/w").is_empty());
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
            .spawn_with_ticket(opts, TermOptions::default(), env, profile.clone(), queued)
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

    #[cfg(unix)]
    #[tokio::test(flavor = "multi_thread")]
    async fn info_names_the_foreground_program_and_never_its_arguments() {
        let env = FakeEnv::temp();
        let mgr = PtyManager::new();
        let info = mgr
            .spawn(
                SpawnOptions {
                    cwd: std::env::temp_dir(),
                    shell: Some("/bin/sh".into()),
                    args: None,
                    cols: 80,
                    rows: 24,
                    env: vec![],
                    owner: None,
                },
                env,
            )
            .unwrap();
        let id = info["id"].as_str().unwrap().to_string();
        assert!(info["foreground"].is_null(), "a shell at its prompt has no foreground program");

        mgr.write(&id, b"sleep 31.5\n".to_vec()).unwrap();
        let end = std::time::Instant::now() + Duration::from_secs(10);
        let seen = loop {
            let i = mgr.info(&id).unwrap();
            if !i["foreground"].is_null() {
                break i;
            }
            assert!(std::time::Instant::now() < end, "never saw the foreground program");
            std::thread::sleep(Duration::from_millis(50));
        };
        assert_eq!(seen["foreground"]["name"], "sleep");
        assert!(seen["foreground"]["cwd"].is_string());
        assert!(!seen.to_string().contains("31.5"), "argv must not reach the view");

        mgr.write(&id, vec![3]).unwrap(); // Ctrl-C ends sleep; the shell is foreground again
        let back = loop {
            let i = mgr.info(&id).unwrap();
            if i["foreground"].is_null() {
                break i;
            }
            assert!(std::time::Instant::now() < end, "foreground never returned to the shell");
            std::thread::sleep(Duration::from_millis(50));
        };
        assert!(back["foreground"].is_null());
        let _ = mgr.kill(&id);
    }

    #[tokio::test]
    async fn info_says_which_project_and_branch_the_folder_is_in() {
        let tmp = tempfile::tempdir().unwrap();
        let shop = tmp.path().join("shop");
        std::fs::create_dir_all(shop.join(".git")).unwrap();
        std::fs::create_dir_all(shop.join("src")).unwrap();
        std::fs::write(shop.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        let mgr = PtyManager::new();
        let open = |dir: &Path, script: &str| SpawnOptions {
            cwd: dir.into(), shell: Some("/bin/sh".into()), args: Some(vec!["-c".into(), script.into()]), cols: 80, rows: 24, env: vec![], owner: None,
        };
        let id = mgr.spawn(open(tmp.path(), "sleep 5"), FakeEnv::temp()).unwrap()["id"].as_str().unwrap().to_string();
        assert_eq!(mgr.info(&id).unwrap()["repo"], Value::Null);
        // The folder moved: the answer is about the new one at once.
        let info = mgr.update_meta(&id, shop.join("src").to_str(), None).unwrap();
        assert_eq!(info["repo"], json!({ "root": shop.to_str().unwrap(), "branch": "main", "commit": null }));
        // Another terminal switched the branch: seen without anything happening here, a moment later.
        std::fs::write(shop.join(".git/HEAD"), "ref: refs/heads/rota-fix\n").unwrap();
        assert_eq!(mgr.info(&id).unwrap()["repo"]["branch"], "main");
        std::thread::sleep(REPO_TTL);
        assert_eq!(mgr.info(&id).unwrap()["repo"]["branch"], "rota-fix");
        let _ = mgr.kill(&id);
        // A command that ended here is looked at at once.
        let id = mgr.spawn(open(&shop, "read x; printf '\\033]133;C\\007\\033]133;D;0\\007'; sleep 5"), FakeEnv::temp()).unwrap()["id"].as_str().unwrap().to_string();
        assert_eq!(mgr.info(&id).unwrap()["repo"]["branch"], "rota-fix");
        std::fs::write(shop.join(".git/HEAD"), "ref: refs/heads/next\n").unwrap();
        mgr.write(&id, b"\n".to_vec()).unwrap();
        let end = Instant::now() + Duration::from_secs(5);
        while mgr.meta(&id).unwrap().commands_ended == 0 {
            assert!(Instant::now() < end, "no command ended");
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(mgr.info(&id).unwrap()["repo"]["branch"], "next");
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

    #[tokio::test]
    async fn only_the_owner_or_the_shell_can_access_an_owned_terminal() {
        let mgr = PtyManager::new();
        let spawn = |owner: Option<&str>| {
            let opts = SpawnOptions {
                cwd: std::env::temp_dir(),
                shell: Some("/bin/sh".into()),
                args: Some(vec!["-c".into(), "sleep 30".into()]),
                cols: 80,
                rows: 24,
                env: vec![],
                owner: owner.map(Into::into),
            };
            mgr.spawn(opts, FakeEnv::temp()).unwrap()["id"].as_str().unwrap().to_string()
        };
        let owned = spawn(Some("dev.term"));
        let unowned = spawn(None);

        assert!(mgr.can_access(&owned, Some("dev.term")).is_ok());
        assert!(mgr.can_access(&owned, None).is_ok(), "the shell reaches every terminal");
        let e = mgr.can_access(&owned, Some("dev.other")).unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
        assert_eq!(e.message, "that terminal belongs to another app");
        assert!(mgr.can_access(&unowned, Some("dev.other")).is_ok(), "a terminal the shell started is open to apps");
        assert_eq!(mgr.can_access("pty_missing", None).unwrap_err().code, ErrorCode::NotFound);
        assert_eq!(mgr.can_access("pty_missing", Some("dev.term")).unwrap_err().code, ErrorCode::NotFound);

        let _ = mgr.kill(&owned);
        let _ = mgr.kill(&unowned);
    }
}
