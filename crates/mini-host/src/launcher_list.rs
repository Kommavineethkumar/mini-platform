//! A list an app or an agent shows in the launcher (`shell.launcher` op `show`, CONTRACT § 3.17 "A list to pick from"). The rules
//! and the words are those of `sdk/types/launcherList.ts`; the two run the same cases (`sdk/js/contract/launcherList.cases.json`).

use super::{body, body_problem, id_ok, keep, len, line_ok, lower, space};
use serde_json::{json, Value};

const ITEMS_MAX: usize = 50;
const TITLE_MAX: usize = 60;
const NOTE_MAX: usize = 300;
const ITEM_TITLE_MAX: usize = 120;
const SUBTITLE_MAX: usize = 200;
const SECTION_MAX: usize = 60;
const DETAIL_MAX: usize = 4000;
const COPY_MAX: usize = 20_000;
const MAX_KB: usize = 128;

/// `key` as one line of 1 to `max` characters a person can see, where it is there or must be.
fn line(v: &Value, key: &str, max: usize, needed: bool) -> Result<(), String> {
    match v.get(key) {
        None if !needed => Ok(()),
        x if line_ok(x, max) => Ok(()),
        _ => Err(format!("{key} must be one line of 1 to {max} visible characters")),
    }
}

/// What a row does: what a command of the person's own can do, or copy a text.
fn command(c: Option<&Value>) -> Result<Value, String> {
    let Some(c) = c.filter(|c| c.is_object()) else { return Err("a command must be an object".into()) };
    match c["do"].as_str().unwrap_or_default() {
        "copy" if c["text"].as_str().is_some_and(|t| (1..=COPY_MAX).contains(&len(t))) => Ok(Value::Object(keep(c, &["do", "text"]))),
        "copy" => Err(format!("do copy needs text of 1 to {COPY_MAX} characters")),
        "ask" | "run" | "open" | "link" | "steps" => body_problem(c).map_or_else(|| Ok(Value::Object(body(c))), Err),
        _ => Err("do must be ask, run, open, link, steps or copy".into()),
    }
}

fn item(v: &Value) -> Result<Value, String> {
    line(v, "title", ITEM_TITLE_MAX, true)?;
    line(v, "subtitle", SUBTITLE_MAX, false)?;
    let icon = |c: char| lower(c) || c == '-';
    if v.get("icon").is_some_and(|i| !id_ok(Some(i), 40, icon, icon)) {
        return Err("icon must be a kit icon name such as plus or search (a-z, 0-9, -)".into());
    }
    line(v, "section", SECTION_MAX, false)?;
    if v.get("detail").is_some_and(|d| !d.as_str().is_some_and(|d| !d.chars().all(space) && len(d) <= DETAIL_MAX)) {
        return Err(format!("detail must be text of 1 to {DETAIL_MAX} characters"));
    }
    let does = command(v.get("command"))?;
    let mut out = keep(v, &["title", "subtitle", "icon", "section", "detail"]);
    out.insert("command".into(), does);
    Ok(Value::Object(out))
}

/// The list with the fields it may have and no others, or why it cannot be shown.
pub(super) fn read(v: &Value) -> Result<Value, String> {
    if !v.is_object() {
        return Err("a list must be an object".into());
    }
    line(v, "title", TITLE_MAX, true)?;
    line(v, "note", NOTE_MAX, false)?;
    let given = v["items"].as_array().filter(|x| (1..=ITEMS_MAX).contains(&x.len()));
    let given = given.ok_or_else(|| format!("items must be a list of 1 to {ITEMS_MAX} items"))?;
    let mut items = Vec::with_capacity(given.len());
    for (i, x) in given.iter().enumerate() {
        let n = i + 1;
        if !x.is_object() {
            return Err(format!("item {n} must be an object"));
        }
        items.push(item(x).map_err(|why| format!("item {n}: {why}"))?);
    }
    let mut out = keep(v, &["title", "note"]);
    out.insert("items".into(), json!(items));
    let out = Value::Object(out);
    if out.to_string().len() > MAX_KB * 1024 {
        return Err(format!("a list may be at most {MAX_KB} KB"));
    }
    Ok(out)
}
