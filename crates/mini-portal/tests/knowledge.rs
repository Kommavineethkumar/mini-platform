//! The organisation knowledge repository: connecting, viewing and disconnecting it, with the token masked the same
//! way model provider keys are. Nothing is cloned or indexed here.

mod common;
use common::*;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;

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

    let got = p.ok(p.get(&path, &w.op));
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
    assert!(!got.to_string().contains("ghp_abcdefgh"), "GET body: {got}");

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
