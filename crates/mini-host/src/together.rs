//! One yes for a list of changes in several apps (CONTRACT § 4.3, `actions.invoke/together`).
//!
//! An agent run that is about to change several things says all of them first. The host puts them on one card, in its own words,
//! and the person's yes covers exactly those calls, each once: the action, the app and the whole input, by its hash
//! ([`dispatch::input_hash`]), in the same run and the same workspace. It is never more than Full mode would let the run do:
//!
//! * Only a change inside Mini (`sideEffect: "local"`) that asks because of the mode is covered. One that sends, publishes, deletes
//!   for good, runs a command, spends, or that a rule, a check, the organisation or a stain asks about, still asks for itself.
//! * The mode, the rules and the policy are read again when the call is made ([`covered_by_mode`] and the caller).
//! * An input may take a value from what an earlier change of the list answered (`{{1.trip.id}}`). The host puts it in, from the
//!   answer it saw itself, so the yes still fits one exact input.
//!
//! Kept in memory: after a restart, or once the run ends, a list covers nothing and each call asks as usual.

use crate::card::{self, safe_text};
use crate::channels::text::label;
use crate::dispatch::{self, Verdict};
use crate::state::{HostState, S};
use mini_contract::card::{ApprovalCard, CardCell, CardFacts, CardWho, CellSource, Offer, OfferId, UndoCell, UndoState};
use mini_contract::{ActionDef, ActionKind, Actor, ApprovalRequest, Context, Decision, ErrorCode, InstalledApp, MiniError, MiniResult, RequestKind, RequestStatus, Risk, SideEffect};
use serde_json::{json, Value};

/// `action` of the request, as a question's is `actions.invoke/ask`.
pub const REQUEST_ACTION: &str = "actions.invoke/together";
/// The most changes in one list: a person reads it whole before they say yes.
pub const MAX_CHANGES: usize = 12;
/// How long after the yes a change of the list is still covered.
const COVERS_MS: i64 = 30 * 60 * 1000;
/// The most lists kept at once, over all runs.
const MAX_KEPT: usize = 64;
/// The longest value one change may take from another's answer.
const MAX_TAKEN: usize = 512;
const LINE: usize = 240;
const VALUE: usize = 80;

struct Change {
    app_id: String,
    action: String,
    /// The input as it was listed, with any `{{1.trip.id}}` still in it.
    input: Value,
    /// Set once every value it takes is known.
    hash: Option<String>,
    covered: bool,
    used: bool,
    answered: bool,
}

pub struct List {
    request: Option<String>,
    actor: Actor,
    task: String,
    context: Context,
    changes: Vec<Change>,
    /// When it was made, for dropping the oldest.
    at: i64,
}

pub type Lists = std::sync::Mutex<Vec<List>>;

/// `{{2.trip.id}}` as (2, ["trip", "id"]). Only a value that is nothing else is one.
fn taken(v: &str) -> Option<(usize, Vec<&str>)> {
    let inner = v.strip_prefix("{{")?.strip_suffix("}}")?;
    let mut parts = inner.split('.');
    let n: usize = parts.next().filter(|n| n.len() <= 2 && n.bytes().all(|b| b.is_ascii_digit()))?.parse().ok()?;
    let path: Vec<&str> = parts.collect();
    let plain = |p: &&str| !p.is_empty() && p.len() <= 64 && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
    (n > 0 && !path.is_empty() && path.len() <= 6 && path.iter().all(|p| plain(p))).then_some((n, path))
}

/// Every change number `input` takes a value from.
fn takes_from(input: &Value, out: &mut Vec<usize>) {
    match input {
        Value::String(s) => out.extend(taken(s).map(|(n, _)| n)),
        Value::Array(a) => a.iter().for_each(|v| takes_from(v, out)),
        Value::Object(m) => m.values().for_each(|v| takes_from(v, out)),
        _ => {}
    }
}

/// `input` with the values taken from change `n`'s answer put in. `None` when the answer does not hold one.
fn put_in(input: &Value, n: usize, answer: &Value) -> Option<Value> {
    Some(match input {
        Value::String(s) => match taken(s) {
            Some((from, path)) if from == n => {
                let got = path.iter().try_fold(answer, |v, p| match v {
                    Value::Array(a) => p.parse::<usize>().ok().and_then(|i| a.get(i)),
                    _ => v.get(*p),
                })?;
                match got {
                    Value::String(t) if t.len() <= MAX_TAKEN => got.clone(),
                    Value::Number(_) | Value::Bool(_) => got.clone(),
                    _ => return None,
                }
            }
            _ => input.clone(),
        },
        Value::Array(a) => Value::Array(a.iter().map(|v| put_in(v, n, answer)).collect::<Option<_>>()?),
        Value::Object(m) => Value::Object(m.iter().map(|(k, v)| Some((k.clone(), put_in(v, n, answer)?))).collect::<Option<_>>()?),
        other => other.clone(),
    })
}

/// Does this call ask only because the run is in Ask mode? Then, and only then, may a list's yes cover it. A rule of the person's
/// or the organisation's that asks is found by looking at the call as one that changes nothing, which no mode asks about.
pub fn covered_by_mode(state: &HostState, actor: &Actor, def: &ActionDef, target: Option<&str>, ctx: &Context, mode: Option<&str>, facts: &dispatch::CallFacts) -> MiniResult<bool> {
    if def.side_effect != SideEffect::Local || def.asks.is_some() || !matches!(actor, Actor::Agent { .. }) {
        return Ok(false);
    }
    let (as_read, _) = dispatch::evaluate_call(state, actor, &def.id, SideEffect::None, target, ctx, mode, facts)?;
    Ok(matches!(as_read, Verdict::Allow))
}

/// The run's yes to a list that holds exactly this call, used up by taking it. Answers the request that gave it.
pub fn take(state: &HostState, actor: &Actor, task: Option<&str>, app_id: &str, action: &str, hash: &str, ctx: &Context) -> MiniResult<Option<String>> {
    let Some(task) = task else { return Ok(None) };
    if state.ended_tasks.lock().unwrap().contains(task) {
        return Ok(None);
    }
    let mut lists = state.together.lock().unwrap();
    for l in lists.iter_mut().rev() {
        let Some(id) = l.request.as_deref().filter(|_| l.task == task && l.actor == *actor && l.context == *ctx) else { continue };
        let Some(c) = l.changes.iter_mut().find(|c| c.covered && !c.used && c.app_id == app_id && c.action == action && c.hash.as_deref() == Some(hash)) else { continue };
        let Some(r) = state.store.request_get(id)? else { continue };
        let yes = r.status == RequestStatus::Allowed && r.decision == Some(Decision::AllowOnce) && r.decided_by.as_deref() == Some("user");
        if yes && r.decided_at.is_some_and(|at| mini_contract::now_ms() - at < COVERS_MS) {
            c.used = true;
            return Ok(Some(id.to_string()));
        }
    }
    Ok(None)
}

/// A change of the run's went through: later changes of its list that take a value from its answer now have their exact input.
pub fn answered(state: &HostState, actor: &Actor, task: Option<&str>, action: &str, input: &Value, output: &Value) {
    let Some(task) = task else { return };
    let mut lists = state.together.lock().unwrap();
    if !lists.iter().any(|l| l.task == task) {
        return;
    }
    let hash = dispatch::input_hash(input);
    for l in lists.iter_mut().filter(|l| l.task == task && l.actor == *actor) {
        let Some(at) = l.changes.iter().position(|c| !c.answered && c.action == action && c.hash.as_deref() == Some(hash.as_str())) else { continue };
        l.changes[at].answered = true;
        for c in l.changes.iter_mut().skip(at + 1).filter(|c| c.hash.is_none()) {
            let Some(next) = put_in(&c.input, at + 1, output) else { continue };
            c.input = next;
            let mut left = Vec::new();
            takes_from(&c.input, &mut left);
            if left.is_empty() {
                c.hash = Some(dispatch::input_hash(&c.input));
            }
        }
        return;
    }
}

/// The lists of a run that ended cover nothing any more.
pub fn end(state: &HostState, task: &str) {
    state.together.lock().unwrap().retain(|l| l.task != task);
}

fn count(n: usize, one: &str) -> String {
    format!("{n} {one}{}", if n == 1 { "" } else { "s" })
}

/// Looks like an id nobody can read: a run of letters and digits with no space, or one with a prefix (`trip_8f…`).
fn is_id(key: &str, v: &str) -> bool {
    key == "id" || key.ends_with("Id") || key.ends_with("_id") || key == "expectedUpdatedAt" || (v.len() >= 16 && !v.contains([' ', '/', '.', ':']) && v.bytes().any(|b| b.is_ascii_digit()) && v.bytes().any(|b| b.is_ascii_alphabetic()))
}

/// `dueDate` and `due_date` as "due date".
fn key_words(key: &str) -> String {
    let mut out = String::new();
    for c in key.chars() {
        if c == '_' || c == '-' {
            out.push(' ');
        } else if c.is_uppercase() {
            out.push(' ');
            out.extend(c.to_lowercase());
        } else {
            out.push(c);
        }
    }
    label(&out, 30).unwrap_or_default()
}

fn text_words(t: &str) -> Option<String> {
    let all = t.chars().count();
    let short = label(t, VALUE)?;
    Some(if all > VALUE { format!("“{}” ({all} characters)", safe_text(&short)) } else { format!("“{}”", safe_text(&short)) })
}

/// The name of a thing in a list: its own words, or what a teller of it would say first.
fn name_of(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => label(s, 40),
        Value::Number(n) => Some(n.to_string()),
        Value::Object(m) => ["name", "title", "text", "item", "front", "label", "path"].iter().find_map(|k| m.get(*k)?.as_str()).and_then(|s| label(s, 40)),
        _ => None,
    }
    .map(|s| safe_text(&s))
}

/// What a call carries, in words: its name first, then each other field.
fn input_words(input: &Value) -> String {
    const FIRST: &[&str] = &["title", "name", "text", "body", "path", "from", "to", "amount", "currency"];
    let Some(m) = input.as_object() else { return String::new() };
    let mut keys: Vec<&String> = m.keys().collect();
    keys.sort_by_key(|k| (FIRST.iter().position(|f| f == k).unwrap_or(FIRST.len()), k.as_str()));
    let mut parts: Vec<String> = Vec::new();
    for k in keys {
        let word = key_words(k);
        let hidden = dispatch::secret_key(k);
        match &m[k] {
            Value::Null => {}
            _ if hidden => parts.push(format!("{word} {}", dispatch::HIDDEN)),
            Value::String(s) => match taken(s) {
                Some((n, _)) => parts.push(format!("{} from step {n}", if word.is_empty() || k == "id" { "the one" } else { &word })),
                None if s.trim().is_empty() || is_id(k, s) => {}
                // A day as a person writes it, and "every day", need no quotes: neither is somebody's own words.
                None if card::day_words(s.trim()) != s.trim() => parts.push(format!("{word} {}", card::day_words(s.trim()))),
                None if s.bytes().all(|b| b.is_ascii_digit() || matches!(b, b':' | b'.' | b',')) => parts.push(format!("{word} {}", s.trim())),
                None if k == "every" && matches!(s.as_str(), "day" | "weekday" | "week" | "month" | "year") => parts.push(format!("every {s}")),
                None => parts.extend(text_words(s).map(|t| if matches!(k.as_str(), "title" | "name" | "text" | "body" | "path") && parts.is_empty() { t } else { format!("{word} {t}") })),
            },
            Value::Number(n) if k == "minutes" => parts.push(if n.as_i64() == Some(1) { "1 minute".into() } else { format!("{n} minutes") }),
            Value::Number(n) if k != "expectedUpdatedAt" => parts.push(format!("{word} {n}")),
            Value::Number(_) => {}
            Value::Bool(b) => parts.push(format!("{word}: {}", if *b { "yes" } else { "no" })),
            Value::Array(a) if a.is_empty() => {}
            Value::Array(a) => {
                let names: Vec<String> = a.iter().filter(|v| v.as_str().is_none_or(|s| !is_id("", s))).filter_map(name_of).take(6).collect();
                let more = a.len() - names.len();
                parts.push(if names.is_empty() { format!("{word}: {}", count(a.len(), "thing")) } else { format!("{word}: {}{}", names.join(", "), if more > 0 { format!(" and {more} more") } else { String::new() }) });
            }
            Value::Object(o) if o.is_empty() => {}
            v @ Value::Object(_) => parts.push(match name_of(v) { Some(n) => format!("{word} “{n}”"), None => format!("{word} set") }),
        }
    }
    parts.join(", ")
}

/// "1. Trips: Add a trip, “Lisbon”, from 1 Mar 2027".
fn line(n: usize, app: &InstalledApp, def: &ActionDef, input: &Value, itself: bool) -> String {
    let app = label(&app.manifest.name, 40).unwrap_or_else(|| "An app".into());
    let title = label(&def.title, 80).unwrap_or_else(|| "Change something".into());
    let what = input_words(input);
    let chars: Vec<char> = format!("{n}. {app}: {title}{}{what}", if what.is_empty() { "" } else { ", " }).chars().collect();
    let shown = if chars.len() > LINE { format!("{}…", chars[..LINE - 1].iter().collect::<String>()) } else { chars.into_iter().collect() };
    if itself { format!("{shown} (asks you again)") } else { shown }
}

/// Kinds that always have a question of their own, whatever the app declares as the side effect.
fn always_itself(kind: ActionKind) -> bool {
    matches!(kind, ActionKind::Send | ActionKind::Pay | ActionKind::Share | ActionKind::Run | ActionKind::Install | ActionKind::Credential | ActionKind::Guest)
}

/// `actions.invoke/together {task, mode?, changes: [{action, input, stays?}]}`: lists the changes and, when the mode would ask
/// about any of them, raises the one request for all. Answers `{request?, expiresAt?, changes: [{asks: "no"|"list"|"itself"}]}`.
/// `stays`: the caller knows no way to put it back; anything that reaches out of Mini is said to stay whatever the caller says.
pub fn propose(state: &S, actor: &Actor, app: &InstalledApp, args: &Value, context: Option<&Context>) -> MiniResult<Value> {
    let Actor::Agent { run_id, app_id } = actor else { return Err(MiniError::forbidden("Only an agent run can list changes.")) };
    let task = args["task"].as_str().ok_or_else(|| MiniError::invalid("task is required."))?;
    if task != run_id {
        return Err(MiniError::forbidden("A run can only list its own changes."));
    }
    dispatch::claim_task(state, actor, task);
    if state.task_owners.lock().unwrap().get(task).map(String::as_str) != Some(format!("app:{app_id}").as_str()) {
        return Err(MiniError::forbidden("That task belongs to another app or agent."));
    }
    if state.ended_tasks.lock().unwrap().contains(task) {
        return Err(MiniError::new(ErrorCode::Conflict, "That run has ended.").with_detail(json!({ "reason": "task_ended" })));
    }
    let mode = args["mode"].as_str().filter(|m| matches!(*m, "read" | "ask" | "full"));
    let listed = args["changes"].as_array().filter(|c| !c.is_empty() && c.len() <= MAX_CHANGES).ok_or_else(|| MiniError::invalid(format!("changes must be a list of 1 to {MAX_CHANGES}.")))?;
    let ctx = dispatch::effective_context(state, actor, context)?;
    let granted = dispatch::grant_constraints(state, app, "actions.invoke")?;
    let policy = ctx.org.is_some().then(|| crate::policy::effective(state, &ctx));
    let asker = crate::app_words::asker(state, actor);

    let mut changes = Vec::new();
    let mut answers = Vec::new();
    let (mut back, mut stay) = (Vec::new(), Vec::new());
    let mut goes_out = false;
    let mut apps: Vec<String> = Vec::new();
    let mut asks = false;
    for (i, c) in listed.iter().enumerate() {
        let n = i + 1;
        let wrong = |m: String| MiniError::invalid(format!("Change {n}: {m}")).with_detail(json!({ "change": n }));
        let action = c["action"].as_str().ok_or_else(|| wrong("action is required.".into()))?;
        let input = if c["input"].is_null() { json!({}) } else { c["input"].clone() };
        let (target, def) = dispatch::find_action(state, &ctx, action).map_err(|e| wrong(e.message))?;
        if def.side_effect == SideEffect::None {
            return Err(wrong(format!("{action} changes nothing. List only changes.")));
        }
        dispatch::check_invoke_scope(app, &granted, &def.id, false)?;
        crate::made_access::closed(state, app, &target, &def).map_err(|e| wrong(e.message))?;
        // What the person closed to agents is refused here as well, so nobody is asked about a list that cannot be made.
        if let Some(e) = crate::app_limits::refuse(state, actor, &target, &def, &input, &ctx)? {
            return Err(MiniError::new(e.code, format!("Change {n}: {}", e.message)).with_detail(json!({ "change": n })));
        }
        let mut from = Vec::new();
        takes_from(&input, &mut from);
        if from.iter().any(|f| *f >= n) {
            return Err(wrong("it can take a value only from a change listed before it.".into()));
        }
        // With a value still to come the input is checked when the call is made.
        if from.is_empty() {
            dispatch::validate_input(&def, &input).map_err(|e| wrong(e.message))?;
            dispatch::check_undeclared(&def, &input, actor).map_err(|e| wrong(e.message))?;
        }
        let place = dispatch::where_for_action(&def, &input);
        let facts = dispatch::CallFacts { recipients: dispatch::recipients_for_action(&def, &input), money: card::money_of(&def, &input) };
        let (verdict, _) = dispatch::evaluate_call(state, actor, &def.id, def.side_effect, place.as_deref(), &ctx, mode, &facts)?;
        if let Verdict::Deny(e) = verdict {
            return Err(MiniError::new(e.code, format!("Change {n}: {}", e.message)).with_detail(json!({ "change": n })));
        }
        // The card this call would have had by itself says how risky it is and what kind of thing it does.
        let mut alone = dispatch::new_request(RequestKind::Action, actor, Some(&target.id), Some(&def.id), None, def.title.clone(), json!({ "input": input, "appName": target.manifest.name }), dispatch::risk_for(def.side_effect), Some(task));
        if let Some(k) = def.card.as_ref().and_then(|c| c.kind) {
            alone.detail["cardKind"] = json!(k);
        }
        let own = card::build(&alone, &card::CardInputs { app: Some(&target), def: Some(&def), asker: Some(&asker), ..Default::default() });
        let risky = own.as_ref().is_none_or(|c| c.risk > Risk::Medium || c.blocked.is_some() || always_itself(c.kind));
        let by_policy = policy.as_ref().is_some_and(|p| crate::policy::high_risk(p, actor, &def.id, &input).is_some());
        let asking = matches!(verdict, Verdict::Ask) || by_policy || def.asks.is_some();
        let covered = asking && !risky && !by_policy && covered_by_mode(state, actor, &def, place.as_deref(), &ctx, mode, &facts)?;
        let itself = asking && !covered;
        asks |= covered;
        goes_out |= def.side_effect == SideEffect::External;
        let stays = c["stays"] == true || def.side_effect == SideEffect::External;
        let said = line(n, &target, &def, &input, itself);
        if stays { stay.push(said) } else { back.push(said) }
        if !apps.contains(&target.manifest.name) {
            apps.push(target.manifest.name.clone());
        }
        answers.push(json!({ "asks": if covered { "list" } else if itself { "itself" } else { "no" } }));
        changes.push(Change { app_id: target.id, action: def.id, hash: from.is_empty().then(|| dispatch::input_hash(&input)), input, covered, used: false, answered: false });
    }

    let request = if asks { Some(dispatch::create_request(state, request(actor, app, task, &ctx, &apps, changes.len(), back, stay, goes_out))?) } else { None };
    // Kept also when nothing asks: the mode can be turned down while the run works, and then each call asks as usual.
    let mut lists = state.together.lock().unwrap();
    if lists.len() >= MAX_KEPT {
        let oldest = lists.iter().enumerate().min_by_key(|(_, l)| l.at).map(|(i, _)| i);
        oldest.map(|i| lists.remove(i));
    }
    lists.push(List { request: request.as_ref().map(|r| r.id.clone()), actor: actor.clone(), task: task.into(), context: ctx, changes, at: mini_contract::now_ms() });
    Ok(match request {
        Some(r) => json!({ "request": r.id, "expiresAt": r.expires_at, "changes": answers }),
        None => json!({ "changes": answers }),
    })
}

#[allow(clippy::too_many_arguments)]
fn request(actor: &Actor, app: &InstalledApp, task: &str, ctx: &Context, apps: &[String], changes: usize, back: Vec<String>, stay: Vec<String>, goes_out: bool) -> ApprovalRequest {
    let title = format!("Make {} in {}", count(changes, "change"), count(apps.len(), "app"));
    let names: Vec<String> = apps.iter().filter_map(|a| label(a, 30)).collect();
    let where_ = if names.len() > 3 { format!("{} and {} more", names[..2].join(", "), names.len() - 2) } else if names.len() == 3 { format!("{}, {} and {}", names[0], names[1], names[2]) } else { names.join(" and ") };
    let cell = |text: &str, sub: Option<&str>| CardCell { text: text.into(), sub: sub.map(Into::into), source: CellSource::Mini, unknown: None };
    let (state, undo) = match (back.is_empty(), stay.is_empty()) {
        (_, true) => (UndoState::Undoable, "Can be undone together"),
        (false, false) => (UndoState::Partly, "Partly undoable"),
        (true, false) => (UndoState::No, "Can't be undone"),
    };
    let mut notes = Vec::new();
    if changes > 1 {
        notes.push("If one can't be made, Mini puts back the ones before it.".to_string());
    }
    if !stay.is_empty() {
        notes.push("What can't be put back stays, so it is done last.".to_string());
    }
    if goes_out && changes > 1 {
        notes.push("Once something has gone out of Mini, the changes made before it stay too.".to_string());
    }
    let mut facts = Vec::new();
    for (title, lines) in [("Made together", back), ("Can't be put back", stay)] {
        if !lines.is_empty() {
            facts.push(CardFacts { title: title.into(), lines, more: None });
        }
    }
    let mut r = dispatch::new_request(RequestKind::Action, actor, Some(&app.id), Some(REQUEST_ACTION), None, format!("{} wants to {}{}", actor.name(), "make", &title["Make".len()..]), json!({ "appName": where_, "context": ctx }), Risk::Medium, Some(task));
    // Allow once or not at all, and only where the whole list shows (`ask_every::once_only`).
    r.detail["everyTime"] = json!(true);
    r.detail["input"] = json!({});
    r.detail["together"] = json!({ "changes": changes, "apps": apps.len() });
    let offer = |id, decision, label: &str, primary: bool| Offer { id, decision, label: label.into(), bound: None, primary: primary.then_some(true), default_expiry_ms: None, max_expiry_ms: None };
    let card = ApprovalCard {
        v: 1,
        kind: ActionKind::Edit,
        risk: Risk::Medium,
        risk_class: Some("write_local".into()),
        title: title.clone(),
        because: None,
        who: CardWho { kind: "agent".into(), name: "Agent".into(), harness: None },
        what: cell(&title, None),
        r#where: cell(&where_, None),
        cost: cell("Free", None),
        undo: UndoCell { text: undo.into(), sub: None, source: CellSource::Mini, unknown: None, state, until: None },
        preview: None,
        facts,
        fact_notes: notes,
        offers: vec![offer(OfferId::Deny, Decision::Deny, "Don't make them", false), offer(OfferId::Once, Decision::AllowOnce, "Make them", true)],
        blocked: None,
        flags: Vec::new(),
        note: None,
        private: None,
        via: None,
        routed_to: r.routed_to.clone(),
        expires_at: r.expires_at,
        guest: None,
        agent_id: None,
    };
    r.detail["card"] = json!(card);
    r
}

#[cfg(test)]
#[path = "together_tests.rs"]
mod tests;
