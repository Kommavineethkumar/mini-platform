//! The one place the portal runs `git`.
//!
//! Every call goes through [`command`], which fixes the program's environment and leading arguments: no prompts, no
//! hooks, no credential helpers, no user or system configuration, and a time limit. Only [`read_blobs`] writes to the
//! standard input, and only object ids it has checked. Credentials reach `git` only through the environment of one call,
//! never through an argument, a URL, a log line or an error message. Revisions are checked to be object ids, and paths
//! are passed after `--` (and as literal paths), so nothing the repository contains can be read as an option.

use super::{GIT_TIMEOUT_SECS, HEAD_REF};
use base64::Engine;
use std::collections::HashMap;
use std::ffi::OsString;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdout, Command};

/// Where a clone is fetched from.
#[derive(Clone)]
pub enum Remote {
    Https {
        url: String,
        username: String,
        token: Option<String>,
    },
    Ssh {
        url: String,
        key: Option<PathBuf>,
        known_hosts: PathBuf,
    },
    /// A repository on this machine; for tests and local setups.
    Local { path: PathBuf },
}

/// A manual `Debug` so a token can never reach a log through `{:?}`.
impl std::fmt::Debug for Remote {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Remote::Https {
                url,
                username,
                token,
            } => f
                .debug_struct("Https")
                .field("url", url)
                .field("username", username)
                .field("token", &token.as_ref().map(|_| "<redacted>"))
                .finish(),
            Remote::Ssh {
                url, known_hosts, ..
            } => f
                .debug_struct("Ssh")
                .field("url", url)
                .field("known_hosts", known_hosts)
                .finish_non_exhaustive(),
            Remote::Local { path } => f.debug_struct("Local").field("path", path).finish(),
        }
    }
}

/// One file in a commit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TreeItem {
    pub path: String,
    pub oid: String,
    pub size: u64,
}

/// One file that differs between two commits.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    pub path: String,
    pub deleted: bool,
}

/// The commit that last touched a path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LastChange {
    pub commit: String,
    pub author: String,
    pub at_ms: i64,
}

/// A failed `git` run. `message` is safe to show (at most 300 characters, no credentials); `unreachable` says the remote
/// could not be reached at all, as opposed to answering with an error.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GitError {
    pub message: String,
    pub unreachable: bool,
}

impl std::fmt::Display for GitError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for GitError {}

impl GitError {
    /// The same error with the file it happened on named first, still at most 300 characters. A path longer than
    /// `PATH_CHARS` keeps its end, where the file's name is; control characters in it are not shown.
    pub fn for_path(self, path: &str) -> Self {
        let shown: String = path
            .chars()
            .map(|c| if c.is_control() { '\u{FFFD}' } else { c })
            .collect();
        let count = shown.chars().count();
        let shown = if count > PATH_CHARS {
            let tail: String = shown.chars().skip(count - (PATH_CHARS - 1)).collect();
            format!("\u{2026}{tail}")
        } else {
            shown
        };
        error(&format!("{shown}: {}", self.message), self.unreachable)
    }
}

const MESSAGE_CHARS: usize = 300;

/// The most of a path that an error message shows.
const PATH_CHARS: usize = 120;

const UNREACHABLE_MARKERS: [&str; 6] = [
    "Could not resolve host",
    "Connection refused",
    "Connection timed out",
    "unable to access",
    "does not appear to be a git repository",
    "Could not read from remote repository",
];

/// Lines git adds after the line that says what failed: a start to ignore, and one whole line to ignore.
const HINT_LINES: (&[&str], &str) = (
    &[
        "Please make sure you have the correct access rights",
        "hint:",
    ],
    "and the repository exists.",
);

fn is_hint(line: &str) -> bool {
    HINT_LINES.0.iter().any(|start| line.starts_with(start)) || line == HINT_LINES.1
}

fn error(message: &str, unreachable: bool) -> GitError {
    GitError {
        message: message.chars().take(MESSAGE_CHARS).collect(),
        unreachable,
    }
}

/// The last non-empty stderr line that is not git's closing hint (see `HINT_LINES`), without any
/// `Authorization:` value, cut to 300 characters; `git failed` when no such line exists.
fn safe_message(stderr: &str) -> String {
    let line = stderr
        .lines()
        .rev()
        .map(str::trim)
        .find(|l| !l.is_empty() && !is_hint(l))
        .unwrap_or("git failed");
    let line = match line.to_ascii_lowercase().find("authorization:") {
        Some(at) => &line[..at + "authorization:".len()],
        None => line,
    };
    line.chars().take(MESSAGE_CHARS).collect()
}

fn os(args: &[&str]) -> Vec<OsString> {
    args.iter().map(OsString::from).collect()
}

fn null_device() -> &'static str {
    if cfg!(windows) {
        "NUL"
    } else {
        "/dev/null"
    }
}

/// The arguments before `--git-dir` on every call: no hooks, no credential helper, no protocol until a call allows one.
fn leading_args() -> Vec<String> {
    vec![
        "-c".into(),
        format!("core.hooksPath={}", null_device()),
        "-c".into(),
        "credential.helper=".into(),
        "-c".into(),
        "protocol.allow=never".into(),
    ]
}

/// `text` as one word for POSIX `sh`: in single quotes, each `'` written as `'\''`.
fn sh_quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

/// `git` with the fixed environment and leading arguments, `--git-dir` when there is a clone, then `args`. Standard
/// input is empty unless the caller pipes it; the program is killed when dropped.
fn command(clone: Option<&Path>, args: &[OsString], env: &[(String, String)]) -> Command {
    let home = clone
        .and_then(Path::parent)
        .map(Path::to_path_buf)
        .unwrap_or_else(std::env::temp_dir);
    let mut command = Command::new("git");
    command.kill_on_drop(true).stdin(Stdio::null()).env_clear();
    if let Some(path) = std::env::var_os("PATH") {
        command.env("PATH", path);
    }
    command
        .env("HOME", home)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", null_device())
        .env("GIT_ASKPASS", "")
        .env("LC_ALL", "C");
    for (key, value) in env {
        command.env(key, value);
    }
    command.args(leading_args());
    if let Some(clone) = clone {
        command.arg("--git-dir").arg(clone);
    }
    command.args(args);
    command
}

fn start_error(e: &std::io::Error) -> GitError {
    if e.kind() == std::io::ErrorKind::NotFound {
        error("git is not installed", false)
    } else {
        error("git could not be started", false)
    }
}

/// The error of a `git` that exited with a failure, from what it wrote to standard error.
fn failure(stderr: &[u8]) -> GitError {
    let stderr = String::from_utf8_lossy(stderr);
    let unreachable = UNREACHABLE_MARKERS
        .iter()
        .any(|marker| stderr.contains(marker));
    GitError {
        message: safe_message(&stderr),
        unreachable,
    }
}

fn unreadable() -> GitError {
    error("the output of git could not be read", false)
}

/// Runs `git` once and returns its standard output.
async fn run(
    clone: Option<&Path>,
    args: &[OsString],
    env: &[(String, String)],
) -> Result<Vec<u8>, GitError> {
    let mut command = command(clone, args, env);
    let output =
        match tokio::time::timeout(Duration::from_secs(GIT_TIMEOUT_SECS), command.output()).await {
            Err(_) => return Err(error("git took too long", true)),
            Ok(Err(e)) => return Err(start_error(&e)),
            Ok(Ok(output)) => output,
        };
    if output.status.success() {
        return Ok(output.stdout);
    }
    Err(failure(&output.stderr))
}

/// Runs `git` once in `clone`, writing `input` to its standard input while `read` takes its standard output as it
/// comes, within the same time limit as [`run`]. `read` gives back its value and whether it stopped early: `git` is then
/// ended and the value stands. Otherwise a failure of `git` itself comes before anything `read` says.
async fn stream<T, F, Fut>(
    clone: &Path,
    args: &[OsString],
    input: Vec<u8>,
    read: F,
) -> Result<T, GitError>
where
    F: FnOnce(BufReader<ChildStdout>) -> Fut,
    Fut: Future<Output = Result<(T, bool), GitError>>,
{
    let mut command = command(Some(clone), args, &[]);
    if !input.is_empty() {
        command.stdin(Stdio::piped());
    }
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let work = async {
        let mut child = command.spawn().map_err(|e| start_error(&e))?;
        let (Some(stdout), Some(mut stderr)) = (child.stdout.take(), child.stderr.take()) else {
            return Err(error("git could not be started", false));
        };
        let stdin = child.stdin.take();
        // Drained apart from the rest, so a `git` that writes much there never stalls.
        let stderr = tokio::spawn(async move {
            let mut text = Vec::new();
            let _ = stderr.read_to_end(&mut text).await;
            text
        });
        // Written while the output is read; a `git` that stops reading early makes the write fail, which its exit
        // status then explains.
        let write = async move {
            if let Some(mut stdin) = stdin {
                let _ = stdin.write_all(&input).await;
            }
        };
        let (read, ()) = tokio::join!(read(BufReader::new(stdout)), write);
        if let Ok((value, true)) = read {
            let _ = child.kill().await;
            return Ok(value);
        }
        let status = child
            .wait()
            .await
            .map_err(|_| error("git could not be started", false))?;
        let stderr = stderr.await.unwrap_or_default();
        if !status.success() {
            return Err(failure(&stderr));
        }
        read.map(|(value, _)| value)
    };
    match tokio::time::timeout(Duration::from_secs(GIT_TIMEOUT_SECS), work).await {
        Err(_) => Err(error("git took too long", true)),
        Ok(result) => result,
    }
}

/// A full object id: 40 (SHA-1) or 64 (SHA-256) hex digits. Nothing else is passed to `git` as a revision.
fn is_oid(text: &str) -> bool {
    matches!(text.len(), 40 | 64) && text.bytes().all(|b| b.is_ascii_hexdigit())
}

fn require_oid(text: &str) -> Result<(), GitError> {
    if is_oid(text) {
        Ok(())
    } else {
        Err(error("not a commit id", false))
    }
}

/// The installed `git` version as (major, minor); `None` when `git` is missing or says something unexpected.
pub async fn version() -> Option<(u32, u32)> {
    let out = run(None, &os(&["--version"]), &[]).await.ok()?;
    let text = String::from_utf8_lossy(&out).into_owned();
    let mut numbers = text.split_whitespace().nth(2)?.split('.');
    let major = numbers.next()?.parse().ok()?;
    let minor = numbers.next()?.parse().ok()?;
    Some((major, minor))
}

/// The arguments and environment of the fetch for `remote`. The token travels in the environment only.
fn build_fetch(remote: &Remote, branch: &str) -> (Vec<OsString>, Vec<(String, String)>) {
    let mut args: Vec<OsString> = Vec::new();
    let mut env: Vec<(String, String)> = Vec::new();
    let url: OsString = match remote {
        Remote::Https {
            url,
            username,
            token,
        } => {
            // Never follow a redirect: the token header would go with it to whatever host the answer names.
            args.extend(os(&[
                "-c",
                "protocol.https.allow=always",
                "-c",
                "http.followRedirects=false",
            ]));
            if let Some(token) = token {
                let basic =
                    base64::engine::general_purpose::STANDARD.encode(format!("{username}:{token}"));
                env.push(("GIT_CONFIG_COUNT".into(), "1".into()));
                env.push(("GIT_CONFIG_KEY_0".into(), "http.extraHeader".into()));
                env.push((
                    "GIT_CONFIG_VALUE_0".into(),
                    format!("Authorization: Basic {basic}"),
                ));
            }
            url.into()
        }
        Remote::Ssh {
            url,
            key,
            known_hosts,
        } => {
            args.extend(os(&["-c", "protocol.ssh.allow=always"]));
            let mut ssh = format!(
                "ssh -F {} -o IdentityAgent=none -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile={}",
                null_device(),
                sh_quote(&known_hosts.to_string_lossy())
            );
            // No ssh config file and no agent, and without a key no identity file at all: ssh must never fall back to
            // the default keys of the user the portal runs as.
            match key {
                Some(key) => ssh.push_str(&format!(" -i {}", sh_quote(&key.to_string_lossy()))),
                None => ssh.push_str(" -o IdentityFile=none"),
            }
            env.push(("GIT_SSH_COMMAND".into(), ssh));
            url.into()
        }
        Remote::Local { path } => {
            args.extend(os(&["-c", "protocol.file.allow=always"]));
            path.clone().into_os_string()
        }
    };
    args.extend(os(&[
        "fetch",
        "--no-tags",
        "--prune",
        "--no-recurse-submodules",
        "--",
    ]));
    args.push(url);
    args.push(format!("+refs/heads/{branch}:{HEAD_REF}").into());
    (args, env)
}

/// Fetches `branch` of `remote` into the bare clone at `clone` (created when missing) and returns the new commit id.
pub async fn fetch(clone: &Path, remote: &Remote, branch: &str) -> Result<String, GitError> {
    if !tokio::fs::try_exists(clone).await.unwrap_or(false) {
        if let Some(parent) = clone.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|_| error("the clone folder could not be created", false))?;
        }
        run(Some(clone), &os(&["init", "--bare", "--quiet"]), &[]).await?;
    }
    let (args, env) = build_fetch(remote, branch);
    run(Some(clone), &args, &env).await?;
    let out = run(
        Some(clone),
        &os(&["rev-parse", "--verify", "--end-of-options", HEAD_REF]),
        &[],
    )
    .await?;
    Ok(String::from_utf8_lossy(&out).trim().to_string())
}

/// Every file in `commit` with its object id and size in bytes. Submodules and other non-files are left out.
pub async fn ls_tree(clone: &Path, commit: &str) -> Result<Vec<TreeItem>, GitError> {
    require_oid(commit)?;
    let out = run(
        Some(clone),
        &os(&["ls-tree", "-r", "-z", "--long", "--", commit]),
        &[],
    )
    .await?;
    let mut items = Vec::new();
    for record in out.split(|b| *b == 0).filter(|r| !r.is_empty()) {
        // `<mode> <type> <oid> <size>\t<path>`
        let Some(tab) = record.iter().position(|b| *b == b'\t') else {
            continue;
        };
        let meta = String::from_utf8_lossy(&record[..tab]);
        let mut fields = meta.split_whitespace();
        let (Some(_mode), Some(kind), Some(oid), Some(size)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        else {
            continue;
        };
        if kind != "blob" {
            continue;
        }
        let Ok(size) = size.parse() else { continue };
        items.push(TreeItem {
            path: String::from_utf8_lossy(&record[tab + 1..]).into_owned(),
            oid: oid.to_string(),
            size,
        });
    }
    Ok(items)
}

/// The files that differ between `old` and `new`; `None` when `old` is not in the clone (the caller then reads everything).
pub async fn changed(clone: &Path, old: &str, new: &str) -> Result<Option<Vec<Change>>, GitError> {
    require_oid(new)?;
    if !is_oid(old) {
        return Ok(None);
    }
    let known = run(
        Some(clone),
        &os(&["cat-file", "-e", &format!("{old}^{{commit}}")]),
        &[],
    )
    .await;
    if known.is_err() {
        return Ok(None);
    }
    let out = run(
        Some(clone),
        &os(&[
            "diff",
            "--name-status",
            "-z",
            "--no-renames",
            old,
            new,
            "--",
        ]),
        &[],
    )
    .await?;
    let mut fields = out.split(|b| *b == 0).filter(|f| !f.is_empty());
    let mut changes = Vec::new();
    while let (Some(status), Some(path)) = (fields.next(), fields.next()) {
        changes.push(Change {
            path: String::from_utf8_lossy(path).into_owned(),
            deleted: status.starts_with(b"D"),
        });
    }
    Ok(Some(changes))
}

/// One blob read by [`read_blobs`]: its content, `None` when it is over its limit, or an error of its own (an object
/// the clone does not hold, or one that is not a file).
pub type Blob = Result<Option<Vec<u8>>, GitError>;

/// The contents of `items`, in order, each with the most bytes it may have, through one `git cat-file --batch`. A blob
/// whose size in the tree is over its limit is not asked for; one that `git` says is larger anyway is skipped unread.
/// So nothing over a limit is ever held in memory, and the results are those of [`read_blob`] for each item.
pub async fn read_blobs(clone: &Path, items: &[(&TreeItem, usize)]) -> Result<Vec<Blob>, GitError> {
    let mut input = Vec::new();
    let mut asked = Vec::new();
    for (n, (item, max)) in items.iter().enumerate() {
        require_oid(&item.oid)?;
        if item.size <= *max as u64 {
            input.extend_from_slice(item.oid.as_bytes());
            input.push(b'\n');
            asked.push(n);
        }
    }
    let mut blobs: Vec<Blob> = items.iter().map(|_| Ok(None)).collect();
    if asked.is_empty() {
        return Ok(blobs);
    }
    let args = os(&["cat-file", "--batch", "--buffer"]);
    let read = stream(clone, &args, input, |mut out| async move {
        let mut read = Vec::with_capacity(asked.len());
        for n in asked {
            read.push((n, next_blob(&mut out, items[n].1).await?));
        }
        Ok((read, false))
    })
    .await?;
    for (n, blob) in read {
        blobs[n] = blob;
    }
    Ok(blobs)
}

/// The longest header line `git cat-file --batch` writes: `<oid> <type> <size>`.
const BATCH_HEADER_BYTES: u64 = 200;

/// The next object of a `git cat-file --batch` output: `<oid> <type> <size>\n<content>\n`, or `<oid> missing\n`.
async fn next_blob<R: AsyncBufRead + Unpin>(out: &mut R, max: usize) -> Result<Blob, GitError> {
    let mut header = Vec::new();
    (&mut *out)
        .take(BATCH_HEADER_BYTES)
        .read_until(b'\n', &mut header)
        .await
        .map_err(|_| unreadable())?;
    let Some(header) = header.strip_suffix(b"\n") else {
        return Err(error("git stopped before the last file", false));
    };
    let header = String::from_utf8_lossy(header);
    let mut fields = header.split(' ');
    let (Some(_oid), Some(kind), Some(size), None) =
        (fields.next(), fields.next(), fields.next(), fields.next())
    else {
        return Ok(Err(error(&header, false)));
    };
    let size: u64 = size.parse().map_err(|_| error("git gave no size", false))?;
    if kind != "blob" || size > max as u64 {
        // The content and its closing newline, passed over without being kept.
        let mut content = (&mut *out).take(size + 1);
        tokio::io::copy(&mut content, &mut tokio::io::sink())
            .await
            .map_err(|_| unreadable())?;
        return Ok(if kind == "blob" {
            Ok(None)
        } else {
            Err(error("not a file", false))
        });
    }
    let mut content = vec![0; size as usize];
    out.read_exact(&mut content)
        .await
        .map_err(|_| unreadable())?;
    let mut end = [0; 1];
    out.read_exact(&mut end).await.map_err(|_| unreadable())?;
    Ok(Ok(Some(content)))
}

/// The content of blob `oid`; `None` when it is larger than `max` bytes. Two `git` programs a blob: the reference
/// [`read_blobs`] is checked against.
#[cfg(test)]
pub async fn read_blob(clone: &Path, oid: &str, max: usize) -> Result<Option<Vec<u8>>, GitError> {
    require_oid(oid)?;
    let size = run(Some(clone), &os(&["cat-file", "-s", oid]), &[]).await?;
    let size: usize = String::from_utf8_lossy(&size)
        .trim()
        .parse()
        .map_err(|_| error("git gave no size", false))?;
    if size > max {
        return Ok(None);
    }
    Ok(Some(
        run(Some(clone), &os(&["cat-file", "blob", oid]), &[]).await?,
    ))
}

/// The newest commit at or before `commit` that touched `path`.
pub async fn last_change(clone: &Path, commit: &str, path: &str) -> Result<LastChange, GitError> {
    require_oid(commit)?;
    let args: Vec<OsString> = vec![
        "--literal-pathspecs".into(),
        "log".into(),
        "-1".into(),
        "--format=%H%x00%an%x00%ct".into(),
        commit.into(),
        "--".into(),
        path.into(),
    ];
    let out = run(Some(clone), &args, &[]).await?;
    let text = String::from_utf8_lossy(&out);
    let mut parts = text.trim_end().split('\0');
    let (Some(commit), Some(author), Some(seconds)) = (parts.next(), parts.next(), parts.next())
    else {
        return Err(error("no commit touched this path", false));
    };
    let seconds: i64 = seconds
        .trim()
        .parse()
        .map_err(|_| error("git gave no time", false))?;
    Ok(LastChange {
        commit: commit.to_string(),
        author: author.to_string(),
        at_ms: seconds * 1000,
    })
}

/// [`last_change`] of every one of `paths` (files of `commit`), from one `git log` over the history of `commit`. The
/// log stops as soon as every path has its answer, so a path changed lately costs little however long the history is.
/// A path the log cannot settle (a history `git` did not show as expected) falls back to [`last_change`].
pub async fn last_changes(
    clone: &Path,
    commit: &str,
    paths: &[&str],
) -> Result<Vec<Result<LastChange, GitError>>, GitError> {
    require_oid(commit)?;
    let mut walk = Walk::new(commit, paths);
    if walk.open > 0 {
        // Each commit, and each merge once for every parent it differs from: `\x01<id> <tree> <parents>\0<author>\0
        // <seconds>\0`, then `\n` and `<status>\0<path>\0` for every file that differs from that parent. Renames are
        // a deletion and an addition, as `last_change` sees them.
        let args = os(&[
            "log",
            "--format=%x01%H %T %P%x00%an%x00%ct",
            "--name-status",
            "-z",
            "--no-renames",
            "--root",
            "--diff-merges=separate",
            commit,
            "--",
        ]);
        walk = stream(clone, &args, Vec::new(), |out| walk.read(out)).await?;
    }
    let mut changes = Vec::with_capacity(paths.len());
    for (n, path) in paths.iter().enumerate() {
        let settled = match &walk.steps[walk.same[n]] {
            Step::Found(id) => walk.commits.get(id).map(Logged::change),
            Step::Gone => Some(Err(error("no commit touched this path", false))),
            Step::At(_) | Step::Unknown => None,
        };
        changes.push(match settled {
            Some(change) => change,
            None => last_change(clone, commit, path).await,
        });
    }
    Ok(changes)
}

/// One commit of the log in [`last_changes`]: what its own record says, and for each parent it differs from (in the
/// order of its parents) the wanted paths that differ.
struct Logged {
    id: String,
    tree: String,
    parents: Vec<String>,
    author: String,
    seconds: String,
    diffs: Vec<Vec<usize>>,
}

impl Logged {
    fn change(&self) -> Result<LastChange, GitError> {
        let seconds: i64 = self
            .seconds
            .trim()
            .parse()
            .map_err(|_| error("git gave no time", false))?;
        Ok(LastChange {
            commit: self.id.clone(),
            author: self.author.clone(),
            at_ms: seconds * 1000,
        })
    }

    fn touches(&self, diff: usize, path: usize) -> bool {
        self.diffs
            .get(diff)
            .is_some_and(|d| d.binary_search(&path).is_ok())
    }
}

/// Where the search for one path's last change stands.
enum Step {
    /// At this commit, waiting for its record (or a parent's).
    At(String),
    Found(String),
    /// No commit touched the path.
    Gone,
    /// The log did not settle it.
    Unknown,
}

/// The search of [`last_changes`]: what `git log -1 <commit> -- <path>` does for each path, over one log of the whole
/// history. From `commit`, a commit with one parent (or none) answers when the path differs from that parent (or is in
/// it at all), and otherwise the search moves to its parent. A merge hands the search to its first parent the path is
/// the same in, and answers when there is none.
struct Walk<'a> {
    wanted: HashMap<&'a [u8], usize>,
    /// For each path, the first equal path: the one whose step it shares.
    same: Vec<usize>,
    steps: Vec<Step>,
    commits: HashMap<String, Logged>,
    /// The paths waiting for each commit's record.
    waiting: HashMap<String, Vec<usize>>,
    /// The paths still `At` a commit.
    open: usize,
}

impl<'a> Walk<'a> {
    fn new(commit: &str, paths: &[&'a str]) -> Self {
        let mut wanted = HashMap::new();
        let same: Vec<usize> = paths
            .iter()
            .enumerate()
            .map(|(n, p)| *wanted.entry(p.as_bytes()).or_insert(n))
            .collect();
        let steps = (0..paths.len())
            .map(|_| Step::At(commit.to_string()))
            .collect();
        let starting: Vec<usize> = same
            .iter()
            .enumerate()
            .filter(|(n, first)| n == *first)
            .map(|(n, _)| n)
            .collect();
        let open = starting.len();
        let waiting = if open > 0 {
            HashMap::from([(commit.to_string(), starting)])
        } else {
            HashMap::new()
        };
        Walk {
            wanted,
            same,
            steps,
            commits: HashMap::new(),
            waiting,
            open,
        }
    }

    /// Reads the log until every path has its answer (`true`: stopped early) or the log ends.
    async fn read<R: AsyncBufRead + Unpin>(mut self, mut out: R) -> Result<(Self, bool), GitError> {
        let mut token = Vec::new();
        let mut current: Option<Logged> = None;
        // How many paths the current diff names, wanted or not: a diff that names none is not in the log.
        let mut named = 0;
        loop {
            if !next_token(&mut out, &mut token).await? {
                break;
            }
            if let Some(head) = token.strip_prefix(b"\x01") {
                let head = String::from_utf8_lossy(head).into_owned();
                let mut ids = head
                    .split(' ')
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                let (Some(id), Some(tree)) = (ids.next(), ids.next()) else {
                    return Err(error("git gave an unexpected log", false));
                };
                let parents: Vec<String> = ids.collect();
                let author = take_token(&mut out, &mut token).await?;
                let seconds = take_token(&mut out, &mut token).await?;
                if let Some(logged) = current.as_mut() {
                    close_diff(logged, named);
                    named = 0;
                    if logged.id == id {
                        // The same merge against its next differing parent.
                        logged.diffs.push(Vec::new());
                        continue;
                    }
                }
                if let Some(done) = current.take() {
                    self.settle(done);
                    if self.open == 0 {
                        return Ok((self, true));
                    }
                }
                current = Some(Logged {
                    id,
                    tree,
                    parents,
                    author,
                    seconds,
                    diffs: vec![Vec::new()],
                });
                continue;
            }
            // `<status>`, then the path; the first status of a diff comes after a newline.
            let status = token.strip_prefix(b"\n").unwrap_or(&token);
            if status.is_empty() || status[0] == 1 {
                return Err(error("git gave an unexpected log", false));
            }
            let (Some(logged), true) = (current.as_mut(), next_token(&mut out, &mut token).await?)
            else {
                return Err(error("git gave an unexpected log", false));
            };
            named += 1;
            if let (Some(&path), Some(diff)) =
                (self.wanted.get(token.as_slice()), logged.diffs.last_mut())
            {
                diff.push(path);
            }
        }
        if let Some(mut done) = current.take() {
            close_diff(&mut done, named);
            self.settle(done);
        }
        Ok((self, false))
    }

    /// Records a commit and moves on every path that was waiting for it.
    fn settle(&mut self, logged: Logged) {
        let id = logged.id.clone();
        self.commits.insert(id.clone(), logged);
        for path in self.waiting.remove(&id).unwrap_or_default() {
            self.advance(path);
        }
    }

    fn advance(&mut self, path: usize) {
        let Step::At(mut at) = std::mem::replace(&mut self.steps[path], Step::Unknown) else {
            return;
        };
        loop {
            let Some(logged) = self.commits.get(&at) else {
                self.waiting.entry(at.clone()).or_default().push(path);
                self.steps[path] = Step::At(at);
                return;
            };
            let next = match logged.parents.as_slice() {
                [] if logged.touches(0, path) => None,
                [] => {
                    self.steps[path] = Step::Gone;
                    self.open -= 1;
                    return;
                }
                [parent] => (!logged.touches(0, path)).then(|| parent.clone()),
                parents => {
                    // A merge shows a diff for each parent whose tree differs from its own, in order.
                    let mut differing = Vec::new();
                    for (n, parent) in parents.iter().enumerate() {
                        let Some(seen) = self.commits.get(parent) else {
                            self.waiting.entry(parent.clone()).or_default().push(path);
                            self.steps[path] = Step::At(at);
                            return;
                        };
                        if seen.tree != logged.tree {
                            differing.push(n);
                        }
                    }
                    if differing.len() != logged.diffs.len() {
                        self.open -= 1;
                        return;
                    }
                    let same = |n: &usize| {
                        differing
                            .iter()
                            .position(|d| d == n)
                            .is_none_or(|diff| !logged.touches(diff, path))
                    };
                    parents
                        .iter()
                        .enumerate()
                        .find(|(n, _)| same(n))
                        .map(|(_, parent)| parent.clone())
                }
            };
            match next {
                Some(parent) => at = parent,
                None => {
                    self.steps[path] = Step::Found(at);
                    self.open -= 1;
                    return;
                }
            }
        }
    }
}

/// Ends the current diff of `logged`: dropped when it named no path (`git` showed none), sorted for lookups otherwise.
fn close_diff(logged: &mut Logged, named: usize) {
    if named == 0 {
        logged.diffs.pop();
    } else if let Some(diff) = logged.diffs.last_mut() {
        diff.sort_unstable();
        diff.dedup();
    }
}

/// Reads the next `\0`-ended token into `token`; false at the end of the output.
async fn next_token<R: AsyncBufRead + Unpin>(
    out: &mut R,
    token: &mut Vec<u8>,
) -> Result<bool, GitError> {
    token.clear();
    let read = out.read_until(0, token).await.map_err(|_| unreadable())?;
    if token.last() == Some(&0) {
        token.pop();
    }
    Ok(read > 0)
}

async fn take_token<R: AsyncBufRead + Unpin>(
    out: &mut R,
    token: &mut Vec<u8>,
) -> Result<String, GitError> {
    if !next_token(out, token).await? {
        return Err(error("git gave an unexpected log", false));
    }
    Ok(String::from_utf8_lossy(token).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::knowledge::MAX_ENTRY_BYTES;
    use std::path::Path;
    use std::process::Command;

    #[test]
    fn an_error_for_a_path_names_the_file_first_and_stays_within_the_limit() {
        let e = error("fatal: bad object", false).for_path("org/notes/a.md");
        assert_eq!(
            e,
            GitError {
                message: "org/notes/a.md: fatal: bad object".into(),
                unreachable: false
            }
        );

        // A long path keeps its end, and a long message is still cut to the limit.
        let long = format!("{}/last.md", "d".repeat(400));
        let e = error(&"m".repeat(MESSAGE_CHARS), true).for_path(&long);
        assert!(e.unreachable);
        assert_eq!(e.message.chars().count(), MESSAGE_CHARS);
        let (shown, _) = e.message.split_once(": ").unwrap();
        assert_eq!(shown.chars().count(), PATH_CHARS);
        assert!(
            shown.starts_with('\u{2026}') && shown.ends_with("/last.md"),
            "{shown}"
        );

        // A control character in a file name never reaches the status line.
        let e = error("x", false).for_path("org/a\nb\u{1b}.md");
        assert_eq!(e.message, "org/a\u{FFFD}b\u{FFFD}.md: x");
    }

    /// Runs the real `git` for a fixture, with no global or system configuration.
    fn git(dir: &Path, args: &[&str]) {
        let out = Command::new("git")
            .current_dir(dir)
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .args(["-c", "user.name=T", "-c", "user.email=t@example.test"])
            .args(["-c", "commit.gpgsign=false"])
            .args(args)
            .output()
            .expect("git runs");
        assert!(
            out.status.success(),
            "git {args:?}: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    fn source() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        git(dir.path(), &["init", "-q", "-b", "main"]);
        dir
    }

    fn commit(dir: &Path, message: &str) {
        git(dir, &["add", "-A"]);
        git(dir, &["commit", "-q", "-m", message]);
    }

    fn local(dir: &Path) -> Remote {
        Remote::Local {
            path: dir.to_path_buf(),
        }
    }

    async fn fetched(src: &Path) -> (tempfile::TempDir, std::path::PathBuf, String) {
        let work = tempfile::tempdir().unwrap();
        let clone = work.path().join("clone");
        let head = fetch(&clone, &local(src), "main").await.unwrap();
        (work, clone, head)
    }

    #[tokio::test]
    async fn fetch_then_ls_tree_lists_files_with_sizes() {
        let src = source();
        std::fs::write(src.path().join("a.md"), "hello").unwrap();
        std::fs::create_dir(src.path().join("d")).unwrap();
        std::fs::write(src.path().join("d/b.md"), "twelve bytes").unwrap();
        commit(src.path(), "one");
        let (_work, clone, head) = fetched(src.path()).await;
        let mut items = ls_tree(&clone, &head).await.unwrap();
        items.sort_by(|a, b| a.path.cmp(&b.path));
        let got: Vec<(&str, u64)> = items.iter().map(|i| (i.path.as_str(), i.size)).collect();
        assert_eq!(got, vec![("a.md", 5), ("d/b.md", 12)]);
        assert_eq!(items[0].oid.len(), 40);
    }

    #[tokio::test]
    async fn changed_reports_added_modified_and_deleted() {
        let src = source();
        std::fs::write(src.path().join("a.md"), "one").unwrap();
        std::fs::write(src.path().join("b.md"), "two").unwrap();
        commit(src.path(), "one");
        let (work, clone, old) = fetched(src.path()).await;
        std::fs::write(src.path().join("a.md"), "edited").unwrap();
        std::fs::remove_file(src.path().join("b.md")).unwrap();
        std::fs::write(src.path().join("c.md"), "three").unwrap();
        commit(src.path(), "two");
        let new = fetch(&clone, &local(src.path()), "main").await.unwrap();
        assert_ne!(old, new);
        let mut got: Vec<(String, bool)> = changed(&clone, &old, &new)
            .await
            .unwrap()
            .unwrap()
            .into_iter()
            .map(|c| (c.path, c.deleted))
            .collect();
        got.sort();
        assert_eq!(
            got,
            vec![
                ("a.md".into(), false),
                ("b.md".into(), true),
                ("c.md".into(), false)
            ]
        );
        drop(work);
    }

    #[tokio::test]
    async fn changed_is_none_for_an_unknown_old_commit() {
        let src = source();
        std::fs::write(src.path().join("a.md"), "one").unwrap();
        commit(src.path(), "one");
        let (_work, clone, new) = fetched(src.path()).await;
        let unknown = "0123456789abcdef0123456789abcdef01234567";
        assert!(changed(&clone, unknown, &new).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn read_blob_refuses_over_the_limit() {
        let src = source();
        std::fs::write(src.path().join("big.md"), vec![b'x'; 300 * 1024]).unwrap();
        std::fs::write(src.path().join("small.md"), "tiny").unwrap();
        commit(src.path(), "one");
        let (_work, clone, head) = fetched(src.path()).await;
        let items = ls_tree(&clone, &head).await.unwrap();
        let oid = |name: &str| items.iter().find(|i| i.path == name).unwrap().oid.clone();
        assert_eq!(
            read_blob(&clone, &oid("big.md"), MAX_ENTRY_BYTES)
                .await
                .unwrap(),
            None
        );
        assert_eq!(
            read_blob(&clone, &oid("small.md"), MAX_ENTRY_BYTES)
                .await
                .unwrap(),
            Some(b"tiny".to_vec())
        );
    }

    #[tokio::test]
    async fn last_change_gives_author_name_and_time() {
        let src = source();
        std::fs::write(src.path().join("a.md"), "one").unwrap();
        commit(src.path(), "one");
        let (_work, clone, head) = fetched(src.path()).await;
        let change = last_change(&clone, &head, "a.md").await.unwrap();
        assert_eq!(change.author, "T");
        assert_eq!(change.commit, head);
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as i64;
        assert!(
            (now - change.at_ms).abs() < 60_000,
            "{} vs {now}",
            change.at_ms
        );
    }

    #[tokio::test]
    async fn a_missing_branch_is_an_error_that_is_not_unreachable() {
        let src = source();
        std::fs::write(src.path().join("a.md"), "one").unwrap();
        commit(src.path(), "one");
        let work = tempfile::tempdir().unwrap();
        let err = fetch(&work.path().join("clone"), &local(src.path()), "nope")
            .await
            .unwrap_err();
        assert!(!err.unreachable, "{}", err.message);
        assert!(!err.message.is_empty());
    }

    #[tokio::test]
    async fn a_missing_local_path_is_unreachable() {
        let work = tempfile::tempdir().unwrap();
        let remote = Remote::Local {
            path: work.path().join("does-not-exist"),
        };
        let err = fetch(&work.path().join("clone"), &remote, "main")
            .await
            .unwrap_err();
        assert!(err.unreachable, "{}", err.message);
        assert_ne!(err.message, "and the repository exists.");
        let missing = work.path().join("does-not-exist");
        assert!(
            !err.message.contains(missing.to_str().unwrap()),
            "{}",
            err.message
        );
    }

    #[test]
    fn git_closing_hint_is_skipped_for_the_line_that_says_what_failed() {
        let stderr =
            "fatal: '/data/knowledge/local/org/notes' does not appear to be a git repository\n\
            fatal: Could not read from remote repository.\n\
            \n\
            Please make sure you have the correct access rights\n\
            and the repository exists.\n";
        assert_eq!(
            safe_message(stderr),
            "fatal: Could not read from remote repository."
        );
    }

    #[test]
    fn output_of_only_hint_lines_is_git_failed() {
        let stderr = "\nPlease make sure you have the correct access rights\n\nand the repository exists.\n\n";
        assert_eq!(safe_message(stderr), "git failed");
        assert_eq!(safe_message(""), "git failed");
    }

    #[test]
    fn a_single_fatal_line_is_returned_unchanged() {
        let stderr = "fatal: couldn't find remote ref refs/heads/nope\n";
        assert_eq!(
            safe_message(stderr),
            "fatal: couldn't find remote ref refs/heads/nope"
        );
    }

    #[test]
    fn an_authorization_value_is_removed_from_the_message() {
        let stderr = "fatal: x\nsent header Authorization: Basic abc123\n";
        assert_eq!(safe_message(stderr), "sent header Authorization:");
    }

    #[test]
    fn a_hint_line_after_the_fatal_line_is_skipped() {
        assert_eq!(safe_message("fatal: x\nhint: something\n"), "fatal: x");
    }

    #[test]
    fn the_token_is_not_in_the_arguments() {
        let remote = Remote::Https {
            url: "https://git.example.test/org/repo.git".into(),
            username: "bot".into(),
            token: Some("s3cr3t-token-123".into()),
        };
        let (args, env) = build_fetch(&remote, "main");
        for arg in &args {
            assert!(!arg.to_string_lossy().contains("s3cr3t"), "{arg:?}");
        }
        let get = |k: &str| {
            env.iter()
                .find(|(name, _)| name == k)
                .map(|(_, v)| v.clone())
        };
        assert_eq!(get("GIT_CONFIG_COUNT").as_deref(), Some("1"));
        assert_eq!(get("GIT_CONFIG_KEY_0").as_deref(), Some("http.extraHeader"));
        let value = get("GIT_CONFIG_VALUE_0").unwrap();
        assert!(value.starts_with("Authorization: Basic "));
        assert!(
            !value.contains("s3cr3t"),
            "the header carries the encoded token only"
        );
        assert!(
            refuses_redirects(&args),
            "the token must not follow a redirect to another host: {args:?}"
        );
    }

    #[tokio::test]
    async fn a_file_named_like_an_option_is_listed_not_obeyed() {
        let src = source();
        std::fs::write(src.path().join("--upload-pack=x.md"), "odd").unwrap();
        commit(src.path(), "one");
        let (_work, clone, head) = fetched(src.path()).await;
        let items = ls_tree(&clone, &head).await.unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].path, "--upload-pack=x.md");
        let change = last_change(&clone, &head, "--upload-pack=x.md")
            .await
            .unwrap();
        assert_eq!(change.commit, head);
    }

    /// Whether `args` hold `-c http.followRedirects=false` as one pair.
    fn refuses_redirects(args: &[OsString]) -> bool {
        args.windows(2)
            .any(|w| w[0] == "-c" && w[1] == "http.followRedirects=false")
    }

    /// The `-c protocol.<name>.allow=always` allowances among `args`, in order.
    fn allowances(args: &[OsString]) -> Vec<String> {
        args.iter()
            .map(|a| a.to_string_lossy().into_owned())
            .filter(|a| a.starts_with("protocol.") && a.ends_with(".allow=always"))
            .collect()
    }

    #[test]
    fn each_remote_kind_carries_only_its_own_protocol_allowance() {
        let https = Remote::Https {
            url: "https://h.example.test/r.git".into(),
            username: "u".into(),
            token: None,
        };
        let ssh = Remote::Ssh {
            url: "git@h.example.test:r.git".into(),
            key: None,
            known_hosts: "/k/known_hosts".into(),
        };
        let local = Remote::Local {
            path: "/srv/repo".into(),
        };
        let cases = [
            (https, "protocol.https.allow=always", true),
            (ssh, "protocol.ssh.allow=always", false),
            (local, "protocol.file.allow=always", false),
        ];
        for (remote, own, https_only) in cases {
            let (args, _) = build_fetch(&remote, "main");
            assert_eq!(allowances(&args), vec![own.to_string()], "{remote:?}");
            // Redirects are an http setting: an https fetch refuses them with or without a token, the others do not carry it.
            assert_eq!(refuses_redirects(&args), https_only, "{remote:?}");
        }
    }

    #[test]
    fn every_call_starts_with_no_hooks_no_credential_helper_and_no_protocol() {
        let lead = leading_args();
        assert!(lead.contains(&"protocol.allow=never".to_string()));
        assert!(lead.contains(&"credential.helper=".to_string()));
        assert!(lead.iter().any(|a| a.starts_with("core.hooksPath=")));
        assert!(lead.iter().all(|a| !a.ends_with(".allow=always")));
    }

    #[test]
    fn the_ssh_command_quotes_both_paths() {
        let remote = Remote::Ssh {
            url: "git@h.example.test:r.git".into(),
            key: Some(PathBuf::from("/data/App Support/it's; $(x).key")),
            known_hosts: PathBuf::from("/data/App Support/known_hosts"),
        };
        let (_, env) = build_fetch(&remote, "main");
        let ssh = env
            .iter()
            .find(|(k, _)| k == "GIT_SSH_COMMAND")
            .map(|(_, v)| v.as_str())
            .unwrap();
        assert_eq!(
            ssh,
            format!(
                "ssh -F {} -o IdentityAgent=none -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new \
                 -o UserKnownHostsFile='/data/App Support/known_hosts' -i '/data/App Support/it'\\''s; $(x).key'",
                null_device()
            )
        );
    }

    #[test]
    fn an_ssh_remote_without_a_key_uses_no_identity_at_all() {
        let remote = Remote::Ssh {
            url: "git@h.example.test:r.git".into(),
            key: None,
            known_hosts: PathBuf::from("/data/known_hosts"),
        };
        let (_, env) = build_fetch(&remote, "main");
        let ssh = env
            .iter()
            .find(|(k, _)| k == "GIT_SSH_COMMAND")
            .map(|(_, v)| v.as_str())
            .unwrap();
        assert_eq!(
            ssh,
            format!(
                "ssh -F {} -o IdentityAgent=none -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new \
                 -o UserKnownHostsFile='/data/known_hosts' -o IdentityFile=none",
                null_device()
            )
        );
        assert!(!ssh.contains(" -i "));
    }

    #[tokio::test]
    async fn an_https_remote_cannot_fetch_a_file_url() {
        let src = source();
        std::fs::write(src.path().join("a.md"), "one").unwrap();
        commit(src.path(), "one");
        let work = tempfile::tempdir().unwrap();
        let remote = Remote::Https {
            url: format!("file://{}", src.path().display()),
            username: "u".into(),
            token: None,
        };
        assert!(fetch(&work.path().join("clone"), &remote, "main")
            .await
            .is_err());
    }

    #[tokio::test]
    async fn read_blobs_gives_what_read_blob_gives_for_each() {
        let src = source();
        std::fs::write(src.path().join("big.md"), vec![b'x'; 300 * 1024]).unwrap();
        std::fs::write(src.path().join("small.md"), "tiny").unwrap();
        std::fs::write(src.path().join("empty.md"), "").unwrap();
        let binary: Vec<u8> = (0..=255u8)
            .chain(*b"\n\nend\0\n")
            .cycle()
            .take(5000)
            .collect();
        std::fs::write(src.path().join("bin.png"), &binary).unwrap();
        std::fs::create_dir_all(src.path().join("d e")).unwrap();
        std::fs::write(src.path().join("d e/f.md"), "nested").unwrap();
        commit(src.path(), "one");
        let (_work, clone, head) = fetched(src.path()).await;
        let mut items = ls_tree(&clone, &head).await.unwrap();
        // A well-formed id the clone does not hold, between ones it does.
        items.insert(
            1,
            TreeItem {
                path: "missing.md".into(),
                oid: "1".repeat(40),
                size: 3,
            },
        );
        // The same blob twice, and one whose size in the tree is under the limit but whose body is not.
        items.push(items[0].clone());
        let big = items.iter().find(|i| i.path == "big.md").unwrap();
        items.push(TreeItem {
            size: 1,
            ..big.clone()
        });
        let wanted: Vec<(&TreeItem, usize)> = items.iter().map(|i| (i, MAX_ENTRY_BYTES)).collect();

        let blobs = read_blobs(&clone, &wanted).await.unwrap();

        assert_eq!(blobs.len(), items.len());
        for (item, blob) in items.iter().zip(&blobs) {
            let one = read_blob(&clone, &item.oid, MAX_ENTRY_BYTES).await;
            match (one, blob) {
                (Ok(one), Ok(batch)) => assert_eq!(&one, batch, "{}", item.path),
                (Err(_), Err(_)) => {}
                (one, batch) => panic!("{}: {one:?} vs {batch:?}", item.path),
            }
        }
        assert!(blobs[1].is_err(), "the missing blob is an error of its own");
        let at = items.iter().position(|i| i.path == "bin.png").unwrap();
        assert_eq!(blobs[at].as_ref().unwrap().as_deref(), Some(&binary[..]));
        assert_eq!(blobs.last().unwrap().as_ref().unwrap(), &None);
        assert!(read_blobs(&clone, &[]).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn last_changes_gives_what_last_change_gives_for_each() {
        let src = source();
        let dir = src.path();
        let write = |name: &str, text: &str| {
            if let Some((d, _)) = name.rsplit_once('/') {
                std::fs::create_dir_all(dir.join(d)).unwrap();
            }
            std::fs::write(dir.join(name), text).unwrap();
        };
        write("a.md", "1");
        write("gone.md", "1");
        write("same.md", "same");
        write("d/x y.md", "1");
        commit(dir, "one");
        write("a.md", "2");
        commit(dir, "two");
        std::fs::remove_file(dir.join("gone.md")).unwrap();
        commit(dir, "delete");
        write("gone.md", "back");
        write("old.md", "moved");
        commit(dir, "re-add");
        git(dir, &["mv", "old.md", "new.md"]);
        commit(dir, "rename");
        // A side branch merged in: one file changed only on it, one changed on both sides.
        git(dir, &["checkout", "-q", "-b", "side"]);
        write("d/side.md", "side");
        write("a.md", "side");
        commit(dir, "side");
        git(dir, &["checkout", "-q", "main"]);
        write("d/x y.md", "2");
        commit(dir, "main again");
        git(dir, &["merge", "-q", "--no-edit", "-X", "ours", "side"]);
        write("same.md", "same");
        git(dir, &["commit", "-q", "--allow-empty", "-m", "empty"]);
        let (_work, clone, head) = fetched(dir).await;
        let items = ls_tree(&clone, &head).await.unwrap();
        let paths: Vec<&str> = items.iter().map(|i| i.path.as_str()).collect();
        assert!(paths.len() >= 6, "{paths:?}");

        let all = last_changes(&clone, &head, &paths).await.unwrap();

        assert_eq!(all.len(), paths.len());
        for (path, got) in paths.iter().zip(all) {
            let one = last_change(&clone, &head, path).await.unwrap();
            assert_eq!(got.unwrap(), one, "{path}");
        }
        assert!(last_changes(&clone, &head, &[]).await.unwrap().is_empty());
    }
}
