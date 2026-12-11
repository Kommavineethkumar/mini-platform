//! Mini's side of the detached PTY host (see [`crate::pty_host`]): start the helper, talk to it, and turn an attached
//! session into the reader / writer the in-process terminal code already drives. Unix only.
use crate::pty_host::{prepare_dir, read_frame, socket_dir, write_frame, Req, K_EXIT, K_IN, K_JSON, K_OUT, SOCK_NAME};
use serde_json::Value;
use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// A profile whose folder holds this file keeps its shells running when Mini quits: empty or `1` always, `ask` after
/// asking at each quit. `MINI_KEEP_SHELLS=1` turns it on for one run.
const KEEP_FLAG: &str = "keep-shells";
const CALL_TIMEOUT: Duration = Duration::from_secs(5);
const START_WAIT: Duration = Duration::from_secs(5);

pub use crate::pty::KeepMode;

/// What the profile says about keeping shells (see [`KeepMode`]).
pub fn keep_mode(profile: &Path) -> KeepMode {
    if keep_forced_by_env() {
        return KeepMode::On;
    }
    match std::fs::read_to_string(profile.join(KEEP_FLAG)) {
        Ok(text) if text.trim() == "ask" => KeepMode::Ask,
        Ok(_) => KeepMode::On,
        Err(_) => KeepMode::Off,
    }
}

/// `MINI_KEEP_SHELLS=1` is set: the profile's own choice cannot turn it off for this run.
pub fn keep_forced_by_env() -> bool {
    std::env::var_os("MINI_KEEP_SHELLS").is_some_and(|v| v == "1")
}

/// New shells go to the detached host (so they can outlive Mini) in `On` and `Ask`.
pub fn keep_shells(profile: &Path) -> bool {
    keep_mode(profile) != KeepMode::Off
}

pub fn set_keep_mode(profile: &Path, mode: KeepMode) -> io::Result<()> {
    let flag = profile.join(KEEP_FLAG);
    match mode {
        KeepMode::Off => match std::fs::remove_file(flag) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        },
        KeepMode::On | KeepMode::Ask => {
            std::fs::create_dir_all(profile)?;
            std::fs::write(flag, if mode == KeepMode::Ask { "ask" } else { "1" })
        }
    }
}

pub fn set_keep_shells(profile: &Path, on: bool) -> io::Result<()> {
    set_keep_mode(profile, if on { KeepMode::On } else { KeepMode::Off })
}

/// Can this build start a host at all (a helper to run)?
pub fn available() -> bool {
    helper().is_some()
}

pub use crate::pty::HELPER_SUBCOMMAND;

/// How to start the helper: a program and the argument that goes before the folder, if any.
type Helper = (PathBuf, Option<&'static str>);

/// The helper: `MINI_PTY_HOST_BIN`, else a `mini-pty-host` beside the running executable (and one folder up, where
/// `cargo test` puts a package's binaries relative to its test executables), else the running executable itself when
/// it is `mini` (it answers to `mini pty-host <folder>`), so an installed Mini needs no second file.
pub fn helper_binary() -> Option<PathBuf> {
    helper().map(|(bin, _)| bin)
}

fn helper() -> Option<Helper> {
    if let Some(p) = std::env::var_os("MINI_PTY_HOST_BIN") {
        return Some((PathBuf::from(p), None));
    }
    let exe = std::env::current_exe().ok()?;
    let here = exe.parent()?;
    let beside = [here.to_path_buf(), here.parent()?.to_path_buf()].into_iter().map(|d| d.join("mini-pty-host")).find(|p| p.is_file());
    if let Some(p) = beside {
        return Some((p, None));
    }
    let is_mini = exe.file_stem().is_some_and(|n| n == "mini");
    is_mini.then_some((exe, Some(HELPER_SUBCOMMAND)))
}

pub struct Remote {
    dir: PathBuf,
    bin: PathBuf,
    lead: Option<&'static str>,
}

impl Remote {
    /// The helper for `profile`, when this build has one to start.
    pub fn for_profile(profile: &Path) -> Option<Remote> {
        let (bin, lead) = helper()?;
        Some(Remote { dir: socket_dir(profile), bin, lead })
    }

    /// The helper that may already run for `profile`; never starts one (see [`Remote::ensure`]).
    pub fn existing(profile: &Path) -> Remote {
        Remote { dir: socket_dir(profile), bin: PathBuf::new(), lead: None }
    }

    pub fn with_binary(profile: &Path, bin: PathBuf) -> Remote {
        Remote { dir: socket_dir(profile), bin, lead: None }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn connect(&self) -> io::Result<UnixStream> {
        let s = UnixStream::connect(self.dir.join(SOCK_NAME))?;
        // Whatever answers must run as this user, like the folder it sits in.
        match crate::pty_host::peer_uid(&s) {
            Some(uid) if uid == unsafe { libc::geteuid() } => Ok(s),
            _ => Err(io::Error::new(io::ErrorKind::PermissionDenied, "the terminal host is not ours")),
        }
    }

    /// A connected, answering helper, started now if none runs.
    pub fn ensure(&self) -> io::Result<()> {
        if self.call(&Req::Hello).is_ok() {
            return Ok(());
        }
        prepare_dir(&self.dir)?;
        {
            use std::os::unix::process::CommandExt;
            let mut cmd = std::process::Command::new(&self.bin);
            if let Some(lead) = self.lead {
                cmd.arg(lead);
            }
            cmd.arg(&self.dir).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
            // Not in Mini's process group, so a Ctrl-C at Mini's terminal does not reach it.
            cmd.process_group(0);
            let mut child = cmd.spawn()?;
            // Reaped in the background; a helper that stays is not waited for.
            std::thread::spawn(move || {
                let _ = child.wait();
            });
        }
        let end = Instant::now() + START_WAIT;
        loop {
            if self.call(&Req::Hello).is_ok() {
                return Ok(());
            }
            if Instant::now() >= end {
                return Err(io::Error::new(io::ErrorKind::TimedOut, "the terminal host did not start"));
            }
            std::thread::sleep(Duration::from_millis(25));
        }
    }

    /// One request, one answer. A failed answer is its error text.
    pub fn call(&self, req: &Req) -> Result<Value, String> {
        let mut s = self.connect().map_err(|e| e.to_string())?;
        let _ = s.set_read_timeout(Some(CALL_TIMEOUT));
        let _ = s.set_write_timeout(Some(CALL_TIMEOUT));
        let body = serde_json::to_vec(req).map_err(|e| e.to_string())?;
        write_frame(&mut s, K_JSON, &body).map_err(|e| e.to_string())?;
        let reply = read_json(&mut s)?;
        Ok(reply)
    }

    /// Attach to a session: the stream (replay, then live output, ending with the exit mark) and its answer.
    pub fn attach(&self, id: &str) -> Result<(UnixStream, Value), String> {
        let mut s = self.connect().map_err(|e| e.to_string())?;
        let _ = s.set_write_timeout(Some(CALL_TIMEOUT));
        let body = serde_json::to_vec(&Req::Attach { id: id.to_string() }).map_err(|e| e.to_string())?;
        write_frame(&mut s, K_JSON, &body).map_err(|e| e.to_string())?;
        let _ = s.set_read_timeout(Some(CALL_TIMEOUT));
        let reply = read_json(&mut s)?;
        let _ = s.set_read_timeout(None);
        Ok((s, reply))
    }

    pub fn list(&self) -> Result<Vec<Value>, String> {
        let r = self.call(&Req::List)?;
        Ok(r.get("sessions").and_then(Value::as_array).cloned().unwrap_or_default())
    }
}

fn read_json(s: &mut UnixStream) -> Result<Value, String> {
    let (kind, body) = read_frame(s).map_err(|e| e.to_string())?.ok_or("the terminal host closed the connection")?;
    if kind != K_JSON {
        return Err("unexpected reply from the terminal host".into());
    }
    let v: Value = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
    if v.get("ok").and_then(Value::as_bool) == Some(true) {
        Ok(v)
    } else {
        Err(v.get("error").and_then(Value::as_str).unwrap_or("the terminal host refused").to_string())
    }
}

/// The output side of an attached session as a plain reader: `Ok(0)` at the exit mark (its code goes on `exit`) or when
/// the connection ends.
pub struct StreamReader {
    stream: UnixStream,
    pending: Vec<u8>,
    at: usize,
    exit: mpsc::Sender<i32>,
    done: bool,
}

impl StreamReader {
    pub fn new(stream: UnixStream, exit: mpsc::Sender<i32>) -> Self {
        Self { stream, pending: Vec::new(), at: 0, exit, done: false }
    }
}

impl Read for StreamReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        loop {
            if self.at < self.pending.len() {
                let n = buf.len().min(self.pending.len() - self.at);
                buf[..n].copy_from_slice(&self.pending[self.at..self.at + n]);
                self.at += n;
                return Ok(n);
            }
            if self.done {
                return Ok(0);
            }
            match read_frame(&mut self.stream) {
                Ok(Some((K_OUT, data))) => {
                    self.pending = data;
                    self.at = 0;
                }
                Ok(Some((K_EXIT, data))) => {
                    self.done = true;
                    let code = std::str::from_utf8(&data).ok().and_then(|t| t.parse().ok()).unwrap_or(-1);
                    let _ = self.exit.send(code);
                }
                Ok(Some(_)) => {}
                Ok(None) | Err(_) => {
                    self.done = true;
                }
            }
        }
    }
}

/// The input side: each write becomes input frames.
pub struct StreamWriter(pub UnixStream);

impl Write for StreamWriter {
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        for chunk in data.chunks(256 * 1024) {
            write_frame(&mut self.0, K_IN, chunk)?;
        }
        Ok(data.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}
