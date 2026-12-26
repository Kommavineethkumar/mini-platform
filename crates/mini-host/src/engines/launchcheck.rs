//! Starting an engine on the person's computer: what is checked before the program runs, how a start that failed is
//! explained, and how Chrome's own start-up files are read. Almost all of it is pure, so it is tested on every platform
//! with the macOS cases written out (a Linux runner cannot start a Mac program, but it can read its header, its exit
//! status and its log).
//!
//! The rule for every failure here: say what happened in words a person can act on ("download it again", "use
//! Built-in"), and keep the raw facts (exit status, last log lines) in `detail` for the logs and the support case.

use mini_contract::{ErrorCode, MiniError};
use serde_json::json;
use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

pub use crate::os::Os;

pub fn this_os() -> Os {
    Os::current()
}

/// The processor families Mini cares about.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Arch {
    Arm64,
    X86_64,
    Other,
}

pub fn this_arch() -> Arch {
    if cfg!(target_arch = "aarch64") {
        Arch::Arm64
    } else if cfg!(target_arch = "x86_64") {
        Arch::X86_64
    } else {
        Arch::Other
    }
}

// ------------------------------------------------------------------------------------------------ what the program is

/// What the first bytes of the engine's program say it is.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExeKind {
    /// A Mac program (thin or universal) with the processor families it holds.
    MachO(Vec<Arch>),
    Elf,
    Pe,
    Script,
    Unknown,
}

const MH_MAGIC_64: [u8; 4] = [0xCF, 0xFA, 0xED, 0xFE];
const FAT_MAGIC: [u8; 4] = [0xCA, 0xFE, 0xBA, 0xBE];
const FAT_MAGIC_64: [u8; 4] = [0xCA, 0xFE, 0xBA, 0xBF];
const CPU_ARM64: u32 = 0x0100_000C;
const CPU_X86_64: u32 = 0x0100_0007;

fn arch_of(cpu: u32) -> Arch {
    match cpu {
        CPU_ARM64 => Arch::Arm64,
        CPU_X86_64 => Arch::X86_64,
        _ => Arch::Other,
    }
}

/// Read the kind of a program from its first bytes (at least 4, ideally 4096).
pub fn exe_kind(head: &[u8]) -> ExeKind {
    if head.len() < 4 {
        return ExeKind::Unknown;
    }
    let magic = [head[0], head[1], head[2], head[3]];
    if magic == MH_MAGIC_64 && head.len() >= 8 {
        return ExeKind::MachO(vec![arch_of(u32::from_le_bytes([head[4], head[5], head[6], head[7]]))]);
    }
    // Universal binaries are big-endian: magic, count, then one record per processor (cputype first).
    if (magic == FAT_MAGIC || magic == FAT_MAGIC_64) && head.len() >= 8 {
        let n = u32::from_be_bytes([head[4], head[5], head[6], head[7]]) as usize;
        let rec = if magic == FAT_MAGIC { 20 } else { 32 };
        // 0xCAFEBABE is also the Java class-file magic: a real count is small.
        if (1..=8).contains(&n) {
            let archs: Vec<Arch> = (0..n)
                .filter_map(|i| head.get(8 + i * rec..12 + i * rec))
                .map(|b| arch_of(u32::from_be_bytes([b[0], b[1], b[2], b[3]])))
                .collect();
            if !archs.is_empty() {
                return ExeKind::MachO(archs);
            }
        }
        return ExeKind::Unknown;
    }
    if magic == [0x7F, b'E', b'L', b'F'] {
        return ExeKind::Elf;
    }
    if head.starts_with(b"MZ") {
        return ExeKind::Pe;
    }
    if head.starts_with(b"#!") {
        return ExeKind::Script;
    }
    ExeKind::Unknown
}

/// Whether the program can run here. Only macOS is strict: a Mac program must hold this Mac's processor family (an Intel-only
/// program on Apple silicon needs Rosetta, which is checked by the caller and passed in), and a Linux or Windows program is
/// the wrong download. Scripts are allowed anywhere (development overrides point at a shim).
pub fn runs_here(kind: &ExeKind, os: Os, arch: Arch, rosetta: bool) -> Result<(), (&'static str, String)> {
    if os != Os::Mac {
        return Ok(());
    }
    match kind {
        ExeKind::MachO(archs) => {
            if archs.contains(&arch) || archs.is_empty() {
                return Ok(());
            }
            if arch == Arch::Arm64 && archs.contains(&Arch::X86_64) {
                if rosetta {
                    return Ok(());
                }
                return Err(("arch", "This engine is built for Intel Macs and this Mac needs Rosetta to run it. Download the engine again (Mini picks the Apple silicon build), or use Built-in.".into()));
            }
            Err(("arch", "This engine was built for a different kind of Mac. Download it again, or use Built-in.".into()))
        }
        ExeKind::Elf | ExeKind::Pe => Err(("arch", "The engine in this download is not a Mac program. Download it again, or use Built-in.".into())),
        ExeKind::Script | ExeKind::Unknown => Ok(()),
    }
}

fn rosetta_installed() -> bool {
    Path::new("/Library/Apple/usr/libexec/oah/libRosettaRuntime").exists()
}

fn checked() -> &'static Mutex<HashSet<PathBuf>> {
    static C: std::sync::OnceLock<Mutex<HashSet<PathBuf>>> = std::sync::OnceLock::new();
    C.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Checks done before the engine's program runs, on the program itself. On a Mac: it is a Mac program for this processor, and a
/// `com.apple.quarantine` mark (a copied-in engine, a user who moved it with a browser) is removed so Gatekeeper does not block
/// the helpers. Once per program per run. Nothing here changes the system's security settings.
pub fn preflight(exe: &Path) -> Result<(), MiniError> {
    if checked().lock().unwrap().contains(exe) {
        return Ok(());
    }
    let os = this_os();
    if os == Os::Mac {
        let mut head = vec![0u8; 4096];
        let n = std::fs::File::open(exe).and_then(|mut f| f.read(&mut head)).map_err(|e| spawn_error(&e, os))?;
        head.truncate(n);
        if let Err((reason, msg)) = runs_here(&exe_kind(&head), os, this_arch(), rosetta_installed()) {
            return Err(MiniError::new(ErrorCode::Conflict, msg).with_detail(json!({ "reason": reason, "platform": "mac" })));
        }
        if let Some(app) = super::er1::app_bundle_of(exe) {
            if has_quarantine(&app) {
                remove_quarantine(&app);
            }
        }
    }
    checked().lock().unwrap().insert(exe.to_path_buf());
    Ok(())
}

// ------------------------------------------------------------------------------------------------ quarantine (macOS)

/// `xattr -p com.apple.quarantine <path>`: exits 0 only when the mark is there.
pub fn quarantine_probe_args(path: &Path) -> Vec<std::ffi::OsString> {
    vec!["-p".into(), "com.apple.quarantine".into(), path.as_os_str().to_owned()]
}

/// `xattr -dr com.apple.quarantine <dir>`: removes the mark from a tree. Only that attribute, only this tree.
pub fn quarantine_clear_args(dir: &Path) -> Vec<std::ffi::OsString> {
    vec!["-dr".into(), "com.apple.quarantine".into(), dir.as_os_str().to_owned()]
}

pub fn has_quarantine(path: &Path) -> bool {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/xattr")
            .args(quarantine_probe_args(path))
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        false
    }
}

pub fn remove_quarantine(dir: &Path) {
    #[cfg(target_os = "macos")]
    {
        let _ = std::process::Command::new("/usr/bin/xattr")
            .args(quarantine_clear_args(dir))
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
    let _ = dir;
}

// ------------------------------------------------------------------------------------------------ explaining a failed start

/// Why an engine did not start, in words for the person plus a stable `reason` for code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StartIssue {
    pub reason: &'static str,
    pub message: String,
}

const USE_BUILTIN: &str = "You can try again, or use Built-in in Settings › Advanced › Browser engine.";

/// The program could not be launched at all.
pub fn spawn_error(e: &std::io::Error, os: Os) -> MiniError {
    use std::io::ErrorKind::*;
    let (reason, msg) = match (e.kind(), e.raw_os_error()) {
        (NotFound, _) => ("damaged", "The engine's program is missing. Download it again in Settings › Advanced › Browser engine.".to_string()),
        (PermissionDenied, _) => (
            "permission",
            if os == Os::Mac {
                "macOS did not let Mini run the engine (permission denied). Download it again in Settings › Advanced › Browser engine; if it keeps happening, use Built-in.".to_string()
            } else {
                "This computer did not let Mini run the engine (permission denied). Download it again in Settings › Advanced › Browser engine.".to_string()
            },
        ),
        // EBADARCH (86) on macOS, ENOEXEC (8) elsewhere: a program built for another processor or not a program at all.
        (_, Some(86)) | (_, Some(8)) => ("arch", "The engine was built for a different kind of computer. Download it again, or use Built-in.".to_string()),
        _ => ("spawn", format!("Mini could not start the engine ({e}). {USE_BUILTIN}")),
    };
    MiniError::new(ErrorCode::UpstreamError, msg).with_detail(json!({ "reason": reason, "os": format!("{os:?}").to_lowercase(), "os_error": e.raw_os_error() }))
}

/// The program started and ended before it printed its DevTools address. `code` / `signal` are its exit status when known;
/// `log` is the end of what it wrote to stderr.
pub fn exit_issue(code: Option<i32>, signal: Option<i32>, log: &str, os: Os) -> StartIssue {
    let low = log.to_lowercase();
    if low.contains("profile appears to be in use") || low.contains("opening in existing browser session") || low.contains("processsingleton") {
        return StartIssue {
            reason: "profile_in_use",
            message: format!(
                "A browser from an earlier run is still holding the engine's profile. Quit it in {} (Chromium or Google Chrome for Testing) and try again.",
                match os {
                    Os::Mac => "Activity Monitor",
                    Os::Windows => "Task Manager",
                    Os::Linux => "your system monitor",
                }
            ),
        };
    }
    if let Some(sig) = signal {
        let name = match sig {
            9 => "was stopped",
            4 | 5 | 6 | 11 => "crashed",
            _ => "was interrupted",
        };
        if os == Os::Mac && sig == 9 {
            return StartIssue {
                reason: "blocked_by_os",
                message: format!("macOS stopped the engine as it started (it was killed with signal 9, which is how macOS refuses a program whose signature or permissions it does not accept). Download the engine again; if it keeps happening, use Built-in. {}", last_line(log)),
            };
        }
        return StartIssue { reason: "crashed", message: format!("The engine {name} while starting (signal {sig}). {USE_BUILTIN} {}", last_line(log)) };
    }
    if low.contains("bad cpu type") {
        return StartIssue { reason: "arch", message: "The engine was built for a different kind of computer. Download it again, or use Built-in.".into() };
    }
    if low.contains("sandbox") && (low.contains("fatal") || low.contains("failed")) {
        return StartIssue { reason: "sandbox", message: format!("The engine's security sandbox could not start. {USE_BUILTIN} {}", last_line(log)) };
    }
    let how = code.map(|c| format!(" (exit code {c})")).unwrap_or_default();
    StartIssue { reason: "exited", message: format!("The engine stopped while starting{how}. {USE_BUILTIN} {}", last_line(log)) }
}

/// The last line that says something, trimmed for a sentence.
pub fn last_line(log: &str) -> String {
    let l = log.lines().rev().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
    if l.is_empty() {
        String::new()
    } else {
        format!("({})", l.chars().take(160).collect::<String>())
    }
}

/// The error a failed start becomes: code `upstream_error`, `detail = {reason, exit, signal, logTail, os}`.
pub fn start_error(issue: &StartIssue, code: Option<i32>, signal: Option<i32>, log: &str, os: Os) -> MiniError {
    MiniError::new(ErrorCode::UpstreamError, issue.message.clone()).with_detail(json!({
        "reason": "engine_start", "cause": issue.reason, "exit": code, "signal": signal, "logTail": log, "os": format!("{os:?}").to_lowercase(),
    }))
}

/// The engine did not print its address in time. The first start of a program on a Mac is slow (the system scans it), so
/// it gets longer.
pub fn start_timeout(os: Os) -> Duration {
    if os == Os::Mac {
        Duration::from_secs(60)
    } else {
        Duration::from_secs(30)
    }
}

pub fn timeout_issue(os: Os) -> StartIssue {
    let secs = start_timeout(os).as_secs();
    StartIssue {
        reason: "timeout",
        message: format!(
            "The engine did not start within {secs} seconds.{} {USE_BUILTIN}",
            if os == Os::Mac { " The first start on a Mac can be slow while macOS checks the program; try again in a minute." } else { "" }
        ),
    }
}

// ------------------------------------------------------------------------------------------------ Chrome's start-up files

/// `DevToolsActivePort` is two lines: the port, then the browser's socket path. The address Mini connects to is built from it.
/// Used when the line on stderr never shows (a browser that logs elsewhere).
pub fn parse_active_port(text: &str) -> Option<String> {
    let mut lines = text.lines();
    let port: u16 = lines.next()?.trim().parse().ok().filter(|p| *p > 0)?;
    let path = lines.next()?.trim();
    let ok = path.starts_with("/devtools/browser/") && path.len() < 200 && path.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'));
    ok.then(|| format!("ws://127.0.0.1:{port}{path}"))
}

/// The `DevToolsActivePort` file of a profile, as a ws address, when it is there.
pub fn read_active_port(user_data: &Path) -> Option<String> {
    parse_active_port(&std::fs::read_to_string(user_data.join("DevToolsActivePort")).ok()?)
}

/// The files Chrome leaves in a profile to say "I am running here".
pub const SINGLETON_FILES: [&str; 3] = ["SingletonLock", "SingletonSocket", "SingletonCookie"];

/// `SingletonLock` is a link to `<host>-<pid>`.
pub fn parse_singleton_target(target: &str) -> Option<u32> {
    let (host, pid) = target.rsplit_once('-')?;
    (!host.is_empty()).then_some(())?;
    pid.parse::<u32>().ok().filter(|p| *p > 1)
}

/// Whether a process command line is a Chrome started with exactly this profile directory (`--user-data-dir=<dir>`). The
/// directory must be followed by a space, a quote or the end, so `…/personal` does not match `…/personal2`.
pub fn command_uses_profile(cmdline: &str, user_data: &Path) -> bool {
    let needle = format!("--user-data-dir={}", user_data.display());
    cmdline.match_indices(&needle).any(|(i, _)| matches!(cmdline[i + needle.len()..].chars().next(), None | Some(' ') | Some('"') | Some('\'')))
}

/// A browser from an earlier run of Mini that was never stopped (Mini was force-quit or crashed; on macOS nothing ends a child
/// when its parent dies) still holds the profile, and a second Chrome on the same profile hands over to it and exits. Find it
/// by the profile's lock, check the process really is a Chrome on this exact profile, and stop it. Returns its pid. Clears the
/// lock files left by a process that is gone. Never touches a process it cannot tie to this profile.
#[cfg(unix)]
pub fn reap_orphan(user_data: &Path) -> Option<u32> {
    let mut found = None;
    if let Ok(target) = std::fs::read_link(user_data.join("SingletonLock")) {
        if let Some(pid) = parse_singleton_target(&target.to_string_lossy()) {
            let alive = unsafe { libc::kill(pid as i32, 0) } == 0;
            if alive {
                let cmd = std::process::Command::new("/bin/ps").args(["-p", &pid.to_string(), "-o", "command="]).output().ok().map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default();
                if command_uses_profile(&cmd, user_data) {
                    unsafe { libc::kill(pid as i32, libc::SIGTERM) };
                    for _ in 0..20 {
                        std::thread::sleep(Duration::from_millis(100));
                        if unsafe { libc::kill(pid as i32, 0) } != 0 {
                            break;
                        }
                    }
                    if unsafe { libc::kill(pid as i32, 0) } == 0 {
                        unsafe { libc::kill(pid as i32, libc::SIGKILL) };
                        std::thread::sleep(Duration::from_millis(200));
                    }
                    found = Some(pid);
                } else {
                    // The pid now belongs to something else: the lock is stale.
                }
            }
        }
    }
    clear_singleton(user_data);
    found
}

#[cfg(not(unix))]
pub fn reap_orphan(user_data: &Path) -> Option<u32> {
    clear_singleton(user_data);
    None
}

/// Remove the lock files (links, so `remove_file` never follows them) and a stale `DevToolsActivePort`.
pub fn clear_singleton(user_data: &Path) {
    for f in SINGLETON_FILES {
        let _ = std::fs::remove_file(user_data.join(f));
    }
    let _ = std::fs::remove_file(user_data.join("DevToolsActivePort"));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn macho_arm64() -> Vec<u8> {
        let mut v = MH_MAGIC_64.to_vec();
        v.extend(CPU_ARM64.to_le_bytes());
        v.extend([0u8; 64]);
        v
    }
    fn universal(archs: &[u32]) -> Vec<u8> {
        let mut v = FAT_MAGIC.to_vec();
        v.extend((archs.len() as u32).to_be_bytes());
        for a in archs {
            v.extend(a.to_be_bytes());
            v.extend([0u8; 16]);
        }
        v
    }

    #[test]
    fn reads_what_a_program_is_from_its_first_bytes() {
        assert_eq!(exe_kind(&macho_arm64()), ExeKind::MachO(vec![Arch::Arm64]));
        assert_eq!(exe_kind(&universal(&[CPU_X86_64, CPU_ARM64])), ExeKind::MachO(vec![Arch::X86_64, Arch::Arm64]));
        assert_eq!(exe_kind(b"\x7fELF\x02\x01"), ExeKind::Elf);
        assert_eq!(exe_kind(b"MZ\x90\x00"), ExeKind::Pe);
        assert_eq!(exe_kind(b"#!/bin/sh\nexec chrome\n"), ExeKind::Script);
        assert_eq!(exe_kind(b"ab"), ExeKind::Unknown);
        // A Java class file starts with the universal magic but has a huge "count".
        assert_eq!(exe_kind(&[0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 0x34, 0, 0, 0, 0]), ExeKind::Unknown);
    }

    #[test]
    fn a_mac_refuses_a_program_for_another_processor_or_another_system() {
        let arm = ExeKind::MachO(vec![Arch::Arm64]);
        let intel = ExeKind::MachO(vec![Arch::X86_64]);
        assert!(runs_here(&arm, Os::Mac, Arch::Arm64, false).is_ok());
        assert!(runs_here(&ExeKind::MachO(vec![Arch::X86_64, Arch::Arm64]), Os::Mac, Arch::Arm64, false).is_ok(), "a universal program has both");
        assert!(runs_here(&intel, Os::Mac, Arch::X86_64, false).is_ok());
        let (reason, msg) = runs_here(&intel, Os::Mac, Arch::Arm64, false).unwrap_err();
        assert_eq!(reason, "arch");
        assert!(msg.contains("Rosetta") && msg.contains("Built-in"), "{msg}");
        assert!(runs_here(&intel, Os::Mac, Arch::Arm64, true).is_ok(), "with Rosetta an Intel program runs");
        assert!(runs_here(&arm, Os::Mac, Arch::X86_64, true).is_err(), "an Apple silicon program never runs on an Intel Mac");
        assert_eq!(runs_here(&ExeKind::Elf, Os::Mac, Arch::Arm64, false).unwrap_err().0, "arch", "the Linux download on a Mac");
        assert!(runs_here(&ExeKind::Pe, Os::Mac, Arch::Arm64, false).is_err());
        // Development shims are scripts; other systems are not judged here.
        assert!(runs_here(&ExeKind::Script, Os::Mac, Arch::Arm64, false).is_ok());
        assert!(runs_here(&ExeKind::Elf, Os::Linux, Arch::X86_64, false).is_ok());
        assert!(runs_here(&ExeKind::Elf, Os::Windows, Arch::X86_64, false).is_ok());
    }

    #[test]
    fn quarantine_commands_name_only_that_attribute_and_keep_a_path_with_spaces_whole() {
        let p = Path::new("/Users/v/Library/Application Support/Mini/engines/dev.mini.engine.chromium/157/chrome-mac-arm64/Google Chrome for Testing.app");
        let probe = quarantine_probe_args(p);
        assert_eq!(probe.len(), 3);
        assert_eq!((probe[0].to_str(), probe[1].to_str()), (Some("-p"), Some("com.apple.quarantine")));
        assert_eq!(probe[2], p.as_os_str());
        let clear = quarantine_clear_args(p);
        assert_eq!((clear[0].to_str(), clear[1].to_str()), (Some("-dr"), Some("com.apple.quarantine")));
        assert_eq!(clear[2], p.as_os_str(), "one argument: no shell, no quoting");
    }

    #[test]
    fn a_program_that_cannot_be_launched_is_explained() {
        let nf = spawn_error(&std::io::Error::from(std::io::ErrorKind::NotFound), Os::Mac);
        assert!(nf.message.contains("missing") && nf.message.contains("Download it again"), "{}", nf.message);
        let pd = spawn_error(&std::io::Error::from(std::io::ErrorKind::PermissionDenied), Os::Mac);
        assert!(pd.message.contains("macOS did not let Mini run the engine"), "{}", pd.message);
        assert_eq!(pd.detail.as_ref().unwrap()["reason"], "permission");
        let arch = spawn_error(&std::io::Error::from_raw_os_error(86), Os::Mac);
        assert_eq!(arch.detail.as_ref().unwrap()["reason"], "arch");
        let other = spawn_error(&std::io::Error::other("boom"), Os::Linux);
        assert!(other.message.contains("boom") && other.message.contains("Built-in"));
    }

    #[test]
    fn an_engine_that_ended_while_starting_says_why() {
        let killed = exit_issue(None, Some(9), "", Os::Mac);
        assert_eq!(killed.reason, "blocked_by_os");
        assert!(killed.message.contains("macOS stopped the engine") && killed.message.contains("Download the engine again"), "{}", killed.message);
        // The same signal elsewhere is not blamed on macOS.
        assert_eq!(exit_issue(None, Some(9), "", Os::Linux).reason, "crashed");
        assert_eq!(exit_issue(None, Some(11), "", Os::Mac).reason, "crashed");
        let lock = exit_issue(Some(0), None, "[1:1:ERROR] Opening in existing browser session.\n", Os::Mac);
        assert_eq!(lock.reason, "profile_in_use");
        assert!(lock.message.contains("Activity Monitor"));
        for (os, tool) in [(Os::Windows, "in Task Manager ("), (Os::Linux, "in your system monitor (")] {
            assert!(exit_issue(Some(0), None, "[1:1:ERROR] Opening in existing browser session.\n", os).message.contains(tool));
        }
        let bad = exit_issue(Some(1), None, "dyld: Bad CPU type in executable\n", Os::Mac);
        assert_eq!(bad.reason, "arch");
        let plain = exit_issue(Some(3), None, "line one\nFATAL: no display\n\n", Os::Linux);
        assert_eq!(plain.reason, "exited");
        assert!(plain.message.contains("exit code 3") && plain.message.contains("(FATAL: no display)"), "{}", plain.message);
        let err = start_error(&plain, Some(3), None, "line one", Os::Linux);
        assert_eq!(err.code, ErrorCode::UpstreamError);
        let d = err.detail.unwrap();
        assert_eq!((d["reason"].as_str(), d["cause"].as_str(), d["exit"].as_i64()), (Some("engine_start"), Some("exited"), Some(3)));
    }

    #[test]
    fn a_mac_gets_longer_to_start_and_is_told_why() {
        assert_eq!(start_timeout(Os::Mac), Duration::from_secs(60));
        assert_eq!(start_timeout(Os::Linux), Duration::from_secs(30));
        assert!(timeout_issue(Os::Mac).message.contains("60 seconds") && timeout_issue(Os::Mac).message.contains("macOS checks"));
        assert!(!timeout_issue(Os::Linux).message.contains("macOS"));
    }

    #[test]
    fn the_devtools_port_file_is_read_without_trusting_it() {
        assert_eq!(parse_active_port("9222\n/devtools/browser/ab12-CD_3\n").as_deref(), Some("ws://127.0.0.1:9222/devtools/browser/ab12-CD_3"));
        for bad in ["", "9222", "0\n/devtools/browser/x", "x\n/devtools/browser/x", "9222\n/other/x", "9222\n/devtools/browser/a b", "99999\n/devtools/browser/x", "9222\n/devtools/browser/../../x?y"] {
            assert_eq!(parse_active_port(bad), None, "{bad:?}");
        }
        let d = tempfile::tempdir().unwrap();
        assert_eq!(read_active_port(d.path()), None);
        std::fs::write(d.path().join("DevToolsActivePort"), "4001\n/devtools/browser/abc\n").unwrap();
        assert_eq!(read_active_port(d.path()).as_deref(), Some("ws://127.0.0.1:4001/devtools/browser/abc"));
        clear_singleton(d.path());
        assert_eq!(read_active_port(d.path()), None, "a stale file from an earlier run is removed before launch");
    }

    #[test]
    fn a_profile_lock_is_tied_to_a_process_only_by_the_exact_profile_path() {
        assert_eq!(parse_singleton_target("Vinnys-MacBook-Pro.local-4242"), Some(4242));
        assert_eq!(parse_singleton_target("host-name-77"), Some(77));
        for bad in ["", "4242", "-4242", "host-", "host-abc", "host-1"] {
            assert_eq!(parse_singleton_target(bad), None, "{bad:?}");
        }
        let dir = Path::new("/Users/v/Library/Application Support/Mini/engines/p/profiles/personal");
        let cmd = "/Users/v/Library/Application Support/Mini/engines/p/157/Google Chrome for Testing --headless=new --user-data-dir=/Users/v/Library/Application Support/Mini/engines/p/profiles/personal --no-first-run about:blank";
        // A path with a space is followed by a space in a plain `ps` line: it still has to match whole.
        assert!(command_uses_profile(cmd, dir));
        assert!(command_uses_profile("chrome --user-data-dir=/a/b", Path::new("/a/b")));
        assert!(!command_uses_profile("chrome --user-data-dir=/a/b2 x", Path::new("/a/b")), "a longer name is another profile");
        assert!(!command_uses_profile("chrome --user-data-dir=/a/b/c", Path::new("/a/b")));
        assert!(!command_uses_profile("vim /a/b", Path::new("/a/b")), "a process that merely mentions the path");
    }

    #[cfg(unix)]
    #[test]
    fn a_lock_left_by_a_dead_process_is_cleared_and_nothing_is_killed() {
        let d = tempfile::tempdir().unwrap();
        // A pid that is almost certainly not running.
        std::os::unix::fs::symlink("somehost-2147483000", d.path().join("SingletonLock")).unwrap();
        std::os::unix::fs::symlink("/tmp/nowhere", d.path().join("SingletonSocket")).unwrap();
        std::fs::write(d.path().join("DevToolsActivePort"), "1\n/devtools/browser/x\n").unwrap();
        assert_eq!(reap_orphan(d.path()), None);
        for f in SINGLETON_FILES {
            assert!(std::fs::symlink_metadata(d.path().join(f)).is_err(), "{f} removed");
        }
        assert!(!d.path().join("DevToolsActivePort").exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_process_that_is_not_a_chrome_on_this_profile_is_never_stopped() {
        let d = tempfile::tempdir().unwrap();
        // This test process is alive, and its command line does not carry the profile: it must survive.
        std::os::unix::fs::symlink(format!("host-{}", std::process::id()), d.path().join("SingletonLock")).unwrap();
        assert_eq!(reap_orphan(d.path()), None);
        assert!(unsafe { libc::kill(std::process::id() as i32, 0) } == 0);
    }

    #[test]
    fn preflight_passes_programs_on_this_system_and_remembers_it() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("engine");
        std::fs::write(&p, b"#!/bin/sh\nexit 0\n").unwrap();
        assert!(preflight(&p).is_ok());
        assert!(preflight(&p).is_ok());
    }
}
