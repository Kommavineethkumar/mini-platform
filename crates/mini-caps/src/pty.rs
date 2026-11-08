//! `host.pty` — pseudo-terminal sessions, plus the global [`PtyManager`] the host's WebSocket bridge attaches to.
//!
//! Threads per session (all block in the kernel, none poll): a reader (pty → coalescing pipe), a flusher
//! (pipe → scrollback + broadcast, honouring client flow control, see [`crate::pty_stream`]), a writer
//! (mpsc → pty, also applies resizes) and a waiter (reaps the child, emits `pty.exit`).
use crate::pty_stream::{FlowClient, FlowGate, Pipe, FLOW_HIGH, FLOW_LOW, FLOW_STALL, FLUSH_MAX, FLUSH_WINDOW, PENDING_MAX, READ_BUF};
use crate::roots::{expand, Roots};
use crate::util::*;
use base64::Engine;
use mini_contract::*;
use portable_pty::{ChildKiller, CommandBuilder, PtySize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::{broadcast, mpsc};

pub const SCROLLBACK_BYTES: usize = 256 * 1024;
pub const MAX_FINISHED: usize = 8;
const MAX_RUNNING: usize = 32;
const MAX_WRITE: usize = 1024 * 1024;

/// What a client sends to a session.
pub enum PtyInput {
    Data(Vec<u8>),
    Resize { cols: u16, rows: u16 },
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
    cwd: String,
    shell: String,
    pid: Option<u32>,
    started_at: i64,
    size: Mutex<(u16, u16)>,
    state: Mutex<State>,
    exited: AtomicBool,
    input: mpsc::UnboundedSender<PtyInput>,
    out: broadcast::Sender<Vec<u8>>,
    scrollback: Mutex<VecDeque<u8>>,
    flow: Arc<FlowGate>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
}

impl Session {
    fn info(&self) -> Value {
        let (cols, rows) = *lock(&self.size);
        let st = lock(&self.state);
        json!({
            "id": self.id,
            "cwd": self.cwd,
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
}

/// Options for [`PtyManager::spawn`]. `cwd` must already be validated by the caller.
pub struct SpawnOptions {
    pub cwd: PathBuf,
    pub shell: Option<String>,
    /// Arguments for the shell. `None` → `-l` for the default shell, none for an explicit one.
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
        let rx = s.out.subscribe();
        let snapshot = snapshot_of(&sb);
        drop(sb);
        Some((s.input.clone(), rx, snapshot))
    }

    /// Like [`PtyManager::attach`], plus a flow-control handle registered atomically with the snapshot (the replay counts
    /// as sent). The handle only gates the session's output after [`FlowClient::enable`]; dropping it unregisters.
    pub fn attach_flow(&self, id: &str) -> Option<(Attached, FlowClient)> {
        let s = lock(&self.reg).sessions.get(id).cloned()?;
        let sb = lock(&s.scrollback);
        let rx = s.out.subscribe();
        let snapshot = snapshot_of(&sb);
        let flow = s.flow.register(snapshot.len());
        drop(sb);
        Some(((s.input.clone(), rx, snapshot), flow))
    }

    /// `Some(exit code)` once the session has ended (`Some(None)` when the code is unknown), `None` while it runs or
    /// when there is no such session.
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

    pub fn write(&self, id: &str, data: Vec<u8>) -> MiniResult<()> {
        let s = self.get(id)?;
        if s.exited.load(Ordering::SeqCst) {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                "the terminal session has ended",
            ));
        }
        s.input
            .send(PtyInput::Data(data))
            .map_err(|_| MiniError::new(ErrorCode::Conflict, "the terminal session has ended"))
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

    /// Kill every running session (host shutdown).
    pub fn kill_all(&self) {
        let ids: Vec<String> = lock(&self.reg).sessions.keys().cloned().collect();
        for id in ids {
            let _ = self.kill(&id);
        }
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
        let running = lock(&self.reg)
            .sessions
            .values()
            .filter(|s| !s.exited.load(Ordering::SeqCst))
            .count();
        if running >= MAX_RUNNING {
            return Err(MiniError::new(
                ErrorCode::Conflict,
                format!("too many open terminals (limit {MAX_RUNNING})"),
            ));
        }
        let (shell, default_args) = match &opts.shell {
            Some(s) => (s.clone(), Vec::new()),
            None => (default_shell(), vec!["-l".to_string()]),
        };
        let args = opts.args.clone().unwrap_or(default_args);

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
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| MiniError::invalid(format!("could not start `{shell}`: {e}")))?;
        // The slave end must be closed here, otherwise the reader never sees EOF.
        drop(pair.slave);
        let pid = child.process_id();
        let killer = child.clone_killer();
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| MiniError::internal(format!("terminal reader: {e}")))?;
        let mut writer = pair
            .master
            .take_writer()
            .map_err(|e| MiniError::internal(format!("terminal writer: {e}")))?;
        let master = pair.master;

        let (in_tx, mut in_rx) = mpsc::unbounded_channel::<PtyInput>();
        let (out_tx, _) = broadcast::channel::<Vec<u8>>(256);
        let id = new_id("pty");
        let session = Arc::new(Session {
            id: id.clone(),
            owner: opts.owner.clone(),
            cwd: opts.cwd.to_string_lossy().into_owned(),
            shell: shell.clone(),
            pid,
            started_at: now_ms(),
            size: Mutex::new((opts.cols, opts.rows)),
            state: Mutex::new(State::default()),
            exited: AtomicBool::new(false),
            input: in_tx,
            out: out_tx,
            scrollback: Mutex::new(VecDeque::new()),
            flow: Arc::new(FlowGate::default()),
            killer: Mutex::new(killer),
        });
        lock(&self.reg).sessions.insert(id.clone(), session.clone());
        let info = session.info();

        // pty -> pipe (coalescing); pipe -> scrollback + subscribers (honouring client flow control)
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
                while let Some(chunk) = pipe.next() {
                    // Pause here (not in the reader) so the pipe fills and the child blocks on its write.
                    s.flow.wait(FLOW_HIGH, FLOW_LOW, FLOW_STALL, &s.exited);
                    let n = chunk.len();
                    let mut sb = lock(&s.scrollback);
                    sb.extend(chunk.as_slice());
                    if sb.len() > SCROLLBACK_BYTES {
                        let extra = sb.len() - SCROLLBACK_BYTES;
                        sb.drain(..extra);
                    }
                    // Sent while holding the lock so attach() sees a consistent snapshot.
                    s.flow.sent(n);
                    let _ = s.out.send(chunk);
                }
                let _ = done_tx.send(());
            })?;
        }

        // clients -> pty (also owns the master so resize works and the pty stays open)
        {
            let s = session.clone();
            spawn_thread("pty-writer", move || {
                while let Some(msg) = in_rx.blocking_recv() {
                    match msg {
                        PtyInput::Data(d) => {
                            if writer.write_all(&d).and_then(|_| writer.flush()).is_err()
                                && s.exited.load(Ordering::SeqCst)
                            {
                                break;
                            }
                        }
                        PtyInput::Resize { cols, rows } => {
                            if s.exited.load(Ordering::SeqCst) {
                                break; // wake-up sent by the waiter
                            }
                            let _ = master.resize(PtySize {
                                rows,
                                cols,
                                pixel_width: 0,
                                pixel_height: 0,
                            });
                        }
                    }
                }
                drop(master);
            })?;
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
                // Give the reader a moment to drain what the child wrote before it exited.
                let _ = done_rx.recv_timeout(Duration::from_millis(300));
                // End of stream for attached clients: an empty message, sent after the exit status is recorded.
                let _ = s.out.send(Vec::new());
                let _ = s.input.send(PtyInput::Resize { cols: 0, rows: 0 }); // wake the writer so it can exit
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

fn snapshot_of(sb: &VecDeque<u8>) -> Vec<u8> {
    let (a, b) = sb.as_slices();
    let mut v = Vec::with_capacity(a.len() + b.len());
    v.extend_from_slice(a);
    v.extend_from_slice(b);
    v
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
        &["spawn", "write", "resize", "kill", "list"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "spawn" | "write" => SideEffect::External,
            "kill" => SideEffect::Local,
            _ => SideEffect::None,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            let mgr = PtyManager::global();
            match call.op.as_str() {
                "spawn" => {
                    let cwd = spawn_cwd(&call)?;
                    let shell = opt_str(&call.args, "shell").map(String::from);
                    if let Some(s) = &shell {
                        if !Path::new(s).is_absolute() || !Path::new(s).is_file() {
                            return Err(MiniError::invalid(
                                "`shell` must be the absolute path of an installed shell",
                            ));
                        }
                    }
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
                    json(blocking(move || PtyManager::global().spawn(opts, env)).await?)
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
                    mgr.kill(id)?;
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
                other => Err(unknown_op("host.pty", other)),
            }
        })
    }
}
