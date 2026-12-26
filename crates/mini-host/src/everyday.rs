//! The capability `shell.settings` (CONTRACT § 3.18): a short, closed list of the person's everyday settings (how Mini looks,
//! where it opens, Do Not Disturb), read and changed for them when they ask an agent to.
//!
//! Only what is in this file can be reached. Security, privacy, spending and what an agent may do are not here and must not
//! be added: those stay with the person's own press in Settings. So does Do Not Disturb with a silent end: an end is at most
//! [`DND_LONGEST_MS`] away, or it is said in so many words that there is none.

use crate::state::S;
use crate::{api, apps, proactive};
use mini_contract::{now_ms, Actor, CapCall, CapOutput, Context, ErrorCode, Event, InstalledApp, MiniError, MiniResult};
use serde_json::{json, Map, Value};

pub const CAPABILITY: &str = "shell.settings";
/// The furthest end Do Not Disturb takes here: a week.
const DND_LONGEST_MS: i64 = 7 * 86_400_000;

/// A setting that is one word out of a list: its name here, its core key, the words, and the word when nothing is stored.
/// The words are those of `ui/shell/src/state/appearanceSettings.ts` and the kit's motion; `sdk/js/test/everydaySettings.test.ts`
/// holds the two together.
const WORDS: &[(&str, &str, &[&str], &str)] = &[
    ("accent", "appearance.accent", &["system", "blue", "violet", "pink", "red", "orange", "green", "graphite"], "system"),
    ("density", "appearance.density", &["comfortable", "compact"], "comfortable"),
    ("motion", "general.motion", &["system", "full", "reduced", "off"], "system"),
    ("contrast", "appearance.contrast", &["system", "more"], "system"),
    ("transparency", "appearance.transparency", &["system", "reduced", "full"], "system"),
];
const THEMES: &[&str] = &["system", "light", "dark"];
const START: &str = "general.startPage";
const BROWSER: &str = mini_contract::app_ids::BROWSER;

/// The app whose code asks must have come with Mini, whoever runs it.
fn check_caller(app: &InstalledApp, actor: &Actor) -> MiniResult<()> {
    if !apps::is_first_party(app) {
        return Err(MiniError::forbidden("Only Mini's own apps can change these settings."));
    }
    if matches!(actor, Actor::System) {
        return Err(MiniError::forbidden("A person or their agent changes these settings."));
    }
    Ok(())
}

pub(crate) fn call(state: &S, app: &InstalledApp, call: &CapCall) -> MiniResult<CapOutput> {
    check_caller(app, &call.actor)?;
    Ok(CapOutput::Json(match call.op.as_str() {
        "get" => json!({ "settings": read(state)?, "startPages": start_pages(state, &call.context)?, "startPageLocked": start(state)?.1 }),
        "set" => set(state, call)?,
        op => return Err(MiniError::not_found(format!("{CAPABILITY} has no operation {op}."))),
    }))
}

/// A stored setting, flat (`appearance.accent`) or inside its parent (`appearance: {accent}`), as the shell reads it.
fn stored(state: &S, key: &str) -> MiniResult<Option<Value>> {
    if let Some(v) = state.store.setting_get(key)? {
        return Ok(Some(v));
    }
    let Some((parent, child)) = key.split_once('.') else { return Ok(None) };
    Ok(state.store.setting_get(parent)?.and_then(|p| p.get(child).cloned()))
}

fn one_of(v: Option<Value>, words: &[&'static str], default: &'static str) -> &'static str {
    v.as_ref().and_then(Value::as_str).and_then(|s| words.iter().find(|w| **w == s)).copied().unwrap_or(default)
}

/// The theme is the setting `appearance` (a word, or an object with `theme`), or `theme` in an older profile.
fn theme(state: &S) -> MiniResult<&'static str> {
    let kept = match state.store.setting_get("appearance")? {
        Some(Value::Object(o)) => o.get("theme").cloned(),
        v => v,
    };
    let kept = match kept {
        Some(v) => Some(v),
        None => state.store.setting_get("theme")?,
    };
    Ok(one_of(kept, THEMES, "system"))
}

/// Where Mini opens, and whether the organization decides it.
fn start(state: &S) -> MiniResult<(String, bool)> {
    let mine = state.store.setting_get(START)?;
    let (page, locked) = api::start_page(state, mine.as_ref().and_then(Value::as_str));
    // `home` is the host's word for "open nothing more", which is what Where I left off does.
    Ok((if page == "home" { "restore".into() } else { page }, locked))
}

/// `{on, until}`: `until` is null when it is off, or on with no end.
fn dnd(state: &S) -> MiniResult<Value> {
    let now = now_ms();
    let on = proactive::dnd_active(state, now);
    let whole = state.store.setting_get(proactive::SETTING_DND)?.and_then(|v| v.as_bool()) == Some(true);
    let until = state.store.setting_get(proactive::SETTING_DND_UNTIL)?.and_then(|v| v.as_i64()).filter(|t| on && !whole && *t > now);
    Ok(json!({ "on": on, "until": until }))
}

fn read(state: &S) -> MiniResult<Value> {
    let mut out = Map::new();
    out.insert("theme".into(), json!(theme(state)?));
    for (name, key, words, default) in WORDS {
        out.insert((*name).into(), json!(one_of(stored(state, key)?, words, default)));
    }
    out.insert("startPage".into(), json!(start(state)?.0));
    out.insert("reopen".into(), json!(crate::reopen_windows_and_tabs(state)?));
    out.insert("doNotDisturb".into(), dnd(state)?);
    Ok(Value::Object(out))
}

/// The pages Mini can open on, as Settings › General lists them: `{value, title}`.
fn start_pages(state: &S, ctx: &Context) -> MiniResult<Vec<Value>> {
    let mut out = vec![json!({ "value": "restore", "title": "Where I left off" }), json!({ "value": "library", "title": "Library" })];
    let list = apps::visible_apps(state, ctx)?;
    if list.iter().any(|a| a.enabled && a.id == BROWSER) {
        out.push(json!({ "value": "newtab", "title": "New tab" }));
    }
    for a in list.iter().filter(|a| a.enabled && a.manifest.entry.ui.is_some() && !a.manifest.views.is_empty()) {
        out.push(json!({ "value": format!("app:{}", a.id), "title": a.manifest.name }));
    }
    Ok(out)
}

/// Every setting that is named, or none: all are checked before the first is written. Answers how things were and how they are.
fn set(state: &S, call: &CapCall) -> MiniResult<Value> {
    let asked = call.args.as_object().filter(|o| !o.is_empty()).ok_or_else(|| MiniError::invalid("Name at least one setting to change."))?;
    let before = read(state)?;
    let mut writes: Vec<(String, Option<Value>)> = Vec::new();
    for (name, v) in asked {
        if let Some((_, key, words, _)) = WORDS.iter().find(|w| w.0 == name) {
            writes.push(((*key).into(), Some(json!(word(name, v, words)?))));
            continue;
        }
        match name.as_str() {
            "theme" => {
                let t = word(name, v, THEMES)?;
                writes.push(("appearance".into(), Some(match state.store.setting_get("appearance")? {
                    Some(Value::Object(mut o)) => {
                        o.insert("theme".into(), json!(t));
                        Value::Object(o)
                    }
                    _ => json!(t),
                })));
            }
            "startPage" => {
                let page = v.as_str().unwrap_or_default();
                if start(state)?.1 {
                    return Err(MiniError::new(ErrorCode::DeniedByRule, "Your organisation decides where Mini opens in its workspaces.").with_detail(json!({ "policy": "dashboard.startPage" })));
                }
                if !start_pages(state, &call.context)?.iter().any(|p| p["value"] == page) {
                    return Err(MiniError::invalid("startPage must be one of the values that get lists under startPages."));
                }
                writes.push((START.into(), Some(json!(page))));
            }
            "reopen" => {
                let on = v.as_bool().ok_or_else(|| MiniError::invalid("reopen must be true or false."))?;
                writes.push((crate::REOPEN_SETTING.into(), Some(json!(on))));
            }
            "doNotDisturb" => writes.extend(dnd_writes(v)?),
            other => return Err(MiniError::invalid(format!("{} is not a setting that can be changed here. The person changes it in Settings.", crate::skills::one_line(other, 40)))),
        }
    }
    let ops: Vec<(&str, Option<&Value>)> = writes.iter().map(|(k, v)| (k.as_str(), v.as_ref())).collect();
    state.store.settings_apply_many(&ops)?;
    let after = read(state)?;
    if after != before {
        state.emit(Event::new("settings.changed", json!({ "keys": writes.iter().map(|w| &w.0).collect::<Vec<_>>() })));
        state.remote.notify_changed();
    }
    Ok(json!({ "before": before, "settings": after }))
}

fn word(name: &str, v: &Value, words: &[&'static str]) -> MiniResult<&'static str> {
    v.as_str().and_then(|s| words.iter().find(|w| **w == s)).copied().ok_or_else(|| MiniError::invalid(format!("{name} must be one of: {}.", words.join(", "))))
}

/// `{on: false}`, `{on: true, until: ms}` or `{on: true, noEnd: true}`, as the two core settings the person's own switch writes.
fn dnd_writes(v: &Value) -> MiniResult<Vec<(String, Option<Value>)>> {
    let two = |on: bool, until: Option<i64>| vec![(proactive::SETTING_DND.to_string(), Some(json!(on))), (proactive::SETTING_DND_UNTIL.to_string(), until.map(|t| json!(t)))];
    let on = v.get("on").and_then(Value::as_bool).ok_or_else(|| MiniError::invalid("doNotDisturb.on must be true or false."))?;
    let until = v.get("until").filter(|u| !u.is_null());
    let no_end = v.get("noEnd").and_then(Value::as_bool) == Some(true);
    if !on {
        return if until.is_none() && !no_end { Ok(two(false, None)) } else { Err(MiniError::invalid("Do Not Disturb takes an end only when it is turned on.")) };
    }
    match (until, no_end) {
        (None, true) => Ok(two(true, None)),
        (Some(u), false) => {
            let now = now_ms();
            let t = u.as_i64().filter(|t| *t > now && *t <= now + DND_LONGEST_MS);
            Ok(two(false, Some(t.ok_or_else(|| MiniError::invalid("Do Not Disturb must end later than now, and within a week."))?)))
        }
        _ => Err(MiniError::invalid("Say when Do Not Disturb ends (until), or that it has no end (noEnd).")),
    }
}

#[cfg(test)]
#[path = "everyday_tests.rs"]
mod tests;
