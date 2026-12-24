//! The team's items as resources: listed by name, read by their link, through the same gateway as every call.
use mini_contract::{ActionGateway, ActionInfo, ActivityEvent, Actor, BoxFuture, ErrorCode, InvokeRequest, InvokeResponse, MiniError, MiniResult};
use mini_mcp::McpServer;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

const LINK: &str = "mini://open?app=dev.mini.canvas&item=main&ws=w1&prj=p1";

/// Platform tools as `mode` answers for it: a team, a personal workspace, or a person who is asked first.
struct Team { mode: &'static str, actions: Vec<&'static str>, calls: Mutex<Vec<InvokeRequest>> }

impl ActionGateway for Team {
    fn list_actions(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        let list = self.actions.iter().map(|id| ActionInfo {
            app_id: "dev.mini.platform".into(), app_name: "Platform tools".into(),
            def: serde_json::from_value(json!({"id": id, "title": id, "description": "", "input": {"type": "object"}, "sideEffect": "none", "handler": "worker"})).unwrap(),
        }).collect();
        Box::pin(async { Ok(list) })
    }
    fn invoke(&self, _actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        self.calls.lock().unwrap().push(request.clone());
        let mode = self.mode;
        Box::pin(async move {
            let ok = |output: Value| Ok(InvokeResponse::Ok { output, invocation: "inv_1".into() });
            match (mode, request.action.as_str()) {
                ("ask", _) => Ok(InvokeResponse::Pending { request: "req_1".into(), expires_at: 1_900_000_000_000, invocation: "inv_1".into() }),
                ("team", "platform.team.items.v1") => ok(json!({ "place": {"kind": "project", "name": "Launch"}, "total": 4, "items": [
                    { "app": "dev.mini.canvas", "key": "main", "title": "Launch board", "link": LINK, "shelf": {"keptBy": "Ben"}, "discussion": {"messages": 1, "resolved": false, "with": {"to": "You"}} },
                    { "app": "dev.mini.notes", "key": "n1", "title": "Plan", "link": "mini://open?app=dev.mini.notes&item=n1&ws=w1&prj=p1", "discussion": {"messages": 3, "resolved": true} },
                    { "app": "x", "key": "k", "title": "No link" },
                    { "app": "x", "key": "k", "title": "Not Mini's", "link": "https://example.com" },
                ] })),
                ("team", "platform.team.item.v1") if request.input["link"] == LINK => ok(json!({ "title": "Launch board", "untrusted": {"source": "your team"} })),
                _ => Err(MiniError::new(ErrorCode::InvalidInput, "This is a personal workspace, so there is no team here.")),
            }
        })
    }
    fn list_apps(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async { Err(MiniError::not_found("unused")) })
    }
    fn activity(&self, _actor: Actor, _limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        Box::pin(async { Ok(vec![]) })
    }
}

const BOTH: [&str; 2] = ["platform.team.items.v1", "platform.team.item.v1"];
fn server(mode: &'static str, actions: &[&'static str]) -> (Arc<Team>, McpServer) {
    let g = Arc::new(Team { mode, actions: actions.to_vec(), calls: Mutex::new(vec![]) });
    (g.clone(), McpServer::new(g))
}
async fn rpc(s: &McpServer, method: &str, params: Value) -> Value {
    let actor = Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() };
    let msg = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    serde_json::from_str(&s.handle_text(&actor, Some("mcp_s1"), &msg.to_string()).await.unwrap()).unwrap()
}

#[tokio::test]
async fn lists_the_teams_items_and_reads_one_by_its_link() {
    let (g, s) = server("team", &BOTH);
    let r = rpc(&s, "resources/list", json!({})).await["result"]["resources"].clone();
    assert_eq!(r.as_array().unwrap().iter().map(|x| x["title"].as_str().unwrap()).collect::<Vec<_>>(), ["Recent Mini activity", "Launch board", "Plan"]);
    assert_eq!(r[1], json!({"uri": LINK, "name": "Launch board", "title": "Launch board", "description": "What your team has on this item in Launch: on the team shelf, with you, 1 comment.", "mimeType": "application/json"}));
    assert_eq!(r[2]["description"], "What your team has on this item in Launch: 3 comments, resolved.");
    let r = rpc(&s, "resources/read", json!({"uri": LINK})).await;
    let c = &r["result"]["contents"][0];
    assert_eq!((c["uri"].as_str(), c["mimeType"].as_str()), (Some(LINK), Some("application/json")));
    let answer: Value = serde_json::from_str(c["text"].as_str().unwrap()).unwrap();
    assert_eq!(answer, json!({"title": "Launch board", "untrusted": {"source": "your team"}}));
    // As the agent, in its session, and without holding the list up for a decision.
    let calls = g.calls.lock().unwrap();
    assert!(calls.iter().all(|c| c.wait_ms == 0 && c.task.as_deref() == Some("mcp_s1")), "{calls:?}");
}

#[tokio::test]
async fn lists_no_items_without_a_team_or_without_the_right_to_read_one() {
    for (mode, actions, asked) in [("personal", &BOTH[..], 1), ("ask", &BOTH[..], 1), ("team", &BOTH[..1], 0), ("team", &[][..], 0)] {
        let (g, s) = server(mode, actions);
        assert_eq!(rpc(&s, "resources/list", json!({})).await["result"]["resources"].as_array().unwrap().len(), 1, "{mode} {actions:?}");
        assert_eq!(g.calls.lock().unwrap().len(), asked, "{mode} {actions:?}");
    }
    let read = |mode, uri: String| async move { rpc(&server(mode, &BOTH).1, "resources/read", json!({ "uri": uri })).await["error"].clone() };
    let e = read("personal", LINK.into()).await;
    assert_eq!((e["code"].as_i64(), e["message"].as_str().unwrap().contains("personal workspace")), (Some(-32002), true), "{e}");
    assert!(read("ask", LINK.into()).await["message"].as_str().unwrap().contains("platform__team__item__v1"));
    for uri in ["https://example.com".into(), String::new(), format!("{LINK}{}", "x".repeat(2100))] {
        assert_eq!(read("team", uri).await["message"], "Resource not found");
    }
}
