//! `fetch`, `pull` and `pushBranch` against real remotes: bare repositories inside the roots, and a small web server for
//! the ones that cannot be reached or want a sign-in.
use super::tests::{git, reason, repo, sh};
use super::*;
use crate::testutil::*;
use std::io::{BufRead, BufReader};
use std::sync::Arc;

struct Two {
    env: Arc<FakeEnv>,
    /// The repository the calls are about, and another person's copy of it.
    mine: PathBuf,
    theirs: PathBuf,
    root: PathBuf,
    _tmp: tempfile::TempDir,
}

impl Two {
    async fn call(&self, op: &str, mut args: Value) -> MiniResult<Value> {
        args["repo"] = json!(self.mine);
        git(&self.env, op, args).await
    }

    async fn refused(&self, op: &str, args: Value) -> (ErrorCode, String, Value) {
        let e = self.call(op, args).await.unwrap_err();
        (e.code, reason(&e).to_string(), e.detail.unwrap_or_default())
    }

    fn commit(&self, dir: &Path, name: &str, text: &str) {
        std::fs::write(dir.join(name), text).unwrap();
        sh(dir, &["add", "-A"]);
        sh(dir, &["commit", "-qm", &format!("{name}: {}", text.trim())]);
    }

    /// Commit in the other copy and push it to the shared remote.
    fn they_push(&self, name: &str, text: &str) {
        self.commit(&self.theirs, name, text);
        sh(&self.theirs, &["push", "-q", "origin", "HEAD"]);
    }
}

/// `origin.git` (bare) with two clones next to it, all inside the workspace folder.
fn two() -> Two {
    let (env, mine, tmp) = repo();
    let root = mine.parent().unwrap().to_path_buf();
    let (origin, theirs) = (root.join("origin.git"), root.join("theirs"));
    sh(&root, &["init", "-q", "--bare", "-b", "main", origin.to_str().unwrap()]);
    sh(&mine, &["remote", "add", "origin", origin.to_str().unwrap()]);
    sh(&mine, &["push", "-q", "-u", "origin", "main"]);
    sh(&root, &["clone", "-q", origin.to_str().unwrap(), theirs.to_str().unwrap()]);
    *env.workspace.lock().unwrap() = Some(root.clone());
    Two { env, mine, theirs, root, _tmp: tmp }
}

#[tokio::test]
async fn fetch_says_what_is_new_and_touches_no_file() {
    let t = two();
    t.they_push("b.txt", "b\n");
    sh(&t.theirs, &["push", "-q", "origin", "HEAD:refs/heads/topic"]);
    let v = t.call("fetch", json!({})).await.unwrap();
    assert_eq!((v["behind"].as_i64(), v["ahead"].as_i64(), v["clean"].as_bool()), (Some(1), Some(0), Some(true)));
    let new: Vec<(&str, bool)> = v["fetched"]["updated"].as_array().unwrap().iter().map(|u| (u["name"].as_str().unwrap(), u["from"].is_null())).collect();
    assert_eq!(new, [("origin/main", false), ("origin/topic", true)]);
    assert!(!t.mine.join("b.txt").exists());
    assert_eq!(t.call("fetch", json!({})).await.unwrap()["fetched"], json!({"remote": "origin", "updated": [], "count": 0}));
    // A branch gone from the remote goes from here only when asked.
    sh(&t.theirs, &["push", "-q", "origin", ":topic"]);
    assert_eq!(t.call("fetch", json!({"remote": "origin"})).await.unwrap()["fetched"]["count"], 0);
    let v = t.call("fetch", json!({"prune": true})).await.unwrap();
    assert_eq!((v["fetched"]["updated"][0]["name"].as_str(), v["fetched"]["updated"][0]["to"].is_null()), (Some("origin/topic"), true));
}

#[tokio::test]
async fn pull_moves_forward_only() {
    let t = two();
    assert_eq!(t.call("pull", json!({})).await.unwrap()["pulled"]["commits"], 0);
    t.they_push("b.txt", "b\n");
    t.they_push("b.txt", "b2\n");
    // Changes that do not clash stay.
    std::fs::write(t.mine.join("mine.txt"), "mine\n").unwrap();
    let v = t.call("pull", json!({})).await.unwrap();
    assert_eq!((v["pulled"]["commits"].as_u64(), v["pulled"]["upstream"].as_str(), v["behind"].as_i64()), (Some(2), Some("origin/main"), Some(0)));
    assert_eq!(v["pulled"]["to"], v["head"]);
    assert_eq!(std::fs::read_to_string(t.mine.join("b.txt")).unwrap(), "b2\n");

    // Clashing ones stop it before anything changes, also a file git ignores.
    t.they_push("b.txt", "b3\n");
    std::fs::write(t.mine.join("b.txt"), "local\n").unwrap();
    let (code, why, d) = t.refused("pull", json!({})).await;
    assert_eq!((code, why.as_str(), &d["files"]), (ErrorCode::Conflict, "would_overwrite", &json!(["b.txt"])));
    assert_eq!(std::fs::read_to_string(t.mine.join("b.txt")).unwrap(), "local\n");
    sh(&t.mine, &["checkout", "-q", "--", "b.txt"]);
    t.they_push("ignored.txt", "theirs\n");
    std::fs::write(t.mine.join(".git/info/exclude"), "ignored.txt\n").unwrap();
    std::fs::write(t.mine.join("ignored.txt"), "mine\n").unwrap();
    let (_, why, d) = t.refused("pull", json!({})).await;
    assert_eq!((why.as_str(), &d["files"]), ("would_overwrite", &json!(["ignored.txt"])));
    assert_eq!(std::fs::read_to_string(t.mine.join("ignored.txt")).unwrap(), "mine\n");
    std::fs::remove_file(t.mine.join("ignored.txt")).unwrap();

    // Both sides moved on: the counts, and nothing merged.
    t.commit(&t.mine, "c.txt", "c\n");
    let (code, why, d) = t.refused("pull", json!({})).await;
    assert_eq!((code, why.as_str(), d["ahead"].as_u64(), d["behind"].as_u64(), d["upstream"].as_str()), (ErrorCode::Conflict, "diverged", Some(1), Some(2), Some("origin/main")));
    assert_eq!(t.call("log", json!({"limit": 1})).await.unwrap()["commits"][0]["subject"], "c.txt: c");
}

#[tokio::test]
async fn pull_refuses_where_there_is_nothing_to_pull_from() {
    let t = two();
    sh(&t.mine, &["checkout", "-q", "-b", "local"]);
    let (code, why, d) = t.refused("pull", json!({})).await;
    assert_eq!((code, why.as_str(), d["branch"].as_str()), (ErrorCode::Conflict, "no_upstream", Some("local")));
    // Following another local branch needs no network.
    sh(&t.mine, &["branch", "-q", "--set-upstream-to", "main"]);
    assert_eq!(t.call("pull", json!({})).await.unwrap()["pulled"]["upstream"], "main");
    sh(&t.mine, &["checkout", "-q", "main"]);
    sh(&t.mine, &["config", "branch.main.merge", "refs/heads/gone"]);
    assert_eq!(t.refused("pull", json!({})).await.1, "upstream_gone");
    sh(&t.mine, &["checkout", "-q", "--detach"]);
    assert_eq!(t.refused("pull", json!({})).await.1, "detached");
    assert_eq!(t.refused("pushBranch", json!({})).await.1, "detached");
    sh(&t.mine, &["remote", "remove", "origin"]);
    assert_eq!(t.refused("fetch", json!({})).await.1, "no_remote");
    sh(&t.mine, &["remote", "add", "a", "../origin.git"]);
    assert_eq!(t.call("fetch", json!({})).await.unwrap()["fetched"]["remote"], "a");
    sh(&t.mine, &["remote", "add", "b", "../origin.git"]);
    assert_eq!(t.refused("fetch", json!({})).await.1, "which_remote");
    for name in ["c", "--upload-pack=touch x", "../origin.git", "https://example.com/x"] {
        let (code, why, _) = t.refused("fetch", json!({"remote": name})).await;
        assert_eq!((code, why.as_str()), (ErrorCode::NotFound, "no_such_remote"), "{name}");
    }
}

#[tokio::test]
async fn push_branch_publishes_updates_and_never_forces() {
    let t = two();
    // Started from `origin/main`, so it follows that; it still goes to its own name.
    git(&t.env, "switchBranch", json!({"repo": t.mine, "branch": "fix-#1", "create": true, "from": "origin/main"})).await.unwrap();
    t.commit(&t.mine, "fix.txt", "1\n");
    let v = t.call("pushBranch", json!({})).await.unwrap();
    assert_eq!(v, json!({"branch": "fix-#1", "remote": "origin", "upstream": "origin/fix-#1", "created": true, "upToDate": false}));
    assert_eq!(t.call("pushBranch", json!({})).await.unwrap()["upToDate"], true);
    let origin = |r: &str| git_ok(&t.root.join("origin.git"), &[s("rev-parse"), s(r)]).unwrap().stdout;
    let main = origin("main");
    assert_ne!(origin("fix-#1"), main);

    // Someone else was first: refused, with the reason, and the remote keeps their commit.
    sh(&t.theirs, &["fetch", "-q"]);
    sh(&t.theirs, &["checkout", "-q", "fix-#1"]);
    t.they_push("theirs.txt", "t\n");
    let theirs = origin("fix-#1");
    t.commit(&t.mine, "fix.txt", "2\n");
    // Not even when the repository is set up to force.
    sh(&t.mine, &["config", "remote.origin.push", "+refs/heads/*:refs/heads/*"]);
    let (code, why, d) = t.refused("pushBranch", json!({})).await;
    assert_eq!((code, why.as_str(), d["branch"].as_str()), (ErrorCode::Conflict, "behind", Some("fix-#1")));
    t.call("fetch", json!({})).await.unwrap();
    assert_eq!(t.refused("pushBranch", json!({})).await.1, "behind");
    assert_eq!(origin("fix-#1"), theirs);
    // Another branch by name, without switching to it.
    let v = t.call("pushBranch", json!({"branch": "main"})).await.unwrap();
    assert_eq!((v["branch"].as_str(), v["upToDate"].as_bool()), (Some("main"), Some(true)));
    assert_eq!(t.refused("pushBranch", json!({"branch": "nope"})).await.1, "no_such_branch");
    assert_eq!(t.refused("pushBranch", json!({"branch": "a:b"})).await.0, ErrorCode::InvalidInput);
    assert_eq!(origin("main"), main);
}

/// In a fork, `main` follows the original (`upstream`) and is pushed to one's own copy (`origin`).
#[tokio::test]
async fn pushing_to_a_second_remote_keeps_what_the_branch_follows() {
    let t = two();
    sh(&t.root, &["init", "-q", "--bare", "-b", "main", "fork.git"]);
    sh(&t.mine, &["remote", "add", "fork", "../fork.git"]);
    t.commit(&t.mine, "b.txt", "b\n");
    let v = t.call("pushBranch", json!({"remote": "fork"})).await.unwrap();
    assert_eq!((v["remote"].as_str(), v["created"].as_bool(), v["upstream"].as_str()), (Some("fork"), Some(true), Some("origin/main")));
    let v = t.call("pushBranch", json!({"remote": "fork", "setUpstream": true})).await.unwrap();
    assert_eq!(v["upstream"], "fork/main");
    // Where git itself is told to push to is honoured.
    sh(&t.mine, &["config", "remote.pushDefault", "origin"]);
    assert_eq!(t.call("pushBranch", json!({})).await.unwrap()["remote"], "origin");
}

#[cfg(unix)]
#[tokio::test]
async fn a_remote_can_say_no() {
    use std::os::unix::fs::PermissionsExt;
    let t = two();
    let hook = t.root.join("origin.git/hooks/pre-receive");
    std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
    std::fs::write(&hook, "#!/bin/sh\necho 'main is protected' >&2\nexit 1\n").unwrap();
    std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
    t.commit(&t.mine, "b.txt", "b\n");
    let (code, why, d) = t.refused("pushBranch", json!({})).await;
    assert_eq!((code, why.as_str()), (ErrorCode::Conflict, "refused_by_remote"));
    assert!(d["stderr"].as_str().unwrap().contains("main is protected"));
}

/// A folder as a remote is read and written by git like any other folder: it must be one the app may use.
#[tokio::test]
async fn a_remote_folder_outside_the_roots_is_refused_both_ways() {
    let t = two();
    let outside = tempfile::tempdir().unwrap();
    let away = outside.path().canonicalize().unwrap().join("away.git");
    sh(&t.root, &["init", "-q", "--bare", "-b", "main", away.to_str().unwrap()]);
    let link = t.root.join("link.git");
    #[cfg(unix)]
    std::os::unix::fs::symlink(&away, &link).unwrap();
    let away = away.to_str().unwrap().to_string();
    let mut urls = vec![away.clone(), format!("file://{away}"), "../../away.git".into()];
    // By a link, and by a name git completes with `.git`.
    if cfg!(unix) { urls.extend([link.to_str().unwrap().to_string(), t.root.join("link").to_str().unwrap().to_string()]); }
    for url in &urls {
        sh(&t.mine, &["remote", "set-url", "origin", url]);
        for op in ["fetch", "pull", "pushBranch"] {
            let (code, why, _) = t.refused(op, json!({})).await;
            assert_eq!((code, why.as_str()), (ErrorCode::Forbidden, "remote_outside"), "{op} {url}");
        }
    }
    // Only the address for pushing leads out, or a rewrite rule does.
    let origin = t.root.join("origin.git");
    sh(&t.mine, &["remote", "set-url", "origin", origin.to_str().unwrap()]);
    sh(&t.mine, &["remote", "set-url", "--push", "origin", &away]);
    t.call("fetch", json!({})).await.unwrap();
    assert_eq!(t.refused("pushBranch", json!({})).await.1, "remote_outside");
    sh(&t.mine, &["config", "--unset", "remote.origin.pushurl"]);
    sh(&t.mine, &["remote", "set-url", "origin", "https://example.com/away.git"]);
    sh(&t.mine, &["config", &format!("url.{}.insteadOf", away.trim_end_matches("away.git")), "https://example.com/"]);
    assert_eq!(t.refused("fetch", json!({})).await.1, "remote_outside");
    assert!(run_git(Path::new(&away), &[s("rev-parse"), s("--verify"), s("main")]).unwrap().code != Some(0), "nothing got there");
}

/// Addresses that make git start a program are refused, even where the repository's settings allow them.
#[tokio::test]
async fn a_remote_cannot_start_a_program() {
    let t = two();
    let mark = t.root.join("ran");
    sh(&t.mine, &["config", "protocol.ext.allow", "always"]);
    sh(&t.mine, &["config", "protocol.allow", "always"]);
    for url in [format!("ext::sh -c touch% {}", mark.display()), "foo::bar".into(), "--upload-pack=touch".into(), "file:///%2e%2e/x".into()] {
        sh(&t.mine, &["config", "remote.origin.url", &url]);
        for op in ["fetch", "pull", "pushBranch"] {
            let (code, why, _) = t.refused(op, json!({})).await;
            assert_eq!((code, why.as_str()), (ErrorCode::Forbidden, "remote_address"), "{op} {url}");
        }
    }
    // The environment is a second lock: the setting that names a helper by another way is stopped by git itself.
    sh(&t.mine, &["config", "remote.origin.url", "https://127.0.0.1:1/x"]);
    sh(&t.mine, &["config", "remote.origin.vcs", "ext"]);
    assert!(t.call("fetch", json!({})).await.is_err());
    assert!(!mark.exists());
}

/// One answer to every request, on this computer only.
fn server(status: &'static str) -> String {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let at = l.local_addr().unwrap();
    std::thread::spawn(move || {
        for c in l.incoming().flatten() {
            let mut r = BufReader::new(c);
            let mut line = String::new();
            while r.read_line(&mut line).is_ok_and(|n| n > 2) { line.clear(); }
            let _ = r.get_mut().write_all(format!("HTTP/1.1 {status}\r\nWWW-Authenticate: Basic realm=\"x\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes());
        }
    });
    at.to_string()
}

#[tokio::test]
async fn failures_to_reach_a_remote_are_typed_quick_and_keep_secrets() {
    let t = two();
    let closed = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let cases = [
        (format!("http://ada:s3cret@{closed}/x.git"), "offline"),
        (format!("http://{}/x.git", server("401 Unauthorized")), "sign_in_needed"),
        (format!("http://ada:s3cret@{}/x.git", server("401 Unauthorized")), "sign_in_needed"),
        (format!("http://ada:s3cret@{}/x.git", server("403 Forbidden")), "sign_in_needed"),
        (format!("http://ada:s3cret@{}/x.git", server("404 Not Found")), "repository_not_found"),
        (format!("http://ada:s3cret@{}/x.git", server("500 Oops")), "remote_failed"),
    ];
    // No helper of the machine running the tests answers for it.
    sh(&t.mine, &["config", "credential.helper", ""]);
    sh(&t.mine, &["config", "http.proxy", ""]);
    let started = Instant::now();
    for (url, wanted) in cases {
        sh(&t.mine, &["remote", "set-url", "origin", &url]);
        for op in ["fetch", "pull", "pushBranch"] {
            let e = t.call(op, json!({})).await.unwrap_err();
            assert_eq!((e.code, reason(&e)), (ErrorCode::UpstreamError, wanted), "{op} {url}: {e:?}");
            assert!(!format!("{e:?}").contains("s3cret"), "{op} {url}: {e:?}");
        }
    }
    assert!(started.elapsed() < Duration::from_secs(60), "{:?}", started.elapsed());
}

#[tokio::test]
async fn talking_to_a_remote_needs_write_access_and_is_external() {
    let t = two();
    for op in ["fetch", "pull", "pushBranch"] {
        let e = call_cap(&t.env, &GitCap, Some("dev.x"), "w", op, json!({"repo": t.mine}), json!({"roots": ["${workspace}"]})).await.unwrap_err();
        assert_eq!(e.code, ErrorCode::Forbidden, "{op}");
        assert_eq!(GitCap.op_side_effect(op), SideEffect::External, "{op}");
    }
}

/// What `pull` will not do, taking in both sides, with the branch the remote has.
#[tokio::test]
async fn a_diverged_branch_takes_the_remotes_one_in() {
    let t = two();
    t.they_push("a.txt", "theirs\n");
    t.commit(&t.mine, "a.txt", "mine\n");
    assert_eq!(t.refused("pull", json!({})).await.1, "diverged");
    assert_eq!(t.refused("merge", json!({"branch": "origin/main", "keepConflicts": true})).await.1, "no_such_branch");
    let v = t.call("merge", json!({"branch": "origin/main", "remote": true, "keepConflicts": true})).await.unwrap();
    assert_eq!((&v["conflicts"], v["state"]["theirs"].as_str()), (&json!(["a.txt"]), Some("origin/main")));
    assert!(std::fs::read_to_string(t.mine.join("a.txt")).unwrap().contains(">>>>>>> origin/main"));
    // Without `keepConflicts` a merge takes only branches that are here, as before.
    t.call("mergeAbort", json!({})).await.unwrap();
    assert!(t.call("merge", json!({"branch": "origin/main", "remote": true})).await.unwrap_err().message.contains("does not exist"));
}
