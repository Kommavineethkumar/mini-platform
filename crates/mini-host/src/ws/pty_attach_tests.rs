use crate::{HostBuilder, PtyApi, PtyAttachment, PtyAttachmentFrom, PtyFlow, PtyInput, PtyResume, RunningHost};
use futures_util::StreamExt;
use mini_caps::pty::{PtyManager, SpawnOptions};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use futures_util::SinkExt;
use tokio::sync::{broadcast, mpsc};
use tokio_tungstenite::{connect_async, tungstenite::Message, MaybeTlsStream, WebSocketStream};

type Socket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;
const DEADLINE: Duration = Duration::from_secs(5);

struct ExitDuringAttach(Arc<dyn PtyApi>);

impl PtyApi for ExitDuringAttach {
    fn attach(&self, id: &str) -> Option<PtyAttachment> {
        self.0.attach(id)
    }

    fn attach_flow(&self, id: &str) -> Option<(PtyAttachment, Option<Box<dyn PtyFlow>>)> {
        let attached = self.0.attach_flow(id)?;
        let mgr = PtyManager::global();
        if self.exit_status(id).is_none() {
            // Release the shell after taking the snapshot. Wait for real PTY output and process
            // exit before letting the normal WebSocket handler start sending the replay.
            mgr.write(id, b"\n".to_vec()).unwrap();
            let deadline = Instant::now() + DEADLINE;
            while self.exit_status(id) != Some(Some(7))
                || mgr.scrollback_snapshot(id).as_deref() != Some(b"beforeafter")
            {
                assert!(
                    Instant::now() < deadline,
                    "PTY did not write its tail and exit"
                );
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        Some(attached)
    }

    fn exit_status(&self, id: &str) -> Option<Option<i32>> {
        self.0.exit_status(id)
    }
}

async fn next_frame(ws: &mut Socket) -> Message {
    tokio::time::timeout(DEADLINE, ws.next())
        .await
        .expect("PTY frame timed out")
        .expect("PTY socket ended")
        .expect("invalid PTY frame")
}

async fn check_attach(url: &str, replay: &[u8], live: &[u8]) {
    let (mut ws, _) = connect_async(url).await.unwrap();
    let hello: Value = serde_json::from_str(next_frame(&mut ws).await.to_text().unwrap()).unwrap();
    assert_eq!(hello["type"], "hello");
    assert_eq!(hello["protocol"], 2);
    assert_eq!(
        next_frame(&mut ws).await,
        Message::Binary(replay.to_vec().into())
    );

    let mut output = Vec::new();
    let exit: Value = loop {
        match next_frame(&mut ws).await {
            Message::Binary(bytes) => output.extend_from_slice(&bytes),
            Message::Text(text) => break serde_json::from_str(&text).unwrap(),
            frame => panic!("expected output or exit, got {frame:?}"),
        }
    };
    assert_eq!(output, live);
    assert_eq!(exit, json!({"type": "exit", "code": 7}));
    assert!(next_frame(&mut ws).await.is_close());
}

#[tokio::test]
async fn attach_racing_process_exit_replays_history_then_streams_the_tail() {
    let dir = tempfile::tempdir().unwrap();
    let host = HostBuilder::new(dir.path())
        .memory_keystore()
        .port(0)
        .ui_dir(None)
        .pty(Arc::new(ExitDuringAttach(crate::caps_adapters::pty())))
        .build()
        .unwrap()
        .serve()
        .await
        .unwrap();
    let mgr = PtyManager::global();
    let script = "stty -echo; printf before; IFS= read -r line; printf after; exit 7";
    let info = mgr
        .spawn(
            SpawnOptions {
                cwd: dir.path().to_path_buf(),
                shell: Some("/bin/sh".into()),
                args: Some(vec!["-c".into(), script.into()]),
                cols: 80,
                rows: 24,
                env: vec![],
                owner: None,
            },
            host.env(),
        )
        .unwrap();
    let id = info["id"].as_str().unwrap();
    tokio::time::timeout(DEADLINE, async {
        while mgr.scrollback_snapshot(id).as_deref() != Some(b"before") {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("PTY did not write its initial output");

    let url = format!(
        "ws://{}/api/v1/ws/pty/{id}?token={}",
        host.addr, host.shell_token
    );
    check_attach(&url, b"before", b"after").await;
    check_attach(&url, b"beforeafter", b"").await;
    host.stop().await.unwrap();
}

async fn serve(dir: &std::path::Path, pty: Arc<dyn PtyApi>) -> RunningHost {
    HostBuilder::new(dir).memory_keystore().port(0).ui_dir(None).pty(pty).build().unwrap().serve().await.unwrap()
}

fn pty_url(host: &RunningHost, id: &str, extra: &str) -> String {
    format!("ws://{}/api/v1/ws/pty/{id}?token={}{extra}", host.addr, host.shell_token)
}

async fn next_json(ws: &mut Socket) -> Value {
    match next_frame(ws).await {
        Message::Text(text) => serde_json::from_str(&text).unwrap(),
        frame => panic!("expected a control frame, got {frame:?}"),
    }
}

async fn next_bytes(ws: &mut Socket) -> Vec<u8> {
    match next_frame(ws).await {
        Message::Binary(bytes) => bytes.to_vec(),
        frame => panic!("expected output, got {frame:?}"),
    }
}

async fn wait_for(what: &str, done: impl Fn() -> bool) {
    tokio::time::timeout(DEADLINE, async {
        while !done() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("timed out waiting for {what}"));
}

/// A real shell that prints `before`, waits for a line, prints `after` and stays alive.
async fn two_part_shell(dir: &std::path::Path, host: &RunningHost) -> String {
    let mgr = PtyManager::global();
    let script = "stty -echo; printf before; IFS= read -r line; printf after; sleep 30";
    let opts = SpawnOptions {
        cwd: dir.to_path_buf(),
        shell: Some("/bin/sh".into()),
        args: Some(vec!["-c".into(), script.into()]),
        cols: 80,
        rows: 24,
        env: vec![],
        owner: None,
    };
    let id = mgr.spawn(opts, host.env()).unwrap()["id"].as_str().unwrap().to_string();
    wait_for("the first output", || mgr.scrollback_snapshot(&id).as_deref() == Some(b"before")).await;
    id
}

async fn release_shell(id: &str) {
    let mgr = PtyManager::global();
    mgr.write(id, b"\n".to_vec()).unwrap();
    wait_for("the second output", || mgr.scrollback_snapshot(id).as_deref() == Some(b"beforeafter")).await;
}

#[tokio::test]
async fn a_reconnect_with_a_position_is_sent_only_the_rest() {
    let dir = tempfile::tempdir().unwrap();
    let host = serve(dir.path(), crate::caps_adapters::pty()).await;
    let id = two_part_shell(dir.path(), &host).await;

    // First connection: no position named, so a snapshot from the start of the stream.
    let (mut ws, _) = connect_async(pty_url(&host, &id, "")).await.unwrap();
    let hello = next_json(&mut ws).await;
    assert_eq!((hello["type"].as_str(), hello["protocol"].as_u64()), (Some("hello"), Some(2)));
    assert!(hello["flow"]["high"].is_u64(), "flow control is still offered: {hello}");
    assert_eq!(hello["resume"], json!({"start": 0, "delta": false}));
    let replay = next_bytes(&mut ws).await;
    assert_eq!(replay, b"before");
    let reached = hello["resume"]["start"].as_u64().unwrap() + replay.len() as u64;
    ws.close(None).await.unwrap();
    drop(ws);

    release_shell(&id).await;

    // Second connection names where the first one got to: only the rest comes, marked as a continuation.
    let (mut ws, _) = connect_async(pty_url(&host, &id, &format!("&after={reached}"))).await.unwrap();
    let hello = next_json(&mut ws).await;
    assert_eq!(hello["resume"], json!({"start": reached, "delta": true}));
    assert_eq!(next_bytes(&mut ws).await, b"after");

    // Fully caught up: the hello says so and no replay frame follows; the next frame is the exit.
    let (mut idle, _) = connect_async(pty_url(&host, &id, &format!("&after={}", reached + 5))).await.unwrap();
    assert_eq!(next_json(&mut idle).await["resume"], json!({"start": reached + 5, "delta": true}));
    PtyManager::global().kill(&id).unwrap();
    assert_eq!(next_json(&mut idle).await["type"], "exit");
    assert_eq!(next_json(&mut ws).await["type"], "exit");
    host.stop().await.unwrap();
}

#[tokio::test]
async fn an_unknown_position_gets_a_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let host = serve(dir.path(), crate::caps_adapters::pty()).await;
    let id = two_part_shell(dir.path(), &host).await;
    release_shell(&id).await;

    // Ahead of the stream, not a number, negative: each is answered with the whole scrollback.
    for after in ["&after=99999999999", "&after=abc", "&after=-1", "&after="] {
        let (mut ws, _) = connect_async(pty_url(&host, &id, after)).await.unwrap();
        let hello = next_json(&mut ws).await;
        assert_eq!(hello["resume"], json!({"start": 0, "delta": false}), "{after}");
        assert_eq!(next_bytes(&mut ws).await, b"beforeafter", "{after}");
    }
    host.stop().await.unwrap();
}

/// Records what happens to the flow-control handles a fake backend hands out.
struct LoggedFlow(usize, Arc<Mutex<Vec<String>>>);

impl PtyFlow for LoggedFlow {
    fn enable(&self) {
        self.1.lock().unwrap().push(format!("enable:{}", self.0));
    }
    fn ack(&self, bytes: u64) {
        self.1.lock().unwrap().push(format!("ack:{}:{bytes}", self.0));
    }
}

impl Drop for LoggedFlow {
    fn drop(&mut self) {
        self.1.lock().unwrap().push(format!("drop:{}", self.0));
    }
}

const FIRST: &[u8] = b"start";
const MISSED: [&[u8]; 3] = [b"aaa", b"bbb", b"ccc"];

/// The sender side of a fake session: a one-chunk channel, so three chunks in a row overflow its receiver.
#[derive(Default)]
struct FakeStream {
    /// Sender behind the receiver handed out last; the test sends live output and the end marker through it.
    live: Mutex<Option<broadcast::Sender<Vec<u8>>>>,
}

impl FakeStream {
    /// A receiver for a client that has been sent `FIRST`; with `overflowed` it has already missed `MISSED`.
    fn open(&self, overflowed: bool) -> PtyAttachment {
        let (tx, rx) = broadcast::channel(1);
        if overflowed {
            for chunk in MISSED {
                tx.send(chunk.to_vec()).unwrap();
            }
        }
        *self.live.lock().unwrap() = Some(tx);
        (mpsc::unbounded_channel::<PtyInput>().0, rx, FIRST.to_vec())
    }

    fn send(&self, chunk: &[u8]) {
        self.live.lock().unwrap().as_ref().expect("attached").send(chunk.to_vec()).unwrap();
    }
}

/// A backend with positions. Its stream is `FIRST` followed by `MISSED`; a client that attaches again is answered
/// from the position it names, or with a snapshot starting at `snapshot_from` when that is set.
struct Positioned {
    stream: FakeStream,
    overflowed_at_attach: bool,
    snapshot_from: Option<u64>,
    calls: Mutex<Vec<Option<u64>>>,
    flow_log: Arc<Mutex<Vec<String>>>,
}

impl Positioned {
    fn new(overflowed_at_attach: bool, snapshot_from: Option<u64>) -> Arc<Self> {
        Arc::new(Self { stream: FakeStream::default(), overflowed_at_attach, snapshot_from, calls: Mutex::default(), flow_log: Arc::default() })
    }

    fn calls(&self) -> Vec<Option<u64>> {
        self.calls.lock().unwrap().clone()
    }

    fn flow_log(&self) -> Vec<String> {
        self.flow_log.lock().unwrap().clone()
    }
}

impl PtyApi for Positioned {
    fn attach(&self, _id: &str) -> Option<PtyAttachment> {
        unreachable!("the socket attaches with attach_from")
    }

    fn attach_from(&self, _id: &str, after: Option<u64>) -> Option<PtyAttachmentFrom> {
        let nth = {
            let mut calls = self.calls.lock().unwrap();
            calls.push(after);
            calls.len() - 1
        };
        let flow: Option<Box<dyn PtyFlow>> = Some(Box::new(LoggedFlow(nth, self.flow_log.clone())));
        if nth == 0 {
            return Some((self.stream.open(self.overflowed_at_attach), flow, Some(PtyResume { start: 0, delta: false })));
        }
        let all = [FIRST, &MISSED.concat()].concat();
        let (start, delta) = match self.snapshot_from {
            Some(start) => (start, false),
            None => (after.expect("a client with a position names it"), true),
        };
        let (input, output, _) = self.stream.open(false);
        Some(((input, output, all[start as usize..].to_vec()), flow, Some(PtyResume { start, delta })))
    }
}

#[tokio::test]
async fn a_lagged_client_is_caught_up_in_place() {
    let dir = tempfile::tempdir().unwrap();
    let pty = Positioned::new(true, None);
    let host = serve(dir.path(), pty.clone()).await;
    let (mut ws, _) = connect_async(pty_url(&host, "pty_fake", "")).await.unwrap();
    assert_eq!(next_json(&mut ws).await["resume"], json!({"start": 0, "delta": false}));
    assert_eq!(next_bytes(&mut ws).await, FIRST);
    // The receiver had overflowed. No reset: the next frame is exactly what was missed, once.
    assert_eq!(next_bytes(&mut ws).await, MISSED.concat());
    assert_eq!(pty.calls(), [None, Some(FIRST.len() as u64)]);

    // The socket now follows the new receiver, and positions keep counting from the end of the delta.
    pty.stream.send(b"live");
    assert_eq!(next_bytes(&mut ws).await, b"live");
    pty.stream.send(b"");
    assert_eq!(next_json(&mut ws).await, json!({"type": "exit"}));
    assert!(next_frame(&mut ws).await.is_close());
    host.stop().await.unwrap();
}

#[tokio::test]
async fn a_lagged_client_too_far_behind_is_reset_with_a_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let pty = Positioned::new(true, Some(8));
    let host = serve(dir.path(), pty.clone()).await;
    let (mut ws, _) = connect_async(pty_url(&host, "pty_fake", "")).await.unwrap();
    assert_eq!(next_json(&mut ws).await["resume"], json!({"start": 0, "delta": false}));
    assert_eq!(next_bytes(&mut ws).await, FIRST);
    // What followed position 5 is gone (the backend only holds 8 onwards): reset, then the snapshot.
    assert_eq!(next_json(&mut ws).await, json!({"type": "reset", "start": 8}));
    assert_eq!(next_bytes(&mut ws).await, b"bbbccc");
    assert_eq!(pty.calls(), [None, Some(5)]);

    // A second lag is healed from the end of that snapshot (8 + 6), not from the first position.
    for chunk in MISSED {
        pty.stream.send(chunk);
    }
    assert_eq!(next_json(&mut ws).await, json!({"type": "reset", "start": 8}));
    assert_eq!(next_bytes(&mut ws).await, b"bbbccc");
    assert_eq!(pty.calls(), [None, Some(5), Some(14)]);
    host.stop().await.unwrap();
}

#[tokio::test]
async fn lag_healing_keeps_flow_control_on_for_a_client_that_asked() {
    let dir = tempfile::tempdir().unwrap();
    let pty = Positioned::new(false, None);
    let host = serve(dir.path(), pty.clone()).await;
    let (mut ws, _) = connect_async(pty_url(&host, "pty_fake", "")).await.unwrap();
    assert!(next_json(&mut ws).await["flow"]["high"].is_u64());
    assert_eq!(next_bytes(&mut ws).await, FIRST);
    ws.send(Message::Text(r#"{"type":"flow"}"#.into())).await.unwrap();
    wait_for("flow control to be enabled", || pty.flow_log() == ["enable:0"]).await;

    for chunk in MISSED {
        pty.stream.send(chunk);
    }
    assert_eq!(next_bytes(&mut ws).await, MISSED.concat());
    assert_eq!(pty.calls(), [None, Some(5)]);
    // The old handle is released and the one that replaced it gates from the start.
    assert_eq!(pty.flow_log(), ["enable:0", "drop:0", "enable:1"]);
    ws.send(Message::Text(r#"{"type":"ack","bytes":9}"#.into())).await.unwrap();
    wait_for("the acknowledgement", || pty.flow_log().last().map(String::as_str) == Some("ack:1:9")).await;
    host.stop().await.unwrap();
}

/// A backend that only implements what existed before positions: the default `attach_from` serves it.
struct Unpositioned(FakeStream, Arc<Mutex<Vec<String>>>);

impl PtyApi for Unpositioned {
    fn attach(&self, _id: &str) -> Option<PtyAttachment> {
        Some(self.0.open(true))
    }

    fn attach_flow(&self, id: &str) -> Option<(PtyAttachment, Option<Box<dyn PtyFlow>>)> {
        self.attach(id).map(|a| (a, Some(Box::new(LoggedFlow(0, self.1.clone())) as Box<dyn PtyFlow>)))
    }
}

#[tokio::test]
async fn a_backend_without_positions_says_nothing_about_resume() {
    let dir = tempfile::tempdir().unwrap();
    let pty = Arc::new(Unpositioned(FakeStream::default(), Arc::default()));
    let host = serve(dir.path(), pty.clone()).await;
    let (mut ws, _) = connect_async(pty_url(&host, "pty_fake", "&after=5")).await.unwrap();
    let hello = next_json(&mut ws).await;
    assert_eq!(hello["type"], "hello");
    assert!(hello["flow"]["high"].is_u64());
    assert!(hello.get("resume").is_none(), "{hello}");
    assert_eq!(next_bytes(&mut ws).await, FIRST);
    // The lag is skipped as before: the chunk the channel still holds arrives, nothing is re-sent, the socket stays.
    assert_eq!(next_bytes(&mut ws).await, b"ccc");
    pty.0.send(b"live");
    assert_eq!(next_bytes(&mut ws).await, b"live");
    pty.0.send(b"");
    assert_eq!(next_json(&mut ws).await, json!({"type": "exit"}));
    host.stop().await.unwrap();
}

/// Links a development app that holds `host.pty` and returns an app token for it.
fn terminal_app(host: &RunningHost, apps: &std::path::Path, id: &str) -> String {
    let folder = apps.join(id);
    std::fs::create_dir_all(&folder).unwrap();
    let manifest = json!({"schema": "mini.app/v1", "id": id, "name": "Terminal fixture", "version": "1.0.0",
        "publisher": {"id": "test", "name": "Test"}, "entry": {"ui": "index.html"},
        "views": [{"id": "main", "title": "Terminal", "slots": ["pane"], "default": "pane"}],
        "capabilities": [{"id": "host.pty", "reason": "Terminal"}]});
    std::fs::write(folder.join("manifest.json"), manifest.to_string()).unwrap();
    std::fs::write(folder.join("index.html"), "").unwrap();
    crate::apps::dev_link(&host.state, &folder).unwrap();
    host.state.mint_token(mini_store::TokenKind::App, Some(id), None, json!({}), None).unwrap().0
}

/// A terminal one app started is refused to another app holding `host.pty`, as every `host.pty` call refuses it; its own
/// app and the shell still attach.
#[tokio::test]
async fn another_apps_terminal_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let host = serve(dir.path(), crate::caps_adapters::pty()).await;
    let owner = terminal_app(&host, &dir.path().join("apps"), "dev.test.term-a");
    let other = terminal_app(&host, &dir.path().join("apps"), "dev.test.term-b");
    let opts = SpawnOptions {
        cwd: dir.path().to_path_buf(),
        shell: Some("/bin/sh".into()),
        args: Some(vec!["-c".into(), "printf ready; sleep 30".into()]),
        cols: 80,
        rows: 24,
        env: vec![],
        owner: Some("dev.test.term-a".into()),
    };
    let mgr = PtyManager::global();
    let id = mgr.spawn(opts, host.env()).unwrap()["id"].as_str().unwrap().to_string();
    wait_for("the first output", || mgr.scrollback_snapshot(&id).as_deref() == Some(b"ready")).await;
    let url = |token: &str| format!("ws://{}/api/v1/ws/pty/{id}?token={token}", host.addr);

    match connect_async(url(&other)).await {
        Err(tokio_tungstenite::tungstenite::Error::Http(response)) => assert_eq!(response.status(), 403),
        Err(e) => panic!("expected a refusal, got {e}"),
        Ok(_) => panic!("another app attached to the terminal"),
    }
    match connect_async(format!("ws://{}/api/v1/ws/pty/pty_missing?token={other}", host.addr)).await {
        Err(tokio_tungstenite::tungstenite::Error::Http(response)) => assert_eq!(response.status(), 404),
        Err(e) => panic!("expected not found, got {e}"),
        Ok(_) => panic!("attached to a terminal that does not exist"),
    }
    for token in [owner.as_str(), host.shell_token.as_str()] {
        let (mut ws, _) = connect_async(url(token)).await.unwrap();
        assert_eq!(next_json(&mut ws).await["type"], "hello");
        assert_eq!(next_bytes(&mut ws).await, b"ready");
    }
    mgr.kill(&id).unwrap();
    host.stop().await.unwrap();
}
