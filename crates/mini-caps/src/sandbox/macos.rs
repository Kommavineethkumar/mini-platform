//! The walls on macOS: a profile for the system's own sandbox (`sandbox-exec`, which Mini's named tunnels already use).
//! Everything is refused unless a line below allows it. The later line wins where two disagree.
use super::{Plan, Reach};
use std::path::Path;

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub(super) const SANDBOX_EXEC: &str = "/usr/bin/sandbox-exec";

/// What any program needs to start and to ask about the machine. Naming the services keeps out the ones that start
/// programs for others (`open`, `launchctl`, AppleScript): those would run outside the walls.
const BASE: &str = r#"(version 1)
(deny default)
(allow process-exec)
(allow process-fork)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow file-read-metadata)
(allow file-read* (literal "/"))
(allow file-read* (subpath "/private/var/db/timezone") (subpath "/private/var/db/dyld") (subpath "/private/var/select") (literal "/private/etc/zprofile"))
(allow file-read* file-write-data (literal "/dev/null") (literal "/dev/zero") (literal "/dev/random") (literal "/dev/urandom"))
(allow file-read* file-write-data (subpath "/dev/fd"))
(allow file-ioctl (literal "/dev/null"))
(allow sysctl-read (sysctl-name-prefix "hw.") (sysctl-name-prefix "machdep.cpu.") (sysctl-name-prefix "kern.os") (sysctl-name-prefix "vm.")
  (sysctl-name "kern.argmax") (sysctl-name "kern.hostname") (sysctl-name "kern.maxfilesperproc") (sysctl-name "kern.maxproc")
  (sysctl-name "kern.ngroups") (sysctl-name "kern.secure_kernel") (sysctl-name "kern.usrstack64") (sysctl-name "kern.version")
  (sysctl-name "kern.boottime") (sysctl-name "sysctl.proc_cputype") (sysctl-name "sysctl.proc_translated"))
(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo") (global-name "com.apple.system.opendirectoryd.membership")
  (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center") (global-name "com.apple.bsd.dirhelper"))
(allow ipc-posix-shm-read-data (ipc-posix-name "apple.shm.notification_center"))
(allow ipc-posix-sem)
"#;

/// Web pages and name look-ups; never a program on this computer.
const ONLINE: &str = r#"(allow system-socket)
(allow network-outbound (remote tcp "*:80") (remote tcp "*:443"))
(allow network-outbound (literal "/private/var/run/mDNSResponder"))
(deny network-outbound (remote ip "localhost:*"))
(allow mach-lookup (global-name "com.apple.trustd.agent") (global-name "com.apple.networkd") (global-name "com.apple.SystemConfiguration.configd")
  (global-name "com.apple.SystemConfiguration.DNSConfiguration"))
"#;

/// A path as a string of the profile's language. `None` for one it cannot hold, so nothing is ever guessed.
fn quoted(p: &Path) -> Option<String> {
    let s = p.to_str()?;
    if s.chars().any(char::is_control) {
        return None;
    }
    Some(format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"")))
}

fn places(of: &[std::path::PathBuf]) -> Option<String> {
    of.iter().map(|p| quoted(p).map(|q| format!(" (subpath {q})"))).collect()
}

pub(super) fn profile(plan: &Plan) -> Option<String> {
    let mut out = BASE.to_string();
    out += &format!("(allow file-read*{})\n", places(&plan.read)?);
    out += &format!("(allow file-read* file-write*{})\n", places(&plan.write)?);
    if !plan.keep.is_empty() {
        out += &format!("(deny file-write*{})\n", places(&plan.keep)?);
    }
    // The folder itself stays where it is: moved, its name could be given to another.
    out += &format!("(deny file-write-unlink (literal {}))\n", quoted(&plan.root)?);
    if plan.reach == Reach::Online {
        out += ONLINE;
        for port in &plan.proxy.1 {
            out += &format!("(allow network-outbound (remote tcp \"*:{port}\"))\n");
        }
    }
    Some(out)
}
