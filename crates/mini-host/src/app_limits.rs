//! What agents may do with each app (docs/design/agent-apps.md): use it, only read it, or not use it at all.
//!
//! The person sets it in Settings › Agent, one app at a time. It holds for every agent call the dispatcher sees: Mini's own
//! Agent, its helpers, a schedule or bot with nobody watching, a call an app makes while it answers an agent, a command the
//! Agent runs (`mini call`) and an agent from outside. It is checked before rules, modes and approvals and only ever takes
//! away: no rule, no Full mode and no yes on a card opens an app the person closed. Their own presses are never held.

use crate::state::{HostState, S};
use crate::{dispatch, mcp_client};
use mini_contract::{ActionDef, ActionInfo, Actor, Context, ErrorCode, Event, InstalledApp, InvokeRequest, MiniError, MiniResult, SideEffect};
use serde_json::{json, Map, Value};
use std::sync::Mutex;

/// Core setting: `{ "<app id>": "read" | "off" }`. An app that is not in it may be used. Written only by [`set`].
pub const SETTING: &str = "agent.apps";
/// The most apps with a limit; far above what one person installs.
const MAX_APPS: usize = 1000;
/// The levels an `action` in a call's input is looked for at: a routine keeps its steps two or three deep.
const MAX_DEPTH: usize = 12;

static WRITING: Mutex<()> = Mutex::new(());

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Limit {
    Read,
    Off,
}

impl Limit {
    fn word(self) -> &'static str {
        match self {
            Limit::Read => "read",
            Limit::Off => "off",
        }
    }
    fn holds(self, side: SideEffect) -> bool {
        self == Limit::Off || side != SideEffect::None
    }
}

/// The name an app's limit is kept under: its id, or `mcp.<server>` for a connected tool, which all share one app id.
fn key<'a>(app_id: &'a str, action: &'a str) -> &'a str {
    if app_id != mcp_client::APP_ID {
        return app_id;
    }
    match action.match_indices('.').nth(1) {
        Some((end, _)) => &action[..end],
        None => action,
    }
}

fn stored(state: &HostState) -> MiniResult<Map<String, Value>> {
    Ok(match state.setting_cached(SETTING)? {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    })
}

/// A value this version does not know closes the app: a limit is never dropped because it could not be read.
fn limit_in(map: &Map<String, Value>, key: &str) -> Option<Limit> {
    map.get(key).map(|v| if v == "read" { Limit::Read } else { Limit::Off })
}

fn refusal(limit: Limit, name: &str, what: &str) -> MiniError {
    let message = match limit {
        Limit::Read => format!("Agents may only read {name} (Settings › Agent), so {what}."),
        Limit::Off => format!("Agents may not use {name} (Settings › Agent), so {what}."),
    };
    MiniError::new(ErrorCode::DeniedByRule, message).with_detail(json!({ "reason": "app_limit", "limit": limit.word(), "app": name }))
}

/// Why this agent call may not go on, or `None`: also for the person, for Mini and for an app acting for itself.
pub fn refuse(state: &HostState, actor: &Actor, app: &InstalledApp, def: &ActionDef, input: &Value, ctx: &Context) -> MiniResult<Option<MiniError>> {
    if !actor.is_agentic() {
        return Ok(None);
    }
    refuse_agent(state, app, def, input, ctx)
}

fn refuse_agent(state: &HostState, app: &InstalledApp, def: &ActionDef, input: &Value, ctx: &Context) -> MiniResult<Option<MiniError>> {
    let map = stored(state)?;
    if map.is_empty() {
        return Ok(None);
    }
    if let Some(limit) = limit_in(&map, key(&app.id, &def.id)).filter(|l| l.holds(def.side_effect)) {
        return Ok(Some(refusal(limit, &app.manifest.name, &format!("{} was not run", def.id))));
    }
    // A routine, a schedule or a button that an agent saves runs later as its own app, with no agent in sight. So an agent
    // cannot put in one a step that it may not take itself.
    if def.side_effect != SideEffect::None {
        let mut named = Vec::new();
        actions_named(input, MAX_DEPTH, &mut named);
        for id in named {
            let Ok((other, step)) = dispatch::find_action(state, ctx, id) else { continue };
            if let Some(limit) = limit_in(&map, key(&other.id, &step.id)).filter(|l| l.holds(step.side_effect)) {
                return Ok(Some(refusal(limit, &other.manifest.name, &format!("a step that runs {id} was not saved"))));
            }
        }
    }
    Ok(None)
}

/// Every `"action": "<id>"` in an input, however deep.
fn actions_named<'a>(v: &'a Value, depth: usize, out: &mut Vec<&'a str>) {
    if depth == 0 {
        return;
    }
    match v {
        Value::Object(o) => {
            for (k, v) in o {
                match v {
                    Value::String(s) if k == "action" => out.push(s),
                    _ => actions_named(v, depth - 1, out),
                }
            }
        }
        Value::Array(a) => a.iter().for_each(|v| actions_named(v, depth - 1, out)),
        _ => {}
    }
}

/// A connected tool that is off is not started for an agent: said before its server is.
pub fn refuse_server(state: &HostState, actor: &Actor, action: &str) -> MiniResult<Option<MiniError>> {
    if !actor.is_agentic() {
        return Ok(None);
    }
    let server = key(mcp_client::APP_ID, action);
    Ok(limit_in(&stored(state)?, server).filter(|l| *l == Limit::Off).map(|l| refusal(l, server.trim_start_matches("mcp."), &format!("{action} was not run"))))
}

/// `mini call` from a command that Mini's Agent runs has the person's own token; the limit is the agent's all the same.
pub fn refuse_command(state: &S, req: &InvokeRequest) -> MiniResult<()> {
    let ctx = match &req.context {
        Some(c) => c.clone(),
        None => state.current_context()?,
    };
    // Not found: the call goes on and is answered as any other.
    let Ok((app, def)) = dispatch::find_action(state, &ctx, &req.action) else { return Ok(()) };
    match refuse_agent(state, &app, &def, &req.input, &ctx)? {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// The actions an agent from outside is told of: only those it could run.
pub fn offered(state: &HostState, actions: Vec<ActionInfo>) -> MiniResult<Vec<ActionInfo>> {
    let map = stored(state)?;
    if map.is_empty() {
        return Ok(actions);
    }
    Ok(actions.into_iter().filter(|a| !limit_in(&map, key(&a.app_id, &a.def.id)).is_some_and(|l| l.holds(a.def.side_effect))).collect())
}

/// The list as JSON, with `agentUse: "read" | "off"` on the actions of an app that has a limit. Mini's Agent leaves those it
/// may not run out of its tools and can say why; its screens still know what an older run used.
pub fn marked(state: &HostState, actions: &[ActionInfo]) -> MiniResult<Value> {
    let map = stored(state)?;
    let mut list = serde_json::to_value(actions).map_err(|e| MiniError::internal(e.to_string()))?;
    if map.is_empty() {
        return Ok(list);
    }
    for (row, a) in list.as_array_mut().into_iter().flatten().zip(actions) {
        if let Some(limit) = limit_in(&map, key(&a.app_id, &a.def.id)) {
            row["agentUse"] = json!(limit.word());
        }
    }
    Ok(list)
}

/// The person's choice for one app: `all`, `read` or `off`. One app at a time, so two windows never undo each other's limit.
pub fn set(state: &S, app: &str, choice: &str) -> MiniResult<Value> {
    if app.is_empty() || app.len() > 200 || !app.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) {
        return Err(MiniError::invalid("That is not an app."));
    }
    if app == crate::botwork::AGENT_APP || app == mcp_client::APP_ID {
        return Err(MiniError::invalid("Choose the app that agents may use, not the Agent itself."));
    }
    if !matches!(choice, "all" | "read" | "off") {
        return Err(MiniError::invalid("Choose all, read or off."));
    }
    let _writing = WRITING.lock().unwrap_or_else(|e| e.into_inner());
    let mut map = match state.store.setting_get(SETTING)? {
        Some(Value::Object(m)) => m,
        _ => Map::new(),
    };
    if choice == "all" {
        map.remove(app);
    } else {
        if map.len() >= MAX_APPS && !map.contains_key(app) {
            return Err(MiniError::invalid("Too many apps have a limit."));
        }
        map.insert(app.into(), json!(choice));
    }
    let now = Value::Object(map);
    state.store.setting_set(SETTING, &now)?;
    let name = crate::apps::find_app(state, app)?.map_or_else(|| app.trim_start_matches("mcp.").to_string(), |a| a.manifest.name.clone());
    let said = match choice {
        "all" => format!("Agents may use {name}"),
        "read" => format!("Agents may only read {name}"),
        _ => format!("Agents may not use {name}"),
    };
    let ctx = state.current_context().ok();
    state.log(&Actor::User, Some(app), "settings.agentApps", None, said, "ok", json!({ "app": app, "use": choice }), None, ctx.as_ref());
    state.emit(Event::new("settings.changed", json!({ "keys": [SETTING] })));
    Ok(now)
}

#[cfg(test)]
#[path = "app_limits_tests.rs"]
mod tests;
