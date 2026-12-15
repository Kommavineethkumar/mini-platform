//! Collaborative rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.2): an app's named shared document
//! inside a workspace or project.
//!
//! A room is a map of entries plus an arrangement map. Every applied op gets the next `seq` of the room's one
//! counter inside the transaction; for each key the higher `seq` wins, and a deleted entry stays as a tombstone
//! for [`TOMBSTONE_MS`] so a late write cannot bring it back unnoticed. Who may do what follows the scope:
//! anyone who can see it reads, guests and viewers never write (design § 2, D1 and D3).

#[path = "collab_merge.rs"]
mod collab_merge;
#[path = "collab_workshop.rs"]
mod collab_workshop;
pub use collab_workshop::{close_workshop, is_workshop_room, workshop_ballot_receipt, WorkshopBallotQuery, WorkshopCloseIn};


use super::orgs::{find_project, find_ws};
use super::{audit, find_org};
use crate::events::CollabDraft;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::{Tx, WalkthroughShareReceipt};
use mini_contract::{now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Map, Value};

pub(crate) fn merge_value(base:&Value,mine:&Value,theirs:&Value)->Option<Value>{collab_merge::merge(base,mine,theirs)}

/// Most bytes of one entry or arrangement value (as JSON).
pub const MAX_ENTRY_BYTES: usize = 64 * 1024;
pub const MAX_OPS_PER_REQUEST: usize = 50;
/// Most live entries and arrangement values of one room, and their total size.
pub const MAX_ROOM_ENTRIES: i64 = 2_000;
pub const MAX_ROOM_BYTES: i64 = 4 * 1024 * 1024;
/// `collab.ops` carries the ops themselves up to this size; beyond it clients fetch `?since=`.
pub const INLINE_OPS_BYTES: usize = 8 * 1024;
/// Most bytes of one presence heartbeat.
pub const MAX_PRESENCE_BYTES: usize = 4 * 1024;
/// How long a tombstone is kept.
pub const TOMBSTONE_MS: i64 = 30 * 86_400_000;
const MAX_ID_BYTES: usize = 256;
const TOO_LARGE: &str = "collab_too_large";

/// The path of a room: `/orgs/{org}/collab/{scope_kind}/{scope_id}/{app_id}/{room}`.
#[derive(Debug, Clone, Deserialize)]
pub struct RoomPath {
    pub org: String,
    pub scope_kind: String,
    pub scope_id: String,
    pub app_id: String,
    pub room: String,
}

#[derive(Debug, Deserialize)]
pub struct OpsIn {
    #[serde(default)]
    pub ops: Vec<Value>,
    /// The sender's room session; echoed in the event so the sender can ignore its own change.
    #[serde(default)]
    pub session: Option<String>,
}

/// An explicit, online copy into an empty Notes brief. IDs let the client check the exact outcome without resending.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NotesBriefInitializeIn {
    pub sections: Vec<NotesBriefSectionIn>,
    #[serde(default)]
    pub session: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NotesBriefSectionIn {
    pub id: String,
    pub heading: String,
    pub body: String,
}

/// One deliberate End from a resumed Browser presenter. Older Portals must reject the distinct route.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WalkthroughEndIn {
    pub expected_epoch: i64,
    pub expected_head: i64,
    pub started: i64,
    #[serde(default)]
    pub session: Option<String>,
}

/// Publish only the presenter's temporary presence, never page or audience data.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WalkthroughPresenceIn {
    pub expected_epoch: i64,
    pub expected_head: i64,
    pub started: i64,
    pub session: String,
    #[serde(default)]
    pub bye: bool,
}

/// One reviewed page, never an arbitrary collab edit or a caller-chosen step number.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WalkthroughShareIn {
    pub expected_epoch: i64,
    pub expected_head: i64,
    pub started: i64,
    pub url: String,
    pub title: String,
    #[serde(default)]
    pub highlight: Option<String>,
    #[serde(default)]
    pub session: Option<String>,
    #[serde(default)]
    pub operation_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WalkthroughShareReceiptQuery {
    pub operation_id: Option<String>,
    pub probe: Option<u8>,
}

/// Remove one recorded guest, never replace the audience with a client-supplied list.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WalkthroughRemoveGuestIn {
    pub expected_epoch: i64,
    pub expected_head: i64,
    pub started: i64,
    pub guest_id: String,
    #[serde(default)]
    pub session: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WalkthroughInviteIn {
    pub expected_epoch: i64,
    pub expected_head: i64,
    pub started: i64,
    pub guest_id: String,
    #[serde(default)]
    pub session: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WalkthroughInviteCandidatesIn {
    pub expected_epoch: i64,
    pub expected_head: i64,
    pub started: i64,
    pub query: String,
}

struct WalkthroughFence {
    expected_epoch: i64,
    expected_head: i64,
    started: i64,
}

struct Room {
    key: CollabRoomKey,
    target: Target,
    workspace_id: String,
    project_id: Option<String>,
}

impl Room {
    fn draft(&self, user: &User, data: Value) -> CollabDraft {
        CollabDraft {
            org_id: self.key.org_id.clone(),
            actor_id: user.id.clone(),
            workspace_id: self.workspace_id.clone(),
            project_id: self.project_id.clone(),
            target_id: format!("{}/{}", self.key.app_id, self.key.room),
            data,
        }
    }
}

/// Over a limit: the route answers `413` (the shared error codes have no such status).
fn too_large(message: impl Into<String>, mut detail: Value) -> MiniError {
    detail["code"] = json!(TOO_LARGE);
    MiniError::invalid(message).with_detail(detail)
}

pub fn is_too_large(e: &MiniError) -> bool {
    e.detail.as_ref().and_then(|d| d["code"].as_str()) == Some(TOO_LARGE)
}

fn valid_id(s: &str) -> bool {
    !s.is_empty() && s.len() <= MAX_ID_BYTES
}

/// Room names: lower-case, 1 to 64 characters (the SDK's `COLLAB_ROOM_NAME`).
fn valid_room(s: &str) -> bool {
    let b = s.as_bytes();
    let word = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    (1..=64).contains(&b.len()) && word(&b[0]) && b.iter().all(|c| word(c) || matches!(c, b'.' | b'_' | b'-'))
}

fn valid_app_id(s: &str) -> bool {
    (1..=128).contains(&s.len()) && s.bytes().all(|c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'-'))
}

/// Finds the room's scope and checks that the caller can see it (`404` when not, like every other scope).
fn open(tx: &mut dyn Tx, user: &User, p: &RoomPath) -> MiniResult<(Room, perm::Roles)> {
    let org = find_org(tx, &p.org)?;
    let (target, workspace_id, project_id, scope_org) = match p.scope_kind.as_str() {
        "workspace" => {
            let w = find_ws(tx, &p.scope_id)?;
            (Target::Workspace(w.id.clone()), w.id, None, w.org_id)
        }
        "project" => {
            let pr = find_project(tx, &p.scope_id)?;
            (Target::Project(pr.id.clone()), pr.workspace_id, Some(pr.id), pr.org_id)
        }
        _ => return Err(MiniError::invalid("A room belongs to a workspace or a project.")),
    };
    let roles = perm::require_roles(tx, user, Perm::ReadCollab, &target)?;
    if scope_org != org.id {
        return Err(MiniError::not_found(if project_id.is_some() { "Project not found." } else { "Workspace not found." }));
    }
    if !valid_app_id(&p.app_id) {
        return Err(MiniError::invalid("Enter a valid app id."));
    }
    if !valid_room(&p.room) {
        return Err(MiniError::invalid("Room names are 1 to 64 lower-case letters, digits, '.', '_' or '-'."));
    }
    let key = CollabRoomKey {
        org_id: org.id,
        scope_kind: p.scope_kind.clone(),
        scope_id: project_id.clone().unwrap_or_else(|| workspace_id.clone()),
        app_id: p.app_id.clone(),
        room: p.room.clone(),
    };
    Ok((Room { key, target, workspace_id, project_id }, roles))
}

fn capabilities(r: &perm::Roles) -> Value {
    json!({
        "canRead": perm::allowed(r, Perm::ReadCollab),
        "canWrite": perm::allowed(r, Perm::WriteCollab),
        "canArrange": perm::allowed(r, Perm::ArrangeCollab),
        "canManage": perm::allowed(r, Perm::ManageCollab),
    })
}

/// One stored row as it appears in the document.
fn entry_json(e: &CollabEntryRow) -> Value {
    let mut m = Map::new();
    if e.tomb {
        m.insert("tomb".into(), json!(true));
    } else {
        m.insert("value".into(), e.value.clone());
    }
    m.insert("seq".into(), json!(e.seq));
    m.insert("fieldVersions".into(), e.field_versions.clone());
    m.insert("by".into(), json!(e.by_user));
    // Arrangement rows carry it too: after a restore a writer compares it with its receipt's `at` (see `apply`).
    m.insert("at".into(), json!(e.at));
    Value::Object(m)
}

/// One stored row as the op that produced it.
fn wire_op(e: &CollabEntryRow) -> Value {
    if e.ns == "a" {
        return json!({"op": "arr", "key": e.key, "value": if e.tomb { Value::Null } else { e.value.clone() }, "seq": e.seq, "by": e.by_user});
    }
    if e.tomb {
        json!({"op": "del", "id": e.key, "seq": e.seq, "by": e.by_user, "at": e.at})
    } else {
        json!({"op": "set", "id": e.key, "value": e.value, "seq": e.seq, "by": e.by_user, "at": e.at})
    }
}

// Keep a deletion marker outside the room, so dropping all its rows cannot make it look like an
// empty backup. Only a hash of the address and an opaque id survive. Never mint an id on creation:
// a backup taken before the first write must accept recovery of that write.
fn generation_key(key: &CollabRoomKey) -> String {
    let address = json!([key.org_id, key.scope_kind, key.scope_id, key.app_id, key.room]);
    format!("collab.generation.{}", super::hash_token(&address.to_string()))
}

fn generation(tx: &mut dyn Tx, key: &CollabRoomKey) -> MiniResult<String> {
    if let Some(id) = tx.portal_setting(&generation_key(key))? { return Ok(id); }
    Ok(tx.collab_room_cursor(key)?.map(|(_, id)| id).unwrap_or_else(|| "initial".into()))
}

/// `GET …/{room}?since=<seq>`: the whole document, or (with a cursor the room still covers) the ops after it.
pub fn load(tx: &mut dyn Tx, user: &User, p: &RoomPath, since: Option<i64>) -> MiniResult<Value> {
    let (room, roles) = open(tx, user, p)?;
    let cursor = tx.collab_room_cursor(&room.key)?;
    let head = cursor.as_ref().map_or(0, |(head, _)| *head);
    let since = since.unwrap_or(0).max(0);
    let mut out = json!({"v": 1, "room": room.key.room, "head": head, "role": perm::collab_role(&roles), "capabilities": capabilities(&roles)});
    out["roomGeneration"] = json!(generation(tx, &room.key)?);
    // A cursor ahead of the head belongs to a room that was dropped since: the caller gets the document again.
    // A guest change can hide or reveal an unchanged step. Refresh all three
    // entries together so a delta cannot leave the previous audience's view.
    let walkthrough = walkthrough_room(p);
    if since > 0 && since <= head && (!walkthrough || since == head) {
        let ops: Vec<Value> = tx.collab_entries_since(&room.key, since)?.iter().map(wire_op).collect();
        out["since"] = json!(since);
        out["ops"] = json!(ops);
        return Ok(out);
    }
    let (mut entries, mut arrangement) = (Map::new(), Map::new());
    for e in tx.collab_entries_since(&room.key, 0)? {
        let v = entry_json(&e);
        if e.ns == "a" { arrangement.insert(e.key, v) } else { entries.insert(e.key, v) };
    }
    if walkthrough && entries.get("step").is_some_and(|step| step["by"] != user.id) {
        let author = &entries["step"]["by"];
        let invited = entries.get("meta").is_some_and(|m| m["by"] == *author && m.get("value").is_some())
            && entries.get("access").is_some_and(|a| a["by"] == *author
                && a["value"]["guests"].as_array().is_some_and(|guests| guests.iter().any(|g| g["id"] == user.id)));
        if !invited { entries.remove("step"); }
    }
    out["entries"] = Value::Object(entries);
    out["arrangement"] = Value::Object(arrangement);
    Ok(out)
}

enum Op {
    Set { id: String, value: Value, if_seq: Option<Value>, base: Option<Value> },
    Del { id: String, if_seq: Option<Value> },
    Arr { key: String, value: Value, if_seq: Option<Value> },
}

fn parse_op(v: &Value) -> Option<Op> {
    let text = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| valid_id(s)).map(String::from);
    let if_seq = v.get("ifSeq").filter(|x| !x.is_null()).cloned();
    // A distinct op tag makes older portals reject a replay instead of ignoring its condition.
    let tag = v.get("op")?.as_str()?;
    let kind = if tag == "restore" {
        let original = v.get("restoreOp")?.as_str()?;
        if if_seq.is_none() || v.get("base").is_some() {
            return None;
        }
        original
    } else {
        tag
    };
    match kind {
        "set" => Some(Op::Set { id: text("id")?, value: v.get("value")?.clone(), if_seq, base:v.get("base").cloned() }),
        "del" => Some(Op::Del { id: text("id")?, if_seq }),
        "arr" => Some(Op::Arr {
            key: text("key")?,
            value: v.get("value").cloned().unwrap_or(Value::Null),
            if_seq: if tag == "restore" { if_seq } else { None },
        }),
        _ => None,
    }
}

/// `POST …/{room}/ops`: applies the ops in order. Returns the answer and, when something was applied, the
/// `collab.ops` event to publish once the transaction has committed.
///
/// Permission and size are checked for the whole request before anything is applied (`403` / [`is_too_large`]).
/// After that each op stands alone: a malformed one or a failed `ifSeq` lands in `rejected`, the rest apply.
pub fn send(tx: &mut dyn Tx, user: &User, p: &RoomPath, input: OpsIn) -> MiniResult<(Value, Option<CollabDraft>)> {
    send_inner(tx, user, p, input, false)
}

fn send_inner(tx: &mut dyn Tx, user: &User, p: &RoomPath, input: OpsIn, closing_workshop: bool) -> MiniResult<(Value, Option<CollabDraft>)> {
    send_with_limit(tx, user, p, input, closing_workshop, MAX_OPS_PER_REQUEST)
}

/// Check and write the initial brief under one store write transaction. Do not use this endpoint for ordinary edits.
pub fn initialize_notes_brief(
    tx: &mut dyn Tx,
    user: &User,
    p: &RoomPath,
    input: NotesBriefInitializeIn,
) -> MiniResult<(Value, Option<CollabDraft>)> {
    if p.app_id != "dev.mini.notes" || p.room != "notes.brief" || !matches!(p.scope_kind.as_str(), "project" | "workspace") {
        return Err(MiniError::not_found("Notes brief route not found."));
    }
    let (room, roles) = open(tx, user, p)?;
    if !perm::allowed(&roles, Perm::WriteCollab) {
        return Err(MiniError::forbidden("You have read-only access to this brief."));
    }
    if tx.collab_room_head(&room.key)?.unwrap_or(0) != 0 {
        return Err(super::conflict("This brief already exists. Open it before sharing any text.")
            .with_detail(json!({"code": "notes_brief_initialized"})));
    }

    const MAX_SECTIONS: usize = 100;
    if input.sections.is_empty() || input.sections.len() > MAX_SECTIONS {
        return Err(MiniError::invalid("A brief must have between 1 and 100 sections."));
    }
    let mut ids = std::collections::BTreeSet::new();
    let mut order = Vec::with_capacity(input.sections.len());
    let mut ops = Vec::with_capacity(input.sections.len() + 1);
    for section in input.sections {
        if !valid_id(&section.id) || !ids.insert(section.id.clone()) {
            return Err(MiniError::invalid("Brief section IDs must be valid and distinct."));
        }
        if section.heading.encode_utf16().count() > 200 || section.body.encode_utf16().count() > 200_000
            || (section.heading.trim().is_empty() && section.body.trim().is_empty())
        {
            return Err(MiniError::invalid("One of the brief sections is empty or exceeds the Notes limits."));
        }
        order.push(section.id.clone());
        ops.push(json!({
            "op": "set", "id": section.id, "ifSeq": 0,
            "value": {"id": section.id, "heading": section.heading, "body": section.body}
        }));
    }
    if perm::allowed(&roles, Perm::ArrangeCollab) {
        ops.push(json!({"op": "arr", "key": "order", "value": order}));
    }
    let count = ops.len();
    let (answer, event) = send_with_limit(tx, user, p, OpsIn { ops, session: input.session }, false, MAX_SECTIONS + 1)?;
    if answer["applied"].as_array().map(Vec::len) != Some(count) {
        // An error rolls back the complete transaction, including any applied prefix.
        return Err(super::conflict("The first brief could not be recorded. No sections were added."));
    }
    Ok((answer, event))
}

fn send_with_limit(
    tx: &mut dyn Tx,
    user: &User,
    p: &RoomPath,
    input: OpsIn,
    closing_workshop: bool,
    max_ops: usize,
) -> MiniResult<(Value, Option<CollabDraft>)> {
    let (room, roles) = open(tx, user, p)?;
    // Check before merging or returning a conflict containing the stored page.
    let walkthrough = walkthrough_room(p);
    if walkthrough {
        let owner = match tx.collab_entry(&room.key, "e", "meta")? {
            Some(meta) => Some(meta),
            None => tx.collab_entry(&room.key, "e", "step")?,
        };
        if owner.is_some_and(|row| row.by_user != user.id) {
            return Err(MiniError::forbidden("Only the presenter can change this walkthrough."));
        }
    }
    let ops: Vec<Option<Op>> = input.ops.iter().map(parse_op).collect();
    let arranges = ops.iter().flatten().any(|o| matches!(o, Op::Arr { .. }));
    let writes = ops.iter().flatten().any(|o| !matches!(o, Op::Arr { .. }));
    let (can_write, can_arrange) = (perm::allowed(&roles, Perm::WriteCollab), perm::allowed(&roles, Perm::ArrangeCollab));
    if (!can_write && !can_arrange) || (writes && !can_write) || (arranges && !can_arrange) {
        return Err(MiniError::forbidden("You have read-only access to this room.")
            .with_detail(json!({"code": "collab_forbidden", "role": perm::collab_role(&roles)})));
    }
    if ops.len() > max_ops {
        return Err(too_large(
            format!("Send at most {max_ops} changes at a time."),
            json!({"ops": ops.len(), "maxOps": max_ops}),
        ));
    }
    for (i, op) in ops.iter().enumerate() {
        let (Some(Op::Set { value, .. }) | Some(Op::Arr { value, .. })) = op else { continue };
        let bytes = value.to_string().len();
        if bytes > MAX_ENTRY_BYTES {
            return Err(too_large(
                format!("One entry can hold at most {} KB.", MAX_ENTRY_BYTES / 1024),
                json!({"i": i, "bytes": bytes, "maxBytes": MAX_ENTRY_BYTES}),
            ));
        }
    }

    let now = now_ms();
    let room_generation = generation(tx, &room.key)?;
    let mut head = tx.collab_room_head(&room.key)?;
    let (mut applied, mut rejected, mut numbered) = (Vec::new(), Vec::new(), Vec::new());
    let (mut batch_delta_count, mut batch_delta_bytes) = (0i64, 0i64);
    for (i, op) in ops.into_iter().enumerate() {
        let Some(op) = op else {
            rejected.push(json!({"i": i, "code": "invalid"}));
            continue;
        };
        // Read and check in the write transaction. The room may have been deleted since GET.
        let raw = &input.ops[i];
        let guarded = raw["op"] == "restore" || raw.get("roomGeneration").is_some();
        if guarded && raw["roomGeneration"].as_str() != Some(room_generation.as_str()) {
            let code = if raw["op"] == "restore" { "room_changed" } else { "room_replaced" };
            rejected.push(json!({"i": i, "code": code}));
            continue;
        }
        let (ns, key, mut value, tomb, if_seq, base) = match op {
            Op::Set { id, value, if_seq, base } => ("e", id, value, false, if_seq, base),
            Op::Del { id, if_seq } => ("e", id, Value::Null, true, if_seq, None),
            Op::Arr { key, value, if_seq } => {
                let tomb = value.is_null();
                ("a", key, value, tomb, if_seq, None)
            }
        };
        let original_value = value.clone();
        let previous = tx.collab_entry(&room.key, ns, &key)?;
        let live = previous.as_ref().filter(|row| !row.tomb);
        // A restore must see the exact row from GET. A new tombstone is a concurrent deletion, even
        // if the backup contained no live row. Ordinary creates still treat tombstones as absent.
        let observed = if raw["op"] == "restore" { previous.as_ref() } else { live };
        let seq_changed = if_seq.is_some_and(|expected| expected.as_i64() != Some(observed.map_or(0, |row| row.seq)));
        // An edit's base can predate its ifSeq. Check the value the edit actually started from too.
        let base_changed = base.as_ref().is_some_and(|base| live.map(|row| &row.value) != Some(base));
        if seq_changed || base_changed {
            let merged = base.as_ref().zip(live).and_then(|(base, row)| collab_merge::merge(base, &value, &row.value));
            if let Some(merged) = merged {
                if merged.to_string().len() > MAX_ENTRY_BYTES {
                    return Err(too_large("Merged entry is too large.", json!({"i": i})));
                }
                value = merged;
            } else {
                let mut r = json!({"i": i, "code": "conflict"});
                if let Some(row) = &previous {
                    r["current"] = entry_json(row);
                }
                rejected.push(r);
                continue;
            }
        }
        if !closing_workshop && collab_workshop::is_workshop_room(p) && ns == "e" &&
            !collab_workshop::allows_unsealed_write(user, &key, live, &value, tomb)
        {
            rejected.push(json!({"i": i, "code": "conflict"}));
            continue;
        }
        let seq = match head {
            Some(h) => h + 1,
            None => {
                tx.collab_room_create(&room.key, now)?;
                tx.put_portal_setting(&generation_key(&room.key), &room_generation)?;
                1
            }
        };
        head = Some(seq);
        let old_live = previous.as_ref().is_some_and(|r| !r.tomb);
        let prev_bytes = previous
            .as_ref()
            .filter(|r| !r.tomb)
            .map_or(0, |r| (r.value.to_string().len() + r.field_versions.to_string().len()) as i64);
        let field_versions = collab_merge::versions(previous.as_ref(), &value, seq);
        let val_json = serde_json::to_string(&value).unwrap_or_else(|_| "null".into());
        let fv_json = serde_json::to_string(&field_versions).unwrap_or_else(|_| "{}".into());
        let new_bytes = (val_json.len() + fv_json.len()) as i64;
        let new_live = !tomb;
        batch_delta_count += (new_live as i64) - (old_live as i64);
        batch_delta_bytes += (if new_live { new_bytes } else { 0 }) - (if old_live { prev_bytes } else { 0 });
        let row = CollabEntryRow { ns: ns.into(), key, value, seq, by_user: user.id.clone(), at: now, tomb, field_versions };
        tx.collab_put_entry_raw(&room.key, &row, &val_json, &fv_json)?;
        // `at` is the portal's clock: after a restore the writer compares it with the restored entry's `at` (same clock)
        // to tell a write of its own the backup lost from a newer one by someone else.
        let mut receipt = json!({"i": i, "seq": seq, "at": now});
        if row.value != original_value { receipt["value"] = row.value.clone(); }
        applied.push(receipt);
        numbered.push(wire_op(&row));
    }
    let head = head.unwrap_or(0);
    let answer = json!({"head": head, "applied": applied, "rejected": rejected, "roomGeneration": room_generation});
    if numbered.is_empty() {
        return Ok((answer, None));
    }
    let (count, bytes) = tx.collab_room_finish_batch(&room.key, head, batch_delta_count, batch_delta_bytes)?;
    if head % 64 == 0 || numbered.iter().any(|op| op["op"] == "del" || (op["op"] == "arr" && op["value"].is_null())) {
        tx.collab_purge_tombstones(&room.key, now - TOMBSTONE_MS)?;
    }
    if count > MAX_ROOM_ENTRIES || bytes > MAX_ROOM_BYTES {
        // The error rolls the whole request back.
        return Err(too_large(
            format!("This room is full ({MAX_ROOM_ENTRIES} entries, {} MB).", MAX_ROOM_BYTES / (1024 * 1024)),
            json!({"entries": count, "bytes": bytes, "maxEntries": MAX_ROOM_ENTRIES, "maxRoomBytes": MAX_ROOM_BYTES}),
        ));
    }
    let session = input.session.filter(|s| valid_id(s)).unwrap_or_default();
    let mut data = json!({"head": head, "roomGeneration": room_generation, "session": session, "ops": numbered});
    // Scope-wide notifications also reach uninvited members and replay readers.
    if walkthrough || data.to_string().len() > INLINE_OPS_BYTES {
        data = json!({"head": head, "roomGeneration": room_generation, "session": session});
    }
    Ok((answer, Some(room.draft(user, data))))
}

fn walkthrough_room(p: &RoomPath) -> bool {
    p.app_id == "dev.mini.browser" && p.room.starts_with("walkthrough-")
}

pub fn is_browser_walkthrough(p: &RoomPath) -> bool {
    p.scope_kind == "project" && walkthrough_room(p)
}

fn walkthrough_changed() -> MiniError {
    super::conflict("This walkthrough changed. Check it again before continuing.")
        .with_detail(json!({"code": "walkthrough_changed"}))
}

fn checked_walkthrough(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, fence: WalkthroughFence, epoch: i64,
) -> MiniResult<(Room, CollabEntryRow)> {
    if !is_browser_walkthrough(p) {
        return Err(MiniError::not_found("Walkthrough not found."));
    }
    if fence.started < 0 || fence.expected_head <= 0 {
        return Err(MiniError::invalid("Check the current walkthrough first."));
    }
    let (room, roles) = open(tx, user, p)?;
    if !perm::allowed(&roles, Perm::WriteCollab) {
        return Err(MiniError::forbidden("You have read-only access to this walkthrough."));
    }
    let meta = tx.collab_entry(&room.key, "e", "meta")?.filter(|row| !row.tomb).ok_or_else(walkthrough_changed)?;
    if meta.by_user != user.id {
        return Err(MiniError::forbidden("Only the original presenter can change this walkthrough."));
    }
    if fence.expected_epoch != epoch || tx.collab_room_head(&room.key)? != Some(fence.expected_head)
        || meta.value.get("started").and_then(Value::as_i64) != Some(fence.started)
        || !meta.value.get("title").and_then(Value::as_str).is_some_and(|title| title.encode_utf16().count() <= 200)
        || meta.value.get("ended").is_some()
    {
        return Err(walkthrough_changed());
    }
    Ok((room, meta))
}

/// End the original active walkthrough in the same write transaction as the scope, author and revision checks.
pub fn end_walkthrough(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, input: WalkthroughEndIn, epoch: i64,
) -> MiniResult<(Value, Option<CollabDraft>)> {
    let (_, meta) = checked_walkthrough(tx, user, p, WalkthroughFence {
        expected_epoch: input.expected_epoch, expected_head: input.expected_head, started: input.started,
    }, epoch)?;
    let mut ended = meta.value;
    ended["ended"] = json!(now_ms().max(input.started));
    send(tx, user, p, OpsIn {
        ops: vec![json!({"op": "set", "id": "meta", "ifSeq": meta.seq, "value": ended})],
        session: input.session,
    })
}

// The same known credential-key contract as Browser's shareableUrl(). Unlike Browser's review sanitizer, the
// server rejects addresses that still contain them: it must not silently publish a different page from the review.
fn walkthrough_secret_key(key: &str) -> bool {
    matches!(key.to_ascii_lowercase().as_str(), "access_token" | "id_token" | "refresh_token" | "token"
        | "auth" | "authorization" | "session" | "sessionid" | "sid" | "password" | "passwd" | "pwd"
        | "secret" | "api_key" | "apikey" | "key" | "code" | "signature" | "sig" | "x-amz-signature"
        | "x-amz-credential" | "x-amz-security-token")
}

fn verify_walkthrough_share(input: &WalkthroughShareIn) -> MiniResult<()> {
    let invalid = || MiniError::invalid("Share a reviewed HTTP or HTTPS address without credentials.");
    if input.url.encode_utf16().count() > 2048 {
        return Err(invalid());
    }
    let address = url::Url::parse(&input.url).map_err(|_| invalid())?;
    if address.as_str() != input.url || !matches!(address.scheme(), "http" | "https")
        || address.host_str().is_none() || !address.username().is_empty() || address.password().is_some()
        || address.query_pairs().any(|(key, _)| walkthrough_secret_key(&key))
        || address.fragment().is_some_and(|fragment| fragment.contains('=') &&
            url::form_urlencoded::parse(fragment.as_bytes()).any(|(key, _)| walkthrough_secret_key(&key)))
    {
        return Err(invalid());
    }
    if input.title.trim().is_empty() || input.title.encode_utf16().count() > 200
        || input.highlight.as_ref().is_some_and(|v| v.trim().is_empty() || v.encode_utf16().count() > 280)
    {
        return Err(MiniError::invalid("The reviewed title or highlight is outside the walkthrough limits."));
    }
    Ok(())
}

const WALKTHROUGH_SHARE_RECEIPT_MS: i64 = 86_400_000;

fn valid_walkthrough_share_operation(operation: &str) -> bool {
    (16..=80).contains(&operation.len())
        && operation.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

fn walkthrough_share_receipt_json(operation: &str, r: &WalkthroughShareReceipt) -> Value {
    json!({"operationId": operation, "started": r.started, "expectedEpoch": r.epoch,
        "head": r.revision, "stepSeq": r.step, "expiresAt": r.expires_at})
}

fn walkthrough_receipt_missing() -> MiniError {
    MiniError::not_found("Walkthrough share receipt not found.")
}

fn walkthrough_receipt_room(
    tx: &mut dyn Tx, user: &User, p: &RoomPath,
) -> MiniResult<(Room, CollabEntryRow)> {
    if !is_browser_walkthrough(p) {
        return Err(walkthrough_receipt_missing());
    }
    let (room, roles) = open(tx, user, p)?;
    if !perm::allowed(&roles, Perm::WriteCollab) {
        return Err(walkthrough_receipt_missing());
    }
    let meta = tx.collab_entry(&room.key, "e", "meta")?
        .filter(|meta| !meta.tomb && meta.by_user == user.id).ok_or_else(walkthrough_receipt_missing)?;
    Ok((room, meta))
}

/// Check a historical acknowledgement without opening a writable room or exposing shared page data.
pub fn read_walkthrough_share_receipt(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, q: WalkthroughShareReceiptQuery, epoch: i64,
) -> MiniResult<Value> {
    match (q.operation_id.as_deref(), q.probe) {
        (Some(operation), None) if valid_walkthrough_share_operation(operation) => {
            let (room, meta) = walkthrough_receipt_room(tx, user, p)?;
            let receipt = tx.walkthrough_share_receipt(&room.key, &user.id, operation)?
                .filter(|r| r.expires_at > now_ms() && meta.value.get("started").and_then(Value::as_i64) == Some(r.started))
                .ok_or_else(walkthrough_receipt_missing)?;
            if tx.collab_room_head(&room.key)?.is_none_or(|head| head < receipt.revision) {
                return Err(walkthrough_receipt_missing());
            }
            Ok(walkthrough_share_receipt_json(operation, &receipt))
        }
        (None, Some(1)) => {
            // A positive response through the real receipt path proves both Host routing and Portal support.
            let (room, meta) = walkthrough_receipt_room(tx, user, p)?;
            let started = meta.value.get("started").and_then(Value::as_i64)
                .filter(|n| *n >= 0 && meta.value.get("ended").is_none()).ok_or_else(walkthrough_receipt_missing)?;
            let head = tx.collab_room_head(&room.key)?.filter(|head| *head > 0).ok_or_else(walkthrough_receipt_missing)?;
            Ok(json!({"walkthroughShareReceiptVersion": 1, "started": started, "expectedEpoch": epoch, "head": head}))
        }
        _ => Err(MiniError::invalid("Use a walkthrough share operation id or a capability probe, not both.")),
    }
}

/// Publish the next explicitly reviewed page. The server computes its sequence, and never creates or reopens a room.
pub fn share_walkthrough(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, input: WalkthroughShareIn, epoch: i64,
) -> MiniResult<(Value, Option<CollabDraft>)> {
    let (room, _) = checked_walkthrough(tx, user, p, WalkthroughFence {
        expected_epoch: input.expected_epoch, expected_head: input.expected_head, started: input.started,
    }, epoch)?;
    verify_walkthrough_share(&input)?;
    let decided_at = now_ms();
    let operation = input.operation_id.as_deref();
    if let Some(id) = operation {
        if !valid_walkthrough_share_operation(id) {
            return Err(MiniError::invalid("Enter a valid walkthrough share operation id."));
        }
        if tx.walkthrough_share_receipt(&room.key, &user.id, id)?.is_some_and(|r| r.expires_at > decided_at) {
            return Err(super::conflict("This share operation was already recorded. Check its receipt."));
        }
    }
    let (previous_revision, seq) = match tx.collab_entry(&room.key, "e", "step")? {
        None => (0, 1),
        Some(previous) if !previous.tomb && previous.by_user == user.id => {
            let seq = previous.value.get("seq").and_then(Value::as_i64)
                .filter(|seq| (1..9_007_199_254_740_991).contains(seq))
                .ok_or_else(walkthrough_changed)?;
            (previous.seq, seq + 1)
        }
        Some(_) => return Err(walkthrough_changed()),
    };
    let mut step = json!({"seq": seq, "url": input.url, "title": input.title, "at": now_ms()});
    if let Some(highlight) = input.highlight {
        step["highlight"] = json!(highlight);
    }
    let (mut answer, event) = send(tx, user, p, OpsIn {
        ops: vec![json!({"op": "set", "id": "step", "ifSeq": previous_revision, "value": step})],
        session: input.session,
    })?;
    if event.is_some() {
        answer["stepSeq"] = json!(seq);
        if let Some(id) = operation {
            let receipt = WalkthroughShareReceipt { started: input.started, epoch, revision: input.expected_head + 1,
                step: seq, expires_at: decided_at + WALKTHROUGH_SHARE_RECEIPT_MS };
            tx.insert_walkthrough_share_receipt(&room.key, &user.id, id, &receipt, decided_at)?;
            answer["shareReceipt"] = walkthrough_share_receipt_json(id, &receipt);
        }
    }
    Ok((answer, event))
}

/// Read only the original presenter's valid audience. No access row is normal before their first invitation.
fn walkthrough_audience(tx: &mut dyn Tx, room: &Room, actor: &User) -> MiniResult<(i64, Value)> {
    let Some(access) = tx.collab_entry(&room.key, "e", "access")? else {
        return Ok((0, json!({"guests": []})));
    };
    if access.tomb || access.by_user != actor.id {
        return Err(walkthrough_changed());
    }
    let guests = access.value.get("guests").and_then(Value::as_array).filter(|guests| guests.len() <= 32)
        .ok_or_else(walkthrough_changed)?;
    let mut seen = std::collections::HashSet::new();
    for guest in guests {
        let id = guest.get("id").and_then(Value::as_str).filter(|id| !id.is_empty() && id.encode_utf16().count() <= 128)
            .ok_or_else(walkthrough_changed)?;
        if !seen.insert(id) || !guest.get("name").and_then(Value::as_str).is_some_and(|name| name.encode_utf16().count() <= 200) {
            return Err(walkthrough_changed());
        }
    }
    Ok((access.seq, access.value))
}

fn write_walkthrough_audience(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, revision: i64, value: Value, session: Option<String>,
) -> MiniResult<(Value, Option<CollabDraft>)> {
    send(tx, user, p, OpsIn {
        ops: vec![json!({"op": "set", "id": "access", "ifSeq": revision, "value": value})],
        session,
    })
}

fn possible_walkthrough_guest(tx: &mut dyn Tx, room: &Room, presenter: &User, id: &str) -> MiniResult<Option<User>> {
    if id == presenter.id || id.is_empty() || id.encode_utf16().count() > 128
        || !tx.org_member(&room.key.org_id, id)?.is_some_and(|member| member.status == MemberStatus::Active)
    {
        return Ok(None);
    }
    let Some(guest) = tx.user_by_id(id)? else { return Ok(None) };
    if guest.name.encode_utf16().count() > 200 || !perm::can(tx, &guest, Perm::ReadCollab, &room.target)? {
        return Ok(None);
    }
    Ok(Some(guest))
}

/// Read-only, bounded search over this workspace/project's explicit members, not the organization directory.
pub fn walkthrough_invite_candidates(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, input: WalkthroughInviteCandidatesIn, epoch: i64,
) -> MiniResult<Value> {
    let query = input.query.trim();
    if !(2..=80).contains(&query.encode_utf16().count()) {
        return Err(MiniError::invalid("Enter 2 to 80 characters of the teammate's name or ID."));
    }
    let (room, _) = checked_walkthrough(tx, user, p, WalkthroughFence {
        expected_epoch: input.expected_epoch, expected_head: input.expected_head, started: input.started,
    }, epoch)?;
    let (_, audience) = walkthrough_audience(tx, &room, user)?;
    let invited = audience["guests"].as_array().ok_or_else(walkthrough_changed)?;
    let query_folded = query.to_lowercase();
    let project = room.project_id.as_deref().ok_or_else(walkthrough_changed)?;
    let mut rows = tx.scope_members(MemberScope::Workspace, &room.workspace_id)?;
    rows.extend(tx.scope_members(MemberScope::Project, project)?);
    rows.retain(|row| row.user_id != user.id && (row.user_id == query || row.name.to_lowercase().contains(&query_folded)));
    rows.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then_with(|| a.user_id.cmp(&b.user_id)));

    const LIMIT: usize = 20;
    let mut candidates = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for row in rows {
        if !seen.insert(row.user_id.clone()) || invited.iter().any(|guest| guest["id"].as_str() == Some(&row.user_id)) {
            continue;
        }
        if let Some(guest) = possible_walkthrough_guest(tx, &room, user, &row.user_id)? {
            if candidates.len() == LIMIT {
                return Ok(json!({"candidates": candidates, "moreMatches": true}));
            }
            candidates.push(json!({"id": guest.id, "name": guest.name}));
        }
    }
    Ok(json!({"candidates": candidates, "moreMatches": false}))
}

/// Invite one exact existing, still-eligible project teammate without sending an external notification.
pub fn invite_walkthrough_guest(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, input: WalkthroughInviteIn, epoch: i64,
) -> MiniResult<(Value, Option<CollabDraft>)> {
    let (room, _) = checked_walkthrough(tx, user, p, WalkthroughFence {
        expected_epoch: input.expected_epoch, expected_head: input.expected_head, started: input.started,
    }, epoch)?;
    let guest = possible_walkthrough_guest(tx, &room, user, &input.guest_id)?
        .ok_or_else(|| MiniError::not_found("No eligible project teammate matches that selection."))?;
    let (revision, mut value) = walkthrough_audience(tx, &room, user)?;
    let guests = value["guests"].as_array_mut().ok_or_else(walkthrough_changed)?;
    if guests.iter().any(|p| p["id"] == guest.id) {
        return Err(walkthrough_changed());
    }
    if guests.len() >= 32 {
        return Err(MiniError::invalid("This walkthrough already has 32 invited guests."));
    }
    guests.push(json!({"id": guest.id, "name": guest.name}));
    write_walkthrough_audience(tx, user, p, revision, value, input.session)
}

/// Remove only the reviewed guest in the original presentation. Other guests and the shared step stay in place.
pub fn remove_walkthrough_guest(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, input: WalkthroughRemoveGuestIn, epoch: i64,
) -> MiniResult<(Value, Option<CollabDraft>)> {
    if input.guest_id.is_empty() || input.guest_id.encode_utf16().count() > 128 {
        return Err(MiniError::invalid("Choose the exact invited teammate."));
    }
    let (room, _) = checked_walkthrough(tx, user, p, WalkthroughFence {
        expected_epoch: input.expected_epoch, expected_head: input.expected_head, started: input.started,
    }, epoch)?;
    let (revision, mut value) = walkthrough_audience(tx, &room, user)?;
    let guests = value["guests"].as_array_mut().ok_or_else(walkthrough_changed)?;
    let remove = guests.iter().position(|guest| guest["id"] == input.guest_id).ok_or_else(walkthrough_changed)?;
    guests.remove(remove);
    write_walkthrough_audience(tx, user, p, revision, value, input.session)
}

/// Presence for a deliberately reattached presenter. The caller cannot add peer or live fields.
pub fn walkthrough_presence(
    tx: &mut dyn Tx, user: &User, p: &RoomPath, input: WalkthroughPresenceIn, epoch: i64,
) -> MiniResult<CollabDraft> {
    checked_walkthrough(tx, user, p, WalkthroughFence {
        expected_epoch: input.expected_epoch, expected_head: input.expected_head, started: input.started,
    }, epoch)?;
    presence(tx, user, p, json!({"session":input.session, "bye":input.bye}))
}

fn build_presence_draft(
    org_id: String,
    workspace_id: String,
    project_id: Option<String>,
    p: &RoomPath,
    user: &User,
    collab_role: &'static str,
    body: Value,
) -> MiniResult<CollabDraft> {
    let Value::Object(mut peer) = body else {
        return Err(MiniError::invalid("Presence must be an object."));
    };
    let Some(session) = peer.get("session").and_then(Value::as_str).filter(|s| valid_id(s)).map(String::from) else {
        return Err(MiniError::invalid("Presence needs a session."));
    };
    let bye = peer.remove("bye") == Some(Value::Bool(true));
    // `live`: what an app shares while it lasts (an in-flight drag). Relayed like the rest, never stored.
    match peer.get("live") {
        None | Some(Value::Object(_)) => {}
        Some(Value::Null) => {
            peer.remove("live");
        }
        Some(_) => return Err(MiniError::invalid("Presence live must be an object.")),
    }
    peer.insert("id".into(), json!(user.id));
    peer.insert("name".into(), json!(user.name));
    peer.insert("role".into(), json!(collab_role));
    if !peer.get("at").is_some_and(Value::is_number) {
        peer.insert("at".into(), json!(now_ms()));
    }
    let peer = Value::Object(peer);
    let bytes = peer.to_string().len();
    if bytes > MAX_PRESENCE_BYTES {
        return Err(too_large("Presence is too large.", json!({"bytes": bytes, "maxBytes": MAX_PRESENCE_BYTES})));
    }
    let mut data = json!({"session": session, "peer": peer});
    if bye {
        data["bye"] = json!(true);
    }
    Ok(CollabDraft {
        org_id,
        actor_id: user.id.clone(),
        workspace_id,
        project_id,
        target_id: format!("{}/{}", p.app_id, p.room),
        data,
    })
}

/// `POST …/{room}/presence`: a heartbeat for the open streams. Nothing is stored or audited. Who the peer is
/// (id, name, role) comes from the caller's token, not from the body.
pub fn presence(tx: &mut dyn Tx, user: &User, p: &RoomPath, body: Value) -> MiniResult<CollabDraft> {
    let (room, roles) = open(tx, user, p)?;
    build_presence_draft(
        room.key.org_id,
        room.workspace_id,
        room.project_id,
        p,
        user,
        perm::collab_role(&roles),
        body,
    )
}

/// Cached zero-SQLite fast path for `POST …/{room}/presence` heartbeats (invalidated instantaneously on any
/// org/workspace/project permission change for this user).
pub async fn presence_fast(
    store: &crate::store::Store,
    user: &User,
    p: &RoomPath,
    body: Value,
) -> MiniResult<CollabDraft> {
    if !valid_app_id(&p.app_id) {
        return Err(MiniError::invalid("Enter a valid app id."));
    }
    if !valid_room(&p.room) {
        return Err(MiniError::invalid("Room names are 1 to 64 lower-case letters, digits, '.', '_' or '-'."));
    }
    if let Some(cached) = store.get_presence_access(&p.org, &p.scope_kind, &p.scope_id, &user.id) {
        return build_presence_draft(
            cached.org_id.to_string(),
            cached.workspace_id.to_string(),
            cached.project_id.as_deref().map(String::from),
            p,
            user,
            cached.collab_role,
            body,
        );
    }
    let pver = store.perm_version();
    let uver = store.user_perm_version(&user.id);
    let (u, p_owned) = (user.clone(), p.clone());
    let (org_id, ws_id, proj_id, role) = store
        .read(move |tx| {
            let (room, roles) = open(tx, &u, &p_owned)?;
            Ok((room.key.org_id, room.workspace_id, room.project_id, perm::collab_role(&roles)))
        })
        .await?;
    store.put_presence_access(
        &p.org,
        &p.scope_kind,
        &p.scope_id,
        &user.id,
        crate::store::CachedCollabPresenceAccess {
            org_id: org_id.as_str().into(),
            workspace_id: ws_id.as_str().into(),
            project_id: proj_id.as_deref().map(Into::into),
            collab_role: role,
            perm_ver: pver,
            user_perm_ver: uver,
        },
    );
    build_presence_draft(org_id, ws_id, proj_id, p, user, role, body)
}

/// `DELETE …/{room}`: drops the room and everything in it (owner, admin or manager of the scope).
pub fn delete(tx: &mut dyn Tx, user: &User, p: &RoomPath) -> MiniResult<(Value, Option<CollabDraft>)> {
    let (room, _) = open(tx, user, p)?;
    perm::require(tx, user, Perm::ManageCollab, &room.target)?;
    let deleted = tx.collab_delete_room(&room.key)?;
    // Even an empty room may have an interrupted recovery waiting on a device.
    tx.put_portal_setting(&generation_key(&room.key), &mini_contract::new_id("room"))?;
    if deleted {
        audit(
            tx,
            Some(&room.key.org_id),
            Some(user),
            "collab.room.delete",
            "collab",
            &format!("{}/{}", room.key.app_id, room.key.room),
            json!({"workspaceId": room.workspace_id, "projectId": room.project_id, "appId": room.key.app_id, "room": room.key.room}),
        )?;
    }
    // A recreated room can reuse the old sequence numbers. Readers need a full snapshot.
    let event = deleted.then(|| room.draft(user, json!({"deleted": true, "head": 0})));
    Ok((json!({"ok": true, "deleted": deleted}), event))
}

// Prompt 3420: test-only evidence for a read transaction, not an exported claim API.
#[cfg(test)]
mod canvas_review_preview_tests {
    use super::*;
    use crate::collaboration_tests::common::{crew, start, Crew, TestPortal};
    use mini_contract::ErrorCode;
    use serde::Serialize;
    use std::{sync::mpsc::sync_channel, time::Duration};

    const THREAD: &str = "t:previewabc1";
    const FRAME: &str = "preview:1";

    #[derive(Debug, PartialEq, Eq, Serialize)]
    struct Preview {
        org: String,
        project: String,
        canvas_generation: String,
        feedback_generation: String,
        thread: String,
        root_seq: i64,
        frame: String,
        kind_revision: i64,
    }

    fn path(org: &str, project: &str, room: &str) -> RoomPath {
        RoomPath { org: org.into(), scope_kind: "project".into(), scope_id: project.into(),
            app_id: "dev.mini.canvas".into(), room: room.into() }
    }

    fn frame_kind_revision(row: &CollabEntryRow) -> Option<i64> {
        if row.seq <= 0 || row.tomb || row.value["kind"] != "frame" {
            return None;
        }
        // Only a missing kind field uses the old row number. It is the value the existing
        // field merge backfills on the next edit. An invalid stored marker is not legacy.
        row.field_versions.as_object()?.get("kind").map_or(Some(row.seq), |value| {
            value.as_i64().filter(|&seq| seq > 0 && seq <= row.seq)
        })
    }

    fn preview_in_tx(
        tx: &mut dyn Tx, user: &User, org: &str, project: &str, thread: &str, frame: &str,
        after_root: impl FnOnce(),
    ) -> MiniResult<Option<Preview>> {
        let (board, _) = open(tx, user, &path(org, project, "canvas"))?;
        let (feedback, _) = open(tx, user, &path(org, project, "canvas-feedback"))?;
        let Some(root) = tx.collab_entry(&feedback.key, "e", thread)? else { return Ok(None) };
        if root.tomb || root.seq <= 0 || root.value["kind"] != "thread" ||
            root.value["frame"].as_str() != Some(frame) || !root.value.get("resolved").is_some_and(Value::is_null) {
            return Ok(None);
        }
        after_root(); // Only for the test that verifies the SQLite snapshot across both exact row reads.
        let Some(shape) = tx.collab_entry(&board.key, "e", frame)? else { return Ok(None) };
        let Some(kind_revision) = frame_kind_revision(&shape) else { return Ok(None) };
        Ok(Some(Preview {
            org: board.key.org_id.clone(), project: board.key.scope_id.clone(),
            canvas_generation: generation(tx, &board.key)?, feedback_generation: generation(tx, &feedback.key)?,
            thread: thread.into(), root_seq: root.seq, frame: frame.into(), kind_revision,
        }))
    }

    struct Fixture { p: TestPortal, c: Crew }

    impl Fixture {
        fn start() -> Self {
            let p = start();
            let c = crew(&p);
            let f = Self { p, c };
            assert_eq!(f.write("canvas", json!({"op":"set","id":FRAME,"ifSeq":0,"value":frame(20, "frame")})), 1);
            assert_eq!(f.write("canvas-feedback", json!({"op":"set","id":THREAD,"ifSeq":0,"value":f.root()})), 1);
            f
        }

        fn room(&self, name: &str) -> String {
            format!("/orgs/{}/collab/project/{}/dev.mini.canvas/{name}", self.c.w.org, self.c.w.project)
        }

        fn root(&self) -> Value {
            json!({"kind":"thread","frame":FRAME,"author":{"id":self.c.rahul_id,"name":"Rahul"},
                "text":"Synthetic note not part of a witness","created":100,"resolved":null})
        }

        fn write(&self, room: &str, operation: Value) -> i64 {
            let result = self.p.ok(self.p.post(
                &format!("{}/ops", self.room(room)), &self.c.rahul, json!({"ops":[operation]}),
            ));
            assert_eq!(result["rejected"], json!([]), "{result}");
            result["applied"][0]["seq"].as_i64().unwrap()
        }

        fn load(&self, room: &str) -> Value {
            self.p.ok(self.p.get(&self.room(room), &self.c.rahul))
        }

        fn read(&self, token: &str, org: &str, project: &str, candidate_frame: &str,
            after_root: impl FnOnce() + Send + 'static) -> MiniResult<Option<Preview>> {
            let (token, org, project, candidate_frame) =
                (token.to_owned(), org.to_owned(), project.to_owned(), candidate_frame.to_owned());
            self.p.rt.block_on(self.p.portal.as_ref().unwrap().state().store.read(move |tx| {
                let (caller, _) = crate::service::authenticate(tx, &token)?;
                preview_in_tx(tx, &caller.user, &org, &project, THREAD, &candidate_frame, after_root)
            }))
        }

        fn exact(&self) -> Option<Preview> {
            self.read(&self.c.rahul, &self.c.w.org, &self.c.w.project, FRAME, || {}).unwrap()
        }

        fn set_test_frame_metadata(&self, versions: Value) {
            let scope = path(&self.c.w.org, &self.c.w.project, "canvas");
            let token = self.c.rahul.clone();
            // Seed the old SQLite row shape that the field-version migration produced.
            self.p.rt.block_on(self.p.portal.as_ref().unwrap().state().store.write(move |tx| {
                let (caller, _) = crate::service::authenticate(tx, &token)?;
                let (room, _) = open(tx, &caller.user, &scope)?;
                let mut row = tx.collab_entry(&room.key, "e", FRAME)?.unwrap();
                row.field_versions = versions;
                tx.collab_put_entry(&room.key, &row)
            })).unwrap();
        }
    }

    fn frame(x: u32, kind: &str) -> Value {
        json!({"kind":kind,"parent":{"id":"root","pos":"V"},"x":x,"y":30,"w":320,"h":200,
            "rot":0,"fill":"neutral","stroke":"accent","text":"Synthetic frame title"})
    }

    #[test]
    fn canvas_review_preview_keeps_kind_revision_on_moves_and_retires_same_id_restore_and_recreation() {
        let f = Fixture::start();
        let original = f.exact().unwrap();
        assert_eq!(original.kind_revision, 1);
        let moved = f.write("canvas", json!({"op":"set","id":FRAME,"ifSeq":1,"base":frame(20, "frame"),"value":frame(55, "frame")}));
        let board = f.load("canvas");
        assert_eq!(board["entries"][FRAME]["seq"], moved);
        assert_eq!(board["entries"][FRAME]["fieldVersions"]["kind"], original.kind_revision);
        assert_eq!(f.exact().as_ref(), Some(&original));

        let dead = f.write("canvas", json!({"op":"del","id":FRAME,"ifSeq":moved}));
        assert!(f.exact().is_none());
        let restored_seq = f.write("canvas", json!({"op":"restore","restoreOp":"set","id":FRAME,"ifSeq":dead,
            "roomGeneration":original.canvas_generation,"value":frame(55,"frame")}));
        let restored = f.exact().unwrap();
        assert_eq!(restored.kind_revision, restored_seq);
        assert_eq!(restored.canvas_generation, original.canvas_generation);
        assert_eq!(restored.feedback_generation, original.feedback_generation);
        assert_eq!(restored.root_seq, original.root_seq);
        assert_ne!(restored, original);

        f.write("canvas", json!({"op":"del","id":FRAME,"ifSeq":restored_seq}));
        let recreated_seq = f.write("canvas", json!({"op":"set","id":FRAME,"ifSeq":0,"value":frame(55,"frame")}));
        let recreated = f.exact().unwrap();
        assert_eq!(recreated.kind_revision, recreated_seq);
        assert_eq!(recreated.canvas_generation, original.canvas_generation);
        assert_ne!(recreated, restored);
        let other_kind = f.write("canvas", json!({"op":"set","id":FRAME,"ifSeq":recreated_seq,"value":frame(55,"rect")}));
        assert!(f.exact().is_none());
        let same_kind = f.write("canvas", json!({"op":"set","id":FRAME,"ifSeq":other_kind,"value":frame(55,"frame")}));
        assert_eq!(f.exact().unwrap().kind_revision, same_kind);
        assert!(same_kind > recreated_seq);
    }

    #[test]
    fn canvas_review_preview_legacy_revision_matches_backfill_and_refuses_malformed_metadata() {
        let f = Fixture::start();
        let move_seq = f.write("canvas", json!({"op":"set","id":FRAME,"ifSeq":1,"value":frame(35,"frame")}));
        f.set_test_frame_metadata(json!({}));
        let before = f.exact().unwrap();
        assert_eq!(before.kind_revision, move_seq);
        let next_move = f.write("canvas", json!({"op":"set","id":FRAME,"ifSeq":move_seq,"value":frame(49,"frame")}));
        let board = f.load("canvas");
        assert_eq!(board["entries"][FRAME]["seq"], next_move);
        assert_eq!(board["entries"][FRAME]["fieldVersions"]["kind"], move_seq);
        assert_eq!(f.exact().as_ref(), Some(&before));
        for invalid in [json!({"kind":null}), json!({"kind":0}), json!({"kind":next_move + 1}), json!([])] {
            f.set_test_frame_metadata(invalid);
            assert!(f.exact().is_none(), "invalid metadata cannot name a current frame");
        }
    }

    #[test]
    fn canvas_review_preview_uses_one_authorized_read_snapshot_during_a_concurrent_frame_removal() {
        let f = Fixture::start();
        let old = f.exact().unwrap();
        let (root_read, wait_for_read) = sync_channel(0);
        let (frame_removed, wait_for_removal) = sync_channel(0);
        let got = std::thread::scope(|s| {
            let fixture = &f;
            let writer = s.spawn(move || {
                wait_for_read.recv_timeout(Duration::from_secs(5)).unwrap();
                assert_eq!(fixture.write("canvas", json!({"op":"del","id":FRAME,"ifSeq":1})), 2);
                frame_removed.send(()).unwrap();
            });
            let result = f.read(&f.c.rahul, &f.c.w.org, &f.c.w.project, FRAME, move || {
                root_read.send(()).unwrap();
                wait_for_removal.recv_timeout(Duration::from_secs(5)).unwrap();
            });
            writer.join().unwrap();
            result.unwrap()
        });
        assert_eq!(got.as_ref(), Some(&old), "the ongoing read must not combine snapshots");
        assert!(f.exact().is_none(), "a new read sees the committed frame removal");
    }

    #[test]
    fn canvas_review_preview_rechecks_role_scope_root_version_and_returns_only_evidence() {
        let f = Fixture::start();
        let (viewer, viewer_id) = f.p.join(&f.c.w.op, &f.c.w.org, "preview-reader@acme.test", "member", &[]);
        f.p.ok(f.p.put(&format!("/projects/{}/members", f.c.w.project), &f.c.w.op, json!({"members":[{"userId":viewer_id,"role":"viewer"}]})));
        let permitted = f.p.ok(f.p.get(&f.room("canvas-feedback"), &viewer));
        assert_eq!(permitted["role"], "viewer");
        assert_eq!(permitted["capabilities"]["canWrite"], false);
        let old = f.exact().unwrap();
        assert_eq!(f.read(&viewer, &f.c.w.org, &f.c.w.project, FRAME, || {}).unwrap().as_ref(), Some(&old));
        assert_eq!(serde_json::to_value(&old).unwrap(), json!({
            "org":f.c.w.org,"project":f.c.w.project,"canvas_generation":old.canvas_generation,"feedback_generation":old.feedback_generation,
            "thread":THREAD,"root_seq":1,"frame":FRAME,"kind_revision":1,
        }));
        assert!(f.read(&viewer, &f.c.w.org, &f.c.w.project, "preview:2", || {}).unwrap().is_none());
        assert_eq!(f.read(&f.c.outsider, &f.c.w.org, &f.c.w.project, FRAME, || {}).unwrap_err().code, ErrorCode::NotFound);
        let other_org = f.p.ok(f.p.post("/orgs", &f.c.w.op, json!({"name":"Other preview","slug":"other-preview"})));
        assert_eq!(f.read(&f.c.w.op, other_org["org"]["id"].as_str().unwrap(), &f.c.w.project, FRAME, || {}).unwrap_err().code, ErrorCode::NotFound);

        let mut done = f.root();
        done["resolved"] = json!({"by":{"id":f.c.rahul_id,"name":"Rahul"},"at":102});
        let closed = f.write("canvas-feedback", json!({"op":"set","id":THREAD,"ifSeq":1,"value":done}));
        assert!(f.exact().is_none());
        let reopened = f.write("canvas-feedback", json!({"op":"set","id":THREAD,"ifSeq":closed,"value":f.root()}));
        let new = f.exact().unwrap();
        assert_eq!(new.root_seq, reopened);
        assert_eq!(new.kind_revision, old.kind_revision);
        assert_ne!(new, old);
        f.p.ok(f.p.delete(&format!("/projects/{}/members/{viewer_id}", f.c.w.project), &f.c.w.op));
        assert_eq!(f.read(&viewer, &f.c.w.org, &f.c.w.project, FRAME, || {}).unwrap_err().code, ErrorCode::NotFound);
    }
}
