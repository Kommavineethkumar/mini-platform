use super::tests::{git, reason, repo, sh};
use super::*;
use crate::testutil::*;
use std::sync::Arc;

fn read(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git").arg("-C").arg(dir).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).into_owned()
}
fn head(dir: &Path) -> String { read(dir, &["rev-parse", "HEAD"]).trim().to_string() }
/// Without the first column's trim: a space there says that nothing is staged.
fn status(dir: &Path) -> Vec<String> { read(dir, &["status", "--porcelain"]).lines().map(String::from).collect() }
fn put(dir: &Path, name: &str, text: &str) { std::fs::write(dir.join(name), text).unwrap(); }
/// Nothing of ours, and no lock, stays beside the index.
fn tidy(dir: &Path) {
    let left: Vec<String> = std::fs::read_dir(dir.join(".git")).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| n.starts_with("mini-") || n.ends_with(".lock")).collect();
    assert!(left.is_empty(), "left behind: {left:?}");
}

/// Forty lines, all the same but for their number in `long.txt`, and all the same in `same.txt`.
fn long() -> (Arc<FakeEnv>, PathBuf, tempfile::TempDir) {
    let (env, dir, tmp) = repo();
    put(&dir, "long.txt", &(1..=40).map(|n| format!("line {n}\n")).collect::<String>());
    put(&dir, "same.txt", &"x\n".repeat(60));
    sh(&dir, &["add", "-A"]);
    sh(&dir, &["commit", "-q", "-m", "long"]);
    (env, dir, tmp)
}
fn edited(changes: &[(usize, &str)]) -> String {
    (1..=40).map(|n| changes.iter().find(|(at, _)| *at == n).map_or(format!("line {n}\n"), |(_, t)| (*t).to_string())).collect()
}
/// The hash of a file's patch against the last commit, and the heads of its hunks.
async fn parts(env: &Arc<FakeEnv>, path: &str) -> (Value, Vec<String>) {
    let d = git(env, "diff", json!({"base": "HEAD", "paths": [path]})).await.unwrap();
    let heads = d["patch"].as_str().unwrap().lines().filter(|l| l.starts_with("@@ ")).map(String::from).collect();
    (d["patchHash"].clone(), heads)
}

#[tokio::test]
async fn commits_the_named_files_and_parts_and_nothing_else() {
    let (env, dir, _tmp) = long();
    put(&dir, "long.txt", &edited(&[(2, "two\n"), (20, "twenty\n"), (38, "")]));
    put(&dir, "new.txt", "new\n");
    put(&dir, "other.txt", "other\n");
    std::fs::remove_file(dir.join("a.txt")).unwrap();
    sh(&dir, &["add", "other.txt"]);
    let (hash, heads) = parts(&env, "long.txt").await;
    assert_eq!(heads.len(), 3);
    let was = head(&dir);
    let v = git(&env, "commitExactly", json!({"head": was, "message": "parts", "files": [
        {"path": "long.txt", "patchHash": hash, "hunks": [heads[0], heads[2]]}, {"path": "new.txt"}, {"path": "a.txt"}]})).await.unwrap();
    assert_eq!((v["was"].as_str(), v["commit"]["subject"].as_str(), v["settled"].as_bool()), (Some(was.as_str()), Some("parts"), Some(true)));
    assert_eq!(v["commit"]["sha"], json!(head(&dir)));
    assert_eq!(read(&dir, &["show", "HEAD:long.txt"]), edited(&[(2, "two\n"), (38, "")]));
    assert_eq!(read(&dir, &["show", "--format=", "--name-status", "HEAD"]), "D\ta.txt\nM\tlong.txt\nA\tnew.txt\n");
    assert_eq!(status(&dir), [" M long.txt", "A  other.txt"]);
    tidy(&dir);
}

#[tokio::test]
async fn a_part_lands_in_its_own_place_among_lines_that_read_the_same() {
    let (env, dir, _tmp) = long();
    // Ten lines come in at the top; the second change is then looked for ten lines too far down, where all reads the same.
    let mut lines: Vec<&str> = vec!["x\n"; 60];
    lines[39] = "";
    put(&dir, "same.txt", &format!("{}{}", "y\n".repeat(10), lines.concat()));
    let mut want = vec!["x\n"; 60];
    want[39] = "";
    let (hash, heads) = parts(&env, "same.txt").await;
    if heads.len() == 2 {
        git(&env, "commitExactly", json!({"head": head(&dir), "message": "m", "files": [{"path": "same.txt", "patchHash": hash, "hunks": [heads[1]]}]})).await.unwrap();
        assert_eq!(read(&dir, &["show", "HEAD:same.txt"]), want.concat());
    }
    // A line that can be told apart, with the same surroundings everywhere.
    put(&dir, "same.txt", &format!("{}{}", "y\n".repeat(10), "x\n".repeat(30) + "HERE\n" + &"x\n".repeat(29)));
    sh(&dir, &["reset", "-q", "--hard", "HEAD"]);
    let base = read(&dir, &["show", "HEAD:same.txt"]);
    let n = base.lines().count();
    let at = |top: &str| format!("{top}{}HERE\n{}", "x\n".repeat(30), "x\n".repeat(n - 30));
    put(&dir, "same.txt", &at(&"y\n".repeat(10)));
    let (hash, heads) = parts(&env, "same.txt").await;
    assert_eq!(heads.len(), 2, "{heads:?}");
    git(&env, "stageHunk", json!({"path": "same.txt", "patchHash": hash, "hunkHeader": heads[1]})).await.unwrap();
    assert_eq!(read(&dir, &["show", ":same.txt"]), at(""), "stageHunk too");
    sh(&dir, &["reset", "-q"]);
    git(&env, "commitExactly", json!({"head": head(&dir), "message": "m", "files": [{"path": "same.txt", "patchHash": hash, "hunks": [heads[1]]}]})).await.unwrap();
    assert_eq!(read(&dir, &["show", "HEAD:same.txt"]), at(""));
    // And out again, with the first one staged as well.
    put(&dir, "same.txt", &at(&"y\n".repeat(10)).replace("HERE\n", "THERE\n"));
    sh(&dir, &["add", "same.txt"]);
    let d = git(&env, "diff", json!({"staged": true, "paths": ["same.txt"]})).await.unwrap();
    let last = d["patch"].as_str().unwrap().lines().filter(|l| l.starts_with("@@ ")).next_back().unwrap().to_string();
    git(&env, "unstageHunk", json!({"path": "same.txt", "patchHash": d["patchHash"], "hunkHeader": last})).await.unwrap();
    assert_eq!(read(&dir, &["show", ":same.txt"]), at(&"y\n".repeat(10)));
}

#[tokio::test]
async fn what_is_staged_of_the_same_file_stays_staged_or_nothing_happens() {
    let (env, dir, _tmp) = long();
    put(&dir, "long.txt", &edited(&[(2, "two\n")]));
    sh(&dir, &["add", "long.txt"]);
    put(&dir, "long.txt", &edited(&[(2, "two\n"), (20, "twenty\n")]));
    let (hash, heads) = parts(&env, "long.txt").await;
    git(&env, "commitExactly", json!({"head": head(&dir), "message": "m", "files": [{"path": "long.txt", "patchHash": hash, "hunks": [heads[1]]}]})).await.unwrap();
    assert_eq!(read(&dir, &["show", "HEAD:long.txt"]), edited(&[(20, "twenty\n")]));
    assert_eq!(read(&dir, &["show", ":long.txt"]), edited(&[(2, "two\n"), (20, "twenty\n")]));
    assert_eq!(status(&dir), ["M  long.txt"]);
    // Staged as something else than what is on disk now, in the very lines that go in.
    put(&dir, "long.txt", &edited(&[(2, "TWO\n"), (20, "twenty\n"), (33, "other\n")]));
    let (hash, heads) = parts(&env, "long.txt").await;
    let (was, index) = (head(&dir), std::fs::read(dir.join(".git/index")).unwrap());
    let e = git(&env, "commitExactly", json!({"head": was, "message": "m", "files": [{"path": "long.txt", "patchHash": hash, "hunks": [heads[0]]}]})).await.unwrap_err();
    assert_eq!((reason(&e), e.detail.as_ref().unwrap()["path"].as_str()), ("staged_apart".into(), Some("long.txt")));
    assert_eq!((head(&dir), std::fs::read(dir.join(".git/index")).unwrap()), (was, index));
    tidy(&dir);
}

#[tokio::test]
async fn refuses_what_moved_since_it_was_seen() {
    let (env, dir, _tmp) = long();
    put(&dir, "long.txt", &edited(&[(2, "two\n"), (20, "twenty\n")]));
    let (hash, heads) = parts(&env, "long.txt").await;
    let was = head(&dir);
    let file = |hash: &Value| json!([{"path": "long.txt", "patchHash": hash, "hunks": [heads[0]]}]);
    put(&dir, "long.txt", &edited(&[(2, "two!\n"), (20, "twenty\n")]));
    let e = git(&env, "commitExactly", json!({"head": was, "message": "m", "files": file(&hash)})).await.unwrap_err();
    assert_eq!(reason(&e), "patch_stale");
    let e = git(&env, "commitExactly", json!({"head": "0".repeat(40), "message": "m", "files": [{"path": "long.txt"}]})).await.unwrap_err();
    assert_eq!(reason(&e), "head_moved");
    let e = git(&env, "commitExactly", json!({"message": "m", "files": [{"path": "long.txt"}]})).await.unwrap_err();
    assert_eq!(reason(&e), "head_moved", "a repository with commits needs the one that was seen");
    let e = git(&env, "commitExactly", json!({"head": was, "message": "m", "files": [{"path": "a.txt"}]})).await.unwrap_err();
    assert_eq!(reason(&e), "nothing_to_commit");
    for files in [json!([]), json!([{"path": "../x"}]), json!([{"path": "a.txt"}, {"path": "./a.txt"}]), json!([{"path": "a.txt", "hunks": [], "patchHash": "x"}]), json!([{"path": "a.txt", "hunks": ["@@"]}])] {
        assert_eq!(git(&env, "commitExactly", json!({"head": was, "message": "m", "files": files})).await.unwrap_err().code, ErrorCode::InvalidInput);
    }
    assert_eq!((head(&dir), status(&dir)), (was, vec![" M long.txt".to_string()]));
    tidy(&dir);
}

#[cfg(unix)]
#[tokio::test]
async fn hooks_run_and_one_that_says_no_leaves_everything_as_it_was() {
    use std::os::unix::fs::PermissionsExt;
    let (env, dir, _tmp) = long();
    let hook = dir.join(".git/hooks/pre-commit");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    let script = |text: &str| { std::fs::write(&hook, format!("#!/bin/sh\n{text}\n")).unwrap(); std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap(); };
    put(&dir, "long.txt", &edited(&[(2, "two\n"), (20, "twenty\n")]));
    put(&dir, "new.txt", "new\n");
    sh(&dir, &["add", "new.txt"]);
    let (hash, heads) = parts(&env, "long.txt").await;
    let (was, index) = (head(&dir), std::fs::read(dir.join(".git/index")).unwrap());
    // It sees exactly what goes in.
    script("git diff --cached --name-only >&2; exit 1");
    let args = json!({"head": was, "message": "m", "files": [{"path": "long.txt", "patchHash": hash, "hunks": [heads[1]]}]});
    let e = git(&env, "commitExactly", args.clone()).await.unwrap_err();
    assert_eq!(e.detail.as_ref().unwrap()["stderr"], json!("long.txt\n"));
    assert_eq!((head(&dir), std::fs::read(dir.join(".git/index")).unwrap()), (was, index));
    tidy(&dir);
    // What it adds itself goes in and is not left looking staged the other way round.
    script("echo made > made.txt; git add made.txt");
    git(&env, "commitExactly", args).await.unwrap();
    assert_eq!(read(&dir, &["show", "--format=", "--name-only", "HEAD"]), "long.txt\nmade.txt\n");
    assert_eq!(status(&dir), [" M long.txt", "A  new.txt"]);
}

#[tokio::test]
async fn the_first_commit_a_rename_a_file_taken_out_of_git_and_adding_to_the_last_commit() {
    let (env, dir, _tmp) = repo();
    std::fs::rename(dir.join("a.txt"), dir.join("b.txt")).unwrap();
    put(&dir, "keep.env", "KEY=1\n");
    git(&env, "commitExactly", json!({"head": head(&dir), "message": "moved", "files": [{"path": "a.txt"}, {"path": "b.txt"}, {"path": "keep.env"}]})).await.unwrap();
    assert_eq!(read(&dir, &["ls-tree", "--name-only", "HEAD"]), "b.txt\nkeep.env\n");
    assert_eq!(status(&dir), Vec::<String>::new());
    let v = git(&env, "commitExactly", json!({"head": head(&dir), "message": "moved, better", "amend": true, "files": [{"path": "keep.env", "untrack": true}]})).await.unwrap();
    assert_eq!(read(&dir, &["ls-tree", "--name-only", "HEAD"]), "b.txt\n");
    assert_eq!((v["commit"]["message"].as_str(), read(&dir, &["rev-list", "--count", "HEAD"]).trim()), (Some("moved, better"), "2"));
    assert_eq!(status(&dir), ["?? keep.env"]);
    sh(&dir, &["checkout", "-q", "--orphan", "fresh"]);
    sh(&dir, &["rm", "-q", "-r", "--cached", "."]);
    let v = git(&env, "commitExactly", json!({"message": "first", "files": [{"path": "b.txt"}]})).await.unwrap();
    assert!(v["was"].is_null());
    assert_eq!((read(&dir, &["rev-list", "--count", "HEAD"]).trim(), status(&dir)), ("1", vec!["?? keep.env".to_string()]));
    tidy(&dir);
}

#[tokio::test]
async fn another_git_that_keeps_the_index_does_not_undo_the_commit() {
    let (env, dir, _tmp) = long();
    put(&dir, "long.txt", &edited(&[(2, "two\n")]));
    put(&dir, ".git/index.lock", "");
    let v = git(&env, "commitExactly", json!({"head": head(&dir), "message": "m", "files": [{"path": "long.txt"}]})).await.unwrap();
    assert_eq!(v["settled"], json!(false));
    std::fs::remove_file(dir.join(".git/index.lock")).unwrap();
    assert_eq!(read(&dir, &["log", "-1", "--format=%s"]), "m\n");
    git(&env, "unstage", json!({"paths": ["long.txt"]})).await.unwrap();
    assert_eq!(status(&dir), Vec::<String>::new());
}
