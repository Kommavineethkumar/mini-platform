//! Webhook inboxes: a public address the portal answers on behalf of a host that has none.
//!
//! Some platforms (WhatsApp Business first) deliver messages only by calling a public HTTPS webhook. A desktop host
//! cannot be called, but it already calls this portal. So an account makes an inbox here, registers the inbox's
//! address with the platform, and its host drains what arrived. See docs/PORTAL_API.md § Webhook inboxes.
//!
//! The portal is a mailbox and nothing more. It stores the bytes of each request untouched, with the few headers
//! in [`STORED_HEADERS`], and never parses, logs or indexes them. It holds no platform secret: whether a delivery is
//! authentic is for the host to decide, which has the app secret and the exact bytes the signature was made over.
//! The two things that could open an inbox, its address and the owner's verify token, are stored as SHA-256 only.
//!
//! Everything about an inbox is bounded ([`Limits`]). A full inbox refuses new deliveries instead of dropping old
//! ones: the senders this is for retry a refused delivery for days, so a refusal loses nothing while the host catches
//! up, whereas a dropped delivery was already answered `200` and is never sent again.

use super::{audit, hash_token, random_token};
use crate::model::User;
use crate::setup_code::ct_eq;
use crate::store::webhook_inbox::{WebhookDelivery, WebhookInbox};
use crate::store::Tx;
use base64::Engine;
use mini_contract::{new_id, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};
use tokio::sync::Notify;

/// The request headers kept with a delivery, lower-case: what a host needs to check a Meta-style signature and to
/// read the body. Every other header (cookies, credentials, forwarding chains) is dropped on arrival.
pub const STORED_HEADERS: &[&str] = &["content-type", "x-hub-signature-256"];
/// A kept header longer than this is dropped whole: a cut signature would only mislead the host.
pub const MAX_HEADER_VALUE_BYTES: usize = 512;
/// The largest body accepted. Message webhooks are a few kilobytes of JSON (media is a reference, not the file),
/// but Meta documents batches of up to 3 MB, and a body refused for its size is retried unchanged until it expires.
pub const MAX_BODY_BYTES: usize = 3 * 1024 * 1024;
pub const MAX_INBOXES_PER_ACCOUNT: usize = 4;
pub const MAX_DELIVERIES_PER_INBOX: u64 = 1000;
/// Bodies and kept headers together. Room for a couple of the largest batches or a week of ordinary messages.
pub const MAX_BYTES_PER_INBOX: u64 = 8 * 1024 * 1024;
/// A delivery nobody drained goes after this long: as long as the senders this is for keep retrying one.
pub const MAX_AGE_MS: i64 = 7 * 24 * 3600 * 1000;
/// The longest a drain waits on an empty inbox, as for the relay hub's host poll: under the 30 s the host's portal
/// client gives a whole request, and under the idle timeouts common in front of a server.
pub const MAX_WAIT_MS: u64 = 25_000;
/// Drains of one inbox that may wait at once: a host, and its owner's other machines.
pub const MAX_WAITERS_PER_INBOX: usize = 4;
pub const DEFAULT_PAGE: usize = 50;
pub const MAX_PAGE: usize = 100;
/// Bodies in one drain answer stop at this many bytes (after at least one delivery), so an answer stays far below
/// what the host's portal client reads.
pub const MAX_PAGE_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_LABEL_CHARS: usize = 80;
pub const MIN_VERIFY_TOKEN_BYTES: usize = 16;
pub const MAX_VERIFY_TOKEN_BYTES: usize = 256;
/// A handshake challenge longer than this is not echoed.
pub const MAX_CHALLENGE_BYTES: usize = 256;
/// A body over this closes the connection once it is answered, whoever's the address is. Past it the portal does
/// not read a body sent to an address that is nobody's, and an unread body cannot be followed by another request.
pub const MAX_KEEP_ALIVE_BODY_BYTES: usize = 64 * 1024;
/// What a sender is told to wait when the inbox is full.
pub const FULL_RETRY_AFTER_SECS: u64 = 60;

/// The bounds of an inbox. The portal runs with [`Limits::default`]; tests make them small.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Limits {
    pub max_inboxes: usize,
    pub max_deliveries: u64,
    pub max_inbox_bytes: u64,
    pub max_age_ms: i64,
}

impl Default for Limits {
    fn default() -> Self {
        Self { max_inboxes: MAX_INBOXES_PER_ACCOUNT, max_deliveries: MAX_DELIVERIES_PER_INBOX, max_inbox_bytes: MAX_BYTES_PER_INBOX, max_age_ms: MAX_AGE_MS }
    }
}

fn not_found() -> MiniError {
    MiniError::not_found("Webhook inbox not found.")
}

/// The caller's own inbox. Anyone else's, whoever asks (a colleague, an administrator, the operator), is "not found".
fn owned(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<WebhookInbox> {
    tx.webhook_inbox(id)?.filter(|i| i.user_id == user.id).ok_or_else(not_found)
}

fn view(tx: &mut Tx<'_>, inbox: &WebhookInbox, limits: &Limits, now: i64) -> MiniResult<Value> {
    let (pending, bytes) = tx.webhook_inbox_usage(&inbox.id, now - limits.max_age_ms)?;
    Ok(json!({
        "id": inbox.id,
        "label": inbox.label,
        "createdAt": inbox.created_at,
        "lastSeq": inbox.last_seq,
        "readSeq": inbox.read_seq,
        "ackedSeq": inbox.acked_seq,
        "lastReceivedAt": inbox.last_received_at,
        "pending": pending,
        "pendingBytes": bytes,
    }))
}

fn has_control(s: &str) -> bool {
    s.chars().any(char::is_control)
}

/// `POST /me/webhook-inboxes` `{label?, verifyToken}`. The address is in the answer and nowhere afterwards.
pub fn create(tx: &mut Tx<'_>, user: &User, body: &Value, limits: &Limits, public_url: Option<&str>, now: i64) -> MiniResult<Value> {
    // Never quote what was sent: one of these fields is a secret.
    let verify = body.get("verifyToken").and_then(Value::as_str).filter(|t| (MIN_VERIFY_TOKEN_BYTES..=MAX_VERIFY_TOKEN_BYTES).contains(&t.len()) && !has_control(t)).ok_or_else(|| {
        MiniError::invalid(format!("verifyToken must be {MIN_VERIFY_TOKEN_BYTES} to {MAX_VERIFY_TOKEN_BYTES} bytes of text without control characters."))
    })?;
    let label = match body.get("label") {
        None | Some(Value::Null) => "",
        Some(Value::String(s)) => s.trim(),
        Some(_) => return Err(MiniError::invalid("label must be text.")),
    };
    if label.chars().count() > MAX_LABEL_CHARS || has_control(label) {
        return Err(MiniError::invalid(format!("label must be at most {MAX_LABEL_CHARS} characters without control characters.")));
    }
    if tx.webhook_inboxes_of(&user.id)?.len() >= limits.max_inboxes {
        return Err(MiniError::new(ErrorCode::Conflict, format!("An account can have {} webhook inboxes. Delete one first.", limits.max_inboxes))
            .with_detail(json!({"code": "webhook_inbox_limit", "max": limits.max_inboxes})));
    }
    let key = random_token();
    let inbox = WebhookInbox {
        id: new_id("whi"),
        user_id: user.id.clone(),
        key_hash: hash_token(&key),
        verify_hash: hash_token(verify),
        label: label.to_string(),
        created_at: now,
        last_seq: 0,
        read_seq: 0,
        acked_seq: 0,
        last_received_at: None,
    };
    tx.webhook_inbox_insert(&inbox)?;
    audit(tx, None, Some(user), "webhook_inbox.create", "webhook_inbox", &inbox.id, json!({}))?;
    let path = format!("/portal/v1/hooks/{key}");
    let url = public_url.and_then(crate::invite_public_origin).map(|origin| format!("{origin}{path}"));
    Ok(json!({"inbox": view(tx, &inbox, limits, now)?, "path": path, "url": url}))
}

/// `GET /me/webhook-inboxes`.
pub fn list(tx: &mut Tx<'_>, user: &User, limits: &Limits, now: i64) -> MiniResult<Value> {
    let mut out = Vec::new();
    for inbox in tx.webhook_inboxes_of(&user.id)? {
        out.push(view(tx, &inbox, limits, now)?);
    }
    Ok(json!({"inboxes": out, "max": limits.max_inboxes}))
}

/// `DELETE /me/webhook-inboxes/{id}`: the inbox and everything waiting in it.
pub fn delete(tx: &mut Tx<'_>, user: &User, id: &str) -> MiniResult<Value> {
    let inbox = owned(tx, user, id)?;
    tx.webhook_inbox_delete(&inbox.id)?;
    audit(tx, None, Some(user), "webhook_inbox.delete", "webhook_inbox", &inbox.id, json!({}))?;
    Ok(json!({"ok": true}))
}

fn delivery_view(d: WebhookDelivery) -> Value {
    // Written by `receive` as an object; anything else on disk is shown as no headers rather than failing the drain.
    let headers = serde_json::from_str::<Map<String, Value>>(&d.headers).unwrap_or_default();
    json!({
        "seq": d.seq,
        "receivedAt": d.received_at,
        "headers": headers,
        "bodyBytes": d.body.len(),
        "bodyBase64": base64::engine::general_purpose::STANDARD.encode(&d.body),
    })
}

/// Read-only fast path for `GET /me/webhook-inboxes/{id}/deliveries`.
/// Returns `Ok(Some(json))` when there are no deliveries or none advance `inbox.read_seq` (0 SQLite writes).
/// Returns `Ok(None)` only when `read_seq` must advance, signalling the caller to escalate to [`pending`].
pub fn peek_pending(tx: &mut Tx<'_>, user: &User, id: &str, limit: usize, limits: &Limits, now: i64) -> MiniResult<Option<Value>> {
    let inbox = owned(tx, user, id)?;
    let limit = limit.clamp(1, MAX_PAGE);
    let mut rows = tx.webhook_inbox_deliveries(&inbox.id, now - limits.max_age_ms, limit + 1)?;
    let mut more = rows.len() > limit;
    rows.truncate(limit);
    let (mut bytes, mut keep) = (0usize, 0usize);
    for d in &rows {
        bytes += d.body.len();
        if keep > 0 && bytes > MAX_PAGE_BYTES {
            break;
        }
        keep += 1;
    }
    more |= keep < rows.len();
    rows.truncate(keep);
    if rows.last().is_some_and(|d| d.seq > inbox.read_seq) {
        return Ok(None);
    }
    Ok(Some(json!({
        "deliveries": rows.into_iter().map(delivery_view).collect::<Vec<_>>(),
        "more": more,
        "ackedSeq": inbox.acked_seq,
        "readSeq": inbox.read_seq,
        "lastSeq": inbox.last_seq,
    })))
}

/// `GET /me/webhook-inboxes/{id}/deliveries`: the oldest waiting deliveries, in order. Reading removes nothing.
///
/// It does move the inbox's read mark up to the last delivery of the page it answers with (the page as cut by `limit`
/// and by [`MAX_PAGE_BYTES`], not the rows looked at), in this same transaction: that mark is what an acknowledgement
/// may reach. So this takes a write transaction.
pub fn pending(tx: &mut Tx<'_>, user: &User, id: &str, limit: usize, limits: &Limits, now: i64) -> MiniResult<Value> {
    let inbox = owned(tx, user, id)?;
    let limit = limit.clamp(1, MAX_PAGE);
    let mut rows = tx.webhook_inbox_deliveries(&inbox.id, now - limits.max_age_ms, limit + 1)?;
    let mut more = rows.len() > limit;
    rows.truncate(limit);
    let (mut bytes, mut keep) = (0usize, 0usize);
    for d in &rows {
        bytes += d.body.len();
        if keep > 0 && bytes > MAX_PAGE_BYTES {
            break;
        }
        keep += 1;
    }
    more |= keep < rows.len();
    rows.truncate(keep);
    let mut read_seq = inbox.read_seq;
    if let Some(last) = rows.last().map(|d| d.seq).filter(|seq| *seq > read_seq) {
        tx.webhook_inbox_mark_read(&inbox.id, last)?;
        read_seq = last;
    }
    Ok(json!({
        "deliveries": rows.into_iter().map(delivery_view).collect::<Vec<_>>(),
        "more": more,
        "ackedSeq": inbox.acked_seq,
        "readSeq": read_seq,
        "lastSeq": inbox.last_seq,
    }))
}

/// `POST /me/webhook-inboxes/{id}/ack` `{upTo}`: removes the deliveries up to and including that sequence number.
///
/// Sending it again, or sending an older number, removes nothing and is not an error (the answer to the first may
/// have been lost). A number the inbox has not given out yet is refused (`ack_past_last`), and so is one past the
/// read mark (`ack_past_read`): accepting either would discard deliveries no drain has returned, one that arrived
/// after the host's last read among them. Every number past `last_seq` is also past the mark; `ack_past_last` is
/// the answer then, being the more specific.
pub fn ack(tx: &mut Tx<'_>, user: &User, id: &str, body: &Value) -> MiniResult<Value> {
    let inbox = owned(tx, user, id)?;
    let up_to = body.get("upTo").and_then(Value::as_i64).filter(|n| *n >= 0).ok_or_else(|| MiniError::invalid("upTo must be a sequence number."))?;
    if up_to > inbox.last_seq {
        return Err(MiniError::invalid("upTo is past the newest delivery of this inbox.").with_detail(json!({"code": "ack_past_last", "lastSeq": inbox.last_seq})));
    }
    if up_to > inbox.read_seq {
        return Err(MiniError::invalid("upTo is past the newest delivery this inbox has handed out. Read the deliveries first.")
            .with_detail(json!({"code": "ack_past_read", "readSeq": inbox.read_seq})));
    }
    let removed = tx.webhook_deliveries_ack(&inbox.id, up_to)?;
    Ok(json!({"acked": removed, "ackedSeq": inbox.acked_seq.max(up_to)}))
}

/// The inbox a public address belongs to, if any. The address is looked up by its hash, as tokens are.
pub fn by_key(tx: &mut Tx<'_>, key: &str) -> MiniResult<Option<WebhookInbox>> {
    tx.webhook_inbox_by_key(&hash_token(key))
}

/// Whether a registration handshake presented the owner's verify token. Compares hashes, in constant time.
pub fn verifies(inbox: &WebhookInbox, verify_token: &str) -> bool {
    ct_eq(hash_token(verify_token).as_bytes(), inbox.verify_hash.as_bytes())
}

/// The kept headers of a request as the JSON object stored with its delivery.
pub fn stored_headers<'a>(get: impl Fn(&str) -> Option<&'a str>) -> String {
    let kept: Map<String, Value> = STORED_HEADERS
        .iter()
        .filter_map(|name| get(name).filter(|v| v.len() <= MAX_HEADER_VALUE_BYTES).map(|v| (name.to_string(), Value::String(v.to_string()))))
        .collect();
    Value::Object(kept).to_string()
}

/// What became of a delivery.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Received {
    Stored(i64),
    /// The inbox is at its count or byte bound; nothing was stored.
    Full,
    /// The inbox was deleted between the lookup and the write.
    Gone,
}

/// Stores one delivery if it fits. What is past its age is removed first, so stale deliveries never crowd out new ones.
pub fn receive(tx: &mut Tx<'_>, inbox_id: &str, headers: &str, body: &[u8], limits: &Limits, now: i64) -> MiniResult<Received> {
    let cutoff = now - limits.max_age_ms;
    // No bound of its own: an inbox never holds more than its limit.
    tx.webhook_deliveries_expire(Some(inbox_id), cutoff, usize::MAX >> 1)?;
    let (count, bytes) = tx.webhook_inbox_usage(inbox_id, cutoff)?;
    let size = (headers.len() + body.len()) as u64;
    if count >= limits.max_deliveries || bytes.saturating_add(size) > limits.max_inbox_bytes {
        return Ok(Received::Full);
    }
    Ok(tx.webhook_delivery_push(inbox_id, now, headers, body)?.map_or(Received::Gone, Received::Stored))
}

// ---------------------------------------------------------------- waiting drains

/// The in-memory side: the bounds in force, and which inboxes have a drain waiting, so a delivery wakes only its own.
#[derive(Default)]
pub struct Hub {
    limits: RwLock<Limits>,
    /// Per inbox with a waiting drain: what wakes them, and how many there are.
    waiting: Mutex<HashMap<String, (Arc<Notify>, usize)>>,
}

/// A drain's place among those waiting on an inbox; gives it up when dropped.
pub struct Waiting<'a> {
    hub: &'a Hub,
    inbox_id: String,
    pub notify: Arc<Notify>,
}

impl Hub {
    pub fn limits(&self) -> Limits {
        *self.limits.read().unwrap_or_else(|e| e.into_inner())
    }

    pub fn set_limits(&self, limits: Limits) {
        *self.limits.write().unwrap_or_else(|e| e.into_inner()) = limits;
    }

    /// Wakes the drains waiting on an inbox: something arrived, or it was deleted.
    pub fn wake(&self, inbox_id: &str) {
        if let Some((notify, _)) = self.waiting.lock().unwrap_or_else(|e| e.into_inner()).get(inbox_id) {
            notify.notify_waiters();
        }
    }

    /// Takes a place among the drains waiting on an inbox, or refuses when [`MAX_WAITERS_PER_INBOX`] already wait.
    pub fn wait(&self, inbox_id: &str) -> MiniResult<Waiting<'_>> {
        let mut waiting = self.waiting.lock().unwrap_or_else(|e| e.into_inner());
        let entry = waiting.entry(inbox_id.to_string()).or_insert_with(|| (Arc::new(Notify::new()), 0));
        if entry.1 >= MAX_WAITERS_PER_INBOX {
            return Err(MiniError::rate_limited("Too many requests are already waiting on this inbox.", 1000));
        }
        entry.1 += 1;
        Ok(Waiting { hub: self, inbox_id: inbox_id.to_string(), notify: entry.0.clone() })
    }
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        let mut waiting = self.hub.waiting.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(entry) = waiting.get_mut(&self.inbox_id) {
            entry.1 = entry.1.saturating_sub(1);
            if entry.1 == 0 {
                waiting.remove(&self.inbox_id);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn inbox(verify: &str) -> WebhookInbox {
        WebhookInbox {
            id: "whi_1".into(),
            user_id: "u1".into(),
            key_hash: hash_token("key"),
            verify_hash: hash_token(verify),
            label: String::new(),
            created_at: 1,
            last_seq: 0,
            read_seq: 0,
            acked_seq: 0,
            last_received_at: None,
        }
    }

    #[test]
    fn only_the_whole_verify_token_verifies() {
        let i = inbox("the-owners-verify-token");
        assert!(verifies(&i, "the-owners-verify-token"));
        for wrong in ["", "the-owners-verify-toke", "the-owners-verify-token ", "THE-OWNERS-VERIFY-TOKEN", i.verify_hash.as_str()] {
            assert!(!verifies(&i, wrong), "{wrong:?}");
        }
    }

    #[test]
    fn only_listed_headers_of_a_sane_length_are_kept() {
        let sent = [("content-type", "application/json".to_string()), ("x-hub-signature-256", "sha256=ab".to_string()), ("cookie", "a=b".to_string())];
        let get = |name: &str| sent.iter().find(|(k, _)| *k == name).map(|(_, v)| v.as_str());
        assert_eq!(stored_headers(get), r#"{"content-type":"application/json","x-hub-signature-256":"sha256=ab"}"#);
        let long = [("x-hub-signature-256", "a".repeat(MAX_HEADER_VALUE_BYTES + 1))];
        assert_eq!(stored_headers(|name| long.iter().find(|(k, _)| *k == name).map(|(_, v)| v.as_str())), "{}");
        assert_eq!(stored_headers(|_| None), "{}");
    }

    #[test]
    fn a_fifth_waiting_drain_is_refused_and_places_are_given_back() {
        let hub = Hub::default();
        let held: Vec<_> = (0..MAX_WAITERS_PER_INBOX).map(|_| hub.wait("whi_1").unwrap()).collect();
        assert_eq!(hub.wait("whi_1").err().map(|e| e.code), Some(ErrorCode::RateLimited));
        assert!(hub.wait("whi_2").is_ok(), "another inbox has its own places");
        drop(held);
        assert!(hub.waiting.lock().unwrap().is_empty(), "nothing is kept for an inbox nobody waits on");
        assert!(hub.wait("whi_1").is_ok());
    }
}
