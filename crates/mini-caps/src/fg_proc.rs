//! What is running in a terminal's foreground: the program a person would say they are "in" (vim, claude, ssh).
//!
//! The pty master names the foreground process group's leader; this module reads that process's argv and folder from
//! the OS (`/proc` on Linux, `sysctl`/`proc_pidinfo` on macOS) and reduces it to a short program name. Only the name and
//! folder leave the host: argv can carry tokens and passwords, so it is used here and never sent to a view.
use std::path::Path;

/// The foreground program of a terminal while it is not the shell itself.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Foreground {
    pub pid: u32,
    /// Short program name, e.g. `vim` or `claude`.
    pub name: String,
    pub cwd: Option<String>,
}

/// Programs that only host a script: the script is what the person ran.
const INTERPRETERS: &[&str] = &["node", "nodejs", "bun", "deno", "python", "python3", "ruby", "perl", "php"];
/// Script names too generic to be a title; the folder that holds them is.
const GENERIC_SCRIPTS: &[&str] = &["cli", "index", "main", "bin", "run", "__main__"];

fn base(p: &str) -> &str {
    p.trim_end_matches('/').rsplit('/').next().unwrap_or(p)
}

/// The program name for a process with this argv and executable path.
pub fn program_name(argv: &[String], exe: &str) -> String {
    let argv0 = argv.first().map(String::as_str).unwrap_or("");
    // A login shell shows as `-zsh`.
    let mut name = base(argv0).trim_start_matches('-');
    if name.is_empty() {
        name = base(exe);
    }
    let is_version = !name.is_empty() && name.chars().all(|c| c.is_ascii_digit() || c == '.');
    if is_version && (argv0.contains("claude") || exe.contains("claude")) {
        // The Claude Code binary is installed under its version number.
        return "claude".into();
    }
    let interpreter = INTERPRETERS.contains(&name) || name.starts_with("python3.");
    if interpreter {
        if let Some(script) = argv.iter().skip(1).find(|a| !a.starts_with('-')) {
            if script.contains("/claude-code/") {
                return "claude".into();
            }
            let stem = Path::new(base(script)).file_stem().and_then(|s| s.to_str()).unwrap_or("");
            if GENERIC_SCRIPTS.contains(&stem) {
                let parent = script.trim_end_matches('/').rsplit('/').nth(1).unwrap_or("");
                if !parent.is_empty() && !parent.starts_with('.') {
                    return parent.to_string();
                }
            } else if !stem.is_empty() {
                return stem.to_string();
            }
        }
    }
    if name.is_empty() { "program".into() } else { name.to_string() }
}

/// The foreground program for the process group led by `leader`, or `None` when it is the shell (`shell_pid`) or
/// cannot be read (it exited, belongs to another user, or this platform has no way to ask).
pub fn describe(leader: i32, shell_pid: Option<u32>) -> Option<Foreground> {
    let pid = u32::try_from(leader).ok().filter(|p| *p > 0)?;
    if Some(pid) == shell_pid {
        return None;
    }
    let (argv, exe, cwd) = os::read(pid)?;
    Some(Foreground { pid, name: program_name(&argv, &exe), cwd })
}

#[cfg(target_os = "linux")]
mod os {
    pub fn read(pid: u32) -> Option<(Vec<String>, String, Option<String>)> {
        let raw = std::fs::read(format!("/proc/{pid}/cmdline")).ok()?;
        let argv: Vec<String> = raw
            .split(|b| *b == 0)
            .filter(|s| !s.is_empty())
            .map(|s| String::from_utf8_lossy(s).into_owned())
            .collect();
        let exe = std::fs::read_link(format!("/proc/{pid}/exe")).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
        if argv.is_empty() && exe.is_empty() {
            return None;
        }
        let cwd = std::fs::read_link(format!("/proc/{pid}/cwd")).ok().map(|p| p.to_string_lossy().into_owned());
        Some((argv, exe, cwd))
    }
}

#[cfg(target_os = "macos")]
mod os {
    use std::ffi::CStr;

    /// `KERN_PROCARGS2` lays out `argc` (an int), the executable path, NUL padding, then `argc` NUL-ended strings.
    pub(super) fn parse_procargs(buf: &[u8]) -> Option<(Vec<String>, String)> {
        let argc = i32::from_ne_bytes(buf.get(..4)?.try_into().ok()?);
        let rest = &buf[4..];
        let end = rest.iter().position(|b| *b == 0)?;
        let exe = String::from_utf8_lossy(&rest[..end]).into_owned();
        let mut at = end;
        while rest.get(at) == Some(&0) {
            at += 1;
        }
        let argv = rest[at..]
            .split(|b| *b == 0)
            .take(usize::try_from(argc).unwrap_or(0))
            .map(|s| String::from_utf8_lossy(s).into_owned())
            .collect();
        Some((argv, exe))
    }

    fn procargs(pid: u32) -> Option<Vec<u8>> {
        let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid as libc::c_int];
        let mut size: libc::size_t = 0;
        // SAFETY: a null buffer asks sysctl only for the size; `mib` and `size` outlive the call.
        let ok = unsafe { libc::sysctl(mib.as_mut_ptr(), 3, std::ptr::null_mut(), &mut size, std::ptr::null_mut(), 0) };
        if ok != 0 || size == 0 {
            return None;
        }
        let mut buf = vec![0u8; size];
        // SAFETY: `buf` holds `size` writable bytes and sysctl writes at most that many.
        let ok = unsafe { libc::sysctl(mib.as_mut_ptr(), 3, buf.as_mut_ptr().cast(), &mut size, std::ptr::null_mut(), 0) };
        if ok != 0 {
            return None;
        }
        buf.truncate(size);
        Some(buf)
    }

    fn cwd(pid: u32) -> Option<String> {
        // SAFETY: an all-zero `proc_vnodepathinfo` is a valid (empty) value for this plain C struct.
        let mut info: libc::proc_vnodepathinfo = unsafe { std::mem::zeroed() };
        let want = std::mem::size_of::<libc::proc_vnodepathinfo>() as libc::c_int;
        // SAFETY: `info` is `want` writable bytes.
        let got = unsafe {
            libc::proc_pidinfo(pid as libc::c_int, libc::PROC_PIDVNODEPATHINFO, 0, (&mut info as *mut libc::proc_vnodepathinfo).cast(), want)
        };
        if got != want {
            return None;
        }
        // SAFETY: the kernel NUL-terminates the path inside the fixed array.
        let path = unsafe { CStr::from_ptr(info.pvi_cdir.vip_path.as_ptr().cast()) };
        let path = path.to_string_lossy().into_owned();
        (!path.is_empty()).then_some(path)
    }

    pub fn read(pid: u32) -> Option<(Vec<String>, String, Option<String>)> {
        let (argv, exe) = parse_procargs(&procargs(pid)?)?;
        Some((argv, exe, cwd(pid)))
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
mod os {
    pub fn read(_pid: u32) -> Option<(Vec<String>, String, Option<String>)> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn names_a_plain_program_and_strips_the_login_dash() {
        assert_eq!(program_name(&v(&["vim", "notes.md"]), "/usr/bin/vim"), "vim");
        assert_eq!(program_name(&v(&["-zsh"]), "/bin/zsh"), "zsh");
        assert_eq!(program_name(&[], "/usr/bin/top"), "top");
    }

    #[test]
    fn names_the_script_an_interpreter_runs() {
        assert_eq!(program_name(&v(&["node", "--inspect", "/w/server.js"]), "/usr/bin/node"), "server");
        assert_eq!(program_name(&v(&["python3.12", "/w/tool/__main__.py"]), "/usr/bin/python3.12"), "tool");
        assert_eq!(program_name(&v(&["node", "/w/node_modules/.bin/vite"]), "/usr/bin/node"), "vite");
        assert_eq!(program_name(&v(&["node"]), "/usr/bin/node"), "node");
    }

    #[test]
    fn recognises_claude_code_however_it_is_installed() {
        assert_eq!(program_name(&v(&["node", "/n/@anthropic-ai/claude-code/cli.js"]), "/usr/bin/node"), "claude");
        assert_eq!(program_name(&v(&["2.1.339"]), "/Users/me/.local/share/claude/versions/2.1.339"), "claude");
        assert_eq!(program_name(&v(&["2.1.339"]), "/opt/other/2.1.339"), "2.1.339");
    }

    #[test]
    fn the_shell_itself_is_not_a_foreground_program() {
        assert_eq!(describe(4242, Some(4242)), None);
        assert_eq!(describe(-1, None), None);
        assert_eq!(describe(0, None), None);
    }

    #[test]
    fn reads_this_very_process() {
        let me = std::process::id();
        let fg = describe(me as i32, None).expect("own process is readable");
        assert_eq!(fg.pid, me);
        assert!(!fg.name.is_empty());
        let cwd = std::env::current_dir().unwrap();
        assert_eq!(fg.cwd.as_deref().map(|c| std::fs::canonicalize(c).unwrap()), Some(std::fs::canonicalize(cwd).unwrap()));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn parses_the_procargs_layout() {
        let mut buf = 2i32.to_ne_bytes().to_vec();
        buf.extend_from_slice(b"/usr/bin/vim\0\0\0vim\0a.txt\0HOME=/x\0");
        let (argv, exe) = os::parse_procargs(&buf).unwrap();
        assert_eq!(exe, "/usr/bin/vim");
        assert_eq!(argv, v(&["vim", "a.txt"]));
    }
}
