use super::tests::{git, reason, repo, sh};
use super::*;
use crate::testutil::*;
use std::sync::Arc;

fn read(dir: &Path, args: &[&str]) -> String {
    let out = Command::new("git").arg("-C").arg(dir).args(args).output().unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim_end().to_string()
}
fn head(dir: &Path) -> String { read(dir, &["rev-parse", "HEAD"]) }

/// Two commits, so that there is something to go back to.
fn two() -> (Arc<FakeEnv>, PathBuf, tempfile::TempDir) {
    let (env, dir, tmp) = repo();
    std::fs::write(dir.join("b.txt"), "b\n").unwrap();
    sh(&dir, &["add", "b.txt"]);
    sh(&dir, &["commit", "-q", "-m", "second\n\nwith a reason"]);
    (env, dir, tmp)
}

#[tokio::test]
async fn amend_takes_the_named_files_and_leaves_what_is_staged() {
    let (env, dir, _tmp) = two();
    let first = read(&dir, &["rev-parse", "HEAD~1"]);
    std::fs::write(dir.join("a.txt"), "one\nTWO\n").unwrap();
    std::fs::write(dir.join("c.txt"), "c\n").unwrap();
    sh(&dir, &["add", "c.txt"]);
    let was = head(&dir);
    let v = git(&env, "amend", json!({"head": was, "paths": ["a.txt"], "message": "second, better"})).await.unwrap();
    assert_eq!((v["was"].as_str(), v["commit"]["subject"].as_str(), v["commit"]["sha"].as_str()), (Some(was.as_str()), Some("second, better"), Some(head(&dir).as_str())));
    assert_eq!(read(&dir, &["rev-parse", "HEAD~1"]), first, "it took the last commit's place");
    assert_eq!(read(&dir, &["show", "--format=", "--name-only", "HEAD"]), "a.txt\nb.txt");
    assert_eq!(read(&dir, &["status", "--porcelain"]), "A  c.txt");
}

#[tokio::test]
async fn amend_with_only_a_message_takes_nothing_else() {
    let (env, dir, _tmp) = two();
    std::fs::write(dir.join("a.txt"), "x\n").unwrap();
    sh(&dir, &["add", "a.txt"]);
    git(&env, "amend", json!({"head": head(&dir), "message": "new words"})).await.unwrap();
    assert_eq!(read(&dir, &["log", "-1", "--format=%B"]), "new words");
    assert_eq!(read(&dir, &["status", "--porcelain"]), "M  a.txt");
    // Everything staged, and the message as it was.
    git(&env, "amend", json!({"head": head(&dir), "staged": true})).await.unwrap();
    assert_eq!(read(&dir, &["log", "-1", "--format=%B"]), "new words");
    assert_eq!(read(&dir, &["status", "--porcelain"]), "");
}

#[tokio::test]
async fn uncommit_keeps_files_and_the_staged_version() {
    let (env, dir, _tmp) = two();
    let first = read(&dir, &["rev-parse", "HEAD~1"]);
    std::fs::write(dir.join("b.txt"), "b\nmore\n").unwrap();
    let was = head(&dir);
    let dry = git(&env, "uncommit", json!({"head": was, "dryRun": true})).await.unwrap();
    assert_eq!((dry["uncommitted"]["message"].as_str(), head(&dir)), (Some("second\n\nwith a reason"), was.clone()));
    let v = git(&env, "uncommit", json!({"head": was})).await.unwrap();
    assert_eq!((head(&dir), v["head"].as_str()), (first.clone(), Some(first.as_str())));
    assert_eq!(read(&dir, &["status", "--porcelain"]), "AM b.txt");
    assert_eq!((read(&dir, &["show", ":b.txt"]), std::fs::read_to_string(dir.join("b.txt")).unwrap()), ("b".into(), "b\nmore\n".into()));
}

#[tokio::test]
async fn the_first_commit_can_be_taken_back_too() {
    let (env, dir, _tmp) = repo();
    let v = git(&env, "uncommit", json!({"head": head(&dir)})).await.unwrap();
    assert_eq!((v["head"].as_str(), v["branch"].as_str()), (None, Some("main")));
    assert_eq!(read(&dir, &["status", "--porcelain"]), "A  a.txt");
}

#[tokio::test]
async fn a_commit_that_was_sent_or_moved_is_left_alone() {
    let (env, dir, tmp) = two();
    let first = read(&dir, &["rev-parse", "HEAD~1"]);
    for op in ["amend", "uncommit"] {
        let e = git(&env, op, json!({"head": first, "message": "x"})).await.unwrap_err();
        assert_eq!((e.code, reason(&e)), (ErrorCode::Conflict, "head_moved"), "{op}");
        assert_eq!(git(&env, op, json!({"head": "HEAD", "message": "x"})).await.unwrap_err().code, ErrorCode::InvalidInput);
        assert!(git(&env, op, json!({"message": "x"})).await.is_err());
    }
    let far = tmp.path().join("far.git");
    sh(&dir, &["clone", "-q", "--bare", ".", far.to_str().unwrap()]);
    sh(&dir, &["remote", "add", "origin", far.to_str().unwrap()]);
    sh(&dir, &["fetch", "-q", "origin"]);
    let was = head(&dir);
    for op in ["amend", "uncommit"] {
        for dry in [true, false] {
            let e = git(&env, op, json!({"head": was, "message": "x", "dryRun": dry})).await.unwrap_err();
            assert_eq!((reason(&e), e.detail.as_ref().unwrap()["on"].as_str()), ("already_sent", Some("origin/main")), "{op}");
        }
    }
    assert_eq!(head(&dir), was);
    // One more commit on top is only here.
    sh(&dir, &["commit", "-q", "--allow-empty", "-m", "third"]);
    git(&env, "uncommit", json!({"head": head(&dir)})).await.unwrap();
    assert_eq!(head(&dir), was);
}

#[tokio::test]
async fn a_merge_is_not_taken_back_and_nothing_happens_in_the_middle_of_one() {
    let (env, dir, _tmp) = two();
    sh(&dir, &["checkout", "-q", "-b", "side", "HEAD~1"]);
    std::fs::write(dir.join("a.txt"), "side\n").unwrap();
    sh(&dir, &["commit", "-q", "-am", "side"]);
    sh(&dir, &["checkout", "-q", "main"]);
    sh(&dir, &["merge", "-q", "--no-ff", "--no-commit", "side"]);
    for op in ["amend", "uncommit"] {
        assert_eq!(reason(&git(&env, op, json!({"head": head(&dir), "message": "x"})).await.unwrap_err()), "in_progress", "{op}");
    }
    sh(&dir, &["commit", "-q", "-m", "merged"]);
    assert_eq!(reason(&git(&env, "uncommit", json!({"head": head(&dir)})).await.unwrap_err()), "merge_commit");
    // Its words can still be changed, and it stays a merge.
    let v = git(&env, "amend", json!({"head": head(&dir), "message": "merged side"})).await.unwrap();
    assert_eq!(v["commit"]["parents"].as_array().map(Vec::len), Some(2));
}

#[tokio::test]
async fn amend_says_when_nothing_would_be_left_and_what_a_hook_said() {
    let (env, dir, _tmp) = two();
    std::fs::remove_file(dir.join("b.txt")).unwrap();
    let e = git(&env, "amend", json!({"head": head(&dir), "paths": ["b.txt"], "message": "x"})).await.unwrap_err();
    assert_eq!(reason(&e), "nothing_to_commit", "{e:?}");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let hook = dir.join(".git/hooks/pre-commit");
        std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
        std::fs::write(&hook, "#!/bin/sh\necho 'no tabs please' >&2\nexit 1\n").unwrap();
        std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        let was = head(&dir);
        let e = git(&env, "amend", json!({"head": was, "message": "x"})).await.unwrap_err();
        assert!(e.detail.as_ref().unwrap()["stderr"].as_str().unwrap().contains("no tabs please"));
        assert_eq!(head(&dir), was);
    }
}

#[tokio::test]
async fn reading_access_is_not_enough() {
    let (env, dir, _tmp) = two();
    for op in ["amend", "uncommit"] {
        let r = call_cap(&env, &GitCap, Some("dev.mini.agent"), "local:ws_1", op, json!({"head": head(&dir), "message": "x"}), json!({"roots": ["${workspace}"], "mode": "r"})).await;
        assert!(r.is_err(), "{op}");
    }
}
