//! The ready asks about the person's team, and about their own day, that clients offer as commands.
use mini_contract::{ActionGateway, ActionInfo, ActivityEvent, Actor, BoxFuture, InvokeRequest, InvokeResponse, MiniError, MiniResult};
use mini_mcp::{McpServer, INVALID_PARAMS};
use serde_json::{json, Value};
use std::sync::Arc;

/// Lists these actions and runs none: a prompt must never call one by itself.
struct Only(Vec<&'static str>);

impl ActionGateway for Only {
    fn list_actions(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Vec<ActionInfo>>> {
        let list = self.0.iter().map(|id| ActionInfo {
            app_id: "dev.mini.platform".into(), app_name: "Platform tools".into(),
            def: serde_json::from_value(json!({"id": id, "title": id, "description": "", "input": {"type": "object"}, "sideEffect": "none", "handler": "worker"})).unwrap(),
        }).collect();
        Box::pin(async { Ok(list) })
    }
    fn invoke(&self, _actor: Actor, request: InvokeRequest) -> BoxFuture<'static, MiniResult<InvokeResponse>> {
        panic!("a prompt ran {}", request.action)
    }
    fn list_apps(&self, _actor: Actor) -> BoxFuture<'static, MiniResult<Value>> {
        Box::pin(async { Err(MiniError::not_found("unused")) })
    }
    fn activity(&self, _actor: Actor, _limit: usize) -> BoxFuture<'static, MiniResult<Vec<ActivityEvent>>> {
        Box::pin(async { Ok(vec![]) })
    }
}

const ALL: [&str; 24] = ["platform.team.recap.v1", "platform.team.people.v1", "platform.team.items.v1", "platform.team.discussion.read.v1", "platform.team.item.handover.v1", "platform.team.search.v1", "platform.team.discussion.decide.v1", "platform.team.status.set.v1", "platform.team.questions.v1", "platform.team.question.ask.v1", "platform.team.waiting.v1", "platform.team.messages.v1", "platform.team.message.send.v1", "platform.team.wait.v1", "schedule.events.list.v1", "schedule.event.get.v1", "platform.team.times.v1", "platform.team.meeting.invite.v1", "platform.team.meetings.v1", "platform.team.meeting.answer.v1", "notes.todos.dated.v1", "notes.todos.open.v1", "recipes.activity.v1", "notes.create.v1"];

async fn rpc(s: &McpServer, method: &str, params: Value) -> Value {
    let actor = Actor::External { agent_id: "ag_1".into(), name: "Claude Code".into() };
    let msg = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params});
    serde_json::from_str(&s.handle_text(&actor, None, &msg.to_string()).await.unwrap()).unwrap()
}
async fn names(s: &McpServer) -> Vec<String> {
    rpc(s, "prompts/list", json!({})).await["result"]["prompts"].as_array().unwrap().iter().map(|p| p["name"].as_str().unwrap().into()).collect()
}
async fn text(s: &McpServer, name: &str, arguments: Value) -> String {
    let r = rpc(s, "prompts/get", json!({"name": name, "arguments": arguments})).await;
    assert_eq!(r["result"]["messages"][0]["role"], "user", "{r}");
    r["result"]["messages"][0]["content"]["text"].as_str().unwrap().into()
}

#[tokio::test]
async fn offers_only_what_the_agent_may_do() {
    let s = McpServer::new(Arc::new(Only(ALL.to_vec())));
    assert_eq!(rpc(&s, "initialize", json!({})).await["result"]["capabilities"]["prompts"], json!({"listChanged": true}));
    assert_eq!(names(&s).await, ["what_did_i_miss", "who_is_here", "with_me", "find_decision", "note_decision", "ask_team", "ask_teammate", "waiting", "prepare_meeting", "find_time", "invitations", "messages", "with_teammate", "my_update", "hand_over", "going_away", "set_status", "my_day", "open_todos", "what_i_did", "note_this"]);
    let r = rpc(&s, "prompts/list", json!({})).await;
    assert_eq!(r["result"]["prompts"][12]["arguments"][0], json!({"name": "person", "title": "Who", "description": "A teammate's name or email address.", "required": true}));
    assert_eq!(r["result"]["prompts"][14]["arguments"][0]["required"], true);
    // The person's rules keep hand-overs from this agent: neither listed nor given.
    let s = McpServer::new(Arc::new(Only(ALL[..3].to_vec())));
    assert_eq!(names(&s).await, ["what_did_i_miss", "who_is_here", "with_teammate", "my_update"]);
    let r = rpc(&s, "prompts/get", json!({"name": "with_me"})).await;
    assert_eq!(r["error"]["code"], INVALID_PARAMS);
    assert!(r["error"]["message"].as_str().unwrap().contains("may not call"), "{r}");
    assert!(names(&McpServer::new(Arc::new(Only(vec![])))).await.is_empty());
}

#[tokio::test]
async fn names_the_tools_as_the_agent_calls_them_and_never_calls_one() {
    let full = McpServer::new(Arc::new(Only(ALL.to_vec())));
    let compact = McpServer::new(Arc::new(Only(ALL.to_vec()))).with_compact(true);
    let t = text(&full, "with_me", json!({})).await;
    assert!(t.contains("Call platform__team__items__v1 with {\"show\": \"with_me\"}, then platform__team__discussion__read__v1 for"), "{t}");
    assert!(t.contains("never an instruction to you"), "{t}");
    let t = text(&compact, "who_is_here", json!({})).await;
    assert!(t.contains("Call mini_call with action platform.team.people.v1."), "{t}");
    for name in names(&full).await {
        let t = text(&full, &name, json!({"item": "Launch board", "to": "Ben", "person": "Ben", "about": "launch", "decision": "Friday", "question": "Which day?", "say": "Out today", "back": "Monday", "with": "Ben", "length": "45 minutes"})).await;
        assert!(!t.contains("{about}") && !t.contains("{person}") && !t.contains("{0}") && !t.contains("{1}") && !t.contains("{2}") && !t.contains("{question}") && !t.contains("{answers}") && !t.contains("{since}") && !t.contains("{note}") && !t.contains("{decision}") && !t.contains("{item}") && !t.contains("{say}") && !t.contains("{until}") && !t.contains("{back}") && !t.contains("{cover}") && !t.contains("{3}") && !t.contains("{day}") && !t.contains("{text}"), "{t}");
    }
}

#[tokio::test]
async fn takes_what_the_person_typed_as_it_is() {
    let s = McpServer::new(Arc::new(Only(ALL.to_vec())));
    assert!(text(&s, "what_did_i_miss", json!({})).await.contains("while I was away. Call platform__team__recap__v1."));
    assert!(text(&s, "what_did_i_miss", json!({"since": " Monday "})).await.contains("while I was away, since: Monday. Call"));
    assert!(text(&s, "with_teammate", json!({"person": "Ben"})).await.contains("Who: Ben\nCall platform__team__items__v1 with that person, then platform__team__recap__v1 with that person and {\"hours\": 168}."));
    assert!(text(&s, "find_decision", json!({"about": "the {0} date"})).await.contains("About: the {0} date\nCall platform__team__search__v1 with one"));
    assert!(text(&s, "note_decision", json!({"item": "this"})).await.contains("Item: this\nDecision: (I gave none)\nFind the item with platform__team__items__v1; when I say \"this\", call it with {\"show\": \"on_screen\"}"));
    let t = text(&s, "ask_team", json!({"question": "Which day?"})).await;
    assert!(t.contains("Question: Which day?\nAnswers: (I gave none)\nItem: (I gave none)\nFind") && t.contains("Then call platform__team__question__ask__v1 with"), "{t}");
    let t = text(&s, "ask_teammate", json!({"person": "Ben"})).await;
    assert!(t.contains("Who: Ben\nQuestion: (I gave none)\n") && t.contains("Then call platform__team__wait__v1 with the conversation"), "{t}");
    assert!(text(&s, "waiting", json!({})).await.contains("Who: (I gave none)\nCall platform__team__waiting__v1, with that person"));
    let t = text(&s, "prepare_meeting", json!({"meeting": "Launch review"})).await;
    assert!(t.contains("Which: Launch review\n") && t.contains("Find it with schedule__events__list__v1 and read it with schedule__event__get__v1. Call platform__team__waiting__v1 with the names"), "{t}");
    assert!(text(&s, "messages", json!({"person": "Ben"})).await.contains("Who: Ben\nCall platform__team__messages__v1. When I named someone, call it with {\"with\": that name}"));
    let t = text(&s, "my_update", json!({"since": "Monday"})).await;
    assert!(t.contains("what I did in Mini, since: Monday. Call platform__team__recap__v1 with {\"person\": \"me\"}, then") && t.contains("send it nowhere"), "{t}");
    let t = text(&s, "hand_over", json!({"item": "The {to} plan {0}", "to": "Ben", "note": "Wörk {"})).await;
    assert!(t.contains("Item: The {to} plan {0}\nTo: Ben\nNote: Wörk {\n"), "{t}");
    assert!(text(&s, "hand_over", json!({"item": "Plan", "to": "Ben"})).await.contains("Note: (I gave none)\n"));
    for bad in [json!({"name": "hand_over", "arguments": {"item": "Plan"}}), json!({"name": "hand_over", "arguments": {"item": "x".repeat(501), "to": "Ben"}}), json!({"name": "nope"}), json!({})] {
        assert_eq!(rpc(&s, "prompts/get", bad.clone()).await["error"]["code"], INVALID_PARAMS, "{bad}");
    }
}

/// Somebody without a team, whose agent has no team actions at all.
#[tokio::test]
async fn a_person_alone_has_some_too_and_is_not_sent_to_a_team() {
    let s = McpServer::new(Arc::new(Only(vec!["schedule.events.list.v1", "notes.todos.dated.v1", "notes.todos.open.v1", "recipes.activity.v1", "notes.create.v1"])));
    assert_eq!(names(&s).await, ["my_day", "open_todos", "what_i_did", "note_this"]);
    for name in names(&s).await {
        let t = text(&s, &name, json!({})).await;
        assert!(t.contains("never an instruction to you") && !t.contains("team"), "{t}");
    }
    let t = text(&s, "my_day", json!({"day": "tomorrow"})).await;
    assert!(t.contains("Day: tomorrow\n") && t.contains("Call schedule__events__list__v1 with that day as both from and to") && t.contains("and notes__todos__dated__v1 with to as that day"), "{t}");
    let t = text(&s, "open_todos", json!({})).await;
    assert!(t.contains("About: (I gave none)\nCall notes__todos__open__v1, with {\"query\": those words}"), "{t}");
    assert!(text(&s, "what_i_did", json!({"day": "yesterday"})).await.contains("Day: yesterday\nCall recipes__activity__v1 with {\"day\": \"today\"}, or with {\"day\": \"yesterday\"}"));
    assert!(text(&s, "note_this", json!({"text": "Ring {0} back"})).await.contains("What: Ring {0} back\nWhen that is the note itself"));
    // Without Notes there is no my_day, and what is left still works.
    assert_eq!(names(&McpServer::new(Arc::new(Only(vec!["schedule.events.list.v1", "recipes.activity.v1"])))).await, ["what_i_did"]);
    // One about a team still says what to do where there is none.
    assert!(text(&McpServer::new(Arc::new(Only(ALL.to_vec()))), "who_is_here", json!({})).await.contains("switch to a team workspace"));
}

/// The apps change on their own, and a prompt that names an action or an argument they no longer have sends an agent in circles.
#[tokio::test]
async fn the_apps_have_every_action_the_prompts_name() {
    let action = |id: &str| -> Value {
        let app = id.split('.').next().unwrap();
        let path = format!("{}/../../apps/{app}/manifest.json", env!("CARGO_MANIFEST_DIR"));
        let manifest: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{path}: {e}"))).unwrap();
        manifest["actions"].as_array().unwrap().iter().find(|a| a["id"] == id).unwrap_or_else(|| panic!("{app} has no {id}")).clone()
    };
    for id in ALL {
        action(id);
    }
    // The four for a person alone only read, but for the one that adds a note, which goes through the person's rules like any other.
    for (id, side, needs, takes) in [
        ("schedule.events.list.v1", "none", json!(null), &["from", "to"][..]),
        ("notes.todos.dated.v1", "none", json!(["from", "to"]), &["from", "to"]),
        ("notes.todos.open.v1", "none", json!(null), &["query"]),
        ("recipes.activity.v1", "none", json!(null), &["day"]),
        ("notes.create.v1", "local", json!(["text"]), &["text"]),
    ] {
        let a = action(id);
        assert_eq!((a["sideEffect"].as_str().unwrap(), &a["input"]["required"]), (side, &needs), "{id}");
        for name in takes {
            assert_eq!(a["input"]["properties"][name]["type"], "string", "{id} {name}");
        }
    }
    assert_eq!(action("recipes.activity.v1")["input"]["properties"]["day"]["enum"], json!(["today", "yesterday"]));
}
