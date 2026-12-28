//! `web.data`: rows from a website for any app, without the page being open (CONTRACT § 3.19, docs/design/website-data.md).
//!
//! The Browser app knows how a site is read (`apps/browser/src/siteData`): what a source is, its ways, its limits, its repair. This
//! module is everything between that and the other apps:
//!
//! * **Who may read what.** An app holds the capability, and the person says yes to each source once, by name and by the sites its
//!   rows come from (`net_ask::SOURCE`). A source whose rows come from another site one day is asked about again. An agent acting
//!   through an app gets what the app was allowed and never raises the question.
//! * **One read for all.** What was read is held here, so the second asker costs nothing, and ten askers at once are one request to
//!   the site.
//! * **Changes without polling.** An app watches a source while it needs it; the host reads it at the source's pace once for all who
//!   watch, and tells each of them (`app.event`, name [`EVENT`]). A watch ends by itself soon after nobody renews it.
//!
//! Rows are held in memory only, by workspace, as the Browser answered them.

use crate::net_ask::{self, Question, SOURCE};
use crate::state::S;
use crate::{apps, dispatch};
use mini_contract::{now_ms, ActionDef, Actor, CapCall, CapOutput, Context, ErrorCode, Event, Handler, InstalledApp, MiniError, MiniResult, RequestKind};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

pub const CAPABILITY: &str = "web.data";
/// The name of the `app.event` that says a watched source was read.
pub const EVENT: &str = "web.data";
const BROWSER: &str = mini_contract::app_ids::BROWSER;
/// The Browser's handler for these calls: in no manifest, so only the host reaches it. Built into a small file of its own.
const HOST_CALL: &str = "browser.sitedata.host.v1";
const SMALL_WORKER: &str = "data-worker.js";
/// Opening a page out of sight takes up to half a minute, and more when it waits for another one.
const READ_TIMEOUT: Duration = Duration::from_secs(90);
const FIND_TIMEOUT: Duration = Duration::from_secs(10);

const MINUTE: i64 = 60_000;
/// A watch lasts this long after it was made or renewed. The SDK renews at half of it.
const LEASE_MS: i64 = 90_000;
const TICK: Duration = Duration::from_secs(5);
const WATCHES_PER_APP: usize = 32;
const WATCHES: usize = 256;
/// Read again at once for the watches: more sites than this wait for the next tick.
const AT_ONCE: usize = 4;
const HELD: usize = 128;
const HELD_BYTES: usize = 32 * 1024 * 1024;
/// How long the host goes by what it was told a source is before it asks the Browser again.
const FOUND_MS: i64 = 5 * MINUTE;
/// Rows that could not be renewed are handed out this long before the Browser is asked whether it is time to try again.
const STALE_MS: i64 = MINUTE;
/// After a no, the same question is not put again for this long: an app that asks on a timer must not nag.
const NO_MS: i64 = 10 * MINUTE;
const MAX_SOURCE: usize = 64 * 1024;

#[derive(Default)]
pub struct WebData(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    /// What an app's `source` means, by workspace, app and what was given.
    found: HashMap<String, (i64, Arc<Found>)>,
    rows: HashMap<Key, Held>,
    /// One read of a source at a time; whoever comes meanwhile waits for it.
    flights: HashMap<Key, Arc<tokio::sync::Mutex<()>>>,
    watches: HashMap<String, Watch>,
    ticking: bool,
    refused: HashMap<String, i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Key {
    place: String,
    id: String,
    input: String,
}

struct Held {
    answer: Arc<Value>,
    asked: i64,
    used: i64,
    bytes: usize,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Found {
    id: String,
    name: String,
    site: String,
    sites: Vec<String>,
    /// What the asker may fill in. It becomes part of the address that is asked for.
    #[serde(default)]
    inputs: Vec<Blank>,
}

#[derive(Debug, Deserialize)]
struct Blank {
    name: String,
}

/// For the question: what is filled in goes to the sites the rows come from.
fn fills_in(f: &Found) -> Option<String> {
    let names: Vec<String> = f.inputs.iter().map(|i| i.name.chars().take(40).collect()).collect();
    let sites = if f.sites.is_empty() { f.site.clone() } else { f.sites.join(", ") };
    (!names.is_empty()).then(|| format!("What is filled in is sent to {sites}: {}", names.join(", ")))
}

#[derive(Clone)]
struct Watch {
    app: String,
    ctx: Context,
    source: Value,
    input: Value,
    key: Key,
    every: Option<i64>,
    until: i64,
    /// `changedAt` of what the app was last told of.
    seen: i64,
}

fn lock(w: &WebData) -> MutexGuard<'_, Inner> {
    w.0.lock().unwrap_or_else(|e| e.into_inner())
}
fn place_of(ctx: &Context) -> String {
    serde_json::to_string(ctx).unwrap_or_default()
}
fn number(answer: &Value, k: &str) -> i64 {
    answer[k].as_i64().unwrap_or(0)
}

impl Inner {
    fn keep(&mut self, key: Key, answer: Arc<Value>, now: i64) {
        let bytes = answer.to_string().len();
        self.rows.insert(key, Held { answer, asked: now, used: now, bytes });
        while self.rows.len() > HELD || self.rows.values().map(|h| h.bytes).sum::<usize>() > HELD_BYTES {
            let Some(oldest) = self.rows.iter().min_by_key(|(_, h)| h.used).map(|(k, _)| k.clone()) else { break };
            self.rows.remove(&oldest);
        }
    }
    /// The rows held for this, and whether they are as new as asked for.
    fn held(&mut self, key: &Key, wants: &Wants, now: i64) -> Option<(Arc<Value>, bool)> {
        let h = self.rows.get_mut(key)?;
        h.used = now;
        let a = &h.answer;
        let least = number(a, "least").max(1);
        let may = if wants.fresh { least } else { wants.max_age.unwrap_or_else(|| number(a, "every")).max(least) } * MINUTE;
        let new = if a.get("stale").is_some() { now - h.asked < STALE_MS } else { now - number(a, "at") < may };
        Some((a.clone(), new))
    }
}

#[derive(Debug, Clone, Default)]
struct Wants {
    fresh: bool,
    max_age: Option<i64>,
}

fn wants_of(args: &Value) -> MiniResult<Wants> {
    let max_age = match args.get("maxAge") {
        None | Some(Value::Null) => None,
        Some(v) => Some(v.as_i64().filter(|m| (1..=44_640).contains(m)).ok_or_else(|| MiniError::invalid("`maxAge` is a whole number of minutes, from 1 to 44640."))?),
    };
    Ok(Wants { fresh: args.get("fresh").and_then(Value::as_bool) == Some(true), max_age })
}
fn input_of(args: &Value) -> MiniResult<Value> {
    match args.get("input") {
        None | Some(Value::Null) => Ok(json!({})),
        Some(v) if v.is_object() && v.to_string().len() <= 4096 => Ok(v.clone()),
        Some(_) => Err(MiniError::invalid("`input` is an object with a value for each of the source's inputs.")),
    }
}

// ---------------------------------------------------------------- the Browser's side

async fn browser(state: &S, ctx: &Context, ask: Value, within: Duration) -> MiniResult<Value> {
    ask_browser(state, ctx, HOST_CALL, "browser.sitedata.read.v1", ask, within).await
}
/// Runs one of the Browser's handlers that only the host reaches, in its small worker. `like`: the action of an installed Browser that knows it.
pub(crate) async fn ask_browser(state: &S, ctx: &Context, handler: &str, like: &str, ask: Value, within: Duration) -> MiniResult<Value> {
    let none = || MiniError::new(ErrorCode::UnsupportedRole, "Website data and website APIs need Mini's Browser, which is not here.").with_detail(json!({ "reason": "no_browser" }));
    let app = apps::visible_app_arc(state, ctx, BROWSER)?.filter(|a| a.enabled && apps::is_first_party(a)).ok_or_else(none)?;
    let worker = state.worker.clone().ok_or_else(none)?;
    apps::migrate::check_open(state, &app)?;
    // An older Browser does not know the call.
    let like = app.manifest.action(like).filter(|a| a.handler == Handler::Worker).ok_or_else(none)?.clone();
    let mut target = (*app).clone();
    let manifest = Arc::make_mut(&mut target.manifest);
    manifest.actions = vec![ActionDef { id: handler.into(), asks: None, reads: None, card: None, preview: None, timeout_ms: Some(within.as_millis() as u64), ..like }];
    if target.dir.join(SMALL_WORKER).is_file() {
        manifest.entry.worker = Some(SMALL_WORKER.into());
    }
    let call = worker.run(target, handler.into(), ask, Actor::App { app_id: BROWSER.into() }, ctx.clone(), None, crate::env::host_env(state));
    let said = tokio::time::timeout(within + Duration::from_secs(5), call).await.map_err(|_| MiniError::new(ErrorCode::Timeout, "The website took too long."))?;
    // What the Browser meant to say, and not where in its code it said so: the caller is another app.
    said.map_err(|e| {
        let own = e.detail.as_ref().map(|d| d["detail"].clone()).filter(Value::is_object);
        MiniError { detail: own, ..e }
    })
}

/// Which source an app means by what it gave: the id of one of the person's, or one the app carries with it.
async fn find(state: &S, ctx: &Context, app: &str, source: &Value) -> MiniResult<Arc<Found>> {
    match source {
        Value::String(s) if !s.is_empty() && s.len() <= 64 => {}
        Value::Object(_) if source.to_string().len() <= MAX_SOURCE => {}
        _ => return Err(MiniError::invalid("`source` is the id of saved website data, or the data itself as Mini wrote it.")),
    }
    let key = dispatch::canonical_json(&json!([ctx, app, source]));
    let now = now_ms();
    if let Some((_, f)) = lock(&state.webdata).found.get(&key).filter(|(at, _)| now - at < FOUND_MS) {
        return Ok(f.clone());
    }
    let said = browser(state, ctx, json!({ "op": "find", "appId": app, "source": source }), FIND_TIMEOUT).await?;
    let f: Arc<Found> = Arc::new(serde_json::from_value(said["source"].clone()).map_err(|_| MiniError::internal("The Browser did not say what this data is."))?);
    let mut all = lock(&state.webdata);
    all.found.retain(|_, (at, _)| now - *at < FOUND_MS);
    all.found.insert(key, (now, f.clone()));
    Ok(f)
}

// ---------------------------------------------------------------- who may read it

fn covers(f: &Found, c: &Value) -> bool {
    c["source"] == json!(f.id) && c["sites"].as_array().is_some_and(|had| f.sites.iter().all(|s| had.iter().any(|h| h == s)))
}
fn may_read(state: &S, app: &InstalledApp, f: &Found) -> MiniResult<bool> {
    Ok(app.id == BROWSER && apps::is_first_party(app) || net_ask::said_yes(state, app, SOURCE, &|c| covers(f, c))?.is_some())
}

/// The lasting yeses to one source, of every app.
fn yeses(state: &S, id: &str) -> MiniResult<Vec<mini_contract::Grant>> {
    Ok(state.store.grant_list(None)?.into_iter().filter(|g| g.capability == SOURCE && g.decision == mini_contract::RuleDecision::Allow && !id.is_empty() && g.constraints["source"] == json!(id)).collect())
}

/// Allowed before, or the person is asked now.
async fn allowed(state: &S, call: &CapCall, app: &InstalledApp, f: &Found) -> MiniResult<()> {
    if may_read(state, app, f)? {
        return Ok(());
    }
    let refused = |message: String, reason: &str| Err(MiniError::forbidden(message).with_detail(json!({ "reason": reason, "source": f.id })));
    if call.actor.is_agentic() {
        return refused(format!("The person has not let {} read “{}” yet. They are asked when they open the app themselves.", app.manifest.name, f.name), "not_allowed_yet");
    }
    let no_key = format!("{} {}", app.id, f.id);
    if lock(&state.webdata).refused.get(&no_key).is_some_and(|at| now_ms() - at < NO_MS) {
        return refused(format!("You did not let {} read “{}”.", app.manifest.name, f.name), "said_no");
    }
    let others: Vec<&str> = f.sites.iter().filter(|s| **s != f.site).map(String::as_str).collect();
    let from = &f.site;
    let sites = { let mut s = f.sites.clone(); s.sort(); s };
    let question = Question {
        capability: SOURCE,
        kind: RequestKind::Capability,
        constraints: json!({ "source": f.id, "sites": sites, "site": f.site, "name": f.name }),
        same: &["source", "sites"],
        host: f.site.clone(),
        place: from.clone(),
        summary: format!("{} wants to read “{}” from {from}", app.manifest.name, f.name),
        what: format!("Read “{}”", f.name),
        what_sub: fills_in(f),
        sends: Vec::new(),
        where_sub: if others.is_empty() { "Mini fetches it, signed in nowhere".into() } else { format!("Its rows come from {}. Signed in nowhere", others.join(", ")) },
        undo_sub: "You can take this back at any time",
        title: format!("Read “{}” from {from}", f.name),
    };
    let answer = net_ask::allowed(state, &call.actor, app, &call.context, question).await;
    if answer.as_ref().is_err_and(|e| e.code == ErrorCode::RequestDenied) {
        let mut all = lock(&state.webdata);
        let now = now_ms();
        all.refused.retain(|_, at| now - *at < NO_MS);
        all.refused.insert(no_key, now);
    }
    answer
}

// ---------------------------------------------------------------- reading

struct Reading {
    ctx: Context,
    app: String,
    source: Value,
    input: Value,
    key: Key,
}
fn reading(ctx: &Context, app: &str, source: &Value, input: &Value, f: &Found) -> Reading {
    let key = Key { place: place_of(ctx), id: f.id.clone(), input: dispatch::canonical_json(input) };
    Reading { ctx: ctx.clone(), app: app.into(), source: source.clone(), input: input.clone(), key }
}

/// The rows, from here when they are new enough. Ten who ask at once are one request to the Browser.
async fn read(state: &S, r: &Reading, wants: &Wants, kept_only: bool) -> MiniResult<Arc<Value>> {
    let have = |new_only: bool| lock(&state.webdata).held(&r.key, wants, now_ms()).filter(|(_, new)| *new || !new_only).map(|(a, _)| a);
    if let Some(a) = have(!kept_only) {
        return Ok(a);
    }
    let turn = {
        let mut all = lock(&state.webdata);
        all.flights.retain(|k, f| k == &r.key || Arc::strong_count(f) > 1);
        all.flights.entry(r.key.clone()).or_default().clone()
    };
    // Rows that are kept come at once also while the site is being asked.
    let _turn = if kept_only { None } else { Some(turn.lock().await) };
    if let Some(a) = have(!kept_only) {
        return Ok(a);
    }
    let mut ask = json!({ "op": "read", "appId": r.app, "source": r.source, "input": r.input, "fresh": wants.fresh, "keptOnly": kept_only });
    if let Some(m) = wants.max_age {
        ask["maxAge"] = json!(m);
    }
    let answer = Arc::new(browser(state, &r.ctx, ask, READ_TIMEOUT).await?);
    lock(&state.webdata).keep(r.key.clone(), answer.clone(), now_ms());
    Ok(answer)
}

/// The app of a call that goes on after the call: still here, still turned on, still holding the capability and the yes.
fn still_may(state: &S, ctx: &Context, app: &str, f: &Found) -> bool {
    apps::visible_app_arc(state, ctx, app).ok().flatten().is_some_and(|a| a.enabled && dispatch::grant_constraints(state, &a, CAPABILITY).is_ok() && may_read(state, &a, f).unwrap_or(false))
}

fn tell(state: &S, app: &str, data: Value) {
    state.emit(Event::new("app.event", json!({ "name": EVENT, "data": data })).for_app(app));
}

pub(crate) async fn call(state: &S, app: &InstalledApp, call: CapCall) -> MiniResult<CapOutput> {
    let args = &call.args;
    let own = app.id == BROWSER && apps::is_first_party(app);
    let out = match call.op.as_str() {
        // What this app may read; for Mini's own apps, which help the person choose, everything there is to choose from.
        "list" => {
            let said = browser(state, &call.context, json!({ "op": "list" }), FIND_TIMEOUT).await?;
            let all = said["sources"].as_array().cloned().unwrap_or_default();
            let mine = apps::is_first_party(app) && !call.actor.is_agentic();
            let mut sources = Vec::new();
            for s in all {
                let Ok(f) = serde_json::from_value::<Found>(s.clone()) else { continue };
                let allowed = may_read(state, app, &f)?;
                if allowed || mine {
                    let mut s = s;
                    s["allowed"] = json!(allowed);
                    sources.push(s);
                }
            }
            json!({ "sources": sources })
        }
        "read" => {
            let (input, wants) = (input_of(args)?, wants_of(args)?);
            let source = args.get("source").unwrap_or(&Value::Null);
            let f = find(state, &call.context, &app.id, source).await?;
            allowed(state, &call, app, &f).await?;
            let r = reading(&call.context, &app.id, source, &input, &f);
            // "What you have, now; the newer rows when they are here": the app hears of them by the event.
            if args.get("kept").and_then(Value::as_str) == Some("first") {
                if let Ok(a) = read(state, &r, &wants, true).await {
                    let new = lock(&state.webdata).held(&r.key, &wants, now_ms()).is_some_and(|(_, new)| new);
                    if !new {
                        let (state, seen, app_id) = (state.clone(), number(&a, "changedAt"), app.id.clone());
                        tokio::spawn(async move {
                            if let Ok(b) = read(&state, &r, &wants, false).await {
                                if still_may(&state, &r.ctx, &app_id, &f) {
                                    tell(&state, &app_id, json!({ "source": f.id, "input": r.input, "changed": number(&b, "changedAt") != seen, "at": number(&b, "at") }));
                                }
                            }
                        });
                    }
                    let mut a = (*a).clone();
                    a["renewing"] = json!(!new);
                    return Ok(CapOutput::Json(a));
                }
            }
            (*read(state, &r, &wants, false).await?).clone()
        }
        // The data's own description, for an app that is to work on another person's Mini too. No rows are in it.
        "describe" => {
            let source = args.get("source").unwrap_or(&Value::Null);
            let f = find(state, &call.context, &app.id, source).await?;
            if !(apps::is_first_party(app) && !call.actor.is_agentic()) {
                allowed(state, &call, app, &f).await?;
            }
            browser(state, &call.context, json!({ "op": "recipe", "appId": app.id, "source": source }), FIND_TIMEOUT).await?
        }
        "watch" => watch(state, app, &call).await?,
        "unwatch" => {
            let id = args.get("watchId").and_then(Value::as_str).unwrap_or_default();
            let mut all = lock(&state.webdata);
            let mine = all.watches.get(id).is_some_and(|w| w.app == app.id);
            if mine {
                all.watches.remove(id);
            }
            json!({ "ended": mine })
        }
        // The Browser says that the person changed, removed or refreshed one: what is held of it is old.
        "changed" if own => {
            let (id, place) = (args.get("id").and_then(Value::as_str).unwrap_or_default().to_string(), place_of(&call.context));
            let mut all = lock(&state.webdata);
            all.found.retain(|_, (_, f)| f.id != id);
            all.rows.retain(|k, _| k.id != id || k.place != place);
            json!({ "ok": true })
        }
        // Who else may read one, for the Browser's page about it, and taking that back there. The same yes stands in Settings.
        "readers" if own => {
            let id = args.get("id").and_then(Value::as_str).unwrap_or_default();
            let mut readers: Vec<Value> = Vec::new();
            for g in yeses(state, id)? {
                if readers.iter().any(|r| r["appId"] == json!(g.app_id)) {
                    continue;
                }
                if let Some(a) = apps::visible_app_arc(state, &call.context, &g.app_id)? {
                    readers.push(json!({ "appId": g.app_id, "name": a.manifest.name }));
                }
            }
            json!({ "readers": readers })
        }
        "stop" if own => {
            if call.actor.is_agentic() {
                return Err(MiniError::forbidden("Only the person takes this back."));
            }
            let (id, from) = (args.get("id").and_then(Value::as_str).unwrap_or_default(), args.get("appId").and_then(Value::as_str).unwrap_or_default());
            let mut stopped = false;
            for g in yeses(state, id)?.into_iter().filter(|g| g.app_id == from) {
                crate::trust::revoke(state, &format!("grant:{}", g.id))?;
                stopped = true;
            }
            json!({ "stopped": stopped })
        }
        op => return Err(MiniError::not_found(format!("{CAPABILITY} has no operation {op}."))),
    };
    Ok(CapOutput::Json(out))
}

// ---------------------------------------------------------------- watching

async fn watch(state: &S, app: &InstalledApp, call: &CapCall) -> MiniResult<Value> {
    let args = &call.args;
    if let Some(id) = args.get("watchId").and_then(Value::as_str) {
        let mut all = lock(&state.webdata);
        let w = all.watches.get_mut(id).filter(|w| w.app == app.id).ok_or_else(|| MiniError::not_found("That watch has ended. Start it again."))?;
        w.until = now_ms() + LEASE_MS;
        return Ok(json!({ "watchId": id, "leaseMs": LEASE_MS }));
    }
    let (input, wants) = (input_of(args)?, wants_of(args)?);
    let source = args.get("source").unwrap_or(&Value::Null);
    let f = find(state, &call.context, &app.id, source).await?;
    allowed(state, call, app, &f).await?;
    let r = reading(&call.context, &app.id, source, &input, &f);
    // The first rows come with the answer. A site that is down now may be up in a minute, so that is no reason not to watch.
    let first = read(state, &r, &Wants { fresh: false, max_age: wants.max_age }, false).await;
    let id = mini_contract::new_id("wd");
    let (answer, problem) = match first {
        Ok(a) => (Some(a), None),
        Err(e) if e.code == ErrorCode::InvalidInput || e.code == ErrorCode::NotFound || e.code == ErrorCode::Forbidden => return Err(e),
        Err(e) => (None, Some(e)),
    };
    let w = Watch { app: app.id.clone(), ctx: r.ctx, source: r.source, input: r.input, key: r.key, every: wants.max_age, until: now_ms() + LEASE_MS, seen: answer.as_ref().map_or(0, |a| number(a, "changedAt")) };
    let start = {
        let mut all = lock(&state.webdata);
        let now = now_ms();
        all.watches.retain(|_, w| w.until > now);
        if all.watches.values().filter(|w| w.app == app.id).count() >= WATCHES_PER_APP || all.watches.len() >= WATCHES {
            return Err(MiniError::new(ErrorCode::Conflict, format!("An app can watch {WATCHES_PER_APP} sources at a time. End one first.")).with_detail(json!({ "reason": "too_many" })));
        }
        all.watches.insert(id.clone(), w);
        !std::mem::replace(&mut all.ticking, true)
    };
    if start {
        tokio::spawn(ticker(Arc::downgrade(state)));
    }
    let mut out = json!({ "watchId": id, "leaseMs": LEASE_MS });
    if let Some(a) = answer {
        out["data"] = (*a).clone();
    }
    if let Some(e) = problem {
        out["problem"] = json!({ "code": e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or("error"), "says": e.message });
    }
    Ok(out)
}

/// Runs while somebody watches something.
async fn ticker(state: std::sync::Weak<crate::state::HostState>) {
    loop {
        tokio::time::sleep(TICK).await;
        let Some(state) = state.upgrade() else { return };
        if !tick(&state, now_ms()).await {
            return;
        }
    }
}

/// Reads what is due once for everybody who watches it. False when nobody watches anything any more.
async fn tick(state: &S, now: i64) -> bool {
    let due: Vec<(Key, Reading, Wants)> = {
        let mut all = lock(&state.webdata);
        all.watches.retain(|_, w| w.until > now);
        if all.watches.is_empty() {
            all.ticking = false;
            return false;
        }
        let mut by: HashMap<Key, (Watch, Option<i64>)> = HashMap::new();
        for w in all.watches.values() {
            let e = by.entry(w.key.clone()).or_insert_with(|| (w.clone(), w.every));
            // The one who wants it newest sets the pace, and never faster than the source allows (`Inner::held`).
            e.1 = match (e.1, w.every) { (Some(a), Some(b)) => Some(a.min(b)), (a, b) => a.or(b) };
        }
        let mut due = Vec::new();
        for (key, (w, every)) in by {
            let wants = Wants { fresh: false, max_age: every };
            if due.len() < AT_ONCE && !all.held(&key, &wants, now).is_some_and(|(_, new)| new) {
                due.push((key.clone(), Reading { ctx: w.ctx, app: w.app, source: w.source, input: w.input, key }, wants));
            }
        }
        due
    };
    let reads = due.into_iter().map(|(key, r, wants)| {
        let state = state.clone();
        async move {
            let Ok(f) = find(&state, &r.ctx, &r.app, &r.source).await else { return };
            let read = read(&state, &r, &wants, false).await;
            let watching: Vec<(String, Watch)> = lock(&state.webdata).watches.iter().filter(|(_, w)| w.key == key).map(|(id, w)| (id.clone(), w.clone())).collect();
            for (id, w) in watching {
                if !still_may(&state, &w.ctx, &w.app, &f) {
                    lock(&state.webdata).watches.remove(&id);
                    tell(&state, &w.app, json!({ "watchId": id, "source": f.id, "ended": true }));
                    continue;
                }
                match &read {
                    Ok(a) => {
                        let changed = number(a, "changedAt");
                        if let Some(w) = lock(&state.webdata).watches.get_mut(&id) {
                            w.seen = changed;
                        }
                        tell(&state, &w.app, json!({ "watchId": id, "source": f.id, "changed": changed != w.seen, "at": number(a, "at"), "stale": a.get("stale").is_some() }));
                    }
                    Err(e) => tell(&state, &w.app, json!({ "watchId": id, "source": f.id, "changed": false, "problem": e.message })),
                }
            }
        }
    });
    futures_util::future::join_all(reads).await;
    true
}
