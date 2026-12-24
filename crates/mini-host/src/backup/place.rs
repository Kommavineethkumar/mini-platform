//! Which workspace a restored backup goes into.
//!
//! Every Mini starts with a workspace called Personal, so a backup brought back on a new computer used to leave two of them.
//! The workspace the person worked in when the backup was made can come into the one they are in here instead: its id is
//! replaced by the one here, in the file's rows, before anything is compared or written. Its other workspaces come back as their own.
//!
//! What was chosen is remembered ([`NS`]), so bringing back the rest of the same backup later goes to the same place. The
//! row is part of the restore, so undoing the restore forgets it too.

use crate::state::HostState;
use mini_contract::{ErrorCode, MiniError, MiniResult};
use mini_store::LocalWorkspace;
use serde_json::{json, Value};
use std::collections::HashMap;

/// Workspace id in the backup to the workspace here that it was brought into. This computer's own, so in no backup.
pub(crate) const NS: &str = "core:restored-into";

/// What apps put into a workspace by themselves when they are first opened: `(app, start of the key)`. A workspace that holds nothing
/// else was never used. An app that is not here only makes Mini more careful: its row counts as the person's.
const OPENED: &[(&str, &str)] = &[
    ("dev.mini.agent", "mem2.migrated"),
    ("dev.mini.belongings", "money"),
    ("dev.mini.browser", "browser.engine"),
    ("dev.mini.browser", "browser.focus"),
    ("dev.mini.browser", "browser.tabs"),
    ("dev.mini.canvas", "collab/v1/p/canvas/a/coords"),
    ("dev.mini.canvas", "collab/v1/p/canvas/meta"),
    ("dev.mini.dashboard", "dashboard.start.v1"),
    ("dev.mini.dashboard", "dashboard.v1"),
    ("dev.mini.moldable", "play:source"),
];
const BOARD: &str = "dev.mini.teamboard";

/// The caller's answer to "where does it go".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) enum Target {
    /// Its own workspace, as always.
    #[default]
    Own,
    /// The workspace the person is in.
    Here,
    /// Here when this Mini is still as it was installed or the backup came here before, else its own.
    Auto,
}

/// What can be chosen for a file, and what is best.
pub(crate) struct Place {
    /// The workspace of the file that can come into one here.
    pub from: Option<LocalWorkspace>,
    pub to: Option<LocalWorkspace>,
    /// The workspace the person is in holds nothing of theirs, and it is the only one: this Mini is as it was installed.
    pub untouched: bool,
    /// This backup's workspace was brought into `to` before.
    pub again: bool,
}

impl Place {
    pub fn possible(&self) -> bool {
        self.from.is_some() && self.to.is_some()
    }

    pub fn here(&self, into: Target) -> bool {
        self.possible() && (into == Target::Here || into == Target::Auto && (self.untouched || self.again))
    }
}

/// Whether nothing of the person's is in this workspace yet, and it is the only one.
fn untouched(s: &HostState, all: &[LocalWorkspace], ws: &str) -> MiniResult<bool> {
    if all.len() != 1 {
        return Ok(false);
    }
    for (namespace, key) in s.store.restore_rows_in(ws, OPENED.len() + 2)? {
        let app = super::app_of(&namespace).unwrap_or_default();
        let opened = OPENED.iter().any(|(id, start)| *id == app && key.starts_with(start));
        if !opened && !(app == BOARD && key.starts_with("personal:board:") && first_board(s.store.kv_get(&namespace, &key)?.as_ref())) {
            return Ok(false);
        }
    }
    Ok(true)
}

/// The Board makes itself three starting tasks when it is first opened. Nobody has touched them while each is as it was made.
fn first_board(v: Option<&Value>) -> bool {
    let Some(tasks) = v.and_then(|v| v["tasks"].as_array()) else { return false };
    v.is_some_and(|v| v["comments"].as_array().is_none_or(Vec::is_empty)) && tasks.len() <= 3 && tasks.iter().all(|t| t["updatedAt"] == t["createdAt"])
}

pub(crate) fn place(s: &HostState, doc: &Value) -> MiniResult<Place> {
    let all = s.store.workspace_list()?;
    let current = s.current_context()?.workspace;
    let here = all.iter().find(|w| w.id == current).cloned();
    let untouched = match &here {
        Some(w) => untouched(s, &all, &w.id)?,
        None => false,
    };
    let from = main_workspace(doc).filter(|w| !all.iter().any(|h| h.id == w.id));
    let before = match &from {
        Some(w) => s.store.kv_get(NS, &w.id)?.and_then(|v| all.iter().find(|h| v == h.id.as_str()).cloned()),
        None => None,
    };
    Ok(Place { from, again: before.is_some(), to: before.or(here), untouched })
}

/// The workspace the person was in when the backup was made. An older file does not say it: the one that holds the most.
fn main_workspace(doc: &Value) -> Option<LocalWorkspace> {
    let list: Vec<LocalWorkspace> = serde::Deserialize::deserialize(doc.get("workspaces")?).ok()?;
    let list: Vec<LocalWorkspace> = list.into_iter().filter(|w| mini_contract::is_personal_workspace_id(&w.id) && w.id.len() > "local:".len()).collect();
    if let Some(w) = list.iter().find(|w| doc["activeWorkspace"] == w.id.as_str()) {
        return Some(w.clone());
    }
    let mut rows: HashMap<&str, usize> = HashMap::new();
    for ns in doc["kv"].as_array().into_iter().flatten().filter_map(|e| e["namespace"].as_str()) {
        if let Some(ws) = super::pictures::workspace_of(ns) {
            *rows.entry(ws).or_default() += 1;
        }
    }
    list.iter().max_by_key(|w| rows.get(w.id.as_str()).copied().unwrap_or(0)).cloned()
}

/// Put `to` in the place of `from` everywhere in the file: in the names of rows and in what is in them, since an app may keep the id of
/// the workspace beside its data. The workspace itself then needs no adding.
pub(crate) fn bring_into(doc: &mut Value, from: &str, to: &str) -> MiniResult<()> {
    let ids = |id: &str| id.strip_prefix("local:").map(String::from).ok_or_else(|| MiniError::new(ErrorCode::Internal, "a workspace id has no name"));
    let (short_from, short_to) = (ids(from)?, ids(to)?);
    // An id Mini makes is long enough to be found alone (`ws_` and 32 digits), also where it is written without `local:` or encoded.
    let (old, new) = if short_from.len() >= 20 { (short_from.as_str(), short_to.as_str()) } else { (from, to) };
    if let Some(list) = doc["workspaces"].as_array_mut() {
        list.retain(|w| w["id"] != from);
    }
    for section in ["kv", "settings", "files", "history", "requests", "activity"] {
        for row in doc[section].as_array_mut().into_iter().flatten() {
            replace(row, old, new);
        }
    }
    Ok(())
}

fn replace(v: &mut Value, old: &str, new: &str) {
    match v {
        Value::String(s) => {
            if let Some(t) = replaced(s, old, new) {
                *s = t;
            }
        }
        Value::Array(a) => a.iter_mut().for_each(|x| replace(x, old, new)),
        Value::Object(o) => {
            if o.keys().any(|k| k.contains(old)) {
                *o = std::mem::take(o).into_iter().map(|(k, x)| (replaced(&k, old, new).unwrap_or(k), x)).collect();
            }
            o.values_mut().for_each(|x| replace(x, old, new));
        }
        _ => {}
    }
}

/// `text` with whole ids replaced: never the start of a longer one.
fn replaced(text: &str, old: &str, new: &str) -> Option<String> {
    let mut out = String::new();
    let (mut rest, mut any) = (text, false);
    while let Some(i) = rest.find(old) {
        let after = &rest[i + old.len()..];
        out.push_str(&rest[..i]);
        if after.starts_with(|c: char| c.is_ascii_alphanumeric()) {
            out.push_str(old);
        } else {
            out.push_str(new);
            any = true;
        }
        rest = after;
    }
    any.then(|| out + rest)
}

/// The row that remembers it.
pub(crate) fn remembered(place: &Place) -> Option<(String, Value)> {
    Some((place.from.as_ref()?.id.clone(), json!(place.to.as_ref()?.id)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_id_is_replaced_wherever_it_is_whole() {
        let (old, new) = ("ws_0123456789abcdef0123456789abcdef", "ws_new");
        let mut doc = json!({
            "workspaces": [{ "id": format!("local:{old}") }, { "id": "local:ws_other" }],
            "kv": [{ "namespace": format!("app:dev.mini.teamboard:local:{old}"), "key": format!("personal:board:local:{old}"), "value": { "link": format!("mini://x?workspace=local%3A{old}&a=1"), format!("k:{old}"): [format!("{old}9"), old] } }],
        });
        bring_into(&mut doc, &format!("local:{old}"), "local:ws_new").unwrap();
        assert_eq!(doc["workspaces"], json!([{ "id": "local:ws_other" }]));
        assert_eq!(doc["kv"][0], json!({ "namespace": format!("app:dev.mini.teamboard:local:{new}"), "key": format!("personal:board:local:{new}"), "value": { "link": "mini://x?workspace=local%3Aws_new&a=1", "k:ws_new": [format!("{old}9"), "ws_new"] } }));
        // A short id is only replaced with its `local:`.
        assert_eq!(replaced("see ws_1 and local:ws_1, local:ws_12", "local:ws_1", "local:ws_2").unwrap(), "see ws_1 and local:ws_2, local:ws_12");
    }

    #[test]
    fn the_board_counts_as_untouched_only_as_it_was_made() {
        let task = |at: i64| json!({ "createdAt": 1, "updatedAt": at });
        assert!(first_board(Some(&json!({ "tasks": [task(1), task(1)], "comments": [] }))));
        assert!(!first_board(Some(&json!({ "tasks": [task(1), task(2)], "comments": [] }))));
        assert!(!first_board(Some(&json!({ "tasks": [task(1)], "comments": [{}] }))));
        assert!(!first_board(Some(&json!({ "words": "x" }))));
    }
}
