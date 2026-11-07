//! `host.process` — run an allow-listed command with bounded output and a timeout.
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

pub struct ProcessCap;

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
        &["run"]
    }
    fn op_side_effect(&self, _op: &str) -> SideEffect {
        SideEffect::External
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            if call.op != "run" {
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
            let mut child = cmd.spawn().map_err(|e| match e.kind() {
                std::io::ErrorKind::NotFound => {
                    MiniError::not_found(format!("`{command}` is not installed"))
                }
                _ => io_err(e, "command"),
            })?;
            let pid = child.id();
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
