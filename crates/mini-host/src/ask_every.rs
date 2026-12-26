//! Actions that ask the person before every single run (`ActionDef.asks: "every-time"`, CONTRACT § 4.2).
//!
//! The person decides each run on what it will do, so three things are settled here and nowhere above:
//!
//! * **Who may ask.** Mini's own Agent, calling from its open view in a chat with the person there (`InvokeRequest.attended`).
//!   An outside agent, another app, a run with nobody watching (a schedule, a routine, a bot, a helper of the Agent) and a call
//!   an admin would answer are refused, and no question goes up. The person and the app's own view are not touched.
//! * **What is asked.** The app's worker describes the call ([`DESCRIBE_CALL`]): lists of plain words, the servers it goes to
//!   and a `plan`, everything that decides what will run. Nothing the agent wrote is on the card.
//! * **What the yes covers.** One run of exactly that plan. The approval is bound to the input and the plan, so a call whose
//!   plan has changed asks again; the run is given the plan to hold itself to, and its `net.fetch` reaches those servers only,
//!   redirects included (`env::host_env_with`).

use crate::card::{self, safe_text};
use crate::desktop_gate::clean;
use crate::dispatch::Verdict;
use crate::state::S;
use crate::{apps, dispatch, trust_model};
use mini_contract::card::{CardFacts, OfferId};
use mini_contract::{ActionDef, Actor, ApprovalRequest, Context, ErrorCode, Handler, InstalledApp, InvokeRequest, MiniError, MiniResult, RequestKind, ASKED_KEY, DESCRIBE_CALL};
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

/// The one app whose agent may ask.
const AGENT_APP: &str = mini_contract::app_ids::AGENT;
const DESCRIBE_TIMEOUT: Duration = Duration::from_secs(15);
/// The most lists, and lines in one, a card shows; the rest are counted.
const MAX_LISTS: usize = 6;
const MAX_LINES: usize = 12;
/// A call that reaches more servers than this is not one a person can judge at a glance.
pub const MAX_SERVERS: usize = 12;
const MAX_PLAN: usize = 8 * 1024 * 1024;

/// What the person is asked about, and what their yes is bound to.
pub struct Asked {
    title: String,
    what: String,
    lists: Vec<CardFacts>,
    notes: Vec<String>,
    /// The origins the call may reach, as `net.fetch` compares them.
    pub servers: Arc<Vec<String>>,
    plan: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Described {
    /// "Run “Orders”".
    title: String,
    /// "10 requests, 3 of them change data".
    #[serde(default)]
    what: String,
    #[serde(default)]
    lists: Vec<Listed>,
    #[serde(default)]
    notes: Vec<String>,
    #[serde(default)]
    servers: Vec<String>,
    plan: String,
}

#[derive(Deserialize)]
struct Listed {
    title: String,
    #[serde(default)]
    lines: Vec<String>,
    #[serde(default)]
    more: u64,
}

pub fn applies(def: &ActionDef) -> bool {
    def.asks.is_some()
}

/// A request that takes only Allow once or Don't allow, in Mini's own window, where the whole card shows.
pub fn once_only(r: &ApprovalRequest) -> bool {
    r.kind == RequestKind::Action && r.detail["everyTime"] == true
}

fn refused(message: String, reason: &str) -> MiniError {
    MiniError::forbidden(message).with_detail(json!({ "reason": reason }))
}

/// Why this caller may not even ask, if so. `None` for the person, for Mini and for the app itself, who are not asked.
fn refusal(state: &S, actor: &Actor, app: &InstalledApp, attended: bool) -> MiniResult<Option<MiniError>> {
    let name = &app.manifest.name;
    let no = |message: String, reason: &str| Ok(Some(refused(message, reason)));
    match actor {
        Actor::User | Actor::System => Ok(None),
        Actor::App { app_id } if app_id == &app.id => Ok(None),
        Actor::App { .. } => no(format!("Other apps cannot do this yet. Open {name} to do it."), "every_time_other_app"),
        Actor::External { .. } => no(format!("Agents outside Mini cannot do this. Ask the person to do it in {name}."), "every_time_outside"),
        Actor::Agent { app_id, .. } => {
            let own = app_id == AGENT_APP && apps::find_app(state, app_id)?.is_some_and(|a| apps::is_first_party(&a));
            if !own {
                return no(format!("Other apps cannot do this yet. Open {name} to do it."), "every_time_other_app");
            }
            if !attended {
                return no(format!("The person is asked before every run, so this only works in a chat they have open with Mini's Agent. Nobody may be there to answer here. They can do it themselves in {name}."), "every_time_unattended");
            }
            Ok(None)
        }
    }
}

/// `mini call` from a command that Mini's Agent runs (it says so itself: `MINI_RUN_BY_AGENT`, `mini-caps/src/process.rs`). It has the
/// person's own token, but the person allowed a command and was not asked about this run.
pub fn refuse_command(state: &S, req: &InvokeRequest) -> MiniResult<()> {
    let ctx = match &req.context { Some(c) => c.clone(), None => state.current_context()? };
    match dispatch::find_action(state, &ctx, &req.action) {
        Ok((app, def)) if applies(&def) => Err(refused(format!("The person is asked before every run, and a command cannot ask. In a chat, call the action itself, or ask them to do it in {}.", app.manifest.name), "every_time_command")),
        // Not found, or not one of these: the call goes on and is answered as any other.
        _ => Ok(()),
    }
}

/// Decide a call of an action that asks every time. `verdict` is what the rules, the mode and the organisation said: a block
/// stays a block, and nothing else of it counts. `routed`: an admin would answer, who is not the person.
#[allow(clippy::too_many_arguments)]
pub async fn gate(state: &S, actor: &Actor, app: &InstalledApp, def: &ActionDef, req: &InvokeRequest, ctx: &Context, verdict: Verdict, routed: bool) -> MiniResult<(Verdict, Option<Asked>)> {
    if req.input.get(ASKED_KEY).is_some() {
        return Err(MiniError::invalid(format!("{} does not take {ASKED_KEY}.", def.id)).with_detail(json!({ "reason": "undeclared_input", "key": ASKED_KEY })));
    }
    if let Some(e) = refusal(state, actor, app, req.attended)? {
        return Ok((Verdict::Deny(e), None));
    }
    if !matches!(actor, Actor::Agent { .. }) || matches!(verdict, Verdict::Deny(_)) {
        return Ok((verdict, None));
    }
    if routed {
        return Ok((Verdict::Deny(refused(format!("Your organisation answers for the agent here, and only you can allow this. Do it in {}.", app.manifest.name), "every_time_routed")), None));
    }
    Ok(match describe(state, app, def, &req.input, ctx).await {
        Ok(asked) => (Verdict::Ask, Some(asked)),
        Err(e) => (Verdict::Deny(e), None),
    })
}

/// Ask the app's worker what the call will do. The handler is added to this copy of the app only (as `migrateData` is), so it is
/// never one of the app's actions.
async fn describe(state: &S, app: &InstalledApp, def: &ActionDef, input: &Value, ctx: &Context) -> MiniResult<Asked> {
    let cannot = |why: &str| MiniError::internal(format!("{} could not say what this would do, so nothing was run.", app.manifest.name)).with_detail(json!({ "reason": "not_described", "why": why }));
    let Some(worker) = state.worker.clone().filter(|_| def.handler == Handler::Worker) else { return Err(cannot("no worker")) };
    apps::migrate::check_open(state, app)?;
    let mut target = app.clone();
    let actions = &mut Arc::make_mut(&mut target.manifest).actions;
    actions.retain(|a| a.id != DESCRIBE_CALL);
    actions.push(ActionDef { id: DESCRIBE_CALL.into(), asks: None, reads: None, card: None, preview: None, timeout_ms: Some(DESCRIBE_TIMEOUT.as_millis() as u64), ..def.clone() });
    let ask = json!({ "action": def.id, "input": input });
    let call = worker.run(target, DESCRIBE_CALL.into(), ask, Actor::App { app_id: app.id.clone() }, ctx.clone(), None, crate::env::host_env(state));
    let said = tokio::time::timeout(DESCRIBE_TIMEOUT, call).await.map_err(|_| cannot("too slow"))??;
    let d: Described = serde_json::from_value(said).map_err(|_| cannot("not a description"))?;
    asked_from(d).map_err(|why| cannot(&why))
}

/// One line of a card: no line breaks, nothing that reorders or hides text, nothing that looks like a key.
fn line(text: &str, max: usize) -> String {
    trust_model::middle_ellipsis(&safe_text(&clean(text)), max)
}

fn asked_from(d: Described) -> Result<Asked, String> {
    let title = line(&d.title, 60);
    if title.is_empty() || d.plan.is_empty() || d.plan.len() > MAX_PLAN {
        return Err("no title or plan".into());
    }
    if d.lists.len() >= MAX_LISTS || d.notes.len() > MAX_LISTS {
        return Err("too many lists".into());
    }
    let mut lists: Vec<CardFacts> = Vec::new();
    for l in d.lists {
        let more = l.more + l.lines.len().saturating_sub(MAX_LINES) as u64;
        lists.push(CardFacts { title: line(&l.title, 80), lines: l.lines.iter().take(MAX_LINES).map(|x| line(x, 80)).collect(), more: (more > 0).then_some(more) });
    }
    let mut servers: Vec<String> = Vec::new();
    let mut names: Vec<String> = Vec::new();
    for s in &d.servers {
        // Read by the host with the reader `net.fetch` uses, so the name on the card is the one that is reached.
        let (origin, name) = mini_caps::net::origin_of(s).ok_or("a server that cannot be read")?;
        if !servers.contains(&origin) {
            servers.push(origin);
            names.push(name);
        }
    }
    if servers.len() > MAX_SERVERS {
        return Err("too many servers".into());
    }
    if !names.is_empty() {
        lists.push(CardFacts { title: if names.len() == 1 { "Goes to 1 server".into() } else { format!("Goes to {} servers", names.len()) }, lines: names, more: None });
    }
    Ok(Asked { title, what: line(&d.what, 60), lists, notes: d.notes.iter().map(|n| line_long(n)).collect(), servers: Arc::new(servers), plan: d.plan })
}

/// A sentence under the lists: cleaned like a line, a little longer.
fn line_long(text: &str) -> String {
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let kept: String = flat.chars().filter(|c| !c.is_control() && !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')).collect();
    trust_model::middle_ellipsis(&safe_text(&kept), 240)
}

impl Asked {
    /// What the approval is bound to: the input as it was sent and the plan the person was shown.
    pub fn hash(&self, input: &Value) -> String {
        dispatch::input_hash(&json!({ "input": input, "plan": self.plan }))
    }

    /// The input the allowed run gets: the call's own and the plan it must keep to.
    pub fn input_for_run(&self, input: &Value) -> Value {
        let mut out = if input.is_object() { input.clone() } else { json!({}) };
        out[ASKED_KEY] = json!({ "plan": self.plan });
        out
    }

    /// The request in the app's words. The agent's own input is left out: nothing it wrote is in front of the person.
    pub fn mark(&self, r: &mut ApprovalRequest) {
        r.detail["everyTime"] = json!(true);
        r.detail["input"] = json!({});
        for k in ["where", "whereKind", "bind"] {
            if let Some(m) = r.detail.as_object_mut() {
                m.remove(k);
            }
        }
        let mut words = self.title.chars();
        let first = words.next().map(|c| c.to_lowercase().collect::<String>()).unwrap_or_default();
        r.summary = format!("{} wants to {first}{}", r.actor.name(), words.as_str());
    }

    /// The host's card, with these facts and one yes.
    pub fn shape(&self, r: &mut ApprovalRequest) -> MiniResult<()> {
        let Some(mut c) = card::of(r) else { return Err(MiniError::new(ErrorCode::Internal, "Mini could not draw this question, so nothing was run.")) };
        c.title = self.title.clone();
        c.what.text = if self.what.is_empty() { self.title.clone() } else { self.what.clone() };
        c.what.sub = None;
        // The servers are always the last list (`asked_from`).
        let servers = self.lists.last().filter(|_| !self.servers.is_empty()).map(|l| l.lines.clone()).unwrap_or_default();
        if let Some(one) = servers.first() {
            // A long name is counted, not cut: a cut name could read as another server. The list below has it whole.
            c.r#where.text = match servers.len() {
                1 if one.len() <= 40 => one.clone(),
                1 => "1 server".into(),
                n if one.len() <= 30 => format!("{one} and {} more", n - 1),
                n => format!("{n} servers"),
            };
            c.r#where.unknown = None;
        }
        c.preview = None;
        c.because = None;
        c.facts = self.lists.clone();
        c.fact_notes = self.notes.clone();
        c.offers.retain(|o| matches!(o.id, OfferId::Once | OfferId::Deny));
        for o in &mut c.offers {
            o.primary = (o.id == OfferId::Once).then_some(true);
            if o.id == OfferId::Once {
                o.label = "Run once".into();
            } else {
                o.label = "Don't run".into();
            }
        }
        r.detail["card"] = serde_json::to_value(c).map_err(|e| MiniError::internal(e.to_string()))?;
        Ok(())
    }
}

#[cfg(test)]
#[path = "ask_every_tests.rs"]
mod tests;
