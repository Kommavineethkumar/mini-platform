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
    dirs
}

/// Scan standard OS application directories (non-recursive per directory) for installed apps.
pub fn scan_installed_apps() -> Vec<SystemApp> {
    scan_dirs(&app_dirs())
}

pub fn scan_dirs(dirs: &[(PathBuf, &str)]) -> Vec<SystemApp> {
    let mut by_name: BTreeMap<String, SystemApp> = BTreeMap::new();
    for (dir, category) in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            #[cfg(target_os = "macos")]
            let matched = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("app"));
            #[cfg(target_os = "linux")]
            let matched = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("desktop"));
            #[cfg(not(any(target_os = "macos", target_os = "linux")))]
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

/// Validate a system app path before launching: must be an existing absolute `.app` (macOS) or `.desktop` (Linux)
/// under one of the allowed application roots with no parent traversal or control characters.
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
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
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
        let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
        let mut child = std::process::Command::new("gtk-launch")
            .arg(&stem)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| MiniError::internal(format!("Could not launch app: {e}")))?;
        std::thread::spawn(move || { let _ = child.wait(); });
        Ok(())
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = path;
        Err(MiniError::internal("OS app launching is not implemented on this platform."))
    }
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
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        let app_path = apps_dir.join("Calculator.app");

        #[cfg(target_os = "macos")]
        std::fs::create_dir_all(&app_path).unwrap();
        #[cfg(not(target_os = "macos"))]
        std::fs::write(&app_path, b"").unwrap();

        let scanned = scan_dirs(&[(apps_dir.clone(), "Applications")]);
        #[cfg(any(target_os = "macos", target_os = "linux"))]
        {
            assert_eq!(scanned.len(), 1);
            assert!(scanned[0].name.eq_ignore_ascii_case("Calculator"));
            assert!(validate_app_path_in(&app_path.to_string_lossy(), std::slice::from_ref(&apps_dir)).is_ok());
            assert!(validate_app_path_in("/etc/passwd", std::slice::from_ref(&apps_dir)).is_err());
            assert!(validate_app_path_in(&format!("{}/../secret.app", apps_dir.display()), &[apps_dir]).is_err());
        }
        #[cfg(not(any(target_os = "macos", target_os = "linux")))]
        assert!(scanned.is_empty());
    }
}
