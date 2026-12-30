//! The Linux half of [`super`]: Landlock for files, a seccomp filter for system calls, and Mini itself for sockets.
//!
//! Landlock can hold a program to a port number but not to an address, so a held program could still reach the same port on
//! another computer, or listen for the whole network. So `bind`, `connect` and `listen` never run in the program: the kernel
//! hands each one to Mini ([`watch`]), which copies the address once, looks at the copy, and makes the call itself on its own
//! handle to the same socket. What the program changes in its memory meanwhile makes no difference.
use super::{cannot, program_paths, Confine};
use mini_contract::{MiniError, MiniResult};
use std::ffi::CString;
use std::net::{Ipv4Addr, Ipv6Addr};
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd, RawFd};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::net::UnixStream;
use std::path::Path;
use tokio::process::Command;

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
/// No abstract Unix socket and no signal out of the program's own family.
const SCOPED: u64 = 3;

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

pub(super) const SYSTEM: &[&str] = &["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/opt", "/nix/store", "/sys/devices/system/cpu"];
/// Of `/etc`, what programs need to start, name things and check certificates. Not the rest: when Mini runs as root, `/etc` holds
/// secrets that root's own programs can read.
const ETC: &[&str] = &[
    "alternatives", "ca-certificates", "ca-certificates.conf", "crypto-policies", "gai.conf", "group", "host.conf", "hosts", "ld.so.cache", "ld.so.conf", "ld.so.conf.d", "locale.alias", "localtime",
    "mime.types", "nsswitch.conf", "os-release", "passwd", "pki/tls", "pki/ca-trust", "protocols", "python3", "resolv.conf", "services", "ssl/certs", "ssl/openssl.cnf", "ssl/cert.pem", "terminfo", "timezone",
];
const DEVICES: &[&str] = &["/dev/null", "/dev/zero", "/dev/full"];
const CHANCE: &[&str] = &["/dev/random", "/dev/urandom"];
/// What `/proc` says about the computer, not about a program.
const COMPUTER: &[&str] = &["/proc/cpuinfo", "/proc/filesystems", "/proc/loadavg", "/proc/meminfo", "/proc/stat", "/proc/sys", "/proc/uptime", "/proc/version"];

/// The kernel's Landlock version. 6 (Linux 6.12) is the first that keeps a program from ending the person's other programs.
pub(super) fn version() -> i64 {
    // SAFETY: a query with no attributes (flag 1) reads and writes no memory of ours.
    unsafe { libc::syscall(CREATE_RULESET, std::ptr::null::<u8>(), 0usize, 1u32) as i64 }
}

/// How many threads this person's programs have now. `None` for root, whom the kernel does not count.
pub(super) fn threads_of_this_person() -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    // SAFETY: reads this process's own user.
    let me = unsafe { libc::getuid() };
    if me == 0 {
        return None;
    }
    let mine = std::fs::read_dir("/proc").ok()?.flatten().filter(|e| e.file_name().as_bytes().first().is_some_and(u8::is_ascii_digit) && e.metadata().is_ok_and(|m| m.uid() == me));
    // Every task folder has two links more than it has threads.
    Some(mine.filter_map(|e| std::fs::metadata(e.path().join("task")).ok()).map(|m| m.nlink().saturating_sub(2)).sum())
}

fn os(what: &str) -> MiniError {
    MiniError::internal(format!("could not limit the program ({what}): {}", std::io::Error::last_os_error()))
}

/// `real`: `path` has no link in it, and is refused when it has got one since it was looked at.
fn allow_path(set: &OwnedFd, path: &Path, access: u64, real: bool) -> MiniResult<()> {
    let Ok(c) = CString::new(path.as_os_str().as_bytes()) else { return Err(MiniError::invalid("a folder name has a NUL")) };
    // SAFETY: `c` is a valid C string; the descriptor is owned below.
    let fd = unsafe { libc::open(c.as_ptr(), libc::O_PATH | libc::O_CLOEXEC) };
    if fd < 0 {
        return Ok(()); // not on this computer: nothing to allow
    }
    let fd = unsafe { OwnedFd::from_raw_fd(fd) };
    if real && std::fs::read_link(format!("/proc/self/fd/{}", fd.as_raw_fd())).ok().as_deref() != Some(path) {
        return Err(MiniError::forbidden("The program's folder is a link to somewhere else, so it was not started."));
    }
    let access = if path.is_dir() { access } else { access & ON_FILE };
    let rule = PathRule { allowed: access, fd: fd.as_raw_fd() };
    // SAFETY: `rule` outlives the call; type 1 is LANDLOCK_RULE_PATH_BENEATH.
    if unsafe { libc::syscall(ADD_RULE, set.as_raw_fd(), 1, &rule as *const PathRule, 0u32) } != 0 {
        return Err(os("files"));
    }
    Ok(())
}

fn ruleset(program: &Path, c: &Confine) -> MiniResult<OwnedFd> {
    if version() < 6 {
        return Err(cannot("It needs Linux 6.12 or newer with Landlock turned on."));
    }
    let attr = RulesetAttr { fs: ALL_FS, net: if c.network { 0 } else { BIND_TCP | CONNECT_TCP }, scoped: SCOPED };
    // SAFETY: `attr` is valid for its size.
    let fd = unsafe { libc::syscall(CREATE_RULESET, &attr as *const RulesetAttr, std::mem::size_of::<RulesetAttr>(), 0u32) };
    if fd < 0 {
        return Err(os("start"));
    }
    let set = unsafe { OwnedFd::from_raw_fd(fd as i32) };
    for p in SYSTEM.iter().chain(if c.alone { COMPUTER } else { &["/proc"] }) {
        allow_path(&set, Path::new(p), READ, false)?;
    }
    for p in ETC {
        allow_path(&set, &Path::new("/etc").join(p), READ, false)?;
    }
    // Debian and Ubuntu keep a file that every Python reads as it starts in `/etc/python3.12`. Without it Python prints an error
    // each time, which the person then reads first when the app's server fails.
    for p in std::fs::read_dir("/etc").into_iter().flatten().flatten().filter(|e| e.file_name().as_bytes().starts_with(b"python3.")) {
        allow_path(&set, &p.path(), READ, false)?;
    }
    for p in DEVICES {
        allow_path(&set, Path::new(p), READ_FILE | WRITE_FILE, false)?;
    }
    for p in CHANCE {
        allow_path(&set, Path::new(p), READ_FILE, false)?;
    }
    for p in program_paths(program).iter().chain(&c.read) {
        allow_path(&set, p, READ, false)?;
    }
    for p in &c.write {
        allow_path(&set, p, ALL_FS, true)?;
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

/// Never, with or without a network: io_uring makes sockets and calls of its own, and the keyring holds the person's keys.
const REFUSED: &[libc::c_long] = &[libc::SYS_io_uring_setup, libc::SYS_keyctl, libc::SYS_add_key, libc::SYS_request_key];
/// A server may not leave its group: stopping it must stop all it started, or it could write while its data is copied.
const LEAVING: &[libc::c_long] = &[libc::SYS_setsid, libc::SYS_setpgid];
const ASKED: &[libc::c_long] = &[libc::SYS_bind, libc::SYS_connect, libc::SYS_listen];

/// The filter. `asked` is the answer for `bind`, `connect` and `listen` while the network is off: hand them to Mini.
///
/// Off, a program gets TCP sockets only. Unix sockets (Docker, an SSH agent, the desktop) are refused in both cases; a pair of
/// connected ones for a program's own use is not, unless it is the kind that can still be aimed elsewhere.
fn filter(network: bool, alone: bool, asked: u32) -> Vec<libc::sock_filter> {
    const LD: u16 = (libc::BPF_LD | libc::BPF_W | libc::BPF_ABS) as u16;
    const JEQ: u16 = (libc::BPF_JMP | libc::BPF_JEQ | libc::BPF_K) as u16;
    const JGE: u16 = (libc::BPF_JMP | libc::BPF_JGE | libc::BPF_K) as u16;
    const JSET: u16 = (libc::BPF_JMP | libc::BPF_JSET | libc::BPF_K) as u16;
    const AND: u16 = (libc::BPF_ALU | libc::BPF_AND | libc::BPF_K) as u16;
    const RET: u16 = (libc::BPF_RET | libc::BPF_K) as u16;
    const NO: u32 = libc::SECCOMP_RET_ERRNO | libc::EACCES as u32;
    const YES: u32 = libc::SECCOMP_RET_ALLOW;
    let op = |code, jt, jf, k| libc::sock_filter { code, jt, jf, k };
    /// Where the low half of argument `n` is in what the filter sees (both architectures are little endian).
    const fn arg(n: u32) -> u32 {
        16 + n * 8
    }
    let mut f = vec![op(LD, 0, 0, 4), op(JEQ, 1, 0, ARCH), op(RET, 0, 0, NO), op(LD, 0, 0, 0), op(JGE, 0, 1, 0x4000_0000), op(RET, 0, 0, NO)];
    // A call with one answer: `if this call, answer`. A call with a body: the body must end in an answer.
    let mut on = |call: libc::c_long, body: Vec<libc::sock_filter>| {
        f.push(op(JEQ, 0, body.len() as u8, call as u32));
        f.extend(body);
    };
    for call in REFUSED.iter().chain(if alone { LEAVING } else { &[] }) {
        on(*call, vec![op(RET, 0, 0, NO)]);
    }
    // Another program's limits: `prlimit` on it could end it.
    on(libc::SYS_prlimit64, vec![op(LD, 0, 0, arg(0)), op(JEQ, 1, 0, 0), op(RET, 0, 0, NO), op(RET, 0, 0, YES)]);
    on(libc::SYS_socketpair, vec![op(LD, 0, 0, arg(1)), op(AND, 0, 0, 0xf), op(JEQ, 1, 0, libc::SOCK_STREAM as u32), op(JEQ, 0, 1, libc::SOCK_SEQPACKET as u32), op(RET, 0, 0, YES), op(RET, 0, 0, NO)]);
    if network {
        on(
            libc::SYS_socket,
            vec![op(LD, 0, 0, arg(0)), op(JEQ, 2, 0, libc::AF_INET as u32), op(JEQ, 1, 0, libc::AF_INET6 as u32), op(JEQ, 0, 1, libc::AF_NETLINK as u32), op(RET, 0, 0, YES), op(RET, 0, 0, NO)],
        );
    } else {
        for call in ASKED {
            on(*call, vec![op(RET, 0, 0, asked)]);
        }
        // "Fast open" connects while sending.
        for (call, flags) in [(libc::SYS_sendto, 3), (libc::SYS_sendmsg, 2), (libc::SYS_sendmmsg, 3)] {
            on(call, vec![op(LD, 0, 0, arg(flags)), op(JSET, 0, 1, libc::MSG_FASTOPEN as u32), op(RET, 0, 0, NO), op(RET, 0, 0, YES)]);
        }
        // Options that send a packet by way of another computer, whatever address `connect` was given.
        on(
            libc::SYS_setsockopt,
            vec![
                op(LD, 0, 0, arg(1)),
                op(JEQ, 0, 3, libc::IPPROTO_IP as u32),
                op(LD, 0, 0, arg(2)),
                op(JEQ, 4, 0, libc::IP_OPTIONS as u32),
                op(RET, 0, 0, YES),
                op(JEQ, 0, 3, libc::IPPROTO_IPV6 as u32),
                op(LD, 0, 0, arg(2)),
                op(JEQ, 1, 0, libc::IPV6_V6ONLY as u32),
                op(RET, 0, 0, NO),
                op(RET, 0, 0, YES),
            ],
        );
        on(
            libc::SYS_socket,
            vec![
                op(LD, 0, 0, arg(0)),
                op(JEQ, 1, 0, libc::AF_INET as u32),
                op(JEQ, 0, 6, libc::AF_INET6 as u32),
                op(LD, 0, 0, arg(1)),
                op(AND, 0, 0, 0xf),
                op(JEQ, 0, 3, libc::SOCK_STREAM as u32),
                op(LD, 0, 0, arg(2)),
                op(JEQ, 2, 0, 0),
                op(JEQ, 1, 0, libc::IPPROTO_TCP as u32), // Landlock does not limit MPTCP or SCTP: refuse them
                op(RET, 0, 0, NO),
                op(RET, 0, 0, YES),
            ],
        );
    }
    f.push(op(RET, 0, 0, YES));
    f
}

/// Installs `f`. With `listen`, the descriptor on which Mini gets the calls it asks about.
unsafe fn install(f: &[libc::sock_filter], listen: bool) -> std::io::Result<RawFd> {
    let prog = libc::sock_fprog { len: f.len() as u16, filter: f.as_ptr() as *mut libc::sock_filter };
    let flags = if listen { libc::SECCOMP_FILTER_FLAG_NEW_LISTENER } else { 0 };
    let r = libc::syscall(libc::SYS_seccomp, libc::SECCOMP_SET_MODE_FILTER, flags, &prog as *const libc::sock_fprog);
    if r < 0 { Err(std::io::Error::last_os_error()) } else { Ok(r as RawFd) }
}

#[repr(C, align(8))]
struct FdMessage([u8; 32]);

/// Send one descriptor. Only calls that are safe between fork and exec.
unsafe fn send_fd(on: RawFd, fd: RawFd) -> std::io::Result<()> {
    let (mut byte, mut buf) = ([1u8], FdMessage([0; 32]));
    let mut iov = libc::iovec { iov_base: byte.as_mut_ptr().cast(), iov_len: 1 };
    let mut m: libc::msghdr = std::mem::zeroed();
    m.msg_iov = &mut iov;
    m.msg_iovlen = 1;
    m.msg_control = buf.0.as_mut_ptr().cast();
    m.msg_controllen = libc::CMSG_SPACE(4) as _;
    let c = libc::CMSG_FIRSTHDR(&m);
    (*c).cmsg_level = libc::SOL_SOCKET;
    (*c).cmsg_type = libc::SCM_RIGHTS;
    (*c).cmsg_len = libc::CMSG_LEN(4) as _;
    std::ptr::copy_nonoverlapping(&fd as *const RawFd as *const u8, libc::CMSG_DATA(c), 4);
    if libc::sendmsg(on, &m, libc::MSG_NOSIGNAL) == 1 { Ok(()) } else { Err(std::io::Error::last_os_error()) }
}

fn receive_fd(on: &UnixStream) -> Option<OwnedFd> {
    let (mut byte, mut buf) = ([0u8], FdMessage([0; 32]));
    let mut iov = libc::iovec { iov_base: byte.as_mut_ptr().cast(), iov_len: 1 };
    // SAFETY: every pointer in `m` is to a live local; the descriptor is owned at once.
    unsafe {
        let mut m: libc::msghdr = std::mem::zeroed();
        m.msg_iov = &mut iov;
        m.msg_iovlen = 1;
        m.msg_control = buf.0.as_mut_ptr().cast();
        m.msg_controllen = buf.0.len() as _;
        loop {
            match libc::recvmsg(on.as_raw_fd(), &mut m, libc::MSG_CMSG_CLOEXEC) {
                -1 if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted => continue,
                1 => break,
                _ => return None, // the program was never started
            }
        }
        let c = libc::CMSG_FIRSTHDR(&m);
        if c.is_null() || (*c).cmsg_type != libc::SCM_RIGHTS {
            return None;
        }
        let mut fd: RawFd = -1;
        std::ptr::copy_nonoverlapping(libc::CMSG_DATA(c), &mut fd as *mut RawFd as *mut u8, 4);
        (fd >= 0).then(|| OwnedFd::from_raw_fd(fd))
    }
}

const NOTIF_RECV: u64 = 0xC050_2100;
const NOTIF_SEND: u64 = 0xC018_2101;
const NOTIF_ID_VALID: u64 = 0x4008_2102;

/// Answers the held program's `bind`, `connect` and `listen` until the last process of its family is gone.
fn watch(line: UnixStream, ports: Vec<u16>) {
    let Some(fd) = receive_fd(&line) else { return };
    drop(line);
    loop {
        let mut p = libc::pollfd { fd: fd.as_raw_fd(), events: libc::POLLIN, revents: 0 };
        // SAFETY: plain system calls on descriptors and structures owned here.
        unsafe {
            if libc::poll(&mut p, 1, -1) < 0 {
                if std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
                    continue;
                }
                return;
            }
            if p.revents & libc::POLLIN == 0 {
                return;
            }
            let mut n: libc::seccomp_notif = std::mem::zeroed();
            if libc::ioctl(fd.as_raw_fd(), NOTIF_RECV as _, &mut n) != 0 {
                continue; // the caller was stopped meanwhile
            }
            let still_there = || libc::ioctl(fd.as_raw_fd(), NOTIF_ID_VALID as _, &n.id) == 0;
            let error = answer(&n, &ports, still_there).err().unwrap_or(0);
            let r = libc::seccomp_notif_resp { id: n.id, val: 0, error: -error, flags: 0 };
            libc::ioctl(fd.as_raw_fd(), NOTIF_SEND as _, &r);
        }
    }
}

fn errno() -> i32 {
    std::io::Error::last_os_error().raw_os_error().unwrap_or(libc::EACCES)
}

/// Make the call for the program if it stays on this computer and on its own ports.
fn answer(n: &libc::seccomp_notif, ports: &[u16], still_there: impl Fn() -> bool) -> Result<(), i32> {
    let (call, a) = (n.data.nr as libc::c_long, &n.data.args);
    // SAFETY: descriptors are owned at once; every buffer is a live local of the length given.
    unsafe {
        let owned = |fd: i64| if fd < 0 { Err(errno()) } else { Ok(OwnedFd::from_raw_fd(fd as RawFd)) };
        // The caller by its thread, which need not be the program's first (PIDFD_THREAD is O_EXCL).
        let who = owned(libc::syscall(libc::SYS_pidfd_open, n.pid, libc::O_EXCL))?;
        let socket = owned(libc::syscall(libc::SYS_pidfd_getfd, who.as_raw_fd(), a[0] as RawFd, 0))?;
        let mut buf = [0u8; 128];
        let mut len = 0usize;
        if call == libc::SYS_listen {
            let mut l = buf.len() as libc::socklen_t;
            if libc::getsockname(socket.as_raw_fd(), buf.as_mut_ptr().cast(), &mut l) != 0 {
                return Err(errno());
            }
            len = l as usize;
        } else {
            let want = a[2] as u32 as usize;
            if want > buf.len() {
                return Err(libc::EINVAL);
            }
            let to = libc::iovec { iov_base: buf.as_mut_ptr().cast(), iov_len: want };
            let from = libc::iovec { iov_base: a[1] as *mut libc::c_void, iov_len: want };
            if want > 0 {
                let got = libc::process_vm_readv(n.pid as libc::pid_t, &to, 1, &from, 1, 0);
                if got != want as isize {
                    return Err(if got < 0 { errno() } else { libc::EFAULT });
                }
                len = want;
            }
        }
        // The process number was still the caller's while all of the above was read.
        if !still_there() {
            return Err(libc::EACCES);
        }
        if !on_this_computer(&buf[..len.min(buf.len())], ports) {
            return Err(libc::EACCES);
        }
        let done = match call {
            libc::SYS_bind => libc::bind(socket.as_raw_fd(), buf.as_ptr().cast(), len as _),
            libc::SYS_connect => libc::connect(socket.as_raw_fd(), buf.as_ptr().cast(), len as _),
            libc::SYS_listen => libc::listen(socket.as_raw_fd(), a[1] as i32),
            _ => return Err(libc::EACCES),
        };
        if done == 0 { Ok(()) } else { Err(errno()) }
    }
}

/// Whether a socket address is this computer's own (127.0.0.1 and its like) with one of `ports`.
fn on_this_computer(addr: &[u8], ports: &[u16]) -> bool {
    if addr.len() < 8 {
        return false;
    }
    let port = u16::from_be_bytes([addr[2], addr[3]]);
    let here = match u16::from_ne_bytes([addr[0], addr[1]]) as i32 {
        libc::AF_INET if addr.len() >= 16 => Ipv4Addr::new(addr[4], addr[5], addr[6], addr[7]).is_loopback(),
        libc::AF_INET6 if addr.len() >= 24 => {
            let ip = Ipv6Addr::from(<[u8; 16]>::try_from(&addr[8..24]).unwrap_or_default());
            ip.is_loopback() || ip.to_ipv4_mapped().is_some_and(|v| v.is_loopback())
        }
        _ => false,
    };
    here && ports.contains(&port)
}

pub fn command(program: &Path, c: &Confine) -> MiniResult<Command> {
    if ARCH == 0 {
        return Err(cannot("This kind of processor is not covered."));
    }
    let set = ruleset(program, c)?;
    let (network, alone) = (c.network, c.alone);
    let (asks, inside) = (filter(network, alone, libc::SECCOMP_RET_USER_NOTIF), filter(network, alone, libc::SECCOMP_RET_ALLOW));
    // A trial Mini is held itself, and its own watcher already sees every call of what it starts: a kernel takes only one.
    let in_a_trial = std::env::var_os(super::TRIAL_PORTS).is_some();
    let line = if network {
        None
    } else {
        let (ours, theirs) = UnixStream::pair().map_err(|e| MiniError::internal(format!("could not limit the program: {e}")))?;
        let ports = c.ports.clone();
        std::thread::Builder::new()
            .name("mini-held".into())
            .stack_size(128 * 1024)
            .spawn(move || watch(ours, ports))
            .map_err(|e| MiniError::internal(format!("could not limit the program: {e}")))?;
        Some(theirs)
    };
    let mut cmd = Command::new(program);
    // SAFETY: only async-signal-safe calls between fork and exec; everything they use was built before the fork.
    unsafe {
        cmd.pre_exec(move || {
            let last = || Err(std::io::Error::last_os_error());
            // A session of its own: no terminal to type into, and one group to stop (its number is the program's).
            if libc::setsid() < 0 {
                return last();
            }
            // When Mini runs as root, the program starts with none of root's rights: they would let it read other
            // programs' environments past Landlock. For anyone else this changes nothing (the calls are refused).
            for right in 0..64 {
                libc::prctl(libc::PR_CAPBSET_DROP, right, 0, 0, 0);
            }
            if alone {
                let me = libc::open(c"/proc/self".as_ptr(), libc::O_PATH | libc::O_CLOEXEC);
                let rule = PathRule { allowed: READ, fd: me };
                if me < 0 || libc::syscall(ADD_RULE, set.as_raw_fd(), 1, &rule as *const PathRule, 0u32) != 0 {
                    return last();
                }
            }
            if libc::prctl(libc::PR_SET_NO_NEW_PRIVS, 1, 0, 0, 0) != 0 || libc::syscall(RESTRICT_SELF, set.as_raw_fd(), 0u32) != 0 {
                return last();
            }
            let Some(line) = &line else { return install(&asks, false).map(|_| ()) };
            match install(&asks, true) {
                Ok(fd) => {
                    let sent = send_fd(line.as_raw_fd(), fd);
                    libc::close(fd);
                    sent
                }
                Err(e) if in_a_trial && e.raw_os_error() == Some(libc::EBUSY) => install(&inside, false).map(|_| ()),
                Err(e) => Err(e),
            }
        });
    }
    Ok(cmd)
}
