use crate::{HostBuilder, PtyApi, PtyAttachment, PtyFlow};
use futures_util::StreamExt;
use mini_caps::pty::{PtyManager, SpawnOptions};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};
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
