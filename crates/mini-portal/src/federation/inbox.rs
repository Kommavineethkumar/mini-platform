//! Receiving a delivery (docs/design/company-and-federation.md § 3, Delivery): the one path for another portal
//! (`POST /fed/v1/inbox`, after its signature checked out) and for another org of this portal (the loopback, in process).
//!
//! Each recipient gets the message in one org: the org that already holds the conversation with them, else the org they
//! receive outside mail in. That org's policy must admit the sender's portal and org. Its copy of the conversation is found
//! by where the conversation started (or, for a direct message, by its two members) and made when there is none; its
//! members are the local recipients and the remote senders. Each message is stored once per copy, keyed
//! `<origin>/<message id>`, so a retry can acknowledge the stored message without writing it again. Receipts are
//! computed using current routing, policy and membership. Replaying the original acceptances and refusals across
//! changes to those rules would require storing the per-delivery receipt alongside the message transaction.
//!
//! Who is in a conversation is decided where it started. Only a delivery from that side (the portal in the conversation's
//! id, or for `local/…` the org it started in) adds members to a copy, and never to a direct message; any other sender must
//! be a member already and writes only to members (anyone else is refused as `not_a_member`). Into a conversation that
//! started in the receiving org itself no delivery adds anyone. Someone added later reads from the message they were
//! added with on, not what came before.

use super::policy::Peer;
pub use super::wire::RefusedTo;
use super::wire::{Delivery, VERSION};
use super::{coded, org_policy, recipient_org};
use crate::events::MessageDraft;
use crate::ratelimit::Class;
use crate::model::*;
use crate::service::messages::{self, MAX_HOPS, MAX_MEMBERS};
use crate::store::Tx;
use mini_contract::{new_id, MiniError, MiniResult};
use serde_json::json;
use std::collections::BTreeMap;

#[derive(Debug, Default)]
pub struct Received {
    /// Stored now, or stored before (a retried delivery).
    pub accepted: Vec<Address>,
    pub refused: Vec<RefusedTo>,
    /// `message.created` for each copy that got the message now, to publish after the commit.
    pub drafts: Vec<MessageDraft>,
}

fn invalid(message: impl Into<String>) -> MiniError {
    coded(MiniError::invalid(message), "bad_delivery", json!({}))
}

/// Who handed the delivery over, as its transport established it, never as its payload says: another org of this portal
/// (the org whose outbox row it is) or another portal (whose signature checked out).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Sender {
    /// An org id.
    Local(String),
    Remote(Host),
}

impl Sender {
    fn peer(&self) -> Peer {
        match self {
            Sender::Local(_) => Peer::Local,
            Sender::Remote(h) => Peer::Remote(h.clone()),
        }
    }

    fn org(&self) -> Option<&str> {
        match self {
            Sender::Local(o) => Some(o),
            Sender::Remote(_) => None,
        }
    }
}

/// The limits a delivery is stored within: per receiving org, per recipient, and per conversation the sender opens in an
/// org. Over one, the whole delivery is refused for now (`429`, the transaction rolled back) and the sender tries later.
pub struct Budget<'a> {
    limiter: Option<&'a crate::ratelimit::RateLimiter>,
}

impl<'a> Budget<'a> {
    pub fn of(limiter: &'a crate::ratelimit::RateLimiter) -> Budget<'a> {
        Budget { limiter: limiter.limits().enabled.then_some(limiter) }
    }

    pub fn unlimited() -> Budget<'static> {
        Budget { limiter: None }
    }

    fn take(&self, class: crate::ratelimit::Class, key: &str) -> MiniResult<()> {
        let Some(l) = self.limiter else { return Ok(()) };
        l.check(class, key).map_err(|x| {
            coded(
                MiniError::new(mini_contract::ErrorCode::RateLimited, format!("Too many deliveries; try again in {} second(s).", x.retry_after_secs)),
                "rate_limited",
                json!({"retryAfterMs": x.retry_after_secs.saturating_mul(1000), "retryAfterSec": x.retry_after_secs}),
            )
        })
    }
}

impl Sender {
    /// What limits a sender's new conversations by: an org here, or the registrable domain of a portal.
    fn limit_key(&self) -> String {
        match self {
            Sender::Local(o) => format!("local/{o}"),
            Sender::Remote(h) => super::domain_of(h),
        }
    }
}

/// The sender speaks only for itself (DMARC-style alignment): `origin` is the sender, and so is the host of the message's
/// author and id. A portal speaks only for its own people and bots, and names only its own messages. Pure, so the inbox
/// route checks it before spending any rate limit on whom the delivery claims to be from.
pub fn aligned(d: &Delivery, sender: &Sender) -> MiniResult<()> {
    let m = &d.message;
    if d.origin != sender.peer() || m.from.host() != d.origin.host() || m.id.portal != d.origin {
        return Err(coded(
            MiniError::forbidden(format!("{} cannot send as {} from {} or name message {}.", sender.peer(), m.from, d.origin, m.id)),
            "alignment",
            json!({"origin": d.origin, "sentBy": sender.peer(), "from": m.from}),
        ));
    }
    Ok(())
}

/// Checks the delivery as a whole: anything wrong here refuses all of it.
fn check(tx: &mut Tx<'_>, d: &Delivery, sender: &Sender) -> MiniResult<()> {
    aligned(d, sender)?;
    if d.v != VERSION {
        return Err(invalid(format!("This portal reads delivery version {VERSION}.")));
    }
    if !matches!(d.conversation.kind, ConversationKind::Mail | ConversationKind::Dm) {
        return Err(coded(MiniError::invalid("Only mail and direct messages go between organisations."), "federation_kind", json!({})));
    }
    let m = &d.message;
    if d.to.is_empty() || d.to.len() > MAX_MEMBERS || (d.conversation.kind == ConversationKind::Dm && d.to.len() != 1) {
        return Err(invalid("A delivery names 1 to 256 recipients, and a direct message one."));
    }
    if d.to.contains(&m.from) {
        return Err(invalid("The sender is not a recipient."));
    }
    if crate::service::check_slug(&d.org).is_err() {
        return Err(invalid("org is the sending org's slug."));
    }
    messages::check_body(&m.body)?;
    messages::clean_subject(m.subject.as_deref())?;
    messages::clean_title(d.conversation.title.clone())?;
    if m.via.as_ref().is_some_and(|v| v.chars().count() > messages::MAX_VIA_CHARS || v.contains('\0')) {
        return Err(invalid("via is too long."));
    }
    if let Some(org) = sender.org() {
        if tx.org_by_id(org)?.is_none() {
            return Err(invalid("No such sending organisation."));
        }
    }
    Ok(())
}

/// The delivery comes from the side the conversation started on, which alone decides who is in it.
fn from_origin(tx: &mut Tx<'_>, d: &Delivery, sender: &Sender) -> MiniResult<bool> {
    let origin = &d.conversation.id;
    Ok(match (&origin.portal, sender) {
        (Peer::Remote(h), Sender::Remote(s)) => h == s,
        (Peer::Local, Sender::Local(org)) => tx.conversation_by_id(&origin.id)?.is_some_and(|c| c.org_id == *org),
        _ => false,
    })
}

fn refuse(out: &mut Received, to: &[Address], code: &str, message: &str) {
    out.refused.extend(to.iter().map(|a| RefusedTo { to: a.clone(), code: code.to_string(), message: message.to_string() }));
}

/// Stores `d` (already localized: this portal's addresses bare) for its recipients, as handed over by `sender`, within
/// `budget`.
pub fn receive(tx: &mut Tx<'_>, d: &Delivery, sender: &Sender, budget: &Budget, now: i64) -> MiniResult<Received> {
    check(tx, d, sender)?;
    let sending_org = sender.org().map(String::from);
    let from_origin = from_origin(tx, d, sender)?;
    let mut out = Received::default();
    let mut by_org: BTreeMap<String, Vec<Address>> = BTreeMap::new();
    let mut seen = std::collections::BTreeSet::new();
    for a in &d.to {
        if !seen.insert(a.clone()) {
            continue;
        }
        if !a.is_local() {
            refuse(&mut out, std::slice::from_ref(a), "not_here", "That address is not on this portal.");
            continue;
        }
        let org = match tx.user_by_id(&a.owner())? {
            Some(_) => recipient_org(tx, &d.conversation.id, a)?,
            None => None,
        };
        match org {
            None => refuse(&mut out, std::slice::from_ref(a), "unknown_recipient", "Nobody here receives mail at that address."),
            // Already in the sending org's own copy.
            Some(o) if Some(&o.id) == sending_org.as_ref() => out.accepted.push(a.clone()),
            Some(o) => by_org.entry(o.id).or_default().push(a.clone()),
        }
    }
    for (org_id, to) in by_org {
        // An org of this portal by its id; another portal's by the slug it gives.
        if !org_policy(tx, &org_id)?.admits(&d.origin, sender.org().unwrap_or(&d.org)) {
            refuse(&mut out, &to, "federation_denied", "The receiving organisation does not accept mail from there.");
            continue;
        }
        budget.take(Class::FedOrg, &org_id)?;
        for a in &to {
            budget.take(Class::FedRecipient, &a.to_string())?;
        }
        let new_conversation = || budget.take(Class::FedNewConversation, &format!("{org_id}|{}", sender.limit_key()));
        into_org(tx, d, from_origin, &org_id, &to, now, &new_conversation, &mut out)?;
    }
    Ok(out)
}

/// The org's copy of the conversation, or why the message cannot go into it. Only the side it started on opens a copy:
/// anyone else naming a conversation this org has no copy of is refused (`not_origin`), so nobody can take a
/// conversation's id before its origin uses it. Who may write into a copy is [`into_org`]'s to decide.
#[allow(clippy::too_many_arguments)]
fn copy_for(
    tx: &mut Tx<'_>,
    d: &Delivery,
    from_origin: bool,
    org_id: &str,
    to: &[Address],
    now: i64,
    new_conversation: &dyn Fn() -> MiniResult<()>,
) -> MiniResult<Result<ConversationRow, (&'static str, String)>> {
    let origin = &d.conversation.id;
    let from = &d.message.from;
    let kind = d.conversation.kind;
    let not_in = || Ok(Err(("not_a_member", format!("{from} is not in that conversation."))));
    // It started in this org, whoever learned its id.
    if origin.portal == Peer::Local {
        if let Some(c) = tx.conversation_by_id(&origin.id)?.filter(|c| c.org_id == org_id) {
            return if c.kind == kind { Ok(Ok(c)) } else { not_in() };
        }
    }
    let origin_key = origin.to_string();
    if let Some(id) = tx.fed_copy_by_origin(org_id, &origin_key)? {
        let Some(c) = tx.conversation_by_id(&id)? else {
            return Err(MiniError::internal("a federated copy points at a missing conversation"));
        };
        return if c.kind == kind { Ok(Ok(c)) } else { not_in() };
    }
    if !from_origin {
        return Ok(Err(("not_origin", format!("{origin} is not a conversation of the sender's, and nobody here is in it."))));
    }
    let mut members: Vec<Address> = to.to_vec();
    members.push(from.clone());
    members.sort();
    let dm_key = (kind == ConversationKind::Dm).then(|| members.iter().map(Address::to_string).collect::<Vec<_>>().join(" "));
    if let Some(key) = &dm_key {
        // Two people who wrote to each other first have one direct message, whichever side started it.
        if let Some(c) = tx.conversation_by_dm_key(org_id, key)? {
            return Ok(Ok(c));
        }
    }
    new_conversation()?;
    let row = ConversationRow {
        id: new_id("cnv"),
        org_id: org_id.to_string(),
        kind,
        title: messages::clean_title(d.conversation.title.clone())?.filter(|_| kind != ConversationKind::Dm),
        scope: ConversationScope::Org,
        dm_key,
        client_id: None,
        created_by: from.owner().into_owned(),
        created_at: now,
        head: 0,
        last_at: now,
        open: false,
    };
    tx.conversation_insert(&row, &members)?;
    tx.fed_copy_insert(&row.id, org_id, &origin_key)?;
    Ok(Ok(row))
}

#[allow(clippy::too_many_arguments)]
fn into_org(
    tx: &mut Tx<'_>,
    d: &Delivery,
    from_origin: bool,
    org_id: &str,
    to: &[Address],
    now: i64,
    new_conversation: &dyn Fn() -> MiniResult<()>,
    out: &mut Received,
) -> MiniResult<()> {
    let conv = match copy_for(tx, d, from_origin, org_id, to, now, new_conversation)? {
        Ok(c) => c,
        Err((code, message)) => {
            refuse(out, to, code, &message);
            return Ok(());
        }
    };
    let m = &d.message;
    let current = tx.conversation_members(&conv.id)?;
    let member = |a: &Address| current.iter().any(|c| c.address == *a);
    // Only the side the conversation started on grows it, and a direct message never grows.
    let may_add = from_origin && conv.kind != ConversationKind::Dm;
    if !may_add && !member(&m.from) {
        refuse(out, to, "not_a_member", &format!("{} is not in that conversation.", m.from));
        return Ok(());
    }
    let (to, outsiders): (Vec<Address>, Vec<Address>) = to.iter().cloned().partition(|a| may_add || member(a));
    refuse(out, &outsiders, "not_a_member", "That address is not in this conversation, and only the side it started on adds people to it.");
    if to.is_empty() {
        return Ok(());
    }
    let to = &to[..];
    let key = m.id.to_string();
    if let Some(id) = tx.fed_message_by_key(&conv.id, &key)? {
        let stored = tx.message_by_id(&id)?.ok_or_else(|| MiniError::internal("a federated message key points at a missing message"))?;
        if stored.from != m.from {
            return Err(invalid("This message id was already used by a different sender."));
        }
        for a in to {
            if current.iter().any(|c| c.address == *a && c.from_seq < stored.seq) {
                out.accepted.push(a.clone());
            } else {
                refuse(out, std::slice::from_ref(a), "not_a_member", "That address did not receive the original message.");
            }
        }
        return Ok(());
    }
    // This portal counts for itself and believes a higher count.
    let hops = if m.from.is_bot() { messages::hops_for(tx, &conv, &m.from, now)?.max(m.hops) } else { 0 };
    if hops > MAX_HOPS {
        refuse(out, to, "hop_limit", &format!("This would be bot message {hops} in a row; bots stop after {MAX_HOPS} until a person writes."));
        return Ok(());
    }
    let joining: Vec<&Address> = to.iter().chain([&m.from]).filter(|a| !member(a)).collect();
    if current.len() + joining.len() > MAX_MEMBERS {
        refuse(out, to, "too_large", &format!("A conversation has at most {MAX_MEMBERS} members."));
        return Ok(());
    }
    // They read from this message on.
    for a in &joining {
        tx.conversation_add_member(&conv.id, a, now, conv.head)?;
    }
    if m.from.is_local() && !super::active(tx, org_id, &m.from.owner())? {
        // Someone of another org here: answers reach them through the loopback.
        tx.fed_outside_add(&conv.id, &m.from)?;
    }
    let (reply_to, pending_parent) = match &m.reply_to {
        Some(r) if r != &m.id => match local_message(tx, &conv.id, r)? {
            // This link is shared with the whole copy, including readers joining with the reply.
            Some(parent) if joining.is_empty() && current.iter().all(|member| member.from_seq < parent.seq) => {
                (Some(parent.id), None)
            }
            Some(_) => (None, None),
            None => (None, Some(r.to_string())),
        },
        _ => (None, None),
    };
    let row = MessageRow {
        id: new_id("msg"),
        conversation_id: conv.id.clone(),
        seq: conv.head + 1,
        from: m.from.clone(),
        sender_id: m.from.owner().into_owned(),
        via: m.via.clone(),
        client_id: None,
        subject: messages::clean_subject(m.subject.as_deref())?,
        body: m.body.clone(),
        mentions: Vec::new(),
        reply_to,
        hops,
        at: now,
        edited_at: None,
        removed_at: None,
    };
    tx.message_insert(&row)?;
    tx.fed_message_insert(&conv.id, &key, &row.id, pending_parent.as_deref())?;
    let mut message = messages::message_json(&row);
    message["origin"] = json!(d.origin);
    out.drafts.push(messages::draft(&conv, &row.from.owner(), message));
    out.accepted.extend(to.iter().cloned());
    Ok(())
}

/// The message `r` names, when it is in this conversation copy.
fn local_message(tx: &mut Tx<'_>, conv: &str, r: &super::wire::FedId) -> MiniResult<Option<MessageRow>> {
    if r.portal == Peer::Local {
        if let Some(m) = tx.message_by_id(&r.id)?.filter(|m| m.conversation_id == conv) {
            return Ok(Some(m));
        }
    }
    let Some(id) = tx.fed_message_by_key(conv, &r.to_string())? else {
        return Ok(None);
    };
    Ok(tx.message_by_id(&id)?.filter(|m| m.conversation_id == conv))
}
