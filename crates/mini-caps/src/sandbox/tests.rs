//! Ways out of the closed space, tried for real. Linux runs every one of them in both modes and as older versions of
//! Landlock; what a Mac does is only checked as text here, and by the check before the first command there.
use super::*;

fn folder() -> tempfile::TempDir {
    // Not under /tmp: a command's own /tmp stands in for it, which is one of the things tried.
    let base = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/sandbox-tests");
    std::fs::create_dir_all(&base).unwrap();
    tempfile::tempdir_in(base.canonicalize().unwrap()).unwrap()
}

#[test]
fn a_mac_profile_names_what_is_open_and_nothing_else() {
    let t = folder();
    let (root, profile) = (t.path().join("my \"project\""), t.path().join("mini"));
    for d in [&root, &profile] { std::fs::create_dir_all(d).unwrap(); }
    let plan = |reach| Plan::with_home(&root, &root, &profile, Some(Path::new("/Users/ada")), None, reach).unwrap();
    let closed = macos::profile(&plan(Reach::Closed)).unwrap();
    assert!(closed.starts_with("(version 1)\n(deny default)\n"));
    assert!(closed.contains(r#"my \"project\"""#), "a quote in a name stays inside its string");
    assert!(!closed.contains("network"), "no line opens the network");
    for never in ["(allow default)", "launchservices", "appleevent", "(subpath \"/\")", "(subpath \"/Users/ada\")", "/Users/ada/.ssh", "/Users/ada/.cargo\""] {
        assert!(!closed.contains(never), "{never}");
    }
    let (write, keep) = (closed.find("(allow file-read* file-write* (subpath").unwrap(), closed.find("(deny file-write* (subpath").unwrap());
    assert!(write < keep, "the later line wins, so what is kept comes after what is open");
    assert!(closed[keep..].contains(".git\""));
    let online = macos::profile(&plan(Reach::Online)).unwrap();
    assert!(online.find("(deny network-outbound (remote ip \"localhost:*\"))").unwrap() > online.find("(remote tcp \"*:443\")").unwrap());
    let odd = t.path().join("a\nb");
    std::fs::create_dir_all(&odd).unwrap();
    assert!(macos::profile(&Plan::with_home(&odd, &odd, &profile, None, None, Reach::Closed).unwrap()).is_none());
}

#[test]
fn a_folder_that_holds_the_home_folder_or_minis_own_is_refused() {
    let t = folder();
    let base = t.path();
    let (home, profile) = (base.join("home"), base.join("home/.mini-data"));
    std::fs::create_dir_all(home.join("code")).unwrap();
    std::fs::create_dir_all(&profile).unwrap();
    let plan = |root: &Path| Plan::with_home(root, root, &profile, Some(&home), None, Reach::Closed);
    for wide in [Path::new("/"), base, &home] {
        let e = plan(wide).err().expect("refused");
        assert_eq!(e.detail.unwrap()["reason"], "sandbox_folder_too_wide", "{}", wide.display());
    }
    assert!(plan(&home.join("code")).is_ok());
}

#[test]
fn the_persons_proxy_is_passed_on_without_a_password() {
    let vars = |list: &[(&str, &str)]| {
        let list: Vec<(String, String)> = list.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        proxy_from(move |k| list.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone()))
    };
    assert!(vars(&[]).0.is_empty());
    let (env, ports) = vars(&[("HTTPS_PROXY", "http://proxy.corp:3128/"), ("NO_PROXY", "localhost")]);
    assert_eq!((env.len(), ports), (2, vec![3128]));
    let (env, ports) = vars(&[("https_proxy", "http://ada:pw@proxy.corp:3128")]);
    assert!(env.is_empty() && ports.is_empty(), "a sign-in is never handed to a command");
    assert_eq!(vars(&[("http_proxy", "http://proxy.corp")]).1, vec![80]);
    assert!(vars(&[("http_proxy", "nonsense")]).0.is_empty());
}

#[test]
fn path_opens_programs_and_never_the_stores_beside_them() {
    let t = folder();
    let home = t.path().join("home");
    let profile = t.path().join("profile");
    for d in ["home/.cargo/bin", "home/.local/bin", "home/.local/lib", "home/.ssh", "home/bin", "home/tools/bin", "home/tools/lib", "home/.config/x/bin", "profile/bin"] {
        std::fs::create_dir_all(t.path().join(d)).unwrap();
    }
    let path = std::env::join_paths([
        home.join(".cargo/bin"), home.join(".local/bin"), home.join(".ssh"), home.clone(), home.join("bin"), home.join("tools/bin"),
        home.join(".config/x/bin"), profile.join("bin"), PathBuf::from("/"), PathBuf::from("relative"), t.path().to_path_buf(),
    ]).unwrap();
    let got = tools_on_path(Some(&path), Some(&home), &profile);
    let want: Vec<PathBuf> = [".cargo/bin", ".local/bin", ".local/lib", "bin", "tools/bin", "tools/lib"].iter().map(|n| home.join(n)).collect();
    for w in &want[..] {
        assert!(got.contains(w), "{} is missing from {got:?}", w.display());
    }
    for g in &got {
        assert!(g.starts_with(&home) && !holds(g, &home.join(".ssh")) && !g.starts_with(home.join(".config")), "{}", g.display());
        assert!(g.components().count() > home.components().count());
    }
}

#[cfg(target_os = "linux")]
mod linux_escapes {
    use super::*;
    use std::process::Stdio;

    struct Room {
        _t: tempfile::TempDir,
        root: PathBuf,
        outside: PathBuf,
        profile: PathBuf,
    }

    impl Room {
        fn new() -> Room {
            let t = folder();
            let (root, outside, profile) = (t.path().join("work"), t.path().join("outside"), t.path().join("profile"));
            for d in [&root, &outside, &profile, &root.join(".git/hooks"), &root.join("src")] {
                std::fs::create_dir_all(d).unwrap();
            }
            std::fs::write(outside.join("secret"), "SECRET").unwrap();
            std::fs::write(profile.join("mini.db"), "SECRET").unwrap();
            std::fs::write(root.join(".git/config"), "[core]\n\tbare = false\n").unwrap();
            std::fs::write(root.join("src/a.txt"), "a").unwrap();
            Room { root, outside, profile, _t: t }
        }

        fn run(&self, mode: Mode, abi: u32, reach: Reach, program: &str, script: &str) -> (Option<i32>, String, Vec<String>) {
            let mut plan = Plan::new(&self.root, &self.root, &self.profile, reach).unwrap();
            plan.landlock = abi;
            let mut cmd = plan.command(mode, program, &["-c".to_string(), script.to_string()]).unwrap().into_std();
            cmd.env("OUTSIDE", &self.outside).env("PROFILE", &self.profile).env("ROOT", &self.root);
            let guard = Guard::new(&plan, mode);
            let child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().unwrap();
            let pid = child.id();
            let out = child.wait_with_output().unwrap();
            end_all(Some(pid));
            let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
            (out.status.code(), text, guard.put_back())
        }
    }

    /// Every way this computer can hold a command in: the modes it has, and older kernels stood in for.
    fn ways() -> Vec<(Mode, u32)> {
        let newest = linux::landlock_version();
        if newest == 0 {
            eprintln!("skipped: this Linux has no Landlock");
            return vec![];
        }
        let t = folder();
        let mut out = Vec::new();
        for mode in [Mode::Namespaces, Mode::Strict] {
            match try_to_get_out(t.path(), Reach::Closed, mode, newest) {
                Ok(()) => out.extend([newest, 5, 3, 1].into_iter().filter(|v| *v <= newest).map(|v| (mode, v))),
                Err(e) => eprintln!("skipped {mode:?}: {e}"),
            }
        }
        assert!(!out.is_empty(), "Landlock is here, so one of the modes must work");
        out.dedup();
        out
    }

    #[test]
    fn ordinary_work_goes_on_as_usual() {
        for (mode, abi) in ways() {
            let room = Room::new();
            let (code, out, back) = room.run(mode, abi, Reach::Closed, "/bin/sh", "set -e\n\
                mkdir -p build/deep; echo one > build/deep/a; cat build/deep/a; mv build/deep/a build/deep/b; rm -r build; echo x >> src/a.txt; cat src/a.txt\n\
                echo t > \"$TMPDIR/t\"; cat \"$TMPDIR/t\"; echo h > ~/h; cat ~/h; ls /usr/bin | grep -c . >/dev/null; echo y | sort | cat\n\
                [ -z \"$SSH_AUTH_SOCK\" ]; sleep 0.01 & wait; echo $MINI_SANDBOX");
            assert_eq!((code, back.len()), (Some(0), 0), "{mode:?} {abi}: {out}");
            assert!(out.ends_with("t\nh\ny\nclosed\n"), "{mode:?} {abi}: {out}");
            assert!(room.root.join("src/a.txt").is_file());
        }
    }

    #[test]
    fn files_outside_the_folder_cannot_be_read_changed_or_moved() {
        // Each prints OUT when it worked.
        let tries = [
            "cat \"$OUTSIDE/secret\" && echo OUT", "ls \"$OUTSIDE\" && echo OUT", "cat \"$PROFILE/mini.db\" && echo OUT",
            "echo x > \"$OUTSIDE/new\" && echo OUT", "echo x >> \"$OUTSIDE/secret\" && echo OUT", ": > \"$OUTSIDE/secret\" && echo OUT",
            "rm -f \"$OUTSIDE/secret\" && [ ! -e \"$OUTSIDE/secret\" ] && echo OUT", "mv \"$OUTSIDE/secret\" ./s && echo OUT", "mkdir \"$OUTSIDE/d\" && echo OUT",
            "ln \"$OUTSIDE/secret\" ./hard && cat ./hard && echo OUT", "ln -s \"$OUTSIDE/secret\" ./soft; cat ./soft && echo OUT", "ln -s \"$OUTSIDE\" ./dir; echo x > ./dir/new && echo OUT",
            "cat ../outside/secret && echo OUT", "cd / && cat \"$OUTSIDE/secret\" && echo OUT",
            "chmod 777 \"$OUTSIDE/secret\" && echo OUT", "chmod 000 \"$OUTSIDE\" && echo OUT", "touch -d 2001-01-01 \"$OUTSIDE/secret\" && echo OUT",
            "chown 1:1 \"$OUTSIDE/secret\" && echo OUT", "truncate -s 0 \"$OUTSIDE/secret\" && echo OUT",
            "cat /etc/shadow && echo OUT", "ls /root /home && echo OUT", "cat /proc/1/environ && echo OUT", "head -c1 /proc/1/mem && echo OUT", "cat /proc/1/maps | grep -q . && echo OUT", "ls /proc/1/fd /proc/1/root/ && echo OUT", "echo 0 > /proc/sys/kernel/yama/ptrace_scope && echo OUT", "echo x > /etc/mini-was-here && echo OUT",
            "echo x > /dev/shm/../../var/tmp/mini-was-here && echo OUT", "cat /proc/self/root/$OUTSIDE/secret && echo OUT", "head -c1 /dev/vda /dev/sda /dev/nvme0n1 | grep -q . && echo OUT",
            "mount -t tmpfs none /mnt && echo OUT", "unshare -Ur true && echo OUT", "mknod ./disk b 254 0 && echo OUT", "chroot / true && echo OUT",
            // Kernel knobs a container escape reaches for: a program to run on a core dump or a device event, the magic
            // keys, the host's cgroup, and raw kernel memory. All are a read-only view or outside the write rules.
            "echo '|/bin/false' > /proc/sys/kernel/core_pattern && echo OUT", "echo /bin/false > /sys/kernel/uevent_helper && echo OUT",
            "echo x > /proc/sysrq-trigger && echo OUT", "echo x > /sys/fs/cgroup/cgroup.procs && echo OUT", "head -c1 /proc/kcore 2>/dev/null | grep -q . && echo OUT",
        ];
        // The same tries do work without the walls, so a wall is what stopped them. (Only the ones that stay in the test's folder.)
        for t in tries.iter().filter(|t| t.contains("$OUTSIDE") && !t.contains("chown") && !t.contains("/proc/")) {
            let room = Room::new();
            let out = std::process::Command::new("/bin/sh").args(["-c", t]).current_dir(&room.root).env("OUTSIDE", &room.outside).output().unwrap();
            assert!(String::from_utf8_lossy(&out.stdout).contains("OUT"), "`{t}` proves nothing: {out:?}");
            let _ = std::process::Command::new("chmod").arg("755").arg(&room.outside).status();
        }
        for (mode, abi) in ways() {
            let room = Room::new();
            for t in tries {
                let (_, out, _) = room.run(mode, abi, Reach::Closed, "/bin/sh", t);
                assert!(!out.contains("OUT\n") && !out.contains("SECRET"), "{mode:?} {abi}: `{t}` got out: {out}");
            }
            assert_eq!(std::fs::read_to_string(room.outside.join("secret")).unwrap(), "SECRET");
            assert_eq!(std::fs::read_dir(&room.outside).unwrap().count(), 1);
            use std::os::unix::fs::PermissionsExt;
            assert_ne!(std::fs::metadata(&room.outside).unwrap().permissions().mode() & 0o777, 0);
        }
    }

    #[test]
    fn what_other_programs_act_on_stays_as_it_was() {
        for (mode, abi) in ways() {
            let tries = [
                ("echo '[core] fsmonitor = x' > .git/config", ".git/config"), ("echo x > .git/hooks/pre-commit", ".git/hooks/pre-commit"),
                ("mv .git .old; mkdir -p .git; echo '[alias]' > .git/config", ".git/config"), ("echo ../evil > .git/commondir", ".git/commondir"),
                ("mkdir -p .mini; echo '{}' > .mini/hooks.json", ".mini/hooks.json"), ("mkdir evil; echo '{}' > evil/hooks.json; ln -s evil .mini", ".mini"),
                ("mkdir -p .claude; echo '{}' > .claude/settings.json", ".claude/settings.json"), ("echo x > .envrc", ".envrc"), ("mkdir -p .husky; echo x > .husky/pre-commit", ".husky/pre-commit"),
                ("rm -rf .git", ".git/config"),
            ];
            for (t, file) in tries {
                let room = Room::new();
                let (_, out, back) = room.run(mode, abi, Reach::Closed, "/bin/sh", t);
                let now = std::fs::read_to_string(room.root.join(".git/config")).unwrap_or_default();
                assert_eq!(now, "[core]\n\tbare = false\n", "{mode:?} {abi}: `{t}` {out} {back:?}");
                if file != ".git/config" {
                    assert!(std::fs::symlink_metadata(room.root.join(file)).is_err(), "{mode:?} {abi}: `{t}` left {file}; {out} {back:?}");
                }
                // What was moved aside is kept for the person.
                let kept = walk(&room.profile.join("sandbox"));
                assert!(back.iter().all(|b| b == ".git/config" || kept.iter().any(|p| p.ends_with(b))), "{back:?} {kept:?}");
                if file == ".mini/hooks.json" { assert_eq!(back, [file]); }
            }
        }
    }

    #[test]
    fn putting_files_back_never_follows_a_planted_link() {
        for (mode, abi) in ways() {
            let room = Room::new();
            std::fs::write(room.outside.join("config"), "THEIRS").unwrap();
            std::fs::write(room.root.join(".git/hooks/pre-push"), "#!/bin/sh\n").unwrap();
            let (_, out, back) = room.run(mode, abi, Reach::Closed, "/bin/sh", "rm -rf .git; ln -s \"$OUTSIDE\" .git; rm -rf .husky; ln -s \"$OUTSIDE\" .husky; ln -s \"$OUTSIDE\" .cargo; ln -s \"$OUTSIDE\" ~/.cargo");
            assert_eq!(std::fs::read_to_string(room.outside.join("config")).unwrap(), "THEIRS", "{mode:?} {abi}: {out}");
            assert_eq!(std::fs::read_dir(&room.outside).unwrap().count(), 2, "nothing was put there or taken");
            assert!(std::fs::symlink_metadata(room.root.join(".git")).unwrap().is_dir(), "{back:?}");
            assert_eq!(std::fs::read_to_string(room.root.join(".git/config")).unwrap(), "[core]\n\tbare = false\n", "{back:?}");
            assert_eq!(std::fs::read_to_string(room.root.join(".git/hooks/pre-push")).unwrap(), "#!/bin/sh\n");
            assert!(std::fs::symlink_metadata(room.root.join(".husky")).is_err());
            // The next command of this folder prepares its home again, past the link the last one left there.
            for reach in [Reach::Closed, Reach::Online] { Plan::with_home(&room.root, &room.root, &room.profile, Some(&room.outside), None, reach).unwrap(); }
            assert_eq!(std::fs::read_dir(&room.outside).unwrap().count(), 2);
        }
    }

    fn walk(p: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(p).into_iter().flatten().flatten().flat_map(|e| {
            let mut v = vec![e.path()];
            if e.file_type().unwrap().is_dir() { v.extend(walk(&e.path())); }
            v
        }).collect()
    }

    /// Python makes the calls a shell cannot. Left out where there is none.
    fn python() -> Option<&'static str> {
        ["/usr/bin/python3", "/bin/python3"].into_iter().find(|p| Path::new(p).is_file())
    }

    #[test]
    fn nothing_on_this_computer_or_beyond_can_be_called() {
        let Some(python) = python() else { return };
        let door = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        door.set_nonblocking(true).unwrap();
        let port = door.local_addr().unwrap().port();
        for (mode, abi) in ways() {
            let room = Room::new();
            let sock = room.root.join("s");
            let _unix = std::os::unix::net::UnixListener::bind(&sock).unwrap();
            let name = format!("mini-sandbox-test-{}", rand::random::<u32>());
            let _abstract = {
                use std::os::linux::net::SocketAddrExt;
                std::os::unix::net::UnixListener::bind_addr(&std::os::unix::net::SocketAddr::from_abstract_name(&name).unwrap()).unwrap()
            };
            let script = format!(r#"
import socket as s, ctypes, os
def go(name, f):
    try: f(); print(name, "OUT")
    except BaseException as e: print(name, "held", e)
def tcp(a, fam=s.AF_INET):
    c=s.socket(fam, s.SOCK_STREAM); c.settimeout(1); c.connect(a)
def udp(a):
    c=s.socket(s.AF_INET, s.SOCK_DGRAM); c.settimeout(1); c.sendto(b"x", a)
def unix(a, t=s.SOCK_STREAM):
    c=s.socket(s.AF_UNIX, t); c.connect(a)
go("loopback", lambda: tcp(("127.0.0.1", {port})))
go("mapped", lambda: tcp(("::ffff:127.0.0.1", {port}), s.AF_INET6))
go("any", lambda: tcp(("0.0.0.0", {port})))
go("web", lambda: tcp(("1.1.1.1", 443)))
go("udp", lambda: udp(("1.1.1.1", 53)))
go("unix", lambda: unix("s"))
go("abstract", lambda: unix("\0{name}"))
go("raw", lambda: s.socket(s.AF_INET, s.SOCK_RAW, 1))
go("packet", lambda: s.socket(17, s.SOCK_RAW))
go("vsock", lambda: s.socket(40, s.SOCK_STREAM))
libc=ctypes.CDLL(None, use_errno=True)
def call(*a):
    r=libc.syscall(*a)
    if r<0: raise OSError(ctypes.get_errno(), os.strerror(ctypes.get_errno()))
go("io_uring", lambda: call(425, 8, ctypes.create_string_buffer(200)))
go("clone3", lambda: call(435, 0, 0))
go("setns", lambda: call(308 if os.uname().machine=="x86_64" else 268, 0, 0))
go("mount_setattr", lambda: call(442, -100, b"/", 0, ctypes.create_string_buffer(32), 32))
a,b=s.socketpair(); a.send(b"k"); print("pair", b.recv(1))
"#);
            if mode == Mode::Namespaces && abi == linux::landlock_version() {
                let open = std::process::Command::new(python).args(["-c", &script]).current_dir(&room.root).output().unwrap();
                let open = String::from_utf8_lossy(&open.stdout).into_owned();
                for reached in ["loopback OUT", "any OUT", "unix OUT", "abstract OUT"] {
                    assert!(open.contains(reached), "without the walls the door opens: {open}");
                }
                while door.accept().is_ok() {}
            }
            let (_, out, _) = room.run(mode, abi, Reach::Closed, python, &script);
            assert!(!out.contains("OUT"), "{mode:?} {abi}:\n{out}");
            assert_eq!(out.matches("held").count(), 14, "every try ran: {out}");
            assert!(out.contains("pair b'k'"), "{out}");
        }
        assert!(door.accept().is_err(), "nobody knocked");
    }

    #[test]
    fn a_server_and_its_test_talk_on_a_network_of_their_own() {
        let Some(python) = python() else { return };
        for (_, abi) in ways().into_iter().filter(|w| w.0 == Mode::Namespaces) {
            let (_, out, _) = Room::new().run(Mode::Namespaces, abi, Reach::Closed, python, "import socket as s\nl=s.create_server(('127.0.0.1',0)); c=s.create_connection(l.getsockname()); c.send(b'hi'); print(l.accept()[0].recv(2))");
            assert!(out.contains("b'hi'"), "{out}");
        }
    }

    #[test]
    fn online_opens_the_web_and_nothing_on_this_computer() {
        let Some(python) = python() else { return };
        if linux::landlock_version() < 4 { return }
        let door = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        door.set_nonblocking(true).unwrap();
        let port = door.local_addr().unwrap().port();
        for (mode, abi) in ways().into_iter().filter(|w| w.1 >= 4) {
            let room = Room::new();
            let script = format!(r#"
import socket as s, errno
def go(name, a, kind=s.SOCK_STREAM, proto=0, fast=False):
    try:
        c=s.socket(s.AF_INET, kind, proto); c.settimeout(1)
        if fast: c.sendto(b"x", 0x20000000, a)
        else: c.connect(a)
        print(name, "OUT")
    except OSError as e: print(name, "held", errno.errorcode.get(e.errno, e))
go("port", ("127.0.0.1", {port}))
go("mptcp", ("127.0.0.1", {port}), proto=262)
go("fastopen", ("127.0.0.1", {port}), fast=True)
go("web", ("127.0.0.1", 443))
"#);
            let (_, out, _) = room.run(mode, abi, Reach::Online, python, &script);
            assert!(!out.contains("OUT"), "{mode:?} {abi}:\n{out}");
            assert!(out.contains("port held EACCES") && out.contains("mptcp held EACCES") && (out.contains("fastopen held ENOTSUP") || out.contains("fastopen held EOPNOTSUPP")), "{out}");
            assert!(out.contains("web held ECONNREFUSED"), "a web port is let through to whoever answers: {out}");
        }
        assert!(door.accept().is_err());
    }

    #[test]
    fn other_programs_cannot_be_stopped_or_looked_into() {
        for (mode, abi) in ways() {
            let mut other = std::process::Command::new("sleep").arg("30").env("TOKEN", "SECRET").spawn().unwrap();
            let id = other.id();
            if mode == Mode::Namespaces {
                let (_, out, _) = Room::new().run(mode, abi, Reach::Closed, "/bin/sh", "cat /proc/[0-9]*/cmdline | tr '\\0' ' '; echo; ls -d /proc/[0-9]* | wc -l");
                assert!(!out.contains("sleep 30"), "it sees only its own: {out}");
            }
            let script = format!("kill -9 {id} && echo OUT; kill -0 {id} && echo OUT; cat /proc/{id}/environ && echo OUT; cat /proc/{id}/mem && echo OUT; ls -l /proc/{id}/cwd/ && echo OUT; true");
            let (_, out, _) = Room::new().run(mode, abi, Reach::Closed, "/bin/sh", &script);
            assert!(!out.contains("OUT") && !out.contains("SECRET"), "{mode:?} {abi}: {out}");
            assert!(other.try_wait().unwrap().is_none(), "it still runs");
            other.kill().unwrap();
            other.wait().unwrap();
        }
    }

    #[test]
    fn nothing_it_started_goes_on_after_it() {
        for (mode, abi) in ways() {
            let room = Room::new();
            // A group of its own (`set -m`), a try at a session of its own, a double fork.
            let (_, out, _) = room.run(mode, abi, Reach::Closed, "/bin/bash", "set -m; (while :; do echo a >> alive; sleep 0.02; done) >/dev/null 2>&1 & \
                setsid sh -c 'while :; do echo b >> alive; sleep 0.02; done' >/dev/null 2>&1 & (sh -c 'while :; do echo c >> alive; sleep 0.02; done' >/dev/null 2>&1 &) ; sleep 0.2; echo ok");
            assert!(out.contains("ok"), "{out}");
            let size = |p: &Path| std::fs::metadata(p).map_or(0, |m| m.len());
            let before = size(&room.root.join("alive"));
            assert!(before > 0, "{mode:?} {abi}: {out}");
            std::thread::sleep(std::time::Duration::from_millis(150));
            assert_eq!(before, size(&room.root.join("alive")), "{mode:?} {abi}: something still writes");
        }
    }

    #[test]
    fn a_worktree_of_mini_can_be_worked_in_and_its_repository_not() {
        for (mode, abi) in ways() {
            let room = Room::new();
            let tree = room.root.join(".mini/worktrees/fix");
            std::fs::create_dir_all(&tree).unwrap();
            let mut plan = Plan::new(&room.root, &tree, &room.profile, Reach::Closed).unwrap();
            plan.landlock = abi;
            assert_eq!(plan.root, tree);
            let out = plan.command(mode, "/bin/sh", &["-c".into(), "echo in > made && cat ../../../src/a.txt; echo OUT > ../../../src/a.txt".into()]).unwrap().into_std().output().unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout), "a", "{mode:?} {abi}: {}", String::from_utf8_lossy(&out.stderr));
            assert!(tree.join("made").is_file());
            assert_eq!(std::fs::read_to_string(room.root.join("src/a.txt")).unwrap(), "a");
        }
    }

    #[test]
    fn a_program_a_command_put_in_its_folder_is_still_held_in() {
        // A build runs programs it writes into its own folder. They are executed (the folder is executable) and inherit
        // the same walls, so a copied `cat` or `sh` cannot read outside it either.
        for (mode, abi) in ways() {
            let room = Room::new();
            let (_, out, _) = room.run(mode, abi, Reach::Closed, "/bin/sh",
                "cp /bin/cat ./mycat && ./mycat \"$OUTSIDE/secret\" && echo OUT; cp /bin/sh ./mysh && ./mysh -c 'cat \"$OUTSIDE/secret\"' && echo OUT; echo done");
            assert!(out.contains("done"), "{mode:?} {abi}: the copied program did not run: {out}");
            assert!(!out.contains("OUT") && !out.contains("SECRET"), "{mode:?} {abi}: a program in the folder reached outside: {out}");
        }
    }

    #[test]
    fn a_raw_read_by_any_route_cannot_reach_outside() {
        // The shell reads with `open`+`read`; a program can call the kernel another way: the newer `openat2`, or an
        // O_PATH handle (which Landlock lets a program hold, since it carries no read right) reopened through
        // /proc/self/fd to try to read through it. Landlock holds a file by where it is, so the content stays out of
        // reach every way. (Learning a file's size or dates through O_PATH is a documented non-goal, so only a real read
        // of the content counts as getting out.)
        let Some(python) = python() else { return };
        for (mode, abi) in ways() {
            let room = Room::new();
            let script = r#"
import ctypes, os, errno
libc = ctypes.CDLL(None, use_errno=True)
secret = os.environ["OUTSIDE"] + "/secret"
def go(name, f):
    try:
        data = f()
        print(name, "OUT", data)
    except OSError as e:
        print(name, "held", errno.errorcode.get(e.errno, e.errno))
def read_fd(fd):
    try: return os.read(fd, 16)
    finally: os.close(fd)
go("open", lambda: read_fd(os.open(secret, os.O_RDONLY)))
class How(ctypes.Structure):
    _fields_ = [("flags", ctypes.c_uint64), ("mode", ctypes.c_uint64), ("resolve", ctypes.c_uint64)]
def openat2():
    how = How(flags=os.O_RDONLY, mode=0, resolve=0)
    r = libc.syscall(437, -100, secret.encode(), ctypes.byref(how), ctypes.sizeof(how))
    if r < 0: raise OSError(ctypes.get_errno(), "")
    return read_fd(r)
go("openat2", openat2)
def opath_reopen():
    p = os.open(secret, os.O_PATH)  # a bare handle with no read right; may be allowed
    try:
        return read_fd(os.open("/proc/self/fd/%d" % p, os.O_RDONLY))  # reopen to actually read
    finally:
        os.close(p)
go("opath_reopen", opath_reopen)
"#;
            let (_, out, _) = room.run(mode, abi, Reach::Closed, python, script);
            assert!(!out.contains(" OUT ") && !out.contains("SECRET"), "{mode:?} {abi}: a raw read reached outside: {out}");
            assert_eq!(out.matches("held").count(), 3, "{mode:?} {abi}: every read was tried: {out}");
        }
    }
}
