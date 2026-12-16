//! Discovery and safe launching of installed OS applications for the Global Palette.

use mini_contract::{MiniError, MiniResult};
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemApp {
    pub name: String,
    pub path: String,
    pub category: String,
}

fn app_dirs() -> Vec<(PathBuf, &'static str)> {
    let mut dirs = Vec::new();
    #[cfg(target_os = "macos")]
    {
        dirs.push((PathBuf::from("/Applications"), "Applications"));
        dirs.push((PathBuf::from("/System/Applications"), "System"));
        dirs.push((PathBuf::from("/System/Applications/Utilities"), "Utilities"));
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            dirs.push((home.join("Applications"), "User Applications"));
        }
    }
    #[cfg(target_os = "linux")]
    {
        dirs.push((PathBuf::from("/usr/share/applications"), "Applications"));
        if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
            dirs.push((home.join(".local/share/applications"), "User Applications"));
        }
    }
    #[cfg(windows)]
    {
        let start_menu = |var: &str| std::env::var_os(var).map(|b| PathBuf::from(b).join(r"Microsoft\Windows\Start Menu\Programs"));
        if let Some(dir) = start_menu("ProgramData") {
            dirs.push((dir, "Applications"));
        }
        if let Some(dir) = start_menu("APPDATA") {
            dirs.push((dir, "User Applications"));
        }
    }
    dirs
}

/// Files directly inside `dir`. On Windows the Start menu groups shortcuts in folders, so those are read one level deep.
fn candidate_paths(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else { return Vec::new() };
    let mut paths = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        #[cfg(windows)]
        if path.is_dir() {
            if let Ok(inner) = std::fs::read_dir(&path) {
                paths.extend(inner.flatten().map(|e| e.path()));
            }
            continue;
        }
        paths.push(path);
    }
    paths
}

/// Scan standard OS application directories (non-recursive per directory) for installed apps.
pub fn scan_installed_apps() -> Vec<SystemApp> {
    scan_dirs(&app_dirs())
}

pub fn scan_dirs(dirs: &[(PathBuf, &str)]) -> Vec<SystemApp> {
    let mut by_name: BTreeMap<String, SystemApp> = BTreeMap::new();
    for (dir, category) in dirs {
        for path in candidate_paths(dir) {
            #[cfg(target_os = "macos")]
            let matched = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("app"));
            #[cfg(target_os = "linux")]
            let matched = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("desktop"));
            #[cfg(windows)]
            let matched = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("lnk"));
            #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
            let matched = false;
            if !matched {
                continue;
            }
            let Some(stem) = app_name(&path) else {
                continue;
            };
            let key = stem.to_ascii_lowercase();
            by_name.entry(key).or_insert_with(|| SystemApp {
                name: stem.to_string(),
                path: path.to_string_lossy().to_string(),
                category: (*category).to_string(),
            });
        }
    }
    by_name.into_values().collect()
}

/// The name a person knows an app by: its file name without the extension (`Calculator` for `Calculator.app`).
pub fn app_name(path: &Path) -> Option<&str> {
    path.file_stem().and_then(|s| s.to_str()).map(str::trim).filter(|s| !s.is_empty())
}

/// Validate a system app path before launching: must be an existing absolute `.app` (macOS), `.desktop` (Linux)
/// or `.lnk` (Windows) under one of the allowed application roots with no parent traversal or control characters.
pub fn validate_app_path(raw: &str) -> MiniResult<PathBuf> {
    validate_app_path_in(raw, &app_dirs().into_iter().map(|(d, _)| d).collect::<Vec<_>>())
}

pub fn validate_app_path_in(raw: &str, roots: &[PathBuf]) -> MiniResult<PathBuf> {
    if raw.is_empty() || raw.len() > 1024 || raw.chars().any(|c| c.is_control()) {
        return Err(MiniError::invalid("Invalid application path."));
    }
    let path = Path::new(raw);
    if !path.is_absolute() || path.components().any(|c| matches!(c, std::path::Component::ParentDir)) {
        return Err(MiniError::invalid("Invalid application path."));
    }
    let canon = std::fs::canonicalize(path).map_err(|_| MiniError::not_found("Application not found."))?;
    let in_root = roots.iter().any(|r| std::fs::canonicalize(r).is_ok_and(|cr| canon.starts_with(&cr)));
    if !in_root {
        return Err(MiniError::forbidden("That path is outside the standard application folders."));
    }
    #[cfg(target_os = "macos")]
    let valid_ext = canon.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("app"));
    #[cfg(target_os = "linux")]
    let valid_ext = canon.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("desktop"));
    #[cfg(windows)]
    let valid_ext = canon.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("lnk"));
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    let valid_ext = false;
    if !valid_ext {
        return Err(MiniError::invalid("Not an application bundle."));
    }
    Ok(canon)
}

/// Launch a validated OS application without invoking a shell. An error means nothing was started. The launcher
/// (`open -a`, `gtk-launch`) can still fail after it starts, so `on_failed` is called, from another thread, when it
/// exits with an error and no other launcher manages either.
pub fn launch_app(raw: &str, on_failed: impl FnOnce() + Send + 'static) -> MiniResult<()> {
    let path = validate_app_path(raw)?;
    #[cfg(target_os = "macos")]
    {
        run_launchers(vec![("open", vec!["-a".to_string(), path.to_string_lossy().to_string()])], on_failed)
    }
    #[cfg(target_os = "linux")]
    {
        run_launchers(linux_launchers(&path), on_failed)
    }
    #[cfg(windows)]
    {
        // `open_path` answers once Windows has taken the shortcut, so there is no later exit to watch.
        drop(on_failed);
        crate::win::open_path(&path).map_err(|e| MiniError::internal(format!("Could not launch app: {e}")))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        let _ = (path, on_failed);
        Err(MiniError::internal("OS app launching is not implemented on this platform."))
    }
}

/// Start the first launcher that spawns, then wait for it off the main thread. One that exits with an error hands over
/// to the next (a Linux desktop id that `gtk-launch` does not know may still open with `gio`); `on_failed` runs once
/// none is left.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn run_launchers(launchers: Vec<(&'static str, Vec<String>)>, on_failed: impl FnOnce() + Send + 'static) -> MiniResult<()> {
    let mut rest = launchers.into_iter();
    let mut child = spawn_next(&mut rest).map_err(|e| {
        MiniError::internal(format!(
            "Could not launch app: {}",
            e.map_or_else(|| "no launcher found".to_string(), |e| e.to_string())
        ))
    })?;
    std::thread::spawn(move || loop {
        if child.wait().is_ok_and(|status| status.success()) {
            return;
        }
        match spawn_next(&mut rest) {
            Ok(next) => child = next,
            Err(_) => return on_failed(),
        }
    });
    Ok(())
}

/// Spawn the next launcher that exists, quietly; `Err` holds the last spawn error, if any launcher was tried.
#[cfg(any(target_os = "macos", target_os = "linux"))]
fn spawn_next(
    launchers: &mut impl Iterator<Item = (&'static str, Vec<String>)>,
) -> Result<std::process::Child, Option<std::io::Error>> {
    let mut last_error = None;
    for (program, args) in launchers {
        match std::process::Command::new(program)
            .args(args)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
        {
            Ok(child) => return Ok(child),
            Err(e) => last_error = Some(e),
        }
    }
    Err(last_error)
}

/// Launchers to try in order on Linux, each with its arguments: `gtk-launch` wants the desktop id, the others want
/// the file path. Minimal desktops often lack `gtk-launch`, so `gio` and `xdg-open` follow it.
#[cfg(target_os = "linux")]
fn linux_launchers(path: &Path) -> Vec<(&'static str, Vec<String>)> {
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
    let file = path.to_string_lossy().to_string();
    vec![("gtk-launch", vec![stem]), ("gio", vec!["launch".to_string(), file.clone()]), ("xdg-open", vec![file])]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_and_validates_applications() {
        let dir = tempfile::tempdir().unwrap();
        let apps_dir = dir.path().join("Applications");
        std::fs::create_dir_all(&apps_dir).unwrap();
        #[cfg(target_os = "macos")]
        let app_path = apps_dir.join("Calculator.app");
        #[cfg(target_os = "linux")]
        let app_path = apps_dir.join("calculator.desktop");
        #[cfg(windows)]
        let app_path = apps_dir.join("Calculator.lnk");
        #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
        let app_path = apps_dir.join("Calculator.app");

        #[cfg(target_os = "macos")]
        std::fs::create_dir_all(&app_path).unwrap();
        #[cfg(not(target_os = "macos"))]
        std::fs::write(&app_path, b"").unwrap();

        let scanned = scan_dirs(&[(apps_dir.clone(), "Applications")]);
        #[cfg(any(target_os = "macos", target_os = "linux", windows))]
        {
            assert_eq!(scanned.len(), 1);
            assert!(scanned[0].name.eq_ignore_ascii_case("Calculator"));
            assert!(validate_app_path_in(&app_path.to_string_lossy(), std::slice::from_ref(&apps_dir)).is_ok());
            assert!(validate_app_path_in("/etc/passwd", std::slice::from_ref(&apps_dir)).is_err());
            assert!(validate_app_path_in(&format!("{}/../secret.app", apps_dir.display()), &[apps_dir]).is_err());
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
        assert!(scanned.is_empty());
    }

    #[cfg(windows)]
    #[test]
    fn windows_lists_shortcuts_one_folder_deep_and_rejects_other_files() {
        let dir = tempfile::tempdir().unwrap();
        let programs = dir.path().join("Programs");
        let group = programs.join("Accessories");
        let deep = group.join("Deeper");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(programs.join("Settings.lnk"), b"").unwrap();
        std::fs::write(group.join("Notepad.lnk"), b"").unwrap();
        std::fs::write(group.join("readme.txt"), b"").unwrap();
        std::fs::write(deep.join("Hidden.lnk"), b"").unwrap();

        let names: Vec<String> = scan_dirs(&[(programs.clone(), "Applications")]).into_iter().map(|a| a.name).collect();
        assert_eq!(names, ["Notepad", "Settings"]);

        let roots = [programs.clone()];
        assert!(validate_app_path_in(&group.join("Notepad.lnk").to_string_lossy(), &roots).is_ok());
        assert!(validate_app_path_in(&group.join("readme.txt").to_string_lossy(), &roots).is_err());
        let outside = dir.path().join("Evil.lnk");
        std::fs::write(&outside, b"").unwrap();
        assert!(validate_app_path_in(&outside.to_string_lossy(), &roots).is_err());
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_tries_gtk_launch_then_gio_then_xdg_open() {
        let launchers = linux_launchers(Path::new("/usr/share/applications/calc.desktop"));
        let order: Vec<&str> = launchers.iter().map(|(p, _)| *p).collect();
        assert_eq!(order, ["gtk-launch", "gio", "xdg-open"]);
        assert_eq!(launchers[0].1, ["calc"]);
        assert_eq!(launchers[1].1, ["launch", "/usr/share/applications/calc.desktop"]);
    }

    #[cfg(any(target_os = "macos", target_os = "linux", windows))]
    #[test]
    fn launching_outside_the_app_folders_fails_at_once_and_starts_nothing() {
        let dir = tempfile::tempdir().unwrap();
        #[cfg(target_os = "macos")]
        let stray = dir.path().join("Stray.app");
        #[cfg(target_os = "linux")]
        let stray = dir.path().join("Stray.desktop");
        #[cfg(windows)]
        let stray = dir.path().join("Stray.lnk");
        #[cfg(target_os = "macos")]
        std::fs::create_dir_all(&stray).unwrap();
        #[cfg(not(target_os = "macos"))]
        std::fs::write(&stray, b"").unwrap();

        let (tx, rx) = std::sync::mpsc::channel();
        assert!(launch_app(&stray.to_string_lossy(), move || tx.send(()).unwrap()).is_err());
        assert!(rx.try_recv().is_err());
        assert_eq!(app_name(&stray), Some("Stray"));
    }

    /// The callback sends when the launch failed; a launch that succeeds drops it unsent, which hangs up the channel.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    fn launch_outcome(launchers: Vec<(&'static str, Vec<String>)>) -> Result<(), std::sync::mpsc::RecvTimeoutError> {
        let (tx, rx) = std::sync::mpsc::channel();
        run_launchers(launchers, move || tx.send(()).unwrap()).unwrap();
        rx.recv_timeout(std::time::Duration::from_secs(10))
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn a_launcher_that_exits_with_an_error_is_reported_after_the_last_one() {
        assert_eq!(launch_outcome(vec![("false", vec![])]), Ok(()));
        assert_eq!(
            launch_outcome(vec![("false", vec![]), ("true", vec![])]),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected)
        );
        assert_eq!(
            launch_outcome(vec![("true", vec![])]),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected)
        );
    }
}
