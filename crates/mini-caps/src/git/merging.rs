//! A merge that may stop (`merge` with `keepConflicts`), and a merge, rebase, cherry-pick or revert that did: what is in
//! progress (`mergeState`), the three versions of a clashing file (`conflicts`), saying it is settled (`resolve`), and going
//! on, past a commit, or back (`mergeContinue`, `mergeSkip`, `mergeAbort`).
use super::*;
use std::io::{BufRead, BufReader};

/// Continuing a rebase replays every commit that is left, hooks included.
const CONTINUE_TIMEOUT: Duration = Duration::from_secs(120);
/// How long git makes its conflict markers unless an attribute says otherwise.
const MARKER: usize = 7;
const MAX_MARKER_LINES: usize = 50;

/// What the repository is in the middle of.
#[derive(Default)]
pub(super) struct State {
    /// `merge`, `rebase`, `cherryPick`, `revert` or `am` (applying mailed patches), or `None`.
    pub kind: Option<&'static str>,
    /// The branch it happens to: the one checked out, or the one being rebased.
    branch: Option<String>,
    /// The commit coming in: the other branch's tip, or the commit being replayed, picked or reverted.
    incoming: Option<Value>,
    /// What a rebase puts the branch on top of.
    onto: Option<Value>,
    step: Option<u64>,
    steps: Option<u64>,
    /// Files with a clash that is not settled.
    pub conflicts: Vec<String>,
}

impl State {
    pub fn to_json(&self) -> Value {
        let label = |c: &Option<Value>| c.as_ref().map(|c| c["name"].as_str().or(c["short"].as_str()).unwrap_or_default().to_string());
        // In a rebase git calls the branch below "ours" and the person's own commits "theirs".
        let (ours, theirs) = if self.kind == Some("rebase") { (label(&self.onto), self.branch.clone().or(label(&self.incoming))) } else { (self.branch.clone(), label(&self.incoming)) };
        json!({
            "state": self.kind, "branch": self.branch, "incoming": self.incoming, "onto": self.onto, "step": self.step, "steps": self.steps,
            "ours": ours, "theirs": theirs, "conflicts": self.conflicts, "canContinue": self.kind.is_some_and(|k| k != "am") && self.conflicts.is_empty(),
        })
    }

    fn words(&self) -> &'static str {
        match self.kind {
            Some("rebase") => "a rebase",
            Some("cherryPick") => "a cherry-pick",
            Some("revert") => "a revert",
            Some("am") => "applying patches",
            _ => "a merge",
        }
    }
}

/// Files with an unsettled clash. Not `git diff`: that takes the index's lock to refresh it whatever `GIT_OPTIONAL_LOCKS`
/// says, and this is asked after every change, just when a press may want the lock.
pub(super) fn conflicted_files(repo: &Repo) -> MiniResult<Vec<String>> {
    let out = git_ok(&repo.top, &[s("ls-files"), s("--unmerged"), s("-z")])?;
    let mut files: Vec<String> = split_z(&out.stdout).into_iter().filter_map(|l| l.split_once('\t')).map(|(_, p)| p.to_string()).collect();
    files.dedup(); // one line for each version, side by side
    Ok(files)
}

/// `{ sha, short, name, subject }` of a commit; `name` is a branch or tag that is exactly there.
fn describe(repo: &Repo, sha: &str) -> MiniResult<Option<Value>> {
    let log = run_git(&repo.top, &[s("log"), s("-1"), s("--no-show-signature"), format!("--format={LOG_FORMAT}"), s(sha), s("--")])?;
    let Some(c) = (log.code == Some(0)).then(|| parse_log(&log.stdout).pop()).flatten() else { return Ok(None) };
    let refs = git_ok(&repo.top, &[s("for-each-ref"), s("--points-at"), s(sha), s("--count=1"), s("--format=%(refname)"), s("refs/heads"), s("refs/remotes"), s("refs/tags")])?;
    let full = refs.stdout.trim();
    let name = ["refs/heads/", "refs/remotes/", "refs/tags/"].iter().find_map(|p| full.strip_prefix(p));
    Ok(Some(json!({ "sha": c["sha"], "short": c["short"], "name": name, "subject": c["subject"] })))
}

pub(super) fn merge_state(repo: &Repo) -> MiniResult<State> {
    let dir = PathBuf::from(git_ok(&repo.top, &[s("rev-parse"), s("--absolute-git-dir")])?.stdout.trim_end_matches(['\n', '\r']));
    // Only ids, numbers and branch names are ever taken from these files, so nothing else they may hold gets out.
    let read = |name: &str| -> Option<String> {
        let mut text = String::new();
        std::fs::File::open(dir.join(name)).ok()?.take(4096).read_to_string(&mut text).ok()?;
        text.lines().next().map(|l| l.trim().to_string())
    };
    let id = |name: &str| read(name).filter(|x| history::is_object_id(x));
    let num = |name: &str| read(name).and_then(|x| x.parse::<u64>().ok());

    let mut st = State { conflicts: conflicted_files(repo)?, ..State::default() };
    let (mut incoming, mut onto) = (None, None);
    for (folder, step, steps) in [("rebase-merge", "msgnum", "end"), ("rebase-apply", "next", "last")] {
        if st.kind.is_some() || !dir.join(folder).is_dir() { continue; }
        st.kind = Some(if dir.join(folder).join("applying").exists() { "am" } else { "rebase" });
        st.branch = read(&format!("{folder}/head-name")).and_then(|b| b.strip_prefix("refs/heads/").filter(|b| valid_branch(b)).map(String::from));
        st.step = num(&format!("{folder}/{step}"));
        st.steps = num(&format!("{folder}/{steps}"));
        onto = id(&format!("{folder}/onto"));
        incoming = id("REBASE_HEAD").or_else(|| id(&format!("{folder}/stopped-sha")));
    }
    if st.kind.is_none() {
        let todo = read("sequencer/todo");
        let found = [("MERGE_HEAD", "merge"), ("CHERRY_PICK_HEAD", "cherryPick"), ("REVERT_HEAD", "revert")].iter().find_map(|(file, kind)| Some((id(file)?, *kind)));
        if let Some((sha, kind)) = found {
            incoming = Some(sha);
            st.kind = Some(kind);
        } else if let Some(line) = todo {
            // Between two commits of a longer cherry-pick or revert.
            st.kind = Some(if line.starts_with("revert") { "revert" } else { "cherryPick" });
        }
    }
    if st.branch.is_none() { st.branch = current_branch(repo)?; }
    if let Some(sha) = incoming { st.incoming = describe(repo, &sha)?; }
    if let Some(sha) = onto { st.onto = describe(repo, &sha)?; }
    Ok(st)
}

/// Refuse `doing` while something is in progress or a clash is not settled.
pub(super) fn need_settled(repo: &Repo, doing: &str) -> MiniResult<()> {
    let st = merge_state(repo)?;
    if st.kind.is_some() {
        return Err(refuse("in_progress", format!("Finish or cancel {} before {doing}.", st.words()), json!({ "state": st.kind })));
    }
    if !st.conflicts.is_empty() { return Err(unresolved(&st.conflicts)); }
    Ok(())
}

fn unresolved(files: &[String]) -> MiniError {
    refuse("unresolved", format!("Settle the conflicts in {} first.", file_words(files)), json!({ "files": files.iter().take(MAX_NAMED).collect::<Vec<_>>(), "count": files.len() }))
}

pub(super) fn op_conflicts(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let path = path_arg(repo, args)?;
    let [_, base, ours, theirs] = history::index_entries(repo, &path)?;
    let conflicted = [&base, &ours, &theirs].iter().any(|e| e.is_some());
    let st = if conflicted { merge_state(repo)?.to_json() } else { Value::Null };
    Ok(json!({
        "path": path, "conflicted": conflicted,
        "base": history::read_entry(repo, base.as_ref())?,
        "ours": history::read_entry(repo, ours.as_ref())?,
        "theirs": history::read_entry(repo, theirs.as_ref())?,
        "oursName": st["ours"], "theirsName": st["theirs"],
        "markers": if conflicted { json!(marker_lines(repo, &path)?) } else { json!([]) },
    }))
}

/// Whether `line` is one git writes around a clash: `<<<<<<< ours`, `||||||| base` or `>>>>>>> theirs`. A line of `=`
/// alone is not counted: it is also how a heading is underlined, and never stands in a clash without the others.
fn is_marker(line: &[u8], size: usize) -> bool {
    let Some(c) = line.first().filter(|c| matches!(c, b'<' | b'|' | b'>')) else { return false };
    let run = line.iter().take_while(|b| *b == c).count();
    run == size && matches!(line.get(run), None | Some(b' ' | b'\r' | b'\n'))
}

/// The numbers of the first lines of a work-tree file that still are conflict markers.
fn marker_lines(repo: &Repo, path: &str) -> MiniResult<Vec<u64>> {
    let full = repo.top.join(path);
    if !std::fs::symlink_metadata(&full).is_ok_and(|m| m.is_file()) { return Ok(Vec::new()); }
    // `conflict-marker-size: 32` in .gitattributes, for files that hold such lines themselves.
    let attr = git_ok(&repo.top, &[s("check-attr"), s("-z"), s("conflict-marker-size"), s("--"), s(path)])?;
    let size = split_z(&attr.stdout).get(2).and_then(|v| v.parse::<usize>().ok()).filter(|n| *n > 0).unwrap_or(MARKER);
    let mut file = BufReader::new(std::fs::File::open(&full).map_err(|e| io_err(e, "file"))?);
    let (mut lines, mut n, mut buf) = (Vec::new(), 0u64, Vec::new());
    while lines.len() < MAX_MARKER_LINES {
        buf.clear();
        // A "line" is read in pieces of a bounded size, so a huge file without newlines stays small in memory.
        let got = file.by_ref().take(64 * 1024).read_until(b'\n', &mut buf).map_err(|e| io_err(e, "file"))?;
        if got == 0 { break; }
        n += 1;
        if is_marker(&buf, size) { lines.push(n); }
        while !buf.ends_with(b"\n") {
            buf.clear();
            if file.by_ref().take(64 * 1024).read_until(b'\n', &mut buf).map_err(|e| io_err(e, "file"))? == 0 { break; }
        }
    }
    Ok(lines)
}

pub(super) fn op_resolve(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let path = path_arg(repo, args)?;
    if history::index_entries(repo, &path)?[1..].iter().all(Option::is_none) {
        return Err(refuse("not_conflicted", format!("{path} has no conflict to settle."), json!({ "path": path })));
    }
    if !opt_bool(args, "force").unwrap_or(false) {
        let lines = marker_lines(repo, &path)?;
        if !lines.is_empty() {
            return Err(refuse("markers_left", format!("{path} still has conflict markers, the first on line {}.", lines[0]), json!({ "path": path, "lines": lines })));
        }
    }
    // `-A` also takes a file that was settled by deleting it.
    git_ok(&repo.top, &[s("add"), s("-A"), s("--"), path])?;
    op_status(repo)
}

/// Files that are only on disk and that taking in `target` would write over. Git refuses that by itself for new files, but
/// writes over files it ignores without a word.
fn only_on_disk(repo: &Repo, target: &str) -> MiniResult<Vec<String>> {
    let out = run_git(&repo.top, &[s("diff"), s("--name-only"), s("--no-renames"), s("--diff-filter=d"), s("-z"), format!("HEAD...{target}"), s("--")])?;
    // Histories with nothing in common have no base to compare with; git says so itself when asked to merge them.
    if out.code != Some(0) { return Ok(Vec::new()); }
    let here: Vec<String> = split_z(&out.stdout).into_iter().filter(|p| std::fs::symlink_metadata(repo.top.join(p)).is_ok()).map(String::from).collect();
    super::branches::not_tracked(repo, &here)
}

/// `merge` with `keepConflicts: true`: files that clash stay in the folder with both versions, to be settled, where the plain
/// `merge` undoes itself. With `remote: true`, `branch` is one a remote has (`origin/main`).
pub(super) fn op_merge_keeping(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let branch = branch_arg(args, "branch")?;
    let full = format!("refs/{}/{branch}", if opt_bool(args, "remote").unwrap_or(false) { "remotes" } else { "heads" });
    need_settled(repo, "bringing another branch in")?;
    let Some(into) = current_branch(repo)? else {
        return Err(refuse("detached", "No branch is open here, so there is nothing to bring it into.", json!({})));
    };
    let Some(before) = commit_id(repo, "HEAD")? else {
        return Err(refuse("no_commits", format!("{into} has no commit yet. Make a first commit before bringing another branch in."), json!({})));
    };
    if full == format!("refs/heads/{into}") { return Err(MiniError::invalid("a branch cannot be merged into itself")); }
    let Some(target) = commit_id(repo, &full)? else {
        return Err(MiniError::not_found(format!("there is no branch named {branch}")).with_detail(json!({ "reason": "no_such_branch" })));
    };
    let message = opt_str(args, "message").map(str::trim).filter(|m| !m.is_empty()).map_or_else(|| format!("Merge {branch} into {into}"), String::from);
    if message.len() > MAX_MESSAGE || message.contains('\0') {
        return Err(MiniError::invalid("`message` must be a text under 64 KB"));
    }
    let clash = only_on_disk(repo, &target)?;
    if !clash.is_empty() { return Err(overwrite_refusal(&clash, &format!("Bringing {branch} in"))); }
    // The plain name, which git also writes at the conflict markers, unless a tag of that name would be taken for it.
    let by_name = if commit_id(repo, &branch)?.as_deref() == Some(target.as_str()) { branch.clone() } else { full };
    let out = run_git_timeout(&repo.top, &[s("-c"), s("merge.autoStash=false"), s("merge"), s("--no-edit"), s("--no-squash"), s("--commit"), s("--ff"), s("--no-overwrite-ignore"), s("-m"), message, s("--"), by_name], None, CONTINUE_TIMEOUT)?;
    let mut state = Value::Null;
    let mut conflicts = Vec::new();
    if out.code != Some(0) {
        let st = merge_state(repo)?;
        if st.conflicts.is_empty() {
            // Nothing to settle, so nothing is left half done: a hook said no, or git never began.
            if st.kind == Some("merge") { run_git(&repo.top, &[s("merge"), s("--abort")]).ok(); }
            if out.stderr.contains("unrelated histories") {
                return Err(refuse("unrelated", format!("{branch} and {into} have no commit in common, so they are not merged here."), json!({ "branch": branch })));
            }
            let said = GitOut { stderr: if out.stderr.trim().is_empty() { s(&out.stdout) } else { s(&out.stderr) }, stdout: String::new(), code: out.code, truncated: out.truncated };
            return Err(would_overwrite(&out, &format!("Bringing {branch} in")).unwrap_or_else(|| git_failed(&said)));
        }
        state = st.to_json();
        conflicts = st.conflicts;
    }
    let head = commit_id(repo, "HEAD")?;
    Ok(json!({ "merged": branch, "into": into, "sha": head, "upToDate": conflicts.is_empty() && head.as_deref() == Some(before.as_str()), "conflicts": conflicts, "state": state }))
}

/// Leave out the commit a rebase, cherry-pick or revert stopped at, and go on with the next. Its change is not taken over.
pub(super) fn op_skip(repo: &Repo) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let st = merge_state(repo)?;
    let cmd = command(&st)?;
    if cmd == "merge" {
        return Err(refuse("unsupported", "A merge is one step, so there is nothing to skip. Finish it or cancel it.", json!({ "state": st.kind })));
    }
    let out = run_git_timeout(&repo.top, &[s("-c"), s("core.editor=:"), s(cmd), s("--skip")], None, CONTINUE_TIMEOUT)?;
    let after = merge_state(repo)?;
    if out.code != Some(0) && after.conflicts.is_empty() {
        return Err(would_overwrite(&out, "Skipping this commit").unwrap_or_else(|| git_failed(&out)));
    }
    Ok(json!({ "done": after.kind.is_none(), "sha": commit_id(repo, "HEAD")?, "skipped": st.incoming, "state": after.to_json() }))
}

/// The git command that goes on with, or cancels, what is in progress.
fn command(st: &State) -> MiniResult<&'static str> {
    match st.kind {
        Some("merge") => Ok("merge"),
        Some("rebase") => Ok("rebase"),
        Some("cherryPick") => Ok("cherry-pick"),
        Some("revert") => Ok("revert"),
        Some(_) => Err(refuse("unsupported", "Git is applying patches here. Finish that in a terminal.", json!({ "state": st.kind }))),
        None => Err(refuse("nothing_in_progress", "There is no merge or rebase in progress.", json!({}))),
    }
}

pub(super) fn op_abort(repo: &Repo) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let st = merge_state(repo)?;
    let cmd = command(&st)?;
    let out = run_git_timeout(&repo.top, &[s(cmd), s("--abort")], None, CONTINUE_TIMEOUT)?;
    if out.code != Some(0) {
        return Err(would_overwrite(&out, "Cancelling").unwrap_or_else(|| git_failed(&out)));
    }
    let mut v = op_status(repo)?;
    v["aborted"] = json!(st.kind);
    Ok(v)
}

pub(super) fn op_continue(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let st = merge_state(repo)?;
    let cmd = command(&st)?;
    let message = opt_str(args, "message").map(str::trim).filter(|m| !m.is_empty());
    if message.is_some_and(|m| m.len() > MAX_MESSAGE || m.contains('\0')) {
        return Err(MiniError::invalid("`message` must be a text under 64 KB"));
    }
    if message.is_some() && cmd != "merge" {
        return Err(MiniError::invalid("`message` is only for a merge; the other commits keep their own"));
    }
    if !st.conflicts.is_empty() { return Err(unresolved(&st.conflicts)); }
    let a = match message {
        Some(m) => vec![s("commit"), s("-q"), s("-m"), s(m)],
        // `:` is git's own name for "no editor": the prepared message is taken as it is, without its comment lines.
        None => vec![s("-c"), s("core.editor=:"), s(cmd), s("--continue")],
    };
    let out = run_git_timeout(&repo.top, &a, None, CONTINUE_TIMEOUT)?;
    let after = merge_state(repo)?;
    if out.code != Some(0) && after.conflicts.is_empty() {
        let said = format!("{}{}", out.stdout, out.stderr);
        if ["nothing to commit", "is now empty", "No changes - did you forget"].iter().any(|m| said.contains(m)) {
            return Err(refuse("nothing_to_commit", "Nothing is left of this commit after settling its conflicts, so git cannot go on. Skip this commit, or cancel.", json!({ "state": after.kind })));
        }
        return Err(git_failed(&GitOut { stderr: if out.stderr.trim().is_empty() { out.stdout } else { out.stderr }, stdout: String::new(), ..out }));
    }
    // A rebase that went on to the next clash did what was asked and has more to settle.
    let done = after.kind.is_none();
    Ok(json!({ "done": done, "sha": commit_id(repo, "HEAD")?, "state": after.to_json() }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markers_are_whole_runs_at_the_start_of_a_line() {
        for l in ["<<<<<<< HEAD\n", ">>>>>>> branch", "||||||| 1234\r\n", "<<<<<<<\n", ">>>>>>>"] { assert!(is_marker(l.as_bytes(), MARKER), "{l}"); }
        for l in ["=======\n", " <<<<<<< x\n", "<<<<<<<< x\n", "<<<<<< x\n", "<<<<<<<x\n", "", "\n", ">>> a\n"] { assert!(!is_marker(l.as_bytes(), MARKER), "{l}"); }
        assert!(is_marker(b"<<<<<<<<<< x", 10));
    }
}
