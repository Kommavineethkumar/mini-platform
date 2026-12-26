//! What an app may do, for how long, and what it really used (CONTRACT § 3.21; developer/asking-for-access.md).
//!
//! * **For a while.** The person can allow a capability until a time (`apps::allow_capability`, `until`). It is an ordinary grant with
//!   an end, on top of a no: `grant_constraints` never returns a grant that ended, so the end holds on every call. [`spawn`] only
//!   tidies up at that moment: terminals, programs and watches opened with the grant end, and the app is told.
//! * **Once.** [`Access::take_once`] is one yes for one call, held in memory for [`ONCE_FOR_MS`] and removed under a lock before the
//!   call starts, so two calls at once cannot both have it. It is no grant: nothing that reads grants sees it. Only capabilities
//!   that answer and are done can be allowed this way ([`ONCE`]).
//! * **An app asks.** `POST /access/ask`, from a view the person has open, with the app's reason. Never an agent, a run, a worker, a
//!   widget or a remote session; never something the manifest does not declare; never what a card should not decide ([`CARD`]).
//!   After a no the app cannot ask for the same thing again for a while.
//! * **What it used.** A count for each day and the last time, for each app and capability. No content, no names, never sent
//!   anywhere, and gone after [`KEEP_DAYS`] days.

use crate::api::JsonBody;
use crate::auth::Caller;
use crate::error::ApiResult;
use crate::state::{HostState, S};
use crate::{apps, card, dispatch};
use axum::extract::{Path, Query, State};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use mini_contract::{
    now_ms, Actor, ApprovalRequest, card::CardBecause, Decision, ErrorCode, Event, InstalledApp, MiniError, MiniResult, Offer, OfferId, RequestKind,
    RequestStatus, Risk, Scope, AUTO_GRANTED,
};
use mini_store::TokenKind;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, MutexGuard};

const DAY_MS: i64 = 86_400_000;
/// How long a yes for one call waits for that call.
pub const ONCE_FOR_MS: i64 = 10 * 60_000;
/// The longest and shortest "for a while" the person can choose.
pub const LONGEST_MS: i64 = 30 * DAY_MS;
pub const SHORTEST_MS: i64 = 60_000;
pub const KEEP_DAYS: i64 = 30;
/// An app that heard no waits this long before it can ask for the same thing again, and a day after the second no.
const QUIET_MS: i64 = 60 * 60_000;
const WAIT_MS: u64 = 120_000;
const REASON_MAX: usize = 160;
const NAMESPACE: &str = "core:access";
const USES: &str = "uses";
/// The name of the `app.event` an app hears when an access began or ended by itself.
const EVENT: &str = "access";

/// What can be allowed for one call: it answers and leaves nothing running.
pub const ONCE: &[&str] = &["host.fs", "host.git", "net.fetch", "host.metrics", "system.read", "activity.read", "web.pdf"];
/// What an app can ask for with a card. Everything else (terminals, programs, saved passwords, other programs' windows, the microphone,
/// a server of its own) is allowed on the app's page in the Library only, where its whole reach is shown.
pub const CARD: &[&str] = &["host.fs", "host.git", "net.fetch", "host.metrics", "system.read", "activity.read", "web.pdf", "model", "condense", "schedule", "web.data", "actions.invoke"];

struct Pass {
    until: i64,
    scope: Scope,
    /// The very copy the yes was for: an update in between ends it.
    sha256: String,
    installed_at: i64,
}

#[derive(Default)]
struct Used {
    last: i64,
    agent: Option<i64>,
    days: HashMap<i64, u64>,
}

#[derive(Default)]
pub struct Access {
    passes: Mutex<HashMap<(String, String), Pass>>,
    /// Uses not written yet, by app and capability.
    uses: Mutex<HashMap<(String, String), Used>>,
    /// Until when an app may not ask again, and how many times it heard no.
    quiet: Mutex<HashMap<(String, String), (i64, u32)>>,
    /// Apps with a card up: one at a time.
    asking: Mutex<HashSet<String>>,
}

fn held<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}
fn key(app: &str, cap: &str) -> (String, String) {
    (app.to_string(), cap.to_string())
}

impl Access {
    fn allow_once(&self, app: &InstalledApp, cap: &str) {
        let pass = Pass { until: now_ms() + ONCE_FOR_MS, scope: app.scope.clone(), sha256: app.sha256.clone(), installed_at: app.installed_at };
        held(&self.passes).insert(key(&app.id, cap), pass);
    }
    fn waiting(&self, app: &InstalledApp, cap: &str) -> Option<i64> {
        held(&self.passes).get(&key(&app.id, cap)).filter(|p| p.fits(app)).map(|p| p.until)
    }
    /// Forget a yes for one call. True when there was one.
    pub fn forget_once(&self, app: &str, cap: &str) -> bool {
        held(&self.passes).remove(&key(app, cap)).is_some()
    }

    /// The limits for this one call, when the person allowed one and it is still there. It is gone when this returns, whatever
    /// becomes of the call. Only for the app itself: an agent or another app acting through it gets nothing.
    pub(crate) fn take_once(&self, state: &HostState, actor: &Actor, app: &InstalledApp, cap: &str, op: &str) -> Option<Value> {
        if !matches!(actor, Actor::App { app_id } if app_id == &app.id) || !ONCE.contains(&cap) || goes_on(op) {
            return None;
        }
        let declared = app.manifest.declares(cap)?;
        self.waiting(app, cap)?;
        // An organisation that switched it off since the yes: off.
        if crate::policy::capability_blocked(state, cap).unwrap_or(true) {
            return None;
        }
        held(&self.passes).remove(&key(&app.id, cap)).filter(|p| p.fits(app))?;
        Some(Value::Object(declared.constraints.clone()))
    }

    pub(crate) fn used(&self, app: &str, cap: &str, agent: bool) {
        if AUTO_GRANTED.contains(&cap) {
            return;
        }
        let now = now_ms();
        let mut uses = held(&self.uses);
        let u = uses.entry(key(app, cap)).or_default();
        u.last = now;
        if agent {
            u.agent = Some(now);
        }
        *u.days.entry(now.div_euclid(DAY_MS)).or_default() += 1;
    }
}

impl Pass {
    fn fits(&self, app: &InstalledApp) -> bool {
        self.until > now_ms() && self.scope == app.scope && self.sha256 == app.sha256 && self.installed_at == app.installed_at
    }
}

/// Operations that leave something behind that goes on after the answer.
fn goes_on(op: &str) -> bool {
    let op = op.to_ascii_lowercase();
    ["watch", "start", "open", "serve", "subscribe", "stream", "spawn", "listen", "follow", "tail"].iter().any(|w| op.contains(w))
}

// ---------------------------------------------------------------- what was used

/// Put what was counted since the last time beside what is kept, and answer it: `{app: {cap: {last, agent?, days}}}`.
fn write_uses(state: &HostState) -> MiniResult<Map<String, Value>> {
    let mut fresh = held(&state.access.uses);
    let mut all = state.store.kv_get(NAMESPACE, USES)?.and_then(|v| v.as_object().cloned()).unwrap_or_default();
    if fresh.is_empty() {
        return Ok(all);
    }
    let oldest = now_ms().div_euclid(DAY_MS) - KEEP_DAYS;
    for ((app, cap), u) in fresh.iter() {
        let row = &mut all.entry(app.clone()).or_insert_with(|| json!({}))[cap.as_str()];
        if !row.is_object() {
            *row = json!({ "days": {} });
        }
        row["last"] = json!(u.last.max(row["last"].as_i64().unwrap_or(0)));
        if let Some(at) = u.agent {
            row["agent"] = json!(at);
        }
        for (day, n) in &u.days {
            let day = day.to_string();
            row["days"][&day] = json!(row["days"][&day].as_u64().unwrap_or(0) + n);
        }
    }
    all.retain(|_, caps| {
        let Some(caps) = caps.as_object_mut() else { return false };
        caps.retain(|_, row| {
            if let Some(days) = row["days"].as_object_mut() {
                days.retain(|d, _| d.parse::<i64>().is_ok_and(|d| d > oldest));
            }
            row["days"].as_object().is_some_and(|d| !d.is_empty())
        });
        !caps.is_empty()
    });
    // Kept only once it is written: a locked store leaves the counts here for the next time.
    state.store.kv_set(NAMESPACE, USES, &Value::Object(all.clone()))?;
    fresh.clear();
    Ok(all)
}

/// `{uses: [{capability, last, agent?, week, month}], once: [{capability, until}]}` for an app's page.
fn report(state: &HostState, id: &str) -> MiniResult<Value> {
    let all = write_uses(state)?;
    let today = now_ms().div_euclid(DAY_MS);
    let uses: Vec<Value> = all.get(id).and_then(Value::as_object).into_iter().flatten().map(|(cap, row)| {
        let since = |n: i64| row["days"].as_object().into_iter().flatten().filter(|(d, _)| d.parse::<i64>().is_ok_and(|d| d > today - n)).filter_map(|(_, n)| n.as_u64()).sum::<u64>();
        // One number a day for the last two weeks, the oldest first.
        let line: Vec<u64> = (0..14).rev().map(|n| row["days"][(today - n).to_string()].as_u64().unwrap_or(0)).collect();
        json!({ "capability": cap, "last": row["last"], "agent": row["agent"], "week": since(7), "month": since(KEEP_DAYS), "days": line })
    }).collect();
    let once: Vec<Value> = held(&state.access.passes).iter().filter(|((app, _), p)| app == id && p.until > now_ms()).map(|((_, cap), p)| json!({ "capability": cap, "until": p.until })).collect();
    Ok(json!({ "uses": uses, "once": once }))
}

// ---------------------------------------------------------------- how an access stands

pub(crate) fn tell(state: &HostState, app: &str, cap: &str, allowed: bool) {
    state.emit(Event::new("app.event", json!({ "name": EVENT, "data": { "capability": cap, "allowed": allowed } })).for_app(app));
}

/// A yes for one call only: `once` keeps an app from taking it for an access that is back.
fn tell_once(state: &HostState, app: &str, cap: &str) {
    state.emit(Event::new("app.event", json!({ "name": EVENT, "data": { "capability": cap, "allowed": true, "once": true } })).for_app(app));
}

/// How one capability stands for an app, in the words of the SDK: `allowed` (with `until`), `once`, `off`, `organisation` or
/// `undeclared`; and whether the app may ask now (`canAsk`), or from when (`askAgainAt`).
fn standing(state: &HostState, app: &InstalledApp, cap: &str) -> MiniResult<Value> {
    if app.manifest.declares(cap).is_none() {
        return Ok(json!({ "capability": cap, "state": "undeclared", "canAsk": false }));
    }
    if dispatch::grant_constraints(state, app, cap).is_ok() {
        // The end of the yes that counts: the newest live one of this install (`grant_constraints`).
        let until = state.store.grants_for(&app.id, cap)?.into_iter().find(|g| g.scope == app.scope).and_then(|g| g.expires_at);
        return Ok(json!({ "capability": cap, "state": "allowed", "until": until, "canAsk": false }));
    }
    if let Some(until) = state.access.waiting(app, cap) {
        return Ok(json!({ "capability": cap, "state": "once", "until": until, "canAsk": false }));
    }
    if crate::policy::capability_blocked(state, cap)? {
        return Ok(json!({ "capability": cap, "state": "organisation", "canAsk": false }));
    }
    let quiet = held(&state.access.quiet).get(&key(&app.id, cap)).map(|q| q.0).filter(|at| *at > now_ms());
    Ok(json!({ "capability": cap, "state": "off", "canAsk": CARD.contains(&cap) && quiet.is_none(), "askAgainAt": quiet }))
}

// ---------------------------------------------------------------- an app asks

pub fn asked_here(r: &ApprovalRequest) -> bool {
    r.kind == RequestKind::Capability && r.detail["accessAsk"] == true
}

/// What the person can answer: no, once (where one call is a thing), or for a while. By the person only.
pub fn check_decision(r: &ApprovalRequest, decision: Decision, by: &str) -> MiniResult<()> {
    if !asked_here(r) || decision == Decision::Deny {
        return Ok(());
    }
    let once = r.capability.as_deref().is_some_and(|c| ONCE.contains(&c));
    let ok = by == "user" && matches!((decision, once), (Decision::AllowOnce, true) | (Decision::AllowAlways, _));
    if ok {
        return Ok(());
    }
    Err(MiniError::invalid("Allow this for a while, or say no.").with_detail(json!({ "reason": "not_offered" })))
}

/// The person answered: write it down. `ms` is how long a yes lasts, already held to the longest for its risk.
pub fn decided(state: &HostState, r: &ApprovalRequest, ms: Option<i64>) -> MiniResult<()> {
    let (Some(id), Some(cap)) = (r.app_id.as_deref(), r.capability.as_deref()) else { return Ok(()) };
    let scope: Scope = serde_json::from_value(r.detail["scope"].clone()).map_err(|_| MiniError::internal("The request names no install."))?;
    let k = key(id, cap);
    if r.decision == Some(Decision::Deny) {
        let mut quiet = held(&state.access.quiet);
        let times = quiet.get(&k).map_or(0, |q| q.1) + 1;
        quiet.insert(k, (now_ms() + if times > 1 { DAY_MS } else { QUIET_MS }, times));
        return Ok(());
    }
    held(&state.access.quiet).remove(&k);
    match r.decision {
        Some(Decision::AllowOnce) => {
            let app = state.store.app_get(id, &scope)?.ok_or_else(|| MiniError::not_found("That app is not installed."))?;
            // The copy that asked, not one that took its place while the card was up.
            if r.detail["sha256"] == json!(app.sha256) && ONCE.contains(&cap) && app.manifest.declares(cap).is_some() {
                state.access.allow_once(&app, cap);
                tell_once(state, id, cap);
            }
        }
        Some(Decision::AllowAlways) => {
            let ms = ms.ok_or_else(|| MiniError::internal("This yes has no end."))?.clamp(SHORTEST_MS, LONGEST_MS);
            apps::allow_capability_in(state, id, Some(&scope), cap, Some(now_ms() + ms))?;
            tell(state, id, cap, true);
        }
        _ => {}
    }
    Ok(())
}

/// The app's own words, as one plain line: no control or direction marks, no secret, at most [`REASON_MAX`] letters.
fn reason_line(text: &str) -> String {
    let hidden = |c: char| c.is_control() || matches!(c, '\u{200B}'..='\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{FEFF}' | '\u{E0000}'..='\u{E007F}');
    let plain: String = text.chars().map(|c| if hidden(c) { ' ' } else { c }).collect();
    let line = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    crate::trust_model::middle_ellipsis(&card::safe_text(&line), REASON_MAX)
}

struct Asking<'a>(&'a HostState, String);
impl Drop for Asking<'_> {
    fn drop(&mut self) {
        held(&self.0.access.asking).remove(&self.1);
    }
}

async fn ask(state: &S, app: &InstalledApp, cap: &str, reason: &str) -> MiniResult<Value> {
    let now = standing(state, app, cap)?;
    if now["state"] != "off" || now["canAsk"] != true {
        return Ok(now);
    }
    let reason = reason_line(reason);
    if reason.is_empty() {
        return Err(MiniError::invalid("Say why, in a few words: the person reads it on the card."));
    }
    if !held(&state.access.asking).insert(app.id.clone()) {
        return Err(MiniError::new(ErrorCode::Conflict, "This app is already asking for something.").with_detail(json!({ "reason": "asking" })));
    }
    let _one = Asking(state, app.id.clone());
    let what = mini_contract::capability_use(cap).unwrap_or("do this");
    let name = &app.manifest.name;
    let actor = Actor::App { app_id: app.id.clone() };
    let mut req = dispatch::new_request(
        RequestKind::Capability,
        &actor,
        Some(&app.id),
        Some(&format!("cap:{cap}.use")),
        Some(cap),
        format!("{name} asks to {what}"),
        json!({ "accessAsk": true, "appName": name, "cardKind": "other", "reason": reason, "scope": app.scope, "sha256": app.sha256 }),
        Risk::Medium,
        None,
    );
    req.expires_at = req.expires_at.min(req.created_at + WAIT_MS as i64);
    card::attach(&mut req, &card::CardInputs::default());
    let mut c = card::of(&req).ok_or_else(|| MiniError::internal("No card for this request."))?;
    let cut = |s: &str, max: usize| crate::trust_model::middle_ellipsis(&card::safe_text(s), max);
    c.title = cut(&format!("Let {name} {what}"), 80);
    (c.what.text, c.what.sub, c.what.unknown, c.what.source) = (cut(&capitalised(what), 60), None, None, mini_contract::card::CellSource::Mini);
    c.because = Some(CardBecause { text: format!("{} says: “{reason}”", cut(name, 40)), by: "app".into() });
    (c.undo.text, c.undo.sub, c.undo.unknown) = ("You can take it back".into(), Some("Any time, on its page in the Library".into()), None);
    let once = ONCE.contains(&cap);
    let offer = |id, decision, label: &str, primary: bool, ends: bool| Offer {
        id, decision, label: label.into(), bound: None, primary: primary.then_some(true),
        default_expiry_ms: ends.then_some(DAY_MS), max_expiry_ms: ends.then_some(LONGEST_MS),
    };
    c.offers = vec![offer(OfferId::Deny, Decision::Deny, "Don't allow", false, false)];
    if once {
        c.offers.push(offer(OfferId::Once, Decision::AllowOnce, "Allow once", true, false));
    }
    c.offers.push(offer(OfferId::Always, Decision::AllowAlways, "Allow for a while…", !once, true));
    req.detail["card"] = serde_json::to_value(c).map_err(|e| MiniError::internal(e.to_string()))?;
    let req = dispatch::create_request(state, req)?;
    let _withdraw = dispatch::WithdrawOnDrop::new(state, &req.id);
    let answer = dispatch::wait_request(state, &req.id, WAIT_MS).await?;
    let mut out = standing(state, app, cap)?;
    if out["state"] == "off" {
        out["answer"] = json!(if answer.status == RequestStatus::Denied { "no" } else { "none" });
    }
    Ok(out)
}

fn capitalised(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
}

// ---------------------------------------------------------------- when a yes ends by itself

/// Everything whose yes ended since the last look: what it opened ends, the app hears it, and a yes with an end that the person gave
/// on the app's page is cleared away (one given on a request stays in the ledger, as ended). Answers when the next one ends.
fn tidy(state: &HostState, done: &mut HashSet<String>) -> MiniResult<Option<i64>> {
    let now = now_ms();
    let mut next: Option<i64> = None;
    for g in state.store.grant_list(None)? {
        let Some(at) = g.expires_at else { continue };
        if at > now {
            next = Some(next.map_or(at, |n| n.min(at)));
            continue;
        }
        if g.decision != mini_contract::RuleDecision::Allow || !done.insert(g.id.clone()) {
            continue;
        }
        if g.granted_by != dispatch::GRANTED_BY_REQUEST {
            state.store.grant_delete(&g.id)?;
        }
        state.watching.changed();
        let ended = apps::access_taken(state, &g.app_id, &g.capability)?;
        let still = state.store.apps_by_id(&g.app_id)?.iter().any(|a| dispatch::grant_constraints(state, a, &g.capability).is_ok());
        if !still {
            state.log(&Actor::System, Some(&g.app_id), "grant.ended", None, format!("{} ended for {}", g.capability, g.app_id), "ok", json!({ "grant": g.id, "capability": g.capability, "ended": ended }), None, None);
        }
        state.emit(Event::new("grants.changed", json!({ "appId": g.app_id })));
    }
    held(&state.access.passes).retain(|_, p| p.until > now);
    Ok(next)
}

/// Look every few seconds, and at the very moment the next yes ends. A yes that ended opens nothing before this runs.
pub fn spawn(state: S, mut stop: tokio::sync::watch::Receiver<bool>) {
    tokio::spawn(async move {
        let mut done = HashSet::new();
        loop {
            let s = state.clone();
            let ran = tokio::task::spawn_blocking(move || {
                let next = tidy(&s, &mut done).unwrap_or_default();
                let _ = write_uses(&s);
                (done, next)
            })
            .await;
            let Ok((d, next)) = ran else { return };
            done = d;
            let wait = next.map_or(15_000, |at| (at - now_ms() + 5).clamp(50, 15_000)) as u64;
            tokio::select! {
                _ = tokio::time::sleep(std::time::Duration::from_millis(wait)) => {}
                _ = stop.changed() => break,
            }
        }
        let _ = tokio::task::spawn_blocking(move || write_uses(&state).map(|_| ())).await;
    });
}

// ---------------------------------------------------------------- HTTP

pub fn routes() -> Router<S> {
    Router::new()
        .route("/access", get(state_of))
        .route("/access/ask", post(ask_for))
        .route("/apps/{id}/access", get(app_report))
        .route("/apps/{id}/access/{capability}", delete(forget))
}

/// The app behind a call from one of its own views, for the place that view is in.
fn own_view(s: &S, c: &Caller) -> ApiResult<InstalledApp> {
    let refused = || crate::error::err(ErrorCode::Forbidden, "Only an app's own open view can ask about its access.");
    let id = c.app_id.as_deref().ok_or_else(refused)?;
    let own = c.kind == TokenKind::App && c.surface.is_none() && c.instance.is_some() && matches!(&c.actor, Actor::App { app_id } if app_id == id);
    let view = c.view_authority.as_ref().filter(|_| own).ok_or_else(refused)?;
    let app = view.app_arc(s, id)?;
    if !app.enabled {
        return Err(refused());
    }
    Ok((*app).clone())
}

#[derive(Deserialize)]
struct Which {
    capability: String,
}

async fn state_of(State(s): State<S>, c: Caller, Query(q): Query<Which>) -> ApiResult<Json<Value>> {
    let app = own_view(&s, &c)?;
    let mut now = standing(&s, &app, &q.capability)?;
    if c.read_only || c.relay_session.is_some() {
        now["canAsk"] = json!(false);
    }
    Ok(Json(now))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AskBody {
    capability: String,
    reason: String,
}

/// The person answers on this computer, so a view opened from another one, or one that may only look, does not ask.
fn only_here(c: &Caller) -> ApiResult<()> {
    if c.read_only || c.relay_session.is_some() {
        return Err(crate::error::err(ErrorCode::Forbidden, "An app can ask for access only in Mini on this computer."));
    }
    Ok(())
}

async fn ask_for(State(s): State<S>, c: Caller, JsonBody(b): JsonBody<AskBody>) -> ApiResult<Json<Value>> {
    let app = own_view(&s, &c)?;
    only_here(&c)?;
    Ok(Json(ask(&s, &app, &b.capability, &b.reason).await?))
}

async fn app_report(State(s): State<S>, c: Caller, Path(id): Path<String>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    Ok(Json(crate::api::off_worker(move || Ok(report(&s, &id)?)).await?))
}

/// Take back a yes for one call that was not used yet.
async fn forget(State(s): State<S>, c: Caller, Path((id, capability)): Path<(String, String)>) -> ApiResult<Json<Value>> {
    c.need_shell()?;
    let had = s.access.forget_once(&id, &capability);
    if had {
        tell(&s, &id, &capability, false);
    }
    Ok(Json(json!({ "ended": had })))
}

/// The person allows one call from the app's page. The same checks as [`apps::allow_capability`]: declared, and not switched off.
pub fn allow_once(state: &HostState, id: &str, cap: &str) -> MiniResult<i64> {
    let app = apps::find_app(state, id)?.ok_or_else(|| MiniError::not_found("That app is not installed."))?;
    if !ONCE.contains(&cap) || app.manifest.declares(cap).is_none() {
        return Err(MiniError::invalid("This can't be allowed for one time only."));
    }
    if crate::policy::capability_blocked(state, cap)? {
        return Err(MiniError::new(ErrorCode::DeniedByRule, "Your organisation does not let apps do this.").with_detail(json!({ "reason": "org_policy" })));
    }
    state.access.allow_once(&app, cap);
    tell_once(state, id, cap);
    Ok(now_ms() + ONCE_FOR_MS)
}

#[cfg(test)]
#[path = "access_tests.rs"]
mod access_tests;
