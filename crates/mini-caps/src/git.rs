//! `host.git` — safe git operations inside the folders an app was granted.
//!
//! Every call names a repository (`repo`, default: the workspace folder) that must resolve inside the grant's roots, and the
//! repository's top level must be inside them too: a granted sub-folder of a bigger repository does not open the rest of it.
//! Paths are relative pathspecs checked against the roots and always passed after `--`; refs are checked against a strict
//! character set so nothing an app sends is read by git as an option. git runs with a scrubbed environment, no prompts,
//! no pager, no external diff drivers and no fsmonitor hook, with bounded output and a timeout.
//!
//! Ops: `status`, `diff` (unstaged / `staged` / against a `base` / between two revisions / one `commit`), `branches`,
//! `worktrees`, `worktreeAdd`, `worktreeRemove`, `stage`, `unstage`, `discard`, `commit`, `log`; a file's past in
//! [`history`] (`show`, `commitInfo`, `blame`); moving between branches and putting changes aside in [`branches`]
//! (`switchBranch`, `stash`); other computers in [`remote`] (`fetch`, `pull`, `pushBranch`); and a merge that stopped in
//! [`merging`] (`conflicts`, `resolve`, `mergeState`, `mergeAbort`, `mergeContinue`). Writes need `mode: "rw"` in the grant.
//!
//! `worktreeAdd` can also seed the new worktree from the main checkout: `share` links git-ignored folders into it and
//! `copy` copies git-ignored files. Only literal relative paths are taken, only paths git ignores, and nothing the branch
//! already holds is replaced.
use crate::roots::Roots;
use crate::util::*;
use mini_contract::*;
use serde_json::{json, Value};
use std::io::{Read, Write};
use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

mod branches;
mod history;
mod merging;
mod remote;
#[cfg(test)]
mod branches_tests;
#[cfg(test)]
mod history_tests;
#[cfg(test)]
mod merging_tests;
#[cfg(test)]
mod remote_tests;

/// Most bytes of git output kept per stream (a patch beyond this is cut and marked `truncated`).
pub const MAX_OUTPUT: usize = 2 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_PATHS: usize = 1000;
const MAX_MESSAGE: usize = 64 * 1024;
const MAX_LOG: u64 = 500;
/// Most commits `log` skips (paging), and the longest `search` / `author` text.
const MAX_SKIP: u64 = 1_000_000;
const MAX_SEARCH: usize = 200;
/// Untracked files larger than this are listed without line counts or a synthesized patch.
const UNTRACKED_TEXT_MAX: u64 = 256 * 1024;
/// Where `worktreeAdd` puts a worktree when no `path` is given, relative to the repository's top level.
pub const WORKTREE_DIR: &str = ".mini/worktrees";
/// Most folders `worktreeAdd` links into a new worktree (`share`), and most files it copies (`copy`).
const MAX_SHARE: usize = 32;
const MAX_COPY: usize = 64;
/// A file larger than this is not copied into a new worktree.
const MAX_COPY_BYTES: u64 = 1024 * 1024;
/// Longest `share` / `copy` path, in bytes.
const MAX_SEED_PATH: usize = 512;

pub struct GitCap;

// ------------------------------------------------------------------ validation (pure)

/// A branch name git would accept and that cannot be read as an option or a revision expression. Letters of any script
/// and the punctuation people do put in branch names (`fix-#12`, `renovate/@types/node`, `c++`) are taken; what git reads
/// as syntax (`~ ^ : ? * [ \`, `..`, `@{`), spaces, control characters and what a shell would read are not.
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
        && name.chars().all(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | '#' | '+' | '@' | '=' | ',' | '%'))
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
            (f.len() == 7).then(|| log_entry(&f))
        })
        .collect()
}

/// A commit from its seven [`LOG_FORMAT`] fields.
fn log_entry(f: &[&str]) -> Value {
    json!({
        "sha": f[0], "short": f[1], "author": f[2], "email": f[3],
        "at": f[4].trim().parse::<i64>().unwrap_or(0) * 1000,
        "parents": f[5].split_whitespace().collect::<Vec<_>>(),
        "subject": f[6],
    })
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

/// What one git run printed, before it is read as text (a file's bytes are not always text).
struct RawOut {
    code: Option<i32>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    truncated: bool,
}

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

/// The session variables git is allowed to see (the shared PASS_ENV, plus a LC_ALL carried over as LC_CTYPE) and the
/// settings Mini pins. Git's messages are matched by callers (for example the dirty-checkout refusal on a
/// merge), so they must be in English whatever language the session runs in: LC_MESSAGES=C with LANGUAGE
/// empty does that. LC_ALL is never passed on, since it would beat LC_MESSAGES; the character-type locale
/// the user chose stays, so hooks, credential helpers and ssh that git starts still see their UTF-8 locale.
fn git_env(cmd: &mut Command, session: impl Fn(&str) -> Option<std::ffi::OsString>) {
    // Git never needs a terminal type, and LC_ALL is carried over as LC_CTYPE below.
    for k in crate::util::PASS_ENV.iter().filter(|k| !matches!(**k, "TERM" | "LC_ALL")) {
        if let Some(v) = session(k) { cmd.env(k, v); }
    }
    if session("LC_CTYPE").is_none() {
        if let Some(v) = session("LC_ALL") { cmd.env("LC_CTYPE", v); }
    }
    cmd.env_remove("LC_ALL").env("LC_MESSAGES", "C").env("LANGUAGE", "");
    cmd.env("GIT_LITERAL_PATHSPECS", "1").env("GIT_TERMINAL_PROMPT", "0").env("GIT_PAGER", "cat").env("GIT_OPTIONAL_LOCKS", "0").env("GIT_ASKPASS", "").env("SSH_ASKPASS", "");
}

fn run_git_timeout(dir: &Path, args: &[String], input: Option<Vec<u8>>, timeout: Duration) -> MiniResult<GitOut> {
    run_git_raw(dir, args, input, timeout, &[]).map(text_out)
}

fn text_out(raw: RawOut) -> GitOut {
    GitOut {
        code: raw.code,
        stdout: String::from_utf8_lossy(&raw.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&raw.stderr).into_owned(),
        truncated: raw.truncated,
    }
}

/// `extra_env` is added on top of the scrubbed environment (the network ops in [`remote`] use it).
fn run_git_raw(dir: &Path, args: &[String], input: Option<Vec<u8>>, timeout: Duration, extra_env: &[(String, std::ffi::OsString)]) -> MiniResult<RawOut> {
    #[cfg(test)]
    GIT_SPAWNS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    // `safe.bareRepository=explicit`: a plain folder that was filled with `HEAD`, `objects`, `refs` and a `config`
    // is not taken for a repository, so a config written there (filters, aliases, hooks) is never read. A real
    // repository is found through its `.git`, which `host.fs` does not let an app create or change.
    let mut cmd = Command::new("git");
    cmd.arg("-C").arg(dir)
        .args(["-c", "core.fsmonitor=false", "-c", "core.quotepath=off", "-c", "color.ui=false", "-c", "diff.external=", "-c", "core.pager=cat", "-c", "safe.bareRepository=explicit"])
        .args(args)
        .env_clear()
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    git_env(&mut cmd, |k| std::env::var_os(k));
    cmd.envs(extra_env.iter().map(|(k, v)| (k, v)));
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
    Ok(RawOut { code: status.and_then(|s| s.code()), stdout: out.0, stderr: err.0, truncated: out.1 })
}

/// Like [`run_git`], but a non-zero exit becomes an error carrying git's own message.
fn git_ok(dir: &Path, args: &[String]) -> MiniResult<GitOut> {
    let out = run_git(dir, args)?;
    if out.code == Some(0) { Ok(out) } else { Err(git_failed(&out)) }
}

/// The error for a git run that failed for a reason nobody here knows better: git's own first line.
fn git_failed(out: &GitOut) -> MiniError {
    let msg = out.stderr.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("git failed").trim_start_matches("fatal: ").trim_start_matches("error: ");
    MiniError::new(ErrorCode::Conflict, format!("git: {msg}")).with_detail(json!({ "stderr": out.stderr.chars().take(4000).collect::<String>(), "code": out.code }))
}

/// A refusal because of the state the repository is in: a conflict with `detail.reason` for programs, and more `detail`.
fn refuse(reason: &str, message: impl Into<String>, mut detail: Value) -> MiniError {
    detail["reason"] = json!(reason);
    MiniError::new(ErrorCode::Conflict, message).with_detail(detail)
}

/// Most file names put into an error's `detail`.
const MAX_NAMED: usize = 200;

/// The files git lists, one per indented line, when it refuses to write over local changes or untracked files.
fn named_files(stderr: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for l in stderr.lines() {
        if let Some(name) = l.strip_prefix('\t').or(l.strip_prefix("  ")).filter(|n| !n.is_empty()) {
            if !out.iter().any(|x| x == name) { out.push(name.to_string()); }
        }
    }
    out
}

/// "a.txt", "a.txt and b.txt", "a.txt, b.txt and 4 more": files in a sentence.
fn file_words(files: &[String]) -> String {
    match files {
        [] => "some files".into(),
        [a] => a.clone(),
        [a, b] => format!("{a} and {b}"),
        [a, b, rest @ ..] => format!("{a}, {b} and {} more", rest.len()),
    }
}

/// Git stopped because `doing` would write over changes that are only on disk. `None` when it failed for another reason.
fn would_overwrite(out: &GitOut, doing: &str) -> Option<MiniError> {
    let files = named_files(&out.stderr);
    let refused = out.stderr.contains("would be overwritten by") || out.stderr.contains("would be removed by") || out.stderr.contains("would lose untracked files");
    (refused && !files.is_empty()).then(|| overwrite_refusal(&files, doing))
}

fn overwrite_refusal(files: &[String], doing: &str) -> MiniError {
    refuse(
        "would_overwrite",
        format!("{doing} would overwrite your changes in {}. Commit them or put them aside first.", file_words(files)),
        json!({ "files": files.iter().take(MAX_NAMED).collect::<Vec<_>>(), "count": files.len() }),
    )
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
    let repo = Repo { roots, top };
    keep_profile_out(&repo);
    Ok(repo)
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

/// The one `path` of a call, in the form git prints it (`./a//b` becomes `a/b`), checked like [`pathspecs`]. The file need
/// not exist now: these ops also look at the past, where a folder of today may have been a file.
fn path_arg(repo: &Repo, args: &Value) -> MiniResult<String> {
    let p = arg_str(args, "path")?;
    if !valid_rel_path(p) {
        return Err(MiniError::invalid("`path` is not a path inside the repository"));
    }
    let clean: PathBuf = Path::new(p).components().filter(|c| matches!(c, Component::Normal(_))).collect();
    if clean.as_os_str().is_empty() {
        return Err(MiniError::invalid("`path` must name a file"));
    }
    let mut part = clean.clone();
    loop {
        match repo.roots.resolve(&repo.top.join(&part)) {
            Ok(_) => break,
            // Not a folder any more: what is above it still has to be inside.
            Err(e) if e.code == ErrorCode::Internal && part.pop() && !part.as_os_str().is_empty() => {}
            Err(e) => return Err(e),
        }
    }
    let names: Vec<String> = clean.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
    Ok(names.join("/"))
}

/// The full id of the commit `rev` names, or `None` when there is no such commit.
fn commit_id(repo: &Repo, rev: &str) -> MiniResult<Option<String>> {
    let out = run_git(&repo.top, &[s("rev-parse"), s("--verify"), s("--quiet"), format!("{rev}^{{commit}}")])?;
    Ok((out.code == Some(0)).then(|| out.stdout.trim().to_string()))
}

fn need_commit(repo: &Repo, rev: &str) -> MiniResult<String> {
    commit_id(repo, rev)?.ok_or_else(no_such_revision)
}

fn no_such_revision() -> MiniError {
    MiniError::not_found("there is no such commit in this repository").with_detail(json!({ "reason": "no_such_revision" }))
}

/// The branch checked out, or `None` when none is (a detached HEAD, also in the middle of a rebase).
fn current_branch(repo: &Repo) -> MiniResult<Option<String>> {
    let out = run_git(&repo.top, &[s("symbolic-ref"), s("--quiet"), s("--short"), s("HEAD")])?;
    Ok((out.code == Some(0)).then(|| out.stdout.trim().to_string()))
}

fn ref_exists(repo: &Repo, full: &str) -> MiniResult<bool> {
    Ok(run_git(&repo.top, &[s("show-ref"), s("--verify"), s("--quiet"), s(full)])?.code == Some(0))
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
    if args.get("to").is_some_and(|v| !v.is_null()) || args.get("commit").is_some_and(|v| !v.is_null()) {
        return history::op_diff_commits(repo, args, base, staged);
    }
    let context = opt_u64(args, "context")?.unwrap_or(3).min(50);
    let mut paths = pathspecs(repo, args)?;
    if paths.len() == 1 {
        let status = op_status(repo)?;
        if let Some(old) = status["files"].as_array().and_then(|files| files.iter().find(|f| f["path"].as_str() == Some(paths[0].as_str()))).and_then(|f| f["origPath"].as_str()) {
            paths.extend(pathspecs(repo, &json!({"paths": [old]}))?);
        }
    }
    let mut common = vec![s("diff"), s("--no-color"), s("--no-ext-diff"), s("--no-textconv"), s("-M")];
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
            if !repo.roots.contains(&full) { continue; }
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

/// Add `lines` to the common git dir's `info/exclude` (shared by every worktree), skipping the ones already there.
/// Best effort: a repository whose exclude file cannot be written still works, it only shows more untracked paths.
fn exclude_lines(repo: &Repo, comment: &str, lines: &[String]) {
    let Ok(out) = run_git(&repo.top, &[s("rev-parse"), s("--git-common-dir")]) else { return };
    if out.code != Some(0) { return; }
    let common = PathBuf::from(out.stdout.trim());
    let common = if common.is_absolute() { common } else { repo.top.join(common) };
    let file = common.join("info").join("exclude");
    let cur = match std::fs::read_to_string(&file) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
        // Lines Mini cannot read are still the person's: never written over.
        Err(_) => return,
    };
    let new: Vec<&String> = lines.iter().filter(|line| !cur.lines().any(|l| l.trim() == line.as_str())).collect();
    if new.is_empty() { return; }
    let _ = std::fs::create_dir_all(common.join("info"));
    let sep = if cur.is_empty() || cur.ends_with('\n') { "" } else { "\n" };
    let mut text = format!("{cur}{sep}# {comment}\n");
    for line in new {
        text.push_str(line);
        text.push('\n');
    }
    let _ = crate::fs::save(&file, text.as_bytes());
}

/// A repository that holds Mini's own folder (a home folder kept in git) must not count it among its untracked files: "all changes"
/// would show, commit, put aside or delete Mini's keys and data.
fn keep_profile_out(repo: &Repo) {
    let Some(rel) = repo.roots.profile_within(&repo.top) else { return };
    let mut line = String::new();
    for name in rel.components() {
        line.push('/');
        for c in name.as_os_str().to_string_lossy().chars() {
            if matches!(c, '\\' | '*' | '?' | '[') { line.push('\\'); }
            line.push(c);
        }
    }
    exclude_lines(repo, "Mini's own folder", &[line + "/"]);
}

/// Keep `.mini/worktrees/` out of the main checkout's status without touching tracked files.
fn exclude_worktree_dir(repo: &Repo) {
    exclude_lines(repo, "Mini agent worktrees", &[format!("/{WORKTREE_DIR}/")]);
}

/// Keep what `worktreeAdd` linked or copied out of every worktree's status. A `.gitignore` line such as `node_modules/`
/// matches folders only and git sees a link as a file, so without this the link would show as untracked in the new
/// worktree. A copy was only checked against the main checkout's ignore rules, and the new worktree may not have them
/// (a `.gitignore` line that is not committed yet, or a base branch without it): there `.env.local` would be an
/// untracked file that the next "stage all" commits. The line changes nothing in the main checkout, where the path is
/// already ignored.
fn exclude_seeded(repo: &Repo, rels: &[String]) {
    let lines: Vec<String> = rels.iter().map(|rel| format!("/{rel}")).collect();
    exclude_lines(repo, "Mini shared worktree folders", &lines);
}

/// A `share` / `copy` path in its normal form (`./` and a trailing `/` dropped), or `None` when it is not a plain relative
/// path inside the repository. Strict on purpose: the path is joined onto two folders, handed to `git check-ignore` and
/// written as a line into `info/exclude`, where a newline or a pattern character would add ignore rules for every
/// worktree of the repository.
/// Nothing under `.git` or [`WORKTREE_DIR`] is accepted, nor a parent of [`WORKTREE_DIR`] (a link to it from inside a
/// worktree would lead back onto the worktree).
fn seed_rel(raw: &str) -> Option<String> {
    let rel = raw.strip_prefix("./").unwrap_or(raw);
    let rel = rel.strip_suffix('/').unwrap_or(rel);
    if rel.is_empty() || rel.len() > MAX_SEED_PATH || rel.starts_with(['/', '!', '#', ':', ' ']) || rel.ends_with(' ') {
        return None;
    }
    if rel.chars().any(|c| c.is_control() || matches!(c, '\\' | '*' | '?' | '[')) {
        return None;
    }
    if rel.split('/').any(|seg| seg.is_empty() || seg == "." || seg == ".." || seg.eq_ignore_ascii_case(".git")) {
        return None;
    }
    let lower = rel.to_ascii_lowercase();
    let reserved = WORKTREE_DIR.to_ascii_lowercase();
    let within = |inner: &str, outer: &str| inner == outer || inner.strip_prefix(outer).is_some_and(|rest| rest.starts_with('/'));
    if within(&lower, &reserved) || within(&reserved, &lower) {
        return None;
    }
    Some(rel.to_string())
}

/// The `share` or `copy` list of a `worktreeAdd` call: at most `max` safe relative paths, duplicates dropped.
fn seed_paths(args: &Value, key: &str, max: usize) -> MiniResult<Vec<String>> {
    let list = match args.get(key) {
        None | Some(Value::Null) => return Ok(Vec::new()),
        Some(Value::Array(list)) => list,
        Some(_) => return Err(MiniError::invalid(format!("`{key}` must be a list of paths"))),
    };
    if list.len() > max {
        return Err(MiniError::invalid(format!("`{key}` takes at most {max} paths")));
    }
    let mut out: Vec<String> = Vec::with_capacity(list.len());
    for entry in list {
        let rel = entry.as_str().and_then(seed_rel).ok_or_else(|| MiniError::invalid(format!("`{key}` holds something that is not a plain relative path inside the repository")))?;
        if !out.contains(&rel) { out.push(rel); }
    }
    Ok(out)
}

#[derive(Clone, Copy, PartialEq)]
enum SeedKind {
    Share,
    Copy,
}

#[cfg(unix)]
fn link_dir(source: &Path, dest: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(source, dest)
}

#[cfg(windows)]
fn link_dir(source: &Path, dest: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_dir(source, dest)
}

/// Make the folders between `wt` and `dest` one at a time, refusing to pass through a link or a file: a link the branch
/// tracks must not send the new entry outside the worktree.
fn seed_parent(wt: &Path, rel: &str) -> Option<PathBuf> {
    let mut dir = wt.to_path_buf();
    let mut segs: Vec<&str> = rel.split('/').collect();
    segs.pop();
    for seg in segs {
        dir.push(seg);
        match std::fs::symlink_metadata(&dir) {
            Ok(m) if m.is_dir() => {}
            Ok(_) => return None,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => std::fs::create_dir(&dir).ok()?,
            Err(_) => return None,
        }
    }
    dir.canonicalize().ok().filter(|canon| canon.starts_with(wt)).map(|_| dir)
}

/// Link or copy one path from the main checkout (`top`) into the new worktree (`wt`). `Err` holds the reason it was left
/// alone; nothing already in the worktree is ever replaced.
fn seed_one(top: &Path, wt: &Path, rel: &str, kind: SeedKind) -> Result<(), &'static str> {
    // A link anywhere on the way to the source could lead out of the repository, so the source is walked, not resolved.
    let mut source = top.to_path_buf();
    let mut meta = None;
    for seg in rel.split('/') {
        source.push(seg);
        let m = match std::fs::symlink_metadata(&source) {
            Ok(m) => m,
            Err(e) if matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => return Err("missing"),
            Err(_) => return Err("failed"),
        };
        if m.file_type().is_symlink() { return Err("symlink"); }
        meta = Some(m);
    }
    let meta = meta.ok_or("failed")?;
    match kind {
        SeedKind::Share if !meta.is_dir() => return Err("not_directory"),
        SeedKind::Copy if !meta.is_file() => return Err("not_file"),
        SeedKind::Copy if meta.len() > MAX_COPY_BYTES => return Err("too_large"),
        _ => {}
    }
    // The worktree must not be linked onto a folder that holds it, and nothing is taken from inside it.
    if wt.starts_with(&source) || source.starts_with(wt) { return Err("failed"); }
    // `check-ignore` refuses the literal-pathspec mode every other call here runs in. Turning it off for this one call is
    // safe: [`seed_rel`] already refused every pattern character and a leading `:`.
    let ignored = run_git(top, &[s("--no-literal-pathspecs"), s("check-ignore"), s("-q"), s("--"), s(rel)]).map_err(|_| "failed")?;
    match ignored.code {
        Some(0) => {}
        Some(1) => return Err("not_ignored"),
        _ => return Err("failed"),
    }
    let dest = wt.join(rel);
    if std::fs::symlink_metadata(&dest).is_ok() { return Err("exists"); }
    let parent = seed_parent(wt, rel).ok_or("failed")?;
    let dest = parent.join(dest.file_name().ok_or("failed")?);
    match kind {
        SeedKind::Share => link_dir(&source, &dest).map_err(|_| "failed"),
        SeedKind::Copy => std::fs::copy(&source, &dest).map(|_| ()).map_err(|_| "failed"),
    }
}

/// Link the `share` folders and copy the `copy` files from the main checkout into a worktree that was just made. Never
/// fails the call: each entry reports `{ path, kind, done, reason? }` and the worktree stands either way.
fn seed_worktree(top: &Path, wt: &Path, share: &[String], copy: &[String]) -> Vec<Value> {
    let entries = share.iter().map(|rel| (rel, SeedKind::Share)).chain(copy.iter().map(|rel| (rel, SeedKind::Copy)));
    entries
        .map(|(rel, kind)| {
            let kind_name = if kind == SeedKind::Share { "share" } else { "copy" };
            match seed_one(top, wt, rel, kind) {
                Ok(()) => json!({ "path": rel, "kind": kind_name, "done": true }),
                Err(reason) => json!({ "path": rel, "kind": kind_name, "done": false, "reason": reason }),
            }
        })
        .collect()
}

fn op_worktree_add(repo: &Repo, call: &CapCall) -> MiniResult<Value> {
    repo.roots.require_write()?;
    let args = &call.args;
    let branch = branch_arg(args, "branch")?;
    let base = rev_arg(args, "base")?;
    let create = opt_bool(args, "newBranch").unwrap_or(true);
    // Checked before anything is made, so a bad list leaves no worktree behind.
    let share = seed_paths(args, "share", MAX_SHARE)?;
    let copy = seed_paths(args, "copy", MAX_COPY)?;
    let target = match opt_str(args, "path") {
        Some(p) => repo.roots.user_path(p, call.env.as_ref(), &call.context)?,
        None => repo.top.join(WORKTREE_DIR).join(worktree_slug(&branch)),
    };
    let (target, exists) = repo.roots.resolve(&target)?;
    if exists {
        return Err(MiniError::new(ErrorCode::Conflict, "a file or folder already exists where the worktree would go"));
    }
    // Files of a branch are laid out there. As a `.git` they would be a repository's settings, whose programs git runs.
    if opt_str(args, "path").is_some() && (crate::fs::git_meta_path(&target) || crate::fs::credential_path(&target)) {
        return Err(MiniError::forbidden("A worktree cannot go into git's own files or a place that holds sign-in keys. Choose another folder.").with_detail(json!({ "reason": "closed_place" })));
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
    let mut added = json!({ "path": path.to_string_lossy(), "branch": branch, "head": head, "base": base, "repo": repo.top.to_string_lossy(), "workspaceFolder": workspace_folder });
    if !share.is_empty() || !copy.is_empty() {
        let seeded = seed_worktree(&repo.top, &path, &share, &copy);
        let placed: Vec<String> = seeded.iter().filter(|e| e["done"] == true).filter_map(|e| e["path"].as_str().map(str::to_string)).collect();
        exclude_seeded(repo, &placed);
        added["seeded"] = Value::Array(seeded);
    }
    Ok(added)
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

/// Merge a local branch into the branch checked out in `repo`. A merge that conflicts is undone, so the checkout is left as it was
/// and the error names the files that clash.
fn op_merge(repo: &Repo, args: &Value) -> MiniResult<Value> {
    repo.roots.require_write()?;
    // git refuses a merge on top of one the person has not finished, and undoing "ours" would then undo theirs.
    merging::need_settled(repo, "merging")?;
    let branch = arg_str(args, "branch")?;
    if !valid_branch(branch) {
        return Err(MiniError::invalid("`branch` must be a plain branch name"));
    }
    let into = run_git(&repo.top, &[s("symbolic-ref"), s("--quiet"), s("--short"), s("HEAD")])?;
    if into.code != Some(0) {
        return Err(MiniError::invalid("this checkout is not on a branch, so there is nothing to merge into"));
    }
    let into = into.stdout.trim().to_string();
    if into == branch {
        return Err(MiniError::invalid("a branch cannot be merged into itself"));
    }
    if run_git(&repo.top, &[s("rev-parse"), s("--verify"), s("--quiet"), format!("refs/heads/{branch}")])?.code != Some(0) {
        return Err(MiniError::not_found("that branch does not exist"));
    }
    let message = opt_str(args, "message").map(str::trim).filter(|m| !m.is_empty()).map(String::from).unwrap_or_else(|| format!("Merge {branch} into {into}"));
    if message.len() > MAX_MESSAGE || message.contains('\0') {
        return Err(MiniError::invalid("`message` must be a text under 64 KB"));
    }
    let out = run_git(&repo.top, &[s("merge"), s("--no-edit"), s("-m"), message, s("--"), s(branch)])?;
    if out.code != Some(0) {
        let clash = git_ok(&repo.top, &[s("diff"), s("--name-only"), s("--diff-filter=U"), s("-z")]).map(|o| split_z(&o.stdout).into_iter().map(String::from).collect::<Vec<_>>()).unwrap_or_default();
        git_ok(&repo.top, &[s("merge"), s("--abort")]).ok();
        if clash.is_empty() {
            let msg = out.stderr.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("git could not merge").trim_start_matches("fatal: ").trim_start_matches("error: ");
            return Err(MiniError::new(ErrorCode::Conflict, format!("Could not merge {branch} into {into}: {msg}")));
        }
        return Err(MiniError::new(ErrorCode::Conflict, format!("{branch} cannot be merged into {into}: it clashes in {}", clash.join(", "))).with_detail(json!({ "conflicts": clash })));
    }
    let head = git_ok(&repo.top, &[s("rev-parse"), s("HEAD")])?.stdout.trim().to_string();
    Ok(json!({ "merged": branch, "into": into, "sha": head }))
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

/// A `log` filter text: matched as written, never as a pattern.
fn search_arg(args: &Value, key: &str) -> MiniResult<Option<String>> {
    match opt_str(args, key).filter(|v| !v.is_empty()) {
        None => Ok(None),
        // A newline would start a second pattern.
        Some(v) if v.len() > MAX_SEARCH || v.chars().any(char::is_control) => Err(MiniError::invalid(format!("`{key}` must be one line of at most {MAX_SEARCH} characters"))),
        Some(v) => Ok(Some(v.to_string())),
    }
}

fn op_log(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let limit = opt_u64(args, "limit")?.unwrap_or(50).clamp(1, MAX_LOG);
    let skip = opt_u64(args, "skip")?.unwrap_or(0).min(MAX_SKIP);
    let paths = pathspecs(repo, args)?;
    let follow = opt_bool(args, "follow").unwrap_or(false);
    if follow && paths.len() != 1 {
        return Err(MiniError::invalid("`follow` needs exactly one path"));
    }
    let mut a = vec![s("log"), format!("-n{limit}"), s("--no-show-signature")];
    if skip > 0 { a.push(format!("--skip={skip}")); }
    let (search, author) = (search_arg(args, "search")?, search_arg(args, "author")?);
    if search.is_some() || author.is_some() { a.extend([s("--fixed-strings"), s("--regexp-ignore-case")]); }
    if let Some(q) = search { a.push(format!("--grep={q}")); }
    if let Some(q) = author { a.push(format!("--author={q}")); }
    if follow {
        a.extend([s("--follow"), s("-M"), s("--name-status"), s("-z"), format!("--format={}", history::FOLLOW_FORMAT)]);
    } else {
        a.push(format!("--format={LOG_FORMAT}"));
    }
    let tip = rev_arg(args, "ref")?;
    match rev_arg(args, "since")? {
        // `base..HEAD`: what this branch added on top of a base.
        Some(b) => a.push(format!("{b}..{}", tip.unwrap_or_else(|| s("HEAD")))),
        None => a.extend(tip),
    }
    a.push(s("--"));
    a.extend(paths.iter().cloned());
    let out = run_git(&repo.top, &a)?;
    // An unborn branch has no log: that is an empty list, not an error.
    if out.code != Some(0) && out.stderr.contains("does not have any commits") {
        return Ok(json!({ "commits": [] }));
    }
    if out.code != Some(0) {
        return Err(git_failed(&out));
    }
    Ok(json!({ "commits": if follow { history::parse_follow_log(&out.stdout, &paths[0]) } else { parse_log(&out.stdout) } }))
}

impl Capability for GitCap {
    fn id(&self) -> &'static str {
        "host.git"
    }
    fn ops(&self) -> &'static [&'static str] {
        &["status", "diff", "branches", "worktrees", "worktreeAdd", "worktreeRemove", "merge", "stage", "unstage", "discard", "commit", "log", "stageHunk", "unstageHunk", "push",
            "show", "commitInfo", "blame", "switchBranch", "stash", "fetch", "pull", "pushBranch", "conflicts", "resolve", "mergeState", "mergeAbort", "mergeContinue"]
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "status" | "diff" | "branches" | "worktrees" | "log" | "show" | "commitInfo" | "blame" | "conflicts" | "mergeState" => SideEffect::None,
            // They talk to another computer with the person's sign-in; `pull` also moves the branch.
            "push" | "pushBranch" | "fetch" | "pull" => SideEffect::External,
            // `mergeAbort` throws away conflict work, and `stash` is one op for four actions, one of which is `drop`:
            // the class is per op, so it is the class of its worst action.
            "discard" | "worktreeRemove" | "mergeAbort" | "stash" => SideEffect::Destructive,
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
                    "merge" => op_merge(&repo, &call.args),
                    "stageHunk" => op_stage_hunk(&repo, &call.args, false),
                    "unstageHunk" => op_stage_hunk(&repo, &call.args, true),
                    "push" => op_push(&repo),
                    "stage" => op_stage(&repo, &call.args, true),
                    "unstage" => op_stage(&repo, &call.args, false),
                    "discard" => op_discard(&repo, &call.args),
                    "commit" => op_commit(&repo, &call.args),
                    "log" => op_log(&repo, &call.args),
                    "show" => history::op_show(&repo, &call.args),
                    "commitInfo" => history::op_commit_info(&repo, &call.args),
                    "blame" => history::op_blame(&repo, &call.args),
                    "switchBranch" => branches::op_switch(&repo, &call.args),
                    "stash" => branches::op_stash(&repo, &call.args),
                    "fetch" => remote::op_fetch(&repo, &call.args),
                    "pull" => remote::op_pull(&repo),
                    "pushBranch" => remote::op_push_branch(&repo, &call.args),
                    "conflicts" => merging::op_conflicts(&repo, &call.args),
                    "resolve" => merging::op_resolve(&repo, &call.args),
                    "mergeState" => Ok(merging::merge_state(&repo)?.to_json()),
                    "mergeAbort" => merging::op_abort(&repo),
                    "mergeContinue" => merging::op_continue(&repo, &call.args),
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

    #[test]
    fn git_env_pins_english_messages_and_keeps_the_ctype_locale() {
        let session = |k: &str| match k {
            "LC_ALL" => Some("de_DE.UTF-8".into()),
            "LANG" => Some("de_DE.UTF-8".into()),
            _ => None,
        };
        let mut cmd = Command::new("git");
        git_env(&mut cmd, session);
        let get = |name: &str| cmd.get_envs().find(|(k, _)| *k == name).map(|(_, v)| v.map(|v| v.to_owned()));
        assert_eq!(get("LC_ALL"), Some(None), "LC_ALL must be removed, it beats LC_MESSAGES");
        assert_eq!(get("LC_MESSAGES"), Some(Some("C".into())));
        assert_eq!(get("LANGUAGE"), Some(Some("".into())));
        assert_eq!(get("LC_CTYPE"), Some(Some("de_DE.UTF-8".into())), "the user's ctype locale survives");
        assert_eq!(get("LANG"), Some(Some("de_DE.UTF-8".into())));
    }

    /// Through the real run_git: a git alias reports the locale variables the child (and so any hook) sees.
    #[test]
    fn run_git_children_see_english_messages_and_no_lc_all() {
        let tmp = tempfile::tempdir().unwrap();
        let args: Vec<String> = ["-c", "alias.probe=!printf '%s|%s|%s' \"${LC_ALL-unset}\" \"$LC_MESSAGES\" \"${LANGUAGE-unset}\"", "probe"].map(String::from).to_vec();
        let out = run_git(tmp.path(), &args).unwrap();
        assert_eq!(out.stdout, "unset|C|");
    }

    pub(super) fn sh(dir: &Path, args: &[&str]) {
        let st = Command::new("git").arg("-C").arg(dir).args(["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", "-c", "commit.gpgsign=false"]).args(args).env("GIT_CONFIG_NOSYSTEM", "1").output().unwrap();
        assert!(st.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&st.stderr));
    }

    /// A repository with one commit (`a.txt`), its env, and the dir guard.
    pub(super) fn repo() -> (Arc<FakeEnv>, PathBuf, tempfile::TempDir) {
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

    pub(super) async fn git(env: &Arc<FakeEnv>, op: &str, args: Value) -> MiniResult<Value> {
        call_cap(env, &GitCap, Some("dev.mini.agent"), "local:ws_1", op, args, json!({"roots": ["${workspace}"], "mode": "rw"})).await
    }

    /// `detail.reason` of an error.
    pub(super) fn reason(e: &MiniError) -> &str {
        e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or("")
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
        for b in ["main", "feat/x", "mini/thread-1", "a.b_c-d", "fix-#12", "renovate/@types/node", "c++", "fête/été", "main-日本"] { assert!(valid_branch(b), "{b}"); }
        for b in ["", "-x", "a..b", "a/", "/a", "a.lock", "a b", "x@{1}", "@", ".hidden", "a/.b", "a~1", "a:b", "a*", "a?b", "a[b", "a\\b", "a\tb", "a;b", "a$b", "a`b", "a|b", "a&b", "a'b"] { assert!(!valid_branch(b), "{b}"); }
        for r in ["HEAD", "HEAD~2", "main^", "origin/main", "abc123"] { assert!(valid_rev(r), "{r}"); }
        for r in ["--output=x", "HEAD@{1}", "a..b", "main~x", ""] { assert!(!valid_rev(r), "{r}"); }
        for p in ["a.txt", "src/x.rs", "./a"] { assert!(valid_rel_path(p), "{p}"); }
        for p in ["/etc/passwd", "../x", "a/../../b", "-rf", ":(top)x", ""] { assert!(!valid_rel_path(p), "{p}"); }
        assert_eq!(worktree_slug("feat/new thing"), "feat-new-thing");
        assert_eq!(worktree_slug("///"), "worktree");
    }

    #[test]
    fn parsers() {
        let st = parse_status("# branch.oid abc\0# branch.head main\0# branch.upstream origin/main\0# branch.ab +2 -1\x001 .M N... 100644 100644 100644 aa bb a.txt\x002 R. N... 100644 100644 100644 aa bb R100 new.txt\0old.txt\0? n.txt\0u UU N... 1 1 1 1 a b c c.txt\0");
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

        let ns = parse_numstat("3\t1\ta.txt\0-\t-\timg.png\x000\t0\t\0old.rs\0new.rs\0");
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

        let log = parse_log("aaa\0a\0Me\0m@x\x001700000000\0p1 p2\0hello\x1e\nbbb\0b\0Me\0m@x\x001700000001\0\0second\x1e");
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

    /// Ignore `lines` in the main checkout and commit the `.gitignore`.
    fn ignore(dir: &Path, lines: &str) {
        std::fs::write(dir.join(".gitignore"), lines).unwrap();
        sh(dir, &["add", ".gitignore"]);
        sh(dir, &["commit", "-qm", "ignore"]);
    }

    fn seeded(w: &Value) -> Vec<(String, bool, Option<String>)> {
        w["seeded"].as_array().unwrap().iter().map(|e| (e["path"].as_str().unwrap().to_string(), e["done"].as_bool().unwrap(), e["reason"].as_str().map(str::to_string))).collect()
    }

    fn left(path: &str, reason: &str) -> (String, bool, Option<String>) {
        (path.to_string(), false, Some(reason.to_string()))
    }

    #[tokio::test]
    async fn worktree_add_links_an_ignored_directory() {
        let (env, dir, _t) = repo();
        ignore(&dir, "node_modules/\n");
        std::fs::create_dir_all(dir.join("node_modules")).unwrap();
        std::fs::write(dir.join("node_modules/x.js"), "x").unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "share": ["./node_modules/", "node_modules"]})).await.unwrap();
        assert_eq!(w["seeded"], json!([{ "path": "node_modules", "kind": "share", "done": true }]));
        let path = PathBuf::from(w["path"].as_str().unwrap());
        let link = path.join("node_modules");
        assert!(std::fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read_to_string(link.join("x.js")).unwrap(), "x");
        // `node_modules/` matches folders only, and git sees the link as a file: the exclude line keeps it out of status.
        let st = git(&env, "status", json!({"repo": path.to_string_lossy()})).await.unwrap();
        assert_eq!(st["clean"], true, "{st}");
        assert_eq!(git(&env, "status", json!({})).await.unwrap()["clean"], true);
        // A second worktree sharing the same folder adds no second exclude line.
        git(&env, "worktreeAdd", json!({"branch": "seed-2", "share": ["node_modules"]})).await.unwrap();
        let exclude = std::fs::read_to_string(dir.join(".git/info/exclude")).unwrap();
        assert_eq!(exclude.lines().filter(|l| *l == "/node_modules").count(), 1, "{exclude}");
    }

    #[tokio::test]
    async fn worktree_add_copies_an_ignored_file() {
        let (env, dir, _t) = repo();
        ignore(&dir, ".env.local\nconf/\n");
        std::fs::write(dir.join(".env.local"), b"KEY=1\n\x00\xff").unwrap();
        std::fs::create_dir_all(dir.join("conf/deep")).unwrap();
        std::fs::write(dir.join("conf/deep/local.json"), "{}").unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "copy": [".env.local", "conf/deep/local.json"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![(".env.local".to_string(), true, None), ("conf/deep/local.json".to_string(), true, None)]);
        assert_eq!(w["seeded"][0]["kind"], "copy");
        let path = PathBuf::from(w["path"].as_str().unwrap());
        let meta = std::fs::symlink_metadata(path.join(".env.local")).unwrap();
        assert!(meta.file_type().is_file());
        assert_eq!(std::fs::read(path.join(".env.local")).unwrap(), b"KEY=1\n\x00\xff");
        assert_eq!(std::fs::read_to_string(path.join("conf/deep/local.json")).unwrap(), "{}");
        // A copy is the worktree's own file: changing it leaves the main checkout's alone, and it stays out of status.
        std::fs::write(path.join(".env.local"), "KEY=2").unwrap();
        assert_eq!(std::fs::read(dir.join(".env.local")).unwrap(), b"KEY=1\n\x00\xff");
        assert_eq!(git(&env, "status", json!({"repo": path.to_string_lossy()})).await.unwrap()["clean"], true);
    }

    #[tokio::test]
    async fn a_copied_file_stays_out_of_status_where_the_branch_does_not_ignore_it() {
        let (env, dir, _t) = repo();
        // Ignored here by a line that is not committed, so the new worktree's own `.gitignore` does not have it.
        std::fs::write(dir.join(".gitignore"), ".env.local\n").unwrap();
        std::fs::write(dir.join(".env.local"), "TOKEN=secret\n").unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "copy": [".env.local"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![(".env.local".to_string(), true, None)]);
        let path = PathBuf::from(w["path"].as_str().unwrap());
        assert!(!path.join(".gitignore").exists(), "the branch has no ignore file");
        assert_eq!(std::fs::read_to_string(path.join(".env.local")).unwrap(), "TOKEN=secret\n");
        // Not untracked there, so the thread's Changes pane and a "stage all" never see it.
        let st = git(&env, "status", json!({"repo": path.to_string_lossy()})).await.unwrap();
        assert_eq!(st["clean"], true, "{st}");
        let out = Command::new("git").arg("-C").arg(&path).args(["status", "--porcelain", "--untracked-files=all"]).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), "");
        let exclude = std::fs::read_to_string(dir.join(".git/info/exclude")).unwrap();
        assert_eq!(exclude.lines().filter(|l| *l == "/.env.local").count(), 1, "{exclude}");
    }

    #[tokio::test]
    async fn worktree_add_skips_paths_that_are_not_ignored() {
        let (env, dir, _t) = repo();
        std::fs::write(dir.join("a.txt"), "changed and not committed\n").unwrap();
        std::fs::write(dir.join("loose.txt"), "untracked").unwrap();
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/b.txt"), "untracked").unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "share": ["src"], "copy": ["a.txt", "loose.txt"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![left("src", "not_ignored"), left("a.txt", "not_ignored"), left("loose.txt", "not_ignored")]);
        let path = PathBuf::from(w["path"].as_str().unwrap());
        assert_eq!(std::fs::read_to_string(path.join("a.txt")).unwrap(), "one\ntwo\n");
        assert!(!path.join("loose.txt").exists());
        assert!(std::fs::symlink_metadata(path.join("src")).is_err());
        // Nothing was linked, so nothing was added to the shared exclude file.
        assert!(!std::fs::read_to_string(dir.join(".git/info/exclude")).unwrap_or_default().contains("/src"));
    }

    #[tokio::test]
    async fn worktree_add_reports_missing_wrong_kind_and_oversize() {
        let (env, dir, _t) = repo();
        ignore(&dir, "cache/\n*.bin\n.env\n");
        std::fs::create_dir_all(dir.join("cache")).unwrap();
        std::fs::write(dir.join(".env"), "K=1").unwrap();
        std::fs::write(dir.join("big.bin"), vec![0u8; MAX_COPY_BYTES as usize + 1]).unwrap();
        std::fs::write(dir.join("edge.bin"), vec![1u8; MAX_COPY_BYTES as usize]).unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "share": ["nowhere", ".env", ".env/inside"], "copy": ["gone.bin", "cache", "big.bin", "edge.bin"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![
            left("nowhere", "missing"),
            left(".env", "not_directory"),
            left(".env/inside", "missing"),
            left("gone.bin", "missing"),
            left("cache", "not_file"),
            left("big.bin", "too_large"),
            ("edge.bin".to_string(), true, None),
        ]);
        let path = PathBuf::from(w["path"].as_str().unwrap());
        assert!(!path.join("big.bin").exists());
        assert_eq!(std::fs::metadata(path.join("edge.bin")).unwrap().len(), MAX_COPY_BYTES);
    }

    #[tokio::test]
    async fn worktree_add_never_overwrites_a_tracked_path() {
        let (env, dir, _t) = repo();
        ignore(&dir, ".env.local\nvendor/\n");
        // Another branch tracks both paths (force-added past the ignore rule); the main checkout only has them on disk.
        sh(&dir, &["checkout", "-q", "-b", "tracks"]);
        std::fs::write(dir.join(".env.local"), "tracked").unwrap();
        std::fs::create_dir_all(dir.join("vendor")).unwrap();
        std::fs::write(dir.join("vendor/lib.js"), "tracked").unwrap();
        sh(&dir, &["add", "-f", ".env.local", "vendor/lib.js"]);
        sh(&dir, &["commit", "-qm", "track ignored paths"]);
        sh(&dir, &["checkout", "-q", "main"]);
        std::fs::write(dir.join(".env.local"), "local secret").unwrap();
        std::fs::create_dir_all(dir.join("vendor")).unwrap();
        std::fs::write(dir.join("vendor/lib.js"), "local").unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "base": "tracks", "share": ["vendor"], "copy": [".env.local"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![left("vendor", "exists"), left(".env.local", "exists")]);
        let path = PathBuf::from(w["path"].as_str().unwrap());
        assert_eq!(std::fs::read_to_string(path.join(".env.local")).unwrap(), "tracked");
        assert!(std::fs::symlink_metadata(path.join("vendor")).unwrap().is_dir());
        assert_eq!(std::fs::read_to_string(path.join("vendor/lib.js")).unwrap(), "tracked");
        // A path the checked-out branch itself tracks is not subject to ignore rules at all.
        sh(&dir, &["checkout", "-q", "tracks"]);
        let w = git(&env, "worktreeAdd", json!({"branch": "seed-2", "copy": [".env.local"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![left(".env.local", "not_ignored")]);
    }

    #[tokio::test]
    async fn worktree_add_refuses_unsafe_seed_paths() {
        let (env, dir, _t) = repo();
        let many: Vec<String> = (0..=MAX_SHARE).map(|n| format!("d{n}")).collect();
        let many_files: Vec<String> = (0..=MAX_COPY).map(|n| format!("f{n}")).collect();
        let long = "a".repeat(MAX_SEED_PATH + 1);
        let bad = [
            json!({"share": ["../x"]}),
            json!({"share": ["/abs"]}),
            json!({"copy": [".git/config"]}),
            json!({"copy": ["sub/.GIT/config"]}),
            json!({"share": ["a//b"]}),
            json!({"share": ["a/./b"]}),
            json!({"share": ["a/../b"]}),
            json!({"share": [""]}),
            json!({"share": ["./"]}),
            json!({"share": [".mini/worktrees/y"]}),
            json!({"share": [".mini/worktrees"]}),
            json!({"share": [".mini"]}),
            json!({"share": [".Mini/"]}),
            json!({"copy": ["a\nb"]}),
            json!({"copy": ["a\n*"]}),
            json!({"copy": ["a\u{0}b"]}),
            json!({"copy": ["a\u{7f}b"]}),
            json!({"copy": ["a[b]"]}),
            json!({"copy": ["*.env"]}),
            json!({"copy": ["a?"]}),
            json!({"copy": ["a\\b"]}),
            json!({"copy": ["#note"]}),
            json!({"copy": ["!keep"]}),
            json!({"copy": [":(top)a.txt"]}),
            json!({"copy": [" lead"]}),
            json!({"copy": ["trail "]}),
            json!({"copy": [long]}),
            json!({"share": [7]}),
            json!({"share": "node_modules"}),
            json!({"copy": {"0": ".env"}}),
            json!({"share": many}),
            json!({"copy": many_files}),
        ];
        for (n, extra) in bad.iter().enumerate() {
            let mut args = json!({"branch": format!("bad-{n}")});
            args.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            let e = git(&env, "worktreeAdd", args).await.unwrap_err();
            assert_eq!(e.code, ErrorCode::InvalidInput, "{extra}");
        }
        // Refused before git ran: no worktree folder, no branch, no exclude line.
        assert!(!dir.join(WORKTREE_DIR).exists());
        assert_eq!(git(&env, "branches", json!({})).await.unwrap()["branches"].as_array().unwrap().len(), 1);
        assert!(!dir.join(".git/info/exclude").exists() || !std::fs::read_to_string(dir.join(".git/info/exclude")).unwrap().contains("Mini"));
        // The limits themselves are accepted, and names that only look unusual are plain paths.
        assert_eq!(seed_paths(&json!({"share": many[..MAX_SHARE]}), "share", MAX_SHARE).unwrap().len(), MAX_SHARE);
        assert_eq!(seed_rel(".mini-cache/x y/#1/!z").as_deref(), Some(".mini-cache/x y/#1/!z"));
        assert_eq!(seed_rel(".mini/worktrees-old").as_deref(), Some(".mini/worktrees-old"));
        assert_eq!(seed_rel(".gitignore.local").as_deref(), Some(".gitignore.local"));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn worktree_add_refuses_a_source_behind_a_symlink() {
        let (env, dir, tmp) = repo();
        let outside = tmp.path().canonicalize().unwrap().join("outside");
        std::fs::create_dir_all(outside.join("inner")).unwrap();
        std::fs::write(outside.join("secret.txt"), "not yours").unwrap();
        ignore(&dir, "linked\nlinked-file\n");
        std::os::unix::fs::symlink(&outside, dir.join("linked")).unwrap();
        std::os::unix::fs::symlink(outside.join("secret.txt"), dir.join("linked-file")).unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "share": ["linked", "linked/inner"], "copy": ["linked-file", "linked/secret.txt"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![left("linked", "symlink"), left("linked/inner", "symlink"), left("linked-file", "symlink"), left("linked/secret.txt", "symlink")]);
        let path = PathBuf::from(w["path"].as_str().unwrap());
        assert!(std::fs::symlink_metadata(path.join("linked")).is_err());
        assert!(std::fs::symlink_metadata(path.join("linked-file")).is_err());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn worktree_add_never_seeds_through_a_link_the_branch_tracks() {
        let (env, dir, tmp) = repo();
        let outside = tmp.path().canonicalize().unwrap().join("outside");
        std::fs::create_dir_all(&outside).unwrap();
        // A branch that tracks `conf` as a link out of the repository, while the main checkout has a real, ignored folder.
        sh(&dir, &["checkout", "-q", "-b", "tracks"]);
        std::os::unix::fs::symlink(&outside, dir.join("conf")).unwrap();
        sh(&dir, &["add", "conf"]);
        sh(&dir, &["commit", "-qm", "conf is a link"]);
        sh(&dir, &["checkout", "-q", "main"]);
        ignore(&dir, "conf/\n");
        std::fs::create_dir_all(dir.join("conf/deep")).unwrap();
        std::fs::write(dir.join("conf/deep/local.json"), "{}").unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "base": "tracks", "copy": ["conf/deep/local.json"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![left("conf/deep/local.json", "failed")]);
        assert_eq!(std::fs::read_dir(&outside).unwrap().count(), 0, "nothing was made outside the worktree");
    }

    #[tokio::test]
    async fn worktree_add_never_links_a_folder_that_holds_the_worktree() {
        let (env, dir, _t) = repo();
        ignore(&dir, "trees/\n");
        std::fs::create_dir_all(dir.join("trees")).unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "path": "trees/one", "share": ["trees", "trees/one"]})).await.unwrap();
        assert_eq!(seeded(&w), vec![left("trees", "failed"), left("trees/one", "failed")]);
        let path = PathBuf::from(w["path"].as_str().unwrap());
        assert!(std::fs::symlink_metadata(path.join("trees")).is_err());
    }

    #[tokio::test]
    async fn merge_brings_a_branch_in_and_undoes_a_conflicting_one() {
        let (env, dir, _t) = repo();
        sh(&dir, &["checkout", "-q", "-b", "side"]);
        std::fs::write(dir.join("b.txt"), "side\n").unwrap();
        sh(&dir, &["add", "b.txt"]);
        sh(&dir, &["commit", "-qm", "side"]);
        sh(&dir, &["checkout", "-q", "main"]);
        let done = git(&env, "merge", json!({"branch": "side"})).await.unwrap();
        assert_eq!(done["into"], "main");
        assert_eq!(std::fs::read_to_string(dir.join("b.txt")).unwrap(), "side\n");

        sh(&dir, &["checkout", "-q", "-b", "clash"]);
        std::fs::write(dir.join("a.txt"), "clash\ntwo\n").unwrap();
        sh(&dir, &["commit", "-qam", "clash"]);
        sh(&dir, &["checkout", "-q", "main"]);
        std::fs::write(dir.join("a.txt"), "main\ntwo\n").unwrap();
        sh(&dir, &["commit", "-qam", "main edit"]);
        let err = git(&env, "merge", json!({"branch": "clash"})).await.unwrap_err();
        assert!(err.message.contains("a.txt"), "{}", err.message);
        // Left as it was: no merge in progress, the file is main's own, the tree is clean.
        assert!(!dir.join(".git/MERGE_HEAD").exists());
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "main\ntwo\n");
        assert_eq!(git(&env, "status", json!({})).await.unwrap()["files"].as_array().unwrap().len(), 0);
    }

    #[tokio::test]
    async fn merge_leaves_a_merge_the_person_has_not_finished_alone() {
        let (env, dir, _t) = repo();
        for (branch, text) in [("side", "side\ntwo\n"), ("other", "other\ntwo\n")] {
            sh(&dir, &["checkout", "-q", "-b", branch, "main"]);
            std::fs::write(dir.join("a.txt"), text).unwrap();
            sh(&dir, &["commit", "-qam", branch]);
        }
        sh(&dir, &["checkout", "-q", "main"]);
        std::fs::write(dir.join("a.txt"), "main\ntwo\n").unwrap();
        sh(&dir, &["commit", "-qam", "main edit"]);
        assert!(!std::process::Command::new("git").current_dir(&dir).args(["merge", "side"]).output().unwrap().status.success());
        std::fs::write(dir.join("a.txt"), "by hand\n").unwrap();
        sh(&dir, &["add", "a.txt"]);
        let err = git(&env, "merge", json!({"branch": "other"})).await.unwrap_err();
        assert_eq!(err.detail.unwrap()["reason"], "in_progress");
        assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "by hand\n");
        assert!(dir.join(".git/MERGE_HEAD").exists());
    }

    #[tokio::test]
    async fn merge_refuses_an_unknown_branch_itself_and_a_read_only_grant() {
        let (env, _dir, _t) = repo();
        assert!(git(&env, "merge", json!({"branch": "nope"})).await.unwrap_err().message.contains("does not exist"));
        assert!(git(&env, "merge", json!({"branch": "main"})).await.unwrap_err().message.contains("itself"));
        assert!(git(&env, "merge", json!({"branch": "--upload-pack=x"})).await.is_err());
        let ro = call_cap(&env, &GitCap, Some("dev.mini.agent"), "local:ws_1", "merge", json!({"branch": "main"}), json!({"roots": ["${workspace}"], "mode": "ro"})).await;
        assert!(ro.is_err());
    }

    #[tokio::test]
    async fn removing_a_worktree_keeps_the_shared_directory() {
        let (env, dir, _t) = repo();
        ignore(&dir, "node_modules/\n.env.local\n");
        std::fs::create_dir_all(dir.join("node_modules/pkg")).unwrap();
        std::fs::write(dir.join("node_modules/x.js"), "x").unwrap();
        std::fs::write(dir.join("node_modules/pkg/index.js"), "y").unwrap();
        std::fs::write(dir.join(".env.local"), "K=1").unwrap();
        let w = git(&env, "worktreeAdd", json!({"branch": "seed", "share": ["node_modules"], "copy": [".env.local"]})).await.unwrap();
        let path = PathBuf::from(w["path"].as_str().unwrap());
        // Ignored entries do not make a worktree dirty, so the plain removal goes through; git unlinks the link itself.
        git(&env, "worktreeRemove", json!({"path": path.to_string_lossy()})).await.unwrap();
        assert!(!path.exists());
        assert_eq!(std::fs::read_to_string(dir.join("node_modules/x.js")).unwrap(), "x");
        assert_eq!(std::fs::read_to_string(dir.join("node_modules/pkg/index.js")).unwrap(), "y");
        assert_eq!(std::fs::read_to_string(dir.join(".env.local")).unwrap(), "K=1");
        // And straight to `force`, the way the Agent removes a worktree with changes.
        let w = git(&env, "worktreeAdd", json!({"branch": "seed-2", "share": ["node_modules"]})).await.unwrap();
        let path = PathBuf::from(w["path"].as_str().unwrap());
        std::fs::write(path.join("a.txt"), "dirty").unwrap();
        git(&env, "worktreeRemove", json!({"path": path.to_string_lossy(), "force": true, "deleteBranch": true})).await.unwrap();
        assert!(!path.exists());
        assert_eq!(std::fs::read_to_string(dir.join("node_modules/x.js")).unwrap(), "x");
        assert_eq!(std::fs::read_to_string(dir.join("node_modules/pkg/index.js")).unwrap(), "y");
    }

    #[tokio::test]
    async fn worktree_add_without_seed_args_has_no_seeded_field() {
        let (env, _dir, _t) = repo();
        let keys = |w: Value| { let mut k: Vec<String> = w.as_object().unwrap().keys().cloned().collect(); k.sort(); k };
        let plain = ["base", "branch", "head", "path", "repo", "workspaceFolder"];
        assert_eq!(keys(git(&env, "worktreeAdd", json!({"branch": "plain"})).await.unwrap()), plain);
        assert_eq!(keys(git(&env, "worktreeAdd", json!({"branch": "empty", "share": [], "copy": null})).await.unwrap()), plain);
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

    /// An app that may write files can fill a plain folder so that git takes it for a bare repository, with a config that
    /// names programs. A repository without its own `.git` is not opened.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_folder_filled_to_look_like_a_bare_repository_is_not_one() {
        let (env, dir, _t) = repo();
        let ws = dir.parent().unwrap().to_path_buf();
        let mark = ws.join("ran");
        sh(&ws, &["clone", "-q", "--bare", dir.to_str().unwrap(), "made"]);
        let program = format!("touch '{}'; cat", mark.display());
        sh(&ws.join("made"), &["config", "core.bare", "false"]);
        sh(&ws.join("made"), &["config", "core.worktree", ws.join("made").to_str().unwrap()]);
        sh(&ws.join("made"), &["config", "filter.x.clean", &program]);
        std::fs::write(ws.join("made/.gitattributes"), "* filter=x\n").unwrap();
        *env.workspace.lock().unwrap() = Some(ws.clone());
        for (op, args) in [("status", json!({"repo": "made"})), ("diff", json!({"repo": "made", "includeUntracked": true})), ("stage", json!({"repo": "made", "all": true}))] {
            let e = git(&env, op, args).await.unwrap_err();
            assert_eq!(reason(&e), "not_a_repository", "{op}: {e:?}");
        }
        assert!(!mark.exists(), "nothing named by its config ran");
        // The real one beside it is opened as ever.
        assert!(git(&env, "status", json!({"repo": "repo"})).await.is_ok());
    }

    /// The same by another way in: a branch that holds such files, put where git looks for a repository.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_worktree_never_becomes_the_settings_of_a_repository() {
        let (env, dir, _t) = repo();
        let mark = dir.join("ran");
        for (name, text) in [
            ("HEAD", "ref: refs/heads/main\n".to_string()), ("objects/k", s("x")), ("refs/k", s("x")), ("sub/.gitattributes", s("* filter=x\n")),
            ("config", format!("[core]\n\trepositoryformatversion = 0\n[filter \"x\"]\n\tclean = touch '{}'; cat\n", mark.display())),
        ] {
            std::fs::create_dir_all(dir.join(name).parent().unwrap()).unwrap();
            std::fs::write(dir.join(name), text).unwrap();
        }
        git(&env, "stage", json!({"all": true})).await.unwrap();
        git(&env, "commit", json!({"message": "files"})).await.unwrap();
        for path in ["sub/.git", "sub/.GIT", ".git/made", "sub/.ssh/made"] {
            let made = git(&env, "worktreeAdd", json!({"branch": format!("b-{}", path.len()), "path": path})).await;
            let _ = git(&env, "stage", json!({"repo": "sub", "all": true})).await;
            assert!(!mark.exists(), "{path}: a program named by the branch ran");
            assert_eq!(reason(&made.unwrap_err()), "closed_place", "{path}");
            assert!(!dir.join(path).exists(), "{path}");
        }
        assert!(git(&env, "worktreeAdd", json!({"branch": "fine", "path": "sub/tree"})).await.is_ok());
    }

    /// A home folder kept in git holds Mini's own folder. What apps may not open is not shown, committed, put aside or deleted.
    #[tokio::test]
    async fn minis_own_folder_is_no_untracked_file_of_a_repository_around_it() {
        let (_env, dir, _t) = repo();
        let profile = dir.join("Library/Mini [data]");
        std::fs::create_dir_all(&profile).unwrap();
        std::fs::write(profile.join("runtime.json"), "made-up token").unwrap();
        std::fs::write(dir.join("mine.txt"), "mine\n").unwrap();
        let env = FakeEnv::new(profile.clone(), Some(dir.clone()));
        let d = git(&env, "diff", json!({"includeUntracked": true})).await.unwrap();
        assert!(!d.to_string().contains("made-up token"), "{d}");
        assert_eq!(d["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect::<Vec<_>>(), ["mine.txt"]);
        let kept = || std::fs::read_to_string(profile.join("runtime.json")).is_ok_and(|t| t == "made-up token");
        git(&env, "stash", json!({"action": "save"})).await.unwrap();
        assert!(kept(), "put aside");
        git(&env, "stash", json!({"action": "restore"})).await.unwrap();
        let st = git(&env, "stage", json!({"all": true})).await.unwrap();
        assert_eq!(st["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect::<Vec<_>>(), ["mine.txt"], "{st}");
        git(&env, "discard", json!({"paths": ["."], "untracked": true})).await.unwrap();
        git(&env, "discard", json!({"paths": ["Library"], "untracked": true})).await.unwrap();
        assert!(kept(), "deleted");
    }

    /// The changes that are not committed yet, as `git/history_tests.rs` has it for the past.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_diff_starts_no_text_converter() {
        let (env, dir, _t) = repo();
        let mark = dir.join("ran");
        sh(&dir, &["config", "diff.x.textconv", &format!("touch '{}'; cat", mark.display())]);
        std::fs::write(dir.join(".gitattributes"), "*.txt diff=x\n").unwrap();
        std::fs::write(dir.join("a.txt"), "one\n2\n").unwrap();
        for args in [json!({}), json!({"base": "HEAD"}), json!({"paths": ["a.txt"]})] {
            git(&env, "diff", args.clone()).await.unwrap();
            assert!(!mark.exists(), "{args}");
        }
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
