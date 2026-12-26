//! Who did what in the core rooms that Mini's own team features share (docs/design/collaboration-framework.md).
//!
//! These entries say in their value who resolved an item, shared it, handed it over or decided something, so a row can
//! say more than its last writer. A writer keeps what the row already says of others and adds only themselves: any other
//! name is stored as the writer's own. The receipt carries the value as it was stored. An entry whose id or whole
//! meaning is one person's (their status, their line about themselves) is set by that person only.
//!
//! Who an entry has named stays known on the portal, until the entry's tombstone goes: Undo writes an old value again.

use super::{CollabEntryRow, CollabRoomKey, RoomPath, Tx};
use crate::model::User;
use mini_contract::MiniResult;
use serde_json::{json, Map, Value};

/// What Mini writes for a person whose name it doesn't know.
const NOBODY: &str = "A teammate";
const NAME_CHARS: usize = 80;
/// Most names kept for one entry.
const KEPT: usize = 64;

/// Someone an entry names: their id, where the entry gives one, and their name.
type Actor = (Option<String>, String);

pub(super) fn is_actor_room(p: &RoomPath) -> bool {
    p.app_id == "core"
        && matches!(p.room.as_str(), "items" | "shelf" | "rules" | "words" | "goals" | "starters" | "activity" | "status" | "about" | "ruleruns")
}

/// Whether `user` may set this entry. Taking one out stays open to everyone: a teammate's Mini tidies what is over.
pub(super) fn may_set(p: &RoomPath, key: &str, value: &Value, user: &str) -> bool {
    let whose = match p.room.as_str() {
        "status" => key.strip_prefix("status:").or_else(|| key.strip_prefix("zone:")),
        "about" => key.strip_prefix("about-"),
        "starters" => key.rsplit_once('~').map(|(_, by)| by),
        "activity" => value["by"].as_str(),
        "ruleruns" => value["who"]["id"].as_str(),
        _ => None,
    };
    whose.is_none_or(|id| id == user)
}

/// Sets every name this write brings that is neither the writer's nor one the entry has had to the writer's own.
/// Answers who the entry named before this write, for [`remember`].
pub(super) fn settle(
    tx: &mut Tx<'_>,
    room: &CollabRoomKey,
    p: &RoomPath,
    value: &mut Value,
    key: &str,
    previous: Option<&CollabEntryRow>,
    user: &User,
) -> MiniResult<Vec<Actor>> {
    let mut before: Vec<Actor> =
        tx.collab_named(room, key)?.and_then(|named| serde_json::from_str(&named).ok()).unwrap_or_default();
    let earlier = before.len();
    if let Some(row) = previous.filter(|row| !row.tomb) {
        named(p, &row.value, &mut before);
        // Newest first, each once: the oldest names are the first to go.
        before.rotate_left(earlier);
        let mut once: Vec<Actor> = Vec::new();
        for a in before {
            if !once.contains(&a) { once.push(a) }
        }
        before = once;
        before.truncate(KEPT);
    }
    // The last message is told from the conversation itself: whoever opens a discussion puts its entry right.
    let last = if p.room == "items" { last_speaker(tx, value)? } else { None };
    visit(p, value, &mut |by, name| correct(by, name, &before, last.as_ref(), user));
    Ok(before)
}

/// Keeps who an entry named, on the portal only. Nothing the entry said is kept with it.
pub(super) fn remember(tx: &mut Tx<'_>, room: &CollabRoomKey, key: &str, before: &[Actor]) -> MiniResult<()> {
    if before.is_empty() {
        return Ok(());
    }
    tx.collab_put_named(room, key, &json!(before).to_string())
}

fn named(p: &RoomPath, value: &Value, into: &mut Vec<Actor>) {
    let mut value = value.clone();
    visit(p, &mut value, &mut |by, name| {
        let id = by.as_ref().and_then(Value::as_str).map(String::from);
        let name = name.as_ref().and_then(Value::as_str).unwrap_or_default().to_string();
        into.push((id, name));
    });
}

type Seen<'a> = &'a mut dyn FnMut(&mut Option<Value>, &mut Option<Value>);

/// Every place of an entry that says who did something: `by` with `byName`, `lastBy` with `lastByName`, a person as
/// `{id, name}`, and a name alone where the entry's last writer is its author.
fn visit(p: &RoomPath, value: &mut Value, seen: Seen<'_>) {
    match value {
        Value::Array(list) => list.iter_mut().for_each(|v| visit(p, v, seen)),
        Value::Object(map) => {
            for (id, name) in [("by", "byName"), ("lastBy", "lastByName")] {
                let alone = id == "by" && !map.contains_key(name);
                if map.get(id).is_some_and(Value::is_object) || !(map.contains_key(id) || map.contains_key(name)) {
                    continue;
                }
                // The week's recap says who shared it by name only.
                if alone && p.room == "goals" { pair(map, "", id, seen) } else { pair(map, id, name, seen) }
            }
            // `who` is whose work set a rule off, and `asked` who asked for a word. Elsewhere they mean someone it is about.
            let person = |key: &str| key == "by" || (key == "who" && p.room == "ruleruns") || (key == "asked" && p.room == "words");
            for (key, v) in map.iter_mut() {
                if let (true, Value::Object(who)) = (person(key), &mut *v) {
                    pair(who, "id", "name", seen);
                } else {
                    visit(p, v, seen);
                }
            }
        }
        _ => {}
    }
}

fn pair(map: &mut Map<String, Value>, id: &str, name: &str, seen: Seen<'_>) {
    let (mut by, mut called) = (map.get(id).cloned(), map.get(name).cloned());
    let before = (by.clone(), called.clone());
    seen(&mut by, &mut called);
    if by != before.0 {
        if let Some(by) = by { map.insert(id.into(), by); }
    }
    if called != before.1 {
        if let Some(called) = called { map.insert(name.into(), called); }
    }
}

fn correct(by: &mut Option<Value>, name: &mut Option<Value>, known: &[Actor], last: Option<&Actor>, user: &User) {
    let id = by.as_ref().and_then(Value::as_str);
    let called = name.as_ref().and_then(Value::as_str);
    if known.iter().chain(last).any(|(i, n)| i.as_deref() == id && n == called.unwrap_or_default()) {
        return;
    }
    if by.is_some() && id != Some(user.id.as_str()) {
        *by = Some(json!(user.id));
        *name = Some(json!(own_name(user)));
    } else if called.is_some_and(|n| !is_own_name(n, user)) {
        *name = Some(json!(own_name(user)));
    }
}

fn line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn own_name(user: &User) -> String {
    let name: String = line(&user.name).chars().take(NAME_CHARS).collect();
    if name.is_empty() { NOBODY.into() } else { name }
}

/// Mini cuts a long name, so the start of the writer's name is theirs too.
fn is_own_name(name: &str, user: &User) -> bool {
    let name = line(name);
    let start = name.trim_end_matches('…').trim_end();
    name == NOBODY || name == user.email || (!start.is_empty() && line(&user.name).starts_with(start))
}

/// Who wrote the message an entry says is the newest, under the name the entry gives them.
fn last_speaker(tx: &mut Tx<'_>, value: &Value) -> MiniResult<Option<Actor>> {
    let (Some(conversation), Some(seq), Some(by)) = (value["conversation"].as_str(), value["lastSeq"].as_i64(), value["lastBy"].as_str()) else {
        return Ok(None);
    };
    let message = tx.messages_after(conversation, seq - 1, 1)?.into_iter().next().filter(|m| m.seq == seq);
    let Some(message) = message else { return Ok(None) };
    let name = value["lastByName"].as_str().unwrap_or_default();
    let person = matches!(message.from, crate::model::Address::User { .. });
    // A bot's message carries the bot's name beside its owner's or the reader's id, so its name is left as it is.
    let fits = !person || (message.sender_id == by && tx.user_by_id(by)?.is_some_and(|u| is_own_name(name, &u)));
    Ok(fits.then(|| (Some(by.to_string()), name.to_string())))
}
