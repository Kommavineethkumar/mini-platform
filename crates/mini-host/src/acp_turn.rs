//! One turn in an explicitly enabled local agent. The agent owns its tools and credentials.
use crate::acp_registration::{rpc, Registration};
use serde_json::{json, Value};
use std::{path::Path, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, Take};
use tokio::process::{ChildStdin, ChildStdout};
use tokio::sync::mpsc;

type Output = Take<BufReader<ChildStdout>>;
type TurnResult = Result<Value, &'static str>;

pub(crate) async fn send(input: &mut ChildStdin, frame: Value) -> Result<(), &'static str> {
    input
        .write_all(format!("{frame}\n").as_bytes())
        .await
        .map_err(|_| "The runtime stopped accepting requests.")
}

async fn read(output: &mut Output) -> TurnResult {
    let mut line = String::new();
    if output
        .read_line(&mut line)
        .await
        .map_err(|_| "Could not read runtime output.")?
        == 0
    {
        return Err("The runtime closed or exceeded the output limit before completing the turn.");
    }
    serde_json::from_str(&line).map_err(|_| "The runtime sent invalid JSON.")
}

pub(crate) async fn delta(
    tx: &mpsc::Sender<Value>,
    kind: &str,
    value: &Value,
) -> Result<(), &'static str> {
    if let Some(text) = value.as_str().filter(|text| !text.is_empty()) {
        tx.send(json!({"type":kind,"text":text}))
            .await
            .map_err(|_| "The turn was cancelled.")?;
    }
    Ok(())
}

async fn reject_request(input: &mut ChildStdin, frame: &Value) -> Result<(), &'static str> {
    let method = frame["method"].as_str();
    let id = &frame["id"];
    if id.is_null() || method.is_none() {
        return Ok(());
    }
    let reply = if method == Some("session/request_permission") {
        json!({"jsonrpc":"2.0","id":id,"result":{"outcome":{"outcome":"cancelled"}}})
    } else if method.is_some_and(|name| name.ends_with("/requestApproval")) {
        json!({"id":id,"result":{"decision":"decline"}})
    } else {
        json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Mini does not provide this host method."}})
    };
    send(input, reply).await
}

pub(crate) async fn run(
    registration: Registration,
    cwd: &Path,
    model: &str,
    prompt: &str,
    tx: &mpsc::Sender<Value>,
) -> TurnResult {
    registration.validate()?;
    let result = tokio::time::timeout(
        Duration::from_secs(180),
        run_inner(registration, cwd, model, prompt, tx),
    )
    .await;
    result.map_err(|_| "The runtime did not complete the turn within three minutes.")?
}

async fn run_inner(
    registration: Registration,
    cwd: &Path,
    model: &str,
    prompt: &str,
    tx: &mpsc::Sender<Value>,
) -> TurnResult {
    let mut command = registration.command();
    command.current_dir(cwd);
    if registration.is_pi() {
        command.args(["--no-tools", "--no-extensions", "--no-session"]);
    }
    if registration.is_claude() {
        crate::claude_runtime::configure(&mut command);
        if model != "default" {
            command.arg("--model").arg(model);
        }
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start the registered runtime. Check its executable and profile.")?;
    let mut input = child.stdin.take().ok_or("Could not open runtime input.")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Could not open runtime output.")?;
    let mut output = BufReader::new(stdout).take(16 * 1024 * 1024);
    if registration.is_claude() {
        return crate::claude_runtime::turn(&mut input, &mut output, prompt, tx).await;
    }
    if registration.is_pi() {
        return pi_turn(&mut input, &mut output, model, prompt, tx).await;
    }
    if registration.is_codex() {
        return codex_turn(&mut input, &mut output, cwd, model, prompt, tx).await;
    }
    acp_turn(&mut input, &mut output, cwd, model, prompt, tx).await
}

async fn acp_turn(
    input: &mut ChildStdin,
    output: &mut Output,
    cwd: &Path,
    model: &str,
    prompt: &str,
    tx: &mpsc::Sender<Value>,
) -> TurnResult {
    let initial = rpc(
        input,
        output,
        1,
        "initialize",
        json!({"protocolVersion":1,"clientCapabilities":{}}),
    )
    .await?;
    if initial["protocolVersion"] != 1 {
        return Err("The agent does not support ACP version 1.");
    }
    let session = rpc(
        input,
        output,
        2,
        "session/new",
        json!({"cwd":cwd,"mcpServers":[]}),
    )
    .await?;
    let session_id = session["sessionId"]
        .as_str()
        .ok_or("The agent did not return a session ID.")?;
    if model != "default" {
        if let Some(option) = session["configOptions"]
            .as_array()
            .and_then(|options| options.iter().find(|option| option["category"] == "model"))
        {
            if option["currentValue"] != model {
                let id = option["id"]
                    .as_str()
                    .ok_or("The ACP model selector has no ID.")?;
                rpc(
                    input,
                    output,
                    3,
                    "session/set_config_option",
                    json!({"sessionId":session_id,"configId":id,"value":model}),
                )
                .await?;
            }
        } else if session["models"]["currentModelId"] != model {
            rpc(
                input,
                output,
                3,
                "session/set_model",
                json!({"sessionId":session_id,"modelId":model}),
            )
            .await?;
        }
    }
    send(
        input,
        json!({"jsonrpc":"2.0","id":4,"method":"session/prompt","params":{
            "sessionId":session_id,"prompt":[{"type":"text","text":prompt}]
        }}),
    )
    .await?;
    loop {
        let frame = read(output).await?;
        if frame["id"] == 4 && frame.get("method").is_none() {
            let stop = frame["result"]["stopReason"]
                .as_str()
                .ok_or("The agent rejected the prompt. Check sign-in and model access.")?;
            if stop == "cancelled" || stop == "refusal" {
                return Err("The agent cancelled or refused the prompt.");
            }
            return Ok(done(stop, usage(&frame["result"]["usage"])));
        }
        if frame["method"] == "session/update" && frame["params"]["sessionId"] == session_id {
            let update = &frame["params"]["update"];
            let content = &update["content"];
            if content["type"] == "text" {
                match update["sessionUpdate"].as_str() {
                    Some("agent_message_chunk") => delta(tx, "text", &content["text"]).await?,
                    Some("agent_thought_chunk") => delta(tx, "thinking", &content["text"]).await?,
                    _ => {}
                }
            }
        } else {
            reject_request(input, &frame).await?;
        }
    }
}

async fn codex_turn(
    input: &mut ChildStdin,
    output: &mut Output,
    cwd: &Path,
    model: &str,
    prompt: &str,
    tx: &mpsc::Sender<Value>,
) -> TurnResult {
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
            "model":model,"cwd":cwd,"sandbox":"read-only","approvalPolicy":"never","ephemeral":true
        }),
    )
    .await?;
    let thread_id = thread["thread"]["id"]
        .as_str()
        .ok_or("Codex did not start a thread.")?;
    send(
        input,
        json!({"id":3,"method":"turn/start","params":{
            "threadId":thread_id,"input":[{"type":"text","text":prompt,"textElements":[]}]
        }}),
    )
    .await?;
    let mut tokens = Value::Null;
    loop {
        let frame = read(output).await?;
        if frame["id"] == 3 && frame.get("error").is_some() {
            return Err("Codex rejected the prompt. Check sign-in and model access.");
        }
        let params = &frame["params"];
        match frame["method"].as_str() {
            Some("item/agentMessage/delta") => delta(tx, "text", &params["delta"]).await?,
            Some("thread/tokenUsage/updated") => tokens = usage(&params["tokenUsage"]["total"]),
            Some("turn/completed") => {
                if params["turn"]["status"] != "completed" {
                    return Err("The Codex turn failed or was interrupted. Check the account and try again.");
                }
                return Ok(done("end_turn", tokens));
            }
            _ => reject_request(input, &frame).await?,
        }
    }
}

async fn pi_request(input: &mut ChildStdin, output: &mut Output, frame: Value) -> TurnResult {
    let command = frame["type"].clone();
    send(input, frame).await?;
    loop {
        let reply = read(output).await?;
        if reply["type"] == "response" && reply["command"] == command {
            if reply["success"] != true {
                return Err("Pi rejected the request. Check sign-in and model access.");
            }
            return Ok(reply["data"].clone());
        }
    }
}

async fn pi_turn(
    input: &mut ChildStdin,
    output: &mut Output,
    model: &str,
    prompt: &str,
    tx: &mpsc::Sender<Value>,
) -> TurnResult {
    let (provider, model) = model
        .split_once('/')
        .ok_or("Pi models need a provider and model ID.")?;
    pi_request(
        input,
        output,
        json!({"type":"set_model","provider":provider,"modelId":model}),
    )
    .await?;
    send(input, json!({"type":"prompt","message":prompt})).await?;
    let mut tokens = Value::Null;
    let mut failed = false;
    loop {
        let frame = read(output).await?;
        match frame["type"].as_str() {
            Some("response") if frame["command"] == "prompt" && frame["success"] != true => {
                return Err("Pi rejected the prompt. Check sign-in and model access.");
            }
            Some("message_update") => {
                let event = &frame["assistantMessageEvent"];
                match event["type"].as_str() {
                    Some("text_delta") => delta(tx, "text", &event["delta"]).await?,
                    Some("thinking_delta") => delta(tx, "thinking", &event["delta"]).await?,
                    _ => {}
                }
            }
            Some("message_end") if frame["message"]["role"] == "assistant" => {
                let message = &frame["message"];
                failed = matches!(message["stopReason"].as_str(), Some("error" | "aborted"));
                tokens = usage(&message["usage"]);
            }
            Some("agent_settled" | "agent_end") => {
                if failed {
                    return Err(
                        "The Pi turn failed or was interrupted. Check the account and try again.",
                    );
                }
                return Ok(done("end_turn", tokens));
            }
            _ => {}
        }
    }
}

pub(crate) fn usage(raw: &Value) -> Value {
    fn number(raw: &Value, keys: &[&str]) -> Option<u64> {
        keys.iter().find_map(|key| raw[key].as_u64())
    }
    let input = number(raw, &["inputTokens", "input_tokens", "input"]);
    let output = number(raw, &["outputTokens", "output_tokens", "output"]);
    let (Some(input), Some(output)) = (input, output) else {
        return Value::Null;
    };
    let cached = number(
        raw,
        &["cachedInputTokens", "cache_read_input_tokens", "cacheRead"],
    );
    let writes = number(raw, &["cache_creation_input_tokens", "cacheWrite"]);
    // Claude and Pi split uncached input, cache reads and cache writes.
    let total = if raw.get("cache_read_input_tokens").is_some()
        || raw.get("cache_creation_input_tokens").is_some()
        || raw.get("input").is_some()
    {
        input
            .saturating_add(cached.unwrap_or(0))
            .saturating_add(writes.unwrap_or(0))
    } else {
        input
    };
    let mut usage = json!({"inputTokens":total,"outputTokens":output});
    for (key, value) in [
        ("cachedInputTokens", cached),
        ("cacheWriteInputTokens", writes),
        (
            "reasoningTokens",
            number(raw, &["reasoningTokens", "reasoningOutputTokens"]),
        ),
    ] {
        if let Some(value) = value {
            usage[key] = json!(value);
        }
    }
    usage
}

pub(crate) fn done(stop: &str, usage: Value) -> Value {
    json!({"type":"done","stopReason": stop,"usage": usage})
}
