//! Sending (docs/design/company-and-federation.md § 3, Delivery): a message for anyone outside its org is written to
//! `fed_outbox` in the transaction that stores it, one row per destination (`local` for this portal's other orgs, else a
//! portal host). A background pass delivers due rows, outside any transaction: in process for `local`, signed over HTTPS
//! otherwise. A failure is retried after 1 minute, doubling up to 1 hour (a receiver's `Retry-After` up to that hour too);
//! 5 days after the message was written, or when the receiver refuses for good, the sender's conversation gets a "not
//! delivered" notice. Delivery is at least once; the inbox stores once.
//!
//! Rows for this portal's other orgs are delivered in a pass of their own, so they never wait behind another portal.
//! Other portals are sent to at once, [`PER_HOST`] rows at a time each and [`PER_HOST_PASS`] per pass; once a row for a
//! portal does not get through, that portal's other rows wait for its next try instead of each waiting out a timeout.
//! An org has at most [`MAX_PENDING_ORG`] rows waiting and a person [`MAX_PENDING_SENDER`]; past that, sending to anyone
//! outside the org is refused for a while (`429 outbox_full`).

use super::inbox::{self, RefusedTo};
use super::policy::Peer;
use super::wire::{strip_host, ConversationRef, Delivery, FedId, Receipt, WireMessage, VERSION};
use super::{OutboxRow, OutboxState};
use crate::events::MessageDraft;
use crate::http::PortalState;
use crate::model::*;
use crate::ratelimit::Class;
use crate::service::messages;
use crate::store::Tx;
use mini_contract::{new_id, ErrorCode, MiniError, MiniResult};
use serde_json::{json, Value};
use std::collections::BTreeMap;

pub const FIRST_RETRY_MS: i64 = 60 * 1000;
pub const MAX_RETRY_MS: i64 = 3600 * 1000;
pub const GIVE_UP_MS: i64 = 5 * 24 * 3600 * 1000;
/// Rows looked at per pass, for each of the two passes (this portal's other orgs, other portals).
pub const BATCH: usize = 50;
/// Rows sent to one portal at once.
pub const PER_HOST: usize = 2;
/// Rows for one portal per pass.
pub const PER_HOST_PASS: usize = 8;
/// Deliveries to other portals at once.
pub const PARALLEL: usize = 16;
/// Rows waiting to go out, per org and per sender, before sending outside the org is refused.
pub const MAX_PENDING_ORG: i64 = 10_000;
pub const MAX_PENDING_SENDER: i64 = 1_000;

/// When a row written at `created_at` is given up on.
pub fn deadline(created_at: i64) -> i64 {
    created_at.saturating_add(GIVE_UP_MS)
}

/// When to try a row again after its `attempts`-th failure, or `None` to give up. The receiver's `Retry-After` is a floor,
/// up to [`MAX_RETRY_MS`]; no try is later than the [`deadline`], which is the last.
pub fn next_try(created_at: i64, attempts: i64, now: i64, retry_after_ms: Option<i64>, base_ms: i64) -> Option<i64> {
    let last = deadline(created_at);
    if now >= last {
        return None;
    }
    let wait = base_ms.saturating_mul(1i64 << (attempts - 1).clamp(0, 30)).min(MAX_RETRY_MS);
    let floor = retry_after_ms.unwrap_or(0).clamp(0, MAX_RETRY_MS);
    Some(now.saturating_add(wait.max(floor)).min(last))
}

// ---------------------------------------------------------------- writing

/// The id peers know a message of this portal by.
fn message_ref(tx: &mut Tx<'_>, id: &str) -> MiniResult<FedId> {
    Ok(tx.fed_message_key(id)?.and_then(|k| FedId::parse(&k)).unwrap_or_else(|| FedId::local(id)))
}

/// Queues `m` for every destination in `outside` (the conversation's members outside its org, by destination), within
/// `caps` (rows waiting for the org, and for the sender).
pub fn enqueue(tx: &mut Tx<'_>, org: &Org, conv: &ConversationRow, m: &MessageRow, outside: BTreeMap<Peer, Vec<Address>>, caps: (i64, i64)) -> MiniResult<usize> {
    if outside.is_empty() {
        return Ok(0);
    }
    let (for_org, for_sender) = tx.fed_outbox_pending(&org.id, &m.sender_id)?;
    if for_org + outside.len() as i64 > caps.0 || for_sender + outside.len() as i64 > caps.1 {
        return Err(super::coded(
            MiniError::new(ErrorCode::RateLimited, "Too much mail to people outside this organisation is still waiting to be delivered. Try again later."),
            "outbox_full",
            json!({"retryAfterMs": FIRST_RETRY_MS}),
        ));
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
            sender_id: m.sender_id.clone(),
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
    /// Not tried: an earlier row for the same portal did not get through in this pass.
    pub deferred: usize,
    /// Tried (or deferred), but what came of it could not be written. Such a row is as it was before the pass, so it
    /// is still due and the next pass takes it up again; it is in none of the other counts.
    pub unrecorded: usize,
}

impl Pass {
    fn add(&mut self, o: Pass) {
        self.delivered += o.delivered;
        self.retried += o.retried;
        self.refused += o.refused;
        self.failed += o.failed;
        self.deferred += o.deferred;
        self.unrecorded += o.unrecorded;
    }
}

/// Delivers every row due at `now`: this portal's other orgs, then other portals. Does nothing while federation is off.
pub async fn deliver_due(state: &PortalState, now: i64) -> MiniResult<Pass> {
    let mut pass = deliver_local(state, now).await?;
    pass.add(deliver_remote(state, now).await?);
    Ok(pass)
}

/// Rows for this portal's other orgs: one short transaction each. One such pass at a time.
pub async fn deliver_local(state: &PortalState, now: i64) -> MiniResult<Pass> {
    let fed = state.federation();
    if !fed.config().enabled {
        return Ok(Pass::default());
    }
    let _one = fed.pass_local.lock().await;
    let rows = state.store.read(move |tx| tx.fed_outbox_due(now, BATCH, BATCH, true)).await?;
    let mut pass = Pass::default();
    for row in rows {
        let id = row.id.clone();
        let recorded = deliver(state, row, now, &mut pass).await;
        settle(state, &id, recorded, &mut pass);
    }
    sweep(state, now).await?;
    Ok(pass)
}

fn publish(state: &PortalState, drafts: Vec<MessageDraft>) {
    for d in drafts {
        state.events().publish_message_created(d);
    }
}

/// Ends one row's turn in a pass: publishes what recording it wrote, or, when the write failed (a busy database, say),
/// logs it and counts the row as [`Pass::unrecorded`]. One row's failed write does not end the pass for the others:
/// each is its own transaction, and the row that was not written is unchanged and due again at the next pass. A
/// delivery that did reach its receiver is sent a second time then, which the receiver takes as the same message.
fn settle(state: &PortalState, row_id: &str, recorded: MiniResult<Vec<MessageDraft>>, pass: &mut Pass) {
    match recorded {
        Ok(drafts) => publish(state, drafts),
        Err(e) => {
            pass.unrecorded += 1;
            tracing::warn!(row = %row_id, error = %e.message, "federation: a delivery's outcome was not recorded; the row stays due");
        }
    }
}

/// Rows for other portals due at `now`, and waits for them: every due row has been tried (or deferred) when it returns.
pub async fn deliver_remote(state: &PortalState, now: i64) -> MiniResult<Pass> {
    let mut pass = Pass::default();
    loop {
        let (tasks, skipped) = start_remote(state, now).await?;
        let started = !tasks.is_empty();
        for t in tasks {
            pass.add(t.await.map_err(|e| MiniError::internal(format!("delivery task failed: {e}")))??);
        }
        // A row tried or waiting is no longer due, so this ends once a pass finds nothing left.
        if skipped == 0 && !started {
            return Ok(pass);
        }
        if skipped > 0 {
            // Some portal had rows on their way from another pass: once they are done, look again.
            state.federation().on_the_way_done().await;
        }
    }
}

/// Starts delivering the rows for other portals due at `now` (see the module), each portal's in a task of its own, and
/// returns the tasks and how many due rows it left because their portal already had rows on their way. Selecting rows is
/// one pass at a time; sending is not, so a slow portal never holds up rows for the others.
pub async fn start_remote(state: &PortalState, now: i64) -> MiniResult<(Vec<tokio::task::JoinHandle<MiniResult<Pass>>>, usize)> {
    let fed = state.federation();
    if !fed.config().enabled {
        return Ok((Vec::new(), 0));
    }
    let _one = fed.pass.lock().await;
    let rows = due_remote(state, now).await?;
    start_hosts(state, now, rows).await
}

/// Rows for other portals due at `now`, by portal.
async fn due_remote(state: &PortalState, now: i64) -> MiniResult<BTreeMap<Peer, Vec<OutboxRow>>> {
    let rows = state.store.read(move |tx| tx.fed_outbox_due(now, BATCH, PER_HOST_PASS, false)).await?;
    let mut by_host: BTreeMap<Peer, Vec<OutboxRow>> = BTreeMap::new();
    for row in rows {
        by_host.entry(row.dest.clone()).or_default().push(row);
    }
    Ok(by_host)
}

/// Claims each portal in `read` and starts its task. `read` was read before the claims, and a pass that held a portal
/// until just now may have saved tries for some of those rows; so a claimed portal's rows are read again after the claim
/// (nobody else writes them while it is held), and a row already tried is not sent twice.
async fn start_hosts(state: &PortalState, now: i64, read: BTreeMap<Peer, Vec<OutboxRow>>) -> MiniResult<(Vec<tokio::task::JoinHandle<MiniResult<Pass>>>, usize)> {
    let mut skipped = 0;
    let mut claimed = BTreeMap::new();
    for (host, rows) in read {
        match super::OnTheWay::start(state.clone(), host.clone()) {
            Some(guard) => {
                claimed.insert(host, guard);
            }
            None => skipped += rows.len(),
        }
    }
    if claimed.is_empty() {
        return Ok((Vec::new(), skipped));
    }
    let mut fresh = due_remote(state, now).await?;
    let mut tasks = Vec::new();
    for (host, guard) in claimed {
        // A portal with nothing left due is released here, when `guard` drops.
        let Some(rows) = fresh.remove(&host) else { continue };
        let state = state.clone();
        let full = rows.len() == PER_HOST_PASS;
        tasks.push(tokio::spawn(async move {
            let done = host_rows(&state, rows, now).await;
            drop(guard);
            // A full batch that all got through: that portal may have more waiting, so the next pass starts now rather than
            // at the next send or tick.
            if full && done.as_ref().is_ok_and(|p| p.retried + p.deferred + p.failed + p.unrecorded == 0) {
                state.federation().wake_remote();
            }
            done
        }));
    }
    Ok((tasks, skipped))
}

/// One portal's rows, [`PER_HOST`] at a time. Once one does not get through, the rest wait for its next try.
async fn host_rows(state: &PortalState, rows: Vec<OutboxRow>, now: i64) -> MiniResult<Pass> {
    let slots = state.federation().sending.clone();
    let mut pass = Pass::default();
    let base = state.federation().config().retry_base_ms;
    let mut rest = rows.into_iter();
    loop {
        let round: Vec<OutboxRow> = rest.by_ref().take(PER_HOST).collect();
        if round.is_empty() {
            return Ok(pass);
        }
        let tries = round.into_iter().map(|row| {
            let slots = slots.clone();
            async move {
                let _slot = slots.acquire_owned().await;
                let outcome = attempt_remote(state, &row, now).await;
                (row, outcome)
            }
        });
        let mut stalled: Option<(i64, String)> = None;
        for (row, outcome) in futures_util::future::join_all(tries).await {
            if let Outcome::Retry(why, after) = &outcome {
                let until = next_try(row.created_at, row.attempts + 1, now, *after, base).unwrap_or(now + base);
                stalled = Some(stalled.map_or((until, why.clone()), |(u, w)| (u.min(until), w)));
            }
            let id = row.id.clone();
            let recorded = record_now(state, row, outcome, now, &mut pass).await;
            settle(state, &id, recorded, &mut pass);
        }
        if let Some((until, why)) = stalled {
            for row in rest {
                let id = row.id.clone();
                let recorded = defer(state, row, until, &why, now, &mut pass).await;
                settle(state, &id, recorded, &mut pass);
            }
            return Ok(pass);
        }
    }
}

/// `row` waits until `until` without a try, unless it is past its [`deadline`]: then it is given up on, with the notice.
async fn defer(state: &PortalState, row: OutboxRow, until: i64, why: &str, now: i64, pass: &mut Pass) -> MiniResult<Vec<MessageDraft>> {
    if now >= deadline(row.created_at) {
        return record_now(state, row, Outcome::Retry(why.to_string(), None), now, pass).await;
    }
    let (id, attempts, at, why) = (row.id.clone(), row.attempts, until.min(deadline(row.created_at)), format!("not tried: {why}"));
    state.store.write(move |tx| tx.fed_outbox_update(&id, OutboxState::Pending, attempts, at, Some(&why))).await?;
    pass.deferred += 1;
    Ok(Vec::new())
}

async fn attempt_remote(state: &PortalState, row: &OutboxRow, now: i64) -> Outcome {
    let d: Delivery = match serde_json::from_str(&row.payload) {
        Ok(d) => d,
        Err(e) => return Outcome::Refused("bad_delivery".into(), e.to_string()),
    };
    let Peer::Remote(host) = row.dest.clone() else {
        return Outcome::Refused("bad_delivery".into(), "not a row for another portal".into());
    };
    let fed_state = state.clone();
    tokio::task::spawn_blocking(move || post(&fed_state, &host, d, now)).await.unwrap_or_else(|e| Outcome::Retry(format!("delivery task failed: {e}"), None))
}

/// Old nonces and finished rows go; a pass runs on every send, so once a minute is enough. A read asks
/// first whether there is anything to delete, so a portal with no federation traffic never takes the
/// writer for this.
async fn sweep(state: &PortalState, now: i64) -> MiniResult<()> {
    let fed = state.federation();
    if now - fed.swept_at.load(std::sync::atomic::Ordering::Relaxed) >= 60_000 {
        fed.swept_at.store(now, std::sync::atomic::Ordering::Relaxed);
        let nonces = now - 2 * super::sign::MAX_SKEW_SECS * 1000;
        let done = now - GIVE_UP_MS;
        if state.store.read(move |tx| tx.fed_sweep_due(nonces, done)).await? {
            state.store.write(move |tx| tx.fed_sweep(nonces, done)).await?;
        }
    }
    Ok(())
}

/// One row for another org of this portal.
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
                let (r, st) = (row.clone(), state.clone());
                let base = state.federation().config().retry_base_ms;
                let got = state
                    .store
                    .write(move |tx| {
                        let rcv = inbox::receive(tx, &d, &inbox::Sender::Local(r.org_id.clone()), &inbox::Budget::of(&st.inner.limiter), now)?;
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
                    Err(e) if e.code == ErrorCode::RateLimited => {
                        let after = e.detail.as_ref().and_then(|d| d["retryAfterMs"].as_i64());
                        Outcome::Retry("rate_limited".into(), after)
                    }
                    Err(e) => Outcome::Refused(code_of(&e), e.message),
                }
            }
        }
        Peer::Remote(_) => attempt_remote(state, &row, now).await,
    };
    record_now(state, row, outcome, now, pass).await
}

fn code_of(e: &mini_contract::MiniError) -> String {
    e.detail.as_ref().and_then(|d| d["code"].as_str()).map(String::from).unwrap_or_else(|| format!("{:?}", e.code).to_lowercase())
}

async fn record_now(state: &PortalState, row: OutboxRow, outcome: Outcome, now: i64, pass: &mut Pass) -> MiniResult<Vec<MessageDraft>> {
    // Counted once the row is written: a row whose write fails is `unrecorded`, not delivered or retried.
    let mut done = Pass::default();
    match &outcome {
        Outcome::Delivered(_) => done.delivered += 1,
        Outcome::Refused(..) => done.refused += 1,
        Outcome::Retry(..) if now >= deadline(row.created_at) => done.failed += 1,
        Outcome::Retry(..) => done.retried += 1,
    }
    if let Outcome::Retry(e, _) | Outcome::Refused(_, e) = &outcome {
        tracing::info!(dest = %row.dest, message = %row.message_id, attempts = row.attempts + 1, error = %e, "federation: delivery not done");
    }
    let base = state.federation().config().retry_base_ms;
    let drafts = state.store.write(move |tx| record(tx, &row, outcome, now, base)).await?;
    pass.add(done);
    Ok(drafts)
}

/// A refusal's code as this portal knows it: what a receiver sends is matched against these, so its own words never
/// reach a notice.
pub fn known_code(code: &str) -> &'static str {
    match code {
        "not_here" => "not_here",
        "unknown_recipient" => "unknown_recipient",
        "federation_denied" => "federation_denied",
        "hop_limit" => "hop_limit",
        "not_a_member" => "not_a_member",
        "not_origin" => "not_origin",
        "too_large" => "too_large",
        "bad_delivery" | "alignment" | "federation_kind" => "bad_delivery",
        "gave_up" => "gave_up",
        _ => "refused",
    }
}

/// What a notice says for a [`known_code`].
fn reason(code: &str) -> &'static str {
    match code {
        "not_here" => "that address is not on the portal it names",
        "unknown_recipient" => "nobody there receives mail at that address",
        "federation_denied" => "their organisation does not accept mail from yours",
        "hop_limit" => "bots there stop answering each other until a person writes",
        "not_a_member" => "they are not in this conversation there",
        "not_origin" => "their side does not know this conversation",
        "too_large" => "the conversation is full there",
        "bad_delivery" => "their portal could not take this message",
        "gave_up" => "gave up after 5 days of trying to reach their portal",
        _ => "their portal refused it",
    }
}

/// Writes the attempt's result to the row and, for anyone it did not reach, a notice to the sender. The row keeps the
/// receiver's own words (`last_error`, for the operator's logs); the notice has only codes.
pub fn record(tx: &mut Tx<'_>, row: &OutboxRow, outcome: Outcome, now: i64, base_ms: i64) -> MiniResult<Vec<MessageDraft>> {
    let attempts = row.attempts + 1;
    let sent: Vec<Address> = serde_json::from_str::<Delivery>(&row.payload).map(|d| d.to).unwrap_or_default();
    let all = |code: &'static str| sent.iter().map(|a| (a.clone(), code)).collect::<Vec<_>>();
    let (state, next_at, error, bounce): (OutboxState, i64, Option<String>, Vec<(Address, &'static str)>) = match outcome {
        // Only those it was sent to: a receiver cannot name anyone else in the sender's conversation.
        Outcome::Delivered(refused) => {
            let bounce = refused.into_iter().filter(|r| sent.contains(&r.to)).map(|r| (r.to, known_code(&r.code))).collect();
            (OutboxState::Delivered, now, None, bounce)
        }
        Outcome::Refused(code, why) => (OutboxState::Refused, now, Some(format!("{why} ({code})")), all(known_code(&code))),
        Outcome::Retry(why, after) => match next_try(row.created_at, attempts, now, after, base_ms) {
            Some(at) => (OutboxState::Pending, at, Some(why), Vec::new()),
            None => (OutboxState::Failed, now, Some(why), all("gave_up")),
        },
    };
    tx.fed_outbox_update(&row.id, state, attempts, next_at, error.as_deref())?;
    // Partner proposals are single-recipient DMs, so a validated recipient refusal is final
    // even if the peer acknowledged the batch. Keep this separate from generic outbox metrics.
    if state != OutboxState::Pending {
        let delivery = if state == OutboxState::Delivered && !bounce.is_empty() { "refused" } else { state.as_str() };
        tx.record_partner_proposal_delivery(&row.message_id, delivery)?;
    }
    Ok(notice(tx, row, &bounce, now)?.into_iter().collect())
}

/// "Not delivered to …" in the sender's conversation, written by the portal (`system:federation`), never as the sender,
/// from the codes alone. It carries the failed message's hop count, so it neither starts nor resets a bot chain, and it
/// is a notice (`notice` in the message), never sent on.
fn notice(tx: &mut Tx<'_>, row: &OutboxRow, bounce: &[(Address, &'static str)], now: i64) -> MiniResult<Option<MessageDraft>> {
    if bounce.is_empty() {
        return Ok(None);
    }
    let (Some(conv), Some(orig)) = (tx.conversation_by_id(&row.conversation_id)?, tx.message_by_id(&row.message_id)?) else {
        return Ok(None);
    };
    let mut body = String::from("Not delivered:");
    for (a, code) in bounce.iter().take(20) {
        body.push_str(&format!("\n- {a}: {} ({code})", reason(code)));
    }
    if bounce.len() > 20 {
        body.push_str(&format!("\n- and {} more", bounce.len() - 20));
    }
    let body: String = body.chars().take(messages::MAX_BODY_BYTES / 4).collect();
    let author = Address::federation();
    let m = MessageRow {
        id: new_id("msg"),
        conversation_id: conv.id.clone(),
        seq: conv.head + 1,
        sender_id: author.owner().into_owned(),
        from: author,
        via: None,
        client_id: None,
        subject: None,
        body,
        mentions: Vec::new(),
        reply_to: Some(orig.id.clone()),
        hops: orig.hops,
        at: now,
        edited_at: None,
        removed_at: None,
    };
    let detail = json!({
        "code": "not_delivered", "message": orig.id,
        "to": bounce.iter().map(|(a, _)| a).collect::<Vec<_>>(),
        "reasons": bounce.iter().map(|(a, code)| json!({"to": a, "code": code})).collect::<Vec<_>>(),
    });
    tx.message_insert(&m)?;
    tx.fed_notice_insert(&m.id, &detail)?;
    let mut message = messages::message_json(&m);
    message["notice"] = detail;
    Ok(Some(messages::draft(&conv, &m.sender_id, message)))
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
    let d = d.globalize(&me.host);
    let body = match serde_json::to_vec(&d) {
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
    let retry_after = retry_after_ms(res.headers().get("retry-after").and_then(|v| v.to_str().ok()));
    let body = res.into_body().into_with_config().limit(super::net::MAX_ANSWER_BYTES);
    if status == 200 {
        let Some(refused) = body.read_json().ok().and_then(|r| Receipt::refusals_for(r, &d.to)) else {
            return Outcome::Retry(format!("{host} returned an invalid delivery receipt"), retry_after);
        };
        let refused = refused.into_iter().map(|r| RefusedTo { to: strip_host(r.to, Some(&me.host)), ..r }).collect();
        return Outcome::Delivered(refused);
    }
    let answer: Value = body.read_json().unwrap_or(Value::Null);
    let code = answer["error"]["detail"]["code"].as_str().or(answer["error"]["code"].as_str()).unwrap_or("error").to_string();
    let why = answer["error"]["message"].as_str().unwrap_or("refused").chars().take(300).collect::<String>();
    match status {
        429 => Outcome::Retry(format!("{host} is rate limiting"), retry_after),
        // Their copy of our keys may be stale, or the clocks disagree: worth another try.
        401 => Outcome::Retry(format!("{host} refused the signature ({code})"), None),
        400 | 403 | 404 | 409 | 413 | 422 => Outcome::Refused(code, format!("{host}: {why}")),
        _ => Outcome::Retry(format!("{host} answered {status}"), retry_after),
    }
}

/// A `Retry-After` of whole seconds in ms, at most [`MAX_RETRY_MS`] (an HTTP date is not read).
pub fn retry_after_ms(v: Option<&str>) -> Option<i64> {
    v?.trim().parse::<u64>().ok().map(|s| s.min(MAX_RETRY_MS as u64 / 1000) as i64 * 1000)
}

/// The background tasks: a pass for this portal's other orgs and one for other portals, each at start, whenever a message
/// is queued, and every 30 seconds. A slow portal never holds up the loopback.
pub async fn run(state: PortalState, stop: tokio::sync::watch::Receiver<bool>) {
    let local = tokio::spawn(passes(state.clone(), stop.clone(), true));
    passes(state, stop, false).await;
    let _ = local.await;
}

async fn passes(state: PortalState, mut stop: tokio::sync::watch::Receiver<bool>, local: bool) {
    loop {
        let now = mini_contract::now_ms();
        // Other portals' rows go on in tasks of their own; the next wake-up starts on whatever else is due.
        let done = if local { deliver_local(&state, now).await.map(drop) } else { start_remote(&state, now).await.map(drop) };
        if let Err(e) = done {
            tracing::warn!(error = %e.message, local, "federation: delivery pass failed");
        }
        tokio::select! {
            _ = tokio::time::sleep(std::time::Duration::from_secs(30)) => {}
            _ = state.federation().woken(local) => {}
            _ = stop.changed() => break,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A pass reads the due rows and then claims their portal; the pass that held the portal until then may have saved
    /// tries for some of them. Those rows used to be sent again (with their old attempt count written back after).
    #[test]
    fn a_pass_that_claims_after_an_earlier_pass_saved_its_tries_does_not_send_them_again() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::open_state(dir.path(), None, Some(false)).unwrap();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let host = Peer::parse("busy.test").unwrap();
        let t0 = mini_contract::now_ms();
        rt.block_on(async {
            let h = host.clone();
            state
                .store
                .write(move |tx| {
                    tx.insert_user(&User { id: "u".into(), email: "u@acme.test".into(), name: "U".into(), is_operator: false, created_at: t0 }, "x")?;
                    let org = Org { id: "o".into(), slug: "acme".into(), name: "Acme".into(), logo_svg: None, color: None, created_at: t0, created_by: "u".into(), shared_bots: None };
                    tx.insert_org(&org)?;
                    for m in ["m1", "m2"] {
                        // Not a delivery: a try is refused at once, with no request made.
                        let row = OutboxRow {
                            id: format!("ob-{m}"), org_id: "o".into(), conversation_id: "c".into(), message_id: m.into(), sender_id: "u".into(), dest: h.clone(),
                            payload: "not a delivery".into(), attempts: 0, created_at: t0, next_at: t0, state: OutboxState::Pending, last_error: None,
                        };
                        tx.fed_outbox_insert(&row)?;
                    }
                    Ok(())
                })
                .await
                .unwrap();

            // This pass reads both rows as due, and before it claims the portal, the pass holding it saves a try for m1.
            let read = due_remote(&state, t0).await.unwrap();
            assert_eq!(read[&host].len(), 2);
            let later_read = read.clone();
            state.store.write(move |tx| tx.fed_outbox_update("ob-m1", OutboxState::Pending, 1, t0 + FIRST_RETRY_MS, Some("busy.test answered 503"))).await.unwrap();

            let (tasks, skipped) = start_hosts(&state, t0, read).await.unwrap();
            assert_eq!((tasks.len(), skipped), (1, 0));
            let mut pass = Pass::default();
            for t in tasks {
                pass.add(t.await.unwrap().unwrap());
            }
            assert_eq!(pass, Pass { refused: 1, ..Pass::default() }, "only m2 is tried");
            let m1 = state.store.read(|tx| tx.fed_outbox_for_message("m1")).await.unwrap().remove(0);
            assert_eq!((m1.attempts, m1.next_at), (1, t0 + FIRST_RETRY_MS), "m1 keeps the earlier pass's try");

            // A pass that read both before either was tried finds nothing left: it starts nothing and lets the portal go.
            let (tasks, skipped) = start_hosts(&state, t0, later_read).await.unwrap();
            assert_eq!((tasks.len(), skipped), (0, 0));
            assert!(state.federation().on_the_way.lock().unwrap().is_empty());
        });
    }

    /// Recording one row's outcome failing (a busy database, say) used to end the pass with that error, and the rows
    /// after it waited for another pass.
    #[test]
    fn a_row_whose_outcome_cannot_be_written_does_not_stop_the_rest_of_the_pass() {
        let dir = tempfile::tempdir().unwrap();
        let state = crate::open_state(dir.path(), None, Some(false)).unwrap();
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let host = Peer::parse("busy.test").unwrap();
        let t0 = mini_contract::now_ms();
        rt.block_on(async {
            let h = host.clone();
            state
                .store
                .write(move |tx| {
                    tx.insert_user(&User { id: "u".into(), email: "u@acme.test".into(), name: "U".into(), is_operator: false, created_at: t0 }, "x")?;
                    let org = Org { id: "o".into(), slug: "acme".into(), name: "Acme".into(), logo_svg: None, color: None, created_at: t0, created_by: "u".into(), shared_bots: None };
                    tx.insert_org(&org)?;
                    for (i, m) in ["m1", "m2", "m3"].into_iter().enumerate() {
                        // Not a delivery: a try is refused at once, with no request made.
                        let row = OutboxRow {
                            id: format!("ob-{m}"), org_id: "o".into(), conversation_id: "c".into(), message_id: m.into(), sender_id: "u".into(), dest: h.clone(),
                            payload: "not a delivery".into(), attempts: 0, created_at: t0 + i as i64, next_at: t0, state: OutboxState::Pending, last_error: None,
                        };
                        tx.fed_outbox_insert(&row)?;
                    }
                    Ok(())
                })
                .await
                .unwrap();
            // The first row of the pass is the one that cannot be written.
            let db = rusqlite::Connection::open(dir.path().join("portal.db")).unwrap();
            db.busy_timeout(std::time::Duration::from_secs(5)).unwrap();
            db.execute_batch("CREATE TRIGGER m1_fails BEFORE UPDATE ON fed_outbox WHEN OLD.id = 'ob-m1' BEGIN SELECT RAISE(ABORT, 'made to fail'); END;").unwrap();
            let read = due_remote(&state, t0 + 10).await.unwrap();
            assert_eq!(read[&host].iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), ["ob-m1", "ob-m2", "ob-m3"]);
            let (tasks, _) = start_hosts(&state, t0 + 10, read).await.unwrap();
            let mut pass = Pass::default();
            for t in tasks {
                pass.add(t.await.unwrap().expect("the pass goes on"));
            }
            assert_eq!(pass, Pass { refused: 2, unrecorded: 1, ..Pass::default() });
            let row = |m: &'static str| {
                let store = state.store.clone();
                async move { store.read(move |tx| tx.fed_outbox_for_message(m)).await.unwrap().remove(0) }
            };
            let m1 = row("m1").await;
            assert_eq!((m1.state, m1.attempts, m1.next_at), (OutboxState::Pending, 0, t0), "m1 is as it was, and still due");
            for m in ["m2", "m3"] {
                assert_eq!(row(m).await.state, OutboxState::Refused, "{m}");
            }
            // Once the write works again, the next pass records it.
            db.execute_batch("DROP TRIGGER m1_fails;").unwrap();
            let read = due_remote(&state, t0 + 10).await.unwrap();
            let (tasks, _) = start_hosts(&state, t0 + 10, read).await.unwrap();
            let mut pass = Pass::default();
            for t in tasks {
                pass.add(t.await.unwrap().unwrap());
            }
            assert_eq!(pass, Pass { refused: 1, ..Pass::default() });
            assert_eq!(row("m1").await.state, OutboxState::Refused);
        });
    }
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

    /// Review finding 4: a receiver's `Retry-After` could put a row's next try years away, past the point it should have
    /// been given up on; no try is later than the deadline, and `Retry-After` counts up to an hour.
    #[test]
    fn no_try_is_later_than_the_deadline_or_an_hour_away() {
        let t0 = 1_000_000;
        assert_eq!(next_try(t0, 1, t0, Some(i64::MAX), FIRST_RETRY_MS), Some(t0 + MAX_RETRY_MS));
        assert_eq!(next_try(t0, 1, t0, Some(-5), FIRST_RETRY_MS), Some(t0 + FIRST_RETRY_MS));
        let late = deadline(t0) - 1_000;
        assert_eq!(next_try(t0, 9, late, None, FIRST_RETRY_MS), Some(deadline(t0)), "the last try is at the deadline");
        assert_eq!(retry_after_ms(Some("315360000")), Some(MAX_RETRY_MS));
        assert_eq!(retry_after_ms(Some(" 30 ")), Some(30_000));
        assert_eq!(retry_after_ms(Some("Wed, 21 Oct 2015 07:28:00 GMT")), None);
        assert_eq!(retry_after_ms(Some("99999999999999999999999")), None);
    }
}
