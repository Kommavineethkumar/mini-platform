//! Answering a message with one press (docs/design/collaboration-framework.md § Answering with one press): a mark from a
//! short list, put on or taken off, by the person themselves. A mark says who agreed or is done without a message to
//! everyone, so it tells nobody, moves no read mark and does not bring the conversation up.
//!
//! Only within one portal: a conversation with someone on another portal has no marks, since they would not see them.

use super::messages::{self, Open};
use crate::events::MessageDraft;
use crate::model::*;
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// The same five as on a task's comments.
pub const MARKS: [&str; 5] = ["👍", "❤️", "🎉", "👀", "✅"];
/// How many messages one read covers.
const MAX_SPAN: i64 = 500;

#[derive(Debug, Deserialize)]
pub struct MarkIn {
    pub emoji: String,
    /// On or off, never "the other way": a press sent twice says the same thing.
    pub on: bool,
}

#[derive(Debug, Default, Deserialize)]
pub struct MarksQ {
    /// Messages after this seq; the newest ones when absent.
    pub since: Option<i64>,
    /// How many messages to look at.
    pub limit: Option<i64>,
}

/// Whether marks work in this conversation at all: everyone in it is on this portal.
pub(super) fn on_one_portal(tx: &mut Tx<'_>, o: &Open) -> MiniResult<bool> {
    Ok(o.members.iter().all(|m| m.address.is_local()) && tx.fed_outside(&o.conv.id)?.is_empty())
}

fn grouped(rows: Vec<(String, i64, String, String)>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for (message, seq, emoji, by) in rows {
        if out.last().is_none_or(|v| v["message"] != message.as_str()) {
            out.push(json!({"message": message, "seq": seq, "marks": []}));
        }
        let Some(marks) = out.last_mut().and_then(|v| v["marks"].as_array_mut()) else { continue };
        match marks.iter_mut().find(|m| m["emoji"] == emoji.as_str()).and_then(|m| m["by"].as_array_mut()) {
            Some(people) => people.push(json!(by)),
            None => marks.push(json!({"emoji": emoji, "by": [by]})),
        }
    }
    out
}

/// `GET …/{id}/reactions?since=&limit=`: the marked messages among up to `limit` after `since` (or the newest), oldest
/// first, whether the caller may mark one here, and whether they may correct or take back their own.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, q: MarksQ) -> MiniResult<Value> {
    let o = messages::open(tx, user, org_key, id)?;
    let span = q.limit.unwrap_or(MAX_SPAN).clamp(1, MAX_SPAN);
    let after = q.since.unwrap_or(o.conv.head.saturating_sub(span)).max(messages::floor(user, &o.members));
    let can = o.members.iter().any(|m| Some(&m.address) == Address::user(&user.id).as_ref())
        && on_one_portal(tx, &o)?
        && messages::require_write(tx, user, &o.conv.org_id, &o.conv.scope).is_ok();
    let rows = tx.message_marks(&o.conv.id, after, after.saturating_add(span))?;
    // Mail stays as it was sent (service::message_changes).
    let can_change = can && o.conv.kind != ConversationKind::Mail;
    Ok(json!({"conversation": o.conv.id, "canReact": can, "canChange": can_change, "reactions": grouped(rows)}))
}

/// `POST …/{id}/messages/{message}/reactions`: the message's marks as they are now, and the event when one changed.
pub fn set(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str, input: MarkIn) -> MiniResult<(Value, Option<MessageDraft>)> {
    let o = messages::open(tx, user, org_key, id)?;
    let me = Address::user(&user.id);
    let Some(mine) = o.members.iter().find(|m| Some(&m.address) == me.as_ref()) else {
        return Err(messages::not_a_member("You are not in this conversation."));
    };
    messages::require_write(tx, user, &o.conv.org_id, &o.conv.scope)?;
    if !MARKS.contains(&input.emoji.as_str()) {
        return Err(MiniError::invalid("Choose one of the marks Portal has."));
    }
    let m = tx
        .message_by_id(message)?
        .filter(|m| m.conversation_id == o.conv.id && m.seq > mine.from_seq)
        .ok_or_else(|| MiniError::not_found("That message is not in this conversation."))?;
    if matches!(m.from, Address::System(_)) {
        return Err(MiniError::invalid("A notice from the portal takes no mark."));
    }
    if m.removed_at.is_some() {
        return Err(MiniError::invalid("This message was taken back."));
    }
    if !on_one_portal(tx, &o)? {
        return Err(MiniError::invalid("Someone in this conversation is on another portal and would not see it."));
    }
    let changed = tx.message_mark_set(&m.id, &user.id, &input.emoji, input.on, now_ms())?;
    let now = grouped(tx.message_marks(&o.conv.id, m.seq - 1, m.seq)?);
    let marks = now.into_iter().next().map_or(json!([]), |v| v["marks"].clone());
    // Only which message it is: whoever may read the conversation asks for the marks, and nobody else learns them.
    let event = changed.then(|| messages::draft_of(&o.conv, &user.id, m.seq, json!({"conversation": o.conv.id, "message": m.id, "seq": m.seq})));
    Ok((json!({"message": m.id, "seq": m.seq, "marks": marks}), event))
}
