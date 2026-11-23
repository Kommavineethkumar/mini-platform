//! The organisation knowledge repository: connecting, viewing and disconnecting it, with the token masked the same
//! way model provider keys are, and the sync job that clones and indexes a real repository on the portal's disk.

mod common;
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
    let path = std::env::var_os("PATH").unwrap_or_default();
    let out = Command::new("git")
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
        .output()
        .expect("git runs");
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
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
