//! The files in a project that other programs act on by themselves: git's settings and hooks, Mini's own hooks, the
//! settings of coding agents and editors. A closed command that could write one would have its words carried out later,
//! outside the walls.
//!
//! Where namespaces or the macOS sandbox hold them read-only that is all there is to it. What those cannot hold (on Linux
//! a file that does not exist yet, and everything on a system without namespaces) is watched here while the command runs:
//! a change ends the command, what it wrote is moved aside and the file is as it was before.
use super::{Mode, Plan};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Kept as they are, whole. All at the top of the folder the command works in.
const KEPT: &[&str] = &[
    ".git", ".mini", ".claude", ".codex", ".cursor", ".gemini", ".agents", ".vscode", ".idea", ".husky", ".githooks", ".devcontainer",
    ".mcp.json", ".envrc",
];

/// Of those, what a program carries out by itself.
const FILES: &[&str] = &[
    ".git/config", ".git/config.worktree", ".git/commondir", ".git/info/attributes", ".mini/hooks.json", ".mini/worktree.json",
    ".claude/settings.json", ".claude/settings.local.json", ".codex/config.toml", ".codex/hooks.json", ".cursor/hooks.json", ".cursor/mcp.json",
    ".gemini/settings.json", ".vscode/tasks.json", ".vscode/settings.json", ".vscode/launch.json", ".devcontainer/devcontainer.json",
];
const FOLDERS: &[&str] = &[".git/hooks", ".husky", ".githooks", ".claude/hooks"];
const MAX_KEPT_BYTES: u64 = 1024 * 1024;
const MAX_PER_FOLDER: usize = 200;

/// The places of `root` that stay read-only, there or not.
pub(super) fn kept_places(root: &Path) -> Vec<PathBuf> {
    KEPT.iter().map(|n| root.join(n)).collect()
}

/// Whether `folder`, a real path in `root`, is or lies in one of them.
pub(crate) fn is_kept(root: &Path, folder: &Path) -> bool {
    folder.strip_prefix(root).is_ok_and(|r| r.components().any(|c| KEPT.iter().any(|k| c.as_os_str().eq_ignore_ascii_case(k))))
}

/// What stands at a path. Links are never followed.
#[derive(Clone, PartialEq, Debug)]
enum Stands {
    Nothing,
    Folder,
    Link(PathBuf),
    /// What it holds, and its permission bits.
    File(Vec<u8>, u32),
    /// Too large to keep a copy of: its size and when it last changed.
    Large(u64, Option<std::time::SystemTime>),
}

fn stands(path: &Path) -> Stands {
    let Ok(md) = std::fs::symlink_metadata(path) else { return Stands::Nothing };
    if md.file_type().is_symlink() {
        return Stands::Link(std::fs::read_link(path).unwrap_or_default());
    }
    if md.is_dir() {
        return Stands::Folder;
    }
    if !md.is_file() || md.len() > MAX_KEPT_BYTES {
        return Stands::Large(md.len(), md.modified().ok());
    }
    #[cfg(unix)]
    let mode = std::os::unix::fs::PermissionsExt::mode(&md.permissions()) & 0o777;
    #[cfg(not(unix))]
    let mode = 0;
    std::fs::read(path).map(|b| Stands::File(b, mode)).unwrap_or(Stands::Large(md.len(), md.modified().ok()))
}

#[cfg_attr(not(unix), allow(dead_code))]
pub(crate) struct Guard {
    root: PathBuf,
    aside: PathBuf,
    /// The kept places the walls do not hold, by name.
    names: Vec<&'static str>,
    before: BTreeMap<PathBuf, Stands>,
}

impl Guard {
    pub fn new(plan: &Plan, mode: Mode) -> Guard {
        let held = |name: &str| match mode {
            Mode::Seatbelt => true,
            // A read-only mount needs something to be mounted on, and holds what a link points at, not the link.
            Mode::Namespaces => matches!(stands(&plan.root.join(name)), Stands::Folder | Stands::File(..) | Stands::Large(..)),
            Mode::Strict => false,
        };
        let names: Vec<&'static str> = KEPT.iter().copied().filter(|n| !held(n)).collect();
        let aside = plan.home.parent().unwrap_or(&plan.home).join("set-aside");
        let mut guard = Guard { root: plan.root.clone(), aside, names, before: BTreeMap::new() };
        guard.before = guard.look();
        guard
    }

    /// Everything watched, as it stands now. Folders are listed with what is in them, so a new file shows up.
    fn look(&self) -> BTreeMap<PathBuf, Stands> {
        let mut out = BTreeMap::new();
        for name in &self.names {
            let top = stands(&self.root.join(name));
            let open = matches!(top, Stands::Folder);
            if !matches!(top, Stands::Nothing | Stands::Folder) {
                out.insert(PathBuf::from(name), top);
            }
            if !open {
                continue; // nothing below it, or a link that is itself what is watched
            }
            let of = |list: &'static [&'static str]| list.iter().filter(move |f| Path::new(f).starts_with(name));
            let mut files: Vec<PathBuf> = of(FILES).map(PathBuf::from).collect();
            let mut folders: Vec<PathBuf> = of(FOLDERS).map(PathBuf::from).collect();
            if *name == ".git" {
                for module in self.children(Path::new(".git/modules")) {
                    files.push(module.join("config"));
                    folders.push(module.join("hooks"));
                }
            }
            for folder in folders {
                match stands(&self.root.join(&folder)) {
                    Stands::Folder => files.extend(self.children(&folder)),
                    Stands::Nothing => {}
                    other => { out.insert(folder, other); }
                }
            }
            for file in files {
                match stands(&self.root.join(&file)) {
                    Stands::Nothing | Stands::Folder => {}
                    other => { out.insert(file, other); }
                }
            }
        }
        out
    }

    fn children(&self, folder: &Path) -> Vec<PathBuf> {
        std::fs::read_dir(self.root.join(folder)).into_iter().flatten().flatten().take(MAX_PER_FOLDER).map(|e| folder.join(e.file_name())).collect()
    }

    /// What the command changed that something else would act on.
    pub fn changed(&self) -> Vec<PathBuf> {
        if self.names.is_empty() {
            return Vec::new();
        }
        let now = self.look();
        let nothing = Stands::Nothing;
        self.before.keys().chain(now.keys().filter(|k| !self.before.contains_key(*k)))
            .filter(|p| {
                let (was, is) = (self.before.get(*p).unwrap_or(&nothing), now.get(*p).unwrap_or(&nothing));
                was != is && !(*was == Stands::Nothing && harmless(p, is))
            })
            .cloned()
            .collect()
    }

    /// Put every changed file back as it was, and keep what the command wrote in a folder of its own. Called once the
    /// command has ended. Returns the names, for the answer.
    pub fn put_back(&self) -> Vec<String> {
        let changed = self.changed();
        if changed.is_empty() {
            return Vec::new();
        }
        #[cfg(unix)]
        if let Err(e) = self.restore(&changed) {
            tracing::warn!("a file a closed command changed could not be put back: {e}");
        }
        changed.iter().map(|p| p.to_string_lossy().into_owned()).collect()
    }

    #[cfg(unix)]
    fn restore(&self, changed: &[PathBuf]) -> std::io::Result<()> {
        use super::dirs::Dir;
        use std::io::Write;
        let aside = self.aside.join(format!("{:013}-{:04x}", mini_contract::now_ms(), rand::random::<u16>()));
        std::fs::create_dir_all(&aside)?;
        let (root, aside) = (Dir::open(&self.root)?, Dir::open(&aside)?);
        // What stands in the way of a folder goes first (a link where `.git` was), then what belongs inside.
        let mut order: Vec<&PathBuf> = changed.iter().collect();
        order.sort_by_key(|p| p.components().count());
        let mut result = Ok(());
        for rel in order {
            let one = || -> std::io::Result<()> {
                let was = self.before.get(rel);
                let (here, name) = root.parent_of(rel, was.is_some())?;
                if here.exists(name) {
                    let (there, _) = aside.parent_of(rel, true)?;
                    if here.rename(name, &there, name).is_err() {
                        // Another disk: a copy does as well, and then the original goes.
                        std::io::copy(&mut here.read(name)?, &mut there.create(name, 0o600)?)?;
                        here.unlink(name)?;
                    }
                }
                match was {
                    Some(Stands::File(bytes, mode)) => here.create(name, *mode)?.write_all(bytes),
                    Some(Stands::Link(to)) => here.link_to(to, name),
                    _ => Ok(()),
                }
            };
            if let Err(e) = one() {
                result = Err(e);
            }
        }
        result
    }
}

/// A new file that starts nothing: what `git init` leaves behind.
fn harmless(path: &Path, is: &Stands) -> bool {
    let Stands::File(bytes, _) = is else { return false };
    if path.starts_with(".git/hooks") {
        return path.extension().is_some_and(|e| e == "sample");
    }
    path == Path::new(".git/config") && std::str::from_utf8(bytes).is_ok_and(harmless_git_config)
}

/// Git settings can name programs to run (`core.fsmonitor`, filters, aliases, `include`), so only the few lines a new
/// repository or a plain remote has are let through.
fn harmless_git_config(text: &str) -> bool {
    let mut section = String::new();
    text.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with(['#', ';'])).all(|line| {
        if let Some(head) = line.strip_prefix('[') {
            let Some(head) = head.strip_suffix(']') else { return false };
            section = head.split([' ', '\t', '"', '.']).next().unwrap_or_default().to_ascii_lowercase();
            return matches!(section.as_str(), "core" | "remote" | "branch" | "user" | "init");
        }
        let (key, value) = line.split_once('=').map_or((line, ""), |(k, v)| (k.trim(), v.trim()));
        if line.ends_with('\\') {
            return false;
        }
        match (section.as_str(), key.to_ascii_lowercase().as_str()) {
            ("core", "repositoryformatversion" | "filemode" | "bare" | "logallrefupdates" | "ignorecase" | "precomposeunicode" | "symlinks") => true,
            ("remote", "fetch") | ("branch", "remote" | "merge") | ("user", "name" | "email") | ("init", "defaultbranch") => true,
            // `ext::` and its like name a program.
            ("remote", "url") => !value.contains("::") && !value.starts_with(['-', '"']),
            _ => false,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_new_repository_is_let_through_and_one_that_names_a_program_is_not() {
        assert!(harmless_git_config("[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n[remote \"origin\"]\n\turl = https://github.com/a/b\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n"));
        for bad in [
            "[core]\n\tfsmonitor = touch x\n", "[core]\n\thooksPath = ./h\n", "[core]\n\tsshCommand = x\n", "[filter \"x\"]\n\tclean = x\n", "[include]\n\tpath = x\n",
            "[remote \"o\"]\n\turl = ext::sh -c x\n", "[core] fsmonitor = x\n", "[alias]\n\ts = !x\n", "[core]\n\tbare = false \\\n", "[remote \"o\"]\n\tuploadpack = x\n",
            "[diff \"x\"]\n\ttextconv = x\n", "[credential]\n\thelper = x\n", "[remote.o]\n\tvcs = x\n",
        ] {
            assert!(!harmless_git_config(bad), "{bad}");
        }
    }
}
