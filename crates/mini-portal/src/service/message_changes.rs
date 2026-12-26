//! Correcting a message, or taking it back (docs/design/collaboration-framework.md § Correcting a message): what a person
//! wrote themselves in a channel or a direct message. Its place stays, so nobody's unread count moves and answers to it still
//! point at something. A corrected message says that it was; one taken back is a sentence saying so, its words gone from here.
//!
//! Mail stays as it was sent, and so does anything someone on another portal received: their copy would not change.

use super::message_marks::on_one_portal;
use super::messages::{self, Open};
use crate::events::MessageDraft;
use crate::model::*;
use crate::store::Tx;
use mini_contract::{now_ms, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// The words of a message that was taken back, for every reader, also one that knows nothing of `removed`.
pub const TAKEN_BACK: &str = "This message was taken back.";

#[derive(Debug, Deserialize)]
pub struct CorrectIn {
    pub body: String,
}

/// The caller's own message, where it may still change.
fn own(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str) -> MiniResult<(Open, MessageRow)> {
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
    if Some(&m.from) != me.as_ref() {
        return Err(MiniError::forbidden("Only the person who wrote a message can change it."));
    }
    if o.conv.kind == ConversationKind::Mail {
        return Err(MiniError::invalid("Mail stays as it was sent. Write another message to correct it."));
    }
    if !on_one_portal(tx, &o)? {
        return Err(MiniError::invalid("Someone in this conversation is on another portal and would keep the message as it was."));
    }
    Ok((o, m))
}

/// Only which message it is: whoever may read the conversation reads it again, and nobody else learns what it says.
fn event(o: &Open, user: &User, m: &MessageRow) -> MessageDraft {
    messages::draft_of(&o.conv, &user.id, m.seq, json!({"conversation": o.conv.id, "message": m.id, "seq": m.seq}))
}

/// `PATCH …/{id}/messages/{message} {body}`: the message as it reads now. The same words again change nothing.
pub fn correct(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str, input: CorrectIn) -> MiniResult<(Value, Option<MessageDraft>)> {
    let (mut o, mut m) = own(tx, user, org_key, id, message)?;
    if m.removed_at.is_some() {
        return Err(MiniError::invalid("This message was taken back."));
    }
    if m.subject.is_some() {
        // A question's answers are counted by its lines: other lines would give them another meaning.
        return Err(MiniError::invalid("A message with a subject stays as it was sent. Take it back and write it again."));
    }
    if tx.message_poll(&m.id)?.is_some() {
        // People voted on these words.
        return Err(MiniError::invalid("A poll stays as it was asked. Take it back and ask it again."));
    }
    messages::check_body(&input.body)?;
    if input.body == m.body {
        return Ok((json!({"message": messages::message_json(&m)}), None));
    }
    let now = now_ms();
    let (people, mentions) = messages::named_in(tx, &o.conv.org_id, &input.body, &user.id)?;
    let before = std::mem::replace(&mut m.mentions, mentions);
    m.body = input.body;
    m.edited_at = Some(now);
    tx.message_change(&m)?;
    tx.notifications_reword(&m.id, &messages::excerpt_of(&m.body))?;
    // In a direct message the other person hears of every message anyway.
    if o.conv.kind != ConversationKind::Dm {
        let answered = match &m.reply_to {
            Some(parent) => tx.message_by_id(parent)?.map(|p| p.from),
            None => None,
        };
        // Someone named by mistake is no longer told, unless it answers what they wrote.
        for gone in before.iter().filter(|a| !m.mentions.contains(a) && Some(*a) != answered.as_ref()) {
            if let Address::User { id, host: None } = gone {
                tx.notifications_drop_message(&m.id, Some(id))?;
            }
        }
        for person in people.iter().filter(|p| !Address::user(&p.id).is_some_and(|a| before.contains(&a))) {
            messages::bring_in(tx, &o.conv, &mut o.members, person, now)?;
            messages::tell_named(tx, &o.conv, &o.members, person, &m)?;
        }
    }
    let e = event(&o, user, &m);
    Ok((json!({"message": messages::message_json(&m)}), Some(e)))
}

/// `DELETE …/{id}/messages/{message}`: takes it back, with its marks and what the inbox said of it. Again changes nothing.
pub fn take_back(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str) -> MiniResult<(Value, Option<MessageDraft>)> {
    let (o, mut m) = own(tx, user, org_key, id, message)?;
    if m.removed_at.is_some() {
        return Ok((json!({"message": messages::message_json(&m)}), None));
    }
    m.subject = None;
    m.body = TAKEN_BACK.to_string();
    m.mentions = Vec::new();
    m.edited_at = None;
    m.removed_at = Some(now_ms());
    tx.message_change(&m)?;
    tx.message_marks_clear(&m.id)?;
    tx.message_poll_delete(&m.id)?;
    tx.message_pin_set(&o.conv.id, &m.id, None)?;
    tx.notifications_drop_message(&m.id, None)?;
    let e = event(&o, user, &m);
    Ok((json!({"message": messages::message_json(&m)}), Some(e)))
}
