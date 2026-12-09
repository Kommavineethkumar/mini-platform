//! Pi's RPC mode: one conversation per started process and one `prompt` per turn.
//! Pi has no way to ask before it uses a tool, so Mini starts it without any.
use crate::acp_turn::{delta, done, read, send, usage, Heard, Output};
use serde_json::{json, Value};
use tokio::process::{ChildStdin, Command};
use tokio::sync::mpsc;

/// What every start of Pi shares, whether for a turn or to list its models. Without tools, as Pi
/// cannot ask first; without the person's extensions, which take seconds to load and add providers
/// a turn then cannot reach; without a session file, as Mini keeps the conversation.
pub(crate) fn configure(command: &mut Command) {
    command.args(["--no-tools", "--no-extensions", "--no-session"]);
}

/// Sends Pi a command and waits for its answer to it.
async fn request(
    input: &mut ChildStdin,
    output: &mut Output,
    frame: Value,
) -> Result<Value, &'static str> {
    let command = frame["type"].clone();
    send(input, frame).await?;
    loop {
        let reply = read(output).await?;
        if reply["type"] == "response" && reply["command"] == command {
            if reply["success"] != true {
                return Err(refusal(&reply)
                    .unwrap_or("Pi rejected the request. Check sign-in and model access."));
            }
            return Ok(reply["data"].clone());
        }
    }
}

/// Why Pi refused a command, when its `error` names a failure the person can act on.
fn refusal(response: &Value) -> Option<&'static str> {
    crate::agent_failure::reason(response["error"].as_str().unwrap_or_default())
}

/// Readies a started process for its turns on `model`, which names the provider and the model.
pub(crate) async fn open(
    input: &mut ChildStdin,
    output: &mut Output,
    model: &str,
) -> Result<(), &'static str> {
    let (provider, model) = model
        .split_once('/')
        .ok_or("Pi models need a provider and model ID.")?;
    request(
        input,
        output,
        json!({"type":"set_model","provider":provider,"modelId":model}),
    )
    .await
    .map(|_| ())
}

/// The command that gives Pi `text` as the person's next message.
pub(crate) fn prompt(text: &str) -> Value {
    json!({"type":"prompt","message":text})
}

/// The command that stops the turn Pi is running.
pub(crate) fn abort() -> Value {
    json!({"type":"abort"})
}

/// Whether `frame` says a stopped turn has ended.
pub(crate) fn ended(frame: &Value) -> bool {
    matches!(frame["type"].as_str(), Some("agent_end" | "agent_settled"))
}

/// Handles one frame of the running turn. `Some` is the finished turn.
pub(crate) async fn frame(
    frame: &Value,
    tx: &mpsc::Sender<Value>,
    heard: &mut Heard,
) -> Result<Option<Value>, &'static str> {
    match frame["type"].as_str() {
        Some("response") if frame["command"] == "prompt" && frame["success"] != true => {
            return Err(
                refusal(frame).unwrap_or("Pi rejected the prompt. Check sign-in and model access.")
            );
        }
        Some("message_update") => {
            let event = &frame["assistantMessageEvent"];
            match event["type"].as_str() {
                Some("text_delta") => heard.say(tx, &event["delta"]).await?,
                Some("thinking_delta") => delta(tx, "thinking", &event["delta"]).await?,
                _ => {}
            }
        }
        // Each reply replaces the last one's outcome: Pi tries a failed reply again by itself.
        Some("message_end") if frame["message"]["role"] == "assistant" => {
            let message = &frame["message"];
            heard.failed = matches!(message["stopReason"].as_str(), Some("error" | "aborted"));
            heard.tokens = usage(&message["usage"]);
        }
        // A Pi that says whether it will try again (`willRetry`) also says when it has finished for
        // good (`agent_settled`), so its `agent_end` is not the end. An older Pi says neither and
        // finishes at `agent_end`.
        Some("agent_end") if frame.get("willRetry").is_some() => {}
        Some("agent_end" | "agent_settled") => {
            if heard.failed {
                return Err(
                    "The Pi turn failed or was interrupted. Check the account and try again.",
                );
            }
            return Ok(Some(done("end_turn", std::mem::take(&mut heard.tokens))));
        }
        _ => {}
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn heard_from(frames: &[Value]) -> (Result<Option<Value>, &'static str>, String) {
        let (tx, mut rx) = mpsc::channel(16);
        let mut heard = Heard::default();
        let mut last = Ok(None);
        for one in frames {
            last = frame(one, &tx, &mut heard).await;
            if !matches!(last, Ok(None)) {
                break;
            }
        }
        drop(tx);
        let mut said = String::new();
        while let Some(chunk) = rx.recv().await {
            said.push_str(chunk["text"].as_str().unwrap_or_default());
        }
        (last, said)
    }

    fn reply(stop: &str, tokens: u64) -> Value {
        json!({"type":"message_end","message":{"role":"assistant","stopReason":stop,"usage":{"input":tokens,"output":1}}})
    }

    fn text(delta: &str) -> Value {
        json!({"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":delta}})
    }

    #[tokio::test]
    async fn a_reply_pi_tries_again_is_not_the_end_of_the_turn() {
        // What Pi 0.5 sends when the provider is busy once and then answers.
        let (result, said) = heard_from(&[
            reply("error", 0),
            json!({"type":"agent_end","willRetry":true}),
            json!({"type":"auto_retry_start"}),
            text("one"),
            reply("stop", 1418),
            json!({"type":"agent_end","willRetry":false}),
            json!({"type":"agent_settled"}),
        ])
        .await;
        let done = result.unwrap().expect("the turn finishes");
        assert_eq!(done["usage"]["inputTokens"], 1418);
        assert_eq!(said, "one");
    }

    #[tokio::test]
    async fn a_reply_that_stays_failed_fails_the_turn_once_pi_gives_up() {
        let (result, _) = heard_from(&[
            reply("error", 0),
            json!({"type":"agent_end","willRetry":true}),
            reply("error", 0),
            json!({"type":"agent_end","willRetry":false}),
            json!({"type":"agent_settled"}),
        ])
        .await;
        assert_eq!(
            result,
            Err("The Pi turn failed or was interrupted. Check the account and try again.")
        );
    }

    #[tokio::test]
    async fn an_older_pi_finishes_at_agent_end() {
        let (result, said) =
            heard_from(&[text("hi"), reply("stop", 7), json!({"type":"agent_end"})]).await;
        assert!(result.unwrap().is_some());
        assert_eq!(said, "hi");
    }
}
