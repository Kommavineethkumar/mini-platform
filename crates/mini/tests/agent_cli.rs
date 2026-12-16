//! `mini ask`, `runs`, `usage`, `requests wait` and `--as-agent`, run as the real binary against a one-thread mock
//! of the host. Each captured call is `{path, body, asAgent}`.

use serde_json::{json, Value};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

type Calls = Arc<Mutex<Vec<Value>>>;

/// Serves exactly `count` requests. A path listed in `responses` gets that body; any other action call is allowed
/// with `{"text":"done"}`, and any other route answers `[]`.
fn mock(
    count: usize,
    responses: &[(&str, Value)],
) -> (tempfile::TempDir, Calls, thread::JoinHandle<()>) {
    let profile = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    std::fs::write(
        profile.path().join("runtime.json"),
        json!({
            "port": listener.local_addr().unwrap().port(), "pid": 1,
            "cliToken": "test-cli-secret", "shellToken": "test-shell-secret"
        })
        .to_string(),
    )
    .unwrap();
    let responses: Vec<(String, Value)> = responses
        .iter()
        .map(|(path, body)| (path.to_string(), body.clone()))
        .collect();
    let calls = Calls::default();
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
            let headers = String::from_utf8_lossy(&bytes[..header_end]).to_string();
            assert!(headers
                .to_ascii_lowercase()
                .contains("authorization: bearer test-cli-secret"));
            let header = |name: &str| {
                headers.lines().skip(1).find_map(|line| {
                    let (key, value) = line.split_once(':')?;
                    key.eq_ignore_ascii_case(name)
                        .then(|| value.trim().to_string())
                })
            };
            let path = headers
                .lines()
                .next()
                .unwrap()
                .split_whitespace()
                .nth(1)
                .unwrap()
                .to_string();
            let len: usize = header("content-length")
                .and_then(|v| v.parse().ok())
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
            captured.lock().unwrap().push(json!({
                "path": path, "body": body, "asAgent": header("x-mini-as-agent")
            }));
            let response = responses
                .iter()
                .find(|(p, _)| *p == path)
                .map(|(_, body)| body.clone())
                .unwrap_or_else(|| match path.as_str() {
                    "/api/v1/actions/invoke" => json!({"status":"ok","output":{"text":"done"}}),
                    _ => json!([]),
                })
                .to_string();
            write!(
                stream,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                response.len(),
                response
            )
            .unwrap();
        }
    });
    (profile, calls, handle)
}

fn mini(profile: &Path, args: &[&str]) -> Output {
    Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(args)
        .arg("--profile")
        .arg(profile)
        .stdin(Stdio::null())
        .output()
        .unwrap()
}

fn mini_with_stdin(profile: &Path, args: &[&str], input: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_mini"))
        .args(args)
        .arg("--profile")
        .arg(profile)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(input.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

fn stdout(output: &Output) -> String {
    String::from_utf8_lossy(&output.stdout).to_string()
}

fn stderr(output: &Output) -> String {
    String::from_utf8_lossy(&output.stderr).to_string()
}

/// Runs a command that must be refused before anything is sent: the profile has no `runtime.json`, so reaching
/// for the host would fail with a different message.
fn refused_locally(args: &[&str], expected: &str) {
    let profile = tempfile::tempdir().unwrap();
    let output = mini(profile.path(), args);
    assert_eq!(output.status.code(), Some(1), "{args:?}");
    let text = stderr(&output);
    assert!(text.contains(expected), "{args:?}: {text}");
}

const INVOKE: &str = "/api/v1/actions/invoke";

#[test]
fn ask_sends_flags_and_prints_ids() {
    let answer = json!({"status":"ok","output":{
        "text":"hello back","runId":"r1","conversationId":"c1","status":"done","steps":2
    }});
    let (profile, calls, server) = mock(1, &[(INVOKE, answer)]);
    let output = mini(
        profile.path(),
        &[
            "ask",
            "--chat",
            "c1",
            "--mode",
            "read",
            "--plan",
            "--max-steps",
            "3",
            "hi",
            "there",
        ],
    );
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(stdout(&output), "hello back\n");
    let ids = stderr(&output);
    assert!(ids.contains("run: r1") && ids.contains("chat: c1"), "{ids}");
    assert!(
        ids.contains("status: done") && ids.contains("steps: 2"),
        "{ids}"
    );
    server.join().unwrap();
    assert_eq!(
        calls.lock().unwrap()[0]["body"],
        json!({
            "action": "agent.ask.v1",
            "input": {
                "prompt": "hi there", "conversationId": "c1", "mustExist": true, "mode": "read",
                "interactionMode": "plan", "maxSteps": 3
            },
            "waitMs": 600_000
        })
    );
}

#[test]
fn ask_json_prints_the_whole_output() {
    let answer = json!({"status":"ok","output":{"text":"hello back","runId":"r1"}});
    let (profile, calls, server) = mock(1, &[(INVOKE, answer)]);
    let output = mini(
        profile.path(),
        &[
            "ask",
            "hi",
            "--model",
            "m-1",
            "--review",
            "--dry-run",
            "--json",
        ],
    );
    assert!(output.status.success(), "{}", stderr(&output));
    let printed: Value = serde_json::from_str(&stdout(&output)).unwrap();
    assert_eq!(printed, json!({"text":"hello back","runId":"r1"}));
    server.join().unwrap();
    assert_eq!(
        calls.lock().unwrap()[0]["body"]["input"],
        json!({"prompt":"hi","model":"m-1","interactionMode":"review","dryRun":true})
    );
}

#[test]
fn ask_pending_exits_2() {
    let (profile, calls, server) = mock(
        1,
        &[(INVOKE, json!({"status":"pending","request":"req_1"}))],
    );
    let output = mini(profile.path(), &["ask", "hi", "--no-wait"]);
    assert_eq!(output.status.code(), Some(2));
    assert!(
        stdout(&output).is_empty(),
        "nothing to print for a held call"
    );
    assert!(stderr(&output).contains("waiting for approval: request req_1"));
    server.join().unwrap();
    assert_eq!(calls.lock().unwrap()[0]["body"]["waitMs"], 0);
}

#[test]
fn a_held_call_with_json_prints_the_request_as_json() {
    // With --json stdout is one JSON value whatever happened: a script reads the request id from it.
    let (profile, _calls, server) = mock(
        1,
        &[(INVOKE, json!({"status":"pending","request":"req_1"}))],
    );
    let output = mini(profile.path(), &["ask", "hi", "--no-wait", "--json"]);
    assert_eq!(output.status.code(), Some(2));
    let printed: Value = serde_json::from_str(&stdout(&output)).unwrap();
    assert_eq!(printed, json!({"status":"pending","request":"req_1"}));
    assert!(stderr(&output).contains("waiting for approval: request req_1"));
    server.join().unwrap();

    let (profile, _calls, server) = mock(
        1,
        &[(INVOKE, json!({"status":"pending","request":"req_7"}))],
    );
    let output = mini(profile.path(), &["tabs", "--json", "--as-agent", "Demo"]);
    assert_eq!(output.status.code(), Some(2), "{}", stderr(&output));
    let printed: Value = serde_json::from_str(&stdout(&output)).unwrap();
    assert_eq!(printed, json!({"status":"pending","request":"req_7"}));
    server.join().unwrap();
}

#[test]
fn ask_reads_prompt_from_stdin() {
    let (profile, calls, server) = mock(1, &[]);
    let output = mini_with_stdin(profile.path(), &["ask", "-"], "first line\nsecond line\n");
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(stdout(&output), "done\n");
    server.join().unwrap();
    assert_eq!(
        calls.lock().unwrap()[0]["body"]["input"],
        json!({"prompt":"first line\nsecond line"})
    );
}

#[test]
fn ask_rejects_bad_flags_locally() {
    refused_locally(&["ask"], "ask requires a prompt");
    refused_locally(&["ask", "hi", "--mode", "admin"], "--mode must be");
    refused_locally(
        &["ask", "hi", "--plan", "--review"],
        "cannot be used together",
    );
    refused_locally(&["ask", "hi", "--max-steps", "0"], "--max-steps");
    refused_locally(&["ask", "hi", "--max-steps", "many"], "--max-steps");
}

#[test]
fn runs_subcommands_use_expected_actions() {
    let (profile, calls, server) = mock(
        6,
        &[(
            INVOKE,
            json!({"status":"ok","output":{"note":"Asked the run.","runs":[]}}),
        )],
    );
    let commands: &[&[&str]] = &[
        &["runs", "--limit", "5"],
        &["runs", "get", "r1"],
        &["runs", "stop", "r1"],
        &["runs", "pause", "r1"],
        &["runs", "resume", "r1"],
        &["runs", "steer", "r1", "go", "on"],
    ];
    let mut printed = Vec::new();
    for command in commands {
        let output = mini(profile.path(), command);
        assert!(output.status.success(), "{command:?}: {}", stderr(&output));
        printed.push(stdout(&output));
    }
    server.join().unwrap();
    assert_eq!(printed[0], "No runs.\n");
    assert_eq!(printed[2], "Asked the run.\n");
    let expected = [
        ("agent.runs.list.v1", json!({"limit":5})),
        ("agent.run.get.v1", json!({"task":"r1"})),
        ("agent.run.cancel.v1", json!({"task":"r1"})),
        ("agent.run.pause.v1", json!({"task":"r1"})),
        ("agent.run.pause.v1", json!({"task":"r1","resume":true})),
        ("agent.run.steer.v1", json!({"task":"r1","text":"go on"})),
    ];
    let calls = calls.lock().unwrap();
    for (call, (action, input)) in calls.iter().zip(expected) {
        assert_eq!(call["body"]["action"], action);
        assert_eq!(call["body"]["input"], input, "{action}");
    }
}

#[test]
fn runs_rejects_bad_arguments_locally() {
    refused_locally(&["runs", "stop"], "runs stop requires a run id");
    refused_locally(&["runs", "pause"], "requires a run id");
    refused_locally(&["runs", "resume"], "requires a run id");
    refused_locally(&["runs", "get"], "requires a run id");
    refused_locally(&["runs", "steer", "r1"], "the text to send");
    refused_locally(&["runs", "stop", "r1", "r2"], "takes one run id");
    refused_locally(&["runs", "rewind", "r1"], "unknown runs command");
    refused_locally(&["runs", "--limit", "0"], "--limit must be between");
    refused_locally(&["runs", "--limit", "201"], "--limit must be between");
    refused_locally(&["runs", "stop", "r1", "--limit", "5"], "run list only");
}

#[test]
fn runs_prints_a_table_without_control_characters() {
    let runs = json!({"status":"ok","output":{"runs":[{
        "id":"r1","status":"done","steps":3,"model":"m-1","title":"first\n\u{1b}[31mFAKE  ROW",
        "tokens":{"inputTokens":120,"outputTokens":9}
    }]}});
    let (profile, _, server) = mock(1, &[(INVOKE, runs)]);
    let output = mini(profile.path(), &["runs"]);
    assert!(output.status.success(), "{}", stderr(&output));
    server.join().unwrap();
    let text = stdout(&output);
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), 2, "{text}");
    assert!(lines[0].starts_with("ID"));
    assert!(lines[1].starts_with("r1") && lines[1].contains("m-1"));
    assert!(!lines[1].chars().any(char::is_control));
}

#[test]
fn usage_json_totals() {
    let runs = json!({"status":"ok","output":{"runs":[
        {"startedAt":2000,"model":"big","tokens":{"inputTokens":100,"outputTokens":10,"cachedInputTokens":60}},
        {"startedAt":1000,"tokens":{"inputTokens":7,"outputTokens":3,"reasoningTokens":1}}
    ]}});
    let (profile, calls, server) = mock(2, &[(INVOKE, runs)]);
    let output = mini(profile.path(), &["usage", "--json"]);
    assert!(output.status.success(), "{}", stderr(&output));
    let summary: Value = serde_json::from_str(&stdout(&output)).unwrap();
    assert_eq!(
        summary,
        json!({
            "runs": 2,
            "inputTokens": 107, "outputTokens": 13,
            "cachedInputTokens": 60, "cacheWriteInputTokens": 0, "reasoningTokens": 1,
            "from": 1000, "to": 2000,
            "truncated": false,
            "byModel": [
                {"model":"big","runs":1,"inputTokens":100,"outputTokens":10},
                {"model":"(default)","runs":1,"inputTokens":7,"outputTokens":3}
            ]
        })
    );
    // Both rows are far older than a day, and the list came back as long as it was asked for.
    let output = mini(profile.path(), &["usage", "--limit", "2", "--days", "1"]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(
        stdout(&output),
        "0 runs  in 0  out 0  cached 0  cache-write 0  reasoning 0\n(most recent 2 runs only)\n"
    );
    server.join().unwrap();
    let calls = calls.lock().unwrap();
    assert_eq!(calls[0]["body"]["action"], "agent.runs.list.v1");
    assert_eq!(calls[0]["body"]["input"], json!({"limit":200}));
    assert_eq!(calls[1]["body"]["input"], json!({"limit":2}));
    refused_locally(&["usage", "--days", "0"], "--days must be");
    refused_locally(&["usage", "--limit", "500"], "--limit must be");
}

#[test]
fn requests_wait_path_and_exit() {
    let (profile, calls, server) = mock(
        3,
        &[
            (
                "/api/v1/requests/req_1/wait?timeoutMs=5000",
                json!({"id":"req_1","status":"pending"}),
            ),
            (
                "/api/v1/requests/req_2/wait?timeoutMs=30000",
                json!({"id":"req_2","status":"allowed"}),
            ),
        ],
    );
    let pending = mini(
        profile.path(),
        &["requests", "wait", "req_1", "--timeout", "5"],
    );
    assert_eq!(pending.status.code(), Some(2), "{}", stderr(&pending));
    assert_eq!(stdout(&pending), "status: pending\n");
    assert!(stderr(&pending).contains("request req_1"));

    let allowed = mini(profile.path(), &["requests", "wait", "req_2"]);
    assert_eq!(allowed.status.code(), Some(0), "{}", stderr(&allowed));
    assert_eq!(stdout(&allowed), "status: allowed\n");

    let as_json = mini(profile.path(), &["requests", "wait", "req_2", "--json"]);
    assert_eq!(as_json.status.code(), Some(0), "{}", stderr(&as_json));
    let printed: Value = serde_json::from_str(&stdout(&as_json)).unwrap();
    assert_eq!(printed, json!({"id":"req_2","status":"allowed"}));

    server.join().unwrap();
    let calls = calls.lock().unwrap();
    assert_eq!(
        calls[0]["path"],
        "/api/v1/requests/req_1/wait?timeoutMs=5000"
    );
    assert_eq!(
        calls[1]["path"],
        "/api/v1/requests/req_2/wait?timeoutMs=30000"
    );

    refused_locally(&["requests", "wait", "../x"], "invalid request id");
    refused_locally(&["requests", "wait", "a/b"], "invalid request id");
    refused_locally(&["requests", "wait"], "requires one request id");
    refused_locally(
        &["requests", "wait", "req_1", "--timeout", "601"],
        "--timeout must be",
    );
    refused_locally(
        &["requests", "approve", "req_1"],
        "unknown requests command",
    );
    refused_locally(&["requests", "--timeout", "5"], "`requests wait` only");
}

#[test]
fn as_agent_sends_header() {
    let (profile, calls, server) = mock(
        10,
        &[(
            "/api/v1/requests/req_1/wait?timeoutMs=30000",
            json!({"id":"req_1","status":"allowed"}),
        )],
    );
    let commands: &[&[&str]] = &[
        &["ask", "hi"],
        &["runs", "stop", "r1"],
        &["requests", "wait", "req_1"],
        &["usage"],
        &["chats"],
    ];
    for command in commands {
        let mut named = command.to_vec();
        named.extend(["--as-agent", "Demo"]);
        let output = mini(profile.path(), &named);
        assert!(output.status.success(), "{named:?}: {}", stderr(&output));
        let output = mini(profile.path(), command);
        assert!(output.status.success(), "{command:?}: {}", stderr(&output));
    }
    server.join().unwrap();
    let calls = calls.lock().unwrap();
    assert_eq!(calls.len(), 10);
    for pair in calls.chunks(2) {
        assert_eq!(pair[0]["asAgent"], "Demo", "{}", pair[0]);
        assert_eq!(pair[1]["asAgent"], Value::Null, "{}", pair[1]);
        assert_eq!(pair[0]["path"], pair[1]["path"]);
        assert_eq!(pair[0]["body"], pair[1]["body"]);
    }

    // The person's routes refuse the flag, and a bad name never leaves the machine.
    refused_locally(&["requests", "--as-agent", "Demo"], "`requests wait` only");
    refused_locally(&["skills", "--as-agent", "Demo"], "--as-agent");
    refused_locally(&["activity", "--as-agent", "Demo"], "--as-agent");
    refused_locally(&["ask", "hi", "--as-agent", ""], "1 to 60 printable ASCII");
    let long = "a".repeat(61);
    refused_locally(
        &["ask", "hi", "--as-agent", &long],
        "1 to 60 printable ASCII",
    );
    refused_locally(
        &["runs", "stop", "r1", "--as-agent", &long],
        "1 to 60 printable ASCII",
    );
    refused_locally(
        &["open", "https://example.com", "--as-agent", &long],
        "1 to 60 printable ASCII",
    );
    // The host ignores a header that is blank after trimming or is not ASCII, and the call would then run as the
    // person. These names must be refused, on `mini call` too.
    for name in [" ", "   ", " Demo", "Demo ", "Zo\u{eb}", "\u{a0}"] {
        refused_locally(
            &["ask", "hi", "--as-agent", name],
            "1 to 60 printable ASCII",
        );
        refused_locally(
            &["requests", "wait", "req_1", "--as-agent", name],
            "1 to 60 printable ASCII",
        );
        refused_locally(
            &["call", "agent.runs.list.v1", "--as-agent", name],
            "1 to 60 printable ASCII",
        );
    }
}

#[test]
fn shortcuts_exit_2_when_held_and_chats_takes_a_limit() {
    let (profile, calls, server) = mock(
        1,
        &[(INVOKE, json!({"status":"pending","request":"req_7"}))],
    );
    let held = mini(
        profile.path(),
        &["open", "https://example.com", "--as-agent", "Demo"],
    );
    assert_eq!(held.status.code(), Some(2), "{}", stderr(&held));
    assert!(stdout(&held).is_empty());
    assert!(stderr(&held).contains("waiting for approval: request req_7"));
    server.join().unwrap();
    assert_eq!(calls.lock().unwrap()[0]["asAgent"], "Demo");

    let (profile, calls, server) = mock(1, &[]);
    let output = mini(profile.path(), &["chats", "--limit", "5", "--json"]);
    assert!(output.status.success(), "{}", stderr(&output));
    server.join().unwrap();
    assert_eq!(
        calls.lock().unwrap()[0]["body"],
        json!({"action":"agent.conversations.list.v1","input":{"limit":5},"waitMs":600_000})
    );
    refused_locally(&["chats", "--limit", "0"], "--limit must be between");
}

#[test]
fn repl_pending_does_not_kill_the_session() {
    // Scripted: the first line is held, so the script stops there with status 2 and sends nothing more.
    let (profile, calls, server) = mock(
        1,
        &[(INVOKE, json!({"status":"pending","request":"req_1"}))],
    );
    let output = mini_with_stdin(
        profile.path(),
        &["repl"],
        "open https://example.com\ntabs\nexit\n",
    );
    assert_eq!(output.status.code(), Some(2), "{}", stderr(&output));
    assert!(stderr(&output).contains("waiting for approval: request req_1"));
    server.join().unwrap();
    let calls = calls.lock().unwrap();
    assert_eq!(calls.len(), 1, "the held call is the last one sent");
    assert_eq!(calls[0]["body"]["action"], "browser.navigate.v1");
}

#[test]
fn answers_keep_lines_but_not_escape_sequences() {
    let text = "line one\n\tline two\u{1b}[2J\u{7}";
    let answer = json!({"status":"ok","output":{"text": text, "runId":"r1", "status":"done"}});
    let (profile, _calls, server) = mock(2, &[(INVOKE, answer)]);
    for command in [&["ask", "hi"][..], &["runs", "get", "r1"]] {
        let output = mini(profile.path(), command);
        assert!(output.status.success(), "{}", stderr(&output));
        assert_eq!(
            stdout(&output),
            "line one\n\tline two [2J \n",
            "{command:?}"
        );
    }
    server.join().unwrap();
}

// ---------------------------------------------------------------- skills: built-in guides and stubs

#[test]
fn skills_get_builtin_is_offline() {
    // No `runtime.json`: reaching for the host would fail, so success proves the guide came from the binary.
    let profile = tempfile::tempdir().unwrap();
    let output = mini(profile.path(), &["skills", "get", "mini-cli"]);
    assert!(output.status.success(), "{}", stderr(&output));
    let guide = stdout(&output);
    assert!(
        guide.starts_with("# Using Mini from the command line\n"),
        "the frontmatter is stripped: {guide}"
    );
    assert!(guide.contains("--as-agent NAME"));
    assert!(guide.contains("You never run `mini approve` or `mini deny`"));

    let output = mini(profile.path(), &["skills", "get", "mini-cli", "--json"]);
    assert!(output.status.success(), "{}", stderr(&output));
    let value: Value = serde_json::from_str(&stdout(&output)).unwrap();
    assert_eq!(value["name"], "mini-cli");
    assert_eq!(value["source"], "builtin");
    assert_eq!(
        value["version"],
        env!("CARGO_PKG_VERSION"),
        "the guide names the binary it was built into"
    );
    assert_eq!(value["body"], guide);

    let output = mini(profile.path(), &["skills", "list", "--builtin", "--json"]);
    assert!(output.status.success(), "{}", stderr(&output));
    let list: Value = serde_json::from_str(&stdout(&output)).unwrap();
    assert_eq!(list[0]["name"], "mini-cli");
    assert_eq!(list[0]["source"], "builtin");
    assert_eq!(list[0]["bytes"], guide.len());
    let output = mini(profile.path(), &["skills", "--builtin"]);
    assert!(stdout(&output).starts_with("mini-cli  "), "{}", stdout(&output));
}

#[test]
fn skills_get_host_id_calls_read_route() {
    let path = "/api/v1/skills/read?context=current&id=profile%3Ademo";
    let skill = json!({"id": "profile:demo", "name": "demo", "body": "# Demo\nstep one\u{1b}[2J\n"});
    let (profile, calls, server) = mock(2, &[(path, skill.clone())]);
    let output = mini(profile.path(), &["skills", "get", "profile:demo"]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(
        stdout(&output),
        "# Demo\nstep one [2J\n",
        "the body, without the escape"
    );
    let output = mini(profile.path(), &["skills", "get", "profile:demo", "--json"]);
    assert_eq!(serde_json::from_str::<Value>(&stdout(&output)).unwrap(), skill);
    server.join().unwrap();
    let calls = calls.lock().unwrap();
    assert_eq!(calls[0]["path"], path);
    assert_eq!(calls[0]["asAgent"], Value::Null);
}

#[test]
fn skills_list_is_the_hosts_list_as_before() {
    let (profile, calls, server) = mock(2, &[]);
    for command in [&["skills"][..], &["skills", "list", "--json"]] {
        let output = mini(profile.path(), command);
        assert!(output.status.success(), "{command:?}: {}", stderr(&output));
        assert_eq!(stdout(&output), "[]\n");
    }
    server.join().unwrap();
    for call in calls.lock().unwrap().iter() {
        assert_eq!(call["path"], "/api/v1/skills?context=current");
    }
}

#[test]
fn skills_stub_dir_writes_stub() {
    let profile = tempfile::tempdir().unwrap();
    let skills = tempfile::tempdir().unwrap();
    let dir = skills.path().to_str().unwrap();
    let file = skills.path().join("mini-cli").join("SKILL.md");

    let output = mini(profile.path(), &["skills", "stub", "--dir", dir]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(stdout(&output), format!("written {}\n", file.display()));
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.starts_with("---\nname: mini-cli\ndescription: "));
    assert!(text.contains("    mini skills get mini-cli\n"));
    assert!(!text.contains(env!("CARGO_PKG_VERSION")));
    let left: Vec<_> = std::fs::read_dir(file.parent().unwrap())
        .unwrap()
        .map(|e| e.unwrap().file_name())
        .collect();
    assert_eq!(left, ["SKILL.md"], "no temporary file is left");

    // The printed stub is the written one, and a second run changes nothing.
    let output = mini(profile.path(), &["skills", "stub", "mini-cli"]);
    assert_eq!(stdout(&output), text);
    let output = mini(profile.path(), &["skills", "stub", "--dir", dir, "--json"]);
    let report: Value = serde_json::from_str(&stdout(&output)).unwrap();
    assert_eq!(report[0]["outcome"], "unchanged");
    assert_eq!(report[0]["name"], "mini-cli");

    // A file Mini did not write is left alone, with the reason, unless forced.
    std::fs::write(&file, "# mine\n").unwrap();
    let output = mini(profile.path(), &["skills", "stub", "--dir", dir]);
    assert!(output.status.success());
    assert!(stdout(&output).starts_with("skipped "));
    assert!(stderr(&output).contains("--force"), "{}", stderr(&output));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "# mine\n");
    let output = mini(profile.path(), &["skills", "stub", "--dir", dir, "--force"]);
    assert!(stdout(&output).starts_with("updated "));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
}

#[test]
fn skills_refuse_what_they_cannot_do() {
    let skills = tempfile::tempdir().unwrap();
    let missing = skills.path().join("nope");
    refused_locally(&["skills", "stub"], "requires a guide name, or --dir DIR");
    refused_locally(&["skills", "stub", "mini-nope"], "no built-in guide named");
    refused_locally(
        &["skills", "stub", "--dir", missing.to_str().unwrap()],
        "is not an existing folder",
    );
    refused_locally(
        &["skills", "stub", "mini-cli", "--dir", skills.path().to_str().unwrap()],
        "not both",
    );
    refused_locally(&["skills", "install"], "unknown skills command: install");
    refused_locally(&["skills", "get"], "requires one guide name or skill id");
    refused_locally(&["skills", "get", "mini-cli", "--builtin"], "--builtin applies to");
    // Reading a guide runs nothing, and the host's list is the person's: no agent name here.
    refused_locally(
        &["skills", "get", "mini-cli", "--as-agent", "Demo"],
        "--as-agent does not apply to `mini skills`",
    );
    assert_eq!(std::fs::read_dir(skills.path()).unwrap().count(), 0);
}

#[cfg(unix)]
#[test]
fn skills_stub_dir_refuses_a_link_and_exits_1() {
    let profile = tempfile::tempdir().unwrap();
    let skills = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    std::os::unix::fs::symlink(elsewhere.path(), skills.path().join("mini-cli")).unwrap();
    let dir = skills.path().to_str().unwrap();
    for args in [&["skills", "stub", "--dir", dir][..], &["skills", "stub", "--dir", dir, "--force"]] {
        let output = mini(profile.path(), args);
        assert_eq!(output.status.code(), Some(1), "{args:?}");
        assert!(stdout(&output).starts_with("refused "), "{}", stdout(&output));
        assert!(stderr(&output).contains("is a link"), "{}", stderr(&output));
    }
    assert_eq!(std::fs::read_dir(elsewhere.path()).unwrap().count(), 0);

    // The folder the person named may itself be a link (a dotfiles checkout).
    let real = tempfile::tempdir().unwrap();
    let linked = skills.path().join("linked");
    std::os::unix::fs::symlink(real.path(), &linked).unwrap();
    let output = mini(profile.path(), &["skills", "stub", "--dir", linked.to_str().unwrap()]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert!(real.path().join("mini-cli").join("SKILL.md").is_file());
}

// ---------------------------------------------------------------- approve, deny

#[test]
fn approve_and_deny_send_the_persons_decision() {
    let decided = |status: &str| json!({"id": "req_1", "status": status});
    let path = "/api/v1/requests/req_1/decide";
    let (profile, calls, server) = mock(1, &[(path, decided("allowed"))]);
    let output = mini(profile.path(), &["approve", "req_1"]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(stdout(&output), "status: allowed\n");
    server.join().unwrap();
    {
        let calls = calls.lock().unwrap();
        assert_eq!(calls[0]["path"], path);
        assert_eq!(calls[0]["body"], json!({"decision": "allow_once"}));
        assert_eq!(calls[0]["asAgent"], Value::Null, "the person's identity: no agent header");
    }

    let (profile, calls, server) = mock(1, &[(path, decided("denied"))]);
    let output = mini(profile.path(), &["deny", "req_1", "--note", "not today", "--json"]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(serde_json::from_str::<Value>(&stdout(&output)).unwrap(), decided("denied"));
    server.join().unwrap();
    let calls = calls.lock().unwrap();
    assert_eq!(calls[0]["body"], json!({"decision": "deny", "note": "not today"}));
    assert_eq!(calls[0]["asAgent"], Value::Null);
}

#[test]
fn approve_and_deny_refuse_an_agent_name_before_anything_is_sent() {
    for word in ["approve", "deny"] {
        refused_locally(
            &[word, "req_1", "--as-agent", "Demo"],
            "an agent cannot approve or deny a request",
        );
        refused_locally(
            &[word, "--as-agent", "Demo", "req_1"],
            "an agent cannot approve or deny a request",
        );
        refused_locally(&[word], "requires one request id");
        refused_locally(&[word, "req_1", "req_2"], "requires one request id");
        refused_locally(&[word, "../x"], "invalid request id");
        refused_locally(&[word, "req_1", "--note", &"x".repeat(501)], "--note must be at most 500");
    }
}

#[test]
fn activity_changes_pages_and_keeps_finished_writes() {
    let row = |i: i64, result: &str, side: &str| {
        json!({"id": format!("act_{i:03}"), "at": 10_000 - i, "kind": "action.invoke", "summary": "s",
               "result": result, "detail": {"sideEffect": side}})
    };
    // A full first page (200 rows) holds one write; the second page is short, so the log ends there.
    let first: Vec<Value> = (0..200)
        .map(|i| row(i, "ok", if i == 5 { "local" } else { "none" }))
        .collect();
    let second = json!([
        row(200, "ok", "destructive"),
        row(201, "denied", "local"),
        {"id":"act_202","at":9_798,"kind":"capability.call","summary":"s","result":"ok","detail":{}},
        row(203, "ok", "external")
    ]);
    let next = "/api/v1/activity?limit=200&before=9801&beforeId=act_199";
    let (profile, calls, server) = mock(
        4,
        &[
            ("/api/v1/activity?limit=200", Value::Array(first)),
            (next, second),
        ],
    );
    let ids = |output: &Output| -> Vec<String> {
        let rows: Value = serde_json::from_str(&stdout(output)).unwrap();
        rows.as_array()
            .unwrap()
            .iter()
            .map(|r| r["id"].as_str().unwrap().to_string())
            .collect()
    };
    // Stops as soon as it has as many as --limit asks for.
    let output = mini(profile.path(), &["activity", "--changes", "--limit", "2", "--json"]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(ids(&output), ["act_005", "act_200"]);
    // Otherwise reads to the end of the log: no denied row and no row without a side effect.
    let output = mini(profile.path(), &["activity", "--changes"]);
    assert!(output.status.success(), "{}", stderr(&output));
    assert_eq!(ids(&output), ["act_005", "act_200", "act_203"]);
    assert_eq!(stderr(&output), "");
    server.join().unwrap();
    let calls = calls.lock().unwrap();
    let paths: Vec<&str> = calls.iter().map(|c| c["path"].as_str().unwrap()).collect();
    assert_eq!(paths, ["/api/v1/activity?limit=200", next, "/api/v1/activity?limit=200", next]);
    assert!(calls.iter().all(|c| c["asAgent"].is_null()));
    refused_locally(&["activity", "--changes", "--limit", "0"], "--limit must be between 1 and 1000");
    refused_locally(&["activity", "--changes", "extra"], "activity takes no arguments");
    refused_locally(&["activity", "--changes", "--as-agent", "Bot"], "--as-agent");
}
