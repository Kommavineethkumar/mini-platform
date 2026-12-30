//! Running a program with its hands tied: it reads the system and the folders it is given, writes only where it is
//! told, and reaches no network unless that is allowed. The computer's own kernel holds the limits, not the program.
//!
//! * **Linux:** Landlock (files, ports, signals), a seccomp filter (TCP sockets only, no session of its own), and Mini making every
//!   `bind`, `connect` and `listen` itself while the network is off, so they stay on this computer. Needs Linux 6.12; an older
//!   kernel is refused, never run without the limits.
//! * **macOS:** `sandbox-exec` with a profile written here that starts from "nothing". Not run on a Mac yet: what the profile
//!   forgets makes a program fail to start, not get out.
//! * **Windows:** refused. There is no equivalent wired up, so nothing runs that only claims to be confined.
//!
//! The program must be the first of its own session, so do not also call `process_group` on the command.
//! See docs/design/advanced-apps.md.
use mini_contract::{ErrorCode, MiniError, MiniResult};
use std::path::{Path, PathBuf};
use tokio::process::Command;

#[derive(Debug, Clone, Default)]
pub struct Confine {
    /// Folders the program may read besides the system's own and the program's install folder.
    pub read: Vec<PathBuf>,
    /// Folders the program may read and change, as real paths. One that has become a link since is refused.
    pub write: Vec<PathBuf>,
    /// The ports it may listen on, and reach on this computer. None: no port at all.
    pub ports: Vec<u16>,
    /// Lets it reach the network (fetching packages). Files stay limited.
    pub network: bool,
    /// A server, not a build: of the running programs it sees only itself.
    pub alone: bool,
}

/// Set for a whole Mini that is itself held (`mini app try`): the ports its apps' servers may have.
pub const TRIAL_PORTS: &str = "MINI_TRIAL_PORTS";

/// What of a program's own a held program may read: the folder it was installed in when that is plain (the parent of its `bin`),
/// else the program file alone. Never the home folder, `~/.local`, the folder with Mini's own data, or anything above those.
pub fn install_prefix(program: &Path, home: Option<&Path>, mini: Option<&Path>) -> PathBuf {
    let dir = program.parent().filter(|d| d.file_name().is_some_and(|n| n == "bin" || n == "Scripts"));
    let wide = |p: &Path| p.parent().is_none() || home.is_some_and(|h| h.starts_with(p) || h.join(".local").starts_with(p)) || mini.is_some_and(|m| m.starts_with(p));
    match dir.and_then(Path::parent) {
        Some(up) if !wide(up) => up.to_path_buf(),
        _ => program.to_path_buf(),
    }
}

fn home() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from).filter(|p| p.is_absolute())
}

/// Everything that belongs to the program itself: where it was found, where that really is, and Node for the
/// scripts that Node runs.
fn program_paths(program: &Path) -> Vec<PathBuf> {
    let (home, mini) = (home(), crate::runtimes::profile());
    let mut out: Vec<PathBuf> = Vec::new();
    let mut add = |p: &Path| {
        for p in [Some(p.to_path_buf()), p.canonicalize().ok()].into_iter().flatten() {
            let own = install_prefix(&p, home.as_deref(), mini.as_deref());
            if !out.contains(&own) {
                out.push(own);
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

/// Whether [`command`] can hold a program here at all, asked before anything is downloaded or promised. The error is what the person reads.
pub fn possible() -> MiniResult<()> {
    #[cfg(target_os = "linux")]
    return if linux::version() >= 6 { Ok(()) } else { Err(cannot("It needs Linux 6.12 or newer with Landlock turned on.")) };
    #[cfg(target_os = "macos")]
    return if Path::new("/usr/bin/sandbox-exec").is_file() { Ok(()) } else { Err(cannot("It needs sandbox-exec.")) };
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    Err(cannot("This works on Linux today, and is written for macOS."))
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
        read.extend(program_paths(program));
        let mut cmd = Command::new(sandbox);
        cmd.arg("-p").arg(mac_profile(&Confine { read, ..limits.clone() })).arg(program);
        // A session of its own: no terminal to type into, and one group to stop.
        unsafe { cmd.pre_exec(|| if libc::setsid() < 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) }) };
        Ok(cmd)
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        let _ = (program, limits, program_paths as fn(&Path) -> Vec<PathBuf>);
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

/// Whether this computer can hold a program well enough to run it beside other people's data: Linux 6.12 or newer. The macOS
/// profile has not been tried, so it does not count.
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

/// For a program that keeps running: at most `memory` bytes for each of its processes, files of at most `file` bytes, 512 open
/// files, a limit on new processes and threads, and the end when Mini ends. Call it after [`command`]. The limits are per process:
/// whoever starts the program watches the whole family.
pub fn hold_down(cmd: &mut Command, memory: u64, file: u64) {
    #[cfg(unix)]
    {
        #[cfg(target_os = "linux")]
        let threads = linux::threads_of_this_person().map(|n| n + 512);
        // SAFETY: only async-signal-safe calls between fork and exec.
        unsafe {
            cmd.pre_exec(move || {
                #[cfg(target_os = "linux")]
                libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL);
                let set = |what, most: u64| {
                    let most = libc::rlimit { rlim_cur: most as libc::rlim_t, rlim_max: most as libc::rlim_t };
                    if libc::setrlimit(what, &most) != 0 { Err(std::io::Error::last_os_error()) } else { Ok(()) }
                };
                set(libc::RLIMIT_DATA, memory)?;
                set(libc::RLIMIT_FSIZE, file)?;
                set(libc::RLIMIT_NOFILE, 512)?;
                set(libc::RLIMIT_CORE, 0)?;
                // The kernel counts everything this person runs, so the limit is what runs now and room for more.
                #[cfg(target_os = "linux")]
                if let Some(most) = threads {
                    set(libc::RLIMIT_NPROC, most)?;
                }
                Ok(())
            });
        }
    }
    #[cfg(not(unix))]
    let _ = (cmd, memory, file);
}

/// It gets the processor when nothing else wants it: for a program that runs for other people. Call it after [`command`].
pub fn last_in_line(cmd: &mut Command) {
    #[cfg(unix)]
    // SAFETY: one plain system call between fork and exec.
    unsafe {
        cmd.pre_exec(|| {
            libc::setpriority(libc::PRIO_PROCESS, 0, 19);
            Ok(())
        });
    }
    #[cfg(not(unix))]
    let _ = cmd;
}

/// Ends the process group of a program started with [`command`]: asks it to stop, or stops it at once.
pub fn end_group(pid: u32, now: bool) {
    #[cfg(unix)]
    // SAFETY: a plain system call; the program leads its own session and group.
    unsafe {
        libc::kill(-(pid as i32), if now { libc::SIGKILL } else { libc::SIGTERM });
    }
    #[cfg(not(unix))]
    let _ = (pid, now);
}

/// The macOS sandbox profile: nothing, then what a language needs to start, then this program's own. No service of the desktop
/// (`open`, Apple events, launchd) is in it, so nothing can be asked to act for the program.
#[cfg(any(target_os = "macos", test))]
fn mac_profile(c: &Confine) -> String {
    let q = |p: &Path| format!("\"{}\"", p.to_string_lossy().replace('\\', "\\\\").replace('"', "\\\""));
    let mut s = String::from(
        "(version 1)
(deny default)
(allow process-exec process-fork sysctl-read)
(allow signal process-info* (target same-sandbox))
(allow file-read-metadata)
(allow file-read* (literal \"/\") (subpath \"/usr\") (subpath \"/bin\") (subpath \"/sbin\") (subpath \"/System\") (subpath \"/Library/Apple\") (subpath \"/Library/Developer/CommandLineTools\") (subpath \"/private/etc/ssl\") (subpath \"/private/var/db/timezone\") (literal \"/private/etc/hosts\") (literal \"/private/etc/localtime\") (literal \"/private/etc/passwd\") (literal \"/private/etc/resolv.conf\") (literal \"/dev/null\") (literal \"/dev/zero\") (literal \"/dev/random\") (literal \"/dev/urandom\"))
(allow file-write-data (literal \"/dev/null\") (literal \"/dev/zero\"))
(allow mach-lookup (global-name \"com.apple.system.opendirectoryd.libinfo\") (global-name \"com.apple.system.logger\"))
",
    );
    for p in &c.read {
        s.push_str(&format!("(allow file-read* (subpath {}))\n", q(p)));
    }
    for p in &c.write {
        s.push_str(&format!("(allow file-read* file-write* (subpath {}))\n", q(p)));
    }
    if c.network {
        s.push_str("(allow system-socket)\n(allow network-outbound (remote ip) (literal \"/private/var/run/mDNSResponder\"))\n(allow mach-lookup (global-name \"com.apple.SystemConfiguration.configd\") (global-name \"com.apple.trustd.agent\"))\n");
    } else {
        for port in &c.ports {
            s.push_str(&format!("(allow network-bind network-inbound (local ip \"localhost:{port}\"))\n(allow network-outbound (remote ip \"localhost:{port}\"))\n"));
        }
    }
    s
}

#[cfg(target_os = "linux")]
mod linux;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_programs_folder_is_never_the_home_folder_or_minis_own() {
        let (home, mini) = (Some(Path::new("/home/ana")), Some(Path::new("/srv/mini/profile")));
        for (program, own) in [
            ("/opt/node/bin/node", "/opt/node"),
            ("/home/ana/.nvm/versions/node/v22/bin/node", "/home/ana/.nvm/versions/node/v22"),
            ("/home/ana/bin/tool", "/home/ana/bin/tool"),
            ("/home/ana/tool", "/home/ana/tool"),
            ("/home/ana/Downloads/mini", "/home/ana/Downloads/mini"),
            ("/home/ana/.local/bin/mini", "/home/ana/.local/bin/mini"),
            ("/srv/mini/bin/mini", "/srv/mini/bin/mini"),
            ("/bin/sh", "/bin/sh"),
        ] {
            assert_eq!(install_prefix(Path::new(program), home, mini), Path::new(own), "{program}");
        }
    }

    #[test]
    fn the_mac_profile_starts_from_nothing() {
        let p = mac_profile(&Confine { read: vec!["/Apps/x".into()], write: vec!["/data/\"q\"".into()], ports: vec![4242], ..Confine::default() });
        assert!(p.contains("(deny default)") && !p.contains("(allow default)") && p.contains("(allow file-read* file-write* (subpath \"/data/\\\"q\\\"\"))"), "{p}");
        assert!(p.contains("localhost:4242") && !p.contains("(remote ip)") && !p.contains("/Users"), "{p}");
        assert!(mac_profile(&Confine { network: true, ..Confine::default() }).contains("(remote ip)"));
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
            assert!(ok && out.trim() == "saved", "it starts with nothing to complain about: {out}");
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

        /// Every other way out that a review found: each was open once, with the port number right and the address wrong.
        #[tokio::test]
        async fn its_own_port_reaches_this_computer_only() {
            let port = crate::util::free_port().unwrap();
            let c = Confine { ports: vec![port], ..Confine::default() };
            // A computer with IPv6 off refuses an IPv6 address before Mini's rule is asked: that way out isn't there at all.
            let v6 = std::net::UdpSocket::bind(("::1", 0)).is_ok();
            for code in [
                // The same port on another computer (192.0.2.1 is no one's), for the whole network, without a name, and by other spellings.
                format!("import socket;socket.create_connection(('192.0.2.1',{port}),2)"),
                format!("import socket;socket.create_server(('0.0.0.0',{port}))"),
                format!("import socket;socket.create_server(('::',{port}),family=socket.AF_INET6)"),
                "import socket;socket.socket().listen()".to_string(),
                format!("import socket;socket.socket(socket.AF_INET6).connect(('::ffff:192.0.2.1',{port}))"),
                format!("import socket;socket.socket().sendto(b'x',socket.MSG_FASTOPEN,('192.0.2.1',{port}))"),
                format!("import socket;socket.socket().sendmsg([b'x'],[],socket.MSG_FASTOPEN,('192.0.2.1',{port}))"),
                "import socket;socket.socket().setsockopt(0,4,bytes([131,7,4,192,0,2,1,0]))".to_string(),
                "import socket;socket.socketpair(socket.AF_UNIX,socket.SOCK_DGRAM)".to_string(),
                "import socket;a,b=socket.socketpair();a.connect('/run/dbus/system_bus_socket')".to_string(),
            ] {
                let (ok, out) = python(&code, &c).await;
                let absent = !v6 && code.contains("AF_INET6") && out.contains("Address family not supported");
                assert!(!ok && (absent || out.contains("ermission")), "{code}: {out}");
            }
            // Asked many times from many threads while another thread keeps rewriting the address: only what Mini copied counts.
            let race = format!(
                "import socket,ctypes,threading,struct\nlibc=ctypes.CDLL(None,use_errno=True)\ngood=struct.pack('=H',2)+struct.pack('>H',{port})+bytes([127,0,0,1])+bytes(8)\nbad=good[:4]+bytes([192,0,2,1])+bytes(8)\nbuf=ctypes.create_string_buffer(good,16)\non=True\ndef flip():\n    while on:\n        buf[4:8]=bad[4:8];buf[4:8]=good[4:8]\nt=threading.Thread(target=flip);t.start()\nseen=set()\nfor i in range(400):\n    s=socket.socket();s.setblocking(False)\n    r=libc.connect(s.fileno(),buf,16);e=ctypes.get_errno() if r else 0\n    seen.add(e)\n    s.close()\non=False;t.join();print('seen',sorted(seen))"
            );
            let (ok, out) = python(&race, &c).await;
            // Refused by Mini (13), refused by this computer because nobody listens (111), or on its way to this computer (115).
            assert!(ok && out.contains("seen") && !out.contains("101") && !out.contains("113"), "{out}");
        }

        #[tokio::test]
        async fn threads_and_children_may_use_its_port_too() {
            let port = crate::util::free_port().unwrap();
            let c = Confine { ports: vec![port], alone: true, ..Confine::default() };
            let code = format!("import socket,threading,subprocess,sys\ns=[]\nt=threading.Thread(target=lambda:s.append(socket.create_server(('127.0.0.1',{port}))));t.start();t.join()\nsubprocess.run([sys.executable,'-c','import socket;socket.create_connection((\"127.0.0.1\",{port}),2)'],check=True);print('both')");
            let (ok, out) = python(&code, &c).await;
            assert!(ok && out.contains("both"), "{out}");
        }

        #[tokio::test]
        async fn a_server_has_no_terminal_no_way_out_of_its_group_and_no_view_of_others() {
            let c = Confine { alone: true, ..Confine::default() };
            for code in ["import os;os.setsid()".to_string(), "import os;os.setpgid(0,0)".into(), "open('/dev/tty')".into(), "import os;os.listdir('/dev/pts')".into(), "import os;os.listdir('/dev/shm')".into(), format!("open('/proc/{}/cmdline').read()", std::process::id()), "import resource,os;resource.prlimit(os.getppid(),resource.RLIMIT_CPU)".into()] {
                let (ok, out) = python(&code, &c).await;
                assert!(!ok, "{code}: {out}");
            }
            let (ok, out) = python("import os,random;os.urandom(4);print(os.getsid(0)==os.getpid(),open('/proc/self/stat').read(1)!='',open('/proc/meminfo').read(3))", &c).await;
            assert!(ok && out.contains("True True Mem"), "{out}");
        }

        #[tokio::test]
        async fn with_a_network_the_desktops_own_sockets_stay_shut() {
            let c = Confine { network: true, ..Confine::default() };
            let (ok, out) = python("import socket;socket.socket(socket.AF_INET,socket.SOCK_DGRAM);socket.socket()\ntry:\n    socket.socket(socket.AF_UNIX)\nexcept PermissionError:\n    print('shut')", &c).await;
            assert!(ok && out.contains("shut"), "{out}");
        }

        #[tokio::test]
        async fn a_command_that_never_starts_leaves_no_watcher() {
            let before = watchers();
            for _ in 0..40 {
                drop(command(&on_path("python3").unwrap(), &Confine::default()).unwrap());
            }
            let (ok, _) = python("pass", &Confine::default()).await;
            assert!(ok);
            for _ in 0..100 {
                // Other tests run beside this one and have theirs.
                if watchers() < before + 20 {
                    return;
                }
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            }
            panic!("{} watchers are left, {before} before", watchers());
        }

        fn watchers() -> usize {
            std::fs::read_dir("/proc/self/task").unwrap().flatten().filter(|t| std::fs::read_to_string(t.path().join("comm")).is_ok_and(|c| c.trim() == "mini-held")).count()
        }

        #[tokio::test]
        async fn a_program_that_stays_gets_a_share_and_no_more() {
            let dir = tempfile::tempdir().unwrap();
            let run = async |code: &str| {
                let mut cmd = command(&on_path("python3").unwrap(), &Confine { write: vec![dir.path().to_path_buf()], alone: true, ..Confine::default() }).unwrap();
                hold_down(&mut cmd, 128 << 20, 1 << 20);
                let out = cmd.args(["-c", code]).current_dir(dir.path()).stdin(Stdio::null()).output().await.unwrap();
                (out.status.success(), String::from_utf8_lossy(&out.stderr).into_owned())
            };
            let (ok, err) = run("b=bytearray(20<<20);open('small','wb').write(b'x'*1000)").await;
            assert!(ok, "{err}");
            assert!(run("b=bytearray(300<<20)").await.1.contains("MemoryError"));
            assert!(!run("f=open('big','wb');f.write(b'x'*(3<<20));f.flush()").await.0);
            // Nor may it lift the limit again.
            assert!(!run("import resource;resource.setrlimit(resource.RLIMIT_DATA,(1<<30,1<<30))").await.0);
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
