//! Small helpers shared by the capability providers.
use mini_contract::{CapCall, CapOutput, MiniError, MiniResult};
use serde_json::Value;
use std::ffi::OsString;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// Environment variables passed through to children; everything else (tokens, keys) stays in the host.
/// Windows programs also need SystemRoot (Winsock), PATHEXT, a temp folder and a profile folder to start.
#[cfg(not(windows))]
pub const PASS_ENV: &[&str] = &[
    "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "SHELL", "TERM",
];
#[cfg(windows)]
pub const PASS_ENV: &[&str] = &[
    "PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "SHELL", "TERM", "SYSTEMROOT", "SystemRoot",
    "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "HOMEDRIVE",
    "HOMEPATH",
];

/// The folder a program is started in. `canonicalize` gives Windows paths their `\\?\` form, which Mini's own checks need and
/// programs do not take: Command Prompt says "UNC paths are not supported" and starts in C:\Windows instead.
pub(crate) fn start_folder(dir: PathBuf) -> PathBuf {
    if cfg!(windows) {
        if let Some(plain) = dir.to_str().and_then(plain_windows_path) {
            return PathBuf::from(plain);
        }
    }
    dir
}

/// `\\?\C:\code` as `C:\code` and `\\?\UNC\nas\work` as `\\nas\work`. `None` for any other path, and for one too long to be
/// written the short way (Windows takes at most 259 characters there).
fn plain_windows_path(path: &str) -> Option<String> {
    let rest = path.strip_prefix(r"\\?\")?;
    let plain = match rest.strip_prefix(r"UNC\") {
        Some(share) => format!(r"\\{share}"),
        None if rest.as_bytes().get(1) == Some(&b':') => rest.to_string(),
        None => return None,
    };
    (plain.chars().count() < 248).then_some(plain)
}

/// The file names a bare program name may stand for on Windows, in the order Windows tries them: `ssh` is `ssh.COM`, `ssh.EXE`…
pub(crate) fn program_file_names(name: &str, pathext: Option<&str>) -> Vec<String> {
    let has_ext = Path::new(name).extension().is_some();
    let exts = pathext.filter(|e| !e.trim().is_empty()).unwrap_or(".COM;.EXE;.BAT;.CMD");
    let with_ext = exts.split(';').map(str::trim).filter(|e| e.starts_with('.')).map(|e| format!("{name}{e}"));
    // A file called just `ssh` is not a program there, so the name as typed counts only when it says what it is.
    has_ext.then(|| name.to_string()).into_iter().chain(with_ext).collect()
}

pub(crate) fn arg_str<'a>(args: &'a Value, key: &str) -> MiniResult<&'a str> {
    args.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| MiniError::invalid(format!("`{key}` is required and must be a string")))
}

pub(crate) fn opt_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(Value::as_str)
}

pub(crate) fn opt_bool(args: &Value, key: &str) -> Option<bool> {
    args.get(key).and_then(Value::as_bool)
}

pub(crate) fn opt_u64(args: &Value, key: &str) -> MiniResult<Option<u64>> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v
            .as_u64()
            .map(Some)
            .ok_or_else(|| MiniError::invalid(format!("`{key}` must be a non-negative integer"))),
    }
}

pub(crate) fn unknown_op(cap: &str, op: &str) -> MiniError {
    MiniError::invalid(format!("{cap} has no operation `{op}`"))
}

pub(crate) fn json(v: Value) -> MiniResult<CapOutput> {
    Ok(CapOutput::Json(v))
}

/// The app the call is made for (events and namespaces). Falls back to the acting app, then `mini`.
pub(crate) fn app_id_of(call: &CapCall) -> String {
    if let Some(a) = &call.app_id {
        return a.clone();
    }
    match &call.actor {
        mini_contract::Actor::App { app_id } | mini_contract::Actor::Agent { app_id, .. } => {
            app_id.clone()
        }
        _ => "mini".to_string(),
    }
}

#[allow(clippy::manual_async_fn)]
/// Run blocking work off the async threads and flatten the join error.
pub(crate) fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> MiniResult<T> + Send + 'static,
) -> impl Future<Output = MiniResult<T>> + Send + 'static {
    async move {
        tokio::task::spawn_blocking(f)
            .await
            .map_err(|e| MiniError::internal(format!("background task failed: {e}")))?
    }
}

/// Lock a mutex, ignoring poisoning (a panicking thread must not wedge the host).
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The person's home folder. Windows sets USERPROFILE, not HOME, so both are read before asking the system.
pub(crate) fn home_dir() -> Option<PathBuf> {
    home_from(std::env::var_os("HOME"), std::env::var_os("USERPROFILE"))
        .or_else(|| std::env::home_dir().filter(|p| p.is_absolute()))
}

/// The first of `home` (HOME) and `profile` (USERPROFILE) that is an absolute path. Kept apart from the
/// environment so tests need not change process-wide variables that parallel tests read.
pub(crate) fn home_from(home: Option<OsString>, profile: Option<OsString>) -> Option<PathBuf> {
    [home, profile]
        .into_iter()
        .flatten()
        .map(PathBuf::from)
        .find(|p| p.is_absolute())
}

/// Where a child starts when there is no workspace folder: the home folder, else the top of the file system.
/// On Windows a bare `\` names the top of whichever drive is current, so the system drive is named instead.
pub(crate) fn home_or_root() -> PathBuf {
    home_dir().unwrap_or_else(|| {
        #[cfg(windows)]
        {
            let drive = std::env::var("SystemDrive")
                .ok()
                .filter(|d| d.len() == 2 && d.ends_with(':'))
                .unwrap_or_else(|| "C:".to_string());
            PathBuf::from(format!("{drive}\\"))
        }
        #[cfg(not(windows))]
        PathBuf::from("/")
    })
}

/// What a person can do about the refusals they meet on Windows and nowhere else; the system's own sentence ends in
/// "(os error 32)" and names no step.
fn windows_io_words(code: i32) -> Option<&'static str> {
    Some(match code {
        32 | 33 => "another program has this file open. Close it there, then try again.",
        123 => r#"Windows does not allow this name. Leave out < > : " / \ | ? and *."#,
        206 => "the path is too long for Windows. Use a shorter name or a folder nearer the drive.",
        _ => return None,
    })
}

/// Map an I/O error to a typed error in plain words.
pub(crate) fn io_err(e: std::io::Error, what: &str) -> MiniError {
    use std::io::ErrorKind::*;
    if let Some(words) = e.raw_os_error().filter(|_| cfg!(windows)).and_then(windows_io_words) {
        return MiniError::invalid(format!("{what}: {words}"));
    }
    match e.kind() {
        NotFound => MiniError::not_found(format!("{what}: not found")),
        PermissionDenied => {
            MiniError::forbidden(format!("{what}: permission denied by the operating system"))
        }
        AlreadyExists => MiniError::new(
            mini_contract::ErrorCode::Conflict,
            format!("{what}: already exists"),
        ),
        _ => MiniError::internal(format!("{what}: {e}")),
    }
}

pub(crate) fn ms(t: std::io::Result<std::time::SystemTime>) -> Option<i64> {
    t.ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
}

#[cfg(test)]
mod tests {
    use super::home_from;
    use std::ffi::OsString;
    use std::path::PathBuf;

    #[cfg(not(windows))]
    const ABS: &str = "/home/ada";
    #[cfg(windows)]
    const ABS: &str = r"C:\Users\ada";

    #[test]
    fn home_comes_from_profile_when_home_is_unset() {
        // Windows sets USERPROFILE and leaves HOME unset.
        assert_eq!(home_from(None, Some(OsString::from(ABS))), Some(PathBuf::from(ABS)));
    }

    #[test]
    fn home_prefers_home_and_skips_relative_values() {
        let other = format!("{ABS}-other");
        assert_eq!(home_from(Some(ABS.into()), Some(other.clone().into())), Some(PathBuf::from(ABS)));
        assert_eq!(home_from(Some("relative".into()), Some(other.clone().into())), Some(PathBuf::from(&other)));
        assert_eq!(home_from(Some("".into()), None), None);
        assert_eq!(home_from(None, None), None);
    }
}

#[cfg(test)]
mod windows_path_tests {
    use super::*;

    #[test]
    fn a_program_starts_in_the_plain_form_of_a_folder() {
        assert_eq!(plain_windows_path(r"\\?\C:\Users\Pat\mini").as_deref(), Some(r"C:\Users\Pat\mini"));
        assert_eq!(plain_windows_path(r"\\?\UNC\nas\work").as_deref(), Some(r"\\nas\work"));
        for other in [r"C:\Users\Pat", r"\\nas\work", r"\\?\Volume{1}\x", "/home/pat"] {
            assert_eq!(plain_windows_path(other), None, "{other}");
        }
        assert_eq!(plain_windows_path(&format!(r"\\?\C:\{}", "a".repeat(300))), None);
        #[cfg(not(windows))]
        assert_eq!(start_folder(PathBuf::from("/home/pat")), PathBuf::from("/home/pat"));
    }

    #[test]
    fn a_file_in_use_and_a_refused_name_say_what_to_do() {
        assert!(windows_io_words(32).unwrap().contains("Close it there"));
        assert!(windows_io_words(123).unwrap().contains("does not allow this name"));
        assert_eq!(windows_io_words(2), None);
        #[cfg(not(windows))]
        assert!(!io_err(std::io::Error::from_raw_os_error(32), "write").message.contains("another program"));
    }

    #[test]
    fn a_bare_name_stands_for_the_programs_windows_would_run() {
        assert_eq!(program_file_names("ssh", Some(".COM;.EXE")), ["ssh.COM", "ssh.EXE"]);
        assert_eq!(program_file_names("pwsh.exe", Some(".EXE")), ["pwsh.exe", "pwsh.exe.EXE"]);
        assert_eq!(program_file_names("node", None)[1], "node.EXE");
    }
}

/// A loopback port that is free now.
pub(crate) fn free_port() -> MiniResult<u16> {
    let l = std::net::TcpListener::bind(("127.0.0.1", 0)).map_err(|e| MiniError::internal(format!("no free port: {e}")))?;
    Ok(l.local_addr().map_err(|e| MiniError::internal(e.to_string()))?.port())
}
