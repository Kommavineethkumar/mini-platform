//! A stopped merge, rebase, cherry-pick and revert, seen, settled, continued and cancelled in real repositories.
use super::tests::{git, reason, repo, sh};
use super::*;
use crate::testutil::*;

/// Run git and let it fail (a clash is a failure to git).
fn try_sh(dir: &Path, args: &[&str]) {
    Command::new("git").arg("-C").arg(dir).args(["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.editor=:"]).args(args).output().unwrap();
}

fn read(dir: &Path, name: &str) -> String {
    std::fs::read_to_string(dir.join(name)).unwrap()
}

/// `main` and `side` both changed the first line of `a.txt`; `side` did it in a commit of its own. `main` is checked out.
fn clash() -> (std::sync::Arc<FakeEnv>, PathBuf, tempfile::TempDir) {
    let (env, dir, t) = repo();
    sh(&dir, &["checkout", "-q", "-b", "side"]);
    std::fs::write(dir.join("a.txt"), "side\ntwo\n").unwrap();
    sh(&dir, &["commit", "-qam", "side edit"]);
    sh(&dir, &["checkout", "-q", "main"]);
    std::fs::write(dir.join("a.txt"), "main\ntwo\n").unwrap();
    sh(&dir, &["commit", "-qam", "main edit"]);
    (env, dir, t)
}

#[tokio::test]
async fn a_clashing_merge_is_seen_settled_and_finished() {
    let (env, dir, _t) = clash();
    let quiet = git(&env, "mergeState", json!({})).await.unwrap();
    assert_eq!((quiet["state"].is_null(), &quiet["conflicts"], quiet["canContinue"].as_bool()), (true, &json!([]), Some(false)));
    try_sh(&dir, &["merge", "side"]);
    let st = git(&env, "mergeState", json!({})).await.unwrap();
    assert_eq!((st["state"].as_str(), st["branch"].as_str(), st["incoming"]["name"].as_str(), st["incoming"]["subject"].as_str()), (Some("merge"), Some("main"), Some("side"), Some("side edit")));
    assert_eq!((st["ours"].as_str(), st["theirs"].as_str(), &st["conflicts"], st["canContinue"].as_bool()), (Some("main"), Some("side"), &json!(["a.txt"]), Some(false)));

    let c = git(&env, "conflicts", json!({"path": "a.txt"})).await.unwrap();
    assert_eq!((c["base"]["text"].as_str(), c["ours"]["text"].as_str(), c["theirs"]["text"].as_str()), (Some("one\ntwo\n"), Some("main\ntwo\n"), Some("side\ntwo\n")));
    assert_eq!((c["conflicted"].as_bool(), c["oursName"].as_str(), c["theirsName"].as_str(), &c["markers"]), (Some(true), Some("main"), Some("side"), &json!([1, 5])));
    assert_eq!(git(&env, "show", json!({"index": true, "path": "a.txt"})).await.unwrap()["kind"], "conflicted");

    let e = git(&env, "mergeContinue", json!({})).await.unwrap_err();
    assert_eq!((e.code, reason(&e), &e.detail.as_ref().unwrap()["files"]), (ErrorCode::Conflict, "unresolved", &json!(["a.txt"])));
    let e = git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap_err();
    assert_eq!((e.code, reason(&e), &e.detail.as_ref().unwrap()["lines"]), (ErrorCode::Conflict, "markers_left", &json!([1, 5])));
    // One marker forgotten is still a marker; a heading underlined with equals signs is not.
    std::fs::write(dir.join("a.txt"), "both\ntwo\n>>>>>>> side\n").unwrap();
    assert_eq!(reason(&git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap_err()), "markers_left");
    std::fs::write(dir.join("a.txt"), "both\n=======\ntwo\n").unwrap();
    let v = git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap();
    assert_eq!(v["files"][0]["conflicted"], false);
    assert_eq!(reason(&git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap_err()), "not_conflicted");
    let c = git(&env, "conflicts", json!({"path": "a.txt"})).await.unwrap();
    assert_eq!((c["conflicted"].as_bool(), c["ours"]["kind"].as_str()), (Some(false), Some("missing")));

    assert_eq!(git(&env, "mergeState", json!({})).await.unwrap()["canContinue"], true);
    let v = git(&env, "mergeContinue", json!({})).await.unwrap();
    assert_eq!((v["done"].as_bool(), v["state"]["state"].is_null()), (Some(true), true));
    let info = git(&env, "commitInfo", json!({"rev": "HEAD"})).await.unwrap();
    assert_eq!((info["sha"].clone(), info["parents"].as_array().unwrap().len(), info["subject"].as_str()), (v["sha"].clone(), 2, Some("Merge branch 'side'")));
    assert_eq!(info["body"], "", "git's own notes about the conflict stay out of the message");
}

#[tokio::test]
async fn a_merge_can_be_forced_through_named_or_cancelled() {
    let (env, dir, _t) = clash();
    try_sh(&dir, &["merge", "side"]);
    std::fs::write(dir.join("keep.txt"), "mine\n").unwrap();
    for (op, args) in [("switchBranch", json!({"branch": "side"})), ("stash", json!({"action": "save"})), ("pull", json!({}))] {
        let e = git(&env, op, args).await.unwrap_err();
        assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["state"]), ("in_progress", &json!("merge")), "{op}");
    }
    let v = git(&env, "mergeAbort", json!({})).await.unwrap();
    assert_eq!((v["aborted"].as_str(), read(&dir, "a.txt").as_str(), read(&dir, "keep.txt").as_str()), (Some("merge"), "main\ntwo\n", "mine\n"));
    assert_eq!(v["files"].as_array().unwrap().len(), 1);
    // A file about conflict markers may keep them.
    try_sh(&dir, &["merge", "side"]);
    git(&env, "resolve", json!({"path": "a.txt", "force": true})).await.unwrap();
    assert!(read(&dir, "a.txt").contains("<<<<<<<"));
    git(&env, "mergeContinue", json!({"message": "Bring side in\n\nWith a body"})).await.unwrap();
    let info = git(&env, "commitInfo", json!({"rev": "HEAD"})).await.unwrap();
    assert_eq!((info["subject"].as_str(), info["body"].as_str(), info["parents"].as_array().unwrap().len()), (Some("Bring side in"), Some("With a body"), 2));
}

#[tokio::test]
async fn a_file_deleted_on_one_side_can_be_settled_either_way() {
    let (env, dir, _t) = repo();
    std::fs::write(dir.join("b.txt"), "b\n").unwrap();
    sh(&dir, &["add", "-A"]);
    sh(&dir, &["commit", "-qm", "b"]);
    sh(&dir, &["checkout", "-q", "-b", "side"]);
    sh(&dir, &["rm", "-q", "a.txt", "b.txt"]);
    sh(&dir, &["commit", "-qm", "gone"]);
    sh(&dir, &["checkout", "-q", "main"]);
    std::fs::write(dir.join("a.txt"), "main\n").unwrap();
    std::fs::write(dir.join("b.txt"), "main\n").unwrap();
    sh(&dir, &["commit", "-qam", "edits"]);
    try_sh(&dir, &["merge", "side"]);
    let c = git(&env, "conflicts", json!({"path": "a.txt"})).await.unwrap();
    assert_eq!((c["ours"]["text"].as_str(), c["theirs"]["kind"].as_str(), &c["markers"]), (Some("main\n"), Some("missing"), &json!([])));
    std::fs::remove_file(dir.join("a.txt")).unwrap();
    git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap();
    git(&env, "resolve", json!({"path": "b.txt"})).await.unwrap();
    git(&env, "mergeContinue", json!({})).await.unwrap();
    assert!(!dir.join("a.txt").exists());
    assert_eq!(git(&env, "show", json!({"rev": "HEAD", "path": "a.txt"})).await.unwrap()["kind"], "missing");
    assert_eq!(git(&env, "show", json!({"rev": "HEAD", "path": "b.txt"})).await.unwrap()["text"], "main\n");
}

#[tokio::test]
async fn a_rebase_stops_at_each_clash_and_can_go_back() {
    let (env, dir, _t) = clash();
    sh(&dir, &["checkout", "-q", "side"]);
    std::fs::write(dir.join("a.txt"), "side again\ntwo\n").unwrap();
    sh(&dir, &["commit", "-qam", "side again"]);
    let tip = commit_id_of(&dir);
    try_sh(&dir, &["rebase", "main"]);
    let st = git(&env, "mergeState", json!({})).await.unwrap();
    assert_eq!((st["state"].as_str(), st["branch"].as_str(), st["onto"]["name"].as_str(), st["incoming"]["subject"].as_str()), (Some("rebase"), Some("side"), Some("main"), Some("side edit")));
    // Git's sides are the other way round in a rebase; the names say whose is whose.
    assert_eq!((st["ours"].as_str(), st["theirs"].as_str(), st["step"].as_u64(), st["steps"].as_u64()), (Some("main"), Some("side"), Some(1), Some(2)));
    let e = git(&env, "mergeContinue", json!({"message": "no"})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::InvalidInput);
    std::fs::write(dir.join("a.txt"), "settled\ntwo\n").unwrap();
    git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap();
    let v = git(&env, "mergeContinue", json!({})).await.unwrap();
    assert_eq!((v["done"].as_bool(), &v["state"]["conflicts"], v["state"]["step"].as_u64()), (Some(false), &json!(["a.txt"]), Some(2)));
    let v = git(&env, "mergeAbort", json!({})).await.unwrap();
    assert_eq!((v["aborted"].as_str(), v["branch"].as_str(), v["head"].as_str()), (Some("rebase"), Some("side"), Some(tip.as_str())));

    try_sh(&dir, &["rebase", "main"]);
    for text in ["one way\n", "or another\n"] {
        std::fs::write(dir.join("a.txt"), text).unwrap();
        git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap();
        git(&env, "mergeContinue", json!({})).await.unwrap();
    }
    assert!(git(&env, "mergeState", json!({})).await.unwrap()["state"].is_null());
    let log = git(&env, "log", json!({"since": "main"})).await.unwrap();
    assert_eq!(log["commits"].as_array().unwrap().iter().map(|c| c["subject"].as_str().unwrap()).collect::<Vec<_>>(), ["side again", "side edit"]);
}

fn commit_id_of(dir: &Path) -> String {
    git_ok(dir, &[s("rev-parse"), s("HEAD")]).unwrap().stdout.trim().to_string()
}

#[tokio::test]
async fn cherry_pick_and_revert() {
    let (env, dir, _t) = clash();
    try_sh(&dir, &["cherry-pick", "side"]);
    let st = git(&env, "mergeState", json!({})).await.unwrap();
    assert_eq!((st["state"].as_str(), st["branch"].as_str(), st["incoming"]["subject"].as_str()), (Some("cherryPick"), Some("main"), Some("side edit")));
    std::fs::write(dir.join("a.txt"), "picked\ntwo\n").unwrap();
    git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap();
    assert_eq!(git(&env, "mergeContinue", json!({})).await.unwrap()["done"], true);
    assert_eq!(git(&env, "log", json!({"limit": 1})).await.unwrap()["commits"][0]["subject"], "side edit");

    try_sh(&dir, &["revert", "HEAD~1"]);
    assert_eq!(git(&env, "mergeState", json!({})).await.unwrap()["state"], "revert");
    // Settled so that nothing is left of it: git cannot make a commit of nothing.
    std::fs::write(dir.join("a.txt"), "picked\ntwo\n").unwrap();
    git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap();
    assert_eq!(reason(&git(&env, "mergeContinue", json!({})).await.unwrap_err()), "nothing_to_commit");
    assert_eq!(git(&env, "mergeAbort", json!({})).await.unwrap()["clean"], true);
    for op in ["mergeAbort", "mergeContinue"] {
        let e = git(&env, op, json!({})).await.unwrap_err();
        assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, "nothing_in_progress"), "{op}");
    }
}

/// The state lives in a worktree's own git folder, not the main one's.
#[tokio::test]
async fn a_merge_in_a_worktree_is_that_worktrees() {
    let (env, _dir, _t) = clash();
    let w = git(&env, "worktreeAdd", json!({"branch": "tree", "base": "main"})).await.unwrap();
    let path = PathBuf::from(w["path"].as_str().unwrap());
    try_sh(&path, &["merge", "side"]);
    assert_eq!(git(&env, "mergeState", json!({"repo": path})).await.unwrap()["state"], "merge");
    assert!(git(&env, "mergeState", json!({})).await.unwrap()["state"].is_null());
}

/// Files in the git folder are read for ids and names only: whatever else they hold is not passed on.
#[tokio::test]
async fn state_files_give_away_nothing_else() {
    let (env, dir, _t) = clash();
    std::fs::write(dir.join(".git/MERGE_HEAD"), "secret words\n").unwrap();
    std::fs::create_dir_all(dir.join(".git/rebase-merge")).unwrap();
    std::fs::write(dir.join(".git/rebase-merge/head-name"), "refs/heads/secret words\n").unwrap();
    std::fs::write(dir.join(".git/rebase-merge/onto"), "secret words\n").unwrap();
    std::fs::write(dir.join(".git/rebase-merge/msgnum"), "secret words\n").unwrap();
    let st = git(&env, "mergeState", json!({})).await.unwrap();
    assert_eq!(st["state"], "rebase");
    assert!(!st.to_string().contains("secret"), "{st}");
}

#[tokio::test]
async fn markers_of_another_size_and_bad_input() {
    let (env, dir, _t) = clash();
    std::fs::write(dir.join(".gitattributes"), "a.txt conflict-marker-size=12\n").unwrap();
    try_sh(&dir, &["merge", "side"]);
    assert!(read(&dir, "a.txt").starts_with("<<<<<<<<<<<< "));
    let e = git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap_err();
    assert_eq!(e.detail.unwrap()["lines"], json!([1, 5]));
    for op in ["conflicts", "resolve"] {
        for bad in [json!({}), json!({"path": "../a.txt"}), json!({"path": "-A"}), json!({"path": "/etc/passwd"})] {
            assert_eq!(git(&env, op, bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{op} {bad}");
        }
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc", dir.join("out")).unwrap();
        for op in ["conflicts", "resolve"] { assert_eq!(git(&env, op, json!({"path": "out/hosts"})).await.unwrap_err().code, ErrorCode::Forbidden, "{op}"); }
    }
    for op in ["resolve", "mergeAbort", "mergeContinue", "mergeSkip"] {
        let e = call_cap(&env, &GitCap, Some("dev.x"), "w", op, json!({"path": "a.txt"}), json!({"roots": ["${workspace}"]})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{op}");
    }
    assert_eq!(GitCap.op_side_effect("mergeAbort"), SideEffect::Destructive);
    assert_eq!(GitCap.op_side_effect("mergeSkip"), SideEffect::Destructive);
    assert_eq!(GitCap.op_side_effect("mergeContinue"), SideEffect::Local);
    assert_eq!(GitCap.op_side_effect("resolve"), SideEffect::Local);
}

/// `keepConflicts` leaves a clash to be settled. Without it a merge undoes itself, as it always did.
#[tokio::test]
async fn a_merge_keeps_its_conflicts_only_when_asked() {
    let (env, dir, _t) = clash();
    let before = commit_id_of(&dir);
    let e = git(&env, "merge", json!({"branch": "side"})).await.unwrap_err();
    assert_eq!((e.code, &e.detail.as_ref().unwrap()["conflicts"], read(&dir, "a.txt").as_str()), (ErrorCode::Conflict, &json!(["a.txt"]), "main\ntwo\n"));
    assert!(git(&env, "mergeState", json!({})).await.unwrap()["state"].is_null());

    // Changes that have nothing to do with it stay, and come through a cancel too.
    std::fs::write(dir.join("mine.txt"), "mine\n").unwrap();
    let v = git(&env, "merge", json!({"branch": "side", "keepConflicts": true})).await.unwrap();
    assert_eq!((&v["conflicts"], v["into"].as_str(), v["merged"].as_str(), v["sha"].as_str(), v["upToDate"].as_bool()), (&json!(["a.txt"]), Some("main"), Some("side"), Some(before.as_str()), Some(false)));
    assert_eq!((v["state"]["state"].as_str(), v["state"]["ours"].as_str(), v["state"]["theirs"].as_str()), (Some("merge"), Some("main"), Some("side")));
    assert_eq!(read(&dir, "a.txt"), "<<<<<<< HEAD\nmain\n=======\nside\n>>>>>>> side\ntwo\n");
    assert_eq!(reason(&git(&env, "merge", json!({"branch": "side", "keepConflicts": true})).await.unwrap_err()), "in_progress");
    git(&env, "mergeAbort", json!({})).await.unwrap();
    assert_eq!((read(&dir, "a.txt").as_str(), read(&dir, "mine.txt").as_str()), ("main\ntwo\n", "mine\n"));

    git(&env, "merge", json!({"branch": "side", "keepConflicts": true, "message": "Take side in"})).await.unwrap();
    std::fs::write(dir.join("a.txt"), "both\ntwo\n").unwrap();
    git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap();
    assert_eq!(git(&env, "mergeContinue", json!({})).await.unwrap()["done"], true);
    let log = git(&env, "log", json!({"limit": 1})).await.unwrap();
    assert_eq!((log["commits"][0]["subject"].as_str(), log["commits"][0]["parents"].as_array().unwrap().len()), (Some("Take side in"), 2));
    let v = git(&env, "merge", json!({"branch": "side", "keepConflicts": true})).await.unwrap();
    assert_eq!((&v["conflicts"], v["upToDate"].as_bool(), v["state"].is_null()), (&json!([]), Some(true), true));
}

#[tokio::test]
async fn a_merge_that_keeps_conflicts_refuses_what_would_lose_work() {
    let (env, dir, _t) = clash();
    let keep = |branch: &str| json!({"branch": branch, "keepConflicts": true});
    // An edit of the same file, a new file, and one git ignores, which git itself would write over.
    std::fs::write(dir.join("a.txt"), "not committed\n").unwrap();
    let e = git(&env, "merge", keep("side")).await.unwrap_err();
    assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["files"]), ("would_overwrite", &json!(["a.txt"])));
    assert_eq!(read(&dir, "a.txt"), "not committed\n");
    sh(&dir, &["checkout", "-q", "--", "a.txt"]);
    sh(&dir, &["checkout", "-q", "-b", "adds", "HEAD~1"]);
    std::fs::write(dir.join("new.txt"), "theirs\n").unwrap();
    sh(&dir, &["add", "-A"]);
    sh(&dir, &["commit", "-qm", "adds"]);
    sh(&dir, &["checkout", "-q", "main"]);
    for ignored in [false, true] {
        std::fs::write(dir.join(".git/info/exclude"), if ignored { "new.txt\n" } else { "" }).unwrap();
        std::fs::write(dir.join("new.txt"), "mine\n").unwrap();
        let e = git(&env, "merge", keep("adds")).await.unwrap_err();
        assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["files"]), ("would_overwrite", &json!(["new.txt"])), "ignored: {ignored}");
        assert_eq!(read(&dir, "new.txt"), "mine\n");
    }
    std::fs::remove_file(dir.join("new.txt")).unwrap();
    // A hook that says no leaves nothing half done.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let hook = dir.join(".git/hooks/pre-merge-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\necho not today >&2\nexit 1\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        let e = git(&env, "merge", keep("adds")).await.unwrap_err();
        assert!(e.message.contains("not today"), "{}", e.message);
        let st = git(&env, "status", json!({})).await.unwrap();
        assert_eq!((st["clean"].as_bool(), git(&env, "mergeState", json!({})).await.unwrap()["state"].is_null()), (Some(true), true));
        std::fs::remove_file(&hook).unwrap();
    }
    sh(&dir, &["checkout", "-q", "--orphan", "alone"]);
    sh(&dir, &["commit", "-qm", "alone"]);
    assert_eq!(reason(&git(&env, "merge", keep("main")).await.unwrap_err()), "unrelated");
    sh(&dir, &["checkout", "-q", "main"]);
    assert_eq!(reason(&git(&env, "merge", keep("nope")).await.unwrap_err()), "no_such_branch");
    for bad in ["main", "--abort", "HEAD~1", ""] { assert_eq!(git(&env, "merge", keep(bad)).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad:?}"); }
    sh(&dir, &["checkout", "-q", "--detach"]);
    assert_eq!(reason(&git(&env, "merge", keep("side")).await.unwrap_err()), "detached");
    let e = call_cap(&env, &GitCap, Some("dev.x"), "w", "merge", keep("side"), json!({"roots": ["${workspace}"]})).await.unwrap_err();
    assert_eq!(e.code, ErrorCode::Forbidden);
}

#[tokio::test]
async fn a_commit_of_a_rebase_can_be_skipped() {
    let (env, dir, _t) = clash();
    sh(&dir, &["checkout", "-q", "side"]);
    std::fs::write(dir.join("b.txt"), "b\n").unwrap();
    sh(&dir, &["add", "-A"]);
    sh(&dir, &["commit", "-qm", "adds b"]);
    try_sh(&dir, &["rebase", "main"]);
    let v = git(&env, "mergeSkip", json!({})).await.unwrap();
    assert_eq!((v["done"].as_bool(), v["skipped"]["subject"].as_str(), v["state"]["state"].is_null()), (Some(true), Some("side edit"), true));
    assert_eq!((read(&dir, "a.txt").as_str(), read(&dir, "b.txt").as_str()), ("main\ntwo\n", "b\n"));
    sh(&dir, &["checkout", "-q", "main"]);
    assert_eq!(reason(&git(&env, "mergeSkip", json!({})).await.unwrap_err()), "nothing_in_progress");
    sh(&dir, &["checkout", "-q", "-b", "other", "HEAD~1"]);
    std::fs::write(dir.join("a.txt"), "other\ntwo\n").unwrap();
    sh(&dir, &["commit", "-qam", "other edit"]);
    try_sh(&dir, &["cherry-pick", "main"]);
    assert_eq!(git(&env, "mergeSkip", json!({})).await.unwrap()["done"], true);
    git(&env, "merge", json!({"branch": "main", "keepConflicts": true})).await.unwrap();
    assert_eq!(reason(&git(&env, "mergeSkip", json!({})).await.unwrap_err()), "unsupported");
}

/// What is read after every change must not hold the lock that the next press needs. `git diff` does: it writes the index
/// again when a file was only touched.
#[tokio::test]
async fn looking_at_a_stopped_merge_leaves_the_index_alone() {
    let (env, dir, _t) = clash();
    std::fs::write(dir.join("b.txt"), "b\n").unwrap();
    sh(&dir, &["add", "b.txt"]);
    sh(&dir, &["commit", "-qm", "b"]);
    try_sh(&dir, &["merge", "side"]);
    let long_ago = std::time::SystemTime::now() - Duration::from_secs(600);
    std::fs::File::options().write(true).open(dir.join("b.txt")).unwrap().set_modified(long_ago).unwrap();
    std::fs::File::options().write(true).open(dir.join(".git/index")).unwrap().set_modified(long_ago).unwrap();
    assert_eq!(git(&env, "mergeState", json!({})).await.unwrap()["conflicts"], json!(["a.txt"]));
    assert_eq!(std::fs::metadata(dir.join(".git/index")).unwrap().modified().unwrap(), long_ago);
}

/// Another git command that is just finishing is waited for. One that never lets go is said, and nothing was changed.
#[tokio::test(flavor = "multi_thread")]
async fn a_press_waits_a_moment_for_another_git_command() {
    let (env, dir, _t) = clash();
    try_sh(&dir, &["merge", "side"]);
    std::fs::write(dir.join("a.txt"), "both\ntwo\n").unwrap();
    let lock = dir.join(".git/index.lock");
    std::fs::write(&lock, "").unwrap();
    let e = git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap_err();
    assert!(e.message.contains("index.lock"), "{e:?}");
    assert_eq!(git(&env, "mergeState", json!({})).await.unwrap()["conflicts"], json!(["a.txt"]));
    let held = lock.clone();
    let other = std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(250)); std::fs::remove_file(held).unwrap(); });
    assert_eq!(git(&env, "resolve", json!({"path": "a.txt"})).await.unwrap()["files"][0]["conflicted"], false);
    other.join().unwrap();
}
