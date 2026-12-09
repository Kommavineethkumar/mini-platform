//! `host.git` — safe git operations inside the folders an app was granted.
//!
//! Every call names a repository (`repo`, default: the workspace folder) that must resolve inside the grant's roots, and the
//! repository's top level must be inside them too: a granted sub-folder of a bigger repository does not open the rest of it.
//! Paths are relative pathspecs checked against the roots and always passed after `--`; refs are checked against a strict
//! character set so nothing an app sends is read by git as an option. git runs with a scrubbed environment, no prompts,
//! no pager, no external diff drivers and no fsmonitor hook, with bounded output and a timeout.
//!
//! Ops: `status`, `diff` (unstaged / `staged` / against a `base`), `branches`, `worktrees`, `worktreeAdd`,
//! `worktreeRemove`, `stage`, `unstage`, `discard`, `commit`, `log`. Writes need `mode: "rw"` in the grant.
use crate::roots::Roots;
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::{Read, Write};
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Most bytes of git output kept per stream (a patch beyond this is cut and marked `truncated`).
pub const MAX_OUTPUT: usize = 2 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_PATHS: usize = 1000;
const MAX_MESSAGE: usize = 64 * 1024;
const MAX_LOG: u64 = 500;
/// Untracked files larger than this are listed without line counts or a synthesized patch.
const UNTRACKED_TEXT_MAX: u64 = 256 * 1024;
/// Where `worktreeAdd` puts a worktree when no `path` is given, relative to the repository's top level.
pub const WORKTREE_DIR: &str = ".mini/worktrees";
const PASS_ENV: &[&str] = &["PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "TMPDIR", "SHELL"];

pub struct GitCap;

// ------------------------------------------------------------------ validation (pure)

/// A branch name git would accept and that cannot be read as an option or a revision expression.
pub fn valid_branch(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('-')
        && !name.starts_with('/')
        && !name.ends_with('/')
        && !name.ends_with('.')
        && !name.ends_with(".lock")
        && !name.contains("..")
        && !name.contains("//")
        && !name.contains("@{")
        && name != "@"
        && !name.split('/').any(|p| p.starts_with('.'))
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/'))
}

/// A revision for `diff`/`log`/`worktreeAdd` bases: a branch name, optionally followed by `~N` / `^N` steps, or a hex id.
pub fn valid_rev(rev: &str) -> bool {
    if rev.is_empty() || rev.len() > 200 || rev.starts_with('-') {
        return false;
    }
    let base_end = rev.find(['~', '^']).unwrap_or(rev.len());
    let (base, steps) = rev.split_at(base_end);
    let base_ok = base == "HEAD" || valid_branch(base);
    let steps_ok = steps.chars().all(|c| c.is_ascii_digit() || c == '~' || c == '^');
    base_ok && steps_ok
}

/// A repository-relative pathspec: no absolute paths, no `..`, no NUL, no leading `-` or `:` (pathspec magic).
pub fn valid_rel_path(p: &str) -> bool {
    if p.is_empty() || p.len() > 4096 || p.contains('\0') || p.starts_with('-') || p.starts_with(':') {
        return false;
    }
    let path = Path::new(p);
    !path.is_absolute() && path.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

/// The folder name a branch gets under [`WORKTREE_DIR`]: `feat/x y` → `feat-x-y`.
pub fn worktree_slug(branch: &str) -> String {
    let mut out = String::new();
    for c in branch.chars() {
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' {
            out.push(c);
        } else if !out.ends_with('-') {
            out.push('-');
        }
    }
    let t = out.trim_matches(|c| c == '-' || c == '.').to_string();
    if t.is_empty() { "worktree".into() } else { t.chars().take(80).collect() }
}

// ------------------------------------------------------------------ parsers (pure)

fn split_z(s: &str) -> Vec<&str> {
    s.split('\0').filter(|x| !x.is_empty()).collect()
}

/// Parse `git status --porcelain=v2 --branch -z`.
pub fn parse_status(out: &str) -> Value {
    let mut branch: Value = Value::Null;
    let mut head: Value = Value::Null;
    let mut upstream: Value = Value::Null;
    let (mut ahead, mut behind) = (0i64, 0i64);
    let mut files = Vec::new();
    let recs = split_z(out);
    let mut i = 0;
    while i < recs.len() {
        let r = recs[i];
        i += 1;
        if let Some(h) = r.strip_prefix("# ") {
            if let Some(v) = h.strip_prefix("branch.head ") {
                branch = if v == "(detached)" { Value::Null } else { json!(v) };
            } else if let Some(v) = h.strip_prefix("branch.oid ") {
                head = if v == "(initial)" { Value::Null } else { json!(v) };
            } else if let Some(v) = h.strip_prefix("branch.upstream ") {
                upstream = json!(v);
            } else if let Some(v) = h.strip_prefix("branch.ab ") {
                for p in v.split_whitespace() {
                    if let Some(n) = p.strip_prefix('+') { ahead = n.parse().unwrap_or(0); }
                    if let Some(n) = p.strip_prefix('-') { behind = n.parse().unwrap_or(0); }
                }
            }
            continue;
        }
        let mut file = |xy: &str, path: &str, orig: Option<&str>, conflicted: bool| {
            let x = xy.chars().next().unwrap_or('.');
            let y = xy.chars().nth(1).unwrap_or('.');
            files.push(json!({
                "path": path,
                "origPath": orig,
                "index": x.to_string(),
                "worktree": y.to_string(),
                "staged": !conflicted && x != '.' && x != '?',
                "unstaged": !conflicted && y != '.' && y != '?',
                "untracked": x == '?',
                "conflicted": conflicted,
            }));
        };
        match r.as_bytes().first() {
            Some(b'1') => {
                // 1 XY sub mH mI mW hH hI path
                let parts: Vec<&str> = r.splitn(9, ' ').collect();
                if parts.len() == 9 { file(parts[1], parts[8], None, false); }
            }
            Some(b'2') => {
                // 2 XY sub mH mI mW hH hI Xscore path \0 origPath
                let parts: Vec<&str> = r.splitn(10, ' ').collect();
                let orig = recs.get(i).copied();
                i += 1;
                if parts.len() == 10 { file(parts[1], parts[9], orig, false); }
            }
            Some(b'u') => {
                let parts: Vec<&str> = r.splitn(11, ' ').collect();
                if parts.len() == 11 { file(parts[1], parts[10], None, true); }
            }
            Some(b'?') => file("??", &r[2..], None, false),
            _ => {}
        }
    }
    let clean = files.is_empty();
    json!({ "branch": branch, "head": head, "upstream": upstream, "ahead": ahead, "behind": behind, "files": files, "clean": clean })
}

/// Parse `git diff --numstat -z` (renames come as `a\tb\t\0old\0new\0`).
pub fn parse_numstat(out: &str) -> Vec<Value> {
    let recs: Vec<&str> = out.split('\0').collect();
    let mut files = Vec::new();
    let mut i = 0;
    while i < recs.len() {
        let r = recs[i];
        i += 1;
        if r.is_empty() { continue; }
        let mut it = r.splitn(3, '\t');
        let (Some(a), Some(d), Some(path)) = (it.next(), it.next(), it.next()) else { continue };
        let binary = a == "-" && d == "-";
        let (path, old) = if path.is_empty() {
            let old = recs.get(i).copied().unwrap_or("");
            let new = recs.get(i + 1).copied().unwrap_or("");
            i += 2;
            (new.to_string(), Some(old.to_string()))
        } else {
            (path.to_string(), None)
        };
        files.push(json!({
            "path": path,
            "oldPath": old,
            "additions": a.parse::<u64>().unwrap_or(0),
            "deletions": d.parse::<u64>().unwrap_or(0),
            "binary": binary,
        }));
    }
    files
}

/// Parse `git worktree list --porcelain`.
pub fn parse_worktrees(out: &str) -> Vec<Value> {
    let mut list = Vec::new();
    for block in out.replace("\r\n", "\n").split("\n\n") {
        let mut path: Option<String> = None;
        let mut w = serde_json::Map::new();
        for line in block.lines() {
            let (k, v) = line.split_once(' ').unwrap_or((line, ""));
            match k {
                "worktree" => path = Some(v.to_string()),
                "HEAD" => { w.insert("head".into(), json!(v)); }
                "branch" => { w.insert("branch".into(), json!(v.strip_prefix("refs/heads/").unwrap_or(v))); }
                "detached" => { w.insert("detached".into(), json!(true)); }
                "bare" => { w.insert("bare".into(), json!(true)); }
                "locked" => { w.insert("locked".into(), json!(true)); }
                "prunable" => { w.insert("prunable".into(), json!(true)); }
                _ => {}
            }
        }
        if let Some(p) = path {
            w.insert("path".into(), json!(p));
            w.insert("main".into(), json!(list.is_empty()));
            list.push(Value::Object(w));
        }
    }
    list
}

const LOG_FORMAT: &str = "%H%x00%h%x00%an%x00%ae%x00%at%x00%P%x00%s%x1e";

pub fn parse_log(out: &str) -> Vec<Value> {
    out.split('\x1e')
        .map(|r| r.trim_start_matches('\n'))
        .filter(|r| !r.is_empty())
        .filter_map(|r| {
            let f: Vec<&str> = r.splitn(7, '\0').collect();
            (f.len() == 7).then(|| json!({
                "sha": f[0], "short": f[1], "author": f[2], "email": f[3],
                "at": f[4].trim().parse::<i64>().unwrap_or(0) * 1000,
                "parents": f[5].split_whitespace().collect::<Vec<_>>(),
                "subject": f[6],
            }))
        })
        .collect()
}

const BRANCH_FORMAT: &str = "%(refname)%00%(objectname:short)%00%(upstream:short)%00%(HEAD)%00%(committerdate:unix)%00%(subject)";

pub fn parse_branches(out: &str) -> Vec<Value> {
    out.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.splitn(6, '\0').collect();
            if f.len() != 6 { return None; }
            let (name, remote) = if let Some(n) = f[0].strip_prefix("refs/heads/") {
                (n, false)
            } else {
                let n = f[0].strip_prefix("refs/remotes/")?;
                if n.ends_with("/HEAD") { return None; }
                (n, true)
            };
            Some(json!({
                "name": name, "head": f[1], "upstream": (!f[2].is_empty()).then_some(f[2]),
                "current": f[3] == "*", "remote": remote,
                "at": f[4].parse::<i64>().unwrap_or(0) * 1000, "subject": f[5],
            }))
        })
        .collect()
}

/// Lines in a text (a final line without a newline counts).
fn line_count(s: &str) -> u64 {
    if s.is_empty() { 0 } else { s.matches('\n').count() as u64 + u64::from(!s.ends_with('\n')) }
}

/// A unified "new file" patch for an untracked text file.
pub fn new_file_patch(path: &str, text: &str) -> String {
    let n = line_count(text);
    let mut out = format!("diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{n} @@\n");
    for l in text.lines() {
        out.push('+');
        out.push_str(l);
        out.push('\n');
    }
    if !text.is_empty() && !text.ends_with('\n') {
        out.push_str("\\ No newline at end of file\n");
    }
    out
}

// ------------------------------------------------------------------ running git

pub(crate) struct GitOut {
    pub code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub truncated: bool,
}

fn read_capped(mut r: impl Read) -> (Vec<u8>, bool) {
    let mut out = Vec::new();
    let mut truncated = false;
    let mut buf = [0u8; 16 * 1024];
    loop {
        match r.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let room = MAX_OUTPUT.saturating_sub(out.len());
                if n > room { truncated = true; }
                out.extend_from_slice(&buf[..n.min(room)]);
            }
        }
    }
    (out, truncated)
}

/// Run `git -C <dir> <args>` with a scrubbed environment and a timeout. Blocking: call it from [`blocking`].
pub(crate) fn run_git(dir: &Path, args: &[String]) -> MiniResult<GitOut> {
    run_git_input(dir, args, None)
}

/// git processes started (counted in tests to measure spawns per op).
#[cfg(test)]
static GIT_SPAWNS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

fn run_git_input(dir: &Path, args: &[String], input: Option<Vec<u8>>) -> MiniResult<GitOut> {
    run_git_timeout(dir, args, input, TIMEOUT)
}

fn run_git_timeout(dir: &Path, args: &[String], input: Option<Vec<u8>>, timeout: Duration) -> MiniResult<GitOut> {
    #[cfg(test)]
    GIT_SPAWNS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(dir)
        .args(["-c", "core.fsmonitor=false", "-c", "core.quotepath=off", "-c", "color.ui=false", "-c", "diff.external=", "-c", "core.pager=cat"])
        .args(args)
        .env_clear()
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for k in PASS_ENV {
        if let Some(v) = std::env::var_os(k) { cmd.env(k, v); }
    }
    cmd.env("GIT_LITERAL_PATHSPECS", "1").env("GIT_TERMINAL_PROMPT", "0").env("GIT_PAGER", "cat").env("GIT_OPTIONAL_LOCKS", "0").env("GIT_ASKPASS", "").env("SSH_ASKPASS", "");
    // Its own process group, so a timeout also stops hooks, ssh and credential helpers git started.
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
    let mut child = cmd.spawn().map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => MiniError::not_found("git is not installed on this computer"),
        _ => io_err(e, "git"),
    })?;
    if let Some(bytes) = input {
        let mut stdin = child.stdin.take().expect("piped");
        // Ends when git (and its group) exit and the pipe closes.
        std::thread::spawn(move || { let _ = stdin.write_all(&bytes); });
    }
    // Both pipes are read to EOF on their own threads, which report back here: EOF on both is the normal end.
    let (tx, rx) = std::sync::mpsc::channel();
    let (so, se) = (child.stdout.take().expect("piped"), child.stderr.take().expect("piped"));
    let tx_err = tx.clone();
    std::thread::spawn(move || { let _ = tx.send((0, read_capped(so))); });
    std::thread::spawn(move || { let _ = tx_err.send((1, read_capped(se))); });
    let mut outs: [Option<(Vec<u8>, bool)>; 2] = [None, None];
    let collect = |outs: &mut [Option<(Vec<u8>, bool)>; 2], until: Instant| {
        while outs.iter().any(Option::is_none) {
            match rx.recv_timeout(until.saturating_duration_since(Instant::now())) {
                Ok((i, out)) => outs[i] = Some(out),
                Err(_) => return false,
            }
        }
        true
    };
    let status = if collect(&mut outs, Instant::now() + timeout) {
        child.wait().ok()
    } else {
        let exited = child.try_wait().ok().flatten();
        crate::process::kill_group(Some(child.id()));
        let _ = child.kill();
        let status = child.wait().ok();
        // The group is gone, so the pipes close and the readers end (bounded in case a helper left the group).
        collect(&mut outs, Instant::now() + Duration::from_secs(2));
        if exited.is_none() {
            return Err(MiniError::new(ErrorCode::Timeout, "git took too long and was stopped"));
        }
        // git itself finished; only something it started held the pipes open.
        status
    };
    let [out, err] = outs.map(Option::unwrap_or_default);
    Ok(GitOut {
        code: status.and_then(|s| s.code()),
        stdout: String::from_utf8_lossy(&out.0).into_owned(),
        stderr: String::from_utf8_lossy(&err.0).into_owned(),
        truncated: out.1,
    })
}

/// Like [`run_git`], but a non-zero exit becomes an error carrying git's own message.
fn git_ok(dir: &Path, args: &[String]) -> MiniResult<GitOut> {
    let out = run_git(dir, args)?;
    if out.code == Some(0) {
        return Ok(out);
    }
    let msg = out.stderr.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("git failed").trim_start_matches("fatal: ").trim_start_matches("error: ");
    Err(MiniError::new(ErrorCode::Conflict, format!("git: {msg}")).with_detail(json!({ "stderr": out.stderr.chars().take(4000).collect::<String>(), "code": out.code })))
}

fn s(v: &str) -> String {
    v.to_string()
}

// ------------------------------------------------------------------ the repository a call works on

struct Repo {
    roots: Roots,
    /// Canonical top level of the work tree.
    top: PathBuf,
}

/// Canonical top levels already found, by canonical folder: `rev-parse --show-toplevel` costs a process per call.
static TOPLEVELS: std::sync::Mutex<Option<std::collections::HashMap<PathBuf, PathBuf>>> = std::sync::Mutex::new(None);
const TOPLEVELS_MAX: usize = 256;

/// The canonical top level of the work tree holding `dir` (an existing canonical folder), or `None` outside a repository.
fn toplevel(dir: &Path) -> MiniResult<Option<PathBuf>> {
    let cached = lock(&TOPLEVELS).as_ref().and_then(|m| m.get(dir).cloned());
    if let Some(top) = cached {
        if still_toplevel(dir, &top) {
            return Ok(Some(top));
        }
    }
    let out = run_git(dir, &[s("rev-parse"), s("--show-toplevel")])?;
    let mut cache = lock(&TOPLEVELS);
    let map = cache.get_or_insert_with(Default::default);
    if out.code != Some(0) {
        map.remove(dir);
        return Ok(None);
    }
    let top = PathBuf::from(out.stdout.trim()).canonicalize().map_err(|e| io_err(e, "repository"))?;
    if map.len() >= TOPLEVELS_MAX {
        map.clear();
    }
    map.insert(dir.to_path_buf(), top.clone());
    Ok(Some(top))
}

/// A cached top level holds while it keeps its `.git` and no folder from `dir` up to it has become a repository.
fn still_toplevel(dir: &Path, top: &Path) -> bool {
    dir.starts_with(top)
        && top.join(".git").exists()
        && dir.ancestors().take_while(|a| *a != top).all(|a| !a.join(".git").exists())
}

fn open_repo(call: &CapCall) -> MiniResult<Repo> {
    let env = call.env.as_ref();
    let ctx = &call.context;
    let roots = Roots::from_constraints(&call.constraints, env, ctx, true)?.expect("default roots");
    let dir = match opt_str(&call.args, "repo") {
        Some(r) => {
            let p = roots.user_path(r, env, ctx)?;
            let (p, exists) = roots.resolve(&p)?;
            if !exists { return Err(MiniError::not_found("that folder does not exist")); }
            p
        }
        None => match env.workspace_folder(ctx).and_then(|w| w.canonicalize().ok()) {
            Some(w) if roots.contains(&w) => w,
            _ => roots.first().to_path_buf(),
        },
    };
    if !dir.is_dir() {
        return Err(MiniError::invalid("`repo` is not a folder"));
    }
    let Some(top) = toplevel(&dir)? else {
        return Err(MiniError::new(ErrorCode::NotFound, "that folder is not inside a git repository").with_detail(json!({ "reason": "not_a_repository" })));
    };
    if !roots.contains(&top) {
        return Err(MiniError::forbidden("that repository reaches outside the folders this app may use"));
    }
    Ok(Repo { roots, top })
}

/// `paths` as checked pathspecs (each must stay inside the repository and the roots).
fn pathspecs(repo: &Repo, args: &Value) -> MiniResult<Vec<String>> {
    let list = match args.get("paths") {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(a)) => a,
        Some(_) => return Err(MiniError::invalid("`paths` must be a list of paths")),
    };
    if list.len() > MAX_PATHS {
        return Err(MiniError::invalid(format!("at most {MAX_PATHS} paths at a time")));
    }
    let mut out = Vec::new();
    for v in list {
        let p = v.as_str().ok_or_else(|| MiniError::invalid("`paths` must be strings"))?;
        if !valid_rel_path(p) {
            return Err(MiniError::invalid(format!("`{p}` is not a path inside the repository")));
        }
        // Resolve symlinks of the part that exists: a link must not lead out of the roots.
        repo.roots.resolve(&repo.top.join(p))?;
        out.push(p.to_string());
    }
    Ok(out)
}

fn rev_arg(args: &Value, key: &str) -> MiniResult<Option<String>> {
    match opt_str(args, key) {
        None => Ok(None),
        Some(r) if valid_rev(r) => Ok(Some(r.to_string())),
        Some(_) => Err(MiniError::invalid(format!("`{key}` is not a valid revision"))),
    }
}

fn branch_arg(args: &Value, key: &str) -> MiniResult<String> {
    let b = arg_str(args, key)?;
    if !valid_branch(b) {
        return Err(MiniError::invalid(format!("`{key}` is not a valid branch name")));
    }
    Ok(b.to_string())
}

// ------------------------------------------------------------------ ops

fn op_status(repo: &Repo) -> MiniResult<Value> {
    let out = git_ok(&repo.top, &[s("status"), s("--porcelain=v2"), s("--branch"), s("-z"), s("--untracked-files=all")])?;
    let mut v = parse_status(&out.stdout);
    v["repo"] = json!(repo.top.to_string_lossy());
    Ok(v)
}

fn op_diff(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let staged = opt_bool(args, "staged").unwrap_or(false);
    let base = rev_arg(args, "base")?;
    if staged && base.is_some() {
        return Err(MiniError::invalid("use either `staged` or `base`, not both"));
    }
    let context = opt_u64(args, "context")?.unwrap_or(3).min(50);
    let mut paths = pathspecs(repo, args)?;
    if paths.len() == 1 {
        let status = op_status(repo)?;
        if let Some(old) = status["files"].as_array().and_then(|files| files.iter().find(|f| f["path"].as_str() == Some(paths[0].as_str()))).and_then(|f| f["origPath"].as_str()) {
            paths.extend(pathspecs(repo, &json!({"paths": [old]}))?);
        }
    }
    let mut common = vec![s("diff"), s("--no-color"), s("--no-ext-diff"), s("-M")];
    if staged { common.push(s("--cached")); }
    if let Some(b) = &base { common.push(b.clone()); }
    let tail = |mut v: Vec<String>| { v.push(s("--")); v.extend(paths.iter().cloned()); v };
    let mut numstat = common.clone();
    numstat.extend([s("--numstat"), s("-z")]);
    let ns = git_ok(&repo.top, &tail(numstat))?;
    let mut patch_args = common;
    patch_args.push(format!("-U{context}"));
    let patch = if opt_bool(args, "stat").unwrap_or(false) { None } else { Some(git_ok(&repo.top, &tail(patch_args))?) };
    let mut files = parse_numstat(&ns.stdout);
    let mut text = patch.as_ref().map(|p| p.stdout.clone()).unwrap_or_default();
    let mut truncated = patch.as_ref().is_some_and(|p| p.truncated);
    // Untracked files are part of "what changed in the work tree" (not of a staged diff).
    if !staged && opt_bool(args, "includeUntracked").unwrap_or(false) {
        let mut ls = vec![s("ls-files"), s("--others"), s("--exclude-standard"), s("-z"), s("--")];
        ls.extend(paths.iter().cloned());
        let out = git_ok(&repo.top, &ls)?;
        for p in split_z(&out.stdout) {
            let full = repo.top.join(p);
            let Ok(md) = std::fs::symlink_metadata(&full) else { continue };
            let text_body = (md.is_file() && md.len() <= UNTRACKED_TEXT_MAX).then(|| std::fs::read(&full).ok()).flatten().and_then(|b| String::from_utf8(b).ok());
            files.push(json!({
                "path": p, "oldPath": Value::Null,
                "additions": text_body.as_deref().map(line_count).unwrap_or(0),
                "deletions": 0, "binary": text_body.is_none(), "untracked": true,
            }));
            if let Some(t) = text_body {
                if text.len() + t.len() < MAX_OUTPUT && patch.is_some() { text.push_str(&new_file_patch(p, &t)); } else if patch.is_some() { truncated = true; }
            }
        }
    }
    let additions: u64 = files.iter().map(|f| f["additions"].as_u64().unwrap_or(0)).sum();
    let deletions: u64 = files.iter().map(|f| f["deletions"].as_u64().unwrap_or(0)).sum();
    Ok(json!({ "files": files, "patchHash": patch.as_ref().map(|_| hex::encode(Sha256::digest(text.as_bytes()))), "patch": patch.map(|_| text), "truncated": truncated, "additions": additions, "deletions": deletions, "staged": staged, "base": base }))
}

fn op_stage_hunk(repo: &Repo, args: &Value, reverse: bool) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let path = arg_str(args, "path")?;
    if path.contains(['\n', '\r']) { return Err(MiniError::invalid("Hunk staging does not support newline paths")); }
    pathspecs(repo, &json!({"paths": [path]}))?;
    let status = op_status(repo)?;
    if status["files"].as_array().is_some_and(|fs| fs.iter().any(|f| f["path"] == path && f["conflicted"] == true)) {
        return Err(MiniError::invalid("Cannot stage a conflicted patch"));
    }
    let diff = op_diff(repo, &json!({"paths": [path], "staged": reverse, "includeUntracked": !reverse}))?;
    if diff["truncated"] == true { return Err(MiniError::invalid("Cannot stage a truncated patch")); }
    if diff["patchHash"].as_str() != Some(arg_str(args, "patchHash")?) { return Err(MiniError::invalid("Patch is stale; refresh before staging")); }
    if let Some(files) = diff["files"].as_array() {
        if files.len() != 1 { return Err(MiniError::invalid("Hunk staging requires exactly one changed file")); }
        for file in files {
            if let Some(old) = file["oldPath"].as_str() { pathspecs(repo, &json!({"paths": [old]}))?; }
            if file["binary"] == true { return Err(MiniError::invalid("Cannot stage a binary patch")); }
        }
    }
    let patch = diff["patch"].as_str().unwrap_or("");
    if patch.contains("Binary files ") || patch.contains("GIT binary patch") { return Err(MiniError::invalid("Cannot stage a binary patch")); }
    let lines: Vec<&str> = patch.split_inclusive('\n').collect();
    let starts: Vec<usize> = lines.iter().enumerate().filter(|(_, l)| l.starts_with("@@ ")).map(|(i, _)| i).collect();
    let first = *starts.first().ok_or_else(|| MiniError::invalid("No text hunk; rename-only patches cannot be staged"))?;
    let header = arg_str(args, "hunkHeader")?;
    let n = starts.iter().position(|i| lines[*i].trim_end_matches('\n') == header).ok_or_else(|| MiniError::invalid("Hunk no longer exists"))?;
    let end = starts.get(n + 1).copied().unwrap_or(lines.len());
    let selected = lines[..first].concat() + &lines[starts[n]..end].concat();
    let mut cmd = vec![s("apply"), s("--cached"), s("--whitespace=nowarn")];
    if reverse { cmd.push(s("-R")); }
    let out = run_git_input(&repo.top, &cmd, Some(selected.into_bytes()))?;
    if out.code != Some(0) { return Err(MiniError::invalid(out.stderr)); }
    op_status(repo)
}

fn op_push(repo: &Repo) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let branch = git_ok(&repo.top, &[s("symbolic-ref"), s("--short"), s("HEAD")])?.stdout.trim().to_string();
    if !valid_branch(&branch) { return Err(MiniError::invalid("A branch is required to create a PR")); }
    let remote = git_ok(&repo.top, &[s("remote"), s("get-url"), s("--push"), s("origin")])?.stdout.trim().to_string();
    let slug = remote.strip_prefix("https://github.com/").or_else(|| remote.strip_prefix("git@github.com:")).map(|v| v.trim_end_matches(".git"));
    let slug = slug.filter(|v| v.split('/').count() == 2 && v.split('/').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))))
        .ok_or_else(|| MiniError::invalid("Create PR requires a GitHub origin remote"))?;
    git_ok(&repo.top, &[s("push"), s("--set-upstream"), s("origin"), format!("refs/heads/{branch}:refs/heads/{branch}")])?;
    Ok(json!({"url": format!("https://github.com/{slug}/compare/"), "branch": branch}))
}

fn op_branches(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let mut a = vec![s("for-each-ref"), format!("--format={BRANCH_FORMAT}"), s("--sort=-committerdate"), s("refs/heads")];
    if opt_bool(args, "remote").unwrap_or(false) { a.push(s("refs/remotes")); }
    let out = git_ok(&repo.top, &a)?;
    let cur = run_git(&repo.top, &[s("symbolic-ref"), s("--quiet"), s("--short"), s("HEAD")])?;
    Ok(json!({ "branches": parse_branches(&out.stdout), "current": (cur.code == Some(0)).then(|| cur.stdout.trim().to_string()) }))
}

fn list_worktrees(repo: &Repo) -> MiniResult<Vec<Value>> {
    let out = git_ok(&repo.top, &[s("worktree"), s("list"), s("--porcelain")])?;
    Ok(parse_worktrees(&out.stdout))
}

fn canon_eq(a: &str, b: &Path) -> bool {
    Path::new(a).canonicalize().map(|p| p == b).unwrap_or(false)
}

/// Keep `.mini/worktrees/` out of the main checkout's status without touching tracked files.
fn exclude_worktree_dir(repo: &Repo) {
    let Ok(out) = run_git(&repo.top, &[s("rev-parse"), s("--git-common-dir")]) else { return };
    if out.code != Some(0) { return; }
    let common = PathBuf::from(out.stdout.trim());
    let common = if common.is_absolute() { common } else { repo.top.join(common) };
    let file = common.join("info").join("exclude");
    let line = format!("/{WORKTREE_DIR}/");
    let cur = std::fs::read_to_string(&file).unwrap_or_default();
    if cur.lines().any(|l| l.trim() == line) { return; }
    let _ = std::fs::create_dir_all(common.join("info"));
    let sep = if cur.is_empty() || cur.ends_with('\n') { "" } else { "\n" };
    let _ = std::fs::write(&file, format!("{cur}{sep}# Mini agent worktrees\n{line}\n"));
}

fn op_worktree_add(repo: &Repo, call: &CapCall) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let args = &call.args;
    let branch = branch_arg(args, "branch")?;
    let base = rev_arg(args, "base")?;
    let create = opt_bool(args, "newBranch").unwrap_or(true);
    let target = match opt_str(args, "path") {
        Some(p) => repo.roots.user_path(p, call.env.as_ref(), &call.context)?,
        None => repo.top.join(WORKTREE_DIR).join(worktree_slug(&branch)),
    };
    let (target, exists) = repo.roots.resolve(&target)?;
    if exists {
        return Err(MiniError::new(ErrorCode::Conflict, "a file or folder already exists where the worktree would go"));
    }
    if opt_str(args, "path").is_none() {
        exclude_worktree_dir(repo);
        if let Some(parent) = target.parent() { std::fs::create_dir_all(parent).map_err(|e| io_err(e, "worktree folder"))?; }
    }
    let mut a = vec![s("worktree"), s("add")];
    if create { a.extend([s("-b"), branch.clone()]); }
    a.push(s("--"));
    a.push(target.to_string_lossy().into_owned());
    if create { if let Some(b) = &base { a.push(b.clone()); } } else { a.push(branch.clone()); }
    git_ok(&repo.top, &a)?;
    let path = target.canonicalize().unwrap_or(target);
    let head = run_git(&path, &[s("rev-parse"), s("HEAD")]).ok().filter(|o| o.code == Some(0)).map(|o| o.stdout.trim().to_string());
    let workspace_folder = call.env.workspace_folder(&call.context).and_then(|w| w.canonicalize().ok());
    Ok(json!({ "path": path.to_string_lossy(), "branch": branch, "head": head, "base": base, "repo": repo.top.to_string_lossy(), "workspaceFolder": workspace_folder }))
}

fn op_worktree_remove(repo: &Repo, call: &CapCall) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let args = &call.args;
    let raw = arg_str(args, "path")?;
    let p = repo.roots.user_path(raw, call.env.as_ref(), &call.context)?;
    let (p, exists) = repo.roots.resolve(&p)?;
    let list = list_worktrees(repo)?;
    let found = list.iter().find(|w| w["path"].as_str().is_some_and(|x| canon_eq(x, &p) || Path::new(x) == p));
    let Some(w) = found else {
        return Err(MiniError::not_found("that folder is not a worktree of this repository"));
    };
    if w["main"].as_bool() == Some(true) {
        return Err(MiniError::forbidden("the main checkout cannot be removed"));
    }
    let force = opt_bool(args, "force").unwrap_or(false);
    let mut a = vec![s("worktree"), s("remove")];
    if force { a.push(s("--force")); }
    a.push(s("--"));
    a.push(p.to_string_lossy().into_owned());
    if exists { git_ok(&repo.top, &a)?; } else { git_ok(&repo.top, &[s("worktree"), s("prune")])?; }
    let mut deleted = false;
    if opt_bool(args, "deleteBranch").unwrap_or(false) {
        if let Some(b) = w["branch"].as_str().filter(|b| valid_branch(b)) {
            git_ok(&repo.top, &[s("branch"), s(if force { "-D" } else { "-d" }), s("--"), s(b)])?;
            deleted = true;
        }
    }
    Ok(json!({ "removed": true, "path": p.to_string_lossy(), "branch": w["branch"], "branchDeleted": deleted }))
}

fn op_stage(repo: &Repo, args: &Value, stage: bool) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let paths = pathspecs(repo, args)?;
    let all = opt_bool(args, "all").unwrap_or(false);
    if paths.is_empty() && !all {
        return Err(MiniError::invalid("name the `paths` to change, or pass `all: true`"));
    }
    let mut a = if stage {
        vec![s("add"), if all && paths.is_empty() { s("-A") } else { s("--") }]
    } else {
        // `reset` also works before the first commit, where `restore --staged` has no HEAD to read.
        vec![s("reset"), s("-q"), s("--")]
    };
    if !(stage && all && paths.is_empty()) {
        if paths.is_empty() { a.push(s(".")); } else { a.extend(paths.iter().cloned()); }
    }
    git_ok(&repo.top, &a)?;
    op_status(repo)
}

fn op_discard(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let paths = pathspecs(repo, args)?;
    if paths.is_empty() {
        return Err(MiniError::invalid("name the `paths` to discard"));
    }
    // Tracked files go back to the index; untracked ones are deleted only when asked.
    let ls = {
        let mut a = vec![s("ls-files"), s("-z"), s("--")];
        a.extend(paths.iter().cloned());
        git_ok(&repo.top, &a)?
    };
    let tracked: Vec<String> = split_z(&ls.stdout).into_iter().map(String::from).collect();
    if !tracked.is_empty() {
        let mut a = vec![s("checkout"), s("--")];
        a.extend(tracked.iter().cloned());
        git_ok(&repo.top, &a)?;
    }
    let mut removed = 0;
    if opt_bool(args, "untracked").unwrap_or(false) {
        let mut a = vec![s("clean"), s("-f"), s("-q"), s("--")];
        a.extend(paths.iter().cloned());
        let before = git_ok(&repo.top, &{ let mut l = vec![s("ls-files"), s("--others"), s("--exclude-standard"), s("-z"), s("--")]; l.extend(paths.iter().cloned()); l })?;
        removed = split_z(&before.stdout).len();
        if removed > 0 { git_ok(&repo.top, &a)?; }
    }
    let mut st = op_status(repo)?;
    st["discarded"] = json!({ "tracked": tracked.len(), "untracked": removed });
    Ok(st)
}

fn op_commit(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let msg = arg_str(args, "message")?;
    if msg.trim().is_empty() || msg.len() > MAX_MESSAGE || msg.contains('\0') {
        return Err(MiniError::invalid("`message` must be a non-empty text under 64 KB"));
    }
    let mut a = vec![s("commit"), s("-q"), s("-m"), msg.to_string()];
    if opt_bool(args, "all").unwrap_or(false) { a.push(s("-a")); }
    if opt_bool(args, "allowEmpty").unwrap_or(false) { a.push(s("--allow-empty")); }
    let paths = pathspecs(repo, args)?;
    if !paths.is_empty() { a.push(s("--")); a.extend(paths); }
    git_ok(&repo.top, &a)?;
    let out = git_ok(&repo.top, &[s("log"), s("-1"), format!("--format={LOG_FORMAT}")])?;
    let c = parse_log(&out.stdout).into_iter().next().unwrap_or(Value::Null);
    Ok(json!({ "commit": c }))
}

fn op_log(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let limit = opt_u64(args, "limit")?.unwrap_or(50).clamp(1, MAX_LOG);
    let mut a = vec![s("log"), format!("-n{limit}"), format!("--format={LOG_FORMAT}")];
    if let Some(r) = rev_arg(args, "ref")? { a.push(r); }
    if let Some(b) = rev_arg(args, "since")? {
        // `base..HEAD`: what this branch added on top of a base.
        a.pop();
        a.push(format!("{b}..{}", rev_arg(args, "ref")?.unwrap_or_else(|| s("HEAD"))));
    }
    let paths = pathspecs(repo, args)?;
    a.push(s("--"));
    a.extend(paths);
    let out = run_git(&repo.top, &a)?;
    // An unborn branch has no log: that is an empty list, not an error.
    if out.code != Some(0) && out.stderr.contains("does not have any commits") {
        return Ok(json!({ "commits": [] }));
    }
    if out.code != Some(0) {
        git_ok(&repo.top, &a)?;
    }
    Ok(json!({ "commits": parse_log(&out.stdout) }))
}

impl Capability for GitCap {
    fn id(&self) -> &'static str {
        "host.git"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["status", "diff", "branches", "worktrees", "worktreeAdd", "worktreeRemove", "stage", "unstage", "discard", "commit", "log", "stageHunk", "unstageHunk", "push"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "status" | "diff" | "branches" | "worktrees" | "log" => SideEffect::None,
            "push" => SideEffect::External,
            "discard" | "worktreeRemove" => SideEffect::Destructive,
            _ => SideEffect::Local,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        Box::pin(async move {
            if !self_ops().contains(&call.op.as_str()) {
                return Err(unknown_op("host.git", &call.op));
            }
            let v = blocking(move || {
                let repo = open_repo(&call)?;
                match call.op.as_str() {
                    "status" => op_status(&repo),
                    "diff" => op_diff(&repo, &call.args),
                    "branches" => op_branches(&repo, &call.args),
                    "worktrees" => Ok(json!({ "worktrees": list_worktrees(&repo)?, "repo": repo.top.to_string_lossy() })),
                    "worktreeAdd" => op_worktree_add(&repo, &call),
                    "worktreeRemove" => op_worktree_remove(&repo, &call),
                    "stageHunk" => op_stage_hunk(&repo, &call.args, false),
                    "unstageHunk" => op_stage_hunk(&repo, &call.args, true),
                    "push" => op_push(&repo),
                    "stage" => op_stage(&repo, &call.args, true),
                    "unstage" => op_stage(&repo, &call.args, false),
                    "discard" => op_discard(&repo, &call.args),
                    "commit" => op_commit(&repo, &call.args),
                    "log" => op_log(&repo, &call.args),
                    other => Err(unknown_op("host.git", other)),
                }
            })
            .await?;
            json(v)
        })
    }
}

fn self_ops() -> &'static [&'static str] {
    GitCap.ops()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testutil::*;
    use std::sync::Arc;

    fn sh(dir: &Path, args: &[&str]) {
        let st = Command::new("git").arg("-C").arg(dir).args(["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false"]).args(args).env("GIT_CONFIG_NOSYSTEM", "1").output().unwrap();
        assert!(st.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&st.stderr));
    }

    /// A repository with one commit (`a.txt`), its env, and the dir guard.
    fn repo() -> (Arc<FakeEnv>, PathBuf, tempfile::TempDir) {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap().join("repo");
        std::fs::create_dir_all(&dir).unwrap();
        sh(&dir, &["init", "-q", "-b", "main"]);
        // Identity for commits made through the capability (it scrubs the environment, so config must live in the repo).
        sh(&dir, &["config", "user.name", "T"]);
        sh(&dir, &["config", "user.email", "t@example.com"]);
        sh(&dir, &["config", "commit.gpgsign", "false"]);
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        sh(&dir, &["add", "a.txt"]);
        sh(&dir, &["commit", "-q", "-m", "first"]);
        let env = FakeEnv::temp();
        *env.workspace.lock().unwrap() = Some(dir.clone());
        (env, dir, tmp)
    }

    async fn git(env: &Arc<FakeEnv>, op: &str, args: Value) -> MiniResult<Value> {
        call_cap(env, &GitCap, Some("dev.mini.agent"), "local:ws_1", op, args, json!({"roots": ["${workspace}"], "mode": "rw"})).await
    }

    #[tokio::test]
    async fn stage_one_hunk_and_reject_stale_hash() {
        let (env, dir, _tmp) = repo();
        let original: String = (0..30).map(|n| format!("line {n}\n")).collect();
        std::fs::write(dir.join("a.txt"), &original).unwrap();
        sh(&dir, &["add", "a.txt"]);
        sh(&dir, &["commit", "-qm", "lines"]);
        let changed = original.replace("line 1\n", "first change\n").replace("line 25\n", "second change\n");
        std::fs::write(dir.join("a.txt"), changed).unwrap();
        let diff = git(&env, "diff", json!({"paths": ["a.txt"]})).await.unwrap();
        let header = diff["patch"].as_str().unwrap().lines().find(|l| l.starts_with("@@ ")).unwrap();
        let args = json!({"path": "a.txt", "hunkHeader": header, "patchHash": diff["patchHash"]});
        git(&env, "stageHunk", args.clone()).await.unwrap();
        let staged = git(&env, "diff", json!({"staged": true})).await.unwrap();
        assert!(staged["patch"].as_str().unwrap().contains("first change"));
        assert!(!staged["patch"].as_str().unwrap().contains("second change"));
        let left = git(&env, "diff", json!({})).await.unwrap();
        assert!(left["patch"].as_str().unwrap().contains("second change"));
        assert!(git(&env, "stageHunk", args).await.unwrap_err().message.contains("stale"));
        let header = staged["patch"].as_str().unwrap().lines().find(|l| l.starts_with("@@ ")).unwrap();
        git(&env, "unstageHunk", json!({"path": "a.txt", "hunkHeader": header, "patchHash": staged["patchHash"]})).await.unwrap();
        assert_eq!(git(&env, "diff", json!({"staged": true})).await.unwrap()["patch"], "");
    }

    #[tokio::test]
    async fn staged_commit_leaves_later_same_file_edits_unstaged() {
        let (env, dir, _tmp) = repo();
        let file = dir.join("a.txt");
        let staged = b"reviewed first line\ntwo\n";
        let working = b"reviewed first line\nlater unstaged edit\n";
        std::fs::write(&file, staged).unwrap();
        git(&env, "stage", json!({"paths": ["a.txt"]})).await.unwrap();
        std::fs::write(&file, working).unwrap();

        let result = git(&env, "commit", json!({"message": "Commit staged change"})).await.unwrap();
        let sha = result["commit"]["sha"].as_str().unwrap();
        let tree = git_ok(&dir, &[s("show"), format!("{sha}:a.txt")]).unwrap();
        assert_eq!(tree.stdout.as_bytes(), staged);
        assert_eq!(std::fs::read(&file).unwrap(), working);
        let status = git(&env, "status", json!({})).await.unwrap();
        let files = status["files"].as_array().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0]["path"], "a.txt");
        assert_eq!(files[0]["staged"], false);
        assert_eq!(files[0]["unstaged"], true);
    }

    #[tokio::test]
    async fn hunk_writes_require_permission_and_reject_binary_and_rename_only() {
        let (env, dir, _tmp) = repo();
        for op in ["stageHunk", "unstageHunk", "push"] {
            let err = call_cap(&env, &GitCap, Some("dev.x"), "w", op, json!({}), json!({"roots": ["${workspace}"]})).await.unwrap_err();
            assert_eq!(err.code, ErrorCode::Forbidden);
        }
        assert_eq!(GitCap.op_side_effect("push"), SideEffect::External);
        assert_eq!(git(&env, "stageHunk", json!({"path": "../outside"})).await.unwrap_err().code, ErrorCode::InvalidInput);
        std::fs::write(dir.join("a.txt"), b"binary\0content").unwrap();
        let d = git(&env, "diff", json!({"paths": ["a.txt"]})).await.unwrap();
        assert!(git(&env, "stageHunk", json!({"path": "a.txt", "patchHash": d["patchHash"], "hunkHeader": "@@"})).await.unwrap_err().message.contains("binary"));
        sh(&dir, &["checkout", "--", "a.txt"]);
        sh(&dir, &["mv", "a.txt", "b.txt"]);
        let d = git(&env, "diff", json!({"staged": true, "paths": ["b.txt"]})).await.unwrap();
        // A rename-only diff has no selectable hunk.
        let err = git(&env, "unstageHunk", json!({"path": "b.txt", "patchHash": d["patchHash"], "hunkHeader": "@@"})).await.unwrap_err();
        assert!(err.message.contains("hunk") || err.message.contains("Hunk"));
    }

    #[test]
    fn validators() {
        for b in ["main", "feat/x", "mini/thread-1", "a.b_c-d"] { assert!(valid_branch(b), "{b}"); }
        for b in ["", "-x", "a..b", "a/", "/a", "a.lock", "a b", "x@{1}", "@", ".hidden", "a/.b", "a~1", "a:b"] { assert!(!valid_branch(b), "{b}"); }
        for r in ["HEAD", "HEAD~2", "main^", "origin/main", "abc123"] { assert!(valid_rev(r), "{r}"); }
        for r in ["--output=x", "HEAD@{1}", "a..b", "main~x", ""] { assert!(!valid_rev(r), "{r}"); }
        for p in ["a.txt", "src/x.rs", "./a"] { assert!(valid_rel_path(p), "{p}"); }
        for p in ["/etc/passwd", "../x", "a/../../b", "-rf", ":(top)x", ""] { assert!(!valid_rel_path(p), "{p}"); }
        assert_eq!(worktree_slug("feat/new thing"), "feat-new-thing");
        assert_eq!(worktree_slug("///"), "worktree");
    }

    #[test]
    fn parsers() {
        let st = parse_status("# branch.oid abc\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -1\01 .M N... 100644 100644 100644 aa bb a.txt\02 R. N... 100644 100644 100644 aa bb R100 new.txt\0old.txt\0? n.txt\0u UU N... 1 1 1 1 a b c c.txt\0");
        assert_eq!(st["branch"], "main");
        assert_eq!(st["ahead"], 2);
        assert_eq!(st["behind"], 1);
        let f = st["files"].as_array().unwrap();
        assert_eq!(f.len(), 4);
        assert_eq!(f[0]["unstaged"], true);
        assert_eq!(f[0]["staged"], false);
        assert_eq!(f[1]["origPath"], "old.txt");
        assert_eq!(f[1]["staged"], true);
        assert_eq!(f[2]["untracked"], true);
        assert_eq!(f[3]["conflicted"], true);

        let ns = parse_numstat("3\t1\ta.txt\0-\t-\timg.png\00\t0\t\0old.rs\0new.rs\0");
        assert_eq!(ns.len(), 3);
        assert_eq!(ns[0]["additions"], 3);
        assert_eq!(ns[1]["binary"], true);
        assert_eq!(ns[2]["path"], "new.rs");
        assert_eq!(ns[2]["oldPath"], "old.rs");

        let wt = parse_worktrees("worktree /r\nHEAD abc\nbranch refs/heads/main\n\nworktree /r/.mini/worktrees/x\nHEAD def\nbranch refs/heads/x\nlocked\n\nworktree /d\nHEAD 123\ndetached\n");
        assert_eq!(wt.len(), 3);
        assert_eq!(wt[0]["main"], true);
        assert_eq!(wt[1]["branch"], "x");
        assert_eq!(wt[1]["locked"], true);
        assert_eq!(wt[2]["detached"], true);

        let log = parse_log("aaa\0a\0Me\0m@x\01700000000\0p1 p2\0hello\x1e\nbbb\0b\0Me\0m@x\01700000001\0\0second\x1e");
        assert_eq!(log.len(), 2);
        assert_eq!(log[0]["parents"].as_array().unwrap().len(), 2);
        assert_eq!(log[1]["subject"], "second");
        assert_eq!(log[1]["at"], 1700000001000i64);

        let p = new_file_patch("n.txt", "x\ny");
        assert!(p.contains("@@ -0,0 +1,2 @@\n+x\n+y\n\\ No newline"));
    }

    #[tokio::test]
    async fn status_diff_stage_commit_log() {
        let (env, dir, _t) = repo();
        let st = git(&env, "status", json!({})).await.unwrap();
        assert_eq!(st["clean"], true);
        assert_eq!(st["branch"], "main");

        std::fs::write(dir.join("a.txt"), "one\nTWO\nthree\n").unwrap();
        std::fs::write(dir.join("new.txt"), "hello\n").unwrap();
        let st = git(&env, "status", json!({})).await.unwrap();
        assert_eq!(st["files"].as_array().unwrap().len(), 2);

        let d = git(&env, "diff", json!({"includeUntracked": true})).await.unwrap();
        let files = d["files"].as_array().unwrap();
        assert_eq!(files.len(), 2);
        let a = files.iter().find(|f| f["path"] == "a.txt").unwrap();
        assert_eq!(a["additions"], 2);
        assert_eq!(a["deletions"], 1);
        assert!(d["patch"].as_str().unwrap().contains("+TWO"));
        assert!(d["patch"].as_str().unwrap().contains("+++ b/new.txt"));

        git(&env, "stage", json!({"paths": ["a.txt"]})).await.unwrap();
        let staged = git(&env, "diff", json!({"staged": true})).await.unwrap();
        assert_eq!(staged["files"].as_array().unwrap().len(), 1);
        git(&env, "unstage", json!({"paths": ["a.txt"]})).await.unwrap();
        let staged = git(&env, "diff", json!({"staged": true})).await.unwrap();
        assert_eq!(staged["files"].as_array().unwrap().len(), 0);

        git(&env, "stage", json!({"all": true})).await.unwrap();
        let c = git(&env, "commit", json!({"message": "second"})).await.unwrap();
        assert_eq!(c["commit"]["subject"], "second");
        let log = git(&env, "log", json!({"limit": 5})).await.unwrap();
        assert_eq!(log["commits"].as_array().unwrap().len(), 2);
        let vs = git(&env, "diff", json!({"base": "HEAD~1", "stat": true})).await.unwrap();
        assert_eq!(vs["files"].as_array().unwrap().len(), 2);
        assert!(vs["patch"].is_null());
        let br = git(&env, "branches", json!({})).await.unwrap();
        assert_eq!(br["current"], "main");
        assert_eq!(br["branches"][0]["name"], "main");
    }

    #[tokio::test]
    async fn discard_restores_tracked_and_cleans_untracked_only_when_asked() {
        let (env, dir, _t) = repo();
        std::fs::write(dir.join("a.txt"), "changed\n").unwrap();
        std::fs::write(dir.join("junk.txt"), "x\n").unwrap();
        git(&env, "discard", json!({"paths": ["a.txt", "junk.txt"]})).await.unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "one\ntwo\n");
        assert!(dir.join("junk.txt").exists());
        let r = git(&env, "discard", json!({"paths": ["junk.txt"], "untracked": true})).await.unwrap();
        assert_eq!(r["discarded"]["untracked"], 1);
        assert!(!dir.join("junk.txt").exists());
        assert_eq!(r["clean"], true);
    }

    #[tokio::test]
    async fn worktree_reports_workspace_independently_of_repository() {
        let (env, dir, _tmp) = repo();
        let workspace = dir.parent().unwrap();
        *env.workspace.lock().unwrap() = Some(workspace.to_path_buf());
        let w = git(&env, "worktreeAdd", json!({"repo": dir, "branch": "child"})).await.unwrap();
        assert_eq!(w["repo"], dir.to_string_lossy().as_ref());
        assert_eq!(w["workspaceFolder"], workspace.to_string_lossy().as_ref());
    }

    #[tokio::test]
    async fn worktrees_are_created_listed_and_removed() {
        let (env, dir, _t) = repo();
        let w = git(&env, "worktreeAdd", json!({"branch": "mini/thread-1", "base": "main"})).await.unwrap();
        assert_eq!(w["workspaceFolder"], dir.to_string_lossy().as_ref());
        let path = PathBuf::from(w["path"].as_str().unwrap());
        assert!(path.starts_with(dir.join(WORKTREE_DIR)));
        assert!(path.join("a.txt").exists());
        // The main checkout does not see the worktree folder as untracked.
        let st = git(&env, "status", json!({})).await.unwrap();
        assert_eq!(st["clean"], true, "{st}");
        // The worktree is a repository of its own inside the roots.
        let st = git(&env, "status", json!({"repo": path.to_string_lossy()})).await.unwrap();
        assert_eq!(st["branch"], "mini/thread-1");
        let list = git(&env, "worktrees", json!({})).await.unwrap();
        assert_eq!(list["worktrees"].as_array().unwrap().len(), 2);
        // Creating it again conflicts; the main checkout cannot be removed.
        assert_eq!(git(&env, "worktreeAdd", json!({"branch": "mini/thread-1"})).await.unwrap_err().code, ErrorCode::Conflict);
        assert_eq!(git(&env, "worktreeRemove", json!({"path": dir.to_string_lossy()})).await.unwrap_err().code, ErrorCode::Forbidden);
        let r = git(&env, "worktreeRemove", json!({"path": path.to_string_lossy(), "deleteBranch": true})).await.unwrap();
        assert_eq!(r["branchDeleted"], true);
        assert!(!path.exists());
        let br = git(&env, "branches", json!({})).await.unwrap();
        assert_eq!(br["branches"].as_array().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn refuses_bad_input_and_outside_paths() {
        let (env, dir, _t) = repo();
        assert_eq!(git(&env, "diff", json!({"base": "--output=/tmp/x"})).await.unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(git(&env, "stage", json!({"paths": ["../x"]})).await.unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(git(&env, "stage", json!({"paths": ["-A"]})).await.unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(git(&env, "worktreeAdd", json!({"branch": "x y"})).await.unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(git(&env, "worktreeAdd", json!({"branch": "ok", "path": "/tmp/elsewhere"})).await.unwrap_err().code, ErrorCode::Forbidden);
        assert_eq!(git(&env, "commit", json!({"message": "  "})).await.unwrap_err().code, ErrorCode::InvalidInput);
        assert_eq!(git(&env, "status", json!({"repo": "/"})).await.unwrap_err().code, ErrorCode::Forbidden);
        // A symlink pointing out of the roots is not a path inside the repository.
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc", dir.join("out")).unwrap();
            assert_eq!(git(&env, "stage", json!({"paths": ["out/hosts"]})).await.unwrap_err().code, ErrorCode::Forbidden);
        }
        // Read-only grants may look but not change anything.
        let ro = call_cap(&env, &GitCap, Some("dev.x"), "w", "stage", json!({"all": true}), json!({"roots": ["${workspace}"]})).await.unwrap_err();
        assert_eq!(ro.code, ErrorCode::Forbidden);
        assert!(call_cap(&env, &GitCap, Some("dev.x"), "w", "status", json!({}), json!({"roots": ["${workspace}"]})).await.is_ok());
        // A granted sub-folder of a bigger repository does not open the repository.
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let e = call_cap(&env, &GitCap, Some("dev.x"), "w", "status", json!({}), json!({"roots": [dir.join("sub").to_string_lossy()]})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden);
    }

    #[tokio::test]
    async fn not_a_repository() {
        let tmp = tempfile::tempdir().unwrap();
        let env = FakeEnv::temp();
        *env.workspace.lock().unwrap() = Some(tmp.path().to_path_buf());
        let e = git(&env, "status", json!({})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::NotFound);
    }

    #[test]
    fn toplevel_cache_follows_the_repository() {
        let (_env, dir, _tmp) = repo();
        let sub = dir.join("sub");
        std::fs::create_dir_all(&sub).unwrap();
        let cached = |d: &Path| lock(&TOPLEVELS).as_ref().and_then(|m| m.get(d).cloned());
        assert_eq!(toplevel(&sub).unwrap(), Some(dir.clone()));
        assert_eq!(cached(&sub), Some(dir.clone()));
        assert_eq!(toplevel(&sub).unwrap(), Some(dir.clone()));
        // A repository created in between takes over.
        sh(&sub, &["init", "-q"]);
        assert_eq!(toplevel(&sub).unwrap(), Some(sub.clone()));
        std::fs::remove_dir_all(sub.join(".git")).unwrap();
        assert_eq!(toplevel(&sub).unwrap(), Some(dir.clone()));
        // A repository that is gone is not served from the cache.
        std::fs::remove_dir_all(dir.join(".git")).unwrap();
        assert_eq!(toplevel(&sub).unwrap(), None);
        assert_eq!(cached(&sub), None);
    }

    #[cfg(unix)]
    /// Install hook `name` that starts `body` in the background (waiting for it if `wait`) and records its pid.
    fn hook(dir: &Path, name: &str, body: &str, wait: bool) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let pid_file = dir.join(format!("{name}.pid"));
        let path = dir.join(".git/hooks").join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body} &\necho $! > '{}'\n{}\n", pid_file.display(), if wait { "wait" } else { "" })).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        pid_file
    }

    #[cfg(unix)]
    fn gone(pid: i32) -> bool {
        (0..60).any(|_| unsafe { libc::kill(pid, 0) } != 0 || { std::thread::sleep(Duration::from_millis(50)); false })
    }

    #[cfg(unix)]
    #[test]
    fn timeout_stops_everything_git_started() {
        let (_env, dir, _tmp) = repo();
        let pid_file = hook(&dir, "pre-commit", "sleep 30", true);
        let t = Instant::now();
        let r = run_git_timeout(&dir, &[s("commit"), s("-q"), s("--allow-empty"), s("-m"), s("x")], None, Duration::from_millis(500));
        assert_eq!(r.err().map(|e| e.code), Some(ErrorCode::Timeout));
        assert!(t.elapsed() < Duration::from_secs(3), "took {:?}", t.elapsed());
        let pid: i32 = std::fs::read_to_string(pid_file).unwrap().trim().parse().unwrap();
        assert!(gone(pid), "hook child {pid} survived the timeout");
    }

    #[cfg(unix)]
    #[test]
    fn finished_git_is_not_a_timeout_when_a_helper_holds_the_pipe() {
        let (_env, dir, _tmp) = repo();
        // Detached into its own group, so only the timeout's wait bounds it; git itself exits at once.
        let pid_file = hook(&dir, "post-commit", "perl -e 'setpgrp(0, 0); sleep 30'", false);
        let out = run_git_timeout(&dir, &[s("commit"), s("-q"), s("--allow-empty"), s("-m"), s("x")], None, Duration::from_millis(500)).unwrap();
        let pid: i32 = std::fs::read_to_string(pid_file).unwrap().trim().parse().unwrap();
        unsafe { libc::kill(pid, libc::SIGKILL) };
        assert_eq!(out.code, Some(0));
    }

    /// Spawns per `status` and its p50 over 20 runs. Run alone: `cargo test -p mini-caps --lib measure_status -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn measure_status() {
        let (env, _dir, _tmp) = repo();
        git(&env, "status", json!({})).await.unwrap();
        let before = GIT_SPAWNS.load(std::sync::atomic::Ordering::Relaxed);
        let mut times = Vec::new();
        for _ in 0..20 {
            let t = Instant::now();
            git(&env, "status", json!({})).await.unwrap();
            times.push(t.elapsed());
        }
        let spawns = GIT_SPAWNS.load(std::sync::atomic::Ordering::Relaxed) - before;
        times.sort();
        println!("MEASURE git status: {} spawns / 20 ops, p50 {:?}", spawns, times[10]);
    }
}
