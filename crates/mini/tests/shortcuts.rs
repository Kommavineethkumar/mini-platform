use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

fn mock(
    count: usize,
) -> (
    tempfile::TempDir,
    Arc<Mutex<Vec<Value>>>,
    thread::JoinHandle<()>,
) {
    let profile = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    std::fs::write(profile.path().join("runtime.json"), json!({"port":listener.local_addr().unwrap().port(),"pid":1,"cliToken":"test-cli-secret","shellToken":"test-shell-secret"}).to_string()).unwrap();
    let calls = Arc::new(Mutex::new(Vec::new()));
    let captured = calls.clone();
    let handle = thread::spawn(move || {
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
            let headers = String::from_utf8_lossy(&bytes[..header_end]);
            assert!(headers
                .to_ascii_lowercase()
                .contains("authorization: bearer test-cli-secret"));
            let path = headers
                .lines()
                .next()
                .unwrap()
                .split_whitespace()
                .nth(1)
                .unwrap()
                .to_string();
            let len: usize = headers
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
            let body: Value = if len == 0 {
                Value::Null
            } else {
                serde_json::from_slice(&bytes[header_end..header_end + len]).unwrap()
            };
            captured
                .lock()
                .unwrap()
                .push(json!({"path": path, "body": body}));
            let response = match path.as_str() {
                "/api/v1/status" => json!({"version":"test"}),
                "/api/v1/apps?context=current" => json!([{"id":"app","name":"App","manifest":{"capabilities":[{"id":"net.fetch","hosts":["api.example"]}]}}]),
                "/api/v1/accounts" => json!([{"portalUrl":"https://user:secret@portal.example/path?token=secret"}]),
                "/api/v1/models/providers" => json!([{"baseUrl":"https://model.example/v1?key=secret"}]),
                "/api/v1/mcp/servers" => json!({"servers":[{"url":"https://mcp.example/sse?token=secret"}]}),
                "/api/v1/engines" => json!({"current":"system","engines":[]}),
                "/api/v1/vault/status" => json!({"locked":true}),
                "/api/v1/actions/invoke" => json!({"status":"ok","output":{"text":"done"}}),
                _ => json!([]),
            }.to_string();
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", response.len(), response).unwrap();
        }
    });
    (profile, calls, handle)
}

#[test]
fn doctor_reports_egress_without_secrets() {
    let (profile, _, server) = mock(7);
    let output = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["doctor", "--json", "--egress", "--profile"])
        .arg(profile.path())
        .output()
        .unwrap();
    server.join().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(!text.contains("secret"));
    let result: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(result["runtime"]["hostRunning"], true);
    assert_eq!(result["egress"]["portals"][0], "https://portal.example");
    assert_eq!(
        result["egress"]["modelProviders"][0],
        "https://model.example"
    );
    assert_eq!(result["egress"]["mcpServers"][0], "https://mcp.example");
    assert_eq!(result["egress"]["appHosts"][0]["host"], "api.example");
}

#[test]
fn doctor_reports_providers_and_mcp_without_secrets() {
    let (profile, calls, server) = mock(7);
    std::fs::write(
        profile.path().join("mcp.json"),
        json!({"mcpServers":{"remote":{"url":"https://mcp.example/?token=secret","env":{"KEY":"secret"}}}}).to_string(),
    )
    .unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["doctor", "--json", "--profile"])
        .arg(profile.path())
        .output()
        .unwrap();
    server.join().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(!text.contains("secret"), "{text}");
    let value: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value["runtime"]["exists"], true);
    assert_eq!(value["runtime"]["readable"], true);
    assert_eq!(value["runtime"]["hostRunning"], true);
    assert!(value.get("egress").is_none());
    // The mock's provider and server carry only an address with a secret in it: none of it is shown.
    assert_eq!(
        value["providers"],
        json!([{"id":null,"name":null,"kind":null,"default":false,"models":0,"hasKey":false}])
    );
    // The running host's list wins over the file.
    assert_eq!(value["mcp"]["exists"], true);
    assert_eq!(
        value["mcp"]["servers"],
        json!([{"name":null,"enabled":null,"status":null}])
    );
    let calls = calls.lock().unwrap();
    assert!(calls.iter().any(|c| c["path"] == "/api/v1/mcp/servers"));
}

#[test]
fn doctor_reads_providers_from_the_profile_when_the_host_is_down() {
    let profile = tempfile::tempdir().unwrap();
    let store = mini_host::mini_store::Store::open(&profile.path().join("mini.db")).unwrap();
    store
        .kv_set(
            "core:models",
            "providers",
            &json!([{"id":"p1","name":"Work","kind":"anthropic","apiKeyItem":"item_secret","models":["a","b"],"default":true}]),
        )
        .unwrap();
    drop(store);
    std::fs::write(
        profile.path().join("mcp.json"),
        json!({"mcpServers":{"files":{"command":"npx","args":["secret"],"env":{"KEY":"secret"}},"old":{"url":"https://secret.example","disabled":true}}}).to_string(),
    )
    .unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["doctor", "--json", "--profile"])
        .arg(profile.path())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let text = String::from_utf8(output.stdout).unwrap();
    assert!(!text.contains("secret"), "{text}");
    let value: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(value["runtime"], json!({"exists":false,"readable":false,"permissions0600":null,"hostRunning":false}));
    assert_eq!(
        value["providers"],
        json!([{"id":"p1","name":"Work","kind":"anthropic","default":true,"models":2,"hasKey":true}])
    );
    assert_eq!(
        value["mcp"]["servers"],
        json!([{"name":"files","enabled":true},{"name":"old","enabled":false}])
    );
    assert!(value["mcp"].get("problem").is_none());
}

#[test]
fn shortcuts_and_scripted_repl_invoke_actions() {
    let (profile, calls, server) = mock(5);
    let out = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["ask", "hello", "world", "--no-wait", "--json", "--profile"])
        .arg(profile.path())
        .output()
        .unwrap();
    assert!(out.status.success());
    let mut child = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["repl", "--profile"])
        .arg(profile.path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(b"open https://example.com\nsnapshot tab1\nfill e1 hello world\ncall example.action {\"x\":1}\nexit\n").unwrap();
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success());
    assert!(!String::from_utf8_lossy(&output.stdout).contains("mini>"));
    server.join().unwrap();
    let calls = calls.lock().unwrap();
    assert_eq!(
        calls[0]["body"],
        json!({"action":"agent.ask.v1","input":{"prompt":"hello world"},"waitMs":0})
    );
    assert_eq!(calls[1]["body"]["action"], "browser.navigate.v1");
    assert_eq!(calls[2]["body"]["input"]["tabId"], "tab1");
    assert_eq!(calls[3]["body"]["input"]["text"], "hello world");
    assert_eq!(calls[4]["body"]["input"], json!({"x":1}));
}

#[test]
fn doctor_inspects_offline_store() {
    let profile = tempfile::tempdir().unwrap();
    let store = mini_host::mini_store::Store::open(&profile.path().join("mini.db")).unwrap();
    store
        .kv_set("core:models", "providers", &json!([{"kind":"openai"}]))
        .unwrap();
    store
        .account_upsert(&mini_host::mini_store::AccountRow {
            id: "a".into(),
            portal_url: "https://portal.example/path?secret=x".into(),
            user: json!({}),
            me: json!({}),
            status: "offline".into(),
            token_item: None,
            created_at: 0,
            updated_at: 0,
        })
        .unwrap();
    drop(store);
    std::fs::write(
        profile.path().join("mcp.json"),
        json!({"mcpServers":{"remote":{"url":"https://mcp.example/path?token=x"}}}).to_string(),
    )
    .unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(["doctor", "--json", "--egress", "--profile"])
        .arg(profile.path())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let value: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(value["runtime"]["hostRunning"], false);
    assert_eq!(value["portalAccounts"]["count"], 1);
    assert_eq!(value["egress"]["portals"][0], "https://portal.example");
    assert_eq!(
        value["egress"]["modelProviders"][0],
        "https://api.openai.com"
    );
    assert_eq!(value["egress"]["mcpServers"][0], "https://mcp.example");
}

#[test]
fn browser_and_host_shortcuts_use_expected_routes() {
    let (profile, calls, server) = mock(10);
    let commands: &[&[&str]] = &[
        &["open", "https://example.com"],
        &["tabs", "--json"],
        &["snapshot", "--tab", "t"],
        &["click", "e2", "--tab", "t"],
        &["text", "--tab", "t"],
        &["chats"],
        &["runs"],
        &["activity", "--limit", "4"],
        &["requests"],
        &["skills"],
    ];
    for command in commands {
        let output = Command::new(env!("CARGO_BIN_EXE_mini"))
            .args(*command)
            .arg("--profile")
            .arg(profile.path())
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{command:?}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }
    server.join().unwrap();
    let calls = calls.lock().unwrap();
    let actions = [
        "browser.navigate.v1",
        "browser.tabs.list.v1",
        "browser.snapshot.v1",
        "browser.click.v1",
        "browser.read.v1",
        "agent.conversations.list.v1",
        "agent.runs.list.v1",
    ];
    for (call, action) in calls.iter().zip(actions) {
        assert_eq!(call["body"]["action"], action);
    }
    assert_eq!(calls[3]["body"]["input"], json!({"tabId":"t","ref":"e2"}));
    assert_eq!(calls[7]["path"], "/api/v1/activity?limit=4");
    assert_eq!(calls[8]["path"], "/api/v1/requests?status=pending");
    assert_eq!(calls[9]["path"], "/api/v1/skills?context=current");
}
