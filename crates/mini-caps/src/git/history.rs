//! A file's past: what it held at a revision (`show`), what a commit was (`commitInfo`), who last changed each line
//! (`blame`), the changes between two revisions (`diff` with `to` or `commit`) and the parser of a `log` that follows
//! renames. Everything here only reads.
//!
//! What a person can run into (no such file then, a picture, a file too large to show) is an answer, not an error.
use super::*;
use std::collections::HashMap;

/// Most bytes of one file `show` and `conflicts` return.
pub(super) const MAX_TEXT: u64 = MAX_OUTPUT as u64;
/// A file (or the caller's `text`) larger than this is not blamed: git compares it with each of its older versions.
const MAX_BLAME_BYTES: u64 = 4 * 1024 * 1024;
const MAX_BLAME_RANGES: usize = 20_000;
/// Most files `commitInfo` lists.
const MAX_COMMIT_FILES: usize = 2000;
const MAX_BODY: usize = 64 * 1024;
const MAX_REFS: usize = 100;
/// How far into a file git itself looks for a NUL byte before it calls the file binary.
const BINARY_PROBE: usize = 8000;

// ------------------------------------------------------------------ parsers (pure)

/// `log --follow --name-status -z`: seven fields that end in NUL, the first one marked, then the commit's file entry.
pub(super) const FOLLOW_FORMAT: &str = "%x1e%H%x00%h%x00%an%x00%ae%x00%at%x00%P%x00%s%x00";

/// The same fields with only the id in them, for the commits that are counted or searched first ([`pick_followed`]).
pub(super) const FOLLOW_IDS: &str = "%x1e%H%x00%x00%x00%x00%x00%x00%x00";

/// Out of all commits of a followed file (`all`, parsed from [`FOLLOW_IDS`]), those `wanted` matches, then one page of them.
/// git's own `--skip`, `--grep` and `--author` pass over a commit without looking at its files, so with `--follow` a
/// rename among those is never seen, and the pages after it are of the wrong commits.
pub(super) fn pick_followed(repo: &Repo, all: Vec<Value>, wanted: Vec<String>, skip: usize, limit: usize) -> MiniResult<Vec<Value>> {
    let id = |c: &Value| c["sha"].as_str().unwrap_or("").to_string();
    // These commits and no others, in this order.
    let just = |ids: Vec<String>, how: Vec<String>, format: &str| -> MiniResult<String> {
        // Without an id git would answer about the branch.
        if ids.is_empty() { return Ok(String::new()); }
        let mut a = vec![s("log"), s("--no-show-signature"), s("--no-walk=unsorted"), s("--stdin"), format!("--format={format}")];
        a.extend(how);
        let out = run_git_input(&repo.top, &a, Some(ids.join("\n").into_bytes()))?;
        if out.code != Some(0) { return Err(git_failed(&out)); }
        Ok(out.stdout)
    };
    let page: Vec<Value> = if wanted.is_empty() { all.into_iter().skip(skip).take(limit).collect() } else {
        let found = just(all.iter().map(id).collect(), wanted, "%H")?;
        let found: std::collections::HashSet<&str> = found.lines().collect();
        all.into_iter().filter(|c| found.contains(id(c).as_str())).skip(skip).take(limit).collect()
    };
    let mut full: HashMap<String, Value> = parse_log(&just(page.iter().map(id).collect(), Vec::new(), LOG_FORMAT)?).into_iter().map(|c| (id(&c), c)).collect();
    Ok(page.into_iter().filter_map(|c| {
        let mut commit = full.remove(&id(&c))?;
        for key in ["path", "oldPath"] { if !c[key].is_null() { commit[key] = c[key].clone(); } }
        Some(commit)
    }).collect())
}

/// Parse a followed log, newest first. Each commit also says what the file was called in it (`path`, and `oldPath` where
/// the commit renamed it), so an older version can be asked for by the name it had.
pub(super) fn parse_follow_log(out: &str, path: &str) -> Vec<Value> {
    // Fields are taken by position and only a mark followed by an id starts a commit, so no subject can pass for one.
    fn starts(token: &str) -> Option<&str> {
        token.trim_start_matches('\n').strip_prefix('\x1e').filter(|id| is_object_id(id))
    }
    let mut name = path.to_string();
    let mut tokens = out.split('\0').peekable();
    let mut commits = Vec::new();
    while let Some(t) = tokens.next() {
        let Some(sha) = starts(t) else { continue };
        let mut fields = vec![sha];
        fields.extend(tokens.by_ref().take(6));
        if fields.len() < 7 { break; }
        let mut commit = log_entry(&fields);
        let mut names: Vec<&str> = Vec::new();
        while let Some(t) = tokens.next_if(|t| starts(t).is_none()) {
            let t = t.trim_start_matches('\n');
            if !t.is_empty() { names.push(t); }
        }
        match names.as_slice() {
            [status, old, new, ..] if status.starts_with(['R', 'C']) => {
                commit["path"] = json!(new);
                commit["oldPath"] = json!(old);
                name = old.to_string();
            }
            [_, only, ..] => {
                commit["path"] = json!(only);
                name = only.to_string();
            }
            // A merge lists no file; the name is the one the newer commits left it with.
            _ => commit["path"] = json!(name),
        }
        commits.push(commit);
    }
    commits
}

/// Parse `git diff --raw --numstat -z` into the files of a commit: [`parse_numstat`] plus what happened to each.
pub(super) fn parse_commit_files(out: &str) -> Vec<Value> {
    let mut status: HashMap<String, &'static str> = HashMap::new();
    let mut numstat = Vec::new();
    let mut recs = out.split('\0');
    while let Some(r) = recs.next() {
        if let Some(raw) = r.strip_prefix(':') {
            let letter = raw.rsplit(' ').next().and_then(|x| x.chars().next()).unwrap_or('M');
            let mut path = recs.next().unwrap_or("");
            if matches!(letter, 'R' | 'C') { path = recs.next().unwrap_or(""); }
            let word = match letter { 'A' => "added", 'D' => "deleted", 'R' => "renamed", 'C' => "copied", 'T' => "type", _ => "modified" };
            status.insert(path.to_string(), word);
        } else {
            numstat.push(r);
        }
    }
    let mut files = parse_numstat(&numstat.join("\0"));
    for f in &mut files {
        f["status"] = json!(f["path"].as_str().and_then(|p| status.get(p)).unwrap_or(&"modified"));
    }
    files
}

/// Undo git's C-style quoting of a name with quotes, backslashes or control characters in it.
fn unquote(name: &str) -> String {
    let Some(inner) = name.strip_prefix('"').and_then(|n| n.strip_suffix('"')) else { return name.to_string() };
    let mut out: Vec<u8> = Vec::with_capacity(inner.len());
    let mut it = inner.bytes().peekable();
    while let Some(b) = it.next() {
        if b != b'\\' { out.push(b); continue; }
        match it.next() {
            Some(b'n') => out.push(b'\n'),
            Some(b't') => out.push(b'\t'),
            Some(b'r') => out.push(b'\r'),
            Some(b'a') => out.push(7),
            Some(b'b') => out.push(8),
            Some(b'v') => out.push(11),
            Some(b'f') => out.push(12),
            Some(d @ b'0'..=b'7') => {
                let mut n = u32::from(d - b'0');
                for _ in 0..2 {
                    if let Some(d) = it.next_if(|d| (b'0'..=b'7').contains(d)) { n = n * 8 + u32::from(d - b'0'); }
                }
                out.push(n as u8);
            }
            Some(other) => out.push(other),
            None => {}
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[derive(Debug, PartialEq)]
struct BlameRange {
    sha: String,
    orig: u64,
    start: u64,
    count: u64,
    path: String,
}

/// Parse `git blame --incremental`: ranges in line order (neighbours of one commit joined) and the commits they name, in
/// the order they first appear in the file.
fn parse_blame(out: &str) -> (Vec<BlameRange>, Vec<Value>) {
    let mut ranges: Vec<BlameRange> = Vec::new();
    let mut table: HashMap<String, Value> = HashMap::new();
    let mut cur: Option<BlameRange> = None;
    for l in out.lines() {
        let Some(r) = cur.as_mut() else {
            let f: Vec<&str> = l.split(' ').collect();
            let num = |i: usize| f.get(i).and_then(|n| n.parse::<u64>().ok());
            if let (Some(sha), Some(orig), Some(start), Some(count)) = (f.first().filter(|x| is_object_id(x)), num(1), num(2), num(3)) {
                if !is_zero_id(sha) { table.entry(sha.to_string()).or_insert_with(|| json!({ "sha": sha, "author": "", "at": 0, "subject": "" })); }
                cur = Some(BlameRange { sha: sha.to_string(), orig, start, count, path: String::new() });
            }
            continue;
        };
        let (key, val) = l.split_once(' ').unwrap_or((l, ""));
        if key == "filename" {
            r.path = unquote(val);
            ranges.extend(cur.take());
            continue;
        }
        let Some(c) = table.get_mut(&r.sha) else { continue };
        match key {
            "author" => c["author"] = json!(val),
            "author-time" => c["at"] = json!(val.parse::<i64>().unwrap_or(0) * 1000),
            "summary" => c["subject"] = json!(val),
            // The version of the file just before this commit, for "blame before this change".
            "previous" => {
                if let Some((sha, path)) = val.split_once(' ') { c["previous"] = json!({ "sha": sha, "path": unquote(path) }); }
            }
            _ => {}
        }
    }
    ranges.sort_by_key(|r| r.start);
    let mut joined: Vec<BlameRange> = Vec::with_capacity(ranges.len());
    for r in ranges {
        match joined.last_mut() {
            Some(p) if p.sha == r.sha && p.path == r.path && p.start + p.count == r.start && (is_zero_id(&r.sha) || p.orig + p.count == r.orig) => p.count += r.count,
            _ => joined.push(r),
        }
    }
    let mut commits = Vec::new();
    for r in &joined {
        commits.extend(table.remove(&r.sha));
    }
    (joined, commits)
}

pub(super) fn is_object_id(x: &str) -> bool {
    matches!(x.len(), 40 | 64) && x.bytes().all(|b| b.is_ascii_hexdigit())
}

fn is_zero_id(x: &str) -> bool {
    x.bytes().all(|b| b == b'0')
}

fn is_binary(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(BINARY_PROBE)].contains(&0)
}

// ------------------------------------------------------------------ files at a revision

/// One entry of a tree or of the index.
pub(super) struct Entry {
    mode: String,
    pub sha: String,
}

/// What `path` was in commit `sha`, or `None` when it was not there.
fn tree_entry(repo: &Repo, sha: &str, path: &str) -> MiniResult<Option<Entry>> {
    let out = git_ok(&repo.top, &[s("ls-tree"), s("-z"), s(sha), s("--"), s(path)])?;
    Ok(out.stdout.split('\0').find_map(|r| {
        // mode type sha \t path
        let (head, name) = r.split_once('\t')?;
        let f: Vec<&str> = head.split(' ').collect();
        (name == path && f.len() == 3).then(|| Entry { mode: s(f[0]), sha: s(f[2]) })
    }))
}

/// The index entries of `path`, by stage: 0 alone, or 1 to 3 (base, ours, theirs) while it is conflicted.
pub(super) fn index_entries(repo: &Repo, path: &str) -> MiniResult<[Option<Entry>; 4]> {
    let out = git_ok(&repo.top, &[s("ls-files"), s("-s"), s("-z"), s("--"), s(path)])?;
    let mut stages: [Option<Entry>; 4] = [None, None, None, None];
    for r in out.stdout.split('\0') {
        // mode sha stage \t path
        let Some((head, name)) = r.split_once('\t') else { continue };
        let f: Vec<&str> = head.split(' ').collect();
        if name != path || f.len() != 3 { continue; }
        if let Some(slot) = f[2].parse::<usize>().ok().and_then(|n| stages.get_mut(n)) {
            *slot = Some(Entry { mode: s(f[0]), sha: s(f[1]) });
        }
    }
    Ok(stages)
}

/// `{ kind, text, size }` of an entry: its text, or why there is none.
pub(super) fn read_entry(repo: &Repo, entry: Option<&Entry>) -> MiniResult<Value> {
    let answer = |kind: &str, size: Option<u64>| json!({ "kind": kind, "text": Value::Null, "size": size });
    let Some(e) = entry else { return Ok(answer("missing", None)) };
    match e.mode.as_str() {
        "040000" => return Ok(answer("folder", None)),
        "160000" => return Ok(answer("submodule", None)),
        _ => {}
    }
    let size: u64 = git_ok(&repo.top, &[s("cat-file"), s("-s"), e.sha.clone()])?.stdout.trim().parse().unwrap_or(0);
    if size > MAX_TEXT {
        return Ok(answer("too_large", Some(size)));
    }
    let raw = run_git_raw(&repo.top, &[s("cat-file"), s("blob"), e.sha.clone()], None, TIMEOUT, &[])?;
    if raw.code != Some(0) {
        return Err(git_failed(&text_out(raw)));
    }
    let bytes = if is_binary(&raw.stdout) { None } else { String::from_utf8(raw.stdout).ok() };
    Ok(match bytes {
        Some(text) => json!({ "kind": "text", "text": text, "size": size }),
        None => answer("binary", Some(size)),
    })
}

pub(super) fn op_show(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let path = path_arg(repo, args)?;
    let rev = rev_arg(args, "rev")?;
    let index = opt_bool(args, "index").unwrap_or(false);
    if index == rev.is_some() {
        return Err(MiniError::invalid("give `rev` for a commit, or `index: true` for what is staged"));
    }
    let (sha, mut v) = if let Some(rev) = &rev {
        match commit_id(repo, rev)? {
            Some(sha) => { let e = tree_entry(repo, &sha, &path)?; (Some(sha), read_entry(repo, e.as_ref())?) }
            // Before the first commit there is no version of anything, which is an answer.
            None if rev == "HEAD" => (None, read_entry(repo, None)?),
            None => return Err(no_such_revision()),
        }
    } else {
        let stages = index_entries(repo, &path)?;
        let v = read_entry(repo, stages[0].as_ref())?;
        let conflicted = stages[1..].iter().any(Option::is_some);
        (None, if conflicted { json!({ "kind": "conflicted", "text": Value::Null, "size": Value::Null }) } else { v })
    };
    v["path"] = json!(path);
    v["rev"] = json!(rev);
    v["sha"] = json!(sha);
    v["index"] = json!(index);
    Ok(v)
}

// ------------------------------------------------------------------ commits

/// The id of the empty tree (what a first commit is compared with), in the repository's own hash. Nothing is written.
fn empty_tree(repo: &Repo) -> MiniResult<String> {
    let out = run_git_input(&repo.top, &[s("hash-object"), s("-t"), s("tree"), s("--stdin")], Some(Vec::new()))?;
    if out.code == Some(0) { Ok(out.stdout.trim().to_string()) } else { Err(git_failed(&out)) }
}

/// What a commit is compared with: its first parent, or the empty tree. The second value is the parent, when it has one.
fn before_commit(repo: &Repo, sha: &str) -> MiniResult<(String, Option<String>)> {
    match commit_id(repo, &format!("{sha}^1"))? {
        Some(p) => Ok((p.clone(), Some(p))),
        None => Ok((empty_tree(repo)?, None)),
    }
}

const INFO_FORMAT: &str = "%H%x00%h%x00%an%x00%ae%x00%at%x00%cn%x00%ce%x00%ct%x00%P%x00%s%x00%b";

fn parse_info(out: &str) -> Option<Value> {
    let f: Vec<&str> = out.splitn(11, '\0').collect();
    if f.len() != 11 { return None; }
    let ms = |x: &str| x.trim().parse::<i64>().unwrap_or(0) * 1000;
    let body = f[10].trim_end();
    Some(json!({
        "sha": f[0], "short": f[1], "author": f[2], "email": f[3], "at": ms(f[4]),
        "committer": f[5], "committerEmail": f[6], "committedAt": ms(f[7]),
        "parents": f[8].split_whitespace().collect::<Vec<_>>(),
        "subject": f[9], "body": body.chars().take(MAX_BODY).collect::<String>(),
    }))
}

/// `for-each-ref --format=%(refname)%00%(HEAD)` lines as `{ name, kind, current }`.
fn parse_refs(out: &str) -> Vec<Value> {
    out.lines()
        .filter_map(|l| {
            let (full, head) = l.split_once('\0')?;
            let (name, kind) = [("refs/heads/", "branch"), ("refs/remotes/", "remote"), ("refs/tags/", "tag")].iter().find_map(|(p, k)| Some((full.strip_prefix(p)?, *k)))?;
            (!(kind == "remote" && name.ends_with("/HEAD"))).then(|| json!({ "name": name, "kind": kind, "current": head == "*" }))
        })
        .collect()
}

pub(super) fn op_commit_info(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let rev = rev_arg(args, "rev")?.ok_or_else(|| MiniError::invalid("`rev` is required"))?;
    let sha = need_commit(repo, &rev)?;
    let out = git_ok(&repo.top, &[s("log"), s("-1"), s("--no-show-signature"), format!("--format={INFO_FORMAT}"), sha.clone(), s("--")])?;
    let mut v = parse_info(&out.stdout).ok_or_else(|| MiniError::internal("git described the commit in a way Mini does not know"))?;
    let refs = git_ok(&repo.top, &[s("for-each-ref"), s("--points-at"), sha.clone(), format!("--count={MAX_REFS}"), s("--format=%(refname)%00%(HEAD)"), s("refs/heads"), s("refs/remotes"), s("refs/tags")])?;
    v["refs"] = json!(parse_refs(&refs.stdout));
    let (before, _) = before_commit(repo, &sha)?;
    let ns = git_ok(&repo.top, &[s("diff"), s("--no-color"), s("--no-ext-diff"), s("--no-textconv"), s("-M"), s("--raw"), s("--numstat"), s("-z"), before, sha, s("--")])?;
    let mut files = parse_commit_files(&ns.stdout);
    let sum = |k: &str| files.iter().map(|f| f[k].as_u64().unwrap_or(0)).sum::<u64>();
    v["additions"] = json!(sum("additions"));
    v["deletions"] = json!(sum("deletions"));
    v["fileCount"] = json!(files.len());
    v["truncated"] = json!(ns.truncated || files.len() > MAX_COMMIT_FILES);
    files.truncate(MAX_COMMIT_FILES);
    v["files"] = json!(files);
    Ok(v)
}

/// Where the work on two commits parted: their newest common commit.
pub(super) fn merge_base(repo: &Repo, a: &str, b: &str) -> MiniResult<String> {
    let out = run_git(&repo.top, &[s("merge-base"), s(a), s(b)])?;
    match out.code {
        Some(0) => Ok(out.stdout.trim().to_string()),
        Some(1) => Err(MiniError::new(ErrorCode::Conflict, "these two have no commit in common").with_detail(json!({ "reason": "no_common_commit" }))),
        _ => Err(git_failed(&out)),
    }
}

/// `diff` between two revisions (`base` and `to`) or of one `commit` against its first parent. Same shape as the work-tree
/// diff, plus `to` or `commit`.
pub(super) fn op_diff_commits(repo: &Repo, args: &Value, base: Option<String>, staged: bool) -> MiniResult<Value> {
    let (to, commit) = (rev_arg(args, "to")?, rev_arg(args, "commit")?);
    if staged || opt_bool(args, "includeUntracked").unwrap_or(false) {
        return Err(MiniError::invalid("`staged` and `includeUntracked` are about the work tree, not about commits"));
    }
    let parted = opt_bool(args, "mergeBase").unwrap_or(false);
    if parted && commit.is_some() {
        return Err(MiniError::invalid("`mergeBase` goes with `base`"));
    }
    let (left, right, base) = match (&base, &to, &commit) {
        (Some(b), Some(t), None) => {
            let (l, r) = (need_commit(repo, b)?, need_commit(repo, t)?);
            if parted { let m = merge_base(repo, &l, &r)?; (m.clone(), r, Some(m)) } else { (l, r, Some(b.clone())) }
        }
        (None, None, Some(c)) => {
            let sha = need_commit(repo, c)?;
            let (before, parent) = before_commit(repo, &sha)?;
            (before, sha, parent)
        }
        (None, Some(_), _) => return Err(MiniError::invalid("`to` needs a `base` to compare with")),
        _ => return Err(MiniError::invalid("use `commit` alone, or `base` with `to`")),
    };
    let context = opt_u64(args, "context")?.unwrap_or(3).min(50);
    let common = vec![s("diff"), s("--no-color"), s("--no-ext-diff"), s("--no-textconv"), s("-M"), left, right];
    let mut paths = pathspecs(repo, args)?;
    if paths.len() == 1 {
        // Asked for one side of a rename, git would show a whole new (or deleted) file: take the other name along.
        let mut a = common.clone();
        a.extend([s("--name-status"), s("-z"), s("--diff-filter=R"), s("--")]);
        let out = git_ok(&repo.top, &a)?;
        let recs = split_z(&out.stdout);
        let other = recs.as_chunks::<3>().0.iter().find_map(|c| if c[2] == paths[0] { Some(c[1]) } else if c[1] == paths[0] { Some(c[2]) } else { None });
        if let Some(name) = other { paths.push(s(name)); }
    }
    let with = |extra: &[String]| { let mut v = common.clone(); v.extend_from_slice(extra); v.push(s("--")); v.extend(paths.iter().cloned()); v };
    let ns = git_ok(&repo.top, &with(&[s("--raw"), s("--numstat"), s("-z")]))?;
    let patch = if opt_bool(args, "stat").unwrap_or(false) { None } else { Some(git_ok(&repo.top, &with(&[format!("-U{context}")]))?) };
    let files = parse_commit_files(&ns.stdout);
    let sum = |k: &str| files.iter().map(|f| f[k].as_u64().unwrap_or(0)).sum::<u64>();
    let mut v = json!({
        "additions": sum("additions"), "deletions": sum("deletions"),
        "truncated": ns.truncated || patch.as_ref().is_some_and(|p| p.truncated),
        "patchHash": patch.as_ref().map(|p| hex::encode(Sha256::digest(p.stdout.as_bytes()))),
        "patch": patch.map(|p| p.stdout), "staged": false, "base": base, "files": files,
    });
    if let Some(t) = to { v["to"] = json!(t); }
    if let Some(c) = commit { v["commit"] = json!(c); }
    Ok(v)
}

// ------------------------------------------------------------------ blame

/// "file a.txt has only 12 lines" → 12.
fn only_lines(stderr: &str) -> Option<u64> {
    let rest = stderr.split(" has only ").nth(1)?;
    rest.split(' ').next()?.parse().ok()
}

pub(super) fn op_blame(repo: &Repo, args: &Value) -> MiniResult<Value> {
    let path = path_arg(repo, args)?;
    let rev = rev_arg(args, "rev")?;
    let text = opt_str(args, "text");
    if rev.is_some() && text.is_some() {
        return Err(MiniError::invalid("`text` is blamed on top of the commit checked out; leave `rev` out"));
    }
    let (from, to) = (opt_u64(args, "startLine")?, opt_u64(args, "endLine")?);
    let start = from.unwrap_or(1);
    if start == 0 || to.is_some_and(|e| e < start) {
        return Err(MiniError::invalid("lines count from 1, and `endLine` must not come before `startLine`"));
    }
    let mut v = json!({ "path": path, "rev": rev, "sha": Value::Null, "state": "ok", "ranges": [], "commits": [], "truncated": false });
    let mut answer = |state: &str| { v["state"] = json!(state); Ok(v.clone()) };

    // What will be blamed, looked at first: a picture or a huge file is an answer, and git is not started for it.
    let sha = match &rev { Some(r) => Some(need_commit(repo, r)?), None => None };
    match (&sha, text) {
        (_, Some(t)) if t.len() as u64 > MAX_BLAME_BYTES => return answer("too_large"),
        (_, Some(t)) if is_binary(t.as_bytes()) => return answer("binary"),
        (_, Some(_)) => {}
        (Some(sha), None) => {
            let Some(e) = tree_entry(repo, sha, &path)? else { return answer("missing") };
            if matches!(e.mode.as_str(), "040000" | "160000") { return answer("missing"); }
            let size: u64 = git_ok(&repo.top, &[s("cat-file"), s("-s"), e.sha])?.stdout.trim().parse().unwrap_or(0);
            if size > MAX_BLAME_BYTES { return answer("too_large"); }
        }
        (None, None) => {
            let full = repo.top.join(&path);
            match std::fs::symlink_metadata(&full) {
                Ok(m) if m.is_file() && m.len() > MAX_BLAME_BYTES => return answer("too_large"),
                Ok(m) if m.is_file() => {
                    let mut head = Vec::with_capacity(BINARY_PROBE);
                    let read = std::fs::File::open(&full).and_then(|f| f.take(BINARY_PROBE as u64).read_to_end(&mut head));
                    read.map_err(|e| io_err(e, "file"))?;
                    if is_binary(&head) { return answer("binary"); }
                }
                Ok(m) if m.file_type().is_symlink() => {}
                _ => return answer("missing"),
            }
        }
    }

    let run = |end: Option<u64>, no_ignore_list: bool| {
        let mut a = vec![s("blame"), s("--incremental"), s("--no-textconv"), s("--no-progress")];
        if no_ignore_list { a.push(s("--no-ignore-revs-file")); }
        if opt_bool(args, "ignoreWhitespace").unwrap_or(false) { a.push(s("-w")); }
        if start > 1 || end.is_some() { a.push(format!("-L{start},{}", end.map(|e| e.to_string()).unwrap_or_default())); }
        if text.is_some() { a.extend([s("--contents"), s("-")]); }
        a.extend(sha.clone());
        a.extend([s("--"), path.clone()]);
        run_git_input(&repo.top, &a, text.map(|t| t.as_bytes().to_vec()))
    };
    let (mut end, mut no_ignore_list) = (to, false);
    let mut out = run(end, no_ignore_list)?;
    // The configured ignore list is often set for every repository and only there in some; git then refuses to blame.
    if out.code != Some(0) && out.stderr.contains("could not open object name list") {
        no_ignore_list = true;
        out = run(end, no_ignore_list)?;
    }
    if out.code != Some(0) {
        if let Some(lines) = only_lines(&out.stderr) {
            if lines < start { return answer("ok"); }
            end = Some(lines);
            out = run(end, no_ignore_list)?;
        }
    }
    if out.code != Some(0) {
        // Not in the commit checked out nor staged, or no commit yet: every line is the person's own.
        if rev.is_none() && ["no such path", "no such ref", "bad revision 'HEAD'"].iter().any(|m| out.stderr.contains(m)) {
            return answer("untracked");
        }
        return Err(git_failed(&out));
    }
    let (mut ranges, mut commits) = parse_blame(&out.stdout);
    let truncated = out.truncated || ranges.len() > MAX_BLAME_RANGES;
    if ranges.len() > MAX_BLAME_RANGES {
        ranges.truncate(MAX_BLAME_RANGES);
        let used: std::collections::HashSet<&str> = ranges.iter().map(|r| r.sha.as_str()).collect();
        commits.retain(|c| c["sha"].as_str().is_some_and(|x| used.contains(x)));
    }
    v["sha"] = json!(sha);
    v["truncated"] = json!(truncated);
    v["commits"] = json!(commits);
    v["ranges"] = ranges
        .iter()
        .map(|r| {
            if is_zero_id(&r.sha) { return json!({ "start": r.start, "count": r.count, "sha": Value::Null }); }
            let mut o = json!({ "start": r.start, "count": r.count, "sha": r.sha, "origStart": r.orig });
            // Said only where it differs: most lines have always lived in this file.
            if r.path != path { o["path"] = json!(r.path); }
            o
        })
        .collect();
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const ZERO: &str = "0000000000000000000000000000000000000000";

    #[test]
    fn blame_is_read_in_line_order_with_neighbours_joined() {
        let out = format!(
            "{B} 7 4 1\nauthor Bea\nauthor-mail <b@x>\nauthor-time 1700000001\nauthor-tz +0000\nsummary second: filename\nprevious {A} old name.txt\nfilename \"tab\\there \\303\\251.txt\"\n\
             {A} 1 1 2\nauthor Ada\nauthor-time 1700000000\nsummary first\nboundary\nfilename a.txt\n\
             {A} 3 3 1\nfilename a.txt\n\
             {ZERO} 5 5 1\nauthor Not Committed Yet\nauthor-time 1700000009\nsummary Version of a.txt from a.txt\nfilename a.txt\n\
             {A} 9 6 1\nfilename a.txt\n{B} 1 7 5\nauthor cut off"
        );
        let (ranges, commits) = parse_blame(&out);
        let short: Vec<(char, u64, u64, u64)> = ranges.iter().map(|r| (r.sha.chars().next().unwrap(), r.orig, r.start, r.count)).collect();
        assert_eq!(short, vec![('a', 1, 1, 3), ('b', 7, 4, 1), ('0', 5, 5, 1), ('a', 9, 6, 1)]);
        assert_eq!(ranges[1].path, "tab\there é.txt");
        assert_eq!(commits.len(), 2, "lines not committed name no commit");
        assert_eq!(commits[0], json!({ "sha": A, "author": "Ada", "at": 1_700_000_000_000i64, "subject": "first" }));
        assert_eq!(commits[1]["previous"], json!({ "sha": A, "path": "old name.txt" }));
        assert_eq!(parse_blame(""), (vec![], vec![]));
        assert_eq!(only_lines("fatal: file a.txt has only 12 lines\n"), Some(12));
        assert_eq!(only_lines("fatal: file a.txt has only 1 line\n"), Some(1));
        assert_eq!(only_lines("fatal: no such path"), None);
    }

    #[test]
    fn a_followed_log_names_the_file_in_each_commit() {
        let id = |c: char| c.to_string().repeat(40);
        let rec = |c: char, subject: &str, files: &str| format!("\x1e{0}\0{0}\0Ada\0a@x\x001700000000\0p\0{subject}\0{files}", id(c));
        let trick = format!("\x1e{}", id('9'));
        let out = [rec('4', &trick, "\0\nM\0new.txt\0"), rec('3', "merge \x1e", ""), rec('2', "rename", "\0\nR090\0old.txt\0new.txt\0"), rec('1', "merge", ""), rec('0', "add", "\0\nA\0old.txt\0")].concat();
        let log = parse_follow_log(&out, "new.txt");
        let names: Vec<(&str, &str)> = log.iter().map(|c| (&c["sha"].as_str().unwrap()[..1], c["path"].as_str().unwrap())).collect();
        assert_eq!(names, vec![("4", "new.txt"), ("3", "new.txt"), ("2", "new.txt"), ("1", "old.txt"), ("0", "old.txt")]);
        assert_eq!(log[0]["subject"], trick.as_str());
        let log = &log[1..];
        assert_eq!(log[1]["oldPath"], "old.txt");
        assert_eq!(log[1]["subject"], "rename");
    }

    #[test]
    fn commit_files_carry_what_happened() {
        let files = parse_commit_files(":000000 100644 0000 aaaa A\0n.txt\0:100644 100644 aaaa bbbb R090\0old\0new\0:100644 000000 aaaa 0000 D\0gone\x003\t0\tn.txt\x001\t1\t\0old\0new\0-\t-\tgone\0");
        let got: Vec<(&str, &str)> = files.iter().map(|f| (f["path"].as_str().unwrap(), f["status"].as_str().unwrap())).collect();
        assert_eq!(got, vec![("n.txt", "added"), ("new", "renamed"), ("gone", "deleted")]);
        assert_eq!(files[1]["oldPath"], "old");
        assert_eq!(files[2]["binary"], true);
    }

    #[test]
    fn info_and_refs() {
        let v = parse_info("s\0h\0A\0a@x\x001\0C\0c@x\x002\0p1 p2\0Subject\0line one\n\nline two\n\n").unwrap();
        assert_eq!(v["body"], "line one\n\nline two");
        assert_eq!(v["parents"], json!(["p1", "p2"]));
        assert_eq!(v["committedAt"], 2000);
        assert!(parse_info("nothing").is_none());
        let refs = parse_refs("refs/heads/a,b\0*\nrefs/remotes/origin/HEAD\0 \nrefs/remotes/origin/main\0 \nrefs/tags/v1\0 \nrefs/stash\0 ");
        assert_eq!(refs, vec![json!({"name": "a,b", "kind": "branch", "current": true}), json!({"name": "origin/main", "kind": "remote", "current": false}), json!({"name": "v1", "kind": "tag", "current": false})]);
    }
}
