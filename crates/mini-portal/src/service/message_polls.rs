//! Polls (docs/design/collaboration-framework.md § Polls): a question with answers to choose from, asked as a message in a
//! channel or a direct message. The message carries the question and its options as words, so it is unread, found, answered and
//! told to people as any other, also by a reader that knows no polls. What is counted is kept beside it.
//!
//! A vote can be changed until the poll closes: by itself at a time, or when whoever asked it, or an org admin in the
//! conversation, closes it. Like a mark, a vote tells nobody and does not bring the conversation up.
//!
//! In a private poll nobody is shown who chose what, its author and the admins included. [`view`] is the only way out of here:
//! it gives totals and the reader's own choice, no names and no times, and the event of a vote (of any poll) has no actor,
//! since a total that moves right after a name would say as much.

use super::message_marks::on_one_portal;
use super::messages::{self, MessageIn, Open};
use crate::events::MessageDraft;
use crate::federation::FedCtx;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::sqlite::message_polls::PollRow;
use crate::store::Tx;
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashSet};

pub const MIN_OPTIONS: usize = 2;
pub const MAX_OPTIONS: usize = 10;
pub const MAX_QUESTION_CHARS: usize = 200;
pub const MAX_OPTION_CHARS: usize = 100;
/// With fewer people, the total says who chose what.
pub const PRIVATE_FROM: usize = 3;
/// The furthest a closing time may be.
const MAX_OPEN_MS: i64 = 366 * 86_400_000;
/// How many messages one read covers.
const MAX_SPAN: i64 = 500;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PollIn {
    pub question: String,
    pub options: Vec<String>,
    #[serde(default)]
    pub multiple: bool,
    #[serde(default)]
    pub private: bool,
    #[serde(default)]
    pub closes_at: Option<i64>,
    #[serde(default)]
    pub client_id: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct VoteIn {
    /// Everything the caller chooses, by its place in the list; nothing takes the vote back. A request sent twice says the same.
    pub choices: Vec<usize>,
}

#[derive(Debug, Default, Deserialize)]
pub struct PollsQ {
    /// Messages after this seq; the newest ones when absent.
    pub since: Option<i64>,
    /// How many messages to look at.
    pub limit: Option<i64>,
}

fn conflict(message: &str, code: &str) -> MiniError {
    MiniError::new(ErrorCode::Conflict, message).with_detail(json!({"code": code}))
}

/// One line of at most `most` characters.
fn line(raw: &str, most: usize, what: &str) -> MiniResult<String> {
    let text = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    if text.is_empty() {
        return Err(MiniError::invalid(format!("Write {what}.")));
    }
    if text.contains('\0') || text.chars().count() > most {
        return Err(MiniError::invalid(format!("{}{} is at most {most} characters.", what[..1].to_uppercase(), &what[1..])));
    }
    Ok(text)
}

/// The words of the message that asks it.
fn words(question: &str, options: &[String]) -> String {
    let list: Vec<String> = options.iter().enumerate().map(|(i, o)| format!("{}. {o}", i + 1)).collect();
    format!("Poll: {question}\n{}", list.join("\n"))
}

fn people(o: &Open) -> usize {
    o.members.iter().filter(|m| matches!(m.address, Address::User { .. })).count()
}

/// The caller's own membership, as the person they are: a bot of theirs asks and votes nowhere.
fn own<'a>(user: &User, o: &'a Open) -> MiniResult<&'a ConversationMember> {
    let me = Address::user(&user.id);
    o.members.iter().find(|m| Some(&m.address) == me.as_ref()).ok_or_else(|| messages::not_a_member("You are not in this conversation."))
}

/// Whether the caller may ask and vote here: in it as themselves, may write, not mail, and everyone in it is on this portal.
fn takes_part(tx: &mut Tx<'_>, user: &User, o: &Open) -> MiniResult<bool> {
    Ok(o.conv.kind != ConversationKind::Mail
        && own(user, o).is_ok()
        && on_one_portal(tx, o)?
        && messages::require_write(tx, user, &o.conv.org_id, &o.conv.scope).is_ok())
}

/// When it closed: when somebody closed it, or its own time once that has passed.
fn closed(p: &PollRow, now: i64) -> Option<i64> {
    p.closed_at.or(p.closes_at.filter(|at| *at <= now))
}

/// Who may close it: whoever asked, and an org admin who is in the conversation.
fn is_admin(tx: &mut Tx<'_>, user: &User, org: &str) -> MiniResult<bool> {
    perm::can(tx, user, Perm::ManageMembers, &Target::Org(org.to_string()))
}

/// A poll as `user` may see it. `votes` are `(choice, person)`, and only here is it decided who learns of them.
fn view(p: &PollRow, seq: i64, votes: &[(usize, &str)], user: &str, may: (bool, bool), now: i64) -> Value {
    let options: Vec<Value> = p
        .options
        .iter()
        .enumerate()
        .map(|(i, text)| {
            let by: Vec<&str> = votes.iter().filter(|(c, _)| *c == i).map(|(_, who)| *who).collect();
            let mut o = json!({"text": text, "votes": by.len()});
            if !p.private {
                o["by"] = json!(by);
            }
            o
        })
        .collect();
    let voters: HashSet<&str> = votes.iter().map(|(_, who)| *who).collect();
    let mine: BTreeSet<usize> = votes.iter().filter(|(_, who)| *who == user).map(|(c, _)| *c).collect();
    let over = closed(p, now);
    let (vote, close) = may;
    let mut v = json!({
        "message": p.message_id, "seq": seq, "question": p.question, "options": options, "multiple": p.multiple, "private": p.private,
        "voters": voters.len(), "mine": mine, "canVote": vote && over.is_none(), "canClose": close && over.is_none(),
    });
    for (k, at) in [("closesAt", p.closes_at), ("closedAt", over)] {
        if let Some(at) = at {
            v[k] = json!(at);
        }
    }
    v
}

fn polls(tx: &mut Tx<'_>, user: &User, o: &Open, after: i64, to: i64, now: i64) -> MiniResult<Vec<Value>> {
    let rows = tx.message_polls(&o.conv.id, after, to)?;
    if rows.is_empty() {
        return Ok(Vec::new());
    }
    let votes = tx.message_poll_votes(&o.conv.id, after, to)?;
    let part = takes_part(tx, user, o)?;
    let admin = part && is_admin(tx, user, &o.conv.org_id)?;
    Ok(rows
        .iter()
        .map(|(seq, author, p)| {
            let of: Vec<(usize, &str)> = votes.iter().filter(|(m, _, _)| *m == p.message_id).map(|(_, c, who)| (*c, who.as_str())).collect();
            view(p, *seq, &of, &user.id, (part, part && (admin || *author == user.id)), now)
        })
        .collect())
}

/// `GET …/{id}/polls?since=&limit=`: the polls among up to `limit` messages after `since` (or the newest), oldest first, and
/// whether the caller may ask one here. `at` is this portal's clock, for a reader whose own is off.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, q: PollsQ) -> MiniResult<Value> {
    let o = messages::open(tx, user, org_key, id)?;
    let span = q.limit.unwrap_or(MAX_SPAN).clamp(1, MAX_SPAN);
    let after = q.since.unwrap_or(o.conv.head.saturating_sub(span)).max(messages::floor(user, &o.members));
    let now = now_ms();
    let found = polls(tx, user, &o, after, after.saturating_add(span), now)?;
    let can = takes_part(tx, user, &o)?;
    let people = people(&o);
    Ok(json!({"conversation": o.conv.id, "canPoll": can, "canBePrivate": can && people >= PRIVATE_FROM, "people": people, "at": now, "polls": found}))
}

/// `POST …/{id}/polls`: asks one. The answer has the message and the poll; the event is that of the message. A retry with the
/// same `clientId` answers with the poll that is there and announces nothing.
pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: PollIn, fed: &FedCtx) -> MiniResult<(Value, Option<MessageDraft>)> {
    let o = messages::open(tx, user, org_key, id)?;
    own(user, &o)?;
    messages::require_write(tx, user, &o.conv.org_id, &o.conv.scope)?;
    if o.conv.kind == ConversationKind::Mail {
        return Err(MiniError::invalid("Mail stays as it was sent, so it takes no poll. Ask it in a channel or a direct message."));
    }
    if !on_one_portal(tx, &o)? {
        return Err(MiniError::invalid("Someone in this conversation is on another portal and could not vote."));
    }
    if input.private && people(&o) < PRIVATE_FROM {
        return Err(MiniError::invalid("With only two people here, the result would show who chose what."));
    }
    let question = line(&input.question, MAX_QUESTION_CHARS, "a question")?;
    if !(MIN_OPTIONS..=MAX_OPTIONS).contains(&input.options.len()) {
        return Err(MiniError::invalid(format!("A poll has {MIN_OPTIONS} to {MAX_OPTIONS} options.")));
    }
    let options = input.options.iter().map(|x| line(x, MAX_OPTION_CHARS, "an option")).collect::<MiniResult<Vec<_>>>()?;
    if options.iter().map(|x| x.to_lowercase()).collect::<HashSet<_>>().len() < options.len() {
        return Err(MiniError::invalid("Two options are the same."));
    }
    let body = words(&question, &options);
    let sent = MessageIn { body, subject: None, reply_to: None, from: None, via: None, client_id: input.client_id };
    let (answer, event) = messages::send(tx, user, org_key, id, sent, fed)?;
    let message = answer["message"].clone();
    let (Some(message_id), Some(seq)) = (message["id"].as_str(), message["seq"].as_i64()) else {
        return Err(MiniError::internal("a stored message has no id"));
    };
    let now = now_ms();
    if event.is_some() {
        // Checked for a new one only: a retry may come after the time has passed.
        if input.closes_at.is_some_and(|at| at <= now) {
            return Err(MiniError::invalid("Choose a closing time that is still to come."));
        }
        if input.closes_at.is_some_and(|at| at > now + MAX_OPEN_MS) {
            return Err(MiniError::invalid("A poll closes within a year."));
        }
        let row = PollRow { message_id: message_id.to_string(), question, options, multiple: input.multiple, private: input.private, closes_at: input.closes_at, closed_at: None };
        tx.message_poll_insert(&row)?;
    }
    let poll = polls(tx, user, &o, seq - 1, seq, now)?.pop().ok_or_else(|| conflict("This clientId was already used for another message.", "client_id_reused"))?;
    Ok((json!({"message": message, "poll": poll}), event))
}

/// The poll of a message the caller may read, with that message.
fn find(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str) -> MiniResult<(Open, MessageRow, PollRow)> {
    let o = messages::open(tx, user, org_key, id)?;
    let from = own(user, &o)?.from_seq;
    messages::require_write(tx, user, &o.conv.org_id, &o.conv.scope)?;
    let gone = || MiniError::not_found("That poll is not in this conversation.");
    let m = tx.message_by_id(message)?.filter(|m| m.conversation_id == o.conv.id && m.seq > from).ok_or_else(gone)?;
    let p = tx.message_poll(&m.id)?.ok_or_else(gone)?;
    if !on_one_portal(tx, &o)? {
        return Err(MiniError::invalid("Someone in this conversation is on another portal and could not vote."));
    }
    Ok((o, m, p))
}

/// Which poll it is, and nobody's name: whoever may read the message reads the poll again.
fn event(o: &Open, m: &MessageRow) -> MessageDraft {
    messages::draft_of(&o.conv, "", m.seq, json!({"conversation": o.conv.id, "message": m.id, "seq": m.seq}))
}

fn answer(tx: &mut Tx<'_>, user: &User, o: &Open, m: &MessageRow, now: i64) -> MiniResult<Value> {
    Ok(json!({"poll": polls(tx, user, o, m.seq - 1, m.seq, now)?.pop(), "at": now}))
}

/// `POST …/{id}/polls/{message}/votes {choices}`: the poll as it is then, and the event when that changed.
pub fn vote(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str, input: VoteIn) -> MiniResult<(Value, Option<MessageDraft>)> {
    let (o, m, p) = find(tx, user, org_key, id, message)?;
    let now = now_ms();
    let choices: Vec<usize> = input.choices.into_iter().collect::<BTreeSet<_>>().into_iter().collect();
    if choices.iter().any(|c| *c >= p.options.len()) {
        return Err(MiniError::invalid("Choose one of the poll's options."));
    }
    if choices.len() > 1 && !p.multiple {
        return Err(MiniError::invalid("This poll takes one choice."));
    }
    if closed(&p, now).is_some() {
        return Err(conflict("This poll is closed.", "poll_closed"));
    }
    let changed = tx.message_poll_vote(&m.id, &user.id, &choices, now)?;
    Ok((answer(tx, user, &o, &m, now)?, changed.then(|| event(&o, &m))))
}

/// `POST …/{id}/polls/{message}/close`: ends it now, for good. Again changes nothing.
pub fn close(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str) -> MiniResult<(Value, Option<MessageDraft>)> {
    let (o, m, p) = find(tx, user, org_key, id, message)?;
    if m.sender_id != user.id && !is_admin(tx, user, &o.conv.org_id)? {
        return Err(MiniError::forbidden("Only the person who asked a poll, or an org admin, can close it."));
    }
    let now = now_ms();
    let open = closed(&p, now).is_none();
    if open {
        tx.message_poll_close(&m.id, now)?;
    }
    Ok((answer(tx, user, &o, &m, now)?, open.then(|| event(&o, &m))))
}
