//! The walls on Linux: Landlock (files, web ports), seccomp (sockets, other processes, kernel doors) and, where the
//! system lets an ordinary program have them, namespaces of its own (a read-only view of the computer, a network with
//! nothing on it).
//!
//! Everything that allocates or can fail for an ordinary reason happens in [`prepare`], in the host. [`Walls::raise`] runs
//! in the child between `fork` and `exec`, where only plain system calls are allowed: no allocation, no locks, no panics.
//! Any step that fails there ends the child before the command starts, so a wall is never left out.
use super::{Mode, Plan, Reach};
use std::ffi::CString;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::ffi::OsStrExt;
use std::path::Path;

// ---------------------------------------------------------------- Landlock

const ACCESS_FS_EXECUTE: u64 = 1 << 0;
const ACCESS_FS_WRITE_FILE: u64 = 1 << 1;
const ACCESS_FS_READ_FILE: u64 = 1 << 2;
const ACCESS_FS_READ_DIR: u64 = 1 << 3;
const ACCESS_FS_REMOVE_DIR: u64 = 1 << 4;
const ACCESS_FS_REMOVE_FILE: u64 = 1 << 5;
const ACCESS_FS_MAKE_DIR: u64 = 1 << 7;
const ACCESS_FS_MAKE_REG: u64 = 1 << 8;
const ACCESS_FS_MAKE_FIFO: u64 = 1 << 10;
const ACCESS_FS_MAKE_SYM: u64 = 1 << 12;
const ACCESS_FS_REFER: u64 = 1 << 13;
const ACCESS_FS_TRUNCATE: u64 = 1 << 14;

const READ: u64 = ACCESS_FS_EXECUTE | ACCESS_FS_READ_FILE | ACCESS_FS_READ_DIR;
/// Everything a build does in its folder. Making device files and sockets is left out on purpose.
const WRITE: u64 = READ
    | ACCESS_FS_WRITE_FILE
    | ACCESS_FS_REMOVE_DIR
    | ACCESS_FS_REMOVE_FILE
    | ACCESS_FS_MAKE_DIR
    | ACCESS_FS_MAKE_REG
    | ACCESS_FS_MAKE_FIFO
    | ACCESS_FS_MAKE_SYM
    | ACCESS_FS_REFER
    | ACCESS_FS_TRUNCATE;
/// The rights that mean something for a single file (the kernel refuses the others on one).
const FILE_ONLY: u64 = ACCESS_FS_EXECUTE | ACCESS_FS_READ_FILE | ACCESS_FS_WRITE_FILE | ACCESS_FS_TRUNCATE;

const NET_BIND_TCP: u64 = 1 << 0;
const NET_CONNECT_TCP: u64 = 1 << 1;
const SCOPE_ABSTRACT_UNIX: u64 = 1 << 0;
const SCOPE_SIGNAL: u64 = 1 << 1;
const RULE_PATH_BENEATH: libc::c_int = 1;
const RULE_NET_PORT: libc::c_int = 2;
const CREATE_RULESET_VERSION: libc::c_uint = 1;
/// The ports a command that may use the internet can reach: web pages and name look-ups.
const WEB_PORTS: &[u64] = &[80, 443, 53];

#[repr(C)]
struct RulesetAttr {
    fs: u64,
    net: u64,
    scoped: u64,
}
#[repr(C, packed)]
struct PathBeneath {
    access: u64,
    fd: i32,
}
#[repr(C)]
struct NetPort {
    access: u64,
    port: u64,
}

/// The Landlock version of this kernel, 0 when it has none or it is switched off.
pub(super) fn landlock_version() -> u32 {
    // SAFETY: with a null attribute and this flag the call only answers a number.
    let v = unsafe { libc::syscall(libc::SYS_landlock_create_ruleset, std::ptr::null::<u8>(), 0usize, CREATE_RULESET_VERSION) };
    u32::try_from(v).unwrap_or(0)
}

/// The file rights a kernel of version `abi` knows. It refuses a set that names others.
fn known_fs(abi: u32) -> u64 {
    match abi {
        0 => 0,
        1 => (1 << 13) - 1,
        2 => (1 << 14) - 1,
        3 | 4 => (1 << 15) - 1,
        _ => (1 << 16) - 1,
    }
}

fn check(r: libc::c_long) -> io::Result<libc::c_long> {
    if r < 0 { Err(io::Error::last_os_error()) } else { Ok(r) }
}

fn ruleset(plan: &Plan, mode: Mode, abi: u32) -> io::Result<OwnedFd> {
    let online = plan.reach == Reach::Online;
    let attr = RulesetAttr {
        fs: known_fs(abi),
        net: if abi >= 4 { NET_BIND_TCP | NET_CONNECT_TCP } else { 0 },
        scoped: if abi >= 6 { SCOPE_ABSTRACT_UNIX | SCOPE_SIGNAL } else { 0 },
    };
    // A command with no internet has a network of its own (or no sockets at all), so the port rules would only get in the
    // way of a test that starts a server and calls it.
    let attr = if online { attr } else { RulesetAttr { net: 0, ..attr } };
    let size = if abi >= 6 { 24usize } else if abi >= 4 { 16 } else { 8 };
    // SAFETY: `attr` outlives the call and `size` never exceeds it.
    let fd = check(unsafe { libc::syscall(libc::SYS_landlock_create_ruleset, &attr as *const RulesetAttr, size, 0u32) })?;
    // SAFETY: a descriptor the kernel just handed over, owned by nobody else.
    let set = unsafe { OwnedFd::from_raw_fd(fd as i32) };
    for path in &plan.read {
        allow_path(&set, path, READ, abi)?;
    }
    if mode == Mode::Strict {
        // Without a process list of its own it sees the computer's, as `ps` shows it: programs need to read about
        // themselves there. What others hold (their memory, environment, open files) stays closed to it.
        allow_path(&set, Path::new("/proc"), ACCESS_FS_READ_FILE | ACCESS_FS_READ_DIR, abi)?;
    }
    // A stand-in needs a rule of its own: seen from its new place, the folder it comes from is not above it.
    for path in plan.write.iter().chain(plan.stand_in.iter().map(|(from, _)| from)) {
        allow_path(&set, path, WRITE, abi)?;
    }
    for name in ["null", "zero", "full", "random", "urandom"] {
        allow_path(&set, &Path::new("/dev").join(name), ACCESS_FS_READ_FILE | ACCESS_FS_WRITE_FILE, abi)?;
    }
    if online {
        for port in WEB_PORTS.iter().copied().chain(plan.proxy.1.iter().map(|p| u64::from(*p))) {
            let rule = NetPort { access: NET_CONNECT_TCP, port };
            // SAFETY: `rule` outlives the call.
            check(unsafe { libc::syscall(libc::SYS_landlock_add_rule, set.as_raw_fd(), RULE_NET_PORT, &rule as *const NetPort, 0u32) })?;
        }
    }
    Ok(set)
}

fn allow_path(set: &OwnedFd, path: &Path, access: u64, abi: u32) -> io::Result<()> {
    let c = cstr(path)?;
    // SAFETY: a valid C string; the descriptor is checked below.
    let fd = unsafe { libc::open(c.as_ptr(), libc::O_PATH | libc::O_CLOEXEC) };
    if fd < 0 {
        let e = io::Error::last_os_error();
        // A place that is not on this computer, or that the person cannot open either, needs no rule.
        return if matches!(e.raw_os_error(), Some(libc::ENOENT | libc::ENOTDIR | libc::EACCES | libc::ELOOP)) { Ok(()) } else { Err(e) };
    }
    // SAFETY: just opened, owned by nobody else.
    let fd = unsafe { OwnedFd::from_raw_fd(fd) };
    // SAFETY: an all-zero stat is a valid buffer for fstat.
    let mut st: libc::stat = unsafe { std::mem::zeroed() };
    // SAFETY: `fd` is open and `st` outlives the call.
    check(unsafe { libc::fstat(fd.as_raw_fd(), &mut st) }.into())?;
    let mut access = access & known_fs(abi);
    if st.st_mode & libc::S_IFMT != libc::S_IFDIR {
        access &= FILE_ONLY;
    }
    let rule = PathBeneath { access, fd: fd.as_raw_fd() };
    // SAFETY: `rule` and its descriptor outlive the call.
    check(unsafe { libc::syscall(libc::SYS_landlock_add_rule, set.as_raw_fd(), RULE_PATH_BENEATH, &rule as *const PathBeneath, 0u32) })?;
    Ok(())
}

// ---------------------------------------------------------------- seccomp

#[cfg(target_arch = "x86_64")]
const AUDIT_ARCH: u32 = 0xC000_003E;
#[cfg(target_arch = "aarch64")]
const AUDIT_ARCH: u32 = 0xC000_00B7;
/// No filter is written for other processors, so [`super::support`] says no there.
#[cfg(not(any(target_arch = "x86_64", target_arch = "aarch64")))]
const AUDIT_ARCH: u32 = 0;
pub(super) const ARCH_KNOWN: bool = AUDIT_ARCH != 0;

const RET_ALLOW: u32 = 0x7fff_0000;
const RET_ERRNO: u32 = 0x0005_0000;
const RET_KILL: u32 = 0x8000_0000;

#[derive(Clone, Copy)]
enum Is {
    /// The low half of the argument equals this.
    Eq(u32),
    /// The low half, cut to the mask, equals this.
    Masked(u32, u32),
    /// The low half has one of these bits.
    AnyBit(u32),
    /// The whole argument is not zero (a pointer is given).
    NotNull,
}

struct Filter(Vec<libc::sock_filter>);

impl Filter {
    fn new() -> Self {
        let mut f = Filter(Vec::with_capacity(400));
        f.ld(4); // arch
        f.jmp(libc::BPF_JEQ, AUDIT_ARCH, 1, 0);
        f.ret(RET_KILL);
        #[cfg(target_arch = "x86_64")]
        {
            // The x32 table names the same calls by other numbers.
            f.ld(0);
            f.jmp(libc::BPF_JGE, 0x4000_0000, 0, 1);
            f.ret(RET_KILL);
        }
        f
    }
    fn ld(&mut self, off: u32) {
        self.0.push(libc::sock_filter { code: (libc::BPF_LD | libc::BPF_W | libc::BPF_ABS) as u16, jt: 0, jf: 0, k: off });
    }
    fn jmp(&mut self, op: u32, k: u32, jt: u8, jf: u8) {
        self.0.push(libc::sock_filter { code: (libc::BPF_JMP | op | libc::BPF_K) as u16, jt, jf, k });
    }
    fn ret(&mut self, k: u32) {
        self.0.push(libc::sock_filter { code: (libc::BPF_RET | libc::BPF_K) as u16, jt: 0, jf: 0, k });
    }
    /// `nr` with every condition true gets `action`; anything else goes on to the next rule.
    fn rule(&mut self, nr: libc::c_long, conds: &[(u32, Is)], action: u32) {
        let mut body: Vec<libc::sock_filter> = Vec::new();
        for (arg, is) in conds {
            let (low, high) = (16 + arg * 8, 20 + arg * 8);
            let mut part = Filter(Vec::new());
            // A jump of 255 stands for "to the end of this rule" and is filled in below.
            match *is {
                Is::Eq(v) => { part.ld(low); part.jmp(libc::BPF_JEQ, v, 0, 255); }
                Is::Masked(m, v) => {
                    part.ld(low);
                    part.0.push(libc::sock_filter { code: (libc::BPF_ALU | libc::BPF_AND | libc::BPF_K) as u16, jt: 0, jf: 0, k: m });
                    part.jmp(libc::BPF_JEQ, v, 0, 255);
                }
                Is::AnyBit(m) => { part.ld(low); part.jmp(libc::BPF_JSET, m, 0, 255); }
                Is::NotNull => { part.ld(low); part.jmp(libc::BPF_JEQ, 0, 0, 2); part.ld(high); part.jmp(libc::BPF_JEQ, 0, 255, 0); }
            }
            body.append(&mut part.0);
        }
        let len = body.len();
        for (i, ins) in body.iter_mut().enumerate() {
            let end = (len - i) as u8; // over the rest and the RET
            if ins.jt == 255 { ins.jt = end; }
            if ins.jf == 255 { ins.jf = end; }
        }
        self.ld(0);
        self.jmp(libc::BPF_JEQ, nr as u32, 0, (len + 1) as u8);
        self.0.append(&mut body);
        self.ret(action);
    }
    fn refuse(&mut self, calls: &[libc::c_long], errno: i32) {
        for nr in calls {
            self.rule(*nr, &[], RET_ERRNO | errno as u32);
        }
    }
}

const TCP_ONLY: &[u32] = &[0, libc::IPPROTO_TCP as u32];
const MSG_FASTOPEN: u32 = 0x2000_0000;

/// Which system calls a closed command may not make. Files are Landlock's; this is for everything it does not cover.
fn filter(mode: Mode, reach: Reach, abi: u32) -> Vec<libc::sock_filter> {
    let mut f = Filter::new();
    let no = |e: i32| RET_ERRNO | e as u32;

    // Doors into the kernel, other processes' memory, and new namespaces or mounts that would undo the walls.
    f.refuse(&[
        libc::SYS_ptrace, libc::SYS_process_vm_readv, libc::SYS_process_vm_writev, libc::SYS_pidfd_getfd, libc::SYS_process_madvise,
        libc::SYS_bpf, libc::SYS_perf_event_open, libc::SYS_userfaultfd, libc::SYS_add_key, libc::SYS_request_key, libc::SYS_keyctl,
        libc::SYS_mount, libc::SYS_umount2, libc::SYS_pivot_root, libc::SYS_chroot, libc::SYS_open_tree, libc::SYS_move_mount,
        libc::SYS_fsopen, libc::SYS_fsconfig, libc::SYS_fsmount, libc::SYS_fspick, libc::SYS_mount_setattr, libc::SYS_open_by_handle_at,
        libc::SYS_unshare, libc::SYS_setns, libc::SYS_kexec_load, libc::SYS_init_module, libc::SYS_finit_module, libc::SYS_delete_module,
        libc::SYS_reboot, libc::SYS_swapon, libc::SYS_swapoff, libc::SYS_acct, libc::SYS_quotactl, libc::SYS_settimeofday,
        libc::SYS_clock_settime, libc::SYS_sethostname, libc::SYS_setdomainname, libc::SYS_syslog,
        // A command shares the person's limits on these; it cannot raise or move another program's.
        libc::SYS_migrate_pages, libc::SYS_move_pages,
    ], libc::EPERM);
    // io_uring opens files and sockets without passing this filter. Programs that find it missing do without.
    f.refuse(&[libc::SYS_io_uring_setup, libc::SYS_io_uring_enter, libc::SYS_io_uring_register], libc::ENOSYS);
    // clone3 keeps its flags in memory, where a filter cannot look. The C library falls back to clone.
    f.refuse(&[libc::SYS_clone3], libc::ENOSYS);
    let new_ns = libc::CLONE_NEWNS | libc::CLONE_NEWUTS | libc::CLONE_NEWIPC | libc::CLONE_NEWUSER | libc::CLONE_NEWPID | libc::CLONE_NEWNET | libc::CLONE_NEWCGROUP;
    f.rule(libc::SYS_clone, &[(0, Is::AnyBit(new_ns as u32))], no(libc::EPERM));
    for cmd in [libc::TIOCSTI as u32, libc::TIOCLINUX as u32] {
        f.rule(libc::SYS_ioctl, &[(1, Is::Eq(cmd))], no(libc::EPERM));
    }

    // Sockets. Never the kind other programs on this computer listen on (Docker, the desktop, ssh-agent, Mini's own):
    // a yes from one of those would be a way out. A pair of connected ends (`socketpair`) is fine.
    let allow = RET_ALLOW;
    f.rule(libc::SYS_socket, &[(0, Is::Eq(libc::AF_NETLINK as u32)), (2, Is::Eq(libc::NETLINK_ROUTE as u32))], allow);
    let internet = reach == Reach::Online || mode == Mode::Namespaces;
    if internet {
        for family in [libc::AF_INET, libc::AF_INET6] {
            for proto in TCP_ONLY {
                // Only plain TCP: Landlock's port rules do not know the others (MPTCP, SCTP).
                f.rule(libc::SYS_socket, &[(0, Is::Eq(family as u32)), (1, Is::Masked(0xf, libc::SOCK_STREAM as u32)), (2, Is::Eq(*proto))], allow);
            }
            for proto in [0, libc::IPPROTO_UDP as u32] {
                f.rule(libc::SYS_socket, &[(0, Is::Eq(family as u32)), (1, Is::Masked(0xf, libc::SOCK_DGRAM as u32)), (2, Is::Eq(proto))], allow);
            }
        }
        // Fast open connects while sending, past the port rules.
        f.rule(libc::SYS_sendto, &[(3, Is::AnyBit(MSG_FASTOPEN))], no(libc::EOPNOTSUPP));
        f.rule(libc::SYS_sendmsg, &[(2, Is::AnyBit(MSG_FASTOPEN))], no(libc::EOPNOTSUPP));
        f.rule(libc::SYS_sendmmsg, &[(3, Is::AnyBit(MSG_FASTOPEN))], no(libc::EOPNOTSUPP));
    }
    f.refuse(&[libc::SYS_socket], libc::EACCES);

    if abi < 6 {
        // An older Landlock lets a program signal any other program of the same person. `kill 0` (its own group) stays.
        f.rule(libc::SYS_kill, &[(0, Is::Eq(0))], allow);
        f.refuse(&[libc::SYS_kill, libc::SYS_tkill, libc::SYS_tgkill, libc::SYS_rt_sigqueueinfo, libc::SYS_rt_tgsigqueueinfo, libc::SYS_pidfd_send_signal], libc::EPERM);
    }
    if mode == Mode::Strict {
        // Everything it starts stays in its session, which is how Mini finds and ends all of it.
        f.refuse(&[libc::SYS_setsid], libc::EPERM);
        // With no read-only view of the computer, changing a file's owner, mode, times or labels by name would work on
        // everything the person owns: Landlock does not cover it. By open file it stays possible.
        f.refuse(&[libc::SYS_fchmodat, SYS_FCHMODAT2, libc::SYS_fchownat, libc::SYS_setxattr, libc::SYS_lsetxattr, libc::SYS_removexattr, libc::SYS_lremovexattr, SYS_SETXATTRAT, SYS_REMOVEXATTRAT, SYS_FILE_SETATTR], libc::EPERM);
        f.rule(libc::SYS_utimensat, &[(1, Is::NotNull)], no(libc::EPERM));
        #[cfg(target_arch = "x86_64")]
        f.refuse(&[libc::SYS_chmod, libc::SYS_chown, libc::SYS_lchown, libc::SYS_utime, libc::SYS_utimes, libc::SYS_futimesat], libc::EPERM);
        if abi < 3 {
            f.refuse(&[libc::SYS_truncate], libc::EPERM);
        }
    }
    f.ret(RET_ALLOW);
    f.0
}
// Newer than the C library's tables; the numbers are the same on every processor.
const SYS_FCHMODAT2: libc::c_long = 452;
const SYS_SETXATTRAT: libc::c_long = 463;
const SYS_REMOVEXATTRAT: libc::c_long = 466;
const SYS_FILE_SETATTR: libc::c_long = 469;

// ---------------------------------------------------------------- in the child

#[repr(C)]
struct MountAttr {
    set: u64,
    clr: u64,
    propagation: u64,
    userns_fd: u64,
}
const MOUNT_ATTR_RDONLY: u64 = 1;
const AT_RECURSIVE: libc::c_uint = 0x8000;

/// Most programs and threads a closed command may have at once.
const MAX_TASKS: u64 = 1024;

pub(super) struct Walls {
    rules: OwnedFd,
    filter: Vec<libc::sock_filter>,
    mode: Mode,
    reach: Reach,
    uid_map: Vec<u8>,
    gid_map: Vec<u8>,
    /// (what, where): folders that stay writable; each is mounted on its place.
    writable: Vec<(CString, CString)>,
    /// Inside those, what stays read-only.
    readonly: Vec<CString>,
    cwd: CString,
    max_tasks: u64,
}

fn cstr(p: &Path) -> io::Result<CString> {
    CString::new(p.as_os_str().as_bytes()).map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))
}

pub(super) fn prepare(plan: &Plan, mode: Mode) -> io::Result<Walls> {
    let abi = plan.landlock.min(landlock_version());
    // SAFETY: these two only answer numbers.
    let (uid, gid) = unsafe { (libc::getuid(), libc::getgid()) };
    let mut writable = Vec::new();
    for w in &plan.write {
        writable.push((cstr(w)?, cstr(w)?));
    }
    for (from, to) in &plan.stand_in {
        writable.push((cstr(from)?, cstr(to)?));
    }
    Ok(Walls {
        rules: ruleset(plan, mode, abi)?,
        filter: filter(mode, plan.reach, abi),
        mode,
        reach: plan.reach,
        uid_map: format!("{uid} {uid} 1").into_bytes(),
        gid_map: format!("{gid} {gid} 1").into_bytes(),
        writable,
        readonly: plan.keep.iter().filter(|p| std::fs::symlink_metadata(p).is_ok_and(|m| m.is_dir() || m.is_file())).map(|p| cstr(p)).collect::<io::Result<_>>()?,
        cwd: cstr(&plan.cwd)?,
        max_tasks: match mode {
            // A user namespace counts from zero; without one the limit is on everything the person runs.
            Mode::Namespaces => MAX_TASKS,
            _ => MAX_TASKS + tasks_of(uid),
        },
    })
}

/// How many threads this person runs now.
fn tasks_of(uid: u32) -> u64 {
    use std::os::unix::fs::MetadataExt;
    let Ok(all) = std::fs::read_dir("/proc") else { return 0 };
    all.flatten()
        .filter(|e| e.file_name().as_bytes().iter().all(u8::is_ascii_digit) && e.metadata().is_ok_and(|m| m.uid() == uid))
        .map(|e| std::fs::read_dir(e.path().join("task")).map_or(1, |t| t.count() as u64))
        .sum()
}

impl Walls {
    /// Runs in the child, after `fork` and before `exec`.
    #[allow(clippy::unnecessary_cast)] // the C library in use decides the type of a limit's name
    pub(super) fn raise(&self) -> io::Result<()> {
        // SAFETY: every pointer below is to memory this struct or the stack owns, made before the fork; only system calls
        // are made, which is all a forked child of a threaded program may do.
        unsafe {
            check(libc::setsid().into())?;
            // Whatever a library left open for children is closed when the command starts. (Not now: Rust reports a
            // failure below through one of them.)
            check(libc::syscall(libc::SYS_close_range, 3u32, u32::MAX, 4u32 /* CLOSE_RANGE_CLOEXEC */))?;
            limit(libc::RLIMIT_CORE as u32, 0)?;
            if self.mode == Mode::Namespaces {
                self.own_namespaces()?;
                self.step_inside()?;
            }
            limit(libc::RLIMIT_NPROC as u32, self.max_tasks)?;
            check(libc::chdir(self.cwd.as_ptr()).into())?;
            drop_powers()?;
            check(libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0).into())?;
            check(libc::syscall(libc::SYS_landlock_restrict_self, self.rules.as_raw_fd(), 0u32))?;
            let prog = libc::sock_fprog { len: self.filter.len() as u16, filter: self.filter.as_ptr().cast_mut() };
            check(libc::prctl(libc::PR_SET_SECCOMP, libc::SECCOMP_MODE_FILTER, &prog as *const libc::sock_fprog).into())?;
        }
        Ok(())
    }

    /// A process namespace starts with the next child, and ends, with everything in it, when that child does. So three
    /// processes: the one Mini started waits outside; the first inside only waits too; the command is its child. The two
    /// that wait hold nothing open and pass the command's answer on.
    unsafe fn step_inside(&self) -> io::Result<()> {
        let first = fork()?;
        if first > 0 {
            stand_by(first);
        }
        // Mini may end this from outside at any moment; then all of it goes.
        check(libc::prctl(libc::PR_SET_PDEATHSIG, libc::SIGKILL, 0, 0, 0).into())?;
        // Its own list of processes, with nobody else's on it.
        let kind = c"proc".as_ptr();
        check(libc::mount(kind, c"/proc".as_ptr(), kind, libc::MS_NOSUID | libc::MS_NODEV | libc::MS_NOEXEC, std::ptr::null()).into())?;
        let command = fork()?;
        if command > 0 {
            stand_by(command);
        }
        let at = libc::open(c"/proc".as_ptr(), libc::O_PATH | libc::O_CLOEXEC);
        check(at.into())?;
        let rule = PathBeneath { access: READ & !ACCESS_FS_EXECUTE, fd: at };
        check(libc::syscall(libc::SYS_landlock_add_rule, self.rules.as_raw_fd(), RULE_PATH_BENEATH, &rule as *const PathBeneath, 0u32))?;
        libc::close(at);
        Ok(())
    }

    /// The command's own user, mounts, processes, message queues and (with no internet) network.
    unsafe fn own_namespaces(&self) -> io::Result<()> {
        let net = if self.reach == Reach::Online { 0 } else { libc::CLONE_NEWNET };
        check(libc::unshare(libc::CLONE_NEWUSER | libc::CLONE_NEWNS | libc::CLONE_NEWPID | libc::CLONE_NEWIPC | net).into())?;
        put(c"/proc/self/setgroups", b"deny")?;
        put(c"/proc/self/uid_map", &self.uid_map)?;
        put(c"/proc/self/gid_map", &self.gid_map)?;
        let none = std::ptr::null::<libc::c_char>();
        check(libc::mount(none, c"/".as_ptr(), none, libc::MS_REC | libc::MS_PRIVATE, none.cast()).into())?;
        for (from, to) in &self.writable {
            check(libc::mount(from.as_ptr(), to.as_ptr(), none, libc::MS_BIND | libc::MS_REC, none.cast()).into())?;
        }
        // The whole computer read-only, then the few places that are not.
        attr(c"/", AT_RECURSIVE, MOUNT_ATTR_RDONLY, 0)?;
        for (_, to) in &self.writable {
            attr(to, 0, 0, MOUNT_ATTR_RDONLY)?;
        }
        for keep in &self.readonly {
            check(libc::mount(keep.as_ptr(), keep.as_ptr(), none, libc::MS_BIND | libc::MS_REC, none.cast()).into())?;
            attr(keep, AT_RECURSIVE, MOUNT_ATTR_RDONLY, 0)?;
        }
        if net != 0 {
            loopback_up()?;
        }
        Ok(())
    }
}

/// `fork` without the C library's preparations, which are for programs that go on using it.
unsafe fn fork() -> io::Result<libc::pid_t> {
    check(libc::syscall(libc::SYS_clone, libc::SIGCHLD as libc::c_ulong, 0usize, 0usize, 0usize, 0usize)).map(|p| p as libc::pid_t)
}

/// Wait for `child`, and end the way it did (a signal as 128 + its number, as shells say it).
unsafe fn stand_by(child: libc::pid_t) -> ! {
    // This is still a copy of Mini: nobody may look into it, and it keeps none of its files or the command's pipes open.
    libc::prctl(libc::PR_SET_DUMPABLE, 0, 0, 0, 0);
    libc::syscall(libc::SYS_close_range, 0u32, u32::MAX, 0u32);
    let mut status = 0;
    loop {
        let ended = libc::waitpid(-1, &mut status, 0);
        if ended == child {
            libc::_exit(if libc::WIFSIGNALED(status) { 128 + libc::WTERMSIG(status) } else { libc::WEXITSTATUS(status) });
        }
        if ended < 0 && *libc::__errno_location() != libc::EINTR {
            libc::_exit(125);
        }
    }
}

unsafe fn limit(what: u32, most: u64) -> io::Result<()> {
    let mut now: libc::rlimit = std::mem::zeroed();
    check(libc::getrlimit(what as _, &mut now).into())?;
    let most = most.min(now.rlim_max);
    let new = libc::rlimit { rlim_cur: most, rlim_max: most };
    check(libc::setrlimit(what as _, &new).into())?;
    Ok(())
}

unsafe fn put(path: &std::ffi::CStr, data: &[u8]) -> io::Result<()> {
    let fd = libc::open(path.as_ptr(), libc::O_WRONLY | libc::O_CLOEXEC);
    check(fd.into())?;
    let n = libc::write(fd, data.as_ptr().cast(), data.len());
    let e = io::Error::last_os_error();
    libc::close(fd);
    if n == data.len() as isize { Ok(()) } else { Err(e) }
}

unsafe fn attr(path: &std::ffi::CStr, flags: libc::c_uint, set: u64, clr: u64) -> io::Result<()> {
    let a = MountAttr { set, clr, propagation: 0, userns_fd: 0 };
    check(libc::syscall(libc::SYS_mount_setattr, libc::AT_FDCWD, path.as_ptr(), flags, &a as *const MountAttr, std::mem::size_of::<MountAttr>()))?;
    Ok(())
}

/// Switch on the only device of an empty network, so a test can start a server and call it.
unsafe fn loopback_up() -> io::Result<()> {
    let s = libc::socket(libc::AF_INET, libc::SOCK_DGRAM | libc::SOCK_CLOEXEC, 0);
    check(s.into())?;
    let mut req: libc::ifreq = std::mem::zeroed();
    req.ifr_name[0] = b'l' as libc::c_char;
    req.ifr_name[1] = b'o' as libc::c_char;
    req.ifr_ifru.ifru_flags = (libc::IFF_UP | libc::IFF_RUNNING) as libc::c_short;
    let r = libc::ioctl(s, libc::SIOCSIFFLAGS as _, &req);
    let e = io::Error::last_os_error();
    libc::close(s);
    if r < 0 { Err(e) } else { Ok(()) }
}

/// Give up every special power, also for a Mini that runs as root (a server, a container): the command is then an
/// ordinary program and stays one, whatever it starts.
unsafe fn drop_powers() -> io::Result<()> {
    #[repr(C)]
    struct Header { version: u32, pid: i32 }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Caps { effective: u32, permitted: u32, inheritable: u32 }
    const SECBITS: libc::c_ulong = 0b1111; // no powers for root, and that is locked; no keeping them over a change of user
    let mut cap = 0;
    while libc::prctl(libc::PR_CAPBSET_READ, cap as libc::c_ulong, 0, 0, 0) >= 0 {
        // Without the power to drop them there are none to drop.
        libc::prctl(libc::PR_CAPBSET_DROP, cap as libc::c_ulong, 0, 0, 0);
        cap += 1;
    }
    libc::prctl(libc::PR_SET_SECUREBITS, SECBITS, 0, 0, 0);
    libc::prctl(libc::PR_CAP_AMBIENT, libc::PR_CAP_AMBIENT_CLEAR_ALL as libc::c_ulong, 0, 0, 0);
    let header = Header { version: 0x2008_0522, pid: 0 };
    let none = [Caps { effective: 0, permitted: 0, inheritable: 0 }; 2];
    check(libc::syscall(libc::SYS_capset, &header as *const Header, none.as_ptr()))?;
    Ok(())
}

// ---------------------------------------------------------------- afterwards

/// End everything the command started. With namespaces that has happened by itself. Without, it cannot leave its session
/// (`setsid` is refused), so the session is all of it.
pub(super) fn end_session(leader: u32) {
    let mut quiet = 0;
    // A program that forks as fast as it can is still found: each pass ends all it sees, until two passes see nothing.
    for _ in 0..200 {
        let mut found = false;
        for pid in std::fs::read_dir("/proc").into_iter().flatten().flatten().filter_map(|e| e.file_name().to_str()?.parse::<i32>().ok()) {
            let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat")) else { continue };
            // "pid (name) state ppid pgrp session …"; the name may hold anything, so read after its last bracket.
            let mut rest = stat.rsplit_once(')').map_or("", |x| x.1).split_whitespace();
            let (state, session) = (rest.next(), rest.nth(2).and_then(|s| s.parse::<u32>().ok()));
            if session == Some(leader) && !matches!(state, Some("Z" | "X")) {
                found = true;
                // SAFETY: a signal to a process of the command's own session.
                unsafe { libc::kill(pid, libc::SIGKILL) };
            }
        }
        quiet = if found { 0 } else { quiet + 1 };
        if quiet == 2 { return; }
        if found { std::thread::sleep(std::time::Duration::from_millis(2)); }
    }
}
