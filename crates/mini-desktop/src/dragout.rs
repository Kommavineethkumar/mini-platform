//! Dragging files out of Mini into Finder or another app. WKWebView does not turn a web drag into a file drag, so the
//! shell asks the desktop (`drag.files`) to start a native drag session on `dragstart`. The paths come from a page, so
//! they are checked here before anything is handed to the system: only files inside the folder of the active workspace
//! (the folder `host.fs` confines the Files app to), never a credential file, never a path that only reaches the folder
//! through a symlink that leaves it.

use std::path::{Path, PathBuf};

/// The most files one drag carries.
pub const MAX_FILES: usize = 32;
/// The longest path accepted.
pub const MAX_PATH: usize = 1024;

/// Why a drag was refused (for the log; the page is not told more than "nothing happened").
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    NoFiles,
    TooMany,
    BadPath,
    NoFolder,
    Outside,
    Credential,
    Missing,
}

/// Credential locations `host.fs` refuses to read; a drag must not hand them out either (same list as `mini-caps`).
fn credential_path(path: &Path) -> bool {
    let parts: Vec<String> = path.components().filter_map(|c| c.as_os_str().to_str()).map(|s| s.to_ascii_lowercase()).collect();
    if parts.iter().any(|p| matches!(p.as_str(), ".ssh" | ".aws" | ".azure" | ".gnupg" | ".kube" | ".netrc" | ".npmrc" | ".pypirc" | ".git-credentials")) {
        return true;
    }
    parts.windows(2).any(|w| matches!((w[0].as_str(), w[1].as_str()), (".config", "gcloud" | "gh" | "azure") | (".docker", "config.json")))
}

/// The real paths to drag. `raw` are what the page named: absolute, or relative to `folder` (as the Files app names
/// them). Every one must exist and, once symlinks are resolved, lie inside `folder`. All or nothing: one bad path
/// refuses the whole drag, so what is dragged is exactly what the page showed.
pub fn validate(raw: &[String], folder: Option<&Path>) -> Result<Vec<PathBuf>, Refused> {
    if raw.is_empty() {
        return Err(Refused::NoFiles);
    }
    if raw.len() > MAX_FILES {
        return Err(Refused::TooMany);
    }
    let root = folder.ok_or(Refused::NoFolder)?.canonicalize().map_err(|_| Refused::NoFolder)?;
    let mut out: Vec<PathBuf> = Vec::with_capacity(raw.len());
    for r in raw {
        if r.is_empty() || r.len() > MAX_PATH || r.chars().any(char::is_control) {
            return Err(Refused::BadPath);
        }
        let p = Path::new(r);
        let full = if p.is_absolute() { p.to_path_buf() } else { root.join(p) };
        let real = full.canonicalize().map_err(|_| Refused::Missing)?;
        if !real.starts_with(&root) {
            return Err(Refused::Outside);
        }
        if credential_path(&real) {
            return Err(Refused::Credential);
        }
        if !out.contains(&real) {
            out.push(real);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(p: &Path) -> String {
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn files_inside_the_folder_are_accepted_by_relative_or_absolute_path() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("sub")).unwrap();
        std::fs::write(dir.path().join("sub/a.txt"), "a").unwrap();
        let root = dir.path().canonicalize().unwrap();
        let got = validate(&["sub/a.txt".into(), s(&root.join("sub/a.txt")), "sub".into()], Some(dir.path())).unwrap();
        assert_eq!(got, vec![root.join("sub/a.txt"), root.join("sub")], "a repeated file is dragged once; a folder may be dragged");
    }

    #[test]
    fn a_path_outside_the_folder_refuses_the_whole_drag() {
        let dir = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("ok.txt"), "x").unwrap();
        std::fs::write(other.path().join("secret.txt"), "x").unwrap();
        for bad in [s(&other.path().join("secret.txt")), "../x".into(), "/etc/hosts".into(), s(&dir.path().join("..")), "/".into()] {
            let r = validate(&["ok.txt".into(), bad.clone()], Some(dir.path()));
            assert!(matches!(r, Err(Refused::Outside | Refused::Missing)), "{bad}: {r:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_that_leaves_the_folder_is_refused() {
        let dir = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        std::fs::write(other.path().join("secret.txt"), "x").unwrap();
        std::os::unix::fs::symlink(other.path().join("secret.txt"), dir.path().join("link")).unwrap();
        assert_eq!(validate(&["link".into()], Some(dir.path())), Err(Refused::Outside));
    }

    #[test]
    fn credential_files_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join(".ssh")).unwrap();
        std::fs::write(dir.path().join(".ssh/id_ed25519"), "k").unwrap();
        std::fs::write(dir.path().join(".npmrc"), "t").unwrap();
        assert_eq!(validate(&[".ssh/id_ed25519".into()], Some(dir.path())), Err(Refused::Credential));
        assert_eq!(validate(&[".npmrc".into()], Some(dir.path())), Err(Refused::Credential));
    }

    #[test]
    fn malformed_requests_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a"), "x").unwrap();
        let f = Some(dir.path());
        assert_eq!(validate(&[], f), Err(Refused::NoFiles));
        assert_eq!(validate(&vec!["a".to_string(); MAX_FILES + 1], f), Err(Refused::TooMany));
        assert_eq!(validate(&["".into()], f), Err(Refused::BadPath));
        assert_eq!(validate(&["a\0".into()], f), Err(Refused::BadPath));
        assert_eq!(validate(&["a".repeat(MAX_PATH + 1)], f), Err(Refused::BadPath));
        assert_eq!(validate(&["nope".into()], f), Err(Refused::Missing));
        assert_eq!(validate(&["a".into()], None), Err(Refused::NoFolder), "no workspace folder: nothing may be dragged");
        assert_eq!(validate(&["a".into()], Some(&dir.path().join("gone"))), Err(Refused::NoFolder));
    }
}
