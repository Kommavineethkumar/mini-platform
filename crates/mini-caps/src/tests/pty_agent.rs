//! The terminal's agent tracking end to end: what the scanner reads, what a session reports, and real zsh/bash
//! sessions started with shell integration.
#![allow(clippy::await_holding_lock)] // PTY_LOCK serializes the pty tests on purpose
use super::pty::PTY_LOCK;
use crate::agent_status::{AgentEvent, Mark};
use crate::pty::*;
use crate::testutil::*;
use base64::Engine;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn b64(s: &str) -> String {
    base64::engine::general_purpose::STANDARD.encode(s)
}

fn marks(chunks: &[&[u8]]) -> Vec<Mark> {
    let mut sc = OscScanner::default();
    chunks.iter().flat_map(|c| sc.feed(c).marks).collect()
}

fn opts(shell: &str, args: &[&str], env: &[(&str, &str)]) -> SpawnOptions {
    SpawnOptions {
        cwd: std::env::temp_dir(),
        shell: Some(shell.into()),
        args: Some(args.iter().map(|s| s.to_string()).collect()),
        cols: 120,
        rows: 24,
        env: env.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(),
        owner: Some("dev.term".into()),
    }
}

/// Everything the session has printed, once `needle` is in it (or the time is up).
async fn read_until(mgr: &PtyManager, id: &str, needle: &str, timeout: Duration) -> String {
    let (_tx, mut rx, snap) = mgr.attach(id).expect("session");
    let mut all = String::from_utf8_lossy(&snap).into_owned();
    let end = Instant::now() + timeout;
    while !all.contains(needle) {
        let left = end.saturating_duration_since(Instant::now());
        match tokio::time::timeout(left, rx.recv()).await {
            Ok(Ok(chunk)) => all.push_str(&String::from_utf8_lossy(&chunk)),
            _ => break,
        }
    }
    all
}

/// The `agent` values of the `pty.agent` events so far, once there are `n` of them (or the time is up).
fn agent_events(env: &Arc<FakeEnv>, n: usize, timeout: Duration) -> Vec<Value> {
    let end = Instant::now() + timeout;
    loop {
        let evs = env.events_of("pty.agent");
        if evs.len() >= n || Instant::now() >= end {
            return evs.into_iter().map(|e| e.payload["agent"].clone()).collect();
        }
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn the_scanner_reads_mini_sequences_with_either_terminator_and_across_chunks() {
    let cmd = format!("\x1b]7771;cmd;{}\x07", b64("claude --resume"));
    let alias = format!("\x1b]7771;alias;{}\x1b\\", b64("claude --dangerously-skip-permissions"));
    let agent = format!("\x1b]7771;agent;{}\x1b\\", b64(r#"{"v":1,"event":"permission","tool":"Bash","detail":"rm -rf x"}"#));
    let all = format!("out{cmd}{alias}\x1b]133;C\x07{agent}more\x1b]133;D;0\x07");
    let want = marks(&[all.as_bytes()]);
    assert_eq!(want.len(), 5, "{want:?}");
    assert_eq!(want[0], Mark::CommandText("claude --resume".into()));
    assert_eq!(want[1], Mark::Alias("claude --dangerously-skip-permissions".into()));
    assert_eq!(want[2], Mark::CommandStart);
    match &want[3] {
        Mark::Agent(p) => {
            assert_eq!(p.event, AgentEvent::Permission);
            assert_eq!(p.tool.as_deref(), Some("Bash"));
            assert_eq!(p.detail.as_deref(), Some("rm -rf x"));
        }
        other => panic!("{other:?}"),
    }
    assert_eq!(want[4], Mark::CommandEnd);

    // The same bytes cut at every position, the terminators included, read the same.
    let bytes = all.as_bytes();
    for cut in 1..bytes.len() {
        assert_eq!(marks(&[&bytes[..cut], &bytes[cut..]]), want, "cut at {cut}");
    }
    // And one byte at a time.
    let single: Vec<&[u8]> = bytes.chunks(1).collect();
    assert_eq!(marks(&single), want);
}

#[test]
fn the_scanner_drops_what_is_not_a_valid_event() {
    let osc = |body: String| format!("\x1b]7771;{body}\x07").into_bytes();
    // Not base64, not JSON, another version, an unknown kind.
    assert!(marks(&[&osc("agent;!!!not base64!!!".into())]).is_empty());
    assert!(marks(&[&osc(format!("agent;{}", b64("not json")))]).is_empty());
    assert!(marks(&[&osc(format!("agent;{}", b64(r#"{"v":2,"event":"stop"}"#)))]).is_empty());
    assert!(marks(&[&osc(format!("other;{}", b64("x")))]).is_empty());

    // A payload near the limit is longer than an ordinary OSC may be, and still read.
    let big = format!(r#"{{"v":1,"event":"prompt","title":"{}"}}"#, "t".repeat(8000));
    assert!(big.len() <= 8 * 1024);
    match marks(&[&osc(format!("agent;{}", b64(&big)))]).as_slice() {
        [Mark::Agent(p)] => assert_eq!(p.title.as_deref().map(|t| t.chars().count()), Some(200)),
        other => panic!("{other:?}"),
    }
    // One over the limit is dropped, and so is one too long to carry; the scanner reads on afterwards.
    let over = format!(r#"{{"v":1,"event":"prompt","title":"{}"}}"#, "t".repeat(8 * 1024));
    let mut bytes = osc(format!("agent;{}", b64(&over)));
    bytes.extend(osc(format!("agent;{}", b64(&"x".repeat(40_000)))));
    bytes.extend(osc(format!("agent;{}", b64(r#"{"v":1,"event":"stop"}"#))));
    match marks(&[&bytes]).as_slice() {
        [Mark::Agent(p)] => assert_eq!(p.event, AgentEvent::Stop),
        other => panic!("{other:?}"),
    }
}

#[test]
fn the_scanner_reads_notifications_and_tmux_passthrough() {
    assert_eq!(marks(&[b"\x1b]9;Build finished\x07"]), vec![Mark::Notify("Build finished".into())]);
    assert_eq!(marks(&[b"\x1b]777;notify;Codex;Turn complete\x1b\\"]), vec![Mark::Notify("Codex: Turn complete".into())]);
    // Progress reports and other numbered OSC 9 forms are not notifications; a bare bell is not one either.
    assert!(marks(&[b"\x1b]9;4;1;50\x07\x1b]9;12\x07\x07"]).is_empty());
    // Inside tmux a program wraps the sequence and doubles its escapes.
    let wrapped = format!("\x1bPtmux;\x1b\x1b]7771;agent;{}\x07\x1b\\", b64(r#"{"v":1,"event":"stop"}"#));
    match marks(&[wrapped.as_bytes()]).as_slice() {
        [Mark::Agent(p)] => assert_eq!(p.event, AgentEvent::Stop),
        other => panic!("{other:?}"),
    }
}

#[tokio::test]
async fn every_terminal_is_told_it_runs_in_mini_and_the_caller_env_still_wins() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let show = "echo \"[$TERM_PROGRAM|$TERM_PROGRAM_VERSION|$MINI_TERMINAL|$MINI_AGENT_PROTOCOL]\"; echo END";
    let info = mgr.spawn(opts("/bin/sh", &["-c", show], &[]), env.clone()).unwrap();
    let id = info["id"].as_str().unwrap();
    // The new keys are always there, and null while nothing is known.
    assert!(info.as_object().unwrap().contains_key("command") && info["command"].is_null());
    assert!(info.as_object().unwrap().contains_key("agent") && info["agent"].is_null());
    let out = read_until(&mgr, id, "END", Duration::from_secs(10)).await;
    assert!(out.contains(&format!("[Mini|{}|1|1]", env!("CARGO_PKG_VERSION"))), "{out:?}");

    let info = mgr.spawn(opts("/bin/sh", &["-c", show], &[("TERM_PROGRAM", "Other"), ("MINI_AGENT_PROTOCOL", "0")]), env.clone()).unwrap();
    let out = read_until(&mgr, info["id"].as_str().unwrap(), "END", Duration::from_secs(10)).await;
    assert!(out.contains(&format!("[Other|{}|1|0]", env!("CARGO_PKG_VERSION"))), "{out:?}");
    env.wait_event("pty.exit", Duration::from_secs(10)).expect("exit");
    assert!(env.events_of("pty.agent").is_empty(), "no agent, no agent events");
}

#[tokio::test]
async fn a_session_reports_its_command_and_follows_an_agent_through_to_the_end() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let ev = |json: &str| format!("printf '\\033]7771;agent;{}\\007'", b64(json));
    // What a shell with integration prints around `claude`, then what Claude Code's hooks would.
    let script = [
        format!("printf '\\033]7771;cmd;{}\\007\\033]133;C\\007'", b64("claude --resume")),
        "echo RUNNING; sleep 0.6".into(),
        ev(r#"{"v":1,"event":"prompt","title":"Fix the login bug"}"#),
        "sleep 0.6".into(),
        ev(r#"{"v":1,"event":"permission","tool":"Bash","detail":"cargo test"}"#),
        "echo WAITING; sleep 0.6".into(),
        ev(r#"{"v":1,"event":"stop"}"#),
        "sleep 0.6".into(),
        "printf '\\033]133;D;0\\007'; echo ENDED; sleep 0.6".into(),
        // A second agent that is still running when the terminal goes away.
        format!("printf '\\033]7771;cmd;{}\\007\\033]133;C\\007'", b64("npx @openai/codex")),
        "sleep 0.6".into(),
    ]
    .join("; ");
    let info = mgr.spawn(opts("/bin/sh", &["-c", &script], &[]), env.clone()).unwrap();
    let id = info["id"].as_str().unwrap().to_string();

    read_until(&mgr, &id, "RUNNING", Duration::from_secs(10)).await;
    let now = mgr.info(&id).unwrap();
    assert_eq!(now["command"], "claude --resume");
    assert_eq!(now["agent"]["id"], "claude");
    assert_eq!(now["agent"]["label"], "Claude Code");
    assert_eq!(now["agent"]["status"], "working");
    assert_eq!(now["agent"]["rich"], false);

    read_until(&mgr, &id, "WAITING", Duration::from_secs(10)).await;
    let end = Instant::now() + Duration::from_secs(5);
    while mgr.info(&id).unwrap()["agent"]["status"] != "waiting" && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(10));
    }
    let now = mgr.info(&id).unwrap();
    assert_eq!(now["agent"]["status"], "waiting");
    assert_eq!(now["agent"]["reason"], "permission");
    assert_eq!(now["agent"]["tool"], "Bash");
    assert_eq!(now["agent"]["detail"], "cargo test");
    assert_eq!(now["agent"]["title"], "Fix the login bug");
    assert_eq!(now["agent"]["rich"], true);

    env.wait_event("pty.exit", Duration::from_secs(15)).expect("exit");
    let seen = agent_events(&env, 6, Duration::from_secs(5));
    let brief: Vec<String> = seen
        .iter()
        .map(|a| if a.is_null() { "none".into() } else { format!("{}:{}", a["id"].as_str().unwrap(), a["status"].as_str().unwrap()) })
        .collect();
    // start, permission, stop, command end; then the second agent's start and the terminal's exit. `prompt` on a
    // working agent changes no status, so it is not announced.
    assert_eq!(brief, ["claude:working", "claude:waiting", "claude:done", "none", "codex:working", "none"]);
    for e in env.events_of("pty.agent") {
        assert_eq!(e.payload["id"], id.as_str());
        assert_eq!(e.app_id.as_deref(), Some("dev.term"), "sent to the owning app, as pty.exit is");
    }
    let done = mgr.info(&id).unwrap();
    assert!(done["agent"].is_null() && done["command"].is_null());
}

/// A home folder with nothing of the person's in it, so the shells under test load only Mini's bootstrap.
fn bare_home() -> tempfile::TempDir {
    let home = tempfile::tempdir().unwrap();
    std::fs::write(home.path().join(".zshrc"), "PS1='zsh> '\nexport FROM_ZSHRC=1\n").unwrap();
    std::fs::write(home.path().join(".bashrc"), "PS1='bash> '\nexport FROM_BASHRC=1\n").unwrap();
    std::fs::create_dir_all(home.path().join(".config/fish")).unwrap();
    std::fs::write(home.path().join(".config/fish/config.fish"), "set -gx FROM_FISHRC 1\n").unwrap();
    home
}

/// Start `shell` with integration, run `echo hi` and an aliased agent, and return what it printed, the last
/// `info` taken while the agent ran, and the bootstrap folder it was given.
async fn drive(shell: &str, args: &[&str], rc_var: &str, stand_in: &str) -> (String, Value, String, Arc<FakeEnv>) {
    let home = bare_home();
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let home_s = home.path().to_string_lossy().into_owned();
    let o = opts(shell, args, &[("HOME", &home_s), ("ZDOTDIR", &home_s), ("XDG_CONFIG_HOME", &format!("{home_s}/.config")), ("BASH_SILENCE_DEPRECATION_WARNING", "1")]);
    let term = TermOptions { shell_integration: true, agent_patterns: vec![] };
    let info = mgr.spawn_term(o, term, env.clone()).unwrap();
    let id = info["id"].as_str().unwrap().to_string();

    // (fish asks the terminal what it is and, with nothing answering here, starts after a ten second wait.)
    let out = read_until(&mgr, &id, "133;A", Duration::from_secs(25)).await;
    assert!(out.contains("133;A"), "{shell}: no prompt mark in {out:?}");
    mgr.write(&id, b"echo hi\r".to_vec()).unwrap();
    read_until(&mgr, &id, "133;D;0", Duration::from_secs(15)).await;
    // The person's own startup file ran, and the emitter is on PATH.
    mgr.write(&id, format!("echo \"rc=${rc_var} dir=$MINI_SHELL_INTEGRATION_DIR\"; command -v mini-agent-event\r").into_bytes()).unwrap();
    read_until(&mgr, &id, "/mini-agent-event\r", Duration::from_secs(15)).await;
    // An alias that hides an agent: `cc` runs a stand-in for claude that waits.
    mgr.write(&id, format!("{stand_in}; alias cc='claude --resume'\r").into_bytes()).unwrap();
    read_until(&mgr, &id, "\u{0}never", Duration::from_millis(500)).await;
    mgr.write(&id, b"cc\r".to_vec()).unwrap();
    let end = Instant::now() + Duration::from_secs(15);
    let mut during = mgr.info(&id).unwrap();
    while during["agent"].is_null() && Instant::now() < end {
        tokio::time::sleep(Duration::from_millis(20)).await;
        during = mgr.info(&id).unwrap();
    }
    let out = read_until(&mgr, &id, "\u{0}never", Duration::from_millis(300)).await;
    let dir = out.split("dir=").last().and_then(|s| s.split(['\r', '\n']).next()).unwrap_or("").to_string();
    assert!(std::path::Path::new(&dir).is_dir(), "{shell}: bootstrap folder {dir:?} in {out:?}");
    mgr.kill(&id).unwrap();
    env.wait_event("pty.exit", Duration::from_secs(10)).expect("exit");
    let gone = Instant::now() + Duration::from_secs(5);
    while std::path::Path::new(&dir).exists() && Instant::now() < gone {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(!std::path::Path::new(&dir).exists(), "{shell}: bootstrap folder left behind");
    (out, during, dir, env)
}

const POSIX_STAND_IN: &str = "claude() { sleep 30; }";

fn check_driven(shell: &str, out: &str, during: &Value, env: &Arc<FakeEnv>) {
    let cmd = format!("\x1b]7771;cmd;{}\x07", b64("echo hi"));
    let at = out.find(&cmd).unwrap_or_else(|| panic!("{shell}: no command text in {out:?}"));
    let rest = &out[at + cmd.len()..];
    // Command text, then the start mark, then the output, then the end mark with the exit status.
    let c = rest.find("\x1b]133;C").unwrap_or_else(|| panic!("{shell}: no start mark after the text in {rest:?}"));
    let hi = rest.find("hi\r\n").expect("output");
    let d = rest.find("\x1b]133;D;0").expect("end mark");
    assert!(c < hi && hi < d, "{shell}: order was C={c} hi={hi} D={d}");
    assert!(!rest[..c].contains("\x1b]7771;alias"), "{shell}: echo is not an alias");
    println!("{shell} `echo hi`: {:?}", &out[at..at + cmd.len() + d + 10]);
    assert!(out.contains("rc=1 dir="), "{shell}: the person's startup file did not run: {out:?}");
    assert!(out.contains("\x1b]7;file://"), "{shell}: no working folder report");
    // The alias: the line as typed, and what its first word stands for.
    assert!(out.contains(&format!("\x1b]7771;cmd;{}\x07", b64("cc"))), "{shell}: {out:?}");
    assert!(out.contains(&format!("\x1b]7771;alias;{}\x07", b64("claude --resume"))), "{shell}: no alias in {out:?}");
    assert_eq!(during["command"], "cc", "{shell}");
    assert_eq!(during["agent"]["id"], "claude", "{shell}");
    assert_eq!(during["agent"]["status"], "working", "{shell}");
    let seen = agent_events(env, 2, Duration::from_secs(5));
    assert_eq!(seen.len(), 2, "{shell}: {seen:?}");
    assert_eq!(seen[0]["id"], "claude");
    assert!(seen[1].is_null(), "{shell}: the session ends with the terminal");
}

#[tokio::test]
async fn zsh_with_shell_integration_marks_commands_and_names_them() {
    if !std::path::Path::new("/bin/zsh").exists() {
        return;
    }
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let (out, during, _dir, env) = drive("/bin/zsh", &["-i"], "FROM_ZSHRC", POSIX_STAND_IN).await;
    check_driven("zsh", &out, &during, &env);
}

#[tokio::test]
async fn bash_with_shell_integration_marks_commands_and_names_them() {
    if !std::path::Path::new("/bin/bash").exists() {
        return;
    }
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let (out, during, _dir, env) = drive("/bin/bash", &["-i"], "FROM_BASHRC", POSIX_STAND_IN).await;
    check_driven("bash", &out, &during, &env);
}

/// What a bash with integration tells its app about each command it finishes (`pty.command`), and what it keeps out.
#[tokio::test]
async fn bash_with_shell_integration_reports_finished_commands_without_the_ones_history_leaves_out() {
    if !std::path::Path::new("/bin/bash").exists() {
        return;
    }
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let home = bare_home();
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let home_s = home.path().to_string_lossy().into_owned();
    let o = opts("/bin/bash", &["-i"], &[("HOME", &home_s), ("HISTFILE", "/dev/null"), ("BASH_SILENCE_DEPRECATION_WARNING", "1")]);
    let cwd = o.cwd.to_string_lossy().into_owned();
    let term = TermOptions { shell_integration: true, agent_patterns: vec![] };
    let id = mgr.spawn_term(o, term, env.clone()).unwrap()["id"].as_str().unwrap().to_string();
    let commands = |n: usize| {
        let end = Instant::now() + Duration::from_secs(15);
        loop {
            let evs = env.events_of("pty.command");
            if evs.len() >= n || Instant::now() >= end {
                return evs;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    };

    read_until(&mgr, &id, "133;A", Duration::from_secs(25)).await;
    mgr.write(&id, b"echo hi\r".to_vec()).unwrap();
    commands(1);
    // A leading space keeps a line out, whatever HISTCONTROL says; the exit code and folder still come.
    mgr.write(&id, b" echo quiet\r".to_vec()).unwrap();
    commands(2);
    mgr.write(&id, b"cd / && false\r".to_vec()).unwrap();
    let seen = commands(3);
    mgr.kill(&id).unwrap();
    env.wait_event("pty.exit", Duration::from_secs(10)).expect("exit");

    let brief: Vec<Value> = seen.iter().map(|e| json!([e.payload["command"], e.payload["exitCode"], e.payload["cwd"]])).collect();
    assert_eq!(brief, [json!(["echo hi", 0, cwd]), json!([null, 0, cwd]), json!(["cd / && false", 1, cwd])]);
    for e in &seen {
        assert_eq!(e.payload["id"], id.as_str());
        assert_eq!(e.app_id.as_deref(), Some("dev.term"), "sent to the owning app only");
    }
}

/// Most systems set `HISTCONTROL=ignoreboth`: a line run again right after itself is still that line, and one with a space before it is not.
#[tokio::test]
async fn bash_with_shell_integration_names_a_command_that_is_run_twice() {
    if !std::path::Path::new("/bin/bash").exists() {
        return;
    }
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    for control in ["ignoreboth", "ignoredups", "ignorespace:erasedups"] {
        let home = bare_home();
        let kept = home.path().join("kept");
        std::fs::write(&kept, "echo from before\n").unwrap();
        std::fs::write(home.path().join(".bashrc"), "alias say='echo aliased'\n").unwrap();
        let env = FakeEnv::temp();
        let mgr = PtyManager::new();
        let (home_s, kept_s) = (home.path().to_string_lossy().into_owned(), kept.to_string_lossy().into_owned());
        let o = opts("/bin/bash", &["-i"], &[("HOME", &home_s), ("HISTFILE", &kept_s), ("HISTCONTROL", control), ("BASH_SILENCE_DEPRECATION_WARNING", "1")]);
        let term = TermOptions { shell_integration: true, agent_patterns: vec![] };
        let id = mgr.spawn_term(o, term, env.clone()).unwrap()["id"].as_str().unwrap().to_string();
        read_until(&mgr, &id, "133;A", Duration::from_secs(25)).await;
        let lines = [" echo quiet", "echo  hi >/dev/null", "echo  hi >/dev/null", " echo quiet", "say it", "say it"];
        for (n, line) in lines.iter().enumerate() {
            mgr.write(&id, format!("{line}\r").into_bytes()).unwrap();
            let end = Instant::now() + Duration::from_secs(15);
            while env.events_of("pty.command").len() <= n && Instant::now() < end {
                std::thread::sleep(Duration::from_millis(10));
            }
        }
        mgr.kill(&id).unwrap();
        env.wait_event("pty.exit", Duration::from_secs(10)).expect("exit");
        let said: Vec<Value> = env.events_of("pty.command").iter().map(|e| e.payload["command"].clone()).collect();
        assert_eq!(said, [Value::Null, json!("echo  hi >/dev/null"), json!("echo  hi >/dev/null"), Value::Null, json!("say it"), json!("say it")], "{control}");
    }
}

/// fish 4 and later prints the prompt and command marks itself; the bootstrap adds the command's text.
#[tokio::test]
async fn fish_with_shell_integration_names_commands() {
    let Some(fish) = ["/opt/homebrew/bin/fish", "/usr/local/bin/fish", "/usr/bin/fish"].into_iter().find(|p| std::path::Path::new(p).exists()) else {
        return;
    };
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let (out, during, _dir, env) = drive(fish, &["-i"], "FROM_FISHRC", "function claude; sleep 30; end").await;
    assert!(out.contains(&format!("\x1b]7771;cmd;{}\x07", b64("echo hi"))), "{out:?}");
    assert!(out.contains("rc=1 dir="), "{out:?}");
    assert!(out.contains(&format!("\x1b]7771;alias;{}\x07", b64("claude --resume"))), "no alias in {out:?}");
    assert_eq!(during["command"], "cc");
    assert_eq!(during["agent"]["id"], "claude");
    let seen = agent_events(&env, 2, Duration::from_secs(5));
    assert!(seen.len() == 2 && seen[0]["id"] == "claude" && seen[1].is_null(), "{seen:?}");
}

#[tokio::test]
async fn a_shell_without_a_bootstrap_starts_as_it_always_did() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let env = FakeEnv::temp();
    let mgr = PtyManager::new();
    let show = "echo \"[$MINI_SHELL_INTEGRATION_DIR|$ZDOTDIR|$0|$#]\"; echo END";
    let term = TermOptions { shell_integration: true, agent_patterns: vec![] };
    let info = mgr.spawn_term(opts("/bin/sh", &["-c", show], &[]), term, env.clone()).unwrap();
    let out = read_until(&mgr, info["id"].as_str().unwrap(), "END", Duration::from_secs(10)).await;
    assert!(out.contains("[||/bin/sh|0]"), "{out:?}");
}

#[tokio::test]
async fn the_capability_takes_shell_integration_and_agent_patterns() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = tempfile::tempdir().unwrap();
    let ws = tmp.path().canonicalize().unwrap().join("ws");
    std::fs::create_dir_all(&ws).unwrap();
    let env = FakeEnv::new(tmp.path().join("profile"), Some(ws.clone()));
    let cons = json!({"roots": ["${workspace}"]});
    let call = |op: &'static str, args: Value| {
        let (env, cons) = (env.clone(), cons.clone());
        async move { call_cap(&env, &PtyCap, Some("dev.term"), "local:ws_1", op, args, cons).await }
    };
    let start = |line: &str| format!("printf '\\033]7771;cmd;{}\\007\\033]133;C\\007'; sleep 0.5; printf '\\033]133;D;0\\007'", b64(line));
    let script = format!("{}; echo ONE; read x; {}; echo TWO; read x; {}; echo THREE; read x", start("mytool run"), start("mytool run"), start("claude"));
    let s = call(
        "spawn",
        json!({
            "shell": "/bin/sh", "args": ["-c", script], "shellIntegration": true,
            // The second is not a usable pattern and is ignored; the third hides a known agent.
            "agentPatterns": [{"pattern": "mytool*", "agent": "My Tool"}, {"pattern": 7}, {"pattern": "claude", "agent": null}],
        }),
    )
    .await
    .unwrap();
    let id = s["id"].as_str().unwrap().to_string();
    let first = agent_events(&env, 2, Duration::from_secs(10));
    assert_eq!(first.len(), 2, "{first:?}");
    assert_eq!(first[0]["label"], "My Tool");
    assert_eq!(first[0]["status"], "working");
    assert!(first[1].is_null());

    // `update` replaces the list: the tool is no longer an agent, and claude is one again.
    let after = call("update", json!({"id": id, "agentPatterns": []})).await.unwrap();
    assert!(after.as_object().unwrap().contains_key("agent"));
    call("write", json!({"id": id, "data": "\n"})).await.unwrap();
    call("write", json!({"id": id, "data": "\n"})).await.unwrap();
    let all = agent_events(&env, 4, Duration::from_secs(10));
    assert_eq!(all.len(), 4, "{all:?}");
    assert_eq!(all[2]["id"], "claude");
    call("kill", json!({"id": id})).await.unwrap();
}

#[tokio::test]
async fn transcript_answers_only_for_a_claude_code_run_the_caller_owns() {
    let _g = PTY_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let tmp = tempfile::tempdir().unwrap();
    let ws = tmp.path().canonicalize().unwrap().join("ws");
    std::fs::create_dir_all(&ws).unwrap();
    let env = FakeEnv::new(tmp.path().join("profile"), Some(ws.clone()));
    let cons = json!({"roots": ["${workspace}"]});
    let call = |app: &'static str, op: &'static str, args: Value| {
        let (env, cons) = (env.clone(), cons.clone());
        async move { call_cap(&env, &PtyCap, Some(app), "local:ws_1", op, args, cons).await }
    };
    let script = format!("read x; printf '\\033]7771;cmd;{}\\007\\033]133;C\\007'; echo GO; read x", b64("claude"));
    let s = call("dev.term", "spawn", json!({ "shell": "/bin/sh", "args": ["-c", script], "shellIntegration": true, "cwd": ws })).await.unwrap();
    let id = s["id"].as_str().unwrap().to_string();

    assert_eq!(call("dev.term", "transcript", json!({ "id": "nope" })).await.unwrap_err().code, mini_contract::ErrorCode::NotFound);
    assert_eq!(call("dev.other", "transcript", json!({ "id": id })).await.unwrap_err().code, mini_contract::ErrorCode::Forbidden);
    // A plain shell has no conversation to show: null, not an error.
    assert_eq!(call("dev.term", "transcript", json!({ "id": id })).await.unwrap(), Value::Null);
    let mgr = PtyManager::global();
    assert_eq!(mgr.claude_run(&id).unwrap(), None);

    call("dev.term", "write", json!({ "id": id, "data": "\n" })).await.unwrap();
    let seen = agent_events(&env, 1, Duration::from_secs(10));
    assert_eq!(seen[0]["id"], "claude", "{seen:?}");
    let (cwd, started) = mgr.claude_run(&id).unwrap().expect("a Claude Code run");
    assert_eq!(cwd, ws.to_string_lossy());
    assert_eq!(started, seen[0]["startedAt"].as_i64().unwrap());

    // The file Claude Code would write for this folder, found from what the session knows.
    let root = tmp.path().join("projects");
    let dir = root.join(crate::pty_transcript::project_slug(&cwd));
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(dir.join("abc.jsonl"), "{\"type\":\"user\"}\n").unwrap();
    let got = crate::pty_transcript::claude_transcript(&root, &cwd, Some(started));
    assert_eq!(got, json!({ "agent": "claude", "path": "abc.jsonl", "lines": "{\"type\":\"user\"}\n" }));
    call("dev.term", "kill", json!({ "id": id })).await.unwrap();
}
