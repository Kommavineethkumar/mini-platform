//! Other copies of the repository: `fetch`, `pull` (fast-forward only) and `pushBranch` (never forced).
//!
//! These use the network and the person's own sign-in, so on top of what every git run here gets:
//! - only https, http, ssh and git addresses are used, whatever the repository's own configuration allows; a remote that
//!   is a folder on this computer must lie inside the roots, for reading and for writing;
//! - nothing may ask: ssh runs in batch mode and credential helpers are told not to open a window. A missing sign-in is
//!   a typed error;
//! - what git prints is stripped of names and passwords in addresses before it goes into an error.
use super::merging::need_settled;
use super::*;
use std::ffi::OsString;

/// A fetch or push may move a lot of data; a connection that stands still is cut sooner by git itself (below).
const NETWORK_TIMEOUT: Duration = Duration::from_secs(180);
const MAX_UPDATED: usize = 200;

// ------------------------------------------------------------------ addresses (pure)

#[derive(Debug, PartialEq)]
enum Address {
    Network,
    Folder(String),
    Refused,
}

/// What kind of place a remote's address is, read the way git reads it.
fn address_kind(url: &str) -> Address {
    // `ext::sh -c …` and friends hand the rest to a helper program.
    let scheme_end = url.find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))).unwrap_or(url.len());
    if url.is_empty() || url.starts_with(['-', '~']) || url[scheme_end..].starts_with("::") || url.chars().any(char::is_control) {
        return Address::Refused;
    }
    if let Some((scheme, rest)) = url.split_once("://") {
        return match scheme.to_ascii_lowercase().as_str() {
            "https" | "http" | "ssh" | "git" | "git+ssh" | "ssh+git" => Address::Network,
            // Escapes and a host name are read differently from place to place, so neither is taken.
            "file" if rest.starts_with('/') && !rest.starts_with("/~") && !rest.contains('%') => Address::Folder(rest.to_string()),
            _ => Address::Refused,
        };
    }
    let drive = cfg!(windows) && url.as_bytes().get(1) == Some(&b':') && url.as_bytes()[0].is_ascii_alphabetic();
    let colon = url.find(':');
    let slash = url.find('/');
    match colon {
        // `git@host:path`: a colon before any slash.
        Some(c) if !drive && slash.is_none_or(|sl| c < sl) => Address::Network,
        _ => Address::Folder(url.to_string()),
    }
}

/// `https://name:secret@host/x` → `https://host/x`, anywhere in a text.
fn without_sign_in(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(i) = rest.find("://") {
        let (before, after) = rest.split_at(i + 3);
        out.push_str(before);
        let end = after.find(|c: char| c == '/' || c == '\'' || c == '"' || c.is_whitespace()).unwrap_or(after.len());
        rest = after[..end].rfind('@').map_or(after, |at| &after[at + 1..]);
    }
    out.push_str(rest);
    out
}

/// Why a fetch or push failed, from git's (English) words: the reason for programs and a sentence for people.
fn failure_reason(said: &str) -> Option<(&'static str, &'static str)> {
    let low = said.to_ascii_lowercase();
    let has = |list: &[&str]| list.iter().any(|m| low.contains(m));
    if has(&["host key verification failed"]) {
        return Some(("unknown_host_key", "This computer has not connected to that server before. Connect to it once in a terminal, then try again."));
    }
    if has(&["authentication failed", "could not read username", "could not read password", "terminal prompts disabled", "permission denied (", "access denied", "invalid username or", "password authentication was removed", "returned error: 401", "returned error: 403", "write access to repository not granted"]) {
        return Some(("sign_in_needed", "Git could not sign in there. Sign in with git in a terminal, then try again."));
    }
    if has(&["could not resolve host", "failed to connect", "couldn't connect", "connection refused", "connection timed out", "operation timed out", "network is unreachable", "no route to host", "connection reset", "operation too slow", "temporary failure in name resolution", "could not connect"]) {
        return Some(("offline", "That server cannot be reached. Check your connection, then try again."));
    }
    if has(&["repository not found", "does not appear to be a git repository", "returned error: 404"]) || (low.contains("repository '") && low.contains("not found")) {
        return Some(("repository_not_found", "There is no such repository there, or your sign-in may not see it."));
    }
    None
}

#[derive(Debug, PartialEq)]
enum Pushed {
    Created,
    Updated,
    UpToDate,
    Behind,
    Refused(String),
}

/// Parse the one ref line of `git push --porcelain`: `<flag>\t<from>:<to>\t<summary> (<why>)`.
fn parse_push(out: &str) -> Option<Pushed> {
    out.lines().find_map(|l| {
        let f: Vec<&str> = l.splitn(3, '\t').collect();
        if f.len() != 3 || !f[1].contains(':') { return None; }
        Some(match f[0] {
            "*" => Pushed::Created,
            " " => Pushed::Updated,
            "=" => Pushed::UpToDate,
            "!" if ["(fetch first)", "(non-fast-forward)", "(stale info)"].iter().any(|w| f[2].contains(w)) => Pushed::Behind,
            "!" => Pushed::Refused(f[2].split_once(" (").map_or(f[2], |(_, why)| why.trim_end_matches(')')).to_string()),
            _ => return None,
        })
    })
}

// ------------------------------------------------------------------ remotes

pub(super) fn remotes(repo: &Repo) -> MiniResult<Vec<String>> {
    Ok(git_ok(&repo.top, &[s("remote")])?.stdout.lines().map(str::trim).filter(|r| valid_branch(r)).map(String::from).collect())
}

/// Where a branch goes: `{ upstream ref, its remote, the branch's name there }` and the remote a push of it is meant for.
#[derive(Default)]
struct Tracking {
    /// `refs/remotes/origin/main`.
    upstream: String,
    remote: String,
    /// `refs/heads/main`, as the remote calls it.
    remote_ref: String,
    push_remote: String,
}

fn tracking(repo: &Repo, branch: &str) -> MiniResult<Tracking> {
    let out = git_ok(&repo.top, &[s("for-each-ref"), s("--format=%(refname)%00%(upstream)%00%(upstream:remotename)%00%(upstream:remoteref)%00%(push:remotename)"), format!("refs/heads/{branch}")])?;
    let full = format!("refs/heads/{branch}");
    Ok(out.stdout.lines().find_map(|l| {
        let f: Vec<&str> = l.split('\0').collect();
        (f.len() == 5 && f[0] == full).then(|| Tracking { upstream: s(f[1]), remote: s(f[2]), remote_ref: s(f[3]), push_remote: s(f[4]) })
    }).unwrap_or_default())
}

/// The remote a call is about: the one it names, else the first of `preferred` that exists, else `origin`, else the only one.
fn pick_remote(repo: &Repo, args: &Value, preferred: &[&str]) -> MiniResult<String> {
    let list = remotes(repo)?;
    if let Some(r) = opt_str(args, "remote") {
        return list.iter().find(|x| *x == r).cloned().ok_or_else(|| MiniError::not_found("there is no such remote").with_detail(json!({ "reason": "no_such_remote", "remotes": list })));
    }
    let known = |r: &&str| list.iter().any(|x| x == *r);
    if let Some(r) = preferred.iter().copied().chain(["origin"]).find(|r| known(r)) { return Ok(s(r)); }
    match list.as_slice() {
        [only] => Ok(only.clone()),
        [] => Err(refuse("no_remote", "This repository has no remote yet.", json!({}))),
        _ => Err(refuse("which_remote", "This repository has several remotes. Say which one.", json!({ "remotes": list }))),
    }
}

/// Every address git would use for `remote` must be one these ops may use. `get-url` also applies `insteadOf` rewrites.
fn check_remote(repo: &Repo, remote: &str, push: bool) -> MiniResult<()> {
    let mut a = vec![s("remote"), s("get-url"), s("--all")];
    if push { a.push(s("--push")); }
    a.extend([s("--"), s(remote)]);
    let urls = git_ok(&repo.top, &a)?;
    for url in urls.stdout.lines() {
        match address_kind(url) {
            Address::Network => {}
            Address::Folder(folder) => {
                let p = Path::new(&folder);
                let p = if p.is_absolute() { p.to_path_buf() } else { repo.top.join(p) };
                // Git also tries these two names for a folder that is written without them.
                let mut dotted = p.clone().into_os_string();
                dotted.push(".git");
                for candidate in [p.clone(), PathBuf::from(dotted), p.join(".git")] {
                    repo.roots.resolve(&candidate).map_err(|_| MiniError::forbidden(format!("{remote} is a folder outside the folders this app may use")).with_detail(json!({ "reason": "remote_outside" })))?;
                }
            }
            Address::Refused => return Err(MiniError::forbidden(format!("the address of {remote} is of a kind Mini does not use")).with_detail(json!({ "reason": "remote_address" }))),
        }
    }
    Ok(())
}

/// Run a git command that talks to a remote.
fn run_network(repo: &Repo, args: &[String]) -> MiniResult<GitOut> {
    let mut env: Vec<(String, OsString)> = vec![
        // Beats every `protocol.*.allow` setting. `file` is here because `check_remote` already looked at folders.
        (s("GIT_ALLOW_PROTOCOL"), "https:http:ssh:git:file".into()),
        (s("GCM_INTERACTIVE"), "never".into()),
    ];
    // Keys with a passphrase live in the person's ssh agent; without its address ssh could only ask for the passphrase.
    if let Some(v) = std::env::var_os("SSH_AUTH_SOCK") { env.push((s("SSH_AUTH_SOCK"), v)); }
    let own = run_git(&repo.top, &[s("config"), s("--get"), s("core.sshCommand")])?.stdout.trim().to_string();
    if let Some(cmd) = ssh_command(&own) { env.push((s("GIT_SSH_COMMAND"), cmd.into())); }
    let mut a: Vec<String> = ["-c", "http.lowSpeedLimit=100", "-c", "http.lowSpeedTime=30", "-c", "gc.auto=0", "-c", "maintenance.auto=false"].map(s).to_vec();
    a.extend_from_slice(args);
    let mut out = text_out(run_git_raw(&repo.top, &a, None, NETWORK_TIMEOUT, &env)?);
    out.stderr = without_sign_in(&out.stderr);
    out.stdout = without_sign_in(&out.stdout);
    Ok(out)
}

/// The person's own ssh command, or ssh, told never to ask. `None` leaves a program that is not ssh as configured.
fn ssh_command(own: &str) -> Option<String> {
    let base = if own.is_empty() { "ssh" } else { own };
    let program = base.split_whitespace().next().unwrap_or("").trim_matches(['"', '\'']);
    let name = program.rsplit(['/', '\\']).next().unwrap_or("").to_ascii_lowercase();
    matches!(name.as_str(), "ssh" | "ssh.exe").then(|| format!("{base} -o BatchMode=yes -o ConnectTimeout=20"))
}

fn remote_failed(out: &GitOut, remote: &str) -> MiniError {
    let said = format!("{}\n{}", out.stderr, out.stdout);
    let stderr: String = out.stderr.chars().take(4000).collect();
    let (reason, message) = failure_reason(&said).map_or_else(|| ("remote_failed", git_failed(out).message), |(r, m)| (r, s(m)));
    MiniError::new(ErrorCode::UpstreamError, message).with_detail(json!({ "reason": reason, "remote": remote, "stderr": stderr, "code": out.code }))
}

/// Refs under `refs/remotes/<remote>` and the tags, by name.
fn remote_refs(repo: &Repo, remote: &str) -> MiniResult<std::collections::BTreeMap<String, String>> {
    let out = git_ok(&repo.top, &[s("for-each-ref"), s("--format=%(refname)%00%(objectname)"), format!("refs/remotes/{remote}/"), s("refs/tags")])?;
    Ok(out.stdout.lines().filter_map(|l| l.split_once('\0')).filter(|(n, _)| !n.ends_with("/HEAD")).map(|(n, id)| (s(n.strip_prefix("refs/remotes/").or(n.strip_prefix("refs/tags/")).unwrap_or(n)), s(id))).collect())
}

fn fetch_from(repo: &Repo, remote: &str, prune: bool) -> MiniResult<()> {
    check_remote(repo, remote, false)?;
    let mut a = vec![s("fetch"), s("--quiet"), s("--no-recurse-submodules"), s("--no-progress")];
    if prune { a.push(s("--prune")); }
    a.push(s(remote));
    let out = run_network(repo, &a)?;
    if out.code == Some(0) { Ok(()) } else { Err(remote_failed(&out, remote)) }
}

pub(super) fn op_fetch(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let mine = match current_branch(repo)? { Some(b) => tracking(repo, &b)?, None => Tracking::default() };
    let remote = pick_remote(repo, args, &[mine.remote.as_str()])?;
    let before = remote_refs(repo, &remote)?;
    fetch_from(repo, &remote, opt_bool(args, "prune").unwrap_or(false))?;
    let after = remote_refs(repo, &remote)?;
    let mut updated: Vec<Value> = after.iter().filter(|(n, id)| before.get(*n) != Some(*id)).map(|(n, id)| json!({ "name": n, "from": before.get(n), "to": id })).collect();
    updated.extend(before.iter().filter(|(n, _)| !after.contains_key(*n)).map(|(n, id)| json!({ "name": n, "from": id, "to": Value::Null })));
    let count = updated.len();
    updated.truncate(MAX_UPDATED);
    let mut v = op_status(repo)?;
    v["fetched"] = json!({ "remote": remote, "updated": updated, "count": count });
    Ok(v)
}

/// Commits only `HEAD` has and commits only `other` has.
fn ahead_behind(repo: &Repo, other: &str) -> MiniResult<(u64, u64)> {
    let out = git_ok(&repo.top, &[s("rev-list"), s("--left-right"), s("--count"), format!("HEAD...{other}"), s("--")])?;
    let mut n = out.stdout.split_whitespace().map(|x| x.parse().unwrap_or(0));
    Ok((n.next().unwrap_or(0), n.next().unwrap_or(0)))
}

pub(super) fn op_pull(repo: &Repo) -> MiniResult<Value> {
    repo.roots.require_write()?;
    need_settled(repo, "getting new commits")?;
    let Some(branch) = current_branch(repo)? else {
        return Err(refuse("detached", "No branch is open here, so there is nothing to bring up to date.", json!({})));
    };
    let from = commit_id(repo, "HEAD")?;
    if from.is_none() {
        return Err(refuse("no_commits", "This branch has no commit yet. Switch to a branch of the remote instead.", json!({ "branch": branch })));
    }
    let t = tracking(repo, &branch)?;
    if t.upstream.is_empty() {
        return Err(refuse("no_upstream", format!("{branch} is not connected to a branch on a remote yet."), json!({ "branch": branch })));
    }
    // A branch may follow another local branch (`.`): then there is nothing to fetch.
    if t.remote != "." {
        let remote = pick_remote(repo, &json!({ "remote": t.remote }), &[])?;
        fetch_from(repo, &remote, false)?;
    }
    let name = s(t.upstream.strip_prefix("refs/remotes/").or(t.upstream.strip_prefix("refs/heads/")).unwrap_or(&t.upstream));
    let Some(target) = commit_id(repo, &t.upstream)? else {
        return Err(refuse("upstream_gone", format!("{name} is not on the remote any more."), json!({ "branch": branch, "upstream": name })));
    };
    let (ahead, behind) = ahead_behind(repo, &target)?;
    if ahead > 0 && behind > 0 {
        return Err(refuse("diverged", format!("{branch} and {name} both have commits the other does not, so they must be merged."), json!({ "branch": branch, "upstream": name, "ahead": ahead, "behind": behind })));
    }
    if behind > 0 {
        let out = run_git(&repo.top, &[s("-c"), s("merge.autoStash=false"), s("merge"), s("--ff-only"), s("--no-overwrite-ignore"), s("--quiet"), target])?;
        if out.code != Some(0) {
            return Err(would_overwrite(&out, "Getting the new commits").unwrap_or_else(|| git_failed(&out)));
        }
    }
    let mut v = op_status(repo)?;
    v["pulled"] = json!({ "upstream": name, "from": from, "to": commit_id(repo, "HEAD")?, "commits": behind });
    Ok(v)
}

pub(super) fn op_push_branch(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let branch = match opt_str(args, "branch") {
        Some(_) => branch_arg(args, "branch")?,
        None => current_branch(repo)?.ok_or_else(|| refuse("detached", "No branch is open here, so there is nothing to push.", json!({})))?,
    };
    if !valid_branch(&branch) || !ref_exists(repo, &format!("refs/heads/{branch}"))? {
        return Err(MiniError::not_found(format!("there is no branch named {branch} with a commit")).with_detail(json!({ "reason": "no_such_branch" })));
    }
    let t = tracking(repo, &branch)?;
    let remote = pick_remote(repo, args, &[t.push_remote.as_str(), t.remote.as_str()])?;
    check_remote(repo, &remote, true)?;
    let full = format!("refs/heads/{branch}");
    // The branch always goes to its own name, also when it was started from (and so follows) another one, such as
    // `origin/main`; from then on it follows its own. One that follows another remote (a fork's `upstream`) stays there.
    let follow = opt_bool(args, "setUpstream").unwrap_or(t.upstream.is_empty() || t.remote == remote && t.remote_ref != full);
    let mut a: Vec<String> = ["push", "--porcelain", "--no-progress", "--no-force", "--no-follow-tags", "--recurse-submodules=no"].map(s).to_vec();
    if follow { a.push(s("--set-upstream")); }
    a.extend([remote.clone(), format!("{full}:{full}")]);
    let out = run_network(repo, &a)?;
    let pushed = parse_push(&out.stdout);
    match &pushed {
        Some(Pushed::Behind) => Err(refuse("behind", format!("{branch} has commits on {remote} that are not here yet. Get them first."), json!({ "branch": branch, "remote": remote }))),
        Some(Pushed::Refused(why)) => Err(refuse("refused_by_remote", format!("{remote} did not take {branch}: {why}."), json!({ "branch": branch, "remote": remote, "stderr": out.stderr.chars().take(4000).collect::<String>() }))),
        _ if out.code != Some(0) => Err(remote_failed(&out, &remote)),
        _ => {
            let now = tracking(repo, &branch)?;
            Ok(json!({
                "branch": branch, "remote": remote,
                "upstream": now.upstream.strip_prefix("refs/remotes/"),
                "created": pushed == Some(Pushed::Created), "upToDate": pushed == Some(Pushed::UpToDate),
            }))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses() {
        for url in ["https://github.com/a/b.git", "HTTPS://x/y", "ssh://git@host:22/a", "git@github.com:a/b.git", "host:a", "git://h/a", "http://127.0.0.1:1/x"] {
            assert_eq!(address_kind(url), Address::Network, "{url}");
        }
        assert_eq!(address_kind("file:///srv/a"), Address::Folder("/srv/a".into()));
        for url in ["/srv/a", "../a", "a", "./a:b", "a/b:c"] { assert_eq!(address_kind(url), Address::Folder(url.into()), "{url}"); }
        for url in ["ext::sh -c id", "fd::7", "foo::https://x", "", "-u", "--upload-pack=x", "~/a", "~root/a", "file://host/a", "file:///a%2e", "file:///~root/a", "ftp://x/a", "persistent-https://x", "a\nb"] {
            assert_eq!(address_kind(url), Address::Refused, "{url:?}");
        }
    }

    #[test]
    fn sign_ins_never_reach_an_error() {
        assert_eq!(without_sign_in("fatal: unable to access 'https://ada:s3cret@host.example/x.git/': no"), "fatal: unable to access 'https://host.example/x.git/': no");
        assert_eq!(without_sign_in("https://token@a/b https://u:p@ss@c/d ssh://git@h/x https://e/f@g"), "https://a/b https://c/d ssh://h/x https://e/f@g");
        assert_eq!(without_sign_in("nothing here"), "nothing here");
    }

    #[test]
    fn failures_have_a_reason() {
        let r = |t: &str| failure_reason(t).map(|x| x.0);
        assert_eq!(r("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), Some("sign_in_needed"));
        assert_eq!(r("git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository."), Some("sign_in_needed"));
        assert_eq!(r("fatal: unable to access 'https://x/': The requested URL returned error: 403"), Some("sign_in_needed"));
        assert_eq!(r("fatal: unable to access 'https://x/': Could not resolve host: x"), Some("offline"));
        assert_eq!(r("ssh: Could not resolve hostname x: Temporary failure in name resolution"), Some("offline"));
        assert_eq!(r("Host key verification failed.\nfatal: Could not read from remote repository."), Some("unknown_host_key"));
        assert_eq!(r("remote: Repository not found.\nfatal: repository 'https://github.com/a/b/' not found"), Some("repository_not_found"));
        assert_eq!(r("fatal: bad object refs/heads/x"), None);
    }

    #[test]
    fn push_lines() {
        let line = |flag: &str, sum: &str| parse_push(&format!("To x\n{flag}\trefs/heads/a:refs/heads/a\t{sum}\nDone\n"));
        assert_eq!(line("*", "[new branch]"), Some(Pushed::Created));
        assert_eq!(line(" ", "1..2"), Some(Pushed::Updated));
        assert_eq!(line("=", "[up to date]"), Some(Pushed::UpToDate));
        assert_eq!(line("!", "[rejected] (fetch first)"), Some(Pushed::Behind));
        assert_eq!(line("!", "[rejected] (non-fast-forward)"), Some(Pushed::Behind));
        assert_eq!(line("!", "[remote rejected] (pre-receive hook declined)"), Some(Pushed::Refused("pre-receive hook declined".into())));
        assert_eq!(parse_push("To x\nDone\n"), None);
    }

    #[test]
    fn ssh_never_asks() {
        assert_eq!(ssh_command("").as_deref(), Some("ssh -o BatchMode=yes -o ConnectTimeout=20"));
        assert_eq!(ssh_command("/usr/bin/ssh -i ~/.ssh/work").as_deref(), Some("/usr/bin/ssh -i ~/.ssh/work -o BatchMode=yes -o ConnectTimeout=20"));
        assert_eq!(ssh_command("plink -batch"), None);
    }
}
