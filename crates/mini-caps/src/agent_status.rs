//! What a CLI coding agent running in a terminal session is doing: working, waiting for the person, done, failed.
//!
//! The session's output carries the facts as [`Mark`]s (read by `pty::OscScanner`): the command line the shell is
//! about to run, the agent's own status events (Mini's agent status protocol, version 1:
//! `OSC 7771 ; agent ; <base64 JSON> ST`, see `docs/terminal-agent-protocol.md`) and plain desktop notifications
//! (OSC 9 / OSC 777) from agents with no plugin. [`Tracker`] folds them into one [`AgentSession`] per running
//! command. It is pure: every method takes the time, nothing sleeps, nothing is written anywhere.
use crate::agent_cli::{detect_with, known, AgentKind, UserPattern, UNKNOWN_ID};
use base64::Engine;
use serde_json::{json, Value};

/// Mini's private OSC number.
pub const OSC_PRIVATE: &str = "7771";
/// The only protocol version understood.
pub const PROTOCOL_VERSION: u64 = 1;
/// Largest decoded protocol payload; anything bigger is dropped whole.
pub const PAYLOAD_MAX: usize = 8 * 1024;
/// Most of a command line kept.
pub const COMMAND_MAX: usize = 4096;
/// After Ctrl-C reaches a working or waiting agent, how long it has to say what it is doing before it counts as
/// cancelled.
pub const CANCEL_WINDOW_MS: i64 = 2000;
/// Least time between two `pty.agent` events of one session; changes inside it are sent as one, at its end.
pub const EMIT_GAP_MS: i64 = 250;

const TITLE_MAX: usize = 200;
const DETAIL_MAX: usize = 300;
const SHORT_MAX: usize = 64;

/// One fact read from a session's output, in the order it arrived.
#[derive(Clone, Debug, PartialEq)]
pub enum Mark {
    /// OSC 133;A: the shell is showing a prompt.
    Prompt,
    /// OSC 7771;cmd: the command line about to run.
    CommandText(String),
    /// OSC 7771;alias: what that line's first word expands to.
    Alias(String),
    /// OSC 7771;nokeep: the shell's own history did not keep the line just named (a leading space, history turned
    /// off), so nothing that keeps a history may keep it either.
    NoKeep,
    /// OSC 133;C.
    CommandStart,
    /// OSC 133;D.
    CommandEnd,
    /// OSC 7771;agent: a valid protocol event.
    Agent(Payload),
    /// OSC 9 / OSC 777;notify: a desktop notification's text.
    Notify(String),
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum AgentEvent {
    Start,
    Prompt,
    Tool,
    Permission,
    Question,
    Input,
    Stop,
    Fail,
    Idle,
    End,
}

/// One protocol event, already bounded and cleaned.
#[derive(Clone, Debug, PartialEq)]
pub struct Payload {
    pub event: AgentEvent,
    pub agent: Option<String>,
    pub title: Option<String>,
    pub tool: Option<String>,
    pub detail: Option<String>,
    pub error: Option<String>,
    pub pending: u64,
    pub plugin: Option<String>,
}

/// `s` without control characters, trimmed, at most `max` characters; `None` when nothing is left.
fn clean(s: &str, max: usize) -> Option<String> {
    let s: String = s.chars().filter(|c| !c.is_control()).take(max).collect();
    let s = s.trim();
    (!s.is_empty()).then(|| s.to_string())
}

fn unbase64(text: &str) -> Option<Vec<u8>> {
    // tmux passthrough doubles the ESC of an ST terminator, which leaves one at the end.
    let text = text.trim_end_matches('\u{1b}').trim().trim_end_matches('=');
    if text.len() > PAYLOAD_MAX * 2 {
        return None;
    }
    base64::engine::general_purpose::STANDARD_NO_PAD.decode(text).ok()
}

impl Payload {
    /// Parse a decoded payload. `None` (the event is dropped) unless it is a JSON object of at most [`PAYLOAD_MAX`]
    /// bytes with `v` 1 and a known `event`. Unknown fields and wrongly typed optional ones are ignored.
    pub fn parse(bytes: &[u8]) -> Option<Self> {
        if bytes.len() > PAYLOAD_MAX {
            return None;
        }
        let v: Value = serde_json::from_slice(bytes).ok()?;
        if !v.is_object() || v.get("v").and_then(Value::as_u64) != Some(PROTOCOL_VERSION) {
            return None;
        }
        let event = match v.get("event")?.as_str()? {
            "start" => AgentEvent::Start,
            "prompt" => AgentEvent::Prompt,
            "tool" => AgentEvent::Tool,
            "permission" => AgentEvent::Permission,
            "question" => AgentEvent::Question,
            "input" => AgentEvent::Input,
            "stop" => AgentEvent::Stop,
            "fail" => AgentEvent::Fail,
            "idle" => AgentEvent::Idle,
            "end" => AgentEvent::End,
            _ => return None,
        };
        let text = |key: &str, max: usize| v.get(key).and_then(Value::as_str).and_then(|s| clean(s, max));
        Some(Self {
            event,
            agent: text("agent", SHORT_MAX),
            title: text("title", TITLE_MAX),
            tool: text("tool", SHORT_MAX),
            detail: text("detail", DETAIL_MAX),
            error: text("error", SHORT_MAX),
            pending: v.get("pending").and_then(Value::as_u64).unwrap_or(0),
            plugin: text("plugin", SHORT_MAX),
        })
    }
}

/// The mark in the body of an OSC 7771 (`cmd;<b64>`, `alias;<b64>`, `agent;<b64>`, `nokeep;`), if it is a valid one.
pub fn private_mark(rest: &str) -> Option<Mark> {
    let (kind, data) = rest.split_once(';')?;
    if kind == "nokeep" {
        return data.trim_end_matches('\u{1b}').is_empty().then_some(Mark::NoKeep);
    }
    let bytes = unbase64(data)?;
    match kind {
        "cmd" | "alias" => {
            // Line breaks inside a command become spaces, so a multi-line command stays one line of text.
            let text = String::from_utf8_lossy(&bytes).replace(['\n', '\r', '\t'], " ");
            let text = clean(&text, COMMAND_MAX)?;
            Some(if kind == "cmd" { Mark::CommandText(text) } else { Mark::Alias(text) })
        }
        "agent" => Payload::parse(&bytes).map(Mark::Agent),
        _ => None,
    }
}

/// The text of an OSC 9 notification. The numbered forms (`9;4;..` progress and the other ConEmu commands) and
/// all-digit bodies are not notifications.
pub fn osc9_mark(rest: &str) -> Option<Mark> {
    let head = rest.split(';').next().unwrap_or("");
    if !head.is_empty() && head.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    clean(rest, DETAIL_MAX).map(Mark::Notify)
}

/// The text of an OSC 777 `notify;<title>;<body>`.
pub fn osc777_mark(rest: &str) -> Option<Mark> {
    let rest = rest.strip_prefix("notify;")?;
    let (title, body) = rest.split_once(';').unwrap_or((rest, ""));
    let text = match (clean(title, DETAIL_MAX), clean(body, DETAIL_MAX)) {
        (Some(t), Some(b)) => format!("{t}: {b}"),
        (Some(t), None) | (None, Some(t)) => t,
        (None, None) => return None,
    };
    clean(&text, DETAIL_MAX).map(Mark::Notify)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Status {
    Working,
    Waiting,
    Done,
    Failed,
    Cancelled,
}

impl Status {
    pub fn as_str(self) -> &'static str {
        match self {
            Status::Working => "working",
            Status::Waiting => "waiting",
            Status::Done => "done",
            Status::Failed => "failed",
            Status::Cancelled => "cancelled",
        }
    }

    fn live(self) -> bool {
        matches!(self, Status::Working | Status::Waiting)
    }
}

/// Why a waiting agent waits.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Reason {
    Permission,
    Question,
    Input,
}

impl Reason {
    pub fn as_str(self) -> &'static str {
        match self {
            Reason::Permission => "permission",
            Reason::Question => "question",
            Reason::Input => "input",
        }
    }
}

/// One agent run in a terminal session, from the command that started it to that command's end.
#[derive(Clone, Debug, PartialEq)]
pub struct AgentSession {
    pub kind: AgentKind,
    pub status: Status,
    pub reason: Option<Reason>,
    pub title: Option<String>,
    pub tool: Option<String>,
    pub detail: Option<String>,
    pub error: Option<String>,
    /// A protocol event has arrived: the agent reports its own status, so notifications no longer decide it.
    pub rich: bool,
    /// When the status last changed (ms since the epoch).
    pub since: i64,
    pub started_at: i64,
    /// The version of the plugin that reports for the agent, when it said.
    pub plugin: Option<String>,
}

impl AgentSession {
    fn new(kind: AgentKind, now: i64) -> Self {
        Self { kind, status: Status::Working, reason: None, title: None, tool: None, detail: None, error: None, rich: false, since: now, started_at: now, plugin: None }
    }

    fn set(&mut self, status: Status, reason: Option<Reason>, now: i64) {
        if self.status != status {
            self.since = now;
        }
        self.status = status;
        self.reason = reason;
    }

    /// The `agent` object of `host.pty` info and of the `pty.agent` event.
    pub fn json(&self) -> Value {
        json!({
            "id": self.kind.id,
            "label": self.kind.label,
            "status": self.status.as_str(),
            "reason": self.reason.map(Reason::as_str),
            "title": self.title,
            "tool": self.tool,
            "detail": self.detail,
            "error": self.error,
            "rich": self.rich,
            "since": self.since,
            "startedAt": self.started_at,
        })
    }
}

/// What the caller owes after a [`Tracker`] call.
#[derive(Debug, Default, PartialEq)]
pub struct Step {
    /// Emit `pty.agent` now, with [`Tracker::agent_json`].
    pub emit: bool,
    /// Call [`Tracker::wake`] after this many milliseconds (a Ctrl-C window or a held-back event is due then).
    pub wake_in: Option<u64>,
}

/// The agent state of one terminal session.
#[derive(Default)]
pub struct Tracker {
    patterns: Vec<UserPattern>,
    /// Command text (and alias) announced for the command that has not started yet.
    next_text: Option<String>,
    next_alias: Option<String>,
    /// Between OSC 133;C and 133;D.
    running: bool,
    command: Option<String>,
    session: Option<AgentSession>,
    /// Bumped whenever a session starts or ends, so two sessions never look like one.
    generation: u64,
    /// When Ctrl-C last reached a working or waiting agent that has not answered since.
    ctrl_c_at: Option<i64>,
    /// What the last `pty.agent` event said, and when.
    told: (u64, Option<(Status, Option<Reason>)>),
    last_emit: Option<i64>,
    /// The deadline the caller was last asked to wake at.
    timer: Option<i64>,
}

impl Tracker {
    pub fn set_patterns(&mut self, patterns: Vec<UserPattern>) {
        self.patterns = patterns;
    }

    /// The running command's text, when the shell announced it.
    pub fn command(&self) -> Option<&str> {
        self.command.as_deref()
    }

    pub fn session(&self) -> Option<&AgentSession> {
        self.session.as_ref()
    }

    /// The `agent` value: the session's object, or null.
    pub fn agent_json(&self) -> Value {
        self.session.as_ref().map(AgentSession::json).unwrap_or(Value::Null)
    }

    /// Fold what one chunk of output said.
    pub fn apply(&mut self, marks: &[Mark], now: i64) -> Step {
        self.expire(now);
        for mark in marks {
            match mark {
                Mark::Prompt | Mark::CommandEnd => self.end_command(),
                Mark::CommandText(text) => {
                    if self.running && self.command.is_none() {
                        // A prompt of the person's own sent the start mark before ours named the command.
                        self.begin(text.clone(), None, now);
                    } else {
                        self.next_text = Some(text.clone());
                        self.next_alias = None;
                    }
                }
                Mark::Alias(alias) => {
                    if self.next_text.is_some() {
                        self.next_alias = Some(alias.clone());
                    } else if self.running && self.session.is_none() {
                        if let Some(text) = self.command.take() {
                            self.begin(text, Some(alias.clone()), now);
                        }
                    }
                }
                Mark::CommandStart => match self.next_text.take() {
                    Some(text) => {
                        let alias = self.next_alias.take();
                        self.begin(text, alias, now);
                    }
                    // A second start mark for the same command (ours and the prompt's own) changes nothing.
                    None if self.running => {}
                    None => {
                        self.end_session();
                        self.running = true;
                    }
                },
                Mark::Agent(p) => self.protocol(p, now),
                // Only the command history reads it (`pty::CommandLog`).
                Mark::NoKeep => {}
                Mark::Notify(text) => {
                    if let Some(s) = self.session.as_mut().filter(|s| !s.rich) {
                        s.set(Status::Done, None, now);
                        s.detail = Some(text.clone());
                    }
                }
            }
        }
        self.settle(now, false)
    }

    /// Input on its way to the terminal. Ctrl-C opens the cancel window. For an agent that never reported its
    /// own status, Enter after a finished turn means the next turn has begun.
    pub fn input(&mut self, data: &[u8], now: i64) -> Step {
        self.expire(now);
        if let Some(s) = self.session.as_mut() {
            if data.contains(&0x03) && s.status.live() {
                self.ctrl_c_at = Some(now);
            } else if !s.rich && matches!(s.status, Status::Done | Status::Cancelled) && data.contains(&b'\r') {
                s.set(Status::Working, None, now);
                s.detail = None;
            }
        }
        self.settle(now, false)
    }

    /// A wake-up asked for by [`Step::wake_in`] is due.
    pub fn wake(&mut self, now: i64) -> Step {
        self.timer = None;
        self.expire(now);
        self.settle(now, false)
    }

    /// Bring the state up to `now` for a reader (`info`, `list`); nothing is emitted from here.
    pub fn refresh(&mut self, now: i64) {
        self.expire(now);
    }

    /// The terminal's process has exited: whatever ran in it is over. The event is never held back.
    pub fn exit(&mut self, now: i64) -> Step {
        self.end_command();
        self.settle(now, true)
    }

    fn begin(&mut self, text: String, alias: Option<String>, now: i64) {
        self.end_session();
        self.running = true;
        if let Some(kind) = detect_with(&self.patterns, &text, alias.as_deref()) {
            self.session = Some(AgentSession::new(kind, now));
            self.generation += 1;
        }
        self.command = Some(text);
    }

    fn end_command(&mut self) {
        self.end_session();
        self.running = false;
        self.command = None;
        self.next_text = None;
        self.next_alias = None;
    }

    fn end_session(&mut self) {
        if self.session.take().is_some() {
            self.generation += 1;
        }
        self.ctrl_c_at = None;
    }

    fn protocol(&mut self, p: &Payload, now: i64) {
        let Some(s) = self.session.as_mut() else {
            // No command named an agent (shell integration is off, or the name is not one we know): `start` does.
            if p.event == AgentEvent::Start {
                let mut s = AgentSession::new(AgentKind::named(p.agent.as_deref()), now);
                s.rich = true;
                s.title = p.title.clone();
                s.plugin = p.plugin.clone();
                self.session = Some(s);
                self.generation += 1;
            }
            return;
        };
        s.rich = true;
        if p.event != AgentEvent::Idle {
            self.ctrl_c_at = None;
        }
        match p.event {
            AgentEvent::Start => {
                // The agent knows its own name better than a pattern that only said "an agent".
                if s.kind.id == UNKNOWN_ID && p.agent.as_deref().is_some_and(|a| known(a).is_some()) {
                    s.kind = AgentKind::named(p.agent.as_deref());
                }
                if p.plugin.is_some() {
                    s.plugin = p.plugin.clone();
                }
                if p.title.is_some() {
                    s.title = p.title.clone();
                }
                s.set(Status::Working, None, now);
            }
            AgentEvent::Prompt => {
                if p.title.is_some() {
                    s.title = p.title.clone();
                }
                s.tool = None;
                s.detail = None;
                s.error = None;
                s.set(Status::Working, None, now);
            }
            AgentEvent::Tool => {
                if p.tool.is_some() {
                    s.tool = p.tool.clone();
                }
                if s.status == Status::Waiting {
                    s.detail = None;
                    s.set(Status::Working, None, now);
                }
            }
            AgentEvent::Permission | AgentEvent::Question | AgentEvent::Input => {
                let reason = match p.event {
                    AgentEvent::Permission => Reason::Permission,
                    AgentEvent::Question => Reason::Question,
                    _ => Reason::Input,
                };
                if p.event == AgentEvent::Permission {
                    s.tool = p.tool.clone();
                }
                s.detail = p.detail.clone();
                s.set(Status::Waiting, Some(reason), now);
            }
            AgentEvent::Stop => {
                if p.pending == 0 {
                    s.tool = None;
                    s.set(Status::Done, None, now);
                }
            }
            AgentEvent::Fail => {
                s.error = p.error.clone();
                s.set(Status::Failed, None, now);
            }
            AgentEvent::Idle => {}
            AgentEvent::End => self.end_session(),
        }
    }

    /// Close the Ctrl-C window once it has run out: an agent that said nothing since was cancelled.
    fn expire(&mut self, now: i64) {
        if self.ctrl_c_at.is_some_and(|at| now - at >= CANCEL_WINDOW_MS) {
            self.ctrl_c_at = None;
            if let Some(s) = self.session.as_mut().filter(|s| s.status.live()) {
                s.set(Status::Cancelled, None, now);
            }
        }
    }

    /// Decide whether `pty.agent` is due: only when the session started, ended or changed status since the last
    /// one, and at most once per [`EMIT_GAP_MS`] (`force` skips the wait). Asks for a wake-up when something is
    /// held back or a Ctrl-C window is open.
    fn settle(&mut self, now: i64, force: bool) -> Step {
        let state = (self.generation, self.session.as_ref().map(|s| (s.status, s.reason)));
        // A session that came and went unseen is not news: "no agent" was already the last word.
        let dirty = state != self.told && (state.1.is_some() || self.told.1.is_some());
        let emit = dirty && (force || self.last_emit.is_none_or(|at| now - at >= EMIT_GAP_MS));
        if emit {
            self.told = state;
            self.last_emit = Some(now);
        }
        let held = (dirty && !emit).then(|| self.last_emit.unwrap_or(now) + EMIT_GAP_MS);
        let due = [held, self.ctrl_c_at.map(|at| at + CANCEL_WINDOW_MS)].into_iter().flatten().min();
        let wake_in = match due {
            Some(at) if self.timer.is_none_or(|t| at < t || t <= now) => {
                self.timer = Some(at);
                Some((at - now).max(0) as u64)
            }
            _ => None,
        };
        Step { emit, wake_in }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64(s: &str) -> String {
        base64::engine::general_purpose::STANDARD.encode(s)
    }

    fn ev(json: &str) -> Mark {
        private_mark(&format!("agent;{}", b64(json))).unwrap_or_else(|| panic!("valid payload: {json}"))
    }

    fn event(name: &str) -> Mark {
        ev(&format!(r#"{{"v":1,"event":"{name}"}}"#))
    }

    fn run(line: &str) -> [Mark; 2] {
        [Mark::CommandText(line.into()), Mark::CommandStart]
    }

    /// A tracker with `claude` running since t=1000.
    fn claude() -> Tracker {
        let mut t = Tracker::default();
        assert!(t.apply(&run("claude"), 1000).emit);
        t
    }

    fn status(t: &Tracker) -> Option<(Status, Option<Reason>)> {
        t.session().map(|s| (s.status, s.reason))
    }

    #[test]
    fn private_marks_are_bounded_and_validated() {
        assert_eq!(private_mark(&format!("cmd;{}", b64("echo hi"))), Some(Mark::CommandText("echo hi".into())));
        assert_eq!(private_mark(&format!("alias;{}", b64("claude --resume"))), Some(Mark::Alias("claude --resume".into())));
        // Unpadded base64, a tmux-doubled ESC at the end, and line breaks inside a command.
        assert_eq!(private_mark("cmd;bHM"), Some(Mark::CommandText("ls".into())));
        assert_eq!(private_mark("cmd;bHM=\u{1b}"), Some(Mark::CommandText("ls".into())));
        assert_eq!(private_mark(&format!("cmd;{}", b64("a \\\n\tb\u{7}"))), Some(Mark::CommandText("a \\  b".into())));
        let long = private_mark(&format!("cmd;{}", b64(&"x".repeat(COMMAND_MAX + 50)))).unwrap();
        assert_eq!(long, Mark::CommandText("x".repeat(COMMAND_MAX)));
        // The shell's history did not keep the line: no payload, and nothing else is read as one.
        assert_eq!(private_mark("nokeep;"), Some(Mark::NoKeep));
        assert_eq!(private_mark("nokeep;\u{1b}"), Some(Mark::NoKeep));
        assert_eq!(private_mark("nokeep;bHM="), None);
        assert_eq!(private_mark("nokeep"), None);
        for bad in ["", "cmd", "cmd;", "cmd;!!!", "other;bHM=", &format!("cmd;{}", b64("   "))] {
            assert_eq!(private_mark(bad), None, "{bad}");
        }

        // The protocol payload: v and event are required, everything else is optional and loosely typed.
        let p = match ev(r#"{"v":1,"event":"permission","agent":"claude","session":"s1","title":"t","tool":"Bash","detail":"rm -rf x","error":"e","pending":2,"plugin":"0.1","extra":[1]}"#) {
            Mark::Agent(p) => p,
            other => panic!("{other:?}"),
        };
        assert_eq!((p.event, p.agent.as_deref(), p.tool.as_deref(), p.detail.as_deref(), p.pending, p.plugin.as_deref()), (AgentEvent::Permission, Some("claude"), Some("Bash"), Some("rm -rf x"), 2, Some("0.1")));
        let p = match ev(&format!(r#"{{"v":1,"event":"prompt","title":"{}","detail":"{}","tool":7,"pending":"x"}}"#, "t".repeat(500), "a\\u0007\\nb".repeat(200))) {
            Mark::Agent(p) => p,
            other => panic!("{other:?}"),
        };
        assert_eq!(p.title.as_ref().map(|t| t.chars().count()), Some(200));
        assert_eq!(p.detail.as_ref().map(|d| (d.chars().count(), d.starts_with("abab"))), Some((300, true)), "control characters go, then the limit applies");
        assert_eq!((p.tool, p.pending), (None, 0));
        for bad in [
            r#"{"event":"stop"}"#,
            r#"{"v":2,"event":"stop"}"#,
            r#"{"v":"1","event":"stop"}"#,
            r#"{"v":1}"#,
            r#"{"v":1,"event":"dance"}"#,
            r#"{"v":1,"event":7}"#,
            r#"[1]"#,
            r#"{"v":1,"event":"stop""#,
            "",
        ] {
            assert_eq!(private_mark(&format!("agent;{}", b64(bad))), None, "{bad}");
        }
        assert_eq!(private_mark("agent;not base64!"), None);
        // 8 KiB after decoding is the limit: just under is taken, just over is dropped.
        let padded = |n: usize| format!(r#"{{"v":1,"event":"stop","x":"{}"}}"#, "y".repeat(n));
        let fits = padded(PAYLOAD_MAX - padded(0).len());
        assert_eq!(fits.len(), PAYLOAD_MAX);
        assert!(private_mark(&format!("agent;{}", b64(&fits))).is_some());
        assert_eq!(private_mark(&format!("agent;{}", b64(&padded(PAYLOAD_MAX)))), None);
    }

    #[test]
    fn notifications_are_read_and_progress_reports_are_not() {
        assert_eq!(osc9_mark("Task complete"), Some(Mark::Notify("Task complete".into())));
        assert_eq!(osc9_mark("done; all 3 tests pass"), Some(Mark::Notify("done; all 3 tests pass".into())));
        for no in ["4;1;50", "4;0", "42", "9;/Users/me", "1;200", "", "  "] {
            assert_eq!(osc9_mark(no), None, "{no}");
        }
        assert_eq!(osc777_mark("notify;Codex;Turn finished"), Some(Mark::Notify("Codex: Turn finished".into())));
        assert_eq!(osc777_mark("notify;Only a title"), Some(Mark::Notify("Only a title".into())));
        assert_eq!(osc777_mark("notify;;body; with; parts"), Some(Mark::Notify("body; with; parts".into())));
        for no in ["notify;", "notify;;", "precmd;x", "notify"] {
            assert_eq!(osc777_mark(no), None, "{no}");
        }
    }

    #[test]
    fn a_command_that_names_an_agent_starts_a_session_and_its_end_clears_it() {
        let mut t = Tracker::default();
        assert_eq!(t.apply(&[Mark::Prompt], 10), Step::default(), "nothing to report before any agent");
        assert_eq!(t.apply(&run("ls -la"), 20), Step::default());
        assert_eq!((t.command(), t.session().is_some()), (Some("ls -la"), false));
        assert_eq!(t.apply(&[Mark::CommandEnd], 30), Step::default());
        assert_eq!(t.command(), None);

        let step = t.apply(&run("claude --resume"), 1000);
        assert!(step.emit);
        let s = t.session().unwrap();
        assert_eq!((s.kind.id.as_str(), s.kind.label.as_str(), s.status, s.rich, s.since, s.started_at), ("claude", "Claude Code", Status::Working, false, 1000, 1000));
        assert_eq!(t.command(), Some("claude --resume"));
        assert_eq!(
            t.agent_json(),
            json!({ "id": "claude", "label": "Claude Code", "status": "working", "reason": null, "title": null, "tool": null, "detail": null, "error": null, "rich": false, "since": 1000, "startedAt": 1000 })
        );
        // 133;D ends it.
        assert!(t.apply(&[Mark::CommandEnd], 5000).emit);
        assert_eq!((t.session(), t.command(), t.agent_json()), (None, None, Value::Null));

        // The alias decides when the typed word is not an agent; a prompt mark with no D also ends the command.
        assert!(t.apply(&[Mark::CommandText("cc -c".into()), Mark::Alias("claude".into()), Mark::CommandStart], 6000).emit);
        assert_eq!(t.session().map(|s| s.kind.id.as_str()), Some("claude"));
        assert!(t.apply(&[Mark::Prompt], 7000).emit);
        assert!(t.session().is_none());

        // The process exiting ends it too, and that event is never held back.
        assert_eq!(t.apply(&run("codex"), 7001), Step { emit: false, wake_in: Some(249) }, "inside the gap: held back");
        assert_eq!(t.exit(7002), Step::default(), "it came and went unseen: nothing to say");
        assert!(t.apply(&run("codex"), 8000).emit);
        assert!(t.exit(8001).emit);
        assert!(t.session().is_none());
        assert_eq!(t.exit(8002), Step::default(), "nothing more to say");
    }

    #[test]
    fn marks_from_two_prompt_integrations_do_not_confuse_it() {
        // Ours plus the person's own: a second C for the same command is nothing new.
        let mut t = claude();
        assert_eq!(t.apply(&[Mark::CommandStart], 1001), Step::default());
        assert_eq!(t.session().map(|s| s.started_at), Some(1000));
        // The person's C first, then our command text (and alias) for the command already running.
        let mut t = Tracker::default();
        t.apply(&[Mark::CommandStart], 10);
        assert!(t.apply(&[Mark::CommandText("gemini".into())], 11).emit);
        assert_eq!(t.session().map(|s| s.kind.id.as_str()), Some("gemini"));
        let mut t = Tracker::default();
        t.apply(&[Mark::CommandStart, Mark::CommandText("cc".into())], 10);
        assert!(t.session().is_none());
        assert!(t.apply(&[Mark::Alias("codex".into())], 11).emit);
        assert_eq!((t.session().map(|s| s.kind.id.as_str()), t.command()), (Some("codex"), Some("cc")));
        // Text announced and never started (the line was empty or the prompt came back) is forgotten.
        let mut t = Tracker::default();
        t.apply(&[Mark::CommandText("claude".into()), Mark::Prompt, Mark::CommandStart], 10);
        assert!(t.session().is_none());
        // A new command without the old one's D replaces it.
        let mut t = claude();
        assert!(t.apply(&run("ls"), 3000).emit);
        assert_eq!((t.session(), t.command()), (None, Some("ls")));
    }

    #[test]
    fn the_persons_patterns_name_agents_too() {
        let mut t = Tracker::default();
        t.set_patterns(vec![UserPattern::new("my-agent", None).unwrap(), UserPattern::new("*wrap.sh*", Some("codex")).unwrap()]);
        t.apply(&run("my-agent go"), 10);
        assert_eq!(t.session().map(|s| (s.kind.id.as_str(), s.kind.label.as_str())), Some(("unknown", "Agent")));
        // The agent's own `start` says which one it is.
        t.apply(&[ev(r#"{"v":1,"event":"start","agent":"gemini","plugin":"1.0"}"#)], 20);
        assert_eq!(t.session().map(|s| (s.kind.id.as_str(), s.plugin.as_deref(), s.rich)), Some(("gemini", Some("1.0"), true)));
        t.apply(&[Mark::CommandEnd], 30);
        t.apply(&run("./wrap.sh"), 40);
        assert_eq!(t.session().map(|s| s.kind.id.as_str()), Some("codex"));
        // A named agent is not renamed by its plugin.
        t.apply(&[ev(r#"{"v":1,"event":"start","agent":"claude"}"#)], 50);
        assert_eq!(t.session().map(|s| s.kind.id.as_str()), Some("codex"));
    }

    #[test]
    fn every_protocol_event_moves_the_status_as_the_table_says() {
        let working = Some((Status::Working, None));
        // start: working, and it records the plugin.
        let mut t = claude();
        t.apply(&[ev(r#"{"v":1,"event":"stop"}"#)], 1100);
        assert_eq!(status(&t), Some((Status::Done, None)));
        t.apply(&[ev(r#"{"v":1,"event":"start","plugin":"0.3"}"#)], 1200);
        assert_eq!((status(&t), t.session().unwrap().plugin.as_deref(), t.session().unwrap().rich), (working, Some("0.3"), true));

        // prompt: working, title updated.
        t.apply(&[ev(r#"{"v":1,"event":"fail","error":"overloaded"}"#)], 1300);
        t.apply(&[ev(r#"{"v":1,"event":"prompt","title":"Fix the login bug"}"#)], 1400);
        let s = t.session().unwrap();
        assert_eq!((s.status, s.title.as_deref(), s.error.as_deref(), s.since), (Status::Working, Some("Fix the login bug"), None, 1400));

        // tool: unchanged while working (the tool is noted, `since` stays) ...
        t.apply(&[ev(r#"{"v":1,"event":"tool","tool":"Read"}"#)], 1500);
        let s = t.session().unwrap();
        assert_eq!((s.status, s.tool.as_deref(), s.since), (Status::Working, Some("Read"), 1400));

        // permission: waiting, tool and detail kept.
        t.apply(&[ev(r#"{"v":1,"event":"permission","tool":"Bash","detail":"rm -rf build"}"#)], 1600);
        let s = t.session().unwrap();
        assert_eq!((s.status, s.reason, s.tool.as_deref(), s.detail.as_deref(), s.since), (Status::Waiting, Some(Reason::Permission), Some("Bash"), Some("rm -rf build"), 1600));
        assert_eq!(t.agent_json()["reason"], "permission");

        // ... tool: working again when it was waiting.
        t.apply(&[ev(r#"{"v":1,"event":"tool","tool":"Bash"}"#)], 1700);
        let s = t.session().unwrap();
        assert_eq!((s.status, s.reason, s.tool.as_deref(), s.detail.as_deref()), (Status::Working, None, Some("Bash"), None));

        // question and input: waiting with their own reasons.
        t.apply(&[ev(r#"{"v":1,"event":"question","detail":"Which database?"}"#)], 1800);
        assert_eq!((status(&t), t.session().unwrap().detail.as_deref()), (Some((Status::Waiting, Some(Reason::Question))), Some("Which database?")));
        t.apply(&[event("input")], 1900);
        assert_eq!((status(&t), t.session().unwrap().since), (Some((Status::Waiting, Some(Reason::Input))), 1800), "still waiting: `since` stays");
        assert_eq!(t.agent_json()["reason"], "input");

        // stop: unchanged while background tasks are pending, else done.
        t.apply(&[event("prompt")], 2000);
        t.apply(&[ev(r#"{"v":1,"event":"stop","pending":2}"#)], 2100);
        assert_eq!(status(&t), working);
        t.apply(&[ev(r#"{"v":1,"event":"stop","pending":0}"#)], 2200);
        assert_eq!((status(&t), t.session().unwrap().since), (Some((Status::Done, None)), 2200));

        // fail: failed, error kept.
        t.apply(&[ev(r#"{"v":1,"event":"fail","error":"rate_limit"}"#)], 2300);
        assert_eq!((status(&t), t.session().unwrap().error.as_deref()), (Some((Status::Failed, None)), Some("rate_limit")));
        assert_eq!(t.agent_json()["error"], "rate_limit");

        // idle: unchanged.
        let before = t.session().cloned();
        t.apply(&[event("idle")], 2400);
        assert_eq!(t.session().cloned(), before);

        // Anything else was never a mark; end: session cleared.
        assert_eq!(private_mark(&format!("agent;{}", b64(r#"{"v":1,"event":"compact"}"#))), None);
        assert!(t.apply(&[event("end")], 3000).emit);
        assert!(t.session().is_none());
        assert_eq!(t.command(), Some("claude"), "the command itself is still running");
        // After `end`, only `start` opens a session again.
        t.apply(&[event("prompt"), event("stop")], 3100);
        assert!(t.session().is_none());
    }

    #[test]
    fn start_opens_a_session_when_no_command_named_one() {
        // Shell integration off: no command text at all.
        let mut t = Tracker::default();
        for name in ["prompt", "tool", "permission", "question", "input", "stop", "fail", "idle", "end"] {
            assert_eq!(t.apply(&[event(name)], 5), Step::default(), "{name} alone opens nothing");
        }
        assert!(t.apply(&[ev(r#"{"v":1,"event":"start","agent":"opencode","title":"hello"}"#)], 10).emit);
        let s = t.session().unwrap();
        assert_eq!((s.kind.id.as_str(), s.kind.label.as_str(), s.status, s.rich, s.title.as_deref()), ("opencode", "OpenCode", Status::Working, true, Some("hello")));
        assert_eq!(t.command(), None);
        t.apply(&[event("end")], 20);
        // An agent the table does not know keeps the name it gave; one that gave none is "unknown".
        t.apply(&[ev(r#"{"v":1,"event":"start","agent":"My Bot"}"#)], 400);
        assert_eq!(t.session().map(|s| (s.kind.id.as_str(), s.kind.label.as_str())), Some(("mybot", "My Bot")));
        assert!(t.exit(800).emit);
        t.apply(&[event("start")], 900);
        assert_eq!(t.session().map(|s| s.kind.id.as_str()), Some("unknown"));
    }

    #[test]
    fn a_notification_means_done_until_the_agent_speaks_the_protocol() {
        let mut t = claude();
        assert!(t.apply(&[Mark::Notify("Claude is waiting for your input".into())], 2000).emit);
        let s = t.session().unwrap();
        assert_eq!((s.status, s.detail.as_deref(), s.rich, s.since), (Status::Done, Some("Claude is waiting for your input"), false, 2000));
        // Enter starts the next turn of an agent that reports nothing itself; other keys do not.
        assert_eq!(t.input(b"fix it", 3000), Step::default());
        assert!(t.input(b"\r", 3001).emit);
        assert_eq!((status(&t), t.session().unwrap().detail.as_deref()), (Some((Status::Working, None)), None));
        // Once rich, notifications no longer decide the status, and neither does Enter.
        t.apply(&[event("idle")], 4000);
        assert!(t.session().unwrap().rich);
        assert_eq!(t.apply(&[Mark::Notify("ping".into())], 4001), Step::default());
        assert_eq!((status(&t), t.session().unwrap().detail.as_deref()), (Some((Status::Working, None)), None));
        t.apply(&[event("stop")], 5000);
        t.input(b"\r", 5001);
        assert_eq!(status(&t), Some((Status::Done, None)));
        // With no agent session a notification is nothing.
        let mut t = Tracker::default();
        t.apply(&run("make"), 10);
        assert_eq!(t.apply(&[Mark::Notify("built".into())], 20), Step::default());
        assert!(t.session().is_none());
    }

    #[test]
    fn ctrl_c_cancels_after_two_quiet_seconds() {
        // Working, Ctrl-C, silence: cancelled when the window closes, and the caller is asked to wake then.
        let mut t = claude();
        assert_eq!(t.input(b"\x03", 10_000), Step { emit: false, wake_in: Some(2000) });
        assert_eq!(t.wake(11_999), Step { emit: false, wake_in: Some(1) }, "one millisecond early: still working");
        assert_eq!(status(&t), Some((Status::Working, None)));
        assert!(t.wake(12_000).emit);
        assert_eq!((status(&t), t.session().unwrap().since), (Some((Status::Cancelled, None)), 12_000));
        assert_eq!(t.agent_json()["status"], "cancelled");

        // A reader that comes after the window sees it without any wake-up (lazy), and the event still follows.
        let mut t = claude();
        t.apply(&[event("permission")], 5000);
        t.input(b"y\x03", 10_000);
        t.refresh(11_000);
        assert_eq!(status(&t), Some((Status::Waiting, Some(Reason::Permission))));
        t.refresh(12_500);
        assert_eq!(status(&t), Some((Status::Cancelled, None)));
        assert!(t.wake(12_500).emit);

        // Any protocol event but `idle` inside the window answers the Ctrl-C.
        let mut t = claude();
        t.input(b"\x03", 10_000);
        t.apply(&[event("idle")], 10_500);
        t.apply(&[event("tool")], 11_000);
        t.wake(12_000);
        assert_eq!(status(&t), Some((Status::Working, None)));
        let mut t = claude();
        t.input(b"\x03", 10_000);
        t.apply(&[event("idle")], 10_500);
        assert!(t.wake(12_000).emit, "idle alone does not answer it");
        assert_eq!(status(&t), Some((Status::Cancelled, None)));
        // A cancelled agent that reports again is working again.
        t.apply(&[event("prompt")], 13_000);
        assert_eq!(status(&t), Some((Status::Working, None)));

        // The command ending inside the window ends the session instead.
        let mut t = claude();
        t.input(b"\x03", 10_000);
        assert!(t.apply(&[Mark::CommandEnd], 10_300).emit);
        assert_eq!(t.wake(12_000), Step::default());
        assert!(t.session().is_none());

        // Ctrl-C does nothing to a finished turn or to a terminal with no agent.
        let mut t = claude();
        t.apply(&[event("stop")], 2000);
        assert_eq!(t.input(b"\x03", 10_000), Step::default());
        t.wake(13_000);
        assert_eq!(status(&t), Some((Status::Done, None)));
        let mut t = Tracker::default();
        assert_eq!(t.input(b"\x03", 10), Step::default());

        // A second Ctrl-C restarts the window; the earlier wake-up finds nothing due and asks again.
        let mut t = claude();
        t.input(b"\x03", 10_000);
        assert_eq!(t.input(b"\x03", 11_000).wake_in, None, "the first wake-up is still pending");
        assert_eq!(t.wake(12_000), Step { emit: false, wake_in: Some(1000) });
        assert!(t.wake(13_000).emit);
    }

    #[test]
    fn events_are_only_for_changes_and_a_flood_is_sent_as_one() {
        let mut t = claude();
        // Same status and reason: no event, whatever else changed.
        assert_eq!(t.apply(&[ev(r#"{"v":1,"event":"prompt","title":"a"}"#), ev(r#"{"v":1,"event":"tool","tool":"Read"}"#)], 2000), Step::default());
        assert!(t.apply(&[event("permission")], 3000).emit);
        assert_eq!(t.apply(&[event("permission")], 4000), Step::default());
        assert!(t.apply(&[event("question")], 5000).emit, "a new reason is a change");

        // A burst inside the gap: one wake-up is asked for, and it sends the latest state once.
        assert_eq!(t.apply(&[event("tool")], 5010), Step { emit: false, wake_in: Some(240) });
        for at in 5020..5200 {
            let name = if at % 2 == 0 { "permission" } else { "tool" };
            assert_eq!(t.apply(&[event(name)], at), Step::default(), "held back at {at}");
        }
        assert_eq!(status(&t), Some((Status::Working, None)));
        assert_eq!(t.wake(5250), Step { emit: true, wake_in: None });
        assert_eq!(t.wake(5600), Step::default());

        // A change undone inside the gap is no change at all.
        assert!(t.apply(&[event("stop")], 6000).emit);
        t.apply(&[event("prompt")], 6010);
        t.apply(&[event("stop")], 6020);
        assert_eq!(t.wake(6250), Step::default());

        // A session replaced by another with the same status is still a change.
        let mut t = claude();
        assert!(t.apply(&[Mark::CommandEnd, Mark::CommandText("claude".into()), Mark::CommandStart], 9000).emit);
        assert_eq!(t.session().map(|s| s.started_at), Some(9000));
    }
}
