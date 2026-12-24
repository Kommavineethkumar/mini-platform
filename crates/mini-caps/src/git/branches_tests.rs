//! `switchBranch` and `stash` against real repositories, each refusal included.
use super::tests::{git, reason, repo, sh};
use super::*;
use crate::testutil::*;

fn read(dir: &Path, name: &str) -> String {
    std::fs::read_to_string(dir.join(name)).unwrap()
}

/// `repo()` with a branch `side` that changes `a.txt` and adds `side.txt`; `main` is checked out.
fn two_branches() -> (std::sync::Arc<FakeEnv>, PathBuf, tempfile::TempDir) {
    let (env, dir, t) = repo();
    sh(&dir, &["checkout", "-q", "-b", "side"]);
    std::fs::write(dir.join("a.txt"), "side\n").unwrap();
    std::fs::write(dir.join("side.txt"), "side\n").unwrap();
    sh(&dir, &["add", "-A"]);
    sh(&dir, &["commit", "-qm", "side"]);
    sh(&dir, &["checkout", "-q", "main"]);
    (env, dir, t)
}

#[tokio::test]
async fn switching_carries_changes_that_do_not_clash() {
    let (env, dir, _t) = two_branches();
    std::fs::write(dir.join("mine.txt"), "untracked\n").unwrap();
    let v = git(&env, "switchBranch", json!({"branch": "side"})).await.unwrap();
    assert_eq!(v["branch"], "side");
    assert_eq!(v["switched"], json!({"from": "main", "to": "side", "created": false, "upstream": null}));
    assert_eq!((read(&dir, "a.txt").as_str(), read(&dir, "mine.txt").as_str()), ("side\n", "untracked\n"));
    // Where it already is, nothing happens; a new branch takes the changes along.
    std::fs::write(dir.join("a.txt"), "changed\n").unwrap();
    assert_eq!(git(&env, "switchBranch", json!({"branch": "side"})).await.unwrap()["branch"], "side");
    let v = git(&env, "switchBranch", json!({"branch": "feat/new", "create": true})).await.unwrap();
    assert_eq!((v["branch"].as_str(), v["switched"]["created"].as_bool(), v["upstream"].is_null()), (Some("feat/new"), Some(true), true));
    assert_eq!(read(&dir, "a.txt"), "changed\n");
}

#[tokio::test]
async fn switching_never_overwrites_what_is_only_on_disk() {
    let (env, dir, _t) = two_branches();
    // A changed file, a new file, and a file git ignores (which git itself would write over without a word).
    std::fs::write(dir.join("a.txt"), "my change\n").unwrap();
    let e = git(&env, "switchBranch", json!({"branch": "side"})).await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, "would_overwrite"));
    assert_eq!(e.detail.as_ref().unwrap()["files"], json!(["a.txt"]));
    assert!(e.message.contains("a.txt"), "{}", e.message);
    sh(&dir, &["checkout", "-q", "--", "a.txt"]);

    std::fs::write(dir.join("side.txt"), "my own\n").unwrap();
    let e = git(&env, "switchBranch", json!({"branch": "side"})).await.unwrap_err();
    assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["files"]), ("would_overwrite", &json!(["side.txt"])));
    std::fs::write(dir.join(".git/info/exclude"), "side.txt\n").unwrap();
    let e = git(&env, "switchBranch", json!({"branch": "side"})).await.unwrap_err();
    assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["files"]), ("would_overwrite", &json!(["side.txt"])));
    assert_eq!(read(&dir, "side.txt"), "my own\n");
    let st = git(&env, "status", json!({})).await.unwrap();
    assert_eq!((st["branch"].as_str(), st["clean"].as_bool()), (Some("main"), Some(true)));
}

#[tokio::test]
async fn switching_refuses_with_a_reason() {
    let (env, dir, _t) = two_branches();
    let at = |args: Value| { let env = env.clone(); async move { let e = git(&env, "switchBranch", args).await.unwrap_err(); (e.code, reason(&e).to_string(), e.detail.unwrap_or_default()) } };
    assert_eq!(at(json!({"branch": "nope"})).await.1, "no_such_branch");
    assert_eq!(at(json!({"branch": "side", "create": true})).await.1, "branch_exists");
    assert_eq!(at(json!({"branch": "new", "create": true, "from": "nope"})).await.1, "no_such_revision");
    for bad in [json!({"branch": "side", "from": "main"}), json!({"branch": "--detach"}), json!({"branch": "a..b"}), json!({"branch": "x", "create": true, "from": "--orphan"}), json!({})] {
        assert_eq!(at(bad.clone()).await.0, ErrorCode::InvalidInput, "{bad}");
    }
    // A tag or a commit is no branch.
    sh(&dir, &["tag", "v1"]);
    assert_eq!(at(json!({"branch": "v1"})).await.1, "no_such_branch");
    git(&env, "worktreeAdd", json!({"branch": "side", "newBranch": false})).await.unwrap();
    let (_, r, d) = at(json!({"branch": "side"})).await;
    assert_eq!(r, "in_other_worktree");
    assert!(d["path"].as_str().unwrap().ends_with("side"));
    let ro = call_cap(&env, &GitCap, Some("dev.x"), "w", "switchBranch", json!({"branch": "side"}), json!({"roots": ["${workspace}"]})).await.unwrap_err();
    assert_eq!(ro.code, ErrorCode::Forbidden);
    assert_eq!(GitCap.op_side_effect("switchBranch"), SideEffect::Local);
    assert_eq!(git(&env, "status", json!({})).await.unwrap()["branch"], "main");
}

#[tokio::test]
async fn commits_on_no_branch_are_not_left_behind() {
    let (env, dir, _t) = two_branches();
    sh(&dir, &["checkout", "-q", "--detach"]);
    // Nothing made here yet: free to go.
    git(&env, "switchBranch", json!({"branch": "main"})).await.unwrap();
    sh(&dir, &["checkout", "-q", "--detach"]);
    sh(&dir, &["commit", "-q", "--allow-empty", "-m", "loose"]);
    for args in [json!({"branch": "main"}), json!({"branch": "other", "create": true, "from": "main"})] {
        let e = git(&env, "switchBranch", args).await.unwrap_err();
        assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["count"]), ("commits_not_on_branch", &json!(1)));
    }
    let v = git(&env, "switchBranch", json!({"branch": "kept", "create": true})).await.unwrap();
    assert!(v["switched"]["from"].is_null());
    assert_eq!(git(&env, "log", json!({"limit": 1})).await.unwrap()["commits"][0]["subject"], "loose");
    git(&env, "switchBranch", json!({"branch": "main"})).await.unwrap();
}

#[tokio::test]
async fn a_branch_from_a_remote_one_follows_it() {
    let (env, dir, t) = two_branches();
    let copy = t.path().canonicalize().unwrap().join("copy");
    sh(&dir, &["clone", "-q", dir.to_str().unwrap(), copy.to_str().unwrap()]);
    *env.workspace.lock().unwrap() = Some(copy.clone());
    // Even where the person turned following off for new branches.
    sh(&copy, &["config", "branch.autoSetupMerge", "false"]);
    let e = git(&env, "switchBranch", json!({"branch": "side"})).await.unwrap_err();
    assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["remotes"]), ("no_such_branch", &json!(["origin/side"])));
    let v = git(&env, "switchBranch", json!({"branch": "side", "create": true, "from": "origin/side"})).await.unwrap();
    assert_eq!((v["upstream"].as_str(), v["switched"]["upstream"].as_str(), v["ahead"].as_i64()), (Some("origin/side"), Some("origin/side"), Some(0)));
    // From a local branch or a commit it follows nothing, whatever the setting.
    sh(&copy, &["config", "branch.autoSetupMerge", "always"]);
    let v = git(&env, "switchBranch", json!({"branch": "third", "create": true, "from": "side"})).await.unwrap();
    assert!(v["upstream"].is_null());
    let v = git(&env, "switchBranch", json!({"branch": "fourth", "create": true, "from": "HEAD~1"})).await.unwrap();
    assert_eq!((v["branch"].as_str(), read(&copy, "a.txt").as_str()), (Some("fourth"), "one\ntwo\n"));
}

#[tokio::test]
async fn changes_are_put_aside_and_brought_back() {
    let (env, dir, _t) = repo();
    std::fs::write(dir.join("a.txt"), "staged\n").unwrap();
    sh(&dir, &["add", "a.txt"]);
    std::fs::write(dir.join("a.txt"), "staged\nand not\n").unwrap();
    std::fs::write(dir.join("new.txt"), "new\n").unwrap();
    // `%gd` prints dates under this setting; the entries must still be numbered.
    sh(&dir, &["config", "log.date", "iso"]);
    let v = git(&env, "stash", json!({"action": "save", "message": "before: lunch"})).await.unwrap();
    assert_eq!((v["clean"].as_bool(), v["stash"]["ref"].as_str(), v["stash"]["message"].as_str(), v["stash"]["branch"].as_str()), (Some(true), Some("stash@{0}"), Some("before: lunch"), Some("main")));
    assert!(!dir.join("new.txt").exists());
    // Nothing left to put aside is an answer.
    assert!(git(&env, "stash", json!({"action": "save"})).await.unwrap()["stash"].is_null());
    // What is in it can be looked at like a commit.
    let sha = v["stash"]["sha"].as_str().unwrap().to_string();
    assert_eq!(git(&env, "commitInfo", json!({"rev": sha})).await.unwrap()["files"][0]["path"], "a.txt");
    assert_eq!(git(&env, "commitInfo", json!({"rev": format!("{sha}^3")})).await.unwrap()["files"][0]["path"], "new.txt");

    let v = git(&env, "stash", json!({"action": "restore"})).await.unwrap();
    assert_eq!(v["restored"], json!({"sha": sha, "conflicts": [], "kept": false}));
    assert_eq!((read(&dir, "a.txt").as_str(), read(&dir, "new.txt").as_str()), ("staged\nand not\n", "new\n"));
    let a = v["files"].as_array().unwrap().iter().find(|f| f["path"] == "a.txt").unwrap();
    assert_eq!((a["staged"].as_bool(), a["unstaged"].as_bool()), (Some(true), Some(true)), "what was staged is staged again");
    assert_eq!(git(&env, "stash", json!({"action": "list"})).await.unwrap()["stashes"], json!([]));
}

#[tokio::test]
async fn an_entry_is_found_by_its_id_whatever_its_number() {
    let (env, dir, _t) = repo();
    let mut ids = Vec::new();
    for text in ["first\n", "second\n", "third\n"] {
        std::fs::write(dir.join("a.txt"), text).unwrap();
        ids.push(git(&env, "stash", json!({"action": "save", "message": text.trim()})).await.unwrap()["stash"]["sha"].as_str().unwrap().to_string());
    }
    let v = git(&env, "stash", json!({"action": "drop", "ref": ids[1]})).await.unwrap();
    assert_eq!((v["dropped"]["message"].as_str(), v["stashes"].as_array().unwrap().len()), (Some("second"), 2));
    assert_eq!(reason(&git(&env, "stash", json!({"action": "drop", "ref": ids[1]})).await.unwrap_err()), "no_such_stash");
    let v = git(&env, "stash", json!({"action": "restore", "ref": ids[0], "keep": true})).await.unwrap();
    assert_eq!((read(&dir, "a.txt").as_str(), v["restored"]["kept"].as_bool()), ("first\n", Some(true)));
    sh(&dir, &["checkout", "-q", "--", "a.txt"]);
    // A drop can be taken back while git still has the commit; any other commit is not an entry.
    let v = git(&env, "stash", json!({"action": "restore", "ref": ids[1]})).await.unwrap();
    assert_eq!((read(&dir, "a.txt").as_str(), v["restored"]["kept"].as_bool()), ("second\n", Some(false)));
    let head = git(&env, "log", json!({"limit": 1})).await.unwrap()["commits"][0]["sha"].clone();
    assert_eq!(reason(&git(&env, "stash", json!({"action": "restore", "ref": head})).await.unwrap_err()), "no_such_stash");
    assert_eq!(git(&env, "stash", json!({"action": "list"})).await.unwrap()["stashes"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn bringing_back_never_overwrites_and_keeps_the_entry_on_a_clash() {
    let (env, dir, _t) = repo();
    std::fs::write(dir.join("a.txt"), "aside\ntwo\n").unwrap();
    std::fs::write(dir.join("new.txt"), "aside\n").unwrap();
    git(&env, "stash", json!({"action": "save"})).await.unwrap();
    // The untracked file has come back: nothing at all is changed, not even the tracked one.
    std::fs::write(dir.join("new.txt"), "newer\n").unwrap();
    let e = git(&env, "stash", json!({"action": "restore"})).await.unwrap_err();
    assert_eq!((e.code, reason(&e), &e.detail.as_ref().unwrap()["files"]), (ErrorCode::Conflict, "would_overwrite", &json!(["new.txt"])));
    assert_eq!((read(&dir, "a.txt").as_str(), read(&dir, "new.txt").as_str()), ("one\ntwo\n", "newer\n"));
    std::fs::remove_file(dir.join("new.txt")).unwrap();
    // A tracked file with other changes.
    std::fs::write(dir.join("a.txt"), "other\ntwo\n").unwrap();
    let e = git(&env, "stash", json!({"action": "restore"})).await.unwrap_err();
    assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["files"]), ("would_overwrite", &json!(["a.txt"])));
    assert_eq!(read(&dir, "a.txt"), "other\ntwo\n");
    assert!(!dir.join("new.txt").exists());
    // The branch moved on: the changes come back with a clash to settle, and the entry stays.
    sh(&dir, &["commit", "-qam", "other"]);
    let v = git(&env, "stash", json!({"action": "restore"})).await.unwrap();
    assert_eq!((&v["restored"]["conflicts"], v["restored"]["kept"].as_bool()), (&json!(["a.txt"]), Some(true)));
    assert!(read(&dir, "a.txt").contains("<<<<<<<"));
    assert_eq!(git(&env, "stash", json!({"action": "list"})).await.unwrap()["stashes"].as_array().unwrap().len(), 1);
    // Until it is settled, nothing that would mix with it.
    for (op, args) in [("stash", json!({"action": "save"})), ("stash", json!({"action": "restore"})), ("switchBranch", json!({"branch": "x", "create": true}))] {
        assert_eq!(reason(&git(&env, op, args).await.unwrap_err()), "unresolved", "{op}");
    }
}

/// A file that was new when it was put aside, and is here again as one git ignores: git would replace it silently.
#[tokio::test]
async fn bringing_back_never_replaces_an_ignored_file() {
    let (env, dir, _t) = repo();
    std::fs::write(dir.join("new.txt"), "aside\n").unwrap();
    sh(&dir, &["add", "new.txt"]);
    git(&env, "stash", json!({"action": "save"})).await.unwrap();
    std::fs::write(dir.join(".git/info/exclude"), "new.txt\n").unwrap();
    std::fs::write(dir.join("new.txt"), "local\n").unwrap();
    let e = git(&env, "stash", json!({"action": "restore"})).await.unwrap_err();
    assert_eq!((reason(&e), &e.detail.as_ref().unwrap()["files"]), ("would_overwrite", &json!(["new.txt"])));
    assert_eq!(read(&dir, "new.txt"), "local\n");
    // Staged changes elsewhere are not in the way.
    std::fs::remove_file(dir.join("new.txt")).unwrap();
    std::fs::write(dir.join("a.txt"), "staged\n").unwrap();
    sh(&dir, &["add", "a.txt"]);
    git(&env, "stash", json!({"action": "restore"})).await.unwrap();
    assert_eq!((read(&dir, "new.txt").as_str(), read(&dir, "a.txt").as_str()), ("aside\n", "staged\n"));
}

/// Staged changes that no longer fit the index come back unstaged instead of not at all.
#[tokio::test]
async fn staged_changes_that_no_longer_fit_come_back_unstaged() {
    let (env, dir, _t) = repo();
    let text: String = (0..20).map(|n| format!("{n}\n")).collect();
    std::fs::write(dir.join("a.txt"), &text).unwrap();
    sh(&dir, &["commit", "-qam", "lines"]);
    std::fs::write(dir.join("a.txt"), text.replace("10\n", "ten\n")).unwrap();
    sh(&dir, &["add", "a.txt"]);
    // Staged one thing, then went back on it in the work tree.
    std::fs::write(dir.join("a.txt"), text.replace("2\n", "two\n")).unwrap();
    git(&env, "stash", json!({"action": "save"})).await.unwrap();
    std::fs::write(dir.join("a.txt"), text.replace("10\n", "X\n")).unwrap();
    sh(&dir, &["commit", "-qam", "moved on"]);
    let v = git(&env, "stash", json!({"action": "restore"})).await.unwrap();
    assert_eq!(v["restored"]["conflicts"], json!([]));
    assert!(read(&dir, "a.txt").contains("two\n") && read(&dir, "a.txt").contains("X\n"), "{}", read(&dir, "a.txt"));
    assert_eq!(v["files"][0]["staged"], false);
}

/// A repository inside this one is nobody's to put aside: git leaves it out, and it must still be there afterwards.
#[tokio::test]
async fn a_repository_inside_stays_where_it_is() {
    let (env, dir, _t) = repo();
    std::fs::create_dir_all(dir.join("inner")).unwrap();
    sh(&dir.join("inner"), &["init", "-q"]);
    std::fs::write(dir.join("inner/x.txt"), "x\n").unwrap();
    assert!(git(&env, "stash", json!({"action": "save"})).await.unwrap()["stash"].is_null(), "nothing else changed");
    std::fs::write(dir.join("a.txt"), "changed\n").unwrap();
    assert_eq!(git(&env, "stash", json!({"action": "save"})).await.unwrap()["stash"]["ref"], "stash@{0}");
    assert_eq!(read(&dir, "inner/x.txt"), "x\n");
    git(&env, "stash", json!({"action": "restore"})).await.unwrap();
    assert_eq!((read(&dir, "a.txt").as_str(), read(&dir, "inner/x.txt").as_str()), ("changed\n", "x\n"));
}

#[tokio::test]
async fn stash_refuses_with_a_reason() {
    let (env, dir, _t) = repo();
    for bad in [json!({}), json!({"action": "clear"}), json!({"action": "drop"}), json!({"action": "drop", "ref": "--all"}), json!({"action": "restore", "ref": "main"}), json!({"action": "save", "message": "a\nb"}), json!({"action": "save", "message": "x".repeat(501)})] {
        assert_eq!(git(&env, "stash", bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
    let e = git(&env, "stash", json!({"action": "restore"})).await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::NotFound, "no_such_stash"));
    assert_eq!(reason(&git(&env, "stash", json!({"action": "drop", "ref": "stash@{3}"})).await.unwrap_err()), "no_such_stash");
    for action in ["save", "restore", "drop"] {
        let e = call_cap(&env, &GitCap, Some("dev.x"), "w", "stash", json!({"action": action, "ref": "stash@{0}"}), json!({"roots": ["${workspace}"]})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{action}");
    }
    assert_eq!(GitCap.op_side_effect("stash"), SideEffect::Destructive);
    // A message that looks like an option is a message.
    std::fs::write(dir.join("a.txt"), "x\n").unwrap();
    assert_eq!(git(&env, "stash", json!({"action": "save", "message": "--all"})).await.unwrap()["stash"]["message"], "--all");
    let fresh = dir.join("fresh");
    std::fs::create_dir_all(&fresh).unwrap();
    sh(&fresh, &["init", "-q", "-b", "main"]);
    std::fs::write(fresh.join("a.txt"), "x\n").unwrap();
    assert_eq!(reason(&git(&env, "stash", json!({"repo": fresh, "action": "save"})).await.unwrap_err()), "no_commits");
    // A branch without a commit can be left for a new one.
    assert_eq!(git(&env, "switchBranch", json!({"repo": fresh, "branch": "trunk", "create": true})).await.unwrap()["branch"], "trunk");
}

#[tokio::test]
async fn only_a_merged_branch_is_deleted() {
    let (env, dir, _t) = two_branches();
    let e = git(&env, "branchDelete", json!({"branch": "side"})).await.unwrap_err();
    assert_eq!((e.code, reason(&e), e.detail.as_ref().unwrap()["count"].as_u64()), (ErrorCode::Conflict, "not_merged", Some(1)));
    // The remote has a copy: the commits are safe, and still in no other branch.
    sh(&dir, &["update-ref", "refs/remotes/origin/side", "side"]);
    sh(&dir, &["remote", "add", "origin", "https://example.com/x.git"]);
    assert_eq!(reason(&git(&env, "branchDelete", json!({"branch": "side"})).await.unwrap_err()), "not_merged");
    assert_eq!(reason(&git(&env, "branchDelete", json!({"branch": "main"})).await.unwrap_err()), "branch_open");
    assert_eq!(reason(&git(&env, "branchDelete", json!({"branch": "nope"})).await.unwrap_err()), "no_such_branch");
    for bad in ["--all", "", "a..b"] { assert_eq!(git(&env, "branchDelete", json!({"branch": bad})).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad:?}"); }

    // Merged into a branch that is not the open one: nothing is lost either.
    sh(&dir, &["checkout", "-q", "-b", "other"]);
    sh(&dir, &["checkout", "-q", "-b", "whole"]);
    sh(&dir, &["merge", "-q", "side"]);
    sh(&dir, &["checkout", "-q", "main"]);
    let v = git(&env, "branchDelete", json!({"branch": "side"})).await.unwrap();
    assert_eq!((v["deleted"].as_str(), v["in"].as_str(), v["sha"].as_str().map(str::len)), (Some("side"), Some("whole"), Some(40)));
    assert_eq!(reason(&git(&env, "branchDelete", json!({"branch": "side"})).await.unwrap_err()), "no_such_branch");

    git(&env, "worktreeAdd", json!({"branch": "tree", "base": "main"})).await.unwrap();
    assert_eq!(reason(&git(&env, "branchDelete", json!({"branch": "tree"})).await.unwrap_err()), "in_other_worktree");
    let e = call_cap(&env, &GitCap, Some("dev.x"), "w", "branchDelete", json!({"branch": "other"}), json!({"roots": ["${workspace}"]})).await.unwrap_err();
    assert_eq!((e.code, GitCap.op_side_effect("branchDelete")), (ErrorCode::Forbidden, SideEffect::Destructive));
}

#[tokio::test]
async fn branches_say_more_when_asked() {
    let (env, dir, _t) = two_branches();
    sh(&dir, &["branch", "old"]);
    let plain = git(&env, "branches", json!({})).await.unwrap();
    assert!(plain["branches"][0].get("merged").is_none(), "{plain}");
    sh(&dir, &["remote", "add", "origin", "https://example.com/x.git"]);
    sh(&dir, &["update-ref", "refs/remotes/origin/side", "main"]);
    sh(&dir, &["branch", "-q", "--set-upstream-to=origin/side", "side"]);
    sh(&dir, &["update-ref", "refs/remotes/origin/old", "side"]);
    sh(&dir, &["branch", "-q", "--set-upstream-to=origin/old", "old"]);
    sh(&dir, &["branch", "lost"]);
    sh(&dir, &["config", "branch.lost.remote", "origin"]);
    sh(&dir, &["config", "branch.lost.merge", "refs/heads/lost"]);
    let v = git(&env, "branches", json!({"details": true, "remote": true})).await.unwrap();
    let of = |name: &str| v["branches"].as_array().unwrap().iter().find(|b| b["name"] == name).unwrap().clone();
    let said = |name: &str| { let b = of(name); (b["ahead"].as_u64(), b["behind"].as_u64(), b["gone"].as_bool(), b["merged"].as_bool()) };
    assert_eq!(said("side"), (Some(1), Some(0), Some(false), Some(false)));
    assert_eq!(said("old"), (Some(0), Some(1), Some(false), Some(true)));
    assert_eq!(said("lost"), (Some(0), Some(0), Some(true), Some(true)));
    assert_eq!(said("main").3, Some(false), "the open one is not offered for deletion");
    assert!(of("origin/old").get("merged").is_none());
}
