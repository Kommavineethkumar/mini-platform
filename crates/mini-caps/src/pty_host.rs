//! The detached PTY host: a small per-profile helper process that owns the terminals' PTYs, so shells outlive the Mini
//! process that started them (Unix; Windows ConPTY survival is not built).
//!
//! Mini (see [`crate::pty_remote`]) spawns the helper (`mini-pty-host`) and talks to it over a Unix socket. The
//! helper keeps a 1 MiB ring of each session's output, so a restarted Mini attaches again and gets the replay.
//!
//! Trust: the socket lives in a directory only this user can enter (0700), the socket file is 0600, and every
//! connection's peer uid must be this process's uid (`SO_PEERCRED` / `getpeereid`), so another local user can neither
//! reach nor type into a terminal. Spawned shells run as the same user as Mini, as in-process ones do.
//!
//! Wire format: frames of `u32 length (big endian) | u8 kind | payload`. A connection starts with one JSON request
//! ([`Req`]) answered by one JSON response; `attach` then turns it into a stream (output frames out, input frames in).
use crate::util::lock;
use portable_pty::{CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Write};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::io::AsRawFd;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const SOCK_NAME: &str = "host.sock";
const LOCK_NAME: &str = "host.lock";
/// Output the helper keeps per session for a returning Mini (the same bound as the in-process scrollback).
pub const RING_BYTES: usize = 1024 * 1024;
pub(crate) const K_JSON: u8 = 1;
pub(crate) const K_OUT: u8 = 2;
pub(crate) const K_EXIT: u8 = 3;
pub(crate) const K_IN: u8 = 4;
const MAX_FRAME: usize = 1024 * 1024;
const CHUNK: usize = 64 * 1024;
/// A socket path longer than this does not fit `sockaddr_un` on every platform (macOS allows 103 bytes).
const SOCK_PATH_MAX: usize = 100;

// ------------------------------------------------------------------ frames

pub(crate) fn write_frame(w: &mut impl Write, kind: u8, payload: &[u8]) -> io::Result<()> {
    let mut buf = Vec::with_capacity(5 + payload.len());
    buf.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    buf.push(kind);
    buf.extend_from_slice(payload);
    w.write_all(&buf)
}

/// The next frame, or `None` at a clean end of stream.
pub(crate) fn read_frame(r: &mut impl Read) -> io::Result<Option<(u8, Vec<u8>)>> {
    let mut head = [0u8; 5];
    let mut got = 0;
    while got < head.len() {
        match r.read(&mut head[got..]) {
            Ok(0) if got == 0 => return Ok(None),
            Ok(0) => return Err(io::ErrorKind::UnexpectedEof.into()),
            Ok(n) => got += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => return Err(e),
        }
    }
    let len = u32::from_be_bytes([head[0], head[1], head[2], head[3]]) as usize;
    if len > MAX_FRAME {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
    }
    let mut payload = vec![0u8; len];
    r.read_exact(&mut payload)?;
    Ok(Some((head[4], payload)))
}

// ------------------------------------------------------------------ protocol

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SpawnReq {
    pub id: String,
    pub owner: Option<String>,
    pub shell: String,
    pub args: Vec<String>,
    pub cwd: String,
    /// The child's whole environment (the helper clears its own).
    pub env: Vec<(String, String)>,
    pub cols: u16,
    pub rows: u16,
    /// Opaque to the helper: what a returning Mini needs to rebuild the session (start time, folder, name).
    pub meta: Value,
    /// A `mini-shell-*` folder in the temp dir that the helper removes when the session ends.
    pub cleanup: Option<String>,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum Req {
    Hello,
    Spawn(SpawnReq),
    List,
    Attach { id: String },
    Resize { id: String, cols: u16, rows: u16 },
    Pgid { id: String },
    SetMeta { id: String, meta: Value },
    /// Hang up every running session of `owner`; replies with how many.
    KillOwned { owner: String },
    KillAll,
    /// Drop a session the caller has seen end (a running one is hung up first).
    Forget { id: String },
    /// Hang up everything and stop the helper.
    Shutdown,
}

// ------------------------------------------------------------------ directories and peers

fn euid() -> u32 {
    unsafe { libc::geteuid() }
}

/// Make (or tighten) `path` into a directory only this user can enter. A link, or a folder owned by someone else, is an
/// error: nothing about it can be trusted.
fn secure_dir(path: &Path) -> io::Result<()> {
    match std::fs::symlink_metadata(path) {
        Ok(m) => {
            if !m.is_dir() || m.uid() != euid() {
                return Err(io::Error::new(io::ErrorKind::PermissionDenied, "the terminal host folder is not ours"));
            }
            if m.permissions().mode() & 0o077 != 0 {
                std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))?;
            }
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent)?;
            }
            std::fs::DirBuilder::new().mode(0o700).create(path)?;
        }
        Err(e) => return Err(e),
    }
    Ok(())
}

/// The folder holding the helper's socket and lock for `profile`: under the profile when the path fits a socket
/// address, otherwise a per-user folder in the temp dir named by a hash of the profile path.
pub fn socket_dir(profile: &Path) -> PathBuf {
    let direct = profile.join("pty-host");
    if direct.join(SOCK_NAME).as_os_str().len() <= SOCK_PATH_MAX {
        return direct;
    }
    use sha2::{Digest, Sha256};
    let digest = Sha256::digest(profile.as_os_str().as_encoded_bytes());
    let short = hex::encode(&digest[..8]);
    std::env::temp_dir().join(format!("mini-pty-{}", euid())).join(short)
}

/// Create `dir` (0700, with a 0700 parent when it is the temp-dir fallback) and check it.
pub(crate) fn prepare_dir(dir: &Path) -> io::Result<()> {
    if dir.file_name().is_some_and(|n| n != "pty-host") {
        if let Some(parent) = dir.parent() {
            secure_dir(parent)?;
        }
    }
    secure_dir(dir)
}

pub(crate) fn peer_uid(s: &UnixStream) -> Option<u32> {
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        let mut cred: libc::ucred = unsafe { std::mem::zeroed() };
        let mut len = std::mem::size_of::<libc::ucred>() as libc::socklen_t;
        let rc = unsafe {
            libc::getsockopt(s.as_raw_fd(), libc::SOL_SOCKET, libc::SO_PEERCRED, (&mut cred as *mut libc::ucred).cast(), &mut len)
        };
        (rc == 0).then_some(cred.uid)
    }
    #[cfg(not(any(target_os = "linux", target_os = "android")))]
    {
        let (mut uid, mut gid) = (0 as libc::uid_t, 0 as libc::gid_t);
        (unsafe { libc::getpeereid(s.as_raw_fd(), &mut uid, &mut gid) } == 0).then_some(uid)
    }
}

// ------------------------------------------------------------------ the host

pub struct HostOptions {
    /// Stop this long after the last client left and no session remains.
    pub idle_exit: Duration,
    /// Stop when only sessions that ended unseen remain, and have for this long.
    pub finished_ttl: Duration,
}

impl Default for HostOptions {
    fn default() -> Self {
        Self { idle_exit: Duration::from_secs(3), finished_ttl: Duration::from_secs(3600) }
    }
}

struct St {
    ring: VecDeque<u8>,
    exit: Option<i32>,
    eof: bool,
    ended_at: Option<Instant>,
}

struct Sess {
    id: String,
    owner: Option<String>,
    pid: u32,
    meta: Mutex<Value>,
    size: Mutex<(u16, u16)>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    st: Mutex<St>,
    /// The attached client's stream. Held by whoever writes to it, so output and the exit mark stay in order; `st` is
    /// never held across a socket write, so a slow client cannot stall a listing.
    out: Mutex<Option<UnixStream>>,
    /// A handle that shuts the attached stream down, to release a writer blocked on a client that stopped reading.
    kick: Mutex<Option<UnixStream>>,
    generation: AtomicU64,
}

impl Sess {
    fn exited(&self) -> bool {
        lock(&self.st).exit.is_some()
    }

    fn describe(&self) -> Value {
        let (cols, rows) = *lock(&self.size);
        let st = lock(&self.st);
        json!({
            "id": self.id, "owner": self.owner, "pid": self.pid, "meta": *lock(&self.meta),
            "cols": cols, "rows": rows, "exited": st.exit.is_some(), "exitCode": st.exit,
        })
    }

    /// Hang up the session's process group; escalate to SIGKILL if it lingers.
    fn hang_up(self: &Arc<Self>) {
        if self.exited() {
            return;
        }
        crate::pty::signal_group(self.pid, libc::SIGHUP);
        crate::pty::signal_group(self.pid, libc::SIGCONT);
        let s = self.clone();
        let _ = std::thread::Builder::new().name("pty-host-kill".into()).spawn(move || {
            for _ in 0..15 {
                std::thread::sleep(Duration::from_millis(100));
                if s.exited() {
                    return;
                }
            }
            crate::pty::signal_group(s.pid, libc::SIGKILL);
        });
    }
}

struct Hub {
    sessions: Mutex<HashMap<String, Arc<Sess>>>,
    clients: AtomicUsize,
    quiet_since: Mutex<Instant>,
}

impl Hub {
    fn get(&self, id: &str) -> Result<Arc<Sess>, String> {
        lock(&self.sessions).get(id).cloned().ok_or_else(|| "no such terminal session".to_string())
    }
}

fn ok(extra: Value) -> Value {
    let mut v = json!({ "ok": true });
    if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
        o.extend(e.clone());
    }
    v
}

fn fail(msg: impl std::fmt::Display) -> Value {
    json!({ "ok": false, "error": msg.to_string() })
}

fn spawn_session(hub: &Arc<Hub>, req: SpawnReq) -> Result<Value, String> {
    if lock(&hub.sessions).contains_key(&req.id) {
        return Err("a session with this id already exists".into());
    }
    let pair = portable_pty::native_pty_system()
        .openpty(PtySize { rows: req.rows, cols: req.cols, pixel_width: 0, pixel_height: 0 })
        .map_err(|e| format!("could not open a terminal: {e}"))?;
    let mut cmd = CommandBuilder::new(&req.shell);
    cmd.args(&req.args);
    cmd.cwd(&req.cwd);
    cmd.env_clear();
    for (k, v) in &req.env {
        cmd.env(k, v);
    }
    let mut reader = pair.master.try_clone_reader().map_err(|e| format!("terminal reader: {e}"))?;
    let writer = pair.master.take_writer().map_err(|e| format!("terminal writer: {e}"))?;
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("could not start `{}`: {e}", req.shell))?;
    // The slave end must be closed here, otherwise the reader never sees EOF.
    drop(pair.slave);
    let pid = child.process_id().ok_or("the shell has no process id")?;
    let sess = Arc::new(Sess {
        id: req.id.clone(),
        owner: req.owner.clone(),
        pid,
        meta: Mutex::new(req.meta.clone()),
        size: Mutex::new((req.cols, req.rows)),
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        st: Mutex::new(St { ring: VecDeque::new(), exit: None, eof: false, ended_at: None }),
        out: Mutex::new(None),
        kick: Mutex::new(None),
        generation: AtomicU64::new(0),
    });
    lock(&hub.sessions).insert(req.id.clone(), sess.clone());

    let s = sess.clone();
    std::thread::Builder::new()
        .name("pty-host-read".into())
        .spawn(move || {
            let mut buf = vec![0u8; 32 * 1024];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let mut out = lock(&s.out);
                        {
                            let mut st = lock(&s.st);
                            st.ring.extend(&buf[..n]);
                            let extra = st.ring.len().saturating_sub(RING_BYTES);
                            st.ring.drain(..extra);
                        }
                        if let Some(w) = out.as_mut() {
                            if write_frame(w, K_OUT, &buf[..n]).is_err() {
                                *out = None;
                            }
                        }
                    }
                    Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
                    Err(_) => break,
                }
            }
            lock(&s.st).eof = true;
        })
        .map_err(|e| e.to_string())?;

    let s = sess.clone();
    let cleanup = req.cleanup.clone();
    std::thread::Builder::new()
        .name("pty-host-wait".into())
        .spawn(move || {
            let code = child.wait().map(|st| st.exit_code() as i32).unwrap_or(-1);
            lock(&s.st).exit = Some(code);
            // The usual drain; an open slave elsewhere can keep the stream alive, so the wait is bounded.
            for _ in 0..30 {
                if lock(&s.st).eof {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            let mut out = lock(&s.out);
            lock(&s.st).ended_at = Some(Instant::now());
            if let Some(w) = out.as_mut() {
                if write_frame(w, K_EXIT, code.to_string().as_bytes()).is_err() {
                    *out = None;
                }
            }
            drop(out);
            remove_bootstrap(cleanup.as_deref());
        })
        .map_err(|e| e.to_string())?;
    Ok(json!({ "pid": pid }))
}

/// Only a folder this very feature made (`mini-shell-*` in the temp dir) is ever removed on a client's word.
fn remove_bootstrap(path: Option<&str>) {
    let Some(path) = path.map(Path::new) else { return };
    let named = path.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.starts_with("mini-shell-"));
    if named && path.parent() == Some(std::env::temp_dir().as_path()) {
        let _ = std::fs::remove_dir_all(path);
    }
}

fn attach(hub: &Arc<Hub>, sess: &Arc<Sess>, mut stream: UnixStream) -> io::Result<()> {
    let _ = hub;
    // A client that stopped reading would hold the writer: shut its stream down first, then take the writer lock.
    if let Some(old) = lock(&sess.kick).take() {
        let _ = old.shutdown(std::net::Shutdown::Both);
    }
    let mut input = stream.try_clone()?;
    let mine = sess.generation.fetch_add(1, Ordering::SeqCst) + 1;
    {
        let mut out = lock(&sess.out);
        *out = None;
        let (snapshot, exit): (Vec<u8>, Option<i32>) = {
            let st = lock(&sess.st);
            (st.ring.iter().copied().collect(), st.ended_at.and(st.exit))
        };
        let reply = ok(json!({ "pid": sess.pid, "exited": exit.is_some() }));
        write_frame(&mut stream, K_JSON, reply.to_string().as_bytes())?;
        for chunk in snapshot.chunks(CHUNK) {
            write_frame(&mut stream, K_OUT, chunk)?;
        }
        if let Some(code) = exit {
            return write_frame(&mut stream, K_EXIT, code.to_string().as_bytes());
        }
        *lock(&sess.kick) = Some(stream.try_clone()?);
        *out = Some(stream);
    }
    // Input until the client goes away.
    while let Ok(Some((kind, data))) = read_frame(&mut input) {
        if kind == K_IN {
            let mut w = lock(&sess.writer);
            if w.write_all(&data).and_then(|()| w.flush()).is_err() {
                break;
            }
        }
    }
    if sess.generation.load(Ordering::SeqCst) == mine {
        *lock(&sess.out) = None;
    }
    Ok(())
}

fn handle(hub: &Arc<Hub>, mut stream: UnixStream) -> io::Result<()> {
    let Some((K_JSON, body)) = read_frame(&mut stream)? else { return Ok(()) };
    let req: Req = match serde_json::from_slice(&body) {
        Ok(r) => r,
        Err(e) => return write_frame(&mut stream, K_JSON, fail(format!("bad request: {e}")).to_string().as_bytes()),
    };
    let reply = match req {
        Req::Attach { id } => {
            return match hub.get(&id) {
                Ok(sess) => attach(hub, &sess, stream),
                Err(e) => write_frame(&mut stream, K_JSON, fail(e).to_string().as_bytes()),
            };
        }
        Req::Hello => ok(json!({ "version": 1, "pid": std::process::id() })),
        Req::Spawn(s) => spawn_session(hub, s).map(ok).unwrap_or_else(fail),
        Req::List => {
            let list: Vec<Value> = lock(&hub.sessions).values().map(|s| s.describe()).collect();
            ok(json!({ "sessions": list }))
        }
        Req::Resize { id, cols, rows } => match hub.get(&id) {
            Ok(s) => {
                let r = lock(&s.master).resize(PtySize { rows, cols, pixel_width: 0, pixel_height: 0 });
                match r {
                    Ok(()) => {
                        *lock(&s.size) = (cols, rows);
                        ok(json!({}))
                    }
                    Err(e) => fail(e),
                }
            }
            Err(e) => fail(e),
        },
        Req::Pgid { id } => match hub.get(&id) {
            Ok(s) => ok(json!({ "pgid": lock(&s.master).process_group_leader() })),
            Err(e) => fail(e),
        },
        Req::SetMeta { id, meta } => match hub.get(&id) {
            Ok(s) => {
                *lock(&s.meta) = meta;
                ok(json!({}))
            }
            Err(e) => fail(e),
        },
        Req::KillOwned { owner } => {
            let hit: Vec<_> = lock(&hub.sessions).values().filter(|s| s.owner.as_deref() == Some(&owner) && !s.exited()).cloned().collect();
            hit.iter().for_each(Sess::hang_up_arc);
            ok(json!({ "killed": hit.len() }))
        }
        Req::KillAll => {
            let hit: Vec<_> = lock(&hub.sessions).values().filter(|s| !s.exited()).cloned().collect();
            hit.iter().for_each(Sess::hang_up_arc);
            ok(json!({ "killed": hit.len() }))
        }
        Req::Forget { id } => {
            if let Some(s) = lock(&hub.sessions).remove(&id) {
                s.hang_up();
            }
            ok(json!({}))
        }
        Req::Shutdown => {
            let all: Vec<_> = lock(&hub.sessions).values().cloned().collect();
            all.iter().for_each(Sess::hang_up_arc);
            let _ = write_frame(&mut stream, K_JSON, ok(json!({ "killed": all.len() })).to_string().as_bytes());
            // Give the hang-ups their grace (SIGKILL follows at 1.5 s) before the process goes.
            let end = Instant::now() + Duration::from_millis(1700);
            while all.iter().any(|s| !s.exited()) && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(20));
            }
            std::process::exit(0);
        }
    };
    write_frame(&mut stream, K_JSON, reply.to_string().as_bytes())
}

impl Sess {
    fn hang_up_arc(this: &Arc<Sess>) {
        this.hang_up();
    }
}

/// The helper's entry point as its own process (`mini-pty-host <folder>`, or `mini pty-host <folder>` from the desktop
/// binary): it takes a session of its own, so a closed terminal or a signal sent to Mini's process group does not reach it.
pub fn run_detached(dir: &Path) -> io::Result<()> {
    unsafe {
        libc::setsid();
        libc::signal(libc::SIGPIPE, libc::SIG_IGN);
        libc::signal(libc::SIGHUP, libc::SIG_IGN);
    }
    run(dir, HostOptions::default())
}

/// Run the helper for the folder `dir` until it has nothing left to keep, or is told to stop. Only one helper runs per
/// folder: a second one finds the lock taken and returns `Ok` at once.
pub fn run(dir: &Path, opts: HostOptions) -> io::Result<()> {
    prepare_dir(dir)?;
    let lock_file = std::fs::OpenOptions::new().create(true).truncate(false).write(true).mode(0o600).open(dir.join(LOCK_NAME))?;
    if unsafe { libc::flock(lock_file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        return Ok(());
    }
    let sock = dir.join(SOCK_NAME);
    let _ = std::fs::remove_file(&sock);
    // The socket is created with no group/other access from its first instant, not chmod-ed after.
    let old_umask = unsafe { libc::umask(0o177) };
    let bound = UnixListener::bind(&sock);
    unsafe { libc::umask(old_umask) };
    let listener = bound?;
    std::fs::set_permissions(&sock, std::fs::Permissions::from_mode(0o600))?;

    let hub = Arc::new(Hub { sessions: Mutex::default(), clients: AtomicUsize::new(0), quiet_since: Mutex::new(Instant::now()) });
    {
        let hub = hub.clone();
        let sock = sock.clone();
        std::thread::Builder::new().name("pty-host-idle".into()).spawn(move || loop {
            std::thread::sleep(Duration::from_millis(100));
            if hub.clients.load(Ordering::SeqCst) > 0 {
                *lock(&hub.quiet_since) = Instant::now();
                continue;
            }
            let quiet = lock(&hub.quiet_since).elapsed();
            let (empty, only_ended) = {
                let all = lock(&hub.sessions);
                let ended_for = all.values().filter_map(|s| lock(&s.st).ended_at.map(|t| t.elapsed())).min();
                (all.is_empty(), !all.is_empty() && all.values().all(|s| s.exited()) && ended_for.is_some_and(|d| d >= opts.finished_ttl))
            };
            if (empty && quiet >= opts.idle_exit) || only_ended {
                let _ = std::fs::remove_file(&sock);
                std::process::exit(0);
            }
        })?;
    }
    for conn in listener.incoming() {
        let Ok(stream) = conn else { continue };
        if peer_uid(&stream) != Some(euid()) {
            continue;
        }
        let hub = hub.clone();
        let _ = std::thread::Builder::new().name("pty-host-conn".into()).spawn(move || {
            hub.clients.fetch_add(1, Ordering::SeqCst);
            let _ = handle(&hub, stream);
            *lock(&hub.quiet_since) = Instant::now();
            hub.clients.fetch_sub(1, Ordering::SeqCst);
        });
    }
    Ok(())
}
