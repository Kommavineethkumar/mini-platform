//! One turn in an explicitly enabled local agent. The agent owns its tools and credentials.
//! An agent's own tool calls and plan are passed on as `agent_tool` and `agent_plan` chunks, so the run
//! shows what the agent did. They are reports to display, never calls for Mini to make.
//! When an agent asks before making a tool call, the person is asked and their answer is sent back.
//! An agent is kept between the turns of a conversation (see `acp_session`), whichever of the four
//! protocols it speaks. This module holds what they share and ACP itself; the other three are in
//! `claude_runtime`, `codex_runtime` and `pi_runtime`.
use crate::acp_registration::proc_guard::{self, HostKey, ProbeGroup};
use crate::acp_registration::{rpc, Protocol, Registration};
use crate::acp_session::{Place, Sessions};
use crate::agent_failure::{self, Tail};
use mini_contract::{BoxFuture, LocalProject, LocalTurn};
use serde_json::{json, Value};
use futures_util::future::poll_immediate;
use std::{collections::{HashMap, VecDeque}, future::Future, path::Path, sync::Arc, time::Duration};
use tempfile::TempDir;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader, Take};
use tokio::process::{Child, ChildStdin, ChildStdout};
use tokio::sync::{mpsc, watch};
use tokio::time::Instant;

pub(crate) type Output = Take<BufReader<ChildStdout>>;
type TurnResult = Result<Value, &'static str>;

/// How long a turn may take, not counting the time it waits for the person.
const TURN_LIMIT: Duration = Duration::from_secs(180);
/// The same in a project folder, where an agent writes many files, builds and tests. The person can stop it at any time.
const PROJECT_TURN_LIMIT: Duration = Duration::from_secs(30 * 60);
/// The most choices of an agent's permission request that the person is shown.
const PERMISSION_CHOICES: usize = 8;
/// How long a stopped agent gets to say its turn has ended before its process is ended.
const STOP_CONFIRM: Duration = Duration::from_secs(10);
/// The request id of an ACP session's first `session/prompt`, after the ids that open the session.
const FIRST_PROMPT: u64 = 4;
/// The most a runtime may write in one turn.
const OUTPUT_LIMIT: u64 = 16 * 1024 * 1024;
/// The same in a project folder: ten times the time, and the files it writes and reads are in what it reports.
const PROJECT_OUTPUT_LIMIT: u64 = 160 * 1024 * 1024;
/// What a turn comes to when its agent did not start in [`TURN_LIMIT`].
const NOT_STARTED: &str = "The agent did not start within three minutes. Check that it runs in a terminal, then try again.";
/// What a turn comes to when the person stopped it.
const STOPPED: &str = "The turn was cancelled.";

/// A tool call an agent will not make until the person allows it: the agent's own words, and the structured call where
/// the agent sends one (Claude Code and Codex), so Mini can state the card's cells itself (TRUST-SPEC.md 8).
#[derive(Debug, Clone, Default)]
pub(crate) struct PermissionAsk {
    /// What the agent says the call does. Empty when the agent gave no title.
    pub title: String,
    /// The agent's tool kind (`read`, `edit`, `execute`, ...). Empty when the agent gave none.
    pub kind: String,
    /// The names of the choices the agent offered.
    pub offered: Vec<String>,
    /// The tool the agent named (Claude Code's `Bash`, `Edit`, ...). `None` when it named none.
    pub tool: Option<String>,
    /// The call's structured input, as the agent sent it. `None` when it sent none (ACP).
    pub input: Option<Value>,
    /// The folder the call works in: the agent's own word for it, else the folder Mini started it in.
    pub cwd: Option<String>,
    /// What a lasting choice would cover, in the agent's terms ("Bash(npm test:*)", "command"). `None` when the agent
    /// offers nothing that lasts beyond this call.
    pub lasting: Option<String>,
    /// The agent process that asks (set by [`Asker::ask`]).
    pub process: Option<crate::harness::ProcessId>,
}

/// The person's answer to a [`PermissionAsk`].
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Permission {
    /// Allow this one call.
    Once,
    /// Allow this call and later ones like it, for as long as the agent keeps the choice.
    Lasting,
    Refused,
    /// Nobody answered: the request expired or could not be shown.
    Unanswered,
}

/// Asks the person about a tool call the agent wants to make.
pub(crate) type Permit = Arc<dyn Fn(PermissionAsk) -> BoxFuture<'static, Permission> + Send + Sync>;

/// The clock of one turn. It stops while the turn waits for the person, so a slow answer is not
/// mistaken for a stuck agent.
struct TurnLimit(watch::Sender<Option<Instant>>);

impl TurnLimit {
    fn new(budget: Duration) -> Self {
        Self(watch::channel(Some(Instant::now() + budget)).0)
    }

    /// Completes once the budget is spent.
    async fn spent(&self) {
        let mut deadline = self.0.subscribe();
        loop {
            let at = *deadline.borrow_and_update();
            match at {
                Some(at) => tokio::select! {
                    _ = tokio::time::sleep_until(at) => return,
                    _ = deadline.changed() => {}
                },
                // Stopped. The sender is `self`, so `changed` returns only when the clock restarts.
                None => {
                    let _ = deadline.changed().await;
                }
            }
        }
    }

    /// Runs `wait` with the clock stopped, then restarts it with the time that was left.
    async fn paused<T>(&self, wait: impl Future<Output = T>) -> T {
        let left = self
            .0
            .send_replace(None)
            .map(|at| at.saturating_duration_since(Instant::now()));
        let out = wait.await;
        self.0.send_replace(left.map(|left| Instant::now() + left));
        out
    }
}

pub(crate) async fn send(input: &mut ChildStdin, frame: Value) -> Result<(), &'static str> {
    input
        .write_all(format!("{frame}\n").as_bytes())
        .await
        .map_err(|_| "The runtime stopped accepting requests.")
}

/// The next frame in `lines`: a line that holds a JSON object. Any other line is skipped, because CLIs print one of their
/// own now and then (a new version, a warning, a blank line). `part` keeps a line whose end is not here yet, so a read may be
/// left off and taken up again. `None` once the output has ended.
pub(crate) async fn next_frame(
    lines: &mut (impl AsyncBufRead + Unpin),
    part: &mut Vec<u8>,
) -> std::io::Result<Option<Value>> {
    loop {
        let ended = lines.read_until(b'\n', part).await? == 0;
        let line = std::mem::take(part);
        if let Some(frame) = serde_json::from_slice::<Value>(&line).ok().filter(Value::is_object) {
            return Ok(Some(frame));
        }
        if ended {
            return Ok(None);
        }
    }
}

const UNREADABLE: &str = "Could not read runtime output.";
const CLOSED: &str = "The runtime closed or exceeded the output limit before completing the turn.";

pub(crate) async fn read(output: &mut Output) -> TurnResult {
    next_frame(output, &mut Vec::new()).await.map_err(|_| UNREADABLE)?.ok_or(CLOSED)
}

/// What an agent says in its turns, frame by frame.
pub(crate) struct Frames {
    lines: Output,
    part: Vec<u8>,
    /// Frames that came while a question was with the person, for the turn to go on with.
    ahead: VecDeque<Value>,
}

impl Frames {
    fn of(lines: Output) -> Self {
        Self { lines, part: Vec::new(), ahead: VecDeque::new() }
    }

    /// The next frame. Fails once the agent has closed or gone over the output limit. Nothing is lost when the read is
    /// left off.
    async fn next(&mut self) -> TurnResult {
        match self.ahead.pop_front() {
            Some(frame) => Ok(frame),
            None => self.read_on().await,
        }
    }

    async fn read_on(&mut self) -> TurnResult {
        next_frame(&mut self.lines, &mut self.part).await.map_err(|_| UNREADABLE)?.ok_or(CLOSED)
    }

    /// Completes when no answer to the request `id` can matter any more: the agent took it back, ended its turn without
    /// it, or is gone.
    async fn moot(&mut self, id: &Value) {
        while let Ok(frame) = self.read_on().await {
            let settled = settles(&frame, id);
            self.ahead.push_back(frame);
            if settled {
                return;
            }
        }
    }
}

/// Whether `frame` says that the agent no longer waits for an answer to its request `id`: Claude Code's
/// `control_cancel_request`, Codex's `serverRequest/resolved`, JSON-RPC's `$/cancel_request`, or the end of the turn
/// (Claude Code's `result`, an ACP prompt's answer).
fn settles(frame: &Value, id: &Value) -> bool {
    match (frame["type"].as_str(), frame["method"].as_str()) {
        (Some("control_cancel_request"), _) => frame["request_id"] == *id,
        (Some("result"), _) => true,
        (_, Some("serverRequest/resolved" | "$/cancel_request")) => frame["params"]["requestId"] == *id,
        (_, None) => frame["result"]["stopReason"].is_string(),
        _ => false,
    }
}

pub(crate) async fn delta(
    tx: &mpsc::Sender<Value>,
    kind: &str,
    value: &Value,
) -> Result<(), &'static str> {
    if let Some(text) = value.as_str().filter(|text| !text.is_empty()) {
        tx.send(json!({"type":kind,"text":text}))
            .await
            .map_err(|_| STOPPED)?;
    }
    Ok(())
}

/// The longest tool title, plan line or id the run keeps from an agent's own report.
pub(crate) const ACTIVITY_LABEL_CHARS: usize = 200;
/// The most of a tool's output the run keeps: enough to show what happened, not a copy of it.
pub(crate) const ACTIVITY_TEXT_CHARS: usize = 2000;
pub(crate) const PLAN_ENTRIES: usize = 50;

pub(crate) fn clip(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// What the agent says about one of its own tool calls (`tool_call`, `tool_call_update`), cut to what the
/// run shows. The agent ran the tool with its own access; Mini did not run it and cannot check the report.
/// An update carries only the fields that changed, so only those are passed on.
fn tool_activity(update: &Value) -> Option<Value> {
    let id = update["toolCallId"].as_str().filter(|id| !id.is_empty())?;
    let mut chunk = json!({"type":"agent_tool","id":clip(id, ACTIVITY_LABEL_CHARS)});
    for key in ["title", "kind", "status"] {
        if let Some(value) = update[key].as_str().filter(|value| !value.is_empty()) {
            chunk[key] = json!(clip(value, ACTIVITY_LABEL_CHARS));
        }
    }
    let mut text = String::new();
    for part in update["content"].as_array().into_iter().flatten() {
        let line = match part["type"].as_str() {
            Some("content") if part["content"]["type"] == "text" => {
                part["content"]["text"].as_str().map(str::to_owned)
            }
            Some("diff") => part["path"].as_str().map(|path| format!("Changed {path}")),
            _ => None,
        };
        if let Some(line) = line.filter(|line| !line.is_empty()) {
            if !text.is_empty() {
                text.push('\n');
            }
            text.push_str(&line);
        }
    }
    if !text.is_empty() {
        chunk["text"] = json!(clip(&text, ACTIVITY_TEXT_CHARS));
    }
    Some(chunk)
}

/// The agent's plan for the turn. Each `plan` update replaces the one before it.
fn plan_activity(update: &Value) -> Option<Value> {
    let entries: Vec<Value> = update["entries"]
        .as_array()?
        .iter()
        .filter_map(|entry| {
            let text = entry["content"].as_str().filter(|text| !text.is_empty())?;
            let status = entry["status"].as_str().unwrap_or("pending");
            Some(json!({
                "text":clip(text, ACTIVITY_LABEL_CHARS),
                "status":clip(status, ACTIVITY_LABEL_CHARS),
            }))
        })
        .take(PLAN_ENTRIES)
        .collect();
    Some(json!({"type":"agent_plan","entries":entries}))
}

pub(crate) async fn activity(
    tx: &mpsc::Sender<Value>,
    chunk: Option<Value>,
) -> Result<(), &'static str> {
    if let Some(chunk) = chunk {
        tx.send(chunk).await.map_err(|_| STOPPED)?;
    }
    Ok(())
}

pub(crate) async fn reject_request(
    input: &mut ChildStdin,
    frame: &Value,
) -> Result<(), &'static str> {
    match refusal(frame) {
        Some(reply) => send(input, reply).await,
        None => Ok(()),
    }
}

/// The reply that turns down the agent's request in `frame`. A notification gets none.
pub(crate) fn refusal(frame: &Value) -> Option<Value> {
    let method = frame["method"].as_str()?;
    let id = &frame["id"];
    if id.is_null() {
        return None;
    }
    Some(if method == "item/permissions/requestApproval" {
        // Codex asks for wider permissions with a request of its own shape: granting none, for this
        // turn only, is its refusal. A `decision` here is not an answer Codex can read.
        json!({"id":id,"result":{"permissions":{},"scope":"turn"}})
    } else if method.ends_with("/requestApproval") {
        json!({"id":id,"result":{"decision":"decline"}})
    } else {
        json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Mini does not provide this host method."}})
    })
}

/// Runs `turn` in the registered agent `account`. An ACP agent is kept in `kept` for the next turn of
/// the same conversation.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn run(
    kept: &Sessions,
    account: &str,
    registration: Registration,
    model: &str,
    turn: &LocalTurn,
    tx: &mpsc::Sender<Value>,
    permit: Option<Permit>,
    accounts: &[Vec<String>],
) -> TurnResult {
    registration.validate()?;
    let (budget, late) = match &turn.project {
        None => (TURN_LIMIT, "The runtime did not complete the turn within three minutes."),
        // Pi is started without tools, so it could not read the folder.
        Some(_) if registration.protocol() == Protocol::Pi => return Err("Pi has no tools in Mini, so it cannot work in a project folder. Choose another agent for this chat."),
        Some(_) => (PROJECT_TURN_LIMIT, "The agent did not finish within 30 minutes. What it changed is still in the project folder."),
    };
    let limit = TurnLimit::new(budget);
    let asker = Asker {
        limit: &limit,
        permit: permit.as_ref(),
        tx,
        process: Default::default(),
    };
    // The agents this turn starts belong to the host whose sessions keep them, and end with its shutdown.
    let work = kept_turn(kept, account, &registration, model, accounts, turn, tx, &asker);
    tokio::select! {
        result = proc_guard::on_behalf(HostKey::of(kept), work) => result,
        _ = limit.spent() => Err(late),
    }
}

/// Puts an agent's permission request in front of the person, with the turn's clock stopped meanwhile.
pub(crate) struct Asker<'a> {
    limit: &'a TurnLimit,
    /// `None` when the turn has nobody to ask: every request then goes unanswered.
    permit: Option<&'a Permit>,
    /// Where the turn's output goes. Once it is closed the turn was stopped and nobody waits for an answer.
    tx: &'a mpsc::Sender<Value>,
    /// The agent process the turn runs in, and the folder it was started in, once there is one.
    process: std::sync::Mutex<Option<(crate::harness::ProcessId, String)>>,
}

impl Asker<'_> {
    /// The turn runs in agent process `process`, started in `cwd`.
    fn runs_in(&self, process: crate::harness::ProcessId, cwd: String) {
        *self.process.lock().unwrap() = Some((process, cwd));
    }

    /// Asks the person about request `id`. `None` when the agent stopped waiting for the answer meanwhile, so none is sent:
    /// the card is taken down. What the agent says in that time stays in `output`.
    pub(crate) async fn ask(&self, mut ask: PermissionAsk, id: &Value, output: &mut Frames) -> Option<Permission> {
        let Some(permit) = self.permit else {
            return Some(Permission::Unanswered);
        };
        // Taken back before its turn to be asked came.
        if output.ahead.iter().any(|frame| settles(frame, id)) {
            return None;
        }
        // The run hears that the person is asked, so it does not take the silence for a stuck agent.
        let _ = self.tx.send(json!({"type":"agent_asks"})).await;
        if let Some((process, cwd)) = self.process.lock().unwrap().clone() {
            ask.process = Some(process);
            ask.cwd.get_or_insert(cwd);
        }
        let answered = async {
            tokio::select! {
                answer = permit(ask) => Some(answer),
                _ = self.tx.closed() => Some(Permission::Unanswered),
                _ = output.moot(id) => None,
            }
        };
        self.limit.paused(answered).await
    }
}

/// The title and kind an agent gave each of its tool calls this turn, by call id. A permission request
/// may name only the id, so this is where the person's question gets its wording.
pub(crate) type ToolLabels = HashMap<String, (String, String)>;

pub(crate) fn remember_tool(labels: &mut ToolLabels, chunk: &Value) {
    let Some(id) = chunk["id"].as_str() else {
        return;
    };
    let label = labels.entry(id.to_string()).or_default();
    if let Some(title) = chunk["title"].as_str() {
        label.0 = title.to_string();
    }
    if let Some(kind) = chunk["kind"].as_str() {
        label.1 = kind.to_string();
    }
}

fn permission_ask(params: &Value, labels: &ToolLabels) -> PermissionAsk {
    let call = &params["toolCall"];
    let known = call["toolCallId"].as_str().and_then(|id| labels.get(id));
    let said = |key: &str| {
        call[key]
            .as_str()
            .filter(|text| !text.is_empty())
            .map(|text| clip(text, ACTIVITY_LABEL_CHARS))
    };
    PermissionAsk {
        title: said("title")
            .or_else(|| known.map(|label| label.0.clone()))
            .unwrap_or_default(),
        kind: said("kind")
            .or_else(|| known.map(|label| label.1.clone()))
            .unwrap_or_default(),
        offered: params["options"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|option| option["name"].as_str())
            .take(PERMISSION_CHOICES)
            .map(|name| clip(name, ACTIVITY_LABEL_CHARS))
            .collect(),
        // ACP names no tool and sends no input; an `allow_always` covers what the agent decides, so it is named by kind.
        lasting: params["options"]
            .as_array()
            .is_some_and(|options| options.iter().any(|option| option["kind"] == "allow_always"))
            .then(|| said("kind").or_else(|| known.map(|label| label.1.clone())).filter(|k| !k.is_empty()).unwrap_or_else(|| "tool".into())),
        ..PermissionAsk::default()
    }
}

/// The agent's option that carries the person's answer. It never allows more than they chose: with
/// no matching option the request is answered `cancelled`, which an agent takes as "do not run it".
fn chosen_option(options: &Value, answer: Permission) -> Option<&str> {
    let kinds: &[&str] = match answer {
        Permission::Once => &["allow_once"],
        Permission::Lasting => &["allow_always", "allow_once"],
        Permission::Refused => &["reject_once"],
        Permission::Unanswered => &[],
    };
    let options = options.as_array()?;
    kinds
        .iter()
        .find_map(|kind| options.iter().find(|option| option["kind"] == *kind))
        .and_then(|option| option["optionId"].as_str())
}

/// Answers a request the agent made of Mini. A permission request goes to the person; every other
/// host method is refused, because Mini lends the agent no files or terminals.
async fn answer_request(
    input: &mut ChildStdin,
    output: &mut Frames,
    frame: &Value,
    asker: &Asker<'_>,
    labels: &ToolLabels,
) -> Result<(), &'static str> {
    if frame["method"] != "session/request_permission" || frame["id"].is_null() {
        return reject_request(input, frame).await;
    }
    let params = &frame["params"];
    let options = &params["options"];
    // With no option that allows the call, no answer could let it run, so the person is not asked.
    let answer = if chosen_option(options, Permission::Lasting).is_some() {
        asker.ask(permission_ask(params, labels), &frame["id"], output).await
    } else {
        Some(Permission::Refused)
    };
    let Some(answer) = answer else {
        return Ok(());
    };
    let outcome = match chosen_option(options, answer) {
        Some(id) => json!({"outcome":"selected","optionId":id}),
        None => json!({"outcome":"cancelled"}),
    };
    send(input, permission_reply(frame, outcome)).await
}

fn permission_reply(request: &Value, outcome: Value) -> Value {
    json!({"jsonrpc":"2.0","id":request["id"],"result":{"outcome":outcome}})
}

fn workdir() -> Result<TempDir, &'static str> {
    tempfile::Builder::new()
        .prefix("mini-model-")
        .tempdir()
        .map_err(|_| "Could not create the runtime working directory.")
}

/// Starts the registered runtime in `cwd`.
fn start(
    registration: &Registration,
    protocol: Protocol,
    cwd: &Path,
    model: &str,
    edit: bool,
) -> Result<(Child, ProbeGroup, ChildStdin, Output, Tail), &'static str> {
    let mut command = registration.command();
    // Read to its end by `Tail`, so a talkative agent never fills the pipe and stalls.
    command.current_dir(cwd).stderr(std::process::Stdio::piped());
    // The agent leads its own process group, so the tools and helpers it starts end with it.
    proc_guard::lead_group(&mut command);
    match protocol {
        Protocol::Pi => crate::pi_runtime::configure(&mut command),
        Protocol::Claude => {
            crate::claude_runtime::configure_turn(&mut command, edit);
            if model != "default" {
                command.arg("--model").arg(model);
            }
        }
        Protocol::Codex | Protocol::Acp => {}
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Could not start the registered runtime. Check its executable and profile.")?;
    let group = proc_guard::track(child.id());
    let stderr = Tail::drain(&mut child);
    let input = child.stdin.take().ok_or("Could not open runtime input.")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Could not open runtime output.")?;
    let output = BufReader::new(stdout).take(OUTPUT_LIMIT);
    Ok((child, group, input, output, stderr))
}

/// A started agent with one open conversation. Its process group and working directory end with it.
pub(crate) struct Session {
    child: Child,
    /// Ends the agent's whole process tree when the session is dropped (a stopped, failed or ended conversation).
    _group: ProbeGroup,
    input: ChildStdin,
    output: Frames,
    /// What the agent wrote last on stderr, for the reason it failed.
    stderr: Tail,
    /// The id Codex gave the turn now running, which is what stopping it takes.
    running: Option<String>,
    /// The agent's reply so far in a turn it confirmed was stopped. `None` when the last turn
    /// was not stopped, or the agent did not confirm it.
    interrupted: Option<String>,
    /// The empty folder made for an agent with no project. `None` when it works in the person's project folder.
    _workdir: Option<TempDir>,
    /// The project folder the agent works in, if any.
    project: Option<LocalProject>,
    protocol: Protocol,
    /// The ACP session or Codex thread the turns belong to. Empty for Claude Code and Pi, which hold
    /// one conversation per process.
    id: String,
    /// The request id of the newest prompt. For ACP the reply that carries it ends the turn.
    prompt: u64,
    /// What Codex had counted when the turn began: it counts tokens for the whole thread.
    counted: Value,
    /// The folder the agent was started in.
    cwd: String,
    /// This process in the host's registry of agent processes; the lasting yeses it keeps end with it. Last, so they
    /// end after the process does.
    mark: crate::harness::Mark,
}

/// What a turn has heard from its agent so far.
#[derive(Default)]
pub(crate) struct Heard {
    /// What the agent called each of its tool calls, for a question it asks about one later.
    pub(crate) labels: ToolLabels,
    /// The agent's reply so far.
    pub(crate) said: String,
    /// The newest usage the agent reported, for the ones that report it before the turn ends.
    pub(crate) tokens: Value,
    /// Whether an ACP agent started a step since its last words.
    pub(crate) worked: bool,
    /// Whether the newest reply ended in an error, which the agent may still put right by itself.
    pub(crate) failed: bool,
}

impl Heard {
    /// Passes on a piece of the reply and keeps it.
    pub(crate) async fn say(
        &mut self,
        tx: &mpsc::Sender<Value>,
        text: &Value,
    ) -> Result<(), &'static str> {
        self.said.push_str(text.as_str().unwrap_or_default());
        delta(tx, "text", text).await
    }
}

/// Opens an ACP session on `model` and returns its id.
async fn acp_open(
    input: &mut ChildStdin,
    output: &mut Output,
    cwd: &Path,
    model: &str,
) -> Result<String, &'static str> {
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
    let id = session["sessionId"]
        .as_str()
        .ok_or("The agent did not return a session ID.")?
        .to_owned();
    if model != "default" {
        if let Some(option) = session["configOptions"]
            .as_array()
            .and_then(|options| options.iter().find(|option| option["category"] == "model"))
        {
            if option["currentValue"] != model {
                let config = option["id"]
                    .as_str()
                    .ok_or("The ACP model selector has no ID.")?;
                rpc(
                    input,
                    output,
                    3,
                    "session/set_config_option",
                    json!({"sessionId":id,"configId":config,"value":model}),
                )
                .await?;
            }
        } else if session["models"]["currentModelId"] != model {
            rpc(
                input,
                output,
                3,
                "session/set_model",
                json!({"sessionId":id,"modelId":model}),
            )
            .await?;
        }
    }
    Ok(id)
}

impl Session {
    /// Starts the agent `account` and opens its conversation on `model`. The process is registered in `kept`'s harness
    /// registry for as long as it runs.
    async fn open(
        kept: &Sessions,
        account: &str,
        registration: &Registration,
        model: &str,
        accounts: &[Vec<String>],
        project: Option<&LocalProject>,
    ) -> Result<Self, &'static str> {
        let protocol = registration.protocol();
        let workdir = if project.is_none() { Some(workdir()?) } else { None };
        let cwd = match (&workdir, project) {
            (Some(own), _) => own.path(),
            (None, Some(project)) => project.folder.as_path(),
            (None, None) => return Err("Could not create the runtime working directory."),
        };
        let (mut child, group, mut input, mut output, mut stderr) =
            start(registration, protocol, cwd, model, project.is_some_and(|p| p.edit))?;
        let mark = kept.harness().started(account, &registration.name, crate::harness::harness_of(protocol));
        let opened = match protocol {
            Protocol::Acp => acp_open(&mut input, &mut output, cwd, model).await,
            Protocol::Codex => {
                crate::codex_runtime::open(&mut input, &mut output, cwd, model).await
            }
            Protocol::Claude => crate::claude_runtime::open(&mut input, &mut output, accounts)
                .await
                .map(|()| String::new()),
            Protocol::Pi => crate::pi_runtime::open(&mut input, &mut output, model)
                .await
                .map(|()| String::new()),
        };
        let id = match opened {
            Ok(id) => id,
            // The account is not approved: the process is still running, so there is no exit to wait for. It ends with
            // `child` and `group` as this returns, before any prompt was sent.
            Err(error) if crate::claude_runtime::is_account_refusal(error) => return Err(error),
            // An agent that cannot start (signed out, a CLI too old for these options) exits here.
            Err(error) => return Err(stderr.why(&mut child, error).await),
        };
        Ok(Self {
            child,
            _group: group,
            input,
            output: Frames::of(output),
            stderr,
            running: None,
            interrupted: None,
            cwd: cwd.display().to_string(),
            _workdir: workdir,
            project: project.cloned(),
            protocol,
            id,
            prompt: FIRST_PROMPT - 1,
            counted: Value::Null,
            mark,
        })
    }

    /// This agent process in the host's registry.
    pub(crate) fn process(&self) -> crate::harness::ProcessId {
        self.mark.id()
    }

    /// Whether the agent's process is still there.
    pub(crate) fn running(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    /// The reason to give for a turn that failed with `error`. A stopped turn did not fail.
    async fn why(&mut self, error: &'static str) -> &'static str {
        if error == STOPPED {
            return error;
        }
        self.stderr.why(&mut self.child, error).await
    }

    /// Reads what a kept agent wrote since its last turn (a background command that ended, say), so the next turn does not
    /// take it for its own reply. A question it asked meanwhile is refused. `false` when the agent is gone.
    async fn catch_up(&mut self) -> bool {
        while let Some(frame) = poll_immediate(self.output.next()).await {
            let Ok(frame) = frame else { return false };
            let reply = match self.protocol {
                Protocol::Acp if frame["method"] == "session/request_permission" && !frame["id"].is_null() => {
                    Some(permission_reply(&frame, json!({"outcome":"cancelled"})))
                }
                Protocol::Claude => crate::claude_runtime::refusal(&frame),
                _ => refusal(&frame),
            };
            if let Some(reply) = reply {
                if send(&mut self.input, reply).await.is_err() {
                    return false;
                }
            }
        }
        true
    }

    /// Sends the agent `text` as the conversation's next prompt.
    async fn ask(&mut self, text: &str) -> Result<(), &'static str> {
        self.prompt += 1;
        // The limit is for one turn, and a kept agent has more than one.
        self.output.lines.set_limit(if self.project.is_some() { PROJECT_OUTPUT_LIMIT } else { OUTPUT_LIMIT });
        let prompt = match self.protocol {
            Protocol::Acp => {
                json!({"jsonrpc":"2.0","id":self.prompt,"method":"session/prompt","params":{
                    "sessionId":self.id,"prompt":[{"type":"text","text":text}]
                }})
            }
            Protocol::Claude => crate::claude_runtime::prompt(text),
            Protocol::Codex => crate::codex_runtime::prompt(self.prompt, &self.id, text, self.project.as_ref().is_some_and(|p| p.edit)),
            Protocol::Pi => crate::pi_runtime::prompt(text),
        };
        send(&mut self.input, prompt).await
    }

    /// Passes on what the agent does until it answers the prompt. `Ok` is the finished turn and the
    /// agent's reply.
    async fn hear(
        &mut self,
        tx: &mpsc::Sender<Value>,
        asker: &Asker<'_>,
    ) -> Result<(Value, String), &'static str> {
        let mut heard = Heard::default();
        self.running = None;
        self.interrupted = None;
        loop {
            let frame = tokio::select! {
                frame = self.output.next() => frame?,
                _ = tx.closed() => return Err(self.wind_down(heard.said).await),
            };
            if self.protocol == Protocol::Codex && self.running.is_none() {
                self.running = crate::codex_runtime::started(&frame, self.prompt, &self.id);
            }
            match self.frame(&frame, tx, asker, &mut heard).await {
                Ok(Some(done)) => return Ok((done, heard.said)),
                // Whatever the frame came to, a stopped turn has nobody left to pass it on to.
                _ if tx.is_closed() => return Err(self.wind_down(heard.said).await),
                Ok(None) => {}
                Err(error) => return Err(error),
            }
        }
    }

    /// Handles one frame of the running prompt. `Some` is the finished turn.
    async fn frame(
        &mut self,
        frame: &Value,
        tx: &mpsc::Sender<Value>,
        asker: &Asker<'_>,
        heard: &mut Heard,
    ) -> Result<Option<Value>, &'static str> {
        let input = &mut self.input;
        match self.protocol {
            Protocol::Acp => self.acp_frame(frame, tx, asker, heard).await,
            Protocol::Claude => crate::claude_runtime::frame(input, &mut self.output, frame, tx, asker, heard).await,
            Protocol::Codex => {
                let counted = &mut self.counted;
                crate::codex_runtime::frame(input, &mut self.output, frame, self.prompt, &self.id, counted, tx, asker, heard)
                    .await
            }
            Protocol::Pi => crate::pi_runtime::frame(frame, tx, heard).await,
        }
    }

    /// Handles one frame of an ACP prompt.
    async fn acp_frame(
        &mut self,
        frame: &Value,
        tx: &mpsc::Sender<Value>,
        asker: &Asker<'_>,
        heard: &mut Heard,
    ) -> Result<Option<Value>, &'static str> {
        if frame["id"] == self.prompt && frame.get("method").is_none() {
            let stop = frame["result"]["stopReason"].as_str().ok_or_else(|| {
                agent_failure::reason(frame["error"]["message"].as_str().unwrap_or_default())
                    .unwrap_or("The agent rejected the prompt. Check sign-in and model access.")
            })?;
            if stop == "cancelled" || stop == "refusal" {
                return Err("The agent cancelled or refused the prompt.");
            }
            return Ok(Some(done(stop, usage(&frame["result"]["usage"]))));
        }
        if frame["method"] != "session/update" || frame["params"]["sessionId"] != self.id.as_str() {
            answer_request(&mut self.input, &mut self.output, frame, asker, &heard.labels).await?;
            return Ok(None);
        }
        let update = &frame["params"]["update"];
        let content = &update["content"];
        let said = (content["type"] == "text").then(|| &content["text"]);
        match (update["sessionUpdate"].as_str(), said) {
            (Some("agent_message_chunk"), Some(text)) => {
                // Words after a step start a new paragraph of the reply. ACP does not say where one ends.
                if std::mem::take(&mut heard.worked) && !heard.said.is_empty() {
                    let own = heard.said.ends_with('\n') || text.as_str().is_some_and(|text| text.starts_with('\n'));
                    if !own {
                        heard.say(tx, &"\n\n".into()).await?;
                    }
                }
                heard.say(tx, text).await?
            }
            (Some("agent_thought_chunk"), Some(text)) => delta(tx, "thinking", text).await?,
            (Some(step @ ("tool_call" | "tool_call_update")), _) => {
                heard.worked |= step == "tool_call";
                let chunk = tool_activity(update);
                if let Some(chunk) = &chunk {
                    remember_tool(&mut heard.labels, chunk);
                }
                activity(tx, chunk).await?
            }
            (Some("plan"), _) => activity(tx, plan_activity(update)).await?,
            _ => {}
        }
        Ok(None)
    }

    /// Tells the agent its turn was stopped, in its own protocol, and waits for it to say the turn
    /// has ended. An agent that says so has stopped its own work and is whole, so it can be kept:
    /// `interrupted` then holds `said`, its reply so far. One that does not say so in time is not
    /// kept, and its process ends when the turn is dropped.
    async fn wind_down(&mut self, said: String) -> &'static str {
        let interrupt = match self.protocol {
            Protocol::Acp => Some(
                json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":self.id}}),
            ),
            Protocol::Claude => Some(crate::claude_runtime::interrupt()),
            // Codex stops a turn by its id, which it gives once the turn has started.
            Protocol::Codex => self
                .running
                .as_deref()
                .map(|turn| crate::codex_runtime::interrupt(&self.id, turn)),
            Protocol::Pi => Some(crate::pi_runtime::abort()),
        };
        let Some(interrupt) = interrupt else {
            return STOPPED;
        };
        if send(&mut self.input, interrupt).await.is_ok()
            && tokio::time::timeout(STOP_CONFIRM, self.settle()).await == Ok(true)
        {
            self.interrupted = Some(said);
        }
        STOPPED
    }

    /// Reads on until the agent says the stopped turn has ended, which is `true`. Whatever it still
    /// asks for in that time is refused, so it is not left waiting on an answer nobody will give.
    async fn settle(&mut self) -> bool {
        while let Ok(frame) = self.output.next().await {
            let reply = match self.protocol {
                Protocol::Acp => {
                    if frame["id"] == self.prompt && frame.get("method").is_none() {
                        return true;
                    }
                    let asks = frame["method"] == "session/request_permission";
                    if asks && !frame["id"].is_null() {
                        Some(permission_reply(&frame, json!({"outcome":"cancelled"})))
                    } else {
                        refusal(&frame)
                    }
                }
                Protocol::Claude => {
                    if frame["type"] == "result" {
                        return true;
                    }
                    crate::claude_runtime::refusal(&frame)
                }
                Protocol::Codex => {
                    if frame["method"] == "turn/completed" && !crate::codex_runtime::of_another_thread(&frame, &self.id) {
                        return true;
                    }
                    refusal(&frame)
                }
                Protocol::Pi => {
                    if crate::pi_runtime::ended(&frame) {
                        return true;
                    }
                    None
                }
            };
            if let Some(reply) = reply {
                if send(&mut self.input, reply).await.is_err() {
                    return false;
                }
            }
        }
        false
    }
}

/// What `work` comes to, unless the person stops the turn first. An agent that starts, or that does not take its prompt in,
/// has nothing to wind down: dropping it ends it.
async fn unless_stopped<T>(tx: &mpsc::Sender<Value>, work: impl Future<Output = T>) -> Result<T, &'static str> {
    tokio::select! {
        out = work => Ok(out),
        _ = tx.closed() => Err(STOPPED),
    }
}

/// One turn in an agent. With a named conversation the agent is kept for the next turn, and an agent
/// kept from the last one is sent only what is new: it already has the rest, with what it read and did
/// then. So a later turn starts no process, and the agent's own provider cache still holds.
#[allow(clippy::too_many_arguments)]
async fn kept_turn(
    kept: &Sessions,
    account: &str,
    registration: &Registration,
    model: &str,
    accounts: &[Vec<String>],
    turn: &LocalTurn,
    tx: &mpsc::Sender<Value>,
    asker: &Asker<'_>,
) -> TurnResult {
    let thread = turn
        .conversation
        .as_ref()
        .map(|name| (account.to_owned(), name.clone()));
    // A kept agent is taken up again only under the same rules: one started before an organization limited Claude
    // accounts, or under another list, is ended and a new one is opened and checked.
    // The same goes for the project folder and what may be changed in it without asking.
    let project = turn.project.as_ref();
    let started = json!({"model":model,"as":registration,"accounts":accounts,"project":project.map(|p| (&p.folder, p.edit))}).to_string();
    let mut resumed = None;
    if let Some(thread) = &thread {
        if let Some((mut session, news)) = kept.resume(thread, &started, &turn.messages) {
            // A kept agent that no longer takes input is replaced by a new one.
            let taken = async { session.catch_up().await && session.ask(&news).await.is_ok() };
            if unless_stopped(tx, taken).await? {
                resumed = Some(session);
            }
        }
    }
    let mut session = match resumed {
        Some(session) => session,
        None => {
            let opened = Session::open(kept, account, registration, model, accounts, project);
            // Opening is no work in the folder: a project's longer time is not for it.
            let opened = unless_stopped(tx, tokio::time::timeout(TURN_LIMIT, opened)).await?;
            let mut session = opened.map_err(|_| NOT_STARTED)??;
            let asked = match project {
                Some(_) => crate::agent_project::briefed(&turn.prompt),
                None => turn.prompt.clone(),
            };
            if let Err(error) = unless_stopped(tx, session.ask(&asked)).await? {
                return Err(session.why(error).await);
            }
            session
        }
    };
    asker.runs_in(session.process(), session.cwd.clone());
    // So does a turn the person ended by striking a lasting yes the agent keeps (TRUST-SPEC.md 6.5): it drops the
    // session, which ends the agent.
    let struck = kept.harness().ended_now(session.process());
    let heard = tokio::select! {
        heard = session.hear(tx, asker) => heard,
        _ = struck => return Err(crate::harness::STRUCK),
    };
    let (done, reply) = match heard {
        Ok(heard) => heard,
        Err(error) => {
            // An agent that confirmed the stop still holds the conversation, with what it had
            // said by then. It is taken up again only if the next turn carries on from exactly
            // that. One with nothing said has no place to carry on from.
            match (thread, session.interrupted.take()) {
                (Some(thread), Some(said)) if !said.trim().is_empty() => {
                    let place = Place::after(&turn.messages, &said);
                    kept.keep(thread, session, started, place);
                    return Err(error);
                }
                // A turn that failed, or whose stop the agent did not confirm, drops the session
                // here, which ends the agent.
                _ => return Err(session.why(error).await),
            }
        }
    };
    if let Some(thread) = thread {
        kept.keep(
            thread,
            session,
            started,
            Place::after(&turn.messages, &reply),
        );
    }
    Ok(done)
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

#[cfg(test)]
mod faults;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_refused_request_is_answered_in_the_shape_its_method_reads() {
        let asked = |method: &str| refusal(&json!({"id":7,"method":method})).unwrap();
        assert_eq!(
            asked("item/permissions/requestApproval")["result"],
            json!({"permissions":{},"scope":"turn"})
        );
        assert_eq!(
            asked("item/commandExecution/requestApproval")["result"],
            json!({"decision":"decline"})
        );
        assert_eq!(asked("fs/read_text_file")["error"]["code"], -32601);
        assert_eq!(refusal(&json!({"method":"turn/started"})), None);
    }

    fn offered(kinds: &[&str]) -> Value {
        Value::Array(
            kinds
                .iter()
                .map(|kind| json!({"optionId": format!("id-{kind}"), "kind": kind}))
                .collect(),
        )
    }

    #[test]
    fn the_agents_option_never_allows_more_than_the_person_chose() {
        let all = offered(&["allow_always", "allow_once", "reject_always", "reject_once"]);
        assert_eq!(chosen_option(&all, Permission::Once), Some("id-allow_once"));
        assert_eq!(
            chosen_option(&all, Permission::Lasting),
            Some("id-allow_always")
        );
        assert_eq!(
            chosen_option(&all, Permission::Refused),
            Some("id-reject_once")
        );
        assert_eq!(chosen_option(&all, Permission::Unanswered), None);

        // "Once" is never widened to the agent's lasting option; a lasting answer may be narrowed.
        assert_eq!(
            chosen_option(&offered(&["allow_always", "reject_once"]), Permission::Once),
            None
        );
        assert_eq!(
            chosen_option(&offered(&["allow_once"]), Permission::Lasting),
            Some("id-allow_once")
        );
        // One refusal is never turned into the agent's standing refusal.
        assert_eq!(
            chosen_option(
                &offered(&["allow_once", "reject_always"]),
                Permission::Refused
            ),
            None
        );
        assert_eq!(chosen_option(&Value::Null, Permission::Once), None);
    }

    #[test]
    fn a_permission_request_is_worded_from_the_call_it_names() {
        let mut labels = ToolLabels::new();
        remember_tool(
            &mut labels,
            &json!({"type":"agent_tool","id":"c1","title":"Run tests","kind":"execute"}),
        );
        remember_tool(
            &mut labels,
            &json!({"type":"agent_tool","id":"c1","status":"in_progress"}),
        );

        let by_id = permission_ask(
            &json!({"toolCall":{"toolCallId":"c1"},"options":[{"name":"Yes"},{"name":"No"}]}),
            &labels,
        );
        assert_eq!(
            (by_id.title.as_str(), by_id.kind.as_str()),
            ("Run tests", "execute")
        );
        assert_eq!(by_id.offered, ["Yes", "No"]);

        let restated = permission_ask(
            &json!({"toolCall":{"toolCallId":"c1","title":"Run cargo test","kind":""}}),
            &labels,
        );
        assert_eq!(
            (restated.title.as_str(), restated.kind.as_str()),
            ("Run cargo test", "execute")
        );

        let unknown = permission_ask(&json!({"toolCall":{"toolCallId":"c7"}}), &labels);
        assert!(unknown.title.is_empty() && unknown.kind.is_empty() && unknown.offered.is_empty());
    }

    #[tokio::test]
    async fn the_turn_clock_stops_while_the_person_decides() {
        let nap = |ms| tokio::time::sleep(Duration::from_millis(ms));

        // The wait is longer than the whole budget, and the turn still finishes.
        let limit = TurnLimit::new(Duration::from_millis(80));
        let turn = async {
            limit.paused(nap(250)).await;
            "finished"
        };
        let outcome =
            tokio::select! { outcome = turn => outcome, _ = limit.spent() => "out of time" };
        assert_eq!(outcome, "finished");

        // Once the person has answered, only what was left of the budget remains.
        let limit = TurnLimit::new(Duration::from_millis(80));
        let turn = async {
            limit.paused(nap(120)).await;
            nap(2_000).await;
            "finished"
        };
        let outcome =
            tokio::select! { outcome = turn => outcome, _ = limit.spent() => "out of time" };
        assert_eq!(outcome, "out of time");
    }

    /// An agent that takes the prompt, says a word and never ends its turn. Once it has the prompt the clock jumps to the next
    /// thing due (not before: starting has a limit of its own, which would be the next thing due).
    #[cfg(unix)]
    #[tokio::test]
    async fn a_turn_in_a_project_folder_gets_thirty_minutes_and_any_other_three() {
        let dir = tempfile::tempdir().unwrap();
        let script = r#"while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}' ;;
    *'"session/new"'*) printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s1"}}' ;;
    *'"session/prompt"'*) printf '%s\n' '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"hm"}}}}' ;;
  esac
done"#;
        let registration = || Registration {
            name: "Fake".into(),
            command: "/bin/sh".into(),
            args: vec!["-c".into(), script.into()],
            profile: None,
            allow_turns: true,
        };
        let project = LocalProject { folder: dir.path().to_path_buf(), edit: true };
        for (project, minutes) in [(None, 3), (Some(project), 30)] {
            let turn = LocalTurn { prompt: "hello".into(), project, ..LocalTurn::default() };
            let (tx, mut rx) = mpsc::channel(8);
            let began = Instant::now();
            let sessions = Sessions::default();
            let at_work = async {
                rx.recv().await;
                tokio::time::pause();
                rx
            };
            let (result, _rx) = tokio::join!(run(&sessions, "acct", registration(), "default", &turn, &tx, None, &[]), at_work);
            tokio::time::resume();
            let error = result.unwrap_err();
            assert_eq!(began.elapsed().as_secs() / 60, minutes, "{error}");
            assert!(error.contains(if minutes == 3 { "three minutes" } else { "30 minutes" }), "{error}");
        }
        assert!(dir.path().is_dir(), "the person's folder stays when the agent ends");
    }

    /// A stopped turn ends the agent's whole process tree: the fake runtime forks a `sleep 20` while it works on the
    /// prompt, and once the person stops the turn no descendant is left. Before, only the agent itself was killed.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_stopped_turn_leaves_none_of_the_agents_descendants() {
        use crate::acp_registration::proc_guard::tests::{alive, gone_within, read_pid};
        let dir = tempfile::tempdir().unwrap();
        let pid_file = dir.path().join("tool.pid");
        let script = r#"while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":1}}' ;;
    *'"session/new"'*) printf '%s\n' '{"jsonrpc":"2.0","id":2,"result":{"sessionId":"s1"}}' ;;
    *'"session/prompt"'*) /bin/sleep 20 >/dev/null 2>&1 & echo $! > "$1" ;;
  esac
done"#;
        let registration = Registration {
            name: "Fake".into(),
            command: "/bin/sh".into(),
            args: vec!["-c".into(), script.into(), "fake".into(), pid_file.display().to_string()],
            profile: None,
            allow_turns: true,
        };
        let kept = Sessions::default();
        let turn = LocalTurn { prompt: "hello".into(), ..LocalTurn::default() };
        let (tx, rx) = mpsc::channel(8);
        let stop = async {
            let pid = read_pid(&pid_file).await;
            drop(rx); // the person stops the turn
            pid
        };
        let (result, pid) = tokio::join!(run(&kept, "acct", registration, "default", &turn, &tx, None, &[]), stop);
        assert!(result.is_err(), "a stopped turn does not finish");
        tokio::time::sleep(Duration::from_millis(100)).await;
        eprintln!("agent descendants alive 100 ms after the stopped turn: {}", u8::from(alive(pid)));
        let gone = gone_within(pid, proc_guard::GRACE + Duration::from_secs(3)).await;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        assert!(gone, "the agent's tool outlived the stopped turn");
    }

    /// An agent that confirms the stop is kept: the conversation's next turn goes to the same
    /// process, which is sent only what is new. The fake agent records each start and each prompt.
    #[cfg(unix)]
    #[tokio::test]
    async fn an_agent_that_confirms_the_stop_carries_on_the_conversation() {
        let dir = tempfile::tempdir().unwrap();
        let log = dir.path().join("agent.log");
        let script = r#"echo started >> "$1"
n=0
while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$line" in
    *'"initialize"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":1}}\n' "$id" ;;
    *'"session/new"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"sessionId":"s1"}}\n' "$id" ;;
    *'"session/prompt"'*)
      prompt=$id; n=$((n+1)); printf '%s\n' "$line" >> "$1"
      printf '%s\n' '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"partial"}}}}'
      if [ "$n" -gt 1 ]; then printf '{"jsonrpc":"2.0","id":%s,"result":{"stopReason":"end_turn"}}\n' "$id"; fi ;;
    *'"session/cancel"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"stopReason":"cancelled"}}\n' "$prompt" ;;
  esac
done"#;
        let registration = || Registration {
            name: "Fake".into(),
            command: "/bin/sh".into(),
            args: vec!["-c".into(), script.into(), "fake".into(), log.display().to_string()],
            profile: None,
            allow_turns: true,
        };
        let kept = Sessions::default();
        let said =|role: &str, text: &str| (role.to_owned(), text.to_owned());

        let first = LocalTurn {
            prompt: "hello".into(),
            conversation: Some("c1".into()),
            messages: vec![said("user", "hello")],
            ..LocalTurn::default()
        };
        let (tx, mut rx) = mpsc::channel(8);
        let stop = async {
            rx.recv().await; // the agent has started its reply
            drop(rx); // the person stops the turn
        };
        let began = Instant::now();
        let (result, ()) =
            tokio::join!(run(&kept, "acct", registration(), "default", &first, &tx, None, &[]), stop);
        assert_eq!(result.unwrap_err(), STOPPED);
        assert!(began.elapsed() < STOP_CONFIRM, "a confirmed stop does not wait out the clock");

        let second = LocalTurn {
            prompt: "hello partial more".into(),
            conversation: Some("c1".into()),
            messages: vec![said("user", "hello"), said("assistant", "partial"), said("user", "more")],
            ..LocalTurn::default()
        };
        let (tx, _rx) = mpsc::channel(8);
        run(&kept, "acct", registration(), "default", &second, &tx, None, &[]).await.unwrap();

        let log = std::fs::read_to_string(&log).unwrap();
        let lines: Vec<&str> = log.lines().collect();
        assert_eq!(lines.iter().filter(|line| **line == "started").count(), 1, "{log}");
        assert_eq!(lines.len(), 3, "{log}");
        assert!(lines[2].contains("more") && !lines[2].contains("hello"), "{log}");
    }

    /// A fake `claude` (a script of that name with no arguments is what makes a registration speak Claude Code's
    /// protocol). It signs in as `email`, writes its process id to `pid`, logs each start in `log` and each prompt it
    /// receives in `prompts`, and answers every prompt.
    #[cfg(unix)]
    struct FakeClaude {
        dir: tempfile::TempDir,
    }

    #[cfg(unix)]
    impl FakeClaude {
        fn signed_in_as(email: &str) -> Self {
            use std::os::unix::fs::PermissionsExt;
            let dir = tempfile::tempdir().unwrap();
            let root = dir.path().display();
            let script = format!(
                r#"#!/bin/sh
echo $$ > "{root}/pid"
echo started >> "{root}/log"
while IFS= read -r line; do
  case "$line" in
    *'"initialize"'*) printf '%s\n' '{{"type":"control_response","response":{{"subtype":"success","request_id":"initialize","response":{{"models":[{{"value":"default"}}],"account":{{"email":"{email}","organization":"Acme Inc","subscriptionType":"team","apiProvider":"firstParty"}},"stored_login_organization_uuid":"9d1f3c1e-2b4a-4c6d-8e0f-123456789abc"}}}}}}' ;;
    *'"type":"user"'*) printf '%s\n' "$line" >> "{root}/prompts"
      printf '%s\n' '{{"type":"result","subtype":"success","result":"hello back","usage":{{}}}}' ;;
  esac
done
"#
            );
            let path = dir.path().join("claude");
            std::fs::write(&path, script).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
            Self { dir }
        }

        fn registration(&self) -> Registration {
            Registration {
                name: "Claude".into(),
                command: self.dir.path().join("claude").display().to_string(),
                args: Vec::new(),
                profile: None,
                allow_turns: true,
            }
        }

        fn lines(&self, file: &str) -> Vec<String> {
            std::fs::read_to_string(self.dir.path().join(file)).unwrap_or_default().lines().map(str::to_owned).collect()
        }

        fn pid(&self) -> i32 {
            self.lines("pid").first().and_then(|pid| pid.parse().ok()).expect("the fake started")
        }
    }

    #[cfg(unix)]
    fn accounts(lists: &[&[&str]]) -> Vec<Vec<String>> {
        lists.iter().map(|list| list.iter().map(|e| e.to_string()).collect()).collect()
    }

    #[cfg(unix)]
    async fn one_turn(
        kept: &Sessions,
        fake: &FakeClaude,
        rules: &[Vec<String>],
        turn: &LocalTurn,
    ) -> TurnResult {
        let (tx, _rx) = mpsc::channel(64);
        run(kept, "acct", fake.registration(), "default", turn, &tx, None, rules).await
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_claude_turn_for_an_unlisted_account_never_sends_the_prompt() {
        let fake = FakeClaude::signed_in_as("bo@evil.io");
        let kept = Sessions::default();
        let turn = LocalTurn { prompt: "secret plan".into(), ..LocalTurn::default() };
        let error = one_turn(&kept, &fake, &accounts(&[&["acme.com"]]), &turn).await.unwrap_err();
        assert_eq!(error, crate::claude_runtime::ACCOUNT_NOT_ALLOWED);
        assert!(!error.contains("evil.io"), "the sentence names no account");
        assert!(fake.lines("prompts").is_empty(), "nothing reached Claude: {:?}", fake.lines("prompts"));
        assert_eq!(fake.lines("log").len(), 1, "one start, no retry");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_claude_turn_for_a_listed_account_runs() {
        let fake = FakeClaude::signed_in_as("Ana@Acme.com");
        let kept = Sessions::default();
        let turn = LocalTurn { prompt: "hello".into(), ..LocalTurn::default() };
        let done = one_turn(&kept, &fake, &accounts(&[&["acme.com"], &["ana@acme.com", "beta.io"]]), &turn).await.unwrap();
        assert_eq!(done["stopReason"], "end_turn");
        assert_eq!(fake.lines("prompts").len(), 1);
        // With no rule the account is not even looked at.
        let other = FakeClaude::signed_in_as("bo@evil.io");
        one_turn(&kept, &other, &[], &turn).await.unwrap();
        assert_eq!(other.lines("prompts").len(), 1);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_refused_claude_start_leaves_no_process_behind() {
        use crate::acp_registration::proc_guard::tests::{gone_within, read_pid};
        let fake = FakeClaude::signed_in_as("bo@evil.io");
        let kept = Sessions::default();
        let turn = LocalTurn { prompt: "hello".into(), conversation: Some("c1".into()), ..LocalTurn::default() };
        let error = one_turn(&kept, &fake, &accounts(&[&["acme.com"]]), &turn).await.unwrap_err();
        assert_eq!(error, crate::claude_runtime::ACCOUNT_NOT_ALLOWED);
        let pid = read_pid(&fake.dir.path().join("pid")).await;
        assert_eq!(pid, fake.pid());
        let gone = gone_within(pid, proc_guard::GRACE + Duration::from_secs(3)).await;
        unsafe { libc::kill(pid, libc::SIGKILL) };
        assert!(gone, "the refused Claude process kept running");
        assert!(kept.harness().who(1).is_none(), "the process is not in the host's registry");
        assert!(kept.harness().lines().is_empty());
        // Nothing was kept for the conversation: the next turn starts a new one (and is checked again).
        let again = one_turn(&kept, &fake, &accounts(&[&["acme.com"]]), &turn).await.unwrap_err();
        assert_eq!(again, crate::claude_runtime::ACCOUNT_NOT_ALLOWED);
        assert_eq!(fake.lines("log").len(), 2);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn a_kept_claude_conversation_is_opened_again_when_the_rule_changes() {
        let fake = FakeClaude::signed_in_as("ana@acme.com");
        let kept = Sessions::default();
        let said = |role: &str, text: &str| (role.to_owned(), text.to_owned());
        let first = LocalTurn { prompt: "hello".into(), conversation: Some("c1".into()), messages: vec![said("user", "hello")], ..LocalTurn::default() };
        one_turn(&kept, &fake, &accounts(&[&["acme.com"]]), &first).await.unwrap();
        // The same conversation under the same rule carries on in the same process.
        let second = LocalTurn {
            prompt: "hello hello back more".into(),
            conversation: Some("c1".into()),
            messages: vec![said("user", "hello"), said("assistant", "hello back"), said("user", "more")],
            ..LocalTurn::default()
        };
        one_turn(&kept, &fake, &accounts(&[&["acme.com"]]), &second).await.unwrap();
        assert_eq!(fake.lines("log").len(), 1, "a kept process is not started again");
        // Another organization now limits accounts: the kept process is dropped and the new one is checked.
        let third = LocalTurn {
            prompt: "again".into(),
            conversation: Some("c1".into()),
            messages: vec![said("user", "hello"), said("assistant", "hello back"), said("user", "more"), said("assistant", "hello back"), said("user", "again")],
            ..LocalTurn::default()
        };
        let error = one_turn(&kept, &fake, &accounts(&[&["acme.com"], &["beta.io"]]), &third).await.unwrap_err();
        assert_eq!(error, crate::claude_runtime::ACCOUNT_NOT_ALLOWED);
        assert_eq!(fake.lines("log").len(), 2, "a new process was opened and checked");
        assert_eq!(fake.lines("prompts").len(), 2, "and it was sent nothing");
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn other_agents_are_not_asked_about_accounts() {
        let dir = tempfile::tempdir().unwrap();
        let script = r#"while IFS= read -r line; do
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$line" in
    *'"initialize"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"protocolVersion":1}}\n' "$id" ;;
    *'"session/new"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"sessionId":"s1"}}\n' "$id" ;;
    *'"session/prompt"'*) printf '{"jsonrpc":"2.0","id":%s,"result":{"stopReason":"end_turn"}}\n' "$id" ;;
  esac
done"#;
        let registration = Registration {
            name: "Fake".into(),
            command: "/bin/sh".into(),
            args: vec!["-c".into(), script.into(), "fake".into(), dir.path().display().to_string()],
            profile: None,
            allow_turns: true,
        };
        let (tx, _rx) = mpsc::channel(8);
        let turn = LocalTurn { prompt: "hello".into(), ..LocalTurn::default() };
        let rules = accounts(&[&["acme.com"]]);
        let done = run(&Sessions::default(), "acct", registration, "default", &turn, &tx, None, &rules).await;
        assert!(done.is_ok(), "{done:?}");
    }

    #[test]
    fn each_runtime_is_stopped_and_heard_in_its_own_words() {
        use crate::{claude_runtime, codex_runtime, pi_runtime};

        let stop = codex_runtime::interrupt("t1", "u1");
        assert_eq!(stop["method"], "turn/interrupt");
        assert_eq!(stop["params"], json!({"threadId":"t1","turnId":"u1"}));
        let answer = json!({"id":7,"result":{"turn":{"id":"u1"}}});
        assert_eq!(codex_runtime::started(&answer, 7, "t1").as_deref(), Some("u1"));
        assert_eq!(codex_runtime::started(&answer, 8, "t1"), None);
        let notice = json!({"method":"turn/started","params":{"turn":{"id":"u2"}}});
        assert_eq!(codex_runtime::started(&notice, 7, "t1").as_deref(), Some("u2"));

        assert_eq!(claude_runtime::interrupt()["request"]["subtype"], "interrupt");
        let ask = json!({"type":"control_request","request_id":"r1","request":{"subtype":"can_use_tool"}});
        let denied = claude_runtime::refusal(&ask).unwrap();
        assert_eq!(denied["response"]["request_id"], "r1");
        assert_eq!(denied["response"]["response"]["behavior"], "deny");
        assert_eq!(claude_runtime::refusal(&json!({"type":"assistant"})), None);

        assert_eq!(pi_runtime::abort(), json!({"type":"abort"}));
        assert!(pi_runtime::ended(&json!({"type":"agent_end"})));
        assert!(!pi_runtime::ended(&json!({"type":"message_update"})));
    }
}
