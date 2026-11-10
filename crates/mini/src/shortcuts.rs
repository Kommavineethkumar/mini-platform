use crate::{error_text, print_json, Client};
use anyhow::{bail, Context, Result};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::io::{self, BufRead, IsTerminal, Write};
use std::path::PathBuf;

fn invoke(client: &Client, action: &str, input: Value, wait: bool) -> Result<Value> {
    let (status, result) = client.send(
        "POST",
        "/api/v1/actions/invoke",
        Some(&json!({
            "action": action, "input": input, "waitMs": if wait { 600_000 } else { 0 }
        })),
    )?;
    match (status, result["status"].as_str()) {
        (200, Some("ok")) => Ok(result["output"].clone()),
        (_, Some("pending")) => Ok(result),
        _ => bail!("{}", error_text(&result)),
    }
}

fn execute(
    client: &Client,
    name: &str,
    args: &[String],
    tab: Option<&str>,
    limit: Option<usize>,
    wait: bool,
) -> Result<Value> {
    let mut input = json!({});
    if let Some(tab) = tab {
        input["tabId"] = json!(tab);
    }
    let one = || -> Result<&str> {
        if args.len() != 1 {
            bail!("{name} requires one argument");
        }
        Ok(&args[0])
    };
    let action = match name {
        "open" => {
            input["url"] = json!(one()?);
            "browser.navigate.v1"
        }
        "tabs" => "browser.tabs.list.v1",
        "snapshot" => "browser.snapshot.v1",
        "click" => {
            input["ref"] = json!(one()?);
            "browser.click.v1"
        }
        "text" => "browser.read.v1",
        "fill" => {
            if args.len() != 2 {
                bail!("fill requires a ref and value");
            }
            input["ref"] = json!(args[0]);
            input["text"] = json!(args[1]);
            "browser.fill.v1"
        }
        "press" => {
            input["key"] = json!(one()?);
            "browser.press.v1"
        }
        "ask" => {
            if args.is_empty() {
                bail!("ask requires a prompt");
            }
            input["prompt"] = json!(args.join(" "));
            "agent.ask.v1"
        }
        "chats" => "agent.conversations.list.v1",
        "runs" => "agent.runs.list.v1",
        "call" => {
            if args.is_empty() || args.len() > 2 {
                bail!("call requires an action and optional JSON input");
            }
            input = if args.len() == 2 {
                serde_json::from_str(&args[1]).context("invalid JSON input")?
            } else {
                json!({})
            };
            return invoke(client, &args[0], input, wait);
        }
        "activity" | "requests" | "skills" => {
            let path = match name {
                "activity" => format!("/api/v1/activity?limit={}", limit.unwrap_or(50)),
                "requests" => "/api/v1/requests?status=pending".into(),
                _ => "/api/v1/skills?context=current".into(),
            };
            let (status, result) = client.send("GET", &path, None)?;
            if !(200..300).contains(&status) {
                bail!("{}", error_text(&result));
            }
            return Ok(result);
        }
        _ => bail!("unknown command: {name}"),
    };
    if matches!(
        name,
        "tabs" | "snapshot" | "text" | "chats" | "runs" | "activity" | "requests" | "skills"
    ) && !args.is_empty()
    {
        bail!("{name} takes no arguments");
    }
    invoke(client, action, input, wait)
}

fn display(value: &Value, json_output: bool) {
    if !json_output {
        if let Some(s) = value
            .as_str()
            .or_else(|| value.get("text").and_then(Value::as_str))
        {
            println!("{s}");
            return;
        }
    }
    print_json(value);
}

pub fn run(name: &str, mut p: lexopt::Parser) -> Result<()> {
    let (mut profile, mut tab, mut limit) = (None, None, None);
    let (mut json_output, mut wait) = (false, true);
    let mut args = Vec::new();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            Long("json")
                if matches!(
                    name,
                    "tabs"
                        | "snapshot"
                        | "ask"
                        | "chats"
                        | "runs"
                        | "activity"
                        | "requests"
                        | "skills"
                ) =>
            {
                json_output = true
            }
            Long("tab") if matches!(name, "snapshot" | "click" | "text") => {
                tab = Some(p.value()?.string()?)
            }
            Long("limit") if name == "activity" => {
                limit = Some(p.value()?.parse().context("--limit requires a number")?)
            }
            Long("no-wait") if name == "ask" => wait = false,
            Value(v) => args.push(v.string()?),
            other => return Err(other.unexpected().into()),
        }
    }
    let client = Client::from_profile(profile)?;
    display(
        &execute(&client, name, &args, tab.as_deref(), limit, wait)?,
        json_output,
    );
    Ok(())
}

pub fn repl(mut p: lexopt::Parser) -> Result<()> {
    let mut profile = None;
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            other => return Err(other.unexpected().into()),
        }
    }
    let client = Client::from_profile(profile)?;
    let stdin = io::stdin();
    let interactive = stdin.is_terminal();
    let mut lines = stdin.lock().lines();
    loop {
        if interactive {
            print!("mini> ");
            io::stdout().flush()?;
        }
        let Some(line) = lines.next() else { break };
        let line = line?;
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let (name, rest) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
        let rest = rest.trim();
        if matches!(name, "exit" | "quit") {
            break;
        }
        if name == "help" {
            println!("open URL | tabs | snapshot [TAB] | click REF | fill REF VALUE | press KEY | text [TAB] | ask PROMPT | call ACTION [JSON] | exit");
            continue;
        }
        let (args, tab) = match name {
            "snapshot" | "text" => (vec![], if rest.is_empty() { None } else { Some(rest) }),
            "fill" | "call" => {
                let (a, b) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
                let mut v = vec![a.to_string()];
                if !b.trim().is_empty() {
                    v.push(b.trim().to_string());
                }
                (v, None)
            }
            _ => (
                if rest.is_empty() {
                    vec![]
                } else {
                    vec![rest.to_string()]
                },
                None,
            ),
        };
        match execute(&client, name, &args, tab, None, true) {
            Ok(v) => display(&v, false),
            Err(e) if interactive => eprintln!("mini: {e:#}"),
            Err(e) => return Err(e),
        }
    }
    Ok(())
}
