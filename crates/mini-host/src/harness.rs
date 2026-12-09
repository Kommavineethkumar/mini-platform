//! Trust (TRUST-SPEC.md 6.1, step 10; TRUST-HOST.md Part 3): the lasting yeses a harness keeps for itself. Claude
//! Code's "Allow for this conversation", Codex's `acceptForSession` and an ACP agent's `allow_always` are kept by the
//! agent, not by Mini, for as long as its process runs. Mini cannot bound them, so it shows each as a `harness` line
//! that lasts exactly as long as the process, and striking one ends the process.
//!
//! The registry is in memory only, on `HostState` (through its kept-agent `Sessions`): every agent process a turn starts
//! is registered here with a [`Mark`] the process's session holds, and when the session is dropped (the turn failed or
//! was stopped, the agent went idle, Mini ended it) its lines go with it.

use mini_contract::{now_ms, ActionKind, Risk};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock, Weak};
use tokio::sync::watch;

/// One agent process, as Mini knows it.
pub(crate) type ProcessId = u64;

/// What the host is told when a line changes.
type OnChange = Box<dyn Fn(&str) + Send + Sync>;
/// What the host is told when a line ends with its agent's process (it logs `trust.ended`).
type OnEnded = Box<dyn Fn(&Line) + Send + Sync>;

/// When a struck harness line ends its agent (TRUST-SPEC.md 6.5).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum End {
    /// Once the turn that is running finishes (the default). An agent with no turn running ends now.
    AfterTurn,
    /// Now: a running turn fails with [`STRUCK`].
    Now,
}

/// What a turn ended now comes to.
pub(crate) const STRUCK: &str = "Mini ended this agent because you struck its permission.";

/// A lasting yes a harness keeps, as the person gave it.
#[derive(Debug, Clone)]
pub(crate) struct Grant {
    pub kind: ActionKind,
    /// What the agent's choice covers, in its own terms ("Bash(npm test:*)", "command").
    pub action: String,
    /// The place the call that asked worked in, or `*`.
    pub r#where: String,
    pub risk: Risk,
    /// The request the person answered.
    pub request_id: String,
    /// The surface the person answered on.
    pub via: Option<String>,
}

/// A harness line as the registry holds it.
#[derive(Debug, Clone)]
pub(crate) struct Line {
    /// `<agentId>:<n>`.
    pub id: String,
    pub agent_id: String,
    pub agent_name: String,
    /// `claude`, `codex` or `acp`.
    pub harness: &'static str,
    pub grant: Grant,
    pub given_at: i64,
    /// Struck while a turn was running: the agent ends when the turn finishes.
    pub revoked_at: Option<i64>,
}

struct Proc {
    agent_id: String,
    agent_name: String,
    harness: &'static str,
    /// Tells a running turn to end now.
    end_now: watch::Sender<bool>,
    /// The agent is not kept once its turn finishes.
    end_after_turn: bool,
    lines: Vec<Line>,
}

#[derive(Default)]
struct Inner {
    next_process: AtomicU64,
    next_line: AtomicU64,
    procs: Mutex<HashMap<ProcessId, Proc>>,
    /// Called with a line id when a harness line appears, is struck or ends (the host emits `trust.changed`).
    on_change: OnceLock<OnChange>,
    /// Called with each line that ended because its process ended.
    on_ended: OnceLock<OnEnded>,
}

impl Inner {
    fn changed(&self, line_id: &str) {
        if let Some(f) = self.on_change.get() {
            f(line_id);
        }
    }
}

/// The registry of agent processes and the lasting yeses they keep.
#[derive(Default, Clone)]
pub(crate) struct Harness(Arc<Inner>);

/// The harness name of a protocol, for lines and cards.
pub(crate) fn harness_of(protocol: crate::acp_registration::Protocol) -> &'static str {
    use crate::acp_registration::Protocol;
    match protocol {
        Protocol::Claude => "claude",
        Protocol::Codex => "codex",
        Protocol::Acp => "acp",
        Protocol::Pi => "pi",
    }
}

/// Held by an agent's session. Dropping it (the process ended) drops the process's lines.
pub(crate) struct Mark {
    inner: Weak<Inner>,
    id: ProcessId,
}

impl Mark {
    pub(crate) fn id(&self) -> ProcessId {
        self.id
    }
}

impl Drop for Mark {
    fn drop(&mut self) {
        let Some(inner) = self.inner.upgrade() else { return };
        let ended = inner.procs.lock().unwrap().remove(&self.id);
        for line in ended.into_iter().flat_map(|p| p.lines) {
            if let Some(f) = inner.on_ended.get() {
                f(&line);
            }
            inner.changed(&format!("harness:{}", line.id));
        }
    }
}

impl Harness {
    /// Has `f` called with a line id whenever a harness line appears, is struck or ends. Set once, by the host.
    pub(crate) fn on_change(&self, f: impl Fn(&str) + Send + Sync + 'static) {
        let _ = self.0.on_change.set(Box::new(f));
    }

    /// Has `f` called with each line that ends because its agent's process ended. Set once, by the host.
    pub(crate) fn on_ended(&self, f: impl Fn(&Line) + Send + Sync + 'static) {
        let _ = self.0.on_ended.set(Box::new(f));
    }

    /// Registers an agent process a turn started.
    pub(crate) fn started(&self, agent_id: &str, agent_name: &str, harness: &'static str) -> Mark {
        let id = self.0.next_process.fetch_add(1, Ordering::Relaxed) + 1;
        let proc = Proc {
            agent_id: agent_id.to_string(),
            agent_name: agent_name.to_string(),
            harness,
            end_now: watch::channel(false).0,
            end_after_turn: false,
            lines: Vec::new(),
        };
        self.0.procs.lock().unwrap().insert(id, proc);
        Mark { inner: Arc::downgrade(&self.0), id }
    }

    /// The harness name and the agent's name of a live process.
    pub(crate) fn who(&self, process: ProcessId) -> Option<(&'static str, String)> {
        self.0.procs.lock().unwrap().get(&process).map(|p| (p.harness, p.agent_name.clone()))
    }

    /// Records the lasting yes the person gave process `process`. `None` when the process has ended (or is ending): its
    /// choice went with it. Returns the line.
    pub(crate) fn record(&self, process: ProcessId, grant: Grant) -> Option<Line> {
        let line = {
            let mut procs = self.0.procs.lock().unwrap();
            let p = procs.get_mut(&process).filter(|p| !p.end_after_turn && !*p.end_now.borrow())?;
            let n = self.0.next_line.fetch_add(1, Ordering::Relaxed) + 1;
            let line = Line {
                id: format!("{}:{n}", p.agent_id),
                agent_id: p.agent_id.clone(),
                agent_name: p.agent_name.clone(),
                harness: p.harness,
                grant,
                given_at: now_ms(),
                revoked_at: None,
            };
            p.lines.push(line.clone());
            line
        };
        self.0.changed(&format!("harness:{}", line.id));
        Some(line)
    }

    /// Every harness line of every live process.
    pub(crate) fn lines(&self) -> Vec<Line> {
        self.0.procs.lock().unwrap().values().flat_map(|p| p.lines.iter().cloned()).collect()
    }

    /// Strikes line `id` (`<agentId>:<n>`): every line of its process is marked struck, since ending the process (which
    /// is what striking does, see `Sessions::end_thread`) ends them all. Returns the struck line and its process, `None`
    /// when there is no such line (its process ended, or it never was).
    pub(crate) fn strike(&self, id: &str) -> Option<(Line, ProcessId)> {
        let now = now_ms();
        let (line, process, others) = {
            let mut procs = self.0.procs.lock().unwrap();
            let (process, p) = procs.iter_mut().find(|(_, p)| p.lines.iter().any(|l| l.id == id))?;
            for l in &mut p.lines {
                l.revoked_at.get_or_insert(now);
            }
            let line = p.lines.iter().find(|l| l.id == id).cloned()?;
            let others: Vec<String> = p.lines.iter().filter(|l| l.id != id).map(|l| l.id.clone()).collect();
            (line, *process, others)
        };
        for other in others {
            self.0.changed(&format!("harness:{other}"));
        }
        Some((line, process))
    }

    /// Tells process `process` to end once its turn finishes, and with [`End::Now`] also now.
    pub(crate) fn end(&self, process: ProcessId, when: End) {
        if let Some(p) = self.0.procs.lock().unwrap().get_mut(&process) {
            p.end_after_turn = true;
            if when == End::Now {
                p.end_now.send_replace(true);
            }
        }
    }

    /// Whether process `process` is to end once its turn finishes (it was struck, or ended outright).
    pub(crate) fn ends_after_turn(&self, process: ProcessId) -> bool {
        self.0.procs.lock().unwrap().get(&process).is_some_and(|p| p.end_after_turn)
    }

    /// Completes when process `process` is told to end now. Never, for a process Mini does not know.
    pub(crate) fn ended_now(&self, process: ProcessId) -> impl std::future::Future<Output = ()> + Send + 'static {
        let rx = self.0.procs.lock().unwrap().get(&process).map(|p| p.end_now.subscribe());
        async move {
            match rx {
                Some(mut rx) => {
                    if rx.wait_for(|now| *now).await.is_err() {
                        std::future::pending::<()>().await
                    }
                }
                None => std::future::pending::<()>().await,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn grant() -> Grant {
        Grant { kind: ActionKind::Run, action: "Bash(ls:*)".into(), r#where: "/tmp/w".into(), risk: Risk::Low, request_id: "r1".into(), via: None }
    }

    #[test]
    fn a_line_lives_exactly_as_long_as_its_process() {
        let h = Harness::default();
        let seen = Arc::new(Mutex::new(Vec::<String>::new()));
        let log = seen.clone();
        h.on_change(move |id| log.lock().unwrap().push(id.to_string()));
        let mark = h.started("acct", "Claude Code", "claude");
        let line = h.record(mark.id(), grant()).expect("recorded");
        assert_eq!(line.id, "acct:1");
        assert_eq!(h.lines().len(), 1);
        assert_eq!(h.who(mark.id()), Some(("claude", "Claude Code".into())));
        let ended = Arc::new(Mutex::new(Vec::<String>::new()));
        let log = ended.clone();
        h.on_ended(move |l| log.lock().unwrap().push(l.id.clone()));
        drop(mark);
        assert!(h.lines().is_empty(), "the process ended, and its line with it");
        assert_eq!(*seen.lock().unwrap(), ["harness:acct:1", "harness:acct:1"], "appeared, then ended");
        assert_eq!(*ended.lock().unwrap(), ["acct:1"], "the host is told the line ended, to log trust.ended");
    }

    #[test]
    fn a_struck_line_ends_its_process_and_nothing_more_is_recorded_for_it() {
        let h = Harness::default();
        let mark = h.started("acct", "Codex", "codex");
        let line = h.record(mark.id(), grant()).unwrap();
        assert!(!h.ends_after_turn(mark.id()));
        let (struck, process) = h.strike(&line.id).unwrap();
        assert_eq!(process, mark.id());
        assert!(struck.revoked_at.is_some());
        h.end(process, End::AfterTurn);
        assert!(h.ends_after_turn(mark.id()), "the agent is not kept after its turn");
        assert!(h.record(mark.id(), grant()).is_none(), "an ending agent keeps no new yes");
        assert!(h.strike("acct:99").is_none());
    }

    #[tokio::test]
    async fn striking_now_tells_the_running_turn() {
        let h = Harness::default();
        let mark = h.started("acct", "Agent", "acp");
        let line = h.record(mark.id(), grant()).unwrap();
        let ended = h.ended_now(mark.id());
        let (_, process) = h.strike(&line.id).unwrap();
        h.end(process, End::Now);
        tokio::time::timeout(std::time::Duration::from_secs(1), ended).await.expect("told to end now");
    }
}
