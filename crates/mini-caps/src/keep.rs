//! A new copy of a file the host already knows, inside the workspace's folder (`host.webview` `keepDownload`, CONTRACT
//! § 3.1.1). The folder rules are those of `host.fs` ([`Roots`]); this adds what a copy made for a person needs: never over
//! another file, never half written where someone can see it, never into a hidden folder.
use crate::roots::Roots;
use crate::util::io_err;
use mini_contract::{Context, ErrorCode, HostEnv, MiniError, MiniResult};
use serde_json::json;
use std::path::{Component, Path, PathBuf};

/// Larger files are refused: a copy takes that much disk again, and no app opens one.
pub const MAX_KEEP: u64 = 2 * 1024 * 1024 * 1024;
/// How many times a name that was taken a moment ago is chosen again.
const NAME_TRIES: usize = 50;
/// The longest file name, in bytes, on the disks Mini runs on.
const NAME_MAX: usize = 255;

/// What to copy where. `source` is the host's own knowledge, never something an app said.
pub struct Keep<'a> {
    pub source: &'a Path,
    /// The size the file had when it was finished.
    pub size: u64,
    /// Relative to the workspace's folder; empty is that folder itself.
    pub folder: &'a str,
    /// The name the copy should have. One without the source's own ending is not used: the kind of a file never changes.
    pub name: Option<&'a str>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kept {
    /// Relative to the workspace's folder, with `/` between the parts, as `host.fs` takes it.
    pub path: String,
    pub size: u64,
    /// False when the file already lay inside the workspace's folder: nothing was copied.
    pub copied: bool,
}

fn refuse(code: ErrorCode, reason: &str, message: &str) -> MiniError {
    MiniError::new(code, message).with_detail(json!({ "reason": reason }))
}

fn hidden() -> MiniError {
    refuse(ErrorCode::Forbidden, "hidden_folder", "Files are not kept in hidden folders. Choose another one.")
}

/// The parts of `folder`, each a plain name. Absolute paths, drives, `~`, `..` and hidden folders are refused.
fn folder_parts(folder: &str) -> MiniResult<Vec<String>> {
    let bad = || refuse(ErrorCode::InvalidInput, "bad_folder", "The folder must be inside the workspace's folder.");
    if folder.contains('\0') || folder.starts_with('~') || folder.starts_with("${") {
        return Err(bad());
    }
    let mut parts = Vec::new();
    for part in Path::new(folder).components() {
        match part {
            Component::CurDir => {}
            Component::Normal(name) => {
                let name = name.to_str().ok_or_else(bad)?;
                if name.starts_with('.') {
                    return Err(hidden());
                }
                // "a:b" is a stream of the file "a" there, not a folder.
                if cfg!(windows) && name.contains(':') {
                    return Err(bad());
                }
                parts.push(name.to_string());
            }
            _ => return Err(bad()),
        }
    }
    Ok(parts)
}

/// `path` as an app says it: relative to `root`, with `/`. `None` outside it or through a hidden folder.
fn plain_rel(root: &Path, path: &Path) -> Option<String> {
    let parts: Option<Vec<&str>> = path.strip_prefix(root).ok()?.components().map(|c| c.as_os_str().to_str().filter(|p| !p.starts_with('.'))).collect();
    parts.map(|p| p.join("/"))
}

/// The disk's own words for a copy that did not work, with the one a person can do something about said plainly.
fn copy_err(e: std::io::Error) -> MiniError {
    use std::io::ErrorKind::{QuotaExceeded, StorageFull};
    if matches!(e.kind(), StorageFull | QuotaExceeded) {
        return refuse(ErrorCode::Conflict, "disk_full", "There is not enough room on the disk for a copy.");
    }
    io_err(e, "copy")
}

/// Is `source` still the file that was downloaded? By kind and size: a link put in its place is not followed.
fn check_source(source: &Path, size: u64) -> MiniResult<()> {
    match std::fs::symlink_metadata(source) {
        Ok(md) if md.is_file() && md.len() == size => Ok(()),
        Ok(_) => Err(refuse(ErrorCode::Conflict, "source_changed", "The downloaded file has changed since it was downloaded.")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            Err(refuse(ErrorCode::NotFound, "source_gone", "The downloaded file is not in your Downloads folder any more."))
        }
        Err(e) => Err(io_err(e, "file")),
    }
}

/// A name nothing in `taken` (lower case) uses, by the rule Files has for a copy (`nextFreeName`, apps/files/src/core.ts):
/// "report.csv", then "report 2.csv", "report 3.csv". A number the name already ends in is counted on from only when the
/// name without it is taken too.
pub(crate) fn next_free_name(name: &str, taken: &std::collections::HashSet<String>) -> String {
    if !taken.contains(&name.to_lowercase()) {
        return name.to_string();
    }
    let (stem, ext) = match name.rfind('.') {
        Some(dot) if dot > 0 => name.split_at(dot),
        _ => (name, ""),
    };
    let counted = stem.rsplit_once(' ').filter(|(b, n)| !b.is_empty() && (1..=6).contains(&n.len()) && n.bytes().all(|c| c.is_ascii_digit())).map(|(b, _)| b);
    let base = counted.filter(|b| taken.contains(&format!("{b}{ext}").to_lowercase())).unwrap_or(stem);
    (2u32..)
        .map(|n| {
            let suffix = format!(" {n}{ext}");
            format!("{}{suffix}", cut(base, NAME_MAX.saturating_sub(suffix.len()).max(1)))
        })
        .find(|n| !taken.contains(&n.to_lowercase()))
        .unwrap_or_else(|| name.to_string())
}

/// At most `max` bytes of `s`, never half a character.
pub(crate) fn cut(s: &str, max: usize) -> &str {
    let mut end = s.len().min(max);
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// The copy's name: the one asked for when it is a plain name with the source's own ending, else the source's.
fn copy_name(source: &Path, wanted: Option<&str>) -> MiniResult<String> {
    let own = source.file_name().and_then(|n| n.to_str()).ok_or_else(|| MiniError::invalid("the downloaded file has no usable name"))?;
    let ending = |n: &str| Path::new(n).extension().map(|e| e.to_string_lossy().to_lowercase());
    let plain = |n: &&str| {
        !n.starts_with('.') && n.len() <= NAME_MAX && !n.contains(['/', '\\', ':', '\0']) && !n.ends_with([' ', '.']) && ending(n) == ending(own)
    };
    let name = wanted.map(str::trim).filter(plain).unwrap_or(own);
    // A dot in front would hide it from the person who just asked for it.
    let shown = name.trim_start_matches('.');
    Ok(if shown.is_empty() { "download".into() } else { shown.to_string() })
}

/// Removes what an unfinished copy left: the temporary file, and the folders made for it while they are still empty.
struct Undo {
    temp: PathBuf,
    made: Vec<PathBuf>,
    done: bool,
}

impl Drop for Undo {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.temp);
        if !self.done {
            for dir in &self.made {
                let _ = std::fs::remove_dir(dir);
            }
        }
    }
}

/// Give `temp` the name `dest`, only if nothing has it. A hard link does both in one step; a disk without them (exFAT,
/// some network folders) gets the name reserved with an empty file first, which the rename then replaces.
fn place(temp: &Path, dest: &Path) -> std::io::Result<()> {
    match std::fs::hard_link(temp, dest) {
        Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => reserve_and_rename(temp, dest),
        other => other,
    }
}

fn reserve_and_rename(temp: &Path, dest: &Path) -> std::io::Result<()> {
    drop(std::fs::OpenOptions::new().write(true).create_new(true).open(dest)?);
    std::fs::rename(temp, dest).inspect_err(|_| {
        let _ = std::fs::remove_file(dest);
    })
}

/// The workspace's folder as `host.fs` sees it, for writing. Refuses with `no_workspace_folder` when there is none.
fn workspace_roots(env: &dyn HostEnv, ctx: &Context) -> MiniResult<Roots> {
    let grant = json!({ "roots": ["${workspace}"], "mode": "rw" });
    Roots::from_constraints(&grant, env, ctx, true)?.ok_or_else(|| MiniError::internal("the workspace's folder could not be read"))
}

/// Whether an earlier copy is still where it was put: a plain file inside the workspace's folder.
pub fn still_there(env: &dyn HostEnv, ctx: &Context, path: &str) -> bool {
    let Ok(roots) = workspace_roots(env, ctx) else { return false };
    roots
        .resolve_nofollow(&roots.first().join(path))
        .is_ok_and(|(p, exists)| exists && std::fs::symlink_metadata(p).is_ok_and(|md| md.is_file()))
}

/// The folder part of a kept path, in the form [`Kept::path`] has, for telling whether a copy lies in `folder` already.
pub fn same_folder(path: &str, folder: &str) -> bool {
    folder_parts(folder).is_ok_and(|parts| parts.join("/") == path.rsplit_once('/').map_or("", |(dir, _)| dir))
}

/// Copy `keep.source` into the workspace's folder as a new file. Blocking: call it off the async threads.
///
/// The workspace is the one `ctx` names and its folder is read once, at the start, so a switch meanwhile changes nothing.
/// The source is only read; `std::fs::copy` takes its extended attributes along on macOS (the quarantine mark) and its
/// alternate streams on Windows (the same mark there).
pub fn keep(env: &dyn HostEnv, ctx: &Context, keep: &Keep<'_>) -> MiniResult<Kept> {
    let parts = folder_parts(keep.folder)?;
    let roots = workspace_roots(env, ctx)?;
    let root = roots.first().to_path_buf();
    check_source(keep.source, keep.size)?;
    if let Some(path) = keep.source.canonicalize().ok().and_then(|p| plain_rel(&root, &p)) {
        return Ok(Kept { path, size: keep.size, copied: false });
    }
    if keep.size > MAX_KEEP {
        return Err(refuse(ErrorCode::InvalidInput, "too_large", "The file is larger than 2 GB, which is too large to keep a copy of."));
    }
    let name = copy_name(keep.source, keep.name)?;

    let asked = parts.iter().fold(root.clone(), |p, part| p.join(part));
    let (dir, exists) = roots.resolve(&asked)?;
    // A link inside the folder may lead to a hidden one; where it leads is what counts.
    plain_rel(&root, &dir).ok_or_else(hidden)?;
    let not_a_folder = || refuse(ErrorCode::Conflict, "not_a_folder", "There is a file with that folder's name.");
    let mut undo = Undo { temp: dir.join(format!(".mini-keep-{}", hex::encode(rand::random::<[u8; 8]>()))), made: Vec::new(), done: false };
    if !exists {
        undo.made = dir.ancestors().take_while(|p| *p != root && std::fs::symlink_metadata(p).is_err()).map(Path::to_path_buf).collect();
        std::fs::create_dir_all(&dir).map_err(|e| match e.kind() {
            std::io::ErrorKind::NotADirectory | std::io::ErrorKind::AlreadyExists => not_a_folder(),
            _ => copy_err(e),
        })?;
    }
    if !dir.is_dir() {
        return Err(not_a_folder());
    }
    // Looked at again now that it is there: someone may have put a link where a folder was to be made.
    if roots.resolve(&dir)?.0 != dir {
        return Err(MiniError::forbidden("that path is outside the folders this app may use"));
    }

    let copied = std::fs::copy(keep.source, &undo.temp).map_err(copy_err)?;
    // Changed while it was read: the copy would be neither the old file nor the new one.
    check_source(keep.source, keep.size)?;
    if copied != keep.size {
        return Err(refuse(ErrorCode::Conflict, "source_changed", "The downloaded file has changed since it was downloaded."));
    }

    let mut taken: std::collections::HashSet<String> =
        std::fs::read_dir(&dir).map_err(|e| io_err(e, "folder"))?.flatten().map(|e| e.file_name().to_string_lossy().to_lowercase()).collect();
    for _ in 0..NAME_TRIES {
        let free = next_free_name(&name, &taken);
        let dest = dir.join(&free);
        match place(&undo.temp, &dest) {
            Ok(()) => {
                undo.done = true;
                let path = plain_rel(&root, &dest).ok_or_else(hidden)?;
                return Ok(Kept { path, size: copied, copied: true });
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                taken.insert(free.to_lowercase());
            }
            Err(e) => return Err(copy_err(e)),
        }
    }
    Err(refuse(ErrorCode::Conflict, "name_taken", "Too many files there have that name."))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::{ctx, FakeEnv};
    use std::collections::HashSet;
    use std::sync::Arc;

    struct Place {
        _dir: tempfile::TempDir,
        env: Arc<FakeEnv>,
        root: PathBuf,
        downloads: PathBuf,
    }

    fn place_with(workspace: bool) -> Place {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let (root, downloads) = (base.join("work"), base.join("Downloads"));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::create_dir_all(&downloads).unwrap();
        let env = FakeEnv::new(base.join("profile"), workspace.then(|| root.clone()));
        Place { _dir: dir, env, root, downloads }
    }

    impl Place {
        fn file(&self, name: &str, text: &str) -> PathBuf {
            let p = self.downloads.join(name);
            std::fs::write(&p, text).unwrap();
            p
        }
        fn keep(&self, source: &Path, size: u64, folder: &str, name: Option<&str>) -> MiniResult<Kept> {
            keep(self.env.as_ref(), &ctx("ws"), &Keep { source, size, folder, name })
        }
        fn names(&self, dir: &str) -> Vec<String> {
            let mut v: Vec<String> = std::fs::read_dir(self.root.join(dir)).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
            v.sort();
            v
        }
    }

    fn reason(e: MiniError) -> String {
        e.detail.and_then(|d| d["reason"].as_str().map(String::from)).unwrap_or_else(|| format!("{:?}", e.code))
    }

    #[test]
    fn a_copy_lands_in_a_new_folder_and_the_download_stays() {
        let p = place_with(true);
        let src = p.file("q3.csv", "a,b\n1,2\n");
        let kept = p.keep(&src, 8, "marketing/downloads", None).unwrap();
        assert_eq!(kept, Kept { path: "marketing/downloads/q3.csv".into(), size: 8, copied: true });
        assert_eq!(std::fs::read_to_string(p.root.join(&kept.path)).unwrap(), "a,b\n1,2\n");
        assert_eq!(std::fs::read_to_string(&src).unwrap(), "a,b\n1,2\n", "copied, never moved");
        assert_eq!(p.names("marketing/downloads"), ["q3.csv"], "nothing temporary is left");
        assert!(still_there(p.env.as_ref(), &ctx("ws"), &kept.path));
        std::fs::remove_file(p.root.join(&kept.path)).unwrap();
        assert!(!still_there(p.env.as_ref(), &ctx("ws"), &kept.path));
        assert!(!still_there(p.env.as_ref(), &ctx("ws"), "../Downloads/q3.csv"));
        assert_eq!(p.keep(&src, 8, "", None).unwrap().path, "q3.csv", "the workspace's own folder");
    }

    #[test]
    fn a_taken_name_gets_the_next_free_one_and_nothing_is_replaced() {
        let p = place_with(true);
        std::fs::create_dir_all(p.root.join("d")).unwrap();
        std::fs::write(p.root.join("d/Report.csv"), "mine").unwrap();
        let src = p.file("report (1).csv", "new");
        assert_eq!(p.keep(&src, 3, "d", Some("report.csv")).unwrap().path, "d/report 2.csv");
        assert_eq!(p.keep(&src, 3, "d", Some("report.csv")).unwrap().path, "d/report 3.csv");
        assert_eq!(std::fs::read_to_string(p.root.join("d/Report.csv")).unwrap(), "mine");
        // Taken between the look and the move: refused by the disk, not written over.
        let temp = p.file("t", "x");
        let there = p.root.join("d/Report.csv");
        assert_eq!(super::place(&temp, &there).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(reserve_and_rename(&temp, &there).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read_to_string(&there).unwrap(), "mine");
        reserve_and_rename(&temp, &p.root.join("d/moved")).unwrap();
        assert_eq!(std::fs::read_to_string(p.root.join("d/moved")).unwrap(), "x");
    }

    #[test]
    fn free_names_follow_the_rule_of_files() {
        let set = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<HashSet<_>>();
        assert_eq!(next_free_name("a.csv", &set(&[])), "a.csv");
        assert_eq!(next_free_name("a.csv", &set(&["a.csv"])), "a 2.csv");
        assert_eq!(next_free_name("A.csv", &set(&["a.csv", "a 2.csv"])), "A 3.csv");
        assert_eq!(next_free_name("report 2.csv", &set(&["report.csv", "report 2.csv"])), "report 3.csv");
        assert_eq!(next_free_name("Budget 2024.csv", &set(&["budget 2024.csv"])), "Budget 2024 2.csv");
        assert_eq!(next_free_name("Makefile", &set(&["makefile"])), "Makefile 2");
        let long = format!("{}.csv", "é".repeat(125));
        let next = next_free_name(&long, &set(&[&long]));
        assert!(next.len() <= NAME_MAX && next.ends_with(" 2.csv"), "{next}");
    }

    #[test]
    fn a_folder_outside_or_hidden_is_refused() {
        let p = place_with(true);
        let src = p.file("a.txt", "x");
        for bad in ["..", "a/../..", "../Downloads", "/etc", "~", "~/x", "${home}/x", "a\0b"] {
            assert_eq!(reason(p.keep(&src, 1, bad, None).unwrap_err()), "bad_folder", "{bad}");
        }
        for bad in [".git/hooks", ".mini", "a/.claude"] {
            assert_eq!(reason(p.keep(&src, 1, bad, None).unwrap_err()), "hidden_folder", "{bad}");
        }
        assert!(p.names("").is_empty(), "nothing was made");
        std::fs::write(p.root.join("file"), "x").unwrap();
        for bad in ["file", "file/sub"] {
            assert!(p.keep(&src, 1, bad, None).is_err(), "{bad}");
        }
        assert_eq!(p.names(""), ["file"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_workspace_or_into_a_hidden_folder_is_refused() {
        use std::os::unix::fs::symlink;
        let p = place_with(true);
        let src = p.file("a.txt", "x");
        let outside = p.downloads.join("out");
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::create_dir_all(p.root.join(".git")).unwrap();
        std::fs::create_dir_all(p.root.join("real")).unwrap();
        symlink(&outside, p.root.join("out")).unwrap();
        symlink(p.root.join(".git"), p.root.join("git")).unwrap();
        symlink(p.root.join("nowhere"), p.root.join("broken")).unwrap();
        symlink(p.root.join("real"), p.root.join("alias")).unwrap();
        assert_eq!(p.keep(&src, 1, "out", None).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(p.keep(&src, 1, "out/deeper", None).unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(reason(p.keep(&src, 1, "git", None).unwrap_err()), "hidden_folder");
        assert!(p.keep(&src, 1, "broken", None).is_err());
        assert!(std::fs::read_dir(&outside).unwrap().next().is_none());
        assert_eq!(p.keep(&src, 1, "alias", None).unwrap().path, "real/a.txt");
        // The download itself swapped for a link to something else.
        std::fs::remove_file(&src).unwrap();
        symlink("/etc/hostname", &src).unwrap();
        assert_eq!(reason(p.keep(&src, 1, "d", None).unwrap_err()), "source_changed");
        assert!(!p.root.join("d").exists());
    }

    #[test]
    fn a_download_that_changed_or_went_is_said() {
        let p = place_with(true);
        let src = p.file("a.txt", "12345");
        assert_eq!(reason(p.keep(&src, 4, "d", None).unwrap_err()), "source_changed");
        std::fs::remove_file(&src).unwrap();
        assert_eq!(reason(p.keep(&src, 5, "d", None).unwrap_err()), "source_gone");
        std::fs::create_dir(&src).unwrap();
        assert_eq!(reason(p.keep(&src, 5, "d", None).unwrap_err()), "source_changed");
        assert!(p.names("").is_empty());
    }

    #[test]
    fn too_large_a_file_and_a_full_disk_are_said() {
        let p = place_with(true);
        let src = p.downloads.join("big.iso");
        // Sparse: takes no room, and is refused before a byte is read.
        std::fs::File::create(&src).unwrap().set_len(MAX_KEEP + 1).unwrap();
        assert_eq!(reason(p.keep(&src, MAX_KEEP + 1, "d", None).unwrap_err()), "too_large");
        assert!(p.names("").is_empty());
        assert_eq!(reason(copy_err(std::io::ErrorKind::StorageFull.into())), "disk_full");
        assert_eq!(reason(copy_err(std::io::ErrorKind::QuotaExceeded.into())), "disk_full");
    }

    #[test]
    fn a_failed_copy_leaves_nothing() {
        let p = place_with(true);
        let made = p.root.join("a/b");
        std::fs::create_dir_all(&made).unwrap();
        let temp = made.join(".mini-keep-1");
        std::fs::write(&temp, "half").unwrap();
        drop(Undo { temp: temp.clone(), made: vec![made.clone(), p.root.join("a")], done: false });
        assert!(p.names("").is_empty());
        // A folder that got something else meanwhile stays.
        std::fs::create_dir_all(&made).unwrap();
        std::fs::write(made.join("other"), "x").unwrap();
        drop(Undo { temp, made: vec![made.clone(), p.root.join("a")], done: false });
        assert!(made.join("other").exists());
    }

    #[test]
    fn a_file_already_in_the_workspace_is_not_copied() {
        let p = place_with(true);
        std::fs::create_dir_all(p.root.join("Downloads")).unwrap();
        let src = p.root.join("Downloads/a.txt");
        std::fs::write(&src, "x").unwrap();
        assert_eq!(p.keep(&src, 1, "elsewhere", None).unwrap(), Kept { path: "Downloads/a.txt".into(), size: 1, copied: false });
        assert_eq!(p.names(""), ["Downloads"]);
    }

    #[test]
    fn a_workspace_with_no_folder_says_so() {
        let p = place_with(false);
        let src = p.file("a.txt", "x");
        assert_eq!(reason(p.keep(&src, 1, "d", None).unwrap_err()), "no_workspace_folder");
    }

    #[test]
    fn the_copy_keeps_the_kind_of_the_file() {
        let own = Path::new("/d/report (1).pdf");
        assert_eq!(copy_name(own, Some("Report.PDF")).unwrap(), "Report.PDF");
        for odd in ["run.command", "report", "../x.pdf", "a/b.pdf", "c:x.pdf", ".pdf", ".x.pdf", "x.pdf ."] {
            assert_eq!(copy_name(own, Some(odd)).unwrap(), "report (1).pdf", "{odd}");
        }
        assert_eq!(copy_name(Path::new("/d/.bashrc"), None).unwrap(), "bashrc");
    }

    #[test]
    fn folders_compare_as_they_are_kept() {
        assert!(same_folder("a/b/x.csv", "a/b/"));
        assert!(same_folder("a/b/x.csv", "./a//b"));
        assert!(same_folder("x.csv", ""));
        assert!(!same_folder("a/b/x.csv", "a"));
        assert!(!same_folder("a/b/x.csv", "../a/b"));
    }
}
