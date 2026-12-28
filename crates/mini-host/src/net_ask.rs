//! What `net.fetch` asks the person about, one exact thing at a time (CONTRACT § 3):
//!
//! * **an address on their own network** the app did not list (`askLocal`): once for each app and host:port;
//! * **sending a saved key or password** (`attach`): once for each app, vault item and origin (scheme, host and port);
//! * **one source of website data** (`web.data`, `webdata.rs`): once for each app, source and the sites its rows come from;
//! * **a website API** (`web.api`, `webapi.rs`): reading with it once for each app and API, and each call that changes something every time,
//!   unless the person says "always" to that one call.
//!
//! * **one set of data another app shares** (`shared.data`, `shareddata.rs`): once for each app, set and the fields it has;
//! * **changing one kind of record in another app made here** (`made_access.rs`): once for each app, other app and kind.
//!
//! A lasting yes is a grant of its own capability name ([`LOCAL`], [`SEND`], [`SOURCE`], [`API_READ`], [`API_CHANGE`], [`SHARED`], [`CHANGE`]) whose constraints name that one thing. The names
//! are not in `CAPABILITIES`: no app can declare or call them, `grants_for(app, "vault")` and `grants_for(app, "net.fetch")`
//! never return them, and they never return for each other. So a yes to list or fill saved items says nothing about sending
//! one, and the other way round. They are listed, struck and put back in the Trust ledger and on the app's page like any other
//! yes, and go when the app does.

use crate::card::{self, CardInputs};
use crate::dispatch::{self, GRANTED_BY_REQUEST};
use crate::state::S;
use crate::apps;
use mini_contract::{
    Actor, ApprovalCard, ApprovalRequest, AttachAs, CardFlag, Context, Decision, ErrorCode, Grant, InstalledApp, LentSecret, LocalReach, MiniError, MiniResult,
    Offer, OfferId, RequestKind, RequestStatus, Risk, RuleDecision, SecretSend,
};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;

/// Reach one host:port on the person's own network.
pub const LOCAL: &str = "net.fetch.local";
/// Send one saved item to one origin. Under `vault.`, so a rule that blocks `cap:vault.*` blocks this too.
pub const SEND: &str = "vault.send";

/// Read one source of website data.
pub const SOURCE: &str = "web.data.source";
/// Read with one website API, as the person.
pub const API_READ: &str = "web.api.read";
/// Make one call of a website API that changes something there, as the person.
pub const API_CHANGE: &str = "web.api.change";
/// Read one set of data another app shares (`shareddata.rs`).
pub const SHARED: &str = "shared.data.set";
/// Change one kind of record in another app made here (`made_access.rs`).
pub const CHANGE: &str = "apps.records.change";

const WAIT_MS: u64 = 120_000;

/// Is this one of this module's grants or requests?
pub fn is_ours(capability: &str) -> bool {
    matches!(capability, LOCAL | SEND | SOURCE | API_READ | API_CHANGE | SHARED | CHANGE)
}
pub fn asked_here(r: &ApprovalRequest) -> bool {
    r.capability.as_deref().is_some_and(is_ours)
}

/// A yes kept when an update puts a new version in the app's place. Only while the new version still asks for what the yes
/// is about; what it asks for is reviewed as always, and without that grant the yes opens nothing.
pub fn kept_by_update(g: &Grant, next: &mini_contract::Manifest) -> bool {
    let asks_local = next.declares("net.fetch").is_some_and(|c| c.constraints.get("askLocal").and_then(Value::as_bool) == Some(true));
    let sends = next.declares("net.fetch").is_some() && next.declares("vault").is_some();
    // An old "always allow" for one kind of vault use (caps.rs `vault_yes_op`) is kept beside the install's answer, never as it.
    g.granted_by == GRANTED_BY_REQUEST && ((g.capability == LOCAL && asks_local) || (g.capability == SEND && sends) || (g.capability == SOURCE && next.declares("web.data").is_some()) || (g.capability == SHARED && next.declares("shared.data").is_some()) || (g.capability == CHANGE && next.declares("actions.invoke").is_some()) || (matches!(g.capability.as_str(), API_READ | API_CHANGE) && next.declares("web.api").is_some()) || (g.capability == "vault" && next.declares("vault").is_some()))
}

/// The place a grant is for, as a person reads it: `10.0.0.5:8080`, `api.stripe.com (“Stripe test”)`.
pub fn place_of(g: &Grant) -> Option<String> {
    let text = |k: &str| g.constraints[k].as_str().filter(|s| !s.is_empty());
    match g.capability.as_str() {
        LOCAL => text("at").map(String::from),
        SEND => {
            let origin = text("origin")?;
            Some(match text("item") {
                Some(item) => format!("{} (“{item}”)", origin_words(origin)),
                None => origin_words(origin),
            })
        }
        SHARED | CHANGE => Some(format!("{} (“{}”)", text("appName")?, text("title")?)),
        SOURCE | API_READ | API_CHANGE => {
            let site = text("site")?;
            Some(match text("name") {
                Some(name) => format!("{site} (“{name}”)"),
                None => site.to_string(),
            })
        }
        _ => None,
    }
}

/// `https://api.stripe.com:443` as `api.stripe.com`; the port and `http://` are said when they are not the usual ones.
fn origin_words(origin: &str) -> String {
    match origin.strip_prefix("https://") {
        Some(rest) => rest.strip_suffix(":443").unwrap_or(rest).to_string(),
        None => origin.strip_suffix(":80").unwrap_or(origin).to_string(),
    }
}

fn host_port(host: &str, port: u16) -> String {
    if host.contains(':') { format!("[{host}]:{port}") } else { format!("{host}:{port}") }
}

fn refused(message: impl Into<String>, reason: &str) -> MiniError {
    MiniError::forbidden(message).with_detail(json!({ "reason": reason }))
}

/// Before the rules and before any card: an agent may not send a saved key or accept a server's own certificate, whichever
/// app it acts through. The caller travels with a worker's calls (`CapCall.actor`), so an app's action an agent invoked is
/// refused here too.
pub(crate) fn refuse_agents(actor: &Actor, args: &Value) -> MiniResult<()> {
    let set = |k: &str| args.get(k).is_some_and(|v| !v.is_null() && v != &Value::Bool(false));
    if !actor.is_agentic() {
        return Ok(());
    }
    if set("attach") {
        return Err(refused("Agents cannot send your saved keys. Send this request yourself.", "agent"));
    }
    if set("ownCertificate") {
        return Err(refused("Agents cannot accept a server's own certificate. Send this request yourself.", "agent"));
    }
    Ok(())
}

// ---------------------------------------------------------------- one card at a time

/// The questions open now, by app and thing. Ten requests to one address raise one card, not ten: the rest wait for its
/// answer, and a no answers all that were waiting.
#[derive(Default)]
pub struct Queues(Mutex<HashMap<String, Arc<Queue>>>);

#[derive(Default)]
struct Queue {
    turn: tokio::sync::Mutex<()>,
    /// The last answer that was not a yes, and when it came.
    refusal: Mutex<Option<(Instant, MiniError)>>,
}

impl Queues {
    fn of(&self, key: &str) -> Arc<Queue> {
        let mut all = self.0.lock().unwrap_or_else(|e| e.into_inner());
        // Nobody waits on these any more.
        all.retain(|k, q| k == key || Arc::strong_count(q) > 1);
        all.entry(key.to_string()).or_default().clone()
    }
}

pub(crate) struct Question {
    pub capability: &'static str,
    pub kind: RequestKind,
    /// The one thing asked about, exactly as the grant will hold it. `same` compares what identifies it.
    pub constraints: Value,
    pub same: &'static [&'static str],
    pub host: String,
    /// Named on the card's Where.
    pub place: String,
    pub summary: String,
    pub what: String,
    /// What it is done with, in full: what a change would send.
    pub what_sub: Option<String>,
    /// What would be sent, by name, whole: the card shows all of it, or says how much of it there is no room for.
    pub sends: Vec<(String, String)>,
    pub where_sub: String,
    pub undo_sub: &'static str,
    pub title: String,
}

/// Already said yes to for good, or asked now. `Ok` means go ahead.
pub(crate) async fn allowed(state: &S, actor: &Actor, app: &InstalledApp, ctx: &Context, q: Question) -> MiniResult<()> {
    let action = format!("cap:{}", q.capability);
    let kinds: &[&str] = match actor {
        Actor::App { .. } => &["app", "any"],
        other => &[other.kind_str(), "any"],
    };
    // A block is kept. An allow rule is not a yes to this: a rule names a kind of call, never one key and one server.
    let rules = dispatch::live_rules(state)?;
    if let Some(r) = dispatch::matching_rule(&rules, kinds, &action, Some(&q.host), ctx).filter(|r| r.decision == RuleDecision::Deny) {
        return Err(MiniError::new(ErrorCode::DeniedByRule, format!("A rule blocks {action}.")).with_detail(json!({ "rule": r.id })));
    }
    let same = |c: &Value| q.same.iter().all(|k| c[*k] == q.constraints[*k]);
    let said_yes = || said_yes(state, app, q.capability, &same);
    let used = |id: String| crate::trust::note_use(state, &format!("grant:{id}"), &action);
    if let Some(id) = said_yes()? {
        used(id);
        return Ok(());
    }
    let asked_at = Instant::now();
    let key = dispatch::canonical_json(&json!([app.id, q.capability, q.same.iter().map(|k| &q.constraints[*k]).collect::<Vec<_>>()]));
    let queue = state.net_asks.of(&key);
    let _turn = queue.turn.lock().await;
    if let Some(id) = said_yes()? {
        used(id);
        return Ok(());
    }
    if let Some((_, e)) = queue.refusal.lock().unwrap_or_else(|e| e.into_inner()).as_ref().filter(|(at, _)| *at >= asked_at) {
        return Err(e.clone());
    }
    let answer = ask(state, actor, app, &action, &q).await;
    if let Err(e) = &answer {
        *queue.refusal.lock().unwrap_or_else(|e| e.into_inner()) = Some((Instant::now(), e.clone()));
    }
    answer
}

/// The lasting yes to this one thing, if the person gave it.
pub(crate) fn said_yes(state: &S, app: &InstalledApp, capability: &str, same: &dyn Fn(&Value) -> bool) -> MiniResult<Option<String>> {
    Ok(state.store.grants_for(&app.id, capability)?.into_iter().find(|g| g.decision == RuleDecision::Allow && g.granted_by == GRANTED_BY_REQUEST && same(&g.constraints)).map(|g| g.id))
}

async fn ask(state: &S, actor: &Actor, app: &InstalledApp, action: &str, q: &Question) -> MiniResult<()> {
    // Data that anyone can see, read where nobody is signed in, is the least of them. What is done on a site as the person is the most.
    let risk = match q.capability { SEND | API_CHANGE => Risk::High, SOURCE => Risk::Low, _ => Risk::Medium };
    let mut req = dispatch::new_request(
        q.kind,
        actor,
        Some(&app.id),
        Some(action),
        Some(q.capability),
        q.summary.clone(),
        // `constraints` is what a lasting yes keeps (dispatch::decide_from_seen), so it names the exact thing and nothing else.
        json!({ "appName": app.manifest.name, "where": q.place, "whereKind": if q.capability.starts_with("web.") { "site" } else { "address" }, "constraints": q.constraints }),
        risk,
        None,
    );
    // The card says until when the request waits, which is as long as the call does.
    req.expires_at = req.expires_at.min(req.created_at + WAIT_MS as i64);
    card::attach(&mut req, &CardInputs::default());
    if let Some(mut c) = card::of(&req) {
        shape(&mut c, q);
        req.detail["card"] = serde_json::to_value(c).map_err(|e| MiniError::internal(e.to_string()))?;
    }
    let req = dispatch::create_request(state, req)?;
    // Withdrawn when the wait ends or the caller goes away, so no Allow is left for a request that already failed.
    let _withdraw = dispatch::WithdrawOnDrop::new(state, &req.id);
    let decided = dispatch::wait_request(state, &req.id, WAIT_MS).await?;
    match decided.status {
        RequestStatus::Allowed => dispatch::use_decided(state, &decided),
        RequestStatus::Denied => Err(MiniError::new(ErrorCode::RequestDenied, "The request was denied.").with_detail(json!({ "request": decided.id }))),
        _ => Err(MiniError::new(ErrorCode::RequestExpired, "Nobody answered the request in time.").with_detail(json!({ "request": decided.id }))),
    }
}

/// What is sent stands in its cell of the card up to this many characters, and below the card from there on.
const SENDS_SHORT: usize = 240;
const SENDS_MAX: usize = 12_000;

/// The host's card in the words of this question. Always is offered although sending a key is high risk: it names one item
/// and one server, so its reach is bounded by what the person reads here.
fn shape(c: &mut ApprovalCard, q: &Question) {
    use mini_contract::card::CellSource;
    let cut = |s: &str, max: usize| crate::trust_model::middle_ellipsis(&card::safe_text(s), max);
    c.title = cut(&q.title, 80);
    (c.what.text, c.what.sub, c.what.unknown, c.what.source) = (cut(&q.what, 60), q.what_sub.as_deref().map(|s| cut(s, 300)), None, CellSource::Mini);
    (c.r#where.text, c.r#where.sub, c.r#where.unknown) = (cut(&q.place, 60), Some(cut(&q.where_sub, 80)), None);
    if !q.sends.is_empty() {
        // Each value by itself: one that looks like a secret hides itself and nothing else, and none can pass for the next one.
        let each: Vec<String> = q.sends.iter().map(|(name, v)| if v.trim().is_empty() { format!("{name}: nothing") } else { format!("{name}: “{}”", card::safe_text(v)) }).collect();
        let line = each.join(" · ");
        if line.chars().count() <= SENDS_SHORT {
            c.what.sub = Some(card::words_up_to(&line, SENDS_SHORT).text);
        } else {
            c.what.sub = Some("All that is sent is below".into());
            c.preview = Some(card::words_up_to(&each.join("\n"), SENDS_MAX));
        }
    }
    if card::is_mixed_script(&q.host) && !c.flags.contains(&CardFlag::MixedScript) {
        c.flags.push(CardFlag::MixedScript);
    }
    (c.undo.sub, c.undo.unknown) = (Some(q.undo_sub.into()), None);
    if matches!(q.capability, SOURCE | API_READ | SHARED) {
        (c.undo.text, c.undo.state) = ("Read only".into(), mini_contract::card::UndoState::Readonly);
    }
    // One app reads another's rows: nothing is changed and nothing leaves this computer.
    if q.capability == SHARED {
        (c.kind, c.risk_class) = (mini_contract::ActionKind::Share, Some("read".into()));
    }
    if q.capability == CHANGE {
        c.kind = mini_contract::ActionKind::Edit;
        c.undo.text = "What it changes stays".into();
    }
    let offer = |id, decision, label: &str, primary: bool| Offer { id, decision, label: label.into(), bound: None, primary: primary.then_some(true), default_expiry_ms: None, max_expiry_ms: None };
    // An address on their own network and a source of data are asked about once, so the lasting yes leads there; a key and a change on a site lead with once.
    let lasting_first = !matches!(q.capability, SEND | API_CHANGE);
    c.offers = vec![
        offer(OfferId::Deny, Decision::Deny, "Don't allow", false),
        offer(OfferId::Once, Decision::AllowOnce, "Allow once", !lasting_first),
        offer(OfferId::Always, Decision::AllowAlways, "Always allow", lasting_first),
    ];
}

/// The app whose code makes the call, still here and turned on.
fn app_of(state: &S, ctx: &Context, app_id: &str) -> MiniResult<InstalledApp> {
    let app = match apps::visible_app(state, ctx, app_id)? {
        Some(a) => a,
        None => apps::find_app(state, app_id)?.ok_or_else(|| MiniError::forbidden("This app is not installed."))?,
    };
    if !app.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", app.manifest.name)));
    }
    Ok(app)
}

// ---------------------------------------------------------------- an address on the person's own network

pub(crate) async fn local_reach(state: &S, ask: LocalReach) -> MiniResult<()> {
    if ask.actor.is_agentic() {
        return Err(refused(format!("`{}` is on your own network, and agents cannot ask to reach it.", ask.host), "agent"));
    }
    let app = app_of(state, &ask.context, &ask.app_id)?;
    let granted = dispatch::grant_constraints(state, &app, "net.fetch")?;
    let declared = app.manifest.declares("net.fetch").and_then(|c| c.constraints.get("askLocal")).and_then(Value::as_bool) == Some(true);
    if !declared || granted["askLocal"] != true {
        return Err(MiniError::forbidden(format!("`{}` is a local or private address; the app's grant must list it explicitly", ask.host)));
    }
    let place = host_port(&ask.host, ask.port);
    let name = &app.manifest.name;
    let question = Question {
        capability: LOCAL,
        kind: RequestKind::Capability,
        constraints: json!({ "at": place }),
        same: &["at"],
        host: ask.host,
        summary: format!("{name} wants to reach {place} on your own network"),
        what: "Send requests and read the answers".into(),
        what_sub: None,
        sends: Vec::new(),
        where_sub: "On your own network".into(),
        undo_sub: "What was sent stays sent",
        title: format!("Reach {place} on your own network"),
        place,
    };
    allowed(state, &ask.actor, &app, &ask.context, question).await
}

// ---------------------------------------------------------------- a saved key in a request

pub(crate) async fn secret_for_request(state: &S, ask: SecretSend) -> MiniResult<LentSecret> {
    if ask.actor.is_agentic() {
        return Err(refused("Agents cannot send your saved keys. Send this request yourself.", "agent"));
    }
    let app = app_of(state, &ask.context, &ask.app_id)?;
    // The person answers for the app they are using: another app may not send their keys through this one's actions.
    if matches!(&ask.actor, Actor::App { app_id } if app_id != &app.id) {
        return Err(refused(format!("Only {} itself can send your saved keys, not another app through it.", app.manifest.name), "other_app"));
    }
    for cap in ["net.fetch", "vault"] {
        dispatch::grant_constraints(state, &app, cap)?;
    }
    let ask_host = ask.host.clone();
    let origin = format!("{}://{}", ask.scheme, host_port(&ask.host, ask.port));
    let item = item_of(state, &ask.item_id, ask.how).await?;
    let server = origin_words(&origin);
    let shown = item.name.chars().filter(|c| !c.is_control()).take(80).collect::<String>();
    let shown = shown.trim();
    let thing = if item.login { "password" } else { "key" };
    let named = if shown.is_empty() { format!("a saved {thing}") } else { format!("your saved {thing} “{shown}”") };
    let question = Question {
        capability: SEND,
        kind: RequestKind::Credential,
        constraints: json!({ "itemId": ask.item_id, "item": shown, "origin": origin }),
        same: &["itemId", "origin"],
        host: ask_host.clone(),
        place: server.clone(),
        summary: format!("{} wants to send {named} to {server}", app.manifest.name),
        what: format!("Send {named}"),
        what_sub: None,
        sends: Vec::new(),
        where_sub: match &item.site {
            Some(site) if !on_site(&ask_host, site) => format!("Saved for {site}. The app never sees it"),
            _ => "The app never sees it".into(),
        },
        undo_sub: "The server receives it",
        title: format!("Send {named} to {server}"),
    };
    allowed(state, &ask.actor, &app, &ask.context, question).await?;
    lend(state, ask.item_id, item.login).await
}

struct Item {
    name: String,
    login: bool,
    /// The site a login is saved for, to say so when it would go somewhere else.
    site: Option<String>,
}

fn on_site(host: &str, site: &str) -> bool {
    host == site || host.ends_with(&format!(".{site}"))
}

/// `https://Example.com/login` and `example.com` as `example.com`.
fn mini_site(site: &str) -> String {
    let s = site.trim().to_ascii_lowercase();
    let s = s.split_once("://").map_or(s.as_str(), |(_, r)| r);
    let s = s.split(['/', '?', '#']).next().unwrap_or("");
    s.rsplit_once('@').map_or(s, |(_, h)| h).split(':').next().unwrap_or("").chars().filter(|c| !c.is_control()).take(80).collect()
}

fn locked() -> MiniError {
    refused("Your vault is locked. Unlock it in Mini, then send the request again.", "vault_locked")
}

/// The item, checked before the person is asked: the vault is open, it is there, and it is a kind that can be sent this way.
async fn item_of(state: &S, id: &str, how: AttachAs) -> MiniResult<Item> {
    let (vault, id) = (state.vault()?.clone(), id.to_string());
    off_thread(move || {
        if vault.status()?["locked"] != false {
            return Err(locked());
        }
        let meta = vault.list(None)?.into_iter().find(|m| m["id"].as_str() == Some(id.as_str())).ok_or_else(|| MiniError::not_found("That saved item is not in your vault any more."))?;
        let login = match meta["kind"].as_str() {
            Some("api_key") if how == AttachAs::Basic => return Err(MiniError::invalid("Sending a name and password needs a saved login, not a key.")),
            Some("api_key") => false,
            Some("login") => true,
            _ => return Err(MiniError::invalid("Only saved keys and logins can be sent with a request.")),
        };
        let site = login.then(|| mini_site(meta["site"].as_str().unwrap_or_default())).filter(|s| !s.is_empty());
        Ok(Item { site, name: meta["name"].as_str().or(meta["title"].as_str()).unwrap_or_default().to_string(), login })
    })
    .await
}

async fn lend(state: &S, id: String, login: bool) -> MiniResult<LentSecret> {
    let vault = state.vault()?.clone();
    off_thread(move || {
        // It may have been locked while the card was up.
        if vault.status()?["locked"] != false {
            return Err(locked());
        }
        Ok(if login {
            LentSecret { username: Some(vault.secret(&id, "username").unwrap_or_default()), secret: vault.secret(&id, "password")? }
        } else {
            LentSecret { username: None, secret: vault.secret(&id, "key")? }
        })
    })
    .await
}

async fn off_thread<T: Send + 'static>(f: impl FnOnce() -> MiniResult<T> + Send + 'static) -> MiniResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| MiniError::internal(e.to_string()))?
}
