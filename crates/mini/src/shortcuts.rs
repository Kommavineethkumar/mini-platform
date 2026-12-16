use crate::agentcmd::{self, AskOpts, Outcome};
use crate::{error_text, print_json, Client};
use anyhow::{bail, Context, Result};
use lexopt::prelude::*;
use serde_json::{json, Value};
use std::io::{self, BufRead, IsTerminal, Write};
use std::path::PathBuf;

/// Runs one shortcut. A call the person still has to decide comes back as `Outcome::Pending`; this never exits, so
/// the REPL keeps its session.
fn execute(
    client: &Client,
    name: &str,
    args: &[String],
    tab: Option<&str>,
    limit: Option<usize>,
) -> Result<Outcome> {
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
            input = agentcmd::ask_input(&AskOpts {
                prompt: args.join(" "),
                ..Default::default()
            })?;
            "agent.ask.v1"
        }
        "chats" => {
            if let Some(limit) = limit {
                input["limit"] = json!(limit);
            }
            "agent.conversations.list.v1"
        }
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
            return agentcmd::invoke(client, &args[0], input, true);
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
            return Ok(Outcome::Done(result));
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
    agentcmd::invoke(client, action, input, true)
}

/// Rows asked for in one page of `mini activity --changes`, and the most rows it reads before it stops looking.
const CHANGES_PAGE: usize = 200;
const CHANGES_SCAN: usize = 1000;

/// An activity row that changed something: an action that ran to the end (`result: "ok"`) and whose definition says it
/// writes (`detail.sideEffect` local, external or destructive; the host records it on every action run). Rows without that
/// field (capability calls, installs, decisions) are not counted, because the log does not say whether they changed anything.
pub(crate) fn changed_something(row: &Value) -> bool {
    row["result"] == "ok"
        && matches!(
            row["detail"]["sideEffect"].as_str(),
            Some("local" | "external" | "destructive")
        )
}

/// Percent-encodes a query value (RFC 3986 unreserved characters pass through).
fn query_value(v: &str) -> String {
    v.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// `mini activity --changes`: pages back through the log (newest first) until `limit` rows that changed something are
/// found, the log ends, or [`CHANGES_SCAN`] rows were read. Returns the rows and whether the scan stopped at that cap.
fn activity_changes(client: &Client, limit: usize) -> Result<(Vec<Value>, bool)> {
    let (mut found, mut scanned, mut cursor) = (Vec::new(), 0usize, None::<(i64, String)>);
    loop {
        let mut path = format!("/api/v1/activity?limit={CHANGES_PAGE}");
        if let Some((at, id)) = &cursor {
            path.push_str(&format!("&before={at}&beforeId={}", query_value(id)));
        }
        let (status, result) = client.send("GET", &path, None)?;
        if !(200..300).contains(&status) {
            bail!("{}", error_text(&result));
        }
        let rows = result.as_array().cloned().unwrap_or_default();
        scanned += rows.len();
        let last = rows
            .last()
            .and_then(|r| Some((r["at"].as_i64()?, r["id"].as_str()?.to_string())));
        for row in rows.iter().filter(|r| changed_something(r)) {
            found.push(row.clone());
            if found.len() == limit {
                return Ok((found, false));
            }
        }
        if rows.len() < CHANGES_PAGE || last.is_none() {
            return Ok((found, false));
        }
        if scanned >= CHANGES_SCAN {
            return Ok((found, true));
        }
        cursor = last;
    }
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

/// One-shot `mini open|tabs|snapshot|click|text|chats|activity [--changes]`. A held call exits 2 (`agentcmd::finish`).
/// (`mini skills` is `guides::run`; the REPL still lists skills through `execute`.)
pub fn run(name: &str, mut p: lexopt::Parser) -> Result<()> {
    let (mut profile, mut as_agent, mut tab, mut limit) = (None, None, None, None);
    let (mut json_output, mut changes) = (false, false);
    let mut args = Vec::new();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            // `activity` is the person's route: the host answers 403 to an external agent.
            Long("as-agent") if name != "activity" => {
                as_agent = Some(agentcmd::agent_name(&mut p)?)
            }
            Long("json") if matches!(name, "tabs" | "snapshot" | "chats" | "activity") => {
                json_output = true
            }
            Long("tab") if matches!(name, "snapshot" | "click" | "text") => {
                tab = Some(p.value()?.string()?)
            }
            Long("changes") if name == "activity" => changes = true,
            Long("limit") if name == "activity" => {
                limit = Some(p.value()?.parse().context("--limit requires a number")?)
            }
            Long("limit") if name == "chats" => limit = Some(agentcmd::list_limit(&mut p)?),
            Value(v) => args.push(v.string()?),
            other => return Err(other.unexpected().into()),
        }
    }
    if changes {
        if !args.is_empty() {
            bail!("activity takes no arguments");
        }
        let limit = limit.unwrap_or(50);
        if !(1..=CHANGES_SCAN).contains(&limit) {
            bail!("--limit must be between 1 and {CHANGES_SCAN} with --changes");
        }
        let (rows, capped) = activity_changes(&Client::from_profile(profile)?, limit)?;
        if capped {
            eprintln!("(looked at the most recent {CHANGES_SCAN} entries only)");
        }
        print_json(&Value::Array(rows));
        return Ok(());
    }
    let mut client = Client::from_profile(profile)?;
    client.as_agent = as_agent;
    let outcome = execute(&client, name, &args, tab.as_deref(), limit)?;
    display(&agentcmd::finish(outcome, json_output), json_output);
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
    let mut held = false;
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
        match execute(&client, name, &args, tab, None) {
            Ok(Outcome::Done(v)) => display(&v, false),
            // Never `agentcmd::finish` here: exiting would end the person's session on the first held call.
            Ok(Outcome::Pending(request)) => {
                eprintln!("{}", agentcmd::pending_line(&request));
                if !interactive {
                    held = true;
                    break;
                }
            }
            Err(e) if interactive => eprintln!("mini: {e:#}"),
            Err(e) => return Err(e),
        }
    }
    if held {
        // A script stops at the first held call, as it stops at the first error.
        io::stdout().flush()?;
        std::process::exit(2);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changes_are_finished_writes() {
        let row = |result: &str, side: Option<&str>| json!({"result": result, "detail": side.map_or(json!({}), |s| json!({"sideEffect": s}))});
        assert!(changed_something(&row("ok", Some("local"))));
        assert!(changed_something(&row("ok", Some("external"))));
        assert!(changed_something(&row("ok", Some("destructive"))));
        assert!(!changed_something(&row("ok", Some("none"))));
        assert!(!changed_something(&row("denied", Some("local"))));
        assert!(!changed_something(&row("error", Some("destructive"))));
        assert!(!changed_something(&row("ok", None)));
    }

    #[test]
    fn query_values_are_encoded() {
        assert_eq!(query_value("act_01-x.y~"), "act_01-x.y~");
        assert_eq!(query_value("a b&c=d"), "a%20b%26c%3Dd");
    }
}
