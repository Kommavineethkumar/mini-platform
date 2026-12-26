//! `shell.sidebar`: entries an app shows in Mini's sidebar (CONTRACT § 3.4).
//!
//! The sidebar is core UI. Apps only publish **entries** (tabs, tasks, sessions, chats, runs, items);
//! the shell draws them in the layout the person picked. Entries are kept per app × workspace in the
//! host kv (`core:sidebar`, one row per app × workspace), so a window shows them before the app's view
//! has loaded. Every change emits `sidebar.changed {appId, workspace}` to the shell.
//!
//! Inputs are validated and normalised: unknown fields are dropped, text is trimmed and cut to a
//! length, icons are a small `data:` image or a path inside the app's package, moving icons a `data:`
//! image of at most 48 KB, thumbnails one of at most 64 KB, and an app keeps at most 500 entries (and 4 MB) per workspace.

use crate::apps;
use crate::state::{HostState, S};
use mini_contract::{now_ms, Actor, BoxFuture, CapCall, CapOutput, Capability, Context, Event, InstalledApp, MiniError, MiniResult, SideEffect};
use serde_json::{json, Map, Value};
use std::sync::{Arc, OnceLock, Weak};

pub const CAPABILITY: &str = "shell.sidebar";
pub const OPS: &[&str] = &["set", "upsert", "remove", "list"];
const NAMESPACE: &str = "core:sidebar";
const SEP: char = '\u{1f}';

pub const MAX_ENTRIES: usize = 500;
pub const MAX_ICON_BYTES: usize = 8 * 1024;
/// `iconMotion`, the icon as it moves: with the still icon it stays within `MAX_DELTA_BYTES`, so a row that has one is sent as it is.
pub const MAX_ICON_MOTION_BYTES: usize = 48 * 1024;
pub const MAX_THUMBNAIL_BYTES: usize = 64 * 1024;
/// All of one app's entries in one workspace, serialised.
pub const MAX_TOTAL_BYTES: usize = 4 * 1024 * 1024;
const MAX_ID: usize = 200;
const MAX_TITLE: usize = 300;
const MAX_URL: usize = 4096;
const MAX_ACTIONS: usize = 32;
/// What an entry came to (`about`, § 3.4): its line and each of its points in characters, and how many points are kept.
const MAX_ABOUT_LINE: usize = 120;
const MAX_ABOUT_POINT: usize = 160;
const MAX_ABOUT_POINTS: usize = 12;
/// An action's `hint` (the key shown beside it), in characters, at most (`hint` in sdk/types/sidebar.ts).
const MAX_ACTION_HINT: usize = 24;
/// Points in an entry's `spark` line (a live mini-chart on a row, § 3.4).
pub const MAX_SPARK_POINTS: usize = 60;
pub const KINDS: &[&str] = &["tab", "task", "session", "chat", "run", "item"];

fn row_key(app: &str, workspace: &str) -> String {
    format!("{app}{SEP}{workspace}")
}

// ---------------------------------------------------------------- validation

fn bad(msg: impl Into<String>) -> MiniError {
    MiniError::invalid(msg.into())
}

fn clip(s: &str, max: usize) -> String {
    let t = s.trim();
    if t.chars().count() <= max {
        t.to_string()
    } else {
        let mut out: String = t.chars().take(max.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

fn id_str(v: Option<&Value>, what: &str) -> MiniResult<String> {
    let s = v.and_then(Value::as_str).map(str::trim).unwrap_or("");
    if s.is_empty() || s.len() > MAX_ID || s.chars().any(char::is_control) {
        return Err(bad(format!("{what} must be 1–{MAX_ID} characters")));
    }
    Ok(s.to_string())
}

fn opt_text(o: &Map<String, Value>, k: &str, max: usize) -> MiniResult<Option<String>> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(clip(s, max)).filter(|s| !s.is_empty())),
        Some(_) => Err(bad(format!("{k} must be a string"))),
    }
}

fn opt_time(o: &Map<String, Value>, k: &str) -> MiniResult<Option<i64>> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(v) => v.as_f64().filter(|n| n.is_finite() && *n >= 0.0 && *n < 1e15).map(|n| Some(n as i64)).ok_or_else(|| bad(format!("{k} must be a time in milliseconds"))),
    }
}

fn opt_bool(o: &Map<String, Value>, k: &str) -> MiniResult<Option<bool>> {
    match o.get(k) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::Bool(b)) => Ok(Some(*b)),
        Some(_) => Err(bad(format!("{k} must be true or false"))),
    }
}

/// A `data:` image URL of an allowed type, at most `max` bytes.
fn data_image(s: &str, max: usize, icon: bool) -> bool {
    if s.len() > max {
        return false;
    }
    let Some(rest) = s.strip_prefix("data:") else { return false };
    let mime = rest.split([';', ',']).next().unwrap_or("").to_ascii_lowercase();
    matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp" | "image/gif")
        || (icon && matches!(mime.as_str(), "image/svg+xml" | "image/x-icon" | "image/vnd.microsoft.icon"))
}

/// A relative path inside the package: no scheme, no leading `/`, no `..`, no backslashes.
fn package_path(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 200
        && !s.starts_with('/')
        && !s.contains("..")
        && !s.contains('\\')
        && !s.contains(':')
        && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '.' | '_' | '-'))
}

fn color(s: &str) -> bool {
    const NAMED: &[&str] = &["grey", "gray", "red", "orange", "yellow", "green", "teal", "blue", "indigo", "purple", "pink", "brown"];
    let hex = s.strip_prefix('#').is_some_and(|h| matches!(h.len(), 3 | 6 | 8) && h.chars().all(|c| c.is_ascii_hexdigit()));
    hex || NAMED.contains(&s.to_ascii_lowercase().as_str())
}

/// One entry, normalised to the contract's shape (camelCase, known fields only).
pub fn normalize(v: &Value) -> MiniResult<Value> {
    let o = v.as_object().ok_or_else(|| bad("every entry must be an object"))?;
    let id = id_str(o.get("id"), "id")?;
    let kind = o.get("kind").and_then(Value::as_str).unwrap_or("");
    if !KINDS.contains(&kind) {
        return Err(bad(format!("kind must be one of {}", KINDS.join(", "))));
    }
    let title = match o.get("title") {
        Some(Value::String(s)) if !s.trim().is_empty() => clip(s, MAX_TITLE),
        _ => return Err(bad(format!("entry {id}: title is required"))),
    };
    let mut out = Map::new();
    out.insert("id".into(), json!(id));
    out.insert("kind".into(), json!(kind));
    out.insert("title".into(), json!(title));
    if let Some(s) = opt_text(o, "subtitle", MAX_TITLE)? {
        out.insert("subtitle".into(), json!(s));
    }
    // `accent`: the site's colour for a pinned tile, exactly `#` and six hex digits (any case is folded to lower); anything else is dropped, not an error.
    if let Some(Value::String(a)) = o.get("accent") {
        let hex = a.strip_prefix('#').unwrap_or("");
        if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            out.insert("accent".into(), json!(a.to_ascii_lowercase()));
        }
    }
    for (key, max) in [("badge", 32), ("ownerInstance", 128)] {
        match o.get(key) {
            None | Some(Value::Null) => {}
            Some(Value::String(raw)) => {
                let text = raw.trim();
                if raw.chars().any(char::is_control) || text.chars().count() > max {
                    return Err(bad(format!("{key} must be at most {max} printable characters")));
                }
                if !text.is_empty() { out.insert(key.into(), json!(text)); }
            }
            Some(_) => return Err(bad(format!("{key} must be a string"))),
        }
    }
    if let Some(icon) = opt_text(o, "icon", MAX_ICON_BYTES + 1)? {
        if !(data_image(&icon, MAX_ICON_BYTES, true) || package_path(&icon)) {
            return Err(bad(format!("entry {id}: icon must be a data: image of at most 8 KB or a path inside the app's package")));
        }
        out.insert("icon".into(), json!(icon));
    }
    if let Some(motion) = opt_text(o, "iconMotion", MAX_ICON_MOTION_BYTES + 1)? {
        // The still formats an icon may have besides (JPEG, ICO) never move.
        let moves = ["image/gif", "image/png", "image/webp", "image/svg+xml"].iter().any(|t| motion.strip_prefix("data:").is_some_and(|m| m.starts_with(t)));
        if !(moves && data_image(&motion, MAX_ICON_MOTION_BYTES, true)) {
            return Err(bad(format!("entry {id}: iconMotion must be a GIF, PNG, WebP or SVG data: URL of at most 48 KB")));
        }
        out.insert("iconMotion".into(), json!(motion));
    }
    if let Some(url) = opt_text(o, "url", MAX_URL + 1)? {
        let lower = url.to_ascii_lowercase();
        let ok = url.len() <= MAX_URL
            && !url.chars().any(|c| c.is_whitespace() || c.is_control())
            && ["http://", "https://", "about:", "file://", "mini:"].iter().any(|p| lower.starts_with(p));
        if !ok {
            return Err(bad(format!("entry {id}: url must be an http(s), about: or file: URL")));
        }
        out.insert("url".into(), json!(url));
    }
    match o.get("group") {
        None | Some(Value::Null) => {}
        Some(Value::Object(g)) => {
            let gid = id_str(g.get("id"), "group.id")?;
            let gtitle = match g.get("title") {
                Some(Value::String(s)) if !s.trim().is_empty() => clip(s, 120),
                _ => return Err(bad(format!("entry {id}: group.title is required"))),
            };
            let mut gm = Map::new();
            gm.insert("id".into(), json!(gid));
            gm.insert("title".into(), json!(gtitle));
            if let Some(c) = opt_text(g, "color", 32)? {
                if !color(&c) {
                    return Err(bad(format!("entry {id}: group.color must be a colour name or #hex")));
                }
                gm.insert("color".into(), json!(c));
            }
            out.insert("group".into(), Value::Object(gm));
        }
        Some(_) => return Err(bad(format!("entry {id}: group must be an object"))),
    }
    if let Some(p) = o.get("parentId").filter(|v| !v.is_null()) {
        let p = id_str(Some(p), "parentId")?;
        if p != id {
            out.insert("parentId".into(), json!(p));
        }
    }
    // `from` (Kin, ROOMS-SPEC.md 3.8): where the entry came from, ids only; checked like `checkEntryKin` in sdk/types/sidebar.ts.
    match check_entry_kin(v) {
        Err(m) => return Err(bad(format!("entry {id}: {m}"))),
        Ok(Some(from)) => {
            out.insert("from".into(), Value::Array(from));
        }
        Ok(None) => {}
    }
    if let Some(b) = opt_bool(o, "pinned")? {
        out.insert("pinned".into(), json!(b));
    }
    // `archived` (additive): the app put the thing away. The shell leaves the row out of the sidebar, and its search still finds it.
    if opt_bool(o, "archived")? == Some(true) {
        out.insert("archived".into(), json!(true));
    }
    // `private` (additive, see mini_contract::sidebar_privacy): a mark the shell uses to show a neutral placeholder while Presenting or locked.
    if let Some(b) = opt_bool(o, "private")? {
        out.insert("private".into(), json!(b));
    }
    for k in ["openedAt", "lastActiveAt", "snoozedUntil"] {
        if let Some(t) = opt_time(o, k)? {
            out.insert(k.into(), json!(t));
        }
    }
    if let Some(r) = snooze_repeat(o.get("snoozeRepeat")).map_err(|m| bad(format!("entry {id}: {m}")))? {
        out.insert("snoozeRepeat".into(), r);
    }
    // `snoozeChange` (additive): the snoozed row comes back when its page changes; `latest`: at `snoozedUntil` at the latest.
    match o.get("snoozeChange") {
        None | Some(Value::Null) => {}
        Some(c) => {
            let latest = c.get("latest").and_then(Value::as_bool).ok_or_else(|| bad(format!("entry {id}: snoozeChange.latest must be true or false")))?;
            out.insert("snoozeChange".into(), json!({ "latest": latest }));
        }
    }
    // `time` (additive): when what the row stands for takes place. The shell says it in words, so it stays true while the app is closed.
    match o.get("time") {
        None | Some(Value::Null) => {}
        Some(Value::Object(t)) => match (opt_time(t, "start")?, opt_time(t, "end")?) {
            (Some(start), Some(end)) if end > start => {
                out.insert("time".into(), json!({ "start": start, "end": end }));
            }
            (Some(_), Some(_)) => return Err(bad(format!("entry {id}: time must end after it starts"))),
            _ => return Err(bad(format!("entry {id}: time needs a start and an end"))),
        },
        Some(_) => return Err(bad(format!("entry {id}: time must be an object with a start and an end"))),
    }
    // `about` (additive): what the thing came to, in the app's words. Not drawn on the row; the shell's search and home page say it.
    match o.get("about") {
        None | Some(Value::Null) => {}
        Some(Value::Object(a)) => {
            if let Some(a) = about(&id, a)? {
                out.insert("about".into(), a);
            }
        }
        Some(_) => return Err(bad(format!("entry {id}: about must be an object with a line and points"))),
    }
    match o.get("state") {
        None | Some(Value::Null) => {}
        Some(Value::Object(s)) => {
            let mut sm = Map::new();
            for k in ["active", "loading", "audible", "sharing", "agent", "unread", "asks"] {
                if let Some(b) = opt_bool(s, k)? {
                    sm.insert(k.into(), json!(b));
                }
            }
            match s.get("badge") {
                None | Some(Value::Null) => {}
                Some(Value::Number(n)) => {
                    let n = n.as_f64().filter(|n| n.is_finite() && *n >= 0.0).ok_or_else(|| bad("state.badge must be a count or short text"))?;
                    sm.insert("badge".into(), json!(n.min(99_999.0) as i64));
                }
                Some(Value::String(t)) if t.chars().count() <= 8 => {
                    sm.insert("badge".into(), json!(t.trim()));
                }
                Some(_) => return Err(bad("state.badge must be a count or text of at most 8 characters")),
            }
            out.insert("state".into(), Value::Object(sm));
        }
        Some(_) => return Err(bad(format!("entry {id}: state must be an object"))),
    }
    if let Some(t) = opt_text(o, "thumbnail", MAX_THUMBNAIL_BYTES + 1)? {
        if !data_image(&t, MAX_THUMBNAIL_BYTES, false) {
            return Err(bad(format!("entry {id}: thumbnail must be a PNG, JPEG, WebP or GIF data: URL of at most 64 KB")));
        }
        out.insert("thumbnail".into(), json!(t));
    }
    match o.get("spark") {
        None | Some(Value::Null) => {}
        Some(Value::Object(s)) => {
            out.insert("spark".into(), spark(&id, s)?);
        }
        Some(_) => return Err(bad(format!("entry {id}: spark must be an object"))),
    }
    match o.get("order") {
        None | Some(Value::Null) => {}
        Some(v) => {
            let n = v.as_f64().filter(|n| n.is_finite()).ok_or_else(|| bad("order must be a number"))?;
            out.insert("order".into(), json!(n));
        }
    }
    match o.get("actions") {
        None | Some(Value::Null) => {}
        Some(Value::Array(list)) => {
            if list.len() > MAX_ACTIONS {
                return Err(bad(format!("entry {id}: at most {MAX_ACTIONS} actions")));
            }
            let mut acts = Vec::new();
            for a in list {
                let a = a.as_object().ok_or_else(|| bad("each action must be an object"))?;
                let aid = id_str(a.get("id"), "action id")?;
                let label = match a.get("label") {
                    Some(Value::String(s)) if !s.trim().is_empty() => clip(s, 80),
                    _ => return Err(bad(format!("entry {id}: every action needs a label"))),
                };
                let mut am = Map::new();
                am.insert("id".into(), json!(aid));
                am.insert("label".into(), json!(label));
                if opt_bool(a, "destructive")? == Some(true) {
                    am.insert("destructive".into(), json!(true));
                }
                if let Some(Value::String(h)) = a.get("hint") {
                    let h = clip(h, MAX_ACTION_HINT);
                    if !h.is_empty() {
                        am.insert("hint".into(), json!(h));
                    }
                }
                acts.push(Value::Object(am));
            }
            out.insert("actions".into(), Value::Array(acts));
        }
        Some(_) => return Err(bad(format!("entry {id}: actions must be a list"))),
    }
    Ok(Value::Object(out))
}

/// `snoozeRepeat` (additive): the row comes back again and again at a time of the day, on some days of the week (0 is Sunday; none:
/// every day) or once a month. Read as `readRepeat` in sdk/types/snoozeRepeat.ts reads it. Unknown fields are dropped.
fn snooze_repeat(v: Option<&Value>) -> Result<Option<Value>, &'static str> {
    let r = match v {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Object(r)) => r,
        Some(_) => return Err("snoozeRepeat must be an object"),
    };
    let time = |s: &str| -> bool {
        let b = s.as_bytes();
        b.len() == 5
            && b[2] == b':'
            && [0, 1, 3, 4].iter().all(|i| b[*i].is_ascii_digit())
            && s[..2].parse::<u8>().is_ok_and(|h| h < 24)
            && s[3..].parse::<u8>().is_ok_and(|m| m < 60)
    };
    let at = r.get("at").and_then(Value::as_str).filter(|s| time(s)).ok_or("snoozeRepeat.at must be a time such as 09:00")?;
    let days = r.get("days").filter(|d| !d.is_null());
    let month_day = r.get("monthDay").filter(|d| !d.is_null());
    match (days, month_day) {
        (Some(_), Some(_)) => Err("snoozeRepeat takes days or monthDay, not both"),
        (None, None) => Ok(Some(json!({ "at": at }))),
        (None, Some(d)) => match d.as_u64() {
            Some(d @ 1..=31) => Ok(Some(json!({ "at": at, "monthDay": d }))),
            _ => Err("snoozeRepeat.monthDay must be 1 to 31"),
        },
        (Some(list), None) => {
            const WRONG: &str = "snoozeRepeat.days must be a list of days, 0 (Sunday) to 6";
            let list = list.as_array().filter(|l| !l.is_empty()).ok_or(WRONG)?;
            let mut days = list.iter().map(|d| d.as_u64().filter(|d| *d < 7).ok_or(WRONG)).collect::<Result<Vec<_>, _>>()?;
            days.sort_unstable();
            days.dedup();
            Ok(Some(if days.len() == 7 { json!({ "at": at }) } else { json!({ "at": at, "days": days }) }))
        }
    }
}

// ---------------------------------------------------------------- Kin (ROOMS-SPEC.md 3.8)

/// Relations an entry may have to the entry it came from. Newer ones a host does not know are dropped, never refused.
pub const KIN_RELS: &[&str] = &["opened", "found", "made", "cites", "forked"];
/// At most this many links on one entry; more are cut, newest (first) kept.
pub const MAX_KIN_LINKS: usize = 3;
const MAX_KIN_ID: usize = 200;
/// A `cites` link's `page`, in bytes, at most (`MAX_KIN_PAGE` in sdk/types/sidebar.ts).
pub const MAX_KIN_PAGE: usize = 2048;

/// The id rule of a kin link: 1 to 200 bytes once trimmed, no control characters (`kinId` in sdk/types/sidebar.ts).
fn kin_id(v: &Value) -> Option<String> {
    let s = v.as_str()?.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let control = s.chars().any(|c| (c as u32) <= 0x1f || (0x7f..=0x9f).contains(&(c as u32)));
    (!s.is_empty() && s.len() <= MAX_KIN_ID && !control).then(|| s.to_string())
}

/// `prefix` cut from the start of `s`, ignoring ASCII case, or None when `s` does not start with it.
fn strip_prefix_ci<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    s.get(..prefix.len()).filter(|h| h.eq_ignore_ascii_case(prefix)).map(|_| &s[prefix.len()..])
}

/// The page a `cites` link may carry (`kinCitedPage` in sdk/types/sidebar.ts): the web page the citing entry was saved from, as
/// origin and path. A text with no white space or control characters; any query or fragment is cut off (from the first `?`
/// or `#`); then it must start `http://` or `https://` (any case), name a host with no user info (no `@` before the path),
/// and be at most 2048 bytes. Anything else is no page: the link is kept without it, never refused.
fn kin_cited_page(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    if s.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    let s = &s[..s.find(['?', '#']).unwrap_or(s.len())];
    let rest = strip_prefix_ci(s, "https://").or_else(|| strip_prefix_ci(s, "http://"))?;
    let host = &rest[..rest.find('/').unwrap_or(rest.len())];
    (!host.is_empty() && !host.contains('@') && s.len() <= MAX_KIN_PAGE).then(|| s.to_string())
}

/// The `from` of one published entry, as the host keeps it (`checkEntryKin` in sdk/types/sidebar.ts, cases in
/// sdk/js/contract/sidebar-kin.cases.json). Absent or null: none. A wrong shape is refused; an unknown `rel`, a link to the
/// entry itself and a repeated link are dropped; more than 3 are cut to the first 3. A `cites` link keeps a valid `page`
/// (`kin_cited_page`; the first of repeated links wins), any other relation none. An entry marked `private: true` keeps no `from`
/// at all. A list that ends up empty is left out (`Ok(None)`).
pub fn check_entry_kin(entry: &Value) -> Result<Option<Vec<Value>>, String> {
    let o = entry.as_object().ok_or("entry must be an object")?;
    let list = match o.get("from") {
        None | Some(Value::Null) => return Ok(None),
        Some(Value::Array(list)) => list,
        Some(_) => return Err("from must be a list of links".into()),
    };
    let me = o.get("id").and_then(Value::as_str).map(str::trim).unwrap_or("");
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<(String, Option<String>, String)> = Vec::new();
    for k in list {
        let k = k.as_object().ok_or("each from link must be an object")?;
        let rel = k.get("rel").and_then(Value::as_str).ok_or("from.rel must be a text")?;
        let id = k.get("id").and_then(kin_id).ok_or(format!("from.id must be 1–{MAX_KIN_ID} characters"))?;
        let app_id = match k.get("appId") {
            None | Some(Value::Null) => None,
            Some(a) => Some(kin_id(a).ok_or(format!("from.appId must be 1–{MAX_KIN_ID} characters"))?),
        };
        if !KIN_RELS.contains(&rel) || (id == me && app_id.is_none()) {
            continue;
        }
        let key = (rel.to_string(), app_id.clone(), id.clone());
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        let mut link = Map::new();
        link.insert("rel".into(), json!(rel));
        link.insert("id".into(), json!(id));
        if let Some(a) = app_id {
            link.insert("appId".into(), json!(a));
        }
        if let Some(page) = k.get("page").filter(|_| rel == "cites").and_then(kin_cited_page) {
            link.insert("page".into(), json!(page));
        }
        out.push(Value::Object(link));
    }
    if o.get("private") == Some(&Value::Bool(true)) {
        return Ok(None);
    }
    out.truncate(MAX_KIN_LINKS);
    Ok((!out.is_empty()).then_some(out))
}

/// `{line?: text, points?: text[]}`, each on one line and cut to a length. Empty ones go, points past the twelfth too, and None is an
/// `about` with nothing left.
fn about(id: &str, a: &Map<String, Value>) -> MiniResult<Option<Value>> {
    let one = |s: &str, max: usize| clip(&s.split(|c: char| c.is_whitespace() || c.is_control()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" "), max);
    let mut out = Map::new();
    match a.get("line") {
        None | Some(Value::Null) => {}
        Some(Value::String(s)) => {
            let line = one(s, MAX_ABOUT_LINE);
            if !line.is_empty() {
                out.insert("line".into(), json!(line));
            }
        }
        Some(_) => return Err(bad(format!("entry {id}: about.line must be a string"))),
    }
    match a.get("points") {
        None | Some(Value::Null) => {}
        Some(Value::Array(list)) => {
            let mut points = Vec::new();
            for p in list {
                let p = p.as_str().ok_or_else(|| bad(format!("entry {id}: about.points must be a list of texts")))?;
                let p = one(p, MAX_ABOUT_POINT);
                if !p.is_empty() && points.len() < MAX_ABOUT_POINTS {
                    points.push(p);
                }
            }
            if !points.is_empty() {
                out.insert("points".into(), json!(points));
            }
        }
        Some(_) => return Err(bad(format!("entry {id}: about.points must be a list of texts"))),
    }
    Ok((!out.is_empty()).then_some(Value::Object(out)))
}

/// `{values: number[2..60] (finite, ≥ 0), max?: number > 0, tint?: accent|ok|warn|danger, label?: text}`: a tiny line chart the
/// shell draws on the row, for live status (System Monitor). Numbers are rounded to two decimals so a long run stays small.
fn spark(id: &str, s: &Map<String, Value>) -> MiniResult<Value> {
    let list = s.get("values").and_then(Value::as_array).ok_or_else(|| bad(format!("entry {id}: spark.values must be a list of numbers")))?;
    if list.len() < 2 || list.len() > MAX_SPARK_POINTS {
        return Err(bad(format!("entry {id}: spark.values needs 2 to {MAX_SPARK_POINTS} numbers")));
    }
    let mut values = Vec::with_capacity(list.len());
    for v in list {
        let n = v.as_f64().filter(|n| n.is_finite() && *n >= 0.0 && *n < 1e15).ok_or_else(|| bad(format!("entry {id}: spark.values must be finite numbers that are not negative")))?;
        values.push((n * 100.0).round() / 100.0);
    }
    let mut out = Map::new();
    out.insert("values".into(), json!(values));
    match s.get("max") {
        None | Some(Value::Null) => {}
        Some(v) => {
            let n = v.as_f64().filter(|n| n.is_finite() && *n > 0.0 && *n < 1e15).ok_or_else(|| bad(format!("entry {id}: spark.max must be a number above zero")))?;
            out.insert("max".into(), json!(n));
        }
    }
    if let Some(t) = opt_text(s, "tint", 16)? {
        if !["accent", "ok", "warn", "danger"].contains(&t.as_str()) {
            return Err(bad(format!("entry {id}: spark.tint must be accent, ok, warn or danger")));
        }
        out.insert("tint".into(), json!(t));
    }
    if let Some(l) = opt_text(s, "label", 60)? {
        out.insert("label".into(), json!(l));
    }
    Ok(Value::Object(out))
}

fn entries_arg(args: &Value) -> MiniResult<Vec<Value>> {
    let list = args.get("entries").and_then(Value::as_array).ok_or_else(|| bad("entries must be a list"))?;
    if list.len() > MAX_ENTRIES {
        return Err(bad(format!("An app can show at most {MAX_ENTRIES} entries per workspace.")));
    }
    let mut out: Vec<Value> = Vec::with_capacity(list.len());
    let mut pos: std::collections::HashMap<String, usize> = std::collections::HashMap::with_capacity(list.len());
    for e in list {
        let n = normalize(e)?;
        let id = n["id"].as_str().unwrap_or("").to_string();
        // The last entry with an id wins within one call, preserving final order.
        if let Some(prev) = pos.get(&id).copied() {
            out[prev] = Value::Null;
        }
        pos.insert(id, out.len());
        out.push(n);
    }
    if pos.len() != out.len() {
        out.retain(|v| !v.is_null());
    }
    Ok(out)
}

/// Max delta payload size sent inline on `sidebar.changed` so small updates skip `GET /api/v1/sidebar` completely.
const MAX_DELTA_BYTES: usize = 64 * 1024;

/// A patch that gives a row its place in the list and nothing else: `{id, order}`. An app with hundreds of rows sends one for every
/// row under a row that came or went, so it is applied without reading the row again, and told to the shell without the row.
fn place_only(patch: &Value) -> Option<(&str, f64)> {
    let o = patch.as_object().filter(|o| o.len() == 2)?;
    Some((o.get("id")?.as_str()?, o.get("order")?.as_f64().filter(|n| n.is_finite())?))
}

/// What a row's `order` takes in its stored JSON.
fn order_bytes(order: Option<&Value>) -> usize {
    order.map_or(0, |v| v.to_string().len() + r#","order":"#.len())
}

fn enrich_for_shell(app: &InstalledApp, entry: &Value) -> Value {
    let mut e = entry.clone();
    e["appId"] = json!(app.id);
    if let Some(icon) = e["icon"].as_str().filter(|i| !i.starts_with("data:")) {
        e["iconUrl"] = json!(format!("/apps/{}/{}/{}", app.id, crate::assets::app_asset_selector(app), icon));
    }
    e
}

/// Per-(app_id, workspace) cached sidebar state in memory so single-entry upserts run in O(delta) microseconds
/// instead of re-reading, re-parsing, and re-serializing all 500 entries through SQLite on every update.
pub struct SidebarBucket {
    pub entries: Vec<Value>,
    pub index: std::collections::HashMap<String, usize>,
    pub entry_bytes: Vec<usize>,
    pub total_bytes: usize,
    pub updated_at: i64,
    pub dirty: bool,
    pub flush_scheduled: bool,
}

impl SidebarBucket {
    fn from_entries(entries: Vec<Value>, updated_at: i64) -> Self {
        let mut index = std::collections::HashMap::with_capacity(entries.len());
        let mut entry_bytes = Vec::with_capacity(entries.len());
        let mut total_bytes = 0usize;
        for (i, e) in entries.iter().enumerate() {
            if let Some(id) = e["id"].as_str() {
                index.insert(id.to_string(), i);
            }
            let sz = serde_json::to_vec(e).map(|b| b.len()).unwrap_or(0);
            entry_bytes.push(sz);
            total_bytes += sz;
        }
        Self { entries, index, entry_bytes, total_bytes, updated_at, dirty: false, flush_scheduled: false }
    }

    /// Take out the rows named in `ids`; answers those it held.
    fn drop_rows(&mut self, ids: &std::collections::HashSet<&str>) -> Vec<String> {
        let mut removed: Vec<String> = Vec::new();
        let mut kept = Vec::with_capacity(self.entries.len());
        let mut kept_bytes = Vec::with_capacity(self.entry_bytes.len());
        for (e, sz) in self.entries.drain(..).zip(self.entry_bytes.drain(..)) {
            if let Some(i) = e["id"].as_str().filter(|i| ids.contains(i)) {
                removed.push(i.to_string());
                self.total_bytes = self.total_bytes.saturating_sub(sz);
            } else {
                kept.push(e);
                kept_bytes.push(sz);
            }
        }
        self.entries = kept;
        self.entry_bytes = kept_bytes;
        if !removed.is_empty() {
            self.index = self.entries.iter().enumerate().filter_map(|(i, e)| Some((e["id"].as_str()?.to_string(), i))).collect();
        }
        removed
    }

    fn approx_row_bytes(&self) -> usize {
        // `{"entries":[...],"updatedAt":1700000000000}` overhead + commas
        self.total_bytes + self.entries.len() + 48
    }

    fn exact_row_bytes(&self) -> usize {
        let row = json!({ "entries": &self.entries, "updatedAt": self.updated_at });
        serde_json::to_vec(&row).map(|b| b.len()).unwrap_or(usize::MAX)
    }
}

/// A change is on the disk this long after it at the latest, with all that came meanwhile (and at once when Mini quits). The whole list
/// is written each time, about 2 MB for 500 tabs with their icons and previews, and a page that keeps changing its title changes it all
/// day. What a crash in between loses, the app publishes again when it opens.
const FLUSH_AFTER: std::time::Duration = std::time::Duration::from_secs(3);

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct StoredRow<'a> {
    entries: &'a [Value],
    updated_at: i64,
}

/// Persist one `(app, workspace)` sidebar bucket to SQLite if still dirty.
fn flush_one(state: &HostState, app: &str, workspace: &str) {
    let row = {
        let mut cache = state.caches.sidebar.lock().unwrap();
        let key = (app.to_string(), workspace.to_string());
        let Some(bucket) = cache.get_mut(&key) else { return };
        bucket.flush_scheduled = false;
        if !bucket.dirty {
            return;
        }
        bucket.dirty = false;
        // Written out as it stands: a copy of hundreds of rows only to read it once takes longer than the writing.
        if bucket.entries.is_empty() { None } else { serde_json::to_string(&StoredRow { entries: &bucket.entries, updated_at: bucket.updated_at }).ok() }
    };
    let key = row_key(app, workspace);
    let _ = match row {
        None => state.store.kv_delete(NAMESPACE, &key).map(|_| ()),
        Some(row) => state.store.kv_set_raw_json(NAMESPACE, &key, &row),
    };
}

/// Flush all dirty sidebar buckets synchronously (called on clean HostState drop).
pub(crate) fn flush_all_dirty(state: &HostState) {
    let dirty_keys: Vec<(String, String)> = {
        let cache = state.caches.sidebar.lock().unwrap();
        cache.iter().filter(|(_, b)| b.dirty).map(|(k, _)| k.clone()).collect()
    };
    for (app, ws) in dirty_keys {
        flush_one(state, &app, &ws);
    }
}

fn schedule_flush(state: &HostState, app: &str, workspace: &str) {
    let should_spawn = {
        let mut cache = state.caches.sidebar.lock().unwrap();
        let Some(bucket) = cache.get_mut(&(app.to_string(), workspace.to_string())) else { return };
        if bucket.flush_scheduled {
            false
        } else {
            bucket.flush_scheduled = true;
            true
        }
    };
    if !should_spawn {
        return;
    }
    let Some(weak) = state.me.upgrade().map(|s| Arc::downgrade(&s)) else { return };
    if let Ok(rt) = tokio::runtime::Handle::try_current() {
        let app = app.to_string();
        let ws = workspace.to_string();
        rt.spawn(async move {
            tokio::time::sleep(FLUSH_AFTER).await;
            let Some(st) = weak.upgrade() else { return };
            let _ = tokio::task::spawn_blocking(move || flush_one(&st, &app, &ws)).await;
        });
    } else {
        // No Tokio runtime (sync unit test): clear scheduled flag; `flush_all_dirty` persists on Drop.
        let mut cache = state.caches.sidebar.lock().unwrap();
        if let Some(bucket) = cache.get_mut(&(app.to_string(), workspace.to_string())) {
            bucket.flush_scheduled = false;
        }
    }
}

fn emit_changed(state: &HostState, app: &str, workspace: &str, delta: Option<Value>) {
    let mut payload = json!({ "appId": app, "workspace": workspace });
    if let Some(Value::Object(d)) = delta {
        if serde_json::to_vec(&d).map(|b| b.len()).unwrap_or(usize::MAX) <= MAX_DELTA_BYTES {
            if let Some(obj) = payload.as_object_mut() {
                obj.extend(d);
            }
        }
    }
    state.emit(Event::new("sidebar.changed", payload));
}

fn ensure_loaded<'a>(
    cache: &'a mut std::collections::HashMap<(String, String), SidebarBucket>,
    state: &HostState,
    app: &str,
    workspace: &str,
) -> MiniResult<&'a mut SidebarBucket> {
    let key = (app.to_string(), workspace.to_string());
    if !cache.contains_key(&key) {
        let row = state.store.kv_get(NAMESPACE, &row_key(app, workspace))?;
        let entries = row.as_ref().and_then(|r| r["entries"].as_array().cloned()).unwrap_or_default();
        let at = row.as_ref().and_then(|r| r["updatedAt"].as_i64()).unwrap_or(0);
        cache.insert(key.clone(), SidebarBucket::from_entries(entries, at));
    }
    Ok(cache.get_mut(&key).expect("just inserted"))
}

// ---------------------------------------------------------------- storage

pub fn load(state: &HostState, app: &str, workspace: &str) -> MiniResult<(Vec<Value>, i64)> {
    let mut cache = state.caches.sidebar.lock().unwrap();
    let bucket = ensure_loaded(&mut cache, state, app, workspace)?;
    Ok((bucket.entries.clone(), bucket.updated_at))
}

/// Drop every entry an app published (all workspaces). Used when its data is purged.
pub fn purge_app(state: &HostState, app: &str) -> MiniResult<usize> {
    {
        let mut cache = state.caches.sidebar.lock().unwrap();
        cache.retain(|(a, _), _| a != app);
    }
    let mut n = 0;
    for k in state.store.kv_list(NAMESPACE, &format!("{app}{SEP}"))? {
        if state.store.kv_delete(NAMESPACE, &k)? {
            n += 1;
        }
    }
    if n > 0 {
        state.emit(Event::new("sidebar.changed", json!({ "appId": app })));
    }
    Ok(n)
}

// ---------------------------------------------------------------- ops

/// Run one op for `app_id` in `ctx`. The caller must already be the app itself.
pub fn handle(state: &HostState, app_id: &str, ctx: &Context, op: &str, args: &Value) -> MiniResult<Value> {
    let app = apps::visible_app(state, ctx, app_id)?.ok_or_else(|| MiniError::forbidden("This app is not installed here."))?;
    if !app.enabled {
        return Err(MiniError::forbidden(format!("{} is turned off.", app.manifest.name)));
    }
    let ws = ctx.workspace.as_str();
    match op {
        "list" => {
            let (entries, _) = load(state, app_id, ws)?;
            Ok(json!({ "entries": entries }))
        }
        "set" => {
            let entries = entries_arg(args)?;
            if entries.len() > MAX_ENTRIES {
                return Err(bad(format!("An app can show at most {MAX_ENTRIES} entries per workspace.")));
            }
            let mut bucket = SidebarBucket::from_entries(entries, now_ms());
            if bucket.approx_row_bytes() > MAX_TOTAL_BYTES - 1024 && bucket.exact_row_bytes() > MAX_TOTAL_BYTES {
                return Err(bad("These entries are larger than 4 MB together; use smaller icons and thumbnails."));
            }
            let count = bucket.entries.len();
            let delta = (count <= 64).then(|| {
                let enriched: Vec<Value> = bucket.entries.iter().map(|e| enrich_for_shell(&app, e)).collect();
                json!({ "op": "set", "entries": enriched })
            });
            bucket.dirty = true;
            {
                let mut cache = state.caches.sidebar.lock().unwrap();
                let key = (app_id.to_string(), ws.to_string());
                if let Some(prev) = cache.get(&key) {
                    bucket.flush_scheduled = prev.flush_scheduled;
                }
                cache.insert(key, bucket);
            }
            schedule_flush(state, app_id, ws);
            emit_changed(state, app_id, ws, delta);
            Ok(json!({ "count": count }))
        }
        "upsert" => {
            let incoming = args.get("entries").and_then(Value::as_array).ok_or_else(|| bad("entries must be a list"))?;
            if incoming.len() > MAX_ENTRIES { return Err(bad("Too many sidebar entries.")); }
            // Rows that only move are set apart, unless the call names a row twice: then the last patch decides, in turn.
            let names: std::collections::HashSet<&str> = incoming.iter().filter_map(|p| p.get("id").and_then(Value::as_str)).collect();
            let once = names.len() == incoming.len();
            // Rows that go in the same step, so that no window draws the list between the two. A row that is also given stays.
            let dropping = match args.get("remove") {
                None | Some(Value::Null) => None,
                Some(Value::Array(ids)) => Some(ids.iter().filter_map(Value::as_str).filter(|i| !names.contains(i)).collect::<std::collections::HashSet<&str>>()),
                Some(_) => return Err(bad("remove must be a list of ids")),
            };
            let (count, changed_entries, places, removed) = {
                let mut cache = state.caches.sidebar.lock().unwrap();
                let bucket = ensure_loaded(&mut cache, state, app_id, ws)?;
                // Normalize & validate all patches before mutating the cached bucket so failures remain atomic.
                let mut staged: Vec<(String, Option<usize>, Value, usize)> = Vec::with_capacity(incoming.len());
                let mut staged_idx: std::collections::HashMap<String, usize> = std::collections::HashMap::with_capacity(incoming.len());
                let mut delta_count = 0usize;
                let mut delta_bytes: isize = 0;
                let mut moves: Vec<(usize, Value, usize)> = Vec::new();
                let mut places = Map::new();
                for patch in incoming {
                    if let Some((id, order)) = place_only(patch).filter(|_| once) {
                        if let Some(&bi) = bucket.index.get(id) {
                            let order = json!(order);
                            let old = order_bytes(bucket.entries[bi].get("order"));
                            let new_sz = bucket.entry_bytes[bi] + order_bytes(Some(&order)) - old;
                            delta_bytes += new_sz as isize - bucket.entry_bytes[bi] as isize;
                            places.insert(id.to_string(), order.clone());
                            moves.push((bi, order, new_sz));
                            continue;
                        }
                    }
                    let id = id_str(patch.get("id"), "id")?;
                    let prev_in_stage = staged_idx.get(&id).copied();
                    let prev_in_bucket = bucket.index.get(&id).copied();
                    let previous = match (prev_in_stage, prev_in_bucket) {
                        (Some(si), _) => Some(&staged[si].2),
                        (None, Some(bi)) => Some(&bucket.entries[bi]),
                        (None, None) => None,
                    };
                    // Complete entries retain replacement semantics; metadata-only patches merge with the stored entry.
                    let mut merged = if patch.get("kind").is_none() || patch.get("title").is_none() {
                        previous.cloned().unwrap_or_else(|| json!({}))
                    } else { json!({}) };
                    if let Some(previous) = previous {
                        for key in ["badge", "ownerInstance"] {
                            if let Some(value) = previous.get(key) { merged[key] = value.clone(); }
                        }
                    }
                    let fields = patch.as_object().ok_or_else(|| bad("every entry must be an object"))?;
                    if let Some(obj) = merged.as_object_mut() {
                        obj.extend(fields.clone());
                    }
                    let e = normalize(&merged)?;
                    let new_sz = serde_json::to_vec(&e).map(|b| b.len()).unwrap_or(0);
                    if let Some(si) = prev_in_stage {
                        delta_bytes += new_sz as isize - staged[si].3 as isize;
                        staged[si].2 = e;
                        staged[si].3 = new_sz;
                    } else {
                        if let Some(bi) = prev_in_bucket {
                            delta_bytes += new_sz as isize - bucket.entry_bytes[bi] as isize;
                        } else {
                            delta_count += 1;
                            delta_bytes += new_sz as isize;
                        }
                        let si = staged.len();
                        staged.push((id.clone(), prev_in_bucket, e, new_sz));
                        staged_idx.insert(id, si);
                    }
                }
                let going: Vec<usize> = dropping.iter().flatten().filter_map(|i| bucket.index.get(*i).copied()).collect();
                delta_bytes -= going.iter().map(|&bi| bucket.entry_bytes[bi] as isize).sum::<isize>();
                let next_len = bucket.entries.len() + delta_count - going.len();
                if next_len > MAX_ENTRIES {
                    return Err(bad(format!("An app can show at most {MAX_ENTRIES} entries per workspace.")));
                }
                let next_total_bytes = (bucket.total_bytes as isize + delta_bytes).max(0) as usize;
                let approx_next = next_total_bytes + next_len + 48;
                if approx_next > MAX_TOTAL_BYTES - 1024 {
                    // Exact size check only near the 4 MB ceiling.
                    let mut check = bucket.entries.clone();
                    for (_, prev_bi, e, _) in &staged {
                        match *prev_bi {
                            Some(bi) => check[bi] = e.clone(),
                            None => check.push(e.clone()),
                        }
                    }
                    for (bi, order, _) in &moves {
                        check[*bi]["order"] = order.clone();
                    }
                    for &bi in &going {
                        check[bi] = Value::Null;
                    }
                    check.retain(|e| !e.is_null());
                    let row = json!({ "entries": check, "updatedAt": now_ms() });
                    if serde_json::to_vec(&row).map(|b| b.len()).unwrap_or(usize::MAX) > MAX_TOTAL_BYTES {
                        return Err(bad("These entries are larger than 4 MB together; use smaller icons and thumbnails."));
                    }
                }
                for (bi, order, new_sz) in moves {
                    bucket.entries[bi]["order"] = order;
                    bucket.entry_bytes[bi] = new_sz;
                }
                let mut changed_entries = Vec::with_capacity(staged.len());
                for (id, prev_bi, e, new_sz) in staged {
                    changed_entries.push(enrich_for_shell(&app, &e));
                    match prev_bi {
                        Some(bi) => {
                            bucket.entries[bi] = e;
                            bucket.entry_bytes[bi] = new_sz;
                        }
                        None => {
                            let bi = bucket.entries.len();
                            bucket.entries.push(e);
                            bucket.entry_bytes.push(new_sz);
                            bucket.index.insert(id, bi);
                        }
                    }
                }
                bucket.total_bytes = next_total_bytes + going.iter().map(|&bi| bucket.entry_bytes[bi]).sum::<usize>();
                let removed = dropping.as_ref().filter(|_| !going.is_empty()).map(|ids| bucket.drop_rows(ids)).unwrap_or_default();
                bucket.updated_at = now_ms();
                bucket.dirty = true;
                (bucket.entries.len(), changed_entries, places, removed)
            };
            schedule_flush(state, app_id, ws);
            // A shell that does not know `change` reads the list again, as for any change it cannot apply.
            let delta = if places.is_empty() && removed.is_empty() {
                json!({ "op": "upsert", "entries": changed_entries })
            } else {
                json!({ "op": "change", "entries": changed_entries, "places": places, "ids": removed })
            };
            emit_changed(state, app_id, ws, Some(delta));
            let mut answer = json!({ "count": count });
            // Said only when asked for: a host from before `remove` says nothing, so the app knows to send it on its own.
            if dropping.is_some() {
                answer["removed"] = json!(removed.len());
            }
            Ok(answer)
        }
        "remove" => {
            let ids = args.get("ids").and_then(Value::as_array).ok_or_else(|| bad("ids must be a list"))?;
            let id_set: std::collections::HashSet<&str> = ids.iter().filter_map(Value::as_str).collect();
            let (count, removed) = {
                let mut cache = state.caches.sidebar.lock().unwrap();
                let bucket = ensure_loaded(&mut cache, state, app_id, ws)?;
                let removed = bucket.drop_rows(&id_set);
                if !removed.is_empty() {
                    bucket.updated_at = now_ms();
                    bucket.dirty = true;
                }
                (bucket.entries.len(), removed)
            };
            if !removed.is_empty() {
                schedule_flush(state, app_id, ws);
                emit_changed(state, app_id, ws, Some(json!({ "op": "remove", "ids": removed })));
            }
            Ok(json!({ "count": count }))
        }
        other => Err(MiniError::not_found(format!("shell.sidebar has no operation {other}."))),
    }
}

/// Entries of every enabled app visible in `ctx` that declares `shell.sidebar`, for the shell
/// (`GET /api/v1/sidebar`). Each entry carries `appId`; a package-path icon also gets `iconUrl`.
pub fn for_context(state: &HostState, ctx: &Context) -> MiniResult<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut summary: Vec<Value> = Vec::new();
    let mut visible: Vec<InstalledApp> = apps::visible_apps(state, ctx)?.into_iter().filter(|a| a.enabled && a.manifest.declares(CAPABILITY).is_some()).collect();
    visible.sort_by(|a, b| a.id.cmp(&b.id));
    for app in visible {
        let (entries, at) = load(state, &app.id, &ctx.workspace)?;
        summary.push(json!({ "appId": app.id, "name": app.manifest.name, "count": entries.len(), "updatedAt": at }));
        for mut e in entries {
            e["appId"] = json!(app.id);
            if let Some(icon) = e["icon"].as_str().filter(|i| !i.starts_with("data:")) {
                e["iconUrl"] = json!(format!("/apps/{}/{}/{}", app.id, crate::assets::app_asset_selector(&app), icon));
            }
            out.push(e);
        }
    }
    Ok(json!({ "workspace": ctx.workspace, "apps": summary, "entries": out }))
}

// ---------------------------------------------------------------- provider

/// The capability provider registered by `HostBuilder::build` (bound to the host state after it exists).
#[derive(Default)]
pub struct SidebarCap {
    state: OnceLock<Weak<HostState>>,
}

impl SidebarCap {
    pub fn bind(&self, state: &S) {
        let _ = self.state.set(Arc::downgrade(state));
    }
}

impl Capability for SidebarCap {
    fn id(&self) -> &'static str {
        CAPABILITY
    }
    fn ops(&self) -> &'static [&'static str] {
        OPS
    }
    fn op_side_effect(&self, op: &str) -> SideEffect {
        match op {
            "list" => SideEffect::None,
            _ => SideEffect::Local,
        }
    }
    fn call(&self, call: CapCall) -> BoxFuture<'static, MiniResult<CapOutput>> {
        let state = self.state.get().and_then(Weak::upgrade);
        Box::pin(async move {
            let state = state.ok_or_else(|| MiniError::internal("the host is not running"))?;
            // The app whose code runs: its view (app token) or its worker, whoever invoked the action the worker
            // implements (an agent pinning a note publishes the Notes app's entries). `caps::call` already checked
            // that this app declares `shell.sidebar` and is enabled; apps only ever touch their own entries.
            let app_id = match (&call.app_id, &call.actor) {
                (Some(a), _) => a.clone(),
                (None, Actor::App { app_id }) => app_id.clone(),
                _ => return Err(MiniError::forbidden("Only the app itself can change its sidebar entries.")),
            };
            handle(&state, &app_id, &call.context, &call.op, &call.args).map(CapOutput::Json)
        })
    }
}

#[cfg(test)]
mod kin_tests {
    use super::*;

    #[test]
    fn a_moving_icon_is_a_bounded_picture_of_a_kind_that_can_move() {
        let with = |motion: Value| normalize(&json!({"id":"web", "kind":"tab", "title":"Web", "iconMotion": motion}));
        for mime in ["image/gif", "image/png", "image/webp", "image/svg+xml"] {
            let motion = format!("data:{mime};base64,AAAA");
            assert_eq!(with(json!(motion)).unwrap()["iconMotion"], motion);
            let longest = format!("{motion}{}", "A".repeat(MAX_ICON_MOTION_BYTES - motion.len()));
            assert_eq!(with(json!(longest)).unwrap()["iconMotion"], longest);
            assert!(with(json!(format!("{longest}A"))).is_err());
        }
        for no in ["data:image/jpeg;base64,AAAA", "data:image/x-icon;base64,AAAA", "data:text/html,<b>", "icon.gif", "https://a.example/x.gif"] {
            assert!(with(json!(no)).is_err(), "{no}");
        }
        assert!(with(Value::Null).unwrap().get("iconMotion").is_none());
        // With its still icon, such a row still travels in the event itself.
        assert!(MAX_ICON_MOTION_BYTES + MAX_ICON_BYTES < MAX_DELTA_BYTES);
    }

    #[test]
    fn ico_favicons_are_allowed_only_as_bounded_icons() {
        for mime in ["image/x-icon", "image/vnd.microsoft.icon"] {
            let icon = format!("data:{mime};base64,AAABAA==");
            let mut tab = json!({"id":"web", "kind":"tab", "title":"Web", "icon":icon});
            assert_eq!(normalize(&tab).unwrap()["icon"], icon);
            tab["thumbnail"] = json!(icon);
            assert!(normalize(&tab).is_err());
            tab["thumbnail"] = Value::Null;
            tab["icon"] = json!(format!("{icon}{}", "A".repeat(MAX_ICON_BYTES)));
            assert!(normalize(&tab).is_err());
        }
    }

    #[test]
    fn an_action_hint_is_kept_only_as_short_plain_text() {
        let with = |h: Value| {
            normalize(&json!({"id":"t", "kind":"tab", "title":"T", "actions":[{"id":"pin", "label":"Pin tab", "hint":h}]})).unwrap()["actions"][0].clone()
        };
        assert_eq!(with(json!("⌘D"))["hint"], "⌘D");
        assert_eq!(with(json!("  Ctrl+Shift+T "))["hint"], "Ctrl+Shift+T");
        assert_eq!(with(json!("x".repeat(40)))["hint"].as_str().unwrap().chars().count(), MAX_ACTION_HINT);
        for bad in [json!(""), json!("   "), json!(7), json!(true), json!(null), json!({"a":1})] {
            assert!(with(bad.clone()).get("hint").is_none(), "{bad}");
        }
        let none = normalize(&json!({"id":"t", "kind":"tab", "title":"T", "actions":[{"id":"pin", "label":"Pin tab"}]})).unwrap();
        assert!(none["actions"][0].get("hint").is_none());
    }

    #[test]
    fn a_time_is_kept_only_with_an_end_after_its_start() {
        let with = |t: Value| normalize(&json!({"id":"s", "kind":"item", "title":"Standup", "time":t}));
        assert_eq!(with(json!({"start": 1_000, "end": 2_000.9, "zone": "x"})).unwrap()["time"], json!({"start": 1_000, "end": 2_000}));
        assert!(with(json!(null)).unwrap().get("time").is_none());
        assert!(normalize(&json!({"id":"s", "kind":"item", "title":"Standup"})).unwrap().get("time").is_none());
        for (bad, says) in [
            (json!(5), "must be an object"),
            (json!([1, 2]), "must be an object"),
            (json!({}), "needs a start and an end"),
            (json!({"start": 1}), "needs a start and an end"),
            (json!({"start": null, "end": 2}), "needs a start and an end"),
            (json!({"start": 2, "end": 2}), "end after it starts"),
            (json!({"start": 3, "end": 2}), "end after it starts"),
            (json!({"start": -1, "end": 2}), "start must be a time"),
            (json!({"start": 1, "end": "2"}), "end must be a time"),
            (json!({"start": 1, "end": 1e15}), "end must be a time"),
        ] {
            let e = with(bad.clone()).unwrap_err();
            assert_eq!(e.code, mini_contract::ErrorCode::InvalidInput, "{bad}");
            assert!(e.message.contains(says), "{bad}: {}", e.message);
        }
    }

    #[test]
    fn a_snooze_until_the_page_changes_says_whether_it_has_a_latest_day() {
        let archived = |v: Value| normalize(&json!({"id":"s", "kind":"item", "title":"Launch", "archived":v}));
        assert_eq!(archived(json!(true)).unwrap().get("archived"), Some(&json!(true)));
        assert_eq!(archived(json!(false)).unwrap().get("archived"), None);
        assert!(archived(json!("yes")).is_err());
        let with = |c: Value| normalize(&json!({"id":"t", "kind":"tab", "title":"Tickets", "snoozedUntil":1, "snoozeChange":c}));
        assert_eq!(with(json!({"latest": true, "since": 5})).unwrap().get("snoozeChange"), Some(&json!({"latest": true})));
        assert_eq!(with(json!({"latest": false})).unwrap().get("snoozeChange"), Some(&json!({"latest": false})));
        assert_eq!(with(json!(null)).unwrap().get("snoozeChange"), None);
        for wrong in [json!(true), json!({}), json!({"latest": "yes"})] {
            assert_eq!(with(wrong).unwrap_err().code, mini_contract::ErrorCode::InvalidInput);
        }
    }

    #[test]
    fn a_repeating_snooze_is_a_time_on_some_days_or_once_a_month() {
        let with = |r: Value| normalize(&json!({"id":"t", "kind":"tab", "title":"News", "snoozeRepeat":r}));
        let kept = |r: Value| with(r).unwrap().get("snoozeRepeat").cloned();
        assert_eq!(kept(json!({"at": "09:00", "by": "Ben"})), Some(json!({"at": "09:00"})));
        assert_eq!(kept(json!({"at": "23:59", "days": [5, 1, 1]})), Some(json!({"at": "23:59", "days": [1, 5]})));
        assert_eq!(kept(json!({"at": "09:00", "days": [0, 1, 2, 3, 4, 5, 6]})), Some(json!({"at": "09:00"})), "all seven is every day");
        assert_eq!(kept(json!({"at": "09:00", "days": null, "monthDay": 31})), Some(json!({"at": "09:00", "monthDay": 31})));
        assert_eq!(kept(json!(null)), None);
        for (bad, says) in [
            (json!("09:00"), "must be an object"),
            (json!({}), "at must be a time"),
            (json!({"at": "9:00"}), "at must be a time"),
            (json!({"at": "24:00"}), "at must be a time"),
            (json!({"at": "09:60"}), "at must be a time"),
            (json!({"at": "0é:0"}), "at must be a time"),
            (json!({"at": "09:00", "days": []}), "days must be a list"),
            (json!({"at": "09:00", "days": [7]}), "days must be a list"),
            (json!({"at": "09:00", "days": 1}), "days must be a list"),
            (json!({"at": "09:00", "monthDay": 0}), "monthDay must be 1 to 31"),
            (json!({"at": "09:00", "days": [1], "monthDay": 1}), "not both"),
        ] {
            let e = with(bad.clone()).unwrap_err();
            assert_eq!(e.code, mini_contract::ErrorCode::InvalidInput, "{bad}");
            assert!(e.message.contains(says), "{bad}: {}", e.message);
        }
    }

    #[test]
    fn what_a_row_came_to_is_cut_to_short_lines() {
        let with = |a: Value| normalize(&json!({"id":"s", "kind":"item", "title":"Launch", "about":a}));
        let kept = |a: Value| with(a).unwrap().get("about").cloned();
        assert_eq!(
            kept(json!({"line": " 3 decided,\n5 actions ", "points": ["Go with\tthe blue theme", "  ", "Ship on Friday"], "by": "Ben"})),
            Some(json!({"line": "3 decided, 5 actions", "points": ["Go with the blue theme", "Ship on Friday"]}))
        );
        assert_eq!(kept(json!({"line": null, "points": ["One"]})), Some(json!({"points": ["One"]})));
        assert_eq!(kept(json!({"line": "4 actions", "points": []})), Some(json!({"line": "4 actions"})));
        for nothing in [json!(null), json!({}), json!({"line": " ", "points": ["", "\n"]}), json!({"points": null})] {
            assert_eq!(kept(nothing.clone()), None, "{nothing}");
        }
        // Characters, not bytes; the most of each.
        let long = kept(json!({"line": "é".repeat(121), "points": vec!["ü".repeat(161); 14]})).unwrap();
        assert_eq!(long["line"], json!(format!("{}…", "é".repeat(119))));
        assert_eq!(long["points"], json!(vec![format!("{}…", "ü".repeat(159)); 12]));
        assert_eq!(kept(json!({"line": "é".repeat(120), "points": ["ü".repeat(160)]})), Some(json!({"line": "é".repeat(120), "points": ["ü".repeat(160)]})));
        for (bad, says) in [
            (json!("3 decided"), "about must be an object"),
            (json!(["One"]), "about must be an object"),
            (json!({"line": 3}), "about.line must be a string"),
            (json!({"points": "One"}), "about.points must be a list"),
            (json!({"points": ["One", 2]}), "about.points must be a list"),
            (json!({"points": [null]}), "about.points must be a list"),
        ] {
            let e = with(bad.clone()).unwrap_err();
            assert_eq!(e.code, mini_contract::ErrorCode::InvalidInput, "{bad}");
            assert!(e.message.contains(says), "{bad}: {}", e.message);
        }
    }

    #[test]
    fn accent_is_kept_only_as_a_hex_colour() {
        let with = |a: Value| normalize(&json!({"id":"t", "kind":"tab", "title":"T", "pinned":true, "accent":a})).unwrap();
        assert_eq!(with(json!("#1a2b3c"))["accent"], "#1a2b3c");
        assert_eq!(with(json!("#1A2B3C"))["accent"], "#1a2b3c");
        for bad in [json!("red"), json!("#abc"), json!("#12345g"), json!("#1234567"), json!("1a2b3c"), json!(7), json!(null)] {
            assert!(with(bad.clone()).get("accent").is_none(), "{bad}");
        }
    }

    /// Every case in sdk/js/contract/sidebar-kin.cases.json, which the shell's `checkEntryKin` runs too.
    #[test]
    fn kin_matches_the_shared_cases() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../sdk/js/contract/sidebar-kin.cases.json");
        let text = std::fs::read_to_string(&path).expect("sdk/js/contract/sidebar-kin.cases.json");
        let file: Value = serde_json::from_str(&text).unwrap();
        let cases = file["cases"].as_array().unwrap();
        assert!(cases.len() >= 20, "{}", cases.len());
        for c in cases {
            let (name, entry, expect) = (c["name"].as_str().unwrap(), &c["entry"], &c["expect"]);
            let got = check_entry_kin(entry);
            assert_eq!(got.is_ok(), expect["ok"] == true, "{name}: {got:?}");
            let normalized = normalize(entry);
            assert_eq!(normalized.is_ok(), expect["ok"] == true, "{name}: normalize {normalized:?}");
            if let (Ok(from), Ok(n)) = (got, normalized) {
                let want = expect.get("from").cloned();
                assert_eq!(from.map(Value::Array), want, "{name}");
                assert_eq!(n.get("from").cloned(), expect.get("from").cloned(), "{name}: normalize keeps the same from");
            }
        }
    }

    /// `made` and `forked` are kept like `found` (by id, same app or named; never to the entry itself, never on a private row);
    /// a relation the host does not know (`copied`) is still dropped.
    #[test]
    fn kin_keeps_made_and_forked_like_found() {
        for rel in ["found", "made", "forked"] {
            assert!(KIN_RELS.contains(&rel), "{rel}");
        }
        assert!(!KIN_RELS.contains(&"copied"));
        for rel in ["found", "made", "forked"] {
            let e = json!({ "id": "n_1", "kind": "item", "title": "Plan", "from": [{ "rel": rel, "id": "c1", "appId": "dev.mini.agent" }, { "rel": "copied", "id": "x" }] });
            assert_eq!(check_entry_kin(&e).unwrap(), Some(vec![json!({ "rel": rel, "id": "c1", "appId": "dev.mini.agent" })]), "{rel}");
            let own = json!({ "id": "found:r1:f0", "kind": "item", "title": "a.ts", "from": [{ "rel": rel, "id": "c1" }] });
            assert_eq!(normalize(&own).unwrap()["from"], json!([{ "rel": rel, "id": "c1" }]), "{rel}");
            let itself = json!({ "id": "c1", "kind": "item", "title": "Plan", "from": [{ "rel": rel, "id": "c1" }] });
            assert_eq!(check_entry_kin(&itself).unwrap(), None, "{rel}");
            let private = json!({ "id": "n_1", "kind": "item", "title": "Plan", "private": true, "from": [{ "rel": rel, "id": "c1" }] });
            assert_eq!(check_entry_kin(&private).unwrap(), None, "{rel}");
        }
    }

    /// A `cites` link may carry the page it cited (origin and path); no other relation keeps one, a query or fragment is cut,
    /// and a page that is not an http(s) address is dropped while the link and the publish stay.
    #[test]
    fn kin_keeps_a_cited_page_on_cites_only() {
        const B: &str = "dev.mini.browser";
        let one = |link: Value| check_entry_kin(&json!({ "id": "n_1", "kind": "item", "title": "Notes", "from": [link] })).unwrap();
        assert_eq!(one(json!({ "rel": "cites", "id": "t7", "appId": B, "page": "https://example.com/a/b" })), Some(vec![json!({ "rel": "cites", "id": "t7", "appId": B, "page": "https://example.com/a/b" })]));
        for rel in ["opened", "found", "made", "forked"] {
            assert_eq!(one(json!({ "rel": rel, "id": "t7", "appId": B, "page": "https://example.com/a" })), Some(vec![json!({ "rel": rel, "id": "t7", "appId": B })]), "{rel}");
        }
        assert_eq!(one(json!({ "rel": "cites", "id": "t7", "appId": B, "page": "https://example.com/a?q=secret#top" }))
            .unwrap()[0]["page"], json!("https://example.com/a"));
        assert_eq!(one(json!({ "rel": "cites", "id": "t7", "appId": B, "page": "http://example.com#x" })).unwrap()[0]["page"], json!("http://example.com"));
        assert_eq!(one(json!({ "rel": "cites", "id": "t7", "appId": B, "page": "HTTPS://Example.com/A" })).unwrap()[0]["page"], json!("HTTPS://Example.com/A"));
        let at_cap = format!("https://example.com/{}", "a".repeat(MAX_KIN_PAGE - 20));
        assert_eq!(at_cap.len(), MAX_KIN_PAGE);
        assert_eq!(one(json!({ "rel": "cites", "id": "t7", "page": at_cap.clone() })).unwrap()[0]["page"], json!(at_cap));
        // The cap counts what is kept: a long query is cut before it is measured.
        assert_eq!(one(json!({ "rel": "cites", "id": "t7", "page": format!("https://example.com/a?{}", "q".repeat(5000)) })).unwrap()[0]["page"], json!("https://example.com/a"));
        let bad = [
            json!(format!("{at_cap}b")),
            json!("javascript:alert(1)"),
            json!("file:///etc/passwd"),
            json!("about:blank"),
            json!("mini://notes"),
            json!("https://"),
            json!("https:///a"),
            json!("https://?q=1"),
            json!("https://user:pw@example.com/a"),
            json!("https://example.com/a b"),
            json!(" https://example.com/a"),
            json!("https://example.com/a\n"),
            json!("https://example.com/\u{7}"),
            json!("example.com/a"),
            json!(""),
            json!(7),
            json!(true),
            json!({ "url": "https://example.com" }),
            json!(["https://example.com"]),
            Value::Null,
        ];
        for page in bad {
            let e = json!({ "id": "n_1", "kind": "item", "title": "Notes", "from": [{ "rel": "cites", "id": "t7", "appId": B, "page": page.clone() }] });
            assert_eq!(check_entry_kin(&e).unwrap(), Some(vec![json!({ "rel": "cites", "id": "t7", "appId": B })]), "{page}");
            assert_eq!(normalize(&e).unwrap()["from"], json!([{ "rel": "cites", "id": "t7", "appId": B }]), "{page}");
        }
        // The first of repeated links wins, page and all; a private row keeps none.
        let rep = json!({ "id": "n_1", "kind": "item", "title": "Notes", "from": [{ "rel": "cites", "id": "t7", "appId": B }, { "rel": "cites", "id": "t7", "appId": B, "page": "https://example.com/a" }] });
        assert_eq!(check_entry_kin(&rep).unwrap(), Some(vec![json!({ "rel": "cites", "id": "t7", "appId": B })]));
        let private = json!({ "id": "n_1", "kind": "item", "title": "Notes", "private": true, "from": [{ "rel": "cites", "id": "t7", "appId": B, "page": "https://example.com/a" }] });
        assert_eq!(check_entry_kin(&private).unwrap(), None);
    }

    fn install_browser(state: &HostState, dir: &std::path::Path) {
        let manifest: mini_contract::Manifest = serde_json::from_value(json!({
            "schema": "mini.app/1",
            "id": "dev.mini.browser",
            "name": "Browser",
            "version": "0.1.0",
            "publisher": { "id": "dev.mini", "name": "Mini" },
            "capabilities": [{ "id": "shell.sidebar", "reason": "Show tabs" }]
        })).unwrap();
        let app = InstalledApp {
            id: "dev.mini.browser".into(),
            version: "0.1.0".into(),
            dir: dir.to_path_buf(),
            manifest: manifest.into(),
            scope: mini_contract::Scope { kind: mini_contract::ScopeKind::User, id: None },
            enabled: true,
            required: false,
            source: "local".into(),
            sha256: "0".repeat(64),
            installed_at: 1,
        };
        state.store.app_upsert(&app).unwrap();
    }

    #[tokio::test]
    async fn a_change_just_before_mini_stops_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let running = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).build().unwrap().serve().await.unwrap();
        let state = running.state.clone();
        install_browser(&state, dir.path());
        let tab = |title: &str| json!({ "entries": [{ "id": "t_1", "kind": "tab", "title": title, "order": 0 }] });
        handle(&state, "dev.mini.browser", &Context::default(), "set", &tab("First")).unwrap();
        handle(&state, "dev.mini.browser", &Context::default(), "upsert", &tab("Last")).unwrap();
        let key = row_key("dev.mini.browser", &Context::default().workspace);
        assert!(state.store.kv_get(NAMESPACE, &key).unwrap().is_none(), "written later, not with each change");
        // `state` is still held here, as a request that hangs would hold it: the stop writes, not only the drop.
        running.stop().await.unwrap();
        let row = state.store.kv_get(NAMESPACE, &key).unwrap().unwrap();
        assert_eq!(row["entries"][0]["title"], "Last");
        assert!(row["updatedAt"].is_i64());
    }

    #[test]
    fn sidebar_upsert_500_emits_inline_delta_and_is_fast() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::HostBuilder::new(dir.path()).memory_keystore().port(0).ui_dir(None).build().unwrap().state;
        install_browser(&state, dir.path());
        let ctx = Context::default();
        let initial: Vec<Value> = (0..500)
            .map(|i| json!({
                "id": format!("t_{i}"),
                "kind": "tab",
                "title": format!("Tab {i}"),
                "url": format!("https://site{}.example/page/{i}", i % 20),
                "order": i,
                "openedAt": 1_700_000_000_000i64 - (i as i64) * 1000,
                "lastActiveAt": 1_700_000_000_000i64 - (i as i64) * 500
            }))
            .collect();
        let mut rx = state.events.subscribe();
        handle(&state, "dev.mini.browser", &ctx, "set", &json!({ "entries": initial })).unwrap();
        let ev_set = rx.try_recv().unwrap();
        assert_eq!(ev_set.kind, "sidebar.changed");
        // >64 entries falls back to bare notification without oversized inline payload.
        assert!(ev_set.payload.get("op").is_none());

        let t0 = std::time::Instant::now();
        for i in 0..50 {
            let patch = json!({
                "entries": [{
                    "id": format!("t_{}", i * 7 % 500),
                    "kind": "tab",
                    "title": format!("Updated tab {i}"),
                    "url": format!("https://site{}.example/updated/{i}", i % 20),
                    "order": i * 7 % 500
                }]
            });
            handle(&state, "dev.mini.browser", &ctx, "upsert", &patch).unwrap();
        }
        let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let ev_upsert = rx.try_recv().unwrap();
        assert_eq!(ev_upsert.kind, "sidebar.changed");
        assert_eq!(ev_upsert.payload["op"], "upsert");
        assert_eq!(ev_upsert.payload["entries"].as_array().unwrap().len(), 1);
        assert_eq!(ev_upsert.payload["entries"][0]["appId"], "dev.mini.browser");
        println!("{{\"bench\":\"rust.sidebar_upsert_500x50\",\"iters\":50,\"totalMs\":{elapsed_ms:.2},\"msPerUpsert\":{:.3}}}", elapsed_ms / 50.0);
        // Drain remaining upsert events, then verify remove emits inline delta too.
        while rx.try_recv().is_ok() {}
        handle(&state, "dev.mini.browser", &ctx, "remove", &json!({ "ids": ["t_0"] })).unwrap();
        let ev_rm = rx.try_recv().unwrap();
        assert_eq!(ev_rm.payload["op"], "remove");
        assert_eq!(ev_rm.payload["ids"], json!(["t_0"]));

        // Every row under it moves up: hundreds of places fit in the event, and each row keeps all else it had.
        let title = |list: &[Value], id: &str| list.iter().find(|e| e["id"] == id).unwrap()["title"].clone();
        let before = load(&state, "dev.mini.browser", &ctx.workspace).unwrap().0;
        let mut patches: Vec<Value> = (1..500).map(|i| json!({ "id": format!("t_{i}"), "order": i - 1 })).collect();
        patches.remove(0);
        patches.push(json!({ "id": "t_new", "kind": "tab", "title": "New", "order": 498 }));
        patches.push(json!({ "id": "t_new2", "kind": "tab", "title": "New", "order": 499 }));
        let t0 = std::time::Instant::now();
        let answer = handle(&state, "dev.mini.browser", &ctx, "upsert", &json!({ "entries": patches, "remove": ["t_1", "t_2", "never"] })).unwrap();
        println!("{{\"bench\":\"rust.sidebar_place_499\",\"ms\":{:.3}}}", t0.elapsed().as_secs_f64() * 1000.0);
        let ev = rx.try_recv().unwrap();
        // The list was one short of full: the two new rows fit because one goes. A row both given and taken out stays.
        assert_eq!(answer, json!({ "count": 500, "removed": 1 }));
        assert_eq!(ev.payload["op"], "change");
        assert_eq!(ev.payload["ids"], json!(["t_1"]));
        assert_eq!(ev.payload["entries"].as_array().unwrap().len(), 2);
        assert_eq!(ev.payload["places"].as_object().unwrap().len(), 498);
        assert_eq!(ev.payload["places"]["t_499"], 498.0);
        let after = load(&state, "dev.mini.browser", &ctx.workspace).unwrap().0;
        assert_eq!(after.len(), 500);
        assert_eq!(after.iter().find(|e| e["id"] == "t_499").unwrap()["order"], 498.0);
        assert_eq!(title(&after, "t_7"), title(&before, "t_7"));
        {
            // The sizes kept for the 4 MB limit are still those of the rows.
            let cache = state.caches.sidebar.lock().unwrap();
            let bucket = &cache[&("dev.mini.browser".to_string(), ctx.workspace.clone())];
            let sizes: Vec<usize> = bucket.entries.iter().map(|e| serde_json::to_vec(e).unwrap().len()).collect();
            assert_eq!(bucket.entry_bytes, sizes);
            assert_eq!(bucket.total_bytes, sizes.iter().sum::<usize>());
        }

        // A place for a row the host does not hold is refused, and changes nothing.
        let lost = json!({ "entries": [{ "id": "t_3", "order": 40 }, { "id": "gone", "order": 3 }] });
        assert!(handle(&state, "dev.mini.browser", &ctx, "upsert", &lost).is_err());
        assert_eq!(load(&state, "dev.mini.browser", &ctx.workspace).unwrap().0, after);
        // Named twice, the last word on a row stands.
        let twice = json!({ "entries": [{ "id": "t_3", "order": 40 }, { "id": "t_3", "kind": "tab", "title": "Again", "order": 41 }] });
        handle(&state, "dev.mini.browser", &ctx, "upsert", &twice).unwrap();
        let row = load(&state, "dev.mini.browser", &ctx.workspace).unwrap().0.into_iter().find(|e| e["id"] == "t_3").unwrap();
        assert_eq!((row["title"].clone(), row["order"].clone()), (json!("Again"), json!(41.0)));
    }
}
