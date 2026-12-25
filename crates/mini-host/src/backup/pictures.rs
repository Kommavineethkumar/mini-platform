//! The pictures Mini keeps for apps, in a backup and back (docs/design/data-protection.md § 9).
//!
//! A picture in a note is a file: the Files app keeps it in the `Pictures` folder of the workspace's folder, and the note
//! names it (`![Kitchen](Pictures/Kitchen.png)`). That folder may hold the person's own photos as well, so a backup takes only
//! the ones some app's data in that workspace names, and nothing else of the workspace's folder: those are the person's files.
//!
//! On the way back a picture goes to the same place. A file that is there is never replaced: the same picture is left as it
//! is, and another one of that name gives the restored one a new name, which is then put into what names it.
//!
//! Paths. A name is one name in that one folder, never a path. Neither the folder nor a file in it may be a link, in both
//! directions. A file is made with "only if there is none", what is in it must be a picture and match its hash.

use crate::state::HostState;
use base64::Engine;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use mini_store::{LocalWorkspace, RestoredFile};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// The folder Files keeps them in (`apps/files/src/pictures/keep.ts`).
const FOLDER: &str = "Pictures";
/// The most Files keeps of one picture.
const MAX_FILE: u64 = 10 * 1024 * 1024;
/// The most a backup takes together, the newest first.
pub(crate) const MAX_TOTAL: u64 = 100 * 1024 * 1024;
const MAX_COUNT: usize = 5000;

// ---------------------------------------------------------------- names in text

/// Go through the pictures a text names: a text that is a path itself, or the addresses in Markdown. `f` may answer a new name.
/// Answers the text with the new names in it, when there are any.
fn each_name(text: &str, f: &mut dyn FnMut(&str) -> Option<String>) -> Option<String> {
    const MARK: &str = "Pictures/";
    if !text.contains(MARK) {
        return None;
    }
    if let Some(name) = text.strip_prefix("./").unwrap_or(text).strip_prefix(MARK).filter(|n| valid_name(n)) {
        return f(name).map(|new| format!("{MARK}{new}"));
    }
    let (mut out, mut done, mut at) = (String::new(), 0, 0);
    while let Some(i) = text[at..].find("](").map(|i| at + i + 2) {
        at = i;
        let start = if text[i..].starts_with("./") { i + 2 } else { i };
        let Some(end) = text[start..].find([')', '\n']).map(|e| start + e) else { break };
        let Some(address) = text[start..end].strip_prefix(MARK) else { continue };
        let Some(new) = decode(address).filter(|n| valid_name(n)).and_then(|n| f(&n)) else { continue };
        out.push_str(&text[done..start]);
        out.push_str(MARK);
        out.push_str(&encode(&new));
        done = end;
    }
    (done > 0).then(|| out + &text[done..])
}

/// The same for every text in a value.
fn each_name_in(v: &mut Value, f: &mut dyn FnMut(&str) -> Option<String>) -> bool {
    match v {
        Value::String(s) => match each_name(s, f) {
            Some(new) => {
                *s = new;
                true
            }
            None => false,
        },
        Value::Array(a) => a.iter_mut().fold(false, |any, x| each_name_in(x, f) || any),
        Value::Object(o) => o.values_mut().fold(false, |any, x| each_name_in(x, f) || any),
        _ => false,
    }
}

fn collect_names(v: &Value, out: &mut BTreeSet<String>) {
    match v {
        Value::String(s) => {
            each_name(s, &mut |name| {
                out.insert(name.to_string());
                None
            });
        }
        Value::Array(a) => a.iter().for_each(|x| collect_names(x, out)),
        Value::Object(o) => o.values().for_each(|x| collect_names(x, out)),
        _ => {}
    }
}

fn mentions(v: &Value) -> bool {
    match v {
        Value::String(s) => s.contains("Pictures/"),
        Value::Array(a) => a.iter().any(mentions),
        Value::Object(o) => o.values().any(mentions),
        _ => false,
    }
}

fn decode(text: &str) -> Option<String> {
    if !text.contains('%') {
        return Some(text.to_string());
    }
    let (b, mut out, mut i) = (text.as_bytes(), Vec::with_capacity(text.len()), 0);
    while i < b.len() {
        if b[i] == b'%' {
            out.push(u8::from_str_radix(std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// As Notes writes an address (`pictureLink` in apps/notes/src/pictures/model.ts): only what would end it early is encoded.
fn encode(name: &str) -> String {
    let mut out = String::with_capacity(name.len());
    for c in name.chars() {
        if c.is_whitespace() || "%()<>[]#?\"`|".contains(c) {
            let mut b = [0; 4];
            c.encode_utf8(&mut b).bytes().for_each(|b| out.push_str(&format!("%{b:02X}")));
        } else {
            out.push(c);
        }
    }
    out
}

/// One file name, of a kind Files keeps, that all three systems take.
fn valid_name(name: &str) -> bool {
    let hidden = |c: char| c.is_control() || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}');
    let Some((stem, extension)) = name.rsplit_once('.') else { return false };
    let first = name.split('.').next().unwrap_or_default().to_ascii_lowercase();
    let device = matches!(first.as_str(), "con" | "prn" | "aux" | "nul") || first.len() == 4 && (first.starts_with("com") || first.starts_with("lpt")) && first.as_bytes()[3].is_ascii_digit();
    !name.starts_with('.') && name.len() <= 240 && stem.trim() == stem && !stem.is_empty() && !device
        && !name.contains(|c: char| hidden(c) || "<>:\"|?*\\/".contains(c))
        && matches!(extension.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "jfif" | "webp" | "gif")
}

fn is_picture(b: &[u8]) -> bool {
    b.starts_with(b"\x89PNG\r\n\x1a\n") || b.starts_with(b"\xff\xd8\xff") || b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a") || b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP")
}

/// The local workspace whose data a namespace holds.
pub(crate) fn workspace_of(namespace: &str) -> Option<&str> {
    namespace.strip_prefix("app:")?.split_once(':').map(|(_, ws)| ws).filter(|ws| mini_contract::is_personal_workspace_id(ws))
}

// ---------------------------------------------------------------- into a backup

/// Which pictures the data being backed up names, by workspace.
pub(crate) struct Named {
    folders: HashMap<String, PathBuf>,
    names: BTreeMap<String, BTreeSet<String>>,
}

struct Found {
    workspace: String,
    name: String,
    path: PathBuf,
    bytes: u64,
    at: SystemTime,
}

/// The pictures a backup takes, and how many did not fit.
pub(crate) struct Chosen {
    list: Vec<Found>,
    pub bytes: u64,
    pub left_out: usize,
    pub left_out_bytes: u64,
}

impl Named {
    pub fn new(workspaces: &[LocalWorkspace]) -> Named {
        Named { folders: workspaces.iter().filter_map(|w| Some((w.id.clone(), PathBuf::from(w.folder.as_deref()?)))).collect(), names: BTreeMap::new() }
    }

    pub fn note(&mut self, namespace: &str, value: &Value) {
        let Some(ws) = workspace_of(namespace).filter(|ws| self.folders.contains_key(*ws)) else { return };
        if mentions(value) {
            collect_names(value, self.names.entry(ws.to_string()).or_default());
        }
    }

    pub fn choose(self) -> Chosen {
        let mut all: Vec<Found> = Vec::new();
        for (workspace, names) in self.names {
            let Some(dir) = self.folders.get(&workspace).and_then(|f| kept_folder(f)) else { continue };
            for name in names {
                let path = dir.join(&name);
                let Some(meta) = std::fs::symlink_metadata(&path).ok().filter(|m| m.is_file() && m.len() > 0 && m.len() <= MAX_FILE) else { continue };
                all.push(Found { workspace: workspace.clone(), name, path, bytes: meta.len(), at: meta.modified().unwrap_or(SystemTime::UNIX_EPOCH) });
            }
        }
        all.sort_by(|a, b| b.at.cmp(&a.at).then_with(|| a.name.cmp(&b.name)));
        let mut out = Chosen { list: vec![], bytes: 0, left_out: 0, left_out_bytes: 0 };
        for f in all {
            if out.list.len() < MAX_COUNT && out.bytes + f.bytes <= MAX_TOTAL {
                out.bytes += f.bytes;
                out.list.push(f);
            } else {
                out.left_out += 1;
                out.left_out_bytes += f.bytes;
            }
        }
        out
    }
}

impl Chosen {
    pub fn count(&self) -> usize {
        self.list.len()
    }

    /// The rows of the `files` section, one picture in memory at a time. One that went away or changed into something else meanwhile is skipped.
    pub fn rows(self) -> impl Iterator<Item = Value> {
        self.list.into_iter().filter_map(|f| {
            let bytes = read_plain(&f.path).filter(|b| is_picture(b))?;
            Some(json!({ "workspace": f.workspace, "name": f.name, "bytes": bytes.len(), "sha256": hex::encode(Sha256::digest(&bytes)), "data": base64::engine::general_purpose::STANDARD.encode(&bytes) }))
        })
    }
}

/// `Pictures` in a workspace's folder, when it is there and is no link.
fn kept_folder(folder: &Path) -> Option<PathBuf> {
    let dir = folder.canonicalize().ok()?.join(FOLDER);
    std::fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir()).then_some(dir)
}

/// A file's bytes, when it is an ordinary file of a size that fits. A link put in its place is not followed.
fn read_plain(path: &Path) -> Option<Vec<u8>> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::custom_flags(&mut options, libc::O_NOFOLLOW | libc::O_NONBLOCK);
    if !std::fs::symlink_metadata(path).ok()?.is_file() {
        return None;
    }
    let file = options.open(path).ok()?;
    let size = file.metadata().ok().filter(|m| m.is_file() && m.len() <= MAX_FILE)?.len();
    let mut out = Vec::with_capacity(size as usize);
    file.take(MAX_FILE + 1).read_to_end(&mut out).ok()?;
    (out.len() as u64 <= MAX_FILE).then_some(out)
}

// ---------------------------------------------------------------- and back

struct ToWrite<'a> {
    dir: PathBuf,
    name: String,
    sha256: &'a str,
    data: &'a str,
}

/// Where the pictures of a file go here. Made without writing anything.
#[derive(Default)]
pub(crate) struct Plan<'a> {
    write: Vec<ToWrite<'a>>,
    /// `(workspace, name in the backup)` to the name it gets here.
    renamed: HashMap<(String, String), String>,
    /// Folders to make for workspaces that have none: `(workspace, folder)`.
    folders: Vec<(String, PathBuf)>,
    pub same: usize,
    pub bytes: u64,
    /// The workspace's folder is not there now (a disk that is not connected).
    pub no_folder: usize,
    pub skipped: usize,
}

impl<'a> Plan<'a> {
    /// `coming`: the workspaces that this restore adds. A picture of a workspace that is neither here nor coming is not for this restore.
    pub fn new(s: &HostState, section: &'a [Value], coming: &[LocalWorkspace]) -> MiniResult<Plan<'a>> {
        let here = s.store.workspace_list()?;
        let mut plan = Plan::default();
        let mut dirs: HashMap<&str, Option<PathBuf>> = HashMap::new();
        let mut taken: BTreeSet<(PathBuf, String)> = BTreeSet::new();
        let mut seen: BTreeSet<(&str, &str)> = BTreeSet::new();
        for e in section {
            let (Some(ws), Some(name), Some(sha256), Some(data)) = (e["workspace"].as_str(), e["name"].as_str(), e["sha256"].as_str(), e["data"].as_str()) else {
                plan.skipped += 1;
                continue;
            };
            let bytes = data.len() as u64 / 4 * 3;
            let place = here.iter().chain(coming).find(|w| w.id == ws);
            if !valid_name(name) || bytes > MAX_FILE + 3 || place.is_none() || !seen.insert((ws, name)) || plan.write.len() >= MAX_COUNT {
                plan.skipped += 1;
                continue;
            }
            let dir = match dirs.get(ws) {
                Some(d) => d.clone(),
                None => {
                    let d = match place.and_then(|w| w.folder.as_deref()) {
                        Some(folder) => Path::new(folder).canonicalize().ok().map(|f| f.join(FOLDER)).filter(|d| std::fs::symlink_metadata(d).map_or(true, |m| m.is_dir())),
                        None => {
                            let folder = free_folder(s, place.map_or("", |w| &w.name), &plan.folders);
                            plan.folders.push((ws.to_string(), folder.clone()));
                            Some(folder.join(FOLDER))
                        }
                    };
                    dirs.insert(ws, d.clone());
                    d
                }
            };
            let Some(dir) = dir else {
                plan.no_folder += 1;
                continue;
            };
            let free = |n: &str, taken: &BTreeSet<(PathBuf, String)>| !taken.contains(&(dir.clone(), n.to_lowercase())) && std::fs::symlink_metadata(dir.join(n)).is_err();
            let mut chosen = None;
            for n in 1..1000 {
                let candidate = if n == 1 { name.to_string() } else { numbered(name, n) };
                if free(&candidate, &taken) {
                    chosen = Some((candidate, false));
                    break;
                }
                // The very picture, under its own name or the one an earlier restore gave it.
                if read_plain(&dir.join(&candidate)).is_some_and(|b| hex::encode(Sha256::digest(b)) == sha256) {
                    chosen = Some((candidate, true));
                    break;
                }
            }
            let Some((new, same)) = chosen else {
                plan.skipped += 1;
                continue;
            };
            if new != name {
                plan.renamed.insert((ws.to_string(), name.to_string()), new.clone());
            }
            if same {
                plan.same += 1;
                continue;
            }
            taken.insert((dir.clone(), new.to_lowercase()));
            plan.bytes += bytes;
            plan.write.push(ToWrite { dir, name: new, sha256, data });
        }
        // A folder is made only for pictures that are written.
        plan.folders.retain(|(_, f)| plan.write.iter().any(|w| w.dir.starts_with(f)));
        Ok(plan)
    }

    pub fn count(&self) -> usize {
        self.write.len()
    }

    pub fn renamed(&self) -> usize {
        self.renamed.len()
    }

    /// `value` with the new names in it, or none when it names no picture that got one.
    pub fn with_new_names(&self, namespace: &str, value: &Value) -> Option<Value> {
        let ws = workspace_of(namespace).filter(|ws| self.renamed.keys().any(|(w, _)| w == ws))?;
        if !mentions(value) {
            return None;
        }
        let mut out = value.clone();
        each_name_in(&mut out, &mut |name| self.renamed.get(&(ws.to_string(), name.to_string())).cloned()).then_some(out)
    }

    /// Write them. Either all that can be, or, when the disk gives up, none. One whose bytes are no picture or not what the backup
    /// says is counted as skipped.
    pub fn write(&mut self) -> MiniResult<Written> {
        let mut done = Written { files: vec![], folders: vec![] };
        let result = self.write_into(&mut done);
        if let Err(e) = result {
            done.take_back();
            return Err(e);
        }
        Ok(done)
    }

    fn write_into(&mut self, done: &mut Written) -> MiniResult<()> {
        let failed = |e: std::io::Error| {
            let full = matches!(e.kind(), std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded);
            let why = if full { "There is no room left on the disk for the pictures" } else { "The pictures could not be saved" };
            tracing::warn!(kind = ?e.kind(), "a picture of a backup could not be written");
            MiniError::new(ErrorCode::Conflict, format!("{why}, so nothing was restored. Try again, or leave the pictures out.")).with_detail(json!({ "reason": "pictures_failed" }))
        };
        for (ws, folder) in std::mem::take(&mut self.folders) {
            make_private(&folder).map_err(failed)?;
            done.folders.push((ws, folder.to_string_lossy().into_owned()));
        }
        for w in std::mem::take(&mut self.write) {
            let bytes = base64::engine::general_purpose::STANDARD.decode(w.data).ok().filter(|b| b.len() as u64 <= MAX_FILE && is_picture(b) && hex::encode(Sha256::digest(b)) == w.sha256);
            let Some(bytes) = bytes else {
                self.skipped += 1;
                continue;
            };
            if std::fs::symlink_metadata(&w.dir).is_err() {
                std::fs::create_dir(&w.dir).map_err(failed)?;
            }
            // Looked at again right before: a link put there since the plan is not written through.
            if !std::fs::symlink_metadata(&w.dir).is_ok_and(|m| m.is_dir()) {
                self.skipped += 1;
                continue;
            }
            let path = w.dir.join(&w.name);
            let mut file = match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
                Ok(f) => f,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    self.skipped += 1;
                    continue;
                }
                Err(e) => return Err(failed(e)),
            };
            done.files.push(RestoredFile { path: path.to_string_lossy().into_owned(), sha256: w.sha256.to_string() });
            file.write_all(&bytes).and_then(|()| file.sync_all()).map_err(failed)?;
        }
        Ok(())
    }
}

/// What a restore wrote on the disk, to be named in its way back, or taken back at once when the rest of the restore fails.
pub(crate) struct Written {
    pub files: Vec<RestoredFile>,
    pub folders: Vec<(String, String)>,
}

impl Written {
    pub fn take_back(&self) {
        for f in &self.files {
            let _ = std::fs::remove_file(&f.path);
        }
        for (_, folder) in &self.folders {
            remove_empty(Path::new(folder));
        }
        // `Pictures` in a folder that was there before, when nothing else is in it.
        for dir in self.files.iter().filter_map(|f| Path::new(&f.path).parent()).collect::<BTreeSet<_>>() {
            let _ = std::fs::remove_dir(dir);
        }
    }
}

/// A folder this restore made, when nothing but what it wrote was ever in it. `remove_dir` leaves one with something in it alone.
pub(crate) fn remove_empty(folder: &Path) -> bool {
    let _ = std::fs::remove_dir(folder.join(FOLDER));
    std::fs::remove_dir(folder).is_ok()
}

/// Take away a file a restore wrote while it still holds exactly that. `None`: it is gone already.
pub(crate) fn remove_unchanged(f: &RestoredFile, most: u64) -> Option<bool> {
    let path = Path::new(&f.path);
    let meta = std::fs::symlink_metadata(path).ok()?;
    let unchanged = meta.is_file() && meta.len() <= most && read_plain(path).is_some_and(|b| hex::encode(Sha256::digest(b)) == f.sha256);
    Some(unchanged && std::fs::remove_file(path).is_ok())
}
pub(crate) const LARGEST: u64 = MAX_FILE;

fn numbered(name: &str, n: usize) -> String {
    match name.rsplit_once('.') {
        Some((stem, extension)) => format!("{stem} {n}.{extension}"),
        None => format!("{name} {n}"),
    }
}

/// A folder in Mini's own `workspaces` folder that is not there yet, named after the workspace.
fn free_folder(s: &HostState, name: &str, promised: &[(String, PathBuf)]) -> PathBuf {
    let slug: String = name.to_lowercase().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    let slug = slug.split('-').filter(|w| !w.is_empty()).collect::<Vec<_>>().join("-");
    let slug = if slug.is_empty() { "workspace".to_string() } else { slug.chars().take(40).collect() };
    let root = s.profile.join("workspaces");
    let root = root.canonicalize().unwrap_or(root);
    (1..)
        .map(|n| root.join(if n == 1 { slug.clone() } else { format!("{slug}-{n}") }))
        .find(|p| std::fs::symlink_metadata(p).is_err() && !promised.iter().any(|(_, f)| f == p))
        .unwrap_or(root)
}

fn make_private(folder: &Path) -> std::io::Result<()> {
    if let Some(parent) = folder.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::create_dir(folder)?;
    #[cfg(unix)]
    std::fs::set_permissions(folder, std::os::unix::fs::PermissionsExt::from_mode(0o700))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_one_picture_file_and_nothing_else() {
        for ok in ["Kitchen refit 2.png", "Küche.JPG", "a.b.webp", "🌊.gif"] {
            assert!(valid_name(ok), "{ok}");
        }
        for no in ["", ".png", ".hidden.png", "../a.png", "a/b.png", "a\\b.png", "a.svg", "a.html", "a", "con.png", "COM1.png", "a\u{202e}gnp.png", "a:b.png", " a.png", "a .png", "a\n.png"] {
            assert!(!valid_name(no), "{no:?}");
        }
    }

    #[test]
    fn names_are_found_in_paths_and_in_markdown_and_new_ones_put_back_the_same_way() {
        let text = "Hello ![Plan](Pictures/Plan%20%281%29.png) and ![b](./Pictures/b.png), not ![c](https://x.example/Pictures/c.png)\n![d](Pictures/d.svg) ![e](Pictures/e.png";
        let mut names = BTreeSet::new();
        collect_names(&json!({ "body": text, "path": "Pictures/Tea time.jpg", "other": "My Pictures/x.png" }), &mut names);
        assert_eq!(names.into_iter().collect::<Vec<_>>(), ["Plan (1).png", "Tea time.jpg", "b.png"]);
        let new = each_name(text, &mut |n| (n != "b.png").then(|| numbered(n, 2))).unwrap();
        assert_eq!(new, text.replace("Plan%20%281%29.png", "Plan%20%281%29%202.png"));
        assert_eq!(each_name("Pictures/Tea time.jpg", &mut |n| Some(numbered(n, 3))).unwrap(), "Pictures/Tea time 3.jpg");
        assert_eq!(each_name(text, &mut |_| None), None);
    }
}
