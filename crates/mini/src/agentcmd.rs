//! Agent commands: `mini ask`, `mini runs`, `mini usage` and `mini requests`.
//!
//! The CLI token is the person. `--as-agent NAME` sends the `x-mini-as-agent` header, which makes the host treat
//! the caller as an external agent, so the person's agent mode, rules and approvals apply. A call the person still
//! has to decide ends a one-shot command with exit status 2 and the request id on stderr.

use crate::{error_text, print_json, Client};
use anyhow::{anyhow, bail, Context, Result};
use lexopt::prelude::*;
use serde_json::{json, Map, Value};
use std::io::Read;
use std::path::PathBuf;

/// How long the host holds a call open for the person's decision, in milliseconds.
const DECISION_WAIT_MS: u64 = 600_000;
/// The largest `limit` the list actions accept.
const MAX_LIMIT: usize = 200;
const MAX_TITLE_CHARS: usize = 48;
const DAY_MS: i64 = 86_400_000;
const DEFAULT_WAIT_SECS: u64 = 30;
const MAX_WAIT_SECS: u64 = 600;

pub(crate) enum Outcome {
    Done(Value),
    /// The call is held for the person; the value is the request id.
    Pending(String),
}

/// POST /api/v1/actions/invoke. 200 with "ok" is `Done(output)`, "pending" is `Pending(request)`, anything else
/// is the host's error text. `wait: false` only stops the host waiting for the person's decision; an allowed call
/// still runs to its end.
pub(crate) fn invoke(client: &Client, action: &str, input: Value, wait: bool) -> Result<Outcome> {
    let (status, result) = client.send(
        "POST",
        "/api/v1/actions/invoke",
        Some(&json!({
            "action": action, "input": input, "waitMs": if wait { DECISION_WAIT_MS } else { 0 }
        })),
    )?;
    match (status, result["status"].as_str()) {
        (200, Some("ok")) => Ok(Outcome::Done(result["output"].clone())),
        (_, Some("pending")) => Ok(Outcome::Pending(
            result["request"].as_str().unwrap_or("?").to_string(),
        )),
        _ => bail!("{}", error_text(&result)),
    }
}

/// One-shot commands only: a held call prints its request to stderr and ends the process with status 2, the same
/// as `mini call`. The REPL must not call this; it prints `pending_line` and keeps its session.
/// With `--json` stdout is always one JSON value, so a held call prints `pending_json` there too: a script that
/// reads the output learns the request id without parsing stderr.
pub(crate) fn finish(outcome: Outcome, json_output: bool) -> Value {
    match outcome {
        Outcome::Done(value) => value,
        Outcome::Pending(request) => {
            if json_output {
                print_json(&pending_json(&request));
            }
            eprintln!("{}", pending_line(&request));
            std::process::exit(2);
        }
    }
}

/// What a held call prints on stdout with `--json`: the host's own words for it (`status`, `request`).
pub(crate) fn pending_json(request: &str) -> Value {
    json!({ "status": "pending", "request": request })
}

pub(crate) fn pending_line(request: &str) -> String {
    format!("waiting for approval: request {}", clean(request))
}

/// Host text for a terminal: every control character becomes a space, so a run title cannot forge a table row or
/// send an escape sequence.
pub(crate) fn clean(text: &str) -> String {
    text.chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

/// Host text that keeps its lines, such as the agent's answer: line feeds and tabs stay, every other control
/// character becomes a space.
pub(crate) fn clean_text(text: &str) -> String {
    text.chars()
        .map(|c| {
            if c.is_control() && c != '\n' && c != '\t' {
                ' '
            } else {
                c
            }
        })
        .collect()
}

/// The host reads `x-mini-as-agent` as visible ASCII, trims it, and ignores the header when that fails or leaves
/// nothing. An ignored header means the call runs as the person, with no approval. So a name the host would drop
/// is refused here: 1 to 60 printable ASCII characters, starting and ending with one that is not a space.
pub(crate) fn valid_agent_name(name: &str) -> bool {
    (1..=60).contains(&name.len())
        && name.bytes().all(|b| (0x20..=0x7e).contains(&b))
        && name.trim() == name
}

/// The value of `--as-agent`, checked before anything is sent.
pub(crate) fn agent_name(p: &mut lexopt::Parser) -> Result<String> {
    let name = p.value()?.string()?;
    if !valid_agent_name(&name) {
        bail!("--as-agent requires a name of 1 to 60 printable ASCII characters that does not start or end with a space");
    }
    Ok(name)
}

/// The value of `--limit` for the list actions.
pub(crate) fn list_limit(p: &mut lexopt::Parser) -> Result<usize> {
    let limit: usize = p.value()?.parse().context("--limit requires a number")?;
    if !(1..=MAX_LIMIT).contains(&limit) {
        bail!("--limit must be between 1 and {MAX_LIMIT}");
    }
    Ok(limit)
}

pub(crate) fn valid_request_id(id: &str) -> bool {
    (1..=100).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn connect(profile: Option<PathBuf>, as_agent: Option<String>) -> Result<Client> {
    let mut client = Client::from_profile(profile)?;
    client.as_agent = as_agent;
    Ok(client)
}

// ---------------------------------------------------------------- ask

#[derive(Default)]
pub(crate) struct AskOpts {
    pub prompt: String,
    pub chat: Option<String>,
    pub mode: Option<String>,
    pub interaction: Option<&'static str>,
    pub model: Option<String>,
    pub max_steps: Option<u32>,
    pub dry_run: bool,
}

/// The input of `agent.ask.v1`. A flag that was not given adds no key.
pub(crate) fn ask_input(o: &AskOpts) -> Result<Value> {
    if o.prompt.trim().is_empty() {
        bail!("ask requires a prompt");
    }
    let mut input = Map::new();
    input.insert("prompt".into(), json!(o.prompt));
    if let Some(chat) = &o.chat {
        if chat.is_empty() {
            bail!("--chat requires a chat id");
        }
        input.insert("conversationId".into(), json!(chat));
        input.insert("mustExist".into(), json!(true));
    }
    if let Some(mode) = &o.mode {
        if !matches!(mode.as_str(), "ask" | "read" | "full") {
            bail!("--mode must be ask, read or full");
        }
        input.insert("mode".into(), json!(mode));
    }
    if let Some(interaction) = o.interaction {
        input.insert("interactionMode".into(), json!(interaction));
    }
    if let Some(model) = &o.model {
        if model.is_empty() {
            bail!("--model requires a model name");
        }
        input.insert("model".into(), json!(model));
    }
    if let Some(steps) = o.max_steps {
        if steps == 0 {
            bail!("--max-steps must be at least 1");
        }
        input.insert("maxSteps".into(), json!(steps));
    }
    if o.dry_run {
        input.insert("dryRun".into(), json!(true));
    }
    Ok(Value::Object(input))
}

/// `run: <id>  chat: <id>  status: <status>  steps: <n>`, leaving out what the output does not carry.
pub(crate) fn ask_status_line(output: &Value) -> String {
    let mut parts = Vec::new();
    for (label, key) in [
        ("run", "runId"),
        ("chat", "conversationId"),
        ("status", "status"),
    ] {
        if let Some(text) = output[key].as_str().filter(|s| !s.is_empty()) {
            parts.push(format!("{label}: {}", clean(text)));
        }
    }
    if let Some(steps) = output["steps"].as_u64() {
        parts.push(format!("steps: {steps}"));
    }
    parts.join("  ")
}

pub fn ask(mut p: lexopt::Parser) -> Result<()> {
    let (mut profile, mut as_agent) = (None, None);
    let (mut json_output, mut wait) = (false, true);
    let (mut plan, mut review) = (false, false);
    let mut opts = AskOpts::default();
    let mut words = Vec::new();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            Long("as-agent") => as_agent = Some(agent_name(&mut p)?),
            Long("json") => json_output = true,
            Long("no-wait") => wait = false,
            Long("chat") => opts.chat = Some(p.value()?.string()?),
            Long("mode") => opts.mode = Some(p.value()?.string()?),
            Long("plan") => plan = true,
            Long("review") => review = true,
            Long("model") => opts.model = Some(p.value()?.string()?),
            Long("max-steps") => {
                opts.max_steps = Some(
                    p.value()?
                        .parse()
                        .context("--max-steps requires a number")?,
                )
            }
            Long("dry-run") => opts.dry_run = true,
            Value(v) => words.push(v.string()?),
            other => return Err(other.unexpected().into()),
        }
    }
    opts.interaction = match (plan, review) {
        (true, true) => bail!("--plan and --review cannot be used together"),
        (true, false) => Some("plan"),
        (false, true) => Some("review"),
        (false, false) => None,
    };
    opts.prompt = if words.len() == 1 && words[0] == "-" {
        let mut text = String::new();
        std::io::stdin()
            .read_to_string(&mut text)
            .context("cannot read the prompt from stdin")?;
        text.trim_end_matches(['\r', '\n']).to_string()
    } else {
        words.join(" ")
    };
    let input = ask_input(&opts)?;
    let client = connect(profile, as_agent)?;
    let output = finish(invoke(&client, "agent.ask.v1", input, wait)?, json_output);
    if json_output {
        print_json(&output);
        return Ok(());
    }
    match output["text"].as_str() {
        Some(text) => println!("{}", clean_text(text)),
        None => print_json(&output),
    }
    let status = ask_status_line(&output);
    if !status.is_empty() {
        eprintln!("{status}");
    }
    Ok(())
}

// ---------------------------------------------------------------- runs

/// The rows of `agent.runs.list.v1`. The action declares `runs` as an untyped array, so nothing here is required.
fn run_rows(output: &Value) -> &[Value] {
    output["runs"].as_array().map(Vec::as_slice).unwrap_or(&[])
}

fn token_count(run: &Value, key: &str) -> u64 {
    let value = &run["tokens"][key];
    value
        .as_u64()
        .or_else(|| {
            value
                .as_f64()
                .filter(|f| f.is_finite() && *f > 0.0)
                .map(|f| f as u64)
        })
        .unwrap_or(0)
}

/// `45s`, `12m`, `3h`, `5d`; a start in the future is `0s`.
pub(crate) fn age(started_ms: i64, now_ms: i64) -> String {
    let secs = now_ms.saturating_sub(started_ms).max(0) / 1000;
    match secs {
        0..=59 => format!("{secs}s"),
        60..=3_599 => format!("{}m", secs / 60),
        3_600..=86_399 => format!("{}h", secs / 3_600),
        _ => format!("{}d", secs / 86_400),
    }
}

pub(crate) fn runs_table(runs: &[Value], now_ms: i64) -> String {
    if runs.is_empty() {
        return "No runs.".into();
    }
    let text = |value: &Value| {
        value
            .as_str()
            .map(|s| clean(s).trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "-".into())
    };
    let number = |value: &Value| {
        value
            .as_u64()
            .map(|n| n.to_string())
            .unwrap_or_else(|| "-".into())
    };
    let mut rows = vec![[
        "ID", "STATUS", "STEPS", "IN", "OUT", "MODEL", "AGE", "TITLE",
    ]
    .map(String::from)];
    for run in runs {
        let title = text(&run["title"]);
        rows.push([
            text(&run["id"]),
            text(&run["status"]),
            number(&run["steps"]),
            number(&run["tokens"]["inputTokens"]),
            number(&run["tokens"]["outputTokens"]),
            text(&run["model"]),
            run["startedAt"]
                .as_i64()
                .map(|started| age(started, now_ms))
                .unwrap_or_else(|| "-".into()),
            title.chars().take(MAX_TITLE_CHARS).collect(),
        ]);
    }
    let mut widths = [0usize; 8];
    for row in &rows {
        for (width, cell) in widths.iter_mut().zip(row) {
            *width = (*width).max(cell.chars().count());
        }
    }
    rows.iter()
        .map(|row| {
            let mut line = String::new();
            for (i, cell) in row.iter().enumerate() {
                if i + 1 == row.len() {
                    line.push_str(cell);
                } else {
                    line.push_str(cell);
                    let pad = widths[i] - cell.chars().count() + 2;
                    line.extend(std::iter::repeat_n(' ', pad));
                }
            }
            line.trim_end().to_string()
        })
        .collect::<Vec<_>>()
        .join("\n")
}

/// Plain output of stop, pause, resume and steer: the action's note when it gives one.
fn show_note(output: &Value, json_output: bool) {
    match output["note"].as_str().filter(|_| !json_output) {
        Some(note) => println!("{}", clean(note)),
        None => print_json(output),
    }
}

pub fn runs(mut p: lexopt::Parser) -> Result<()> {
    let (mut profile, mut as_agent, mut limit) = (None, None, None);
    let mut json_output = false;
    let mut args: Vec<String> = Vec::new();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            Long("as-agent") => as_agent = Some(agent_name(&mut p)?),
            Long("json") => json_output = true,
            Long("limit") => limit = Some(list_limit(&mut p)?),
            Value(v) => args.push(v.string()?),
            other => return Err(other.unexpected().into()),
        }
    }
    let Some((sub, rest)) = args.split_first() else {
        let input = match limit {
            Some(limit) => json!({ "limit": limit }),
            None => json!({}),
        };
        let client = connect(profile, as_agent)?;
        let output = finish(
            invoke(&client, "agent.runs.list.v1", input, true)?,
            json_output,
        );
        if json_output {
            print_json(&output);
        } else {
            println!("{}", runs_table(run_rows(&output), now_ms()));
        }
        return Ok(());
    };
    if !matches!(sub.as_str(), "get" | "stop" | "pause" | "resume" | "steer") {
        bail!("unknown runs command: {sub} (expected get, stop, pause, resume or steer)");
    }
    if limit.is_some() {
        bail!("--limit applies to the run list only");
    }
    // The actions fall back to the latest running run; a caller must name the run it means.
    let Some((id, rest)) = rest.split_first().filter(|(id, _)| !id.is_empty()) else {
        bail!("runs {sub} requires a run id");
    };
    let (action, input) = match sub.as_str() {
        "steer" => {
            let text = rest.join(" ");
            if text.trim().is_empty() {
                bail!("runs steer requires a run id and the text to send");
            }
            ("agent.run.steer.v1", json!({ "task": id, "text": text }))
        }
        _ if !rest.is_empty() => bail!("runs {sub} takes one run id"),
        "get" => ("agent.run.get.v1", json!({ "task": id })),
        "stop" => ("agent.run.cancel.v1", json!({ "task": id })),
        "pause" => ("agent.run.pause.v1", json!({ "task": id })),
        _ => ("agent.run.pause.v1", json!({ "task": id, "resume": true })),
    };
    let client = connect(profile, as_agent)?;
    let output = finish(invoke(&client, action, input, true)?, json_output);
    if sub != "get" {
        show_note(&output, json_output);
        return Ok(());
    }
    if json_output {
        print_json(&output);
        return Ok(());
    }
    if let Some(text) = output["text"].as_str() {
        println!("{}", clean_text(text));
    }
    let mut status = format!("run: {}", clean(output["runId"].as_str().unwrap_or(id)));
    if let Some(state) = output["status"].as_str() {
        status.push_str(&format!("  status: {}", clean(state)));
    }
    if let Some(steps) = output["steps"].as_u64() {
        status.push_str(&format!("  steps: {steps}"));
    }
    if let Some(error) = output["error"].as_str().filter(|e| !e.is_empty()) {
        status.push_str(&format!("  error: {}", clean(error)));
    }
    eprintln!("{status}");
    Ok(())
}

// ---------------------------------------------------------------- usage

const TOKEN_KEYS: [&str; 5] = [
    "inputTokens",
    "outputTokens",
    "cachedInputTokens",
    "cacheWriteInputTokens",
    "reasoningTokens",
];

/// Token totals over the rows of one `agent.runs.list.v1` answer. `limit` is what the action was asked for: an
/// answer of exactly that many rows means older runs exist that were not counted. With `since_ms`, a run counts
/// only when it carries a `startedAt` at or after it.
pub(crate) fn usage_summary(runs: &[Value], limit: usize, since_ms: Option<i64>) -> Value {
    let mut totals = [0u64; 5];
    let mut counted = 0u64;
    let mut span: Option<(i64, i64)> = None;
    // model => (runs, input tokens, output tokens)
    let mut models: Vec<(String, u64, u64, u64)> = Vec::new();
    for run in runs {
        let started = run["startedAt"].as_i64();
        if let Some(since) = since_ms {
            if started.is_none_or(|s| s < since) {
                continue;
            }
        }
        counted += 1;
        for (total, key) in totals.iter_mut().zip(TOKEN_KEYS) {
            *total = total.saturating_add(token_count(run, key));
        }
        if let Some(s) = started {
            span = Some(span.map_or((s, s), |(from, to)| (from.min(s), to.max(s))));
        }
        let model = run["model"]
            .as_str()
            .filter(|m| !m.is_empty())
            .unwrap_or("(default)");
        let (input, output) = (
            token_count(run, "inputTokens"),
            token_count(run, "outputTokens"),
        );
        match models.iter_mut().find(|m| m.0 == model) {
            Some(entry) => {
                entry.1 += 1;
                entry.2 = entry.2.saturating_add(input);
                entry.3 = entry.3.saturating_add(output);
            }
            None => models.push((model.to_string(), 1, input, output)),
        }
    }
    models.sort_by(|a, b| {
        (b.2.saturating_add(b.3))
            .cmp(&a.2.saturating_add(a.3))
            .then_with(|| a.0.cmp(&b.0))
    });
    let mut summary = Map::new();
    summary.insert("runs".into(), json!(counted));
    for (total, key) in totals.iter().zip(TOKEN_KEYS) {
        summary.insert(key.into(), json!(total));
    }
    if let Some((from, to)) = span {
        summary.insert("from".into(), json!(from));
        summary.insert("to".into(), json!(to));
    }
    summary.insert("truncated".into(), json!(runs.len() == limit));
    summary.insert(
        "byModel".into(),
        models
            .into_iter()
            .map(|(model, runs, input, output)| {
                json!({ "model": model, "runs": runs, "inputTokens": input, "outputTokens": output })
            })
            .collect(),
    );
    Value::Object(summary)
}

fn run_count(n: u64) -> String {
    format!("{n} {}", if n == 1 { "run" } else { "runs" })
}

/// A totals line, one line per model, and a note when the list was cut at `limit` rows.
pub(crate) fn usage_text(summary: &Value, limit: usize) -> String {
    let n = |value: &Value| value.as_u64().unwrap_or(0);
    let mut lines = vec![format!(
        "{}  in {}  out {}  cached {}  cache-write {}  reasoning {}",
        run_count(n(&summary["runs"])),
        n(&summary["inputTokens"]),
        n(&summary["outputTokens"]),
        n(&summary["cachedInputTokens"]),
        n(&summary["cacheWriteInputTokens"]),
        n(&summary["reasoningTokens"]),
    )];
    for model in summary["byModel"].as_array().into_iter().flatten() {
        lines.push(format!(
            "  {}  {}  in {}  out {}",
            clean(model["model"].as_str().unwrap_or("(default)")),
            run_count(n(&model["runs"])),
            n(&model["inputTokens"]),
            n(&model["outputTokens"]),
        ));
    }
    if summary["truncated"] == true {
        lines.push(format!("(most recent {limit} runs only)"));
    }
    lines.join("\n")
}

pub fn usage(mut p: lexopt::Parser) -> Result<()> {
    let (mut profile, mut as_agent) = (None, None);
    let (mut limit, mut days) = (MAX_LIMIT, None::<i64>);
    let mut json_output = false;
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            Long("as-agent") => as_agent = Some(agent_name(&mut p)?),
            Long("json") => json_output = true,
            Long("limit") => limit = list_limit(&mut p)?,
            Long("days") => {
                let n: i64 = p.value()?.parse().context("--days requires a number")?;
                if !(1..=36_500).contains(&n) {
                    bail!("--days must be between 1 and 36500");
                }
                days = Some(n);
            }
            other => return Err(other.unexpected().into()),
        }
    }
    let client = connect(profile, as_agent)?;
    let output = finish(
        invoke(
            &client,
            "agent.runs.list.v1",
            json!({ "limit": limit }),
            true,
        )?,
        json_output,
    );
    let since = days.map(|n| now_ms() - n * DAY_MS);
    let summary = usage_summary(run_rows(&output), limit, since);
    if json_output {
        print_json(&summary);
    } else {
        println!("{}", usage_text(&summary, limit));
    }
    Ok(())
}

// ---------------------------------------------------------------- requests

pub fn requests(mut p: lexopt::Parser) -> Result<()> {
    let (mut profile, mut as_agent, mut timeout) = (None, None, None::<u64>);
    let mut json_output = false;
    let mut args: Vec<String> = Vec::new();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            Long("as-agent") => as_agent = Some(agent_name(&mut p)?),
            Long("json") => json_output = true,
            Long("timeout") => {
                let secs: u64 = p
                    .value()?
                    .parse()
                    .context("--timeout requires a number of seconds")?;
                if secs > MAX_WAIT_SECS {
                    bail!("--timeout must be at most {MAX_WAIT_SECS} seconds");
                }
                timeout = Some(secs);
            }
            Value(v) => args.push(v.string()?),
            other => return Err(other.unexpected().into()),
        }
    }
    let Some((sub, rest)) = args.split_first() else {
        // The list of waiting requests is the person's: the host answers 403 to an external agent.
        if as_agent.is_some() {
            bail!("--as-agent applies to `requests wait` only; the request list is for the person");
        }
        if timeout.is_some() {
            bail!("--timeout applies to `requests wait` only");
        }
        let client = connect(profile, None)?;
        let (status, result) = client.send("GET", "/api/v1/requests?status=pending", None)?;
        if !(200..300).contains(&status) {
            bail!("{}", error_text(&result));
        }
        print_json(&result);
        return Ok(());
    };
    if sub != "wait" {
        bail!("unknown requests command: {sub} (expected wait)");
    }
    let [id] = rest else {
        bail!("requests wait requires one request id");
    };
    if !valid_request_id(id) {
        bail!("invalid request id: use the id printed after \"waiting for approval: request\"");
    }
    let path = format!(
        "/api/v1/requests/{id}/wait?timeoutMs={}",
        timeout.unwrap_or(DEFAULT_WAIT_SECS) * 1000
    );
    let client = connect(profile, as_agent)?;
    let (status, result) = client.send("GET", &path, None)?;
    if !(200..300).contains(&status) {
        bail!("{}", error_text(&result));
    }
    let state = result["status"]
        .as_str()
        .ok_or_else(|| anyhow!("the host answered without a request status"))?;
    if json_output {
        print_json(&result);
    } else {
        println!("status: {}", clean(state));
    }
    if state == "pending" {
        eprintln!("{}", pending_line(id));
        std::process::exit(2);
    }
    Ok(())
}

// ---------------------------------------------------------------- approve, deny

/// What `mini approve` and `mini deny` say to `--as-agent`. The host says the same to the header (`agent_cannot_decide`).
pub(crate) const AGENT_CANNOT_DECIDE: &str =
    "an agent cannot approve or deny a request. The person decides: in Mini, or by running `mini approve <id>` or `mini deny <id>` themselves, without --as-agent";

/// The longest `--note` sent with a decision, in characters.
const MAX_NOTE_CHARS: usize = 500;

/// The body of `POST /api/v1/requests/{id}/decide` for the command line: allow once, or deny. A longer yes is not
/// offered here (the host refuses it from this surface), so there is no flag for one.
pub(crate) fn decide_body(approve: bool, note: Option<&str>) -> Value {
    let mut body = json!({ "decision": if approve { "allow_once" } else { "deny" } });
    if let Some(note) = note {
        body["note"] = json!(note);
    }
    body
}

/// `mini approve <id>` and `mini deny <id>`: the person's decision on one waiting request.
///
/// Deciding is the person's act. `--as-agent` is refused here before anything is sent, and the host refuses the same
/// call made with the agent header, so neither the flag nor the route lets an agent decide.
pub fn decide(mut p: lexopt::Parser, approve: bool) -> Result<()> {
    let word = if approve { "approve" } else { "deny" };
    let (mut profile, mut note) = (None, None::<String>);
    let mut json_output = false;
    let mut ids: Vec<String> = Vec::new();
    while let Some(arg) = p.next()? {
        match arg {
            Long("profile") => profile = Some(PathBuf::from(p.value()?)),
            Long("as-agent") => bail!("{AGENT_CANNOT_DECIDE}"),
            Long("json") => json_output = true,
            Long("note") => {
                let text = p.value()?.string()?;
                if text.chars().count() > MAX_NOTE_CHARS {
                    bail!("--note must be at most {MAX_NOTE_CHARS} characters");
                }
                note = Some(text);
            }
            Value(v) => ids.push(v.string()?),
            other => return Err(other.unexpected().into()),
        }
    }
    let [id] = ids.as_slice() else {
        bail!("{word} requires one request id (see `mini requests`)");
    };
    if !valid_request_id(id) {
        bail!("invalid request id: use the id printed after \"waiting for approval: request\"");
    }
    let client = connect(profile, None)?;
    let (status, result) = client.send(
        "POST",
        &format!("/api/v1/requests/{id}/decide"),
        Some(&decide_body(approve, note.as_deref())),
    )?;
    if !(200..300).contains(&status) {
        bail!("{}", error_text(&result));
    }
    let state = result["status"]
        .as_str()
        .ok_or_else(|| anyhow!("the host answered without a request status"))?;
    if json_output {
        print_json(&result);
    } else {
        println!("status: {}", clean(state));
    }
    if approve && state == "allowed" {
        eprintln!("allowed once: the program that asked can now run the same command again");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ask_input_minimal() {
        let opts = AskOpts {
            prompt: "hello world".into(),
            ..Default::default()
        };
        assert_eq!(ask_input(&opts).unwrap(), json!({"prompt": "hello world"}));
    }

    #[test]
    fn ask_input_all_flags() {
        let opts = AskOpts {
            prompt: "hi".into(),
            chat: Some("c1".into()),
            mode: Some("read".into()),
            interaction: Some("plan"),
            model: Some("m-1".into()),
            max_steps: Some(3),
            dry_run: true,
        };
        assert_eq!(
            ask_input(&opts).unwrap(),
            json!({
                "prompt": "hi", "conversationId": "c1", "mustExist": true, "mode": "read",
                "interactionMode": "plan", "model": "m-1", "maxSteps": 3, "dryRun": true
            })
        );
    }

    #[test]
    fn ask_input_rejects_bad_mode() {
        let opts = AskOpts {
            prompt: "hi".into(),
            mode: Some("admin".into()),
            ..Default::default()
        };
        assert!(ask_input(&opts).unwrap_err().to_string().contains("--mode"));
    }

    #[test]
    fn ask_input_rejects_empty_prompt_and_zero_steps() {
        assert!(ask_input(&AskOpts::default()).is_err());
        let opts = AskOpts {
            prompt: "hi".into(),
            max_steps: Some(0),
            ..Default::default()
        };
        assert!(ask_input(&opts).is_err());
    }

    #[test]
    fn ask_status_line_skips_missing_fields() {
        assert_eq!(
            ask_status_line(
                &json!({"runId": "r1", "conversationId": "c1", "status": "done", "steps": 4})
            ),
            "run: r1  chat: c1  status: done  steps: 4"
        );
        assert_eq!(
            ask_status_line(&json!({"runId": "r1", "status": "done"})),
            "run: r1  status: done"
        );
        assert_eq!(ask_status_line(&json!({"text": "hi"})), "");
        assert_eq!(
            ask_status_line(&json!({"runId": "r\n1"})),
            "run: r 1",
            "ids are host text too"
        );
    }

    #[test]
    fn age_units() {
        let now = 1_733_790_000_000;
        assert_eq!(age(now - 45_000, now), "45s");
        assert_eq!(age(now - 12 * 60_000, now), "12m");
        assert_eq!(age(now - 3 * 3_600_000, now), "3h");
        assert_eq!(age(now - 5 * DAY_MS, now), "5d");
        assert_eq!(age(now + 60_000, now), "0s");
    }

    #[test]
    fn runs_table_handles_missing_fields_and_truncates_title() {
        let now = 1_733_790_000_000;
        let runs = [
            json!({
                "id": "r1", "status": "done", "steps": 7, "model": "m-1", "startedAt": now - 45_000,
                "tokens": {"inputTokens": 1200, "outputTokens": 34}, "title": "x".repeat(60)
            }),
            json!({"id": "r2"}),
        ];
        let table = runs_table(&runs, now);
        let lines: Vec<&str> = table.lines().collect();
        assert_eq!(lines.len(), 3);
        assert_eq!(
            lines[0].split_whitespace().collect::<Vec<_>>(),
            ["ID", "STATUS", "STEPS", "IN", "OUT", "MODEL", "AGE", "TITLE"]
        );
        assert_eq!(
            lines[1].split_whitespace().collect::<Vec<_>>(),
            [
                "r1",
                "done",
                "7",
                "1200",
                "34",
                "m-1",
                "45s",
                &"x".repeat(48)
            ]
        );
        assert_eq!(
            lines[2].split_whitespace().collect::<Vec<_>>(),
            ["r2", "-", "-", "-", "-", "-", "-", "-"]
        );
    }

    #[test]
    fn runs_table_empty() {
        assert_eq!(runs_table(&[], 0), "No runs.");
    }

    #[test]
    fn runs_table_strips_control_characters() {
        let runs = [json!({"id": "r1", "title": "a\nb\rc\x1b[31md"})];
        let table = runs_table(&runs, 0);
        assert_eq!(table.lines().count(), 2, "one header and one row");
        assert!(!table.lines().any(|line| line.chars().any(char::is_control)));
        assert!(table.ends_with("a b c [31md"));
    }

    #[test]
    fn clean_and_pending_line() {
        assert_eq!(clean("a\tb\u{7}c"), "a b c");
        assert_eq!(pending_line("req_1"), "waiting for approval: request req_1");
        assert_eq!(pending_line("x\ny"), "waiting for approval: request x y");
    }

    #[test]
    fn agent_name_validation() {
        assert!(valid_agent_name("Demo"));
        assert!(valid_agent_name("Demo Bot 2"));
        assert!(valid_agent_name(&"a".repeat(60)));
        assert!(!valid_agent_name(""));
        assert!(!valid_agent_name(&"a".repeat(61)));
        assert!(!valid_agent_name("a\nb"));
        assert!(!valid_agent_name("a\tb"));
        // The host drops a header it cannot read as ASCII or that trims to nothing, and the call would then run
        // as the person.
        assert!(!valid_agent_name(" "));
        assert!(!valid_agent_name("   "));
        assert!(!valid_agent_name(" Demo"));
        assert!(!valid_agent_name("Demo "));
        assert!(!valid_agent_name("Zo\u{eb}"));
        assert!(!valid_agent_name("\u{a0}"));
        assert!(!valid_agent_name("a\u{7f}b"));
    }

    #[test]
    fn clean_text_keeps_lines_and_drops_escapes() {
        assert_eq!(
            clean_text("one\n\ttwo\r\n\u{1b}[2Jthree\u{9b}"),
            "one\n\ttwo \n [2Jthree "
        );
    }

    #[test]
    fn usage_totals_and_by_model() {
        let runs = [
            json!({"startedAt": 2000, "model": "big", "tokens": {
                "inputTokens": 100, "outputTokens": 10, "cachedInputTokens": 40, "reasoningTokens": 3
            }}),
            json!({"startedAt": 1000, "model": "small", "tokens": {
                "inputTokens": 5, "outputTokens": 5, "cacheWriteInputTokens": 2
            }}),
            json!({"startedAt": 3000, "tokens": {"inputTokens": 5, "outputTokens": 5}}),
        ];
        assert_eq!(
            usage_summary(&runs, 200, None),
            json!({
                "runs": 3,
                "inputTokens": 110, "outputTokens": 20,
                "cachedInputTokens": 40, "cacheWriteInputTokens": 2, "reasoningTokens": 3,
                "from": 1000, "to": 3000,
                "truncated": false,
                "byModel": [
                    {"model": "big", "runs": 1, "inputTokens": 100, "outputTokens": 10},
                    {"model": "(default)", "runs": 1, "inputTokens": 5, "outputTokens": 5},
                    {"model": "small", "runs": 1, "inputTokens": 5, "outputTokens": 5}
                ]
            })
        );
    }

    #[test]
    fn usage_days_filter_and_truncated() {
        let runs = [
            json!({"startedAt": 5000, "tokens": {"inputTokens": 1, "outputTokens": 1}}),
            json!({"startedAt": 100, "tokens": {"inputTokens": 50, "outputTokens": 50}}),
            json!({"tokens": {"inputTokens": 7, "outputTokens": 7}}),
        ];
        let recent = usage_summary(&runs, 3, Some(1000));
        assert_eq!(recent["runs"], 1);
        assert_eq!(recent["inputTokens"], 1);
        assert_eq!(recent["from"], 5000);
        assert_eq!(recent["to"], 5000);
        assert_eq!(recent["truncated"], true, "the list came back full");
        assert_eq!(usage_summary(&runs, 200, Some(1000))["truncated"], false);
        assert_eq!(usage_summary(&runs, 2, None)["truncated"], false);
        let none = usage_summary(&[], 200, None);
        assert_eq!(none["runs"], 0);
        assert!(none.get("from").is_none() && none.get("to").is_none());
    }

    #[test]
    fn usage_ignores_non_numeric_tokens() {
        let runs = [
            json!({"tokens": {"inputTokens": "many", "outputTokens": null}}),
            json!({"tokens": "none"}),
            json!({"tokens": {"inputTokens": -4, "outputTokens": 2.9}}),
            json!("not a run"),
        ];
        let summary = usage_summary(&runs, 200, None);
        assert_eq!(summary["runs"], 4);
        assert_eq!(summary["inputTokens"], 0);
        assert_eq!(summary["outputTokens"], 2);
    }

    #[test]
    fn usage_text_lines() {
        let runs = [
            json!({"model": "big\x1b[2J", "tokens": {"inputTokens": 100, "outputTokens": 10}}),
            json!({"tokens": {"inputTokens": 1, "outputTokens": 1}}),
        ];
        let text = usage_text(&usage_summary(&runs, 2, None), 2);
        assert_eq!(
            text,
            "2 runs  in 101  out 11  cached 0  cache-write 0  reasoning 0\n  big [2J  1 run  in 100  out 10\n  (default)  1 run  in 1  out 1\n(most recent 2 runs only)"
        );
        assert!(!usage_text(&usage_summary(&runs, 200, None), 200).contains("most recent"));
    }

    #[test]
    fn request_id_validation() {
        assert!(valid_request_id("req_1-A"));
        assert!(!valid_request_id("../x"));
        assert!(!valid_request_id(""));
        assert!(!valid_request_id("a/b"));
        assert!(!valid_request_id(&"a".repeat(101)));
        assert!(valid_request_id(&"a".repeat(100)));
    }

    #[test]
    fn decide_body_is_allow_once_or_deny_and_names_no_surface() {
        assert_eq!(decide_body(true, None), json!({"decision": "allow_once"}));
        assert_eq!(
            decide_body(false, Some("not today")),
            json!({"decision": "deny", "note": "not today"})
        );
        // The surface is read from the token by the host, never claimed by the command.
        assert!(decide_body(true, Some("x")).get("via").is_none());
    }
}
