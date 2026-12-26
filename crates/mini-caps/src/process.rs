//! `host.process`: foreground and app-owned background commands.
//!
//! Background tasks retain the newest 1 MiB of merged output. Every pipe chunk has a
//! [stdout] or [stderr] prefix; ordering is arrival order, not a total order of writes.
//! Cursors count raw bytes including tags; UTF-8 is decoded lossily per read.
//! Reads behind the retained window set truncatedBefore. At most eight tasks run
//! per app, for at most two hours each. The latest 64 records per app are retained;
//! completed records are evicted oldest first. Tables are in-memory and disappear
//! with the host. Children use kill_on_drop and process-group cleanup.
//!
//! `run` and `start` reach whatever the person's own account reaches. `runClosed` / `startClosed` and `runOnline` /
//! `startOnline` run the same command in a closed space ([`crate::sandbox`]), as operations of their own so that a yes
//! to one is never a yes to a wider one (a rule names the operation). `limits` says what this computer can enforce.
use crate::roots::Roots;
use crate::sandbox::{self, Guard, Plan, Reach};
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};

pub const MAX_OUTPUT: usize = 1024 * 1024;
const DEFAULT_TIMEOUT_MS: u64 = 30_000;
const MAX_TIMEOUT_MS: u64 = 10 * 60_000;
/// How many ports a confined program gets.
const CONFINED_PORTS: usize = 4;
const MAX_STDIN: usize = 10 * 1024 * 1024;
pub use crate::util::PASS_ENV;

type Tasks = std::sync::Mutex<std::collections::HashMap<String, Task>>;
type Table = std::sync::Arc<Tasks>;

/// Every live [`ProcessCap`]'s task table, so the host can end an app's tasks when it stops the app, whichever
/// instance started them. Dead entries are pruned whenever the list is used.
static TABLES: std::sync::Mutex<Vec<std::sync::Weak<Tasks>>> = std::sync::Mutex::new(Vec::new());

fn live_tables() -> Vec<Table> {
    let mut tables = lock(&TABLES);
    tables.retain(|t| t.strong_count() > 0);
    tables.iter().filter_map(std::sync::Weak::upgrade).collect()
}

/// Ask every running background task of `owner` to stop; its supervisor kills the process group and records
/// `killed`. A task still being spawned is killed as soon as it starts. Returns how many tasks were asked.
pub fn kill_owned_by(owner: &str) -> usize {
    let mut asked = 0;
    for table in live_tables() {
        for task in lock(&table).values_mut().filter(|t| t.owner == owner && t.state == "running") {
            task.stopping = true;
            if let Some(kill) = task.kill.take() { let _ = kill.send(()); }
            asked += 1;
        }
    }
    asked
}

/// Can this computer hold a command in to the workspace folder, with no internet (`runClosed`)? True only once the sandbox's
/// own try to get out has failed here. The first call makes that try, so not from an async task.
pub fn holds_commands_in(profile: &std::path::Path) -> bool {
    sandbox::support(profile, Reach::Closed).is_ok()
}

/// Background tasks of `owner` that have not yet ended (a killed task counts until its supervisor records it).
pub fn running_owned_by(owner: &str) -> usize {
    live_tables().iter().map(|table| lock(table).values().filter(|t| t.owner == owner && t.state == "running").count()).sum()
}

pub struct ProcessCap {
    tasks: Table,
}
impl Default for ProcessCap {
    fn default() -> Self {
        let tasks = Table::default();
        let mut tables = lock(&TABLES);
        tables.retain(|t| t.strong_count() > 0);
        tables.push(std::sync::Arc::downgrade(&tasks));
        Self { tasks }
    }
}
impl Drop for ProcessCap {
    fn drop(&mut self) {
        if let Ok(mut tasks) = self.tasks.lock() {
            for task in tasks.values_mut() {
                if let Some(kill) = task.kill.take() { let _ = kill.send(()); }
            }
        }
    }
}
struct Task {
    owner: String,
    state: &'static str,
    started: i64,
    ended: Option<i64>,
    code: Option<i32>,
    bytes: std::collections::VecDeque<u8>,
    cursor: u64,
    kill: Option<tokio::sync::oneshot::Sender<()>>,
    /// Set by [`kill_owned_by`]; a placeholder that is still spawning reads it when its kill sender is ready.
    stopping: bool,
    /// Protected files a closed command changed, and Mini put back.
    put_back: Vec<String>,
}
struct GroupGuard(Option<u32>);
impl Drop for GroupGuard { fn drop(&mut self) { kill_group(self.0); } }

/// How often a running closed command is checked for changes to files other programs act on ([`Guard`]).
const LOOK_EVERY: Duration = Duration::from_millis(250);
/// What a command that changed one is told.
const PROTECTED: &str = "Stopped: it tried to change files that other programs act on by themselves (such as git's settings or hooks). Mini put them back.";

/// A command in the closed space, from before it starts until all of it has ended. However it ends (also when the caller
/// is gone), what it started is stopped and the protected files are put back.
struct ClosedRun {
    guard: Guard,
    leader: Option<u32>,
    done: bool,
    /// Holds the command's own temp folder, which goes with it.
    _plan: Plan,
}
impl ClosedRun {
    fn finish(&mut self) -> Vec<String> {
        if std::mem::replace(&mut self.done, true) { return Vec::new(); }
        kill_group(self.leader);
        sandbox::end_all(self.leader);
        self.guard.put_back()
    }
    /// [`Self::finish`] off the async threads: it reads the process list and the guarded files.
    async fn finished(mut self) -> Vec<String> {
        tokio::task::spawn_blocking(move || self.finish()).await.unwrap_or_default()
    }
}
impl Drop for ClosedRun { fn drop(&mut self) { self.finish(); } }

/// Comes back when the command has changed a protected file; never for one that runs outside the closed space.
async fn breach(closed: Option<&ClosedRun>) {
    let Some(run) = closed else { return std::future::pending().await };
    loop {
        tokio::time::sleep(LOOK_EVERY).await;
        if !run.guard.changed().is_empty() { return; }
    }
}

/// `(in the background, how far it may reach)` for an operation that starts a command. `None`: not held by [`sandbox`]. `run`
/// and `start` reach everything; `confined` and `confinedStart` are held to one project folder by [`crate::confine`].
fn starts(op: &str) -> Option<(bool, Option<Reach>)> {
    Some(match op {
        "run" => (false, None),
        "start" => (true, None),
        "runClosed" => (false, Some(Reach::Closed)),
        "startClosed" => (true, Some(Reach::Closed)),
        "runOnline" => (false, Some(Reach::Online)),
        "startOnline" => (true, Some(Reach::Online)),
        "confined" => (false, None),
        "confinedStart" => (true, None),
        _ => return None,
    })
}
async fn drain<R: AsyncRead + Unpin>(mut reader: R, tasks: std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, Task>>>, id: String, tag: &'static [u8]) {
    let mut buf = [0; 8192];
    while let Ok(n) = reader.read(&mut buf).await {
        if n == 0 { break; }
        let mut table = lock(&tasks);
        let Some(task) = table.get_mut(&id) else { break };
        append_capped(&mut task.bytes, &mut task.cursor, tag, &buf[..n]);
    }
}

/// Append `tag` then `data` to a ring capped at [`MAX_OUTPUT`] bytes (oldest bytes dropped), advancing `cursor` by
/// every byte appended. Bulk copies instead of a push per byte.
fn append_capped(bytes: &mut std::collections::VecDeque<u8>, cursor: &mut u64, tag: &[u8], data: &[u8]) {
    for part in [tag, data] {
        *cursor += part.len() as u64;
        let part = &part[part.len().saturating_sub(MAX_OUTPUT)..];
        let excess = (bytes.len() + part.len()).saturating_sub(MAX_OUTPUT);
        bytes.drain(..excess.min(bytes.len()));
        bytes.extend(part);
    }
}

fn allowed(constraints: &Value, command: &str) -> bool {
    constraints
        .get("commands")
        .and_then(Value::as_array)
        .map(|a| a.iter().any(|c| c.as_str() == Some(command)))
        .unwrap_or(false)
}

/// Read `r` to EOF into `out`, keeping at most [`MAX_OUTPUT`] bytes and draining the rest so the writer never
/// blocks on a full pipe. Bytes read so far stay in `out` if this future is dropped.
async fn read_capped<R: AsyncRead + Unpin>(mut r: R, out: &mut Vec<u8>, truncated: &mut bool) {
    let mut buf = [0u8; 16 * 1024];
    while let Ok(n @ 1..) = r.read(&mut buf).await {
        let room = MAX_OUTPUT.saturating_sub(out.len());
        *truncated |= n > room;
        out.extend_from_slice(&buf[..n.min(room)]);
    }
}

/// `command` held to `folder` ([`crate::confine`]), which is a real path, with the environment it needs, and the ports it may use on this computer. The
/// first is the program's own (`PORT`); the others are for what it starts (`mini app try` runs an app with its server).
pub fn in_project(command: &str, folder: &std::path::Path, network: bool, port: Option<u16>) -> MiniResult<(tokio::process::Command, Vec<u16>)> {
    let mut ports = (0..CONFINED_PORTS).map(|_| crate::util::free_port()).collect::<MiniResult<Vec<u16>>>()?;
    if let Some(p) = port {
        ports[0] = p;
    }
    let own = folder.join(".mini");
    let (home, tmp) = (own.join("home"), own.join("tmp"));
    for d in [&home, &tmp] {
        std::fs::create_dir_all(d).map_err(|e| io_err(e, "folder"))?;
    }
    // `mini` is this program itself, for `mini app check` and `mini app pack`; with no network it cannot call the host.
    let program = if command == "mini" { std::env::current_exe().ok() } else { crate::runtimes::find(command) }.ok_or_else(|| {
        match crate::runtimes::missing(command).and_then(|r| r.offer().map(|o| (r, o))) {
            Some((r, offer)) => MiniError::not_found(format!("{} is not on this computer. Mini can get it: {offer}.", r.label)).with_detail(json!({ "reason": "runtime_missing", "runtime": r.id })),
            None => MiniError::not_found(format!("`{command}` is not installed")),
        }
    })?;
    // A company's own certificate, where the network needs one.
    let certs = if network { ["NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"].iter().filter_map(std::env::var_os).map(PathBuf::from).filter(|p| p.is_file()).collect() } else { Vec::new() };
    let read = certs.into_iter().chain(crate::runtimes::root()).collect();
    let mut cmd = crate::confine::command(&program, &crate::confine::Confine { read, write: vec![folder.to_path_buf()], ports: ports.clone(), network, alone: false })?;
    cmd.env_clear();
    let proxies = ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "NODE_EXTRA_CA_CERTS", "SSL_CERT_FILE"];
    for k in PASS_ENV.iter().chain(if network { &proxies[..] } else { &[] }) {
        if let Some(v) = std::env::var_os(k) {
            cmd.env(k, v);
        }
    }
    cmd.env("HOME", home).env("TMPDIR", tmp).env("PORT", ports[0].to_string());
    if let Some(root) = crate::runtimes::root() {
        cmd.env(crate::runtimes::SHARED, root);
        let path = std::env::var_os("PATH").unwrap_or_default();
        // On Linux what the computer has comes first, as in runtimes::find.
        let (theirs, ours) = (std::env::split_paths(&path).collect::<Vec<_>>(), crate::runtimes::path_folders());
        let all = if cfg!(target_os = "linux") { [theirs, ours].concat() } else { [ours, theirs].concat() };
        if let Ok(p) = std::env::join_paths(all) {
            cmd.env("PATH", p);
        }
    }
    cmd.env(crate::confine::TRIAL_PORTS, ports[1..].iter().map(u16::to_string).collect::<Vec<_>>().join(","));
    Ok((cmd, ports))
}

pub(crate) fn kill_group(pid: Option<u32>) {
    #[cfg(unix)]
    if let Some(pid) = pid {
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
    }
    // taskkill /T walks the child tree, so grandchildren of a build or dev server do not outlive a kill.
    #[cfg(windows)]
    if let Some(pid) = pid {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("taskkill")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(CREATE_NO_WINDOW)
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status();
    }
    #[cfg(not(any(unix, windows)))]
    let _ = pid;
}

impl Capability for ProcessCap {
    fn id(&self) -> &'static str {
        "host.process"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["run", "start", "runClosed", "startClosed", "runOnline", "startOnline", "limits", "status", "read", "kill", "confined", "confinedStart", "runtime"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "status" | "read" | "limits" => SideEffect::None,
            // Held to one folder with no network by the system (confine.rs): it changes that folder and nothing else.
            "confined" | "confinedStart" => SideEffect::Local,
            _ => SideEffect::External,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let tasks = self.tasks.clone();
        Box::pin(async move {
            let owner = call.app_id.clone().ok_or_else(|| MiniError::forbidden("Process tasks require an app"))?;
            if matches!(call.op.as_str(), "status" | "read" | "kill") {
                let id = arg_str(&call.args, "taskId")?;
                let mut table = lock(&tasks);
                let task = table.get_mut(id).filter(|t| t.owner == owner).ok_or_else(|| MiniError::not_found("Unknown process task"))?;
                return match call.op.as_str() {
                    "status" => {
                        let mut out = json!({"state": task.state, "exitCode": task.code, "startedAt": task.started, "endedAt": task.ended});
                        if !task.put_back.is_empty() { out["putBack"] = json!(task.put_back); }
                        json(out)
                    }
                    "kill" => {
                        if let Some(kill) = task.kill.take() { let _ = kill.send(()); }
                        json(json!({}))
                    }
                    _ => {
                        let requested = opt_u64(&call.args, "cursor")?.unwrap_or(0);
                        let base = task.cursor - task.bytes.len() as u64;
                        let start = requested.max(base).min(task.cursor);
                        let max = opt_u64(&call.args, "maxBytes")?.unwrap_or(65536).clamp(1, MAX_OUTPUT as u64) as usize;
                        let data: Vec<u8> = task.bytes.iter().skip((start-base) as usize).take(max).copied().collect();
                        json(json!({"data": String::from_utf8_lossy(&data), "cursor": start + data.len() as u64, "truncatedBefore": requested < base}))
                    }
                };
            }
            if call.op == "limits" {
                let profile = call.env.profile_dir();
                return json(blocking(move || Ok(sandbox::describe(&profile))).await?);
            }
            if call.op == "runtime" {
                // Asked for by an action the person approves (Platform tools, `platform.project.language.v1`).
                let r = crate::runtimes::all().iter().find(|r| call.args["name"] == json!(r.id)).ok_or_else(|| MiniError::invalid("`name` must be node or python"))?;
                crate::runtimes::ensure(r).await?;
                return json(json!({ "ready": true, "label": r.label, "version": r.version }));
            }
            let confined = matches!(call.op.as_str(), "confined" | "confinedStart");
            let Some((background, reach)) = starts(&call.op) else {
                return Err(unknown_op("host.process", &call.op));
            };
            let args = &call.args;
            let command = arg_str(args, "command")?;
            if command.is_empty() || command.contains('\0') {
                return Err(MiniError::invalid("`command` must be a non-empty string"));
            }
            if !allowed(&call.constraints, command) {
                return Err(MiniError::forbidden(format!(
                    "`{command}` is not one of the commands this app may run"
                )));
            }
            let argv: Vec<String> = match args.get("args") {
                None | Some(Value::Null) => Vec::new(),
                Some(Value::Array(a)) => a
                    .iter()
                    .map(|v| {
                        v.as_str()
                            .map(String::from)
                            .ok_or_else(|| MiniError::invalid("`args` must be strings"))
                    })
                    .collect::<MiniResult<_>>()?,
                Some(_) => return Err(MiniError::invalid("`args` must be a list of strings")),
            };
            if argv.iter().any(|a| a.contains('\0')) {
                return Err(MiniError::invalid("`args` must not contain NUL bytes"));
            }
            let timeout_ms = opt_u64(args, "timeoutMs")?
                .unwrap_or(DEFAULT_TIMEOUT_MS)
                .clamp(1, MAX_TIMEOUT_MS);
            let stdin_data = match opt_str(args, "stdin") {
                Some(s) if s.len() > MAX_STDIN => {
                    return Err(MiniError::invalid("`stdin` is larger than 10 MB"))
                }
                Some(s) => Some(s.as_bytes().to_vec()),
                None => None,
            };

            // Working directory: confined when the grant has roots, else the workspace folder (or home).
            let env = call.env.as_ref();
            let ctx = &call.context;
            let roots = Roots::from_constraints(&call.constraints, env, ctx, reach.is_some())?;
            let cwd: PathBuf = match (&roots, opt_str(args, "cwd")) {
                (Some(r), Some(c)) => {
                    let p = r.user_path(c, env, ctx)?;
                    let (p, exists) = r.resolve(&p)?;
                    if !exists {
                        return Err(MiniError::not_found("`cwd` does not exist"));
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
                    let p = crate::roots::expand(c, env, ctx)
                        .ok_or_else(|| crate::roots::no_base_folder(c))?;
                    if !p.is_absolute() {
                        return Err(MiniError::invalid("`cwd` must be an absolute path"));
                    }
                    p
                }
                (None, None) => env
                    .workspace_folder(ctx)
                    .filter(|p| p.is_dir())
                    .unwrap_or_else(home_or_root),
            };
            if !cwd.is_dir() {
                return Err(MiniError::invalid("`cwd` is not a folder"));
            }

            let mut ports = Vec::new();
            let mut closed: Option<ClosedRun> = None;
            let mut cmd = if let Some(reach) = reach {
                let root = roots.as_ref().and_then(|r| r.holding(&cwd)).ok_or_else(|| MiniError::forbidden("`cwd` is outside the folders this app may use"))?.to_path_buf();
                let (profile, cwd, program, argv) = (env.profile_dir(), cwd.clone(), command.to_string(), argv.clone());
                let (cmd, run) = blocking(move || {
                    let mode = sandbox::support(&profile, reach)?;
                    let plan = Plan::new(&root, &cwd, &profile, reach)?;
                    let cmd = plan.command(mode, &program, &argv)?;
                    Ok((cmd, ClosedRun { guard: Guard::new(&plan, mode), leader: None, done: false, _plan: plan }))
                }).await?;
                closed = Some(run);
                cmd
            } else if confined {
                // Only `cwd` can be changed, and no network unless `network: true`, which the caller must have asked the
                // person about (Platform tools does, with an action of its own).
                if roots.is_none() || opt_str(args, "cwd").is_none_or(|c| c.trim().is_empty() || c == ".") {
                    return Err(MiniError::invalid("Name the project's own folder in `cwd`: a confined program can change only that folder."));
                }
                // This runs without asking, so its folder is never one that git, Mini or an editor acts on. `cwd` is the real
                // path: a link to such a folder, left by an earlier command, is seen for what it is.
                if roots.as_ref().and_then(|r| r.holding(&cwd)).is_none_or(|root| sandbox::is_kept(root, &cwd)) {
                    return Err(MiniError::forbidden("A project's folder cannot be one that other programs act on, such as .git."));
                }
                let network = args.get("network").and_then(Value::as_bool) == Some(true);
                let (mut cmd, own) = in_project(command, &cwd, network, None)?;
                ports = own;
                cmd.args(&argv).current_dir(crate::util::start_folder(cwd.clone()));
                cmd
            } else {
                // `mini` is this program itself: it may not be on PATH.
                let program = if command == "mini" { std::env::current_exe().map_err(|e| io_err(e, "command"))? } else { PathBuf::from(command) };
                let mut cmd = tokio::process::Command::new(program);
                cmd.args(&argv).current_dir(crate::util::start_folder(cwd.clone())).env_clear();
                for k in PASS_ENV {
                    if let Some(v) = std::env::var_os(k) {
                        cmd.env(k, v);
                    }
                }
                #[cfg(unix)]
                cmd.process_group(0);
                cmd
            };
            cmd.stdin(if stdin_data.is_some() {
                    Stdio::piped()
                } else {
                    Stdio::null()
                })
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true);
            // `mini call` run by a command of an agent says so (mini/src/main.rs), and the host then refuses what it asks the person
            // about every time (CONTRACT § 4.2): a command that was allowed once is not a yes to that.
            if call.actor.is_agentic() || call.app_id.as_deref() == Some(mini_contract::app_ids::AGENT) {
                cmd.env("MINI_RUN_BY_AGENT", "1");
            }
            // A background start reserves its slot (a placeholder counted as running) under the lock, then spawns
            // without it: simultaneous starts still cannot exceed the cap, and a slow fork/exec does not stall
            // every other task's status/read/kill. The placeholder is finalized after the spawn or removed if it fails.
            let lifetime = if background {
                opt_u64(args, "timeoutMs")?.unwrap_or(7_200_000).clamp(1, 7_200_000)
            } else {
                0
            };
            let (mut child, pid) = {
                let reservation = if background {
                    let mut table = lock(&tasks);
                    if table.values().filter(|t| t.owner == owner && t.state == "running").count() >= 8 {
                        return Err(MiniError::forbidden("At most 8 background tasks per app"));
                    }
                    if table.values().filter(|t| t.owner == owner).count() >= 64 {
                        let oldest = table.iter().filter(|(_,t)| t.owner == owner && t.state != "running").min_by_key(|(_,t)| t.started).map(|(id,_)| id.clone());
                        if let Some(id) = oldest { table.remove(&id); }
                    }
                    let id = format!("bg-{}", rand::random::<u128>());
                    table.insert(id.clone(), Task { owner: owner.clone(), state: "running", started: now_ms(), ended: None, code: None, bytes: Default::default(), cursor: 0, kill: None, stopping: false, put_back: Vec::new() });
                    Some(id)
                } else { None };
                let spawned = cmd.spawn().map_err(|e| match e.kind() {
                    std::io::ErrorKind::NotFound => {
                        MiniError::not_found(format!("`{command}` is not installed"))
                    }
                    _ if reach.is_some() => MiniError::internal(format!("Not run: Mini could not set the limits up for this command ({e}).")),
                    _ => io_err(e, "command"),
                });
                let mut child = match spawned {
                    Ok(c) => c,
                    Err(e) => {
                        if let Some(id) = &reservation { lock(&tasks).remove(id); }
                        return Err(e);
                    }
                };
                let pid = child.id();
                if let Some(run) = &mut closed { run.leader = pid; }
                if let Some(id) = reservation {
                    let (kill, killed) = tokio::sync::oneshot::channel();
                    if let Some(t) = lock(&tasks).get_mut(&id) {
                        // The app was stopped while this task was spawning: end it now instead of leaving it running.
                        if t.stopping { let _ = kill.send(()); } else { t.kill = Some(kill); }
                    }
                    let task_id = id.clone();
                    let tasks = tasks.clone();
                    tokio::spawn(async move {
                        let mut group = GroupGuard(child.id());
                        let so = tokio::spawn(drain(child.stdout.take().unwrap(), tasks.clone(), id.clone(), b"[stdout] "));
                        let se = tokio::spawn(drain(child.stderr.take().unwrap(), tasks.clone(), id.clone(), b"[stderr] "));
                        if let (Some(data), Some(mut si)) = (stdin_data, child.stdin.take()) {
                            tokio::spawn(async move { let _ = si.write_all(&data).await; });
                        }
                        let mut stopped = false;
                        let (state, status) = tokio::select! {
                            r = child.wait() => ("exited", r.ok()),
                            _ = killed => { kill_group(pid); let _ = child.start_kill(); ("killed", child.wait().await.ok()) },
                            _ = breach(closed.as_ref()) => { stopped = true; kill_group(pid); let _ = child.start_kill(); ("killed", child.wait().await.ok()) },
                            _ = tokio::time::sleep(Duration::from_millis(lifetime)) => { kill_group(pid); let _ = child.start_kill(); ("timed_out", child.wait().await.ok()) },
                        };
                        kill_group(pid);
                        group.0 = None;
                        let put_back = match closed { Some(run) => run.finished().await, None => Vec::new() };
                        let mut so = so; let mut se = se;
                        if tokio::time::timeout(Duration::from_secs(2), &mut so).await.is_err() { so.abort(); }
                        if tokio::time::timeout(Duration::from_secs(2), &mut se).await.is_err() { se.abort(); }
                        if let Some(t) = lock(&tasks).get_mut(&id) {
                            if stopped || !put_back.is_empty() { append_capped(&mut t.bytes, &mut t.cursor, b"[mini] ", PROTECTED.as_bytes()); }
                            t.put_back = put_back;
                            t.state = state; t.code = status.and_then(|s| s.code()); t.ended = Some(now_ms()); t.kill = None;
                        }
                    });
                    return json(json!({"taskId": task_id, "port": ports.first()}));
                }
                (child, pid)
            };

            // Dropping this future (a cancelled caller) kills the whole process group, not just `sh`.
            let mut group = GroupGuard(pid);
            let (mut stdout, mut out_trunc, mut stderr, mut err_trunc) = (Vec::new(), false, Vec::new(), false);
            let mut timed_out = false;
            let mut put_back = Vec::new();
            let status = {
                let (si, so, se) = (child.stdin.take(), child.stdout.take(), child.stderr.take());
                let feed = async move {
                    if let (Some(data), Some(mut si)) = (stdin_data, si) {
                        let _ = si.write_all(&data).await;
                        let _ = si.shutdown().await;
                    }
                };
                let so = read_capped(so.expect("piped"), &mut stdout, &mut out_trunc);
                let se = read_capped(se.expect("piped"), &mut stderr, &mut err_trunc);
                let deadline = tokio::time::sleep(Duration::from_millis(timeout_ms));
                let caught = breach(closed.as_ref());
                tokio::pin!(feed, so, se, deadline, caught);
                let mut stopped = false;
                let (mut fed, mut so_done, mut se_done) = (false, false, false);
                let exited = loop {
                    tokio::select! {
                        r = child.wait() => break Some(r.ok()),
                        _ = &mut feed, if !fed => fed = true,
                        _ = &mut so, if !so_done => so_done = true,
                        _ = &mut se, if !se_done => se_done = true,
                        _ = &mut deadline => break None,
                        _ = &mut caught, if !stopped => { stopped = true; kill_group(pid); let _ = child.start_kill(); }
                    }
                };
                // Exited or timed out, nothing the command started outlives the run.
                kill_group(pid);
                group.0 = None;
                let status = match exited {
                    Some(status) => status,
                    None => {
                        timed_out = true;
                        let _ = child.start_kill();
                        tokio::time::timeout(Duration::from_secs(2), child.wait())
                            .await
                            .ok()
                            .and_then(|r| r.ok())
                    }
                };
                // A grandchild that left the group may keep the pipes open: keep what was read so far.
                let rest = async {
                    tokio::join!(
                        async { if !so_done { (&mut so).await } },
                        async { if !se_done { (&mut se).await } },
                    )
                };
                let _ = tokio::time::timeout(Duration::from_secs(2), rest).await;
                status
            };
            if let Some(run) = closed { put_back = run.finished().await; }
            #[cfg(unix)]
            let signal = {
                use std::os::unix::process::ExitStatusExt;
                status.and_then(|s| s.signal())
            };
            #[cfg(not(unix))]
            let signal: Option<i32> = None;
            let mut out = json!({
                "code": status.and_then(|s| s.code()),
                "signal": signal,
                "stdout": String::from_utf8_lossy(&stdout),
                "stderr": String::from_utf8_lossy(&stderr),
                "timedOut": timed_out,
                "truncated": { "stdout": out_trunc, "stderr": err_trunc },
            });
            if !put_back.is_empty() {
                out["putBack"] = json!(put_back);
                out["note"] = json!(PROTECTED);
            }
            json(out)
        })
    }
}

#[cfg(test)]
mod ring_tests {
    use super::{append_capped, MAX_OUTPUT};
    use std::collections::VecDeque;

    #[test]
    fn append_capped_keeps_the_newest_bytes_and_counts_every_byte() {
        let mut ring = VecDeque::new();
        let mut cursor = 0;
        append_capped(&mut ring, &mut cursor, b"[o] ", b"abc");
        assert_eq!(ring.iter().copied().collect::<Vec<u8>>(), b"[o] abc");
        assert_eq!(cursor, 7);
        let big = vec![b'x'; MAX_OUTPUT + 10];
        append_capped(&mut ring, &mut cursor, b"", &big);
        assert_eq!(ring.len(), MAX_OUTPUT);
        assert!(ring.iter().all(|&b| b == b'x'));
        assert_eq!(cursor, 7 + MAX_OUTPUT as u64 + 10);
        append_capped(&mut ring, &mut cursor, b"T", b"yz");
        assert_eq!(ring.len(), MAX_OUTPUT);
        assert_eq!(ring.iter().rev().take(3).copied().collect::<Vec<u8>>(), b"zyT");
    }
}
