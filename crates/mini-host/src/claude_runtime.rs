//! Claude Code's stream JSON transport, including its optional account usage control request.
//! In a turn Claude Code keeps its own tools. It asks over this transport before it uses one, the person
//! is asked, and their answer is sent back. Its tool calls are passed on for the run to show.
use crate::acp_registration::Status;
use crate::acp_turn::{
    activity, clip, done, next_frame, send, usage, Asker, Frames, Heard, Permission, PermissionAsk,
    ACTIVITY_LABEL_CHARS, ACTIVITY_TEXT_CHARS,
};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::io::AsyncBufRead;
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

/// For a turn in a project folder that the person gave the chat: Claude Code may write and edit files in the folder it was
/// started in, and still asks about the rest. It is one allow rule and not `--permission-mode acceptEdits`, because that mode
/// also lets `rm`, `mv`, `cp` and `sed` run there without asking (https://code.claude.com/docs/en/permission-modes.md,
/// "Auto-approve file edits with acceptEdits mode"). What the rule covers, from https://code.claude.com/docs/en/permissions.md:
/// a `/path` pattern in a command-line rule starts at the folder Claude Code was started in ("Where a pattern anchors"); a
/// file reached through a link counts only when both the link and what it leads to match ("Symlinks"). Its own protected files,
/// such as `.git` and `.claude`, still ask. Tried with Claude Code 2.1.358 (docs/AGENT_HARNESSES.md, "In a project folder").
const PROJECT_EDITS: [&str; 2] = ["--allowedTools", "Edit(/**)"];

/// For a turn: Claude Code's own tools, each asked about over this transport before it runs. `edit` leaves out the question
/// for file edits inside the folder it is started in ([`PROJECT_EDITS`]).
pub(crate) fn configure_turn(command: &mut Command, edit: bool) {
    command
        .args(SHARED)
        .args(["--safe-mode", "--permission-prompt-tool", "stdio"]);
    if edit {
        command.args(PROJECT_EDITS);
    }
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
        let frame = next_frame(output, &mut Vec::new())
            .await
            .map_err(|_| "Could not read Claude output.")?
            .ok_or("Claude closed before replying.")?;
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
        .and_then(|response| crate::provider_quota::claude(&response));
    Ok(Status {
        auth_methods_offered: true,
        models,
        usage,
    })
}

/// Shown when the signed-in Claude account is not one of the accounts an organization approves.
pub(crate) const ACCOUNT_NOT_ALLOWED: &str = "Your organisation only allows Claude accounts it has approved, and the one signed in isn't on its list. Sign in to Claude with an approved account, then try again.";

/// Shown when an organization limits Claude accounts and the signed-in one cannot be read.
pub(crate) const ACCOUNT_NOT_READABLE: &str = "Your organisation only allows approved Claude accounts, and Mini couldn't tell which account is signed in. Sign in to Claude with an approved account, then try again.";

/// Whether `error` is one of the two account refusals above (the process is still running then, unlike for a failed start).
pub(crate) fn is_account_refusal(error: &str) -> bool {
    error == ACCOUNT_NOT_ALLOWED || error == ACCOUNT_NOT_READABLE
}

/// Judges the account in Claude's `initialize` answer against every organization's list on this computer (`rules`, none
/// when no organization limits accounts: then the answer is not looked at). The address and the organization id are read
/// here and nowhere else, and neither can reach the returned text.
fn check_account(initialize: &Value, rules: &[Vec<String>]) -> Result<(), &'static str> {
    if rules.is_empty() {
        return Ok(());
    }
    let account = &initialize["account"];
    // Only a Claude login (`firstParty`) has an address that says who is signed in; an API key, Bedrock or Vertex does not.
    let email = account["email"].as_str().filter(|e| !e.trim().is_empty() && account["apiProvider"] == "firstParty");
    let organization = initialize["stored_login_organization_uuid"].as_str();
    if !rules.iter().all(|list| crate::policy::claude_account_listed(list, email, organization)) {
        return Err(if email.is_some() { ACCOUNT_NOT_ALLOWED } else { ACCOUNT_NOT_READABLE });
    }
    Ok(())
}

/// Readies a started process for its turns. When `rules` is not empty the signed-in account has to be on each list in it.
pub(crate) async fn open(
    input: &mut ChildStdin,
    output: &mut (impl AsyncBufRead + Unpin),
    rules: &[Vec<String>],
) -> Result<(), &'static str> {
    let initialize = control(input, output, "initialize").await?;
    check_account(&initialize, rules)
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

/// Claude Code's form for a question to the person. Its answers would have to come with the permission to use it, and an
/// approval card has only Allow and Don't allow: allowed, the form counts as answered with nothing, and nobody saw the question.
const QUESTION_TOOL: &str = "AskUserQuestion";
/// What Claude Code is told instead, so the question reaches the person as words in the chat.
const ASK_IN_WORDS: &str = "This form cannot be shown here. Write the question and its choices in your reply and end your turn. The person answers with their next message.";

/// Answers a request Claude Code makes of Mini. A tool call goes to the person; anything else is
/// refused.
async fn answer(
    input: &mut ChildStdin,
    output: &mut Frames,
    frame: &Value,
    asker: &Asker<'_>,
) -> Result<(), &'static str> {
    let request = &frame["request"];
    let id = &frame["request_id"];
    let response = if request["subtype"] == "can_use_tool" && request["tool_name"] == QUESTION_TOOL {
        json!({"subtype":"success","request_id":id,"response":{"behavior":"deny","message":ASK_IN_WORDS}})
    } else if request["subtype"] == "can_use_tool" {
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
        // Claude Code takes a question back when something else decided it. It then waits for no answer.
        let Some(answer) = asker.ask(ask, id, output).await else {
            return Ok(());
        };
        let decided = match answer {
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
    output: &mut Frames,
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
        Some("control_request") => answer(input, output, frame, asker).await?,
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
    fn only_a_project_turn_edits_without_asking_and_no_turn_skips_the_questions() {
        let args = |edit: bool| -> Vec<String> {
            let mut command = Command::new("claude");
            configure_turn(&mut command, edit);
            command.as_std().get_args().map(|arg| arg.to_str().unwrap().to_owned()).collect()
        };
        let (plain, project) = (args(false), args(true));
        assert_eq!(project.strip_prefix(plain.as_slice()), Some(&["--allowedTools".to_owned(), "Edit(/**)".to_owned()][..]));
        for args in [plain, project] {
            assert!(args.windows(2).any(|pair| pair == ["--permission-prompt-tool", "stdio"]), "{args:?}");
            assert!(!args.iter().any(|arg| arg.contains("dangerously") || arg.contains("bypass") || arg == "--permission-mode"), "{args:?}");
        }
    }

    const ORG: &str = "9d1f3c1e-2b4a-4c6d-8e0f-123456789abc";

    fn answer(email: Value, provider: &str) -> Value {
        json!({
            "models": [],
            "account": {"email": email, "organization": "Acme Inc", "subscriptionType": "team", "apiProvider": provider},
            "stored_login_organization_uuid": ORG,
        })
    }

    fn rules(lists: &[&[&str]]) -> Vec<Vec<String>> {
        lists.iter().map(|l| l.iter().map(|e| e.to_string()).collect()).collect()
    }

    #[test]
    fn no_rule_means_the_account_is_never_looked_at() {
        assert_eq!(check_account(&json!({"models": []}), &[]), Ok(()), "no account in the answer, no rule");
        assert_eq!(check_account(&answer(json!("ana@evil.io"), "firstParty"), &[]), Ok(()));
        assert_eq!(check_account(&answer(json!(null), "bedrock"), &[]), Ok(()));
    }

    #[test]
    fn a_listed_account_passes_and_an_unlisted_one_is_refused_in_plain_words() {
        let acme = rules(&[&["acme.com"]]);
        assert_eq!(check_account(&answer(json!("ana@acme.com"), "firstParty"), &acme), Ok(()));
        assert_eq!(check_account(&answer(json!("ana@evil.io"), "firstParty"), &acme), Err(ACCOUNT_NOT_ALLOWED));
        assert_eq!(check_account(&answer(json!("ana@acme.com"), "firstParty"), &rules(&[&["acme.com"], &["beta.io"]])), Err(ACCOUNT_NOT_ALLOWED), "every list must have it");
        assert_eq!(check_account(&answer(json!("ana@evil.io"), "firstParty"), &rules(&[&[ORG]])), Ok(()), "an organisation id on the list is enough");
        assert_eq!(check_account(&answer(json!("ana@evil.io"), "firstParty"), &rules(&[&[]])), Err(ACCOUNT_NOT_ALLOWED), "a list that names nobody refuses everyone");
    }

    #[test]
    fn an_unreadable_account_is_refused_only_when_a_rule_is_set() {
        let acme = rules(&[&["acme.com"]]);
        for missing in [json!({"models": []}), json!({"account": null}), json!({"account": {}}), json!({"account": {"email": ""}}), json!({"account": {"email": "  ", "apiProvider": "firstParty"}}), json!({"account": {"email": 7}})] {
            assert_eq!(check_account(&missing, &acme), Err(ACCOUNT_NOT_READABLE), "{missing}");
            assert_eq!(check_account(&missing, &[]), Ok(()), "{missing}");
        }
    }

    #[test]
    fn an_api_provider_login_without_an_email_is_refused_under_a_rule() {
        let acme = rules(&[&["acme.com"]]);
        for provider in ["bedrock", "vertex", "apiKey", ""] {
            assert_eq!(check_account(&answer(json!(null), provider), &acme), Err(ACCOUNT_NOT_READABLE), "{provider}");
            // An address that comes with anything but a Claude login is not taken as proof of who is signed in.
            assert_eq!(check_account(&answer(json!("ana@acme.com"), provider), &acme), Err(ACCOUNT_NOT_READABLE), "{provider}");
        }
        assert_eq!(check_account(&answer(json!(null), "bedrock"), &rules(&[&[ORG]])), Ok(()), "unless its organisation is on the list");
    }

    #[test]
    fn the_refusal_sentences_name_no_account() {
        for sentence in [ACCOUNT_NOT_ALLOWED, ACCOUNT_NOT_READABLE] {
            assert!(!sentence.contains('@') && !sentence.contains(ORG) && !sentence.contains("Acme"), "{sentence}");
            assert!(is_account_refusal(sentence));
        }
        assert!(!is_account_refusal("Claude rejected the request. Check sign-in and CLI compatibility."));
        for refusal in [check_account(&answer(json!("bo@evil.io"), "firstParty"), &rules(&[&["acme.com"]])), check_account(&json!({}), &rules(&[&["acme.com"]]))] {
            let text = refusal.unwrap_err();
            assert!(!text.contains("bo@evil.io") && !text.contains(ORG));
        }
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
