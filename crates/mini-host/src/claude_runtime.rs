//! Claude Code's stream JSON transport, including its optional account usage control request.
//! In a turn Claude Code keeps its own tools. It asks over this transport before it uses one, the person
//! is asked, and their answer is sent back. Its tool calls are passed on for the run to show.
use crate::acp_registration::{parse_timestamp, Status, Window};
use crate::acp_turn::{
    activity, clip, done, send, usage, Asker, Heard, Permission, PermissionAsk,
    ACTIVITY_LABEL_CHARS, ACTIVITY_TEXT_CHARS,
};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::io::{AsyncBufRead, AsyncBufReadExt};
use tokio::process::{ChildStdin, Command};
use tokio::sync::mpsc;

/// What every start shares: stream JSON both ways, and nothing of the person's own setup loaded.
const SHARED: [&str; 11] = [
    "--print",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--include-partial-messages",
    "--strict-mcp-config",
    "--setting-sources",
    "",
];

/// For reading the account: no tools at all.
pub(crate) fn configure(command: &mut Command) {
    command.args(SHARED).args(["--safe-mode", "--tools", ""]);
}

/// For a turn: Claude Code's own tools, each asked about over this transport before it runs.
pub(crate) fn configure_turn(command: &mut Command) {
    command
        .args(SHARED)
        .args(["--safe-mode", "--permission-prompt-tool", "stdio"]);
}

async fn read(output: &mut (impl AsyncBufRead + Unpin)) -> Result<Value, &'static str> {
    let mut line = String::new();
    if output
        .read_line(&mut line)
        .await
        .map_err(|_| "Could not read Claude output.")?
        == 0
    {
        return Err("Claude closed before replying.");
    }
    serde_json::from_str(&line).map_err(|_| "Claude sent invalid JSON.")
}

async fn control(
    input: &mut ChildStdin,
    output: &mut (impl AsyncBufRead + Unpin),
    subtype: &str,
) -> Result<Value, &'static str> {
    crate::acp_turn::send(
        input,
        json!({
            "type":"control_request", "request_id":subtype,
            "request":{"subtype":subtype,"skip_behaviors":true}
        }),
    )
    .await?;
    loop {
        let frame = read(output).await?;
        if frame["type"] != "control_response" || frame["response"]["request_id"] != subtype {
            continue;
        }
        let response = &frame["response"];
        if response["subtype"] != "success" {
            return Err("Claude rejected the request. Check sign-in and CLI compatibility.");
        }
        return Ok(response["response"].clone());
    }
}

pub(crate) async fn inspect(
    input: &mut ChildStdin,
    output: &mut (impl AsyncBufRead + Unpin),
) -> Result<Status, &'static str> {
    let initial = control(input, output, "initialize").await?;
    let models = initial["models"]
        .as_array()
        .ok_or("Claude did not report its model catalog.")?
        .iter()
        .filter_map(|model| model["value"].as_str())
        .map(str::to_owned)
        .collect();
    let usage = tokio::time::timeout(Duration::from_secs(3), control(input, output, "get_usage"))
        .await
        .ok()
        .and_then(Result::ok)
        .and_then(|response| {
            let limits = response["rate_limits"].as_object()?;
            Some(
                [
                    ("five_hour", "Session", 300),
                    ("seven_day", "Weekly", 10_080),
                    ("seven_day_opus", "Weekly Opus", 10_080),
                    ("seven_day_sonnet", "Weekly Sonnet", 10_080),
                ]
                .into_iter()
                .filter_map(|(key, label, duration)| {
                    let window = limits.get(key)?;
                    Some(Window {
                        label: Some(label.into()),
                        used_percent: window["utilization"].as_f64()?.clamp(0., 100.),
                        resets_at: parse_timestamp(&window["resets_at"]),
                        duration_minutes: Some(duration),
                    })
                })
                .collect(),
            )
        });
    Ok(Status {
        auth_methods_offered: true,
        models,
        usage,
    })
}

/// Readies a started process for its turns.
pub(crate) async fn open(
    input: &mut ChildStdin,
    output: &mut (impl AsyncBufRead + Unpin),
) -> Result<(), &'static str> {
    control(input, output, "initialize").await.map(|_| ())
}

/// The frame that gives Claude Code `text` as the person's next message.
pub(crate) fn prompt(text: &str) -> Value {
    json!({"type":"user","message":{"role":"user","content":[{"type":"text","text":text}]}})
}

/// The kind of one of Claude Code's tools, in the words the run uses for every agent's tools.
fn kind(tool: &str) -> &'static str {
    match tool {
        "Bash" | "BashOutput" | "KillShell" => "execute",
        "Write" | "Edit" | "MultiEdit" | "NotebookEdit" => "edit",
        "Read" => "read",
        "Glob" | "Grep" => "search",
        "WebFetch" | "WebSearch" => "fetch",
        _ => "other",
    }
}

/// What a call does, from the call itself: the command or the path it names. The model's own
/// description of the call is used only when the call names nothing else.
fn label(tool: &str, input: &Value, max: usize) -> String {
    const NAMED_BY: [&str; 8] = [
        "command",
        "file_path",
        "notebook_path",
        "path",
        "url",
        "pattern",
        "query",
        "description",
    ];
    let what = NAMED_BY.iter().find_map(|key| input[*key].as_str());
    match what.filter(|what| !what.is_empty()) {
        Some(what) => clip(&format!("{tool}: {what}"), max),
        None => clip(tool, max),
    }
}

/// A tool call or its result, as the run shows it. Claude Code ran the tool with its own access; Mini
/// did not run it and cannot check the report.
fn tool_activity(block: &Value) -> Option<Value> {
    match block["type"].as_str()? {
        "tool_use" => {
            let tool = block["name"].as_str()?;
            Some(json!({
                "type":"agent_tool",
                "id":clip(block["id"].as_str()?, ACTIVITY_LABEL_CHARS),
                "title":label(tool, &block["input"], ACTIVITY_LABEL_CHARS),
                "kind":kind(tool),
                "status":"in_progress",
            }))
        }
        "tool_result" => {
            let failed = block["is_error"] == true;
            let mut chunk = json!({
                "type":"agent_tool",
                "id":clip(block["tool_use_id"].as_str()?, ACTIVITY_LABEL_CHARS),
                "status":if failed { "failed" } else { "completed" },
            });
            let content = &block["content"];
            let text = match content.as_str() {
                Some(text) => text.to_owned(),
                None => content
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|part| part["text"].as_str())
                    .collect::<Vec<_>>()
                    .join("\n"),
            };
            if !text.is_empty() {
                chunk["text"] = clip(&text, ACTIVITY_TEXT_CHARS).into();
            }
            Some(chunk)
        }
        _ => None,
    }
}

/// The rules Claude Code offered for allowing later calls like this one, kept for this process only.
fn lasting_rules(suggested: &Value) -> Vec<Value> {
    suggested
        .as_array()
        .into_iter()
        .flatten()
        .filter(|rule| rule["type"] == "addRules" && rule["behavior"] == "allow")
        .map(|rule| {
            let mut rule = rule.clone();
            rule["destination"] = "session".into();
            rule
        })
        .collect()
}

/// The request that stops the turn Claude Code is running. It then ends the turn with a `result`.
pub(crate) fn interrupt() -> Value {
    json!({"type":"control_request","request_id":"interrupt","request":{"subtype":"interrupt"}})
}

/// The reply that turns down a request Claude Code makes while its turn is being stopped. A frame
/// that asks nothing gets none.
pub(crate) fn refusal(frame: &Value) -> Option<Value> {
    if frame["type"] != "control_request" {
        return None;
    }
    let id = &frame["request_id"];
    let response = if frame["request"]["subtype"] == "can_use_tool" {
        let denied = json!({"behavior":"deny","message":"The person stopped the turn."});
        json!({"subtype":"success","request_id":id,"response":denied})
    } else {
        json!({"subtype":"error","request_id":id,"error":"Mini did not grant this operation."})
    };
    Some(json!({"type":"control_response","response":response}))
}

/// What `rules` would allow, in Claude Code's own terms: "Bash(npm test:*)", or the tool alone when a rule names no
/// content. `None` when there is no rule, so nothing lasting is offered.
fn covered_by(rules: &[Value]) -> Option<String> {
    let names: Vec<String> = rules
        .iter()
        .flat_map(|rule| rule["rules"].as_array().into_iter().flatten())
        .filter_map(|rule| {
            let tool = rule["toolName"].as_str().filter(|t| !t.is_empty())?;
            Some(match rule["ruleContent"].as_str().filter(|c| !c.is_empty()) {
                Some(content) => format!("{tool}({content})"),
                None => tool.to_owned(),
            })
        })
        .collect();
    (!names.is_empty()).then(|| clip(&names.join(", "), ACTIVITY_LABEL_CHARS))
}

/// Answers a request Claude Code makes of Mini. A tool call goes to the person; anything else is
/// refused.
async fn answer(
    input: &mut ChildStdin,
    frame: &Value,
    asker: &Asker<'_>,
) -> Result<(), &'static str> {
    let request = &frame["request"];
    let id = &frame["request_id"];
    let response = if request["subtype"] == "can_use_tool" {
        let tool = request["tool_name"].as_str().unwrap_or_default();
        let rules = lasting_rules(&request["permission_suggestions"]);
        let mut offered = vec!["Allow once".to_owned()];
        if !rules.is_empty() {
            offered.push("Allow for this conversation".to_owned());
        }
        offered.push("Deny".to_owned());
        // The person decides on the whole command, so the title is cut much later than a label is.
        // The tool and its input go with the question, so Mini states the card's cells from the call itself.
        let lasting = (!rules.is_empty()).then(|| covered_by(&rules).unwrap_or_else(|| tool.to_owned()));
        let ask = PermissionAsk {
            title: label(tool, &request["input"], ACTIVITY_TEXT_CHARS),
            kind: kind(tool).to_owned(),
            offered,
            tool: (!tool.is_empty()).then(|| tool.to_owned()),
            input: request["input"].is_object().then(|| request["input"].clone()),
            lasting,
            ..PermissionAsk::default()
        };
        let allow = |rules: Vec<Value>| json!({"behavior":"allow","updatedInput":request["input"],"updatedPermissions":rules});
        let decided = match asker.ask(ask).await {
            Permission::Once => allow(Vec::new()),
            Permission::Lasting => allow(rules),
            Permission::Refused => {
                json!({"behavior":"deny","message":"The person refused this call."})
            }
            Permission::Unanswered => {
                json!({"behavior":"deny","message":"Nobody answered the request, so the call was not made."})
            }
        };
        json!({"subtype":"success","request_id":id,"response":decided})
    } else {
        json!({"subtype":"error","request_id":id,"error":"Mini did not grant this operation."})
    };
    send(
        input,
        json!({"type":"control_response","response":response}),
    )
    .await
}

/// Handles one frame of the running turn. `Some` is the finished turn.
pub(crate) async fn frame(
    input: &mut ChildStdin,
    frame: &Value,
    tx: &mpsc::Sender<Value>,
    asker: &Asker<'_>,
    heard: &mut Heard,
) -> Result<Option<Value>, &'static str> {
    // A sub-agent's frames name the call that started it. What it writes is not the reply.
    let own = frame["parent_tool_use_id"].is_null();
    match frame["type"].as_str() {
        Some("stream_event") if own => {
            let event = &frame["event"];
            match (event["type"].as_str(), event["delta"]["type"].as_str()) {
                // Text after a tool call starts a new paragraph of the reply.
                (Some("content_block_start"), _)
                    if event["content_block"]["type"] == "text" && !heard.said.is_empty() =>
                {
                    heard.say(tx, &"\n\n".into()).await?
                }
                (Some("content_block_delta"), Some("text_delta")) => {
                    heard.say(tx, &event["delta"]["text"]).await?
                }
                (Some("content_block_delta"), Some("thinking_delta")) => {
                    crate::acp_turn::delta(tx, "thinking", &event["delta"]["thinking"]).await?
                }
                _ => {}
            }
        }
        Some("assistant" | "user") => {
            for block in frame["message"]["content"].as_array().into_iter().flatten() {
                activity(tx, tool_activity(block)).await?;
            }
        }
        Some("control_request") => answer(input, frame, asker).await?,
        Some("result") => {
            if frame["is_error"] == true || frame["subtype"] != "success" {
                // A failed turn's `result` is Claude Code's own words for why.
                return Err(crate::agent_failure::reason(
                    frame["result"].as_str().unwrap_or_default(),
                )
                .unwrap_or("Claude could not complete the turn. Check sign-in and model access."));
            }
            if heard.said.is_empty() {
                heard.say(tx, &frame["result"]).await?;
            }
            return Ok(Some(done("end_turn", usage(&frame["usage"]))));
        }
        _ => {}
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_call_is_named_by_what_it_runs_not_by_how_the_model_describes_it() {
        let input = json!({"command":"rm -rf build","description":"Tidy up"});
        assert_eq!(label("Bash", &input, 200), "Bash: rm -rf build");
        assert_eq!(
            label("Write", &json!({"file_path":"/tmp/a.txt"}), 200),
            "Write: /tmp/a.txt"
        );
        assert_eq!(
            label("Task", &json!({"description":"Look it up"}), 200),
            "Task: Look it up"
        );
        assert_eq!(label("TodoWrite", &json!({"todos":[]}), 200), "TodoWrite");
        assert_eq!(
            label("Bash", &json!({"command":"echo hello"}), 9),
            "Bash: ech"
        );
    }

    #[test]
    fn a_tool_call_and_its_result_are_reported_under_the_same_id() {
        let call = json!({"type":"tool_use","id":"t1","name":"Bash","input":{"command":"ls"}});
        assert_eq!(
            tool_activity(&call),
            Some(
                json!({"type":"agent_tool","id":"t1","title":"Bash: ls","kind":"execute","status":"in_progress"})
            )
        );
        let result = json!({"type":"tool_result","tool_use_id":"t1","content":[{"type":"text","text":"a.txt"}]});
        assert_eq!(
            tool_activity(&result),
            Some(json!({"type":"agent_tool","id":"t1","status":"completed","text":"a.txt"}))
        );
        let failed = json!({"type":"tool_result","tool_use_id":"t1","content":"No such file","is_error":true});
        assert_eq!(tool_activity(&failed).unwrap()["status"], "failed");
        assert_eq!(tool_activity(&json!({"type":"text","text":"hi"})), None);
    }

    #[test]
    fn a_lasting_answer_is_kept_by_this_process_only() {
        let suggested = json!([
            {"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"ls"}],"behavior":"allow","destination":"localSettings"},
            {"type":"addDirectories","directories":["/tmp"],"destination":"session"},
        ]);
        assert_eq!(
            lasting_rules(&suggested),
            vec![
                json!({"type":"addRules","rules":[{"toolName":"Bash","ruleContent":"ls"}],"behavior":"allow","destination":"session"})
            ]
        );
        assert!(lasting_rules(&Value::Null).is_empty());
        assert_eq!(covered_by(&lasting_rules(&suggested)).as_deref(), Some("Bash(ls)"));
        assert_eq!(covered_by(&[json!({"rules":[{"toolName":"WebFetch"}]})]).as_deref(), Some("WebFetch"));
        assert_eq!(covered_by(&[]), None);
    }
}
