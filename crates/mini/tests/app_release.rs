//! `mini completions`, `mini app test`, `mini app sign` and `mini app publish`, run through the real binary.
//! Signing is checked with `mini-trust`, publishing against a real `mini-portal` on a port the system picks.

use ed25519_dalek::SigningKey;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

const APP: &str = "com.acme.cli";
/// The Ed25519 key whose seed is 32 bytes of 7, as PKCS#8 PEM. A test key: it signs nothing real.
const KEY_BODY: &str = "MC4CAQAwBQYDK2VwBCIEIAcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcH";

fn mini() -> Command {
    let mut c = Command::new(env!("CARGO_BIN_EXE_mini"));
    // The portal and the stand-in host are on loopback: no proxy of the machine running the tests is in between.
    for v in ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "MINI_PORTAL_TOKEN"] {
        c.env_remove(v);
    }
    c
}

fn text(out: &Output) -> String {
    format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr))
}

fn run(args: &[&str]) -> Output {
    mini().args(args).output().unwrap()
}

/// A built app folder: what `mini app pack` takes.
fn app_folder(version: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let manifest = json!({ "schema": "mini.app/v1", "id": APP, "name": "Cli app", "version": version, "publisher": { "id": "acme", "name": "Acme" }, "entry": { "ui": "index.html" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }] });
    std::fs::write(dir.path().join("manifest.json"), manifest.to_string()).unwrap();
    std::fs::write(dir.path().join("index.html"), "<p>hi</p>").unwrap();
    dir
}

fn packed(dir: &Path, version: &str) -> PathBuf {
    let app = app_folder(version);
    let out = dir.join(format!("{APP}-{version}.minipkg"));
    let r = run(&["app", "pack", app.path().to_str().unwrap(), "--out", out.to_str().unwrap()]);
    assert!(r.status.success(), "{}", text(&r));
    out
}

fn key_file(dir: &Path) -> PathBuf {
    let path = dir.join("publisher.pem");
    std::fs::write(&path, format!("-----BEGIN PRIVATE KEY-----\n{KEY_BODY}\n-----END PRIVATE KEY-----\n")).unwrap();
    path
}

fn s(p: &Path) -> &str {
    p.to_str().unwrap()
}

// ---------------------------------------------------------------- completions

#[test]
fn completions_print_a_script_for_each_shell_and_refuse_any_other() {
    for shell in ["bash", "zsh", "fish"] {
        let out = run(&["completions", shell]);
        assert!(out.status.success(), "{shell}: {}", text(&out));
        let script = String::from_utf8(out.stdout).unwrap();
        for word in ["doctor", "completions", "publish", "federation-key"] {
            assert!(script.contains(word), "{shell}: {word} is missing");
        }
    }
    let out = run(&["completions", "powershell"]);
    assert!(!out.status.success() && text(&out).contains("bash|zsh|fish"), "{}", text(&out));
    assert!(!run(&["completions"]).status.success());
    let help = String::from_utf8(run(&["--help"]).stdout).unwrap();
    assert!(help.contains("mini completions bash|zsh|fish"), "the help does not list completions");
}

/// What bash offers for `words` (the last one is being typed), using the printed script.
#[cfg(unix)]
fn bash_completes(script: &Path, words: &[&str]) -> Vec<String> {
    let program = format!(
        "source '{}' || exit 3; COMP_WORDS=({}); COMP_CWORD={}; _mini; printf '%s\\n' \"${{COMPREPLY[@]}}\"",
        script.display(),
        words.iter().map(|w| format!("'{w}'")).collect::<Vec<_>>().join(" "),
        words.len() - 1
    );
    let out = Command::new("bash").args(["--norc", "--noprofile", "-c", &program]).output().unwrap();
    assert!(out.status.success(), "{}", text(&out));
    String::from_utf8(out.stdout).unwrap().lines().filter(|l| !l.is_empty()).map(str::to_string).collect()
}

#[cfg(unix)]
#[test]
fn the_bash_script_loads_and_completes_commands_and_their_second_word() {
    if Command::new("bash").arg("--version").output().is_err() {
        eprintln!("skipped: no bash on this machine");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let script = dir.path().join("mini.bash");
    std::fs::write(&script, run(&["completions", "bash"]).stdout).unwrap();
    assert_eq!(bash_completes(&script, &["mini", "comp"]), ["completions"]);
    assert_eq!(bash_completes(&script, &["mini", "app", "p"]), ["pack", "publish"]);
    assert_eq!(bash_completes(&script, &["mini", "completions", ""]), ["bash", "zsh", "fish"]);
    assert_eq!(bash_completes(&script, &["mini", "--ver"]), ["--version"]);
    // A file name comes next: the script offers nothing and bash completes files itself.
    assert!(bash_completes(&script, &["mini", "app", "pack", ""]).is_empty());
}

// ---------------------------------------------------------------- app test

/// An app project: a manifest that passes the check, and a package.json whose test script is `script`.
fn project(test_script: Option<&str>) -> tempfile::TempDir {
    let dir = app_folder("1.0.0");
    let scripts = test_script.map_or(json!({}), |t| json!({ "test": t }));
    std::fs::write(dir.path().join("package.json"), json!({ "name": "cli-app", "scripts": scripts }).to_string()).unwrap();
    dir
}

#[test]
fn app_test_runs_the_check_and_then_the_apps_own_tests_in_its_folder() {
    let dir = project(Some("echo ran > tests-ran.txt"));
    let out = run(&["app", "test", s(dir.path())]);
    let said = text(&out);
    assert!(out.status.success(), "{said}");
    assert!(said.contains(&format!("ok: {APP} 1.0.0")), "the check's own line is missing: {said}");
    assert!(said.contains("check passed, tests passed."), "{said}");
    assert!(dir.path().join("tests-ran.txt").is_file(), "the test script did not run in the app's folder");
}

#[test]
fn app_test_fails_when_the_tests_fail_even_though_the_check_passes() {
    let dir = project(Some("exit 3"));
    let out = run(&["app", "test", s(dir.path())]);
    assert_eq!(out.status.code(), Some(1), "{}", text(&out));
    assert!(text(&out).contains("check passed, tests failed."), "{}", text(&out));
}

#[test]
fn app_test_fails_when_the_check_fails_and_still_runs_the_tests() {
    let dir = project(Some("echo ran > tests-ran.txt"));
    let mut manifest: Value = serde_json::from_slice(&std::fs::read(dir.path().join("manifest.json")).unwrap()).unwrap();
    manifest["version"] = json!("not a version");
    std::fs::write(dir.path().join("manifest.json"), manifest.to_string()).unwrap();
    let check = run(&["app", "check", s(dir.path())]);
    let out = run(&["app", "test", s(dir.path())]);
    let said = text(&out);
    assert_eq!((check.status.code(), out.status.code()), (Some(1), Some(1)), "{said}");
    // The same check: every line `mini app check` printed is in the output of `mini app test`.
    for line in String::from_utf8_lossy(&check.stdout).lines() {
        assert!(said.contains(line), "`mini app check` said {line:?}, `mini app test` did not: {said}");
    }
    assert!(said.contains("check failed, tests passed."), "{said}");
    assert!(dir.path().join("tests-ran.txt").is_file());
}

#[test]
fn app_test_says_so_when_there_are_no_tests_and_takes_another_command() {
    let dir = project(None);
    let out = run(&["app", "test", s(dir.path())]);
    assert!(out.status.success(), "{}", text(&out));
    assert!(text(&out).contains("No tests ran"), "{}", text(&out));

    let out = run(&["app", "test", s(dir.path()), "--run", "exit 1"]);
    assert_eq!(out.status.code(), Some(1), "{}", text(&out));
    let out = run(&["app", "test", s(dir.path()), "--run", "echo other > other.txt"]);
    assert!(out.status.success() && dir.path().join("other.txt").is_file(), "{}", text(&out));

    // A package file has no tests to run.
    let pkg = packed(dir.path(), "1.0.0");
    let out = run(&["app", "test", s(&pkg)]);
    assert!(!out.status.success() && text(&out).contains("is not a folder"), "{}", text(&out));
}

#[cfg(unix)]
#[test]
fn app_test_finds_the_tools_the_project_installed() {
    use std::os::unix::fs::PermissionsExt;
    let dir = project(Some("project-test-tool"));
    let bin = dir.path().join("node_modules/.bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("project-test-tool"), "#!/bin/sh\necho tool > tool-ran.txt\n").unwrap();
    std::fs::set_permissions(bin.join("project-test-tool"), std::fs::Permissions::from_mode(0o755)).unwrap();
    let out = run(&["app", "test", s(dir.path())]);
    assert!(out.status.success() && dir.path().join("tool-ran.txt").is_file(), "{}", text(&out));
}

// ---------------------------------------------------------------- app sign

fn content(package: &Path) -> mini_host::apps::release_signature::PackageContent {
    mini_host::apps::release_signature::inspect_package_content(std::fs::read(package).unwrap()).unwrap()
}

/// The role a verifier would hold for this publisher: one key, known by `key_id`, set up apart from the package.
fn publisher_role(key_id: &str) -> mini_trust::RoleKeys {
    let key = SigningKey::from_bytes(&[7; 32]).verifying_key();
    mini_trust::RoleKeys::new(1, BTreeMap::from([(key_id.to_string(), key)])).unwrap()
}

#[test]
fn a_signed_package_verifies_with_mini_trust_and_a_changed_one_does_not() {
    let dir = tempfile::tempdir().unwrap();
    let pkg = packed(dir.path(), "1.0.0");
    let before = content(&pkg);
    assert!(before.detached.is_none());

    let out = run(&["app", "sign", s(&pkg), "--key", s(&key_file(dir.path())), "--key-id", "acme-2026"]);
    let said = text(&out);
    assert!(out.status.success(), "{said}");
    assert!(said.contains(&format!("Signed {APP} 1.0.0")) && said.contains("acme-2026"), "{said}");
    assert!(!said.contains(KEY_BODY) && !said.contains(&"07".repeat(32)), "the private key was printed: {said}");

    // The signed file is still a package an install accepts, with the same content and now a signature on it.
    let check = run(&["app", "check", s(&pkg)]);
    assert!(check.status.success(), "{}", text(&check));
    let signed = content(&pkg);
    assert_eq!(signed.digest, before.digest, "signing changed what is signed");
    let detached = signed.detached.expect("signature.json is in the package");
    let payload = mini_trust::root::package_signature_payload(signed.digest);
    publisher_role("acme-2026").verify(&payload, &detached).expect("mini-trust accepts the signature");

    // Another key id, or content that changed after signing, does not verify.
    assert!(publisher_role("someone-else").verify(&payload, &detached).is_err());
    let mut other = signed.digest;
    other[0] ^= 1;
    assert!(publisher_role("acme-2026").verify(&mini_trust::root::package_signature_payload(other), &detached).is_err());

    // Signing again gives the same file, and --out leaves the input alone.
    let first = std::fs::read(&pkg).unwrap();
    let copy = dir.path().join("copy.minipkg");
    let out = run(&["app", "sign", s(&pkg), "--key", s(&key_file(dir.path())), "--key-id", "acme-2026", "--out", s(&copy)]);
    assert!(out.status.success(), "{}", text(&out));
    assert_eq!(std::fs::read(&pkg).unwrap(), first);
    assert_eq!(std::fs::read(&copy).unwrap(), first);
}

#[test]
fn signing_without_a_key_id_uses_the_public_keys_fingerprint() {
    let dir = tempfile::tempdir().unwrap();
    let pkg = packed(dir.path(), "1.0.0");
    let out = run(&["app", "sign", s(&pkg), "--key", s(&key_file(dir.path()))]);
    assert!(out.status.success(), "{}", text(&out));
    let public = SigningKey::from_bytes(&[7; 32]).verifying_key().to_bytes();
    let id = hex::encode(Sha256::digest(public));
    assert!(text(&out).contains(&id) && text(&out).contains(&hex::encode(public)), "{}", text(&out));
    let signed = content(&pkg);
    publisher_role(&id).verify(&mini_trust::root::package_signature_payload(signed.digest), &signed.detached.unwrap()).unwrap();
}

#[test]
fn a_bad_key_or_package_signs_nothing_and_never_shows_the_key() {
    let dir = tempfile::tempdir().unwrap();
    let pkg = packed(dir.path(), "1.0.0");
    let original = std::fs::read(&pkg).unwrap();

    let bad_key = dir.path().join("bad.pem");
    std::fs::write(&bad_key, "-----BEGIN PRIVATE KEY-----\nc2VjcmV0LXNlY3JldC1zZWNyZXQ=\n-----END PRIVATE KEY-----\n").unwrap();
    let out = run(&["app", "sign", s(&pkg), "--key", s(&bad_key)]);
    assert!(!out.status.success() && text(&out).contains("not an Ed25519 private key"), "{}", text(&out));
    assert!(!text(&out).contains("c2VjcmV0"), "the key file's text was printed: {}", text(&out));
    assert_eq!(std::fs::read(&pkg).unwrap(), original);

    let out = run(&["app", "sign", s(&pkg)]);
    assert!(!out.status.success() && text(&out).contains("--key"), "{}", text(&out));
    let out = run(&["app", "sign", s(&pkg), "--key", s(&key_file(dir.path())), "--key-id", "not a key id"]);
    assert!(!out.status.success(), "{}", text(&out));
    assert_eq!(std::fs::read(&pkg).unwrap(), original);

    let not_a_package = dir.path().join("broken.minipkg");
    std::fs::write(&not_a_package, b"not a zip").unwrap();
    let out = run(&["app", "sign", s(&not_a_package), "--key", s(&key_file(dir.path()))]);
    assert!(!out.status.success(), "{}", text(&out));
    assert_eq!(std::fs::read(&not_a_package).unwrap(), b"not a zip");
}

// ---------------------------------------------------------------- app publish

fn http(method: &str, url: &str, bearer: Option<&str>, body: Option<Value>) -> (u16, Value) {
    let a: ureq::Agent = ureq::Agent::config_builder().http_status_as_error(false).proxy(None).timeout_global(Some(Duration::from_secs(20))).build().into();
    let auth = bearer.map(|t| format!("Bearer {t}"));
    let mut resp = if method == "GET" {
        let mut b = a.get(url);
        if let Some(x) = &auth {
            b = b.header("Authorization", x);
        }
        b.call().unwrap()
    } else {
        let mut b = a.post(url);
        if let Some(x) = &auth {
            b = b.header("Authorization", x);
        }
        b.send_json(body.unwrap_or(json!({}))).unwrap()
    };
    let st = resp.status().as_u16();
    (st, resp.body_mut().read_json().unwrap_or(Value::Null))
}

fn publish(args: &[&str], stdin: Option<&str>, token_env: Option<&str>) -> Output {
    let mut c = mini();
    c.arg("app").arg("publish").args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    if let Some(t) = token_env {
        c.env("MINI_PORTAL_TOKEN", t);
    }
    let mut child = c.spawn().unwrap();
    child.stdin.take().unwrap().write_all(stdin.unwrap_or_default().as_bytes()).unwrap();
    child.wait_with_output().unwrap()
}

#[test]
fn publish_sends_the_package_to_a_real_portal_and_reports_listed_or_waiting() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let portal = rt
        .block_on(mini_portal::serve(mini_portal::PortalConfig {
            data_dir: dir.path().join("portal"),
            listen: "127.0.0.1:0".parse().unwrap(),
            public_url: None,
            seed_demo: false,
            closed: Some(false),
            seed_packages: vec![],
            federation: None,
            federation_insecure_local: None,
            shared_bots: None,
        }))
        .unwrap();
    let (root, api) = (portal.url().to_string(), portal.api_url());
    let code = rt.block_on(portal.state().store.write(|tx| mini_portal::setup_code::issue(tx))).unwrap();
    let (st, ops) = http("POST", &format!("{api}/auth/register"), None, Some(json!({"email": "ops@acme.test", "name": "Ops", "password": "correct horse", "setupCode": code})));
    assert_eq!(st, 200, "{ops}");
    let ops_token = ops["token"].as_str().unwrap().to_string();
    let (st, org) = http("POST", &format!("{api}/orgs"), Some(&ops_token), Some(json!({"name": "Acme", "slug": "acme"})));
    assert_eq!(st, 200, "{org}");
    let org_id = org["org"]["id"].as_str().unwrap().to_string();
    let (st, dev) = http("POST", &format!("{api}/auth/register"), None, Some(json!({"email": "dev@acme.test", "name": "Dev", "password": "correct horse"})));
    assert_eq!(st, 200, "{dev}");
    let dev_token = dev["token"].as_str().unwrap().to_string();

    // A signed package, to the publisher's own account, token from a file: listed at once.
    let pkg = packed(dir.path(), "1.0.0");
    let signed = run(&["app", "sign", s(&pkg), "--key", s(&key_file(dir.path()))]);
    assert!(signed.status.success(), "{}", text(&signed));
    let token_file = dir.path().join("token");
    std::fs::write(&token_file, format!("{ops_token}\n")).unwrap();
    let out = publish(&[s(&pkg), "--scope", "user", "--portal", &root, "--token-file", s(&token_file)], None, None);
    let said = text(&out);
    assert!(out.status.success(), "{said}");
    assert!(said.contains(&format!("Published {APP} 1.0.0 to your own account.")), "{said}");
    assert!(!said.contains(&ops_token), "the token was printed: {said}");
    let (st, versions) = http("GET", &format!("{api}/packages/{APP}/versions"), Some(&ops_token), None);
    assert_eq!(st, 200, "{versions}");
    let sha = hex::encode(Sha256::digest(std::fs::read(&pkg).unwrap()));
    assert!(versions.to_string().contains(&sha), "the portal does not hold the bytes that were sent: {versions}");

    // The same version again is refused by the portal, in its words, and the command fails.
    let out = publish(&[s(&pkg), "--scope", "user", "--portal", &api, "--token-stdin"], Some(&format!("{ops_token}\n")), None);
    assert_eq!(out.status.code(), Some(1), "{}", text(&out));
    assert!(text(&out).contains("already exists. Bump the version"), "{}", text(&out));

    // The version the portal has, listed in the organization too: no upload, the listings route.
    let out = publish(&[s(&pkg), "--scope", &format!("org:{org_id}"), "--list-only", "--portal", &root, "--json"], None, Some(&ops_token));
    assert!(out.status.success(), "{}", text(&out));
    let listed: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!((listed["listing"]["status"].as_str(), listed["listing"]["scope"]["kind"].as_str().or(listed["listing"]["scopeKind"].as_str())), (Some("approved"), Some("org")), "{listed}");
    let (_, listings) = http("GET", &format!("{api}/orgs/{org_id}/listings"), Some(&ops_token), None);
    assert!(listings.to_string().contains(APP), "{listings}");

    // Someone who cannot approve the public catalog: the package goes in and waits for an approver.
    let other = app_folder("1.0.0");
    let mut manifest: Value = serde_json::from_slice(&std::fs::read(other.path().join("manifest.json")).unwrap()).unwrap();
    manifest["id"] = json!("com.acme.waiting");
    std::fs::write(other.path().join("manifest.json"), manifest.to_string()).unwrap();
    let waiting = dir.path().join("waiting.minipkg");
    assert!(run(&["app", "pack", s(other.path()), "--out", s(&waiting)]).status.success());
    let out = publish(&[s(&waiting), "--scope", "public", "--portal", &root], None, Some(&dev_token));
    let said = text(&out);
    assert!(out.status.success(), "{said}");
    assert!(said.contains("Sent com.acme.waiting 1.0.0 for approval in the public catalog."), "{said}");
    let (st, pending) = http("GET", &format!("{api}/listings/pending?scope=public"), Some(&ops_token), None);
    assert_eq!(st, 200, "{pending}");
    assert!(pending.to_string().contains("com.acme.waiting"), "{pending}");

    // A scope the person may not publish to, and a token the portal does not know: refused, nothing printed of the token.
    let next = packed(dir.path(), "1.0.1");
    let out = publish(&[s(&next), "--scope", &format!("org:{org_id}"), "--portal", &root], None, Some(&dev_token));
    assert_eq!(out.status.code(), Some(1), "{}", text(&out));
    assert!(text(&out).contains("was not published"), "{}", text(&out));
    let out = publish(&[s(&next), "--scope", "user", "--portal", &root], None, Some("wrong-token-value"));
    assert_eq!(out.status.code(), Some(1), "{}", text(&out));
    assert!(!text(&out).contains("wrong-token-value"), "{}", text(&out));
    let (_, versions) = http("GET", &format!("{api}/packages/{APP}/versions"), Some(&ops_token), None);
    assert!(!versions.to_string().contains("1.0.1"), "a refused publish reached the catalog: {versions}");

    rt.block_on(portal.shutdown());
}

#[test]
fn publish_needs_a_scope_a_valid_package_and_a_token_that_is_not_an_argument() {
    let dir = tempfile::tempdir().unwrap();
    let pkg = packed(dir.path(), "1.0.0");
    // Nothing listens here; every case below must stop before the network.
    let portal = "http://127.0.0.1:9";

    let out = publish(&[s(&pkg), "--portal", portal], None, Some("t"));
    assert!(!out.status.success() && text(&out).contains("--scope"), "{}", text(&out));
    let out = publish(&[s(&pkg), "--scope", "team", "--portal", portal], None, Some("t"));
    assert!(!out.status.success() && text(&out).contains("unknown scope"), "{}", text(&out));
    let out = publish(&[s(&pkg), "--scope", "org", "--portal", portal], None, Some("t"));
    assert!(!out.status.success() && text(&out).contains("org:ID"), "{}", text(&out));

    let out = publish(&[s(&pkg), "--scope", "user", "--portal", portal], None, None);
    assert!(!out.status.success() && text(&out).contains("no portal sign-in token"), "{}", text(&out));
    // Plain http to another computer would send the token for anyone on the way to read: refused before the token is used.
    let out = publish(&[s(&pkg), "--scope", "user", "--portal", "http://portal.example.com"], None, Some("secret-token-value"));
    assert!(!out.status.success() && text(&out).contains("https://"), "{}", text(&out));
    assert!(!text(&out).contains("secret-token-value"), "{}", text(&out));
    let out = publish(&[s(&pkg), "--scope", "user", "--portal", portal, "--token", "secret-token-value"], None, None);
    assert!(!out.status.success() && text(&out).contains("never given as an argument"), "{}", text(&out));
    assert!(!text(&out).contains("secret-token-value"), "{}", text(&out));

    let broken = dir.path().join("broken.minipkg");
    std::fs::write(&broken, b"not a zip").unwrap();
    let out = publish(&[s(&broken), "--scope", "user", "--portal", portal], None, Some("t"));
    assert!(!out.status.success() && text(&out).contains("would not install"), "{}", text(&out));
}

/// A stand-in for the running Mini: answers one request with `body` and returns the path and JSON it was sent.
fn host(status: &'static str, body: Value) -> (tempfile::TempDir, std::thread::JoinHandle<(String, Value)>) {
    let profile = tempfile::tempdir().unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::fs::write(profile.path().join("runtime.json"), json!({ "port": port, "pid": 1, "cliToken": "test-cli-secret", "shellToken": "test-shell-secret" }).to_string()).unwrap();
    let handle = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut bytes = Vec::new();
        let mut buf = [0; 4096];
        let header_end = loop {
            let n = stream.read(&mut buf).unwrap();
            assert!(n > 0);
            bytes.extend_from_slice(&buf[..n]);
            if let Some(i) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                break i + 4;
            }
        };
        let head = String::from_utf8_lossy(&bytes[..header_end]).to_string();
        assert!(head.to_ascii_lowercase().contains("authorization: bearer test-cli-secret"));
        let len: usize = head.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length: ").and_then(|v| v.trim().parse().ok())).unwrap_or(0);
        while bytes.len() < header_end + len {
            let n = stream.read(&mut buf).unwrap();
            assert!(n > 0);
            bytes.extend_from_slice(&buf[..n]);
        }
        let path = head.lines().next().unwrap().split_whitespace().nth(1).unwrap().to_string();
        let sent: Value = serde_json::from_slice(&bytes[header_end..header_end + len]).unwrap();
        let text = body.to_string();
        write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len()).unwrap();
        (path, sent)
    });
    (profile, handle)
}

#[test]
fn without_a_portal_address_the_running_mini_publishes_with_its_own_account() {
    let dir = tempfile::tempdir().unwrap();
    let pkg = packed(dir.path(), "1.0.0");
    let (profile, seen) = host("200 OK", json!({ "listing": { "status": "pending" } }));
    let out = publish(&[s(&pkg), "--scope", "workspace:ws_1", "--required", "--account", "acct_1", "--profile", s(profile.path())], None, None);
    let said = text(&out);
    assert!(out.status.success(), "{said}");
    assert!(said.contains(&format!("Sent {APP} 1.0.0 for approval in workspace ws_1.")), "{said}");
    let (path, sent) = seen.join().unwrap();
    assert_eq!(path, "/api/v1/packages/publish");
    assert_eq!(sent["scope"], json!({ "kind": "workspace", "id": "ws_1" }));
    assert_eq!((sent["availability"].as_str(), sent["account"].as_str()), (Some("required"), Some("acct_1")));
    assert!(Path::new(sent["path"].as_str().unwrap()).is_absolute() && sent["path"].as_str().unwrap().ends_with(".minipkg"), "{sent}");

    // Mini's own refusal reaches the person, and the command fails.
    let (profile, seen) = host("400 Bad Request", json!({ "error": { "code": "invalid_input", "message": "account is required" } }));
    let out = publish(&[s(&pkg), "--scope", "user", "--profile", s(profile.path())], None, None);
    assert_eq!(out.status.code(), Some(1), "{}", text(&out));
    assert!(text(&out).contains("account is required"), "{}", text(&out));
    seen.join().unwrap();
}

// ---------------------------------------------------------------- a signed package at install, and `mini update`

/// A real host on a port the system picks, built knowing the test key under the id `acme-2026`. The command finds it
/// through the profile's runtime.json, as it finds a running Mini.
fn host_knowing_the_test_key(rt: &tokio::runtime::Runtime, profile: &Path) -> mini_host::RunningHost {
    let key = SigningKey::from_bytes(&[7; 32]);
    let known = mini_trust::package::PublisherKeys::new([("acme-2026".to_string(), key.verifying_key())].into_iter().collect()).unwrap();
    rt.block_on(async { mini_host::HostBuilder::new(profile).memory_keystore().port(0).ui_dir(None).publishers(known).build().unwrap().serve().await.unwrap() })
}

/// The same package with one file's bytes changed and everything else, the signature included, as it was.
fn with_changed_page(package: &Path, out: &Path) {
    let mut zip = zip::ZipArchive::new(std::fs::File::open(package).unwrap()).unwrap();
    let mut w = zip::ZipWriter::new(std::fs::File::create(out).unwrap());
    for i in 0..zip.len() {
        let mut f = zip.by_index(i).unwrap();
        let name = f.name().unwrap().to_string();
        let mut bytes = Vec::new();
        f.read_to_end(&mut bytes).unwrap();
        if name == "index.html" {
            bytes = b"<p>not what was signed</p>".to_vec();
        }
        w.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
        w.write_all(&bytes).unwrap();
    }
    w.finish().unwrap();
}

#[test]
fn an_install_checks_the_signature_mini_app_sign_wrote() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    let host = host_knowing_the_test_key(&rt, &profile);
    let key = key_file(dir.path());
    let install = |pkg: &Path, yes: bool| {
        let mut args = vec!["app", "install", s(pkg), "--profile", s(&profile)];
        if yes {
            args.push("--yes");
        }
        mini().args(&args).stdin(Stdio::null()).output().unwrap()
    };

    // Signed by a key this Mini was built with: installs without a question and says what was checked.
    let known = packed(dir.path(), "1.0.0");
    let r = run(&["app", "sign", s(&known), "--key", s(&key), "--key-id", "acme-2026"]);
    assert!(r.status.success(), "{}", text(&r));
    let r = install(&known, false);
    let said = text(&r);
    assert!(r.status.success() && said.contains("Signed with a key this Mini knows (acme-2026).") && said.contains("Installed Cli app 1.0.0"), "{said}");

    // The same package with a file changed after signing is refused, in plain words.
    let changed = dir.path().join("changed.minipkg");
    with_changed_page(&known, &changed);
    let r = install(&changed, true);
    let said = text(&r);
    assert!(!r.status.success() && said.contains("was changed after it was signed") && said.contains("was not installed"), "{said}");

    // Signed under a key id this Mini does not know: it says unknown publisher and waits for an answer.
    let stranger = packed(dir.path(), "1.0.1");
    let r = run(&["app", "sign", s(&stranger), "--key", s(&key), "--key-id", "someone-else"]);
    assert!(r.status.success(), "{}", text(&r));
    let r = install(&stranger, false);
    let said = text(&r);
    assert!(!r.status.success() && said.contains("Signed by an unknown publisher. Mini cannot check who made it.") && said.contains("needs your answer"), "{said}");
    let r = install(&stranger, true);
    let said = text(&r);
    assert!(r.status.success() && said.contains("Signed by an unknown publisher.") && said.contains("Installed Cli app 1.0.1"), "{said}");

    // Not signed: installs as before, and is called unsigned.
    let plain = packed(dir.path(), "1.0.2");
    let r = install(&plain, false);
    let said = text(&r);
    assert!(r.status.success() && said.contains("Not signed. Mini cannot check who made it.") && said.contains("Installed Cli app 1.0.2"), "{said}");
    rt.block_on(host.stop()).unwrap();
}

#[test]
fn update_reports_through_the_running_mini_and_installs_nothing() {
    let rt = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let profile = dir.path().join("profile");
    let host = host_knowing_the_test_key(&rt, &profile);
    let version = env!("CARGO_PKG_VERSION");
    // A test build names no release page, so there is nothing to check or install: both forms say the sentence About shows.
    for args in [vec!["update", "--check"], vec!["update"], vec!["update", "--check", "--even-if-off"]] {
        let mut all = args.clone();
        all.extend(["--profile", s(&profile)]);
        let r = run(&all);
        let said = text(&r);
        assert!(r.status.success(), "{said}");
        if mini_host::app_update::release_repo().is_none() {
            assert_eq!(said.trim(), format!("You have Mini {version}. This build has no release page to check."), "{args:?}");
        }
    }
    let r = run(&["update", "--check", "--json", "--profile", s(&profile)]);
    let status: Value = serde_json::from_slice(&r.stdout).unwrap_or_else(|_| panic!("{}", text(&r)));
    assert_eq!(status["current"], version);
    assert_eq!(status["install"]["supported"], false, "a host without a window never replaces itself: {status}");
    // The help says what the command never does, and names the flag that looks past the off switch.
    let help = text(&run(&["update", "--help"]));
    assert!(help.contains("never downloads or installs") && help.contains("Install and restart") && help.contains("--even-if-off"), "{help}");
    let r = run(&["update", "--bogus"]);
    assert!(!r.status.success(), "{}", text(&r));
    // No running Mini: a plain refusal, nothing else.
    rt.block_on(host.stop()).unwrap();
    let empty = dir.path().join("empty");
    std::fs::create_dir_all(&empty).unwrap();
    let r = run(&["update", "--check", "--profile", s(&empty)]);
    assert!(!r.status.success() && text(&r).contains("Mini is not running"), "{}", text(&r));
}
