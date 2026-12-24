//! Partner review (Prompt 40, a gated pilot): one shared read-only project snapshot reviewed by one named person on
//! another portal (docs/design/partner-review.md).
//!
//! What crosses: a direct message on the existing federation path carrying a bounded reference
//! (`mini-share:<origin host>/<share id>`) and nothing else of the artifact. Each time the recipient opens it, their
//! portal signs a request to the origin's `POST /fed/v1/share` naming the recipient; the origin checks the signature,
//! that the signer is the recipient's portal and the recipient is the one named, and that the share, the snapshot, the
//! org's pilot switch and its federation policy all still allow it — then answers with the snapshot and counts the open.
//! Nothing is cached on the recipient's portal, so a revoke takes effect on the next open. Receiving the message grants
//! nothing: it is not a member of any workspace or project, and no Agent runs because of it.

use super::policy::Peer;
use super::routes::{verified, Verified};
use super::{coded, org_policy, FedCtx, OutboxState, INBOX};
use crate::events::MessageDraft;
use crate::http::{ApiError, Auth, JsonIn, PortalState};
use crate::model::*;
use crate::perm::{self, Perm, Target};
use crate::ratelimit::Class;
use crate::service::messages::{self, ConversationIn, MessageIn};
use crate::service::{audit, find_org};
use crate::store::Tx;
use axum::extract::{DefaultBodyLimit, Path, Request, State};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post, put};
use axum::{Json, Router};
use mini_contract::{new_id, now_ms, ErrorCode, MiniError, MiniResult};
use serde::Deserialize;
use serde_json::{json, Value};

/// The origin's per-open endpoint, beside the inbox.
pub const SHARE: &str = "/fed/v1/share";
/// A per-open request: a share id and an address.
const MAX_OPEN_BYTES: usize = 4 * 1024;
/// The largest snapshot the pilot sends; the answer limit leaves room for JSON escaping.
pub const MAX_SHARE_BYTES: usize = 256 * 1024;
pub(super) const MAX_SHARE_ANSWER_BYTES: u64 = 2 * 1024 * 1024;
const REF_PREFIX: &str = "mini-share:";
const MAX_NOTE_CHARS: usize = 1000;

/// What the origin cannot take back, shown in the preview, on the sharing record and to the recipient.
pub const CANNOT_RECALL: &str = "Revoking stops every future open from the origin. It cannot recall what already left: \
the message with the title and reference stays in the recipient's mailbox, and anything the recipient deliberately \
copied, printed, saved or screenshotted while it was open is theirs to keep. Share only what you could live with being kept.";

/// `fed_shares`.
#[derive(Debug, Clone)]
pub struct ShareRow {
    pub id: String,
    pub org_id: String,
    pub snapshot_id: String,
    pub title: String,
    /// `user:<id>@<host>`: one named person on another portal.
    pub recipient: String,
    pub conversation_id: Option<String>,
    pub message_id: Option<String>,
    pub created_by: String,
    pub created_at: i64,
    pub revoked_at: Option<i64>,
    pub revoked_by: Option<String>,
    pub open_count: i64,
    pub last_opened_at: Option<i64>,
}

/// A share reference as it appears in a message: `mini-share:<host>/<id>`.
pub fn reference(host: &Host, id: &str) -> String {
    format!("{REF_PREFIX}{host}/{id}")
}

fn is_share_id(s: &str) -> bool {
    (1..=64).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Reads a reference back (untrusted input: the host must parse and the id be plain).
pub fn parse_reference(s: &str) -> Option<(Host, String)> {
    let (host, id) = s.trim().strip_prefix(REF_PREFIX)?.split_once('/')?;
    is_share_id(id).then(|| Some((Host::parse(host)?, id.to_string())))?
}

// ---------------------------------------------------------------- the gate

/// Whether the org has opted in to the pilot. Off until an org owner or admin turns it on.
pub fn pilot_enabled(tx: &mut Tx<'_>, org_id: &str) -> MiniResult<bool> {
    Ok(tx.fed_share_pilot(org_id)?.is_some_and(|(on, _, _)| on))
}

/// One remote human: `user:<id>@<host>` on a portal other than this one.
pub(super) fn recipient_of(fed: &FedCtx, raw: &str) -> MiniResult<(Address, Host)> {
    let a = Address::parse(raw.trim()).ok_or_else(|| MiniError::invalid("recipient must be an address like user:<id>@<portal>."))?;
    let a = fed.localize(a);
    match &a {
        Address::User { host: Some(h), .. } => {
            let h = h.clone();
            Ok((a, h))
        }
        Address::User { host: None, .. } => Err(MiniError::invalid("Partner review is for someone on another portal. Share inside the org instead.")),
        _ => Err(MiniError::invalid("Partner review is for one named person, not a bot or a group.")),
    }
}

/// The snapshot behind a share: a live, project-scoped snapshot of this org that `user` can see and may share.
fn shareable(tx: &mut Tx<'_>, user: &User, org: &Org, snapshot_id: &str) -> MiniResult<SnapshotRow> {
    let s = tx.snapshot_by_id(snapshot_id)?.filter(|s| s.org_id == org.id).ok_or_else(|| MiniError::not_found("Snapshot not found."))?;
    let Some(project) = s.project_id.clone() else {
        return Err(MiniError::invalid("Only a snapshot of a project can be shared with a partner."));
    };
    if !perm::can(tx, user, Perm::ViewProject, &Target::Project(project))? {
        return Err(MiniError::not_found("Snapshot not found."));
    }
    if s.created_by != user.id && !perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))? {
        return Err(MiniError::forbidden("Only the person who made this snapshot or an org admin can share it outside the organisation."));
    }
    if s.revoked_at.is_some() || s.expires_at <= now_ms() {
        return Err(MiniError::invalid("This snapshot is revoked or expired."));
    }
    if s.content.len() > MAX_SHARE_BYTES {
        return Err(MiniError::invalid(format!("The pilot shares snapshots up to {} KB.", MAX_SHARE_BYTES / 1024)));
    }
    Ok(s)
}

/// Select an existing, recipient-specific share for an agreement without opening or duplicating it.
pub(super) fn result_candidate(
    tx: &mut Tx<'_>, user: &User, org: &str, id: &str, recipient: &Address,
) -> MiniResult<(ShareRow, SnapshotRow)> {
    let missing = || coded(
        MiniError::not_found("This result share is not available for this agreement."),
        "partner_result_share_unavailable", json!({}),
    );
    if !is_share_id(id) {
        return Err(missing());
    }
    let s = tx.fed_share_by_id(id)?.filter(|s| {
        s.org_id == org && s.created_by == user.id && s.revoked_at.is_none() &&
        s.message_id.is_some() && Address::parse(&s.recipient).as_ref() == Some(recipient)
    }).ok_or_else(missing)?;
    let org = tx.org_by_id(org)?.ok_or_else(missing)?;
    let snapshot = shareable(tx, user, &org, &s.snapshot_id).map_err(|e| {
        if e.code == ErrorCode::Internal { e } else { missing() }
    })?;
    Ok((s, snapshot))
}

fn sharer_name(tx: &mut Tx<'_>, id: &str) -> MiniResult<String> {
    Ok(tx.user_by_id(id)?.map(|u| if u.name.trim().is_empty() { "Someone".to_string() } else { u.name }).unwrap_or_else(|| "Someone".into()))
}

fn clean_note(note: Option<String>) -> MiniResult<Option<String>> {
    let note = note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty());
    if note.as_ref().is_some_and(|n| n.chars().count() > MAX_NOTE_CHARS) {
        return Err(MiniError::invalid(format!("note is at most {MAX_NOTE_CHARS} characters.")));
    }
    Ok(note)
}

/// The message that carries the reference: exactly what leaves at share time.
fn message_body(by: &str, title: &str, note: Option<&str>, reference: &str) -> String {
    let mut b = format!("{by} shared \"{title}\" with you for review (read-only).\n\n");
    if let Some(n) = note {
        b.push_str(n);
        b.push_str("\n\n");
    }
    b.push_str("Open it in Portal under Shared and skills, Partner review; each open is checked with the sender's portal, and it stops working if they revoke it.\n");
    b.push_str("Reply in this conversation with your review.\n\n");
    b.push_str(reference);
    b
}

// ---------------------------------------------------------------- origin: preview, share, record, revoke

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShareIn {
    pub snapshot_id: String,
    pub recipient: String,
    #[serde(default)]
    pub note: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PilotIn {
    pub enabled: bool,
}

struct Plan {
    org: Org,
    snapshot: SnapshotRow,
    recipient: Address,
    host: Host,
    body: String,
    share_id: String,
    blockers: Vec<Value>,
}

/// Everything a share would do, without doing it. `blockers` say why it cannot go now.
fn plan(tx: &mut Tx<'_>, user: &User, org_key: &str, input: &ShareIn, fed: &FedCtx) -> MiniResult<Plan> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let Some(me) = fed.host.clone().filter(|_| fed.enabled) else {
        return Err(coded(MiniError::invalid("This portal does not exchange mail with other portals."), "federation_disabled", json!({})));
    };
    let (recipient, host) = recipient_of(fed, &input.recipient)?;
    let snapshot = shareable(tx, user, &org, &input.snapshot_id)?;
    let note = clean_note(input.note.clone())?;
    let share_id = new_id("psh");
    let by = sharer_name(tx, &user.id)?;
    let body = message_body(&by, &snapshot.title, note.as_deref(), &reference(&me, &share_id));
    let mut blockers = Vec::new();
    if !pilot_enabled(tx, &org.id)? {
        blockers.push(json!({"code": "share_pilot_off", "message": "Partner review is off for this organisation."}));
    }
    if !org_policy(tx, &org.id)?.reaches(&Peer::Remote(host.clone()), None) {
        blockers.push(json!({"code": "federation_denied", "message": format!("This organisation does not exchange mail with {host}.")}));
    }
    if tx.fed_shares_for_org(&org.id)?.iter().any(|s| s.snapshot_id == snapshot.id && s.revoked_at.is_none()) {
        blockers.push(json!({"code": "share_exists", "message": "This snapshot already has a live partner share. Revoke it first."}));
    }
    Ok(Plan { org, snapshot, recipient, host, body, share_id, blockers })
}

/// `POST /orgs/{org}/partner-shares/preview`: the approved recipient and exactly what leaves, now and on each open.
pub fn preview(tx: &mut Tx<'_>, user: &User, org_key: &str, input: ShareIn, fed: &FedCtx) -> MiniResult<Value> {
    let p = plan(tx, user, org_key, &input, fed)?;
    let by = sharer_name(tx, &p.snapshot.created_by)?;
    Ok(json!({
        "recipient": {"address": p.recipient, "portal": p.host.to_string()},
        "allowed": p.blockers.is_empty(),
        "blockers": p.blockers,
        "leavesNow": {"kind": "dm", "to": p.recipient, "body": p.body},
        "leavesOnEachOpen": {
            "title": p.snapshot.title, "kind": p.snapshot.kind, "content": p.snapshot.content,
            "bytes": p.snapshot.content.len(), "sharedBy": by,
        },
        "staysHome": ["The project, its workspace and every other artifact", "Who else is in the organisation", "Any Agent, run or tool"],
        "cannotRecall": CANNOT_RECALL,
    }))
}

/// `POST /orgs/{org}/partner-shares`: records the share and sends the reference. The message goes through the outbox
/// like any other, so delivery (or its explicit failure) shows on the record.
pub fn create(tx: &mut Tx<'_>, user: &User, org_key: &str, input: ShareIn, fed: &FedCtx) -> MiniResult<(Value, Option<MessageDraft>)> {
    let p = plan(tx, user, org_key, &input, fed)?;
    if let Some(b) = p.blockers.first() {
        let code = b["code"].as_str().unwrap_or("share_blocked");
        let msg = b["message"].as_str().unwrap_or("This share cannot go now.").to_string();
        let e = if code == "share_exists" { MiniError::new(ErrorCode::Conflict, msg) } else { MiniError::forbidden(msg) };
        return Err(coded(e, code, json!({})));
    }
    let conv = messages::create(
        tx,
        user,
        &p.org.id,
        ConversationIn { kind: ConversationKind::Dm, title: None, scope: None, members: vec![p.recipient.clone()], from: None, client_id: None, open: false },
        fed,
    )?;
    let conversation_id = conv["conversation"]["id"].as_str().ok_or_else(|| MiniError::internal("conversation without an id"))?.to_string();
    let (sent, event) = messages::send(
        tx,
        user,
        &p.org.id,
        &conversation_id,
        MessageIn { body: p.body, subject: None, reply_to: None, from: None, via: None, client_id: None },
        fed,
    )?;
    let message_id = sent["message"]["id"].as_str().map(str::to_string);
    let row = ShareRow {
        id: p.share_id,
        org_id: p.org.id.clone(),
        snapshot_id: p.snapshot.id.clone(),
        title: p.snapshot.title.clone(),
        recipient: p.recipient.to_string(),
        conversation_id: Some(conversation_id),
        message_id,
        created_by: user.id.clone(),
        created_at: now_ms(),
        revoked_at: None,
        revoked_by: None,
        open_count: 0,
        last_opened_at: None,
    };
    tx.fed_share_insert(&row)?;
    audit(tx, Some(&p.org.id), Some(user), "partner_share.create", "partner_share", &row.id, json!({"snapshotId": row.snapshot_id, "recipient": row.recipient, "projectId": p.snapshot.project_id}))?;
    Ok((json!({"share": record_json(tx, &row)?}), event))
}

/// The project of the snapshot behind a share: its live events go to that project's people (events.rs).
fn share_project(tx: &mut Tx<'_>, s: &ShareRow) -> MiniResult<Option<String>> {
    Ok(tx.snapshot_by_id(&s.snapshot_id)?.and_then(|x| x.project_id))
}

/// May `user` see this share on the record: the person who shared it, an org admin, or anyone who can see its project.
fn sees(tx: &mut Tx<'_>, user: &User, s: &ShareRow) -> MiniResult<bool> {
    if s.created_by == user.id || perm::can(tx, user, Perm::ManageOrg, &Target::Org(s.org_id.clone()))? {
        return Ok(true);
    }
    Ok(match share_project(tx, s)? {
        Some(p) => perm::can(tx, user, Perm::ViewProject, &Target::Project(p))?,
        None => false,
    })
}

fn record_json(tx: &mut Tx<'_>, s: &ShareRow) -> MiniResult<Value> {
    let delivery = match &s.message_id {
        Some(m) => tx.fed_outbox_for_message(m)?.into_iter().next().map(|o| {
            let state = match o.state {
                OutboxState::Pending if o.attempts > 0 => "retrying",
                st => st.as_str(),
            };
            json!({"state": state, "attempts": o.attempts, "nextAt": o.next_at, "error": o.last_error})
        }),
        None => None,
    };
    let snapshot_live = tx.snapshot_by_id(&s.snapshot_id)?.is_some_and(|x| x.revoked_at.is_none() && x.expires_at > now_ms());
    Ok(json!({
        "id": s.id, "snapshotId": s.snapshot_id, "title": s.title, "recipient": s.recipient,
        "conversationId": s.conversation_id, "createdBy": {"id": s.created_by, "name": sharer_name(tx, &s.created_by)?},
        "createdAt": s.created_at, "revokedAt": s.revoked_at, "revokedBy": s.revoked_by,
        "openCount": s.open_count, "lastOpenedAt": s.last_opened_at,
        "state": if s.revoked_at.is_some() { "revoked" } else if !snapshot_live { "snapshot_gone" } else { "live" },
        "delivery": delivery.unwrap_or(json!({"state": "unknown"})),
    }))
}

/// `GET /orgs/{org}/partner-shares`: the pilot switch and the sharing record.
pub fn list(tx: &mut Tx<'_>, user: &User, org_key: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let pilot = tx.fed_share_pilot(&org.id)?;
    let can_edit = perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    let mut shares = Vec::new();
    for s in tx.fed_shares_for_org(&org.id)? {
        if sees(tx, user, &s)? {
            shares.push(record_json(tx, &s)?);
        }
    }
    Ok(json!({
        "pilot": {"enabled": pilot.as_ref().is_some_and(|p| p.0), "updatedBy": pilot.as_ref().map(|p| &p.1), "updatedAt": pilot.as_ref().map(|p| p.2), "canEdit": can_edit},
        "shares": shares,
        "cannotRecall": CANNOT_RECALL,
    }))
}

/// `PUT /orgs/{org}/partner-shares/pilot {enabled}`: org owners and admins. Turning it off stops every open at once.
pub fn set_pilot(tx: &mut Tx<'_>, user: &User, org_key: &str, input: PilotIn) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    tx.fed_put_share_pilot(&org.id, input.enabled, &user.id, now_ms())?;
    audit(tx, Some(&org.id), Some(user), "partner_share.pilot", "org", &org.id, json!({"enabled": input.enabled}))?;
    list(tx, user, &org.id)
}

/// `DELETE /orgs/{org}/partner-shares/{id}`: the sharer or an org admin stops future opens.
pub fn revoke(tx: &mut Tx<'_>, user: &User, org_key: &str, id: &str) -> MiniResult<Value> {
    let org = find_org(tx, org_key)?;
    perm::require(tx, user, Perm::ReadOrg, &Target::Org(org.id.clone()))?;
    let s = tx.fed_share_by_id(id)?.filter(|s| s.org_id == org.id).ok_or_else(|| MiniError::not_found("Share not found."))?;
    if !sees(tx, user, &s)? {
        return Err(MiniError::not_found("Share not found."));
    }
    if s.created_by != user.id && !perm::can(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))? {
        return Err(MiniError::forbidden("Only the person who shared it or an org admin can revoke it."));
    }
    let changed = tx.fed_share_revoke(&s.id, now_ms(), &user.id)?;
    if changed {
        let project_id = share_project(tx, &s)?;
        audit(tx, Some(&org.id), Some(user), "partner_share.revoke", "partner_share", &s.id, json!({"recipient": s.recipient, "projectId": project_id}))?;
    }
    let s = tx.fed_share_by_id(id)?.ok_or_else(|| MiniError::not_found("Share not found."))?;
    Ok(json!({"share": record_json(tx, &s)?, "alreadyRevoked": !changed, "cannotRecall": CANNOT_RECALL}))
}

// ---------------------------------------------------------------- origin: the per-open check

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OpenWire {
    share: String,
    recipient: String,
}

fn unavailable() -> MiniError {
    coded(MiniError::not_found("This share is not available."), "share_unavailable", json!({}))
}

fn stopped() -> MiniError {
    coded(MiniError::forbidden("The sender's organisation has stopped access to this share."), "share_revoked", json!({}))
}

/// Whether `signer`, opening for `recipient`, may read share `id` now. Wrong host, wrong person and an unknown id answer
/// alike, so the endpoint tells nobody else that a share exists.
pub(super) fn authorize_open(tx: &mut Tx<'_>, signer: &Host, id: &str, recipient: &str, now: i64) -> MiniResult<(ShareRow, SnapshotRow)> {
    let s = tx.fed_share_by_id(id)?.ok_or_else(unavailable)?;
    let named = Address::parse(&s.recipient).ok_or_else(unavailable)?;
    let asked = Address::parse(recipient).ok_or_else(unavailable)?;
    if named != asked || named.host() != Some(signer) {
        return Err(unavailable());
    }
    if s.revoked_at.is_some() {
        return Err(stopped());
    }
    let snap = tx.snapshot_by_id(&s.snapshot_id)?.filter(|x| x.revoked_at.is_none() && x.expires_at > now).ok_or_else(stopped)?;
    if !pilot_enabled(tx, &s.org_id)? || !org_policy(tx, &s.org_id)?.reaches(&Peer::Remote(signer.clone()), None) {
        return Err(stopped());
    }
    Ok((s, snap))
}

pub(super) fn record_open(tx: &mut Tx<'_>, share: &ShareRow, snapshot: &SnapshotRow, now: i64) -> MiniResult<()> {
    tx.fed_share_opened(&share.id, now)?;
    audit(tx, Some(&share.org_id), None, "partner_share.open", "partner_share", &share.id,
        json!({"recipient": share.recipient, "projectId": snapshot.project_id}))
}

async fn open_post(State(s): State<PortalState>, req: Request) -> Response {
    match open_inner(&s, req).await {
        Ok(v) => Json(v).into_response(),
        Err(e) => e,
    }
}

#[allow(clippy::result_large_err)]
async fn open_inner(s: &PortalState, req: Request) -> Result<Value, Response> {
    let api = |e: MiniError| ApiError(e).into_response();
    let fed = s.federation();
    let (Some(me), true) = (fed.identity(), fed.config().enabled) else {
        return Err(api(MiniError::not_found("This portal does not exchange mail with other portals.")));
    };
    let target = format!("{}{SHARE}", me.base);
    let Verified { host, body, nonce, now } = verified(s, req, &target, MAX_OPEN_BYTES).await?;
    let limits = s.inner.limiter.limits();
    if limits.enabled {
        s.inner.limiter.check(Class::FedPortal, &super::domain_of(&host)).map_err(IntoResponse::into_response)?;
    }
    let w: OpenWire = serde_json::from_slice(&body).map_err(|e| api(coded(MiniError::invalid(format!("Not an open request: {e}")), "bad_request", json!({}))))?;
    if !is_share_id(&w.share) {
        return Err(api(unavailable()));
    }
    let h = host.to_string();
    let origin = me.host.to_string();
    s.store
        .write(move |tx| {
            if tx.fed_nonce_seen(&h, &nonce, now)? {
                return Err(coded(MiniError::new(ErrorCode::Unauthenticated, "The request's signature was not accepted."), "replay", json!({})));
            }
            let (share, snap) = match authorize_open(tx, &host, &w.share, &w.recipient, now) {
                Ok(x) => x,
                Err(e) => {
                    // A refused open is on the record too (the nonce stays: a replay of it is still a replay).
                    let code = e.detail.as_ref().and_then(|d| d["code"].as_str()).unwrap_or("refused").to_string();
                    if let Some(row) = tx.fed_share_by_id(&w.share)? {
                        audit(tx, Some(&row.org_id), None, "partner_share.open_refused", "partner_share", &row.id, json!({"portal": h, "code": code}))?;
                    }
                    return Ok(Err(e));
                }
            };
            record_open(tx, &share, &snap, now)?;
            let by = sharer_name(tx, &share.created_by)?;
            Ok(Ok(json!({
                "share": {
                    "id": share.id, "origin": origin, "title": snap.title, "kind": snap.kind, "content": snap.content,
                    "sharedBy": by, "sharedAt": share.created_at, "readOnly": true, "cannotRecall": CANNOT_RECALL,
                }
            })))
        })
        .await
        .map_err(api)?
        .map_err(api)
}

// ---------------------------------------------------------------- recipient: open through the origin

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenIn {
    /// A `mini-share:<host>/<id>` reference as it came in the message.
    pub reference: String,
}

/// The origin's codes this portal passes on; anything else is reported as unavailable. Its words never reach the user.
fn known_open_code(code: &str) -> &'static str {
    match code {
        "share_revoked" => "share_revoked",
        "federation_disabled" => "federation_disabled",
        _ => "share_unavailable",
    }
}

fn open_error(code: &str) -> MiniError {
    match code {
        "share_revoked" => stopped(),
        "federation_disabled" => coded(MiniError::new(ErrorCode::UpstreamError, "The sender's portal does not exchange mail with other portals."), code, json!({})),
        "origin_unreachable" => coded(MiniError::new(ErrorCode::UpstreamError, "The sender's portal could not be reached. Try again later."), code, json!({})),
        _ => unavailable(),
    }
}

/// One signed POST to the origin (blocking). The answer is untrusted: only the expected fields are kept, as strings.
fn fetch_share(state: &PortalState, origin: &Host, id: &str, recipient: &Address, now: i64) -> MiniResult<Value> {
    let fed = state.federation();
    let (Some(me), Some(keys)) = (fed.identity(), fed.keys()) else {
        return Err(coded(MiniError::invalid("This portal does not exchange mail with other portals."), "federation_disabled", json!({})));
    };
    let (inbox, _) = fed.peer(origin, None).map_err(|_| open_error("origin_unreachable"))?;
    let base = inbox.strip_suffix(INBOX).ok_or_else(|| open_error("origin_unreachable"))?;
    let url = format!("{base}{SHARE}");
    let body = serde_json::to_vec(&json!({"share": id, "recipient": recipient.to_string()})).map_err(|e| MiniError::internal(e.to_string()))?;
    let nonce = {
        use base64::Engine;
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(rand::random::<[u8; 18]>())
    };
    let keyid = format!("{}#{}", me.host, keys.current_id);
    let sig = super::sign::sign(&keys.current, &keyid, "POST", &url, &body, now / 1000, &nonce);
    let res = super::net::agent(fed.config().insecure_local, super::net::TIMEOUT)
        .post(&url)
        .header("content-type", "application/json")
        .header("content-digest", &sig.content_digest)
        .header("signature-input", &sig.signature_input)
        .header("signature", &sig.signature)
        .send(&body[..])
        .map_err(|_| open_error("origin_unreachable"))?;
    let status = res.status().as_u16();
    let answer: Value = res.into_body().with_config().limit(MAX_SHARE_ANSWER_BYTES).read_json().unwrap_or(Value::Null);
    if status != 200 {
        let code = answer["error"]["detail"]["code"].as_str().unwrap_or_default();
        return Err(open_error(if status == 404 && code.is_empty() { "federation_disabled" } else { known_open_code(code) }));
    }
    let a = &answer["share"];
    let text = |k: &str| a[k].as_str().map(str::to_string);
    let (Some(title), Some(content)) = (text("title"), text("content")) else {
        return Err(unavailable());
    };
    if content.len() > MAX_SHARE_BYTES || title.chars().count() > 200 {
        return Err(unavailable());
    }
    Ok(json!({
        "share": {
            "id": id, "origin": origin.to_string(), "title": title, "kind": text("kind").unwrap_or_else(|| "note".into()),
            "content": content, "sharedBy": text("sharedBy").map(|n| n.chars().take(120).collect::<String>()),
            "sharedAt": a["sharedAt"].as_i64(), "readOnly": true, "cannotRecall": CANNOT_RECALL,
        }
    }))
}

/// `POST /me/partner-shares/open {reference}`: the signed-in person opens a share sent to them. Their own address is the
/// one asked for, so the origin decides; nothing is stored here.
async fn open_me(State(s): State<PortalState>, Auth(c): Auth, JsonIn(b): JsonIn<OpenIn>) -> Result<Json<Value>, ApiError> {
    let fed = s.federation();
    if !fed.config().enabled || fed.identity().is_none() {
        return Err(ApiError(coded(MiniError::invalid("This portal does not exchange mail with other portals."), "federation_disabled", json!({}))));
    }
    let (origin, id) = parse_reference(&b.reference).ok_or_else(|| ApiError(MiniError::invalid("Not a partner share reference.")))?;
    if fed.identity().is_some_and(|me| me.host == origin) {
        return Err(ApiError(MiniError::invalid("That share comes from this portal.")));
    }
    let me = fed.identity().map(|i| i.host);
    let recipient = Address::User { id: c.user.id.clone(), host: me };
    let state = s.clone();
    let v = tokio::task::spawn_blocking(move || fetch_share(&state, &origin, &id, &recipient, now_ms()))
        .await
        .map_err(|e| ApiError(MiniError::internal(e.to_string())))??;
    Ok(Json(v))
}

// ---------------------------------------------------------------- routes

pub fn peer() -> Router<PortalState> {
    Router::new().route(SHARE, post(open_post).layer(DefaultBodyLimit::max(MAX_OPEN_BYTES)))
}

pub fn api() -> Router<PortalState> {
    Router::new()
        .route("/orgs/{org}/partner-shares", get(list_h).post(create_h))
        .route("/orgs/{org}/partner-shares/preview", post(preview_h))
        .route("/orgs/{org}/partner-shares/pilot", put(pilot_h))
        .route("/orgs/{org}/partner-shares/{id}", delete(revoke_h))
        .route("/me/partner-shares/open", post(open_me))
}

async fn list_h(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>) -> Result<Json<Value>, ApiError> {
    Ok(Json(s.store.read(move |tx| list(tx, &c.user, &org)).await?))
}

async fn preview_h(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<ShareIn>) -> Result<Json<Value>, ApiError> {
    let fed = s.federation().ctx();
    Ok(Json(s.store.read(move |tx| preview(tx, &c.user, &org, b, &fed)).await?))
}

async fn create_h(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<ShareIn>) -> Result<Json<Value>, ApiError> {
    let fed = s.federation().ctx();
    let (v, event) = s.store.write(move |tx| create(tx, &c.user, &org, b, &fed)).await?;
    // After the commit, as for any message: announced once, and the reference goes now rather than at the next tick.
    if let Some(event) = event {
        s.events().publish_message_created(event);
    }
    s.federation().wake();
    Ok(Json(v))
}

async fn pilot_h(State(s): State<PortalState>, Auth(c): Auth, Path(org): Path<String>, JsonIn(b): JsonIn<PilotIn>) -> Result<Json<Value>, ApiError> {
    Ok(Json(s.store.write(move |tx| set_pilot(tx, &c.user, &org, b)).await?))
}

async fn revoke_h(State(s): State<PortalState>, Auth(c): Auth, Path((org, id)): Path<(String, String)>) -> Result<Json<Value>, ApiError> {
    Ok(Json(s.store.write(move |tx| revoke(tx, &c.user, &org, &id)).await?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn references_round_trip_and_refuse_junk() {
        let h = Host::parse("b.example.com").unwrap();
        let r = reference(&h, "psh_abc-1");
        assert_eq!(r, "mini-share:b.example.com/psh_abc-1");
        assert_eq!(parse_reference(&r), Some((h, "psh_abc-1".into())));
        for bad in ["", "mini-share:", "mini-share:b.example.com", "mini-share:b.example.com/", "mini-share:b.example.com/a/b", "mini-share:/x", "share:b.example.com/x", "mini-share:b.example.com/a b"] {
            assert_eq!(parse_reference(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_message_carries_the_title_and_reference_and_not_the_content() {
        let b = message_body("Alice", "Q3 plan", Some("Please check section 2"), "mini-share:a.test/psh_1");
        assert!(b.contains("\"Q3 plan\"") && b.contains("Please check section 2") && b.ends_with("mini-share:a.test/psh_1"));
    }

    #[test]
    fn origin_codes_are_mapped_not_passed_through() {
        assert_eq!(known_open_code("share_revoked"), "share_revoked");
        assert_eq!(known_open_code("<script>"), "share_unavailable");
        assert_eq!(known_open_code("replay"), "share_unavailable");
    }
}
