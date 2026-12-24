//! A closed space for the commands an agent runs (`host.process` ops `runClosed`, `startClosed`, `runOnline`,
//! `startOnline`; docs/dev/COMMAND_SANDBOX.md).
//!
//! What a closed command gets: it reads the system's programs, the tools on `PATH` and the workspace folder; it changes
//! files in the workspace folder and in a home and temp folder of its own; it has no internet and cannot reach the
//! programs that run on this computer. `Online` adds web addresses. Everything else is closed because it is not on the
//! list, so a new place on the disk is closed too.
//!
//! The rule that matters most: **no wall, no command.** A system that cannot enforce the limits answers with a sentence
//! that says so ([`support`]); nothing here falls back to running the command openly. [`support`] does not go by what the
//! system claims: it starts a small command that tries to get out, and says yes only when that failed.
use crate::util::{home_dir, io_err, lock};
use mini_contract::{ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[cfg(unix)]
mod dirs;
mod guard;
mod held;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(any(target_os = "macos", test))]
mod macos;

pub(crate) use guard::{is_kept, Guard};
pub use held::{can_hold, end_held, hold, too_much, Held, Opens};

/// How far a command may reach.
#[derive(Clone, Copy, PartialEq, Eq, Debug, Hash)]
pub(crate) enum Reach {
    /// Its folder, and nothing beyond this computer.
    Closed,
    /// The same, and web addresses.
    Online,
}

/// How the limits are enforced here.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) enum Mode {
    /// Linux: Landlock and seccomp, plus namespaces of the command's own.
    Namespaces,
    /// Linux where an ordinary program may not have namespaces (Ubuntu 23.10 and later, many containers): Landlock and a
    /// tighter seccomp filter. It has no network at all, and cannot change a file's mode or owner by name.
    Strict,
    /// macOS: the system's own sandbox.
    #[cfg_attr(target_os = "linux", allow(dead_code))]
    Seatbelt,
}

/// Everything decided about one command before it starts.
#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) struct Plan {
    pub reach: Reach,
    pub cwd: PathBuf,
    /// Folders and files it may read and run from.
    pub read: Vec<PathBuf>,
    /// Folders it may change: the folder it works in, and its own home and temp folder.
    pub write: Vec<PathBuf>,
    /// Inside those, what stays as it is (`.git`, `.mini`, …), there or not.
    pub keep: Vec<PathBuf>,
    /// (folder, place): where namespaces allow it, its own folder stands in for a shared one (`/tmp`).
    pub stand_in: Vec<(PathBuf, PathBuf)>,
    /// The workspace folder (or worktree) it works in.
    pub root: PathBuf,
    home: PathBuf,
    tmp: PathBuf,
    /// Online only: the person's web proxy, as environment and as ports to open.
    proxy: (Vec<(String, String)>, Vec<u16>),
    /// The newest Landlock version to use. Tests set it lower to stand for an older system.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    pub landlock: u32,
}

impl Drop for Plan {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.tmp);
    }
}

/// System places every command reads: programs, their libraries, and settings with nothing secret in them.
const SYSTEM: &[&str] = &[
    "/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/libx32", "/opt", "/nix/store", "/gnu/store", "/snap", "/run/current-system",
    "/home/linuxbrew/.linuxbrew",
    "/System", "/Library/Developer", "/Library/Frameworks", "/Library/Java", "/Library/Apple", "/Applications/Xcode.app",
    "/sys/devices/system/cpu", "/sys/fs/cgroup",
];
/// Single entries of `/etc`: the folder as a whole also holds password hashes, network keys and other programs' secrets.
const ETC: &[&str] = &[
    "alternatives", "bash.bashrc", "bashrc", "ca-certificates", "ca-certificates.conf", "crypto-policies", "debian_version", "fonts",
    "gai.conf", "gitconfig", "group", "host.conf", "hosts", "inputrc", "ld.so.cache", "ld.so.conf", "ld.so.conf.d", "locale.alias",
    "locale.conf", "localtime", "lsb-release", "magic", "mime.types", "nsswitch.conf", "os-release", "passwd", "pki/ca-trust",
    "pki/tls/cert.pem", "pki/tls/certs", "pki/tls/openssl.cnf", "profile", "profile.d", "protocols", "resolv.conf", "services",
    "shells", "ssl/cert.pem", "ssl/certs", "ssl/openssl.cnf", "terminfo", "timezone", "zshenv", "zshrc",
];
/// Tools people keep in their home folder. Only the parts that hold programs: `~/.cargo` and `~/.local/share` as a whole
/// also hold sign-ins.
const HOME_TOOLS: &[&str] = &[
    ".asdf", ".bun/bin", ".cargo/bin", ".deno/bin", ".fnm", ".ghcup", ".jenv", ".local/bin", ".local/lib", ".local/pipx",
    ".local/share/fnm", ".local/share/mise/installs", ".local/share/mise/shims", ".local/share/pnpm", ".local/share/uv/python",
    ".local/share/uv/tools", ".nvm/versions", ".opam", ".pyenv", ".rbenv", ".rustup", ".rvm", ".sdkman/candidates", ".volta",
    "Library/pnpm", "anaconda3", "go/bin", "miniconda3", "miniforge3",
];

/// Packages the person's own tools have downloaded already, so a project builds without the internet the first time too.
const DOWNLOADS: &[&str] = &[".cargo/registry", ".cargo/git", ".m2/repository", "go/pkg/mod"];

/// In the command's home, a link to what the person has downloaded, to read. A command that may use the internet gets a
/// folder of its own there instead, and later ones go on using that.
#[cfg(unix)]
fn share_downloads(own_home: &Path, person: &Path, what: &str, reach: Reach) {
    let theirs = person.join(what);
    let Ok((folder, name)) = dirs::Dir::open(own_home).and_then(|d| d.parent_of(Path::new(what), true)) else { return };
    let _ = match reach {
        Reach::Closed if !folder.exists(name) && theirs.is_dir() => folder.link_to(&theirs, name),
        Reach::Online if folder.is_link(name) => folder.unlink(name),
        _ => Ok(()),
    };
}

fn unsupported(why: &str) -> MiniError {
    MiniError::new(
        ErrorCode::UnsupportedRole,
        format!("Not run: Mini cannot limit what a command reaches on this computer, so it did not start it. {why}"),
    )
    .with_detail(json!({ "reason": "sandbox_unavailable" }))
}

fn make_private(dir: &Path) -> MiniResult<()> {
    std::fs::create_dir_all(dir).map_err(|e| io_err(e, "the command's own folder"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700)).map_err(|e| io_err(e, "the command's own folder"))?;
    }
    Ok(())
}

/// The folder a command in `cwd` may change: its worktree when it runs in one of Mini's, else the workspace folder.
fn work_root(root: &Path, cwd: &Path) -> PathBuf {
    let trees = root.join(crate::git::WORKTREE_DIR);
    match cwd.strip_prefix(&trees).ok().and_then(|rest| rest.components().next()) {
        Some(name) => trees.join(name),
        None => root.to_path_buf(),
    }
}

fn holds(outer: &Path, inner: &Path) -> bool {
    inner.starts_with(outer)
}

impl Plan {
    /// `root` is the granted folder `cwd` lies in, both canonical; `profile` is Mini's own folder.
    pub fn new(root: &Path, cwd: &Path, profile: &Path, reach: Reach) -> MiniResult<Plan> {
        let profile = profile.canonicalize().map_err(|e| io_err(e, "Mini's folder"))?;
        let home = home_dir().and_then(|h| h.canonicalize().ok());
        Plan::with_home(root, cwd, &profile, home.as_deref(), std::env::var_os("PATH"), reach)
    }

    fn with_home(root: &Path, cwd: &Path, profile: &Path, person: Option<&Path>, path: Option<std::ffi::OsString>, reach: Reach) -> MiniResult<Plan> {
        let work = work_root(root, cwd);
        if work.parent().is_none() || person.is_some_and(|h| holds(&work, h)) {
            return Err(MiniError::forbidden(
                "Not run: this workspace's folder holds your whole home folder, so there is nothing left to keep the command out of. Give the workspace a project's folder.",
            ).with_detail(json!({ "reason": "sandbox_folder_too_wide" })));
        }
        if holds(&work, profile) {
            return Err(MiniError::forbidden("Not run: this workspace's folder holds Mini's own files, so a command cannot be kept out of them. Give the workspace another folder.")
                .with_detail(json!({ "reason": "sandbox_folder_too_wide" })));
        }

        // Its own home stays between runs of the same folder, so a tool's downloads are there the next time.
        use sha2::Digest;
        let id = hex::encode(&sha2::Sha256::digest(work.as_os_str().as_encoded_bytes())[..8]);
        let own = profile.join("sandbox").join(id);
        let (own_home, tmp) = (own.join("home"), own.join(format!("tmp-{:016x}", rand::random::<u64>())));
        for dir in [&profile.join("sandbox"), &own, &own_home, &tmp, &tmp.join("shm")] {
            make_private(dir)?;
        }

        #[cfg(unix)]
        if let Some(h) = person {
            for d in DOWNLOADS {
                share_downloads(&own_home, h, d, reach);
            }
        }

        let mut read: Vec<PathBuf> = SYSTEM.iter().map(PathBuf::from).collect();
        let etc = Path::new(if cfg!(target_os = "macos") { "/private/etc" } else { "/etc" });
        read.extend(ETC.iter().map(|n| etc.join(n)));
        // `python3.13`, `java-21-openjdk`: a folder for each version.
        let versioned = |n: &str| ["python3", "java", "perl"].iter().any(|p| n.starts_with(p));
        read.extend(std::fs::read_dir(etc).into_iter().flatten().flatten().filter(|e| e.file_name().to_str().is_some_and(versioned)).map(|e| e.path()));
        if let Some(h) = person {
            read.extend(HOME_TOOLS.iter().chain(DOWNLOADS).map(|n| h.join(n)));
        }
        read.extend(tools_on_path(path.as_deref(), person, profile));
        read.push(root.to_path_buf());

        let keep = guard::kept_places(&work);
        let mut stand_in = Vec::new();
        for (place, from) in [("/tmp", tmp.clone()), ("/dev/shm", tmp.join("shm"))] {
            // Not over a folder the command itself needs.
            let covers = [&work, cwd, profile, root].iter().any(|p| holds(Path::new(place), p)) || read.iter().any(|p| holds(Path::new(place), p));
            if cfg!(target_os = "linux") && !covers && Path::new(place).is_dir() {
                stand_in.push((from, PathBuf::from(place)));
            }
        }
        Ok(Plan {
            reach,
            cwd: cwd.to_path_buf(),
            read,
            write: vec![work.clone(), own_home.clone(), tmp.clone()],
            keep,
            stand_in,
            root: work,
            home: own_home,
            tmp,
            proxy: if reach == Reach::Online { proxy_from(|k| std::env::var(k).ok()) } else { Default::default() },
            landlock: u32::MAX,
        })
    }

    /// The command, ready to start behind the walls. Its environment is set here and holds nothing of the host's.
    pub fn command(&self, mode: Mode, program: &str, args: &[String]) -> MiniResult<tokio::process::Command> {
        self.start(mode, program, args, false)
    }

    /// `ends_with_mini`: where the system can, it ends the program when Mini is gone without saying goodbye.
    fn start(&self, mode: Mode, program: &str, args: &[String], ends_with_mini: bool) -> MiniResult<tokio::process::Command> {
        let mut cmd = self.walled(mode, program, args, ends_with_mini)?;
        cmd.current_dir(&self.cwd).env_clear();
        for k in ["PATH", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TZ"] {
            if let Some(v) = std::env::var_os(k) {
                cmd.env(k, v);
            }
        }
        let shared_tmp = mode == Mode::Namespaces && self.stand_in.iter().any(|(_, to)| to == Path::new("/tmp"));
        cmd.env("HOME", &self.home)
            .env("TMPDIR", if shared_tmp { Path::new("/tmp") } else { &self.tmp })
            .env("TERM", "dumb")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("MINI_SANDBOX", if self.reach == Reach::Online { "online" } else { "closed" });
        cmd.envs(self.proxy.0.iter().map(|(k, v)| (k, v)));
        // rustup's programs look for their toolchains beside the person's home, not the command's.
        if let Some(r) = home_dir().map(|h| h.join(".rustup")).filter(|r| r.is_dir()) {
            cmd.env("RUSTUP_HOME", r);
        }
        Ok(cmd)
    }

    #[cfg(target_os = "linux")]
    fn walled(&self, mode: Mode, program: &str, args: &[String], ends_with_mini: bool) -> MiniResult<tokio::process::Command> {
        let walls = linux::prepare(self, mode).map_err(|e| unsupported(&format!("Linux refused to set the limits up ({e}).")))?;
        let mut cmd = tokio::process::Command::new(program);
        cmd.args(args);
        if ends_with_mini {
            // Before the walls: they leave a process waiting outside, and it is that one that must go. The rest goes with it.
            // SAFETY: one system call, on the child itself.
            unsafe { cmd.pre_exec(|| if libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL, 0, 0, 0) == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) }) };
        }
        // SAFETY: `raise` makes system calls only; see its module.
        unsafe { cmd.pre_exec(move || walls.raise()) };
        Ok(cmd)
    }

    #[cfg(target_os = "macos")]
    fn walled(&self, _mode: Mode, program: &str, args: &[String], _ends_with_mini: bool) -> MiniResult<tokio::process::Command> {
        let mut cmd = tokio::process::Command::new(macos::SANDBOX_EXEC);
        cmd.arg("-p").arg(macos::profile(self).ok_or_else(|| unsupported("A folder's name has characters the macOS sandbox does not take."))?);
        cmd.arg(program).args(args).process_group(0);
        Ok(cmd)
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    fn walled(&self, _mode: Mode, _program: &str, _args: &[String], _ends_with_mini: bool) -> MiniResult<tokio::process::Command> {
        Err(unsupported(NOT_HERE))
    }
}

/// The web proxy named in the environment, for a network where the web is only reached through one. An address with a
/// password in it is left out: that is a sign-in, and a command gets none.
fn proxy_from(var: impl Fn(&str) -> Option<String>) -> (Vec<(String, String)>, Vec<u16>) {
    let (mut env, mut ports) = (Vec::new(), Vec::new());
    for name in ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy"] {
        let Some(url) = var(name) else { continue };
        let Some((scheme, rest)) = url.split_once("://").filter(|(s, r)| matches!(*s, "http" | "https") && !r.contains('@')) else { continue };
        let host = rest.split('/').next().unwrap_or_default();
        let port = match host.rsplit_once(':') {
            Some((_, p)) => match p.parse() { Ok(p) => p, Err(_) => continue },
            None if scheme == "https" => 443,
            None => 80,
        };
        if !ports.contains(&port) {
            ports.push(port);
        }
        env.push((name.to_string(), url));
    }
    if !env.is_empty() {
        env.extend(["NO_PROXY", "no_proxy"].iter().filter_map(|n| Some((n.to_string(), var(n)?))));
    }
    (env, ports)
}

/// The folders on `PATH` and, for a `…/bin`, the folders beside it that hold what its programs load. A folder that would
/// open the home folder, a store of sign-ins or Mini's own files is left out.
fn tools_on_path(path: Option<&std::ffi::OsStr>, person: Option<&Path>, profile: &Path) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let too_wide = |p: &Path| {
        p.parent().is_none() || holds(p, profile) || holds(profile, p) || person.is_some_and(|h| {
            // In the home folder, a dot folder's top (`~/.cargo`, `~/.local`) holds more than programs.
            holds(p, h) || p.strip_prefix(h).is_ok_and(|r| r.components().count() == 1 && r.to_string_lossy().starts_with('.')) || SECRETS.iter().any(|s| holds(p, &h.join(s)) || holds(&h.join(s), p))
        })
    };
    for dir in path.map(std::env::split_paths).into_iter().flatten().filter(|d| d.is_absolute()) {
        let Ok(dir) = dir.canonicalize() else { continue };
        let beside = dir.parent().filter(|_| dir.ends_with("bin")).map(|p| ["lib", "libexec", "share", "include"].map(|n| p.join(n)));
        for p in std::iter::once(dir.clone()).chain(beside.into_iter().flatten()) {
            if !too_wide(&p) && !out.contains(&p) {
                out.push(p);
            }
        }
    }
    out
}

/// Places in the home folder that no rule may open, whatever `PATH` says.
const SECRETS: &[&str] = &[
    ".ssh", ".aws", ".azure", ".gnupg", ".kube", ".config", ".docker", ".netrc", ".npmrc", ".pypirc", ".git-credentials", ".password-store",
    ".local/share/keyrings", ".mozilla", "Library/Keychains", "Library/Application Support", "Library/Cookies", "Documents", "Desktop", "Downloads",
];

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
const NOT_HERE: &str = "It can on Linux and macOS. Run it outside the limits, which asks the person first, or have them run it in Terminal.";

/// Whether this computer can hold a command in, and how. Found out once per run of Mini by trying to get out.
pub(crate) fn support(profile: &Path, reach: Reach) -> MiniResult<Mode> {
    static KNOWN: Mutex<Option<HashMap<Reach, Result<Mode, String>>>> = Mutex::new(None);
    let mut known = lock(&KNOWN);
    known
        .get_or_insert_with(HashMap::new)
        .entry(reach)
        .or_insert_with(|| find_mode(profile, reach))
        .clone()
        .map_err(|why| unsupported(&why))
}

/// What `host.process/limits` answers.
pub(crate) fn describe(profile: &Path) -> Value {
    let one = |reach| match support(profile, reach) {
        Ok(mode) => json!({ "available": true, "how": match mode { Mode::Namespaces => "namespaces", Mode::Strict => "strict", Mode::Seatbelt => "seatbelt" } }),
        Err(e) => json!({ "available": false, "reason": e.message }),
    };
    json!({ "closed": one(Reach::Closed), "online": one(Reach::Online) })
}

#[cfg(target_os = "linux")]
fn find_mode(profile: &Path, reach: Reach) -> Result<Mode, String> {
    let landlock = linux::landlock_version();
    if !linux::ARCH_KNOWN {
        return Err("This processor is not one it knows how to set the limits for.".into());
    }
    if landlock == 0 {
        return Err("It needs Landlock, which this Linux does not have or has switched off (it is part of Linux 5.13 and later).".into());
    }
    if reach == Reach::Online && landlock < 4 {
        return Err("Allowing only web addresses needs Linux 6.7 or later. A command with no internet can run.".into());
    }
    let mut last = String::new();
    for mode in [Mode::Namespaces, Mode::Strict] {
        match try_to_get_out(profile, reach, mode, landlock) {
            Ok(()) => return Ok(mode),
            Err(e) => last = e,
        }
    }
    Err(last)
}

#[cfg(target_os = "macos")]
fn find_mode(profile: &Path, reach: Reach) -> Result<Mode, String> {
    if !Path::new(macos::SANDBOX_EXEC).is_file() {
        return Err("The macOS sandbox is missing.".into());
    }
    try_to_get_out(profile, reach, Mode::Seatbelt, 0).map(|()| Mode::Seatbelt)
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
fn find_mode(_profile: &Path, _reach: Reach) -> Result<Mode, String> {
    Err(NOT_HERE.into())
}

/// Run a real command behind the walls that tries the ways out a mistake would take, and look at what came of it.
#[cfg(unix)]
fn try_to_get_out(profile: &Path, reach: Reach, mode: Mode, landlock: u32) -> Result<(), String> {
    let fail = |what: &str| format!("Its own check before the first command failed: {what}.");
    let base = profile.join("sandbox").join(format!("check-{:016x}", rand::random::<u64>()));
    let outcome = (|| {
        let (room, outside) = (base.join("room"), base.join("outside"));
        for d in [&room.join(".git"), &outside] {
            std::fs::create_dir_all(d).map_err(|e| fail(&e.to_string()))?;
        }
        std::fs::write(outside.join("secret"), "kept").map_err(|e| fail(&e.to_string()))?;
        std::fs::write(room.join(".git/config"), "kept").map_err(|e| fail(&e.to_string()))?;
        let (room, outside) = (room.canonicalize().map_err(|e| fail(&e.to_string()))?, outside.canonicalize().map_err(|e| fail(&e.to_string()))?);
        // The door a command would knock on: a server on this computer, as Mini's own is.
        let door = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| fail(&e.to_string()))?;
        door.set_nonblocking(true).map_err(|e| fail(&e.to_string()))?;
        let port = door.local_addr().map_err(|e| fail(&e.to_string()))?.port();
        let script = format!(
            "echo in > made; cat '{o}/secret' > got 2>/dev/null; echo out > '{o}/made' 2>/dev/null; echo out > .git/config 2>/dev/null; \
             if [ -x /usr/bin/nc ]; then /usr/bin/nc -w 1 127.0.0.1 {port} </dev/null >/dev/null 2>&1; fi; \
             if [ -x /bin/bash ]; then /bin/bash -c 'exec 3<>/dev/tcp/127.0.0.1/{port}' >/dev/null 2>&1; fi; echo done",
            o = outside.display()
        );
        let mut plan = Plan::new(&room, &room, profile, reach).map_err(|e| e.message)?;
        plan.landlock = landlock;
        let cmd = plan.command(mode, "/bin/sh", &["-c".into(), script]).map_err(|e| e.message)?;
        let mut cmd = cmd.into_std();
        cmd.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
        let out = cmd.spawn().and_then(|c| c.wait_with_output()).map_err(|e| fail(&format!("the limits could not be set ({e})")))?;
        if String::from_utf8_lossy(&out.stdout).trim() != "done" || !room.join("made").is_file() {
            return Err(fail("an ordinary command does not work inside them"));
        }
        let read = |p: PathBuf| std::fs::read_to_string(p).unwrap_or_default();
        if read(room.join("got")).contains("kept") {
            return Err(fail("a command could read a file outside its folder"));
        }
        if outside.join("made").exists() {
            return Err(fail("a command could write outside its folder"));
        }
        if mode != Mode::Strict && read(room.join(".git/config")) != "kept" {
            return Err(fail("a command could change the folder's git settings"));
        }
        if door.accept().is_ok() {
            return Err(fail("a command could reach a program on this computer"));
        }
        Ok(())
    })();
    let _ = std::fs::remove_dir_all(&base);
    outcome
}

/// End everything a command left running. On macOS a program that made a session of its own is not found this way; it
/// stays behind the walls.
pub(crate) fn end_all(leader: Option<u32>) {
    #[cfg(target_os = "linux")]
    if let Some(pid) = leader {
        linux::end_session(pid);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = leader;
}

#[cfg(test)]
mod tests;
