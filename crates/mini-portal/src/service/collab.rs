//! Collaborative rooms (docs/design/collaborative-sdk-and-accessibility.md § 4.2): an app's named shared document
//! inside a workspace or project.
//!
//! A room is a map of entries plus an arrangement map. Every applied op gets the next `seq` of the room's one
//! counter inside the transaction; for each key the higher `seq` wins, and a deleted entry stays as a tombstone
//! for [`TOMBSTONE_MS`] so a late write cannot bring it back unnoticed. Who may do what follows the scope:
//! anyone who can see it reads, guests and viewers never write (design § 2, D1 and D3).

#[path = "collab_merge.rs"]
mod collab_merge;

use super::orgs::{find_project, find_ws};
use super::{audit, find_org};
use crate::events::CollabDraft;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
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
    perm::require(tx, user, Perm::ReadCollab, &target)?;
    if scope_org != org.id {
        return Err(MiniError::not_found(if project_id.is_some() { "Project not found." } else { "Workspace not found." }));
    }
    if !valid_app_id(&p.app_id) {
        return Err(MiniError::invalid("Enter a valid app id."));
    }
    if !valid_room(&p.room) {
        return Err(MiniError::invalid("Room names are 1 to 64 lower-case letters, digits, '.', '_' or '-'."));
    }
    let roles = perm::resolve(tx, user, &target)?;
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

/// `GET …/{room}?since=<seq>`: the whole document, or (with a cursor the room still covers) the ops after it.
pub fn load(tx: &mut dyn Tx, user: &User, p: &RoomPath, since: Option<i64>) -> MiniResult<Value> {
    let (room, roles) = open(tx, user, p)?;
    let head = tx.collab_room_head(&room.key)?.unwrap_or(0);
    let since = since.unwrap_or(0).max(0);
    let mut out = json!({"v": 1, "room": room.key.room, "head": head, "role": perm::collab_role(&roles), "capabilities": capabilities(&roles)});
    // A cursor ahead of the head belongs to a room that was dropped since: the caller gets the document again.
    if since > 0 && since <= head {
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
    out["entries"] = Value::Object(entries);
    out["arrangement"] = Value::Object(arrangement);
    Ok(out)
}

enum Op {
    Set { id: String, value: Value, if_seq: Option<Value>, base: Option<Value> },
    Del { id: String, if_seq: Option<Value> },
    Arr { key: String, value: Value },
}

fn parse_op(v: &Value) -> Option<Op> {
    let text = |k: &str| v.get(k).and_then(Value::as_str).filter(|s| valid_id(s)).map(String::from);
    let if_seq = v.get("ifSeq").filter(|x| !x.is_null()).cloned();
    match v.get("op").and_then(Value::as_str)? {
        "set" => Some(Op::Set { id: text("id")?, value: v.get("value")?.clone(), if_seq, base:v.get("base").cloned() }),
        "del" => Some(Op::Del { id: text("id")?, if_seq }),
        "arr" => Some(Op::Arr { key: text("key")?, value: v.get("value").cloned().unwrap_or(Value::Null) }),
        _ => None,
    }
}

/// `POST …/{room}/ops`: applies the ops in order. Returns the answer and, when something was applied, the
/// `collab.ops` event to publish once the transaction has committed.
///
/// Permission and size are checked for the whole request before anything is applied (`403` / [`is_too_large`]).
/// After that each op stands alone: a malformed one or a failed `ifSeq` lands in `rejected`, the rest apply.
pub fn send(tx: &mut dyn Tx, user: &User, p: &RoomPath, input: OpsIn) -> MiniResult<(Value, Option<CollabDraft>)> {
    let (room, roles) = open(tx, user, p)?;
    let ops: Vec<Option<Op>> = input.ops.iter().map(parse_op).collect();
    let arranges = ops.iter().flatten().any(|o| matches!(o, Op::Arr { .. }));
    let writes = ops.iter().flatten().any(|o| !matches!(o, Op::Arr { .. }));
    let (can_write, can_arrange) = (perm::allowed(&roles, Perm::WriteCollab), perm::allowed(&roles, Perm::ArrangeCollab));
    if (!can_write && !can_arrange) || (writes && !can_write) || (arranges && !can_arrange) {
        return Err(MiniError::forbidden("You have read-only access to this room.")
            .with_detail(json!({"code": "collab_forbidden", "role": perm::collab_role(&roles)})));
    }
    if ops.len() > MAX_OPS_PER_REQUEST {
        return Err(too_large(
            format!("Send at most {MAX_OPS_PER_REQUEST} changes at a time."),
            json!({"ops": ops.len(), "maxOps": MAX_OPS_PER_REQUEST}),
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
    let mut head = tx.collab_room_head(&room.key)?;
    let (mut applied, mut rejected, mut numbered) = (Vec::new(), Vec::new(), Vec::new());
    for (i, op) in ops.into_iter().enumerate() {
        let Some(op) = op else {
            rejected.push(json!({"i": i, "code": "invalid"}));
            continue;
        };
        let (ns, key, mut value, tomb, if_seq, base) = match op {
            Op::Set { id, value, if_seq, base } => ("e", id, value, false, if_seq, base),
            Op::Del { id, if_seq } => ("e", id, Value::Null, true, if_seq, None),
            Op::Arr { key, value } => {
                let tomb = value.is_null();
                ("a", key, value, tomb, None, None)
            }
        };
        let original_value = value.clone();
        let previous = tx.collab_entry(&room.key, ns, &key)?;
        let live = previous.as_ref().filter(|row| !row.tomb);
        // An edit's base can predate its ifSeq. Check the value the edit actually started from too.
        let seq_changed = if_seq.is_some_and(|expected| expected.as_i64() != Some(live.map_or(0, |row| row.seq)));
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
        let seq = match head {
            Some(h) => h + 1,
            None => {
                tx.collab_room_create(&room.key, now)?;
                1
            }
        };
        head = Some(seq);
        let field_versions=collab_merge::versions(previous.as_ref(),&value,seq);
        let row = CollabEntryRow { ns: ns.into(), key, value, seq, by_user: user.id.clone(), at: now, tomb, field_versions };
        tx.collab_put_entry(&room.key, &row)?;
        // `at` is the portal's clock: after a restore the writer compares it with the restored entry's `at` (same clock)
        // to tell a write of its own the backup lost from a newer one by someone else.
        let mut receipt=json!({"i":i,"seq":seq,"at":now});
        if row.value!=original_value {receipt["value"]=row.value.clone();}
        applied.push(receipt);
        numbered.push(wire_op(&row));
    }
    let head = head.unwrap_or(0);
    let answer = json!({"head": head, "applied": applied, "rejected": rejected});
    if numbered.is_empty() {
        return Ok((answer, None));
    }
    tx.collab_room_set_head(&room.key, head)?;
    tx.collab_purge_tombstones(&room.key, now - TOMBSTONE_MS)?;
    let (count, bytes) = tx.collab_room_usage(&room.key)?;
    if count > MAX_ROOM_ENTRIES || bytes > MAX_ROOM_BYTES {
        // The error rolls the whole request back.
        return Err(too_large(
            format!("This room is full ({MAX_ROOM_ENTRIES} entries, {} MB).", MAX_ROOM_BYTES / (1024 * 1024)),
            json!({"entries": count, "bytes": bytes, "maxEntries": MAX_ROOM_ENTRIES, "maxRoomBytes": MAX_ROOM_BYTES}),
        ));
    }
    let session = input.session.filter(|s| valid_id(s)).unwrap_or_default();
    let mut data = json!({"head": head, "session": session, "ops": numbered});
    if data.to_string().len() > INLINE_OPS_BYTES {
        data = json!({"head": head, "session": session});
    }
    Ok((answer, Some(room.draft(user, data))))
}

/// `POST …/{room}/presence`: a heartbeat for the open streams. Nothing is stored or audited. Who the peer is
/// (id, name, role) comes from the caller's token, not from the body.
pub fn presence(tx: &mut dyn Tx, user: &User, p: &RoomPath, body: Value) -> MiniResult<CollabDraft> {
    let (room, roles) = open(tx, user, p)?;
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
    peer.insert("role".into(), json!(perm::collab_role(&roles)));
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
    Ok(room.draft(user, data))
}

/// `DELETE …/{room}`: drops the room and everything in it (owner, admin or manager of the scope).
pub fn delete(tx: &mut dyn Tx, user: &User, p: &RoomPath) -> MiniResult<Value> {
    let (room, _) = open(tx, user, p)?;
    perm::require(tx, user, Perm::ManageCollab, &room.target)?;
    let deleted = tx.collab_delete_room(&room.key)?;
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
    Ok(json!({"ok": true, "deleted": deleted}))
}
