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
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()).map(str::trim).filter(|s| !s.is_empty()) else {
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

/// Launch a validated OS application without invoking a shell.
pub fn launch_app(raw: &str) -> MiniResult<()> {
    let path = validate_app_path(raw)?;
    #[cfg(target_os = "macos")]
    {
        let mut child = std::process::Command::new("open")
            .arg("-a")
            .arg(&path)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| MiniError::internal(format!("Could not launch app: {e}")))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        Ok(())
    }
    #[cfg(target_os = "linux")]
    {
        let mut last_error = None;
        for (program, args) in linux_launchers(&path) {
            match std::process::Command::new(program)
                .args(args)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
            {
                Ok(mut child) => {
                    std::thread::spawn(move || { let _ = child.wait(); });
                    return Ok(());
                }
                Err(e) => last_error = Some(e),
            }
        }
        Err(MiniError::internal(format!(
            "Could not launch app: {}",
            last_error.map_or_else(|| "no launcher found".to_string(), |e| e.to_string())
        )))
    }
    #[cfg(windows)]
    {
        crate::win::open_path(&path).map_err(|e| MiniError::internal(format!("Could not launch app: {e}")))
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux", windows)))]
    {
        let _ = path;
        Err(MiniError::internal("OS app launching is not implemented on this platform."))
    }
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
}
