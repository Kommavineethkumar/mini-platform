//! Files for the menu bar window's box: the person presses for the system's own file dialog and picks some.
//!
//! * **Only what they pick.** One `menubar.files` message opens one dialog. The message is taken from the menu bar window alone
//!   (`app.rs`); no app, agent or page can ask, and none learns a path: the box gets names and bytes.
//! * **The person sees it first.** Each file waits in the box beside the words, and leaves with them or not at all.
//!
//! The window steps aside while the dialog is open, as it does for a picture of the screen: it closes when it loses the keyboard, and
//! on macOS and Windows it floats above the dialog. Each file is handed over by itself, so no message holds more than one of them.

use base64::Engine;
use serde_json::{json, Value};
use std::io::Read;
use std::path::Path;

/// How many files one message takes (`GLANCE_FILES_MAX` in ui/shell/src/state/glanceFiles.ts). More are named, not read.
pub const MOST: usize = 3;
/// The largest file read: what the box can read words from or make a picture of.
pub const MAX_BYTES: u64 = 24 * 1024 * 1024;
/// How many names of files that did not fit are handed over.
const NAMED: usize = 20;

/// What the box is told of the files at `paths` ([`crate::scripts::menubar_files_script`]), one message each. The first says how many
/// come, which is none when the person closed the dialog.
pub fn answers(paths: &[std::path::PathBuf]) -> impl Iterator<Item = Value> + '_ {
    let told = paths.len().min(MOST + NAMED);
    std::iter::once(json!({ "count": told })).chain(paths.iter().take(told).enumerate().map(|(at, path)| {
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        match if at < MOST { read(path) } else { Err("too_many") } {
            Ok(bytes) => json!({ "name": name, "data": base64::engine::general_purpose::STANDARD.encode(bytes) }),
            Err(reason) => json!({ "name": name, "reason": reason }),
        }
    }))
}

fn read(path: &Path) -> Result<Vec<u8>, &'static str> {
    let file = std::fs::File::open(path).map_err(|_| "unreadable")?;
    let meta = file.metadata().map_err(|_| "unreadable")?;
    if meta.is_dir() {
        return Err("folder");
    }
    // A pipe or a device never ends, and a file may grow while it is read.
    if !meta.is_file() {
        return Err("unreadable");
    }
    if meta.len() > MAX_BYTES {
        return Err("too_large");
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_BYTES + 1).read_to_end(&mut bytes).map_err(|_| "unreadable")?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err("too_large");
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_box_gets_names_and_bytes_and_never_a_path() {
        let dir = tempfile::tempdir().unwrap();
        let at = |n: &str| dir.path().join(n);
        std::fs::write(at("a.txt"), "hello").unwrap();
        std::fs::create_dir(at("Trip")).unwrap();
        let all: Vec<Value> = answers(&[at("a.txt"), at("Trip"), at("gone.pdf"), at("a.txt")]).collect();
        assert_eq!(
            all,
            [
                json!({ "count": 4 }),
                json!({ "name": "a.txt", "data": "aGVsbG8=" }),
                json!({ "name": "Trip", "reason": if cfg!(windows) { "unreadable" } else { "folder" } }),
                json!({ "name": "gone.pdf", "reason": "unreadable" }),
                json!({ "name": "a.txt", "reason": "too_many" }),
            ]
        );
        assert!(!serde_json::to_string(&all).unwrap().contains(&*dir.path().to_string_lossy()));
        assert_eq!(answers(&[]).collect::<Vec<_>>(), [json!({ "count": 0 })]);
        assert_eq!(answers(&vec![at("a.txt"); 500]).count(), 1 + MOST + NAMED);
    }

    #[test]
    fn a_file_over_the_limit_is_not_read() {
        let f = tempfile::NamedTempFile::new().unwrap();
        f.as_file().set_len(MAX_BYTES + 1).unwrap();
        assert_eq!(read(f.path()), Err("too_large"));
        f.as_file().set_len(MAX_BYTES).unwrap();
        assert_eq!(read(f.path()).map(|b| b.len() as u64), Ok(MAX_BYTES));
    }
}
