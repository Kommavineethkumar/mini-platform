//! Claude Code's stream JSON transport, including its optional account usage control request.
use crate::acp_registration::{parse_timestamp, Status, Window};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::io::{AsyncBufRead, AsyncBufReadExt};
use tokio::process::{ChildStdin, Command};
use tokio::sync::mpsc;

pub(crate) fn configure(command: &mut Command) {
    command.args([
        "--print",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--no-session-persistence",
        "--include-partial-messages",
        "--tools",
        "",
        "--strict-mcp-config",
        "--setting-sources",
        "",
        "--safe-mode",
    ]);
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

pub(crate) async fn turn(
    input: &mut ChildStdin,
    output: &mut (impl AsyncBufRead + Unpin),
    prompt: &str,
    tx: &mpsc::Sender<Value>,
) -> Result<Value, &'static str> {
    control(input, output, "initialize").await?;
    crate::acp_turn::send(
        input,
        json!({
            "type":"user","message":{"role":"user","content":[{"type":"text","text":prompt}]}
        }),
    )
    .await?;
    let mut saw_text = false;
    loop {
        let frame = read(output).await?;
        match frame["type"].as_str() {
            Some("stream_event") if frame["event"]["type"] == "content_block_delta" => {
                let delta = &frame["event"]["delta"];
                match delta["type"].as_str() {
                    Some("text_delta") => {
                        saw_text = true;
                        crate::acp_turn::delta(tx, "text", &delta["text"]).await?;
                    }
                    Some("thinking_delta") => {
                        crate::acp_turn::delta(tx, "thinking", &delta["thinking"]).await?
                    }
                    _ => {}
                }
            }
            Some("control_request") => {
                crate::acp_turn::send(input, json!({
                    "type":"control_response","response":{"subtype":"error","request_id":frame["request_id"],"error":"Mini did not grant this operation."}
                })).await?;
            }
            Some("result") => {
                if frame["is_error"] == true || frame["subtype"] != "success" {
                    return Err(
                        "Claude could not complete the turn. Check sign-in and model access.",
                    );
                }
                if !saw_text {
                    crate::acp_turn::delta(tx, "text", &frame["result"]).await?;
                }
                return Ok(crate::acp_turn::done(
                    "end_turn",
                    crate::acp_turn::usage(&frame["usage"]),
                ));
            }
            _ => {}
        }
    }
}
