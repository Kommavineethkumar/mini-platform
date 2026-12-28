//! What one app made in Mini's Builder may read or change in another (CONTRACT § 3.21, "Between apps you made").
//!
//! One choice for each (using app, other app, kind of record), held here and not in the apps, so it stands for a page, a worker, a job and
//! whatever code an app carries:
//!
//! * **off**: nothing goes across, not the records and not a set of `shared.data`;
//! * **look**: what the install review or the question of `shared.data` allowed, and no more;
//! * **change**: looking, and the actions of that kind that change something. The person is asked once for each kind (`net_ask::CHANGE`).
//!
//! It only narrows. An app still needs its `actions.invoke` grant that names the exact action, or its yes for the set, and whoever's Mini
//! this is still gets no more of a shared list than their own membership opens. What the person does in Mini's own window or apps is
//! theirs, not the app's, and is not held here.

use crate::api::JsonBody;
use crate::auth::Caller;
use crate::error::ApiResult;
use crate::net_ask::{self, Question, CHANGE, SHARED};
use crate::state::{HostState, S};
use crate::{apps, dispatch, shareddata};
use axum::extract::{Query, State};
use axum::routing::get;
use axum::{Json, Router};
use mini_contract::{invoke_scope, new_id, now_ms, ActionDef, Actor, Context, ErrorCode, Event, Grant, InstalledApp, Manifest, MiniError, MiniResult, RequestKind, RuleDecision, Scope, ScopeKind, SideEffect};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

const NS: &str = "core:made-access";
/// The kind of what an app does as a whole: an action that belongs to no table.
const WHOLE: &str = "*";
/// "Last used" is for a person to read: written at most this often.
const NOTE_MS: i64 = 60_000;
/// After a no, the same question is not put again for this long, as for `shared.data`.
const NO_MS: i64 = 10 * 60_000;

/// (using app, other app, kind, how far) the person said no to, and when.
type No = (String, String, String, &'static str);
#[derive(Default)]
pub struct Refused(Mutex<HashMap<No, i64>>);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Level {
    Off,
    Look,
    Change,
}

/// What is kept for one choice. The names are the last ones seen, for the day the other app is not here.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Entry {
    /// `off` or `look`. Absent: nothing was chosen, so a change is asked about.
    limit: Option<Level>,
    app_name: String,
    title: String,
    looked_at: Option<i64>,
    changed_at: Option<i64>,
}

fn key(reader: &str, other: &str, kind: &str) -> String {
    format!("{reader} {other} {kind}")
}
fn entry(state: &HostState, reader: &str, other: &str, kind: &str) -> MiniResult<Entry> {
    Ok(state.store.kv_get(NS, &key(reader, other, kind))?.and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default())
}
fn keep(state: &HostState, reader: &str, other: &str, kind: &str, e: &Entry) -> MiniResult<()> {
    state.store.kv_set(NS, &key(reader, other, kind), &serde_json::to_value(e).map_err(|e| MiniError::internal(e.to_string()))?)
}

// ---------------------------------------------------------------- what stands under a choice

/// Builder names what it makes `local.<name>`, and nothing that comes with Mini is called so.
fn is_made_id(id: &str) -> bool {
    id.strip_prefix("local.").is_some_and(|n| !n.is_empty() && !n.contains('.'))
}
fn is_made(app: &InstalledApp) -> bool {
    is_made_id(&app.id) && !apps::is_first_party(app)
}
/// `local.crm.clients.list.v1` is `(local.crm, clients)`; `local.crm.tidy.v1`, which is of no table, is `(local.crm, *)`.
fn parts(action: &str) -> Option<(String, String)> {
    let words: Vec<&str> = action.split('.').collect();
    if words.len() < 4 || words[0] != "local" || words[1].is_empty() {
        return None;
    }
    Some((format!("local.{}", words[1]), if words.len() > 4 { words[2].to_string() } else { WHOLE.into() }))
}

/// What a person calls this kind: the table's own word, then the set's title, then the id with a capital.
fn title_of(m: &Manifest, kind: &str) -> Option<String> {
    let word = |v: &Value| v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(capital);
    if kind == WHOLE {
        return Some("What it does itself".into());
    }
    let mine = |a: &&ActionDef| parts(&a.id).is_some_and(|(app, k)| app == m.id && k == kind);
    let from_table = m.actions.iter().filter(mine).find_map(|a| word(&a.output["x-record"]["many"]));
    let from_set = || m.shared_data.iter().find(|s| s.id == kind).map(|s| s.title.clone());
    from_table.or_else(from_set).or_else(|| m.actions.iter().any(|a| mine(&a)).then(|| capital(&kind.replace(['-', '_'], " "))))
}
fn capital(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().chain(c).take(60).collect()).unwrap_or_default()
}

/// Others may see what this app keeps, so a yes to it can reach further than this computer.
fn is_for_a_team(m: &Manifest) -> bool {
    m.declares("collab.room").is_some() || m.actions.iter().any(|a| a.id.ends_with(".change-shared.v1"))
}
/// For the card: where what is read may go from here.
pub(crate) fn where_words(reader: &InstalledApp) -> String {
    if is_made(reader) && is_for_a_team(&reader.manifest) {
        "On this computer. It has lists your team can see".into()
    } else {
        "On this computer".into()
    }
}

fn said(reader: &InstalledApp, other: &InstalledApp, kind: &str, title: &str, level: Level) -> MiniError {
    let (name, from) = (&reader.manifest.name, &other.manifest.name);
    let words = match level {
        Level::Off => format!("You turned off “{title}” from {from} for {name}. You can turn it on again under “Shared between apps”."),
        _ => format!("You let {name} look at “{title}” in {from}, not change it. You can change that under “Shared between apps”."),
    };
    refusal(words, "not_let", &other.id, Some(from), kind)
}
fn refusal(words: String, reason: &str, app: &str, name: Option<&str>, kind: &str) -> MiniError {
    MiniError::forbidden(words).with_detail(json!({ "reason": reason, "app": app, "appName": name, "kind": kind }))
}

// ---------------------------------------------------------------- a call from one app to another

/// Whether the person closed this to `reader`. For calls that raise no question: an agent's, or a list of changes before it is shown.
pub(crate) fn closed(state: &HostState, reader: &InstalledApp, other: &InstalledApp, def: &ActionDef) -> MiniResult<()> {
    let Some(kind) = kind_between(reader, other, &def.id) else { return Ok(()) };
    let limit = entry(state, &reader.id, &other.id, &kind)?.limit;
    if limit == Some(Level::Off) || (limit == Some(Level::Look) && def.side_effect != SideEffect::None) {
        let title = title_of(&other.manifest, &kind).unwrap_or_else(|| kind.clone());
        return Err(said(reader, other, &kind, &title, limit.unwrap_or(Level::Off)));
    }
    Ok(())
}

/// Whether a choice stands between these two: the other was made here, and neither is one of Mini's own apps.
pub(crate) fn between(reader: &InstalledApp, other: &InstalledApp) -> bool {
    reader.id != other.id && is_made(other) && !apps::is_first_party(reader)
}

fn kind_between(reader: &InstalledApp, other: &InstalledApp, action: &str) -> Option<String> {
    if !between(reader, other) {
        return None;
    }
    // An action named after somebody else's app is this app's all the same, and stands under it as a whole.
    Some(parts(action).filter(|(app, _)| app == &other.id).map_or_else(|| WHOLE.to_string(), |(_, k)| k))
}

/// Before `reader` runs an action of `other`: the person's choice, and for a change their yes, asked once for the kind.
pub(crate) async fn pass(state: &S, actor: &Actor, ctx: &Context, reader: &InstalledApp, other: &InstalledApp, def: &ActionDef) -> MiniResult<()> {
    let Some(kind) = kind_between(reader, other, &def.id) else { return Ok(()) };
    closed(state, reader, other, def)?;
    let change = def.side_effect != SideEffect::None;
    // What an agent does through an app is asked about call by call, as everywhere (dispatch.rs).
    if change && !actor.is_agentic() {
        ask(state, actor, ctx, reader, other, &kind, def.side_effect).await?;
        // They may have chosen less while the question stood.
        closed(state, reader, other, def)?;
    }
    // A change is one once it is made (`changed`): somebody who may only look can say yes here and still be told no by the other app.
    note(state, reader, other, &kind, (!change).then_some(false))
}
pub(crate) fn changed(state: &HostState, reader: &InstalledApp, other: &InstalledApp, def: &ActionDef) {
    if let Some(kind) = kind_between(reader, other, &def.id).filter(|_| def.side_effect != SideEffect::None) {
        let _ = note(state, reader, other, &kind, Some(true));
    }
}

async fn ask(state: &S, actor: &Actor, ctx: &Context, reader: &InstalledApp, other: &InstalledApp, kind: &str, effect: SideEffect) -> MiniResult<()> {
    let title = title_of(&other.manifest, kind).unwrap_or_else(|| kind.to_string());
    let (name, from) = (&reader.manifest.name, &other.manifest.name);
    let reach = match reach_of(effect) {
        // The other app will say that a team shares these, and the change goes there next: one question, about where it ends up.
        OWN if uses_a_teams(state, ctx, other) => TEAM,
        r => r,
    };
    let same = |c: &Value| is_for(c, &other.id, kind) && (c["reach"] == json!(reach) || (reach == OWN && c["reach"] == json!(TEAM)));
    if net_ask::said_yes(state, reader, CHANGE, &same)?.is_none() {
        let no_key = (reader.id.clone(), other.id.clone(), kind.to_string(), reach);
        if refused(state).get(&no_key).is_some_and(|at| now_ms() - at < NO_MS) {
            return Err(refusal(format!("You did not let {name} change “{title}” in {from}."), "said_no", &other.id, Some(from), kind));
        }
        let question = Question {
            capability: CHANGE,
            kind: RequestKind::Capability,
            constraints: yes(other, kind, &title, reach),
            same: &["app", "kind", "reach"],
            host: other.id.clone(),
            place: from.clone(),
            summary: if reach == REMOVE { format!("{name} wants to remove “{title}” from {from}") } else { format!("{name} wants to change “{title}” in {from}") },
            what: format!("{} “{title}”", if reach == REMOVE { "Remove" } else { "Add and change" }),
            what_sub: Some(takes(other, kind, reach)),
            sends: Vec::new(),
            where_sub: match reach {
                OWN => "In your own Mini. What a team shares is asked about by itself",
                TEAM => "Everyone who shares it sees the change",
                _ if is_for_a_team(&other.manifest) => "What a team shares goes for everyone who shares it",
                _ => "In your own Mini",
            }
            .into(),
            undo_sub: "You can stop this at any time",
            title: if reach == REMOVE { format!("Remove “{title}” from {from}") } else { format!("Change “{title}” in {from}") },
        };
        let answer = net_ask::allowed(state, actor, reader, ctx, question).await;
        if answer.as_ref().is_err_and(|e| e.code == ErrorCode::RequestDenied) {
            let mut all = refused(state);
            all.retain(|_, at| now_ms() - *at < NO_MS);
            all.insert(no_key, now_ms());
        }
        return answer;
    }
    Ok(())
}
fn refused(state: &HostState) -> std::sync::MutexGuard<'_, HashMap<No, i64>> {
    state.made_refused.0.lock().unwrap_or_else(|e| e.into_inner())
}
/// While a team's records are what the person uses in `other`, that app's own page keeps this mark (sdk/js/src/teamRecords.ts).
fn uses_a_teams(state: &HostState, ctx: &Context, other: &InstalledApp) -> bool {
    let mark = state.store.kv_get(&format!("app:{}:{}", other.id, ctx.workspace), "team/v1/in-use").ok().flatten();
    mark.is_some_and(|m| m["at"].as_str().is_some_and(|at| !at.is_empty()))
}
const OWN: &str = "own";
const TEAM: &str = "team";
const REMOVE: &str = "remove";
/// How far a change goes. A yes for the person's own records says nothing about what a team sees, and neither about taking records away;
/// one for what a team sees holds for their own too, which fewer people see.
fn reach_of(effect: SideEffect) -> &'static str {
    match effect {
        SideEffect::External => TEAM,
        SideEffect::Destructive => REMOVE,
        _ => OWN,
    }
}
fn yes(other: &InstalledApp, kind: &str, title: &str, reach: &str) -> Value {
    json!({ "app": other.id, "kind": kind, "reach": reach, "appName": other.manifest.name, "title": title })
}
fn is_for(c: &Value, app: &str, kind: &str) -> bool {
    c["app"] == json!(app) && c["kind"] == json!(kind)
}
/// What a yes covers, in the other app's own words: "Add a client, change a client".
fn takes(other: &InstalledApp, kind: &str, reach: &str) -> String {
    let named = |a: &ActionDef| invoke_scope::in_app(&invoke_scope::ActionName { app: other.manifest.name.clone(), title: a.title.clone() });
    let all: Vec<String> = other.manifest.actions.iter().filter(|a| a.side_effect != SideEffect::None && reach_of(a.side_effect) == reach && kind_of(&other.id, &a.id) == kind).map(named).take(6).collect();
    capital(&all.join(", "))
}
fn kind_of(app: &str, action: &str) -> String {
    parts(action).filter(|(a, _)| a == app).map_or_else(|| WHOLE.to_string(), |(_, k)| k)
}

/// When it was last used (a change: `Some(true)`), and what both were called then.
fn note(state: &HostState, reader: &InstalledApp, other: &InstalledApp, kind: &str, used: Option<bool>) -> MiniResult<()> {
    let mut e = entry(state, &reader.id, &other.id, kind)?;
    let title = title_of(&other.manifest, kind).unwrap_or_default();
    let fresh = used.is_none_or(|change| (if change { e.changed_at } else { e.looked_at }).is_some_and(|at| now_ms() - at < NOTE_MS));
    if fresh && e.app_name == other.manifest.name && e.title == title {
        return Ok(());
    }
    match used {
        Some(true) => e.changed_at = Some(now_ms()),
        Some(false) => e.looked_at = Some(now_ms()),
        None => {}
    }
    (e.app_name, e.title) = (other.manifest.name.clone(), title);
    keep(state, &reader.id, &other.id, kind, &e)
}

/// Why nothing answers an action the app names: in place of "No installed app provides local.crm.clients.list.v1 here."
/// Only for an action its manifest names exactly, so an app cannot ask around for what is here.
pub(crate) fn missing(state: &HostState, ctx: &Context, actor: &Actor, action: &str) -> Option<MiniError> {
    let (Actor::App { app_id } | Actor::Agent { app_id, .. }) = actor else { return None };
    let (other, kind) = parts(action)?;
    let reader = apps::find_app_arc(state, app_id).ok()??;
    let named = reader.manifest.declares("actions.invoke")?.constraints.get(invoke_scope::KEY)?.as_array()?.iter().any(|p| p == &json!(action));
    named.then(|| away(state, ctx, &reader, &other, &kind, false)).flatten()
}

/// A set of `shared.data` that `reader` read before and that is not offered now.
pub(crate) fn set_away(state: &HostState, ctx: &Context, reader: &InstalledApp, other: &str, set: &str) -> Option<MiniError> {
    let known = is_made_id(other) && !apps::is_first_party(reader) && state.store.kv_get(NS, &key(&reader.id, other, set)).ok()?.is_some();
    known.then(|| away(state, ctx, reader, other, set, true)).flatten()
}

/// The other app, or that kind of its records, is not there for `reader`: what to tell the person.
fn away(state: &HostState, ctx: &Context, reader: &InstalledApp, other: &str, kind: &str, set: bool) -> Option<MiniError> {
    let e = entry(state, &reader.id, other, kind).unwrap_or_default();
    let name = &reader.manifest.name;
    let gone = |words: String, reason: &str, from: &str| MiniError::not_found(words).with_detail(json!({ "reason": reason, "app": other, "appName": from, "kind": kind }));
    let Some(app) = apps::visible_app_arc(state, ctx, other).ok()? else {
        let from = if e.app_name.is_empty() { capital(&other.trim_start_matches("local.").replace(['-', '_'], " ")) } else { e.app_name.clone() };
        return Some(gone(format!("{name} uses {from}, which is not in your Mini. Ask whoever has it to share it with you, or bring it back from the Library."), "app_missing", &from));
    };
    let from = &app.manifest.name;
    if !app.enabled {
        return Some(gone(format!("{from} is turned off. Turn it on in the Library to see what {name} shows from it."), "app_off", from));
    }
    if let Some(title) = title_of(&app.manifest, kind).filter(|_| set) {
        return Some(gone(format!("{from} no longer shares “{title}” with other apps."), "changed", from));
    }
    if title_of(&app.manifest, kind).is_some() && kind != WHOLE {
        return Some(gone(format!("{from} works in another way now, so {name} cannot use it like this any more. Ask Builder to bring {name} up to date."), "changed", from));
    }
    let what = if e.title.is_empty() || kind == WHOLE { "that".to_string() } else { format!("“{}”", e.title) };
    Some(gone(format!("{from} does not have {what} any more. Ask Builder to bring {name} up to date."), "kind_gone", from))
}

// ---------------------------------------------------------------- shared.data

/// Whether the person turned this set off for `reader`. A set stands under the table of the same name.
pub(crate) fn set_closed(state: &HostState, reader: &InstalledApp, other: &InstalledApp, set: &str) -> MiniResult<()> {
    if !between(reader, other) || entry(state, &reader.id, &other.id, set)?.limit != Some(Level::Off) {
        return Ok(());
    }
    let title = title_of(&other.manifest, set).unwrap_or_else(|| set.to_string());
    Err(said(reader, other, set, &title, Level::Off))
}
pub(crate) fn set_used(state: &HostState, reader: &InstalledApp, other: &InstalledApp, set: &str) -> MiniResult<()> {
    if !between(reader, other) {
        return Ok(());
    }
    note(state, reader, other, set, Some(false))
}

// ---------------------------------------------------------------- apps that come and go

/// The last install of `id` went. What it was let do goes with it, and so does every yes to change something in it: the next app of
/// that name is another app. A choice against it stays.
pub(crate) fn removed(state: &HostState, id: &str) -> MiniResult<()> {
    for (k, _) in state.store.kv_get_prefix(NS, &format!("{id} "))? {
        state.store.kv_delete(NS, &k)?;
    }
    for g in state.store.grant_list(None)?.into_iter().filter(|g| g.capability == CHANGE && g.constraints["app"] == json!(id)) {
        state.store.grant_delete(&g.id)?;
    }
    Ok(())
}

/// A struck yes was put back in the Trust ledger: it is the newer word.
pub(crate) fn put_back(state: &HostState, g: &Grant) -> MiniResult<()> {
    let (level, kind) = match g.capability.as_str() {
        CHANGE => (Level::Change, &g.constraints["kind"]),
        SHARED => (Level::Look, &g.constraints["set"]),
        _ => return Ok(()),
    };
    let (Some(app), Some(kind)) = (g.constraints["app"].as_str(), kind.as_str()) else { return Ok(()) };
    let mut e = entry(state, &g.app_id, app, kind)?;
    let lift = match e.limit {
        None => return Ok(()),
        Some(Level::Off) => true,
        Some(_) => level == Level::Change,
    };
    if lift {
        e.limit = None;
        keep(state, &g.app_id, app, kind, &e)?;
    }
    Ok(())
}

// ---------------------------------------------------------------- the person's page

#[derive(Default)]
struct Wants {
    /// It names an action that only reads, or reads the set.
    look: bool,
    change: bool,
}

/// What `reader` asks of other apps that were made here: (app, kind) and what it wants of it.
fn wants(reader: &InstalledApp, here: &[InstalledApp], yeses: &[Grant]) -> BTreeMap<(String, String), Wants> {
    let mut out: BTreeMap<(String, String), Wants> = BTreeMap::new();
    let named = reader.manifest.declares("actions.invoke").and_then(|c| c.constraints.get(invoke_scope::KEY)).and_then(Value::as_array);
    for id in named.into_iter().flatten().filter_map(Value::as_str) {
        let Some((app, kind)) = parts(id).filter(|(app, _)| app != &reader.id) else { continue };
        let def = here.iter().find(|a| a.id == app).and_then(|a| a.manifest.action(id));
        let w = out.entry((app, kind)).or_default();
        // Of an app that is not here only the names are known: Builder calls what reads `list`.
        if def.map_or_else(|| id.contains(".list."), |d| d.side_effect == SideEffect::None) { w.look = true } else { w.change = true }
    }
    if reader.manifest.declares(shareddata::CAPABILITY).is_some() {
        for g in yeses.iter().filter(|g| g.app_id == reader.id && g.capability == SHARED) {
            if let (Some(app), Some(set)) = (g.constraints["app"].as_str().filter(|a| is_made_id(a)), g.constraints["set"].as_str()) {
                out.entry((app.into(), set.into())).or_default().look = true;
            }
        }
    }
    out
}

/// What is only known from before: a set that was turned off has no yes left and is still theirs to turn on again, and an app that may call
/// any app's actions is listed with what it used.
fn kept(state: &HostState, reader: &InstalledApp) -> MiniResult<Vec<((String, String), Wants)>> {
    let calls_any = reader.manifest.declares("actions.invoke").is_some_and(|c| c.constraints.get(invoke_scope::KEY).and_then(Value::as_array).is_none_or(|l| l.iter().any(|p| p.as_str().is_some_and(|p| p.starts_with('*')))));
    let reads = reader.manifest.declares(shareddata::CAPABILITY).is_some();
    let mut out = Vec::new();
    for (k, v) in state.store.kv_get_prefix(NS, &format!("{} ", reader.id))? {
        let mut words = k.splitn(3, ' ').skip(1);
        let (Some(app), Some(kind)) = (words.next(), words.next()) else { continue };
        if calls_any || (reads && v["limit"] == "off") {
            out.push(((app.into(), kind.into()), Wants { look: true, change: calls_any && (v["changedAt"].is_i64() || v["limit"] == "look") }));
        }
    }
    Ok(out)
}

/// Every app here that uses another app made here, and what it may do there. Shell only.
fn overview(state: &S, only: Option<&str>) -> MiniResult<Value> {
    let ctx = state.current_context()?;
    let here = apps::visible_apps(state, &ctx)?;
    let live = |g: &Grant| g.decision == RuleDecision::Allow && g.granted_by == dispatch::GRANTED_BY_REQUEST && g.expires_at.is_none_or(|at| at > now_ms());
    let yeses: Vec<Grant> = state.store.grant_list(None)?.into_iter().filter(|g| matches!(g.capability.as_str(), CHANGE | SHARED) && live(g)).collect();
    let mut pairs: Vec<Value> = Vec::new();
    for reader in here.iter().filter(|a| !apps::is_first_party(a)) {
        let mut asked = wants(reader, &here, &yeses);
        for (at, w) in kept(state, reader)? {
            asked.entry(at).or_insert(w);
        }
        let mut by_app: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        for ((app, kind), w) in &asked {
            if only.is_some_and(|o| o != reader.id && o != app) {
                continue;
            }
            let e = entry(state, &reader.id, app, kind)?;
            let other = here.iter().find(|a| &a.id == app);
            let title = other.and_then(|a| title_of(&a.manifest, kind)).or_else(|| Some(e.title.clone()).filter(|t| !t.is_empty())).unwrap_or_else(|| capital(&kind.replace(['-', '_'], " ")));
            let yes = yeses.iter().any(|g| g.app_id == reader.id && g.capability == CHANGE && is_for(&g.constraints, app, kind));
            let can = match e.limit {
                Some(l) => l,
                None if w.change && yes => Level::Change,
                None => Level::Look,
            };
            let there = other.is_some_and(|a| title_of(&a.manifest, kind).is_some());
            by_app.entry(app.clone()).or_default().push(json!({
                "kind": kind, "title": title, "here": there, "can": can,
                // It may ask to change this; until the person answers, it looks.
                "asks": w.change && !yes && e.limit.is_none(), "look": w.look, "change": w.change,
                "lookedAt": e.looked_at, "changedAt": e.changed_at,
            }));
        }
        for (app, kinds) in by_app {
            let other = here.iter().find(|a| a.id == app);
            let name = other.map(|a| a.manifest.name.clone()).unwrap_or_else(|| {
                let kept = asked.keys().filter(|(a, _)| a == &app).find_map(|(a, k)| entry(state, &reader.id, a, k).ok().map(|e| e.app_name).filter(|n| !n.is_empty()));
                kept.unwrap_or_else(|| capital(&app.trim_start_matches("local.").replace(['-', '_'], " ")))
            });
            pairs.push(json!({
                "app": reader.id, "appName": reader.manifest.name, "team": is_for_a_team(&reader.manifest), "on": reader.enabled,
                "other": app, "otherName": name, "state": match other { None => "missing", Some(a) if !a.enabled => "off", _ => "here" }, "kinds": kinds,
            }));
        }
    }
    Ok(json!({ "pairs": pairs }))
}

#[derive(Deserialize)]
struct Which {
    app: Option<String>,
}
async fn http_overview(State(s): State<S>, c: Caller, Query(q): Query<Which>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    Ok(Json(overview(&s, q.app.as_deref())?))
}

#[derive(Deserialize)]
struct Choose {
    app: String,
    other: String,
    kind: String,
    can: Level,
}
async fn http_choose(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<Choose>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    choose(&s, &b)?;
    Ok(Json(overview(&s, Some(&b.app))?))
}

fn choose(state: &S, b: &Choose) -> MiniResult<()> {
    let ctx = state.current_context()?;
    let here = apps::visible_apps(state, &ctx)?;
    let reader = here.iter().find(|a| a.id == b.app && !apps::is_first_party(a)).ok_or_else(|| MiniError::not_found("That app is not in your Mini any more."))?;
    let gone = || MiniError::new(ErrorCode::Conflict, "That app has changed since this page was read. Look at it again.").with_detail(json!({ "reason": "changed" }));
    let yeses: Vec<Grant> = state.store.grant_list(Some(&reader.id))?.into_iter().filter(|g| g.decision == RuleDecision::Allow && g.granted_by == dispatch::GRANTED_BY_REQUEST).collect();
    let mut e = entry(state, &reader.id, &b.other, &b.kind)?;
    let mut all = wants(reader, &here, &yeses);
    for (at, w) in kept(state, reader)? {
        all.entry(at).or_insert(w);
    }
    let asked = all.get(&(b.other.clone(), b.kind.clone()));
    if asked.is_none() {
        return Err(gone());
    }
    let other = here.iter().find(|a| a.id == b.other);
    let mine = |g: &&Grant, cap: &str, k: &str| g.capability == cap && g.constraints["app"] == json!(b.other) && g.constraints[k] == json!(b.kind);
    if b.can == Level::Change {
        let other = other.filter(|a| a.enabled).ok_or_else(gone)?;
        let title = title_of(&other.manifest, &b.kind).filter(|_| asked.is_some_and(|w| w.change)).ok_or_else(gone)?;
        // What a team sees and what takes records away are still asked about when it comes to that.
        if !yeses.iter().any(|g| mine(&g, CHANGE, "kind") && g.constraints["reach"] == json!(OWN)) {
            give(state, &reader.id, CHANGE, yes(other, &b.kind, &title, OWN))?;
        }
    } else {
        for g in yeses.iter().filter(|g| mine(g, CHANGE, "kind") || (b.can == Level::Off && mine(g, SHARED, "set"))) {
            // The same as striking its line in the Trust ledger, which logs it and can put it back.
            crate::trust::revoke(state, &format!("grant:{}", g.id))?;
        }
    }
    let was_off = e.limit == Some(Level::Off);
    e.limit = match b.can {
        Level::Change => None,
        // Something that only looks has nothing to hold back once it may look.
        Level::Look if !asked.is_some_and(|w| w.change) => None,
        l => Some(l),
    };
    if let Some(o) = other {
        e.app_name = o.manifest.name.clone();
        e.title = title_of(&o.manifest, &b.kind).unwrap_or(e.title);
        // Turned on again: a set needs its yes back, which this is.
        if was_off && b.can != Level::Off && reader.manifest.declares(shareddata::CAPABILITY).is_some() {
            if let Some(c) = shareddata::yes_to(o, &b.kind) {
                shareddata::forget_no(state, &reader.id, &b.other, &b.kind);
                give(state, &reader.id, SHARED, c)?;
            }
        }
    }
    refused(state).retain(|(r, o, k, _), _| !(r == &reader.id && o == &b.other && k == &b.kind));
    keep(state, &reader.id, &b.other, &b.kind, &e)?;
    if b.can == Level::Off {
        shareddata::taken(state, &reader.id);
    }
    let what = match b.can { Level::Off => "no longer uses", Level::Look => "may look at", Level::Change => "may look at and change" };
    state.log(&Actor::User, Some(&reader.id), "app.access", None, format!("{} {what} “{}” in {}", reader.manifest.name, e.title, e.app_name), "ok", json!({ "other": b.other, "kind": b.kind, "can": b.can }), None, None);
    state.emit(Event::new("trust.changed", json!({ "line": format!("made:{}", key(&reader.id, &b.other, &b.kind)) })));
    crate::access::tell(state, &reader.id, "actions.invoke", b.can != Level::Off);
    Ok(())
}

fn give(state: &HostState, app: &str, capability: &str, constraints: Value) -> MiniResult<()> {
    state.store.grant_insert(&Grant {
        id: new_id("gr"),
        app_id: app.into(),
        capability: capability.into(),
        constraints,
        scope: Scope { kind: ScopeKind::User, id: None },
        decision: RuleDecision::Allow,
        granted_by: dispatch::GRANTED_BY_REQUEST.into(),
        created_at: now_ms(),
        expires_at: None,
    })
}

pub fn router(state: S) -> Router {
    Router::new().route("/api/v1/app-access", get(http_overview).post(http_choose)).with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_action_of_a_made_app_names_its_app_and_its_kind_of_record() {
        let p = |a: &str| parts(a).map(|(app, kind)| format!("{app} {kind}"));
        assert_eq!(p("local.crm.clients.list.v1").as_deref(), Some("local.crm clients"));
        assert_eq!(p("local.crm.clients.change-shared.v1").as_deref(), Some("local.crm clients"));
        assert_eq!(p("local.crm.tidy.v1").as_deref(), Some("local.crm *"));
        assert_eq!((p("notes.todos.open.v1"), p("local.v1"), p("localcrm.clients.list.v1")), (None, None, None));
    }
}
