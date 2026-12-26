//! `web.api`: websites the person turned into APIs, for any app (CONTRACT § 3.20, docs/design/website-apis.md).
//!
//! The Browser app knows how a call is made (`apps/browser/src/siteApi`): from inside a page of the site, with the sign-in that is there.
//! This module is everything between that and the other apps:
//!
//! * **Reading** with an API is asked about once for each app and API (`net_ask::API_READ`).
//! * **A call that changes something** is asked about each time, with what it would send (`net_ask::API_CHANGE`). "Always" is for that app and
//!   that one call. It goes to the site once: an answer that was lost is said to be lost (`detail.done: "unknown"`), and nothing here sends again.
//! * **An agent** acting through an app never raises the question: it gets what the app may read, and changes nothing this way. Mini's Agent has
//!   the Browser's own actions, where it is asked about as itself.
//! * **What an app sees** is names: which calls there are, what they take and what they answer. Never an address, a token or how it is done.
//!
//! No answer is held here. The page a call is made from is held open for a moment by the Browser, and closed when this module says so.

use crate::net_ask::{self, Question, API_CHANGE, API_READ};
use crate::state::S;
use crate::webdata::ask_browser;
use crate::{apps, dispatch};
use mini_contract::{now_ms, CapCall, CapOutput, Context, ErrorCode, Grant, InstalledApp, MiniError, MiniResult, RequestKind, RuleDecision};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

pub const CAPABILITY: &str = "web.api";
const BROWSER: &str = mini_contract::app_ids::BROWSER;
/// The Browser's handler for these calls: in no manifest, so only the host reaches it.
const HOST_CALL: &str = "browser.siteapi.host.v1";
const KNOWN_BY: &str = "browser.siteapi.call.v1";
/// Loading a page of the site, and then the call itself.
const CALL_TIMEOUT: Duration = Duration::from_secs(75);
const FIND_TIMEOUT: Duration = Duration::from_secs(10);
/// Somewhat longer than the Browser holds a page after a call (`WARM_MS`).
const SWEEP: Duration = Duration::from_secs(95);
/// After a no, the same question is not put again for this long: an app that asks on a timer must not nag.
const NO_MS: i64 = 10 * 60_000;
const MAX_INPUT: usize = 64 * 1024;

#[derive(Default)]
pub struct WebApi(Mutex<Inner>);
#[derive(Default)]
struct Inner {
    refused: HashMap<String, i64>,
    /// Workspaces for which a sweep is on its way.
    sweeping: Vec<String>,
}
fn lock(w: &WebApi) -> MutexGuard<'_, Inner> {
    w.0.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Debug, Clone, Deserialize)]
struct Api {
    id: String,
    /// This one and no other: another workspace, another profile, or the same site learned after this was removed, has another. A yes is given
    /// to this.
    uid: String,
    name: String,
    site: String,
    sites: Vec<String>,
    /// It is the sign-in of one of the person's other profiles.
    #[serde(default)]
    profile: bool,
}
#[derive(Debug, Clone, Deserialize)]
struct Call {
    /// All that it does, as the Browser keeps it. The call is made only while it is still this.
    how: String,
    name: String,
    title: String,
    effect: String,
    /// What it would send: every input by its name, whole.
    #[serde(default)]
    sends: Vec<Sent>,
}
#[derive(Debug, Clone, Deserialize)]
struct Sent {
    name: String,
    value: String,
}
#[derive(Debug, Deserialize)]
struct Wrong {
    code: String,
    message: String,
}
#[derive(Debug, Deserialize)]
struct Found {
    api: Api,
    call: Option<Call>,
    /// Why there is no `call`: it has no such name, or what was given does not fit it.
    wrong: Option<Wrong>,
}

async fn browser(state: &S, ctx: &Context, ask: Value, within: Duration) -> MiniResult<Value> {
    ask_browser(state, ctx, HOST_CALL, KNOWN_BY, ask, within).await
}

fn covers(api: &Api, c: &Value) -> bool {
    c["api"] == json!(api.id) && c["uid"] == json!(api.uid) && c["sites"].as_array().is_some_and(|had| api.sites.iter().all(|s| had.iter().any(|h| h == s)))
}
fn may_read(state: &S, app: &InstalledApp, api: &Api) -> MiniResult<bool> {
    Ok(net_ask::said_yes(state, app, API_READ, &|c| covers(api, c))?.is_some())
}
/// The person let this app use it in some way, so it may be told what is wrong with a call.
fn uses(state: &S, app: &InstalledApp, api: &Api) -> MiniResult<bool> {
    Ok(yeses(state, &api.uid)?.iter().any(|g| g.app_id == app.id))
}
/// The lasting yeses to one API, of every app.
fn yeses(state: &S, uid: &str) -> MiniResult<Vec<Grant>> {
    Ok(state.store.grant_list(None)?.into_iter().filter(|g| matches!(g.capability.as_str(), API_READ | API_CHANGE) && g.decision == RuleDecision::Allow && !uid.is_empty() && g.constraints["uid"] == json!(uid)).collect())
}

/// Allowed before, or the person is asked now.
async fn allowed(state: &S, call: &CapCall, app: &InstalledApp, api: &Api, what: &Call) -> MiniResult<()> {
    let name = &app.manifest.name;
    let change = what.effect != "read";
    let refused = |message: String, reason: &str| Err(MiniError::forbidden(message).with_detail(json!({ "reason": reason, "api": api.id, "call": what.name })));
    if call.actor.is_agentic() {
        if change {
            return refused(format!("An agent does not change anything on {} through another app. Mini's Agent has browser.siteapi.send.v1 for it, which asks the person.", api.site), "agent");
        }
        if !may_read(state, app, api)? {
            return refused(format!("The person has not let {name} use {} yet. They are asked when they open the app themselves.", api.id), "not_allowed_yet");
        }
    }
    let no_key = format!("{} {} {}", app.id, api.uid, if change { what.name.as_str() } else { "" });
    // A change is refused one at a time: the next one may be another matter, and the person pressed for it.
    if !change && lock(&state.webapi).refused.get(&no_key).is_some_and(|at| now_ms() - at < NO_MS) {
        return refused(format!("You did not let {name} use {}.", api.id), "said_no");
    }
    let sites = { let mut s = api.sites.clone(); s.sort(); s };
    let others: Vec<&str> = api.sites.iter().filter(|s| **s != api.site).map(String::as_str).collect();
    let as_you = if api.profile { "As you, with the sign-in of your other profile" } else { "As you, if you are signed in there" };
    let where_sub = if others.is_empty() { format!("{as_you}. The app never gets your sign-in") } else { format!("{as_you}. It also asks {}", others.join(", ")) };
    let question = if change {
        Question {
            capability: API_CHANGE,
            kind: RequestKind::Capability,
            constraints: json!({ "api": api.id, "uid": api.uid, "call": what.name, "how": hex::encode(Sha256::digest(what.how.as_bytes())), "sites": sites, "site": api.site, "name": what.title }),
            // A call that was learned anew, or is made another way, is another thing to say yes to.
            same: &["api", "uid", "call", "how"],
            host: api.site.clone(),
            place: api.site.clone(),
            summary: format!("{name} wants to do “{}” on {}", what.title, api.site),
            what: what.title.clone(),
            what_sub: None,
            sends: what.sends.iter().map(|s| (s.name.clone(), s.value.clone())).collect(),
            where_sub,
            undo_sub: "The site has it then",
            title: format!("“{}” on {}", what.title, api.site),
        }
    } else {
        Question {
            capability: API_READ,
            kind: RequestKind::Capability,
            constraints: json!({ "api": api.id, "uid": api.uid, "sites": sites, "site": api.site, "name": api.name }),
            same: &["api", "uid", "sites"],
            host: api.site.clone(),
            place: api.site.clone(),
            summary: format!("{name} wants to read from {} as you", api.site),
            what: format!("Read what you see on {}", api.site),
            what_sub: Some(format!("Now: “{}”. Anything it would change is asked about each time", what.title)),
            sends: Vec::new(),
            where_sub,
            undo_sub: "You can take this back at any time",
            title: format!("Read from {} as you", api.site),
        }
    };
    let answer = net_ask::allowed(state, &call.actor, app, &call.context, question).await;
    if !change && answer.as_ref().is_err_and(|e| e.code == ErrorCode::RequestDenied) {
        let mut all = lock(&state.webapi);
        let now = now_ms();
        all.refused.retain(|_, at| now - *at < NO_MS);
        all.refused.insert(no_key, now);
    }
    answer
}

fn text<'a>(args: &'a Value, k: &str) -> &'a str {
    args.get(k).and_then(Value::as_str).unwrap_or_default()
}

pub(crate) async fn call(state: &S, app: &InstalledApp, call: CapCall) -> MiniResult<CapOutput> {
    let args = &call.args;
    let own = app.id == BROWSER && apps::is_first_party(app);
    let out = match call.op.as_str() {
        // What this app may read with; for Mini's own apps, which help the person choose, everything there is to choose from. An app that has
        // nothing yet asks by calling: the person tells it which API it is for.
        "list" => {
            let said = browser(state, &call.context, json!({ "op": "list" }), FIND_TIMEOUT).await?;
            let mine = apps::is_first_party(app) && !call.actor.is_agentic();
            let mut list = Vec::new();
            for mut a in said["apis"].as_array().cloned().unwrap_or_default() {
                let Ok(api) = serde_json::from_value::<Api>(a.clone()) else { continue };
                let allowed = may_read(state, app, &api)?;
                if allowed || mine {
                    a["allowed"] = json!(allowed);
                    if let Some(o) = a.as_object_mut() { o.remove("uid"); }
                    list.push(a);
                }
            }
            json!({ "apis": list })
        }
        "call" => {
            let (api, name, input) = (text(args, "api"), text(args, "call"), args.get("input").cloned().unwrap_or(json!({})));
            if api.is_empty() || api.len() > 200 || name.is_empty() || name.len() > 80 {
                return Err(MiniError::invalid("`api` and `call` say what to call: the id of a website API and the name of one of its calls."));
            }
            if !(input.is_object() || input.is_null()) || input.to_string().len() > MAX_INPUT {
                return Err(MiniError::invalid("`input` is an object with a value for each of the call's inputs."));
            }
            let found: MiniResult<Found> = match browser(state, &call.context, json!({ "op": "find", "api": api, "call": name, "input": input }), FIND_TIMEOUT).await {
                Ok(v) => serde_json::from_value(v).map_err(|_| MiniError::internal("The Browser did not say what this call is.")),
                Err(e) => Err(e),
            };
            // An app that may not use an API is not told that it is there, what it can be asked, or what else the person has.
            let trusted = apps::is_first_party(app) && !call.actor.is_agentic();
            let unknown = || {
                if call.actor.is_agentic() {
                    let text = format!("The person has not let {} use a website API of that name. They are asked when they open the app themselves.", app.manifest.name);
                    return MiniError::forbidden(text).with_detail(json!({ "reason": "not_allowed_yet" }));
                }
                MiniError::not_found("There is no such website API or call here, or the input does not fit it. The person decides what an app gets to know of the ones there are.")
            };
            let (api_of, what) = match found {
                Ok(Found { api: a, call: Some(c), .. }) if trusted || !call.actor.is_agentic() || uses(state, app, &a)? => (a, c),
                Ok(Found { api: a, wrong: Some(w), .. }) if trusted || uses(state, app, &a)? => {
                    return Err(if w.code == "not_found" { MiniError::not_found(w.message) } else { MiniError::invalid(w.message) });
                }
                Ok(_) => return Err(unknown()),
                Err(e) if e.code == ErrorCode::NotFound && !trusted => return Err(unknown()),
                Err(e) => return Err(e),
            };
            allowed(state, &call, app, &api_of, &what).await?;
            browser(state, &call.context, json!({ "op": "call", "appId": app.id, "api": api, "uid": api_of.uid, "call": name, "input": input, "how": what.how }), CALL_TIMEOUT).await?
        }
        // The Browser holds a page open for the next call and has nobody to close it later.
        "held" if own => {
            let place = dispatch::canonical_json(&json!(call.context));
            let start = {
                let mut all = lock(&state.webapi);
                let first = !all.sweeping.contains(&place);
                if first {
                    all.sweeping.push(place.clone());
                }
                first
            };
            if start {
                tokio::spawn(sweeps(std::sync::Arc::downgrade(state), call.context.clone(), place));
            }
            json!({ "ok": true })
        }
        // The person changed or removed one. Nothing of it is held here; a yes stays with the name it was given to.
        "changed" if own => json!({ "ok": true }),
        // Which apps may use one, for the Browser's page about it, and taking that back there. The same yeses stand in Settings.
        "users" if own => {
            let mut users: Vec<Value> = Vec::new();
            for g in yeses(state, text(args, "uid"))? {
                let change = (g.capability == API_CHANGE).then(|| g.constraints["name"].clone());
                if let Some(u) = users.iter_mut().find(|u| u["appId"] == json!(g.app_id)) {
                    if let (Some(c), Some(l)) = (change, u["changes"].as_array_mut()) { l.push(c) }
                    continue;
                }
                if let Some(a) = apps::visible_app_arc(state, &call.context, &g.app_id)? {
                    users.push(json!({ "appId": g.app_id, "name": a.manifest.name, "changes": change.into_iter().collect::<Vec<_>>() }));
                }
            }
            json!({ "users": users })
        }
        "stop" if own => {
            if call.actor.is_agentic() {
                return Err(MiniError::forbidden("Only the person takes this back."));
            }
            let from = text(args, "appId");
            let mut stopped = false;
            for g in yeses(state, text(args, "uid"))?.into_iter().filter(|g| g.app_id == from) {
                crate::trust::revoke(state, &format!("grant:{}", g.id))?;
                stopped = true;
            }
            json!({ "stopped": stopped })
        }
        op => return Err(MiniError::not_found(format!("{CAPABILITY} has no operation {op}."))),
    };
    Ok(CapOutput::Json(out))
}

/// Closes the page once nobody called from it for a while.
async fn sweeps(state: std::sync::Weak<crate::state::HostState>, ctx: Context, place: String) {
    loop {
        tokio::time::sleep(SWEEP).await;
        let Some(state) = state.upgrade() else { return };
        let held = browser(&state, &ctx, json!({ "op": "sweep" }), FIND_TIMEOUT).await.ok().and_then(|v| v["held"].as_i64()).unwrap_or(0);
        if held == 0 {
            lock(&state.webapi).sweeping.retain(|p| p != &place);
            return;
        }
    }
}
