//! stdio transport: newline-delimited JSON-RPC on stdin/stdout. Logs never go to stdout.

use crate::{names_mark, rpc_error, McpServer, RpcError, PARSE_ERROR};
use futures_util::future::poll_immediate;
use mini_contract::{ActionGateway, Actor};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;
use tokio::task::JoinSet;

/// How often the stdio server checks whether the tool list changed (sends `notifications/tools/list_changed`).
const LIST_POLL: Duration = Duration::from_secs(15);
/// Grace period for in-flight calls after stdin closes, and then for the answers to be read.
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
/// and `notifications/tools/list_changed` (with the same for prompts and resources) is sent when it changes.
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
    let mut writer_task = tokio::spawn(async move {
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
            // The names as Mini has them now, and as the client last heard of them.
            let mut now: Option<u64> = None;
            let mut known: Option<u64> = None;
            // Revision of the list `now` was read from; an unchanged revision skips parsing the list.
            let mut revision: Option<u64> = None;
            loop {
                let forced = tokio::select! {
                    _ = tokio::time::sleep(every) => false,
                    _ = server.tools_changed() => true,
                };
                if !server.is_initialized() {
                    continue;
                }
                if let Some(given) = server.take_given() {
                    known = Some(given);
                }
                let before = if now.is_some() && !forced { revision } else { None };
                match server.tool_names_if_changed(&actor, before).await {
                    Ok((rev, names)) => {
                        revision = rev;
                        if let Some(names) = names {
                            now = Some(names_mark(&names));
                        }
                    }
                    Err(_) if forced => (revision, now) = (None, None),
                    Err(_) => continue,
                }
                if forced || known.is_some_and(|k| Some(k) != now) {
                    // The prompts and the team's items follow from the actions: a client that asked for them before its
                    // approval was given none, and asks again only when told.
                    for list in ["tools", "prompts", "resources"] {
                        let n = json!({ "jsonrpc": "2.0", "method": format!("notifications/{list}/list_changed") });
                        if tx.send(n.to_string()).is_err() {
                            return;
                        }
                    }
                }
                known = now;
            }
        })
    });

    let mut reader = BufReader::new(reader);
    let mut inflight = JoinSet::new();
    let read_result = loop {
        let mut line = Vec::new();
        match reader.read_until(b'\n', &mut line).await {
            Ok(0) => break Ok(()),
            Ok(_) => {}
            Err(e) => break Err(e),
        }
        // A line that is not text is one bad request, answered as one; the connection goes on.
        let Ok(line) = String::from_utf8(line) else {
            let e = rpc_error(serde_json::Value::Null, RpcError::new(PARSE_ERROR, "Parse error: the line is not UTF-8"));
            let _ = tx.send(e.to_string());
            continue;
        };
        if line.trim().is_empty() {
            continue;
        }
        let (server, actor, tx, session) = (server.clone(), actor.clone(), tx.clone(), session.clone());
        let mut answer = Box::pin(async move {
            if let Some(resp) = server.handle_text(&actor, Some(&session), &line).await {
                let _ = tx.send(resp);
            }
        });
        // Each line starts here, in the order it was written, and only then goes on beside the others: a cancel right
        // behind its call finds the call registered.
        if poll_immediate(&mut answer).await.is_none() {
            inflight.spawn(answer);
        }
        // Reap finished tasks so the set does not grow without bound.
        while inflight.try_join_next().is_some() {}
    };

    let _ = tokio::time::timeout(DRAIN, async { while inflight.join_next().await.is_some() {} }).await;
    inflight.abort_all();
    if let Some(w) = watcher {
        w.abort();
    }
    drop(tx);
    // A client that hung up may leave its end of the pipe open and never read: what is left then goes nowhere.
    let write_result = match tokio::time::timeout(DRAIN, &mut writer_task).await {
        Ok(written) => written.unwrap_or(Ok(())),
        Err(_) => {
            writer_task.abort();
            Ok(())
        }
    };
    read_result.and(write_result)
}
