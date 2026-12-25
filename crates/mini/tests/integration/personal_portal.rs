#![cfg(unix)]

use std::fs::{self, File};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

// Reap the process even when an assertion fails.
struct Reaped(Child);

impl Drop for Reaped {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn mini(profile: &Path, stdout: &Path) -> Command {
    let mut command = Command::new(env!("CARGO_BIN_EXE_mini"));
    command
        .env("MINI_HOME", profile)
        .env("MINI_KEYSTORE", "keyfile")
        .env("MINI_LOG_DIR", profile.join("logs"))
        .stdout(File::create(stdout).unwrap())
        .stderr(Stdio::null());
    command
}

fn wait_for_line(process: &mut Reaped, stdout: &Path, needle: &str) {
    let deadline = Instant::now() + Duration::from_secs(60);
    while !fs::read_to_string(stdout).unwrap_or_default().contains(needle) {
        assert!(process.0.try_wait().unwrap().is_none(), "exited before printing {needle:?}");
        assert!(Instant::now() < deadline, "did not print {needle:?}");
        thread::sleep(Duration::from_millis(50));
    }
}

fn portal(profile: &Path, stdout: &Path, extra: &[&str]) -> Command {
    let mut command = mini(profile, stdout);
    // Port 0: the portal takes whichever port is free when it binds, so tests running side by side cannot collide.
    command
        .arg("portal")
        .arg("--data")
        .arg(profile.join("portal"))
        .arg("--listen")
        .arg("127.0.0.1:0")
        .args(extra);
    command
}

/// The pid of the personal portal started for `profile`, read from the process table.
fn personal_portal_pid(profile: &Path) -> Option<u32> {
    let data_dir = profile.join("portal-personal");
    let data_dir = data_dir.to_str().unwrap();
    let table = Command::new("ps").args(["-axo", "pid=,command="]).output().unwrap();
    String::from_utf8_lossy(&table.stdout)
        .lines()
        .find(|line| line.contains(data_dir) && line.contains("--exit-with-parent"))
        .and_then(|line| line.split_whitespace().next()?.parse().ok())
}

fn alive(pid: u32) -> bool {
    Command::new("kill").args(["-0", &pid.to_string()]).stderr(Stdio::null()).status().unwrap().success()
}

#[test]
fn portal_exits_when_the_process_that_started_it_goes_away() {
    let profile = tempfile::tempdir().unwrap();
    let stdout = profile.path().join("stdout.log");
    let mut process = Reaped(
        portal(profile.path(), &stdout, &["--exit-with-parent"])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    wait_for_line(&mut process, &stdout, "Mini portal running at");

    // Closing the pipe is what the portal sees when its parent exits or is killed.
    drop(process.0.stdin.take());

    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        if let Some(status) = process.0.try_wait().unwrap() {
            assert!(status.success(), "the portal must shut down cleanly, got {status}");
            break;
        }
        assert!(Instant::now() < deadline, "the portal outlived the process that started it");
        thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn portal_without_the_flag_ignores_a_closed_stdin() {
    let profile = tempfile::tempdir().unwrap();
    let stdout = profile.path().join("stdout.log");
    let mut process = Reaped(portal(profile.path(), &stdout, &[]).stdin(Stdio::null()).spawn().unwrap());
    wait_for_line(&mut process, &stdout, "Mini portal running at");

    thread::sleep(Duration::from_secs(2));
    assert!(process.0.try_wait().unwrap().is_none(), "a portal started by hand must keep running");
}

#[test]
fn host_runs_the_personal_portal_and_a_killed_host_leaves_none_behind() {
    let profile = tempfile::tempdir().unwrap();
    let stdout = profile.path().join("stdout.log");
    let mut host = Reaped(
        mini(profile.path(), &stdout)
            .args(["serve", "--port", "0", "--profile"])
            .arg(profile.path())
            .stdin(Stdio::null())
            .spawn()
            .unwrap(),
    );
    wait_for_line(&mut host, &stdout, "Mini host running at");

    let deadline = Instant::now() + Duration::from_secs(60);
    let pid = loop {
        if let Some(pid) = personal_portal_pid(profile.path()) {
            break pid;
        }
        assert!(host.0.try_wait().unwrap().is_none(), "host exited before starting the personal portal");
        assert!(Instant::now() < deadline, "the host did not start the personal portal");
        thread::sleep(Duration::from_millis(100));
    };
    // The process shows in the table from its start, a moment before it has made its folder.
    while !profile.path().join("portal-personal").is_dir() {
        assert!(alive(pid), "the personal portal ended before it made its folder");
        assert!(Instant::now() < deadline, "the personal portal keeps its data under the profile");
        thread::sleep(Duration::from_millis(50));
    }

    // SIGKILL: the host gets no chance to stop the portal itself.
    host.0.kill().unwrap();
    host.0.wait().unwrap();

    let deadline = Instant::now() + Duration::from_secs(15);
    while alive(pid) {
        assert!(Instant::now() < deadline, "the personal portal (pid {pid}) outlived a killed host");
        thread::sleep(Duration::from_millis(100));
    }
}

/// A request to the host as the shell, with the token the host wrote for this profile.
fn host_api(profile: &Path, method: &str, path: &str) -> (u16, serde_json::Value) {
    host_call(profile, method, path, None)
}

/// [`host_api`] with a JSON body, for `POST`.
fn host_call(profile: &Path, method: &str, path: &str, body: Option<serde_json::Value>) -> (u16, serde_json::Value) {
    let runtime: serde_json::Value = serde_json::from_slice(&fs::read(profile.join("runtime.json")).unwrap()).unwrap();
    let url = format!("http://127.0.0.1:{}/api/v1/{path}", runtime["port"]);
    let agent: ureq::Agent =
        ureq::Agent::config_builder().http_status_as_error(false).proxy(None).timeout_global(Some(Duration::from_secs(20))).build().into();
    let auth = format!("Bearer {}", runtime["shellToken"].as_str().unwrap());
    let mut response = match method {
        "DELETE" => agent.delete(&url).header("Authorization", &auth).call().unwrap(),
        "POST" => agent.post(&url).header("Authorization", &auth).send_json(body.unwrap_or_default()).unwrap(),
        _ => agent.get(&url).header("Authorization", &auth).call().unwrap(),
    };
    let status = response.status().as_u16();
    (status, response.body_mut().read_json().unwrap_or(serde_json::Value::Null))
}

/// The host's event stream as the shell. The frames are read by hand: what a server sends is not masked, and the host sends
/// each event as one text frame.
struct Events(std::net::TcpStream);

impl Events {
    fn open(profile: &Path) -> Self {
        use std::io::{Read, Write};
        let runtime: serde_json::Value = serde_json::from_slice(&fs::read(profile.join("runtime.json")).unwrap()).unwrap();
        let (port, token) = (runtime["port"].as_u64().unwrap() as u16, runtime["shellToken"].as_str().unwrap().to_string());
        let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
        write!(
            stream,
            "GET /api/v1/events?token={token} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\
             Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n"
        )
        .unwrap();
        let mut head = Vec::new();
        while !head.ends_with(b"\r\n\r\n") {
            let mut byte = [0u8; 1];
            stream.read_exact(&mut byte).unwrap();
            head.push(byte[0]);
        }
        assert!(head.starts_with(b"HTTP/1.1 101"), "no event stream: {}", String::from_utf8_lossy(&head));
        Events(stream)
    }

    /// The next text frame.
    fn next(&mut self) -> String {
        use std::io::Read;
        loop {
            let mut head = [0u8; 2];
            self.0.read_exact(&mut head).expect("the event stream went quiet");
            let len = match head[1] & 0x7f {
                126 => {
                    let mut b = [0u8; 2];
                    self.0.read_exact(&mut b).unwrap();
                    u64::from(u16::from_be_bytes(b))
                }
                127 => {
                    let mut b = [0u8; 8];
                    self.0.read_exact(&mut b).unwrap();
                    u64::from_be_bytes(b)
                }
                n => u64::from(n),
            };
            let mut body = vec![0u8; len as usize];
            self.0.read_exact(&mut body).unwrap();
            if head[0] & 0x0f == 1 {
                return String::from_utf8(body).unwrap();
            }
        }
    }

    /// Read until an event's text has every one of `needles`.
    fn wait_for(&mut self, needles: &[&str]) -> String {
        let deadline = Instant::now() + Duration::from_secs(30);
        loop {
            let event = self.next();
            if needles.iter().all(|n| event.contains(n)) {
                return event;
            }
            assert!(Instant::now() < deadline, "no event with {needles:?}");
        }
    }
}

fn serve(profile: &Path, stdout: &Path) -> Reaped {
    let mut host =
        Reaped(mini(profile, stdout).args(["serve", "--port", "0", "--profile"]).arg(profile).stdin(Stdio::null()).spawn().unwrap());
    wait_for_line(&mut host, stdout, "Mini host running at");
    host
}

/// The organizations the host's personal account belongs to, once the host has signed it in.
fn personal_orgs(profile: &Path, host: &mut Reaped) -> Vec<serde_json::Value> {
    let deadline = Instant::now() + Duration::from_secs(60);
    loop {
        let (status, me) = host_api(profile, "GET", "portal/acct_personal/me");
        if let Some(orgs) = me["orgs"].as_array().filter(|orgs| status == 200 && !orgs.is_empty()) {
            // The portal answers for itself here. The host saves what it says a moment later, and until then a call that
            // names no account finds no organization, so wait for the host's own view as well.
            if host_api(profile, "GET", "messages/me").0 == 200 {
                return orgs.clone();
            }
        }
        assert!(host.0.try_wait().unwrap().is_none(), "host exited before its personal account was ready");
        assert!(Instant::now() < deadline, "the personal account was not ready: {status} {me}");
        thread::sleep(Duration::from_millis(200));
    }
}

#[test]
fn host_keeps_one_hidden_personal_account_across_restarts() {
    let profile = tempfile::tempdir().unwrap();
    let stdout = profile.path().join("stdout.log");
    let mut host = serve(profile.path(), &stdout);

    let orgs = personal_orgs(profile.path(), &mut host);
    assert_eq!(orgs.len(), 1, "one organisation: {orgs:?}");
    assert_eq!(orgs[0]["name"], "Personal");
    let org = orgs[0]["id"].clone();

    let (status, accounts) = host_api(profile.path(), "GET", "accounts");
    assert_eq!(status, 200);
    assert_eq!(accounts, serde_json::json!([]), "the personal account is not one the person connected");
    let (status, _) = host_api(profile.path(), "DELETE", "accounts/acct_personal");
    assert_eq!(status, 403, "the personal account cannot be removed");

    // A clean stop, then the same profile again: the portal has its operator, so the host uses what it saved.
    Command::new("kill").arg(host.0.id().to_string()).status().unwrap();
    host.0.wait().unwrap();
    let mut host = serve(profile.path(), &stdout);
    let orgs = personal_orgs(profile.path(), &mut host);
    assert_eq!(orgs.len(), 1, "no second organisation after a restart: {orgs:?}");
    assert_eq!(orgs[0]["id"], org, "the same organisation after a restart");
}

#[test]
fn a_personal_workspace_sends_and_reads_messages_on_the_personal_portal() {
    use serde_json::json;
    let profile = tempfile::tempdir().unwrap();
    let stdout = profile.path().join("stdout.log");
    let mut host = serve(profile.path(), &stdout);
    let org = personal_orgs(profile.path(), &mut host)[0]["id"].as_str().unwrap().to_string();
    let mut events = Events::open(profile.path());

    // A new profile is in a personal workspace: a call that names no account and no org is for the personal portal.
    let (status, made) =
        host_call(profile.path(), "POST", "messages/conversations", Some(json!({"kind": "channel", "title": "general"})));
    assert_eq!(status, 200, "{made}");
    let id = made["conversation"]["id"].as_str().unwrap_or_else(|| panic!("no conversation id: {made}")).to_string();
    let (status, sent) = host_call(profile.path(), "POST", &format!("messages/conversations/{id}/messages"), Some(json!({"body": "hello"})));
    assert_eq!(status, 200, "{sent}");

    let (status, history) = host_api(profile.path(), "GET", &format!("messages/conversations/{id}/messages"));
    assert_eq!(status, 200, "{history}");
    let bodies: Vec<&str> = history["messages"].as_array().unwrap().iter().filter_map(|m| m["body"].as_str()).collect();
    assert_eq!(bodies, ["hello"], "{history}");

    // The host follows the personal organization too, so the message arrives as a live event.
    let event = events.wait_for(&["portal.message.created", &id]);
    assert!(event.contains("acct_personal") && event.contains(&org), "{event}");

    // Naming the account or the organization reaches the same place.
    for query in ["account=acct_personal".to_string(), format!("org={org}")] {
        let (status, list) = host_api(profile.path(), "GET", &format!("messages/conversations?{query}"));
        assert_eq!(status, 200, "{query}: {list}");
        assert!(list["conversations"].as_array().unwrap().iter().any(|c| c["id"] == id.as_str()), "{query}: {list}");
    }
    let (_, accounts) = host_api(profile.path(), "GET", "accounts");
    assert_eq!(accounts, json!([]), "still not an account the person connected");
}

#[test]
fn a_bot_in_a_personal_workspace_is_mailed_and_answers_from_its_own_address() {
    use serde_json::json;
    let profile = tempfile::tempdir().unwrap();
    let stdout = profile.path().join("stdout.log");
    let mut host = serve(profile.path(), &stdout);
    let org = personal_orgs(profile.path(), &mut host)[0]["id"].as_str().unwrap().to_string();

    // Who the person is here: the owner of every bot address in a personal workspace.
    let (status, me) = host_api(profile.path(), "GET", "messages/me");
    assert_eq!(status, 200, "{me}");
    assert_eq!(me["account"], "acct_personal", "{me}");
    assert_eq!(me["org"], org.as_str(), "{me}");
    assert_eq!(me["personal"], true, "{me}");
    let owner = me["self"]["id"].as_str().unwrap_or_else(|| panic!("no person: {me}")).to_string();
    let bot = format!("bot:{owner}/b_scout");

    // The person mails their bot. The bot is registered nowhere: its address is enough.
    let (status, made) = host_call(
        profile.path(),
        "POST",
        "messages/conversations",
        Some(json!({"kind": "mail", "title": "Build", "members": [bot]})),
    );
    assert_eq!(status, 200, "{made}");
    let id = made["conversation"]["id"].as_str().unwrap_or_else(|| panic!("no conversation id: {made}")).to_string();
    let messages = format!("messages/conversations/{id}/messages");
    let (status, sent) = host_call(profile.path(), "POST", &messages, Some(json!({"body": "Is the build green?"})));
    assert_eq!(status, 200, "{sent}");

    // The bot's inbox has it unread, which is what starts the bot.
    let (status, inbox) = host_api(profile.path(), "GET", &format!("messages/mailbox?as={bot}"));
    assert_eq!(status, 200, "{inbox}");
    let inbox_text = inbox.to_string();
    assert!(inbox_text.contains(&id) && inbox_text.contains("\"unread\":1"), "{inbox}");

    // It answers as itself, and the thread shows both.
    let (status, answer) = host_call(profile.path(), "POST", &messages, Some(json!({"body": "Yes, green.", "from": bot})));
    assert_eq!(status, 200, "{answer}");
    let (status, history) = host_api(profile.path(), "GET", &messages);
    assert_eq!(status, 200, "{history}");
    let said: Vec<(String, String)> = history["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| (m["from"].as_str().unwrap_or_default().to_string(), m["body"].as_str().unwrap_or_default().to_string()))
        .collect();
    assert_eq!(
        said,
        [(format!("user:{owner}"), "Is the build green?".to_string()), (bot.clone(), "Yes, green.".to_string())],
        "{history}"
    );
}
