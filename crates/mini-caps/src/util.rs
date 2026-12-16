//! Small helpers shared by the capability providers.
use mini_contract::{CapCall, CapOutput, MiniError, MiniResult};
use serde_json::Value;
use std::ffi::OsString;
use std::future::Future;
use std::path::PathBuf;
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

/// Map an I/O error to a typed error in plain words.
pub(crate) fn io_err(e: std::io::Error, what: &str) -> MiniError {
    use std::io::ErrorKind::*;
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
