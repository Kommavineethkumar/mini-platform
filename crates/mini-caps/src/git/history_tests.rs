//! `show`, `commitInfo`, `blame`, `log` with its filters and `diff` between commits, against real repositories.
use super::tests::{git, reason, repo, sh};
use super::*;
use crate::testutil::*;

fn commit_all(dir: &Path, message: &str) {
    sh(dir, &["add", "-A"]);
    sh(dir, &["commit", "-qm", message]);
}

fn write(dir: &Path, name: &str, text: impl AsRef<[u8]>) {
    let p = dir.join(name);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, text).unwrap();
}

#[tokio::test]
async fn show_gives_the_text_of_a_revision_and_of_the_index() {
    let (env, dir, _t) = repo();
    write(&dir, "a.txt", "staged\n");
    sh(&dir, &["add", "a.txt"]);
    write(&dir, "a.txt", "on disk\n");
    let v = git(&env, "show", json!({"rev": "HEAD", "path": "./a.txt"})).await.unwrap();
    assert_eq!((v["kind"].as_str(), v["text"].as_str(), v["size"].as_u64(), v["path"].as_str()), (Some("text"), Some("one\ntwo\n"), Some(8), Some("a.txt")));
    assert_eq!(v["sha"].as_str().unwrap().len(), 40);
    let v = git(&env, "show", json!({"index": true, "path": "a.txt"})).await.unwrap();
    assert_eq!((v["text"].as_str(), v["index"].as_bool(), v["sha"].is_null()), (Some("staged\n"), Some(true), true));
}

#[tokio::test]
async fn show_answers_what_is_not_text() {
    let (env, dir, _t) = repo();
    write(&dir, "p.bin", b"\x89PNG\0\x01");
    write(&dir, "latin.txt", b"caf\xe9\n");
    write(&dir, "big.txt", vec![b'x'; history::MAX_TEXT as usize + 1]);
    write(&dir, "edge.txt", vec![b'x'; history::MAX_TEXT as usize]);
    write(&dir, "sub/deep.txt", "d");
    write(&dir, "empty", "");
    commit_all(&dir, "kinds");
    for (path, kind) in [("p.bin", "binary"), ("latin.txt", "binary"), ("big.txt", "too_large"), ("edge.txt", "text"), ("sub", "folder"), ("nope.txt", "missing"), ("empty", "text"), (".git/config", "missing")] {
        let v = git(&env, "show", json!({"rev": "HEAD", "path": path})).await.unwrap();
        assert_eq!(v["kind"], kind, "{path}");
        assert_eq!(v["text"].is_null(), kind != "text", "{path}");
    }
    let v = git(&env, "show", json!({"rev": "HEAD", "path": "big.txt"})).await.unwrap();
    assert_eq!(v["size"], history::MAX_TEXT + 1);
    assert_eq!(git(&env, "show", json!({"rev": "HEAD~1", "path": "p.bin"})).await.unwrap()["kind"], "missing");
    // A file that was there when what is a file today was a folder.
    std::fs::remove_dir_all(dir.join("sub")).unwrap();
    write(&dir, "sub", "now a file");
    commit_all(&dir, "sub is a file");
    assert_eq!(git(&env, "show", json!({"rev": "HEAD~1", "path": "sub/deep.txt"})).await.unwrap()["text"], "d");
}

#[tokio::test]
async fn show_refuses_bad_input_and_says_when_a_revision_is_gone() {
    let (env, dir, _t) = repo();
    for bad in [json!({"path": "a.txt"}), json!({"path": "a.txt", "rev": "HEAD", "index": true}), json!({"rev": "HEAD"}), json!({"rev": "HEAD", "path": "../x"}), json!({"rev": "HEAD", "path": "/etc/passwd"}), json!({"rev": "HEAD", "path": "."}), json!({"rev": "HEAD", "path": ":(top)a.txt"}), json!({"rev": "--textconv", "path": "a.txt"}), json!({"rev": "HEAD:a.txt", "path": "a.txt"})] {
        assert_eq!(git(&env, "show", bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
    let e = git(&env, "show", json!({"rev": "abc1234", "path": "a.txt"})).await.unwrap_err();
    assert_eq!((e.code, reason(&e)), (ErrorCode::NotFound, "no_such_revision"));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc", dir.join("out")).unwrap();
        assert_eq!(git(&env, "show", json!({"rev": "HEAD", "path": "out/hosts"})).await.unwrap_err().code, ErrorCode::Forbidden);
    }
    // Before the first commit nothing has a version yet.
    let fresh = dir.join("fresh");
    std::fs::create_dir_all(&fresh).unwrap();
    sh(&fresh, &["init", "-q", "-b", "main"]);
    let v = git(&env, "show", json!({"repo": fresh, "rev": "HEAD", "path": "a.txt"})).await.unwrap();
    assert_eq!((v["kind"].as_str(), v["sha"].is_null()), (Some("missing"), true));
}

#[tokio::test]
async fn commit_info_has_the_whole_message_its_refs_and_files() {
    let (env, dir, _t) = repo();
    write(&dir, "b.txt", "1\n2\n3\n4\n5\n");
    commit_all(&dir, "Add b");
    sh(&dir, &["mv", "b.txt", "c.txt"]);
    write(&dir, "a.txt", "one\nTWO\nthree\n");
    write(&dir, "n.bin", b"\0\0");
    sh(&dir, &["add", "-A"]);
    sh(&dir, &["commit", "-qm", "Rename b, and more", "-m", "First paragraph.\n\nSecond, with a trailer:\nRefs: #12"]);
    sh(&dir, &["tag", "v1"]);
    let v = git(&env, "commitInfo", json!({"rev": "HEAD"})).await.unwrap();
    assert_eq!(v["subject"], "Rename b, and more");
    assert_eq!(v["body"], "First paragraph.\n\nSecond, with a trailer:\nRefs: #12");
    assert_eq!((v["author"].as_str(), v["committerEmail"].as_str()), (Some("T"), Some("t@example.com")));
    assert_eq!(v["parents"].as_array().unwrap().len(), 1);
    assert_eq!(v["refs"], json!([{"name": "main", "kind": "branch", "current": true}, {"name": "v1", "kind": "tag", "current": false}]));
    assert_eq!((v["additions"].as_u64(), v["deletions"].as_u64(), v["fileCount"].as_u64(), v["truncated"].as_bool()), (Some(2), Some(1), Some(3), Some(false)));
    let file = |p: &str| v["files"].as_array().unwrap().iter().find(|f| f["path"] == p).unwrap().clone();
    assert_eq!((file("c.txt")["status"].as_str(), file("c.txt")["oldPath"].as_str()), (Some("renamed"), Some("b.txt")));
    assert_eq!((file("n.bin")["status"].as_str(), file("n.bin")["binary"].as_bool()), (Some("added"), Some(true)));
    assert_eq!(file("a.txt")["additions"], 2);
    // A first commit has no parent: everything in it was added.
    let root = git(&env, "commitInfo", json!({"rev": "HEAD~2"})).await.unwrap();
    assert_eq!(root["parents"], json!([]));
    assert_eq!(root["files"], json!([{"path": "a.txt", "oldPath": null, "additions": 2, "deletions": 0, "binary": false, "status": "added"}]));
    assert_eq!(reason(&git(&env, "commitInfo", json!({"rev": "nope"})).await.unwrap_err()), "no_such_revision");
    assert_eq!(git(&env, "commitInfo", json!({})).await.unwrap_err().code, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn a_merge_is_compared_with_its_first_parent() {
    let (env, dir, _t) = repo();
    sh(&dir, &["checkout", "-q", "-b", "side"]);
    write(&dir, "side.txt", "s\n");
    commit_all(&dir, "side");
    sh(&dir, &["checkout", "-q", "main"]);
    write(&dir, "main.txt", "m\n");
    commit_all(&dir, "main");
    sh(&dir, &["merge", "-q", "--no-edit", "side"]);
    let v = git(&env, "commitInfo", json!({"rev": "HEAD"})).await.unwrap();
    assert_eq!(v["parents"].as_array().unwrap().len(), 2);
    assert_eq!(v["files"].as_array().unwrap().iter().map(|f| f["path"].as_str().unwrap()).collect::<Vec<_>>(), ["side.txt"]);
    let d = git(&env, "diff", json!({"commit": "HEAD"})).await.unwrap();
    assert!(d["patch"].as_str().unwrap().contains("side.txt") && !d["patch"].as_str().unwrap().contains("main.txt"));
    assert_eq!(d["base"], v["parents"][0]);
}

#[tokio::test]
async fn diff_between_commits_and_of_one_commit() {
    let (env, dir, _t) = repo();
    write(&dir, "b.txt", "1\n2\n3\n4\n5\n6\n");
    commit_all(&dir, "b");
    sh(&dir, &["mv", "b.txt", "c.txt"]);
    write(&dir, "c.txt", "1\n2\n3\n4\n5\nsix\n");
    write(&dir, "a.txt", "one\nTWO\n");
    commit_all(&dir, "c");
    // Never of what is only on disk.
    write(&dir, "a.txt", "not committed\n");

    let d = git(&env, "diff", json!({"commit": "HEAD", "paths": ["c.txt"]})).await.unwrap();
    assert_eq!(d["files"].as_array().unwrap().len(), 1);
    assert_eq!((d["files"][0]["oldPath"].as_str(), d["additions"].as_u64(), d["commit"].as_str()), (Some("b.txt"), Some(1), Some("HEAD")));
    assert!(d["patch"].as_str().unwrap().contains("rename from b.txt"), "{d}");
    let d = git(&env, "diff", json!({"base": "HEAD~2", "to": "HEAD", "paths": ["a.txt"]})).await.unwrap();
    assert!(d["patch"].as_str().unwrap().contains("+TWO") && !d["patch"].as_str().unwrap().contains("not committed"));
    assert_eq!((d["base"].as_str(), d["to"].as_str(), d["patchHash"].as_str().map(str::len)), (Some("HEAD~2"), Some("HEAD"), Some(64)));
    let back = git(&env, "diff", json!({"base": "HEAD", "to": "HEAD~2", "stat": true})).await.unwrap();
    assert!(back["patch"].is_null() && back["files"].as_array().unwrap().iter().any(|f| f["path"] == "c.txt" && f["additions"] == 0));
    let first = git(&env, "diff", json!({"commit": "HEAD~2"})).await.unwrap();
    assert!(first["patch"].as_str().unwrap().contains("new file mode") && first["base"].is_null());

    for bad in [json!({"to": "HEAD"}), json!({"commit": "HEAD", "base": "HEAD"}), json!({"commit": "HEAD", "to": "HEAD"}), json!({"commit": "HEAD", "staged": true}), json!({"base": "HEAD", "to": "HEAD", "includeUntracked": true}), json!({"commit": "--output=x"}), json!({"base": "HEAD", "to": "HEAD..x"})] {
        assert_eq!(git(&env, "diff", bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
    assert_eq!(git(&env, "diff", json!({"commit": "nope"})).await.unwrap_err().code, ErrorCode::NotFound);
}

#[tokio::test]
async fn diff_from_where_two_branches_parted() {
    let (env, dir, _t) = repo();
    write(&dir, "gone.txt", "g\n");
    commit_all(&dir, "both");
    let parted = env_rev(&dir, "HEAD");
    sh(&dir, &["checkout", "-q", "-b", "side"]);
    write(&dir, "side.txt", "s\n");
    std::fs::remove_file(dir.join("gone.txt")).unwrap();
    commit_all(&dir, "side");
    sh(&dir, &["checkout", "-q", "main"]);
    write(&dir, "main.txt", "m\n");
    commit_all(&dir, "main moves on");
    sh(&dir, &["checkout", "-q", "side"]);
    let files = |v: &Value| v["files"].as_array().unwrap().iter().map(|f| format!("{} {}", f["path"].as_str().unwrap(), f["status"].as_str().unwrap())).collect::<Vec<_>>();
    let d = git(&env, "diff", json!({"base": "main", "to": "side"})).await.unwrap();
    assert_eq!((files(&d), d["base"].as_str()), (vec![s("gone.txt deleted"), s("main.txt deleted"), s("side.txt added")], Some("main")));
    let d = git(&env, "diff", json!({"base": "main", "to": "side", "mergeBase": true})).await.unwrap();
    assert_eq!((files(&d), d["base"].as_str()), (vec![s("gone.txt deleted"), s("side.txt added")], Some(parted.as_str())));
    // The same against the files as they are, new ones included.
    write(&dir, "a.txt", "one\n2\n");
    write(&dir, "new.txt", "n\n");
    let d = git(&env, "diff", json!({"base": "main", "mergeBase": true, "includeUntracked": true, "stat": true})).await.unwrap();
    assert_eq!((files(&d), d["base"].as_str()), (vec![s("a.txt modified"), s("gone.txt deleted"), s("side.txt added"), s("new.txt added")], Some(parted.as_str())));
    for bad in [json!({"mergeBase": true}), json!({"commit": "HEAD", "mergeBase": true}), json!({"mergeBase": true, "to": "HEAD"})] {
        assert_eq!(git(&env, "diff", bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
    sh(&dir, &["stash", "-qu"]);
    sh(&dir, &["checkout", "-q", "--orphan", "alone"]);
    sh(&dir, &["commit", "-q", "-m", "alone"]);
    for args in [json!({"base": "main", "mergeBase": true}), json!({"base": "main", "to": "alone", "mergeBase": true})] {
        assert_eq!(reason(&git(&env, "diff", args.clone()).await.unwrap_err()), "no_common_commit", "{args}");
    }
    assert_eq!(reason(&git(&env, "diff", json!({"base": "nope", "mergeBase": true})).await.unwrap_err()), "no_such_revision");
}
fn env_rev(dir: &Path, rev: &str) -> String {
    let out = std::process::Command::new("git").arg("-C").arg(dir).args(["rev-parse", rev]).output().unwrap();
    String::from_utf8(out.stdout).unwrap().trim().to_string()
}

/// The work-tree diff keeps the fields it had, and only those.
#[tokio::test]
async fn a_work_tree_diff_has_no_new_fields() {
    let (env, dir, _t) = repo();
    write(&dir, "a.txt", "one\n2\n");
    for args in [json!({}), json!({"staged": true}), json!({"base": "HEAD"}), json!({"to": null, "commit": null})] {
        let d = git(&env, "diff", args.clone()).await.unwrap();
        let mut keys: Vec<&str> = d.as_object().unwrap().keys().map(String::as_str).collect();
        keys.sort_unstable();
        assert_eq!(keys, ["additions", "base", "deletions", "files", "patch", "patchHash", "staged", "truncated"], "{args}");
    }
}

#[tokio::test]
async fn log_follows_a_file_pages_and_searches() {
    let (env, dir, _t) = repo();
    write(&dir, "a.txt", "one\ntwo\nthree\nfour\n");
    commit_all(&dir, "Fix the [door] (100%)");
    std::fs::create_dir_all(dir.join("src")).unwrap();
    sh(&dir, &["mv", "a.txt", "src/new name.txt"]);
    commit_all(&dir, "move");
    write(&dir, "other.txt", "x");
    commit_all(&dir, "other");
    write(&dir, "src/new name.txt", "one\ntwo\nthree\nfour\nfive\n");
    sh(&dir, &["-c", "user.name=Ada L.", "commit", "-qam", "five"]);
    let subjects = |v: &Value| v["commits"].as_array().unwrap().iter().map(|c| c["subject"].as_str().unwrap().to_string()).collect::<Vec<_>>();
    let log = git(&env, "log", json!({"paths": ["src/new name.txt"]})).await.unwrap();
    assert_eq!(subjects(&log), ["five", "move"]);
    assert!(log["commits"][0].get("path").is_none());
    let log = git(&env, "log", json!({"paths": ["src/new name.txt"], "follow": true})).await.unwrap();
    assert_eq!(subjects(&log), ["five", "move", "Fix the [door] (100%)", "first"]);
    assert_eq!(log["commits"].as_array().unwrap().iter().map(|c| c["path"].as_str().unwrap()).collect::<Vec<_>>(), ["src/new name.txt", "src/new name.txt", "a.txt", "a.txt"]);
    assert_eq!(log["commits"][1]["oldPath"], "a.txt");
    // Each version can be read by the name it had.
    let old = &log["commits"][3];
    assert_eq!(git(&env, "show", json!({"rev": old["sha"], "path": old["path"]})).await.unwrap()["text"], "one\ntwo\n");

    assert_eq!(subjects(&git(&env, "log", json!({"limit": 2, "skip": 1})).await.unwrap()), ["other", "move"]);
    assert_eq!(subjects(&git(&env, "log", json!({"skip": 99})).await.unwrap()), Vec::<String>::new());
    // Text, not a pattern, in any case.
    assert_eq!(subjects(&git(&env, "log", json!({"search": "THE [DOOR] ("})).await.unwrap()), ["Fix the [door] (100%)"]);
    assert_eq!(subjects(&git(&env, "log", json!({"search": "f.ve"})).await.unwrap()), Vec::<String>::new());
    assert_eq!(subjects(&git(&env, "log", json!({"author": "ada l."})).await.unwrap()), ["five"]);
    assert_eq!(subjects(&git(&env, "log", json!({"author": "ada", "search": "move"})).await.unwrap()), Vec::<String>::new());
    for bad in [json!({"follow": true}), json!({"follow": true, "paths": ["a", "b"]}), json!({"search": "a\nb"}), json!({"author": "x".repeat(201)}), json!({"skip": -1})] {
        assert_eq!(git(&env, "log", bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
}

/// git passes over a commit it skips, or that does not match, without looking at its files, so it never sees a rename there:
/// pages of a renamed file were of other files' commits, and a search ended at the rename.
#[tokio::test]
async fn a_followed_log_pages_and_searches_through_renames() {
    let (env, dir, _t) = repo();
    let body = |n: usize| format!("{}line {n}\n", "the same\n".repeat(20));
    write(&dir, "a.txt", body(0));
    commit_all(&dir, "Zero, with the word pear");
    for n in 1..5 {
        write(&dir, "a.txt", body(n));
        commit_all(&dir, &format!("Old {n}"));
        write(&dir, "other.txt", format!("{n}"));
        commit_all(&dir, &format!("Another file {n}, pear"));
    }
    sh(&dir, &["mv", "a.txt", "b.txt"]);
    commit_all(&dir, "Rename");
    for n in 5..9 {
        write(&dir, "b.txt", body(n));
        sh(&dir, &["add", "-A"]);
        sh(&dir, &["-c", "user.name=Ada L.", "commit", "-qm", &format!("New {n}\n\nAbout a pear, further down."), "--allow-empty"]);
        write(&dir, "other.txt", format!("{n}"));
        commit_all(&dir, &format!("Another file {n}"));
    }
    // A name that was used before for something else.
    write(&dir, "a.txt", "not the same file\n");
    commit_all(&dir, "A new a.txt");
    let log = |args: Value| { let env = env.clone(); async move { git(&env, "log", args).await.unwrap()["commits"].as_array().unwrap().clone() } };
    let all = log(json!({"paths": ["b.txt"], "follow": true})).await;
    let subject = |c: &Value| c["subject"].as_str().unwrap().to_string();
    assert_eq!(all.iter().map(subject).collect::<Vec<_>>(), ["New 8", "New 7", "New 6", "New 5", "Rename", "Old 4", "Old 3", "Old 2", "Old 1", "Zero, with the word pear", "first"]);
    // Whatever the size of the pages, together they are the whole list, each commit with its fields and names.
    for limit in 1..=6usize {
        let mut paged = Vec::new();
        for skip in (0..all.len() + limit).step_by(limit) {
            let page = log(json!({"paths": ["b.txt"], "follow": true, "limit": limit, "skip": skip})).await;
            assert_eq!(page.len(), limit.min(all.len().saturating_sub(skip)), "{limit} after {skip}");
            paged.extend(page);
        }
        assert_eq!(paged, all, "pages of {limit}");
    }
    let found = |args: Value| { let log = &log; async move { log(args).await.iter().map(|c| (c["subject"].as_str().unwrap().to_string(), c["path"].as_str().unwrap().to_string())).collect::<Vec<_>>() } };
    let pairs = |list: &[(&str, &str)]| list.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect::<Vec<_>>();
    assert_eq!(found(json!({"paths": ["b.txt"], "follow": true, "search": "PEAR"})).await, pairs(&[("New 8", "b.txt"), ("New 7", "b.txt"), ("New 6", "b.txt"), ("New 5", "b.txt"), ("Zero, with the word pear", "a.txt")]));
    assert_eq!(found(json!({"paths": ["b.txt"], "follow": true, "search": "old", "skip": 1, "limit": 2})).await, pairs(&[("Old 3", "a.txt"), ("Old 2", "a.txt")]));
    assert_eq!(found(json!({"paths": ["b.txt"], "follow": true, "author": "ada", "search": "new 6"})).await, pairs(&[("New 6", "b.txt")]));
    assert_eq!(found(json!({"paths": ["b.txt"], "follow": true, "search": "nowhere"})).await, pairs(&[]));
    assert_eq!(log(json!({"paths": ["b.txt"], "follow": true, "skip": 99})).await, Vec::<Value>::new());
    assert_eq!(log(json!({"paths": ["b.txt"], "follow": true, "skip": 5, "limit": 1, "ref": "HEAD~2"})).await[0]["subject"], "Old 4");
}

/// `since` without `ref` used to answer with nothing at all.
#[tokio::test]
async fn log_since_counts_from_the_branch_checked_out() {
    let (env, dir, _t) = repo();
    write(&dir, "b.txt", "b");
    commit_all(&dir, "second");
    for args in [json!({"since": "HEAD~1"}), json!({"since": "HEAD~1", "ref": "main"})] {
        let log = git(&env, "log", args.clone()).await.unwrap();
        assert_eq!(log["commits"].as_array().unwrap().iter().map(|c| c["subject"].as_str().unwrap()).collect::<Vec<_>>(), ["second"], "{args}");
    }
}

fn lines(v: &Value) -> Vec<(u64, u64, Option<String>)> {
    let subject = |sha: &str| v["commits"].as_array().unwrap().iter().find(|c| c["sha"] == sha).unwrap()["subject"].as_str().unwrap().to_string();
    v["ranges"].as_array().unwrap().iter().map(|r| (r["start"].as_u64().unwrap(), r["count"].as_u64().unwrap(), r["sha"].as_str().map(subject))).collect()
}

#[tokio::test]
async fn blame_groups_lines_by_commit() {
    let (env, dir, _t) = repo();
    write(&dir, "a.txt", "one\ntwo\nthree\nfour\n");
    commit_all(&dir, "more");
    sh(&dir, &["mv", "a.txt", "b.txt"]);
    commit_all(&dir, "move");
    write(&dir, "b.txt", "one\nTWO\nthree\nfour\n");
    sh(&dir, &["-c", "user.name=Ada", "commit", "-qam", "shout"]);
    write(&dir, "b.txt", "new\none\nTWO\nthree\nfour\n");
    let v = git(&env, "blame", json!({"path": "b.txt"})).await.unwrap();
    let own = |x: &str| Some(x.to_string());
    assert_eq!(v["state"], "ok");
    assert_eq!(lines(&v), vec![(1, 1, None), (2, 1, own("first")), (3, 1, own("shout")), (4, 2, own("more"))]);
    assert_eq!((v["ranges"][1]["path"].as_str(), v["ranges"][1]["origStart"].as_u64()), (Some("a.txt"), Some(1)));
    assert!(v["ranges"][2].get("path").is_none(), "said only where it differs");
    let shout = v["commits"].as_array().unwrap().iter().find(|c| c["subject"] == "shout").unwrap();
    assert_eq!((shout["author"].as_str(), shout["previous"]["path"].as_str()), (Some("Ada"), Some("b.txt")));
    assert!(shout["at"].as_i64().unwrap() > 1_600_000_000_000);
    // A part of it, a part past the end, and all of an older version.
    assert_eq!(lines(&git(&env, "blame", json!({"path": "b.txt", "startLine": 3, "endLine": 4})).await.unwrap()), vec![(3, 1, own("shout")), (4, 1, own("more"))]);
    assert_eq!(lines(&git(&env, "blame", json!({"path": "b.txt", "startLine": 5, "endLine": 400})).await.unwrap()), vec![(5, 1, own("more"))]);
    assert_eq!(lines(&git(&env, "blame", json!({"path": "b.txt", "startLine": 50, "endLine": 60})).await.unwrap()), vec![]);
    let old = git(&env, "blame", json!({"path": "b.txt", "rev": "HEAD~1"})).await.unwrap();
    assert_eq!(lines(&old), vec![(1, 2, own("first")), (3, 2, own("more"))]);
    assert_eq!(old["sha"].as_str().unwrap().len(), 40);
}

#[tokio::test]
async fn blame_lines_up_with_unsaved_text() {
    let (env, dir, _t) = repo();
    let text = "typed\none\nstill typing\ntwo\n";
    let v = git(&env, "blame", json!({"path": "a.txt", "text": text})).await.unwrap();
    let first = Some("first".to_string());
    assert_eq!(lines(&v), vec![(1, 1, None), (2, 1, first.clone()), (3, 1, None), (4, 1, first.clone())]);
    assert_eq!(std::fs::read_to_string(dir.join("a.txt")).unwrap(), "one\ntwo\n", "nothing was written");
    // Of a file that is gone from the disk but still open, and empty text.
    std::fs::remove_file(dir.join("a.txt")).unwrap();
    assert_eq!(lines(&git(&env, "blame", json!({"path": "a.txt", "text": "one\n"})).await.unwrap()), vec![(1, 1, first)]);
    assert_eq!(lines(&git(&env, "blame", json!({"path": "a.txt", "text": ""})).await.unwrap()), vec![]);
    assert_eq!(git(&env, "blame", json!({"path": "a.txt", "text": "x", "rev": "HEAD"})).await.unwrap_err().code, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn blame_answers_what_it_cannot_blame() {
    let (env, dir, _t) = repo();
    write(&dir, "p.bin", b"a\0b");
    write(&dir, "huge.txt", vec![b'\n'; 4 * 1024 * 1024 + 1]);
    commit_all(&dir, "files");
    write(&dir, "new.txt", "mine\n");
    write(&dir, "added.txt", "mine\n");
    sh(&dir, &["add", "added.txt"]);
    for (args, state) in [
        (json!({"path": "p.bin"}), "binary"),
        (json!({"path": "huge.txt"}), "too_large"),
        (json!({"path": "huge.txt", "rev": "HEAD"}), "too_large"),
        (json!({"path": "a.txt", "text": "x".repeat(4 * 1024 * 1024 + 1)}), "too_large"),
        (json!({"path": "new.txt"}), "untracked"),
        (json!({"path": "new.txt", "text": "mine too\n"}), "untracked"),
        (json!({"path": "nowhere.txt"}), "missing"),
        (json!({"path": "new.txt", "rev": "HEAD"}), "missing"),
        (json!({"path": ".git/config"}), "untracked"),
    ] {
        let v = git(&env, "blame", args.clone()).await.unwrap();
        assert_eq!((v["state"].as_str(), v["ranges"].as_array().map(Vec::len)), (Some(state), Some(0)), "{}", args["path"]);
    }
    assert_eq!(lines(&git(&env, "blame", json!({"path": "added.txt"})).await.unwrap()), vec![(1, 1, None)]);
    for bad in [json!({"path": "a.txt", "startLine": 0}), json!({"path": "a.txt", "startLine": 3, "endLine": 2}), json!({"path": "../a.txt"}), json!({"path": "a.txt", "rev": "--contents=/etc/passwd"}), json!({})] {
        assert_eq!(git(&env, "blame", bad.clone()).await.unwrap_err().code, ErrorCode::InvalidInput, "{bad}");
    }
    let fresh = dir.join("fresh");
    std::fs::create_dir_all(&fresh).unwrap();
    sh(&fresh, &["init", "-q", "-b", "main"]);
    write(&fresh, "a.txt", "x\n");
    assert_eq!(git(&env, "blame", json!({"repo": fresh, "path": "a.txt"})).await.unwrap()["state"], "untracked");
    assert_eq!(git(&env, "blame", json!({"repo": fresh, "path": "a.txt", "text": "y\n"})).await.unwrap()["state"], "untracked");
}

#[tokio::test]
async fn blame_honours_the_repositorys_ignore_list() {
    let (env, dir, _t) = repo();
    write(&dir, "a.txt", "  one\n  two\n");
    commit_all(&dir, "reindent");
    let first = Some("first".to_string());
    assert_eq!(lines(&git(&env, "blame", json!({"path": "a.txt"})).await.unwrap()), vec![(1, 2, Some("reindent".into()))]);
    assert_eq!(lines(&git(&env, "blame", json!({"path": "a.txt", "ignoreWhitespace": true})).await.unwrap()), vec![(1, 2, first.clone())]);
    // Configured but not there (a setting made for every repository): blame still works.
    sh(&dir, &["config", "blame.ignoreRevsFile", ".git-blame-ignore-revs"]);
    assert_eq!(lines(&git(&env, "blame", json!({"path": "a.txt"})).await.unwrap()), vec![(1, 2, Some("reindent".into()))]);
    let sha = git(&env, "log", json!({"limit": 1})).await.unwrap()["commits"][0]["sha"].as_str().unwrap().to_string();
    write(&dir, ".git-blame-ignore-revs", format!("# reindent\n{sha}\n"));
    assert_eq!(lines(&git(&env, "blame", json!({"path": "a.txt"})).await.unwrap()), vec![(1, 2, first)]);
}

/// A repository can name a program that turns a file into text for diffs; reading the past never starts it.
#[cfg(unix)]
#[tokio::test]
async fn reading_the_past_starts_no_program_of_the_repository() {
    let (env, dir, _t) = repo();
    let mark = dir.join("ran");
    sh(&dir, &["config", "diff.x.textconv", &format!("touch '{}'; cat", mark.display())]);
    sh(&dir, &["config", "diff.x.command", &format!("touch '{}'; true", mark.display())]);
    sh(&dir, &["config", "log.showSignature", "true"]);
    sh(&dir, &["config", "gpg.program", &mark.display().to_string()]);
    write(&dir, ".gitattributes", "*.txt diff=x\n");
    write(&dir, "a.txt", "one\n2\n");
    commit_all(&dir, "second");
    let _ = std::fs::remove_file(&mark);
    for (op, args) in [("show", json!({"rev": "HEAD", "path": "a.txt"})), ("commitInfo", json!({"rev": "HEAD"})), ("diff", json!({"commit": "HEAD"})), ("diff", json!({"base": "HEAD~1", "to": "HEAD", "paths": ["a.txt"]})), ("blame", json!({"path": "a.txt"})), ("log", json!({"paths": ["a.txt"], "follow": true}))] {
        git(&env, op, args.clone()).await.unwrap();
        assert!(!mark.exists(), "{op} {args}");
    }
}

#[tokio::test]
async fn looking_needs_no_write_access() {
    let (env, _dir, _t) = repo();
    for (op, args) in [("show", json!({"rev": "HEAD", "path": "a.txt"})), ("commitInfo", json!({"rev": "HEAD"})), ("blame", json!({"path": "a.txt"})), ("conflicts", json!({"path": "a.txt"})), ("mergeState", json!({})), ("stash", json!({"action": "list"}))] {
        call_cap(&env, &GitCap, Some("dev.x"), "w", op, args, json!({"roots": ["${workspace}"]})).await.unwrap_or_else(|e| panic!("{op}: {e}"));
    }
    for op in ["show", "commitInfo", "blame", "conflicts", "mergeState", "log", "diff"] {
        assert_eq!(GitCap.op_side_effect(op), SideEffect::None, "{op}");
    }
}
