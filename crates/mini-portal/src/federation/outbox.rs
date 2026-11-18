//! Sending (docs/design/company-and-federation.md § 3, Delivery): a message for anyone outside its org is written to
//! `fed_outbox` in the transaction that stores it, one row per destination (`local` for this portal's other orgs, else a
//! portal host). A background pass delivers due rows, outside any transaction: in process for `local`, signed over HTTPS
//! otherwise. A failure is retried after 1 minute, doubling up to 1 hour; after 5 days, or when the receiver refuses for
//! good, the sender's conversation gets a "not delivered" notice. Delivery is at least once; the inbox stores once.

use super::inbox::{self, RefusedTo};
use super::policy::Peer;
use super::wire::{ConversationRef, Delivery, FedId, WireMessage, VERSION};
use super::{OutboxRow, OutboxState};
use crate::events::MessageDraft;
use crate::http::PortalState;
use crate::model::*;
use crate::ratelimit::Class;
use crate::service::messages;
use crate::store::Tx;
use mini_contract::{new_id, ErrorCode, MiniResult};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const FIRST_RETRY_MS: i64 = 60 * 1000;
pub const MAX_RETRY_MS: i64 = 3600 * 1000;
pub const GIVE_UP_MS: i64 = 5 * 24 * 3600 * 1000;
/// Rows looked at per pass.
pub const BATCH: usize = 50;

/// When to try a row again after its `attempts`-th failure, or `None` to give up. The receiver's `Retry-After` is a floor.
pub fn next_try(created_at: i64, attempts: i64, now: i64, retry_after_ms: Option<i64>, base_ms: i64) -> Option<i64> {
    if now - created_at >= GIVE_UP_MS {
        return None;
    }
    let wait = base_ms.saturating_mul(1i64 << (attempts - 1).clamp(0, 30)).min(MAX_RETRY_MS);
    Some(now + wait.max(retry_after_ms.unwrap_or(0)))
}

// ---------------------------------------------------------------- writing

/// The id peers know a message of this portal by.
fn message_ref(tx: &mut dyn Tx, id: &str) -> MiniResult<FedId> {
    Ok(tx.fed_message_key(id)?.and_then(|k| FedId::parse(&k)).unwrap_or_else(|| FedId::local(id)))
}

/// Queues `m` for every destination in `outside` (the conversation's members outside its org, by destination).
pub fn enqueue(tx: &mut dyn Tx, org: &Org, conv: &ConversationRow, m: &MessageRow, outside: BTreeMap<Peer, Vec<Address>>) -> MiniResult<usize> {
    if outside.is_empty() {
        return Ok(0);
    }
    let conversation = ConversationRef { id: super::origin_of(tx, &conv.id)?, kind: conv.kind, title: conv.title.clone() };
    let reply_to = match &m.reply_to {
        Some(r) => Some(message_ref(tx, r)?),
        None => None,
    };
    let message = WireMessage {
        id: FedId::local(&m.id),
        from: m.from.clone(),
        via: m.via.clone(),
        subject: m.subject.clone(),
        body: m.body.clone(),
        reply_to,
        hops: m.hops,
        at: m.at,
    };
    let n = outside.len();
    for (dest, to) in outside {
        let d = Delivery { v: VERSION, origin: Peer::Local, org: org.slug.clone(), to, conversation: conversation.clone(), message: message.clone() };
        tx.fed_outbox_insert(&OutboxRow {
            id: new_id("fob"),
            org_id: org.id.clone(),
            conversation_id: conv.id.clone(),
            message_id: m.id.clone(),
            dest,
            payload: serde_json::to_string(&d).map_err(|e| mini_contract::MiniError::internal(e.to_string()))?,
            attempts: 0,
            created_at: m.at,
            next_at: m.at,
            state: OutboxState::Pending,
            last_error: None,
        })?;
    }
    Ok(n)
}

// ---------------------------------------------------------------- delivering

/// What one attempt came to.
#[derive(Debug, Clone)]
pub enum Outcome {
    /// Accepted; these recipients were refused.
    Delivered(Vec<RefusedTo>),
    /// Refused for good (`code`, why).
    Refused(String, String),
    /// Try again (why, and the receiver's `Retry-After` in ms).
    Retry(String, Option<i64>),
}

/// What a pass did, for tests and logs.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Pass {
    pub delivered: usize,
    pub retried: usize,
    pub refused: usize,
    pub failed: usize,
}

/// Delivers every row due at `now`. One pass at a time; does nothing while federation is off.
pub async fn deliver_due(state: &PortalState, now: i64) -> MiniResult<Pass> {
    let fed = state.federation();
    if !fed.config().enabled {
        return Ok(Pass::default());
    }
    let _one = fed.pass.lock().await;
    let rows = state.store.read(move |tx| tx.fed_outbox_due(now, BATCH)).await?;
    let mut pass = Pass::default();
    for row in rows {
        let drafts = deliver(state, row, now, &mut pass).await?;
        for d in drafts {
            state.events().publish_message_created(d);
        }
    }
    // A pass runs on every send; clearing old rows once a minute is enough.
    if now - fed.swept_at.load(std::sync::atomic::Ordering::Relaxed) >= 60_000 {
        fed.swept_at.store(now, std::sync::atomic::Ordering::Relaxed);
        let nonces = now - 2 * super::sign::MAX_SKEW_SECS * 1000;
        state.store.write(move |tx| tx.fed_sweep(nonces, now - GIVE_UP_MS)).await?;
    }
    Ok(pass)
}

async fn deliver(state: &PortalState, row: OutboxRow, now: i64, pass: &mut Pass) -> MiniResult<Vec<MessageDraft>> {
    let d: Delivery = match serde_json::from_str(&row.payload) {
        Ok(d) => d,
        Err(e) => return record_now(state, row, Outcome::Refused("bad_delivery".into(), e.to_string()), now, pass).await,
    };
    let limits = state.inner.limiter.limits();
    let limited = || -> Option<i64> {
        if !limits.enabled {
            return None;
        }
        let l = &state.inner.limiter;
        l.check(Class::FedPortal, &format!("local/{}", row.org_id)).and_then(|_| l.check(Class::FedSender, &d.message.from.to_string())).err().map(|x| x.retry_after_secs as i64 * 1000)
    };
    let outcome = match row.dest.clone() {
        Peer::Local => {
            if let Some(after) = limited() {
                Outcome::Retry("rate_limited".into(), Some(after))
            } else {
                // The receiving side and the outbox row change together: delivered exactly once.
                let r = row.clone();
                let base = state.federation().config().retry_base_ms;
                let got = state
                    .store
                    .write(move |tx| {
                        let rcv = inbox::receive(tx, &d, &inbox::Sender::Local(r.org_id.clone()), now)?;
                        let mut drafts = rcv.drafts;
                        drafts.extend(record(tx, &r, Outcome::Delivered(rcv.refused), now, base)?);
                        Ok(drafts)
                    })
                    .await;
                match got {
                    Ok(drafts) => {
                        pass.delivered += 1;
                        return Ok(drafts);
                    }
                    Err(e) if matches!(e.code, ErrorCode::Internal | ErrorCode::Conflict) => Outcome::Retry(e.message, None),
                    Err(e) => Outcome::Refused(code_of(&e), e.message),
                }
            }
        }
        Peer::Remote(host) => {
            let fed_state = state.clone();
            tokio::task::spawn_blocking(move || post(&fed_state, &host, d, now))
                .await
                .unwrap_or_else(|e| Outcome::Retry(format!("delivery task failed: {e}"), None))
        }
    };
    record_now(state, row, outcome, now, pass).await
}

fn code_of(e: &mini_contract::MiniError) -> String {
    e.detail.as_ref().and_then(|d| d["code"].as_str()).map(String::from).unwrap_or_else(|| format!("{:?}", e.code).to_lowercase())
}

async fn record_now(state: &PortalState, row: OutboxRow, outcome: Outcome, now: i64, pass: &mut Pass) -> MiniResult<Vec<MessageDraft>> {
    match &outcome {
        Outcome::Delivered(_) => pass.delivered += 1,
        Outcome::Refused(..) => pass.refused += 1,
        Outcome::Retry(..) if now - row.created_at >= GIVE_UP_MS => pass.failed += 1,
        Outcome::Retry(..) => pass.retried += 1,
    }
    if let Outcome::Retry(e, _) | Outcome::Refused(_, e) = &outcome {
        tracing::info!(dest = %row.dest, message = %row.message_id, attempts = row.attempts + 1, error = %e, "federation: delivery not done");
    }
    let base = state.federation().config().retry_base_ms;
    state.store.write(move |tx| record(tx, &row, outcome, now, base)).await
}

/// Writes the attempt's result to the row and, for anyone it did not reach, a notice to the sender.
pub fn record(tx: &mut dyn Tx, row: &OutboxRow, outcome: Outcome, now: i64, base_ms: i64) -> MiniResult<Vec<MessageDraft>> {
    let attempts = row.attempts + 1;
    let to = || -> Vec<Address> { serde_json::from_str::<Delivery>(&row.payload).map(|d| d.to).unwrap_or_default() };
    let (state, next_at, error, bounce): (OutboxState, i64, Option<String>, Vec<(Address, String)>) = match outcome {
        Outcome::Delivered(refused) => {
            let bounce = refused.into_iter().map(|r| (r.to, format!("{} ({})", r.message, r.code))).collect();
            (OutboxState::Delivered, now, None, bounce)
        }
        Outcome::Refused(code, why) => {
            let why = format!("{why} ({code})");
            (OutboxState::Refused, now, Some(why.clone()), to().into_iter().map(|a| (a, why.clone())).collect())
        }
        Outcome::Retry(why, after) => match next_try(row.created_at, attempts, now, after, base_ms) {
            Some(at) => (OutboxState::Pending, at, Some(why), Vec::new()),
            None => {
                let msg = format!("gave up after 5 days of retrying ({why})");
                (OutboxState::Failed, now, Some(why), to().into_iter().map(|a| (a, msg.clone())).collect())
            }
        },
    };
    tx.fed_outbox_update(&row.id, state, attempts, next_at, error.as_deref())?;
    Ok(notice(tx, row, &bounce, now)?.into_iter().collect())
}

/// "Not delivered to …" in the sender's conversation. It is written as the sender with the failed message's hop count, so
/// it neither starts nor resets a bot chain, and it is a notice (`notice` in the message), never sent on.
fn notice(tx: &mut dyn Tx, row: &OutboxRow, bounce: &[(Address, String)], now: i64) -> MiniResult<Option<MessageDraft>> {
    if bounce.is_empty() {
        return Ok(None);
    }
    let (Some(conv), Some(orig)) = (tx.conversation_by_id(&row.conversation_id)?, tx.message_by_id(&row.message_id)?) else {
        return Ok(None);
    };
    let mut body = String::from("Not delivered:");
    for (a, why) in bounce.iter().take(20) {
        body.push_str(&format!("\n- {a}: {why}"));
    }
    if bounce.len() > 20 {
        body.push_str(&format!("\n- and {} more", bounce.len() - 20));
    }
    let body: String = body.chars().take(messages::MAX_BODY_BYTES / 4).collect();
    let m = MessageRow {
        id: new_id("msg"),
        conversation_id: conv.id.clone(),
        seq: conv.head + 1,
        from: orig.from.clone(),
        sender_id: orig.sender_id.clone(),
        via: None,
        client_id: None,
        subject: None,
        body,
        mentions: Vec::new(),
        reply_to: Some(orig.id.clone()),
        hops: orig.hops,
        at: now,
    };
    let detail = json!({"code": "not_delivered", "message": orig.id, "to": bounce.iter().map(|(a, _)| a).collect::<Vec<_>>()});
    tx.message_insert(&m)?;
    tx.fed_notice_insert(&m.id, &detail)?;
    let mut message = messages::message_json(&m);
    message["notice"] = detail;
    Ok(Some(messages::draft(&conv, &orig.sender_id, message)))
}

/// One signed POST to `host`'s inbox (blocking).
fn post(state: &PortalState, host: &Host, d: Delivery, now: i64) -> Outcome {
    let fed = state.federation();
    let (Some(me), Some(keys)) = (fed.identity(), fed.keys()) else {
        return Outcome::Retry("this portal has no public identity to sign with".into(), None);
    };
    let (inbox, _) = match fed.peer(host, None) {
        Ok(p) => p,
        Err(e) => return Outcome::Retry(format!("{host}: {e}"), None),
    };
    let body = match serde_json::to_vec(&d.globalize(&me.host)) {
        Ok(b) => b,
        Err(e) => return Outcome::Refused("bad_delivery".into(), e.to_string()),
    };
    let nonce = {
        use base64::Engine;
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(rand::random::<[u8; 18]>())
    };
    let keyid = format!("{}#{}", me.host, keys.current_id);
    let s = super::sign::sign(&keys.current, &keyid, "POST", &inbox, &body, now / 1000, &nonce);
    let res = super::net::agent(fed.config().insecure_local, super::net::TIMEOUT)
        .post(&inbox)
        .header("content-type", "application/json")
        .header("content-digest", &s.content_digest)
        .header("signature-input", &s.signature_input)
        .header("signature", &s.signature)
        .send(&body[..]);
    let res = match res {
        Ok(r) => r,
        Err(e) => return Outcome::Retry(format!("{host}: {e}"), None),
    };
    let status = res.status().as_u16();
    let retry_after = res.headers().get("retry-after").and_then(|v| v.to_str().ok()).and_then(|v| v.trim().parse::<i64>().ok()).map(|s| s * 1000);
    let answer: Value = res.into_body().with_config().limit(super::net::MAX_ANSWER_BYTES).read_json().unwrap_or(Value::Null);
    let code = answer["error"]["detail"]["code"].as_str().or(answer["error"]["code"].as_str()).unwrap_or("error").to_string();
    let why = answer["error"]["message"].as_str().unwrap_or("refused").chars().take(300).collect::<String>();
    match status {
        200 => {
            let refused = answer["refused"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|r| {
                    let to = super::wire::strip_host(Address::parse(r["to"].as_str()?)?, Some(&me.host));
                    let code = match r["code"].as_str()? {
                        "not_here" => "not_here",
                        "unknown_recipient" => "unknown_recipient",
                        "federation_denied" => "federation_denied",
                        "hop_limit" => "hop_limit",
                        "not_a_member" => "not_a_member",
                        "not_origin" => "not_origin",
                        "too_large" => "too_large",
                        _ => "refused",
                    };
                    Some(RefusedTo { to, code, message: r["message"].as_str().unwrap_or("refused").chars().take(300).collect() })
                })
                .collect();
            Outcome::Delivered(refused)
        }
        429 => Outcome::Retry(format!("{host} is rate limiting"), retry_after),
        // Their copy of our keys may be stale, or the clocks disagree: worth another try.
        401 => Outcome::Retry(format!("{host} refused the signature ({code})"), None),
        400 | 403 | 404 | 409 | 413 | 422 => Outcome::Refused(code, format!("{host}: {why}")),
        _ => Outcome::Retry(format!("{host} answered {status}"), retry_after),
    }
}

/// The background task: a pass at start, whenever a message is queued, and every 30 seconds.
pub async fn run(state: PortalState, mut stop: tokio::sync::watch::Receiver<bool>) {
    loop {
        if let Err(e) = deliver_due(&state, mini_contract::now_ms()).await {
            tracing::warn!(error = %e.message, "federation: delivery pass failed");
        }
        tokio::select! {
            _ = tokio::time::sleep(std::time::Duration::from_secs(30)) => {}
            _ = state.federation().woken() => {}
            _ = stop.changed() => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_back_off_from_a_minute_to_an_hour_and_stop_after_five_days() {
        let t0 = 1_000_000;
        let waits: Vec<i64> = (1..=9).map(|n| next_try(t0, n, t0, None, FIRST_RETRY_MS).unwrap() - t0).collect();
        assert_eq!(waits, [1, 2, 4, 8, 16, 32, 60, 60, 60].map(|m| m * 60 * 1000));
        assert_eq!(next_try(t0, 1, t0, Some(5 * 60 * 1000), FIRST_RETRY_MS), Some(t0 + 5 * 60 * 1000), "Retry-After is a floor");
        assert_eq!(next_try(t0, 500, t0, None, FIRST_RETRY_MS), Some(t0 + MAX_RETRY_MS));
        assert!(next_try(t0, 3, t0 + GIVE_UP_MS - 1, None, FIRST_RETRY_MS).is_some());
        assert_eq!(next_try(t0, 3, t0 + GIVE_UP_MS, None, FIRST_RETRY_MS), None);
    }
}
