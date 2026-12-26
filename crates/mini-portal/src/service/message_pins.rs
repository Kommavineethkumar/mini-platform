//! Keeping a message at the top of its conversation (docs/design/collaboration-framework.md § Kept at the top): a short list
//! everyone in the conversation shares, so an address or a plan is found without scrolling. Anyone who may write there puts
//! one up or takes one down. It tells nobody, moves no read mark and does not bring the conversation up.
//!
//! Only within one portal, like the marks: someone on another portal would not see the list.

use super::message_marks::on_one_portal;
use super::messages::{self, Open};
use crate::events::MessageDraft;
use crate::model::*;
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// A list longer than this is one nobody reads.
pub const MOST: usize = 10;
/// How much of a message the list carries. The whole of it is where it was written.
const WORDS: usize = 300;

#[derive(Debug, Deserialize)]
pub struct PinIn {
    /// Up or down, never "the other way": a press sent twice says the same thing.
    pub on: bool,
}

/// What is kept, the newest first. Someone who came later does not see what was written before.
fn kept(tx: &mut Tx<'_>, user: &User, o: &Open) -> MiniResult<Vec<Value>> {
    let floor = messages::floor(user, &o.members);
    Ok(tx
        .message_pins(&o.conv.id)?
        .into_iter()
        .filter(|(m, _, _)| m.seq > floor && m.removed_at.is_none())
        .map(|(m, by, at)| {
            let text: String = m.body.chars().take(WORDS).collect();
            // Never half of a mention or of an item's line: the words end at the last whole word.
            let cut = text.len() < m.body.len();
            let text = if cut { text.rsplit_once(char::is_whitespace).map_or(text.clone(), |(head, _)| head.to_string()) } else { text };
            let mut v = json!({"message": m.id, "seq": m.seq, "from": m.from, "at": m.at, "text": text, "by": by, "pinnedAt": at});
            if let Some(subject) = &m.subject {
                v["subject"] = json!(subject);
            }
            if cut {
                v["cut"] = json!(true);
            }
            v
        })
        .collect())
}

/// `GET …/{id}/pins`: what is kept at the top, and whether the caller may change that.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let o = messages::open(tx, user, org_key, id)?;
    let can = o.members.iter().any(|m| Some(&m.address) == Address::user(&user.id).as_ref())
        && on_one_portal(tx, &o)?
        && messages::require_write(tx, user, &o.conv.org_id, &o.conv.scope).is_ok();
    Ok(json!({"conversation": o.conv.id, "canPin": can, "pins": kept(tx, user, &o)?}))
}

/// `POST …/{id}/messages/{message}/pin`: the list as it is now, and the event when it changed.
pub fn set(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str, input: PinIn) -> MiniResult<(Value, Option<MessageDraft>)> {
    let o = messages::open(tx, user, org_key, id)?;
    let me = Address::user(&user.id);
    let Some(mine) = o.members.iter().find(|m| Some(&m.address) == me.as_ref()) else {
        return Err(messages::not_a_member("You are not in this conversation."));
    };
    messages::require_write(tx, user, &o.conv.org_id, &o.conv.scope)?;
    let m = tx
        .message_by_id(message)?
        .filter(|m| m.conversation_id == o.conv.id && m.seq > mine.from_seq)
        .ok_or_else(|| MiniError::not_found("That message is not in this conversation."))?;
    if input.on {
        if matches!(m.from, Address::System(_)) {
            return Err(MiniError::invalid("A notice from the portal cannot be pinned."));
        }
        if m.removed_at.is_some() {
            return Err(MiniError::invalid("This message was taken back."));
        }
        if !on_one_portal(tx, &o)? {
            return Err(MiniError::invalid("Someone in this conversation is on another portal and would not see it."));
        }
        // One that was taken back is on nobody's list, so nobody could take it down.
        let now: Vec<_> = tx.message_pins(&o.conv.id)?.into_iter().filter(|(p, _, _)| p.removed_at.is_none()).collect();
        if now.len() >= MOST && !now.iter().any(|(p, _, _)| p.id == m.id) {
            // Someone who came later sees fewer than ten, and may have none of them to take down.
            let before = now.iter().filter(|(p, _, _)| p.seq <= mine.from_seq).count();
            let how = match before {
                0 => "Unpin one first.",
                n if n == now.len() => "All of them are from before you joined, so somebody who was here then has to unpin one first.",
                _ => "Unpin one first. Some are from before you joined, so you do not see them.",
            };
            return Err(MiniError::invalid(format!("{MOST} messages are pinned already. {how}")));
        }
    }
    let changed = tx.message_pin_set(&o.conv.id, &m.id, input.on.then_some((user.id.as_str(), now_ms())))?;
    let event = changed.then(|| messages::draft_of(&o.conv, &user.id, m.seq, json!({"conversation": o.conv.id, "message": m.id, "seq": m.seq})));
    Ok((json!({"conversation": o.conv.id, "pins": kept(tx, user, &o)?}), event))
}
