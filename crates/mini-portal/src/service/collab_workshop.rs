//! Freeze a Canvas tally and its participant-only revision witnesses in one transaction.
//! The old client-side close remains readable, but it cannot produce a receipt.

use super::{open, send_inner, CollabDraft, CollabEntryRow, OpsIn, RoomPath, Tx, User};
use crate::perm::{self, Perm};
use mini_contract::{new_id, now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

const SEAL: &str = "voteCloseSeal";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WorkshopCloseIn {
    workshop_id: String,
    expected_head: i64,
    expected_epoch: i64,
    expected_workshop_seq: i64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct WorkshopBallotQuery {
    seal: String,
}

pub fn is_workshop_room(p: &RoomPath) -> bool {
    p.app_id == "dev.mini.canvas" && p.room == "canvas-workshop"
}

/// Legacy close can never mint a seal; publication may preserve the exact sealed vote.
pub(super) fn allows_unsealed_write(
    actor: &User,
    key: &str,
    live: Option<&CollabEntryRow>,
    value: &Value,
    tomb: bool,
) -> bool {
    let sealed = live.filter(|row| row.value.get(SEAL).is_some());
    let Some(old) = sealed else {
        return value.get(SEAL).is_none();
    };
    if tomb || !key.starts_with("w:") || old.by_user != actor.id {
        return false;
    }
    let before = &old.value;
    if before["stage"] == "published" && before["id"] != value["id"] {
        return value.get(SEAL).is_none() && value["stage"] == "collect";
    }
    let stage_allowed = value["stage"] == "published"
        || (before["stage"] == "decide" && value["stage"] == "decide");
    stage_allowed
        && [
            "kind",
            "id",
            "title",
            "facilitator",
            "results",
            "voters",
            SEAL,
        ]
        .iter()
        .all(|k| before[*k] == value[*k])
        && ["collect", "vote", "decide"]
            .iter()
            .all(|stage| before["opened"][*stage] == value["opened"][*stage])
}

fn token(v: &str) -> bool {
    v.len() == 12
        && v.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
}
fn user_id(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}
fn bounded_text(v: &Value, max: usize) -> bool {
    v.as_str()
        .is_some_and(|s| s.encode_utf16().count() <= max && !s.trim().is_empty())
}
fn valid_author(v: &Value, actor: &str) -> bool {
    user_id(actor) && v["id"] == actor && bounded_text(&v["name"], 120)
}
fn active(row: &CollabEntryRow) -> Option<i64> {
    let v = &row.value;
    let opened = v["opened"].as_object()?;
    if row.ns != "e"
        || row.tomb
        || row.key.strip_prefix("w:") != Some(row.by_user.as_str())
        || v["kind"] != "workshop"
        || !bounded_text(&v["title"], 120)
        || !v["id"].as_str().is_some_and(token)
        || !valid_author(&v["facilitator"], &row.by_user)
        || !matches!(v["stage"].as_str()?, "collect" | "vote" | "decide")
        || opened.iter().any(|(k, v)| {
            !matches!(k.as_str(), "collect" | "vote" | "decide" | "published") || !v.is_number()
        })
        || (v["stage"] == "decide" && !v["results"].is_array())
    {
        return None;
    }
    opened.get("collect")?.as_i64()
}

/// Matches Canvas's visibleIdeas → ballots → tally: oldest ideas first, 3 per author,
/// 12 total, up to 3 distinct picks. Equal counts keep idea order.
fn project(rows: &[CollabEntryRow], workshop: &str) -> (Vec<Value>, Map<String, Value>) {
    let idea_prefix = format!("i:{workshop}:");
    let ballot_prefix = format!("v:{workshop}:");
    let mut each = HashMap::new();
    let mut ideas = Vec::new();
    let mut indexes = HashMap::new();
    for row in rows.iter().filter(|r| r.ns == "e" && !r.tomb) {
        let v = &row.value;
        if v["kind"] != "idea"
            || v["session"] != workshop
            || !row.key.strip_prefix(&idea_prefix).is_some_and(token)
            || !valid_author(&v["author"], &row.by_user)
            || !bounded_text(&v["text"], 280)
        {
            continue;
        }
        let count = each.entry(row.by_user.as_str()).or_insert(0);
        if *count == 3 {
            continue;
        }
        *count += 1;
        indexes.insert(row.key.as_str(), ideas.len());
        ideas.push((row, 0i64));
        if ideas.len() == 12 {
            break;
        }
    }
    let mut counted = Map::new();
    for row in rows.iter().filter(|r| r.ns == "e" && !r.tomb) {
        let v = &row.value;
        if v["kind"] != "ballot"
            || v["session"] != workshop
            || !user_id(&row.by_user)
            || row.key.strip_prefix(&ballot_prefix) != Some(row.by_user.as_str())
        {
            continue;
        }
        let Some(picks) = v["ideas"].as_array().filter(|xs| xs.len() <= 3) else {
            continue;
        };
        let Some(picks) = picks
            .iter()
            .map(|v| v.as_str().filter(|s| s.encode_utf16().count() <= 40))
            .collect::<Option<HashSet<_>>>()
        else {
            continue;
        };
        if picks.len() != v["ideas"].as_array().map_or(0, Vec::len) {
            continue;
        }
        for pick in picks {
            if let Some(&i) = indexes.get(pick) {
                ideas[i].1 += 1;
                counted.insert(row.by_user.clone(), json!(row.seq));
            }
        }
    }
    ideas.sort_by_key(|(row, count)| (-count, row.seq));
    let totals = ideas.into_iter().map(|(row, count)| json!({
        "idea": row.key, "text": row.value["text"], "author": row.value["author"], "votes": count,
    })).collect();
    (totals, counted)
}

fn changed() -> MiniError {
    super::super::conflict("The workshop changed. Refresh the current vote before closing it.")
        .with_detail(json!({"code": "canvas_workshop_changed"}))
}

pub fn close_workshop(
    tx: &mut dyn Tx,
    actor: &User,
    p: &RoomPath,
    input: WorkshopCloseIn,
    epoch: i64,
) -> MiniResult<(Value, Option<CollabDraft>)> {
    if !is_workshop_room(p) || !token(&input.workshop_id) {
        return Err(changed());
    }
    let (room, roles) = open(tx, actor, p)?;
    if !perm::allowed(&roles, Perm::WriteCollab) {
        return Err(MiniError::forbidden(
            "Only the workshop facilitator can close voting.",
        ));
    }
    if input.expected_epoch != epoch
        || tx.collab_room_head(&room.key)? != Some(input.expected_head)
        || tx
            .canvas_close_receipt(&room.key, &input.workshop_id)?
            .is_some()
    {
        return Err(changed());
    }
    let rows = tx.canvas_workshop_live_entries(&room.key)?;
    if rows.len() > super::MAX_ROOM_ENTRIES as usize {
        return Err(changed());
    }
    let first = rows
        .iter()
        .filter_map(|row| active(row).map(|order| (row, order)))
        .min_by_key(|(_, at)| *at)
        .map(|(row, _)| row)
        .ok_or_else(changed)?;
    if rows
        .iter()
        .filter(|row| active(row) == active(first))
        .count()
        != 1
        || first.seq != input.expected_workshop_seq
        || first.by_user != actor.id
        || first.value["id"] != input.workshop_id
        || first.value["stage"] != "vote"
        || first.value.get(SEAL).is_some()
        || first.value.get("decision").is_some()
        || first.value.get("publication").is_some()
    {
        return Err(changed());
    }
    let (results, counted) = project(&rows, &input.workshop_id);
    let seal = new_id("voteclose");
    let mut next = first.value.clone();
    next["stage"] = json!("decide");
    next["opened"]["decide"] = json!(now_ms());
    next["voters"] = json!(counted.len());
    next["results"] = json!(results);
    next[SEAL] = json!(seal);
    let (answer, event) = send_inner(
        tx,
        actor,
        p,
        OpsIn {
            ops: vec![json!({"op": "set", "id": first.key, "ifSeq": first.seq, "value": next})],
            session: None,
        },
        true,
    )?;
    if event.is_none() {
        return Err(changed());
    }
    tx.insert_canvas_close_receipt(
        &room.key,
        &input.workshop_id,
        &seal,
        &Value::Object(counted).to_string(),
    )?;
    Ok((
        json!({"head": answer["head"], "workshopId": input.workshop_id, "seal": seal}),
        event,
    ))
}

/// Scope and caller come from current authentication; queries have no subject or roster field.
pub fn workshop_ballot_receipt(
    tx: &mut dyn Tx,
    actor: &User,
    p: &RoomPath,
    workshop: &str,
    query: WorkshopBallotQuery,
) -> MiniResult<Value> {
    let missing = || MiniError::not_found("No such confirmed workshop close.");
    if !is_workshop_room(p) || !token(workshop) || !super::valid_id(&query.seal) {
        return Err(missing());
    }
    let (room, _) = open(tx, actor, p)?;
    let (seal, counted) = tx
        .canvas_close_receipt(&room.key, workshop)?
        .ok_or_else(missing)?;
    if seal != query.seal {
        return Err(missing());
    }
    let counted: Map<String, Value> = serde_json::from_str(&counted)
        .map_err(|_| MiniError::invalid("The recorded ballot proof is unavailable."))?;
    Ok(json!({"workshopId": workshop, "seal": seal, "countedBallotSeq": counted.get(&actor.id)}))
}
