//! Conversations and messages (docs/design/collaboration-framework.md § Messaging): channels, direct messages and mail
//! between people and bots, in an org, a workspace or a project.
//!
//! Someone reads a conversation when they answer for one of its member addresses and can still see its scope. A bot
//! address `bot:<owner>/<bot>` belongs to its owner: only the owner sends as it, and the message names the bot in `via`.
//! Messages are append-only with the conversation's next `seq` and idempotent on the sender's `clientId`. Each bot message
//! counts how many bot messages in a row it ends ([`hops_for`]) and the portal refuses past [`MAX_HOPS`], so two bots
//! answering each other always stop.

use super::orgs::{find_project, find_ws};
use super::{audit, find_org};
use crate::events::MessageDraft;
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub const MAX_BODY_BYTES: usize = 16 * 1024;
pub const MAX_SUBJECT_BYTES: usize = 256;
pub const MAX_TITLE_CHARS: usize = 200;
pub const MAX_MEMBERS: usize = 256;
/// The Agent's `MAX_HANDOFF_HOPS`: a run of bot messages ends where a handoff chain would.
pub const MAX_HOPS: i64 = 8;
/// How long a bot's message to another bot still counts toward the hops of a new conversation between them.
pub const CHAIN_WINDOW_MS: i64 = 10 * 60 * 1000;
/// `message.created` carries the message while its whole `data` stays within this; hosts drop larger event details.
pub const INLINE_EVENT_BYTES: usize = 8 * 1024;
pub const DEFAULT_PAGE: usize = 50;
pub const MAX_PAGE: usize = 200;
const MAX_CLIENT_ID_BYTES: usize = 128;
const MAX_VIA_CHARS: usize = 60;
/// How much of a message a mention notification keeps.
const NOTIFICATION_CHARS: usize = 1_000;
/// How much of the last message the mailbox shows.
const PREVIEW_CHARS: usize = 200;
const TOO_LARGE: &str = "messages_too_large";

// ---------------------------------------------------------------- input

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ScopeIn {
    Org {
        #[serde(default)]
        #[allow(dead_code)]
        id: Option<String>,
    },
    Workspace {
        id: String,
    },
    Project {
        id: String,
    },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationIn {
    pub kind: ConversationKind,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub scope: Option<ScopeIn>,
    #[serde(default)]
    pub members: Vec<Address>,
    /// The creator's own address (default `user:<me>`), always a member.
    #[serde(default)]
    pub from: Option<Address>,
    #[serde(default)]
    pub client_id: Option<String>,
    /// A channel that whoever may write in its scope joins by asking for it by title.
    #[serde(default)]
    pub open: bool,
}

#[derive(Debug, Default, Deserialize)]
pub struct MembersIn {
    #[serde(default)]
    pub add: Vec<Address>,
    #[serde(default)]
    pub remove: Vec<Address>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageIn {
    pub body: String,
    #[serde(default)]
    pub subject: Option<String>,
    #[serde(default)]
    pub reply_to: Option<String>,
    #[serde(default)]
    pub from: Option<Address>,
    /// The agent that wrote it for the person (`user:` senders only).
    #[serde(default)]
    pub via: Option<String>,
    #[serde(default)]
    pub client_id: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
pub struct ReadIn {
    #[serde(default)]
    pub seq: Option<i64>,
    #[serde(default, rename = "as")]
    pub as_address: Option<Address>,
}

#[derive(Debug, Default, Deserialize)]
pub struct HistoryQ {
    pub since: Option<i64>,
    pub limit: Option<usize>,
}

#[derive(Debug, Default, Deserialize)]
pub struct ListQ {
    pub kind: Option<ConversationKind>,
}

#[derive(Debug, Default, Deserialize)]
pub struct MailboxQ {
    #[serde(rename = "as")]
    pub as_address: Option<Address>,
}

// ---------------------------------------------------------------- errors

fn coded(e: MiniError, code: &str, mut detail: Value) -> MiniError {
    detail["code"] = json!(code);
    e.with_detail(detail)
}

/// Over a size limit: the route answers `413 too_large`, like collab rooms.
fn too_large(message: impl Into<String>, detail: Value) -> MiniError {
    coded(MiniError::invalid(message), TOO_LARGE, detail)
}

pub fn is_too_large(e: &MiniError) -> bool {
    e.detail.as_ref().and_then(|d| d["code"].as_str()) == Some(TOO_LARGE)
}

fn not_a_member(what: impl Into<String>) -> MiniError {
    coded(MiniError::forbidden(what), "not_a_member", json!({}))
}

fn not_found() -> MiniError {
    MiniError::not_found("Conversation not found.")
}

// ---------------------------------------------------------------- who may read

fn scope_target(org_id: &str, s: &ConversationScope) -> (Perm, Target) {
    match s {
        ConversationScope::Org => (Perm::ReadOrg, Target::Org(org_id.to_string())),
        ConversationScope::Workspace(w) => (Perm::ViewWorkspace, Target::Workspace(w.clone())),
        ConversationScope::Project { project, .. } => (Perm::ViewProject, Target::Project(project.clone())),
    }
}

fn sees_scope(tx: &mut dyn Tx, user: &User, org_id: &str, s: &ConversationScope) -> MiniResult<bool> {
    let (p, target) = scope_target(org_id, s);
    perm::can(tx, user, p, &target)
}

fn answers_for(user: &User, members: &[ConversationMember]) -> bool {
    members.iter().any(|m| m.address.owner() == user.id)
}

/// May `user` read the conversation right now? Used for every event delivery and every inbox read.
pub fn can_read(tx: &mut dyn Tx, user: &User, conversation_id: &str) -> MiniResult<bool> {
    let Some(c) = tx.conversation_by_id(conversation_id)? else {
        return Ok(false);
    };
    let members = tx.conversation_members(&c.id)?;
    Ok(answers_for(user, &members) && sees_scope(tx, user, &c.org_id, &c.scope)?)
}

struct Open {
    conv: ConversationRow,
    members: Vec<ConversationMember>,
}

/// The conversation, when the caller may read it: `404` when they cannot see it at all, `403 not_a_member` when they can
/// see its scope but answer for none of its members.
fn open(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Open> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let conv = tx.conversation_by_id(id)?.filter(|c| c.org_id == org.id).ok_or_else(not_found)?;
    if !sees_scope(tx, user, &conv.org_id, &conv.scope)? {
        return Err(not_found());
    }
    let members = tx.conversation_members(&conv.id)?;
    if !answers_for(user, &members) {
        return Err(not_a_member("You are not in this conversation."));
    }
    Ok(Open { conv, members })
}

/// Guests, and viewers of a workspace or project, read the conversations they are in but do not start or write in them.
fn require_write(tx: &mut dyn Tx, user: &User, org_id: &str, s: &ConversationScope) -> MiniResult<()> {
    let (_, target) = scope_target(org_id, s);
    if perm::can(tx, user, Perm::WriteMessages, &target)? {
        return Ok(());
    }
    Err(coded(MiniError::forbidden("You can read conversations here but not start or write in them."), "read_only", json!({})))
}

/// The caller's own address: `user:<me>` unless they name one of their bots.
fn own_address(user: &User, wanted: Option<Address>) -> MiniResult<Address> {
    let a = wanted.unwrap_or_else(|| Address::User(user.id.clone()));
    if a.owner() != user.id {
        return Err(coded(MiniError::forbidden(format!("You cannot act as {a}.")), "not_your_address", json!({"address": a})));
    }
    Ok(a)
}

/// Every member answers to an active member of the org who can see the scope.
fn check_member(tx: &mut dyn Tx, org_id: &str, scope: &ConversationScope, a: &Address) -> MiniResult<()> {
    let active = tx.org_member(org_id, a.owner())?.is_some_and(|m| m.status == MemberStatus::Active);
    let owner = if active { tx.user_by_id(a.owner())? } else { None };
    let ok = match owner {
        Some(u) => sees_scope(tx, &u, org_id, scope)?,
        None => false,
    };
    if ok {
        Ok(())
    } else {
        Err(coded(MiniError::invalid(format!("{a} cannot join: nobody in this organization who can see it answers for that address.")), "unknown_member", json!({"address": a})))
    }
}

// ---------------------------------------------------------------- clean input

fn clean_client_id(raw: Option<String>) -> MiniResult<Option<String>> {
    match raw.filter(|s| !s.is_empty()) {
        Some(s) if s.len() > MAX_CLIENT_ID_BYTES || s.chars().any(char::is_control) => {
            Err(MiniError::invalid(format!("clientId is 1 to {MAX_CLIENT_ID_BYTES} bytes of text.")))
        }
        other => Ok(other),
    }
}

fn clean_title(raw: Option<String>) -> MiniResult<Option<String>> {
    match raw.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) if t.chars().count() > MAX_TITLE_CHARS || t.contains('\0') => {
            Err(MiniError::invalid(format!("A title is at most {MAX_TITLE_CHARS} characters.")))
        }
        other => Ok(other.map(String::from)),
    }
}

fn clean_subject(raw: Option<&str>) -> MiniResult<Option<String>> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) if s.len() > MAX_SUBJECT_BYTES => Err(too_large(
            format!("A subject is at most {MAX_SUBJECT_BYTES} bytes."),
            json!({"field": "subject", "bytes": s.len(), "maxBytes": MAX_SUBJECT_BYTES}),
        )),
        Some(s) if s.contains(['\0', '\n', '\r']) => Err(MiniError::invalid("A subject is one line of text.")),
        other => Ok(other.map(String::from)),
    }
}

fn check_body(body: &str) -> MiniResult<()> {
    if body.trim().is_empty() {
        return Err(MiniError::invalid("Write a message."));
    }
    if body.len() > MAX_BODY_BYTES {
        return Err(too_large(
            format!("A message is at most {} KB.", MAX_BODY_BYTES / 1024),
            json!({"field": "body", "bytes": body.len(), "maxBytes": MAX_BODY_BYTES}),
        ));
    }
    if body.contains('\0') {
        return Err(MiniError::invalid("A message cannot contain NUL characters."));
    }
    Ok(())
}

fn resolve_scope(tx: &mut dyn Tx, org_id: &str, s: Option<ScopeIn>) -> MiniResult<ConversationScope> {
    match s.unwrap_or(ScopeIn::Org { id: None }) {
        ScopeIn::Org { .. } => Ok(ConversationScope::Org),
        ScopeIn::Workspace { id } => {
            let w = find_ws(tx, &id)?;
            if w.org_id != org_id {
                return Err(MiniError::not_found("Workspace not found."));
            }
            Ok(ConversationScope::Workspace(w.id))
        }
        ScopeIn::Project { id } => {
            let p = find_project(tx, &id)?;
            if p.org_id != org_id {
                return Err(MiniError::not_found("Project not found."));
            }
            Ok(ConversationScope::Project { workspace: p.workspace_id, project: p.id })
        }
    }
}

/// `@{bot:<owner>/<bot>}` in a body. People are found by [`crate::mentions`].
fn bot_mentions(body: &str) -> Vec<Address> {
    body.match_indices("@{bot:")
        .filter_map(|(at, _)| {
            let rest = &body[at + 2..];
            let end = rest.find('}')?;
            Address::parse(&rest[..end])
        })
        .collect()
}

const fn is_bot(a: &Address) -> bool {
    matches!(a, Address::Bot { .. })
}

/// How many bot messages in a row this one would be (docs/design/collaboration-framework.md § Hop cap). A person's
/// message is 0 and ends the run. A bot's is one more than the conversation's latest message when a bot wrote that too,
/// else 1. A conversation's first message carries on from the latest message another bot member sent this bot within
/// [`CHAIN_WINDOW_MS`], so two bots that answer each other with fresh mail stop as well.
fn hops_for(tx: &mut dyn Tx, conv: &ConversationRow, members: &[ConversationMember], from: &Address, now: i64) -> MiniResult<i64> {
    if !is_bot(from) {
        return Ok(0);
    }
    let before = if conv.head > 0 {
        tx.messages_tail(&conv.id, 1)?.pop().filter(|m| is_bot(&m.from)).map(|m| m.hops)
    } else {
        let mut latest = None;
        for m in members.iter().filter(|m| is_bot(&m.address) && m.address != *from) {
            if let Some(x) = tx.message_latest_to(&conv.org_id, &m.address, from, now - CHAIN_WINDOW_MS)? {
                latest = latest.max(Some(x.hops));
            }
        }
        latest
    };
    Ok(before.map_or(1, |h| h + 1))
}

fn chars(s: &str, n: usize) -> String {
    s.chars().take(n).collect()
}

// ---------------------------------------------------------------- views

fn scope_json(org_id: &str, s: &ConversationScope) -> Value {
    match s {
        ConversationScope::Org => json!({"kind": "org", "id": org_id}),
        ConversationScope::Workspace(w) => json!({"kind": "workspace", "id": w}),
        ConversationScope::Project { workspace, project } => json!({"kind": "project", "id": project, "workspaceId": workspace}),
    }
}

/// The conversation as its reader sees it: `mine` lists the member addresses the reader answers for (only `only`, when
/// given) with how much each has not read; `unread` is the largest of those.
fn conversation_json(user: &User, c: &ConversationRow, members: &[ConversationMember], only: Option<&Address>) -> Value {
    let mine: Vec<Value> = members
        .iter()
        .filter(|m| m.address.owner() == user.id && only.is_none_or(|a| *a == m.address))
        .map(|m| json!({"address": m.address, "readSeq": m.read_seq, "unread": (c.head - m.read_seq).max(0)}))
        .collect();
    let unread = mine.iter().filter_map(|m| m["unread"].as_i64()).max().unwrap_or(0);
    let mut v = json!({
        "id": c.id, "org": c.org_id, "kind": c.kind, "scope": scope_json(&c.org_id, &c.scope),
        "members": members.iter().map(|m| &m.address).collect::<Vec<_>>(),
        "createdBy": c.created_by, "createdAt": c.created_at, "head": c.head, "lastAt": c.last_at,
        "mine": mine, "unread": unread,
    });
    if let Some(t) = &c.title {
        v["title"] = json!(t);
    }
    if c.open {
        v["open"] = json!(true);
    }
    v
}

pub fn message_json(m: &MessageRow) -> Value {
    let mut v = json!({
        "id": m.id, "conversation": m.conversation_id, "seq": m.seq, "from": m.from, "body": m.body,
        "mentions": m.mentions, "hops": m.hops, "at": m.at,
    });
    for (k, x) in [("via", &m.via), ("subject", &m.subject), ("replyTo", &m.reply_to), ("clientId", &m.client_id)] {
        if let Some(x) = x {
            v[k] = json!(x);
        }
    }
    v
}

/// One conversation, with `names`: what to call each member (a person's name, a bot's id), so a reader can show who wrote
/// and whom to mention without the org's member list.
fn answer(tx: &mut dyn Tx, user: &User, c: &ConversationRow) -> MiniResult<Value> {
    let members = tx.conversation_members(&c.id)?;
    let mut v = conversation_json(user, c, &members, None);
    let mut names = serde_json::Map::new();
    for m in &members {
        let name = match &m.address {
            Address::Bot { bot, .. } => Some(bot.clone()),
            Address::User(id) => tx.user_by_id(id)?.map(|u| if u.name.trim().is_empty() { u.email } else { u.name }),
        };
        if let Some(n) = name {
            names.insert(m.address.to_string(), json!(n));
        }
    }
    v["names"] = Value::Object(names);
    Ok(json!({"conversation": v}))
}

// ---------------------------------------------------------------- operations

/// `GET /orgs/{org}/conversations?kind=`: the caller's conversations, most recent first.
pub fn list(tx: &mut dyn Tx, user: &User, org_key: &str, q: ListQ) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut out = Vec::new();
    for c in tx.conversations_for_owner(&org.id, &user.id, q.kind)? {
        if sees_scope(tx, user, &c.org_id, &c.scope)? {
            let members = tx.conversation_members(&c.id)?;
            out.push(conversation_json(user, &c, &members, None));
        }
    }
    Ok(json!({"conversations": out}))
}

/// `POST /orgs/{org}/conversations`. A retry of the same request with the same `clientId`, or a second direct message
/// between the same two addresses, answers with the conversation that already exists; a `clientId` reused for another
/// request is `409 client_id_reused`. Asking for an open channel whose title is taken in that scope joins it: the
/// caller's own address becomes a member, and the members they name are only for a channel they start.
pub fn create(tx: &mut dyn Tx, user: &User, org_key: &str, input: ConversationIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let client_id = clean_client_id(input.client_id)?;
    let scope = resolve_scope(tx, &org.id, input.scope)?;
    if !sees_scope(tx, user, &org.id, &scope)? {
        return Err(MiniError::not_found(if matches!(scope, ConversationScope::Project { .. }) { "Project not found." } else { "Workspace not found." }));
    }
    require_write(tx, user, &org.id, &scope)?;
    let from = own_address(user, input.from)?;
    let mut members: BTreeSet<Address> = input.members.into_iter().collect();
    members.insert(from.clone());
    let title = clean_title(input.title)?;
    if input.open && input.kind != ConversationKind::Channel {
        return Err(MiniError::invalid("Only a channel can be open."));
    }
    if let Some(key) = &client_id {
        if let Some(c) = tx.conversation_by_client_id(&org.id, &user.id, key)? {
            // People join and leave an open channel, so its members say nothing about which request this was.
            let now: BTreeSet<Address> = tx.conversation_members(&c.id)?.into_iter().map(|m| m.address).collect();
            if c.kind != input.kind || c.scope != scope || c.title != title || c.open != input.open || (!c.open && now != members) {
                return Err(coded(
                    MiniError::new(ErrorCode::Conflict, "This clientId was already used for another conversation."),
                    "client_id_reused",
                    json!({"conversationId": c.id}),
                ));
            }
            return answer(tx, user, &c);
        }
    }
    if members.len() > MAX_MEMBERS {
        return Err(too_large(format!("A conversation has at most {MAX_MEMBERS} members."), json!({"members": members.len(), "maxMembers": MAX_MEMBERS})));
    }
    let dm_key = match input.kind {
        ConversationKind::Dm => {
            if members.len() != 2 || scope != ConversationScope::Org || title.is_some() {
                return Err(MiniError::invalid("A direct message is between two addresses, org-wide, without a title."));
            }
            Some(members.iter().map(Address::to_string).collect::<Vec<_>>().join(" "))
        }
        ConversationKind::Channel if title.is_none() => return Err(MiniError::invalid("Give the channel a title.")),
        ConversationKind::Channel | ConversationKind::Mail => None,
    };
    let now = now_ms();
    if input.open {
        if let Some(c) = tx.conversation_open_channel(&org.id, &scope, title.as_deref().unwrap_or_default())? {
            check_member(tx, &org.id, &scope, &from)?;
            let current = tx.conversation_members(&c.id)?;
            if !current.iter().any(|m| m.address == from) && current.len() >= MAX_MEMBERS {
                return Err(too_large(format!("A conversation has at most {MAX_MEMBERS} members."), json!({"members": current.len() + 1, "maxMembers": MAX_MEMBERS})));
            }
            if tx.conversation_add_member(&c.id, &from, now)? {
                audit(tx, Some(&org.id), Some(user), "conversation.join", "conversation", &c.id, json!({"address": from}))?;
            }
            return answer(tx, user, &c);
        }
    }
    for a in &members {
        check_member(tx, &org.id, &scope, a)?;
    }
    if let Some(key) = &dm_key {
        if let Some(c) = tx.conversation_by_dm_key(&org.id, key)? {
            return answer(tx, user, &c);
        }
    }
    let row = ConversationRow {
        id: new_id("cnv"),
        org_id: org.id.clone(),
        kind: input.kind,
        title,
        scope,
        dm_key,
        client_id,
        created_by: user.id.clone(),
        created_at: now,
        head: 0,
        last_at: now,
        open: input.open,
    };
    let members: Vec<Address> = members.into_iter().collect();
    tx.conversation_insert(&row, &members)?;
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "conversation.create",
        "conversation",
        &row.id,
        json!({"kind": row.kind, "scope": scope_json(&org.id, &row.scope), "members": members.len(), "open": row.open}),
    )?;
    answer(tx, user, &row)
}

/// `GET /orgs/{org}/conversations/{id}`.
pub fn get(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let o = open(tx, user, org_key, id)?;
    answer(tx, user, &o.conv)
}

/// `POST …/{id}/members {add?, remove?}`. The person who started the conversation (while they may still write in its
/// scope) or an org admin adds and removes members; a member takes their own addresses out (once out, they are an outsider
/// here too: `403 not_a_member`). Adding a member who is there, or removing one who is not, changes nothing. A direct
/// message keeps its two members.
pub fn members(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: MembersIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let conv = tx.conversation_by_id(id)?.filter(|c| c.org_id == org.id).ok_or_else(not_found)?;
    if !sees_scope(tx, user, &org.id, &conv.scope)? {
        return Err(not_found());
    }
    let current = tx.conversation_members(&conv.id)?;
    let admin = perm::can(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let (_, scope_target) = scope_target(&org.id, &conv.scope);
    let manager = admin || (conv.created_by == user.id && perm::can(tx, user, Perm::WriteMessages, &scope_target)?);
    if !manager {
        if !answers_for(user, &current) {
            return Err(not_a_member("You are not in this conversation."));
        }
        if !input.add.is_empty() || input.remove.iter().any(|a| a.owner() != user.id) {
            return Err(coded(
                MiniError::forbidden("Only the person who started this conversation or an org admin can change who is in it."),
                "not_allowed",
                json!({}),
            ));
        }
    }
    if conv.kind == ConversationKind::Dm && !(input.add.is_empty() && input.remove.is_empty()) {
        return Err(MiniError::invalid("A direct message keeps its two members."));
    }
    let add: BTreeSet<Address> = input.add.into_iter().filter(|a| !current.iter().any(|m| m.address == *a)).collect();
    let remove: BTreeSet<Address> = input.remove.into_iter().filter(|a| current.iter().any(|m| m.address == *a)).collect();
    let after = current.len() + add.len() - remove.len();
    if after > MAX_MEMBERS {
        return Err(too_large(format!("A conversation has at most {MAX_MEMBERS} members."), json!({"members": after, "maxMembers": MAX_MEMBERS})));
    }
    for a in &add {
        check_member(tx, &org.id, &conv.scope, a)?;
    }
    let now = now_ms();
    for a in &add {
        tx.conversation_add_member(&conv.id, a, now)?;
    }
    for a in &remove {
        tx.conversation_remove_member(&conv.id, a)?;
    }
    if !add.is_empty() || !remove.is_empty() {
        audit(tx, Some(&org.id), Some(user), "conversation.members", "conversation", &conv.id, json!({"added": add.len(), "removed": remove.len()}))?;
    }
    answer(tx, user, &conv)
}

/// `GET …/{id}/messages?since=&limit=`: with `since`, the first `limit` messages after it and `more` when there are
/// others after those; without, the last `limit` and `more` when older ones exist.
pub fn history(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, q: HistoryQ) -> MiniResult<Value> {
    let Open { conv, .. } = open(tx, user, org_key, id)?;
    let limit = q.limit.unwrap_or(DEFAULT_PAGE).clamp(1, MAX_PAGE);
    let (rows, more) = match q.since {
        Some(since) => {
            let mut rows = tx.messages_after(&conv.id, since.max(0), limit + 1)?;
            let more = rows.len() > limit;
            rows.truncate(limit);
            (rows, more)
        }
        None => {
            let rows = tx.messages_tail(&conv.id, limit)?;
            let more = rows.first().is_some_and(|m| m.seq > 1);
            (rows, more)
        }
    };
    Ok(json!({"conversation": conv.id, "head": conv.head, "messages": rows.iter().map(message_json).collect::<Vec<_>>(), "more": more}))
}

/// `POST …/{id}/messages`. Returns the answer and, for a new message, the `message.created` event to publish once the
/// transaction has committed. A retry with the same `clientId` returns the stored message and announces nothing.
pub fn send(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: MessageIn) -> MiniResult<(Value, Option<MessageDraft>)> {
    let Open { conv, mut members } = open(tx, user, org_key, id)?;
    let from = own_address(user, input.from)?;
    if !members.iter().any(|m| m.address == from) {
        return Err(not_a_member(format!("{from} is not in this conversation.")));
    }
    let subject = clean_subject(input.subject.as_deref())?;
    let client_id = clean_client_id(input.client_id)?;
    if let Some(key) = &client_id {
        if let Some(m) = tx.message_by_client_id(&conv.id, &user.id, key)? {
            if m.from != from || m.body != input.body || m.subject != subject || m.reply_to != input.reply_to {
                return Err(coded(MiniError::new(ErrorCode::Conflict, "This clientId was already used for another message."), "client_id_reused", json!({"messageId": m.id})));
            }
            return Ok((json!({"message": message_json(&m)}), None));
        }
    }
    require_write(tx, user, &conv.org_id, &conv.scope)?;
    check_body(&input.body)?;
    let via = match &from {
        // The bot is named by its address; whatever the client sends as `via` cannot disguise it.
        Address::Bot { bot, .. } => Some(bot.clone()),
        Address::User(_) => match input.via.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
            Some(v) if v.chars().count() > MAX_VIA_CHARS => return Err(MiniError::invalid(format!("via is at most {MAX_VIA_CHARS} characters."))),
            other => other.map(String::from),
        },
    };
    if let Some(parent) = &input.reply_to {
        tx.message_by_id(parent)?
            .filter(|p| p.conversation_id == conv.id)
            .ok_or_else(|| MiniError::not_found("The message you reply to is not in this conversation."))?;
    }
    let now = now_ms();
    let hops = hops_for(tx, &conv, &members, &from, now)?;
    if hops > MAX_HOPS {
        return Err(coded(
            MiniError::invalid(format!("This would be bot message {hops} in a row; bots stop after {MAX_HOPS} until a person writes.")),
            "hop_limit",
            json!({"hops": hops, "maxHops": MAX_HOPS}),
        ));
    }

    // A bot that mentions its own owner is telling them something, so only a person writing as themselves is left out.
    let author = match &from {
        Address::User(id) => id.as_str(),
        Address::Bot { .. } => "",
    };
    let people = crate::mentions::mentioned_members(tx, &conv.org_id, &input.body, author)?;
    let mut mentions: BTreeSet<Address> = people.iter().map(|p| Address::User(p.id.clone())).collect();
    for b in bot_mentions(&input.body) {
        if tx.org_member(&conv.org_id, b.owner())?.is_some_and(|m| m.status == MemberStatus::Active) {
            mentions.insert(b);
        }
    }

    let m = MessageRow {
        id: new_id("msg"),
        conversation_id: conv.id.clone(),
        seq: conv.head + 1,
        from: from.clone(),
        sender_id: user.id.clone(),
        via,
        client_id,
        subject,
        body: input.body,
        mentions: mentions.into_iter().collect(),
        reply_to: input.reply_to,
        hops,
        at: now,
    };
    tx.message_insert(&m)?;
    tx.conversation_mark_read(&conv.id, &from, m.seq)?;
    for person in &people {
        // Anyone who can see an open channel's scope may join it, so a mention brings them in to read it.
        if conv.open && members.len() < MAX_MEMBERS && !answers_for(person, &members) && sees_scope(tx, person, &conv.org_id, &conv.scope)? {
            let a = Address::User(person.id.clone());
            tx.conversation_add_member(&conv.id, &a, now)?;
            members.push(ConversationMember { address: a, read_seq: 0 });
        }
        if answers_for(person, &members) && sees_scope(tx, person, &conv.org_id, &conv.scope)? {
            let about = NotificationAbout::Message { conversation: &conv.id, message: &m.id };
            tx.notification_put(&conv.org_id, about, &person.id, &user.id, &chars(&m.body, NOTIFICATION_CHARS))?;
        }
    }

    let message = message_json(&m);
    let mut data = json!({"conversation": conv.id, "seq": m.seq, "kind": conv.kind, "message": message});
    if data.to_string().len() > INLINE_EVENT_BYTES {
        data = json!({"conversation": conv.id, "seq": m.seq, "kind": conv.kind});
    }
    let (workspace_id, project_id) = match &conv.scope {
        ConversationScope::Org => (None, None),
        ConversationScope::Workspace(w) => (Some(w.clone()), None),
        ConversationScope::Project { workspace, project } => (Some(workspace.clone()), Some(project.clone())),
    };
    let draft = MessageDraft { org_id: conv.org_id.clone(), actor_id: user.id.clone(), conversation_id: conv.id.clone(), workspace_id, project_id, data };
    Ok((json!({"message": message}), Some(draft)))
}

/// `POST …/{id}/read {seq?, as?}`: moves the read mark of one of the caller's addresses forward (to the head by default).
pub fn mark_read(tx: &mut dyn Tx, user: &User, org_key: &str, id: &str, input: ReadIn) -> MiniResult<Value> {
    let Open { conv, members } = open(tx, user, org_key, id)?;
    let who = own_address(user, input.as_address)?;
    let Some(member) = members.iter().find(|m| m.address == who) else {
        return Err(not_a_member(format!("{who} is not in this conversation.")));
    };
    let seq = input.seq.unwrap_or(conv.head).clamp(0, conv.head);
    tx.conversation_mark_read(&conv.id, &who, seq)?;
    let read = member.read_seq.max(seq);
    Ok(json!({"conversation": conv.id, "address": who, "readSeq": read, "unread": conv.head - read}))
}

/// `GET /orgs/{org}/mailbox?as=`: mail where an address the caller answers for (only `as`, when given) is a member,
/// unread first, then the most recent.
pub fn mailbox(tx: &mut dyn Tx, user: &User, org_key: &str, q: MailboxQ) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    if let Some(a) = &q.as_address {
        own_address(user, Some(a.clone()))?;
    }
    let mut items = Vec::new();
    for c in tx.conversations_for_owner(&org.id, &user.id, Some(ConversationKind::Mail))? {
        let members = tx.conversation_members(&c.id)?;
        if let Some(a) = &q.as_address {
            if !members.iter().any(|m| m.address == *a) {
                continue;
            }
        }
        if !sees_scope(tx, user, &c.org_id, &c.scope)? {
            continue;
        }
        let mut v = conversation_json(user, &c, &members, q.as_address.as_ref());
        if let Some(last) = tx.messages_tail(&c.id, 1)?.pop() {
            let mut preview = json!({"id": last.id, "seq": last.seq, "from": last.from, "at": last.at, "preview": chars(&last.body, PREVIEW_CHARS)});
            if let Some(s) = &last.subject {
                preview["subject"] = json!(s);
            }
            v["last"] = preview;
        }
        items.push(v);
    }
    // Stable: within each group the store's most-recent-first order stays.
    items.sort_by_key(|v| v["unread"].as_i64().unwrap_or(0) == 0);
    Ok(json!({"mail": items}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bot_mentions_are_read_from_explicit_addresses_only() {
        let got = bot_mentions("ask @{bot:usr_1/triage} and @{bot:bad} or @{user:usr_2}, then @{bot:usr_3/b.2}");
        assert_eq!(got, vec![Address::Bot { owner: "usr_1".into(), bot: "triage".into() }, Address::Bot { owner: "usr_3".into(), bot: "b.2".into() }]);
        assert!(bot_mentions("@{bot:usr_1/unterminated").is_empty());
    }

    #[test]
    fn addresses_parse_only_in_their_wire_form() {
        assert_eq!(Address::parse("user:usr_1"), Some(Address::User("usr_1".into())));
        assert_eq!(Address::parse("bot:usr_1/b-1").map(|a| a.owner().to_string()), Some("usr_1".into()));
        for bad in ["usr_1", "user:", "bot:usr_1", "bot:/b", "bot:usr_1/", "user:a/b", "bot:a/b/c", "user:a b", "team:x"] {
            assert_eq!(Address::parse(bad), None, "{bad}");
        }
        let a = Address::Bot { owner: "u".into(), bot: "b".into() };
        assert_eq!(serde_json::to_value(&a).unwrap(), json!("bot:u/b"));
        assert_eq!(serde_json::from_value::<Address>(json!("bot:u/b")).unwrap(), a);
        assert!(serde_json::from_value::<Address>(json!("bot:u")).is_err());
    }

    #[test]
    fn subjects_and_bodies_are_bounded() {
        assert!(check_body(&"x".repeat(MAX_BODY_BYTES)).is_ok());
        assert!(is_too_large(&check_body(&"x".repeat(MAX_BODY_BYTES + 1)).unwrap_err()));
        assert!(check_body("  \n").is_err());
        assert!(clean_subject(Some(&"s".repeat(MAX_SUBJECT_BYTES))).is_ok());
        assert!(is_too_large(&clean_subject(Some(&"s".repeat(MAX_SUBJECT_BYTES + 1))).unwrap_err()));
        assert_eq!(clean_subject(Some("  ")).unwrap(), None);
    }
}
