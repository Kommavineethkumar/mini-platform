//! `host.process`: foreground and app-owned background commands.
//!
//! Background tasks retain the newest 1 MiB of merged output. Every pipe chunk has a
//! [stdout] or [stderr] prefix; ordering is arrival order, not a total order of writes.
//! Cursors count raw bytes including tags; UTF-8 is decoded lossily per read.
//! Reads behind the retained window set truncatedBefore. At most eight tasks run
//! per app, for at most two hours each. The latest 64 records per app are retained;
//! completed records are evicted oldest first. Tables are in-memory and disappear
//! with the host. Children use kill_on_drop and process-group cleanup.
use crate::roots::Roots;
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
const MAX_STDIN: usize = 10 * 1024 * 1024;
/// Environment variables passed through to children; everything else (tokens, keys) stays in the host.
const PASS_ENV: &[&str] = &[
    "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "SHELL", "TERM",
];

#[derive(Default)]
pub struct ProcessCap {
    tasks: std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, Task>>>,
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
}
struct GroupGuard(Option<u32>);
impl Drop for GroupGuard { fn drop(&mut self) { kill_group(self.0); } }
async fn drain<R: AsyncRead + Unpin>(mut reader: R, tasks: std::sync::Arc<std::sync::Mutex<std::collections::HashMap<String, Task>>>, id: String, tag: &'static [u8]) {
    let mut buf = [0; 8192];
    while let Ok(n) = reader.read(&mut buf).await {
        if n == 0 { break; }
        let mut table = tasks.lock().unwrap();
        let Some(task) = table.get_mut(&id) else { break };
        for b in tag.iter().chain(buf[..n].iter()) {
            task.bytes.push_back(*b);
            task.cursor += 1;
            if task.bytes.len() > MAX_OUTPUT { task.bytes.pop_front(); }
        }
    }
}

fn allowed(constraints: &Value, command: &str) -> bool {
    constraints
        .get("commands")
        .and_then(Value::as_array)
        .map(|a| a.iter().any(|c| c.as_str() == Some(command)))
        .unwrap_or(false)
}

async fn read_capped<R: AsyncRead + Unpin>(mut r: R) -> (Vec<u8>, bool) {
    let mut out = Vec::new();
    let mut truncated = false;
    let mut buf = [0u8; 16 * 1024];
    loop {
        match r.read(&mut buf).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = MAX_OUTPUT.saturating_sub(out.len());
                if n > room {
                    truncated = true;
                }
                out.extend_from_slice(&buf[..n.min(room)]);
                // keep draining so the child never blocks on a full pipe
            }
        }
    }
    (out, truncated)
}

fn kill_group(pid: Option<u32>) {
    #[cfg(unix)]
    if let Some(pid) = pid {
        unsafe {
            libc::kill(-(pid as i32), libc::SIGKILL);
        }
    }
    #[cfg(not(unix))]
    let _ = pid;
}

impl Capability for ProcessCap {
    fn id(&self) -> &'static str {
        "host.process"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["run", "start", "status", "read", "kill"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        if matches!(op, "status" | "read") { SideEffect::None } else { SideEffect::External }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let tasks = self.tasks.clone();
        Box::pin(async move {
            let owner = call.app_id.clone().ok_or_else(|| MiniError::forbidden("Process tasks require an app"))?;
            if matches!(call.op.as_str(), "status" | "read" | "kill") {
                let id = arg_str(&call.args, "taskId")?;
                let mut table = tasks.lock().unwrap();
                let task = table.get_mut(id).filter(|t| t.owner == owner).ok_or_else(|| MiniError::not_found("Unknown process task"))?;
                return match call.op.as_str() {
                    "status" => json(json!({"state": task.state, "exitCode": task.code, "startedAt": task.started, "endedAt": task.ended})),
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
            if !matches!(call.op.as_str(), "run" | "start") {
                return Err(unknown_op("host.process", &call.op));
            }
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
            let roots = Roots::from_constraints(&call.constraints, env, ctx, false)?;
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
                        .ok_or_else(|| MiniError::invalid("this workspace has no folder"))?;
                    if !p.is_absolute() {
                        return Err(MiniError::invalid("`cwd` must be an absolute path"));
                    }
                    p
                }
                (None, None) => env
                    .workspace_folder(ctx)
                    .filter(|p| p.is_dir())
                    .or_else(home_dir)
                    .unwrap_or_else(|| PathBuf::from("/")),
            };
            if !cwd.is_dir() {
                return Err(MiniError::invalid("`cwd` is not a folder"));
            }

            let mut cmd = tokio::process::Command::new(command);
            cmd.args(&argv)
                .current_dir(&cwd)
                .env_clear()
                .stdin(if stdin_data.is_some() {
                    Stdio::piped()
                } else {
                    Stdio::null()
                })
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true);
            for k in PASS_ENV {
                if let Some(v) = std::env::var_os(k) {
                    cmd.env(k, v);
                }
            }
            #[cfg(unix)]
            cmd.process_group(0);
            // Reserve capacity and spawn under one lock so simultaneous starts cannot exceed the cap.
            let (mut child, pid) = {
                let mut reservation = if call.op == "start" {
                    let mut table = tasks.lock().unwrap();
                    if table.values().filter(|t| t.owner == owner && t.state == "running").count() >= 8 {
                        return Err(MiniError::forbidden("At most 8 background tasks per app"));
                    }
                    if table.values().filter(|t| t.owner == owner).count() >= 64 {
                        let oldest = table.iter().filter(|(_,t)| t.owner == owner && t.state != "running").min_by_key(|(_,t)| t.started).map(|(id,_)| id.clone());
                        if let Some(id) = oldest { table.remove(&id); }
                    }
                    Some(table)
                } else { None };
                let mut child = cmd.spawn().map_err(|e| match e.kind() {
                    std::io::ErrorKind::NotFound => {
                        MiniError::not_found(format!("`{command}` is not installed"))
                    }
                    _ => io_err(e, "command"),
                })?;
                let pid = child.id();
                if let Some(mut table) = reservation.take() {
                    let id = format!("bg-{}", rand::random::<u128>());
                    let (kill, killed) = tokio::sync::oneshot::channel();
                    table.insert(id.clone(), Task { owner, state: "running", started: now_ms(), ended: None, code: None, bytes: Default::default(), cursor: 0, kill: Some(kill) });
                    drop(table);
                    let task_id = id.clone();
                    let lifetime = opt_u64(args, "timeoutMs")?.unwrap_or(7_200_000).clamp(1, 7_200_000);
                    let tasks = tasks.clone();
                    tokio::spawn(async move {
                        let mut group = GroupGuard(child.id());
                        let so = tokio::spawn(drain(child.stdout.take().unwrap(), tasks.clone(), id.clone(), b"[stdout] "));
                        let se = tokio::spawn(drain(child.stderr.take().unwrap(), tasks.clone(), id.clone(), b"[stderr] "));
                        if let (Some(data), Some(mut si)) = (stdin_data, child.stdin.take()) {
                            tokio::spawn(async move { let _ = si.write_all(&data).await; });
                        }
                        let (state, status) = tokio::select! {
                            r = child.wait() => ("exited", r.ok()),
                            _ = killed => { kill_group(pid); let _ = child.start_kill(); ("killed", child.wait().await.ok()) },
                            _ = tokio::time::sleep(Duration::from_millis(lifetime)) => { kill_group(pid); let _ = child.start_kill(); ("timed_out", child.wait().await.ok()) },
                        };
                        kill_group(pid);
                        group.0 = None;
                        let mut so = so; let mut se = se;
                        if tokio::time::timeout(Duration::from_secs(2), &mut so).await.is_err() { so.abort(); }
                        if tokio::time::timeout(Duration::from_secs(2), &mut se).await.is_err() { se.abort(); }
                        if let Some(t) = tasks.lock().unwrap().get_mut(&id) {
                            t.state = state; t.code = status.and_then(|s| s.code()); t.ended = Some(now_ms()); t.kill = None;
                        }
                    });
                    return json(json!({"taskId": task_id}));
                }
                (child, pid)
            };

            if let (Some(data), Some(mut si)) = (stdin_data, child.stdin.take()) {
                tokio::spawn(async move {
                    let _ = si.write_all(&data).await;
                    let _ = si.shutdown().await;
                });
            }
            let so = tokio::spawn(read_capped(child.stdout.take().expect("piped")));
            let se = tokio::spawn(read_capped(child.stderr.take().expect("piped")));

            let mut timed_out = false;
            let status =
                match tokio::time::timeout(Duration::from_millis(timeout_ms), child.wait()).await {
                    Ok(r) => r.ok(),
                    Err(_) => {
                        timed_out = true;
                        kill_group(pid);
                        let _ = child.start_kill();
                        tokio::time::timeout(Duration::from_secs(2), child.wait())
                            .await
                            .ok()
                            .and_then(|r| r.ok())
                    }
                };
            // A daemonized grandchild may keep the pipes open; do not wait for it forever.
            let (stdout, out_trunc) = match tokio::time::timeout(Duration::from_secs(2), so).await {
                Ok(Ok(r)) => r,
                _ => (Vec::new(), false),
            };
            let (stderr, err_trunc) = match tokio::time::timeout(Duration::from_secs(2), se).await {
                Ok(Ok(r)) => r,
                _ => (Vec::new(), false),
            };
            #[cfg(unix)]
            let signal = {
                use std::os::unix::process::ExitStatusExt;
                status.and_then(|s| s.signal())
            };
            #[cfg(not(unix))]
            let signal: Option<i32> = None;
            json(json!({
                "code": status.and_then(|s| s.code()),
                "signal": signal,
                "stdout": String::from_utf8_lossy(&stdout),
                "stderr": String::from_utf8_lossy(&stderr),
                "timedOut": timed_out,
                "truncated": { "stdout": out_trunc, "stderr": err_trunc },
            }))
        })
    }
}
