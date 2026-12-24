//! Running a program with its hands tied: it reads the system and the folders it is given, writes only where it is
//! told, and reaches no network unless that is allowed. The computer's own kernel holds the limits, not the program.
//!
//! * **Linux:** Landlock (files, TCP, signals) and a small seccomp filter (no UDP, no Unix sockets, no io_uring) while the
//!   network is off. Needs Linux 6.7 for the network part; an older kernel is refused, never run without the limits.
//! * **macOS:** `sandbox-exec` with a profile written here. Not run yet on a Mac.
//! * **Windows:** refused. There is no equivalent wired up, so nothing runs that only claims to be confined.
//!
//! PROOF (branch `proof/advanced-apps`): see docs/design/advanced-apps.md.
use mini_contract::{ErrorCode, MiniError, MiniResult};
use std::path::{Path, PathBuf};
use tokio::process::Command;

#[derive(Debug, Clone, Default)]
pub struct Confine {
    /// Folders the program may read besides the system's own and the program's install folder.
    pub read: Vec<PathBuf>,
    /// Folders the program may read and change.
    pub write: Vec<PathBuf>,
    /// The ports it may listen on, and reach on this computer. None: no port at all.
    pub ports: Vec<u16>,
    /// Lets it reach the network (fetching packages). Files stay limited.
    pub network: bool,
}

/// The folder a program was installed in, so its own libraries can be read: the parent of its `bin`, else its folder.
/// Never the person's home folder, nor anything above it.
pub fn install_prefix(program: &Path, home: Option<&Path>) -> Option<PathBuf> {
    let dir = program.parent()?;
    let named_bin = dir.file_name().is_some_and(|n| n == "bin" || n == "Scripts");
    let wide = |p: &Path| p.parent().is_none() || home.is_some_and(|h| h.starts_with(p));
    match dir.parent() {
        Some(up) if named_bin && !wide(up) => Some(up.to_path_buf()),
        _ if !wide(dir) => Some(dir.to_path_buf()),
        _ => None,
    }
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from).filter(|p| p.is_absolute())
}

/// Everything that belongs to the program itself: where it was found, where that really is, and Node for the
/// scripts that Node runs.
fn program_folders(program: &Path) -> Vec<PathBuf> {
    let home = home();
    let mut out: Vec<PathBuf> = Vec::new();
    let mut add = |p: &Path| {
        for p in [Some(p.to_path_buf()), p.canonicalize().ok()].into_iter().flatten() {
            if let Some(dir) = install_prefix(&p, home.as_deref()) {
                if !out.contains(&dir) {
                    out.push(dir);
                }
            }
        }
    };
    add(program);
    if program.file_name().and_then(|n| n.to_str()).is_some_and(|n| matches!(n, "npm" | "npx" | "pnpm")) {
        if let Some(node) = on_path("node") {
            add(&node);
        }
    }
    out
}

pub fn on_path(name: &str) -> Option<PathBuf> {
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(name)).find(|p| p.is_file())
}

fn cannot(why: &str) -> MiniError {
    MiniError::new(ErrorCode::UnsupportedRole, format!("Mini cannot limit programs on this computer, so it did not start this one. {why}"))
        .with_detail(serde_json::json!({ "reason": "cannot_confine" }))
}

/// A command that runs `program` inside `limits`. An error means nothing runs: the limits are never dropped quietly.
pub fn command(program: &Path, limits: &Confine) -> MiniResult<Command> {
    #[cfg(target_os = "linux")]
    {
        linux::command(program, limits)
    }
    #[cfg(target_os = "macos")]
    {
        let sandbox = Path::new("/usr/bin/sandbox-exec");
        if !sandbox.is_file() {
            return Err(cannot("It needs sandbox-exec."));
        }
        let mut read = limits.read.clone();
        read.extend(program_folders(program));
        let mut cmd = Command::new(sandbox);
        cmd.arg("-p").arg(mac_profile(&Confine { read, ..limits.clone() }, home().as_deref())).arg(program);
        Ok(cmd)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = (program, limits, program_folders as fn(&Path) -> Vec<PathBuf>);
        Err(cannot("This works on Linux today, and is written for macOS."))
    }
}

/// Whether every held program may read `path`, because it lies in one of the system's own folders (`/opt`, `/usr` ...):
/// no place for what a held program must not see.
pub fn open_to_all(path: &Path) -> bool {
    #[cfg(target_os = "linux")]
    {
        let real = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
        linux::SYSTEM.iter().any(|s| real.starts_with(s))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = path;
        false
    }
}

/// Whether this computer can hold a program well enough to run it beside other people's data: Linux 6.12 or newer, which also
/// keeps it from ending other programs. [`command`] itself needs only 6.7.
pub fn holds_fully() -> bool {
    #[cfg(target_os = "linux")]
    {
        linux::version() >= 6
    }
    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

/// For a program that keeps running for other people: at most `memory` bytes for each of its processes, files of at most `file`
/// bytes, 512 open files, the lowest share of the processor when it is wanted elsewhere, a process group of its own, and the end
/// when Mini ends. The memory is per process: a program that starts more gets as much for each.
pub fn hold_down(cmd: &mut Command, memory: u64, file: u64) {
    #[cfg(unix)]
    {
        cmd.process_group(0);
        // SAFETY: only async-signal-safe calls between fork and exec.
        unsafe {
            cmd.pre_exec(move || {
                #[cfg(target_os = "linux")]
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                for (what, most) in [(libc::RLIMIT_DATA, memory), (libc::RLIMIT_FSIZE, file), (libc::RLIMIT_NOFILE, 512), (libc::RLIMIT_CORE, 0)] {
                    let most = libc::rlimit { rlim_cur: most as libc::rlim_t, rlim_max: most as libc::rlim_t };
                    if libc::setrlimit(what, &most) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                }
                libc::setpriority(libc::PRIO_PROCESS, 0, 19);
                Ok(())
            });
        }
    }
    #[cfg(not(unix))]
    let _ = (cmd, memory, file);
}

/// Ends the process group of a program started with [`hold_down`]: asks it to stop, or stops it at once.
pub fn end_group(pid: u32, now: bool) {
    #[cfg(unix)]
    // SAFETY: a plain system call; the program leads its own group.
    unsafe {
        libc::kill(-(pid as i32), if now { libc::SIGKILL } else { libc::SIGTERM });
    }
    #[cfg(not(unix))]
    let _ = (pid, now);
}

/// The macOS sandbox profile. Later rules win.
#[cfg(any(target_os = "macos", test))]
fn mac_profile(c: &Confine, home: Option<&Path>) -> String {
    let q = |p: &Path| format!("\"{}\"", p.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\""));
    let mut s = String::from("(version 1)\n(allow default)\n(deny file-write*)\n(allow file-write* (literal \"/dev/null\") (literal \"/dev/tty\"))\n(deny signal (target others))\n");
    s.push_str("(deny file-read-data (subpath \"/Users\") (subpath \"/Volumes\"))\n");
    if let Some(h) = home {
        s.push_str(&format!("(deny file-read-data (subpath {}))\n", q(h)));
    }
    for p in &c.read {
        s.push_str(&format!("(allow file-read* (subpath {}))\n", q(p)));
    }
    for p in &c.write {
        s.push_str(&format!("(allow file-read* file-write* (subpath {}))\n", q(p)));
    }
    if !c.network {
        s.push_str("(deny network*)\n");
        for port in &c.ports {
            s.push_str(&format!("(allow network-bind network-inbound (local ip \"localhost:{port}\"))\n(allow network-outbound (remote ip \"localhost:{port}\"))\n"));
        }
    }
    s
}

#[cfg(target_os = "linux")]
mod linux {
    use super::*;
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::ffi::OsStrExt;

    // The same numbers on every architecture.
    const CREATE_RULESET: libc::c_long = 444;
    const ADD_RULE: libc::c_long = 445;
    const RESTRICT_SELF: libc::c_long = 446;

    const EXECUTE: u64 = 1;
    const WRITE_FILE: u64 = 1 << 1;
    const READ_FILE: u64 = 1 << 2;
    const READ_DIR: u64 = 1 << 3;
    const TRUNCATE: u64 = 1 << 14;
    /// Bits 0 to 14: everything up to Landlock version 3.
    const ALL_FS: u64 = (1 << 15) - 1;
    const READ: u64 = EXECUTE | READ_FILE | READ_DIR;
    /// What a rule on a single file may hold.
    const ON_FILE: u64 = EXECUTE | WRITE_FILE | READ_FILE | TRUNCATE;
    const BIND_TCP: u64 = 1;
    const CONNECT_TCP: u64 = 2;

    #[repr(C)]
    struct RulesetAttr {
        fs: u64,
        net: u64,
        scoped: u64,
    }
    #[repr(C, packed)]
    struct PathRule {
        allowed: u64,
        fd: i32,
    }
    #[repr(C)]
    struct PortRule {
        allowed: u64,
        port: u64,
    }

    pub(super) const SYSTEM: &[&str] =
        &["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc", "/opt", "/nix/store", "/proc", "/sys/devices/system/cpu", "/dev", "/run/systemd/resolve"];
    const DEVICES: &[&str] = &["/dev/null", "/dev/zero", "/dev/full", "/dev/tty"];

    pub(super) fn version() -> i64 {
        // SAFETY: a query with no attributes (flag 1) reads and writes no memory of ours.
        unsafe { libc::syscall(CREATE_RULESET, std::ptr::null::<u8>(), 0usize, 1u32) as i64 }
    }

    fn os(what: &str) -> MiniError {
        MiniError::internal(format!("could not limit the program ({what}): {}", std::io::Error::last_os_error()))
    }

    fn allow_path(set: &OwnedFd, path: &Path, access: u64) -> MiniResult<()> {
        let Ok(c) = CString::new(path.as_os_str().as_bytes()) else { return Err(MiniError::invalid("a folder name has a NUL")) };
        // SAFETY: `c` is a valid C string; the descriptor is owned below.
        let fd = unsafe { libc::open(c.as_ptr(), libc::O_PATH | libc::O_CLOEXEC) };
        if fd < 0 {
            return Ok(()); // not on this computer: nothing to allow
        }
        let fd = unsafe { OwnedFd::from_raw_fd(fd) };
        let access = if path.is_dir() { access } else { access & ON_FILE };
        let rule = PathRule { allowed: access, fd: fd.as_raw_fd() };
        // SAFETY: `rule` outlives the call; type 1 is LANDLOCK_RULE_PATH_BENEATH.
        if unsafe { libc::syscall(ADD_RULE, set.as_raw_fd(), 1, &rule as *const PathRule, 0u32) } != 0 {
            return Err(os("files"));
        }
        Ok(())
    }

    fn ruleset(program: &Path, c: &Confine) -> MiniResult<OwnedFd> {
        let v = version();
        if v < 4 {
            return Err(cannot("It needs Linux 6.7 or newer with Landlock turned on."));
        }
        let attr = RulesetAttr { fs: ALL_FS, net: if c.network { 0 } else { BIND_TCP | CONNECT_TCP }, scoped: if v >= 6 { 3 } else { 0 } };
        // The kernel refuses a size with set fields it does not know, so an older one gets the two fields it has.
        let size = if v >= 6 { std::mem::size_of::<RulesetAttr>() } else { 16 };
        // SAFETY: `attr` is valid for `size` bytes.
        let fd = unsafe { libc::syscall(CREATE_RULESET, &attr as *const RulesetAttr, size, 0u32) };
        if fd < 0 {
            return Err(os("start"));
        }
        let set = unsafe { OwnedFd::from_raw_fd(fd as i32) };
        for p in SYSTEM {
            allow_path(&set, Path::new(p), READ)?;
        }
        for p in DEVICES {
            allow_path(&set, Path::new(p), READ_FILE | WRITE_FILE)?;
        }
        for p in program_folders(program).iter().chain(&c.read) {
            allow_path(&set, p, READ)?;
        }
        for p in &c.write {
            allow_path(&set, p, ALL_FS)?;
        }
        for port in c.ports.iter().filter(|_| !c.network) {
            let rule = PortRule { allowed: BIND_TCP | CONNECT_TCP, port: *port as u64 };
            // SAFETY: `rule` outlives the call; type 2 is LANDLOCK_RULE_NET_PORT.
            if unsafe { libc::syscall(ADD_RULE, set.as_raw_fd(), 2, &rule as *const PortRule, 0u32) } != 0 {
                return Err(os("port"));
            }
        }
        Ok(set)
    }

    #[cfg(target_arch = "x86_64")]
    const ARCH: u32 = 0xC000_003E;
    #[cfg(target_arch = "aarch64")]
    const ARCH: u32 = 0xC000_00B7;
    #[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
    const ARCH: u32 = 0;

    /// Landlock knows TCP only. This leaves TCP sockets (which Landlock limits) and refuses every other kind: UDP and raw
    /// sockets, and Unix sockets such as Docker's or an SSH agent's. `socketpair` and pipes still work.
    fn tcp_only() -> Vec<libc::sock_filter> {
        const LD: u16 = (libc::BPF_LD | libc::BPF_W | libc::BPF_ABS) as u16;
        const JEQ: u16 = (libc::BPF_JMP | libc::BPF_JEQ | libc::BPF_K) as u16;
        const JGE: u16 = (libc::BPF_JMP | libc::BPF_JGE | libc::BPF_K) as u16;
        const AND: u16 = (libc::BPF_ALU | libc::BPF_AND | libc::BPF_K) as u16;
        const RET: u16 = (libc::BPF_RET | libc::BPF_K) as u16;
        const NO: u32 = libc::SECCOMP_RET_ERRNO | libc::EACCES as u32;
        let op = |code, jt, jf, k| libc::sock_filter { code, jt, jf, k };
        vec![
            op(LD, 0, 0, 4),                                      // 0  architecture
            op(JEQ, 0, 14, ARCH),                                 // 1  another one: refuse
            op(LD, 0, 0, 0),                                      // 2  the call
            op(JGE, 12, 0, 0x4000_0000),                          // 3  x32 calls: refuse
            op(JEQ, 11, 0, libc::SYS_io_uring_setup as u32),      // 4  makes sockets on its own: refuse
            op(JEQ, 0, 9, libc::SYS_socket as u32),               // 5  any other call: allow
            op(LD, 0, 0, 16),                                     // 6  family
            op(JEQ, 1, 0, libc::AF_INET as u32),                  // 7
            op(JEQ, 0, 7, libc::AF_INET6 as u32),                 // 8  not internet: refuse
            op(LD, 0, 0, 24),                                     // 9  type
            op(AND, 0, 0, 0xf),                                   // 10
            op(JEQ, 0, 4, libc::SOCK_STREAM as u32),              // 11 not a stream: refuse
            op(LD, 0, 0, 32),                                     // 12 protocol
            op(JEQ, 1, 0, 0),                                     // 13 the default is TCP
            op(JEQ, 0, 1, libc::IPPROTO_TCP as u32),              // 14 Landlock does not limit MPTCP or SCTP: refuse
            op(RET, 0, 0, libc::SECCOMP_RET_ALLOW),               // 15
            op(RET, 0, 0, NO),                                    // 16
        ]
    }

    pub fn command(program: &Path, c: &Confine) -> MiniResult<Command> {
        if ARCH == 0 {
            return Err(cannot("This kind of processor is not covered."));
        }
        let set = ruleset(program, c)?;
        let filter = if c.network { Vec::new() } else { tcp_only() };
        let mut cmd = Command::new(program);
        // SAFETY: only async-signal-safe calls between fork and exec; `set` and `filter` were built before the fork.
        unsafe {
            cmd.pre_exec(move || {
                // When Mini runs as root, the program starts with none of root's rights: they would let it read other
                // programs' environments past Landlock. For anyone else this changes nothing (the calls are refused).
                for right in 0..64 {
                    libc::prctl(libc::PR_CAPBSET_DROP, right, 0, 0, 0);
                }
                if libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 || libc::syscall(RESTRICT_SELF, set.as_raw_fd(), 0u32) != 0 {
                    return Err(std::io::Error::last_os_error());
                }
                if !filter.is_empty() {
                    let prog = libc::sock_fprog { len: filter.len() as u16, filter: filter.as_ptr() as *mut libc::sock_filter };
                    if libc::prctl(libc::PR_SET_SECCOMP, libc::SECCOMP_MODE_FILTER, &prog as *const libc::sock_fprog) != 0 {
                        return Err(std::io::Error::last_os_error());
                    }
                }
                Ok(())
            });
        }
        Ok(cmd)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_programs_folder_is_never_the_home_folder() {
        let home = Path::new("/home/ana");
        assert_eq!(install_prefix(Path::new("/opt/node/bin/node"), Some(home)), Some("/opt/node".into()));
        assert_eq!(install_prefix(Path::new("/home/ana/.nvm/versions/node/v22/bin/node"), Some(home)), Some("/home/ana/.nvm/versions/node/v22".into()));
        assert_eq!(install_prefix(Path::new("/home/ana/bin/tool"), Some(home)), Some("/home/ana/bin".into()));
        assert_eq!(install_prefix(Path::new("/home/ana/tool"), Some(home)), None);
        assert_eq!(install_prefix(Path::new("/bin/sh"), Some(home)), Some("/bin".into()));
    }

    #[test]
    fn the_mac_profile_names_the_folders_and_shuts_the_network() {
        let p = mac_profile(&Confine { read: vec!["/Apps/x".into()], write: vec!["/data/\"q\"".into()], ports: vec![4242], network: false }, Some(Path::new("/Users/ana")));
        assert!(p.contains("(deny file-write*)") && p.contains("(allow file-read* file-write* (subpath \"/data/\\\"q\\\"\"))"), "{p}");
        assert!(p.contains("(deny network*)") && p.contains("localhost:4242"), "{p}");
        assert!(!mac_profile(&Confine { network: true, ..Confine::default() }, None).contains("network"));
    }

    #[cfg(target_os = "linux")]
    mod on_linux {
        use super::*;
        use std::process::Stdio;

        async fn python(code: &str, limits: &Confine) -> (bool, String) {
            let py = on_path("python3").expect("python3 for this test");
            let out = command(&py, limits).unwrap().args(["-c", code]).stdin(Stdio::null()).output().await.unwrap();
            (out.status.success(), format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)))
        }

        #[tokio::test]
        async fn other_programs_keys_and_memory_are_out_of_reach() {
            let dir = tempfile::tempdir().unwrap();
            let c = Confine { write: vec![dir.path().to_path_buf()], ..Confine::default() };
            for file in ["environ", "maps", "mem"] {
                let (ok, out) = python(&format!("open('/proc/{}/{file}','rb').read(1);print('read it')", std::process::id()), &c).await;
                assert!(!ok && out.contains("Permission denied"), "{file}: {out}");
            }
            let (ok, out) = python("open('/proc/self/stat').read(1);print('read it')", &c).await;
            assert!(ok && out.contains("read it"), "{out}");
        }

        #[tokio::test]
        async fn files_outside_its_folders_are_out_of_reach() {
            let dir = tempfile::tempdir().unwrap();
            let (mine, other) = (dir.path().join("mine"), dir.path().join("other"));
            std::fs::create_dir_all(&mine).unwrap();
            std::fs::create_dir_all(&other).unwrap();
            std::fs::write(other.join("secret.txt"), "secret").unwrap();
            let c = Confine { write: vec![mine.clone()], ..Confine::default() };
            let (ok, out) = python(&format!("import sqlite3;c=sqlite3.connect({:?});c.execute('create table t(a)');c.commit();print('saved')", mine.join("a.db")), &c).await;
            assert!(ok && out.contains("saved"), "{out}");
            for code in [
                format!("open({:?}).read()", other.join("secret.txt")),
                format!("open({:?},'w')", other.join("new.txt")),
                format!("import os;os.listdir({:?})", other),
                format!("import os;os.remove({:?})", other.join("secret.txt")),
                format!("import subprocess;subprocess.run(['cat',{:?}],check=True)", other.join("secret.txt")),
            ] {
                let (ok, out) = python(&code, &c).await;
                assert!(!ok && !out.contains("secret\n"), "{code}: {out}");
            }
            assert_eq!(std::fs::read_to_string(other.join("secret.txt")).unwrap(), "secret");
        }

        #[tokio::test]
        async fn its_own_port_works_and_nothing_else_does() {
            let port = crate::util::free_port().unwrap();
            let outside = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let c = Confine { ports: vec![port], ..Confine::default() };
            let (ok, out) = python(&format!("import socket;s=socket.create_server(('127.0.0.1',{port}));k=socket.create_connection(('127.0.0.1',{port}),2);print('mine')"), &c).await;
            assert!(ok && out.contains("mine"), "{out}");
            let elsewhere = outside.local_addr().unwrap().port();
            for code in [
                format!("import socket;socket.create_connection(('127.0.0.1',{elsewhere}),2)"),
                "import socket;socket.create_server(('127.0.0.1',0))".to_string(),
                "import socket;socket.socket(socket.AF_INET,socket.SOCK_DGRAM).sendto(b'x',('127.0.0.1',53))".to_string(),
                "import socket;socket.socket(socket.AF_UNIX)".to_string(),
                "import socket;socket.socket(socket.AF_INET,socket.SOCK_STREAM,262)".to_string(),
                "import subprocess,sys;subprocess.run([sys.executable,'-c','import socket;socket.socket(socket.AF_UNIX)'],check=True)".to_string(),
            ] {
                let (ok, out) = python(&code, &c).await;
                assert!(!ok && out.contains("ermission"), "{code}: {out}");
            }
        }

        #[tokio::test]
        async fn a_program_for_other_people_gets_a_share_and_no_more() {
            let dir = tempfile::tempdir().unwrap();
            let run = async |code: &str| {
                let mut cmd = command(&on_path("python3").unwrap(), &Confine { write: vec![dir.path().to_path_buf()], ..Confine::default() }).unwrap();
                hold_down(&mut cmd, 128 << 20, 1 << 20);
                let out = cmd.args(["-c", code]).current_dir(dir.path()).stdin(Stdio::null()).output().await.unwrap();
                (out.status.success(), String::from_utf8_lossy(&out.stderr).into_owned())
            };
            assert!(run("b=bytearray(20<<20);open('small','wb').write(b'x'*1000)").await.0);
            assert!(run("b=bytearray(300<<20)").await.1.contains("MemoryError"));
            assert!(!run("f=open('big','wb');f.write(b'x'*(3<<20));f.flush()").await.0);
            assert!(open_to_all(Path::new("/opt")) && !open_to_all(dir.path()));
        }

        #[tokio::test]
        async fn it_cannot_stop_other_programs() {
            let mut other = std::process::Command::new("sleep").arg("30").spawn().unwrap();
            let (ok, out) = python(&format!("import os;os.kill({},9)", other.id()), &Confine::default()).await;
            assert!(!ok && out.contains("ermission"), "{out}");
            assert!(other.try_wait().unwrap().is_none());
            other.kill().unwrap();
            other.wait().unwrap();
        }
    }
}
