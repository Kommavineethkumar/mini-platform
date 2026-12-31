//! Conversations and messages (docs/design/collaboration-framework.md § Messaging): channels, direct messages and mail
//! between people and bots, in an org, a workspace or a project.
//!
//! Someone reads a conversation when they answer for one of its member addresses and can still see its scope. A bot
//! address `bot:<owner>/<bot>` belongs to its owner: only the owner sends as it, and the message names the bot in `via`.
//! Messages are append-only with the conversation's next `seq` and idempotent on the sender's `clientId`. Each bot message
//! counts how many bot messages in a row it ends ([`hops_for`]) and the portal refuses past [`MAX_HOPS`], so two bots
//! answering each other always stop.

use super::orgs::{find_project, find_ws};
use super::{audit, find_org, find_user};
use crate::events::MessageDraft;
use crate::federation::policy::Peer;
use crate::federation::wire::FedId;
use crate::federation::{self, FedCtx, Reach};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::store::Tx;
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};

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
/// The most `conversations_for_owner` answers with.
const CONVERSATIONS_LISTED: usize = 500;
const MAX_CLIENT_ID_BYTES: usize = 128;
pub(crate) const MAX_VIA_CHARS: usize = 60;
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

pub(super) fn not_a_member(what: impl Into<String>) -> MiniError {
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

fn sees_scope(tx: &mut Tx<'_>, user: &User, org_id: &str, s: &ConversationScope) -> MiniResult<bool> {
    let (p, target) = scope_target(org_id, s);
    perm::can(tx, user, p, &target)
}

pub(super) fn answers_for(user: &User, members: &[ConversationMember]) -> bool {
    members.iter().any(|m| m.address.owner() == user.id)
}

/// `user` reads the messages after this seq: the earliest that any address they answer for joined at. Someone added to
/// mail later reads from then on, not what was said before.
pub(super) fn floor(user: &User, members: &[ConversationMember]) -> i64 {
    members.iter().filter(|m| m.address.owner() == user.id).map(|m| m.from_seq).min().unwrap_or(0)
}

/// May `user` read the conversation right now? Used for every event delivery and every inbox read.
pub fn can_read(tx: &mut Tx<'_>, user: &User, conversation_id: &str) -> MiniResult<bool> {
    can_read_seq(tx, user, conversation_id, None)
}

/// [`can_read`], and when `seq` is given, that message too (it is after the reader joined).
pub fn can_read_seq(tx: &mut Tx<'_>, user: &User, conversation_id: &str, seq: Option<i64>) -> MiniResult<bool> {
    let Some(c) = tx.conversation_by_id(conversation_id)? else {
        return Ok(false);
    };
    let members = tx.conversation_members(&c.id)?;
    Ok(answers_for(user, &members) && seq.is_none_or(|s| s > floor(user, &members)) && sees_scope(tx, user, &c.org_id, &c.scope)?)
}

pub(super) struct Open {
    pub(super) conv: ConversationRow,
    pub(super) members: Vec<ConversationMember>,
}

/// The conversation, when the caller may read it: `404` when they cannot see it at all, `403 not_a_member` when they can
/// see its scope but answer for none of its members.
pub(super) fn open(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Open> {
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
pub(super) fn require_write(tx: &mut Tx<'_>, user: &User, org_id: &str, s: &ConversationScope) -> MiniResult<()> {
    let (_, target) = scope_target(org_id, s);
    if perm::can(tx, user, Perm::WriteMessages, &target)? {
        return Ok(());
    }
    Err(coded(MiniError::forbidden("You can read conversations here but not start or write in them."), "read_only", json!({})))
}

/// The caller's own address: `user:<me>` unless they name one of their bots. Written with this portal's host, it is the
/// local address; on another portal it is never the caller's.
fn own_address(user: &User, wanted: Option<Address>, fed: &FedCtx) -> MiniResult<Address> {
    let a = match wanted {
        Some(a) => fed.localize(a),
        None => Address::user(&user.id).ok_or_else(|| MiniError::internal("this user's id cannot be an address"))?,
    };
    if !fed.enabled {
        a.require_local()?;
    }
    if a.owner() != user.id {
        return Err(coded(MiniError::forbidden(format!("You cannot act as {a}.")), "not_your_address", json!({"address": a})));
    }
    Ok(a)
}

/// Every member answers to an active member of the org who can see the scope.
fn check_member(tx: &mut Tx<'_>, org_id: &str, scope: &ConversationScope, a: &Address) -> MiniResult<()> {
    let active = tx.org_member(org_id, &a.owner())?.is_some_and(|m| m.status == MemberStatus::Active);
    let owner = if active { tx.user_by_id(&a.owner())? } else { None };
    let ok = match owner {
        Some(u) => sees_scope(tx, &u, org_id, scope)?,
        None => false,
    };
    if ok {
        Ok(())
    } else {
        Err(unknown_member(a))
    }
}

/// Someone else's bot while the org does not share bots is theirs alone: nobody else writes to it or adds it to a conversation
/// (the same refusal a task gets, `bot_not_shared`).
fn check_bot_shared(tx: &mut Tx<'_>, user: &User, org_id: &str, a: &Address) -> MiniResult<()> {
    if crate::service::bots::hidden_from(tx, &user.id, org_id, a)? {
        return Err(MiniError::invalid("Bots are not shared in this organisation: only their owner writes to them.").with_detail(json!({"code": "bot_not_shared"})));
    }
    Ok(())
}

/// The members outside the org, by where they are reached: another org of this portal (`local`) or another portal. Each
/// needs federation on, a conversation that can have them (mail or a direct message, org-wide) and the org's policy to
/// allow their portal (or, here, their org). A local address outside the org counts only when `local` holds it (a person
/// named to start a conversation, or recorded as outside it); any other is left to `check_member`, as before federation.
fn outside_members<'a>(
    tx: &mut Tx<'_>,
    org: &Org,
    conv: (ConversationKind, &ConversationScope, Option<&FedId>),
    addresses: impl IntoIterator<Item = &'a Address>,
    local: &BTreeSet<Address>,
    fed: &FedCtx,
) -> MiniResult<BTreeMap<Peer, Vec<Address>>> {
    let (kind, scope, origin) = conv;
    let mut out: BTreeMap<Peer, Vec<Address>> = BTreeMap::new();
    for a in addresses {
        if a.is_local() && !local.contains(a) {
            continue;
        }
        let peer = match federation::reach(tx, &org.id, a)? {
            Reach::Here => continue,
            Reach::Local if !local.contains(a) => continue,
            Reach::Local => Peer::Local,
            Reach::Remote(h) => Peer::Remote(h),
        };
        if !fed.enabled {
            return Err(match peer {
                Peer::Local => unknown_member(a),
                Peer::Remote(_) => federation::disabled(a),
            });
        }
        if matches!(peer, Peer::Remote(_)) && fed.host.is_none() {
            return Err(federation::coded(
                MiniError::invalid("This portal has no public HTTPS address, so it reaches only the other organisations on it."),
                "federation_unavailable",
                json!({"address": a}),
            ));
        }
        out.entry(peer).or_default().push(a.clone());
    }
    if out.is_empty() {
        return Ok(out);
    }
    let any = out.values().flatten().next().cloned();
    if kind == ConversationKind::Channel {
        return Err(federation::coded(
            MiniError::invalid("A channel is for this organisation: write to people outside it by mail or direct message."),
            "federation_kind",
            json!({"address": any}),
        ));
    }
    if *scope != ConversationScope::Org {
        return Err(federation::coded(
            MiniError::invalid("Mail with people outside this organisation is org-wide, not in a workspace or project."),
            "federation_scope",
            json!({"address": any}),
        ));
    }
    let policy = federation::org_policy(tx, &org.id)?;
    for (peer, list) in &out {
        for a in list {
            let their_org = match peer {
                Peer::Local => {
                    let found = match origin {
                        Some(o) => federation::recipient_org(tx, o, a)?,
                        None => federation::receive_org(tx, &a.owner())?,
                    };
                    Some(found.ok_or_else(|| unknown_member(a))?.id)
                }
                Peer::Remote(_) => None,
            };
            if !policy.reaches(peer, their_org.as_deref()) {
                return Err(federation::denied(a, peer));
            }
        }
    }
    Ok(out)
}

fn unknown_member(a: &Address) -> MiniError {
    coded(MiniError::invalid(format!("{a} cannot join: nobody in this organisation who can see it answers for that address.")), "unknown_member", json!({"address": a}))
}

// ---------------------------------------------------------------- clean input

pub(crate) fn clean_client_id(raw: Option<String>) -> MiniResult<Option<String>> {
    match raw.filter(|s| !s.is_empty()) {
        Some(s) if s.len() > MAX_CLIENT_ID_BYTES || s.chars().any(char::is_control) => {
            Err(MiniError::invalid(format!("clientId is 1 to {MAX_CLIENT_ID_BYTES} bytes of text.")))
        }
        other => Ok(other),
    }
}

pub(crate) fn clean_title(raw: Option<String>) -> MiniResult<Option<String>> {
    match raw.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(t) if t.chars().count() > MAX_TITLE_CHARS || t.contains('\0') => {
            Err(MiniError::invalid(format!("A title is at most {MAX_TITLE_CHARS} characters.")))
        }
        other => Ok(other.map(String::from)),
    }
}

pub(crate) fn clean_subject(raw: Option<&str>) -> MiniResult<Option<String>> {
    match raw.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) if s.len() > MAX_SUBJECT_BYTES => Err(too_large(
            format!("A subject is at most {MAX_SUBJECT_BYTES} bytes."),
            json!({"field": "subject", "bytes": s.len(), "maxBytes": MAX_SUBJECT_BYTES}),
        )),
        Some(s) if s.contains(['\0', '\n', '\r']) => Err(MiniError::invalid("A subject is one line of text.")),
        other => Ok(other.map(String::from)),
    }
}

pub(crate) fn check_body(body: &str) -> MiniResult<()> {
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

fn resolve_scope(tx: &mut Tx<'_>, org_id: &str, s: Option<ScopeIn>) -> MiniResult<ConversationScope> {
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

/// `@{bot:<owner>/<bot>}` in a body: bots on this portal only. People are found by [`crate::mentions`].
fn bot_mentions(body: &str) -> Vec<Address> {
    body.match_indices("@{bot:")
        .filter_map(|(at, _)| {
            let rest = &body[at + 2..];
            let end = rest.find('}')?;
            Address::parse(&rest[..end]).filter(Address::is_local)
        })
        .collect()
}

/// How many bot messages in a row this one would be (docs/design/collaboration-framework.md § Hop cap). A person's
/// message is 0 and ends the run. A bot's is one more than the conversation's latest message when a bot wrote that too,
/// else 1. A conversation's first message carries on from the latest message any other bot sent this bot within
/// [`CHAIN_WINDOW_MS`], so bots that answer each other with fresh mail stop as well, in pairs or in a ring.
pub(crate) fn hops_for(tx: &mut Tx<'_>, conv: &ConversationRow, from: &Address, now: i64) -> MiniResult<i64> {
    if !from.is_bot() {
        return Ok(0);
    }
    // A notice the portal wrote carries the hops of the message it is about, so it neither ends nor starts a run.
    let before = if conv.head > 0 {
        tx.messages_tail(&conv.id, 1)?.pop().filter(|m| m.from.is_bot() || (m.from.is_system() && m.hops > 0)).map(|m| m.hops)
    } else {
        tx.message_latest_bot_to(&conv.org_id, from, now - CHAIN_WINDOW_MS)?.map(|m| m.hops)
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
    for (k, x) in [("edited", m.edited_at), ("removed", m.removed_at)] {
        if let Some(x) = x {
            v[k] = json!(x);
        }
    }
    v
}

/// Where each member is, as this portal knows it: `org` (an active member of the conversation's org, or one of their bots),
/// `local` (another org on this portal) or the other portal's host. A reader decides by it whose words a thread holds (a bot's
/// results rule); a member it does not name counts as from outside.
/// Prefetches active org membership for all local member addresses across a batch of conversations
/// in ONE query, then resolves `origins` with zero DB round-trips per conversation.
fn member_origins_from_active(
    members: &[ConversationMember],
    active_users: &std::collections::HashSet<String>,
) -> Value {
    let mut out = serde_json::Map::with_capacity(members.len());
    for m in members {
        if matches!(m.address, Address::System(_)) {
            continue;
        }
        let origin = if let Some(h) = m.address.host() {
            Value::String(h.to_string())
        } else if active_users.contains(m.address.owner().as_ref()) {
            Value::String("org".to_string())
        } else {
            Value::String("local".to_string())
        };
        out.insert(m.address.to_string(), origin);
    }
    Value::Object(out)
}

fn prefetch_active_members<'a>(
    tx: &mut Tx<'_>,
    org_id: &str,
    member_lists: impl Iterator<Item = &'a [ConversationMember]>,
) -> MiniResult<std::collections::HashSet<String>> {
    let mut uniq: std::collections::HashSet<String> = std::collections::HashSet::new();
    for list in member_lists {
        for m in list {
            if !matches!(m.address, Address::System(_)) && m.address.host().is_none() {
                uniq.insert(m.address.owner().into_owned());
            }
        }
    }
    if uniq.is_empty() {
        return Ok(std::collections::HashSet::new());
    }
    let refs: Vec<&str> = uniq.iter().map(String::as_str).collect();
    tx.active_org_members_of(org_id, &refs)
}

/// One conversation, with `names`: what to call each member (a person's name, a bot's id), so a reader can show who wrote
/// and whom to mention without the org's member list.
fn answer(tx: &mut Tx<'_>, user: &User, c: &ConversationRow) -> MiniResult<Value> {
    let members = tx.conversation_members(&c.id)?;
    let mut v = conversation_json(user, c, &members, None);
    let active_users = prefetch_active_members(tx, &c.org_id, std::iter::once(members.as_slice()))?;
    v["origins"] = member_origins_from_active(&members, &active_users);
    let mut names = serde_json::Map::new();
    let local_user_ids: Vec<&str> = members
        .iter()
        .filter_map(|m| match &m.address {
            Address::User { id, host: None } => Some(id.as_str()),
            _ => None,
        })
        .collect();
    let users_by_id: HashMap<String, User> = tx
        .users_by_ids(&local_user_ids)?
        .into_iter()
        .map(|u| (u.id.clone(), u))
        .collect();
    for m in &members {
        let name = match &m.address {
            Address::Bot { bot, .. } => Some(bot.clone()),
            // A remote address names someone on another portal, never the local user with the same id.
            Address::User { id, host: None } => users_by_id
                .get(id)
                .map(|u| if u.name.trim().is_empty() { u.email.clone() } else { u.name.clone() }),
            Address::User { .. } | Address::System(_) => None,
        };
        if let Some(n) = name {
            names.insert(m.address.to_string(), json!(n));
        }
    }
    v["names"] = Value::Object(names);
    Ok(json!({"conversation": v}))
}

// ---------------------------------------------------------------- operations

/// The conversations of the org the caller is in and may read now, most recent first, and whether the store gave all it gives
/// at once, so that older ones may be left out.
pub(super) fn readable(tx: &mut Tx<'_>, user: &User, org_key: &str, kind: Option<ConversationKind>) -> MiniResult<(Org, Vec<ConversationRow>, bool)> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    // Each scope is checked once.
    let mut sees: HashMap<String, bool> = HashMap::new();
    let mut listed = Vec::new();
    let all = tx.conversations_for_owner(&org.id, &user.id, kind)?;
    let capped = all.len() >= CONVERSATIONS_LISTED;
    for c in all {
        let key = match &c.scope {
            ConversationScope::Org => String::new(),
            ConversationScope::Workspace(w) => format!("w:{w}"),
            ConversationScope::Project { project, .. } => format!("p:{project}"),
        };
        let ok = match sees.get(&key) {
            Some(ok) => *ok,
            None => {
                let ok = sees_scope(tx, user, &c.org_id, &c.scope)?;
                sees.insert(key, ok);
                ok
            }
        };
        if ok {
            listed.push(c);
        }
    }
    Ok((org, listed, capped))
}

/// `GET /orgs/{org}/conversations?kind=`: the caller's conversations, most recent first.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str, q: ListQ) -> MiniResult<Value> {
    let (org, listed, _) = readable(tx, user, org_key, q.kind)?;
    // The members of every listed conversation come in one read.
    let ids: Vec<&str> = listed.iter().map(|c| c.id.as_str()).collect();
    let mut members: HashMap<String, Vec<ConversationMember>> = HashMap::new();
    for (id, m) in tx.conversation_members_of(&ids)? {
        members.entry(id).or_default().push(m);
    }
    let active_users = prefetch_active_members(
        tx,
        &org.id,
        members.values().map(Vec::as_slice),
    )?;
    let mut out = Vec::with_capacity(listed.len());
    for c in &listed {
        let members = members.remove(&c.id).unwrap_or_default();
        let mut v = conversation_json(user, c, &members, None);
        v["origins"] = member_origins_from_active(&members, &active_users);
        out.push(v);
    }
    Ok(json!({"conversations": out}))
}

/// `POST /orgs/{org}/conversations`. A retry of the same request with the same `clientId`, or a second direct message
/// between the same two addresses, answers with the conversation that already exists; a `clientId` reused for another
/// request is `409 client_id_reused`. Asking for an open channel whose title is taken in that scope joins it: the
/// caller's own address becomes a member, and the members they name are only for a channel they start. With federation on,
/// mail and direct messages may name people outside the org, on this portal or another (`outside_members`).
pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, input: ConversationIn, fed: &FedCtx) -> MiniResult<Value> {
    Ok(start(tx, user, org_key, input, fed)?.0)
}

/// [`create`], with what to tell the people a new channel starts with: it is in their lists before anybody wrote there. A
/// direct message says nothing until its first message, and whoever joins an open channel knows it already.
pub fn start(tx: &mut Tx<'_>, user: &User, org_key: &str, input: ConversationIn, fed: &FedCtx) -> MiniResult<(Value, Option<PeopleChanged>)> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let client_id = clean_client_id(input.client_id)?;
    let scope = resolve_scope(tx, &org.id, input.scope)?;
    if !sees_scope(tx, user, &org.id, &scope)? {
        return Err(MiniError::not_found(if matches!(scope, ConversationScope::Project { .. }) { "Project not found." } else { "Workspace not found." }));
    }
    require_write(tx, user, &org.id, &scope)?;
    let from = own_address(user, input.from, fed)?;
    let named: Vec<Address> = input.members.into_iter().map(|a| fed.localize(a)).collect();
    if !fed.enabled {
        for a in &named {
            a.require_local()?;
        }
    }
    let mut members: BTreeSet<Address> = named.into_iter().collect();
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
            return Ok((answer(tx, user, &c)?, None));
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
            if tx.conversation_add_member(&c.id, &from, now, 0)? {
                audit(tx, Some(&org.id), Some(user), "conversation.join", "conversation", &c.id, json!({"address": from}))?;
            }
            return Ok((answer(tx, user, &c)?, None));
        }
    }
    let outside = outside_members(tx, &org, (input.kind, &scope, None), &members, &members, fed)?;
    let outside: BTreeSet<Address> = outside.into_values().flatten().collect();
    for a in members.iter().filter(|a| !outside.contains(*a)) {
        check_member(tx, &org.id, &scope, a)?;
        check_bot_shared(tx, user, &org.id, a)?;
    }
    if let Some(key) = &dm_key {
        if let Some(c) = tx.conversation_by_dm_key(&org.id, key)? {
            return Ok((answer(tx, user, &c)?, None));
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
    for a in outside.iter().filter(|a| a.is_local()) {
        tx.fed_outside_add(&row.id, a)?;
    }
    audit(
        tx,
        Some(&org.id),
        Some(user),
        "conversation.create",
        "conversation",
        &row.id,
        json!({"kind": row.kind, "scope": scope_json(&org.id, &row.scope), "members": members.len(), "open": row.open, "outside": outside.len()}),
    )?;
    let news = (row.kind == ConversationKind::Channel && members.len() > 1)
        .then(|| PeopleChanged { about: draft_of(&row, &user.id, 0, json!({"conversation": row.id})), out: Vec::new() });
    Ok((answer(tx, user, &row)?, news))
}

/// `GET /orgs/{org}/conversations/{id}`.
pub fn get(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let o = open(tx, user, org_key, id)?;
    answer(tx, user, &o.conv)
}

/// `POST …/{id}/members {add?, remove?}`. The person who started the conversation (while they are in it and may still write
/// in its scope) or an org admin adds and removes members; a member takes their own addresses out (once out, they are an outsider
/// here too: `403 not_a_member`). Adding a member who is there, or removing one who is not, changes nothing. A direct
/// message keeps its two members.
pub fn members(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: MembersIn, fed: &FedCtx) -> MiniResult<(Value, Option<PeopleChanged>)> {
    let input = MembersIn { add: input.add.into_iter().map(|a| fed.localize(a)).collect(), remove: input.remove.into_iter().map(|a| fed.localize(a)).collect() };
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let conv = tx.conversation_by_id(id)?.filter(|c| c.org_id == org.id).ok_or_else(not_found)?;
    if !sees_scope(tx, user, &org.id, &conv.scope)? {
        return Err(not_found());
    }
    let current = tx.conversation_members(&conv.id)?;
    let admin = perm::can(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    let (_, scope_target) = scope_target(&org.id, &conv.scope);
    // Also for whoever started it: taken out, they do not add themself back to what was said since.
    if !admin && !answers_for(user, &current) {
        return Err(not_a_member("You are not in this conversation."));
    }
    let manager = admin || (conv.created_by == user.id && perm::can(tx, user, Perm::WriteMessages, &scope_target)?);
    if !manager {
        if !input.add.is_empty() || input.remove.iter().any(|a| a.owner() != user.id) {
            return Err(coded(
                MiniError::forbidden("Only the person who started this conversation or an org admin can change who is in it."),
                "not_allowed",
                json!({}),
            ));
        }
    }
    if !fed.enabled {
        for a in input.add.iter().chain(&input.remove) {
            a.require_local()?;
        }
    }
    if conv.kind == ConversationKind::Dm && !(input.add.is_empty() && input.remove.is_empty()) {
        return Err(MiniError::invalid("A direct message keeps its two members."));
    }
    // Who is in a conversation is decided where it started; another org's or portal's inbox refuses anyone else.
    if !input.add.is_empty() && tx.fed_copy_origin(&conv.id)?.is_some() {
        return Err(coded(
            MiniError::forbidden("This conversation started outside this organisation: only the people there can add someone to it."),
            "not_origin",
            json!({}),
        ));
    }
    let add: BTreeSet<Address> = input.add.into_iter().filter(|a| !current.iter().any(|m| m.address == *a)).collect();
    let remove: BTreeSet<Address> = input.remove.into_iter().filter(|a| current.iter().any(|m| m.address == *a)).collect();
    let after = current.len() + add.len() - remove.len();
    if after > MAX_MEMBERS {
        return Err(too_large(format!("A conversation has at most {MAX_MEMBERS} members."), json!({"members": after, "maxMembers": MAX_MEMBERS})));
    }
    let origin = federation::origin_of(tx, &conv.id)?;
    let outside = outside_members(tx, &org, (conv.kind, &conv.scope, Some(&origin)), &add, &add, fed)?;
    let outside: BTreeSet<Address> = outside.into_values().flatten().collect();
    for a in add.iter().filter(|a| !outside.contains(*a)) {
        check_member(tx, &org.id, &conv.scope, a)?;
        check_bot_shared(tx, user, &org.id, a)?;
    }
    let now = now_ms();
    // Mail is read from the moment one is added; a channel shows its history.
    let from_seq = if conv.kind == ConversationKind::Channel { 0 } else { conv.head };
    for a in &add {
        tx.conversation_add_member(&conv.id, a, now, from_seq)?;
        if outside.contains(a) && a.is_local() {
            tx.fed_outside_add(&conv.id, a)?;
        }
    }
    for a in &remove {
        tx.conversation_remove_member(&conv.id, a)?;
    }
    if add.is_empty() && remove.is_empty() {
        return Ok((answer(tx, user, &conv)?, None));
    }
    audit(tx, Some(&org.id), Some(user), "conversation.members", "conversation", &conv.id, json!({"added": add.len(), "removed": remove.len()}))?;
    let now_in = tx.conversation_members(&conv.id)?;
    let mut out: Vec<String> = remove.iter().filter(|a| a.is_local()).map(|a| a.owner().to_string()).collect();
    out.retain(|u| !now_in.iter().any(|m| m.address.is_local() && m.address.owner() == u.as_str()));
    out.dedup();
    let news = PeopleChanged { about: draft_of(&conv, &user.id, conv.head, json!({"conversation": conv.id})), out };
    Ok((answer(tx, user, &conv)?, Some(news)))
}

/// Who is in a conversation changed: told to everyone in it, and to whoever was taken out (`out`), who no longer hears it.
pub struct PeopleChanged {
    pub about: MessageDraft,
    pub out: Vec<String>,
}

/// Takes somebody who leaves the org, and their bots, out of its channels: back later, perhaps as a guest, they are not in a
/// private one again with all that was said meanwhile until somebody adds them. Direct messages and mail keep their people.
pub(super) fn leave_channels(tx: &mut Tx<'_>, org_id: &str, user_id: &str) -> MiniResult<()> {
    loop {
        let channels = tx.conversations_for_owner(org_id, user_id, Some(ConversationKind::Channel))?;
        let mut left = false;
        for c in channels {
            for m in tx.conversation_members(&c.id)?.into_iter().filter(|m| m.address.owner() == user_id) {
                left |= tx.conversation_remove_member(&c.id, &m.address)?;
            }
        }
        // The list is capped, so ask again until nobody is left to take out.
        if !left {
            return Ok(());
        }
    }
}

/// The same for somebody taken off a workspace or one of its projects: they and their bots leave the channels there that they
/// see no more. Whoever still sees one (an admin of the org, a project's own member) stays in it.
pub(super) fn leave_unseen_channels(tx: &mut Tx<'_>, org_id: &str, workspace: &str, user_id: &str) -> MiniResult<()> {
    let channels = tx.channels_of_owner_in_workspace(workspace, user_id)?;
    if channels.is_empty() {
        return Ok(());
    }
    let user = find_user(tx, user_id)?;
    for c in channels {
        if sees_scope(tx, &user, org_id, &c.scope)? {
            continue;
        }
        for m in tx.conversation_members(&c.id)?.into_iter().filter(|m| m.address.owner() == user_id) {
            tx.conversation_remove_member(&c.id, &m.address)?;
        }
    }
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct RenameIn {
    pub title: String,
    /// The name it had when the person began: with another one by now, somebody else renamed it first. Left out by older Minis.
    #[serde(default)]
    pub was: Option<String>,
}

/// `PATCH …/{id} {title, was?}`: another name for a channel, from whoever may change who is in it. The event is there when the
/// name changed. An open channel keeps its own: apps and people join one by asking for its title, so with another it would
/// be started again beside this one.
pub fn rename(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: RenameIn) -> MiniResult<(Value, Option<MessageDraft>)> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let mut conv = tx.conversation_by_id(id)?.filter(|c| c.org_id == org.id).ok_or_else(not_found)?;
    if !sees_scope(tx, user, &org.id, &conv.scope)? {
        return Err(not_found());
    }
    let (_, scope_target) = scope_target(&org.id, &conv.scope);
    let admin = perm::can(tx, user, Perm::ManageMembers, &Target::Org(org.id.clone()))?;
    // Also for whoever started it: taken out, they do not read it any more, so its name is not theirs to change.
    if !admin && !answers_for(user, &tx.conversation_members(&conv.id)?) {
        return Err(not_a_member("You are not in this conversation."));
    }
    if !admin && !(conv.created_by == user.id && perm::can(tx, user, Perm::WriteMessages, &scope_target)?) {
        let error = MiniError::forbidden("Only the person who started this channel or an org admin can rename it.");
        return Err(coded(error, "not_allowed", json!({})));
    }
    if conv.kind != ConversationKind::Channel {
        return Err(MiniError::invalid("Only a channel can be renamed."));
    }
    if conv.open {
        return Err(MiniError::invalid("This channel is found by its name, so the name stays."));
    }
    // The people where it started would go on reading the old name.
    if tx.fed_copy_origin(&conv.id)?.is_some() {
        let error = MiniError::forbidden("This conversation started outside this organisation: only the people there can rename it.");
        return Err(coded(error, "not_origin", json!({})));
    }
    let title = clean_title(Some(input.title))?.ok_or_else(|| MiniError::invalid("Give the channel a title."))?;
    if conv.title.as_deref() == Some(title.as_str()) {
        return Ok((answer(tx, user, &conv)?, None));
    }
    if input.was.is_some_and(|was| conv.title.as_deref() != Some(was.as_str())) {
        let now = conv.title.clone().unwrap_or_default();
        return Err(coded(super::conflict(format!("Somebody renamed this channel meanwhile. It is called “{now}” now.")), "renamed", json!({"title": now})));
    }
    tx.conversation_rename(&conv.id, &title)?;
    conv.title = Some(title);
    audit(tx, Some(&org.id), Some(user), "conversation.renamed", "conversation", &conv.id, json!({}))?;
    // Everyone in a channel reads it from its start, so its first message stands for all of them, also before there is one.
    let event = draft_of(&conv, &user.id, conv.head.max(1), json!({"conversation": conv.id}));
    Ok((answer(tx, user, &conv)?, Some(event)))
}

/// One received federation message in a DM, read as the caller's human address, not a bot they own.
pub(crate) fn received_partner_message(
    tx: &mut Tx<'_>, user: &User, org: &str, conversation: &str, message: &str,
) -> MiniResult<FedId> {
    let Open { conv, members } = open(tx, user, org, conversation)?;
    let person = Address::user(&user.id).ok_or_else(not_found)?;
    let joined = members.iter().find(|m| m.address == person && conv.kind == ConversationKind::Dm)
        .ok_or_else(not_found)?;
    let msg = tx.message_by_id(message)?.filter(|m| m.conversation_id == conv.id && m.seq > joined.from_seq)
        .ok_or_else(not_found)?;
    let key = tx.fed_message_key(&msg.id)?.and_then(|key| FedId::parse(&key)).ok_or_else(not_found)?;
    let (Peer::Remote(origin), Address::User { host: Some(from), .. }) = (&key.portal, &msg.from) else {
        return Err(not_found());
    };
    if origin != from { return Err(not_found()); }
    Ok(key)
}

/// `GET …/{id}/messages?since=&limit=`: with `since`, the first `limit` messages after it and `more` when there are
/// others after those; without, the last `limit` and `more` when older ones exist.
pub fn history(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, q: HistoryQ) -> MiniResult<Value> {
    let Open { conv, members } = open(tx, user, org_key, id)?;
    let floor = floor(user, &members);
    let limit = q.limit.unwrap_or(DEFAULT_PAGE).clamp(1, MAX_PAGE);
    let (rows, more) = match q.since {
        Some(since) => {
            let mut rows = tx.messages_after(&conv.id, since.max(floor), limit + 1)?;
            let more = rows.len() > limit;
            rows.truncate(limit);
            (rows, more)
        }
        None => {
            let mut rows = tx.messages_tail(&conv.id, limit)?;
            rows.retain(|m| m.seq > floor);
            let more = rows.first().is_some_and(|m| m.seq > floor + 1);
            (rows, more)
        }
    };
    let msg_ids: Vec<&str> = rows.iter().map(|m| m.id.as_str()).collect();
    let (mut fed_keys, mut fed_notices) = tx.fed_message_meta_of(&msg_ids)?;
    let mut messages = Vec::with_capacity(rows.len());
    for m in &rows {
        let mut v = message_json(m);
        if let Some(origin) = fed_keys.remove(&m.id).and_then(|k| FedId::parse(&k)) {
            v["origin"] = json!(origin.portal);
        } else if let Some(n) = fed_notices.remove(&m.id) {
            v["notice"] = n;
        }
        messages.push(v);
    }
    Ok(json!({"conversation": conv.id, "head": conv.head, "messages": messages, "more": more}))
}

/// `GET …/{id}/messages/{message}`: one message as it reads now, for whoever may read it there: a link to it shows its words.
/// One from before they joined is not found, as one that never was.
pub fn one(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, message: &str) -> MiniResult<Value> {
    let Open { conv, members } = open(tx, user, org_key, id)?;
    let floor = floor(user, &members);
    let m = tx.message_by_id(message)?.filter(|m| m.conversation_id == conv.id && m.seq > floor).ok_or_else(not_found)?;
    Ok(json!({"message": message_json(&m)}))
}

/// Zero-allocation byte counter that short-circuits as soon as serialized JSON exceeds `limit`.
struct LimitCounter {
    bytes: usize,
    limit: usize,
}
impl std::io::Write for LimitCounter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        self.bytes += buf.len();
        if self.bytes > self.limit {
            return Err(std::io::Error::other("limit"));
        }
        Ok(buf.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn exceeds_inline_bytes(v: &Value, limit: usize) -> bool {
    let mut w = LimitCounter { bytes: 0, limit };
    serde_json::to_writer(&mut w, v).is_err() || w.bytes > limit
}

/// `message.created` for message `message` (its JSON) in `conv`: the whole message while it is small enough.
pub(crate) fn draft(conv: &ConversationRow, actor_id: &str, message: Value) -> MessageDraft {
    let seq = message["seq"].clone();
    let mut data = json!({"conversation": conv.id, "seq": seq, "kind": conv.kind, "message": message});
    if exceeds_inline_bytes(&data, INLINE_EVENT_BYTES) {
        data = json!({"conversation": conv.id, "seq": seq, "kind": conv.kind});
    }
    let seq = seq.as_i64().unwrap_or(0);
    draft_of(conv, actor_id, seq, data)
}

/// An event about message `seq` of `conv`, for whoever may read that message.
pub(super) fn draft_of(conv: &ConversationRow, actor_id: &str, seq: i64, data: Value) -> MessageDraft {
    let (workspace_id, project_id) = match &conv.scope {
        ConversationScope::Org => (None, None),
        ConversationScope::Workspace(w) => (Some(w.clone()), None),
        ConversationScope::Project { workspace, project } => (Some(workspace.clone()), Some(project.clone())),
    };
    MessageDraft { org_id: conv.org_id.clone(), actor_id: actor_id.to_string(), conversation_id: conv.id.clone(), seq, workspace_id, project_id, data }
}

/// Read only the caller's own committed chat receipt. It is not a send attempt or disclosure of the body,
/// and absence does not prove a client-side attempt will never arrive.
pub fn read_send_receipt(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, client_id: &str) -> MiniResult<Value> {
    let Open { conv, members } = open(tx, user, org_key, id)?;
    if !(1..=MAX_CLIENT_ID_BYTES).contains(&client_id.len())
        || !client_id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')) {
        return Err(MiniError::invalid("Provide the original send's client ID."));
    }
    let author = Address::user(&user.id).ok_or_else(not_found)?;
    let Some(message) = tx.message_by_client_id(&conv.id, &user.id, client_id)?
        .filter(|message| message.from == author && message.seq > floor(user, &members))
    else {
        return Err(not_found());
    };
    Ok(json!({"receipt": {
        "messageId": message.id, "conversationId": conv.id, "clientId": client_id,
        "from": message.from, "seq": message.seq, "at": message.at,
    }}))
}

/// `POST …/{id}/messages`. Returns the answer and, for a new message, the `message.created` event to publish once the
/// transaction has committed. A retry with the same `clientId` returns the stored message and announces nothing. A message
/// for members outside the org is queued for them in the same transaction (`federation::outbox`).
pub fn send(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: MessageIn, fed: &FedCtx) -> MiniResult<(Value, Option<MessageDraft>)> {
    let Open { conv, mut members } = open(tx, user, org_key, id)?;
    let from = own_address(user, input.from, fed)?;
    if !members.iter().any(|m| m.address == from) {
        return Err(not_a_member(format!("{from} is not in this conversation.")));
    }
    let subject = clean_subject(input.subject.as_deref())?;
    let client_id = clean_client_id(input.client_id)?;
    if let Some(key) = &client_id {
        if let Some(m) = tx.message_by_client_id(&conv.id, &user.id, key)? {
            // Corrected or taken back since, its words say nothing about which send this was.
            let changed = m.edited_at.is_some() || m.removed_at.is_some();
            if m.from != from || m.reply_to != input.reply_to || (!changed && (m.body != input.body || m.subject != subject)) {
                return Err(coded(MiniError::new(ErrorCode::Conflict, "This clientId was already used for another message."), "client_id_reused", json!({"messageId": m.id})));
            }
            return Ok((json!({"message": message_json(&m)}), None));
        }
    }
    require_write(tx, user, &conv.org_id, &conv.scope)?;
    check_body(&input.body)?;
    let others: Vec<&Address> = members.iter().map(|m| &m.address).filter(|a| **a != from).collect();
    let has_remote = others.iter().any(|a| !a.is_local());
    let recorded: BTreeSet<Address> = if conv.kind != ConversationKind::Channel && conv.scope == ConversationScope::Org {
        tx.fed_outside(&conv.id)?.into_iter().collect()
    } else {
        BTreeSet::new()
    };
    let (org_opt, outside) = if has_remote || !recorded.is_empty() {
        let org = tx.org_by_id(&conv.org_id)?.ok_or_else(not_found)?;
        let origin = federation::origin_of(tx, &conv.id)?;
        let outside = outside_members(tx, &org, (conv.kind, &conv.scope, Some(&origin)), others, &recorded, fed)?;
        (Some(org), outside)
    } else {
        (None, BTreeMap::new())
    };
    let via = match &from {
        // The bot is named by its address; whatever the client sends as `via` cannot disguise it.
        Address::Bot { bot, .. } => Some(bot.clone()),
        Address::User { .. } | Address::System(_) => match input.via.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
            Some(v) if v.chars().count() > MAX_VIA_CHARS => return Err(MiniError::invalid(format!("via is at most {MAX_VIA_CHARS} characters."))),
            other => other.map(String::from),
        },
    };
    let answers = match &input.reply_to {
        Some(parent) => {
            let joined = members.iter().find(|m| m.address == from).map_or(0, |m| m.from_seq);
            let parent = tx
                .message_by_id(parent)?
                .filter(|p| p.conversation_id == conv.id && p.seq > joined)
                .ok_or_else(|| MiniError::not_found("The message you reply to is not in this conversation."))?;
            Some(parent.from)
        }
        None => None,
    };
    let now = now_ms();
    let hops = hops_for(tx, &conv, &from, now)?;
    if hops > MAX_HOPS {
        return Err(coded(
            MiniError::invalid(format!("This would be bot message {hops} in a row; bots stop after {MAX_HOPS} until a person writes.")),
            "hop_limit",
            json!({"hops": hops, "maxHops": MAX_HOPS}),
        ));
    }

    // A bot that mentions its own owner is telling them something, so only a person writing as themselves is left out.
    let author = match &from {
        Address::User { id, .. } => id.as_str(),
        Address::Bot { .. } | Address::System(_) => "",
    };
    let (people, mentions) = named_in(tx, &conv.org_id, &input.body, author)?;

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
        mentions,
        reply_to: input.reply_to,
        hops,
        at: now,
        edited_at: None,
        removed_at: None,
    };
    tx.message_insert(&m)?;
    // What a rule of the team wrote for them is not a sign that they were here: what they had not read stays unread.
    if m.via.as_deref() != Some(crate::tasks::BY_RULE) || members.iter().any(|x| x.address == from && x.read_seq >= conv.head) {
        tx.conversation_mark_read(&conv.id, &from, m.seq)?;
    }
    if !outside.is_empty() {
        let org = match org_opt {
            Some(o) => o,
            None => tx.org_by_id(&conv.org_id)?.ok_or_else(not_found)?,
        };
        federation::outbox::enqueue(tx, &org, &conv, &m, outside, fed.max_pending)?;
    }
    for person in &people {
        bring_in(tx, &conv, &mut members, person, now)?;
    }
    let told = people.into_iter().chain(also_told(tx, &conv, &members, &from, answers.as_ref())?);
    let mut heard: BTreeSet<String> = BTreeSet::new();
    for person in told {
        if !heard.insert(person.id.clone()) {
            continue;
        }
        if answers_for(&person, &members) && sees_scope(tx, &person, &conv.org_id, &conv.scope)? {
            if conv.kind == ConversationKind::Dm {
                // A direct message is one row, its latest, so a long talk never pushes other work out of the inbox.
                tx.notifications_drop_conversation(&conv.id, &person.id)?;
            }
            let about = NotificationAbout::Message { conversation: &conv.id, message: &m.id };
            tx.notification_put(&conv.org_id, about, &person.id, &user.id, &excerpt_of(&m.body))?;
        }
    }

    let message = message_json(&m);
    let event = draft(&conv, &user.id, message.clone());
    Ok((json!({"message": message}), Some(event)))
}

/// Who a body names: the people (never `author` themselves) and every address, bots included.
pub(super) fn named_in(tx: &mut Tx<'_>, org_id: &str, body: &str, author: &str) -> MiniResult<(Vec<User>, Vec<Address>)> {
    let people = crate::mentions::mentioned_members(tx, org_id, body, author)?;
    let mut all: BTreeSet<Address> = people.iter().filter_map(|p| Address::user(&p.id)).collect();
    for b in bot_mentions(body) {
        if tx.org_member(org_id, &b.owner())?.is_some_and(|m| m.status == MemberStatus::Active) {
            all.insert(b);
        }
    }
    Ok((people, all.into_iter().collect()))
}

/// Anyone who can see an open channel's scope may join it, so a mention brings them in to read it.
pub(super) fn bring_in(tx: &mut Tx<'_>, conv: &ConversationRow, members: &mut Vec<ConversationMember>, person: &User, now: i64) -> MiniResult<()> {
    if conv.open && members.len() < MAX_MEMBERS && !answers_for(person, members) && sees_scope(tx, person, &conv.org_id, &conv.scope)? {
        if let Some(a) = Address::user(&person.id) {
            tx.conversation_add_member(&conv.id, &a, now, 0)?;
            members.push(ConversationMember { address: a, read_seq: 0, from_seq: 0 });
        }
    }
    Ok(())
}

/// Tells `person` of a message that names them, when they may read it.
pub(super) fn tell_named(tx: &mut Tx<'_>, conv: &ConversationRow, members: &[ConversationMember], person: &User, m: &MessageRow) -> MiniResult<()> {
    if answers_for(person, members) && sees_scope(tx, person, &conv.org_id, &conv.scope)? {
        let about = NotificationAbout::Message { conversation: &conv.id, message: &m.id };
        tx.notification_put(&conv.org_id, about, &person.id, &m.sender_id, &excerpt_of(&m.body))?;
    }
    Ok(())
}

/// What the inbox shows of a message.
pub(super) fn excerpt_of(body: &str) -> String {
    chars(body, NOTIFICATION_CHARS)
}

/// Who hears of a message without being named in it: the person it answers and, in a direct message, the other person. Only
/// for what a person wrote themselves: a bot tells someone something by naming them.
fn also_told(tx: &mut Tx<'_>, conv: &ConversationRow, members: &[ConversationMember], from: &Address, answers: Option<&Address>) -> MiniResult<Vec<User>> {
    if !matches!(from, Address::User { .. }) {
        return Ok(Vec::new());
    }
    let across = members.iter().map(|m| &m.address).filter(|_| conv.kind == ConversationKind::Dm);
    let mut out = Vec::new();
    for a in answers.into_iter().chain(across).filter(|a| *a != from) {
        if let Address::User { id, host: None } = a {
            out.extend(tx.user_by_id(id)?);
        }
    }
    Ok(out)
}

/// `POST …/{id}/read {seq?, as?}`: moves the read mark of one of the caller's addresses forward (to the head by default).
/// What a person has read there is read in their inbox too.
pub fn mark_read(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str, input: ReadIn, fed: &FedCtx) -> MiniResult<Value> {
    let Open { conv, members } = open(tx, user, org_key, id)?;
    let who = own_address(user, input.as_address, fed)?;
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
pub fn mailbox(tx: &mut Tx<'_>, user: &User, org_key: &str, q: MailboxQ, fed: &FedCtx) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let q = MailboxQ { as_address: q.as_address.map(|a| own_address(user, Some(a), fed)).transpose()? };
    let mut sees: HashMap<String, bool> = HashMap::new();
    let mut visible = Vec::new();
    for c in tx.conversations_for_owner(&org.id, &user.id, Some(ConversationKind::Mail))? {
        let key = match &c.scope {
            ConversationScope::Org => String::new(),
            ConversationScope::Workspace(w) => format!("w:{w}"),
            ConversationScope::Project { project, .. } => format!("p:{project}"),
        };
        let ok = match sees.get(&key) {
            Some(&ok) => ok,
            None => {
                let ok = sees_scope(tx, user, &c.org_id, &c.scope)?;
                sees.insert(key, ok);
                ok
            }
        };
        if ok {
            visible.push(c);
        }
    }
    let all_ids: Vec<&str> = visible.iter().map(|c| c.id.as_str()).collect();
    let mut members_map: HashMap<String, Vec<ConversationMember>> = HashMap::new();
    for (id, m) in tx.conversation_members_of(&all_ids)? {
        members_map.entry(id).or_default().push(m);
    }
    let filtered: Vec<(ConversationRow, Vec<ConversationMember>)> = visible
        .into_iter()
        .filter_map(|c| {
            let members = members_map.remove(&c.id).unwrap_or_default();
            if let Some(a) = &q.as_address {
                if !members.iter().any(|m| m.address == *a) {
                    return None;
                }
            }
            Some((c, members))
        })
        .collect();
    let tail_ids: Vec<&str> = filtered.iter().map(|(c, _)| c.id.as_str()).collect();
    let mut tails: HashMap<String, MessageRow> = tx.messages_tail_of(&tail_ids)?.into_iter().collect();
    let active_users = prefetch_active_members(
        tx,
        &org.id,
        filtered.iter().map(|(_, members)| members.as_slice()),
    )?;
    let mut items = Vec::with_capacity(filtered.len());
    for (c, members) in filtered {
        let mut v = conversation_json(user, &c, &members, q.as_address.as_ref());
        v["origins"] = member_origins_from_active(&members, &active_users);
        let floor = floor(user, &members);
        if let Some(last) = tails.remove(&c.id).filter(|m| m.seq > floor) {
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
    fn bot_mentions_are_read_from_explicit_local_addresses_only() {
        let got = bot_mentions("ask @{bot:usr_1/triage} and @{bot:bad} or @{user:usr_2}, then @{bot:usr_3/b.2} but not @{bot:usr_1/x@other.test}");
        assert_eq!(got, vec![Address::bot("usr_1", "triage").unwrap(), Address::bot("usr_3", "b.2").unwrap()]);
        assert!(bot_mentions("@{bot:usr_1/unterminated").is_empty());
    }

    #[test]
    fn own_address_refuses_another_portal_before_anything_else() {
        let me = User { id: "usr_1".into(), email: "a@b.c".into(), name: "A".into(), is_operator: false, created_at: 0 };
        let off = FedCtx::off();
        assert_eq!(own_address(&me, None, &off).unwrap(), Address::user("usr_1").unwrap());
        assert!(own_address(&me, Some(Address::bot("usr_1", "b").unwrap()), &off).is_ok());
        let remote = own_address(&me, Address::parse("bot:usr_1/b@other.test"), &off).unwrap_err();
        assert_eq!(remote.detail.unwrap()["code"], "federation_disabled");
        let other = own_address(&me, Some(Address::bot("usr_2", "b").unwrap()), &off).unwrap_err();
        assert_eq!(other.detail.unwrap()["code"], "not_your_address");
        // with federation on, another portal's bot is still not mine, and this portal's host is this portal
        let on = FedCtx { enabled: true, host: crate::model::Host::parse("me.test"), ..FedCtx::off() };
        let remote = own_address(&me, Address::parse("bot:usr_1/b@other.test"), &on).unwrap_err();
        assert_eq!(remote.detail.unwrap()["code"], "not_your_address");
        assert_eq!(own_address(&me, Address::parse("bot:usr_1/b@me.test"), &on).unwrap(), Address::bot("usr_1", "b").unwrap());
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
