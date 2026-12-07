//! stdio transport: newline-delimited JSON-RPC on stdin/stdout. Logs never go to stdout.

use crate::McpServer;
use mini_contract::{ActionGateway, Actor};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;
use tokio::task::JoinSet;

/// How often the stdio server checks whether the tool list changed (sends `notifications/tools/list_changed`).
const LIST_POLL: Duration = Duration::from_secs(15);
/// Grace period for in-flight calls after stdin closes.
const DRAIN: Duration = Duration::from_secs(5);

/// Serve MCP over the process's stdin/stdout until stdin closes.
pub async fn run_stdio(gateway: Arc<dyn ActionGateway>, actor: Actor) {
    let server = Arc::new(McpServer::new(gateway));
    if let Err(e) = serve_io(server, actor, tokio::io::stdin(), tokio::io::stdout(), Some(LIST_POLL)).await {
        tracing::error!("MCP stdio transport stopped: {e}");
    }
}

/// Serve MCP over any reader/writer pair (used by [`run_stdio`], `mini mcp` and tests).
/// Requests are handled concurrently, so `ping` is answered while a call waits for approval.
/// With `list_poll`, the tool list is re-checked at that interval once the client is initialized,
/// and `notifications/tools/list_changed` is sent when it changes.
pub async fn serve_io<R, W>(
    server: Arc<McpServer>,
    actor: Actor,
    reader: R,
    writer: W,
    list_poll: Option<Duration>,
) -> std::io::Result<()>
where
    R: AsyncRead + Unpin + Send + 'static,
    W: AsyncWrite + Unpin + Send + 'static,
{
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let mut writer = writer;
    let writer_task = tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            writer.write_all(line.as_bytes()).await?;
            writer.write_all(b"\n").await?;
            writer.flush().await?;
        }
        Ok::<_, std::io::Error>(())
    });

    let session = mini_contract::new_id("mcp");
    let watcher = list_poll.map(|every| {
        let server = server.clone();
        let actor = actor.clone();
        let tx = tx.clone();
        tokio::spawn(async move {
            let mut last: Option<Vec<String>> = None;
            // Revision of the list `last` was read from; an unchanged revision skips parsing the list.
            let mut revision: Option<u64> = None;
            loop {
                let forced = tokio::select! {
                    _ = tokio::time::sleep(every) => false,
                    _ = server.tools_changed() => true,
                };
                if !server.is_initialized() {
                    continue;
                }
                if forced {
                    let n = json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" });
                    if tx.send(n.to_string()).is_err() {
                        break;
                    }
                    (revision, last) = match server.tool_names_if_changed(&actor, None).await {
                        Ok((rev, names)) => (rev, names),
                        Err(_) => (None, None),
                    };
                    continue;
                }
                let known = if last.is_some() { revision } else { None };
                if let Ok((rev, names)) = server.tool_names_if_changed(&actor, known).await {
                    revision = rev;
                    let Some(names) = names else { continue };
                    if last.as_ref().is_some_and(|l| l != &names) {
                        let n = json!({ "jsonrpc": "2.0", "method": "notifications/tools/list_changed" });
                        if tx.send(n.to_string()).is_err() {
                            break;
                        }
                    }
                    last = Some(names);
                }
            }
        })
    });

    let mut lines = BufReader::new(reader).lines();
    let mut inflight = JoinSet::new();
    let read_result = loop {
        let line = match lines.next_line().await {
            Ok(Some(l)) => l,
            Ok(None) => break Ok(()),
            Err(e) => break Err(e),
        };
        if line.trim().is_empty() {
            continue;
        }
        let (server, actor, tx, session) = (server.clone(), actor.clone(), tx.clone(), session.clone());
        inflight.spawn(async move {
            if let Some(resp) = server.handle_text(&actor, Some(&session), &line).await {
                let _ = tx.send(resp);
            }
        });
        // Reap finished tasks so the set does not grow without bound.
        while inflight.try_join_next().is_some() {}
    };

    let _ = tokio::time::timeout(DRAIN, async { while inflight.join_next().await.is_some() {} }).await;
    inflight.abort_all();
    if let Some(w) = watcher {
        w.abort();
    }
    drop(tx);
    let write_result = writer_task.await.unwrap_or(Ok(()));
    read_result.and(write_result)
}
