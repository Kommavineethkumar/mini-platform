//! The bot work router (docs/design/company-and-federation.md § 2, "Running with the window closed"). A bot's task is portal
//! state; this host follows the org feed with no window open, and when work reaches a bot its user owns (a task assigned to it,
//! work queued again, mail) it pulls the owner's queue, claims what its own Agent can run by compare-and-set, and starts the
//! Agent's worker on it headless (`agent.bot.work.v1`), the way schedules start Recipes' heartbeats. What the work may do, and
//! whether it waits for its owner, is the Agent's work gate; the router only decides which device takes it.
//!
//! Without the Agent (not installed here, off, too old, or without `portal.api`), nothing is claimed: the work stays queued
//! for a device that can run it. A claim whose run never started is given back.

use crate::portal::{self, enc, OrgEvent};
use crate::state::S;
use crate::{apps, dispatch};
use mini_contract::{new_id, now_ms, Actor, Context, InvokeRequest, InvokeResponse, MiniResult};
use mini_store::AccountRow;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock};

pub const AGENT_APP: &str = "dev.mini.agent";
/// The Agent worker action that runs one piece of a bot's work: `{op: "run", taskId, host}` or `{op: "mail"}`.
pub const WORK_ACTION: &str = "agent.bot.work.v1";
const BOTS_ACTION: &str = "agent.bots.list.v1";
/// A claim (or a run) that has not moved for this long may be taken back (the portal's `RECLAIM_AFTER_MS`).
const RECLAIM_AFTER_MS: i64 = 15 * 60_000;
const NS: &str = "core:botwork";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
enum Kind {
    Tasks,
    Mail,
}

#[derive(Default)]
struct Flight {
    running: bool,
    again: bool,
}

type Key = (String, String, Kind);

fn flights() -> &'static Mutex<HashMap<Key, Flight>> {
    static F: OnceLock<Mutex<HashMap<Key, Flight>>> = OnceLock::new();
    F.get_or_init(Default::default)
}

/// This host's name on a claim: made once and kept, so a restart still recognises its own claims.
pub fn host_id(state: &S) -> String {
    if let Ok(Some(v)) = state.store.kv_get(NS, "host") {
        if let Some(id) = v.as_str() {
            return id.to_string();
        }
    }
    let id = new_id("hst");
    let _ = state.store.kv_set(NS, "host", &json!(id));
    id
}

/// `bot:<me>/<botId>` on this portal: the bot id, else `None` (anyone else's, a person, a remote address naming me).
fn my_bot(assignee: &Value, me: &str) -> Option<String> {
    let rest = assignee.as_str()?.strip_prefix("bot:")?;
    let (owner, bot) = rest.split_once('/')?;
    (owner == me && !me.is_empty() && !bot.is_empty() && !bot.contains(['@', '/'])).then(|| bot.to_string())
}

/// What one fresh feed event means for the router: work for one of my bots, or mail that may be.
fn wants(e: &OrgEvent, me: &str) -> Option<Kind> {
    let mine = || e.detail["owner"].as_str() == Some(me) && my_bot(&e.detail["assignee"], me).is_some();
    match e.action.as_str() {
        "task.assigned" if mine() => Some(Kind::Tasks),
        "task.work" if mine() && e.detail["to"].as_str() == Some("queued") => Some(Kind::Tasks),
        "message.created" if e.detail["kind"].as_str() == Some("mail") => Some(Kind::Mail),
        _ => None,
    }
}

/// Fresh events of `(account, org)`, as the feed follower delivers them.
pub fn on_events(state: &S, acct: &AccountRow, org: &str, events: &[OrgEvent]) {
    let me = acct.user["id"].as_str().unwrap_or_default();
    let kinds: HashSet<Kind> = events.iter().filter_map(|e| wants(e, me)).collect();
    for k in kinds {
        wake(state, &acct.id, org, k);
    }
}

/// The host started following an org, or the feed lost events: the queue and the mailbox are read again.
pub fn on_resync(state: &S, account: &str, org: &str) {
    wake(state, account, org, Kind::Tasks);
    wake(state, account, org, Kind::Mail);
}

/// One pull at a time per org and kind; a wake while one runs makes it run once more.
fn wake(state: &S, account: &str, org: &str, kind: Kind) {
    let key: Key = (account.to_string(), org.to_string(), kind);
    {
        let mut f = flights().lock().unwrap();
        let flight = f.entry(key.clone()).or_default();
        if flight.running {
            flight.again = true;
            return;
        }
        flight.running = true;
    }
    let weak = std::sync::Arc::downgrade(state);
    tokio::spawn(async move {
        loop {
            let Some(state) = weak.upgrade() else { break };
            let result = match state.store.account_get(&key.0) {
                Ok(Some(acct)) => match kind {
                    Kind::Tasks => pull_tasks(&state, &acct, &key.1).await,
                    Kind::Mail => pull_mail(&state, &acct, &key.1).await,
                },
                _ => Ok(()),
            };
            if let Err(e) = result {
                tracing::info!(account = %key.0, org = %key.1, kind = ?kind, error = %e.message, "bot work not routed");
            }
            drop(state);
            let mut f = flights().lock().unwrap();
            let flight = f.entry(key.clone()).or_default();
            if !std::mem::take(&mut flight.again) {
                flight.running = false;
                break;
            }
        }
    });
}

/// The Agent where `ctx` is, when it can take work: enabled, new enough to have the work action, and allowed `cap`.
fn agent_here(state: &S, ctx: &Context, cap: &str) -> bool {
    let Ok(Some(app)) = apps::visible_app(state, ctx, AGENT_APP) else { return false };
    app.enabled && app.manifest.action(WORK_ACTION).is_some() && dispatch::grant_constraints(state, &app, cap).is_ok()
}

async fn agent_call(state: &S, ctx: &Context, action: &str, input: Value) -> MiniResult<InvokeResponse> {
    let req = InvokeRequest { action: action.into(), input, context: Some(ctx.clone()), task: None, wait_ms: 0 };
    dispatch::invoke(state, Actor::App { app_id: AGENT_APP.into() }, req).await
}

/// The bots the Agent holds in that workspace on this device; `None` when it cannot take work there.
async fn bots_here(state: &S, ctx: &Context) -> Option<HashSet<String>> {
    if !agent_here(state, ctx, "portal.api") {
        return None;
    }
    match agent_call(state, ctx, BOTS_ACTION, json!({ "limit": 100 })).await {
        Ok(InvokeResponse::Ok { output, .. }) => Some(output["bots"].as_array().into_iter().flatten().filter_map(|b| b["id"].as_str().map(String::from)).collect()),
        _ => None,
    }
}

fn team_context(state: &S, acct: &AccountRow, org: &str, workspace: &str) -> Option<Context> {
    let ctx = Context { account: Some(acct.id.clone()), org: Some(org.into()), workspace: format!("{}/{workspace}", acct.id), project: None };
    dispatch::known_context(state, &ctx).ok().flatten()
}

/// One move of the work. A failure goes as a code (`code`): the portal shows every board reader a fixed message for it, so
/// what went wrong in detail stays in this host's log.
async fn move_work(state: &S, acct: &AccountRow, task: &str, from: &str, to: &str, host: &str, code: Option<&str>) -> MiniResult<bool> {
    let mut body = json!({ "from": from, "to": to, "host": host });
    if let Some(c) = code {
        body["code"] = json!(c);
    }
    let r = portal::call(state, acct, "POST", &format!("tasks/{}/work", enc(task)), Some((serde_json::to_vec(&body).unwrap_or_default(), "application/json".into()))).await?;
    Ok(r.ok())
}

/// Read the owner's queue and claim, one by one, the work this device's Agent can run: queued work, and stale claims.
async fn pull_tasks(state: &S, acct: &AccountRow, org: &str) -> MiniResult<()> {
    let me = acct.user["id"].as_str().unwrap_or_default().to_string();
    let queue = portal::call(state, acct, "GET", &format!("orgs/{}/work?owner=me", enc(org)), None).await?.into_result()?;
    let host = host_id(state);
    let now = now_ms();
    let mut here: HashMap<String, Option<HashSet<String>>> = HashMap::new();
    for t in queue["tasks"].as_array().into_iter().flatten() {
        let (Some(id), Some(bot)) = (t["id"].as_str(), my_bot(&t["assignee"], &me)) else { continue };
        let work = &t["work"];
        let from = match work["state"].as_str() {
            Some("queued") => "queued",
            Some(s @ ("claimed" | "running")) if work["claimedAt"].as_i64().is_some_and(|at| at < now - RECLAIM_AFTER_MS) => s,
            _ => continue,
        };
        let Some(ws) = t["bot"]["workspaceId"].as_str() else { continue };
        let Some(ctx) = team_context(state, acct, org, ws) else { continue };
        if !here.contains_key(ws) {
            let bots = bots_here(state, &ctx).await;
            here.insert(ws.to_string(), bots);
        }
        if !here[ws].as_ref().is_some_and(|b| b.contains(&bot)) {
            continue;
        }
        // Another of the owner's devices may claim it first: then this one leaves it.
        if !move_work(state, acct, id, from, "claimed", &host, None).await? {
            continue;
        }
        tracing::info!(task = id, bot = %bot, "claimed bot work");
        let (state, acct, id, host) = (state.clone(), acct.clone(), id.to_string(), host.clone());
        tokio::spawn(async move { run(&state, &acct, &ctx, &id, &host).await });
    }
    Ok(())
}

/// Start the Agent's worker on one claimed task. It moves the work itself (running, then done, failed or waiting for its owner);
/// a run that never started gives the claim back, and one that broke off is marked failed.
async fn run(state: &S, acct: &AccountRow, ctx: &Context, task: &str, host: &str) {
    let res = agent_call(state, ctx, WORK_ACTION, json!({ "op": "run", "taskId": task, "host": host })).await;
    let why = match res {
        Ok(InvokeResponse::Ok { .. }) => return,
        Ok(InvokeResponse::Pending { .. }) => "the Agent asked for an approval before starting".to_string(),
        Ok(InvokeResponse::Denied { error, .. }) => error.message,
        Err(e) => e.message,
    };
    tracing::info!(task, error = %why, "bot work did not finish on this host");
    match move_work(state, acct, task, "claimed", "queued", host, None).await {
        Ok(true) => {}
        _ => {
            let _ = move_work(state, acct, task, "running", "failed", host, Some("host_gave_up")).await;
        }
    }
}

/// Have the Agent read its bots' mail in each workspace of the org where it can (the window-open watcher is the fallback; both
/// claim each message once in the Agent's own records).
async fn pull_mail(state: &S, acct: &AccountRow, org: &str) -> MiniResult<()> {
    let workspaces: Vec<String> = acct.me["orgs"].as_array().into_iter().flatten()
        .filter(|o| o["id"].as_str() == Some(org))
        .flat_map(|o| o["workspaces"].as_array().cloned().unwrap_or_default())
        .filter_map(|w| w["id"].as_str().map(String::from))
        .collect();
    for ws in workspaces {
        let Some(ctx) = team_context(state, acct, org, &ws) else { continue };
        if !agent_here(state, &ctx, "portal.api") || !agent_here(state, &ctx, portal::MESSAGES_CAPABILITY) {
            continue;
        }
        if let Err(e) = agent_call(state, &ctx, WORK_ACTION, json!({ "op": "mail" })).await {
            tracing::info!(workspace = %ws, error = %e.message, "bot mail not read");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(action: &str, detail: Value) -> OrgEvent {
        OrgEvent::parse(&json!({"seq": 1, "action": action, "actorId": "u2", "workspaceId": "w", "detail": detail})).unwrap()
    }

    #[test]
    fn only_work_for_my_own_local_bots_wakes_the_router() {
        let assigned = |assignee: &str, owner: &str| ev("task.assigned", json!({"assignee": assignee, "owner": owner}));
        assert_eq!(wants(&assigned("bot:me/b", "me"), "me"), Some(Kind::Tasks));
        assert_eq!(wants(&assigned("bot:you/b", "you"), "me"), None, "someone else's bot");
        assert_eq!(wants(&assigned("user:me", "me"), "me"), None, "a person");
        assert_eq!(wants(&assigned("bot:me/b@other.test", "me"), "me"), None, "a remote address naming me is not mine");
        assert_eq!(wants(&assigned("bot:me/b", "you"), "me"), None, "the owner field must be me too");
        let moved = |to: &str| ev("task.work", json!({"assignee": "bot:me/b", "owner": "me", "to": to}));
        assert_eq!(wants(&moved("queued"), "me"), Some(Kind::Tasks));
        assert_eq!(wants(&moved("done"), "me"), None);
        assert_eq!(wants(&ev("message.created", json!({"kind": "mail"})), "me"), Some(Kind::Mail));
        assert_eq!(wants(&ev("message.created", json!({"kind": "channel"})), "me"), None);
        assert_eq!(wants(&ev("task.move", json!({})), "me"), None);
    }
}
