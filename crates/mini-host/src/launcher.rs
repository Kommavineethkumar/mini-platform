//! The core setting `launcher` (CONTRACT § 3.17): what a person changed about the launcher (aliases, hidden and shown rows,
//! pins, commands of their own), and the capability `shell.launcher` that lets an app or an agent read and change it.
//!
//! The rules and the words are those of `sdk/types/launcherSettings.ts`; the two run the same cases
//! (`sdk/js/contract/launcherSettings.cases.json`). What only the host decides is here: who made a command (`madeBy`) comes
//! from the caller, never from what it sent, so the person is asked before their first press of a command they did not make.

use crate::apps;
use crate::state::S;
use mini_contract::launcher::{launcher_hidden, launcher_line_ok};
use mini_contract::{app_ids, Actor, CapCall, CapOutput, Event, InstalledApp, MiniError, MiniResult};
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, HashSet};
use std::sync::{Mutex, MutexGuard};

#[path = "launcher_list.rs"]
mod list;

pub const SETTING: &str = "launcher";
pub const CAPABILITY: &str = "shell.launcher";
/// Tells the shell to show a list in the launcher (`launcher_list.rs`): `{title, note?, items, from, by, relaySession?}`. `from`
/// is `{kind, name}` of who sent it by the host's word, or null for the person.
pub const SHOW_EVENT: &str = "launcher.show";
/// Tells the shell to show the launcher: `{row?, query?, by, relaySession?}`. It selects or types, and never runs anything.
pub const OPEN_EVENT: &str = "launcher.open";

const ALIAS_MAX: usize = 20;
const ALIASES_MAX: usize = 200;
const ROWS_MAX: usize = 500;
const PINS_MAX: usize = 9;
const OWN_MAX: usize = 100;
const ROW_MAX: usize = 200;
const PROMPT_MAX: usize = 4000;
/// How many steps a command that does several things has.
const STEPS: std::ops::RangeInclusive<usize> = 2..=8;
const ASKS_MAX: usize = 3;
/// How many choices a question of a command may have.
const ASK_OPTIONS: std::ops::RangeInclusive<usize> = 2..=20;
const JSON_MAX_BYTES: usize = 4096;
const URL_MAX: usize = 2048;
const QUERY_MAX: usize = 200;
const MAKER_MAX: usize = 80;
/// Most changes one `update` takes.
const CHANGES_MAX: usize = 50;

/// One read, change and write of the setting at a time, whoever asks: held by `update` and by the settings API.
static WRITING: Mutex<()> = Mutex::new(());
pub(crate) fn writing() -> MutexGuard<'static, ()> {
    WRITING.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct Settings {
    pub aliases: BTreeMap<String, String>,
    pub hidden: Vec<String>,
    /// Rows that start hidden and the person shows.
    pub shown: Vec<String>,
    pub pins: Vec<String>,
    /// Each as [`read_own`] keeps it.
    pub commands: Vec<Value>,
}

// ---------------------------------------------------------------- the rules shared with launcherSettings.ts

/// JavaScript's length of a text, which the shared limits count.
fn len(s: &str) -> usize {
    s.encode_utf16().count()
}
/// JavaScript's `\s`.
fn space(c: char) -> bool {
    c.is_whitespace() || c == '\u{feff}'
}
fn unspaced(s: &str) -> bool {
    !s.chars().any(|c| space(c) || c.is_control())
}
/// One line of 1 to `max` characters that a person can see.
fn line_ok(v: Option<&Value>, max: usize) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| launcher_line_ok(s, max))
}
/// The host writes a maker's name. One it could not show well is still a maker: the command is never read as the person's own.
fn name_ok(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| !s.chars().all(space) && len(s) <= MAKER_MAX && !s.chars().any(char::is_control))
}
/// 1 to `max` ASCII characters: the first passes `first`, the others `rest`.
fn id_ok(v: Option<&Value>, max: usize, first: fn(char) -> bool, rest: fn(char) -> bool) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| s.len() <= max && s.chars().next().is_some_and(first) && s.chars().skip(1).all(rest))
}
fn lower(c: char) -> bool {
    c.is_ascii_lowercase() || c.is_ascii_digit()
}

fn row_ok(s: &str) -> bool {
    len(s) <= ROW_MAX
        && s.split_once(':').is_some_and(|(kind, id)| matches!(kind, "launch" | "action" | "app" | "view" | "page" | "command" | "own") && !id.is_empty() && unspaced(id))
}
fn alias_ok(s: &str) -> bool {
    launcher_line_ok(s, ALIAS_MAX) && unspaced(s) && s.to_lowercase() == s
}
/// Absent, or an object of at most 4096 bytes.
fn small_json(v: Option<&Value>) -> bool {
    v.is_none_or(|v| v.is_object() && v.to_string().len() <= JSON_MAX_BYTES)
}
fn url_ok(v: Option<&Value>) -> bool {
    v.and_then(Value::as_str).is_some_and(|s| {
        let low = s.get(..8).unwrap_or(s).to_ascii_lowercase();
        len(s) <= URL_MAX && unspaced(s) && ["https://", "http://", "mailto:"].iter().any(|p| low.starts_with(p))
    })
}

/// Why this is not a command of a person's own, or `None`.
fn own_problem(v: &Value) -> Option<String> {
    let Some(c) = v.as_object() else { return Some("a command must be an object".into()) };
    let get = |k: &str| c.get(k);
    let bad = |s: &str| Some(s.to_string());
    if !id_ok(get("id"), 40, lower, |c| lower(c) || matches!(c, '.' | '_' | '-')) {
        return bad("id must be 1 to 40 characters of a-z, 0-9, . - _");
    }
    if !line_ok(get("title"), 60) {
        return bad("title must be one line of 1 to 60 visible characters");
    }
    if c.contains_key("subtitle") && !line_ok(get("subtitle"), 120) {
        return bad("subtitle must be one line of 1 to 120 visible characters");
    }
    let icon = |c: char| lower(c) || c == '-';
    if c.contains_key("icon") && !id_ok(get("icon"), 40, icon, icon) {
        return bad("icon must be a kit icon name such as plus or search (a-z, 0-9, -)");
    }
    if get("keywords").is_some_and(|k| !k.as_array().is_some_and(|k| k.len() <= 12 && k.iter().all(|w| line_ok(Some(w), 40)))) {
        return bad("keywords must be at most 12 words of at most 40 characters");
    }
    asks_problem(get("asks")).or_else(|| body_problem(v))
}

/// Not a name Mini fills in by itself (`{today}`, `{step1.id}`).
fn ask_key_ok(v: Option<&Value>) -> bool {
    id_ok(v, 20, |c| c.is_ascii_lowercase(), lower)
        && v.and_then(Value::as_str).is_some_and(|k| !matches!(k, "today" | "tomorrow" | "time") && !k.strip_prefix("step").is_some_and(|r| r.starts_with(|c: char| c.is_ascii_digit())))
}

/// Why these are not the questions of a command, or `None`.
fn asks_problem(v: Option<&Value>) -> Option<String> {
    let v = v?;
    let Some(asks) = v.as_array().filter(|a| (1..=ASKS_MAX).contains(&a.len())) else {
        return Some(format!("asks must be 1 to {ASKS_MAX} questions"));
    };
    let mut keys = HashSet::new();
    let options_ok = |a: &Value, o: &Value| {
        let mut seen = HashSet::new();
        a.get("kind").is_none() && o.as_array().is_some_and(|o| ASK_OPTIONS.contains(&o.len()) && o.iter().all(|x| line_ok(Some(x), 60) && seen.insert(x.as_str())))
    };
    asks.iter().enumerate().find_map(|(i, a)| {
        let why = if !a.is_object() {
            "must be an object".to_string()
        } else if !ask_key_ok(a.get("key")) || !keys.insert(a["key"].as_str()) {
            "needs a key of its own: 1 to 20 characters of a-z and 0-9 that starts with a letter, and not today, tomorrow, time or a step".into()
        } else if !line_ok(a.get("title"), 40) {
            "needs a title of 1 to 40 visible characters".into()
        } else if a.get("kind").is_some_and(|k| !matches!(k.as_str(), Some("day" | "time" | "number"))) {
            "kind must be day, time or number".into()
        } else if a.get("options").is_some_and(|o| !options_ok(a, o)) {
            format!("options must be {} to {} different lines, with no kind", ASK_OPTIONS.start(), ASK_OPTIONS.end())
        } else if a.get("optional").is_some_and(|o| !o.is_boolean()) {
            "optional must be true or false".into()
        } else {
            return None;
        };
        Some(format!("question {} {why}", i + 1))
    })
}

/// Why this is not one step: `do` and its own fields.
fn step_problem(v: &Value) -> Option<String> {
    let get = |k: &str| v.get(k);
    let bad = |s: &str| Some(s.to_string());
    match get("do").and_then(Value::as_str).unwrap_or_default() {
        "ask" if !get("prompt").and_then(Value::as_str).is_some_and(|p| !p.chars().all(space) && len(p) <= PROMPT_MAX) => Some(format!("do ask needs a prompt of at most {PROMPT_MAX} characters")),
        "run" if !id_ok(get("action"), 120, lower, |c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-')) => bad("do run needs an action"),
        "run" if !small_json(get("input")) => bad("input must be an object of at most 4096 bytes"),
        "open" if !id_ok(get("app"), 120, lower, |c| lower(c) || matches!(c, '.' | '-')) => bad("do open needs an app"),
        "open" if get("view").is_some() && !line_ok(get("view"), 80) => bad("view must be one of the app's views"),
        "open" if !small_json(get("params")) => bad("params must be an object of at most 4096 bytes"),
        "link" if !url_ok(get("url")) => bad("do link needs an address that starts with https://, http:// or mailto:"),
        "ask" | "run" | "open" | "link" => None,
        _ => bad("do must be ask, run, open or link"),
    }
}

/// Why `v` does nothing a command may do, or `None`. Looks only at `do` and its fields.
fn body_problem(v: &Value) -> Option<String> {
    match v["do"].as_str().unwrap_or_default() {
        "ask" | "run" | "open" | "link" => return step_problem(v),
        "steps" => {}
        _ => return Some("do must be ask, run, open, link or steps".into()),
    }
    let Some(steps) = v["steps"].as_array().filter(|s| STEPS.contains(&s.len())) else {
        return Some(format!("do steps needs {} to {} steps", STEPS.start(), STEPS.end()));
    };
    steps.iter().enumerate().find_map(|(i, x)| {
        let n = i + 1;
        if !x.is_object() {
            return Some(format!("step {n} must be an object"));
        }
        let early = || (x["do"] == "ask" && n < steps.len()).then(|| "only the last step may ask the agent".to_string());
        step_problem(x).or_else(early).map(|why| format!("step {n}: {why}"))
    })
}

/// Of `v` the fields named in `keys` that it has.
fn keep(v: &Value, keys: &[&str]) -> Map<String, Value> {
    keys.iter().filter_map(|k| Some((k.to_string(), v.get(k)?.clone()))).collect()
}

/// `do` and its own fields, of something `body_problem` found nothing wrong with.
fn body(v: &Value) -> Map<String, Value> {
    match v["do"].as_str().unwrap_or_default() {
        "ask" => keep(v, &["do", "prompt"]),
        "run" => keep(v, &["do", "action", "input"]),
        "open" => keep(v, &["do", "app", "view", "params"]),
        "link" => keep(v, &["do", "url"]),
        _ => {
            let mut out = keep(v, &["do"]);
            out.insert("steps".into(), v["steps"].as_array().into_iter().flatten().map(|x| Value::Object(body(x))).collect());
            out
        }
    }
}

/// The command with the fields it may have and no others, or `None`. A well-formed `madeBy` is kept.
fn read_own(v: &Value) -> Option<Value> {
    if own_problem(v).is_some() {
        return None;
    }
    let mut out = keep(v, &["id", "title", "subtitle", "icon", "keywords"]);
    if let Some(asks) = v["asks"].as_array() {
        out.insert("asks".into(), asks.iter().map(|a| Value::Object(keep(a, &["key", "title", "kind", "options", "optional"]))).collect());
    }
    out.extend(body(v));
    let by = &v["madeBy"];
    if matches!(by["kind"].as_str(), Some("agent" | "app")) && name_ok(by.get("name")) {
        out.insert("madeBy".into(), json!({ "kind": by["kind"], "name": by["name"] }));
    }
    Some(Value::Object(out))
}

/// The stored setting; what is malformed is left out.
pub fn read(v: &Value) -> Settings {
    let rows = |k: &str, max: usize| {
        let mut seen = HashSet::new();
        v[k].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|r| row_ok(r) && seen.insert(r.to_string())).take(max).map(String::from).collect()
    };
    let (mut aliases, mut taken) = (BTreeMap::new(), HashSet::new());
    for (row, alias) in v["aliases"].as_object().into_iter().flatten() {
        let Some(alias) = alias.as_str().filter(|a| alias_ok(a) && row_ok(row)) else { continue };
        if aliases.len() < ALIASES_MAX && taken.insert(alias) {
            aliases.insert(row.clone(), alias.to_string());
        }
    }
    let mut ids = HashSet::new();
    let commands = v["commands"].as_array().into_iter().flatten().filter_map(read_own).filter(|c| ids.insert(c["id"].to_string())).take(OWN_MAX).collect();
    Settings { aliases, hidden: rows("hidden", ROWS_MAX), shown: rows("shown", ROWS_MAX), pins: rows("pins", PINS_MAX), commands }
}

/// `s` after one change, or the sentence that says why not.
fn change(mut s: Settings, c: &Value) -> Result<Settings, String> {
    let what = c["do"].as_str().unwrap_or_default();
    let row = c["row"].as_str().unwrap_or_default().to_string();
    if matches!(what, "alias" | "hide" | "show" | "pin" | "unpin") && !row_ok(&row) {
        return Err(format!("row must be a launcher row id such as app:{}", app_ids::NOTES));
    }
    let drop = |l: &mut Vec<String>, row: &str| l.retain(|x| x != row);
    match what {
        "alias" => {
            s.aliases.remove(&row);
            if c["alias"].is_null() || c["alias"] == "" {
                return Ok(s);
            }
            let alias = c["alias"].as_str().unwrap_or_default().trim_matches(space).to_lowercase();
            if !alias_ok(&alias) {
                return Err(format!("an alias is one word of at most {ALIAS_MAX} characters"));
            }
            if s.aliases.values().any(|a| a == &alias) {
                return Err(format!("`{alias}` is already the alias of another row"));
            }
            if s.aliases.len() >= ALIASES_MAX {
                return Err(format!("at most {ALIASES_MAX} aliases"));
            }
            s.aliases.insert(row, alias);
        }
        "hide" if s.hidden.contains(&row) => {}
        "hide" if s.hidden.len() >= ROWS_MAX => return Err(format!("at most {ROWS_MAX} hidden rows")),
        "hide" => {
            drop(&mut s.shown, &row);
            drop(&mut s.pins, &row);
            s.hidden.push(row);
        }
        "show" => {
            drop(&mut s.hidden, &row);
            if !s.shown.contains(&row) && s.shown.len() < ROWS_MAX {
                s.shown.push(row);
            }
        }
        "pin" => {
            drop(&mut s.pins, &row);
            if s.pins.len() >= PINS_MAX {
                return Err(format!("at most {PINS_MAX} pins"));
            }
            drop(&mut s.hidden, &row);
            let end = s.pins.len();
            let at = c["at"].as_f64().filter(|n| n.fract() == 0.0).map_or(end, |n| (n.max(0.0) as usize).min(end));
            s.pins.insert(at, row);
        }
        "unpin" => drop(&mut s.pins, &row),
        "command" => {
            let own = &c["command"];
            if let Some(problem) = own_problem(own) {
                return Err(problem);
            }
            let own = read_own(own).unwrap_or_default();
            match s.commands.iter().position(|x| x["id"] == own["id"]) {
                Some(i) => s.commands[i] = own,
                None if s.commands.len() >= OWN_MAX => return Err(format!("at most {OWN_MAX} commands of your own")),
                None => s.commands.push(own),
            }
        }
        "remove" => {
            let id = c["id"].as_str().unwrap_or_default();
            let Some(i) = s.commands.iter().position(|x| x["id"] == id) else { return Err(format!("there is no command `{id}`")) };
            s.commands.remove(i);
            let row = format!("own:{id}");
            s.aliases.remove(&row);
            for l in [&mut s.hidden, &mut s.shown, &mut s.pins] {
                drop(l, &row);
            }
        }
        _ => return Err("do must be alias, hide, show, pin, unpin, command or remove".into()),
    }
    Ok(s)
}

// ---------------------------------------------------------------- the person's own write (PUT /api/v1/settings)

/// Check a write of the whole setting by the person: `null` (delete), or an object with nothing malformed in it. `stored` is
/// the setting as it is. A `madeBy` must be the one the stored command with that id has: the person cannot say that somebody
/// else made a command, and leaving it out is how their yes to its first press is kept.
pub fn validate(v: &Value, stored: Option<&Value>) -> MiniResult<()> {
    if v.is_null() {
        return Ok(());
    }
    let Some(given) = v.as_object() else { return Err(MiniError::invalid("The command bar setting must be an object.")) };
    let before = stored.map(read).unwrap_or_default();
    for (i, c) in v["commands"].as_array().into_iter().flatten().enumerate() {
        if let Some(problem) = own_problem(c) {
            return Err(MiniError::invalid(format!("Command {}: {problem}.", i + 1)));
        }
        if c.get("madeBy").is_some_and(|by| !before.commands.iter().any(|b| b["id"] == c["id"] && b.get("madeBy") == Some(by))) {
            return Err(MiniError::invalid(format!("Command {}: only Mini writes who made a command.", i + 1)));
        }
    }
    // What reading leaves out was malformed, unknown, repeated or too many.
    let kept = json!(read(v));
    let mut whole = json!(Settings::default());
    for (k, x) in given {
        whole[k] = x.clone();
    }
    match whole.as_object().into_iter().flatten().find(|(k, x)| kept.get(k) != Some(x)) {
        Some((k, _)) => Err(MiniError::invalid(format!("The command bar setting has something in {k} that it cannot keep."))),
        None => Ok(()),
    }
}

// ---------------------------------------------------------------- the capability `shell.launcher`

pub(crate) fn call(state: &S, app: &InstalledApp, call: &CapCall, relay_session: Option<&str>) -> MiniResult<CapOutput> {
    Ok(CapOutput::Json(match call.op.as_str() {
        "get" => json!({ "settings": stored(state)?, "commands": commands(state, call)? }),
        "update" => json!({ "settings": update(state, call, made_by(state, app, &call.actor)?)? }),
        "open" => open(state, call, relay_session)?,
        "show" => show(state, call, made_by(state, app, &call.actor)?, relay_session)?,
        op => return Err(MiniError::not_found(format!("{CAPABILITY} has no operation {op}."))),
    }))
}

fn stored(state: &S) -> MiniResult<Settings> {
    Ok(state.store.setting_get(SETTING)?.as_ref().map(read).unwrap_or_default())
}

/// The launcher commands of every app that is on here, each with the id of its row.
fn commands(state: &S, call: &CapCall) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    for app in apps::visible_apps(state, &call.context)?.iter().filter(|a| a.enabled) {
        for c in app.manifest.launcher.iter().flat_map(|l| &l.commands) {
            let mut row = json!({ "row": format!("launch:{}/{}", app.id, c.id), "appId": app.id, "app": app.manifest.name, "title": c.title, "mode": c.mode });
            if let Some(s) = &c.subtitle {
                row["subtitle"] = json!(s);
            }
            if !c.arguments.is_empty() {
                row["arguments"] = json!(c.arguments);
            }
            out.push(row);
        }
    }
    Ok(out)
}

/// Who a command made by this call is by, or `None` for the person. An action of an app that the person runs is the app's
/// code, so it counts as the person's own only when the app came with Mini.
fn made_by(state: &S, app: &InstalledApp, actor: &Actor) -> MiniResult<Option<Value>> {
    let name_of = |id: &str| -> MiniResult<String> { Ok(apps::find_app_arc(state, id)?.map_or_else(|| id.to_string(), |a| a.manifest.name.clone())) };
    let (kind, name) = match actor {
        Actor::User if apps::is_first_party(app) => return Ok(None),
        Actor::Agent { app_id, .. } => ("agent", name_of(app_id)?),
        Actor::External { name, .. } => ("agent", name.clone()),
        Actor::App { app_id } => ("app", name_of(app_id)?),
        Actor::User | Actor::System => ("app", app.manifest.name.clone()),
    };
    // A name that cannot be kept would leave the command with no maker, so it is always made to fit.
    let mut fits = String::new();
    for c in name.trim_matches(space).chars().filter(|c| !c.is_control() && !launcher_hidden(*c)) {
        if len(&fits) + c.len_utf16() > MAKER_MAX {
            break;
        }
        fits.push(c);
    }
    if !launcher_line_ok(&fits, MAKER_MAX) {
        fits = if kind == "agent" { "An agent" } else { "An app" }.into();
    }
    Ok(Some(json!({ "kind": kind, "name": fits })))
}

/// The row that stands for an app's own things among the results: `launch:<app>/*`.
fn is_things_row(row: &str) -> bool {
    row.starts_with("launch:") && row.ends_with("/*")
}

fn update(state: &S, call: &CapCall, made_by: Option<Value>) -> MiniResult<Settings> {
    let changes = call.args["changes"].as_array().filter(|c| (1..=CHANGES_MAX).contains(&c.len()));
    let changes = changes.ok_or_else(|| MiniError::invalid(format!("changes must be a list of 1 to {CHANGES_MAX} changes.")))?;
    let _one = writing();
    let before = stored(state)?;
    let mut s = before.clone();
    for (i, c) in changes.iter().enumerate() {
        let mut c = c.clone();
        // It would send an app what the person types (CONTRACT § 2 "Launcher search"), so it takes their own press.
        if c["do"] == "show" && c["row"].as_str().is_some_and(is_things_row) {
            return Err(MiniError::forbidden(format!("Change {}: only the person can have an app looked in as they type. They choose it in the command bar.", i + 1)));
        }
        if let Some(own) = c.get_mut("command").and_then(Value::as_object_mut) {
            own.remove("madeBy");
            if let Some(by) = &made_by {
                own.insert("madeBy".into(), by.clone());
            }
        }
        s = change(s, &c).map_err(|why| MiniError::invalid(format!("Change {}: {why}.", i + 1)))?;
    }
    if s != before {
        state.store.setting_set(SETTING, &json!(s))?;
        state.emit(Event::new("settings.changed", json!({ "keys": [SETTING] })));
    }
    Ok(s)
}

fn open(state: &S, call: &CapCall, relay_session: Option<&str>) -> MiniResult<Value> {
    let mut show = json!({ "by": call.actor });
    if let Some(row) = call.args.get("row").filter(|v| !v.is_null()) {
        if !row.as_str().is_some_and(row_ok) {
            return Err(MiniError::invalid(format!("row must be a launcher row id such as app:{}.", app_ids::NOTES)));
        }
        show["row"] = row.clone();
    }
    if let Some(query) = call.args.get("query").filter(|v| !v.is_null()) {
        if !line_ok(Some(query), QUERY_MAX) {
            return Err(MiniError::invalid(format!("query must be one line of 1 to {QUERY_MAX} visible characters.")));
        }
        show["query"] = query.clone();
    }
    emit(state, OPEN_EVENT, show, relay_session);
    Ok(json!({}))
}

/// Shows a list to pick from. Nothing is kept and nothing runs: what a row does is shown again and asked where the person
/// presses it. Who it is from is the host's word, whatever the caller sent.
fn show(state: &S, call: &CapCall, from: Option<Value>, relay_session: Option<&str>) -> MiniResult<Value> {
    let mut show = list::read(&call.args).map_err(|why| MiniError::invalid(format!("The list cannot be shown: {why}.")))?;
    show["from"] = json!(from);
    show["by"] = json!(call.actor);
    emit(state, SHOW_EVENT, show, relay_session);
    Ok(json!({}))
}

/// To the shell of this computer, or of the Relay session the call came through.
fn emit(state: &S, event: &str, mut show: Value, relay_session: Option<&str>) {
    if let Some(sid) = relay_session.filter(|s| !s.is_empty()) {
        show["relaySession"] = json!(sid);
    }
    state.emit(Event::new(event, show));
}

#[cfg(test)]
#[path = "launcher_tests.rs"]
mod tests;
