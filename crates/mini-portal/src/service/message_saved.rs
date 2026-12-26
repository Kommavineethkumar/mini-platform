//! Messages a person saved for themselves (docs/design/collaboration-framework.md § Saved messages), each with a reminder or
//! without. Nobody else learns that a message was saved: not its writer, not an admin, and no event or audit row says so.
//!
//! What is saved is which message, never its words: the list reads each one as it is now, and only while its reader may still
//! read it.

use super::find_org;
use super::messages;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::sqlite::message_later::SavedRow;
use crate::store::Tx;
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// The most one person keeps in one org.
pub const MOST: usize = 500;
const MAX_AHEAD_MS: i64 = 366 * 86_400_000;
const SLACK_MS: i64 = 60_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveIn {
    /// On or off, never "the other way": a press sent twice says the same thing.
    pub on: bool,
    /// When to bring it back. Without one, a reminder that was set goes.
    #[serde(default)]
    pub remind_at: Option<i64>,
}

fn times(v: &mut Value, x: &SavedRow) {
    v["savedAt"] = json!(x.saved_at);
    for (k, at) in [("remindAt", x.remind_at), ("remindedAt", x.reminded_at)] {
        if let Some(at) = at {
            v[k] = json!(at);
        }
    }
}

/// One saved message for its owner. Without `message` when it is taken back or not theirs to read any more.
fn saved_json(tx: &mut Tx<'_>, user: &User, x: &SavedRow) -> MiniResult<Option<Value>> {
    let Some(m) = tx.message_by_id(&x.message_id)? else { return Ok(None) };
    let mut v = json!({"id": x.message_id, "conversation": m.conversation_id});
    times(&mut v, x);
    if m.removed_at.is_none() && messages::can_read_seq(tx, user, &m.conversation_id, Some(m.seq))? {
        v["message"] = messages::message_json(&m);
    }
    Ok(Some(v))
}

/// `GET /orgs/{org}/conversations/saved`: what the caller saved, the newest first.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for x in tx.saved_of(&org.id, &user.id)? {
        out.extend(saved_json(tx, user, &x)?);
    }
    Ok(json!({"saved": out, "at": now_ms()}))
}

/// `POST …/{id}/messages/{message}/saved {on, remindAt?}`: the saved message as it is then, and the org, for the event.
/// Taking one out needs no more than having saved it, so it works also where the caller can no longer read.
pub fn set(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str, input: SaveIn) -> MiniResult<(Value, String)> {
    let org = find_org(tx, org_key)?;
    if !input.on {
        perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
        tx.saved_delete(&user.id, message)?;
        return Ok((json!({"saved": null}), org.id));
    }
    let o = messages::open(tx, user, org_key, id)?;
    let floor = messages::floor(user, &o.members);
    let m = tx
        .message_by_id(message)?
        .filter(|m| m.conversation_id == o.conv.id && m.seq > floor)
        .ok_or_else(|| MiniError::not_found("That message is not in this conversation."))?;
    if m.removed_at.is_some() {
        return Err(MiniError::invalid("This message was taken back."));
    }
    let now = now_ms();
    if input.remind_at.is_some_and(|at| at < now - SLACK_MS) {
        return Err(MiniError::invalid("Choose a time that is still to come."));
    }
    if input.remind_at.is_some_and(|at| at > now + MAX_AHEAD_MS) {
        return Err(MiniError::invalid("A reminder can wait for a year at most."));
    }
    let was = tx.saved_one(&user.id, &m.id)?;
    if was.is_none() && tx.saved_of(&org.id, &user.id)?.len() >= MOST {
        return Err(MiniError::new(ErrorCode::Conflict, format!("You saved {MOST} messages already. Take one out first.")).with_detail(json!({"code": "too_many"})));
    }
    let saved_at = was.map_or(now, |w| w.saved_at);
    let row = SavedRow { user_id: user.id.clone(), message_id: m.id, org_id: org.id.clone(), saved_at, remind_at: input.remind_at, reminded_at: None, read_at: None };
    tx.saved_put(&row)?;
    let v = saved_json(tx, user, &row)?;
    Ok((json!({"saved": v}), org.id))
}

/// Turns the reminders that are due into rows of their people's inboxes, once each; who has a new one.
pub fn remind(tx: &mut Tx<'_>, now: i64, limit: usize) -> MiniResult<Vec<(String, String)>> {
    let mut told = Vec::new();
    for mut x in tx.saved_due(now, limit)? {
        x.remind_at = None;
        x.reminded_at = Some(now);
        x.read_at = None;
        tx.saved_put(&x)?;
        told.push((x.org_id, x.user_id));
    }
    told.sort();
    told.dedup();
    Ok(told)
}

/// The caller's reminders that came, as rows of their inbox (`tasks::discussion::inbox`), for messages they may still read.
pub fn inbox_rows(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    for x in tx.saved_of(org, &user.id)? {
        let Some(at) = x.reminded_at else { continue };
        let Some(m) = tx.message_by_id(&x.message_id)?.filter(|m| m.removed_at.is_none()) else { continue };
        if !messages::can_read_seq(tx, user, &m.conversation_id, Some(m.seq))? {
            continue;
        }
        let Some(c) = tx.conversation_by_id(&m.conversation_id)? else { continue };
        let writer = tx.user_by_id(&m.sender_id)?.map_or_else(String::new, |u| u.name);
        let (workspace, project) = match &c.scope {
            ConversationScope::Org => (None, None),
            ConversationScope::Workspace(w) => (Some(w.clone()), None),
            ConversationScope::Project { workspace, project } => (Some(workspace.clone()), Some(project.clone())),
        };
        out.push(json!({
            "id": format!("rem_{}", m.id), "kind": "message", "why": "saved", "conversationId": c.id, "messageId": m.id, "body": messages::excerpt_of(&m.body),
            "title": c.title, "sender": writer, "workspaceId": workspace, "projectId": project, "createdAt": at, "readAt": x.read_at,
        }));
    }
    Ok(out)
}

/// The reminder is put away; the message stays saved.
pub fn mark_read(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<()> {
    let Some(message) = id.strip_prefix("rem_") else { return Ok(()) };
    if let Some(mut x) = tx.saved_one(&user.id, message)?.filter(|x| x.reminded_at.is_some() && x.read_at.is_none()) {
        x.read_at = Some(now_ms());
        tx.saved_put(&x)?;
    }
    Ok(())
}
