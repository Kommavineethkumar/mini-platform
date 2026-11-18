//! Receiving a delivery (docs/design/company-and-federation.md § 3, Delivery): the one path for another portal
//! (`POST /fed/v1/inbox`, after its signature checked out) and for another org of this portal (the loopback, in process).
//!
//! Each recipient gets the message in one org: the org that already holds the conversation with them, else the org they
//! receive outside mail in. That org's policy must admit the sender's portal and org. Its copy of the conversation is found
//! by where the conversation started (or, for a direct message, by its two members) and made when there is none; its
//! members are the local recipients and the remote senders. Each message is stored once per copy, keyed
//! `<origin>/<message id>`, so a delivery retried after a lost answer changes nothing.

use super::policy::Peer;
use super::wire::{Delivery, FedId, VERSION};
use super::{coded, org_policy, recipient_org};
use crate::events::MessageDraft;
use crate::model::*;
use crate::service::messages::{self, MAX_HOPS, MAX_MEMBERS};
use crate::store::Tx;
use mini_contract::{new_id, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::BTreeMap;

/// A recipient the delivery could not reach, and why (`code` as in an API error's `detail.code`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefusedTo {
    pub to: Address,
    pub code: &'static str,
    pub message: String,
}

impl RefusedTo {
    pub fn to_json(&self) -> Value {
        json!({"to": self.to, "code": self.code, "message": self.message})
    }
}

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

/// Checks the delivery as a whole: anything wrong here refuses all of it.
fn check(tx: &mut dyn Tx, d: &Delivery) -> MiniResult<()> {
    if d.v != VERSION {
        return Err(invalid(format!("This portal reads delivery version {VERSION}.")));
    }
    if !matches!(d.conversation.kind, ConversationKind::Mail | ConversationKind::Dm) {
        return Err(coded(MiniError::invalid("Only mail and direct messages go between organizations."), "federation_kind", json!({})));
    }
    // A portal speaks only for its own people and bots, and names only its own messages (DMARC-style alignment).
    let m = &d.message;
    if m.from.host() != d.origin.host() || m.id.portal != d.origin {
        return Err(coded(
            MiniError::forbidden(format!("{} cannot send as {} or name message {}.", d.origin, m.from, m.id)),
            "alignment",
            json!({"origin": d.origin, "from": m.from}),
        ));
    }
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
    if d.origin == Peer::Local && tx.org_by_slug(&d.org)?.is_none() {
        return Err(invalid("No such sending organization."));
    }
    Ok(())
}

fn refuse(out: &mut Received, to: &[Address], code: &'static str, message: &str) {
    out.refused.extend(to.iter().map(|a| RefusedTo { to: a.clone(), code, message: message.to_string() }));
}

/// Stores `d` (already localized: this portal's addresses bare) for its recipients.
pub fn receive(tx: &mut dyn Tx, d: &Delivery, now: i64) -> MiniResult<Received> {
    check(tx, d)?;
    let sending_org = if d.origin == Peer::Local { tx.org_by_slug(&d.org)?.map(|o| o.id) } else { None };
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
        if !org_policy(tx, &org_id)?.admits(&d.origin, &d.org) {
            refuse(&mut out, &to, "federation_denied", "The receiving organization does not accept mail from there.");
            continue;
        }
        into_org(tx, d, &org_id, &to, now, &mut out)?;
    }
    Ok(out)
}

/// The org's copy of the conversation, or why the message cannot go into it.
fn copy_for(tx: &mut dyn Tx, d: &Delivery, org_id: &str, to: &[Address], now: i64) -> MiniResult<Result<ConversationRow, (&'static str, String)>> {
    let origin = &d.conversation.id;
    let from = &d.message.from;
    let kind = d.conversation.kind;
    let same = |c: &ConversationRow| c.kind == kind;
    // It started here: only one of its members may write into it, whoever learned its id.
    if origin.portal == Peer::Local {
        if let Some(c) = tx.conversation_by_id(&origin.id)?.filter(|c| c.org_id == org_id) {
            if !same(&c) || !tx.conversation_members(&c.id)?.iter().any(|m| m.address == *from) {
                return Ok(Err(("not_a_member", format!("{from} is not in that conversation."))));
            }
            return Ok(Ok(c));
        }
    }
    let origin_key = origin.to_string();
    if let Some(id) = tx.fed_copy_by_origin(org_id, &origin_key)? {
        let Some(c) = tx.conversation_by_id(&id)? else {
            return Err(MiniError::internal("a federated copy points at a missing conversation"));
        };
        // A member, or the portal the conversation started on (it speaks for its own conversation).
        let member = tx.conversation_members(&c.id)?.iter().any(|m| m.address == *from);
        if !same(&c) || !(member || from.host() == origin.portal.host()) {
            return Ok(Err(("not_a_member", format!("{from} is not in that conversation."))));
        }
        return Ok(Ok(c));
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

fn into_org(tx: &mut dyn Tx, d: &Delivery, org_id: &str, to: &[Address], now: i64, out: &mut Received) -> MiniResult<()> {
    let conv = match copy_for(tx, d, org_id, to, now)? {
        Ok(c) => c,
        Err((code, message)) => {
            refuse(out, to, code, &message);
            return Ok(());
        }
    };
    let m = &d.message;
    let key = m.id.to_string();
    if tx.fed_message_by_key(&conv.id, &key)?.is_some() {
        out.accepted.extend(to.iter().cloned());
        return Ok(());
    }
    // This portal counts for itself and believes a higher count.
    let hops = if m.from.is_bot() { messages::hops_for(tx, &conv, &m.from, now)?.max(m.hops) } else { 0 };
    if hops > MAX_HOPS {
        refuse(out, to, "hop_limit", &format!("This would be bot message {hops} in a row; bots stop after {MAX_HOPS} until a person writes."));
        return Ok(());
    }
    let current = tx.conversation_members(&conv.id)?;
    let joining: Vec<&Address> = to.iter().chain([&m.from]).filter(|a| !current.iter().any(|c| c.address == **a)).collect();
    if current.len() + joining.len() > MAX_MEMBERS {
        refuse(out, to, "too_large", &format!("A conversation has at most {MAX_MEMBERS} members."));
        return Ok(());
    }
    for a in joining {
        tx.conversation_add_member(&conv.id, a, now)?;
    }
    if m.from.is_local() && !super::active(tx, org_id, &m.from.owner())? {
        // Someone of another org here: answers reach them through the loopback.
        tx.fed_outside_add(&conv.id, &m.from)?;
    }
    let reply_to = match &m.reply_to {
        Some(r) => local_message(tx, &conv.id, r)?,
        None => None,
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
    };
    tx.message_insert(&row)?;
    tx.fed_message_insert(&conv.id, &key, &row.id)?;
    let mut message = messages::message_json(&row);
    message["origin"] = json!(d.origin);
    out.drafts.push(messages::draft(&conv, &row.from.owner(), message));
    out.accepted.extend(to.iter().cloned());
    Ok(())
}

/// The id in conversation `conv` of the message `r` names, when it is there.
fn local_message(tx: &mut dyn Tx, conv: &str, r: &FedId) -> MiniResult<Option<String>> {
    if r.portal == Peer::Local {
        if let Some(m) = tx.message_by_id(&r.id)?.filter(|m| m.conversation_id == conv) {
            return Ok(Some(m.id));
        }
    }
    tx.fed_message_by_key(conv, &r.to_string())
}
