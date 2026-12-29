//! What the shared records of an app made in Builder were before (docs/design/builder-team-data.md, "What a record was before").
//!
//! The Portal writes it down itself, in the same transaction as the change: whoever changed a record and with what, it is there,
//! and nobody writes a past that did not happen. Bringing something back is an ordinary change to the record, so it goes by the
//! same levels and the same checks for a teammate's newer change as every other.

use super::*;
use crate::store::collab_past::PastRow;

/// How long it can be brought back.
pub const KEEP_MS: i64 = 90 * 86_400_000;
/// The changes kept of one record, and of one table.
const PER_RECORD: i64 = 50;
const PER_TABLE: i64 = 10_000;
const TABLE_BYTES: i64 = 8 * 1024 * 1024;
/// Someone who goes on with a record made one change, not one for each word: this soon after each other, and no longer in all.
const PAUSE_MS: i64 = 3 * 60_000;
const SITTING_MS: i64 = 10 * 60_000;
/// One answer.
const PAGE: i64 = 60;
const PAGE_BYTES: usize = 1024 * 1024;

/// Write down what `row` did to `previous`. `back`: the person put something back, which is told as that.
pub(super) fn note(tx: &mut Tx<'_>, room: &CollabRoomKey, previous: Option<&CollabEntryRow>, row: &CollabEntryRow, back: bool) -> MiniResult<bool> {
    let was = previous.filter(|r| !r.tomb);
    if was.map(|r| &r.value) == (!row.tomb).then_some(&row.value) {
        return Ok(false);
    }
    let last = tx.past_last(room, &row.key)?;
    let kind = match (was, row.tomb) {
        (_, true) => "gone",
        (None, _) if back || last.as_ref().is_some_and(|l| l.kind == "gone") => "back",
        (None, _) => "add",
        _ if back => "back",
        _ => "edit",
    };
    if let Some(l) = last.filter(|l| {
        kind == "edit" && matches!(l.kind.as_str(), "add" | "edit") && l.by_user == row.by_user
            && row.at - l.at < PAUSE_MS && row.at - l.began < SITTING_MS
    }) {
        tx.past_goes_on(room, l.seq, row.seq, row.at)?;
        return Ok(true);
    }
    tx.past_add(room, &PastRow {
        seq: row.seq,
        key: row.key.clone(),
        kind: kind.into(),
        by_user: row.by_user.clone(),
        began: row.at,
        at: row.at,
        before: was.map(|r| r.value.to_string()),
    })?;
    tx.past_trim_record(room, &row.key, PER_RECORD)?;
    Ok(true)
}

/// After a request that changed records: every so often, what is more than a table keeps goes.
pub(super) fn trim(tx: &mut Tx<'_>, room: &CollabRoomKey, from: i64, head: i64) -> MiniResult<()> {
    if from / 64 != head / 64 {
        tx.past_trim_table(room, PER_TABLE, TABLE_BYTES)?;
    }
    Ok(())
}

pub fn any_old(tx: &mut Tx<'_>, now: i64) -> MiniResult<bool> {
    tx.any_past_before(now - KEEP_MS)
}

pub fn expire(tx: &mut Tx<'_>, now: i64) -> MiniResult<u64> {
    tx.drop_past_before(now - KEEP_MS, 5_000)
}

#[derive(Debug, Default, Deserialize)]
pub struct PastQuery {
    /// One record.
    pub id: Option<String>,
    /// The records that were removed and are still gone.
    pub gone: Option<u8>,
    /// Go on before this change.
    pub before: Option<i64>,
}

/// The room, for somebody who sees its records.
fn opened(tx: &mut Tx<'_>, user: &User, p: &RoomPath) -> MiniResult<(Room, collab_roles::Made)> {
    let (room, roles) = open(tx, user, p)?;
    let made = made(tx, user, p, &room, &roles)?.filter(|_| collab_roles::is_table(p));
    let made = made.ok_or_else(|| MiniError::not_found("There is no history here."))?;
    if made.closed() {
        return Err(not_shared_with_you());
    }
    Ok((room, made))
}

/// `GET …/{room}/past`: what happened to one record, which records were removed, or everything that happened. Newest first.
///
/// Who only looks reads the past of the records they see. What was removed is for those who could bring it back.
pub fn read(tx: &mut Tx<'_>, user: &User, p: &RoomPath, q: PastQuery) -> MiniResult<Value> {
    let (room, made) = opened(tx, user, p)?;
    let since = now_ms() - KEEP_MS;
    let gone = q.gone == Some(1);
    let id = q.id.as_deref();
    if id.is_some_and(|id| !valid_id(id)) || (gone && id.is_some()) {
        return Err(MiniError::invalid("Ask for one record, or for the removed ones."));
    }
    let before = q.before.filter(|n| *n > 0).unwrap_or(i64::MAX);
    let mut rows = match (gone, made.adds_records()) {
        (true, false) => Vec::new(),
        (true, true) => tx.past_gone(&room.key, before, since, PAGE + 1)?,
        _ => tx.past_rows(&room.key, id, before, since, PAGE + 1)?,
    };
    let mut more = rows.len() as i64 > PAGE;
    rows.truncate(PAGE as usize);
    let mut held = 0;
    let mut now: std::collections::HashMap<String, Option<CollabEntryRow>> = Default::default();
    let mut changes = Vec::new();
    let mut names = Map::new();
    let mut last = None;
    for r in rows {
        if !now.contains_key(&r.key) {
            let entry = tx.collab_entry(&room.key, "e", &r.key)?.filter(|e| !e.tomb);
            now.insert(r.key.clone(), entry);
        }
        let current = now[&r.key].as_ref();
        if current.is_none() && !made.adds_records() {
            last = Some(r.seq);
            continue;
        }
        let after = match tx.past_next(&room.key, &r.key, r.seq)? {
            _ if r.kind == "gone" => None,
            Some(next) => next.before,
            None => current.map(|e| e.value.to_string()),
        };
        held += r.before.as_ref().map_or(0, String::len) + after.as_ref().map_or(0, String::len);
        if held > PAGE_BYTES && !changes.is_empty() {
            more = true;
            break;
        }
        last = Some(r.seq);
        if !names.contains_key(&r.by_user) {
            if let Some(u) = tx.user_by_id(&r.by_user)? {
                names.insert(u.id, json!(u.name));
            }
        }
        let value = |text: Option<String>| text.and_then(|t| serde_json::from_str::<Value>(&t).ok()).unwrap_or(Value::Null);
        changes.push(json!({
            "id": r.key, "seq": r.seq, "kind": r.kind, "by": r.by_user, "began": r.began, "at": r.at,
            "before": value(r.before), "after": value(after),
        }));
    }
    let mut out = json!({"changes": changes, "names": names, "days": KEEP_MS / 86_400_000});
    if let (true, Some(seq)) = (more, last) {
        out["before"] = json!(seq);
    }
    if let Some(entry) = id.and_then(|id| now.remove(id)).flatten() {
        out["now"] = entry_json(&entry);
    }
    Ok(out)
}

/// `DELETE …/{room}/past?id=`: what a record was before goes for good, and with a record that was removed what people said about
/// it. For those who look after the app. Returns the change to the comments too, to tell the open streams of.
pub fn forget(tx: &mut Tx<'_>, user: &User, p: &RoomPath, q: PastQuery) -> MiniResult<(Value, Option<CollabDraft>)> {
    let (room, made) = opened(tx, user, p)?;
    if !made.manages() {
        return Err(MiniError::forbidden("Only the people who manage this app can do that.").with_detail(json!({"code": "collab_forbidden"})));
    }
    let id = q.id.filter(|id| valid_id(id)).ok_or_else(|| MiniError::invalid("Say which record."))?;
    let dropped = tx.past_forget(&room.key, &id)?;
    let gone = tx.collab_entry(&room.key, "e", &id)?.is_none_or(|r| r.tomb);
    let (comments, event) = if gone { drop_comments(tx, user, &room, p, &id)? } else { (0, None) };
    if dropped > 0 || comments > 0 {
        audit(
            tx, Some(&room.key.org_id), Some(user), "collab.past.forget", "collab", &format!("{}/{}", room.key.app_id, room.key.room),
            json!({"workspaceId": room.workspace_id, "projectId": room.project_id, "appId": room.key.app_id, "room": room.key.room, "id": id, "comments": comments}),
        )?;
    }
    Ok((json!({"ok": true, "dropped": dropped, "comments": comments}), event))
}

/// Takes out what was said about a record, as whoever wrote it would: an ordinary change to the room of the comments.
fn drop_comments(tx: &mut Tx<'_>, user: &User, room: &Room, p: &RoomPath, id: &str) -> MiniResult<(usize, Option<CollabDraft>)> {
    let Some((talk, table)) = collab_roles::talk(p) else { return Ok((0, None)) };
    let key = CollabRoomKey { room: talk.room.clone(), ..room.key.clone() };
    let ops: Vec<Value> = tx.collab_entries_since(&key, 0)?.iter()
        .filter(|row| collab_roles::about(row, table, id))
        .map(|row| json!({"op": "del", "id": row.key}))
        .collect();
    if ops.is_empty() {
        return Ok((0, None));
    }
    let (answer, event) = send_with_limit(tx, user, &talk, OpsIn { ops, session: None }, false, MAX_ROOM_ENTRIES as usize)?;
    Ok((answer["applied"].as_array().map_or(0, Vec::len), event))
}
