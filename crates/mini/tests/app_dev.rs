//! `mini app dev` against a stand-in for the host's `/api/v1/dev/link`, through the real binary: the request it
//! sends, the `--json` lines it prints, the host's refusal, and the watch ending when its output is closed.

use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

/// What the host was sent: method, path, JSON body.
type Seen = Vec<(String, String, Value)>;

/// A host that answers `count` requests with `status` and `body`, and returns what it was sent.
fn host(count: usize, status: &str, body: Value) -> (tempfile::TempDir, thread::JoinHandle<Seen>) {
    let profile = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    std::fs::write(
        profile.path().join("runtime.json"),
        json!({ "port": port, "pid": 1, "cliToken": "test-cli-secret", "shellToken": "test-shell-secret" }).to_string(),
    )
    .unwrap();
    let status = status.to_string();
    let handle = thread::spawn(move || {
        let mut seen = Vec::new();
        for _ in 0..count {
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
            assert!(head
                .to_ascii_lowercase()
                .contains("authorization: bearer test-cli-secret"));
            let len: usize = head
                .lines()
                .find_map(|l| {
                    l.to_ascii_lowercase()
                        .strip_prefix("content-length: ")
                        .and_then(|v| v.trim().parse().ok())
                })
                .unwrap_or(0);
            while bytes.len() < header_end + len {
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0);
                bytes.extend_from_slice(&buf[..n]);
            }
            let mut first = head.lines().next().unwrap().split_whitespace();
            let (method, path) = (
                first.next().unwrap().to_string(),
                first.next().unwrap().to_string(),
            );
            let sent: Value = if len == 0 {
                Value::Null
            } else {
                serde_json::from_slice(&bytes[header_end..header_end + len]).unwrap()
            };
            seen.push((method, path, sent));
            let text = body.to_string();
            write!(stream, "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len()).unwrap();
        }
        seen
    });
    (profile, handle)
}

fn app_folder() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let manifest = json!({ "schema": "mini.app/v1", "id": "dev.acme.watched", "name": "Watched", "version": "1.0.0", "publisher": { "id": "acme", "name": "Acme" }, "entry": { "ui": "index.html" }, "views": [{ "id": "main", "title": "Main", "slots": ["pane"] }] });
    std::fs::write(dir.path().join("manifest.json"), manifest.to_string()).unwrap();
    std::fs::write(dir.path().join("index.html"), "<p>hi</p>").unwrap();
    dir
}

#[test]
fn links_the_folder_prints_json_and_ends_when_the_output_closes() {
    let (profile, server) = host(1, "200 OK", json!({ "ok": true }));
    let app = app_folder();
    let mut child = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["app", "dev", "--json", "--profile"])
        .arg(profile.path())
        .arg(app.path())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let stdout = child.stdout.take().unwrap();
    let mut reader = BufReader::new(stdout);
    let mut line = String::new();
    reader.read_line(&mut line).unwrap();
    let event: Value = serde_json::from_str(&line).unwrap();
    assert_eq!(event["event"], "linked");
    assert_eq!(event["id"], "dev.acme.watched");
    let seen = server.join().unwrap();
    assert_eq!(
        (seen[0].0.as_str(), seen[0].1.as_str()),
        ("POST", "/api/v1/dev/link")
    );
    assert_eq!(
        seen[0].2["path"],
        json!(std::fs::canonicalize(app.path())
            .unwrap()
            .display()
            .to_string())
    );
    // Nobody reads the output any more: the next change must end the process instead of relinking forever.
    drop(reader);
    std::fs::write(app.path().join("index.html"), "<p>changed, and longer</p>").unwrap();
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        if child.try_wait().unwrap().is_some() {
            break;
        }
        if Instant::now() > deadline {
            let _ = child.kill();
            panic!("mini app dev kept running after its output was closed");
        }
        thread::sleep(Duration::from_millis(100));
    }
}

#[test]
fn a_host_that_is_not_in_developer_mode_ends_the_command_with_its_reason() {
    let (profile, server) = host(
        1,
        "403 Forbidden",
        json!({ "error": { "code": "forbidden", "message": "Start the host with --dev to link app folders." } }),
    );
    let app = app_folder();
    let out = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["app", "dev", "--json", "--profile"])
        .arg(profile.path())
        .arg(app.path())
        .output()
        .unwrap();
    server.join().unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("Start the host with --dev"));
    assert!(out.stdout.is_empty());
}

/// Runs `mini app dev --build` over a build command that, like `pnpm build --watch`, is a shell with a long-lived child (the
/// shell does not `exec`). Returns the process, its output reader, the events up to the first build line and the child's pid.
#[cfg(unix)]
fn dev_with_a_watcher_child(app: &tempfile::TempDir, profile: &tempfile::TempDir) -> (std::process::Child, BufReader<std::process::ChildStdout>, Vec<Value>, i32) {
    let mut child = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["app", "dev", "--json", "--build", "sleep 600 & echo $!; wait", "--profile"])
        .arg(profile.path())
        .arg(app.path())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let mut reader = BufReader::new(child.stdout.take().unwrap());
    let mut events = Vec::new();
    while !(events.iter().any(|e: &Value| e["event"] == "linked") && events.iter().any(|e: &Value| e["event"] == "build")) {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap() == 0 {
            break;
        }
        events.push(serde_json::from_str(&line).unwrap());
    }
    let pid = events
        .iter()
        .find(|e| e["event"] == "build")
        .and_then(|e| e["line"].as_str()?.parse().ok())
        .expect("a build event with the child's pid");
    (child, reader, events, pid)
}

#[cfg(unix)]
fn alive(pid: i32) -> bool {
    // SAFETY: signal 0 only checks that the process exists.
    unsafe { libc::kill(pid, 0) == 0 }
}

#[cfg(unix)]
fn wait_until_gone(pid: i32) {
    let deadline = Instant::now() + Duration::from_secs(15);
    while alive(pid) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(100));
    }
    assert!(!alive(pid), "the build's child {pid} is still running");
}

#[cfg(unix)]
fn wait_for_exit(child: &mut std::process::Child, why: &str) {
    let deadline = Instant::now() + Duration::from_secs(15);
    while child.try_wait().unwrap().is_none() {
        if Instant::now() > deadline {
            let _ = child.kill();
            panic!("{why}");
        }
        thread::sleep(Duration::from_millis(100));
    }
}

#[cfg(unix)]
#[test]
fn build_output_is_reported_beside_the_links_and_ending_the_watch_ends_the_whole_build() {
    let (profile, server) = host(1, "200 OK", json!({ "ok": true }));
    let app = app_folder();
    let (mut child, reader, events, pid) = dev_with_a_watcher_child(&app, &profile);
    server.join().unwrap();
    assert!(events.iter().any(|e| e["event"] == "linked"));
    assert!(alive(pid));
    // Ending the watch must take the build and the process it started with it: closing the output ends Mini.
    drop(reader);
    std::fs::write(app.path().join("index.html"), "<p>changed, and longer</p>").unwrap();
    wait_for_exit(&mut child, "mini app dev kept running after its output was closed");
    wait_until_gone(pid);
}

#[cfg(unix)]
#[test]
fn a_stop_signal_takes_the_build_and_its_child_with_it() {
    let (profile, server) = host(1, "200 OK", json!({ "ok": true }));
    let app = app_folder();
    let (mut child, _reader, _events, pid) = dev_with_a_watcher_child(&app, &profile);
    server.join().unwrap();
    // SAFETY: plain signal to a process this test started.
    unsafe { libc::kill(child.id() as i32, libc::SIGTERM) };
    wait_for_exit(&mut child, "mini app dev ignored SIGTERM");
    wait_until_gone(pid);
}
