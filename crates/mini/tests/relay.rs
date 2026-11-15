use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::{Command, Output};
use std::thread;
use std::time::{Duration, Instant};

fn profile() -> tempfile::TempDir {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../target/relay-stage2");
    std::fs::create_dir_all(&dir).unwrap();
    tempfile::tempdir_in(dir).unwrap()
}

fn command(profile: &Path) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_mini"));
    command.arg("relay").env("MINI_HOME", profile);
    // Local credentials must never go through a proxy, regardless of environment.
    for name in [
        "HTTP_PROXY",
        "http_proxy",
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        command.env(name, "http://127.0.0.1:1");
    }
    command.env_remove("NO_PROXY").env_remove("no_proxy");
    command
}

fn mock(
    profile: &Path,
    status: u16,
    body: String,
    extra_headers: &str,
) -> thread::JoinHandle<(String, Value)> {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    std::fs::write(
        profile.join("runtime.json"),
        json!({
            "port": listener.local_addr().unwrap().port(), "pid": 1,
            "cliToken": "test-cli-secret", "shellToken": "test-shell-secret"
        })
        .to_string(),
    )
    .unwrap();
    let extra_headers = extra_headers.to_owned();
    thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(e)
                    if e.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < deadline =>
                {
                    thread::sleep(Duration::from_millis(10))
                }
                Err(e) => panic!("mock did not receive a relay request: {e}"),
            }
        };
        // The listener is non-blocking only so the accept loop above can time out. Whether an accepted socket
        // inherits that mode is platform-specific (Windows and the BSDs/macOS inherit it, Linux does not); a
        // non-blocking socket ignores the read timeout and fails `read_line` with `WouldBlock` before the request has
        // arrived. The connection itself must always be blocking.
        stream.set_nonblocking(false).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        stream
            .set_write_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut reader = BufReader::new(&mut stream);
        let mut request_line = String::new();
        reader.read_line(&mut request_line).unwrap();
        let (mut length, mut authorized) = (0, false);
        loop {
            let mut line = String::new();
            assert!(reader.read_line(&mut line).unwrap() > 0);
            if line == "\r\n" {
                break;
            }
            let (name, value) = line.split_once(':').unwrap();
            if name.eq_ignore_ascii_case("content-length") {
                length = value.trim().parse::<usize>().unwrap();
            }
            if name.eq_ignore_ascii_case("authorization") {
                authorized = value.trim() == "Bearer test-cli-secret";
            }
        }
        assert!(authorized, "CLI must use the selected profile's CLI bearer");
        let mut bytes = vec![0; length];
        reader.read_exact(&mut bytes).unwrap();
        let request_body = if bytes.is_empty() {
            Value::Null
        } else {
            serde_json::from_slice(&bytes).unwrap()
        };
        write!(stream, "HTTP/1.1 {status} Mock\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n{extra_headers}\r\n{body}", body.len()).unwrap();
        (request_line.trim().to_owned(), request_body)
    })
}

fn success(output: Output) -> Value {
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(output.stderr.is_empty());
    serde_json::from_slice(&output.stdout).unwrap()
}

#[test]
fn commands_use_local_management_routes_and_preserve_json() {
    let cases = [
        (
            vec!["status"],
            "GET /api/v1/relay HTTP/1.1",
            Value::Null,
            json!({"config":{"enabled":false},"status":{"phase":"stopped"},"capabilities":{"scopes":["full","read-only"]}}),
        ),
        (
            vec!["start"],
            "POST /api/v1/relay/start HTTP/1.1",
            json!({}),
            json!({"status":{"phase":"running"}}),
        ),
        (
            vec!["stop"],
            "POST /api/v1/relay/stop HTTP/1.1",
            json!({}),
            json!({"status":{"phase":"stopped"}}),
        ),
        (
            vec!["test"],
            "POST /api/v1/relay/test HTTP/1.1",
            json!({}),
            json!({"ok":true,"systemDnsUntouched":true}),
        ),
        (
            vec!["sessions"],
            "GET /api/v1/relay/sessions HTTP/1.1",
            Value::Null,
            json!({"sessions":[{"id":"session-1_a","label":"Phone","createdAt":1,"lastSeenAt":2,"expiresAt":3,"scope":"read-only"}]}),
        ),
        (
            vec!["revoke", "session-1_a"],
            "DELETE /api/v1/relay/sessions/session-1_a HTTP/1.1",
            Value::Null,
            json!({"revoked":true}),
        ),
    ];
    for (args, route, body, response) in cases {
        let profile = profile();
        let server = mock(profile.path(), 200, response.to_string(), "");
        // Explicit --profile must win over MINI_HOME.
        let output = command(profile.path())
            .env("MINI_HOME", profile.path().join("unused"))
            .args(args)
            .arg("--json")
            .arg("--profile")
            .arg(profile.path())
            .output()
            .unwrap();
        let (request, request_body) = server.join().unwrap();
        assert_eq!(success(output), response);
        assert_eq!(request, route);
        assert_eq!(request_body, body);
    }
}

#[test]
fn pair_defaults_to_full_and_accepts_both_scopes() {
    for (args, scope) in [
        (vec!["pair"], "full"),
        (vec!["pair", "--scope", "full", "--json"], "full"),
        (vec!["--json", "--scope", "read-only", "pair"], "read-only"),
    ] {
        let profile = profile();
        let invitation = json!({"token":"invitation-secret","url":"https://relay.example/#pair=invitation-secret","expiresAt":123,"scope":scope});
        let server = mock(profile.path(), 200, invitation.to_string(), "");
        let output = command(profile.path()).args(args).output().unwrap();
        let (request, body) = server.join().unwrap();
        assert_eq!(success(output), invitation);
        assert_eq!(request, "POST /api/v1/relay/pair HTTP/1.1");
        assert_eq!(body, json!({"scope":scope}));
    }
}

#[test]
fn invalid_arguments_fail_before_runtime_discovery() {
    let profile = profile();
    for args in [
        vec![],
        vec!["unknown"],
        vec!["revoke"],
        vec!["revoke", ""],
        vec!["revoke", "../stop"],
        vec!["revoke", "id?token=secret"],
        vec!["revoke", "id", "extra"],
        vec!["status", "extra"],
        vec!["pair", "--scope", "admin"],
        vec!["pair", "--scope"],
        vec!["status", "--scope", "full"],
        vec!["start", "--unknown"],
    ] {
        let output = command(profile.path()).args(&args).output().unwrap();
        assert!(!output.status.success(), "accepted {args:?}");
        assert!(output.stdout.is_empty());
        assert!(
            !String::from_utf8_lossy(&output.stderr).contains("cannot read the Mini host runtime"),
            "validated too late: {args:?}"
        );
    }
    for args in [vec!["--help"], vec!["pair", "-h"]] {
        let output = command(profile.path()).args(args).output().unwrap();
        assert!(output.status.success());
        let help = String::from_utf8(output.stdout).unwrap();
        assert!(help.contains("--scope full|read-only"));
        assert!(help.contains("sessions"));
    }
}

#[test]
fn errors_never_print_api_bodies_or_parser_secrets() {
    for (status, response) in [
        (
            401,
            json!({"error":{"message":"test-cli-secret invitation-secret"}}).to_string(),
        ),
        (500, "<html>test-cli-secret invitation-secret</html>".into()),
        (200, "test-cli-secret invalid json invitation-secret".into()),
    ] {
        let profile = profile();
        let server = mock(profile.path(), status, response, "");
        let output = command(profile.path())
            .args(["pair", "--json"])
            .output()
            .unwrap();
        server.join().unwrap();
        assert!(!output.status.success());
        assert!(output.stdout.is_empty());
        let stderr = String::from_utf8(output.stderr).unwrap();
        assert!(!stderr.contains("secret"), "{stderr}");
        if status != 200 {
            assert!(stderr.contains(&format!("HTTP {status}")));
        }
    }
}

#[test]
fn redirects_are_not_followed() {
    let profile = profile();
    let destination = TcpListener::bind("127.0.0.1:0").unwrap();
    destination.set_nonblocking(true).unwrap();
    let headers = format!(
        "Location: http://127.0.0.1:{}/secret\r\n",
        destination.local_addr().unwrap().port()
    );
    let server = mock(
        profile.path(),
        302,
        json!({"token":"secret"}).to_string(),
        &headers,
    );
    let output = command(profile.path()).arg("status").output().unwrap();
    server.join().unwrap();
    assert!(!output.status.success());
    assert!(output.stdout.is_empty());
    assert!(!String::from_utf8_lossy(&output.stderr).contains("secret"));
    assert_eq!(
        destination.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[test]
fn missing_or_invalid_runtime_and_unreachable_host_fail_safely() {
    let profile = profile();
    let check = || {
        let output = command(profile.path()).arg("status").output().unwrap();
        assert!(!output.status.success());
        assert!(output.stdout.is_empty());
        assert!(!String::from_utf8_lossy(&output.stderr).contains("secret"));
    };
    check();
    std::fs::write(
        profile.path().join("runtime.json"),
        json!({"port":"test-cli-secret"}).to_string(),
    )
    .unwrap();
    check();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    std::fs::write(
        profile.path().join("runtime.json"),
        json!({"port":port,"pid":1,"cliToken":"test-cli-secret","shellToken":"test-shell-secret"})
            .to_string(),
    )
    .unwrap();
    check();
}
