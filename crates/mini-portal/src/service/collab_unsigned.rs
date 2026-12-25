//! Creative's rooms keep two promises the room itself has to keep, because every client reads the same rows:
//! a card saved without a name (`anon: true`, no `by`) says nothing about who wrote, moved or removed it, and while the
//! session keeps its votes hidden (`rules.hidden`) a person reads only their own votes and reactions.
//!
//! The rows stay as they were sent. Only who sent them is left out, and other people's votes wait in the room until the
//! votes are shown: [`reveal`] then numbers them again, so every open copy reads them as new changes.

use super::{CollabEntryRow, CollabRoomKey, RoomPath, Tx};
use mini_contract::{app_ids, MiniResult};
use serde_json::Value;
use std::collections::HashSet;

/// Said in the answer of a load, so Creative offers these choices only where the portal keeps them.
pub const FEATURE: &str = "unsigned";
const RULES: &str = "rules";
/// The arrangement key of a card put somewhere by hand.
const PLACE: &str = "place:";

pub fn is_room(p: &RoomPath) -> bool {
    p.app_id == app_ids::CREATIVE
}

/// A card with no name on it.
pub(super) fn unsigned(value: &Value) -> bool {
    value["anon"] == true && value.get("by").is_none_or(Value::is_null)
}

/// Whether the room's rules, as stored, keep the votes hidden.
pub(super) fn hides_votes(rules: Option<&CollabEntryRow>) -> bool {
    rules.is_some_and(|r| !r.tomb && r.value["t"] == "rules" && r.value["hidden"] == true)
}

pub(super) fn rules(tx: &mut Tx<'_>, key: &CollabRoomKey) -> MiniResult<Option<CollabEntryRow>> {
    tx.collab_entry(key, "e", RULES)
}

pub(super) fn is_rules(ns: &str, key: &str) -> bool {
    ns == "e" && key == RULES
}

/// A vote (`v:<card>:<person>`) or a reaction (`r:<card>:<person>:<kind>`), kept or taken back.
pub(super) fn is_ballot(row: &CollabEntryRow) -> bool {
    if row.ns != "e" {
        return false;
    }
    if row.tomb {
        return person_in(&row.key).is_some();
    }
    row.value["t"] == "vote" || row.value["t"] == "react"
}

/// Whose vote or reaction a key names. A card's id may hold a colon itself, so the person is read from the end.
fn person_in(key: &str) -> Option<&str> {
    let mut parts = if let Some(rest) = key.strip_prefix("v:") {
        rest.rsplitn(2, ':')
    } else {
        key.strip_prefix("r:")?.rsplit_once(':')?.0.rsplitn(2, ':')
    };
    let person = parts.next()?;
    parts.next().map(|_| person)
}

/// Whether `user` may read this row while the votes are hidden.
pub(super) fn own_ballot(row: &CollabEntryRow, user: &str) -> bool {
    row.by_user == user || row.value["by"]["id"] == user || person_in(&row.key) == Some(user)
}

/// Whether a change to this row may name the person who made it. `before` is the row it replaces.
pub(super) fn quiet_write(
    tx: &mut Tx<'_>,
    key: &CollabRoomKey,
    row: &CollabEntryRow,
    before: Option<&CollabEntryRow>,
) -> MiniResult<bool> {
    if row.ns == "a" {
        let Some(card) = row.key.strip_prefix(PLACE) else { return Ok(false) };
        return Ok(tx.collab_entry(key, "e", card)?.is_some_and(|c| unsigned(&c.value)));
    }
    Ok(if row.tomb { before.is_some_and(|b| unsigned(&b.value)) } else { unsigned(&row.value) })
}

/// Only the person themselves puts a name on a card that had none.
pub(super) fn may_sign(before: Option<&CollabEntryRow>, value: &Value, tomb: bool, user: &str) -> bool {
    tomb || !before.is_some_and(|b| !b.tomb && unsigned(&b.value)) || unsigned(value) || value["by"]["id"] == user
}

/// The rows as `user` may read them: rows of cards without a name (older ones too) name nobody, and other people's
/// votes are left out while they are hidden.
pub(super) fn readable(tx: &mut Tx<'_>, key: &CollabRoomKey, rows: &mut Vec<CollabEntryRow>, user: &str) -> MiniResult<()> {
    if hides_votes(rules(tx, key)?.as_ref()) {
        rows.retain(|r| !is_ballot(r) || own_ballot(r, user));
    }
    let bare: HashSet<String> = rows.iter().filter(|r| r.ns == "e" && !r.tomb && unsigned(&r.value)).map(|r| r.key.clone()).collect();
    for row in rows.iter_mut() {
        let quiet = if row.ns == "e" { !row.tomb && unsigned(&row.value) } else {
            match row.key.strip_prefix(PLACE) {
                Some(card) => bare.contains(card) || (!row.by_user.is_empty() && quiet_write(tx, key, row, None)?),
                None => false,
            }
        };
        if quiet {
            row.by_user.clear();
        }
    }
    Ok(())
}

/// The votes are shown: every vote and reaction gets a new number after `head`, so copies that read past them while
/// they were hidden read them now. Returns the room's new head. Who voted and when stay as they were.
pub(super) fn reveal(tx: &mut Tx<'_>, key: &CollabRoomKey, mut head: i64) -> MiniResult<i64> {
    for mut row in tx.collab_entries_since(key, 0)? {
        if !is_ballot(&row) {
            continue;
        }
        head += 1;
        row.seq = head;
        let value = serde_json::to_string(&row.value).unwrap_or_else(|_| "null".into());
        let versions = serde_json::to_string(&row.field_versions).unwrap_or_else(|_| "{}".into());
        tx.collab_put_entry_raw(key, &row, &value, &versions)?;
    }
    Ok(head)
}
