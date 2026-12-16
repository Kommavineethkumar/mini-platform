//! The organisation knowledge repository: connecting, viewing and disconnecting it, with the token masked the same
//! way model provider keys are, and the sync job that clones and indexes a real repository on the portal's disk.

use crate::common;
use common::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

fn data_dir(p: &TestPortal) -> PathBuf {
    p._dir.as_ref().unwrap().path().to_path_buf()
}

/// Runs `git` in `dir` with a fixed author and committer and none of the developer's own git configuration.
fn git(dir: &Path, args: &[&str]) {
    git_in(dir, args, b"");
}

/// [`git`] with `input` on stdin; returns stdout without its trailing newline.
fn git_in(dir: &Path, args: &[&str], input: &[u8]) -> String {
    use std::io::Write;
    let path = std::env::var_os("PATH").unwrap_or_default();
    let mut child = Command::new("git")
        .args(args)
        .current_dir(dir)
        .env_clear()
        .env("PATH", path)
        .env("HOME", dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_AUTHOR_NAME", "Fixture")
        .env("GIT_AUTHOR_EMAIL", "fixture@acme.test")
        .env("GIT_COMMITTER_NAME", "Fixture")
        .env("GIT_COMMITTER_EMAIL", "fixture@acme.test")
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn()
        .expect("git runs");
    child.stdin.take().unwrap().write_all(input).unwrap();
    let out = child.wait_with_output().expect("git runs");
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap().trim_end().to_string()
}

/// Writes (`Some`) or deletes (`None`) files in `repo` and commits the change.
fn commit(repo: &Path, files: &[(&str, Option<&str>)]) {
    for (path, content) in files {
        let full = repo.join(path);
        match content {
            Some(text) => {
                std::fs::create_dir_all(full.parent().unwrap()).unwrap();
                std::fs::write(&full, text).unwrap();
            }
            None => std::fs::remove_file(&full).unwrap(),
        }
    }
    git(repo, &["add", "-A"]);
    git(repo, &["commit", "-m", "fixture commit"]);
}

/// Creates `<data>/knowledge/local/<name>` as a repository on `main` holding `files`.
fn fixture(p: &TestPortal, org: &str, name: &str, files: &[(&str, &str)]) -> PathBuf {
    let repo = data_dir(p)
        .join("knowledge")
        .join("local")
        .join(org)
        .join(name);
    std::fs::create_dir_all(&repo).unwrap();
    git(&repo, &["init", "-b", "main"]);
    let files: Vec<(&str, Option<&str>)> = files
        .iter()
        .map(|(path, text)| (*path, Some(*text)))
        .collect();
    commit(&repo, &files);
    repo
}

/// Puts a file in the organisation's own keys folder, as the operator would.
fn add_key(p: &TestPortal, org: &str, name: &str) {
    let keys = data_dir(p).join("knowledge").join("keys").join(org);
    std::fs::create_dir_all(&keys).unwrap();
    std::fs::write(keys.join(name), "not a real key").unwrap();
}

fn repo_path(org: &str) -> String {
    format!("/orgs/{org}/knowledge/repo")
}

fn refused(p: &TestPortal, token: &str, org: &str, body: Value) {
    let (status, v) = p.put(&repo_path(org), token, body.clone());
    assert_eq!(status, 400, "{body} should be refused, got {v}");
    assert_eq!(v["error"]["code"], "invalid_input", "{body}: {v}");
}

/// Polls `GET /repo` every 50 ms, for up to 10 s, until `done` holds; returns that status.
fn poll(
    p: &TestPortal,
    token: &str,
    org: &str,
    what: &str,
    done: impl Fn(&Value) -> bool,
) -> Value {
    let until = Instant::now() + Duration::from_secs(10);
    loop {
        let status = p.ok(p.get(&repo_path(org), token));
        if done(&status) {
            return status;
        }
        assert!(
            Instant::now() < until,
            "gave up waiting for {what}: {status}"
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// Waits until no sync of the organisation is running.
fn settle(p: &TestPortal, token: &str, org: &str) -> Value {
    poll(p, token, org, "the sync to end", |s| s["syncing"] == false)
}

/// Connects the organisation to `local:<name>` and waits for the first index.
fn connect(p: &TestPortal, c: &World, name: &str) -> Value {
    connect_branch(p, c, name, "main")
}

fn connect_branch(p: &TestPortal, c: &World, name: &str, branch: &str) -> Value {
    p.ok(p.put(
        &repo_path(&c.org),
        &c.op,
        json!({"url": format!("local:{name}"), "branch": branch}),
    ));
    poll(p, &c.op, &c.org, "the first index", |s| {
        s["syncing"] == false && s["indexedCommit"].is_string()
    })
}

/// `POST /repo/sync`, then waits until the sync has ended and `lastSyncAt` has moved.
fn sync(p: &TestPortal, c: &World) -> Value {
    let before = p.ok(p.get(&repo_path(&c.org), &c.op))["lastSyncAt"].clone();
    // Sync times are in milliseconds; make sure the next one can differ.
    std::thread::sleep(Duration::from_millis(5));
    let started = p.ok(p.post(&format!("{}/sync", repo_path(&c.org)), &c.op, json!({})));
    assert_eq!(started["connected"], true, "{started}");
    poll(p, &c.op, &c.org, "lastSyncAt to move", |s| {
        s["syncing"] == false && s["lastSyncAt"] != before
    })
}

/// `POST /repo/sync` for a sync that is expected to fail: waits until the sync has ended and `lastError.at` moved.
fn sync_failing(p: &TestPortal, c: &World) -> Value {
    let before = p.ok(p.get(&repo_path(&c.org), &c.op))["lastError"]["at"].clone();
    std::thread::sleep(Duration::from_millis(5));
    p.ok(p.post(&format!("{}/sync", repo_path(&c.org)), &c.op, json!({})));
    poll(p, &c.op, &c.org, "lastError to move", |s| {
        s["syncing"] == false && s["lastError"]["at"].is_number() && s["lastError"]["at"] != before
    })
}

/// The paths of the organisation's entries, in path order, read straight from the database.
fn entry_paths(p: &TestPortal, org: &str) -> Vec<String> {
    let db = rusqlite::Connection::open(data_dir(p).join("portal.db")).unwrap();
    let mut q = db
        .prepare("SELECT path FROM knowledge_entries WHERE org_id = ?1 ORDER BY path")
        .unwrap();
    let paths = q
        .query_map([org], |r| r.get(0))
        .unwrap()
        .collect::<Result<Vec<String>, _>>()
        .unwrap();
    paths
}

/// The `(path, reason)` pairs of `status.skipped`.
fn skipped(status: &Value) -> Vec<(String, String)> {
    status["skipped"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| {
            (
                s["path"].as_str().unwrap().to_string(),
                s["reason"].as_str().unwrap().to_string(),
            )
        })
        .collect()
}

const VPN: &str = "---\ntitle: Connecting to the VPN\nkind: link\nurl: https://vpn.acme.test\nshare: client\npin: onboarding\n---\nAsk IT for a profile.\n";

/// The repository of `a_connected_repository_is_indexed`: four entries, a file outside the layout and an image.
fn standard_files() -> Vec<(&'static str, &'static str)> {
    vec![
        ("org/start-here.md", "# Start here\nWelcome.\n"),
        ("org/links/vpn.md", VPN),
        (
            "workspaces/engineering/how-we-release.md",
            "# How we release\nTag, then ship.\n",
        ),
        (
            "workspaces/engineering/projects/mini-1-4/runbook.md",
            "# Runbook\nRestart it.\n",
        ),
        ("README.md", "# Acme knowledge\n"),
        ("org/logo.png", "not really a png"),
    ]
}

#[test]
fn an_owner_connects_and_the_token_never_comes_back() {
    let p = start();
    let w = world(&p);
    let path = repo_path(&w.org);
    let put = p.ok(p.put(
        &path,
        &w.op,
        json!({"url": "https://git.acme.test/acme/k.git", "token": "ghp_abcdefgh1234"}),
    ));
    assert!(!put.to_string().contains("ghp_abcdefgh"), "PUT body: {put}");

    // Saving starts a sync, which fails because the host does not exist; wait for it to end.
    let got = settle(&p, &w.op, &w.org);
    assert_eq!(got["available"], true);
    assert_eq!(got["connected"], true);
    assert_eq!(got["syncing"], false);
    assert_eq!(got["repo"]["url"], "https://git.acme.test/acme/k.git");
    assert_eq!(got["repo"]["branch"], "main");
    assert_eq!(got["repo"]["username"], "x-access-token");
    assert_eq!(got["repo"]["auth"], "token");
    assert_eq!(got["repo"]["tokenSet"], true);
    assert_eq!(got["repo"]["tokenHint"], "…1234");
    assert_eq!(got["repo"]["sshKey"], Value::Null);
    assert_eq!(got["counts"], json!({"entries": 0, "folders": 0}));
    assert_eq!(got["indexedCommit"], Value::Null);
    assert_eq!(got["skippedTotal"], 0);
    assert!(got["lastError"]["message"].is_string(), "{got}");
    // The whole body, including the failed fetch's `lastError.message`, never contains the token.
    assert!(
        !got.to_string().contains("ghp_abcdefgh"),
        "the token reached GET /repo"
    );

    let audit = p
        .ok(p.get(
            &format!("/orgs/{}/audit?action=knowledge.repo.connect", w.org),
            &w.op,
        ))
        .to_string();
    assert!(audit.contains("knowledge.repo.connect"), "{audit}");
    assert!(!audit.contains("ghp_abcdefgh"), "audit: {audit}");

    // Absent keeps the stored token.
    let again = p.ok(p.put(
        &path,
        &w.op,
        json!({"url": "https://git.acme.test/acme/k.git", "branch": "docs"}),
    ));
    assert_eq!(again["repo"]["tokenSet"], true);
    assert_eq!(again["repo"]["branch"], "docs");

    // The kept token is not sent to a different host: it has to be sent again or removed.
    refused(
        &p,
        &w.op,
        &w.org,
        json!({"url": "https://git.evil.test/acme/k.git"}),
    );
    let moved = p.ok(p.put(
        &path,
        &w.op,
        json!({"url": "https://git.evil.test/acme/k.git", "token": null}),
    ));
    assert_eq!(moved["repo"]["tokenSet"], false);
    let sent = p.ok(p.put(
        &path,
        &w.op,
        json!({"url": "https://git.evil.test/acme/k.git", "token": "ghp_newtoken5678"}),
    ));
    assert_eq!(sent["repo"]["tokenHint"], "…5678");
    refused(
        &p,
        &w.op,
        &w.org,
        json!({"url": "https://git.evil.test/acme/k.git", "token": "short"}),
    );
    refused(
        &p,
        &w.op,
        &w.org,
        json!({"url": "https://git.evil.test/acme/k.git", "token": "has a space 123"}),
    );

    // null clears it, and so does an empty string.
    let cleared = p.ok(p.put(
        &path,
        &w.op,
        json!({"url": "https://git.evil.test/acme/k.git", "token": null}),
    ));
    assert_eq!(cleared["repo"]["tokenSet"], false);
    assert_eq!(cleared["repo"]["auth"], "none");
    assert_eq!(cleared["repo"]["tokenHint"], Value::Null);
    p.ok(p.put(
        &path,
        &w.op,
        json!({"url": "https://git.evil.test/acme/k.git", "token": "ghp_abcdefgh1234"}),
    ));
    let empty = p.ok(p.put(
        &path,
        &w.op,
        json!({"url": "https://git.evil.test/acme/k.git", "token": ""}),
    ));
    assert_eq!(empty["repo"]["tokenSet"], false);
}

#[test]
fn only_owners_and_admins_manage_the_repository() {
    let p = start();
    let c = crew(&p);
    let path = repo_path(&c.w.org);
    p.ok(p.put(
        &path,
        &c.w.op,
        json!({"url": "https://git.acme.test/acme/k.git"}),
    ));
    assert_eq!(p.get(&path, &c.rahul).0, 403);
    assert_eq!(
        p.put(
            &path,
            &c.rahul,
            json!({"url": "https://git.acme.test/acme/k.git"})
        )
        .0,
        403
    );
    // The permission comes before the body is looked at, so a member learns nothing from an error.
    assert_eq!(
        p.put(&path, &c.rahul, json!({"url": "-oProxyCommand=x"})).0,
        403
    );
    assert_eq!(p.put(&path, &c.rahul, json!("not an object")).0, 403);
    assert_eq!(p.delete(&path, &c.rahul).0, 403);
    // A workspace admin is not an organisation admin.
    assert_eq!(p.get(&path, &c.priya).0, 403);
    // Nothing the member tried changed the connection.
    assert_eq!(p.ok(p.get(&path, &c.w.op))["connected"], true);
}

#[test]
fn urls_are_checked() {
    let p = start();
    let w = world(&p);
    for url in [
        "http://git.acme.test/x.git",
        "https://user:pw@git.acme.test/x.git",
        "https://user@git.acme.test/x.git",
        "https://git.acme.test/x.git?a=1",
        "https://git.acme.test/x.git#frag",
        "https://git.acme.test",
        "https://git.acme.test/",
        "https://-git.acme.test/x.git",
        "https://git.acme.test/x y.git",
        "file:///etc",
        "/etc/passwd",
        "local:../x",
        "local:UPPER",
        "local:",
        "local:a/b",
        "ext::sh -c id",
        "-oProxyCommand=x",
        "ssh://-oProxyCommand=x/repo",
        "ssh://git@-host/repo",
        "-o@host:path",
        "git@host:",
        "",
    ] {
        refused(&p, &w.op, &w.org, json!({"url": url}));
    }
    refused(&p, &w.op, &w.org, json!({}));
    refused(&p, &w.op, &w.org, json!({"url": 5}));
    refused(&p, &w.op, &w.org, json!("https://git.acme.test/x.git"));
    // Nothing was stored by any of those.
    assert_eq!(
        p.ok(p.get(&repo_path(&w.org), &w.op)),
        json!({"available": true, "connected": false})
    );

    for url in [
        "https://git.acme.test:8443/x.git",
        "local:notes",
        "local:a0._-9",
    ] {
        let v = p.ok(p.put(&repo_path(&w.org), &w.op, json!({"url": url})));
        assert_eq!(v["repo"]["url"], url);
    }
    add_key(&p, &w.org, "k");
    let v = p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": "ssh://git@git.acme.test:2222/x.git", "sshKey": "k"}),
    ));
    assert_eq!(v["repo"]["url"], "ssh://git@git.acme.test:2222/x.git");
}

#[test]
fn the_short_ssh_form_is_stored_as_ssh() {
    let p = start();
    let w = world(&p);
    add_key(&p, &w.org, "k");
    let put = p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": "git@github.com:acme/k.git", "sshKey": "k"}),
    ));
    assert_eq!(put["repo"]["url"], "ssh://git@github.com/acme/k.git");
    let got = p.ok(p.get(&repo_path(&w.org), &w.op));
    assert_eq!(got["repo"]["url"], "ssh://git@github.com/acme/k.git");
    assert_eq!(got["repo"]["auth"], "ssh");
    assert_eq!(got["repo"]["tokenSet"], false);
}

#[test]
fn ssh_keys_are_names_not_paths() {
    let p = start();
    let w = world(&p);
    let url = "ssh://git@git.acme.test/acme/k.git";
    for key in [
        "../../etc/id",
        "/root/.ssh/id_ed25519",
        "..",
        ".hidden",
        "a/b",
        "a b",
        "sub\\key",
    ] {
        refused(&p, &w.op, &w.org, json!({"url": url, "sshKey": key}));
    }
    refused(&p, &w.op, &w.org, json!({"url": url, "sshKey": 7}));
    // A key file that is not there is refused; the same name is accepted once the file exists.
    refused(
        &p,
        &w.op,
        &w.org,
        json!({"url": url, "sshKey": "deploy_key"}),
    );
    let keys = data_dir(&p).join("knowledge").join("keys").join(&w.org);
    std::fs::create_dir_all(&keys).unwrap();
    std::fs::write(keys.join("deploy_key"), "not a real key").unwrap();
    let v = p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": url, "sshKey": "deploy_key"}),
    ));
    assert_eq!(v["repo"]["sshKey"], "deploy_key");
    assert_eq!(v["repo"]["auth"], "ssh");

    // A key and a token together are an error; a key goes with an ssh address and a token with https.
    refused(
        &p,
        &w.op,
        &w.org,
        json!({"url": url, "sshKey": "deploy_key", "token": "ghp_abcdefgh1234"}),
    );
    refused(
        &p,
        &w.op,
        &w.org,
        json!({"url": "https://git.acme.test/x.git", "sshKey": "deploy_key"}),
    );
    refused(
        &p,
        &w.op,
        &w.org,
        json!({"url": url, "token": "ghp_abcdefgh1234"}),
    );

    // A link in the keys folder that leads outside it is not a key.
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink("/etc/hosts", keys.join("escape")).unwrap();
        refused(&p, &w.op, &w.org, json!({"url": url, "sshKey": "escape"}));
    }
}

#[test]
fn a_branch_cannot_look_like_an_option() {
    let p = start();
    let w = world(&p);
    let url = "https://git.acme.test/acme/k.git";
    for branch in [
        "-x", "a b", "a..b", "", "a:b", "a\nb", "/a", "a/", "a~1", "a^", "a?", "a*", "a[", "a\\b",
        "x@{y",
    ] {
        refused(&p, &w.op, &w.org, json!({"url": url, "branch": branch}));
    }
    refused(
        &p,
        &w.op,
        &w.org,
        json!({"url": url, "branch": "x".repeat(201)}),
    );
    refused(&p, &w.op, &w.org, json!({"url": url, "branch": 3}));
    let ok = p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": url, "branch": "release/2026.1_a-b"}),
    ));
    assert_eq!(ok["repo"]["branch"], "release/2026.1_a-b");
    let longest = p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": url, "branch": "x".repeat(200)}),
    ));
    assert_eq!(longest["repo"]["branch"].as_str().unwrap().len(), 200);
}

#[test]
fn disconnect_removes_the_connection() {
    let p = start();
    let w = world(&p);
    let path = repo_path(&w.org);
    // Nothing connected: still fine, and nothing is audited.
    let first = p.ok(p.delete(&path, &w.op));
    assert_eq!(first["connected"], false);
    let none = p
        .ok(p.get(
            &format!("/orgs/{}/audit?action=knowledge.repo.disconnect", w.org),
            &w.op,
        ))
        .to_string();
    assert!(!none.contains("knowledge.repo.disconnect"), "{none}");

    // A repository on the portal's own disk, committed to before and after it is connected.
    let repo = fixture(&p, &w.org, "notes", &[("org/hello.md", "# Hello\n")]);
    p.ok(p.put(
        &path,
        &w.op,
        json!({"url": "local:notes", "branch": "main"}),
    ));
    commit(
        &repo,
        &[("org/more.md", Some("# More\n")), ("org/hello.md", None)],
    );
    assert_eq!(p.ok(p.get(&path, &w.op))["connected"], true);

    let gone = p.ok(p.delete(&path, &w.op));
    assert_eq!(gone["connected"], false);
    assert_eq!(
        p.ok(p.get(&path, &w.op)),
        json!({"available": true, "connected": false})
    );
    let audit = p
        .ok(p.get(
            &format!("/orgs/{}/audit?action=knowledge.repo.disconnect", w.org),
            &w.op,
        ))
        .to_string();
    assert!(audit.contains("knowledge.repo.disconnect"), "{audit}");
    // The repository on disk is the operator's; disconnecting does not touch it.
    assert!(repo.join("org/more.md").exists());
    // And a second disconnect is harmless.
    assert_eq!(p.ok(p.delete(&path, &w.op))["connected"], false);
}

#[test]
fn disconnecting_one_organisation_leaves_another_alone() {
    let p = start();
    let w = world(&p);
    let other = p.ok(p.post("/orgs", &w.op, json!({"name": "Globex", "slug": "globex"})))["org"]
        ["id"]
        .as_str()
        .unwrap()
        .to_string();
    p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": "https://git.acme.test/acme/k.git"}),
    ));
    p.ok(p.put(
        &repo_path(&other),
        &w.op,
        json!({"url": "https://git.globex.test/g/k.git"}),
    ));
    p.ok(p.delete(&repo_path(&w.org), &w.op));
    assert_eq!(p.ok(p.get(&repo_path(&w.org), &w.op))["connected"], false);
    assert_eq!(
        p.ok(p.get(&repo_path(&other), &w.op))["repo"]["url"],
        "https://git.globex.test/g/k.git"
    );
    // An organisation that does not exist answers like any other route.
    assert_eq!(p.get("/orgs/nope/knowledge/repo", &w.op).0, 404);
    assert_eq!(
        p.put(
            "/orgs/nope/knowledge/repo",
            &w.op,
            json!({"url": "local:x"})
        )
        .0,
        404
    );
}

#[test]
fn an_ssh_address_needs_a_key() {
    let p = start();
    let w = world(&p);
    let url = "ssh://git@git.acme.test/acme/k.git";
    for body in [
        json!({"url": url}),
        json!({"url": url, "sshKey": null}),
        json!({"url": url, "sshKey": ""}),
        json!({"url": "git@git.acme.test:acme/k.git"}),
    ] {
        let (status, v) = p.put(&repo_path(&w.org), &w.op, body.clone());
        assert_eq!(status, 400, "{body}: {v}");
        assert!(
            v["error"]["message"]
                .as_str()
                .unwrap()
                .contains("needs an SSH key"),
            "{v}"
        );
    }
    assert_eq!(p.ok(p.get(&repo_path(&w.org), &w.op))["connected"], false);

    // A kept key survives a put that leaves it out; removing it is refused and keeps the connection.
    add_key(&p, &w.org, "k");
    p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": url, "sshKey": "k"}),
    ));
    let again = p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": url, "branch": "dev"}),
    ));
    assert_eq!(again["repo"]["sshKey"], "k");
    refused(&p, &w.op, &w.org, json!({"url": url, "sshKey": null}));
    refused(&p, &w.op, &w.org, json!({"url": url, "sshKey": ""}));
    assert_eq!(
        p.ok(p.get(&repo_path(&w.org), &w.op))["repo"]["sshKey"],
        "k"
    );
}

#[test]
fn a_local_repository_belongs_to_one_organisation() {
    let p = start();
    let w = world(&p);
    let other = p.ok(p.post("/orgs", &w.op, json!({"name": "Globex", "slug": "globex"})))["org"]
        ["id"]
        .as_str()
        .unwrap()
        .to_string();
    // A's repository sits in A's folder. B can name `local:notes` (the name is all the connect checks), but it resolves
    // to B's own, missing, folder - see `remote_of` in the service unit tests - so A's files are never reached.
    fixture(&p, &w.org, "notes", &[("org/hello.md", "# Hello\n")]);
    p.ok(p.put(&repo_path(&other), &w.op, json!({"url": "local:notes"})));
    let b = data_dir(&p).join("knowledge").join("local").join(&other);
    assert!(!b.join("notes").exists());
}

#[test]
fn ssh_key_files_are_per_organisation() {
    let p = start();
    let w = world(&p);
    let other = p.ok(p.post("/orgs", &w.op, json!({"name": "Globex", "slug": "globex"})))["org"]
        ["id"]
        .as_str()
        .unwrap()
        .to_string();
    let url = "ssh://git@git.acme.test/acme/k.git";
    let body = json!({"url": url, "sshKey": "deploy_key"});
    add_key(&p, &w.org, "deploy_key");
    // B names the file the operator placed for A: refused, and nothing is connected.
    let (status, v) = p.put(&repo_path(&other), &w.op, body.clone());
    assert_eq!(status, 400, "{v}");
    assert!(
        v["error"]["message"]
            .as_str()
            .unwrap()
            .contains("not in the portal's keys folder"),
        "{v}"
    );
    assert_eq!(p.ok(p.get(&repo_path(&other), &w.op))["connected"], false);
    // A is accepted.
    let v = p.ok(p.put(&repo_path(&w.org), &w.op, body.clone()));
    assert_eq!(v["repo"]["url"], url);
    // A file directly in `keys/` (the old shared place) is accepted for neither.
    let shared = data_dir(&p).join("knowledge").join("keys");
    std::fs::write(shared.join("shared_key"), "not a real key").unwrap();
    for org in [&w.org, &other] {
        refused(&p, &w.op, org, json!({"url": url, "sshKey": "shared_key"}));
    }
}

// ---------------------------------------------------------------- the sync job

/// The `knowledge.update` audit rows of the organisation.
fn updates(p: &TestPortal, w: &World) -> Vec<Value> {
    let a = p.ok(p.get(
        &format!("/orgs/{}/audit?action=knowledge.update", w.org),
        &w.op,
    ));
    a["audit"].as_array().unwrap().clone()
}

#[test]
fn a_connected_repository_is_indexed() {
    let p = start();
    let w = world(&p);
    fixture(&p, &w.org, "notes", &standard_files());
    let s = connect(&p, &w, "notes");
    assert_eq!(s["counts"]["entries"], 4, "{s}");
    let skipped = skipped(&s);
    assert!(
        skipped.contains(&("README.md".into(), "outside_layout".into())),
        "{s}"
    );
    assert!(
        skipped.contains(&("org/logo.png".into(), "not_markdown".into())),
        "{s}"
    );
    assert_eq!(s["skippedTotal"], 2);
    // "engineering" matched the workspace "Engineering" by slug, "mini-1-4" the project "Mini 1.4".
    assert_eq!(s["unattached"], json!([]), "{s}");
    assert_eq!(s["faults"], json!([]));
    assert_eq!(s["lastError"], Value::Null);
    assert_eq!(s["unreachableSince"], Value::Null);
    assert!(s["lastSyncAt"].is_number());
    let updates = updates(&p, &w);
    assert_eq!(updates.len(), 1, "{updates:?}");
    assert_eq!(updates[0]["detail"]["commit"], s["indexedCommit"]);
}

#[test]
fn only_changed_files_are_reindexed() {
    let p = start();
    let w = world(&p);
    let repo = fixture(&p, &w.org, "notes", &standard_files());
    let first = connect(&p, &w, "notes");
    commit(
        &repo,
        &[
            (
                "org/links/vpn.md",
                Some(&VPN.replace("Ask IT", "Ask the help desk")),
            ),
            ("org/start-here.md", None),
            ("org/new.md", Some("# New\n")),
        ],
    );
    let s = sync(&p, &w);
    assert_eq!(s["counts"]["entries"], 4, "{s}");
    assert_ne!(s["indexedCommit"], first["indexedCommit"]);
    let update = updates(&p, &w)
        .into_iter()
        .find(|u| u["detail"]["commit"] == s["indexedCommit"])
        .expect("an update row for the new commit");
    assert_eq!(update["detail"]["changed"], 3, "{update}");
}

#[test]
fn an_oversized_entry_is_listed_not_indexed() {
    let p = start();
    let w = world(&p);
    let repo = fixture(&p, &w.org, "notes", &standard_files());
    connect(&p, &w, "notes");
    let big = "a".repeat(262_145);
    commit(&repo, &[("org/big.md", Some(&big))]);
    let s = sync(&p, &w);
    assert!(
        skipped(&s).contains(&("org/big.md".into(), "too_large".into())),
        "{s}"
    );
    assert_eq!(s["counts"]["entries"], 4);
}

/// Commits, on top of `main`, an `org` folder holding exactly `files` (name bytes, text). Built with git's plumbing,
/// so a name that is not valid UTF-8 (which macOS will not put on disk) can be in it.
fn commit_raw(repo: &Path, files: &[(&[u8], &str)]) {
    let mut org = Vec::new();
    for (name, text) in files {
        let blob = git_in(repo, &["hash-object", "-w", "--stdin"], text.as_bytes());
        org.extend_from_slice(format!("100644 blob {blob}\t").as_bytes());
        org.extend_from_slice(name);
        org.push(b'\n');
    }
    let org = git_in(repo, &["mktree"], &org);
    let root = git_in(repo, &["mktree"], format!("040000 tree {org}\torg\n").as_bytes());
    let commit = git_in(repo, &["commit-tree", root.as_str(), "-p", "main", "-m", "raw fixture commit"], b"");
    git(repo, &["update-ref", "refs/heads/main", commit.as_str()]);
}

#[test]
fn a_file_name_that_is_not_utf8_is_skipped_and_the_sync_goes_on() {
    let p = start();
    let w = world(&p);
    let repo = fixture(&p, &w.org, "notes", &[("org/start-here.md", "# Start here\n")]);
    let bad: &[u8] = b"b\xffd.md";
    commit_raw(&repo, &[(b"start-here.md", "# Start here\n"), (bad, "# Bad\n")]);
    // The first index reads the whole tree.
    let s = connect(&p, &w, "notes");
    assert_eq!(s["lastError"], Value::Null, "{s}");
    assert_eq!(entry_paths(&p, &w.org), vec!["org/start-here.md".to_string()]);
    assert_eq!(skipped(&s), vec![("org/b\u{FFFD}d.md".to_string(), "bad_path".to_string())], "{s}");
    // A later sync reads only what changed, and still skips the name.
    commit_raw(&repo, &[(b"start-here.md", "# Start here\n"), (bad, "# Bad, edited\n"), (b"new.md", "# New\n")]);
    let s = sync(&p, &w);
    assert_eq!(s["lastError"], Value::Null, "{s}");
    assert_eq!(entry_paths(&p, &w.org), vec!["org/new.md".to_string(), "org/start-here.md".to_string()]);
    assert_eq!(skipped(&s), vec![("org/b\u{FFFD}d.md".to_string(), "bad_path".to_string())], "{s}");
}

#[test]
fn an_unknown_workspace_folder_is_unattached() {
    let p = start();
    let w = world(&p);
    fixture(&p, &w.org, "notes", &[("workspaces/legal/x.md", "# X\n")]);
    let s = connect(&p, &w, "notes");
    assert_eq!(s["unattached"], json!(["workspaces/legal"]), "{s}");
    // A workspace created since the last sync attaches its folder, with no new commit.
    p.ok(p.post(
        &format!("/orgs/{}/workspaces", w.org),
        &w.op,
        json!({"name": "Legal"}),
    ));
    let s = sync(&p, &w);
    assert_eq!(s["unattached"], json!([]), "{s}");
}

#[test]
fn a_broken_access_file_is_a_fault() {
    let p = start();
    let w = world(&p);
    fixture(
        &p,
        &w.org,
        "notes",
        &[
            (
                "workspaces/engineering/how-we-release.md",
                "# How we release\n",
            ),
            ("workspaces/engineering/ACCESS", "write everyone\n"),
        ],
    );
    let s = connect(&p, &w, "notes");
    let faults = s["faults"].as_array().unwrap();
    assert_eq!(faults.len(), 1, "{s}");
    assert_eq!(faults[0]["folder"], "workspaces/engineering");
    assert!(
        faults[0]["message"].as_str().unwrap().contains("line 1"),
        "{s}"
    );
}

#[test]
fn an_unreachable_remote_keeps_the_index() {
    let p = start();
    let w = world(&p);
    let repo = fixture(&p, &w.org, "notes", &standard_files());
    connect(&p, &w, "notes");
    let away = repo.with_file_name("notes-away");
    std::fs::rename(&repo, &away).unwrap();
    let s = sync_failing(&p, &w);
    assert!(s["unreachableSince"].is_number(), "{s}");
    assert!(
        !s["lastError"]["message"].as_str().unwrap().is_empty(),
        "{s}"
    );
    assert_eq!(s["counts"]["entries"], 4);

    std::fs::rename(&away, &repo).unwrap();
    let s = sync(&p, &w);
    assert_eq!(s["unreachableSince"], Value::Null, "{s}");
    assert_eq!(s["lastError"], Value::Null, "{s}");
    assert_eq!(s["counts"]["entries"], 4);
}

#[test]
fn a_deleted_branch_is_an_error_not_a_wipe() {
    let p = start();
    let w = world(&p);
    let repo = fixture(&p, &w.org, "notes", &standard_files());
    connect_branch(&p, &w, "notes", "main");
    git(&repo, &["branch", "-m", "main", "trunk"]);
    let s = sync_failing(&p, &w);
    assert!(
        !s["lastError"]["message"].as_str().unwrap().is_empty(),
        "{s}"
    );
    // The remote was reached; only the branch is missing.
    assert_eq!(s["unreachableSince"], Value::Null, "{s}");
    assert_eq!(s["counts"]["entries"], 4);
}

#[test]
fn a_rewritten_history_is_indexed_from_scratch() {
    let p = start();
    let w = world(&p);
    let repo = fixture(&p, &w.org, "notes", &standard_files());
    connect(&p, &w, "notes");
    git(&repo, &["checkout", "--orphan", "fresh"]);
    git(&repo, &["rm", "-rf", "--quiet", "."]);
    commit(&repo, &[("org/only.md", Some("# Only\n"))]);
    git(&repo, &["branch", "-M", "main"]);
    let s = sync(&p, &w);
    assert_eq!(s["counts"]["entries"], 1, "{s}");
    assert_eq!(s["skippedTotal"], 0, "{s}");
}

#[test]
fn sync_now_while_running_starts_nothing_twice() {
    let p = start();
    let w = world(&p);
    fixture(&p, &w.org, "notes", &standard_files());
    let before = connect(&p, &w, "notes")["lastSyncAt"].clone();
    let path = format!("{}/sync", repo_path(&w.org));
    let first = p.ok(p.post(&path, &w.op, json!({})));
    let second = p.ok(p.post(&path, &w.op, json!({})));
    assert_eq!(first["syncing"], true, "{first}");
    assert_eq!(second["syncing"], true, "{second}");
    let settled = poll(&p, &w.op, &w.org, "lastSyncAt to move", |s| {
        s["syncing"] == false && s["lastSyncAt"] != before
    });
    // Nothing was queued behind the running sync.
    std::thread::sleep(Duration::from_millis(300));
    let later = p.ok(p.get(&repo_path(&w.org), &w.op));
    assert_eq!(later["syncing"], false);
    assert_eq!(later["lastSyncAt"], settled["lastSyncAt"]);
}

#[test]
fn disconnect_removes_the_clone_and_the_index() {
    let p = start();
    let w = world(&p);
    fixture(&p, &w.org, "notes", &standard_files());
    connect(&p, &w, "notes");
    let clone = data_dir(&p)
        .join("knowledge")
        .join("clones")
        .join(format!("{}.git", w.org));
    assert!(clone.is_dir(), "the clone is at {}", clone.display());
    p.ok(p.delete(&repo_path(&w.org), &w.op));
    assert!(!clone.exists());
    assert_eq!(p.ok(p.get(&repo_path(&w.org), &w.op))["connected"], false);
    let s = connect(&p, &w, "notes");
    assert_eq!(s["counts"]["entries"], 4, "{s}");
}

#[test]
fn the_manifest_id_wins_over_the_name() {
    let p = start();
    let w = world(&p);
    let manifest = json!({
        "version": 1,
        "name": "Acme",
        "workspaces": [{"folder": "eng", "id": w.eng, "name": "Engineering"}],
    })
    .to_string();
    fixture(
        &p,
        &w.org,
        "notes",
        &[
            ("mini-knowledge.json", &manifest),
            ("workspaces/eng/release.md", "# Release\n"),
        ],
    );
    let s = connect(&p, &w, "notes");
    assert_eq!(s["unattached"], json!([]), "{s}");
    assert_eq!(s["counts"]["entries"], 1);
    assert_eq!(s["skippedTotal"], 0, "{s}");
}

#[test]
fn only_owners_and_admins_start_a_sync() {
    let p = start();
    let c = crew(&p);
    let path = format!("{}/sync", repo_path(&c.w.org));
    // Nothing connected yet.
    let (status, v) = p.post(&path, &c.w.op, json!({}));
    assert_eq!(status, 400, "{v}");
    fixture(&p, &c.w.org, "notes", &standard_files());
    connect(&p, &c.w, "notes");
    for member in [&c.rahul, &c.priya, &c.lena, &c.outsider] {
        let (status, v) = p.post(&path, member, json!({}));
        assert_eq!(status, 403, "{v}");
    }
    assert_eq!(p.ok(p.post(&path, &c.w.op, json!({})))["connected"], true);
}

/// An `ACCESS` file of exactly `size` bytes that, if it were read, would parse as rules looser than the defaults:
/// readable by the whole organisation and shared with clients. The rest is a comment.
fn loose_access(size: usize) -> String {
    let head = "read org\nshare client\n#";
    let text = format!("{head}{}\n", "x".repeat(size - head.len() - 1));
    assert_eq!(text.len(), size);
    text
}

#[test]
fn an_access_file_one_byte_over_the_limit_fails_closed() {
    let p = start();
    let w = world(&p);
    // `MAX_ACCESS_BYTES` is 16 KB: one byte over is a fault of its folder, never a skipped file whose folder falls
    // back to looser rules; exactly at the limit it is read.
    let over = loose_access(16 * 1024 + 1);
    let at = loose_access(16 * 1024);
    fixture(
        &p,
        &w.org,
        "notes",
        &[
            ("org/secret/plan.md", "# Plan\n"),
            ("org/secret/ACCESS", over.as_str()),
            ("org/open/hello.md", "# Hello\n"),
            ("org/open/ACCESS", at.as_str()),
        ],
    );
    let s = connect(&p, &w, "notes");
    let faults = s["faults"].as_array().unwrap();
    assert_eq!(faults.len(), 1, "{s}");
    assert_eq!(faults[0]["folder"], "org/secret", "{s}");
    assert!(
        faults[0]["message"].as_str().unwrap().contains("too large"),
        "{s}"
    );
    assert!(
        !skipped(&s).iter().any(|(path, _)| path.ends_with("ACCESS")),
        "{s}"
    );
    // The entry under the faulted folder is still indexed; the fault is what keeps it closed.
    assert_eq!(s["counts"]["entries"], 2, "{s}");
    assert_eq!(
        entry_paths(&p, &w.org),
        ["org/open/hello.md", "org/secret/plan.md"]
    );
}

#[test]
fn the_same_local_name_in_another_organisation_never_reads_the_first_ones_repository() {
    let p = start();
    let w = world(&p);
    fixture(&p, &w.org, "notes", &standard_files());
    assert_eq!(connect(&p, &w, "notes")["counts"]["entries"], 4);
    let other = p.ok(p.post("/orgs", &w.op, json!({"name": "Globex", "slug": "globex"})))["org"]
        ["id"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(!data_dir(&p)
        .join("knowledge")
        .join("local")
        .join(&other)
        .join("notes")
        .exists());
    // The connection is accepted: the address is well formed, and whether the folder exists is the sync's business.
    let put = p.ok(p.put(&repo_path(&other), &w.op, json!({"url": "local:notes"})));
    assert_eq!(put["connected"], true, "{put}");
    let b = settle(&p, &w.op, &other);
    // git cannot open `<data>/knowledge/local/<B>/notes`, and `git.rs` classifies that as unreachable.
    let message = b["lastError"]["message"].as_str().unwrap_or_default();
    assert!(!message.is_empty(), "{b}");
    assert!(!message.contains(w.org.as_str()), "{b}");
    assert_ne!(message, "and the repository exists.", "{b}");
    assert!(!message.contains(data_dir(&p).to_str().unwrap()), "{b}");
    assert!(b["unreachableSince"].is_number(), "{b}");
    assert_eq!(b["counts"]["entries"], 0, "{b}");
    assert_eq!(b["indexedCommit"], Value::Null, "{b}");
    assert!(entry_paths(&p, &other).is_empty());

    let a = p.ok(p.get(&repo_path(&w.org), &w.op));
    assert_eq!(a["counts"]["entries"], 4, "{a}");
    assert_eq!(a["lastError"], Value::Null, "{a}");
}

#[test]
fn a_lost_clone_is_cloned_again_and_everything_is_reread() {
    let p = start();
    let w = world(&p);
    let repo = fixture(&p, &w.org, "notes", &standard_files());
    connect(&p, &w, "notes");
    std::fs::remove_dir_all(
        data_dir(&p)
            .join("knowledge")
            .join("clones")
            .join(format!("{}.git", w.org)),
    )
    .unwrap();
    // The old commit is not in the new history either, so the fresh clone cannot diff against it: the whole commit
    // is read. One entry removed (start-here), one changed (vpn), one added (new); the rest as before.
    git(&repo, &["checkout", "--orphan", "fresh"]);
    git(&repo, &["rm", "-rf", "--quiet", "."]);
    let mut files: Vec<(&str, Option<&str>)> = standard_files()
        .into_iter()
        .filter(|(path, _)| *path != "org/start-here.md")
        .map(|(path, text)| (path, Some(text)))
        .collect();
    let vpn = VPN.replace("Ask IT", "Ask the help desk");
    files.retain(|(path, _)| *path != "org/links/vpn.md");
    files.push(("org/links/vpn.md", Some(vpn.as_str())));
    files.push(("org/new.md", Some("# New\n")));
    commit(&repo, &files);
    git(&repo, &["branch", "-M", "main"]);

    let s = sync(&p, &w);
    assert_eq!(s["lastError"], Value::Null, "{s}");
    assert_eq!(s["skippedTotal"], 2, "{s}");
    assert_eq!(
        entry_paths(&p, &w.org),
        [
            "org/links/vpn.md",
            "org/new.md",
            "workspaces/engineering/how-we-release.md",
            "workspaces/engineering/projects/mini-1-4/runbook.md",
        ]
    );
}

#[test]
fn an_unreachable_remote_of_one_organisation_leaves_another_alone() {
    let p = start();
    let w = world(&p);
    fixture(&p, &w.org, "notes", &standard_files());
    connect(&p, &w, "notes");
    let other = p.ok(p.post("/orgs", &w.op, json!({"name": "Globex", "slug": "globex"})))["org"]
        ["id"]
        .as_str()
        .unwrap()
        .to_string();
    p.ok(p.put(
        &repo_path(&other),
        &w.op,
        json!({"url": "https://git.globex.test/g/k.git"}),
    ));
    let b = settle(&p, &w.op, &other);
    assert!(b["unreachableSince"].is_number(), "{b}");
    assert!(!b["lastError"]["message"].as_str().unwrap().is_empty(), "{b}");
    assert_eq!(b["counts"]["entries"], 0, "{b}");

    let a = p.ok(p.get(&repo_path(&w.org), &w.op));
    assert_eq!(a["counts"]["entries"], 4, "{a}");
    assert_eq!(a["lastError"], Value::Null, "{a}");
    assert_eq!(a["unreachableSince"], Value::Null, "{a}");
}

#[test]
fn a_manifest_that_is_not_json_is_a_root_fault() {
    let p = start();
    let w = world(&p);
    fixture(
        &p,
        &w.org,
        "notes",
        &[
            ("mini-knowledge.json", "{ not json"),
            ("workspaces/engineering/how-we-release.md", "# How we release\n"),
        ],
    );
    let s = connect(&p, &w, "notes");
    let faults = s["faults"].as_array().unwrap();
    assert_eq!(faults.len(), 1, "{s}");
    assert_eq!(faults[0]["folder"], "", "{s}");
    assert!(
        faults[0]["message"].as_str().unwrap().contains("mini-knowledge.json"),
        "{s}"
    );
    assert!(
        !skipped(&s).iter().any(|(path, _)| path == "mini-knowledge.json"),
        "{s}"
    );
    // While the manifest is broken, not even the slug matches the folder to the Engineering workspace.
    assert_eq!(s["unattached"], json!(["workspaces/engineering"]), "{s}");
}

#[test]
fn a_deleted_ssh_key_is_an_error() {
    let p = start();
    let w = world(&p);
    add_key(&p, &w.org, "deploy");
    p.ok(p.put(
        &repo_path(&w.org),
        &w.op,
        json!({"url": "ssh://git@git.acme.test/acme/k.git", "sshKey": "deploy"}),
    ));
    settle(&p, &w.op, &w.org);
    std::fs::remove_file(
        data_dir(&p)
            .join("knowledge")
            .join("keys")
            .join(&w.org)
            .join("deploy"),
    )
    .unwrap();
    let s = sync_failing(&p, &w);
    assert_eq!(s["syncing"], false, "{s}");
    assert!(
        s["lastError"]["message"].as_str().unwrap().contains("SSH key"),
        "{s}"
    );
}

#[test]
fn a_changed_address_indexes_only_the_new_repository() {
    let p = start();
    let w = world(&p);
    fixture(&p, &w.org, "notes", &standard_files());
    let first = connect(&p, &w, "notes");
    fixture(&p, &w.org, "other", &[("org/only.md", "# Only\n")]);
    p.ok(p.put(&repo_path(&w.org), &w.op, json!({"url": "local:other"})));
    let s = poll(&p, &w.op, &w.org, "the second repository's index", |s| {
        s["syncing"] == false
            && s["indexedCommit"].is_string()
            && s["indexedCommit"] != first["indexedCommit"]
    });
    assert_eq!(s["counts"]["entries"], 1, "{s}");
    assert_eq!(entry_paths(&p, &w.org), ["org/only.md"]);
}

#[test]
fn a_first_sync_larger_than_one_chunk_is_written_in_chunks() {
    let p = start();
    let w = world(&p);
    // More than `CHUNK_ENTRIES` (200) entries: the run opens, writes chunk by chunk, and closes.
    let paths: Vec<String> = (0..205).map(|i| format!("org/notes/n{i:03}.md")).collect();
    let files: Vec<(&str, &str)> = paths.iter().map(|path| (path.as_str(), "# A note\n")).collect();
    fixture(&p, &w.org, "notes", &files);
    let s = connect(&p, &w, "notes");
    assert_eq!(s["counts"]["entries"], 205, "{s}");
    assert!(s["indexedCommit"].is_string(), "{s}");
    assert_eq!(s["lastError"], Value::Null, "{s}");
    assert_eq!(entry_paths(&p, &w.org), paths);
}

#[test]
fn members_hear_that_knowledge_changed() {
    let p = start();
    let c = crew(&p);
    let repo = fixture(&p, &c.w.org, "notes", &standard_files());
    connect(&p, &c.w, "notes");
    let stream = p.sse(&format!("/orgs/{}/events", c.w.org), &c.rahul, None);
    assert_eq!(stream.next_event(WAIT).expect("ready").event, "ready");

    commit(&repo, &[("org/news.md", Some("# News\nSomething new.\n"))]);
    let done = sync(&p, &c.w);
    let got = stream
        .collect_until("knowledge.updated", WAIT)
        .expect("a knowledge.updated frame");
    let event = got.last().unwrap().json();
    assert_eq!(event["data"]["commit"], done["indexedCommit"], "{event}");
    assert_eq!(event["scope"], json!({"kind": "org"}));
    let keys: Vec<&String> = event["data"].as_object().unwrap().keys().collect();
    assert_eq!(keys, ["commit"], "{event}");
}

#[test]
fn a_portal_without_a_repository_has_no_knowledge_rows() {
    let p = start();
    let w = world(&p);
    std::thread::sleep(Duration::from_millis(200));
    let audit = p.ok(p.get(&format!("/orgs/{}/audit", w.org), &w.op));
    let actions: Vec<&str> = audit["audit"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["action"].as_str().unwrap())
        .collect();
    assert!(
        actions.iter().all(|a| !a.starts_with("knowledge.")),
        "{actions:?}"
    );
    assert!(!data_dir(&p).join("knowledge").exists());
}

// Browsing, reading and searching: every answer is checked against the caller's standing at the time of the call.

const SALARIES: &str = "workspaces/engineering/private/salaries.md";
const RELEASE: &str = "workspaces/engineering/how-we-release.md";
const CAPTURED: &str = "workspaces/engineering/_captured/2026-11-23.md";

/// The repository of the read tests: Engineering open to its members with priya approving, a folder below it only
/// priya may read, a captured note that asks to be shared with clients, and a Support workspace with no rules.
fn read_files() -> Vec<(&'static str, &'static str)> {
    vec![
        ("org/start-here.md", "# Start here\nWelcome.\n"),
        ("org/links/vpn.md", VPN),
        (
            "workspaces/engineering/ACCESS",
            "read workspace:engineering\napprove priya@acme.test\n",
        ),
        (RELEASE, "# How we release\nWe ship on the release train.\n"),
        (
            "workspaces/engineering/private/ACCESS",
            "read priya@acme.test\n",
        ),
        (
            SALARIES,
            "# Salaries\nThe release bonus is paid in March.\n",
        ),
        (
            CAPTURED,
            "---\ntitle: Standup notes\nshare: client\n---\nNotes from the standup.\n",
        ),
        (
            "workspaces/support/macros.md",
            "# Macros\nCanned replies.\n",
        ),
    ]
}

/// The crew, with the organisation connected to `read_files` and indexed.
fn read_crew(p: &TestPortal) -> Crew {
    let c = crew(p);
    fixture(p, &c.w.org, "notes", &read_files());
    connect(p, &c.w, "notes");
    c
}

/// Percent-encodes everything but unreserved characters, for a query string.
fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn kn_get(p: &TestPortal, token: &str, org: &str, rest: &str) -> Resp {
    p.get(&format!("/orgs/{org}/knowledge/{rest}"), token)
}

fn tree(p: &TestPortal, token: &str, org: &str, path: &str) -> Value {
    p.ok(kn_get(
        p,
        token,
        org,
        &format!("tree?path={}", encode(path)),
    ))
}

fn entry(p: &TestPortal, token: &str, org: &str, path: &str) -> Resp {
    kn_get(p, token, org, &format!("entries/{path}"))
}

fn search(p: &TestPortal, token: &str, org: &str, q: &str) -> Resp {
    kn_get(p, token, org, &format!("search?q={}", encode(q)))
}

/// The `path` of each item of `v[key]`, in the order given.
fn paths(v: &Value, key: &str) -> Vec<String> {
    v[key]
        .as_array()
        .unwrap_or_else(|| panic!("{key} in {v}"))
        .iter()
        .map(|i| i["path"].as_str().unwrap().to_string())
        .collect()
}

/// The paths of the search results for `q`, sorted.
fn found(p: &TestPortal, token: &str, org: &str, q: &str) -> Vec<String> {
    let mut got = paths(&p.ok(search(p, token, org, q)), "results");
    got.sort();
    got
}

fn folder<'a>(v: &'a Value, path: &str) -> &'a Value {
    v["folders"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["path"] == path)
        .unwrap_or_else(|| panic!("no folder {path} in {v}"))
}

/// What an entry that does not exist answers; every refused read must answer exactly this.
fn missing(p: &TestPortal, c: &Crew) -> Resp {
    let r = entry(p, &c.w.op, &c.w.org, "org/no-such-entry.md");
    assert_eq!(r.0, 404, "{}", r.1);
    r
}

/// The `knowledge.entry.read` rows of the audit log.
fn read_rows(p: &TestPortal, c: &Crew) -> Vec<Value> {
    let audit = p.ok(p.get(
        &format!(
            "/orgs/{}/audit?action=knowledge.entry.read&limit=500",
            c.w.org
        ),
        &c.w.op,
    ));
    audit["audit"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|a| a["action"] == "knowledge.entry.read")
        .cloned()
        .collect()
}

#[test]
fn a_member_browses_what_they_may_see() {
    let p = start();
    let c = read_crew(&p);
    let root = tree(&p, &c.rahul, &c.w.org, "");
    assert_eq!(paths(&root, "folders"), ["org", "workspaces"], "{root}");
    assert_eq!(folder(&root, "org")["label"], "Organisation");
    assert_eq!(folder(&root, "workspaces")["label"], "Workspaces");
    assert_eq!(root["path"], "");

    let ws = tree(&p, &c.rahul, &c.w.org, "workspaces");
    assert_eq!(paths(&ws, "folders"), ["workspaces/engineering"], "{ws}");
    let eng = folder(&ws, "workspaces/engineering");
    assert_eq!(eng["label"], "Engineering");
    assert_eq!(
        eng["scope"],
        json!({"kind": "workspace", "id": c.w.eng, "name": "Engineering"})
    );
    assert_eq!(eng["fault"], false);

    let here = tree(&p, &c.rahul, &c.w.org, "workspaces/engineering");
    assert_eq!(paths(&here, "entries"), [RELEASE], "{here}");
    assert_eq!(
        paths(&here, "folders"),
        ["workspaces/engineering/_captured"],
        "{here}"
    );
    let head = &here["entries"][0];
    assert_eq!(head["title"], "How we release");
    assert_eq!(head["state"], "reviewed");
    assert_eq!(head["share"], "portal");
    assert!(head.get("text").is_none(), "{head}");

    // A path that is not there, or that climbs, is empty rather than an error.
    for path in ["workspaces/nowhere", "workspaces/../org", "/org"] {
        let v = tree(&p, &c.rahul, &c.w.org, path);
        assert_eq!(v["folders"], json!([]), "{path}: {v}");
        assert_eq!(v["entries"], json!([]), "{path}: {v}");
    }
}

#[test]
fn someone_outside_the_workspace_sees_none_of_it() {
    let p = start();
    let c = read_crew(&p);
    let ws = tree(&p, &c.outsider, &c.w.org, "workspaces");
    assert_eq!(paths(&ws, "folders"), ["workspaces/support"], "{ws}");
    let eng = tree(&p, &c.outsider, &c.w.org, "workspaces/engineering");
    assert_eq!(eng["folders"], json!([]), "{eng}");
    assert_eq!(eng["entries"], json!([]), "{eng}");
    assert_eq!(entry(&p, &c.outsider, &c.w.org, RELEASE), missing(&p, &c));
}

#[test]
fn a_deeper_access_file_replaces_the_one_above() {
    let p = start();
    let c = read_crew(&p);
    assert_eq!(entry(&p, &c.rahul, &c.w.org, SALARIES), missing(&p, &c));
    let tree_rahul = tree(&p, &c.rahul, &c.w.org, "workspaces/engineering/private");
    assert_eq!(tree_rahul["entries"], json!([]), "{tree_rahul}");
    let read = p.ok(entry(&p, &c.priya, &c.w.org, SALARIES));
    assert_eq!(read["entry"]["path"], SALARIES);
    assert!(
        read["entry"]["text"]
            .as_str()
            .unwrap()
            .contains("release bonus"),
        "{read}"
    );
    assert!(read["entry"]["commit"].is_string(), "{read}");
}

#[test]
fn search_never_leaks_through_results_or_snippets() {
    let p = start();
    let c = read_crew(&p);
    assert_eq!(found(&p, &c.rahul, &c.w.org, "release"), [RELEASE]);
    assert_eq!(
        found(&p, &c.priya, &c.w.org, "release"),
        [RELEASE, SALARIES]
    );
    assert!(found(&p, &c.outsider, &c.w.org, "release").is_empty());
    assert!(found(&p, &c.rahul, &c.w.org, "bonus").is_empty());
    let v = p.ok(search(&p, &c.rahul, &c.w.org, "release"));
    assert_eq!(v["query"], "release");
    for hit in v["results"].as_array().unwrap() {
        assert!(!hit["snippet"].as_str().unwrap().contains("bonus"), "{hit}");
    }
    assert!(!v.to_string().contains("bonus"), "{v}");
}

#[test]
fn an_owner_reads_everything() {
    let p = start();
    let c = read_crew(&p);
    p.ok(entry(&p, &c.w.op, &c.w.org, SALARIES));
    let private = tree(&p, &c.w.op, &c.w.org, "workspaces/engineering/private");
    assert_eq!(paths(&private, "entries"), [SALARIES]);
}

#[test]
fn a_guest_reads_their_workspace_but_not_org() {
    let p = start();
    let c = read_crew(&p);
    p.ok(entry(&p, &c.lena, &c.w.org, RELEASE));
    assert_eq!(
        entry(&p, &c.lena, &c.w.org, "org/start-here.md"),
        missing(&p, &c)
    );
}

#[test]
fn can_flags_follow_the_rules() {
    let p = start();
    let c = read_crew(&p);
    let ws = tree(&p, &c.priya, &c.w.org, "workspaces");
    assert_eq!(
        folder(&ws, "workspaces/engineering")["canApprove"],
        true,
        "{ws}"
    );
    let ws = tree(&p, &c.rahul, &c.w.org, "workspaces");
    let eng = folder(&ws, "workspaces/engineering");
    assert_eq!(eng["canApprove"], false, "{ws}");
    assert_eq!(eng["canPropose"], true, "{ws}");
}

#[test]
fn reading_a_confidential_entry_is_audited_without_its_text() {
    let p = start();
    let c = read_crew(&p);
    assert!(read_rows(&p, &c).is_empty());
    p.ok(entry(&p, &c.priya, &c.w.org, SALARIES));
    let rows = read_rows(&p, &c);
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["targetKind"], "knowledge", "{}", rows[0]);
    assert_eq!(rows[0]["targetId"], SALARIES, "{}", rows[0]);
    assert_eq!(rows[0]["detail"]["path"], SALARIES, "{}", rows[0]);
    assert!(!rows[0].to_string().contains("bonus"), "{}", rows[0]);

    let vpn = p.ok(entry(&p, &c.priya, &c.w.org, "org/links/vpn.md"));
    assert_eq!(vpn["entry"]["share"], "client");
    assert_eq!(read_rows(&p, &c).len(), 1);
    // A refused read is not a read.
    entry(&p, &c.rahul, &c.w.org, SALARIES);
    assert_eq!(read_rows(&p, &c).len(), 1);
}

#[test]
fn a_confidential_read_fails_when_its_audit_row_cannot_be_written() {
    let p = start();
    let c = read_crew(&p);
    let db = rusqlite::Connection::open(data_dir(&p).join("portal.db")).unwrap();
    db.execute_batch(
        "CREATE TRIGGER no_read_rows BEFORE INSERT ON audit \
         WHEN NEW.action = 'knowledge.entry.read' BEGIN SELECT RAISE(ABORT, 'refused'); END;",
    )
    .unwrap();
    let (status, body) = entry(&p, &c.priya, &c.w.org, SALARIES);
    assert_ne!(status, 200, "{body}");
    assert!(body["error"].is_object(), "{body}");
    assert!(!body.to_string().contains("bonus"), "{body}");
    // An entry shared beyond the portal needs no row and is still read.
    p.ok(entry(&p, &c.priya, &c.w.org, "org/links/vpn.md"));
}

#[test]
fn captured_entries_are_marked_and_stay_on_the_portal() {
    let p = start();
    let c = read_crew(&p);
    let here = tree(&p, &c.rahul, &c.w.org, "workspaces/engineering/_captured");
    assert_eq!(paths(&here, "entries"), [CAPTURED], "{here}");
    assert_eq!(here["entries"][0]["state"], "captured");
    assert_eq!(here["entries"][0]["share"], "portal");
    let read = p.ok(entry(&p, &c.rahul, &c.w.org, CAPTURED));
    assert_eq!(read["entry"]["state"], "captured");
    assert_eq!(read["entry"]["share"], "portal");
    let rows = read_rows(&p, &c);
    assert_eq!(rows.len(), 1, "{rows:?}");
    assert_eq!(rows[0]["targetId"], CAPTURED);
}

#[test]
fn answers_carry_the_commit_and_sync_time() {
    let p = start();
    let c = read_crew(&p);
    let status = p.ok(p.get(&repo_path(&c.w.org), &c.w.op));
    let want = json!({"commit": status["indexedCommit"], "syncedAt": status["lastSyncAt"]});
    assert!(
        want["commit"].is_string() && want["syncedAt"].is_number(),
        "{status}"
    );
    assert_eq!(tree(&p, &c.rahul, &c.w.org, "")["stamp"], want);
    assert_eq!(p.ok(entry(&p, &c.rahul, &c.w.org, RELEASE))["stamp"], want);
    assert_eq!(
        p.ok(search(&p, &c.rahul, &c.w.org, "release"))["stamp"],
        want
    );
}

#[test]
fn reads_work_while_the_remote_is_down() {
    let p = start();
    let c = crew(&p);
    let repo = fixture(&p, &c.w.org, "notes", &read_files());
    connect(&p, &c.w, "notes");
    std::fs::rename(&repo, repo.with_file_name("notes-away")).unwrap();
    sync_failing(&p, &c.w);
    let here = tree(&p, &c.rahul, &c.w.org, "workspaces/engineering");
    assert_eq!(paths(&here, "entries"), [RELEASE]);
    p.ok(entry(&p, &c.rahul, &c.w.org, RELEASE));
    assert_eq!(found(&p, &c.rahul, &c.w.org, "release"), [RELEASE]);
}

#[test]
fn search_input_is_plain_words() {
    let p = start();
    let c = read_crew(&p);
    for q in [
        "\"",
        "*",
        "a OR b",
        "NEAR(a b)",
        "-",
        "title:x",
        "a AND",
        "^release",
        "(release)",
        "release -train",
        "body:bonus",
        "\"release",
    ] {
        let (status, v) = search(&p, &c.rahul, &c.w.org, q);
        assert_eq!(status, 200, "{q}: {v}");
        assert!(!v["results"].to_string().contains("bonus"), "{q}: {v}");
    }
    // Words are words: an operator is looked for, not obeyed.
    assert!(found(&p, &c.priya, &c.w.org, "release OR welcome").is_empty());
    // The last word is a prefix.
    assert_eq!(found(&p, &c.rahul, &c.w.org, "rele"), [RELEASE]);

    for q in ["", "   ", &"x".repeat(201)] {
        let (status, v) = search(&p, &c.rahul, &c.w.org, q);
        assert_eq!(status, 400, "{q:?}: {v}");
        assert_eq!(v["error"]["code"], "invalid_input", "{v}");
    }
    p.ok(search(&p, &c.rahul, &c.w.org, &"x".repeat(200)));

    let one = p.ok(kn_get(&p, &c.priya, &c.w.org, "search?q=release&limit=0"));
    assert_eq!(one["results"].as_array().unwrap().len(), 1, "{one}");
    let all = p.ok(kn_get(&p, &c.priya, &c.w.org, "search?q=release&limit=999"));
    assert_eq!(all["results"].as_array().unwrap().len(), 2, "{all}");
}

/// Whatever a removed member is told, it holds nothing from the repository.
fn refused_everything(p: &TestPortal, c: &Crew) {
    for (status, v) in [
        kn_get(p, &c.rahul, &c.w.org, "tree?path=workspaces%2Fengineering"),
        entry(p, &c.rahul, &c.w.org, RELEASE),
        search(p, &c.rahul, &c.w.org, "release"),
    ] {
        assert!(status == 401 || status == 404, "{status}: {v}");
        assert!(!v.to_string().contains("release"), "{v}");
    }
}

#[test]
fn a_removed_member_reads_nothing() {
    let p = start();
    let c = read_crew(&p);
    p.ok(entry(&p, &c.rahul, &c.w.org, RELEASE));
    p.ok(p.post(
        &format!("/orgs/{}/members/{}/offboard", c.w.org, c.rahul_id),
        &c.w.op,
        json!({}),
    ));
    refused_everything(&p, &c);
}

#[test]
fn a_member_being_offboarded_reads_nothing_while_their_token_still_works() {
    let p = start();
    let c = read_crew(&p);
    p.ok(entry(&p, &c.rahul, &c.w.org, RELEASE));
    let later = mini_portal::mini_contract::now_ms() + 3_600_000;
    let r = p.ok(p.post(
        &format!("/orgs/{}/members/{}/offboard", c.w.org, c.rahul_id),
        &c.w.op,
        json!({"at": later}),
    ));
    assert_eq!(r["member"]["status"], "offboarding");
    p.ok(p.get("/me", &c.rahul));
    refused_everything(&p, &c);
}

#[test]
fn leaving_the_workspace_closes_it_on_the_next_call() {
    let p = start();
    let c = read_crew(&p);
    p.ok(entry(&p, &c.rahul, &c.w.org, RELEASE));
    p.ok(p.delete(
        &format!("/workspaces/{}/members/{}", c.w.eng, c.rahul_id),
        &c.w.op,
    ));
    assert_eq!(entry(&p, &c.rahul, &c.w.org, RELEASE), missing(&p, &c));
    assert!(found(&p, &c.rahul, &c.w.org, "release").is_empty());
    let ws = tree(&p, &c.rahul, &c.w.org, "workspaces");
    assert!(paths(&ws, "folders").is_empty(), "{ws}");
}

#[test]
fn a_path_with_dots_is_not_found() {
    let p = start();
    let c = read_crew(&p);
    let missing = missing(&p, &c);
    // The owner may read everything, so only the path itself can refuse these.
    p.ok(entry(&p, &c.w.op, &c.w.org, "org/start-here.md"));
    for path in [
        "org/../ACCESS",
        "ACCESS",
        "workspaces/engineering/ACCESS",
        "mini-knowledge.json",
        "org/../org/start-here.md",
        "org/%2E%2E/org/start-here.md",
        "org/./start-here.md",
        "%2Forg/start-here.md",
    ] {
        assert_eq!(entry(&p, &c.w.op, &c.w.org, path), missing, "{path}");
    }
}

#[test]
fn a_folder_with_a_broken_access_file_is_open_to_owners_only() {
    let p = start();
    let c = crew(&p);
    let mut files = read_files();
    files.push(("workspaces/support/ACCESS", "write everyone\n"));
    fixture(&p, &c.w.org, "notes", &files);
    connect(&p, &c.w, "notes");
    let ws = tree(&p, &c.outsider, &c.w.org, "workspaces");
    assert!(paths(&ws, "folders").is_empty(), "{ws}");
    assert_eq!(
        entry(&p, &c.outsider, &c.w.org, "workspaces/support/macros.md"),
        missing(&p, &c)
    );
    assert!(found(&p, &c.outsider, &c.w.org, "macros").is_empty());
    let ws = tree(&p, &c.w.op, &c.w.org, "workspaces");
    assert_eq!(folder(&ws, "workspaces/support")["fault"], true, "{ws}");
    p.ok(entry(&p, &c.w.op, &c.w.org, "workspaces/support/macros.md"));
}

#[test]
fn a_fault_is_shown_only_to_those_who_may_read_the_folder() {
    let p = start();
    let c = crew(&p);
    let mut files = read_files();
    files.push(("workspaces/support/ACCESS", "write everyone\n"));
    files.push(("workspaces/support/open/ACCESS", "read org\n"));
    files.push(("workspaces/support/open/faq.md", "# FAQ\n"));
    fixture(&p, &c.w.org, "notes", &files);
    connect(&p, &c.w, "notes");
    // Rahul sees the faulted folder only as the way to a readable folder below it.
    let ws = tree(&p, &c.rahul, &c.w.org, "workspaces");
    assert_eq!(folder(&ws, "workspaces/support")["fault"], false, "{ws}");
    let ws = tree(&p, &c.w.op, &c.w.org, "workspaces");
    assert_eq!(folder(&ws, "workspaces/support")["fault"], true, "{ws}");
}

#[test]
fn without_a_repository_there_is_nothing_to_browse() {
    let p = start();
    let c = crew(&p);
    let v = tree(&p, &c.rahul, &c.w.org, "");
    assert_eq!(v, json!({"connected": false}));
    assert_eq!(
        entry(&p, &c.rahul, &c.w.org, "org/start-here.md"),
        missing(&p, &c)
    );
}
