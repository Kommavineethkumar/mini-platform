//! Private partner work-order drafts and explicitly reviewed proposals. Sending never accepts or executes work.

pub(crate) mod result;
pub use result::{AgreementKey, Attachment, RESULT_ACCEPT, RESULT_DECISION, RESULT_OPEN, RESULT_REQUEST_CHANGES, RESULT_STATUS};

use super::{
    coded, org_policy,
    policy::Peer,
    routes::{verified, Verified},
    share::{pilot_enabled, recipient_of},
    wire::FedId,
    FedCtx, OutboxState, INBOX,
};
use crate::events::MessageDraft;
use crate::http::{ApiError, Auth, JsonIn, PortalState};
use crate::model::{Address, ConversationKind, Host, User};
use crate::perm::{self, Perm, Target};
use crate::ratelimit::Class;
use crate::service::{
    find_org,
    messages::{self, ConversationIn, MessageIn},
};
use crate::store::Tx;
use axum::extract::{DefaultBodyLimit, Path, Query, Request, State};
use axum::http::{header, HeaderMap};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use mini_contract::{now_ms, ErrorCode, MiniError, MiniResult};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[derive(Clone)]
pub struct ProposalIn {
    pub(crate) recipient: String,
    pub(crate) objective: String,
    pub(crate) acceptance_condition: String,
}

fn review_text(text: &str, field: &str) -> Result<String, MiniError> {
    let text = text.trim();
    if text.is_empty() || text.len() > 2_048 || text.chars().any(|c| c.is_control() && c != '\n') {
        return Err(MiniError::invalid(format!(
            "{field} must be 1–2,048 bytes of plain text."
        )));
    }
    if !crate::redact::scan(text).is_empty() {
        return Err(MiniError::invalid(format!(
            "{field} looks like it contains a secret. Remove it before reviewing."
        )));
    }
    Ok(text.to_owned())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DraftIn {
    request_id: String,
    review_digest: String,
    proposal: ProposalIn,
}

pub struct Draft {
    pub org: String,
    pub author: String,
    pub request: String,
    pub digest: String,
    pub proposal: ProposalIn,
    pub saved_at: i64,
    pub discarded_at: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DraftSummary {
    pub request_id: String,
    pub recipient: String,
    pub saved_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PageQuery {
    limit: Option<usize>,
    before: Option<String>,
}

struct Review {
    proposal: ProposalIn,
    portal: String,
    digest: String,
    blockers: Vec<Value>,
}

impl Review {
    fn candidate(&self) -> Value {
        json!({
            "recipient": {"address": self.proposal.recipient, "portal": self.portal},
            "objective": self.proposal.objective,
            "acceptanceCondition": self.proposal.acceptance_condition,
        })
    }
}

fn org_for(tx: &mut Tx<'_>, user: &User, key: &str) -> MiniResult<String> {
    let org = find_org(tx, key)?;
    perm::require(tx, user, Perm::ManageOrg, &Target::Org(org.id.clone()))?;
    Ok(org.id)
}

fn plan(
    tx: &mut Tx<'_>,
    user: &User,
    org: &str,
    input: &ProposalIn,
    fed: &FedCtx,
) -> MiniResult<Review> {
    let Some(origin) = fed.host.as_ref().filter(|_| fed.enabled) else {
        return Err(coded(
            MiniError::invalid("This portal does not exchange mail with other portals."),
            "federation_disabled",
            json!({}),
        ));
    };
    let (recipient, host) = recipient_of(fed, &input.recipient)?;
    let objective = review_text(&input.objective, "Objective")?;
    let acceptance = review_text(&input.acceptance_condition, "Acceptance condition")?;
    let mut blockers = Vec::new();
    if !pilot_enabled(tx, org)? {
        blockers.push(json!({"code": "share_pilot_off", "message": "The partner collaboration pilot is off."}));
    }
    if !org_policy(tx, org)?.reaches(&Peer::Remote(host.clone()), None) {
        blockers.push(json!({"code": "federation_denied", "message": "This organisation does not exchange mail with that Portal."}));
    }
    let address = recipient.to_string();
    // Identifies canonical terms, never their authority or the partner's reachability.
    let binding = (
        "mini.partner-work-order.preview.v1",
        origin.to_string(),
        org,
        &user.id,
        &address,
        &objective,
        &acceptance,
    );
    let bytes = serde_json::to_vec(&binding).map_err(|e| MiniError::internal(e.to_string()))?;
    let proposal = ProposalIn {
        recipient: address,
        objective,
        acceptance_condition: acceptance,
    };
    Ok(Review {
        proposal,
        portal: host.to_string(),
        digest: hex::encode(Sha256::digest(bytes)),
        blockers,
    })
}

fn no_store(value: Value) -> (HeaderMap, Json<Value>) {
    let mut headers = HeaderMap::new();
    headers.insert(
        header::CACHE_CONTROL,
        "no-store".parse().expect("static header"),
    );
    (headers, Json(value))
}

fn request_id(id: &str) -> MiniResult<()> {
    if !(8..=96).contains(&id.len())
        || !id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_'))
    {
        return Err(MiniError::invalid(
            "The draft needs an 8–96 character request ID.",
        ));
    }
    Ok(())
}

fn stale_review() -> MiniError {
    coded(
        MiniError::new(
            ErrorCode::Conflict,
            "Review the exact terms again before saving.",
        ),
        "partner_review_changed",
        json!({}),
    )
}

fn saved(draft: &Draft, review: &Review) -> Value {
    json!({
        "state": "privateDraft",
        "requestId": draft.request,
        "savedAt": draft.saved_at,
        "reviewDigest": draft.digest,
        "candidate": review.candidate(),
        "blockers": review.blockers,
    })
}

pub fn api() -> Router<PortalState> {
    Router::new()
        .route(
            "/orgs/{org}/partner-work-orders/preview",
            post(preview).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            "/orgs/{org}/partner-work-orders/drafts",
            get(list).post(save).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            "/orgs/{org}/partner-work-orders/drafts/{request}",
            get(reopen).delete(discard),
        )
        .route(
            "/orgs/{org}/partner-work-orders/drafts/{request}/send-preview",
            get(send_preview),
        )
        .route(
            "/orgs/{org}/partner-work-orders/received/review",
            post(open_received).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)),
        )
        .route(
            "/orgs/{org}/partner-work-orders/received/accept",
            post(accept_received).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)),
        )
        .route(
            "/orgs/{org}/partner-work-orders/received/counter",
            post(counter_received).layer(DefaultBodyLimit::max(COUNTER_BODY_LIMIT)),
        )
        .route(
            "/orgs/{org}/partner-work-orders/received/counter-status",
            post(counter_received_status).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)),
        )
        .route(
            "/orgs/{org}/partner-work-orders/proposals",
            get(proposal_list),
        )
        .route(
            "/orgs/{org}/partner-work-orders/proposals/{request}/counter",
            get(sender_counter)
                .post(decide_sender_counter)
                .layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)),
        )
        .route(result::RECEIVED_PATH, post(result::received).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_VERSIONS_PATH, post(result::received_versions).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_OPEN_PATH, post(result::received_open).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_VERSION_APPROVE_PATH, post(result::received_version_approve).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_ORIGINAL_FEEDBACK_PATH, post(result::received_original_feedback).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_VERSION_APPROVAL_PATH, post(result::received_version_approval).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_VERSION_OPEN_PATH, post(result::received_version_open).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_ACCEPT_PATH, post(result::received_accept).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_CHANGES_PATH, post(result::received_request_changes).layer(DefaultBodyLimit::max(result::CHANGE_BODY_LIMIT)))
        .route(result::RECEIVED_CHANGE_STATUS_PATH, post(result::received_change_status).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RECEIVED_DECISION_PATH, post(result::received_decision).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::PREVIEW_PATH, post(result::preview).layer(DefaultBodyLimit::max(result::BODY_LIMIT)))
        .route(result::REPLACEMENT_PREVIEW_PATH, post(result::preview_replacement).layer(DefaultBodyLimit::max(result::BODY_LIMIT)))
        .route(result::REPLACEMENT_PATH, get(result::read_replacement).post(result::save_replacement).layer(DefaultBodyLimit::max(result::BODY_LIMIT)))
        .route(result::AUTHOR_REVISION_DECISION_PATH, get(result::read_author_revision_decision))
        .route(result::PUBLISH_REPLACEMENT_PATH, post(result::publish_replacement).layer(DefaultBodyLimit::max(result::BODY_LIMIT)))
        .route(result::ATTACH_PATH, get(result::read).post(result::attach).layer(DefaultBodyLimit::max(result::BODY_LIMIT)))
        .route(result::AUTHOR_DECISION_PATH, get(result::read_author_decision))
        .route(
            "/orgs/{org}/partner-work-orders/proposals/{request}/withdrawal",
            get(withdrawal_preview).post(withdraw_proposal).layer(DefaultBodyLimit::max(1024)),
        )
        .route(
            "/orgs/{org}/partner-work-orders/proposals/{request}",
            get(proposal_status)
                .post(send_proposal)
                .layer(DefaultBodyLimit::max(1024)),
        )
}

async fn preview(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(input): JsonIn<ProposalIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s.store.read(move |tx| {
        let org = org_for(tx, &c.user, &org)?;
        let r = plan(tx, &c.user, &org, &input, &fed)?;
        Ok(json!({"state": "previewOnly", "reviewDigest": r.digest, "candidate": r.candidate(), "blockers": r.blockers}))
    }).await?;
    Ok(no_store(value))
}

async fn save(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(input): JsonIn<DraftIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s.store.write(move |tx| {
        let org = org_for(tx, &c.user, &org)?;
        request_id(&input.request_id)?;
        let existing = tx.partner_order_draft(&org, &c.user.id, &input.request_id)?;
        if tx.partner_order_proposal(&org, &c.user.id, &input.request_id)?.is_some() {
            return Err(already_proposed());
        }
        if existing.as_ref().is_some_and(|row| row.discarded_at.is_some()) {
            return Err(coded(MiniError::new(ErrorCode::Conflict, "This draft was discarded. Start a new draft to save again."), "partner_draft_discarded", json!({})));
        }
        let review = plan(tx, &c.user, &org, &input.proposal, &fed)?;
        if review.digest != input.review_digest {
            return Err(stale_review());
        }
        if let Some(row) = existing {
            if row.digest != review.digest {
                return Err(coded(MiniError::new(ErrorCode::Conflict, "This request ID already saved different terms."), "partner_draft_request_reused", json!({})));
            }
            // Recovery returns the existing private record, not a new write or a permission to send.
            return Ok(saved(&row, &review));
        }
        if !review.blockers.is_empty() {
            return Err(coded(MiniError::forbidden("Partner work-order drafts are blocked by the current pilot or peer policy."), "partner_draft_blocked", json!({"blockers": review.blockers})));
        }
        let draft = Draft {
            org, author: c.user.id, request: input.request_id, digest: review.digest.clone(),
            proposal: review.proposal.clone(), saved_at: now_ms(), discarded_at: None,
        };
        tx.insert_partner_order_draft(&draft)?;
        Ok(saved(&draft, &review))
    }).await?;
    Ok(no_store(value))
}

fn page_window(q: &PageQuery) -> MiniResult<(usize, i64, String)> {
    let limit = q.limit.unwrap_or(20);
    if !(1..=50).contains(&limit) {
        return Err(MiniError::invalid("Choose a page size between 1 and 50."));
    }
    let cursor = match q.before.as_deref() {
        None => (i64::MAX, ""),
        Some(cursor) => {
            let invalid = || MiniError::invalid("This page cursor is not valid.");
            let (time, id) = cursor.split_once(':').ok_or_else(invalid)?;
            let at = time
                .parse::<i64>()
                .ok()
                .filter(|v| *v >= 0)
                .ok_or_else(invalid)?;
            request_id(id).map_err(|_| invalid())?;
            (at, id)
        }
    };
    Ok((limit, cursor.0, cursor.1.to_owned()))
}

// The ordered pair is strictly before the final row of the previous page. A new save
// ahead of that pair cannot shift an older row into or out of the next page.
async fn list(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Query(q): Query<PageQuery>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let (limit, before_at, before_request) = page_window(&q)?;
    let value = s
        .store
        .read(move |tx| {
            let org = org_for(tx, &c.user, &org)?;
            let mut drafts = tx.partner_order_draft_page(
                &org,
                &c.user.id,
                before_at,
                &before_request,
                limit + 1,
            )?;
            let next = if drafts.len() > limit {
                drafts.truncate(limit);
                drafts
                    .last()
                    .map(|row| format!("{}:{}", row.saved_at, row.request_id))
            } else {
                None
            };
            Ok(json!({"drafts": drafts, "next": next}))
        })
        .await?;
    Ok(no_store(value))
}

async fn reopen(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s
        .store
        .read(move |tx| {
            let org = org_for(tx, &c.user, &org)?;
            request_id(&request)?;
            if tx
                .partner_order_proposal(&org, &c.user.id, &request)?
                .is_some()
            {
                return Err(already_proposed());
            }
            let row = tx
                .partner_order_draft(&org, &c.user.id, &request)?
                .ok_or_else(|| {
                    coded(
                        MiniError::not_found("Partner work-order draft"),
                        "partner_draft_missing",
                        json!({}),
                    )
                })?;
            if row.discarded_at.is_some() {
                return Err(MiniError::not_found("Partner work-order draft"));
            }
            let review = plan(tx, &c.user, &org, &row.proposal, &fed)?;
            if review.digest != row.digest {
                return Err(stale_review());
            }
            Ok(saved(&row, &review))
        })
        .await?;
    Ok(no_store(value))
}

/// Author-only local discard. No current peer policy is needed to remove old private contents.
async fn discard(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let value = s
        .store
        .write(move |tx| {
            let org = org_for(tx, &c.user, &org)?;
            request_id(&request)?;
            if tx
                .partner_order_proposal(&org, &c.user.id, &request)?
                .is_some()
            {
                return Err(already_proposed());
            }
            let row = tx
                .partner_order_draft(&org, &c.user.id, &request)?
                .ok_or_else(|| MiniError::not_found("Partner work-order draft"))?;
            if row.discarded_at.is_none() {
                tx.discard_partner_order_draft(&org, &c.user.id, &request, now_ms())?;
            }
            Ok(json!({"state":"discarded","requestId":request}))
        })
        .await?;
    Ok(no_store(value))
}

const PROPOSAL_SUBJECT: &str = "Partner work-order proposal";

pub struct ProposalReceipt {
    pub org: String,
    pub author: String,
    pub request: String,
    pub binding: String,
    pub message: String,
    pub created_at: i64,
    pub final_delivery: Option<String>,
}

pub struct ProposalListRow {
    pub receipt: ProposalReceipt,
    pub recipient: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SendIn {
    send_digest: String,
}

struct Outgoing {
    recipient: Address,
    body: String,
    digest: String,
    blockers: Vec<Value>,
}

fn already_proposed() -> MiniError {
    coded(
        MiniError::new(
            ErrorCode::Conflict,
            "This draft has a proposal receipt. Check its delivery instead.",
        ),
        "partner_proposal_exists",
        json!({}),
    )
}

fn outgoing(
    tx: &mut Tx<'_>,
    user: &User,
    org: &str,
    request: &str,
    fed: &FedCtx,
) -> MiniResult<Outgoing> {
    let row = tx
        .partner_order_draft(org, &user.id, request)?
        .filter(|row| row.discarded_at.is_none())
        .ok_or_else(|| MiniError::not_found("Partner work-order draft"))?;
    let r = plan(tx, user, org, &row.proposal, fed)?;
    if r.digest != row.digest {
        return Err(stale_review());
    }
    let body = format!(
        "This is a proposal, not accepted work. It grants no access and starts nothing.\n\nObjective:\n{}\n\nAcceptance condition:\n{}",
        r.proposal.objective, r.proposal.acceptance_condition,
    );
    let mut blockers = r.blockers;
    let plain = body.to_ascii_lowercase();
    if body.contains('@') || plain.contains("://") || plain.contains("www.") {
        blockers.push(json!({"code":"partner_proposal_plain_text","message":"Remove links and @mentions before proposing this work."}));
    }
    let (recipient, _) = recipient_of(fed, &r.proposal.recipient)?;
    let bytes = serde_json::to_vec(&(
        "mini.partner-work-order.send.v1",
        &row.request,
        &row.digest,
        PROPOSAL_SUBJECT,
        &body,
    ))
    .map_err(|e| MiniError::internal(e.to_string()))?;
    Ok(Outgoing {
        recipient,
        body,
        digest: hex::encode(Sha256::digest(&bytes)),
        blockers,
    })
}

fn receipt_json(tx: &mut Tx<'_>, receipt: &ProposalReceipt) -> MiniResult<Value> {
    // The outbox's old "delivered" flag means the peer answered, not that the recipient accepted delivery.
    // New terminal results are recorded separately and survive the outbox's retention sweep.
    let delivery = if let Some(final_delivery) = &receipt.final_delivery {
        final_delivery.as_str()
    } else {
        tx.fed_outbox_for_message(&receipt.message)?
            .first()
            .map(|o| match o.state {
                OutboxState::Pending if o.attempts > 0 => "retrying",
                OutboxState::Delivered => "unknown",
                state => state.as_str(),
            })
            .unwrap_or("unknown")
    };
    let mut value = json!({
        "requestId":receipt.request,
        "state":"proposed",
        "delivery":delivery,
        "proposedAt":receipt.created_at,
        "accepted":tx.partner_proposal_acceptance(&receipt.message)?.is_some(),
    });
    if let Some(row) = tx.partner_proposal_withdrawal(&receipt.message)? {
        value["withdrawal"] = withdrawal_json(&row);
    }
    Ok(value)
}

async fn send_preview(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s.store.read(move |tx| {
        let org = org_for(tx, &c.user, &org)?;
        request_id(&request)?;
        if tx.partner_order_proposal(&org, &c.user.id, &request)?.is_some() {
            return Err(already_proposed());
        }
        let out = outgoing(tx, &c.user, &org, &request, &fed)?;
        Ok(json!({
            "requestId":request, "state":"sendPreviewOnly", "sendDigest":out.digest,
            "recipient":out.recipient.to_string(), "subject":PROPOSAL_SUBJECT, "body":out.body, "blockers":out.blockers,
        }))
    }).await?;
    Ok(no_store(value))
}

async fn send_proposal(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
    JsonIn(input): JsonIn<SendIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let (value, event): (Value, Option<MessageDraft>) = s
        .store
        .write(move |tx| {
            let org = org_for(tx, &c.user, &org)?;
            request_id(&request)?;
            if let Some(receipt) = tx.partner_order_proposal(&org, &c.user.id, &request)? {
                if receipt.binding != input.send_digest {
                    return Err(stale_review());
                }
                return Ok((receipt_json(tx, &receipt)?, None));
            }
            let out = outgoing(tx, &c.user, &org, &request, &fed)?;
            if out.digest != input.send_digest {
                return Err(stale_review());
            }
            if !out.blockers.is_empty() {
                return Err(coded(
                    MiniError::forbidden("This partner proposal cannot be sent now."),
                    "partner_proposal_blocked",
                    json!({ "blockers": out.blockers }),
                ));
            }
            let dm = messages::create(
                tx,
                &c.user,
                &org,
                ConversationIn {
                    kind: ConversationKind::Dm,
                    title: None,
                    scope: None,
                    members: vec![out.recipient],
                    from: None,
                    client_id: None,
                    open: false,
                },
                &fed,
            )?;
            let conv = dm["conversation"]["id"]
                .as_str()
                .ok_or_else(|| MiniError::internal("Partner conversation has no ID."))?;
            let (sent, event) = messages::send(
                tx,
                &c.user,
                &org,
                conv,
                MessageIn {
                    body: out.body,
                    subject: Some(PROPOSAL_SUBJECT.to_owned()),
                    reply_to: None,
                    from: None,
                    via: None,
                    client_id: None,
                },
                &fed,
            )?;
            let message = sent["message"]["id"]
                .as_str()
                .ok_or_else(|| MiniError::internal("Partner proposal has no message ID."))?
                .to_owned();
            if tx.fed_outbox_for_message(&message)?.len() != 1 {
                return Err(MiniError::internal("Expected one partner delivery record."));
            }
            let receipt = ProposalReceipt {
                org,
                author: c.user.id,
                request,
                binding: out.digest,
                message,
                created_at: now_ms(),
                final_delivery: None,
            };
            tx.insert_partner_order_proposal(&receipt)?;
            Ok((receipt_json(tx, &receipt)?, event))
        })
        .await?;
    if let Some(event) = event {
        s.events().publish_message_created(event);
        s.federation().wake();
    }
    Ok(no_store(value))
}

async fn proposal_list(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    Query(q): Query<PageQuery>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let (limit, before_at, before_request) = page_window(&q)?;
    let value = s
        .store
        .read(move |tx| {
            let org = org_for(tx, &c.user, &org)?;
            let mut proposals = tx.partner_order_proposal_page(
                &org,
                &c.user.id,
                before_at,
                &before_request,
                limit + 1,
            )?;
            let next = if proposals.len() > limit {
                proposals.truncate(limit);
                proposals
                    .last()
                    .map(|r| format!("{}:{}", r.receipt.created_at, r.receipt.request))
            } else {
                None
            };
            let result = proposals
                .into_iter()
                .map(|r| {
                    let mut summary = receipt_json(tx, &r.receipt)?;
                    summary["recipient"] = json!(r.recipient);
                    Ok(summary)
                })
                .collect::<MiniResult<Vec<_>>>()?;
            Ok(json!({"proposals": result, "next": next}))
        })
        .await?;
    Ok(no_store(value))
}

async fn proposal_status(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let value = s
        .store
        .read(move |tx| {
            let org = org_for(tx, &c.user, &org)?;
            request_id(&request)?;
            let receipt = tx
                .partner_order_proposal(&org, &c.user.id, &request)?
                .ok_or_else(|| MiniError::not_found("Partner proposal receipt"))?;
            receipt_json(tx, &receipt)
        })
        .await?;
    Ok(no_store(value))
}

pub struct Withdrawal {
    pub revision: u32,
    pub digest: String,
    pub withdrawn_at: i64,
}

fn withdrawal_json(row: &Withdrawal) -> Value {
    json!({"revision": row.revision, "digest": row.digest, "withdrawnAt": row.withdrawn_at, "workStarted": false})
}

fn proposal_withdrawn() -> MiniError {
    coded(MiniError::new(ErrorCode::Conflict, "This partner proposal was withdrawn."),
        "partner_proposal_withdrawn", json!({}))
}

struct WithdrawalCandidate {
    revision: u32,
    digest: String,
    recipient: String,
    objective: String,
    condition: String,
}

fn withdrawal_candidate(tx: &mut Tx<'_>, receipt: &ProposalReceipt) -> MiniResult<WithdrawalCandidate> {
    let row = tx.partner_order_draft(&receipt.org, &receipt.author, &receipt.request)?
        .ok_or_else(not_available)?;
    let (revision, digest, objective, condition) = match tx.partner_proposal_counter(&receipt.message)? {
        Some(c) => (2, c.digest, c.objective, c.acceptance_condition),
        None => (1, receipt.binding.clone(), row.proposal.objective, row.proposal.acceptance_condition),
    };
    Ok(WithdrawalCandidate { revision, digest, recipient: row.proposal.recipient, objective, condition })
}

fn withdrawal_closed(tx: &mut Tx<'_>, receipt: &ProposalReceipt) -> MiniResult<bool> {
    Ok(tx.partner_proposal_acceptance(&receipt.message)?.is_some()
        || tx.partner_counter_decision(&receipt.message)?.is_some())
}

async fn withdrawal_preview(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let value = s.store.read(move |tx| {
        let org = org_for(tx, &c.user, &org)?;
        request_id(&request)?;
        let receipt = tx.partner_order_proposal(&org, &c.user.id, &request)?
            .ok_or_else(|| MiniError::not_found("Partner proposal receipt"))?;
        let current = withdrawal_candidate(tx, &receipt)?;
        let withdrawal = tx.partner_proposal_withdrawal(&receipt.message)?;
        Ok(json!({
            "requestId": receipt.request, "revision": current.revision, "digest": current.digest,
            "recipient": current.recipient, "objective": current.objective, "acceptanceCondition": current.condition,
            "canWithdraw": withdrawal.is_none() && !withdrawal_closed(tx, &receipt)?,
            "withdrawal": withdrawal.as_ref().map(withdrawal_json),
        }))
    }).await?;
    Ok(no_store(value))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct WithdrawIn {
    revision: u32,
    digest: String,
}

async fn withdraw_proposal(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
    JsonIn(input): JsonIn<WithdrawIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !matches!(input.revision, 1 | 2) || !valid_digest(&input.digest) {
        return Err(MiniError::invalid("An exact proposal revision and digest are required.").into());
    }
    let value = s.store.write(move |tx| {
        let org = org_for(tx, &c.user, &org)?;
        request_id(&request)?;
        let receipt = tx.partner_order_proposal(&org, &c.user.id, &request)?
            .ok_or_else(|| MiniError::not_found("Partner proposal receipt"))?;
        let current = withdrawal_candidate(tx, &receipt)?;
        if current.revision != input.revision || current.digest != input.digest {
            return Err(coded(MiniError::new(ErrorCode::Conflict, "Review the current proposal before withdrawing it."),
                "partner_withdrawal_review_changed", json!({})));
        }
        if let Some(row) = tx.partner_proposal_withdrawal(&receipt.message)? {
            return Ok(json!({"requestId": receipt.request, "withdrawal": withdrawal_json(&row)}));
        }
        if withdrawal_closed(tx, &receipt)? {
            return Err(coded(MiniError::new(ErrorCode::Conflict, "A decision already closed this proposal. It cannot be withdrawn."),
                "partner_withdrawal_closed", json!({})));
        }
        // Revokes the ability to agree, not the original message. The queued DM may still arrive.
        // This is serialized with acceptance and counter decisions at the origin.
        let row = Withdrawal { revision: input.revision, digest: input.digest, withdrawn_at: now_ms() };
        tx.insert_partner_proposal_withdrawal(&receipt.message, &row)?;
        Ok(json!({"requestId": receipt.request, "withdrawal": withdrawal_json(&row)}))
    }).await?;
    Ok(no_store(value))
}

pub const REVIEW: &str = "/fed/v1/partner-proposal-review";
pub const ACCEPT: &str = "/fed/v1/partner-proposal-accept";
pub const COUNTER: &str = "/fed/v1/partner-proposal-counter";
const COUNTER_STATUS: &str = "/fed/v1/partner-proposal-counter-status";
const COUNTER_BODY_LIMIT: usize = 16 * 1024;
const REVIEW_BODY_LIMIT: usize = 2048;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct ReviewWire {
    message: FedId,
    recipient: Address,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AcceptWire {
    message: FedId,
    recipient: Address,
    review_digest: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CounterWire {
    message: FedId,
    recipient: Address,
    review_digest: String,
    objective: String,
    acceptance_condition: String,
}

enum PeerAction {
    Review(ReviewWire),
    Accept(AcceptWire),
    Counter(CounterWire),
    CounterStatus(ReviewWire),
    ResultStatus(ReviewWire),
    ResultVersions(ReviewWire),
    ResultOpen(result::OpenWire),
    ResultVersionOpen(result::VersionOpenWire),
    ResultVersionApprove(result::VersionOpenWire),
    ResultVersionApproval(result::VersionOpenWire),
    ResultOriginalFeedback(result::VersionOpenWire),
    ResultAccept(result::OpenWire),
    ResultRequestChanges(result::ChangeRequestWire),
    ResultChangeStatus(result::OpenWire),
    ResultDecision(ReviewWire),
}

pub fn peer() -> Router<PortalState> {
    Router::new()
        .route(
            REVIEW,
            post(review_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)),
        )
        .route(
            ACCEPT,
            post(accept_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)),
        )
        .route(
            COUNTER,
            post(counter_post).layer(DefaultBodyLimit::max(COUNTER_BODY_LIMIT)),
        )
        .route(
            COUNTER_STATUS,
            post(counter_status_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)),
        )
        .route(result::RESULT_STATUS, post(result_status_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_VERSIONS, post(result_versions_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_OPEN, post(result_open_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_VERSION_APPROVE, post(result_version_approve_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_ORIGINAL_FEEDBACK, post(result_original_feedback_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_VERSION_APPROVAL, post(result_version_approval_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_VERSION_OPEN, post(result_version_open_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_ACCEPT, post(result_accept_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_CHANGE_STATUS, post(result_change_status_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
        .route(result::RESULT_REQUEST_CHANGES, post(result_request_changes_post).layer(DefaultBodyLimit::max(result::CHANGE_BODY_LIMIT)))
        .route(result::RESULT_DECISION, post(result_decision_post).layer(DefaultBodyLimit::max(REVIEW_BODY_LIMIT)))
}

fn not_available() -> MiniError {
    coded(
        MiniError::not_found("This partner proposal is not available."),
        "partner_proposal_unavailable",
        json!({}),
    )
}

/// Resolve the origin's structured proposal, not the human-readable text of a DM.
/// Both the named human and their signing Portal must match the original delivered share.
fn for_recipient(
    tx: &mut Tx<'_>,
    origin: &Host,
    signer: &Host,
    request: ReviewWire,
    fed: &FedCtx,
) -> MiniResult<Value> {
    if request.message.portal != Peer::Remote(origin.clone()) {
        return Err(not_available());
    }
    let receipt = tx
        .partner_order_proposal_by_message(&request.message.id)?
        .ok_or_else(not_available)?;
    let row = tx
        .partner_order_draft(&receipt.org, &receipt.author, &receipt.request)?
        .filter(|row| row.discarded_at.is_none())
        .ok_or_else(not_available)?;
    let named = Address::parse(&row.proposal.recipient).ok_or_else(not_available)?;
    if named != request.recipient
        || named.host() != Some(signer)
        || receipt.final_delivery.as_deref() != Some("delivered")
    {
        return Err(not_available());
    }
    let stopped = || {
        coded(
            MiniError::forbidden("The sender's organisation no longer provides this proposal."),
            "partner_proposal_review_stopped",
            json!({}),
        )
    };
    let author = tx.user_by_id(&receipt.author)?.ok_or_else(stopped)?;
    if !perm::can(
        tx,
        &author,
        Perm::ManageOrg,
        &Target::Org(receipt.org.clone()),
    )? {
        return Err(stopped());
    }
    let out = outgoing(tx, &author, &receipt.org, &receipt.request, fed)?;
    if !out.blockers.is_empty() || out.digest != receipt.binding {
        return Err(stopped());
    }
    let source_org = tx.org_by_id(&receipt.org)?.ok_or_else(stopped)?;
    let binding = (
        "mini.partner-work-order.recipient-review.v1",
        &source_org.slug,
        &request.message,
        &named,
        &receipt.binding,
    );
    let digest = serde_json::to_vec(&binding).map_err(|e| MiniError::internal(e.to_string()))?;
    let counter = tx.partner_proposal_counter(&receipt.message)?;
    let accepted = tx
        .partner_proposal_acceptance(&receipt.message)?
        .filter(|(digest, _)| !counter.as_ref().is_some_and(|r| r.digest == *digest));
    // An accepted review identifies the exact recorded agreement, even if the team's slug has changed.
    let review_digest = accepted
        .as_ref()
        .map(|(digest, _)| digest.clone())
        .unwrap_or_else(|| hex::encode(Sha256::digest(digest)));
    let mut review = json!({
        "proposal": {
            "message": request.message,
            "origin": origin.to_string(),
            "originOrg": source_org.slug,
            "recipient": named.to_string(),
            "objective": row.proposal.objective,
            "acceptanceCondition": row.proposal.acceptance_condition,
            "reviewDigest": review_digest,
            "proposedAt": receipt.created_at,
            "readOnly": true,
            "accepted": accepted.is_some(),
        }
    });
    if let Some(withdrawal) = tx.partner_proposal_withdrawal(&receipt.message)? {
        review["proposal"]["withdrawnAt"] = json!(withdrawal.withdrawn_at);
    }
    Ok(review)
}

async fn review_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, REVIEW).await
}

async fn accept_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, ACCEPT).await
}

async fn counter_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, COUNTER).await
}

async fn counter_status_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, COUNTER_STATUS).await
}

async fn result_versions_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_VERSIONS).await
}

async fn result_status_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_STATUS).await
}

async fn result_version_approve_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_VERSION_APPROVE).await
}

async fn result_original_feedback_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_ORIGINAL_FEEDBACK).await
}

async fn result_version_approval_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_VERSION_APPROVAL).await
}

async fn result_version_open_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_VERSION_OPEN).await
}

async fn result_open_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_OPEN).await
}

async fn result_accept_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_ACCEPT).await
}

async fn result_change_status_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_CHANGE_STATUS).await
}

async fn result_request_changes_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_REQUEST_CHANGES).await
}

async fn result_decision_post(State(s): State<PortalState>, req: Request) -> Response {
    partner_review_response(&s, req, result::RESULT_DECISION).await
}

async fn partner_review_response(
    s: &PortalState,
    req: Request,
    endpoint: &'static str,
) -> Response {
    match review_inner(s, req, endpoint).await {
        Ok(value) => no_store(value).into_response(),
        Err(error) => error,
    }
}

fn accept_reviewed(
    tx: &mut Tx<'_>,
    origin: &Host,
    signer: &Host,
    input: ReviewWire,
    digest: &str,
    context: &FedCtx,
    now: i64,
) -> MiniResult<Value> {
    let message = input.message.clone();
    let recipient = input.recipient.to_string();
    let reviewed = for_recipient(tx, origin, signer, input, context)?;
    if !reviewed["proposal"]["withdrawnAt"].is_null() {
        return Err(proposal_withdrawn());
    }
    if reviewed["proposal"]["reviewDigest"].as_str() != Some(digest) {
        return Err(coded(
            MiniError::new(
                ErrorCode::Conflict,
                "The exact proposal must be reviewed again.",
            ),
            "partner_acceptance_review_changed",
            json!({}),
        ));
    }
    if tx.partner_proposal_counter(&message.id)?.is_some() {
        if tx.partner_counter_decision(&message.id)?.is_some() {
            return Err(coded(
                MiniError::new(
                    ErrorCode::Conflict,
                    "The revised terms superseded this original proposal.",
                ),
                "partner_counter_superseded",
                json!({}),
            ));
        }
        return Err(coded(
            MiniError::new(
                ErrorCode::Conflict,
                "A counteroffer is pending. The original terms can no longer be accepted.",
            ),
            "partner_counter_pending",
            json!({}),
        ));
    }
    let at = match tx.partner_proposal_acceptance(&message.id)? {
        Some((accepted_digest, at)) if accepted_digest == digest => at,
        Some(_) => {
            return Err(coded(
                MiniError::new(
                    ErrorCode::Conflict,
                    "This proposal already has an agreement for different reviewed terms.",
                ),
                "partner_acceptance_already_recorded",
                json!({}),
            ))
        }
        None => {
            tx.insert_partner_proposal_acceptance(&message.id, digest, now)?;
            now
        }
    };
    // No task, permission, mailbox message, or Agent run is created by this transaction.
    Ok(
        json!({"agreement": {"message": message, "recipient": recipient, "reviewDigest": digest,
                            "acceptedAt": at, "workStarted": false, "accepted": true}}),
    )
}

#[allow(clippy::result_large_err)]
async fn review_inner(
    s: &PortalState,
    req: Request,
    endpoint: &'static str,
) -> Result<Value, Response> {
    let api = |e: MiniError| ApiError(e).into_response();
    let invalid = || {
        api(MiniError::invalid(
            "Invalid partner proposal review request.",
        ))
    };
    let fed = s.federation();
    let Some(me) = fed.identity().filter(|_| fed.config().enabled) else {
        return Err(api(not_available()));
    };
    let limit = if endpoint == COUNTER {
        COUNTER_BODY_LIMIT
    } else if endpoint == result::RESULT_REQUEST_CHANGES {
        result::CHANGE_BODY_LIMIT
    } else {
        REVIEW_BODY_LIMIT
    };
    let Verified {
        host,
        body,
        nonce,
        now,
    } = verified(s, req, &format!("{}{endpoint}", me.base), limit).await?;
    if s.inner.limiter.limits().enabled {
        s.inner
            .limiter
            .check(Class::FedPortal, &super::domain_of(&host))
            .map_err(IntoResponse::into_response)?;
    }
    let action = match endpoint {
        ACCEPT => PeerAction::Accept(serde_json::from_slice(&body).map_err(|_| invalid())?),
        COUNTER => PeerAction::Counter(serde_json::from_slice(&body).map_err(|_| invalid())?),
        COUNTER_STATUS => {
            PeerAction::CounterStatus(serde_json::from_slice(&body).map_err(|_| invalid())?)
        }
        result::RESULT_STATUS => PeerAction::ResultStatus(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_VERSIONS => PeerAction::ResultVersions(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_OPEN => PeerAction::ResultOpen(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_VERSION_APPROVE => PeerAction::ResultVersionApprove(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_ORIGINAL_FEEDBACK => PeerAction::ResultOriginalFeedback(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_VERSION_APPROVAL => PeerAction::ResultVersionApproval(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_VERSION_OPEN => PeerAction::ResultVersionOpen(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_ACCEPT => PeerAction::ResultAccept(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_CHANGE_STATUS => PeerAction::ResultChangeStatus(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_REQUEST_CHANGES => PeerAction::ResultRequestChanges(serde_json::from_slice(&body).map_err(|_| invalid())?),
        result::RESULT_DECISION => PeerAction::ResultDecision(serde_json::from_slice(&body).map_err(|_| invalid())?),
        _ => PeerAction::Review(serde_json::from_slice(&body).map_err(|_| invalid())?),
    };
    let host_key = host.to_string();
    let origin = me.host.clone();
    let context = fed.ctx();
    s.store
        .write(move |tx| {
            if tx.fed_nonce_seen(&host_key, &nonce, now)? {
                return Err(coded(
                    MiniError::new(
                        ErrorCode::Unauthenticated,
                        "The request's signature was not accepted.",
                    ),
                    "replay",
                    json!({}),
                ));
            }
            Ok(match action {
                PeerAction::Review(wire) => for_recipient(tx, &origin, &host, wire, &context),
                PeerAction::Accept(a) => accept_reviewed(
                    tx,
                    &origin,
                    &host,
                    ReviewWire {
                        message: a.message,
                        recipient: a.recipient,
                    },
                    &a.review_digest,
                    &context,
                    now,
                ),
                PeerAction::Counter(c) => counter_reviewed(tx, &origin, &host, c, &context, now),
                PeerAction::ResultStatus(wire) => result::for_partner(tx, &origin, &host, wire, &context),
                PeerAction::ResultVersions(wire) => result::versions_for_partner(tx, &origin, &host, wire, &context),
                // Unlike status reads, this may record an open. Any audit/storage failure must roll back.
                PeerAction::ResultOpen(wire) => return result::open_partner(tx, &origin, &host, wire, &context, now).map(Ok),
                PeerAction::ResultOriginalFeedback(wire) => result::original_feedback_for_partner(tx, &origin, &host, wire, &context),
                PeerAction::ResultVersionApproval(wire) => result::version_approval_for_partner(tx, &origin, &host, wire, &context, None),
                PeerAction::ResultVersionApprove(wire) => return result::version_approval_for_partner(tx, &origin, &host, wire, &context, Some(now)).map(Ok),
                PeerAction::ResultVersionOpen(wire) => return result::open_version_for_partner(tx, &origin, &host, wire, &context, now).map(Ok),
                PeerAction::ResultAccept(wire) => return result::accept_partner(tx, &origin, &host, wire, &context, now).map(Ok),
                PeerAction::ResultChangeStatus(wire) => result::read_changes_partner(tx, &origin, &host, wire, &context),
                PeerAction::ResultRequestChanges(wire) => return result::request_changes_partner(tx, &origin, &host, wire, &context, now).map(Ok),
                PeerAction::ResultDecision(wire) => result::read_partner_decision(tx, &origin, &host, wire, &context),
                PeerAction::CounterStatus(wire) => {
                    let message = wire.message.clone();
                    for_recipient(tx, &origin, &host, wire, &context).and_then(|_| {
                        let row = tx
                            .partner_proposal_counter(&message.id)?
                            .map(|row| counter_state(tx, &message.id, &row))
                            .transpose()?;
                        Ok(json!({"message":message,"counter":row}))
                    })
                }
            })
        })
        .await
        .map_err(api)?
        .map_err(api)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReceivedIn {
    conversation_id: String,
    message_id: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct VerifiedProposal {
    message: FedId,
    origin: String,
    origin_org: String,
    recipient: Address,
    objective: String,
    acceptance_condition: String,
    review_digest: String,
    proposed_at: i64,
    read_only: bool,
    accepted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    withdrawn_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ReviewAnswer {
    proposal: VerifiedProposal,
}

fn local_review_key(
    tx: &mut Tx<'_>,
    user: &User,
    org: &str,
    input: &ReceivedIn,
) -> MiniResult<FedId> {
    let org = find_org(tx, org)?;
    let key = messages::received_partner_message(
        tx,
        user,
        &org.id,
        &input.conversation_id,
        &input.message_id,
    )?;
    if !org_policy(tx, &org.id)?.reaches(&key.portal, None) {
        return Err(coded(
            MiniError::forbidden(
                "This organisation no longer exchanges proposals with that Portal.",
            ),
            "partner_proposal_local_policy",
            json!({}),
        ));
    }
    Ok(key)
}

fn origin_unreachable() -> MiniError {
    coded(
        MiniError::new(
            ErrorCode::UpstreamError,
            "The sender's Portal could not be reached.",
        ),
        "partner_proposal_origin_unreachable",
        json!({}),
    )
}

fn peer_call<T: serde::de::DeserializeOwned>(
    state: &PortalState,
    origin: &Host,
    endpoint: &str,
    body: &impl Serialize,
) -> MiniResult<T> {
    use base64::Engine;
    let fed = state.federation();
    let (Some(me), Some(keys)) = (fed.identity().filter(|_| fed.config().enabled), fed.keys())
    else {
        return Err(not_available());
    };
    let (inbox, _) = fed.peer(origin, None).map_err(|_| origin_unreachable())?;
    let base = inbox.strip_suffix(INBOX).ok_or_else(origin_unreachable)?;
    let url = format!("{base}{endpoint}");
    let body = serde_json::to_vec(body).map_err(|e| MiniError::internal(e.to_string()))?;
    let nonce = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(rand::random::<[u8; 18]>());
    let keyid = format!("{}#{}", me.host, keys.current_id);
    let sig = super::sign::sign(
        &keys.current,
        &keyid,
        "POST",
        &url,
        &body,
        now_ms() / 1000,
        &nonce,
    );
    let response = super::net::agent(fed.config().insecure_local, super::net::TIMEOUT)
        .post(&url)
        .header("content-type", "application/json")
        .header("content-digest", &sig.content_digest)
        .header("signature-input", &sig.signature_input)
        .header("signature", &sig.signature)
        .send(&body[..])
        .map_err(|_| origin_unreachable())?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(match status {
            409 if matches!(endpoint, result::RESULT_VERSION_APPROVE | result::RESULT_VERSION_APPROVAL | result::RESULT_ORIGINAL_FEEDBACK) => result::result_revision_changed(),
            403 if endpoint == result::RESULT_VERSION_APPROVE => result::result_unavailable(),
            403 if matches!(endpoint, result::RESULT_OPEN | result::RESULT_VERSION_OPEN | result::RESULT_ACCEPT | result::RESULT_REQUEST_CHANGES) => result::result_unavailable(),
            404 if endpoint == result::RESULT_VERSIONS => result::result_versions_unverified(),
            404 if endpoint == result::RESULT_CHANGE_STATUS || endpoint == result::RESULT_REQUEST_CHANGES => result::result_change_unverified(),
            409 if endpoint == result::RESULT_REQUEST_CHANGES => result::result_change_conflict(),
            409 if matches!(endpoint, result::RESULT_OPEN | result::RESULT_VERSION_OPEN) => result::result_open_changed(),
            403 => coded(
                MiniError::forbidden("The sender's Portal is not providing this proposal."),
                "partner_proposal_review_stopped",
                json!({}),
            ),
            409 if endpoint == ACCEPT => acceptance_changed(),
            409 if endpoint == COUNTER => coded(
                MiniError::new(
                    ErrorCode::Conflict,
                    "Portal did not record this counteroffer. Check the current proposal.",
                ),
                "partner_counter_conflict",
                json!({}),
            ),
            429 | 500..=599 => origin_unreachable(),
            _ => not_available(),
        });
    }
    let answer_limit = if matches!(endpoint, result::RESULT_OPEN | result::RESULT_VERSION_OPEN) { super::share::MAX_SHARE_ANSWER_BYTES } else { 16 * 1024 };
    response
        .into_body()
        .with_config()
        .limit(answer_limit)
        .read_json()
        .map_err(|_| not_available())
}

fn fetch_verified_proposal(
    state: &PortalState,
    request: ReviewWire,
) -> MiniResult<VerifiedProposal> {
    let Peer::Remote(origin) = &request.message.portal else {
        return Err(not_available());
    };
    let ReviewAnswer { proposal: p } = peer_call(state, origin, REVIEW, &request)?;
    if p.message != request.message
        || p.recipient != request.recipient
        || Host::parse(&p.origin).as_ref() != Some(origin)
        || !(1..=48).contains(&p.origin_org.len())
        || p.origin_org.starts_with('-')
        || p.origin_org.ends_with('-')
        || !p
            .origin_org
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || !p.read_only
        || p.withdrawn_at.is_some_and(|at| at <= 0 || p.accepted)
        || p.proposed_at <= 0
        || p.review_digest.len() != 64
        || !p
            .review_digest
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        || review_text(&p.objective, "Objective").ok().as_ref() != Some(&p.objective)
        || review_text(&p.acceptance_condition, "Acceptance condition")
            .ok()
            .as_ref()
            != Some(&p.acceptance_condition)
    {
        return Err(not_available());
    }
    Ok(p)
}

struct IncomingReview {
    input: std::sync::Arc<ReceivedIn>,
    proposal: VerifiedProposal,
}

async fn check_received(
    s: &PortalState,
    user: &User,
    org: &str,
    input: ReceivedIn,
) -> MiniResult<IncomingReview> {
    let fed = s.federation();
    let Some(me) = fed.identity().filter(|_| fed.config().enabled) else {
        return Err(not_available());
    };
    let recipient = Address::User {
        id: user.id.clone(),
        host: Some(me.host.clone()),
    };
    let (user_copy, org_copy) = (user.clone(), org.to_owned());
    let input = std::sync::Arc::new(input);
    let input_copy = input.clone();
    let key = s
        .store
        .read(move |tx| local_review_key(tx, &user_copy, &org_copy, &input_copy))
        .await?;
    let state = s.clone();
    let request = ReviewWire {
        message: key,
        recipient,
    };
    let proposal = tokio::task::spawn_blocking(move || fetch_verified_proposal(&state, request))
        .await
        .map_err(|_| origin_unreachable())??;
    let reviewed = IncomingReview { input, proposal };
    check_current_local_access(s, user, org, &reviewed).await?;
    Ok(reviewed)
}

async fn check_current_local_access(
    s: &PortalState,
    user: &User,
    org: &str,
    checked: &IncomingReview,
) -> MiniResult<()> {
    let (user, org, input) = (user.clone(), org.to_owned(), checked.input.clone());
    let key = checked.proposal.message.clone();
    let source_org = checked.proposal.origin_org.clone();
    s.store
        .read(move |tx| {
            if local_review_key(tx, &user, &org, &input)? != key {
                return Err(not_available());
            }
            let local_org = find_org(tx, &org)?;
            if !org_policy(tx, &local_org.id)?.admits(&key.portal, &source_org) {
                return Err(coded(
                    MiniError::forbidden(
                        "This organisation no longer exchanges proposals with that team.",
                    ),
                    "partner_proposal_local_policy",
                    json!({}),
                ));
            }
            Ok(())
        })
        .await
}

async fn open_received(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let checked = check_received(&s, &c.user, &org, input).await?;
    Ok(no_store(
        json!({"messageId": checked.input.message_id, "proposal": checked.proposal}),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReceivedAcceptIn {
    conversation_id: String,
    message_id: String,
    review_digest: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Agreement {
    message: FedId,
    recipient: Address,
    review_digest: String,
    accepted_at: i64,
    work_started: bool,
    accepted: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AcceptAnswer {
    agreement: Agreement,
}

fn acceptance_changed() -> MiniError {
    coded(
        MiniError::new(
            ErrorCode::Conflict,
            "The exact proposal must be reviewed again.",
        ),
        "partner_acceptance_review_changed",
        json!({}),
    )
}

fn confirm_at_origin(state: &PortalState, input: AcceptWire) -> MiniResult<Agreement> {
    let Peer::Remote(origin) = &input.message.portal else {
        return Err(not_available());
    };
    let AcceptAnswer { agreement } = peer_call(state, origin, ACCEPT, &input)?;
    if agreement.message != input.message
        || agreement.recipient != input.recipient
        || agreement.review_digest != input.review_digest
        || !agreement.accepted
        || agreement.work_started
        || agreement.accepted_at <= 0
    {
        return Err(origin_unreachable());
    }
    Ok(agreement)
}

async fn accept_received(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedAcceptIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if input.review_digest.len() != 64
        || !input
            .review_digest
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(acceptance_changed().into());
    }
    // Fetch only a read-only record first, without sending consent. check_received enforces the
    // exact source-org rule before returning, so a broad host allow cannot authorize confirmation.
    let checked = check_received(
        &s,
        &c.user,
        &org,
        ReceivedIn {
            conversation_id: input.conversation_id,
            message_id: input.message_id,
        },
    )
    .await?;
    if checked.proposal.withdrawn_at.is_some() {
        return Err(proposal_withdrawn().into());
    }
    if checked.proposal.review_digest != input.review_digest {
        return Err(acceptance_changed().into());
    }
    let wire = AcceptWire {
        message: checked.proposal.message.clone(),
        recipient: checked.proposal.recipient.clone(),
        review_digest: input.review_digest,
    };
    let state = s.clone();
    let agreement = tokio::task::spawn_blocking(move || confirm_at_origin(&state, wire))
        .await
        .map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(
        json!({"messageId": checked.input.message_id, "agreement": agreement}),
    ))
}

pub struct CounterRecord {
    pub base_digest: String,
    pub digest: String,
    pub objective: String,
    pub acceptance_condition: String,
    pub proposed_at: i64,
}

pub struct CounterDecision {
    pub digest: String,
    pub choice: String,
    pub decided_at: i64,
}

fn counter_json(row: &CounterRecord, decision: Option<&CounterDecision>) -> Value {
    let state = match decision.map(|d| d.choice.as_str()) {
        Some("accept") => "accepted",
        Some("decline") => "declined",
        _ => "pending",
    };
    json!({
        "revision": 2, "baseReviewDigest": row.base_digest, "counterDigest": row.digest,
        "objective": row.objective, "acceptanceCondition": row.acceptance_condition,
        "proposedAt": row.proposed_at, "state": state, "accepted": state == "accepted", "workStarted": false,
    })
}

fn counter_state(tx: &mut Tx<'_>, message: &str, row: &CounterRecord) -> MiniResult<Value> {
    let decision = tx.partner_counter_decision(message)?;
    let mut value = counter_json(row, decision.as_ref());
    if tx.partner_proposal_withdrawal(message)?.is_some() {
        value["state"] = json!("withdrawn");
    }
    Ok(value)
}

fn counter_reviewed(
    tx: &mut Tx<'_>,
    origin: &Host,
    signer: &Host,
    input: CounterWire,
    context: &FedCtx,
    now: i64,
) -> MiniResult<Value> {
    let message = input.message.clone();
    let reviewed = for_recipient(
        tx,
        origin,
        signer,
        ReviewWire {
            message: input.message,
            recipient: input.recipient,
        },
        context,
    )?;
    let prior = &reviewed["proposal"];
    if !prior["withdrawnAt"].is_null() {
        return Err(proposal_withdrawn());
    }
    if prior["reviewDigest"].as_str() != Some(&input.review_digest) {
        return Err(acceptance_changed());
    }
    if prior["accepted"] == true {
        return Err(coded(
            MiniError::new(
                ErrorCode::Conflict,
                "An agreement is already recorded for this proposal.",
            ),
            "partner_counter_after_acceptance",
            json!({}),
        ));
    }
    let (objective, condition) = counter_terms(&input.objective, &input.acceptance_condition)?;
    if prior["objective"] == objective && prior["acceptanceCondition"] == condition {
        return Err(MiniError::invalid(
            "A counteroffer must change at least one term.",
        ));
    }
    let digest = counter_binding(&message, &input.review_digest, &objective, &condition)?;
    if let Some(row) = tx.partner_proposal_counter(&message.id)? {
        if row.digest != digest {
            return Err(coded(
                MiniError::new(
                    ErrorCode::Conflict,
                    "A different counteroffer is already pending.",
                ),
                "partner_counter_exists",
                json!({}),
            ));
        }
        let counter = counter_state(tx, &message.id, &row)?;
        return Ok(json!({"message":message,"counter":counter}));
    }
    let row = CounterRecord {
        base_digest: input.review_digest,
        digest,
        objective,
        acceptance_condition: condition,
        proposed_at: now,
    };
    tx.insert_partner_proposal_counter(&message.id, &row)?;
    Ok(json!({"message":message,"counter":counter_json(&row, None)}))
}

fn sender_counter_view(tx: &mut Tx<'_>, receipt: &ProposalReceipt) -> MiniResult<Value> {
    let row = tx
        .partner_order_draft(&receipt.org, &receipt.author, &receipt.request)?
        .ok_or_else(not_available)?;
    let decision = tx.partner_counter_decision(&receipt.message)?;
    let counter = tx.partner_proposal_counter(&receipt.message)?
        .map(|row| counter_state(tx, &receipt.message, &row))
        .transpose()?;
    let withdrawal = tx.partner_proposal_withdrawal(&receipt.message)?;
    Ok(json!({
        "requestId":receipt.request,
        "withdrawal":withdrawal.as_ref().map(withdrawal_json),
        "original":{"revision":1,"objective":row.proposal.objective,"acceptanceCondition":row.proposal.acceptance_condition},
        "counter":counter,
        "decision":decision.map(|d| json!({"counterDigest":d.digest,"choice":d.choice,"decidedAt":d.decided_at,"workStarted":false})),
    }))
}

async fn sender_counter(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let value = s
        .store
        .read(move |tx| {
            let org = org_for(tx, &c.user, &org)?;
            request_id(&request)?;
            let receipt = tx
                .partner_order_proposal(&org, &c.user.id, &request)?
                .ok_or_else(|| MiniError::not_found("Partner proposal receipt"))?;
            sender_counter_view(tx, &receipt)
        })
        .await?;
    Ok(no_store(value))
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Choice {
    Accept,
    Decline,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CounterDecisionIn {
    counter_digest: String,
    choice: Choice,
}

async fn decide_sender_counter(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path((org, request)): Path<(String, String)>,
    JsonIn(input): JsonIn<CounterDecisionIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let fed = s.federation().ctx();
    let value = s
        .store
        .write(move |tx| {
            let org = org_for(tx, &c.user, &org)?;
            request_id(&request)?;
            let receipt = tx
                .partner_order_proposal(&org, &c.user.id, &request)?
                .ok_or_else(|| MiniError::not_found("Partner proposal receipt"))?;
            if tx.partner_proposal_withdrawal(&receipt.message)?.is_some() {
                return Err(proposal_withdrawn());
            }
            let counter = tx
                .partner_proposal_counter(&receipt.message)?
                .ok_or_else(|| MiniError::not_found("Partner counteroffer"))?;
            if counter.digest != input.counter_digest {
                return Err(coded(
                    MiniError::new(
                        ErrorCode::Conflict,
                        "Review the exact revised terms before deciding.",
                    ),
                    "partner_counter_review_changed",
                    json!({}),
                ));
            }
            let choice = match input.choice {
                Choice::Accept => "accept",
                Choice::Decline => "decline",
            };
            if let Some(existing) = tx.partner_counter_decision(&receipt.message)? {
                if existing.digest == counter.digest && existing.choice == choice {
                    return sender_counter_view(tx, &receipt);
                }
                return Err(coded(
                    MiniError::new(
                        ErrorCode::Conflict,
                        "A decision is already recorded for this counteroffer.",
                    ),
                    "partner_counter_decided",
                    json!({}),
                ));
            }
            let out = outgoing(tx, &c.user, &org, &request, &fed)?;
            if !out.blockers.is_empty()
                || out.digest != receipt.binding
                || receipt.final_delivery.as_deref() != Some("delivered")
            {
                return Err(coded(
                    MiniError::forbidden(
                        "Current partner policy does not allow a decision on this proposal.",
                    ),
                    "partner_counter_decision_blocked",
                    json!({}),
                ));
            }
            if tx.partner_proposal_acceptance(&receipt.message)?.is_some() {
                return Err(coded(
                    MiniError::new(
                        ErrorCode::Conflict,
                        "This proposal already has an agreement.",
                    ),
                    "partner_counter_after_acceptance",
                    json!({}),
                ));
            }
            let decided_at = now_ms();
            if choice == "accept" {
                tx.insert_partner_proposal_acceptance(
                    &receipt.message,
                    &counter.digest,
                    decided_at,
                )?;
            }
            tx.insert_partner_counter_decision(
                &receipt.message,
                &CounterDecision {
                    digest: counter.digest,
                    choice: choice.to_owned(),
                    decided_at,
                },
            )?;
            sender_counter_view(tx, &receipt)
        })
        .await?;
    Ok(no_store(value))
}

fn counter_terms(objective: &str, condition: &str) -> MiniResult<(String, String)> {
    let objective = review_text(objective, "Counter objective")?;
    let condition = review_text(condition, "Counter acceptance condition")?;
    for term in [&objective, &condition] {
        if term.contains('@') || term.contains("://") || term.to_ascii_lowercase().contains("www.")
        {
            return Err(MiniError::invalid(
                "Remove links and @mentions before proposing counter terms.",
            ));
        }
    }
    Ok((objective, condition))
}

fn counter_binding(
    message: &FedId,
    previous: &str,
    objective: &str,
    condition: &str,
) -> MiniResult<String> {
    let binding = (
        "mini.partner-work-order.counter.v1",
        message,
        previous,
        objective,
        condition,
    );
    let bytes = serde_json::to_vec(&binding).map_err(|e| MiniError::internal(e.to_string()))?;
    Ok(hex::encode(Sha256::digest(bytes)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReceivedCounterIn {
    conversation_id: String,
    message_id: String,
    review_digest: String,
    objective: String,
    acceptance_condition: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct VerifiedCounter {
    revision: u32,
    base_review_digest: String,
    counter_digest: String,
    objective: String,
    acceptance_condition: String,
    proposed_at: i64,
    state: String,
    accepted: bool,
    work_started: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CounterAnswer {
    message: FedId,
    #[serde(deserialize_with = "present_counter")]
    counter: Option<VerifiedCounter>,
}

fn present_counter<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<VerifiedCounter>, D::Error> {
    Option::<VerifiedCounter>::deserialize(d)
}

fn validate_counter_response(answer: &CounterAnswer, expected: &FedId) -> MiniResult<()> {
    if &answer.message != expected {
        return Err(not_available());
    }
    if let Some(r) = &answer.counter {
        let (obj, acc) =
            counter_terms(&r.objective, &r.acceptance_condition).map_err(|_| not_available())?;
        if r.revision != 2
            || !matches!(r.state.as_str(), "pending" | "accepted" | "declined" | "withdrawn")
            || r.accepted != (r.state == "accepted")
            || r.work_started
            || r.proposed_at <= 0
            || !valid_digest(&r.base_review_digest)
            || obj != r.objective
            || acc != r.acceptance_condition
            || counter_binding(expected, &r.base_review_digest, &obj, &acc)? != r.counter_digest
        {
            return Err(not_available());
        }
    }
    Ok(())
}

fn valid_digest(digest: &str) -> bool {
    digest.len() == 64
        && digest
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn confirm_counter_at_origin(
    state: &PortalState,
    wire: CounterWire,
) -> MiniResult<VerifiedCounter> {
    let Peer::Remote(origin) = &wire.message.portal else {
        return Err(not_available());
    };
    let answer: CounterAnswer = peer_call(state, origin, COUNTER, &wire)?;
    validate_counter_response(&answer, &wire.message)?;
    let row = answer.counter.ok_or_else(origin_unreachable)?;
    if row.state == "withdrawn" {
        return Err(proposal_withdrawn());
    }
    if row.base_review_digest != wire.review_digest
        || row.objective != wire.objective
        || row.acceptance_condition != wire.acceptance_condition
    {
        return Err(origin_unreachable());
    }
    Ok(row)
}

async fn counter_received(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedCounterIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    if !valid_digest(&input.review_digest) {
        return Err(acceptance_changed().into());
    }
    let (objective, acceptance_condition) =
        counter_terms(&input.objective, &input.acceptance_condition)?;
    let checked = check_received(
        &s,
        &c.user,
        &org,
        ReceivedIn {
            conversation_id: input.conversation_id,
            message_id: input.message_id,
        },
    )
    .await?;
    if checked.proposal.withdrawn_at.is_some() {
        return Err(proposal_withdrawn().into());
    }
    if checked.proposal.review_digest != input.review_digest || checked.proposal.accepted {
        return Err(acceptance_changed().into());
    }
    let wire = CounterWire {
        message: checked.proposal.message.clone(),
        recipient: checked.proposal.recipient.clone(),
        review_digest: input.review_digest,
        objective,
        acceptance_condition,
    };
    let state = s.clone();
    let counter = tokio::task::spawn_blocking(move || confirm_counter_at_origin(&state, wire))
        .await
        .map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(
        json!({"messageId":checked.input.message_id,"counter":counter}),
    ))
}

async fn counter_received_status(
    State(s): State<PortalState>,
    Auth(c): Auth,
    Path(org): Path<String>,
    JsonIn(input): JsonIn<ReceivedIn>,
) -> Result<(HeaderMap, Json<Value>), ApiError> {
    let checked = check_received(&s, &c.user, &org, input).await?;
    let already_withdrawn = checked.proposal.withdrawn_at.is_some();
    let state = s.clone();
    let wire = ReviewWire {
        message: checked.proposal.message.clone(),
        recipient: checked.proposal.recipient.clone(),
    };
    let counter = tokio::task::spawn_blocking(move || {
        let Peer::Remote(origin) = &wire.message.portal else {
            return Err(not_available());
        };
        let answer: CounterAnswer = peer_call(&state, origin, COUNTER_STATUS, &wire)?;
        validate_counter_response(&answer, &wire.message)?;
        if already_withdrawn && answer.counter.as_ref().is_some_and(|row| row.state != "withdrawn") {
            return Err(not_available());
        }
        Ok(answer.counter)
    })
    .await
    .map_err(|_| ApiError(origin_unreachable()))??;
    check_current_local_access(&s, &c.user, &org, &checked).await?;
    Ok(no_store(
        json!({"messageId":checked.input.message_id,"counter":counter}),
    ))
}
