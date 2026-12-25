//! Which project a folder is in and which branch is checked out there, as a terminal's list says it (`repo` in
//! `docs/terminal-agent-protocol.md`): the nearest folder above that holds a repository, and what its `HEAD` names.
//!
//! It reads one or two small files and starts no program, so a list of thirty terminals costs next to nothing. Only the
//! folder and the branch's name leave the host: neither is more than the prompt of that terminal can say already.
use serde_json::{json, Value};
use std::io::Read;
use std::path::{Path, PathBuf};

/// Folders looked at on the way up.
const MAX_UP: usize = 64;
/// `HEAD` and a `.git` file hold one line; a longer file is not one.
const MAX_READ: u64 = 4096;
/// Letters of a commit shown when no branch is checked out, as git shows it.
const SHORT: usize = 7;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RepoHead {
    /// The project's own folder (of a linked worktree: that worktree's).
    pub root: String,
    /// `None` when no branch is checked out, or the repository keeps its branches where this does not look.
    pub branch: Option<String>,
    /// The short commit when no branch is checked out.
    pub commit: Option<String>,
}

impl RepoHead {
    pub fn to_json(&self) -> Value {
        json!({ "root": self.root, "branch": self.branch, "commit": self.commit })
    }
}

/// The repository `folder` is in, or `None`. A `.git` that holds no readable `HEAD` is not one, and the search goes on above it.
pub fn repo_head(folder: &Path) -> Option<RepoHead> {
    // A shell on Windows says its folder as the path of an address: /C:/code/shop.
    let bare = folder.to_str().and_then(|s| s.strip_prefix('/')).filter(|s| cfg!(windows) && s.as_bytes().get(1) == Some(&b':'));
    let folder = bare.map_or(folder, Path::new);
    if !folder.is_absolute() {
        return None;
    }
    folder.ancestors().take(MAX_UP).find_map(|dir| {
        let dot = dir.join(".git");
        let kind = std::fs::metadata(&dot).ok()?;
        let git = if kind.is_dir() { dot } else { pointed(dir, &dot)? };
        let (branch, commit) = head(&small(&git.join("HEAD"))?)?;
        Some(RepoHead { root: dir.to_string_lossy().into_owned(), branch, commit })
    })
}

/// Where a `.git` file (a linked worktree, a submodule) says the repository's own folder is.
fn pointed(dir: &Path, file: &Path) -> Option<PathBuf> {
    let text = small(file)?;
    let to = text.strip_prefix("gitdir:")?.trim();
    (!to.is_empty()).then(|| dir.join(to))
}

/// A short regular file. A pipe or a device in its place would wait for ever, so its kind is asked first.
fn small(path: &Path) -> Option<String> {
    if !std::fs::metadata(path).ok()?.is_file() {
        return None;
    }
    let mut text = String::new();
    std::fs::File::open(path).ok()?.take(MAX_READ).read_to_string(&mut text).ok()?;
    Some(text)
}

/// What `HEAD` says: a branch, or the commit that is checked out by itself. `None` when it is no `HEAD`.
fn head(text: &str) -> Option<(Option<String>, Option<String>)> {
    let line = text.lines().next()?.trim_end();
    if let Some(name) = line.strip_prefix("ref:").map(str::trim) {
        let branch = name.strip_prefix("refs/heads/").filter(|b| !b.is_empty() && *b != ".invalid" && !b.chars().any(char::is_control));
        return name.starts_with("refs/").then(|| (branch.map(String::from), None));
    }
    let commit = line.len() >= 40 && line.bytes().all(|b| b.is_ascii_hexdigit());
    commit.then(|| (None, Some(line[..SHORT].to_string())))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::{create_dir_all, write};

    fn at(root: &Path, branch: Option<&str>, commit: Option<&str>) -> Option<RepoHead> {
        Some(RepoHead { root: root.to_string_lossy().into_owned(), branch: branch.map(String::from), commit: commit.map(String::from) })
    }

    #[test]
    fn the_nearest_repository_above_and_its_branch() {
        let tmp = tempfile::tempdir().unwrap();
        let shop = tmp.path().join("shop");
        create_dir_all(shop.join(".git")).unwrap();
        create_dir_all(shop.join("packages/ui/src")).unwrap();
        // An empty `.git` is no repository, in the project or on the way up to it.
        create_dir_all(shop.join("packages/ui/.git")).unwrap();
        assert_eq!(repo_head(&shop), None);
        write(shop.join(".git/HEAD"), "ref: refs/heads/ana/rota-fix\n").unwrap();
        assert_eq!(repo_head(&shop), at(&shop, Some("ana/rota-fix"), None));
        assert_eq!(repo_head(&shop.join("packages/ui/src")), at(&shop, Some("ana/rota-fix"), None));
        assert_eq!(repo_head(&shop.join("not/there")), at(&shop, Some("ana/rota-fix"), None));
        assert_eq!(repo_head(Path::new("shop")), None);
        write(shop.join(".git/HEAD"), "4f1d2c3b4a5968778695a4b3c2d1e0f123456789\n").unwrap();
        assert_eq!(repo_head(&shop), at(&shop, None, Some("4f1d2c3")));
        // Branches kept in a table: the place is known, the name is not.
        write(shop.join(".git/HEAD"), "ref: refs/heads/.invalid\n").unwrap();
        assert_eq!(repo_head(&shop), at(&shop, None, None));
    }

    #[test]
    fn a_linked_worktree_is_a_project_of_its_own() {
        let tmp = tempfile::tempdir().unwrap();
        let (main, side) = (tmp.path().join("shop"), tmp.path().join("shop-fix"));
        create_dir_all(main.join(".git/worktrees/shop-fix")).unwrap();
        create_dir_all(&side).unwrap();
        write(main.join(".git/worktrees/shop-fix/HEAD"), "ref: refs/heads/fix\n").unwrap();
        write(side.join(".git"), "gitdir: ../shop/.git/worktrees/shop-fix\n").unwrap();
        assert_eq!(repo_head(&side), at(&side, Some("fix"), None));
        write(side.join(".git"), format!("gitdir: {}\n", main.join(".git/worktrees/shop-fix").display())).unwrap();
        assert_eq!(repo_head(&side), at(&side, Some("fix"), None));
    }

    #[test]
    fn nothing_but_a_branch_or_a_commit_is_ever_passed_on() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("x");
        create_dir_all(dir.join("secret")).unwrap();
        for (file, text) in [("HEAD", "password=hunter2\n"), ("HEAD", "ref: /etc/passwd\n"), ("HEAD", "ref: refs/heads/a\u{1b}[2J\n"), ("HEAD", "")] {
            write(dir.join("secret").join(file), text).unwrap();
            write(dir.join(".git"), "gitdir: secret\n").unwrap();
            assert_eq!(repo_head(&dir).and_then(|r| r.branch.or(r.commit)), None, "{text:?}");
        }
        write(dir.join(".git"), "root:x:0:0\n").unwrap();
        assert_eq!(repo_head(&dir), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_pipe_in_the_place_of_head_is_not_waited_for() {
        let tmp = tempfile::tempdir().unwrap();
        create_dir_all(tmp.path().join(".git")).unwrap();
        let path = std::ffi::CString::new(tmp.path().join(".git/HEAD").to_string_lossy().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
        assert_eq!(repo_head(tmp.path()), None);
    }
}
