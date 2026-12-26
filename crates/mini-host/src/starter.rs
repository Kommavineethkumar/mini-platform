//! The folder Mini makes for a personal workspace that has none: `<profile>/workspaces/<name>`, with two short notes in it.
//!
//! Each workspace gets a folder of its own, named after it. Which one was made is kept by workspace id, so a rename
//! changes nothing on the disk, and a workspace that asks again gets the folder it had. A folder another workspace has, or
//! one that already holds something, is never taken.
use crate::state::HostState;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use mini_store::LocalWorkspace;
use serde_json::Value;
use std::collections::HashSet;
use std::io::{Error, ErrorKind, Write as _};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// The folder made for each personal workspace, by workspace id: its name inside `workspaces`.
const MADE_FOLDERS: &str = "core:made-folders";
/// What every folder was called before each workspace had its own. One is there from an older Mini, and is still "Personal"'s.
const FIRST: &str = "personal";
const NAME_MAX: usize = 40;

/// One folder is made at a time, so a button pressed twice makes one.
static MAKING: Mutex<()> = Mutex::new(());

fn missing() -> MiniError {
    MiniError::new(ErrorCode::NotFound, "That workspace does not exist.")
}

fn io_error(e: Error) -> MiniError {
    MiniError::new(ErrorCode::Internal, format!("Could not seed workspace: {e}"))
}

/// A workspace's name as a folder name every system takes: lower case letters and digits of any script, with dashes
/// between the words. "Personal" is `personal`; a name with no letters is `workspace`.
fn folder_name(name: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in name.chars().flat_map(char::to_lowercase) {
        // "Sam's" is one word. A mark (an accent of its own, a vowel sign) belongs to the letter before it.
        if matches!(c, '\'' | '\u{2019}') {
            continue;
        }
        if c.is_alphanumeric() || (is_mark(c) && !gap && !out.is_empty()) {
            if gap && !out.is_empty() {
                out.push('-');
            }
            gap = false;
            out.push(c);
        } else {
            gap = true;
        }
    }
    let short: String = out.chars().take(NAME_MAX).collect();
    let short = short.trim_end_matches('-');
    match short {
        "" => "workspace".into(),
        s if reserved(s) => format!("{s}-workspace"),
        s => s.into(),
    }
}

/// Combining marks of the scripts that write vowels or accents with them. `char` does not say which these are.
fn is_mark(c: char) -> bool {
    matches!(c, '\u{0300}'..='\u{036F}' | '\u{0591}'..='\u{05C7}' | '\u{064B}'..='\u{065F}' | '\u{0900}'..='\u{0DFF}' | '\u{0E31}'..='\u{0E4E}' | '\u{3099}' | '\u{309A}')
}

/// Names Windows keeps for devices, whatever the case and in every folder. Refused on every system: a folder moves with a backup.
fn reserved(name: &str) -> bool {
    if matches!(name, "con" | "prn" | "aux" | "nul" | "conin" | "conout") {
        return true;
    }
    let mut chars = name.chars();
    let digit = chars.next_back();
    matches!(chars.as_str(), "com" | "lpt") && digit.is_some_and(char::is_numeric)
}

/// A folder of its own, only for the person on a system that has such modes.
fn make_private(path: &Path) -> Result<(), Error> {
    std::fs::create_dir(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn is_empty_dir(path: &Path) -> bool {
    std::fs::read_dir(path).is_ok_and(|mut d| d.next().is_none())
}

impl HostState {
    fn workspace(&self, ws_id: &str) -> MiniResult<LocalWorkspace> {
        self.store.workspace_get(ws_id)?.ok_or_else(missing)
    }

    /// The folder inside `workspaces` that is this workspace's to have. Nothing is made here.
    fn own_folder(&self, ws: &LocalWorkspace) -> MiniResult<PathBuf> {
        let all = self.profile.join("workspaces");
        let real = all.canonicalize().unwrap_or_else(|_| all.clone());
        let made = self.store.kv_get_prefix(MADE_FOLDERS, "")?;
        let mut had = None;
        // Names in lower case: two that differ only by case are one folder on macOS and Windows.
        let mut others: HashSet<String> = HashSet::new();
        for (id, name) in &made {
            match name.as_str() {
                Some(name) if *id == ws.id => had = Some(name),
                Some(name) => drop(others.insert(name.to_lowercase())),
                None => {}
            }
        }
        let theirs = self.store.workspace_list()?.into_iter().filter(|w| w.id != ws.id).filter_map(|w| w.folder);
        for folder in theirs.chain(self.team_folders()?.into_values()) {
            let folder = PathBuf::from(folder);
            // Theirs is one of these folders, or is inside one.
            let inside = [&all, &real].into_iter().find_map(|at| folder.strip_prefix(at).ok()).and_then(|rest| rest.components().next());
            others.extend(inside.map(|name| name.as_os_str().to_string_lossy().to_lowercase()));
        }
        if let Some(name) = had {
            let dir = all.join(name);
            if !others.contains(&name.to_lowercase()) && (dir.is_dir() || std::fs::symlink_metadata(&dir).is_err()) {
                return Ok(dir);
            }
        }
        let name = folder_name(&ws.name);
        // As many tries as there could be folders in the way, and then some.
        for n in 1..=1000 {
            let name = if n == 1 { name.clone() } else { format!("{name}-{n}") };
            let dir = all.join(&name);
            let free = std::fs::symlink_metadata(&dir).is_err() || is_empty_dir(&dir) || (name == FIRST && dir.is_dir());
            if free && !others.contains(&name) {
                return Ok(dir);
            }
        }
        Err(MiniError::new(ErrorCode::Conflict, "Mini could not find a free name for this folder. Choose a folder instead."))
    }

    /// Where [`Self::seed_starter_workspace`] would make this workspace's folder, or the folder it has.
    pub fn starter_folder(&self, ws_id: &str) -> MiniResult<PathBuf> {
        let ws = self.workspace(ws_id)?;
        match ws.folder.as_deref().map(PathBuf::from).filter(|folder| folder.is_dir()) {
            Some(folder) => Ok(folder),
            None => self.own_folder(&ws),
        }
    }

    /// Give a personal workspace the folder Mini makes, with two short notes to start with. One that has a folder keeps it,
    /// and a file that is there already is left as it is.
    pub fn seed_starter_workspace(&self, ws_id: &str) -> MiniResult<LocalWorkspace> {
        let _one = MAKING.lock().unwrap_or_else(|e| e.into_inner());
        let ws = self.workspace(ws_id)?;
        if ws.folder.as_deref().is_some_and(|folder| Path::new(folder).is_dir()) {
            return Ok(ws);
        }
        let dir = self.own_folder(&ws)?;
        for path in [self.profile.join("workspaces").as_path(), &dir] {
            match make_private(path) {
                Err(e) if e.kind() == ErrorKind::AlreadyExists && path.is_dir() => {}
                made => made.map_err(io_error)?,
            }
        }
        if let Some(name) = dir.file_name().and_then(|n| n.to_str()) {
            self.store.kv_set(MADE_FOLDERS, ws_id, &Value::String(name.to_string()))?;
        }
        let dir = dir.canonicalize().unwrap_or(dir);
        for (name, content) in [
            ("Welcome to Mini.md", include_str!("starter/welcome.md")),
            ("Scratchpad.md", include_str!("starter/scratchpad.md")),
        ] {
            match std::fs::OpenOptions::new().write(true).create_new(true).open(dir.join(name)) {
                Ok(mut file) => file.write_all(content.as_bytes()).map_err(io_error)?,
                Err(e) if e.kind() == ErrorKind::AlreadyExists => {}
                Err(e) => return Err(io_error(e)),
            }
        }
        let folder = dir.to_string_lossy().into_owned();
        self.store.workspace_update(ws_id, None, Some(Some(folder.as_str())))?;
        self.workspace(ws_id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_name_is_safe_on_every_system() {
        for (name, folder) in [
            ("Personal", "personal"),
            ("Garden plans", "garden-plans"),
            ("Sam's workspace", "sams-workspace"),
            ("Work / 2026: Q1", "work-2026-q1"),
            ("../../etc", "etc"),
            ("..", "workspace"),
            (".ssh", "ssh"),
            ("C:\\Windows", "c-windows"),
            ("notes. ", "notes"),
            ("a\0b", "a-b"),
            ("🌱", "workspace"),
            ("CON", "con-workspace"),
            ("Aux", "aux-workspace"),
            ("Lpt1", "lpt1-workspace"),
            ("com¹", "com¹-workspace"),
            ("nul.txt", "nul-txt"),
            ("com10", "com10"),
            ("Ñandú", "ñandú"),
            ("仕事", "仕事"),
            ("हिन्दी", "हिन्दी"),
        ] {
            assert_eq!(folder_name(name), folder, "{name:?}");
        }
        let long = folder_name(&"wide ".repeat(30));
        assert!(long.chars().count() <= NAME_MAX && !long.ends_with('-'), "{long}");
    }
}
