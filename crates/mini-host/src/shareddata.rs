//! `shared.data`: one app reads a set of data another app offers, live (CONTRACT § 3.21, developer/shared-data.md).
//!
//! An app offers sets in its manifest (`sharedData`) and its worker gives the rows. This module is everything between the two:
//!
//! * **Nothing is shared until the person says so**, once for each reading app and set, by name (`net_ask::SHARED`). A set that has a
//!   field more one day is asked about again. An agent acting through an app gets what the app was allowed and never raises the question.
//! * **A reader gets the declared fields and nothing else.** Each value is held against its kind here, whatever the worker answered. The rows
//!   of a set that says what kind of record they are also carry the record's id ([`ROW_ID`]), so that two apps can mean the same one.
//! * **An app finds others by the kind of record it named when it was installed** (`kinds`), and hears of no other set it may not read.
//! * **Changes without polling.** A write to the offering app's storage makes the host read what is watched again, once for everybody,
//!   and tell the readers when the rows are different (`app.event`, name [`EVENT`]). The event has no rows in it.
//! * **Stopping works at once**: every read asks the grant again, and [`taken`] ends the watches when a grant goes.
//!
//! Rows are held in memory only, and only while somebody watches them.

use crate::api::JsonBody;
use crate::auth::Caller;
use crate::error::ApiResult;
use crate::net_ask::{self, Question, SHARED};
use crate::state::{HostState, S};
use crate::{apps, dispatch};
use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::shared_data::{FieldKind, SharedSet, KINDS, ROW_ID, ROW_WAS, ROW_WAS_MAX};
use mini_contract::{now_ms, ActionDef, Actor, CapCall, CapOutput, Context, ErrorCode, Event, Grant, Handler, InstalledApp, MiniError, MiniResult, RequestKind, RuleDecision, SideEffect};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

pub const CAPABILITY: &str = mini_contract::shared_data::CAPABILITY;
/// The name of the `app.event` that says a watched set has other rows, or that the watch ended.
pub const EVENT: &str = "shared.data";
/// The worker's handler for the rows: in no manifest, so only the host reaches it.
const HOST_CALL: &str = "shared.data.host.v1";
const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// A watch lasts this long after it was made or renewed. The SDK renews at half of it.
const LEASE_MS: i64 = 90_000;
const TICK: Duration = Duration::from_secs(5);
/// Read again without a write after this long: "due today" is another set of rows tomorrow.
const AGAIN_MS: i64 = 60_000;
/// A change is often several writes.
const SETTLE: Duration = Duration::from_millis(250);
const WATCHES_PER_APP: usize = 32;
const WATCHES: usize = 256;
pub const MAX_ROWS: usize = 500;
const MAX_TEXT: usize = 2_000;
const MAX_ID: usize = 200;
const MAX_BYTES: usize = 512 * 1024;
/// After a no or a stop, the same question is not put again for this long.
const NO_MS: i64 = 10 * 60_000;

#[derive(Default)]
pub struct SharedData(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    watches: HashMap<String, Watch>,
    /// What the watched sets had when they were last read.
    seen: HashMap<Key, Seen>,
    /// One read of a set at a time.
    flights: HashMap<Key, Arc<tokio::sync::Mutex<()>>>,
    ticking: bool,
    /// (reader, provider, set) the person said no to, and when.
    refused: HashMap<(String, String, String), i64>,
}
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Key {
    /// The workspace and project, as text: what is one there is another set of rows elsewhere.
    place: String,
    app: String,
    set: String,
}
struct Seen {
    ctx: Context,
    rows: Arc<Value>,
    changed_at: i64,
    read_at: i64,
    /// A read for a change is on its way, so the writes that belong to the same change start no other.
    waiting: bool,
    /// The worker is giving the rows now: what it writes meanwhile is its own bookkeeping, not a change.
    reading: bool,
}
impl Seen {
    /// A confirmed source refusal retires the cached rows, not the reader's separate grant.
    fn source_unavailable(&mut self, now: i64) -> bool {
        let changed = !self.rows.is_null();
        if changed {
            self.rows = Arc::new(Value::Null);
            self.changed_at = now;
        }
        self.read_at = now;
        changed
    }
}
struct Watch {
    reader: String,
    ctx: Context,
    key: Key,
    until: i64,
}

fn lock(s: &SharedData) -> MutexGuard<'_, Inner> {
    s.0.lock().unwrap_or_else(|e| e.into_inner())
}
fn place_of(ctx: &Context) -> String {
    serde_json::to_string(ctx).unwrap_or_default()
}

// ---------------------------------------------------------------- what is offered

struct Offered {
    app: Arc<InstalledApp>,
    set: SharedSet,
}

/// One answer for an app that is not here, is off, or offers no such set.
fn none() -> MiniError {
    MiniError::not_found("No app here shares that data.").with_detail(json!({ "reason": "not_offered" }))
}

fn offered(state: &HostState, ctx: &Context, app: &str, set: &str) -> MiniResult<Offered> {
    let app = apps::visible_app_arc(state, ctx, app)?.filter(|a| a.enabled).ok_or_else(none)?;
    let set = app.manifest.shared_data.iter().find(|s| s.id == set).cloned().ok_or_else(none)?;
    Ok(Offered { app, set })
}

fn field_ids(set: &SharedSet) -> Vec<&str> {
    let mut ids: Vec<&str> = set.fields.iter().map(|f| f.id.as_str()).collect();
    ids.sort_unstable();
    ids
}
fn is_for(c: &Value, app: &str, set: &str) -> bool {
    c["app"] == json!(app) && c["set"] == json!(set)
}
/// The yes covers this set as it is now: a field that came later was not on the card.
fn covers(c: &Value, app: &str, set: &SharedSet) -> bool {
    is_for(c, app, &set.id) && c["fields"].as_array().is_some_and(|had| set.fields.iter().all(|f| had.iter().any(|h| h == &json!(f.id))))
}
/// What a yes to this set says.
fn yes_for(app: &InstalledApp, set: &SharedSet) -> Value {
    json!({ "app": app.id, "set": set.id, "fields": field_ids(set), "appName": app.manifest.name, "title": set.title })
}
pub(crate) fn yes_to(app: &InstalledApp, set: &str) -> Option<Value> {
    app.manifest.shared_data.iter().find(|s| s.id == set).map(|s| yes_for(app, s))
}
/// The person allowed it on their page: an earlier no is forgotten.
pub(crate) fn forget_no(state: &HostState, reader: &str, app: &str, set: &str) {
    lock(&state.shareddata).refused.remove(&(reader.into(), app.into(), set.into()));
}
fn yes_of(state: &S, reader: &InstalledApp, o: &Offered) -> MiniResult<Option<String>> {
    net_ask::said_yes(state, reader, SHARED, &|c| covers(c, &o.app.id, &o.set))
}

// ---------------------------------------------------------------- the person's yes

async fn allowed(state: &S, call: &CapCall, reader: &InstalledApp, o: &Offered) -> MiniResult<()> {
    if yes_of(state, reader, o)?.is_some() {
        return Ok(());
    }
    let no_key = (reader.id.clone(), o.app.id.clone(), o.set.id.clone());
    let from = &o.app.manifest.name;
    crate::made_access::set_closed(state, reader, &o.app, &o.set.id)?;
    if lock(&state.shareddata).refused.get(&no_key).is_some_and(|at| now_ms() - at < NO_MS) {
        return Err(MiniError::forbidden(format!("You did not let {} read “{}” from {from}.", reader.manifest.name, o.set.title)).with_detail(json!({ "reason": "said_no" })));
    }
    let names: Vec<&str> = o.set.fields.iter().map(|f| f.name.as_str()).collect();
    let question = Question {
        capability: SHARED,
        kind: RequestKind::Capability,
        constraints: yes_for(&o.app, &o.set),
        same: &["app", "set", "fields"],
        host: o.app.id.clone(),
        place: from.clone(),
        summary: format!("{} wants to read “{}” from {from}", reader.manifest.name, o.set.title),
        what: format!("Read “{}”", o.set.title),
        where_sub: format!("{}{}", where_words(&o.set.id), crate::made_access::lists_words(reader)),
        // All of it: a manifest whose names do not fit here is not accepted (mini_contract::shared_data).
        what_sub: Some(names.join(", ")),
        sends: Vec::new(),
        undo_sub: "You can stop this at any time",
        title: format!("Read “{}” from {from}", o.set.title),
    };
    let answer = net_ask::allowed(state, &call.actor, reader, &call.context, question).await;
    if answer.as_ref().is_err_and(|e| e.code == ErrorCode::RequestDenied) {
        refuse(state, no_key);
    }
    answer
}
/// Whose the rows are and how far the yes goes: it is for the app and the set, in each workspace the person opens the app in. A set
/// that a team shares has an id that begins with `team-` (developer/shared-data.md).
fn where_words(set: &str) -> &'static str {
    if set == "team" || set.starts_with("team-") {
        "What your team shares, in every workspace you use it in"
    } else {
        "On this computer, in every workspace you use it in"
    }
}
fn refuse(state: &HostState, key: (String, String, String)) {
    let mut all = lock(&state.shareddata);
    let now = now_ms();
    all.refused.retain(|_, at| now - *at < NO_MS);
    all.refused.insert(key, now);
}

/// What the caller named, once it may read it. An agent is told the same for what is not here and for what is not allowed.
async fn may(state: &S, reader: &InstalledApp, call: &CapCall) -> MiniResult<Offered> {
    let text = |k: &str| call.args.get(k).and_then(Value::as_str).filter(|s| !s.is_empty() && s.len() <= 100).ok_or_else(|| MiniError::invalid(format!("`{k}` is missing: say which app, and which set of its data.")));
    let (app, set) = (text("app")?, text("set")?);
    let found = offered(state, &call.context, app, set);
    if call.actor.is_agentic() {
        let ok = match &found {
            Ok(o) => yes_of(state, reader, o)?.is_some(),
            Err(_) => false,
        };
        if !ok {
            return Err(MiniError::forbidden(format!("The person has not let {} read that data. They are asked when they open the app themselves.", reader.manifest.name)).with_detail(json!({ "reason": "not_allowed_yet" })));
        }
    }
    // Why it is not there is said only to an app that was let read it before.
    let o = found.map_err(|e| crate::made_access::set_away(state, &call.context, reader, app, set).unwrap_or(e))?;
    allowed(state, call, reader, &o).await?;
    Ok(o)
}

// ---------------------------------------------------------------- the rows

/// The rows with the declared fields only, each of its kind or null.
fn checked(set: &SharedSet, said: &Value) -> MiniResult<Value> {
    let bad = |why: &str| MiniError::new(ErrorCode::UpstreamError, format!("“{}” could not be read: {why}.", set.title)).with_detail(json!({ "reason": "bad_rows" }));
    let rows = said["rows"].as_array().ok_or_else(|| bad("the app gave no rows"))?;
    let mut out = Vec::with_capacity(rows.len().min(MAX_ROWS));
    for row in rows.iter().take(MAX_ROWS) {
        let row = row.as_object().ok_or_else(|| bad("a row is not one"))?;
        let mut clean = Map::new();
        for f in &set.fields {
            let v = row.get(&f.id).unwrap_or(&Value::Null);
            let v = match (f.kind, v) {
                (FieldKind::Text, Value::String(s)) => json!(s.chars().take(MAX_TEXT).collect::<String>()),
                (FieldKind::Number, Value::Number(_)) | (FieldKind::Flag, Value::Bool(_)) => v.clone(),
                (FieldKind::Time, Value::Number(n)) if n.as_i64().is_some() => v.clone(),
                (FieldKind::Date, Value::String(s)) if is_day(s) => v.clone(),
                _ => Value::Null,
            };
            clean.insert(f.id.clone(), v);
        }
        if set.record.is_some() {
            // Whole or not at all: a cut id would be another record's.
            let id = |v: &Value| v.as_str().filter(|s| !s.is_empty() && s.len() <= MAX_ID && !s.chars().any(char::is_control)).map(|s| json!(s));
            clean.insert(ROW_ID.into(), row.get(ROW_ID).and_then(id).unwrap_or(Value::Null));
            let was: Vec<Value> = row.get(ROW_WAS).and_then(Value::as_array).map(|l| l.iter().filter_map(id).take(ROW_WAS_MAX).collect()).unwrap_or_default();
            if !was.is_empty() {
                clean.insert(ROW_WAS.into(), Value::Array(was));
            }
        }
        out.push(Value::Object(clean));
    }
    let out = Value::Array(out);
    if out.to_string().len() > MAX_BYTES {
        return Err(bad("it is too large"));
    }
    Ok(out)
}
fn is_day(s: &str) -> bool {
    let b = s.as_bytes();
    let num = |r: std::ops::Range<usize>| s.get(r).and_then(|p| p.parse::<u32>().ok()).unwrap_or(0);
    b.len() == 10 && b.iter().enumerate().all(|(i, c)| if i == 4 || i == 7 { *c == b'-' } else { c.is_ascii_digit() }) && (1..=12).contains(&num(5..7)) && (1..=31).contains(&num(8..10))
}

/// The worker bridge keeps a recognized Mini error code and nests its original detail.
/// Only the explicit room-read refusal is a source retirement, never a generic failure or grant denial.
fn refused_source(e: &MiniError) -> bool {
    e.code == ErrorCode::Forbidden && e.detail.as_ref().and_then(|d| d["detail"]["code"].as_str()) == Some("collab_forbidden")
}

async fn ask_worker(state: &S, ctx: &Context, o: &Offered) -> MiniResult<Value> {
    let gone = || MiniError::new(ErrorCode::UnsupportedRole, format!("{} cannot give its data here.", o.app.manifest.name)).with_detail(json!({ "reason": "no_worker" }));
    let worker = state.worker.clone().ok_or_else(gone)?;
    apps::migrate::check_open(state, &o.app)?;
    let mut target = (*o.app).clone();
    let action: ActionDef = serde_json::from_value(json!({ "id": HOST_CALL, "title": "Give shared data", "handler": Handler::Worker, "sideEffect": SideEffect::None, "timeoutMs": READ_TIMEOUT.as_millis() as u64 })).map_err(|e| MiniError::internal(e.to_string()))?;
    Arc::make_mut(&mut target.manifest).actions = vec![action];
    let call = worker.run(target, HOST_CALL.into(), json!({ "set": o.set.id }), Actor::App { app_id: o.app.id.clone() }, ctx.clone(), None, crate::env::host_env(state));
    let failed = |code, detail: &str| MiniError::new(code, format!("{} could not give “{}” now.", o.app.manifest.name, o.set.title)).with_detail(json!({ "reason": detail }));
    match tokio::time::timeout(READ_TIMEOUT + Duration::from_secs(2), call).await {
        Err(_) => Err(failed(ErrorCode::Timeout, "too_slow")),
        // What the offering app says went wrong is its own: the reader is another app.
        Ok(Err(e)) => {
            tracing::warn!(app = %o.app.id, set = %o.set.id, code = ?e.code, "shared data was not given");
            Err(failed(ErrorCode::UpstreamError, if refused_source(&e) { "source_unavailable" } else { "failed" }))
        }
        Ok(Ok(said)) => checked(&o.set, &said),
    }
}

fn key_of(ctx: &Context, o: &Offered) -> Key {
    Key { place: place_of(ctx), app: o.app.id.clone(), set: o.set.id.clone() }
}

/// Reads the set, one at a time, and keeps what it had for its watchers. Whether it is different from the last time.
async fn read(state: &S, ctx: &Context, o: &Offered) -> MiniResult<(Arc<Value>, i64, bool)> {
    let key = key_of(ctx, o);
    let turn = {
        let mut all = lock(&state.shareddata);
        all.flights.retain(|k, f| k == &key || Arc::strong_count(f) > 1);
        all.flights.entry(key.clone()).or_default().clone()
    };
    let _turn = turn.lock().await;
    let mark = |on: bool| {
        if let Some(s) = lock(&state.shareddata).seen.get_mut(&key) {
            s.reading = on;
        }
    };
    mark(true);
    let rows = ask_worker(state, ctx, o).await;
    mark(false);
    let rows = match rows {
        Err(e) if e.detail.as_ref().and_then(|d| d["reason"].as_str()) == Some("source_unavailable") => {
            let changed = lock(&state.shareddata).seen.get_mut(&key).is_some_and(|s| s.source_unavailable(now_ms()));
            // Tell the existing authorized watches to read again. No row or source detail is sent.
            // The null sentinel also lets a later confirmed empty table recover as a change.
            if changed { spread(state, &key); }
            return Err(e);
        }
        other => other?,
    };
    let (rows, now) = (Arc::new(rows), now_ms());
    let mut all = lock(&state.shareddata);
    let Some(s) = all.seen.get_mut(&key) else {
        return Ok((rows, now, false));
    };
    let changed = *s.rows != *rows;
    if changed {
        (s.rows, s.changed_at) = (rows.clone(), now);
    }
    s.read_at = now;
    Ok((rows, s.changed_at, changed))
}

fn answer(o: &Offered, rows: &Value, changed_at: i64) -> Value {
    json!({ "app": o.app.id, "appName": o.app.manifest.name, "set": o.set.id, "title": o.set.title, "fields": o.set.fields, "record": o.set.record, "rows": rows, "at": now_ms(), "changedAt": changed_at })
}

fn tell(state: &HostState, reader: &str, data: Value) {
    state.emit(Event::new("app.event", json!({ "name": EVENT, "data": data })).for_app(reader));
}

/// A call that goes on after the call: both apps are still here and on, and the yes still stands.
fn still_may(state: &HostState, reader: &str, ctx: &Context, key: &Key) -> bool {
    let check = || -> MiniResult<bool> {
        let Some(r) = apps::visible_app_arc(state, ctx, reader)?.filter(|a| a.enabled) else { return Ok(false) };
        let o = offered(state, ctx, &key.app, &key.set)?;
        crate::made_access::set_closed(state, &r, &o.app, &o.set.id)?;
        dispatch::grant_constraints(state, &r, CAPABILITY)?;
        Ok(yeses(state)?.iter().any(|g| g.app_id == r.id && covers(&g.constraints, &o.app.id, &o.set)))
    };
    check().unwrap_or(false)
}

fn yeses(state: &HostState) -> MiniResult<Vec<Grant>> {
    let live = |g: &Grant| g.expires_at.is_none_or(|at| at > now_ms());
    Ok(state.store.grant_list(None)?.into_iter().filter(|g| g.capability == SHARED && g.decision == RuleDecision::Allow && g.granted_by == dispatch::GRANTED_BY_REQUEST && live(g)).collect())
}

/// Every set another app here offers that `reader` may read, or `all` of them, with whether it may.
fn sets_for(state: &S, reader: &InstalledApp, call: &CapCall, all: bool) -> MiniResult<Vec<(SharedSet, Value)>> {
    let mut sets = Vec::new();
    for app in apps::visible_apps(state, &call.context)?.into_iter().filter(|a| a.enabled && a.id != reader.id && !a.manifest.shared_data.is_empty()) {
        let app = Arc::new(app);
        for set in &app.manifest.shared_data {
            let o = Offered { app: app.clone(), set: set.clone() };
            let yes = yes_of(state, reader, &o)?.is_some();
            if yes || all {
                let mut line = json!({ "app": app.id, "appName": app.manifest.name, "set": set.id, "title": set.title, "description": set.description, "fields": set.fields, "record": set.record, "allowed": yes });
                // Turned off by the person: a question would change nothing, so the app can say where to turn it on.
                if let Some(e) = (!yes).then(|| crate::made_access::set_closed(state, reader, &o.app, &o.set.id).err()).flatten() {
                    line["says"] = json!(e.message);
                }
                sets.push((o.set, line));
            }
        }
    }
    Ok(sets)
}

pub(crate) async fn call(state: &S, reader: &InstalledApp, call: CapCall) -> MiniResult<CapOutput> {
    let out = match call.op.as_str() {
        // What this app may read. Mini's own apps also hear what there is to ask for, when a person uses them.
        "list" => {
            let all = apps::is_first_party(reader) && !call.actor.is_agentic();
            json!({ "sets": sets_for(state, reader, &call, all)?.into_iter().map(|(_, line)| line).collect::<Vec<_>>() })
        }
        // The same, and every app that keeps records of the kinds this app was allowed to look for: the person, not an agent, can then be asked.
        "find" => {
            let limits = dispatch::grant_constraints(state, reader, CAPABILITY)?;
            let kinds: Vec<&str> = limits[KINDS].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
            let of_kind = |set: &SharedSet| set.record.as_ref().is_some_and(|r| kinds.contains(&r.kind.as_str()));
            let sets = sets_for(state, reader, &call, !call.actor.is_agentic())?;
            let sets: Vec<Value> = sets.into_iter().filter(|(set, _)| of_kind(set)).map(|(_, line)| line).collect();
            // `known`: what the app read before. Why one of those is not here now is said without a question.
            let known: Vec<Value> = call.args["known"].as_array().into_iter().flatten().take(12).cloned().collect();
            let away: Vec<Value> = known
                .iter()
                .filter(|k| !sets.iter().any(|s| s["app"] == k["app"] && s["set"] == k["set"]))
                .filter_map(|k| {
                    let (app, set) = (k["app"].as_str()?, k["set"].as_str()?);
                    let e = crate::made_access::set_away(state, &call.context, reader, app, set)?;
                    Some(json!({ "app": app, "set": set, "says": e.message }))
                })
                .collect();
            let mut out = json!({ "sets": sets });
            if !away.is_empty() {
                out["away"] = json!(away);
            }
            out
        }
        "read" => {
            let o = may(state, reader, &call).await?;
            let (rows, changed_at, changed) = read(state, &call.context, &o).await?;
            if changed {
                spread(state, &key_of(&call.context, &o));
            }
            used(state, reader, &o)?;
            answer(&o, &rows, changed_at)
        }
        "watch" => watch(state, reader, &call).await?,
        "unwatch" => {
            let id = call.args.get("watchId").and_then(Value::as_str).unwrap_or_default();
            let mut all = lock(&state.shareddata);
            let mine = all.watches.get(id).is_some_and(|w| w.reader == reader.id);
            if mine {
                all.watches.remove(id);
                forget(&mut all);
            }
            json!({ "ended": mine })
        }
        op => return Err(MiniError::not_found(format!("{CAPABILITY} has no operation {op}."))),
    };
    Ok(CapOutput::Json(out))
}

/// For "last read" on the person's page.
fn used(state: &S, reader: &InstalledApp, o: &Offered) -> MiniResult<()> {
    if let Some(id) = yes_of(state, reader, o)? {
        crate::trust::note_use(state, &format!("grant:{id}"), &format!("cap:{SHARED}"));
    }
    crate::made_access::set_used(state, reader, &o.app, &o.set.id)
}

// ---------------------------------------------------------------- watching

fn forget(all: &mut Inner) {
    let Inner { watches, seen, .. } = all;
    seen.retain(|k, _| watches.values().any(|w| &w.key == k));
}

async fn watch(state: &S, reader: &InstalledApp, call: &CapCall) -> MiniResult<Value> {
    if let Some(id) = call.args.get("watchId").and_then(Value::as_str) {
        let mut all = lock(&state.shareddata);
        let w = all.watches.get_mut(id).filter(|w| w.reader == reader.id).ok_or_else(|| MiniError::not_found("That watch has ended. Start it again."))?;
        w.until = now_ms() + LEASE_MS;
        return Ok(json!({ "watchId": id, "leaseMs": LEASE_MS }));
    }
    let o = may(state, reader, call).await?;
    let (id, key, ctx) = (mini_contract::new_id("sd"), key_of(&call.context, &o), call.context.clone());
    let start = {
        let mut all = lock(&state.shareddata);
        let now = now_ms();
        all.watches.retain(|_, w| w.until > now);
        if all.watches.values().filter(|w| w.reader == reader.id).count() >= WATCHES_PER_APP || all.watches.len() >= WATCHES {
            return Err(MiniError::new(ErrorCode::Conflict, format!("An app can watch {WATCHES_PER_APP} sets at a time. End one first.")).with_detail(json!({ "reason": "too_many" })));
        }
        // Before the first read, so that a change during it is heard.
        all.watches.insert(id.clone(), Watch { reader: reader.id.clone(), ctx: ctx.clone(), key: key.clone(), until: now + LEASE_MS });
        all.seen.entry(key).or_insert_with(|| Seen { ctx: ctx.clone(), rows: Arc::new(Value::Null), changed_at: now, read_at: now, waiting: false, reading: false });
        !std::mem::replace(&mut all.ticking, true)
    };
    if start {
        tokio::spawn(ticker(Arc::downgrade(state)));
    }
    let first = read(state, &ctx, &o).await;
    let mut out = json!({ "watchId": id, "leaseMs": LEASE_MS });
    match first {
        Ok((rows, at, _)) => {
            used(state, reader, &o)?;
            out["data"] = answer(&o, &rows, at);
        }
        // The app may give them in a minute, so this is no reason not to watch.
        Err(e) => out["problem"] = json!({ "code": e.detail.as_ref().and_then(|d| d["reason"].as_str()).unwrap_or("error"), "says": e.message }),
    }
    Ok(out)
}

/// Tells everybody who watches `key` that it has other rows, or that their watch is over.
fn spread(state: &HostState, key: &Key) {
    let watching: Vec<(String, String, Context)> = lock(&state.shareddata).watches.iter().filter(|(_, w)| &w.key == key).map(|(id, w)| (id.clone(), w.reader.clone(), w.ctx.clone())).collect();
    for (id, reader, ctx) in watching {
        if still_may(state, &reader, &ctx, key) {
            tell(state, &reader, json!({ "watchId": id, "changed": true }));
        } else {
            end(state, &id, &reader);
        }
    }
}
fn end(state: &HostState, id: &str, reader: &str) {
    let mut all = lock(&state.shareddata);
    let was = all.watches.remove(id).is_some();
    forget(&mut all);
    drop(all);
    if was {
        tell(state, reader, json!({ "watchId": id, "ended": true }));
    }
}

/// A grant of `reader` is gone: its watches that no longer have a yes end now.
pub(crate) fn taken(state: &HostState, reader: &str) {
    let watching: Vec<(String, Context, Key)> = lock(&state.shareddata).watches.iter().filter(|(_, w)| w.reader == reader).map(|(id, w)| (id.clone(), w.ctx.clone(), w.key.clone())).collect();
    for (id, ctx, key) in watching {
        if !still_may(state, reader, &ctx, &key) {
            end(state, &id, reader);
        }
    }
}

/// `provider` is no longer installed anywhere, or comes for the first time: what the person allowed others to read of an app with this
/// id is over, and the next one is asked about by its own name.
pub(crate) fn provider_gone(state: &HostState, provider: &str) -> MiniResult<()> {
    let mut readers: Vec<String> = Vec::new();
    for g in state.store.grant_list(None)?.into_iter().filter(|g| g.capability == SHARED && g.constraints["app"] == json!(provider)) {
        state.store.grant_delete(&g.id)?;
        if !readers.contains(&g.app_id) {
            readers.push(g.app_id);
        }
    }
    lock(&state.shareddata).refused.retain(|(_, app, _), _| app != provider);
    for reader in readers {
        taken(state, &reader);
    }
    Ok(())
}

/// An app wrote to its storage: what others watch of it is read again, a moment later. Cheap when nobody watches.
pub(crate) fn wrote(state: &S, app: &str, ctx: &Context) {
    let keys: Vec<Key> = {
        let mut all = lock(&state.shareddata);
        if all.seen.is_empty() {
            return;
        }
        let place = place_of(ctx);
        all.seen
            .iter_mut()
            .filter(|(k, s)| k.app == app && k.place == place && !s.waiting && !s.reading)
            .map(|(k, s)| {
                s.waiting = true;
                k.clone()
            })
            .collect()
    };
    for key in keys {
        let state = Arc::downgrade(state);
        tokio::spawn(async move {
            tokio::time::sleep(SETTLE).await;
            let Some(state) = state.upgrade() else { return };
            // From here a write counts again.
            if let Some(s) = lock(&state.shareddata).seen.get_mut(&key) {
                s.waiting = false;
            }
            look(&state, &key).await;
        });
    }
}

/// Checks whether a watched `Context` belongs to a Portal collab scope `(account, org, workspace_id, project_id)`.
fn ctx_matches_collab(ctx: &Context, account: &str, org: &str, workspace_id: Option<&str>, project_id: Option<&str>) -> bool {
    if ctx.account.as_deref() != Some(account) || ctx.org.as_deref() != Some(org) {
        return false;
    }
    if let Some(ws) = workspace_id {
        let raw_ws = ctx.workspace.strip_prefix(&format!("{account}/")).unwrap_or(&ctx.workspace);
        if raw_ws != ws {
            return false;
        }
    }
    if let Some(pid) = project_id {
        if ctx.project.as_deref() != Some(pid) {
            return false;
        }
    }
    true
}

/// A Portal collab room of `app` changed (via SSE `collab.ops` or local `/collab/.../ops`): re-read any matching watched sets.
/// Also while one is being read: a worker only reads rooms while it gives its rows, so this is never its own doing, and that read may be older.
pub(crate) fn collab_changed(state: &S, app: &str, account: &str, org: &str, workspace_id: Option<&str>, project_id: Option<&str>) {
    let keys: Vec<Key> = {
        let mut all = lock(&state.shareddata);
        if all.seen.is_empty() {
            return;
        }
        all.seen
            .iter_mut()
            .filter(|(k, s)| k.app == app && !s.waiting && ctx_matches_collab(&s.ctx, account, org, workspace_id, project_id))
            .map(|(k, s)| {
                s.waiting = true;
                k.clone()
            })
            .collect()
    };
    for key in keys {
        let state = Arc::downgrade(state);
        tokio::spawn(async move {
            tokio::time::sleep(SETTLE).await;
            let Some(state) = state.upgrade() else { return };
            if let Some(s) = lock(&state.shareddata).seen.get_mut(&key) {
                s.waiting = false;
            }
            look(&state, &key).await;
        });
    }
}

/// A Portal resync happened for `(account, org)`: refresh every watched set in that org so reconnecting updates live feeds immediately.
pub(crate) fn collab_resync(state: &S, account: &str, org: &str) {
    let keys: Vec<Key> = {
        let mut all = lock(&state.shareddata);
        if all.seen.is_empty() {
            return;
        }
        all.seen
            .iter_mut()
            .filter(|(_, s)| !s.waiting && ctx_matches_collab(&s.ctx, account, org, None, None))
            .map(|(k, s)| {
                s.waiting = true;
                k.clone()
            })
            .collect()
    };
    for key in keys {
        let state = Arc::downgrade(state);
        tokio::spawn(async move {
            tokio::time::sleep(SETTLE).await;
            let Some(state) = state.upgrade() else { return };
            if let Some(s) = lock(&state.shareddata).seen.get_mut(&key) {
                s.waiting = false;
            }
            look(&state, &key).await;
        });
    }
}

async fn look(state: &S, key: &Key) {
    let Some(ctx) = lock(&state.shareddata).seen.get(key).map(|s| s.ctx.clone()) else { return };
    let Ok(o) = offered(state, &ctx, &key.app, &key.set) else {
        spread(state, key);
        return;
    };
    match read(state, &ctx, &o).await {
        Ok((_, _, true)) => spread(state, key),
        Ok(_) => {}
        // Asked again with the next write or in a minute; the readers keep the rows they have.
        Err(_) => {
            if let Some(s) = lock(&state.shareddata).seen.get_mut(key) {
                s.read_at = now_ms();
            }
        }
    }
}

/// Runs while somebody watches something.
async fn ticker(state: std::sync::Weak<HostState>) {
    loop {
        tokio::time::sleep(TICK).await;
        let Some(state) = state.upgrade() else { return };
        let (watching, due) = {
            let (mut all, now) = (lock(&state.shareddata), now_ms());
            all.watches.retain(|_, w| w.until > now);
            forget(&mut all);
            if all.watches.is_empty() {
                all.ticking = false;
                return;
            }
            let watching: Vec<(String, String, Context, Key)> = all.watches.iter().map(|(id, w)| (id.clone(), w.reader.clone(), w.ctx.clone(), w.key.clone())).collect();
            (watching, all.seen.iter().filter(|(_, s)| now - s.read_at >= AGAIN_MS && !s.waiting).map(|(k, _)| k.clone()).collect::<Vec<_>>())
        };
        // An app turned off or removed, or a yes that ran out: no grant was taken back that would have said so.
        for (id, reader, ctx, key) in watching {
            if !still_may(&state, &reader, &ctx, &key) {
                end(&state, &id, &reader);
            }
        }
        for key in due {
            look(&state, &key).await;
        }
    }
}

// ---------------------------------------------------------------- the person's page

/// Every set the apps here offer, and who reads it. Shell only.
fn overview(state: &S) -> MiniResult<Value> {
    let ctx = state.current_context()?;
    let (here, yeses) = (apps::visible_apps(state, &ctx)?, yeses(state)?);
    let name = |id: &str| here.iter().find(|a| a.id == id).map(|a| a.manifest.name.clone());
    let now = now_ms();
    let watched: Vec<(String, String, String)> = lock(&state.shareddata).watches.values().filter(|w| w.until > now).map(|w| (w.reader.clone(), w.key.app.clone(), w.key.set.clone())).collect();
    let mut sets = Vec::new();
    for app in here.iter().filter(|a| a.enabled) {
        for set in &app.manifest.shared_data {
            let mut readers: Vec<Value> = Vec::new();
            for g in yeses.iter().filter(|g| is_for(&g.constraints, &app.id, &set.id)) {
                let last = crate::trust::uses_of(state, &format!("grant:{}", g.id)).1;
                let Some(n) = name(&g.app_id) else { continue };
                if let Some(r) = readers.iter_mut().find(|r| r["app"] == json!(g.app_id)) {
                    r["lastReadAt"] = json!(r["lastReadAt"].as_i64().max(last));
                    continue;
                }
                readers.push(json!({ "app": g.app_id, "name": n, "since": g.created_at, "lastReadAt": last,
                    "live": watched.iter().any(|w| w.0 == g.app_id && w.1 == app.id && w.2 == set.id) }));
            }
            sets.push(json!({ "app": app.id, "appName": app.manifest.name, "set": set.id, "title": set.title, "description": set.description, "fields": set.fields, "record": set.record, "readers": readers }));
        }
    }
    Ok(json!({ "sets": sets }))
}

async fn http_overview(State(s): State<S>, c: Caller) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    Ok(Json(overview(&s)?))
}

#[derive(Deserialize)]
struct Stop {
    app: String,
    set: String,
    /// One reader; without it, all of them.
    reader: Option<String>,
}
async fn http_stop(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Stop>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let mut stopped: Vec<String> = Vec::new();
    for g in yeses(&s)?.into_iter().filter(|g| is_for(&g.constraints, &b.app, &b.set) && b.reader.as_ref().is_none_or(|r| r == &g.app_id)) {
        // The same as striking its line in the Trust ledger, which logs it, ends its watches (`taken`) and can put it back.
        refuse(&s, (g.app_id.clone(), b.app.clone(), b.set.clone()));
        crate::trust::revoke(&s, &format!("grant:{}", g.id))?;
        if !stopped.contains(&g.app_id) {
            stopped.push(g.app_id);
        }
    }
    Ok(Json(json!({ "stopped": stopped })))
}

pub fn router(state: S) -> Router {
    Router::new().route("/api/v1/shared-data", get(http_overview)).route("/api/v1/shared-data/stop", post(http_stop)).with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_confirmed_room_refusal_retires_the_sources_cached_rows() {
        let refusal = MiniError::forbidden("fictional source detail").with_detail(json!({"detail":{"code":"collab_forbidden"}}));
        assert!(refused_source(&refusal));
        assert!(!refused_source(&MiniError::forbidden("ordinary refusal")));
        assert!(!refused_source(&MiniError::new(ErrorCode::UpstreamError, "offline").with_detail(json!({"detail":{"code":"collab_forbidden"}}))));
        let mut s = Seen {
            ctx: Context { account: None, org: None, workspace: "local:fixture".into(), project: None },
            rows: Arc::new(json!([{"name":"fictional"}])), changed_at: 1, read_at: 1, waiting: false, reading: false,
        };
        assert!(s.source_unavailable(2));
        assert!(s.rows.is_null());
        assert_eq!((s.changed_at, s.read_at), (2, 2));
        assert!(!s.source_unavailable(3), "no repeated changed notification");
        assert_eq!((s.changed_at, s.read_at), (2, 3));
        assert_ne!(*s.rows, json!([]), "a fresh authorized empty set can recover");
    }

    #[test]
    fn a_reader_gets_the_declared_fields_of_the_right_kind_and_nothing_else() {
        let set: SharedSet = serde_json::from_value(json!({ "id": "s", "title": "S", "description": "d", "fields": [
            { "id": "name", "name": "Name", "kind": "text" }, { "id": "day", "name": "Day", "kind": "date" }, { "id": "n", "name": "N", "kind": "number" }, { "id": "at", "name": "At", "kind": "time" }, { "id": "on", "name": "On", "kind": "flag" }] })).unwrap();
        let rows = checked(&set, &json!({ "rows": [{ "name": "a", "day": "2026-12-31", "n": 1.5, "at": 5, "on": true, "secret": "x" }, { "name": 4, "day": "2026-13-01", "n": "1", "at": 1.5, "on": 1 }] })).unwrap();
        assert_eq!(rows, json!([{ "name": "a", "day": "2026-12-31", "n": 1.5, "at": 5, "on": true }, { "name": null, "day": null, "n": null, "at": null, "on": null }]));
        assert!(checked(&set, &json!({})).is_err());
        assert_eq!(checked(&set, &json!({ "rows": vec![json!({}); MAX_ROWS + 5] })).unwrap().as_array().unwrap().len(), MAX_ROWS);
    }

    #[test]
    fn a_row_carries_its_records_id_only_when_the_set_says_what_it_is() {
        let of = |record: Value| -> SharedSet { serde_json::from_value(json!({ "id": "s", "title": "S", "description": "d", "fields": [{ "id": "name", "name": "Name", "kind": "text" }], "record": record })).unwrap() };
        let said = json!({ "rows": [{ "_id": "r1", "_was": ["r0", 7, "", "x".repeat(MAX_ID + 1), "a\nb"], "name": "a" }, { "_id": "x".repeat(MAX_ID + 1), "name": "b" }, { "name": "c" }] });
        assert_eq!(checked(&of(Value::Null), &said).unwrap()[0], json!({ "name": "a" }));
        let rows = checked(&of(json!({ "kind": "thing", "one": "thing", "name": "name" })), &said).unwrap();
        assert_eq!(rows, json!([{ "_id": "r1", "_was": ["r0"], "name": "a" }, { "_id": null, "name": "b" }, { "_id": null, "name": "c" }]));
    }

    #[test]
    fn a_yes_does_not_cover_a_field_that_came_later() {
        let set = |f: &[&str]| -> SharedSet { serde_json::from_value(json!({ "id": "s", "title": "S", "description": "d", "fields": f.iter().map(|f| json!({ "id": f, "name": f, "kind": "text" })).collect::<Vec<_>>() })).unwrap() };
        let c = json!({ "app": "a.b", "set": "s", "fields": ["x", "y"] });
        assert!(covers(&c, "a.b", &set(&["x"])) && covers(&c, "a.b", &set(&["y", "x"])));
        assert!(!covers(&c, "a.b", &set(&["x", "z"])) && !covers(&c, "a.c", &set(&["x"])));
    }

    #[test]
    fn collab_context_matching_handles_workspace_and_project_scopes() {
        let ws_ctx = Context { account: Some("acc_1".into()), org: Some("org_1".into()), workspace: "acc_1/ws_1".into(), project: None };
        let pj_ctx = Context { account: Some("acc_1".into()), org: Some("org_1".into()), workspace: "acc_1/ws_1".into(), project: Some("prj_1".into()) };
        let personal = Context { account: None, org: None, workspace: "local:ws_1".into(), project: None };
        assert!(ctx_matches_collab(&ws_ctx, "acc_1", "org_1", Some("ws_1"), None));
        assert!(ctx_matches_collab(&pj_ctx, "acc_1", "org_1", Some("ws_1"), None));
        assert!(ctx_matches_collab(&pj_ctx, "acc_1", "org_1", Some("ws_1"), Some("prj_1")));
        assert!(!ctx_matches_collab(&ws_ctx, "acc_1", "org_1", Some("ws_1"), Some("prj_1")));
        assert!(!ctx_matches_collab(&pj_ctx, "acc_1", "org_1", Some("ws_1"), Some("prj_2")));
        assert!(!ctx_matches_collab(&ws_ctx, "acc_2", "org_1", Some("ws_1"), None));
        assert!(!ctx_matches_collab(&personal, "acc_1", "org_1", Some("ws_1"), None));
    }
}
