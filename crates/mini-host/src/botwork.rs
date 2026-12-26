//! The bot work router (docs/design/company-and-federation.md § 2, "Running with the window closed"). A bot's task is portal
//! state; this host follows the org feed with no window open, and when work reaches a bot its user owns (a task assigned to it,
//! work queued again, mail) it pulls the owner's queue, claims what its own Agent can run by compare-and-set, and starts the
//! Agent's worker on it headless (`agent.bot.work.v1`), the way schedules start Recipes' heartbeats. What the work may do, and
//! whether it waits for its owner, is the Agent's work gate; the router only decides which device takes it.
//!
//! A personal board has no portal: its work is in Team board's own storage on this device, claimed there by compare-and-set
//! (apps/teamboard/src/personal.ts). The router wakes Team board's driver for it (`teamboard.personal.work.v1`, headless, as
//! Team board) when a local workspace's personal board changes, when the host starts, and every few minutes for claims that
//! went stale; the driver claims, heartbeats and runs through the Agent's gate, as the board's view does.
//!
//! "Pause background work" (background.rs) holds the whole router, as it holds routines and background triggers: no queue is
//! read, nothing is claimed and no driver is woken while it is on. Each pull or drive passed over is kept (one per org and
//! kind, or per board) and made once when the pause ends, by Resume or when its time runs out; claims made before the pause
//! finish their run.
//!
//! Without the Agent (not installed here, off, too old, or without `portal.api`), nothing is claimed: the work stays queued
//! for a device that can run it. A claim whose run never started is given back, and this host leaves that task alone for a
//! while that grows with each give-back ([`give_back_backoff_ms`]); another device may take it meanwhile. Work deferred at the
//! portal (its bot is over its runs per hour) is left until its time. Either way the router wakes itself when that time comes,
//! and it never wakes on its own give-backs, so nothing loops.

use crate::portal::{self, enc, OrgEvent};
use crate::state::S;
use crate::{apps, dispatch};
use mini_contract::{new_id, now_ms, Actor, Context, Event, InvokeRequest, InvokeResponse, MiniResult};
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
/// The first wait after this host gave a task back, doubled with each give-back in a row, up to the last.
const GIVE_BACK_FIRST_MS: i64 = 60_000;
const GIVE_BACK_MAX_MS: i64 = 60 * 60_000;

/// How long this host leaves a task alone after giving it back `n` times in a row (n ≥ 1).
pub fn give_back_backoff_ms(n: u32) -> i64 {
    GIVE_BACK_FIRST_MS.saturating_mul(1i64 << n.saturating_sub(1).min(20)).min(GIVE_BACK_MAX_MS)
}

/// `(account, task)` → `(times given back in a row, leave-alone-until ms)`.
type BackoffMap = HashMap<(String, String), (u32, i64)>;

/// Tasks this host gave back, by `(account, task)`: how many times in a row, and until when it leaves them alone.
fn backoffs() -> &'static Mutex<BackoffMap> {
    static B: OnceLock<Mutex<BackoffMap>> = OnceLock::new();
    B.get_or_init(Default::default)
}

/// `(account, org)` pairs whose last pull left one of my bots' queued tasks waiting on an unfinished task it depends on.
fn blocked_waits() -> &'static Mutex<HashSet<(String, String)>> {
    static W: OnceLock<Mutex<HashSet<(String, String)>>> = OnceLock::new();
    W.get_or_init(Default::default)
}

/// The next time the router wakes itself for `(account, org)`, when one is set.
fn timers() -> &'static Mutex<HashMap<(String, String), i64>> {
    static T: OnceLock<Mutex<HashMap<(String, String), i64>>> = OnceLock::new();
    T.get_or_init(Default::default)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) enum Kind {
    Tasks,
    Mail,
    /// Apps that wait for one of my bots to check them (vibe.rs).
    Vibe,
    /// A local workspace's personal board (the key's org is the workspace, its account empty).
    Personal,
}

/// Team board, whose personal board's bot work the router wakes.
pub const TEAMBOARD_APP: &str = "dev.mini.teamboard";
/// Team board's worker action that drives a personal board's queue headless.
pub const PERSONAL_ACTION: &str = "teamboard.personal.work.v1";
/// The storage key of a personal board (Team board's `personalKey`).
const PERSONAL_PREFIX: &str = "personal:board:";
/// How often every local workspace's personal board is looked at again, for claims that went stale (a device that slept).
const PERSONAL_SWEEP_MS: u64 = 5 * 60_000;
/// Most calls of Team board's driver one wake makes (one task each); work left after them waits for the next wake or sweep.
const MAX_PERSONAL_PASSES: usize = 50;

#[derive(Default)]
struct Flight {
    running: bool,
    again: bool,
}

pub(crate) type Key = (String, String, Kind);

fn flights() -> &'static Mutex<HashMap<Key, Flight>> {
    static F: OnceLock<Mutex<HashMap<Key, Flight>>> = OnceLock::new();
    F.get_or_init(Default::default)
}

/// Pulls and drives passed over while background work was paused, made once each when it ends; and the pause end a timer waits
/// for (a pause that runs out says nothing, unlike Resume).
pub(crate) type Held = (HashSet<Key>, Option<i64>);

/// Keep `key` for the end of the pause, and make sure something wakes then: Resume does (`on_resumed`), and a timer at the
/// pause's end for one that runs out.
fn hold(state: &S, key: Key) {
    let Some(until) = state.background.paused_until() else { return };
    state.caches.bot_held.lock().unwrap().0.insert(key);
    arm(state, until);
}

/// A timer at the pause's end `until`, unless one already waits for it.
fn arm(state: &S, until: i64) {
    {
        let mut h = state.caches.bot_held.lock().unwrap();
        if h.1 == Some(until) {
            return;
        }
        h.1 = Some(until);
    }
    let weak = std::sync::Arc::downgrade(state);
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis((until - now_ms()).max(0) as u64 + 50)).await;
        let Some(state) = weak.upgrade() else { return };
        let mine = {
            let mut h = state.caches.bot_held.lock().unwrap();
            let mine = h.1 == Some(until);
            if mine {
                h.1 = None;
            }
            mine
        };
        // a pause set again meanwhile has a timer of its own; Resume may have woken everything already
        if mine {
            on_resumed(&state);
        }
    });
}

/// The pause ended (Resume, or its time ran out): everything passed over is woken once. Still paused (the pause was set again,
/// longer): what is held waits for the new end, with a timer for it.
pub fn on_resumed(state: &S) {
    if let Some(until) = state.background.paused_until() {
        if !state.caches.bot_held.lock().unwrap().0.is_empty() {
            arm(state, until);
        }
        return;
    }
    let keys: Vec<Key> = std::mem::take(&mut state.caches.bot_held.lock().unwrap().0).into_iter().collect();
    for (account, org, kind) in keys {
        wake(state, &account, &org, kind);
    }
}

/// A host event that may say the pause ended (Resume; a new pause says the same, and `on_resumed` then does nothing).
fn resumed(e: &Event) -> bool {
    e.kind == "settings.changed" && e.payload["keys"].as_array().is_some_and(|k| k.iter().any(|k| k == "background.pausedUntil"))
}

/// This host's name on a claim: made once and kept, so a restart still recognises its own claims. Read from the store
/// once per process.
pub fn host_id(state: &S) -> String {
    state.caches.bot_host_id.get_or_init(|| stored_host_id(state)).clone()
}

fn stored_host_id(state: &S) -> String {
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

/// Keep the profile's routing prefix within 36 ASCII bytes even for previously stored ids.
/// Truncating a long id would confuse devices with a common prefix on the same feed.
fn claim_prefix(host: &str) -> String {
    if (1..=36).contains(&host.len()) && host.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':')) {
        format!("v2:{host}:")
    } else {
        format!("v2:ext_{}:", &crate::state::sha256_hex(host.as_bytes())[..32])
    }
}

/// The suffix is fresh on every claim, including a takeover by the very same device.
fn claim_id(host: &str) -> String {
    let id = new_id("attempt");
    format!("{}{}", claim_prefix(host), &id[id.len() - 24..])
}

fn our_claim(by: &str, host: &str) -> bool {
    by == host || by.strip_prefix(claim_prefix(host).as_str()).is_some_and(|tail| {
        tail.len() == 24 && tail.bytes().all(|b| b.is_ascii_hexdigit())
    })
}

fn my_work(e: &OrgEvent, me: &str) -> bool {
    e.detail["owner"].as_str() == Some(me) && my_bot(&e.detail["assignee"], me).is_some()
}

/// Portal allows takeover only strictly after the last heartbeat plus its reclaim window.
fn reclaim_at(at: i64) -> i64 {
    at.saturating_add(RECLAIM_AFTER_MS + 1)
}

fn watch_claim(e: &OrgEvent, me: &str) -> bool {
    e.action == "task.work" && matches!(e.detail["to"].as_str(), Some("claimed" | "running")) && my_work(e, me)
}

/// What one fresh feed event means for the router: work for one of my bots, or mail that may be. Work this host itself gave
/// back (`claimed → queued`, `byHost` this host) is not news to it: waking on it would claim the task again at once.
fn wants(e: &OrgEvent, me: &str, host: &str) -> Option<Kind> {
    let own_give_back = || e.detail["from"].as_str() == Some("claimed") && e.detail["byHost"].as_str().is_some_and(|by| our_claim(by, host));
    match e.action.as_str() {
        "task.assigned" if my_work(e, me) => Some(Kind::Tasks),
        "task.work" if my_work(e, me) && e.detail["to"].as_str() == Some("queued") && !own_give_back() => Some(Kind::Tasks),
        "listing.requested" => Some(Kind::Vibe),
        "message.created" if e.detail["kind"].as_str() == Some("mail") => Some(Kind::Mail),
        _ => None,
    }
}

/// A change to any task that can finish a blocker (done, unlinked or deleted): queued work waiting on one is looked at
/// again. The portal starts nothing when a blocker is done; the run the owner queued goes ahead at this pull.
fn may_unblock(e: &OrgEvent) -> bool {
    matches!(e.action.as_str(), "task.moved" | "task.updated" | "task.dependency.removed" | "task.deleted")
}

/// Fresh events of `(account, org)`, as the feed follower delivers them.
pub fn on_events(state: &S, acct: &AccountRow, org: &str, events: &[OrgEvent]) {
    let me = acct.user["id"].as_str().unwrap_or_default();
    let host = host_id(state);
    let mut kinds: HashSet<Kind> = events.iter().filter_map(|e| wants(e, me, &host)).collect();
    // Expiry itself emits no event. Another device may disappear after starting the work.
    if events.iter().any(|e| watch_claim(e, me)) {
        wake_at(state, &acct.id, org, reclaim_at(now_ms()));
    }
    if events.iter().any(may_unblock) && blocked_waits().lock().unwrap().contains(&(acct.id.clone(), org.to_string())) {
        kinds.insert(Kind::Tasks);
    }
    for k in kinds {
        wake(state, &acct.id, org, k);
    }
}

/// The host started following an org, or the feed lost events: the queue and the mailbox are read again.
pub fn on_resync(state: &S, account: &str, org: &str) {
    wake(state, account, org, Kind::Tasks);
    wake(state, account, org, Kind::Mail);
    wake(state, account, org, Kind::Vibe);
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
            let result = if crate::background::paused(&state) {
                hold(&state, key.clone());
                Ok(())
            } else {
                match kind {
                    Kind::Personal => drive_personal(&state, &key.1).await,
                    _ => match state.store.account_get(&key.0) {
                        Ok(Some(acct)) => match kind {
                            Kind::Tasks => pull_tasks(&state, &acct, &key.1).await,
                            Kind::Vibe => pull_vibe(&state, &acct, &key.1).await,
                            _ => pull_mail(&state, &acct, &key.1).await,
                        },
                        _ => Ok(()),
                    },
                }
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

/// Wake the router for `(account, org)` at `at` (unix ms), unless it already wakes by then.
fn wake_at(state: &S, account: &str, org: &str, at: i64) {
    let key = (account.to_string(), org.to_string());
    {
        let mut t = timers().lock().unwrap();
        if t.get(&key).is_some_and(|&next| next <= at && next > now_ms()) {
            return;
        }
        t.insert(key.clone(), at);
    }
    let weak = std::sync::Arc::downgrade(state);
    tokio::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis((at - now_ms()).max(0) as u64 + 50)).await;
        {
            let mut t = timers().lock().unwrap();
            if t.get(&key) == Some(&at) {
                t.remove(&key);
            }
        }
        if let Some(state) = weak.upgrade() {
            wake(&state, &key.0, &key.1, Kind::Tasks);
        }
    });
}

/// The Agent where `ctx` is, when it can take work: enabled, new enough to have the work action, and allowed `cap`.
fn agent_here(state: &S, ctx: &Context, cap: &str) -> bool {
    let Ok(Some(app)) = apps::visible_app(state, ctx, AGENT_APP) else { return false };
    app.enabled && app.manifest.action(WORK_ACTION).is_some() && dispatch::grant_constraints(state, &app, cap).is_ok()
}

async fn agent_call(state: &S, ctx: &Context, action: &str, input: Value) -> MiniResult<InvokeResponse> {
    let req = InvokeRequest { action: action.into(), input, context: Some(ctx.clone()), task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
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
    let tasks: Vec<&Value> = queue["tasks"].as_array().into_iter().flatten().collect();
    let waits = tasks.iter().any(|t| my_bot(&t["assignee"], &me).is_some() && t["work"]["state"] == "queued" && t["blocked"] == true);
    let pair = (acct.id.clone(), org.to_string());
    if waits {
        blocked_waits().lock().unwrap().insert(pair);
    } else {
        blocked_waits().lock().unwrap().remove(&pair);
    }
    // give-backs of tasks no longer in the queue are forgotten
    let listed: HashSet<&str> = tasks.iter().filter_map(|t| t["id"].as_str()).collect();
    backoffs().lock().unwrap().retain(|(a, task), _| a != &acct.id || listed.contains(task.as_str()));
    let mut next_look: Option<i64> = None;
    let mut later = |at: i64| next_look = Some(next_look.map_or(at, |n: i64| n.min(at)));
    let mut here: HashMap<String, Option<HashSet<String>>> = HashMap::new();
    for t in tasks {
        let (Some(id), Some(bot)) = (t["id"].as_str(), my_bot(&t["assignee"], &me)) else { continue };
        let work = &t["work"];
        let from = match work["state"].as_str() {
            Some("queued") => "queued",
            Some(s @ ("claimed" | "running")) => {
                let Some(at) = work["claimedAt"].as_i64() else { continue };
                // Renewals are silent too. On each wake use the latest confirmed heartbeat.
                let due = reclaim_at(at.min(now));
                if due > now {
                    later(due);
                    continue;
                }
                s
            }
            _ => continue,
        };
        // blocked by an unfinished task it depends on: the portal would refuse the claim (an older portal never sends it)
        if from == "queued" && t["blocked"].as_bool() == Some(true) {
            continue;
        }
        // deferred at the portal (its bot is over its runs per hour), or given back by this host lately: not yet
        if let Some(until) = work["deferredUntil"].as_i64().filter(|&u| from == "queued" && u > now) {
            later(until);
            continue;
        }
        if let Some(&(_, until)) = backoffs().lock().unwrap().get(&(acct.id.clone(), id.to_string())).filter(|(_, u)| *u > now) {
            later(until);
            continue;
        }
        let Some(ws) = t["bot"]["workspaceId"].as_str() else { continue };
        let Some(ctx) = team_context(state, acct, org, ws) else { continue };
        if !here.contains_key(ws) {
            let bots = bots_here(state, &ctx).await;
            here.insert(ws.to_string(), bots);
        }
        if !here[ws].as_ref().is_some_and(|b| b.contains(&bot)) {
            continue;
        }
        // paused while this pull went on: nothing more is claimed, and the pull is made again when the pause ends
        if crate::background::paused(state) {
            hold(state, (acct.id.clone(), org.to_string(), Kind::Tasks));
            break;
        }
        // Another of the owner's devices may claim it first: then this one leaves it.
        let attempt = claim_id(&host);
        if !move_work(state, acct, id, from, "claimed", &attempt, None).await? {
            continue;
        }
        // A lost renewal may make the worker exit without a terminal transition.
        wake_at(state, &acct.id, org, reclaim_at(now_ms()));
        tracing::info!(task = id, bot = %bot, "claimed bot work");
        let (state, acct, id, host, org) = (state.clone(), acct.clone(), id.to_string(), attempt, org.to_string());
        tokio::spawn(async move { run(&state, &acct, &org, &ctx, &id, &host).await });
    }
    if let Some(at) = next_look {
        wake_at(state, &acct.id, org, at);
    }
    Ok(())
}

/// Start the Agent's worker on one claimed task. It moves the work itself (running, then done, failed or waiting for its owner);
/// a run that never started gives the claim back, and this host leaves the task alone for a while that grows each time; one that
/// broke off is marked failed.
async fn run(state: &S, acct: &AccountRow, org: &str, ctx: &Context, task: &str, host: &str) {
    let res = agent_call(state, ctx, WORK_ACTION, json!({ "op": "run", "taskId": task, "host": host })).await;
    let key = (acct.id.clone(), task.to_string());
    let why = match res {
        Ok(InvokeResponse::Ok { .. }) => {
            backoffs().lock().unwrap().remove(&key);
            return;
        }
        Ok(InvokeResponse::Pending { .. }) => "the Agent asked for an approval before starting".to_string(),
        Ok(InvokeResponse::Denied { error, .. }) => error.message,
        Err(e) => e.message,
    };
    tracing::info!(task, error = %why, "bot work did not finish on this host");
    let until = {
        let mut b = backoffs().lock().unwrap();
        let n = b.get(&key).map_or(0, |(n, _)| *n) + 1;
        let until = now_ms() + give_back_backoff_ms(n);
        b.insert(key, (n, until));
        until
    };
    match move_work(state, acct, task, "claimed", "queued", host, None).await {
        Ok(true) => wake_at(state, &acct.id, org, until),
        _ => {
            let _ = move_work(state, acct, task, "running", "failed", host, Some("host_gave_up")).await;
        }
    }
}

// ---------------------------------------------------------------- personal boards

/// The local workspace whose personal board a host event says changed: Team board's own storage, its board's key.
fn personal_change(e: &Event) -> Option<String> {
    if e.kind != "storage.changed" || e.app_id.as_deref() != Some(TEAMBOARD_APP) {
        return None;
    }
    let key = e.payload.get("key")?.as_str()?;
    let ws = e.payload.get("workspace")?.as_str()?;
    (key.starts_with(PERSONAL_PREFIX) && mini_contract::is_personal_workspace_id(ws)).then(|| ws.to_string())
}

/// Local workspaces whose personal board had bot work still open (queued, or claimed by a driver) at Team board's last look:
/// the sweep looks at these again, for a claim that goes stale. Others are woken only by a change to their board.
fn personal_open() -> &'static Mutex<HashSet<String>> {
    static O: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    O.get_or_init(Default::default)
}

/// Mail on the host's own portal is for bots in the local workspaces. A local workspace's context names no account or
/// organization, so the Agent is told which ones the mail is on.
async fn pull_personal_mail(state: &S, acct: &AccountRow, org: &str) -> MiniResult<()> {
    for w in state.store.workspace_list()? {
        let ctx = Context { workspace: w.id.clone(), ..Default::default() };
        if !agent_here(state, &ctx, "portal.api") || !agent_here(state, &ctx, portal::MESSAGES_CAPABILITY) {
            continue;
        }
        if let Err(e) = agent_call(state, &ctx, WORK_ACTION, json!({ "op": "mail", "account": acct.id, "org": org })).await {
            tracing::info!(workspace = %w.id, error = %e.message, "bot mail not read");
        }
    }
    Ok(())
}

/// Every local workspace, for a look at its personal board (the host's start; a lagged event stream).
fn wake_every_personal(state: &S) {
    for w in state.store.workspace_list().unwrap_or_default() {
        wake(state, "", &w.id, Kind::Personal);
    }
}

/// The local workspaces whose board had work open, for the sweep (`pub` for `RunningHost::sweep_personal_boards`).
pub fn wake_open_personal(state: &S) {
    let open: Vec<String> = personal_open().lock().unwrap().iter().cloned().collect();
    for ws in open {
        wake(state, "", &ws, Kind::Personal);
    }
}

/// Follow the host's events for the router (started by `Host::serve`): a change to a personal board wakes that board's driver;
/// the host's start wakes every one, and a sweep every few minutes those with work still open (claims that went stale while a
/// device slept); the end of a pause wakes what it passed over.
pub fn spawn_personal(state: S, mut stop: tokio::sync::watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut events = state.events.subscribe();
        wake_every_personal(&state);
        let mut sweep = tokio::time::interval(std::time::Duration::from_millis(PERSONAL_SWEEP_MS));
        sweep.tick().await;
        loop {
            tokio::select! {
                ev = events.recv() => match ev {
                    Ok(ev) => {
                        if let Some(ws) = personal_change(&ev) {
                            wake(&state, "", &ws, Kind::Personal);
                        } else if resumed(&ev) {
                            on_resumed(&state);
                        }
                    }
                    Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => wake_every_personal(&state),
                    Err(_) => break,
                },
                _ = sweep.tick() => wake_open_personal(&state),
                _ = stop.changed() => break,
            }
        }
    });
}

/// Team board's driver for one local workspace's personal board, headless as Team board, when Team board and the Agent are
/// both here and new enough. It claims queued and stale work by compare-and-set in its own storage, heartbeats while a run
/// goes on, and runs each task through the Agent's gate; a board with nothing to do writes nothing (no event, no loop).
async fn drive_personal(state: &S, workspace: &str) -> MiniResult<()> {
    let ctx = Context { workspace: workspace.to_string(), ..Default::default() };
    let Some(ctx) = dispatch::known_context(state, &ctx)?.filter(|c| c.org.is_none()) else { return Ok(()) };
    let Ok(Some(board)) = apps::visible_app(state, &ctx, TEAMBOARD_APP) else { return Ok(()) };
    if !board.enabled || board.manifest.action(PERSONAL_ACTION).is_none() {
        return Ok(());
    }
    let Ok(Some(agent)) = apps::visible_app(state, &ctx, AGENT_APP) else { return Ok(()) };
    if !agent.enabled || agent.manifest.action(WORK_ACTION).is_none() {
        return Ok(());
    }
    // Team board runs one task a call, inside its action's time limit: call again while one ran, until the board has nothing it can
    // take, background work is paused (the rest is held for the pause's end), or a pass cap is reached (the sweep goes on).
    for _ in 0..MAX_PERSONAL_PASSES {
        if crate::background::paused(state) {
            hold(state, (String::new(), workspace.to_string(), Kind::Personal));
            break;
        }
        let req = InvokeRequest { action: PERSONAL_ACTION.into(), input: json!({}), context: Some(ctx.clone()), task: None, wait_ms: 0, stain: None, private: None, claim: None, idempotency_key: None, attended: false };
        let ran = match dispatch::invoke(state, Actor::App { app_id: TEAMBOARD_APP.into() }, req).await {
            Ok(InvokeResponse::Ok { output, .. }) => {
                let ran = output["ran"].as_u64().unwrap_or(0);
                if ran > 0 {
                    tracing::info!(workspace, ran, "ran personal board bot work");
                }
                let mut open = personal_open().lock().unwrap();
                if output["open"].as_u64().is_some_and(|n| n > 0) {
                    open.insert(workspace.to_string());
                } else {
                    open.remove(workspace);
                }
                ran
            }
            Ok(InvokeResponse::Pending { .. }) => {
                tracing::info!(workspace, "personal board bot work asked for an approval before starting");
                0
            }
            Ok(InvokeResponse::Denied { error, .. }) => {
                tracing::info!(workspace, error = %error.message, "personal board bot work not run");
                0
            }
            Err(e) => {
                tracing::info!(workspace, error = %e.message, "personal board bot work not run");
                0
            }
        };
        if ran == 0 {
            break;
        }
    }
    Ok(())
}

fn workspaces_of(acct: &AccountRow, org: &str) -> Vec<String> {
    acct.me["orgs"].as_array().into_iter().flatten()
        .filter(|o| o["id"].as_str() == Some(org))
        .flat_map(|o| o["workspaces"].as_array().cloned().unwrap_or_default())
        .filter_map(|w| w["id"].as_str().map(String::from))
        .collect()
}

/// The vibe checks that wait for one of my bots. The bot has to be one the Agent has here, as for any other work of a bot.
async fn pull_vibe(state: &S, acct: &AccountRow, org: &str) -> MiniResult<()> {
    if acct.id == mini_store::PERSONAL_ACCOUNT_ID {
        return Ok(()); // nobody else is there to share with
    }
    let mut here = Vec::new();
    for ws in workspaces_of(acct, org) {
        let Some(ctx) = team_context(state, acct, org, &ws) else { continue };
        if let Some(bots) = bots_here(state, &ctx).await.filter(|b| !b.is_empty()) {
            here.push((ctx, bots));
        }
    }
    if here.is_empty() {
        return Ok(());
    }
    crate::vibe::pull(state, acct, org, &here).await
}

/// Have the Agent read its bots' mail in each workspace of the org where it can (the window-open watcher is the fallback; both
/// claim each message once in the Agent's own records).
async fn pull_mail(state: &S, acct: &AccountRow, org: &str) -> MiniResult<()> {
    if acct.id == mini_store::PERSONAL_ACCOUNT_ID {
        return pull_personal_mail(state, acct, org).await;
    }
    for ws in workspaces_of(acct, org) {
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
    fn each_claim_on_the_same_device_gets_a_distinct_portal_identity() {
        let host = new_id("hst");
        let first = claim_id(&host);
        let second = claim_id(&host);
        assert_ne!(first, second);
        assert!(first.len() <= 64);
        assert!(our_claim(&first, &host) && our_claim(&second, &host));
        assert!(!our_claim(&first, &new_id("hst")));
    }

    #[test]
    fn older_profile_ids_keep_a_distinct_bounded_routing_prefix() {
        let common = "x".repeat(36);
        for id in [format!("{common}-a"), "profile Δ".to_string()] {
            let claim = claim_id(&id);
            assert!(claim.len() <= 64 && claim.is_ascii());
            assert!(our_claim(&claim, &id));
            assert!(our_claim(&id, &id));
            assert!(!our_claim(&claim, &format!("{common}-b")));
        }
    }

    #[test]
    fn only_our_active_claims_need_a_delayed_check() {
        let moved = |to: &str| ev("task.work", json!({"assignee": "bot:me/b", "owner": "me", "to": to}));
        for to in ["claimed", "running"] {
            let e = moved(to);
            assert!(watch_claim(&e, "me"));
            assert!(!watch_claim(&e, "someone_else"));
            assert_eq!(wants(&e, "me", "hst_me"), None);
        }
        for to in ["queued", "waiting_owner", "done", "failed"] {
            assert!(!watch_claim(&moved(to), "me"));
        }
        assert_eq!(reclaim_at(42), 42 + RECLAIM_AFTER_MS + 1);
    }

    /// The id is stored once and then served from memory. Another profile has its own and a restart reads the stored one.
    #[test]
    fn the_host_id_is_made_once_per_profile_and_kept() {
        let build = |p: &std::path::Path| crate::HostBuilder::new(p).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        let (d1, d2) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let (a, b) = (build(d1.path()), build(d2.path()));
        let id = host_id(&a);
        assert!(id.starts_with("hst"));
        assert_eq!(a.store.kv_get(NS, "host").unwrap(), Some(json!(id)));
        let rev = a.store.kv_core_revision();
        assert_eq!(host_id(&a), id);
        assert_eq!(a.store.kv_core_revision(), rev, "no second write");
        assert_ne!(host_id(&b), id, "per profile, not per process");
        // A stored id (an earlier run's) is adopted, not replaced.
        let d3 = tempfile::tempdir().unwrap();
        let fresh = build(d3.path());
        fresh.store.kv_set(NS, "host", &json!("hst_earlier")).unwrap();
        assert_eq!(host_id(&fresh), "hst_earlier");
    }

    #[test]
    fn only_work_for_my_own_local_bots_wakes_the_router() {
        let w = |e: &OrgEvent| wants(e, "me", "hst_me");
        let assigned = |assignee: &str, owner: &str| ev("task.assigned", json!({"assignee": assignee, "owner": owner}));
        assert_eq!(w(&assigned("bot:me/b", "me")), Some(Kind::Tasks));
        assert_eq!(w(&assigned("bot:you/b", "you")), None, "someone else's bot");
        assert_eq!(w(&assigned("user:me", "me")), None, "a person");
        assert_eq!(w(&assigned("bot:me/b@other.test", "me")), None, "a remote address naming me is not mine");
        assert_eq!(w(&assigned("bot:me/b", "you")), None, "the owner field must be me too");
        let moved = |from: &str, to: &str, by: &str| ev("task.work", json!({"assignee": "bot:me/b", "owner": "me", "from": from, "to": to, "byHost": by}));
        assert_eq!(w(&moved("failed", "queued", "vw_1")), Some(Kind::Tasks), "the owner's Try again");
        assert_eq!(w(&moved("claimed", "queued", "hst_other")), Some(Kind::Tasks), "another device gave it back: this one may take it");
        assert_eq!(w(&moved("claimed", "queued", &claim_id("hst_me"))), None);
        assert_eq!(w(&moved("running", "done", "hst_me")), None);
        assert_eq!(w(&ev("message.created", json!({"kind": "mail"}))), Some(Kind::Mail));
        assert_eq!(w(&ev("message.created", json!({"kind": "channel"}))), None);
        assert_eq!(w(&ev("task.move", json!({}))), None);
    }

    #[test]
    fn a_blocker_finished_unlinked_or_deleted_may_unblock_queued_work() {
        for a in ["task.moved", "task.updated", "task.dependency.removed", "task.deleted"] {
            assert!(may_unblock(&ev(a, json!({}))), "{a}");
        }
        for a in ["task.commented", "task.created", "task.dependency.added", "message.created"] {
            assert!(!may_unblock(&ev(a, json!({}))), "{a}");
        }
    }

    #[test]
    fn the_router_never_wakes_on_its_own_give_backs() {
        let back = ev("task.work", json!({"assignee": "bot:me/b", "owner": "me", "from": "claimed", "to": "queued", "byHost": "hst_me"}));
        assert_eq!(wants(&back, "me", "hst_me"), None, "its own give-back would claim the task again at once");
        assert_eq!(wants(&back, "me", "hst_other"), Some(Kind::Tasks));
    }

    #[test]
    fn only_a_local_workspaces_personal_board_in_team_boards_storage_wakes_its_driver() {
        let ev = |app: Option<&str>, key: &str, ws: &str| {
            let mut e = Event::new("storage.changed", json!({"workspace": ws, "key": key}));
            e.app_id = app.map(String::from);
            e
        };
        assert_eq!(personal_change(&ev(Some(TEAMBOARD_APP), "personal:board:ws_1", "local:ws_1")).as_deref(), Some("local:ws_1"));
        assert_eq!(personal_change(&ev(Some(TEAMBOARD_APP), "personal:held:ws_1:t1", "local:ws_1")), None, "a held report is not the board");
        assert_eq!(personal_change(&ev(Some("dev.acme.other"), "personal:board:ws_1", "local:ws_1")), None, "another app's storage");
        assert_eq!(personal_change(&ev(Some(TEAMBOARD_APP), "personal:board:ws_1", "acct/ws_1")), None, "a team workspace has no personal board");
        assert_eq!(personal_change(&ev(None, "personal:board:ws_1", "local:ws_1")), None);
        let mut other = ev(Some(TEAMBOARD_APP), "personal:board:ws_1", "local:ws_1");
        other.kind = "storage.deleted".into();
        assert_eq!(personal_change(&other), None);
    }

    #[test]
    fn a_task_given_back_again_and_again_is_left_alone_longer_each_time() {
        let waits: Vec<i64> = (1..=8).map(give_back_backoff_ms).collect();
        assert_eq!(&waits[..4], [60_000, 120_000, 240_000, 480_000]);
        assert!(waits.windows(2).all(|w| w[0] <= w[1]));
        assert_eq!(give_back_backoff_ms(40), 60 * 60_000, "at most an hour");
    }
}
