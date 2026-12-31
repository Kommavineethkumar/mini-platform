//! Process-group cleanup for runtime processes: short-lived probes ([`super::Registration::check`] and provider quota
//! reads) and the long-lived agents that run turns (`acp_turn`).
//!
//! A runtime CLI (codex, claude, hermes, ...) may start children of its own (codex -> git -> git-remote-https).
//! `kill_on_drop` reaches only the direct child, so every runtime leads its own process group ([`lead_group`]) and
//! holds a [`ProbeGroup`] that signals the whole group when it ends, fails, times out or is cancelled: SIGTERM at once,
//! SIGKILL after [`GRACE`] for anything that ignored it.
//!
//! Live groups sit in a small registry, each with the host that started it, so a host's shutdown ([`end_host`]) ends
//! its own groups and no other host's. A group's host is the one whose work started it ([`on_behalf`]: every request
//! the host serves, and every turn). Work outside any host's scope (a check spawned in the background) belongs to the
//! only host serving, if there is exactly one, so in production (one host) every group belongs to it; with several,
//! it is ended by the last host to stop.

use std::future::Future;
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// How long a group has to exit after SIGTERM before it is killed.
pub(crate) const GRACE: Duration = Duration::from_millis(250);

static LIVE: Registry = Registry::new();

tokio::task_local! {
    static HOST: HostKey;
}

/// Tells one host in this process from another: the address of its kept-agent map (`HostState::acp_sessions`), which
/// stays in place for as long as the host's state lives and which the turn code already holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct HostKey(usize);

impl HostKey {
    pub(crate) fn of(sessions: &crate::acp_session::Sessions) -> Self {
        Self(std::ptr::from_ref(sessions) as usize)
    }
}

/// Make `command` lead a new process group, so the runtime's whole tree can be signalled.
pub(crate) fn lead_group(command: &mut tokio::process::Command) {
    #[cfg(unix)]
    command.process_group(0);
    #[cfg(not(unix))]
    let _ = command;
}

/// Run `work` for `host`: the groups it starts are ended by that host's shutdown.
pub(crate) fn on_behalf<F: Future>(host: HostKey, work: F) -> impl Future<Output = F::Output> {
    HOST.scope(host, work)
}

/// Note that `host` is serving, so groups started outside any host's scope can belong to it while it is the only one.
pub(crate) fn serving(host: HostKey) {
    LIVE.serving(host);
}

/// Track the group led by a runtime spawned after [`lead_group`]; dropping the guard ends the group.
pub(crate) fn track(pid: Option<u32>) -> ProbeGroup {
    LIVE.track(HOST.try_with(|host| *host).ok(), pid)
}

/// End every live group `host` started (its shutdown) and forget the host. Returns how many groups were signalled.
pub(crate) fn end_host(host: HostKey) -> usize {
    LIVE.end_host(host)
}

#[derive(Default)]
struct Live {
    /// Hosts serving in this process.
    hosts: Vec<HostKey>,
    /// Running groups and the host each belongs to; `None` when none could be told.
    groups: Vec<(Option<HostKey>, u32)>,
}

/// Process groups of running runtimes, by host.
pub(crate) struct Registry(Mutex<Live>);

impl Registry {
    pub(crate) const fn new() -> Self {
        Self(Mutex::new(Live {
            hosts: Vec::new(),
            groups: Vec::new(),
        }))
    }

    fn live(&self) -> MutexGuard<'_, Live> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn serving(&self, host: HostKey) {
        let mut live = self.live();
        if !live.hosts.contains(&host) {
            live.hosts.push(host);
        }
    }

    pub(crate) fn track(&'static self, scoped: Option<HostKey>, pid: Option<u32>) -> ProbeGroup {
        // 0 and 1 would signal our own group or every process; a spawned child never has either id.
        let pgid = pid.filter(|pid| *pid > 1 && i32::try_from(*pid).is_ok());
        if let Some(pgid) = pgid {
            let mut live = self.live();
            let sole = match live.hosts[..] {
                [only] => Some(only),
                _ => None,
            };
            live.groups.push((scoped.or(sole), pgid));
        }
        ProbeGroup {
            pgid,
            registry: self,
        }
    }

    /// SIGTERM every group `host` started (and, from the last host, every unowned one), wait up to [`GRACE`] for them to exit, then SIGKILL what is left.
    pub(crate) fn end_host(&self, host: HostKey) -> usize {
        let groups: Vec<u32> = {
            let mut live = self.live();
            live.hosts.retain(|serving| *serving != host);
            // The last host to stop also ends the groups nobody could be told owned, so none outlives the process.
            let last = live.hosts.is_empty();
            let mut ended = Vec::new();
            live.groups.retain(|&(owner, pgid)| {
                let mine = owner == Some(host) || (last && owner.is_none());
                if mine {
                    ended.push(pgid);
                }
                !mine
            });
            ended
        };
        for &pgid in &groups {
            signal(pgid, Signal::Term);
        }
        let deadline = Instant::now() + GRACE;
        while groups.iter().any(|&pgid| signal(pgid, Signal::Probe)) && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(10));
        }
        for &pgid in &groups {
            signal(pgid, Signal::Kill);
        }
        groups.len()
    }
}

/// Ends its runtime's process group when dropped.
pub(crate) struct ProbeGroup {
    pgid: Option<u32>,
    registry: &'static Registry,
}

impl Drop for ProbeGroup {
    fn drop(&mut self) {
        let Some(pgid) = self.pgid else { return };
        {
            let mut live = self.registry.live();
            // Absent: its host's shutdown already ended it.
            let Some(at) = live.groups.iter().position(|(_, g)| *g == pgid) else { return };
            live.groups.swap_remove(at);
        }
        if !signal(pgid, Signal::Term) {
            return;
        }
        // Drop runs on an async worker, so the grace period runs on a short-lived thread, which also outlives a
        // runtime that is shutting down.
        let escalate = move || {
            std::thread::sleep(GRACE);
            signal(pgid, Signal::Kill);
        };
        if std::thread::Builder::new().name("probe-reaper".into()).spawn(escalate).is_err() {
            signal(pgid, Signal::Kill);
        }
    }
}

#[derive(Clone, Copy)]
enum Signal {
    Probe,
    Term,
    Kill,
}

/// Send `sig` to the group; whether any member is still there to receive it.
fn signal(pgid: u32, sig: Signal) -> bool {
    #[cfg(unix)]
    {
        let sig = match sig {
            Signal::Probe => 0,
            Signal::Term => libc::SIGTERM,
            Signal::Kill => libc::SIGKILL,
        };
        // SAFETY: plain syscall; `track` only admits ids > 1 that fit in i32, so this never targets our own group.
        unsafe { libc::kill(-(pgid as i32), sig) == 0 }
    }
    #[cfg(not(unix))]
    {
        let _ = (pgid, sig);
        false
    }
}


#[cfg(all(test, unix))]
pub(crate) mod tests {
    use super::*;
    use crate::acp_registration::Registration;
    use std::path::Path;

    /// Whether `pid` still runs. One that ended stays listed until its parent takes note, which process 1 of a
    /// container may do seconds later.
    pub(crate) fn alive(pid: i32) -> bool {
        let ended = std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .is_ok_and(|stat| stat.rsplit(')').next().is_some_and(|rest| rest.trim_start().starts_with('Z')));
        !ended && unsafe { libc::kill(pid, 0) == 0 }
    }

    /// Poll until `pid` is gone or `limit` passes; whether it is gone.
    pub(crate) async fn gone_within(pid: i32, limit: Duration) -> bool {
        let deadline = Instant::now() + limit;
        while alive(pid) && Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        !alive(pid)
    }

    pub(crate) async fn read_pid(file: &Path) -> i32 {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Some(pid) = std::fs::read_to_string(file).ok().and_then(|s| s.trim().parse().ok()) {
                return pid;
            }
            assert!(Instant::now() < deadline, "the fake runtime never wrote {}", file.display());
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    /// A fake `hermes` that forks a sleeping grandchild (pid in `<dir>/acp.pid` or `<dir>/usage.pid`, stdio detached so it
    /// holds no pipe) and then either answers `usage --json` or hangs without speaking ACP.
    pub(crate) fn fake_runtime(dir: &Path, grandchild: &str) -> Registration {
        use std::os::unix::fs::PermissionsExt;
        let exe = dir.join("hermes");
        let d = dir.display();
        std::fs::write(
            &exe,
            format!(
                "#!/bin/sh\nmode=acp; [ \"$1\" = usage ] && mode=usage\n\
                 {grandchild} >/dev/null 2>&1 </dev/null &\necho $! > \"{d}/$mode.pid\"\n\
                 if [ $mode = usage ]; then echo '{{\"windows\":[]}}'; exit 0; fi\nexec /bin/sleep 20\n"
            ),
        )
        .unwrap();
        std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
        Registration {
            name: "Fake".into(),
            command: exe.to_string_lossy().into_owned(),
            args: vec!["acp".into()],
            profile: None,
            allow_turns: false,
        }
    }

    /// Cancel `check()` once the grandchild exists; report whether it was still alive 100 ms later.
    async fn cancelled_check(grandchild: &str) -> (i32, bool) {
        let dir = tempfile::tempdir().unwrap();
        let registration = fake_runtime(dir.path(), grandchild);
        let pid_file = dir.path().join("acp.pid");
        let mut check = Box::pin(registration.check());
        let pid = tokio::select! {
            outcome = &mut check => panic!("the hanging runtime finished: {:?}", outcome.err()),
            pid = read_pid(&pid_file) => pid,
        };
        drop(check);
        tokio::time::sleep(Duration::from_millis(100)).await;
        (pid, alive(pid))
    }

    #[tokio::test]
    async fn a_cancelled_check_ends_the_runtimes_grandchildren() {
        let (pid, alive_at_100ms) = cancelled_check("/bin/sleep 20").await;
        eprintln!("descendants alive 100 ms after cancelling check(): {}", u8::from(alive_at_100ms));
        let gone = gone_within(pid, Duration::from_secs(3)).await;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        assert!(gone, "the runtime's grandchild outlived the cancelled check");
    }

    #[tokio::test]
    async fn a_grandchild_ignoring_sigterm_is_killed_after_the_grace() {
        let (pid, _) = cancelled_check("(trap '' TERM; exec /bin/sleep 20)").await;
        let gone = gone_within(pid, GRACE + Duration::from_secs(3)).await;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        assert!(gone, "a SIGTERM-ignoring grandchild survived the escalation");
    }

    #[tokio::test]
    async fn a_finished_quota_read_ends_the_runtimes_grandchildren() {
        let dir = tempfile::tempdir().unwrap();
        let registration = fake_runtime(dir.path(), "/bin/sleep 20");
        let usage = crate::provider_quota::read(&registration).await;
        assert!(usage.is_some(), "the fake quota answer parses");
        let pid = read_pid(&dir.path().join("usage.pid")).await;
        tokio::time::sleep(Duration::from_millis(100)).await;
        eprintln!("descendants alive 100 ms after a quota read: {}", u8::from(alive(pid)));
        let gone = gone_within(pid, Duration::from_secs(3)).await;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        assert!(gone, "the quota command's grandchild outlived the read");
    }

    /// A process leading its own group whose shell forks a `sleep 20` grandchild; returns it and the grandchild's pid.
    async fn group_with_grandchild() -> (tokio::process::Child, i32) {
        use tokio::io::AsyncBufReadExt;
        let mut command = tokio::process::Command::new("/bin/sh");
        command.args(["-c", "/bin/sleep 20 >/dev/null 2>&1 & echo $!; wait"]);
        command.stdout(std::process::Stdio::piped()).kill_on_drop(true);
        lead_group(&mut command);
        let mut child = command.spawn().unwrap();
        let mut line = String::new();
        tokio::io::BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).await.unwrap();
        (child, line.trim().parse().unwrap())
    }

    /// Two hosts in one process: stopping one ends its probe's group and leaves the other's running.
    #[tokio::test]
    async fn a_hosts_shutdown_ends_only_the_groups_it_started() {
        static REGISTRY: Registry = Registry::new();
        let (a, b) = (HostKey(1), HostKey(2));
        REGISTRY.serving(a);
        REGISTRY.serving(b);
        let (mut child_a, grandchild_a) = group_with_grandchild().await;
        let (mut child_b, grandchild_b) = group_with_grandchild().await;
        let guard_a = REGISTRY.track(Some(a), child_a.id());
        let guard_b = REGISTRY.track(Some(b), child_b.id());
        let before = u8::from(alive(grandchild_a)) + u8::from(alive(grandchild_b));
        assert_eq!(REGISTRY.end_host(a), 1, "only host A's group is signalled");
        let a_gone = gone_within(grandchild_a, GRACE + Duration::from_secs(3)).await;
        let b_alive = alive(grandchild_b);
        eprintln!("probe grandchildren alive: {before} before host A stops, {} after", u8::from(!a_gone) + u8::from(b_alive));
        assert!(a_gone, "host A's probe outlived its shutdown");
        assert!(b_alive, "host A's shutdown killed host B's probe");
        assert_eq!(REGISTRY.end_host(b), 1);
        let b_gone = gone_within(grandchild_b, GRACE + Duration::from_secs(3)).await;
        drop((guard_a, guard_b)); // already ended: no second signal
        for pid in [grandchild_a, grandchild_b] {
            unsafe { libc::kill(pid, libc::SIGKILL) };
        }
        let _ = (child_a.wait().await, child_b.wait().await);
        assert!(b_gone, "host B's probe outlived its shutdown");
        assert!(REGISTRY.live().groups.is_empty());
        assert_eq!(REGISTRY.end_host(a), 0, "ended groups are forgotten");
    }

    /// Work outside any host's scope belongs to the only host serving; with several, the last one to stop ends it.
    #[tokio::test]
    async fn unscoped_groups_end_with_the_sole_host_or_the_last_one() {
        static REGISTRY: Registry = Registry::new();
        let (a, b) = (HostKey(1), HostKey(2));
        REGISTRY.serving(a);
        let (mut sole, sole_grandchild) = group_with_grandchild().await;
        let _sole = REGISTRY.track(None, sole.id());
        REGISTRY.serving(b);
        let (mut shared, shared_grandchild) = group_with_grandchild().await;
        let _shared = REGISTRY.track(None, shared.id());
        assert_eq!(REGISTRY.end_host(a), 1, "the group started while A served alone is A's");
        assert!(gone_within(sole_grandchild, Duration::from_secs(3)).await);
        assert!(alive(shared_grandchild), "an unowned group outlives a host that is not the last");
        assert_eq!(REGISTRY.end_host(b), 1, "the last host ends the unowned group");
        let gone = gone_within(shared_grandchild, Duration::from_secs(3)).await;
        unsafe { libc::kill(shared_grandchild, libc::SIGKILL) };
        let _ = (sole.wait().await, shared.wait().await);
        assert!(gone);
    }

    #[test]
    fn ids_that_would_signal_our_own_group_or_everyone_are_not_tracked() {
        static REGISTRY: Registry = Registry::new();
        for pid in [None, Some(0), Some(1), Some(u32::MAX)] {
            let guard = REGISTRY.track(Some(HostKey(1)), pid);
            assert!(guard.pgid.is_none());
        }
        assert!(REGISTRY.live().groups.is_empty());
    }
}
