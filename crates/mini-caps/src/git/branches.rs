//! Moving between branches (`switchBranch`), deleting one that is merged (`branchDelete`) and putting changes aside
//! (`stash`). None ever loses work: git is asked in the form that refuses to write over anything that is only on disk
//! (ignored files included), and what it refuses comes back as a conflict that names the files.
use super::merging::{conflicted_files, need_settled};
use super::*;

const STASH_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_STASH_MESSAGE: usize = 500;
const MAX_STASHES: usize = 200;

// ------------------------------------------------------------------ switchBranch

/// The remote-tracking branches called `branch` on some remote (`origin/x` for `x`).
fn on_remotes(repo: &Repo, branch: &str) -> MiniResult<Vec<String>> {
    let mut found = Vec::new();
    for remote in remote::remotes(repo)? {
        let name = format!("{remote}/{branch}");
        if ref_exists(repo, &format!("refs/remotes/{name}"))? { found.push(name); }
    }
    Ok(found)
}

pub(super) fn op_switch(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let branch = branch_arg(args, "branch")?;
    let from = rev_arg(args, "from")?;
    let create = opt_bool(args, "create").unwrap_or(false);
    if from.is_some() && !create {
        return Err(MiniError::invalid("`from` is where a new branch starts; pass `create: true` with it"));
    }
    need_settled(repo, "switching")?;
    let was = current_branch(repo)?;
    let exists = ref_exists(repo, &format!("refs/heads/{branch}"))?;
    let mut a = vec![s("switch"), s("--quiet"), s("--no-guess"), s("--no-overwrite-ignore")];
    let mut upstream = None;
    if create {
        if exists {
            return Err(refuse("branch_exists", format!("There already is a branch named {branch}."), json!({ "branch": branch })));
        }
        if let Some(f) = &from {
            let tracking = format!("refs/remotes/{f}");
            if !ref_exists(repo, &format!("refs/heads/{f}"))? && ref_exists(repo, &tracking)? {
                a.extend([s("--track"), s("-c"), branch.clone(), tracking]);
                upstream = Some(f.clone());
            } else {
                a.extend([s("--no-track"), s("-c"), branch.clone(), need_commit(repo, f)?]);
            }
        } else {
            a.extend([s("-c"), branch.clone()]);
        }
    } else {
        // A branch without a commit is only a name, and is where this checkout already is.
        if !exists && was.as_deref() != Some(branch.as_str()) {
            return Err(MiniError::not_found(format!("there is no branch named {branch}")).with_detail(json!({ "reason": "no_such_branch", "remotes": on_remotes(repo, &branch)? })));
        }
        let top = &repo.top;
        if let Some(w) = list_worktrees(repo)?.iter().find(|w| w["branch"] == branch.as_str() && !w["path"].as_str().is_some_and(|p| canon_eq(p, top))) {
            return Err(refuse("in_other_worktree", format!("{branch} is already open in another folder."), json!({ "path": w["path"] })));
        }
        a.push(branch.clone());
    }
    // Commits made on no branch would be left with nothing pointing at them. Starting a branch here keeps them.
    if was.is_none() && !(create && from.is_none()) {
        let loose = run_git(&repo.top, &[s("rev-list"), s("--count"), s("HEAD"), s("--not"), s("--branches"), s("--tags"), s("--remotes")])?;
        let n: u64 = loose.stdout.trim().parse().unwrap_or(0);
        if n > 0 {
            return Err(refuse("commits_not_on_branch", "The commits made here are on no branch, and leaving would lose them. Create a branch here first.", json!({ "count": n })));
        }
    }
    if was.as_deref() != Some(branch.as_str()) {
        let out = run_git(&repo.top, &a)?;
        if out.code != Some(0) {
            return Err(would_overwrite(&out, &format!("Switching to {branch}")).unwrap_or_else(|| git_failed(&out)));
        }
    }
    let mut v = op_status(repo)?;
    v["switched"] = json!({ "from": was, "to": branch, "created": create, "upstream": upstream });
    Ok(v)
}

// ------------------------------------------------------------------ branches: details, delete

/// `[ahead 2, behind 1]`, `[gone]` or nothing, as `%(upstream:track)` prints it: commits to send, to get, and whether the
/// upstream is gone from the remote.
fn parse_track(track: &str) -> (u64, u64, bool) {
    let inner = track.trim().trim_start_matches('[').trim_end_matches(']');
    let n = |word: &str| inner.split(',').find_map(|p| p.trim().strip_prefix(word)?.trim().parse().ok()).unwrap_or(0);
    (n("ahead "), n("behind "), inner == "gone")
}

/// What `branches` says of each local branch with `details`: `ahead` and `behind` its upstream, `gone` when that is not on
/// the remote any more, and `merged` when all of its commits are in the branch checked out or the remote's main one.
pub(super) fn add_details(repo: &Repo, list: &mut [Value]) -> MiniResult<()> {
    let out = git_ok(&repo.top, &[s("for-each-ref"), s("--format=%(refname:lstrip=2)%00%(upstream:track)"), s("refs/heads")])?;
    let track: std::collections::HashMap<&str, (u64, u64, bool)> = out.stdout.lines().filter_map(|l| l.split_once('\0')).map(|(n, t)| (n, parse_track(t))).collect();
    let mut merged = std::collections::HashSet::new();
    for into in ["HEAD", "refs/remotes/origin/HEAD"] {
        if commit_id(repo, into)?.is_none() { continue; }
        let out = git_ok(&repo.top, &[s("for-each-ref"), format!("--merged={into}"), s("--format=%(refname:lstrip=2)"), s("refs/heads")])?;
        merged.extend(out.stdout.lines().map(String::from));
    }
    for b in list.iter_mut().filter(|b| b["remote"] == false) {
        let name = b["name"].as_str().unwrap_or_default().to_string();
        let (ahead, behind, gone) = track.get(name.as_str()).copied().unwrap_or_default();
        b["ahead"] = json!(ahead);
        b["behind"] = json!(behind);
        b["gone"] = json!(gone);
        b["merged"] = json!(b["current"] == false && merged.contains(&name));
    }
    Ok(())
}

/// Delete a branch whose commits all are in another one. A remote's copy of the same branch does not count: the commits are
/// safe there, but nobody took them in.
pub(super) fn op_delete(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let branch = branch_arg(args, "branch")?;
    let full = format!("refs/heads/{branch}");
    let Some(sha) = commit_id(repo, &full)? else {
        return Err(MiniError::not_found(format!("there is no branch named {branch}")).with_detail(json!({ "reason": "no_such_branch" })));
    };
    if current_branch(repo)?.as_deref() == Some(branch.as_str()) {
        return Err(refuse("branch_open", format!("{branch} is the branch that is open. Switch to another one first."), json!({ "branch": branch })));
    }
    if let Some(w) = list_worktrees(repo)?.iter().find(|w| w["branch"] == branch.as_str()) {
        return Err(refuse("in_other_worktree", format!("{branch} is open in another folder."), json!({ "path": w["path"] })));
    }
    let copies: Vec<String> = remote::remotes(repo)?.iter().map(|r| format!("refs/remotes/{r}/{branch}")).collect();
    let out = git_ok(&repo.top, &[s("for-each-ref"), format!("--contains={sha}"), s("--format=%(refname)"), s("refs/heads"), s("refs/remotes")])?;
    let holder = out.stdout.lines().find(|r| *r != full && !copies.iter().any(|c| c == r) && !r.ends_with("/HEAD"));
    let Some(holder) = holder else {
        let own = run_git(&repo.top, &[s("rev-list"), s("--count"), sha, s("--not"), s("HEAD"), s("--")])?;
        let count: u64 = own.stdout.trim().parse().unwrap_or(0);
        return Err(refuse("not_merged", format!("{branch} has commits that are in no other branch, so it was not deleted."), json!({ "branch": branch, "count": count })));
    };
    // `-D`, because git's own `-d` knows only the branch that is open; what must hold was looked at above.
    let out = run_git(&repo.top, &[s("branch"), s("--quiet"), s("-D"), s("--"), branch.clone()])?;
    if out.code != Some(0) { return Err(git_failed(&out)); }
    Ok(json!({ "deleted": branch, "sha": sha, "in": holder.strip_prefix("refs/heads/").or(holder.strip_prefix("refs/remotes/")) }))
}

// ------------------------------------------------------------------ stash

/// `On main: my words` → (`main`, `my words`); `WIP on main: 1a2b3c subject` → (`main`, nothing the person wrote).
fn stash_words(subject: &str) -> (Option<&str>, Option<&str>) {
    let (rest, own) = match (subject.strip_prefix("On "), subject.strip_prefix("WIP on ")) {
        (Some(r), _) => (r, true),
        (_, Some(r)) => (r, false),
        _ => return (None, Some(subject)),
    };
    match rest.split_once(": ") {
        Some((branch, words)) => ((branch != "(no branch)").then_some(branch), own.then_some(words)),
        None => (None, own.then_some(rest)),
    }
}

/// Parse `git stash list -z --format=%H%x00%ct%x00%gs`. The place in the list is counted, not read: `%gd` turns into a
/// date under some settings.
fn parse_stashes(out: &str) -> Vec<Value> {
    out.split('\0')
        .collect::<Vec<_>>()
        .as_chunks::<3>()
        .0
        .iter()
        .enumerate()
        .map(|(n, f)| {
            let (branch, message) = stash_words(f[2]);
            json!({ "ref": format!("stash@{{{n}}}"), "sha": f[0], "at": f[1].trim().parse::<i64>().unwrap_or(0) * 1000, "branch": branch, "message": message })
        })
        .collect()
}

fn stashes(repo: &Repo) -> MiniResult<Vec<Value>> {
    if !ref_exists(repo, "refs/stash")? { return Ok(Vec::new()); }
    let out = git_ok(&repo.top, &[s("stash"), s("list"), s("--no-show-signature"), format!("-n{MAX_STASHES}"), s("-z"), s("--format=%H%x00%ct%x00%gs")])?;
    Ok(parse_stashes(&out.stdout))
}

/// `stash@{2}` or a full commit id. The id is the safe one to pass: the numbers move when another entry comes or goes.
fn stash_ref(args: &Value) -> MiniResult<Option<String>> {
    let Some(r) = opt_str(args, "ref") else { return Ok(None) };
    let numbered = r.strip_prefix("stash@{").and_then(|x| x.strip_suffix('}')).is_some_and(|n| n.len() <= 4 && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
    if numbered || history::is_object_id(r) { Ok(Some(r.to_string())) } else { Err(MiniError::invalid("`ref` is the `sha` or `ref` of an entry of the list")) }
}

fn find_stash(list: &[Value], wanted: Option<&str>) -> Option<Value> {
    match wanted {
        None => list.first().cloned(),
        Some(w) => list.iter().find(|e| e["sha"] == w || e["ref"] == w).cloned(),
    }
}

fn no_such_stash() -> MiniError {
    MiniError::not_found("those changes are not put aside any more").with_detail(json!({ "reason": "no_such_stash" }))
}

/// Whether commit `sha` is what `git stash` makes: the work tree on top of the branch and the index, and maybe the
/// untracked files. True of a dropped entry too, which is how a drop is undone.
fn is_stash_commit(repo: &Repo, sha: &str) -> MiniResult<bool> {
    let out = run_git(&repo.top, &[s("log"), s("-1"), s("--no-show-signature"), s("--format=%P%x00%s"), s(sha), s("--")])?;
    let Some((parents, subject)) = out.stdout.split_once('\0') else { return Ok(false) };
    Ok(out.code == Some(0) && matches!(parents.split_whitespace().count(), 2 | 3) && (subject.starts_with("On ") || subject.starts_with("WIP on ")))
}

fn drop_stash(repo: &Repo, sha: &str) -> MiniResult<()> {
    // Looked up again right before, by id: the number may have moved.
    let entry = find_stash(&stashes(repo)?, Some(sha)).ok_or_else(no_such_stash)?;
    git_ok(&repo.top, &[s("stash"), s("drop"), s("--quiet"), s(entry["ref"].as_str().unwrap_or_default())]).map(|_| ())
}

fn stash_save(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let message = opt_str(args, "message").map(str::trim).filter(|m| !m.is_empty());
    if message.is_some_and(|m| m.len() > MAX_STASH_MESSAGE || m.chars().any(char::is_control)) {
        return Err(MiniError::invalid(format!("`message` must be one line of at most {MAX_STASH_MESSAGE} characters")));
    }
    need_settled(repo, "putting changes aside")?;
    let mut st = op_status(repo)?;
    // An untracked name that ends in a slash is a repository inside this one, which git leaves alone.
    if st["files"].as_array().is_none_or(|f| f.iter().all(|f| f["untracked"] == true && f["path"].as_str().is_some_and(|p| p.ends_with('/')))) {
        st["stash"] = Value::Null;
        return Ok(st);
    }
    if commit_id(repo, "HEAD")?.is_none() {
        return Err(refuse("no_commits", "Make a first commit before putting changes aside.", json!({})));
    }
    let before = stashes(repo)?;
    // Git takes the untracked files away with a pathspec of its own (`:/`), which the literal mode every other call here
    // runs in would look for as a file name, leaving them behind. No path of the caller's is in this command.
    let mut a = vec![s("--no-literal-pathspecs"), s("stash"), s("push"), s("--quiet"), s("--include-untracked")];
    if let Some(m) = message { a.extend([s("-m"), s(m)]); }
    let out = run_git_timeout(&repo.top, &a, None, STASH_TIMEOUT)?;
    if out.code != Some(0) { return Err(git_failed(&out)); }
    let now = stashes(repo)?;
    let entry = now.first().filter(|e| before.first().is_none_or(|b| b["sha"] != e["sha"])).cloned();
    let mut st = op_status(repo)?;
    st["stash"] = json!(entry);
    Ok(st)
}

/// Those of `paths` that git has no copy of in its index.
pub(super) fn not_tracked(repo: &Repo, paths: &[String]) -> MiniResult<Vec<String>> {
    let mut out = Vec::new();
    for part in paths.chunks(500) {
        let mut a = vec![s("ls-files"), s("-z"), s("--")];
        a.extend_from_slice(part);
        let listed = git_ok(&repo.top, &a)?;
        let tracked: std::collections::HashSet<&str> = split_z(&listed.stdout).into_iter().collect();
        out.extend(part.iter().filter(|p| !tracked.contains(p.as_str())).cloned());
    }
    Ok(out)
}

/// Files on disk that bringing entry `sha` back would write over. Git looks for some of these itself, but brings the
/// untracked files back before it looks at the tracked ones (so a clash stops it half way), and writes over files the
/// repository ignores without a word.
fn in_the_way(repo: &Repo, sha: &str) -> MiniResult<Vec<String>> {
    let on_disk = |p: &str| std::fs::symlink_metadata(repo.top.join(p)).is_ok();
    let st = op_status(repo)?;
    let dirty: std::collections::HashSet<&str> = st["files"].as_array().into_iter().flatten().filter(|f| f["staged"] != true || f["unstaged"] == true).filter_map(|f| f["path"].as_str()).collect();
    let touched = git_ok(&repo.top, &[s("diff"), s("--name-status"), s("--no-renames"), s("-z"), format!("{sha}^1"), s(sha), s("--")])?;
    let recs = split_z(&touched.stdout);
    let (mut clash, mut added) = (Vec::new(), Vec::new());
    for c in recs.as_chunks::<2>().0 {
        if dirty.contains(c[1]) { clash.push(s(c[1])); } else if c[0] == "A" && on_disk(c[1]) { added.push(s(c[1])); }
    }
    // A file the entry adds that is here already: fine when it is tracked by now, otherwise nothing else has a copy.
    clash.extend(not_tracked(repo, &added)?);
    if let Some(extra) = commit_id(repo, &format!("{sha}^3"))? {
        let out = git_ok(&repo.top, &[s("ls-tree"), s("-r"), s("-z"), s("--name-only"), extra])?;
        clash.extend(split_z(&out.stdout).into_iter().filter(|p| on_disk(p)).map(String::from));
    }
    Ok(clash)
}

fn stash_restore(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let wanted = stash_ref(args)?;
    let keep = opt_bool(args, "keep").unwrap_or(false);
    need_settled(repo, "bringing changes back")?;
    let listed = find_stash(&stashes(repo)?, wanted.as_deref());
    let sha = match (&listed, wanted) {
        (Some(e), _) => s(e["sha"].as_str().unwrap_or_default()),
        (None, Some(w)) if history::is_object_id(&w) && is_stash_commit(repo, &w)? => w,
        _ => return Err(no_such_stash()),
    };
    let clash = in_the_way(repo, &sha)?;
    if !clash.is_empty() { return Err(overwrite_refusal(&clash, "Bringing these changes back")); }
    let apply = |index: bool| {
        let mut a = vec![s("--no-literal-pathspecs"), s("stash"), s("apply"), s("--quiet")];
        if index { a.push(s("--index")); }
        a.push(sha.clone());
        run_git_timeout(&repo.top, &a, None, STASH_TIMEOUT)
    };
    // What was staged comes back staged, unless something else is staged now (git would refuse to mix the two) or the index
    // moved on too far for that (which git finds out before it changes a file).
    let staged_now = op_status(repo)?["files"].as_array().is_some_and(|f| f.iter().any(|f| f["staged"] == true));
    let mut out = apply(!staged_now)?;
    if !staged_now && out.code != Some(0) && out.stderr.to_ascii_lowercase().contains("without --index") { out = apply(false)?; }
    let conflicts = if out.code == Some(0) { Vec::new() } else { conflicted_files(repo)? };
    if out.code != Some(0) && conflicts.is_empty() {
        return Err(would_overwrite(&out, "Bringing these changes back").unwrap_or_else(|| git_failed(&out)));
    }
    // With a clash the entry stays: it is the only clean copy of these changes until the person settled it.
    let dropped = conflicts.is_empty() && !keep && listed.is_some();
    if dropped { drop_stash(repo, &sha)?; }
    let mut st = op_status(repo)?;
    st["restored"] = json!({ "sha": sha, "conflicts": conflicts, "kept": listed.is_some() && !dropped });
    Ok(st)
}

pub(super) fn op_stash(repo: &Repo, args: &Value) -> MiniResult<Value> {
    match arg_str(args, "action")? {
        "list" => Ok(json!({ "stashes": stashes(repo)? })),
        "save" => { repo.roots.require_write()?; stash_save(repo, args) }
        "restore" => { repo.roots.require_write()?; stash_restore(repo, args) }
        "drop" => {
            repo.roots.require_write()?;
            let wanted = stash_ref(args)?.ok_or_else(|| MiniError::invalid("`ref` is required: which changes to throw away"))?;
            let entry = find_stash(&stashes(repo)?, Some(&wanted)).ok_or_else(no_such_stash)?;
            drop_stash(repo, entry["sha"].as_str().unwrap_or_default())?;
            Ok(json!({ "dropped": entry, "stashes": stashes(repo)? }))
        }
        _ => Err(MiniError::invalid("`action` is save, list, restore or drop")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upstream_track() {
        assert_eq!(parse_track("[ahead 2, behind 1]"), (2, 1, false));
        assert_eq!(parse_track("[ahead 12]"), (12, 0, false));
        assert_eq!(parse_track("[behind 3]"), (0, 3, false));
        assert_eq!(parse_track("[gone]"), (0, 0, true));
        assert_eq!(parse_track(""), (0, 0, false));
    }

    #[test]
    fn stash_entries() {
        let list = parse_stashes("aaa\x001700000000\0On feat/x: before: lunch\0bbb\x001700000001\0WIP on main: 1a2b3c first\0ccc\x001700000002\0On (no branch): x\0ddd\x001700000003\0made by hand\0");
        let got: Vec<(&str, Option<&str>, Option<&str>)> = list.iter().map(|e| (e["ref"].as_str().unwrap(), e["branch"].as_str(), e["message"].as_str())).collect();
        assert_eq!(got, vec![
            ("stash@{0}", Some("feat/x"), Some("before: lunch")),
            ("stash@{1}", Some("main"), None),
            ("stash@{2}", None, Some("x")),
            ("stash@{3}", None, Some("made by hand")),
        ]);
        for ok in ["stash@{0}", "stash@{12}", &"a".repeat(40)] { assert!(stash_ref(&json!({ "ref": ok })).is_ok(), "{ok}"); }
        for bad in ["", "stash", "stash@{-1}", "stash@{now}", "stash@{0}^", "--all", "abc"] { assert!(stash_ref(&json!({ "ref": bad })).is_err(), "{bad}"); }
    }
}
