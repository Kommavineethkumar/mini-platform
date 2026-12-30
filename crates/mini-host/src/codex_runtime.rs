//! Codex's app server: one thread per started process and one `turn/start` per turn.
//! Codex runs its own commands in a read-only sandbox, or in a project folder in one that can write there. When it wants more than that it asks, the person
//! is asked, and their answer is sent back. Its commands, file changes, tool calls and plan are passed
//! on for the run to show.
use crate::acp_registration::rpc;
use crate::acp_turn::{
    activity, clip, delta, done, reject_request, remember_tool, send, usage, Asker, Frames, Heard, Output,
    Permission, PermissionAsk, ACTIVITY_LABEL_CHARS, ACTIVITY_TEXT_CHARS, PLAN_ENTRIES,
};
use crate::agent_failure::{self, reason};
use serde_json::{json, Map, Value};
use std::path::Path;
use tokio::process::ChildStdin;
use tokio::sync::mpsc;

/// Opens the thread a started process's turns belong to, and returns its id.
pub(crate) async fn open(
    input: &mut ChildStdin,
    output: &mut Output,
    cwd: &Path,
    model: &str,
) -> Result<String, &'static str> {
    rpc(
        input,
        output,
        1,
        "initialize",
        json!({"clientInfo":{"name":"mini","version":env!("CARGO_PKG_VERSION")}}),
    )
    .await?;
    send(input, json!({"method":"initialized"})).await?;
    let thread = rpc(
        input,
        output,
        2,
        "thread/start",
        json!({
            "model":model,"cwd":cwd,"sandbox":"read-only","approvalPolicy":"on-request","ephemeral":true
        }),
    )
    .await?;
    thread["thread"]["id"]
        .as_str()
        .map(str::to_owned)
        .ok_or("Codex did not start a thread.")
}

/// The request that gives Codex `text` as the person's next message on `thread`.
///
/// With `edit`, the turn may write in the thread's folder and still has no network; `approvalPolicy` stays `on-request`, so
/// Codex asks to go beyond that. "Same as `ReadOnly` but additionally grants write access to the current working directory",
/// with the network off (`SandboxPolicy::WorkspaceWrite`, https://github.com/openai/codex/blob/main/codex-rs/protocol/src/protocol.rs);
/// `.git` and `.codex` in it stay read-only (https://github.com/openai/codex/blob/main/codex-rs/core/README.md). The computer's
/// temporary folder can be written too, which is Codex's default: without it many commands would ask to run with no sandbox.
///
/// It is set on each turn and not in `thread/start`: a thread started with a folder it can write makes Codex note that folder as
/// trusted in the person's own Codex settings, for good, and load settings and hooks from it (`thread_processor.rs`, there).
pub(crate) fn prompt(id: u64, thread: &str, text: &str, edit: bool) -> Value {
    let mut params = json!({"threadId":thread,"input":[{"type":"text","text":text,"textElements":[]}]});
    if edit {
        params["sandboxPolicy"] = json!({"type":"workspaceWrite","writableRoots":[],"networkAccess":false});
    }
    json!({"id":id,"method":"turn/start","params":params})
}

/// One of Codex's own steps, as the run shows it. Codex ran it with its own access; Mini did not run it
/// and cannot check the report. `finished` is whether Codex says the step is over.
fn tool_activity(item: &Value, finished: bool) -> Option<Value> {
    let (title, kind) = match item["type"].as_str()? {
        "commandExecution" => (item["command"].as_str()?.to_owned(), "execute"),
        "fileChange" => {
            let paths: Vec<&str> = item["changes"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|change| change["path"].as_str())
                .collect();
            let title = match paths.is_empty() {
                true => "Change files".to_owned(),
                false => format!("Change {}", paths.join(", ")),
            };
            (title, "edit")
        }
        "mcpToolCall" => {
            let server = item["server"].as_str().unwrap_or_default();
            (format!("{server}: {}", item["tool"].as_str()?), "other")
        }
        "webSearch" => {
            let query = item["query"].as_str().unwrap_or_default();
            (format!("Search the web: {query}"), "fetch")
        }
        _ => return None,
    };
    let status = match item["status"].as_str() {
        Some("failed" | "declined") => "failed",
        Some("completed") => "completed",
        // A web search carries no status of its own.
        None if finished => "completed",
        _ => "in_progress",
    };
    let mut chunk = json!({
        "type":"agent_tool",
        "id":clip(item["id"].as_str()?, ACTIVITY_LABEL_CHARS),
        "title":clip(&title, ACTIVITY_LABEL_CHARS),
        "kind":kind,
        "status":status,
    });
    if let Some(output) = item["aggregatedOutput"]
        .as_str()
        .filter(|out| !out.is_empty())
    {
        chunk["text"] = clip(output, ACTIVITY_TEXT_CHARS).into();
    }
    Some(chunk)
}

/// Codex's plan as the run shows it. Each update replaces the one before it.
fn plan_activity(params: &Value) -> Option<Value> {
    let entries: Vec<Value> = params["plan"]
        .as_array()?
        .iter()
        .filter_map(|entry| {
            let text = entry["step"].as_str().filter(|text| !text.is_empty())?;
            let status = match entry["status"].as_str() {
                Some("inProgress") => "in_progress",
                Some("completed") => "completed",
                _ => "pending",
            };
            Some(json!({"text":clip(text, ACTIVITY_LABEL_CHARS),"status":status}))
        })
        .take(PLAN_ENTRIES)
        .collect();
    Some(json!({"type":"agent_plan","entries":entries}))
}

/// What `total` counts beyond `before`. Codex counts tokens for the whole thread, and a kept thread
/// has had turns before this one.
fn since(total: &Value, before: &Value) -> Value {
    let Some(total) = total.as_object() else {
        return Value::Null;
    };
    let spent: Map<String, Value> = total
        .iter()
        .map(|(key, now)| {
            let spent = match (now.as_u64(), before[key.as_str()].as_u64()) {
                (Some(now), Some(before)) => now.saturating_sub(before).into(),
                _ => now.clone(),
            };
            (key.clone(), spent)
        })
        .collect();
    spent.into()
}

/// Puts Codex's request to go beyond its sandbox to the person, and sends their answer back.
async fn answer(
    input: &mut ChildStdin,
    output: &mut Frames,
    frame: &Value,
    asker: &Asker<'_>,
    heard: &Heard,
) -> Result<(), &'static str> {
    let params = &frame["params"];
    let edits = frame["method"] == "item/fileChange/requestApproval";
    // The command itself when the request carries it, otherwise what Codex reported for the step.
    let reported = params["itemId"]
        .as_str()
        .and_then(|id| heard.labels.get(id))
        .map(|(title, _)| title.as_str());
    let title = params["command"]
        .as_str()
        .or(reported)
        .or(params["reason"].as_str())
        .unwrap_or_default();
    // What Codex sent of the call itself: the command, the folder it runs in and why it wants past its sandbox.
    let mut call = serde_json::Map::new();
    for (key, max) in [("command", ACTIVITY_TEXT_CHARS), ("cwd", ACTIVITY_LABEL_CHARS), ("reason", ACTIVITY_LABEL_CHARS), ("grantRoot", ACTIVITY_LABEL_CHARS)] {
        if let Some(text) = params[key].as_str().filter(|text| !text.is_empty()) {
            call.insert(key.to_owned(), clip(text, max).into());
        }
    }
    let ask = PermissionAsk {
        title: clip(title, ACTIVITY_TEXT_CHARS),
        kind: if edits { "edit" } else { "execute" }.to_owned(),
        offered: ["accept", "acceptForSession", "decline"]
            .map(str::to_owned)
            .to_vec(),
        tool: Some(if edits { "fileChange" } else { "commandExecution" }.to_owned()),
        cwd: call.get("cwd").and_then(Value::as_str).map(str::to_owned),
        input: Some(call.into()),
        lasting: Some(if edits { "file changes" } else { "commands" }.to_owned()),
        ..PermissionAsk::default()
    };
    let Some(answer) = asker.ask(ask, &frame["id"], output).await else {
        return Ok(());
    };
    let decision = match answer {
        Permission::Once => "accept",
        Permission::Lasting => "acceptForSession",
        Permission::Refused | Permission::Unanswered => "decline",
    };
    send(
        input,
        json!({"id":frame["id"],"result":{"decision":decision}}),
    )
    .await
}

/// The request that stops `turn` of `thread`. Codex then ends the turn as `interrupted`.
pub(crate) fn interrupt(thread: &str, turn: &str) -> Value {
    json!({"id":"interrupt","method":"turn/interrupt","params":{"threadId":thread,"turnId":turn}})
}

/// Whether `frame` tells of another thread than `thread`. Codex reports the threads of its helpers on the same connection:
/// their words are not the reply, and their end is not the end of the turn.
pub(crate) fn of_another_thread(frame: &Value, thread: &str) -> bool {
    frame["params"]["threadId"].as_str().is_some_and(|id| id != thread)
}

/// The id of the turn that request `prompt` started on `thread`, when `frame` is where Codex gives it: its
/// answer to the request, or its notice that the turn began.
pub(crate) fn started(frame: &Value, prompt: u64, thread: &str) -> Option<String> {
    let turn = if frame["method"] == "turn/started" && !of_another_thread(frame, thread) {
        &frame["params"]["turn"]
    } else if frame["id"] == prompt && frame.get("method").is_none() {
        &frame["result"]["turn"]
    } else {
        return None;
    };
    turn["id"].as_str().map(str::to_owned)
}

/// Why Codex says a turn failed. `error` is the turn's own, which names the kind of failure in
/// `codexErrorInfo`: a word, or an object keyed by that word when the kind carries details.
fn failure(error: &Value) -> &'static str {
    let info = &error["codexErrorInfo"];
    let kind = info
        .as_str()
        .or_else(|| info.as_object()?.keys().next().map(String::as_str));
    let said = || reason(error["message"].as_str().unwrap_or_default());
    match kind {
        Some("unauthorized") => agent_failure::SIGNED_OUT,
        Some("usageLimitExceeded") => agent_failure::LIMITED,
        Some("contextWindowExceeded") => agent_failure::TOO_LONG,
        // Codex gave up retrying, and only its message says whether a limit was why.
        Some(
            "serverOverloaded"
            | "httpConnectionFailed"
            | "responseStreamConnectionFailed"
            | "responseStreamDisconnected"
            | "responseTooManyFailedAttempts",
        ) => said().unwrap_or(agent_failure::UNREACHABLE),
        _ => said().unwrap_or(
            "The Codex turn failed or was interrupted. Check the account and try again.",
        ),
    }
}

/// Handles one frame of the turn that request `prompt` started on `thread`. `Some` is the finished turn.
/// `counted` is what Codex had counted when the turn began.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn frame(
    input: &mut ChildStdin,
    output: &mut Frames,
    frame: &Value,
    prompt: u64,
    thread: &str,
    counted: &mut Value,
    tx: &mpsc::Sender<Value>,
    asker: &Asker<'_>,
    heard: &mut Heard,
) -> Result<Option<Value>, &'static str> {
    if frame["id"] == prompt && frame.get("error").is_some() {
        return Err(reason(frame["error"]["message"].as_str().unwrap_or_default())
            .unwrap_or("Codex rejected the prompt. Check sign-in and model access."));
    }
    let params = &frame["params"];
    // A helper's question still goes to the person; the rest of what it reports is its own.
    if frame["id"].is_null() && of_another_thread(frame, thread) {
        return Ok(None);
    }
    match frame["method"].as_str() {
        Some("item/agentMessage/delta") => heard.say(tx, &params["delta"]).await?,
        Some("item/reasoning/summaryTextDelta" | "item/reasoning/textDelta") => {
            delta(tx, "thinking", &params["delta"]).await?
        }
        Some(method @ ("item/started" | "item/completed")) => {
            let item = &params["item"];
            // A message after a step starts a new paragraph of the reply.
            if method == "item/started" && item["type"] == "agentMessage" && !heard.said.is_empty()
            {
                heard.say(tx, &"\n\n".into()).await?;
            }
            let chunk = tool_activity(item, method == "item/completed");
            if let Some(chunk) = &chunk {
                remember_tool(&mut heard.labels, chunk);
            }
            activity(tx, chunk).await?;
        }
        Some("turn/plan/updated") => activity(tx, plan_activity(params)).await?,
        Some("thread/tokenUsage/updated") => heard.tokens = params["tokenUsage"]["total"].clone(),
        Some("turn/completed") => {
            if params["turn"]["status"] != "completed" {
                return Err(failure(&params["turn"]["error"]));
            }
            if heard.tokens.is_null() {
                return Ok(Some(done("end_turn", Value::Null)));
            }
            let spent = usage(&since(&heard.tokens, counted));
            *counted = std::mem::take(&mut heard.tokens);
            return Ok(Some(done("end_turn", spent)));
        }
        Some("item/commandExecution/requestApproval" | "item/fileChange/requestApproval")
            if !frame["id"].is_null() =>
        {
            answer(input, output, frame, asker, heard).await?
        }
        _ => reject_request(input, frame).await?,
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_failed_turn_gives_the_reason_codex_names() {
        let told = |info: Value, message: &str| {
            failure(&json!({"codexErrorInfo":info,"message":message}))
        };
        assert_eq!(told(json!("unauthorized"), ""), agent_failure::SIGNED_OUT);
        assert_eq!(told(json!("usageLimitExceeded"), ""), agent_failure::LIMITED);
        assert_eq!(told(json!("contextWindowExceeded"), ""), agent_failure::TOO_LONG);
        // A kind that carries details arrives as an object keyed by its name.
        assert_eq!(
            told(json!({"httpConnectionFailed":{"httpStatusCode":502}}), "bad gateway"),
            agent_failure::UNREACHABLE
        );
        // Retries that ran out on a limit are a limit, which the message alone says.
        assert_eq!(
            told(json!({"responseTooManyFailedAttempts":{"httpStatusCode":429}}), "429 Too Many Requests"),
            agent_failure::LIMITED
        );
        assert_eq!(
            failure(&Value::Null),
            "The Codex turn failed or was interrupted. Check the account and try again."
        );
    }

    #[test]
    fn only_a_project_turn_may_write_and_never_with_the_network() {
        assert!(prompt(3, "t", "hi", false)["params"].get("sandboxPolicy").is_none(), "the thread's read-only sandbox stands");
        let params = &prompt(3, "t", "hi", true)["params"];
        assert_eq!(params["sandboxPolicy"], json!({"type":"workspaceWrite","writableRoots":[],"networkAccess":false}));
        assert!(params.get("approvalPolicy").is_none(), "the thread's own rule for asking stands");
    }

    #[test]
    fn a_kept_thread_reports_only_what_this_turn_spent() {
        let first = json!({"inputTokens":100,"cachedInputTokens":40,"outputTokens":10});
        let second = json!({"inputTokens":260,"cachedInputTokens":140,"outputTokens":25});
        assert_eq!(since(&first, &Value::Null), first);
        assert_eq!(
            since(&second, &first),
            json!({"inputTokens":160,"cachedInputTokens":100,"outputTokens":15})
        );
        assert_eq!(since(&Value::Null, &first), Value::Null);
    }

    #[test]
    fn codex_steps_are_reported_as_tool_calls() {
        let started = json!({"type":"commandExecution","id":"e1","command":"/bin/zsh -lc ls","status":"inProgress","aggregatedOutput":null});
        assert_eq!(
            tool_activity(&started, false),
            Some(
                json!({"type":"agent_tool","id":"e1","title":"/bin/zsh -lc ls","kind":"execute","status":"in_progress"})
            )
        );
        let ended = json!({"type":"commandExecution","id":"e1","command":"/bin/zsh -lc ls","status":"failed","aggregatedOutput":"ls: no such file"});
        let chunk = tool_activity(&ended, true).unwrap();
        assert_eq!(chunk["status"], "failed");
        assert_eq!(chunk["text"], "ls: no such file");
        let change = json!({"type":"fileChange","id":"f1","status":"declined","changes":[{"path":"a.txt"},{"path":"b.txt"}]});
        let chunk = tool_activity(&change, true).unwrap();
        assert_eq!(chunk["title"], "Change a.txt, b.txt");
        assert_eq!(
            (chunk["kind"].as_str(), chunk["status"].as_str()),
            (Some("edit"), Some("failed"))
        );
        let search = json!({"type":"webSearch","id":"w1","query":"rust serde"});
        assert_eq!(
            tool_activity(&search, false).unwrap()["status"],
            "in_progress"
        );
        assert_eq!(tool_activity(&search, true).unwrap()["status"], "completed");
        // The reply and the reasoning are not steps.
        assert_eq!(
            tool_activity(&json!({"type":"agentMessage","id":"m1"}), true),
            None
        );
    }

    #[test]
    fn the_plan_is_reported_in_the_words_every_agent_plan_uses() {
        let params = json!({"plan":[
            {"step":"Read the file","status":"completed"},
            {"step":"Change it","status":"inProgress"},
            {"step":"Check it","status":"pending"},
            {"step":"","status":"pending"},
        ]});
        assert_eq!(
            plan_activity(&params),
            Some(json!({"type":"agent_plan","entries":[
                {"text":"Read the file","status":"completed"},
                {"text":"Change it","status":"in_progress"},
                {"text":"Check it","status":"pending"},
            ]}))
        );
        assert_eq!(plan_activity(&json!({})), None);
    }
}
