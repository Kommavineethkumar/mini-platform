//! `commitExactly`: a commit of exactly the files, or parts of files, that are named. It is put together in an index of its
//! own, so what the person has staged is never moved out of the way and back: stopped at any point, the repository is either
//! as it was or has the whole commit. The hooks run as for any commit and see that index, as with `git commit --only`.
use super::amending::{commit_with_message, last_unsent};
use super::merging::need_settled;
use super::*;
use std::ffi::OsString;
use std::sync::atomic::{AtomicU64, Ordering};

/// Most parts of one file that are named one by one.
const MAX_PARTS: usize = 1000;
/// How long another git command may keep the index before it is left as it is.
const LOCK_TRIES: u32 = 30;
const LOCK_REST: Duration = Duration::from_millis(100);
/// Files a stopped Mini left behind are taken away once they are this old.
const LEFT_BEHIND: Duration = Duration::from_secs(3600);

enum What {
    /// As it is on disk; gone there, it is gone in the commit.
    Whole,
    /// Out of git, whatever is on disk.
    Untrack,
    Parts { hash: String, heads: Vec<String> },
}
struct Item { path: String, what: What }

fn items(repo: &Repo, args: &Value) -> MiniResult<Vec<Item>> {
    let list = args.get("files").and_then(Value::as_array).filter(|l| !l.is_empty()).ok_or_else(|| MiniError::invalid("name the `files` to commit"))?;
    if list.len() > MAX_PATHS { return Err(MiniError::invalid(format!("at most {MAX_PATHS} files at a time"))); }
    let mut out: Vec<Item> = Vec::new();
    for f in list {
        let path = path_arg(repo, f)?;
        if path.contains(['\n', '\r']) { return Err(MiniError::invalid("a path with a line break in it is not supported here")); }
        if out.iter().any(|i| i.path == path) { return Err(MiniError::invalid(format!("`{path}` is named twice"))); }
        let what = match f.get("hunks") {
            None | Some(Value::Null) => if opt_bool(f, "untrack").unwrap_or(false) { What::Untrack } else { What::Whole },
            Some(Value::Array(h)) if !h.is_empty() && h.len() <= MAX_PARTS => What::Parts {
                hash: arg_str(f, "patchHash")?.to_string(),
                heads: h.iter().map(|x| x.as_str().map(String::from)).collect::<Option<_>>().ok_or_else(|| MiniError::invalid("`hunks` must be hunk headers"))?,
            },
            Some(_) => return Err(MiniError::invalid(format!("`hunks` must be a list of 1 to {MAX_PARTS} hunk headers"))),
        };
        out.push(Item { path, what });
    }
    Ok(out)
}

/// A file of ours beside the index, gone again when this is dropped, with git's own lock on it.
struct Beside(PathBuf);
impl Beside {
    fn new(index: &Path, kind: &str) -> Beside {
        static N: AtomicU64 = AtomicU64::new(0);
        Beside(index.with_file_name(format!("mini-{kind}-{}-{}", std::process::id(), N.fetch_add(1, Ordering::Relaxed))))
    }
}
impl Drop for Beside {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
        let _ = std::fs::remove_file(with_lock(&self.0));
    }
}
fn with_lock(p: &Path) -> PathBuf { let mut name = p.file_name().unwrap_or_default().to_os_string(); name.push(".lock"); p.with_file_name(name) }

fn sweep(index: &Path) {
    let Some(entries) = index.parent().and_then(|d| std::fs::read_dir(d).ok()) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if !["mini-next-", "mini-after-", "mini-side-"].iter().any(|p| name.starts_with(p)) { continue; }
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a > LEFT_BEHIND);
        if old { let _ = std::fs::remove_file(e.path()); }
    }
}

fn run_with(repo: &Repo, index: &Path, args: &[String], input: Option<Vec<u8>>) -> MiniResult<GitOut> {
    run_git_raw(&repo.top, args, input, TIMEOUT, &[("GIT_INDEX_FILE".to_string(), OsString::from(index))]).map(text_out)
}
fn ok_with(repo: &Repo, index: &Path, args: &[String], input: Option<Vec<u8>>) -> MiniResult<GitOut> {
    let out = run_with(repo, index, args, input)?;
    if out.code == Some(0) { Ok(out) } else { Err(git_failed(&out)) }
}

/// The index as it is, copied with its time: git tells by that which files it has to look into again.
fn copy_index(from: &Path, to: &Path) -> MiniResult<()> {
    let bad = |e| io_err(e, "the git index");
    match std::fs::read(from) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(bad(e)),
        Ok(raw) => {
            let time = std::fs::metadata(from).and_then(|m| m.modified()).map_err(bad)?;
            let mut f = std::fs::File::create(to).map_err(bad)?;
            f.write_all(&raw).and_then(|()| f.set_modified(time)).map_err(bad)
        }
    }
}

/// What git holds for a path: its mode and its id.
type Entry = Option<(String, String)>;
fn in_index(repo: &Repo, index: &Path, path: &str) -> MiniResult<Entry> {
    let out = ok_with(repo, index, &[s("ls-files"), s("-s"), s("-z"), s("--"), s(path)], None)?;
    let first = out.stdout.split('\0').next().unwrap_or("").split('\t').next().unwrap_or("").to_string();
    let mut w = first.split(' ');
    Ok(match (w.next(), w.next()) { (Some(m), Some(id)) if !id.is_empty() => Some((s(m), s(id))), _ => None })
}
fn in_commit(repo: &Repo, rev: &str, path: &str) -> MiniResult<Entry> {
    let out = git_ok(&repo.top, &[s("ls-tree"), s("-z"), s(rev), s("--"), s(path)])?;
    let first = out.stdout.split('\0').next().unwrap_or("").split('\t').next().unwrap_or("").to_string();
    let w: Vec<&str> = first.split(' ').collect();
    Ok(if w.len() == 3 { Some((s(w[0]), s(w[2]))) } else { None })
}

/// What stays staged of a file of which parts were committed: `mine` (what is staged) with the change from `base` to `new` in it
/// too. `None` when the two can't be told apart.
fn still_staged(repo: &Repo, index: &Path, mine: &Entry, base: &Entry, new: &Entry) -> MiniResult<Option<Entry>> {
    if mine == base || mine == new { return Ok(Some(new.clone())); }
    let (Some(mine), Some(base), Some(new)) = (mine, base, new) else { return Ok(None) };
    let mut sides = Vec::new();
    for (_, id) in [mine, base, new] {
        let raw = run_git_raw(&repo.top, &[s("cat-file"), s("blob"), id.clone()], None, TIMEOUT, &[])?;
        if raw.code != Some(0) || raw.truncated { return Ok(None); }
        let side = Beside::new(index, "side");
        std::fs::write(&side.0, &raw.stdout).map_err(|e| io_err(e, "a file of git's"))?;
        sides.push(side);
    }
    let mut a = vec![s("merge-file"), s("-p"), s("-q")];
    a.extend(sides.iter().map(|x| x.0.to_string_lossy().into_owned()));
    let both = run_git_raw(&repo.top, &a, None, TIMEOUT, &[])?;
    if both.code != Some(0) || both.truncated { return Ok(None); }
    let id = run_git_input(&repo.top, &[s("hash-object"), s("-w"), s("--stdin")], Some(both.stdout))?;
    if id.code != Some(0) { return Err(git_failed(&id)); }
    Ok(Some(Some((mine.0.clone(), id.stdout.trim().to_string()))))
}

/// Put the named parts of `path` into `next`, which holds the last commit's version of it.
fn put_parts(repo: &Repo, next: &Path, path: &str, hash: &str, heads: &[String]) -> MiniResult<()> {
    let stale = || refuse("patch_stale", format!("{path} changed since its parts were picked."), json!({ "path": path }));
    let diff = op_diff(repo, &json!({ "paths": [path], "base": "HEAD" }))?;
    if diff["truncated"] == true { return Err(MiniError::invalid("Cannot commit parts of a truncated patch")); }
    if diff["patchHash"].as_str() != Some(hash) { return Err(stale()); }
    let patch = pick_hunks(&diff, heads, false).map_err(|e| if e.message.contains("no longer") { stale() } else { e })?;
    let out = run_with(repo, next, &[s("apply"), s("--cached"), s("--whitespace=nowarn")], Some(patch.into_bytes()))?;
    if out.code == Some(0) { Ok(()) } else { Err(git_failed(&out)) }
}

/// Git's index now, with every committed path as the new commit has it and what else is staged as it was. False: another git
/// command kept the index, so it still has the old versions.
fn settle_index(repo: &Repo, index: &Path, was: Option<&str>, new: &str, items: &[Item]) -> MiniResult<bool> {
    let lock_path = with_lock(index);
    let mut tries = 0;
    let mut lock = loop {
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&lock_path) {
            Ok(f) => break f,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists && tries < LOCK_TRIES => { tries += 1; std::thread::sleep(LOCK_REST); }
            Err(_) => return Ok(false),
        }
    };
    struct Unlock<'a>(&'a Path, bool);
    impl Drop for Unlock<'_> { fn drop(&mut self) { if !self.1 { let _ = std::fs::remove_file(self.0); } } }
    let mut unlock = Unlock(&lock_path, false);

    let after = Beside::new(index, "after");
    copy_index(index, &after.0)?;
    // What a hook added goes in as well: it is in the commit.
    let list = match was {
        Some(w) => git_ok(&repo.top, &[s("diff-tree"), s("-r"), s("-z"), s("--no-renames"), s("--name-only"), s(w), s(new)])?,
        None => git_ok(&repo.top, &[s("ls-tree"), s("-r"), s("-z"), s("--name-only"), s(new)])?,
    };
    let mut paths: Vec<String> = items.iter().map(|i| i.path.clone()).collect();
    if !list.truncated { for p in split_z(&list.stdout) { if !paths.iter().any(|x| x == p) { paths.push(p.to_string()); } } }
    let mut info = String::new();
    for p in &paths {
        let now = in_commit(repo, new, p)?;
        let entry = if items.iter().any(|i| i.path == *p && matches!(i.what, What::Parts { .. })) {
            let base = match was { Some(w) => in_commit(repo, w, p)?, None => None };
            still_staged(repo, index, &in_index(repo, &after.0, p)?, &base, &now)?.unwrap_or(now)
        } else { now };
        match entry {
            Some((mode, id)) => info.push_str(&format!("{mode} {id}\t{p}\0")),
            None => info.push_str(&format!("0 {}\t{p}\0", "0".repeat(new.len()))),
        }
    }
    ok_with(repo, &after.0, &[s("update-index"), s("-z"), s("--index-info")], Some(info.into_bytes()))?;
    let raw = std::fs::read(&after.0).map_err(|e| io_err(e, "the git index"))?;
    lock.write_all(&raw).map_err(|e| io_err(e, "the git index"))?;
    drop(lock);
    std::fs::rename(&lock_path, index).map_err(|e| io_err(e, "the git index"))?;
    unlock.1 = true;
    Ok(true)
}

pub(super) fn op_commit_exactly(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let msg = arg_str(args, "message")?;
    if msg.trim().is_empty() || msg.len() > MAX_MESSAGE || msg.contains('\0') {
        return Err(MiniError::invalid("`message` must be a non-empty text under 64 KB"));
    }
    let items = items(repo, args)?;
    let amend = opt_bool(args, "amend").unwrap_or(false);
    let was = if amend { Some(last_unsent(repo, args, "changing the last commit")?) } else {
        need_settled(repo, "making a commit")?;
        let now = commit_id(repo, "HEAD")?;
        if now.as_deref() != opt_str(args, "head") {
            return Err(refuse("head_moved", "There is another last commit now than the one you saw. Look again first.", json!({ "head": now })));
        }
        now
    };
    let index = repo.top.join(git_ok(&repo.top, &[s("rev-parse"), s("--git-path"), s("index")])?.stdout.trim_end_matches(['\n', '\r']));
    sweep(&index);
    let next = Beside::new(&index, "next");
    // From the index there is, for what it knows of the files on disk, and then as the last commit.
    copy_index(&index, &next.0)?;
    ok_with(repo, &next.0, &match &was { Some(h) => vec![s("read-tree"), s("--reset"), h.clone()], None => vec![s("read-tree"), s("--empty")] }, None)?;

    let named = |f: fn(&What) -> bool| -> Vec<String> { items.iter().filter(|i| f(&i.what)).map(|i| i.path.clone()).collect() };
    let (whole, gone) = (named(|w| matches!(w, What::Whole)), named(|w| matches!(w, What::Untrack)));
    if !whole.is_empty() { ok_with(repo, &next.0, &[vec![s("add"), s("-A"), s("--")], whole].concat(), None)?; }
    if !gone.is_empty() { ok_with(repo, &next.0, &[vec![s("update-index"), s("--force-remove"), s("--")], gone].concat(), None)?; }
    for i in &items {
        let What::Parts { hash, heads } = &i.what else { continue };
        let Some(h) = &was else { return Err(MiniError::invalid("Before the first commit a file goes in whole")) };
        put_parts(repo, &next.0, &i.path, hash, heads)?;
        // Refused before anything happens, rather than losing what is staged of it.
        if still_staged(repo, &index, &in_index(repo, &index, &i.path)?, &in_commit(repo, h, &i.path)?, &in_index(repo, &next.0, &i.path)?)?.is_none() {
            return Err(refuse("staged_apart", format!("What is staged of {} can't be told apart from the parts that go in.", i.path), json!({ "path": i.path })));
        }
    }
    let tree = ok_with(repo, &next.0, &[s("write-tree")], None)?.stdout.trim().to_string();
    let same = match &was { Some(h) => git_ok(&repo.top, &[s("rev-parse"), format!("{h}^{{tree}}")])?.stdout.trim() == tree, None => false };
    if same && !amend { return Err(refuse("nothing_to_commit", "These files read as they did at the last commit.", json!({}))); }

    let mut a = vec![s("commit"), s("-q"), s("-m"), msg.to_string()];
    if amend { a.push(s("--amend")); }
    let out = run_with(repo, &next.0, &a, None)?;
    if out.code != Some(0) {
        if amend && out.stderr.contains("would make") && out.stderr.contains("empty") {
            return Err(refuse("nothing_to_commit", "With this the last commit would change nothing any more. Take it back instead.", json!({})));
        }
        return Err(git_failed(&out));
    }
    let commit = commit_with_message(repo, "HEAD")?;
    // The commit is made, whatever comes of this.
    let settled = settle_index(repo, &index, was.as_deref(), commit["sha"].as_str().unwrap_or("HEAD"), &items).unwrap_or(false);
    Ok(json!({ "commit": commit, "was": was, "settled": settled }))
}
