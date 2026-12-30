//! Sending a message later (docs/design/collaboration-framework.md § Sending later): words a person wrote now that go out at a
//! time they chose, also while their Mini is closed. Until then they are theirs alone: no route, event or audit row tells
//! anybody else that one waits, and it is not a message yet, so nothing counts it.
//!
//! [`send_due`] sends one when its time comes, through [`messages::send`], so who may write there is decided then and not when
//! it was written. Taking the row and writing the message are one transaction: it goes once, or it stays. One that may not
//! go stays with the reason, and its writer is told ([`inbox_rows`]).

use super::find_org;
use super::messages::{self, MessageIn};
use crate::events::MessageDraft;
use crate::federation::FedCtx;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::sqlite::message_later::LaterRow;
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// The most that may wait for one person in one org.
pub const MOST: usize = 100;
pub const MAX_AHEAD_MS: i64 = 366 * 86_400_000;
/// A time this little ahead is as good as now: a request takes a moment, and clocks differ.
const SLACK_MS: i64 = 60_000;
/// One the portal could not send for this long (it was off) is no longer sent by itself: "Good morning" may be wrong by then.
pub const TOO_LATE_MS: i64 = 24 * 3_600_000;
/// How long a fault of the portal's own is tried again before its writer is told.
const TRY_FOR_MS: i64 = 3_600_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaterIn {
    pub body: String,
    #[serde(default)]
    pub subject: Option<String>,
    #[serde(default)]
    pub reply_to: Option<String>,
    pub send_at: i64,
    #[serde(default)]
    pub client_id: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaterPatch {
    pub body: Option<String>,
    pub send_at: Option<i64>,
}

fn later_json(x: &LaterRow) -> Value {
    let mut v = json!({"id": x.id, "conversation": x.conversation_id, "body": x.body, "sendAt": x.send_at, "createdAt": x.created_at});
    for (k, s) in [("subject", &x.subject), ("replyTo", &x.reply_to), ("failed", &x.failed)] {
        if let Some(s) = s {
            v[k] = json!(s);
        }
    }
    v
}

fn check_time(at: i64, now: i64) -> MiniResult<()> {
    if at < now - SLACK_MS {
        return Err(MiniError::invalid("Choose a time that is still to come."));
    }
    if at > now + MAX_AHEAD_MS {
        return Err(MiniError::invalid("A message can wait for a year at most."));
    }
    Ok(())
}

/// `GET /orgs/{org}/conversations/later`: what the caller has waiting, the next one first.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let rows: Vec<Value> = tx.later_of(&org.id, &user.id)?.iter().map(later_json).collect();
    Ok(json!({"later": rows, "at": now_ms()}))
}

/// `POST …/{id}/later`: the org it is in, for the event, and the message as it waits. The same `clientId` again answers with it.
pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: LaterIn) -> MiniResult<(Value, String)> {
    let o = messages::open(tx, user, org_key, id)?;
    let me = Address::user(&user.id);
    let joined = o.members.iter().find(|m| Some(&m.address) == me.as_ref()).map(|m| m.from_seq).ok_or_else(|| messages::not_a_member("You are not in this conversation."))?;
    messages::require_write(tx, user, &o.conv.org_id, &o.conv.scope)?;
    messages::check_body(&input.body)?;
    let subject = messages::clean_subject(input.subject.as_deref())?;
    if input.client_id.as_deref().is_some_and(|c| c.is_empty() || c.len() > 128 || c.chars().any(char::is_control)) {
        return Err(MiniError::invalid("clientId is 1 to 128 bytes of text."));
    }
    if let Some(key) = &input.client_id {
        if let Some(was) = tx.later_by_client_id(&user.id, key)? {
            if was.conversation_id != o.conv.id {
                // Answered with the other one, the app would take this one for planned.
                return Err(MiniError::new(ErrorCode::Conflict, "This clientId was already used for another message.").with_detail(json!({"code": "client_id_reused"})));
            }
            return Ok((json!({"later": later_json(&was)}), o.conv.org_id));
        }
    }
    let now = now_ms();
    check_time(input.send_at, now)?;
    if let Some(parent) = &input.reply_to {
        if !tx.message_by_id(parent)?.is_some_and(|p| p.conversation_id == o.conv.id && p.seq > joined) {
            return Err(MiniError::not_found("The message you reply to is not in this conversation."));
        }
    }
    if tx.later_of(&o.conv.org_id, &user.id)?.len() >= MOST {
        return Err(MiniError::new(ErrorCode::Conflict, format!("{MOST} of your messages are waiting already. Cancel one first.")).with_detail(json!({"code": "too_many"})));
    }
    let row = LaterRow {
        id: new_id("ltr"),
        org_id: o.conv.org_id.clone(),
        conversation_id: o.conv.id,
        user_id: user.id.clone(),
        body: input.body,
        subject,
        reply_to: input.reply_to,
        client_id: input.client_id,
        send_at: input.send_at,
        created_at: now,
        failed: None,
        failed_at: None,
        read_at: None,
    };
    tx.later_put(&row)?;
    Ok((json!({"later": later_json(&row)}), row.org_id))
}

/// The caller's own waiting message. Anybody else's is not found, as one that never was.
fn own(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<LaterRow> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    tx.later_by_id(id)?.filter(|x| x.user_id == user.id && x.org_id == org.id).ok_or_else(|| MiniError::not_found("That message is not waiting any more. It was sent or cancelled."))
}

/// `PATCH …/later/{id} {body?, sendAt?}`: other words or another time. One that did not go waits again with a new time.
pub fn change(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: LaterPatch) -> MiniResult<(Value, String)> {
    let mut row = own(tx, user, org_key, id)?;
    if let Some(body) = input.body {
        messages::check_body(&body)?;
        row.body = body;
    }
    if let Some(at) = input.send_at {
        check_time(at, now_ms())?;
        row.send_at = at;
        row.failed = None;
        row.failed_at = None;
        row.read_at = None;
    }
    tx.later_put(&row)?;
    Ok((json!({"later": later_json(&row)}), row.org_id))
}

/// `DELETE …/later/{id}`: it never goes.
pub fn cancel(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<(Value, String)> {
    let row = own(tx, user, org_key, id)?;
    tx.later_delete(&row.id)?;
    Ok((json!({"ok": true}), row.org_id))
}

fn go(tx: &mut Tx<'_>, user: &User, row: &LaterRow, fed: &FedCtx) -> MiniResult<(Value, Option<MessageDraft>)> {
    tx.later_delete(&row.id)?;
    // Its own id is the send's, so it can never be two messages.
    let sent = MessageIn { body: row.body.clone(), subject: row.subject.clone(), reply_to: row.reply_to.clone(), from: None, via: None, client_id: Some(row.id.clone()) };
    messages::send(tx, user, &row.org_id, &row.conversation_id, sent, fed)
}

/// `POST …/later/{id}/send`: now, not later.
pub fn send_now(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, fed: &FedCtx) -> MiniResult<(Value, Option<MessageDraft>, String)> {
    let row = own(tx, user, org_key, id)?;
    let (answer, event) = go(tx, user, &row, fed)?;
    Ok((answer, event, row.org_id))
}

/// Whose it was, for telling them.
pub struct Told {
    pub org: String,
    pub user: String,
}

/// Sends one whose time has come. `None`: it is not due any more (sent, cancelled or moved meanwhile). An error leaves it
/// waiting, since the transaction goes with it; [`give_up`] then says whether it is tried again.
pub fn send_due(tx: &mut Tx<'_>, id: &str, now: i64, fed: &FedCtx) -> MiniResult<Option<(Option<MessageDraft>, Told)>> {
    let Some(row) = tx.later_by_id(id)?.filter(|x| x.failed.is_none() && x.send_at <= now) else {
        return Ok(None);
    };
    if now - row.send_at > TOO_LATE_MS {
        return Err(MiniError::new(ErrorCode::RequestExpired, "Your organisation's portal was off at that time."));
    }
    let user = tx.user_by_id(&row.user_id)?.ok_or_else(|| MiniError::not_found("Its writer is gone."))?;
    let (_, event) = go(tx, &user, &row, fed)?;
    Ok(Some((event, Told { org: row.org_id, user: row.user_id })))
}

/// After [`send_due`] failed with `e`: keeps the message with the reason, unless the fault was the portal's own and may pass.
pub fn give_up(tx: &mut Tx<'_>, id: &str, now: i64, e: &MiniError) -> MiniResult<Option<Told>> {
    let Some(mut row) = tx.later_by_id(id)?.filter(|x| x.failed.is_none() && x.send_at <= now) else {
        return Ok(None);
    };
    let passing = matches!(e.code, ErrorCode::Internal | ErrorCode::Timeout | ErrorCode::UpstreamError | ErrorCode::RateLimited);
    if passing && now - row.send_at < TRY_FOR_MS {
        return Ok(None);
    }
    row.failed = Some(match e.code {
        ErrorCode::NotFound => "The conversation, or your access to it, is gone.".to_string(),
        ErrorCode::Forbidden => "You can no longer write in this conversation.".to_string(),
        _ if passing => "Something went wrong on your organisation's portal.".to_string(),
        _ => e.message.clone(),
    });
    row.failed_at = Some(now);
    row.read_at = None;
    tx.later_put(&row)?;
    Ok(Some(Told { org: row.org_id, user: row.user_id }))
}

/// Its title, or for a direct message the other people's names.
fn called(tx: &mut Tx<'_>, user: &User, conversation: &str) -> MiniResult<Option<String>> {
    if let Some(title) = tx.conversation_by_id(conversation)?.and_then(|c| c.title) {
        return Ok(Some(title));
    }
    let mut names = Vec::new();
    for m in tx.conversation_members(conversation)? {
        if m.address.is_local() && m.address.owner() != user.id {
            names.extend(tx.user_by_id(&m.address.owner())?.map(|u| u.name));
        }
    }
    Ok((!names.is_empty()).then(|| names.join(", ")))
}

/// The caller's messages that did not go, as rows of their inbox (`tasks::discussion::inbox`).
pub fn inbox_rows(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<Vec<Value>> {
    let mut out = Vec::new();
    for x in tx.later_of(org, &user.id)? {
        let (Some(_), Some(at)) = (&x.failed, x.failed_at) else { continue };
        // What the conversation is called, or who else is in it, is said only to somebody who still sees it.
        let title = if messages::can_read(tx, user, &x.conversation_id)? { called(tx, user, &x.conversation_id)? } else { None };
        out.push(json!({
            "id": x.id, "kind": "message", "why": "unsent", "conversationId": x.conversation_id, "messageId": x.id, "body": messages::excerpt_of(&x.body),
            "title": title, "sender": user.name, "workspaceId": null, "projectId": null, "createdAt": at, "readAt": x.read_at,
        }));
    }
    Ok(out)
}

/// The note about one that did not go is put away; the message still waits in the list.
pub fn mark_read(tx: &mut Tx<'_>, user: &User, org: &str, id: &str) -> MiniResult<()> {
    if let Some(mut row) = tx.later_by_id(id)?.filter(|x| x.user_id == user.id && x.org_id == org && x.failed.is_some() && x.read_at.is_none()) {
        row.read_at = Some(now_ms());
        tx.later_put(&row)?;
    }
    Ok(())
}
