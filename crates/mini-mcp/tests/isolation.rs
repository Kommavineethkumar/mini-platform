//! Tool maps belong to one agent: no cross-agent leakage, no refetch storm, compact results.

use mini_contract::{
    ActionDef, ActionGateway, ActionInfo, ActivityEvent, Actor, BoxFuture, InvokeRequest, InvokeResponse, MiniResult,
};
use mini_mcp::McpServer;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

/// Each agent sees one action of its own; `list_actions` and `invoke` calls are recorded.
#[derive(Default)]
struct PerAgentGateway {
    lists: AtomicUsize,
    invoked: Mutex<Vec<(Actor, String)>>,
}

fn info(id: &str) -> ActionInfo {
    let def: ActionDef = serde_json::from_value(json!({
        "id": id, "title": format!("Do {id}"), "description": "Test action.",
        "input": {"type": "object"}, "sideEffect": "local", "handler": "worker"
    }))
    .unwrap();
    ActionInfo {
        app_id: "dev.mini.test".into(),
        app_name: "Test".into(),
        def,
    }
}

fn agent(id: &str) -> Actor {
    Actor::External {
        agent_id: id.into(),
        name: id.into(),
    }
}

fn action_of(actor: &Actor) -> &'static str {
    match actor {
        Actor::External { agent_id, .. } if agent_id == "ag_a" => "notes.create.v1",
        _ => "mail.send.v1",
    }
}

/// A result shaped like a typical list action: twenty small records.
fn representative_output() -> Value {
    let items: Vec<Value> = (0..20)
        .map(|i| json!({ "id": format!("n_{i}"), "title": format!("Note {i}"), "tags": ["work", "inbox"], "pinned": i % 2 == 0, "updatedAt": 1_900_000_000_000_i64 + i }))
        .collect();
    json!({ "items": items, "total": 20, "nextCursor": null })
}

impl ActionGateway for PerAgentGateway {
    fn list_actions(&self, actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        self.lists.fetch_add(1, Ordering::SeqCst);
        Box::pin(async move {
            // Yield so concurrent callers really overlap.
            tokio::task::yield_now().await;
            Ok(vec![info(action_of(&actor))])
        })
    }
    fn invoke(&self, actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        self.invoked.lock().unwrap().push((actor, request.action));
        Box::pin(async {
            Ok(InvokeResponse::Ok {
                output: representative_output(),
                invocation: "inv_1".into(),
            })
        })
    }
    fn list_apps(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async { Ok(json!([])) })
    }
    fn activity(&self, _actor: Actor, _limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        Box::pin(async { Ok(vec![]) })
    }
}

fn server() -> (Arc<PerAgentGateway>, McpServer) {
    let gw = Arc::new(PerAgentGateway::default());
    let server = McpServer::new(gw.clone());
    (gw, server)
}

async fn rpc(s: &McpServer, actor: &Actor, method: &str, params: Value) -> Value {
    let msg = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    s.handle_value(actor, None, msg).await.unwrap()
}

async fn call(s: &McpServer, actor: &Actor, name: &str) -> Value {
    rpc(s, actor, "tools/call", json!({"name": name, "arguments": {}})).await
}

fn tool_names(list: &Value) -> Vec<&str> {
    list["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|t| t["name"].as_str())
        .filter(|n| !n.starts_with("mini_"))
        .collect()
}

#[tokio::test]
async fn agents_do_not_see_each_others_tools() {
    let (gw, s) = server();
    let (a, b) = (agent("ag_a"), agent("ag_b"));
    assert_eq!(
        tool_names(&rpc(&s, &a, "tools/list", json!({})).await),
        ["notes__create__v1"]
    );
    assert_eq!(
        tool_names(&rpc(&s, &b, "tools/list", json!({})).await),
        ["mail__send__v1"]
    );

    // Each agent still reaches its own tool after the other one listed.
    assert_eq!(call(&s, &a, "notes__create__v1").await["result"]["isError"], false);
    assert_eq!(call(&s, &b, "mail__send__v1").await["result"]["isError"], false);

    // A name only the other agent has is unknown, and nothing is invoked for it.
    let r = call(&s, &b, "notes__create__v1").await;
    assert_eq!(r["error"]["code"], -32602, "{r}");
    let r = call(&s, &a, "mail__send__v1").await;
    assert_eq!(r["error"]["code"], -32602, "{r}");
    assert_eq!(
        *gw.invoked.lock().unwrap(),
        [
            (a.clone(), "notes.create.v1".to_string()),
            (b.clone(), "mail.send.v1".to_string())
        ]
    );
}

#[tokio::test]
async fn interleaved_agents_do_not_refetch_the_list() {
    let (gw, s) = server();
    let (a, b) = (agent("ag_a"), agent("ag_b"));
    rpc(&s, &a, "tools/list", json!({})).await;
    rpc(&s, &b, "tools/list", json!({})).await;
    let listed = gw.lists.load(Ordering::SeqCst);
    for _ in 0..20 {
        assert_eq!(call(&s, &a, "notes__create__v1").await["result"]["isError"], false);
        assert_eq!(call(&s, &b, "mail__send__v1").await["result"]["isError"], false);
    }
    let refetches = gw.lists.load(Ordering::SeqCst) - listed;
    println!("list_actions refetches across 2 agents x 20 calls: {refetches}");
    assert_eq!(refetches, 0);
}

#[tokio::test]
async fn repeated_unknown_tool_refetches_once() {
    let (gw, s) = server();
    let a = agent("ag_a");
    rpc(&s, &a, "tools/list", json!({})).await;
    let listed = gw.lists.load(Ordering::SeqCst);
    for _ in 0..20 {
        assert_eq!(call(&s, &a, "gone__tool__v1").await["error"]["code"], -32602);
    }
    let refetches = gw.lists.load(Ordering::SeqCst) - listed;
    println!("list_actions refetches for 20 unknown-tool calls: {refetches}");
    assert_eq!(refetches, 1);
}

#[tokio::test]
async fn concurrent_calls_on_a_cold_map_share_one_fetch() {
    let (gw, s) = server();
    let a = agent("ag_a");
    // No tools/list first: the client kept its list across a server restart.
    let results = futures_util::future::join_all((0..8).map(|_| call(&s, &a, "notes__create__v1"))).await;
    for r in &results {
        assert_eq!(r["result"]["isError"], false, "{r}");
    }
    let fetches = gw.lists.load(Ordering::SeqCst);
    println!("list_actions fetches for 8 concurrent cold calls: {fetches}");
    assert_eq!(fetches, 1);
}

#[tokio::test]
async fn structured_result_text_is_compact_json() {
    let (_gw, s) = server();
    let a = agent("ag_a");
    let result = call(&s, &a, "notes__create__v1").await["result"].clone();
    let text = result["content"][0]["text"].as_str().unwrap();
    println!(
        "tool result bytes: {} (text {}, structured {})",
        result.to_string().len(),
        text.len(),
        result["structuredContent"].to_string().len()
    );
    // Text-only clients still get the whole value as valid JSON.
    assert_eq!(serde_json::from_str::<Value>(text).unwrap(), result["structuredContent"]);
    assert_eq!(result["structuredContent"], representative_output());
    assert!(!text.contains('\n'), "text must not be pretty-printed");
}

/// A gateway with a revision: counts polls and how many of them had to produce the list.
#[derive(Default)]
struct RevisionedGateway {
    revision: std::sync::atomic::AtomicU64,
    polls: AtomicUsize,
    produced: AtomicUsize,
}

impl mini_mcp::ListChanges for RevisionedGateway {
    fn list_if_changed(&self, _actor: Actor, known: Option<u64>) -> BoxFuture<'static, MiniResult<(u64, Option<Vec<ActionInfo>>)>> {
        self.polls.fetch_add(1, Ordering::SeqCst);
        let revision = self.revision.load(Ordering::SeqCst);
        let actions = (known != Some(revision)).then(|| {
            self.produced.fetch_add(1, Ordering::SeqCst);
            (0..=revision).map(|i| info(&format!("notes.action{i}.v1"))).collect()
        });
        Box::pin(async move { Ok((revision, actions)) })
    }
}

#[tokio::test]
async fn stdio_poll_reads_the_list_only_when_its_revision_changes() {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    let (gw, _) = server();
    let rev = Arc::new(RevisionedGateway::default());
    let s = Arc::new(McpServer::new(gw).with_list_changes(rev.clone()));
    let (mut client_in, server_in) = tokio::io::duplex(64 * 1024);
    let (server_out, client_out) = tokio::io::duplex(64 * 1024);
    let poll = std::time::Duration::from_millis(5);
    let task = tokio::spawn(mini_mcp::serve_io(s, agent("ag_a"), server_in, server_out, Some(poll)));
    client_in.write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n").await.unwrap();

    let wait_for_polls = |n: usize| {
        let rev = rev.clone();
        async move {
            let from = rev.polls.load(Ordering::SeqCst);
            while rev.polls.load(Ordering::SeqCst) < from + n {
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            }
        }
    };
    wait_for_polls(10).await;
    println!(
        "stdio polls: {}, lists produced: {}",
        rev.polls.load(Ordering::SeqCst),
        rev.produced.load(Ordering::SeqCst)
    );
    assert_eq!(rev.produced.load(Ordering::SeqCst), 1, "an unchanged list is read once");

    // A new revision with different names is read once more and announced.
    rev.revision.store(1, Ordering::SeqCst);
    let mut lines = BufReader::new(client_out).lines();
    let line = lines.next_line().await.unwrap().unwrap();
    assert_eq!(serde_json::from_str::<Value>(&line).unwrap()["method"], "notifications/tools/list_changed");
    wait_for_polls(10).await;
    assert_eq!(rev.produced.load(Ordering::SeqCst), 2);

    drop(client_in);
    task.await.unwrap().unwrap();
}
