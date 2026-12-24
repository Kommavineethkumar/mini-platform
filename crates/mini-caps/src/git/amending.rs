//! The last commit, while it is only on this computer: `amend` (add to it, or give it another message) and `uncommit`
//! (take it back; what it changed stays, staged). Both name the commit the person saw (`head`), so one made meanwhile is
//! never touched, and both refuse one that a remote already has: other people may have built on it.
use super::merging::need_settled;
use super::*;

/// The checked-out commit, checked against `head` and found to be nowhere but here. `doing` ends a sentence.
pub(super) fn last_unsent(repo: &Repo, args: &Value, doing: &str) -> MiniResult<String> {
    let seen = arg_str(args, "head")?;
    if !history::is_object_id(seen) {
        return Err(MiniError::invalid("`head` must be the full id of the last commit"));
    }
    need_settled(repo, doing)?;
    let Some(now) = commit_id(repo, "HEAD")? else {
        return Err(refuse("no_commits", "Nothing has been committed here yet.", json!({})));
    };
    if now != seen {
        return Err(refuse("head_moved", "There is another last commit now than the one you saw. Look again first.", json!({ "head": now })));
    }
    let sent = git_ok(&repo.top, &[s("for-each-ref"), s("--count=1"), format!("--contains={now}"), s("--format=%(refname:lstrip=2)"), s("refs/remotes")])?;
    let place = sent.stdout.trim();
    if !place.is_empty() {
        return Err(refuse("already_sent", format!("The last commit is already on {place}, so others may have it. Make a new commit instead."), json!({ "on": place })));
    }
    Ok(now)
}

pub(super) fn commit_with_message(repo: &Repo, rev: &str) -> MiniResult<Value> {
    let log = git_ok(&repo.top, &[s("log"), s("-1"), s("--no-show-signature"), format!("--format={LOG_FORMAT}"), s(rev), s("--")])?;
    let mut c = parse_log(&log.stdout).pop().unwrap_or(Value::Null);
    c["message"] = json!(git_ok(&repo.top, &[s("log"), s("-1"), s("--no-show-signature"), s("--format=%B"), s(rev), s("--")])?.stdout.trim_end());
    Ok(c)
}

/// `paths` go in as they are on disk; `staged: true` takes everything that is staged instead. With neither only the message
/// changes, and whatever is staged stays staged.
pub(super) fn op_amend(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let message = opt_str(args, "message");
    if message.is_some_and(|m| m.trim().is_empty() || m.len() > MAX_MESSAGE || m.contains('\0')) {
        return Err(MiniError::invalid("`message` must be a non-empty text under 64 KB"));
    }
    let paths = pathspecs(repo, args)?;
    let staged = opt_bool(args, "staged").unwrap_or(false);
    if staged && !paths.is_empty() {
        return Err(MiniError::invalid("use either `staged` or `paths`, not both"));
    }
    let was = last_unsent(repo, args, "changing the last commit")?;
    if opt_bool(args, "dryRun").unwrap_or(false) {
        return Ok(json!({ "commit": commit_with_message(repo, &was)?, "was": was }));
    }
    let mut a = vec![s("commit"), s("-q"), s("--amend")];
    match message {
        Some(m) => a.extend([s("-m"), s(m)]),
        None => a.push(s("--no-edit")),
    }
    if !staged { a.push(s("--only")); }
    if !paths.is_empty() { a.push(s("--")); a.extend(paths); }
    let out = run_git(&repo.top, &a)?;
    if out.code != Some(0) {
        if out.stderr.contains("would make") && out.stderr.contains("empty") {
            return Err(refuse("nothing_to_commit", "With this the last commit would change nothing any more. Take it back instead.", json!({})));
        }
        return Err(git_failed(&out));
    }
    Ok(json!({ "commit": commit_with_message(repo, "HEAD")?, "was": was }))
}

/// Move the branch back by one commit. Neither the files nor what is staged are touched.
pub(super) fn op_uncommit(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let was = last_unsent(repo, args, "taking back the last commit")?;
    let commit = commit_with_message(repo, &was)?;
    let parents: Vec<&str> = commit["parents"].as_array().map(|p| p.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    if parents.len() > 1 {
        return Err(refuse("merge_commit", "The last commit is a merge, and taking it back would mix up what came from where. Do that in a terminal.", json!({})));
    }
    if parents.is_empty() && current_branch(repo)?.is_none() {
        return Err(refuse("detached", "No branch is open here, and this commit is the first one, so there is nothing to go back to.", json!({})));
    }
    if !opt_bool(args, "dryRun").unwrap_or(false) {
        // Named with the old id, git moves the branch only if it still is there. A first commit leaves a branch with none.
        let a = match parents.first() {
            Some(p) => vec![s("update-ref"), s("-m"), s("reset: taken back in Mini"), s("HEAD"), s(p), was.clone()],
            None => vec![s("update-ref"), s("-d"), s("HEAD"), was.clone()],
        };
        let out = run_git(&repo.top, &a)?;
        if out.code != Some(0) {
            if out.stderr.contains("but expected") {
                return Err(refuse("head_moved", "There is another last commit now than the one you saw. Look again first.", json!({})));
            }
            return Err(git_failed(&out));
        }
    }
    let mut v = op_status(repo)?;
    v["uncommitted"] = commit;
    Ok(v)
}
